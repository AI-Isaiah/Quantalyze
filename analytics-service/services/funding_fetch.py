"""Funding-fee ingestion for perpetual futures.

Three exchange-specific normalizers that fetch signed funding payments
from Binance (fapiprivate_get_income with incomeType=FUNDING_FEE), OKX
(private_get_account_bills with type=8), and Bybit
(private_get_v5_account_transaction_log with SETTLEMENT type filter).

All three return a uniform list of dicts ready for UPSERT into the
funding_fees table (migration 044). The match_key column is computed
client-side as a deterministic bucket across the 8-hour funding cycle,
so repeated runs are idempotent via ON CONFLICT (match_key) DO NOTHING.

Why client-side match_key (not a DB generated column)?
  - Bybit rotates transaction IDs across responses; primary dedup on
    raw exchange IDs fails.
  - Binance/OKX/Bybit all pay funding on an 8-hour cycle (00:00, 08:00,
    16:00 UTC). Bucketing to that cadence gives one canonical row per
    window.
  - Python-computed key lets the backfill script and the sync_funding
    worker use the identical hashing logic with no DB dependency.

Shared upsert helpers (serialize_funding_row, upsert_funding_rows) live
here so both job_worker.py and scripts/backfill_funding.py use identical
serialization and conflict-resolution logic.

Symbol normalization note (H-0668 / M-0923 / M-0924, audit-2026-05-07):
OKX ``instId`` like ``BTC-USDT-SWAP`` is normalized to ``BTCUSDTSWAP`` for
storage, and the trades pipeline must produce the same string — funding
attribution joins positions and funding rows by exact ``symbol`` string
equality, so any drift silently zero-matches OKX funding. Both producers
now route through the single ``normalize_symbol(exchange, raw)`` helper in
``services.exchange`` (the helper this note previously asked for), so the
hand-sync trap is closed by construction rather than by convention.
"""
from __future__ import annotations

import logging
import math
from collections.abc import Sequence
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Literal, TypedDict

import ccxt.async_support as ccxt
from supabase import Client

import services.exchange as _exchange
from services.binance_income import (
    BinanceIncomeCeilingExceeded,
    binance_income_walk_start_ms,
    walk_binance_income,
)
from services.db import db_execute
from services.exchange import EXCHANGE_CLASSES, aclose_exchange, create_exchange, normalize_symbol
from services.exchange_pagination import (
    PageRequest,
    PageResult,
    PaginationCeilingExceeded,
    ProviderPaginationContract,
    _windows,
    walk_paginated,
)
from services.price_rule import is_stable_value
from services.redact import scrub_freeform_string

logger = logging.getLogger("quantalyze.analytics.funding_fetch")


# Binance's page size lives in services.binance_income (BINANCE_INCOME_LIMIT).
# OKX caps at 100 per page.
OKX_PAGE_SIZE = 100
# Bybit v5 transaction-log caps at 50 per page.
BYBIT_PAGE_SIZE = 50

# Safety cap on exchange pagination.
# OKX 100/page, Bybit 50/page × MAX_PAGES=200 → caps at 20k, 10k rows
# respectively per fetch run. (Binance funding is a window walk, not a page loop.)
MAX_PAGES = 200

# NEW-C30-01: Bybit V5 /account/transaction-log caps any single request
# to a 7-day startTime→endTime window.  Walking multiple windows is
# required for any backfill or stale-checkpoint sync older than 7 days.
# Mirrors the same fix applied to fetch_daily_pnl (BYBIT_PNL_WINDOW_MS in
# exchange.py fetch_daily_pnl).
BYBIT_FUNDING_WINDOW_MS: int = 7 * 24 * 60 * 60 * 1000  # 7-day cap per request
# When since_ms is None (first-ever sync), default to 365 days back so a
# new API key on a 1-year-old account captures its full history without
# an unbounded walk (365 / 7 ≈ 52 windows × 2 categories = 104 calls).
BYBIT_FUNDING_DEFAULT_LOOKBACK_DAYS: int = 365

# Batch size for UPSERT into funding_fees. Shared with job_worker.py and
# scripts/backfill_funding.py to keep all three callers consistent.
# 500 (was 100): the 1h match_key bucket persists up to 8x more rows for
# sub-8h-cadence symbols, so the old size meant ~8x more round-trips on
# first-sync/backfill; 500 rows is still far under PostgREST body limits.
FUNDING_UPSERT_BATCH_SIZE = 500


class FundingFetchCeilingExceeded(PaginationCeilingExceeded):
    """Raised when a paginator exhausts ``MAX_PAGES`` while the exchange
    still indicates more data is available.

    Phase-4 red-team (audit-2026-05-07, finding red-team:289 conf=8): the
    Phase-2 hardening promoted every other partial-completion mode
    (page-N exception, OKX shape mismatch, missing endpoint) from
    silent-warn to re-raise. Hitting ``MAX_PAGES`` while the exchange
    still has more rows (Binance: a window the income walk cannot finish,
    a full one-millisecond window or a spent request cap; OKX: full final page + non-empty ``after_id``;
    Bybit: non-empty ``nextPageCursor``) was the only remaining silent
    truncation. Bybit is the worst exposure — at limit=50 × 200 pages =
    10k rows per category, a multi-pair whale strategy backfilling
    >3 months easily exceeds it.
    Raising here lets ``run_sync_funding_job`` classify the job as
    transient-failed and Sentry surfaces the trace.
    """


class FundingRowsMalformed(RuntimeError):
    """Raised, only when a fetcher is called with ``on_malformed="raise"``,
    when its walk dropped at least one malformed row.

    186 D-05 (funding half): a funding read that dropped a row is incomplete,
    and the per-key derive must refuse that key by name instead of computing
    returns from the short read. The message carries the venue and the count
    only, never a symbol, amount, row id or strategy id, so it is safe to
    log and to persist as a refusal reason. Every other caller keeps the
    default ``on_malformed="drop"`` and today's drop-and-warn behaviour.
    """


def _raise_if_malformed(
    venue: str, dropped: int, on_malformed: Literal["drop", "raise"]
) -> None:
    if on_malformed == "raise" and dropped > 0:
        raise FundingRowsMalformed(
            f"{venue} funding read dropped {dropped} malformed row(s)"
        )


# ---------------------------------------------------------------------------
# Row contract — TypedDict mirrors funding_fees columns (M-0929)
# ---------------------------------------------------------------------------


class FundingFeeRow(TypedDict):
    """Producer-side contract for one funding_fees row.

    Mirrors the table columns from migration 044 minus auto-generated
    ``id``/``created_at``. A producer typo in any key would previously
    silently insert a malformed row that failed downstream parsing — now
    callers using this TypedDict get a type-checker hit.
    """

    strategy_id: str
    exchange: str
    symbol: str
    amount: Decimal
    currency: str
    timestamp: datetime
    match_key: str
    raw_data: dict[str, Any]


# Whitelist of keys preserved from the raw exchange payload into
# funding_fees.raw_data. Defense-in-depth (L-0052 / M-0931): minimize
# accidental PII/secret echo and guarantee JSON-serializability across
# ccxt versions by limiting to known scalars / well-known IDs.
_RAW_DATA_WHITELIST: tuple[str, ...] = (
    # Binance fapiprivate_get_income
    "tranId", "income", "incomeType", "asset", "time",
    # OKX private_get_account_bills (type=8)
    "billId", "instId", "pnl", "ccy", "ts",
    # Bybit private_get_v5_account_transaction_log
    "id", "funding", "change", "cashFlow", "transactionTime", "created_time",
    "category",
    # Shared across producers
    "symbol", "type", "currency",
)


def _sanitize_raw(value: Any) -> Any:
    """Recursively coerce a value to a JSON-serializable shape.

    Defends against ccxt response payloads carrying non-JSON-native types
    (Decimal, datetime, sets, ccxt internal classes) that would otherwise
    raise ``TypeError`` inside supabase-py's json.dumps and cause the
    enclosing upsert batch to fail (M-0931). The output is safe to feed
    into PostgREST as a JSONB column.
    """
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, (set, frozenset, tuple, list)):
        return [_sanitize_raw(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _sanitize_raw(v) for k, v in value.items()}
    # Fallback: stringify ccxt internal classes / enums so the row still
    # round-trips. Better than dropping the row to errors[].
    return str(value)


def _extract_raw_data(raw_item: dict[str, Any]) -> dict[str, Any]:
    """Project ``raw_item`` onto the whitelist + sanitize each value.

    Keys not in ``_RAW_DATA_WHITELIST`` are dropped; values are passed
    through :func:`_sanitize_raw` so the result is always JSON-safe.
    """
    return {
        key: _sanitize_raw(raw_item.get(key))
        for key in _RAW_DATA_WHITELIST
        if key in raw_item
    }


# ---------------------------------------------------------------------------
# Match key — deterministic 8-hour bucket dedup
# ---------------------------------------------------------------------------


# H-1099: Per-exchange funding cadence. Binance has been progressively
# moving newer pairs to a 4-hour funding cycle (BTCDOMUSDT etc.), and a
# single pair can switch cadence mid-history. Bucketing every event to 8h
# silently collapsed half of Binance 4h-cycle events onto the same
# match_key, where ON CONFLICT DO NOTHING dropped the second one.
#
# BYB-02 (2026-07-04, reconcile run 4): Bybit does the SAME — its perps run
# dynamic 1h/4h/8h cadences per symbol (prod hour histogram peaks at the 4h
# grid), and the 8h bucket silently dropped >half the funding rows for the
# live Bybit strategy (~$32k net over 180d). OKX also supports dynamic
# sub-8h cadences. The bucket only needs to be stable for the SAME
# settlement refetched (dedup across archive/recent overlap and cursor
# re-reads) — settlements land on hour boundaries, so 1h is the widest
# bucket that can never collapse two distinct settlements.
# Migration 20260704150835 re-keys existing bybit/okx rows to 1h.
#
# ⚠ The floor-bucket dedup axis is ONLY valid for exchanges whose
# settlement timestamps are boundary-aligned. Continuous-funding venues
# (Deribit accrues funding at position events with arbitrary intra-hour
# timestamps) MUST NOT be registered here with any bucket width — they
# need a different dedup axis (native record id or exact-timestamp key)
# AND a funding_fees_exchange_check constraint update (20260602180000
# admits only binance/okx/bybit).
_FUNDING_BUCKET_HOURS: dict[str, int] = {
    "binance": 1,
    "okx": 1,
    "bybit": 1,
}


def _bucket_8h(ts: datetime) -> str:
    """Round a UTC datetime down to its 8-hour funding window start.

    Windows: [00:00, 08:00), [08:00, 16:00), [16:00, 24:00) UTC.
    Returns an ISO-like string suitable for embedding in a match_key.

    Thin wrapper retained so the boundary-regression test
    ``TestBucket8hBoundary`` can pin the window-floor arithmetic without
    importing the per-exchange dispatcher. Since BYB-02 no production
    match_key path uses an 8h bucket (every exchange in
    ``_FUNDING_BUCKET_HOURS`` is 1h) — this exists purely as historical
    arithmetic coverage. For match_key construction prefer
    :func:`_bucket_for_exchange`.
    """
    return _bucket_for_exchange(ts, hours=8)


def _bucket_for_exchange(ts: datetime, hours: int) -> str:
    """Round a UTC datetime down to a ``hours``-wide window start.

    ``hours`` must be a divisor of 24 (1, 2, 3, 4, 6, 8, 12, 24); the
    funding cadences in scope (1h/4h/8h) all satisfy this.
    """
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    else:
        ts = ts.astimezone(timezone.utc)
    hour_bucket = (ts.hour // hours) * hours
    bucketed = ts.replace(hour=hour_bucket, minute=0, second=0, microsecond=0)
    return bucketed.strftime("%Y-%m-%dT%H:%M:%S+00:00")


def _build_match_key(
    strategy_id: str, exchange: str, symbol: str, ts: datetime
) -> str:
    # Phase-4 red-team (audit-2026-05-07, finding red-team:194 conf=8):
    # the previous `_FUNDING_BUCKET_HOURS.get(exchange, 8)` silently
    # bucketed an unknown exchange at 8h — exactly the H-1099 latent bug
    # for any future sub-8h cadence (e.g. a 4h 'deribit'). Producers
    # MUST register their funding cadence before being added to
    # ``EXCHANGE_CLASSES``. The dispatcher at :func:`fetch_funding`
    # already raises ``ValueError`` for unsupported exchanges; mirror
    # that fail-loud contract here so a missing dict entry surfaces at
    # the producer rather than as silent 50% data loss months later.
    if exchange not in _FUNDING_BUCKET_HOURS:
        raise KeyError(
            f"Add {exchange!r} to _FUNDING_BUCKET_HOURS before fetching "
            f"its funding (no implicit 8h fallback — see H-1099)"
        )
    hours = _FUNDING_BUCKET_HOURS[exchange]
    return (
        f"{strategy_id}:{exchange}:{symbol}:"
        f"{_bucket_for_exchange(ts, hours=hours)}"
    )


def _normalize_funding_row(
    strategy_id: str,
    exchange: str,
    symbol: str,
    amount_raw: Any,
    ts_raw: Any,
    currency: str,
    raw_item: dict[str, Any],
) -> "FundingFeeRow | None":
    """Build a uniform funding_fees row from raw exchange fields.

    Computes the match_key and handles Decimal conversion. Returns None on
    parse failure; callers MUST increment their per-fetcher dropped-row
    counter (``dropped`` in Binance/Bybit, ``nonlocal_dropped[0]`` in OKX)
    and emit the M-0930 structured WARN so the worker can surface a
    data-quality flag rather than silently UPSERTing partial coverage.
    """
    if not symbol:
        return None
    if amount_raw is None:
        return None
    try:
        amount = Decimal(str(amount_raw))
    except Exception:
        return None

    ts = _parse_ts_ms(ts_raw)
    if ts is None:
        return None

    return FundingFeeRow(
        strategy_id=strategy_id,
        exchange=exchange,
        symbol=symbol,
        amount=amount,
        currency=currency or "USDT",
        timestamp=ts,
        match_key=_build_match_key(strategy_id, exchange, symbol, ts),
        raw_data=_extract_raw_data(raw_item),
    )


def _parse_ts_ms(value: Any) -> "datetime | None":
    """Parse an exchange timestamp (string or int millis) into UTC datetime.

    Returns None on parse failure so callers can skip the row.
    """
    if value is None:
        logger.warning("Failed to parse timestamp: %s", value)
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(int(value) / 1000, tz=timezone.utc)
    if isinstance(value, str):
        if value.isdigit():
            return datetime.fromtimestamp(int(value) / 1000, tz=timezone.utc)
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            logger.warning("Failed to parse timestamp: %s", value)
            return None
    logger.warning("Failed to parse timestamp: %s", value)
    return None


# ---------------------------------------------------------------------------
# Binance
# ---------------------------------------------------------------------------

async def fetch_funding_binance(
    exchange: ccxt.Exchange,
    strategy_id: str,
    since_ms: int | None,
    *,
    on_malformed: Literal["drop", "raise"] = "drop",
) -> list[FundingFeeRow]:
    """Fetch signed funding fees from Binance fapiprivate_get_income.

    Phase 274 BINANCEINCOME: the read is ``services.binance_income.walk_binance_income``
    with ``incomeType=FUNDING_FEE``. It walks 7-day windows oldest first, sends both bounds on
    every request, splits a full reply at its midpoint (so the result does not depend on the
    order the venue returns rows in), and deduplicates by (``tranId``, ``incomeType``), so the
    derive's in-memory funding is never double counted.

    The walk starts on the same UTC day as realized P&L (``binance_income_walk_start_ms``):
    ``since_ms=None`` (the derive) starts at the UTC midnight of now minus 85 days, so funding
    is not only Binance's default last 7 days, and a sync checkpoint older than that reach is
    clamped to it.

    A window the walk cannot finish (a full one-millisecond window, or a spent request cap)
    raises :class:`FundingFetchCeilingExceeded` (audit-2026-05-07 red-team:289), never a short
    read; the derive refuses with ``funding_truncated`` and the sync job classifies the job as
    transient-failed. No deadline is passed: neither caller gives this read one (the derive
    bounds it with ``asyncio.wait_for``).

    Signed amount: Binance returns `income` as a signed string — negative
    = paid, positive = received. Preserved verbatim via Decimal to avoid
    float drift.
    """
    rows: list[FundingFeeRow] = []
    dropped = 0
    # The clock is read through the module at call time so a test's patch of
    # ``services.exchange._now_ms`` lands.
    read_now = _exchange._now_ms()
    start = binance_income_walk_start_ms(read_now, since_ms)

    try:
        data = await walk_binance_income(
            exchange.fapiprivate_get_income,
            income_types=("FUNDING_FEE",),
            start_ms=start,
            now_ms=read_now,
            deadline=math.inf,
            monotonic=_exchange._monotonic,
        )
    except BinanceIncomeCeilingExceeded as exc:
        logger.error(
            "Binance funding_fetch walk ceiling (%s) for strategy %s after %d completed rows",
            exc.reason, strategy_id, len(exc.completed_rows),
        )
        raise FundingFetchCeilingExceeded(
            "Binance funding_fetch window walk could not read a window completely"
        ) from exc
    except Exception as exc:
        # C-0322 / H-1103: a failed request silently truncated results and
        # the worker reported DONE with partial rows. Promote to error
        # log + re-raise so run_sync_funding_job classifies the job as
        # transient-failed and retries (Sentry catches the trace). Log the
        # class and scrubbed text only: the raw exception can carry the signed URL.
        logger.error(
            "Binance funding fetch failed for strategy %s: %s: %s",
            strategy_id, type(exc).__name__, scrub_freeform_string(str(exc)),
        )
        raise

    for item in data:
        # Defense-in-depth: filter by incomeType even though we asked
        # for FUNDING_FEE (some exchange variants return extras).
        if item.get("incomeType") != "FUNDING_FEE":
            continue

        raw_asset = item.get("asset")
        asset = raw_asset if isinstance(raw_asset, str) else ""
        row = _normalize_funding_row(
            strategy_id=strategy_id,
            exchange="binance",
            symbol=item.get("symbol") or "",
            amount_raw=item.get("income"),
            ts_raw=item.get("time"),
            currency=asset,
            raw_item=item,
        )
        if row is None:
            dropped += 1
            continue
        # 274 SF-M4: funding is stored as USD. A nonzero amount in a blank or non-stable asset
        # (BNB, BTC) is a unit, not dollars, so it is a malformed row: dropped and counted, and
        # refused under on_malformed="raise". A zero amount contributes nothing and passes.
        if row["amount"] != 0 and not (asset and is_stable_value(asset)):
            dropped += 1
            continue

        rows.append(row)

    # M-0930 / specialist:silent-failure-hunter: emit a structured warn
    # when normalize_funding_row dropped rows. Production filters at
    # WARN+; a non-zero count means a Binance field-shape regression.
    if dropped > 0:
        logger.warning(
            "binance funding_fetch: dropped %d malformed rows for "
            "strategy %s (kept %d)",
            dropped, strategy_id, len(rows),
        )
    _raise_if_malformed("binance", dropped, on_malformed)
    logger.info(
        "binance funding_fetch: %d rows for strategy %s", len(rows), strategy_id
    )
    return rows


# ---------------------------------------------------------------------------
# OKX
# ---------------------------------------------------------------------------

async def fetch_funding_okx(
    exchange: ccxt.Exchange,
    strategy_id: str,
    since_ms: int | None,
    *,
    on_malformed: Literal["drop", "raise"] = "drop",
) -> list[FundingFeeRow]:
    """Fetch signed funding fees from OKX private_get_account_bills type=8.

    OKX caps recent bills at 3 months; the archive endpoint
    (account/bills-archive) covers older history. We call the archive
    endpoint when since_ms is older than ~90 days.
    """
    rows: list[FundingFeeRow] = []
    # M-0930 / specialist:silent-failure-hunter: counter for rows that
    # _normalize_funding_row drops. Wrapped in a list so the nested
    # _paginate closure can mutate without a ``nonlocal`` declaration.
    nonlocal_dropped: list[int] = [0]
    three_months_ago_ms = int(
        (datetime.now(timezone.utc).timestamp() - 90 * 86400) * 1000
    )
    # since_ms IS None means "full history" — the recent /account/bills endpoint
    # only retains ~3 months, so a full backfill MUST also hit the archive or
    # all funding older than 90 days is silently dropped. Pre-fix this gate read
    # `since_ms is not None and ...`, so the full-history caller
    # (derive_broker_dailies / first sync) got only 90 days of funding while
    # realized PnL spanned inception — corrupting the equity anchor for any OKX
    # account older than 3 months. Mirror the realized path's convention
    # (services.exchange.fetch_daily_pnl `should_fetch_archive`). Recent +
    # archive overlap is deduped by match_key below, so fetching both is safe.
    need_archive = since_ms is None or since_ms < three_months_ago_ms

    async def _paginate(endpoint_name: str) -> None:
        endpoint = getattr(exchange, endpoint_name, None)
        if endpoint is None:
            # M-0925 / M-0926 / M-0927: silent return on missing endpoint
            # made ccxt version drift invisible — strategies with >90d
            # history silently lost their archive coverage. Raise so the
            # worker classifies as failed and on-call sees a Sentry trace.
            raise RuntimeError(
                f"OKX endpoint {endpoint_name} missing on ccxt "
                f"{getattr(ccxt, '__version__', 'unknown')} — funding "
                f"ingestion would be incomplete"
            )
        after_id = ""
        for page_idx in range(MAX_PAGES):
            params: dict[str, str] = {
                "type": "8",
                "limit": str(OKX_PAGE_SIZE),
            }
            if since_ms is not None:
                params["begin"] = str(since_ms)
            if after_id:
                params["after"] = after_id

            try:
                result = await endpoint(params)
            except Exception as exc:
                # C-0322 / H-1103: re-raise instead of silently returning
                # so partial pagination becomes a retryable job failure.
                logger.error(
                    "OKX %s funding fetch failed page %d for strategy %s: %s",
                    endpoint_name, page_idx, strategy_id, exc,
                )
                raise

            if not isinstance(result, dict):
                # M-0928: shape mismatch was a silent return; surface it
                # as a searchable error so we know when OKX changes the
                # response envelope (vs. the legit empty-data path below).
                logger.error(
                    "OKX %s returned unexpected shape for strategy %s: "
                    "type=%s",
                    endpoint_name, strategy_id, type(result).__name__,
                )
                raise RuntimeError(
                    f"OKX {endpoint_name} returned non-dict response: "
                    f"{type(result).__name__}"
                )
            data = result.get("data", [])
            if not isinstance(data, list):
                logger.error(
                    "OKX %s 'data' field is non-list for strategy %s: "
                    "type=%s",
                    endpoint_name, strategy_id, type(data).__name__,
                )
                raise RuntimeError(
                    f"OKX {endpoint_name} returned non-list 'data': "
                    f"{type(data).__name__}"
                )
            if not data:
                return

            for item in data:
                inst_id = item.get("instId", "") or ""
                symbol = normalize_symbol("okx", inst_id)
                row = _normalize_funding_row(
                    strategy_id=strategy_id,
                    exchange="okx",
                    symbol=symbol,
                    amount_raw=item.get("pnl"),
                    ts_raw=item.get("ts"),
                    currency=item.get("ccy", "USDT") or "USDT",
                    raw_item=item,
                )
                if row is None:
                    nonlocal_dropped[0] += 1
                    continue
                rows.append(row)

            after_id = data[-1].get("billId", "") or ""
            if len(data) < OKX_PAGE_SIZE or not after_id:
                return
        else:
            # Phase-4 red-team (audit-2026-05-07, red-team:289 conf=8):
            # exhausted MAX_PAGES while ``after_id`` still points at a
            # next page AND the final page was full. Promote the silent
            # truncation to a re-raise — symmetric with the post-Phase-2
            # philosophy that every other partial-completion path raises.
            logger.error(
                "OKX %s funding_fetch hit MAX_PAGES=%d ceiling for "
                "strategy %s with after_id=%s (more rows remain)",
                endpoint_name, MAX_PAGES, strategy_id, after_id,
            )
            raise FundingFetchCeilingExceeded(
                f"OKX {endpoint_name} exhausted MAX_PAGES={MAX_PAGES} "
                f"with cursor still active for strategy {strategy_id}"
            )

    await _paginate("private_get_account_bills")
    if need_archive:
        await _paginate("private_get_account_bills_archive")

    # Dedup by match_key (archive + recent may overlap)
    seen: set[str] = set()
    deduped: list[FundingFeeRow] = []
    for row in rows:
        if row["match_key"] in seen:
            continue
        seen.add(row["match_key"])
        deduped.append(row)

    if nonlocal_dropped[0] > 0:
        logger.warning(
            "okx funding_fetch: dropped %d malformed rows for "
            "strategy %s (kept %d, after dedup %d)",
            nonlocal_dropped[0], strategy_id, len(rows), len(deduped),
        )
    _raise_if_malformed("okx", nonlocal_dropped[0], on_malformed)
    logger.info(
        "okx funding_fetch: %d rows (%d after dedup) for strategy %s",
        len(rows), len(deduped), strategy_id,
    )
    return deduped


# ---------------------------------------------------------------------------
# Bybit (new endpoint: v5/account/transaction-log)
# ---------------------------------------------------------------------------

async def fetch_funding_bybit(
    exchange: ccxt.Exchange,
    strategy_id: str,
    since_ms: int | None,
    *,
    on_malformed: Literal["drop", "raise"] = "drop",
    until_ms: int | None = None,
) -> list[FundingFeeRow]:
    """Fetch signed funding fees from Bybit v5/account/transaction-log.

    Filters for type=SETTLEMENT which covers perpetual funding settlements.
    Unlike private_get_v5_position_closed_pnl (which mixes realized trade
    P&L with funding into one number), this endpoint isolates funding only.

    NEW-C30-01: Bybit V5 caps a single request's time range to 7 days
    (startTime -> endTime <= 7 days). We walk [start_ms, now_ms] in 7-day
    windows, passing both startTime and endTime; cursor pagination continues
    within each window. since_ms=None defaults to 365 days back.

    M-0921: Bybit perpetuals split into 'linear' (USDT-quoted) and 'inverse'
    (coin-margined). Each category is a separate call; the inverse call can
    4xx for keys lacking inverse permission and is gracefully skipped.

    B18: the window walk + category fan-out + page loop + MAX_PAGES ceiling
    now run through the unified ``walk_paginated`` driver. This function only
    declares the contract and supplies the provider callback (param building,
    response-shape validation, row normalisation, cursor extraction). The
    bimodal stop discipline is declared, not hand-rolled: Bybit is
    cursor-authoritative (``stop_on_short_page=False``) and funding has no
    stuck-cursor guard (``stuck_cursor_is_stop=False`` -> a stuck cursor
    exhausts to the ceiling rather than stopping), preserving the exact
    pre-B18 behaviour.

    Phase 223 C27: ``until_ms`` is the inclusive end of the walk (default: the
    fetch-time clock). With ``since_ms=None`` the 365-day lookback is measured
    back from ``until_ms``. An empty or inverted range (``until_ms`` at or
    before the start) sends no request and returns [].
    """
    dropped = [0]  # boxed for the closure

    now_ms = (
        until_ms
        if until_ms is not None
        else int(datetime.now(timezone.utc).timestamp() * 1000)
    )

    async def _fetch_page(req: PageRequest) -> PageResult[FundingFeeRow]:
        params: dict[str, str] = {
            "category": req.inst_type or "",
            "type": "SETTLEMENT",
            "limit": str(BYBIT_PAGE_SIZE),
            # NEW-C30-01: always pass both startTime and endTime so Bybit
            # constrains the result to [window_start, window_end] (<= 7 days).
            "startTime": str(req.window_start),
            "endTime": str(req.window_end),
        }
        if req.cursor:
            params["cursor"] = req.cursor

        try:
            result = await exchange.private_get_v5_account_transaction_log(params)
        except ccxt.BadRequest as exc:
            # C13-10: the signed endpoint embeds &signature= in error URLs; scrub.
            if req.inst_type == "inverse":
                # review/H-03: a PermissionDenied/BadRequest on ANY page of the
                # inverse category means the key lacks inverse scope -> skip
                # inverse gracefully (the linear call already succeeded).
                logger.warning(
                    "Bybit inverse category returned BadRequest for strategy %s "
                    "window=[%s,%s] (likely API key lacks inverse permission); "
                    "skipping inverse: exc_class=%s scrubbed=%s",
                    strategy_id, req.window_start, req.window_end,
                    type(exc).__name__, scrub_freeform_string(str(exc)),
                )
                return PageResult(rows=[], is_empty=True, skip_inst_type=True)
            logger.error(
                "Bybit funding fetch BadRequest category=%s window=[%s,%s] for "
                "strategy %s: exc_class=%s scrubbed=%s",
                req.inst_type, req.window_start, req.window_end, strategy_id,
                type(exc).__name__, scrub_freeform_string(str(exc)),
            )
            raise
        except ccxt.PermissionDenied as exc:
            if req.inst_type == "inverse":
                logger.warning(
                    "Bybit inverse category PermissionDenied for strategy %s "
                    "window=[%s,%s]; skipping inverse: exc_class=%s scrubbed=%s",
                    strategy_id, req.window_start, req.window_end,
                    type(exc).__name__, scrub_freeform_string(str(exc)),
                )
                return PageResult(rows=[], is_empty=True, skip_inst_type=True)
            logger.error(
                "Bybit funding fetch PermissionDenied category=%s window=[%s,%s] "
                "for strategy %s: exc_class=%s scrubbed=%s",
                req.inst_type, req.window_start, req.window_end, strategy_id,
                type(exc).__name__, scrub_freeform_string(str(exc)),
            )
            raise
        except Exception as exc:
            # C-0322 / H-1103: re-raise so the worker classifies transient-failed.
            logger.error(
                "Bybit funding fetch failed category=%s window=[%s,%s] for "
                "strategy %s: exc_class=%s scrubbed=%s",
                req.inst_type, req.window_start, req.window_end, strategy_id,
                type(exc).__name__, scrub_freeform_string(str(exc)),
            )
            raise

        # Phase-4 red-team (M-0928): a non-dict response, non-dict ``result``
        # field, or non-list ``list`` is the silent-truncation pattern. Fail
        # loud instead of reporting SUCCESS on zero rows.
        if not isinstance(result, dict):
            logger.error(
                "Bybit transaction-log returned unexpected shape for strategy "
                "%s category=%s: type=%s",
                strategy_id, req.inst_type, type(result).__name__,
            )
            raise RuntimeError(
                f"Bybit transaction-log returned non-dict response: "
                f"{type(result).__name__}"
            )
        inner = result.get("result")
        if not isinstance(inner, dict):
            logger.error(
                "Bybit transaction-log 'result' field is non-dict for strategy "
                "%s category=%s: type=%s retCode=%s",
                strategy_id, req.inst_type, type(inner).__name__,
                result.get("retCode"),
            )
            raise RuntimeError(
                f"Bybit transaction-log returned non-dict 'result': "
                f"{type(inner).__name__}"
            )
        items = inner.get("list", [])
        if not isinstance(items, list):
            logger.error(
                "Bybit transaction-log 'result.list' is non-list for strategy "
                "%s category=%s: type=%s",
                strategy_id, req.inst_type, type(items).__name__,
            )
            raise RuntimeError(
                f"Bybit transaction-log returned non-list 'result.list': "
                f"{type(items).__name__}"
            )

        page_rows: list[FundingFeeRow] = []
        for item in items:
            # H-1098 / M-0922: explicit None check distinguishes "field missing"
            # from "field present but zero" (a legitimate 0 funding is kept).
            funding_raw: Any = None
            for key in ("funding", "change", "cashFlow"):
                val = item.get(key)
                if val is not None:
                    funding_raw = val
                    break
            if funding_raw is None:
                logger.warning(
                    "Bybit transaction-log row has no funding/change/cashFlow "
                    "field for strategy %s; skipping. symbol=%s id=%s",
                    strategy_id, item.get("symbol"), item.get("id"),
                )
                # 186 D-05: a skipped settlement leaves the walk short, so it
                # counts as dropped for ``on_malformed="raise"``.
                dropped[0] += 1
                continue
            row = _normalize_funding_row(
                strategy_id=strategy_id,
                exchange="bybit",
                symbol=item.get("symbol", "") or "",
                amount_raw=funding_raw,
                ts_raw=(item.get("transactionTime") or item.get("created_time")),
                currency=item.get("currency", "USDT") or "USDT",
                raw_item=item,
            )
            if row is None:
                dropped[0] += 1
                continue
            page_rows.append(row)

        next_cursor = inner.get("nextPageCursor", "") or ""
        return PageResult(
            rows=page_rows,
            next_cursor=next_cursor,
            is_full_page=len(items) >= BYBIT_PAGE_SIZE,
            is_empty=(not items),
        )

    contract = ProviderPaginationContract(
        fetcher="fetch_funding_bybit",
        page_cap=MAX_PAGES,
        on_ceiling="raise",
        ceiling_exc=FundingFetchCeilingExceeded,
        ceiling_label="MAX_PAGES",
        # Bybit transaction-log is CURSOR-authoritative: a short page with a
        # live cursor still has more rows, so DO NOT stop on a short page.
        stop_on_short_page=False,
        # Funding has no stuck-cursor guard — a repeated cursor exhausts to the
        # MAX_PAGES ceiling (fail-loud) rather than silently stopping.
        stuck_cursor_is_stop=False,
        # M-0921: both perpetual categories; inverse graceful-skips at runtime
        # (NOT a gate — the key may simply lack inverse permission).
        inst_types=("linear", "inverse"),
        gated_inst_types=frozenset(),
        window_max_days=7,  # NEW-C30-01: Bybit caps each request at 7 days
        default_lookback_days=BYBIT_FUNDING_DEFAULT_LOOKBACK_DAYS,
    )
    walk = await walk_paginated(
        contract, since_ms=since_ms, now_ms=now_ms, fetch_page=_fetch_page
    )
    rows = walk.rows

    if dropped[0] > 0:
        logger.warning(
            "bybit funding_fetch: dropped %d malformed rows for strategy %s "
            "(kept %d)",
            dropped[0], strategy_id, len(rows),
        )
    _raise_if_malformed("bybit", dropped[0], on_malformed)
    logger.info(
        "bybit funding_fetch: %d rows for strategy %s", len(rows), strategy_id
    )
    return rows


def bybit_funding_windows(
    since_ms: int | None, now_ms: int
) -> list[tuple[int, int]]:
    """The exact (start, end) epoch-ms pairs one full Bybit funding walk uses.

    Oldest first, UTC. The start is ``since_ms``, or ``now_ms`` minus
    ``BYBIT_FUNDING_DEFAULT_LOOKBACK_DAYS`` days when None. The pairs come from
    the same ``_windows`` seam ``fetch_funding_bybit`` walks (next start =
    previous end + 1 ms, each span at most 7 days), so a per-window read is
    byte-equal to the single walk it replaces (Phase 223 C27).
    """
    start = (
        since_ms
        if since_ms is not None
        else now_ms - BYBIT_FUNDING_DEFAULT_LOOKBACK_DAYS * 86_400_000
    )
    return [
        (w_start, w_end)
        for w_start, w_end in _windows(start, now_ms, 7)
        if w_start is not None and w_end is not None
    ]


# ---------------------------------------------------------------------------
# Top-level dispatcher
# ---------------------------------------------------------------------------

async def fetch_funding(
    exchange_name: str,
    api_key: str,
    api_secret: str,
    strategy_id: str,
    since_ms: int | None,
    passphrase: str | None = None,
) -> list[FundingFeeRow]:
    """Convenience dispatcher that constructs the exchange, routes to the
    right normalizer, and closes the connection in a finally block.

    Raises ValueError for unsupported exchanges.
    """
    if exchange_name not in EXCHANGE_CLASSES:
        raise ValueError(f"Unsupported exchange for funding: {exchange_name}")

    exchange = create_exchange(exchange_name, api_key, api_secret, passphrase)
    try:
        if exchange_name == "binance":
            return await fetch_funding_binance(exchange, strategy_id, since_ms)
        if exchange_name == "okx":
            return await fetch_funding_okx(exchange, strategy_id, since_ms)
        if exchange_name == "bybit":
            return await fetch_funding_bybit(exchange, strategy_id, since_ms)
        raise ValueError(f"Unsupported exchange for funding: {exchange_name}")
    finally:
        try:
            await aclose_exchange(exchange)
        except Exception:  # pragma: no cover
            pass


# ---------------------------------------------------------------------------
# Shared upsert helpers — used by job_worker.py and scripts/backfill_funding.py
# ---------------------------------------------------------------------------


def serialize_funding_row(row: "FundingFeeRow | dict[str, Any]") -> dict[str, Any]:
    """Serialize a funding_fees row for JSON-safe UPSERT.

    Converts Decimal amounts to strings and datetime timestamps to ISO
    strings. Returns a new dict; does not mutate the input.

    Accepts either :class:`FundingFeeRow` (the new producer contract) or
    a plain dict for backward compatibility with backfill scripts that
    pre-date the TypedDict.
    """
    ts = row["timestamp"]
    if hasattr(ts, "isoformat"):
        ts = ts.isoformat()
    return {
        "strategy_id": row["strategy_id"],
        "exchange": row["exchange"],
        "symbol": row["symbol"],
        "amount": str(row["amount"]),
        "currency": row["currency"],
        "timestamp": ts,
        "match_key": row["match_key"],
        "raw_data": row.get("raw_data"),
    }


async def upsert_funding_rows(
    supabase: Client,
    rows: Sequence[FundingFeeRow | dict[str, Any]],
    batch_size: int = FUNDING_UPSERT_BATCH_SIZE,
) -> dict[str, Any]:
    """Upsert funding rows into funding_fees in batches.

    Uses on_conflict='match_key' + ignore_duplicates=True so repeated
    runs over the same time window are no-ops at the DB layer (idempotent
    by design — Bybit fill_id rotation makes dedup on raw IDs unsafe).

    Returns {'inserted': N, 'skipped': 0, 'errors': []}, where
    ``inserted`` counts rows submitted in batches that did NOT raise.
    Rows in batches that hit ``errors[]`` are excluded — pinned by
    ``TestUpsertFundingRowsErrors.test_partial_batch_failure_records_error_continues``.
    The 'skipped' count is not observable at the Python layer (PostgreSQL
    DO NOTHING is silent), so duplicates are folded into ``inserted``.
    """
    if not rows:
        return {"inserted": 0, "skipped": 0, "errors": []}

    errors: list[str] = []
    total = 0

    for i in range(0, len(rows), batch_size):
        batch = rows[i : i + batch_size]
        payload = [serialize_funding_row(r) for r in batch]

        def _upsert(rows_to_insert: list[dict[str, Any]] = payload) -> None:
            supabase.table("funding_fees").upsert(
                rows_to_insert,
                on_conflict="match_key",
                ignore_duplicates=True,
            ).execute()

        try:
            await db_execute(_upsert)
            total += len(batch)
        except Exception as exc:  # noqa: BLE001
            errors.append(str(exc)[:200])
            logger.warning(
                "upsert_funding_rows batch %d failed: %s", i // batch_size, exc
            )

    return {"inserted": total, "skipped": 0, "errors": errors}
