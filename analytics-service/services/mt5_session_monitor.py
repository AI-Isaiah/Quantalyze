"""Phase 164.6.4 (MT5KEEPALIVE) — the SESSION MONITOR: the thing that NOTICES
the MT5 terminal's broker session has lapsed, without a human and without waiting
on an unrelated restart (criterion 2).

WHAT THIS IS FOR. Phase 164.6.2's boot heal is deployed, armed and IDLE: it fires
once at analytics startup, and analytics startup is not correlated with the
terminal losing its session — wave 5 measured NO analytics deployment at all on
the day the session lapsed. The exposure is therefore the DARK WINDOW (``≥2h34m``
confirmed, inside a ``≈8h05m`` bracket) and not the recovery (``00:03:43`` at
worst). This module supplies the trigger the system did not have.

⛔ **THIS IS THE DETECTION POLL CADENCE. IT IS NOT THE KEEPALIVE INTERVAL, AND
THIS PHASE DOES NOT CHOOSE THAT NUMBER** (criterion 1, D-3, and D-06 of Phase
164.6.2). Wave 5 produced exactly ONE observation of each quantity and an interval
set from ``n=1`` is the guess D-06 exists to prevent. The cadence below is derived
from INSTRUMENT BOUNDS and ZERO session-lifetime observations, which is precisely
why choosing it does not violate criterion 1. The keepalive interval is a
DIFFERENT number, chosen in a follow-up against ``n>1`` — and no symbol, env var,
constant or default for it may exist anywhere in ``analytics-service/services/``.
⛔ The module is named for the SESSION MONITOR so a later reader cannot conflate
the two; the first reader to find a knob for the other number will set it.

⚠️ **NAMING, AND IT IS A DELIBERATE CORRECTION TO CONTEXT D-2.** D-2 suggested
``probe_mt5_session_once``. That name claims a READ-ONLY probe, and this function
may send a credential after a ``-6``. A symbol that names the wrong thing is
precisely this repo's recorded defect class, and criterion 3 is about exactly that
distinction. The SHAPE D-2 locks — two symbols, and the loop's ``while`` inside
its own single guard — is honoured exactly; only the name is corrected.

⛔ **TWO SYMBOLS, AND THE REASON IS STRUCTURAL RATHER THAN STYLISTIC.** The
never-raises AST predicate's rule is "EXACTLY ONE top-level statement and it must
be the ``try``". Inlining the tick into the loop would make the loop's guard body
carry both the tick and the ``while``, and the per-tick SURVIVAL property would
stop being separately statable — leaving only the containment half, which on a
loop is the half that ENDS IT. A keepalive that dies silently on tick 3 behind a
green worker is this phase's own defect class arriving inside the fix.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Final

from services.closed_sets import mt5_enabled_is_deliberate, mt5_enabled_server
from services.redact import scrub_freeform_string

# ⛔ IMPORTED UNDER THEIR LEADING UNDERSCORES, DELIBERATELY, and for the reason
# `mt5_relogin` itself gives when it imports `_redact_credential_values` from
# `mt5_client`: these are the SHIPPED controls, and a second copy here would be
# exactly the drift their own gates exist to prevent.
#
#   * `_env_float` is the SHIPPED knob reader. Its properties come with it
#     unchanged — absent/blank/non-numeric/zero/negative/nan/inf all fall back to
#     the default, `math.isfinite` is tested FIRST so a `nan` cannot slip through
#     a naive range check, the effective window can never be empty from either
#     end, and the VALUE is never logged, only the NAME and the fault class.
#   * `_MT5_RELOGIN_BUDGET_CEILING_S` is the heal's DECLARED budget ceiling and is
#     this module's cadence FLOOR — a derivation, not a coincidence (see below).
#   * `_log_configuration_fault_once` is the once-per-process throttle, so a
#     disabled kill switch says so ONCE rather than on every tick forever.
#   * `_MT5_ENABLED_ENV_NAME` is the kill switch's NAME, so the skip line can name
#     the variable without re-spelling the string `closed_sets` owns.
from services.mt5_relogin import (
    _MT5_ENABLED_ENV_NAME,
    _MT5_RELOGIN_BUDGET_CEILING_S,
    _MT5_RELOGIN_LEASE_WAIT_CEILING_S,
    _env_float,
    _log_configuration_fault_once,
    HEAL_SOURCE_SESSION_MONITOR,
    heal_mt5_terminal_session,
)

# ⛔ WR-03 — the disabled-switch reading, COUNTED rather than merely
# logged-once. `_log_configuration_fault_once` throttles to ONE line per
# process, which is invisible after the first tick; recording the refusal as a
# `not_measured` reading puts it on the SAME blind-run counter — ⛔ WR-14
# (round 3) — but only `KIND_DISABLED` (a genuine operator decision) is
# exempted from the blind-run ESCALATION; `KIND_KILL_SWITCH_UNPARSEABLE` (a
# value `mt5_enabled_server()` could not recognise as a decision) is a
# MISCONFIGURATION and stays on the same escalation as
# `busy_skip`/`budget_abandoned`/the `code=0` sentinel.
from services.mt5_session_episodes import (
    KIND_DISABLED,
    KIND_KILL_SWITCH_UNPARSEABLE,
    KIND_TICK_DEADLINE,
    classify_reading,
    record_mt5_session_reading,
)

# ⭐ Phase 245 ALERTPAGE (ALRT-04 / WR05): the validation role's outage tracker, fed
# from the probe-bound arm below. No import cycle: `mt5_outage_alert` imports only
# `ops_alert`, `ops_alert_open` and `mt5_session_episodes`.
from services.mt5_outage_alert import ROLE_VALIDATION, note_outage_reading

# ⭐ Phase 164.6.8 plan 06 (D-09): the validation terminal's liveness probe, run
# AFTER the jobs heal each tick. See that module's docstring for the instrument
# choice, the cadence argument and the never-raises shape.
from services.mt5_validation_liveness import (
    PROBE_TICK_BOUND_S,
    READ_TICK_BOUND_S,
    note_scrub_reader_failure,
    probe_validation_terminal,
    read_unscrubbed_validation_terminal,
)

logger = logging.getLogger("quantalyze.analytics.mt5_session_monitor")

#: The ONE new knob this phase adds. ⛔ It is the DETECTION POLL INTERVAL.
MT5_SESSION_POLL_INTERVAL_ENV: Final[str] = "MT5_SESSION_POLL_INTERVAL_S"

# --------------------------------------------------------------------------- #
# THE CADENCE, DERIVED SO A READER CAN CHECK IT RATHER THAN TRUST IT. ⛔ NO
# SESSION-LIFETIME OBSERVATION ENTERS ANY OF THESE THREE NUMBERS.
#
#   FLOOR = the heal's DECLARED BUDGET CEILING **plus its bounded lease-acquire
#     CEILING** (WR-08, round 2). A tick must never still be running when the
#     next one starts, or the loop would overlap itself against a shared
#     terminal — but a tick's wall-clock cost is not the budget alone: it is
#     `_relogin_lease_wait_s()` (bounded acquire) PLUS `_relogin_budget_s()`
#     (bounded operation). ⛔ The budget bounds only the `to_thread` body; the
#     acquire happens BEFORE it. A floor equal to the budget ceiling alone let
#     this tick's own `wait_for` (WR-06) pre-empt the heal's own
#     `except asyncio.TimeoutError` arm and its `budget_abandoned` reading —
#     the ONE outcome the heal's own docstring calls "the outcome that leaves
#     the SYSTEM in a state nobody measured" — turning a COUNTED exit into
#     this tick's uncounted-until-WR-07 one. Summing both ceilings makes the
#     bound structural: the slowest tick the heal permits itself (acquire AND
#     operate) still finishes inside one interval, and a retune of either
#     ceiling carries through here rather than silently invalidating this
#     bound. It is also what makes WR-02's "the boot heal owns the boot
#     window uncontested" hold for every value each knob's own window admits:
#     `interval >= floor >= actual_lease_wait + actual_budget`.
#
#     ⚠️ STATED HONESTLY (IN-12, round 3) — this is a SUM, not an ORDERING, and
#     the two timers do NOT start together. The tick's own
#     `asyncio.wait_for(..., timeout=interval)` begins at t0; the heal's bounded
#     acquire begins at t0+e, after `mt5_enabled_server()`, the credential read,
#     the endpoint read and the INFO line. So at the exact configuration
#     `MT5_SESSION_POLL_INTERVAL_S=330`, `MT5_RELOGIN_LEASE_WAIT_S=30`,
#     `MT5_RELOGIN_BUDGET_S=300` — each individually legal — a heal consuming
#     both bounds in full expires at t0+e+330 while the outer deadline expires
#     at t0+330, and the outer one pre-empts the heal's own `budget_abandoned`
#     arm. That is BOUNDARY-ONLY: it needs all three knobs at their own extremes
#     simultaneously, and the shipped defaults leave the cadence minus
#     (`_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S` + the derived default budget
#     `_MT5_RELOGIN_ROUND_TRIPS * MT5_REQUEST_TIMEOUT_S +
#     _MT5_RELOGIN_CONNECT_SLACK_S`) of headroom. ⛔ Do not read the sentence
#     above as "impossible"; read it as "true for the sum, with the preamble as
#     the exception".
#
#     ⛔ CORRECTED 2026-09-25 (164.6.5 review round 1, SFH-10 / IN-01): this
#     sentence used to restate the defaults as "(600 / 2 / ~35) leave ~560 s of
#     headroom". The budget default was already 160 s when that was written and
#     164.6.5 raised it again, so the figure drifted twice. It is stated by
#     SYMBOL now, because a restated number next to a derivation is the drift
#     class this repo records; compute it from the symbols.
#
#   CEILING = 3600 s, the cadence of the independent hourly prod-prober. At or
#     above it this loop measures nothing that instrument does not already
#     measure, so it would add contention for the ONE shared terminal without
#     adding information.
#
#   DEFAULT = 600 s, inside that window. Against the MEASURED exposure (≥2h34m
#     confirmed dark) any cadence in the ten-to-fifteen-minute band collapses the
#     exposure by about one and a half orders of magnitude, and the difference
#     between 600 and 900 is immaterial to that — which is the point: the number
#     is not load-bearing, so it is not a guess dressed as a measurement. Worst
#     case duty cycle is the tick BUDGET over the cadence (`_relogin_budget_s()`
#     over `session_poll_interval_s()`) in the pathological case where every tick
#     both times out AND heals, and roughly one round-trip in the overwhelmingly
#     common already-authorized case. ⛔ It was stated as "about 27%" and drifted
#     with the budget (SFH-10); compute it from the two readers.
# --------------------------------------------------------------------------- #
_MT5_SESSION_POLL_INTERVAL_FLOOR_S: Final[float] = (
    _MT5_RELOGIN_BUDGET_CEILING_S + _MT5_RELOGIN_LEASE_WAIT_CEILING_S
)
_MT5_SESSION_POLL_INTERVAL_CEILING_S: Final[float] = 3600.0
_MT5_SESSION_POLL_INTERVAL_DEFAULT_S: Final[float] = 600.0


def session_poll_interval_s() -> float:
    """The DETECTION POLL INTERVAL, read PER CALL through the shipped reader.

    ⛔ Per call and never at import — 164.6.2's CR-02, whose own record is that a
    module-scope ``float(os.getenv(...))`` let an operator typo in a Railway
    variable abort uvicorn startup and take the WHOLE analytics service down
    under ``restartPolicyType ON_FAILURE x3``. Reading per call also means a
    retune takes effect on the next tick without a redeploy.
    """
    return _env_float(
        MT5_SESSION_POLL_INTERVAL_ENV,
        _MT5_SESSION_POLL_INTERVAL_DEFAULT_S,
        floor=_MT5_SESSION_POLL_INTERVAL_FLOOR_S,
        ceiling=_MT5_SESSION_POLL_INTERVAL_CEILING_S,
    )


async def run_mt5_session_monitor_tick() -> None:
    """ONE detection tick. Returns ``None`` on every path and NEVER raises.

    ⭐ **IT DELEGATES; IT DOES NOT RE-IMPLEMENT.** ``heal_mt5_terminal_session``
    already does, in order: kill switch -> credentials -> gateway endpoint ->
    BOUNDED lease by ``mt5_terminal_key`` -> ``to_thread`` under a budget ->
    CREDENTIAL-FREE probe -> branch on the code -> heal ONLY ``-6`` -> RE-PROBE ->
    classified verdict; and its budget (``_MT5_RELOGIN_ROUND_TRIPS`` rpyc
    crossings, since 164.6.5 the ipc_fault escalation's unconditional path) is
    already gated by ``test_the_budget_covers_the_ESCALATION_path_too`` and, for
    the ``-6`` path, ``test_the_budget_covers_every_round_trip_the_worst_case_
    path_makes``. ⛔ This said "five-round-trip budget" until 164.6.5 review
    round 1 (SFH-10), a count that had drifted twice.

    ⛔ NO second detector, NO second lease acquisition, NO second budget and NO
    second verdict vocabulary FOR THE JOBS TERMINAL. ⭐ Delegating adds ZERO entries
    to ``_PRODUCTION_LEASE_SITES`` and zero new ``Mt5Client`` lifetimes to reason
    about — write that as the argument, because it is the reason the monitor module
    itself holds no lease and the reason criterion 4's "it must not steal the
    terminal from live job processing" is inherited rather than re-argued: the
    heal's acquire is BOUNDED, so a busy terminal means SKIP and never QUEUE.

    ⭐ Phase 164.6.8 plan 06 (D-09 (a)) -- ONE lease is taken on this tick's behalf
    that is NOT the heal's: the VALIDATION terminal's liveness probe, after the heal
    (``mt5_validation_liveness.probe_validation_terminal``). Its roster entry is
    NAMED in ``tests/test_mt5_concurrency.py::_PRODUCTION_LEASE_SITES`` and this
    sentence does not restate the roster's size, because a live count beside a
    roster that grows is the citation-drift class that file's own header records.
    It does not steal that terminal either, by the same two arguments: it is a
    DIFFERENT terminal key from the jobs heal's, it is CREDENTIAL-FREE (it never
    logs in, so it changes no account and records no handover), and its acquire is
    short and BOUNDED (``_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S``), so a validation that
    holds the terminal makes the probe a ``busy_skip`` and never a queue. The
    monitor module STILL holds no lease; the probe's lives in its own module.

    ⛔ THE MONITOR NEVER LOGS IN TO MEASURE (criterion 3, D-1). The only reading
    it takes is the credential-free detector; the credentialed verb runs only
    after a ``-6``, inside the heal, exactly as it already did at boot.

    ⛔ THE KILL SWITCH IS READ FIRST, BEFORE ANYTHING IS CONSTRUCTED, and a
    disabled switch SKIPS THE TICK rather than ending the loop — so flipping it
    on takes effect without a redeploy. ⛔ Never ``return`` from the LOOP on a
    disabled switch; that would end it for the life of the process.
    """
    try:
        if not mt5_enabled_server():
            # Throttled to once per process: the loop ticks forever, and a
            # disabled switch is an operator DECISION rather than a
            # misconfiguration. ⚠️ It NAMES the variable, because
            # `mt5_enabled_server` is `.strip().lower() == "true"` — `1`, `on` and
            # `yes` all read OFF, so an edit to any of them would otherwise
            # disable the monitor with an EMPTY log.
            _log_configuration_fault_once(
                "mt5_session_monitor_disabled",
                "mt5 session monitor: skipping every tick — %s is not set to "
                "true, so detection is disabled. The terminal keeps whatever "
                "session it already has and NOTHING will notice if it lapses. "
                "The loop keeps running, so flipping the variable takes effect "
                "on the next tick without a redeploy.",
                _MT5_ENABLED_ENV_NAME,
            )
            # ⛔ WR-03 — COUNTED, not merely logged-once. The throttled line
            # above is invisible after the FIRST tick, so a kill switch that
            # was flipped and forgotten would otherwise be indistinguishable
            # in the logs from a monitor that has found the session healthy
            # every tick. This reading is honestly `not_measured` and is
            # ALWAYS counted. ⛔ WR-14 (round 3) — whether it also ESCALATES
            # depends on WHICH kind it records: `KIND_DISABLED` (an
            # `""`/`false` — a genuine operator DECISION) is exempted from
            # raising the log level by `_DECIDED_BLIND_KINDS`, while
            # `KIND_KILL_SWITCH_UNPARSEABLE` (`1`/`on`/`yes`/anything else
            # `mt5_enabled_server()` also reads as OFF) is a
            # MISCONFIGURATION and stays on the same blind-run escalation as
            # `busy_skip`/`budget_abandoned`/the `code=0` sentinel.
            await record_mt5_session_reading(
                (
                    KIND_DISABLED
                    if mt5_enabled_is_deliberate()
                    else KIND_KILL_SWITCH_UNPARSEABLE
                ),
                None,
                source=HEAL_SOURCE_SESSION_MONITOR,
                poll_interval_s=session_poll_interval_s(),
            )
            return
        # ⛔ WR-06 — READ ONCE, and used for BOTH the heal's `poll_interval_s`
        # AND this tick's own outer deadline. The heal's `to_thread` budget
        # bounds only its OWN blocking body — the bounded lease acquire and
        # the recorder's Supabase round trips (up to six, each carrying
        # postgrest-py's 120 s default) are UNBOUNDED at the tick level, so a
        # degraded Supabase could otherwise stretch a single tick past its own
        # configured cadence with nothing logging it. The loop is sequential, so
        # this bound adds no overlap risk of its own.
        #
        # ⚠️ CORRECTED (round 3 verifier) — this said "(tick THEN wait)" and the
        # loop WAITS THEN TICKS. WR-02 (`332d6620`) reordered it and WR-06
        # (`62bb0a24`) wrote this parenthetical afterwards, so it was false the
        # moment it was written and two review rounds read past it. The
        # load-bearing conclusion is unaffected — the loop is sequential either
        # way — which is exactly why it survived: a false clause riding on a true
        # conclusion. `[164.6.2-KILLSWITCH-COMMENT-DRIFT]`, the class this
        # module's own header warns about.
        interval = session_poll_interval_s()
        try:
            await asyncio.wait_for(
                heal_mt5_terminal_session(
                    source=HEAL_SOURCE_SESSION_MONITOR,
                    poll_interval_s=interval,
                ),
                timeout=interval,
            )
        except asyncio.TimeoutError:
            # ⛔ Distinguished from a fault, not folded into the generic "did
            # not complete" wording below: this is a BUDGET BITE, and an
            # operator who cannot tell it from a broken gateway cannot tell a
            # slow sink from a wedged terminal. ⛔ Do NOT widen this to
            # `except OSError`: `asyncio.TimeoutError is TimeoutError` and its
            # MRO runs through `OSError`, which would silently eat this same
            # budget expiry — and `heal_mt5_terminal_session`'s OWN internal
            # `wait_for` too, if this arm were ever copied there.
            logger.error(
                "mt5 session monitor: the tick did not complete inside its "
                "own %.1fs cadence — the terminal keeps whatever session it "
                "already has and the next tick will try again.",
                interval,
            )
            # ⛔ WR-07 (round 2) — COUNTED, exactly as `busy_skip`,
            # `budget_abandoned` and the configuration refusals are. Without
            # this, a degraded Supabase that cuts off every tick at this
            # deadline freezes `_CONSECUTIVE_NOT_MEASURED_READINGS` at
            # whatever it was, and `blind_run_escalation_threshold` can never
            # fire, on the exact fault class the escalation exists to
            # surface.
            #
            # ⚠️ B1 (round 3) — CORRECTED: this was NOT "the ONE
            # non-measuring exit WR-03 did not cover" — measured at HEAD
            # there are THREE more, and each is excluded for a DIFFERENT,
            # stated reason rather than by oversight:
            #   1. `heal_mt5_terminal_session`'s kill-switch arm (the BOOT
            #      heal's, not this tick's) does not record at all — but it
            #      is the single boot-only caller, so
            #      `blind_run_escalation_threshold(None)` is always `None`
            #      and a recording there could never escalate regardless.
            #   2. the outer `except Exception` in `heal_mt5_terminal_session`
            #      and 3. the outer `except Exception` in this module's own
            #      `run_mt5_session_monitor_tick` are both STRUCTURALLY
            #      BARRED from recording: the never-raises AST gate requires
            #      each handler body to be EXACTLY one nested `try`, and a
            #      `record_mt5_session_reading` call there is a second
            #      top-level statement — the same reason
            #      `_stamp_reading_and_measure_gap` and `_count_blind_reading`
            #      are separate functions in `mt5_session_episodes.py`. ⛔ Do
            #      NOT restructure either handler to count them; that fights
            #      the gate this module depends on for its OWN never-raises
            #      guarantee.
            await record_mt5_session_reading(
                KIND_TICK_DEADLINE,
                None,
                source=HEAL_SOURCE_SESSION_MONITOR,
                poll_interval_s=interval,
            )
        # ⭐ Phase 164.6.8 plan 06 (D-09 (a)) -- AFTER the jobs heal, whether it
        # completed or hit the deadline above. The validation terminal is a
        # DIFFERENT terminal (its own lease key), measured credential-free, and
        # its reading goes to the outage tracker under its own role. Its own
        # bound, so a hang here costs this tick at most `PROBE_TICK_BOUND_S` and
        # can never reach the loop's guard.
        try:
            await asyncio.wait_for(
                probe_validation_terminal(poll_interval_s=interval),
                timeout=PROBE_TICK_BOUND_S,
            )
        except asyncio.TimeoutError:
            # ⭐ Phase 245 ALERTPAGE (ALRT-04, WR05). This arm logs at ERROR (a
            # WARNING reaches no Sentry rule) and FEEDS the validation role's
            # tracker a `tick_deadline` reading. Without the feed, a terminal
            # whose probe overruns this bound on every tick never reaches the
            # blind-run threshold, because the probe's own readings are what feed
            # it and a cancelled probe feeds none: one WARNING per tick, forever,
            # and no page. The tracker never raises and its own awaits are bounded
            # (`page` returns at once; `record_open_page` within
            # `ops_alert_open._OPEN_PAGE_TIMEOUT_S`), so there is no second
            # `wait_for` here.
            #
            # ⚠️ Stated, not deduplicated (RESEARCH Pitfall 6): a probe cancelled
            # AFTER it already fed its own reading adds one more not-measured
            # reading. The harm is bounded: a run of count 1 that the next
            # healthy reading pops.
            logger.error(
                "mt5 session monitor: the validation terminal probe did not "
                "complete inside its %.1fs bound - the tick continues, and "
                "is counted as a tick_deadline reading",
                PROBE_TICK_BOUND_S,
            )
            reading = classify_reading(KIND_TICK_DEADLINE, None)
            await note_outage_reading(
                ROLE_VALIDATION,
                reading.state,
                reading.kind,
                reading.code,
                poll_interval_s=interval,
            )
        # ⭐ Phase 164.6.8 plan 06 (D-09 (b)) -- the reader of non-scrubbed
        # `mt5_terminal_scrub` rows, after the probe and under its own bound.
        try:
            await asyncio.wait_for(
                read_unscrubbed_validation_terminal(),
                timeout=READ_TICK_BOUND_S,
            )
        except asyncio.TimeoutError:
            # ⭐ Phase 246 ALERTREADERS (SCRUB-F6). Logs at ERROR (a WARNING reaches
            # no Sentry rule) and FEEDS the reader's failed-read counter: a reader
            # cancelled by `READ_TICK_BOUND_S` cannot update its own state, so a
            # reader that overruns on every tick would otherwise log one line per
            # tick, forever, and never page. The counter never raises and its awaits
            # are bounded (`ops_alert.page` returns at once, and the wait for its
            # outcome is `ops_alert._DELIVERY_WAIT_S`, review SFH-M3), so there is
            # no second `wait_for` here.
            logger.error(
                "mt5 session monitor: the scrub-row reader did not complete "
                "inside its %.1fs bound - the tick continues, and is counted "
                "as a failed read",
                READ_TICK_BOUND_S,
            )
            await note_scrub_reader_failure()
    except Exception as exc:  # noqa: BLE001 — see the docstring; this is the control
        # ⛔ IN-06 — the handler body is itself guarded, because `logger`'s
        # ARGUMENTS are evaluated before logging is entered and stdlib `logging`
        # does not swallow that evaluation. ⛔ `BaseException` on the FALLBACK
        # only, and it wraps NO `await`: `asyncio.CancelledError` is not an
        # `Exception` subclass on this venv (measured, Python 3.12.13), so
        # `except Exception` lets shutdown cancellation through while
        # `except BaseException` around an `await` would swallow it and hang
        # `lifespan`'s 10-second gather.
        try:
            logger.error(
                "mt5 session monitor: the tick did not complete — continuing; "
                "the terminal keeps whatever session it already has and the "
                "next tick will try again (exc_class=%s)",
                type(exc).__name__,
            )
        except BaseException:  # noqa: BLE001 — see the comment; this is the control
            logger.error(
                "mt5 session monitor: the tick did not complete, and the failure "
                "could not be described — continuing"
            )


async def mt5_session_monitor_loop() -> None:
    """The thin scheduler. Its ``while`` lives INSIDE its own single guard (D-2).

    ⛔ **THIS LOOP IS DELIBERATELY STRICTER THAN ITS THREE NEIGHBOURS.**
    ``dispatch_loop``, ``watchdog_loop`` and ``daily_enqueue_loop`` guard only
    their tick; their ``while`` header, their sleep block and their exit log all
    sit OUTSIDE any handler. For a dispatch loop that is arguably right — one that
    cannot sleep SHOULD take the worker down. For a best-effort MT5 instrument it
    is not: ``main.lifespan``'s ``_crash_handler`` calls ``SHUTDOWN.set()`` on ANY
    background-task exception, which stops dispatch, watchdog and enqueue behind a
    green ``/health``. An MT5 gateway nobody needed would take the analytics
    service down. The asymmetry is written here rather than left to be discovered.

    ⛔ **AND NO HANDLER IN THE ``while`` BODY MAY ``break`` OR ``raise``.** A
    handler that ends the loop is a keepalive that dies silently on tick 3 behind
    a green worker — this phase's own defect class arriving inside the fix. The
    ONLY ``break`` is the one ``SHUTDOWN`` earns.
    """
    try:
        # ⛔ IMPORTED HERE, INSIDE THE GUARD, not at module scope. `main.py`
        # imports `main_worker` lazily for the same reason ("unit tests that
        # import main.py without env vars don't pay the import cost"), and
        # `mt5_relogin`'s own record is that an UNGUARDED module-scope read
        # aborted uvicorn startup and took the whole service down under
        # `restartPolicyType ON_FAILURE x3`. An import fault here is contained by
        # the guard instead of reaching `_crash_handler`.
        from main_worker import SHUTDOWN

        # ⛔ WR-09 (round 2) — SAY THAT WE ARE WAITING. Before this line the
        # loop emitted NOTHING before its first tick, and `main.lifespan`
        # names no task either — so for one full poll interval after every
        # deploy, a healthy monitor and a monitor that does not exist were
        # BYTE-IDENTICAL in the logs. That is precisely the ambiguity this
        # module's own HIGH-1 fix removed for the boot heal ("zero log lines
        # was simultaneously consistent with FIVE hypotheses"): before that
        # fix the monitor could not be in that state, because it ticked at
        # once and a tick always logs; WR-02's reorder re-opened it. A
        # process that does not outlive one interval — two deploys inside
        # ten minutes, a crash loop, any other background task raising and
        # `_crash_handler` calling `SHUTDOWN.set()` — now leaves at least
        # this ONE line saying the monitor was scheduled at all.
        logger.info(
            "mt5 session monitor: started — the boot heal owns the boot "
            "window; the first detection tick runs in %.0fs.",
            session_poll_interval_s(),
        )
        while not SHUTDOWN.is_set():
            # ⛔ WR-02 — WAIT FIRST, TICK SECOND. `main.lifespan` starts
            # `mt5_boot_heal` and `mt5_session_monitor` back to back in the same
            # gather, so ticking immediately here would drive TWO tasks against
            # the ONE shared terminal at the same instant on every deploy — the
            # loser's `busy_skip` is a blind reading, and if the winner finishes
            # inside the lease-acquire window the loser probes the terminal a
            # SECOND time for no information. Waiting first lets the boot heal
            # own the boot window uncontested; the monitor owns everything after
            # it. ⚠️ WR-08 (round 2) — "UNCONTESTED" HOLDS BY CONSTRUCTION,
            # NOT ONLY FOR SOME CONFIGURATIONS: it depends on
            # `interval >= _relogin_lease_wait_s() + _relogin_budget_s()`, and
            # `_MT5_SESSION_POLL_INTERVAL_FLOOR_S`'s own derivation (see above)
            # is exactly that sum's CEILING, so every value the cadence window
            # admits satisfies it. Before that fix the floor was the budget
            # ceiling alone, and at the floor with the budget at ITS ceiling the
            # claim was false. ⚠️ THE HOUSE SLEEP IDIOM, never a bare `asyncio.sleep`:
            # `lifespan`'s shutdown gather waits 10 s and then CANCELS, so a bare
            # sleep on a ten-minute cadence would be force-cancelled on every
            # deploy and the cancellation logged as a failure to exit cleanly.
            #
            # ⚠️ HANDLER ORDER IS LOAD-BEARING. `asyncio.TimeoutError is
            # TimeoutError`, whose MRO runs through `OSError` and `Exception`, so
            # a timeout arriving from anywhere else and landing in a sleep-shaped
            # handler would be read as "the interval elapsed" and produce a HOT
            # loop with no delay at all. The narrow arm is first and means exactly
            # one thing; the broad arm below it logs and does NOT break, because a
            # sleep that failed must not end the loop either.
            try:
                await asyncio.wait_for(
                    SHUTDOWN.wait(), timeout=session_poll_interval_s()
                )
                break
            except asyncio.TimeoutError:
                pass
            except Exception as exc:  # noqa: BLE001 — the control; it CONTINUES
                try:
                    logger.error(
                        "mt5 session monitor: the interval wait failed — the LOOP "
                        "CONTINUES rather than ending (exc_class=%s)",
                        type(exc).__name__,
                    )
                except BaseException:  # noqa: BLE001 — the control
                    logger.error(
                        "mt5 session monitor: the interval wait failed and could "
                        "not be described — the loop continues"
                    )

            # EVERY statement of the body sits inside a per-tick guard. The tick
            # is already never-raising; this is the second half of the D-2
            # property — outer CONTAINMENT and inner per-tick SURVIVAL — and it
            # must hold even if the tick's own guard is one day narrowed.
            try:
                await run_mt5_session_monitor_tick()
            except Exception as exc:  # noqa: BLE001 — the control; it CONTINUES
                try:
                    logger.error(
                        "mt5 session monitor: a tick escaped its own guard — the "
                        "LOOP CONTINUES (exc_class=%s)",
                        type(exc).__name__,
                    )
                except BaseException:  # noqa: BLE001 — the control
                    logger.error(
                        "mt5 session monitor: a tick escaped its own guard and "
                        "could not be described — the loop continues"
                    )

        logger.info("mt5_session_monitor_loop exiting (shutdown)")
    except Exception as exc:  # noqa: BLE001 — see the docstring; this is the control
        try:
            logger.error(
                "mt5 session monitor: THE LOOP ITSELF STOPPED — nothing will "
                "notice a lapsed broker session until this process restarts. It "
                "is contained rather than raised ON PURPOSE: a raise here reaches "
                "`main.lifespan`'s `_crash_handler`, which calls SHUTDOWN.set() "
                "and stops dispatch, watchdog and enqueue behind a green /health "
                "(exc_class=%s scrubbed=%s)",
                type(exc).__name__,
                # ⛔ Info (round 2) — REAL CONTENT, not just the class. No
                # credential is ever in scope in this handler (the loop's own
                # body never touches one — the tick does, inside ITS OWN
                # guard), so `scrub_freeform_string` is sufficient here; it is
                # NOT the by-value `_describe_exception_for_log` redaction
                # `mt5_relogin`'s outer handler needs, because that path
                # carries a live broker password and this one never does.
                scrub_freeform_string(str(exc)),
            )
        except BaseException:  # noqa: BLE001 — see the comment; this is the control
            logger.error(
                "mt5 session monitor: the loop itself stopped and the failure "
                "could not be described — nothing will notice a lapsed broker "
                "session until this process restarts"
            )
