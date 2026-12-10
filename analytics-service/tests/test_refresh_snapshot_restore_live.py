"""Phase 269 / DEBT-10 plan 06 - the refresh-snapshot restore, end to end on real SQL.

Plans 01 to 05 each proved their own layer against doubles or the throwaway pg-lane. Nothing else
runs the worker's restore against the REAL ``capture_refresh_snapshot`` / ``restore_refresh_snapshot``
over REAL PostgREST. This module does, on the local-stack lane (the migration is replayed there by
the D-F replay set).

SUBJECT (all real): the two SQL functions; the PostgREST transport and the service-role grants; the
``dispatch`` attach site that decides a hop-2 failure is final on a protected refresh; the live
marker re-read on the ``compute_jobs`` row; the restore RPC through ``db_execute``.

PATCHED, and why: ``services.analytics_runner.run_csv_strategy_analytics`` raises
``CsvInsufficientHistory`` (permanent, so final on attempt 1). The runner's own failure arms are
plan 04's subject and the restore runs after them by construction, so the runner is not what is
under test. ``main_worker``'s landed-mark gating (the hook runs only after the failed mark landed)
is plan 04's unit test, so this module awaits ``result.after_final_failure()`` directly instead of
driving the worker loop. ``services.job_worker.get_supabase`` hands out the lane's client.

SEQUENCE (own rows only, uuid-suffixed): seed a published strategy with known BEFORE values; capture
through the real RPC; overwrite the snapshotted set the way hop 1 would (four columns, the mtm and
cash payloads and ``computed_at``, plus a smoothed row that was ABSENT at capture); dispatch the
hop-2 job; await the hook; compare the state, column by column and row by row, to what was read
back right after seeding (never to a literal retyped here).

GATING: the lane is reached only through ``tests/live_db_dsn.py`` (``connect_live_db`` and
``resolve_lane_postgrest``) and the conftest ``live_db_dsn`` fixture. Without a lane the module
skips in local dev and FAILS under CI=true, by that helper's rule. This module reads no environment
variable, defines no live-client factory guard and imports no transport wrapper, so neither the
live-DB reach roster's env-gated census nor the transport factory pin moves.

Neuter that reddens the first test (recorded in the plan 06 SUMMARY): make ``_restore_hop1_writes``
return before its RPC.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator
from unittest.mock import AsyncMock

import psycopg
import pytest
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from supabase import create_client

from services.basis_series import (
    KIND_CASH_SETTLEMENT,
    KIND_MTM_DAILY_RETURNS,
    KIND_SMOOTHED_MTM,
)
from services.db import _force_http1
from services.job_failure import CsvInsufficientHistory
from services.job_worker import (
    CAPTURE_REFRESH_SNAPSHOT_RPC,
    LEDGER_REFRESH_SINGLE_KEY_SOURCE,
    REFRESH_SNAPSHOT_JOB_ID_KEY,
    DispatchOutcome,
    dispatch,
)
from tests.live_db_dsn import connect_live_db, resolve_lane_postgrest

_SNAPSHOT_COLUMNS = (
    "data_quality_flags",
    "metrics_json_by_basis",
    "series_completeness",
    "unit_segments",
)
# What the failed mark and the runner's protected stamp own: the restore must leave them alone.
_STAMP_COLUMNS = (
    "computation_status",
    "computed_at",
    "computing_started_at",
    "computation_error",
)
_KINDS = (KIND_MTM_DAILY_RETURNS, KIND_CASH_SETTLEMENT, KIND_SMOOTHED_MTM)


@pytest.fixture
def service_role_conn(live_db_dsn: str) -> Iterator[psycopg.Connection]:
    """psycopg connection (autocommit) against the local-stack lane; ``connect_live_db`` refuses
    anything that is not the lane before returning, so no write can reach TEST or production."""
    conn = connect_live_db(live_db_dsn, autocommit=True, row_factory=dict_row)
    try:
        yield conn
    finally:
        conn.close()


@pytest.fixture(autouse=True)
def _worker_uses_the_lane_client(monkeypatch: pytest.MonkeyPatch) -> Any:
    """The worker's ``get_supabase()`` answers with a lane client, and the runner raises a
    permanent failure so the real ``dispatch`` finalizes attempt 1 of 3. The client is left
    unwrapped on purpose: the transport census requires every module that wraps a lane client to
    define its own factory guard, and this module defines none."""
    url, key = resolve_lane_postgrest()
    client = _force_http1(create_client(url, key))
    monkeypatch.setattr("services.job_worker.get_supabase", lambda: client)
    monkeypatch.setattr(
        "services.analytics_runner.run_csv_strategy_analytics",
        AsyncMock(side_effect=CsvInsufficientHistory()),
    )
    return client


def _uuid() -> str:
    return str(uuid.uuid4())


def _seed_user(conn: psycopg.Connection) -> str:
    uid = _uuid()
    conn.execute(
        "INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (%s, %s, '{}'::jsonb)",
        (uid, f"phase-269-06-{uid[:8]}@quantalyze-test.invalid"),
    )
    return uid


def _seed_strategy(conn: psycopg.Connection, owner_uid: str) -> str:
    sid = _uuid()
    conn.execute(
        "INSERT INTO public.strategies (id, user_id, name, status, created_at) "
        "VALUES (%s, %s, %s, 'pending_review', now())",
        (sid, owner_uid, f"phase-269-06-{uuid.uuid4().hex[:8]}"),
    )
    return sid


def _seed_published_state(conn: psycopg.Connection, sid: str, tag: str) -> None:
    """The strategy as a protected refresh finds it: a complete analytics row carrying known
    values in the four snapshotted columns, plus the mtm and cash series rows. The smoothed row is
    deliberately ABSENT (it must be absent again after the restore)."""
    conn.execute(
        "INSERT INTO public.strategy_analytics ("
        "  strategy_id, computation_status, computed_at, data_quality_flags,"
        "  metrics_json_by_basis, series_completeness, unit_segments) "
        "VALUES (%s, 'complete', now() - interval '2 days', %s, %s, %s, %s)",
        (
            sid,
            Jsonb({"marker": f"before-flags-{tag}", "nested": {"a": [1, 2, 3]}}),
            Jsonb({"mark_to_market": {"marker": f"before-by-basis-{tag}"}}),
            "ledger_complete",
            Jsonb({"marker": f"before-units-{tag}", "segments": []}),
        ),
    )
    base = datetime(2026, 11, 1, 12, 0, 0, tzinfo=timezone.utc)
    for offset, kind in enumerate((KIND_MTM_DAILY_RETURNS, KIND_CASH_SETTLEMENT)):
        conn.execute(
            "INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at) "
            "VALUES (%s, %s, %s, %s)",
            (sid, kind, Jsonb({"marker": f"before-{kind}-{tag}", "rows": [[offset, 1.5]]}),
             base + timedelta(hours=offset)),
        )


def _simulate_hop1_overwrite(conn: psycopg.Connection, sid: str, tag: str) -> None:
    """What hop 1 and the runner's protected stamp leave behind before a final hop-2 failure."""
    conn.execute(
        "UPDATE public.strategy_analytics SET "
        "  data_quality_flags = %s, metrics_json_by_basis = %s, series_completeness = %s,"
        "  unit_segments = %s, computation_status = 'failed',"
        "  computation_error = 'protected stamp: the recompute failed (test)' "
        "WHERE strategy_id = %s",
        (
            Jsonb({"marker": f"AFTER-flags-{tag}"}),
            Jsonb({"mark_to_market": {"marker": f"AFTER-by-basis-{tag}"}}),
            "fill_derived_unproven",
            Jsonb({"marker": f"AFTER-units-{tag}"}),
            sid,
        ),
    )
    later = datetime(2026, 12, 9, 8, 0, 0, tzinfo=timezone.utc)
    for kind in (KIND_MTM_DAILY_RETURNS, KIND_CASH_SETTLEMENT):
        conn.execute(
            "UPDATE public.strategy_analytics_series SET payload = %s, computed_at = %s "
            "WHERE strategy_id = %s AND kind = %s",
            (Jsonb({"marker": f"AFTER-{kind}-{tag}"}), later, sid, kind),
        )
    conn.execute(
        "INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at) "
        "VALUES (%s, %s, %s, %s)",
        (sid, KIND_SMOOTHED_MTM, Jsonb({"marker": f"AFTER-{KIND_SMOOTHED_MTM}-{tag}"}), later),
    )


def _read_state(conn: psycopg.Connection, sid: str) -> dict[str, Any]:
    """Everything the restore may touch (and what it must not), keyed for exact comparison."""
    analytics = conn.execute(
        "SELECT " + ", ".join(_SNAPSHOT_COLUMNS + _STAMP_COLUMNS) + " "
        "FROM public.strategy_analytics WHERE strategy_id = %s",
        (sid,),
    ).fetchone()
    assert analytics is not None, "the seeded strategy_analytics row vanished"
    series: dict[str, tuple[Any, Any] | None] = {kind: None for kind in _KINDS}
    for row in conn.execute(
        "SELECT kind, payload, computed_at FROM public.strategy_analytics_series "
        "WHERE strategy_id = %s AND kind = ANY(%s)",
        (sid, list(_KINDS)),
    ).fetchall():
        series[row["kind"]] = (row["payload"], row["computed_at"])
    return {"analytics": analytics, "series": series}


def _insert_hop2_job(conn: psycopg.Connection, sid: str, chain_id: str) -> dict[str, Any]:
    """A running ``compute_analytics_from_csv`` row on its first attempt, carrying the single-key
    refresh marker, a published ``publish_status`` and the chain id, read back as the claim's
    ``RETURNING *`` would hand it to ``dispatch`` (``to_jsonb``: strings, not python objects)."""
    job_id = _uuid()
    conn.execute(
        "INSERT INTO public.compute_jobs ("
        "  id, strategy_id, kind, status, attempts, max_attempts, claimed_at, claimed_by,"
        "  claim_token, metadata) "
        "VALUES (%s, %s, 'compute_analytics_from_csv', 'running', 1, 3, now(),"
        "        'phase-269-06-live-test', gen_random_uuid(), %s)",
        (
            job_id,
            sid,
            Jsonb({
                "source": LEDGER_REFRESH_SINGLE_KEY_SOURCE,
                "publish_status": "complete",
                REFRESH_SNAPSHOT_JOB_ID_KEY: chain_id,
            }),
        ),
    )
    row = conn.execute(
        "SELECT to_jsonb(cj) AS job FROM public.compute_jobs cj WHERE cj.id = %s", (job_id,)
    ).fetchone()
    assert row is not None
    return row["job"]


def _cleanup(conn: psycopg.Connection, *, uid: str, sid: str) -> None:
    """FK-safe teardown scoped to this test's ids (``sid`` is empty when seeding failed early)."""
    if sid:
        conn.execute("DELETE FROM public.strategy_refresh_snapshots WHERE strategy_id = %s", (sid,))
        conn.execute("DELETE FROM public.strategy_analytics_series WHERE strategy_id = %s", (sid,))
        conn.execute("DELETE FROM public.strategy_analytics WHERE strategy_id = %s", (sid,))
        conn.execute("DELETE FROM public.compute_jobs WHERE strategy_id = %s", (sid,))
        conn.execute("DELETE FROM public.strategies WHERE id = %s", (sid,))
    conn.execute("DELETE FROM auth.users WHERE id = %s", (uid,))


def _capture_through_postgrest(client: Any, sid: str, chain_id: str) -> object:
    return (
        client.rpc(CAPTURE_REFRESH_SNAPSHOT_RPC, {"p_strategy_id": sid, "p_chain_job_id": chain_id})
        .execute()
        .data
    )


async def _prepare(
    conn: psycopg.Connection, client: Any, sid: str
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Seed the published state, capture, overwrite, dispatch. Returns (BEFORE, hop-2 job,
    {"result": the dispatch result, "pre_hook": the state just before the hook})."""
    tag = sid[:8]
    _seed_published_state(conn, sid, tag)
    before = _read_state(conn, sid)

    chain_id = _uuid()
    assert _capture_through_postgrest(client, sid, chain_id) == "captured", (
        "the real capture RPC did not answer 'captured' for a strategy with no snapshot"
    )
    _simulate_hop1_overwrite(conn, sid, tag)
    after_overwrite = _read_state(conn, sid)
    assert after_overwrite["analytics"]["data_quality_flags"] != before["analytics"]["data_quality_flags"], (
        "the simulated hop-1 overwrite changed nothing: the test could not tell a restore from a no-op"
    )

    job = _insert_hop2_job(conn, sid, chain_id)
    result = await dispatch(job)
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent", (
        f"the patched runner's CsvInsufficientHistory must reach the queue as permanent, "
        f"got {result.error_kind!r}"
    )
    assert result.after_final_failure is not None, (
        "a permanent hop-2 failure on a protected refresh carried no restore hook"
    )
    # main_worker runs the hook only after the failed mark LANDED, so land it here with the real
    # RPC. A hop-2 row left 'running' is an in-flight series writer to the restore, which then
    # (correctly) answers 'superseded'.
    conn.execute(
        "SELECT public.mark_compute_job_failed(%s, %s, 'permanent', %s)",
        (job["id"], result.error_message or "phase-269 live test", job["claim_token"]),
    )
    status = conn.execute(
        "SELECT status FROM public.compute_jobs WHERE id = %s", (job["id"],)
    ).fetchone()
    assert status is not None and status["status"] == "failed_final", (
        f"the failed mark did not land as failed_final: {status!r}"
    )
    return before, job, {"result": result, "pre_hook": _read_state(conn, sid)}


async def test_a_final_hop2_failure_restores_hop1_writes_on_real_sql(
    service_role_conn: psycopg.Connection, _worker_uses_the_lane_client: Any
) -> None:
    """DEBT-10 criteria 1 and 3, end to end: after the hook, the four columns and all three series
    kinds equal their capture-time state, including the smoothed kind that was ABSENT at capture and
    PRESENT after the overwrite, and the stamp columns the failed mark owns did not move."""
    conn = service_role_conn
    uid = _seed_user(conn)
    sid = ""
    try:
        sid = _seed_strategy(conn, uid)
        before, _job, ctx = await _prepare(conn, _worker_uses_the_lane_client, sid)
        await ctx["result"].after_final_failure()
        after = _read_state(conn, sid)

        for column in _SNAPSHOT_COLUMNS:
            assert after["analytics"][column] == before["analytics"][column], (
                f"strategy_analytics.{column} was not restored to its capture-time value"
            )
        for kind in (KIND_MTM_DAILY_RETURNS, KIND_CASH_SETTLEMENT):
            assert after["series"][kind] == before["series"][kind], (
                f"series kind {kind}: payload or computed_at differs from capture time"
            )
        assert before["series"][KIND_SMOOTHED_MTM] is None  # the premise of the next assertion
        assert after["series"][KIND_SMOOTHED_MTM] is None, (
            "a smoothed row that was absent at capture survived the restore"
        )
        for column in _STAMP_COLUMNS:
            assert after["analytics"][column] == ctx["pre_hook"]["analytics"][column], (
                f"strategy_analytics.{column} moved during the restore; the failed mark and the "
                "runner's protected stamp own it"
            )
    finally:
        _cleanup(conn, uid=uid, sid=sid)


async def test_a_retracted_marker_leaves_the_overwritten_state_in_place(
    service_role_conn: psycopg.Connection, _worker_uses_the_lane_client: Any
) -> None:
    """No live marker, no restore: a resync absorbed by the enqueue dedup retracts the marker on the
    live job row after the claim. The hook re-reads the row, finds none, and writes nothing, even
    though the claim-time metadata it was built from still carries the marker."""
    conn = service_role_conn
    uid = _seed_user(conn)
    sid = ""
    try:
        sid = _seed_strategy(conn, uid)
        _before, job, ctx = await _prepare(conn, _worker_uses_the_lane_client, sid)
        conn.execute(
            "UPDATE public.compute_jobs SET metadata = metadata - 'source' WHERE id = %s",
            (job["id"],),
        )
        await ctx["result"].after_final_failure()
        after = _read_state(conn, sid)

        assert after == ctx["pre_hook"], (
            "the restore ran although the marker was retracted on the live job row"
        )
        assert after["series"][KIND_SMOOTHED_MTM] is not None, (
            "the overwritten smoothed row is gone: the restore deleted series rows without a live marker"
        )
    finally:
        _cleanup(conn, uid=uid, sid=sid)
