"""The two Sentry cron monitors (Phase 306, D-25 to D-27).

The real SDK and the real redaction hook run here; only the network is replaced, so a
check-in the SDK would drop or reshape fails these tests.
"""

from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import MagicMock

import pytest
import sentry_sdk
from fastapi import HTTPException
from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import Transport

from routers import cron as cron_mod
from sentry_init import _redact_before_send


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
