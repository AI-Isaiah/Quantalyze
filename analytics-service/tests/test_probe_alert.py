"""POST /api/probe-alert (Phase 310): a new probe finding reaches the founder once.

The caller (`scripts/probe-alert.mjs`) records a finding as alerted only on a 200, so
the status is the contract: 200 must mean Sentry took the event, and anything else
must not be a 200, or the finding is never sent again.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from routers import cron as cron_mod
from services import ops_alert
from tests.app_factory import build_test_app

_RUN = "https://github.com/example/repo/actions/runs/123456789"


class _Channel:
    def __init__(self) -> None:
        self.answer = True
        self.tags: list[dict[str, str]] = []
        self.messages: list[str] = []

    async def confirmed(self, _event_id: str, _timeout: float) -> bool:
        return self.answer


@pytest.fixture
def channel(monkeypatch: pytest.MonkeyPatch):
    ops_alert._reset_ops_alert_for_tests()
    chan = _Channel()

    def capture(message: str, **_kw: Any) -> str:
        chan.messages.append(message)
        return "synthetic-event-id"

    def new_scope() -> MagicMock:
        tags: dict[str, str] = {}
        chan.tags.append(tags)
        scope = MagicMock()
        scope.set_tag.side_effect = tags.__setitem__
        scope.__enter__.return_value = scope
        return scope

    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", chan.confirmed)
    monkeypatch.setattr(ops_alert.sentry_sdk, "capture_message", capture)
    monkeypatch.setattr(ops_alert.sentry_sdk, "new_scope", new_scope)
    yield chan
    ops_alert._reset_ops_alert_for_tests()


@pytest.fixture
def client(channel: _Channel) -> TestClient:
    return TestClient(build_test_app(cron_mod.router))


def _body(**over: Any) -> dict[str, Any]:
    return {"probe": "prod_prober", "findings": ["cron-drift cron-drift some-job"], "run_url": _RUN, **over}


def test_new_findings_become_one_event_the_ops_rule_mails(client, channel) -> None:
    resp = client.post("/api/probe-alert", json=_body(findings=["cron-drift a job", "mt5-down mt5 host"]))

    assert resp.status_code == 200
    assert len(channel.messages) == 1  # one mail per change, not one per finding
    assert "cron-drift a job; mt5-down mt5 host" in channel.messages[0]
    tags = channel.tags[0]
    assert tags["ops_alert_event"] == "outage"  # the tag the Sentry rule filters on
    assert tags["ops_alert_source"] == "prod_prober"
    assert tags["ops_alert_cause"].startswith("cron-drift.")
    assert tags["probe_run_url"] == _RUN


def test_the_nightly_probe_is_a_named_source(client, channel) -> None:
    assert client.post("/api/probe-alert", json=_body(probe="nightly_probe")).status_code == 200
    assert channel.tags[0]["ops_alert_source"] == "nightly_probe"


def test_an_event_sentry_did_not_take_is_not_a_200_and_can_be_sent_again(client, channel) -> None:
    channel.answer = False
    assert client.post("/api/probe-alert", json=_body()).status_code == 503
    channel.answer = True
    assert client.post("/api/probe-alert", json=_body()).status_code == 200
    assert len(channel.messages) == 2


def test_a_second_finding_is_not_held_back_by_the_first_ones_window(client, channel) -> None:
    """Same class, another subject, minutes later: it must page, not be answered with
    the first page's outcome."""
    client.post("/api/probe-alert", json=_body(findings=["cron-drift cron-drift job-a"]))
    client.post("/api/probe-alert", json=_body(findings=["cron-drift cron-drift job-b"]))
    assert len(channel.messages) == 2


@pytest.mark.parametrize(
    "over",
    [
        {"probe": "someone_else"},
        {"findings": []},
        {"findings": ["x"] * 21},
        {"findings": ["line\nbreak"]},
        {"findings": ["<b>markup</b>"]},
        {"run_url": "https://example.com/actions/runs/1"},
        {"run_url": _RUN + "?x=1"},
    ],
)
def test_a_malformed_body_is_refused_and_pages_nobody(client, channel, over) -> None:
    assert client.post("/api/probe-alert", json=_body(**over)).status_code == 422
    assert channel.messages == []
