"""Phase 308 (founder 2026-12-30): dollars beside the coin of a switched OKX account count as dollars.

``Account`` is the oracle: it holds coins and dollars, takes every event of the day by hand and values
both at the day's close. The real derive must state the same days from the venue's bills alone. There
are no marks, so nothing corrects a wrong day. All amounts are synthetic."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import pandas as pd
import pytest

from services.job_worker import DispatchOutcome
from tests._okx_bills import okx_bill
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    bill,
    founder_bills,
    founder_closes,
    founder_holdings_rows,
    run_switched_derive,
)
from tests.test_okx_transfer_flows_switched import _flows, _transfer

SWITCH = 14  # days ago; the account holds only the coin and its small rest from the end of that day


@dataclass
class Account:
    """What happens on each day (``days ago`` -> events), and the hand calculation of it."""

    cal: Calendar
    dollars: float = 1_000.0
    coins: float = 2.0
    spot: dict[int, tuple[float, float, float]] = field(default_factory=dict)  # coins, price/close, $ fee
    dollar_pnl: dict[int, float] = field(default_factory=dict)
    coin_pnl: dict[int, float] = field(default_factory=dict)
    coin_fee: dict[int, float] = field(default_factory=dict)  # of that day's spot trade
    paid_in: dict[int, float] = field(default_factory=dict)
    coins_in: dict[int, float] = field(default_factory=dict)
    open_coin_pnl: float = 0.0  # of a position margined in the coin, open at the end
    inst_type: str = "SPOT"

    def __post_init__(self) -> None:
        self.closes = founder_closes(self.cal)
        for back in range(SWITCH - 1, 0, -1):  # a coin that moves a lot, up and down
            self.closes.loc[pd.Timestamp(self.cal.day(back))] *= 1.0 + 0.04 * ((back * 7) % 5 - 1)

    def close(self, back: int) -> float:
        return float(self.closes.loc[pd.Timestamp(self.cal.day(back))])

    def walk(self) -> tuple[dict[str, float], dict[str, float], dict[int, tuple[float, float]]]:
        """(dollar return per day, result over the whole account per day, balances per evening)."""
        coins, dollars = self.coins, self.dollars
        balances = {SWITCH: (coins, dollars)}
        usd: dict[str, float] = {}
        native: dict[str, float] = {}
        for back in range(SWITCH - 1, 0, -1):
            p0, p1 = self.close(back + 1), self.close(back)
            worth, held = coins * p0 + dollars, coins
            bought, ratio, fee = self.spot.get(back, (0.0, 1.0, 0.0))
            coins += bought - self.coin_fee.get(back, 0.0) + self.coin_pnl.get(back, 0.0) + self.coins_in.get(back, 0.0)
            dollars += self.dollar_pnl.get(back, 0.0) + self.paid_in.get(back, 0.0) - fee
            dollars -= bought * ratio * p1
            inflow = self.paid_in.get(back, 0.0) + self.coins_in.get(back, 0.0) * p1
            gain = coins * p1 + dollars - inflow - worth
            usd[self.cal.day(back)] = gain / worth
            native[self.cal.day(back)] = (gain - held * (p1 - p0)) / p1 / (worth / p0)
            balances[back] = (coins, dollars)
        return usd, native, balances

    def bills(self) -> list[dict[str, str]]:
        cal, out = self.cal, founder_bills(self.cal)[:4]
        for back, (bought, ratio, fee) in self.spot.items():
            price = ratio * self.close(back)
            for i, (ccy, change, paid) in enumerate(
                [("BTC", bought - self.coin_fee.get(back, 0.0), -self.coin_fee.get(back, 0.0)), ("USDT", -bought * price - fee, -fee)]
            ):
                row = okx_bill(100 + 2 * back + i, cal.noon_ms(back), ccy, "1", repr(change), inst_type=self.inst_type, pnl="0", fee=repr(paid))
                out.append({**row, "instId": "BTC-USDT", "px": repr(price)})
        out += [bill(200 + b, cal, b, "USDT", repr(v), "0") for b, v in self.dollar_pnl.items()]
        out += [bill(300 + b, cal, b, "BTC", repr(v), "0") for b, v in self.coin_pnl.items()]
        out += [_transfer(400 + b, cal, b, repr(v), ccy="USDT") for b, v in self.paid_in.items()]
        return out + [_transfer(500 + b, cal, b, repr(v)) for b, v in self.coins_in.items()]

    async def run(
        self, *, key_mode: bool = False, bills: list[dict[str, str]] | None = None,
        sold_when_read: dict[int, float] | None = None, more_when_read: dict[int, float] | None = None,
        unread: int | None = None, total_upl: str | None = None,
    ) -> SwitchedDeriveCapture:
        *_, balances = self.walk()
        holdings = [r for r in founder_holdings_rows(self.cal) if r["asof"] < self.cal.day(SWITCH - 1)]
        for back, (coins, dollars) in balances.items():
            asof = {"asof": self.cal.day(back - 1), "holding_type": "spot"}
            sold = (sold_when_read or {}).get(back, 0.0)
            coins += (more_when_read or {}).get(back, 0.0) - sold
            dollars += sold * self.close(back)
            value = coins * self.close(back)
            holdings.append({"symbol": "BTC", "quantity": "" if back == unread else repr(coins), "value_usd": repr(value), **asof})
            holdings.append({"symbol": "USDT", "value_usd": repr(dollars), **asof})
        coins, dollars = balances[1]
        price = self.close(1) * 1.07  # the live price is not the last close
        equity, upl = (coins + self.open_coin_pnl) * price, self.open_coin_pnl * price
        return await run_switched_derive(
            cal=self.cal, key_mode=key_mode, bills=self.bills() if bills is None else bills, marks=[], closes=self.closes,
            holdings_rows=holdings, total_eq=repr(equity + dollars), total_upl=repr(upl) if total_upl is None else total_upl,
            balance_details=[
                {
                    "ccy": "BTC", "eq": repr(coins + self.open_coin_pnl), "eqUsd": repr(equity),
                    "upl": repr(self.open_coin_pnl),
                },
                {"ccy": "USDT", "eq": repr(dollars), "eqUsd": repr(dollars)},
            ],
        )

    async def derive(self, *, key_mode: bool = False) -> SwitchedDeriveCapture:
        run = await self.run(key_mode=key_mode)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        return run


def _usd(run: SwitchedDeriveCapture, account: Account) -> dict[str, float]:
    first = account.cal.day(SWITCH - 1)
    return {r["date"]: r["daily_return"] for r in run.csv_rows if r["date"] >= first}


def _chart(run: SwitchedDeriveCapture) -> dict[str, float]:
    (segment,) = [s for s in run.prestamp["unit_segments"]["segments"] if s["unit"] == "BTC"]
    return {p["date"]: p["value"] for p in segment["returns"]}


CASES = {
    "dollars paid in": {"paid_in": {9: 120_000.0}},
    "dollars paid in and out again": {"paid_in": {9: 120_000.0, 4: -90_000.0}},
    "half the coin sold off its close": {"spot": {10: (-1.0, 0.95, 40.0)}},
    "sold, then bought back": {"spot": {10: (-1.0, 0.95, 40.0), 5: (0.6, 1.03, 25.0)}},
    "bought, the fee in the coin": {"paid_in": {9: 90_000.0}, "spot": {8: (0.5, 0.97, 0.0)}, "coin_fee": {8: 0.02}},
    "trading in dollars beside the coin": {"dollar_pnl": {11: 4_000.0, 7: -9_000.0, 1: 500.0}},
    "a debt in dollars": {"dollar_pnl": {11: -6_000.0, 3: 2_000.0}},
    "an open profit in the coin": {"coin_pnl": {11: 0.1}, "open_coin_pnl": 0.6},
    "a small open profit in the coin": {"coin_pnl": {11: 0.1}, "open_coin_pnl": 0.1},
    "an open loss in the coin": {"coin_pnl": {11: 0.1}, "open_coin_pnl": -0.6, "paid_in": {9: 50_000.0}},
    "a margin trade at the close": {"spot": {8: (-0.5, 1.0, 5.0)}, "inst_type": "MARGIN"},
    "everything": {
        "spot": {10: (-0.8, 0.96, 40.0), 5: (0.3, 1.02, 10.0)}, "paid_in": {9: 60_000.0},
        "dollar_pnl": {7: 3_000.0}, "coin_pnl": {8: -0.01}, "coins_in": {3: 0.4},
    },
}


@pytest.mark.parametrize("case", CASES)
async def test_every_day_is_what_the_two_balances_say(case: str) -> None:
    account = Account(Calendar.now(), **CASES[case])  # type: ignore[arg-type]
    usd, native, _ = account.walk()
    run = await account.derive()
    assert _usd(run, account) == pytest.approx(usd, rel=1e-9, abs=1e-12)
    assert _chart(run) == pytest.approx(native, rel=1e-9, abs=1e-12)
    key = await account.derive(key_mode=True)
    assert _usd(key, account) == pytest.approx(usd, rel=1e-9, abs=1e-12)


async def test_a_dollar_deposit_creates_no_return() -> None:
    """The coin chart does not move at all, and every day earns the same dollars with and without it."""
    cal = Calendar.now()
    still = Account(cal, dollars=0.0)
    paid = Account(cal, dollars=0.0, paid_in={9: 120_000.0})
    before, after = await still.derive(), await paid.derive()
    assert _chart(after) == pytest.approx(_chart(before), abs=1e-12)
    assert _chart(after) == pytest.approx(dict.fromkeys(_chart(after), 0.0), abs=1e-12)
    day, usual = _usd(after, paid), _usd(before, still)
    for back in range(SWITCH - 1, 8, -1):  # up to and including the day of the deposit
        assert day[cal.day(back)] == pytest.approx(usual[cal.day(back)], abs=1e-12)
    for back in range(8, 0, -1):  # afterwards the dollars add nothing: the day earns the same money
        worth = 2.0 * still.close(back + 1)
        assert day[cal.day(back)] * (worth + 120_000.0) == pytest.approx(
            usual[cal.day(back)] * worth, rel=1e-9, abs=1e-6
        )
    (flow,) = _flows(await paid.derive(key_mode=True))
    assert flow["usd_signed"] == 120_000.0


async def test_a_margin_trade_states_no_result_of_its_own() -> None:
    """OKX may state it as ``pnl`` already, so a margin price off the close books nothing twice."""
    cal = Calendar.now()
    off, at = (Account(cal, spot={8: (-0.5, ratio, 0.0)}, inst_type="MARGIN") for ratio in (0.9, 1.0))
    day = cal.day(8)
    assert _chart(await off.derive())[day] == pytest.approx(_chart(await at.derive())[day], abs=1e-12)


@pytest.mark.parametrize("open_pnl", [0.4, -0.4])
async def test_an_account_mode_without_a_total_open_profit_reads_the_same(open_pnl: float) -> None:
    """OKX leaves the account-level ``upl`` blank in Futures mode and fills the one of the currency."""
    account = Account(Calendar.now(), open_coin_pnl=open_pnl)
    usd, native, _ = account.walk()
    run = await account.run(total_upl="")
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert _usd(run, account) == pytest.approx(usd, rel=1e-9, abs=1e-12)
    assert _chart(run) == pytest.approx(native, rel=1e-9, abs=1e-12)


@pytest.mark.parametrize("key_mode", [False, True], ids=["strategy", "key"])
@pytest.mark.parametrize("bal_chg", ["", "x"], ids=["blank", "not a number"])
async def test_a_trade_bill_without_its_amount_refuses_by_name(key_mode: bool, bal_chg: str) -> None:
    account = Account(Calendar.now(), spot={5: (-1.0, 1.0, 0.0)})
    bills = [{**b, "balChg": bal_chg} if b["instType"] == "SPOT" else b for b in account.bills()]
    run = await account.run(key_mode=key_mode, bills=bills)
    assert run.result is not None and run.result.outcome == DispatchOutcome.FAILED
    assert "coin_trade_unreadable" in str(run.result.error_message)
    assert run.result.error_kind == "transient" and run.csv_rows == []


@pytest.mark.parametrize("unread", [None, 6], ids=["every evening read", "synced again after it"])
@pytest.mark.parametrize(
    "spot",
    [
        {5: (-1.0, 1.0, 0.0)}, {5: (-1.9, 1.0, 0.0)}, {9: (0.5, 1.0, 0.0)},
        {7: (-1.0, 1.0, 0.0), 3: (0.8, 1.0, 0.0)},
    ],
    ids=["half", "nearly all", "of dollars paid in the same day", "half and most of it back"],
)
async def test_a_conversion_without_a_bill_is_taken_from_the_stored_holdings(
    spot: dict[int, tuple[float, float, float]], unread: int | None, caplog: pytest.LogCaptureFixture
) -> None:
    """OKX lists a conversion outside the spot market in no bill of this read. The hand calculation is the
    same account with the conversion at the day's close. A second sync on the day of the conversion makes
    the evening before it unreadable; the evenings around it still show both sides."""
    account = Account(Calendar.now(), spot=spot, dollar_pnl={9: 2_000.0}, paid_in={9: 75_000.0})
    usd, native, _ = account.walk()
    run = await account.run(bills=[b for b in account.bills() if b["instType"] != "SPOT"], unread=unread)
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert _usd(run, account) == pytest.approx(usd, rel=1e-9, abs=1e-12)
    assert _chart(run) == pytest.approx(native, rel=1e-9, abs=1e-12)
    assert f"{len(spot)} conversion(s) without a bill taken from them, 0 evening(s)" in caplog.text


async def test_polls_between_a_sale_and_its_buy_back_change_nothing(caplog: pytest.LogCaptureFixture) -> None:
    """Sold and bought back within the day, twice in a row; the poll of each evening before read the
    moment in between, with the dollars of the sale."""
    cal = Calendar.now()
    account = Account(cal)
    trades = [
        {**okx_bill(90 + 2 * day + i, cal.noon_ms(day) + i * 60_000, "BTC", "1", change, pnl="0", fee="0"),
         "instId": "BTC-USDT", "px": repr(account.close(day))}
        for day in (5, 6) for i, change in enumerate(["-1.0", "1.0"])
    ]
    await _reads_as(account, caplog, bills=[*account.bills(), *trades], sold_when_read={6: 1.0, 7: 1.0})


@pytest.mark.parametrize(
    ("odd", "unread"), [({6: 1.0}, None), ({SWITCH: -1.0}, None), ({6: 1.0}, 7)],
    ids=["the evening before fits", "the first evening", "the evening before is unread"],
)
async def test_a_lone_misread_changes_nothing(
    odd: dict[int, float], unread: int | None, caplog: pytest.LogCaptureFixture
) -> None:
    """One evening shows a coin less and the dollars for it, or (the first one) a coin more and the dollars
    gone. Only a second evening that says the same makes it a conversion; no information confirms nothing."""
    cal = Calendar.now()
    a_coin = float(founder_closes(cal).loc[pd.Timestamp(cal.day(SWITCH))])
    account = Account(cal, dollars=1_000.0 + (a_coin if SWITCH in odd else 0.0))
    await _reads_as(account, caplog, sold_when_read=odd, unread=unread)


async def test_more_coin_in_the_holdings_without_dollars_for_it_is_no_conversion(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Every earlier evening shows 0.8 coin more: it left the account without a bill, or the rows hold the
    open profit too. No dollars came for it, so no debt in dollars is made up."""
    account = Account(Calendar.now(), coins=1.2)
    await _reads_as(account, caplog, more_when_read=dict.fromkeys(range(6, SWITCH + 1), 0.8))


async def test_a_conversion_of_unknown_day_is_left_to_the_bills(caplog: pytest.LogCaptureFixture) -> None:
    """The conversion left a debt in dollars. The stored rows cannot state one, so no later evening is
    usable: the day of the conversion is unknown, and it is not booked on today."""
    account = Account(Calendar.now(), spot={9: (0.5, 1.0, 0.0)})
    run = await account.run(bills=[b for b in account.bills() if b["instType"] != "SPOT"])
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert " 0 conversion(s) without a bill taken from them" in caplog.text


async def test_a_sale_with_a_bill_does_not_confirm_a_coin_that_left_without_one(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Half a coin leaves without a bill on day 5. On day 8 half a coin is sold with its bill: those dollars
    belong to the sale and prove no conversion."""
    account = Account(Calendar.now(), coins=1.5, spot={8: (-0.5, 1.0, 0.0)})
    await _reads_as(account, caplog, more_when_read=dict.fromkeys(range(6, SWITCH + 1), 0.5))


async def _reads_as(account: Account, caplog: pytest.LogCaptureFixture, **run_with: Any) -> None:
    """The run states the account's own days, and no conversion."""
    usd, *_ = account.walk()
    run = await account.run(**run_with)
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    assert _usd(run, account) == pytest.approx(usd, rel=1e-9, abs=1e-12)
    assert "conversion(s)" not in caplog.text or " 0 conversion(s)" in caplog.text
