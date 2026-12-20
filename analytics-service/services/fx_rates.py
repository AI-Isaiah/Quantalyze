"""The ECB EUR/USD reference fixing: fetch, parse, store, read back, and the day rule.

Phase 290 FXRATES. This module owns one series: the ECB euro foreign exchange
reference rate ``EXR.D.USD.EUR.SP00.A``. It is stored as ``benchmark_prices`` rows
with ``symbol = 'EUR'``, ``date`` = the fixing date (the CSV's ``TIME_PERIOD``) and
``close_price`` = the published value.

ORIENTATION: ``close_price`` 1.08 means EUR 1 = USD 1.08, so an EUR amount times the
rate is USD. The value is stored exactly as the ECB publishes it and is never
inverted: one inversion makes EUR 100k read as USD 92.6k.

ONLY REAL FIXINGS ARE STORED. A weekend, a TARGET holiday or a day the ECB left
empty has no row. The carry lives ONLY in ``rate_for_day`` (the newest fixing at or
before a calendar day, at most ``FX_MAX_CARRY_DAYS`` old), never in the stored
rows and never in a converter.

NOTHING HERE IS READ INTO AN EXISTING CONSUMER in Phase 290: no converter, no
``account_unit`` floor, no holdings pricing and no UI reads the rate yet (Phases
291 and 296). Every existing ``benchmark_prices`` reader filters ``symbol = 'BTC'``,
so EUR rows change no existing figure.
"""

from __future__ import annotations

import asyncio
import csv
import io
import logging
import math
from bisect import bisect_right
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Final, Literal

import httpx
import sentry_sdk

from .db import db_execute, get_supabase, paginated_select, rows
from .price_rule import usable_price

logger = logging.getLogger("quantalyze.analytics")

FX_SYMBOL: Final = "EUR"
ECB_SERIES_KEY: Final = "EXR.D.USD.EUR.SP00.A"
# P-4 / F-1: "about 4 days", pinned to exactly 4. The longest legitimate gap is the
# Thursday before Good Friday through Easter Monday (Thursday fixing, Monday is
# 4 days old); Christmas and New Year are 3. A 5-day-old fixing is over the limit.
FX_MAX_CARRY_DAYS: Final = 4

# Sized from the 2026-12-20 Railway measurement (290-CONTEXT "Railway egress to the
# ECB host"): ECB uncached requests took 4-40 s, one ReadTimeout at 30 s and one at
# 90 s for the full history; Frankfurter took 0.1-6.5 s. So the ECB total bound is
# 55 s (one request took 39.8 s) and Frankfurter's is 10 s.
ECB_TIMEOUT_S: Final = 55.0
FRANKFURTER_TIMEOUT_S: Final = 10.0

# Plausibility range for USD per 1 EUR (security review MEDIUM): a rate outside it
# fails that source's whole payload. The ECB series has stayed between 0.8252 and
# 1.599 since 1999. NOTE the range does NOT catch an inverted orientation (about
# 0.93 is EUR per USD and sits inside it); the series-key and base/quote checks do.
FX_EURUSD_MIN: Final = Decimal("0.5")
FX_EURUSD_MAX: Final = Decimal("2.5")

FX_WRITE_CHUNK: Final = 1000
# Window start = newest stored EUR fixing minus this; with no EUR row yet the job
# fetches only a short recent window (the backfill script, not the job, writes
# history).
FX_REFRESH_LOOKBACK_DAYS: Final = 7
FX_FIRST_RUN_DAYS: Final = 14

_ECB_URL: Final = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A"
_ECB_CONNECT_S: Final = 10.0
_FRANKFURTER_URL: Final = "https://api.frankfurter.dev/v2/rates"
_FRANKFURTER_CONNECT_S: Final = 5.0


class FxSourceError(RuntimeError):
    """One source answered unusably (empty, malformed, a wrong series or an unusable
    value). The whole source fails; no partial batch is ever written."""


class FxFixingsReadError(RuntimeError):
    """Reading the stored EUR fixings failed. Never returned as an empty mapping:
    a failed read must not look like "no fixings"."""


class FxRefreshError(RuntimeError):
    """A refresh outcome that must answer non-2xx. ``arm`` names the branch and
    ``detail`` is the sentence the route puts in the error envelope (type names,
    dates and counts only: never a URL or a rate value)."""

    def __init__(self, arm: str, detail: str) -> None:
        super().__init__(detail)
        self.arm = arm
        self.detail = detail


@dataclass(frozen=True)
class FxRate:
    """The rate for a calendar day and the fixing date it came from."""

    rate: float  # USD per 1 EUR
    fixing_date: date


@dataclass(frozen=True)
class SourceFixings:
    """What one source answered: the fixings, and the dates the source reported
    as empty observations (only the ECB can report them)."""

    source: Literal["ecb", "frankfurter"]
    fixings: dict[date, Decimal]
    empty_days: frozenset[date]


def _utc_now() -> datetime:
    """The one wall-clock read in this module, so tests can pin it."""
    return datetime.now(timezone.utc)


def _fx_transport() -> httpx.AsyncBaseTransport | None:
    """Module-level transport seam (tests monkeypatch it). ``None`` is httpx's own."""
    return None


# --- parsing -----------------------------------------------------------------


def parse_ecb_csv(text: str) -> tuple[dict[date, Decimal], frozenset[date]]:
    """Parse an ECB ``csvdata`` answer BY HEADER NAME.

    An empty ``OBS_VALUE`` (the measured 1999-12-31 shape, a trailing comma) is no
    observation: the date goes to the empty set and nothing is stored, never 0 and
    never a batch-dropping error. A non-numeric, non-finite or implausible value (outside
    ``FX_EURUSD_MIN``..``FX_EURUSD_MAX``, which includes every non-positive one)
    fails the whole source. A 200 with a 0-byte body (the measured answer for a
    window with no observations) and a body that parses to zero fixings both
    raise: a window that always holds a fixing is never legitimately empty.
    """
    if not text.strip():
        raise FxSourceError("ecb: no observations")
    reader = csv.DictReader(io.StringIO(text))
    header = set(reader.fieldnames or ())
    if not {"KEY", "TIME_PERIOD", "OBS_VALUE"} <= header:
        raise FxSourceError("ecb: unexpected header")
    fixings: dict[date, Decimal] = {}
    empty_days: set[date] = set()
    for rec in reader:
        # The orientation gate at the source: D.USD.EUR is USD per 1 EUR. Any other
        # series, including the inverse pair, fails the whole source.
        if rec.get("KEY") != ECB_SERIES_KEY:
            raise FxSourceError("ecb: unexpected series")
        raw_day = rec.get("TIME_PERIOD")
        raw_value = rec.get("OBS_VALUE")
        if raw_day is None or raw_value is None:
            raise FxSourceError("ecb: short row")
        try:
            day = date.fromisoformat(raw_day.strip())
        except ValueError as exc:
            raise FxSourceError("ecb: unparseable TIME_PERIOD") from exc
        raw = raw_value.strip()
        if raw == "":
            empty_days.add(day)
            continue
        try:
            value = Decimal(raw)
        except InvalidOperation as exc:
            raise FxSourceError("ecb: non-numeric OBS_VALUE") from exc
        if not value.is_finite() or not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:
            raise FxSourceError("ecb: unusable OBS_VALUE")
        fixings[day] = value
    if not fixings:
        raise FxSourceError("ecb: no observations")
    return fixings, frozenset(empty_days)


def parse_frankfurter_json(payload: object) -> dict[date, Decimal]:
    """Parse a Frankfurter v2 ``/rates`` answer: a non-empty bare array of
    ``{date, base, quote, rate}``.

    Each row must be base EUR, quote USD, with a finite positive numeric ``rate``
    (a bool or a string is not a rate). Rows are keyed by the date Frankfurter
    RETURNS (a weekend request is answered with Friday's row dated Friday) and are
    never filtered to a requested window. One bad row fails the whole payload.
    Frankfurter has no source string, so the value is ``Decimal(str(rate))``.
    """
    if not isinstance(payload, list) or not payload:
        raise FxSourceError("frankfurter: unexpected payload")
    fixings: dict[date, Decimal] = {}
    for item in payload:
        if not isinstance(item, dict):
            raise FxSourceError("frankfurter: unexpected row")
        if item.get("base") != "EUR" or item.get("quote") != "USD":
            raise FxSourceError("frankfurter: unexpected pair")
        raw_day = item.get("date")
        if not isinstance(raw_day, str):
            raise FxSourceError("frankfurter: unparseable date")
        try:
            day = date.fromisoformat(raw_day)
        except ValueError as exc:
            raise FxSourceError("frankfurter: unparseable date") from exc
        rate = item.get("rate")
        if (
            isinstance(rate, bool)
            or not isinstance(rate, (int, float))
            or not math.isfinite(rate)
        ):
            raise FxSourceError("frankfurter: unusable rate")
        value = Decimal(str(rate))
        if not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:
            raise FxSourceError("frankfurter: unusable rate")
        fixings[day] = value
    return fixings


# --- fetching ----------------------------------------------------------------


def _require_in_window(days: Iterable[date], start: date, source: str) -> None:
    """Refuse the WHOLE payload when any row is dated outside the requested window
    (security review MEDIUM): before ``start`` minus ``FX_MAX_CARRY_DAYS`` (a
    weekend ``from`` is legitimately answered with Friday's row) or after today
    (UTC, the pinnable clock; a fixing dated today is real). Out-of-window rows are
    never dropped silently: the source fails and the chain moves on."""
    lower = start - timedelta(days=FX_MAX_CARRY_DAYS)
    today = _utc_now().date()
    for day in days:
        if day < lower or day > today:
            raise FxSourceError(f"{source}: row outside the requested window")


async def _get(
    url: str, params: dict[str, str], *, timeout_s: float, connect_s: float
) -> httpx.Response:
    async def _call() -> httpx.Response:
        async with httpx.AsyncClient(
            transport=_fx_transport(),
            timeout=httpx.Timeout(timeout_s, connect=connect_s),
        ) as client:
            return await client.get(url, params=params)

    # httpx timeouts bound each PHASE of a request; the wait bounds the attempt.
    resp = await asyncio.wait_for(_call(), timeout_s)
    resp.raise_for_status()
    return resp


async def fetch_ecb_fixings(
    start: date, end: date | None = None, *, timeout_s: float = ECB_TIMEOUT_S
) -> SourceFixings:
    """One ECB Data Portal ``csvdata`` request for ``start`` (to ``end`` if given)."""
    params = {
        "format": "csvdata",
        "detail": "dataonly",
        "startPeriod": start.isoformat(),
    }
    if end is not None:
        params["endPeriod"] = end.isoformat()
    resp = await _get(_ECB_URL, params, timeout_s=timeout_s, connect_s=_ECB_CONNECT_S)
    fixings, empty_days = parse_ecb_csv(resp.text)
    _require_in_window([*fixings, *empty_days], start, "ecb")
    return SourceFixings("ecb", fixings, empty_days)


async def fetch_frankfurter_fixings(
    start: date, end: date | None = None, *, timeout_s: float = FRANKFURTER_TIMEOUT_S
) -> SourceFixings:
    """One Frankfurter v2 request, pinned to the ECB reader (``providers=ecb``) and
    the EUR/USD pair. Frankfurter omits empty observations, so it reports none."""
    params = {
        "base": "EUR",
        "quotes": "USD",
        "from": start.isoformat(),
        "providers": "ecb",
    }
    if end is not None:
        params["to"] = end.isoformat()
    resp = await _get(
        _FRANKFURTER_URL, params, timeout_s=timeout_s, connect_s=_FRANKFURTER_CONNECT_S
    )
    try:
        payload = resp.json()
    except ValueError as exc:
        raise FxSourceError("frankfurter: undecodable body") from exc
    fixings = parse_frankfurter_json(payload)
    _require_in_window(fixings, start, "frankfurter")
    return SourceFixings("frankfurter", fixings, frozenset())


async def fetch_fixings_chain(start: date) -> SourceFixings:
    """The ECB for the window, then Frankfurter on any ECB failure.

    Only the expected source failures fall back: a programming error must reach
    the route's unexpected arm, not be masked by a second source. When both fail
    the error names both type names and nothing else (an upstream message can
    carry a URL).
    """
    try:
        return await fetch_ecb_fixings(start)
    except (FxSourceError, httpx.HTTPError, TimeoutError) as ecb_exc:
        logger.warning("fx_rates: ecb attempt failed (%s)", type(ecb_exc).__name__)
        try:
            answer = await fetch_frankfurter_fixings(start)
        except (FxSourceError, httpx.HTTPError, TimeoutError) as fr_exc:
            logger.warning(
                "fx_rates: frankfurter attempt failed (%s)", type(fr_exc).__name__
            )
            raise FxRefreshError(
                "sources_failed",
                "FX refresh failed: no source answered "
                f"(ecb {type(ecb_exc).__name__}, frankfurter {type(fr_exc).__name__})",
            ) from fr_exc
        # A green Frankfurter run must not hide an ECB failure (SFH M-1): an ECB
        # contract-drift error would otherwise stay a log line for months. Captured
        # only here: when both sources fail the route captures the FxRefreshError.
        sentry_sdk.capture_exception(ecb_exc)
        return answer


# --- store access --------------------------------------------------------------


async def newest_stored_eur_date() -> date | None:
    """The newest stored EUR fixing date, or None when no EUR row exists.

    No date filter: a fixing dated today is a real fixing (a manual run after
    publication), unlike BTC's partial today-row. The symbol filter is what keeps
    BTC rows out.
    """
    supabase = get_supabase()
    result = await db_execute(
        lambda: supabase.table("benchmark_prices")
        .select("date")
        .eq("symbol", FX_SYMBOL)
        .order("date", desc=True)
        .limit(1)
        .execute()
    )
    stored = rows(result)
    return date.fromisoformat(str(stored[0]["date"])[:10]) if stored else None


async def write_eur_fixings(
    fixings: Mapping[date, Decimal], *, overwrite: bool
) -> None:
    """Upsert of EUR fixings. ``overwrite=True`` (the ECB only): the ECB's CURRENT
    value replaces the stored one, so a stored row equals what the ECB publishes now
    (a revision is repaired by the next run instead of paging for a week and then
    going quiet). ``overwrite=False`` (Frankfurter): insert-only
    (``ignore_duplicates=True``), so a fallback night can never replace a stored ECB
    value; where it disagrees with a stored row the read-back mismatch answers 500
    naming the source. A write failure propagates (never caught here: a swallowed
    write is exactly the defect the read-back exists to catch)."""
    supabase = get_supabase()
    payload = [
        # json cannot carry Decimal; ECB values have at most 4 decimals and
        # round-trip exactly through a float.
        {"date": d.isoformat(), "symbol": FX_SYMBOL, "close_price": float(v)}
        for d, v in sorted(fixings.items())
    ]
    for start in range(0, len(payload), FX_WRITE_CHUNK):
        chunk = payload[start : start + FX_WRITE_CHUNK]

        def _upsert(batch: list[dict[str, Any]] = chunk) -> Any:
            return (
                supabase.table("benchmark_prices")
                .upsert(
                    batch, on_conflict="symbol,date", ignore_duplicates=not overwrite
                )
                .execute()
            )

        await db_execute(_upsert)


async def read_stored_eur_rows(
    *, since: date | None = None, until: date | None = None
) -> dict[date, Decimal]:
    """Every stored EUR fixing in ``[since, until]``, raw (no filtering).

    Raises ``FxFixingsReadError`` on any failure; it never returns ``{}`` for a
    failed read.
    """
    try:
        supabase = get_supabase()
    except RuntimeError as exc:
        raise FxFixingsReadError("benchmark_prices store is not configured") from exc
    try:
        fetched = await db_execute(
            lambda: paginated_select(
                supabase.table("benchmark_prices")
                .select("date, close_price")
                .eq("symbol", FX_SYMBOL)
                .gte("date", (since or date.min).isoformat())
                .lte("date", (until or date.max).isoformat()),
                order_by=(("date", False),),
                truncation_hint="benchmark_prices EUR",
            )
        )
        return {
            date.fromisoformat(str(r["date"])[:10]): Decimal(str(r["close_price"]))
            for r in fetched
        }
    except Exception as exc:  # noqa: BLE001 - any failed read is a named error
        logger.error("fx_rates: reading stored EUR fixings raised %s", type(exc).__name__)
        raise FxFixingsReadError(
            f"benchmark_prices EUR read raised {type(exc).__name__}"
        ) from exc


# --- the day rule ------------------------------------------------------------


def rate_for_day(day: date, fixings: Mapping[date, float]) -> FxRate | None:
    """The newest fixing at or before ``day`` and at most ``FX_MAX_CARRY_DAYS`` old,
    with its fixing date; ``None`` (a named missing result) otherwise.

    Never a default rate, never a later fixing. The nightly alarm calls this same
    function for yesterday (one rule, two callers).
    """
    keys = sorted(fixings)
    i = bisect_right(keys, day)
    if i == 0:
        return None
    newest = keys[i - 1]
    if (day - newest).days > FX_MAX_CARRY_DAYS:
        return None
    return FxRate(rate=fixings[newest], fixing_date=newest)


# --- the consumer reader (Phase 290 plan 02; Phase 291 converts money with it) ------

# A day mapped to ``None`` by ``rates_for_days`` / ``read_eur_rates`` carries this
# meaning: no fixing at or before the day within ``FX_MAX_CARRY_DAYS``. Callers name
# it; they never substitute a value (no 1.0, no later fixing).
FX_RATE_MISSING: Final = "fx_rate_missing"


async def read_eur_fixings(
    *, since: date | None = None, until: date | None = None
) -> dict[date, float]:
    """The stored EUR fixings in ``[since, until]`` as ``{date: USD per 1 EUR}``.

    A failed read raises ``FxFixingsReadError`` (from ``read_stored_eur_rows``). A
    stored row whose value is not a finite number above zero ALSO raises it, naming
    the date: the writer cannot produce such a row, so it means corruption, and
    dropping it would let that day silently carry an older fixing. An EUR table
    with no rows answers ``{}``, which means "no fixings stored", not a failure.
    """
    raw = await read_stored_eur_rows(since=since, until=until)
    out: dict[date, float] = {}
    for day, value in raw.items():
        usable = usable_price(float(value))
        if usable is None:
            raise FxFixingsReadError(
                f"benchmark_prices EUR row {day.isoformat()} is not a finite positive rate"
            )
        out[day] = usable
    return out


def rates_for_days(
    days: Iterable[date], fixings: Mapping[date, float]
) -> dict[date, FxRate | None]:
    """``rate_for_day`` for each day: one key per given day, ``None`` (the named
    ``FX_RATE_MISSING``) where no fixing is within the carry limit."""
    return {d: rate_for_day(d, fixings) for d in days}


async def read_eur_rates(first_day: date, last_day: date) -> dict[date, FxRate | None]:
    """The EUR rate for EVERY calendar day ``first_day``..``last_day`` inclusive.

    Dense: one key per calendar day, and every ``None`` is ``FX_RATE_MISSING``. The
    read starts ``FX_MAX_CARRY_DAYS`` before ``first_day`` so a range that starts on
    a weekend or a holiday still carries the fixing from before the range. The carry
    lives only here and in ``rate_for_day``, never in a stored row or a converter.
    """
    if last_day < first_day:
        raise ValueError("read_eur_rates: last_day is before first_day")
    fixings = await read_eur_fixings(
        since=first_day - timedelta(days=FX_MAX_CARRY_DAYS), until=last_day
    )
    span = (last_day - first_day).days
    return rates_for_days(
        (first_day + timedelta(days=i) for i in range(span + 1)), fixings
    )


# --- the refresh ---------------------------------------------------------------


async def _trace_ecb_overwrite(fixings: Mapping[date, Decimal]) -> None:
    """Leave a trace when the ECB write is about to replace a stored value (SFH
    M-R2-1): the overwrite is the repair, but a changed rate must never be silent.
    Dates and counts only, never a rate. The 200 stays a 200."""
    try:
        stored = await read_stored_eur_rows(since=min(fixings), until=max(fixings))
    except FxFixingsReadError as exc:
        cause = exc.__cause__ if exc.__cause__ is not None else exc
        raise FxRefreshError(
            "store_read_failed",
            "FX refresh failed: reading the stored EUR fixings before the write "
            f"raised {type(cause).__name__}",
        ) from exc
    changed = sorted(d for d, v in fixings.items() if d in stored and stored[d] != v)
    if changed:
        text = (
            f"fx_rates: {len(changed)} stored fixing(s) replaced by the ecb value "
            f"(first {changed[0].isoformat()})"
        )
        logger.warning(text)
        sentry_sdk.capture_message(text, level="warning")


async def refresh_eur_fixings(today: date) -> dict[str, Any]:
    """Fetch, store and READ BACK the EUR fixings; returns the 200 body.

    ``today`` is read ONCE by the route (a run that crosses 00:00Z must not demand
    a day the fetch never aimed at). A 200 needs, read back from the table, (a)
    every fixing the source returned stored with exactly that value and (b) a rate
    for yesterday under the carry rule. Every other outcome raises
    ``FxRefreshError``.
    """
    try:
        newest_before = await newest_stored_eur_date()
    except Exception as exc:
        raise FxRefreshError(
            "store_read_failed",
            "FX refresh failed: reading the newest stored EUR fixing raised "
            f"{type(exc).__name__}",
        ) from exc

    if newest_before is None:
        start = today - timedelta(days=FX_FIRST_RUN_DAYS)
    else:
        start = newest_before - timedelta(days=FX_REFRESH_LOOKBACK_DAYS)

    fetched = await fetch_fixings_chain(start)

    overwrite = fetched.source == "ecb"
    if overwrite:
        await _trace_ecb_overwrite(fetched.fixings)

    try:
        await write_eur_fixings(fetched.fixings, overwrite=overwrite)
    except Exception as exc:
        raise FxRefreshError(
            "write_failed",
            f"FX refresh failed: writing the fixings raised {type(exc).__name__}",
        ) from exc

    since = min(fetched.fixings)
    if newest_before is not None:
        since = min(since, newest_before)
    try:
        stored = await read_stored_eur_rows(since=since)
    except FxFixingsReadError as exc:
        cause = exc.__cause__ if exc.__cause__ is not None else exc
        raise FxRefreshError(
            "read_back_failed",
            "FX refresh unverified: reading the fixings back raised "
            f"{type(cause).__name__}",
        ) from exc

    missing = sorted(d for d, v in fetched.fixings.items() if stored.get(d) != v)
    if missing:
        raise FxRefreshError(
            "read_back_mismatch",
            f"FX refresh mismatch: {len(missing)} of {len(fetched.fixings)} fixings "
            f"from {fetched.source} are not stored with that value "
            f"(first {missing[0].isoformat()})",
        )

    # The alarm below reads raw stored values (SFH M-2): a row no consumer can use
    # (read_eur_fixings raises on it) must not satisfy "yesterday has a rate". Same
    # plausibility rule as the source parsers.
    for day in sorted(stored):
        value = stored[day]
        if not value.is_finite() or not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:
            raise FxRefreshError(
                "stored_row_unusable",
                f"FX refresh failed: stored EUR fixing {day.isoformat()} is unusable",
            )

    yesterday = today - timedelta(days=1)
    if rate_for_day(yesterday, {d: float(v) for d, v in stored.items()}) is None:
        newest_stored = max((d for d in stored if d <= yesterday), default=None)
        newest_label = (
            newest_stored.isoformat() if newest_stored is not None else "none"
        )
        raise FxRefreshError(
            "newest_over_limit",
            f"FX refresh stale: newest stored EUR fixing {newest_label} leaves "
            f"{yesterday.isoformat()} without a rate (limit {FX_MAX_CARRY_DAYS} days)",
        )

    through = max(stored)
    logger.info(
        "fx_rates: refresh ok source=%s fixings=%d through=%s",
        fetched.source,
        len(fetched.fixings),
        through.isoformat(),
    )
    return {
        "symbol": FX_SYMBOL,
        "through": through.isoformat(),
        "points": len(fetched.fixings),
        "source": fetched.source,
    }
