"""Phase 274 BINANCEINCOME plan 01: the Binance ``/fapi/v1/income`` window walker, arm by arm.

WHY. The derive's realized-P&L read passes ``since_ms=None``. Without window logic that read
would send no ``startTime``, get Binance's last-7-days default and read one page of at most
1000 rows, and the result would look like a quiet account. The walker sends both bounds on every
request, calls a window complete only on a short reply, splits a full one, and raises by name
instead of returning a short read. Each arm below pins one rule and has a named neuter of
``services/binance_income.py`` that turns it RED.

Every test drives the REAL walker against ``BinanceIncomeVenue`` (``tests/_binance_income.py``).
Expected requests are read from its ``calls`` log, never derived from the code under test, and
every expected number is a literal.

INSTANTS. Hand-typed, each with its ISO form beside it:
  NOW_MS                       = 1795176000000   2026-11-20T12:00:00Z (the pinned clock)
  REACH_START_MS               = 1787788800000   2026-08-27T00:00:00Z (UTC midnight of NOW_MS, minus 85 days)
  NOW_MINUS_200D_MS            = 1777896000000   2026-05-04T12:00:00Z
  NOW_MINUS_10D_MS             = 1794312000000   2026-11-10T12:00:00Z
  NOW_MINUS_10D_DAY_START_MS   = 1794268800000   2026-11-10T00:00:00Z
  LAST_WINDOW_START_MS         = 1795046400000   2026-11-19T00:00:00Z
  WINDOW_MS                    = 604800000       7 days

PROOF-01 NEUTER (each recorded verbatim in the 274-01 SUMMARY, restored from a byte backup of
``services/binance_income.py`` with ``cp`` and checked with ``cmp``):
  N4  replace the midpoint split with a re-request from the largest ``time`` of the full reply to
      the window end: test_order_does_not_change_the_rows[descending] and [shuffled] go RED.
  N5  on a full one-millisecond window return the reply's rows instead of raising:
      test_a_full_one_millisecond_window_raises_the_ceiling_with_the_prefix goes RED.
  N6  return the rows without the dedupe pass: test_a_repeated_row_is_kept_once goes RED.
  N7  in binance_income_walk_start_ms keep any ``since_ms`` (drop the older-than-reach branch):
      test_a_since_older_than_the_reach_is_clamped goes RED.
  N14 delete the deadline check: test_the_deadline_stops_window_major_with_whole_windows_only goes RED.
  N15 delete the request-cap check: test_a_spent_request_cap_raises_the_ceiling_with_the_prefix goes RED.
  N24 treat a non-list reply as an empty list: test_a_reply_that_is_not_a_list_of_dicts_raises goes RED.
"""
from __future__ import annotations

import math
from typing import Any

import ccxt
import ccxt.async_support as ccxt_async
import pytest
from unittest.mock import AsyncMock, MagicMock

import services.binance_income as bi
import services.exchange as ex
from services.exchange import fetch_daily_pnl, get_and_clear_last_dq_flags
from services.binance_income import (
    BinanceIncomeCeilingExceeded,
    BinanceIncomeDeadlineReached,
    BinanceIncomeReplyMalformed,
    binance_income_walk_start_ms,
    walk_binance_income,
)
from services.exchange_pagination import PaginationCeilingExceeded
from tests._binance_fills import NOW_MS
from tests._binance_income import BinanceIncomeVenue, income_row

DAY_MS = 86_400_000
WINDOW_MS = 604_800_000  # 7 days
REACH_START_MS = 1787788800000  # 2026-08-27T00:00:00Z
NOW_MINUS_200D_MS = 1777896000000  # 2026-05-04T12:00:00Z
NOW_MINUS_10D_MS = 1794312000000  # 2026-11-10T12:00:00Z
NOW_MINUS_10D_DAY_START_MS = 1794268800000  # 2026-11-10T00:00:00Z
LAST_WINDOW_START_MS = 1795046400000  # 2026-11-19T00:00:00Z


@pytest.fixture(autouse=True)
def _pinned_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    # raising=False: the same fixture runs on code that predates the ``_now_ms`` seam.
    monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS, raising=False)


def _never() -> float:
    return 0.0


async def _walk(
    venue: BinanceIncomeVenue,
    income_types: tuple[str, ...] = ("FUNDING_FEE",),
    *,
    start_ms: int = REACH_START_MS,
    deadline: float = math.inf,
    monotonic: Any = _never,
) -> list[dict[str, Any]]:
    return await walk_binance_income(
        venue,
        income_types=income_types,
        start_ms=start_ms,
        now_ms=NOW_MS,
        deadline=deadline,
        monotonic=monotonic,
    )


def _funding(offset_ms: int, tran_id: int, income: str = "-0.1") -> dict[str, Any]:
    """A FUNDING_FEE row ``offset_ms`` after REACH_START_MS."""
    return income_row("FUNDING_FEE", income, "BTCUSDT", REACH_START_MS + offset_ms, tran_id)


# --- the start helper -------------------------------------------------------------------------


def test_no_since_starts_at_the_utc_midnight_of_the_reach() -> None:
    assert binance_income_walk_start_ms(NOW_MS, None) == 1787788800000


def test_a_since_older_than_the_reach_is_clamped() -> None:
    assert binance_income_walk_start_ms(NOW_MS, NOW_MINUS_200D_MS) == 1787788800000


def test_a_newer_since_is_kept_aligned_down_to_its_utc_day() -> None:
    assert binance_income_walk_start_ms(NOW_MS, NOW_MINUS_10D_MS) == NOW_MINUS_10D_DAY_START_MS


def test_a_since_after_now_is_never_later_than_now() -> None:
    assert binance_income_walk_start_ms(NOW_MS, NOW_MS + 5 * DAY_MS) <= NOW_MS


# --- the tracer: one income type, reach start to now ------------------------------------------


async def test_one_income_type_is_walked_from_the_reach_start_to_now_with_both_bounds() -> None:
    rows = [
        _funding(3 * DAY_MS, 3002),
        _funding(1 * DAY_MS, 3001),
        _funding(40 * DAY_MS, 3003),
        income_row("REALIZED_PNL", "5", "BTCUSDT", REACH_START_MS + 2 * DAY_MS, 9001),
    ]
    venue = BinanceIncomeVenue(rows)

    got = await _walk(venue)

    assert [r["tranId"] for r in got] == [3001, 3002, 3003]
    assert len(venue.calls) == 13
    for call in venue.calls:
        assert call["incomeType"] == "FUNDING_FEE"
        assert {"startTime", "endTime", "limit"} <= call.keys()
        assert call["limit"] == 1000
    assert venue.calls[0]["startTime"] == 1787788800000
    assert venue.calls[-1]["endTime"] == 1795176000000
    assert venue.calls[-1]["startTime"] == LAST_WINDOW_START_MS
    for prev, nxt in zip(venue.calls, venue.calls[1:]):
        assert nxt["startTime"] == prev["endTime"] + 1
    assert venue.calls[0]["endTime"] == REACH_START_MS + WINDOW_MS - 1


def test_the_walker_sits_in_the_pagination_ceiling_family() -> None:
    assert issubclass(BinanceIncomeCeilingExceeded, PaginationCeilingExceeded)
    assert bi.BINANCE_INCOME_REACH_DAYS == 85


# --- order independence, the ceiling and the cap -----------------------------------------------

# Ten FUNDING_FEE rows at distinct instants, all inside the first window, tranId 4001..4010 in
# time order.
_TEN_ROWS = [_funding(i * 420_000 + 1_000, 4000 + i) for i in range(1, 11)]
_TEN_IDS = [4001, 4002, 4003, 4004, 4005, 4006, 4007, 4008, 4009, 4010]


@pytest.mark.parametrize("order", ["ascending", "descending", "shuffled"])
async def test_order_does_not_change_the_rows(
    monkeypatch: pytest.MonkeyPatch, order: str
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    venue = BinanceIncomeVenue(_TEN_ROWS, order=order, seed=7)

    got = await _walk(venue)

    assert [r["tranId"] for r in got] == _TEN_IDS


async def test_a_full_one_millisecond_window_raises_the_ceiling_with_the_prefix(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    same_ms = WINDOW_MS + 5_000  # inside the second window
    rows = [
        _funding(1_000, 5001),
        _funding(2_000, 5002),
        _funding(same_ms, 5003),
        _funding(same_ms, 5004),
        _funding(same_ms, 5005),
    ]
    venue = BinanceIncomeVenue(rows)

    with pytest.raises(BinanceIncomeCeilingExceeded) as caught:
        await _walk(venue)

    assert caught.value.reason == "one_ms_window_full"
    assert [r["tranId"] for r in caught.value.completed_rows] == [5001, 5002]


async def test_a_same_millisecond_pair_a_cursor_page_would_straddle_is_returned_whole(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    at = 3 * DAY_MS
    rows = [
        _funding(at - 2_000, 6001),
        _funding(at - 1_000, 6002),
        _funding(at, 6003),
        _funding(at, 6004),
    ]
    venue = BinanceIncomeVenue(rows)

    got = await _walk(venue)

    assert sorted(r["tranId"] for r in got) == [6001, 6002, 6003, 6004]


async def test_a_spent_request_cap_raises_the_ceiling_with_the_prefix(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    monkeypatch.setattr(bi, "BINANCE_INCOME_WINDOW_REQUEST_CAP", 2)
    rows = [_funding(1_000, 7001)] + [
        _funding(WINDOW_MS + i * 60_000, 7100 + i) for i in range(1, 11)
    ]
    venue = BinanceIncomeVenue(rows)

    with pytest.raises(BinanceIncomeCeilingExceeded) as caught:
        await _walk(venue)

    assert caught.value.reason == "window_request_cap"
    assert [r["tranId"] for r in caught.value.completed_rows] == [7001]
    # window 1: one request; window 2: the two the cap allows, never a third
    assert len(venue.calls) == 3


# --- WR-01 / WR-01-R: the request count follows the load, not a power-of-two cliff ---------------

#: Measured: ``/fapi/v1/income`` costs about 1.5 s a request (the 274 PROD-shape probe).
_SECONDS_PER_REQUEST = 1.5


def _heavy_account_rows(fills_per_day: int) -> list[dict[str, Any]]:
    """Every fill is one COMMISSION row and every second fill one REALIZED_PNL row, 85 days."""
    rows: list[dict[str, Any]] = []
    tran_id = 0
    for day in range(85):
        for i in range(fills_per_day):
            at = REACH_START_MS + day * DAY_MS + i * (DAY_MS // fills_per_day) + 1
            if at > NOW_MS:
                continue
            tran_id += 1
            rows.append(income_row("COMMISSION", "-0.01", "BTCUSDT", at, tran_id))
            if i % 2 == 0:
                tran_id += 1
                rows.append(income_row("REALIZED_PNL", "0.5", "BTCUSDT", at, tran_id))
    return rows


@pytest.mark.parametrize("fills_per_day", [100, 300, 600, 1000, 1500])
async def test_a_heavy_account_walk_fits_the_derive_deadline(fills_per_day: int) -> None:
    """WHY: the fixture places fills uniformly across the day, and that is what this test measures:
    a Binance account whose fills spread evenly, up to the 1500 a day parametrized here, is read, not
    refused. The walk's steady load is requests x 1.5 s and the derive's budget is
    ``DAILY_PNL_READ_DEADLINE_S``. MEASURED on this fake (requests, uniform fills): 600/day 266
    (restart every window) -> 157 (WR-01, carried span) -> 113; 1000/day 157 -> 157; 1100/day 157
    -> 179; 1150/day 316 -> 203; 1500/day 316 -> 249 (374 s).

    NAMED LIMIT (review round 3 R3-M1; CONTEXT [Gap closure, R3-M1], recorded, not fixed):
    accounts whose fills cluster into a few hours of the day reach the derive's read deadline at
    about 950 fills a day (80 percent of the fills in a 4-hour block: 278 requests at 1000 a day
    against a budget of about 265). Such an account is refused by name as ``read_deadline``, never
    short-read."""
    rows = _heavy_account_rows(fills_per_day)
    venue = BinanceIncomeVenue(rows)

    got = await _walk(venue, ("REALIZED_PNL", "COMMISSION"))

    assert len(got) == len(rows)
    assert len(venue.calls) * _SECONDS_PER_REQUEST < ex.DAILY_PNL_READ_DEADLINE_S


async def test_the_request_count_grows_smoothly_with_the_load() -> None:
    """The cliff the doubling/halving walk had was a doubling of the requests for 5 percent
    more fills (157 -> 316 between 1100 and 1150 a day, uniform fills). A smooth walk stays within 30 percent."""
    counts = []
    for fills_per_day in (1100, 1150):
        venue = BinanceIncomeVenue(_heavy_account_rows(fills_per_day))
        await _walk(venue, ("REALIZED_PNL", "COMMISSION"))
        counts.append(len(venue.calls))

    assert counts[1] <= counts[0] * 1.3


async def test_a_window_clipped_tail_does_not_reset_the_carried_span(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A row every 3 hours with a 10-row page sizes chunks to about 27 hours, so a 7-day window
    ends in a clipped tail of a few hours. That tail must not become the next window's width."""
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 10)
    rows = [_funding(i * 3 * 3_600_000, 8000 + i) for i in range(1, 8 * 12 * 5)]
    venue = BinanceIncomeVenue(rows)

    await _walk(venue)

    def first_width(window: int) -> int:
        lo_bound = REACH_START_MS + window * WINDOW_MS
        starts = [c for c in venue.calls if lo_bound <= c["startTime"] < lo_bound + WINDOW_MS]
        first = min(starts, key=lambda c: c["startTime"])
        return int(first["endTime"] - first["startTime"] + 1)

    assert first_width(2) == first_width(3) == first_width(4)
    assert first_width(2) > 12 * 3_600_000


async def test_order_does_not_change_the_rows_across_density_sizing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A burst, a quiet stretch and a clipped tail across three windows, a 5-row page: the span
    the walk carries changes from chunk to chunk, and the rows must not depend on the order."""
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 5)
    rows = [_funding(i * 60_000 + 500, 3000 + i) for i in range(40)]  # a burst, 40 rows in 40 min
    rows += [_funding(2 * DAY_MS + i * 7_200_000, 3100 + i) for i in range(12)]
    rows += [_funding(WINDOW_MS + 3 * DAY_MS + i * 20_000_000, 3200 + i) for i in range(25)]
    rows += [_funding(2 * WINDOW_MS + 5 * DAY_MS + i * 4_000_000, 3300 + i) for i in range(30)]
    expected = sorted(r["tranId"] for r in rows)

    for order in ("ascending", "descending", "shuffled"):
        got = await _walk(BinanceIncomeVenue(rows, order=order, seed=3))
        assert sorted(r["tranId"] for r in got) == expected, order


# --- dedupe -------------------------------------------------------------------------------------


async def test_a_repeated_row_is_kept_once() -> None:
    row = _funding(DAY_MS, 8001)
    venue = BinanceIncomeVenue([row, row])

    got = await _walk(venue)

    assert [r["tranId"] for r in got] == [8001]


async def test_the_same_tran_id_under_two_income_types_is_two_rows() -> None:
    rows = [
        income_row("FUNDING_FEE", "-0.1", "BTCUSDT", REACH_START_MS + DAY_MS, 8002),
        income_row("COMMISSION", "-0.2", "BTCUSDT", REACH_START_MS + DAY_MS, 8002),
    ]
    venue = BinanceIncomeVenue(rows)

    got = await _walk(venue, ("FUNDING_FEE", "COMMISSION"))

    assert sorted(r["incomeType"] for r in got) == ["COMMISSION", "FUNDING_FEE"]


async def test_identical_rows_without_a_tran_id_are_one_row_and_a_lone_one_is_kept() -> None:
    twin = income_row("FUNDING_FEE", "-0.3", "BTCUSDT", REACH_START_MS + DAY_MS, None)
    lone = income_row("FUNDING_FEE", "-0.4", "ETHUSDT", REACH_START_MS + 2 * DAY_MS, None)
    venue = BinanceIncomeVenue([twin, twin, lone])

    got = await _walk(venue)

    assert [(r["symbol"], r["income"]) for r in got] == [("BTCUSDT", "-0.3"), ("ETHUSDT", "-0.4")]


async def test_two_rows_sharing_a_tran_id_and_type_but_differing_in_payload_both_survive() -> None:
    """SF-M3: the key is the whole row payload, so a real row is never collapsed into another
    that merely shares its tranId and incomeType."""
    at = REACH_START_MS + DAY_MS
    rows = [
        income_row("FUNDING_FEE", "-0.1", "BTCUSDT", at, 8101),
        income_row("FUNDING_FEE", "-0.7", "ETHUSDT", at, 8101),
    ]
    venue = BinanceIncomeVenue(rows)

    got = await _walk(venue)

    assert sorted((r["symbol"], r["income"]) for r in got) == [
        ("BTCUSDT", "-0.1"),
        ("ETHUSDT", "-0.7"),
    ]


async def test_an_unparseable_time_row_served_in_every_window_is_kept_once() -> None:
    """The one expected repeat: the venue is modelled as serving a row whose ``time`` does not
    parse in every window. It is byte-identical each time, so it merges to one row."""
    bad = income_row("FUNDING_FEE", "-0.2", "BTCUSDT", REACH_START_MS, 8102)
    bad["time"] = "n/a"
    venue = BinanceIncomeVenue([bad])

    got = await _walk(venue)

    assert len(venue.calls) > 1
    assert [r["tranId"] for r in got] == [8102]


# --- the deadline, window-major ----------------------------------------------------------------


class _Ticker:
    """A monotonic stub: the k-th call returns k."""

    def __init__(self) -> None:
        self.n = 0

    def __call__(self) -> float:
        self.n += 1
        return float(self.n)


async def test_the_deadline_stops_window_major_with_whole_windows_only() -> None:
    types = ("REALIZED_PNL", "COMMISSION")
    rows = []
    for w in range(3):  # one row of each type in each of the first three windows
        at = REACH_START_MS + w * WINDOW_MS + 1_000
        rows.append(income_row("REALIZED_PNL", "1", "BTCUSDT", at, 9100 + w))
        rows.append(income_row("COMMISSION", "-0.1", "BTCUSDT", at + 1, 9200 + w))
    venue = BinanceIncomeVenue(rows)
    # monotonic() is read once per request: calls 1-2 are window 1, 3-4 window 2, 5 is window 3's
    # REALIZED_PNL, 6 is window 3's COMMISSION and crosses the deadline.
    with pytest.raises(BinanceIncomeDeadlineReached) as caught:
        await _walk(venue, types, deadline=5.5, monotonic=_Ticker())

    assert [r["tranId"] for r in caught.value.completed_rows] == [9100, 9200, 9101, 9201]
    assert len(venue.calls) == 5


async def test_an_infinite_deadline_never_stops_a_walk() -> None:
    venue = BinanceIncomeVenue([_funding(DAY_MS, 9301)])

    got = await _walk(venue, deadline=math.inf, monotonic=lambda: 1e18)

    assert [r["tranId"] for r in got] == [9301]


# --- malformed replies, caller errors, time typing ---------------------------------------------


@pytest.mark.parametrize(
    "reply", [{"code": -1}, [{"time": 1}, "not a row"]], ids=["dict", "non_dict_element"]
)
async def test_a_reply_that_is_not_a_list_of_dicts_raises(reply: Any) -> None:
    async def call(params: dict[str, Any]) -> Any:
        return reply

    with pytest.raises(BinanceIncomeReplyMalformed):
        await walk_binance_income(
            call,
            income_types=("FUNDING_FEE",),
            start_ms=REACH_START_MS,
            now_ms=NOW_MS,
            deadline=math.inf,
            monotonic=_never,
        )


async def test_an_exception_from_the_call_propagates_as_the_same_object() -> None:
    boom = ccxt.RateLimitExceeded("binance 429")
    venue = BinanceIncomeVenue([], effect=boom, effect_on_call=2)

    with pytest.raises(ccxt.RateLimitExceeded) as caught:
        await _walk(venue)

    assert caught.value is boom


async def test_time_served_as_a_string_gives_the_same_rows_as_an_int() -> None:
    as_int = await _walk(BinanceIncomeVenue(_TEN_ROWS, time_as="int"))
    as_str = await _walk(BinanceIncomeVenue(_TEN_ROWS, time_as="str"))

    assert [(r["tranId"], int(r["time"])) for r in as_str] == [
        (r["tranId"], int(r["time"])) for r in as_int
    ]
    assert len(as_str) == 10


async def test_a_row_with_an_unparseable_time_is_kept_after_the_timed_rows() -> None:
    bad = income_row("FUNDING_FEE", "-0.5", "BTCUSDT", 0, 9401)
    bad["time"] = "n/a"
    venue = BinanceIncomeVenue([_funding(DAY_MS, 9402), bad, _funding(2 * DAY_MS, 9403)])

    got = await _walk(venue)

    assert [r["tranId"] for r in got] == [9402, 9403, 9401]


def test_stop_exception_messages_carry_no_digit_and_no_row_data() -> None:
    for exc in (
        BinanceIncomeCeilingExceeded("one_ms_window_full"),
        BinanceIncomeCeilingExceeded("window_request_cap"),
        BinanceIncomeDeadlineReached(),
        BinanceIncomeReplyMalformed(),
    ):
        assert not any(ch.isdigit() for ch in str(exc))


# --- plan 274-03: the realized read through fetch_daily_pnl ------------------------------------
#
# Every arm drives the REAL ``fetch_daily_pnl`` on ``MagicMock(spec=ccxt.async_support.binance)``,
# so a method name ccxt 4.5.89 does not have raises ``AttributeError`` exactly as it does in
# production. WHY the realized arms exist: on 4.5.89 the old mixed-case name did not exist, every
# Binance realized read raised into the generic handler and fell back to BTC/USDT spot trades.


def _binance_exchange(venue: Any, *, spot_fills: list[dict[str, Any]] | None = None) -> MagicMock:
    exchange = MagicMock(spec=ccxt_async.binance)
    exchange.id = "binance"
    exchange.fapiprivate_get_income = venue
    exchange.fetch_my_trades = AsyncMock(return_value=spot_fills if spot_fills is not None else [])
    return exchange


def _realized_rows() -> list[dict[str, Any]]:
    day = REACH_START_MS + 2 * DAY_MS + 14 * 3_600_000  # 2026-08-29T14:00:00Z
    return [
        income_row("REALIZED_PNL", "150.0", "BTCUSDT", day, 8001),
        income_row("COMMISSION", "-5.0", "BTCUSDT", day + 1000, 8002),
        income_row("FUNDING_FEE", "-2.5", "ETHUSDT", day + 2000, 8003),
        income_row("REALIZED_PNL", "-3.0", "ETHUSDT", NOW_MS - 10 * DAY_MS, 8004),
    ]


async def test_realized_tracer_reads_income_through_the_real_ccxt_name() -> None:
    venue = BinanceIncomeVenue(_realized_rows())
    exchange = _binance_exchange(venue)
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert [(r["side"], r["price"]) for r in got] == [("buy", 150.0), ("sell", 5.0), ("sell", 3.0)]
    assert [r["timestamp"] for r in got] == [
        "2026-08-29T14:00:00+00:00",
        "2026-08-29T14:00:01+00:00",
        "2026-11-10T12:00:00+00:00",
    ]
    assert {r["order_type"] for r in got} == {"daily_pnl"}
    assert "daily_pnl_binance_income_fallback" not in flags
    exchange.fetch_my_trades.assert_not_awaited()
    assert len(venue.calls) == 26
    assert venue.calls[0]["startTime"] == 1787788800000
    assert all({"startTime", "endTime", "limit"} <= set(c) for c in venue.calls)
    # window-major: per window REALIZED_PNL then COMMISSION
    assert [c["incomeType"] for c in venue.calls[:4]] == [
        "REALIZED_PNL", "COMMISSION", "REALIZED_PNL", "COMMISSION",
    ]


async def test_realized_since_older_than_the_reach_is_clamped_to_it() -> None:
    venue = BinanceIncomeVenue([])
    await fetch_daily_pnl(_binance_exchange(venue), NOW_MINUS_200D_MS)
    get_and_clear_last_dq_flags()

    assert venue.calls[0]["startTime"] == 1787788800000


async def test_realized_since_newer_than_the_reach_is_kept_aligned_to_its_day() -> None:
    venue = BinanceIncomeVenue([])
    await fetch_daily_pnl(_binance_exchange(venue), NOW_MINUS_10D_MS)
    get_and_clear_last_dq_flags()

    assert venue.calls[0]["startTime"] == 1794268800000


# --- plan 274-03 task 3: atomic walk, rate limit, no signed URL in a log, non-USD refusal -------

_SPOT_FILL: dict[str, Any] = {
    "symbol": "BTC/USDT",
    "side": "buy",
    "price": 45000.0,
    "amount": 0.01,
    "fee": {"cost": 0.45, "currency": "USDT"},
    "datetime": "2026-11-01T10:00:00Z",
    "type": "market",
}


def _two_window_realized_rows() -> list[dict[str, Any]]:
    """Realized rows in window 1 and window 2 (the walk's fifth request is in window 3)."""
    return [
        income_row("REALIZED_PNL", "40.0", "BTCUSDT", REACH_START_MS + DAY_MS, 8101),
        income_row("REALIZED_PNL", "-7.0", "BTCUSDT", REACH_START_MS + 8 * DAY_MS, 8102),
    ]


async def test_a_mid_walk_failure_keeps_no_income_row_beside_the_spot_fallback() -> None:
    """T-274-08: rows join ``daily_pnl`` only from a walk that returned. The old append-as-you-go
    shape would leave windows 1 and 2 beside the spot fill, a mixed series nobody can interpret."""
    venue = BinanceIncomeVenue(
        _two_window_realized_rows(), effect=ccxt.ExchangeError("venue 502"), effect_on_call=5
    )
    exchange = _binance_exchange(venue, spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert [(r["symbol"], r["price"]) for r in got] == [("BTC/USDT", 45000.0)]
    assert flags.get("daily_pnl_binance_income_fallback") is True
    exchange.fetch_my_trades.assert_awaited_once()


async def test_a_mid_walk_rate_limit_is_not_swallowed_into_the_spot_fallback() -> None:
    """T-274-09: a 429 at the fifth request ends the read as ``daily_pnl_fetch_error`` plus the
    class, which the derive defers as transient, and the spot fallback never runs."""
    venue = BinanceIncomeVenue(
        _two_window_realized_rows(), effect=ccxt.RateLimitExceeded("429"), effect_on_call=5
    )
    exchange = _binance_exchange(venue, spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert got == []
    exchange.fetch_my_trades.assert_not_awaited()
    assert flags.get("daily_pnl_fetch_error") is True
    assert flags.get("daily_pnl_fetch_error_class") == "RateLimitExceeded"
    assert "daily_pnl_binance_income_fallback" not in flags


@pytest.mark.parametrize(
    "error",
    [
        ccxt.RequestTimeout("timeout"),
        ccxt.ExchangeNotAvailable("502"),
        # SF-M2: Binance -1000, -1001 and -1006 map to ccxt.OperationFailed itself, which is NOT a
        # NetworkError (ccxt 4.5.89); BadResponse is another OperationFailed child outside it.
        ccxt.OperationFailed("binance -1001 internal error, try again"),
        ccxt.BadResponse("binance empty reply"),
    ],
    ids=["RequestTimeout", "ExchangeNotAvailable", "OperationFailed", "BadResponse"],
)
async def test_a_mid_walk_transient_network_error_is_not_swallowed_into_the_spot_fallback(
    error: ccxt.OperationFailed,
) -> None:
    """WR-02 / SF-M2: a timeout or a 5xx at the fifth request is as transient as a 429. It ends
    the read as ``daily_pnl_fetch_error`` plus the class (the derive retries it, as it does for
    OKX), never the permanent income-fallback refusal, and no spot read is spent."""
    venue = BinanceIncomeVenue(_two_window_realized_rows(), effect=error, effect_on_call=5)
    exchange = _binance_exchange(venue, spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert got == []
    exchange.fetch_my_trades.assert_not_awaited()
    assert flags.get("daily_pnl_fetch_error") is True
    assert flags.get("daily_pnl_fetch_error_class") == type(error).__name__
    assert "daily_pnl_binance_income_fallback" not in flags


async def test_a_failed_walk_logs_no_signature_and_no_traceback(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """T-274-07: ccxt network errors embed the signed URL ending ``signature=<HMAC>``. The hex is
    built at runtime so no credential-shaped literal is committed."""
    import logging

    hmac_hex = "ab" * 32
    signed = ccxt.RequestTimeout(
        "binance GET https://fapi.binance.com/fapi/v1/income?timestamp=1&signature=" + hmac_hex
    )
    venue = BinanceIncomeVenue([], effect=signed, effect_on_call=3)
    exchange = _binance_exchange(venue)

    with caplog.at_level(logging.DEBUG):
        await fetch_daily_pnl(exchange)
    get_and_clear_last_dq_flags()

    assert caplog.records, "the failed walk must log something"
    for rec in caplog.records:
        assert hmac_hex not in rec.getMessage()
        assert rec.exc_info is None


# --- review SF-M5 / IN-02: a row with no usable ``income`` or ``time`` is malformed -----------


def _convert(row: dict[str, Any]) -> tuple[list[dict[str, Any]] | None, dict[str, Any]]:
    get_and_clear_last_dq_flags()
    records = ex._binance_income_to_daily_pnl([row])
    return records, get_and_clear_last_dq_flags()


def _good_row(**over: Any) -> dict[str, Any]:
    row = income_row("REALIZED_PNL", "5.0", "BTCUSDT", REACH_START_MS + DAY_MS, 9001)
    row.update(over)
    return row


def test_a_row_with_no_income_key_is_malformed_not_a_zero_row() -> None:
    row = _good_row()
    del row["income"]

    records, flags = _convert(row)

    assert records == []
    assert flags.get("daily_pnl_malformed_binance") is True


@pytest.mark.parametrize(
    "bad_time",
    ["missing", 1_795_000_000.5, "2026-11-19T00:00:00Z", "n/a", "9" * 20],
    ids=["missing", "float", "iso", "text", "out_of_range_numeric_text"],
)
def test_a_row_whose_time_does_not_parse_is_dropped_and_flagged(bad_time: Any) -> None:
    """No raw timestamp survives and no ``fromtimestamp`` error reaches the generic spot fallback."""
    row = _good_row()
    if bad_time == "missing":
        del row["time"]
    else:
        row["time"] = bad_time

    records, flags = _convert(row)

    assert records == []
    assert flags.get("daily_pnl_malformed_binance") is True


def test_a_row_with_a_valid_time_keeps_its_iso_timestamp_and_no_flag() -> None:
    records, flags = _convert(_good_row(time=str(REACH_START_MS + DAY_MS)))

    assert records is not None
    assert [r["timestamp"] for r in records] == ["2026-08-28T00:00:00+00:00"]
    assert "daily_pnl_malformed_binance" not in flags


def _non_usd_rows(*, income: str = "-0.0021", asset: str = "BNB") -> list[dict[str, Any]]:
    return [
        income_row("REALIZED_PNL", "40.0", "BTCUSDT", REACH_START_MS + DAY_MS, 8201),
        income_row(
            "COMMISSION", income, "BTCUSDT", REACH_START_MS + 8 * DAY_MS, 8202, asset=asset
        ),
    ]


async def _read_with_log(
    rows: list[dict[str, Any]], caplog: pytest.LogCaptureFixture
) -> tuple[MagicMock, dict[str, Any], list[dict[str, Any]]]:
    import logging

    exchange = _binance_exchange(BinanceIncomeVenue(rows), spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):
        got = await fetch_daily_pnl(exchange)
    return exchange, get_and_clear_last_dq_flags(), got


async def test_non_usd_a_bnb_commission_refuses_the_read_by_name(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """T-274-26: a BNB commission is never valued 1:1 as USDT."""
    exchange, flags, got = await _read_with_log(_non_usd_rows(), caplog)

    assert got == []
    assert flags.get("daily_pnl_non_usd_binance") is True
    assert "daily_pnl_binance_income_fallback" not in flags
    exchange.fetch_my_trades.assert_not_awaited()
    census = [r.getMessage() for r in caplog.records if "not a stable coin" in r.getMessage()]
    assert len(census) == 1
    assert "'BNB': 1" in census[0]


async def test_non_usd_a_blank_asset_with_income_refuses_as_blank(
    caplog: pytest.LogCaptureFixture,
) -> None:
    rows = [income_row("REALIZED_PNL", "40.0", "BTCUSDT", REACH_START_MS + DAY_MS, 8301, asset="")]
    exchange, flags, got = await _read_with_log(rows, caplog)

    assert got == []
    assert flags.get("daily_pnl_non_usd_binance") is True
    exchange.fetch_my_trades.assert_not_awaited()
    census = [r.getMessage() for r in caplog.records if "not a stable coin" in r.getMessage()]
    assert len(census) == 1
    assert "'blank': 1" in census[0]


async def test_non_usd_a_zero_income_bnb_row_does_not_refuse(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A zero contributes nothing at any rate, so it never refuses."""
    exchange, flags, got = await _read_with_log(_non_usd_rows(income="0"), caplog)

    assert [r["price"] for r in got] == [40.0, 0.0]
    assert "daily_pnl_non_usd_binance" not in flags
    exchange.fetch_my_trades.assert_not_awaited()


async def test_non_usd_stable_assets_are_kept(caplog: pytest.LogCaptureFixture) -> None:
    rows = [
        income_row("REALIZED_PNL", "1.0", "BTCUSDT", REACH_START_MS + DAY_MS, 8401, asset="USDT"),
        income_row("REALIZED_PNL", "2.0", "BTCUSDC", REACH_START_MS + DAY_MS + 1, 8402, asset="USDC"),
        income_row("COMMISSION", "-3.0", "BTCFDUSD", REACH_START_MS + DAY_MS + 2, 8403, asset="FDUSD"),
    ]
    exchange, flags, got = await _read_with_log(rows, caplog)

    assert [(r["side"], r["price"]) for r in got] == [("buy", 1.0), ("buy", 2.0), ("sell", 3.0)]
    assert "daily_pnl_non_usd_binance" not in flags
    exchange.fetch_my_trades.assert_not_awaited()


def test_the_verdict_names_daily_pnl_non_usd_binance() -> None:
    verdict = ex.daily_pnl_read_verdict({"daily_pnl_non_usd_binance": True})

    assert verdict.reasons == ("daily_pnl_non_usd_binance",)
    assert verdict.error_class is None
    assert verdict.rate_limited is False


def test_daily_pnl_non_usd_binance_is_sync_owned() -> None:
    """The queued sync owns the key, so a clean later sync clears a refusal an earlier one stored."""
    from services.job_worker import _is_sync_owned_daily_pnl_key

    assert _is_sync_owned_daily_pnl_key("daily_pnl_non_usd_binance") is True


# --- plan 274-06 task 1: a ceiling returns the whole-window prefix, flags it, never reads spot ---
#
# WHY: a ceiling is a RuntimeError (``PaginationCeilingExceeded``), so before its own handler it
# reached the generic ``except Exception`` and every truncated read fell to BTC/USDT spot trades
# with the permanent income-fallback flag, a stored series that is neither the futures P&L nor
# labelled as truncated. The OKX read returns the contiguous oldest prefix (VREAD-07); so does this.


def _ceiling_rows() -> list[dict[str, Any]]:
    """Window 1 one REALIZED_PNL, window 2 one COMMISSION, window 3 three same-millisecond
    REALIZED_PNL rows (a full reply at limit 3 that no split can separate), window 5 one more."""
    stuck = REACH_START_MS + 2 * WINDOW_MS + 5_000
    return [
        income_row("REALIZED_PNL", "10.0", "BTCUSDT", REACH_START_MS + 1_000, 9501),
        income_row("COMMISSION", "-1.0", "BTCUSDT", REACH_START_MS + WINDOW_MS + 1_000, 9502),
        income_row("REALIZED_PNL", "2.0", "BTCUSDT", stuck, 9503),
        income_row("REALIZED_PNL", "3.0", "BTCUSDT", stuck, 9504),
        income_row("REALIZED_PNL", "4.0", "BTCUSDT", stuck, 9505),
        income_row("REALIZED_PNL", "5.0", "BTCUSDT", REACH_START_MS + 4 * WINDOW_MS + 1_000, 9506),
    ]


async def test_a_ceiling_returns_the_whole_window_prefix_flags_it_and_never_reads_spot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    exchange = _binance_exchange(BinanceIncomeVenue(_ceiling_rows()), spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert got == [
        {
            "exchange": "binance", "symbol": "BTCUSDT", "side": "buy", "price": 10.0,
            "quantity": 1, "fee": 0, "fee_currency": "USDT",
            "timestamp": "2026-08-27T00:00:01+00:00", "order_type": "daily_pnl",
        },
        {
            "exchange": "binance", "symbol": "BTCUSDT", "side": "sell", "price": 1.0,
            "quantity": 1, "fee": 0, "fee_currency": "USDT",
            "timestamp": "2026-09-03T00:00:01+00:00", "order_type": "daily_pnl",
        },
    ]
    assert flags.get("daily_pnl_truncated_binance") is True
    assert "daily_pnl_binance_income_fallback" not in flags
    assert "daily_pnl_non_usd_binance" not in flags
    exchange.fetch_my_trades.assert_not_awaited()
    assert "daily_pnl_truncated_binance" in ex.daily_pnl_read_verdict(flags).reasons


async def test_a_spent_request_cap_returns_the_same_prefix_and_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    monkeypatch.setattr(bi, "BINANCE_INCOME_WINDOW_REQUEST_CAP", 2)
    rows = [income_row("REALIZED_PNL", "10.0", "BTCUSDT", REACH_START_MS + 1_000, 9601)] + [
        income_row("REALIZED_PNL", "1.0", "BTCUSDT", REACH_START_MS + WINDOW_MS + i * 60_000, 9610 + i)
        for i in range(1, 11)
    ]
    exchange = _binance_exchange(BinanceIncomeVenue(rows), spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert [(r["side"], r["price"], r["timestamp"]) for r in got] == [
        ("buy", 10.0, "2026-08-27T00:00:01+00:00")
    ]
    assert flags.get("daily_pnl_truncated_binance") is True
    assert "daily_pnl_binance_income_fallback" not in flags
    exchange.fetch_my_trades.assert_not_awaited()


async def test_a_non_usd_row_in_the_prefix_refuses_the_read_with_an_empty_list(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The prefix goes through the same conversion as a full read: a BNB commission in a whole
    earlier window refuses by name, and the truncation is still stamped beside it."""
    monkeypatch.setattr(bi, "BINANCE_INCOME_LIMIT", 3)
    rows = _ceiling_rows() + [
        income_row("COMMISSION", "-0.002", "BTCUSDT", REACH_START_MS + 2_000, 9507, asset="BNB")
    ]
    exchange = _binance_exchange(BinanceIncomeVenue(rows), spot_fills=[dict(_SPOT_FILL)])
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange)

    flags = get_and_clear_last_dq_flags()
    assert got == []
    assert flags.get("daily_pnl_truncated_binance") is True
    assert flags.get("daily_pnl_non_usd_binance") is True
    assert "daily_pnl_binance_income_fallback" not in flags
    exchange.fetch_my_trades.assert_not_awaited()


# --- plan 274-06 task 2: the deadline prefix, the no-deadline caller, the shared start ---------


class _OffsetTicker:
    """A monotonic stub for ``fetch_daily_pnl``: its setup call reads 0.0, then the k-th request
    reads k (so a deadline of 5.5 is crossed by the sixth request)."""

    def __init__(self) -> None:
        self.n = 0

    def __call__(self) -> float:
        self.n += 1
        return float(self.n - 1)


def _three_window_rows() -> list[dict[str, Any]]:
    rows = []
    for w in range(3):
        at = REACH_START_MS + w * WINDOW_MS + 1_000
        rows.append(income_row("REALIZED_PNL", "1.0", "BTCUSDT", at, 9700 + w))
        rows.append(income_row("COMMISSION", "-0.1", "BTCUSDT", at + 1, 9710 + w))
    return rows


async def test_a_deadline_returns_the_whole_window_prefix_flags_it_and_never_reads_spot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from services.job_worker import _realized_refusal_token

    monkeypatch.setattr(ex, "_monotonic", _OffsetTicker())
    exchange = _binance_exchange(
        BinanceIncomeVenue(_three_window_rows()), spot_fills=[dict(_SPOT_FILL)]
    )
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange, read_deadline_s=5.5)

    flags = get_and_clear_last_dq_flags()
    assert [(r["side"], r["price"], r["timestamp"]) for r in got] == [
        ("buy", 1.0, "2026-08-27T00:00:01+00:00"),
        ("sell", 0.1, "2026-08-27T00:00:01.001000+00:00"),
        ("buy", 1.0, "2026-09-03T00:00:01+00:00"),
        ("sell", 0.1, "2026-09-03T00:00:01.001000+00:00"),
    ]
    assert flags.get("daily_pnl_deadline_binance") is True
    assert "daily_pnl_truncated_binance" not in flags
    assert "daily_pnl_binance_income_fallback" not in flags
    exchange.fetch_my_trades.assert_not_awaited()
    assert _realized_refusal_token("daily_pnl_deadline_binance") == "read_deadline"


async def test_no_deadline_caller_is_never_truncated_by_the_clock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A clock that runs 1000 s per read: any finite deadline (the module's own 397 s default
    # included) would be crossed by the second request, so only a truly absent deadline reads on.
    ticks = iter(range(0, 10_000_000, 1000))
    monkeypatch.setattr(ex, "_monotonic", lambda: float(next(ticks)))
    exchange = _binance_exchange(BinanceIncomeVenue(_three_window_rows()))
    get_and_clear_last_dq_flags()

    got = await fetch_daily_pnl(exchange, read_deadline_s=None)

    flags = get_and_clear_last_dq_flags()
    assert len(got) == 6
    assert "daily_pnl_deadline_binance" not in flags


async def test_shared_start_realized_and_funding_send_the_same_first_start_time() -> None:
    """CONTEXT settled [Reach]: at one clock with ``since_ms`` None both reads begin on the same
    UTC day, so ``realized_reach_start`` can stay None for Binance."""
    from services.funding_fetch import fetch_funding_binance

    realized_venue = BinanceIncomeVenue([])
    await fetch_daily_pnl(_binance_exchange(realized_venue))
    get_and_clear_last_dq_flags()
    funding_venue = BinanceIncomeVenue([])
    await fetch_funding_binance(_binance_exchange(funding_venue), "strategy-1", None)

    assert realized_venue.calls[0]["startTime"] == funding_venue.calls[0]["startTime"]
    assert realized_venue.calls[0]["startTime"] == 1787788800000
