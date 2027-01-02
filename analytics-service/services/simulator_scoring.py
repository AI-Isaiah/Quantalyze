"""
Sprint 6 Task 6.4: Portfolio impact simulator (ADD scenario).

ADD-scenario math for the Portfolio Impact Simulator. Given a user's current
portfolio composition plus a candidate strategy the user is considering, this
module computes:

- Current portfolio metrics (Sharpe, MaxDD, average pairwise correlation,
  concentration/HHI)
- Proposed portfolio metrics assuming the candidate is ADDED (incumbent
  weights shrink uniformly to make room for the candidate)
- Deltas between current and proposed
- Before/after portfolio-level equity curves for the UI overlay

The ADD semantics mirror `portfolio_optimizer.find_improvement_candidates`:
existing weights are multiplied by `(1 - add_weight)` and the candidate
takes the freed `add_weight`. Default `add_weight=0.10` matches the
optimizer so the simulator preview is comparable to the optimizer's
scoring on the same candidate.

Returns a single result dict (not a ranked list) — the simulator targets a
specific candidate, unlike the REPLACE bridge that ranks multiple
alternatives.
"""

from collections.abc import Mapping
from typing import Any, Optional

import numpy as np
import pandas as pd

from services.metrics import _safe_float
from services.portfolio_optimizer import (
    _avg_corr,
    _compute_sharpe,
    _leg_is_flat,
    _max_drawdown,
    blend_clock,
    drawdown_improvement,
)
from services.weekend_market import WeekendMarket, risk_clock
from services.window_alignment import align_current_and_proposed


# Minimum overlapping trading days required to run the simulation. Matches
# the floor used by find_improvement_candidates / find_replacement_candidates.
MIN_DATA_POINTS = 30

# Threshold below which we flag the proposed portfolio as having only partial
# history. ~6 months of business days ≈ 126. The UI renders a "partial
# history" warning when overlapping data is below this.
PARTIAL_HISTORY_THRESHOLD = 126


def simulate_add_candidate(
    portfolio_returns: dict[str, pd.Series],
    candidate_id: str,
    candidate_returns: pd.Series,
    weights: dict[str, float],
    add_weight: float = 0.10,
    asset_classes: Optional[Mapping[str, Optional[str]]] = None,
    weekend_market: Optional[WeekendMarket] = None,
) -> dict[str, Any]:
    """Run the ADD scenario for a single candidate against a portfolio.

    Args:
        portfolio_returns: {strategy_id: daily returns series} for every
            strategy currently in the portfolio.
        candidate_id: id of the candidate strategy being simulated.
        candidate_returns: daily returns series for the candidate.
        weights: {strategy_id: weight} for the current portfolio. Weights
            are normalised to sum to 1 before scoring.
        add_weight: fraction of the portfolio freed for the candidate.
            Defaults to 0.10, matching the optimizer's default.
        asset_classes: {strategy_id: strategies.asset_class} for the
            portfolio's strategies and the candidate. Sets the risk clock of
            both Sharpes (WR-01, D-08): the EXISTING BOOK's, 365 if a book leg
            is crypto, else 252. The candidate's own class never changes it,
            so ``current.sharpe`` equals the portfolio headline for the book.

    Returns:
        A dict with:
          - candidate_id
          - status: "ok" | "insufficient_data" | "already_in_portfolio" |
                    "empty_portfolio"
          - deltas: {sharpe_delta, dd_delta, corr_delta, concentration_delta}
          - current: {sharpe, max_drawdown, avg_correlation, concentration}
          - proposed: {sharpe, max_drawdown, avg_correlation, concentration}
          - overlap_days: int — trading days of overlap between candidate
            and portfolio
          - annualization_periods: int — (ok only) the clock the minimum record
            is judged on, 365 or 252 (194 D-15)
          - partial_history: bool — True when overlap_days <
            PARTIAL_HISTORY_THRESHOLD
          - equity_curve_current: [{date, value}] portfolio-level cumulative
            equity with the current weights
          - equity_curve_proposed: [{date, value}] portfolio-level
            cumulative equity with the candidate added

    Deltas are oriented so POSITIVE = improvement for every chip:
      - sharpe_delta:        proposed - current   (higher Sharpe is better)
      - dd_delta:            proposed - current   (a shallower drawdown is
                                                   better; MaxDD is negative,
                                                   so this measures how far
                                                   the trough shrinks toward
                                                   0 - see drawdown_improvement)
      - corr_delta:          current  - proposed  (lower correlation is
                                                   better for diversification)
      - concentration_delta: current  - proposed  (lower HHI is better for
                                                   diversification)
    """
    # Guard: candidate already in portfolio — cannot ADD it again.
    if candidate_id in portfolio_returns:
        return _empty_result(candidate_id, status="already_in_portfolio")

    port_df = pd.DataFrame(portfolio_returns).dropna()
    if port_df.empty:
        return _empty_result(candidate_id, status="empty_portfolio")

    # --- Compute the intersection window first -----------------------
    # NEW-C11-03: align candidate with portfolio BEFORE computing current
    # metrics so that deltas compare metrics over the same window.
    # Pre-fix: current_* used full port_df (longer history) while
    # proposed_* used the shorter intersection — every delta subtracted
    # metrics over non-coincident windows, manufacturing artificial
    # Sharpe lift / diversification benefit from regime mismatch.
    #
    # B3 (audit-2026-05-07): the alignment logic moved to the shared
    # ``window_alignment.align_current_and_proposed`` helper. Both this
    # path and ``match_engine._compute_portfolio_fit_components`` consume
    # the same helper so a future refactor that touches one path now
    # touches both — the structural class of "current scored on the
    # long window, proposed on the short window" bias cannot be
    # silently re-introduced by a one-sided edit.
    alignment = align_current_and_proposed(
        port_df,
        candidate_returns,
        candidate_id=candidate_id,
        min_overlap_days=MIN_DATA_POINTS,
    )
    aligned = alignment.aligned_concat
    overlap_days = alignment.overlap_days
    port_aligned = alignment.port_aligned

    # --- Current portfolio (without the candidate) --------------------
    w_arr = np.array([weights.get(sid, 0) for sid in port_aligned.columns])
    if w_arr.sum() > 0:
        w_arr = w_arr / w_arr.sum()
    current_returns = (port_aligned * w_arr).sum(axis=1)

    # WR-01 + D-08 (founder 2026-10-07, review round 2 R2-01/R2-02): ONE risk clock
    # for the current and the proposed blend, and it is the EXISTING BOOK's (365 if
    # a book leg is crypto, else 252), never the candidate's. `sharpe_delta` then
    # measures the candidate and never a change of clock, and `current.sharpe`
    # equals the portfolio headline whatever candidate is being simulated.
    # The book's MT5 weekend marker then sets the days, as it does for the headline.
    record_ppy = blend_clock(asset_classes, list(port_aligned.columns))
    blend_ppy, fold = risk_clock(record_ppy, weekend_market)
    current_sharpe = _compute_sharpe(current_returns, periods_per_year=blend_ppy, fold=fold)
    current_avg_corr = _avg_corr(port_aligned)
    current_max_dd = _max_drawdown(current_returns)
    current_weights_map = {sid: float(w) for sid, w in zip(port_aligned.columns, w_arr)}
    current_concentration = _herfindahl(current_weights_map)

    if overlap_days < MIN_DATA_POINTS:
        # SF-5: current_* metrics here are computed over a sub-MIN_DATA_POINTS
        # window (same intersection used for the overlap_days guard) — they are
        # numerically unreliable (Sharpe / max-DD over <30 days is not meaningful).
        # Null them out so the UI renders a dash rather than a misleading float.
        # current_metrics_reliable=False signals callers that the portfolio-side
        # values are also unreliable, not just the proposed side.
        # H-3 (red-team): equity_curve_current was also emitted here over the
        # sub-30-day window. A short curve rendered alongside null metric chips
        # is inconsistent (the chart looks "representative" while the numbers
        # show "—") and starts at an arbitrary recent date rather than a
        # meaningful base. Null it out for consistency with the nulled metrics.
        return {
            "candidate_id": candidate_id,
            "status": "insufficient_data",
            "overlap_days": overlap_days,
            "partial_history": True,
            "current_metrics_reliable": False,
            "deltas": _zero_deltas(),
            "current": _metrics_dict(None, None, None, None),
            "proposed": _metrics_dict(None, None, None, None),
            "equity_curve_current": [],
            "equity_curve_proposed": [],
        }

    # --- Proposed portfolio (with the candidate added) ----------------
    new_weights = {sid: weights.get(sid, 0) * (1 - add_weight) for sid in port_df.columns}
    new_weights[candidate_id] = add_weight

    w_new = np.array([new_weights.get(col, 0) for col in aligned.columns])
    if w_new.sum() > 0:
        w_new = w_new / w_new.sum()

    proposed_returns = (aligned * w_new).sum(axis=1)
    proposed_sharpe = _compute_sharpe(proposed_returns, periods_per_year=blend_ppy, fold=fold)
    proposed_avg_corr = _avg_corr(aligned)
    proposed_max_dd = _max_drawdown(proposed_returns)
    proposed_weights_map = {sid: float(w) for sid, w in zip(aligned.columns, w_new)}
    proposed_concentration = _herfindahl(proposed_weights_map)

    # --- Deltas (positive = improvement on every chip) ----------------
    # Both sides are now scored over the same `aligned` window (the
    # candidate∩portfolio intersection) so the deltas are window-coincident.
    sharpe_delta = _delta(proposed_sharpe, current_sharpe)
    # MaxDD is a negative number; a shallower drawdown is closer to 0, so
    # proposed - current is positive when the candidate reduces drawdown. The
    # sign lives in drawdown_improvement (Phase 166.1.1, H-1065).
    dd_delta = drawdown_improvement(current_max_dd, proposed_max_dd)
    # NEW-C11-02 (audit-2026-05-26): a single-strategy "current" portfolio has
    # NO existing correlation pair, so _avg_corr(port_aligned) is None. Routing
    # that through the old _delta coerced None -> 0.0, which the panel renders as a
    # confident "Correlation unchanged (±0.000)" — telling the allocator that
    # adding the FIRST correlated pair is diversification-neutral. The baseline
    # is *undefined*, not zero. Emit None (the schema + panel already render it
    # as "—" / "Correlation not computable") instead of a fabricated 0.0.
    #
    # 166.1 D7 (founder 2026-09-26, round-1 SFH HIGH-2): the same holds for
    # EITHER side and for every chip. A constant-yield or all-zero leg makes
    # the proposed correlation, or the current Sharpe, None, and `_delta` now
    # returns None for a None operand instead of the 0.0 the panel read as
    # "unchanged". The NEW-C11-02 current-side case is one instance of that.
    #
    # Round-1 WR-03: `_avg_corr` now skips a flat column's pairs, so a flat
    # CANDIDATE leaves the proposed average equal to the current one and the
    # difference would be a fabricated 0.0. Its correlation with the book does
    # not exist, so neither does the delta.
    corr_delta = (
        None
        if _leg_is_flat(aligned, candidate_id)
        else _delta(current_avg_corr, proposed_avg_corr)
    )
    concentration_delta = _delta(current_concentration, proposed_concentration)

    partial_history = overlap_days < PARTIAL_HISTORY_THRESHOLD

    return {
        "candidate_id": candidate_id,
        "status": "ok",
        "overlap_days": overlap_days,
        "partial_history": partial_history,
        # M-3 (red-team): present in both branches so callers get a consistent
        # shape. True here because overlap_days >= MIN_DATA_POINTS guarantees
        # Sharpe / MaxDD are computed over a meaningful window.
        "current_metrics_reliable": True,
        # 194 D-15 (2026-11-07): the book's asset-class clock (365 if a book leg is
        # crypto, else 252), never moved by an MT5 weekend marker. The client needs the basis to apply
        # the total-record gate to `sharpe_delta` (crypto: 90 calendar days; otherwise
        # 60 observations). It is the value already computed, nothing is recomputed here.
        "annualization_periods": record_ppy,
        "deltas": {
            "sharpe_delta": _safe_float(sharpe_delta),
            "dd_delta": _safe_float(dd_delta),
            "corr_delta": _safe_float(corr_delta),
            "concentration_delta": _safe_float(concentration_delta),
        },
        "current": _metrics_dict(
            current_sharpe, current_max_dd, current_avg_corr, current_concentration
        ),
        "proposed": _metrics_dict(
            proposed_sharpe, proposed_max_dd, proposed_avg_corr, proposed_concentration
        ),
        # Both curves are portfolio-level cumulative equity (starting at 1.0)
        # so the UI can overlay "current" vs "proposed" on a shared axis.
        # Both start at the same intersection window for a meaningful overlay.
        "equity_curve_current": _cumulative_curve(current_returns),
        "equity_curve_proposed": _cumulative_curve(proposed_returns),
    }


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _delta(new_val: Optional[float], old_val: Optional[float]) -> Optional[float]:
    """Return new-old, or None when either side is None.

    166.1 D7 (founder 2026-09-26): a delta against a metric that does not
    exist does not exist either. This used to coerce None to 0.0, which the
    panel rendered as a confident "unchanged" (round-1 SFH HIGH-2). The schema
    and the panel already render None as "—".

    The sign convention is the caller's responsibility (see docstring on
    simulate_add_candidate).
    """
    if new_val is None or old_val is None:
        return None
    return new_val - old_val


def _herfindahl(weights_map: dict[str, float]) -> Optional[float]:
    """Sum of squared weights — the Herfindahl-Hirschman concentration index.

    Range: [1/N, 1]. 1/N is the equal-weight floor, 1 is all capital in
    one strategy. Smaller is more diversified. Returns None when there
    are no weights to score (empty portfolio).
    """
    values = [float(w) for w in weights_map.values() if w is not None]
    if not values:
        return None
    return _safe_float(float(sum(w * w for w in values)))


def _metrics_dict(
    sharpe: Optional[float],
    max_dd: Optional[float],
    avg_corr: Optional[float],
    concentration: Optional[float],
) -> dict[str, Any]:
    return {
        "sharpe": _safe_float(sharpe),
        "max_drawdown": _safe_float(max_dd),
        "avg_correlation": _safe_float(avg_corr),
        "concentration": _safe_float(concentration),
    }


def _zero_deltas() -> dict[str, Any]:
    return {
        "sharpe_delta": 0.0,
        "dd_delta": 0.0,
        "corr_delta": 0.0,
        "concentration_delta": 0.0,
    }


def _cumulative_curve(returns: pd.Series) -> list[dict[str, Any]]:
    """Convert a returns series into a list of {date, value} points where
    value is the cumulative growth factor (starts at ~1 + first return)."""
    if returns.empty:
        return []
    cumulative = (1 + returns).cumprod()
    points: list[dict[str, Any]] = []
    for idx, val in cumulative.items():
        date_str = idx.isoformat() if hasattr(idx, "isoformat") else str(idx)
        # Strip time when the index is a pd.Timestamp at midnight (most
        # daily-returns series are date-only).
        if "T00:00:00" in date_str:
            date_str = date_str.split("T")[0]
        points.append({"date": date_str, "value": _safe_float(float(val))})
    return points


def _empty_result(candidate_id: str, status: str) -> dict[str, Any]:
    """Return a well-formed no-op result when preconditions fail but we
    still want to respond without an HTTP error."""
    return {
        "candidate_id": candidate_id,
        "status": status,
        "overlap_days": 0,
        "partial_history": True,
        "deltas": _zero_deltas(),
        "current": _metrics_dict(None, None, None, None),
        "proposed": _metrics_dict(None, None, None, None),
        "equity_curve_current": [],
        "equity_curve_proposed": [],
    }
