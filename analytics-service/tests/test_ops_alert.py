"""Tests for services/ops_alert.py -- the ONE ops-alert channel (Phase 164.6.8 plan 01).

WHY these properties matter (Rule 9: a test that cannot fail when the business
logic changes is wrong):

* a flood of Sentry captures gets muted, and a muted channel is no channel;
* a raise from an alert path becomes a second outage on top of the first;
* a page Sentry did not take, counted as delivered, is an outage nobody hears of;
* an earlier log line that rides along as a breadcrumb leaves the service in a
  third party's event.

Each guard below was neutered in ``services/ops_alert.py``, observed RED by
name, and restored byte-identical. See the plan 01 SUMMARY.
"""

from __future__ import annotations

import asyncio
import logging
import types
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest

from routers import cron as cron_mod
from services import ops_alert
from tests.app_factory import build_test_app

class FakeClock:
    """A monotonic clock the test drives, substituted for ``ops_alert.time``."""

    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def monotonic(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class FakeAck:
    """Stands in for ``sentry_ack.confirmed``: did Sentry answer the event 2xx.

    ``gate`` holds the answer back, so a test can look before it lands.
    """

    def __init__(self) -> None:
        self.answer = True
        self.gate: asyncio.Event | None = None
        self.calls: list[tuple[str, float]] = []

    async def __call__(self, event_id: str, timeout: float) -> bool:
        self.calls.append((event_id, timeout))
        if self.gate is not None:
            await self.gate.wait()
        return self.answer


@pytest.fixture
def chan(monkeypatch: pytest.MonkeyPatch):
    """A fully faked channel: Sentry spy, confirmation stub, clock, clean state."""
    spy = MagicMock()
    spy.capture_message.return_value = "synthetic-event-id"
    ack = FakeAck()
    clock = FakeClock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", ack)
    monkeypatch.setattr(ops_alert, "time", clock)
    monkeypatch.delenv("MT5_SERVER", raising=False)
    monkeypatch.delenv("MT5_LOGIN", raising=False)
    ops_alert._reset_ops_alert_for_tests()
    scopes: list[Any] = []

    def _new_scope() -> Any:
        scope = MagicMock()
        scope.tags = {}
        scope.set_tag.side_effect = lambda k, v: scope.tags.__setitem__(k, v)
        scopes.append(scope)
        cm = MagicMock()
        cm.__enter__.return_value = scope
        cm.__exit__.return_value = False
        return cm

    spy.new_scope.side_effect = _new_scope

    yield types.SimpleNamespace(
        spy=spy,
        scopes=scopes,
        ack=ack,
        clock=clock,
        tags=lambda: [dict(sc.tags) for sc in scopes],
    )
    ops_alert._reset_ops_alert_for_tests()


def _error_records(caplog: pytest.LogCaptureFixture) -> list[Any]:
    return [r for r in caplog.records if r.levelname == "ERROR"]


# ---------------------------------------------------------------------------
# Tracer: one cadence alert reaches Sentry and is confirmed
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_cadence_alert_reaches_sentry_and_is_confirmed(chan):
    """D-01 end to end: POST /api/prober-cadence-alert -> ops_alert.page -> one
    tagged Sentry capture, and the route's 200 rests on that event's own
    confirmation. Drop either and the founder is not paged by it.
    """
    app = build_test_app(cron_mod.router)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.post(
            "/api/prober-cadence-alert",
            json={
                "cron_name": "prod_prober",
                "gap_minutes": 625,
                "ceiling": "10:25:00",
                "detected_at": "2026-09-18T12:00:00Z",
            },
        )
    await ops_alert._drain_ops_alert_tasks_for_tests()

    assert resp.status_code == 200
    assert chan.spy.capture_message.call_count == 1
    assert chan.tags() == [
        {
            "ops_alert_source": "prod_prober",
            "ops_alert_cause": "cadence_gap",
            "ops_alert_event": "outage",
            "prober_cadence_alert": "prod_prober",
        }
    ]
    assert chan.spy.capture_message.call_args.kwargs["level"] == "error"
    assert chan.ack.calls == [("synthetic-event-id", ops_alert._CONFIRM_TIMEOUT_S)]


# ---------------------------------------------------------------------------
# The window (D-05): per (source, cause, event), hourly, ERROR on every call
# ---------------------------------------------------------------------------


async def _page(**over: Any) -> None:
    kwargs: dict[str, Any] = {"event": "outage", "detail": "x"}
    kwargs.update(over)
    source = kwargs.pop("source", "mt5_jobs_terminal")
    cause = kwargs.pop("cause", "blind_run")
    await ops_alert.page(source, cause, **kwargs)
    await ops_alert._drain_ops_alert_tasks_for_tests()


async def test_two_pages_inside_the_window_log_twice_but_capture_once(
    chan, caplog
):
    """A sustained outage re-pages at most hourly: an unbounded capture is a
    flood, and a muted channel is indistinguishable from no channel. The ERROR
    log is the floor and fires on EVERY call.
    """
    with caplog.at_level("ERROR"):
        await _page()
        chan.clock.advance(ops_alert.OPS_ALERT_WINDOW_S - 1)
        await _page()

    assert len(_error_records(caplog)) == 2
    assert chan.spy.capture_message.call_count == 1
    assert len(chan.ack.calls) == 1


async def test_the_page_returns_once_the_repeat_horizon_has_passed(chan):
    await _page()
    chan.clock.advance(ops_alert._OUTAGE_REPEAT_HORIZON_S + 1)
    await _page()

    assert chan.spy.capture_message.call_count == 2
    assert len(chan.ack.calls) == 2


async def test_a_repeat_of_the_same_outage_stays_suppressed_until_the_credit_horizon(
    chan,
):
    """R2-M1. The page window (3600) expires 120 s before a capture can be credited, so
    an hourly re-post landing in [3600, 3720) used to be admitted, uncredited and
    undelivered: a false 503 for an incident the founder was already paged for. The
    repeat must ride the holder's delivered outcome until the credit horizon."""
    horizon = (
        ops_alert.SENTRY_RULE_ACTION_INTERVAL_S + ops_alert._SENTRY_CREDIT_MARGIN_S
    )
    assert await _delivered(cause="ipc_fault", event="outage") is True  # t0
    chan.clock.advance(ops_alert.OPS_ALERT_WINDOW_S + 1)  # inside [3600, 3720)
    assert await _delivered(cause="ipc_fault", event="outage") is True
    assert chan.spy.capture_message.call_count == 1
    chan.clock.advance(horizon - ops_alert.OPS_ALERT_WINDOW_S - 2)  # t0 + horizon - 1
    assert await _delivered(cause="ipc_fault", event="outage") is True
    assert chan.spy.capture_message.call_count == 1
    chan.clock.advance(1)  # t0 + horizon
    assert await _delivered(cause="ipc_fault", event="outage") is True
    assert chan.spy.capture_message.call_count == 2, "credited at the horizon"


async def test_a_different_cause_inside_the_window_pages_independently(chan):
    """D-05 keys per CAUSE, not per source: a second, different fault on the same
    terminal must not be swallowed by the first fault's window.
    """
    await _page(cause="blind_run")
    await _page(cause="relaunch_debt")

    assert chan.spy.capture_message.call_count == 2
    assert len(chan.ack.calls) == 2


async def test_outage_then_recovered_inside_the_window_both_page(chan):
    """The event is part of the key: the 'recovered' notice is the one message
    that tells the founder to stop looking, and an outage window must not eat it.
    """
    await _page(event="outage")
    await _page(event="recovered")

    assert [t["ops_alert_event"] for t in chan.tags()] == ["outage", "recovered"]
    levels = [c.kwargs["level"] for c in chan.spy.capture_message.call_args_list]
    assert levels == ["error", "warning"]
    assert len(chan.ack.calls) == 2


async def test_an_outage_that_reopens_inside_the_window_pages_again(chan):
    """Review SFH-F1 / WR-02 (a). The founder's LAST message must never say
    RECOVERED while the system is down: a recovery ends the incident, so the next
    outage on that source is a NEW incident and pages at once, window or not.
    """
    await _page(cause="ipc_fault", event="outage")
    chan.clock.advance(600)
    await _page(cause="recovered_from_ipc_fault", event="recovered")
    chan.clock.advance(600)
    await _page(cause="ipc_fault", event="outage")

    assert [t["ops_alert_event"] for t in chan.tags()] == [
        "outage",
        "recovered",
        "outage",
    ]
    assert chan.spy.capture_message.call_count == 3


async def test_a_sustained_outage_still_pages_once_an_hour_after_a_recovery_cycle(
    chan,
):
    """The window is cleared by a RECOVERY, not weakened: once the re-opened
    outage has paged, its own readings inside the hour are suppressed again.
    The new incident has its own cause, so it is delivered; a same-cause reopen
    inside the rule's interval is not, and is retried (the relapse test below)."""
    await _page(cause="ipc_fault", event="outage")
    await _page(cause="recovered_from_ipc_fault", event="recovered")
    await _page(cause="busy_skip", event="outage")
    await _page(cause="busy_skip", event="outage")
    await _page(cause="busy_skip", event="outage")

    assert chan.spy.capture_message.call_count == 3


async def test_a_recovery_clears_only_its_own_sources_outage_windows(chan):
    """Source A recovers: A's outage windows (every cause) are cleared, and source
    B's open incident keeps its window and does not re-page."""
    await _page(source="mt5_jobs_terminal", cause="ipc_fault")
    await _page(source="mt5_jobs_terminal", cause="busy_skip")
    await _page(source="mt5_validation_terminal", cause="ipc_fault")
    assert chan.spy.capture_message.call_count == 3

    await _page(
        source="mt5_jobs_terminal",
        cause="recovered_from_busy_skip",
        event="recovered",
    )
    assert chan.spy.capture_message.call_count == 4

    await _page(source="mt5_jobs_terminal", cause="ipc_fault")
    await _page(source="mt5_jobs_terminal", cause="busy_skip")
    await _page(source="mt5_validation_terminal", cause="ipc_fault")

    assert chan.spy.capture_message.call_count == 6


async def test_a_recovery_pages_at_most_once_per_incident(chan):
    """A second recovery for the same source with no outage page between them is
    the same incident ending twice. Whatever cause it names, it must not send a
    second 'recovered'; a NEW outage page re-arms recovery for the next incident.
    """
    await _page(cause="ipc_fault", event="outage")
    await _page(cause="recovered_from_ipc_fault", event="recovered")
    await _page(cause="recovered_from_busy_skip", event="recovered")
    assert [t["ops_alert_event"] for t in chan.tags()] == ["outage", "recovered"]

    await _page(cause="ipc_fault", event="outage")
    await _page(cause="recovered_from_ipc_fault", event="recovered")
    assert [t["ops_alert_event"] for t in chan.tags()] == [
        "outage",
        "recovered",
        "outage",
        "recovered",
    ]
    assert chan.spy.capture_message.call_count == 4


async def test_a_suppressed_outage_does_not_re_arm_recovery(chan):
    """Only an outage that actually PAGES starts a new incident. A repeat reading
    of the same open incident (suppressed by its window) must not re-arm the
    recovery window, or one incident could send two 'recovered' notices."""
    # Each incident has its own causes, so each of its pages is delivered.
    await _page(cause="ipc_fault", event="outage")
    await _page(cause="recovered_from_ipc_fault", event="recovered")
    await _page(cause="busy_skip", event="outage")  # new incident, pages
    await _page(cause="recovered_from_busy_skip", event="recovered")
    await _page(cause="dark", event="outage")  # new incident, pages
    await _page(cause="dark", event="outage")  # same incident, suppressed
    await _page(cause="recovered_from_dark", event="recovered")
    await _page(cause="recovered_from_ipc_fault", event="recovered")  # dup
    assert [t["ops_alert_event"] for t in chan.tags()] == [
        "outage",
        "recovered",
        "outage",
        "recovered",
        "outage",
        "recovered",
    ]


async def test_a_second_recovery_one_hourly_tick_later_is_never_swallowed(chan):
    """304-SFH-01 review. `ops_staleness_check()` ticks hourly and can send a second
    recovery, about other keys, on the tick after a delivered one. Arriving a second
    early it was suppressed and answered "delivered", so the SQL dropped it and nobody
    was told. Another cause must be sent; the same cause cannot notify inside the
    rule's interval, so it must read "not delivered", which posts it again."""
    key = "recovered_from_key_sync_failed"
    assert await _delivered(cause=key, event="recovered") is True
    chan.clock.advance(3599)
    assert await _delivered(cause=key, event="recovered") is False
    assert await _delivered(cause="recovered_from_run_failed", event="recovered") is True
    assert chan.spy.capture_message.call_count == 3


# ---------------------------------------------------------------------------
# Delivery spends the window (review SFH-F2): a page Sentry did not take must not
# silence the retry
# ---------------------------------------------------------------------------


async def test_an_unconfirmed_capture_is_not_delivered_releases_the_window_and_leaves_no_credit(
    chan,
):
    """D-07 / D-08. An event id is not a delivery. Sentry did not confirm, so nothing
    reached a human: the window is released and no credit stamp is left, so the next
    reading (the clock has not moved) pages again AND can be credited. A stamp taken
    at capture time would read that retry as inside the rule's interval for an hour.
    """
    chan.ack.answer = False
    assert await _delivered() is False

    chan.ack.answer = True
    assert await _delivered() is True, "the retry could not be credited"
    assert chan.spy.capture_message.call_count == 2


async def test_a_page_is_delivered_once_sentry_confirmed_it_and_only_then_credited(
    chan,
):
    chan.ack.gate = asyncio.Event()
    key = ("mt5_jobs_terminal", "blind_run", "outage")
    started = chan.clock.now

    delivery = await ops_alert.page("mt5_jobs_terminal", "blind_run")
    await asyncio.sleep(0)

    assert not delivery.done(), "delivered before Sentry answered"
    assert key not in ops_alert._sentry_credited_at, "credited before Sentry answered"

    chan.clock.advance(5.0)
    chan.ack.gate.set()

    assert await ops_alert.await_delivery(delivery) is True
    assert ops_alert._sentry_credited_at[key] == started, "the page's own start time"


async def test_a_capture_that_raises_is_not_delivered_and_releases_the_window(
    chan, caplog
):
    chan.spy.capture_message.side_effect = RuntimeError("sdk down")

    with caplog.at_level("ERROR"):
        assert await _delivered() is False
        assert await _delivered() is False

    assert chan.spy.capture_message.call_count == 2
    assert chan.ack.calls == []
    lines = _not_delivered(caplog)
    assert len(lines) == 2, lines
    assert "reason=capture_failed exc_class=RuntimeError" in lines[0]


async def test_an_unschedulable_confirmation_is_not_delivered_and_releases_the_window(
    chan, monkeypatch
):
    """The confirmation task cannot even be created (page still never raises): the
    stamp must not stand for an hour over a page nobody can confirm."""

    def boom(*_a: Any) -> None:
        raise RuntimeError("no loop")

    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", boom)

    assert await _delivered() is False
    assert await _delivered() is False

    assert chan.spy.capture_message.call_count == 2


async def test_a_released_window_is_not_released_over_a_newer_page(chan):
    """The release is a compare-and-clear: a failed delivery must only free the
    window ITS OWN page spent, never one a later page has since stamped."""
    chan.ack.answer = False
    await ops_alert.page("mt5_jobs_terminal", "blind_run", event="outage")
    key = ("mt5_jobs_terminal", "blind_run", "outage")
    spent = ops_alert._last_alert_at[key]
    ops_alert._last_alert_at[key] = spent + 5.0  # a newer page's stamp
    await ops_alert._drain_ops_alert_tasks_for_tests()

    assert ops_alert._last_alert_at.get(key) == spent + 5.0


async def test_a_different_source_inside_the_window_pages_independently(chan):
    await _page(source="mt5_jobs_terminal")
    await _page(source="mt5_validation_terminal")

    assert chan.spy.capture_message.call_count == 2


async def test_unknown_source_and_bad_cause_page_as_unrecognised_never_dropped(
    chan,
):
    """An alert is never dropped because its name is unknown; but the value
    that reaches Sentry tags is always inside the closed set.
    """
    await ops_alert.page("some_future_source", "Has Spaces & Caps")
    await ops_alert._drain_ops_alert_tasks_for_tests()

    assert chan.tags() == [
        {
            "ops_alert_source": "unrecognised",
            "ops_alert_cause": "unrecognised",
            "ops_alert_event": "outage",
        }
    ]


async def test_the_capture_is_grouped_by_key_not_by_its_varying_text(chan):
    """The message carries since/detail, which differ per call. Without a
    stable fingerprint every page mints a NEW Sentry issue, and a frequency
    alert rule never sees the recurrence it exists to catch.
    """
    await _page(detail="first")
    chan.clock.advance(ops_alert._OUTAGE_REPEAT_HORIZON_S + 1)
    await _page(detail="second")

    fps = [sc.fingerprint for sc in chan.scopes]
    assert fps[0] == fps[1] == [
        "ops_alert", "mt5_jobs_terminal", "blind_run", "outage"
    ]


async def test_page_returns_before_the_confirmation_and_await_delivery_waits_for_it(
    chan,
):
    """page() holds the wait in a task: a slow Sentry answer must never stall the
    heal or the monitor tick that is reporting an outage.
    """
    chan.ack.gate = asyncio.Event()

    delivery = await ops_alert.page("cron_sync", "stale_heartbeat")
    waiter = asyncio.create_task(ops_alert.await_delivery(delivery))
    await asyncio.sleep(0.01)

    assert not delivery.done() and not waiter.done()
    chan.ack.gate.set()
    assert await waiter is True


# ---------------------------------------------------------------------------
# Never raises
# ---------------------------------------------------------------------------


async def test_a_raising_sentry_capture_leaves_page_returning(chan, caplog):
    """A Sentry transport failure must not replace the outcome."""
    chan.spy.capture_message.side_effect = RuntimeError("sentry transport down")

    with caplog.at_level("ERROR"):
        await ops_alert.page("cron_sync", "stale_heartbeat")  # returns, never raises

    assert any("exc_class=RuntimeError" in r.getMessage() for r in caplog.records)


async def test_a_raising_confirmation_is_logged_and_not_delivered(
    chan, monkeypatch, caplog
):
    async def boom(*_a: Any) -> bool:
        raise RuntimeError("poll exploded")

    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", boom)

    with caplog.at_level("ERROR"):
        assert await _delivered() is False

    assert len(_not_delivered(caplog)) == 1


async def test_page_never_raises_even_when_its_own_machinery_fails(
    chan, monkeypatch
):
    """The outermost guard: whatever raises inside page(), the caller gets an
    outcome (not delivered) and never an exception."""

    def boom(*a: Any, **k: Any) -> None:
        raise RuntimeError("window exploded")

    monkeypatch.setattr(ops_alert, "_admit_through_window", boom)
    delivery = await ops_alert.page("cron_sync", "stale_heartbeat")
    assert await ops_alert.await_delivery(delivery) is False


# ---------------------------------------------------------------------------
# Scrubbing (T-164.6.8-03, D-13)
# ---------------------------------------------------------------------------


def test_scrub_alert_detail_removes_digits_paths_and_configured_mt5_values(
    monkeypatch,
):
    """Alert text reaches Sentry. An account number, a broker server name or a
    machine path in it is a leak into a third party.
    """
    monkeypatch.setenv("MT5_SERVER", "Broker-Demo12345")
    monkeypatch.setenv("MT5_LOGIN", "7777")
    hostile = (
        "login 123456789 failed on Broker-Demo12345 as 7777; "
        "C:\\Users\\x\\AppData\\terminal64.exe crashed, see /home/x/mt5/a.log"
    )

    out = ops_alert.scrub_alert_detail(hostile)

    for leaked in (
        "123456789",
        "Broker-Demo12345",
        "Demo12345",
        "7777",
        "C:\\Users",
        "AppData",
        "terminal64.exe",
        "/home/x/mt5",
        "a.log",
    ):
        assert leaked not in out, f"{leaked!r} survived the scrub: {out!r}"
    assert "<digits>" in out and "<path>" in out and "<redacted>" in out


def test_scrub_alert_detail_redacts_the_server_by_value_before_the_digit_pass(
    monkeypatch,
):
    """Order matters: if the digit pass ran first it would turn the server name
    into 'Broker-Demo<digits>', the by-value match would miss, and the name's
    prefix would leak.
    """
    monkeypatch.setenv("MT5_SERVER", "Broker-Demo12345")
    out = ops_alert.scrub_alert_detail("server Broker-Demo12345 refused")
    assert "Broker" not in out


def test_scrub_alert_detail_caps_length():
    assert len(ops_alert.scrub_alert_detail("a" * 5000)) == 2000


async def test_the_scrubbed_detail_is_what_reaches_sentry(chan):
    await _page(detail="account 987654321 at /srv/mt5/run/x.log")

    message = chan.spy.capture_message.call_args.args[0]
    assert "987654321" not in message and "/srv/mt5" not in message
    assert "<digits>" in message and "<path>" in message


def test_the_window_constant_is_one_hour_and_the_cadence_route_imports_it():
    """D-05: one literal. If cron.py spelled its own, the two could drift."""
    assert ops_alert.OPS_ALERT_WINDOW_S == 3600.0
    assert cron_mod._PROBER_CADENCE_ALERT_WINDOW_S is ops_alert.OPS_ALERT_WINDOW_S


# ---------------------------------------------------------------------------
# Review WR-R2-01 / SFH-N1 - the caller can learn whether Sentry took the page
#
# WHY: a RECOVERED notice is one-shot. If the caller closes its durable record on
# the strength of "page() returned", a notice Sentry never took is lost for good.
# ---------------------------------------------------------------------------


async def _delivered(**over: Any) -> bool:
    kwargs: dict[str, Any] = {"event": "outage", "detail": "x"}
    kwargs.update(over)
    source = kwargs.pop("source", "mt5_jobs_terminal")
    cause = kwargs.pop("cause", "blind_run")
    delivery = await ops_alert.page(source, cause, **kwargs)
    return await ops_alert.await_delivery(delivery)


async def test_d16_a_confirmed_recovered_notice_is_delivered_and_sent_once(
    chan, caplog
):
    """D-16. A RECOVERED notice counts as delivered once Sentry took it, so the
    healthy readings after it send nothing more and log no error."""
    with caplog.at_level("ERROR", logger="quantalyze.analytics.ops_alert"):
        for _ in range(3):
            assert (
                await _delivered(event="recovered", cause="recovered_from_x") is True
            )

    assert chan.spy.capture_message.call_count == 1
    assert _error_records(caplog) == []


@pytest.mark.parametrize("failure", ["no_event_id", "capture_raises", "unconfirmed"])
async def test_wr_r3_01_a_failed_sentry_send_does_not_credit_a_recovered_notice(
    chan, caplog, failure
):
    """D-16 credits a CONFIRMED send only. Otherwise the notice reached nobody: the
    page reports not delivered, the window is released and the next healthy reading
    sends the notice again."""
    if failure == "no_event_id":
        chan.spy.capture_message.return_value = None
    elif failure == "capture_raises":
        chan.spy.capture_message.side_effect = RuntimeError("sdk down")
    else:
        chan.ack.answer = False

    with caplog.at_level("ERROR", logger="quantalyze.analytics.ops_alert"):
        assert await _delivered(event="recovered", cause="recovered_from_x") is False
        assert await _delivered(event="recovered", cause="recovered_from_x") is False

    assert chan.spy.capture_message.call_count == 2
    assert len(_not_delivered(caplog)) == 2


def test_the_delivery_wait_outlasts_the_confirmation_wait():
    """A wait that ran out before the confirmation did would read a page that is
    about to be delivered as lost."""
    assert ops_alert._CONFIRM_TIMEOUT_S == 10.0
    assert ops_alert._DELIVERY_WAIT_S == ops_alert._CONFIRM_TIMEOUT_S + 5.0


async def test_a_suppressed_repeat_joins_the_outcome_of_the_page_holding_the_window(
    chan,
):
    """Two pages of one incident, the first still in flight and failing: the second
    is suppressed by the window but must NOT report delivered, or the caller of the
    second would close a record the first page never delivered."""
    chan.ack.answer = False
    first = await ops_alert.page("mt5_jobs_terminal", "blind_run", event="outage")
    second = await ops_alert.page("mt5_jobs_terminal", "blind_run", event="outage")

    assert await ops_alert.await_delivery(first) is False
    assert await ops_alert.await_delivery(second) is False
    assert chan.spy.capture_message.call_count == 1


async def test_a_suppressed_repeat_of_a_delivered_page_reports_delivered(chan):
    assert await _delivered() is True
    assert await _delivered() is True
    assert chan.spy.capture_message.call_count == 1


async def test_a_page_that_fails_inside_reports_not_delivered_and_never_raises(
    chan, monkeypatch
):
    def boom(*a: Any, **k: Any) -> None:
        raise RuntimeError("normaliser exploded")

    monkeypatch.setattr(ops_alert, "_normalise_source", boom)
    delivery = await ops_alert.page("cron_sync", "stale_heartbeat")
    assert await ops_alert.await_delivery(delivery) is False


async def test_await_delivery_treats_a_non_future_as_not_delivered():
    assert await ops_alert.await_delivery(None) is False


async def test_await_delivery_gives_up_after_its_bound_without_cancelling_the_page(
    monkeypatch,
):
    """A wait that times out is 'not delivered YET': the outcome future stays
    alive for a later waiter, so a slow confirmation can still settle."""
    import asyncio

    monkeypatch.setattr(ops_alert, "_DELIVERY_WAIT_S", 0.01)
    pending: asyncio.Future[bool] = asyncio.get_running_loop().create_future()

    assert await ops_alert.await_delivery(pending) is False
    assert not pending.cancelled() and not pending.done()
    pending.set_result(True)
    assert await ops_alert.await_delivery(pending) is True


# ---------------------------------------------------------------------------
# Phase 245 ALERTPAGE (ALRT-02): a page is credited to Sentry only when the live
# rule can notify, and a capture that cannot notify says so at ERROR
# ---------------------------------------------------------------------------


def _not_delivered(caplog: pytest.LogCaptureFixture) -> list[str]:
    """The ONE ERROR line of an undelivered page."""
    return [
        r.getMessage()
        for r in _error_records(caplog)
        if "the page is not delivered and will be retried" in r.getMessage()
    ]


def _inside_interval_errors(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [
        m for m in _not_delivered(caplog) if "reason=inside_rule_interval" in m
    ]


async def test_a_relapse_inside_the_rule_interval_is_not_credited_and_is_retried(
    chan, caplog
):
    """WR-R4-01. The live Sentry rule notifies at most once per
    ``SENTRY_RULE_ACTION_INTERVAL_S`` per issue. A relapse inside it is captured (the
    event is evidence on the issue) but the rule will not notify, so crediting it
    would leave the founder's newest message saying RECOVERED while the terminal is
    down. The window is released and the next reading retries until the interval
    has passed. No confirmation is asked for a capture the rule will not act on.
    """
    interval = ops_alert.SENTRY_RULE_ACTION_INTERVAL_S

    with caplog.at_level("ERROR", logger="quantalyze.analytics.ops_alert"):
        assert await _delivered(cause="ipc_fault", event="outage") is True
        chan.clock.advance(600)
        assert (
            await _delivered(cause="recovered_from_ipc_fault", event="recovered")
            is True
        )
        chan.clock.advance(600)
        asked = len(chan.ack.calls)
        credited = await _delivered(cause="ipc_fault", event="outage")
        assert credited is False, "credited, expected not credited"
        assert len(chan.ack.calls) == asked, "asked Sentry about a throttled capture"
        inside = _inside_interval_errors(caplog)
        assert len(inside) == 1, inside
        for needle in ("source=mt5_jobs_terminal", "event=outage", "cause=ipc_fault"):
            assert needle in inside[0], inside[0]
        assert len(_not_delivered(caplog)) == 1

        # The window was released: the next reading captures again, still uncredited.
        calls_before = chan.spy.capture_message.call_count
        chan.clock.advance(600)
        assert await _delivered(cause="ipc_fault", event="outage") is False
        assert chan.spy.capture_message.call_count == calls_before + 1

        # Past the interval since the last CREDITED capture (t0) it is credited.
        chan.clock.advance(interval + ops_alert._SENTRY_CREDIT_MARGIN_S + 1 - 1800)
        assert await _delivered(cause="ipc_fault", event="outage") is True

        # ... and the window is then spent: a minute later it is suppressed.
        calls = chan.spy.capture_message.call_count
        chan.clock.advance(60)
        await _delivered(cause="ipc_fault", event="outage")
        assert chan.spy.capture_message.call_count == calls


async def test_a_capture_with_no_event_id_is_not_delivered_and_asks_for_no_confirmation(
    chan, caplog
):
    """F3. No event id (no ``SENTRY_DSN``, or ``before_send`` dropped it) means Sentry
    cannot notify, and that must not be silent.
    """
    chan.spy.capture_message.return_value = None

    with caplog.at_level("ERROR", logger="quantalyze.analytics.ops_alert"):
        assert await _delivered(cause="ipc_fault", event="outage") is False

    assert chan.ack.calls == []
    lines = _not_delivered(caplog)
    assert len(lines) == 1, lines
    for needle in (
        "reason=no_event_id",
        "source=mt5_jobs_terminal",
        "event=outage",
        "cause=ipc_fault",
    ):
        assert needle in lines[0], lines[0]


async def test_only_a_credited_capture_moves_the_rule_interval(chan):
    """Sentry measures the throttle from the last time the rule's actions RAN, so
    only a credited capture may stamp. An uncredited relapse must not push the next
    credit out another hour."""
    interval = ops_alert.SENTRY_RULE_ACTION_INTERVAL_S

    assert await _delivered(cause="ipc_fault", event="outage") is True  # t0
    chan.clock.advance(60)
    assert (
        await _delivered(cause="recovered_from_ipc_fault", event="recovered") is True
    )
    chan.clock.advance(1140)  # t0 + 1200
    assert await _delivered(cause="ipc_fault", event="outage") is False
    chan.clock.advance(  # t0 + interval + margin + 1
        interval + ops_alert._SENTRY_CREDIT_MARGIN_S + 1 - 1200
    )
    assert await _delivered(cause="ipc_fault", event="outage") is True


async def test_a_repage_an_epsilon_after_the_interval_is_not_credited_until_the_margin_passes(
    chan,
):
    """SFH-M1, restated under R2-M1. ``OPS_ALERT_WINDOW_S`` equals the rule interval
    and both are stamped at the same ``now``, so a sustained outage would re-page at
    ``stamp + interval + epsilon``, and Sentry measures its throttle from its own,
    later, action time, so that re-page could be throttled yet counted as delivered.
    The repeat is now held until the margin has also passed: no second capture at
    all before ``t0 + interval + margin``, a credited one at it."""
    interval = ops_alert.SENTRY_RULE_ACTION_INTERVAL_S
    margin = ops_alert._SENTRY_CREDIT_MARGIN_S
    assert margin > 0, "the margin is what this test exists to pin"

    assert await _delivered(cause="ipc_fault", event="outage") is True  # t0
    chan.clock.advance(interval + 5)  # the page window lapsed, the margin has not
    await _delivered(cause="ipc_fault", event="outage")
    assert chan.spy.capture_message.call_count == 1, "held: no capture inside the margin"
    chan.clock.advance(margin - 5 - 1)  # t0 + interval + margin - 1
    await _delivered(cause="ipc_fault", event="outage")
    assert chan.spy.capture_message.call_count == 1
    chan.clock.advance(1)  # t0 + interval + margin
    assert await _delivered(cause="ipc_fault", event="outage") is True
    assert chan.spy.capture_message.call_count == 2, "credited once the margin has passed"


async def test_the_rule_interval_is_per_fingerprint(chan):
    """One Sentry issue per (source, cause, event): a different cause is a different
    issue with its own throttle, so it is credited inside the first one's interval."""
    assert await _delivered(cause="ipc_fault", event="outage") is True
    chan.clock.advance(60)
    assert (
        await _delivered(cause="recovered_from_ipc_fault", event="recovered") is True
    )
    chan.clock.advance(540)
    assert await _delivered(cause="dark", event="outage") is True


async def test_a_recovered_notice_inside_the_rule_interval_is_not_credited(
    chan, caplog
):
    """The live rule has ONE throttle over both action groups, so the credit applies
    to a recovered notice the same way as to an outage."""
    with caplog.at_level("ERROR", logger="quantalyze.analytics.ops_alert"):
        assert await _delivered(cause="ipc_fault", event="outage") is True
        chan.clock.advance(60)
        assert (
            await _delivered(cause="recovered_from_ipc_fault", event="recovered")
            is True
        )
        chan.clock.advance(60)
        await _delivered(cause="ipc_fault", event="outage")
        chan.clock.advance(60)
        assert (
            await _delivered(cause="recovered_from_ipc_fault", event="recovered")
            is False
        )
        recovered_lines = [
            m for m in _inside_interval_errors(caplog) if "event=recovered" in m
        ]
        assert len(recovered_lines) == 1, recovered_lines


# ---------------------------------------------------------------------------
# Phase 245 round-1 review WR-01: the "not credited" ERROR lines are logged OUTSIDE
# the capture's Sentry scope, so they never join the throttled ops-alert issue
# ---------------------------------------------------------------------------


@pytest.fixture
def real_sentry(monkeypatch: pytest.MonkeyPatch):
    """The REAL ``sentry_sdk`` (default ``LoggingIntegration`` included) over the real
    acking transport (only its HTTP request is replaced), with a ``before_send`` that
    records every event, over a fake clock. Every other test here swaps ``sentry_sdk``
    for a ``MagicMock``, which has no scope inheritance and so cannot see which scope
    a ``logger.error`` or a breadcrumb lands in.
    """
    import sentry_sdk

    events: list[dict[str, Any]] = []
    wire = {"status": 200, "drop_captures": False}

    class _Transport(ops_alert.sentry_ack.AckingHttpTransport):
        def _request(self, *_args: Any, **_kwargs: Any) -> Any:
            return types.SimpleNamespace(
                status=wire["status"], headers={}, data=b"", close=lambda: None
            )

    def _before_send(event: Any, hint: Any) -> Any:
        if wire["drop_captures"] and (event.get("message") or "").startswith(
            "ops alert ["
        ):
            return None
        events.append(event)
        return event

    clock = FakeClock()
    monkeypatch.setattr(ops_alert, "time", clock)
    ops_alert._reset_ops_alert_for_tests()
    sentry_sdk.init(
        dsn="https://public@o0.ingest.sentry.io/0",
        transport=_Transport,
        before_send=_before_send,
    )
    try:
        yield types.SimpleNamespace(events=events, wire=wire, clock=clock)
    finally:
        sentry_sdk.get_client().close(timeout=2.0)
        sentry_sdk.get_global_scope().set_client(None)
        ops_alert._reset_ops_alert_for_tests()


def _event_text(event: dict[str, Any]) -> str:
    logentry = event.get("logentry", {})
    return (
        event.get("message")
        or logentry.get("formatted")
        or logentry.get("message", "")
    )


def _assert_outside_the_alert_issue(
    events: list[dict[str, Any]], needle: str
) -> None:
    diagnostics = [e for e in events if needle in _event_text(e)]
    assert diagnostics, f"no Sentry event for the {needle!r} line: the test is vacuous"
    for event in diagnostics:
        assert not any(
            "ops_alert" in part for part in (event.get("fingerprint") or [])
        ), f"the diagnostic joined the alert issue: {event.get('fingerprint')}"
        assert "ops_alert_event" not in (event.get("tags") or {}), event.get("tags")


async def test_the_in_interval_error_line_does_not_inherit_the_alerts_fingerprint_or_tag(
    real_sentry,
):
    """WR-01. The live rule filters on ``ops_alert_event`` and the issue is keyed by
    the fingerprint. A diagnostic logged inside ``new_scope`` carried both, so it was
    filed into the throttled issue it reports on and could itself fire the rule."""
    assert await _delivered(cause="ipc_fault", event="outage") is True
    real_sentry.clock.advance(60)
    assert (
        await _delivered(cause="recovered_from_ipc_fault", event="recovered") is True
    )
    real_sentry.clock.advance(60)
    assert await _delivered(cause="ipc_fault", event="outage") is False

    captures = [
        e for e in real_sentry.events if _event_text(e).startswith("ops alert [outage]")
    ]
    assert len(captures) == 2 and all(
        c["fingerprint"][0] == "ops_alert" for c in captures
    ), "the capture itself must keep its fingerprint, or the scope is not real"
    _assert_outside_the_alert_issue(
        real_sentry.events, "inside_rule_interval"
    )


async def test_the_no_event_id_error_line_does_not_inherit_the_alerts_fingerprint_or_tag(
    real_sentry,
):
    real_sentry.wire["drop_captures"] = True

    assert await _delivered(cause="ipc_fault", event="outage") is False

    _assert_outside_the_alert_issue(real_sentry.events, "no_event_id")


async def test_the_not_confirmed_error_line_does_not_inherit_the_alerts_fingerprint_or_tag(
    real_sentry, monkeypatch
):
    """This one is logged from the confirmation task's callback, which copies the
    context it is created in: created inside the capture's scope, it would join the
    alert's issue."""
    monkeypatch.setattr(ops_alert, "_CONFIRM_TIMEOUT_S", 0.3)
    real_sentry.wire["status"] = 500

    assert await _delivered(cause="ipc_fault", event="outage") is False

    _assert_outside_the_alert_issue(real_sentry.events, "not_confirmed")


# ---------------------------------------------------------------------------
# every_event (Phase 306 D-02): each page is its own event on the grouped issue
# ---------------------------------------------------------------------------


async def test_every_event_sends_each_page_of_one_cause_inside_the_hour(real_sentry):
    """Two jobs that fail for good in one hour are two failures. The hourly window
    would drop the second, and its job id with it."""
    for job_id in ("job-1", "job-2"):
        assert await _delivered(
            source="compute_job",
            cause="sync_trades:handler_timeout",
            extra_tags={"compute_job_id": job_id},
            every_event=True,
        )
        real_sentry.clock.advance(60)

    captures = [e for e in real_sentry.events if _event_text(e).startswith("ops alert [")]
    assert [e["tags"]["compute_job_id"] for e in captures] == ["job-1", "job-2"]
    assert captures[0]["fingerprint"] == captures[1]["fingerprint"]


async def test_every_event_inside_the_rule_interval_is_delivered_and_logs_no_not_delivered_line(
    chan, caplog
):
    """The issue was mailed minutes ago, so an event that joins it is reported."""
    with caplog.at_level("ERROR"):
        assert await _delivered(source="compute_job", every_event=True) is True
        chan.clock.advance(60)
        assert await _delivered(source="compute_job", every_event=True) is True
    assert chan.spy.capture_message.call_count == 2
    assert _not_delivered(caplog) == []


async def test_every_event_leaves_the_hourly_window_of_a_normal_page_untouched(chan):
    await _page()
    window, holders = dict(ops_alert._last_alert_at), dict(ops_alert._delivery_by_key)
    chan.clock.advance(60)
    await _page(every_event=True)
    assert chan.spy.capture_message.call_count == 2
    assert ops_alert._last_alert_at == window
    assert ops_alert._delivery_by_key == holders
    await _page()
    assert chan.spy.capture_message.call_count == 2, "the normal repeat stays suppressed"


async def test_one_every_event_page_is_exactly_one_sentry_event_and_still_an_error_line(
    real_sentry, caplog
):
    """Sentry's logging integration stores every ERROR line as an event of its own, so
    the floor line of such a page would double every failure. Railway keeps the line."""
    with caplog.at_level("ERROR"):
        assert await _delivered(source="compute_job", every_event=True) is True
    assert len(real_sentry.events) == 1, [_event_text(e) for e in real_sentry.events]
    assert len(_error_records(caplog)) == 1


async def test_earlier_log_lines_do_not_ride_along_as_breadcrumbs(real_sentry, caplog):
    """D-12. The SDK turns every INFO line into a breadcrumb on the isolation scope,
    so an alert carried whatever the service logged before it."""
    import sentry_sdk

    with caplog.at_level(logging.INFO), sentry_sdk.isolation_scope():
        logging.getLogger("planted").info("PLANTED-breadcrumb")
        sentry_sdk.capture_message("control")
        assert await _delivered(cause="ipc_fault", event="outage") is True

    def _crumbs(prefix: str) -> str:
        (event,) = [e for e in real_sentry.events if _event_text(e).startswith(prefix)]
        return repr(event.get("breadcrumbs"))

    assert "PLANTED-breadcrumb" in _crumbs("control"), "no breadcrumb: vacuous test"
    assert "PLANTED-breadcrumb" not in _crumbs("ops alert [outage]")
