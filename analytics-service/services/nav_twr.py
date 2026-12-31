"""Pure, I/O-free NAV reconstruction + chain-linked time-weighted returns.

Phase 73 (v1.8 Flow-Aware TWR) core. This module is the honest replacement for
the FORMER silent base substitution in
``transforms.trades_to_daily_returns_with_status`` (the
``estimated_start <= 0 -> account_balance`` fallback and the forbidden
zero-to-initial ``prev_equity`` swap) — both REMOVED in Phase 73/74 when that
function was rewired to call this core (see the deletion in this milestone's
diff; those line numbers no longer resolve to that code). It NEVER fabricates a
base:

  1. Reconstruct a per-day NAV series BACKWARD from the real exchange anchor:
     ``NAV_{t-1} = NAV_t - pnl_t - F_t`` (dated flows on their UTC days). The
     terminal NAV is ``anchor_nav - open_unrealized_usd`` (realized basis; the
     uPnL wedge parameter defaults to 0.0 and is Phase 77's job to fill).
  2. Chain-link a true daily time-weighted return with the flow in the
     NUMERATOR (end-of-day convention):
     ``r_t = (NAV_t - NAV_{t-1} - F_t) / NAV_{t-1}``  and cumulative ``Π(1+r)-1``.
  3. Guard EVERY NAV denominator fail-loud (dust / negative / pnl-dominated): the
     day's chain-link breaks and ``computation_status_hint`` becomes
     ``complete_with_warnings`` — a wrong NAV denominator is the harm class this
     whole milestone kills, so we flag, we never substitute a floor. A flow, however
     large, is NOT one of these (164.6.6.2.3 D-05): where a venue supplies the time of
     day of its flows and position opens, a day is split at each flow and every position
     is measured against the capital in the account when it was opened (``DayTiming``);
     elsewhere the flow counts at the end of the day and the strategy says so
     (``flow_timing_day_level``, an annotation, never a warning).

Purity: stdlib + pandas + numpy + in-repo discipline only. No network, no I/O,
no DB, no logging of raw NAV/flow USD values (account-size leak — T-73-02).

``ExternalFlow`` contract (shape only; sourcing/valuation is Phase 75):
    a ``(utc_day_iso: str, usd_signed: float)`` pair — deposit positive,
    withdrawal negative, denominated in USD on its UTC calendar day. Epoch-ms
    and datetime day-keys are tolerated via the shared ``_row_utc_day`` helper.

Discipline mirrors ``services/deribit_txn.py`` (``LedgerValuationError`` ->
``NavReconstructionError``; ``_coerce_float`` contextual fail-loud coercion;
the single shared UTC-day bucketing helper so a midnight-adjacent flow lands on
the same ``t`` as the pnl it offsets — Pitfall #11).
"""
import bisect
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import timedelta
from typing import Any, NamedTuple

import numpy as np
import pandas as pd

# Single shared UTC-day boundary helper for BOTH flow and pnl bucketing. Do NOT
# fork a second date helper — a divergent midnight boundary would land a flow on
# the wrong day and silently mis-attribute a return (Pitfall #11).
from services.account_unit import USD_FLOORS, UnitFloors
from services.deribit_txn import _row_utc_day
from services.tiny_base import is_tiny_base, window_peaks

# ReturnsComputationMeta is imported READ-ONLY — the core extends it additively
# via NavTWRMeta (below); it does NOT modify the transforms.py contract. The two
# existing keys keep their complete/complete_with_warnings semantics; Phase 74
# wires these flags into strategy_analytics.computation_status + the 8 consumers.
from services.transforms import ReturnsComputationMeta

# Dust floor for a NAV denominator (USD). Matches transforms.py
# ``_DUST_BALANCE_THRESHOLD`` — below this a percentage return is gibberish, so
# the day is flagged, never divided. ALIAS of the USD row of the per-unit table
# (``services.account_unit.USD_FLOORS``, the only place the number is written);
# the name is kept so non-MT5 importers are untouched. A non-USD account passes its
# own unit's floors through the ``floors=`` keyword instead (Phase 164.6.6.2, D-07).
DUST_NAV_FLOOR = USD_FLOORS.dust_nav

# P&L-dominated guard ratio (Phase 92 HARD-01): guards a dominating single-day *P&L*
# on a small-but-above-dust prior NAV — the inverse-perpetual near-zero-equity
# blow-up class. (Its former sibling, a flow-dominance ratio, was deleted in
# 164.6.6.2.3 D-05: a flow never drops a day's return.) When the day's P&L
# numerator ``|cur - prev - F_t| >= PNL_DOM_RATIO * NAV_{t-1}`` the resulting
# per-day return ``r`` is |r| >= 10 (>=1,000%/day), which is beyond any
# legitimate daily return: the live blow-up class is 10–100x/day and the phase
# repro emits ~17x/day (research §a). Break the link + flag (NaN, never a
# substituted/clamped value). 10.0 is the founder-tunable, warning-locked default
# — a NO-OP for every normal account so the SC-4 byte-identity pins hold
# (research §h Q3 / Pitfall 5). On a timed day it is judged per cohort against that
# cohort's own base (164.6.6.2.3 D-06).
PNL_DOM_RATIO = 10.0

# 164.6.6.2.3 D-15 (silent-failure hunt F1): the size at which a flow counted at the END of its
# day (the day-level rule, D-07) is flagged as able to inflate that day's return. It is the
# retired flow-dominance condition, ``|F_t| >= 1.0 * NAV_{t-1}`` (the former FLOW_DOM_RATIO),
# kept as an ANNOTATION threshold only: it never drops a day, never breaks the chain and never
# changes the status (D-05 stands). A day with a prior NAV of 150 and a 50,000 deposit that
# earned 500 reads +333% on the end-of-day formula; the day is kept and the factsheet says
# its return can be extreme (``flow_timing_day_level_large``).
FLOW_TIMING_LARGE_RATIO = 1.0

# 229 MT5D-05: the RELATIVE floor under which an inception day's residue is float noise, not
# P&L. The no-timing inception day has no return (D-12), and its P&L (``cur - prev - flow_t``)
# used to vanish into that NaN unseen; it is now counted by name when it clears this floor
# against the day's own scale (``max(|NAV_0|, |F_0|)``). The soak's ``_RETURN_CHECK_TOL`` is the
# 1e-9 precedent. The absolute ``floors.residual_abs_tol`` is deliberately NOT used: it is a
# whole currency unit and would let a sub-dollar day-0 P&L drop unflagged.
_INCEPTION_PNL_NOISE_REL = 1e-9

# Phase 77 FLOW-04 — terminal uPnL wedge materiality (Q5). When the MTM anchor's
# open-uPnL wedge is |open_unrealized_usd|/anchor_nav > 5%, the realized-basis
# terminal is materially below the reported (MTM) anchor and the intra-window NAV
# excludes that uPnL drift — surfaced via ``unrealized_pnl_in_anchor``. Warning-
# only (never alters a return); rides the SAME complete_with_warnings channel as
# the DQ guards. 5% is the smallest wedge that visibly moves the terminal vs a
# typical daily return; it sits above measurement noise and below the account-
# scale guards (DUST_NAV_FLOOR, PNL_DOM_RATIO) and is tuned against real accounts
# at the Phase 78 gate exactly like PNL_DOM_RATIO.
UNREALIZED_MATERIALITY_RATIO = 0.05

# --- DQ-02 flow-coverage terminus retention (per venue) ----------------------
# A deposit older than a venue's deposit/withdrawal-history retention is
# UNFETCHABLE — a genuine coverage gap, not a code bug. Left un-segmented, the
# missing capital drives the early reconstructed NAV <= 0 and is silently
# attributed to performance (the LTP068-inflation class at venue scope). These
# per-venue windows let 76-04 derive a ``flow_coverage_start_day`` so
# ``apply_flow_coverage_terminus`` refuses pre-terminus TWR instead. Named
# explicitly (plan W2) so a >retention-old deposit SEGMENTS + flags rather than
# hard-failing on the construction-sanity residual (which stays ~0 by
# construction even when a flow is merely MISSING vs mis-rolled).
#
# OKX ~90d mirrors the coded trade-history terminus
# (equity_reconstruction.OKX_TRADE_TERMINUS_DAYS = 90, RESEARCH A3). Bybit ~365d
# per the trade-history precedent (the "Bybit last 365 days" fetch bound in
# job_worker.run_derive_broker_dailies_job); named with that citation because the
# exact deposit-history window is
# LOW-confidence and 365d is the safe (over-segmenting) direction. Binance has no
# known deposit-history cap → None → never segments.
# CORRECTED 2026-12-10 (274 gap closure): plan 274-05 bounded Binance flows at the 85-day income
# reach; that bound made marks older than it read pre-bound flows as P&L (review R3-H1, R3-H2),
# so flows are fetched from history again and
# ``job_worker._drop_binance_flows_before_the_series`` keeps a pre-history flow from opening
# invented days.
OKX_DEPOSIT_TERMINUS_DAYS: int = 90
BYBIT_DEPOSIT_TERMINUS_DAYS: int = 365
BINANCE_DEPOSIT_TERMINUS_DAYS: int | None = None
FLOW_TERMINUS_DAYS_BY_VENUE: dict[str, int | None] = {
    "okx": OKX_DEPOSIT_TERMINUS_DAYS,
    "bybit": BYBIT_DEPOSIT_TERMINUS_DAYS,
    "binance": BINANCE_DEPOSIT_TERMINUS_DAYS,
}


class NavTWRMeta(ReturnsComputationMeta, total=False):
    """Extends ``ReturnsComputationMeta`` (read-only from transforms.py) with the
    additive DQ-01 NAV-denominator guard flags. ``total=False`` so a guard key is
    present only when it fired. The inherited keys keep their required semantics:
    the core never uses heuristic capital and reads no balance, so
    ``used_heuristic_capital``/``balance_error`` are always False here.
    ``computation_status_hint`` is ``complete_with_warnings`` when any guard
    fired, else ``complete`` (same convention as transforms._build_meta)."""

    dust_nav_guard: bool
    negative_nav_guard: bool
    # The flow-dominance guard is RETIRED (164.6.6.2.3 D-05) and is deliberately NOT declared
    # here: nothing emits it. A STORED flag is carried only through ``NAV_TWR_LEGACY_GUARD_KEYS``.
    # Phase 92 HARD-01: the day's P&L numerator dwarfed a small-but-above-dust
    # prior NAV (``|cur - prev - F_t| >= PNL_DOM_RATIO * NAV_{t-1}``; on a timed day
    # judged per cohort against that cohort's own base, 164.6.6.2.3 D-06) — the
    # inverse-perpetual near-zero-equity blow-up. Guards a dominating P&L day.
    # Break-and-flag (NaN, never substitute); rides the SAME
    # complete_with_warnings channel. A BOOL only — never the raw NAV/P&L
    # magnitude (account-size leak, T-73-02 / :24-25 leak discipline).
    pnl_dominated_guard: bool
    # DQ-02: a flow-coverage retention gap segmented the series at a terminus
    # (pre-terminus TWR refused). 76-04 lifts this into the DataQualityFlags
    # TypedDict + the 74-03 promotion predicate; here it rides the SAME
    # complete_with_warnings channel as the DQ-01 guards (no parallel status).
    flow_coverage_incomplete: bool
    # Phase 77 FLOW-04 — the MTM anchor's open uPnL wedge is material
    # (|open_unrealized_usd|/anchor > UNREALIZED_MATERIALITY_RATIO). Rides the same
    # complete_with_warnings channel as the DQ-01/DQ-02 guards; NO parallel status.
    unrealized_pnl_in_anchor: bool
    # MUST-2 (v1.8) — the open-uPnL wedge FIELD was unreadable on a MTM venue
    # (Deribit session_upl / OKX upl absent-or-garbled while the anchor read
    # cleanly). Set by the broker wiring (job_worker), NOT the pure core — same
    # pattern as flow_coverage_incomplete — so a wrong assumed field name is
    # LOUD (complete_with_warnings) rather than a silent 0-wedge overstatement.
    unrealized_pnl_unreadable: bool
    # DQ-03 (§6.2) — an INTERIOR chain break: the cumulative figure compounds
    # ONLY the maximal contiguous post-break suffix (never bridges the gap). Set
    # from cumulative_twr_segmented's own break-detection (one detector) and
    # rides the SAME complete_with_warnings channel as the DQ-01/DQ-02 guards;
    # NO parallel status.
    twr_chain_broken: bool
    # Phase 82 — Deribit option rows OUTSIDE their currency's summary coverage
    # window (pre-2025-01-12 rollout, or the live trailing edge) fell back to
    # cash-basis `change`: premium swings PERSIST there (no summary channel exists
    # to re-attribute them, and none ever will — exchange-side rollout, not a data
    # error). The in-core value is the sorted list of affected ``"{ccy}:{day}"``
    # buckets (useful for logs/harness). Set by the broker wiring (job_worker), NOT
    # the pure core — same pattern as unrealized_pnl_unreadable. F3: the LIST does
    # NOT survive to the factsheet — at the broker→CSV boundary
    # (job_worker._prestamp_flags, analytics_runner data_quality_flags) it COLLAPSES
    # to a boolean DQ-flag exactly like every other guard key (the persisted
    # data_quality_flags carries `True`, not the buckets). A NON-EMPTY list is
    # truthy → rides the SAME complete_with_warnings channel (founder-lp strict mode
    # withholds warned accounts automatically). Registered in NAV_TWR_GUARD_KEYS so
    # the flag alone promotes the status (Q6).
    pre_summary_rollout_option_dailies: list[str]
    # Phase 132 (SMTM-01) — the smoothed_mtm THIRD basis: option instruments whose
    # daily marks have aged past the ~2.5yr Deribit mark-retention horizon fell back
    # to cash-basis `change` for those (ccy, day) buckets (the ΔMTM redistribution
    # cannot reach un-fetchable marks; partial marks are NEVER interpolated — they
    # fail loud). The redistribution TOTAL stays honest (telescoping); only those
    # daily attributions are caveated. The in-core value is the sorted list of
    # affected ``"{ccy}:{day}"`` buckets; set by the broker wiring (job_worker's
    # smoothed pass), NOT the pure core — the SAME worker-stamped pattern as
    # ``pre_summary_rollout_option_dailies``. F3: the LIST does NOT survive to the
    # factsheet — at the broker→CSV boundary it COLLAPSES to a boolean DQ-flag
    # exactly like every other guard key. Registered in NAV_TWR_GUARD_KEYS so the
    # flag alone promotes the status.
    pre_mark_retention_option_dailies: list[str]
    # Phase 164.6.6.2 (D-25) — an ANNOTATION, never a warning: at least one MEASURED
    # day's starting balance was below the unit's ``material_equity`` (BTC 1e-4). The day
    # is kept exact and the chain is NOT broken; the factsheet says "measured on a very
    # small balance". Present only when it fired. ⛔ Deliberately NOT a member of
    # ``NAV_TWR_GUARD_KEYS`` (no promotion to ``complete_with_warnings``, no entry in the
    # warn-flag bridges) and not counted by ``twr_chain_broken``: it rides its own
    # present-only carry exactly like ``native_unit``. The two siblings are in-process
    # counts for logs and tests only: ``small_base_measured_days`` is how many measured
    # days it covers and ``small_base_measured_min_nav`` the smallest prior NAV among them.
    # Only the bool is persisted (the min NAV is an account-size magnitude, T-73-02).
    small_base_measured: bool
    small_base_measured_days: int
    small_base_measured_min_nav: float
    # Phase 164.6.6.2.3 (D-07) — an ANNOTATION, never a warning: at least one day carrying a
    # deposit or withdrawal was measured WITHOUT a time of day for the flow, so the flow
    # counts at the end of that day (today's end-of-day convention) instead of against the
    # capital each position was opened on. Present only when it fired. ⛔ Deliberately NOT a
    # member of ``NAV_TWR_GUARD_KEYS`` (no promotion to ``complete_with_warnings``) and not
    # a chain break: it rides its own present-only carry exactly like ``small_base_measured``.
    # Only the BOOL is persisted. The two ints are in-process counts for logs and tests:
    # ``flow_timing_day_level_days`` is how many such days, ``flow_timing_timed_days`` how
    # many days were measured on a ``DayTiming``. Neither is an amount (T-73-02).
    flow_timing_day_level: bool
    flow_timing_day_level_days: int
    flow_timing_timed_days: int
    # Phase 164.6.6.2.3 (D-15, silent-failure hunt F1) — an ANNOTATION, never a warning, never a
    # guard: at least one MEASURED day-level flow day carried a flow at least as large as the
    # day's prior NAV (``|F_t| >= FLOW_TIMING_LARGE_RATIO * NAV_{t-1}``, the retired
    # flow-dominance condition). The day keeps its end-of-day return and the chain is not
    # broken; the factsheet says its return can be extreme. Present only when it fired. Same
    # carry as ``small_base_measured`` (deliberately NOT in ``NAV_TWR_GUARD_KEYS``). Only the
    # BOOL is persisted; ``flow_timing_day_level_large_days`` is an in-process count (T-73-02).
    flow_timing_day_level_large: bool
    flow_timing_day_level_large_days: int
    # 229 MT5D-05 — an ANNOTATION, never a warning, never a guard: an inception day (day 0 of a
    # full-history account) with NO ``DayTiming`` has no return (D-12: pre-history capital is
    # zero, so there is no base to book a return against) but carried real P&L, which is now
    # counted by name instead of vanishing into the NaN. A deposit-only day (P&L within float
    # noise) raises nothing. Present only when it fired; same carry as
    # ``flow_timing_day_level_large`` (deliberately NOT in ``NAV_TWR_GUARD_KEYS``). Only the BOOL
    # is persisted; ``inception_day_pnl_dropped_days`` is an in-process count and the amount
    # never leaves ``chain_linked_twr`` (T-73-02).
    inception_day_pnl_dropped: bool
    inception_day_pnl_dropped_days: int
    # MT5-12 (D-15/D-16) — the SERIES-COMPLETENESS VERDICT: the producing combiner's
    # judgement of whether the raw venue inputs it consumed were WHOLE. One of
    # ``broker_dailies.SERIES_COMPLETENESS_VALUES``; stamped by the combiner that
    # read the inputs, because nothing downstream can re-derive it from the series.
    #
    # ⛔ NOT a member of ``NAV_TWR_GUARD_KEYS`` below, and that exclusion is
    # load-bearing, not an oversight. Membership in that tuple is what
    # ``job_worker._prestamp_flags`` iterates to promote ``computation_status`` to
    # ``complete_with_warnings`` — a status the publish gate PASSES. Routing a
    # GATING signal through the promotion channel would make it invisible to the
    # very gate it exists to feed: the fail-open trap. It rides its own column to
    # its own allow-list check instead.
    #
    # ⚠️ ``total=False`` (inherited from this TypedDict's declaration) means mypy
    # pins the key's TYPE where it is present but CANNOT flag a return path that
    # OMITS it. Required-ness is enforced at RUNTIME by the derive persist-seam
    # assert in ``job_worker``, which refuses to write a series whose combiner
    # returned no verdict. Do not claim the type checker enforces presence.
    series_completeness: str
    # Phase 188 TINYBASE (D-02, D-03) — the FOURTH member of the "this day has no return" family:
    # at least one day's starting NAV was positive and tiny against the previous 30 calendar days'
    # peak (``services.tiny_base``), so one ordinary move on what was left would read as +47%.
    # The day is NaN (never substituted), the chain breaks there exactly like a dust or
    # P&L-dominated day (D-04: before a key's first stored mark a left-out day restarts the
    # headline the day after), and the real P&L is kept. ``tiny_base_guard`` is a BOOL and a
    # member of ``NAV_TWR_GUARD_KEYS`` (it promotes to ``complete_with_warnings`` like the dust
    # guard). ``tiny_base_days`` is the ascending list of ISO days left out; ``tiny_base_day_pnl``
    # maps each of them to that day's P&L, ``cur - prev - F_t``. Both are ANNOTATIONS in
    # ``NAV_TWR_ANNOTATION_KEYS``, never guard keys, so no pre-stamp or lift loop persists them.
    # ⛔ ``tiny_base_day_pnl`` holds AMOUNTS and is in-process only (the
    # ``small_base_measured_min_nav`` precedent, T-73-02): it is handed to
    # ``key_inputs.dropped_day_pnl`` (the field that already stores day P&L) and nowhere else,
    # and never logged.
    tiny_base_guard: bool
    tiny_base_days: list[str]
    tiny_base_day_pnl: dict[str, float]
    # Phase 261 R3-07 — a switched account's USD run could not be estimated from holdings, so its
    # mixed days are withheld by name and the earlier USD returns are NOT adjusted for the coin held
    # during the move. A BOOL and a member of ``NAV_TWR_GUARD_KEYS`` (it promotes to
    # ``complete_with_warnings``); no amount and no day list rides it (T-73-02).
    mixed_days_unvalued: bool


# SHOULD-1 (specialist-types): the ONE source of truth for the additive
# NavTWRMeta warn-flag key set. Every downstream registry that promotes / lifts /
# pre-stamps these flags (transforms._merge_status_meta, analytics_runner's lift +
# promotion + broker-reconcile lists, job_worker's broker pre-stamp) iterates THIS
# tuple instead of hand-restating the literal keys, so adding a guard is a one-line
# edit that propagates by construction rather than silently dropping in any
# registry a future edit forgets. Kept as a plain tuple (not derived from
# ``NavTWRMeta.__annotations__``) so the ORDER is deterministic and the two
# inherited non-guard keys (used_heuristic_capital / balance_error) are excluded;
# a unit test pins ``set(NAV_TWR_GUARD_KEYS) <= set(NavTWRMeta.__annotations__)``.
NAV_TWR_GUARD_KEYS: tuple[str, ...] = (
    "dust_nav_guard",
    "negative_nav_guard",
    "pnl_dominated_guard",
    "flow_coverage_incomplete",
    "unrealized_pnl_in_anchor",
    "unrealized_pnl_unreadable",
    "twr_chain_broken",
    "pre_summary_rollout_option_dailies",
    "pre_mark_retention_option_dailies",
    # 188 D-02: a day whose starting NAV is a sliver of the 30-day peak has no return.
    "tiny_base_guard",
    # 261 R3-07: a switched account's USD run could not be estimated from holdings, so its mixed
    # days are withheld and its earlier USD returns are not adjusted for the coin held during the move.
    "mixed_days_unvalued",
)

# 164.6.6.2.3 D-05 / D-14: guard keys that are RETIRED. CARRY-ONLY: no code emits them after
# D-05 (a flow, however large, never drops a day), so they are in neither ``NAV_TWR_GUARD_KEYS``
# nor ``NavTWRMeta``. They are read in exactly two places: the CSV-bridge carry in
# ``analytics_runner.run_csv_strategy_analytics`` (a stored row keeps its old flag, and the
# ``complete_with_warnings`` it earned, until the Wave 5 recompute re-derives the row, D-14:
# "Stored rows keep their old flags until the Wave 5 recompute") and the composite drop-stale
# loop in ``job_worker.run_stitch_composite_job`` (a composite recompute is a fresh computation
# from members, so it pops them). A fresh derive's pre-stamp never carries one.
NAV_TWR_LEGACY_GUARD_KEYS: tuple[str, ...] = ("flow_dominated_guard",)

# D-25: the flags ``chain_linked_twr`` may return that are ANNOTATIONS, not warnings. They
# are deliberately outside ``NAV_TWR_GUARD_KEYS``: ``_build_nav_meta`` neither promotes the
# status on them nor does any guard-key bridge carry them (see ``small_base_measured``).
NAV_TWR_ANNOTATION_KEYS: tuple[str, ...] = (
    "small_base_measured",
    "small_base_measured_days",
    "small_base_measured_min_nav",
    "flow_timing_day_level",
    "flow_timing_day_level_days",
    "flow_timing_timed_days",
    "flow_timing_day_level_large",
    "flow_timing_day_level_large_days",
    # 229 MT5D-05: the inception day whose P&L the no-timing branch has no return for, counted
    # by name (a bool and an in-process count, never the amount).
    "inception_day_pnl_dropped",
    "inception_day_pnl_dropped_days",
    # 188 D-02: the days the tiny-base guard left out, and their P&L (an amount, in-process
    # only, T-188-06). Deliberately NOT in NAV_TWR_GUARD_KEYS: no loop that persists or lifts
    # guard keys may ever iterate an amount.
    "tiny_base_days",
    "tiny_base_day_pnl",
)

# A carry-only key must not also be an emitted guard or an annotation: it would then be
# carried by two loops with different promotion rules. Checked at import so a future edit
# that re-adds the retired key to the guard tuple fails at once, not in a downstream test.
assert not (
    set(NAV_TWR_LEGACY_GUARD_KEYS)
    & (set(NAV_TWR_GUARD_KEYS) | set(NAV_TWR_ANNOTATION_KEYS))
), "NAV_TWR_LEGACY_GUARD_KEYS must be disjoint from the guard and annotation tuples"


class NavReconstructionError(ValueError):
    """A NAV/TWR input could not be structurally reconstructed — permanent and
    structural (a schema-drifted flow amount, an undatable flow, an orphan flow
    day), NOT a transient network condition. Mirrors
    ``deribit_txn.LedgerValuationError`` so the worker's network over-catch
    cannot mistake a structural failure for a retryable one."""


def _coerce_float(value: Any, *, field: str, row: Mapping[str, Any]) -> float:
    """Coerce an untrusted numeric field to ``float`` or fail loud with context.

    Raises ``NavReconstructionError`` (permanent, structural) rather than a bare
    ``ValueError``/``TypeError`` — mirrors ``deribit_txn._coerce_float`` so every
    malformed pnl/flow value fails to a permanent gate, never a silent NaN.

    NaN/Inf are rejected too: ``float('nan')`` parses without a ``ValueError``,
    but a non-finite anchor/pnl/flow would sail past every DQ denominator guard
    (all ``nan <op>`` comparisons are False) and emit a silent NaN return stamped
    ``complete`` — the very "invalid presented as valid" harm this module exists
    to prevent. Fail loud at the single input choke point instead."""
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise NavReconstructionError(
            f"nav_twr non-numeric {field}={value!r} (row={dict(row)!r})"
        ) from exc
    if not np.isfinite(result):
        raise NavReconstructionError(
            f"nav_twr non-finite {field}={value!r} (row={dict(row)!r})"
        )
    return result


def _flows_to_daily_usd(external_flows: Sequence[Any] | None) -> pd.Series:
    """Sum signed external-flow USD per UTC calendar day.

    ``external_flows`` is a sequence of ``(utc_day_iso, usd_signed)`` pairs
    (deposit +, withdrawal −). Two flows on the same UTC day collapse to one
    summed row. Returns an empty float Series when there are no flows. The
    day-key uses the SAME ``_row_utc_day`` helper as pnl bucketing so a
    midnight-adjacent flow cannot drift onto the wrong day."""
    if not external_flows:
        return pd.Series(dtype=float, name="flows")

    sums: dict[str, float] = defaultdict(float)
    for i, flow in enumerate(external_flows):
        # Indexed access (not a positional unpack) so a 4-field ``ExternalFlow``
        # (native channel populated, Phase 79) AND a bare ``(day, usd)`` 2-tuple
        # both read their first two fields. usd_signed stays authoritative here.
        day_raw, usd_raw = flow[0], flow[1]
        day = _row_utc_day(day_raw)  # 'YYYY-MM-DD' (fails loud if undatable)
        usd = _coerce_float(
            usd_raw, field="usd_signed", row={"index": i, "day": day}
        )
        sums[day] += usd

    ordered_days = sorted(sums)
    # Pin the datetime unit to `[us]` — the single canonical unit the analytics
    # daily-returns path uses so a flow index unions cleanly with the pnl index
    # regardless of pandas' version-dependent unit inference (#593 pandas 3.0).
    index = pd.DatetimeIndex(
        [pd.Timestamp(d) for d in ordered_days]
    ).as_unit("us")
    return pd.Series([sums[d] for d in ordered_days], index=index, name="flows")


def _union_flow_days(daily_pnl: pd.Series, flows_by_day: pd.Series) -> pd.Series:
    """Union the external-flow days INTO the daily-pnl index so a flow on a day
    with no return-bearing row becomes a valid zero-pnl NAV day.

    The pnl index is built from cash-bearing rows only (``transforms``'
    ``groupby("date").sum()`` / ``txn_rows_to_daily_records``), so a flow on a day
    with NO trade — an initial deposit before the first trade, or a terminal /
    quiet-day withdrawal (the LTP068 shape) — is dated OUTSIDE that index. Left
    alone it is an ORPHAN that ``_align_flows`` rejects, permanently FAILING the
    whole job for the MAJORITY of real flow-bearing accounts (HIGH-1).

    Placing every flow day into the index (pnl filled 0.0) makes such a day
    flow-neutral: ``pnl_t == 0`` and ``F_t == flow`` so
    ``r_t == (NAV_t - NAV_{t-1} - F_t)/NAV_{t-1} == 0`` (the union changes WHICH
    days exist, never the guard math; a flow of any size is never a reason to drop
    the day, 164.6.6.2.3 D-05). Realized cash is never lost: every flow day
    is represented. Flow-less input is returned unchanged (SC-4 byte-identity)."""
    if flows_by_day is None or flows_by_day.empty:
        return daily_pnl
    if daily_pnl.empty:
        # No return-bearing rows at all: every day is a pure-flow (r_t == 0) day.
        return pd.Series(0.0, index=flows_by_day.index, name="daily_pnl")
    new_days = flows_by_day.index.difference(daily_pnl.index)
    if len(new_days) == 0:
        return daily_pnl  # every flow already lands on a return-bearing day
    union_index = daily_pnl.index.union(flows_by_day.index)  # sorted DatetimeIndex
    return daily_pnl.reindex(union_index, fill_value=0.0)


def _align_flows(flows_by_day: pd.Series, index: pd.Index) -> pd.Series:
    """Align a per-day flow Series onto ``index`` (the pnl/NAV timeline).

    Days in ``index`` with no flow are filled with 0.0 (a genuine no-flow day).

    A flow dated on a day NOT present in ``index`` fails loud. This is now a
    DEFENSIVE INVARIANT rather than the primary flow-placement mechanism:
    ``reconstruct_nav_and_twr`` unions every flow day into the pnl index up front
    (``_union_flow_days``, HIGH-1), so a legitimate quiet-day/boundary flow is
    ALWAYS present here and is never rejected. Reaching this raise means the
    union was bypassed (a future refactor regressed the invariant) — fail loud
    rather than silently drop realized cash via ``reindex`` (never lose cash)."""
    if flows_by_day is None or flows_by_day.empty:
        return pd.Series(0.0, index=index, name="flows")

    orphans = flows_by_day.index.difference(index)
    if len(orphans) > 0:
        raise NavReconstructionError(
            f"nav_twr flow(s) dated outside the return window: "
            f"{[str(d) for d in orphans]}"
        )
    return flows_by_day.reindex(index, fill_value=0.0)


def reconstruct_nav(
    daily_pnl: pd.Series, terminal_nav: float, flows_by_day: pd.Series
) -> pd.Series:
    """Roll the daily NAV series BACKWARD from the terminal anchor.

    ``NAV_{t-1} = NAV_t - pnl_t - F_t``; the NAV at the last index equals
    ``terminal_nav`` exactly. Both ``pnl_t`` and ``F_t`` are fail-loud coerced.
    Returned Series is indexed by ``daily_pnl.index`` (end-of-day NAV per day).
    """
    if daily_pnl.empty:
        return pd.Series(dtype=float, name="nav")

    index = daily_pnl.index
    flows = _align_flows(flows_by_day, index).to_numpy(dtype=float)
    pnl = np.array(
        [
            _coerce_float(v, field="daily_pnl", row={"day": str(index[i])})
            for i, v in enumerate(daily_pnl.to_numpy())
        ]
    )
    terminal = _coerce_float(terminal_nav, field="terminal_nav", row={})

    n = len(index)
    nav = np.empty(n, dtype=float)
    nav[n - 1] = terminal
    for t in range(n - 1, 0, -1):
        nav[t - 1] = nav[t] - pnl[t] - flows[t]

    return pd.Series(nav, index=index, name="nav")


# 164.6.6.2.3 D-10 venue timing measurement (2026-10-11): which venues carry BOTH a flow
# instant and a position-open instant on the path that builds their daily series. A venue
# earns a ``DayTiming`` only when both exist; every other venue uses today's day-level rule
# (D-07: the flow counts at the end of the day, annotated ``flow_timing_day_level``, never
# a warning, and no time is ever invented).
#   * MT5: both. Balance/credit/bonus deals carry ``time_msc``; the first entry-in deal of
#     a ``position_id`` is the position's open. Intraday (``broker_dailies._fold_mt5_deals``).
#   * Deribit: DAY LEVEL on the founder's recorded answer FLOWTIMING-Q2 (2026-10-11, ACCEPT;
#     CONTEXT.md). The raw log has ms timestamps and open/close sides, but its cash / MTM /
#     smoothed-MTM series bases do not attribute P&L to a position, so there is no open
#     instant to pair with a flow. Intraday Deribit timing is booked as
#     [164.6.6.2.3-DERIBIT-INTRADAY-TIMING]. Its day 0 is still the inception day
#     (``native_nav.reconstruct_native_nav_and_twr`` passes ``full_history``).
#   * OKX: day level. Flow rows carry a timestamp, but the realized P&L comes from account
#     bills (per-bill timestamp, no open), so no open instant pairs with a flow.
#   * Bybit: day level. Closed-pnl rows carry only ``createdTime`` and are summed per day.
#   * Binance: day level. Income events (realized P&L, commission) are summed per day.
#   * sFOX: day level. The NAV is a sampled end-of-day balance history with no positions.
#   * CSV (a hand upload, or the broker-to-CSV bridge): no flows on an upload; the bridge
#     carries the broker's day-level series. Day level, and no guard is re-run on the bridge.


class DayTiming(NamedTuple):
    """One UTC day's intraday record, pure data built by a venue fold (164.6.6.2.3).

    ``flows``: ``(instant_ms, signed_amount)`` per external flow, ascending by instant
    (deposit +, withdrawal -), in the same unit as the NAV series. ``pnl``:
    ``(open_instant_ms | None, cash_effect, realized_instant_ms)`` per trading cash effect.
    ``open_instant_ms`` is when the POSITION that produced the cash was opened, and ``None``
    means it was opened before this UTC day (D-04: it belongs to the start-of-day base).
    ``realized_instant_ms`` is when the cash itself reached the account (the instant of the
    deal that booked it); it is validated (never before its open) but the D-17 telescoping
    base does not read it. Every instant is UTC epoch milliseconds
    (D-08).

    A fold that cannot resolve an instant MUST NOT build a record for that day: the day
    then takes the day-level rule and says so (D-07). Nothing here, and nothing in
    ``chain_linked_twr``, ever supplies a default instant (never invent a time)."""

    flows: tuple[tuple[int, float], ...]
    pnl: tuple[tuple[int | None, float, int], ...]


def _is_instant(value: object) -> bool:
    """An integer epoch-ms instant (a bool is an int subclass and is NOT an instant)."""
    return isinstance(value, (int, np.integer)) and not isinstance(value, bool)


def _validate_day_timing(timing: DayTiming, *, day: object) -> None:
    """Fail loud on a malformed ``DayTiming`` (the venue-fold trust boundary).

    Instants must be integers, flows must be ascending by instant (the cohort split is a
    bisect over them), and every amount must be finite. The message names the day and the
    field, never an amount (T-73-02)."""
    previous: int | None = None
    for i, (instant, amount) in enumerate(timing.flows):
        row = {"day": str(day), "flow_index": i}
        if not _is_instant(instant):
            raise NavReconstructionError(f"nav_twr DayTiming flow instant is not an int ({row})")
        if previous is not None and instant < previous:
            raise NavReconstructionError(f"nav_twr DayTiming flows not ascending ({row})")
        previous = int(instant)
        _coerce_float(amount, field="timing_flow", row=row)
    for i, (open_instant, cash, realized_instant) in enumerate(timing.pnl):
        row = {"day": str(day), "pnl_index": i}
        if open_instant is not None and not _is_instant(open_instant):
            raise NavReconstructionError(f"nav_twr DayTiming open instant is not an int ({row})")
        if not _is_instant(realized_instant):
            raise NavReconstructionError(
                f"nav_twr DayTiming realized instant is not an int ({row})"
            )
        if open_instant is not None and realized_instant < open_instant:
            # Cash cannot reach the account before the position that produced it opened.
            raise NavReconstructionError(
                f"nav_twr DayTiming cash is realized before its position opened ({row})"
            )
        _coerce_float(cash, field="timing_pnl", row=row)


def _judged_cohorts(
    prev: float, timing: DayTiming, *, inception: bool
) -> list[tuple[float, float]]:
    """The ``(base, pnl)`` of every cohort that is MEASURED on a timed day (D-02/D-17).

    A zero-amount flow is dropped first: it moves no capital, so it must not split the
    day (D-16: a zero flow is a no-op, and the return is continuous as a flow tends to 0).

    A P&L entry belongs to cohort ``bisect_right(flow_instants, open)``: a flow at the
    exact instant of an open counts FIRST, because a deposit funds the trade (D-09). An
    entry opened before the day (``None``) belongs to cohort 0, the start-of-day base
    (D-04).

    The base is the TELESCOPING base (D-17, founder 2026-10-13, amending D-16):
    ``B_0 = prev`` and ``B_k = B_{k-1} + P_{k-1} + F_k``, where ``P_{k-1}`` is the earlier
    cohort's FULL day P&L, realized or not, and ``F_k`` is the flow that opens cohort
    ``k``. So ``B_k = prev + sum(P_j, j < k) + sum(F_j, j <= k)``. The product of the
    cohort returns then telescopes to ``(prev + sum P) / prev`` as every flow tends to 0,
    in every shape, overlap included: a zero flow is an exact no-op and the day return is
    continuous as a flow tends to 0 (D-16's two required invariants). Only the position's
    own open time orders the cohorts; no mark-to-market input is read.

    A cohort ``k >= 1`` with no P&L is skipped: nothing was opened on that capital, so it
    has no return and no guard (its flow still enters every later base). A cohort 0 with
    P&L is always measured, on the start-of-day base. A cohort 0 with NO P&L is skipped
    when it is an inception day's (a full-history account has no capital before its first
    deposit, D-12) and, on EVERY day, when a later cohort of the same day holds P&L
    (MT5D-04, CONTEXT 2026-11-24 "Empty cohort 0"): nothing was opened on the start-of-day
    capital, so judging it would drop a re-funding day into an emptied account on a base
    of about zero while the money that was measured sits in the later cohort. A day on
    which no later cohort holds P&L keeps today's behaviour: cohort 0 is judged (a flow-only
    day keeps its zero return on a healthy base and its base guard on an emptied one).
    Phase 188's tiny-base test is not decided here: it runs afterwards at the
    ``chain_linked_twr`` call site on the day's starting NAV, so a re-fund into a sliver
    (``services.tiny_base``) is still left out.

    Accepted cost (D-17, recorded not hidden): an earlier cohort's P&L that is realized
    only AFTER a later cohort's open still counts as capital in that later base. That is an
    approximation of the equity at the open, not the cash realized at it. Measured against
    the literal "realized at the open" base it moves a return by under 1 bp on the non-tiny
    cases (a 100k deposit on a 10k account: 11.000% literal vs 10.991% telescoping). The
    literal base was dropped because it jumped 3.0000% to 3.0200% for a $0.000001 flow
    whenever an earlier position was still open at a later open (R2-02)."""
    flows = [(instant, amount) for instant, amount in timing.flows if amount != 0.0]
    instants = [instant for instant, _ in flows]
    n_cohorts = len(flows) + 1
    cohort_pnl = [0.0] * n_cohorts
    for open_instant, cash, _realized_instant in timing.pnl:
        k = 0 if open_instant is None else bisect.bisect_right(instants, open_instant)
        cohort_pnl[k] += cash
    # MT5D-04: a later cohort holding P&L means the day has measured capital after its flows.
    later_judged = any(cohort_pnl[k] != 0.0 for k in range(1, n_cohorts))
    judged: list[tuple[float, float]] = []
    capital = prev  # prev plus the flows of cohorts 1..k plus the P&L of cohorts 0..k-1
    for k in range(n_cohorts):
        if k > 0:
            capital += flows[k - 1][1]
        pnl = cohort_pnl[k]
        if pnl == 0.0 and (k > 0 or inception or later_judged):
            # Nothing was opened on this capital: an inception day's cohort 0 has none
            # before the first deposit (D-12), and an empty cohort 0 is skipped whenever a
            # later cohort holds P&L (MT5D-04). Its flow already sits in ``capital``.
            continue
        judged.append((capital, pnl))
        capital += pnl
    return judged


def _timed_day_return(
    prev: float, timing: DayTiming, floors: UnitFloors, *, inception: bool
) -> tuple[float, str | None]:
    """One timed day's return ``prod_k(1 + P_k / B_k) - 1`` and the guard key that broke
    it, if any (164.6.6.2.3 D-02/D-03/D-16/D-17).

    Each position is measured against the capital in the account when it was opened (the
    earlier flows and the earlier cohorts' day P&L, the D-17 telescoping base), and the sub-period
    returns are chain-linked (a true time-weighted return,
    never an end-of-day flow assumption where timestamps exist). The D-06 guards are judged
    PER COHORT against that cohort's own base, the base D-02 defines: negative, dust, then
    the P&L-dominated test (the day-level path keeps its whole-day test). A guard returns
    ``(nan, key)``, a day with nothing to measure returns ``(nan, None)``, and no base is
    ever clamped, floored or substituted. No flow, however large, is a reason to drop a
    cohort (D-05)."""
    judged = _judged_cohorts(prev, timing, inception=inception)
    if not judged:
        # An inception day holding no P&L at all: a deposit-only first day. Nothing was
        # measured, which is not a defect (D-12).
        return float("nan"), None
    growth = 1.0
    for base, pnl in judged:
        key = _guard_denominator(base, floors.dust_nav)
        if key is not None:
            return float("nan"), key
        if abs(pnl) >= PNL_DOM_RATIO * base:
            return float("nan"), "pnl_dominated_guard"
        growth *= 1.0 + pnl / base
    return growth - 1.0, None


def chain_linked_twr(
    nav: pd.Series,
    daily_pnl: pd.Series,
    flows_by_day: pd.Series,
    *,
    prev0: float | None = None,
    floors: UnitFloors = USD_FLOORS,
    timing: Mapping[pd.Timestamp, DayTiming] | None = None,
    full_history: bool = False,
    inception_certified: bool = False,
) -> tuple[pd.Series, dict[str, Any]]:
    """Chain-link the daily time-weighted return from a reconstructed NAV series.

    ``r_t = (NAV_t - NAV_{t-1} - F_t) / NAV_{t-1}`` — the external flow sits in
    the NUMERATOR (end-of-day convention), never in the base. ``NAV_{t-1}`` is
    the prior day's reconstructed closing NAV; for the first day it is the
    reconstructed pre-history capital ``NAV_0 - pnl_0 - F_0``.

    This function handles only the intrinsic zero-NAV break (a ``NAV_{t-1}`` of
    exactly 0 would divide by zero): that day's return is omitted and the
    ``negative_nav_guard`` flag is raised. The threshold-based dust / negative
    guards live in the fail-loud guard block (DQ-01) which generalises this same
    break — see ``_guard_denominator``. A flow, however large, is no longer one of
    them (164.6.6.2.3 D-05). Phase 92 adds one
    more break at THIS call site: the ``pnl_dominated_guard``
    NaN-breaks a day whose P&L numerator
    dwarfs a small-but-above-dust prior NAV (``|pnl_t| >= PNL_DOM_RATIO * prev``)
    — it lives here, not in ``_guard_denominator``, because that helper is not
    passed the day's P&L.

    ``prev0`` (§1.4, App A #2) is an ADDITIVE keyword. ``prev0=None`` (default)
    keeps EXACTLY today's arithmetic — day-0 ``prev`` is the reconstructed
    ``NAV_0 - pnl_0 - F_0`` from ``daily_pnl.iloc[0]``, so every existing caller
    and test is byte-identical (SC-4). It exists because ``daily_pnl.iloc[0]``
    has no meaning once ``pnl`` is per-currency native: the per-currency
    native-unit core (Phase 79-02, §1.4) injects the pre-history capital valued at
    day-0 marks, ``prev0_usd``, instead. When ``prev0`` is set,
    day-0 ``prev`` is that supplied value (fail-loud coerced via ``_coerce_float``)
    and the ``_guard_denominator`` guards apply to it UNCHANGED.

    ``timing`` (164.6.6.2.3 D-02/D-03) is an ADDITIVE keyword, a ``{utc_day: DayTiming}``
    map built by a venue fold. A day it holds is measured by ``_timed_day_return``: each
    position against the capital in the account when it was opened, the sub-periods
    chain-linked. Every other day, and every day when ``timing=None`` (default), runs
    EXACTLY today's end-of-day arithmetic, so every existing caller and test is
    byte-identical (SC-4).

    ``full_history`` (164.6.6.2.3 D-01/D-12, default ``False`` = byte-identical) declares
    that the series starts at the account's inception, so the capital before its first
    deposit is zero by construction. Day 0 is then the INCEPTION day when it carries a
    positive flow and its reconstructed base is within ``floors.residual_abs_tol`` of zero:
    float residue of either sign on that base is not evidence of a defect, so no dust or
    negative flag is raised for it. With a ``DayTiming`` the positions opened after the
    first deposit are measured against it (day 0 gets a real return); without one day 0
    has no return and no warning. An interior near-zero base, a real negative day-0 base
    and any day-0 P&L on a zero base keep their guards (D-06).

    ``inception_certified`` (default ``False`` = byte-identical, 164.6.6.2.3 round 1 WR-03)
    is for a caller whose OWN reconciliation gate already certified that the day-0 base is the
    pre-history zero (the native core's section-5 gate, which accepts a per-currency dust up to
    ``INCEPTION_DUST_CAP_USD`` and a total up to ``max($1, 1e-4 x NAV)`` before it lets a ledger
    through). The tolerance test above is then not re-run with a second, tighter tolerance:
    the predicate agrees with the gate that certified the ledger. It widens nothing by itself
    (it still needs ``full_history`` and a positive day-0 flow) and the interior guards are
    untouched.

    A day that carries a flow and is measured WITHOUT a ``DayTiming`` (and is not the
    inception day) counts the flow at the end of the day (D-07). The flags then carry the
    ANNOTATION ``flow_timing_day_level`` (``True``) and ``flow_timing_day_level_days`` (how
    many such days); a day measured on a ``DayTiming`` is counted in
    ``flow_timing_timed_days``. Annotations, not warnings: ``_build_nav_meta`` does not
    promote the status on them and they are not in ``NAV_TWR_GUARD_KEYS``.

    D-15 (``flow_timing_day_level_large``): a MEASURED day-level flow day whose flow is at
    least the prior NAV (``|F_t| >= FLOW_TIMING_LARGE_RATIO * NAV_{t-1}``, the retired
    flow-dominance condition) is also counted in ``flow_timing_day_level_large_days`` and raises
    the bool ``flow_timing_day_level_large``. The end-of-day formula can read such a day as an
    extreme return; the day is kept EXACTLY as computed (not a guard: never a drop, never a
    status change) and the factsheet says its return can be extreme.

    229 MT5D-05 (``inception_day_pnl_dropped``): an inception day with no ``DayTiming`` has no
    return (D-12), but a day-0 P&L above ``_INCEPTION_PNL_NOISE_REL`` is counted by name in
    ``inception_day_pnl_dropped_days`` and raises the bool ``inception_day_pnl_dropped``, an
    annotation like the two above (the amount never leaves this function).

    Phase 164.6.6.2 D-25 (``small_base_measured``): a day that PASSES every guard and is
    therefore measured, but whose prior NAV is below ``floors.material_equity``, is kept
    EXACTLY as computed and ALSO counted. The flags then carry ``small_base_measured``
    (``True``), ``small_base_measured_days`` (how many such days) and
    ``small_base_measured_min_nav`` (the smallest prior NAV among them). It is an
    annotation, not a guard: the day keeps its return, the chain is not broken, and
    ``_build_nav_meta`` does not promote the status on it. For the USD row it can never
    fire (``dust_nav`` equals ``material_equity``, both 100 since 167.1.2 D-27, so any prior
    NAV under 100 is dust-guarded first); for the BTC row ``dust_nav`` (1e-7) is below ``material_equity``
    (1e-4), which is the zone it covers.

    Phase 188 D-02/D-03 (``tiny_base_guard``, the fourth member of the "this day has no
    return" family): a day whose starting NAV ``prev`` (the base the return divides by) is
    positive and tiny against the highest NAV over the previous 30 calendar days
    (``services.tiny_base``, the one definition) has no return: NaN, never substituted, the
    chain breaks there like every guard day (D-04, founder 2026-11-03 "Split by era": in the
    realized era the headline restarts the day after the last tiny day). The flags then carry
    ``tiny_base_guard`` (``True``), ``tiny_base_days`` (ascending ISO days) and
    ``tiny_base_day_pnl`` ({ISO day: ``cur - prev - F_t``}, amounts, in-process only). Precedence:
    it is checked LAST. A base at or below zero and a dust base are named by
    ``_guard_denominator`` first (D-05), a P&L-dominated day by ``pnl_dominated_guard`` next, and
    a day that is also tiny keeps that earlier name. On a timed day (``DayTiming``) the test
    runs after ``_timed_day_return``'s own cohort guards and is judged on ``prev``, never on a
    cohort base (T-A1). The peak window sees the day-0 base as the level the day before the
    first index entry, so day 0 itself is never tiny. A day with no NAV entry at all (the
    sparse index) never reaches this loop; the combiners gap-fill it afterwards.

    188 D-03 judges EVERY day by its starting NAV, and D-08 (founder 2026-11-03, "Yes, leave
    them out too") includes a day with no activity. The realized-era index is sparse (a day with
    no P&L and no flow is absent), so such a day has no loop iteration of its own: its starting
    NAV is the level carried into it, the earlier index day's NAV, and it is judged against the
    same 30-day peak. A tiny one is listed in ``tiny_base_days`` (merged ascending with the
    measured ones) with ``tiny_base_day_pnl`` 0.0 and raises ``tiny_base_guard``. ``returns``
    keeps ``nav.index`` exactly (no label is added; a day before the first or after the last
    index day is never judged), because the combiners would otherwise gap-fill the quiet day to
    0.0, a flat day counted on a near-empty account (plan 04 Task 2 leaves it NaN there).

    Returns ``(returns, flags)`` where ``returns`` is a ``"returns"``-named
    Series on the NAV DatetimeIndex (broken days are NaN) and ``flags`` maps the
    DQ flag keys that fired to ``True`` (plus the two D-25 counts above when that
    annotation fired, plus the D-07 annotations above, plus the two 188 tiny-base lists).
    """
    index = nav.index
    flows = _align_flows(flows_by_day, index).to_numpy(dtype=float)
    nav_vals = nav.to_numpy(dtype=float)
    pnl0 = _coerce_float(
        daily_pnl.iloc[0], field="daily_pnl", row={"day": str(index[0])}
    )
    prev0_val: float | None = (
        None
        if prev0 is None
        else _coerce_float(prev0, field="prev0", row={"day": str(index[0])})
    )

    n = len(index)
    flags: dict[str, Any] = {}
    returns = np.full(n, np.nan)

    # 188 D-02/D-03 (the tiny-base guard): the peak each day is judged against (``window_peaks``), computed
    # ONCE here, never per row. The level map is every FINITE NAV level (an unobserved sFOX day
    # is NaN and stays out: the peak helper refuses a non-finite level) plus the day-0 base on
    # the calendar day before the first index entry, which is the capital the account held
    # going in (a day-0 withdrawal leaving a sliver therefore makes day 1 tiny). The index is
    # sparse (a no-activity day is absent); the helper carries the last level before a gap.
    day_isos = [pd.Timestamp(ts).date().isoformat() for ts in index]
    level_map: dict[str, float] = {
        iso: float(level) for iso, level in zip(day_isos, nav_vals) if np.isfinite(level)
    }
    base_day0 = (nav_vals[0] - pnl0 - flows[0]) if prev0_val is None else prev0_val
    if np.isfinite(base_day0):
        day_before = (pd.Timestamp(index[0]).date() - timedelta(days=1)).isoformat()
        level_map[day_before] = float(base_day0)
    # 188 D-03/D-08 (quiet days): every calendar day strictly between two consecutive index
    # days has no activity, so its starting NAV is the level carried into it (the earlier index
    # day's NAV). The same peak call judges them, together with the index days, in ONE call.
    # A day before the first or after the last index day is never judged, and an unobserved
    # (non-finite) or non-positive carried level judges nothing (D-05).
    quiet_carried: dict[str, float] = {}
    for t in range(1, n):
        carried = nav_vals[t - 1]
        if not np.isfinite(carried) or carried <= 0.0:
            continue
        first_day = pd.Timestamp(index[t - 1]).date()
        for step in range(1, (pd.Timestamp(index[t]).date() - first_day).days):
            quiet_carried[(first_day + timedelta(days=step)).isoformat()] = float(carried)
    peaks = window_peaks(level_map, day_isos + list(quiet_carried))
    tiny_day_pnl: dict[str, float] = {}

    small_base_days = 0
    small_base_min_nav = float("inf")
    timed_days = 0
    day_level_flow_days = 0
    large_flow_days = 0
    inception_pnl_dropped_days = 0
    for t in range(n):
        cur = nav_vals[t]
        flow_t = flows[t]
        if t == 0:
            # prev0=None ⇒ the reconstructed pre-history capital (today's exact
            # arithmetic); prev0 set ⇒ the native core's day-0-mark-valued capital.
            prev = (cur - pnl0 - flow_t) if prev0_val is None else prev0_val
        else:
            prev = nav_vals[t - 1]  # NAV_{t-1}

        # D-01/D-12: day 0 of a full-history account is its inception. The test reads the
        # base the day actually uses, so a supplied ``prev0`` (the native core) qualifies too.
        inception = bool(
            t == 0
            and full_history
            and flow_t > 0
            and (inception_certified or abs(prev) <= floors.residual_abs_tol)
        )

        day_timing = None if timing is None else timing.get(index[t])
        if day_timing is not None:
            # 164.6.6.2.3 D-02/D-03: a timed day is measured per cohort. The record must
            # reproduce the day's own level change, or its cohorts would measure a
            # different day than the NAV series holds (fail loud, never a silent mix).
            _validate_day_timing(day_timing, day=index[t])
            timed_sum = sum(a for _, a in day_timing.flows) + sum(
                entry[1] for entry in day_timing.pnl
            )
            if abs((cur - prev) - timed_sum) > max(
                floors.residual_abs_tol, 1e-6 * abs(cur)
            ):
                raise NavReconstructionError(
                    f"nav_twr DayTiming does not reproduce the day's NAV change "
                    f"(day={index[t]})"
                )
            timed_return, timed_key = _timed_day_return(
                prev, day_timing, floors, inception=inception
            )
            if timed_key is not None:
                flags[timed_key] = True
                continue
            if np.isnan(timed_return):
                continue
            # 188 D-02/D-03 on a timed day: judged on ``prev``, the day's STARTING NAV (T-A1),
            # never on a cohort base. A cohort may legitimately be small (a withdrawal then a
            # trade); only a day that OPENED on a sliver of the 30-day peak has no return.
            if is_tiny_base(prev, peaks.get(day_isos[t]), floors.tiny_base_floor):
                flags["tiny_base_guard"] = True
                tiny_day_pnl[day_isos[t]] = float(cur - prev - flow_t)
                continue
            returns[t] = timed_return
            timed_days += 1
            # D-25 on a timed day: the smallest base any measured cohort used.
            cohort_min = min(
                base for base, _ in _judged_cohorts(prev, day_timing, inception=inception)
            )
            if cohort_min < floors.material_equity:
                small_base_days += 1
                small_base_min_nav = min(small_base_min_nav, cohort_min)
            continue

        if inception:
            # D-12: with no timestamps day 0 is the inception day: no return, no warning.
            # MT5D-05: the day still has no return, but its P&L is COUNTED by name when it is
            # above float noise (a count and never the amount, T-73-02), so it is never
            # dropped as a silent NaN. A deposit-only day (P&L ~ 0) counts nothing. A NaN level
            # compares False and is not counted: the day is already NaN and publishes nothing.
            if abs(cur - prev - flow_t) > _INCEPTION_PNL_NOISE_REL * max(abs(cur), abs(flow_t)):
                inception_pnl_dropped_days += 1
            continue
        if flow_t != 0.0:
            # D-07: this flow counts at the end of its day, because no time of day was
            # supplied for it. Named per strategy as an annotation, never a warning.
            day_level_flow_days += 1

        guard_key = _guard_denominator(prev, floors.dust_nav)
        if guard_key is not None:
            flags[guard_key] = True
            continue  # break the chain-link for this day; NEVER substitute

        # Phase 92 HARD-01 — the P&L-magnitude guard. _guard_denominator sees only
        # the base, not the day's P&L, so this check lives at the call site (research §b1). A
        # day whose P&L numerator dwarfs a small-but-above-dust prior NAV
        # (|pnl_t| >= PNL_DOM_RATIO * prev, i.e. |r| >= 10) is not an
        # interpretable return — break the chain (NaN) + flag, mirroring the
        # _guard_denominator block above. NEVER substitute/clamp.
        pnl_t = cur - prev - flow_t
        if abs(pnl_t) >= PNL_DOM_RATIO * prev:
            flags["pnl_dominated_guard"] = True
            continue

        # 188 D-02/D-03 — the fourth guard, checked LAST (negative and dust, then P&L-dominated,
        # then this): a day whose starting NAV is tiny (``services.tiny_base``, judged
        # against the previous 30 calendar days' peak and the unit's floor) has no return. NaN, never substituted, and the day's real P&L is
        # kept (it is already inside NAV_t). D-05: a non-positive base never reaches here.
        if is_tiny_base(prev, peaks.get(day_isos[t]), floors.tiny_base_floor):
            flags["tiny_base_guard"] = True
            tiny_day_pnl[day_isos[t]] = float(pnl_t)
            continue

        returns[t] = (cur - prev - flow_t) / prev

        # D-15: a MEASURED day-level flow day whose flow is at least the prior NAV (the retired
        # flow-dominance condition) is kept exactly as computed and COUNTED, because the
        # end-of-day formula can read it as an extreme return. An annotation: no ``continue``,
        # no chain break, no status change. ``prev`` is positive here (the guard passed).
        if flow_t != 0.0 and abs(flow_t) >= FLOW_TIMING_LARGE_RATIO * prev:
            large_flow_days += 1

        # D-25 — a MEASURED day on a base under the unit's material equity: kept exact,
        # counted, never dropped and never a chain break (no ``continue`` here, and the
        # break detector reads NaN days, of which this is not one).
        if prev < floors.material_equity:
            small_base_days += 1
            small_base_min_nav = min(small_base_min_nav, prev)

    if small_base_days:
        flags["small_base_measured"] = True
        flags["small_base_measured_days"] = small_base_days
        flags["small_base_measured_min_nav"] = small_base_min_nav
    if day_level_flow_days:
        flags["flow_timing_day_level"] = True
        flags["flow_timing_day_level_days"] = day_level_flow_days
    if timed_days:
        flags["flow_timing_timed_days"] = timed_days
    if large_flow_days:
        flags["flow_timing_day_level_large"] = True
        flags["flow_timing_day_level_large_days"] = large_flow_days
    if inception_pnl_dropped_days:
        flags["inception_day_pnl_dropped"] = True
        flags["inception_day_pnl_dropped_days"] = inception_pnl_dropped_days
    # 188 D-03/D-08: a quiet day (no index entry) on a near-empty account is left out like a
    # measured tiny day. Nothing happened on it, so its P&L is 0.0; the combiners' gap fill
    # would otherwise write it as a flat r = 0.0 (plan 04 Task 2 leaves it NaN there). It has no
    # computation of its own, so it is never also a guard day.
    for quiet_iso, carried in quiet_carried.items():
        if is_tiny_base(carried, peaks.get(quiet_iso), floors.tiny_base_floor):
            flags["tiny_base_guard"] = True
            tiny_day_pnl[quiet_iso] = 0.0
    if tiny_day_pnl:
        # 188: annotations next to the guard bool. Days ascending; the P&L map is amounts
        # and stays in-process (T-188-06).
        flags["tiny_base_days"] = sorted(tiny_day_pnl)
        flags["tiny_base_day_pnl"] = {day: tiny_day_pnl[day] for day in sorted(tiny_day_pnl)}

    return pd.Series(returns, index=index, name="returns"), flags


def level_day_pnl(
    nav: pd.Series, flows_by_day: pd.Series, *, prev0: float
) -> pd.Series:
    """The account's actual P&L on every NAV day: ``pnl_t = NAV_t - NAV_{t-1} - F_t``
    (day 0 against ``prev0``, the capital before the first day).

    167.1.2.2 D-15. This is the numerator ``chain_linked_twr`` divides by the prior
    NAV, so it is defined on EVERY day, including the ones that function breaks
    (``negative_nav_guard``, ``dust_nav_guard``, ``pnl_dominated_guard``). A day those
    guards drop has no return but it still has this P&L, and it is already inside ``NAV_t``. The
    allocator compose needs it on those days: with only the stored returns it can
    only assume the day was flat, which mis-states every earlier level by it.

    Pure bookkeeping on levels already built, so it shares ``chain_linked_twr``'s
    day-0 convention (``prev0``) and its flow alignment, and adds no guard of its
    own. Indexed like ``nav``."""
    index = nav.index
    flows = _align_flows(flows_by_day, index).to_numpy(dtype=float)
    nav_vals = nav.to_numpy(dtype=float)
    prev = _coerce_float(prev0, field="prev0", row={"day": str(index[0])})
    pnl = np.empty(len(index), dtype=float)
    for t in range(len(index)):
        pnl[t] = nav_vals[t] - prev - flows[t]
        prev = nav_vals[t]
    return pd.Series(pnl, index=index, name="day_pnl")


def _guard_denominator(
    prev_nav: float, dust_floor: float = DUST_NAV_FLOOR
) -> str | None:
    """Return the DQ-01 flag key if ``prev_nav`` is not a usable denominator,
    else None. Two fail-loud guards, checked BEFORE the denominator divides —
    each breaks the chain-link for that day and flags, NEVER substitutes a base:

      * negative reconstructed NAV (``prev_nav <= 0``, incl. exactly 0 which
        would divide-by-zero) -> ``negative_nav_guard``. This is the honest
        divergence from transforms.py: the ``estimated_start <= 0`` account
        flags here instead of silently substituting today's balance.
      * dust NAV (``0 < prev_nav < dust_floor``) -> ``dust_nav_guard`` — a
        percentage return on a sub-floor base is gibberish. ``dust_floor`` is the
        account unit's ``dust_nav`` (default: the USD $100 row, 167.1.2 D-27).

    ``flow_dominated_guard`` is deleted (164.6.6.2.3 D-05). A flow, however large,
    never drops a day's return and never warns: the base a position is measured
    against is the capital in the account when it was opened, flows included (D-02).

    There is deliberately NO clamp/floor/replace here: a guarded day yields NaN
    (a break), never a fabricated number (the forbidden substitution class the
    source-scan test bans).

    NOTE (Phase 92 HARD-01): this helper sees only ``prev_nav`` — it canNOT judge
    a P&L-dominated day (the day's P&L is not passed here). The
    ``pnl_dominated_guard`` is therefore wired at the ``chain_linked_twr`` call site
    (``|pnl_t| >= PNL_DOM_RATIO * prev_nav``) and, on a timed day, in
    ``_timed_day_return`` per cohort."""
    if prev_nav <= 0:
        return "negative_nav_guard"
    if prev_nav < dust_floor:
        return "dust_nav_guard"
    return None


def _last_interior_break_suffix(returns: pd.Series) -> pd.Series:
    """The single source of the retained-suffix boundary (§6.2).

    Returns the maximal contiguous non-NaN run that ENDS at the last valid
    observation — i.e. the anchored, trustworthy segment that chains back from
    the real venue terminal:

      * No NaN            -> the whole series (clean path).
      * Leading NaNs only -> the post-NaN suffix (the terminus already flagged).
      * Trailing NaNs only -> the leading valid run (no valid day after the NaN,
                              so it is not an interior break).
      * Any INTERIOR NaN  -> the maximal contiguous suffix AFTER the LAST break.
      * All-NaN           -> an empty Series (nothing survived).

    This is the ONE boundary source both ``cumulative_twr_segmented`` (compounds
    it) and ``metrics._cagr_index`` (annualizes over its ``.index``) consume, so
    the compounded window and the CAGR window are provably the same days."""
    valid = returns.notna().to_numpy()
    if not valid.any():
        return returns.iloc[0:0]
    last = len(valid) - 1 - int(np.argmax(valid[::-1]))
    start = last
    while start > 0 and valid[start - 1]:
        start -= 1
    return returns.iloc[start : last + 1]


def cumulative_twr_segmented(returns: pd.Series) -> tuple[float, dict[str, bool]]:
    """Cumulative chain-linked return that refuses to compound across an
    INTERIOR break (§6.2).

    * No NaN in ``returns``            -> ``Π(1+r) − 1``, no flag — bit-identical
                                          to the deleted ``cumulative_twr``
                                          (SC-4 clean path).
    * LEADING NaNs only (a DQ-02 terminus segment, apply_flow_coverage_terminus,
      or a day-0 guard)               -> compound the post-NaN suffix; NO new
                                          flag (the terminus/DQ-01 machinery
                                          already flagged the cause).
    * Any INTERIOR NaN (a break with retained returns on BOTH sides)
                                      -> compound ONLY the maximal contiguous
                                          suffix after the LAST break, and raise
                                          ``{"twr_chain_broken": True}``.

    NEVER stitches across a gap; NEVER returns NaN when a valid suffix exists;
    returns NaN only when no day survived (the same terminal case as the deleted
    ``cumulative_twr``). Break-detection is derived from the SINGLE
    ``_last_interior_break_suffix`` boundary source (no forked detector): an
    interior break exists exactly when a valid day lies before the retained
    suffix, i.e. ``retained_valid_count > len(suffix)``."""
    suffix = _last_interior_break_suffix(returns)
    if suffix.empty:
        return float("nan"), {}
    value = float((1.0 + suffix).prod() - 1.0)
    flags: dict[str, bool] = {}
    if int(returns.notna().sum()) > len(suffix):
        flags["twr_chain_broken"] = True
    return value, flags


def _build_nav_meta(flags: Mapping[str, Any]) -> NavTWRMeta:
    """Build the returned ``NavTWRMeta``. ``computation_status_hint`` is
    ``complete_with_warnings`` when any DQ guard fired, else ``complete`` —
    reusing the transforms.py convention. The two inherited keys
    (``used_heuristic_capital``, ``balance_error``) keep their semantics; the
    core never uses heuristic capital (it reconstructs from the real anchor) and
    does not read a balance, so both are False here. Guard flags are ADDITIVE and
    present only when they fired (keys assigned explicitly for mypy)."""
    # D-25: the ``small_base_measured`` annotation keys are not warnings, so a flag set
    # holding ONLY them stays ``complete``. Every other key warns exactly as before.
    warn = any(k not in NAV_TWR_ANNOTATION_KEYS for k in flags)
    meta: NavTWRMeta = {
        "used_heuristic_capital": False,
        "balance_error": False,
        "computation_status_hint": (
            "complete_with_warnings" if warn else "complete"
        ),
    }
    # SHOULD-1 (Phase 92 hardening): derive the additive per-key carry BY
    # CONSTRUCTION from the ONE shared NAV_TWR_GUARD_KEYS source (mirroring
    # transforms._merge_status_meta) so a newly-added guard key can never be
    # silently dropped by a stale hand-maintained allowlist. The core only ever
    # sets bool guard keys here (the list-valued pre_summary_rollout_option_dailies
    # originates in the broker wiring, never in these flags), so a bool set is
    # correct for every key it can carry.
    for _guard_key in NAV_TWR_GUARD_KEYS:
        if flags.get(_guard_key):
            meta[_guard_key] = True  # type: ignore[literal-required]
    # D-25: the annotation rides ITS OWN present-only carry, outside the guard loop above,
    # so a clean BTC account that merely had a tiny-base day stays exact-string ``complete``.
    if flags.get("small_base_measured"):
        meta["small_base_measured"] = True
        meta["small_base_measured_days"] = int(flags["small_base_measured_days"])
        meta["small_base_measured_min_nav"] = float(flags["small_base_measured_min_nav"])
    # 164.6.6.2.3 D-07: the flow-timing annotations, present-only, outside the guard loop.
    if flags.get("flow_timing_day_level"):
        meta["flow_timing_day_level"] = True
        if "flow_timing_day_level_days" in flags:
            meta["flow_timing_day_level_days"] = int(flags["flow_timing_day_level_days"])
    if flags.get("flow_timing_timed_days"):
        meta["flow_timing_timed_days"] = int(flags["flow_timing_timed_days"])
    # 164.6.6.2.3 D-15: a large end-of-day flow can inflate a measured day's return. Present-only,
    # outside the guard loop (an annotation: the status never promotes on it).
    if flags.get("flow_timing_day_level_large"):
        meta["flow_timing_day_level_large"] = True
        if "flow_timing_day_level_large_days" in flags:
            meta["flow_timing_day_level_large_days"] = int(
                flags["flow_timing_day_level_large_days"]
            )
    # 229 MT5D-05: an inception day's P&L counted by name. Present-only, outside the guard loop
    # (an annotation: the status never promotes on it).
    if flags.get("inception_day_pnl_dropped"):
        meta["inception_day_pnl_dropped"] = True
        if "inception_day_pnl_dropped_days" in flags:
            meta["inception_day_pnl_dropped_days"] = int(
                flags["inception_day_pnl_dropped_days"]
            )
    # 188 D-02: the tiny-base guard BOOL rode the guard loop above. The day list and the P&L map
    # are annotations on their own present-only carry (the status promoted on the bool, never on
    # these). The P&L map is amounts, in-process only (T-188-06).
    if flags.get("tiny_base_days"):
        meta["tiny_base_days"] = [str(day) for day in flags["tiny_base_days"]]
        if flags.get("tiny_base_day_pnl"):
            meta["tiny_base_day_pnl"] = {
                str(day): float(amount) for day, amount in flags["tiny_base_day_pnl"].items()
            }
    return meta


def reconcile_flow_residual(
    terminal_nav: float,
    reconstructed_start: float,
    daily_pnl: pd.Series,
    flows_by_day: pd.Series,
    *,
    abs_tol: float = USD_FLOORS.residual_abs_tol,
) -> float:
    """DQ-02 CONSTRUCTION self-check — a pure roll-vs-Σ mutation detector.

    ``residual = terminal_nav − reconstructed_start − Σpnl − Σflows``. In the
    backward roll (``nav_twr:reconstruct_nav``) this is ~0 BY CONSTRUCTION:
    ``reconstruct_nav_and_twr`` derives ``reconstructed_start`` from day-0 of the
    SAME rolled ``nav`` (``NAV_0 − pnl_0 − F_0``), so the identity closes for ANY
    anchor value. What a non-zero residual therefore catches is a CODE divergence
    between the backward-roll loop and the Σ of its own inputs — a roll that
    DROPPED or MIS-VALUED a flow (T-76-03-DROP). ``Σpnl``/``Σflows`` are summed
    from the INPUTS (not from the rolled NAV), so a roll that corrupts the early
    NAV cannot cancel itself out here.

    WHAT IT DOES **NOT** DETECT — an economically-wrong anchor / wallet-scope.
    Because ``reconstructed_start`` is reconstructed FROM the (possibly wrong)
    anchor, a mis-scoped anchor (Binance SPOT vs USDⓈ-M, Bybit UNIFIED-only vs
    FUND+UNIFIED) shifts ``terminal`` and ``reconstructed_start`` by the SAME
    amount → the residual stays ~0 and sails through as ``complete`` while
    silently re-scaling every daily return. This is a CONSTRUCTION tautology, NOT
    a wrong-scope guard (proven: a 20%-low anchor passes with a +22% relative
    return change). Wrong scope has NO automated interim net; it is caught ONLY
    at the Phase 78 golden old-vs-new parity panel on known accounts + founder
    confirmation, and no LTP/production factsheet ships until then.

    Tolerance ``max(abs_tol, 1e-6 * abs(terminal_nav))`` — an absolute floor
    ``abs_tol`` plus a relative band that scales with account size (the relative
    band is unitless). ``abs_tol`` is the account unit's ``residual_abs_tol``
    (``services.account_unit``; the default is the USD row, today's $1.00). The
    absolute band was a HIDDEN USD constant, not on the unit-sized threshold list
    (Phase 164.6.6.2 Pitfall 2): left at $1.00 it would wave through a dropped
    0.001 BTC flow on a BTC account. It is threaded per unit, never swapped
    globally — concurrent jobs of different units share the process. On breach →
    ``NavReconstructionError`` (permanent, loud).

    T-76-03-LEAK: the raise message carries NO raw NAV/flow USD value (account-
    size leak discipline, ``nav_twr`` module docstring)."""
    index = daily_pnl.index
    flows = _align_flows(flows_by_day, index).to_numpy(dtype=float)
    pnl = np.array(
        [
            _coerce_float(v, field="daily_pnl", row={"day": str(index[i])})
            for i, v in enumerate(daily_pnl.to_numpy())
        ]
    )
    terminal = _coerce_float(terminal_nav, field="terminal_nav", row={})
    start = _coerce_float(
        reconstructed_start, field="reconstructed_start", row={}
    )
    residual = terminal - start - float(pnl.sum()) - float(flows.sum())
    tol = max(abs_tol, 1e-6 * abs(terminal))
    if not np.isfinite(residual) or abs(residual) > tol:
        raise NavReconstructionError(
            "nav_twr DQ-02 construction residual exceeds tolerance — the "
            "backward roll dropped or mis-valued a flow (a roll-loop-vs-Σ code "
            "divergence). NOTE: this self-check does NOT detect a wrong-scope "
            "anchor (that shifts terminal and reconstructed_start together)"
        )
    return residual


def flow_retention_floor(venue: str, now_utc: Any) -> pd.Timestamp | None:
    """The SINGLE normalized retention boundary for ``venue`` —
    ``midnight(now_utc) − retention_days`` — or ``None`` for a venue with no
    known cap (Binance). Both the DQ-02 coverage terminus (``flow_coverage_terminus_day``)
    AND the ccxt flow-fetch lower bound (job_worker's ``_flow_since_ms``) derive
    from THIS one helper so the two "retention" definitions can never drift by the
    ≤1-day wall-clock-vs-normalized-midnight gap (LOW-2) as the constants are tuned
    at P78. ``now_utc`` is normalized to midnight so the boundary is a stable UTC
    calendar day, not a moving wall-clock instant."""
    retention_days = FLOW_TERMINUS_DAYS_BY_VENUE.get(venue.lower())
    if retention_days is None:
        return None  # no known retention cap (Binance) → full coverage
    return pd.Timestamp(now_utc).normalize() - pd.Timedelta(days=retention_days)


def flow_coverage_terminus_day(
    venue: str,
    *,
    first_return_day: Any,
    now_utc: Any,
) -> pd.Timestamp | None:
    """Derive the DQ-02 flow-coverage terminus day for ``venue`` — the earliest
    day whose flows are fetchable (and therefore whose reconstructed NAV is
    trustworthy) — or ``None`` when the whole return window is within retention or
    the venue has no known deposit-history cap (Binance).

    Pure: the caller (76-04, I/O) supplies ``now_utc`` so this stays revert-proof
    and clock-free. ``first_return_day``/``now_utc`` accept any
    ``pd.Timestamp``-coercible value. When ``first_return_day`` is already within
    ``retention_days`` of ``now_utc`` there is no gap → ``None`` (no segmentation,
    SC-4 byte-identity preserved)."""
    terminus = flow_retention_floor(venue, now_utc)
    if terminus is None:
        return None  # no known retention cap (Binance) → full coverage
    if pd.Timestamp(first_return_day) >= terminus:
        return None  # entire window within retention → no coverage gap
    return terminus


def ccxt_history_reaches_inception(
    venue: str,
    first_return_day: Any,
    now_utc: Any,
) -> bool:
    """164.6.6.2.3 D-11: does a ccxt account's P&L history start inside the venue's flow
    coverage, so that its first day can be the inception day (D-01)?

    This is the existing DQ-02 coverage terminus read as a boolean, nothing more: ``True``
    exactly when ``flow_coverage_terminus_day`` is ``None`` (a no-cap venue (Binance), or a first
    return day on or after ``flow_retention_floor``). There is no second retention
    definition. D-11 words it as "a capped venue whose first deposit is newer than the
    cap, through the existing flow_retention_floor".

    The input is the first day of the account's P&L HISTORY, not its first fetched flow.
    The flow fetch starts at the retention floor, so a verdict on fetched flows would be
    ``True`` for every account by construction. The first deposit of an account is on or
    before its first P&L day, so a P&L history that starts before the floor proves capital
    older than the cap: not full-history. A history that starts on or after the floor is
    full-history only TOGETHER with the core predicate (``chain_linked_twr``: a positive
    day-0 flow and a day-0 base within ``residual_abs_tol``). A deposit older than the
    cap that was never fetched leaves a real-capital base, which fails that predicate, so
    the account keeps today's day-0 behaviour.

    Pure: ``now_utc`` is supplied by the caller, tz-naive like the returns index."""
    return (
        flow_coverage_terminus_day(
            venue, first_return_day=first_return_day, now_utc=now_utc
        )
        is None
    )


def apply_flow_coverage_terminus(
    returns: pd.Series,
    flow_coverage_start_day: Any | None,
) -> tuple[pd.Series, dict[str, bool]]:
    """DQ-02 terminus segmentation — a STANDALONE pure helper 76-04 applies to the
    combined returns Series AFTER combine (NOT threaded through transforms.py, so
    the Phase 74 byte-identity pins stay trivially GREEN).

    When ``flow_coverage_start_day`` is set and later than the first return day,
    the pre-terminus window is untrustworthy (a deposit older than the venue's
    retention is unfetchable → the early reconstructed NAV goes <= 0). Segment at
    the last trustworthy day: NaN the returns BEFORE ``flow_coverage_start_day``
    (refuse pre-terminus TWR — NEVER a fabricated number over the gap) and raise
    the ``flow_coverage_incomplete`` flag → ``complete_with_warnings``. A missing
    old deposit is therefore never attributed to performance (T-76-03-GAP).

    ``flow_coverage_start_day is None`` (full coverage / flow-less / no-cap venue)
    → returns UNCHANGED, no flag (SC-4). Transient vs terminal (WR-04): this helper
    segments ONLY on a set start-day signal — a clean end-of-history boundary. A
    transient fetch error is NOT this signal; it bubbles retryable at the I/O layer
    (76-04) and must never reach here as a segment request. So a retryable blip
    cannot over-truncate a good series (T-76-03-TRANS)."""
    if flow_coverage_start_day is None or returns.empty:
        return returns, {}
    start_ts = pd.Timestamp(flow_coverage_start_day)
    if start_ts <= returns.index[0]:
        return returns, {}  # whole window within retention → nothing to refuse
    segmented = returns.copy()
    pre_terminus = segmented.index < start_ts
    segmented[pre_terminus] = np.nan
    return segmented, {"flow_coverage_incomplete": True}


# CRITICAL-1 (v1.8 xhigh red team): the earliest fetched external flow may sit a
# few days INSIDE the retention floor even when older flows exist beyond it (a
# venue page spilling, a first-of-month deposit). A small proximity buffer treats
# "a real flow right at the fetch cutoff" as boundary evidence without demanding
# a flow dated on the exact floor day.
FLOW_BOUNDARY_PROXIMITY_DAYS: int = 7


def _naive_normalized_day(value: Any) -> pd.Timestamp:
    """Coerce any timestamp-like to a tz-NAIVE, midnight-normalized UTC day so a
    tz-aware retention floor (built from a tz-aware ``now``) and a tz-naive flow
    day (from an 'YYYY-MM-DD' ``ExternalFlow``) compare without raising
    'Cannot compare tz-naive and tz-aware timestamps'."""
    ts = pd.Timestamp(value)
    if ts.tzinfo is not None:
        ts = ts.tz_localize(None)
    return ts.normalize()


def negative_nav_guard_pre_terminus(
    returns: pd.Series,
    *,
    terminus: Any | None,
    negative_nav_guard_fired: bool,
) -> bool:
    """True when a DQ-01 ``negative_nav_guard`` fired AND a guarded (NaN) day sits
    in the PRE-terminus region — i.e. the missing-old-capital harm actually
    MANIFESTED before the terminus (the reconstructed NAV went <= 0 there, the
    LTP068-inflation class at venue scope).

    Called BEFORE ``apply_flow_coverage_terminus`` runs, so every NaN in
    ``returns`` still originates from a DQ-01 per-day guard (the terminus has not
    yet NaN'd anything). Gating on ``negative_nav_guard_fired`` scopes the signal
    to the sign-flip guard; the pre-terminus NaN check localizes it so a genuine
    POST-terminus blow-up does not trigger a spurious whole-history truncation."""
    if not negative_nav_guard_fired or terminus is None or returns.empty:
        return False
    start_ts = _naive_normalized_day(terminus)
    pre = returns.index < start_ts
    if not bool(pre.any()):
        return False
    return bool(returns[pre].isna().any())


def flow_coverage_gap_evidence(
    *,
    external_flows: Sequence[Any] | None,
    retention_floor: Any | None,
    pre_terminus_nav_guard_fired: bool,
    proximity_days: int = FLOW_BOUNDARY_PROXIMITY_DAYS,
) -> bool:
    """Return True only when there is EVIDENCE that a genuine external flow was
    truncated by the venue's retention floor — the CRITICAL-1 gate on whether the
    DQ-02 coverage terminus is allowed to fire at all.

    Two independent signals; either suffices:

    * PRE-TERMINUS NAV-GUARD evidence (``pre_terminus_nav_guard_fired``) — a DQ-01
      negative-NAV guard fired in the pre-terminus region: the missing-capital
      harm MANIFESTED (early reconstructed NAV <= 0).
    * BOUNDARY-FLOW evidence — the retention-capped flow fetch (``retention_floor``
      set, i.e. the fetch was bounded rather than fetched from inception) returned
      a real external flow at/near its lower bound (earliest flow day
      <= floor + ``proximity_days``). The account was already moving capital at the
      fetch cutoff, so OLDER flows plausibly exist just beyond the unfetchable
      boundary → precautionary segment.

    A FLOW-LESS account (no external flows) with a clean positive reconstructed
    NAV throughout hits NEITHER signal → returns False → the terminus does NOT
    fire → FULL history is retained and the series stays ``complete`` (restoring
    the SC-4 byte-identity invariant the OLD unconditional gate violated —
    CRITICAL-1). This intentionally does NOT segment the residual "a missing old
    flow biases but does not sign-flip the pre-terminus NAV" case: per the founder
    direction, keeping the full, correct history of a flow-less key is preferred
    over blanket-truncating every account's pre-retention history to cover that
    non-sign-flipping bias (which the per-day guard already catches whenever it is
    materially harmful — it drives NAV <= 0)."""
    if pre_terminus_nav_guard_fired:
        return True
    if retention_floor is None or not external_flows:
        return False
    floor_day = _naive_normalized_day(retention_floor)
    earliest = min(_naive_normalized_day(f.utc_day_iso) for f in external_flows)
    return bool(earliest <= floor_day + pd.Timedelta(days=proximity_days))


def reconstruct_nav_and_twr(
    daily_pnl: pd.Series,
    anchor_nav: float,
    *,
    external_flows: Sequence[Any] | None = None,
    open_unrealized_usd: float = 0.0,
    floors: UnitFloors = USD_FLOORS,
    timing: Mapping[pd.Timestamp, DayTiming] | None = None,
    full_history: bool = False,
) -> tuple[pd.Series, NavTWRMeta]:
    """Public entry: reconstruct the daily NAV backward from ``anchor_nav`` and
    chain-link the daily time-weighted return.

    ``timing`` (164.6.6.2.3) is forwarded to ``chain_linked_twr`` untouched: a
    ``{utc_day: DayTiming}`` map whose days are measured against the capital each
    position was opened on. ``None`` (default) keeps every existing caller byte-identical.
    NAV levels never depend on it (only ``r_t`` does), so the reconstruction and the
    DQ-02 residual check above are untouched. ``full_history`` (default ``False``,
    byte-identical) is forwarded too: it declares the series starts at the account's
    inception, so day 0's near-zero base is not a defect (see ``chain_linked_twr``).

    ``terminal_nav = anchor_nav - open_unrealized_usd`` (realized basis; the
    uPnL wedge defaults to 0.0). With ``external_flows`` empty and
    ``open_unrealized_usd == 0.0`` the returned Series is byte-identical to the
    honest transforms.py daily_pnl path for an ``estimated_start > 0`` account
    (SC-4).

    Realized-basis-intraday / MTM-at-endpoint invariant (Phase 77 FLOW-04, Q3):
    Intra-window NAV is realized-basis; uPnL is reconciled only at the terminal
    (endpoint), because historical open-position marks are
    "not retrievable on read-only keys". A material terminal wedge is surfaced
    via ``unrealized_pnl_in_anchor``, and is "never spread across history"
    (that would fabricate marks). Concretely: ``open_unrealized_usd`` is subtracted from
    ``terminal_nav`` BEFORE the backward roll, so EVERY reconstructed intra-window
    NAV — including day n-1 -> day n — excludes uPnL; there is no point at which
    uPnL enters the series, hence NO step discontinuity at the anchor day. No
    per-day historical-uPnL array is ever constructed. When
    ``|open_unrealized_usd| / anchor_nav > UNREALIZED_MATERIALITY_RATIO`` (and the
    anchor is above the unit's ``floors.dust_nav``), the wedge is material relative to the
    reported anchor and ``unrealized_pnl_in_anchor`` is raised
    (-> ``complete_with_warnings``). The flag carries a BOOL only — the raw USD
    wedge is never logged or emitted (account-size leak class T-77-02).
    """
    flows_by_day = _flows_to_daily_usd(external_flows)
    # HIGH-1: union external-flow days into the pnl index BEFORE reconstruction so
    # a flow on a no-trade day (initial deposit before the first trade; a terminal
    # / quiet-day withdrawal — the LTP068 shape) becomes a valid zero-pnl NAV day
    # (r_t == 0) instead of an orphan that fails the whole job. Placed by
    # inclusion, so realized cash is never lost and a large flow day is still measured
    # (164.6.6.2.3 D-05: a flow never drops a day).
    daily_pnl = _union_flow_days(daily_pnl, flows_by_day)
    if daily_pnl.empty:
        return pd.Series(dtype=float, name="returns"), _build_nav_meta({})

    anchor = _coerce_float(anchor_nav, field="anchor_nav", row={})
    upnl = _coerce_float(
        open_unrealized_usd, field="open_unrealized_usd", row={}
    )
    terminal_nav = anchor - upnl

    nav = reconstruct_nav(daily_pnl, terminal_nav, flows_by_day)
    # DQ-02 construction-sanity self-check: the backward-roll identity holds BY
    # CONSTRUCTION. ``reconstructed_start`` is the day-0 chain-link denominator
    # (NAV_0 − pnl_0 − F_0) derived from the ACTUAL rolled ``nav``, so this reddens
    # ONLY on a roll that drops/mis-values a flow (a roll-loop-vs-Σ code
    # divergence). It does NOT catch an economically-wrong anchor/wallet-scope —
    # that shifts terminal and reconstructed_start together → residual ~0, caught
    # only at the Phase 78 parity panel + founder confirmation.
    flows0 = _align_flows(flows_by_day, nav.index).iloc[0]
    pnl0 = _coerce_float(
        daily_pnl.iloc[0], field="daily_pnl", row={"day": str(nav.index[0])}
    )
    reconstructed_start = float(nav.iloc[0]) - pnl0 - float(flows0)
    reconcile_flow_residual(
        terminal_nav,
        reconstructed_start,
        daily_pnl,
        flows_by_day,
        abs_tol=floors.residual_abs_tol,
    )
    returns, flags = chain_linked_twr(
        nav, daily_pnl, flows_by_day, floors=floors, timing=timing,
        full_history=full_history,
    )
    # DQ-03 (§6.2): the SAME function that computes the honest cumulative decides
    # brokenness — ONE break-detection semantics, no forked detector. An INTERIOR
    # break (a guard-NaN flanked by valid returns) merges {"twr_chain_broken":
    # True}; leading/trailing-only NaN and the clean path merge {} (byte/status-
    # identical). The float cumulative is discarded here — the core emits the
    # daily series; the cumulative consumer is metrics (Task 3).
    flags = {**flags, **cumulative_twr_segmented(returns)[1]}
    # FLOW-04 terminal uPnL wedge materiality (Q5). Evaluate the ratio ONLY on a
    # non-dust anchor — a dust/near-zero base makes |uPnL|/anchor meaningless (and
    # divide-by-tiny explodes it into a false positive); a dust NAV is already
    # flagged by the DQ-01 dust guard on its own merits. A BOOL is merged (never
    # the raw USD wedge — account-size leak T-77-02); no key when immaterial so the
    # SC-4 zero-wedge default stays byte/status-identical.
    if anchor > floors.dust_nav and abs(upnl) / anchor > UNREALIZED_MATERIALITY_RATIO:
        flags = {**flags, "unrealized_pnl_in_anchor": True}
    return returns, _build_nav_meta(flags)
