"""Phase 164.6.8 (OUTAGEALERT) plan 06, D-09 -- the VALIDATION terminal's liveness.

``MT5-VALIDATION-TERMINAL-COVERAGE-01``. Until this module nothing measured the
validation gateway (``MT5_VALIDATION_GATEWAY_HOST`` / ``_PORT``) except a user's own
validation, so a wedged or logged-out validation terminal was noticed only when a
client's key failed to validate. This module closes that in the in-process session
monitor, the instrument that already runs on a cadence and already owns the
escalation threshold.

INSTRUMENT CHOICE, AND WHAT WAS DELIBERATELY NOT DONE (plan 06 objective):

* The prod-prober's mt5 arm is NOT extended to the validation service: it would need
  a new Railway service secret in GitHub, and its output is a GitHub issue, which is
  not the paging channel.
* The boot heal and the ipc-fault recycle are NOT extended to the validation
  terminal. The 164.6.6.1 scrub already ends and relaunches that terminal after each
  validation, and a second recycler on it would race the scrub. This module only
  READS the terminal, and pages.

TWO HALVES, both called from ``run_mt5_session_monitor_tick`` after the jobs heal:

(a) ``probe_validation_terminal`` -- one credential-free ``assert_session_authorized``
    (the SAME primitive the jobs heal's first probe is, ``Mt5Client.
    assert_session_authorized``, whose mapping to a verdict kind is repeated in
    ``_probe_blocking`` below) under a short bounded lease on the validation
    terminal's key. The reading goes to ``mt5_outage_alert.note_outage_reading``
    under ``ROLE_VALIDATION``, so the existing threshold, the hourly window, the
    "decided" kinds and the one recovered notice apply unchanged.
(b) ``read_unscrubbed_validation_terminal`` -- the ROW reader D-09 (b) names for
    the ``mt5_terminal_scrub`` ``cron_runs`` rows 164.6.6.1 writes. ``_alert_scrub_
    failed`` captures at WRITE time; nothing read the row back. A row whose kind is
    anything other than ``scrubbed`` means a client's saved login or deal history
    may still be on the terminal, and pages once per row.

THE PROBE NEVER LOGS IN. It sends no credential, changes no account, never touches
the scrub-owed mark and does not register as an unfinished validation probe (the
scrub's W-1 gate waits on those). Its lease is held for ``HOLDER_VALIDATION`` but no
login is recorded, so ``mt5_terminal_lease`` sees no holder change and writes no
handover row (pinned by ``tests/test_mt5_validation_liveness.py``). Its lease acquire
is SHORT and BOUNDED (``_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S``): a validation that holds
the terminal makes the probe a ``busy_skip``, never a queue ahead of a human. A
``busy_skip`` is a ``not_measured`` reading that EXTENDS an outage run, because a
terminal held through every tick is not proven alive.

CADENCE. The monitor loop is sequential (wait, then tick), so these two calls run
after the jobs heal's own ``wait_for`` and stretch one tick by at most
``PROBE_TICK_BOUND_S + READ_TICK_BOUND_S``. ``PROBE_TICK_BOUND_S`` covers the lease
release RPC and the two inline open-page calls of a credited post-restart recovery
(Phase 245). They do not enter
``_MT5_SESSION_POLL_INTERVAL_FLOOR_S``: that floor protects the jobs heal's own
abandon arm, which a call running AFTER the heal cannot pre-empt.

NOTHING HERE RAISES. A raise reaches ``main.lifespan``'s ``_crash_handler``, which
stops the dispatch, watchdog and enqueue loops behind a green ``/health``. Each public
coroutine is exactly one ``try`` with the IN-06 handler shape, pinned by the shared
predicate. NOTHING HERE LOGS a host, port, login or server: kinds and codes only.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Final

from services import ops_alert, ops_alert_open
from services.ops_alert import await_delivery
from services.db import db_execute, get_supabase, rows
from services.mt5_client import (
    MT5_REQUEST_TIMEOUT_S,
    Mt5Client,
    Mt5ClientError,
    mt5_terminal_key,
)
from services.mt5_concurrency import (
    Mt5TerminalBusyError,
    Mt5TerminalLeaseUnavailableError,
    mt5_terminal_lease,
)
from services.mt5_handover import (
    HOLDER_VALIDATION,
    SITE_VALIDATION_LIVENESS,
    _normalize_site,
)
from services.mt5_outage_alert import ROLE_VALIDATION, note_outage_reading
from services.mt5_relogin import (
    _MT5_NO_AUTHORIZED_ACCOUNT_CODE,
    _MT5_RELOGIN_CONNECT_SLACK_S,
    _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S,
    read_env_validation_gateway_endpoint,
    log_mt5_terminal_build,
)
from services.mt5_xlease import (
    _MT5_XLEASE_MIN_ATTEMPT_S,
    _MT5_XLEASE_RPC_TIMEOUT_S,
    xlease_miss_level,
)
from services.mt5_session_episodes import (
    KIND_ALREADY_AUTHORIZED,
    KIND_BUDGET_ABANDONED,
    KIND_BUSY_SKIP,
    KIND_GATEWAY_NOT_CONFIGURED,
    KIND_IPC_FAULT,
    KIND_NO_AUTHORIZED_ACCOUNT,
    classify_reading,
)
from services.mt5_terminal_scrub import (
    _RELAUNCH_STATUSES,
    _SCRUB_KINDS,
    _SCRUB_RECORD_TIMEOUT_S,
    MT5_TERMINAL_SCRUB_CRON_NAME,
    SCRUB_KIND_SCRUBBED,
)

logger = logging.getLogger("quantalyze.analytics.mt5_validation_liveness")

#: The reading kind for a probe that raised something other than the typed
#: ``Mt5ClientError`` (the rpyc connect failing, a fenced zombie). The gateway did
#: not answer, so it is ``not_measured`` and counts toward the run. Not a decided
#: kind: it pages at the threshold.
KIND_PROBE_FAILED: Final[str] = "probe_failed"

#: The blocking probe's own bound: two rpyc request timeouts (the bare
#: ``initialize()``, which carries a shorter millisecond ceiling inside it, and since
#: Phase 307 the build read, so a slow build read cannot cost the reading) plus the connect
#: slack the jobs heal uses, because ``rpyc.classic.connect`` has no timeout of its own
#: and the client is built inside this bounded thread.
_PROBE_THREAD_BOUND_S: Final[float] = (
    2 * MT5_REQUEST_TIMEOUT_S + _MT5_RELOGIN_CONNECT_SLACK_S
)

#: The most ``ops_alert_open`` calls the tracker awaits inline on ONE probe reading. A
#: recovery after a restart reads the record
#: (``mt5_outage_alert._durable_recovery_request``) and, when the notice's outcome is
#: already decided as ``page`` returns, closes it inline (``_finish_recovered``, from
#: ``_send_recovered``'s ``delivery.done()`` branch). An outage reading writes once,
#: and a normal recovery closes once.
#: ``tests/test_mt5_validation_liveness.py`` MEASURES this count and fails when the
#: probe makes more.
_PROBE_TRACKER_OPEN_PAGE_CALLS: Final[int] = 2

#: The monitor tick's bound on the whole probe call, as the sum of every bound the
#: probe awaits, one term per line below:
#:
#: * ``_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S``: the bounded lease acquire;
#: * ``_MT5_XLEASE_MIN_ATTEMPT_S``: the acquire's documented one-time overshoot of
#:   that bound (``mt5_xlease`` says it overshoots "by at most this much, once");
#: * ``_PROBE_THREAD_BOUND_S``: the blocking probe in its thread;
#: * ``_MT5_XLEASE_RPC_TIMEOUT_S``: the Phase 230 lease release RPC, which
#:   ``mt5_terminal_lease`` awaits in its ``finally`` INSIDE the probe's ``async with``;
#: * ``_PROBE_TRACKER_OPEN_PAGE_CALLS`` times ``ops_alert_open._OPEN_PAGE_TIMEOUT_S``:
#:   the tracker's inline open-page calls. A notice still awaiting Sentry's
#:   confirmation is closed by a held task instead, so this is the upper case.
#:   ``page`` itself returns at once (a Sentry capture, confirmed by a held task).
#:
#: A bound below that sum cancels the probe mid-close and leaves the record open. A
#: longer bound cannot overlap two ticks: the monitor loop is sequential.
PROBE_TICK_BOUND_S: Final[float] = (
    _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S
    + _MT5_XLEASE_MIN_ATTEMPT_S
    + _PROBE_THREAD_BOUND_S
    + _MT5_XLEASE_RPC_TIMEOUT_S
    + _PROBE_TRACKER_OPEN_PAGE_CALLS * ops_alert_open._OPEN_PAGE_TIMEOUT_S
)


def _probe_blocking(host: str, port: int) -> tuple[str, int | None]:
    """The blocking probe, run under ``to_thread`` inside the lease.

    Returns ``(kind, code)`` -- the same three-way mapping the jobs heal's first
    probe makes (``mt5_relogin._heal_blocking``): a clean probe is
    ``already_authorized``; code ``-6`` is ``no_authorized_account`` (the bridge
    answered and NO account is authorized); any other code is an ``ipc_fault``.

    ⛔ CREDENTIAL-FREE. It calls ``assert_session_authorized`` and, once that passed,
    the build read (``log_mt5_terminal_build``, Phase 307), and nothing else: never ``initialize_with_credentials``, never ``login``, never a recycle or a
    scrub verb. The client is built HERE, inside the thread, because its rpyc connect
    has no timeout of its own and only the caller's ``wait_for`` bounds it. ``close``
    touches only our own socket and is exempt from the session fence.
    """
    client = Mt5Client(host, port)
    try:
        try:
            client.assert_session_authorized()
        except Mt5ClientError as err:
            if err.code == _MT5_NO_AUTHORIZED_ACCOUNT_CODE:
                return KIND_NO_AUTHORIZED_ACCOUNT, err.code
            return KIND_IPC_FAULT, err.code
        log_mt5_terminal_build(client, terminal="validation")
        return KIND_ALREADY_AUTHORIZED, None
    finally:
        client.close()


async def probe_validation_terminal(*, poll_interval_s: float) -> None:
    """Measure the validation terminal once and feed the outage tracker. NEVER raises.

    ORDER: the validation endpoint (absent -> a COUNTED ``gateway_not_configured``
    reading, never a silent skip), the short bounded lease on its key, the
    credential-free probe off the loop, then ``classify_reading`` and the tracker.
    Every outcome is a reading: busy -> ``busy_skip``, a lease database that could not be
    reached -> ``probe_failed``, the thread bound ->
    ``budget_abandoned`` (the thread is NOT cancelled; the lease release bumps the
    generation and fences it), any other raise -> ``probe_failed``. Only a measured
    ``authorized`` reading can end an outage run.
    """
    try:
        endpoint = read_env_validation_gateway_endpoint()
        if endpoint is None:
            kind: str = KIND_GATEWAY_NOT_CONFIGURED
            code: int | None = None
        else:
            host, port = endpoint
            try:
                async with mt5_terminal_lease(
                    mt5_terminal_key(host, port),
                    wait_s=_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S,
                    holder=HOLDER_VALIDATION,
                    site=SITE_VALIDATION_LIVENESS,
                ):
                    kind, code = await asyncio.wait_for(
                        asyncio.to_thread(_probe_blocking, host, port),
                        timeout=_PROBE_THREAD_BOUND_S,
                    )
            except Mt5TerminalLeaseUnavailableError:
                # Phase 230 round 1 (SF-M1): a busy SUBCLASS, so it must come first. The
                # lease database could not be asked, which is not "the terminal is in
                # use" - the probe failed to run, and it is counted as such.
                # Phase 245 ALERTPAGE (ALRT-04): said aloud at ERROR, as the heal's own
                # arm does. Closed literal and the class name only: no host, port,
                # login or server.
                # Phase 307 D-15: ERROR from the second miss in a row.
                logger.log(
                    xlease_miss_level(SITE_VALIDATION_LIVENESS),
                    "mt5 validation liveness: the terminal lease database could not "
                    "be asked (Mt5TerminalLeaseUnavailableError), so the probe did "
                    "not run and is counted as probe_failed"
                )
                kind, code = KIND_PROBE_FAILED, None
            except Mt5TerminalBusyError:
                kind, code = KIND_BUSY_SKIP, None
            except asyncio.TimeoutError:
                kind, code = KIND_BUDGET_ABANDONED, None
            except Exception as exc:  # noqa: BLE001 - a failed probe is a reading
                logger.error(
                    "mt5 validation liveness: the probe raised and is counted as "
                    "not measured (exc_class=%s)",
                    type(exc).__name__,
                )
                kind, code = KIND_PROBE_FAILED, None
        reading = classify_reading(kind, code)
        logger.info(
            "mt5 validation liveness: state=%s kind=%s code=%s",
            reading.state,
            reading.kind,
            reading.code,
        )
        await note_outage_reading(
            ROLE_VALIDATION,
            reading.state,
            reading.kind,
            reading.code,
            poll_interval_s=poll_interval_s,
        )
    except Exception as exc:  # noqa: BLE001 - the control; see the module docstring
        try:
            logger.error(
                "mt5 validation liveness: the probe did not complete - the "
                "monitor tick continues (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.error(
                "mt5 validation liveness: the probe did not complete, and the "
                "failure could not be described"
            )


# --------------------------------------------------------------------------- #
# (b) The ROW reader for ``mt5_terminal_scrub`` (D-09 (b))
# --------------------------------------------------------------------------- #

#: The ``ops_alert`` source for a scrub row that is not ``scrubbed``.
_SCRUB_SOURCE: Final[str] = "mt5_terminal_scrub"

#: The cause for a ``metadata.kind`` outside the scrub's closed set. Never dropped:
#: a row the reader cannot read is still a row that did not say "scrubbed".
_CAUSE_UNRECOGNISED: Final[str] = "unrecognised"

_RECOVERED_PREFIX: Final[str] = "recovered_from_"

#: The bound on the one ``cron_runs`` read. A read is the same order of work as the
#: scrub's one-row INSERT (``_SCRUB_RECORD_TIMEOUT_S``, 5 s), so it is derived from
#: it, not hand-picked: a retuned record timeout carries through.
_READ_TIMEOUT_S: Final[float] = _SCRUB_RECORD_TIMEOUT_S

#: The monitor tick's bound on the whole reader call. The worst case is a recovery:
#: the batch read, the open-page read of the restart check, the wait for the
#: recovered notice's outcome (``_DELIVERY_WAIT_S``: the bound of the Sentry
#: confirmation plus slack) and the close. An outage page is awaited too, one wait per
#: row (Phase 304 D-16), so several slow answers in one batch can be cut short; the
#: delivered rows are behind the cursor and the next tick resumes at the next one. The
#: reader awaits its own recovery, unlike the tracker, because it records no reading
#: that a slow notice could cost.
READ_TICK_BOUND_S: Final[float] = (
    _READ_TIMEOUT_S
    + ops_alert_open._OPEN_PAGE_TIMEOUT_S
    + ops_alert._DELIVERY_WAIT_S
    + ops_alert_open._OPEN_PAGE_TIMEOUT_S
)

#: Consecutive failed scrub-row reads that page ``reader_failed`` (Phase 246
#: ALERTREADERS, SCRUB-F6): about 30 minutes at the monitor's default 600 s poll
#: interval (``mt5_session_monitor._MT5_SESSION_POLL_INTERVAL_DEFAULT_S``, named
#: here and not imported: the monitor imports this module). Small enough to page a
#: dead reader within the hour, large enough that one blip does not.
_READER_FAILED_THRESHOLD: Final[int] = 3

#: Rows one read returns (Phase 246 ALERTREADERS, SCRUB-CURSOR). A scrub writes one row
#: per validation attempt, so ten between two ticks is a burst, not a rate; the rest of a
#: larger backlog drains over the next ticks, oldest first, with no row skipped.
_SCRUB_BATCH_LIMIT: Final[int] = 10

#: How far back a process with no cursor looks (SCRUB-CURSOR). Twice
#: ``mt5_session_monitor._MT5_SESSION_POLL_INTERVAL_CEILING_S`` (named here and not
#: imported: the monitor imports this module): it covers a row written in the last tick
#: interval before a shutdown plus the redeploy gap, and no more, so a redeploy neither
#: re-pages a long-recovered history nor misses a row the previous process could not read.
_COLD_LOOKBACK_S: Final[float] = 7200.0


def _utcnow() -> datetime:
    """The module's one clock seam (tests monkeypatch it)."""
    return datetime.now(timezone.utc)


@dataclass
class _ScrubReaderState:
    """In-process memory of what this reader already paged.

    A redeploy forgets it, so the non-scrubbed rows after the newest ``scrubbed`` row
    inside ``_COLD_LOOKBACK_S`` re-page ONCE after a deploy. That is accepted: it costs
    an extra page for a state that is still true (the terminal was not scrubbed). The
    page's recovery is NOT accepted as
    lost (review WR-01): an open page is also recorded in ``services.ops_alert_
    open``, and the first ``scrubbed`` row of a process consults that record once,
    so a page the previous process left open still gets its recovered notice.

    The failed-read counter below (Phase 246, SCRUB-F6) is process-local and is NOT
    written to ``ops_alert_open``: that table keeps ONE row per source with the
    FIRST cause, so a ``reader_failed`` record would collide with a row page's
    record (RESEARCH Open Question 3). Documented limit: a redeploy mid-episode
    loses the ``reader_failed`` recovered notice, and a reader that is still failing
    pages again after three more failures.
    """

    last_paged_identity: str | None = None
    outstanding_cause: str | None = None
    outstanding_since: datetime | None = None
    #: The durable open-page record (``services.ops_alert_open``) has landed for the
    #: outstanding page (review WR-01). Retried on the tick until it does.
    recorded: bool = False
    #: The durable record was consulted (or closed) in this process; a failed read
    #: does not set it, so "could not look" is retried.
    restart_checked: bool = False
    #: Consecutive failed reads; reset by the first good read.
    read_failures: int = 0
    #: ``reader_failed`` was paged for the current run of failures (one page per
    #: episode, however long it lasts).
    reader_paged: bool = False
    #: When the current run of failed reads began (the page's ``since``).
    reader_failed_since: datetime | None = None
    #: The last examined row's ``completed_at`` text as stored (Phase 246, SCRUB-CURSOR);
    #: ``None`` until this process has examined a row (the cold start).
    cursor_completed_at: str | None = None
    #: Identities of the rows already examined AT ``cursor_completed_at``. PostgREST
    #: cannot compare ``(completed_at, id)`` as a tuple, so the read is ``>=`` the
    #: timestamp and this set drops the ties already seen.
    ids_at_cursor: set[str] = field(default_factory=set)
    #: The last examined row when it was ``scrubbed``; ``None`` once a non-scrubbed row
    #: follows it. A cursor does not re-read it, so a restart check that could not finish
    #: (record unreadable, close failed, notice undelivered) retries from here, once per tick.
    pending_restart_row: dict[str, Any] | None = None


_SCRUB_STATE = _ScrubReaderState()


def _reset_validation_liveness_state_for_tests() -> None:
    """Test-only: forget the reader's paged row and outstanding page."""
    global _SCRUB_STATE
    _SCRUB_STATE = _ScrubReaderState()


def _parse_completed_at(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _count(value: object) -> str:
    """A metadata count as it may reach a page: an int, else ``unknown``."""
    return str(value) if isinstance(value, int) and not isinstance(value, bool) else "unknown"


def _scrub_row_detail(kind: str, metadata: dict[str, Any]) -> str:
    """The page's detail, built from the row's CLOSED key set only.

    The row carries no account, login, server, host or port; every string below is
    still checked against its closed set, and the whole text goes through
    ``scrub_alert_detail`` regardless.
    """
    site = metadata.get("site")
    relaunch = metadata.get("relaunch_status")
    detail = (
        f"kind={kind} "
        f"site={_normalize_site(site)} "
        f"relaunch_status={relaunch if relaunch in _RELAUNCH_STATUSES else 'unrecognised'} "
        f"refused={_count(metadata.get('refused'))} "
        f"accounts_deleted={_count(metadata.get('accounts_deleted'))} "
        f"accounts_errors={_count(metadata.get('accounts_errors'))} "
        f"trades_deleted={_count(metadata.get('trades_deleted'))} "
        f"trades_errors={_count(metadata.get('trades_errors'))} "
        f"profile_accounts_found={_count(metadata.get('profile_accounts_found'))} "
        f"profile_errors={_count(metadata.get('profile_errors'))}"
    )
    return ops_alert.scrub_alert_detail(detail)


def _row_cause(kind: str, identity: str) -> str:
    """A row's page cause: ``<kind>:<md5-8 of its identity>`` (SCRUB-N3).

    The tag is IN the cause because every dedupe below ``ops_alert.page`` keys on the
    cause: the hourly window is ``(source, cause, event)`` and the Sentry fingerprint is
    ``[ops_alert, source, cause, event]`` with a per-fingerprint credit. A second failure
    of the same kind inside the hour used to share all three with the first and reached
    nobody. A window bypass alone would still be swallowed by the credit rule; putting the
    row in the cause makes it a new window key, a new credit key and a new Sentry issue in
    one move, with no edit to ``ops_alert``. The identity is hashed so the page carries
    no raw row id.
    """
    tag = hashlib.md5(identity.encode(), usedforsecurity=False).hexdigest()[:8]
    return f"{kind}:{tag}"[:64]


def _row_metadata(row: dict[str, Any]) -> dict[str, Any]:
    raw_meta = row.get("metadata")
    return raw_meta if isinstance(raw_meta, dict) else {}


def _row_identity(row: dict[str, Any]) -> str:
    row_id = row.get("id")
    return str(row_id) if row_id is not None else f"completed_at:{row.get('completed_at')}"


async def _read_scrub_rows() -> list[dict[str, Any]]:
    """The scrub rows this reader has not examined yet, OLDEST first (SCRUB-CURSOR).

    One select of ``id,completed_at,metadata`` on the scrub cron name, at most
    ``_SCRUB_BATCH_LIMIT`` rows NOT yet examined.

    * Warm (a cursor is set): ``completed_at >= cursor``, ascending on ``completed_at``
      then ``id``; the rows at the cursor's own timestamp whose identity was already
      examined are dropped.
    * Cold (first read of a process): ``completed_at >= now - _COLD_LOOKBACK_S``, newest
      first, then reversed; every row before the newest ``scrubbed`` row is dropped (it is
      history that scrub recovered), and that scrubbed row is KEPT so the restart check
      still sees it.

    The warm select asks for ``_SCRUB_BATCH_LIMIT`` plus the number of rows already
    examined at the cursor's timestamp: those ties come back again (the bound is ``>=``)
    and must not take a slot from a row not yet read. Without that, ``_SCRUB_BATCH_LIMIT``
    already-seen rows sharing one timestamp would stall the cursor for good, and a
    one-row cursor would cost a slot every tick. One limit is accepted: a cold start keeps
    at most one batch.
    """
    supabase = get_supabase()
    state = _SCRUB_STATE
    cursor = state.cursor_completed_at
    warm = cursor is not None
    lower = (
        cursor
        if cursor is not None
        else (_utcnow() - timedelta(seconds=_COLD_LOOKBACK_S)).isoformat()
    )
    limit = _SCRUB_BATCH_LIMIT + (len(state.ids_at_cursor) if warm else 0)

    def _select() -> Any:
        return (
            supabase.table("cron_runs")
            .select("id,completed_at,metadata")
            .eq("cron_name", MT5_TERMINAL_SCRUB_CRON_NAME)
            .gte("completed_at", lower)
            .order("completed_at", desc=not warm)
            .order("id", desc=not warm)
            .limit(limit)
            .execute()
        )

    found = rows(await db_execute(_select))
    if warm:
        seen = state.ids_at_cursor
        return [
            row
            for row in found
            if not (row.get("completed_at") == cursor and _row_identity(row) in seen)
        ]
    oldest_first = list(reversed(found))
    newest_scrubbed = max(
        (
            index
            for index, row in enumerate(oldest_first)
            if _row_metadata(row).get("kind") == SCRUB_KIND_SCRUBBED
        ),
        default=None,
    )
    return oldest_first if newest_scrubbed is None else oldest_first[newest_scrubbed:]


def _advance_scrub_state(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Apply ONE scrub row to the reader's state; return the page to send.

    Synchronous and awaitless on purpose. ONE page per row (by id), recovered on
    the first ``scrubbed`` row after a page, nothing for a ``scrubbed`` row with no
    page outstanding and nothing when no row exists at all (no validation has run
    since 164.6.6.1 shipped is not an outage). Called once per row of a batch, oldest
    first (Phase 246, SCRUB-CURSOR); an outage's cause carries the row's own tag
    (``_row_cause``, SCRUB-N3), the recovered cause names the outstanding one.
    """
    if row is None:
        return None
    metadata = _row_metadata(row)
    raw_kind = metadata.get("kind")
    state = _SCRUB_STATE
    state.pending_restart_row = row if raw_kind == SCRUB_KIND_SCRUBBED else None

    if raw_kind == SCRUB_KIND_SCRUBBED:
        if state.outstanding_cause is None:
            return None
        request: dict[str, Any] = {
            "source": _SCRUB_SOURCE,
            "cause": (_RECOVERED_PREFIX + state.outstanding_cause)[:64],
            "event": "recovered",
            "since": state.outstanding_since,
            "detail": _scrub_row_detail(SCRUB_KIND_SCRUBBED, metadata),
        }
        state.outstanding_cause = None
        state.outstanding_since = None
        state.recorded = False
        return request

    kind = raw_kind if isinstance(raw_kind, str) and raw_kind in _SCRUB_KINDS else None
    kind = kind or _CAUSE_UNRECOGNISED
    identity = _row_identity(row)
    if identity == state.last_paged_identity:
        return None
    since = _parse_completed_at(row.get("completed_at"))
    cause = _row_cause(kind, identity)
    state.last_paged_identity = identity
    state.outstanding_cause = cause
    state.outstanding_since = since
    return {
        "source": _SCRUB_SOURCE,
        "cause": cause,
        "event": "outage",
        "since": since,
        "detail": _scrub_row_detail(kind, metadata),
    }


async def _scrub_restart_recovery(
    row: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """The recovered notice owed for a page the PREVIOUS process left open.

    Only a ``scrubbed`` newest row is a recovery, and only when this process holds no
    outstanding page of its own (``_advance_scrub_state`` answered None). Consulted
    once per process; a failed read is retried on the next tick (review WR-01).
    """
    state = _SCRUB_STATE
    if row is None or state.restart_checked:
        return None
    metadata = _row_metadata(row)
    if metadata.get("kind") != SCRUB_KIND_SCRUBBED:
        return None
    try:
        found = await ops_alert_open.read_open_page(_SCRUB_SOURCE)
    except Exception as exc:  # noqa: BLE001 - retried on the next tick
        logger.error(
            "mt5 validation liveness: the open-page record could not be read; "
            "the restart recovery is retried on the next tick (exc_class=%s)",
            type(exc).__name__,
        )
        return None
    state.restart_checked = True
    if found is None:
        return None
    return {
        "source": _SCRUB_SOURCE,
        "cause": (_RECOVERED_PREFIX + found.cause)[:64],
        "event": "recovered",
        "since": found.since,
        "detail": _scrub_row_detail(SCRUB_KIND_SCRUBBED, metadata),
    }


async def _close_after_recovered(delivery: object) -> None:
    """Close the open-page record IF a channel took the recovered notice.

    The notice is one-shot (this process forgot the page the moment it recovered),
    so the record is the only thing that can make it be sent again (review
    WR-R2-01). It is closed only on a delivered notice. In every other case,
    including a cancelled wait (the monitor tick is bounded), the restart check is
    left to run again: the next tick finds the open record under a ``scrubbed`` row
    and sends the notice once more.
    """
    closed = False
    try:
        if not await await_delivery(delivery):
            logger.error(
                "mt5 validation liveness: the recovered notice reached no channel; "
                "the open-page record stays open and the next tick sends it again"
            )
            return
        closed = await ops_alert_open.close_open_page(_SCRUB_SOURCE)
    finally:
        if not closed:
            # Kept open on purpose, so mark it stale: a NEW incident that records
            # first replaces it instead of inheriting its cause and `since`. This
            # includes a cancelled wait (the monitor tick is bounded; review
            # WR-R3-03).
            ops_alert_open.mark_open_page_stale(_SCRUB_SOURCE)
        _SCRUB_STATE.restart_checked = closed


async def note_scrub_reader_failure() -> None:
    """Count one failed scrub-row read; page ``reader_failed`` at the threshold.

    NEVER raises (IN-06 shape). Public because the monitor's reader-bound arm calls
    it: a reader cancelled by ``READ_TICK_BOUND_S`` cannot update its own state.
    """
    try:
        state = _SCRUB_STATE
        state.read_failures += 1
        if state.reader_failed_since is None:
            state.reader_failed_since = _utcnow()
        if (
            state.read_failures >= _READER_FAILED_THRESHOLD
            and not state.reader_paged
        ):
            delivery = await ops_alert.page(
                _SCRUB_SOURCE,
                "reader_failed",
                event="outage",
                since=state.reader_failed_since,
                detail=ops_alert.scrub_alert_detail(
                    f"consecutive failed scrub-row reads={state.read_failures}"
                ),
            )
            # Credited only on delivery (review SFH-M3): a page no channel took leaves
            # `reader_paged` False, so the next failed read sends it again.
            state.reader_paged = await await_delivery(delivery)
    except Exception as exc:  # noqa: BLE001 - the control; see the module docstring
        try:
            logger.error(
                "mt5 validation liveness: the scrub-row reader's failure counter "
                "did not complete - the monitor tick continues (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.error(
                "mt5 validation liveness: the scrub-row reader's failure counter "
                "did not complete, and the failure could not be described"
            )


async def _note_scrub_reader_success(*, send_notice: bool) -> None:
    """A read returned and its batch is done: end a ``reader_failed`` episode.

    NEVER raises (IN-06 shape). Only an episode that paged has a notice owed. The
    notice stays owed until its delivery resolves True (review SFH-M3), so a recovery
    no channel took is sent again on the next good read. ``send_notice`` is False
    when this tick's row work already speaks for the reader: a row recovery sent, or a
    row page still open. ``ops_alert`` admits ONE recovery per source per window
    whatever cause it names, so a reader notice sent beside a row recovery would
    suppress it and hand back this notice's outcome, and the durable record would then
    be closed on someone else's delivery (review WR-04). The episode ends silently
    then: the row page or recovery proves the read works.
    """
    try:
        state = _SCRUB_STATE
        if not state.reader_paged:
            state.reader_failed_since = None
            return
        if not send_notice:
            state.reader_paged = False
            state.reader_failed_since = None
            return
        delivery = await ops_alert.page(
            _SCRUB_SOURCE,
            "recovered_from_reader_failed",
            event="recovered",
            since=state.reader_failed_since,
            detail=ops_alert.scrub_alert_detail(
                "the scrub-row read succeeded again"
            ),
        )
        if await await_delivery(delivery):
            state.reader_paged = False
            state.reader_failed_since = None
    except Exception as exc:  # noqa: BLE001 - the control; see the module docstring
        try:
            logger.error(
                "mt5 validation liveness: the scrub-row reader's recovery notice "
                "did not complete - the monitor tick continues (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.error(
                "mt5 validation liveness: the scrub-row reader's recovery notice "
                "did not complete, and the failure could not be described"
            )


async def _counted_scrub_read() -> list[dict[str, Any]]:
    """One bounded read of the scrub rows, counted either way (Phase 246, SCRUB-F6).

    A read that raises or times out feeds ``note_scrub_reader_failure`` and is
    re-raised to the guard in ``read_unscrubbed_validation_terminal``, which says it
    aloud at ERROR; a read that returns resets the failed-read count. The feed lives
    here and not in that guard's handler because the never-raises predicate allows the
    handler exactly one statement (IN-06). Only the READ is counted: a later raise (a
    page, a record write) is not a failed read. The failure feed never raises. A failed
    read leaves the cursor where it was: only ``_advance_cursor`` moves it. The
    ``reader_failed`` recovery notice is NOT sent here: it waits for the batch, so it
    cannot suppress a row recovery in the same batch (review WR-04).
    """
    try:
        batch = await asyncio.wait_for(_read_scrub_rows(), timeout=_READ_TIMEOUT_S)
    except Exception:
        await note_scrub_reader_failure()
        raise
    _SCRUB_STATE.read_failures = 0
    return batch


def _advance_cursor(row: dict[str, Any]) -> None:
    """Move the cursor onto an examined row (SCRUB-CURSOR).

    A new timestamp restarts the identity set; the same timestamp extends it. A row
    with no ``completed_at`` text cannot be placed and leaves the cursor alone.
    """
    state = _SCRUB_STATE
    completed_at = row.get("completed_at")
    if not isinstance(completed_at, str):
        return
    if completed_at == state.cursor_completed_at:
        state.ids_at_cursor.add(_row_identity(row))
    else:
        state.cursor_completed_at = completed_at
        state.ids_at_cursor = {_row_identity(row)}


async def _send_scrub_page(request: dict[str, Any]) -> bool:
    """Page one request; a recovered notice also closes its durable record.

    Returns whether the reader may move past the row. For an outage page that is the
    delivery outcome (Phase 304 D-16): a page Sentry did not take, or a wait the
    tick bound cancelled, forgets the paged row so the next tick pages it again. For
    a recovered notice it is True: its retry lives in the durable record.
    """
    delivery = await ops_alert.page(
        request["source"],
        request["cause"],
        event=request["event"],
        since=request["since"],
        detail=request["detail"],
    )
    if request["event"] == "recovered":
        await _close_after_recovered(delivery)
        return True
    delivered = False
    try:
        delivered = await await_delivery(delivery)
    finally:
        if not delivered:
            _SCRUB_STATE.last_paged_identity = None
    return delivered


async def read_unscrubbed_validation_terminal() -> None:
    """Page once per ``mt5_terminal_scrub`` row that is not ``scrubbed``. NEVER raises.

    D-09 (b), Phase 246 SCRUB-CURSOR. The 164.6.6.1 scrub writes one point-event row
    per attempt and captures at write time; this reads EVERY row written since its last
    tick (a cursor on ``(completed_at, id)``, ``_SCRUB_BATCH_LIMIT`` rows a tick, oldest
    first) and pages each non-scrubbed one under its own row-identity cause, so a second
    failure of the same kind inside the hour is a page of its own (SCRUB-N3). A
    ``refused`` / ``failed`` / ``abandoned`` / ``relaunch_unverified`` / ``skipped_*`` row
    means a client's saved login or deal history may still be on the validation terminal.
    The first ``scrubbed`` row after a page sends one recovered notice, and the batch
    STOPS there (one recovery a tick keeps the tick inside ``READ_TICK_BOUND_S``; the
    rest is read next tick). An outage page Sentry did not take holds the cursor at its
    row (Phase 304 D-16): the batch stops there, and the next tick pages that row again
    before the rows after it. A process with no cursor reads only the last
    ``_COLD_LOOKBACK_S`` and keeps the tail after the newest ``scrubbed`` row (see
    ``_read_scrub_rows``). A read that raises or times out is logged at ERROR and counted
    (SCRUB-F6): three in a row page ``reader_failed``, and the first good read after that
    sends one recovered notice. The tick continues either way: an unreadable sink is not
    evidence of health.

    ⚠️ State is in-process (see ``_ScrubReaderState``): a redeploy forgets the cursor, so
    the unrecovered tail inside the lookback re-pages once after a deploy. The OPEN page
    is also recorded durably (``services.ops_alert_open``, review WR-01), so a page the
    previous process left open still gets its recovered notice when the newest row it
    reads is ``scrubbed``; that check runs once per tick, after the batch.
    """
    try:
        batch = await _counted_scrub_read()
        state = _SCRUB_STATE
        recovered = False
        for row in batch:
            request = _advance_scrub_state(row)
            if request is not None:
                # A cold reader has no cursor to hold, and its next cold read drops
                # this row once a later `scrubbed` one exists (Phase 304 D-16). Set
                # before the wait, so a cancelled tick keeps the position too.
                if state.cursor_completed_at is None:
                    state.cursor_completed_at = row.get("completed_at")
                if not await _send_scrub_page(request):
                    break
                recovered = request["event"] == "recovered"
            _advance_cursor(row)
            if recovered:
                break
        if (
            not recovered
            and not state.restart_checked
            and state.pending_restart_row is not None
        ):
            request = await _scrub_restart_recovery(state.pending_restart_row)
            if request is not None:
                recovered = await _send_scrub_page(request)
        # The reader's own recovery goes LAST and only when no row page speaks for it
        # (review WR-04): a row recovery sent this tick, or a row page still open
        # whose own recovery must not be suppressed later, makes it redundant.
        await _note_scrub_reader_success(
            send_notice=not recovered and state.outstanding_cause is None
        )
        if (
            state.outstanding_cause is not None
            and not state.recorded
            and await ops_alert_open.record_open_page(
                _SCRUB_SOURCE, state.outstanding_cause, state.outstanding_since
            )
        ):
            state.recorded = True
    except Exception as exc:  # noqa: BLE001 - the control; see the module docstring
        try:
            logger.error(
                "mt5 validation liveness: the scrub-row reader did not complete - "
                "the monitor tick continues (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 - IN-06 shape, no await inside
            logger.error(
                "mt5 validation liveness: the scrub-row reader did not complete, "
                "and the failure could not be described"
            )
