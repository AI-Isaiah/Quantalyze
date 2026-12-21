"""Phase 301 UTAMARK plan 04 - a Bybit key holding BTC is derived, anchored and marked at the stored close.

What these pin, and why each can fail
-------------------------------------
Q2 (CONTEXT, founder 2026-12-20): "BTC (non-stable collateral) on Bybit counts in the key's anchor at
the stored daily BTC close, from the change day". The live key holds a stable coin and BTC, and D-04
compares the mark's all-asset wallet with the derive's anchor, so an anchor that leaves BTC out refuses
the key every night with no stored mark. These arms run the REAL ``run_derive_broker_dailies_job``, the
REAL anchor (``_REAL_WALLET_READ``) and the REAL gate (``build_mark_read``), so a derive that passes no
close, passes a different one to the anchor and to the mark, or reads the close for the wrong venue goes
RED. The expected figures are typed literals with their arithmetic beside them; none is computed by the
code under test.

W3 (plan check round 1, the coordinator's decision): the change applies in BOTH key mode and strategy
mode. The ccxt branch that reads the anchor and the mark serves both, and a key with two anchors is the
287 inconsistency class. ``test_strategy_mode_anchors_btc_at_the_same_close`` fails if the close source
is built only for key mode.

P-9 / NAVMTM L3: a missing price marks that night incomplete by name and never fails the derive and never
becomes ``balance_error`` (which feeds the combine and the key_inputs ladder). The close arrives late on
about half the nights (RESEARCH 3.5, measured: 00:05Z on 15 of 30 nights, 00:10Z to 00:28Z on 13, 01:49Z
on 2) while the marks are read at about 00:10Z, so the derive asks the writer once, judges only by a
re-read, defers (claim-fenced, no attempt burned, NO mark venue read) before the 06:00Z cutoff, and past
it completes and refuses ``wallet_unpriced``. A day whose mark is already stored never defers. An
unreadable store is the one transient FAILED: an outage is not an absence (SFH-01 of 164.6.6.2.1).

Synthetic figures (invented; the reply is plan 02's haircut shape): USDT wallet 25000 with 9000 of open
profit (equity 34000), BTC 2.5 priced by Bybit at 50000 (usdValue 125000); totalEquity 159000;
totalPerpUPL 9000; totalWalletBalance 147500 (a 2% BTC haircut); our BTC ticker 50000. Clock ``T_0010``
= 2026-03-02T00:10:30Z labels the closed day 2026-03-01; the cutoff is 2026-03-02T06:00:00Z. The stored
close for 2026-03-01 is 49600.0, so the anchor is 25000 + 2.5 x 49600.0 = 149000.0 and the mark is
(159000.0, 9000.0, 149000.0).
"""
from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services import job_worker
from services.benchmark import BtcClosesReadError
from services.job_worker import DispatchOutcome
from tests.fixtures.bybit_uta_rows import uta_coin, uta_item
from tests.test_nav_marks_bybit_uta import UtaVenue, _haircut_venue
from tests.test_nav_marks_l4_read import _REAL_WALLET_READ, CLOSED_DAY, KEY, _derive
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    FakeDb,
    T_0010,
    _key_inputs,
    _real_marks_writer,
)

T_CUTOFF = datetime(2026, 3, 2, 6, 0, 0, tzinfo=timezone.utc)


def _closes(*pairs: tuple[str, float]) -> pd.Series:
    """A stored-closes series as ``read_btc_closes`` returns it: ascending, a DatetimeIndex."""
    return pd.Series(
        [value for _day, value in pairs],
        index=pd.DatetimeIndex([pd.Timestamp(day) for day, _value in pairs]),
        name="BTC",
        dtype=float,
    )


# The latest completed day (2026-03-01) is present / absent. 49000.0 is the day before's close, which
# must never price the anchor in place of the missing one.
WITH_CLOSE = _closes(("2026-02-28", 49000.0), ("2026-03-01", 49600.0))
WITHOUT_CLOSE = _closes(("2026-02-28", 49000.0))


class _AnchorRecorder:
    """The REAL anchor read, recording what it returned and the keywords the derive passed."""

    def __init__(self) -> None:
        self.results: list[tuple[Any, ...]] = []
        self.kwargs: list[set[str]] = []

    async def __call__(self, exchange: Any, venue: str, **kw: Any) -> Any:
        out = await _REAL_WALLET_READ(exchange, venue, **kw)
        self.results.append(out)
        self.kwargs.append(set(kw))
        return out


async def _run(
    db: FakeDb,
    exchange: Any,
    *,
    reader: AsyncMock,
    writer: AsyncMock | None = None,
    now: datetime = T_0010,
    key_mode: bool = True,
    spy: Any = None,
    more_patches: list[Any] | None = None,
) -> tuple[Any, dict[str, Any], MagicMock, _AnchorRecorder, AsyncMock]:
    anchor = _AnchorRecorder()
    writer = writer if writer is not None else AsyncMock()
    spy_patches = (
        [patch("services.job_worker._record_basis_change_once", new=spy)] if spy is not None else []
    )
    result, capture, combine = await _derive(
        db,
        exchange,
        venue="bybit",
        now=now,
        key_mode=key_mode,
        extra_patches=[
            patch("services.exchange.fetch_account_equity_and_upnl_usd", new=anchor),
            patch("services.benchmark.read_btc_closes", new=reader),
            patch("services.job_worker._land_latest_switch_close", new=writer),
            *spy_patches,
            *(more_patches or []),
        ],
    )
    return result, capture, combine, anchor, writer


def _defer_rpcs(capture: dict[str, Any]) -> list[dict[str, Any]]:
    return [p for name, p in capture["rpc_calls"] if name == "defer_compute_job"]


def _kind(upsert: tuple[Any, ...]) -> str:
    """The ``kind`` of an ``allocator_equity_derived`` upsert ('' for any other table or payload)."""
    if upsert[0] != "allocator_equity_derived" or not isinstance(upsert[1], dict):
        return ""
    return str(upsert[1].get("kind", ""))


def _refusal_or_key_inputs_upserts(capture: dict[str, Any]) -> list[Any]:
    return [
        u for u in capture["upserts"]
        if _kind(u).startswith(("key_inputs:", "nav_mark_refusal:"))
    ]


# --------------------------------------------------------------------------------------
# Task 1 - the tracer
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_btc_holding_bybit_key_marks_at_the_stored_close() -> None:
    """SC-2 (code half), Q2: the key's night is STORED, not refused. The anchor counts the BTC at the
    stored close (25000 + 2.5 x 49600.0 = 149000.0), the mark read gets the SAME close, so D-04's
    comparator wallet is 150000 - 125000 + 2.5 x 49600.0 = 149000.0 and agrees; nav 159000.0 =
    totalEquity and open profit 9000.0 = totalPerpUPL. With no close passed to the mark (the pre-plan
    derive) the mark refuses ``wallet_unpriced`` and this goes RED."""
    db = FakeDb()
    ex = _haircut_venue()
    reader = AsyncMock(return_value=WITH_CLOSE)
    result, capture, _combine, anchor, writer = await _run(db, ex, reader=reader)

    assert result.outcome == DispatchOutcome.DONE
    assert anchor.results == [(149000.0, False, 0.0, False)]
    assert anchor.kwargs == [{"btc_close_reader"}]
    row = db.marks[(KEY, CLOSED_DAY)]
    assert row["nav_usd"] == 159000.0 and row["open_pnl_usd"] == 9000.0
    key_inputs = _key_inputs(capture)
    assert "nav_mark" in key_inputs and "nav_mark_refusal" not in key_inputs
    # The refusal row is cleared (a stored mark clears the key's record): a delete of its kind.
    assert any(
        d["filters"].get("eq:kind") == "nav_mark_refusal:" + KEY for d in capture["deletes"]
    ), capture["deletes"]
    assert not [u for u in capture["upserts"] if _kind(u).startswith("nav_mark_refusal:")]
    # The close was on hand: one store read, the writer never asked.
    assert reader.await_count == 1
    writer.assert_not_awaited()
    # Anchor read + mark read = two balance reads; one account-info read; one BTC ticker; no positions.
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (2, 1)
    assert ex.ticker_calls == ["BTC/USDT"] and ex.fetch_positions_calls == 0


@pytest.mark.asyncio
async def test_a_usdt_only_bybit_key_never_reads_the_close() -> None:
    """The close is asked for only when BTC is held: a USDT-only key makes no database read for it.
    Wallet 1000 + open profit 25 = 1025 (typed in the reply), anchor 1000."""
    db = FakeDb()
    item = uta_item(
        [uta_coin("USDT", "1000", upl="25")],
        totalWalletBalance="1000", totalMarginBalance="1025", totalEquity="1025", totalPerpUPL="25",
    )
    ex = UtaVenue(item=item, wallet={"USDT": 1000.0}, tickers={})
    reader = AsyncMock(return_value=WITH_CLOSE)
    result, _capture, _combine, anchor, writer = await _run(db, ex, reader=reader)

    assert result.outcome == DispatchOutcome.DONE
    assert anchor.results == [(1000.0, False, 0.0, False)]
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == 1025.0
    reader.assert_not_awaited()
    writer.assert_not_awaited()


# --------------------------------------------------------------------------------------
# Task 2 - the close wait and its outcomes
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_close_the_writer_lands_marks_in_the_same_run() -> None:
    """RESEARCH 3.5: the derive asks the writer ONCE and judges only by a re-read. The first read lacks
    2026-03-01, the writer lands it, the re-read finds it: the night is marked in this run, with no
    deferral (a close that lands inside the run costs nothing)."""
    db = FakeDb()
    reader = AsyncMock(side_effect=[WITHOUT_CLOSE, WITH_CLOSE])
    writer = AsyncMock()
    result, capture, _combine, anchor, writer = await _run(
        db, _haircut_venue(), reader=reader, writer=writer
    )

    assert result.outcome == DispatchOutcome.DONE
    assert anchor.results == [(149000.0, False, 0.0, False)]
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == 159000.0
    assert writer.await_count == 1 and reader.await_count == 2
    assert _defer_rpcs(capture) == []


@pytest.mark.asyncio
async def test_a_missing_close_before_the_cutoff_defers_and_writes_nothing() -> None:
    """P3: at 00:10Z the close is missing on about half the nights. The derive defers 900 s through the
    claim-fenced ``defer_compute_job`` (no attempt burned) having written nothing, and it made NO mark
    venue read: the venue saw one ``fetch_balance`` (the anchor) and zero account-info reads, which is
    D-16's once-a-day budget kept for the real read."""
    db = FakeDb()
    ex = _haircut_venue()
    reader = AsyncMock(return_value=WITHOUT_CLOSE)
    result, capture, combine, _anchor, writer = await _run(db, ex, reader=reader)

    assert result.outcome == DispatchOutcome.DEFERRED
    rpcs = _defer_rpcs(capture)
    assert len(rpcs) == 1
    assert rpcs[0]["p_reason"] == "switch_close_pending" and rpcs[0]["p_defer_seconds"] == 900
    assert writer.await_count == 1
    assert db.marks == {} and db.upserts == []
    assert _refusal_or_key_inputs_upserts(capture) == []
    combine.assert_not_called()
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (1, 0)
    assert ex.ticker_calls == [] and ex.fetch_positions_calls == 0


@pytest.mark.asyncio
async def test_a_missing_close_before_the_cutoff_defers_in_strategy_mode() -> None:
    """The same deferral in strategy mode (W3): the shared ccxt branch judges the close, the dispatcher
    handles ``DEFERRED`` for either mode, nothing is written and the mark venue is not read."""
    db = FakeDb()
    ex = _haircut_venue()
    reader = AsyncMock(return_value=WITHOUT_CLOSE)
    result, capture, combine, _anchor, _writer = await _run(
        db, ex, reader=reader, key_mode=False
    )

    assert result.outcome == DispatchOutcome.DEFERRED
    rpcs = _defer_rpcs(capture)
    assert len(rpcs) == 1
    assert rpcs[0]["p_reason"] == "switch_close_pending" and rpcs[0]["p_defer_seconds"] == 900
    assert db.marks == {} and db.upserts == []
    assert _refusal_or_key_inputs_upserts(capture) == []
    combine.assert_not_called()
    assert (ex.fetch_balance_calls, ex.account_info_calls) == (1, 0)


@pytest.mark.asyncio
async def test_strategy_mode_anchors_btc_at_the_same_close() -> None:
    """W3 (T-301-26): a strategy-mode derive of a Bybit key holding BTC anchors at the SAME close as
    key mode, 25000 + 2.5 x 49600.0 = 149000.0, never the stable-only 25000.0 that would give one key
    two anchors. The close source is built by venue, not by mode."""
    db = FakeDb()
    reader = AsyncMock(return_value=WITH_CLOSE)
    result, _capture, _combine, anchor, _writer = await _run(
        db, _haircut_venue(), reader=reader, key_mode=False
    )

    assert result.outcome == DispatchOutcome.DONE
    assert anchor.results == [(149000.0, False, 0.0, False)]
    assert reader.await_count == 1
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == 159000.0


@pytest.mark.asyncio
async def test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row() -> None:
    """P-9, NAVMTM L3: at 06:00:00Z the wait is over. The derive COMPLETES; the mark read refuses
    ``wallet_unpriced`` (a BTC wallet with no close), the refusal row is recorded, no mark is stored.
    The anchor is today's stable-only 25000.0 and ``balance_error`` stays False: it feeds the combine
    and the key_inputs ladder, so a missing close must never become one."""
    db = FakeDb()
    reader = AsyncMock(return_value=WITHOUT_CLOSE)
    result, capture, combine, anchor, _writer = await _run(
        db, _haircut_venue(), reader=reader, now=T_CUTOFF
    )

    assert result.outcome == DispatchOutcome.DONE
    assert db.marks == {}
    assert _key_inputs(capture)["nav_mark_refusal"] == "wallet_unpriced"
    rows = [u[1] for u in capture["upserts"] if _kind(u) == "nav_mark_refusal:" + KEY]
    assert len(rows) == 1 and rows[0]["payload"]["token"] == "wallet_unpriced"
    assert anchor.results == [(25000.0, False, 0.0, False)]
    assert combine.call_args.kwargs["account_balance"] == 25000.0
    assert combine.call_args.kwargs["balance_error"] is False
    assert _defer_rpcs(capture) == []


@pytest.mark.asyncio
async def test_an_already_marked_day_never_defers() -> None:
    """W3 of plan 15: the stored row is the authority. With the closed day's mark already stored and
    the close missing, the derive does not wait for a close it no longer needs: DONE, no deferral, no
    account-info read, and the stored row is untouched."""
    db = FakeDb()
    first, _c, _m, _a, _w = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE)
    )
    assert first.outcome == DispatchOutcome.DONE
    stored_before = copy.deepcopy(db.marks[(KEY, CLOSED_DAY)])

    ex = _haircut_venue()
    result, capture, _combine, _anchor, writer = await _run(
        db, ex, reader=AsyncMock(return_value=WITHOUT_CLOSE)
    )

    assert result.outcome == DispatchOutcome.DONE
    assert _defer_rpcs(capture) == []
    assert ex.account_info_calls == 0
    assert db.marks[(KEY, CLOSED_DAY)] == stored_before
    assert writer.await_count == 1  # the anchor still asked once; only the DEFER is skipped


@pytest.mark.asyncio
async def test_an_unreadable_close_store_is_transient_failed_and_not_balance_error() -> None:
    """T-301-16, SFH-01: a store that cannot be read is an outage, not an absence. The derive FAILS
    transiently with the venue-neutral message, writing nothing: no mark, no refusal row, no key_inputs,
    and the combine is not reached (so nothing is stored for a night nobody checked)."""
    db = FakeDb()
    reader = AsyncMock(side_effect=BtcClosesReadError("benchmark store unavailable"))
    result, capture, combine, _anchor, writer = await _run(db, _haircut_venue(), reader=reader)

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    assert result.error_message == job_worker._MT5_BTC_CLOSES_UNREADABLE_MESSAGE
    assert db.marks == {} and db.upserts == []
    assert _refusal_or_key_inputs_upserts(capture) == []
    combine.assert_not_called()
    writer.assert_not_awaited()


@pytest.mark.asyncio
async def test_an_empty_close_store_never_reaches_the_writer() -> None:
    """Phase 270 D-B: a store that answered and holds no usable close at all is not a late close, so the
    benchmark writer is NOT asked. It reads as missing (before the cutoff: a deferral)."""
    db = FakeDb()
    reader = AsyncMock(return_value=None)
    result, capture, _combine, _anchor, writer = await _run(db, _haircut_venue(), reader=reader)

    assert result.outcome == DispatchOutcome.DEFERRED
    assert len(_defer_rpcs(capture)) == 1
    writer.assert_not_awaited()


# --------------------------------------------------------------------------------------
# Plan 05 - the dated basis-change marker (Q2: P-7 / FX-07), write-once, and the Phase 300 base
# --------------------------------------------------------------------------------------

MARKER_KIND = "basis_change:bybit_btc_in_anchor"


class _UpsertOptions:
    """Wraps a supabase client so every ``upsert`` keeps its keyword options. The derive harness's
    capture records the ``on_conflict`` only, and the marker's whole point is ``ignore_duplicates``."""

    def __init__(self, inner: Any, seen: list[tuple[str, Any, dict[str, Any]]]) -> None:
        self._inner = inner
        self._seen = seen

    def table(self, name: str) -> Any:
        tbl = self._inner.table(name)
        seen = self._seen

        class _Tbl:
            def upsert(self, payload: Any, **kw: Any) -> Any:
                seen.append((name, payload, dict(kw)))
                return tbl.upsert(payload, **kw)

            def __getattr__(self, attr: str) -> Any:
                return getattr(tbl, attr)

        return _Tbl()


def _marker_upserts(capture: dict[str, Any]) -> list[Any]:
    return [u for u in capture["upserts"] if _kind(u) == MARKER_KIND]


@pytest.mark.asyncio
async def test_the_tracer_night_writes_the_marker_with_its_mark_day() -> None:
    """Q2 (P-7 / FX-07): the first Bybit mark stored after the change writes ONE dated basis-change row,
    through the real derive, the real stored mark and the real writer. Payload: the rule word and the
    mark's ISO day (2026-03-01, typed), no key id and no amount. Options: ``on_conflict`` on the
    table's unique key and ``ignore_duplicates`` so a later night never moves the first day. With no
    writer the capture holds no such upsert and this goes RED."""
    seen: list[tuple[str, Any, dict[str, Any]]] = []
    real = job_worker._record_basis_change_once

    async def _spy(supabase: Any, **kw: Any) -> None:
        await real(_UpsertOptions(supabase, seen), **kw)

    db = FakeDb()
    result, capture, _combine, _anchor, _writer = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE), spy=_spy
    )

    assert result.outcome == DispatchOutcome.DONE
    rows = _marker_upserts(capture)
    assert len(rows) == 1, capture["upserts"]
    assert rows[0][1]["payload"] == {"rule": "bybit_btc_in_anchor", "from_mark_day": "2026-03-01"}
    assert rows[0][1]["allocator_id"] == "alloc-1"
    assert rows[0][2] == "allocator_id,kind"
    assert [(n, o) for n, _p, o in seen] == [
        ("allocator_equity_derived", {"on_conflict": "allocator_id,kind", "ignore_duplicates": True})
    ]
    # No key id and no amount anywhere in the row.
    text = repr(rows[0][1])
    assert KEY not in text and "159000" not in text and "149000" not in text and "9000" not in text
