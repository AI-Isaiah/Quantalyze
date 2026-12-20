"""Phase 289 BOOKAUM plan 03 - the per-venue AUM rule and the two BAUM-02 oracles (placeholder docstring, rewritten in Task 3).
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable
from contextlib import ExitStack
from dataclasses import dataclass
from datetime import datetime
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
from tests.test_nav_marks_derive_apply import REALIZED_THROUGH_0305, at_0010, series
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    _real_marks_writer,
    route_marks,
)

#: The size planted far above the account's equity, and the figures it must never become.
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
    flows: list[ExternalFlow] | None = None, apply_nothing: bool = False,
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
        key_row={"id": KEY, "exchange": venue, "user_id": USER}, strategy_row=None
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
            {"id": "j", "kind": "derive_broker_dailies", "api_key_id": KEY}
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


@dataclass
class Book:
    """One derived key: what its derive persisted and what the venue was told to say."""

    key: str
    venue: str
    db: KeyDb
    capture: dict[str, Any]
    equity: float
    realized_terminal: float | None


async def build_okx(
    *, total_eq: str = "10000", upl: str = "500", cash_bal: str = "9500", notional: str = "1000000",
) -> Book:
    """An OKX key, the live read arm (no stored mark), through the real balance read."""
    db = KeyDb()
    result, capture = await derive_key_ccxt_real_read(
        db, returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"), venue="okx",
        balance_answer=okx_balance_answer(
            total_eq=total_eq, upl=upl, cash_bal=cash_bal, notional=notional
        ),
        flows=okx_flows(), apply_nothing=True,
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return Book(KEY, "okx", db, capture, float(total_eq), float(total_eq) - float(upl))


LEVERAGED_BUILDERS: dict[str, Callable[[], Awaitable[Book]]] = {"okx": build_okx}


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", sorted(LEVERAGED_BUILDERS))
async def test_oracle_leveraged_perp_aum_equals_equity(venue: str) -> None:
    """BAUM-02 oracle A. The venue reports an account of equity 10000 holding a position of size
    1,000,000 (a hundred times the equity), in every field the venue's own read path can see, and
    the allocator's holdings carry a 1,000,000 derivative for the key. The key's anchor, its
    terminal and the curve's last point are all 10000.0, the venue's equity field used as it is,
    and no stored figure equals the planted size or the size plus or minus the equity.

    OKX: ``totalEq`` 10000 beside account level ``notionalUsd`` and ``notionalUsdForSwap`` of
    1,000,000 (the OKX v5 Get balance documentation and the recorded cassette name both), and one
    swap position of notional 1,000,000 on the option check's positions call."""
    book = await LEVERAGED_BUILDERS[venue]()
    ki = _key_inputs_payload(book.capture, book.key)
    assert ki["anchor_usd"] == EQUITY
    assert ki["anchor_null_reason"] is None

    payload = await compose_book(
        [(book.key, book.venue, book.db, book.capture)], holdings=planted_holdings(book.key)
    )
    terminal = terminal_for(payload, book.key)
    assert terminal["level_usd"] == pytest.approx(EQUITY, abs=1e-6)
    assert list(levels(payload).values())[-1] == pytest.approx(EQUITY, abs=1e-6)
    stored = _numbers(ki) + _numbers(terminal)
    for size in (PLANTED_SIZE, PLANTED_SIZE - EQUITY, PLANTED_SIZE + EQUITY):
        assert size not in stored, f"a figure derived from the planted size {size} was stored"
