"""The ONE ops-alert channel (Phase 164.6.8 OUTAGEALERT, plan 01, decision D-01).

``page`` is how an outage reaches a human without anyone clicking a button. Sentry is
the only channel. One call does three things:

1. ``logger.error`` on EVERY call (the floor that always exists; the RATE of these
   lines is itself evidence);
2. at most one tagged Sentry capture per ``(source, cause, event)`` per
   ``OPS_ALERT_WINDOW_S`` (D-05): an unbounded capture becomes a flood that gets
   muted, which is indistinguishable from no signal at all. A RECOVERY ends the
   incident and clears its source's outage windows (``_admit_through_window``), so an
   outage that re-opens inside the hour pages again;
3. in a held background task, waits for Sentry's own answer to that event
   (``services.sentry_ack``). The caller never waits on the network.

DELIVERED means all three: the capture has an event id, it lies outside the rule's
action interval for its fingerprint (``SENTRY_RULE_ACTION_INTERVAL_S`` plus
``_SENTRY_CREDIT_MARGIN_S``), and Sentry answered it with a 2xx (Phase 304). The same
rule holds for an outage and a recovered notice. A page that is not delivered releases
its window, so the next reading pages again, and logs one ERROR line saying why. A
caller that must act on the outcome (the RECOVERED notice is one-shot: the caller
closes its durable record only once Sentry has the notice) awaits ``page``'s return
value through ``await_delivery``.

NEVER RAISES. An alert path that raises into the heal, the monitor tick or the cadence
route turns "an outage was reported" into "a second outage". The whole body of
``page`` sits in one ``except Exception`` whose handler is itself one nested
argument-free ``try``, the shape ``record_mt5_session_reading`` carries.
``except BaseException`` never wraps an ``await`` here: that would swallow
``asyncio.CancelledError`` and hang lifespan shutdown.

DELIVERY TO A HUMAN IS NOT PROVEN BY THIS MODULE. A 2xx says Sentry took the event;
a human hears of it only when a Sentry alert rule turns it into a notification.
Whether the alarm watches its own delivery (``PROBER-ALERT-DELIVERY-UNVERIFIED-01``)
is out of scope (D-03); nothing here claims to close it.

KNOWN LIMIT (Phase 245 round-1 review WR-02, decided): a same-cause relapse that opens
AND ends inside the rule's action interval is never paged as an outage. The live rule
throttles its capture, so it is not credited, and only an OPEN run re-pages, so a run
that a healthy reading ends is not retried. Its RECOVERED notice is retried on every
healthy reading and is credited once the interval plus margin has passed since the
previous credited capture of that fingerprint, worded as a notice that may be the
first of the incident to arrive, not as a re-send
(``mt5_outage_alert._REASON_OUTAGE_UNDELIVERED``). Pinned through the real channel by
the same-cause relapse test in ``tests/test_mt5_outage_alert.py``.

ACCEPTED LIMIT (review IN-04, restored by round 2): the windows and the credit map are
process-local, so a same-fingerprint relapse across a restart, inside the rule
interval of the previous process's credited capture, is credited while Sentry may
still throttle it.
"""

from __future__ import annotations

import asyncio
import functools
import logging
import os
import re
import time
from datetime import datetime
from typing import Final

import sentry_sdk
from sentry_sdk.integrations.logging import ignore_logger

from services import sentry_ack
from services.redact import scrub_freeform_string

logger = logging.getLogger("quantalyze.analytics.ops_alert")

#: The floor line of an ``every_event`` page goes here. It reaches the same handlers, but
#: Sentry ignores it: the page itself is already the one event of that failure.
_EVERY_EVENT_LOGGER: Final = "quantalyze.analytics.ops_alert.every_event"
ignore_logger(_EVERY_EVENT_LOGGER)

# --------------------------------------------------------------------------- #
# The contract
# --------------------------------------------------------------------------- #

#: Closed source set. ``drill`` is plan 09's live arrival test, so a drill is
#: never mistaken for an outage. ``unrecognised`` carries any value outside the
#: set: an alert is never dropped because its name is unknown.
OPS_ALERT_SOURCES: Final = frozenset(
    {
        "mt5_jobs_terminal",
        "mt5_validation_terminal",
        "mt5_terminal_scrub",
        "mt5_relaunch_debt",
        # Phase 155.1 / D-01: a server-clock mismatch refused a derive.
        "mt5_server_clock",
        # Phase 227 / HEAL-03: a reconcile readmit hit its ceiling.
        "reconcile_readmit_ceiling",
        # Phase 306 / D-01: a compute job that failed for good.
        "compute_job",
        # Phase 306: the audit row of a process-key attempt could not be written.
        "process_key_audit",
        "cron_sync",
        "backfill",
        "prod_prober",
        # Phase 310: the nightly npm audit found a new advisory.
        "nightly_probe",
        # Outside price sources disagree, or a daily close could not be confirmed.
        "daily_prices",
        # 308: a Bybit account holds a coin our figures leave out. The cause names the coin.
        "coin_not_counted",
        "drill",
        "unrecognised",
    }
)
OPS_ALERT_EVENTS: Final = frozenset({"outage", "recovered"})
#: The cause charset, as a pattern string for ``re.fullmatch``.
OPS_ALERT_CAUSE_RE: Final = "[a-z0-9_:.-]{1,64}"

_UNRECOGNISED: Final = "unrecognised"

#: Bounds how often a SUSTAINED outage re-pages while it stays open (D-05).
#: ``routers/cron.py`` imports this rather than spelling a second literal.
OPS_ALERT_WINDOW_S: Final = 3600.0

#: How long the live Sentry rule stays quiet after its actions last RAN for one issue.
#: It models the rule "Ops alert: outage (164.6.8)", read read-only through the Sentry
#: MCP on 2026-11-28: frequency 60 minutes, per rule and per issue, with ONE throttle
#: covering both action groups (``ops_alert_event`` outage and recovered). There is
#: one Sentry issue per ``(source, cause, event)`` fingerprint, which is why the credit
#: map ``_sentry_credited_at`` is keyed that way. Sentry measures the throttle from the
#: last time the actions ran, so only a CREDITED capture stamps it. The value must
#: follow the rule: change it when the rule's frequency changes. ACCEPTED LIMIT (review
#: IN-04, restored by round 2): the credit map is process-local, so a restart forgets
#: it while Sentry's throttle keeps running, and a same-fingerprint page within the
#: interval of the PREVIOUS process's credited capture is credited here although
#: Sentry may throttle it. A fresh-process stand-in (round 1 SFH-M4) was tried and
#: reverted: it made a deploy-ended incident send RECOVERED twice and kept a record
#: open under back-to-back deploys (CR-R2-01). It is a different concept from
#: ``OPS_ALERT_WINDOW_S`` (our own re-page bound) and is never derived from it.
SENTRY_RULE_ACTION_INTERVAL_S: Final = 3600.0

#: Added to ``SENTRY_RULE_ACTION_INTERVAL_S`` before a capture is credited (review
#: SFH-M1). The stamp is taken on the client BEFORE the capture, and Sentry measures
#: its throttle from the server-side time its actions ran, which is later by the
#: ingest and rule-processing latency. ``OPS_ALERT_WINDOW_S`` equals the interval, so
#: without a margin every hourly re-page lands at ``stamp + interval + epsilon``, is
#: credited, and can still be throttled. 120 s covers that latency with room and is
#: far under the 600 s poll cadence, so the margin costs at most one extra retry.
_SENTRY_CREDIT_MARGIN_S: Final = 120.0

#: How long a repeat of the SAME open outage stays suppressed (review R2-M1). The page
#: window alone (``OPS_ALERT_WINDOW_S``, 3600) expires 120 s before a capture can be
#: credited, so an hourly re-post landing in that band was admitted, not credited, and
#: came back undelivered: a false 503 for an incident the founder was already paged for. Holding the repeat until the credit
#: horizon makes it ride the holder's delivered outcome, or be credited. A recovered
#: notice has its own, shorter hold, ``_RECOVERY_REPEAT_WINDOW_S``.
_OUTAGE_REPEAT_HORIZON_S: Final = max(
    OPS_ALERT_WINDOW_S, SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S
)

#: How long a delivered recovery suppresses the next one of its source. Shorter than the
#: hourly tick of ``ops_staleness_check()``: at exactly an hour, a second notice about
#: OTHER keys that arrived a moment early was answered "delivered" and never sent
#: (304-SFH-01 review). Outside this hold it is sent, or answered 503 and posted again.
_RECOVERY_REPEAT_WINDOW_S: Final = OPS_ALERT_WINDOW_S - _SENTRY_CREDIT_MARGIN_S

_OPS_ALERT_DETAIL_MAX: Final = 2000
_OPS_ALERT_TAG_MAX: Final = 200
#: How long the held task waits for Sentry to answer a capture with a 2xx.
_CONFIRM_TIMEOUT_S: Final = 10.0
#: How long ``await_delivery`` waits for the outcome of a page: the confirmation bound
#: plus slack, so it cannot run out before an answer that is coming. A wait that does
#: run out answers "not delivered yet", the safe direction for a caller deciding
#: whether to close a record.
_DELIVERY_WAIT_S: Final = _CONFIRM_TIMEOUT_S + 5.0

#: The one ERROR line of an undelivered page.
_NOT_DELIVERED: Final = (
    "ops_alert: the page is not delivered and will be retried on the next reading "
    "(reason=%s source=%s event=%s cause=%s)"
)

_CAUSE_RE = re.compile(OPS_ALERT_CAUSE_RE)

# Process-local, lock-free: every writer runs on the event loop thread.
_last_alert_at: dict[tuple[str, str, str], float] = {}
#: When each ``(source, cause, event)`` fingerprint last had a capture CREDITED, so a
#: capture inside ``SENTRY_RULE_ACTION_INTERVAL_S`` of it is known not to notify.
#: Only a credited capture writes here (the rule's throttle runs from its last
#: action), and a restart forgets it.
_sentry_credited_at: dict[tuple[str, str, str], float] = {}
#: The delivery outcome of the page that holds each window key, so a SUPPRESSED
#: repeat can report the holder's outcome instead of a guess (review WR-R2-01).
_delivery_by_key: dict[tuple[str, str, str], "asyncio.Future[bool]"] = {}
#: Strong references to the running confirmation tasks (CPython holds only a weak one).
_OPS_ALERT_TASKS: set[asyncio.Task[bool]] = set()


def _reset_ops_alert_for_tests() -> None:
    """Test-only: forget the window and the task set."""
    _last_alert_at.clear()
    _sentry_credited_at.clear()
    _delivery_by_key.clear()
    _OPS_ALERT_TASKS.clear()


async def _drain_ops_alert_tasks_for_tests() -> None:
    """Test-only: wait for every scheduled confirmation to finish."""
    pending = list(_OPS_ALERT_TASKS)
    if pending:
        await asyncio.gather(*pending, return_exceptions=True)


# --------------------------------------------------------------------------- #
# Scrubbing (D-13: plan 04 reuses this for MT5 wedge evidence)
# --------------------------------------------------------------------------- #

_DIGIT_RUN_RE = re.compile(r"\d{5,}")
_WINDOWS_PATH_RE = re.compile(r"[A-Za-z]:[\\/][^\s'\"]*")
_POSIX_PATH_RE = re.compile(r"/[^\s/'\"]+(?:/[^\s/'\"]+)+")


def scrub_alert_detail(text: str) -> str:
    """Make free text safe to leave the service in an alert.

    Order matters. The configured ``MT5_SERVER`` and ``MT5_LOGIN`` values are
    replaced BY VALUE first: if the digit pass ran first, a server name such as
    ``Broker-Demo12345`` would be mangled to ``Broker-Demo<digits>``, the
    by-value match would then miss it, and the name's prefix would leak.
    Then ``scrub_freeform_string`` (credentials, JWTs, URL userinfo), then every
    run of five or more digits (account numbers), then Windows and POSIX
    machine paths. Capped at 2000 characters.
    """
    out = text if isinstance(text, str) else str(text)
    for env_name in ("MT5_SERVER", "MT5_LOGIN"):
        value = os.environ.get(env_name, "").strip()
        if value:
            out = out.replace(value, "<redacted>")
    scrubbed = scrub_freeform_string(out)
    out = scrubbed if isinstance(scrubbed, str) else str(scrubbed)
    out = _DIGIT_RUN_RE.sub("<digits>", out)
    out = _WINDOWS_PATH_RE.sub("<path>", out)
    out = _POSIX_PATH_RE.sub("<path>", out)
    return out[:_OPS_ALERT_DETAIL_MAX]


# --------------------------------------------------------------------------- #
# Normalisation
# --------------------------------------------------------------------------- #


def _normalise_source(source: str) -> str:
    return source if source in OPS_ALERT_SOURCES else _UNRECOGNISED


def _normalise_cause(cause: str) -> str:
    return cause if _CAUSE_RE.fullmatch(cause) else _UNRECOGNISED


def _normalise_event(event: str) -> str:
    # An unknown event is treated as an outage: never drop an alert, and never
    # let an unknown word downgrade it to a recovery.
    return event if event in OPS_ALERT_EVENTS else "outage"


# --------------------------------------------------------------------------- #
# The window: per (source, cause, event) while an incident is open, and an
# INCIDENT BOUNDARY on every recovery (review SFH-F1 / WR-02)
# --------------------------------------------------------------------------- #


def _drop_window_entries(source: str, event: str) -> None:
    for stale in [k for k in _last_alert_at if k[0] == source and k[2] == event]:
        del _last_alert_at[stale]


def _admit_through_window(
    source: str, key: tuple[str, str, str], now: float
) -> tuple[bool, tuple[str, str, str] | None]:
    """``(True, None)`` when this page may reach Sentry (and the window is
    stamped); ``(False, holder_key)`` when it is suppressed, naming the
    window key whose page is the one that holds the incident.

    The hourly window (D-05) bounds a SUSTAINED incident. A recovery ends the
    incident, and the window has to know that, or two things go wrong:

    * an outage that re-opens inside the hour is dropped, and the founder's last
      message says RECOVERED while the system is down. So a recovery CLEARS every
      outage entry of its source, whether or not the notice itself is sent (the
      source reported healthy; what it was last paged for is no longer open);
    * a recovery would page once per cause. So a recovery is admitted at most once
      per incident: while a recovery of this source is inside the window it is
      suppressed whatever cause it names, and only an outage that actually PAGES
      (a new incident) re-arms recovery by clearing the source's recovery entries.
      A suppressed repeat reading of the open incident re-arms nothing.
    """
    event = key[2]
    if event == "recovered":
        _drop_window_entries(source, "outage")
        for k, at in _last_alert_at.items():
            if k[0] == source and k[2] == "recovered" and (now - at) < _RECOVERY_REPEAT_WINDOW_S:
                return False, k
    else:
        last = _last_alert_at.get(key)
        if last is not None and (now - last) < _OUTAGE_REPEAT_HORIZON_S:
            return False, key
        _drop_window_entries(source, "recovered")
    _last_alert_at[key] = now
    return True, None


def _release_window(key: tuple[str, str, str], stamp: float) -> None:
    """Free the window ``stamp`` spent, unless a newer page has stamped it since."""
    if _last_alert_at.get(key) == stamp:
        del _last_alert_at[key]
        _delivery_by_key.pop(key, None)


def _settle(
    key: tuple[str, str, str],
    stamp: float,
    delivered: "asyncio.Future[bool]",
    reason: str | None,
    *,
    logged: bool = False,
) -> None:
    """The ONE place a page is settled. ``reason`` is None when Sentry took it.

    The credit stamp and the True outcome live here and nowhere earlier: a stamp
    taken at capture time would make the retry of an unconfirmed page read as inside
    the rule's interval for an hour. Otherwise the window the page stamped before
    delivery (so two concurrent pages cannot both send) is released, so the next
    reading retries, and the failure is logged at ERROR: that is the level the Sentry
    LoggingIntegration reports. ``logged`` says the caller already logged the line.
    """
    if reason is None:
        _sentry_credited_at[key] = stamp
    else:
        _release_window(key, stamp)
        if not logged:
            logger.error(_NOT_DELIVERED, reason, key[0], key[2], key[1])
    if not delivered.done():
        delivered.set_result(reason is None)


def _on_confirmation(
    key: tuple[str, str, str],
    stamp: float,
    delivered: "asyncio.Future[bool]",
    task: "asyncio.Task[bool]",
) -> None:
    """Done-callback of the confirmation task. A cancelled or failed one is "not
    delivered": the caller then keeps its record and the notice is sent again, never
    lost (review WR-R2-01)."""
    taken = not task.cancelled() and task.exception() is None and task.result() is True
    _settle(key, stamp, delivered, None if taken else "not_confirmed")


async def await_delivery(delivery: object) -> bool:
    """True when Sentry took the page behind ``delivery``. Never raises.

    ``delivery`` is what ``page`` returned. Anything else (a stub, ``None``), a
    cancelled outcome, a wait that runs out and any failure answer False: "not
    delivered" is the safe direction for a caller deciding whether to close a
    durable record, because it keeps the record and the notice is sent again.

    The outcome future is SHIELDED: a waiter that gives up or is cancelled does not
    cancel the page's own settlement, so a slow confirmation can still settle for a
    later waiter. ``asyncio.CancelledError`` of the WAITER is not caught here.
    """
    if not isinstance(delivery, asyncio.Future) or delivery.cancelled():
        return False
    try:
        outcome = await asyncio.wait_for(
            asyncio.shield(delivery), timeout=_DELIVERY_WAIT_S
        )
    except Exception:  # noqa: BLE001 - a timeout or a broken future is "not yet"
        return False
    return outcome is True


# --------------------------------------------------------------------------- #
# The page
# --------------------------------------------------------------------------- #


async def page(
    source: str,
    cause: str,
    *,
    event: str = "outage",
    since: datetime | None = None,
    detail: str = "",
    extra_tags: dict[str, str] | None = None,
    every_event: bool = False,
) -> "asyncio.Future[bool]":
    """Page a human about ``source``. Never raises. See the module docstring.

    Returns the page's delivery OUTCOME, a future that resolves True once Sentry
    confirmed an event the rule can act on, and False otherwise. It is not resolved
    when ``page`` returns. A page suppressed by the window returns the outcome of the
    page that holds the window. Most callers ignore it; a RECOVERED notice is
    one-shot, so its callers pass it to ``await_delivery`` before they close a durable
    record (review WR-R2-01). The live Sentry rule "Ops alert: outage (164.6.8)"
    notifies on ``ops_alert_event=outage`` and, since 2026-10-15, on ``recovered``.

    ``extra_tags`` lets a caller keep a tag its own dashboards already use (the
    cadence route keeps ``prober_cadence_alert``); it is applied inside the
    capture's own scope, never globally.

    ``every_event=True`` sends every call as its own event on the grouped issue: the
    hourly window is neither read nor written. A confirmed event counts as delivered
    even inside the rule's action interval, because the issue was mailed minutes ago.
    """
    delivered: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
    try:
        source_n = _normalise_source(source)
        cause_n = _normalise_cause(cause)
        event_n = _normalise_event(event)
        since_iso = since.isoformat() if since is not None else None
        detail_n = scrub_alert_detail(detail)

        # The floor that always exists. A recovery is not an error.
        log = logging.getLogger(_EVERY_EVENT_LOGGER) if every_event else logger
        log.log(
            logging.ERROR if event_n == "outage" else logging.WARNING,
            "ops_alert: source=%s event=%s cause=%s since=%s",
            source_n,
            event_n,
            cause_n,
            since_iso or "unknown",
        )

        key = (source_n, cause_n, event_n)
        now = time.monotonic()
        if not every_event:
            admitted, holder = _admit_through_window(source_n, key, now)
            if not admitted:
                held = _delivery_by_key.get(holder) if holder is not None else None
                if held is not None:
                    return held
                # No page in flight holds this window: an earlier page of the incident
                # went out and settled, so the incident has been reported.
                delivered.set_result(True)
                return delivered
            _delivery_by_key[key] = delivered

        credited_at = _sentry_credited_at.get(key)
        inside_rule_interval = (
            not every_event
            and credited_at is not None
            and now - credited_at
            < SENTRY_RULE_ACTION_INTERVAL_S + _SENTRY_CREDIT_MARGIN_S
        )
        # Decided inside the capture's scope, LOGGED after it exits (review WR-01): a
        # ``logger.error`` inside ``new_scope`` becomes a Sentry event on that scope, so
        # it would inherit the alert's fingerprint and ``ops_alert_event`` tag and join
        # the very issue whose throttle this line reports.
        event_id: str | None = None
        reason: str | None = None
        logged = False
        try:
            # Its own isolation scope with no breadcrumbs (Phase 304 D-12): the SDK
            # turns earlier log lines into breadcrumbs, and they would ride along.
            with sentry_sdk.isolation_scope() as isolation:
                isolation.clear_breadcrumbs()
                # A scoped capture: an unscoped ``set_tag`` would label every later
                # event this process sends (review WR-03 on the scrub alert).
                with sentry_sdk.new_scope() as scope:
                    scope.set_tag("ops_alert_source", source_n)
                    scope.set_tag("ops_alert_cause", cause_n)
                    scope.set_tag("ops_alert_event", event_n)
                    for tag, value in (extra_tags or {}).items():
                        scope.set_tag(tag, str(value)[:_OPS_ALERT_TAG_MAX])
                    # One issue per (source, cause, event): the detail and the
                    # since-stamp vary per call and must not mint a new issue each
                    # time, or a frequency rule never sees the recurrence.
                    scope.fingerprint = ["ops_alert", source_n, cause_n, event_n]
                    event_id = sentry_sdk.capture_message(
                        f"ops alert [{event_n}] source={source_n} cause={cause_n} "
                        f"since={since_iso or 'unknown'} detail={detail_n}",
                        level="error" if event_n == "outage" else "warning",
                    )
            # ``None`` is the SDK's own answer for "nothing was sent": no DSN, or
            # ``before_send`` dropped the event. A capture inside the rule's interval
            # still attaches to the issue as evidence; it just cannot notify.
            if event_id is None:
                reason = "no_event_id"
            elif inside_rule_interval:
                reason = "inside_rule_interval"
        except Exception as exc:  # noqa: BLE001 - never mask the path reported on
            reason, logged = "capture_failed", True
            logger.error(
                _NOT_DELIVERED,
                f"capture_failed exc_class={type(exc).__name__}",
                source_n,
                event_n,
                cause_n,
            )

        if event_id is None or reason is not None:
            _settle(key, now, delivered, reason, logged=logged)
            return delivered

        # Created outside both scopes: a task and its callbacks copy the context, so
        # the callback's ERROR line would otherwise join the alert's issue.
        try:
            confirmation = asyncio.get_running_loop().create_task(
                sentry_ack.confirmed(event_id, _CONFIRM_TIMEOUT_S)
            )
        except Exception:
            # No task, so nothing will ever settle this page: free the window.
            _release_window(key, now)
            raise
        _OPS_ALERT_TASKS.add(confirmation)
        confirmation.add_done_callback(_OPS_ALERT_TASKS.discard)
        confirmation.add_done_callback(
            functools.partial(_on_confirmation, key, now, delivered)
        )
    except Exception as exc:  # noqa: BLE001 - an alert must never replace the outcome
        try:
            logger.error(
                "ops_alert: page failed (exc_class=%s)", type(exc).__name__
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.error(
                "ops_alert: page failed, and the failure could not be described"
            )
        # Whatever failed, the caller still gets an outcome: not delivered.
        if not delivered.done():
            delivered.set_result(False)
    return delivered
