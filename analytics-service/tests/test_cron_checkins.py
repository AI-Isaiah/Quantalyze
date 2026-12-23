"""The two Sentry cron monitors (Phase 306, D-25 to D-27).

The real SDK and the real redaction hook run here; only the network is replaced, so a
check-in the SDK would drop or reshape fails these tests.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import MagicMock

import pytest
import sentry_sdk
from fastapi import HTTPException
from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import Transport

from routers import cron as cron_mod
from sentry_init import _redact_before_send
from services import cron_checkins


@pytest.fixture
def check_ins(monkeypatch: pytest.MonkeyPatch):
    """The payload of every check-in that would leave the process, in order."""
    sent: list[dict[str, Any]] = []

    class _Transport(Transport):
        def capture_envelope(self, envelope: Envelope) -> None:
            sent.extend(
                item.payload.json for item in envelope.items if item.type == "check_in"
            )

    before = sentry_sdk.get_global_scope().client
    sentry_sdk.init(
        dsn="https://public@o0.ingest.sentry.io/0",
        transport=_Transport,
        before_send=_redact_before_send,
        environment="production",
    )
    try:
        yield sent
    finally:
        sentry_sdk.get_client().close(timeout=2.0)
        sentry_sdk.get_global_scope().set_client(before)


@pytest.fixture(autouse=True)
def heartbeat_rows(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """The heartbeat rows a run writes; no test here reaches a database."""
    stored: list[dict[str, Any]] = []
    client = MagicMock()

    def _insert(payload: dict[str, Any]) -> MagicMock:
        stored.append(payload)
        query = MagicMock()
        query.execute.return_value = MagicMock(data=[payload])
        return query

    client.table.return_value.insert.side_effect = _insert
    monkeypatch.setattr(cron_mod, "get_supabase", lambda: client)
    return stored


_GOOD_REPLY = {"total_keys": 1, "synced": 1, "failed": 0, "deferred": 0}


async def test_tracer_a_finished_cron_sync_run_sends_in_progress_and_then_ok(
    check_ins, heartbeat_rows
) -> None:
    seen_during_run: list[str] = []

    async def _run() -> dict[str, Any]:
        seen_during_run.extend(c["status"] for c in check_ins)
        return _GOOD_REPLY

    assert await cron_mod._heartbeat_cron_sync(_run)() is _GOOD_REPLY

    assert seen_during_run == ["in_progress"], "the start is reported before the work"
    assert [c["status"] for c in check_ins] == ["in_progress", "ok"]
    assert check_ins[0]["check_in_id"] == check_ins[1]["check_in_id"]
    for check_in in check_ins:
        assert check_in["monitor_slug"] == "cron-sync"
        assert check_in["environment"] == "production"
        assert check_in["monitor_config"] == {
            "schedule": {"type": "crontab", "value": "10 0 * * *"},
            "timezone": "UTC",
            "checkin_margin": 30,
            "max_runtime": 60,
            "failure_issue_threshold": 1,
            "recovery_threshold": 1,
        }
    assert len(heartbeat_rows) == 1


async def test_the_real_route_checks_in_as_an_error_when_it_cannot_start(
    check_ins, monkeypatch: pytest.MonkeyPatch
) -> None:
    def _no_kek() -> bytes:
        raise RuntimeError("no key")

    monkeypatch.setattr(cron_mod, "get_kek", _no_kek)
    with pytest.raises(HTTPException) as caught:
        await cron_mod.cron_sync()

    assert caught.value.status_code == 500
    assert [c["status"] for c in check_ins] == ["in_progress", "error"]


@pytest.mark.parametrize(
    "error",
    [
        HTTPException(status_code=500, detail="fixture"),
        ValueError("private text"),
        asyncio.CancelledError(),
    ],
    ids=["http", "unexpected", "cancelled"],
)
async def test_an_aborted_run_sends_error_and_reraises_the_same_exception(
    check_ins, heartbeat_rows, error: BaseException
) -> None:
    async def _run() -> dict[str, Any]:
        raise error

    with pytest.raises(type(error)) as caught:
        await cron_mod._heartbeat_cron_sync(_run)()

    assert caught.value is error
    assert [c["status"] for c in check_ins] == ["in_progress", "error"]
    assert "private text" not in str(check_ins)
    assert [r["status"] for r in heartbeat_rows] == ["error"]


async def test_a_run_whose_keys_failed_sends_ok(check_ins, heartbeat_rows) -> None:
    """The monitor answers "did it run"; failing keys have their own alert."""

    async def _run() -> dict[str, Any]:
        return {"total_keys": 2, "synced": 0, "failed": 2, "deferred": 0}

    await cron_mod._heartbeat_cron_sync(_run)()

    assert [r["status"] for r in heartbeat_rows] == ["error"], "the fixture must be a bad run"
    assert [c["status"] for c in check_ins] == ["in_progress", "ok"]


async def test_two_overlapping_runs_keep_their_own_check_in_ids(check_ins) -> None:
    first_may_end = asyncio.Event()

    async def _first() -> dict[str, Any]:
        await first_may_end.wait()
        raise ValueError("fixture")

    async def _second() -> dict[str, Any]:
        return _GOOD_REPLY

    first = asyncio.create_task(cron_mod._heartbeat_cron_sync(_first)())
    await asyncio.sleep(0)
    await cron_mod._heartbeat_cron_sync(_second)()
    first_may_end.set()
    with pytest.raises(ValueError):
        await first

    by_id: dict[str, list[str]] = {}
    for check_in in check_ins:
        by_id.setdefault(check_in["check_in_id"], []).append(check_in["status"])
    assert list(by_id.values()) == [["in_progress", "error"], ["in_progress", "ok"]]


async def test_without_a_sentry_client_the_run_and_its_reply_are_unchanged(
    heartbeat_rows,
) -> None:
    before = sentry_sdk.get_global_scope().client
    sentry_sdk.get_global_scope().set_client(None)
    try:
        assert not sentry_sdk.get_client().is_active()

        async def _run() -> dict[str, Any]:
            return _GOOD_REPLY

        assert await cron_mod._heartbeat_cron_sync(_run)() is _GOOD_REPLY
    finally:
        sentry_sdk.get_global_scope().set_client(before)

    assert [r["status"] for r in heartbeat_rows] == ["ok"]


# ---------------------------------------------------------------- the hourly staleness check


def _minutes_ago(minutes: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


class _CronRuns:
    """The newest matching ``cron_runs`` row, or a read that fails."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []
        self.error: Exception | None = None
        self.query = MagicMock()
        self.query.execute.side_effect = self._execute
        for step in ("select", "eq", "order", "limit"):
            getattr(self.query, step).return_value = self.query

    def table(self, name: str) -> MagicMock:
        assert name == "cron_runs"
        return self.query

    def _execute(self) -> MagicMock:
        if self.error is not None:
            raise self.error
        return MagicMock(data=self.rows)


@pytest.fixture
def cron_runs(monkeypatch: pytest.MonkeyPatch) -> _CronRuns:
    table = _CronRuns()
    monkeypatch.setattr(cron_checkins, "get_supabase", lambda: table)
    monkeypatch.setattr(cron_checkins, "_last_sent", None)
    return table


async def test_a_new_row_sends_one_ok_check_in_and_the_next_ticks_send_none(
    check_ins, cron_runs
) -> None:
    cron_runs.rows = [{"started_at": _minutes_ago(1)}]

    assert [await cron_checkins.check_in_ops_staleness() for _ in range(3)] == [
        True,
        False,
        False,
    ]

    assert len(check_ins) == 1
    assert check_ins[0]["monitor_slug"] == "ops-staleness-check"
    assert check_ins[0]["status"] == "ok"
    assert check_ins[0]["environment"] == "production"
    assert check_ins[0]["monitor_config"] == {
        "schedule": {"type": "crontab", "value": "40 * * * *"},
        "timezone": "UTC",
        "checkin_margin": 30,
        "failure_issue_threshold": 2,
        "recovery_threshold": 1,
    }
    cron_runs.query.eq.assert_called_with("cron_name", "ops_staleness_check")
    cron_runs.query.order.assert_called_with("started_at", desc=True)
    cron_runs.query.limit.assert_called_with(1)


async def test_the_next_hours_row_sends_the_next_check_in(check_ins, cron_runs) -> None:
    cron_runs.rows = [{"started_at": _minutes_ago(59)}]
    assert await cron_checkins.check_in_ops_staleness() is True
    cron_runs.rows = [{"started_at": _minutes_ago(0)}]
    assert await cron_checkins.check_in_ops_staleness() is True

    assert [c["status"] for c in check_ins] == ["ok", "ok"]
    assert check_ins[0]["check_in_id"] != check_ins[1]["check_in_id"]


@pytest.mark.parametrize(
    "found",
    [
        [{"started_at": _minutes_ago(61)}],
        [],
        [{"started_at": None}],
        [{"started_at": "soon"}],
        [{}],
    ],
    ids=["over-one-hour", "no-row", "null-time", "bad-time", "no-time"],
)
async def test_a_row_over_one_hour_old_or_no_readable_row_sends_none(
    check_ins, cron_runs, found: list[dict[str, Any]]
) -> None:
    """An ok for a check that did not run would hide the outage this monitor is for."""
    cron_runs.rows = found
    assert await cron_checkins.check_in_ops_staleness() is False
    assert check_ins == []


async def test_a_row_with_status_error_is_still_an_ok_check_in(
    check_ins, cron_runs
) -> None:
    """Such a row means the check ran and found something stale."""
    cron_runs.rows = [{"started_at": _minutes_ago(1), "status": "error"}]
    assert await cron_checkins.check_in_ops_staleness() is True
    assert [c["status"] for c in check_ins] == ["ok"]
    cron_runs.query.select.assert_called_with("started_at")


@pytest.mark.parametrize("fault", ["database-error", "timeout"])
async def test_a_failed_read_sends_none_and_the_row_is_sent_on_a_later_tick(
    check_ins, cron_runs, monkeypatch: pytest.MonkeyPatch, caplog, fault: str
) -> None:
    cron_runs.rows = [{"started_at": _minutes_ago(1)}]
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.cron_checkins")

    with monkeypatch.context() as broken:
        if fault == "timeout":

            async def _hang(_fn: Any) -> Any:
                await asyncio.sleep(30)

            broken.setattr(cron_checkins, "db_execute", _hang)
            broken.setattr(cron_checkins, "_READ_TIMEOUT_S", 0.01)
        else:
            cron_runs.error = RuntimeError("private database text")
        assert await cron_checkins.check_in_ops_staleness() is False
    assert check_ins == []
    expected = "TimeoutError" if fault == "timeout" else "RuntimeError"
    assert [(r.levelname, expected in r.getMessage()) for r in caplog.records] == [
        ("WARNING", True)
    ]
    assert "private database text" not in caplog.text

    cron_runs.error = None
    assert await cron_checkins.check_in_ops_staleness() is True
    assert [c["status"] for c in check_ins] == ["ok"]
