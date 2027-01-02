"""Shared strategy analytics runner.

The sole live entry point is ``run_csv_strategy_analytics`` — the unified
CSV/backbone derive path: it loads csv_daily_returns and routes the scalar
metrics through the ONE shared ``derive_basis_series`` (since Phase 105).

Historically a second, trades-based path (the HTTP ``compute_analytics``
endpoint and its compute_jobs worker handler) ran a "load trades → compute
metrics → upsert strategy_analytics" sequence off the non-backbone route.
That dark chain and both its re-entry points were fully deleted in Stage B
(106-07/08/09); nothing may recompute a strategy off the trades path any
longer. The permanent grep-gate ``tests/test_dark_path_deleted.py`` keeps
that deletion state enforced across both runtimes.

The private helpers below (volume / trade-mix / derived-trade metrics,
position time-series loading, flag merging) are retained: they are the
computation units the metrics-parity and golden-fixture suites validate
directly, independent of any runner.

Phase 286 restores one SIDE OUTPUT of those units on the success path of
``run_csv_strategy_analytics`` for a strategy that carries an ``api_key_id``:
the trade, volume and exposure panels (``_compute_trade_panels``). It reuses the
retained helpers, never feeds the scalar metrics, and never writes
``metrics_json``. The retired trades-based runner does not come back.
"""
from __future__ import annotations

import asyncio
import logging
import math
import os
import re
from collections import defaultdict
from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone
from typing import Any, NamedTuple, TypedDict

from postgrest.exceptions import APIError
from supabase import Client

from services.benchmark import get_benchmark_returns
from services.binance_sync_flags import (
    carry_binance_sync_flags,
    read_binance_sync_flags,
)
from services.db import (
    PaginatedSelectTruncated,
    db_execute,
    db_read_with_retry,
    get_supabase,
    paginated_select,
)
from services.metrics import (
    DEFAULT_PERIODS_PER_YEAR,
    periods_per_year_for_asset_class,
    _safe_float,
    # Retained as a patch seam for the run_csv_strategy_analytics tests; the
    # scalar compute itself now runs inside derive_basis_series (Phase 105),
    # so this name is not called directly here — keep it importable.
    compute_all_metrics,  # noqa: F401
)
from services.allocated_capital import (
    ALLOCATED_CAPITAL_GUARD_KEYS,
    ReturnsDenominatorConfigError,
    metrics_day_basis,
    parse_returns_denominator_config,
)
from services.dispersion import dispersion_is_residue
from services.job_failure import (  # noqa: F401 - WorkerJobFailure is re-exported
    CsvComputationFailed,
    CsvInsufficientHistory,
    CsvMalformedDenominatorConfig,
    CsvMembershipReadUnavailable,
    CsvStrategyNotFound,
    WorkerJobFailure,
)
from services.transforms import downsample_series
from services.weekend_market import WEEKEND_MARKET_KEY, parse_weekend_market
from services.equity.fallback import merge_dq_flags
from services.position_reconstruction import _normalize_side
from services.nav_twr import NAV_TWR_GUARD_KEYS, NAV_TWR_LEGACY_GUARD_KEYS
from services.strategy_analytics_provenance import (
    provenance_source,
    upsert_or_drop_provenance,
)

logger = logging.getLogger("quantalyze.analytics.runner")


# D-02 / R2 — PostgREST answers any payload naming a column its schema cache
# does not know with this code, and writes NOTHING. It is a deploy-window
# condition rather than a data fault: between the moment code that names
# computing_started_at goes live and the moment PostgREST reloads its cache,
# every write naming that column is rejected. Matching on the code (not on a
# message substring) is the audit.py convention — server messages localize, the
# code does not.
_PGRST_SCHEMA_CACHE_MISS: str = "PGRST204"


# ---------------------------------------------------------------------------
# Tunable numeric constants (audit-2026-05-07 / H-0644/H-0654, H-0645/H-0653,
# H-0652). Lifted from inline literals so the rationale is named once.
# ---------------------------------------------------------------------------

# A NUMERIC residual returned by PostgREST (e.g. 1e-15 from a partial-fill
# close) must not be treated as a real position. Tolerance sits below any
# meaningful dollar amount. See H-0644 / H-0654.
POSITION_SIZE_ZERO_TOLERANCE_USD = 1e-9

# `win_rate` is documented as a fraction in [0,1] but the producer
# (`reconstruct_positions`) is an unenforced cross-module contract — values
# clearly outside that range (e.g. 60.0 == 60%) get rescaled. The threshold
# is > 1.5 (not > 1.0) so a 1.0001 ULP drift from `winners/total` at 100%
# winners stays fractional instead of being misclassified as a percent. See
# H-0645 / H-0653 + the red-team follow-up.
WIN_RATE_PERCENT_HEURISTIC_THRESHOLD = 1.5

# SQN scaling factor is capped at sqrt(min(N, 100)) — Van Tharp's original
# 1997 definition. quantstats has no SQN parity oracle so the golden fixture
# is self-anchored against this cap. Changing this constant requires
# regenerating the golden fixture in the same change. See H-0652.
SQN_TRADE_COUNT_CAP = 100


class DataQualityFlags(TypedDict, total=False):
    """Audit-2026-05-27 M-0657: the string-keyed bag persisted to
    `strategy_analytics.data_quality_flags` (JSONB the dashboard reads).

    Pre-fix it was typed `dict | None` and mutated across several regions of
    `run_csv_strategy_analytics` PLUS lifted from
    the producer via `_merge_into_top_level_flags`. A typo'd key (e.g.
    `benchmark_unavailble`) silently flowed to JSONB and the dashboard chip
    never fired. `total=False` because every key is conditional.

    Keys are grouped by producer:
      * directly assigned in analytics_runner (benchmark / position /
        fills / volume / trade_mix / account-balance / heuristic / sibling);
      * `csv_source` from run_csv_strategy_analytics;
      * lifted from reconstruct_positions' aggregated flags and the turnover
        series via `_merge_into_top_level_flags` (the `*_truncated{,_kept,
        _total}` derived keys come from `_emit_capped_flag_list`).
    A non-None merge can still introduce a key not listed here (the helper
    iterates source.items() dynamically); the enumeration documents the
    KNOWN contract so drift in the named producers is type-visible. New
    producers that add a key MUST add it here.
    """

    # --- benchmark ---
    benchmark_unavailable: bool
    benchmark_note: str
    # --- position reconstruction / snapshots (analytics_runner) ---
    position_reconstruction_failed: bool
    position_reconstruction_error: str
    position_snapshots_unavailable: bool
    position_snapshots_error: str
    position_metrics_failed: bool
    position_metrics_error: str
    # --- fills fetch / volume ---
    fills_fetch_failed: bool
    fills_fetch_error: str
    position_side_volume_failed: bool
    position_side_volume_error: str
    trade_mix_approximation: bool
    fills_missing_is_maker_pct: float
    # --- account balance / capital ---
    account_balance_unavailable: bool
    # Audit-2026-05-27 A1 (MED8): the stored account_balance_usdt was PRESENT
    # but non-numeric (corrupt). Distinct from account_balance_unavailable
    # ("no balance configured") and no_linked_api_key ("demo / no key").
    account_balance_corrupt: bool
    no_linked_api_key: bool
    used_heuristic_capital: bool
    balance_error: bool
    # --- Phase 74 (v1.8 Flow-Aware TWR): NAV-denominator guard keys lifted from
    # the NavTWRMeta the honest core carries onto returns_meta. Each fires only
    # when a day's chain-link BROKE (NaN) rather than divided by a fabricated
    # base; each promotes computation_status to complete_with_warnings. ---
    negative_nav_guard: bool
    dust_nav_guard: bool
    # ``flow_dominated_guard`` (Phase 74) is RETIRED (164.6.6.2.3 D-05): nothing emits it and
    # it is no longer declared here. A STORED flag is still carried (and still warns) by the
    # CSV bridge through ``NAV_TWR_LEGACY_GUARD_KEYS`` until the Wave 5 recompute (D-14).
    # Phase 92 (HARD-01): a single-day P&L dwarfed a small-but-above-dust prior
    # NAV (the inverse-perpetual near-zero-equity blow-up: |pnl_t| >=
    # PNL_DOM_RATIO * NAV_{t-1}). The honest core NaNs that day rather than
    # emitting an un-interpretable ~10-100x/day return that would compound into
    # a millions-of-% per-key contribution. A BOOL only (no raw NAV/P&L magnitude, the
    # account-size leak T-73-02); promotes computation_status to
    # complete_with_warnings on the same NAV_TWR_GUARD_KEYS channel.
    pnl_dominated_guard: bool
    # --- Phase 76 (v1.8 DQ-02): flow-coverage terminus. Fires when a broker
    # account's return window extends BEFORE the venue's deposit-history
    # retention (OKX 90d / Bybit 365d) so the pre-terminus flows are unfetchable;
    # the honest core NaNs those days (refusing a fabricated return over the gap)
    # and this flag promotes computation_status to complete_with_warnings. Rides
    # the same channel as the NAV guard keys. ---
    flow_coverage_incomplete: bool
    # --- Phase 77 (v1.8 FLOW-04): open-uPnL materiality. Fires when the terminal
    # open unrealized PnL wedge is material (|wedge|/anchor > 5%) relative to a
    # non-dust anchor — the anchor-to-today NAV embeds uncrystallised MTM that the
    # realized-basis roll cannot reconstruct per-day. A BOOL only (no raw USD, the
    # account-size leak T-77-09); promotes computation_status to
    # complete_with_warnings on the same channel as the NAV guard keys. ---
    unrealized_pnl_in_anchor: bool
    # --- MUST-2 (v1.8): the open-uPnL wedge FIELD was unreadable on a MTM venue
    # (Deribit session_upl / OKX upl absent-or-garbled while the anchor read
    # cleanly). A wrong/renamed assumed field would silently coalesce to a 0.0
    # wedge — the FLOW-04 harm class minus even the warning. A BOOL only;
    # promotes computation_status to complete_with_warnings on the same channel
    # as the other guard keys so a wrong field name is LOUD. ---
    unrealized_pnl_unreadable: bool
    # --- Fix B (v1.8 allocated-capital): mandate reporting-window exclusion. Fires
    # when a config-bearing (allocated-capital) strategy dropped P&L activity days
    # outside [mandate_start, mandate_end] — pre-mandate history and/or the
    # post-mandate winding-down tail. Bridged explicitly by derive_broker_dailies
    # (NOT a NAV_TWR_GUARD_KEYS member — it originates in the allocated_capital
    # meta, not NavTWRMeta); promotes computation_status to complete_with_warnings
    # on the same channel. ---
    mandate_window_excluded_days: bool
    # --- Phase 92 (HARD-04, #67): the annualization window (retained CAGR suffix
    # for geometric / returns span for simple) is under MIN_ANNUALIZATION_DAYS
    # calendar days, so annualizing CAGR over it (exponent 365/elapsed) is not
    # statistically meaningful. A DQ ANNOTATION ONLY — deliberately NOT a
    # NAV_TWR_GUARD_KEYS member and NEVER promotes computation_status: flagging
    # every young account complete_with_warnings would be factsheet-wide blast
    # radius (roadmap Pitfall #12). The CAGR value it annotates is unchanged. ---
    insufficient_window: bool
    # --- FACTSHEETTRUTH (D-01): the ISO date (YYYY-MM-DD) of the first day of the
    # post-break suffix every headline stat was computed on, present ONLY when the
    # series carries an interior chain break (an integrity guard NaN'd a day with
    # valid returns on both sides). Lets the read path tell a measured headline from
    # a legacy mixed-basis one (D-03). A DQ annotation, annotation ONLY, never
    # promotes computation_status: deliberately NOT a NAV_TWR_GUARD_KEYS member (that
    # registry would turn a young clean account complete_with_warnings). ---
    headline_since: str
    # --- Phase 101 (MTM-01): the machine reason stamped by the broker derive
    # (job_worker._prestamp_dq_flags) when a single-key options book's
    # mark_to_market pass structurally degrades. run_csv_strategy_analytics is now
    # a PRODUCER of this key (it bridges the prestamped value through its wholesale
    # data_quality_flags rebuild), so it must be enumerated here. An availability
    # annotation ONLY — like insufficient_window it NEVER promotes
    # computation_status. Read by Phase-102's disabled-with-reason toggle. ---
    mtm_gated_reason: str
    # --- Review round 1 (SFH-01): the MTM degrade cause a single-key options book's prestamp
    # keeps beside the options reason (``mtm_gated_reason`` holds the options reason on every
    # attempted pass). Carried present-only like mtm_gated_reason; read only for the factsheet's
    # disabled-reason copy and tone, never for the withhold. ---
    mtm_degrade_reason: str
    # --- Phase 164.6.6.2 (D-08): the unit this account's series is measured in
    # when it is NOT USD (an MT5 account denominated in BTC). Stamped by the
    # broker derive's pre-stamp and carried present-only by
    # run_csv_strategy_analytics, which rebuilds data_quality_flags wholesale.
    # A property of the account, NEVER a warning: it is deliberately in neither
    # NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote
    # computation_status or set computation_warned. ---
    native_unit: str
    # The MT5 weekend marker (`services.weekend_market`): "open", "closed" or "unknown".
    weekend_market: str
    # --- Phase 256 OKXUNITSWITCH: an OKX account that moved from USDT into a coin. The headline
    # series is ALL USD (USD through the last USD day, the coin segment converted at the stored
    # daily closes), so this is not a native_unit and changes no KPI maths; it names the switch so
    # the factsheet can say so. Stamped by the strategy derive's pre-stamp, carried present-only
    # here. A denomination note, NEVER a warning: in neither NAV_TWR_GUARD_KEYS nor
    # ALLOCATED_CAPITAL_GUARD_KEYS. ---
    unit_switch: dict[str, str]
    # --- Phase 167.2.1.1.1 NAVMTM (D-12): the first UTC day this strategy's series uses a
    # stored marked-to-market NAV instead of a realized-basis value (YYYY-MM-DD). Stamped by
    # the broker derive's pre-stamp and carried present-only by run_csv_strategy_analytics,
    # which rebuilds data_quality_flags wholesale. The factsheet reads it to draw the small
    # "marked from" note. An annotation, NEVER a warning: deliberately in neither
    # NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote
    # computation_status or set computation_warned. The owner-only marks table is never read. ---
    marks_since: str
    # --- NAVMTM (D-05): the first day whose absence a stored mark's return covers instead
    # of the derive refusing it (apply_marks' covered_from). The derive stamps it; the runner
    # reads it back so its load-boundary reindex cannot disagree with the derive. Same
    # present-only, never-a-warning rule as marks_since. ---
    marks_covered_from: str
    # --- NAVMTM (D-05, D-15): the unmarked calendar days a later mark's return spans. A list
    # of YYYY-MM-DD days, named so the post-deploy readout can report how often a return spans
    # a gap. Same rule as marks_since: an annotation, never a warning, never a chain break. ---
    mark_gap_days: list[str]
    # --- NAVMTM (D-05, review CR-03): the first day after the key's last applied mark when no
    # mark covers the days up to the day this derive labels, so the published series stops
    # before today. Present-only (YYYY-MM-DD), popped when the series is current, and the same
    # annotation-never-a-warning rule as marks_since: it never changes computation_status. ---
    marks_trailing_since: str
    # --- Phase 164.6.6.2 (D-25): at least one MEASURED day started from a balance below the
    # unit's material equity (BTC 1e-4), so its return can be extreme. Stamped by the broker
    # derive's pre-stamp and carried present-only by run_csv_strategy_analytics. An
    # INFORMATIONAL annotation, never a warning: it is in neither NAV_TWR_GUARD_KEYS nor
    # ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote computation_status or set
    # computation_warned, and it is not a chain break (no day is dropped). The factsheet
    # says "measured on a very small balance". A BOOL only (T-73-02). ---
    small_base_measured: bool
    # --- Phase 164.6.6.2.3 (D-07): at least one day carrying a deposit or withdrawal was
    # measured WITHOUT a time of day for the flow, so the flow counts at the end of that day
    # ("flow timing at day level"). Stamped by the broker derive's pre-stamp and carried
    # present-only by run_csv_strategy_analytics. An INFORMATIONAL note, never a warning: it is
    # in neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote
    # computation_status or set computation_warned, and no day is dropped. A BOOL only (the
    # day counts the core returns in-process are never persisted, T-73-02). ---
    flow_timing_day_level: bool
    # --- Phase 164.6.6.2.3 (D-15): at least one MEASURED day-level flow day carried a flow at
    # least as large as that day's prior NAV (the retired flow-dominance condition), so the
    # end-of-day formula can read its return as extreme. The day is kept exactly as computed.
    # Stamped by the broker derive's pre-stamp and carried present-only by
    # run_csv_strategy_analytics, same as small_base_measured: an INFORMATIONAL annotation,
    # never a warning (in neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS), no day is
    # dropped. A BOOL only (T-73-02). ---
    flow_timing_day_level_large: bool
    # --- 229 (MT5D-05): an inception day (day 0 of a full-history account, no DayTiming) has no
    # return (D-12) but carried P&L, counted by name instead of vanishing into the NaN. Stamped
    # by the broker derive's pre-stamp and carried present-only by run_csv_strategy_analytics,
    # same as flow_timing_day_level_large: an INFORMATIONAL annotation, never a warning (in
    # neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS). A BOOL only (T-73-02). ---
    inception_day_pnl_dropped: bool
    # --- Phase 186 (D-12, review R3-03): a realized row the venue read dropped because it could not
    # be read ("daily_pnl_malformed_<venue>", one BOOL per venue). Stamped by the broker derive's
    # pre-stamp and carried present-only by run_csv_strategy_analytics. A FLAG, never a warning:
    # in neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote
    # computation_status or set computation_warned, and the key keeps publishing. ---
    daily_pnl_malformed_okx: bool
    daily_pnl_malformed_binance: bool
    daily_pnl_malformed_bybit: bool
    # --- Phase 253 BINANCECURSOR (SC-3, D-08): the nine sync-time keys run_sync_trades_job writes
    # for a Binance fills read (services/binance_sync_flags.py BINANCE_SYNC_FLAG_KEYS, the
    # explicit allowlist and the shape of each). The five symbol keys are COUNTS of the drained,
    # capped symbol list (Phase 265: the names go to the operator log only, never this
    # anon-readable column), so each reads "at least this many". Carried by run_csv_strategy_analytics from the
    # pre-stamped row (the derive carries them across its prestamp) and by the failure writers,
    # and cleared by the next Binance sync that does not raise them. FLAGS, never warnings: none is
    # in NAV_TWR_GUARD_KEYS or ALLOCATED_CAPITAL_GUARD_KEYS, so none can promote computation_status
    # or set computation_warned. ---
    binance_fills_reach_clamped: bool
    binance_fill_cursor_advance_plus1: bool
    binance_stop_below_cursor: bool
    binance_partial_symbol_count: int
    binance_unlisted_symbol_count: int
    binance_page_cap_symbol_count: int
    binance_untimed_page_symbol_count: int
    binance_deadline_symbol_count: int
    binance_read_through_ms: int
    # Phase 272 TODO-03: carried like the Binance sync keys, cleared by the next clean OKX read.
    okx_fills_reach_clamped: bool
    # --- Phase 164.6.6.2.2 (D-05): the cumulative method this row's returns_series
    # was built with, RAW ('geometric' | 'simple'). Stamped by
    # run_csv_strategy_analytics beside the curve (the composite stitch already wrote
    # it). A property of the curve, NEVER a warning: it is deliberately in neither
    # NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it can never promote
    # computation_status or set computation_warned. Readers default to geometric when
    # it is absent. ---
    cumulative_method: str
    # --- sibling-table batch upsert ---
    sibling_kinds_failed: bool
    sibling_kinds_error: str
    # --- CSV provenance ---
    csv_source: bool
    # --- lifted from reconstruct_positions' aggregated_data_quality_flags ---
    breakeven_positions: int
    positions_missing_realized_pnl: int
    fills_dropped_no_symbol: int
    posSide_side_mismatch: bool
    duration_parse_errors: int
    zero_entry_price_dropped: int
    malformed_fill_field_dropped: int
    funding_attribution_failed: bool
    funding_window_corrupt_position: int
    funding_rows_unparseable: int
    funding_currency_unsupported: int
    exposure_metrics_skipped_shared_api_key: bool
    # Audit-2026-05-07 round-2 M1: companion to
    # `exposure_metrics_skipped_shared_api_key` covering the SERIES sibling
    # (`exposure_series`) that the same short-circuit drops alongside the
    # scalar aggregates. Emitted by `compute_exposure_metrics` in
    # services/position_reconstruction.py so the writer can distinguish
    # "series intentionally skipped" from "writer silently lost the field".
    exposure_series_skipped_shared_api_key: bool
    exposure_metrics_apikey_lookup_failed: bool
    exposure_metrics_no_snapshots: bool
    # Phase 286 WRITERS: a native-unit or unit-switched record has no verified unit for its realized
    # P&L or its `trades.cost`, so the dollar keys of `trade_metrics` and `volume_metrics` (and each
    # trade_mix bucket's total_notional) are written null. This BOOL says so. An annotation, never a
    # warning: it is in neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS, so it never
    # promotes `computation_status`.
    trade_pnl_unit_unverified: bool
    # --- cardinality-cap truncation siblings (realized_pnl + exposure) ---
    realized_pnl_per_trade_truncated: bool
    realized_pnl_per_trade_truncated_kept: int
    realized_pnl_per_trade_truncated_total: int
    exposure_series_truncated: bool
    exposure_series_truncated_kept: int
    exposure_series_truncated_total: int
    # --- lifted from compute_turnover_series_with_flags ---
    turnover_gap_dates: list[str]
    turnover_nav_missing_dates: list[str]
    turnover_nav_invalid_dates: list[str]
    turnover_series_dropped_dates: list[str]
    turnover_missing_price_dates: list[str]
    turnover_timestamp_coverage: float
    # Phase 286 WRITERS (SFH-M4): the number of snapshot days the panel writer left out of the turnover
    # grid because a held symbol had no usable mark. A COUNT only (anon-readable column).
    turnover_days_dropped_no_mark: int
    # Phase 286 WRITERS (WR-02): a held leg is not provably a linear USD-stablecoin contract, so its
    # stored size_usd is not a USD amount the writer can read as a quantity. The writer then stores no
    # exposure column, no exposure series and no turnover series. A BOOL only (anon-readable column).
    panel_inverse_leg_unsupported: bool
    # `_emit_capped_flag_list` emits `{name}_truncated{,_kept,_total}` for
    # each of the five turnover lists above when they exceed the cap.
    turnover_gap_dates_truncated: bool
    turnover_gap_dates_truncated_kept: int
    turnover_gap_dates_truncated_total: int
    turnover_nav_missing_dates_truncated: bool
    turnover_nav_missing_dates_truncated_kept: int
    turnover_nav_missing_dates_truncated_total: int
    turnover_nav_invalid_dates_truncated: bool
    turnover_nav_invalid_dates_truncated_kept: int
    turnover_nav_invalid_dates_truncated_total: int
    turnover_series_dropped_dates_truncated: bool
    turnover_series_dropped_dates_truncated_kept: int
    turnover_series_dropped_dates_truncated_total: int
    turnover_missing_price_dates_truncated: bool
    turnover_missing_price_dates_truncated_kept: int
    turnover_missing_price_dates_truncated_total: int
    # --- Phase 188 TINYBASE (D-02): the ISO days the tiny-base rule left out of this series (a
    # day whose starting NAV was tiny against its 30-day peak, realized-era and marked-era alike).
    # Stamped by the broker derive's pre-stamp and carried present-only, validated, by
    # run_csv_strategy_analytics. An annotation that NEVER promotes computation_status, the same
    # rule as mark_gap_days: it is in neither NAV_TWR_GUARD_KEYS nor ALLOCATED_CAPITAL_GUARD_KEYS.
    # Declared because the copy-through writes it with a literal key, which `mypy --strict`
    # refuses on an undeclared TypedDict key. Days only, never an amount (T-73-02). ---
    tiny_base_days: list[str]
    # --- Phase 188 TINYBASE (D-02, D-03): the guard the NAV core raises when a realized-era day
    # was left out as tiny-base (a NAV_TWR_GUARD_KEYS member, so it promotes the row to
    # complete_with_warnings). Written by the guard lift loop with a variable key, declared here
    # beside the other lifted guards (pnl_dominated_guard). A BOOL only (T-73-02). ---
    tiny_base_guard: bool
    # --- Phase 261 R3-07: the warning a switched account's row carries when its USD run could not be
    # estimated (a NAV_TWR_GUARD_KEYS member, so it promotes the row to complete_with_warnings).
    # Written by the guard lift loop with a variable key, declared here so mypy strict accepts it.
    # A BOOL only (T-73-02). ---
    mixed_days_unvalued: bool


def _merge_into_top_level_flags(
    target: dict[str, Any] | None,
    source: Mapping[str, Any] | None,
) -> dict[str, Any] | None:
    """Audit-2026-05-07 round-2 / P1994+P1995 follow-up: lift inner
    `data_quality_flags` keys (from `reconstruct_positions` and the
    turnover series) into the top-level `strategy_analytics.data_quality_flags`
    column the dashboard reads.

    Pre-fix, `reconstruct_positions` returned its aggregated flags inside
    `trade_metrics.data_quality_flags` (nested JSONB), and the wrapper
    `compute_turnover_series` discarded its flags entirely. Allocators
    never saw `breakeven_positions`, `positions_missing_realized_pnl`, or
    `turnover_gap_dates`. This helper performs the propagation.

    Merge rules (mirror `aggregated_data_quality_flags` in
    `position_reconstruction.py`):
      - booleans: OR-merge (any True wins)
      - ints / floats: sum (counters accumulate)
      - everything else (e.g. lists, strings): replace (last write wins)

    Single-producer invariant on `*_truncated_kept` / `*_truncated_total`
    counter keys: each list-truncation key name (e.g.
    `turnover_nav_missing_dates_truncated_kept`,
    `realized_pnl_per_trade_truncated_total`) is emitted by EXACTLY ONE
    producer (named after the specific list it caps). The int-sum rule
    above would otherwise double-count under a hypothetical cross-
    producer key collision and make `_kept` exceed its cardinality cap.
    New producers MUST keep their truncation keys uniquely namespaced.

    Returns the (possibly None) target dict. None is preserved when both
    sides are empty so the upsert payload can keep emitting `null` rather
    than `{}` for strategies with zero flags.
    """
    if not source:
        return target
    merged = target if target is not None else {}
    # B22: the per-key bool-OR / int-sum / else-replace rule (with the
    # non-numeric-prior-as-0 type guards) is the canonical reducer in
    # services.equity.fallback — the same function the position engine routes
    # through. This wrapper keeps the None-preserving target semantics above
    # and delegates the merge so the (formerly three) copies cannot diverge.
    return merge_dq_flags(merged, source)


async def _load_position_time_series(
    strategy_id: str,
    supabase: Client,
    *,
    by_leg: bool = False,
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, float]], dict[str, float]]:
    """H-A1: derive (positions_by_date, prices_by_date, nav_by_date) from
    `position_snapshots`.

    `position_snapshots.mark_price` is the SINGLE canonical price source per
    migration 034 — every snapshot row carries BOTH `size_usd` AND `mark_price`,
    so one query produces the position grid AND the price grid. The codebase
    has NO `historical_prices` table (verified pre-execution per H-A1 — the
    phantom table from REVIEWS does not exist).

    Outputs feed `compute_turnover_series_with_flags(positions_by_date,
    prices_by_date, nav_by_date)` (Plan 12-04, audit-2026-05-07 round-2 /
    P1995) — empty inputs return ([], {}) gracefully so a snapshot-less
    strategy degrades to an empty turnover series rather than a runtime error.

    Args:
        strategy_id: UUID string of the strategy.
        supabase: PostgREST client (service-role).
        by_leg: key both grids by ``"{symbol}|{side}"`` (one entry per stored leg) instead of by
            symbol. ``position_snapshots`` is unique on (strategy, day, symbol, side), so an OKX
            hedge-mode book stores a long and a short row per symbol, and a symbol key lets the
            later row overwrite the earlier one. The panel writer sets it (286 WR-01); the default
            keeps every other caller byte-unchanged.

    The tenant's `api_keys.account_balance_usdt` is deliberately NOT a
    parameter of this function — see audit-2026-05-07 C-0221 below. Removing
    it from the signature makes the leak impossible by construction.

    Returns:
        positions_by_date: { 'YYYY-MM-DD': { symbol: signed_size_usd } }
        prices_by_date:    { 'YYYY-MM-DD': { symbol: mark_price } }
        nav_by_date:       { 'YYYY-MM-DD': nav_usd }

    Empty dicts on missing snapshots — caller treats as graceful degradation.

    Audit-2026-05-07 C-0221 (account-balance leak fix) + H-0636 follow-up
    ---------------------------------------------------------------------
    Previously, when `account_balance` was non-null this function wrote
    `nav_by_date[d] = float(account_balance)` — the tenant's raw
    `api_keys.account_balance_usdt`. That payload propagates into the
    `turnover_series` sibling row of `strategy_analytics_series`, which the
    `fetch_strategy_lazy_metrics` RPC exposes to anon for any *published*
    strategy. An anonymous attacker reading two non-zero `turnover` entries
    for a published strategy could divide them and recover the constant
    USDT balance.

    Mitigation: we now publish a PER-STRATEGY stable NAV proxy that contains
    no tenant-secret information. Specifically:

      * NAV[d] = max_gross_exposure if max_gross_exposure > 0 else 1.0,
        where max_gross_exposure = max_t sum(|positions[t]|).
        — the rolling/full-run maximum gross exposure observed across all
        snapshot dates. Constant within a run (no per-day variation), so
        turnover_series == Σ(|Δposition × price|) / max_gross_exposure for
        every date. Two anonymous reads can divide to recover RATIOS of
        position changes, but never the tenant's actual USDT balance —
        gross_exposure is a function of position sizes (already published
        as exposure_series) so leaking it adds no new information.

      * If positions_by_date is empty or max_gross_exposure is 0, NAV
        defaults to 1.0 (degenerate but non-error series; the upstream
        turnover_series builder also short-circuits on nav <= 0).

    Known trade-off (documented per H-0636 fix preference (b)): an attacker
    with access to BOTH `exposure_series` (already published per-day) AND
    `turnover_series` can multiply `turnover_series[d] * max(exposure_series)`
    to recover the absolute dollar position change for that date. This is
    an order-of-magnitude smaller signal than `account_balance` leak (no
    cross-account scaling — it's per-strategy and tied to already-published
    exposure shape), and the brief accepted this trade-off explicitly in
    return for keeping the turnover panel functional on demo / paper
    strategies. Preferred alternative would be H-0636 option (a): require
    account_balance and emit `data_quality_flags.turnover_unavailable`
    otherwise — tracked in the follow-up backlog.
    """
    # Audit-2026-05-07 H-0629 / H-0643: paginate the snapshot fetch. The
    # bare SELECT was bounded only by PostgREST's per-response cap
    # (1000 rows by default on hosted Supabase), so any strategy with
    # > 1000 snapshot rows silently truncated. Composite order_by
    # (snapshot_date, symbol, side) matches the
    # ``position_snapshots_unique_per_day`` index from migration 034 so
    # cross-page row ties cannot duplicate or skip rows.
    snapshots = await db_execute(
        lambda: paginated_select(
            supabase.table("position_snapshots")
            .select("snapshot_date, symbol, side, size_usd, mark_price")
            .eq("strategy_id", strategy_id),
            order_by=(
                ("snapshot_date", False),
                ("symbol", False),
                ("side", False),
            ),
            truncation_hint=f"position_snapshots strategy_id={strategy_id}",
        )
    )
    if not snapshots:
        return {}, {}, {}

    positions_by_date: dict[str, dict[str, float]] = {}
    prices_by_date: dict[str, dict[str, float]] = {}

    # Audit-2026-05-07 M-0654: a malformed `size_usd` was silently coerced to
    # 0.0 and then dropped by the zero-tolerance skip below — corrupting the
    # turnover/exposure grids by, e.g., 5% with NO operator signal if a
    # migration left non-numeric values on a fraction of rows. Same for a
    # non-numeric `mark_price` (silently skipped). Count both and emit a
    # logger.warning, mirroring the counter+warning convention already used by
    # the sibling fill helpers (`_compute_volume_metrics`,
    # `_compute_volume_aggregator`, `_compute_trade_mix`,
    # `_compute_position_side_volume_pcts`). NaN/Inf parse without raising, so
    # guard `isfinite` too — a NaN size_usd would otherwise pass the tolerance
    # check (abs(nan) < tol is False) and poison `signed` / max_gross_exposure.
    size_usd_parse_failed = 0
    mark_price_parse_failed = 0

    for snap in snapshots:
        d = snap.get("snapshot_date")
        sym = snap.get("symbol")
        # Audit-2026-05-27 H-0650: shared normalization boundary (was
        # `(snap.get("side") or "").lower()`). Behavior-identical for current
        # lowercase/falsy input.
        side = _normalize_side(snap.get("side"))
        size_raw = snap.get("size_usd")
        mark_raw = snap.get("mark_price")
        if not d or not sym:
            continue
        size_malformed = False
        try:
            size_usd = float(size_raw) if size_raw is not None else 0.0
            if not math.isfinite(size_usd):
                size_usd = 0.0
                size_malformed = size_raw is not None
        except (TypeError, ValueError):
            size_usd = 0.0
            size_malformed = True
        if size_malformed:
            size_usd_parse_failed += 1
        # Skip flat or near-zero-size rows (per migration 034 comment they're
        # usually not stored, but defensive). H-0644 / H-0654 motivates the
        # tolerance — see POSITION_SIZE_ZERO_TOLERANCE_USD docstring. A
        # malformed size_usd lands here too (coerced to 0.0) — already counted
        # above so the drop is observable, not silent (M-0654).
        if side == "flat" or abs(size_usd) < POSITION_SIZE_ZERO_TOLERANCE_USD:
            continue
        signed = size_usd if side == "long" else -size_usd
        grid_key = f"{sym}|{side}" if by_leg else sym
        positions_by_date.setdefault(d, {})[grid_key] = signed
        if mark_raw is not None:
            try:
                mark_val = float(mark_raw)
                if math.isfinite(mark_val):
                    prices_by_date.setdefault(d, {})[grid_key] = mark_val
                else:
                    # Don't poison prices_by_date with NaN/Inf marks, but
                    # count the drop (M-0654) so it isn't silent.
                    mark_price_parse_failed += 1
            except (TypeError, ValueError):
                # Don't poison prices_by_date with non-numeric marks; count
                # the drop (M-0654) instead of swallowing it silently.
                mark_price_parse_failed += 1

    # M-0654: surface malformed-row counts the same way the fill helpers do —
    # a counter + a single warning per run. Silent 0.0 coercion of monetary
    # snapshot fields previously degraded the turnover/exposure panels with no
    # operator-visible signal.
    if size_usd_parse_failed > 0:
        logger.warning(
            "_load_position_time_series: %d snapshot row(s) had non-numeric or "
            "non-finite size_usd (coerced to 0 and dropped); turnover/exposure "
            "grids may be understated for strategy %s.",
            size_usd_parse_failed, strategy_id,
        )
    if mark_price_parse_failed > 0:
        logger.warning(
            "_load_position_time_series: %d snapshot row(s) had non-numeric or "
            "non-finite mark_price (price omitted); turnover ratios for those "
            "symbol-dates may be unavailable for strategy %s.",
            mark_price_parse_failed, strategy_id,
        )

    # Build nav_by_date. Audit-2026-05-07 C-0221 + H-0636: NEVER write
    # `float(account_balance)` here — that leaks the raw tenant USDT balance
    # through the published `turnover_series` sibling row. Do NOT write 1.0
    # as a constant denominator FOR NON-EMPTY POSITION BOOKS: that makes
    # turnover_series leak the raw dollar position-change magnitude
    # (numerator with denominator=1). 1.0 IS used as a degenerate fallback
    # ONLY when max_gross_exposure is 0 (no positions to leak).
    #
    # Use the per-strategy rolling maximum gross exposure as a stable proxy:
    # constant within the run, contains no balance information, and
    # gross-exposure shape is already published in exposure_series so it
    # adds no new disclosure surface. The 1.0 fallback avoids divide-by-zero
    # downstream (compute_turnover_series_with_flags short-circuits on
    # nav <= 0 anyway, so this is belt-and-braces).
    max_gross_exposure = max(
        (sum(abs(v) for v in pos_map.values()) for pos_map in positions_by_date.values()),
        default=0.0,
    )
    nav_proxy = max_gross_exposure if max_gross_exposure > 0 else 1.0
    nav_by_date: dict[str, float] = {d: nav_proxy for d in positions_by_date}

    return positions_by_date, prices_by_date, nav_by_date


def _compute_volume_metrics(fills: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute fill-level volume metrics.

    fills: list of dicts with 'side' and 'cost' keys.

    Emits buy/sell percentages (fill-side aggregates). The position-side
    percentages (long_volume_pct / short_volume_pct) live in
    `_compute_position_side_volume_pcts` so they reflect what the field
    name promises (volume attributed to long-side vs short-side positions
    via timestamp window), not a buy/sell alias.

    Audit 2026-05-07 G12.G.4 hardening:
    - cost is taken as `abs(...)` so a rebate / exchange-side adjustment
      (negative cost) doesn't asymmetrically inflate one side and skew
      percentages outside [0, 1]. Volume is a magnitude, not a signed PnL.
    - non-numeric / missing cost defaults to 0.
    - side is lower-cased (case-insensitive match), so 'Buy'/'BUY' fold
      into 'buy'.
    - empty / unknown side contributes to total_volume_usd but neither
      buy nor sell, so percentages can sum to <1.0 (the residual is
      attributable to fills with unparseable sides — caller can detect
      via `1 - buy_pct - sell_pct`).
    - total_volume_usd is the absolute sum, never negative.
    """
    total_cost = 0.0
    buy_cost = 0.0
    sell_cost = 0.0
    non_finite_costs = 0

    for fill in fills:
        raw_cost = fill.get("cost", 0)
        try:
            cost = abs(float(raw_cost)) if raw_cost is not None else 0.0
        except (TypeError, ValueError):
            cost = 0.0
        if not math.isfinite(cost):
            # H-0769 / review-E: a non-finite (NaN/Inf) cost is corrupt input
            # (upstream divide-by-zero or a bad fill). Coerce to 0 so it can't
            # poison total_volume_usd / break strict JSON, but count it so the
            # corruption is observable, not silently absorbed into a $0 volume.
            non_finite_costs += 1
            cost = 0.0
        # Audit-2026-05-27 H-0650: shared normalization boundary (was
        # `(fill.get("side") or "").lower()`). Behavior-identical for current
        # lowercase/falsy input.
        side = _normalize_side(fill.get("side"))
        total_cost += cost
        if side == "buy":
            buy_cost += cost
        elif side == "sell":
            sell_cost += cost

    if non_finite_costs:
        logger.warning(
            "volume metrics: %d non-finite fill cost(s) coerced to 0 "
            "(corrupt input) across %d fills",
            non_finite_costs, len(fills),
        )

    buy_pct = buy_cost / total_cost if total_cost > 0 else 0.0
    sell_pct = sell_cost / total_cost if total_cost > 0 else 0.0

    return {
        "buy_volume_pct": round(buy_pct, 4),
        "sell_volume_pct": round(sell_pct, 4),
        "total_fills": len(fills),
        "total_volume_usd": round(total_cost, 2),
    }


def _compute_position_side_volume_pcts(
    fills: list[dict[str, Any]], positions: list[dict[str, Any]]
) -> dict[str, Any]:
    """Attribute fill volume to positions by timestamp window.

    A fill belongs to position P if its timestamp falls within
    [P.opened_at, P.closed_at] (closed_at=None for open positions means
    "until now"). Sums cost across long-side positions vs short-side,
    expresses each as a percentage of total volume across all attributed
    fills.

    Replaces v0.16.x's buy/sell alias for long_volume_pct / short_volume_
    pct, which double-counted "buy to close short" as long-side volume.

    Returns {"long_volume_pct", "short_volume_pct"}. When fills can't be
    attributed (positions list empty, missing timestamps, etc.), returns
    both as 0.0 — frontend renders "—" for that range.
    """
    if not fills or not positions:
        return {"long_volume_pct": 0.0, "short_volume_pct": 0.0}

    def _parse(ts: str | None) -> datetime | None:
        if not ts:
            return None
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except (ValueError, TypeError):
            return None
        # F6 (red-team HIGH8): normalize to tz-aware UTC. `fromisoformat` yields
        # a NAIVE datetime for a date-only / offset-less string but an AWARE one
        # for an offset-bearing string. The window comparisons below mix
        # timestamps from `positions` (opened_at/closed_at) and `trades`
        # (filled_at), which can disagree on tz-format → `TypeError: can't
        # compare offset-naive and offset-aware` → swallowed by the broad except
        # at the call site → position_side_volume_failed=True, silently dropping
        # the long/short volume panel for the WHOLE strategy on valid data.
        # Mirror the single-boundary normalization used elsewhere (match.py
        # _parse_supabase_ts): promote naive → UTC, convert aware → UTC.
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)

    windows: list[tuple[datetime, datetime | None, str]] = []
    for p in positions:
        opened = _parse(p.get("opened_at"))
        closed = _parse(p.get("closed_at"))  # None for open positions
        side = p.get("side")
        if not opened or side not in ("long", "short"):
            continue
        windows.append((opened, closed, side))

    long_volume = 0.0
    short_volume = 0.0
    attributed_total = 0.0
    cost_parse_failed = 0
    for f in fills:
        ts = _parse(f.get("timestamp") or f.get("filled_at"))
        if not ts:
            continue
        # NEW-C02-07: guard cost cast with same try/except as _compute_volume_metrics;
        # one malformed fill must not nuke the entire long/short attribution.
        # SF-H2 (review 2026-05-26): also guard float("nan")/float("inf") — these
        # parse without raising TypeError/ValueError but poison accumulated totals.
        raw_cost = f.get("cost")
        try:
            parsed_cost = abs(float(raw_cost)) if raw_cost is not None else 0.0
            if math.isfinite(parsed_cost):
                cost = parsed_cost
            else:
                cost = 0.0
                cost_parse_failed += 1
        except (TypeError, ValueError):
            cost = 0.0
            cost_parse_failed += 1
        for opened, closed, side in windows:
            if ts < opened:
                continue
            if closed is not None and ts > closed:
                continue
            attributed_total += cost
            if side == "long":
                long_volume += cost
            else:
                short_volume += cost
            break  # first matching window wins; positions don't overlap by design

    # SF-H1 (review 2026-05-26): emit warning when cost parse failures occurred
    # so operators can distinguish clean runs from degraded attribution.
    if cost_parse_failed > 0:
        logger.warning(
            "_compute_position_side_volume_pcts: %d fill(s) had non-numeric or "
            "non-finite cost (contributed 0 to attribution); long/short pcts may "
            "be skewed.",
            cost_parse_failed,
        )

    if attributed_total <= 0:
        return {"long_volume_pct": 0.0, "short_volume_pct": 0.0}
    return {
        "long_volume_pct": round(long_volume / attributed_total, 4),
        "short_volume_pct": round(short_volume / attributed_total, 4),
    }


def _compute_derived_trade_metrics(
    volume_metrics: Mapping[str, Any],
    trade_metrics_from_positions: Mapping[str, Any],
) -> dict[str, Any]:
    """B-01 path (b): compute the 6 derived trade metrics from BOTH the
    volume-side dict (`_compute_volume_metrics(fills)` output) AND the
    position-side dict (`reconstruct_positions(strategy_id, supabase)` output).

    Returns a dict with keys:
      expectancy, risk_reward_ratio, weighted_risk_reward_ratio, sqn,
      profit_factor_long, profit_factor_short.

    Why a separate function (not extension of _compute_volume_metrics):
      - `_compute_volume_metrics` only sees raw fills (`select side, cost`); it
        has no access to win_rate / avg_winning_trade / avg_losing_trade /
        per-trade realized PnL.
      - `reconstruct_positions` produces all of those at the position level
        (Plan 12-05 extends it with avg_winning_trade / avg_losing_trade /
        winners_count / losers_count / realized_pnl_per_trade).
      - Per B-01 from 12-REVIEWS.md, mixing fill-level and position-level math
        inside the same function silently defaults all derived metrics to None.

    Formula (Weighted R:R per H-F / METRICS-07):
      Σ(R_i × |pnl_i|) / Σ|pnl_i|   where R_i = pnl_i / risk_unit
      and risk_unit = |avg_losing_trade| (canonical Van Tharp R denominator)

    Audit-2026-05-07 H-0627 / H-0628 ratchet: the prior closed-form
    `(avg_win × winners_count) / (|avg_loss| × losers_count)` is algebraically
    identical to Profit Factor (gross_profit / |gross_loss|) because
    `avg = sum / count`. The runner used to publish the same number under two
    labels (weighted_risk_reward_ratio AND profit_factor), which is a metric
    disclosure hazard for institutional allocators. The new pnl-weighted
    average weights each trade's R-multiple by its own dollar magnitude, so
    the metric varies independently of Profit Factor on heterogeneous
    cohorts. Note: this is NOT a textbook Van Tharp metric — Tharp's
    canonical Expectancy is simple-mean R (`Σ R_i / N`). The pnl-weighted
    form was chosen deliberately by the audit to (a) emphasize the
    contribution of larger trades and (b) ensure the published number
    differs from Profit Factor on heterogeneous cohorts. Quantstats does
    not implement a weighted-R metric so there is no external parity
    oracle; the metric label and formula are this codebase's contract.

    Threat T-12-05-03 mitigation: every divisor is guarded with `> 0`; pure
    zero-loss / zero-divisor cases yield None (rendered downstream as "—") to
    avoid +Infinity propagating into JSONB and breaking the parity gate.
    """
    # `volume_metrics` is currently only consumed for plumbing/compatibility
    # — kept in the signature so Plan 12-06 orchestrator wiring matches the
    # B-01 path-(b) contract literally.
    _ = volume_metrics

    # Position-side primitives (B-01 path (b) extended reconstruct_positions output).
    #
    # Audit-2026-05-07 H-0645 / H-0653: defensively normalize win_rate to the
    # canonical fraction-in-[0,1] convention. The producer
    # (`reconstruct_positions`) historically returns a fraction (0.6 == 60%),
    # but this is an unenforced cross-module contract. If a future refactor
    # flips to percent (60.0 == 60%) without updating this consumer, the
    # expectancy formula `win_rate * avg_win - (1 - win_rate) * |avg_loss|`
    # blows up by ~100×. Normalize at the boundary so a single-character
    # producer drift cannot ship inflated expectancy.
    # Threshold is `> 1.5` (not `> 1.0`): `winners/total` at 100% winners
    # can ULP-drift to `1.0001`, and the old `> 1.0` check misclassified
    # that as a percent, shipping a 1% win-rate for a 100%-winner strategy.
    # Anything clearly outside [0,1] (e.g. 60.0 == 60%) is still treated
    # as percent. Non-finite/negative inputs collapse to 0 so producer
    # drift cannot ship nonsense expectancy.
    win_rate = _safe_float(trade_metrics_from_positions.get("win_rate")) or 0.0
    if win_rate < 0:
        win_rate = 0.0
    elif win_rate > WIN_RATE_PERCENT_HEURISTIC_THRESHOLD:
        win_rate = win_rate / 100.0
    win_rate = min(win_rate, 1.0)
    # Per-trade aggregations below filter non-finite pnl via `_safe_float`,
    # but `avg_winning_trade` / `avg_losing_trade` are pre-aggregated
    # UPSTREAM by reconstruct_positions — a `+inf` realized_pnl passes
    # `pnl > 0` there and inflates the winners' average. Zero only the
    # non-finite side so a healthy partner metric still contributes to
    # `risk_reward_ratio` instead of being wiped silently.
    avg_win = _safe_float(trade_metrics_from_positions.get("avg_winning_trade")) or 0.0
    avg_loss = _safe_float(trade_metrics_from_positions.get("avg_losing_trade")) or 0.0
    winners_count = int(trade_metrics_from_positions.get("winners_count") or 0)
    losers_count = int(trade_metrics_from_positions.get("losers_count") or 0)
    per_trade = trade_metrics_from_positions.get("realized_pnl_per_trade") or []

    out: dict[str, Any] = {
        "expectancy": None,
        "risk_reward_ratio": None,
        "weighted_risk_reward_ratio": None,
        "sqn": None,
        "profit_factor_long": None,
        "profit_factor_short": None,
    }

    # NaN/inf/non-numeric `realized_pnl` (typically an upstream
    # divide-by-zero in `reconstruct_positions`) must be dropped at the
    # boundary — it silently corrupts SQN / profit-factor / weighted-R:R
    # math (NaN evades both `p > 0` and `p < 0` filters).
    def _finite_pnl(t: dict[str, Any]) -> float | None:
        return _safe_float(t.get("realized_pnl"))

    # Expectancy: only meaningful when at least one of avg_win / avg_loss is
    # non-zero. All-zero position book → keep expectancy=None per the empty
    # test's contract.
    if avg_win or avg_loss:
        out["expectancy"] = win_rate * avg_win - (1 - win_rate) * abs(avg_loss)

    # Risk:Reward Ratio
    if avg_loss != 0:
        out["risk_reward_ratio"] = avg_win / abs(avg_loss)

    # H-F / METRICS-07: Weighted R:R.
    #
    # Audit-2026-05-07 H-0627 / H-0628: the previous formulation
    # `(avg_win × winners_count) / (|avg_loss| × losers_count)` is
    # algebraically identical to Profit Factor (gross_profit / |gross_loss|)
    # because `avg = sum / count`. Publishing the same number under two
    # labels (weighted_risk_reward_ratio + profit_factor) is a metric
    # disclosure hazard.
    #
    # Replace with a genuine pnl-weighted average of per-trade R-multiple:
    #     Σ(R_i × |pnl_i|) / Σ|pnl_i|     where R_i = pnl_i / risk_unit
    # This weights each trade's R by its own dollar magnitude (large trades
    # carry more signal). NOT a textbook Van Tharp metric — see the docstring
    # at the top of this function for the rationale and audit decision.
    # Falls back to None when there is no risk_unit (avg_loss == 0) or no
    # closed trade has a non-zero |pnl|.
    pnl_weighted_num = 0.0
    pnl_weighted_den = 0.0
    risk_unit_for_weighted = abs(avg_loss) if avg_loss else 0.0
    if risk_unit_for_weighted > 0:
        for t in per_trade:
            pnl_val = _finite_pnl(t)
            if pnl_val is None:
                continue
            r_i = pnl_val / risk_unit_for_weighted
            w_i = abs(pnl_val)
            pnl_weighted_num += r_i * w_i
            pnl_weighted_den += w_i
    if pnl_weighted_den > 0:
        out["weighted_risk_reward_ratio"] = pnl_weighted_num / pnl_weighted_den

    # METRICS-08: SQN over per-trade R-multiples (R = realized_pnl / risk_unit).
    # risk_unit = |avg_loss| (canonical Van Tharp denominator).
    #
    # Scaling cap is sqrt(min(N, 100)) — Van Tharp's original definition
    # (Tharp, *Trade Your Way to Financial Freedom*, 2nd ed., 2007).
    # quantstats does NOT implement SQN, so there is no external parity
    # oracle and the golden-fixture value is self-anchored. Unbounded
    # sqrt(N) inflates SQN for high-trade-count strategies, distorting
    # cross-strategy comparison. If a future change moves to the academic
    # sqrt(N) form, regen the golden fixture in the same change.
    risk_unit = abs(avg_loss) if avg_loss else 0.0
    if risk_unit > 0 and per_trade:
        finite_pnls = [v for v in (_finite_pnl(t) for t in per_trade) if v is not None]
        r_multiples = [v / risk_unit for v in finite_pnls]
        if len(r_multiples) >= 2:
            mean_r = sum(r_multiples) / len(r_multiples)
            var_r = sum((r - mean_r) ** 2 for r in r_multiples) / (
                len(r_multiples) - 1
            )
            std_r = math.sqrt(var_r) if var_r > 0 else 0.0
            # Phase 166.1 D-16: residue std (21 identical 7.7 losses) gave SQN -4.03e16.
            # Round-1 IN-01: `std_r > 0` stays as the structural divide guard.
            # The floor alone has a NaN hole: a NaN mean_r gives a NaN floor,
            # `0.0 <= NaN` is False, and `mean_r / 0.0` raises.
            if std_r > 0 and not dispersion_is_residue(std_r, mean_r):
                out["sqn"] = (mean_r / std_r) * math.sqrt(
                    min(len(r_multiples), SQN_TRADE_COUNT_CAP)
                )

    # Profit Factor segmented by side — same `_finite_pnl` coercion so a
    # non-finite pnl can't poison either bucket.
    long_pnls: list[float] = []
    short_pnls: list[float] = []
    for t in per_trade:
        v = _finite_pnl(t)
        if v is None:
            continue
        if t.get("side") == "long":
            long_pnls.append(v)
        elif t.get("side") == "short":
            short_pnls.append(v)

    def _profit_factor(pnls: list[float]) -> float | None:
        gp = sum(p for p in pnls if p > 0)
        gl = abs(sum(p for p in pnls if p < 0))
        if gl == 0:
            # Avoid +Infinity; downstream renders as "—" (T-12-05-03).
            return None
        return gp / gl

    out["profit_factor_long"] = _profit_factor(long_pnls)
    out["profit_factor_short"] = _profit_factor(short_pnls)

    return out


def _compute_volume_aggregator(fills: list[dict[str, Any]]) -> dict[str, float]:
    """METRICS-09: aggregate volume metrics over fills (raw_fills WHERE is_fill=true).

    Returns:
      gross_volume_usd          — sum of |notional_usd| over every fill
      mean_trade_size_usd       — gross_volume / N
      mean_daily_turnover_usd        — mean of per-day notional totals (group by date prefix)
      mean_monthly_turnover_usd      — mean of per-month notional totals (group by YYYY-MM prefix)
      turnover_timestamp_coverage — fraction of fills with usable timestamps (NEW-C02-08)

    Pure function: groups by `filled_at` (or `created_at` fallback) date prefix.
    Skips fills with malformed/missing timestamps for daily/monthly bucketing
    but keeps them in gross_volume + mean_trade_size aggregates.

    NEW-C02-08: count skipped (timestamp-less) fills; emit
    `turnover_timestamp_coverage` into the returned dict when the fraction is
    non-trivially low (< 1.0), so callers can surface it as a data-quality flag.

    NEW-C02-09: notional_usd coerced through try/except (consistent with
    `_compute_volume_metrics`); malformed value contributes 0, not a crash.

    NEW-C02-10: each fill's notional parsed once in a single pass that accumulates
    gross total and per-bucket totals together, eliminating the prior two-traversal
    pattern (notionals[] list + second per-fill parse in the bucket loop).
    """
    if not fills:
        return {
            "gross_volume_usd": 0.0,
            "mean_trade_size_usd": 0.0,
            "mean_daily_turnover_usd": 0.0,
            "mean_monthly_turnover_usd": 0.0,
        }

    # Single pass: parse notional once, accumulate gross + daily/monthly buckets.
    gross_volume = 0.0
    daily: dict[str, float] = defaultdict(float)
    monthly: dict[str, float] = defaultdict(float)
    ts_skipped = 0

    # Audit-2026-05-07 M-0645: `mean_trade_size_usd` must average over fills
    # that carry a REAL notional, not over every row. raw_fills includes
    # zero-notional rows (orders placed but never filled, cancelled, or
    # malformed-coerced-to-0) — dividing gross_volume by len(fills) silently
    # shrinks the mean toward zero in proportion to how many dead rows exist.
    # Count fills with notional > 0 and use that as the denominator instead.
    nonzero_notional_count = 0

    notional_parse_failed = 0
    for f in fills:
        raw_notional = f.get("notional_usd", 0.0)
        try:
            parsed_notional = abs(float(raw_notional)) if raw_notional is not None else 0.0
            # SF-H2 (review 2026-05-26): float("nan")/"Infinity" parse without raising;
            # guard with isfinite so they don't poison gross_volume / mean_size.
            if math.isfinite(parsed_notional):
                notional = parsed_notional
            else:
                notional = 0.0
                notional_parse_failed += 1
        except (TypeError, ValueError):
            notional = 0.0
            notional_parse_failed += 1
        gross_volume += notional
        if notional > 0:
            nonzero_notional_count += 1

        ts = f.get("filled_at") or f.get("created_at") or ""
        if not ts or len(ts) < 10:
            ts_skipped += 1
            continue
        day = ts[:10]
        month = ts[:7]
        daily[day] += notional
        monthly[month] += notional

    n = len(fills)
    # M-0645: divide by the count of fills with a real (> 0) notional so
    # zero-notional rows don't dilute the mean. Guard divide-by-zero — an
    # all-zero-notional fill set yields mean 0.0 (no real trades to average).
    mean_size = gross_volume / nonzero_notional_count if nonzero_notional_count else 0.0
    daily_avg = sum(daily.values()) / len(daily) if daily else 0.0
    monthly_avg = sum(monthly.values()) / len(monthly) if monthly else 0.0

    # SF-H1 (review 2026-05-26): warn on non-finite/malformed notional, mirroring
    # the timestamp-coverage warning already present below.
    if notional_parse_failed > 0:
        logger.warning(
            "_compute_volume_aggregator: %d fill(s) had non-numeric or non-finite "
            "notional_usd (contributed 0 to gross_volume); volume metrics may be "
            "understated.",
            notional_parse_failed,
        )

    result: dict[str, float] = {
        "gross_volume_usd": gross_volume,
        "mean_trade_size_usd": mean_size,
        "mean_daily_turnover_usd": daily_avg,
        "mean_monthly_turnover_usd": monthly_avg,
    }
    # Emit coverage fraction so callers can propagate it as a data-quality flag.
    ts_coverage = (n - ts_skipped) / n if n else 1.0
    if ts_coverage < 1.0:
        result["turnover_timestamp_coverage"] = round(ts_coverage, 4)
        if ts_skipped > 0:
            logger.warning(
                "_compute_volume_aggregator: %d/%d fills missing/short timestamps "
                "(turnover_timestamp_coverage=%.2f%%); gross_volume computed on all fills, "
                "daily/monthly turnover on timestamped subset only.",
                ts_skipped, n, ts_coverage * 100,
            )
    return result


class TradeMixBucket(TypedDict):
    """Audit-2026-05-27 M-0655: per-bucket shape for `_compute_trade_mix`.

    Pre-fix `_compute_trade_mix` was annotated `-> dict[str, dict[str, float]]`,
    but `count` is an `int` (`"count": 0` seed, `count += 1`) — only
    `total_notional` is a float. The lying `float` annotation would mask a
    consumer that did integer-only math on `count` (e.g. modulo) drifting if
    the value were ever a float. Pin the precise per-field types.
    """

    count: int
    total_notional: float


# Audit-2026-05-27 M-0656: `_compute_trade_mix` returns one of two key sets,
# selected by `has_maker_taker`. Both are `dict[str, TradeMixBucket]`; the
# distinction is the KEY SET, not the value shape:
#   - has_maker_taker=True  → {long_maker, long_taker, short_maker, short_taker}
#   - has_maker_taker=False → {long, short}
# A per-mode TypedDict (fixed keys, total=True) documents each contract while
# keeping the runtime output (a plain dict) identical. The union alias is the
# declared return type; callers narrow on the mode they requested.
class TradeMix4Bucket(TypedDict):
    long_maker: TradeMixBucket
    long_taker: TradeMixBucket
    short_maker: TradeMixBucket
    short_taker: TradeMixBucket


class TradeMix2Bucket(TypedDict):
    long: TradeMixBucket
    short: TradeMixBucket


TradeMixResult = TradeMix4Bucket | TradeMix2Bucket


def _compute_trade_mix(
    fills: list[dict[str, Any]], has_maker_taker: bool
) -> TradeMixResult:
    """Trade Mix breakdown by side × maker/taker.

    Bucket count branches off the is_maker audit outcome:
      - has_maker_taker=True  → 4 buckets (long_maker, long_taker, short_maker, short_taker)
      - has_maker_taker=False → 2 buckets fallback (long, short)

    Each bucket: {count: int, total_notional: float} (TradeMixBucket).

    In 4-bucket mode, fills with `is_maker` missing/None are skipped — can't
    bucket without the flag. The audit gate only sets has_maker_taker=True
    when ≥99% of fills carry it, so skipped fills are a known small fraction.

    Side mapping is fill-level (buy→long, sell→short); a "buy to close short"
    is bucketed as a long entry. The approximation matches the panel labels
    (maker/taker fee-tier exposure vs entry direction).
    """

    def _empty_bucket() -> TradeMixBucket:
        return {"count": 0, "total_notional": 0.0}

    # Internal accumulator is keyed by str (the bucket key is computed from
    # side × maker/taker below); the return type narrows to one of the two
    # mode TypedDicts (M-0656). Runtime output is a plain dict, unchanged.
    buckets: dict[str, TradeMixBucket]
    if has_maker_taker:
        buckets = {
            "long_maker": _empty_bucket(),
            "long_taker": _empty_bucket(),
            "short_maker": _empty_bucket(),
            "short_taker": _empty_bucket(),
        }
    else:
        buckets = {
            "long": _empty_bucket(),
            "short": _empty_bucket(),
        }

    notional_parse_failed = 0
    for f in fills:
        # Audit-2026-05-27 H-0650: normalize via the shared boundary BEFORE the
        # buy/sell alias + bucket-key equality. Pre-fix this path read
        # `f.get("side")` raw (the ONLY one of the three side-parse regimes
        # that did NOT case-fold), so an uppercase `side="LONG"` matched
        # neither `buy`/`sell` nor the lowercase bucket keys and was silently
        # dropped from trade_mix. Folding case here aligns it with the
        # FIFO / volume / snapshot regimes. Current lowercase input is
        # unchanged (`"long"`/`"short"`/`"buy"`/`"sell"` fold to themselves).
        side = _normalize_side(f.get("side"))
        if side == "buy":
            side = "long"
        elif side == "sell":
            side = "short"
        if side not in ("long", "short"):
            continue
        # NEW-C02-09: guard notional cast (mirrors _compute_volume_metrics policy);
        # a malformed notional_usd contributes 0 to total_notional, not a crash.
        # SF-H2 (review 2026-05-26): also guard float("nan")/float("inf").
        raw_notional = f.get("notional_usd", 0.0)
        try:
            parsed_notional = abs(float(raw_notional)) if raw_notional is not None else 0.0
            if math.isfinite(parsed_notional):
                notional = parsed_notional
            else:
                notional = 0.0
                notional_parse_failed += 1
        except (TypeError, ValueError):
            notional = 0.0
            notional_parse_failed += 1

        if has_maker_taker:
            is_maker = f.get("is_maker")
            if is_maker is None:
                continue
            maker_key = "maker" if is_maker else "taker"
            bucket_key = f"{side}_{maker_key}"
        else:
            bucket_key = side

        buckets[bucket_key]["count"] += 1
        buckets[bucket_key]["total_notional"] += notional

    # SF-H1 (review 2026-05-26): emit warning when notional parse failures occurred.
    if notional_parse_failed > 0:
        logger.warning(
            "_compute_trade_mix: %d fill(s) had non-numeric or non-finite "
            "notional_usd (contributed 0 to total_notional); trade mix may be "
            "understated.",
            notional_parse_failed,
        )

    # M-0656: narrow the str-keyed accumulator to the mode TypedDict the
    # declared return type promises. Reconstructing from the known keys (the
    # exact keys initialized above, never mutated to add new ones) is
    # behaviour-identical to returning `buckets` — same keys, same bucket
    # objects — while satisfying the union return type without a cast.
    if has_maker_taker:
        return TradeMix4Bucket(
            long_maker=buckets["long_maker"],
            long_taker=buckets["long_taker"],
            short_maker=buckets["short_maker"],
            short_taker=buckets["short_taker"],
        )
    return TradeMix2Bucket(long=buckets["long"], short=buckets["short"])


# KPI-17: per-strategy gate threshold for switching to 4-bucket Trade Mix.
# Matches D-15 audit gate (≥99% is_maker population on the strategy's fills).
_MAKER_TAKER_COVERAGE_THRESHOLD = 0.99


def _has_maker_taker_coverage(fills: list[dict[str, Any]]) -> bool:
    """Return True when ≥99% of this strategy's fills carry is_maker.

    Per-strategy data-driven gate: a venue that populates is_maker
    reliably (current: OKX) auto-qualifies; a venue that doesn't keeps
    the strategy on the 2-bucket render. No exchange allowlist needed —
    the data answers for each strategy.
    """
    if not fills:
        return False
    populated = sum(1 for f in fills if f.get("is_maker") is not None)
    return populated / len(fills) >= _MAKER_TAKER_COVERAGE_THRESHOLD


def _is_trade_mix_approximate(positions: list[dict[str, Any]]) -> bool:
    """Trade Mix panel buckets fills by side (buy→long, sell→short).

    A *closed* short has a buy-to-close fill that gets mis-bucketed as
    a long entry, which is what makes the panel an approximation. An
    *open-only* short has no closing buy yet — the sell that opened it
    is bucketed correctly as "short", so the panel remains exact until
    the position closes.

    The flag therefore only fires when at least one closed short exists
    in the dataset; over-firing on open-only shorts would surface the
    chip even though no fills are mis-attributed.
    """
    return any(
        p.get("side") == "short" and p.get("closed_at") is not None
        for p in positions
    )


# C3 topic H: page size and hard cap of the keyset series read below. Same
# values paginated_select used, so the truncation arm's row-cap sentence is
# unchanged (1000 x 1000 = 1,000,000 rows).
_SERIES_PAGE_SIZE: int = 1000
_SERIES_HARD_CAP_PAGES: int = 1000


def _load_strategy_daily_returns(
    supabase: Any,
    strategy_id: str,
    *,
    page_size: int = _SERIES_PAGE_SIZE,
    hard_cap_pages: int = _SERIES_HARD_CAP_PAGES,
) -> list[dict[str, Any]]:
    """Read one strategy's ``csv_daily_returns`` series with KEYSET pagination.

    C3 topic H. This read used ``paginated_select``, which pages by OFFSET: each
    page is a separate request with its own snapshot, and the writers that
    rewrite this strategy's series (the dailies derive, the composite stitch)
    can land between two pages. A write that adds or removes a day sorting
    before the next page's offset shifts every later row by one, so a day is
    read twice or never read, and the metrics run over that torn series.

    Keyset on ``date`` removes the shift. ``(strategy_id, date)`` is UNIQUE
    (``csv_daily_returns_strategy_date_key``), so with the strategy fixed by
    ``eq`` a ``date > cursor`` cursor is a total order: no date is read twice,
    and every row present for the whole read is read, because no page's start
    depends on how many rows sort before it. It mirrors C3 fix E's
    ``job_worker._load_allocator_daily_returns``.

    The read stops on the first EMPTY page, not a short one: PostgREST clamps
    ``limit`` to its ``max_rows``, and a short-page stop would silently end the
    read after the first page if that cap ever sat below ``page_size``.

    Past ``hard_cap_pages`` non-empty pages it raises ``PaginatedSelectTruncated``
    with the same hint string ``paginated_select`` carried, so the runner's
    typed truncation arm is unchanged. A count landing exactly on the cap is
    read whole, as ``paginated_select``'s boundary peek did.
    """
    out: list[dict[str, Any]] = []
    pages = 0
    cursor: str | None = None
    while True:
        query = (
            supabase.table("csv_daily_returns")
            .select("date, daily_return")
            .eq("strategy_id", strategy_id)
        )
        if cursor is not None:
            query = query.gt("date", cursor)
        result = query.order("date", desc=False).limit(page_size).execute()
        chunk: list[dict[str, Any]] = list(result.data or [])
        if not chunk:
            return out
        if pages >= hard_cap_pages:
            logger.error(
                "_load_strategy_daily_returns: hit hard cap of %d pages x %d rows "
                "— raising PaginatedSelectTruncated (strategy %s)",
                hard_cap_pages,
                page_size,
                strategy_id,
            )
            raise PaginatedSelectTruncated(
                page_count=hard_cap_pages,
                page_size=page_size,
                hint=f"csv_daily_returns strategy_id={strategy_id}",
            )
        pages += 1
        out.extend(chunk)
        cursor = str(chunk[-1]["date"])


# Phase 167.1.2.2.2 (plan 07, D-02): the dated chart lists ``compute_all_metrics``
# persists on the strategy_analytics row. Its chart paths carry a NaN day FORWARD
# (``returns.fillna(0)``, the F3 red-team continuity rule) so the cumulative curve
# is not truncated at the first hole; that puts a flat point on every day the
# series has no return for. D-02 says such a day stays MISSING in everything that
# is persisted, so the runner removes those points at the persist boundary. The
# headline and every scalar are untouched (they never read these lists). The two
# sparklines are UNDATED downsamples of those lists, so they are re-derived from
# the filtered lists with the same ``downsample_series`` call and target.
# (D-16, founder 2026-10-10. The target 90 is metrics.py's own sparkline constant; the
# source here is the already-capped list, which differs from metrics.py's uncapped
# source only beyond cap_data_points' 5000 points, and only on a series with gap days.)
_GAP_DATED_CHART_LISTS = ("returns_series", "drawdown_series")
_GAP_SPARKLINES = (
    ("sparkline_returns", "returns_series"),
    ("sparkline_drawdown", "drawdown_series"),
)
_SPARKLINE_POINTS = 90


def _without_gap_day_points(
    metrics_json: Mapping[str, Any], gap_days: frozenset[str]
) -> dict[str, Any]:
    """Return a copy of ``metrics_json`` whose dated chart lists carry no point
    dated on a ``gap_days`` ISO date, with the sparklines re-derived from them.
    A plain copy when ``gap_days`` is empty."""
    out = dict(metrics_json)
    if not gap_days:
        return out
    for key in _GAP_DATED_CHART_LISTS:
        points = out.get(key)
        if isinstance(points, list):
            out[key] = [
                p for p in points
                if not (isinstance(p, dict) and p.get("date") in gap_days)
            ]
    for spark_key, source_key in _GAP_SPARKLINES:
        source = out.get(source_key)
        if spark_key in out and isinstance(source, list):
            out[spark_key] = downsample_series(source, _SPARKLINE_POINTS)
    return out


# Phase 167.2.1.1.1 NAVMTM (D-12): the four keys the broker derive pre-stamps from the
# stored marks. They are INPUTS here (a worker-written JSONB read back) and become PUBLIC
# flags, so each one is validated before it moves the reindex boundary or reaches a
# factsheet viewer (T-167.2.1.1.1-28). The rule is the snapshot-rebuild-boundary rule
# (src/lib/snapshot-rebuild-boundary.ts): a real calendar date written exactly YYYY-MM-DD.
_NAVMTM_DAY_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_NAVMTM_DAY_KEYS = ("marks_since", "marks_covered_from", "marks_trailing_since")
_NAVMTM_DAY_LIST_KEYS = ("mark_gap_days", "tiny_base_days")


_UNIT_SWITCH_KEYS = ("coin", "last_usd_day", "first_coin_return_day")
_UNIT_SWITCH_COIN_RE = re.compile(r"[A-Z]{2,10}")


def _validated_unit_switch(raw: object) -> dict[str, str] | None:
    """Phase 256 OKXUNITSWITCH: the ``unit_switch`` marker the strategy derive prestamps, or ``None``
    when it is absent or malformed. It is an INPUT here (a worker-written JSONB read back) and
    becomes a PUBLIC flag, so it is carried only as exactly the three keys the derive writes, each a
    string: a coin code (``[A-Z]{2,10}``) and two real calendar days written ``YYYY-MM-DD``. Extra
    keys are dropped; anything else is not carried (the factsheet then reads a plain USD strategy
    rather than a half-described switch)."""
    if not isinstance(raw, dict):
        return None
    out: dict[str, str] = {}
    for key in _UNIT_SWITCH_KEYS:
        value = raw.get(key)
        if not isinstance(value, str):
            return None
        out[key] = value
    if _UNIT_SWITCH_COIN_RE.fullmatch(out["coin"]) is None:
        return None
    if not (
        _is_iso_calendar_day(out["last_usd_day"]) and _is_iso_calendar_day(out["first_coin_return_day"])
    ):
        return None
    return out


class _NavmtmFlags(NamedTuple):
    """The validated NAVMTM prestamp values; ``None`` is absent or dropped."""

    marks_since: str | None
    marks_covered_from: str | None
    mark_gap_days: list[str] | None
    marks_trailing_since: str | None
    # 188 TINYBASE (D-02): the days the tiny-base rule left out, last so every earlier field keeps
    # its position.
    tiny_base_days: list[str] | None


def _is_iso_calendar_day(value: object) -> bool:
    """True for a real calendar date written exactly as ``YYYY-MM-DD``."""
    if not (isinstance(value, str) and _NAVMTM_DAY_RE.fullmatch(value)):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _read_navmtm_flags(existing_flags: Mapping[str, Any], strategy_id: str) -> _NavmtmFlags:
    """Validate the NAVMTM keys of the derive's prestamp. An absent (or null) key is
    simply absent. A malformed key is dropped with one warning that names the key and the
    reason and never the value, so a bad prestamp neither moves the reindex boundary nor
    reaches the published row."""
    kept: dict[str, Any] = {}
    for key in _NAVMTM_DAY_KEYS:
        value = existing_flags.get(key)
        if value is None:
            continue
        if _is_iso_calendar_day(value):
            kept[key] = value
        else:
            logger.warning(
                "csv analytics: NAVMTM flag %s is malformed (%s) for %s; not carried",
                key, "not a YYYY-MM-DD calendar date", strategy_id,
            )
    for key in _NAVMTM_DAY_LIST_KEYS:
        value = existing_flags.get(key)
        if value is None:
            continue
        if isinstance(value, list) and all(_is_iso_calendar_day(d) for d in value):
            kept[key] = list(value)
        else:
            logger.warning(
                "csv analytics: NAVMTM flag %s is malformed (%s) for %s; not carried",
                key, "not a list of YYYY-MM-DD calendar dates", strategy_id,
            )
    return _NavmtmFlags(
        marks_since=kept.get("marks_since"),
        marks_covered_from=kept.get("marks_covered_from"),
        mark_gap_days=kept.get("mark_gap_days"),
        marks_trailing_since=kept.get("marks_trailing_since"),
        tiny_base_days=kept.get("tiny_base_days"),
    )


# ---------------------------------------------------------------------------
# Phase 286 WRITERS: the trade, volume and exposure panels of a keyed strategy.
# ---------------------------------------------------------------------------

# The two kinds of `strategy_analytics_series` this side output owns. Whenever the writer runs, the
# kinds it upserts and the kinds it deletes are together exactly this pair.
_PANEL_SERIES_KINDS: tuple[str, ...] = ("exposure_series", "turnover_series")

# The 33 keys the factsheet's trade panel may read from `strategy_analytics.trade_metrics`. The TS
# twin is FROZEN_TRADE_METRICS_KEYS in src/lib/metrics-parity-helper.ts;
# tests/test_trade_panels_writer.py parses that list and asserts the two sets are equal. A producer
# key that is not on the list (capital_weighted_roi, the nested data_quality_flags,
# turnover_timestamp_coverage, the per-trade P&L list) never reaches the column.
TRADE_METRICS_ALLOWLIST: frozenset[str] = frozenset({
    "total_positions", "open_positions", "closed_positions", "win_rate", "avg_roi",
    "avg_duration_days", "long_count", "short_count", "best_trade_roi", "worst_trade_roi",
    "expectancy", "risk_reward_ratio", "weighted_risk_reward_ratio", "sqn",
    "profit_factor_long", "profit_factor_short",
    "avg_winning_trade", "avg_losing_trade", "winners_count", "losers_count",
    "trade_mix",
    "buy_volume_pct", "sell_volume_pct", "long_volume_pct", "short_volume_pct",
    "total_fills", "total_volume_usd",
    "gross_volume_usd", "mean_trade_size_usd", "mean_daily_turnover_usd",
    "mean_monthly_turnover_usd",
    "first_fill_at", "last_fill_at",
})


class TradePanelsResult(NamedTuple):
    """What the panel side output of one compute decided to store.

    ``series_upserts`` holds only the kinds that have points; ``series_deletes`` names the kinds
    that have none, so a stored row from an older compute never stands beside fresh scalars. A
    computed result names both panel kinds across the two fields. ``flags`` carry booleans, counts,
    dates and fractions only: ``data_quality_flags`` is anon-readable.
    """

    trade_metrics: dict[str, Any] | None
    volume_metrics: dict[str, Any] | None
    exposure_metrics: dict[str, Any] | None
    series_upserts: dict[str, list[dict[str, Any]]]
    series_deletes: tuple[str, ...]
    flags: dict[str, Any]


# The writer did not run: all three columns stay NULL and no series call is made. Shared, so it is
# NEVER mutated.
_TRADE_PANELS_NOT_RUN = TradePanelsResult(
    trade_metrics=None,
    volume_metrics=None,
    exposure_metrics=None,
    series_upserts={},
    series_deletes=(),
    flags={},
)

# A broker strategy whose key was deleted (keyless, and neither a CSV upload nor a composite): the
# writer does not run and reads nothing, the three columns stay NULL, and BOTH panel kinds are
# deleted. Series rows are authoritative, so a strategy that lost its key keeps no old chart beside
# its NULL columns (SFH-M1). A CSV upload or a composite never held panel rows and uses
# `_TRADE_PANELS_NOT_RUN`. Shared, so it is NEVER mutated.
_TRADE_PANELS_KEYLESS = TradePanelsResult(
    trade_metrics=None,
    volume_metrics=None,
    exposure_metrics=None,
    series_upserts={},
    series_deletes=_PANEL_SERIES_KINDS,
    flags={},
)


# The `trade_metrics` keys that are a sum or a mean of `trades.cost` or of realized P&L. On a
# native-unit or unit-switched record that cost has no verified unit, so each is written null
# (uncomputable is null, never a guessed unit). The trade_mix buckets' `total_notional` is a sum of
# the same `trades.cost`, so the same rule nulls it with its `count` kept; the TS reader parses the
# counts only.
_UNIT_UNVERIFIED_DOLLAR_KEYS: frozenset[str] = frozenset({
    "expectancy", "avg_winning_trade", "avg_losing_trade",
    "total_volume_usd", "gross_volume_usd", "mean_trade_size_usd",
    "mean_daily_turnover_usd", "mean_monthly_turnover_usd",
})

# The ratios built from realized P&L (SFH-M6): unit-free in form, but their inputs are the same
# unverified P&L, so a native-unit or unit-switched record writes them null as well. Counts and the
# win rate stay: they read no amount.
_UNIT_UNVERIFIED_PNL_RATIO_KEYS: frozenset[str] = frozenset({
    "risk_reward_ratio", "weighted_risk_reward_ratio", "sqn",
    "profit_factor_long", "profit_factor_short",
    "avg_roi", "best_trade_roi", "worst_trade_roi",
})


def _project_trade_metrics(merged: Mapping[str, Any]) -> dict[str, Any]:
    """Keep only the allowlisted keys of the merged trade-metrics dict (TRADE_METRICS_ALLOWLIST)."""
    return {k: v for k, v in merged.items() if k in TRADE_METRICS_ALLOWLIST}


def _usd_grid_to_quantity_grid(
    positions_usd: Mapping[str, Mapping[str, float]],
    prices: Mapping[str, Mapping[str, float]],
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, float]], int]:
    """Convert the loader's signed USD grid to the base-quantity grid the turnover helper expects.

    ``_load_position_time_series`` returns signed ``size_usd`` per grid key (a ``symbol|side`` leg
    for the writer, so both legs of a hedge-mode symbol count) and day, while
    ``compute_turnover_series_with_flags`` multiplies a position DELTA by that day's mark. Fed the
    USD grid the product is price squared, which stored values like 15025.0 for a "fraction".
    Dividing each USD size by its own mark gives base quantity, so the helper's numerator is
    ``|delta quantity| x mark`` and the stored value is a fraction of peak gross exposure.

    Two rules, both decided at plan time (286-01) because they decide published figures:

    * A day on which any held symbol has no positive finite mark is dropped from the grid as a
      whole. Dropping only that symbol would read the holding as closed that day and reopened the
      next, which invents turnover. The helper sees the surrounding days as neighbours and flags
      the span in ``turnover_gap_dates``.
    * A symbol that LEAVES the book has no snapshot row (so no mark) on the day it is gone, and
      the helper would price that exit at 0.0 and flag it, so an exit would never count. The
      returned price grid therefore prices a leaving symbol at its mark on the previous kept day:
      its contribution is ``|previous quantity| x last mark``, exactly its last stored USD size.

    Returns ``(quantity_grid, price_grid, dropped_days)``. One warning per call names the count of
    dropped days; the caller stores that count.
    """
    quantity_grid: dict[str, dict[str, float]] = {}
    price_grid: dict[str, dict[str, float]] = {}
    dropped = 0
    previous_kept: str | None = None
    for day in sorted(positions_usd):
        held = positions_usd[day]
        marks = prices.get(day, {})
        if any(
            not (isinstance(marks.get(sym), (int, float)) and math.isfinite(marks[sym]) and marks[sym] > 0)
            for sym in held
        ):
            dropped += 1
            continue
        quantity_grid[day] = {sym: usd / marks[sym] for sym, usd in held.items()}
        day_prices = {sym: marks[sym] for sym in held}
        if previous_kept is not None:
            for sym, last_mark in price_grid[previous_kept].items():
                if sym not in held:
                    day_prices[sym] = last_mark
        price_grid[day] = day_prices
        previous_kept = day
    if dropped:
        logger.warning(
            "trade panels: %d snapshot day(s) held a symbol with no usable mark and were left out "
            "of the turnover grid",
            dropped,
        )
    return quantity_grid, price_grid, dropped


_LINEAR_USD_SYMBOL = re.compile(r"(USDT|USDC)$")


def _is_linear_usd_symbol(symbol: str) -> bool:
    """True when ``symbol`` is quoted in a USD stablecoin (``BTCUSDT``, ``BTCUSDC``), the one form
    whose stored ``size_usd`` is a USD amount and whose ``size_usd / mark`` is the held quantity.

    An inverse (coin-margined) leg holds a fixed USD face, so its quantity moves with the mark, and
    on some venues its stored ``size_usd`` is a coin count. The snapshot carries no market type, so
    anything not provably linear is refused (fail closed): the inverse forms (``BTCUSD``,
    ``BTCUSD:BTC``, ``BTC-PERPETUAL``) and also a dated linear future (``BTCUSDT-241227``) or a USDC
    symbol the positions normalizer mangled (``BTCUSDCC``)."""
    return _LINEAR_USD_SYMBOL.search(re.sub(r"[^A-Z0-9]", "", symbol.upper())) is not None


class _PanelStage(NamedTuple):
    """One stage of the panel writer: the fixed code a failure there stores in
    ``position_metrics_error``, and the stage's own declared ``(bool, error)`` flag pair if it has one.
    Fixed strings only: ``data_quality_flags`` is anon-readable, so no exception text reaches it."""

    code: str
    pair: tuple[str, str] | None


_STAGE_PROBE = _PanelStage("KEY_SHARING_PROBE_FAILED", None)
_STAGE_FILLS = _PanelStage("FILLS_FETCH_FAILED", ("fills_fetch_failed", "fills_fetch_error"))
_STAGE_SNAPSHOTS = _PanelStage(
    "SNAPSHOTS_LOAD_FAILED", ("position_snapshots_unavailable", "position_snapshots_error")
)
_STAGE_RECONSTRUCTION = _PanelStage(
    "RECONSTRUCTION_FAILED", ("position_reconstruction_failed", "position_reconstruction_error")
)
_STAGE_SIDE_VOLUME = _PanelStage(
    "POSITION_SIDE_VOLUME_FAILED", ("position_side_volume_failed", "position_side_volume_error")
)
_STAGE_TRANSFORM = _PanelStage("TRADE_PANELS_COMPUTE_FAILED", None)
_STAGE_UPSERT = _PanelStage(
    "SIBLING_BATCH_UPSERT_FAILED", ("sibling_kinds_failed", "sibling_kinds_error")
)


def _trade_panels_failed(code: str, pair: tuple[str, str] | None) -> TradePanelsResult:
    """The panel result of a writer failure (founder ruling Q2, "Store nothing").

    All three columns are NULL, no series is upserted and BOTH panel kinds are deleted, so no figure
    from an earlier compute stands beside the fresh scalars. ``position_metrics_failed`` and
    ``position_metrics_error`` name the stage by its fixed ``code`` (the admin compute-jobs page counts
    the former), plus the stage's own declared pair when it has one. The compute still completes: this
    result never sets ``_warned`` or ``csv_status``. Built fresh so a caller can never mutate it.
    """
    flags: dict[str, Any] = {"position_metrics_failed": True, "position_metrics_error": code}
    if pair is not None:
        flags[pair[0]] = True
        flags[pair[1]] = code
    return TradePanelsResult(
        trade_metrics=None,
        volume_metrics=None,
        exposure_metrics=None,
        series_upserts={},
        series_deletes=_PANEL_SERIES_KINDS,
        flags=flags,
    )


# The exception classes a programming error raises. A failure of this shape, or any failure in the
# transform stage (our own code, no external dependency), is a bug and logs at ERROR so Sentry sees
# it; a failed read or write of an unreliable dependency stays a WARNING (SFH-M3).
_BUG_SHAPED_EXCEPTIONS: tuple[type[BaseException], ...] = (
    TypeError, KeyError, AttributeError, ValueError, ZeroDivisionError,
)


def _panels_stage_failed(strategy_id: str, stage: _PanelStage, exc: BaseException) -> TradePanelsResult:
    """Log one record (strategy, code, exception class; the traceback to the operator log only)
    and return the store-nothing result for ``stage``. The result is the same whatever the level."""
    log = (
        logger.exception
        if stage is _STAGE_TRANSFORM or isinstance(exc, _BUG_SHAPED_EXCEPTIONS)
        else logger.warning
    )
    log(
        "trade panels: %s for strategy %s (%s); storing nothing",
        stage.code, strategy_id, type(exc).__name__, exc_info=exc,
    )
    return _trade_panels_failed(stage.code, stage.pair)


def _shared_key_panels_result() -> TradePanelsResult:
    """The panel result of a strategy whose ``api_key_id`` another strategy also holds.

    ``position_snapshots`` and the exchange fills are scoped to the ACCOUNT, so a shared key would
    publish both strategies' positions under each. Nothing is stored (all three columns NULL), both
    panel kinds are deleted so no earlier series stands beside the NULL columns, and the two
    declared skip flags say why. Built fresh so a caller can never mutate a shared value.
    """
    return TradePanelsResult(
        trade_metrics=None,
        volume_metrics=None,
        exposure_metrics=None,
        series_upserts={},
        series_deletes=_PANEL_SERIES_KINDS,
        flags={
            "exposure_metrics_skipped_shared_api_key": True,
            "exposure_series_skipped_shared_api_key": True,
        },
    )


async def _compute_trade_panels(
    strategy_id: str, supabase: Client, *, api_key_id: str, pnl_unit_unverified: bool
) -> TradePanelsResult:
    """Compute the trade, volume and exposure panels and both panel series of one strategy.

    The first stage is the unshared-key probe, before any read of fills or snapshots: a key
    another strategy also holds returns the shared result and nothing else runs, so no account-scoped
    row is read and ``reconstruct_positions`` never rewrites ``positions``. The probe fails CLOSED: a
    read that raises or returns a non-list is a writer failure (``KEY_SHARING_PROBE_FAILED``), never
    "assume unshared" (the exposure helper's own check logs and publishes anyway, the opposite).

    Every read happens before the one write this makes (``reconstruct_positions`` rewrites the
    ``positions`` table), so a typed pagination truncation aborts with nothing new written; it is
    re-raised and keeps the runner's typed ``failed`` arm. Any other failure stores nothing (founder
    ruling Q2): ``_trade_panels_failed`` names the stage by a fixed code and the compute still
    completes. Q2's "nothing" covers the three columns and the two panel kinds; a failure after
    ``reconstruct_positions`` leaves the rebuilt owner-only ``positions`` rows behind.
    The panels never feed the scalar metrics and never enter ``metrics_json``.

    ``pnl_unit_unverified`` (a native-unit or unit-switched record) writes the dollar keys of both
    metric columns, the P&L-derived ratios and every trade_mix notional as null and stamps ``trade_pnl_unit_unverified``.

    A leg that is not provably a linear USD-stablecoin contract (an inverse or coin-margined leg;
    ``_is_linear_usd_symbol``) refuses the exposure and turnover panels (WR-02): no exposure column,
    no exposure series, no turnover series, and ``panel_inverse_leg_unsupported``. The fill-derived
    columns are still written.
    """
    # Function-local, the file's cycle-avoiding idiom.
    from services.position_reconstruction import (
        compute_exposure_metrics,
        compute_turnover_series_with_flags,
        reconstruct_positions,
    )

    # Every stage below sets `stage` before it runs, so the one handler at the bottom names the stage
    # that failed. A typed pagination truncation is re-raised first, ahead of the broad handler: it
    # keeps the runner's typed `failed` arm (CONTEXT: a truncation stays fail-loud).
    stage = _STAGE_PROBE
    try:
        # Two holders is enough to answer "shared", so the probe reads at most two rows.
        def _read_key_holders() -> Any:
            return (
                supabase.table("strategies")
                .select("id, api_keys(exchange)")
                .eq("api_key_id", api_key_id)
                .limit(2)
                .execute()
            )

        holders = getattr(await db_read_with_retry(_read_key_holders), "data", None)
        if not isinstance(holders, list):
            raise RuntimeError(
                f"trade panels: the unshared-key probe for {strategy_id} returned a "
                f"{type(holders).__name__} payload, not a list"
            )
        if len(holders) > 1:
            logger.warning(
                "trade panels: api_key_id is shared by %d or more strategies; storing nothing for %s",
                len(holders), strategy_id,
            )
            return _shared_key_panels_result()
        # Phase 308: the venue of the strategy's current key, read with the probe. Both fill reads
        # below count its fills only. Unknown is a failed probe, never "every venue".
        exchange = ((holders[0] if holders else {}).get("api_keys") or {}).get("exchange")
        if not exchange:
            raise RuntimeError(f"trade panels: the key of {strategy_id} has no readable exchange")

        # The trades table stores side / cost / is_maker / timestamp; the volume helpers read
        # `notional_usd` and `filled_at`, so project those two. Total order (timestamp, id): exchange
        # timestamps collide, and the uuid breaks the tie so no row repeats or skips at a page edge.
        stage = _STAGE_FILLS
        raw_fills = await db_execute(
            lambda: paginated_select(
                supabase.table("trades")
                .select("side, cost, is_maker, timestamp, exec_type:raw_data->>execType")
                .eq("strategy_id", strategy_id)
                .eq("is_fill", True)
                .eq("exchange", exchange),
                order_by=(("timestamp", False), ("id", False)),
                truncation_hint=f"trades fills strategy_id={strategy_id}",
            )
        )
        # A malformed or non-finite cost is coerced to 0 and counted, the idiom the helpers below
        # use: a bad value on one fill must not abort the panel as a failed fills fetch.
        fills: list[dict[str, Any]] = []
        malformed_costs = 0
        for row in raw_fills:
            if row.pop("exec_type", None) == "Funding":
                continue  # Phase 308: a funding settlement an earlier release stored as a fill
            try:
                notional = abs(float(row.get("cost") or 0.0))
            except (TypeError, ValueError):
                notional = math.nan
            if not math.isfinite(notional):
                notional = 0.0
                malformed_costs += 1
            fills.append({**row, "notional_usd": notional, "filled_at": row.get("timestamp")})
        if malformed_costs:
            logger.warning(
                "trade panels: %d fill(s) had a non-numeric or non-finite cost (coerced to 0) for "
                "strategy %s; volume may be understated",
                malformed_costs, strategy_id,
            )

        stage = _STAGE_SNAPSHOTS
        positions_usd, prices, nav = await _load_position_time_series(
            strategy_id, supabase, by_leg=True
        )
        exposure: dict[str, Any] = dict(await compute_exposure_metrics(strategy_id, supabase) or {})
        # The key gained a second holder between the probe and that read: the same outcome, and it
        # must come before `reconstruct_positions` below, which is the one write.
        if (exposure.get("data_quality_flags") or {}).get("exposure_metrics_skipped_shared_api_key"):
            return _shared_key_panels_result()

        # The write: it rebuilds `positions` from the fills (and returns {} without writing when the
        # strategy has none).
        stage = _STAGE_RECONSTRUCTION
        position_metrics = dict(
            await reconstruct_positions(strategy_id, supabase, exchange=exchange) or {}
        )

        stage = _STAGE_SIDE_VOLUME
        positions_list: list[dict[str, Any]] = []
        side_pcts: dict[str, Any] = {}
        if fills:
            positions_list = await db_execute(
                lambda: paginated_select(
                    supabase.table("positions")
                    .select("side, opened_at, closed_at")
                    .eq("strategy_id", strategy_id),
                    order_by=(("opened_at", False), ("id", False)),
                    truncation_hint=f"positions strategy_id={strategy_id}",
                )
            )
            side_pcts = dict(_compute_position_side_volume_pcts(fills, positions_list))

        stage = _STAGE_TRANSFORM
        flags: dict[str, Any] = {}

        trade_metrics: dict[str, Any] | None = None
        volume_metrics: dict[str, Any] | None = None
        if fills:
            fill_volume = _compute_volume_metrics(fills)
            volume_aggregator = _compute_volume_aggregator(fills)
            derived = _compute_derived_trade_metrics(fill_volume, position_metrics)
            # KPI-17: the four-bucket Trade Mix needs the global env switch AND maker/taker coverage
            # on this strategy's own fills.
            has_maker_taker = (
                os.getenv("TRADE_MIX_HAS_MAKER_TAKER", "false").lower() == "true"
                and _has_maker_taker_coverage(fills)
            )
            merged: dict[str, Any] = {
                **position_metrics,
                **fill_volume,
                **side_pcts,
                **volume_aggregator,
                **derived,
                "trade_mix": _compute_trade_mix(fills, has_maker_taker=has_maker_taker),
                # The fills are read oldest first.
                "first_fill_at": fills[0].get("timestamp"),
                "last_fill_at": fills[-1].get("timestamp"),
            }
            # H-0737: per-trade P&L is read above (R-multiples, SQN) and never persisted.
            merged.pop("realized_pnl_per_trade", None)
            _merge_into_top_level_flags(flags, merged.pop("data_quality_flags", None))
            trade_metrics = _project_trade_metrics(merged)
            volume_metrics = dict(volume_aggregator)
            if pnl_unit_unverified:
                for key in (_UNIT_UNVERIFIED_DOLLAR_KEYS | _UNIT_UNVERIFIED_PNL_RATIO_KEYS) & trade_metrics.keys():
                    trade_metrics[key] = None
                for bucket in trade_metrics.get("trade_mix", {}).values():
                    bucket["total_notional"] = None
                for key in _UNIT_UNVERIFIED_DOLLAR_KEYS & volume_metrics.keys():
                    volume_metrics[key] = None
                flags["trade_pnl_unit_unverified"] = True
            coverage = volume_aggregator.get("turnover_timestamp_coverage")
            if coverage is not None:
                flags["turnover_timestamp_coverage"] = coverage
            if _is_trade_mix_approximate(positions_list):
                flags["trade_mix_approximation"] = True
            missing_is_maker = sum(1 for f in fills if f.get("is_maker") is None)
            if missing_is_maker:
                flags["fills_missing_is_maker_pct"] = round(missing_is_maker / len(fills), 4)

        # The exposure column holds the six aggregates. The series goes to its own table; the nested
        # flags are lifted (truncation) or logged (informational), never stored beside the aggregates.
        exposure_points: list[dict[str, Any]] = list(exposure.pop("exposure_series", None) or [])
        exposure_flags = exposure.pop("data_quality_flags", None) or {}
        # WR-02: one leg that is not provably a linear USD contract refuses the whole book. The
        # grid key is "{symbol}|{side}" (the loader's by_leg mode).
        inverse_leg = any(
            not _is_linear_usd_symbol(key.rsplit("|", 1)[0])
            for held in positions_usd.values()
            for key in held
        )
        if inverse_leg:
            logger.warning(
                "trade panels: panel_inverse_leg_unsupported for strategy %s; "
                "a held leg's US-dollar value cannot be verified, so no exposure or turnover is stored",
                strategy_id,
            )
            flags["panel_inverse_leg_unsupported"] = True
            exposure_points, exposure, exposure_flags = [], {}, {}
        for key in ("exposure_series_truncated", "exposure_series_truncated_kept",
                    "exposure_series_truncated_total"):
            if key in exposure_flags:
                flags[key] = exposure_flags[key]
        for key in ("exposure_metrics_no_snapshots", "exposure_metrics_apikey_lookup_failed"):
            if exposure_flags.get(key):
                logger.info("trade panels: %s for strategy %s", key, strategy_id)
        exposure_metrics: dict[str, Any] | None = exposure or None
        # A NaN or infinite aggregate cannot be stored as JSON and would fail the whole flip, so it is
        # a writer failure here (the transform stage), which stores nothing and still completes.
        if exposure_metrics is not None and not all(
            math.isfinite(v) for v in exposure_metrics.values()
        ):
            raise ValueError(f"an exposure aggregate is not finite for strategy {strategy_id}")

        quantity_grid, price_grid, days_dropped_no_mark = _usd_grid_to_quantity_grid(
            {} if inverse_leg else positions_usd, prices
        )
        if days_dropped_no_mark:
            flags["turnover_days_dropped_no_mark"] = days_dropped_no_mark
        turnover_rows, turnover_flags = compute_turnover_series_with_flags(
            quantity_grid, price_grid, nav
        )
        _merge_into_top_level_flags(flags, turnover_flags)
        turnover_points: list[dict[str, Any]] = [
            {"date": row["date"], "value": row["turnover"]}
            for row in turnover_rows
            if isinstance(row.get("turnover"), (int, float))
        ]

        upserts: dict[str, list[dict[str, Any]]] = {}
        deletes: list[str] = []
        for kind, points in (("exposure_series", exposure_points), ("turnover_series", turnover_points)):
            if points:
                upserts[kind] = points
            else:
                deletes.append(kind)
        return TradePanelsResult(
            trade_metrics=trade_metrics,
            volume_metrics=volume_metrics,
            exposure_metrics=exposure_metrics,
            series_upserts=upserts,
            series_deletes=tuple(deletes),
            flags=flags,
        )
    except PaginatedSelectTruncated:
        raise
    except Exception as exc:  # noqa: BLE001 - Q2: any other writer failure stores nothing
        return _panels_stage_failed(strategy_id, stage, exc)


def _write_panel_series(
    supabase: Client, strategy_id: str, result: TradePanelsResult
) -> TradePanelsResult:
    """Make both panel kinds authoritative: one RPC upserts the kinds that have points, one delete
    per kind that has none. Sync (run through ``db_execute``). Returns the result that was actually
    STORED, so the caller's payload and flags describe it.

    A failed upsert (anything but a typed truncation) is a writer failure, not a failed compute: it is
    converted to the store-nothing result with ``SIBLING_BATCH_UPSERT_FAILED`` and both kinds are
    deleted. The deletes are never wrapped: a failed delete propagates to the runner's catch-all, so
    the job retries rather than leaving an older series beside fresh scalars. A result that names no
    kind (the writer did not run) issues no call."""
    stored = result
    if result.series_upserts:
        try:
            supabase.rpc(
                "upsert_strategy_analytics_series_batch",
                {"p_strategy_id": strategy_id, "p_kinds": result.series_upserts},
            ).execute()
        except PaginatedSelectTruncated:
            raise
        except Exception as exc:  # noqa: BLE001 - Q2: store nothing, flag, complete
            stored = _panels_stage_failed(strategy_id, _STAGE_UPSERT, exc)
    for kind in stored.series_deletes:
        (
            supabase.table("strategy_analytics_series")
            .delete()
            .eq("strategy_id", strategy_id)
            .eq("kind", kind)
            .execute()
        )
    return stored


async def run_csv_strategy_analytics(
    strategy_id: str,
    *,
    refresh_source: str | None = None,
    refresh_publish_status: str | None = None,
    refresh_publish_warned: bool = False,
    job_id: str | None = None,
) -> dict[str, Any]:
    """Phase 19.1 / CSV → analytics pipeline Plan 02 Task 2.

    ``refresh_source`` (Phase 161.1 / CR-03) is the recurring-refresh marker
    carried by the ``compute_analytics_from_csv`` job, forwarded across the
    chain edge by ``run_derive_broker_dailies_job``. It is KEYWORD-ONLY and
    defaults to None, so every other caller — the CSV-first wizard route, the
    composite finalizer, the tests — is byte-unchanged and takes the LOUD
    terminal-failure path exactly as before. Non-None means "this run is hop 2
    of a background maintenance refresh that no poller is watching", which is
    the only condition under which the D-15 non-destructive branch applies.
    The caller is responsible for passing ONLY a recognised marker.

    ``refresh_publish_status`` / ``refresh_publish_warned`` (Phase 161.1 / F1)
    are the strategy's PRE-REFRESH publish state, read once by hop 1 and carried
    here on the job's metadata. This function CANNOT read them for itself — see
    the snapshot block below — so they are the guard's only honest oracle. Both
    default to the unprotected value, which keeps every non-refresh caller on
    the loud path unchanged.

    ``job_id`` (Phase 164.2 / criterion 2) is the ``compute_jobs`` row whose
    failure a terminal-failure sentence written by this function DESCRIBES. It
    is stamped into ``strategy_analytics.computation_error_job_id`` beside
    ``computation_error_source = 'writer'`` in the SAME upsert as the sentence,
    which is what stops ``sync_strategy_analytics_status`` overwriting a curated
    sentence with its per-kind generic seconds later (migration
    ``20260906120000``). Same shape as ``refresh_source``: KEYWORD-ONLY, default
    None, so the three non-job callers — the CSV-first wizard route, the
    composite finalizer, the tests — are byte-unchanged. ⚠️ A None ``job_id``
    means BOTH markers are written as NULL, never a lone ``'writer'``: the two
    markers are decided by one expression (:func:`provenance_source`) because
    ``strategy_analytics_computation_error_markers_together_check`` sits on the
    failure-recording path and a half-stamp there raises 23514 and loses the
    failure record entirely. NULL markers are read as BRIDGE-OR-LEGACY
    provenance, i.e. exactly the pre-164.2 behaviour, which is the right answer
    for a failure that no compute job owns.

    Analytics pipeline for source='csv' strategies. Loads
    csv_daily_returns, builds a pd.Series, and calls compute_all_metrics
    directly — bypasses the 700-line trades-to-returns chain used by the
    exchange-backed path. CSV uploads have no fills, no positions, no
    trade_mix, no volume metrics; those panels stay null on the
    strategy_analytics row. A strategy that carries an ``api_key_id`` also gets
    the trade-panel side output (Phase 286): ``trade_metrics`` /
    ``volume_metrics`` / ``exposure_metrics`` in the one success payload and the
    ``exposure_series`` / ``turnover_series`` rows written just before it.

    Skips the exchange-specific branches entirely (the deleted trades path).
    Sets computation_status='computing' on entry; 'complete' or 'failed' on
    exit.

    On the unrecoverable-exception path (T-19.1-03 / PR #273), we wrap
    the failure-marker upsert in try/except and log a warning BEFORE
    re-raising the outer 500 — without that evidence, a `computing` row
    that gets stuck because the DB went down would leave operators
    blind. Re-derived from PR #270 commit 06c38b80 + PR #273 commit
    01cbea60 under the GSD workflow.

    WR-01 (19.1-REVIEW): mirror the exchange runner's strategy-existence
    probe before the unconditional `_mark_computing` upsert. Otherwise a
    `compute_analytics_from_csv` job enqueued for a strategy that was
    deleted between enqueue and dispatch (wizard race, admin delete-and-
    recreate) would land a spurious `strategy_analytics` row and then
    fail with a misleading "Insufficient CSV history" 400 — operator
    triage gets pointed at data quality instead of the actual cause.
    Raising 404 here gets `classify_exception`-mapped to `permanent`
    (no retry).
    """
    supabase = get_supabase()

    # Verify strategy exists BEFORE touching strategy_analytics; the
    # response is unused beyond the existence check.
    strategy_result = await db_execute(
        lambda: supabase.table("strategies")
        .select("id, user_id, api_key_id, returns_denominator_config, asset_class, source")
        .eq("id", strategy_id)
        .single()
        .execute()
    )
    if not strategy_result.data:
        raise CsvStrategyNotFound()

    # MEDIUM-1 (v1.9, DQ-03): the broker-vs-user-CSV distinguisher for the
    # interior-break NaN reinstatement below. A BROKER-sourced strategy carries an
    # api_key_id — derive_broker_dailies gates its ENTIRE (dense, gap-filled) path
    # on `api_key_id IS NOT NULL` (job_worker._load_strategy_and_key), so a
    # broker series is ALWAYS gap-filled to a dense daily calendar BEFORE the
    # 74-04 NaN-skip write. A user CSV upload has api_key_id IS NULL (the wizard
    # "CSV branch") and is NEVER gap-filled — its missing dates are legitimately
    # absent (weekend / non-trading day) and MUST NOT be NaN-filled.
    # `.single()` returns the row as a dict; the isinstance guard keeps a
    # malformed/None probe response from being mis-read as broker-sourced.
    _strategy_row = strategy_result.data
    _is_broker_sourced = bool(
        isinstance(_strategy_row, dict) and _strategy_row.get("api_key_id")
    )
    # Phase 267 DEBT-05: the CSV-upload identity's source and keyless legs. The
    # source column is written once at INSERT by the CSV finalize RPC, so a
    # keyless row whose source is not 'csv' (a deleted-key broker strategy) is out.
    _is_csv_upload: bool = bool(
        isinstance(_strategy_row, dict)
        and _strategy_row.get("source") == "csv"
        and not _is_broker_sourced
    )

    # Phase 267 DEBT-07: the membership leg of the CSV-upload identity, read HERE,
    # beside the existence probe and before `_mark_computing`, while nothing has been
    # written or computed. A failed or non-list read raises a transient job failure
    # that the queue retries; it never reaches the stamp as a swallowed NULL, which
    # would complete a genuine upload that no one re-runs and the gate then refuses.
    # Only a row inside the source and keyless legs can stamp, so only it reads.
    _csv_upload_has_no_members: bool = False
    if _is_csv_upload:

        def _read_strategy_members() -> Any:
            return (
                supabase.table("strategy_keys")
                .select("id")
                .eq("strategy_id", strategy_id)
                .limit(1)
                .execute()
            )

        try:
            _members_res = await db_read_with_retry(_read_strategy_members)
        except Exception as exc:
            logger.error(
                "csv analytics: strategy_keys membership read failed for %s (%s)",
                strategy_id,
                type(exc).__name__,
            )
            raise CsvMembershipReadUnavailable() from exc
        _members = getattr(_members_res, "data", None)
        if not isinstance(_members, list):
            logger.error(
                "csv analytics: strategy_keys membership read for %s returned a "
                "non-list payload (%s)",
                strategy_id,
                type(_members).__name__,
            )
            raise CsvMembershipReadUnavailable()
        _csv_upload_has_no_members = not _members

    # ---- Phase 161.1 / CR-03 + F1: the D-15 guard for HOP 2 -----------------
    # ⛔ THE SNAPSHOT IS HANDED IN, AND IT CANNOT BE READ HERE. That is not a
    # layering preference — it is the only correct oracle, and the earlier
    # "read it above `_mark_computing`" design was deterministically inert.
    #
    # Two writers move `strategy_analytics.computation_status` before this hop
    # can look at it, and only one of them is this function:
    #
    #   1. `_mark_computing` below writes 'computing' unconditionally, so a read
    #      taken after it could never answer terminal-success. That is why the
    #      read used to sit above it.
    #   2. The SQL status bridge got there FIRST. `run_derive_broker_dailies_job`
    #      enqueues this job and then returns DONE; `mark_compute_job_done`
    #      PERFORMs `sync_strategy_analytics_status` in the SAME transaction,
    #      with this job already `pending`. A pending job is non-terminal, so the
    #      bridge's branch (a) fires — and its CASE preserves
    #      'complete_with_warnings' but rewrites EVERYTHING ELSE to 'computing'.
    #      A strategy at plain 'complete' was therefore already at 'computing'
    #      before this function was entered at all.
    #      ⚠️ Since migration 20261003120000 (Phase 164.5.2.1) branch (a) ALSO
    #      keeps a plain 'complete' row when every in-flight job carries an
    #      in-scope refresh marker and no unprotected failure is live; any other
    #      plain-'complete' row still goes to 'computing'. So what this hop would
    #      read now depends on the in-flight jobs' markers — which is still not
    #      an oracle for the publish state at hop 1's entry, so the argument
    #      below is unchanged.
    #
    # So a read here — at ANY point, above or below `_mark_computing` — answered
    # 'computing' for every plain-'complete' row, the snapshot was None, and every
    # hop-2 failure took the LOUD path: publish state downgraded to 'failed',
    # data_quality_flags rebuilt wholesale, persisted cash series DELETEd. The
    # production cohort survived only because all 5 rows are
    # 'complete_with_warnings', which branch (a) happens to preserve — i.e. the
    # guard protected them by ACCIDENT OF THEIR STATUS, and the protection
    # vanished the moment a clean recompute left one at 'complete', which the
    # bridge migration's own header calls "what every clean recompute leaves
    # behind".
    #
    # The fix is an oracle the bridge cannot write: hop 1 reads the publish state
    # once, at its own entry, and carries it across the chain edge on this job's
    # metadata (`run_derive_broker_dailies_job._enqueue_csv_analytics`). The
    # handler validates the shape and hands it in as the two parameters below.
    #
    # ⛔ FAIL-SAFE DIRECTION, non-negotiable and identical to D-15's on the
    # derive path: anything unrecognised leaves the snapshot None, and a None
    # snapshot takes the LOUD destructive path. No marker, no forwarded status,
    # a status hop 1 declined to certify, or any value outside the
    # terminal-success pair — all of them un-publish loudly. Never fail toward
    # suppression: a wrongly-suppressed failure hangs the wizard poller on an
    # infinite spinner.
    #
    # Restoring (rather than merely omitting) the two publish columns is also
    # load-bearing. `_mark_computing` has already downgraded the row to
    # 'computing' by then, so omitting them would leave a live factsheet parked
    # at 'computing' with nothing left to move it — and the SQL bridge's
    # protection predicate (migration 20260825150000) keys on a PUBLISHED
    # status, so the row would not be protected there either. Writing the
    # snapshot back puts the row where it was and keeps both ends coherent.
    _publish_snapshot: dict[str, Any] | None = None
    if refresh_source is not None:
        # Function-local (the file's idiom) AND single-sourced: the same
        # frozenset the derive-path guard and the staleness view are pinned
        # against, never a third spelling of the pair. Only reached on the
        # refresh path, so the normal route keeps its import graph unchanged.
        from services.job_worker import STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES

        if refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES:
            _publish_snapshot = {
                "computation_status": refresh_publish_status,
                "computation_warned": bool(refresh_publish_warned),
            }
        else:
            logger.warning(
                "csv analytics: a MARKED ledger refresh (source=%s) for strategy "
                "%s carried no protectable pre-refresh publish state (%r) — "
                "taking the LOUD terminal-failure path on any failure this run.",
                refresh_source, strategy_id, refresh_publish_status,
            )

    def _guard_failure_payload_inplace(payload: dict[str, Any]) -> None:
        """D-15 for hop 2: rewrite a terminal-failure upsert payload IN PLACE so
        it records the error WITHOUT un-publishing a funded account.

        No-op when unprotected — every existing caller and every existing test
        sees the byte-unchanged payload.

        Phase 269 (DEBT-10, 2026-12-10): when the failure is final for the chain and
        its failed mark lands, ``main_worker`` then restores hop 1's outputs from the
        refresh snapshot (``services/job_worker.py``, ``_restore_hop1_writes``). This
        function still restores ONLY the publish pair.

        ⛔ IN-PLACE, AND THAT IS NOT A STYLE CHOICE. `tests/
        test_computing_started_at_stamp.py` is a JOB-01 census that walks the AST
        of every `strategy_analytics` write and can only read a payload that is a
        dict LITERAL (or a name bound to one); a payload produced by a helper
        CALL is recorded as unreadable and stepped over (its D-07 resolution
        policy). The first draft of this guard was a pure function wrapping each
        literal, which made all five terminal writers in this file invisible to
        that census — measured: its exempt count fell from 1 to 0 and the gate
        went RED. Mutating a literal the call site still owns keeps every write
        readable there. Do not "clean this up" into a return value.
        """
        if _publish_snapshot is None:
            return
        # Put the publish state back where the refresh found it. RESTORE rather
        # than omit: `_mark_computing` has already written 'computing'.
        payload["computation_status"] = _publish_snapshot["computation_status"]
        payload["computation_warned"] = _publish_snapshot["computation_warned"]
        # ⛔ And DROP the data_quality_flags rebuild. Three of the five stamp
        # sites write `{"csv_source": True}` WHOLESALE, which on a live row
        # destroys the NAV_TWR_GUARD_KEYS the derive pre-stamped — the exact
        # laundering class migration 20260707120000 closed. On a protected
        # refresh the live row's flags are still the truth, so leave them.
        payload.pop("data_quality_flags", None)
        logger.warning(
            "csv analytics: a MARKED ledger refresh (source=%s) failed for "
            "strategy %s; recorded computation_error and left the publish state "
            "(%s) intact (Phase 161.1 D-15/CR-03). The failure is still visible "
            "in compute_jobs, in computation_error, in this line, and in the "
            "staleness view.",
            refresh_source, strategy_id, _publish_snapshot["computation_status"],
        )

    async def _restore_publish_state_on_abort(reason: str) -> None:
        """F3 — put the publish state back when this run dies WITHOUT reaching
        any of the five terminal stamps.

        Phase 269 (DEBT-10, 2026-12-10): when the abort is final for the chain (a
        budget timeout at ``attempts >= max_attempts``) and its failed mark lands,
        ``main_worker`` then restores hop 1's outputs from the refresh snapshot
        (``services/job_worker.py``, ``_restore_hop1_writes``). This function still
        restores ONLY the publish pair, and a worker teardown restores nothing.

        ⛔ THE HOLE THIS CLOSES, MEASURED. The worker's per-job budget is
        ``asyncio.wait_for(handler(job), timeout=...)`` (``services/
        job_worker.py``). When it expires it cancels this coroutine with
        ``CancelledError`` — a **BaseException**. The failure arms below are
        ``except Exception``/``except WorkerJobFailure``, so NONE of them see it and
        NONE of the five guarded stamps fire. The run therefore dies with
        ``_mark_computing``'s unconditional ``computation_status='computing'``
        still on the row.

        ⚠️ WHAT THE ARMS THAT CALL THIS ACTUALLY COVER — stated precisely,
        because an earlier draft of this docstring overclaimed and a comment that
        overclaims coverage is how the next person fails to look. They cover a
        cancellation delivered ANYWHERE inside this handler, INCLUDING one that
        lands on an ``await`` inside one of the ``except Exception`` arms and
        including one that lands on ``_mark_computing``'s own round trip. They do
        that because the two abort arms live on an OUTER ``try`` that wraps both
        ``_mark_computing`` and the whole inner arm chain. They did NOT cover
        either case while they were siblings of those arms: Python does not
        re-enter sibling ``except`` clauses, so a ``CancelledError`` raised
        inside ``_mark_truncated`` / ``_mark_config_failed`` / the unrecoverable
        arm propagated straight out and the row was left at ``'computing'`` —
        precisely the state this exists to prevent.

        On a MARKED refresh that is an un-publish by omission, and it is worse
        than it looks: the SQL bridge (migration 20260825150000) then re-decides
        the state, its protection conjunct reads the row and sees ``'computing'``
        — not a PUBLISHED status — so the row is not protected there either and
        branch (b) writes ``'failed'``. ``strategyGate`` reads that as
        ``ANALYTICS_FAILED`` and the factsheet goes dark, on a recurring,
        unattended job. The bridge header's claim that a budget timeout leaves
        the row "untouched-healthy → protected" is false on hop 2: hop 2 always
        touches it first.

        ⛔ SHIELDED, NOT BLOCKING — and the distinction is a production incident,
        not a style call. This used to run ``supabase.table(...).upsert(...)
        .execute()`` RAW on the event loop, on the reasoning that an ``await``
        inside a delivered cancellation could itself be cancelled. The reasoning
        was right about the hazard and wrong about the remedy: a synchronous HTTP
        round trip here freezes the WHOLE worker loop — every other in-flight job
        and ``/healthz`` — for its duration, on exactly the runs where the DB is
        already slow enough to have blown a job budget. WEDGE-01 is this repo's
        recorded outage of precisely that shape (heavy work on the shared loop
        froze ``/healthz``), and every other ``strategy_analytics`` write in this
        module goes through ``db_execute`` for that reason.

        ``asyncio.shield`` addresses the real hazard directly: the inner
        ``db_execute`` task survives a re-cancellation of this frame, so the
        restore lands even if we are cancelled again while awaiting it. Only the
        confirmation logging is lost in that case, and ``db_execute`` runs on a
        thread pool whose work is not interrupted by cancellation anyway.

        ⛔ FAIL-SAFE DIRECTION, unchanged from the guard above: this only ever
        RESTORES a snapshot that was read as terminal-success before
        ``_mark_computing`` ran. No marker, no prior row, or a prior row that was
        not terminal-success all leave ``_publish_snapshot`` None, and this is a
        no-op — the bridge's loud ``'failed'`` stands. Never suppress toward
        green.

        This is not a third reaper. It writes only the row this job itself
        moved to ``'computing'`` moments earlier, on this job's own way out, and
        clears ``computing_started_at`` on exit exactly as every terminal stamp
        in this function does — so it hands the reaper nothing to race.
        """
        if _publish_snapshot is None:
            if refresh_source is not None:
                logger.warning(
                    "csv analytics: a MARKED ledger refresh (source=%s) for "
                    "strategy %s was aborted by %s with no protectable publish "
                    "snapshot; taking the LOUD path and leaving the terminal "
                    "state to the status bridge.",
                    refresh_source, strategy_id, reason,
                )
            return
        # ⛔ Bound to NAMES, not written inline as `_publish_snapshot[...]`
        # subscripts. `tests/test_computing_started_at_stamp.py` is a JOB-01
        # census that walks the AST of every `strategy_analytics` write and
        # classifies the status value; it recognises a string literal or a Name
        # (its "variable-status exit writer" arm, which then REQUIRES
        # computing_started_at=None — which this is). A Subscript is a value form
        # it cannot classify, and it fails LOUD on one rather than passing it
        # unclassified. Measured: the subscript spelling reddened that census.
        # Keep these locals.
        _restored_status = _publish_snapshot["computation_status"]
        _restored_warned = _publish_snapshot["computation_warned"]

        def _upsert_restore() -> None:
            _restore_payload: dict[str, Any] = {
                    "strategy_id": strategy_id,
                    # RESTORE, never omit: _mark_computing already wrote
                    # 'computing', so an omitted status is the parked-factsheet
                    # bug rather than a fix for it.
                    "computation_status": _restored_status,
                    "computation_warned": _restored_warned,
                    # JOB-01: clear on exit so a stale stamp cannot re-trigger
                    # reap_strategy_analytics_stuck_computing.
                    "computing_started_at": None,
                    # The abort stays VISIBLE — in compute_jobs, in this column,
                    # in this log line and in the staleness view. Protected is
                    # not the same as silent.
                    #
                    # ⛔ NO `refresh_source` AND NO `reason` HERE. Phase 164.2
                    # made this sentence DURABLE, so it renders to the account
                    # holder verbatim; `refresh_source` is an internal marker
                    # literal and `reason` is `type(_abort_exc).__name__`, a
                    # Python class name. Both stay on the log lines below, which
                    # are the operator channel and still name them.
                    "computation_error": (
                        "The data refresh was interrupted by an unexpected "
                        "worker shutdown before it could finish; your "
                        "previously published factsheet was left in place."
                    ),
                    # Phase 164.2 / criterion 2: this sentence is CURATED and
                    # names the abort reason, so it must survive the bridge.
                    # Both markers decided by one expression — see
                    # services/strategy_analytics_provenance.py.
                    "computation_error_source": provenance_source(job_id),
                    "computation_error_job_id": job_id,
                    # ⛔ No data_quality_flags rebuild — same laundering class
                    # (migration 20260707120000) the guard above avoids.
            }

            def _write_restore() -> None:
                supabase.table("strategy_analytics").upsert(
                    _restore_payload,
                    on_conflict="strategy_id",
                ).execute()

            upsert_or_drop_provenance(
                _restore_payload,
                _write_restore,
                where="analytics_runner._upsert_restore",
            )

        try:
            await asyncio.shield(db_execute(_upsert_restore))
        except Exception as _restore_exc:  # noqa: BLE001
            logger.error(
                "csv analytics: could not restore the publish state for "
                # ⛔ The pg_cron reaper is described, never NAMED here. JOB-07
                # (tests/test_job07_reaper_off_worker_loop.py) forbids a reaper
                # identifier anywhere on the worker's dispatch surface, string
                # literals included, so that janitor work can never be moved onto
                # the shared asyncio loop (WEDGE-01). Measured: spelling the
                # function name in this message reddened that gate.
                "strategy %s after %s (%s). The row may be stuck at 'computing' "
                "until the pg_cron stuck-'computing' reaper next runs.",
                strategy_id, reason, _restore_exc,
            )
        else:
            logger.warning(
                "csv analytics: a MARKED ledger refresh (source=%s) for strategy "
                "%s was aborted by %s; restored the pre-refresh publish state "
                "(%s) so the live factsheet is neither dark nor parked at "
                "'computing' (Phase 161.1 F3).",
                refresh_source, strategy_id, reason,
                _publish_snapshot["computation_status"],
            )

    # Mark computing.
    def _mark_computing() -> None:
        supabase.table("strategy_analytics").upsert(
            {
                "strategy_id": strategy_id,
                "computation_status": "computing",
                # JOB-01: writer-stamped transition timestamp — the pg_cron reaper
                # reap_strategy_analytics_stuck_computing (migration 20260802120000)
                # keys on THIS column, never computed_at. Client-side UTC ISO is
                # mandatory: a PostgREST payload is a literal and cannot express
                # SQL now().
                #
                # D-01/D-18 — the write is unconditional, but its EFFECT is not.
                # It depends on how this job was reached, and on one of the two
                # paths the value is written and then discarded by design:
                #
                #   * 4-hop chain (process_key_long -> sync_trades ->
                #     derive_broker_dailies -> compute_analytics_from_csv): the row
                #     has been 'computing' since hop 1, so this upsert takes its
                #     ON CONFLICT path — an UPDATE — and the BEFORE UPDATE trigger
                #     strategy_analytics_stamp_computing_started_trigger (migration
                #     20260803120000) silently COERCES the payload value back to
                #     the hop-1 chain-start stamp. The reaper's clock must measure
                #     the whole chain, not this hop, so the override is the point.
                #   * CSV-first path (src/app/api/strategies/csv-finalize/route.ts
                #     :822-826 enqueues compute_analytics_from_csv as the
                #     strategy's FIRST job, with no prior bridge call): here the
                #     stamp IS the real transition in, and it lands as written. On
                #     the upsert's INSERT path the UPDATE-only trigger (D-18) does
                #     not fire at all; on a real transition-in UPDATE its arm (c)
                #     respects an explicit stamp.
                #
                # Do not make this write conditional on the strength of the first
                # bullet alone — on the second path there is no other writer.
                "computing_started_at": datetime.now(timezone.utc).isoformat(),
            },
            on_conflict="strategy_id",
        ).execute()
    # ⛔ F4: THIS OUTER `try` IS THE ARMS' COVERAGE, and it is not cosmetic
    # nesting. The abort arms at the bottom used to be SIBLINGS of the failure
    # arms in the inner `try` below, and Python does not re-enter sibling
    # `except` clauses: a `CancelledError` delivered on an `await` INSIDE
    # `_mark_truncated` / `_mark_config_failed` / the unrecoverable arm — all of
    # which do their own DB round trips, on a run whose budget has just expired
    # because the DB is slow — propagated straight out past them. So did one
    # delivered on `_mark_computing`'s own round trip, which sat OUTSIDE the try
    # entirely. Both cases left the row at 'computing', which is the exact state
    # F3 was written to prevent, while F3's comment claimed the arm covered the
    # budget-timeout path unconditionally.
    #
    # Wrapping `_mark_computing` AND the whole inner arm chain closes the class
    # rather than the three instances: any future `await` added to any handler is
    # covered by construction.
    try:
        await db_execute(_mark_computing)

        # Phase 105 (BB-02, collapse #2, D1): the single-key cash SCALAR path joins the ONE
        # shared dailies-canonical derive route. Function-local import (matching the runner's
        # local `import pandas` idiom) keeps the import-cycle risk low AND binds the names for
        # BOTH the success persist and the terminal-arm heal-delete in the except block below.
        from services.basis_series import derive_basis_series, persist_basis_series

        try:
            # Load persisted series.
            #
            # WR-02 (19.1-REVIEW): drain every page. A bare
            # .select(...).eq(...).order(...).execute() caps at PostgREST's
            # default 1000-row response on hosted Supabase, but the CSV finalize
            # fold accepts up to 5000 rows (finalize_csv_strategy_with_returns,
            # migration 20260819120000). A 1001–5000-row CSV persists fine but
            # would silently truncate to the first 1000 rows here, feeding
            # compute_all_metrics a partial series. C3 topic H: the pages are
            # KEYSET on date, not OFFSET, so a concurrent rewrite of this
            # series between two pages cannot make a day be read twice or
            # skipped (see _load_strategy_daily_returns).
            def _load_series() -> list[dict[str, Any]]:
                return _load_strategy_daily_returns(supabase, strategy_id)
            data = await db_execute(_load_series)

            if len(data) < 2:
                # Plan 164.6.6.3.3-07 (D-08): the owner page says "We've logged
                # the error", so this terminal stamp must leave the record too.
                # Row count only; no row payload.
                logger.error(
                    "csv analytics: insufficient history for %s (%d row(s), "
                    "at least 2 required)",
                    strategy_id, len(data),
                )
                # WR-05 (19.1-REVIEW): stamp csv_source=True so the
                # provenance pill renders "CSV upload failed — insufficient
                # history" instead of falling through to generic "missing
                # data" copy. Downstream consumers gate the chip on
                # data_quality_flags?.csv_source (src/lib/types.ts:335).
                def _mark_failed() -> None:
                    # Phase 253 (SC-3): this stamp replaces data_quality_flags wholesale and has
                    # no prior row in scope; the sync-time binance_* keys come from the guarded
                    # read (never raises: the stamp must land).
                    _insufficient_flags: dict[str, Any] = {
                        "csv_source": True,
                        **read_binance_sync_flags(supabase, strategy_id),
                    }
                    _insufficient_payload: dict[str, Any] = {
                            "strategy_id": strategy_id,
                            "computation_status": "failed",
                            # SI-02 (MEDIUM-2): clear the runner-owned warned marker.
                            "computation_warned": False,
                            # JOB-01: clear on exit so a stale stamp can never re-trigger the reaper.
                            "computing_started_at": None,
                            "computation_error": "Insufficient CSV history. At least 2 data points required.",
                            # Phase 164.2 / criterion 2 — the ROADMAP's own
                            # example of a curated sentence the bridge used to
                            # replace with "CSV analytics computation failed."
                            "computation_error_source": provenance_source(job_id),
                            "computation_error_job_id": job_id,
                            "data_quality_flags": _insufficient_flags,
                    }
                    _guard_failure_payload_inplace(_insufficient_payload)

                    def _write_insufficient() -> None:
                        supabase.table("strategy_analytics").upsert(
                            _insufficient_payload,
                            on_conflict="strategy_id",
                        ).execute()

                    upsert_or_drop_provenance(
                        _insufficient_payload,
                        _write_insufficient,
                        where="analytics_runner._mark_failed",
                    )
                await db_execute(_mark_failed)
                raise CsvInsufficientHistory()

            # Local import keeps the cycle risk low (analytics_runner is
            # imported at worker startup; pandas is already pulled in via
            # services.benchmark but the explicit local import documents
            # intent).
            import pandas as pd
            dates = pd.DatetimeIndex([r["date"] for r in data])
            values = [float(r["daily_return"]) for r in data]
            returns = pd.Series(values, index=dates, name="returns")

            # MEDIUM-1 (v1.9, DQ-03): reinstate the interior-break NaN for a
            # BROKER-sourced series at the load boundary. A guarded interior day
            # (P&L-dominated / negative-NAV / dust) is np.nan and SKIPPED at the
            # csv_daily_returns write (74-04 NaN policy) → ABSENT from the stored
            # rows. Because the broker path gap-fills to a DENSE daily calendar
            # BEFORE that NaN-skip (broker_dailies.gap_fill_daily_returns), an in-span
            # missing calendar date can ONLY be such a refused/guarded day. Rebuilding
            # the series verbatim from the sparse stored rows would hide the break:
            # cumulative_twr_segmented would find no NaN and compound ACROSS it — the
            # exact bridging DQ-03 forbids (the twr_chain_broken flag still arrives via
            # the derive prestamp, but the money number would be the bridged figure).
            # Reindex to the dense [min,max] daily span so the in-span gaps become NaN
            # again; the segmenter then computes the suffix-only headline + CAGR.
            # GATED to broker sources: a user CSV (api_key_id IS NULL) is NOT
            # gap-filled, so its missing dates are legitimately absent and must stay
            # sparse — NaN-filling them would fabricate a break and corrupt the
            # headline of legitimate data.
            #
            # F-4 (convergence red team): the former `composite_dense_gap_fill` branch
            # (a 0.0-gap-filled COMPOSITE headline) is GONE. run_stitch_composite_job now
            # persists the composite headline DIRECTLY from its in-memory stitched series
            # (headline == metrics_json_by_basis.cash_settlement by construction) and no
            # longer routes through this function, so the flag had zero callers. Its
            # 0.0-fill for guard days was exactly the dishonest fabrication the root-cause
            # fix removed — keeping the dead branch invited re-routing the headline back
            # through the divergent path.
            #
            # Phase 167.2.1.1.1 NAVMTM (D-05): a day the NEXT stored mark's return covers is
            # not a refused day. From the day a key's marks start, the derive stores a
            # return only on a marked day, so a missed mark leaves an absent in-span day that
            # the reindex above would turn into a NaN chain break and move `headline_since`:
            # the opposite of "No row; next mark covers it". The derive therefore pre-stamps
            # `marks_covered_from` (apply_marks' covered_from, the first day whose absence a
            # mark covers), and the dense reindex runs only over the rows dated BEFORE it.
            # The boundary comes from the derive and not from the stored rows because stored
            # rows lack the NaN days: re-deriving it here would let the two disagree. A
            # refused day before the boundary keeps its NaN exactly as today, including one
            # immediately before it (a NaN needs a valid day after it to matter, and the
            # first mark row is one). Rows on or after it are used as stored.
            #
            # The pre-stamp is read BEFORE the reindex for that reason. It is a pure read
            # of the row the later steps read; nothing between the two positions writes it.
            # Phase 76 / 101 / 164.6.6.2: the broker derive PRE-STAMPS flags onto this
            # row before enqueuing this run, and this run rebuilds data_quality_flags
            # wholesale, so they are read here and carried below. Read BEFORE the
            # benchmark fetch: whether the series has a benchmark at all depends on
            # the `native_unit` pre-stamp.
            def _read_existing_flags() -> dict[str, Any]:
                res = (
                    supabase.table("strategy_analytics")
                    .select("data_quality_flags")
                    .eq("strategy_id", strategy_id)
                    .maybe_single()
                    .execute()
                )
                row = getattr(res, "data", None) or {}
                return dict(row.get("data_quality_flags") or {})

            existing_flags = await db_execute(_read_existing_flags)
            _navmtm = _read_navmtm_flags(existing_flags, strategy_id)
            _covered_days: list[str] | None = None

            if _is_broker_sourced and not returns.empty:
                if _navmtm.marks_covered_from is None:
                    dense_index = pd.date_range(
                        returns.index.min(), returns.index.max(), freq="D"
                    )
                    returns = returns.reindex(dense_index)
                else:
                    _boundary = pd.Timestamp(
                        date.fromisoformat(_navmtm.marks_covered_from)
                    )
                    _pre = returns[returns.index < _boundary]
                    _post = returns[returns.index >= _boundary]
                    if not _pre.empty:
                        # With rows on or after the boundary, the NaN days run up to the
                        # day before it. With none, nothing follows to break against, so
                        # the span ends at the last stored row exactly as it always has.
                        _pre_end = (
                            _boundary - timedelta(days=1)
                            if not _post.empty
                            else _pre.index.max()
                        )
                        _pre = _pre.reindex(
                            pd.date_range(_pre.index.min(), _pre_end, freq="D")
                        )
                    # Concatenate only the non-empty parts (an empty part would change
                    # the dtype pandas infers).
                    _parts = [part for part in (_pre, _post) if not part.empty]
                    returns = _parts[0] if len(_parts) == 1 else pd.concat(_parts)
                    # Every absent day of the loaded span on or after the boundary. On a
                    # single-key series that is exactly the set apply_marks names.
                    _post_days = {ts.date().isoformat() for ts in _post.index}
                    _covered_days = (
                        [
                            ts.date().isoformat()
                            for ts in pd.date_range(
                                _post.index.min(), _post.index.max(), freq="D"
                            )
                            if ts.date().isoformat() not in _post_days
                        ]
                        if not _post.empty
                        else []
                    )
                    # 188 D-02 and RESEARCH Pitfall 3: a tiny-base day is absent from the rows like
                    # a covered day, but it is NOT inside the next mark's return - the rule left it
                    # out because its base was a sliver. It is therefore a flagged gap span of the
                    # published cash series, not a covered day, and (no row, no fill) it stays out
                    # of the scalar input and breaks no chain. A realized-era tiny day sits before
                    # the boundary and is reinstated as NaN above like every guard day (D-04).
                    if _navmtm.tiny_base_days:
                        _tiny_days = frozenset(_navmtm.tiny_base_days)
                        _covered_days = [d for d in _covered_days if d not in _tiny_days]
                returns.name = "returns"

            # D-10 (RESEARCH Pitfall 4): a native-unit series (a BTC MT5 account) is
            # NOT paired with the benchmark. get_benchmark_returns("BTC") returns USD
            # BTC returns, so alpha / beta / correlation / information ratio of a
            # series measured in BTC against them would compare two units and read as
            # a real number. benchmark_rets stays None, so those metrics persist null.
            # Only a non-empty string counts as a unit; anything else is absent.
            _native_unit_raw = existing_flags.get("native_unit")
            _native_unit = (
                _native_unit_raw
                if isinstance(_native_unit_raw, str) and _native_unit_raw.strip()
                else None
            )

            benchmark_rets, benchmark_stale = None, True
            if _native_unit is None:
                try:
                    # Phase 170.2 (SC-5): the benchmark window starts at the
                    # strategy's first return date, not a fixed trailing 1000
                    # days, so a long-lived strategy keeps its full history.
                    _bench_since = (
                        returns.index.min().date()
                        if not returns.empty and isinstance(returns.index, pd.DatetimeIndex)
                        else None
                    )
                    benchmark_rets, benchmark_stale = await get_benchmark_returns(
                        "BTC", since=_bench_since
                    )
                except Exception as exc:  # noqa: BLE001
                    logger.warning(
                        "csv analytics: benchmark fetch failed for %s: %s",
                        strategy_id, exc,
                    )

            # Fix A (v1.8): thread the strategy's metrics CONVENTIONS into the SHIPPED
            # factsheet so it matches the harness-validated path — NOT a geometric /
            # √252 / calendar recompute of the persisted returns.
            #
            # Phase 105 (BB-02, collapse #2): these three conventions now feed the ONE shared
            # derive_basis_series route (the inline compute_all_metrics is GONE). The scalar
            # stays BYTE-IDENTICAL to the pre-105 compute BY CONSTRUCTION (D1): `returns` is
            # passed as `scalar_returns` (the exact legacy-conditioned series — the :2272
            # broker dense-reindex-with-NaN fork already ran), so the derive's default
            # 0.0-densify NEVER touches the scalar. `densify_policy` echoes HOW that scalar
            # was conditioned so the persisted series is round-trip-complete.
            #   * periods_per_year — ASSET-CLASS driven (#597): strategies.asset_class
            #     ('crypto' √365 / 'traditional' √252), backfilled 'crypto' for every
            #     api_key-sourced row, so a CSV-uploaded crypto strategy is ALSO √365
            #     (the old api_key_id proxy wrongly left it at 252). This is the same
            #     signal the OG card / ScenarioComposer / allocator portfolio read.
            #   * cumulative_method / day_basis — from returns_denominator_config (the
            #     allocated-capital override; Zavara → simple + active). Absent ⇒
            #     geometric + calendar (BYTE-IDENTICAL to the pre-Fix-A recompute).
            _periods_per_year = periods_per_year_for_asset_class(
                _strategy_row.get("asset_class") if isinstance(_strategy_row, dict) else None
            )
            # The MT5 weekend marker the derive pre-stamped (`services.weekend_market`). Read from
            # the flags, like `native_unit`, so a retry after a failed run still has it.
            _weekend_market = (
                parse_weekend_market(existing_flags.get(WEEKEND_MARKET_KEY))
                if _is_broker_sourced
                else None
            )
            _cumulative_method = "geometric"
            _day_basis = "calendar"
            _denominator_config = (
                parse_returns_denominator_config(
                    _strategy_row.get("returns_denominator_config")
                )
                if isinstance(_strategy_row, dict)
                else None
            )
            if _denominator_config is not None:
                _cumulative_method = _denominator_config.cumulative_method
                # B2: EXHAUSTIVE fail-loud map (no silent calendar default on a typo'd /
                # future metrics_basis). ReturnsDenominatorConfigError is dispositioned
                # PERMANENT by the except branch below (mirrors the derive path).
                _day_basis = metrics_day_basis(_denominator_config.metrics_basis)

            # Phase 105 (BB-02, collapse #2): the single-key inline compute swaps for the
            # shared derive. `returns` serves BOTH params by construction (D1): as `returns`
            # it feeds `_drop_nonfinite` → the honest sparse rows/gap_spans; as
            # `scalar_returns` it is the EXACT legacy compute input (the :2272 conditioning
            # already ran), so the scalar is byte-identical to the pre-105 recompute. The
            # densify echo is broker → "broker_nan" (in-span gaps are guard NaN), user CSV →
            # "sparse" (verbatim — NEVER 0.0-weekend-filled: the broadest SC-4 blast radius).
            # A ValueError (<2 finite rows) lands in the SAME error handling the legacy
            # compute relied on. Downstream reads (.insufficient_window/.metrics_json/
            # .sibling_kinds) are duck-compatible with the old MetricsResult.
            metrics_result = derive_basis_series(
                returns,
                benchmark_rets,
                periods_per_year=_periods_per_year,
                cumulative_method=_cumulative_method,
                day_basis=_day_basis,
                benchmark_symbol="BTC",
                scalar_returns=returns,
                densify_policy="broker_nan" if _is_broker_sourced else "sparse",
                # NAVMTM (D-05): the covered days are neither gap spans of the persisted
                # cash series nor flat days in the scalar input. None (no boundary) is
                # byte-invisible.
                covered_days=_covered_days,
                # Phase 308: the return after a left-out stretch is one day's return, so it is
                # not paired with the benchmark's move over the whole stretch.
                tiny_base_days=_navmtm.tiny_base_days,
                weekend_market=_weekend_market,
            )

            # D-02 (167.1.2.2.2-07): the load boundary above reinstated NaN on every
            # in-span day the stored rows lack (a guarded day, or the recorded gap
            # between carried-forward legacy rows and a re-derived window). Those days
            # stay MISSING in the persisted chart lists too: ``compute_all_metrics``
            # bridged them with a flat chart point, which is removed here.
            _gap_day_iso = frozenset(
                ts.date().isoformat() for ts in returns.index[returns.isna()]
            )
            _chart_metrics_json = _without_gap_day_points(
                metrics_result.metrics_json, _gap_day_iso
            )

            data_quality_flags: DataQualityFlags = {"csv_source": True}  # M-0657
            # Phase 164.6.6.2.2 (D-05): name the cumulative method this row's curve was
            # BUILT with, beside the curve, so a reader never has to guess it. This is
            # the SAME `_cumulative_method` variable handed to derive_basis_series just
            # above (assigned on every path that reaches this rebuild), never a
            # re-derivation. The RAW worker string ('geometric' | 'simple'), exactly as
            # the composite twin persists it (job_worker.py, HARD-03). Readers:
            # services/wealth_returns.curve_method_from_flags and the TS
            # curveMethodFromFlags; both default to geometric when the key is absent.
            # Stamped unconditionally and OUTSIDE both `_warned` loops below: it
            # describes the curve, it is not a defect.
            data_quality_flags["cumulative_method"] = _cumulative_method
            # A native-unit series has no benchmark BY DESIGN (D-10): that is not an
            # outage, so it must not stamp the outage flag or its note.
            if _native_unit is None and (benchmark_stale or benchmark_rets is None):
                data_quality_flags["benchmark_unavailable"] = True
                data_quality_flags["benchmark_note"] = "Benchmark data unavailable."

            # Phase 76 (v1.8 DQ-02 + DQ-01): the broker path PRE-STAMPS the coverage
            # terminus flag AND the NAV-denominator guard flags (negative/dust/flow-
            # dominated) onto this strategy_analytics row (job_worker,
            # derive_broker_dailies) BEFORE enqueuing this CSV run — the guard-broken
            # / pre-terminus days are honestly absent from csv_daily_returns, so these
            # flags are the only channel that tells the factsheet a day was refused.
            # Read each pre-existing flag and PRESERVE it (a full _mark_complete upsert
            # would otherwise wipe it) + promote status to complete_with_warnings when
            # ANY fired (MED-2 bridges the DQ-01 guard flags to the broker factsheet).
            # (existing_flags was read above, before the benchmark fetch.)
            # SHOULD-1: the pre-stamped broker warn flags (the NAV/flow/uPnL guard
            # keys derive_broker_dailies stamps onto strategy_analytics) ride the
            # broker→CSV bridge → complete_with_warnings. Iterate the ONE shared
            # NAV_TWR_GUARD_KEYS source so a new guard surfaces here by construction.
            _warned = False
            for _flag in NAV_TWR_GUARD_KEYS:
                if existing_flags.get(_flag):
                    data_quality_flags[_flag] = True  # type: ignore[literal-required]
                    _warned = True
            # 164.6.6.2.3 D-14: a RETIRED guard key (no code emits it after D-05) that a STORED
            # row still carries is kept, and it still warns, until a derive recomputes the row
            # ("Stored rows keep their old flags until the Wave 5 recompute"). Its day is still
            # missing from csv_daily_returns until then, so dropping the flag here on a CSV-only
            # re-run would silently turn the row back into a clean `complete`. A fresh derive's
            # pre-stamp never carries one (the core cannot emit it), so a recompute clears it.
            for _flag in NAV_TWR_LEGACY_GUARD_KEYS:
                if existing_flags.get(_flag):
                    data_quality_flags[_flag] = True  # type: ignore[literal-required]
                    _warned = True
            # S3 — the allocated-capital warn flags (NOT NAV_TWR_GUARD_KEYS members: they
            # originate in the allocated_capital meta, not NavTWRMeta) ride the SAME
            # bridge via the ONE shared ALLOCATED_CAPITAL_GUARD_KEYS source, iterated
            # exactly like NAV_TWR_GUARD_KEYS above — so a new allocated warn flag
            # promotes here by construction instead of a hand-copied branch.
            for _flag in ALLOCATED_CAPITAL_GUARD_KEYS:
                if existing_flags.get(_flag):
                    data_quality_flags[_flag] = True  # type: ignore[literal-required]
                    _warned = True

            # Phase 101 (MTM-01): the broker derive PRESTAMPS `mtm_gated_reason` onto
            # this row (job_worker._prestamp_dq_flags) BEFORE enqueuing this CSV run,
            # when the single-key mark_to_market pass structurally degraded. This
            # rebuild REBUILDS data_quality_flags WHOLESALE (the fresh dict above), so
            # an unbridged reason is wiped seconds after being stamped — Phase 102's
            # disabled-with-reason toggle would then read nothing. Carry it
            # PRESENT-ONLY and NON-PROMOTING: it is an availability annotation (like
            # insufficient_window / HARD-04), NOT a NAV/allocated warn flag, so it must
            # NEVER touch `_warned` (the composite path likewise never promotes on this
            # key). EXCLUDE composite→single transitions: a stale composite-era reason
            # (e.g. `unsmoothed_options_book`) is meaningless for the NEW single-key
            # headline and must not masquerade as a fresh single-key verdict — mirror
            # the Finding-5 by-basis NULLing below (`_was_composite` is hoisted here
            # from its original site so both this exclusion and `_clear_stale_by_basis`
            # read the one lookup). The next broker derive re-evaluates and re-stamps
            # honestly.
            _was_composite = bool(existing_flags.get("composite"))
            _mtm_reason = existing_flags.get("mtm_gated_reason")
            if _mtm_reason and not _was_composite:
                data_quality_flags["mtm_gated_reason"] = _mtm_reason
            # Review round 1 (SFH-01): the cause a single-key options book's MTM degrade left
            # beside the options reason. Same present-only, non-promoting carry, same
            # composite->single exclusion.
            _mtm_degrade = existing_flags.get("mtm_degrade_reason")
            if _mtm_degrade and not _was_composite:
                data_quality_flags["mtm_degrade_reason"] = _mtm_degrade

            # Phase 164.6.6.2 (D-08): carry the unit PRESENT-ONLY and OUTSIDE both
            # `_warned` loops above. It tells the reader what the series is measured
            # in; it is not a defect, so a clean BTC account stays exact-string
            # "complete" and computation_warned False.
            if _native_unit is not None:
                data_quality_flags["native_unit"] = _native_unit
            # The weekend marker, carried the same way: a clock choice, never a warning.
            if _weekend_market is not None:
                data_quality_flags["weekend_market"] = _weekend_market

            # Phase 256 OKXUNITSWITCH: carry the switch marker PRESENT-ONLY and OUTSIDE both
            # `_warned` loops, exactly like native_unit, so the wholesale rebuild does not wipe what
            # the strategy derive stamped. It is a denomination note, not a defect: a clean switched
            # account stays exact-string "complete". It does NOT touch `_native_unit`: the headline
            # series is all USD, so the benchmark pairing above and the KPI gate run as for any USD
            # row (the stored series already converts the coin segment at the daily closes).
            _unit_switch = _validated_unit_switch(existing_flags.get("unit_switch"))
            if _unit_switch is not None:
                data_quality_flags["unit_switch"] = _unit_switch

            # Phase 167.2.1.1.1 NAVMTM (D-12, D-05, D-15): carry the marks-start date, the
            # covered-from boundary and the two day lists PRESENT-ONLY, validated above, and
            # OUTSIDE both `_warned` loops, exactly like native_unit. The rebuild is wholesale,
            # so an unbridged pre-stamp would be wiped seconds after the derive wrote it. They
            # are an annotation, never a warning: a clean marked account stays exact-string
            # "complete" with computation_warned False. The owner-only marks table is never
            # read here; only a date and day names reach the published row.
            if _navmtm.marks_since is not None:
                data_quality_flags["marks_since"] = _navmtm.marks_since
            if _navmtm.marks_covered_from is not None:
                data_quality_flags["marks_covered_from"] = _navmtm.marks_covered_from
            if _navmtm.mark_gap_days is not None:
                data_quality_flags["mark_gap_days"] = _navmtm.mark_gap_days
            if _navmtm.marks_trailing_since is not None:
                data_quality_flags["marks_trailing_since"] = _navmtm.marks_trailing_since
            # 188 D-02: the tiny-base days, PRESENT-ONLY and validated like mark_gap_days. Days
            # only: the derive's per-day amounts never leave the derive (T-188-08).
            if _navmtm.tiny_base_days is not None:
                data_quality_flags["tiny_base_days"] = _navmtm.tiny_base_days

            # Phase 164.6.6.2 (D-25): carry the small-base annotation PRESENT-ONLY and
            # OUTSIDE both `_warned` loops above, exactly like native_unit. The rebuild of
            # data_quality_flags is wholesale, so an unbridged pre-stamp would be wiped
            # seconds after the derive wrote it. It is informational: the measured days keep
            # their exact returns, so a clean tiny-balance account stays exact-string
            # "complete" with computation_warned False.
            if existing_flags.get("small_base_measured") is True:
                data_quality_flags["small_base_measured"] = True

            # Phase 164.6.6.2.3 (D-07): carry the flow-timing note PRESENT-ONLY, strictly
            # `is True`, and OUTSIDE both `_warned` loops above, exactly like
            # small_base_measured. The rebuild is wholesale, so an unbridged pre-stamp would be
            # wiped seconds after the derive wrote it. A note, not a warning: a clean account
            # whose flows were counted at day level stays exact-string "complete".
            if existing_flags.get("flow_timing_day_level") is True:
                data_quality_flags["flow_timing_day_level"] = True

            # Phase 164.6.6.2.3 (D-15): the large-flow annotation rides the same PRESENT-ONLY,
            # strictly-`is True`, outside-the-`_warned`-loops carry as small_base_measured: the
            # rebuild is wholesale, so an unbridged pre-stamp would be wiped. A kept day on
            # which the factsheet says "returns can be extreme", not a warning.
            if existing_flags.get("flow_timing_day_level_large") is True:
                data_quality_flags["flow_timing_day_level_large"] = True

            # 229 (MT5D-05): the inception-day annotation rides the same PRESENT-ONLY,
            # strictly-`is True`, outside-the-`_warned`-loops carry: the rebuild is wholesale, so
            # an unbridged pre-stamp would be wiped. A note, not a warning.
            if existing_flags.get("inception_day_pnl_dropped") is True:
                data_quality_flags["inception_day_pnl_dropped"] = True

            # Phase 186 (D-12, review R3-03): carry the dropped-row flags PRESENT-ONLY, strictly
            # `is True`, and OUTSIDE both `_warned` loops above, exactly like small_base_measured.
            # The rebuild is wholesale, so an unbridged pre-stamp would be wiped seconds after the
            # derive wrote it. A flag, not a warning: the strategy stays exact-string "complete".
            # The prefix is the contract with services/exchange.py (`_record_dq_flag`) and the
            # derive's pre-stamp in services/job_worker.py.
            for _flag in existing_flags:
                if (
                    isinstance(_flag, str)
                    and _flag.startswith("daily_pnl_malformed_")
                    and existing_flags[_flag] is True
                ):
                    data_quality_flags[_flag] = True  # type: ignore[literal-required]

            # Phase 253 (SC-3, D-08): carry the sync-time binance_* keys (explicit allowlist, shape
            # validated) from the pre-stamped row, OUTSIDE both `_warned` loops: they are flags,
            # never warnings, so a flagged strategy stays exact-string "complete". Phase 272
            # (TODO-03): the same carry republishes okx_fills_reach_clamped (True only), which the
            # next clean OKX sync clears.
            for _binance_key, _binance_value in carry_binance_sync_flags(existing_flags).items():
                data_quality_flags[_binance_key] = _binance_value  # type: ignore[literal-required]

            csv_status = "complete_with_warnings" if _warned else "complete"

            # HARD-04 (#67): lift the CAGR-site insufficient_window annotation.
            # Present-only additive; deliberately AFTER csv_status and NOT touching
            # `_warned`, so it NEVER promotes computation_status (a young-but-clean
            # CSV/MT5 account stays exact-string "complete" — not a NAV_TWR_GUARD_KEYS
            # member). The CAGR value it annotates is unchanged.
            if metrics_result.insufficient_window:
                data_quality_flags["insufficient_window"] = True

            # FACTSHEETTRUTH (D-01): lift the suffix's first day, present-only and
            # additive, AFTER csv_status and NOT touching `_warned` (an annotation,
            # never a status promoter). data_quality_flags is rebuilt wholesale
            # above, so a recompute whose series is no longer chain-broken heals by
            # OMISSION: no pop is needed on this path.
            if metrics_result.headline_since is not None:
                data_quality_flags["headline_since"] = metrics_result.headline_since

            # Phase 286 WRITERS: the trade, volume and exposure panels of a KEYED strategy. Computed
            # here because the success-path flags are final and `_warned` / `csv_status` are
            # decided: the panels never touch either, so a flagged panel stays exact-string
            # "complete". A keyless strategy makes no extra read and keeps writing NULL; a deleted-key
            # broker strategy also deletes both panel kinds, a CSV upload or a composite makes no panel call.
            _key_raw = _strategy_row.get("api_key_id") if isinstance(_strategy_row, dict) else None
            _panels = (
                await _compute_trade_panels(
                    strategy_id,
                    supabase,
                    api_key_id=str(_key_raw) if _key_raw else "",
                    pnl_unit_unverified=_native_unit is not None or _unit_switch is not None,
                )
                if _is_broker_sourced
                # SFH-M1 revision: only a deleted-key broker strategy can hold stale panel rows. A CSV
                # upload or a composite never wrote any, so it makes no panel call (a transient DELETE
                # failure must not fail it).
                else _TRADE_PANELS_NOT_RUN
                if _is_csv_upload or _was_composite
                else _TRADE_PANELS_KEYLESS
            )

            # Finding 5 (non-composite direction): a strategy that STOPS being a
            # composite (members removed → single-key path) — or ANY non-composite CSV
            # recompute — is re-derived HERE with a fresh single-basis headline. The
            # freshly-built data_quality_flags above already drops the composite-only
            # flags (composite / per_key / gap_spans / gap_day_count / overlap_days /
            # mtm_gated_reason) because this upsert REPLACES the column wholesale. But
            # metrics_json_by_basis is NOT in this payload, so a prior composite's
            # object (incl. a stale mark_to_market key) would SURVIVE next to a now
            # single-key headline — silent disagreement. Null it so a stale composite
            # object can't linger. Gate on the prior row's `composite` flag so a pure
            # single-key strategy (never a composite) is byte-identical (no extra
            # column write). run_stitch_composite_job owns its OWN by-basis write and
            # never routes through this function, so any recompute HERE is genuinely
            # single-key. (`_was_composite` is assigned above, hoisted so the Phase-101
            # mtm_gated_reason exclusion shares the same lookup.)
            _clear_stale_by_basis = _was_composite

            # ── MT5-12 (D-15/D-16): producer 3's verdict of record ────────────────
            # The THIRD csv_daily_returns producer is the keyless CSV upload
            # (csv-finalize/route.ts → the finalize_csv_strategy_with_returns
            # SECDEF fold since Phase 145). Its
            # rows are written in TypeScript, so the derive seam's Python assert
            # cannot reach it; the verdict is stamped HERE instead, at the success
            # path's first analytics-side touchpoint. csv-finalize's own
            # strategy_analytics writes (route.ts:724, :763) are FAILURE placeholders
            # only, so nothing upstream of this function could have carried it.
            #
            # ⛔ PROVENANCE, never current column state. Stamping because "the verdict
            # is currently NULL" would promote a KEYED funding-only perp — whose
            # combiner honestly declined to certify it — into the gate's allow-list,
            # which is exactly the publication D-15 exists to refuse.
            #
            # Phase 267 DEBT-05 / DEBT-07: the identity is POSITIVE, and it is three
            # facts, all required: the strategies row says `source = 'csv'` (written
            # once at INSERT by finalize_csv_strategy_with_returns, updated by no
            # product path), it carries no `api_key_id` (`_is_csv_upload`, above),
            # and the strategy_keys read made at the top of the run found zero members. Anything
            # else stamps nothing, so the derive-stamped verdict survives by
            # OMISSION. Why no single fact is enough:
            #   * A deleted API key leaves a broker strategy keyless (ON DELETE SET
            #     NULL) with source 'wizard', so keyless alone relabels it (DEBT-05).
            #   * The `composite` marker is not an input any more: this very upsert
            #     rebuilds data_quality_flags and the broker derive's prestamp
            #     replaces them, so it can be gone while the series is still a stitch
            #     (DEBT-07). `strategy_keys_api_key_id_fkey` cascades, so membership
            #     alone cannot be the identity either (a former composite can have
            #     zero members), and a rejected csv strategy can gain members, so
            #     `source` alone cannot be.
            #   * KEYED — the column is ABSENT from this and every other payload in
            #     this file, so the derive-stamped verdict survives the analytics
            #     round trip by OMISSION (A1, executed against TEST in plan 142.2-04:
            #     a PostgREST upsert projects only the payload's keys).
            # The membership leg was read at the TOP of the run, before any write: a
            # failed or non-list read raised there (CsvMembershipReadUnavailable,
            # transient, retried by the queue), so by here it is only a bool.
            # `_was_composite` still feeds the mtm carries and
            # `_clear_stale_by_basis`, not this decision.
            _stamp_user_supplied: bool = _is_csv_upload and _csv_upload_has_no_members

            def _mark_complete() -> None:
                payload: dict[str, Any] = {
                    "strategy_id": strategy_id,
                    "computation_status": csv_status,
                    # SI-02: same runner-owned warned marker as the stored-trades path
                    # (TRUE when the broker→CSV guard flags promoted csv_status,
                    # FALSE on a clean run). The bridge branches (a)/(c) read it.
                    "computation_warned": _warned,
                    # JOB-01: clear on exit so a stale stamp can never re-trigger the reaper.
                    "computing_started_at": None,
                    # Phase 166.5 D-01/D-02: the DATABASE clock. Postgres reads the special
                    # timestamptz input "now" as the transaction start, in the same write as the metrics.
                    "computed_at": "now",
                    "computation_error": None,
                    # Phase 164.2 / criterion 2: a success blanks the sentence,
                    # so it must blank the provenance in the SAME statement. A
                    # marker left standing over a NULLed sentence would make the
                    # next generic write look curated. (The BEFORE UPDATE
                    # trigger strategy_analytics_drop_stale_error_provenance
                    # would also coerce these two, but a writer that states its
                    # intent is legible at the call site — the same reason the
                    # JOB-01 census demands the reaper key here.)
                    #
                    # ⚠️ NAMING them is what puts this SUCCESS write inside the
                    # T-164.2-17 deploy window: during the interval where this
                    # worker runs ahead of migration 20260906120000, PostgREST
                    # answers PGRST204 for these two keys and writes NOTHING.
                    # Unwrapped, that APIError reached the catch-all at the end
                    # of this function, _mark_unrecoverable recorded a COMPLETED
                    # computation as 'failed', _heal_delete_cash_series deleted
                    # the cash series persisted one statement earlier, and an
                    # attempt was burned against max_attempts. Hence the
                    # upsert_or_drop_provenance wrapper below — the same degrade
                    # the failure writers use, landing the pre-164.2 success
                    # payload byte for byte.
                    "computation_error_source": None,
                    "computation_error_job_id": None,
                    "data_quality_flags": data_quality_flags,
                    # Phase 286: NULL unless the panel writer ran for this keyed strategy.
                    "trade_metrics": _panels.trade_metrics,
                    "volume_metrics": _panels.volume_metrics,
                    "exposure_metrics": _panels.exposure_metrics,
                }
                if _clear_stale_by_basis:
                    # SQL NULL (never JSON null) — Phase 85 CHECK allows NULL or a jsonb
                    # object. Python None → SQL NULL.
                    payload["metrics_json_by_basis"] = None
                if _stamp_user_supplied:
                    # MT5-12: the ONE site in this file that writes the verdict. A
                    # SIBLING key — never a member of data_quality_flags, which this
                    # very upsert REPLACES wholesale (see the rebuild above) and
                    # whose NAV_TWR_GUARD_KEYS members auto-promote
                    # computation_status to complete_with_warnings, a status the
                    # publish gate PASSES (the D-16 fail-open).
                    payload["series_completeness"] = "user_supplied"
                payload.update(_chart_metrics_json)

                def _write_complete() -> None:
                    supabase.table("strategy_analytics").upsert(
                        payload, on_conflict="strategy_id"
                    ).execute()

                upsert_or_drop_provenance(
                    payload,
                    _write_complete,
                    where="analytics_runner._mark_complete",
                )

            # Phase 105 (BB-02, D5 ordering): persist the cash_settlement SERIES row BEFORE
            # the strategy_analytics scalar/status flip, so a `complete` scalar never exists
            # without its series (mirrors the job_worker series-before-DONE discipline). A
            # series-persist failure MUST abort BEFORE the scalar flip (fail-loud): it
            # propagates to the catch-all, which stamps failed AND heal-deletes the
            # (never-written) row. The single-key cash scalar is now a cache of this series.
            def _persist_cash_series() -> None:
                persist_basis_series(
                    supabase, strategy_id, basis="cash_settlement", result=metrics_result,
                )
            await db_execute(_persist_cash_series)

            # Phase 286 WRITERS: the panel series land BEFORE the flip too, so
            # `strategy_analytics.computed_at` (the factsheet payload's cache key) and the series'
            # own `computed_at` move together. A failure here is not caught: it propagates to the
            # catch-all, which stamps failed (plan 286-04 narrows it).
            _panels = await db_execute(lambda: _write_panel_series(supabase, strategy_id, _panels))
            _merge_into_top_level_flags(data_quality_flags, _panels.flags)  # type: ignore[arg-type]

            await db_execute(_mark_complete)

            if metrics_result.sibling_kinds:
                # NEW-C02-06: mirror the exchange runner's guarded sibling upsert.
                # A transient RPC blip previously re-raised into the outer except,
                # overwriting computation_status → 'failed' and discarding valid
                # scalars. Now: sibling failure sets sibling_kinds_failed=True and
                # still returns 'complete' (scalars are intact).
                try:
                    def _upsert_siblings() -> None:
                        supabase.rpc(
                            "upsert_strategy_analytics_series_batch",
                            {
                                "p_strategy_id": strategy_id,
                                "p_kinds": metrics_result.sibling_kinds,
                            },
                        ).execute()
                    await db_execute(_upsert_siblings)
                except Exception as sibling_exc:  # noqa: BLE001
                    logger.warning(
                        "csv analytics: sibling-table batch upsert failed for %s: %s",
                        strategy_id,
                        str(sibling_exc),
                    )
                    try:
                        existing = data_quality_flags or {}
                        existing["sibling_kinds_failed"] = True
                        existing["sibling_kinds_error"] = "SIBLING_BATCH_UPSERT_FAILED"
                        csv_flag_payload: dict[str, Any] = {
                            "strategy_id": strategy_id,
                            "data_quality_flags": existing,
                        }
                        await db_execute(
                            lambda: supabase.table("strategy_analytics")
                            .upsert(
                                csv_flag_payload,
                                on_conflict="strategy_id",
                            )
                            .execute()
                        )
                    except Exception as flag_exc:  # noqa: BLE001
                        logger.error(
                            "csv analytics: failed to record sibling_kinds_failed flag for %s: %s",
                            strategy_id, str(flag_exc),
                        )

            return {"status": "complete", "strategy_id": strategy_id}

        except WorkerJobFailure:
            # A deliberate, already-dispositioned worker failure (today only the
            # insufficient-history refusal, which is PERMANENT). It must pass straight
            # through: the catch-all below would re-wrap it as CsvComputationFailed
            # (`unknown`), and the queue would retry a fault that can never clear.
            raise
        except PaginatedSelectTruncated as trunc:
            # WR-03 (19.1-REVIEW) + audit-#52 fail-loud contract: mirror the
            # exchange runner's typed-truncation branch (lines 1399-1428).
            # The catch-all below would otherwise downgrade this to the
            # generic "CSV analytics computation failed." message and a
            # 500 — classify_exception then tags 500 as `unknown` →
            # indefinite retry on a permanent data-shape fault. Preserve
            # the typed signal so the dispatcher classifies it as permanent
            # and the operator-facing computation_error names the specific
            # cause.
            logger.error(
                "csv analytics: pagination truncation for %s "
                "(page_count=%d, page_size=%d, hint=%s)",
                strategy_id, trunc.page_count, trunc.page_size, trunc.hint or "n/a",
            )

            def _mark_truncated() -> None:
                # Phase 253 (SC-3): see _mark_failed; the guarded read, never raises.
                _truncated_flags: dict[str, Any] = {
                    "csv_source": True,
                    **read_binance_sync_flags(supabase, strategy_id),
                }
                _truncated_payload: dict[str, Any] = {
                        "strategy_id": strategy_id,
                        "computation_status": "failed",
                        # SI-02 (MEDIUM-2): clear the runner-owned warned marker.
                        "computation_warned": False,
                        # JOB-01: clear on exit so a stale stamp can never re-trigger the reaper.
                        "computing_started_at": None,
                        # ⛔ NO `trunc.hint` HERE. Phase 164.2 made this sentence
                        # DURABLE — the bridge no longer overwrites a stamped
                        # sentence — so whatever is written here is what the
                        # account holder reads in <StaleWarning> and in the
                        # wizard's "Details:" line. `hint` is a LOG-triage
                        # string (db.py:236-243); on the CSV path it is
                        # literally "csv_daily_returns strategy_id=<uuid>", i.e.
                        # an internal table name and a raw id. It stays on the
                        # logger.error above, which is the operator channel.
                        "computation_error": (
                            f"CSV analytics aborted: the dataset exceeds "
                            f"{trunc.page_count * trunc.page_size:,} rows and "
                            "needs operator intervention. Nothing was "
                            "published and your uploaded data was not changed."
                        ),
                        # Phase 164.2 / criterion 2: this sentence NAMES the row
                        # cap and says what did NOT happen; the per-kind generic
                        # says neither, so losing it to the bridge loses the
                        # whole diagnosis.
                        "computation_error_source": provenance_source(job_id),
                        "computation_error_job_id": job_id,
                        "data_quality_flags": _truncated_flags,
                }
                _guard_failure_payload_inplace(_truncated_payload)

                def _write_truncated() -> None:
                    supabase.table("strategy_analytics").upsert(
                        _truncated_payload,
                        on_conflict="strategy_id",
                    ).execute()

                upsert_or_drop_provenance(
                    _truncated_payload,
                    _write_truncated,
                    where="analytics_runner._mark_truncated",
                )
            try:
                await db_execute(_mark_truncated)
            except Exception as mark_exc:  # noqa: BLE001
                # Same defensive logging as _mark_unrecoverable below — if
                # the truncation-marker write itself fails, log so a stuck
                # 'computing' row has operator-visible evidence.
                logger.warning(
                    "csv analytics: could not mark strategy %s truncated: %s",
                    strategy_id,
                    mark_exc,
                )
            raise
        except ReturnsDenominatorConfigError as cfg_exc:
            # S1 / B2: a malformed returns_denominator_config (or an unknown
            # metrics_basis) is PERMANENT — never retry-forever. Mirror the derive path
            # (run_derive_broker_dailies_job stamps failed + permanent): the generic
            # `except Exception` below would downgrade this to a 500 → classify_exception
            # 'unknown' → indefinite transient retry, losing the reason. Stamp failed and
            # raise CsvMalformedDenominatorConfig (classify_exception PERMANENT, text "422: ...").
            logger.error(
                "csv analytics: malformed returns_denominator_config for %s: %s",
                strategy_id, cfg_exc,
            )

            def _mark_config_failed() -> None:
                # Phase 253 (SC-3): see _mark_failed; the guarded read, never raises.
                _config_failed_flags: dict[str, Any] = {
                    "csv_source": True,
                    **read_binance_sync_flags(supabase, strategy_id),
                }
                _config_failed_payload: dict[str, Any] = {
                        "strategy_id": strategy_id,
                        "computation_status": "failed",
                        "computation_warned": False,
                        # JOB-01: clear on exit so a stale stamp can never re-trigger the reaper.
                        "computing_started_at": None,
                        "computation_error": (
                            "Strategy returns_denominator_config is malformed; "
                            "operator intervention required."
                        ),
                        # Phase 164.2 / criterion 2: a PERMANENT, operator-
                        # actionable cause. The generic would send the reader
                        # looking at the CSV instead of at the config.
                        "computation_error_source": provenance_source(job_id),
                        "computation_error_job_id": job_id,
                        "data_quality_flags": _config_failed_flags,
                }
                _guard_failure_payload_inplace(_config_failed_payload)

                def _write_config_failed() -> None:
                    supabase.table("strategy_analytics").upsert(
                        _config_failed_payload,
                        on_conflict="strategy_id",
                    ).execute()

                upsert_or_drop_provenance(
                    _config_failed_payload,
                    _write_config_failed,
                    where="analytics_runner._mark_config_failed",
                )
            try:
                await db_execute(_mark_config_failed)
            except Exception as mark_exc:  # noqa: BLE001
                logger.warning(
                    "csv analytics: could not mark strategy %s config-failed: %s",
                    strategy_id, mark_exc,
                )
            raise CsvMalformedDenominatorConfig() from cfg_exc
        except Exception as exc:  # noqa: BLE001
            logger.error("csv analytics failed for %s: %s", strategy_id, exc)

            # WR-05 (19.1-REVIEW): stamp csv_source=True so the provenance
            # pill survives the unrecoverable failure. Without it the
            # owner-side UI sees null data_quality_flags and falls back to
            # generic "missing data" copy instead of "CSV upload failed".
            #
            # mig 20260707120000: READ-MODIFY-WRITE — do NOT wipe the column. This
            # path raises CsvComputationFailed ("500: ...", unknown) → the job goes to failed_retry and the CSV run is
            # re-dispatched (derive is NOT re-run). A wholesale {csv_source:True}
            # write here destroyed any NAV_TWR_GUARD_KEYS that derive_broker_dailies
            # pre-stamped, so attempt 2's _read_existing_flags found none →
            # _warned=False → a clean 'complete' over a guard-refused series (the
            # exact laundering class this migration kills). Preserve prior flags.
            def _mark_unrecoverable() -> None:
                prior_res = (
                    supabase.table("strategy_analytics")
                    .select("data_quality_flags")
                    .eq("strategy_id", strategy_id)
                    .maybe_single()
                    .execute()
                )
                prior_flags = dict(
                    (getattr(prior_res, "data", None) or {}).get("data_quality_flags") or {}
                )
                prior_flags["csv_source"] = True
                try:
                    _unrecoverable_payload: dict[str, Any] = {
                            "strategy_id": strategy_id,
                            "computation_status": "failed",
                            # SI-02 (MEDIUM-2): clear the runner-owned warned marker.
                            "computation_warned": False,
                            # JOB-01: clear on exit so a stale stamp can never re-trigger the reaper.
                            "computing_started_at": None,
                            "computation_error": "CSV analytics computation failed.",
                            # Phase 164.2 / criterion 2. This sentence is the
                            # LEAST specific one this runner writes, and it is
                            # stamped anyway: the marker is a claim about WHICH
                            # JOB the sentence belongs to, not a claim that the
                            # sentence is good. Leaving it unstamped would let a
                            # later, different-kind transition re-write this row
                            # with a generic naming the wrong kind.
                            "computation_error_source": provenance_source(job_id),
                            "computation_error_job_id": job_id,
                            "data_quality_flags": prior_flags,
                    }
                    _guard_failure_payload_inplace(_unrecoverable_payload)

                    def _write_unrecoverable() -> None:
                        supabase.table("strategy_analytics").upsert(
                            _unrecoverable_payload,
                            on_conflict="strategy_id",
                        ).execute()

                    # A 23514 on the markers is handled HERE and degrades to an
                    # unstamped re-issue; every other APIError — PGRST204 above
                    # all — propagates untouched to the handler below, which is
                    # what keeps the schema-cache-miss arm reachable.
                    upsert_or_drop_provenance(
                        _unrecoverable_payload,
                        _write_unrecoverable,
                        where="analytics_runner._mark_unrecoverable",
                    )
                except APIError as api_exc:
                    if getattr(api_exc, "code", None) != _PGRST_SCHEMA_CACHE_MISS:
                        # Narrow ON PURPOSE. Swallowing every APIError here would
                        # hide a serialization failure or a permission denial behind
                        # a silently degraded payload; the caller logs and continues.
                        raise
                    # D-02 / R2 — this writer is the CATCH-ALL exit: every other
                    # failure arm in this runner reaches it. If it cannot write, the
                    # already-failed job leaves the row 'computing' forever and the
                    # owner-side UI spins. So drop the key PostgREST just said it
                    # does not know and re-issue; a degraded stamp beats a permanent
                    # spinner. Omitting it is safe because the BEFORE UPDATE trigger
                    # named in _mark_computing's comment owns the exit-clear as soon
                    # as the column is visible again — and in this window the column
                    # does not exist server-side to be left stale.
                    logger.warning(
                        "csv analytics: strategy_analytics schema cache does not "
                        "know computing_started_at (code %s) — re-issuing the "
                        "terminal 'failed' for %s without it. This is a deploy "
                        "window; if it persists, PostgREST has not reloaded.",
                        _PGRST_SCHEMA_CACHE_MISS,
                        strategy_id,
                    )
                    # ⛔ AND THIS RE-ISSUE CARRIES NO PROVENANCE MARKERS, ON
                    # PURPOSE (Phase 164.2 / criterion 2). It exists for the
                    # deploy window in which PostgREST does not yet know the
                    # NEWEST column on this table, and this phase adds TWO new
                    # columns — so adding them here would defeat the arm on the
                    # very window it exists for: the re-issue would fail with
                    # the same PGRST204 that made the first write fail, and the
                    # already-failed job would leave the row 'computing'
                    # forever. Losing provenance in that window costs the
                    # curated sentence and nothing else; the bridge writes its
                    # per-kind generic, which is the pre-164.2 behaviour.
                    # ⚠️ The key set below must stay EXACTLY these five. It is
                    # the signature BOTH AST censuses exempt by shape rather
                    # than by name — test_computing_started_at_stamp.py's
                    # _STAMP_OMISSION_EXEMPT_KEYS and
                    # test_computation_error_provenance_census.py's
                    # PROVENANCE_EXEMPT_KEYS — so adding a key here does not
                    # loosen an exemption, it collapses one and reddens both
                    # gates. That is the intended direction.
                    _unrecoverable_reissue_payload: dict[str, Any] = {
                            "strategy_id": strategy_id,
                            "computation_status": "failed",
                            "computation_warned": False,
                            "computation_error": "CSV analytics computation failed.",
                            "data_quality_flags": prior_flags,
                    }
                    _guard_failure_payload_inplace(_unrecoverable_reissue_payload)
                    supabase.table("strategy_analytics").upsert(
                        _unrecoverable_reissue_payload,
                        on_conflict="strategy_id",
                    ).execute()

            try:
                await db_execute(_mark_unrecoverable)
            except Exception as mark_exc:  # noqa: BLE001
                # PR #273 (T-19.1-03) — log BEFORE re-raise so a stuck
                # 'computing' row has log evidence pointing at the inner
                # mark-unrecoverable failure. Without this, the strategy
                # would be stuck in 'computing' forever with no operator
                # signal.
                logger.warning(
                    "csv analytics: could not mark strategy %s unrecoverable: %s",
                    strategy_id,
                    mark_exc,
                )

            # Phase 105 (BB-02, D3 SECONDARY): heal-DELETE the cash_settlement series row so a
            # stale row from a prior longer-history derive never outlives this authoritative
            # 'failed' stamp. DEFENSE-IN-DEPTH — the Plan-02 read gate is the primary
            # guarantee. A heal failure must NEVER mask the terminal stamp that invoked it:
            # swallow + warn (mirrors job_worker._heal_delete_basis_series).
            #
            # ⛔ CR-03 (161.1-REVIEW): SKIPPED on a protected refresh. This is the
            # half that is easy to miss on this path too — the payload transform
            # above preserves the publish state, but this DELETE would still strip a
            # live factsheet's cash_settlement series, and no bridge branch and no
            # later run can put it back. `_publish_snapshot is not None` means the
            # row was terminal-SUCCESS when this refresh started, so the persisted
            # series it is rendering is current, not stale.
            def _heal_delete_cash_series() -> None:
                persist_basis_series(
                    supabase, strategy_id, basis="cash_settlement", result=None,
                )
            if _publish_snapshot is None:
                try:
                    await db_execute(_heal_delete_cash_series)
                except Exception as heal_exc:  # noqa: BLE001
                    logger.warning(
                        "csv analytics: cash series heal-delete failed for %s "
                        "(terminal stamp already applied): %s",
                        strategy_id,
                        heal_exc,
                    )

            raise CsvComputationFailed()
    except asyncio.CancelledError:
        # F3 — FIRST, and it must stay above the arms below to be readable as
        # what it is: the budget-timeout path. CancelledError is a BaseException,
        # so the inner arms cannot catch it and every terminal stamp is skipped.
        # See _restore_publish_state_on_abort.
        await _restore_publish_state_on_abort("the worker's per-job budget timeout")
        raise
    except Exception:
        # ⛔ A PASS-THROUGH, and it is load-bearing: it keeps the arm below
        # BaseException-ONLY. Every ordinary failure is already dispositioned by
        # the inner arms (which stamp, heal and re-raise); without this arm the
        # broad one would also catch those and call the restore on a run that has
        # already written its terminal state.
        raise
    except BaseException as _abort_exc:
        # F3, the CLASS rather than the one instance. CancelledError is the
        # measured case and has its own arm above; this catches the rest of the
        # BaseException family (SystemExit / KeyboardInterrupt on a worker being
        # torn down, a nested CancelledError re-raised by a helper). Every one of
        # them means the same thing: we are leaving without a terminal stamp,
        # and _mark_computing's 'computing' is still on the row.
        #
        # Re-raised UNCHANGED and immediately — nothing is swallowed, no control
        # flow is altered, and an unprotected row still takes the loud path.
        await _restore_publish_state_on_abort(type(_abort_exc).__name__)
        raise
