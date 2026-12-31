"""302 (founder ruling 2026-12-30): an account that lost everything leaves the allocation on the day
it reached 0. Its loss stays in the past returns, the other accounts keep showing, and it is named.

The first tests run the whole path: made-up MT5 deals through the real key writer job, and the rows it
stores through the real allocator job. Beside the account stands key-A, a flat 100,000.0. The expected
figures are worked out by hand in each docstring."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pandas as pd
import pytest

from services.allocator_equity_compose import portfolio_returns
from services.allocator_equity_derive import KeyEquity, replay_key_equity
from services.external_flows import ExternalFlow
from services.nav_marks import StoredMark
from services.nav_marks_apply import AppliedMark, emptied_day_marks
from services.nav_twr import NavReconstructionError
from tests.test_derive_allocator_equity_job import (
    _BTC_DAYS,
    _compose_no_capital_book,
    _nc_assemble,
    _nc_candidate,
    _nc_curve,
    _nc_payload,
    _nc_refused,
)
from tests.test_mt5_derive_branch import (
    _apply,
    _build_ctx,
    _csv_rows,
    _FakeMt5Transport,
    _patches,
    run_derive_broker_dailies_job,
)

BOOK_DAYS = [f"2026-06-{n:02d}" for n in range(1, 11)]
#: 20,000 paid in on day 2, 1,000 earned on day 3, all 21,000 lost on day 5.
LOST_ALL = [("flow", 2, 20_000.0), ("trade", 3, 1_000.0), ("trade", 5, -21_000.0)]


#: The balances stored on the nights before the loss. A balance of zero is never stored, so none
#: exists for day 5: this is what every account that lost everything in production looks like.
MARKS = {2: 20_000.0, 3: 21_000.0, 4: 21_000.0}
both = pytest.mark.parametrize("marks", [None, MARKS], ids=["no_marks", "marks"])


def _deal(kind: str, day: int, amount: float) -> dict[str, Any]:
    flow = kind == "flow"
    return {
        "type": 2 if flow else 1, "entry": 0 if flow else 1, "profit": amount, "swap": 0.0,
        "commission": 0.0, "fee": 0.0,
        "time": int(datetime(2026, 6, day, 9 if flow else 12, tzinfo=timezone.utc).timestamp()),
    }


async def _key_row(
    monkeypatch: pytest.MonkeyPatch, deals: list[tuple[str, int, float]], balance: float,
    marks: dict[int, float] | None = None,
) -> tuple[dict[str, Any], dict[str, float]]:
    """``marks`` are the daily balances the key's earlier nights stored, {day of June: USD}."""
    stored = [
        StoredMark(
            f"2026-06-{d:02d}", f"2026-06-{d + 1:02d}T00:10:00+00:00", "mt5", nav, 0.0, nav, "USD", 0.0
        )
        for d, nav in (marks or {}).items()
    ]
    monkeypatch.setenv("MT5_ENABLED", "true")
    now = datetime(2026, 6, 10, 20, tzinfo=timezone.utc)
    ctx, capture = _build_ctx(
        _FakeMt5Transport(
            account={"equity": balance, "balance": balance, "currency": "USD", "login": 123456},
            deals=[_deal(*d) for d in deals],
        )
    )
    with _apply(
        _patches(ctx)
        + [
            patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
            patch("services.job_worker._utc_now", new=lambda: now),
            patch("services.job_worker.read_key_marks", new=lambda *_a, **_k: stored),
        ]
    ):
        result = await run_derive_broker_dailies_job(
            {"id": "j-mt5-key", "kind": "derive_broker_dailies", "api_key_id": "key-mt5"}
        )
    assert result.outcome.name == "DONE", result.error_message
    (row,) = [
        u[1]["payload"] for u in capture["upserts"]
        if u[0] == "allocator_equity_derived" and u[1]["kind"] == "key_inputs:key-mt5"
    ]
    return row, _csv_rows(capture)


async def _book(
    monkeypatch: pytest.MonkeyPatch, deals: list[tuple[str, int, float]], balance: float,
    *, with_a: bool = True, marks: dict[int, float] | None = None, sync_status: str = "connected",
) -> dict[str, Any]:
    row, returns = await _key_row(monkeypatch, deals, balance, marks)
    book = _nc_assemble(
        [_nc_candidate("key-C", "mt5", sorted(returns), row, returns=returns)],
        a_days=BOOK_DAYS, with_a=with_a,
    )
    (key_c,) = [k for k in book["api_keys"] if k["id"] == "key-C"]
    key_c["sync_status"] = sync_status
    return await _compose_no_capital_book(book)


def _returns(payload: dict[str, Any]) -> dict[int, float]:
    return {int(x["date"][-2:]): x["r"] for x in payload["returns"]}


def _levels(payload: dict[str, Any]) -> list[float]:
    return [pytest.approx(x["equity_usd"], abs=1e-6) for x in payload["curve"]]


@pytest.mark.asyncio
@both
async def test_the_loss_stays_in_the_returns_and_the_day_after_has_no_jump(monkeypatch, marks) -> None:
    """Day 3: 1,000 / 120,000. Day 5: -21,000 / 121,000. Every other day, day 6 included, is flat."""
    payload = await _book(monkeypatch, LOST_ALL, 0.0, marks=marks)

    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload) == [100_000.0, 120_000.0, 121_000.0, 121_000.0] + [100_000.0] * 6
    expected = {day: 0.0 for day in range(2, 11)} | {3: 1_000 / 120_000, 5: -21_000 / 121_000}
    assert _returns(payload) == {d: pytest.approx(r, abs=1e-12) for d, r in expected.items()}
    assert payload["no_capital_exited_keys"] == [
        {"api_key_id": "key-C", "reason": "nonpositive", "day": "2026-06-05"}
    ]
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["key-A"]
    assert "key_omissions" not in payload


@pytest.mark.asyncio
async def test_a_loss_over_two_days_is_booked_on_each_day(monkeypatch) -> None:
    """Day 4: -10,000 / 120,000. Day 5: -10,000 / 110,000."""
    deals = [("flow", 2, 20_000.0), ("trade", 4, -10_000.0), ("trade", 5, -10_000.0)]
    returns = _returns(await _book(monkeypatch, deals, 0.0))
    assert returns[4] == pytest.approx(-10_000 / 120_000, abs=1e-12)
    assert returns[5] == pytest.approx(-10_000 / 110_000, abs=1e-12)
    assert returns[6] == 0.0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("later", "balance", "levels", "earned"),
    [
        # 5,000 paid in on day 7, no trade since: a deposit is not a return.
        ([("flow", 7, 5_000.0)], 5_000.0, [100_000.0] * 2 + [105_000.0] * 4, {}),
        # The same, then 500 earned on day 8 on a book of 105,000.
        (
            [("flow", 7, 5_000.0), ("trade", 8, 500.0)], 5_500.0,
            [100_000.0] * 2 + [105_000.0] + [105_500.0] * 3, {8: 500 / 105_000},
        ),
        # Paid in on the day of the loss.
        ([("flow", 5, 5_000.0)], 5_000.0, [105_000.0] * 6, {}),
    ],
    ids=["no_trade_yet", "trades_on", "same_day"],
)
async def test_a_deposit_brings_the_account_back_without_a_jump(
    monkeypatch, later: list, balance: float, levels: list[float], earned: dict[int, float]
) -> None:
    payload = await _book(monkeypatch, LOST_ALL + later, balance)

    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload) == [100_000.0, 120_000.0, 121_000.0, 121_000.0] + levels
    expected = {d: 0.0 for d in range(2, 11)} | {3: 1_000 / 120_000, 5: -21_000 / 121_000} | earned
    assert _returns(payload) == {d: pytest.approx(r, abs=1e-12) for d, r in expected.items()}
    assert {t["api_key_id"]: t["level_usd"] for t in payload["key_terminals"]} == {
        "key-A": 100_000.0, "key-C": pytest.approx(balance, abs=1e-6),
    }
    assert "no_capital_exited_keys" not in payload


@pytest.mark.asyncio
@pytest.mark.parametrize("after", [{7: 5_000.0, 8: 5_500.0, 9: 5_500.0}, {8: 5_500.0, 9: 5_500.0}],
                         ids=["marked_on_the_day", "marked_a_day_later"])
async def test_the_loss_stays_on_its_own_day_when_marks_resume(monkeypatch, after: dict) -> None:
    """The history is rebuilt every night, so the loss must not move to the day money came back. A
    mark that covers day 7 and day 8 books the 500 on day 8 all the same: 500 / 105,000."""
    deals = LOST_ALL + [("flow", 7, 5_000.0), ("trade", 8, 500.0)]
    payload = await _book(monkeypatch, deals, 5_500.0, marks=MARKS | after)

    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload) == [
        100_000.0, 120_000.0, 121_000.0, 121_000.0, 100_000.0, 100_000.0, 105_000.0,
        105_500.0, 105_500.0, 105_500.0,
    ]
    returns = _returns(payload)
    assert returns[5] == pytest.approx(-21_000 / 121_000, abs=1e-12)
    assert [returns[d] for d in (6, 7)] == [0.0, 0.0]
    assert returns[8] == pytest.approx(500 / 105_000, abs=1e-12)


@pytest.mark.asyncio
@both
@pytest.mark.parametrize(
    "reset",
    [[], [("flow", 5, 12.34)], [("flow", 6, 12.34)]],
    ids=["stays_below_zero", "reset_same_day", "reset_next_day"],
)
async def test_a_stop_out_a_little_below_zero_leaves_too(monkeypatch, marks, reset) -> None:
    """21,012.34 lost on 21,000: the balance ends at -12.34, and the broker may set it back to 0. The
    loss is the deals' -21,012.34, except that a stored zero day counts what the account held, 21,000,
    unless the 12.34 came in on the same day."""
    pnl = -21_000.0 if marks and reset != [("flow", 5, 12.34)] else -21_012.34
    deals = LOST_ALL[:2] + [("trade", 5, -21_012.34)] + reset
    payload = await _book(monkeypatch, deals, 0.0 if reset else -12.34, marks=marks)

    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0] * 6
    returns = _returns(payload)
    assert returns[5] == pytest.approx(pnl / 121_000, abs=1e-12)
    assert returns[6] == pytest.approx(0.0, abs=1e-12)
    assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-05"]


@pytest.mark.asyncio
@both
async def test_a_stop_out_does_not_break_the_job_once_money_comes_back(monkeypatch, marks) -> None:
    deals = LOST_ALL[:2] + [("trade", 5, -21_012.34), ("flow", 6, 12.34), ("flow", 8, 5_000.0)]
    payload = await _book(
        monkeypatch, deals, 5_000.0, marks=marks and marks | {8: 5_000.0, 9: 5_000.0}
    )
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[3:] == [121_000.0] + [100_000.0] * 3 + [105_000.0] * 3
    returns = _returns(payload)
    assert returns[5] == pytest.approx((-21_000 if marks else -21_012.34) / 121_000, abs=1e-12)
    assert [returns[d] for d in (6, 7, 8, 9)] == [pytest.approx(0.0, abs=1e-12)] * 4


@pytest.mark.asyncio
@both
async def test_money_added_on_the_day_of_the_loss_is_lost_too(monkeypatch, marks) -> None:
    """5,000 paid in on day 5 and all 26,000 lost: -26,000 on the 121,000 the day began with."""
    deals = LOST_ALL[:2] + [("flow", 5, 5_000.0), ("trade", 5, -26_000.0)]
    payload = await _book(monkeypatch, deals, 0.0, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _returns(payload)[5] == pytest.approx(-26_000 / 121_000, abs=1e-12)
    assert _levels(payload)[4:] == [100_000.0] * 6


@pytest.mark.asyncio
@pytest.mark.parametrize("marks", [None, {2: 50_000.0, 3: 50_000.0, 4: 400.0}], ids=["no_marks", "marks"])
async def test_the_small_rest_of_a_large_account_is_booked_when_it_is_lost(monkeypatch, marks) -> None:
    """50,000 falls to 400 on day 4 (-49,600 / 150,000) and the 400 goes on day 5 (-400 / 100,400).
    400 is too little after 50,000 for a return of its own, but it is still a loss."""
    deals = [("flow", 2, 50_000.0), ("trade", 4, -49_600.0), ("trade", 5, -400.0)]
    payload = await _book(monkeypatch, deals, 0.0, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload) == [100_000.0, 150_000.0, 150_000.0, 100_400.0] + [100_000.0] * 6
    returns = _returns(payload)
    assert returns[4] == pytest.approx(-49_600 / 150_000, abs=1e-12)
    assert returns[5] == pytest.approx(-400 / 100_400, abs=1e-12)
    assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-05"]


@pytest.mark.asyncio
async def test_a_small_rest_lost_over_two_days_and_a_small_refill_lost_again(monkeypatch) -> None:
    """The 400 goes in two halves: -200 / 100,400 and -200 / 100,200. Then 300 comes in on day 7 and is
    lost on day 8: -300 / 100,300. Every loss is in the returns, on its own day."""
    deals = [
        ("flow", 2, 50_000.0), ("trade", 4, -49_600.0), ("trade", 5, -200.0), ("trade", 6, -200.0),
        ("flow", 7, 300.0), ("trade", 8, -300.0),
    ]
    payload = await _book(monkeypatch, deals, 0.0)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    expected = {4: -49_600 / 150_000, 5: -200 / 100_400, 6: -200 / 100_200, 7: 0.0, 8: -300 / 100_300, 9: 0.0}
    returns = _returns(payload)
    assert {d: returns[d] for d in expected} == {
        d: pytest.approx(r, abs=1e-12) for d, r in expected.items()
    }
    assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-08"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("deals", "marks", "returns", "day"),
    [
        # 50,000 to 400 on day 4, to 40 on day 5: -49,600 / 150,000 and -360 / 100,400.
        (
            [("flow", 2, 50_000.0), ("trade", 4, -49_600.0), ("trade", 5, -360.0)],
            {2: 50_000.0, 3: 50_000.0, 4: 400.0},
            {4: -49_600 / 150_000, 5: -360 / 100_400, 6: 0.0}, "2026-06-05",
        ),
        # Emptied, then 5,000 in and 4,960 lost on day 7, a day that began with nothing.
        (
            LOST_ALL + [("flow", 7, 5_000.0), ("trade", 7, -4_960.0)], MARKS,
            {5: -21_000 / 121_000, 6: 0.0, 7: 0.0, 8: 0.0}, "2026-06-07",
        ),
    ],
    ids=["large_account", "refilled"],
)
@pytest.mark.parametrize("marked", [False, True], ids=["no_marks", "marks"])
async def test_a_loss_without_a_return_that_leaves_40_dollars_does_not_hide_the_book(
    monkeypatch, deals, marks, returns, day, marked
) -> None:
    payload = await _book(monkeypatch, deals, 40.0, marks=marks if marked else None)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    booked = _returns(payload)
    assert {d: booked[d] for d in returns} == {
        d: pytest.approx(r, abs=1e-12) for d, r in returns.items()
    }
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0, abs=1e-6)
    assert payload["no_capital_exited_keys"] == [
        {"api_key_id": "key-C", "reason": "dust", "day": day}
    ]


@pytest.mark.asyncio
async def test_a_small_test_deposit_before_the_real_one_does_not_hide_the_book(monkeypatch) -> None:
    deals = LOST_ALL + [("flow", 7, 5.0), ("flow", 8, 5_000.0)]
    payload = await _book(monkeypatch, deals, 5_005.0)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(105_005.0, abs=1e-6)
    assert [_returns(payload)[d] for d in (6, 7, 8, 9)] == [pytest.approx(0.0, abs=1e-4)] * 4


@pytest.mark.asyncio
async def test_a_marked_account_emptied_by_a_withdrawal_leaves_without_a_return(monkeypatch) -> None:
    deals = LOST_ALL[:2] + [("flow", 5, -21_000.0)]
    payload = await _book(monkeypatch, deals, 0.0, marks=MARKS)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[3:] == [121_000.0] + [100_000.0] * 6
    assert _returns(payload)[5] == 0.0
    assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-05"]


@pytest.mark.asyncio
@pytest.mark.parametrize("day", [9, 10], ids=["last_finished_day", "day_still_running"])
async def test_a_withdrawal_after_the_last_stored_balance_is_stored_and_never_a_loss(
    monkeypatch, day: int
) -> None:
    """The nights of days 2 to 8 stored a balance. Then everything is withdrawn, so the next balance
    is 0 and is not stored. The job runs on day 10. The withdrawal must reach the stored flows all the
    same: without it the account blocks the allocation and nothing says why its money is gone. On the
    day that is still running nothing is decided yet: no loss, no exit, and the account is named."""
    deals = LOST_ALL[:2] + [("flow", day, -21_000.0)]
    marks = {2: 20_000.0} | {d: 21_000.0 for d in range(3, 9)}
    row, returns = await _key_row(monkeypatch, deals, 0.0, marks)
    payload = await _book(monkeypatch, deals, 0.0, marks=marks)

    withdrawn = [f for f in row["flows"] if f["usd_signed"] < 0]
    assert min(returns.values()) == 0.0 and min(_returns(payload).values()) == 0.0
    if day == 9:
        assert withdrawn == [{"utc_day_iso": "2026-06-09", "usd_signed": -21_000.0}]
        assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
        assert _levels(payload)[2:] == [121_000.0] * 6 + [100_000.0] * 2
        assert _returns(payload)[3] == pytest.approx(1_000 / 120_000, abs=1e-12)
        assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-09"]
    else:
        assert withdrawn == []
        assert payload["is_trustworthy"] is False
        assert "no_capital_exited_keys" not in payload
        assert payload["key_omissions"] == [
            {"api_key_id": "key-C", "reason": "nonpositive", "day": None}
        ]


@pytest.mark.asyncio
@pytest.mark.parametrize("left", [21_000.0, 10_500.0], ids=["nothing_lost", "half_lost"])
async def test_a_marked_account_whose_balance_is_misread_as_zero_stays(monkeypatch, left) -> None:
    """The last stored balance is money, the deals say the money is there, only the balance reads 0.
    The stored row is the one a real loss used to leave, so the proof has to come from the deals."""
    deals = LOST_ALL[:2] + ([("trade", 5, left - 21_000.0)] if left < 21_000.0 else [])
    payload = await _book(monkeypatch, deals, 0.0, marks=MARKS)
    assert _nc_refused(payload) == {"funded_terminal": 1}
    assert "no_capital_exited_keys" not in payload
    assert payload["is_trustworthy"] is False


@pytest.mark.asyncio
@both
async def test_a_rest_under_100_dollars_leaves_as_dust(monkeypatch, marks) -> None:
    """20,960 lost on day 5, 40 left. -20,960 / 121,000 is booked and the 40 leaves without a return."""
    deals = LOST_ALL[:2] + [("trade", 5, -20_960.0)]
    payload = await _book(monkeypatch, deals, 40.0, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    returns = _returns(payload)
    assert returns[5] == pytest.approx(-20_960 / 121_000, abs=1e-12)
    assert returns[6] == 0.0
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0, abs=1e-6)
    assert payload["no_capital_exited_keys"] == [
        {"api_key_id": "key-C", "reason": "dust", "day": "2026-06-05"}
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("later", "balance", "after", "last"),
    [
        ([("flow", 7, 5_000.0)], 5_040.0, {7: 5_040.0, 8: 5_040.0, 9: 5_040.0}, 105_040.0),
        ([("trade", 7, -40.0)], 0.0, {}, 100_000.0),
    ],
    ids=["money_comes_back", "the_rest_is_lost"],
)
async def test_a_marked_loss_with_a_small_rest_stays_on_its_day(
    monkeypatch, later, balance, after, last
) -> None:
    deals = LOST_ALL[:2] + [("trade", 5, -20_960.0)] + later
    payload = await _book(monkeypatch, deals, balance, marks=MARKS | after)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    returns = _returns(payload)
    assert returns[5] == pytest.approx(-20_960 / 121_000, abs=1e-12)
    assert [returns[d] for d in (6, 7, 8)] == [pytest.approx(0.0, abs=1e-12)] * 3
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(last, abs=1e-6)


@pytest.mark.asyncio
async def test_one_night_of_disagreeing_reads_does_not_move_an_old_loss(monkeypatch) -> None:
    """Refilled on day 7, and tonight's balance is 5 away from the deals (a position closed between the
    two reads). The stored balances of days 7 and 8 confirm the deals, so the loss stays on day 5."""
    deals = LOST_ALL + [("flow", 7, 5_000.0), ("trade", 8, 500.0)]
    payload = await _book(monkeypatch, deals, 5_505.0, marks=MARKS | {7: 5_000.0, 8: 5_500.0, 9: 5_500.0})
    returns = _returns(payload)
    assert returns[5] == pytest.approx(-21_000 / 121_000, abs=1e-12)
    assert returns[7] == pytest.approx(0.0, abs=1e-12)


@pytest.mark.asyncio
@pytest.mark.parametrize(("result", "mark"), [(-300.0, 4_700.0), (100.0, 5_100.0)], ids=["loss", "gain"])
async def test_a_first_stored_balance_on_the_refill_day_does_not_hide_the_book(
    monkeypatch, result: float, mark: float
) -> None:
    """Nothing was stored before day 7, when 5,000 comes in and the account makes a result the same day.
    That result has no return (nothing was in the account before), but the levels must still add up."""
    deals = LOST_ALL + [("flow", 7, 5_000.0), ("trade", 7, result)]
    payload = await _book(monkeypatch, deals, mark, marks={7: mark, 8: mark, 9: mark})
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _returns(payload)[5] == pytest.approx(-21_000 / 121_000, abs=1e-12)
    assert _levels(payload)[4:] == [100_000.0, 100_000.0] + [100_000.0 + mark] * 4


@pytest.mark.asyncio
async def test_a_refill_lost_after_the_nightly_read_leaves_too(monkeypatch) -> None:
    """Lost on day 5, 5,000 paid in right after midnight and in the day-5 balance, lost on day 6."""
    deals = LOST_ALL + [("flow", 6, 5_000.0), ("trade", 6, -5_000.0)]
    payload = await _book(monkeypatch, deals, 0.0, marks=MARKS | {5: 5_000.0})
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0, abs=1e-6)
    assert [e["api_key_id"] for e in payload["no_capital_exited_keys"]] == ["key-C"]


@pytest.mark.asyncio
async def test_money_that_came_back_counts_from_its_own_day_without_a_newer_balance(monkeypatch) -> None:
    """50,000 on day 7, 10,000 of it lost on day 8, and no balance stored since day 4. The deals say
    what the account held: 100,000, 150,000, 140,000, and day 8 is -10,000 / 150,000. The key's row
    still says that its stored balances have stopped."""
    deals = LOST_ALL + [("flow", 7, 50_000.0), ("trade", 8, -10_000.0)]
    payload = await _book(monkeypatch, deals, 40_000.0, marks=MARKS)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0, 100_000.0, 150_000.0, 140_000.0, 140_000.0, 140_000.0]
    returns = _returns(payload)
    assert [returns[d] for d in (5, 6, 7, 8)] == [
        pytest.approx(r, abs=1e-12) for r in (-21_000 / 121_000, 0.0, 0.0, -10_000 / 150_000)
    ]
    row, _ = await _key_row(monkeypatch, deals, 40_000.0, MARKS)
    assert row["marks_trailing_since"] == "2026-06-09"


@pytest.mark.asyncio
@both
@pytest.mark.parametrize("lost", [0.0, 20_000.0], ids=["kept", "partly_lost"])
async def test_money_that_comes_back_today_does_not_show_from_the_empty_day(
    monkeypatch, marks, lost: float
) -> None:
    """50,000 paid in today, day 10, which is not a completed day yet: 100,000 through day 9."""
    deals = LOST_ALL + [("flow", 10, 50_000.0)] + ([("trade", 10, -lost)] if lost else [])
    payload = await _book(monkeypatch, deals, 50_000.0 - lost, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0] * 5 + [150_000.0 - lost]


@pytest.mark.asyncio
@both
@pytest.mark.parametrize("today", [("trade", -20_000.0), ("flow", 20_000.0)], ids=["lost", "paid_in"])
async def test_what_happens_today_does_not_show_from_the_refill_day(monkeypatch, marks, today) -> None:
    """50,000 on day 7, then 20,000 lost or paid in today, day 10: 150,000 through day 9."""
    kind, amount = today
    deals = LOST_ALL + [("flow", 7, 50_000.0), (kind, 10, amount)]
    payload = await _book(monkeypatch, deals, 50_000.0 + amount, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0] * 2 + [150_000.0] * 3 + [150_000.0 + amount]
    assert _returns(payload)[10] == pytest.approx(amount / 150_000 if kind == "trade" else 0.0, abs=1e-12)


@pytest.mark.asyncio
@both
@pytest.mark.parametrize(
    ("added", "lost", "expected"),
    [(5_000.0, 26_000.0, -1.0), (50_000.0, 70_950.0, -70_950 / 71_000), (0.0, 21_012.34, -1.0)],
    ids=["everything", "all_but_50", "a_small_debit"],
)
async def test_a_day_never_loses_more_than_everything(monkeypatch, marks, added, lost, expected) -> None:
    """The only account: 21,000 at the start of day 5, more paid in, and that lost too. Measured on
    21,000 alone the day would read -124% or -338%, and the product of the series would be negative."""
    deals = LOST_ALL[:2] + ([("flow", 5, added)] if added else []) + [("trade", 5, -lost)]
    payload = await _book(monkeypatch, deals, 21_000.0 + added - lost, with_a=False, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _returns(payload)[5] == pytest.approx(expected, abs=1e-12)


@pytest.mark.parametrize(
    ("own", "lost", "other", "expected"),
    [
        ([], 21_012.34, None, -1.0),
        ([5_000.0], 26_000.0, None, -1.0),
        ([5_000.0], 26_000.0, 500.0, -26_000 / 26_500),
        ([5_000.0, -1_000.0], 25_000.0, 500.0, -25_000 / 25_500),
    ],
    ids=["nothing_added", "new_account", "small_account", "partly_taken_out_again"],
)
def test_money_paid_into_another_account_does_not_shrink_a_total_loss(own, lost, other, expected) -> None:
    """C begins the day with 21,000 and loses all it has. 100,000 goes into account A the same day,
    which was never at risk in C: only C's own money of that day belongs under the loss."""
    d = _BTC_DAYS
    a_levels = {d[2]: 100_000.0} if other is None else {d[0]: other, d[1]: other, d[2]: other + 100_000.0}
    levels = {
        "C": KeyEquity(pd.Series({d[0]: 21_000.0, d[1]: 21_000.0, d[2]: 0.0}), None),
        "A": KeyEquity(pd.Series(a_levels), None),
    }
    returns = {
        "C": pd.Series({d[1]: 0.0, d[2]: -lost / 21_000}),
        "A": pd.Series({day: 0.0 for day in a_levels}),
    }
    flows = {"C": [(d[2], x) for x in own], "A": [(d[2], 100_000.0)]}
    out = portfolio_returns(levels, returns, flows_by_key=flows)
    assert [r["r"] for r in out.rows] == [0.0, pytest.approx(expected, abs=1e-12)]


def test_a_loss_larger_than_all_the_money_there_was_refuses_the_book() -> None:
    """300 lost on 100 and 50 paid in: 150 is missing somewhere, so there is no return to state."""
    d = _BTC_DAYS
    key = KeyEquity(pd.Series({d[0]: 100.0, d[1]: 100.0, d[2]: 10.0}), None)
    returns = {"K": pd.Series({d[1]: 0.0, d[2]: -3.0})}
    out = portfolio_returns({"K": key}, returns, flows_by_key={"K": [(d[2], 50.0), (d[2], -40.0)]})
    assert [r["date"] for r in out.rows] == [d[1]]
    assert out.nonfinite_days == 1


@pytest.mark.asyncio
async def test_a_refused_account_whose_sync_fails_is_still_named(monkeypatch) -> None:
    """The deals say 60 is left, the balance reads 0. The book is blocked, and a blocked page prints
    this list only: named by its failing sync alone, nobody would learn which account it is."""
    deals = [("flow", 2, 20_000.0), ("trade", 4, -9_500.0), ("trade", 5, -10_440.0)]
    payload = await _book(monkeypatch, deals, 0.0, sync_status="error")
    assert payload["is_trustworthy"] is False
    assert [e["api_key_id"] for e in payload["failing_key_exits"]] == ["key-C"]
    assert payload["key_omissions"] == [{"api_key_id": "key-C", "reason": "nonpositive", "day": None}]


@pytest.mark.asyncio
@both
@pytest.mark.parametrize("loss", [("trade", 5, -20_960.0), ("flow", 5, -20_960.0)], ids=["lost", "withdrawn"])
@pytest.mark.parametrize("taken", [40.0, 30.0])
async def test_taking_out_the_last_few_dollars_does_not_hide_the_book(
    monkeypatch, marks, loss, taken: float
) -> None:
    """40 is left after day 5 and is taken out on day 7."""
    deals = LOST_ALL[:2] + [loss, ("flow", 7, -taken)]
    payload = await _book(monkeypatch, deals, 40.0 - taken, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0, abs=1e-6)
    assert [_returns(payload)[d] for d in (6, 7, 8)] == [pytest.approx(0.0, abs=1e-12)] * 3
    assert [e["api_key_id"] for e in payload["no_capital_exited_keys"]] == ["key-C"]


@pytest.mark.asyncio
async def test_an_emptied_account_does_not_say_that_its_balances_have_stopped(monkeypatch) -> None:
    row, _ = await _key_row(monkeypatch, LOST_ALL, 0.0, MARKS)
    assert row["realized_terminal_day"] == "2026-06-05"
    assert "marks_trailing_since" not in row


@pytest.mark.asyncio
@both
async def test_money_paid_in_and_lost_on_one_day_does_not_stay_in_the_book(monkeypatch, marks) -> None:
    """5,000 in and lost on day 7, 5,000 in on day 9. That loss has no return, because the day began with
    nothing (the rule for every account's first day), but it must not show as money until day 9."""
    deals = LOST_ALL + [("flow", 7, 5_000.0), ("trade", 7, -5_000.0), ("flow", 9, 5_000.0)]
    payload = await _book(monkeypatch, deals, 5_000.0, marks=marks and marks | {9: 5_000.0})
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0] * 4 + [105_000.0] * 2
    assert [_returns(payload)[d] for d in (6, 7, 8, 9)] == [pytest.approx(0.0, abs=1e-12)] * 4


@pytest.mark.asyncio
@both
async def test_an_account_refilled_and_lost_on_one_day_leaves_on_that_day(monkeypatch, marks) -> None:
    deals = LOST_ALL + [("flow", 7, 5_000.0), ("trade", 7, -5_000.0)]
    payload = await _book(monkeypatch, deals, 0.0, marks=marks)
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload)[4:] == [100_000.0] * 6
    assert [e["day"] for e in payload["no_capital_exited_keys"]] == ["2026-06-07"]


@pytest.mark.asyncio
@both
async def test_an_account_at_zero_whose_sync_fails_says_so_too(monkeypatch, marks) -> None:
    """The zero may be old by now: money paid in since would not show. The exit does not change."""
    healthy = await _book(monkeypatch, LOST_ALL, 0.0, marks=marks)
    failing = await _book(monkeypatch, LOST_ALL, 0.0, marks=marks, sync_status="error")
    assert "failing_key_exits" not in healthy
    assert failing["failing_key_exits"] == [
        {"api_key_id": "key-C", "reason": "sync_failing", "day": "2026-06-05"}
    ]
    for field in ("curve", "returns", "key_terminals", "no_capital_exited_keys", "is_trustworthy"):
        assert failing[field] == healthy[field], field


@pytest.mark.parametrize(
    ("levels", "flows", "outside"),
    [
        # Paid into an account that still holds money: outside the window, as before.
        ([20_000.0, 19_000.0, 24_000.0], {3: 5_000.0}, True),
        # Taken out of an emptied account: not money coming back.
        ([20_000.0, 0.0, -50.0], {3: -50.0}, True),
        ([20_000.0, 0.0, 5_000.0], {3: 5_000.0}, False),
    ],
    ids=["funded", "withdrawal", "emptied"],
)
def test_only_money_paid_into_an_emptied_account_is_inside_the_window(levels, flows, outside) -> None:
    """Days 1 and 2 have a return, day 3 has none."""
    days = ["2026-06-01", "2026-06-02", "2026-06-03"]
    start, end, last = levels
    writer = [ExternalFlow(utc_day_iso="2026-05-31", usd_signed=start)] + [
        ExternalFlow(utc_day_iso=days[d - 1], usd_signed=a) for d, a in flows.items()
    ]
    key = replay_key_equity(
        pd.Series({days[0]: 0.0, days[1]: end / start - 1.0}), writer, last,
        history_reaches_inception=True, realized_terminal=(days[2], last), writer_flows=writer,
        writer_day_pnl={"2026-05-31": 0.0, days[0]: 0.0, days[1]: end - start, days[2]: 0.0},
    )
    assert (key.flags.get("out_of_window_flows", 0) == 1) is outside
    assert ("out_of_window_flow" in {r.value for r in key.degrade_reasons}) is outside


def test_a_deposit_on_a_day_the_key_already_states_is_not_forgiven_twice() -> None:
    """The deposit of day 4 is stated, the one of day 5 into the funded account is not. Counting the
    first as forgiven once more would hide the second."""
    d = _BTC_DAYS
    flows = [
        ExternalFlow(utc_day_iso=x, usd_signed=a)
        for x, a in ((d[0], 20_000.0), (d[3], 5_000.0), (d[4], 1_000.0))
    ]
    key = replay_key_equity(
        pd.Series({d[1]: 0.0, d[2]: -1.0}), flows, 6_000.0,
        history_reaches_inception=True, realized_terminal=(d[4], 6_000.0), writer_flows=flows,
        writer_day_pnl={d[0]: 0.0, d[1]: 0.0, d[2]: -20_000.0, d[3]: 0.0, d[4]: 0.0},
        tiny_base_days={d[3]},
    )
    assert key.flags["out_of_window_flows"] == 1


@pytest.mark.parametrize(("debit", "refused"), [(100.0, False), (101.0, True)])
def test_a_debit_over_100_dollars_is_not_an_empty_account(debit: float, refused: bool) -> None:
    d = _BTC_DAYS
    flows = [ExternalFlow(utc_day_iso=d[0], usd_signed=20_000.0)]

    def _replay() -> Any:
        return replay_key_equity(
            pd.Series({d[1]: 0.0, d[2]: -(20_000.0 + debit) / 20_000.0}), flows, -debit,
            history_reaches_inception=True, realized_terminal=(d[2], -debit), writer_flows=flows,
            writer_day_pnl={d[0]: 0.0, d[1]: 0.0, d[2]: -20_000.0 - debit},
        )

    if refused:
        with pytest.raises(NavReconstructionError, match="non-positive"):
            _replay()
    else:
        assert _replay().equity.iloc[-1] == 0.0


def _emptied(pnl: dict, flows: dict, marks: list, balance: float) -> list[tuple[str, float]]:
    out = emptied_day_marks(
        pnl, flows, marks, balance=balance, last_day="2026-06-09", dust_floor=100.0, tolerance=1.0
    )
    return [(m.day, m.nav) for m in out if m not in marks]


def test_an_emptied_day_is_not_added_over_a_stored_balance_or_a_large_debit() -> None:
    first = AppliedMark("2026-06-02", 20_000.0, 0.0)
    flows, lost = {"2026-06-02": 20_000.0}, {"2026-06-05": -20_000.0}
    assert _emptied(lost, flows, [first], 0.0) == [("2026-06-05", 0.0)]
    # A balance is stored for the day (open profit, say): it wins.
    assert _emptied(lost, flows, [first, AppliedMark("2026-06-05", 700.0, 700.0)], 0.0) == []
    # 101 below zero is a debt, not an empty account. 100 is.
    assert _emptied({"2026-06-05": -20_101.0}, flows, [first], -101.0) == []
    assert _emptied({"2026-06-05": -20_100.0}, flows, [first], -100.0) == [("2026-06-05", 0.0)]


@pytest.mark.asyncio
async def test_a_deal_history_that_is_not_whole_adds_no_zero_day(monkeypatch) -> None:
    """The deposit of day 6 is missing from the deals, so they end at 0 while the account holds 5,000.
    Without the second proof the account would leave on day 5."""
    payload = await _book(monkeypatch, LOST_ALL, 5_000.0, marks=MARKS | {6: 5_000.0, 9: 5_000.0})
    assert -21_000 / 121_000 != pytest.approx(_returns(payload).get(5, 0.0), abs=1e-6)
    assert "no_capital_exited_keys" not in payload


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("last_trade", "refused"),
    [(-500.0, {"ledger_level_funded": 1}), (-10_440.0, {"replay_refused": 1})],
    ids=["10000_left", "60_left"],
)
async def test_a_balance_wrongly_read_as_zero_does_not_remove_the_account(
    monkeypatch, last_trade: float, refused: dict[str, int]
) -> None:
    """The deals add up to money still in the account (20,000 - 9,500 - 500 = 10,000, or 60), but the
    balance reads 0.00. The writer rolls back from that zero, so it stores a -100% day here too: the
    return alone proves nothing. The account stays blocked and named, as before, and never exits."""
    deals = [("flow", 2, 20_000.0), ("trade", 4, -9_500.0), ("trade", 5, last_trade)]
    payload = await _book(monkeypatch, deals, 0.0)

    assert "no_capital_exited_keys" not in payload
    assert _nc_refused(payload) == refused
    assert payload["is_trustworthy"] is False
    assert payload["key_omissions"] == [{"api_key_id": "key-C", "reason": "nonpositive", "day": None}]


@pytest.mark.asyncio
@both
async def test_an_only_account_at_zero_is_named(monkeypatch, marks) -> None:
    """Nothing else is in the book: 20,000, 21,000, 21,000, 0. Its zero level stays listed, so that the
    AUM of 0 has a row that explains it; the page names the account by its exit all the same."""
    payload = await _book(monkeypatch, LOST_ALL, 0.0, with_a=False, marks=marks)

    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert _levels(payload) == [20_000.0, 21_000.0, 21_000.0, 0.0]
    assert _returns(payload) == {3: pytest.approx(0.05), 4: 0.0, 5: -1.0}
    assert payload["no_capital_exited_keys"] == [
        {"api_key_id": "key-C", "reason": "nonpositive", "day": "2026-06-05"}
    ]
    assert [(t["api_key_id"], t["level_usd"]) for t in payload["key_terminals"]] == [("key-C", 0.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize("last_stored", [2, 3, 4], ids=["ends_there", "one_flat_day", "two_flat_days"])
async def test_the_exit_day_is_the_day_it_reached_zero_not_the_last_stored_day(last_stored: int) -> None:
    """The writer can store flat days for an empty account. The day must not move on with them."""
    d = _BTC_DAYS
    basis = {x: 0.0 for x in d[: last_stored + 1]} | {d[2]: -20_000.0}
    row = _nc_payload(
        "nonpositive", "mt5", 0.0, d[last_stored],
        flows={d[0]: 20_000.0}, basis_flows={d[0]: 20_000.0}, basis_pnl=basis,
    )
    payload = await _compose_no_capital_book(
        _nc_assemble(
            [_nc_candidate("key-C", "mt5", d[1 : last_stored + 1], row, returns={d[2]: -1.0})]
        )
    )
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    assert payload["no_capital_exited_keys"] == [
        {"api_key_id": "key-C", "reason": "nonpositive", "day": d[2]}
    ]
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["key-A"]
    assert list(_nc_curve(payload).values()) == [
        pytest.approx(v, abs=1e-9) for v in (120_000.0, 120_000.0, 100_000.0, 100_000.0, 100_000.0)
    ]


@pytest.mark.parametrize(("funded", "proved"), [(20_000.0, True), (None, False)])
def test_a_total_loss_counts_only_when_the_record_starts_from_nothing(
    funded: float | None, proved: bool
) -> None:
    """The proof every venue needs, not only MT5. The same levels, 20,000 to 0: with the deposit they
    start from an empty account. Without it the first 20,000 came from nowhere, which is also what a
    zero read over a funded account looks like, so the replay refuses as before."""
    d = _BTC_DAYS
    flows = [ExternalFlow(utc_day_iso=d[0], usd_signed=funded)] if funded else []

    def _replay() -> Any:
        return replay_key_equity(
            pd.Series({d[1]: 0.0, d[2]: -1.0}), flows, 0.0,
            history_reaches_inception=True, realized_terminal=(d[2], 0.0),
            writer_flows=flows, writer_day_pnl={d[0]: 0.0, d[1]: 0.0, d[2]: -20_000.0},
        )

    if proved:
        key = _replay()
        assert key.degrade_reasons == frozenset()
        assert list(key.equity) == [20_000.0, 20_000.0, 0.0]
    else:
        with pytest.raises(NavReconstructionError, match="emptied stretch"):
            _replay()
