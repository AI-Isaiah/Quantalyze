import logging
import numpy as np
import pandas as pd
from datetime import date as _date
from collections.abc import Iterable, Mapping
from typing import Any, Optional
from services.dispersion import (
    average_pairwise_correlation,
    dispersion_is_real,
    dispersion_is_residue,
    pairwise_correlation_or_none,
)
from services.figure_conventions import SD_DDOF
from services.weekend_market import WeekendMarket, fold_weekends, risk_clock
from services.metrics import (
    DEFAULT_PERIODS_PER_YEAR,
    _max_drawdown_from_wealth,
    _safe_float,
    blend_gate_crypto,
    blend_periods_per_year,
    sharpe_lift_gate,
)

logger = logging.getLogger("quantalyze.analytics.portfolio_optimizer")


def blend_clock(
    asset_classes: Optional[Mapping[str, Optional[str]]], sids: Iterable[str]
) -> int:
    """Risk-annualization periods/year of the blend of ``sids`` (WR-01).

    ``asset_classes`` maps strategy id -> ``strategies.asset_class``. The blend
    is 365 if ANY named strategy is crypto, else 252. A strategy absent from the
    map reads as unknown (252), and ``asset_classes=None`` is the legacy all-252
    call, so a scorer called without the map keeps its old clock.

    D-08 (founder 2026-10-07): the candidate scorers (optimizer, bridge,
    simulator) pass the EXISTING BOOK's legs only, never the candidate, so a
    candidate's own ``asset_class`` cannot move a score or a rank.
    """
    return blend_periods_per_year((asset_classes or {}).get(sid) for sid in sids)


def find_improvement_candidates(
    portfolio_returns: dict[str, pd.Series],
    candidate_returns: dict[str, pd.Series],
    weights: dict[str, float],
    w1: float = 0.4, w2: float = 0.3, w3: float = 0.3,
    add_weight: float = 0.10,
    asset_classes: Optional[Mapping[str, Optional[str]]] = None,
    weekend_market: Optional[WeekendMarket] = None,
) -> list[dict[str, Any]]:
    # Duplicate-timestamp guard (sibling of bridge_scoring M-0893 / simulator
    # G15-006): the optimizer's series come from `daily_returns_from_row`, whose
    # parser (`services.wealth_returns.records_to_series`) sorts and dedupes
    # (last record on a date wins); this guard stays as defense in depth for a
    # series that reaches here by another path. A non-unique index makes BOTH the
    # multi-strategy `pd.DataFrame(...)` constructor below RAISE ("cannot reindex on an axis with
    # duplicate labels") AND the per-candidate `pd.concat([port_df, c], axis=1)`
    # alignment raise/amplify on the join. Collapse each series to one row per
    # date (last-write-wins) BEFORE the frame is built, so neither can trip.
    portfolio_returns = {
        sid: s[~s.index.duplicated(keep="last")]
        for sid, s in portfolio_returns.items()
    }
    port_df = pd.DataFrame(portfolio_returns).dropna()
    if port_df.empty:
        return []
    w_arr = np.array([weights.get(sid, 0) for sid in port_df.columns])
    if w_arr.sum() > 0:
        w_arr = w_arr / w_arr.sum()
    port_cols = list(port_df.columns)
    # Window-alignment correctness (sibling of bridge_scoring.find_replacement_
    # candidates M-0893): the incumbent baseline (sharpe / avg_corr / max_dd) MUST
    # be measured over the SAME window as each candidate's blended metric.
    # `_compute_sharpe` annualizes ×√periods_per_year regardless of sample length, so a baseline
    # computed once over the FULL port_df window and compared against a candidate
    # scored over its shorter `aligned` overlap window mixes regimes/sample sizes
    # and ranks short-history candidates spuriously. The baseline is therefore
    # RESLICED to each candidate's window inside the loop (see port_baseline),
    # never precomputed here.
    # D-08 (founder 2026-10-07, review round 2 R2-01): ONE risk clock for the whole
    # ranked list and for both sides of every delta: the EXISTING BOOK's (365 if a
    # book leg is crypto, else 252). A candidate's own asset_class never changes it,
    # so two candidates with identical returns score equally whatever their label
    # (a per-candidate clock gave a crypto-tagged copy a sqrt(365/252) Sharpe bonus).
    # The book's MT5 weekend marker then sets the days, as it does for the headline.
    book_ppy, fold = risk_clock(blend_clock(asset_classes, port_cols), weekend_market)
    # 194 D-11/D-15: the gate's crypto flag for the book's record. Unknown legs
    # count as crypto (the TS `blendPeriodsPerYear` rule); this is NOT the risk
    # clock above, which keeps unknown at 252.
    book_gate_crypto = blend_gate_crypto((asset_classes or {}).get(sid) for sid in port_cols)
    results: list[dict[str, Any]] = []
    for cid, c_returns in candidate_returns.items():
        c_returns = c_returns[~c_returns.index.duplicated(keep="last")]
        aligned = pd.concat([port_df, c_returns.rename(cid)], axis=1).dropna()
        if len(aligned) < 30:
            continue
        new_weights = {sid: w * (1 - add_weight) for sid, w in weights.items()}
        new_weights[cid] = add_weight
        w_new = np.array([new_weights.get(col, 0) for col in aligned.columns])
        if w_new.sum() > 0:
            w_new = w_new / w_new.sum()
        new_port = (aligned * w_new).sum(axis=1)
        # WR-01 + D-08: the proposed blend is scored on the book's clock (see
        # `book_ppy` above). The baseline below uses the SAME clock, so
        # `sharpe_lift` measures the candidate and never the clock.
        new_sharpe = _compute_sharpe(new_port, periods_per_year=book_ppy, fold=fold)
        new_avg_corr = _avg_corr(aligned)
        new_max_dd = _max_drawdown(new_port)
        # M-0701: exclude a degenerate candidate whose OWN aligned returns do
        # not vary (e.g. a paused/all-zero strategy, or a constant yield). Its
        # correlation and diversification signal are undefined, so it cannot be
        # meaningfully scored — dropping it is correct rather than ranking it on
        # a partial 0-collapsed score that looks like a real "no improvement".
        # Phase 166.1 (S2): "does not vary" is Phase 166's residue floor, not
        # ``== 0.0``: a constant yield derived from a compounding NAV has a
        # ~1e-16 std and was kept, then scored on a residue correlation.
        #
        # This keys on the CANDIDATE column only (candidate-specific). It does
        # NOT gate on new_avg_corr. Since round-1 WR-03 a flat EXISTING strategy
        # no longer makes _avg_corr None (its pairs are skipped), and a None
        # new_avg_corr (fewer than two dispersing columns) leaves the
        # correlation term at 0 below, uniform across candidates. Because a
        # residue candidate is dropped here, the corr_reduction below never
        # compares two averages that differ only by a skipped candidate leg.
        # (new_sharpe/new_max_dd None — a blend whose dispersion is residue,
        # or an empty blend — is also excluded; since S1 a residue blend gives a None Sharpe rather than a
        # ~1e13 one.)
        if (
            dispersion_is_residue(float(aligned[cid].std()), float(aligned[cid].mean()))
            or new_sharpe is None
            or new_max_dd is None
        ):
            logger.debug(
                "find_improvement_candidates: dropping degenerate candidate %s "
                "(residue-dispersion returns or unscoreable blend)", cid,
            )
            continue
        # Resliced incumbent baseline over THIS candidate's aligned window (the
        # window-alignment fix; see the header note). The port_cols-only slice of
        # the aligned frame is the existing portfolio measured on the exact
        # overlap window the candidate is scored on — the single source for both
        # the correlation term and the three deltas below. For a full-window
        # candidate (aligned spans port_df's dates) this equals the old
        # full-window baseline exactly, so it is a no-op there.
        port_cols_aligned = aligned[port_cols]
        port_baseline = (port_cols_aligned * w_arr).sum(axis=1)
        current_sharpe = _compute_sharpe(port_baseline, periods_per_year=book_ppy, fold=fold)
        current_avg_corr = _avg_corr(port_cols_aligned)
        current_max_dd = _max_drawdown(port_baseline)
        # Phase 166.1 (C3, D-02): None when the baseline does not disperse (a
        # portfolio of one constant-yield strategy), as for an all-zero one.
        # No length conditional: the `len(aligned) < 30` skip above already
        # guarantees the overlap, and a fallback would state a correlation of 0.
        corr_with_portfolio = pairwise_correlation_or_none(port_baseline, aligned[cid])
        # A None metric on EITHER side of a delta means that axis has no
        # comparable baseline (uniform across candidates), so it contributes 0
        # to the SCORE. The EMITTED lift stays None (166.1 D7, founder
        # 2026-09-26): a lift over a portfolio with no Sharpe does not exist,
        # and a 0.0 there was rendered as "no change" (round-1 SFH HIGH-1).
        sharpe_lift = (new_sharpe - current_sharpe) if current_sharpe is not None else None
        corr_reduction = (
            (current_avg_corr - new_avg_corr)
            if current_avg_corr is not None and new_avg_corr is not None
            else 0
        )
        dd_improvement = drawdown_improvement(current_max_dd, new_max_dd)
        score = (
            w1 * (sharpe_lift if sharpe_lift is not None else 0.0)
            + w2 * corr_reduction
            + w3 * (dd_improvement if dd_improvement is not None else 0.0)
        )
        # 194 D-11 (as superseded by D-15): the span the lift is measured over and
        # the verdict of the two records it compares. A display rule only: the
        # stored `sharpe_lift` and `score` are untouched. The candidate's record is
        # its own non-NaN returns; the book's is the book's own joined index.
        lift_span, lift_state, lift_failing = sharpe_lift_gate(
            c_returns.dropna().index,
            port_df.index,
            aligned.index,
            # Unknown class is crypto here, as on the book side (194 R2-M3): both ends of
            # the lift get the same stricter 90-day rule.
            blend_gate_crypto([(asset_classes or {}).get(cid)]),
            book_gate_crypto,
        )
        results.append({
            "strategy_id": cid,
            "corr_with_portfolio": _safe_float(corr_with_portfolio),
            "sharpe_lift": _safe_float(sharpe_lift),
            "dd_improvement": _safe_float(dd_improvement),
            "score": _safe_float(score),
            "sharpe_lift_span_days": lift_span,
            "sharpe_lift_state": lift_state,
            "sharpe_lift_failing_record": lift_failing,
        })
    return sorted(results, key=lambda x: x["score"], reverse=True)[:5]


def generate_narrative(analytics: dict[str, Any]) -> str:
    """Build a deterministic portfolio narrative.

    Structure:
      0. Partial-data hedge (if partial_data=True, NEW-C19-08)
      1. MTD headline + top contributor
      2. Correlation / diversification quality
      3. Risk concentration warning (if applicable)
      4. Per-month breakdown (from monthly_returns if available)
      5. Optimizer recommendation sentence (if optimizer_suggestions present)
    """
    parts = []

    # NEW-C19-08 + review-fix SF-F2: when the analytics were computed from a
    # renormalized subset OR when covariance/benchmark data was unavailable,
    # prepend disclosure sentences so the user is not misled by confident
    # whole-portfolio claims derived from partial data.
    #
    # SF-F2 root cause: the original guard only fired on `computed < expected`
    # (missing strategies), so partial_data=True caused by benchmark_error or
    # cov_history_sufficient=False silently produced no hedge text — the caller
    # received confident Sharpe/attribution prose with no caveat despite the
    # risk decomposition having been entirely skipped.
    if analytics.get("partial_data"):
        computed = analytics.get("computed_strategy_count")
        expected = analytics.get("expected_strategy_count")
        if computed is not None and expected is not None and computed < expected:
            parts.append(
                f"Computed from {computed} of {expected} strategies — "
                f"figures exclude {expected - computed} strategy/strategies with no return history"
            )
        # Covariance / risk decomposition unavailable (insufficient overlap).
        if not analytics.get("cov_history_sufficient", True):
            parts.append(
                "Risk decomposition unavailable — insufficient overlapping return history"
            )
        # Benchmark fetch failed; benchmark comparison may be absent.
        if analytics.get("benchmark_error"):
            parts.append("Benchmark comparison unavailable")
        # H-002 (red-team): equity curves missing for one or more strategies.
        # These strategies ARE included in strategy_returns (and therefore in
        # computed_strategy_count) so the `computed < expected` hedge above does
        # not fire.  TWR/attribution figures are still derived from the return
        # series; only equity-curve-dependent metrics (e.g. drawdown shape) may
        # be affected.  We disclose rather than silently produce confident prose.
        missing_equity = analytics.get("missing_equity_sids")
        if missing_equity:
            n = len(missing_equity)
            parts.append(
                f"Equity curve unavailable for {n} strategy/strategies — "
                "some metrics may be based on return series only"
            )

    mtd = analytics.get("return_mtd")
    if mtd is not None:
        parts.append(f"Your portfolio returned {mtd * 100:+.1f}% MTD (TWR)")
    attr = analytics.get("attribution_breakdown", [])
    if attr:
        top = max(attr, key=lambda a: abs(a.get("contribution", 0)))
        parts.append(f"driven primarily by {top.get('strategy_name', 'unknown')} ({top['contribution'] * 100:+.2f}% contribution)")
    avg_corr = analytics.get("avg_pairwise_correlation")
    if avg_corr is not None:
        quality = "well-diversified" if avg_corr < 0.3 else "moderately correlated" if avg_corr < 0.6 else "highly correlated"
        parts.append(f"Average pairwise correlation is {avg_corr:.2f}, which is {quality}")
    # 166.1 D7 (SFH MEDIUM-2): a portfolio that carries no risk has no risk
    # share, so its rows carry None. Only rows with a share can be concentrated.
    risk = [
        r for r in analytics.get("risk_decomposition", [])
        if r.get("marginal_risk_pct") is not None
    ]
    if risk:
        top_risk = max(risk, key=lambda r: r["marginal_risk_pct"])
        if top_risk.get("marginal_risk_pct", 0) > top_risk.get("weight_pct", 0) * 1.2:
            parts.append(
                f"Risk is concentrated in {top_risk.get('strategy_name', 'unknown')} "
                f"({top_risk['marginal_risk_pct']:.0f}% of portfolio volatility on "
                f"{top_risk.get('weight_pct', 0):.0f}% of capital)"
            )

    # ── Per-month breakdown ─────────────────────────────────────────
    monthly_returns = analytics.get("monthly_returns")
    if monthly_returns and attr:
        # monthly_returns: {"2026": {"01": 0.05, "02": -0.02, ...}}
        # Pick the last 3 months that have data
        month_entries = []
        for year_str, months in sorted(monthly_returns.items()):
            for month_str, ret in sorted(months.items()):
                month_entries.append((year_str, month_str, ret))
        # Compute top contributor once (invariant across months — uses overall attribution)
        top_contrib = max(attr, key=lambda a: abs(a.get("contribution", 0)))
        total_abs = sum(abs(a.get("contribution", 0)) for a in attr) or 1
        top_share = abs(top_contrib.get("contribution", 0)) / total_abs

        for year_str, month_str, ret in month_entries[-3:]:
            try:
                month_name = _date(int(year_str), int(month_str), 1).strftime("%B %Y")
            except (ValueError, TypeError):
                month_name = f"{month_str}/{year_str}"
            # M-0903: top_share is a SIZE share (abs contribution / total abs),
            # so "drove X% of the gain" is sign-blind. When the month LOST money
            # the clause must say "decline", not "gain".
            noun = "gain" if ret >= 0 else "decline"
            parts.append(
                f"In {month_name}, portfolio returned {ret * 100:+.1f}%. "
                f"{top_contrib.get('strategy_name', 'unknown')} drove {top_share * 100:.0f}% of the {noun}"
            )

    # ── Optimizer recommendation sentence ───────────────────────────
    suggestions = analytics.get("optimizer_suggestions")
    if suggestions and len(suggestions) > 0 and attr:
        worst_attr = min(attr, key=lambda a: a.get("contribution", 0))
        best_suggestion = suggestions[0]
        # 166.1 D7: a None lift (no Sharpe on the baseline) is present as a key,
        # so `.get(..., 0)` returns None; it states no recommendation.
        sharpe_lift = best_suggestion.get("sharpe_lift")
        # 194 D-11 (as superseded by D-15): a lift whose compared record is under
        # D-15's minimum is never quoted. Withholding is the rule, not a missing
        # prerequisite, so it skips BEFORE the M-0904 warning branch. A stored
        # suggestion without a state (pre-194) keeps today's text (null rule).
        lift_state = best_suggestion.get("sharpe_lift_state")
        lift_withheld = lift_state == "withheld"
        if (
            not lift_withheld
            and sharpe_lift is not None
            and sharpe_lift > 0
            and worst_attr.get("strategy_name")
        ):
            # The recommendation sentence requires both a non-empty risk
            # decomposition AND a portfolio-level Sharpe to quote the before/after.
            portfolio_sharpe = analytics.get("portfolio_sharpe")
            risk_items = analytics.get("risk_decomposition", [])
            if risk_items and portfolio_sharpe is not None:
                sentence = (
                    f"If you trim {worst_attr['strategy_name']} and redistribute to "
                    f"{best_suggestion.get('strategy_name', 'top candidates')}, "
                    f"expected Sharpe moves from {portfolio_sharpe:.2f} to "
                    f"{portfolio_sharpe + sharpe_lift:.2f}"
                )
                if lift_state == "short":
                    lift_span = best_suggestion.get("sharpe_lift_span_days")
                    if lift_span is not None:
                        sentence += f", measured over {lift_span:,} days of overlap, under one year"
                    else:
                        sentence += ", under one year"
                parts.append(sentence)
            else:
                # M-0904: the recommendation is warranted (positive lift, named
                # underperformer) but a prerequisite is missing, so the
                # actionable sentence silently vanishes. Warn so the asymmetric
                # data flow is visible rather than degrading without a signal.
                logger.warning(
                    "generate_narrative: optimizer recommendation suppressed "
                    "(sharpe_lift=%.4f, worst=%s) — %s missing",
                    sharpe_lift,
                    worst_attr.get("strategy_name"),
                    "portfolio_sharpe" if portfolio_sharpe is None else "risk_decomposition",
                )

    return ". ".join(parts) + "." if parts else "Portfolio analytics pending computation."


def _compute_sharpe(
    returns: pd.Series,
    rf: float = 0,
    periods_per_year: int = DEFAULT_PERIODS_PER_YEAR,
    fold: bool = False,
) -> Optional[float]:
    if fold:
        returns = fold_weekends(returns)
    if returns.empty:
        return None
    # Phase 166.1 (S1): a constant yield derived from a compounding NAV has a
    # ~1e-16 std, never exactly 0, so an ``== 0`` guard let a ~1e13 Sharpe
    # through. Residue dispersion means no Sharpe. A NaN ``sd`` (one row) is
    # not residue; it gives a NaN quotient, which ``_safe_float`` maps to None.
    sd = float(returns.std(ddof=SD_DDOF))
    if dispersion_is_residue(sd, float(returns.mean())):
        return None
    return _safe_float(float((returns.mean() - rf) / sd * np.sqrt(periods_per_year)))


def _avg_corr(df: pd.DataFrame) -> Optional[float]:
    if df.shape[1] < 2:
        return None
    # Phase 166.1 (C4, D-02): a column that does not disperse has no
    # correlation; pandas gives a residue column a noise value.
    #
    # Round-1 WR-03 (recorded in 166.1-CONTEXT): the average SKIPS the pairs a
    # non-dispersing column is in and averages the defined pairs, the same rule
    # the portfolio risk panel applies (`dispersion.average_pairwise_correlation`
    # is the one implementation). It used to be None for the whole frame when
    # any one column was flat, so one constant-yield sleeve voided the
    # diversification axis for every candidate while the risk panel still showed
    # an average. A scorer whose ADDED or SWAPPED leg is flat must therefore
    # null its correlation delta itself (`_leg_is_flat`): with that leg skipped,
    # the two averages cover the same pairs and their difference is a
    # fabricated 0.
    return _safe_float(average_pairwise_correlation(df)[0])


def _leg_is_flat(df: pd.DataFrame, col: str) -> bool:
    """True when ``df[col]`` does not disperse (residue, zero or NaN std).

    Round-1 WR-03 / HIGH-2: a correlation delta whose added or swapped leg is
    flat does not exist (166.1 D7), whatever the two averages say.
    """
    return not dispersion_is_real(float(df[col].std()), float(df[col].mean()))


def drawdown_improvement(
    before_max_dd: Optional[float], after_max_dd: Optional[float]
) -> Optional[float]:
    """Signed drawdown improvement: POSITIVE when ``after`` is shallower.

    ``_max_drawdown`` returns a value <= 0, so a shallower drawdown is closer
    to 0 and the improvement is ``after - before``: -0.236 minus -0.464 is
    +0.228. None when either side is None: a delta against a drawdown that
    does not exist does not exist either (166.1 D7).

    This is the ONE definition of the sign. Every scorer that reports a
    drawdown improvement (the simulator, the optimizer, the match engine and
    the bridge) must call it rather than subtract inline (Phase 166.1.1,
    H-1065).
    """
    if before_max_dd is None or after_max_dd is None:
        return None
    return after_max_dd - before_max_dd


def _max_drawdown(returns: pd.Series) -> Optional[float]:
    """Max drawdown (<= 0) of a returns series, by the factsheet headline's own rule.

    The peak starts at the opening wealth of 1.0, so a loss on the first day counts
    (NUM-01, Phase 308). ``services.metrics._max_drawdown_from_wealth`` owns the rule.
    """
    if returns.empty:
        return None
    return _safe_float(_max_drawdown_from_wealth((1 + returns).cumprod()))
