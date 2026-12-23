"""Single source of truth for MT5 terminal-concurrency serialization.

Phase 151 (AUM-02) MOVED this machinery out of ``services.job_worker`` so that
EVERY job kind touching the ONE shared Wine terminal contends on the SAME lock
registry:

  * ``derive_broker_dailies`` — the deal-ledger read (``job_worker``);
  * ``sync_trades``'s mt5 balance arm (``job_worker._fetch_mt5_account_balance``);
  * the holdings / positions fetch (``services.allocator_positions``, Phase 151),
    which ``job_worker`` imports LAZILY precisely to avoid an import cycle — so
    the shared machinery cannot live in ``job_worker`` and be reachable from it.

⚠️ A SECOND ``dict[str, asyncio.Lock]`` terminal registry anywhere in the tree
SERIALIZES NOTHING (MT5CONC-02 / 151-RESEARCH Pitfall 2). Two registries mean two
distinct ``Lock`` objects per ``terminal_key``, so both job kinds enter the
terminal's IPC region concurrently and a holdings read can interleave with a
derive read against the same terminal. There must be exactly ONE registry — this
one. Import it; NEVER re-declare a terminal-lock dict elsewhere.

Leaf-module invariant (mirrors the ``closed_sets.py`` convention): this module
MUST NEVER import ``services.job_worker``, nor anything that does. Its only
in-tree imports are from ``services.mt5_client`` — itself a leaf over
``services.redact``:

  * ``MT5_REQUEST_TIMEOUT_S``, so the derive read bound stays single-sourced from
    the rpyc bound it is derived from instead of being re-hardcoded here;
  * ``bump_mt5_terminal_epoch`` / ``begin_mt5_lease_occupancy`` /
    ``end_mt5_lease_occupancy`` (WIZFORM-ABANDON / D-36), the two fencing
    primitives the lease drives on release;
  * ``begin_mt5_lease_holder`` / ``end_mt5_lease_holder`` /
    ``mt5_terminal_holder`` (Phase 164.6.6), the holder stamp and the
    prior-holder read the lease diffs across each hold.

⭐ ONE further in-tree import since Phase 164.6.6: ``services.mt5_handover``,
whose recorder the lease awaits after release when the holder changed. It
imports only ``services.db`` (itself free of in-tree imports) and the holder
literals from ``services.mt5_client``, so the leaf invariant below still holds:
nothing here reaches ``services.job_worker``.

⭐ ONE further in-tree import since Phase 230 (MT5NIGHTLY, MT5D-02):
``services.mt5_xlease``, the cross-process half of the lease (a database row taken
after the in-process lock). It imports only ``services.db`` and
``services.mt5_handover``, so the leaf invariant still holds. It raises its own
plain exceptions, which ``mt5_terminal_lease`` translates here, and it never
imports the epoch registry: the self-fence is a callback this module passes in.

⛔ The DIRECTION is unchanged and must stay so. The epoch registry and the
occupancy ContextVar live in ``mt5_client`` and are imported HERE, never the
reverse: ``mt5_client`` importing this module would be a circular import, and
``mt5_terminal_lease`` receives a ``terminal_key`` STRING and nothing else — it
holds no client reference and structurally cannot bump an instance attribute.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING, Final, TypeVar

from services.mt5_client import MT5_REQUEST_TIMEOUT_S as _MT5_REQUEST_TIMEOUT_S
from services.mt5_client import (
    HOLDER_UNATTRIBUTED,
    HOLDER_UNKNOWN,
    Mt5GatewayTimeoutError,
    _reset_mt5_epochs_for_tests,
    begin_mt5_lease_holder,
    begin_mt5_lease_occupancy,
    bump_mt5_terminal_epoch,
    end_mt5_lease_holder,
    end_mt5_lease_occupancy,
    forget_mt5_terminal_holder_and_settled,
    mt5_terminal_holder,
)
from services.mt5_handover import record_mt5_terminal_handover
from services.mt5_xlease import (
    XLeaseBoundExpired,
    XLeaseUnavailable,
    _reset_xlease_state_for_tests,
    acquire_terminal_xlease,
)

if TYPE_CHECKING:  # annotation only — deliberately NOT a runtime import
    from services.mt5_client import Mt5Client

logger = logging.getLogger("quantalyze.analytics.mt5_concurrency")


# MT5RECON-01 (Phase 136): the last-resort event-loop ceiling on the mt5 derive
# read block (login → account_info → history_deals_get, run OFF the loop via
# asyncio.to_thread). Each RPyC round-trip is already rpyc-bounded by
# MT5_REQUEST_TIMEOUT_S inside Mt5Client; this outer wait_for is the FLIPRETRY-01
# baseline so a hang OUTSIDE a bounded round-trip (netref materialization, a wedged
# Wine terminal) becomes a CLASSIFIED TRANSIENT at the bound, never an unbounded
# wedge of the SEQUENTIAL worker. Margin above one round-trip; deep hardening is
# delivered incrementally: restart-on-timeout landed in Phase 137 plan 01 (the
# _MT5_RESTART_TIMEOUT_S / _mt5_bounded_restart pair below + the TimeoutError-branch
# invocation), and the module-level per-terminal lock (_MT5_TERMINAL_LOCKS /
# _mt5_terminal_lock_for) + the account_info().login bracket (pre+post read) landed
# in plan 137-02 — both Phase-137 deltas now delivered. Derived
# from MT5_REQUEST_TIMEOUT_S (+10s margin) so a retuned rpyc bound carries through
# — mirrors ingestion/mt5.py:_MT5_PROBE_TIMEOUT_S so the derive and probe paths
# never diverge (WR-02).
_MT5_DERIVE_READ_TIMEOUT_S: Final[float] = float(
    os.getenv("MT5_DERIVE_READ_TIMEOUT_S", str(_MT5_REQUEST_TIMEOUT_S + 10.0))
)

# Phase 164.6.6.3 / D-05 (Finding C) — the deal-history SETTLE budget: how long a
# FRESH login's `read_mt5_deal_ledger` may keep re-reading `history_deals_get`
# while MT5 finishes downloading a new account's history. It is the settle budget
# ONLY (D-05's "about 30 s"), never the outer bound.
#
# ⛔ THE OUTER `asyncio.wait_for` BOUND IS NEVER A STORED CONSTANT. Each call site
# computes it with `mt5_derive_read_bound_s` (below), passing its own module's
# `_MT5_DERIVE_READ_TIMEOUT_S` and `_MT5_HISTORY_WAIT_S` AT CALL TIME, so the tests
# that move either keep biting. For a fresh login the bound also budgets ONE trailing
# `history_deals_get` (review WR-01): the settle loop never STARTS a read after its
# deadline, but the last read can start AT it and then run for its whole rpyc
# timeout. Without that allowance the outer `wait_for` could fire first and take the
# terminal-restart arm, killing the very download D-05 says the wait must never
# interrupt. Plain constant, no env override: RESEARCH A1's tuning is a code change
# after the founder's live read.
_MT5_HISTORY_WAIT_S: Final[float] = 30.0

# One trailing `history_deals_get`'s own rpyc timeout (review WR-01): the allowance
# `mt5_derive_read_bound_s` adds on top of the settle budget for a fresh login.
# Derived from the rpyc bound, never hand-picked, so a retuned MT5_REQUEST_TIMEOUT_S
# carries through.
_MT5_HISTORY_TRAILING_READ_S: Final[float] = _MT5_REQUEST_TIMEOUT_S


def mt5_derive_read_bound_s(*, read_s: float, wait_s: float, fresh: bool) -> float:
    """The outer ``asyncio.wait_for`` bound for ONE ``read_mt5_deal_ledger`` call.

    A cached read keeps the plain wedge detector, ``read_s`` (login + PRE
    ``account_info`` + one ``history_deals_get`` + one ``server_tick_times`` crossing +
    POST ``account_info``). A FRESH
    read adds the whole settle budget ``wait_s`` AND one trailing read's own timeout
    (``_MT5_HISTORY_TRAILING_READ_S``): the loop's deadline is checked before every
    sleep, so no read starts after it, but the last one can start right at it.

    ``read_s`` and ``wait_s`` are passed in (not read here) so each call site keeps
    resolving them from its OWN module; the trailing allowance is read from this
    module at call time.

    ⭐ Phase 155.1 (MT5-06, D-06): the server-clock tick crossing is part of ``read_s`` and
    the bound is NOT widened for it. The production crossing runs ``symbols_get`` over the
    broker's whole symbol list on the far side (about 1416 symbols on MM2) plus the tick loop
    over the visible symbols, in ONE rpyc round trip. Its far-side cost is UNMEASURED: the
    spike's 0.043-0.252 s figure timed a 14-symbol tick loop only, and the 4.7-7.3 s listing
    figure was client-side netref iteration, which the committed expression replaces, so
    neither measures the production expression. The evidence that confirms or reopens this
    decision is the ``crossing_elapsed_s`` that the clock leg
    (``scripts/mt5_spike.py --leg clock``) prints when the founder runs it after deploy. That
    is a phase verification human item, read against ``_MT5_DERIVE_READ_TIMEOUT_S``, and the
    founder decides on any reopening. A hung tick crossing is a wedge like any other read,
    which the existing timeout and restart arm handles.
    """
    if not fresh:
        return read_s
    return read_s + wait_s + _MT5_HISTORY_TRAILING_READ_S

# The gap between two settle-loop reads. Also the tunable RESEARCH A1 names: an
# unchanged non-zero (or immaterial-zero) count across `_MT5_HISTORY_STABLE_INTERVALS`
# of these is what "settled" means, so a longer interval is a stricter test. Reads are
# only ever compared exactly this far apart (review CR-01). Plain constant, no env
# override.
_MT5_HISTORY_POLL_S: Final[float] = 2.0

# How many CONSECUTIVE full poll intervals the count must hold before the history
# counts as settled (review WR-02). 2 means three equal reads: one equal pair can be a
# stale on-disk cache served before the delta lands, or a chunked download's pause.
# Must fit the budget (`_MT5_HISTORY_STABLE_INTERVALS * _MT5_HISTORY_POLL_S <=
# _MT5_HISTORY_WAIT_S`, pinned in test_mt5_concurrency.py) or no history could ever
# settle. Plain constant, no env override.
_MT5_HISTORY_STABLE_INTERVALS: Final[int] = 2

# MT5CONC-01 (Phase 137 plan 01): the wall-clock ceiling on an ACTIVE terminal
# restart (bounded shutdown + re-connect) invoked on the derive read-timeout
# branch. The 10s magnitude mirrors exchange.py:_ACLOSE_TIMEOUT_S — a bounded
# teardown+rebuild is the same order as a bounded close. It MUST stay far under
# TIMEOUT_PER_KIND["derive_broker_dailies"] (15 min) so a hung restart can never
# itself push the job into the outer dispatch ceiling: the restart is best-effort
# recovery, and a restart that wedged is abandoned at this bound exactly like the
# hung read (never a nested wedge of the sequential worker).
_MT5_RESTART_TIMEOUT_S: Final[float] = float(
    os.getenv("MT5_RESTART_TIMEOUT_S", "10.0")
)

# D-29 (Phase 153.3, plan 04): the bound on ACQUIRING the terminal — which is a
# DIFFERENT thing from the bound on OPERATING it, and the distinction is the whole
# point of this constant. Every other ceiling in this module (and every wait_for at
# the three job call sites) sits INSIDE the lock: a queued caller's own timer starts
# only once it already holds the terminal, so its wait for the terminal is unbounded.
# An INTERACTIVE validation must be able to give up waiting for the terminal WITHOUT
# waiting for the terminal — a human is sitting in front of it and the client budget
# (D-26, 120 000 ms) is counting.
#
# ⚠️ It applies to the interactive validate path ONLY. The daily batch passes
# `wait_s=None` and keeps today's patient unbounded queueing: it has all day, it is
# sequential, and bounding it would convert serialization into batch FAILURE — a
# strictly worse outcome than waiting. This is why the three existing job call sites
# need no edit.
#
# ⛔ It caps CONCURRENCY, and nothing else. It is emphatically not a limit on how
# many accounts exist: MT5 binds one account per terminal AT A TIME — a
# serialization constraint, not a capacity one — so ONE terminal cycles through
# hundreds of accounts across a day. The number of MT5 clients is not
# architecturally limited (D-29, REVISED 2026-08-08).
_MT5_LEASE_WAIT_S: Final[float] = float(os.getenv("MT5_LEASE_WAIT_S", "20.0"))

# Log a lease acquisition only when the caller actually had to QUEUE for a
# non-trivial time — an uncontended acquire is the normal case and logging it would
# bury the signal. Plan 153.3-05 turns this into the `stage` + `duration_ms` event
# that Phase 155 reads to set the real number (D-27 / D-32).
_MT5_LEASE_WAIT_LOG_THRESHOLD_S: Final[float] = 0.5


# ⭐ Phase 307 (MT5RESIL) — HOLDING THE LEASE THROUGH A SILENCE.
#
# rpyc's 30 s limit is ours alone: the gateway keeps running the call we stopped
# waiting for, serves everything from one process, and answers nobody until it ends.
# Releasing the lease there sends the next caller into the same silence, which is how
# one slow account switch failed ten jobs in the night of 2026-12-22. So the job that
# met the silence keeps the lease until the gateway answers, bounded.
#
#: The longest silence measured on PROD is 530 s (2026-12-22 01:15:58Z to 01:24:48Z);
#: plus one 30 s probe, rounded up.
_MT5_GATEWAY_SILENCE_WAIT_S: Final[float] = 600.0
#: The advisory balance read runs in the interactive lane, where one job at a time is
#: dispatched, so it may hold that lane only briefly. It then returns no balance.
_MT5_BALANCE_SILENCE_WAIT_S: Final[float] = 90.0

_T = TypeVar("_T")


class Mt5GatewaySilentError(Exception):
    """The gateway stayed silent past the job's wait. Phase 307 D-07.

    A PLAIN ``Exception``, like ``Mt5HistoryUnsettledError``: an ``Mt5ClientError``
    could be read as a credential verdict, and a ``TimeoutError`` would take the
    terminal-restart arm, whose restart cannot get through a silent gateway either.
    The caller defers its job.
    """


async def _bounded_mt5_read(
    client: "Mt5Client", read: Callable[[], _T], *, bound_s: float, until: float
) -> _T:
    """``read`` in a thread under ``bound_s``, except that a bound which ends while a
    round trip is still inside its own rpyc limit waits for that trip (D-06): walking
    away there frees the lease over a call the gateway is still running. A hang outside
    a round trip, or one that outlives the rpyc limits, is a ``TimeoutError`` as before."""
    task = asyncio.ensure_future(asyncio.to_thread(read))
    try:
        try:
            return await asyncio.wait_for(asyncio.shield(task), timeout=bound_s)
        except asyncio.TimeoutError:
            if task.done() or not client.round_trip_in_flight:
                raise
        # At most the connect, `initialize` and `login` are still to come, each ended by
        # its own rpyc limit; after them the read has its usual bound again.
        full_s = 3 * _MT5_REQUEST_TIMEOUT_S + bound_s
        extension_s = min(full_s, until + bound_s - time.monotonic())
        try:
            return await asyncio.wait_for(
                asyncio.shield(task), timeout=max(0.0, extension_s)
            )
        except asyncio.TimeoutError:
            if task.done() or extension_s == full_s or not client.round_trip_in_flight:
                raise
            raise Mt5GatewaySilentError(
                "the MT5 read did not end within the job's time limit"
            ) from None
    finally:
        # As `wait_for` itself does with an un-shielded task. The thread cannot be
        # interrupted; the lease's epoch bump fences it.
        if not task.done():
            task.cancel()


async def mt5_read_through_silence(
    client: "Mt5Client",
    read: Callable[[], _T],
    *,
    bound_s: float,
    until: float,
) -> _T:
    """Run ``read`` (blocking, starting with ``client.login``) inside the caller's
    lease; if the gateway leaves a round trip unanswered, wait for it and run the
    same ``read`` ONCE more (Phase 307 D-03).

    ``bound_s`` bounds each run; ``until`` (``time.monotonic()``) is the latest the
    second run may start; ``client.silence_wait_max_s`` caps the wait for an answer
    alone. Raises ``Mt5GatewaySilentError`` when the gateway did not answer by then, or
    went silent again. Every other exception, and the whole path
    of a run that meets no timeout, is exactly the caller's old
    ``wait_for(to_thread(read), bound_s)``.
    """
    try:
        return await _bounded_mt5_read(client, read, bound_s=bound_s, until=until)
    except Mt5GatewayTimeoutError as exc:
        logger.warning(
            "mt5: the gateway did not answer a job's read in time (%s); keeping the "
            "terminal lease until it answers, at most %.0f s",
            exc,
            max(0.0, min(client.silence_wait_max_s, until - time.monotonic())),
        )
    silent_since = time.monotonic()
    if not await asyncio.to_thread(
        client.wait_until_answering, min(client.silence_wait_max_s, until - silent_since)
    ):
        raise Mt5GatewaySilentError("the MT5 gateway did not answer within the wait")
    logger.warning(
        "mt5: the gateway answered again after %.0f s; running the read once more",
        time.monotonic() - silent_since,
    )
    try:
        return await _bounded_mt5_read(client, read, bound_s=bound_s, until=until)
    except Mt5GatewayTimeoutError as exc:
        raise Mt5GatewaySilentError(
            "the MT5 gateway went silent again on the second read"
        ) from exc


async def _mt5_bounded_restart(
    client: "Mt5Client", *, log_prefix: str = "derive_broker_dailies"
) -> None:
    """MT5CONC-01 — ACTIVELY restart a wedged MT5 terminal, bounded so it can never
    itself nest-wedge the SEQUENTIAL worker.

    ``Mt5Client.restart()`` is blocking RPyC (like the read), so it runs OFF the
    event loop via ``to_thread`` and is capped by ``_MT5_RESTART_TIMEOUT_S`` (~10s,
    far under the 15-min dispatch ceiling). A hung restart is ABANDONED at the bound
    exactly like a hung read — the thread is never joined. Best-effort recovery: any
    failure (the ``wait_for`` firing, a transport raise) is logged and SWALLOWED so
    the restart can never mask or replace the caller's transient classification.
    Kept module-level (not nested in the branch) because plan 137-02 reuses it for
    the login-mismatch branch.

    ⭐ RE-CUT 2026-08-11 (153.5 / WIZFORM-ABANDON, finding #5 — THIS IS ITS OWN
    SITE). "Abandoned at the bound; the thread is never joined" is still true, and
    joining it was REJECTED (it would block the lease for as long as the hung
    thread — the WEDGE-01 class D-25 forbids). What changed is the CONSEQUENCE of
    abandoning it: the zombie is now FENCED. Its ``stale.shutdown()`` — the ONE
    permitted teardown left in the tree — refuses once this holder's lease has
    released and bumped the terminal's generation, instead of destroying the single
    shared IPC pipe under whoever holds the terminal next (``-10004``). The refusal
    surfaces as ``Mt5SessionAbandoned``, which the broad ``except`` below already
    swallows with a WARNING, so this function's caller-visible behaviour is
    unchanged. ⚠️ D-43: the fence cannot un-send a shutdown already dispatched on
    the wire; it closes the case where the zombie ARRIVES at the shutdown late.
    """
    try:
        await asyncio.wait_for(
            asyncio.to_thread(client.restart), timeout=_MT5_RESTART_TIMEOUT_S
        )
    except (asyncio.TimeoutError, Exception):  # noqa: BLE001 — best-effort recovery
        # SF-M1 — the job name was HARDCODED here while three different jobs call
        # this helper, so a failed restart named the wrong job during incident
        # triage. `mt5_probe.read_terminal` already takes a prefix; this now
        # matches it. The default preserves the historical string for any caller
        # that does not pass one.
        logger.warning(
            "%s: bounded mt5 terminal restart did not complete "
            "within its wall-clock bound — abandoning it; the transient retry will "
            "reconnect on the next attempt (MT5CONC-01)",
            log_prefix,
        )


# MT5CONC-02 (Phase 137 plan 02): module-level per-terminal asyncio.Lock registry,
# keyed by the process-wide terminal identity (host:port via Mt5Client.terminal_key),
# mirroring position_reconstruction.py:308-317. It MUST be module-level, NOT a
# Mt5Session attribute: _make_mt5_session builds a FRESH Mt5Session + Mt5Client per
# job, so a Session-attached lock would be a brand-new Lock object per job and
# serialize NOTHING (the Pitfall-1 anti-pattern). Keyed by terminal_key so every job
# hitting the ONE shared Wine terminal contends on the SAME Lock.
#
# Phase 151: this registry lives HERE, in a leaf module, and not in job_worker,
# because allocator_positions.py (the holdings job kind) is imported LAZILY by the
# job_worker handler to avoid an import cycle — it therefore cannot import the
# registry from job_worker, and a local copy would be a SECOND registry that
# serializes nothing (see the module docstring).
#
# The dict grows unboundedly BY DESIGN (same rationale as the reconstruct registry):
# evicting a Lock with waiters parked on it would silently break serialization, and
# terminal cardinality is bounded (v1 = ONE gateway terminal, O(1) keys).
#
# SCOPE — a DOCUMENTED gap, not silently assumed: an asyncio.Lock is
# SINGLE-EVENT-LOOP. It serializes the shared terminal only WITHIN one process's
# event loop.
#
# ⭐ CORRECTED 2026-08-09 (Phase 153.3 plan 04). This block used to say the lock
# does not serialize "the separate FastAPI validate process". That is stale: the
# worker loops run as background asyncio TASKS INSIDE the API process
# (main.py's lifespan — the dispatch/watchdog/enqueue loops), so the router and the
# worker share ONE event loop and this lock DOES serialize them against each other
# today. That is exactly what makes it correct for `routers/exchange.py` to take the
# same lease via `mt5_terminal_lease` below (D-29) rather than race the worker.
#
# ⛔ Do not read that as cross-process serialization. The honest remaining gap is
# REPLICAS: two gateway/API replicas each own their own event loop, their own
# registry and therefore their own Lock objects, and serialize NOTHING against each
# other. That is why D-33 pins the gateway to a SINGLE replica (recorded in
# docs/runbooks/mt5-go-live.md by plan 153.3-05) and why a scale-up is a correctness
# change, not a capacity knob. The plan-02 login bracket (account_info().login ==
# expected, asserted pre+post the read) remains the cross-replica safety net and is
# NOT weakened by the lease.
#
# ✅ CLOSED 2026-08-09 (plan 153.3-06 / D-35). The dispatch-epilogue
# `aclose_exchange` close still sits OUTSIDE this lock and that is now SAFE — not
# because of the loop topology (the old argument, twice dead: the worker loops run
# in the API process, and a `finally` cannot lease anyway without queueing inside
# an error path), but because the epilogue no longer performs terminal IPC AT ALL.
# `Mt5Client.close()` closes only our own rpyc transport; `mt5.shutdown()` was
# deleted at the sink, so there is nothing left there to serialize. The argument
# changed, the conclusion did not.
#
# ⭐ RE-CUT 2026-08-11 (153.5 / WIZFORM-ABANDON, finding #5). The sentence that
# used to close the paragraph above — "the ONE remaining teardown is
# `Mt5Client.restart()` … and every one of its call sites is INSIDE this lock,
# which `tests/test_mt5_shutdown_roster.py` derives from source" — was the D-35
# safety argument, and it was FALSE on the abandonment path. The four call sites
# are indeed lexically inside this lock, and the roster does indeed derive that
# from source; but a `to_thread` restart that outlives its `wait_for` executes
# AFTER its caller unwound and released, so the lexical enclosure says nothing
# about where the `shutdown()` actually lands. The roster's enclosure proof is
# LEXICAL by construction and cannot see this — which is why it is green on the
# defect today.
#
# The claim as it now stands: the ONE remaining teardown is `Mt5Client.restart()`,
# reached only via `_mt5_bounded_restart`; its four call sites are lease-enclosed
# (the roster's lexical half, still derived from source); AND the shutdown is
# fenced at RUNTIME by the per-terminal epoch this lease bumps on release, checked
# in `Mt5Client.restart` immediately before the `stale.shutdown()`. Two guards, two
# questions — ⛔ do not try to make the ast roster answer the runtime one.
#
# ⭐ CORRECTED 2026-11-25 (Phase 230 MT5NIGHTLY, MT5D-02) — the REPLICAS / cross-process
# gap this block documents is now CLOSED, and the paragraphs above are kept as lineage.
# `mt5_terminal_lease` takes a database lease row (`services.mt5_xlease`) after this
# in-process lock, so the backfill worker and the API process, each with its own event
# loop and its own registry, no longer log the one terminal into different accounts at
# once (the cause of the 2026-11 derive second attempts). Three things did NOT change:
#   * this in-process lock still orders callers INSIDE one process, and it is still the
#     one registry;
#   * the MT5CONC-02 login bracket (`account_info().login == expected`, asserted pre and
#     post the read) stays as the last-resort net and is NOT weakened by the lease;
#   * the per-process holder and history-settled registries are still per process
#     (230-RESEARCH, Runtime State Inventory): the lease serializes access but does not
#     make those registries cross-process.
#
# ⭐ CORRECTED 2026-12-10 (Phase 273 SYNCFAULTS, VROB-04) — the last bullet above is kept as
# lineage. The registries are still per process, but `mt5_terminal_lease` now drops the
# holder record and the history-settled record after another process held the terminal,
# which it reads from `acquired_at` on the kept lease row (`services.mt5_xlease`). The wait
# is then due again, so a different account's cache is never called complete. Relaunch debt
# and scrub owed are KEPT, by the founder ruling "Two only (Recommended)": a stale TRUE is
# the safe direction for them. The named limit is the read-then-acquire window: another
# process that acquires AND releases between this process's pre-read and its own acquire is
# not seen, and closing that needs the acquire RPC to return the predecessor (a migration).
_MT5_TERMINAL_LOCKS: dict[str, asyncio.Lock] = {}


def reset_terminal_state_for_tests() -> None:
    """Clear ALL process-wide per-terminal state — the ONE reset every test module
    should call, rather than a sixth hand-rolled ``.clear()``.

    Today that is two registries plus one task set: the ``asyncio.Lock`` registry
    here, the WIZFORM-ABANDON / D-36 epoch registry in ``services.mt5_client``, and
    the cross-process lease client's late-grant cleanup tasks (Phase 230). Five test
    modules already hand-cleared the first one; adding the epoch registry to each
    of them independently is how one of them ends up missing the third registry
    somebody adds next year. Test modules call THIS; new per-terminal state is
    added HERE, once.

    Why the epoch registry needs the reset at all (RESEARCH Pitfall 8): a bump
    leaked out of one test fences a client built by the next, which under
    ``-n auto --dist loadgroup`` is a SIXTH flake mechanism in a suite that already
    carries five documented ones.

    ⛔ Test-only. Nothing in production may call it: dropping a live terminal's
    generation would silently un-fence exactly the abandoned thread the epoch
    exists to refuse.
    """
    _MT5_TERMINAL_LOCKS.clear()
    _reset_mt5_epochs_for_tests()
    _reset_xlease_state_for_tests()


def _mt5_terminal_lock_for(terminal_key: str) -> asyncio.Lock:
    # setdefault is atomic across coroutine resumption — there is no await between
    # the lookup and the insert, so within one event loop two simultaneous first-
    # callers for the same terminal cannot end up with two different Lock objects.
    # Single-event-loop safe (see the cross-process gap noted above).
    return _MT5_TERMINAL_LOCKS.setdefault(terminal_key, asyncio.Lock())


class Mt5TerminalBusyError(Exception):
    """D-29 — the terminal was still held when the INTERACTIVE acquisition bound
    expired. We never touched it; nothing about the caller's credentials is known.

    Deliberately a PLAIN ``Exception``, NOT an ``Mt5ClientError`` subclass —
    the same discipline as ``_Mt5PostReadVerificationError`` below and for the same
    structural reason: the credential classify/stamp arms match on
    ``Mt5ClientError``, so a busy terminal that inherited from it could be absorbed
    into a USER-ATTRIBUTED verdict (``auth`` / ``wrong_server``) and blame a working
    key for our own queue. Plain ``Exception`` makes that structurally impossible.

    ⛔ It carries no host, port, terminal key, queue depth or account value. A busy
    terminal is OUR infrastructure, never the user's key, and nothing about it may
    reach a response body (WIZFORM-03).
    """


class Mt5TerminalLeaseUnavailableError(Mt5TerminalBusyError):
    """Phase 230 (MT5D-02) — the cross-process lease could not be reached, so the
    terminal could not be taken safely. Failing closed: the caller never proceeds
    unserialized.

    A plain ``Exception`` lineage, never ``Mt5ClientError``, for the same structural
    reason as its parent: a lease outage is OUR infrastructure and must not be
    absorbed into a user-attributed credential verdict. It SUBCLASSES the busy error
    on purpose, so every existing busy arm (wizard, heal, liveness) treats a lease
    outage as busy with no edit.

    ⛔ It carries no host, port, terminal key, digest or queue depth.
    """


@asynccontextmanager
async def mt5_terminal_lease(
    terminal_key: str,
    *,
    wait_s: float | None = None,
    holder: str | None = None,
    site: str | None = None,
) -> AsyncIterator[None]:
    """D-29 — hold the ONE shared Wine terminal for the duration of the body.

    This is the SAME lease ``job_worker`` and ``allocator_positions`` already take;
    it is expressed as a helper only so the interactive validate path can bound its
    ACQUISITION. It is backed by ``_mt5_terminal_lock_for`` — the ONE registry.
    ⛔ It must never declare, copy or wrap a second ``dict[str, asyncio.Lock]``: two
    registries hand out two perfectly functional Lock objects per ``terminal_key``
    and serialize NOTHING (MT5CONC-02 / 151-RESEARCH Pitfall 2, and the module
    docstring above).

    ``wait_s=None`` (the default) → acquire with NO bound, i.e. byte-equivalent to
    today's ``async with _mt5_terminal_lock_for(key):``. That is the BATCH
    behaviour and it is why the three existing job call sites need no edit.

    ``wait_s`` a float → the acquisition is bounded and a caller that is still
    queued at the bound raises ``Mt5TerminalBusyError`` INSTEAD of waiting. That is
    the interactive behaviour (``_MT5_LEASE_WAIT_S``): a human validating a key must
    be able to give up waiting for the terminal without waiting for the terminal.

    ⚠️ Release discipline, both halves of it, because getting either wrong wedges
    the terminal for EVERY future caller:
      * the release is in a ``finally``, so an exception raised by the caller inside
        the body cannot strand the lock;
      * a timed-out acquisition releases NOTHING — it never held the lock, and
        releasing one it does not own would either raise ``RuntimeError`` or hand a
        second caller a lease over a live IPC region. ⛔ For exactly the same
        reason it BUMPS NOTHING and STAMPS NOTHING: the ``Mt5TerminalBusyError``
        raise sits ABOVE the ``try`` below, so a caller that never held the
        terminal cannot fence the caller that does.
    Both are pinned by tests in ``tests/test_mt5_concurrency.py``.

    ⭐ WIZFORM-ABANDON / D-36 — the lease is also where the ABANDONED-THREAD fence
    is driven, because the lease is the only thing that knows when a terminal has
    changed hands:
      * on acquisition it stamps the caller's context with
        ``(terminal_key, epoch_at_acquire)``. ``asyncio.to_thread`` copies the
        context at spawn, so work handed off inside the body carries that stamp
        FROZEN even after this lease releases — which is what lets the
        construction fence tell a zombie from a live caller (D-36 AMENDED (ii));
      * on EVERY exit path — normal return, a raising body, a cancelled holder —
        the ``finally`` bumps the terminal's generation, which fences every
        subsequent session touch made by work this holder abandoned (D-36 (i)).

    ⭐ Phase 164.6.6 criterion 1 — the lease is also where a HANDOVER is seen.
    ``holder`` (an ``api_key_id`` or a closed literal from ``services.mt5_client``)
    is stamped into the context beside the occupancy, so a successful login in
    the body records it as the terminal's holder. The registry is read on
    acquisition and again right after release; when it changed, ONE handover
    row naming the displaced and the incoming holder is written, tagged with
    ``site`` (``services.mt5_handover``). A caller that never held the terminal
    (the busy raise) records nothing.

    ⭐ Phase 230 (MT5D-02) — the lease is TWO-STAGE. After the in-process lock it takes
    a database row (``services.mt5_xlease``) that serializes this terminal across
    PROCESSES, because the backfill worker and the API process each own their own
    event loop and their own lock registry. ``wait_s`` is ONE deadline across both
    stages; a bounded caller that finds another process holding the terminal raises
    the same ``Mt5TerminalBusyError``, an unbounded caller waits, and a lease the
    database cannot answer raises ``Mt5TerminalLeaseUnavailableError`` (a busy
    subclass). While the body runs the row is renewed in the background; a holder
    that loses it is fenced through the epoch bump. The database release runs inside
    the local hold, before ``lock.release()`` (DEC-02-A).
    """
    lock = _mt5_terminal_lock_for(terminal_key)
    queued_at = time.monotonic()

    if wait_s is None:
        await lock.acquire()
    else:
        try:
            await asyncio.wait_for(lock.acquire(), timeout=wait_s)
        except asyncio.TimeoutError:
            # Names the bound only — never the terminal key, the host, the port or
            # the queue depth (T-153.3-20).
            logger.warning(
                "mt5_terminal_lease: gave up waiting for the terminal after %.1fs "
                "— the terminal is busy; refusing rather than queueing further "
                "(D-29)",
                wait_s,
            )
            raise Mt5TerminalBusyError(
                "the MT5 terminal was still in use when the acquisition bound expired"
            ) from None

    # Phase 230 (MT5D-02) — the CROSS-PROCESS half. We hold the in-process lock; now
    # take the database lease, so the backfill worker and the API process never log the
    # one terminal into different accounts at once. ONE deadline covers both stages:
    # the database stage gets what is left of `wait_s`.
    #
    # ⛔ Every arm below releases the LOCAL lock and stamps, bumps and records NOTHING:
    # a caller that never held the terminal cannot fence the one that does, and the
    # unreleased lock would wedge every later caller in this process.
    remaining = (
        None if wait_s is None else max(0.0, wait_s - (time.monotonic() - queued_at))
    )

    def _lost_the_lease() -> None:
        # The self-fence (DEC-02-C). Called by the renew task when the database lease
        # is lost while the body runs: bumping the epoch makes the body's NEXT session
        # touch refuse (`Mt5SessionAbandoned`).
        bump_mt5_terminal_epoch(terminal_key)

    try:
        hold = await acquire_terminal_xlease(
            terminal_key,
            holder=holder,
            site=site,
            bound_s=remaining,
            on_lost=_lost_the_lease,
        )
    except XLeaseBoundExpired:
        lock.release()
        # Names the bound only — never the terminal key, the host, the port or the
        # queue depth (T-153.3-20).
        logger.warning(
            "mt5_terminal_lease: gave up waiting for the terminal after %.1fs "
            "— the terminal is busy in another process; refusing rather than "
            "queueing further (D-29)",
            wait_s if wait_s is not None else 0.0,
        )
        raise Mt5TerminalBusyError(
            "the MT5 terminal was still in use when the acquisition bound expired"
        ) from None
    except XLeaseUnavailable:
        lock.release()
        raise Mt5TerminalLeaseUnavailableError(
            "the MT5 terminal lease could not be reached"
        ) from None
    except BaseException:
        lock.release()
        raise

    # Phase 273 (VROB-04): another process held the terminal since this process's last
    # grant, so the per-process holder and settled records describe a terminal state that
    # has moved. Drop those two (founder ruling "Two only (Recommended)": relaunch debt
    # and scrub owed are kept) BEFORE `before` is read, so the history wait is taken and
    # a login in the body records a handover against `HOLDER_UNKNOWN`.
    if hold.foreign_since_record:
        forget_mt5_terminal_holder_and_settled(terminal_key)

    # ONE call, reached only when the acquisition arms above ALL succeeded (the
    # bounded arms' expiry raises rather than falling through), so the stamp covers
    # both without a second, drift-prone copy of it.
    token = begin_mt5_lease_occupancy(terminal_key)
    holder_token = begin_mt5_lease_holder(holder)
    before = mt5_terminal_holder(terminal_key)

    waited_s = time.monotonic() - queued_at
    try:
        # Phase 273 (VROB-04): read this grant's `acquired_at` back from the row INSIDE
        # the `try`, whose `finally` releases the hold. Run between the grant and the
        # `try`, a cancellation here would leave a granted row held until its TTL.
        await hold.note_own_grant(terminal_key)
        if waited_s >= _MT5_LEASE_WAIT_LOG_THRESHOLD_S:
            # Queueing is REAL work and must be observable, or a slow validate looks
            # like a slow broker. Plan 153.3-05 promotes this to the structured
            # `stage` + `duration_ms` event.
            logger.info(
                "mt5_terminal_lease: waited %.2fs for the terminal before acquiring "
                "it (the terminal serializes; this is queueing, not broker latency)",
                waited_s,
            )
        yield
    finally:
        # ORDER IS LOAD-BEARING (WIZFORM-ABANDON / D-36, Phase 230 DEC-02-A).
        #  0. STOP RENEWING first, synchronously (`task.cancel()`): a renew that fired
        #     after the bump below would be a renew for a lease this holder has
        #     already given up.
        #  1. BUMP BEFORE RELEASE. It makes "no successor can hold the terminal
        #     while the outgoing generation is still current" true BY
        #     CONSTRUCTION: the next holder cannot even be scheduled until the
        #     lock is released, by which point this holder's abandoned threads are
        #     already stale. Releasing first opens a window — narrow, and no test
        #     schedules a successor inside it, so this ordering is guaranteed by
        #     construction and by this comment, not by a red test.
        #  2. Un-stamp SECOND, so the stamp is live for the whole hold (the
        #     holder stamp with it — Phase 164.6.6).
        #  3. Release the DATABASE row, then the LOCAL lock LAST, in a nested
        #     try/finally so a cancellation during the RPC cannot strand the local
        #     lock for every other caller in this process. The row goes FIRST (the
        #     deliberate difference from RESEARCH Pattern 1): an in-process successor
        #     then never meets its own predecessor's row, which keeps the
        #     `mt5_xlease_waited` event a clean cross-process signal. The cost is at
        #     most one bounded RPC added to the local hold.
        #  4. Phase 164.6.6 — only AFTER the release, the handover diff. The
        #     read follows `lock.release()` with NO `await` between them, so no
        #     successor can have run yet and the read still sees THIS hold's
        #     final holder. The record is AWAITED here, deliberately not spawned
        #     as a background task: a raising background task reaches
        #     `main.lifespan`'s crash handler, which stops dispatch. Awaited
        #     after the release, it never lengthens the terminal hold.
        #     ⛔ It is the recorder's NEVER-RAISES contract (pinned by the shared
        #     predicate in `tests/test_mt5_session_episodes.py`) that keeps the
        #     body's own exception intact through this `finally`: a raise here
        #     would replace it. The same holds for `hold.release()`.
        hold.stop_renewing()
        bump_mt5_terminal_epoch(terminal_key)
        end_mt5_lease_holder(holder_token)
        end_mt5_lease_occupancy(token)
        try:
            await hold.release()
        finally:
            lock.release()
        after = mt5_terminal_holder(terminal_key)
        if after is not None and after != before:
            await record_mt5_terminal_handover(
                previous_holder=before or HOLDER_UNKNOWN,
                incoming_holder=after,
                site=site or HOLDER_UNATTRIBUTED,
            )


class _Mt5PostReadVerificationError(Exception):
    """IN-01 — a transient transport blip on the ASSERTION-ONLY POST login bracket.

    The POST bracket re-reads ``account_info()`` purely to re-assert the account
    AFTER the correct account's deals were already fetched successfully. A genuine
    network/terminal blip on that re-read surfaces as an ``Mt5ClientError``. Routing
    it through the shared ``except Mt5ClientError`` classify/stamp arm risks a
    PERMANENT user-attributed ``failed`` stamp (if ``classify_mt5_login_error``
    reads it as ``auth``/``wrong_server``) even though the economic read of the
    CORRECT account succeeded — a credential verdict for a mere verification gap.

    ⚠️ 164.5.4 narrowed HOW OFTEN that mis-read can happen, not WHETHER it matters.
    The classifier's tables were bare words, so almost any transport text matched;
    they are anchored phrases now and an unrecognised message degrades to
    ``transient`` by the refusal rule. ⛔ That is emphatically NOT a reason to route
    this through the shared arm: the tables are ``[ASSUMED]`` and gain members as
    the live spike measures pairs, and the type-level separation below is a
    structural guarantee where a phrase set is only a bet.

    Deliberately a PLAIN ``Exception``, NOT an ``Mt5ClientError`` subclass, so the
    classify/stamp arm is structurally UNABLE to absorb it: it routes instead to a
    dedicated TRANSIENT (re-queue), no-stamp branch. It carries only the already-
    secret-scrubbed ``Mt5ClientError`` text.

    It does NOT weaken the trust guarantee: a genuine wrong-account POST read raises
    ``Mt5AccountMismatchError`` (a different type, raised by ``_assert_expected_login``
    OUTSIDE the wrapped ``account_info()`` call), which still routes to the
    mismatch arm — so ``api_verified`` can never be stamped on the wrong account.
    """
