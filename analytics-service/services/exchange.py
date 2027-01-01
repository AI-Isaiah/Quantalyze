import asyncio
import calendar
import ccxt.async_support as ccxt
import logging
import math
import os
import random
import re
import time
from collections import Counter
from collections.abc import Awaitable, Callable, Iterable, Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Final, Literal, NamedTuple, TypedDict

from supabase import Client

from services.account_identity import VENUES_WITH_ACCOUNT_ID, venue_account_id_from
from services.account_unit import USD_FLOORS
from services.binance_income import (
    BINANCE_INCOME_REACH_DAYS,
    BinanceIncomeCeilingExceeded,
    BinanceIncomeDeadlineReached,
    _parse_time_ms,
    binance_income_walk_start_ms,
    walk_binance_income,
)
from services.closed_sets import EUR_PEGGED, is_trade_side
from services.exchange_pagination import (
    PageRequest,
    PageResult,
    ProviderPaginationContract,
    walk_paginated,
)
from services.ingestion._timestamps import coerce_to_aware_utc
from services.metrics import _safe_float
from services.price_rule import is_stable_value
from services.redact import scrub_freeform_string
from services.unit_switch import CoinBillCensus, UnitSwitch, UnitSwitchResolver

logger = logging.getLogger("quantalyze.analytics")

# The single source of truth for the key-authentication-failure detail string.
# The Next.js `classifyKeyValidationError` (src/lib/wizardErrors.ts) maps any
# detail whose lowercase form includes "authentication failed" to
# KEY_AUTH_FAILED. Both the ccxt AUTH_FAILED arm below and the non-ccxt sFOX
# branch in routers/exchange.py reuse THIS constant so the cross-language
# contract cannot drift from one site (a reword here must update the TS matcher).
AUTH_FAILED_DETAIL = "Authentication failed. Check your API key and secret."

# Shared UPSTREAM-transient detail strings. Like AUTH_FAILED_DETAIL, these are
# the single source of truth for two cross-language contracts: the ccxt arms in
# validate_key_permissions below AND the non-ccxt sFOX branch in
# routers/exchange.py (F4) both emit THESE constants, so a sFOX 429 / 5xx is
# classified BYTE-IDENTICALLY to the equivalent ccxt failure by
# classifyKeyValidationError (src/lib/wizardErrors.ts) — never misreported as a
# credential problem. RATE_LIMITED_DETAIL contains "rate" → KEY_RATE_LIMIT.
RATE_LIMITED_DETAIL = (
    "Exchange rate-limited the validation request. Wait a moment "
    "and try again — repeated failures may indicate a missing "
    "read scope."
)
NETWORK_ERROR_DETAIL = (
    "Network error reaching the exchange. Check connectivity "
    "and try again."
)

# 167-CREDTRUST (D-05, D-07) — the single source of truth for the
# "sign-in did not complete" detail string. Sibling of AUTH_FAILED_DETAIL /
# NETWORK_ERROR_DETAIL immediately above: it is the classifier's live input
# on `POST /api/validate-key` (`classifyKeyValidationError`,
# src/lib/wizardErrors.ts), a reword changes behaviour, and this is the
# single source of truth for this arm's detail.
#
# It is reached through `VENUE_WIRE_CODE_TO_VERDICT`'s `SIGN_IN_FAILED` row
# BEFORE the TS substring cascade ever sees it — but the row is the ONLY
# thing standing between this string and the cascade, so it was still swept
# against the cascade's needles (services/closed_sets.py's MT5 detail block
# names the rule and the needle list) before it landed: 0 collisions across
# every needle checked. Any reword MUST re-run that sweep.
SIGN_IN_FAILED_DETAIL = (
    "The sign-in attempt did not complete, and the venue did not confirm "
    "the credential."
)


# Audit-2026-05-07 C-0225 / M-0663 / H-0670 — per-call transient data-quality
# flags. Callers (job_worker / reconcile) read these via
# ``get_and_clear_last_dq_flags()`` AFTER awaiting ``fetch_raw_trades``. Using
# a ContextVar keeps ``fetch_raw_trades``' public signature stable (returns
# ``list[dict]``) while surfacing partial-failure / truncation / fee-currency-
# mismatch information that would otherwise be silent. Without this, the
# downstream ``data_quality_flags`` on ``strategy_analytics`` cannot reflect
# that a Binance sync only fetched 3 of 5 symbols, or that an OKX pagination
# hit the 100-page cap, or that a fill paid its fee in BNB while the quote
# was USDT.
#
# Audit-2026-05-07 red-team MEDIUM conf=8 — the ``default={}`` literal is
# captured ONCE at module load and SHARED across every reader that calls
# ``.get({})``. CALLERS MUST TREAT THE RETURN OF ``.get({})`` AS READ-ONLY:
# never mutate the returned dict in place (e.g. ``current = _LAST_DQ_FLAGS.get({});
# current['x'] = ...``), because on the no-set path that mutation lands on
# the shared module default and leaks across asyncio tasks. The current
# call sites build a fresh ``dict(...)`` copy before write (see
# ``_record_dq_flag``); ``get_and_clear_last_dq_flags`` returns a defensive
# copy too. Read-only ``.get(..., default).get('subkey', default2)`` chains
# (e.g. ``_check_fee_currency_mismatch``) are safe.
_LAST_DQ_FLAGS: ContextVar[dict[str, Any]] = ContextVar(
    "_LAST_DQ_FLAGS", default={}
)


# Audit-2026-05-07 red-team MEDIUM conf=8 — cap on the per-task list-valued
# DQ flag merge so a hostile / mis-behaving exchange returning thousands of
# strings (e.g. a 1500-symbol Binance cold-start sweep that 500-errors on
# every symbol) cannot inflate the JSONB row beyond the PostgreSQL TOAST
# inline threshold. ``_check_fee_currency_mismatch`` already self-bounds
# its sample list at 16; this is the global belt for any list-valued DQ
# key surfaced via ``_record_dq_flag`` (currently
# ``binance_partial_symbols`` and ``fee_currency_mismatch_samples``).
_DQ_LIST_MERGE_CAP = 64


def get_and_clear_last_dq_flags() -> dict[str, Any]:
    """Return the data_quality_flags accumulated during the most recent
    ``fetch_raw_trades`` / ``fetch_daily_pnl`` call on this asyncio task,
    then reset to an empty dict.

    The flags are populated transiently inside ``fetch_raw_trades``,
    ``fetch_daily_pnl``, and their per-exchange helpers; callers
    (``services.job_worker.run_sync_trades_job`` and
    ``run_reconcile_strategy_job``) MUST invoke this immediately after
    the await to drain the value, otherwise a subsequent call from the
    same task would see stale flags. Empty dict on no-issue paths (most
    common case).

    Closed audit findings: C-0225 (partial-symbol failures),
    M-0663 (sync_truncated), H-0670 (fee_currency_mismatch).

    Audit-2026-05-07 red-team MEDIUM conf=8 — return a SHALLOW COPY so a
    caller that mutates the returned dict cannot mutate the shared
    module-default ``{}`` on the no-set path. The empty-buffer return
    is a fresh dict, not the module default.
    """
    flags = _LAST_DQ_FLAGS.get({})
    if flags:
        _LAST_DQ_FLAGS.set({})
        return dict(flags)
    return {}


# ---------------------------------------------------------------------------
# Phase 256 OKXUNITSWITCH (plan 03) — the unit-switch side channels.
#
# ``fetch_daily_pnl`` returns USDT daily-P&L records and nothing else; an OKX account that moved
# from a stable coin into a coin has bills in two units, and the coin half never enters a record
# (RESEARCH anti-pattern: coin amounts are not USDT). They travel on this side channel, set only
# when a caller passed a ``unit_switch`` resolver and the walk found coin bills, drained by the
# caller on the next statement exactly like the DQ flags.
@dataclass(frozen=True, slots=True)
class UnitSwitchRead:
    """What one switch-aware OKX bills read found, besides the USDT records it returned.

    ``switch`` is the resolver's ``UnitSwitch`` (``None`` when it refused); ``refusal`` is the
    closed token the resolver returned (a ``UNIT_SWITCH_REFUSALS`` member, or the derive's
    ``holdings_read_failed``); ``census`` is coin -> (first UTC day, bill count) as handed to the
    resolver; ``stable_by_day`` is the signed stable P&L per UTC day (equal to the returned
    records); ``coin_by_day`` is the native coin amount per UTC day (on either side of
    ``switch.last_usd_day``; the splitter books the days up to it in USD). On a refusal both day maps are empty."""

    switch: UnitSwitch | None
    refusal: str | None
    census: dict[str, tuple[str, int]]
    stable_by_day: dict[str, float]
    coin_by_day: dict[str, float]


_LAST_UNIT_SWITCH_READ: ContextVar[UnitSwitchRead | None] = ContextVar(
    "_LAST_UNIT_SWITCH_READ", default=None
)


def get_and_clear_last_unit_switch_read() -> UnitSwitchRead | None:
    """Return the ``UnitSwitchRead`` the most recent ``fetch_daily_pnl`` on this task stored, then
    reset it to ``None``. ``None`` when no resolver was passed or the walk found no coin bills.
    The value is immutable, so no defensive copy is needed (unlike the DQ flags dict)."""
    read = _LAST_UNIT_SWITCH_READ.get(None)
    if read is not None:
        _LAST_UNIT_SWITCH_READ.set(None)
    return read


#: Phase 264 KEYBASE D-02: the OKX bills ``type`` of a funding <-> trading transfer (OKX v5 "Get bill
#: types": type "1" Transfer, subTypes "11" Transfer in and "12" Transfer out).
OKX_TRANSFER_BILL_TYPE: Final[str] = "1"

# Phase 264 D-02: the transfer bills an OPTED-IN OKX walk read (``fetch_daily_pnl(...,
# okx_transfers=True)``, passed by the nightly derive and the archive rebuild's live reference).
# ``None`` means the read was not asked;
# a tuple (empty when the reach holds no transfer bill) means the opted-in walk ran its window loop,
# and it holds the rows of every window that completed. Each row is a copy of the venue's row with
# one added key ``_served_by`` ("bills" or "bills_archive"), so the classifier can tell which
# endpoint's ``balChg`` it is reading. The rows never enter the realized aggregation.
_LAST_OKX_TRANSFER_READ: ContextVar[tuple[dict[str, Any], ...] | None] = ContextVar(
    "_LAST_OKX_TRANSFER_READ", default=None
)


def get_and_clear_last_okx_transfer_read() -> tuple[dict[str, Any], ...] | None:
    """Return the transfer bills the most recent opted-in ``fetch_daily_pnl`` on this task kept, then
    reset the channel to ``None``. ``None`` when the walk was not asked for them."""
    read = _LAST_OKX_TRANSFER_READ.get(None)
    if read is not None:
        _LAST_OKX_TRANSFER_READ.set(None)
    return read


# The live per-currency share of an OKX account's equity, from the SAME raw balance response
# ``fetch_okx_total_equity_and_upl_usd`` already reads (no second request). The derive needs it for
# a key that has no stored holdings. ``None`` until a clean response with a positive total.
class OkxCoinTrade(NamedTuple):
    """The coin side of one spot trade bill (Phase 308): what the balance gained (+) or lost (-) besides
    the fee, and the price in dollars. The price is ``None`` when the pair is not quoted in a stable coin,
    and for a margin trade: OKX does not say whether its ``pnl`` already states that result."""

    ccy: str
    day: str
    amount: float
    price_usd: float | None


_LAST_OKX_COIN_TRADES: ContextVar[tuple[OkxCoinTrade, ...] | None] = ContextVar(
    "_LAST_OKX_COIN_TRADES", default=()
)


def get_and_clear_last_okx_coin_trades() -> tuple[OkxCoinTrade, ...] | None:
    """The coin trades the most recent ``fetch_daily_pnl`` on this task read (``None``: one was not
    readable), then clear them."""
    trades = _LAST_OKX_COIN_TRADES.get()
    _LAST_OKX_COIN_TRADES.set(())
    return trades


def _okx_coin_trades(bills: Iterable[Mapping[str, Any]]) -> tuple[OkxCoinTrade, ...] | None:
    """The spot and margin trade bills (type 2) booked in a coin. ``balChg`` is the whole change of the
    balance, so ``pnl`` and ``fee``, which the daily P&L already counts, are taken out. ``None`` when a bill does not state its change:
    a skipped trade would shift the coin balance of every earlier day."""
    trades: list[OkxCoinTrade] = []
    for bill in bills:
        ccy = str(bill.get("ccy") or "")
        if (
            str(bill.get("type", "")).strip() != "2"
            or bill.get("instType") not in ("SPOT", "MARGIN")
            or not _OKX_CCY_CODE_RE.fullmatch(ccy)
            or is_stable_value(ccy)
        ):
            continue
        day = _okx_bill_utc_day(bill.get("ts", ""))
        change = _finite_float(bill.get("balChg"), label="OKX bill balChg")
        pnl, fee = (_finite_float(bill.get(name) or 0, label=f"OKX bill {name}") for name in ("pnl", "fee"))
        if day is None or change is None or pnl is None or fee is None:
            return None
        amount = change - pnl - fee
        price = _finite_float(bill.get("px") or 0, label="OKX bill px") or 0.0
        in_dollars = bill["instType"] == "SPOT" and is_stable_value(str(bill.get("instId") or "").rpartition("-")[2])
        if amount != 0.0:
            trades.append(
                OkxCoinTrade(ccy.upper(), day, amount, price if in_dollars and price > 0.0 else None)
            )
    return tuple(trades)


_LAST_OKX_CCY_SHARE: ContextVar[dict[str, float] | None] = ContextVar(
    "_LAST_OKX_CCY_SHARE", default=None
)


def get_and_clear_last_okx_ccy_share() -> dict[str, float] | None:
    """Return the per-ccy equity share (upper-case code -> fraction of the summed ``eqUsd``) the most
    recent ``fetch_okx_total_equity_and_upl_usd`` on this task recorded, then reset to ``None``.
    Returns a copy so a caller cannot mutate the stored dict."""
    share = _LAST_OKX_CCY_SHARE.get(None)
    if share is not None:
        _LAST_OKX_CCY_SHARE.set(None)
        return dict(share)
    return None


# The live USD price of each coin in the SAME balance response (``eqUsd / eq`` per currency): the unit
# switch's coin anchor is the live equity divided by it, so the anchor never mixes the live equity with
# yesterday's close (WR-01). ``None`` until a clean response with a priced coin.
_LAST_OKX_CCY_PRICE: ContextVar[dict[str, float] | None] = ContextVar(
    "_LAST_OKX_CCY_PRICE", default=None
)


def get_and_clear_last_okx_ccy_price() -> dict[str, float] | None:
    """Return the per-ccy live USD price (upper-case code -> ``eqUsd / eq``) the most recent
    ``fetch_okx_total_equity_and_upl_usd`` on this task recorded, then reset to ``None``."""
    price = _LAST_OKX_CCY_PRICE.get(None)
    if price is not None:
        _LAST_OKX_CCY_PRICE.set(None)
        return dict(price)
    return None


class OkxCoinsHeld(NamedTuple):
    """What an OKX balance holds: ``cash`` per currency with a non-zero ``eq``, without its open profit,
    and that open profit of all currencies in dollars. Both come from the per-currency entries: the
    account-level ``upl`` is blank in some account modes."""

    cash: dict[str, float]
    open_usd: float


# The coins the SAME balance response shows a non-zero ``eq`` for. OKX lists only assets with a non-zero
# balance, so a coin that was moved out is simply missing; ``None`` means the response does not prove
# that (see ``_okx_coins_held``), never "no coin".
_LAST_OKX_COINS_HELD: ContextVar[OkxCoinsHeld | None] = ContextVar(
    "_LAST_OKX_COINS_HELD", default=None
)


def get_and_clear_last_okx_coins_held() -> OkxCoinsHeld | None:
    """Return the coins (upper-case codes) the most recent ``fetch_okx_total_equity_and_upl_usd`` on
    this task proved held, or ``None`` when it proved nothing, then reset to ``None``."""
    held = _LAST_OKX_COINS_HELD.get(None)
    _LAST_OKX_COINS_HELD.set(None)
    return held


# 293 (D1): whether the most recent account read on this task PROVED the account empty. The readers
# below answer ``None`` for "no USDT", "only a coin we do not price", "net negative" and "failed"
# alike, so ``None`` never means empty. This does: every coin the venue listed is exactly 0.
_LAST_ACCOUNT_EMPTY: ContextVar[bool] = ContextVar("_LAST_ACCOUNT_EMPTY", default=False)


def get_and_clear_last_account_empty() -> bool:
    """Return whether the most recent account read on this task proved the account empty, then reset."""
    empty = _LAST_ACCOUNT_EMPTY.get()
    _LAST_ACCOUNT_EMPTY.set(False)
    return empty


class UncountedCoin(NamedTuple):
    """The largest coin a Bybit account holds that our figures leave out."""

    code: str
    mostly: bool  #: such coins together are worth more than everything we count


# 308 (founder 2026-12-30): what the derive's last Bybit wallet read held beside the counted coins.
_LAST_UNCOUNTED_COIN: ContextVar[UncountedCoin | None] = ContextVar("_LAST_UNCOUNTED_COIN", default=None)


def get_and_clear_last_uncounted_coin() -> UncountedCoin | None:
    """Return what the most recent Bybit wallet read on this task held uncounted, then reset."""
    coin = _LAST_UNCOUNTED_COIN.get()
    _LAST_UNCOUNTED_COIN.set(None)
    return coin


def bybit_uncounted_coin(balance: Any) -> UncountedCoin | None:
    """The coins of one Bybit ``fetch_balance`` reply that ``fetch_bybit_anchor_with_btc`` leaves out,
    sized by Bybit's own dollar value per coin (``usdValue``).

    ``None`` when they are worth no more than dust, and when the reply cannot be read (logged): a key
    is never refused on a guess. A coin with a negative value (borrowed) counts on neither side."""
    counted = uncounted = largest = 0.0
    code = ""
    try:
        for row in balance["info"]["result"]["list"][0]["coin"]:
            coin, usd = str(row["coin"]), float(row["usdValue"] or 0.0)
            if not math.isfinite(usd):
                raise ValueError("usdValue is not finite")
            if usd <= 0.0:
                continue
            if coin == "BTC" or is_stable_value(coin) or coin in EUR_PEGGED:
                counted += usd
                continue
            uncounted += usd
            if usd > largest:
                code, largest = coin, usd
    except (IndexError, KeyError, TypeError, ValueError) as exc:
        logger.warning(
            "bybit: coin values unreadable, uncounted coins not judged (exc_class=%s)", type(exc).__name__
        )
        return None
    return UncountedCoin(code, uncounted > counted) if uncounted > USD_FLOORS.dust_nav else None


def _holds_nothing(totals: object) -> bool:
    """Every quantity of a ccxt ``balance['total']`` map reads as exactly 0. One that is unreadable is
    not a proof."""
    if not isinstance(totals, Mapping):
        return False
    try:
        return all(float(qty) == 0.0 for qty in totals.values())
    except (TypeError, ValueError):
        return False


# ---------------------------------------------------------------------------
# Phase 186 DERIVEGAPS (plan 05) — the realized read's sized caps, its deadline,
# and the derive's single reader of the DQ buffer.
# ---------------------------------------------------------------------------
# Module constants (NOT ``Final``) so a test can lower them by monkeypatch and each
# walk reads them at call time. Sized from the SC-1 count (D-06): a normal key reads
# its whole history, and a key still short is refused by name through the SAME
# ``daily_pnl_truncated_*`` flag a cap hit has always set.
OKX_BILLS_PAGE_CAP: int = 100
OKX_ARCHIVE_PAGE_CAP: int = 100
#: Phase 232 VREAD-07: the OKX bills read walks UTC-day-aligned windows of this many days, oldest
#: first, and the two caps above are per (window, instType, endpoint). Sizing: a 7-day window at
#: the unchanged cap holds up to 10,000 bills per instType, 1,428 a day, at least 28 times the
#: heaviest measured day (RESEARCH). A window past the cap still refuses by name.
OKX_BILLS_WINDOW_DAYS: int = 7
#: How far back the OKX walk starts when it has no (or an older) start. Longer than any calendar
#: three months (92 days at most), the archive's documented reach, so a cron tick never spends its
#: deadline on windows that can only be empty.
OKX_BILLS_REACH_DAYS: int = 93
#: ``/account/bills`` documents the last 7 days. A window that ends after the live floor (the UTC
#: day of now minus this many days minus one) reads it, one that starts before it reads the archive.
OKX_LIVE_BILLS_DAYS: int = 7
#: Per 7-day window, at ``BYBIT_CLOSED_PNL_LIMIT`` rows a page. The 186-04 probe measured 44 pages
#: (about 4,400 closes) in the one PROD Bybit key's busiest week, so the first value, 50, left 12%
#: headroom, and one busier week would have refused that key every day for a year (the walk is a
#: rolling 365 days). 200 pages is 20,000 rows a window, about 100 s only in a window that busy
#: (0.5 s a page); ``DAILY_PNL_READ_DEADLINE_S`` still bounds the whole walk (D-06).
BYBIT_PNL_PAGE_CAP: int = 200
#: Phase 231 VREAD-03: the Bybit execution read walks seven-day windows (``startTime`` and
#: ``endTime`` on every request, the venue answers a start-only request with seven days) and each
#: window is paged by cursor. Per window, at ``BYBIT_EXECUTION_PAGE_SIZE`` rows a page.
#: Sizing (ruling OQ7): the 2026-11-23 probe's trade sweep did not finish, so it gave no page-cap
#: input (``trade-cap-input: field-absent``) and the rule's floor applies, 200. The sweep's own
#: maximum, 121 pages in one window of the one measured PROD key, is a LOWER bound (the sweep was
#: incomplete), and 200 is above it without being proven sufficient. A window still live after the
#: cap raises ``BybitTradeWindowIncomplete`` by name; it is never returned short.
BYBIT_EXECUTION_WINDOW_PAGE_CAP: int = 200
#: Bybit V5 ``/v5/execution/list`` documents a maximum page size of 100.
BYBIT_EXECUTION_PAGE_SIZE: int = 100
#: A first sync (no start, RESEARCH F3) walks this many days back (ruling OQ2): 53 windows.
BYBIT_EXECUTION_DEFAULT_LOOKBACK_DAYS: int = 365
#: The ``execType`` values whose UNREADABLE row refuses the read. This set does not decide what is
#: stored: every readable row is stored as a trade except ``Funding``, which the reader leaves out
#: (Phase 308: a Funding row carries the whole position size as its quantity, so stored as a trade it
#: grew the position every settlement and nothing closed). ``Delivery`` closes a position and is
#: stored. An unreadable row of any other type, or of no type, keeps the logged skip.
BYBIT_FILL_EXEC_TYPES: Final[frozenset[str]] = frozenset(
    {"Trade", "BustTrade", "AdlTrade", "BlockTrade"}
)
#: The venue keeps two years of executions and rejects an older start (retCode 10001). A start
#: older than this is refused before any request, never clamped.
BYBIT_EXECUTION_HISTORY_DAYS: int = 730
#: Bybit V5 ``/v5/position/closed-pnl`` documents a maximum page size of 100; the
#: request used to send 200 (D-10: set to the documented maximum).
BYBIT_CLOSED_PNL_LIMIT: int = 100
#: How far back a full Bybit closed-P&L walk starts, from the wall clock. The derive's write floor
#: (``job_worker._bybit_write_floor_day``) reads it, so the two cannot drift.
BYBIT_DAILY_PNL_LOOKBACK_DAYS: int = 365
#: Wall-clock budget for one ``fetch_daily_pnl`` walk, passed ONLY by the per-key derive
#: (``read_deadline_s=``). Past it the OKX and Bybit walks stop and set their OWN flag,
#: ``daily_pnl_deadline_<venue>``, so a key that cannot be read in the budget is refused by name
#: instead of a ``TimeoutError`` the dispatcher retries with no resume (RESEARCH Pitfall 2). It is
#: NOT ``daily_pnl_truncated_*``: a cap hit is deterministic (the same history hits it again), but
#: a deadline hit is venue latency and a retry later may read the key in full, so the derive
#: refuses it as transient and a cap hit as permanent (review WR-06). Every other caller
#: (verify_strategy, the exchange router's fetch-trades, the member reconstruct) never reads the
#: DQ flags, so a deadline there would silently truncate; they pass nothing and walk unbounded, as
#: before this phase.
DAILY_PNL_READ_DEADLINE_S: float = 397.0
#: Indirection so a test can pass the deadline without sleeping.
_monotonic: Callable[[], float] = time.monotonic


def _wall_clock_ms() -> int:
    """Wall-clock epoch milliseconds."""
    return int(time.time() * 1000)


#: Indirection so a test pins "now" for the OKX window walk (no fixture straddles UTC midnight).
_now_ms: Callable[[], int] = _wall_clock_ms


#: ccxt exception class names ``fetch_daily_pnl`` records for a venue rate limit.
DAILY_PNL_RATE_LIMIT_CLASSES: Final[frozenset[str]] = frozenset(
    {"RateLimitExceeded", "DDoSProtection"}
)
_DAILY_PNL_ERROR_CLASS_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
#: Phase 232 VREAD-06: a currency code the OKX non-USD census may name in its one WARNING log line;
#: anything else is logged as ``malformed`` (a venue string never reaches a flag or a log verbatim).
_OKX_CCY_CODE_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z0-9]{1,16}$")


class DailyPnlReadVerdict(NamedTuple):
    """What a drained ``fetch_daily_pnl`` buffer says about the read."""

    #: Sorted names of the flags that mean the window was not read in full. Empty means
    #: the read is trustworthy.
    reasons: tuple[str, ...]
    #: The recorded exception class name, only when it is a plain identifier; never text.
    error_class: str | None
    #: A swallowed venue rate limit (the caller defers rather than refuses).
    rate_limited: bool


def daily_pnl_read_verdict(flags: Mapping[str, Any]) -> DailyPnlReadVerdict:
    """The derive's reader of the realized DQ buffer (Phase 186 D-05).

    Reads ``flags`` exactly as ``routers/cron.py::_fetch_degradation`` (the trade sync)
    does for the reasons and class, and exactly as
    ``services/okx_archive_job.py::_check_live_realized_flags`` does for the rate-limit
    verdict. The two older readers stay as they are; ``tests/test_daily_pnl_read_verdict.py``
    enumerates every flag combination through all three, so the derive's reading cannot
    drift from the trade sync's. The deliberate differences are ``daily_pnl_deadline_*`` (only the
    derive's opt-in ``read_deadline_s`` can set it), which the two older readers never name.

    ``daily_pnl_non_usd_binance`` (Phase 274) is the Binance counterpart of OKX VREAD-06's
    ``daily_pnl_non_usd_okx``. It is named here so the flag the Binance branch stamps is a reason
    the queued sync owns (``services/job_worker.py::_is_sync_owned_daily_pnl_key`` asks this
    function), at the boundary of the plan that stamps it.

    ``daily_pnl_malformed_*`` (a row the walk dropped because it could not be read) is NOT a
    reason, by founder decision D-12 (2026-11-04): a malformed row is stamped as a data-quality
    flag and the key keeps publishing, because refusing would remove a key from the book every day
    for as long as the row stays in the walk. Counted read-only on 2026-11-24 (Phase 223, FLOWK-03):
    0 flags on every measured key and strategy (two Bybit key rows computed before Phase 186 are not
    measured), and the founder ruled "Keep flagging" the same day. All three readers therefore ignore the flag. The derive
    persists it from the buffer it drains: strategy mode on ``strategy_analytics.data_quality_flags``,
    key mode on the key's ``key_inputs`` record.
    """
    reasons: list[str] = []
    if flags.get("daily_pnl_fetch_error"):
        reasons.append("daily_pnl_fetch_error")
    if flags.get("daily_pnl_binance_income_fallback"):
        reasons.append("daily_pnl_binance_income_fallback")
    if flags.get("daily_pnl_non_usd_okx"):
        reasons.append("daily_pnl_non_usd_okx")
    if flags.get("daily_pnl_non_usd_binance"):
        reasons.append("daily_pnl_non_usd_binance")
    reasons.extend(
        key
        for key, value in flags.items()
        if key.startswith(("daily_pnl_truncated_", "daily_pnl_deadline_"))
        and value
    )
    raw_class = flags.get("daily_pnl_fetch_error_class")
    error_class: str | None = (
        raw_class
        if isinstance(raw_class, str) and _DAILY_PNL_ERROR_CLASS_RE.match(raw_class)
        else None
    )
    rate_limited = bool(flags.get("daily_pnl_fetch_error")) and (
        flags.get("daily_pnl_fetch_error_class") in DAILY_PNL_RATE_LIMIT_CLASSES
    )
    return DailyPnlReadVerdict(tuple(sorted(reasons)), error_class, rate_limited)


def _record_dq_flag(key: str, value: Any) -> None:
    """Merge a single data_quality_flag into the per-task buffer.

    Lists are appended (for symbol lists, capped at
    ``_DQ_LIST_MERGE_CAP``); booleans OR-merge; counters sum. Other
    types overwrite. Defensive: never raises so a logging branch can't
    take down a sync.
    """
    try:
        current = dict(_LAST_DQ_FLAGS.get({}))
        if key in current:
            existing = current[key]
            if isinstance(existing, list) and isinstance(value, list):
                # Dedup while preserving order (small lists). Audit
                # red-team MEDIUM conf=8: cap at _DQ_LIST_MERGE_CAP so an
                # exchange-controlled symbol list (e.g. a 1500-symbol
                # cold-start sweep failing per-symbol) cannot blow past
                # the PostgreSQL TOAST inline threshold on the JSONB row.
                merged = list(existing)
                for item in value:
                    if len(merged) >= _DQ_LIST_MERGE_CAP:
                        break
                    if item not in merged:
                        merged.append(item)
                current[key] = merged
            elif isinstance(existing, bool) and isinstance(value, bool):
                current[key] = existing or value
            elif isinstance(existing, (int, float)) and isinstance(
                value, (int, float)
            ) and not isinstance(existing, bool):
                current[key] = existing + value
            else:
                current[key] = value
        else:
            # CI-flake fix 2026-05-20: the merge-into-existing branch above
            # caps lists at _DQ_LIST_MERGE_CAP, but this initial-set branch
            # used to write the value verbatim — so a single
            # _record_dq_flag('binance_partial_symbols', list_of_1500)
            # bypassed the TOAST guard entirely. The red-team regression
            # test (TestRedTeamListMergeCap) was failing in CI because of
            # exactly this hole. Apply the same cap on first insert; dedup
            # too so the invariant "lists in _LAST_DQ_FLAGS are ≤ cap and
            # unique" holds globally, not just on the merge path.
            if isinstance(value, list):
                dedup: list[Any] = []
                for item in value:
                    if len(dedup) >= _DQ_LIST_MERGE_CAP:
                        break
                    if item not in dedup:
                        dedup.append(item)
                current[key] = dedup
            else:
                current[key] = value
        _LAST_DQ_FLAGS.set(current)
    except Exception:  # pragma: no cover - defensive
        logger.exception(
            "_record_dq_flag: failed to record key=%s value=%r", key, value
        )


def _infer_quote_currency(symbol: str) -> str | None:
    """Audit-2026-05-07 H-0670 — heuristically extract the quote currency
    from a normalized symbol. Returns ``None`` if we cannot confidently
    infer (caller skips the mismatch check). Covers the four common
    suffixes used by Binance / OKX / Bybit perp + spot lines: USDT,
    USDC, USD, BUSD. CCXT unified ``BTC/USDT:USDT`` is also handled.

    NEW-C13-08: also handles OKX raw instId format ``BTC-USDT-SWAP``
    (and FUTURES/expiry variants like ``BTC-USDT-231229``) where the
    quote currency is the second dash-segment.

    The reader is intentionally conservative — if the symbol ends in
    anything else (BTC-pair tokens, BUSD before delisting, exotic
    venues), we return ``None`` so we don't false-positive on the
    mismatch flag.
    """
    if not symbol:
        return None
    # CCXT unified pattern: "BTC/USDT:USDT" or "BTC/USDT".
    if ":" in symbol:
        quote = symbol.rsplit(":", 1)[1]
        if quote:
            return quote.upper()
    if "/" in symbol:
        quote = symbol.split("/", 1)[1]
        if quote:
            return quote.upper()
    # OKX raw instId: "BTC-USDT-SWAP", "BTC-USDT-231229", "BTC-USD-SWAP"
    # Second dash-segment is the settle currency.
    if "-" in symbol:
        parts = symbol.split("-")
        if len(parts) >= 2:
            candidate = parts[1].upper()
            for known in ("USDT", "USDC", "BUSD", "USD"):
                if candidate == known:
                    return known
    sym_up = symbol.upper()
    # Order matters: USDT/USDC/BUSD before USD (USDT endswith USD too).
    for candidate in ("USDT", "USDC", "BUSD", "USD"):
        if sym_up.endswith(candidate):
            return candidate
    return None


# Cap on the per-task fee-currency mismatch sample list — keeps the
# JSONB row bounded while still giving operators a representative set.
_FEE_CCY_MISMATCH_SAMPLE_CAP = 16

# NEW-C01-09 (ingest half) — bounds on the per-task unknown-trade-side sample
# list. `symbol` and `side` are exchange-controlled and unbounded, so a COUNT
# cap alone does NOT bound the JSONB row size (a single ~200KB hostile `side`
# would bloat data_quality_flags). Cap both the count AND the per-entry length:
# 16 entries × 96 chars is a few KB — well inside the PostgreSQL TOAST inline
# threshold even against a flood of long/garbage sides.
_UNKNOWN_SIDE_SAMPLE_CAP = 16
_UNKNOWN_SIDE_SAMPLE_MAXLEN = 96


def _check_fee_currency_mismatch(
    *, exchange: str, symbol: str, fee_currency: str | None
) -> None:
    """Audit-2026-05-07 H-0670 — record a transient DQ flag when an
    exchange-reported fee currency differs from the quote currency of
    the trading pair. Examples: BNB-discounted fees on Binance USDT
    pairs, ETH gas-style fees on OKX margin pairs. Pre-fix this was
    silent and ``realized_pnl = ... - total_fees`` mixed currencies as
    if they were all the quote.
    """
    if not fee_currency:
        return
    quote = _infer_quote_currency(symbol)
    if quote is None or fee_currency.upper() == quote:
        return
    _record_dq_flag("fee_currency_mismatch", True)
    existing = _LAST_DQ_FLAGS.get({}).get("fee_currency_mismatch_samples", [])
    if len(existing) >= _FEE_CCY_MISMATCH_SAMPLE_CAP:
        return
    sample = f"{exchange}:{symbol}:{fee_currency}"
    if sample not in existing:
        _record_dq_flag("fee_currency_mismatch_samples", [sample])


# NEW-C13-01: OKX raw fills report `fillSz` in CONTRACTS, not base units.
# Storing raw fillSz as `quantity` causes 100×–10000× position/PnL inflation
# in FIFO matching and volume/notional aggregations.
#
# Lookup keyed by the "BASE-QUOTE" prefix of the instId
# (e.g. "BTC-USDT", "ETH-USDT") so it works for both SWAP
# ("BTC-USDT-SWAP") and FUTURES ("BTC-USDT-231229").
# Values are contractSize in base units (matches OKX instruments API `ctVal`).
# When a symbol is absent, fall back to markets[sym]['contractSize'] if loaded,
# then to contractSize=1 (i.e. treat fillSz as base units) and emit a DQ flag.
#
# Table mirrors equity_reconstruction.OKX_PERP_CONTRACT_SIZE (avoid import
# to prevent circular dependency: exchange → job_worker → equity_reconstruction
# → job_worker).
_OKX_INGEST_CONTRACT_SIZE: dict[str, float] = {
    "BTC-USDT": 0.01,
    "ETH-USDT": 0.1,
    "SOL-USDT": 1.0,
    "BNB-USDT": 0.01,
    "XRP-USDT": 100.0,
    "ADA-USDT": 100.0,
    "DOGE-USDT": 1000.0,
    "LINK-USDT": 1.0,
    "DOT-USDT": 1.0,
    "MATIC-USDT": 10.0,
    "AVAX-USDT": 1.0,
    "LTC-USDT": 1.0,
    "ATOM-USDT": 1.0,
    "SUI-USDT": 1.0,
}


def _okx_contract_size_for_inst_id(
    raw_inst_id: str,
    exchange: Any | None = None,
) -> float:
    """Return OKX contractSize for an instId like ``BTC-USDT-SWAP``.

    Priority:
    1. ``_OKX_INGEST_CONTRACT_SIZE`` keyed by ``BASE-QUOTE`` prefix.
    2. ``exchange.markets[ccxt_sym]['contractSize']`` if markets are loaded.
    3. Falls back to 1.0 and stamps ``okx_unknown_ctval`` DQ flag so
       operators know the normalization was skipped (phantom position risk).

    Applicable only for linear contracts (SWAP/FUTURES with USD-settled quote).
    Inverse contracts should be guarded by the caller before calling this.
    """
    parts = raw_inst_id.split("-")
    if len(parts) >= 2:
        prefix = f"{parts[0]}-{parts[1]}"
        ct = _OKX_INGEST_CONTRACT_SIZE.get(prefix)
        if ct is not None:
            return ct

    # Fallback: check markets if loaded
    if exchange is not None and hasattr(exchange, "markets") and exchange.markets:
        # Reconstruct ccxt symbol: "BTC-USDT-SWAP" -> "BTC/USDT:USDT"
        if len(parts) >= 2:
            quote = parts[1].upper()
            ccxt_sym = f"{parts[0].upper()}/{quote}:{quote}"
            mkt = exchange.markets.get(ccxt_sym) or {}
            ct_mkt = mkt.get("contractSize")
            if ct_mkt and float(ct_mkt) > 0:
                return float(ct_mkt)

    _record_dq_flag("okx_unknown_ctval", True)
    logger.warning(
        "_okx_contract_size_for_inst_id: unknown instId %r — "
        "defaulting contractSize=1 (fillSz treated as base units). "
        "Add this symbol to _OKX_INGEST_CONTRACT_SIZE (NEW-C13-01).",
        raw_inst_id,
    )
    return 1.0


# NEW-C13-02: instTypes to fan out for OKX raw-fill fetches.
# Pre-fix only SWAP was fetched; SPOT/FUTURES/MARGIN activity was silently dropped.
# The list mirrors OKX_INSTRUMENT_TYPES in equity_reconstruction.py but excludes
# OPTION (options fills have a different schema and are not part of trade analytics).
_OKX_FILL_INST_TYPES: tuple[str, ...] = ("SWAP", "FUTURES", "SPOT", "MARGIN")


# NEW-C13-01 (Bybit half): the analogue of OKX's ctVal normalization.
#
# Bybit V5 reports `execQty` in **base asset** for `category="linear"`
# (e.g. `execQty=0.1` on BTCUSDT-PERP means 0.1 BTC). No ctVal-style
# rescale is required — the value is already in base units.
#
# `category="inverse"` is a DIFFERENT story: `execQty` there is in
# **USD (contracts)** and would require a contractSize rescale to base
# units before persisting. We currently fetch only `category="linear"`
# (see _fetch_raw_trades_bybit + the cap-status / mark-price helpers),
# so the inverse path is dead code today. This constant is the single
# source of truth that codifies the invariant — a future contributor
# adding inverse must update the allowed set deliberately and add the
# contractSize rescale at the same time. Without the allowlist the
# Bybit branch would silently start emitting USD-denominated quantities
# as if they were base units (the OKX class of bug NEW-C13-01 closed).
_BYBIT_FILL_CATEGORIES: frozenset[str] = frozenset({"linear"})


def _finite_float(value: Any, *, label: str) -> float | None:
    """Audit-2026-05-07 H-0661 (partial) — exchange-ingestion variant of
    ``_safe_float``: reject bool (which Python's ``float()`` would
    silently coerce to 1.0/0.0) and log at WARNING (not DEBUG) so
    operators see schema drift on the ingestion path. Otherwise
    delegates to ``_safe_float`` for the NaN/inf/non-numeric rejection.
    """
    if isinstance(value, bool):
        logger.warning("_finite_float: bool rejected for %s=%r", label, value)
        return None
    out = _safe_float(value)
    if out is None and value is not None:
        # ``_safe_float`` already DEBUG-logged the rejection cause; mirror
        # at WARNING so the ingestion path's bad-fill signal is visible
        # without flipping LOG_LEVEL=DEBUG.
        logger.warning(
            "_finite_float: rejected %s=%r (NaN/inf or non-numeric)",
            label, value,
        )
    return out


def _finite_positive_float(value: Any, *, label: str) -> float | None:
    """NEW-C13-11: like _finite_float but also rejects zero and negative values.

    Used for price and quantity fields where negative values indicate an
    adversarial or corrupt fill that must not be persisted (a negative price
    feeds into total_entry_cost = price*qty as a negative entry cost,
    corrupting realized PnL; a negative quantity could flip aggregations).

    Fee fields must NOT use this — maker rebates are legitimately negative.
    """
    out = _finite_float(value, label=label)
    if out is None:
        return None
    if out <= 0:
        logger.warning(
            "_finite_positive_float: rejected %s=%r (≤0 — must be positive)",
            label, value,
        )
        return None
    return out


# H-0669 hardening (security review) — bound monetary-string parsing so a
# malformed/malicious exchange field cannot (a) build a multi-megabyte Decimal
# from an unbounded digit string, or (b) admit a huge-but-finite magnitude
# (e.g. "1E1000000000") that the pre-fix float path rejected as inf but which
# now passes ``is_finite()`` and later raises an UNCAUGHT ``decimal.Overflow``
# in the exact ``cost = price * quantity`` multiply — aborting the whole sync
# (a poison-pill, since the bad fill re-triggers every retry). A real price /
# quantity / fee numeric string is short and well within a sane magnitude;
# bounding here drops the single bad fill (matching the pre-fix graceful drop)
# instead of failing the job.
_MONETARY_STR_MAXLEN = 48
# Bound is on |adjusted exponent|, so it is TWO-SIDED: it rejects both
# astronomically large (~>1e30, the overflow poison-pill) and astronomically
# tiny (~<1e-30) magnitudes. 1e30 is generous for any real price/qty/fee (the
# largest realistic shapes — 1e12 meme-coin quantities, 1e-8 satoshi fees —
# pass with wide margin), and keeping the operands <= ~1e30 keeps cost (whose
# adjusted exponent is the sum of the operands') far below the default Decimal
# context Emax (999999) so the multiply can never overflow. The small side is
# pure defense-in-depth — a sub-1e-30 value never occurs and cannot overflow.
_MONETARY_MAX_ADJUSTED = 30


def _finite_decimal(value: Any, *, label: str) -> Decimal | None:
    """Audit-2026-05-07 H-0669 — exact-precision variant of ``_finite_float``
    for the monetary fill fields persisted into ``trades``' DECIMAL columns.

    OKX/Bybit report price/quantity/fee as decimal STRINGS. Parsing them
    straight to ``Decimal(str(value))`` avoids the IEEE-754 binary rounding
    ``float()`` bakes in BEFORE the value reaches the base-10 DECIMAL column
    (``float('0.1') * 3 == 0.30000000000000004``; ``Decimal('0.1') *
    Decimal('3') == Decimal('0.3')`` exactly). The persist seam serializes
    these back to numeric STRINGS (json.dumps cannot encode a raw Decimal),
    and the read side already re-parses ``trades`` NUMERIC columns via
    ``Decimal(str(value))`` (position_reconstruction), so the string carrier
    is lossless end-to-end.

    Mirrors ``_finite_float``'s guards: reject bool (an int subclass ``str``
    would render as ``"True"``) and reject NaN / ±Inf / non-numeric. For a
    string input ``Decimal(str(s))`` keeps every digit the exchange sent; for
    a float input (CCXT already parsed it upstream) ``Decimal(str(f))`` keeps
    the float's shortest-repr value — it prevents FURTHER loss but cannot
    recover precision ccxt already dropped.

    Hardened against unbounded length and pathological magnitude (see the
    ``_MONETARY_*`` constants above) so the new Decimal path keeps the float
    path's graceful-drop behavior at the untrusted-exchange-string boundary.
    """
    if isinstance(value, bool):
        logger.warning("_finite_decimal: bool rejected for %s=%r", label, value)
        return None
    if value is None:
        return None
    text = str(value)
    if len(text) > _MONETARY_STR_MAXLEN:
        logger.warning(
            "_finite_decimal: rejected %s (string length %d exceeds cap %d)",
            label, len(text), _MONETARY_STR_MAXLEN,
        )
        return None
    try:
        out = Decimal(text)
    except (InvalidOperation, ValueError, TypeError):
        logger.warning(
            "_finite_decimal: rejected %s=%r (non-numeric)", label, value,
        )
        return None
    if not out.is_finite():
        logger.warning(
            "_finite_decimal: rejected %s=%r (NaN/inf)", label, value,
        )
        return None
    if out != 0 and abs(out.adjusted()) > _MONETARY_MAX_ADJUSTED:
        # Huge-but-finite magnitude the pre-fix float path rejected as inf;
        # admitting it would overflow the exact cost multiply and abort the job.
        logger.warning(
            "_finite_decimal: rejected %s=%r (magnitude outside sane monetary "
            "range, |adjusted exponent| %d > %d)",
            label, value, abs(out.adjusted()), _MONETARY_MAX_ADJUSTED,
        )
        return None
    return out


def _finite_positive_decimal(value: Any, *, label: str) -> Decimal | None:
    """Decimal counterpart of ``_finite_positive_float`` (NEW-C13-11): like
    ``_finite_decimal`` but also rejects zero/negative, for price and quantity
    fields where a non-positive value indicates a corrupt/adversarial fill.

    Fee fields must NOT use this — maker rebates are legitimately negative.
    """
    out = _finite_decimal(value, label=label)
    if out is None:
        return None
    if out <= 0:
        logger.warning(
            "_finite_positive_decimal: rejected %s=%r (≤0 — must be positive)",
            label, value,
        )
        return None
    return out


# Audit-2026-05-07 G12.B.5 — overlap window for late-arriving exchange fills.
# Hardcoded to 1 hour (3_600_000 ms) because:
#   * CCXT timestamps are normalized to UTC, but exchange-side propagation lag
#     for fills (especially Binance futures) is documented up to ~30s; OKX has
#     observed multi-minute lag during high-volume windows.
#   * DST transitions don't affect UTC, but exchange timezone reporting can
#     drift around boundaries — the buffer absorbs that without changing the
#     dedup contract (partial unique index on exchange_fill_id is the source
#     of truth; see migration 039).
# Codified here so future changes are intentional, not buried as a magic
# number. Tests in test_exchange.py pin the contract.
OVERLAP_WINDOW_MS = 3_600_000

#: Phase 250 BINANCEFILLS (2026-11-25): the Binance fills read walks one window per request,
#: each carrying an explicit end, because the venue rules are per window and ccxt's own
#: implicit end is linear-only. Venue rules (RESEARCH Q1; the two futures Account Trade List
#: pages were read through a summarising fetch, the spot ``myTrades`` section verbatim from
#: binance-spot-api-docs rest-api.md): "If startTime and endTime are both not sent, then the
#: last 7 days' data will be returned." / "The time between startTime and endTime cannot be
#: longer than 7 days." (USD-M and COIN-M) / "The time between startTime and endTime can't be
#: longer than 24 hours." (spot) / "Only support querying trade in the past 3 months" /
#: limit default 500, maximum 1000.
#: Read at call time, so tests lower them by monkeypatch (like OKX_BILLS_PAGE_CAP).
BINANCE_FILLS_WINDOW_DAYS: int = 7
BINANCE_SPOT_FILLS_WINDOW_HOURS: int = 24
#: 85 days = 4 days under the shortest three calendar months (89 days: February, March and
#: April of a common year, 28 + 31 + 30).
#: The venue's exact reach rule is UNMEASURED, so the margin is an assumption (RESEARCH A1):
#: too long and an out-of-reach start errors loudly and holds the cursor; too short and a
#: 86 to 89 day old cursor is clamped (and flagged, never held) needlessly.
BINANCE_FILLS_REACH_DAYS: int = 85
#: Phase 255 NULLANCHOR: the first-sync reach anchor of the per-strategy re-read bound for an OKX
#: fills read. 93 days is longer than any three calendar months (92 days at most), the documented
#: reach of OKX `fills-history` ("last 3 months"), so the provisional bound row is never later than
#: the walk's real start. It equals `OKX_BILLS_REACH_DAYS` by value but is a different endpoint's
#: reach, hence its own constant. Bybit's anchor is `BYBIT_EXECUTION_DEFAULT_LOOKBACK_DAYS` (the
#: first-sync lookback), never the 730-day history cap.
OKX_FILLS_REACH_DAYS: int = 93
#: Phase 255 WR-02 (round 2, R2-WR-01): the oldest `begin` the OKX fills read sends. OKX documents
#: `fills-history` as "the last 3 months" (https://www.okx.com/docs-v5/en/#order-book-trading-trade-get-transaction-details-last-3-months,
#: read 2026-11-27) and says nothing about a `begin` older than that, so none is sent. The floor is
#: now minus three CALENDAR months (day clamped to the shorter month) plus one day, so it sits inside
#: the documented reach on every date and loses at most about one day of what the venue still
#: serves; a flat 89 days lost up to three. The `OKX_FILLS_REACH_DAYS` anchor stays longer so the
#: provisional bound is never later than the walk's real start; this is the clamp on what is SENT.
#: Phase 272 TODO-03 measured it once (2026-12-10, `edge_unproven` on every informative key): OKX
#: served a `begin` at now minus 94 days, including fills 90 to 92 whole days old that this floor
#: (90 days on the run date) skips, and no older stored fill went unserved, so one run could not
#: place the real edge on either rule. The founder kept this rule ("Keep 90 days (Recommended)");
#: tests/test_nullanchor_bound.py `test_the_floor_is_pinned_to_the_probed_edge` pins it at the run date.
def _okx_fills_begin_floor_ms(now_ms: int) -> int:
    base = datetime.fromtimestamp(now_ms // 1000, tz=timezone.utc)
    year, month = (base.year, base.month - 3) if base.month > 3 else (base.year - 1, base.month + 9)
    day = min(base.day, calendar.monthrange(year, month)[1])
    shifted = base.replace(year=year, month=month, day=day)
    return int(shifted.timestamp()) * 1000 + now_ms % 1000 + 86_400_000


#: Phase 272 TODO-03: the first instant the OKX BILLS archive is documented to serve in full ("the
#: last 3 months"). At this commit it equals `_okx_fills_begin_floor_ms` by arithmetic, but it is a
#: SEPARATE rule and does not follow it: the probe of plan 06 measures `fills-history` only, and the
#: five readers of `job_worker._okx_archive_floor_day` (the OKX write floor, the coin floor, the
#: covered-from check, `okx_zero_lead` and the archive job's seam) must not move when it does. Its
#: own copy of the arithmetic is deliberate (a shared helper would move both floors with one edit);
#: tests/test_okx_archive_floor_readers.py pins it at hand-typed dates.
def _okx_archive_floor_ms(now_ms: int) -> int:
    base = datetime.fromtimestamp(now_ms // 1000, tz=timezone.utc)
    year, month = (base.year, base.month - 3) if base.month > 3 else (base.year - 1, base.month + 9)
    day = min(base.day, calendar.monthrange(year, month)[1])
    shifted = base.replace(year=year, month=month, day=day)
    return int(shifted.timestamp()) * 1000 + now_ms % 1000 + 86_400_000


#: Pages per WINDOW (it was a local inside the per-symbol read, per symbol). 20 x 1000 =
#: 20K fills per window. Raising it is NOT a way to close the page-cap survivor (Phase 232
#: precedent): a capped window stops that symbol's walk and carries a read-through bound.
BINANCE_PAGE_CAP: int = 20
BINANCE_FILLS_PAGE_LIMIT: int = 1000
#: Phase 250 BINANCEFILLS (RESEARCH Q4, assumption A5): the default read budget, in seconds, of
#: ``fetch_raw_trades`` and ``_fetch_raw_trades_binance`` (keyword ``read_deadline_s``). The
#: nightly reconcile, which passes nothing, reads with it: 240 s leaves its 300 s handler timeout
#: room for the DB scan and the diff, and is about 1,050 requests at the measured 229 ms per
#: weight-5 request (measured against the throttler without network latency). Never None: the
#: Binance fills read always has a deadline, unlike ``fetch_daily_pnl`` whose None means none.
BINANCE_FILLS_READ_DEADLINE_S: float = 240.0
#: Phase 250 BINANCEFILLS, founder ruling 2026-11-25 (UTC): "give the sync about 14 of its 15
#: minutes for reading". Only ``run_sync_trades_job`` passes it (``read_deadline_s=``); 840 / 240 =
#: 3.5, the ruling's "3.5x rarer" stall. WHERE THE CLOCK STARTS: inside ``_fetch_raw_trades_binance``
#: once markets are loaded, and it covers the requests of the read only, while the 900 s
#: ``TIMEOUT_PER_KIND["sync_trades"]`` wraps the whole handler. The other 60 s must hold the work
#: before the clock (handler setup, the daily read, the high-water reads, symbol discovery,
#: ``load_markets()``), the requests already past the check when the deadline passes (at most the
#: five semaphore slots, each bounded by ccxt's 10 s default request timeout, which
#: ``create_exchange`` does not override), and the work after the read (one amendment probe and one
#: upsert per 100 fills, then the daily persist, the DQ stamp, the cursor RPC and the follow-on
#: enqueue). The persist term grows with the fills read and no deadline bounds it, and the DB
#: round-trip time from the worker is UNMEASURED, so 60 s holds a sparse read and not a fill-heavy
#: read that also runs to its deadline (the SYNC HANDLER TAIL known limit): ``wait_for`` then
#: cancels the handler before the cursor RPC, the upserted fills are kept, the job fails loudly as
#: a timeout and the next run starts from the same cursor. That next run re-reads the same span to
#: the same frontier, persists the same fills and times out again, so the stall repeats on every
#: run (loud, and permanent until the account's fills thin out), not one failed run; there is no
#: fill-count stop (round-1 review WR-03).
BINANCE_SYNC_FILLS_READ_DEADLINE_S: float = 840.0
#: Phase 257 SEEDHOLD (CONTEXT [Timing]): the Bybit sync read's own budget, in seconds. Only
#: ``run_sync_trades_job`` passes it (``read_deadline_s=``), minus the time the handler has already
#: spent (floored at 1 s). WHY BYBIT HAS ITS OWN: since Phase 257 a deadline stop persists the
#: completed windows' fills before the epilogue, so the handler needs room for that persist, which
#: Binance's founder-ruled 840 s does not leave. DERIVATION: the worst case is no time elapsed
#: before the read, which needs ``(1 + 2r / 0.5) x C + 10 + 15 <= 900``. Here 900 is
#: ``TIMEOUT_PER_KIND["sync_trades"]``, 10 s is the in-flight ccxt request, 15 s is the flag,
#: bound, cursor and enqueue tail, the persist is 2 round trips of ``r`` seconds per 100 fills (one
#: amendment probe, one upsert), and a full page of 100 fills takes 0.5 s (255-REVIEW-R2 R2-WR-02
#: (b), 44 pages measured at about 0.5 s a page). At C = 420 the margin is 119 s at r = 0.2 s and
#: 287 s at r = 0.1 s; the break-even r is about 0.27 s. ``r``, the worker's PostgREST round trip,
#: is UNMEASURED and assumed 0.05 to 0.2 s. Above the break-even the handler cancel can land
#: mid-persist: the provisional bound still names the seed, the upserts are idempotent and no span
#: is lost, so it is the SYNC HANDLER TAIL stall (visible, narrowed for Bybit), not a
#: data-integrity outcome. Lower than the 485 s the phase research first proposed, because
#: read-through keeps progress across runs: a lower budget costs only more runs to catch up, never
#: data. The handler cap is never raised for this.
BYBIT_SYNC_FILLS_READ_DEADLINE_S: float = 420.0


class _BinanceSymbolRead(NamedTuple):
    """What one symbol's window walk hands back to the parent coroutine.

    Every per-symbol fact travels here and is recorded by the PARENT: ``asyncio.gather`` runs
    each per-symbol read in a Task holding a COPY of the context, so a ``_record_dq_flag``
    inside it is lost (measured 2026-11-25). ``stop`` is None for a complete walk, else why
    the walk ended early; ``read_through_ms`` is then the instant the symbol is complete
    through (never later than a row the walk read).
    """

    symbol: str
    trades: list[dict[str, Any]]
    stop: Literal["cap", "untimed", "deadline"] | None
    read_through_ms: int | None
    advanced_plus1: bool


def _binance_market_is_spot(market: Any) -> bool:
    """True when a ccxt market dict says ``spot`` is True (anything else is non-spot)."""
    return isinstance(market, dict) and market.get("spot") is True


def _binance_resolves_to_spot(exchange: ccxt.Exchange, ccxt_symbol: str) -> bool:
    """True when ccxt will send ``ccxt_symbol`` to the spot endpoint.

    The market is the one ``fetch_my_trades`` resolves with ``exchange.market()``: by unified
    symbol, else by venue id with spot first. ``markets.get()`` alone misses a name given as a
    venue id, which ccxt routes to spot (24 hour rule) while that lookup chose the 7-day window.
    ``market()`` raises ``ccxt.BadSymbol`` for a name absent from the loaded markets, exactly as
    ``fetch_my_trades`` would. An unloaded or empty ``markets`` (the test doubles) is not spot.
    """
    markets = getattr(exchange, "markets", None)
    if isinstance(markets, dict) and markets:
        return _binance_market_is_spot(exchange.market(ccxt_symbol))
    return False


def _binance_fills_window_ms(exchange: ccxt.Exchange, ccxt_symbol: str) -> int:
    """The venue window for ``ccxt_symbol``: 24 hours when the resolved market is spot, else
    7 days (linear, inverse, and an unloaded market)."""
    if _binance_resolves_to_spot(exchange, ccxt_symbol):
        return BINANCE_SPOT_FILLS_WINDOW_HOURS * 3_600_000
    return BINANCE_FILLS_WINDOW_DAYS * 86_400_000


class ColdStartSymbolDiscoveryError(Exception):
    """Raised when Binance cold-start symbol discovery (fetch_positions
    fallback) fails or yields no symbols. Lets the caller mark the
    sync_trades job for retry instead of cementing a false-success state
    (allocator's Trade Volume tab stays empty even with 90 days of
    trades on the account) — see G12.B.1.
    """


class BybitTradeWindowIncomplete(RuntimeError):
    """The Bybit execution read could not return every execution of its window, so it returns none.

    ``reason`` is closed: ``page_cap`` (a window still live after
    ``BYBIT_EXECUTION_WINDOW_PAGE_CAP`` pages), ``cursor_stuck`` (a page with rows answered the
    cursor it was sent), ``start_too_old`` (a start past the venue's two-year history) or
    ``malformed_reply`` (a page with no ``result`` object or no ``list`` array, which reads as an
    empty window and would end the walk as complete) or ``unreadable_fill`` (a
    row whose ``execType`` is in ``BYBIT_FILL_EXEC_TYPES`` and whose time, price or quantity cannot
    be read, which would be a fill missing from a read returned as complete) or ``deadline``
    (Phase 255 WR-01: the caller's ``read_deadline_s`` passed before a request, so the read stops
    short of the handler's own timeout, which would cancel the run before its epilogue).

    The text is static per reason, with no digit and no venue text: ``run_sync_trades_job`` stores
    ``str(e)[:200]``. It is not a ``PaginationCeilingExceeded``, so no existing handler for that
    class catches it by accident.

    On a ``deadline`` refusal from ``_fetch_raw_trades_bybit``, ``completed_fills`` holds the fills
    of the windows whose page loop ended naturally and ``read_through_ms`` the end of the last such
    window (None when none completed). Every other reason and every other raiser leaves them empty,
    and a caller that does not read them gets the same all-or-nothing refusal as before (Phase 257
    SEEDHOLD, ``[255-BYBIT-DEADLINE-NO-PROGRESS]``).
    """

    _TEXTS: Final[dict[str, str]] = {
        "page_cap": "Bybit trade read incomplete: a window holds more executions than the page cap allows",
        "cursor_stuck": "Bybit trade read incomplete: the venue's page cursor did not advance",
        "start_too_old": "Bybit trade read refused: the start is older than the venue's execution history",
        "malformed_reply": "Bybit trade read refused: a page answer has no result list",
        "unreadable_fill": "Bybit trade read refused: an execution has no readable time, price or quantity",
        "deadline": "Bybit trade read refused: the read budget passed before the walk finished",
    }

    def __init__(
        self,
        reason: Literal[
            "page_cap",
            "cursor_stuck",
            "start_too_old",
            "malformed_reply",
            "unreadable_fill",
            "deadline",
        ],
    ) -> None:
        self.reason = reason
        self.completed_fills: list[dict[str, Any]] = []
        self.read_through_ms: int | None = None
        super().__init__(self._TEXTS[reason])


class OkxBillsWindowIncomplete(RuntimeError):
    """The OKX bills walk caught the venue not honouring the window it asked for, so it returns none.

    ``reason`` is closed: ``out_of_window`` (a row whose ``ts`` lies outside the requested
    ``begin``/``end``, so the venue ignored a bound) or ``order_drift`` (numeric ``billId`` values
    not strictly descending, or a page that does not continue below the cursor it was sent, so a
    short page would end a window early and the tail would be missing).

    The text is static per reason, with no digit and no venue text: only the class name reaches
    ``daily_pnl_fetch_error_class``.
    """

    _TEXTS: Final[dict[str, str]] = {
        "out_of_window": "OKX bills read refused: the venue served a bill outside the requested window",
        "order_drift": "OKX bills read refused: the venue's pages are not in newest-first order",
    }

    def __init__(self, reason: Literal["out_of_window", "order_drift"]) -> None:
        self.reason = reason
        super().__init__(self._TEXTS[reason])


class _BybitWindowPageCap(Exception):
    """The walker's ceiling error for the Bybit execution read. Its message carries the cap and the
    window bounds, so the reader catches it and raises ``BybitTradeWindowIncomplete`` instead."""


class BinancePerSymbolFetchError(Exception):
    """Raised when the Binance per-symbol fan-out fetch fails for ALL
    symbols. Preserves partial-success when only some symbols failed
    (existing test contract), but a 100% failure rate is the same false-
    success shape that ColdStartSymbolDiscoveryError eliminates — every
    fill is dropped silently and the sync looks empty. Carries
    ``failed_symbols`` and the first underlying error for triage.
    """

    def __init__(self, failed_symbols: list[str], first_error: BaseException) -> None:
        self.failed_symbols = failed_symbols
        self.first_error = first_error
        super().__init__(
            f"Binance per-symbol fetch failed for ALL {len(failed_symbols)} "
            f"symbols (e.g. {failed_symbols[0] if failed_symbols else '<none>'}); "
            f"first error: {first_error!r}"
        )


class BinanceFillsOutOfWindow(RuntimeError):
    """The Binance fills read caught the venue serving a fill outside the window it asked for.

    A venue that ignored ``endTime`` could otherwise place a window's rows (and the fills
    cursor) past what was asked for, so the symbol fails and is named in the holding
    ``binance_partial_symbols``; its rows are never returned. The text is static, with no
    digit and no venue text.
    """

    def __init__(self) -> None:
        super().__init__("Binance fills read refused: the venue served a fill outside the requested window")


class FillRow(TypedDict):
    """Shared shape for a normalized fill row written into ``trades``.
    All three branches (OKX, Bybit, CCXT ``_normalize_fill``) build this
    via ``_make_fill_dict``.

    ``position_direction`` (long/short discriminator) is co-located
    inside ``raw_data['position_direction']`` until a ``trades`` column
    migration promotes it — adding it as a top-level key here would
    break the upsert against today's schema.
    """
    exchange: str
    symbol: str
    side: str
    # H-0669 — monetary fields are persisted as exact numeric STRINGS (the
    # serializable carrier for a Decimal: json.dumps cannot encode a raw
    # Decimal, and a float would re-introduce the IEEE-754 drift these columns
    # are DECIMAL precisely to avoid). PostgreSQL casts the JSON string
    # losslessly into the DECIMAL column; the read side already re-parses via
    # Decimal(str(value)).
    price: str
    quantity: str
    fee: str
    fee_currency: str
    timestamp: str
    order_type: str
    exchange_order_id: str
    exchange_fill_id: str
    is_fill: bool
    is_maker: bool
    cost: str
    raw_data: dict[str, Any] | None


# Audit-2026-05-07 G12.B.4 — whitelist for OKX's posSide field. Anything
# outside this set is logged + coerced to None so a malformed exchange
# response can't smuggle an invalid value into the typed column.
_OKX_VALID_POS_SIDES: frozenset[str] = frozenset({"long", "short", "net"})


# Audit-2026-05-07 M-0665 — gate full raw_data storage behind an env flag
# so production storage stays lean (each fill's raw CCXT response is
# 500-2000 bytes; at 50K fills that's ~50-100MB on the trades table).
# A whitelisted subset (the fields position_reconstruction actually
# reads) is always preserved so the downstream contract is unchanged.
# Set EXCHANGE_STORE_RAW_DATA=1 in env to opt back in to full storage
# for forensic / debug strategies. Migration to TOAST EXTERNAL storage
# and ``.select(...)`` column-projection in analytics_runner /
# position_reconstruction are out-of-scope here (cross-file).
_STORE_FULL_RAW_DATA = os.environ.get("EXCHANGE_STORE_RAW_DATA", "0") == "1"
# Whitelist of fields downstream consumers actually read from raw_data.
# position_reconstruction reads ``position_direction`` (set by
# ``_make_fill_dict`` itself) and OKX ``posSide``; the others are kept
# because they appear in existing analytics queries and tests. Keep the
# list small to bound JSONB size.
_RAW_DATA_KEEP_KEYS: frozenset[str] = frozenset({
    "posSide",            # OKX hedge-mode direction
    "position_direction",  # canonical long/short (written by factory)
    "instType",           # OKX instrument type (SPOT/SWAP/FUTURES)
    "category",           # Bybit instrument category
    "execType",           # OKX taker/maker discriminator (already mapped to is_maker but kept for audit)
    "feeCcy",             # OKX fee-currency raw (mirrors fee_currency col)
    "feeCurrency",        # Bybit fee-currency raw
    "_ingest_ctval",      # NEW-C13-01: OKX contract size used to normalize fillSz → base units; kept for position audit
})


def _trim_raw_data(raw_data: dict[str, Any] | None) -> dict[str, Any] | None:
    """Audit-2026-05-07 M-0665 — when ``EXCHANGE_STORE_RAW_DATA`` is off,
    keep only the whitelisted keys from the exchange response. Returns
    ``None`` if the trimmed dict would be empty so the JSONB column
    stays NULL (lowest storage / fastest scan).
    """
    if raw_data is None:
        return None
    if _STORE_FULL_RAW_DATA:
        return raw_data
    trimmed = {
        k: v for k, v in raw_data.items() if k in _RAW_DATA_KEEP_KEYS
    }
    return trimmed if trimmed else None


def normalize_symbol(exchange_id: str, raw: str) -> str:
    """Single source of truth for the stored ``trades.symbol`` /
    ``funding_fees.symbol`` canonical form, per exchange.

    Audit-2026-05-07 H-0668 / M-0923 / M-0924 — the OKX/Bybit/CCXT trades
    branches and the OKX funding fetcher each previously hand-rolled this
    normalization inline (OKX ``instId.replace('-','')``, the CCXT
    ``_normalize_fill`` slash/quote-suffix strip, the Bybit V5 passthrough,
    and an identical OKX copy in ``funding_fetch.py``). Funding attribution
    joins ``funding_fees.symbol`` to ``positions.symbol`` by exact string
    equality, so the two OKX copies MUST stay byte-identical or OKX funding
    silently zero-matches. Routing the trades + funding producers through this
    one helper removes that hand-sync trap (the helper the funding_fetch.py
    note asked for).

    SCOPE BOUNDARY — this helper owns the *exchange-native* normalization on
    the trades/funding axis, where the input is each venue's raw form (OKX
    instId, Bybit V5 symbol, CCXT-unified for ``_normalize_fill``). It is NOT
    the right helper for the *CCXT-unified position* axis — the live-position
    strip in ``positions.py::_normalize_ccxt_position`` and the Binance
    per-symbol reverse-map below both receive the CCXT-UNIFIED symbol for
    EVERY venue (OKX positions arrive as ``"BTC/USDT:USDT"``, NOT the raw
    instId). Those sites must keep the unconditional CCXT strip: routing them
    through ``normalize_symbol("okx", ...)`` would wrongly dash-strip a
    slash-form string. They are a deliberately separate, exchange-agnostic
    normalization, not a copy this refactor failed to migrate.

    Output strings are PRESERVED per exchange — this is a single-source
    refactor, NOT a re-canonicalization. Changing the stored form would
    force a multi-table backfill of historical ``trades`` / ``funding_fees``
    / ``position_snapshots`` rows for zero functional gain: every consumer
    keys by the ``(symbol, exchange)`` tuple and a strategy is bound to a
    single exchange, so OKX's ``BTCUSDTSWAP`` form is internally
    self-consistent and never collides with another venue's ``BTCUSDT``.

      - ``okx``   : raw OKX instId   ``"BTC-USDT-SWAP"`` → ``"BTCUSDTSWAP"``
      - ``bybit`` : raw Bybit V5 sym ``"BTCUSDT"``       → ``"BTCUSDT"`` (passthrough)
      - else (CCXT-unified, e.g. ``binance``): ``"BTC/USDT:USDT"`` → ``"BTCUSDT"``

    The ``else`` branch reproduces the prior unconditional ``_normalize_fill``
    behavior for every CCXT-unified venue (``_normalize_fill`` is the
    CCXT-only path; OKX and Bybit use their own dedicated branches).
    """
    exch = exchange_id.lower()
    if exch == "okx":
        return raw.replace("-", "")
    if exch == "bybit":
        return raw
    return raw.replace("/", "").replace(":USDT", "").replace(":USD", "")


def _make_fill_dict(
    *,
    exchange: str,
    symbol: str,
    side: str,
    price: Decimal | float,
    quantity: Decimal | float,
    fee: Decimal | float,
    fee_currency: str,
    timestamp: str,
    exchange_order_id: str,
    exchange_fill_id: str,
    is_maker: bool,
    raw_data: dict[str, Any] | None,
    position_direction: Literal["long", "short"] | None = None,
    order_type: str = "fill",
) -> FillRow:
    """Audit-2026-05-07 G12.B.4 — single factory for the 16-key fill dict
    persisted to ``trades``. OKX/Bybit/CCXT branches all delegate here.

    Keeping construction in one place eliminates the drift risk flagged
    by G12.B.4/G12.B.7 (three near-identical builders). ``cost`` is
    computed from ``price * quantity`` so callers cannot accidentally
    pass an inconsistent value.

    H-0669 — this is the single serialization chokepoint for monetary
    precision: ``price`` / ``quantity`` / ``fee`` arrive as ``Decimal``
    (OKX/Bybit string-parsed) or ``float`` (CCXT, already float upstream),
    are coerced to ``Decimal`` via ``Decimal(str(...))``, ``cost`` is
    computed as an IEEE-754-drift-free ``Decimal`` multiply — gone is the
    float ``price * quantity`` that turned ``0.1 * 3`` into
    ``0.30000000000000004``. (The multiply runs in the default Decimal
    context, prec=28: a product needing >28 significant digits is
    context-rounded, but that is far beyond any real fill's precision and the
    DECIMAL column scale, so "drift-free" — not "arbitrary-precision exact" —
    is the precise claim.) All four monetary fields are emitted as numeric
    STRINGS — the only carrier that crosses the json/httpx persist seam
    losslessly into the DECIMAL columns.

    ``position_direction`` is the typed long/short discriminator. The
    ``trades`` table does not yet have a dedicated column for it
    (a separate migration is required, out-of-scope for this audit
    batch); for now we co-locate the validated value into
    ``raw_data['position_direction']`` so downstream consumers
    (position_reconstruction) can read it via raw_data without a
    schema change. This keeps the persist path safe while still
    constraining the value upstream.
    """
    # NEW-C01-09 (ingest half) — validate the trade side against the
    # TRADE_SIDES allowlist at this single fill chokepoint. Pre-fix the OKX /
    # Bybit / CCXT paths all lower-cased the side but NONE whitelisted it, so an
    # exchange returning an unrecognized side ("", a hedge-mode artifact, a
    # garbage value) silently persisted it to `trades`; the downstream
    # equity-replay guard then skipped the fill, corrupting the equity curve
    # with no operator signal. We keep persisting the fill — dropping it would
    # lose volume/fee reconciliation, and the downstream guard already prevents
    # a phantom SHORT — but surface a bounded data-quality flag so the issue is
    # visible on `strategy_analytics.data_quality_flags`. Mirrors the
    # fee-currency-mismatch sampling above (read-only `.get({})` chain — never
    # mutate the shared module default).
    if not is_trade_side(side):
        logger.warning(
            "_make_fill_dict: unrecognized trade side=%r (exchange=%s "
            "symbol=%s) — persisting fill but flagging data quality "
            "(NEW-C01-09)",
            side, exchange, symbol,
        )
        _record_dq_flag("unknown_trade_side", True)
        existing = _LAST_DQ_FLAGS.get({}).get("unknown_trade_side_samples", [])
        if len(existing) < _UNKNOWN_SIDE_SAMPLE_CAP:
            # Truncate per entry — symbol/side are exchange-controlled and
            # unbounded, so the count cap alone wouldn't bound the JSONB row.
            sample = scrub_freeform_string(
                f"{exchange}:{symbol}:{side}"
            )[:_UNKNOWN_SIDE_SAMPLE_MAXLEN]
            if sample not in existing:
                _record_dq_flag("unknown_trade_side_samples", [sample])
    # Adversarial-review hardening (security specialist, PR #137 follow-up):
    # the CCXT `_normalize_fill` path passes `trade.get("info")` straight
    # into raw_data with zero whitelisting — so a hostile exchange response
    # could stuff arbitrary `posSide` values that bypass the OKX-direct-API
    # whitelist. PR #140's consumer-side whitelist in
    # _match_positions_fifo defends downstream, but defense-in-depth at
    # ingest closes the door before raw_data is persisted. Always copy
    # raw_data and scrub any `posSide` that isn't in the OKX whitelist.
    if raw_data is not None:
        raw_data = dict(raw_data)
        if "posSide" in raw_data:
            _ps = raw_data["posSide"]
            if _ps not in _OKX_VALID_POS_SIDES and _ps not in ("", None):
                logger.warning(
                    "_make_fill_dict: scrubbing non-whitelisted posSide=%r "
                    "from raw_data before persist (defense-in-depth)",
                    _ps,
                )
                raw_data.pop("posSide", None)
    if position_direction is not None:
        if raw_data is None:
            raw_data = {}
        raw_data["position_direction"] = position_direction
    # Audit-2026-05-07 M-0665 — trim to whitelist before persist so the
    # JSONB column stays small. Full storage is opt-in via env. Apply
    # AFTER position_direction is written so the canonical discriminator
    # always survives the trim.
    raw_data = _trim_raw_data(raw_data)
    # H-0669 — coerce to exact Decimal (str() keeps a string input's full
    # precision and a float input's shortest repr), compute cost as a
    # drift-free Decimal multiply, and serialize all monetary fields as
    # numeric strings.
    price_d = price if isinstance(price, Decimal) else Decimal(str(price))
    quantity_d = (
        quantity if isinstance(quantity, Decimal) else Decimal(str(quantity))
    )
    fee_d = fee if isinstance(fee, Decimal) else Decimal(str(fee))
    cost_d = price_d * quantity_d
    return {
        "exchange": exchange,
        "symbol": symbol,
        "side": side,
        "price": str(price_d),
        "quantity": str(quantity_d),
        "fee": str(fee_d),
        "fee_currency": fee_currency,
        "timestamp": timestamp,
        "order_type": order_type,
        "exchange_order_id": exchange_order_id,
        "exchange_fill_id": exchange_fill_id,
        "is_fill": True,
        "is_maker": is_maker,
        "cost": str(cost_d),
        "raw_data": raw_data,
    }


EXCHANGE_CLASSES: dict[str, type] = {
    "binance": ccxt.binance,
    "okx": ccxt.okx,
    "bybit": ccxt.bybit,
    "deribit": ccxt.deribit,   # Phase 06 — D-17 exchange coverage; derivative-side only per f3 Path B
}

# 167.1.2.2.2 PR-B round 1 (ME-01) — THE VENUES `fetch_daily_pnl` HAS A BRANCH FOR.
# `EXCHANGE_CLASSES` is "venues ccxt can talk to"; this is the narrower "venues
# the cron's daily-P&L fetch can READ". Deribit is in the first and not the
# second (its realized returns come from the txn-log ledger in
# `services/job_worker.py`, never from `fetch_all_trades`). The cron tick
# consults THIS set before any venue call, because a venue with no branch used to
# return `[]` with no error flag, which the tick read as a successful idle fetch
# and STAMPED. `tests/test_cron_router.py` pins the set to the `exchange.id ==`
# chain below, and `src/lib/freshness.trade-fetch-venues.test.ts` pins the
# TypeScript list to the same chain.
DAILY_PNL_VENUES: Final[frozenset[str]] = frozenset({"okx", "binance", "bybit"})


def create_exchange(exchange_name: str, api_key: str, api_secret: str, passphrase: str | None = None) -> ccxt.Exchange:
    """Create a CCXT exchange instance with read-only credentials."""
    cls = EXCHANGE_CLASSES.get(exchange_name)
    if not cls:
        raise ValueError(f"Unsupported exchange: {exchange_name}")

    config: dict[str, Any] = {
        "apiKey": api_key,
        "secret": api_secret,
        "enableRateLimit": True,
    }
    if passphrase:
        config["password"] = passphrase

    exchange = cls(config)

    # SFOX-07 (121-02) — worker static-egress proxy for ccxt, OPT-IN.
    # ccxt applies `self.aiohttp_proxy` in its base fetch for EVERY request
    # (load_markets included; verified ccxt 4.5.64), and aiohttp 3.14.1 derives
    # Proxy-Authorization from the URL userinfo, so setting the attr once is
    # sufficient — no proxy_auth plumbing. This is behind a SEPARATE flag (default
    # OFF) so the founder's working ccxt Amsterdam egress is NOT silently rerouted
    # when only sFOX needs the static IP: sFOX is proxied by default via the
    # factory, ccxt only when the founder explicitly opts in. Env unset (or flag
    # off) ⇒ aiohttp_proxy stays the ccxt None class default — byte-identical.
    _egress_proxy = os.getenv("WORKER_EGRESS_PROXY_URL")
    if _egress_proxy and os.getenv("WORKER_EGRESS_PROXY_APPLIES_TO_CCXT", "").lower() in (
        "1",
        "true",
        "on",
    ):
        exchange.aiohttp_proxy = _egress_proxy

    if exchange_name == "bybit":
        # ccxt's bybit `load_markets()` calls `fetch_currencies()`, which hits
        # `GET /v5/asset/coin/query-info`. That endpoint requires the
        # Wallet > Account Transfer scope; a pure read-only key gets 403,
        # which ccxt re-raises as `RateLimitExceeded`. Currency precision
        # data isn't used for validation OR trade fetching, so we disable
        # the call. Confirmed 2026-05-05 against a live Bybit read-only key
        # via Railway log archaeology (correlation_id
        # 10792caf-1d0b-4ed1-8a30-8ac66e03bbf9).
        exchange.has["fetchCurrencies"] = False

    return exchange


# Upper bound (seconds) on how long aclose_exchange waits for ccxt close() —
# both on the normal path and the cancellation drain. ccxt close() is normally
# sub-second (its tail is a ~250ms timeout_on_exit sleep); the bound only bites
# a genuinely stuck teardown, which then degrades to a logged leak rather than
# wedging the sequential worker loop.
_ACLOSE_TIMEOUT_S = float(os.getenv("EXCHANGE_CLOSE_TIMEOUT_S", "10"))


async def aclose_exchange(exchange: "ccxt.Exchange | Any") -> None:
    """Close a ccxt async exchange, cancellation-safe and bounded.

    SFOX-05: the single close chokepoint the job-worker calls for EVERY venue.
    A non-ccxt SfoxClient is routed to its OWN bounded, idempotent aclose()
    (which already wraps session.close() in asyncio.wait_for) and returns — so
    every job_worker call site becomes sfox-safe with zero per-site edits. The
    SfoxClient import is lazy to avoid any import cycle at module load. The ccxt
    path below stays BYTE-IDENTICAL.

    A bare ``await exchange.close()`` inside a ``finally`` is best-effort: the
    worker wraps every exchange-owning handler in ``asyncio.wait_for(...)`` and
    on timeout the handler coroutine is CANCELLED (which is exactly what happens
    during a Bybit/OKX rate-limit storm, since ``enableRateLimit=True`` makes the
    fetch crawl toward the timeout ceiling). ccxt's ``close()`` is a multi-await
    sequence (ws_close -> session.close -> close_connector -> ...); a re-raised
    ``CancelledError`` at any of those await points aborts it BEFORE the
    underlying aiohttp ``ClientSession``/``TCPConnector`` are released, leaking
    them to GC — the "Unclosed client session" / "Unclosed connector" warnings
    (Sentry QUANTALYZE-8/9/S).

    Run ``close()`` in a SHIELDED task and, if WE are cancelled while awaiting,
    drain that task to completion so aiohttp actually releases the socket before
    re-propagating the cancellation. Both awaits are BOUNDED by
    ``_ACLOSE_TIMEOUT_S`` (shield wraps the task, so the timeout cancels only the
    wrapper, never the close itself): a stuck close() degrades to a logged
    leak-with-warning instead of wedging the SEQUENTIAL worker loop (the jobs run
    one-at-a-time, so an unbounded drain on a hung close would stall the whole
    worker until the 90s healthz restart). The drain is itself shielded: the
    shield keeps the close() task from being cancelled, so a single cancel always
    drains it; a SECOND cancel (e.g. a graceful-shutdown teardown) abandons the
    drain with a warning rather than aborting close() mid-await (the connector may
    then leak only if the loop stops before close() finishes). A close() that
    raises (e.g. an SSL shutdown error) is logged and swallowed — it is not a leak
    and must not mask the handler's real error.
    """
    # SFOX-05: isinstance chokepoint — a SfoxClient owns its own bounded aclose()
    # (asyncio.wait_for(SFOX_CLOSE_TIMEOUT_S), idempotent, swallows close errors).
    # Route it there and return BEFORE the ccxt close() sequence below, which the
    # SfoxClient does not implement. Lazy import avoids an import cycle.
    from services.sfox_client import SfoxClient

    if isinstance(exchange, SfoxClient):
        await exchange.aclose()
        return

    # MT5RECON-01: an Mt5Session owns a SYNCHRONOUS Mt5Client (blocking RPyC).
    # Route its idempotent client.close() OFF the event loop (asyncio.to_thread)
    # and BOUND it. Mt5Client.close() already swallows its own teardown errors,
    # but the wait_for bound is the last-resort ceiling. Lazy import avoids an
    # import cycle. Route + return BEFORE the ccxt close() below.
    #
    # ⚠️ WHY the bound stays, and why its REASON changed (153.3 / D-35, D-30).
    # The ceiling used to be justified by a hanging teardown of the TERMINAL's IPC
    # pipe. That reason is now false: `Mt5Client.close()` releases OUR rpyc transport and
    # calls `mt5.shutdown()` ZERO times, so this arm can no longer tear the ONE
    # shared IPC pipe down under a concurrent validate — which matters because
    # `main.py:83-91` runs the worker loops INSIDE the API process, one `await`
    # from a user's request. ⛔ The bound is NOT redundant: a blocking rpyc SOCKET
    # close is still blocking, and a hung teardown in the dispatch epilogue would
    # still wedge the SEQUENTIAL worker (the v1.11 WEDGE-01 class). The reason is
    # corrected here rather than left standing, because a ceiling justified by a
    # call that no longer exists is a ceiling the next author deletes.
    from services.mt5_client import Mt5Session

    if isinstance(exchange, Mt5Session):
        try:
            await asyncio.wait_for(
                asyncio.to_thread(exchange.client.close), timeout=_ACLOSE_TIMEOUT_S
            )
        except asyncio.TimeoutError:
            logger.warning(
                "aclose_exchange: mt5 client.close() exceeded %ss — abandoning",
                _ACLOSE_TIMEOUT_S,
            )
        except Exception as exc:  # pragma: no cover - close swallows internally
            logger.warning(
                "aclose_exchange: mt5 client.close() failed (%s): %s",
                type(exc).__name__, exc,
            )
        return

    task = asyncio.ensure_future(exchange.close())
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=_ACLOSE_TIMEOUT_S)
    except asyncio.CancelledError:
        # Our await was cancelled (handler's asyncio.wait_for timed out). Drain
        # the shielded close — bounded, and itself shielded against a re-cancel.
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout=_ACLOSE_TIMEOUT_S)
        except asyncio.TimeoutError:
            logger.warning(
                "aclose_exchange: close() drain exceeded %ss under cancellation "
                "— abandoning (connector may leak)", _ACLOSE_TIMEOUT_S,
            )
        except asyncio.CancelledError:
            logger.warning(
                "aclose_exchange: close() drain re-cancelled — abandoning "
                "(connector may leak)"
            )
        except Exception as exc:  # pragma: no cover - close failed mid-drain
            logger.warning(
                "aclose_exchange: close() failed during cancellation drain (%s): %s",
                type(exc).__name__, exc,
            )
        raise
    except asyncio.TimeoutError:
        logger.warning(
            "aclose_exchange: close() exceeded %ss — abandoning (connector may leak)",
            _ACLOSE_TIMEOUT_S,
        )
    except Exception as exc:
        logger.warning(
            "aclose_exchange: exchange.close() failed (%s): %s",
            type(exc).__name__, exc,
        )


# PYAPIFIX-02 (Phase 140.1.1) — the canonical ALLOW-LIST of PERMANENT
# ``error_code`` values produced by ``validate_key_permissions`` below.
#
# THE RULE IS AN ALLOW-LIST OF PERMANENT, NOT A DENYLIST OF TRANSIENT. Any
# probe ``error_code`` NOT in this set is a fault at the CALLER'S VENUE and
# must be treated as retryable. An unknown future code therefore fails SAFE
# (transient → the caller retries and succeeds) instead of failing terminal
# (the caller is told to fix credentials that were never broken). A
# caller-fault code must be NAMED here to become permanent — the reverse
# default is the exact shape of the H-1 defect this constant closes, where
# {PROBE_FAILED, DDOS_PROTECTION, RATE_LIMITED, EXCHANGE_UNAVAILABLE,
# NETWORK_UNAVAILABLE} fell through a transient-denylist into a 403.
#
# ``VALIDATION_UNEXPECTED`` is deliberately ABSENT. It is permanent ONLY when
# it is OUR OWN fallback — i.e. the adapter set no ``error_code`` at all, so a
# write-capable key was confirmed with no scope code to name it. When the
# ADAPTER itself sets ``VALIDATION_UNEXPECTED`` (an unexpected exception during
# validate, e.g. a ccxt subclass outside the typed hierarchy) the failure may
# be transient and must stay retryable. That distinction is not derivable from
# the code string, so the CONSUMER carries the check —
# ``services/ingestion/long_fetch.py``'s ``_is_unexpected_fallback`` is the
# model, and ``routers/process_key.py`` mirrors it via ``val.error_code is
# not None``.
#
# ``MISSING_SCOPE`` IS reachable and IS permanent: the ``if exchange.id ==
# "deribit"`` / ``if scope_detail:`` arm inside ``validate_key_permissions``
# below sets ``read_only=False`` + ``error_code="MISSING_SCOPE"`` and returns
# WITHOUT ever setting ``valid=True``, so the consumers' scope gate fires with
# that code. A permanently-missing read scope cannot be fixed by retrying, so
# omitting it here would mint an infinitely-retried key — a NEW bug of exactly
# the class this constant closes.
#
# (140.5-04) That reference used to be a bare ``:NNNN-NNNN`` coordinate "below",
# and it had drifted well past the arm it names. ⚠️ A SELF-RELATIVE citation —
# a line number with no path, naming a spot in the file it is written in — is
# INVISIBLE to any path-based citation guard, so nothing could ever have caught
# this one. That is why it is anchored on the branch condition instead of
# re-numbered: for this variant the only durable fix is removing the coordinate.
# The same variant appears throughout the repo and is named as a residual in
# 140.5-04's SUMMARY.
#
# DELIBERATE DIVERGENCE (Phase 140.1.1, recorded not overlooked):
# ``long_fetch.py``'s local ``permanent_codes`` is NOT re-pointed at this set
# in this phase. It omits ``MISSING_SCOPE``, so re-pointing it would silently
# flip the worker retry path transient→permanent — a production behaviour
# change named in no requirement. Unifying the two is a correct follow-up.
PERMANENT_VALIDATION_ERROR_CODES = frozenset(
    {
        "AUTH_FAILED",
        "PERMISSION_DENIED",
        "TRADE_SCOPE",
        "WITHDRAW_SCOPE",
        "MISSING_SCOPE",
    }
)
# 167-CREDTRUST — `SIGN_IN_FAILED` is deliberately NOT a member. Membership
# here means the venue asserted a PERMANENT rejection, which is exactly the
# claim `classify_mt5_login_error`'s `transient` verdict refuses to make on
# this arm (D-07). Its own raise site sets `recoverable=False` directly —
# this set is not consulted for it, so adding it here would change nothing
# for that raise site and would be a false membership if anything ever DID
# read it for this code. Do not "fix" this omission.


async def validate_key_permissions(
    exchange: ccxt.Exchange, *, stored_key: bool = False
) -> dict[str, Any]:
    """Validate that the API key is functional using safe read-only operations.

    Public shape: ``{valid, read_only, error, error_code, markets_loaded,
    markets_error, probe_error}``. ``error_code`` is a stable discriminator
    (e.g. ``"AUTH_FAILED"``, ``"PERMISSION_DENIED"``, ``"RATE_LIMITED"``,
    ``"NETWORK_UNAVAILABLE"``, ``"VALIDATION_UNEXPECTED"``) so the Next layer
    can route to a precise envelope without parsing the human-readable
    ``error`` string. Sprint 5 Task 5.8 moved the per-exchange permission
    probes into ``services.key_permissions``; ``read_only`` here is derived
    from the triple as ``read and not trade and not withdraw``.

    ``stored_key=True`` is the re-check of a key that is already stored. An
    UNREADABLE answer (the venue replied, but not clearly) then leaves
    ``read_only=None``, "not verified", with no error: such a key was accepted
    once and an odd answer is no evidence against it. A write right the venue
    names, and a probe that failed, are treated the same for both.
    """
    from services.key_permissions import detect_permissions

    result: dict[str, Any] = {
        "valid": False,
        "read_only": False,
        "error": None,
        "error_code": None,
        # 308: the coin's code when a Bybit account is held mostly in one our figures leave out.
        # No error: only a NEW connection is refused for it (``routers.exchange.validate_key``).
        "coin_not_counted": None,
        # Defense-in-depth markers: callers (e.g. trade fetch) can correlate
        # later failures back to a load_markets that didn't actually load.
        "markets_loaded": False,
        "markets_error": None,
    }

    # DRB-03: holds the deribit scope precheck result so the read_only
    # derivation below can REUSE it instead of calling public/auth twice.
    # Stays None for every non-deribit exchange (their path is unchanged).
    deribit_perms: dict[str, object] | None = None
    # Phase 167.1.2 (D-01): the account id read from the balance `info`
    # (binance, deribit). None until the balance call succeeds.
    balance_account_id: str | None = None

    try:
        try:
            await exchange.load_markets()
            result["markets_loaded"] = True
        except (ccxt.RateLimitExceeded, ccxt.PermissionDenied) as load_exc:
            # Documented swallow-path: Bybit's read-only key triggers
            # /v5/asset/coin/query-info → 403, which ccxt re-raises as
            # RateLimitExceeded. Also covers documented PermissionDenied
            # for keys without scope on the markets-meta endpoint.
            # `fetch_balance()` is the real validation, and per-exchange
            # permission probes don't depend on markets being loaded.
            # NEW-C13-10: scrub before logging — load_markets on a signed
            # endpoint can return ccxt exceptions embedding request URLs.
            _scrubbed_load = scrub_freeform_string(str(load_exc))
            logger.warning(
                "validate_key_permissions: load_markets failed on %s — %s: %s; "
                "continuing with fetch_balance (markets_loaded=False)",
                exchange.id,
                type(load_exc).__name__,
                _scrubbed_load,
            )
            result["markets_error"] = (
                f"{type(load_exc).__name__}: {_scrubbed_load}"
            )
        # DRB-03: Deribit key validation MUST read the public/auth scope string
        # BEFORE fetch_balance. ccxt's deribit fetch_balance
        # (privateGetGetAccountSummaries) itself requires the account:read
        # scope, so a key missing account:read would die in the generic
        # PERMISSION_DENIED branch below and NEVER reach the scope probe —
        # violating SC3 (honest per-scope naming). Running the probe first lets
        # us name the exact offending/missing scope; the compliant/fail-CLOSED
        # result is reused for the read_only derivation so public/auth is never
        # called twice. (A1: exact live scope string re-verified when 67-03
        # runs; Phase 72 acceptance gates re-verify end-to-end.)
        if exchange.id == "deribit":
            deribit_perms = await detect_permissions(exchange, api_key_id=None)
            scope_detail = deribit_perms.get("scope_detail")
            if scope_detail:
                result["read_only"] = False
                result["probe_error"] = bool(
                    deribit_perms.get("probe_error", False)
                )
                result["error"] = scope_detail
                # A write grant was found → TRADE_SCOPE (existing code); else a
                # required read scope is missing → the NEW additive MISSING_SCOPE.
                result["error_code"] = (
                    "TRADE_SCOPE"
                    if deribit_perms.get("trade")
                    else "MISSING_SCOPE"
                )
                return result
        # Note: every other exception class (NetworkError, AuthenticationError,
        # ExchangeNotAvailable, etc.) is intentionally allowed to propagate
        # to the outer handler so it lands in the right error_code branch
        # below — the outer handler is the single classification surface.
        # Phase 167.1.2 (D-01): the balance was fetched and discarded before;
        # its `info` now also yields the venue account id for binance (spot
        # GET /api/v3/account `uid`) and deribit (get_account_summaries `id`,
        # present ONLY with `extended=true`: one query parameter on the call
        # already made, no new request, and `account:read` is already required
        # by the DRB-03 scope gate above). Every other venue's balance call is
        # byte-unchanged.
        if exchange.id == "deribit":
            balance = await exchange.fetch_balance({"extended": True})
        else:
            balance = await exchange.fetch_balance()
        balance_info = balance.get("info") if isinstance(balance, dict) else None
        if isinstance(balance_info, dict):
            balance_account_id = venue_account_id_from(exchange.id, balance_info)
        else:
            balance_account_id = None
        if exchange.id == "bybit":
            uncounted = bybit_uncounted_coin(balance)
            if uncounted is not None and uncounted.mostly:
                result["coin_not_counted"] = uncounted.code
        result["valid"] = True
    # IMPORTANT: order matters. ccxt's hierarchy is:
    #   PermissionDenied ⊂ AuthenticationError ⊂ ExchangeError
    #   RateLimitExceeded, DDoSProtection, ExchangeNotAvailable ⊂ NetworkError
    # Subclasses MUST be checked before their superclasses or every
    # PermissionDenied/RateLimit/DDoS will land on the wrong branch.
    except ccxt.PermissionDenied as exc:
        # Right credentials, wrong scope (or IP allowlist mismatch on
        # exchanges that map IP-block to PermissionDenied). Must precede
        # AuthenticationError because PermissionDenied subclasses it.
        # NEW-C13-10: scrub the exception message before logging — ccxt
        # embeds the request URL (including &signature=<HMAC-SHA256>) in
        # NetworkError/PermissionDenied/AuthenticationError messages.
        # logger.exception() passes exc_info=True + str(exc) to the stdlib
        # formatter, bypassing the structlog redact processor entirely.
        logger.warning(
            "validate_key_permissions: ccxt.PermissionDenied on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = (
            "Key denied permission. Confirm the key has read-only scope "
            "and that your IP allowlist includes our service."
        )
        result["error_code"] = "PERMISSION_DENIED"
        return result
    except ccxt.AuthenticationError as exc:
        # Genuine bad credentials, signature mismatch, expired key.
        logger.warning(
            "validate_key_permissions: ccxt.AuthenticationError on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = AUTH_FAILED_DETAIL
        result["error_code"] = "AUTH_FAILED"
        return result
    except ccxt.DDoSProtection as exc:
        # Cloudflare / WAF block — distinct from a genuine rate-limit
        # because retrying immediately won't help (typically a geo / ASN
        # block on the egress IP). Must precede NetworkError /
        # RateLimitExceeded since DDoSProtection subclasses NetworkError.
        logger.warning(
            "validate_key_permissions: ccxt.DDoSProtection on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = (
            "Exchange blocked the validation request at the edge "
            "(DDoS / WAF protection). Check region / IP allowlist."
        )
        result["error_code"] = "DDOS_PROTECTION"
        return result
    except ccxt.RateLimitExceeded as exc:
        # Real rate-limit OR (per-exchange) the documented Bybit quirk
        # where 403 on a scoped endpoint surfaces as RateLimitExceeded.
        # Must precede NetworkError since RateLimitExceeded subclasses it.
        logger.warning(
            "validate_key_permissions: ccxt.RateLimitExceeded on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = RATE_LIMITED_DETAIL
        result["error_code"] = "RATE_LIMITED"
        return result
    except ccxt.ExchangeNotAvailable as exc:
        # Exchange is down (5xx, maintenance window, regional outage).
        # Must precede NetworkError since ExchangeNotAvailable subclasses it.
        logger.warning(
            "validate_key_permissions: ccxt.ExchangeNotAvailable on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = (
            "Exchange is currently unavailable. Try again in a few minutes."
        )
        result["error_code"] = "EXCHANGE_UNAVAILABLE"
        return result
    except ccxt.NetworkError as exc:
        # Transport-level (timeout, DNS, TLS, connection reset). Not a
        # credential problem. Backstop for the network family.
        logger.warning(
            "validate_key_permissions: ccxt.NetworkError on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = NETWORK_ERROR_DETAIL
        result["error_code"] = "NETWORK_UNAVAILABLE"
        return result
    except Exception as exc:  # noqa: BLE001
        # Phase 18 root-cause for the recurring "code: UNKNOWN, please
        # verify your credentials" wizard fail (found 2026-05-05 via
        # Bybit E2E + Railway log archaeology). Pre-fix the bare `except`
        # lost the ccxt error class + body and misdiagnosed every infra
        # failure as bad credentials. The discriminating ccxt branches
        # above now route specific failures; this catch-all stays as a
        # backstop for unexpected ccxt subclasses or stdlib exceptions
        # (e.g. ValueError from a malformed response). It carries a
        # distinct error_code so the Next layer can render an "unexpected"
        # envelope rather than misleading the user with a "verify
        # credentials" message.
        logger.warning(
            "validate_key_permissions: unexpected error on %s — exc_class=%s scrubbed=%s",
            exchange.id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        result["error"] = (
            "Key validation failed unexpectedly. Use the contact form if this "
            "persists."
        )
        result["error_code"] = "VALIDATION_UNEXPECTED"
        return result

    if exchange.id not in EXCHANGE_CLASSES:
        result["error"] = "Unsupported exchange for permission verification."
        result["error_code"] = "UNSUPPORTED_EXCHANGE"
        return result

    # Pre-store path: no api_key_id yet, bypass cache. For deribit we already
    # ran the scope precheck above (compliant / fail-CLOSED path) — REUSE it so
    # public/auth is probed exactly once, never twice.
    perms = (
        deribit_perms
        if deribit_perms is not None
        else await detect_permissions(exchange, api_key_id=None)
    )
    has_withdraw = perms.get("withdraw", False)
    has_trade = perms.get("trade", False)
    has_read = perms.get("read", False)
    probe_error = perms.get("probe_error", False)

    result["read_only"] = bool(has_read and not has_trade and not has_withdraw)
    # Surface the transient flag so callers can avoid persisting a
    # fail-CLOSED default as if it were a real probe result.
    result["probe_error"] = bool(probe_error)

    if stored_key and perms.get("unreadable"):
        logger.warning(
            "validate_key_permissions: %s gave no readable permission answer for a "
            "stored key; keeping the key, its rights are NOT verified",
            exchange.id,
        )
        result["read_only"] = None
        result["probe_error"] = False
    elif probe_error:
        # DOGFOOD-3: probe_error=True means detect_permissions caught a
        # transient exception and returned the fail-CLOSED default
        # {read:T, trade:T, withdraw:T} (key_permissions.py:60-65). Those
        # scopes are NOT evidence — treating them as a real WITHDRAW/TRADE
        # grant mislabeled every network blip / WAF / exchange 5xx as
        # "Key has withdrawal permissions". Derive an honest cause instead.
        # read_only stays False (as derived above) so every rejection gate
        # keeps refusing the unverifiable key; the REJECTION is unchanged —
        # only the user-visible REASON becomes honest.
        result["error"] = (
            "Could not verify the key's permission scopes — the permission "
            "probe failed. Try again in a moment."
        )
        result["error_code"] = "PROBE_FAILED"
    elif has_withdraw:
        result["error"] = "Key has withdrawal or transfer permissions. Please use a read-only key."
        result["error_code"] = "WITHDRAW_SCOPE"
    elif has_trade:
        result["error"] = "Key has trading permissions. Please use a read-only key."
        result["error_code"] = "TRADE_SCOPE"

    # Phase 167.1.2 (D-01): the venue account id, read from a response this
    # function already fetched (never a new request). It exists so the
    # connect routes can stamp `api_keys.venue_account_id`, which is what lets
    # the venue-identity unique index refuse a second live key on one account.
    # A missing id is None and NEVER fails validation: blocking a connect on an
    # extra field would turn venue schema drift into an outage, while an
    # unstamped key is backfilled later. The id is never logged; the warning
    # below names the venue only.
    # The detector's id (okx, bybit) wins; the balance's (binance, deribit)
    # fills in. Neither ever changes `valid` or `read_only`.
    account_id = perms.get("account_id")
    if not isinstance(account_id, str):
        account_id = balance_account_id
    result["account_id"] = account_id
    if (
        result["account_id"] is None
        and result["error"] is None
        and exchange.id in VENUES_WITH_ACCOUNT_ID
    ):
        logger.warning(
            "validate_key_permissions: %s returned no venue account id; the "
            "key connects without one and a second key on the same account "
            "cannot be refused until it is stamped",
            exchange.id,
        )

    return result


# OKX rate-limits /account/bills per-IP (error 50011). cron_sync fans out
# BATCH_SIZE exchange instances concurrently and ccxt's per-instance rate
# limiter does NOT coordinate across them, so concurrent keys trip 429 even
# though each instance is individually polite (QUANTALYZE-J/K). A 429 here is
# transient — back off and retry the SAME page instead of discarding the whole
# (already partially fetched) bills series.
OKX_BILLS_MAX_RETRIES = 4
OKX_BILLS_BACKOFF_BASE_S = 0.5


async def _okx_bills_fetch_with_backoff(
    exchange: ccxt.Exchange,
    method_name: str,
    params: dict[str, str],
    *,
    label: str,
    page: int,
) -> dict[str, Any]:
    """Fetch one OKX bills page, retrying transient 429s with backoff+jitter.

    Only ``RateLimitExceeded``/``DDoSProtection`` are retried; every other
    exception (and a 429 that survives all retries) is re-raised. It then hits
    ``fetch_daily_pnl``'s outer ``except`` (which records the
    ``daily_pnl_fetch_error`` DQ flag and returns the as-yet-unaggregated —
    i.e. empty — series), so a persistent 429 yields NO data, never a silently
    truncated one. This helper does NOT change that downstream behaviour; it
    only adds recovery for the *transient* burst case so the common 429 stops
    zeroing out the whole fetch. Jitter spreads the concurrent keys' retries so
    they don't thunder back in lockstep.
    """
    method = getattr(exchange, method_name)
    for attempt in range(OKX_BILLS_MAX_RETRIES):
        try:
            result: dict[str, Any] = await method(params)
            return result
        except (ccxt.RateLimitExceeded, ccxt.DDoSProtection) as exc:
            if attempt == OKX_BILLS_MAX_RETRIES - 1:
                raise
            delay = OKX_BILLS_BACKOFF_BASE_S * (2 ** attempt) + random.uniform(0, 0.5)
            logger.warning(
                "OKX bills %s page %d: %s (attempt %d/%d) — backing off %.2fs, retrying",
                label,
                page,
                type(exc).__name__,
                attempt + 1,
                OKX_BILLS_MAX_RETRIES,
                delay,
            )
            await asyncio.sleep(delay)
    # Loop always returns or raises; this satisfies the type checker.
    raise RuntimeError("unreachable: _okx_bills_fetch_with_backoff")


def _okx_utc_date(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


async def _okx_bills_window_read(
    exchange: ccxt.Exchange,
    method_name: str,
    inst_type: str,
    start_ms: int,
    end_ms: int,
    page_cap: int,
    read_deadline: float,
    *,
    bill_type_filter: str | None = None,
) -> tuple[list[dict[str, Any]], Literal["complete", "cap", "deadline"]]:
    """Read one window ``[start_ms, end_ms)`` of one instType from one OKX bills endpoint.

    Phase 264 D-02: ``bill_type_filter`` (default ``None``, which keeps every request byte-identical)
    reads the window by bill ``type`` instead of by ``instType``: the request carries ``type`` and NO
    ``instType``, because a transfer bill has a blank ``instType`` and the instType-filtered walk
    never returns it. ``inst_type`` is then ignored and the log label names the type.

    Pages newest-first by ``after`` (the last ``billId`` of the previous page) up to ``page_cap``.
    Every request carries ``begin`` = start minus 1 ms and ``end`` = end, so the venue's bound
    inclusivity (undocumented) cannot lose an edge bill; the 1 ms edge rows outside ``[start, end)``
    are dropped silently, they belong to the neighbouring window. Any other row with a digit ``ts``
    outside ``[start - 1, end]`` means the venue ignored a bound: ``OkxBillsWindowIncomplete``
    (``out_of_window``). Numeric ``billId`` values must be strictly descending within a page and a
    page's first must be below the cursor it was sent, else ``order_drift``. A row with a non-digit
    ``ts`` or a non-numeric ``billId`` passes through unchanged (the aggregator names it).

    Returns the rows kept and an outcome: ``complete`` (an empty or short page ended the window),
    ``cap`` (a full page on the last allowed page) or ``deadline`` (the read deadline passed before a
    request). The caller drops the rows of a window that is not ``complete``.
    """
    label = ("archive " if method_name.endswith("_archive") else "") + (
        inst_type if bill_type_filter is None else f"type {bill_type_filter}"
    )
    kept: list[dict[str, Any]] = []
    after_id = ""
    for page in range(page_cap):
        if _monotonic() >= read_deadline:
            return kept, "deadline"
        params: dict[str, str] = {
            "instType": inst_type,
            "limit": "100",
            "begin": str(start_ms - 1),
            "end": str(end_ms),
        }
        if bill_type_filter is not None:
            del params["instType"]
            params["type"] = bill_type_filter
        if after_id:
            params["after"] = after_id
        try:
            reply = await _okx_bills_fetch_with_backoff(
                exchange, method_name, params, label=label, page=page,
            )
        except Exception as e:
            # NEW-C13-04 / NEW-C13-10: re-raise so the partial series is rejected; scrub first.
            logger.error(
                "OKX bills fetch failed for %s page %d: exc_class=%s scrubbed=%s — "
                "re-raising (partial daily_pnl rejected)",
                label, page, type(e).__name__, scrub_freeform_string(str(e)),
            )
            raise
        data = reply.get("data", [])
        if not data:
            return kept, "complete"
        previous_id: int | None = None
        cursor_id = int(after_id) if after_id.isdigit() else None
        for row in data:
            bill_id = str(row.get("billId", ""))
            if bill_id.isdigit():
                numeric_id = int(bill_id)
                bound = previous_id if previous_id is not None else cursor_id
                if bound is not None and numeric_id >= bound:
                    logger.warning(
                        "OKX bills %s: page order is not newest-first (window %s..%s) — refusing the read",
                        label, _okx_utc_date(start_ms), _okx_utc_date(end_ms),
                    )
                    raise OkxBillsWindowIncomplete("order_drift")
                previous_id = numeric_id
            ts_raw = row.get("ts", "")
            if isinstance(ts_raw, str) and ts_raw.isdigit():
                ts = int(ts_raw)
                if ts < start_ms - 1 or ts > end_ms:
                    logger.warning(
                        "OKX bills %s: a bill lies outside the requested window %s..%s — refusing the read",
                        label, _okx_utc_date(start_ms), _okx_utc_date(end_ms),
                    )
                    raise OkxBillsWindowIncomplete("out_of_window")
                if ts < start_ms or ts >= end_ms:
                    continue  # the 1 ms overlap edge: the neighbouring window owns this bill
            kept.append(row)
        after_id = str(data[-1].get("billId", ""))
        if len(data) < 100:
            return kept, "complete"
        if page == page_cap - 1:
            return kept, "cap"
    return kept, "complete"


def _okx_bill_utc_day(ts_raw: object) -> str | None:
    """The UTC ISO day of an OKX bill ``ts`` (epoch ms digits), or ``None`` when it will not parse.
    Never raises: a coin bill's day is read only for the switch path, and a bad ``ts`` there must
    not change what a caller without a resolver sees (it refuses by ``daily_pnl_non_usd_okx``)."""
    text = str(ts_raw or "")
    if not text.isdigit():
        return None
    try:
        return datetime.fromtimestamp(int(text) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError):
        return None


async def _okx_book_switched_coin(
    resolver: UnitSwitchResolver,
    coin_bills: Sequence[tuple[str, str | None, float]],
    stable_by_day: Mapping[str, float],
) -> bool:
    """Phase 256 OKXUNITSWITCH: decide whether the coin bills the OKX walk counted are one switched
    coin's, and store the ``UnitSwitchRead`` the caller drains. Returns True when the walk may go
    on to book the stable P&L, False when it must refuse by ``daily_pnl_non_usd_okx`` exactly as it
    does without a resolver.

    ``coin_bills`` holds (upper-case regex-valid code, UTC day or ``None`` when the bill's ``ts``
    would not parse, signed ``pnl + fee`` in the coin). A bill with no day cannot be placed in
    either unit, so it refuses. The resolver is awaited ONCE, after the walk (the switch date
    depends on this census, so a second walk is not needed). A coin amount is never added to
    ``stable_by_day`` here or by the caller (T-256-08)."""
    dated = [(code, day, amount) for code, day, amount in coin_bills if day is not None]
    if len(dated) != len(coin_bills):
        return False
    first_day: dict[str, str] = {}
    count: dict[str, int] = {}
    for code, day, _amount in dated:
        first_day[code] = min(day, first_day.get(code, day))
        count[code] = count.get(code, 0) + 1
    census: dict[str, tuple[str, int]] = {code: (first_day[code], count[code]) for code in first_day}
    coin_census: CoinBillCensus = census
    resolved = await resolver(coin_census)
    if isinstance(resolved, str):
        _LAST_UNIT_SWITCH_READ.set(
            UnitSwitchRead(
                switch=None, refusal=resolved, census=census, stable_by_day={}, coin_by_day={}
            )
        )
        return False
    coin_by_day: dict[str, float] = {}
    for code, day, amount in dated:
        # Any code that is not the switched coin is not covered by the switch: refuse as today. A
        # coin bill on or before the last USD day (a transition fee) is carried and the splitter
        # books it in USD at its own day's close (CR-01); the resolver already bounded how early.
        if code != resolved.coin:
            return False
        coin_by_day[day] = coin_by_day.get(day, 0.0) + amount
    _LAST_UNIT_SWITCH_READ.set(
        UnitSwitchRead(
            switch=resolved,
            refusal=None,
            census=census,
            stable_by_day=dict(sorted(stable_by_day.items())),
            coin_by_day=dict(sorted(coin_by_day.items())),
        )
    )
    # Counts and the closed coin code only (T-256-07): no amount, bill id or venue string.
    logger.info(
        "OKX unit switch read: coin=%s coin_bills=%d coin_days=%d",
        resolved.coin, len(dated), len(coin_by_day),
    )
    return True


def _binance_income_to_daily_pnl(income: list[dict[str, Any]]) -> list[dict[str, Any]] | None:
    """Phase 274: Binance income rows -> ``daily_pnl`` records, or None when the read is refused.

    The ONE conversion both the full walk and the whole-window prefix a ceiling or deadline
    returns go through, so a prefix has exactly the shape, the malformed-row handling and the
    non-USD refusal of a full read. Only REALIZED_PNL and COMMISSION rows count (Sprint 5.6
    cutover: FUNDING_FEE flows through ``services.funding_fetch`` into ``funding_fees``, migration
    044). A non-finite or missing income, or a ``time`` that does not parse as a millisecond
    instant, is dropped and stamps ``daily_pnl_malformed_binance`` (a data-quality flag, D-12). A nonzero income in an ``asset`` that is not a stable coin (a BNB commission is
    the common case; a blank or missing asset counts as not stable) is never valued 1:1 as USDT
    (CONTEXT settled [Non-USD income], the Binance counterpart of OKX VREAD-06): it stamps
    ``daily_pnl_non_usd_binance`` and the whole read is refused, returned as None. The flag value
    is the boolean True; the venue's asset codes go to the log line only, by count, after the
    code regex.
    """
    rows: list[dict[str, Any]] = []
    non_usd_census: Counter[str] = Counter()
    for item in income:
        if item.get("incomeType") not in ("REALIZED_PNL", "COMMISSION"):
            continue
        # NEW-C13-09: guard against NaN/Inf strings. A MISSING ``income`` key is malformed too
        # (SF-M5): ``None`` fails the finite parse, so no invented zero row is made.
        income_raw = _finite_float(item.get("income"), label="Binance income")
        if income_raw is None:
            logger.warning(
                "Binance income item dropped: non-finite "
                "income=%r (incomeType=%s, symbol=%s)",
                item.get("income"),
                item.get("incomeType"),
                item.get("symbol"),
            )
            _record_dq_flag("daily_pnl_malformed_binance", True)
            continue
        # The check sits after the finite parse on purpose: a non-finite income keeps the
        # malformed path above, and a zero income contributes 0 at any rate.
        asset = str(item.get("asset") or "")
        if income_raw != 0.0 and not is_stable_value(asset):
            non_usd_census[
                asset if _OKX_CCY_CODE_RE.fullmatch(asset)
                else ("blank" if not asset else "malformed")
            ] += 1
            continue
        # SF-M5 / IN-02: a ``time`` that does not parse as a millisecond instant (missing, float,
        # ISO text, or a value ``fromtimestamp`` rejects) is malformed like a non-finite income:
        # dropped and flagged, so no raw timestamp survives to crash or vanish downstream.
        time_ms = _parse_time_ms(item.get("time"))
        timestamp: str | None = None
        if time_ms is not None:
            try:
                timestamp = datetime.fromtimestamp(time_ms / 1000, tz=timezone.utc).isoformat()
            except (ValueError, OverflowError, OSError):
                timestamp = None
        if timestamp is None:
            logger.warning(
                "Binance income item dropped: unparseable time (incomeType=%s, symbol=%s)",
                item.get("incomeType"),
                item.get("symbol"),
            )
            _record_dq_flag("daily_pnl_malformed_binance", True)
            continue
        rows.append({
            "exchange": "binance",
            "symbol": item.get("symbol", "PORTFOLIO"),
            "side": "buy" if income_raw >= 0 else "sell",
            "price": abs(income_raw),
            "quantity": 1,
            "fee": 0,
            "fee_currency": "USDT",
            "timestamp": timestamp,
            "order_type": "daily_pnl",
        })
    if non_usd_census:
        # One non-stable row refuses EVERY row of the read (the same history fails the same way
        # on the next tick).
        _record_dq_flag("daily_pnl_non_usd_binance", True)
        logger.warning(
            "Binance daily P&L refused: income in an asset that is not a stable "
            "coin (census=%s, rows=%d)",
            dict(non_usd_census), sum(non_usd_census.values()),
        )
        return None
    return rows


async def fetch_daily_pnl(
    exchange: ccxt.Exchange,
    since_ms: int | None = None,
    *,
    read_deadline_s: float | None = None,
    unit_switch: UnitSwitchResolver | None = None,
    okx_transfers: bool = False,
) -> list[dict[str, Any]]:
    """Fetch daily PnL from the exchange account bills/ledger.

    ``okx_transfers`` (Phase 264 D-02, opt-in, default off, OKX only): also read the account's
    funding <-> trading transfer bills (bills ``type`` 1, no ``instType``, because a transfer bill's
    ``instType`` is blank) over the same windows and routes, and leave them on the side channel
    ``get_and_clear_last_okx_transfer_read``. Only the nightly derive passes it; every other caller
    makes the requests it always made and the channel stays ``None``.

    Instead of scanning every trading pair for individual trades (200+ API calls),
    this fetches account-level P&L history directly. Much faster and gives us
    exactly what we need for analytics: daily profit/loss.

    ``read_deadline_s`` (Phase 186, opt-in, default off): a wall-clock budget for the walk. Only a
    caller that drains the DQ flags afterwards may pass it, because a walk that stops at the
    deadline reports it only through a ``daily_pnl_*`` flag.

    OKX (Phase 232 VREAD-07): the walk reads UTC-day-aligned windows of ``OKX_BILLS_WINDOW_DAYS``
    days, oldest first. At the deadline it stamps ``daily_pnl_deadline_okx`` and returns whole UTC
    days of the windows read before it, a contiguous oldest prefix; a window past the page cap
    stamps ``daily_pnl_truncated_okx`` and the walk stops with the same kind of prefix. A caller
    re-reading from the newest returned day completes the range.

    Binance (Phase 274 BINANCEINCOME): the walk reads UTC-day-aligned 7-day windows from the shared
    reach start (``services.binance_income.binance_income_walk_start_ms``) through
    ``walk_binance_income``, window-major over REALIZED_PNL then COMMISSION, every request carrying
    both bounds and a limit. A ``ccxt.NetworkError`` (RequestTimeout, ExchangeNotAvailable,
    RateLimitExceeded, DDoSProtection) is re-raised past the Binance handler (the outer handler
    stamps ``daily_pnl_fetch_error`` and its class, a transient refusal); any other
    failure keeps no income row and takes the BTC/USDT spot fallback with
    ``daily_pnl_binance_income_fallback``. A window the walk cannot finish stops it: a ceiling
    stamps ``daily_pnl_truncated_binance``, a passed deadline ``daily_pnl_deadline_binance``, and
    either returns the contiguous oldest prefix of whole windows (every row through the same
    conversion as a full read, so a non-USD row in the prefix still refuses with
    ``daily_pnl_non_usd_binance``), never falling back to spot trades.
    """
    # Audit-2026-05-07 C-0319 (Bybit cutover) / maintainability — same
    # entry-seam reset as ``fetch_raw_trades``. The Bybit branch used to
    # write the ``bybit_daily_pnl_includes_funding`` flag (retired in the
    # C-0319 cutover — funding is now excluded directly from daily_pnl
    # via cumEntryValue/cumExitValue reconstruction). The reset is kept
    # because callers may invoke ``fetch_raw_trades`` then
    # ``fetch_daily_pnl`` on the same asyncio task; stale trade-sync
    # flags (e.g. ``binance_partial_symbols``) would otherwise leak into
    # the daily-PnL caller's view. Mirrors the per-call isolation
    # contract documented in ``_LAST_DQ_FLAGS``.
    _LAST_DQ_FLAGS.set({})
    # Phase 256: same entry-seam reset for the unit-switch side channel, so a read that stores
    # nothing can never hand a caller the previous read's coin bills.
    _LAST_UNIT_SWITCH_READ.set(None)
    # Phase 264: the same reset for the transfer-bill channel.
    _LAST_OKX_TRANSFER_READ.set(None)
    _LAST_OKX_COIN_TRADES.set(())

    _read_deadline = (
        float("inf") if read_deadline_s is None else _monotonic() + read_deadline_s
    )
    daily_pnl: list[dict[str, Any]] = []

    try:
        if exchange.id == "okx":
            # OKX: fetch account bills (P&L history) across all instrument
            # types. Phase 232 VREAD-07: a WINDOW-MAJOR walk. UTC-day-aligned windows
            # of OKX_BILLS_WINDOW_DAYS days are read OLDEST first, every request
            # carrying ``begin`` and ``end``, so the page cap is per (window, instType,
            # endpoint) and not spent on the newest bills of the whole range. A
            # window's bills join the result only when every instType and endpoint of
            # that window finished: on a deadline or a cap breach the in-progress
            # window is dropped and the walk STOPS, so the result is a contiguous
            # oldest prefix of whole UTC days.
            all_bills: list[dict[str, Any]] = []
            # Phase 264 D-02: the transfer bills of every window that completed (opt-in).
            _okx_transfer_rows: list[dict[str, Any]] = []

            _okx_day_ms = 86_400_000
            _okx_now_ms = _now_ms()
            _okx_window_ms = OKX_BILLS_WINDOW_DAYS * _okx_day_ms
            _okx_reach_ms = _okx_now_ms - OKX_BILLS_REACH_DAYS * _okx_day_ms
            _okx_start_raw = _okx_reach_ms
            if since_ms:
                if since_ms >= _okx_reach_ms:
                    _okx_start_raw = since_ms
                else:
                    logger.info(
                        "OKX: since_ms is %d days older than the %d-day bills reach; "
                        "the walk starts at the reach",
                        (_okx_reach_ms - since_ms) // _okx_day_ms, OKX_BILLS_REACH_DAYS,
                    )
            _okx_window_start = _okx_start_raw - _okx_start_raw % _okx_day_ms
            # /account/bills serves the last 7 days; an older instant is read from the archive.
            _okx_live_floor_ms = (
                _okx_now_ms - _okx_now_ms % _okx_day_ms
                - (OKX_LIVE_BILLS_DAYS - 1) * _okx_day_ms
            )

            while _okx_window_start < _okx_now_ms:
                _okx_window_end = min(_okx_window_start + _okx_window_ms, _okx_now_ms)
                _okx_window_bills: list[dict[str, Any]] = []
                _okx_outcome: Literal["complete", "cap", "deadline"] = "complete"
                _okx_stop_inst = ""
                for inst_type in ["SWAP", "FUTURES", "SPOT", "MARGIN"]:
                    _okx_routes: list[tuple[str, int]] = []
                    if _okx_window_end > _okx_live_floor_ms:
                        _okx_routes.append(("private_get_account_bills", OKX_BILLS_PAGE_CAP))
                    if _okx_window_start < _okx_live_floor_ms:
                        _okx_routes.append(
                            ("private_get_account_bills_archive", OKX_ARCHIVE_PAGE_CAP)
                        )
                    for _okx_method, _okx_cap in _okx_routes:
                        _okx_rows, _okx_outcome = await _okx_bills_window_read(
                            exchange, _okx_method, inst_type,
                            _okx_window_start, _okx_window_end, _okx_cap, _read_deadline,
                        )
                        _okx_window_bills.extend(_okx_rows)
                        if _okx_outcome != "complete":
                            break
                    if _okx_outcome != "complete":
                        _okx_stop_inst = inst_type
                        break
                # Phase 264 D-02: the same routes once more by bill type, no instType. The rows join
                # the walk's transfer list only when the window completes, exactly as the instType
                # rows join ``all_bills``; a cap or deadline here stops the walk with the same flag.
                _okx_window_transfers: list[dict[str, Any]] = []
                if okx_transfers and _okx_outcome == "complete":
                    _okx_typed_routes: list[tuple[str, int, str]] = []
                    if _okx_window_end > _okx_live_floor_ms:
                        _okx_typed_routes.append(
                            ("private_get_account_bills", OKX_BILLS_PAGE_CAP, "bills")
                        )
                    if _okx_window_start < _okx_live_floor_ms:
                        _okx_typed_routes.append(
                            (
                                "private_get_account_bills_archive",
                                OKX_ARCHIVE_PAGE_CAP,
                                "bills_archive",
                            )
                        )
                    for _okx_method, _okx_cap, _okx_served_by in _okx_typed_routes:
                        _okx_rows, _okx_outcome = await _okx_bills_window_read(
                            exchange, _okx_method, "",
                            _okx_window_start, _okx_window_end, _okx_cap, _read_deadline,
                            bill_type_filter=OKX_TRANSFER_BILL_TYPE,
                        )
                        _okx_window_transfers.extend(
                            {**_okx_row, "_served_by": _okx_served_by} for _okx_row in _okx_rows
                        )
                        if _okx_outcome != "complete":
                            _okx_stop_inst = "type " + OKX_TRANSFER_BILL_TYPE
                            break
                if _okx_outcome != "complete":
                    _okx_window_label = (
                        f"{_okx_utc_date(_okx_window_start)}..{_okx_utc_date(_okx_window_end)}"
                    )
                    if _okx_outcome == "deadline":
                        logger.warning(
                            "OKX: read deadline (%.0fs) passed in window %s (%s) — "
                            "returning the %d bills of the earlier whole windows only",
                            read_deadline_s, _okx_window_label, _okx_stop_inst, len(all_bills),
                        )
                        _record_dq_flag("daily_pnl_deadline_okx", True)
                    else:
                        logger.warning(
                            "OKX: bills page cap hit in window %s (%s) — the window is "
                            "dropped and the walk stops; daily_pnl is truncated",
                            _okx_window_label, _okx_stop_inst,
                        )
                        _record_dq_flag("daily_pnl_truncated_okx", True)
                    break
                all_bills.extend(_okx_window_bills)
                _okx_transfer_rows.extend(_okx_window_transfers)
                _okx_window_start = _okx_window_end

            if okx_transfers:
                # Dedupe by billId (a straddling window reads both endpoints); where both served
                # one bill the 7-day endpoint's copy is kept, whose ``balChg`` the docs word as an
                # amount "in the currency specified by the ccy field". A row with no billId is kept
                # as it is (the classifier refuses it by name).
                _okx_transfers_kept: dict[str, dict[str, Any]] = {}
                _okx_transfers_unkeyed: list[dict[str, Any]] = []
                for _okx_row in _okx_transfer_rows:
                    _okx_tid = _okx_row.get("billId", "")
                    if not _okx_tid:
                        _okx_transfers_unkeyed.append(_okx_row)
                        continue
                    _okx_seen = _okx_transfers_kept.get(_okx_tid)
                    if _okx_seen is None or (
                        _okx_seen["_served_by"] != "bills" and _okx_row["_served_by"] == "bills"
                    ):
                        _okx_transfers_kept[_okx_tid] = _okx_row
                _LAST_OKX_TRANSFER_READ.set(
                    tuple(_okx_transfers_kept.values()) + tuple(_okx_transfers_unkeyed)
                )

            # Deduplicate by billId (a straddling window reads both endpoints).
            merged_bills = all_bills
            seen_ids: set[str] = set()
            unique_bills: list[dict[str, Any]] = []
            for bill in merged_bills:
                bid = bill.get("billId", "")
                if bid and bid not in seen_ids:
                    seen_ids.add(bid)
                    unique_bills.append(bill)
                elif not bid:
                    logger.warning("OKX bill missing billId, cannot deduplicate: %s", bill.get("ts", "unknown"))
                    unique_bills.append(bill)
            all_bills = unique_bills
            _LAST_OKX_COIN_TRADES.set(_okx_coin_trades(all_bills))

            logger.info(
                "OKX total: %d bills (%d after dedup)",
                len(merged_bills), len(all_bills),
            )

            # Aggregate bills into daily PnL
            from collections import defaultdict
            daily_totals: dict[str, float] = defaultdict(float)

            # Audit-2026-05-07 C-0319 — funding-fee bills (type=8) flow into a
            # separate ``funding_fees`` table via services.funding_fetch. Pre-
            # fix, this aggregator summed every bill regardless of ``type``,
            # so OKX/Bybit perps double-counted funding once in ``daily_pnl``
            # (consumed by transforms.py → Sharpe / equity curve) and once in
            # ``positions.funding_pnl``. Mirror the Binance ``incomeType``
            # filter cutover (Sprint 5.6) by dropping type=='8' here.
            _OKX_FUNDING_BILL_TYPE = "8"
            _okx_funding_bills_dropped = 0
            _okx_non_usd_census: Counter[str] = Counter()
            # Phase 256: the counted coin bills (code, UTC day or None, signed pnl + fee in the
            # coin) and whether any counted bill has a blank/malformed code. Kept ONLY so a
            # caller-supplied ``unit_switch`` resolver can book a switched coin; they never reach
            # ``daily_totals`` (T-256-08).
            _okx_coin_bills: list[tuple[str, str | None, float]] = []
            _okx_coin_code_unusable = False
            for bill in all_bills:
                bill_type = str(bill.get("type", "")).strip()
                if bill_type == _OKX_FUNDING_BILL_TYPE:
                    _okx_funding_bills_dropped += 1
                    continue
                # NEW-C13-09: use _finite_float to reject NaN/Inf strings that
                # bare float() would silently accept, poisoning daily_totals
                # and every downstream metric (equity curve, Sharpe, CAGR).
                _pnl_raw = _finite_float(bill.get("pnl", 0), label="OKX bill pnl")
                _fee_raw = _finite_float(bill.get("fee", 0), label="OKX bill fee")
                if _pnl_raw is None or _fee_raw is None:
                    logger.warning(
                        "OKX bill dropped: non-finite pnl=%r or fee=%r "
                        "(billId=%s)",
                        bill.get("pnl"), bill.get("fee"), bill.get("billId"),
                    )
                    _record_dq_flag("daily_pnl_malformed_okx", True)
                    continue
                pnl_val = _pnl_raw + _fee_raw
                # Phase 232 VREAD-06: a nonzero amount in a currency that is not a stable
                # coin is never summed into USDT daily P&L at face value; a blank or missing
                # ``ccy`` counts as not stable. A zero amount contributes 0 at any rate. The
                # check sits after the type-8 drop and after the finite parse on purpose: a
                # funding bill in BTC never refuses, and a non-finite amount keeps the
                # malformed path above (a data-quality flag, not a refusal, D-12).
                _ccy = str(bill.get("ccy") or "")
                if pnl_val != 0.0 and not is_stable_value(_ccy):
                    _okx_non_usd_census[
                        _ccy if _OKX_CCY_CODE_RE.match(_ccy)
                        else ("blank" if not _ccy else "malformed")
                    ] += 1
                    if _OKX_CCY_CODE_RE.fullmatch(_ccy):
                        _okx_coin_bills.append(
                            (_ccy.upper(), _okx_bill_utc_day(bill.get("ts", "")), pnl_val)
                        )
                    else:
                        _okx_coin_code_unusable = True
                    continue
                ts_raw = bill.get("ts", "")
                if ts_raw and ts_raw.isdigit():
                    dt = datetime.fromtimestamp(int(ts_raw) / 1000, tz=timezone.utc)
                    day_key = dt.strftime("%Y-%m-%d")
                    daily_totals[day_key] += pnl_val
                else:
                    # PR #181 take-2 silent-failure-hunter HIGH F4: pre-take2,
                    # this guard had no else branch — bills with empty or
                    # non-digit ts were silently dropped. A schema drift
                    # (OKX returning ISO strings, leading whitespace, exponent
                    # notation) would lose every bill from a page with no
                    # operator signal. Mirror the Binance/Bybit fetch_daily_pnl
                    # WARNING severity for cross-exchange triage consistency.
                    logger.warning(
                        "OKX bill dropped: unparseable ts=%r (billId=%s, billType=%s)",
                        ts_raw, bill.get("billId"), bill.get("billType"),
                    )
                    _record_dq_flag("daily_pnl_malformed_okx", True)

            # Phase 256 OKXUNITSWITCH: ONLY a caller that passed a resolver (the derive) may have a
            # switched coin's bills booked as coin instead of refused; a blank or malformed code
            # never reaches the resolver. Every other caller (``unit_switch`` None) falls straight
            # to the refusal below, byte-identical to before.
            if (
                _okx_non_usd_census
                and unit_switch is not None
                and not _okx_coin_code_unusable
                and await _okx_book_switched_coin(unit_switch, _okx_coin_bills, daily_totals)
            ):
                _okx_non_usd_census.clear()

            if _okx_non_usd_census:
                # Phase 232 VREAD-06: one non-USD bill refuses EVERY day of the read (the same
                # history fails the same way on the next tick: a permanent class). The flag
                # value is the boolean True; the venue's currency codes go to this log line
                # only, by count, after the regex above (T-232-09).
                _record_dq_flag("daily_pnl_non_usd_okx", True)
                logger.warning(
                    "OKX daily P&L refused: bills in a currency that is not a stable coin "
                    "(census=%s, bills=%d)",
                    dict(_okx_non_usd_census), sum(_okx_non_usd_census.values()),
                )
                return []

            logger.info(
                "OKX: %d bills aggregated to %d daily PnL entries "
                "(%d funding-fee bills excluded — see services.funding_fetch)",
                len(all_bills), len(daily_totals), _okx_funding_bills_dropped,
            )

            for day, pnl in sorted(daily_totals.items()):
                daily_pnl.append({
                    "exchange": "okx",
                    "symbol": "PORTFOLIO",
                    "side": "buy" if pnl >= 0 else "sell",
                    "price": abs(pnl),
                    "quantity": 1,
                    "fee": 0,
                    "fee_currency": "USDT",
                    "timestamp": f"{day}T00:00:00+00:00",
                    "order_type": "daily_pnl",
                })

        elif exchange.id == "binance":
            # Binance: fetch income history (futures P&L)
            try:
                # Phase 274 BINANCEINCOME: ``fapiprivate_get_income`` is the snake_case name
                # ccxt 4.5.89 generates (the mixed-case spelling does not exist there, so the
                # read used to fall to BTC/USDT spot trades on every key). With ``since_ms``
                # None the venue would serve its last 7 days as one page, so the read is a
                # window walk from the shared reach start; a caller ``since_ms`` older than the
                # reach is clamped to it and a newer one is kept, aligned to its UTC day.
                _binance_now_ms = _now_ms()
                _binance_walk_start = binance_income_walk_start_ms(_binance_now_ms, since_ms)
                if since_ms is not None and _binance_walk_start > since_ms:
                    logger.info(
                        "Binance: since_ms is %d days older than the %d-day income reach; "
                        "the walk starts at the reach",
                        (_binance_walk_start - since_ms) // 86_400_000, BINANCE_INCOME_REACH_DAYS,
                    )
                income = await walk_binance_income(
                    exchange.fapiprivate_get_income,
                    income_types=("REALIZED_PNL", "COMMISSION"),
                    start_ms=_binance_walk_start,
                    now_ms=_binance_now_ms,
                    deadline=_read_deadline,
                    monotonic=_monotonic,
                )
                # Rows join ``daily_pnl`` only from a walk that returned (T-274-08): a failure
                # mid-walk must never leave income rows beside the spot-fallback rows. A non-USD
                # row refuses the whole read; ``return []`` sits inside the branch's ``try``, so
                # neither the generic handler nor the spot fallback runs.
                _binance_records = _binance_income_to_daily_pnl(income)
                if _binance_records is None:
                    return []
                daily_pnl.extend(_binance_records)
            except BinanceIncomeCeilingExceeded as exc:
                # Phase 274 (CONTEXT settled [Rate limits] and [Truncation token]): a ceiling is
                # a RuntimeError, so it MUST be caught before the generic handler or every
                # truncated read would fall to BTC/USDT spot trades. OKX parity (VREAD-07): the
                # contiguous oldest prefix of whole completed windows is returned and the flag is
                # the refusal; a caller re-reading from the newest returned day completes the range.
                logger.warning(
                    "Binance: income walk stopped at its ceiling (%s) - returning the %d rows of "
                    "the earlier whole windows only; daily_pnl is truncated",
                    exc.reason, len(exc.completed_rows),
                )
                _record_dq_flag("daily_pnl_truncated_binance", True)
                _binance_records = _binance_income_to_daily_pnl(exc.completed_rows)
                if _binance_records is None:
                    return []
                daily_pnl.extend(_binance_records)
            except BinanceIncomeDeadlineReached as exc:
                logger.warning(
                    "Binance: read deadline (%.0fs) passed - returning the %d rows of the "
                    "earlier whole windows only",
                    read_deadline_s if read_deadline_s is not None else 0.0,
                    len(exc.completed_rows),
                )
                _record_dq_flag("daily_pnl_deadline_binance", True)
                _binance_records = _binance_income_to_daily_pnl(exc.completed_rows)
                if _binance_records is None:
                    return []
                daily_pnl.extend(_binance_records)
            except ccxt.OperationFailed:
                # Phase 274 (CONTEXT settled [Rate limits]; review WR-02 / SF-M2): the walk
                # multiplies the request count (26 to 266 requests), so a transient failure
                # mid-walk must reach the OUTER handler as ``daily_pnl_fetch_error`` plus its
                # class, which the derive defers as transient, as it does for OKX and Bybit.
                # ``OperationFailed`` is ccxt's "retry this" base (ccxt 4.5.89): ``NetworkError``
                # (RequestTimeout, ExchangeNotAvailable, RateLimitExceeded, DDoSProtection) is one
                # child, and Binance's -1000, -1001 and -1006 "try again" codes map to
                # ``OperationFailed`` itself, so a ``NetworkError`` re-raise would send those to the
                # permanent income-fallback refusal. The permanent
                # ``daily_pnl_binance_income_fallback`` refusal is reserved for the endpoint
                # failing, and no spot fallback runs on a transient failure.
                raise
            except Exception as exc:  # noqa: BLE001
                # fail-soft fallback: keep the spot-trades fallback so the
                # parent sync never aborts on Binance futures-income drift,
                # but log the underlying error so operators can spot a
                # systemic regression (Binance schema change, auth failure
                # masquerading as futures-permission denial) instead of
                # only seeing "BTC spot fallback fired" in the data.
                # PR #181 take-2 security F7: ccxt's network-class exceptions
                # for Binance signed requests embed the request URL in
                # str(exc) — that URL ends with `&signature=<HMAC-SHA256>`.
                # Scrub the exception message through scrub_freeform_string
                # before logging so the HMAC signature is replaced with the
                # REDACTED token. The exc_info=True traceback's first line
                # also includes str(exc), so we hand the scrubbed message
                # via the format-arg (str(exc)) AND set exc_class so
                # operators still get the exception type for triage. The
                # raw `exc` object is no longer interpolated.
                exc_class = type(exc).__name__
                scrubbed_msg = scrub_freeform_string(str(exc))
                logger.warning(
                    "Binance futures-income failed (falling back to BTC spot trades), exc_class=%s, scrubbed=%s",
                    exc_class, scrubbed_msg,
                )
                # NEW-C13-06: stamp a DQ flag so the admin health card shows
                # that daily PnL is incomplete (BTC/USDT spot only, not full
                # futures income). A persistent futures-permission/schema-drift
                # failure silently mis-stated every Binance strategy before.
                _record_dq_flag("daily_pnl_binance_income_fallback", True)
                # Fallback: fetch spot trades for BTC only
                trades = await exchange.fetch_my_trades("BTC/USDT", since=since_ms, limit=1000)
                for t in trades:
                    daily_pnl.append({
                        "exchange": "binance", "symbol": t["symbol"],
                        "side": t["side"], "price": t["price"],
                        "quantity": t["amount"],
                        "fee": t.get("fee", {}).get("cost"),
                        "fee_currency": t.get("fee", {}).get("currency"),
                        "timestamp": t["datetime"], "order_type": t.get("type"),
                    })

        elif exchange.id == "bybit":
            # Bybit: fetch closed PnL.
            # audit-2026-05-07 silent-failure sweep: the previous bare
            # `except: pass` here wrapped BOTH the Bybit RPC and the
            # timestamp ISO-conversion loop. Two distinct failure modes
            # collapsed into one silent surface:
            #   (a) RPC raised — bybit daily_pnl silently missing,
            #       caller could not distinguish "no closed positions" from
            #       "Bybit blip / auth failure / network".
            #   (b) ISO conversion raised on a malformed createdTime —
            #       timestamps stayed as digit-strings or empty, and the
            #       downstream `datetime.fromisoformat` consumer raised
            #       another layer up with NO context about why.
            # Both are now logged at WARNING. We deliberately keep the
            # call best-effort (no re-raise) because fetch_daily_pnl is
            # a fire-and-forget enrichment path — its failure must not
            # abort the parent sync. But the silent surface is gone.
            # fail-soft: best-effort enrichment, but log the failure mode.
            #
            # Audit-2026-05-07 C-0319 (Bybit cutover) — Bybit's
            # ``position_closed_pnl`` endpoint returns ``closedPnl`` as a
            # COMBINED cashflow per Bybit's own help-center formula:
            #
            #     closedPnl = positionPnl - openFee - closeFee - sumFunding
            #
            # where ``positionPnl = (cumExitValue - cumEntryValue)`` for a
            # long-side closure (``side="Sell"`` on the closing leg) and
            # ``(cumEntryValue - cumExitValue)`` for a short-side closure
            # (``side="Buy"`` on the closing leg). Source:
            # https://www.bybit.com/en/help-center/article/Profit-Loss-calculations-USDT-Contract
            #
            # Pre-cutover, we shipped ``closedPnl`` as-is into ``daily_pnl``
            # AND ingested funding cashflow separately into ``funding_fees
            # → positions.funding_pnl``. The dashboard's
            # "Total ROI (incl. funding)" then summed ``realized_pnl +
            # funding_pnl`` and double-counted funding (subtracted in
            # ``closedPnl`` AND added in ``funding_pnl``).
            #
            # Bybit V5 exposes no clean "realized PnL excluding funding"
            # endpoint: ``/v5/execution/list`` has no ``execPnl`` /
            # ``closedPnl`` field per the V5 docs (only price/qty/fee), and
            # ``/v5/position/list`` is a current-snapshot endpoint, not a
            # historical PnL stream. So the cutover is a pure
            # post-processing reconstruction from fields the closed-pnl
            # response already returns:
            #
            #     realized_pnl_ex_funding
            #         = closedPnl + sumFunding
            #         = positionPnl - openFee - closeFee
            #         = ±(cumExitValue - cumEntryValue) - openFee - closeFee
            #
            # This matches the OKX cutover's contract (drop ``type=8``
            # funding bills) — both branches now feed ``daily_pnl`` a
            # funding-EXCLUDED realized-PnL series, leaving the funding
            # cashflow ingestion in ``services.funding_fetch`` as the
            # SINGLE source of truth for the funding component of total
            # economic P&L. The ``bybit_daily_pnl_includes_funding`` DQ
            # flag is therefore retired.
            try:
                # Audit-2026-05-21 Bybit dogfood report — the previous call
                # was `{"category": "linear", "limit": 200}` with no startTime
                # and no pagination cursor. Per Bybit V5 docs for
                # /v5/position/closed-pnl: "If startTime is not passed, only
                # return last 7 days data" AND "the maximum interval between
                # startTime and endTime is 7 days". So the old shape ALWAYS
                # truncated history to the last 7 calendar days, capping new
                # strategies at the GATE_INSUFFICIENT_DAYS boundary regardless
                # of how much history the account actually had. The fix:
                #
                # 1. If no checkpoint (since_ms=None), default to 365 days
                #    back so a brand-new key on a 1-year-old account verifies.
                #    Bybit supports queries up to 2 years; 365 days is a
                #    pragmatic ceiling that bounds API calls (52 windows
                #    instead of 104) while covering realistic strategy
                #    histories.
                # 2. Walk the [start, now] interval in 7-day windows
                #    (Bybit's hard cap per request) and paginate each window
                #    via nextPageCursor.
                # 3. Surface the dropped 7-day records into the existing
                #    bybit_daily_totals aggregator unchanged.
                if since_ms is None:
                    start_ms = int(
                        (
                            datetime.now(timezone.utc)
                            - timedelta(days=BYBIT_DAILY_PNL_LOOKBACK_DAYS)
                        ).timestamp() * 1000
                    )
                else:
                    start_ms = since_ms
                now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
                BYBIT_PNL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000  # 7-day max per request

                items: list[dict[str, Any]] = []
                window_start = start_ms
                _bybit_cap_hit = False
                _bybit_deadline_hit = False
                while window_start < now_ms and not _bybit_deadline_hit:
                    window_end = min(window_start + BYBIT_PNL_WINDOW_MS, now_ms)
                    cursor = ""
                    for _page in range(BYBIT_PNL_PAGE_CAP):
                        if _monotonic() >= _read_deadline:
                            _bybit_deadline_hit = True
                            break
                        bybit_params: dict[str, Any] = {
                            "category": "linear",
                            "limit": BYBIT_CLOSED_PNL_LIMIT,
                            "startTime": str(window_start),
                            "endTime": str(window_end),
                        }
                        if cursor:
                            bybit_params["cursor"] = cursor
                        page_result = await exchange.private_get_v5_position_closed_pnl(bybit_params)
                        page_items = (
                            page_result.get("result", {}).get("list", [])
                        )
                        if not page_items:
                            break
                        items.extend(page_items)
                        next_cursor = (
                            page_result.get("result", {}).get("nextPageCursor", "")
                        )
                        if not next_cursor or next_cursor == cursor:
                            break
                        cursor = next_cursor
                        # NEW-C13-05: detect page cap exhaustion within window
                        if _page == BYBIT_PNL_PAGE_CAP - 1:
                            _bybit_cap_hit = True
                    window_start = window_end + 1
                if _bybit_cap_hit:
                    logger.warning(
                        "Bybit: per-window page cap (%d) hit — daily_pnl "
                        "may be truncated",
                        BYBIT_PNL_PAGE_CAP,
                    )
                    _record_dq_flag("daily_pnl_truncated_bybit", True)
                if _bybit_deadline_hit:
                    logger.warning(
                        "Bybit: read deadline (%.0fs) passed — daily_pnl "
                        "truncated after %d closed-pnl rows",
                        read_deadline_s, len(items),
                    )
                    _record_dq_flag("daily_pnl_deadline_bybit", True)

                # Defensive dedup: pagination boundaries can occasionally
                # echo the same closure across two adjacent windows when
                # createdTime lands on a window edge millisecond (Bybit's
                # startTime/endTime use closed intervals on at least one
                # side). Mirrors the OKX billId dedup pattern at line ~745.
                # Key on (symbol, createdTime) — createdTime is in ms, so
                # collisions are rare; a real collision would imply two
                # closures of the same symbol within the same millisecond,
                # which we drop one of in exchange for the much more
                # common pagination-edge duplicate.
                _seen_bybit_keys: set[tuple[str, str]] = set()
                _deduped_items: list[dict[str, Any]] = []
                for _item in items:
                    _key = (
                        str(_item.get("symbol", "")),
                        str(_item.get("createdTime", "")),
                    )
                    if _key in _seen_bybit_keys:
                        continue
                    _seen_bybit_keys.add(_key)
                    _deduped_items.append(_item)
                items = _deduped_items

                # Aggregate by UTC day, mirroring the OKX branch shape:
                # daily_pnl is a list of one (exchange, day) row per day,
                # not one row per position closure. Aggregation moves
                # downstream transforms onto a single contract.
                from collections import defaultdict
                bybit_daily_totals: dict[str, float] = defaultdict(float)
                _bybit_rows_dropped_unparseable_ts = 0

                # Build a list of (day_key, realized_ex_funding) pairs in
                # a pure pass. Raise on any per-item math failure (the
                # outer except logs the WARNING and discards the partial
                # accumulation — atomicity preserved).
                for item in items:
                    # Reconstruct position-level PnL from entry/exit
                    # value + fees. closedPnl alone is not enough because
                    # it bakes funding into the number; we want the
                    # funding-free realized PnL.
                    cum_entry = _finite_float(
                        item.get("cumEntryValue", 0),
                        label="Bybit cumEntryValue",
                    )
                    cum_exit = _finite_float(
                        item.get("cumExitValue", 0),
                        label="Bybit cumExitValue",
                    )
                    open_fee = _finite_float(
                        item.get("openFee", 0),
                        label="Bybit openFee",
                    )
                    close_fee = _finite_float(
                        item.get("closeFee", 0),
                        label="Bybit closeFee",
                    )
                    if (
                        cum_entry is None
                        or cum_exit is None
                        or open_fee is None
                        or close_fee is None
                    ):
                        # Schema drift on a single row must not poison
                        # the whole batch. Skip and continue; the outer
                        # WARNING path is reserved for genuine API
                        # failures, not per-row finite-validation.
                        logger.warning(
                            "Bybit closed_pnl row dropped: non-finite "
                            "cumEntryValue=%r / cumExitValue=%r / "
                            "openFee=%r / closeFee=%r (symbol=%s)",
                            item.get("cumEntryValue"),
                            item.get("cumExitValue"),
                            item.get("openFee"),
                            item.get("closeFee"),
                            item.get("symbol"),
                        )
                        _record_dq_flag("daily_pnl_malformed_bybit", True)
                        continue
                    # Bybit's ``side`` on a closed-pnl row is the side of
                    # the CLOSING order. ``Sell`` closes a long position
                    # (positionPnl = exit - entry); ``Buy`` closes a
                    # short position (positionPnl = entry - exit). The
                    # default falls back to long-side semantics for any
                    # unexpected case-variant; both directions converge
                    # to the same magnitude when entry == exit.
                    side = str(item.get("side", "")).strip().lower()
                    if side == "buy":
                        position_pnl = cum_entry - cum_exit
                    else:
                        position_pnl = cum_exit - cum_entry
                    realized_ex_funding = (
                        position_pnl - open_fee - close_fee
                    )

                    ts_raw = item.get("createdTime", "")
                    if ts_raw and str(ts_raw).isdigit():
                        # Atomic per-item: the int->fromtimestamp call
                        # may overflow on a malformed createdTime; let
                        # the outer except log the WARNING and discard
                        # any partial accumulation.
                        dt = datetime.fromtimestamp(
                            int(ts_raw) / 1000, tz=timezone.utc
                        )
                        day_key = dt.strftime("%Y-%m-%d")
                        bybit_daily_totals[day_key] += realized_ex_funding
                    else:
                        _bybit_rows_dropped_unparseable_ts += 1
                        logger.warning(
                            "Bybit closed_pnl row dropped: unparseable "
                            "createdTime=%r (symbol=%s)",
                            ts_raw, item.get("symbol"),
                        )
                        _record_dq_flag("daily_pnl_malformed_bybit", True)

                # Build the daily_pnl rows in the SAME shape the OKX +
                # Binance branches use: one row per (exchange, day) with
                # `price = abs(daily_total)` and `side` encoding sign.
                # Build into a fresh list and extend on full success to
                # preserve the F5 atomic-conversion contract.
                converted_rows: list[dict[str, Any]] = []
                for day, pnl in sorted(bybit_daily_totals.items()):
                    converted_rows.append({
                        "exchange": "bybit",
                        "symbol": "PORTFOLIO",
                        "side": "buy" if pnl >= 0 else "sell",
                        "price": abs(pnl),
                        "quantity": 1,
                        "fee": 0,
                        "fee_currency": "USDT",
                        "timestamp": f"{day}T00:00:00+00:00",
                        "order_type": "daily_pnl",
                    })
                logger.info(
                    "Bybit: %d closed-pnl rows aggregated to %d daily "
                    "PnL entries (funding excluded — reconstructed from "
                    "cumEntryValue/cumExitValue - fees; "
                    "%d rows dropped for unparseable createdTime)",
                    len(items), len(converted_rows),
                    _bybit_rows_dropped_unparseable_ts,
                )
                daily_pnl.extend(converted_rows)
            except ccxt.RateLimitExceeded:
                # silent-failure/F-05: re-raise, but the OUTER handler swallows a Bybit
                # rate limit, so it reaches the caller only as the
                # ``daily_pnl_fetch_error_class`` flag that ``daily_pnl_read_verdict`` reads
                # (186-RESEARCH, measured); it is NOT propagated to a _stamp_429 path.
                raise
            except Exception as exc:  # noqa: BLE001
                # silent-failure/F-05: use scrub_freeform_string and drop
                # exc_info=True — passing exc_info embeds the full exception
                # string including &signature=<HMAC-SHA256> from ccxt URLs
                # (NEW-C13-10). The outer handler already covers propagated
                # errors; this inner handler covers per-window math errors.
                logger.warning(
                    "Bybit closed_pnl fetch / ISO-conversion failed: "
                    "exc_class=%s scrubbed=%s",
                    type(exc).__name__, scrub_freeform_string(str(exc)),
                )
                # 164.5.1.4 SYNCCURSOR round-2 WR-01 — STAMP THE DQ FLAG HERE,
                # BECAUSE THE OUTER HANDLER NEVER RUNS FOR THIS BRANCH.
                #
                # The comment above says "the outer handler already covers
                # propagated errors". Nothing propagates: this handler swallows
                # everything except `RateLimitExceeded`, so `fetch_daily_pnl`
                # returns `[]` with NO `daily_pnl_fetch_error` set. MEASURED
                # against the real function, one venue-level NetworkError each:
                #
                #     okx      rows=0 daily_pnl_fetch_error=True
                #     binance  rows=0 daily_pnl_fetch_error=True
                #     bybit    rows=0 daily_pnl_fetch_error=False
                #
                # ⛔ WHY IT IS A DATA-INTEGRITY DEFECT AND NOT A LOGGING ONE.
                # The cron sync reads this flag as `fetch_degraded`. On Bybit a
                # 502 therefore presents as "the venue genuinely had nothing":
                # `fetch_degraded` is False, `not trades` is True, and EVERY
                # held per-strategy marker on that key advances to now — the
                # same permanent loss of the outstanding window the marker
                # exists to preserve, arriving by another road, on a venue the
                # cron path syncs.
                #
                # ⚠️ `_LAST_DQ_FLAGS` is reset at this function's entry seam, so
                # stamping here cannot leak into another caller's view.
                # `RateLimitExceeded` keeps re-raising above, unchanged, so the
                # `_stamp_429` path is untouched.
                _record_dq_flag("daily_pnl_fetch_error", True)
                _record_dq_flag("daily_pnl_fetch_error_class", type(exc).__name__)

        else:
            # 167.1.2.2.2 PR-B round 1 (ME-01): a venue with no branch used to fall
            # straight through to `return daily_pnl` with an EMPTY list and no
            # flag, indistinguishable from an account that simply had nothing to
            # report. Fail CLOSED: the error flag is what every caller already
            # reads as "do not treat this as a complete, idle window", and the
            # specific flag names the cause.
            logger.warning(
                "fetch_daily_pnl: no daily-PnL branch for exchange %r — returning "
                "an empty series flagged as a fetch error, not as an idle window",
                getattr(exchange, "id", None),
            )
            _record_dq_flag("daily_pnl_fetch_error", True)
            _record_dq_flag("daily_pnl_unsupported_venue", True)

    except Exception as e:
        # NEW-C13-07: stamp a DQ flag before returning the partial series.
        # Pre-fix the caller couldn't distinguish "little PnL" from "crashed
        # halfway" — the partial daily_pnl was treated as complete.
        # NEW-C13-10: ccxt signed requests embed &signature=<HMAC> in str(e).
        logger.error(
            "fetch_daily_pnl failed: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        _record_dq_flag("daily_pnl_fetch_error", True)
        # 167.1.2.2.2 PR-B round 1 SFH-H1: the exception CLASS NAME only, so the
        # cron envelope can say WHAT crashed. Never the message: a ccxt message
        # can carry a signed request URL.
        _record_dq_flag("daily_pnl_fetch_error_class", type(e).__name__)

    return daily_pnl


async def _fetch_raw_trades_deribit(
    exchange: ccxt.Exchange,
    since_ms: int | None,
) -> list[dict[str, Any]]:
    """Deribit fill fetch — the SECONDARY trades axis (P70 70-04, DRB-04).

    Execution detail via the id-cursor ``private/get_user_trades_by_currency``
    endpoint; this is NOT the returns source (realized returns come from the
    txn-log ledger, 70-03/70-05). Thin delegate to
    ``deribit_ingest.fetch_deribit_fills`` (imported at call time so the
    ingestion module's I/O primitives stay monkeypatchable). Each fill carries
    ``exchange_fill_id = trade_id`` so ``diff_strategy_fills`` dedups on
    (exchange, exchange_fill_id) and overlap re-fetch is idempotent.
    """
    from services.deribit_ingest import fetch_deribit_fills

    return await fetch_deribit_fills(exchange, since_ms)


async def fetch_raw_trades(
    exchange: ccxt.Exchange,
    strategy_id: str,
    supabase: Client,
    since_ms: int | None = None,
    *,
    read_deadline_s: float = BINANCE_FILLS_READ_DEADLINE_S,
) -> list[dict[str, Any]]:
    """Fetch raw fill-level trades from the exchange.

    Returns a list of dicts normalized to the trades table schema with
    is_fill=True. Overlap window: subtracts 1 hour from since_ms for
    late-arriving fills; dedup is handled by the DB partial unique index.
    ``read_deadline_s`` bounds the Binance and Bybit fills reads; OKX and Deribit ignore it. A
    Bybit read past it raises ``BybitTradeWindowIncomplete("deadline")`` (Phase 255 WR-01).
    """
    from services.db import db_execute

    fills: list[dict[str, Any]] = []

    # Audit-2026-05-07 C-0225 / M-0663 / H-0670 — reset the per-task DQ
    # buffer at the entry seam so callers can read the flags accumulated
    # by THIS sync only, never a stale value from a prior call on the
    # same asyncio task. ``get_and_clear_last_dq_flags`` is the read-and-
    # reset surface; this reset is the write-side defense-in-depth.
    _LAST_DQ_FLAGS.set({})

    # Apply overlap window for late-arriving fills (see OVERLAP_WINDOW_MS).
    effective_since = None
    if since_ms is not None:
        effective_since = since_ms - OVERLAP_WINDOW_MS

    try:
        if exchange.id == "binance":
            fills = await _fetch_raw_trades_binance(
                exchange, strategy_id, supabase, effective_since,
                pre_overlap_seed_ms=since_ms,
                read_deadline_s=read_deadline_s,
            )
        elif exchange.id == "okx":
            fills = await _fetch_raw_trades_okx(exchange, effective_since)
        elif exchange.id == "bybit":
            fills = await _fetch_raw_trades_bybit(
                exchange, effective_since, read_deadline_s=read_deadline_s
            )
        elif exchange.id == "deribit":
            fills = await _fetch_raw_trades_deribit(exchange, effective_since)
        else:
            logger.warning("fetch_raw_trades: unsupported exchange %s", exchange.id)
    except Exception as e:
        # NEW-C13-10: scrub before logging — ccxt signed requests embed
        # &signature=<HMAC-SHA256> in str(e) on NetworkError/AuthError.
        logger.error(
            "fetch_raw_trades failed for %s: exc_class=%s scrubbed=%s",
            exchange.id, type(e).__name__, scrub_freeform_string(str(e)),
        )
        raise

    logger.info(
        "fetch_raw_trades: %d fills from %s for strategy %s",
        len(fills), exchange.id, strategy_id,
    )
    return fills


async def _fetch_raw_trades_binance(
    exchange: ccxt.Exchange,
    strategy_id: str,
    supabase: Client,
    since_ms: int | None,
    *,
    pre_overlap_seed_ms: int | None = None,
    read_deadline_s: float = BINANCE_FILLS_READ_DEADLINE_S,
) -> list[dict[str, Any]]:
    """Binance: per-symbol iteration using fetch_my_trades.

    Phase 250 BINANCEFILLS: each symbol walks since-aligned windows oldest first, from its
    start to ``read_now`` (one ``_now_ms()`` for the read). Every request carries
    ``params={"until": window_end}``; a window spans ``window - 1`` ms, ``window`` being 7
    days (linear, inverse) or 24 hours (a spot-resolved name), and is paged with
    ``limit=BINANCE_FILLS_PAGE_LIMIT``. No seed walks from ``BINANCE_FILLS_REACH_DAYS`` back;
    an older seed starts there and records the non-holding ``binance_fills_reach_clamped``.
    A row outside its window raises ``BinanceFillsOutOfWindow`` (the symbol fails and is
    named in ``binance_partial_symbols``). A symbol's walk ends early only three ways, each a
    ``_BinanceSymbolRead.stop`` with a ``read_through_ms`` bound: ``cap`` (``BINANCE_PAGE_CAP``
    pages inside one window), ``untimed`` (a full page whose last row has no timestamp) and
    ``deadline`` (``read_deadline_s`` seconds after the read began, checked before EVERY request,
    exempt overlap pages included).
    Flags are recorded here in the parent, never inside the gathered per-symbol tasks.
    ``pre_overlap_seed_ms`` is the caller's seed before ``OVERLAP_WINDOW_MS`` was subtracted: a
    full page that re-reads the hour below it does not count toward ``BINANCE_PAGE_CAP`` (None
    counts every page).
    """
    from services.db import db_execute, paginated_select

    # DISTINCT symbols across trades + position_snapshots. Paginated
    # because PostgREST caps responses at 1000 rows by default — without
    # this, a strategy with >1000 fill or snapshot rows silently drops
    # symbols from discovery and per-symbol pagination then skips real
    # history (defeating the H-0662 fix below).
    def _get_symbols() -> list[str]:
        trade_rows = paginated_select(
            supabase.table("trades")
            .select("symbol")
            .eq("strategy_id", strategy_id)
            .eq("is_fill", True),
            order_by=(("id", False),),
            truncation_hint=f"trades.symbol strategy_id={strategy_id}",
        )
        pos_rows = paginated_select(
            supabase.table("position_snapshots")
            .select("symbol")
            .eq("strategy_id", strategy_id),
            order_by=(("id", False),),
            truncation_hint=f"position_snapshots.symbol strategy_id={strategy_id}",
        )
        symbols: set[str] = set()
        for row in (*trade_rows, *pos_rows):
            sym = row.get("symbol")
            if sym:
                symbols.add(sym)
        return list(symbols)

    symbols = await db_execute(_get_symbols)

    # Cold start: fetch current positions to get symbols.
    #
    # Audit-2026-05-07 G12.B.1 — pre-fix this except branch silently
    # logged and continued with symbols=[]. The caller saw an empty fills
    # list and treated the sync as "0 fills, success", so an allocator
    # with 90 days of trades got an empty Trade Volume tab. Now we raise
    # a typed ColdStartSymbolDiscoveryError so the caller can mark the
    # sync_trades job for retry.
    is_cold_start = not symbols
    if is_cold_start:
        try:
            positions = await exchange.fetch_positions()
            for pos in positions:
                sym = pos.get("symbol")
                contracts = pos.get("contracts") or 0
                if sym and float(contracts) > 0:
                    symbols.append(sym)
            # Deduplicate
            symbols = list(set(symbols))
            logger.info(
                "Binance cold start: discovered %d symbols from positions", len(symbols)
            )
        except Exception as e:
            # NEW-C13-10: scrub before logging.
            _scrubbed = scrub_freeform_string(str(e))
            logger.warning(
                "Binance cold start position fetch failed: exc_class=%s scrubbed=%s",
                type(e).__name__, _scrubbed,
            )
            raise ColdStartSymbolDiscoveryError(_scrubbed) from e

        # G12.B.1 closed-position edge case: fetch_positions only returns
        # currently-open positions, so a strategy that closed everything
        # yesterday discovers 0 symbols. There's no `update_strategy_analytics`
        # helper available at this layer; raise the typed error so the
        # caller can stamp `cold_start_pending=true` (TODO: G12.B.8 covers
        # the broader closed-position-history backfill via account-history
        # endpoints — out of scope for this batch).
        if not symbols:
            raise ColdStartSymbolDiscoveryError(
                "no symbols discovered on cold start; closed-position history "
                "requires manual seed"
            )

    # Bounded-concurrency fan-out (Semaphore=5). CCXT's per-instance
    # rate limiter is shared across coroutines and throttles correctly;
    # the semaphore caps in-flight requests so we don't trip 429s.
    sem = asyncio.Semaphore(5)

    # Build {normalized_symbol: ccxt_symbol} once. Per-symbol scans of
    # exchange.markets (~1500 entries on Binance) inside _fetch_one were
    # O(N_symbols × M_markets) per sync.
    #
    # Phase 250 BINANCEFILLS (SC-2, T-250-12): markets are loaded FIRST when they are not.
    # The nightly reconcile and the onboarding read hand this function an exchange straight
    # from ``create_exchange`` (markets None), so the map was empty, a stored ``BTCUSDT`` went to
    # ccxt raw and ccxt routed it to the SPOT endpoint. Awaiting ``load_markets()`` here is
    # what ccxt's own first ``fetch_my_trades`` does; an exception from it propagates, as that
    # one would. A test double that sets ``markets = {}`` on an AsyncMock returns from the
    # awaited mock and leaves the map empty, so the HEAD passthrough applies.
    if not getattr(exchange, "markets", None):
        await exchange.load_markets()
    ccxt_symbol_by_normalized: dict[str, str] = {}
    if hasattr(exchange, "markets") and exchange.markets:
        for mkt_symbol, mkt in exchange.markets.items():
            # Same strip as ``normalize_symbol``'s CCXT branch.
            normalized = (
                mkt_symbol.replace("/", "")
                .replace(":USDT", "")
                .replace(":USD", "")
            )
            # RESEARCH Q1 measured 451 stripped-name collisions on the live metadata, every
            # one a linear swap against a spot market (``BTC/USDT`` and ``BTC/USDT:USDT`` both
            # strip to ``BTCUSDT``). A spot market never replaces an entry already mapped to a
            # non-spot one, so the derivative wins by rule and not by iteration order; every
            # other write is last-write-wins, as at HEAD.
            existing = ccxt_symbol_by_normalized.get(normalized)
            if existing is not None and _binance_market_is_spot(mkt):
                existing_mkt = exchange.markets.get(existing)
                if not _binance_market_is_spot(existing_mkt):
                    continue
            ccxt_symbol_by_normalized[normalized] = mkt_symbol

    # Phase 250 BINANCEFILLS: ONE clock read per read, shared by every symbol (the module
    # attribute, so a test patch lands). The walk never sends a request without startTime:
    # no seed walks from the venue's reach, and a seed older than the reach starts there and
    # is flagged (non-holding) rather than read as quiet.
    read_now = _now_ms()
    reach_ms = read_now - BINANCE_FILLS_REACH_DAYS * 86_400_000
    if since_ms is None:
        walk_start_ms = reach_ms
    elif since_ms < reach_ms:
        _record_dq_flag("binance_fills_reach_clamped", True)
        logger.warning(
            "Binance fills read strategy=%s: seed %d is older than the venue reach %d, "
            "starting at the reach",
            strategy_id, since_ms, reach_ms,
        )
        walk_start_ms = reach_ms
    else:
        walk_start_ms = since_ms
    walk_start_ms = min(walk_start_ms, read_now)
    # Phase 250 BINANCEFILLS (T-250-10): ONE deadline for the read, taken once markets are loaded
    # and before the tasks are built (the module attribute, so a test pin lands). It is checked
    # inside the semaphore immediately before every request, so no request passes it.
    deadline = _monotonic() + read_deadline_s

    async def _fetch_one(symbol: str) -> _BinanceSymbolRead:
        # Normalize symbol for CCXT: BTCUSDT -> BTC/USDT:USDT
        ccxt_symbol = symbol
        if "/" not in ccxt_symbol:
            ccxt_symbol = ccxt_symbol_by_normalized.get(symbol, symbol)

        window_ms = _binance_fills_window_ms(exchange, ccxt_symbol)
        all_trades: list[dict[str, Any]] = []
        stop: Literal["cap", "untimed", "deadline"] | None = None
        read_through_ms: int | None = None
        advanced_plus1 = False
        window_start = walk_start_ms
        while True:
            # Every request carries an explicit end, so no window depends on ccxt's
            # implicit (linear-only) cap. The next window starts at this one's end: a 1 ms
            # overlap, absorbed by the trades unique index.
            window_end = min(window_start + window_ms - 1, read_now)
            current_since = window_start
            window_newest: int | None = None
            # H-0662: Binance caps fetch_my_trades at 1000 rows per call. Paginate by
            # advancing ``since`` until a short page returns or the per-WINDOW page cap.
            counted_pages = 0
            while counted_pages < BINANCE_PAGE_CAP:
                # Hold the semaphore only across the network call so one
                # heavy symbol can't monopolize a slot for 20 sequential RTTs
                # while sibling symbols block.
                async with sem:
                    if _monotonic() >= deadline:
                        # Send nothing; keep every row already read. Same stop shape as the
                        # cap: complete through the newest fill read in this window, else
                        # through this window's start minus 1 ms (a symbol that sent no
                        # request is at the walk start). ``break`` skips the cap's while-else.
                        stop = "deadline"
                        read_through_ms = (
                            window_newest if window_newest is not None else window_start - 1
                        )
                        break
                    batch = await exchange.fetch_my_trades(
                        ccxt_symbol,
                        since=current_since,
                        limit=BINANCE_FILLS_PAGE_LIMIT,
                        params={"until": window_end},
                    )
                if not batch:
                    break
                for row in batch:
                    row_ts = row.get("timestamp")
                    if not isinstance(row_ts, (int, float)) or isinstance(row_ts, bool):
                        continue
                    if row_ts < window_start or row_ts > window_end:
                        raise BinanceFillsOutOfWindow()
                    window_newest = (
                        int(row_ts) if window_newest is None else max(window_newest, int(row_ts))
                    )
                all_trades.extend(batch)
                if len(batch) < BINANCE_FILLS_PAGE_LIMIT:
                    break
                last_ts = batch[-1].get("timestamp")
                if not isinstance(last_ts, (int, float)):
                    # No cursor → can't safely advance without risking an
                    # infinite loop. Stop this symbol here, complete through the
                    # newest timestamp read in this window.
                    logger.warning(
                        "Binance fetch_my_trades %s: missing 'timestamp' "
                        "on last fill, stopping pagination at %d fills",
                        symbol, len(all_trades),
                    )
                    stop = "untimed"
                    read_through_ms = (
                        window_newest if window_newest is not None else window_start - 1
                    )
                    break
                # NEW-C13-03: advance cursor WITHOUT +1. The pre-fix `int(last_ts)+1`
                # permanently skips fills that share the last fill's millisecond
                # across a page boundary — a busy pair with many same-ms fills can
                # lose a whole cluster. The exchange_fill_id unique index deduplicates
                # genuinely re-fetched boundary fills, so +1 is not needed for
                # correctness.
                #
                # red-team/H-4 (NEW-C13-03 follow-up): the stuck-cursor guard that
                # breaks with a DQ flag when next_since == current_since (same-ms
                # full page) has a false positive: it fires for the legitimate case
                # where a high-frequency burst of fills all share the same millisecond
                # and span more than one page. Breaking would truncate all fills past
                # page 1 of that burst. Instead, fall back to +1 for that single step
                # to break past the stuck ms, then continue. The +1 causes at most one
                # boundary fill to be re-fetched (harmless — deduped by the DB index).
                next_since = int(last_ts)
                if next_since == current_since:
                    # Cursor did not advance — use +1 to break past the same-ms
                    # cluster rather than stopping. The fact travels back in the
                    # read (a flag recorded inside a gathered task is lost) so the
                    # parent can emit the observability flag.
                    advanced_plus1 = True
                    logger.warning(
                        "Binance fetch_my_trades %s: cursor stuck at same-ms "
                        "(last_ts=%d == current_since) on a full page — "
                        "advancing +1ms to break past cluster (may re-fetch "
                        "boundary fill; dedup handles it)",
                        symbol, next_since,
                    )
                    next_since = current_since + 1
                # Phase 250 BINANCEFILLS (orchestrator decision 2026-11-25): a full page that
                # re-reads the 1 h overlap below the caller's pre-overlap seed (its last row is at
                # or after the page's request ``since`` and strictly before the seed) is NOT
                # counted toward the cap, so a cap stamp whose overlap hour holds more fills than
                # the cap's pages serve is still passed on the next run. Two derived facts,
                # hand-checked: an exempt page hands the next page a strictly later ``since`` (its
                # last row is at or after the request ``since``, and the same-ms step above adds 1
                # when they are equal), so exempt pages advance through the one overlap hour and
                # cannot repeat; a page whose last row is older than its request ``since`` counts.
                # With BINANCE_PAGE_CAP at least 3, at most two counted pages can end exactly at
                # the seed, so a cap's bound is strictly later than the seed and the next run
                # resumes past the cap. The cap value stays 20.
                if not (
                    pre_overlap_seed_ms is not None
                    and current_since <= last_ts < pre_overlap_seed_ms
                ):
                    counted_pages += 1
                current_since = next_since
                if current_since > window_end:
                    break  # the window is complete: nothing left to ask for in it
            else:
                logger.warning(
                    "Binance fetch_my_trades %s: hit %d-page cap; "
                    "possible truncation past %d fills",
                    symbol, BINANCE_PAGE_CAP, len(all_trades),
                )
                stop = "cap"
                read_through_ms = (
                    window_newest if window_newest is not None else window_start - 1
                )
            if stop is not None or window_end >= read_now:
                break
            window_start = window_end
        return _BinanceSymbolRead(symbol, all_trades, stop, read_through_ms, advanced_plus1)

    tasks = [_fetch_one(s) for s in symbols]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    # Adversarial-review hardening (PR #137 follow-up):
    # `asyncio.gather(return_exceptions=True)` on Python 3.11+ captures
    # CancelledError as a result item rather than re-raising it. This
    # creates a silent-failure mode under parent cancellation (15-min
    # handler timeout, worker shutdown, signal): every per-symbol task
    # gets a CancelledError, the gather "succeeds" with N exception
    # objects, and the function returns an empty fills list — same
    # false-success outcome G12.B.1 was supposed to eliminate. Scan
    # for CancelledError BEFORE classifying as per-symbol-failed and
    # re-raise so the outer wait_for / shutdown propagates correctly.
    if any(isinstance(item, asyncio.CancelledError) for item in results):
        raise asyncio.CancelledError(
            "Binance per-symbol gather cancelled (parent timeout / shutdown)"
        )

    fills: list[dict[str, Any]] = []
    failed_symbols: list[str] = []
    unlisted_symbols: list[str] = []
    cap_symbols: list[str] = []
    untimed_symbols: list[str] = []
    deadline_symbols: list[str] = []
    stop_bounds: list[int] = []
    first_error: BaseException | None = None
    for idx, item in enumerate(results):
        if isinstance(item, ccxt.BadSymbol):
            # Phase 250 BINANCEFILLS (SC-2, T-250-09): ONLY a BadSymbol (ccxt raises it
            # client-side for a name absent from the loaded markets, and maps the venue
            # codes -1108, -1121 and -20121 to it) is a symbol the venue does not list.
            # It is named, never held on. BadRequest, ExchangeError, NetworkError and every
            # other exception fall through to the holding branch below.
            symbol = symbols[idx] if idx < len(symbols) else "<unknown>"
            unlisted_symbols.append(symbol)
            if first_error is None:
                first_error = item
            logger.warning(
                "Binance symbol %s is not listed by the venue (exc_class=%s scrubbed=%s); "
                "named in binance_unlisted_symbols and not held",
                symbol, type(item).__name__, scrub_freeform_string(str(item)),
            )
            continue
        if isinstance(item, BaseException):
            # Per-symbol "Binance fetch_my_trades failed for" log shape is
            # load-bearing for existing correlation_id log queries.
            symbol = symbols[idx] if idx < len(symbols) else "<unknown>"
            failed_symbols.append(symbol)
            if first_error is None:
                first_error = item
            logger.warning(
                "Binance fetch_my_trades failed for %s: %s", symbol, str(item)
            )
            continue
        # Phase 250 BINANCEFILLS (SC-3): a read that STOPPED early carries its kind and a
        # bound (250-03 sets one on every stop). Collected here, after both failure branches,
        # and recorded once below; a stop with no bound is left out and reads as a HOLD in the
        # cursor gate.
        if item.stop == "cap":
            cap_symbols.append(item.symbol)
        elif item.stop == "untimed":
            untimed_symbols.append(item.symbol)
        elif item.stop == "deadline":
            deadline_symbols.append(item.symbol)
        if item.stop in ("cap", "untimed", "deadline") and item.read_through_ms is not None:
            stop_bounds.append(item.read_through_ms)
        trades = item.trades
        for t in trades:
            normalized = _normalize_fill(t, exchange.id)
            if normalized is not None:
                # FillRow (TypedDict) -> plain dict for the list[dict[str, Any]]
                # public contract (fetch_raw_trades returns list[dict]); dict()
                # is a real conversion, not a cast.
                fills.append(dict(normalized))

    # The same-ms +1 step is recorded here, in the parent: a flag recorded inside a gathered
    # per-symbol task writes to that task's copy of the context and never reaches the drain.
    if any(isinstance(r, _BinanceSymbolRead) and r.advanced_plus1 for r in results):
        _record_dq_flag("binance_fill_cursor_advance_plus1", True)

    if failed_symbols:
        # Partial-failure summary so the bad-symbol rate is visible in logs
        # even when some symbols succeeded.
        logger.warning(
            "Binance per-symbol fetch: %d/%d symbols failed",
            len(failed_symbols), len(symbols),
        )
        # Audit-2026-05-07 C-0225 — pre-fix, partial-symbol failures were
        # logged but not surfaced. Allocator dashboards rendered the
        # successful subset as canonical, silently dropping (e.g.) ETH
        # fills while showing BTC fills. Surface the failed symbols via
        # the per-task DQ buffer so the worker can stamp them into
        # ``strategy_analytics.data_quality_flags.binance_partial_symbols``.
        # Total-failure escalation (next branch) still raises so the job
        # is marked failed_retry.
        _record_dq_flag("binance_partial_symbols", list(failed_symbols))

    # Phase 250 BINANCEFILLS (SC-2, CONTEXT [Unlisted symbols, R2-01]): a symbol the venue does
    # not list is named on EVERY run in a flag the cursor gate does NOT hold on, so the healthy
    # symbols' span past the cursor is stored and stamped instead of stalling behind a dead
    # name for good. RECOVERY: a span that was skipped while the symbol was unlisted is
    # recovered by a reconcile, or a backfill with an explicit since; nothing re-reads it
    # automatically, and that is deliberate (the flag is non-holding by design).
    if unlisted_symbols:
        _record_dq_flag("binance_unlisted_symbols", list(unlisted_symbols))

    # Phase 250 BINANCEFILLS (SC-3, CONTEXT [Page cap stop]): a symbol whose walk stopped early is
    # named, and the cursor gate stamps no later than the EARLIEST bound among the stopped symbols,
    # so it never passes any stopped symbol's unread fills. The bound is recorded ONCE, as the
    # minimum: ``_record_dq_flag`` SUMS two ints (RESEARCH Pitfall 7), so a record per symbol
    # would stamp past the older symbol's unread fills.
    if cap_symbols:
        _record_dq_flag("binance_page_cap_symbols", list(cap_symbols))
    if untimed_symbols:
        _record_dq_flag("binance_untimed_page_symbols", list(untimed_symbols))
    if deadline_symbols:
        _record_dq_flag("binance_deadline_symbols", list(deadline_symbols))
        # One WARNING per deadline-stopped read; counts and seconds only (T-250-13: no venue text).
        logger.warning(
            "Binance fills read strategy=%s stopped by its %.0f s read deadline: "
            "%d of %d symbols stopped and are named in binance_deadline_symbols",
            strategy_id, read_deadline_s, len(deadline_symbols), len(symbols),
        )
    if stop_bounds:
        _record_dq_flag("binance_read_through_ms", min(stop_bounds))

    # Total failure with no successful symbols mirrors the ColdStartSymbolDiscoveryError
    # contract: every fill is silently dropped, so the sync looks empty. Raise so the worker
    # marks the job failed_retry instead of cementing zero-fills success. Unlisted symbols
    # count as failed here (RESEARCH Pitfall 3).
    if len(failed_symbols) + len(unlisted_symbols) == len(symbols) and first_error is not None:
        raise BinancePerSymbolFetchError(failed_symbols + unlisted_symbols, first_error)

    return fills


def _normalize_okx_fill(
    fill: dict[str, Any],
    inst_type: str,
    exchange: Any | None,
) -> dict[str, Any] | None:
    """Normalise one OKX fill into the stored ``trades`` row, or ``None`` to drop it.

    The single per-fill OKX normaliser, shared by the live ``fills-history`` pager
    (``_fetch_raw_trades_okx_inst_type``) and the Phase 259 archive mapper, so an archive fill and
    a ``fills-history`` fill of the same trade are built by the same code. It mutates ``fill``
    (adds ``_ingest_ctval`` for a linear contract whose ctVal is not 1.0) exactly as the loop
    always did, before ``raw_data`` is copied. ``exchange`` is only used for the
    ``exchange.markets`` contract-size fallback and may be None.
    """
    _is_linear_type = inst_type in ("SWAP", "FUTURES")
    ts_raw = fill.get("ts", "")
    if ts_raw and ts_raw.isdigit():
        ts_dt = datetime.fromtimestamp(
            int(ts_raw) / 1000, tz=timezone.utc
        )
    else:
        logger.error(
            "OKX fill dropped: unparseable ts=%r (instId=%s, tradeId=%s)",
            ts_raw, fill.get("instId"), fill.get("tradeId"),
        )
        return None

    raw_inst_id = fill.get("instId", "")
    symbol = normalize_symbol("okx", raw_inst_id)
    side = fill.get("side", "").lower()
    # H-0669 — parse the exchange's decimal STRINGS straight to
    # Decimal (not via float) so price/quantity reach the DECIMAL
    # columns with no IEEE-754 drift.
    price_chk = _finite_positive_decimal(fill.get("fillPx", 0), label="OKX fillPx")
    amount_chk = _finite_positive_decimal(fill.get("fillSz", 0), label="OKX fillSz")
    if price_chk is None or amount_chk is None:
        logger.error(
            "OKX fill dropped: non-finite price=%r or amount=%r "
            "(instId=%s, tradeId=%s)",
            fill.get("fillPx"), fill.get("fillSz"),
            fill.get("instId"), fill.get("tradeId"),
        )
        return None
    price = price_chk
    fill_sz_contracts = amount_chk
    # NEW-C13-01: for linear SWAP/FUTURES, fillSz is in contracts,
    # not base units. Normalize to base units at ingest.
    # SPOT/MARGIN fill fillSz is already in base units.
    # Inverse perps (BTC-USD-SWAP settle currency = USD, not USDT)
    # are excluded — their cost semantics differ from linear.
    if _is_linear_type:
        _inst_parts = raw_inst_id.split("-")
        _settle = _inst_parts[1].upper() if len(_inst_parts) >= 2 else ""
        if _settle in ("USDT", "USDC", "BUSD", "USDE", "PYUSD", "USDB"):
            _ct = _okx_contract_size_for_inst_id(raw_inst_id, exchange)
            # H-0669 — keep the contract-size rescale exact (Decimal
            # contracts × Decimal ctVal); a Decimal × float multiply
            # would both raise TypeError and re-introduce drift.
            amount = fill_sz_contracts * Decimal(str(_ct))
            if _ct != 1.0:
                fill.setdefault("_ingest_ctval", _ct)
        else:
            amount = fill_sz_contracts  # inverse — skip normalization
    else:
        amount = fill_sz_contracts  # SPOT/MARGIN: already base units

    # H-0669 (red-team bypass-hunter) — the ctVal rescale above
    # introduces a NEW Decimal that never passed _finite_decimal:
    # _okx_contract_size_for_inst_id falls back to
    # ``exchange.markets[...]['contractSize']`` for instIds outside
    # the hardcoded table, and a malformed value there yields
    # ``float('inf')`` → ``Decimal('Infinity')`` → an unguarded
    # ``Infinity`` quantity/cost (which, now that the carrier is a
    # string, json.dumps no longer rejects and PG casts as a corrupt
    # non-finite NUMERIC). Re-validate the post-rescale amount so a
    # single bad fill is DROPPED gracefully, matching the fillSz guard.
    amount_chk = _finite_positive_decimal(
        str(amount), label="OKX amount (post-ctVal rescale)"
    )
    if amount_chk is None:
        logger.error(
            "OKX fill dropped: non-finite/oversized amount after "
            "contract-size rescale (instId=%s, tradeId=%s)",
            fill.get("instId"), fill.get("tradeId"),
        )
        return None
    amount = amount_chk

    fee_chk = _finite_decimal(fill.get("fee", 0), label="OKX fee")
    fee = fee_chk if fee_chk is not None else Decimal("0")
    fee_currency = fill.get("feeCcy", "USDT")
    _check_fee_currency_mismatch(
        exchange="okx", symbol=raw_inst_id, fee_currency=fee_currency,
    )
    is_maker = fill.get("execType", "") == "M"

    raw_data = dict(fill)
    pos_side_raw = fill.get("posSide")
    position_direction: Literal["long", "short"] | None = None
    if pos_side_raw in _OKX_VALID_POS_SIDES:
        raw_data["posSide"] = pos_side_raw
        # "net" = one-way mode; direction is implied by side, not
        # by a hedge flag. Only "long"/"short" assign through.
        if pos_side_raw != "net":
            position_direction = pos_side_raw
    elif pos_side_raw not in (None, ""):
        logger.warning("invalid posSide value=%s, using None", pos_side_raw)

    # dict(...) widens the FillRow (TypedDict) factory output to the
    # plain dict the helper's return type holds.
    return dict(_make_fill_dict(
        exchange="okx",
        symbol=symbol,
        side=side,
        price=price,
        quantity=amount,
        fee=fee,
        fee_currency=fee_currency,
        timestamp=ts_dt.isoformat(),
        exchange_order_id=fill.get("ordId", ""),
        exchange_fill_id=fill.get("tradeId", ""),
        is_maker=is_maker,
        raw_data=raw_data,
        position_direction=position_direction,
    ))


async def _fetch_raw_trades_okx_inst_type(
    exchange: ccxt.Exchange,
    since_ms: int | None,
    inst_type: str,
) -> tuple[list[dict[str, Any]], bool]:
    """Fetch OKX fills for a single instType.

    Returns (fills, hit_page_cap). Called by _fetch_raw_trades_okx for each
    instrument type in _OKX_FILL_INST_TYPES (NEW-C13-02).
    """
    fills: list[dict[str, Any]] = []
    cursor = ""
    prev_cursor = ""
    natural_break = False
    _is_linear_type = inst_type in ("SWAP", "FUTURES")

    PAGE_CAP = 100
    for page in range(PAGE_CAP):
        params: dict[str, str] = {"instType": inst_type, "limit": "100"}
        # OKX fills-history returns DESC-sorted data; ``after=<billId>``
        # fetches records OLDER than the cursor (H-0665 — using ``before``
        # oscillates until the page cap). The v5 docs define ``after`` as
        # "records earlier than the requested billId" (GET /api/v5/trade/fills-history,
        # read 2026-11-27); a tradeId is a different number space, and a tradeId sent as
        # ``after`` risks an empty page 2 that reads as a natural end (Phase 255 R2-CR-01).
        if cursor:
            params["after"] = cursor
        # ``begin`` must be sent on every page — without it OKX falls back
        # to its default window (often 7 days) on pages 2+ (H-0666).
        if since_ms:
            params["begin"] = str(since_ms)

        try:
            result = await exchange.private_get_trade_fills_history(params)
            data = result.get("data", [])
            if not data:
                natural_break = True
                break

            for fill in data:
                normalized = _normalize_okx_fill(fill, inst_type, exchange)
                # None = the fill was dropped (the helper logged why); keep the rest of the page.
                if normalized is not None:
                    fills.append(normalized)

            new_cursor = data[-1].get("billId", "")

            if len(data) < 100:
                prev_cursor = new_cursor
                cursor = new_cursor
                natural_break = True
                break

            # Phase 255 (SFH-M1): a stop on a FULL page with no usable cursor left older records
            # unread, so it is NOT a natural end. Returning it as incomplete makes
            # `_fetch_raw_trades_okx` record `sync_truncated_okx`, which keeps the re-read bound
            # and holds the cursor; a natural stop here cleared both over an unread span.
            if not new_cursor:
                logger.warning(
                    "Pagination stuck on cursor=%s for exchange=okx instType=%s; "
                    "terminating early", new_cursor, inst_type,
                )
                natural_break = False
                break
            if prev_cursor and new_cursor == prev_cursor:
                logger.warning(
                    "Pagination stuck on cursor=%s for exchange=okx instType=%s; "
                    "terminating early", new_cursor, inst_type,
                )
                natural_break = False
                break

            prev_cursor = new_cursor
            cursor = new_cursor
        except Exception as e:
            # NEW-C13-10: scrub before logging — ccxt signed requests embed
            # &signature=<HMAC-SHA256> in str(e).
            logger.error(
                "OKX fills fetch failed page %d instType=%s (re-raising): exc_class=%s scrubbed=%s",
                page, inst_type, type(e).__name__, scrub_freeform_string(str(e)),
            )
            raise

    return fills, not natural_break


async def _fetch_raw_trades_okx(
    exchange: ccxt.Exchange,
    since_ms: int | None,
) -> list[dict[str, Any]]:
    """OKX: private_get_trade_fills_history across all instrument types.

    NEW-C13-02: pre-fix fetched only instType=SWAP, silently dropping all
    SPOT/FUTURES/MARGIN fills. Now fans out across _OKX_FILL_INST_TYPES.
    NEW-C13-01: SWAP/FUTURES fillSz is normalized from contracts to base units.
    """
    if since_ms is not None:
        # Phase 255 WR-02: never send a `begin` older than the documented reach (see
        # `_okx_fills_begin_floor_ms`). A retry after a failed first sync seeds from a bound about
        # 93 days old, and how OKX answers an out-of-reach `begin` is undocumented. A raised start
        # is named with the non-holding `okx_fills_reach_clamped` (never `sync_truncated_*`, which
        # would hold the cursor on every run the clamp recurs), like Binance's flag.
        # Phase 272 TODO-03 adds the WARNING; it recurs while a held cursor keeps the seed old.
        begin_floor_ms = _okx_fills_begin_floor_ms(_now_ms())
        if since_ms < begin_floor_ms:
            logger.warning(
                "OKX fills: start %d is older than the begin floor %d; the read starts at the "
                "floor (okx_fills_reach_clamped)", since_ms, begin_floor_ms,
            )
            _record_dq_flag("okx_fills_reach_clamped", True)
            since_ms = begin_floor_ms
    all_fills: list[dict[str, Any]] = []
    any_cap_hit = False
    total_cap_pages = 0
    for inst_type in _OKX_FILL_INST_TYPES:
        type_fills, cap_hit = await _fetch_raw_trades_okx_inst_type(
            exchange, since_ms, inst_type
        )
        all_fills.extend(type_fills)
        if cap_hit:
            any_cap_hit = True
            total_cap_pages += 100  # PAGE_CAP per type
            logger.warning(
                "OKX fills: pagination hit page cap for instType=%s; "
                "possible truncation (sync_truncated_okx)", inst_type,
            )
    if any_cap_hit:
        _record_dq_flag("sync_truncated_okx", True)
        _record_dq_flag("sync_truncated_okx_pages", total_cap_pages)
    return all_fills


async def _fetch_raw_trades_bybit(
    exchange: ccxt.Exchange,
    since_ms: int | None,
    *,
    category: str = "linear",
    now_ms: int | None = None,
    default_lookback_days: int = BYBIT_EXECUTION_DEFAULT_LOOKBACK_DAYS,
    read_deadline_s: float | None = None,
) -> list[dict[str, Any]]:
    """Bybit: private_get_v5_execution_list, every execution in ``[since_ms, now]`` or a refusal.

    Phase 231 VREAD-03: Bybit answers a start-only request with seven days and a cursor belongs to
    its query, so the read walks seven-day windows through ``walk_paginated``, sending ``startTime``
    and ``endTime`` on every request and paging each window by ``nextPageCursor``. A missing start
    walks ``default_lookback_days`` (``BYBIT_EXECUTION_DEFAULT_LOOKBACK_DAYS`` unless a caller
    narrows it: ``BybitAdapter.fetch_raw`` passes 7, the reach a start-less read had before this
    phase, because it serves the inline teaser (60 s budget) and the queued long_fetch onboard and
    resync alike, census row C29). It raises ``BybitTradeWindowIncomplete`` (a
    window past the page cap, a cursor that does not advance on a page with rows, a start past the
    venue's two years) rather than return fewer executions than the window holds. ``now_ms`` is a
    clock seam (the wall clock when None).

    ``read_deadline_s`` (Phase 255 WR-01, opt-in, None means no deadline): a wall-clock budget for
    the whole walk, checked before EVERY request. Past it the read raises
    ``BybitTradeWindowIncomplete("deadline")`` instead of running into the handler's
    ``asyncio.wait_for``, whose cancel skips the epilogue that keeps the re-read bound and stamps
    ``phase2_fill_ingestion_failed``.

    NEW-C13-01: ``category`` is asserted against ``_BYBIT_FILL_CATEGORIES``
    so a future caller (or a refactor) cannot quietly request inverse
    contracts — that branch needs contractSize rescale before persisting
    ``execQty`` as ``quantity``, which is not implemented here. The invariant
    is the Bybit analogue of OKX's ctVal normalization at ingest.
    """
    if category not in _BYBIT_FILL_CATEGORIES:
        # Loud-fail rather than emit DQ-flagged data. An inverse fill stored
        # with raw execQty would corrupt FIFO matching the same way an
        # un-normalized OKX SWAP fill would (NEW-C13-01 root). Bail before
        # writing rather than after — the caller can adapt by adding inverse
        # support to ``_BYBIT_FILL_CATEGORIES`` and the contractSize rescale.
        _record_dq_flag("bybit_unsupported_category", True)
        raise ValueError(
            f"_fetch_raw_trades_bybit: category={category!r} not in "
            f"_BYBIT_FILL_CATEGORIES — add explicit support before fetching"
        )

    now = int(time.time() * 1000) if now_ms is None else now_ms
    day_ms = 24 * 60 * 60 * 1000
    if since_ms is not None and since_ms < now - BYBIT_EXECUTION_HISTORY_DAYS * day_ms:
        # Never clamped: a clamp would return a shorter history than the caller asked for.
        raise BybitTradeWindowIncomplete("start_too_old")

    deadline = float("inf") if read_deadline_s is None else _monotonic() + read_deadline_s

    # Phase 257 SEEDHOLD: what a deadline refusal carries. A window is complete only when its page
    # loop ended naturally (an empty page or an empty cursor); ``window_rows`` is the in-flight
    # window, which Bybit answers newest first, so a partial window holds its newest fills and
    # misses its oldest and is never handed out. ``completed_through`` is the end of the last
    # completed window.
    window_rows: list[dict[str, Any]] = []
    completed_rows: list[dict[str, Any]] = []
    completed_through: list[int | None] = [None]

    def _dedup_on_exec_id(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        # Windows do not overlap, so a repeated execId means the venue served a fill twice: keep
        # the first. A fill with no execId has no identity to dedupe on, so it is always kept.
        seen: set[str] = set()
        kept: list[dict[str, Any]] = []
        for row in rows:
            exec_id = row.get("exchange_fill_id")
            if exec_id:
                if exec_id in seen:
                    continue
                seen.add(exec_id)
            kept.append(row)
        return kept

    async def _fetch_page(req: PageRequest) -> PageResult[dict[str, Any]]:
        if _monotonic() >= deadline:
            logger.warning("Bybit fills read passed its %ss budget; refusing the read", read_deadline_s)
            refusal = BybitTradeWindowIncomplete("deadline")
            refusal.completed_fills = _dedup_on_exec_id(completed_rows)
            refusal.read_through_ms = completed_through[0]
            raise refusal
        params: dict[str, str] = {
            "category": category,
            "limit": str(BYBIT_EXECUTION_PAGE_SIZE),
            "startTime": str(req.window_start),
            "endTime": str(req.window_end),
        }
        if req.cursor:
            params["cursor"] = req.cursor

        try:
            result = await exchange.private_get_v5_execution_list(params)
        except Exception as e:
            # Re-raise per-page failures (C-0227) — same rationale as the
            # OKX branch.
            # NEW-C13-10: scrub before logging.
            logger.error(
                "Bybit execution list failed window=[%s,%s] cursor_set=%s (re-raising to fail the sync): exc_class=%s scrubbed=%s",
                req.window_start, req.window_end, bool(req.cursor),
                type(e).__name__, scrub_freeform_string(str(e)),
            )
            raise

        # Both keys are required, never defaulted: a reply with no ``result`` or no ``list``
        # would otherwise read as an empty window and end the walk as a natural stop.
        inner = result.get("result") if isinstance(result, dict) else None
        items = inner.get("list") if isinstance(inner, dict) else None
        if not isinstance(inner, dict) or not isinstance(items, list):
            raise BybitTradeWindowIncomplete("malformed_reply")
        next_cursor = inner.get("nextPageCursor") or ""
        if not isinstance(next_cursor, str):
            raise RuntimeError("Bybit execution list cursor is not a string")
        if items and next_cursor and next_cursor == req.cursor:
            # Audit-2026-05-07 G12.B.6 stopped silently here; Phase 231 refuses, because a stop
            # on a live cursor is a short list stored as complete.
            logger.warning(
                "Pagination stuck on cursor for exchange=bybit; refusing the read"
            )
            raise BybitTradeWindowIncomplete("cursor_stuck")

        page_fills: list[dict[str, Any]] = []
        for fill in items:
            # A fill the read cannot parse is a fill missing from a read returned as complete, so
            # it refuses for the types in ``BYBIT_FILL_EXEC_TYPES`` (a liquidation, ADL or block
            # trade is as much a fill as a Trade). An unreadable row of another type (Settle,
            # Delivery) or of no type keeps the logged skip, as does a finite zero or negative
            # quantity; a readable one is stored.
            exec_type = fill.get("execType")
            if exec_type == "Funding":
                # Phase 308: a funding settlement, not a trade (see BYBIT_FILL_EXEC_TYPES).
                continue
            is_fill_row = exec_type in BYBIT_FILL_EXEC_TYPES
            ts_raw = fill.get("execTime", "")
            if ts_raw and ts_raw.isdigit():
                ts_dt = datetime.fromtimestamp(
                    int(ts_raw) / 1000, tz=timezone.utc
                )
            else:
                # Drop fills with unparseable ``execTime`` (C-0226 /
                # H-0667) — same rationale as the OKX branch. Log
                # whitelisted fields only.
                logger.error(
                    "Bybit fill dropped: unparseable execTime=%r (execType=%s, symbol=%s, execId=%s)",
                    ts_raw,
                    exec_type,
                    fill.get("symbol"),
                    fill.get("execId"),
                )
                if is_fill_row:
                    raise BybitTradeWindowIncomplete("unreadable_fill")
                continue

            symbol = normalize_symbol("bybit", fill.get("symbol", ""))
            side = fill.get("side", "").lower()
            # Audit-2026-05-07 H-0661 — finite-value validation; same
            # rationale as the OKX branch.
            # NEW-C13-11: also reject zero/negative price and amount —
            # both are physically impossible for a fill and indicate
            # corrupt data; _finite_positive_float rejects ≤0 values.
            # H-0669 — parse Bybit's decimal STRINGS straight to Decimal.
            price_chk = _finite_positive_decimal(
                fill.get("execPrice", 0), label="Bybit execPrice"
            )
            amount_chk = _finite_positive_decimal(
                fill.get("execQty", 0), label="Bybit execQty"
            )
            if price_chk is None or amount_chk is None:
                logger.error(
                    "Bybit fill dropped: non-finite price=%r or amount=%r "
                    "(execType=%s, symbol=%s, execId=%s)",
                    fill.get("execPrice"), fill.get("execQty"),
                    exec_type, fill.get("symbol"), fill.get("execId"),
                )
                # Not finite (or absent) refuses; a finite zero or negative stays a skip.
                if is_fill_row and (
                    _finite_decimal(fill.get("execPrice"), label="Bybit execPrice") is None
                    or _finite_decimal(fill.get("execQty"), label="Bybit execQty") is None
                ):
                    raise BybitTradeWindowIncomplete("unreadable_fill")
                continue
            price = price_chk
            amount = amount_chk
            # Preserve signed fee so maker rebates remain negative
            # (H-0671) — same rationale as the OKX branch.
            fee_chk = _finite_decimal(
                fill.get("execFee", 0), label="Bybit execFee"
            )
            fee = fee_chk if fee_chk is not None else Decimal("0")
            fee_currency = fill.get("feeCurrency", "USDT")
            # Audit-2026-05-07 H-0670 — fee-currency mismatch flag.
            _check_fee_currency_mismatch(
                exchange="bybit", symbol=symbol, fee_currency=fee_currency,
            )
            # Audit-2026-05-07 G12.B.9 — Bybit V5 sometimes returns
            # boolean true/false (post JSON decode) and sometimes
            # capital "True"/"TRUE". Strict string equality silently
            # mis-classifies maker fills as taker, distorting the
            # maker_ratio analytic + fee analysis. Accept either
            # boolean True or any case-insensitive "true" string.
            _raw_is_maker = fill.get("isMaker")
            is_maker = _raw_is_maker is True or (
                isinstance(_raw_is_maker, str)
                and _raw_is_maker.lower() == "true"
            )

            # dict(...) widens the FillRow (TypedDict) factory output to the
            # plain dict the list[dict[str, Any]] accumulator holds.
            page_fills.append(dict(_make_fill_dict(
                exchange="bybit",
                symbol=symbol,
                side=side,
                price=price,
                quantity=amount,
                fee=fee,
                fee_currency=fee_currency,
                timestamp=ts_dt.isoformat(),
                exchange_order_id=fill.get("orderId", ""),
                exchange_fill_id=fill.get("execId", ""),
                is_maker=is_maker,
                raw_data=dict(fill),
                # Audit-2026-05-07 G12.B.4 — Bybit-side direction
                # derivation (closeOnTrigger, hedge mode flag) is
                # not in this batch's scope. Leave None; downstream
                # consumers fall back to side-based inference.
                position_direction=None,
            )))

        window_rows.extend(page_fills)
        if not items or not next_cursor:
            # The two natural ends ``walk_paginated`` breaks on (``stop_on_short_page`` is False,
            # so a short page with a live cursor is NOT an end): the window is complete.
            completed_rows.extend(window_rows)
            window_rows.clear()
            completed_through[0] = req.window_end
        return PageResult(
            rows=page_fills,
            next_cursor=next_cursor,
            is_full_page=len(items) >= BYBIT_EXECUTION_PAGE_SIZE,
            is_empty=not items,
        )

    # Cursor-authoritative (a short page with a live cursor still has rows), so no short-page stop;
    # a repeated cursor is refused in the page callback, never a stop.
    contract = ProviderPaginationContract(
        fetcher="fetch_raw_trades_bybit",
        page_cap=BYBIT_EXECUTION_WINDOW_PAGE_CAP,
        on_ceiling="raise",
        stop_on_short_page=False,
        stuck_cursor_is_stop=False,
        window_max_days=7,
        default_lookback_days=default_lookback_days,
        ceiling_exc=_BybitWindowPageCap,
        ceiling_label="BYBIT_EXECUTION_WINDOW_PAGE_CAP",
    )
    try:
        walked = await walk_paginated(
            contract, since_ms=since_ms, now_ms=now, fetch_page=_fetch_page
        )
    except _BybitWindowPageCap:
        # Audit-2026-05-07 M-0663: the DQ flags a cap hit has always set, for any caller that
        # drains them. The driver's message (cap and window bounds) is dropped on purpose.
        logger.warning(
            "Pagination hit %d-page cap for bybit; refusing the read",
            BYBIT_EXECUTION_WINDOW_PAGE_CAP,
        )
        _record_dq_flag("sync_truncated_bybit", True)
        _record_dq_flag("sync_truncated_bybit_pages", int(BYBIT_EXECUTION_WINDOW_PAGE_CAP))
        raise BybitTradeWindowIncomplete("page_cap") from None

    return _dedup_on_exec_id(walked.rows)


def _normalize_fill(trade: dict[str, Any], exchange_id: str) -> FillRow | None:
    """Normalize a CCXT unified trade to our fill dict shape.

    Delegates to ``_make_fill_dict`` so OKX, Bybit, and CCXT branches
    share a single 16-key contract. Returns ``None`` for fills missing
    or carrying unparseable price/quantity/timestamp; callers MUST
    filter ``None`` before persisting (H-0673; silent-failure parity
    with the OKX/Bybit branches).
    """
    fee_info = trade.get("fee") or {}
    # Maker rebates arrive as negative fee.cost in CCXT's unified shape;
    # preserve the sign so position_reconstruction's
    # ``realized_pnl -= total_fees`` subtracts a smaller total instead of
    # an inflated one (H-0671).
    fee_cost = _safe_float(fee_info.get("cost"))
    if fee_cost is None:
        fee_cost = 0.0  # CCXT omits fee on some venues; treat as 0 fee.
    fee_currency = fee_info.get("currency", "USDT") or "USDT"

    # Drop fill on missing/non-numeric price or quantity. Pre-Phase B
    # this branch silently substituted 0, mirroring the H-0673 timestamp
    # bug — a phantom $0 row inflated total_fills, dragged volume %s
    # toward "no signal", and let maker rebates land on a 0-priced fill.
    price = _safe_float(trade.get("price"))
    amount = _safe_float(trade.get("amount"))
    if price is None or amount is None:
        logger.error(
            "CCXT fill dropped: missing/non-numeric price=%r or amount=%r "
            "(exchange=%s, fill_id=%r)",
            trade.get("price"), trade.get("amount"),
            exchange_id, trade.get("id"),
        )
        return None

    # Prefer numeric ``timestamp`` (CCXT unified ms); fall back to
    # ``datetime`` (ISO with Z). Empty-string, None, 0 (epoch), and bool
    # are skipped — a 1970 phantom row corrupts FIFO ordering identically
    # to the H-0673 bug, and ``True`` (bool, int subclass) would coerce
    # to epoch+1ms. ``not raw`` covers all four falsy shapes in one check.
    # On per-iteration parse failure, log at WARN so primary-field
    # producer drift is visible even when the fallback succeeds.
    timestamp_iso: str | None = None
    for field, raw in (
        ("timestamp", trade.get("timestamp")),
        ("datetime", trade.get("datetime")),
    ):
        if not raw or isinstance(raw, bool):
            continue
        try:
            timestamp_iso = coerce_to_aware_utc(raw, "ccxt").isoformat()
            break
        except (TypeError, ValueError, OSError, OverflowError) as exc:
            logger.warning(
                "CCXT fill: %s parse failed (%s=%r): %s; trying fallback",
                field, field, raw, exc,
            )
            continue
    if timestamp_iso is None:
        logger.error(
            "CCXT fill dropped: unparseable timestamp "
            "(exchange=%s, fill_id=%r, datetime=%r, timestamp=%r)",
            exchange_id, trade.get("id"),
            trade.get("datetime"), trade.get("timestamp"),
        )
        return None

    normalized_symbol = normalize_symbol(exchange_id, trade.get("symbol", ""))
    # Audit-2026-05-07 H-0670 — fee-currency mismatch flag. Use the
    # CCXT-unified ``symbol`` (pre-normalization, with the "BTC/USDT:USDT"
    # form) so ``_infer_quote_currency`` can use the explicit ":USDT"
    # marker; fall back to the normalized form if absent.
    _quote_source_symbol = trade.get("symbol") or normalized_symbol
    _check_fee_currency_mismatch(
        exchange=exchange_id,
        symbol=_quote_source_symbol,
        fee_currency=fee_currency,
    )

    return _make_fill_dict(
        exchange=exchange_id,
        symbol=normalized_symbol,
        side=trade.get("side", ""),
        price=price,
        quantity=amount,
        fee=fee_cost,
        fee_currency=fee_currency,
        timestamp=timestamp_iso,
        exchange_order_id=trade.get("order", ""),
        exchange_fill_id=trade.get("id", ""),
        is_maker=trade.get("takerOrMaker") == "maker",
        raw_data=trade.get("info"),
        position_direction=None,
    )


async def fetch_all_trades(
    exchange: ccxt.Exchange,
    symbol: str | None = None,
    since_ms: int | None = None,
    *,
    read_deadline_s: float | None = None,
    unit_switch: UnitSwitchResolver | None = None,
    okx_transfers: bool = False,
) -> list[dict[str, Any]]:
    """Fetch daily PnL from exchange. Uses account-level APIs instead of
    scanning individual trading pairs (which is 200+ API calls on OKX).
    ``read_deadline_s`` is ``fetch_daily_pnl``'s opt-in walk budget; ``unit_switch`` is its opt-in
    OKX coin-switch resolver (Phase 256), passed only by ``run_derive_broker_dailies_job``;
    ``okx_transfers`` (Phase 264 D-02) is its opt-in OKX transfer-bill pass, passed by the derive and
    by the archive rebuild's live reference (``okx_archive_job._live_reference``, review 264 WR-03),
    the two readers that book those bills as flows."""
    return await fetch_daily_pnl(
        exchange,
        since_ms,
        read_deadline_s=read_deadline_s,
        unit_switch=unit_switch,
        okx_transfers=okx_transfers,
    )


def parse_since_ms(
    last_sync_at: str | None,
    preferred: str | None = None,
) -> int | None:
    """Parse an ISO timestamp to milliseconds epoch.

    When `preferred` is provided and non-null, it is used in place of
    `last_sync_at`. This is how sync_trades resumes from the
    `last_fetched_trade_timestamp` partial-success checkpoint (migration 045)
    while keeping `last_sync_at` fallback behavior for callers that haven't
    adopted the new cursor.
    """
    value = preferred if preferred is not None else last_sync_at
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return int(dt.timestamp() * 1000)
    except Exception as exc:
        # Audit-2026-05-07 #10: returning None silently means "fetch from
        # the beginning of time" to fetch_all_trades, which burns API
        # quota and can collide with sync_trades' DELETE+INSERT (audit
        # item #2). Log the bad value so an operator can spot a malformed
        # ISO timestamp on api_keys.last_sync_at instead of debugging a
        # quiet full-history refetch.
        logger.warning(
            "parse_since_ms: failed to parse %r — caller will refetch from start: %s",
            value, exc,
        )
        return None


async def fetch_usdt_balance(exchange: ccxt.Exchange) -> float | None:
    """Fetch total USDT balance from exchange. Returns None on failure.

    Audit-2026-05-07 #9 — this thin wrapper is preserved for backwards
    compatibility with callers that don't yet care about the
    distinction between "balance unavailable due to error" and "balance
    legitimately not provided" (e.g. an account with zero USDT). New
    code paths that feed `data_quality_flags` should call
    `fetch_usdt_balance_with_status` instead and propagate the
    `balance_error` flag through to `strategy_analytics.computation_status
    = 'complete_with_warnings'` when the heuristic-capital fallback is
    used. The two-state wrapper drops the error flag, so a transient
    exchange-API failure here looks identical to a legitimate "no
    balance" reading — exactly the silent-degradation surface the
    audit flagged. See `fetch_usdt_balance_with_status` below.
    """
    balance, _err = await fetch_usdt_balance_with_status(exchange)
    return balance


async def fetch_usdt_balance_with_status(
    exchange: ccxt.Exchange,
) -> tuple[float | None, bool]:
    """Audit-2026-05-07 #9 — fetch total USDT balance AND surface whether
    an error prevented the read.

    Returns a ``(balance, balance_error)`` tuple:

        * ``(float, False)`` — successful read, positive USDT balance.
        * ``(None, False)`` — successful read, zero / missing USDT
          balance (drained or unfunded account). NOT an error condition.
        * ``(None, True)`` — exchange API failure (network, rate-limit,
          auth, malformed response). Caller MUST propagate this through
          to `data_quality_flags.balance_error = True` AND set
          `strategy_analytics.computation_status = 'complete_with_warnings'`
          when the heuristic-capital fallback is used downstream.

    Pre-fix `fetch_usdt_balance` collapsed both `(None, False)` and
    `(None, True)` into a bare `None`, so a transient OKX 5xx during
    the analytics window silently degraded a verified institutional
    strategy's CAGR/Sharpe by 5–10× via the heuristic-capital path
    (`transforms.py::trades_to_daily_returns`). The factsheet rendered
    those degraded numbers as canonical, with no DQF chip and no
    operator alert.
    """
    _LAST_ACCOUNT_EMPTY.set(False)
    try:
        balance = await read_wallet_balance(exchange)
    except Exception as e:
        # NEW-C13-10: ccxt NetworkError/AuthError for signed requests embed
        # &signature=<HMAC-SHA256> in str(e). Use scrub_freeform_string and
        # log at WARNING with exc_class for triage (auth failure vs rate-limit
        # vs network drop) without leaking the HMAC to Railway stdout / Sentry.
        logger.warning(
            "Could not fetch account balance: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        return None, True
    try:
        usdt_total = balance.get("total", {}).get("USDT", 0)
        if usdt_total and float(usdt_total) > 0:
            return float(usdt_total), False
    except (TypeError, ValueError, AttributeError) as e:
        # Malformed response shape from a misbehaving exchange / mock —
        # treat as an error read, not as a legitimate "no balance".
        logger.error(
            "Malformed balance response shape: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        return None, True
    # Successful read, but USDT balance is zero / absent. Legitimate
    # state for a paper / drained account; not an error.
    _LAST_ACCOUNT_EMPTY.set(_holds_nothing(balance.get("total")))
    return None, False


def bybit_spot_borrow(info: Any) -> dict[str, float]:
    """Borrowed quantity per coin of a Bybit V5 wallet-balance reply, non-zero entries only.

    Bybit (``/v5/account/wallet-balance``, field added 2025-09-16): "Old walletBalance = New
    walletBalance - spotBorrow", and a coin's equity is "walletBalance - spotBorrow +
    unrealisedPnl + Asset Option Value". ccxt's ``total`` is ``walletBalance`` alone (4.5.99).
    An absent or empty field is a reply without a borrow; a present one that is not a finite
    number raises, because an unread debt must not pass for none."""
    try:
        entries = info["result"]["list"]
    except (KeyError, TypeError):
        return {}
    if not isinstance(entries, list):
        return {}
    borrowed: dict[str, float] = {}
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("accountType") != "UNIFIED":
            continue
        for coin in entry.get("coin") or []:
            raw = coin.get("spotBorrow")
            if raw is None or raw == "":
                continue
            quantity = float(raw)
            if not math.isfinite(quantity):
                raise ValueError("bybit spotBorrow is not finite")
            if quantity != 0.0:
                borrowed[coin["coin"]] = quantity
    return borrowed


async def read_wallet_balance(exchange: ccxt.Exchange) -> Any:
    """309 FLOWCARRY: one ``fetch_balance`` whose ``total`` covers every wallet the venue's flows and
    P&L reach. The derive anchor, the NAV mark and the holdings poll all read this, so they cannot
    disagree on what the account holds.

    Bybit: ``total`` is the wallet balance less the spot borrow (``bybit_spot_borrow``), so a
    borrowed coin can be negative. Every other venue but Binance: ``exchange.fetch_balance()`` as
    it is. Binance's default type is spot,
    while a futures account's collateral sits in the separate USDⓈ-M wallet, so that wallet's
    per-coin ``balance`` ("Wallet balance", ``GET /fapi/v3/balance``) is added to ``total``. It
    carries no open profit (``crossUnPnl`` is a field of its own), so ``total`` stays the
    realized-basis figure and a reader that adds the positions' profit counts it once.

    A failed or malformed futures read raises, whatever its code: a spot-only figure must never pass
    for the whole account. ``-2015`` ("Invalid API-key, IP, or permissions") is no exception: it also
    answers a temporary ban, and the key's ``enableFutures`` flag cannot tell the two apart. That is
    the permission to trade, which every key we accept lacks. Not read: the COIN-M futures wallet, whose P&L no
    path reads either."""
    balance = await exchange.fetch_balance()
    venue = getattr(exchange, "id", None)
    if venue == "bybit" and isinstance(balance, Mapping):
        borrowed = bybit_spot_borrow(balance.get("info"))
        if not borrowed:
            return balance
        net = dict(balance.get("total") or {})
        for coin, quantity in borrowed.items():
            if coin in net and net[coin] is None:
                raise ValueError("bybit wallet balance is missing beside a spot borrow")
            net[coin] = float(net.get(coin) or 0.0) - quantity
        return {**balance, "total": net}
    if venue != "binance":
        return balance
    rows = await exchange.fapiPrivateV3GetBalance()
    if not isinstance(rows, list):
        raise ValueError("binance futures balance is not a list")
    totals = dict(balance.get("total") or {})
    for row in rows:
        futures_qty = float(row["balance"])
        if not math.isfinite(futures_qty):
            raise ValueError("binance futures balance is not finite")
        if futures_qty != 0.0:
            totals[row["asset"]] = float(totals.get(row["asset"]) or 0.0) + futures_qty
    return {**balance, "total": totals}


async def _fetch_bybit_stable_sum(
    exchange: ccxt.Exchange,
) -> tuple[float, Mapping[Any, Any]] | None:
    """One ``read_wallet_balance`` and the signed sum of every stable coin's quantity,
    shared by ``fetch_bybit_stable_wallet_with_status`` and
    ``fetch_bybit_anchor_with_btc`` so the two readers cannot disagree on which
    coins count or on how a malformed stable quantity reads.

    Returns ``(stable_sum, totals)`` on a clean read (``totals`` is ccxt's
    ``balance['total']`` mapping, for a caller that also reads a non-stable
    coin), or ``None`` when the read is unreadable: ``fetch_balance`` raised,
    ``total`` is not a mapping, a stable quantity is malformed or non-finite, or
    ANY stable quantity is ``None``. The ``None`` return has already been logged.
    """
    _LAST_ACCOUNT_EMPTY.set(False)
    _LAST_UNCOUNTED_COIN.set(None)
    try:
        balance = await read_wallet_balance(exchange)
    except Exception as e:
        # Same scrub as fetch_usdt_balance_with_status (NEW-C13-10): a signed
        # request error can embed the HMAC signature in str(e).
        logger.warning(
            "Could not fetch account balance: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        return None
    try:
        totals = balance.get("total")
        if not isinstance(totals, Mapping):
            raise TypeError("balance total is not a mapping")
        stable_qtys: list[float] = []
        none_coins: list[str] = []
        for coin, qty in totals.items():
            if not is_stable_value(str(coin)):
                continue
            if qty is None:
                none_coins.append(str(coin))
                continue
            try:
                q = float(qty)
            except (TypeError, ValueError):
                raise ValueError(f"stable quantity for {coin} is unreadable") from None
            if not math.isfinite(q):
                raise ValueError(f"stable quantity for {coin} is unreadable")
            stable_qtys.append(q)  # signed: a borrowed stable coin reduces the wallet
        # fsum is exact, so the anchor is identical for any order of coins.
        stable_sum = math.fsum(stable_qtys)
    except (TypeError, ValueError, AttributeError) as e:
        logger.error(
            "Malformed balance response shape: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        return None
    if none_coins:
        # A None stable quantity makes the sum partial whether or not another
        # stable coin parses, so the read is unreadable, never a smaller anchor.
        logger.warning(
            "Stable coin quantity is None, read unreadable: coins=%s", ",".join(none_coins),
        )
        return None
    _LAST_ACCOUNT_EMPTY.set(_holds_nothing(totals))
    if getattr(exchange, "id", None) == "bybit":
        _LAST_UNCOUNTED_COIN.set(bybit_uncounted_coin(balance))
    return stable_sum, totals


async def fetch_bybit_stable_wallet_with_status(
    exchange: ccxt.Exchange,
) -> tuple[float | None, bool]:
    """VREAD-01 — the Bybit derive anchor: the wallet balance of EVERY stable
    coin, summed, with ``fetch_usdt_balance_with_status``'s three-state contract.

    Bybit's ccxt ``total`` is each coin's ``walletBalance`` (ccxt 4.5.89
    ``bybit.parse_balance``), so the sum carries no open-position unrealized PnL,
    the same realized basis as before. Stable membership is decided per coin at
    call time by ``price_rule.is_stable_value`` (STABLECOINS plus
    STABLECOIN_SPLIT_SUFFIXES), the rule ``equity_reconstruction._price_wallet_totals``
    applies to the mark's wallet, so the anchor and the mark cannot disagree on
    which coins count. A non-stable coin (BTC, ETH, ...) is never parsed and never
    added: pricing it needs a ticker, and its absence from the anchor is the
    decided, reported scope of VREAD-01.

    Returns ``(balance, balance_error)``:

        * ``(float, False)`` — successful read, positive stable-coin sum.
        * ``(None, False)`` — successful read, no stable coin, every stable
          coin at 0, or a signed stable sum at or below 0. Not an error.
        * ``(None, True)`` — ``fetch_balance`` failed, ``total`` is absent or not
          a mapping, a stable coin's quantity is malformed (not a finite
          number), or ANY stable coin's quantity is ``None`` (even beside a
          readable one: the sum would be partial, so the read is unreadable;
          the coin codes, never values, are named in a WARNING). A negative
          stable balance (a spot borrow) is subtracted, never skipped: the sum
          is signed, as Bybit's own ``totalWalletBalance`` is.

    ``fetch_usdt_balance_with_status`` is left untouched on purpose: its callers
    write ``api_keys.account_balance_usdt`` and strategy capital, which stay
    USDT-only (Phase 231 ruling OQ1 Option A).
    """
    read = await _fetch_bybit_stable_sum(exchange)
    if read is None:
        return None, True
    stable_sum, _totals = read
    if stable_sum > 0:
        return stable_sum, False
    return None, False


async def fetch_bybit_anchor_with_btc(
    exchange: ccxt.Exchange,
    btc_close_reader: Callable[[], Awaitable[float | None]] | None,
    *,
    eur_rate_reader: Callable[[], Awaitable[float | None]] | None = None,
) -> tuple[float | None, bool]:
    """Phase 301 UTAMARK (CONTEXT Q2, founder 2026-12-20; P-14) — the Bybit derive
    anchor with BTC counted: the signed stable-coin sum ``fetch_bybit_stable_wallet_with_status``
    reads, plus the BTC quantity at the stored daily BTC close the caller's reader returns.

    This revisits the Phase 231 scope note (a non-stable coin never enters the
    anchor). The probe record (``301-PROBE-RESULT.md``) measured the live key
    holding one stable coin and BTC, and D-04 compares the mark's all-asset wallet
    with this anchor, so an anchor that left BTC out would refuse the same key every
    night. Only the coin whose code is exactly ``BTC`` is added: another non-stable
    coin (ETH, ...) stays out, and D-04 refuses ``wallet_basis_mismatch`` by name for
    a material one, the basis that truly diverges. The price is the passed close and
    nothing else: no ticker, no positions read, one ``fetch_balance``.

    ``btc_close_reader`` is a zero-argument coroutine function returning the stored
    close (a float) or ``None``. It is awaited ONLY when the BTC quantity is not 0,
    so a USDT-only key makes no database read, and never after an unreadable read.
    With no reader (the composite member) the BTC row is not parsed at all.

    Returns ``(balance, balance_error)`` on the same three-state contract:

        * ``(float, False)`` — positive signed total: stable sum, plus BTC quantity
          x close when BTC is held and the close is a finite positive number.
        * ``(None, False)`` — a clean read whose total is at or below 0.
        * ``(None, True)`` — everything the stable reader calls unreadable, and a
          PRESENT BTC quantity that is ``None``, not a number or not finite (a
          garbled BTC leg is never read as a smaller anchor).

    A held BTC quantity with a close of ``None`` (or one that is not a finite
    positive number) leaves today's stable-only anchor with ``balance_error`` False:
    the derive learns why from its own close source (plan 04), not from this read.

    Phase 291 FX-03 (R-4, assumption A-5): the held quantities of the euro codes (``EUR_PEGGED``)
    are summed, signed, and count at ``eur_rate_reader``'s ECB rate (USD per EUR), never at $1 and
    never at a ticker. The reader is awaited ONLY when that sum is not 0 and only when it is given.
    A ``None`` rate (or one that is not a finite positive number) leaves the euro leg out with
    ``balance_error`` False, and the derive learns why from its own rate source. A PRESENT euro
    quantity that is ``None``, not a number or not finite is ``(None, True)``, as a garbled BTC leg.
    """
    read = await _fetch_bybit_stable_sum(exchange)
    if read is None:
        return None, True
    stable_sum, totals = read
    btc_qty = 0.0
    if btc_close_reader is not None and "BTC" in totals:
        raw_btc = totals["BTC"]
        try:
            if raw_btc is None:
                raise TypeError("BTC quantity is None")
            btc_qty = float(raw_btc)
            if not math.isfinite(btc_qty):
                raise ValueError("BTC quantity is not finite")
        except (TypeError, ValueError) as e:
            # Class name only: no amount and no coin code in the log line.
            logger.error(
                "Malformed BTC leg in balance response: exc_class=%s", type(e).__name__,
            )
            return None, True
    euro_qtys: list[float] = []
    for code in EUR_PEGGED:
        if code not in totals:
            continue
        raw_euro = totals[code]
        try:
            if raw_euro is None:
                raise TypeError("euro quantity is None")
            qty = float(raw_euro)
            if not math.isfinite(qty):
                raise ValueError("euro quantity is not finite")
        except (TypeError, ValueError) as e:
            logger.error(
                "Malformed euro leg in balance response: exc_class=%s", type(e).__name__,
            )
            return None, True
        euro_qtys.append(qty)
    euro_qty = math.fsum(euro_qtys)
    total = stable_sum
    if btc_close_reader is not None and btc_qty != 0.0:
        close = await btc_close_reader()
        if (
            isinstance(close, (int, float))
            and not isinstance(close, bool)
            and math.isfinite(close)
            and close > 0
        ):
            total = stable_sum + btc_qty * float(close)
    if euro_qty != 0.0 and eur_rate_reader is not None:
        rate = await eur_rate_reader()
        if (
            isinstance(rate, (int, float))
            and not isinstance(rate, bool)
            and math.isfinite(rate)
            and rate > 0
        ):
            total += euro_qty * float(rate)
    if total > 0:
        return total, False
    return None, False


def _okx_upl_or_zero(raw_upl: Any) -> tuple[float, bool]:
    """Coerce OKX ``upl`` (account-level open unrealized PnL, USD) to a float.

    Returns ``(wedge_usd, unreadable)``. Absent / null / non-numeric → ``(0.0,
    True)``: a wedge we cannot read is 0, never an invented value (T-77-05), but
    the ``unreadable`` bit lets the caller DISTINGUISH a garbled/absent field
    from a genuinely-flat book. A PRESENT numeric value (incl. 0.0) → ``(value,
    False)``. The sign is trusted verbatim (a net open loss is a negative wedge).

    MUST-2 (specialist-silentfailure MEDIUM-1): a readable ``totalEq`` with an
    unreadable sibling ``upl`` is an inconsistent response — the caller surfaces
    ``unrealized_pnl_unreadable`` rather than treating the missing wedge as a
    clean zero that silently embeds material open MTM in the anchor.
    """
    if raw_upl is None:
        return 0.0, True
    try:
        return float(raw_upl), False
    except (TypeError, ValueError):
        return 0.0, True


def _okx_ccy_share(details: object) -> dict[str, float] | None:
    """Per-ccy fraction of an OKX balance response's summed ``eqUsd`` (upper-case code -> share).

    A detail counts only when its ``ccy`` fullmatches ``_OKX_CCY_CODE_RE`` and its ``eqUsd`` parses
    to a finite non-negative number; anything else is dropped, never zeroed in. ``None`` when
    nothing is kept or the kept sum is not positive (a share of nothing is not 0)."""
    if not isinstance(details, list):
        return None
    kept: dict[str, float] = {}
    for detail in details:
        if not isinstance(detail, dict):
            continue
        ccy = str(detail.get("ccy") or "")
        if not _OKX_CCY_CODE_RE.fullmatch(ccy):
            continue
        raw_eq_usd = detail.get("eqUsd")
        if isinstance(raw_eq_usd, bool) or not isinstance(raw_eq_usd, (int, float, str)):
            continue
        try:
            eq_usd = float(raw_eq_usd)
        except ValueError:
            continue
        if not math.isfinite(eq_usd) or eq_usd < 0.0:
            continue
        kept[ccy.upper()] = kept.get(ccy.upper(), 0.0) + eq_usd
    total = sum(kept.values())
    if total <= 0.0:
        return None
    return {ccy: value / total for ccy, value in kept.items()}


def _okx_ccy_price(details: object) -> dict[str, float] | None:
    """Per-ccy live USD price of an OKX balance response (upper-case code -> summed ``eqUsd`` over
    summed ``eq``). A detail counts only when its ``ccy`` fullmatches ``_OKX_CCY_CODE_RE`` and both
    amounts parse to finite positive numbers; a coin with no such detail has no price (never a
    guess). ``None`` when nothing is priced."""
    if not isinstance(details, list):
        return None
    sums: dict[str, tuple[float, float]] = {}
    for detail in details:
        if not isinstance(detail, dict):
            continue
        ccy = str(detail.get("ccy") or "")
        if not _OKX_CCY_CODE_RE.fullmatch(ccy):
            continue
        amounts: list[float] = []
        for key in ("eq", "eqUsd"):
            raw = detail.get(key)
            if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
                break
            try:
                number = float(raw)
            except ValueError:
                break
            if not math.isfinite(number) or number <= 0.0:
                break
            amounts.append(number)
        if len(amounts) != 2:
            continue
        eq_sum, usd_sum = sums.get(ccy.upper(), (0.0, 0.0))
        sums[ccy.upper()] = (eq_sum + amounts[0], usd_sum + amounts[1])
    prices = {ccy: usd / eq for ccy, (eq, usd) in sums.items()}
    return prices or None


def _okx_coins_held(row: Mapping[str, Any]) -> OkxCoinsHeld | None:
    """How much of each currency an OKX balance response holds without its open profit
    (every currency with a non-zero ``eq``), or ``None`` when the response
    cannot prove a coin is missing: ``details`` is absent or empty, one detail does not parse, or the
    details' ``eqUsd`` do not add up to ``totalEq`` within 1% (a partial response)."""
    details = row.get("details")
    if not isinstance(details, list) or not details:
        return None
    held: dict[str, float] = {}
    listed_usd = open_usd = 0.0
    try:
        for detail in details:
            ccy = str(detail["ccy"])
            eq, eq_usd = float(detail["eq"]), float(detail["eqUsd"] or 0.0)
            if not _OKX_CCY_CODE_RE.fullmatch(ccy) or not math.isfinite(eq):
                return None
            listed_usd += eq_usd
            if eq != 0.0:
                # ``eq`` includes the open profit of the positions margined in this currency.
                open_pnl = float(detail.get("upl") or 0.0)
                if not math.isfinite(open_pnl):
                    return None
                held[ccy.upper()] = held.get(ccy.upper(), 0.0) + eq - open_pnl
                open_usd += open_pnl * eq_usd / eq
        total = float(row["totalEq"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (total > 0.0 and abs(listed_usd - total) <= 0.01 * total):
        return None
    return OkxCoinsHeld(held, open_usd)


async def fetch_okx_total_equity_and_upl_usd(
    exchange: ccxt.Exchange,
) -> tuple[float | None, float, bool]:
    """Read OKX unified-account total equity (USD, incl. open-position
    unrealized PnL) AND the sibling open-uPnL wedge from ONE raw
    ``private_get_account_balance`` response — no new HTTP round-trip.

    ccxt's unified ``fetch_balance()`` calls ``load_markets()`` →
    ``set_markets()`` → ``keysort(markets_by_id)`` → ``sorted()``, which raises
    ``TypeError: '<' not supported between 'str' and 'NoneType'`` on OKX in
    ccxt 4.5.x because a market carries a ``None`` id. The raw private call has
    no such dependency (it's the same path ``fetch_daily_pnl`` already uses for
    OKX bills). ``totalEq`` is OKX's own marked-to-USD account equity, which is
    exactly the initial-capital anchor the daily-return derivation needs;
    ``upl`` is the account-level open unrealized PnL EMBEDDED in that same
    marked-to-USD equity — the wedge a downstream subtract removes.

    Returns ``(equity_or_None, upl_float, upl_unreadable)``. Equity is None on
    any failure / non-positive value; upl is 0.0 when absent/null/non-numeric
    (never fabricated) and ``upl_unreadable`` marks that unreadable case (MUST-2)
    so the caller can DISTINGUISH a garbled/absent ``upl`` from a genuine 0.
    ``upl`` is read from the SAME ``data[0]`` object as ``totalEq`` — the mock is
    awaited exactly once (no second fetch).

    Phase 256: as a side channel (return value unchanged) the per-currency equity share of the
    same ``details`` is recorded for ``get_and_clear_last_okx_ccy_share``; it is reset here on
    every call, so a failed read leaves ``None`` rather than the previous read's shares.
    """
    _LAST_OKX_CCY_SHARE.set(None)
    _LAST_OKX_CCY_PRICE.set(None)
    _LAST_OKX_COINS_HELD.set(None)
    _LAST_ACCOUNT_EMPTY.set(False)
    try:
        raw = await exchange.private_get_account_balance()
    except Exception as e:  # noqa: BLE001
        # NEW-C13-10 parity: scrub before logging — signed-request errors can
        # embed the HMAC signature in str(e).
        logger.warning(
            "OKX raw account balance fetch failed: exc_class=%s scrubbed=%s",
            type(e).__name__, scrub_freeform_string(str(e)),
        )
        return None, 0.0, False
    data = (raw or {}).get("data") or []
    if not data or not isinstance(data, list):
        return None, 0.0, False
    row = data[0] if isinstance(data[0], dict) else {}
    # Phase 256: the live per-ccy share of this SAME response, for the unit-switch derive.
    _LAST_OKX_CCY_SHARE.set(_okx_ccy_share(row.get("details")))
    _LAST_OKX_CCY_PRICE.set(_okx_ccy_price(row.get("details")))
    _LAST_OKX_COINS_HELD.set(_okx_coins_held(row))
    upl, upl_unreadable = _okx_upl_or_zero(row.get("upl"))
    raw_eq = row.get("totalEq")
    if raw_eq is None:
        return None, upl, upl_unreadable
    try:
        eq = float(raw_eq)
    except (TypeError, ValueError):
        return None, upl, upl_unreadable
    _LAST_ACCOUNT_EMPTY.set(eq == 0.0)
    return (eq if eq > 0 else None), upl, upl_unreadable


async def fetch_okx_total_equity_usd(exchange: ccxt.Exchange) -> float | None:
    """Read OKX unified-account total equity (USD). Thin 2-tuple-preserving
    delegate to :func:`fetch_okx_total_equity_and_upl_usd` (equity element
    only) so existing callers/tests are byte-identical.

    Returns the equity float, or None on any failure / non-positive value.
    """
    eq, _upl, _unreadable = await fetch_okx_total_equity_and_upl_usd(exchange)
    return eq


async def fetch_account_equity_usd(
    exchange: ccxt.Exchange, venue: str,
) -> tuple[float | None, bool]:
    """Account-equity anchor in USD for the initial-capital anchor, dispatched
    by venue. OKX includes open-position unrealized PnL (raw ``totalEq``);
    Bybit returns the realized-basis wallet sum of every stable coin
    (``fetch_bybit_stable_wallet_with_status``, VREAD-01) and Binance the
    realized-basis USDT wallet figure.

    OKX is read via the raw ``totalEq`` endpoint (``fetch_okx_total_equity_usd``)
    because ccxt's unified ``fetch_balance()`` crashes on OKX in ccxt 4.5.x.
    Binance uses ``fetch_usdt_balance_with_status``. Bybit's ccxt ``total``
    is the coin ``walletBalance`` (ccxt 4.5.88 ``bybit.parse_balance``) and
    Binance's default spot ``total`` is free + locked (ccxt 4.5.88
    ``binance.parse_balance_custom``, spot), so neither includes open-position
    unrealized PnL.

    Returns ``(equity, balance_error)`` mirroring
    ``fetch_usdt_balance_with_status``: balance_error=True means the read
    failed (caller treats initial capital as heuristic / sets a DQ flag).
    """
    if venue == "okx":
        eq = await fetch_okx_total_equity_usd(exchange)
        return eq, eq is None
    if venue == "bybit":
        return await fetch_bybit_stable_wallet_with_status(exchange)
    return await fetch_usdt_balance_with_status(exchange)


async def fetch_account_equity_and_upnl_usd(
    exchange: ccxt.Exchange,
    venue: str,
    *,
    btc_close_reader: Callable[[], Awaitable[float | None]] | None = None,
    eur_rate_reader: Callable[[], Awaitable[float | None]] | None = None,
) -> tuple[float | None, bool, float, bool]:
    """Venue-dispatched account equity + companion open-uPnL wedge (SC-1).

    Returns ``(equity, balance_error, open_unrealized_usd, upnl_unreadable)`` —
    the third element is the open unrealized PnL EMBEDDED IN THE SPECIFIC ANCHOR
    FIELD, gated to the marked-to-market venues:

    * **OKX** — ``upl`` rides the SAME ``private_get_account_balance`` response
      as ``totalEq`` (no new fetch). The wedge is forced to 0.0 when there is
      no equity (a failed read has no trustworthy wedge). MUST-2:
      ``upnl_unreadable`` is True when ``totalEq`` read cleanly but ``upl`` was
      absent/garbled — the caller raises ``unrealized_pnl_unreadable`` so a
      partial/schema-drifted response is LOUD, not a silent 0 that embeds MTM.
    * **Bybit / Binance** — the anchor is realized-basis ``walletBalance``
      (ccxt 4.5.88 ``bybit.parse_balance``: ``total`` is the coin ``walletBalance``;
      ``binance.parse_balance_custom``, spot: ``total`` is free + locked). Bybit's
      anchor sums every stable coin's wallet balance
      (``fetch_bybit_stable_wallet_with_status``, VREAD-01); when the derive passes a
      ``btc_close_reader`` (Phase 301 UTAMARK, CONTEXT Q2) it also counts the BTC
      quantity at that stored close (``fetch_bybit_anchor_with_btc``) and another
      non-stable coin still stays out. Binance takes the same readers over its spot and
      USDⓈ-M futures wallets together (309 FLOWCARRY, ``read_wallet_balance``). The wedge is
      STRUCTURALLY 0.0 by construction, so a downstream subtract can never
      double-count (Q2 / Pitfall 2). Returning a non-zero wedge here is the
      double-count bug — it is hard-coded 0.0, NOT a read field, so it is never
      "unreadable" (there is no field to read → ``upnl_unreadable`` is False).
      The reconstruct anchor (``equity_reconstruction._fetch_current_equity``) is
      the mark-to-market basis and adds position uPnL for these venues: a
      different basis from this realized-basis anchor, and not a double count
      (Phase 167.2.1.1).

    ``fetch_account_equity_usd`` (the 2-tuple) is left intact for allocator /
    other callers. ``btc_close_reader`` defaults to ``None``, which is exactly the
    stable-only Bybit anchor every other caller reads. ``eur_rate_reader`` (Phase 291
    FX-03) is read on the same arm, with or without the close reader.
    """
    if venue == "okx":
        eq, upl, upl_unreadable = await fetch_okx_total_equity_and_upl_usd(exchange)
        return (
            eq,
            eq is None,
            (upl if eq is not None else 0.0),
            (upl_unreadable if eq is not None else False),
        )
    if venue in ("bybit", "binance"):
        if btc_close_reader is not None or eur_rate_reader is not None:
            equity, balance_error = await fetch_bybit_anchor_with_btc(
                exchange, btc_close_reader, eur_rate_reader=eur_rate_reader,
            )
        else:
            equity, balance_error = await fetch_bybit_stable_wallet_with_status(exchange)
        return equity, balance_error, 0.0, False
    equity, balance_error = await fetch_usdt_balance_with_status(exchange)
    return equity, balance_error, 0.0, False


# ---------------------------------------------------------------------------
# Phase 19 / BACKBONE-06 — fetch_mark_prices for open-perp valuation.
# ---------------------------------------------------------------------------
# 60s in-process cache prevents fan-out hammering the broker on every
# equity-curve recompute. Mirrors the existing in-process cache pattern
# elsewhere in services/ (e.g. key_permissions._FAIL_CLOSED).
import time

_MARK_PRICE_CACHE: dict[str, tuple[float, float]] = {}
_MARK_PRICE_TTL_S = 60.0


async def fetch_mark_prices(
    exchange: ccxt.Exchange,
    instruments: list[str],
) -> dict[str, float]:
    """Phase 19 / BACKBONE-06. Fetch current mark prices for open perp instruments.

    60s in-process cache prevents fan-out hammering on equity-curve
    recompute. Returns ``{symbol: price}`` for every requested symbol that
    has a mark; symbols missing on the exchange are absent from the dict
    (caller decides what to do — typical CSV path supplies an empty list).

    Per-exchange branches:
      * OKX:     ``public_get_public_mark_price({"instId": sym})`` →
                 ``data[0].markPx``.
      * Binance: ``fapipublic_get_premiumindex()`` (mark-price endpoint;
                 returns a list keyed by ``symbol`` + ``markPrice``).
      * Bybit:   ``public_get_v5_market_tickers({"category": "linear"})``
                 → ``result.list[*].markPrice``.

    Failures are logged at warning level; the symbol simply does not appear
    in the returned dict. The caller should fall back to the entry price
    or treat the open position as flat.
    """
    now = time.monotonic()
    result: dict[str, float] = {}
    to_fetch: list[str] = []
    for sym in instruments or []:
        cached = _MARK_PRICE_CACHE.get(sym)
        if cached and cached[1] > now:
            result[sym] = cached[0]
        else:
            to_fetch.append(sym)

    if not to_fetch:
        return result

    if exchange.id == "okx":
        # CR-perf-1 — wrap per-symbol calls in asyncio.gather so a portfolio
        # with N open perps takes ~one round-trip instead of N sequential
        # ones. OKX has no instType-wide batch endpoint that returns a
        # single-shot list of mark prices, so we still fan out one request
        # per symbol — but in parallel. return_exceptions=True keeps a
        # single failed symbol from torpedoing the whole batch.
        async def _fetch_one(sym: str) -> tuple[str, float | None]:
            try:
                resp = await exchange.public_get_public_mark_price(
                    {"instId": sym}
                )
                rows = (resp or {}).get("data") or []
                if not rows:
                    return sym, None
                return sym, float(rows[0]["markPx"])
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "fetch_mark_prices OKX failed for %s: %s", sym, exc
                )
                return sym, None

        gathered = await asyncio.gather(
            *(_fetch_one(s) for s in to_fetch), return_exceptions=False
        )
        for sym, price in gathered:
            if price is None:
                continue
            result[sym] = price
            _MARK_PRICE_CACHE[sym] = (price, now + _MARK_PRICE_TTL_S)
    elif exchange.id == "binance":
        try:
            resp = await exchange.fapipublic_get_premiumindex()
            rows = resp if isinstance(resp, list) else []
            wanted = set(to_fetch)
            for row in rows:
                sym = row.get("symbol")
                if sym in wanted:
                    try:
                        price = float(row["markPrice"])
                    except (KeyError, TypeError, ValueError) as exc:
                        # PR #181 take-2 silent-failure-hunter HIGH F3:
                        # the prior bare `continue` silently dropped any
                        # row whose markPrice was missing or malformed.
                        # Caller (per docstring above) treats absent
                        # symbols as flat positions in equity-curve
                        # recompute — schema drift would silently corrupt
                        # valuation. Mirror the OKX per-symbol WARNING.
                        logger.warning(
                            "fetch_mark_prices Binance: dropping sym=%s unparseable markPrice=%r: %s",
                            sym, row.get("markPrice"), exc,
                        )
                        continue
                    result[sym] = price
                    _MARK_PRICE_CACHE[sym] = (
                        price,
                        now + _MARK_PRICE_TTL_S,
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning("fetch_mark_prices Binance failed: %s", exc)
    elif exchange.id == "bybit":
        try:
            resp = await exchange.public_get_v5_market_tickers(
                {"category": "linear"}
            )
            tickers = (resp or {}).get("result", {}).get("list", []) or []
            wanted = set(to_fetch)
            for row in tickers:
                sym = row.get("symbol")
                if sym in wanted:
                    try:
                        price = float(row["markPrice"])
                    except (KeyError, TypeError, ValueError) as exc:
                        # PR #181 take-2 silent-failure-hunter HIGH F3:
                        # same silent-drop pattern as Binance — log the
                        # symbol that was dropped so schema drift surfaces.
                        logger.warning(
                            "fetch_mark_prices Bybit: dropping sym=%s unparseable markPrice=%r: %s",
                            sym, row.get("markPrice"), exc,
                        )
                        continue
                    result[sym] = price
                    _MARK_PRICE_CACHE[sym] = (
                        price,
                        now + _MARK_PRICE_TTL_S,
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning("fetch_mark_prices Bybit failed: %s", exc)
    else:
        logger.warning(
            "fetch_mark_prices: unknown exchange.id=%s", exchange.id
        )

    return result


def _reset_mark_price_cache_for_tests() -> None:
    """Test-only helper: clear the in-process mark-price cache."""
    _MARK_PRICE_CACHE.clear()
