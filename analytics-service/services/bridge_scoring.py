"""
Bridge V1: REPLACE scoring for portfolio-aware strategy replacement.

Unlike find_improvement_candidates() (ADD semantics: shrink all existing,
add candidate), this module computes REPLACE semantics: remove a specific
incumbent strategy, redistribute its weight among remaining strategies,
then score how each candidate performs in that slot.

Deltas are relative to the portfolio WITH the incumbent vs the portfolio
WITH the candidate replacing the incumbent.
"""

import numpy as np
import pandas as pd
from collections.abc import Mapping
from typing import Any, Optional
from services.metrics import _safe_float, blend_gate_crypto, sharpe_lift_gate
from services.weekend_market import WeekendMarket, risk_clock
from services.portfolio_optimizer import (
    _compute_sharpe,
    _avg_corr,
    _leg_is_flat,
    _max_drawdown,
    blend_clock,
    drawdown_improvement,
)

# H-1066: per-axis "excellent" reference magnitudes for a single-strategy swap.
# Normalizing each delta by its scale (and clamping to [-1, 1]) puts the composite
# in [-1, 1], so the _fit_label thresholds (0.7/0.4/0.2) are reachable for realistic
# candidates instead of every candidate collapsing to "Weak fit".
SHARPE_SCALE = 0.5   # Sharpe-ratio points
CORR_SCALE = 0.15    # average-correlation reduction
DD_SCALE = 0.10      # fractional drawdown improvement


def find_replacement_candidates(
    portfolio_returns: dict[str, pd.Series],
    candidate_returns: dict[str, pd.Series],
    weights: dict[str, float],
    incumbent_strategy_id: str,
    w1: float = 0.4,
    w2: float = 0.3,
    w3: float = 0.3,
    asset_classes: Optional[Mapping[str, Optional[str]]] = None,
    weekend_market: Optional[WeekendMarket] = None,
) -> list[dict[str, Any]]:
    """Score candidates as replacements for a specific underperforming strategy.

    Returns top 5 candidates sorted by composite_score, each with:
      strategy_id, sharpe_delta, dd_delta, corr_delta,
      composite_score, fit_label, plus the D-15 verdict of the Sharpe delta
      (sharpe_delta_span_days, sharpe_delta_state, sharpe_delta_failing_record)

    NOTE: strategy_name is NOT included in the raw output. The router
    (portfolio.py) hydrates it from the strategies table before returning
    to the client. The Zod BridgeResponseSchema requires it.

    ``asset_classes`` ({strategy_id: strategies.asset_class}) sets the risk clock
    of each Sharpe (WR-01, D-08): the EXISTING BOOK's, 365 if a book leg
    (incumbent included) is crypto, else 252. Both sides of every delta and every
    candidate in the list use it, so a candidate's own class never moves its score.
    """
    # Dedupe duplicate timestamps last-write-wins (the G15-006 idiom in
    # routers/simulator.py + _build_monthly_returns) BEFORE the frame is built:
    # find_replacement_candidates is inherently multi-strategy (an incumbent
    # among several), so a returns_series carrying a repeated date makes the
    # `pd.DataFrame(...)` constructor RAISE ("cannot reindex on an axis with
    # duplicate labels") when two strategies dup different dates — and the
    # per-candidate baseline reslice below cartesian-amplify against a repeated
    # date. The shared parser (`services.wealth_returns.records_to_series`) sorts
    # and dedupes keep-last, so a series read through it is already unique; this
    # guard covers a series that arrives by another path. A no-op on the
    # unique-date series the analytics pipeline normally produces.
    portfolio_returns = {
        sid: s[~s.index.duplicated(keep="last")]
        for sid, s in portfolio_returns.items()
    }
    port_df = pd.DataFrame(portfolio_returns).dropna()
    if port_df.empty or incumbent_strategy_id not in port_df.columns:
        return []

    # Current-portfolio weights (with incumbent). The baseline metrics
    # (sharpe / corr / dd) are NOT computed here over the full port_df window —
    # they are recomputed PER CANDIDATE over that candidate's overlap window
    # inside the loop below (M-0893), so each delta compares two portfolios
    # over the same dates rather than mixing a full-window baseline with a
    # candidate-window challenger.
    w_arr = np.array([weights.get(sid, 0) for sid in port_df.columns])
    w_sum = w_arr.sum()
    if w_sum > 0:
        w_arr = w_arr / w_sum

    # Weight of the incumbent to redistribute
    incumbent_weight = weights.get(incumbent_strategy_id, 0)
    if incumbent_weight <= 0:
        return []

    # Remaining strategies (without incumbent)
    remaining_sids = [sid for sid in port_df.columns if sid != incumbent_strategy_id]
    if not remaining_sids:
        return []

    # Pre-slice the remaining-strategies frame once (avoids repeated column
    # indexing inside the candidate loop).
    remaining_df = port_df[remaining_sids]
    portfolio_sids = set(port_df.columns)

    # Pre-compute remaining weights (shared across all candidates)
    base_weights = {sid: weights.get(sid, 0) for sid in remaining_sids}

    # D-08 (founder 2026-10-07, review round 2 R2-01): ONE risk clock for the whole
    # ranked list and both sides of every swap: the EXISTING BOOK's (the incumbent
    # included), 365 if a book leg is crypto, else 252. A candidate's own
    # asset_class never changes it, so identical candidates score equally whatever
    # their label.
    # The book's MT5 weekend marker then sets the days, as it does for the headline.
    book_ppy, fold = risk_clock(blend_clock(asset_classes, list(port_df.columns)), weekend_market)
    # 194.1 D-11 / D-15: the book's D-15 crypto flag (unknown class counts as crypto),
    # for the Sharpe-delta verdict below.
    book_gate_crypto = blend_gate_crypto((asset_classes or {}).get(sid) for sid in port_df.columns)
    results: list[dict[str, Any]] = []
    for cid, c_returns in candidate_returns.items():
        if cid in portfolio_sids:
            continue

        # Dedupe the candidate's own dup-date JSONB shape before the alignment
        # join (parity with the portfolio-side dedupe above + the ADD-semantics
        # sibling find_improvement_candidates), so concat cannot raise/amplify.
        c_returns = c_returns[~c_returns.index.duplicated(keep="last")]
        all_returns = pd.concat(
            [remaining_df, c_returns.rename(cid)], axis=1
        ).dropna()
        if len(all_returns) < 30:
            continue

        # M-0893: reslice the incumbent-portfolio baseline to THIS candidate's
        # overlap window (the same window-alignment match_engine.py does for the
        # ADD-semantics sibling, NEW-C08-01). new_* below are computed over
        # all_returns' window (the candidate's track record, typically shorter
        # than the full portfolio history); subtracting them from a full-window
        # baseline let a short bull-run candidate out-rank a full-history one
        # purely on a regime / sample-size mismatch (_compute_sharpe annualizes
        # ×√periods_per_year regardless of window length). all_returns.index ⊆ port_df.index
        # (remaining_df is a column-subset of the already-dropna'd port_df), so
        # .loc never KeyErrors or introduces NaN and the incumbent is present on
        # every aligned row; because port_df's index was deduped above it cannot
        # cartesian-amplify, so the aligned baseline has exactly all_returns'
        # rows. w_arr is unchanged because the column set is identical.
        port_df_aligned = port_df.loc[all_returns.index]
        current_returns = (port_df_aligned * w_arr).sum(axis=1)
        # WR-01 + D-08: the book's clock (`book_ppy` above) on BOTH sides of the
        # swap, so `sharpe_delta` measures the candidate and never a clock change.
        current_sharpe = _compute_sharpe(current_returns, periods_per_year=book_ppy, fold=fold)
        current_corr = _avg_corr(port_df_aligned)
        current_dd = _max_drawdown(current_returns)

        new_weights = {**base_weights, cid: incumbent_weight}

        w_new = np.array([new_weights.get(col, 0) for col in all_returns.columns])
        w_new_sum = w_new.sum()
        if w_new_sum > 0:
            w_new = w_new / w_new_sum

        new_port_returns = (all_returns * w_new).sum(axis=1)
        new_sharpe = _compute_sharpe(new_port_returns, periods_per_year=book_ppy, fold=fold)
        new_corr = _avg_corr(all_returns)
        new_dd = _max_drawdown(new_port_returns)

        # 166.1 D7 (founder 2026-09-26, round-1 SFH HIGH-2): a delta whose
        # either side is None is None in the returned row, and ReplacementCard
        # renders it as "—". It was a 0.0 that read as "unchanged". The
        # composite below still ranks, with an EXPLICIT 0 contribution for a
        # missing axis (`_axis`), uniform across candidates.
        sharpe_delta = _delta(new_sharpe, current_sharpe)
        # Round-1 WR-03: `_avg_corr` skips a flat column's pairs, so when the
        # swapped-out incumbent or the swapped-in candidate is flat the two
        # averages no longer describe the same swap. That leg's correlation
        # does not exist, so the delta is None.
        corr_delta = (
            None
            if _leg_is_flat(port_df_aligned, incumbent_strategy_id) or _leg_is_flat(all_returns, cid)
            else _delta(current_corr, new_corr)
        )  # positive = corr reduced (good)
        # H-1065: _max_drawdown returns <= 0, so a shallower (better) new drawdown
        # means new_dd > current_dd. Use (new_dd - current_dd) so positive = improvement,
        # consistent with sharpe_delta and corr_delta. The old (current_dd - new_dd)
        # made improvement negative, which the positive-weighted composite penalized —
        # inverting the REPLACE ranking on the drawdown axis. The sign now lives in
        # drawdown_improvement, shared with the ADD scorers (Phase 166.1.1).
        dd_delta = drawdown_improvement(current_dd, new_dd)  # positive = shallower drawdown (good)

        # H-1066: normalize each axis to [-1, 1] before weighting so the composite is
        # scale-stable and the fit-label thresholds are reachable for realistic deltas.
        composite = (
            w1 * _axis(sharpe_delta, SHARPE_SCALE)
            + w2 * _axis(corr_delta, CORR_SCALE)
            + w3 * _axis(dd_delta, DD_SCALE)
        )
        fit_label = _fit_label(composite)

        # 194.1 D-11 / D-15 (the 194-22 shape): the span the delta is measured over and the
        # verdict of the two records it compares. A display rule only: the stored
        # `sharpe_delta`, the composite and the ordering are untouched.
        delta_span, delta_state, delta_failing = sharpe_lift_gate(
            c_returns.dropna().index,
            port_df.index,
            all_returns.index,
            blend_gate_crypto([(asset_classes or {}).get(cid)]),
            book_gate_crypto,
        )

        results.append({
            "strategy_id": cid,
            "sharpe_delta": _safe_float(sharpe_delta),
            "dd_delta": _safe_float(dd_delta),
            "corr_delta": _safe_float(corr_delta),
            "composite_score": _safe_float(composite),
            "fit_label": fit_label,
            "sharpe_delta_span_days": delta_span,
            "sharpe_delta_state": delta_state,
            "sharpe_delta_failing_record": delta_failing,
        })

    return sorted(results, key=lambda x: x["composite_score"], reverse=True)[:5]


def _delta(new_val: Optional[float], old_val: Optional[float]) -> Optional[float]:
    """new - old, or None when either side is None (166.1 D7: never a fabricated 0.0)."""
    if new_val is None or old_val is None:
        return None
    return new_val - old_val


def _axis(delta: Optional[float], scale: float) -> float:
    """A delta's contribution to the composite: 0 for a missing axis, stated here
    rather than smuggled in through the rendered delta."""
    return 0.0 if delta is None else _normalize(delta, scale)


def _normalize(value: float, scale: float) -> float:
    """Scale a raw delta by its per-axis reference magnitude, clamped to [-1, 1].

    Clamping bounds the composite to [-1, 1] so the fit-label thresholds are
    meaningful. Trade-off: a delta beyond ``scale`` (an already-extraordinary
    single-swap improvement) saturates to +/-1, so two such candidates tie on
    that axis and are ordered only by the remaining axes — the strict ranking is
    preserved for realistic deltas (well within ``scale``), which is the case
    that matters for allocator-facing fit labels.
    """
    return max(-1.0, min(1.0, value / scale))


def _fit_label(score: float) -> str:
    if score > 0.7:
        return "Strong fit"
    if score > 0.4:
        return "Good fit"
    if score > 0.2:
        return "Moderate fit"
    return "Weak fit"


    # _compute_sharpe, _avg_corr, _max_drawdown imported from portfolio_optimizer
