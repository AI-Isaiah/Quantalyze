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
