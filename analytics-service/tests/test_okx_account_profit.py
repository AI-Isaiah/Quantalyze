"""Phase 308 (founder 2026-12-30): what an OKX account earned in dollars per day, stored beside its
returns. The price change of the coins it holds counts.

``Account`` (the dollars-beside-the-coin oracle) holds coins and dollars and values both by hand every
evening. The profit of a day is what its two evenings and the money paid in say; the real derive must
state the same from the venue's bills. All amounts are synthetic."""
from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd
import pytest

from services.account_profit import account_profit, join_account_profit
from services.allocator_equity_derive import read_writer_basis
from services.job_worker import _okx_archive_floor_day
from tests.fixtures.okx_unit_switch_derive_harness import Calendar, SwitchedDeriveCapture, run_switched_derive
from tests.test_nav_marks_compose_roundtrip import (  # noqa: F401  (autouse: the real marks writer)
    KEY,
    KeyDb,
    _key_inputs_payload,
    _real_marks_writer,
    at_0010,
    derive_key_ccxt,
    okx_flows,
)
from tests.test_okx_dollars_beside_coin import CASES, SWITCH, Account
from tests.test_okx_transfer_minute_price import CASH, LEFT_AT, QTY, _close, _composed, _run


def _payload(run: SwitchedDeriveCapture) -> dict[str, Any]:
    (row,) = [p for p in run.rows_for("allocator_equity_derived") if p["kind"].startswith("key_inputs:")]
    assert isinstance(row["payload"], dict)
    return row["payload"]


def _basis(record: dict[str, Any]) -> tuple[dict[str, float], dict[str, float]]:
    basis = read_writer_basis(record)
    assert basis is not None
    return basis


def _adds_up(record: dict[str, Any]) -> None:
    flows, pnl = _basis(record)
    assert min(pnl) == record["since"] and max(pnl) == record["closing_day"]
    assert record["closing_usd"] - record["opening_usd"] - sum(flows.values()) == pytest.approx(
        sum(pnl.values()), abs=1e-6
    )


ALL_CASES = {"only the coin's price moves": {}, **CASES}


@pytest.mark.parametrize("case", ALL_CASES)
async def test_the_profit_is_what_the_account_was_worth_every_evening(case: str) -> None:
    account = Account(Calendar.now(), **ALL_CASES[case])  # type: ignore[arg-type]
    *_, balances = account.walk()
    worth = {b: coins * account.close(b) + dollars for b, (coins, dollars) in balances.items()}
    paid = {
        b: account.paid_in.get(b, 0.0) + account.coins_in.get(b, 0.0) * account.close(b) for b in worth
    }
    record = _payload(await account.derive(key_mode=True))["account_profit"]
    flows, pnl = _basis(record)
    days = range(SWITCH - 1, 0, -1)
    assert {account.cal.day(b): pnl.get(account.cal.day(b), 0.0) for b in days} == pytest.approx(
        {account.cal.day(b): worth[b] - worth[b + 1] - paid[b] for b in days}, abs=1e-5
    )
    assert {d: a for d, a in flows.items() if d >= account.cal.day(SWITCH - 1)} == pytest.approx(
        {account.cal.day(b): a for b, a in sorted(paid.items(), reverse=True) if a}, abs=1e-6
    )
    # The independent check: two hand-counted balances and the transfers, no single day involved.
    assert sum(pnl[account.cal.day(b)] for b in days) == pytest.approx(
        worth[1] - worth[SWITCH] - sum(paid.values()), abs=1e-4
    )
    assert record["closing_usd"] == pytest.approx(worth[1], abs=1e-5)
    _adds_up(record)


async def test_a_coin_moved_out_is_no_loss_and_counts_at_its_minute_as_in_the_return() -> None:
    """A mark every evening. The coin leaves on day 1 at ``LEFT_AT``: what is gone is a transfer."""
    cal = Calendar.now()
    record = _payload(await _run(cal, key_mode=True))["account_profit"]
    flows, pnl = _basis(record)
    assert flows == {cal.day(1): pytest.approx(-QTY * LEFT_AT, rel=1e-12)}
    assert pnl[cal.day(1)] == pytest.approx(QTY * (LEFT_AT - _close(cal, 2)), rel=1e-9)
    assert pnl[cal.day(2)] == pytest.approx(QTY * (_close(cal, 2) - _close(cal, 3)), rel=1e-9)
    assert record["closing_usd"] == pytest.approx(CASH, rel=1e-12)
    _adds_up(record)


@pytest.mark.parametrize("case", [*ALL_CASES, "marked every evening"])
async def test_nothing_else_in_the_row_the_series_or_the_book_moves(
    case: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The record is added beside the rest; the names the compose rolls on stay unset."""
    cal = Calendar.now()

    async def derive() -> SwitchedDeriveCapture:
        if case not in ALL_CASES:
            return await _run(cal, key_mode=True)
        return await Account(cal, **ALL_CASES[case]).derive(key_mode=True)  # type: ignore[arg-type]

    with_it = await derive()
    monkeypatch.setattr("services.account_profit.account_profit", lambda *_a, **_k: None)
    without = await derive()
    a, b = dict(_payload(with_it)), dict(_payload(without))
    assert a.pop("account_profit") is not None and "account_profit" not in b
    assert "account_profit_stopped" not in a and b.pop("account_profit_stopped") == "not_computed"
    for row in (a, b):  # the two wall-clock stamps of the run itself
        row.pop("anchor_asof")
        row["nav_mark"].pop("marked_at")
    assert a == b
    assert not {"composed_flows", "composed_day_pnl"} & set(a)
    assert with_it.csv_rows == without.csv_rows
    assert _composed(with_it) == _composed(without)


ONE = "102030405060"


async def test_two_logins_to_one_account_carry_the_same_mark(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_API_TOKEN", "test-token")
    cal = Calendar.now()

    async def mark(key_id: str, account: str) -> str:
        run = await run_switched_derive(cal=cal, key_mode=True, key_id=key_id, venue_account_id=account)
        value = _payload(run)["account_profit"]["account_binding"]
        assert isinstance(value, str) and account not in value
        return value

    first, second, other = await mark("k1", ONE), await mark("k2", ONE), await mark("k3", "908070605040")
    assert first == second != other


def _older(record: dict[str, Any], days: int = 5) -> dict[str, Any]:
    """The record of an earlier night: ``days`` older days, then the first two of ``record``."""
    first = date.fromisoformat(record["since"])
    back = [(first - timedelta(days=i)).isoformat() for i in range(days, 0, -1)]
    flows, pnl = _basis(record)
    kept = sorted(pnl)[:2]
    old_pnl = {d: 10.0 * (i + 1) for i, d in enumerate(back)}
    old_flow = {back[1]: 1_000.0}
    opening = record["opening_usd"] - sum(old_pnl.values()) - sum(old_flow.values())
    all_pnl = {**old_pnl, **{d: pnl[d] for d in kept}}
    all_flow = {**old_flow, **{d: a for d, a in flows.items() if d <= kept[-1]}}
    return {
        "since": back[0], "opening_usd": opening, "closing_day": kept[-1],
        "closing_usd": opening + sum(all_pnl.values()) + sum(all_flow.values()),
        "composed_day_pnl": [{"utc_day_iso": d, "pnl_usd": a} for d, a in all_pnl.items()],
        "composed_flows": [{"utc_day_iso": d, "flow_usd": a} for d, a in all_flow.items()],
    }


async def test_days_okx_no_longer_serves_stay_in_the_record() -> None:
    account = Account(Calendar.now(), paid_in={9: 60_000.0})
    tonight = _payload(await account.derive(key_mode=True))["account_profit"]
    stored = _older(tonight)
    joined, refusal = join_account_profit(stored, tonight)
    assert refusal is None
    assert (joined["since"], joined["opening_usd"]) == (stored["since"], stored["opening_usd"])
    assert (joined["closing_day"], joined["closing_usd"]) == (
        tonight["closing_day"], pytest.approx(tonight["closing_usd"], abs=1e-6)
    )
    assert _basis(joined)[1] == pytest.approx({**_basis(stored)[1], **_basis(tonight)[1]}, abs=1e-6)
    _adds_up(joined)

    # A stored level 40 cents off is rounding. It goes into the first day read again, so the sum holds.
    off, refusal = join_account_profit({**stored, "opening_usd": stored["opening_usd"] - 0.4}, tonight)
    assert refusal is None and off["closing_usd"] == pytest.approx(tonight["closing_usd"], abs=1e-6)
    first = tonight["since"]
    assert _basis(off)[1][first] == pytest.approx(_basis(tonight)[1][first] + 0.4, abs=1e-6)


async def test_the_derive_reads_from_the_first_day_okx_serves_whole(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, dict[str, float]]] = []
    monkeypatch.setattr(
        "services.account_profit.account_profit",
        lambda *_a, from_day, marked_levels, **_k: seen.append((from_day, marked_levels)),
    )
    cal = Calendar.now()
    await _run(cal, key_mode=True)
    ((from_day, marked),) = seen
    assert from_day == _okx_archive_floor_day(datetime.now(timezone.utc))
    assert (marked[cal.day(1)], marked[cal.day(2)]) == pytest.approx((CASH, QTY * _close(cal, 2) + CASH))


async def test_a_flat_account_without_marks_or_transfers_has_a_record() -> None:
    _result, capture = await derive_key_ccxt(
        KeyDb(), returns=_series({"2026-03-04": 0.0, "2026-03-05": 0.25}), now=at_0010("2026-03-11"),
        equity=1_000.0, upl=0.0, apply_nothing=True,
    )
    record = _key_inputs_payload(capture, KEY)["account_profit"]
    assert (record["closing_day"], record["closing_usd"]) == ("2026-03-05", pytest.approx(1_000.0))
    assert _basis(record)[1] == pytest.approx({"2026-03-04": 0.0, "2026-03-05": 200.0})


async def test_a_deposit_kept_apart_from_the_books_flows_is_no_profit(monkeypatch: pytest.MonkeyPatch) -> None:
    """The book holds a transfer out of its list when it cannot use it. The marks still contain it."""
    cal = Calendar.now()
    seen: list[list[dict[str, Any]]] = []
    monkeypatch.setattr("services.account_profit.account_profit", lambda _r, flows, **_k: seen.append(flows))
    monkeypatch.setattr("services.job_worker._flows_to_carry", lambda stored, *_a: ([], list(stored)))
    stored = {"flows": [], "held_out_flows": [{"utc_day_iso": "2020-01-04", "usd_signed": 10_000.0}]}
    payload = _payload(await run_switched_derive(cal=cal, key_mode=True, stored_key_inputs=stored))
    apart = [{"utc_day_iso": "2020-01-04", "usd_signed": 10_000.0}]
    assert payload["held_out_flows"] == apart
    assert [f for f in seen[0] if f["utc_day_iso"] == "2020-01-04"] == apart


async def test_a_flat_account_without_marks_states_its_profit_from_the_live_balance() -> None:
    """1,100 tonight, 100 of it paid in on 03-08, after the last return (03-05)."""
    _result, capture = await derive_key_ccxt(
        KeyDb(), returns=_series({"2026-03-04": 0.0, "2026-03-05": 0.25}), now=at_0010("2026-03-11"),
        equity=1_100.0, upl=0.0, flows=okx_flows(), apply_nothing=True,
    )
    record = _key_inputs_payload(capture, KEY)["account_profit"]
    assert (record["since"], record["opening_usd"]) == ("2026-03-04", pytest.approx(800.0))
    assert (record["closing_day"], record["closing_usd"]) == ("2026-03-08", pytest.approx(1_100.0))
    assert _basis(record)[1] == pytest.approx({"2026-03-04": 0.0, "2026-03-05": 200.0, "2026-03-08": 0.0})


async def test_the_derive_keeps_the_stored_days(caplog: pytest.LogCaptureFixture) -> None:
    cal = Calendar.now()
    first = _payload(await run_switched_derive(cal=cal, key_mode=True))
    stored = {**first, "account_profit": _older(first["account_profit"])}
    again = _payload(await run_switched_derive(cal=cal, key_mode=True, stored_key_inputs=stored))
    assert again["account_profit"]["since"] == stored["account_profit"]["since"]
    assert "account_profit_stopped" not in again
    _adds_up(again["account_profit"])

    moved = {**stored, "account_profit": {**stored["account_profit"], "opening_usd": 1.0}}
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        kept = _payload(await run_switched_derive(cal=cal, key_mode=True, stored_key_inputs=moved))
    assert kept["account_profit"]["closing_day"] == stored["account_profit"]["closing_day"]
    assert kept["account_profit_stopped"] == "stored_level_moved"
    assert "stored_level_moved" in caplog.text


def _series(values: dict[str, float]) -> pd.Series:
    return pd.Series(list(values.values()), index=pd.DatetimeIndex(list(values)), dtype="float64")


def _rec(returns: dict[str, float], level: float, **kw: Any) -> dict[str, Any] | None:
    args: dict[str, Any] = dict(
        flows=[], dropped_day_pnl=[], unpriced_days=[], segment_terminals=[], marked_levels={},
        from_day="2026-03-01",
    )
    args.update(kw)
    flows = args.pop("flows")
    return account_profit(_series(returns), flows, terminal=(max(returns), level), **args)


def test_the_record_starts_where_the_venue_serves_whole_days() -> None:
    record = _rec({"2026-02-28": 0.5, "2026-03-01": 0.1, "2026-03-02": 0.1}, 121.0)
    assert record is not None
    assert (record["since"], record["opening_usd"]) == ("2026-03-01", pytest.approx(100.0))
    assert _basis(record)[1] == pytest.approx({"2026-03-01": 10.0, "2026-03-02": 11.0})


@pytest.mark.parametrize("wiped", [-1.0, -1.2])
def test_a_day_that_cannot_be_read_backward_ends_the_record_and_is_not_guessed(wiped: float) -> None:
    record = _rec({"2026-03-01": 0.1, "2026-03-02": wiped, "2026-03-03": 0.1}, 110.0)
    assert record is not None and record["since"] == "2026-03-03"


def test_a_stretch_without_a_price_counts_once_and_only_with_a_stored_level() -> None:
    """100 at the end of 03-01, no close on 03-02 and 03-03, 150 at the end of 03-03, +10% on 03-04."""
    returns = {"2026-03-01": 0.0, "2026-03-02": math.nan, "2026-03-04": 0.1}
    known = _rec(
        returns, 165.0, unpriced_days=["2026-03-02", "2026-03-03"],
        segment_terminals=[{"utc_day_iso": "2026-03-01", "level_usd": 100.0}],
    )
    assert known is not None and known["opening_usd"] == pytest.approx(100.0)
    assert _basis(known)[1] == pytest.approx({"2026-03-01": 0.0, "2026-03-04": 65.0})
    unknown = _rec(returns, 165.0)
    assert unknown is not None
    assert (unknown["since"], unknown["opening_usd"]) == ("2026-03-04", pytest.approx(150.0))


def _flow(day: str, usd: float) -> dict[str, Any]:
    return {"utc_day_iso": day, "usd_signed": usd}


def test_an_account_emptied_and_refilled_keeps_every_dollar() -> None:
    """Emptied on 03-04 (no mark at or under 100 dollars) and refilled on 03-05, which has no return."""
    record = _rec(
        {"2026-03-02": 0.0, "2026-03-03": 0.01, "2026-03-06": 0.01}, 51_510.0,
        flows=[_flow("2026-03-04", -101_000.0), _flow("2026-03-05", 50_000.0)],
        marked_levels={"2026-03-02": 100_000.0, "2026-03-03": 101_000.0, "2026-03-05": 51_000.0,
                       "2026-03-06": 51_510.0},
    )
    assert record is not None and record["opening_usd"] == pytest.approx(100_000.0)
    assert _basis(record)[1] == pytest.approx(
        {"2026-03-02": 0.0, "2026-03-03": 1_000.0, "2026-03-05": 1_000.0, "2026-03-06": 510.0}
    )


@pytest.mark.parametrize("evening", [49_990.0, 50_000.0, 50_010.0])
def test_a_total_loss_counts_and_the_record_goes_on(evening: float) -> None:
    """All lost on 03-03 (no mark). 50,000 paid in on 03-04, whose return is -100%. Night by night."""
    marks = {"2026-03-02": 100_000.0, "2026-03-04": evening, "2026-03-05": evening + 7.0}
    returns = {"2026-03-02": 0.0, "2026-03-04": -1.0, "2026-03-05": 0.0}
    stored: Any = None
    for night in marks:
        new = _rec(
            {d: v for d, v in returns.items() if d <= night}, marks[night],
            flows=[_flow("2026-03-04", 50_000.0)] if night >= "2026-03-04" else [],
            marked_levels={d: v for d, v in marks.items() if d <= night},
        )
        stored, refusal = join_account_profit(stored, new)
        assert refusal is None and stored["closing_day"] == night
    pnl = _basis(stored)[1]
    assert pnl["2026-03-04"] == pytest.approx(evening - 150_000.0)
    assert pnl["2026-03-05"] == pytest.approx(7.0)


def test_marks_older_than_the_window_of_the_venue_still_state_the_record() -> None:
    record = _rec(
        {"2026-02-10": 0.5, "2026-02-20": 0.1, "2026-03-02": 0.1}, 121.0,
        marked_levels={"2026-02-10": 100.0, "2026-02-20": 110.0, "2026-03-02": 121.0},
    )
    assert record is not None
    assert (record["since"], record["opening_usd"]) == ("2026-02-11", 100.0)
    assert _basis(record)[1] == pytest.approx({"2026-02-20": 10.0, "2026-03-02": 11.0})


@pytest.mark.parametrize("before", [{}, {"2026-03-01": 0.0, "2026-03-02": 0.0}])
def test_a_day_whose_return_is_unknown_is_not_stated_as_zero(before: dict[str, float]) -> None:
    """10,000 paid in on 03-03, the day's return is unknown: the record starts the day after."""
    paid = [_flow("2026-03-03", 10_000.0)]
    record = _rec({**before, "2026-03-03": math.nan, "2026-03-04": 0.0}, 10_500.0, flows=paid)
    assert record is not None and (record["since"], record["opening_usd"]) == ("2026-03-04", 10_500.0)
    # The same for a first mark that gave no return.
    marked = _rec(
        {**before, "2026-03-04": 0.0}, 10_500.0, flows=paid,
        marked_levels={"2026-03-03": 10_500.0, "2026-03-04": 10_500.0},
    )
    assert marked is not None and (marked["since"], marked["opening_usd"]) == ("2026-03-04", 10_500.0)


def test_a_day_left_out_of_the_returns_keeps_its_dollars() -> None:
    record = _rec(
        {"2026-03-01": math.nan, "2026-03-02": 0.1}, 1_111.0,
        flows=[{"utc_day_iso": "2026-03-01", "usd_signed": 1_000.0}],
        dropped_day_pnl=[{"utc_day_iso": "2026-03-01", "pnl_usd": 10.0}],
    )
    assert record is not None and record["opening_usd"] == pytest.approx(0.0, abs=1e-9)
    assert _basis(record)[1] == pytest.approx({"2026-03-01": 10.0, "2026-03-02": 101.0})


def test_a_record_that_does_not_meet_the_stored_one_never_replaces_it() -> None:
    new = _rec({"2026-03-10": 0.1, "2026-03-11": 0.1}, 121.0)
    old = _rec({"2026-03-05": 0.0, "2026-03-09": 0.0}, 100.0)
    assert old is not None
    assert join_account_profit(old, None) == (old, "not_computed")
    assert join_account_profit(None, None) == (None, "not_computed")
    assert join_account_profit(None, new) == (new, None)
    assert join_account_profit({**old, "opening_usd": 50.0}, new)[1] == "stored_level_moved"
    ended = _rec({"2026-03-05": 0.0, "2026-03-07": 0.0}, 100.0)
    assert join_account_profit(ended, new) == (ended, "days_missing_between")
    for broken in ({}, "x", {**old, "composed_flows": None}, {**old, "opening_usd": math.nan}):
        assert join_account_profit(broken, new)[1] == "stored_record_unreadable"
    joined, refusal = join_account_profit(old, new)
    assert refusal is None and joined["since"] == "2026-03-05"
    later = _rec({"2026-03-11": 0.1}, 121.0)
    assert join_account_profit(later, new) == (new, None)
