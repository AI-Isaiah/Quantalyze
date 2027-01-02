"""Phase 253 BINANCECURSOR (SC-3, D-08, D-09): the sync-time ``binance_*`` data-quality keys
(and, since Phase 272 TODO-03, the one OKX key ``okx_fills_reach_clamped``),
carried through every follow-on writer of ``strategy_analytics.data_quality_flags`` and cleared
by the next Binance sync that does not raise them.

WHY THIS EXISTS. ``run_sync_trades_job`` writes ``binance_stop_below_cursor`` and the other
``binance_*`` keys onto ``data_quality_flags`` (they name a span of fills the read left unread).
The chained ``derive_broker_dailies`` prestamp and the ``run_csv_strategy_analytics`` rebuild
both replace that column wholesale, so before this module the WARNING log was the only lasting
signal (round-3 WR-02). The re-read guarantee itself never depended on these keys: it lives in
``strategy_fills_reread_bounds``. They are an operator-facing signal, nothing more.

Phase 272 (TODO-03) adds the OKX twin: ``_fetch_raw_trades_okx`` records
``okx_fills_reach_clamped`` when it raises an old seed to the fills floor, ``run_sync_trades_job``
writes it, and the same two wholesale writers would have erased it within one job chain. It is
carried and cleared the same way, and a clean OKX read clears it (venue-scoped, see
``clear_absent_binance_sync_flags``).

THE ALLOWLIST IS EXPLICIT, never a prefix match. Nine Binance keys (``BINANCE_SYNC_FLAG_KEYS``)
plus one OKX key (``OKX_SYNC_FLAG_KEYS``), each in its own tuple, each with a validated shape, so a
future ``binance_*`` key written for another purpose is never carried by accident, and a
tampered or malformed value is dropped instead of being republished. ``daily_pnl_malformed_binance``
and ``daily_pnl_binance_income_fallback`` belong to the daily-P&L path and have their own carry;
they are NOT in the allowlist. Neither are ``sync_truncated_okx`` and ``sync_truncated_okx_pages``:
they hold the OKX cursor, and republishing a stale one would pin it.

COUNTS, NEVER NAMES (Phase 265, ``[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]``). ``data_quality_flags``
is readable by anon for every published strategy, so a traded-symbol string on it is a disclosure.
The producers (``services/exchange.py``) still drain symbol LISTS in-process, because the cursor
gate reads them by truthiness. At the one site they reach the stored row, ``symbol_lists_to_counts``
maps each list to a positive ``*_count`` key and hands the names back for the operator log only.
The allowlist therefore carries the five COUNT keys, never a list: a legacy list on a prior row is
not carried by the derive prestamp or the CSV rebuild. A count is the length of the drained list,
which ``_record_dq_flag`` already deduplicated and capped, so it reads "at least this many". The
two ``*_samples`` keys share the map because they share the stamp site, but they are NOT in the
allowlist (they live until the next derive prestamp replaces the column), so their counts are not
carried either.

LEAF MODULE. Imports only ``logging``, ``copy`` and ``typing`` so ``services/job_worker.py`` and
``services/analytics_runner.py`` can both import it without a cycle. ``read_binance_sync_flags``
takes the client as a parameter for the same reason.

NONE OF THE TEN KEYS IS A WARNING (the nine Binance keys and the OKX key). None is in ``NAV_TWR_GUARD_KEYS`` or
``ALLOCATED_CAPITAL_GUARD_KEYS``, so carrying one can never promote ``computation_status`` to
``complete_with_warnings`` or set ``computation_warned``.
"""

from __future__ import annotations

import copy
import logging
from collections.abc import Mapping
from typing import Any, Final

from services.weekend_market import WEEKEND_MARKET_KEY, parse_weekend_market

logger = logging.getLogger("quantalyze.analytics.binance_sync_flags")

# True only.
_TRUE_KEYS: Final[tuple[str, ...]] = (
    "binance_fills_reach_clamped",
    "binance_fill_cursor_advance_plus1",
    "binance_stop_below_cursor",
)
# A positive int (not a bool): the length of the drained, capped symbol list of the same name.
_SYMBOL_COUNT_KEYS: Final[tuple[str, ...]] = (
    "binance_partial_symbol_count",
    "binance_unlisted_symbol_count",
    "binance_page_cap_symbol_count",
    "binance_untimed_page_symbol_count",
    "binance_deadline_symbol_count",
)
# An int (not a bool), at least 0: an epoch-millisecond instant.
_NON_NEGATIVE_INT_KEYS: Final[tuple[str, ...]] = ("binance_read_through_ms",)

BINANCE_SYNC_FLAG_KEYS: Final[tuple[str, ...]] = (
    *_TRUE_KEYS,
    *_SYMBOL_COUNT_KEYS,
    *_NON_NEGATIVE_INT_KEYS,
)

# Phase 272 TODO-03. True only, like the Binance clamp flag. Produced by ``_fetch_raw_trades_okx``
# when it raises an old seed to the fills floor (services/exchange.py). A constant True with no
# symbol, instrument, account or timestamp, so it is safe on the anon-readable column.
_OKX_TRUE_KEYS: Final[tuple[str, ...]] = ("okx_fills_reach_clamped",)
OKX_SYNC_FLAG_KEYS: Final[tuple[str, ...]] = (*_OKX_TRUE_KEYS,)

# Drained list key -> the count key stored in its place. Seven entries: the five Binance symbol
# lists and the two cross-venue sample keys. The count name is self-describing on purpose, so
# nobody later "fixes" a count back into a list.
SYMBOL_LIST_COUNT_KEYS: Final[Mapping[str, str]] = {
    "binance_partial_symbols": "binance_partial_symbol_count",
    "binance_unlisted_symbols": "binance_unlisted_symbol_count",
    "binance_page_cap_symbols": "binance_page_cap_symbol_count",
    "binance_untimed_page_symbols": "binance_untimed_page_symbol_count",
    "binance_deadline_symbols": "binance_deadline_symbol_count",
    "fee_currency_mismatch_samples": "fee_currency_mismatch_sample_count",
    "unknown_trade_side_samples": "unknown_trade_side_sample_count",
}


def _valid(key: str, value: object) -> bool:
    """Whether ``value`` has the shape ``key`` is allowed to carry. Pure, never raises."""
    if key in _TRUE_KEYS or key in _OKX_TRUE_KEYS:
        return value is True
    if key in _SYMBOL_COUNT_KEYS:
        return isinstance(value, int) and not isinstance(value, bool) and value > 0
    if key in _NON_NEGATIVE_INT_KEYS:
        return isinstance(value, int) and not isinstance(value, bool) and value >= 0
    return False


def symbol_lists_to_counts(
    flags: Mapping[str, Any],
) -> tuple[dict[str, Any], dict[str, list[str]]]:
    """Split the drained ``flags`` into the public payload and the names for the operator log.

    Returns ``(public, names)``. ``public`` is a NEW dict: ``flags`` minus every key of
    ``SYMBOL_LIST_COUNT_KEYS``, plus a positive count key for each valid list (the length of the
    drained list, already deduplicated and capped upstream, so "at least this many"). ``names``
    maps each valid list key to a copy of its list. A malformed value (not a list, empty, or any
    non-str item) yields neither a count nor names. ``flags`` is never mutated: the cursor gate
    reads the drained lists by truthiness in the same function. Pure, never raises, logs nothing.
    """
    public: dict[str, Any] = {
        key: value for key, value in flags.items() if key not in SYMBOL_LIST_COUNT_KEYS
    }
    names: dict[str, list[str]] = {}
    for list_key, count_key in SYMBOL_LIST_COUNT_KEYS.items():
        value = flags.get(list_key)
        if (
            isinstance(value, list)
            and len(value) > 0
            and all(isinstance(item, str) for item in value)
        ):
            public[count_key] = len(value)
            names[list_key] = list(value)
    return public, names


def carry_binance_sync_flags(flags: object) -> dict[str, Any]:
    """The allowlisted sync-time keys of ``flags`` whose value has the key's shape, as deep copies.

    Pure: ``isinstance`` checks only, never raises, logs nothing (the ``_last_success_snapshot``
    posture). A non-dict input is ``{}``. A key outside the allowlists, such as
    ``sync_truncated_okx``, is never carried. Iterates the Binance tuple, then the OKX tuple.
    """
    if not isinstance(flags, dict):
        return {}
    return {
        key: copy.deepcopy(flags[key])
        for key in (*BINANCE_SYNC_FLAG_KEYS, *OKX_SYNC_FLAG_KEYS)
        if key in flags and _valid(key, flags[key])
    }


def clear_absent_binance_sync_flags(
    existing: dict[str, Any],
    fresh: Mapping[str, Any],
    *,
    keys: tuple[str, ...] = BINANCE_SYNC_FLAG_KEYS,
) -> bool:
    """Pop from ``existing`` every key of ``keys`` that ``fresh`` does not carry (D-09).

    ``fresh`` is what the sync that just ran raised. Returns whether anything was popped, so the
    caller can write the row even when nothing else changed. The caller owns WHEN this is safe
    (a read that ran and did not raise, a flag load that succeeded) and WHICH venue's allowlist
    applies: it passes ``keys=OKX_SYNC_FLAG_KEYS`` for an OKX read and takes the Binance default
    otherwise, so one venue's read never clears another venue's keys. This function only does the
    removal.
    """
    cleared = False
    for key in keys:
        if key in existing and key not in fresh:
            existing.pop(key)
            cleared = True
    return cleared


def read_binance_sync_flags(supabase: Any, strategy_id: str) -> dict[str, Any]:
    """The carried sync-time keys currently stored on ``strategy_id``'s ``data_quality_flags``,
    and its MT5 weekend marker.

    For the WHOLESALE FAILURE writers (the derive's failed stamp and the CSV runner's
    insufficient-history, truncated and config-failed arms), which build their flags as
    ``{"csv_source": True}`` and have no prior row in scope. One ``strategy_analytics`` read.

    NEVER RAISES. A failed stamp must land, so any exception here logs ONE WARNING naming the
    strategy and the exception class and returns ``{}``: the stamp then carries nothing, which is
    the pre-Phase-253 behaviour, and the re-read guarantee does not depend on it.
    """
    try:
        res = (
            supabase.table("strategy_analytics")
            .select("data_quality_flags")
            .eq("strategy_id", strategy_id)
            .maybe_single()
            .execute()
        )
        row = getattr(res, "data", None)
        if not isinstance(row, dict):
            return {}
        flags = row.get("data_quality_flags")
        carried = carry_binance_sync_flags(flags)
        # The failure keeps the last series, and blends still read it: its MT5 weekend marker
        # stays with it, or their volatility would change with nothing to say why.
        marker = parse_weekend_market(flags.get(WEEKEND_MARKET_KEY)) if isinstance(flags, dict) else None
        if marker is not None:
            carried[WEEKEND_MARKET_KEY] = marker
        return carried
    except Exception as exc:  # noqa: BLE001 - a failure stamp must land, whatever this read does
        logger.warning(
            "binance_sync_flags: could not read the stored data_quality_flags for strategy %s "
            "(%s); the failure stamp carries no binance_* sync keys",
            strategy_id,
            type(exc).__name__,
        )
        return {}
