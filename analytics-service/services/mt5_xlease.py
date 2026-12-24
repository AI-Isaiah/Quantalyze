"""The cross-process half of the ONE MT5 terminal lease (Phase 230 MT5NIGHTLY, MT5D-02).

WHY THIS EXISTS. ``services.mt5_concurrency._MT5_TERMINAL_LOCKS`` is an
``asyncio.Lock`` per process, so it serializes the shared Wine terminal only inside
one Railway service. The backfill worker's nightly derive (00:40Z) and the API
process's holdings poll (01:00Z) are two processes that log the ONE terminal into
different accounts at the same time; the derive's MT5CONC-02 login bracket then
refuses the read and the job is retried (230-DISCUSSION-LOG R-1 to R-3). Founder
decision D-01 (2026-11-25): one lease row per terminal in the database, "taken by
every MT5 terminal user: derive, holdings poll, balance sync, key validation".

This module is the client of that row. ``mt5_terminal_lease`` takes it AFTER its
in-process lock and BEFORE its body runs, so every production site already holds it
and no second lock registry or second lease helper exists. The row is the SQL half,
``supabase/migrations/20261126140000_mt5_terminal_lease.sql`` (plan 01): three
``SECURITY DEFINER`` RPCs, ``acquire_mt5_terminal_lease``,
``renew_mt5_terminal_lease`` and ``release_mt5_terminal_lease``, each returning
``boolean``. Free means the owner token is NULL or expired on the DATABASE clock; a
same-token acquire is idempotent; release clears the token; renew matches the token
regardless of expiry.

LEAF RULE. This module may import only ``services.db`` and ``services.mt5_handover``,
never ``services.job_worker``, ``main_worker`` or ``services.mt5_concurrency``
(``mt5_concurrency`` imports THIS module; the reverse would be a cycle). It therefore
raises its own plain exceptions, ``XLeaseBoundExpired`` and ``XLeaseUnavailable``,
which ``mt5_terminal_lease`` translates, and it never imports the epoch registry: the
self-fence is a callback (DEC-02-C).

DECISIONS (plan 230-02):
  * DEC-02-A. The database release runs INSIDE the local hold, in a nested
    try/finally in ``mt5_terminal_lease``, before ``lock.release()``. An in-process
    successor therefore never meets its own predecessor's row, which keeps the
    ``mt5_xlease_waited`` event a clean CROSS-PROCESS signal (the seven nights count
    it). Cancellation cannot strand the local lock: the nested ``finally`` still
    releases it.
  * DEC-02-B. Leaf with its own exceptions (above).
  * DEC-02-C. The self-fence is the ``on_lost`` callback.
  * DEC-02-D. The digest is ``sha256("mt5-terminal-lease/v1\\x00" + key.strip().lower())``.
    Lower-casing applies to the digest only, never to the in-process registry key.
  * DEC-02-E. Plain ``Final`` timing constants, no env override (the 227 pattern),
    validated at import by ``_validate_xlease_timing``.

REDACTION. Nothing this module writes to the database, logs or raises carries the raw
terminal key, a host, a port, a login or a server name. The row holds the digest, the
normalized holder and the normalized site. Exceptions carry fixed text; log lines
carry the exception CLASS NAME only.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import random
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Final, Protocol

from services.db import db_execute, get_supabase, is_missing_rpc
from services.mt5_handover import normalize_mt5_holder, normalize_mt5_site

__all__ = [
    "XLEASE_ACQUIRE_RPC",
    "XLEASE_RELEASE_RPC",
    "XLEASE_RENEW_RPC",
    "XLeaseBackend",
    "XLeaseBoundExpired",
    "XLeaseHold",
    "XLeaseRow",
    "XLeaseUnavailable",
    "acquire_terminal_xlease",
    "set_xlease_backend_for_tests",
    "terminal_lease_digest",
]

logger = logging.getLogger("quantalyze.analytics.mt5_xlease")


# --------------------------------------------------------------------------- #
# DEC-02-E — timing. Plain constants; no env override (the 227 pattern).
# --------------------------------------------------------------------------- #
def _validate_xlease_timing(
    poll_s: float,
    renew_s: float,
    ttl_s: float,
    rpc_timeout_s: float,
    error_budget_s: float,
) -> None:
    """Refuse contradictory timing constants at import, naming the broken
    inequality. Modelled on ``main_worker._validate_claim_renew_interval``.

    ``0 < poll < renew < ttl``: a poll slower than a renew, or a renew at or past the
    TTL, lets a healthy holder expire between two renewals. ``rpc_timeout < renew``:
    a renew that can outlast its own interval stacks. ``ttl >= 2 * renew +
    rpc_timeout``: the self-fence deadline (``lost_after = ttl - renew``) is at least
    one renew interval plus one RPC bound after the granting call's send, so a prompt
    grant's first renew (sent one renew interval in) gets its FULL ``rpc_timeout``
    before the fence and a single slow call never fences a healthy holder. A grant that
    lands LATE gets its first renew at once, with whatever time is left to the deadline
    (``min(rpc_timeout, lost_at - now)``), never a fence with no attempt. ``rpc_timeout < error_budget``: one
    slow call must not by itself spend the budget an unbounded caller is allowed
    (DEC-04-C).

    ⚠️ What the inequalities do NOT prove, and what does: ``ttl >= 2 * renew +
    rpc_timeout`` says nothing about the fence landing before the row expires. That is
    the renew loop's own deadline: it fences at ``send_time_of_last_success +
    (ttl - renew)``, and the database stamps the row's expiry at or after that send, so
    the fence precedes expiry by at least one renew interval (to within event-loop
    scheduling). The fence then acts at the body's NEXT MT5 round-trip, so a read
    already in flight can outlive it by up to the read bound."""
    if not 0.0 < poll_s < renew_s:
        raise ValueError(
            f"_MT5_XLEASE_POLL_S must be in (0, renew interval {renew_s}); got "
            f"{poll_s} - a poll at or above the renew interval is not a poll"
        )
    if not renew_s < ttl_s:
        raise ValueError(
            f"_MT5_XLEASE_RENEW_INTERVAL_S must be below _MT5_XLEASE_TTL_S "
            f"({ttl_s}); got {renew_s} - a renew at or past the TTL lets the row "
            f"expire between two renewals"
        )
    if not 0.0 < rpc_timeout_s < renew_s:
        raise ValueError(
            f"_MT5_XLEASE_RPC_TIMEOUT_S must be in (0, renew interval {renew_s}); "
            f"got {rpc_timeout_s} - a renew call that can outlast its interval "
            f"stacks"
        )
    if ttl_s < 2.0 * renew_s + rpc_timeout_s:
        raise ValueError(
            f"_MT5_XLEASE_TTL_S must be at least 2 * renew interval + rpc timeout "
            f"({2.0 * renew_s + rpc_timeout_s}); got {ttl_s} - the first renew "
            f"after a grant could not get its full RPC bound before the self-fence"
        )
    if not rpc_timeout_s < error_budget_s:
        raise ValueError(
            f"_MT5_XLEASE_ERROR_BUDGET_S must exceed _MT5_XLEASE_RPC_TIMEOUT_S "
            f"({rpc_timeout_s}); got {error_budget_s} - one slow call would spend the "
            f"whole error budget"
        )


_MT5_XLEASE_TTL_S: Final[float] = 90.0
_MT5_XLEASE_RENEW_INTERVAL_S: Final[float] = 20.0
#: Applied to EVERY lease RPC. The PostgREST session timeout is 120 s, so an
#: unbounded call would hold a pool thread for two minutes.
_MT5_XLEASE_RPC_TIMEOUT_S: Final[float] = 15.0
_MT5_XLEASE_POLL_S: Final[float] = 0.5
_MT5_XLEASE_POLL_JITTER_S: Final[float] = 0.25
#: The self-fence: no successful renew for this long means the lease is lost. Derived,
#: never hand-picked, so it stays under the TTL by exactly one renew interval.
_MT5_XLEASE_LOST_AFTER_S: Final[float] = (
    _MT5_XLEASE_TTL_S - _MT5_XLEASE_RENEW_INTERVAL_S
)
#: The least a single acquire RPC is given when the caller's remaining bound is
#: nearly spent. Without it a bounded caller whose local wait used the whole
#: ``wait_s`` would time out before the RPC future even started, turning a free
#: lease into "busy". It overshoots the caller's bound by at most this much, once.
_MT5_XLEASE_MIN_ATTEMPT_S: Final[float] = 0.5
#: The most acquire calls one acquisition keeps in flight at once (CR2-01). A call that
#: outlives its RPC bound is counted as an error and followed by a FRESH call (a lost
#: response resolves only at httpx's 120 s read timeout, later than the unbounded error
#: budget lasts), but never beyond this many, so a database that never answers still
#: cannot grow `pending` or the pool-thread count without limit. About
#: ``ceil(error budget / rpc timeout) + 1``: the calls an unbounded caller can start
#: before its budget gives up.
_MT5_XLEASE_MAX_INFLIGHT: Final[int] = 5

#: DEC-04-C. How long an UNBOUNDED caller (a batch job) tolerates CONSECUTIVE backend
#: errors on the acquire before it raises ``XLeaseUnavailable``: a PostgREST blip must not
#: burn a derive attempt, the quantity the seven nights count. An answer from the
#: database, True or False, resets the window. A bounded caller ignores it and keeps
#: polling to its own deadline.
_MT5_XLEASE_ERROR_BUDGET_S: Final[float] = 60.0
#: Re-log the "lease RPC is missing" ERROR at most this often (the 227
#: ``_RENEW_UNAVAILABLE_RELOG_S`` cadence). Never latched: PGRST202 also fires on a
#: parameter-signature drift, so one line per process would hide a persistent fault
#: (DEC-04-B).
_MT5_XLEASE_UNAVAILABLE_RELOG_S: Final[float] = 900.0

_validate_xlease_timing(
    _MT5_XLEASE_POLL_S,
    _MT5_XLEASE_RENEW_INTERVAL_S,
    _MT5_XLEASE_TTL_S,
    _MT5_XLEASE_RPC_TIMEOUT_S,
    _MT5_XLEASE_ERROR_BUDGET_S,
)

XLEASE_ACQUIRE_RPC: Final[str] = "acquire_mt5_terminal_lease"
XLEASE_RENEW_RPC: Final[str] = "renew_mt5_terminal_lease"
XLEASE_RELEASE_RPC: Final[str] = "release_mt5_terminal_lease"

_DIGEST_PREFIX: Final[str] = "mt5-terminal-lease/v1\x00"


def terminal_lease_digest(terminal_key: str) -> str:
    """DEC-02-D — the lease row's key: 64 lower-case hex characters, never the key.

    Stripped and lower-cased so two spellings of one ``host:port`` (case, stray
    whitespace) collapse onto one row; the in-process registry key is NOT
    normalized, only this digest."""
    return hashlib.sha256(
        (_DIGEST_PREFIX + terminal_key.strip().lower()).encode("utf-8")
    ).hexdigest()


# --------------------------------------------------------------------------- #
# The backend seam.
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class XLeaseRow:
    """One read of the kept ``mt5_terminal_leases`` row (Phase 273 VROB-04).

    ``acquired_at`` is the identity of a GRANT: the acquire RPC stamps a fresh value for
    every new owner token and keeps it for a same-token re-acquire, and a release keeps
    it (with holder and site) while clearing the token. ``holder`` and ``site`` can be
    equal for two different processes, so they are never the identity. ``owner_token``
    is None while the terminal is free."""

    owner_token: str | None
    holder: str
    site: str
    acquired_at: str


class XLeaseBackend(Protocol):
    """The three lease RPCs plus the row read. ``True`` means the database said yes.

    ``peek`` is NEVER optional: a backend that cannot read the row must raise, which the
    caller treats as UNKNOWN (a foreign hold, the safe direction). A silently skipped
    read is the defect class VROB-04 removes."""

    async def peek(self, digest: str) -> XLeaseRow | None: ...

    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool: ...

    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool: ...

    async def release(self, digest: str, token: uuid.UUID) -> bool: ...


class _PostgrestXLeaseBackend:
    """The production backend: the three RPCs over PostgREST, through ``db_execute``.

    The client is resolved through the module-level name ``get_supabase`` AT CALL
    TIME unless one was passed in (plan 07's live test passes the lane client; the
    unit suite's conftest patches the module name so a test can never reach a real
    project through the lease)."""

    def __init__(self, client: Any | None = None) -> None:
        self._client = client

    async def _call(self, rpc_name: str, params: dict[str, Any]) -> bool:
        client = self._client if self._client is not None else get_supabase()

        def _rpc() -> Any:
            return client.rpc(rpc_name, params).execute()

        result = await db_execute(_rpc)
        data = result.data
        if not isinstance(data, bool):
            # The three RPCs return `boolean`. Anything else (a NULL, a changed return
            # type) is a broken contract: reading it as False would poll forever as
            # "another process holds it" with nothing logged, so it raises and takes
            # the visible backend-error path. The fixed text carries no answer value.
            raise TypeError("the lease RPC answered something other than a boolean")
        return data

    async def peek(self, digest: str) -> XLeaseRow | None:
        """SELECT the kept row. ``service_role`` already holds SELECT on the table
        (``GRANT SELECT ... TO service_role`` in the lease migration), so no migration.
        No row returns None; a row missing a field or carrying a non-string
        ``acquired_at`` is a broken contract and raises ``TypeError`` with fixed text,
        the rule ``_call`` applies to the RPCs' booleans."""
        client = self._client if self._client is not None else get_supabase()

        def _select() -> Any:
            return (
                client.table("mt5_terminal_leases")
                .select("owner_token, holder, site, acquired_at")
                .eq("terminal_digest", digest)
                .limit(1)
                .execute()
            )

        result = await db_execute(_select)
        data = result.data
        if not data:
            return None
        row = data[0] if isinstance(data, list) else data
        if not isinstance(row, dict):
            raise TypeError("the lease row read answered something other than a row")
        owner = row.get("owner_token")
        holder = row.get("holder")
        site = row.get("site")
        acquired_at = row.get("acquired_at")
        if (
            not isinstance(acquired_at, str)
            or not isinstance(holder, str)
            or not isinstance(site, str)
            or not (owner is None or isinstance(owner, str))
        ):
            raise TypeError("the lease row read is missing a field or has a wrong type")
        return XLeaseRow(
            owner_token=owner, holder=holder, site=site, acquired_at=acquired_at
        )

    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool:
        return await self._call(
            XLEASE_ACQUIRE_RPC,
            {
                "p_terminal_digest": digest,
                "p_owner_token": str(token),
                "p_holder": holder,
                "p_site": site,
                "p_ttl_s": ttl_s,
            },
        )

    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool:
        return await self._call(
            XLEASE_RENEW_RPC,
            {
                "p_terminal_digest": digest,
                "p_owner_token": str(token),
                "p_ttl_s": ttl_s,
            },
        )

    async def release(self, digest: str, token: uuid.UUID) -> bool:
        return await self._call(
            XLEASE_RELEASE_RPC,
            {"p_terminal_digest": digest, "p_owner_token": str(token)},
        )


_BACKEND: XLeaseBackend = _PostgrestXLeaseBackend()


def set_xlease_backend_for_tests(backend: XLeaseBackend) -> XLeaseBackend:
    """Install ``backend`` and return the previous one (the caller restores it).

    Test-only. ``tests/conftest.py`` installs a granting default so no unit test can
    reach a real project; a test ABOUT the lease installs its own."""
    global _BACKEND
    previous = _BACKEND
    _BACKEND = backend
    return previous


# --------------------------------------------------------------------------- #
# Exceptions — fixed text, nothing in them.
# --------------------------------------------------------------------------- #
class XLeaseBoundExpired(Exception):
    """The bounded caller's deadline passed while another process held the terminal."""

    def __init__(self) -> None:
        super().__init__("the cross-process terminal lease was still held at the bound")


class XLeaseUnavailable(Exception):
    """The lease database could not be asked (or answered an error)."""

    def __init__(self) -> None:
        super().__init__("the cross-process terminal lease could not be reached")


# --------------------------------------------------------------------------- #
# Late grants (RESEARCH Pitfall 2, Pattern 2).
#
# `db_execute` runs the RPC on a thread. When a caller gives up (its bound expires, it
# is cancelled, or one call outlives `_MT5_XLEASE_RPC_TIMEOUT_S`) the thread keeps
# running and the acquire may COMMIT afterwards, leaving a row held by a token nobody
# owns for a full TTL. So every acquire call is a future that outlives its awaiter,
# and a future abandoned in flight gets a done-callback that releases the token if the
# call turns out to have been granted. Release is idempotent: a release that finds no
# row held by the token is a no-op.
# --------------------------------------------------------------------------- #
#: Strong references to the scheduled cleanup releases, so the loop cannot garbage
#: collect one mid-flight. Each task discards itself on completion.
_CLEANUP_TASKS: set[asyncio.Task[None]] = set()


async def _cleanup_release(backend: XLeaseBackend, digest: str, token: uuid.UUID) -> None:
    """Release a late grant. NEVER raises ``Exception``: it runs detached, and a
    raising detached task would reach ``main.lifespan``'s crash handler, which stops
    dispatch (the reason the handover recorder never raises either)."""
    try:
        await asyncio.wait_for(backend.release(digest, token), _MT5_XLEASE_RPC_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001 — the row expires on its own TTL
        logger.warning(
            "mt5_xlease: releasing a late-landing grant failed (exc_class=%s); the "
            "row expires on its own TTL",
            type(exc).__name__,
            extra={"event_type": "mt5_xlease_release_failed"},
        )


def _release_late_grants(
    pending: set[asyncio.Future[bool]],
    backend: XLeaseBackend,
    digest: str,
    token: uuid.UUID,
) -> None:
    """Attach the late-grant callback to every still-pending acquire future and empty
    the set. A future that already finished True fires its callback at once, which
    only costs one idempotent extra release."""
    futures = list(pending)
    pending.clear()
    for fut in futures:
        fut.add_done_callback(_late_grant_callback(backend, digest, token))


def _late_grant_callback(
    backend: XLeaseBackend, digest: str, token: uuid.UUID
) -> Callable[[asyncio.Future[bool]], None]:
    def _on_done(fut: asyncio.Future[bool]) -> None:
        # Check cancelled() first, then exception(): both consume the outcome so
        # asyncio never logs "exception was never retrieved" for a call nobody
        # awaits any more.
        if fut.cancelled() or fut.exception() is not None or fut.result() is not True:
            return
        task = fut.get_loop().create_task(_cleanup_release(backend, digest, token))
        _CLEANUP_TASKS.add(task)
        task.add_done_callback(_CLEANUP_TASKS.discard)

    return _on_done


# --------------------------------------------------------------------------- #
# The missing-RPC fallback (plan 230-04, DEC-04-A/B).
#
# A lease RPC that does not exist (the worker deployed before the migration applied, or
# after a rollback) must not turn into a night of refused MT5 work, so the caller falls
# back to the in-process lock ALONE. That is exactly today's pre-230 behaviour and the
# one path where two processes may share the terminal, so it is LOUD and NEVER LATCHED.
# Only the structured codes in ``services.db.is_missing_rpc`` take this path; every
# other backend error fails closed.
# --------------------------------------------------------------------------- #
#: Seam for the relog clock. Tests patch THIS, never ``time.monotonic``, because
#: asyncio's own scheduler reads ``time.monotonic``.
_relog_clock: Callable[[], float] = time.monotonic
#: ``_relog_clock()`` at the last "RPC missing" line, None before the first. One clock
#: for acquire, renew and release: they share one fault and one line.
_UNAVAILABLE_LAST_LOGGED: float | None = None
#: Same clock, for the "the lease row could not be read" WARNING (VROB-04).
_PEEK_UNKNOWN_LAST_LOGGED: float | None = None

#: Phase 273 VROB-04 - this process's last grant on each terminal, as the ``acquired_at``
#: its row carried right after the grant. Keyed by the RAW terminal key, NOT the digest:
#: the digest lower-cases and strips, so two spellings of one terminal share ONE row,
#: while the holder and settled registries this record vouches for are keyed by the raw
#: spelling. Keyed by digest, spelling B would accept spelling A's grant as its own and
#: keep a stale registry. A lock-free dict, like the registries it guards: every writer
#: runs under the terminal lease and a store is atomic under the GIL.
_XLEASE_OWN_GRANT: dict[str, str] = {}


def _note_unavailable(rpc_name: str, site: str) -> None:
    """Log that a lease RPC is missing, at most once per relog window.

    ⭐ ``mt5_xlease_unavailable`` IS A CONTRACT. Plan 09 counts this event in BOTH
    services' logs each night, and a night that carries one does not count toward the
    seven (its terminal was serialized in-process only). Neither the event name nor its
    ``rpc`` and ``site`` keys may change without that plan. Carries the RPC name and the
    site only: never the exception text (a PostgREST message can echo a URL), a key, a
    host or a port.

    Never raises: it runs inside the renew task and the release path, where a raise
    would escape into ``main.lifespan``'s crash handler or mask the body's exception."""
    global _UNAVAILABLE_LAST_LOGGED
    now = _relog_clock()
    last = _UNAVAILABLE_LAST_LOGGED
    if last is not None and now - last < _MT5_XLEASE_UNAVAILABLE_RELOG_S:
        return
    _UNAVAILABLE_LAST_LOGGED = now
    logger.error(
        "mt5_xlease: the terminal lease RPC %s is missing from the database; this "
        "terminal is serialized in-process only until it exists (site=%s)",
        rpc_name,
        site,
        extra={"event_type": "mt5_xlease_unavailable", "rpc": rpc_name, "site": site},
    )


def _reset_xlease_state_for_tests() -> None:
    """Cancel and forget the cleanup tasks and the relog clock. Called from
    ``mt5_concurrency.reset_terminal_state_for_tests``. Never touches the installed
    backend, which ``tests/conftest.py`` owns. Safe after the test's loop closed: a
    task on a closed loop is only dropped, never cancelled."""
    for task in list(_CLEANUP_TASKS):
        try:
            if not task.done() and not task.get_loop().is_closed():
                task.cancel()
        except RuntimeError:
            pass
    _CLEANUP_TASKS.clear()
    global _UNAVAILABLE_LAST_LOGGED, _PEEK_UNKNOWN_LAST_LOGGED
    _UNAVAILABLE_LAST_LOGGED = None
    _PEEK_UNKNOWN_LAST_LOGGED = None
    _XLEASE_OWN_GRANT.clear()
    _XLEASE_MISSES.clear()


def _note_peek_unknown(exc_class: str, site: str) -> None:
    """One WARNING per relog window: the lease row could not be read, so the terminal
    is treated as held by another process (the safe direction: a re-wait).

    Carries the exception CLASS and the site only (never the key, host, port, digest or
    account, and never the exception text, which a PostgREST message can fill with a
    URL). Without this line a broken ``peek`` would turn every lease into a foreign hold
    silently (T-273-18). Never raises."""
    global _PEEK_UNKNOWN_LAST_LOGGED
    now = _relog_clock()
    last = _PEEK_UNKNOWN_LAST_LOGGED
    if last is not None and now - last < _MT5_XLEASE_UNAVAILABLE_RELOG_S:
        return
    _PEEK_UNKNOWN_LAST_LOGGED = now
    logger.warning(
        "mt5_xlease: the terminal lease row could not be read (exc_class=%s site=%s); "
        "treating the terminal as held by another process",
        exc_class,
        site,
        extra={
            "event_type": "mt5_xlease_peek_unknown",
            "site": site,
            "exc_class": exc_class,
        },
    )


async def _bounded_peek(
    backend: XLeaseBackend, digest: str, site: str, timeout_s: float
) -> tuple[XLeaseRow | None, bool]:
    """Read the kept row within ``timeout_s``. Returns ``(row, unknown)``.

    Any ``Exception`` (a backend failure, a broken row, the timeout) is UNKNOWN: one
    rate-limited WARNING and ``(None, True)``. ``CancelledError`` passes through."""
    try:
        row = await asyncio.wait_for(backend.peek(digest), timeout_s)
    except Exception as exc:  # noqa: BLE001 - unknown is the safe direction
        _note_peek_unknown(type(exc).__name__, site)
        return None, True
    return row, False


#: The closed reasons a hold can be foreign. Log fields, never free text.
_FOREIGN_UNKNOWN: Final[str] = "unknown"
_FOREIGN_REFUSED: Final[str] = "refused"
_FOREIGN_NO_OWN_RECORD: Final[str] = "no_own_record"
_FOREIGN_CHANGED: Final[str] = "changed"
_FOREIGN_LOCAL_ONLY: Final[str] = "local_only"


def _foreign_reason(
    row: XLeaseRow | None, unknown: bool, refusals: int, own_acquired_at: str | None
) -> str | None:
    """Why another process may have held the terminal since this process's last grant,
    or None when nothing says it did.

    No row and no refusal is NOT foreign: nobody has ever held this terminal, so a
    process that restarted onto an empty table has nothing cached to distrust.

    NAMED LIMIT (founder, 273-CONTEXT). The read-then-acquire window is not closed:
    another process that acquires AND releases between this process's pre-read and its
    own acquire is not seen. The row this process read is then stale by the time it is
    granted, and its own grant stamps a fresh ``acquired_at`` over the evidence.
    Closing it atomically needs the acquire RPC to return the predecessor's
    ``acquired_at``, which is a migration, and the founder left it as a named limit. A
    later full fix is forced by a third consumer needing cross-process holder identity,
    or by the window being observed in production (the ``mt5_xlease_waited`` nights are
    where it would show)."""
    if unknown:
        return _FOREIGN_UNKNOWN
    if refusals:
        return _FOREIGN_REFUSED
    if row is None:
        return None
    if own_acquired_at is None:
        return _FOREIGN_NO_OWN_RECORD
    if row.acquired_at != own_acquired_at:
        return _FOREIGN_CHANGED
    return None


def _log_foreign_hold(site: str, reason: str) -> None:
    """INFO, once per foreign verdict: the site and a closed reason only (never the
    key, host, port, digest, holder or account)."""
    logger.info(
        "mt5_xlease: another process held the terminal since this process's last "
        "grant (site=%s reason=%s)",
        site,
        reason,
        extra={
            "event_type": "mt5_xlease_foreign_hold",
            "site": site,
            "reason": reason,
        },
    )


# --------------------------------------------------------------------------- #
# The hold.
# --------------------------------------------------------------------------- #
class XLeaseHold:
    """One granted lease: the token and digest stay private to this object."""

    def __init__(
        self,
        *,
        backend: XLeaseBackend,
        digest: str,
        token: uuid.UUID,
        site: str,
        pending: set[asyncio.Future[bool]],
        on_lost: Callable[[], None],
        cross_process: bool = True,
        granted_sent_at: float | None = None,
        foreign_since_record: bool = True,
    ) -> None:
        self._backend = backend
        self._digest = digest
        self._token = token
        self._site = site
        self._on_lost = on_lost
        self._lost = False
        #: Acquire calls that timed out client-side and may still land (Pitfall 2).
        self._pending = pending
        self._renew_task: asyncio.Task[None] | None = None
        #: False for the missing-RPC fallback (DEC-04-A): the caller holds the
        #: in-process lock only, so there is nothing to renew or release.
        self._cross_process = cross_process
        #: True when another process may have held this terminal since this process's
        #: last grant on it (VROB-04), so the per-process holder and settled records
        #: no longer describe it. The default is the safe direction for any future
        #: construction site that forgets to say.
        self._foreign_since_record = foreign_since_record
        #: Monotonic time the GRANTING acquire was SENT. The database stamps the row's
        #: expiry when it executes that call, so this is the earliest the expiry can
        #: be measured from and the base of the first loss deadline (WR-01).
        self._granted_sent_at = (
            time.monotonic() if granted_sent_at is None else granted_sent_at
        )

    @property
    def cross_process(self) -> bool:
        """True when a database lease row backs this hold; False for the fallback."""
        return self._cross_process

    @property
    def foreign_since_record(self) -> bool:
        """True when the per-process holder and settled records must be dropped before
        the body runs (see ``__init__``)."""
        return self._foreign_since_record

    async def note_own_grant(self, terminal_key: str) -> None:
        """Record THIS grant's ``acquired_at`` as the process's own, keyed by the raw
        ``terminal_key`` (the next lease's pre-read compares against it).

        Read back from the row, and stored only when the row's owner is this hold's
        token: anything else (no row, another owner, an unreadable row) drops the
        record, so the next lease reads as foreign. A local-only hold has no row and
        drops it too. Never raises ``Exception``; ``CancelledError`` passes through.
        It is called INSIDE ``mt5_terminal_lease``'s ``try`` so a cancellation here
        reaches the ``finally`` that releases the granted token (T-273-17)."""
        if not self._cross_process:
            _XLEASE_OWN_GRANT.pop(terminal_key, None)
            return
        row, unknown = await _bounded_peek(
            self._backend, self._digest, self._site, _MT5_XLEASE_RPC_TIMEOUT_S
        )
        if not unknown and row is not None and row.owner_token == str(self._token):
            _XLEASE_OWN_GRANT[terminal_key] = row.acquired_at
        else:
            _XLEASE_OWN_GRANT.pop(terminal_key, None)

    @property
    def lost(self) -> bool:
        """True once the renew task declared the lease lost (the self-fence ran)."""
        return self._lost

    def start_renewing(self) -> None:
        """Start the renew task on the running loop (called once, on grant)."""
        self._renew_task = asyncio.get_running_loop().create_task(self._renew_loop())

    async def _renew_loop(self) -> None:
        """Keep the row while the body runs; declare it lost when it cannot be kept.

        ⭐ LOSS IS A DEADLINE, ``lost_at``, measured on the monotonic clock from the SEND
        time of the last successful renew (of the granting acquire for the first),
        because the database stamps ``expires_at`` when it EXECUTES a call, at or after
        the moment it was sent. The sleep and every renew call are bounded by the time
        left to it, so ``on_lost`` fires at ``send + _MT5_XLEASE_LOST_AFTER_S`` however
        the renews fail or hang, and that is at least ``renew interval`` (``ttl -
        lost_after``) before the row can expire (to within event-loop scheduling). A
        False answer (the database no longer recognises the token) is a loss at once.
        Either way: one ERROR line, the ``on_lost`` self-fence, and the loop ends.

        What this does NOT promise: the fence acts at the body's next MT5 round-trip
        (``Mt5Client._assert_live``), so a read already in flight carries on, and the
        margin it leaves is one renew interval.

        ⛔ A RAISING BACKGROUND TASK REACHES ``main.lifespan``'s crash handler, which
        stops dispatch behind a green ``/health`` (the reason the handover recorder
        never raises either). So the body is one ``try/except Exception`` that logs the
        exception CLASS only and keeps looping; ``CancelledError`` is not an
        ``Exception`` and passes through."""
        lost_at = self._granted_sent_at + _MT5_XLEASE_LOST_AFTER_S
        # The FIRST sleep leaves room for a full-bound renew before the deadline, so a
        # grant that landed late (its call was sent long before it answered) renews at
        # once instead of being fenced without a single attempt (WR2-01). Only the
        # first: a renew that has already failed does not get an instant retry loop.
        lead_s = _MT5_XLEASE_RPC_TIMEOUT_S
        while True:
            await asyncio.sleep(
                max(
                    0.0,
                    min(_MT5_XLEASE_RENEW_INTERVAL_S, lost_at - time.monotonic() - lead_s),
                )
            )
            lead_s = 0.0
            try:
                sent_at = time.monotonic()
                if sent_at >= lost_at:
                    self._declare_lost()
                    return
                renewed: bool | None = None
                try:
                    renewed = await asyncio.wait_for(
                        self._backend.renew(
                            self._digest, self._token, int(_MT5_XLEASE_TTL_S)
                        ),
                        min(_MT5_XLEASE_RPC_TIMEOUT_S, lost_at - sent_at),
                    )
                except Exception as exc:  # noqa: BLE001 — no success is counted
                    if is_missing_rpc(exc):
                        # The RPC is missing: loud, but still a FAILED renew (SF-M4).
                        # PGRST202 also fires on a signature drift of renew alone,
                        # where the row survives; ending the loop here would leave the
                        # holder running unfenced after that row expires. It falls
                        # through to the loss deadline like any other silence.
                        _note_unavailable(XLEASE_RENEW_RPC, self._site)
                    else:
                        logger.warning(
                            "mt5_xlease: a lease renew failed (exc_class=%s); the "
                            "lease is lost if none succeeds within %.0fs",
                            type(exc).__name__,
                            _MT5_XLEASE_LOST_AFTER_S,
                            extra={"event_type": "mt5_xlease_renew_failed"},
                        )
                if renewed is True:
                    lost_at = sent_at + _MT5_XLEASE_LOST_AFTER_S
                elif renewed is False or time.monotonic() >= lost_at:
                    self._declare_lost()
                    return
            except Exception as exc:  # noqa: BLE001 — see the docstring
                try:
                    logger.warning(
                        "mt5_xlease: the renew loop hit an error (exc_class=%s)",
                        type(exc).__name__,
                    )
                except BaseException:  # noqa: BLE001 — never let the task raise
                    pass

    def _declare_lost(self) -> None:
        self._lost = True
        logger.error(
            "mt5_xlease: the terminal lease was lost while its holder was still "
            "running (site=%s); fencing the holder's session",
            self._site,
            extra={"event_type": "mt5_xlease_lost", "site": self._site},
        )
        try:
            self._on_lost()
        except Exception as exc:  # noqa: BLE001 — the loss is already recorded
            logger.error(
                "mt5_xlease: the self-fence callback failed (exc_class=%s)",
                type(exc).__name__,
            )

    def stop_renewing(self) -> None:
        """Cancel the renew task. Synchronous on purpose: it is called first in the
        lease's ``finally``, where an ``await`` could be cancelled."""
        task = self._renew_task
        if task is not None and not task.done():
            task.cancel()

    async def release(self) -> None:
        """Release the row. NEVER raises ``Exception``; ``CancelledError`` passes
        through and the shielded RPC still lands. The local-only fallback hold has no
        row, so it makes no call."""
        if not self._cross_process:
            return
        self.stop_renewing()
        fut: asyncio.Future[bool] = asyncio.ensure_future(
            self._backend.release(self._digest, self._token)
        )
        fut.add_done_callback(_consume_future)
        try:
            await asyncio.wait_for(asyncio.shield(fut), _MT5_XLEASE_RPC_TIMEOUT_S)
        except Exception as exc:  # noqa: BLE001 — a release failure must not mask the body
            if is_missing_rpc(exc):
                _note_unavailable(XLEASE_RELEASE_RPC, self._site)
            else:
                logger.warning(
                    "mt5_xlease: the lease release failed (exc_class=%s); the row "
                    "expires on its own TTL",
                    type(exc).__name__,
                    extra={"event_type": "mt5_xlease_release_failed"},
                )
        finally:
            # An acquire that timed out client-side may land AFTER this release and
            # re-take the row for this token; release it again when it does.
            _release_late_grants(self._pending, self._backend, self._digest, self._token)


def _consume_future(fut: asyncio.Future[Any]) -> None:
    """Retrieve a finished future's outcome so asyncio never logs "exception was
    never retrieved" for an RPC nobody is waiting on any more."""
    if not fut.cancelled():
        fut.exception()


#: Phase 307 D-15: acquires in a row, per site, that ended with no answer from the
#: lease database. Any answer to the site clears it.
_XLEASE_MISSES: dict[str, int] = {}


def xlease_miss_level(site: str) -> int:
    """The log level for ``site``'s newest lease-database miss: WARNING for one,
    ERROR from the second in a row. One slow answer heals itself on the next tick
    (6 of 8 PROD events, 2026-12-09 to 2026-12-22); two in a row is an outage."""
    misses = _XLEASE_MISSES.get(normalize_mt5_site(site), 0)
    return logging.WARNING if misses <= 1 else logging.ERROR


def _log_gave_up(
    site: str, exc_class: str, started: float, attempts: int, *, bounded: bool
) -> None:
    """Said once per acquire that gives up on the database (SF-M3), at the level of
    ``xlease_miss_level``.

    ⭐ ``mt5_xlease_acquire_gave_up`` IS DISTINCT from the six other ``mt5_xlease_*``
    events on purpose (plan 09 counts ``mt5_xlease_unavailable`` and
    ``mt5_xlease_waited`` and a shared prefix match must not mix them in). The
    ``rpc_error`` WARNING is one line at the FIRST failure; this one says the lease gave
    up, after how long and how many tries, and on which failure class. Class name only:
    a PostgREST message can echo a URL."""
    duration_ms = int((time.monotonic() - started) * 1000)
    # An unbounded caller gives up only after ``_MT5_XLEASE_ERROR_BUDGET_S`` of failed
    # tries: that is an outage already, never one missed answer.
    _XLEASE_MISSES[site] = _XLEASE_MISSES.get(site, 0) + (1 if bounded else 2)
    logger.log(
        xlease_miss_level(site),
        "mt5_xlease: gave up acquiring the terminal lease after %d attempts "
        "(exc_class=%s site=%s duration_ms=%d); the lease database did not answer",
        attempts,
        exc_class,
        site,
        duration_ms,
        extra={
            "event_type": "mt5_xlease_acquire_gave_up",
            "rpc": XLEASE_ACQUIRE_RPC,
            "site": site,
            "exc_class": exc_class,
            "duration_ms": duration_ms,
            "attempts": attempts,
        },
    )


# --------------------------------------------------------------------------- #
# The acquire.
# --------------------------------------------------------------------------- #
async def acquire_terminal_xlease(
    terminal_key: str,
    *,
    holder: str | None,
    site: str | None,
    bound_s: float | None,
    on_lost: Callable[[], None],
) -> XLeaseHold:
    """Take the cross-process lease for ``terminal_key`` or raise.

    One ``uuid4`` token per acquisition, the SAME token on every poll, so a grant that
    landed after its caller gave up is idempotent for the retry and releasable by
    token. ``bound_s=None`` polls until granted; a float polls to its deadline and then
    raises ``XLeaseBoundExpired`` (or ``XLeaseUnavailable`` when the database never
    answered at all); ``bound_s <= 0`` makes exactly one attempt. A
    backend exception that is a MISSING RPC returns a local-only hold (``cross_process``
    False, logged by ``_note_unavailable``). Any other backend exception fails closed:
    an unbounded caller keeps polling for ``_MT5_XLEASE_ERROR_BUDGET_S`` of consecutive
    errors and then raises ``XLeaseUnavailable``; a bounded caller keeps polling to its
    deadline and gets ``XLeaseBoundExpired``, or ``XLeaseUnavailable`` if every attempt
    errored or timed out. Either way it never proceeds
    unserialized. ``on_lost`` is called by the renew task if the lease is
    lost while held (the self-fence)."""
    backend = _BACKEND
    digest = terminal_lease_digest(terminal_key)
    token = uuid.uuid4()
    holder_n = normalize_mt5_holder(holder)
    site_n = normalize_mt5_site(site)
    ttl_s = int(_MT5_XLEASE_TTL_S)
    started = time.monotonic()
    deadline = None if bound_s is None else started + max(0.0, bound_s)
    pending: set[asyncio.Future[bool]] = set()
    refusals = 0
    #: Start of the current run of consecutive backend errors; None while the database
    #: is answering. Only an unbounded caller is cut off by it (DEC-04-C).
    first_error_at: float | None = None
    error_logged = False
    attempts = 0
    #: True once the database has answered at all (True or False). A bounded caller that
    #: reaches its deadline with NO answer met an outage, not a busy terminal (SF-M1).
    answered = False
    last_failure = ""
    #: Monotonic send time of each acquire call still in `pending`. The GRANTING call's
    #: value seeds the renew loop's loss deadline: the row's expiry is stamped when that
    #: call executes, not when an earlier, stuck one was sent (CR2-01).
    sent_at_of: dict[asyncio.Future[bool], float] = {}
    granted_sent_at = started

    # VROB-04: read the kept row ONCE before anything is pending (a cancellation here
    # leaks nothing). The verdict is computed after the grant, with no await between.
    peek_bound = _MT5_XLEASE_RPC_TIMEOUT_S
    if deadline is not None:
        peek_bound = min(
            peek_bound, max(deadline - time.monotonic(), _MT5_XLEASE_MIN_ATTEMPT_S)
        )
    pre_row, pre_unknown = await _bounded_peek(backend, digest, site_n, peek_bound)

    try:
        while True:
            remaining = None if deadline is None else deadline - time.monotonic()
            rpc_bound = _MT5_XLEASE_RPC_TIMEOUT_S
            if remaining is not None:
                rpc_bound = min(rpc_bound, max(remaining, _MT5_XLEASE_MIN_ATTEMPT_S))
            if len(pending) < _MT5_XLEASE_MAX_INFLIGHT:
                # Each call is a FUTURE that outlives this await: `asyncio.wait` neither
                # cancels it on a timeout nor when this task is cancelled, so the RPC's
                # outcome stays observable (Pitfall 2). It joins `pending` BEFORE the
                # await, so a cancellation mid-call is covered too. A call that timed
                # out stays in `pending` until the acquisition ends; it is waited on
                # again with the fresh one, and a late grant is released only at the end
                # (never at the timeout: same token, so that would free a live hold).
                new_call = asyncio.ensure_future(
                    backend.acquire(digest, token, holder_n, site_n, ttl_s)
                )
                new_call.add_done_callback(_consume_future)
                pending.add(new_call)
                sent_at_of[new_call] = time.monotonic()
            done, _ = await asyncio.wait(
                set(pending), timeout=rpc_bound, return_when=asyncio.FIRST_COMPLETED
            )
            attempts += 1
            #: The exception class name when this wait ended with no answer.
            failure: str | None = None
            missing_rpc = False
            granted_sends: list[float] = []
            for fut in done:
                pending.discard(fut)
                sent_at = sent_at_of.pop(fut)
                try:
                    granted = fut.result()
                except Exception as exc:  # noqa: BLE001 — see below
                    if is_missing_rpc(exc):
                        missing_rpc = True
                    else:
                        # Any OTHER backend failure fails closed, but a blip is
                        # tolerated for the budget (unbounded) or to the deadline
                        # (bounded): the caller never proceeds unserialized.
                        failure = type(exc).__name__
                else:
                    answered = True
                    _XLEASE_MISSES.pop(site_n, None)
                    first_error_at = None  # the database answered: the window restarts
                    if granted:
                        granted_sends.append(sent_at)
                    else:
                        refusals += 1
            if granted_sends:
                # The EARLIEST send is the conservative base for the loss deadline.
                granted_sent_at = min(granted_sends)
                break
            if missing_rpc:
                # DEC-04-A: the RPC is not deployed. Loud, never latched (the next
                # acquisition asks again). A call still in flight may land after this;
                # release it as on any abandon.
                _note_unavailable(XLEASE_ACQUIRE_RPC, site_n)
                _release_late_grants(pending, backend, digest, token)
                _XLEASE_OWN_GRANT.pop(terminal_key, None)
                _log_foreign_hold(site_n, _FOREIGN_LOCAL_ONLY)
                return XLeaseHold(
                    backend=backend,
                    digest=digest,
                    token=token,
                    site=site_n,
                    pending=pending,
                    on_lost=on_lost,
                    cross_process=False,
                    foreign_since_record=True,
                )
            if not done:
                # No call finished within its RPC bound: no answer, so it counts toward
                # the error window exactly like a raised error (DEC-04-C) (CR-01).
                failure = "TimeoutError"
            if failure is not None:
                last_failure = failure
                error_now = time.monotonic()
                if first_error_at is None:
                    first_error_at = error_now
                if not error_logged:
                    error_logged = True
                    # Class name only: a PostgREST message can echo a URL.
                    logger.warning(
                        "mt5_xlease: the lease acquire RPC failed (exc_class=%s "
                        "site=%s); retrying",
                        failure,
                        site_n,
                        extra={
                            "event_type": "mt5_xlease_rpc_error",
                            "rpc": XLEASE_ACQUIRE_RPC,
                            "site": site_n,
                            "exc_class": failure,
                        },
                    )
                if (
                    bound_s is None
                    and error_now - first_error_at >= _MT5_XLEASE_ERROR_BUDGET_S
                ):
                    _log_gave_up(site_n, failure, started, attempts, bounded=False)
                    raise XLeaseUnavailable() from None
            remaining = None if deadline is None else deadline - time.monotonic()
            if remaining is not None and remaining <= 0.0:
                if not answered:
                    # Every attempt errored or timed out: the database never said the
                    # terminal was held, so this is an outage and not "busy" (SF-M1).
                    _log_gave_up(
                        site_n, last_failure, started, attempts, bounded=bound_s is not None
                    )
                    raise XLeaseUnavailable() from None
                raise XLeaseBoundExpired() from None
            sleep_s = _MT5_XLEASE_POLL_S + random.uniform(0.0, _MT5_XLEASE_POLL_JITTER_S)
            if remaining is not None:
                sleep_s = min(sleep_s, remaining)
            await asyncio.sleep(sleep_s)
    except BaseException:
        # Abandoned (bound expiry, cancellation, an unreachable database): whatever is
        # still in flight must release itself if it is granted after all.
        _release_late_grants(pending, backend, digest, token)
        raise

    if refusals:
        # ⭐ `mt5_xlease_waited` IS A CONTRACT. Plan 09's seven nights count this event
        # as the positive signal that a cross-process collision happened and was
        # serialized, so neither its name nor its extra keys may change without that
        # plan. Counts and the site only: never the key, the host, the digest or the
        # holder.
        duration_ms = int((time.monotonic() - started) * 1000)
        logger.info(
            "mt5_xlease: waited for another process to release the terminal "
            "(site=%s duration_ms=%d)",
            site_n,
            duration_ms,
            extra={
                "event_type": "mt5_xlease_waited",
                "site": site_n,
                "duration_ms": duration_ms,
                "refusals": refusals,
            },
        )
    # The verdict, with NO await since the grant (nothing can leak): see
    # ``_foreign_reason`` for the rule and the founder's named limit.
    foreign_reason = _foreign_reason(
        pre_row, pre_unknown, refusals, _XLEASE_OWN_GRANT.get(terminal_key)
    )
    if foreign_reason is not None:
        _log_foreign_hold(site_n, foreign_reason)
    hold = XLeaseHold(
        backend=backend,
        digest=digest,
        token=token,
        site=site_n,
        pending=pending,
        on_lost=on_lost,
        granted_sent_at=granted_sent_at,
        foreign_since_record=foreign_reason is not None,
    )
    hold.start_renewing()
    return hold
