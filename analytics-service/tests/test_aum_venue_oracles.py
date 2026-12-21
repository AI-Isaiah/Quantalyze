"""Phase 289 BOOKAUM plan 03 - the per-venue AUM rule (P-3) and the two BAUM-02 oracles.

P-3: a key's AUM is its capital, the venue's own equity field used as it is, counted once, never a
derivative's size. This file states that rule per venue and proves it through the REAL venue read:
``services.exchange.fetch_account_equity_and_upnl_usd`` is never patched here (``derive_key_ccxt``
patches it and hands the derive a ready-made equity, so an oracle built on it never sees a size).
The fake exchange answers the calls the real code makes, the real key-mode derive persists
``key_inputs``, and the real compose job writes ``key_terminals``; every expected number is a hand
literal typed beside the fixture it comes from.

The per-venue rule (fetched 2026-12-20, see the 289-03 SUMMARY for the quoted rows):

* OKX reads ``totalEq`` (``fetch_okx_total_equity_and_upl_usd``). It is "Total account assets
  denominated in USD" (OKX v5 Get balance, https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance).
  The page does NOT say in words that ``totalEq`` already contains the open profit ``upl`` ("Unrealized
  PnL across all open cross-margin positions at the account level, in USD"); the repo relies on it
  (RESEARCH A6), so the oracles assert the field is used as it is and ``upl`` only derives the
  realized terminal ``totalEq - upl``. Size fields planted: account level ``notionalUsd`` and
  ``notionalUsdForSwap`` ("Gross notional value of all open derivative positions converted to
  USD"), and the swap position's own ``notionalUsd`` on the positions call. None is read by the anchor.
* Bybit reads ``totalEquity`` (``_read_bybit_uta_mark``): "Account total equity (USD): ∑Asset
  Equity By USD value of each asset", beside ``totalWalletBalance`` ("∑Asset Wallet Balance By USD value of each asset")
  and ``totalPerpUPL``; Bybit's own definition makes equity the wallet plus open profit, so it
  already contains it, and the stored open profit is ``totalEquity - totalWalletBalance``. Size field
  planted: the position's ``positionValue`` on a positions answer the mark path never calls.
  Scope: these oracles run the stored-mark arm (the mark the derive writes from that read). The
  live arm with no stored mark reads wallet balances (``fetch_bybit_anchor_with_btc`` since Phase
  301: the stable coins plus BTC at the stored daily close) and is not pinned here.
* MT5 reads ``account_info()["equity"]`` (``ACCOUNT_EQUITY``, "Account equity in the deposit
  currency"); ``ACCOUNT_BALANCE`` is the balance, ``ACCOUNT_PROFIT`` "Current profit of an account"
  and the Python ``account_info`` sample shows ``equity = balance + profit`` (credit 0.0). Equity
  already contains the floating profit; the realized terminal is ``equity - profit``. Credit is
  stored by 289-04 and used nowhere (F-9). Size fields planted: ``margin`` 9000 at ``leverage`` 500
  and an open position worth 1,000,000 on ``positions_get``, which the derive never calls.
* P-13: Deribit and Binance are not oracled here. A Deribit or Binance key already in a book keeps
  its current anchor path and is counted under P-3 as today; nothing in this file makes it worse.

The arms (each parametrized over OKX, Bybit and MT5 unless noted):

* ``test_oracle_leveraged_perp_aum_equals_equity`` - oracle A: a position a hundred times the
  equity, and a 1,000,000 derivative holding for the key, leave the anchor, the terminal and the
  curve's last point at 10000.0.
* ``test_oracle_no_double_count`` - oracle B: open profit inside the equity field and again as a
  separate field is counted once: 10000.0, never 10500.0; the realized terminal is 9500.0.
* ``test_an_account_with_no_open_position_counts_its_balance`` - equity equal to balance composes
  that one figure.
* ``test_holdings_never_reach_the_composed_book`` - the payload is the same with and without
  ``allocator_holdings`` rows (EXPO-02).
* ``test_key_order_does_not_change_the_terminals`` (one test, three keys) - keys in either order
  write identical ``key_terminals``.

Why each can fail: the neuters recorded in the 289-03 SUMMARY (N3-A the size field read as
equity, N3-B open profit added to the anchor, N3-C a holdings sum fed into the anchor, N3-D a
Bybit position value read as the NAV, N3-E MT5 margin x leverage read as equity) each turn named
arms of this file RED on a byte copy of the production code.
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable
from contextlib import ExitStack
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.external_flows import ExternalFlow
from services.job_worker import (
    DispatchOutcome,
    run_derive_allocator_equity_job,
    run_derive_broker_dailies_job,
)
from tests.fixtures.bybit_uta_rows import uta_coin
from tests.test_allocator_equity_dropped_day_pnl import _key_inputs_payload
from tests.test_derive_allocator_equity_job import (
    DERIVED_TABLE,
    _extract_payload,
    _FakeSupabase,
    _is_equity_curve_upsert,
)
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_compose_roundtrip import (
    KEY,
    USER,
    _VERDICT,
    KeyDb,
    levels,
    okx_flows,
    route_key_csv,
)
from tests.test_mt5_derive_branch import _NT, _epoch, _FakeMt5Transport
from tests.test_mt5_derive_branch import _build_ctx as _mt5_build_ctx
from tests.test_nav_marks_bybit_uta import UtaVenue, _item
from tests.test_nav_marks_derive_apply import REALIZED_THROUGH_0305, at_0010, series
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    _real_marks_writer,
    route_marks,
)

#: The size planted far above the account's equity, and the figures it must never become.
KEY_MT5 = "key-mt5"
PLANTED_SIZE = 1_000_000.0
EQUITY = 10_000.0


def okx_balance_answer(
    *, total_eq: str = "10000", upl: str = "500", cash_bal: str = "9500",
    notional: str = "1000000",
) -> dict[str, Any]:
    """An OKX ``GET /api/v5/account/balance`` answer in the shape the recorded cassette
    (``tests/cassettes/okx/happy.yaml``) carries: string values, an account level ``totalEq``,
    ``upl``, ``adjEq``, ``imr``, ``mgnRatio``, ``notionalUsd`` and ``notionalUsdForSwap``, and a
    ``details`` list with ``eq``, ``eqUsd``, ``cashBal`` and ``upl`` per currency. Only the SHAPE
    is the cassette's; every value is this file's own."""
    return {
        "code": "0",
        "msg": "",
        "data": [{
            "totalEq": total_eq,
            "upl": upl,
            "adjEq": total_eq,
            "imr": "2000",
            "mgnRatio": "5",
            "notionalUsd": notional,
            "notionalUsdForSwap": notional,
            "notionalUsdForFutures": "0",
            "notionalUsdForOption": "0",
            "details": [{
                "ccy": "USDT", "eq": total_eq, "eqUsd": total_eq, "cashBal": cash_bal, "upl": upl,
            }],
        }],
    }


def okx_positions_answer(notional: str = "1000000") -> Any:
    """``privateGetAccountPositions``: the derive's OKX option check asks ``instType=OPTION`` and
    must see no option; any other ``instType`` carries one swap position whose notional is the
    planted size, so a reader that reached for a position would find it."""

    async def _answer(params: dict[str, Any] | None = None) -> dict[str, Any]:
        if (params or {}).get("instType") == "OPTION":
            return {"code": "0", "msg": "", "data": []}
        return {"code": "0", "msg": "", "data": [{
            "instType": "SWAP", "instId": "BTC-USDT-SWAP", "pos": "1000", "lever": "100",
            "notionalUsd": notional, "upl": "500",
        }]}

    return AsyncMock(side_effect=_answer)


async def derive_key_ccxt_real_read(
    db: KeyDb, *, returns: pd.Series, now: datetime, venue: str,
    balance_answer: dict[str, Any] | None = None, exchange: Any = None,
    flows: list[ExternalFlow] | None = None, apply_nothing: bool = False, key: str = KEY,
) -> tuple[Any, dict[str, Any]]:
    """``tests.test_nav_marks_compose_roundtrip.derive_key_ccxt`` with exactly ONE patch removed:
    ``patch("services.exchange.fetch_account_equity_and_upnl_usd", ...)``, which hands the derive a
    ready-made ``(equity, balance_error, upl, upnl_unreadable)`` tuple. With that patch in place an
    oracle never sees a position size, because the size is stripped before the derive runs; here the
    real ``fetch_account_equity_and_upnl_usd`` runs against the fake exchange, so a planted size
    reaches the code under test and a read that picked it up would change the anchor.

    ``balance_answer`` fills OKX's ``private_get_account_balance``; ``exchange`` replaces the whole
    fake exchange (Bybit's ``UtaVenue``). Every other patch is ``derive_key_ccxt``'s own."""

    ctx, capture = _build_ctx(
        key_row={"id": key, "exchange": venue, "user_id": USER}, strategy_row=None
    )
    if exchange is not None:
        ctx.exchange = exchange
    else:
        ctx.exchange.private_get_account_balance = AsyncMock(return_value=balance_answer)
        ctx.exchange.privateGetAccountPositions = okx_positions_answer()
    route_key_csv(route_marks(ctx, db), db)
    meta = {"used_heuristic_capital": False, "series_completeness": _VERDICT}

    def _dated_flows(*_args: Any, instants: Any = None, **_kw: Any) -> Any:
        return list(flows or [])

    patches = [
        patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(return_value=[])),
        patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ()),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_binance", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=[])),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(return_value=[])),
        patch("services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(return_value=([], []))),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=_dated_flows),
        ),
        patch(
            "services.broker_dailies.combine_realized_and_funding",
            new=MagicMock(return_value=(returns, dict(meta))),
        ),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
        patch("services.nav_twr.flow_coverage_terminus_day", new=MagicMock(return_value=None)),
        *([patch("services.job_worker.read_key_marks", new=MagicMock(return_value=[]))]
          if apply_nothing else []),
    ]
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies", "api_key_id": key}
        )
    return result, capture


async def compose_book(
    entries: list[tuple[str, str, KeyDb, dict[str, Any]]], *,
    holdings: list[dict[str, Any]] | None = None, reverse: bool = False,
) -> dict[str, Any]:
    """The real allocator compose job over what each key's derive persisted (its csv rows and its
    ``key_inputs`` payload). ``entries`` is ``(key_id, venue, db, capture)`` per key. ``holdings``
    are ``allocator_holdings`` rows put in the fake database: the compose must never read them, and
    the oracle plants a derivative's notional there to prove it. ``reverse`` writes the ``api_keys``
    and ``key_inputs`` rows in the opposite order. Returns the ``equity_curve`` payload."""
    ordered = list(reversed(entries)) if reverse else list(entries)
    keys = [
        {
            "id": key, "user_id": USER, "is_active": True, "sync_status": "connected",
            "disconnected_at": None, "exchange": venue,
        }
        for key, venue, _db, _cap in ordered
    ]
    csv = [
        {"api_key_id": key, "allocator_id": USER, "date": d, "daily_return": r}
        for key, _venue, db, _cap in ordered
        for d, r in db.rows(key).items()
    ]
    derived = [
        {
            "allocator_id": USER, "kind": f"key_inputs:{key}",
            "payload": _key_inputs_payload(cap, key),
        }
        for key, _venue, _db, cap in ordered
    ]
    fake = _FakeSupabase({
        "api_keys": keys,
        "csv_daily_returns": csv,
        DERIVED_TABLE: derived,
        "allocator_holdings": list(holdings or []),
    })
    with patch("services.job_worker.get_supabase", return_value=fake):
        result = await run_derive_allocator_equity_job(
            {"id": "j-compose", "kind": "derive_allocator_equity", "allocator_id": USER}
        )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    upserts = [u for u in fake.upserts if u[0] == DERIVED_TABLE and _is_equity_curve_upsert(u[1])]
    assert len(upserts) == 1, fake.upserts
    return _extract_payload(upserts[0][1])


def terminal_for(payload: dict[str, Any], key: str) -> dict[str, Any]:
    rows = [t for t in payload["key_terminals"] if t["api_key_id"] == key]
    assert len(rows) == 1, payload["key_terminals"]
    return rows[0]


def _numbers(obj: Any) -> list[float]:
    """Every number found anywhere in ``obj`` (a dict, a list, a scalar)."""
    if isinstance(obj, bool):
        return []
    if isinstance(obj, (int, float)):
        return [float(obj)]
    if isinstance(obj, dict):
        return [n for v in obj.values() for n in _numbers(v)]
    if isinstance(obj, (list, tuple)):
        return [n for v in obj for n in _numbers(v)]
    return []


#: A planted derivative holding: ``value_usd`` on a derivative is NOTIONAL contract size, never
#: equity (T-115.1-16). One row for the key under test.
def planted_holdings(key: str = KEY) -> list[dict[str, Any]]:
    return [{
        "api_key_id": key, "allocator_id": USER, "asset_class": "derivative",
        "symbol": "BTC-USDT-SWAP", "value_usd": PLANTED_SIZE, "quantity": 1000.0,
    }]


# --------------------------------------------------------------------------------------
# Task 1 - the tracer: OKX oracle A
# --------------------------------------------------------------------------------------


#: The OKX key's realized returns run through the closed day the derive labels (03-10), so its live
#: read lands on the day its series ends and no day of the book is a stale or out-of-window one.
OKX_RETURNS = {
    **REALIZED_THROUGH_0305,
    "2026-03-06": 0.001, "2026-03-07": 0.001, "2026-03-08": 0.001, "2026-03-09": 0.001,
    "2026-03-10": 0.001,
}


@dataclass
class Book:
    """One derived key: what its derive persisted, and the fake venue that was read."""

    key: str
    venue: str
    db: KeyDb
    capture: dict[str, Any]
    venue_fake: Any = None


async def build_okx(
    monkeypatch: pytest.MonkeyPatch, *, equity: float, balance: float, size: float,
    key: str = KEY,
) -> Book:
    """An OKX key, the live read arm (no stored mark), through the real balance read. ``upl`` is
    ``equity - balance``; ``size`` is the account level ``notionalUsd`` / ``notionalUsdForSwap``
    and the swap position the option check's positions call can see."""
    db = KeyDb()
    result, capture = await derive_key_ccxt_real_read(
        db, returns=series(OKX_RETURNS), now=at_0010("2026-03-11"), venue="okx",
        balance_answer=okx_balance_answer(
            total_eq=_s(equity), upl=_s(equity - balance), cash_bal=_s(balance),
            notional=_s(size),
        ),
        apply_nothing=True, key=key,
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return Book(key, "okx", db, capture)


class BybitUta(UtaVenue):
    """``UtaVenue`` whose positions answer carries one linear position of ``size``: the mark path
    must not call it (D-17), and a call is counted, so a reader that used ``positionValue`` would
    both find the size and be seen calling."""

    def __init__(self, *, size: float, **kw: Any) -> None:
        super().__init__(**kw)
        self.size = size

    async def fetch_positions(self, *_a: Any, **_k: Any) -> list[Any]:
        self.fetch_positions_calls += 1
        return [{
            "symbol": "BTCUSDT", "side": "long", "contracts": 1000.0,
            "info": {"positionValue": _s(self.size), "unrealisedPnl": "500", "leverage": "100"},
        }] if self.size else []


async def build_bybit(
    monkeypatch: pytest.MonkeyPatch, *, equity: float, balance: float, size: float,
    key: str = KEY,
) -> Book:
    """A Bybit UTA key through the real marked-equity read (``_read_bybit_uta_mark``) and the real
    stable-wallet read: the wallet is ``balance`` of USDT, Bybit's ``totalWalletBalance`` agrees
    with it, ``totalEquity`` is ``equity`` and ``totalPerpUPL`` is ``equity - balance``.

    The USDT coin row is coherent in Bybit's own shape (Phase 301 UTAMARK, ``uta_coin``): its
    ``equity`` is ``balance`` plus the open profit ``equity - balance``, and its ``usdValue`` at a
    price of 1 is ``equity``. The mark read compares our wallet with Bybit's unweighted coin-level
    wallet (``walletBalance x usdValue / equity`` = ``balance``) and requires the rows' ``usdValue``
    sum to match ``totalEquity``, so a row without ``equity`` and ``usdValue`` is refused by name."""
    item = _item(
        totalWalletBalance=_s(balance), totalMarginBalance=_s(equity), totalEquity=_s(equity),
        totalPerpUPL=_s(equity - balance),
        coin=[uta_coin("USDT", _s(balance), upl=_s(equity - balance))],
    )
    venue = BybitUta(size=size, item=item, wallet={"USDT": balance}, tickers={})
    db = KeyDb()
    result, capture = await derive_key_ccxt_real_read(
        db, returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"), venue="bybit",
        exchange=venue, flows=okx_flows(), key=key,
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return Book(key, "bybit", db, capture, venue)


class Mt5WithPositions(_FakeMt5Transport):
    """The MT5 transport double plus ``positions_get``: one open position whose volume x contract
    size x price is ``size``. The key-mode derive reads ``account_info`` and the deal history only,
    so the call is recorded, never answered to anything, and a reader that took it would be seen."""

    def __init__(self, *, size: float, **kw: Any) -> None:
        super().__init__(**kw)
        self.size = size

    def positions_get(self, *_a: Any, **_k: Any) -> Any:
        self.calls.append("positions_get")
        return (_NT({
            "symbol": "EURUSD", "type": 0, "volume": 100.0, "price_open": 1.0,
            "price_current": 1.0, "profit": 500.0, "contract_value": self.size,
        }),) if self.size else ()


#: The MT5 derive's clock: the same days as the OKX and Bybit fixtures (their ``now`` is 03-11
#: 00:10:30Z), so a book of all three keys shares one window and is not degraded by stale days.
MT5_NOW = datetime(2026, 3, 11, 10, 0, tzinfo=timezone.utc)


def march_deals(balance: float) -> list[dict[str, Any]]:
    """A deal ledger whose own NAV roll ends on ``balance``, dated 2026-03-01 .. 03-10 with the
    canonical shape (``test_mt5_derive_branch._canonical_deals``): a closing trade of 500 with a
    100 commission on 03-01, a 5000 deposit and a 300 close on 03-04, a -200 close on 03-10 (the
    closed day the derive labels, so the key's series ends on the day of its live read).
    Net P&L 400 + 300 - 200 = 500 and flows 5000, so the opening NAV is ``balance - 5500``."""
    assert balance - 5_500.0 > 0.0, "the opening NAV must be positive"
    return [
        {"type": 0, "entry": 1, "profit": 500.0, "swap": 0.0, "commission": -100.0, "fee": 0.0,
         "time": _epoch(2026, 3, 1)},
        {"type": 2, "profit": 5_000.0, "swap": 0.0, "commission": 0.0, "fee": 0.0,
         "time": _epoch(2026, 3, 4)},
        {"type": 1, "entry": 1, "profit": 300.0, "swap": 0.0, "commission": 0.0, "fee": 0.0,
         "time": _epoch(2026, 3, 4)},
        {"type": 1, "entry": 1, "profit": -200.0, "swap": 0.0, "commission": 0.0, "fee": 0.0,
         "time": _epoch(2026, 3, 10)},
    ]


async def build_mt5(
    monkeypatch: pytest.MonkeyPatch, *, equity: float, balance: float, size: float,
) -> Book:
    """An MT5 USD key, the live read arm: ``account_info`` carries ``equity``, ``balance``,
    ``profit = equity - balance``, a ``margin`` of 9000 and ``leverage`` 500 (margin x leverage is
    4,500,000, a size a margin-reading neuter would store). The deal ledger is the canonical one
    scaled so that its own NAV roll ends on ``balance``."""
    monkeypatch.setenv("MT5_ENABLED", "true")
    account = {
        "equity": equity, "balance": balance, "profit": equity - balance, "credit": 0.0,
        "margin": 9000.0 if size else 0.0, "margin_free": equity - (9000.0 if size else 0.0),
        "leverage": 500, "currency": "USD", "login": 123456,
    }
    transport = Mt5WithPositions(size=size, account=account, deals=march_deals(balance))
    ctx, capture = _mt5_build_ctx(transport, asset_class="traditional")
    ctx.strategy_row = None
    db = KeyDb()
    route_key_csv(route_marks(ctx, db), db)
    patches = [
        patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.benchmark.read_btc_closes", new=AsyncMock(return_value=None)),
        patch("services.job_worker._utc_now", new=lambda: MT5_NOW),
        patch("services.job_worker.read_key_marks", new=MagicMock(return_value=[])),
    ]
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j-mt5-key", "kind": "derive_broker_dailies", "api_key_id": KEY_MT5}
        )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return Book(KEY_MT5, "mt5", db, capture, transport)


def _s(value: float) -> str:
    """A venue sends numbers as strings; ``repr`` keeps the exact float."""
    return repr(float(value))


BUILDERS: dict[str, Callable[..., Awaitable[Book]]] = {
    "okx": build_okx, "bybit": build_bybit, "mt5": build_mt5,
}
VENUES = sorted(BUILDERS)


def assert_no_size_stored(book: Book, *stored_blobs: Any) -> None:
    """No stored figure equals the planted size or the size plus or minus the equity."""
    stored = [n for blob in stored_blobs for n in _numbers(blob)]
    for size in (PLANTED_SIZE, PLANTED_SIZE - EQUITY, PLANTED_SIZE + EQUITY):
        assert size not in stored, f"a figure derived from the planted size {size} was stored"


def assert_venue_not_asked_for_positions(book: Book) -> None:
    """The anchor read never reaches a position: Bybit's mark path makes no positions call (D-17)
    and the MT5 key-mode derive never calls ``positions_get``."""
    if book.venue == "bybit":
        assert book.venue_fake.fetch_positions_calls == 0
    if book.venue == "mt5":
        assert "positions_get" not in book.venue_fake.calls


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", VENUES)
async def test_oracle_leveraged_perp_aum_equals_equity(
    venue: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """BAUM-02 oracle A. The venue reports an account of equity 10000 holding a position of size
    1,000,000 (a hundred times the equity), in every field the venue's own read path can see, and
    the allocator's holdings carry a 1,000,000 derivative for the key. The key's anchor, its
    terminal and the curve's last point are all 10000.0, the venue's equity field used as it is,
    and no stored figure equals the planted size or the size plus or minus the equity.

    OKX: ``totalEq`` 10000 beside account level ``notionalUsd`` and ``notionalUsdForSwap`` of
    1,000,000 (the OKX v5 Get balance documentation and the recorded cassette name both), and one
    swap position of notional 1,000,000 on the option check's positions call.
    Bybit: ``totalEquity`` 10000 with a linear position of ``positionValue`` 1,000,000 on the
    positions answer, which the derive must not call.
    MT5: ``equity`` 10000 with ``margin`` 9000 at ``leverage`` 500 and an open position worth
    1,000,000 on ``positions_get``, which the derive must not call."""
    book = await BUILDERS[venue](monkeypatch, equity=EQUITY, balance=9_500.0, size=PLANTED_SIZE)
    ki = _key_inputs_payload(book.capture, book.key)
    assert ki["anchor_usd"] == EQUITY
    assert ki["anchor_null_reason"] is None
    assert_venue_not_asked_for_positions(book)

    payload = await compose_book(
        [(book.key, book.venue, book.db, book.capture)], holdings=planted_holdings(book.key)
    )
    terminal = terminal_for(payload, book.key)
    assert terminal["level_usd"] == pytest.approx(EQUITY, abs=1e-6)
    assert list(levels(payload).values())[-1] == pytest.approx(EQUITY, abs=1e-6)
    assert_no_size_stored(book, ki, terminal)


def stored_mark(book: Book) -> dict[str, Any]:
    """The one NAV mark the derive wrote for the key (``FakeDb.marks`` is keyed by (key, day))."""
    marks = [row for (key, _day), row in book.db.marks.items() if key == book.key]
    assert len(marks) == 1, book.db.marks
    return marks[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", VENUES)
async def test_oracle_no_double_count(venue: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """BAUM-02 oracle B. The venue reports open profit inside its equity field and again as a
    separate field: OKX ``totalEq`` 10000 with ``upl`` 500, Bybit ``totalEquity`` 10000 with
    ``totalWalletBalance`` 9500 (``totalPerpUPL`` 500), MT5 ``equity`` 10000 with ``balance`` 9500
    and ``profit`` 500. The equity field already contains that profit, so the key's anchor, its
    terminal and the curve's last point are 10000.0 and never 10500.0 (10000 + 500); the open
    profit is used once, to derive the realized terminal 9500.0 (OKX ``totalEq - upl``, MT5
    ``equity - profit``), and the stored mark keeps nav 10000.0 and open profit 500.0."""
    book = await BUILDERS[venue](monkeypatch, equity=EQUITY, balance=9_500.0, size=PLANTED_SIZE)
    ki = _key_inputs_payload(book.capture, book.key)
    assert ki["anchor_usd"] == EQUITY
    mark = stored_mark(book)
    assert mark["nav_usd"] == EQUITY
    assert mark["open_pnl_usd"] == pytest.approx(500.0, abs=1e-9)
    if venue in ("okx", "mt5"):
        assert ki["realized_terminal_usd"] == pytest.approx(9_500.0, abs=1e-9)

    payload = await compose_book([(book.key, book.venue, book.db, book.capture)])
    terminal = terminal_for(payload, book.key)
    last = list(levels(payload).values())[-1]
    assert terminal["level_usd"] == pytest.approx(10_000.0, abs=1e-6)
    assert last == pytest.approx(10_000.0, abs=1e-6)
    for blob in (ki["anchor_usd"], terminal["level_usd"], last):
        assert blob != pytest.approx(10_500.0, abs=1.0), "open profit was added to the equity"


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", VENUES)
async def test_an_account_with_no_open_position_counts_its_balance(
    venue: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Edge BAUM-02 (empty): an account with no open position and equity equal to balance (8000.0,
    open profit 0) composes AUM equal to that one figure, in the anchor, the terminal and the
    curve's last point."""
    book = await BUILDERS[venue](monkeypatch, equity=8_000.0, balance=8_000.0, size=0.0)
    ki = _key_inputs_payload(book.capture, book.key)
    assert ki["anchor_usd"] == 8_000.0
    assert_venue_not_asked_for_positions(book)
    payload = await compose_book([(book.key, book.venue, book.db, book.capture)])
    assert terminal_for(payload, book.key)["level_usd"] == pytest.approx(8_000.0, abs=1e-6)
    assert list(levels(payload).values())[-1] == pytest.approx(8_000.0, abs=1e-6)


@pytest.mark.asyncio
async def test_key_order_does_not_change_the_terminals(monkeypatch: pytest.MonkeyPatch) -> None:
    """Edge BAUM-02 (ordering): an OKX key, a Bybit key and an MT5 key composed with their
    ``api_keys`` and ``key_inputs`` rows in one order and then the reverse write identical
    ``key_terminals``, and each key's terminal is its own equity field."""
    okx = await build_okx(
        monkeypatch, equity=EQUITY, balance=9_500.0, size=PLANTED_SIZE, key="key-okx"
    )
    bybit = await build_bybit(
        monkeypatch, equity=12_000.0, balance=11_000.0, size=PLANTED_SIZE, key="key-bybit"
    )
    mt5 = await build_mt5(monkeypatch, equity=EQUITY, balance=9_500.0, size=PLANTED_SIZE)
    entries = [(b.key, b.venue, b.db, b.capture) for b in (okx, bybit, mt5)]
    forward = await compose_book(entries)
    backward = await compose_book(entries, reverse=True)
    assert forward["key_terminals"] == backward["key_terminals"]
    by_key = {t["api_key_id"]: t["level_usd"] for t in forward["key_terminals"]}
    assert by_key == pytest.approx({"key-okx": 10_000.0, "key-bybit": 12_000.0, "key-mt5": 10_000.0})
    assert list(levels(forward).values())[-1] == pytest.approx(32_000.0, abs=1e-6)
    assert forward["degrade_reasons"] == [] and forward["is_trustworthy"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", VENUES)
async def test_holdings_never_reach_the_composed_book(
    venue: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """EXPO-02 beside BAUM-02: ``allocator_holdings`` is exposure, never AUM. The same key composed
    once with no holdings rows and once with a 1,000,000 derivative row writes the same payload,
    so no holdings sum can reach an anchor, a level, a terminal or a flag."""
    book = await BUILDERS[venue](monkeypatch, equity=EQUITY, balance=9_500.0, size=PLANTED_SIZE)
    entry = [(book.key, book.venue, book.db, book.capture)]
    bare = await compose_book(entry)
    loaded = await compose_book(entry, holdings=planted_holdings(book.key))
    # ``inputs.composed_at`` is the wall clock of the run; every other byte must be equal.
    for payload in (bare, loaded):
        payload["inputs"].pop("composed_at")
    assert loaded == bare
