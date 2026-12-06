"""Phase 264 KEYBASE plan 03 (D-02): an OKX derive books its funding and trading transfer bills.

The defect. The nightly OKX derive reads deposit history and withdrawal history for its capital
flows, and those endpoints never list a move between the account's own funding and trading
wallets. The derive anchors on ``totalEq``, which is the TRADING account's equity, so such a move
changes the anchor with no flow booked, and every day inside the next bills reach is rebuilt on a
base that is wrong by the amount moved. Since Phase 262 a day that ages past the reach freezes
with that error. The 2026-07-03 move of about 95k left every key-mode row Feb..Jun about 1.95x too
large; this module pins the repair.

Founder ruling 3 (CONTEXT D-02, verbatim): "Live defect: "Fix it in 264 (Recommended)". OKX
funding↔trading transfers become flows on the key path, with a test that is RED on current code."

Two planning decisions of the orchestrator (CONTEXT "Planning decisions", 2026-12-06) that these
arms pin:

* Replace rule: "For OKX, type-1 transfer bills REPLACE the deposit-history and withdrawal-history
  reads at the derive's flow seam (key and strategy mode)." The trading account only gains or loses
  capital by a transfer bill, and an on-chain withdrawal leaves from the funding account only, so
  booking both would count one movement twice.
* Currency rule: "a transfer follows the same currency rule as a realized bill on the same path."
  A stable-coin transfer is valued 1.0; on the non-switched path a non-stable transfer refuses the
  derive by name (``okx_transfer_non_usd``), as a non-USD realized bill refuses it
  (``daily_pnl_non_usd_okx``).

OKX v5 docs the replace rule rests on (fetched 2026-12-06): Get balance, "Retrieve a list of assets
(with non-zero balance), remaining balance, and available amount in the trading account."; Withdrawal,
"Only supported withdrawal of assets from funding account."; bills ``from`` / ``to``, "6: Funding
account 18: Trading account Only applicable to transfer."; bill types, type "1" Transfer, subTypes
"11" Transfer in and "12" Transfer out.

Oracle rule: every date is typed as today minus a literal, never a calendar constant (the derive
reads the wall clock and the venue's bills reach is relative to it), and every expected value is
computed in the test from the roll ``nav[t-1] = nav[t] - pnl[t] - flows[t]`` from the live anchor,
never read from the code under test.

What fails these arms and how: the tracer and the driven arms go RED on the pre-fix code by
assertion (no transfer is read, so no flow is booked and the earlier days carry the post-transfer
base); the Bybit/Binance guard arm is GREEN on the pre-fix code and fails if the new keyword ever
reaches another venue's realized read. Plan 264-06 owns the neuters that prove each guard can fail.

The harness is a PRIVATE copy of what the derive needs (plans 264-06 and 264-05 import it): the real
combine behind a spy, the REAL ``fetch_daily_pnl`` walking an ``OkxBillsArchive`` per endpoint, and
the supabase stub of ``tests/fixtures/okx_unit_switch_derive_harness.py`` (imported, not edited).
This module imports nothing plan 264-03 creates, so it runs on the pre-fix code.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

import services.broker_dailies as _bd
import services.exchange as ex
from services.job_worker import DispatchOutcome, DispatchResult, run_derive_broker_dailies_job
from services.nav_marks import StoredMark
from tests._okx_bills import OkxBillsArchive, okx_bill
from tests.fixtures.okx_unit_switch_derive_harness import (
    DAY_MS,
    Calendar,
    SwitchedDeriveCapture,
    _build_ctx,
)

ANCHOR_USD = 100_000.0


# --- the private harness ---------------------------------------------------------------------------


def live_floor_ms(cal: Calendar) -> int:
    """00:00 UTC of the oldest day ``GET /account/bills`` serves (today minus six days)."""
    midnight = datetime.combine(cal.today, datetime.min.time(), tzinfo=timezone.utc)
    return int(midnight.timestamp() * 1000) - 6 * DAY_MS


def pnl_bill(bill_id: int, cal: Calendar, back: int, pnl: str, *, ccy: str = "USDT") -> dict[str, str]:
    """A realized swap bill (type 2, ``fee`` 0) at noon UTC ``back`` days ago."""
    row = okx_bill(
        bill_id, cal.noon_ms(back), ccy, "10000", pnl,
        bill_type="2", inst_type="SWAP", pnl=pnl, fee="0",
    )
    row["ccy"] = ccy
    return row


def transfer_bill(
    bill_id: int,
    cal: Calendar,
    back: int,
    bal_chg: str,
    *,
    sub_type: str = "12",
    ccy: str = "USDT",
    from_: str | None = None,
    to: str | None = None,
    bill_type: str = "1",
    ts: int | None = None,
) -> dict[str, str]:
    """A type-1 transfer bill. ``instType`` is blank, as the venue returns it for a transfer."""
    row = okx_bill(
        bill_id, cal.noon_ms(back) if ts is None else ts, ccy, "5000", bal_chg,
        bill_type=bill_type, inst_type="", sub_type=sub_type,
    )
    row["ccy"] = ccy
    row["from"] = ("18" if sub_type == "12" else "6") if from_ is None else from_
    row["to"] = ("6" if sub_type == "12" else "18") if to is None else to
    return row


def tracer_bills(cal: Calendar) -> list[dict[str, str]]:
    """Realized +100 (today-40), +1000 (-20), +50 (-5), +20 (-2) and one 95000 transfer out (-10)."""
    return [
        pnl_bill(1, cal, 40, "100"),
        pnl_bill(2, cal, 20, "1000"),
        pnl_bill(3, cal, 5, "50"),
        pnl_bill(4, cal, 2, "20"),
        transfer_bill(5, cal, 10, "-95000"),
    ]


def history_row(cal: Calendar, back: int, kind: str, amount: float, *, ccy: str = "USDT") -> dict[str, Any]:
    """A deposit-history or withdrawal-history row in the shape ``fetch_ccxt_transfers`` returns."""
    return {
        "id": f"{kind}-{back}",
        "type": kind,
        "currency": ccy,
        "amount": amount,
        "timestamp": cal.day(back) + "T12:00:00+00:00",
        "internal": None,
        "info": {},
    }


class TransferFakeOkx:
    """The slice of ``ccxt.okx`` the derive touches. The live endpoint reaches back seven days only."""

    id = "okx"
    rateLimit = 0

    def __init__(
        self,
        bills: Sequence[dict[str, str]],
        cal: Calendar,
        *,
        equity: float = ANCHOR_USD,
        archive_floor_ms: int | None = None,
    ) -> None:
        self.private_get_account_bills = OkxBillsArchive(bills, reach_floor_ms=live_floor_ms(cal))
        # ``archive_floor_ms`` models the venue's "last 3 months" reach for ``bills-archive`` (263
        # WR-01): a bill older than it is never served. ``None`` keeps the old fake that serves
        # whatever it holds, which is the wrong model for any arm about the days near the reach.
        self.private_get_account_bills_archive = OkxBillsArchive(
            bills, reach_floor_ms=archive_floor_ms
        )
        self.private_get_account_balance = AsyncMock(
            return_value={
                "code": "0",
                "data": [
                    {
                        "totalEq": repr(equity),
                        "upl": "0",
                        "details": [{"ccy": "USDT", "eq": repr(equity), "eqUsd": repr(equity)}],
                    }
                ],
            }
        )
        self.privateGetAccountPositions = AsyncMock(return_value={"data": []})

    def requests(self) -> list[dict[str, str]]:
        """Every bills request the walk made, both endpoints, in call order per endpoint."""
        return list(self.private_get_account_bills.calls) + list(
            self.private_get_account_bills_archive.calls
        )


@dataclass
class TransferDerive:
    """What one harness run wrote or asked for."""

    capture: SwitchedDeriveCapture
    exchange: TransferFakeOkx
    cal: Calendar
    result: DispatchResult | None = None
    # What the derive handed the real combine and what came back.
    external_flows: list[Any] = field(default_factory=list)
    combine_returns: pd.Series | None = None
    fetch_kwargs: list[dict[str, Any]] = field(default_factory=list)
    transfer_reads: list[tuple[str, int, int]] = field(default_factory=list)
    unified_reads: list[tuple[int, int]] = field(default_factory=list)
    marks_reads: int = 0

    @property
    def returns_by_day(self) -> dict[str, float]:
        """The daily returns the derive handed the combine (the series the csv write stores)."""
        assert self.combine_returns is not None, "the derive never reached the combine"
        return {pd.Timestamp(i).date().isoformat(): float(v) for i, v in self.combine_returns.items()}

    @property
    def csv_rows(self) -> list[dict[str, Any]]:
        return self.capture.csv_rows

    @property
    def key_inputs_payloads(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for name, payload, _conflict in self.capture.upserts:
            if name != "allocator_equity_derived":
                continue
            for row in payload if isinstance(payload, list) else [payload]:
                if str(row.get("kind", "")).startswith("key_inputs:"):
                    out.append(row["payload"])
        return out

    @property
    def read_incomplete_markers(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for name, payload, _conflict in self.capture.upserts:
            if name != "allocator_equity_derived":
                continue
            for row in payload if isinstance(payload, list) else [payload]:
                if str(row.get("kind", "")).startswith("read_incomplete:"):
                    out.append(row)
        return out

    def typed_requests(self) -> list[dict[str, str]]:
        return [p for p in self.exchange.requests() if "type" in p]


def day_of(cal: Calendar, back: int) -> str:
    return cal.day(back)


async def run_transfer_derive(
    *,
    bills: Sequence[dict[str, str]] | None = None,
    venue: str = "okx",
    key_mode: bool = True,
    deposits: Sequence[Mapping[str, Any]] = (),
    withdrawals: Sequence[Mapping[str, Any]] = (),
    equity: float = ANCHOR_USD,
    marks: Sequence[StoredMark] = (),
    cal: Calendar | None = None,
    patch_fetch_all_trades: Callable[..., Any] | None = None,
    funding: Sequence[Mapping[str, Any]] = (),
    archive_floor_ms: int | None = None,
) -> TransferDerive:
    """Run one derive end to end over the REAL bills walk and return what it wrote.

    ``fetch_all_trades`` is NOT replaced for OKX: the real ``fetch_daily_pnl`` walks
    ``ctx.exchange``. ``venue`` other than ``okx`` swaps in a realized read that returns nothing, so
    the Bybit and Binance guard arms see what the derive passes without a venue to talk to."""
    cal = cal or Calendar.now()
    capture = SwitchedDeriveCapture()
    exchange = TransferFakeOkx(
        bills if bills is not None else tracer_bills(cal),
        cal,
        equity=equity,
        archive_floor_ms=archive_floor_ms,
    )
    capture.exchange = exchange  # type: ignore[assignment]
    run = TransferDerive(capture=capture, exchange=exchange, cal=cal)
    ctx = _build_ctx(key_mode=key_mode, holdings=[], capture=capture)
    ctx.key_row["exchange"] = venue

    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_unit_switch_read()
    ex.get_and_clear_last_okx_ccy_share()

    real_combine = _bd.combine_realized_and_funding

    def _spy(*args: object, **kwargs: object) -> tuple[pd.Series, dict[str, Any]]:
        returns, meta = real_combine(*args, **kwargs)  # type: ignore[arg-type]
        run.external_flows = list(kwargs.get("external_flows") or [])  # type: ignore[call-overload]
        run.combine_returns = returns
        return returns, meta

    async def _real_read(*args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        return await ex.fetch_all_trades(*args, **kwargs)

    async def _empty_read(*args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        return []

    async def _transfers(_ex: object, kind: str, since: int, now: int) -> list[dict[str, Any]]:
        run.transfer_reads.append((kind, since, now))
        rows = deposits if kind == "deposits" else withdrawals
        return [dict(r) for r in rows]

    async def _unified(_ex: object, since: int, now: int) -> tuple[list[Any], list[Any]]:
        run.unified_reads.append((since, now))
        return [], []

    async def _no_closes() -> pd.Series | None:
        return None

    def _read_key_marks(*_a: Any) -> list[StoredMark]:
        run.marks_reads += 1
        return list(marks)

    def _recording(read: Callable[..., Any]) -> Callable[..., Any]:
        """Record the keywords of every realized read the derive makes, whichever read answers it."""

        async def _wrapped(*args: Any, **kwargs: Any) -> Any:
            run.fetch_kwargs.append(dict(kwargs))
            return await read(*args, **kwargs)

        return _wrapped

    def _write_nav_mark(_sb: object, read: Any, *, api_key_id: str, allocator_id: str) -> StoredMark:
        return StoredMark(
            mark_day=read.mark_day.isoformat(),
            marked_at=read.marked_at.isoformat(),
            venue=venue,
            nav_usd=read.nav_usd,
            open_pnl_usd=read.open_pnl_usd,
            nav_native=None,
            native_unit=None,
        )

    preflight = (
        "services.job_worker._allocator_key_preflight"
        if key_mode
        else "services.job_worker._exchange_preflight"
    )
    realized = _recording(patch_fetch_all_trades or (_real_read if venue == "okx" else _empty_read))
    patches = [
        patch(preflight, new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(side_effect=realized)),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.funding_fetch.fetch_funding_okx",
            new=AsyncMock(return_value=[dict(r) for r in funding]),
        ),
        patch("services.funding_fetch.fetch_funding_binance", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=[])),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(side_effect=_transfers)),
        patch("services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(side_effect=_unified)),
        patch(
            "services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})
        ),
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            new=AsyncMock(return_value=(equity, False, 0.0, False)),
        ),
        patch("services.benchmark.read_btc_closes", new=AsyncMock(side_effect=_no_closes)),
        patch("services.broker_dailies.combine_realized_and_funding", new=_spy),
        patch("services.job_worker.read_key_marks", new=MagicMock(side_effect=_read_key_marks)),
        patch("services.job_worker.read_stored_mark", new=MagicMock(return_value=None)),
        patch("services.job_worker.write_nav_mark", new=MagicMock(side_effect=_write_nav_mark)),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker.db_read_with_retry", new=AsyncMock(side_effect=lambda fn: fn())),
    ]
    job: dict[str, Any] = {"id": "j-tf", "kind": "derive_broker_dailies"}
    job["api_key_id" if key_mode else "strategy_id"] = "key-sw" if key_mode else "strat-sw"
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        run.result = await run_derive_broker_dailies_job(job)
    return run


def stored_mark(cal: Calendar, back: int, nav: float) -> StoredMark:
    """A stored USD NAV mark for ``back`` days ago (``marked_at`` is 00:10Z of the next day)."""
    day = cal.today - timedelta(days=back)
    at = datetime(day.year, day.month, day.day, 0, 10, tzinfo=timezone.utc) + timedelta(days=1)
    return StoredMark(
        mark_day=day.isoformat(),
        marked_at=at.isoformat(),
        venue="okx",
        nav_usd=nav,
        open_pnl_usd=0.0,
        nav_native=nav,
        native_unit="USD",
    )


def roll_return(
    anchor: float, pnl_by_back: Mapping[int, float], flow_by_back: Mapping[int, float], back: int
) -> float:
    """The oracle: ``pnl[t] / nav[t-1]`` with ``nav[t-1] = nav[t] - pnl[t] - flows[t]`` rolled from the
    live anchor (the end of today) back to the end of the day before ``back``. A day with no pnl
    and no flow keeps its base."""
    nav = anchor
    for d in range(0, back):
        nav = nav - pnl_by_back.get(d, 0.0) - flow_by_back.get(d, 0.0)
    return pnl_by_back[back] / (nav - pnl_by_back[back] - flow_by_back.get(back, 0.0))


TRACER_PNL = {40: 100.0, 20: 1000.0, 5: 50.0, 2: 20.0}


class TestKeyModeBooksTransferBills:
    @pytest.mark.asyncio
    async def test_a_transfer_out_in_the_reach_is_a_flow_and_the_earlier_days_keep_their_base(
        self,
    ) -> None:
        """D-02 tracer. A 95000 USDT transfer out on today-10 and a live anchor of 100000: the day
        today-20 (before the transfer) was traded on a base of 193930 (100000 - 50 - 20 + 95000 -
        1000), so its return is 1000/193930. Without the flow the derive divides by the post-transfer
        base and writes 1000/98930, about 1.96x too large, and from the day that ages out of the
        reach on it can never be re-derived (Phase 262)."""
        run = await run_transfer_derive()
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        cal = run.cal
        expected = roll_return(ANCHOR_USD, TRACER_PNL, {10: -95_000.0}, 20)
        assert expected == pytest.approx(1000.0 / 193_930.0, abs=1e-12)
        got = run.returns_by_day[day_of(cal, 20)]
        assert got == pytest.approx(expected, abs=1e-9), (
            f"today-20 return {got!r}; the no-flow value would be {1000.0 / 98_930.0!r}"
        )
        assert len(run.external_flows) == 1, run.external_flows
        (flow,) = run.external_flows
        assert flow.utc_day_iso == day_of(cal, 10)
        assert flow.usd_signed == pytest.approx(-95_000.0)
        (key_inputs,) = run.key_inputs_payloads
        assert {"utc_day_iso": day_of(cal, 10), "usd_signed": -95_000.0} in key_inputs["flows"]
        typed = run.typed_requests()
        assert typed, "no bills request carried a type filter"
        assert all(p["type"] == "1" and "instType" not in p for p in typed)


# --- the driven arms -------------------------------------------------------------------------------


def _no_flow_bills(cal: Calendar) -> list[dict[str, str]]:
    return [b for b in tracer_bills(cal) if b["type"] != "1"]


def _flow_days(run: TransferDerive) -> list[tuple[str, float]]:
    return [(f.utc_day_iso, f.usd_signed) for f in run.external_flows]


class TestTransfersReplaceDepositAndWithdrawalHistory:
    """T-264-11: one movement is booked once. The trading account only gains or loses capital by a
    transfer bill; an on-chain withdrawal leaves the funding account, so a transfer out followed by
    a withdrawal is ONE outflow against ``totalEq``, and a deposit that reached the funding account
    is no flow until it is moved over."""

    @pytest.mark.asyncio
    async def test_d1_a_transfer_out_then_the_withdrawal_is_one_outflow(self) -> None:
        cal = Calendar.now()
        run = await run_transfer_derive(
            cal=cal, withdrawals=[history_row(cal, 8, "withdrawal", 94_990.0)]
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert _flow_days(run) == [(day_of(cal, 10), -95_000.0)], (
            "the on-chain withdrawal of what the transfer already moved must not be a second outflow"
        )

    @pytest.mark.asyncio
    async def test_d2_a_deposit_history_row_with_no_transfer_bill_books_nothing(self) -> None:
        cal = Calendar.now()
        run = await run_transfer_derive(
            cal=cal,
            bills=_no_flow_bills(cal),
            deposits=[history_row(cal, 15, "deposit", 50_000.0)],
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert run.external_flows == []
        expected = roll_return(ANCHOR_USD, TRACER_PNL, {}, 20)
        assert expected == pytest.approx(1000.0 / 98_930.0, abs=1e-12)
        assert run.returns_by_day[day_of(cal, 20)] == pytest.approx(expected, abs=1e-9)

    @pytest.mark.asyncio
    async def test_d3_a_deposit_history_row_beside_a_transfer_in_books_the_transfer_once(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 15, "50000", sub_type="11")]
        run = await run_transfer_derive(
            cal=cal, bills=bills, deposits=[history_row(cal, 16, "deposit", 50_000.0)]
        )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert _flow_days(run) == [(day_of(cal, 15), 50_000.0)]


class TestRefusalsByName:
    @staticmethod
    def _refusal_token(run: TransferDerive) -> str:
        (marker,) = run.read_incomplete_markers
        token = marker["payload"]["token"]
        assert isinstance(token, str)
        return token

    @pytest.mark.asyncio
    async def test_d4_a_non_stable_transfer_refuses_the_derive_by_its_own_token(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 12, "0.5", sub_type="11", ccy="BTC")]
        run = await run_transfer_derive(cal=cal, bills=bills)
        assert run.result is not None
        assert run.result.outcome == DispatchOutcome.FAILED, run.result
        assert run.result.error_kind == "permanent"
        assert self._refusal_token(run) == "okx_transfer_non_usd"
        assert run.csv_rows == [], "a refused derive writes no return"
        assert run.key_inputs_payloads == [], "a refused derive writes no key_inputs"

    @pytest.mark.asyncio
    async def test_d4b_an_unknown_transfer_subtype_refuses_by_name(self) -> None:
        cal = Calendar.now()
        bills = _no_flow_bills(cal) + [transfer_bill(6, cal, 12, "7", sub_type="13")]
        run = await run_transfer_derive(cal=cal, bills=bills)
        assert run.result is not None
        assert run.result.outcome == DispatchOutcome.FAILED, run.result
        assert run.result.error_kind == "permanent"
        assert self._refusal_token(run) == "okx_transfer_bill_unreadable"
        # Review 264 M2: the marker names the closed reason, not the exception class (which is the
        # same string for every refusal).
        (marker,) = run.read_incomplete_markers
        assert marker["payload"]["error_class"] == "unknown_subtype"
        assert run.csv_rows == [] and run.key_inputs_payloads == []


    @pytest.mark.asyncio
    async def test_d4c_an_unset_transfer_channel_refuses_instead_of_reading_as_no_transfers(self) -> None:
        """Review 264 M4: on OKX the channel is ``None`` only when the walk that fills it did not
        run to its end (a swapped read, a path that skipped the opt-in). That is not "no transfer
        bills": booking nothing would rebuild the days on a base wrong by every transfer. The refusal
        is transient (the retry reads the walk again) and is named."""

        async def _walk_that_never_fills_the_channel(*_a: Any, **_k: Any) -> list[dict[str, object]]:
            return []

        run = await run_transfer_derive(patch_fetch_all_trades=_walk_that_never_fills_the_channel)
        assert run.result is not None
        assert run.result.outcome == DispatchOutcome.FAILED, run.result
        assert run.result.error_kind == "transient"
        assert self._refusal_token(run) == "okx_transfer_bill_unreadable"
        (marker,) = run.read_incomplete_markers
        assert marker["payload"]["error_class"] == "channel_unset"
        assert run.csv_rows == [] and run.key_inputs_payloads == []


class TestStrategyModeSharesTheSeam:
    @pytest.mark.asyncio
    async def test_d7_strategy_mode_books_the_same_transfer(self) -> None:
        """The flow seam is one call site for both modes (CONTEXT "Planning decisions", replace
        rule: "key and strategy mode")."""
        run = await run_transfer_derive(key_mode=False)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        cal = run.cal
        assert _flow_days(run) == [(day_of(cal, 10), -95_000.0)]
        expected = roll_return(ANCHOR_USD, TRACER_PNL, {10: -95_000.0}, 20)
        assert run.returns_by_day[day_of(cal, 20)] == pytest.approx(expected, abs=1e-9)


def _realized_records(cal: Calendar) -> list[dict[str, object]]:
    out: list[dict[str, object]] = []
    for back, pnl in ((6, 0.0), (5, 100.0), (4, 50.0)):
        out.append(
            {
                "exchange": "", "symbol": "BTCUSDT", "side": "buy" if pnl >= 0 else "sell",
                "price": abs(pnl), "quantity": 1, "fee": 0, "fee_currency": "USDT",
                "timestamp": f"{cal.day(back)}T00:00:00+00:00", "order_type": "daily_pnl",
            }
        )
    return out


class TestOtherVenuesAreUntouched:
    """D9a, a guard that is GREEN before the fix and must stay so: only OKX asks for transfer bills."""

    @pytest.mark.asyncio
    async def test_d9a_binance_passes_no_okx_keyword_and_reads_its_own_history(self) -> None:
        cal = Calendar.now()

        async def _realized(*_a: Any, **_k: Any) -> list[dict[str, object]]:
            return _realized_records(cal)

        run = await run_transfer_derive(
            venue="binance", cal=cal, patch_fetch_all_trades=_realized, equity=5_150.0
        )
        assert len(run.fetch_kwargs) == 1, "the derive made exactly one realized read"
        assert "okx_transfers" not in run.fetch_kwargs[0]
        assert [k for k, _s, _n in run.transfer_reads] == ["deposits", "withdrawals"]
        assert run.unified_reads == []

    @pytest.mark.asyncio
    async def test_d9a_bybit_passes_no_okx_keyword_and_reads_the_unified_edge(self) -> None:
        cal = Calendar.now()

        async def _realized(*_a: Any, **_k: Any) -> list[dict[str, object]]:
            return _realized_records(cal)

        run = await run_transfer_derive(
            venue="bybit", cal=cal, patch_fetch_all_trades=_realized, equity=5_150.0
        )
        assert len(run.fetch_kwargs) == 1, "the derive made exactly one realized read"
        assert "okx_transfers" not in run.fetch_kwargs[0]
        assert len(run.unified_reads) == 1
        assert run.transfer_reads == []


class TestStoredMarksAndTransfers:
    @pytest.mark.asyncio
    async def test_d10_stored_marks_on_both_sides_of_the_transfer_day_see_one_flow(self) -> None:
        """Marks on today-12 and today-8 (both sides of the transfer day) are the account's NAV at
        the end of those days under the roll: 194930 before the transfer, 99930 after. The booked
        flow sits between them exactly once, and nothing refuses the derive over its placement."""
        cal = Calendar.now()
        marks = [stored_mark(cal, 12, 194_930.0), stored_mark(cal, 8, 99_930.0)]
        run = await run_transfer_derive(cal=cal, marks=marks)
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert run.marks_reads >= 1, "the derive read the stored marks, so the arm is not vacuous"
        assert run.read_incomplete_markers == []
        (key_inputs,) = run.key_inputs_payloads
        assert key_inputs["flows"] == [{"utc_day_iso": day_of(cal, 10), "usd_signed": -95_000.0}]


# --- DQ-02 band, option A (plan 264-05) --------------------------------------------------------------


class TestOkxFlowCoverageStartsAtTheBillsReach:
    """CONTEXT "Planning decisions", DQ-02 band option A, verbatim: "For OKX the derive's flow
    coverage starts at the bills reach (the transfer bills are read over the same walk), so the
    90-day flow-floor terminus does not NaN-and-delete the days between the 93-day reach and the
    floor. Local to the derive; ``nav_twr`` and the archive job unchanged. Data-loss avoidance takes
    precedence."

    Before this plan the OKX terminus was the 90-day retention floor of the deposit-history reads,
    which the transfer bills replaced. A booked transfer within seven days of that floor was boundary
    evidence, the terminus NaN'd every day older than the floor, and the derive's reconcile deleted
    their stored rows, days the next walk cannot rebuild (264-03 threat T-264-15)."""

    @pytest.mark.asyncio
    async def test_d5_a_transfer_near_the_ninety_day_floor_keeps_the_days_between_the_reach_and_the_floor(
        self,
    ) -> None:
        """The venue's floor is pinned at today-91 (a legal reading: now minus three calendar months
        plus a day is 88 to 92 days back) and the fake archive serves nothing older, so the days the
        derive may rebuild run from today-91. Realized USDT bills on every served day and a subType
        12 transfer of -5000 at noon on today-91 (a stable, so no price rule applies) put boundary
        evidence one day older than the 90-day retention floor: before option A the terminus NaN'd
        today-91 and the reconcile deleted its stored row. (Review 264 WR-02: this arm used to serve
        today-92 and today-91 from an archive that reaches back to the floor only, which the venue
        does not do.)"""
        cal = Calendar.now()
        bills = [pnl_bill(100 + back, cal, back, "10") for back in range(91, 1, -1)]
        bills.append(transfer_bill(900, cal, 91, "-5000"))
        with patch("services.job_worker._okx_archive_floor_day", new=lambda _now: day_of(cal, 91)):
            run = await run_transfer_derive(
                cal=cal, bills=bills, key_mode=False, archive_floor_ms=day_start_ms(cal, 91)
            )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        written = {str(r["date"]): r["daily_return"] for r in run.csv_rows}
        day = day_of(cal, 91)
        assert day in written, f"{day} (today-91) was not written: {sorted(written)[:3]}"
        assert pd.notna(written[day]) and abs(float(written[day])) < float("inf")
        assert day not in _deleted_days(run), sorted(_deleted_days(run))
        stamped_flags = [
            (stamp.get("data_quality_flags") or {})
            for stamp in run.capture.rows_for("strategy_analytics")
            if isinstance(stamp, dict)
        ]
        assert stamped_flags, "the strategy prestamp was never written"
        assert not any("flow_coverage_incomplete" in flags for flags in stamped_flags), stamped_flags


def day_start_ms(cal: Calendar, back: int) -> int:
    """00:00 UTC of the day ``back`` days ago."""
    midnight = datetime.combine(cal.today - timedelta(days=back), datetime.min.time(), tzinfo=timezone.utc)
    return int(midnight.timestamp() * 1000)


def funding_row(cal: Calendar, back: int, amount: float) -> dict[str, Any]:
    return {
        "amount": amount,
        "timestamp": datetime.fromisoformat(f"{cal.day(back)}T08:00:00+00:00"),
    }


def _deleted_days(run: TransferDerive) -> set[str]:
    out: set[str] = set()
    for record in run.capture.deletes:
        if record["table"] == "csv_daily_returns":
            out.update(str(d) for d in record["filters"].get("in:date", ()))
    return out


class TestDaysTheArchiveDoesNotServeAreNeitherWrittenNorDeleted:
    """Review 264 WR-02. The bills walk starts at today-93, but ``bills-archive`` serves the last
    three calendar months (263 WR-01, ``_okx_archive_floor_day``), so the days between are unserved:
    a transfer dated there is never returned, while those days are still funding days. Written from
    funding alone they carry a base wrong by the transfer, and after the night they age past the
    reach they freeze (Phase 262). So for OKX no day older than the archive floor is written, and
    none is named by the reconcile delete: the stored row from the last fully served night stands.

    The floor is pinned at today-90 here (the 2026-12 reading), so the band is today-93..today-91.
    The venue holds a transfer on today-91 and serves neither it nor any other bill there."""

    BACK_FLOOR = 90
    BAND = (93, 92, 91)

    def _world(self, cal: Calendar, *, big_transfer_in: bool = False) -> dict[str, Any]:
        bills = [pnl_bill(100 + back, cal, back, "10") for back in range(self.BACK_FLOOR, 1, -1)]
        bills.append(transfer_bill(900, cal, 91, "-5000"))  # held by the venue, NOT served
        if big_transfer_in:
            bills.append(transfer_bill(901, cal, 80, "1000000", sub_type="11"))
        funding = [funding_row(cal, back, -1.0) for back in range(93, 1, -1)]
        return {
            "cal": cal,
            "bills": bills,
            "funding": funding,
            "archive_floor_ms": day_start_ms(cal, self.BACK_FLOOR),
        }

    @pytest.mark.asyncio
    @pytest.mark.parametrize("key_mode", [True, False])
    async def test_a_funding_only_day_older_than_the_archive_floor_is_not_written(
        self, key_mode: bool
    ) -> None:
        cal = Calendar.now()
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: day_of(cal, self.BACK_FLOOR)
        ):
            run = await run_transfer_derive(key_mode=key_mode, **self._world(cal))
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        written = {str(r["date"]) for r in run.csv_rows}
        # Non-vacuity: the derive wrote the served days, and the series did reach into the band
        # (the walk's reach is today-93 and funding is read for every day).
        assert day_of(cal, self.BACK_FLOOR) in written and day_of(cal, 2) in written
        assert day_of(cal, 93) in {
            pd.Timestamp(i).date().isoformat() for i in run.combine_returns.index  # type: ignore[union-attr]
        }, "the combine did not carry the band, so the arm would pass vacuously"
        band_written = [day_of(cal, back) for back in self.BAND if day_of(cal, back) in written]
        assert band_written == [], f"days the archive does not serve were written: {band_written}"

    @pytest.mark.asyncio
    async def test_a_day_the_stored_marks_own_is_still_written_from_the_marks_not_from_funding(
        self,
    ) -> None:
        """The carve-out, measured (decision for the orchestrator; see 264-REVIEW-FIX.md). Stored
        marks run daily from today-100, so the marks own every day from the first one and 262's span
        rule deletes a stale row anywhere in that stretch whatever its age
        (``test_okx_reach_guard`` ``test_a_stale_gap_row_after_an_old_first_mark_is_deleted``). The
        write bound therefore does not reach back past the first covered day. The band days are then
        written, and the value is the MARK step, not the funding-only value: each mark is an
        observed NAV, so no base is rolled back through the unserved transfer. Expected here is
        (nav[t] - nav[t-1]) / nav[t-1] from the marks alone, which the funding rows (-1.0 a day)
        cannot produce."""
        cal = Calendar.now()
        marks = [stored_mark(cal, back, 100_000.0 + 10.0 * (100 - back)) for back in range(100, 0, -1)]
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: day_of(cal, self.BACK_FLOOR)
        ):
            run = await run_transfer_derive(key_mode=True, marks=marks, **self._world(cal))
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        assert run.marks_reads >= 1, "the derive read the stored marks, so the arm is not vacuous"
        written = {str(r["date"]): float(r["daily_return"]) for r in run.csv_rows}
        for back in (92, 91):
            day = day_of(cal, back)
            assert day in written, f"{day} (a mark-owned band day) was not written"
            prev_nav = 100_000.0 + 10.0 * (100 - (back + 1))
            assert written[day] == pytest.approx(10.0 / prev_nav, rel=1e-9), (day, written[day])

    @pytest.mark.asyncio
    async def test_a_nan_day_older_than_the_archive_floor_is_not_deleted(self) -> None:
        """A transfer IN of 1,000,000 on today-80 (served) makes every earlier NAV negative, so the
        derive refuses those days (NaN, nothing written) and its reconcile deletes them as absent
        from the payload. The served days among them are deleted as before; the band days are not,
        because their stored rows are the last fully served night's and nothing can rebuild them."""
        cal = Calendar.now()
        with patch(
            "services.job_worker._okx_archive_floor_day", new=lambda _now: day_of(cal, self.BACK_FLOOR)
        ):
            run = await run_transfer_derive(
                key_mode=False, **self._world(cal, big_transfer_in=True)
            )
        assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
        deleted = _deleted_days(run)
        # Non-vacuity: the served days before the transfer WERE refused and deleted.
        assert day_of(cal, self.BACK_FLOOR) in deleted, sorted(deleted)[:5]
        band_deleted = [day_of(cal, back) for back in self.BAND if day_of(cal, back) in deleted]
        assert band_deleted == [], f"days the archive does not serve were deleted: {band_deleted}"
