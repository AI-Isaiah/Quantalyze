"""``services.daily_prices``: outside closes are compared before they are used.

Why this matters: a source that answers with a WRONG price used to be stored for good,
because a stored close is never rewritten. Every price below is made up.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx
import pytest

from services import daily_prices as mod
from services.daily_prices import CRYPTO_TOLERANCE, agree
from tests.fx_fakes import FakeFxStore

TODAY = date(2030, 3, 7)  # a Thursday
YESTERDAY = TODAY - timedelta(days=1)
USDT = frozenset({"binance", "okx", "bybit"})


# --- the comparison ------------------------------------------------------------


def test_a_wrong_venue_does_not_move_the_price_and_is_named() -> None:
    quotes = {"binance": 100.0, "okx": 100.02, "bybit": 57.0, "coinbase": 100.1}
    verdict = agree(quotes, CRYPTO_TOLERANCE, USDT)
    assert verdict.close == pytest.approx(100.01)
    assert verdict.outliers == ("bybit",)


def test_two_sources_that_differ_give_no_price() -> None:
    # Each is 0.45 percent from their average, inside the tolerance: comparing with the
    # average would have accepted both.
    verdict = agree({"binance": 100.0, "okx": 100.9}, CRYPTO_TOLERANCE, USDT)
    assert verdict.close is None
    assert verdict.outliers == ("binance", "okx")


def test_two_against_two_give_no_price() -> None:
    quotes = {"binance": 100.0, "okx": 100.0, "coinbase": 103.0, "kraken": 103.0}
    assert agree(quotes, CRYPTO_TOLERANCE, USDT).close is None


@pytest.mark.parametrize("quotes", [{}, {"okx": 100.0}])
def test_none_or_one_source_gives_no_price_and_blames_nobody(quotes: dict[str, float]) -> None:
    assert agree(quotes, CRYPTO_TOLERANCE, USDT) == mod.Agreement(None, ())


def test_dollar_venues_confirm_but_do_not_shift_a_usdt_price() -> None:
    quotes = {"okx": 100.0, "coinbase": 99.8, "kraken": 99.8}
    assert agree(quotes, CRYPTO_TOLERANCE, USDT).close == 100.0


def test_dollar_venues_give_the_price_when_no_usdt_venue_answers() -> None:
    assert agree({"coinbase": 99.8, "kraken": 99.9}, CRYPTO_TOLERANCE, USDT).close == (
        pytest.approx(99.85)
    )


# --- the nightly run, through each source's own answer format ----------------------


def _ms(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp()) * 1000


class Market:
    """Every source, answering a flat price. ``price[(host, symbol)]`` overrides one source
    for yesterday; ``down`` hosts answer 418."""

    HOSTS = {
        "data-api.binance.vision": "binance",
        "www.okx.com": "okx",
        "api.bybit.com": "bybit",
        "api.exchange.coinbase.com": "coinbase",
        "api.kraken.com": "kraken",
        "query1.finance.yahoo.com": "yahoo",
        "ts-api.cnbc.com": "cnbc",
    }

    def __init__(self) -> None:
        self.base = {"BTC": 50_000.0, "ETH": 2_000.0, "GLD": 300.0, "IEF": 90.0, "SPX": 7_000.0}
        self.price: dict[tuple[str, str], float] = {}
        self.down: set[str] = set()
        self.missing: set[tuple[str, date]] = set()
        self.last_day = TODAY  # today's running candle is served too, as it is live

    def __call__(self, request: httpx.Request) -> httpx.Response:
        source = self.HOSTS[request.url.host]
        if source in self.down:
            return httpx.Response(418)
        asked = str(request.url).replace("XBT", "BTC").replace("%5EGSPC", "SPX")
        symbol = next(s for s in self.base if s in asked)
        rows = []
        for back in range(5, -1, -1):
            day = self.last_day - timedelta(days=back)
            close = self.base[symbol]
            if day == YESTERDAY:
                close = self.price.get((source, symbol), close)
            if day == TODAY:
                close *= 2  # a running candle must never be read as a close
            if (source, day) not in self.missing:
                rows.append((day, close))
        return httpx.Response(200, content=json.dumps(self._shape(source, rows)))

    @staticmethod
    def _shape(source: str, rows: list[tuple[date, float]]) -> Any:
        candle: Callable[[date, float], list[Any]] = lambda d, c: [_ms(d), "1", "2", "0", str(c)]
        if source == "binance":
            return [candle(d, c) for d, c in rows]
        if source == "okx":
            return {
                "code": "0",
                "data": [
                    [str(_ms(d)), "1", "2", "0", str(c), "", "", "", "0" if d == TODAY else "1"]
                    for d, c in reversed(rows)
                ],
            }
        if source == "bybit":
            return {"result": {"list": [candle(d, c) for d, c in reversed(rows)]}}
        if source == "coinbase":  # [time, low, high, open, close, volume], in seconds
            return [[_ms(d) // 1000, 0, 2, 1, c, 9] for d, c in reversed(rows)]
        if source == "kraken":
            return {
                "error": [],
                "result": {
                    "XNAME": [[_ms(d) // 1000, "1", "2", "0", str(c), "1", "9", 3] for d, c in rows],
                    "last": 1,
                },
            }
        if source == "yahoo":  # stamped at the New York open; an unsettled close is null
            result = {
                "meta": {"gmtoffset": -18_000},
                "timestamp": [_ms(d) // 1000 + 52_200 for d, _ in rows],
                "indicators": {"quote": [{"close": [None if d == TODAY else c for d, c in rows]}]},
            }
            return {"chart": {"result": [result]}}
        bars = [{"tradeTime": f"{d:%Y%m%d}000000", "close": f"{c:.4f}"} for d, c in rows]
        return {"barData": {"priceBars": bars}}


@pytest.fixture
def market(monkeypatch: pytest.MonkeyPatch) -> Market:
    fake = Market()
    monkeypatch.setattr(mod, "_transport", lambda: httpx.MockTransport(fake))
    return fake


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> FakeFxStore:
    """BTC is stored through yesterday, as the refresh leaves it."""
    fake = FakeFxStore()
    for back in range(1, 6):
        fake.store[("BTC", (TODAY - timedelta(days=back)).isoformat())] = 50_000.0
    monkeypatch.setattr(mod, "get_supabase", lambda: fake)
    return fake


@pytest.fixture
def pages(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    sent: dict[str, str] = {}

    async def _page(source: str, cause: str, *, detail: str = "") -> None:
        assert source == "daily_prices"
        assert source in mod.ops_alert.OPS_ALERT_SOURCES
        sent[cause] = detail

    monkeypatch.setattr(mod.ops_alert, "page", _page)
    return sent


async def _run() -> None:
    await mod.check_daily_prices(TODAY, timeout_s=30)


@pytest.mark.asyncio
async def test_an_ordinary_night_stores_every_missing_close_and_pages_nobody(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    await _run()
    assert pages == {}
    for symbol, price in market.base.items():
        assert store.store[(symbol, YESTERDAY.isoformat())] == price
        assert (symbol, TODAY.isoformat()) not in store.store
    assert not any(r["symbol"] == "BTC" for batch in store.upserts for r in batch)
    assert all(k["ignore_duplicates"] is True for k in store.upsert_kwargs)


@pytest.mark.asyncio
async def test_one_wrong_venue_is_paged_and_the_right_price_is_stored(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.price[("binance", "ETH")] = 2_100.0
    await _run()
    assert store.store[("ETH", YESTERDAY.isoformat())] == 2_000.0
    assert list(pages) == ["eth.disagree"]
    assert f"{YESTERDAY} (binance)" in pages["eth.disagree"]


@pytest.mark.asyncio
async def test_when_no_majority_agrees_the_day_is_not_stored_and_the_next_run_fills_it(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.price[("yahoo", "GLD")] = 310.0
    await _run()
    assert ("GLD", YESTERDAY.isoformat()) not in store.store
    assert "gld.disagree" in pages

    pages.clear()
    market.price.clear()
    await _run()
    assert store.store[("GLD", YESTERDAY.isoformat())] == 300.0
    assert pages == {}


@pytest.mark.asyncio
async def test_a_single_answering_venue_is_not_enough(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.down = {"binance", "bybit", "coinbase", "kraken"}
    await _run()
    assert not any(symbol == "ETH" for symbol, _ in store.store)
    assert set(pages) == {"btc.unconfirmed", "eth.unconfirmed"}
    assert f"okx ends {YESTERDAY}, no answer from binance" in pages["eth.unconfirmed"]


@pytest.mark.asyncio
async def test_two_venues_are_enough_when_the_others_refuse_us(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.down = {"binance", "coinbase", "kraken"}
    await _run()
    assert store.store[("ETH", YESTERDAY.isoformat())] == 2_000.0
    # ...and the founder hears that one more failure would stop the series.
    assert pages["eth.few_sources"] == (
        "ETH daily price: no answer from binance, coinbase, kraken"
    )


@pytest.mark.asyncio
async def test_a_night_without_binance_pages_nobody(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.down = {"binance"}
    await _run()
    assert pages == {}


@pytest.mark.asyncio
async def test_a_listed_source_down_for_a_night_pages_nobody_and_for_a_week_it_pages(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    await _run()
    market.down = {"yahoo"}
    await _run()
    assert pages == {}

    for symbol in ("GLD", "IEF", "SPX"):
        for back in range(1, 7):
            store.store.pop((symbol, (TODAY - timedelta(days=back)).isoformat()), None)
        store.store[(symbol, (TODAY - timedelta(days=7)).isoformat())] = 1.0
    await _run()
    assert set(pages) == {"gld.unconfirmed", "ief.unconfirmed", "spx.unconfirmed"}
    assert "no answer from yahoo" in pages["gld.unconfirmed"]


@pytest.mark.asyncio
async def test_a_hole_only_one_source_quotes_is_paged_once_it_is_old(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    """The newest close confirms, so only the hole itself can say something is missing."""
    hole = TODAY - timedelta(days=3)
    market.missing = {("cnbc", hole), ("binance", hole), ("bybit", hole)}
    market.missing |= {("coinbase", hole), ("kraken", hole)}
    await _run()
    assert ("GLD", hole.isoformat()) not in store.store
    assert "gld.gap" not in pages  # three days: a listed close may still arrive
    assert pages["eth.gap"] == f"ETH daily price: no two sources confirm {hole}"


@pytest.mark.asyncio
async def test_a_wrong_stored_close_is_paged_and_never_rewritten(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    store.store[("BTC", YESTERDAY.isoformat())] = 51_000.0
    await _run()
    assert store.store[("BTC", YESTERDAY.isoformat())] == 51_000.0
    assert list(pages) == ["btc.stored_off"]
    assert f"{YESTERDAY} by 2.00%" in pages["btc.stored_off"]


@pytest.mark.asyncio
async def test_a_series_that_stopped_growing_is_paged(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    market.last_day = TODAY - timedelta(days=7)
    await _run()
    assert {"btc.unconfirmed", "eth.unconfirmed", "gld.unconfirmed"} <= set(pages)


@pytest.mark.asyncio
async def test_a_database_failure_is_paged_and_does_not_raise(
    market: Market, store: FakeFxStore, pages: dict[str, str]
) -> None:
    store.read_error = RuntimeError("down")
    await _run()
    assert set(pages) == {f"{s.symbol.lower()}.failed" for s in mod.SERIES}


@pytest.mark.asyncio
async def test_a_check_that_runs_out_of_time_is_paged(
    monkeypatch: pytest.MonkeyPatch, store: FakeFxStore, pages: dict[str, str]
) -> None:
    async def _slow(*_a: Any) -> dict[str, str]:
        await mod.asyncio.sleep(5)
        return {}

    monkeypatch.setattr(mod, "_check_series", _slow)
    await mod.check_daily_prices(TODAY, timeout_s=0.05)
    assert list(pages) == ["all.deadline"]
