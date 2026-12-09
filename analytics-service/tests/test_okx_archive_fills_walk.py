"""Phase 272 VROB-01: the quarter walk, chain and job on ONE shared fake database.

WHAT THIS PROTECTS. An OKX account whose track record needs more than ``MAX_FILLS_QUARTERS`` (4)
archive quarters must complete WITHOUT an operator. One job reads at most four quarters and names the
older ones it left out in ``info.over_cap_quarters``; before Phase 272 the chain then held a 14-day
cooldown and its next read re-derived and re-read the same newest four, so the older quarters were
reached only by hand. The walk makes the next day's chained read take exactly the quarters the previous
read left (the cursor), one step per account per UTC day, each step inside the apply budget one job may
already spend. The arm below drives the REAL ``chain_okx_archive_fills`` and the REAL job dispatch
against one fake database, so the chain's verdict and the job's cursor read are tested together: a
chain that enqueued but a job that re-read the newest four would not complete the history, and neither
half alone shows it.

THE TWO CLOCKS (RESEARCH P10). The chain reads ``services.exchange._now_ms``; the job reads
``okx_archive_job._wall_ms`` and ``okx_archive_job._utc_today``. A test that moved only one of them
would have the chain think it is the next day while the job thought it was the same day (or the
reverse), so ``_set_clocks`` pins all three together at every step.

All ids and amounts are invented.
"""
from __future__ import annotations

import csv
import io
from datetime import date
from typing import Any

import pytest

from services import exchange as exchange_module
from services import okx_archive_job
from services.job_worker import DispatchOutcome, dispatch
from services.okx_archive_classify import MIN_CHAINED_PAIRS
from services.okx_archive_fills import FILLS_MAX_APPLIES_PER_QUARTER, MAX_FILLS_QUARTERS
from services.okx_archive_fills_chain import chain_okx_archive_fills
from tests import _okx_archive_fills_fakes as fk
from tests import _okx_archive_fills_fixtures as fx
from tests._okx_archive_fills_fakes import World

DAY_MS = 86_400_000
#: The strategy's first daily return: 2025-07-15, which makes 2025-Q3 the oldest of FIVE derived
#: quarters (2025-Q3 .. 2026-Q3) at the fixtures' clock, one more than one job may read.
ANCHOR_DAY = "2025-07-15"
CHAIN_KEY = {"id": fk.KEY_ID, "exchange": "okx", "venue_account_id": "U1"}
#: The id of the one trade bill in the 2025-Q3 file below; no fixture uses it.
OLD_TRADE_ID = "880200001"
APPLY_BUDGET = MAX_FILLS_QUARTERS * FILLS_MAX_APPLIES_PER_QUARTER


@pytest.fixture(autouse=True)
def _no_raw_data(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(exchange_module, "_STORE_FULL_RAW_DATA", False)


def _set_clocks(monkeypatch: pytest.MonkeyPatch, now_ms: int, today: date) -> None:
    """The chain's clock and both of the job's clocks, together."""
    monkeypatch.setattr(exchange_module, "_now_ms", lambda: now_ms)
    monkeypatch.setattr(okx_archive_job, "_wall_ms", lambda: now_ms)
    monkeypatch.setattr(okx_archive_job, "_utc_today", lambda: today)


_HEADER = (
    "instType,billId,subType,ts,balChg,posBalChg,bal,posBal,sz,px,ccy,pnl,fee,mgnMode,"
    "instId,ordId,execType,interest,tag,fillTime,tradeId,clOrdId,fillIdxPx,fillMarkPx,"
    "fillPxVol,fillPxUsd,fillMarkVol,fillFwdPx\n"
)


def _funding(bill: str, ts: int, chg: str, bal: str) -> str:
    return f"SWAP,{bill},173,{ts},{chg},0,{bal},0,,,USDT,{chg},0,cross,ETH-USDT-SWAP,,,,,,,,,,,,,\n"


def _q3_2025_file() -> bytes:
    """A 2025-Q3 file whose bills chain (``bal`` = previous ``bal`` + ``balChg``) in ONE currency,
    with ``MIN_CHAINED_PAIRS + 1`` bills so a single-quarter read clears the ``too_few_pairs`` floor.
    The middle bill is a mappable trade bill (the fixture's own template row, re-celled) dated
    2025-08-20, more than two days after the 2025-07-15 anchor, so the step-2 write is not vacuous and
    the earliest stored fill never reaches the anchor (the chain would otherwise stop at
    ``fills_reach_anchor`` before it reaches the cooldown rule)."""
    reader = list(csv.reader(io.StringIO(fx.FILLS_Q3_PATH.read_text())))
    header = reader[0]
    col = header.index
    template = next(r for r in reader[1:] if r[col("subType")] == "1")
    ts = 1755648000123  # 2025-08-20T00:00:00.123Z
    trade = list(template)
    trade[col("billId")] = "900100002"
    trade[col("ts")] = str(ts)
    trade[col("balChg")] = "-0.45"
    trade[col("bal")] = "4999.55"
    trade[col("sz")] = "3"
    trade[col("px")] = "3000.5"
    trade[col("pnl")] = "0"
    trade[col("fee")] = "-0.45"
    trade[col("ordId")] = "770200001"
    trade[col("fillTime")] = str(ts - 1)
    trade[col("tradeId")] = OLD_TRADE_ID
    trade_line = io.StringIO()
    csv.writer(trade_line, lineterminator="\n").writerow(trade)
    bills = (
        # 2025-07-20T00:00:00Z, 2025-09-10T00:00:00Z
        _funding("900100001", 1752969600000, "-1.00", "5000.00")
        + trade_line.getvalue()
        + _funding("900100003", 1757462400000, "2.00", "5001.55")
    )
    assert bills.count("\n") >= MIN_CHAINED_PAIRS + 1
    return (_HEADER + bills).encode()


def _world(monkeypatch: pytest.MonkeyPatch) -> World:
    world = fk.install(
        monkeypatch,
        keys=[fk.key()],
        strategies=[fk.strategy()],
        daily_returns=[{"strategy_id": fk.STRATEGY_ID, "date": ANCHOR_DAY}],
        trades=[
            fx.stored_row(t, strategy_id=fk.STRATEGY_ID)
            for t in (*fx.TRADE_IDS_RECONCILE_WINDOW, fx.TRADE_IDS_WRITE_WINDOW[0])
        ],
        now_ms=fx.NOW_MS,
        today=date(2026, 11, 27),
    )
    # The funding-only 2025Q4 and 2026Q1 files of test_okx_archive_fills_apply's
    # test_unread_spans_are_named_in_apply (copied, not imported from another test module).
    files = {
        "2025Q4": _HEADER
        + _funding("900000001", 1759622400000, "-1.00", "4000.00")
        + _funding("900000002", 1762300800000, "2.00", "4002.00"),
        "2026Q1": _HEADER
        + _funding("900000011", 1767571200000, "-2.00", "4000.00")
        + _funding("900000012", 1770249600000, "1000.00", "5000.00"),
    }
    for tag, text in files.items():
        world.csv_by_quarter[tag] = text.encode()
    world.csv_by_quarter["2025Q3"] = _q3_2025_file()
    return world


def _materialize(
    world: World, job_id: str, created_ms: int, updated_ms: int
) -> None:
    """The finished step as the database holds it: a ``done`` row whose ``metadata.member_progress``
    is the result block the job wrote last."""
    assert world.supabase is not None
    world.supabase.tables["compute_jobs"].append(
        {
            "id": job_id,
            "kind": "okx_archive_rebuild",
            "api_key_id": fk.KEY_ID,
            "status": "done",
            "last_error": None,
            "created_at": fk.created_at(created_ms),
            "updated_at": fk.created_at(updated_ms),
            "metadata": {"mode": "fills_apply", "member_progress": world.last_result()},
        }
    )


def _enqueues(world: World) -> list[dict[str, Any]]:
    assert world.supabase is not None
    return [p for n, p in world.supabase.rpcs if n == "enqueue_compute_job"]


def _tags(result: dict[str, Any]) -> list[str]:
    return [f"{q['year']}-{q['quarter']}" for q in result["quarters"]]


@pytest.mark.asyncio
async def test_W14_five_quarter_history_completes_across_two_reads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Why this matters: a strategy whose history needs five archive quarters must complete without
    an operator (ROADMAP Phase 272 success criterion 1). Step 1 reads the newest four and names the
    oldest as over the cap; the NEXT UTC day the chain enqueues again and the job reads exactly that
    quarter; the day after that the walk is finished and the 14-day cooldown holds."""
    world = _world(monkeypatch)
    assert world.supabase is not None
    t1 = fx.NOW_MS
    _set_clocks(monkeypatch, t1, date(2026, 11, 27))

    # ---- step 1: a fresh read.
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "enqueued"
    enqueues = _enqueues(world)
    assert len(enqueues) == 1
    assert enqueues[0]["p_metadata"] == {"mode": "fills_apply"}
    applies_before = world.calls_of(fk.APPLY)
    outcome = await dispatch(fk.job({"mode": "fills_apply"}, created_at_ms=t1))
    assert outcome.outcome == DispatchOutcome.DONE, outcome.error_message
    step1 = world.last_result()
    assert _tags(step1) == ["2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"]
    assert step1["info"]["over_cap_quarters"] == ["2025-Q3"]
    assert step1["info"]["outcome"] == "applied"
    assert step1["info"]["walk"] == "fresh"
    assert world.calls_of(fk.APPLY) - applies_before <= APPLY_BUDGET
    _materialize(world, "job-1", t1, t1 + 5 * 60_000)

    # ---- the same UTC day: the spend guard holds the chain.
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "cooldown"
    assert len(_enqueues(world)) == 1

    # ---- step 2: the next UTC day, ALL clocks moved.
    t2 = t1 + DAY_MS
    _set_clocks(monkeypatch, t2, date(2026, 11, 28))
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "enqueued"
    assert len(_enqueues(world)) == 2
    assert _enqueues(world)[1]["p_metadata"] == {"mode": "fills_apply"}
    applies_before = world.calls_of(fk.APPLY)
    job2 = {**fk.job({"mode": "fills_apply"}, created_at_ms=t2), "id": "job-2"}
    outcome = await dispatch(job2)
    assert outcome.outcome == DispatchOutcome.DONE, outcome.error_message
    step2 = world.last_result()
    assert _tags(step2) == ["2025-Q3"]
    assert step2["info"]["over_cap_quarters"] == []
    assert step2["info"]["outcome"] == "applied"
    assert step2["info"]["walk"] == "continued"
    assert world.calls_of(fk.APPLY) - applies_before <= APPLY_BUDGET
    # The quarter the walk reached was WRITTEN, not just read.
    assert world.supabase is not None
    assert any(
        r.get("exchange_fill_id") == OLD_TRADE_ID and r.get("strategy_id") == fk.STRATEGY_ID
        for r in world.supabase.tables["trades"]
    )

    # Five quarters, each read exactly once across the two steps.
    assert sorted(_tags(step1) + _tags(step2)) == [
        "2025-Q3", "2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"
    ]
    assert len(world.downloads) == 5

    # ---- a finished walk: the 14-day cooldown holds.
    _materialize(world, "job-2", t2, t2 + 5 * 60_000)
    t3 = t2 + DAY_MS
    _set_clocks(monkeypatch, t3, date(2026, 11, 29))
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "cooldown"
    assert len(_enqueues(world)) == 2


@pytest.mark.asyncio
async def test_WR02_a_reclaimed_step_keeps_the_plan_it_started_with(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Why this matters: a fills job is claimed many times (it defers while OKX builds the file) and
    ``_prepare`` runs on every claim. If every claim re-read the walk cursor, a predecessor row that
    left the 14-day window between two claims would flip a walk step into a fresh read of the newest
    four quarters, and the new quarters would start at 0 applies: one job could then spend past the
    budget the walk's per-day bound is built on. The job takes its plan from its own stored result
    block on a re-claim, so the cursor is read once, on the first claim."""
    world = _world(monkeypatch)
    assert world.supabase is not None
    t1 = fx.NOW_MS
    _set_clocks(monkeypatch, t1, date(2026, 11, 27))
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "enqueued"
    step1 = await dispatch(fk.job({"mode": "fills_apply"}, created_at_ms=t1))
    assert step1.outcome == DispatchOutcome.DONE, step1.error_message
    _materialize(world, "job-1", t1, t1 + 5 * 60_000)

    # ---- step 2, first claim: OKX has no file for 2025-Q3, so the job applies once and defers.
    t2 = t1 + DAY_MS
    _set_clocks(monkeypatch, t2, date(2026, 11, 28))
    assert await chain_okx_archive_fills(world.supabase, CHAIN_KEY, fk.STRATEGY_ID) == "enqueued"
    applies_before = world.calls_of(fk.APPLY)
    default_status = world.answers[fk.STATUS]
    world.answers[fk.STATUS] = fk.no_entry()
    job2 = {**fk.job({"mode": "fills_apply"}, created_at_ms=t2), "id": "job-2"}
    first = await dispatch(job2)
    assert first.outcome == DispatchOutcome.DEFERRED, first.error_message
    assert _tags(world.last_result()) == ["2025-Q3"]
    assert world.last_result()["info"]["walk"] == "continued"

    # ---- the predecessor leaves the 14-day window before the job is claimed again.
    world.supabase.tables["compute_jobs"][:] = [
        r for r in world.supabase.tables["compute_jobs"] if r["id"] != "job-1"
    ]
    world.answers[fk.STATUS] = default_status
    second = await dispatch(world.reclaim(job2))

    assert second.outcome == DispatchOutcome.DONE, second.error_message
    result = world.last_result()
    assert _tags(result) == ["2025-Q3"], "the re-claim must not switch to a fresh read"
    assert result["info"]["walk"] == "continued"
    assert world.calls_of(fk.APPLY) - applies_before <= APPLY_BUDGET
