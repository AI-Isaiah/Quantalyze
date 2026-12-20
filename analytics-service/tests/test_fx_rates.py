"""The EUR read rule and the consumer reader in ``services/fx_rates.py``.

Phase 290 FXRATES plan 02. Phase 291 converts money with this rule, so a wrong
carry, a later fixing or a $1 default misstates a book's USD value, and an inverted
orientation misstates it by about 15 percent. The contract under test:

* For a calendar day D the rate is the NEWEST stored fixing at or before D, returned
  with its own fixing date, carried at most 4 calendar days (the Thursday before Good
  Friday through Easter Monday is exactly 4); otherwise ``None`` (the named
  ``FX_RATE_MISSING``): never 1.0, never a later fixing, never a silently dropped day.
* The rate is USD per 1 EUR exactly as stored (1.0704 reads back as 1.0704).
* A failed read (DB error, unconfigured store, truncated page) or a corrupt stored
  row raises ``FxFixingsReadError``; only a truly empty EUR table answers "no
  fixings" (an empty mapping, every day ``None``).

Every date below is a literal from the real calendar (Easter 2026: Good Friday
2026-04-03, Easter Monday 2026-04-06; Christmas 2025; a December 2026 weekend), and
every expected value is written out by hand, never computed by the code under test.
Stored values are synthetic 4-decimal rates (label: NOT ECB values) except the
measured 2026-12-18 = 1.0704.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest

from services import fx_rates
from services.fx_rates import (
    FX_RATE_MISSING,
    FxFixingsReadError,
    FxRate,
    rate_for_day,
    rates_for_days,
    read_eur_fixings,
    read_eur_rates,
)
from tests.fx_fakes import FakeFxStore


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> FakeFxStore:
    s = FakeFxStore()
    monkeypatch.setattr(fx_rates, "get_supabase", lambda: s)
    return s


# --- Task 1: the tracer ----------------------------------------------------------


async def test_tracer_range_starting_on_good_friday_carries_from_before_the_range(
    store: FakeFxStore,
) -> None:
    """Good Friday 2026-04-03 starts the range, so 2026-04-03 is answered only
    because the read reached back before the range to the Thursday 2026-04-02
    fixing. BTC rows on the closed days must never be read as a rate."""
    store.seed(
        [
            ("EUR", "2026-03-30", 1.0856),
            ("EUR", "2026-03-31", 1.0867),
            ("EUR", "2026-04-01", 1.0878),
            ("EUR", "2026-04-02", 1.0889),
            ("EUR", "2026-04-07", 1.0900),
            ("BTC", "2026-04-03", 64000.0),
            ("BTC", "2026-04-04", 64100.0),
            ("BTC", "2026-04-05", 64200.0),
            ("BTC", "2026-04-06", 64300.0),
        ]
    )
    got = await read_eur_rates(date(2026, 4, 3), date(2026, 4, 8))

    thursday = FxRate(rate=1.0889, fixing_date=date(2026, 4, 2))
    tuesday = FxRate(rate=1.0900, fixing_date=date(2026, 4, 7))
    assert got == {
        date(2026, 4, 3): thursday,
        date(2026, 4, 4): thursday,
        date(2026, 4, 5): thursday,
        date(2026, 4, 6): thursday,
        date(2026, 4, 7): tuesday,
        date(2026, 4, 8): tuesday,
    }


async def test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only(
    store: FakeFxStore,
) -> None:
    """The select carries first_day minus 4 (2026-03-30) and the EUR symbol filter:
    without the margin a range starting on a holiday loses its carried fixing, and
    without the symbol filter BTC closes would be read as euro rates."""
    store.seed([("EUR", "2026-04-02", 1.0889)])
    await read_eur_rates(date(2026, 4, 3), date(2026, 4, 8))

    assert len(store.selects) == 1
    calls = store.selects[0]
    assert ("gte", "date", "2026-03-30") in calls
    assert ("lte", "date", "2026-04-08") in calls
    assert ("eq", "symbol", "EUR") in calls


# --- Task 2: the pure rule on real calendars -------------------------------------
# Each case gives the fixings directly, so a failure names the rule and not the store.


def test_same_day_returns_that_days_own_fixing() -> None:
    """Age 0: a day equal to a fixing date finds that fixing, not the one before."""
    fixings = {date(2026, 12, 17): 1.0701, date(2026, 12, 18): 1.0704}
    assert rate_for_day(date(2026, 12, 18), fixings) == FxRate(
        rate=1.0704, fixing_date=date(2026, 12, 18)
    )


def test_a_weekend_carries_fridays_fixing() -> None:
    """Saturday 2026-12-19 (age 1) and Sunday 2026-12-20 (age 2) read Friday's
    2026-12-18 fixing, each with Friday's date."""
    fixings = {date(2026, 12, 17): 1.0701, date(2026, 12, 18): 1.0704}
    friday = FxRate(rate=1.0704, fixing_date=date(2026, 12, 18))
    assert rate_for_day(date(2026, 12, 19), fixings) == friday
    assert rate_for_day(date(2026, 12, 20), fixings) == friday


def test_good_friday_to_easter_monday_2026_carries_thursday_up_to_four_days() -> None:
    """The TARGET closing days 2026-04-03 (age 1) to 2026-04-06 (age 4) all read the
    Thursday 2026-04-02 fixing; 2026-04-07 is its own fixing. Age 4 is why the limit
    is exactly 4."""
    fixings = {
        date(2026, 4, 1): 1.0878,
        date(2026, 4, 2): 1.0889,
        date(2026, 4, 7): 1.0900,
    }
    thursday = FxRate(rate=1.0889, fixing_date=date(2026, 4, 2))
    assert rate_for_day(date(2026, 4, 3), fixings) == thursday
    assert rate_for_day(date(2026, 4, 4), fixings) == thursday
    assert rate_for_day(date(2026, 4, 5), fixings) == thursday
    assert rate_for_day(date(2026, 4, 6), fixings) == thursday
    assert rate_for_day(date(2026, 4, 7), fixings) == FxRate(
        rate=1.0900, fixing_date=date(2026, 4, 7)
    )


def test_christmas_2025_carries_the_24th_for_ages_one_to_four() -> None:
    """2025-12-25..2025-12-28 read the 2025-12-24 fixing (ages 1..4)."""
    fixings = {
        date(2025, 12, 23): 1.1700,
        date(2025, 12, 24): 1.1710,
        date(2025, 12, 29): 1.1720,
    }
    eve = FxRate(rate=1.1710, fixing_date=date(2025, 12, 24))
    assert rate_for_day(date(2025, 12, 25), fixings) == eve
    assert rate_for_day(date(2025, 12, 26), fixings) == eve
    assert rate_for_day(date(2025, 12, 27), fixings) == eve
    assert rate_for_day(date(2025, 12, 28), fixings) == eve
    assert rate_for_day(date(2025, 12, 29), fixings) == FxRate(
        rate=1.1720, fixing_date=date(2025, 12, 29)
    )


def test_a_gap_over_four_days_is_missing_never_carried() -> None:
    """Age 4 (2026-12-22) still carries 2026-12-18; age 5 (2026-12-23) is None: a
    named missing result, never an older rate presented as current."""
    fixings = {date(2026, 12, 18): 1.0704}
    assert rate_for_day(date(2026, 12, 22), fixings) == FxRate(
        rate=1.0704, fixing_date=date(2026, 12, 18)
    )
    assert rate_for_day(date(2026, 12, 23), fixings) is None


def test_a_day_before_the_first_fixing_is_missing_even_when_a_later_one_exists() -> None:
    """2026-12-17 has no fixing at or before it; the 2026-12-18 fixing is LATER and
    must never be used (that would price a day with information from its future)."""
    fixings = {date(2026, 12, 18): 1.0704, date(2026, 12, 21): 1.0712}
    assert rate_for_day(date(2026, 12, 17), fixings) is None


def test_a_later_fixing_is_never_used_even_when_it_is_nearer() -> None:
    """Sunday 2026-12-20 is 2 days after Friday's fixing and 1 day before Monday's;
    it reads Friday's, never Monday's."""
    fixings = {date(2026, 12, 18): 1.0704, date(2026, 12, 21): 1.0712}
    assert rate_for_day(date(2026, 12, 20), fixings) == FxRate(
        rate=1.0704, fixing_date=date(2026, 12, 18)
    )


def test_a_missing_day_is_none_and_never_a_rate_of_one() -> None:
    """No default exists: a day without a usable fixing maps to None (the named
    ``FX_RATE_MISSING``), never ``FxRate(1.0, ...)``. A $1 default would value EUR
    100k at USD 100k."""
    assert FX_RATE_MISSING == "fx_rate_missing"
    fixings = {date(2026, 12, 18): 1.0704}
    for missing in (date(2026, 12, 10), date(2026, 12, 17), date(2026, 12, 23)):
        assert rate_for_day(missing, fixings) is None
    assert rate_for_day(date(2026, 12, 18), {}) is None
    assert rates_for_days([date(2026, 12, 18)], {}) == {date(2026, 12, 18): None}


def test_rates_for_days_is_dense_and_marks_the_gaps() -> None:
    """Eight calendar days 2026-12-17..2026-12-24 over one fixing: eight keys, the
    day before and the two days after the 4-day carry are None, never dropped."""
    fixings = {date(2026, 12, 18): 1.0704}
    got = rates_for_days([date(2026, 12, 17) + timedelta(days=i) for i in range(8)], fixings)
    friday = FxRate(rate=1.0704, fixing_date=date(2026, 12, 18))
    assert got == {
        date(2026, 12, 17): None,
        date(2026, 12, 18): friday,
        date(2026, 12, 19): friday,
        date(2026, 12, 20): friday,
        date(2026, 12, 21): friday,
        date(2026, 12, 22): friday,
        date(2026, 12, 23): None,
        date(2026, 12, 24): None,
    }


# --- Task 2: the reader through the fake store -----------------------------------


async def test_the_rate_is_usd_per_one_eur_exactly_as_stored(store: FakeFxStore) -> None:
    """The measured 2026-12-18 fixing 1.0704 reads back as 1.0704, never 1/1.0704
    (0.9342): EUR 100 is USD 107.04, never USD 93.42. One inversion misstates every
    converted book by about 15 percent."""
    store.seed([("EUR", "2026-12-18", 1.0704)])
    assert await read_eur_fixings() == {date(2026, 12, 18): 1.0704}

    got = await read_eur_rates(date(2026, 12, 18), date(2026, 12, 20))
    friday = FxRate(rate=1.0704, fixing_date=date(2026, 12, 18))
    assert got == {
        date(2026, 12, 18): friday,
        date(2026, 12, 19): friday,
        date(2026, 12, 20): friday,
    }
    assert round(100 * friday.rate, 2) == 107.04


async def test_a_numeric_string_from_postgrest_reads_the_same(store: FakeFxStore) -> None:
    """PostgREST may return ``numeric`` as a string; it must read as 1.0704."""
    store.seed([("EUR", "2026-12-18", 1.0704)])
    store.values_as_str = True
    assert await read_eur_fixings() == {date(2026, 12, 18): 1.0704}


async def test_a_failed_read_raises_and_is_never_an_empty_mapping(
    store: FakeFxStore,
) -> None:
    """A DB error must not look like "no fixings": a converter that read {} would
    answer every day None, or worse, treat the series as empty."""
    store.seed([("EUR", "2026-12-18", 1.0704)])
    store.read_error = RuntimeError("boom https://example.invalid/rest/v1/benchmark_prices")

    with pytest.raises(FxFixingsReadError) as fixings_exc:
        await read_eur_fixings()
    assert fixings_exc.value.__cause__ is store.read_error

    with pytest.raises(FxFixingsReadError) as rates_exc:
        await read_eur_rates(date(2026, 12, 18), date(2026, 12, 20))
    assert rates_exc.value.__cause__ is not None


async def test_an_unconfigured_store_is_a_named_read_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """No Supabase configuration raises ``FxFixingsReadError`` with the cause, not a
    bare RuntimeError that a caller could confuse with its own failure."""

    def _unconfigured() -> Any:
        raise RuntimeError("SUPABASE_URL is not set")

    monkeypatch.setattr(fx_rates, "get_supabase", _unconfigured)
    with pytest.raises(FxFixingsReadError) as exc:
        await read_eur_fixings()
    assert isinstance(exc.value.__cause__, RuntimeError)


@pytest.mark.parametrize("bad", [0.0, -1.0704, float("nan")])
async def test_a_corrupt_stored_row_raises_naming_its_date_and_is_never_dropped(
    store: FakeFxStore, bad: float
) -> None:
    """The writer cannot store a value that is not a finite number above zero, so
    one present means corruption. Dropping it would let 2026-12-17 silently carry an
    older fixing, which the read rule forbids (never a silent drop)."""
    store.seed([("EUR", "2026-12-16", 1.0698), ("EUR", "2026-12-17", bad)])
    with pytest.raises(FxFixingsReadError, match="2026-12-17"):
        await read_eur_fixings()
    with pytest.raises(FxFixingsReadError, match="2026-12-17"):
        await read_eur_rates(date(2026, 12, 17), date(2026, 12, 18))


async def test_an_empty_eur_table_is_no_fixings_not_a_failure(store: FakeFxStore) -> None:
    """Only BTC rows exist: no EUR fixing is stored, which is a legitimate answer
    (every day None), distinct from a failed read."""
    store.seed([("BTC", "2026-12-18", 64000.0)])
    assert await read_eur_fixings() == {}
    assert await read_eur_rates(date(2026, 12, 18), date(2026, 12, 19)) == {
        date(2026, 12, 18): None,
        date(2026, 12, 19): None,
    }


async def test_more_than_a_thousand_rows_are_read_whole(store: FakeFxStore) -> None:
    """PostgREST answers at most 1000 rows per response; 1,500 consecutive daily
    fixings from 2022-01-01 (to 2026-02-08) must all come back, not the first page."""
    store.seed(
        [
            ("EUR", (date(2022, 1, 1) + timedelta(days=i)).isoformat(), 1.0 + i / 10000)
            for i in range(1500)
        ]
    )
    assert store.max_rows == 1000
    got = await read_eur_fixings()
    assert len(got) == 1500
    assert min(got) == date(2022, 1, 1)
    assert max(got) == date(2026, 2, 8)
