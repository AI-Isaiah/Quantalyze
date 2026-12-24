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
from tests.test_nav_marks_l4_read import (
    _REAL_WALLET_READ,
    CLOSED_DAY,
    KEY,
    _binance,
    _derive,
)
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
    assert anchor.kwargs == [{"btc_close_reader", "eur_rate_reader"}]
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


def _btc_venue(usdt: str | None) -> UtaVenue:
    """A Bybit wallet of BTC 2.5 (priced by Bybit at 50000, usdValue 125000) with ``usdt`` USDT beside
    it (None: BTC only). totalEquity = 125000 + usdt; no open profit; totalWalletBalance carries the
    2% BTC haircut (2500)."""
    coins = [uta_coin("BTC", "2.5", price="50000")]
    wallet = {"BTC": 2.5}
    total_equity = 125000.0
    if usdt is not None:
        coins.insert(0, uta_coin("USDT", usdt))
        wallet["USDT"] = float(usdt)
        total_equity += float(usdt)
    item = uta_item(
        coins,
        totalWalletBalance=str(total_equity - 2500),
        totalMarginBalance=str(total_equity - 2500),
        totalEquity=str(total_equity),
        totalPerpUPL="0",
    )
    return UtaVenue(item=item, wallet=wallet, tickers={"BTC": 50000.0})


#: (usdt beside the BTC, the mark a prior night stores = totalEquity, typed: 125000 + usdt)
_MISSING_CLOSE_SHAPES = [
    pytest.param(None, 125000.0, id="btc-only"),
    pytest.param("50", 125050.0, id="usdt-50"),
    pytest.param("25000", 150000.0, id="usdt-25000"),
]
_PREV_NIGHT = datetime(2026, 3, 1, 0, 10, 30, tzinfo=timezone.utc)  # labels 2026-02-28
_PREV_CLOSES = _closes(("2026-02-27", 48000.0), ("2026-02-28", 49000.0))


@pytest.mark.asyncio
@pytest.mark.parametrize(("usdt", "prior_nav"), _MISSING_CLOSE_SHAPES)
async def test_a_missing_close_past_the_cutoff_with_no_stored_mark_leaves_the_key_out_by_name(
    usdt: str | None, prior_nav: float
) -> None:
    """WR-01, P-9: past the cutoff the live read is the STABLE-ONLY sum (BTC only: nothing), which is not
    the key's capital and is never judged. A key with no stored mark takes the by-name null reason
    ``native_unpriced``, never ``balance_error`` (a read failure) or ``dust``, and not a stable-only
    anchor that understates it ($25,000 of a $150,000 key). Fed to the real compose beside a priced USD
    key, the book stays trustworthy, no ``dropped_key``, and the key is named as out of the total
    (``day_unknown``, the whole-account fact the dashboard words). The stable-only ladder gives
    ``balance_error`` / ``dust`` / 25000.0 and this goes RED."""
    db = FakeDb()
    result, capture, combine, _anchor, _writer = await _run(
        db, _btc_venue(usdt), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF
    )

    assert result.outcome == DispatchOutcome.DONE
    assert db.marks == {}
    key_inputs = _key_inputs(capture)
    assert key_inputs["nav_mark_refusal"] == "wallet_unpriced"
    assert key_inputs["anchor_usd"] is None
    assert key_inputs["anchor_null_reason"] == "native_unpriced"
    assert combine.call_args.kwargs["balance_error"] is False

    # The stored key_inputs of a USD key beside it, through the real compose.
    from services.allocator_equity_compose import compose_allocator_equity

    days = ["2026-02-26", "2026-02-27", "2026-02-28"]
    flat = pd.Series([0.0] * len(days), index=days)
    payload = compose_allocator_equity(
        {"A": flat, "B": flat},
        {"A": [], "B": []},
        {"A": 100000.0, "B": key_inputs["anchor_usd"]},
        {"B": key_inputs["anchor_null_reason"]},
        realized_terminal_by_key={"A": ("2026-02-28", 100000.0)},
    )
    assert payload["is_trustworthy"] is True, payload["degrade_reasons"]
    for blocked in ("dropped_key", "no_anchor", "missing_series"):
        assert blocked not in payload["degrade_reasons"]
    assert "native_unpriced_key_omitted" in payload["flags"]
    assert payload["unpriced_native_keys"] == [
        {"api_key_id": "B", "day": None, "reason": "day_unknown"}
    ]


@pytest.mark.asyncio
async def test_a_one_key_book_whose_only_key_is_left_out_has_no_curve_that_night() -> None:
    """R2-WR-01, the ACCEPTED limit (CONTEXT, "Phase-agent decisions at code review round 2",
    option (a); the same handling MT5 accepts as MR-FR-01). The by-name omission above never takes
    the book down only while the book has another counted key. When the book's ONLY key is a
    never-marked BTC-holding Bybit key whose close is still missing past the cutoff ($25,000 USDT
    beside the BTC, the shape that used to anchor stable-only and draw a curve), the real compose
    has no anchored key: an EMPTY curve with ``no_anchored_keys``, which the job persists as the
    ``compose_empty`` refusal (the rebuilding panel, the key unnamed) for that one night. The close
    lands the next night and the key marks. This pins a documented limit, not a gate: it goes RED
    only if the limit changes (option (b), carrying the key into the refusal payload, or an
    anchor that draws a curve again), and a change then needs the CONTEXT decision amended."""
    db = FakeDb()
    _result, capture, _combine, _anchor, _writer = await _run(
        db, _btc_venue("25000"), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF
    )
    key_inputs = _key_inputs(capture)
    assert key_inputs["anchor_usd"] is None
    assert key_inputs["anchor_null_reason"] == "native_unpriced"

    from services.allocator_equity_compose import compose_allocator_equity

    days = ["2026-02-26", "2026-02-27", "2026-02-28"]
    payload = compose_allocator_equity(
        {"B": pd.Series([0.0] * len(days), index=days)},
        {"B": []},
        {"B": key_inputs["anchor_usd"]},
        {"B": key_inputs["anchor_null_reason"]},
    )
    assert payload["curve"] == []
    assert payload["degrade_reasons"] == ["no_anchored_keys"]
    assert "native_unpriced_key_omitted" in payload["flags"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("usdt", "prior_nav"), _MISSING_CLOSE_SHAPES)
async def test_a_missing_close_past_the_cutoff_with_a_stored_mark_carries_the_last_mark(
    usdt: str | None, prior_nav: float
) -> None:
    """WR-01: a key whose earlier night stored a mark (2026-02-28, the totalEquity typed per shape)
    takes the existing stale-mark carry past the cutoff, whatever its stable coin: the anchor is that
    stored mark, not ``balance_error`` / ``dust``. A $50-USDT or BTC-only key had no carry before this
    fix; the $25,000 shape (the live key's) always had it."""
    db = FakeDb()
    first, _c, _m, _a, _w = await _run(
        db, _btc_venue(usdt), reader=AsyncMock(return_value=_PREV_CLOSES), now=_PREV_NIGHT
    )
    assert first.outcome == DispatchOutcome.DONE
    assert db.marks[(KEY, "2026-02-28")]["nav_usd"] == prior_nav

    result, capture, combine, _anchor, _writer = await _run(
        db, _btc_venue(usdt), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF
    )

    assert result.outcome == DispatchOutcome.DONE
    assert (KEY, CLOSED_DAY) not in db.marks
    key_inputs = _key_inputs(capture)
    assert key_inputs["nav_mark_refusal"] == "wallet_unpriced"
    assert key_inputs["anchor_usd"] == prior_nav
    assert key_inputs["anchor_null_reason"] is None
    assert combine.call_args.kwargs["balance_error"] is False


@pytest.mark.asyncio
async def test_a_close_still_missing_past_the_cutoff_logs_one_warning_and_before_it_none(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """F3 (SFH): the close that never came leaves one WARNING naming the state, with no amount and no
    secret. Before the cutoff the derive defers and logs no such line (the deferral has its own)."""
    with caplog.at_level("WARNING", logger=job_worker.logger.name):
        await _run(
            FakeDb(), _btc_venue("25000"), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF
        )
    lines = [r for r in caplog.records if "close still missing past the cutoff" in r.getMessage()]
    assert len(lines) == 1 and lines[0].levelname == "WARNING"
    text = lines[0].getMessage()
    assert "state=missing" in text and "close_day=2026-03-01" in text
    for amount in ("25000", "125000", "2.5", "50000"):
        assert amount not in text

    caplog.clear()
    with caplog.at_level("WARNING", logger=job_worker.logger.name):
        deferred, _c, _m, _a, _w = await _run(
            FakeDb(), _btc_venue("25000"), reader=AsyncMock(return_value=WITHOUT_CLOSE)
        )
    assert deferred.outcome == DispatchOutcome.DEFERRED
    assert not [r for r in caplog.records if "close still missing past the cutoff" in r.getMessage()]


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


class _HonouringTable:
    """``allocator_equity_derived`` keyed ``(allocator_id, kind)``, honouring ``ignore_duplicates``
    as ON CONFLICT DO NOTHING (and overwriting without it). The shared ``AedDb`` swallows the flag, so
    it cannot prove that the first day is kept."""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], dict[str, Any]] = {}
        self.calls: list[dict[str, Any]] = []
        self.raises: Exception | None = None

    def table(self, name: str) -> "_HonouringTable":
        assert name == "allocator_equity_derived", name
        return self

    def upsert(
        self, row: dict[str, Any], on_conflict: str | None = None, ignore_duplicates: bool = False
    ) -> "_HonouringTable":
        self._pending = (row, on_conflict, ignore_duplicates)
        return self

    def execute(self) -> MagicMock:
        row, on_conflict, ignore_duplicates = self._pending
        self.calls.append({"on_conflict": on_conflict, "ignore_duplicates": ignore_duplicates})
        if self.raises is not None:
            raise self.raises
        key = (row["allocator_id"], row["kind"])
        if key in self.rows and ignore_duplicates:
            return MagicMock(data=[])
        self.rows[key] = copy.deepcopy(row)
        return MagicMock(data=[row])


@pytest.mark.asyncio
async def test_the_basis_change_row_is_written_once_and_keeps_its_first_day() -> None:
    """T-301-20, P-7: the first writer's day stays. Called with 2026-03-01 and then 2026-03-05 the table
    holds ONE row, still dated 2026-03-01, and every upsert asked for DO NOTHING on the table's unique
    key. Without ``ignore_duplicates`` the second call moves the day to 2026-03-05 and this goes RED.
    A table that raises is logged by class name only and never raises out."""
    table = _HonouringTable()
    for day in ("2026-03-01", "2026-03-05"):
        await job_worker._record_basis_change_once(
            table, allocator_id="alloc-1", rule="bybit_btc_in_anchor", day=day, job_id="job-1"
        )

    assert [(k, v["payload"]) for k, v in table.rows.items()] == [
        (("alloc-1", MARKER_KIND), {"rule": "bybit_btc_in_anchor", "from_mark_day": "2026-03-01"})
    ]
    assert table.calls == [{"on_conflict": "allocator_id,kind", "ignore_duplicates": True}] * 2


class _CodedError(Exception):
    """An error carrying a ``code`` attribute, the shape of a PostgREST ``APIError``."""

    code = "42501"


@pytest.mark.asyncio
async def test_a_failing_basis_change_write_logs_the_rule_day_and_code_and_reaches_sentry(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """NAVMTM L3: the note of a mark never fails the derive, but a lost marker must be findable (SFH F4,
    WR-02). The failure logs ONE ERROR carrying the rule word, the day, the error class and its ``code``
    (a founder can backfill the true day from it), never the error's text and never an id, and goes to
    Sentry tagged with the job. A writer that only warns, or never captures, goes RED."""
    table = _HonouringTable()
    table.raises = _CodedError("boom-detail 424242 alloc-1")
    with caplog.at_level("WARNING", logger=job_worker.logger.name), patch(
        "services.job_worker._capture_read_failure"
    ) as capture:
        await job_worker._record_basis_change_once(
            table, allocator_id="alloc-1", rule="bybit_btc_in_anchor", day="2026-03-01",
            job_id="job-1",
        )

    records = [r for r in caplog.records if "basis change marker" in r.getMessage()]
    assert len(records) == 1 and records[0].levelname == "ERROR"
    line = records[0].getMessage()
    assert "rule=bybit_btc_in_anchor" in line and "day=2026-03-01" in line
    assert "error=_CodedError" in line and "code=42501" in line
    assert "boom-detail" not in line and "424242" not in line and "alloc-1" not in line
    capture.assert_called_once_with(table.raises, job_id="job-1")


@pytest.mark.asyncio
async def test_a_refused_mark_writes_no_marker() -> None:
    """P-7: a night with no stored mark dates nothing. At the cutoff with no close the mark refuses
    ``wallet_unpriced`` and stores no row, so the basis has not changed for this key yet."""
    db = FakeDb()
    result, capture, _combine, _anchor, _writer = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITHOUT_CLOSE), now=T_CUTOFF
    )

    assert result.outcome == DispatchOutcome.DONE
    assert _key_inputs(capture)["nav_mark_refusal"] == "wallet_unpriced"
    assert db.marks == {}
    assert _marker_upserts(capture) == []


@pytest.mark.asyncio
async def test_a_found_stored_mark_writes_the_marker_at_its_day_and_keeps_an_earlier_one() -> None:
    """WR-02 / F4 (supersedes plan 05's "a found stored mark writes none"): the marker is also written
    from plan 15's W3 branch, with the STORED mark's day, so a first write that failed is healed on the
    same night. Three derives of one closed day against one honouring table:
    (1) the mark is stored and the marker write raises: no row;
    (2) the day's mark is found (W3) and the marker is written, dated 2026-03-01, the stored day;
    (3) an earlier marker day (2026-02-20) is already there: the found-mark derive keeps it.
    A W3 branch that writes no marker leaves (2) without a row and this goes RED."""
    table = _HonouringTable()
    real = job_worker._record_basis_change_once

    async def _spy(_supabase: Any, **kw: Any) -> None:
        await real(table, **kw)

    key = ("alloc-1", MARKER_KIND)
    db = FakeDb()
    table.raises = RuntimeError("transient")
    first, _c, _m, _a, _w = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE), spy=_spy
    )
    assert first.outcome == DispatchOutcome.DONE
    assert (KEY, CLOSED_DAY) in db.marks and table.rows == {}

    table.raises = None
    second, _c2, _m2, _a2, _w2 = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE), spy=_spy
    )
    assert second.outcome == DispatchOutcome.DONE
    assert table.rows[key]["payload"] == {
        "rule": "bybit_btc_in_anchor", "from_mark_day": "2026-03-01"
    }

    table.rows[key]["payload"]["from_mark_day"] = "2026-02-20"
    third, _c3, _m3, _a3, _w3 = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE), spy=_spy
    )
    assert third.outcome == DispatchOutcome.DONE
    assert table.rows[key]["payload"]["from_mark_day"] == "2026-02-20"
    assert table.calls[-1] == {"on_conflict": "allocator_id,kind", "ignore_duplicates": True}


@pytest.mark.asyncio
async def test_a_binance_mark_writes_no_marker() -> None:
    """P-13: the rule is Bybit's. A USDT-only Binance derive stores its mark (1000.0 wallet + 25.0 open
    profit = 1025.0) and dates nothing."""
    db = FakeDb()
    result, capture, _combine = await _derive(db, _binance(), venue="binance")

    assert result.outcome == DispatchOutcome.DONE
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == 1025.0
    assert _marker_upserts(capture) == []


@pytest.mark.asyncio
async def test_a_stored_row_that_wins_the_race_is_never_rewritten() -> None:
    """T-301-18, P-7: the stored row is the authority. A row for 2026-03-01 written by another derive
    AFTER this one's pre-read (the pre-read is patched to miss it) is met by the write-once insert: the
    stored figures stay 158000.0 / 11000.0 (the old rule's shape) and key_inputs carries THEM, not this
    derive's 159000.0 / 9000.0. A write that updates instead of ignoring the conflict overwrites the row
    and this goes RED."""
    donor = FakeDb()
    await _run(donor, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE))
    raced = dict(donor.marks[(KEY, CLOSED_DAY)])
    raced["nav_usd"], raced["open_pnl_usd"] = 158000.0, 11000.0

    db = FakeDb()
    db.marks[(KEY, CLOSED_DAY)] = dict(raced)
    with patch("services.job_worker.read_stored_mark", new=MagicMock(return_value=None)):
        result, capture, _combine, _anchor, _writer = await _run(
            db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE)
        )

    assert result.outcome == DispatchOutcome.DONE
    assert db.marks[(KEY, CLOSED_DAY)] == raced
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == 158000.0
    assert db.marks[(KEY, CLOSED_DAY)]["open_pnl_usd"] == 11000.0
    nav_mark = _key_inputs(capture)["nav_mark"]
    assert nav_mark["nav_usd"] == 158000.0 and nav_mark["open_pnl_usd"] == 11000.0


@pytest.mark.asyncio
async def test_the_first_mark_holding_btc_freezes_its_base_at_the_unweighted_wallet() -> None:
    """Phase 300 base (G10): ``_realized_era_frozen_at_first_mark`` freezes the realized era at the first
    stored mark's ``nav_usd - open_pnl_usd``. That must be Bybit's UNWEIGHTED wallet, 159000.0 - 9000.0
    = 150000.0 (25000 + 2.5 x 50000.0 of coin-row value), not the collateral-weighted
    ``totalWalletBalance`` of 147500.0, which would freeze the base 2500.0 low. The derive is fed a
    realized record dated before the mark day (2026-02-27), so the freeze takes its FROZEN branch (with
    no record there is no era to freeze and the live anchor, 149000.0, reaches the combine): the combine
    gets ``account_balance == 150000.0``. An open profit read as ``totalEquity - totalWalletBalance``
    (11500.0) gives 147500.0, a freeze that read the live anchor gives 149000.0, and either goes RED."""
    db = FakeDb()
    record = {
        "exchange": "", "symbol": "BTCUSDT", "side": "buy", "price": 10.0, "quantity": 1,
        "fee": 0, "fee_currency": "USDT", "timestamp": "2026-02-27T00:00:00+00:00",
        "order_type": "daily_pnl",
    }
    result, _capture, combine, anchor, _writer = await _run(
        db, _haircut_venue(), reader=AsyncMock(return_value=WITH_CLOSE),
        more_patches=[patch("services.job_worker.fetch_all_trades", new=AsyncMock(return_value=[record]))],
    )

    assert result.outcome == DispatchOutcome.DONE
    row = db.marks[(KEY, CLOSED_DAY)]
    assert row["nav_usd"] - row["open_pnl_usd"] == 150000.0
    assert row["nav_usd"] - row["open_pnl_usd"] != 147500.0
    assert anchor.results == [(149000.0, False, 0.0, False)]
    assert combine.call_args.kwargs["account_balance"] == 150000.0
    assert combine.call_args.kwargs["balance_error"] is False
    assert combine.call_args.kwargs["open_unrealized_usd"] == 0.0


@pytest.mark.asyncio
async def test_binance_with_btc_is_anchored_and_marked_like_bybit() -> None:
    """309 FLOWCARRY: a BTC deposit is a flow on Binance as on Bybit, so the coin is in the anchor, at
    the stored close (1000.0 USDT + 0.1 BTC x 49600.0 = 5960.0), and the mark restates its BTC leg at the same
    close before the two wallets are compared. The ticker is 2% off the close, far outside the 0.5%
    tolerance: compared at the ticker, the mark would refuse ``wallet_basis_mismatch`` for the price
    move since midnight. The stored NAV is the venue's own level, at the ticker."""
    db = FakeDb()
    anchor = _AnchorRecorder()
    reader = AsyncMock(return_value=WITH_CLOSE)
    ex = _binance(wallet={"USDT": 1000.0, "BTC": 0.1}, tickers={"BTC": 50600.0})
    result, capture, _combine = await _derive(
        db,
        ex,
        venue="binance",
        extra_patches=[
            patch("services.exchange.fetch_account_equity_and_upnl_usd", new=anchor),
            patch("services.benchmark.read_btc_closes", new=reader),
        ],
    )

    assert result.outcome == DispatchOutcome.DONE
    reader.assert_awaited()
    assert anchor.results == [(pytest.approx(5960.0), False, 0.0, False)]
    # 1000.0 + 0.1 x 50600.0 + 25.0 of open profit.
    assert db.marks[(KEY, CLOSED_DAY)]["nav_usd"] == pytest.approx(6085.0)
    assert db.marks[(KEY, CLOSED_DAY)]["open_pnl_usd"] == pytest.approx(25.0)
    assert _marker_upserts(capture) == []


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False], ids=["key-mode", "strategy-mode"])
@pytest.mark.parametrize(
    ("coin", "token"), [("BTC", "btc_close_missing"), ("EUR", "eur_rate_missing")]
)
async def test_binance_returns_are_never_built_on_an_anchor_without_its_coin(
    coin: str, token: str, key_mode: bool
) -> None:
    """309 FLOWCARRY, for BTC and for a euro balance alike: past the cutoff the close is still missing, so the anchor
    is the 1000.0 USDT alone while a deposit of the coin counts as a flow. Combining would build returns on a
    base without the coin. The job fails transient and stores no return and no mark, in either mode:
    Bybit's freeze at the first mark, which lets its key mode go on, does not exist for Binance.
    A key is named, so the book leaves it out by name and does not wait for it."""
    db = FakeDb()
    result, capture, combine = await _derive(
        db,
        _binance(wallet={"USDT": 1000.0, coin: 0.1}, tickers={"BTC": 50600.0}),
        venue="binance",
        now=T_CUTOFF,
        key_mode=key_mode,
        extra_patches=[
            patch("services.exchange.fetch_account_equity_and_upnl_usd", new=_AnchorRecorder()),
            patch("services.benchmark.read_btc_closes", new=AsyncMock(return_value=WITHOUT_CLOSE)),
            patch("services.job_worker._land_latest_switch_close", new=AsyncMock()),
            patch(
                "services.fx_rates.read_eur_rates",
                new=AsyncMock(side_effect=lambda first, last: {last: None}),
            ),
        ],
    )

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    combine.assert_not_called()
    assert [u for u in capture["upserts"] if u[0] == "csv_daily_returns"] == []
    assert db.marks == {}
    named = [
        u[1]["payload"]["token"] for u in capture["upserts"] if _kind(u).startswith("read_incomplete:")
    ]
    assert named == ([token] if key_mode else [])
