"""Tests for POST /api/prober-cadence-alert (analytics-service/routers/cron.py).

Covers PROBER-CADENCE-UNDELIVERED-01 / Phase 164.1.1 plan 04: the far end of
the alarm `public.prod_prober_cadence_check()` posts when the prod-prober's
last contact exceeds the measured cadence ceiling.

Each of the four load-bearing behaviours below — the unconditional log, the
escalation window, the escalation-failure containment, and the body
validation — was manually neutered in `routers/cron.py`, observed RED by
name, and restored. See the plan 04 SUMMARY for the neuter applied and the
exact failure observed per behaviour.

Phase 164.6.8 plan 01 re-pointed the escalation at ``services.ops_alert.page``
(the shared channel): the window, the capture and the email POST now live
there and are keyed by (source, cause, event). Assertions here were MOVED, never
deleted -- see the plan 01 SUMMARY for each moved pin and why. The email POST
itself is stubbed in the sync tests below (it is proven in
tests/test_ops_alert.py); the leak test drives the real POST.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from routers import cron as cron_mod
from services import ops_alert
from tests.app_factory import build_test_app

_REAL_SCHEDULE_FOUNDER_EMAIL = ops_alert._schedule_founder_email

# An obviously-fake canary, used ONLY to prove the key never lands in a log
# record or an escalation call.
#
# ⛔ Do NOT make this "look like a real key" again. It was a 32-char
# high-entropy string until 2026-09-18, and gitleaks' `generic-api-key`
# rule flagged it (entropy 5.0) in the secret-scan job — correctly, since
# this repo is public and a scanner cannot tell a fixture from a live
# credential. The assertion below only needs a value that is UNIQUE and
# would be visible if it leaked; its entropy is irrelevant to what is
# being tested. Keep it unmistakably synthetic.
_CANARY_SERVICE_KEY = "CANARY-not-a-real-key-prober-cadence-leak-probe"


class _FakeClock:
    """A monotonic clock the test drives, substituted for `routers.cron`'s
    `time` module — mirrors `_FakeClock` in
    tests/test_status_contract_exchange_internal.py's KEK-alert window test.
    """

    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def monotonic(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(autouse=True)
def _stub_founder_email(monkeypatch):
    """The sync TestClient tears its event loop down with the request, so a
    background email task cannot be observed here; stub the scheduler and keep
    the payloads. The real POST is proven in tests/test_ops_alert.py and in the
    leak test below."""
    emails: list[Any] = []
    monkeypatch.setattr(ops_alert, "_schedule_founder_email", emails.append)
    monkeypatch.delenv("OPS_ALERT_APP_URL", raising=False)
    return emails


@pytest.fixture
def client() -> TestClient:
    """Factory app (production 422/429 handlers) with routers.cron mounted — no SERVICE_KEY middleware.

    The middleware guard itself is proven separately, driving the REAL
    `main.app` stack (see
    `test_unauthenticated_request_is_refused_by_service_key_middleware`
    below) — mirrors the split `tests/test_status_contract_exchange_internal.py`
    uses for routers/internal.py: router-logic tests run bare, the auth-order
    claim runs through the full app.
    """
    cron_mod._reset_prober_cadence_alert()
    app = build_test_app(cron_mod.router)
    test_client = TestClient(app)
    yield test_client
    cron_mod._reset_prober_cadence_alert()


def _body(
    *,
    cron_name: str = "prod_prober",
    gap_minutes: Any = 625,
    ceiling: str = "10:25:00",
    detected_at: str = "2026-09-18T12:00:00Z",
    event: str | None = None,
    subjects: list[str] | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "cron_name": cron_name,
        "gap_minutes": gap_minutes,
        "ceiling": ceiling,
        "detected_at": detected_at,
    }
    # Phase 246 ALERTREADERS: both are omitted unless passed, so every existing
    # test's body stays byte-identical to what it was before the fields existed.
    if event is not None:
        body["event"] = event
    if subjects is not None:
        body["subjects"] = subjects
    return body


def _drop(body: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {k: v for k, v in body.items() if k not in keys}


def _error_records(caplog: pytest.LogCaptureFixture) -> list[Any]:
    return [r for r in caplog.records if r.levelname == "ERROR"]


def _route_records(caplog: pytest.LogCaptureFixture) -> list[Any]:
    """The route's OWN ERROR line (logger ``quantalyze.analytics``)."""
    return [r for r in _error_records(caplog) if r.name == "quantalyze.analytics"]


def _helper_records(caplog: pytest.LogCaptureFixture) -> list[Any]:
    """``ops_alert.page``'s ERROR line, logged on EVERY call before its window."""
    return [
        r
        for r in _error_records(caplog)
        if r.name == "quantalyze.analytics.ops_alert"
    ]


def _scope_tags(spy: MagicMock) -> dict[str, str]:
    """Tags set on the capture's own ``new_scope`` (never the global scope)."""
    scope = spy.new_scope.return_value.__enter__.return_value
    return {c.args[0]: c.args[1] for c in scope.set_tag.call_args_list}


# ---------------------------------------------------------------------------
# Accepted body — 200, one log line carrying the measurement
# ---------------------------------------------------------------------------


def test_accepted_body_returns_200_and_logs_the_measurement(client, caplog):
    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert",
            json=_body(gap_minutes=625, ceiling="10:25:00"),
        )

    # The body is accepted (not a 4xx) and logged. This fixture has no Sentry DSN and
    # a stubbed email, so no channel took the page and the route answers 503 (WR-03).
    assert resp.status_code == 503
    records = _route_records(caplog)
    assert len(records) == 1, (
        "expected exactly one structured route log line for one accepted alert; got "
        + repr([r.message for r in caplog.records])
    )
    # This test runs the REAL Sentry SDK with no DSN, so the capture returns no event
    # id. Phase 245 (ALRT-02, F3) makes that its own ERROR line: the floor line
    # ``ops_alert.page`` logs on every call, plus the no-event-id line.
    helper = _helper_records(caplog)
    assert len(helper) == 2, (
        "ops_alert.page logs its own ERROR line on every call, and with no DSN a "
        "second ERROR line saying the capture has no event id: "
        + repr([r.getMessage() for r in helper])
    )
    assert sum("no event id" in r.getMessage() for r in helper) == 1
    assert "625" in records[0].message
    assert "10:25:00" in records[0].message
    assert "2026-09-18T12:00:00" in records[0].message, (
        "IN-01: detected_at must surface in the log line; got "
        + records[0].message
    )


def test_escalation_message_carries_detected_at(client, monkeypatch, caplog):
    """IN-01: `detected_at` is a required field on the wire but was dropped
    before ever reaching the Sentry message — assert it surfaces there too.
    """
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert",
            json=_body(detected_at="2026-09-18T12:00:00Z"),
        )

    assert resp.status_code == 200
    message = spy.capture_message.call_args.args[0]
    assert "2026-09-18T12:00:00" in message, (
        "the Sentry escalation must surface detected_at; got " + message
    )


def test_null_gap_minutes_is_accepted_and_logged_as_never(client, monkeypatch, caplog):
    """The never-contacted case: gap_minutes is explicitly null, not absent."""
    # A credited Sentry capture is a delivered page, so the body is answered 200.
    monkeypatch.setattr(ops_alert, "sentry_sdk", MagicMock())
    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post("/api/prober-cadence-alert", json=_body(gap_minutes=None))

    assert resp.status_code == 200
    records = _route_records(caplog)
    assert len(records) == 1
    assert "never" in records[0].message, (
        "a null gap_minutes must log the WORD 'never', not a blank/None value; got "
        + records[0].message
    )


# ---------------------------------------------------------------------------
# Malformed body — 4xx naming the field, zero escalation, zero log
# ---------------------------------------------------------------------------


def test_missing_gap_minutes_is_4xx_and_no_escalation(client, caplog, monkeypatch):
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert", json=_drop(_body(), "gap_minutes")
        )

    assert 400 <= resp.status_code < 500
    assert "gap_minutes" in resp.text
    assert spy.capture_message.call_count == 0
    assert not _error_records(caplog), (
        "a rejected body must never reach the logging path"
    )


def test_non_integer_gap_minutes_is_4xx(client):
    resp = client.post(
        "/api/prober-cadence-alert", json=_body(gap_minutes="not-a-number")
    )
    assert 400 <= resp.status_code < 500
    assert "gap_minutes" in resp.text


def test_missing_cron_name_is_4xx(client):
    resp = client.post("/api/prober-cadence-alert", json=_drop(_body(), "cron_name"))
    assert 400 <= resp.status_code < 500
    assert "cron_name" in resp.text


# ---------------------------------------------------------------------------
# The window — one escalation inside, two either side
# ---------------------------------------------------------------------------


def test_two_alerts_inside_window_produce_two_logs_one_escalation(
    client, monkeypatch, caplog
):
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        r1 = client.post("/api/prober-cadence-alert", json=_body())
        clock.advance(cron_mod._PROBER_CADENCE_ALERT_WINDOW_S - 1)
        r2 = client.post("/api/prober-cadence-alert", json=_body())

    assert r1.status_code == 200 and r2.status_code == 200
    # Two alerts, two lines each: the route's own and the helper's, both
    # BEFORE any window check.
    assert len(_route_records(caplog)) == 2, "every accepted alert must log, window or not"
    assert len(_helper_records(caplog)) == 2, "the helper logs on every call too"
    assert len(_error_records(caplog)) == 4
    assert spy.capture_message.call_count == 1, (
        "a second alert inside the window must not re-escalate to Sentry"
    )


def test_two_alerts_either_side_of_window_produce_two_escalations(
    client, monkeypatch, caplog
):
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        r1 = client.post("/api/prober-cadence-alert", json=_body())
        # Past the repeat horizon (R2-M1): the page window plus the Sentry credit margin.
        clock.advance(ops_alert._OUTAGE_REPEAT_HORIZON_S + 1)
        r2 = client.post("/api/prober-cadence-alert", json=_body())

    # The second capture is past the Sentry rule's action interval plus the credit
    # margin, so it is credited and the route answers 200 with no email at all.
    assert r1.status_code == 200 and r2.status_code == 200
    assert spy.capture_message.call_count == 2, (
        "the operator signal must return once the repeat horizon has passed"
    )


def test_the_hourly_repeat_of_a_credited_outage_answers_200_not_a_false_503(
    client, monkeypatch
):
    """R2-M1. The ops_staleness_check cadence re-posts a sustained outage hourly. A post
    at WINDOW + 1 used to be admitted, uncredited (inside the credit margin) and, with
    no founder email, undelivered: a 503 for an incident already paged. It must answer
    200 with no second capture; past the horizon it pages again, credited, also 200."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()

    assert client.post("/api/prober-cadence-alert", json=_body()).status_code == 200
    clock.advance(cron_mod._PROBER_CADENCE_ALERT_WINDOW_S + 1)
    assert client.post("/api/prober-cadence-alert", json=_body()).status_code == 200
    assert spy.capture_message.call_count == 1
    clock.advance(ops_alert._OUTAGE_REPEAT_HORIZON_S)
    assert client.post("/api/prober-cadence-alert", json=_body()).status_code == 200
    assert spy.capture_message.call_count == 2


def test_a_repeat_after_the_window_still_answers_503_when_nothing_delivers(
    client, monkeypatch
):
    """R2-M1's counterpart: holding a repeat must never mask a real delivery failure. No
    Sentry event id and no email means no channel, so the post at WINDOW + 1 (suppressed
    behind the holder, whose outcome is False) answers 503 again rather than a 200 for a
    page nobody received."""
    spy = MagicMock()
    spy.capture_message.return_value = None
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()

    assert client.post("/api/prober-cadence-alert", json=_body()).status_code == 503
    clock.advance(cron_mod._PROBER_CADENCE_ALERT_WINDOW_S + 1)
    assert client.post("/api/prober-cadence-alert", json=_body()).status_code == 503


def test_two_alerts_for_different_cron_names_inside_window_both_escalate(
    client, monkeypatch, caplog
):
    """WR-02: the escalation window is keyed by `cron_name`, not a single
    shared timestamp. Pre-fix, this fails: the second call (a DIFFERENT,
    unrelated cron) would be swallowed by the window the first cron_name
    opened, silently downgrading its Sentry-paged signal to log-only.
    """
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    clock = _FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        r1 = client.post(
            "/api/prober-cadence-alert", json=_body(cron_name="prod_prober")
        )
        clock.advance(cron_mod._PROBER_CADENCE_ALERT_WINDOW_S - 1)
        # The window is keyed by (source, cause, event). `cron_name` maps to
        # the closed source set, so the second cron must be a DIFFERENT KNOWN
        # source: an unknown name would collapse to `unrecognised`.
        r2 = client.post(
            "/api/prober-cadence-alert",
            json=_body(cron_name="cron_sync"),
        )

    assert r1.status_code == 200 and r2.status_code == 200
    assert len(_route_records(caplog)) == 2, "every accepted alert must log"
    assert spy.capture_message.call_count == 2, (
        "a different cron_name inside the same window must escalate "
        "independently, not be suppressed by an unrelated cron's window"
    )


def test_cause_defaults_to_cadence_gap_and_an_explicit_cause_is_paged(
    client, monkeypatch
):
    """Plan 02's SQL readers send a cause class; the original
    prod_prober_cadence_check() body omits it. Both must page, and the cause
    keys the hourly window."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    client.post("/api/prober-cadence-alert", json=_body())
    client.post(
        "/api/prober-cadence-alert",
        json={**_body(), "cause": "stale_heartbeat"},
    )

    scopes = [c for c in spy.new_scope.call_args_list]
    assert len(scopes) == 2, "a different cause inside the window pages again"
    causes = [
        c.args[1]
        for c in spy.new_scope.return_value.__enter__.return_value.set_tag.call_args_list
        if c.args[0] == "ops_alert_cause"
    ]
    assert causes == ["cadence_gap", "stale_heartbeat"]


def test_an_unknown_cron_name_pages_as_unrecognised_and_keeps_its_name_in_the_detail(
    client, monkeypatch
):
    """cron_name is an unconstrained wire string; the alert source is a closed
    set. Never drop the alert, never lose which cron it was."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    resp = client.post(
        "/api/prober-cadence-alert", json=_body(cron_name="some_other_prober")
    )

    assert resp.status_code == 200
    assert _scope_tags(spy)["ops_alert_source"] == "unrecognised"
    assert "some_other_prober" in spy.capture_message.call_args.args[0]


# ---------------------------------------------------------------------------
# Phase 246 ALERTREADERS (ALRT-07): the recovered event and the subjects tag list
# ---------------------------------------------------------------------------


def test_a_recovered_event_pages_as_recovered(client, monkeypatch, caplog):
    """Without the `event` field the route hardcoded `outage`, so a recovered
    notice posted by `ops_staleness_check()` paged the founder as an outage."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    with caplog.at_level("INFO", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert",
            json={
                **_body(cron_name="cron_sync", event="recovered", gap_minutes=1440),
                "cause": "recovered_from_run_failed",
            },
        )

    assert resp.status_code == 200
    tags = _scope_tags(spy)
    assert tags["ops_alert_event"] == "recovered"
    assert tags["ops_alert_cause"] == "recovered_from_run_failed"
    assert not _route_records(caplog), (
        "a recovery is not an ERROR alarm: the route's own line must be INFO; got "
        + repr([r.getMessage() for r in _route_records(caplog)])
    )
    info = [
        r
        for r in caplog.records
        if r.name == "quantalyze.analytics" and r.levelname == "INFO"
    ]
    assert len(info) == 1, "the recovered branch logs exactly one route INFO line"
    message = spy.capture_message.call_args.args[0]
    assert "cleared after 1440 min" in message, message
    assert "healthy" not in message.lower(), (
        "PAGE-CONFIRM: a key or cohort leaving the set is cleared, never healthy"
    )


@pytest.mark.parametrize("event", ["outage", "recovered"])
def test_a_page_no_channel_delivered_answers_503(client, caplog, event):
    """WR-03: the route used to answer 200 once it had RECEIVED the post, so the SQL
    caller's delivery check read 'delivered' for a page no human got, and the
    once-per-episode rule never re-sent it. No DSN (no Sentry event id) and a stubbed
    email mean no channel delivered: the route must say so with a non-2xx."""
    with caplog.at_level("ERROR"):
        resp = client.post(
            "/api/prober-cadence-alert",
            json=_body(event=event, cron_name="cron_sync"),
        )

    assert resp.status_code == 503, (resp.status_code, resp.text)


def test_the_delivery_wait_is_far_inside_the_sql_callers_timeout():
    """`ops_staleness_check()` posts with `timeout_milliseconds := 60000`; the route
    waits at most `_DELIVERY_WAIT_S` for the outcome, so its 503 reaches the caller."""
    assert ops_alert._DELIVERY_WAIT_S <= 30.0, ops_alert._DELIVERY_WAIT_S


def test_an_unknown_event_is_4xx_and_pages_nothing(client, monkeypatch, caplog):
    """A typo must be a 4xx the SQL delivery check then reports, never a silent
    outage through `ops_alert._normalise_event`."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert", json=_body(event="recoverd")
        )

    assert 400 <= resp.status_code < 500
    assert spy.capture_message.call_count == 0
    assert not _error_records(caplog)


def test_subjects_travel_as_a_tag_never_in_the_detail(client, monkeypatch):
    """`scrub_alert_detail` rewrites any run of five or more digits, which would
    corrupt an eight-hex tag, so the tags ride in a Sentry tag and the detail
    carries only their count."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    resp = client.post(
        "/api/prober-cadence-alert",
        json={
            **_body(cron_name="cron_sync", subjects=["ab123456", "0f0f0f0f"]),
            "cause": "key_sync_failed",
        },
    )

    assert resp.status_code == 200
    assert _scope_tags(spy)["subjects"] == "ab123456,0f0f0f0f"
    message = spy.capture_message.call_args.args[0]
    assert "subjects=2" in message, message
    assert "ab123456" not in message and "0f0f0f0f" not in message


def test_more_than_twenty_or_a_malformed_subject_is_4xx(
    client, monkeypatch, caplog
):
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    twenty_one = [f"{i:08x}" for i in range(21)]

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        for bad in (twenty_one, ["AB123456"], ["ab12345"]):
            resp = client.post(
                "/api/prober-cadence-alert", json=_body(subjects=bad)
            )
            assert 400 <= resp.status_code < 500, bad

    assert spy.capture_message.call_count == 0
    assert not _error_records(caplog)
    # The bound is inclusive: twenty valid tags are accepted.
    ok = client.post(
        "/api/prober-cadence-alert",
        json=_body(subjects=[f"{i:08x}" for i in range(20)]),
    )
    assert ok.status_code == 200


def test_a_body_without_event_or_subjects_is_unchanged(
    client, monkeypatch, caplog
):
    """Backward compatibility: the original `prod_prober_cadence_check()` body
    pages an outage exactly as before the fields existed."""
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)

    with caplog.at_level("INFO", logger="quantalyze.analytics"):
        resp = client.post("/api/prober-cadence-alert", json=_body())

    assert resp.status_code == 200
    tags = _scope_tags(spy)
    assert tags["ops_alert_event"] == "outage"
    assert tags["ops_alert_cause"] == "cadence_gap"
    assert "subjects" not in tags
    records = _route_records(caplog)
    assert len(records) == 1
    assert "exceeded the measured cadence ceiling" in records[0].getMessage()
    assert "last contact 625 min ago" in spy.capture_message.call_args.args[0]


# ---------------------------------------------------------------------------
# Escalation-failure containment
# ---------------------------------------------------------------------------


def test_escalation_that_raises_does_not_change_response_or_propagate(
    client, monkeypatch, caplog
):
    spy = MagicMock()
    spy.capture_message.side_effect = RuntimeError("sentry transport down")
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post("/api/prober-cadence-alert", json=_body())

    # A failed Sentry capture plus no email is a page nobody received: 503 (WR-03),
    # never an unhandled 500 that would drop the structured contract.
    assert resp.status_code == 503, (
        "an escalation-transport failure answers the contracted 503, not a 500 — "
        f"got {resp.status_code}: {resp.text}"
    )
    assert len(_route_records(caplog)) == 1, (
        "the structured log must already have been emitted before the failed capture"
    )
    assert any(
        "exc_class=RuntimeError" in r.message for r in _helper_records(caplog)
    ), "the failed capture is logged by class only, never swallowed silently"


# ---------------------------------------------------------------------------
# Secrets never leak into a log record or an escalation argument
# ---------------------------------------------------------------------------


def test_no_log_or_escalation_carries_the_request_service_key(
    client, monkeypatch, caplog
):
    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    cron_mod._reset_prober_cadence_alert()

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(
            "/api/prober-cadence-alert",
            json=_body(),
            headers={"X-Service-Key": _CANARY_SERVICE_KEY},
        )

    assert resp.status_code == 200
    rendered_logs = " ".join(r.message for r in caplog.records)
    rendered_escalation = repr(spy.mock_calls)
    assert _CANARY_SERVICE_KEY not in rendered_logs
    assert _CANARY_SERVICE_KEY not in rendered_escalation


@pytest.mark.asyncio
async def test_the_email_post_never_logs_or_bodies_the_service_key(
    monkeypatch, caplog
):
    """The email POST must carry the key in its Authorization header (that is
    the auth) and NOWHERE ELSE: not in the JSON body, not in any log line, not
    in the Sentry capture. Drives the REAL scheduler and POST with a fake
    httpx, through the route.
    """
    seen: dict[str, Any] = {}

    class _Client:
        def __init__(self, **kwargs: Any) -> None:
            seen["kwargs"] = kwargs

        async def __aenter__(self) -> "_Client":
            return self

        async def __aexit__(self, *exc: Any) -> bool:
            return False

        async def post(self, url: str, *, json: Any = None, headers: Any = None):
            seen.update(url=url, json=json, headers=headers)
            return type("R", (), {"status_code": 502})()

    spy = MagicMock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    monkeypatch.setattr(
        ops_alert, "httpx", type("H", (), {"AsyncClient": _Client})
    )
    monkeypatch.setattr(
        ops_alert, "_schedule_founder_email", _REAL_SCHEDULE_FOUNDER_EMAIL
    )
    monkeypatch.setenv("SERVICE_KEY", _CANARY_SERVICE_KEY)
    cron_mod._reset_prober_cadence_alert()

    app = build_test_app(cron_mod.router)
    transport = httpx.ASGITransport(app=app)
    with caplog.at_level("ERROR"):
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as ac:
            resp = await ac.post("/api/prober-cadence-alert", json=_body())
        await ops_alert._drain_ops_alert_tasks_for_tests()

    assert resp.status_code == 200
    assert seen["headers"] == {"Authorization": f"Bearer {_CANARY_SERVICE_KEY}"}
    assert _CANARY_SERVICE_KEY not in repr(seen["json"])
    assert _CANARY_SERVICE_KEY not in " ".join(r.message for r in caplog.records)
    assert _CANARY_SERVICE_KEY not in repr(spy.mock_calls)
    # The 502 answer (the Next.js route could not send) is logged by status.
    assert any("status=502" in r.message for r in caplog.records)


# ---------------------------------------------------------------------------
# T-164.1.1-15 — the route is guarded by the existing SERVICE_KEY middleware,
# no carve-out. Driven through the REAL `main.app` stack (httpx.ASGITransport,
# which does NOT run lifespan) so this proves the middleware, not a
# bare-router test harness that would pass vacuously with no auth at all —
# same idiom as tests/test_secret_misconfig_signal.py and
# tests/test_process_key_auth_order.py.
# ---------------------------------------------------------------------------


def _main_client(**kwargs: Any) -> httpx.AsyncClient:
    import main

    transport = httpx.ASGITransport(app=main.app, **kwargs)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


@pytest.mark.asyncio
async def test_unauthenticated_request_is_refused_by_service_key_middleware(
    monkeypatch,
):
    import main

    monkeypatch.setattr(main, "SERVICE_KEY", "a-real-service-key-value")

    async with _main_client(raise_app_exceptions=False) as ac:
        resp = await ac.post("/api/prober-cadence-alert", json=_body())

    assert resp.status_code == 401, (
        "an unkeyed POST to /api/prober-cadence-alert must be refused by the "
        f"existing SERVICE_KEY middleware, no carve-out. Got {resp.status_code}: {resp.text}"
    )
