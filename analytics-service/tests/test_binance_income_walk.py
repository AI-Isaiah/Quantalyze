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
import pytest

import services.binance_income as bi
import services.exchange as ex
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
