"""Phase 308 (founder ruling 2026-12-30, "as on OKX"): BTC that moves in or out of a Bybit or Binance
account counts at the price of its minute, not at the close of that day.

The real derive runs over the synthetic account of ``test_bybit_first_mark_freeze`` with one BTC
transfer beside it. The oracle states the account by hand: the marks hold the coin at the day's close,
and what the coin did while it was not in the account is nobody's return. All amounts are synthetic."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt
import pytest

import tests.test_bybit_first_mark_freeze as freeze
import tests.test_nav_marks_composite as composite
from services import broker_dailies
from services.ccxt_flows import ccxt_rows_to_dated_flows
from services.job_worker import DispatchOutcome
from tests.fixtures.okx_unit_switch_derive_harness import Calendar
from tests.test_allocator_equity_dropped_day_pnl import _key_inputs_payload
from tests.test_bybit_first_mark_freeze import KEY, LABEL, OPEN_PNL, S, DeriveRun, Fixture, _day, _ms
from tests.test_nav_marks_compose_roundtrip import assert_trustworthy, compose_curve, levels
from tests.test_okx_transfer_minute_price import _run_held
from tests.test_okx_transfer_flows_switched import _flows

CLOSE = 99_000.0
MINUTE = 90_000.0
DAY = _day(-1, LABEL)  # marked, and so is the day before it
VENUES = pytest.mark.parametrize("venue", ["bybit", "binance"])


@dataclass(frozen=True)
class BtcAccount(Fixture):
    """``coins`` move at ``at`` (day, hour, minute); before that the account holds ``held`` coins. The
    coin is worth ``CLOSE`` at every close, so only its transfer can make a return."""

    coins: float = 1.0
    held: float = 0.0
    at: tuple[str, int, int] = (DAY, 12, 0)
    currency: str = "BTC"

    def transfer_rows(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        deposits, withdrawals = super().transfer_rows()
        row = {
            "id": "btc", "type": "deposit" if self.coins > 0 else "withdrawal", "currency": self.currency,
            "amount": abs(self.coins), "timestamp": _ms(*self.at), "fee": None,
        }
        (deposits if self.coins > 0 else withdrawals).append(row)
        return deposits, withdrawals

    def nav(self, day: str) -> float:
        coins = self.held + (self.coins if day >= self.at[0] else 0.0)
        return float(self.levels(day)[day]) + OPEN_PNL + coins * CLOSE


def _account(**changes: Any) -> BtcAccount:
    base = freeze.standard_fixture()
    return BtcAccount(pnl=base.pnl, funding=base.funding, deposits=base.deposits, **changes)


async def _derive(
    venue: str, fx: BtcAccount, *, price: float = MINUTE, candles: AsyncMock | None = None,
    mode: str = "key-mode",
) -> tuple[DeriveRun, AsyncMock]:
    """The real derive; the coin's day closes are ``CLOSE`` and its minute opens at ``price``."""

    async def _candle(symbol: str, timeframe: str, since: int, limit: int) -> list[list[float]]:
        assert (symbol, timeframe, limit) == ("BTC/USDT", "1m", 1)
        return [[since, price, 1.0, 1.0, 1.0, 1.0]]

    fetch = candles or AsyncMock(side_effect=_candle)
    closes = {(d, fx.currency): CLOSE for d in {fx.at[0], DAY, S, LABEL}}
    real_patches: Callable[..., list[Any]] = freeze._patches

    def _patches(ctx: MagicMock, *args: Any, **kwargs: Any) -> list[Any]:
        ctx.exchange.fetch_ohlcv = fetch
        return [
            *real_patches(ctx, *args, **kwargs),
            patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value=closes)),
        ]

    def _seed(db: Any, seeded: Any, mark_days: Any = None, venue: str = "bybit") -> None:
        for day in mark_days or freeze._days(seeded.first_mark, seeded.last_mark):
            freeze.seed_mark(db, day, seeded.nav(day), key=KEY, open_pnl=float(OPEN_PNL), venue=venue)

    live = fx.nav(fx.last_mark) - OPEN_PNL
    with patch.object(freeze, "_patches", _patches), patch.object(freeze, "seed_marks", _seed):
        if venue == "binance":
            return (await freeze._derive_other_venue(venue, fx, live_wallet=live)).run, fetch
        return await freeze._derive_in_mode(mode, fx, live_wallet=live), fetch


def _done(run: DeriveRun) -> DeriveRun:
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    return run


def _btc_flow(run: DeriveRun, day: str = DAY) -> float:
    (flow,) = [f["usd_signed"] for f in _key_inputs_payload(run.capture, KEY)["flows"] if f["utc_day_iso"] == day]
    return float(flow)


@pytest.mark.parametrize(("venue", "mode"), [("bybit", "key-mode"), ("bybit", "strategy-mode"), ("binance", "key-mode")])
@pytest.mark.parametrize(("coins", "held"), [(1.0, 0.0), (-1.0, 1.0)], ids=["arrives", "leaves"])
async def test_the_day_is_measured_at_the_price_of_the_minute(
    venue: str, mode: str, coins: float, held: float
) -> None:
    """By hand: the evening, less what came in at its minute's price, against the evening before."""
    fx = _account(coins=coins, held=held)
    run, fetch = await _derive(venue, fx, mode=mode)
    before = fx.nav(_day(-1, DAY))
    assert _done(run).rows()[DAY] == pytest.approx((fx.nav(DAY) - coins * MINUTE - before) / before, rel=1e-9)
    fetch.assert_awaited_once()
    assert fetch.await_args is not None and fetch.await_args.args[2] == _ms(DAY, 12, 0)


@VENUES
async def test_the_allocator_book_and_the_older_days_agree_with_the_marks(venue: str) -> None:
    fx = _account()
    run, _ = await _derive(venue, fx)
    assert _btc_flow(_done(run)) == pytest.approx(MINUTE, rel=1e-12)
    payload = await compose_curve(run.db, run.capture, key=KEY, venue=venue)
    assert_trustworthy(payload)
    curve = levels(payload)
    for day in (LABEL, DAY, _day(-1, DAY)):
        assert curve[day] == pytest.approx(fx.nav(day), rel=1e-9), day
    # The writer's own chain never sees the minute price, so no other day depends on it.
    other, _ = await _derive(venue, fx, price=95_000.0)
    a, b = run.rows(), _done(other).rows()
    assert a.pop(DAY) != b.pop(DAY)
    assert a == b


@VENUES
async def test_a_transfer_up_to_the_first_mark_keeps_the_close(venue: str) -> None:
    run, fetch = await _derive(venue, _account(at=(S, 12, 0)))
    assert _btc_flow(_done(run), S) == pytest.approx(CLOSE, rel=1e-12)
    fetch.assert_not_awaited()


@VENUES
async def test_a_transfer_just_after_midnight_counts_in_the_mark_that_read_it(venue: str) -> None:
    """At 00:05 of the day after ``DAY``; the mark of ``DAY`` was read at 00:10 and holds the coin."""
    fx = replace(_account(), at=(DAY, 12, 0))
    late = _BtcAfterMidnight(**{**fx.__dict__, "at": (DAY, 24, 5)})
    run, _ = await _derive(venue, late)
    before = fx.nav(_day(-1, DAY))
    assert _done(run).rows()[DAY] == pytest.approx((fx.nav(DAY) - MINUTE - before) / before, rel=1e-9)


@dataclass(frozen=True)
class _BtcAfterMidnight(BtcAccount):
    """The transfer row carries 00:05 of the next day; the marks hold the coin from ``at``'s day on."""

    def transfer_rows(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        deposits, withdrawals = Fixture.transfer_rows(self)
        row = {"id": "btc", "type": "deposit", "currency": "BTC", "amount": 1.0, "fee": None}
        return [*deposits, {**row, "timestamp": _ms(_day(1, self.at[0]), 0, 5)}], withdrawals


@VENUES
@pytest.mark.parametrize("answer", ["empty", "other minute", "zero", "network"])
async def test_a_missing_minute_price_refuses_by_name_and_never_takes_the_close(venue: str, answer: str) -> None:
    at = _ms(DAY, 12, 0)
    candles = {
        "empty": AsyncMock(return_value=[]),
        "other minute": AsyncMock(return_value=[[at + 60_000, MINUTE, 1, 1, 1, 1]]),
        "zero": AsyncMock(return_value=[[at, 0.0, 1, 1, 1, 1]]),
        "network": AsyncMock(side_effect=ccxt.NetworkError("down")),
    }[answer]
    run, _ = await _derive(venue, _account(), candles=candles)
    assert run.result.outcome == DispatchOutcome.FAILED and run.result.error_kind == "transient"
    assert "btc_transfer_price_unread" in run.result.error_message
    assert run.rows() == {}, "nothing is written"


@VENUES
async def test_another_coin_keeps_the_close_and_is_not_looked_up(venue: str) -> None:
    run, fetch = await _derive(venue, _account(currency="ETH"))
    assert _btc_flow(_done(run)) == pytest.approx(CLOSE, rel=1e-12)
    fetch.assert_not_awaited()

    class _Beside(BtcAccount):
        def transfer_rows(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
            deposits, withdrawals = super().transfer_rows()
            return [*deposits, {**deposits[-1], "id": "usdt", "currency": "USDT", "amount": 7.0}], withdrawals

    run, fetch = await _derive(venue, _Beside(**_account().__dict__))
    assert _btc_flow(_done(run)) == pytest.approx(MINUTE + 7.0, rel=1e-12)
    fetch.assert_awaited_once()


@VENUES
async def test_a_coin_that_moves_from_okx_to_another_venue_nets_to_zero(
    venue: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One coin leaves a switched OKX account and arrives in the same minute at the same price."""
    cal = Calendar.now()
    gives = await _run_held(cal, [("-1.0", MINUTE)], key_mode=True)
    assert gives.result is not None and gives.result.outcome == DispatchOutcome.DONE, gives.result
    base = _account()
    fx = replace(
        base, pnl={**base.pnl, cal.day(1): 50}, first_mark=cal.day(3), last_mark=cal.day(1),
        at=(cal.day(1), 12, 0),
    )
    takes, _ = await _derive(venue, fx)
    (out,) = _flows(gives)
    assert out["utc_day_iso"] == cal.day(1)
    assert out["usd_signed"] + _btc_flow(_done(takes), cal.day(1)) == 0.0


@VENUES
@pytest.mark.parametrize(
    ("found", "at"),
    [(True, ("2026-03-07", 12, 0)), (True, ("2026-03-08", 0, 5)), (False, ("2026-03-07", 12, 0))],
    ids=["priced", "after midnight", "no price"],
)
async def test_a_member_of_a_stitched_strategy_counts_the_same_way(
    venue: str, found: bool, at: tuple[str, int, int]
) -> None:
    """0.001 coin arrives on 03-07, between the marks of 03-06 (1050) and 03-07 (1071 plus the coin at
    its close, 99). Without a price the whole strategy waits; no member is dropped."""
    day, instant = "2026-03-07", _ms(*at)
    row = {
        "id": "btc", "type": "deposit", "currency": "BTC", "amount": 0.001, "timestamp": instant, "fee": None,
    }

    combine: list[Any] = []

    async def _transfers(_exchange: Any, kind: str, _since: int, _until: int) -> list[dict[str, Any]]:
        combine[:] = [broker_dailies.combine_realized_and_funding]  # the harness's stand-in
        return [dict(row)] if kind == "deposits" else []

    real_ctx = composite._ctx

    def _ctx(name: str) -> MagicMock:
        ctx = real_ctx(name)
        ctx.exchange.fetch_ohlcv = AsyncMock(return_value=[[instant, MINUTE, 1, 1, 1, 1]] if found else [])
        return ctx

    marks = [
        composite.stored("2026-03-06", 1050.0, venue=venue, open_pnl=50.0),
        composite.stored(day, 1071.0 + 0.001 * CLOSE, venue=venue, open_pnl=71.0),
    ]
    with patch.object(composite, "_ctx", _ctx):
        coro = composite.run_ccxt_composite(
            windows=composite._TWO_MEMBERS, series=[composite.M1_FULL, composite.M2_FULL], venue=venue,
            marks={"key-2": marks},
            extra_patches=[
                patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=_transfers),
                patch("services.job_worker._resolve_ccxt_flow_price_index",
                      new=AsyncMock(return_value={(at[0], "BTC"): CLOSE})),
                patch("services.ccxt_flows.ccxt_rows_to_dated_flows", new=ccxt_rows_to_dated_flows),
            ],
        )
        if not found:
            with pytest.raises(RuntimeError, match="btc_transfer_price_unread"):
                await coro
            return
        run = await coro
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    # The member's own chain keeps the close; only its marks take the price of the minute.
    own_chain = combine[0].call_args_list[-1].kwargs["external_flows"]
    assert [tuple(f)[:2] for f in own_chain] == [(at[0], pytest.approx(0.001 * CLOSE, rel=1e-12))]
    assert run.csv_rows()[day] == pytest.approx((1071.0 + 99.0 - 90.0) / 1050.0 - 1.0, rel=1e-12)
