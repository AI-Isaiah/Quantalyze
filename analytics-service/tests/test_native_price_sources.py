"""Phase 291 plan 01 (FX-02): the per-unit price-source registry and the stamped
live-pricing twin.

WHY these tests exist: a EUR balance must be priced from the stored ECB fixing
through ONE path (``benchmark_prices`` -> ``fx_rates.read_eur_rates`` ->
``native_price_sources.load_unit_prices`` -> ``price_live_balance_stamped``), and
a BTC balance must price exactly as it did before. Pricing EUR at a BTC close
would inflate a balance about 60,000x; an inverted rate would read EUR 100,000 as
USD 92,593; stamping a carried rate with the valuation day would hide the carry.
Each arm below pins one of those, with hand-computed literals.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pandas as pd
import pytest

from services import fx_rates, native_price_sources
from services.fx_rates import FxFixingsReadError
from services.native_price_sources import (
    PRICE_INPUT_BY_UNIT,
    PRICE_INPUT_TOKENS,
    PRICE_READ_ERRORS,
    PRICED_NATIVE_UNITS,
    UnitPrices,
    load_unit_prices,
    price_input_for,
)
from services.native_to_usd import (
    PricedBalance,
    price_live_balance,
    price_live_balance_stamped,
)
from tests.fx_fakes import FakeFxStore


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> FakeFxStore:
    s = FakeFxStore()
    monkeypatch.setattr(fx_rates, "get_supabase", lambda: s)
    return s


def _utc(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(timezone.utc)


def _closes(raw: dict[str, float]) -> pd.Series:
    days = sorted(raw)
    return pd.Series(
        [raw[d] for d in days], index=pd.DatetimeIndex(days), name="BTC", dtype=float
    )


# --- EUR: the stored fixing becomes a stamped USD price -----------------------


async def test_eur_balance_is_priced_from_the_stored_fixing_end_to_end(
    store: FakeFxStore,
) -> None:
    """EUR 100,000 at a 1.08 fixing is USD 108,000 (USD per 1 EUR), never
    92,592.59. On Monday 2026-12-21 the latest completed UTC day is Sunday the
    20th; the Friday 2026-12-18 fixing is carried over the weekend and the stamp
    keeps the FIXING's own date."""
    store.seed([("EUR", "2026-12-18", 1.08)])
    now = _utc("2026-12-21T01:00:00Z")
    prices = await load_unit_prices("EUR", date(2026, 12, 14), date(2026, 12, 20))
    assert prices is not None
    got = price_live_balance_stamped(100000.0, "EUR", prices, now)
    assert got is not None
    assert got.usd == pytest.approx(108000.0, abs=1e-6)
    assert got.day == pd.Timestamp("2026-12-20")
    assert got.rate == 1.08
    assert got.rate_day == date(2026, 12, 18)
    assert got == PricedBalance(
        usd=got.usd, day=pd.Timestamp("2026-12-20"), rate=1.08, rate_day=date(2026, 12, 18)
    )
    assert abs(got.usd - 100000 / 1.08) > 1000  # the inverted orientation is far away


async def test_christmas_carry_is_three_days_and_priced(store: FakeFxStore) -> None:
    store.seed([("EUR", "2026-12-24", 1.10)])
    now = _utc("2026-12-28T00:30:00Z")  # latest completed day: Sunday 2026-12-27
    prices = await load_unit_prices("EUR", date(2026, 12, 21), date(2026, 12, 27))
    got = price_live_balance_stamped(1000.0, "EUR", prices, now)
    assert got is not None
    assert got.usd == pytest.approx(1100.0, abs=1e-9)
    assert got.day == pd.Timestamp("2026-12-27")
    assert got.rate_day == date(2026, 12, 24)


async def test_four_day_carry_is_priced_and_five_is_not(store: FakeFxStore) -> None:
    # Thursday 2027-03-25 prices Monday 2027-03-29 (Easter): exactly 4 days.
    store.seed([("EUR", "2027-03-25", 1.08)])
    prices = await load_unit_prices("EUR", date(2027, 3, 23), date(2027, 3, 29))
    got = price_live_balance_stamped(100.0, "EUR", prices, _utc("2027-03-30T00:30:00Z"))
    assert got is not None
    assert got.day == pd.Timestamp("2027-03-29")
    assert got.rate_day == date(2027, 3, 25)
    assert got.usd == pytest.approx(108.0, abs=1e-9)

    # Tuesday 2026-12-01 only: 2026-12-06 is 5 days later, so it is unpriced.
    store.store.clear()
    store.seed([("EUR", "2026-12-01", 1.10)])
    prices = await load_unit_prices("EUR", date(2026, 11, 30), date(2026, 12, 6))
    assert prices is not None  # the first five days ARE priced
    assert price_live_balance_stamped(100.0, "EUR", prices, _utc("2026-12-07T00:30:00Z")) is None


async def test_a_failed_eur_read_raises_never_empty(store: FakeFxStore) -> None:
    store.read_error = RuntimeError("PostgREST down")
    with pytest.raises(FxFixingsReadError):
        await load_unit_prices("EUR", date(2026, 12, 14), date(2026, 12, 20))
    assert FxFixingsReadError in PRICE_READ_ERRORS


async def test_no_fixing_in_reach_is_none_not_an_empty_series(store: FakeFxStore) -> None:
    assert await load_unit_prices("EUR", date(2026, 12, 14), date(2026, 12, 20)) is None


async def test_window_after_the_latest_day_is_clamped(store: FakeFxStore) -> None:
    store.seed([("EUR", "2026-12-18", 1.08)])
    prices = await load_unit_prices("EUR", date(2026, 12, 22), date(2026, 12, 20))
    assert prices is not None
    assert list(prices.series.index) == [pd.Timestamp("2026-12-20")]
    assert prices.stamp_day[pd.Timestamp("2026-12-20")] == date(2026, 12, 18)


# --- BTC: unchanged ----------------------------------------------------------


async def test_btc_unit_prices_read_the_stored_closes_once_and_stamp_the_close_day() -> None:
    closes = _closes({"2026-12-18": 100.0, "2026-12-19": 0.0, "2026-12-20": 110.0})
    reader = AsyncMock(return_value=closes)
    with patch.object(native_price_sources, "read_btc_closes", reader):
        prices = await load_unit_prices("BTC", date(2026, 1, 1), date(2026, 1, 2))
    assert reader.await_count == 1  # the window is ignored: every stored close is read
    assert prices is not None and prices.unit == "BTC"
    assert list(prices.series.index) == [pd.Timestamp("2026-12-18"), pd.Timestamp("2026-12-20")]
    assert prices.stamp_day == {
        pd.Timestamp("2026-12-18"): date(2026, 12, 18),
        pd.Timestamp("2026-12-20"): date(2026, 12, 20),
    }


async def test_btc_without_stored_closes_is_none() -> None:
    with patch.object(native_price_sources, "read_btc_closes", AsyncMock(return_value=None)):
        assert await load_unit_prices("BTC", date(2026, 1, 1), date(2026, 1, 2)) is None


@pytest.mark.parametrize(
    ("raw", "now"),
    [
        ({"2026-12-19": 100.0, "2026-12-20": 110.0}, "2026-12-21T01:00:00Z"),
        ({"2026-12-19": 100.0, "2026-12-20": 110.0}, "2026-12-22T23:59:00Z"),  # day 21 missing
        ({"2026-12-20": 0.0, "2026-12-19": 100.0}, "2026-12-21T01:00:00Z"),  # unusable close
        ({"2026-02-02": 61950.0}, "2026-02-03T00:00:00Z"),
        ({"2026-02-02": 61950.0, "2026-02-03": 62000.0}, "2026-02-03T12:00:00Z"),
        ({"2026-06-30": 70000.5}, "2026-07-01T08:00:00+02:00"),  # non-UTC clock
    ],
)
async def test_btc_stamped_twin_agrees_with_price_live_balance(
    raw: dict[str, float], now: str
) -> None:
    closes = _closes(raw)
    when = datetime.fromisoformat(now.replace("Z", "+00:00"))
    with patch.object(native_price_sources, "read_btc_closes", AsyncMock(return_value=closes)):
        prices = await load_unit_prices("BTC", date(2026, 1, 1), date(2026, 12, 31))
    plain = price_live_balance(0.4213, "BTC", closes, when)
    stamped = price_live_balance_stamped(0.4213, "BTC", prices, when)
    if plain is None:
        assert stamped is None
        return
    assert stamped is not None
    assert (stamped.usd, stamped.day) == plain
    assert stamped.rate_day == stamped.day.date()


# --- the stamped twin's refusals ---------------------------------------------


def _eur_prices() -> UnitPrices:
    day = pd.Timestamp("2026-12-20")
    return UnitPrices(
        unit="EUR",
        series=pd.Series([1.08], index=pd.DatetimeIndex([day]), dtype=float),
        stamp_day={day: date(2026, 12, 18)},
    )


@pytest.mark.parametrize(
    ("amount", "unit", "prices"),
    [
        (100.0, None, _eur_prices()),
        (100.0, "EUR", None),
        (100.0, "BTC", _eur_prices()),  # a unit that differs from the prices' unit
        (float("nan"), "EUR", _eur_prices()),
        (float("inf"), "EUR", _eur_prices()),
    ],
)
def test_stamped_twin_refuses_what_it_cannot_price(
    amount: float, unit: str | None, prices: UnitPrices | None
) -> None:
    assert price_live_balance_stamped(amount, unit, prices, _utc("2026-12-21T01:00:00Z")) is None


def test_stamped_twin_prices_only_the_exact_latest_completed_day() -> None:
    # The only price is for the 20th; on the 23rd the latest completed day is the
    # 22nd, and an older price is never used.
    assert price_live_balance_stamped(100.0, "EUR", _eur_prices(), _utc("2026-12-23T01:00:00Z")) is None


# --- the registry -------------------------------------------------------------


async def test_unregistered_unit_has_no_price_source() -> None:
    assert price_input_for("GBP") is None
    assert price_input_for(None) is None
    assert price_input_for("EUR") == "eur_rate"
    assert price_input_for("BTC") == "btc_close"
    with pytest.raises(ValueError, match="GBP"):
        await load_unit_prices("GBP", date(2026, 12, 14), date(2026, 12, 20))
    assert PRICE_INPUT_BY_UNIT == {"BTC": "btc_close", "EUR": "eur_rate"}
    assert PRICE_INPUT_TOKENS == frozenset({"btc_close", "eur_rate"})
    assert PRICED_NATIVE_UNITS == frozenset({"BTC", "EUR"})


def test_the_registry_is_read_only() -> None:
    mutable: Any = PRICE_INPUT_BY_UNIT
    with pytest.raises(TypeError):
        mutable["GBP"] = "gbp_rate"
