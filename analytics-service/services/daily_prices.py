"""Daily closing prices, taken from several sources and compared before they are used.

Runs inside the nightly benchmark refresh (``routers.cron.benchmark_refresh``), after
the BTC close is stored. For each series it reads the last ``WINDOW_DAYS`` closes from
every source, compares them day by day (``agree``) and:

* stores the days that are missing (ETH, GLD, IEF, SPX), insert-only;
* compares every stored close with the sources, BTC included, and never rewrites one;
* pages the founder (``ops_alert``, source ``daily_prices``) when sources disagree, when a
  close could not be confirmed, when a stored close is off, or when too few sources answer.

A day that could not be confirmed stays absent and is tried again by the next run, which
still covers it. Nothing here is a manual step.

BTC IS CHECKED HERE, NOT WRITTEN. ``services.benchmark`` still writes it. Letting the
compared price decide what is stored moves MT5 figures and waits for Phase 155.2.

WHY THE MEDIAN: one wrong venue moves a mean by its share of the error and moves a median
not at all. On ordinary days the two are the same to about 0.01 percent.

WHAT IS NOT COMPARED, on purpose. A position held on a venue is valued at that venue's own
price, because it must match the account's statement (``services.price_rule``). The ECB
euro fixing is an official number, not a market quote (``services.fx_rates``).
"""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from statistics import median, median_low
from typing import Any, Final

import httpx
import sentry_sdk

from . import ops_alert
from .db import db_execute, get_supabase, paginated_select

logger = logging.getLogger("quantalyze.analytics")

# One request per source covers it, and a source that is down for weeks heals itself.
WINDOW_DAYS: Final = 30
_SOURCE_TIMEOUT_S: Final = 8.0
_DAY: Final = timedelta(days=1)

# Fewer answers than this and one more failure stops the series, so it pages. One venue
# refusing us for a night (Binance does, on about half of them) does not.
MIN_ANSWERS: Final = 3

# Largest distance from the middle price that still counts as agreement. Measured on
# 2026-12-23. Crypto: over the 1,000 days to 2026-12-22, for BTC and ETH, no venue was
# more than 0.28 percent from the middle (typical: 0.006 percent between the USDT venues,
# 0.04 percent between USDT and dollar venues), so 0.5 percent never fired. Exchange-traded:
# Yahoo and CNBC gave the same close to the cent on all 918 days since April 2023.
CRYPTO_TOLERANCE: Final = 0.005
LISTED_TOLERANCE: Final = 0.001

Closes = dict[date, float]
Fetch = Callable[[httpx.AsyncClient, str, date, date], Awaitable[Closes]]


@dataclass(frozen=True)
class Agreement:
    """``close`` is None when no two sources that form a majority agree."""

    close: float | None
    outliers: tuple[str, ...]


@dataclass(frozen=True)
class Series:
    """``symbol`` is the ``benchmark_prices`` symbol; ``sources`` maps a source name to its
    fetcher and the ticker it uses there. ``reference`` names the sources whose quote unit
    the stored series has; the others confirm, and set the price only when no reference
    source agrees. ``max_age_days`` is how old the newest close may be, counted from today."""

    symbol: str
    tolerance: float
    max_age_days: int
    sources: Mapping[str, tuple[Fetch, str]]
    reference: frozenset[str] = field(default_factory=frozenset)
    writes: bool = True


def agree(
    quotes: Mapping[str, float], tolerance: float, reference: frozenset[str] = frozenset()
) -> Agreement:
    """Compare one day's closes.

    The sources within ``tolerance`` of the middle quote agree. They must be at least two
    and more than half of those that answered: two sources that differ, or two against
    two, give no price. The middle is ``median_low``, always a real quote, because the
    average of two differing quotes would sit "close" to both.
    """
    if not quotes:
        return Agreement(None, ())
    middle = median_low(quotes.values())
    near = {n: q for n, q in quotes.items() if abs(q / middle - 1) <= tolerance}
    if len(near) < 2 or 2 * len(near) <= len(quotes):
        return Agreement(None, tuple(sorted(quotes)) if len(quotes) > 1 else ())
    priced = [q for n, q in near.items() if n in reference] or list(near.values())
    return Agreement(median(priced), tuple(sorted(set(quotes) - set(near))))


# --- sources -----------------------------------------------------------------


def _transport() -> httpx.AsyncBaseTransport | None:
    """Module-level transport seam (tests monkeypatch it). ``None`` is httpx's own."""
    return None


async def _get(client: httpx.AsyncClient, url: str, params: dict[str, str]) -> Any:
    resp = await client.get(url, params=params)
    resp.raise_for_status()
    return resp.json()


def _utc_midnight(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp())


def _utc_day(epoch_s: float) -> date:
    return datetime.fromtimestamp(epoch_s, tz=timezone.utc).date()


async def _binance(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    body = await _get(
        client,
        "https://data-api.binance.vision/api/v3/klines",
        {"symbol": ticker, "interval": "1d", "startTime": str(_utc_midnight(first) * 1000)},
    )
    return {_utc_day(int(c[0]) / 1000): float(c[4]) for c in body}


async def _okx(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    # `1Dutc` closes at 00:00 UTC; plain `1D` closes at 16:00 UTC.
    body = await _get(
        client,
        "https://www.okx.com/api/v5/market/history-candles",
        {"instId": ticker, "bar": "1Dutc", "limit": str((today - first).days + 1)},
    )
    if body["code"] != "0":  # OKX reports an error as HTTP 200
        raise ValueError(f"OKX answered code {body['code']}")
    return {_utc_day(int(c[0]) / 1000): float(c[4]) for c in body["data"] if c[8] == "1"}


async def _bybit(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    body = await _get(
        client,
        "https://api.bybit.com/v5/market/kline",
        {
            "category": "spot",
            "symbol": ticker,
            "interval": "D",
            "limit": str((today - first).days + 1),
        },
    )
    return {_utc_day(int(c[0]) / 1000): float(c[4]) for c in body["result"]["list"]}


async def _coinbase(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    body = await _get(
        client,
        f"https://api.exchange.coinbase.com/products/{ticker}/candles",
        {"granularity": "86400", "start": f"{first}T00:00:00Z", "end": f"{today}T00:00:00Z"},
    )
    return {_utc_day(int(c[0])): float(c[4]) for c in body}


async def _kraken(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    body = await _get(
        client,
        "https://api.kraken.com/0/public/OHLC",
        {"pair": ticker, "interval": "1440", "since": str(_utc_midnight(first) - 1)},
    )
    # Kraken keys the candles by its own name for the pair, beside a "last" cursor.
    (candles,) = (v for k, v in body["result"].items() if k != "last")
    return {_utc_day(int(c[0])): float(c[4]) for c in candles}


async def _yahoo(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    # `close`, not `adjclose`: no dividend adjustment, as the committed price files.
    body = await _get(
        client,
        f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}",
        {
            "period1": str(_utc_midnight(first)),
            "period2": str(_utc_midnight(today)),
            "interval": "1d",
        },
    )
    result = body["chart"]["result"][0]
    offset = result["meta"]["gmtoffset"]
    closes = result["indicators"]["quote"][0]["close"]
    # Rounded to 4 decimals like the committed files: Yahoo sends float noise.
    return {
        _utc_day(t + offset): round(float(c), 4)
        for t, c in zip(result["timestamp"], closes, strict=True)
        if c is not None
    }


async def _cnbc(client: httpx.AsyncClient, ticker: str, first: date, today: date) -> Closes:
    body = await _get(
        client,
        f"https://ts-api.cnbc.com/harmony/app/bars/{ticker}/1D/"
        f"{first:%Y%m%d}000000/{today:%Y%m%d}000000/adjusted/EST5EDT.json",
        {},
    )
    return {
        datetime.strptime(b["tradeTime"][:8], "%Y%m%d").date(): float(b["close"])
        for b in body["barData"]["priceBars"]
    }


def _crypto(coin: str, kraken: str, *, writes: bool) -> Series:
    return Series(
        symbol=coin,
        tolerance=CRYPTO_TOLERANCE,
        max_age_days=1,
        sources={
            "binance": (_binance, f"{coin}USDT"),
            "okx": (_okx, f"{coin}-USDT"),
            "bybit": (_bybit, f"{coin}USDT"),
            "coinbase": (_coinbase, f"{coin}-USD"),
            "kraken": (_kraken, kraken),
        },
        reference=frozenset({"binance", "okx", "bybit"}),
        writes=writes,
    )


def _listed(symbol: str, yahoo: str, cnbc: str) -> Series:
    # 6 days: Thursday's close is the newest one on the Tuesday after a holiday weekend
    # (5 days), and a source may publish a day late.
    return Series(
        symbol=symbol,
        tolerance=LISTED_TOLERANCE,
        max_age_days=6,
        sources={"yahoo": (_yahoo, yahoo), "cnbc": (_cnbc, cnbc)},
        reference=frozenset({"yahoo"}),  # the source of the committed price files
    )


SERIES: Final[tuple[Series, ...]] = (
    _crypto("BTC", "XBTUSD", writes=False),
    _crypto("ETH", "ETHUSD", writes=True),
    _listed("GLD", "GLD", "GLD"),
    _listed("IEF", "IEF", "IEF"),
    _listed("SPX", "%5EGSPC", ".SPX"),
)


# --- the nightly check ---------------------------------------------------------


async def _fetch_one(
    client: httpx.AsyncClient, series: Series, source: str, first: date, today: date
) -> Closes:
    """One source's completed closes in ``[first, today)``; ``{}`` when it did not answer
    usably. A missing source is normal and is logged; too few of them is what pages."""
    fetch, ticker = series.sources[source]
    try:
        closes = await asyncio.wait_for(
            fetch(client, ticker, first, today), _SOURCE_TIMEOUT_S
        )
    except Exception as exc:  # noqa: BLE001 - one source must not stop the others
        logger.warning(
            "daily_prices: %s from %s failed (%s)", series.symbol, source, type(exc).__name__
        )
        return {}
    return {
        day: close
        for day, close in closes.items()
        if first <= day < today and math.isfinite(close) and close > 0
    }


async def _stored(symbol: str, first: date) -> Closes:
    supabase = get_supabase()
    found = await db_execute(
        lambda: paginated_select(
            supabase.table("benchmark_prices")
            .select("date, close_price")
            .eq("symbol", symbol)
            .gte("date", first.isoformat()),
            order_by=(("date", False),),
            truncation_hint=f"benchmark_prices {symbol}",
        )
    )
    return {date.fromisoformat(str(r["date"])[:10]): float(r["close_price"]) for r in found}


async def _insert(symbol: str, closes: Closes) -> None:
    supabase = get_supabase()
    payload: list[dict[str, Any]] = [
        {"date": d.isoformat(), "symbol": symbol, "close_price": c}
        for d, c in sorted(closes.items())
    ]
    # Insert-only: a stored close is never replaced.
    await db_execute(
        lambda: supabase.table("benchmark_prices")
        .upsert(payload, on_conflict="symbol,date", ignore_duplicates=True)
        .execute()
    )


async def _check_series(client: httpx.AsyncClient, series: Series, today: date) -> dict[str, str]:
    """Compare, store what is missing, and return the problems as ``{cause: sentence}``."""
    first = today - timedelta(days=WINDOW_DAYS)
    answers = await asyncio.gather(
        *(_fetch_one(client, series, source, first, today) for source in series.sources)
    )
    by_source = dict(zip(series.sources, answers, strict=True))
    stored = await _stored(series.symbol, first)

    confirmed: Closes = {}
    disagree: list[str] = []
    days = sorted({d for closes in answers for d in closes})
    for day in days:
        quotes = {s: closes[day] for s, closes in by_source.items() if day in closes}
        verdict = agree(quotes, series.tolerance, series.reference)
        if verdict.close is not None:
            confirmed[day] = verdict.close
        # A settled day is not reported again on each of the following 30 nights.
        if verdict.outliers and (day not in stored or day == today - _DAY):
            disagree.append(f"{day} ({', '.join(verdict.outliers)})")

    problems: dict[str, str] = {}
    if disagree:
        problems["disagree"] = "sources disagree on " + ", ".join(disagree)
    off = [
        f"{day} by {abs(stored[day] / close - 1):.2%}"
        for day, close in confirmed.items()
        if day in stored and abs(stored[day] / close - 1) > series.tolerance
    ]
    if off:
        problems["stored_off"] = "the stored close differs from the sources on " + ", ".join(off)

    missing = {d: c for d, c in confirmed.items() if d not in stored}
    if series.writes and missing:
        await _insert(series.symbol, missing)

    # A listed series has two sources, so one that fails for a night confirms nothing; what
    # is already stored still counts. BTC is not this check's to store: confirmed only.
    newest = max({*confirmed, *(stored if series.writes else ())}, default=None)
    silent = sorted(s for s, closes in by_source.items() if not closes)
    if newest is None or (today - newest).days > series.max_age_days:
        ends = [f"{s} ends {max(closes)}" for s, closes in sorted(by_source.items()) if closes]
        problems["unconfirmed"] = (
            f"newest close that two sources confirm is {newest or 'none'}; "
            + ", ".join(ends + [f"no answer from {s}" for s in silent])
        )
    elif len(series.sources) > 2 and len(series.sources) - len(silent) < MIN_ANSWERS:
        problems["few_sources"] = "no answer from " + ", ".join(silent)

    # Late publication is normal, so a day counts as a hole only once it is old enough.
    last_settled = today - timedelta(days=series.max_age_days + 1)
    holes = [str(d) for d in days if d <= last_settled and d not in confirmed and d not in stored]
    if holes and "unconfirmed" not in problems:  # that page already covers them
        problems["gap"] = "no two sources confirm " + ", ".join(holes)
    return problems


async def check_daily_prices(today: date, *, timeout_s: float) -> None:
    """Check and store every series, and page what is wrong. Never raises: the BTC refresh
    it follows has its own answer, which this must not change."""
    problems: dict[str, str] = {}

    async def _one(client: httpx.AsyncClient, series: Series) -> None:
        symbol = series.symbol.lower()
        try:
            found = await _check_series(client, series, today)
        except Exception as exc:  # noqa: BLE001 - one series must not stop the others
            logger.error("daily_prices: %s raised %s", series.symbol, type(exc).__name__)
            sentry_sdk.capture_exception(exc)
            found = {"failed": f"the check raised {type(exc).__name__}"}
        problems.update({f"{symbol}.{cause}": text for cause, text in found.items()})

    async def _all() -> None:
        async with httpx.AsyncClient(
            transport=_transport(),
            timeout=_SOURCE_TIMEOUT_S,
            headers={"User-Agent": "Mozilla/5.0"},  # Yahoo refuses httpx's own
        ) as client:
            await asyncio.gather(*(_one(client, series) for series in SERIES))

    try:
        await asyncio.wait_for(_all(), timeout_s)
    except TimeoutError:
        problems["all.deadline"] = f"the check did not finish within {timeout_s:.0f} s"
    for cause, text in sorted(problems.items()):
        symbol = cause.split(".")[0].upper()
        await ops_alert.page("daily_prices", cause, detail=f"{symbol} daily price: {text}")
