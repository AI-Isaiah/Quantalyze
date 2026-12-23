"""Standalone worker entry point for the durable compute_jobs queue.

Runs 3 interleaved asyncio loops on Railway (CMD override: python -m main_worker):

  1. **Dispatch loop** (every 30s) — claims pending jobs via
     claim_compute_jobs_with_priority(batch=5, worker_id) and dispatches
     to per-kind handlers in services.job_worker. Results
     (DONE/FAILED/DEFERRED) are routed back to the corresponding mark_*
     RPC. The priority-aware RPC (migration 086) prefers normal/high
     priority jobs and throttles low-priority backfill when live work is
     queued — see Phase 12 / METRICS-14.

  2. **Watchdog loop** (every 60s) — calls reset_stalled_compute_jobs with
     per-kind thresholds so long-running sync_trades (30 min ceiling)
     coexists with faster kinds without the watchdog prematurely
     reclaiming slow-but-healthy jobs.

  3. **Daily enqueue loop** (every 24h) — calls
     enqueue_poll_positions_for_all_strategies RPC once per day to seed
     position-polling jobs. Runs on startup and then every 86400s.

Each loop's body is factored into a testable `*_tick()` function. The
infinite loops wrap each tick in try-except so a single exception does
not crash the entire worker process.

CRITICAL: do NOT run a 0-minute reset on startup. A 0-minute threshold
would requeue jobs legitimately running on other replicas. The threshold-
based watchdog loop handles stuck rows after their per-kind timeout.

WORKER_ID identifies this replica: worker-{hostname}-{pid}.
"""
from __future__ import annotations

import asyncio
import logging
import os
import signal
import socket
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Final, TypedDict, cast

from dotenv import load_dotenv

# JOB-04 (Phase 143) — imported as a MODULE (not `from sentry_sdk import
# capture_message`) so the reconcile-sweep capture in dispatch_tick() resolves
# through `main_worker.sentry_sdk` and can be spied on in tests. This mirrors
# the discipline already recorded at main.py:16-20; a from-import makes the
# emission untestable with the repo's existing
# `monkeypatch.setattr(module, "sentry_sdk", spy)` idiom. Importing the module
# has no side effects — `init_sentry()` in main() is what configures it.
import sentry_sdk

# Load env for local dev — TEST first (.env.qa-local), then .env, so the TEST
# project wins locally (load_dotenv never overrides already-set keys). In prod
# (Railway) env vars are injected directly and neither file exists, so both
# calls are no-ops. See assert_worker_not_aimed_at_prod_off_platform() below
# for the hard guard behind this soft default.
load_dotenv(Path(__file__).parent / ".env.qa-local")
load_dotenv()

# ---------------------------------------------------------------------------
# OPS-05 (Phase 163) — redaction is installed HERE, first, and unconditionally.
# ---------------------------------------------------------------------------
# ⚠️ SCOPE — read this BEFORE the leak description below. PRODUCTION DOES NOT
# RUN THIS ENTRYPOINT. There is no separate worker service and has not been
# since April 2026; the dispatch/watchdog/enqueue loops were merged into the
# FastAPI process, which has called configure_logging() since Phase 16. See the
# JOB-04 note in main() (~line 1224 below) for the 2026-08-17 verification, and
# main.py:297, which logs "Worker starting as %s (merged into API)" — Plan 02
# measured that line on PROD. So this change closes the STANDALONE and re-split
# paths. It is PREVENTIVE there, not corrective, and the "unconditional leak"
# below is a property of the standalone worker path, NOT of production logs.
#
# ⛔ Do not scope a credential-disclosure incident off the paragraph below. It
# does not say production logs were unredacted before 2026-08-26, because they
# were not; a key rotation for every connected venue key and a log-drain purge
# would be scoped on a misreading. This block and the JOB-04 note must keep
# saying the same thing (WR-08, Phase 163 review — they did not).
#
# Until 2026-08-26 this module contained ZERO references to configure_logging or
# structlog, so a process started via `python -m main_worker` — the standalone
# form of the one that runs ccxt long-fetch and MT5 sync — emitted every line
# through structlog's DEFAULT chain and never installed the stdlib
# `setLogRecordFactory` bridge. That is not a theoretical frozen-proxy risk; on
# that path it is an unconditional leak of every line the worker writes:
#
#   * no `_redact_processor`, so `log.info(..., api_key=...)` renders the value
#     verbatim (MEASURED 2026-08-26 — see tests/test_structlog_frozen_proxy.py
#     ::TestModeBLeakMechanism::test_a_line_emitted_before_configure_leaks);
#   * no LogRecord factory, so the exact leak that factory exists to stop —
#     `logger.warning("ccxt: %s", str(exc))` carrying the HMAC signature
#     embedded in a ccxt exception (services/logging_config.py) — was unguarded;
#   * `mt5linux` f-string-interpolates the MT5 password into remotely-eval'd
#     source, so MT5 exception TEXT is itself a credential surface
#     (services/mt5_client.py, T-134-01 / T-153.3-23).
#
# Placed at MODULE scope, ABOVE every first-party import below, rather than
# inside main(): a first-party module that logs at import time would otherwise
# emit before any main()-time call could run, and `python -m main_worker`
# executes this module top-down before main() exists. The ordering is a gate —
# tests/test_structlog_frozen_proxy.py::TestEntrypointOrdering fails if this
# call ever sinks below the imports again. Idempotent (services/logging_config.py
# install-state gate), so a later call from a test or a re-entry is harmless.
from services.logging_config import configure_logging
from services.logging_config import configure_stdlib_logging

configure_logging()

import main_worker_healthz  # top-level module (not in services/); stdlib-only, no cycle
from sentry_init import init_sentry
from services.cron_checkins import check_in_ops_staleness
from services.db import db_execute, db_read_with_retry, get_supabase
from services.encryption import validate_kek_on_startup
from services.job_failure_alert import page_final_job_failure
from services.readmit_ceiling_alert import page_readmit_exhaustions
from services.job_worker import (
    DispatchOutcome,
    DispatchResult,
    ErrorKind,
    JobStatus,
    Priority,
    dispatch,
)

logger = logging.getLogger("quantalyze.analytics.worker")


# ---------------------------------------------------------------------------
# Local worker must never drive PROD (incident 2026-08-20)
# ---------------------------------------------------------------------------
# The PROD Supabase project ref (khslejtfbuezsmvmtsdn.supabase.co). Already
# public knowledge — it appears in .github/workflows/ — named here so the guard
# below can refuse to run worker loops against it off-platform.
_PROD_SUPABASE_REF: Final = "khslejtfbuezsmvmtsdn"


def assert_worker_not_aimed_at_prod_off_platform() -> None:
    """Fail loud instead of silently becoming a prod worker on a laptop.

    2026-08-20: a locally-started ``uvicorn main:app`` claimed real PROD
    compute jobs within seconds, because analytics-service/.env pointed at the
    prod Supabase project and main.py's lifespan starts the worker loops. A
    claimed job whose worker then dies becomes an orphaned ``running`` row —
    the exact failure class the Phase 143/144 sweeps exist to clean up.

    Railway is the only sanctioned prod runtime; it injects
    RAILWAY_ENVIRONMENT_NAME, and no local shell does. For a deliberate,
    sanctioned emergency run against prod, set
    ALLOW_PROD_WORKER_OFF_PLATFORM=1 — the refusal message says so, so the
    escape hatch is discoverable exactly when it is needed.
    """
    if _PROD_SUPABASE_REF not in os.getenv("SUPABASE_URL", ""):
        return
    if os.getenv("RAILWAY_ENVIRONMENT_NAME"):
        return
    if os.getenv("ALLOW_PROD_WORKER_OFF_PLATFORM") == "1":
        logger.warning(
            "Worker aimed at PROD off-platform — explicitly allowed via "
            "ALLOW_PROD_WORKER_OFF_PLATFORM=1"
        )
        return
    raise RuntimeError(
        "Refusing to start worker loops: SUPABASE_URL points at the PROD "
        f"Supabase project ({_PROD_SUPABASE_REF}) but this process is not "
        "running on Railway. A local worker claims real prod compute_jobs and "
        "strands them as orphaned 'running' rows on exit. Point SUPABASE_URL "
        "at the TEST project — analytics-service/.env.qa-local is auto-loaded "
        "first when present, so create it (or fix its SUPABASE_URL) — or set "
        "ALLOW_PROD_WORKER_OFF_PLATFORM=1 for a deliberate emergency run."
    )


# ---------------------------------------------------------------------------
# Claimed compute_jobs row shape (audit-2026-05-07 H-0529)
# ---------------------------------------------------------------------------
# The claim RPCs (`claim_compute_jobs_with_priority` / legacy
# `claim_compute_jobs`) both `RETURNS SETOF compute_jobs`, so each claimed row
# is a full compute_jobs table row (migration
# 20260411144407_compute_jobs_queue.sql + the claim_token column added by
# 20260515114555_compute_jobs_claim_token_fencing.sql). `claim_result.data`
# from PostgREST is otherwise typed `Any`, so the worker indexed rows as
# `j["id"]` / `job["id"]` / `job.get("claim_token")` with no static guard: a
# column rename in a future migration (e.g. `id` → `job_id` on the RETURNS
# shape) would surface as a runtime KeyError on the hot dispatch path rather
# than a type-check failure. `ClaimedJob` pins the row contract the worker
# relies on so the claim path is typed symmetrically with the
# `dispatch(job)` consumer in services.job_worker.
#
# `id` is the only field the worker dereferences unconditionally (`j["id"]`,
# `job["id"]` in the mark closures); everything else is read defensively via
# `.get()` or consumed inside `dispatch()`, so they are declared on a
# `total=False` block. `kind` is `str` (the DB column is
# `TEXT REFERENCES compute_job_kinds(name)` — there is no Python Literal mirror;
# `dispatch()` already branches on `job.get("kind")` and falls through to a
# FAILED outcome for an unknown kind).
class _ClaimedJobOptional(TypedDict, total=False):
    strategy_id: str | None
    portfolio_id: str | None
    kind: str
    status: JobStatus
    priority: Priority
    claim_token: str | None
    metadata: dict[str, Any] | None
    exchange: str | None
    # `attempts INTEGER NOT NULL DEFAULT 0` (20260411144407:121); the claim RPC
    # does `attempts = attempts + 1` before returning the row
    # (20260719073701:185), so a freshly-claimed row carries 1.
    #
    # ⚠️ NOT a heal counter, and nothing in this module may treat it as one.
    # The reconcile-sweep alert de-dupe read it (`attempts <= 1`) and LOST the
    # alert: `reset_stalled_compute_jobs` — the watchdog this worker calls —
    # resets a stalled row to 'pending' WITHOUT decrementing attempts
    # (20260516104201:657-670, :681-694), so a heal whose first claim crashed
    # returns at attempts=2 and was silently never reported. The de-dupe is now
    # keyed on the heal identity instead (see _reconcile_heal_key). Declared
    # here because it is part of the claimed-row contract, not because the
    # alert path consumes it.
    attempts: int


class ClaimedJob(_ClaimedJobOptional):
    # `id` is required: the worker indexes `job["id"]` unconditionally when
    # building the mark_done / mark_failed RPC closures. A claim row without it
    # is a contract violation, not a tolerable partial row.
    id: str

# ---------------------------------------------------------------------------
# Worker identity
# ---------------------------------------------------------------------------
WORKER_ID = f"worker-{socket.gethostname()}-{os.getpid()}"

# ---------------------------------------------------------------------------
# FLIPRETRY-02: role-aware claim scope (Phase 123)
# ---------------------------------------------------------------------------
# The v1.11 derived-allocator-curve backfill wedged the SEQUENTIAL prod worker:
# one slow/uncancellable live-exchange crawl blocked the shared loop, healthz
# went stale ~12min, and the 90s auto-restart never fired. Per-crawl wait_for
# alone cannot keep the shared loop's healthz fresh — the only structural
# guarantee is ISOLATION. A DEDICATED backfill worker claims ONLY the backfill
# kinds; the interactive prod worker EXCLUDES them.
#
# BACKFILL_KINDS: the derive chain that must leave the prod loop together. The
# cron fans out derive_broker_dailies, which follow-on-enqueues
# derive_allocator_equity (123-CONTEXT SCOPE CORRECTION) — isolating both
# isolates the whole chain. NOTE: role "interactive" also moves NEW-key
# broker-dailies ingestion (deribit/sfox key connects) onto the dedicated
# worker — INTENDED (those are exactly the long-crawl jobs), and the plan-03
# runbook makes the dedicated worker prod-critical from cutover. The sFOX-F5
# active-account crawl rides this worker for free (same derive_broker_dailies
# kind) — nothing sFOX-specific is built here.
BACKFILL_KINDS: Final[tuple[str, ...]] = (
    "derive_broker_dailies",
    "derive_allocator_equity",
)
_VALID_CLAIM_ROLES: Final[tuple[str, ...]] = ("all", "interactive", "backfill")

# FLIPRETRY-04: how often to refresh healthz WHILE a single dispatch is in
# flight. A backfill derive_broker_dailies crawl can legitimately run past
# STALE_THRESHOLD (90s) while still under its per-crawl wait_for bound; the
# per-job refresh (top of the loop) only covers a BATCH of short jobs, not one
# long job. 30s keeps the age comfortably under 90s (at most one missed tick ⇒
# age < 60s). VALIDATED loudly like WORKER_CLAIM_ROLE (not just documented): a
# value ≥ STALE_THRESHOLD lets healthz 503 in the gap before the first heartbeat
# — reintroducing the exact false-stale restart this fixes — and 0 turns the
# heartbeat into an asyncio.sleep(0) busy-loop stealing CPU from the crawl.
_HEARTBEAT_INTERVAL_S: Final[float] = float(os.getenv("WORKER_HEARTBEAT_INTERVAL_S", "30"))
if not 0.0 < _HEARTBEAT_INTERVAL_S < main_worker_healthz.STALE_THRESHOLD:
    raise ValueError(
        f"WORKER_HEARTBEAT_INTERVAL_S must be in (0, {main_worker_healthz.STALE_THRESHOLD}); "
        f"got {_HEARTBEAT_INTERVAL_S} — a value ≥ STALE_THRESHOLD reintroduces the "
        f"false-stale restart FLIPRETRY-04 fixes; 0 busy-loops."
    )


def _validate_claim_role(role: str) -> str:
    """Validate WORKER_CLAIM_ROLE; raise a LOUD ValueError on any other value
    (no silent default — a misconfigured role changes claim scope)."""
    if role not in _VALID_CLAIM_ROLES:
        raise ValueError(
            f"WORKER_CLAIM_ROLE={role!r} is invalid; must be one of "
            f"{_VALID_CLAIM_ROLES}"
        )
    return role


# Read ONCE at import/startup. Default "all" is the byte-identical merge-safe
# choice: merging this plan changes NO prod behavior until the founder cuts
# over BOTH workers in the plan-03 runbook — the same structural-gate
# discipline as SFOX_ENABLED (Phase 122).
WORKER_CLAIM_ROLE: str = _validate_claim_role(os.getenv("WORKER_CLAIM_ROLE", "all"))


def _claim_kind_args(role: str) -> dict[str, list[str]]:
    """Role → the p_kind_* keys to ADD to the claim RPC payload.

    role "all" returns {} so the payload stays BYTE-IDENTICAL to prod today
    (the RPC's NULL defaults preserve behavior). "interactive" excludes the
    backfill kinds; "backfill" includes only them."""
    if role == "interactive":
        return {"p_kind_exclude": list(BACKFILL_KINDS)}
    if role == "backfill":
        return {"p_kind_include": list(BACKFILL_KINDS)}
    return {}

# ---------------------------------------------------------------------------
# Shutdown event — set by SIGTERM/SIGINT handler; all loops check this.
# Module-level is safe here: Railway runs one worker process per container,
# and asyncio.Event is bound to the running loop on first await. If this
# ever moves to multi-process, SHUTDOWN must be created inside main().
# ---------------------------------------------------------------------------
SHUTDOWN = asyncio.Event()

# ---------------------------------------------------------------------------
# Watchdog per-kind override map
# ---------------------------------------------------------------------------
# Matches the timeouts in services.job_worker.TIMEOUT_PER_KIND but with
# headroom. The watchdog threshold must be GREATER than the handler timeout
# so the handler has a chance to timeout-classify itself before the
# watchdog yanks the row. Example: compute_portfolio handler timeout is
# 10 min, watchdog threshold is 15 min.
# Each value MUST be greater than services.job_worker.TIMEOUT_PER_KIND[kind].
# A watchdog threshold below the handler timeout requeues the job before the
# handler can fail-classify itself, leaving callers (the wizard polls
# strategy_analytics.computation_status for terminal state) to spin forever
# while the row bounces between pending and running. The
# `test_watchdog_threshold_exceeds_handler_timeout` test in
# tests/test_main_worker.py pins this invariant.
# IMPORTANT: every kind in services.job_worker.TIMEOUT_PER_KIND whose
# handler timeout EXCEEDS the global watchdog default (10 minutes —
# `watchdog_tick.p_stale_threshold` below) MUST have an entry here, or
# the watchdog will reclaim still-running jobs and re-create the
# wizard-hang condition this map was added to fix.
# `tests/test_main_worker.py::TestWatchdogInvariant::test_every_kind_has_watchdog_headroom`
# iterates TIMEOUT_PER_KIND (the source of truth) — adding a new long
# handler without an override fails CI.
WATCHDOG_PER_KIND_OVERRIDES: dict[str, str] = {
    # audit-2026-05-07 P97 / G12.A.2 (mig 117): bumped sync_trades 20→30
    # min so OKX backfills (legitimately 12+ min) don't routinely trip
    # the watchdog and trigger the Race A 2-worker overlap that the
    # claim-token fence detects but doesn't prevent. INVEST-P97
    # §Recommendation pairs the fence with this override:
    # `.planning/audit-2026-05-07/INVEST-P97.md`.
    "sync_trades": "30 minutes",       # handler timeout = 15 minutes (mig 117)
    # Phase 19.1 — handler timeout = 10 minutes; watchdog must be
    # strictly greater (the test_every_kind_has_watchdog_headroom
    # invariant enforces). Mirrors compute_portfolio.
    "compute_analytics_from_csv": "15 minutes",
    "poll_positions": "5 minutes",     # handler timeout = 3 minutes
    "compute_portfolio": "15 minutes", # handler timeout = 10 minutes
    # Phase 19 / BACKBONE-09 / MC-6 — process_key_long handler timeout is
    # 30 minutes (90-day OKX archive backfill). Watchdog threshold is set
    # to 40 minutes (≥ handler timeout + 30% slack = 39 minutes minimum).
    # Without this override, the global 10-minute default reclaims slow
    # legitimate backfills mid-run and produces duplicate state-machine
    # transitions through transition_strategy_verification.
    "process_key_long": "40 minutes",  # handler timeout = 30 minutes
    # Broker key full-history → dailies → CSV route. Handler timeout = 15
    # minutes (full-history realized PnL + funding fetch); watchdog must be
    # strictly greater. Mirrors the sync_trades 15→30 pairing.
    "derive_broker_dailies": "30 minutes",  # handler timeout = 15 minutes
    # Phase 166.5.1 / SENTRYTRIAGE (D-03) — QUANTALYZE-2A / QUANTALYZE-A. Handler timeout
    # = 5 minutes (TIMEOUT_PER_KIND), yet PROD claim-to-done is longer: over the 14 days to
    # 2026-10-21, 110 jobs, p95 = 8:14.8 and max = 10:03.9, which put the 10-minute default
    # inside the runtime envelope. The watchdog then flipped a still-working run back to
    # 'pending' and the runner's own done/failed mark was then refused (P0002).
    # Why claim-to-done exceeds the handler timeout: the claim RPC stamps claimed_at on the
    # whole batch (p_batch_size 5 in _claim_priority) and dispatch_tick runs the claimed jobs
    # one after another, so a job's staleness clock includes its batch-mates' runtime. On the
    # backfill worker those are BACKFILL_KINDS (derive_broker_dailies, 15-minute handler,
    # and this kind). The 10:03.9 / 606 s figures are measurements of WHOLE batches and are
    # capped by the old 10-minute reset: a batch past 600 s was reset and is seen only as
    # its re-run, so they are a floor, not the tail. 20 minutes is twice that 600 s ceiling
    # and exactly 4x the handler timeout (the cap in
    # test_watchdog_threshold_has_sane_upper_bound); a larger window would leave a
    # genuinely stuck derive job unreclaimed for longer. RESIDUAL (founder D-05, SC-3
    # partly met): a run that waits behind slow batch-mates (a 15-minute
    # derive_broker_dailies each) can still exceed 20 minutes and be reset. The structural
    # close is a lease/heartbeat renewing claimed_at (founder deferred it; TODOS
    # [166.5.1-DERIVE-BATCH-RESET-RESIDUAL]). The mark refusals stay loud, so a
    # recurrence surfaces as 2A / A.
    # 2026-11-23, Phase 227 HEAL-02 CLOSED that residual: dispatch_tick renews the
    # claims of the jobs waiting behind a running one (renew_compute_job_claims,
    # at each dispatch and from the heartbeat every _CLAIM_RENEW_INTERVAL_S), so a
    # waiting run's claim age no longer grows with its batch-mates' runtime. The
    # 20 minutes below now bounds a run's OWN time, not its wait.
    "derive_allocator_equity": "20 minutes",  # handler timeout = 5 minutes
    # Phase 86 (COMP-02) — the composite fans out over N member keys and, when
    # MTM is admissible, crawls each Deribit member TWICE (cash + mark_to_market),
    # so its handler timeout is 20 minutes. Watchdog must be strictly greater;
    # 30 minutes mirrors the derive/sync_trades 15→30 headroom pairing.
    "stitch_composite": "30 minutes",  # handler timeout = 20 minutes
    # Phase 167.1.2.2.2.1 / OKXHISTORY (D-04) — handler timeout = 15 minutes (one claim:
    # preflight, status read, download and parse, or live crawl and reconcile). The wait
    # for OKX's file is defer_compute_job, which leaves the row 'pending' and so is not
    # the watchdog's (it resets only 'running'). Watchdog strictly greater, mirroring the
    # derive/sync_trades 15→30 pairing. The kind is deliberately NOT in BACKFILL_KINDS.
    "okx_archive_rebuild": "30 minutes",  # handler timeout = 15 minutes
}

# ---------------------------------------------------------------------------
# Claim renewal cadence (Phase 227 JOBLEDGER, HEAL-02, DEC-08-C)
# ---------------------------------------------------------------------------
# The smallest threshold the watchdog applies to any row: the 10-minute default
# `watchdog_tick` passes, or the smallest per-kind override. The heartbeat must
# renew waiting rows well inside it, or a waiting row resets between renewals.
_WATCHDOG_DEFAULT_THRESHOLD: Final = "10 minutes"
_INTERVAL_UNIT_SECONDS: Final[dict[str, int]] = {
    "second": 1,
    "seconds": 1,
    "minute": 60,
    "minutes": 60,
    "hour": 3600,
    "hours": 3600,
}


def _interval_seconds(text: str) -> float:
    """Seconds in a single-term Postgres INTERVAL literal ('15 minutes'), the
    only shape the override map and the default threshold use. LOUD on any other
    shape: a threshold this module cannot measure cannot bound the renewal."""
    parts = text.strip().split()
    if len(parts) != 2 or parts[1] not in _INTERVAL_UNIT_SECONDS:
        raise ValueError(
            f"unsupported watchdog threshold {text!r}: expected "
            f"'<int> <{'/'.join(sorted(_INTERVAL_UNIT_SECONDS))}>'"
        )
    return int(parts[0]) * _INTERVAL_UNIT_SECONDS[parts[1]]


_SMALLEST_WATCHDOG_THRESHOLD_S: Final[float] = min(
    _interval_seconds(v)
    for v in (_WATCHDOG_DEFAULT_THRESHOLD, *WATCHDOG_PER_KIND_OVERRIDES.values())
)


def _validate_claim_renew_interval(interval: float, smallest_threshold_s: float) -> float:
    """The renew interval must be above 0 (0 busy-loops the heartbeat) and below
    the smallest watchdog threshold (at or above it a waiting row can reset
    between two renewals). Raised at import, like _HEARTBEAT_INTERVAL_S."""
    if not 0.0 < interval < smallest_threshold_s:
        raise ValueError(
            f"_CLAIM_RENEW_INTERVAL_S must be in (0, {smallest_threshold_s}); got "
            f"{interval} - a value at or above the smallest watchdog threshold "
            f"lets waiting rows reset between renewals; 0 busy-loops."
        )
    return interval


# How often the heartbeat renews the claims of the jobs still waiting behind the
# running one. 120 s is several heartbeats apart and a small fraction of the
# smallest watchdog threshold (5 minutes, poll_positions).
_CLAIM_RENEW_INTERVAL_S: Final[float] = _validate_claim_renew_interval(
    120.0, _SMALLEST_WATCHDOG_THRESHOLD_S
)
# Bound on ONE heartbeat renew call. The heartbeat also stamps healthz, so a
# renew that hangs (a slow database; the client read timeout is 120 s) must not
# hold the stamp past healthz's 90 s STALE_THRESHOLD and restart the worker
# mid-crawl, the failure FLIPRETRY-04 exists to prevent. Well under
# STALE_THRESHOLD minus the heartbeat interval.
_CLAIM_RENEW_TIMEOUT_S: Final[float] = 20.0
# Phase 269 (review M3, MEDIUM-1): bound on ONE post-dispatch hook (`after_done`,
# `after_final_failure`). Healthz is NOT what this bound protects: the heartbeat stays
# alive through the whole job iteration, hooks included (its `finally` is at the end of
# the `try` in `dispatch_tick`), so a slow hook cannot stale healthz. What the bound caps
# is how long one stuck hook holds the batch. It must sit ABOVE the hook's own retry
# budget, or `db_read_with_retry` never gets to retry the errors it names: a ReadTimeout
# attempt lasts the 120 s client timeout (`services/db.py`) and a gateway 504 about 60 s.
# `_post_done_asset_class_check` makes up to four such calls (three reads and the
# enqueue), so surviving ONE ReadTimeout blip on each costs about 4 x (120 s + ~1.5 s
# backoff) = ~490 s. 600 s covers that with slack; a hook still failing past it is a
# database outage, reported through the hooks' own ERROR + Sentry arm.
# ⚠️ A cutoff cancels the awaiting coroutine only. The `run_in_executor` thread keeps
# running (`services/db.py`), so the call may still commit after the report: the
# reports say the outcome is UNKNOWN, never that nothing happened.
_POST_DISPATCH_HOOK_TIMEOUT_S: Final[float] = 600.0


# ---------------------------------------------------------------------------
# Late-mark detection (audit-2026-05-07 P97 / G12.A.2 — claim-token fence)
# ---------------------------------------------------------------------------
# mark_compute_job_done / mark_compute_job_failed raise SQLSTATE 55006
# (object_in_use) when the caller's p_claim_token doesn't match the row's
# current claim_token. This means the watchdog reclaimed the row and a
# second worker has taken over — the late mark is expected behavior, not a
# failure. Detect by:
#   (a) sniffing the PostgREST APIError `.code` attribute for the
#       SQLSTATE '55006', OR
#   (b) for transports that don't surface .code cleanly, checking for our
#       specific RAISE message literal 'preempted by watchdog reclaim'
#       (set in migration 117 STEP 4 + STEP 5, kept byte-identical since).
#
# Phase 164.9.3.2: migration 117 raised these as serialization_failure
# (40001). PostgREST 14 re-runs a transaction that raised 40001 without
# bound, so a stale-token mark never returned to the worker at all; the
# fence now raises 55006 instead. The literal branch (b) covers ONE deploy
# order: migration first, old worker. The body answers a 55006 once, and an
# old classifier (which checks code '40001') matches it by the literal. The
# reverse order (new worker, old body) is NOT covered: the body still raises
# 40001, PostgREST 14 re-runs it without bound, and no response ever reaches
# this classifier. That is the pre-fix hang, unchanged, until the migration
# applies.
#
# PR #149 review I4 (maintainability conf 8 + security conf 6): the
# previous version also matched the bare strings '40001' and
# 'serialization_failure' anywhere in the message. That collides with
# any OTHER source of a serialization conflict (manual SERIALIZABLE
# isolation, advisory-lock contention surfacing as 40001, third-party
# library messages embedding '40001' for unrelated reasons). Tightened to
# a code match OR our specific message literal; since 164.9.3.2 the code
# is 55006, so a bare 40001 without the literal is never swallowed.
_PREEMPTED_MESSAGE_LITERAL = "preempted by watchdog reclaim"


def _is_serialization_failure(exc: BaseException) -> bool:
    code = getattr(exc, "code", None)
    if code == "55006":
        return True
    msg = str(exc) if exc is not None else ""
    return _PREEMPTED_MESSAGE_LITERAL in msg


# Phase 164.9.3.1 (review round 3, WR-01): `mark_compute_job_failed` retries its
# fan-in closure lock pass at most 10 times and then raises SQLSTATE 55P03
# (lock_not_available). The whole RPC rolled back, so the job is still `running`
# and the watchdog owns it. That error must NOT reach dispatch_tick's catch-all:
# the catch-all re-marks the job through `_mark_failed_fallback` with
# error_kind='unknown', which turns a permanent failure into failed_retry (its
# waiting children stay stranded) or makes every descendant inherit 'unknown'.
# Matched on the structured SQLSTATE only, the way 55006 is, never on text.
_SQLSTATE_LOCK_NOT_AVAILABLE = "55P03"


def _is_lock_bound_failure(exc: BaseException) -> bool:
    return getattr(exc, "code", None) == _SQLSTATE_LOCK_NOT_AVAILABLE


# Phase 227 (review WR-01): `mark_compute_job_failed` raises 55006 only when the
# row is still `running` under ANOTHER worker's token. Every other late mark
# (the watchdog reset the row and nobody re-claimed it yet, a re-run already
# ended it, the orphan terminalizer reaped it) raises `not running (status=...)`
# with SQLSTATE P0002 (no_data_found). It is a late mark all the same: the row
# was taken from this worker, so it is not a failure to retry, but the attempt's
# real error must still reach the ledger. Structured SQLSTATE only, like 55006.
_SQLSTATE_NO_DATA_FOUND = "P0002"


def _is_not_running_refusal(exc: BaseException) -> bool:
    return getattr(exc, "code", None) == _SQLSTATE_NO_DATA_FOUND


# ---------------------------------------------------------------------------
# Missing-RPC fallback (audit-2026-05-07 C-0190)
# ---------------------------------------------------------------------------
# PostgreSQL SQLSTATE 42883 = `undefined_function`. PostgREST surfaces it on
# `APIError.code` when the named RPC does not exist (e.g. the
# `claim_compute_jobs_with_priority` migration 086 has not been applied to
# this Supabase project yet). Without an explicit fallback, the worker boots,
# the dispatch loop fires every 30s, and every tick logs an opaque error
# while zero jobs are claimed — a silent total-stall failure mode.
#
# We catch 42883 specifically and fall back to the legacy
# `claim_compute_jobs(p_batch_size, p_worker_id)` RPC (the pre-086 signature).
# Once a fallback succeeds we latch the choice in `_FALLBACK_CLAIM_RPC` so
# subsequent ticks skip the missing-RPC probe — but only for a bounded
# window (see the TTL re-probe below), not for the process lifetime.
_SQLSTATE_UNDEFINED_FUNCTION = "42883"
_FALLBACK_CLAIM_RPC: bool = False

# redteam-2026-05 W1 (MED8): the latch must NOT be permanent. A 42883
# ("does not exist") is raised TRANSIENTLY by PostgreSQL while a migration is
# mid-`CREATE OR REPLACE` (functions drop-recreate, and migrations auto-apply
# on merge in this project). A single transient hit previously demoted the
# worker to the legacy 2-arg claim for the entire process lifetime — silently
# disabling priority-aware claiming + the backfill throttle until the next
# restart, with only a one-time WARNING. Two changes fix this:
#   1. The LATCH decision now requires the STRUCTURED SQLSTATE `code == 42883`
#      (`_is_undefined_function_structured`). The loose message-substring path
#      in `_is_undefined_function` is kept ONLY for the one-shot per-tick
#      fallback (a best-effort attempt to still claim something this tick), but
#      a message-only match no longer latches the worker into legacy mode.
#   2. The latch self-heals: it carries a timestamp and is re-probed every
#      `_FALLBACK_REPROBE_INTERVAL_S`. After the window elapses, the next tick
#      re-attempts the priority RPC; if the function genuinely doesn't exist
#      (migration not applied) it simply 42883s again and re-latches, so the
#      log noise stays bounded. While latched we re-emit the WARNING so the
#      degradation stays VISIBLE in logs rather than going silent after the
#      first line.
_FALLBACK_REPROBE_INTERVAL_S: float = 300.0  # re-probe the priority RPC every 5 min
_FALLBACK_LATCHED_AT: float = 0.0

# --------------------------------------------------------------------------
# JOB-04 / SC#1 — reconcile-sweep alert de-dupe, keyed on the HEAL
# --------------------------------------------------------------------------
# The alert must fire ONCE PER HEAL, not once per CLAIM. The marker is not
# consumed: it lives in compute_jobs.metadata for the row's whole lifetime and
# claim_compute_jobs_with_priority MERGES metadata
# (`metadata = COALESCE(metadata,'{}') || jsonb_build_object(...)`,
# 20260719073701:190-198), so it survives every re-claim. Unconditional
# emission would report ONE healed strategy as N events and turn a flapping job
# into an alert storm on a warning-level channel.
#
# ⚠️ THIS MUST NOT BE KEYED ON `attempts`. It was, as `attempts <= 1`, and that
# LOST the alert outright in the case an operator most needs paged on.
# MEASURED 2026-08-17: the watchdog this worker actually calls is
# reset_stalled_compute_jobs (watchdog_tick below), whose two UPDATEs set
# status='pending' and DO NOT touch attempts (20260516104201:657-670, :681-694)
# — unlike its sibling reclaim_stuck_compute_jobs, which decrements
# (`attempts = GREATEST(attempts - 1, 0)`, :596). failed_retry re-claim keeps
# the incremented count too. So: sweep heals -> the first claim dies before it
# reaches the emission below (OOM, SIGKILL, host loss) -> the watchdog resets
# the row -> re-claim carries attempts=2 -> `2 <= 1` is False -> the heal is
# NEVER reported. A dropped enqueue healed after a worker crash is exactly the
# incident SC#1 exists to surface, and `attempts` silently excluded it.
#
# The key is therefore the HEAL IDENTITY — the job id plus the sweep's own
# `detected_at` stamp — which is stable across every re-claim of the same heal
# and distinct for a genuinely new one. Re-claim of the SAME heal is
# suppressed; a heal whose first claim never emitted is still reported.
#
# The entry is recorded only AFTER a successful emission (see the call site),
# so this stays FAIL-OPEN in the same direction the rest of this path chose:
# a crashed or raising emission leaves no entry and the next claim re-alerts.
# Over-alerting is recoverable; a silent heal is the defect class being closed.
#
# Bounded FIFO, because a worker process is long-lived and this must not grow
# without limit. Eviction can at worst cost ONE duplicate alert for a job
# re-claimed after 4096 intervening heals — the recoverable direction again.
# In-process (not persisted) is deliberate and sufficient: a worker restart
# loses the set, which can only ever cause a re-alert, never a lost one.
_RECONCILE_ALERT_DEDUPE_MAX: Final[int] = 4096
_RECONCILE_ALERTED: dict[str, None] = {}


def _reconcile_heal_key(job: ClaimedJob, meta: dict[str, Any]) -> str:
    """Stable identity for ONE heal: the job row plus the sweep's detected_at.

    Never includes `attempts` or any other value a re-claim mutates.
    """
    return f"{job.get('id')}|{meta.get('detected_at')}"


def _reconcile_alert_already_sent(key: str) -> bool:
    return key in _RECONCILE_ALERTED


def _record_reconcile_alert(key: str) -> None:
    """Record that SC#1's alert HAS been emitted for this heal (bounded FIFO)."""
    _RECONCILE_ALERTED[key] = None
    while len(_RECONCILE_ALERTED) > _RECONCILE_ALERT_DEDUPE_MAX:
        # dicts preserve insertion order (3.7+), so this evicts oldest-first.
        _RECONCILE_ALERTED.pop(next(iter(_RECONCILE_ALERTED)))


def _is_undefined_function(exc: BaseException) -> bool:
    """Return True iff `exc` looks like a PostgREST APIError signaling SQLSTATE
    42883 (function does not exist). Matches the STRUCTURED SQLSTATE on `.code`
    / `.details["code"]` OR — defensively, for postgrest versions that surface
    the SQLSTATE only in the message string — the canonical phrase 'does not
    exist' alongside the RPC name.

    Used for the per-tick fallback DECISION (try the legacy RPC this tick). The
    permanent LATCH uses the stricter `_is_undefined_function_structured` so a
    transient message-only error can never demote the worker for the process
    lifetime (redteam-2026-05 W1)."""
    if _is_undefined_function_structured(exc):
        return True
    # Defensive: some PostgREST versions stash the SQLSTATE only inside the
    # message string. Match on the canonical PostgreSQL phrase.
    msg = str(exc) if exc is not None else ""
    if "claim_compute_jobs_with_priority" in msg and "does not exist" in msg:
        return True
    return False


def _is_undefined_function_structured(exc: BaseException) -> bool:
    """Return True iff `exc` carries the STRUCTURED SQLSTATE 42883 on `.code`
    or `.details["code"]`. This is the predicate that gates the fallback LATCH
    (redteam-2026-05 W1): a loose message-substring match must never latch the
    worker permanently, because a mid-`CREATE OR REPLACE` migration raises a
    transient 42883."""
    code = getattr(exc, "code", None)
    if code == _SQLSTATE_UNDEFINED_FUNCTION:
        return True
    details = getattr(exc, "details", None)
    if isinstance(details, dict) and details.get("code") == _SQLSTATE_UNDEFINED_FUNCTION:
        return True
    return False


# ---------------------------------------------------------------------------
# Claim renewal (Phase 227 JOBLEDGER, HEAL-02 worker half)
# ---------------------------------------------------------------------------
# The claim RPC stamps `claimed_at` on the whole batch (up to 5 jobs) and
# dispatch_tick runs them one after another, so a job's watchdog clock includes
# its batch-mates' runtime: a job waiting behind slow neighbours can be reset to
# 'pending' and run a second time while its first claim is still queued here.
# `renew_compute_job_claims` (migration 20261124120200) moves `claimed_at` to
# now() for the rows the caller still owns (its own claim_token, status
# 'running') and RETURNS the ids it renewed, so membership in the answer IS
# ownership. Two uses:
#   1. FENCE: before each dispatch, renew this job and everything still waiting
#      behind it. A job missing from the answer was taken by the watchdog (the
#      reset NULLs the token) and is skipped, never run (DEC-08-A).
#   2. HEARTBEAT: while a job runs, renew the jobs still waiting every
#      _CLAIM_RENEW_INTERVAL_S. The RUNNING job is never renewed (DEC-08-B), so a
#      hung run still ages out under its own watchdog override.
#
# PostgREST reports a function missing from its schema cache as PGRST202, not
# 42883 (routers/cron.py treats the table-missing pair 42P01 and PGRST205 as one
# condition the same way), so both codes mean "the RPC is not deployed".
_POSTGREST_UNDEFINED_FUNCTION: Final = "PGRST202"
# Re-logged at most this often while the RPC stays unavailable: a worker deployed
# ahead of the migration would otherwise repeat it for every claimed job, but a
# single line per process would let a permanent fault (PGRST202 also fires on a
# parameter-signature drift) disable the fence without anyone being told again.
_RENEW_UNAVAILABLE_RELOG_S: Final[float] = 900.0
# time.monotonic() of the last such log, None before the first.
_RENEW_UNAVAILABLE_LAST_LOGGED: float | None = None


def _is_missing_rpc(exc: BaseException) -> bool:
    """True iff `exc` says the RPC does not exist: the structured SQLSTATE 42883
    or PostgREST's PGRST202, on `.code` or `.details["code"]`. Structured codes
    only, never message text (the same rule the claim fallback latch follows)."""
    if _is_undefined_function_structured(exc):
        return True
    if getattr(exc, "code", None) == _POSTGREST_UNDEFINED_FUNCTION:
        return True
    details = getattr(exc, "details", None)
    return isinstance(details, dict) and details.get("code") == _POSTGREST_UNDEFINED_FUNCTION


async def _renew_claims(job_ids: list[str], tokens: list[str]) -> set[str] | None:
    """Renew the claims of `job_ids` (each under its own token in `tokens`).

    Returns the set of ids the database still recognises as ours, or None when
    the RPC is not deployed (the caller then proceeds exactly as before).
    Every other exception propagates to the caller, which decides per site.

    Goes through `db_execute`, not `db_read_with_retry`: that seam's docstring
    names the watchdog reset and the job claim as its only write consumers and
    says no other write gains a retry. The renew is idempotent, but a retried
    ReadTimeout can cost about 6 minutes, which this call must never spend on
    the dispatch loop. A transient failure here costs one skipped job and
    latency (the watchdog returns it to the queue), never correctness.
    """
    global _RENEW_UNAVAILABLE_LAST_LOGGED
    supabase = get_supabase()

    def _renew() -> Any:
        return supabase.rpc(
            "renew_compute_job_claims",
            {"p_job_ids": job_ids, "p_claim_tokens": tokens},
        ).execute()

    try:
        result = await db_execute(_renew)
    except Exception as exc:  # noqa: BLE001
        if not _is_missing_rpc(exc):
            raise
        _now = time.monotonic()
        if (
            _RENEW_UNAVAILABLE_LAST_LOGGED is None
            or _now - _RENEW_UNAVAILABLE_LAST_LOGGED >= _RENEW_UNAVAILABLE_RELOG_S
        ):
            _RENEW_UNAVAILABLE_LAST_LOGGED = _now
            logger.error(
                "renew_compute_job_claims is unavailable (%s): dispatching "
                "claimed jobs WITHOUT the claim fence. Apply migration "
                "20261124120200, or fix the RPC signature, to restore it. "
                "Logged again every 15 minutes while it stays unavailable.",
                exc,
                extra={"event_type": "claim_renew_unavailable"},
            )
        return None
    renewed: set[str] = set()
    for row in result.data or []:
        # SETOF uuid arrives as a JSON array of strings; tolerate a one-column
        # object shape rather than reading every row as "not ours".
        value = next(iter(row.values()), None) if isinstance(row, dict) else row
        if value is not None:
            renewed.add(str(value))
    return renewed


# ---------------------------------------------------------------------------
# Safe mark wrapper (DRY for the 3 try/except blocks in dispatch_tick)
# ---------------------------------------------------------------------------
# PR #149 review I5 (maintainability conf 9) + I6 (red-team conf 8):
# extract the "call mark RPC, swallow a fence preemption (SQLSTATE 55006,
# see `_is_serialization_failure`), log LATE_MARK_IGNORED, re-
# raise anything else" pattern that was repeated 3 times in dispatch_tick.
# Single source of truth = single place to fix any future bug in the
# late-mark detection / logging contract.
#
# `label` is the short tag that appears in the log line — typically the
# RPC name ('mark_done' / 'mark_failed' / 'mark_failed (fallback)') so an
# operator scanning logs can tell which code path fired the late-mark.
#
# `outer_exc` is set when called from the outer-catch fallback path
# (I6): the original dispatch exception that triggered the
# `_mark_failed_fallback`. If `_safe_mark` itself swallows a fence
# preemption in that path, the LATE_MARK_IGNORED log line carries
# `event_type="preempted_after_dispatch_error"` and includes the outer
# exception context — so the late-mark line subsumes the original
# error log instead of triplicating it.
#
# Returns: True iff `_safe_mark` swallowed a fence preemption that
# `_is_serialization_failure` classifies (LATE_MARK_IGNORED fired).
# False iff the mark succeeded normally. Re-raises any other
# exception. PR #149 second-pass review fix #4 (HIGH conf 8): callers
# in the outer-catch fallback path use the return value to decide
# whether to log the original `dispatch_tick: unhandled error` line —
# when LATE_MARK_IGNORED fired with `event_type="preempted_after_
# dispatch_error"`, the late-mark line ALREADY carries the outer
# context via the `extra` dict and the redundant error line would
# triplicate the same conceptual event for Sentry's severity-based
# alert pipeline.
async def _safe_mark(
    invoke_rpc: Callable[[], object],
    *,
    job_id: str,
    claim_token: str | None,
    worker_id: str,
    label: str,
    outer_exc: BaseException | None = None,
) -> bool:
    try:
        await db_execute(invoke_rpc)
        return False
    except Exception as mark_exc:  # noqa: BLE001
        if _is_serialization_failure(mark_exc):
            # event_type lets Sentry/log routing distinguish a clean
            # late-mark (worker preempted, nothing else wrong) from a
            # late-mark-after-dispatch-error (worker preempted AND the
            # original dispatch threw). The latter is structurally a
            # single conceptual event — the dispatch error is
            # explained by "another worker took over". Severity
            # pipelines that key on the latest log line will see
            # WARNING + the outer context together, not a stale
            # ERROR line that's already been superseded.
            event_type = (
                "preempted_after_dispatch_error" if outer_exc is not None else "preempted"
            )
            logger.warning(
                "LATE_MARK_IGNORED: job %s %s preempted by watchdog reclaim "
                "(claim_token=%s, worker=%s) — another worker has taken over",
                job_id, label, claim_token, worker_id,
                extra={
                    "event_type": event_type,
                    "job_id": job_id,
                    "label": label,
                    "worker_id": worker_id,
                    "claim_token": claim_token,
                    # repr() so structured-logging exporters get a
                    # stable string even when outer_exc carries
                    # non-serializable attrs (PostgREST APIError etc.).
                    "outer_exc": repr(outer_exc) if outer_exc is not None else None,
                },
            )
            return True
        raise


# ---------------------------------------------------------------------------
# Attempt-error recording for the two lost-mark paths (Phase 227, MT5D-01)
# ---------------------------------------------------------------------------
# `mark_compute_job_failed` writes the attempt's cause in its own transaction.
# Two paths never reach that write: a 55P03 lock bound (the whole RPC rolled
# back, the watchdog will reset the row) and a swallowed late 55006 (the
# watchdog already reset it). Without a record the attempt would read as a bare
# reset and the real error would live only in a log line. This reports the real
# error through `record_compute_job_attempt_error`, which attests the claim
# token against the job row or its existing reset row. It is telemetry: it
# never raises into the loop, but it is never silent either.
async def _record_attempt_error(
    job_id: str,
    claim_token: str | None,
    error: str | None,
    error_kind: str | None,
) -> None:
    if claim_token is None:
        return
    supabase = get_supabase()

    def _record() -> Any:
        return supabase.rpc(
            "record_compute_job_attempt_error",
            {
                "p_job_id": job_id,
                "p_claim_token": claim_token,
                "p_error": error or "Unknown error",
                "p_error_kind": error_kind or "unknown",
            },
        ).execute()

    try:
        result = await db_execute(_record)
    except Exception as exc:  # noqa: BLE001
        logger.error(
            "ATTEMPT_ERROR_RECORD_FAILED: could not record the real error of "
            "job %s (%s): %r. The attempt will read as a watchdog reset only; "
            "the error text is in this log: %s",
            job_id, error_kind, exc, error,
            extra={
                "event_type": "attempt_error_record_failed",
                "job_id": job_id,
                "error_kind": error_kind,
            },
        )
        return
    if result.data is not True:
        # SFH-06: the RPC answers FALSE when it could not attest the token or
        # the attempt already has an error on file. Nothing was written, so the
        # error text lives only in this log and in the caller's.
        logger.warning(
            "ATTEMPT_ERROR_NOT_RECORDED: record_compute_job_attempt_error "
            "returned %r for job %s (%s): nothing was written. The claim "
            "token is in this record's claim_token field (the log scrubber "
            "redacts it from message text). The error text is in this log: %s",
            result.data, job_id, error_kind, error,
            extra={
                "event_type": "attempt_error_not_recorded",
                "job_id": job_id,
                "claim_token": claim_token,
                "error_kind": error_kind,
            },
        )


async def _run_after_final_failure(
    job_id: str, hook: Callable[[], Awaitable[None]]
) -> None:
    """Run a FAILED result's restore hook under the post-dispatch bound. A restore that
    fails is logged and captured and NEVER changes the job's own FAILED result, which is
    already recorded. Deliberately `Exception`, not BaseException: a teardown must
    propagate."""
    try:
        await asyncio.wait_for(hook(), timeout=_POST_DISPATCH_HOOK_TIMEOUT_S)
    except Exception as restore_exc:  # noqa: BLE001
        logger.error(
            "Job %s: the post-failure restore of hop 1's writes "
            "raised (%s: %s). The failure itself is recorded. If this is a "
            "TimeoutError the restore's thread may still complete, so whether hop 1's "
            "writes were restored is UNKNOWN; otherwise they stay in place.",
            job_id,
            type(restore_exc).__name__,
            restore_exc,
            exc_info=restore_exc,
        )
        with sentry_sdk.new_scope() as restore_scope:
            restore_scope.set_tag("compute_job_id", str(job_id))
            sentry_sdk.capture_exception(restore_exc)


# ---------------------------------------------------------------------------
# Tick functions (testable)
# ---------------------------------------------------------------------------

async def dispatch_tick(worker_id: str) -> None:
    """Claim up to 5 jobs and dispatch each one.

    For each claimed row:
      - DONE      → call mark_compute_job_done
      - FAILED    → call mark_compute_job_failed with error + kind
      - DEFERRED  → no mark call (handler already called defer_compute_job)
    """
    supabase = get_supabase()

    # Phase 12 / METRICS-14 / D-06: priority-aware claim with backfill
    # throttle. Migration 086's claim_compute_jobs_with_priority RPC
    # atomically prefers normal/high jobs and excludes priority='low' rows
    # this tick whenever any normal/high pending row exists. The 5-jobs-
    # per-tick × ~12 ticks/min × low-deferral combination delivers D-06's
    # 5 backfill jobs/min cap without any Python-side rate limiter — the
    # throttle lives in the SQL claim path (per 12-RESEARCH.md §5d
    # correction: by the time dispatch() runs, the row is already claimed).
    # Same atomic concurrency primitive (FOR UPDATE SKIP LOCKED) as the
    # legacy claim_compute_jobs (migration 032), so two replicas claiming
    # in parallel still get disjoint result sets.
    #
    # Phase 106: backbone permanent-on; param retained — claim-RPC signature
    # unchanged, NO DDL in 106-proper. The former per-tick unified-backbone
    # flag read (whose value migration 104's claim RPC stamps into
    # compute_jobs.metadata) is now a literal True: the kill-switch reader is
    # deleted and the unified backbone is the only path. The RPC still receives
    # p_unified_backbone_active — passed constant true — so its signature and
    # the metadata stamp are byte-identical to prod's steady state.
    flag_active = True

    def _claim_priority() -> Any:
        params: dict[str, Any] = {
            "p_batch_size": 5,
            "p_worker_id": worker_id,
            "p_unified_backbone_active": flag_active,
        }
        # FLIPRETRY-02: role "all" adds NO keys → byte-identical to prod today.
        params.update(_claim_kind_args(WORKER_CLAIM_ROLE))
        return supabase.rpc("claim_compute_jobs_with_priority", params).execute()

    def _claim_legacy() -> Any:
        # Pre-migration-086 signature: 2 args, no priority/throttle.
        # Used only as the fallback path when migration 086 has not been
        # applied to this Supabase project (audit-2026-05-07 C-0190).
        #
        # FLIPRETRY-02: the legacy 2-arg claim CANNOT filter by kind. A
        # "backfill" worker must therefore REFUSE to claim on the fallback path
        # (it would take interactive jobs out-of-role); an "interactive" worker
        # still falls back (today's behavior) but the exclusion is degraded for
        # that tick — warn so it stays visible.
        if WORKER_CLAIM_ROLE == "backfill":
            logger.error(
                "claim_compute_jobs_with_priority unavailable (SQLSTATE 42883) "
                "and WORKER_CLAIM_ROLE=backfill: the legacy 2-arg claim cannot "
                "filter by kind, so a backfill worker REFUSES to claim (would "
                "take interactive jobs out-of-role). Claiming NOTHING this tick. "
                "Apply the kind-filter migration to restore backfill claiming.",
                extra={"event_type": "claim_rpc_fallback_backfill_refused"},
            )
            return SimpleNamespace(data=[])
        if WORKER_CLAIM_ROLE == "interactive":
            logger.warning(
                "claim_compute_jobs_with_priority unavailable (SQLSTATE 42883) "
                "and WORKER_CLAIM_ROLE=interactive: the legacy 2-arg claim "
                "cannot exclude the backfill kinds (%s) — this tick may claim "
                "backfill jobs. Apply the kind-filter migration to restore the "
                "exclusion.",
                ", ".join(BACKFILL_KINDS),
                extra={"event_type": "claim_rpc_fallback_interactive_degraded"},
            )
        return supabase.rpc(
            "claim_compute_jobs",
            {
                "p_batch_size": 5,
                "p_worker_id": worker_id,
            },
        ).execute()

    # audit-2026-05-07 C-0190: handle SQLSTATE 42883 (undefined_function)
    # from `claim_compute_jobs_with_priority` so a Supabase environment
    # without migration 086 falls back to the legacy claim RPC instead of
    # silently stalling.
    #
    # redteam-2026-05 W1 (MED8): the latch is NOT permanent. It carries a
    # timestamp (`_FALLBACK_LATCHED_AT`) and is re-probed every
    # `_FALLBACK_REPROBE_INTERVAL_S`. A transient 42883 (raised while a
    # migration is mid-`CREATE OR REPLACE`) therefore self-heals on the next
    # re-probe instead of demoting the worker to the legacy 2-arg claim for
    # the process lifetime. While latched we re-emit the WARNING so the
    # degradation stays visible. Only a STRUCTURED 42883 latches (a loose
    # message-substring match still triggers the one-shot per-tick fallback
    # but never latches).
    global _FALLBACK_CLAIM_RPC, _FALLBACK_LATCHED_AT
    now = time.monotonic()
    latched_and_fresh = (
        _FALLBACK_CLAIM_RPC
        and (now - _FALLBACK_LATCHED_AT) < _FALLBACK_REPROBE_INTERVAL_S
    )
    if latched_and_fresh:
        # Re-emit the WARNING so a latched degradation stays VISIBLE in logs
        # (not just the one-time line at latch time). The priority RPC will be
        # re-probed once the interval elapses.
        logger.warning(
            "claim_compute_jobs_with_priority still latched to legacy "
            "claim_compute_jobs RPC (SQLSTATE 42883 seen %.0fs ago); will "
            "re-probe the priority RPC after %.0fs. Apply migration 086 to "
            "restore priority-aware claiming.",
            now - _FALLBACK_LATCHED_AT,
            _FALLBACK_REPROBE_INTERVAL_S,
            extra={"event_type": "claim_rpc_fallback_latched"},
        )
        claim_result = await db_execute(_claim_legacy)
    else:
        # Either never latched, or the re-probe window elapsed — clear any
        # stale latch and re-attempt the priority RPC so a transient 42883
        # self-heals.
        if _FALLBACK_CLAIM_RPC:
            logger.info(
                "Re-probing claim_compute_jobs_with_priority after fallback "
                "window (%.0fs) elapsed.",
                _FALLBACK_REPROBE_INTERVAL_S,
                extra={"event_type": "claim_rpc_reprobe"},
            )
            _FALLBACK_CLAIM_RPC = False
        try:
            # [164.5.1-GATEWAY-CEILING-INVERSION]: the Supabase API gateway
            # cuts off and answers 504 before Postgres reports anything, so a
            # transient gateway timeout on this claim read is retried rather
            # than costing the worker a whole tick. Phase 166.5.1 (D-02a,
            # QUANTALYZE-2C): an httpx ReadTimeout is retried too. A timed-out
            # claim cannot double-claim: its batch waits for the watchdog, as
            # today.
            claim_result = await db_read_with_retry(_claim_priority)
        except Exception as exc:  # noqa: BLE001
            if _is_undefined_function(exc):
                # Only a STRUCTURED SQLSTATE 42883 latches; a message-only
                # match falls back for THIS tick but leaves the latch off so
                # the next tick re-attempts the priority RPC (redteam W1).
                structured = _is_undefined_function_structured(exc)
                if structured:
                    _FALLBACK_CLAIM_RPC = True
                    _FALLBACK_LATCHED_AT = now
                logger.warning(
                    "claim_compute_jobs_with_priority missing (SQLSTATE 42883%s); "
                    "falling back to legacy claim_compute_jobs RPC for this tick%s. "
                    "Apply migration 086 to restore priority-aware claiming.",
                    "" if structured else ", message-only match",
                    " and latching (will re-probe)" if structured else " (not latching)",
                    extra={
                        "event_type": "claim_rpc_fallback",
                        "latched": structured,
                    },
                )
                # This fallback is the LAST resort of an already-failed tick
                # (the priority RPC just raised); it deliberately stays on
                # the fail-fast db_execute seam, not db_read_with_retry, so
                # it does not spend a second retry budget on top of the one
                # the priority claim already spent.
                claim_result = await db_execute(_claim_legacy)
            else:
                raise
    # H-0529: type the claim path symmetrically with the dispatch() consumer.
    # claim_result.data is PostgREST `Any`; each row is a `SETOF compute_jobs`
    # record, so annotate as list[ClaimedJob] to pin the row contract the
    # worker dereferences below (`j["id"]`, `job["id"]`, `job.get("claim_token")`).
    jobs: list[ClaimedJob] = claim_result.data or []

    # Update healthz timestamp as soon as the claim RPC succeeds — an idle
    # queue means the worker is healthy, not stale. The previous early-return
    # path (before this line) made healthz report "stale" whenever there was
    # nothing to do, defeating the liveness check.
    import main_worker_healthz

    main_worker_healthz.LAST_TICK_AT = time.time()

    if not jobs:
        return

    logger.info("Claimed %d jobs: %s", len(jobs), [j["id"] for j in jobs])

    # SFH-04: the claim-fence renew failure is paged at most once per tick.
    _renew_error_captured = False

    for index, job in enumerate(jobs):
        # FLIPRETRY-04: refresh healthz BETWEEN jobs. A dedicated backfill
        # worker processes a batch of bounded (wait_for-capped) 300s crawls
        # sequentially; without a per-job refresh, LAST_TICK_AT (stamped once
        # at claim above) freezes for the whole batch and healthz falsely
        # stales past 90s. Refreshing at the TOP of each iteration keeps the
        # signal HONEST — between jobs the loop is provably alive — while a
        # genuinely frozen dispatch gets no refresh and still goes stale (the
        # liveness check is not weakened). main_worker_healthz is imported
        # above at claim time.
        main_worker_healthz.LAST_TICK_AT = time.time()

        # audit-2026-05-07 P97 / G12.A.2 (mig 117): claim-token fence.
        # The claim RPC stamps a fresh UUID into compute_jobs.claim_token at
        # claim time; we read it from the row here and pass it through to the
        # mark RPCs. If the watchdog reclaims this row mid-handler and a
        # second worker takes over, our late mark RPC raises SQLSTATE 55006
        # (object_in_use) carrying the 'preempted by watchdog reclaim'
        # literal — that's the expected late-mark-ignored path, not a
        # failure. INVEST-P97 §Recommendation point 2.
        claim_token = job.get("claim_token")

        # Phase 227 JOBLEDGER (HEAL-02) claim fence. The jobs still waiting behind
        # this one, with their tokens: renewed here together with this job, and
        # again by the heartbeat while this job runs. A job without a token
        # (legacy claim path) cannot be fenced and is dispatched as before.
        _waiting = [
            (j["id"], tok)
            for j in jobs[index + 1:]
            if (tok := j.get("claim_token"))
        ]
        _waiting_ids = [jid for jid, _ in _waiting]
        _waiting_tokens = [tok for _, tok in _waiting]
        if claim_token:
            try:
                # Bounded like the heartbeat's renew: this call sits after the
                # top-of-iteration healthz stamp, and an unbounded one (client
                # read timeout 120 s) would let healthz go stale (90 s) and
                # restart the worker with the rest of the batch still running.
                # A timeout lands in the skip handler below.
                _renewed = await asyncio.wait_for(
                    _renew_claims(
                        [job["id"], *_waiting_ids], [claim_token, *_waiting_tokens]
                    ),
                    timeout=_CLAIM_RENEW_TIMEOUT_S,
                )
            except Exception as renew_exc:  # noqa: BLE001
                # Ownership could not be confirmed. Dispatching an unconfirmed
                # job is exactly the run-twice defect, so this ONE job is
                # skipped (DEC-08-A); the watchdog returns it to the queue.
                logger.error(
                    "CLAIM_FENCE_RENEW_ERROR: could not confirm the claim on job "
                    "%s (%s): %s. Skipping this job; the watchdog returns it to "
                    "the queue.",
                    job["id"], job.get("kind"), renew_exc,
                    extra={
                        "event_type": "claim_fence_renew_error",
                        "job_id": job["id"],
                        "kind": job.get("kind"),
                        "worker_id": worker_id,
                    },
                )
                if not _renew_error_captured:
                    # SFH-04: a renew that keeps failing (a grant, a signature
                    # drift, an outage) skips every claimed job until each one
                    # fails out, and a per-job log line is easy to miss. One
                    # distinct Sentry event per tick names the RPC. The class
                    # only, never the message: a database error can quote a row.
                    _renew_error_captured = True
                    with sentry_sdk.new_scope() as scope:
                        scope.set_tag("surface", "claim-fence-renew")
                        scope.set_tag("rpc", "renew_compute_job_claims")
                        scope.set_extra("worker_id", worker_id)
                        scope.set_extra("exc_class", type(renew_exc).__name__)
                        sentry_sdk.capture_message(
                            "renew_compute_job_claims failed: claimed jobs are "
                            "being skipped by the claim fence",
                            level="error",
                        )
                continue
            if _renewed is not None and job["id"] not in _renewed:
                logger.warning(
                    "CLAIM_FENCE_SKIP: job %s (%s) is no longer claimed by this "
                    "worker (claim_token=%s): the watchdog took it. Not "
                    "dispatching it, so it cannot run twice.",
                    job["id"], job.get("kind"), claim_token,
                    extra={
                        "event_type": "claim_fence_skip",
                        "job_id": job["id"],
                        "kind": job.get("kind"),
                        "worker_id": worker_id,
                    },
                )
                continue

        # JOB-04 (Phase 143): a job carrying the reconcile-sweep marker means an
        # enqueue was DROPPED and the hourly sweep healed it by absence — the
        # csv-finalize `after()` callback never ran, so neither the
        # enqueue_compute_job error branch nor the failed-analytics placeholder
        # ever executed and nothing in the request path could have reported it.
        # Alerting HERE, on claim, is the whole alert: there is no cron->Sentry
        # bridge in this repo (20260802120000 header) and pg_net is
        # fire-and-forget, so a failed POST from the cron body would itself be
        # silent.
        #
        # LATENCY, honestly: sweep tick -> next worker claim, so this is not
        # instant paging. A fully-down worker emits nothing at all — that case
        # is independently alarmed by healthz, so this adds no new blind spot,
        # but do not read this event as a liveness signal.
        #
        # The event carries strategy_id (a UUID) and detected_at ONLY. No email,
        # no CSV content, nothing user-supplied (T-143-06); init_sentry() also
        # sets send_default_pii=False and a before_send redactor.
        #
        # The read is placed before the `try:` below on purpose: that try owns
        # the _heartbeat task's try/finally, and the marker read has no business
        # inside the heartbeat's error handling. Its own try/except is therefore
        # load-bearing — an unwrapped raise here escapes dispatch_tick entirely
        # and takes every remaining job in the claimed batch with it (T-143-11).
        # Telemetry must never fail the work it observes (main.py:186-188).
        try:
            _meta = job.get("metadata") or {}
            # Fire once per HEAL, not once per CLAIM — de-duped on the heal's
            # own identity (job id + the sweep's detected_at), never on
            # `attempts`. See _reconcile_heal_key above for the full rationale
            # and for the MEASURED reason `attempts <= 1` was wrong: the
            # watchdog this worker calls does not decrement attempts, so a heal
            # whose first claim crashed came back at attempts=2 and was silently
            # never reported.
            #
            # The record is written only AFTER capture_message returns, so this
            # is FAIL-OPEN: if the emission raises (the except below logs it) or
            # the process dies mid-emission, no entry is recorded and the next
            # claim of the same heal re-alerts. A silent heal is the defect
            # class being closed; a duplicate alert is recoverable.
            _heal_key = _reconcile_heal_key(job, _meta)
            # Phase 227: the first-hop sweep (a dropped FIRST sync_trades enqueue)
            # is a heal of the same class and alerts the same way, once per heal,
            # under its own surface tag and message.
            _heal_alert: tuple[str, str] | None = None
            if _meta.get("source") == "reconcile-sweep":
                _heal_alert = (
                    "reconcile-sweep",
                    "Dropped compute-job enqueue healed by reconciliation sweep",
                )
            elif _meta.get("source") == "first-hop-sweep":
                _heal_alert = (
                    "first-hop-sweep",
                    "Dropped first sync_trades enqueue healed by first-hop sweep",
                )
            if _heal_alert is not None and not _reconcile_alert_already_sent(_heal_key):
                with sentry_sdk.new_scope() as scope:
                    scope.set_tag("surface", _heal_alert[0])
                    scope.set_tag("job_kind", job.get("kind"))
                    scope.set_extra("strategy_id", job.get("strategy_id"))
                    scope.set_extra("detected_at", _meta.get("detected_at"))
                    sentry_sdk.capture_message(
                        _heal_alert[1],
                        level="warning",
                    )
                _record_reconcile_alert(_heal_key)
        except Exception as exc:  # noqa: BLE001
            # LOUD, not silent (143 review WR-02). The swallow itself stays --
            # telemetry must never fail the work it observes, and the paragraph
            # above explains why an unwrapped raise here would take the whole
            # claimed batch down. What must NOT stay is the silence: a swallow
            # with no log reproduces exactly the silently-failing-alert defect
            # class this phase REJECTED the pg_net -> Sentry bridge for, one
            # layer in. If the emission itself ever breaks (an SDK API change
            # removing new_scope(), a scope misuse, a metadata shape the .get()
            # chain trips on) the alert dies and nothing anywhere says so.
            #
            # No unit test can observe that: every test injects a fake
            # sentry_sdk in place of the real module, so the real emission path
            # is never exercised. This log line is the ONLY signal that SC#1's
            # alert did not fire for a job the sweep healed. Every other broad
            # except in this module logs (_safe_mark, the claim-RPC fallbacks,
            # _daily_enqueue_already_ran_today, the three loop wrappers); this
            # one was the outlier.
            logger.warning(
                "reconcile-sweep Sentry emission FAILED for job %s (strategy %s): "
                "%s. The heal itself still proceeds and the job dispatches "
                "normally, but SC#1's alert did NOT fire for this job -- a "
                "dropped compute-job enqueue was healed SILENTLY.",
                job.get("id"), job.get("strategy_id"), exc,
                extra={"event_type": "reconcile_sweep_alert_emit_failed"},
            )

        # Phase 269 (review M2): set in the FAILED branch when the result carried
        # `after_final_failure` (the hook itself), so the catch-all knows a restore was owed.
        # Per job, never read off `result`: a dispatch crash leaves `result` unbound
        # or holding the previous job's.
        restore_hook: Callable[[], Awaitable[None]] | None = None
        try:
            # FLIPRETRY-04: keep healthz HONEST during ONE long-but-alive
            # dispatch. A single backfill crawl can legitimately exceed
            # STALE_THRESHOLD (90s) while under its per-crawl wait_for bound;
            # without a mid-dispatch refresh, LAST_TICK_AT (stamped at the top of
            # this iteration) freezes → healthz 503s → the platform restarts the
            # worker mid-crawl → the large account NEVER ingests (the exact
            # accounts FLIPRETRY targets). This heartbeat only advances the tick if
            # the event loop is SERVICING it, so healthz now reflects LOOP liveness:
            # a loop-BLOCKING freeze (a non-yielding await / CPU spin / deadlock)
            # stops the heartbeat too → healthz still stales → restart (preserved).
            # It does NOT catch a YIELDING single-job hang (a dead upstream we keep
            # awaiting): the loop stays alive so healthz stays green — that case is
            # backstopped by the per-kind OUTER wait_for (dispatch → transient) plus
            # the DB watchdog re-claim, NOT by healthz. Cancelled in `finally` so it
            # never outlives its job.
            #
            # Phase 227 JOBLEDGER (HEAL-02): the same heartbeat keeps the claims
            # of the jobs still WAITING behind this one fresh, at most every
            # _CLAIM_RENEW_INTERVAL_S, so a job queued behind slow batch-mates
            # is not reset by the watchdog and run twice. It never renews the
            # running job (DEC-08-B): that row's age stays governed by its own
            # watchdog override, so a hung run still ages out and resets. The
            # healthz stamp stays FIRST and unchanged; the renew is bounded by
            # _CLAIM_RENEW_TIMEOUT_S and can never raise, because a heartbeat
            # that raised would end the task and freeze the health tick. The
            # waiting list is bound at creation (default arguments), like the
            # closures below, so a later loop iteration cannot rebind it.
            async def _heartbeat(
                waiting_ids: list[str] = _waiting_ids,
                waiting_tokens: list[str] = _waiting_tokens,
            ) -> None:
                last_renew = time.monotonic()
                while True:
                    await asyncio.sleep(_HEARTBEAT_INTERVAL_S)
                    main_worker_healthz.LAST_TICK_AT = time.time()
                    if (
                        waiting_ids
                        and time.monotonic() - last_renew >= _CLAIM_RENEW_INTERVAL_S
                    ):
                        last_renew = time.monotonic()
                        try:
                            await asyncio.wait_for(
                                _renew_claims(waiting_ids, waiting_tokens),
                                timeout=_CLAIM_RENEW_TIMEOUT_S,
                            )
                        except Exception as renew_exc:  # noqa: BLE001
                            logger.warning(
                                "CLAIM_RENEW_HEARTBEAT_FAILED: could not renew the "
                                "claims of %d waiting job(s) behind job %s: %r. "
                                "They age toward the watchdog until the next "
                                "renewal succeeds.",
                                len(waiting_ids), job["id"], renew_exc,
                                extra={
                                    "event_type": "claim_renew_heartbeat_failed",
                                    "job_id": job["id"],
                                    "waiting_job_ids": waiting_ids,
                                    "worker_id": worker_id,
                                },
                            )

            _hb = asyncio.create_task(_heartbeat())
            # `dispatch(job: dict)` in services.job_worker accepts a plain dict;
            # a TypedDict is not assignable to `dict[Any, Any]` under mypy's
            # invariance rules even though `ClaimedJob` IS a dict at runtime.
            # Cast at this single boundary rather than loosening `ClaimedJob`
            # back to `Any` — the precise type still guards every `job["id"]`
            # / `job.get(...)` access in this module. Widening dispatch()'s
            # parameter to a Mapping is the symmetric cross-module follow-up
            # (services.job_worker is out of scope for H-0529).
            #
            # Phase 269 (review MEDIUM-1): the heartbeat is NOT cancelled after
            # `dispatch`. It keeps stamping healthz and renewing the waiting jobs'
            # claims through the marks and the post-dispatch hooks, whose retried
            # calls (a 120 s ReadTimeout attempt each) can outlast healthz's 90 s
            # STALE_THRESHOLD. It is cancelled by the `finally` at the end of this
            # `try`, still once per job.
            result = await dispatch(cast("dict[str, Any]", job))

            if result.outcome == DispatchOutcome.DONE:
                def _mark_done(jid: str = job["id"], tok: str | None = claim_token) -> None:
                    supabase.rpc(
                        "mark_compute_job_done",
                        {"p_job_id": jid, "p_claim_token": tok},
                    ).execute()

                done_mark_preempted = await _safe_mark(
                    _mark_done,
                    job_id=job["id"],
                    claim_token=claim_token,
                    worker_id=worker_id,
                    label="mark_done",
                )
                logger.info("Job %s done (trade_count=%s)", job["id"], result.trade_count)
                if not done_mark_preempted and result.after_done is not None:
                    # Phase 269 / DEBT-12: the post-done asset-class check runs only
                    # after the done-mark LANDED. A swallowed 55006 means another
                    # worker owns the job, so this worker neither re-checks nor
                    # enqueues for it; the heartbeat is already cancelled above. An
                    # exception from the hook is contained here: left to propagate it
                    # would reach the catch-all below and re-mark a DONE job as
                    # failed. Deliberately `Exception`, not BaseException: a teardown
                    # must propagate.
                    try:
                        await asyncio.wait_for(
                            result.after_done(), timeout=_POST_DISPATCH_HOOK_TIMEOUT_S
                        )
                    except Exception as done_hook_exc:  # noqa: BLE001
                        logger.error(
                            "Job %s: the post-done asset-class check raised (%s: %s). "
                            "The job is done. If this is a TimeoutError the enqueue's "
                            "thread may still complete, so whether a follow-on was "
                            "enqueued is UNKNOWN; otherwise none was.",
                            job["id"],
                            type(done_hook_exc).__name__,
                            done_hook_exc,
                            exc_info=done_hook_exc,
                        )
                        with sentry_sdk.new_scope() as done_hook_scope:
                            done_hook_scope.set_tag("compute_job_id", str(job["id"]))
                            sentry_sdk.capture_exception(done_hook_exc)

            elif result.outcome == DispatchOutcome.FAILED:
                restore_hook = result.after_final_failure

                def _mark_failed(
                    jid: str = job["id"],
                    err: str | None = result.error_message,
                    kind: ErrorKind | None = result.error_kind,
                    tok: str | None = claim_token,
                ) -> None:
                    supabase.rpc(
                        "mark_compute_job_failed",
                        {
                            "p_job_id": jid,
                            "p_error": err or "Unknown error",
                            "p_error_kind": kind or "unknown",
                            "p_claim_token": tok,
                        },
                    ).execute()

                try:
                    late_failed_mark = await _safe_mark(
                        _mark_failed,
                        job_id=job["id"],
                        claim_token=claim_token,
                        worker_id=worker_id,
                        label="mark_failed",
                    )
                except Exception as lock_exc:  # noqa: BLE001
                    if _is_not_running_refusal(lock_exc):
                        # WR-01: a late mark refused with P0002 (the row is no
                        # longer running for anyone). Do NOT re-raise into the
                        # catch-all: it would re-mark the job with this refusal
                        # text as if it were the job's own error. Record the
                        # job's real error instead (never raises).
                        logger.warning(
                            "LATE_MARK_REFUSED_NOT_RUNNING: job %s mark_failed was "
                            "refused because the row is no longer running "
                            "(SQLSTATE P0002: %s, worker=%s). Original failure "
                            "(%s): %s",
                            job["id"],
                            lock_exc,
                            worker_id,
                            result.error_kind,
                            result.error_message,
                            extra={
                                "event_type": "late_mark_refused_not_running",
                                "job_id": job["id"],
                                "claim_token": claim_token,
                                "error_kind": result.error_kind,
                                "worker_id": worker_id,
                            },
                        )
                        await _record_attempt_error(
                            job["id"], claim_token, result.error_message, result.error_kind
                        )
                    elif not _is_lock_bound_failure(lock_exc):
                        raise
                    else:
                        # The cascade's lock-retry bound tripped (55P03). The RPC
                        # rolled back whole, so the job is still `running` and the
                        # watchdog reclaims it. Do NOT fall into the generic
                        # fallback below: it would re-mark the job as 'unknown'.
                        # The original error kind and message are logged here so
                        # the real failure is not lost.
                        logger.error(
                            "MARK_FAILED_LOCK_BOUND: job %s: mark_compute_job_failed "
                            "hit the fan-in closure lock-retry bound (SQLSTATE 55P03: %s). "
                            "The job stays running for the watchdog. Original failure "
                            "(%s): %s",
                            job["id"],
                            lock_exc,
                            result.error_kind,
                            result.error_message,
                            extra={
                                "event_type": "mark_failed_lock_bound",
                                "job_id": job["id"],
                                "error_kind": result.error_kind,
                                "worker_id": worker_id,
                            },
                        )
                        # MT5D-01: the mark rolled back, so the real error never
                        # reached the attempt ledger. Record it (never raises).
                        await _record_attempt_error(
                            job["id"], claim_token, result.error_message, result.error_kind
                        )
                else:
                    logger.warning(
                        "Job %s failed (%s): %s",
                        job["id"],
                        result.error_kind,
                        result.error_message,
                    )
                    if late_failed_mark:
                        # _safe_mark swallowed a late 55006: the watchdog had
                        # already reset the row, so the real error is recorded
                        # here, not by the mark. (mark_done has no equivalent:
                        # a finished job had no error.)
                        await _record_attempt_error(
                            job["id"], claim_token, result.error_message, result.error_kind
                        )
                    elif result.after_final_failure is not None:
                        # Phase 269 / DEBT-10: a FINAL failure of a protected
                        # refresh restores hop 1's writes, and only here: the
                        # failed mark LANDED (`_safe_mark` answered False). A
                        # swallowed 55006 (the branch above), a P0002 refusal or a
                        # 55P03 rollback (the `except` arms) all leave the job to
                        # run again, so nothing is restored there. A restore that
                        # fails is logged and captured and NEVER changes the
                        # job's own FAILED result, which is already recorded.
                        await _run_after_final_failure(
                            job["id"], result.after_final_failure
                        )
                    if not late_failed_mark:
                        await page_final_job_failure(job, result)

            elif result.outcome == DispatchOutcome.DEFERRED:
                logger.info("Job %s deferred (handler already called defer_compute_job)", job["id"])

        except Exception as exc:  # noqa: BLE001
            # dispatch() itself crashed — this should not normally happen
            # because dispatch has its own try-except. Defense in depth.
            #
            # PR #149 second-pass review fix #4 (HIGH conf 8): defer the
            # "dispatch_tick: unhandled error" log line until AFTER the
            # fallback mark resolves. If the mark swallows a fence
            # preemption that `_is_serialization_failure` classifies
            # (LATE_MARK_IGNORED with event_type="preempted_after_
            # dispatch_error"), the late-mark line already carries the
            # outer_exc context via its `extra` dict — logging the
            # original error here would triplicate the same conceptual
            # event for Sentry's severity-based alert pipelines (ERROR
            # → WARNING cascade → WARNING) and the most-recent-severity
            # router would mis-classify a benign preemption as a
            # critical dispatch failure.
            try:
                def _mark_failed_fallback(
                    jid: str = job["id"], err: str = str(exc)[:500], tok: str | None = claim_token,
                ) -> None:
                    supabase.rpc(
                        "mark_compute_job_failed",
                        {
                            "p_job_id": jid,
                            "p_error": err,
                            "p_error_kind": "unknown",
                            "p_claim_token": tok,
                        },
                    ).execute()

                late_mark_swallowed = await _safe_mark(
                    _mark_failed_fallback,
                    job_id=job["id"],
                    claim_token=claim_token,
                    worker_id=worker_id,
                    label="mark_failed (fallback)",
                    outer_exc=exc,
                )
                if late_mark_swallowed:
                    # MT5D-01: same as the FAILED branch above: the real error
                    # (here the unclassified dispatch crash) was not marked.
                    await _record_attempt_error(job["id"], claim_token, str(exc)[:500], "unknown")
                if not late_mark_swallowed:
                    # mark_failed succeeded normally — the outer dispatch
                    # error is real and unattributed by any LATE_MARK_IGNORED
                    # line. Log it now at ERROR with the full traceback.
                    logger.error(
                        "dispatch_tick: unhandled error for job %s "
                        "(mark_failed succeeded): %s",
                        job.get("id"),
                        exc,
                        exc_info=exc,
                    )
                    await page_final_job_failure(
                        job,
                        DispatchResult(
                            outcome=DispatchOutcome.FAILED,
                            error_message=str(exc)[:500],
                            error_kind="unknown",
                        ),
                    )
                    if restore_hook is not None:
                        # Phase 269 (review M2): the FAILED branch's own mark raised
                        # outside 55006/P0002/55P03 and this fallback marked the job
                        # failed with kind 'unknown'. The restore is deliberately NOT
                        # run here: `after_final_failure` was judged final against the
                        # ORIGINAL error kind (a permanent kind finalizes at any attempt
                        # count), while this mark's 'unknown' kind finalizes only at
                        # attempts >= max_attempts. Running it for a job the queue
                        # re-queues would restore beneath a run that is about to happen,
                        # the hazard the hook's placement exists to avoid. So say it.
                        logger.error(
                            "Job %s: the post-failure restore of hop 1's writes was "
                            "NOT run: the failed mark raised and the job was re-marked "
                            "by the catch-all fallback. If the job is now failed_final, "
                            "hop 1's writes stay in place over the pre-refresh figures.",
                            job["id"],
                            extra={"event_type": "restore_not_run_after_fallback_mark"},
                        )
                        with sentry_sdk.new_scope() as restore_skip_scope:
                            restore_skip_scope.set_tag("compute_job_id", str(job["id"]))
                            sentry_sdk.capture_message(
                                "post-failure restore NOT run: failed mark raised, "
                                "catch-all fallback marked the job",
                                level="error",
                            )
                # else: LATE_MARK_IGNORED fired with
                # event_type="preempted_after_dispatch_error" and the
                # outer exc context lives in that record's `extra`
                # dict. Don't double-log.
            except Exception as mark_exc:  # noqa: BLE001
                if _is_not_running_refusal(mark_exc) and not _is_not_running_refusal(exc):
                    # WR-01: the fallback mark was refused because the row is
                    # no longer running (P0002), so the job's own error (the
                    # dispatch crash) never reached the ledger. Record it. When
                    # the crash IS that refusal (a late mark_done), there is no
                    # job error to record: the refusal text is not the job's.
                    await _record_attempt_error(job["id"], claim_token, str(exc)[:500], "unknown")
                # `_safe_mark` only re-raises exceptions that
                # `_is_serialization_failure` does not classify, so we
                # reach this branch when the fallback mark itself failed
                # for a reason unrelated to the P97 fence. The original
                # dispatch error is also unattributed — log BOTH so the
                # operator sees the full chain.
                logger.error(
                    "dispatch_tick: unhandled error for job %s "
                    "(mark_failed also raised): %s",
                    job.get("id"),
                    exc,
                    exc_info=exc,
                )
                logger.error(
                    "dispatch_tick: could not mark job %s failed: %s",
                    job.get("id"),
                    mark_exc,
                )
                if restore_hook is not None and _is_not_running_refusal(mark_exc):
                    # Phase 269 (review WR-02): the FAILED branch's own mark raised
                    # (e.g. a ReadTimeout on a write, which may follow a commit) and
                    # this fallback was refused with P0002: the row is no longer
                    # running. The first mark most likely COMMITTED, so the job is
                    # terminal under its ORIGINAL kind, the kind `after_final_failure`
                    # was judged final against. The restore is owed and safe: the hook
                    # re-reads the live marker and the SQL applies the CR-01
                    # compare-and-set. Skipping it left hop 1's writes over the
                    # pre-refresh figures behind two log lines that say the mark failed.
                    # (P0002 alone cannot tell that from a watchdog reset of the row to
                    # pending; that needs the claim to outlive the watchdog threshold, and the
                    # compare-and-set still protects a newer success.)
                    await _run_after_final_failure(job["id"], restore_hook)
        finally:
            _hb.cancel()
            try:
                await _hb
            except asyncio.CancelledError:
                pass


async def watchdog_tick() -> None:
    """Call reset_stalled_compute_jobs with per-kind thresholds."""
    supabase = get_supabase()

    # `reset_stalled_compute_jobs` is a WRITE: it flips stalled `running`
    # rows back to `pending`. It is nonetheless SAFE to retry, because its
    # WHERE clause only matches rows that are still `status='running'` past
    # the staleness threshold — a second attempt after a first one already
    # committed matches nothing and is a no-op. What a retry CANNOT recover
    # is the COUNT: the committed rows are gone from the filter, so the
    # returned number under-states what was actually reset (WR-10).
    attempts = 0

    # Pass the overrides dict directly; PostgREST coerces a JSON object to
    # JSONB. json.dumps() would send a JSON string, which becomes a JSONB
    # scalar and trips jsonb_object_keys() with "cannot call ... on a scalar".
    def _reset() -> Any:
        nonlocal attempts
        attempts += 1
        return supabase.rpc(
            "reset_stalled_compute_jobs",
            {
                "p_stale_threshold": "10 minutes",
                "p_per_kind_overrides": WATCHDOG_PER_KIND_OVERRIDES,
            },
        ).execute()

    # [164.5.1-GATEWAY-CEILING-INVERSION]: retry a transient Supabase gateway
    # timeout on this watchdog write rather than losing a whole tick. Phase
    # 166.5.1 (D-02a, QUANTALYZE-2B): an httpx ReadTimeout is retried too. The
    # seam is named for reads; this call site is idempotent-by-filter (see
    # above), which is what makes consuming it legitimate here.
    result = await db_read_with_retry(_reset)
    reset_count = result.data or 0
    if attempts > 1:
        # A 504 delivered AFTER the server committed is indistinguishable
        # here from one delivered before it, so `reset_count` is a LOWER
        # BOUND, not a measurement. Log unconditionally at WARNING — a
        # silent zero would make "reclaimed nothing" and "reclaimed, then
        # lost the receipt to a post-commit transient timeout" look identical.
        logger.warning(
            "Watchdog reclaimed at least %d stalled jobs (count is a LOWER "
            "BOUND: the reset RPC was retried across %d attempts after a "
            "transient timeout (gateway 504 or read timeout), and an attempt "
            "that committed before timing out no longer matches the "
            "staleness filter)",
            reset_count,
            attempts,
        )
    elif reset_count:
        logger.warning("Watchdog reclaimed %d stalled jobs", reset_count)


async def daily_enqueue_tick() -> None:
    """Call enqueue_poll_positions_for_all_strategies and log the count."""
    supabase = get_supabase()

    def _enqueue() -> Any:
        return supabase.rpc(
            "enqueue_poll_positions_for_all_strategies", {}
        ).execute()

    result = await db_execute(_enqueue)
    count = result.data or 0
    logger.info("Daily enqueue: %d poll_positions jobs created", count)


async def _daily_enqueue_already_ran_today() -> bool:
    """Return True iff the daily enqueue has already run on the current UTC
    calendar day (so a worker restart within the same day must NOT re-seed).

    redteam-2026-05 W1 (LOW9): `daily_enqueue_loop` runs the full enqueue on
    EVERY worker startup. Railway redeploys/crashes within one day therefore
    triggered multiple full enqueue passes. The per-strategy partial-unique
    dedup only absorbs duplicates while the prior day's poll_positions jobs are
    still in-flight (status pending/running/done_pending_children — see
    migration 20260411144407 index); once they complete, a same-day re-seed
    inserts FRESH duplicate jobs → transient queue inflation.

    Signal: the daily loop stamps `metadata.enqueued_by = 'daily_loop'` on each
    job it creates (migration 20260412094449 STEP 4). We query the most-recent
    such poll_positions job and compare its `created_at` UTC date to today's.

    Fail-safe: any error (env not configured, DB down, missing column) returns
    False so the startup enqueue still fires. A redundant enqueue is the
    pre-existing behavior and is mostly absorbed by the RPC's own per-strategy
    in-flight guard; SKIPPING a legitimately-needed daily seed would be the
    worse failure, so we bias toward running."""
    try:
        supabase = get_supabase()

        def _query() -> Any:
            return (
                supabase.table("compute_jobs")
                .select("created_at")
                .eq("kind", "poll_positions")
                .eq("metadata->>enqueued_by", "daily_loop")
                .order("created_at", desc=True)
                .limit(1)
                .execute()
            )

        result = await db_execute(_query)
        rows = result.data or []
        if not rows:
            return False
        created_at = rows[0].get("created_at")
        if not created_at:
            return False
        # created_at is an ISO-8601 timestamptz string (PostgREST). Normalize
        # the trailing 'Z' that fromisoformat rejected before Python 3.11.
        from datetime import datetime, timezone

        ts = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        return ts.astimezone(timezone.utc).date() == datetime.now(timezone.utc).date()
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "daily_enqueue startup-gate check failed (%s); proceeding with "
            "startup enqueue (fail-safe).",
            exc,
            extra={"event_type": "daily_enqueue_gate_failed"},
        )
        return False


# ---------------------------------------------------------------------------
# Infinite loop wrappers
# ---------------------------------------------------------------------------

async def dispatch_loop(worker_id: str, interval: float = 30.0) -> None:
    """Dispatch loop: claims + dispatches every `interval` seconds."""
    while not SHUTDOWN.is_set():
        try:
            await dispatch_tick(worker_id)
        except Exception as exc:  # noqa: BLE001
            logger.error("dispatch_loop tick failed: %s", exc, exc_info=True)

        # Wait for interval OR shutdown, whichever comes first
        try:
            await asyncio.wait_for(SHUTDOWN.wait(), timeout=interval)
            break  # SHUTDOWN was set
        except asyncio.TimeoutError:
            pass  # interval elapsed, loop again

    logger.info("dispatch_loop exiting (shutdown)")


async def watchdog_loop(interval: float = 60.0) -> None:
    """Watchdog loop: reclaims stalled jobs every `interval` seconds."""
    while not SHUTDOWN.is_set():
        try:
            await watchdog_tick()
        except Exception as exc:  # noqa: BLE001
            logger.error("watchdog_loop tick failed: %s", exc, exc_info=True)

        # Phase 227 HEAL-03: a strategy whose reconcile readmit hit its ceiling pages a human from
        # its durable row. The reader never raises and throttles itself; this guard is the loop's
        # own rule that one task cannot end the others. The class name only is logged.
        try:
            await page_readmit_exhaustions()
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "watchdog_loop readmit ceiling page failed: %s",
                type(exc).__name__,
                extra={"event_type": "readmit_ceiling_loop_guard"},
            )

        # Phase 306 D-27: tells Sentry that the hourly check in Postgres ran. Same guard.
        try:
            await check_in_ops_staleness()
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "watchdog_loop staleness check-in failed: %s",
                type(exc).__name__,
                extra={"event_type": "ops_staleness_checkin_loop_guard"},
            )

        try:
            await asyncio.wait_for(SHUTDOWN.wait(), timeout=interval)
            break
        except asyncio.TimeoutError:
            pass

    logger.info("watchdog_loop exiting (shutdown)")


async def daily_enqueue_loop(interval: float = 86400.0) -> None:
    """Daily enqueue loop: once per day, seed poll_positions jobs."""
    # A `backfill` worker runs NEXT TO the API's merged worker (FLIP runbook
    # Step 1), which already seeds the daily poll. Seeding here too would give
    # every strategy a second poll_positions job per day (the in-flight dedup
    # does not cover completed rows), doubling exchange calls.
    if WORKER_CLAIM_ROLE == "backfill":
        logger.info(
            "daily_enqueue: disabled for WORKER_CLAIM_ROLE=backfill — the "
            "interactive/merged worker owns the daily poll seed.",
            extra={"event_type": "daily_enqueue_disabled_backfill_role"},
        )
        return
    # Run on startup ONLY if the daily enqueue hasn't already run today.
    # redteam-2026-05 W1 (LOW9): without this gate, every Railway
    # redeploy/crash within one day re-ran the full enqueue, inflating the
    # poll_positions queue once the prior batch had completed (the per-strategy
    # in-flight dedup no longer covers completed rows). The periodic tick below
    # is unaffected — it fires on the genuine 24h boundary.
    try:
        if await _daily_enqueue_already_ran_today():
            logger.info(
                "daily_enqueue: skipping startup tick — already ran today "
                "(restart within the same UTC day).",
                extra={"event_type": "daily_enqueue_startup_skipped"},
            )
        else:
            await daily_enqueue_tick()
    except Exception as exc:  # noqa: BLE001
        logger.error("daily_enqueue initial tick failed: %s", exc, exc_info=True)

    while not SHUTDOWN.is_set():
        try:
            await asyncio.wait_for(SHUTDOWN.wait(), timeout=interval)
            break  # SHUTDOWN was set
        except asyncio.TimeoutError:
            pass  # interval elapsed, tick again

        try:
            await daily_enqueue_tick()
        except Exception as exc:  # noqa: BLE001
            logger.error("daily_enqueue_loop tick failed: %s", exc, exc_info=True)

    logger.info("daily_enqueue_loop exiting (shutdown)")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def main() -> None:
    """Entry point. Validates KEK, sets signal handlers, runs all loops."""
    configure_stdlib_logging(logging.INFO)

    # JOB-04 (Phase 143): main_worker.py carried zero Sentry references, so this
    # module had no Sentry client when run STANDALONE (`python -m main_worker`,
    # `npm run worker:dev`). That gap is silent by construction:
    # sentry_sdk.capture_*() with no initialized client is a NO-OP that raises
    # nothing and logs nothing, so the reconcile-sweep alert in dispatch_tick()
    # would emit into the void while every unit test (which spies on the SDK)
    # stayed green. An alerting channel that fails silently is the defect class
    # this milestone has already closed twice, and the reason the pg_net->Sentry
    # bridge was rejected.
    #
    # ⚠️ DO NOT read this as "production was unalerted before Phase 143" — it was
    # NOT. Verified 2026-08-17 (Phase 143 Plan 04): PRODUCTION DOES NOT RUN THIS
    # ENTRYPOINT. There is no separate worker service and has not been since
    # April — the loops were merged into the FastAPI process (main.py:80-86,
    # after the 2026-04-20 -> 04-22 "jobs queued but never processed" incident),
    # dispatch_loop runs as an asyncio task in the app lifespan (main.py:271),
    # and that process has called init_sentry() at import since Phase 16
    # (main.py:69) with SENTRY_DSN set on its Railway service.
    # So the init below closes the STANDALONE path only. It is not dead code —
    # it is what makes a re-split, or a local `python -m main_worker` run,
    # observable — but it is not the production path.
    #
    # Placed AFTER configure_stdlib_logging (so logging is wired before any sentry
    # import side effects, matching main.py:60-69) and BEFORE the KEK check, so
    # a KEK failure at boot is itself reportable. No-ops when SENTRY_DSN is
    # unset (sentry_init.py:347-350), which keeps local dev and CI unchanged.
    init_sentry()

    # Hard stop BEFORE any loop can claim a job (see docstring for the
    # 2026-08-20 incident this guards against).
    assert_worker_not_aimed_at_prod_off_platform()

    logger.info("Worker starting as %s", WORKER_ID)

    # Fail fast if KEK is bad — worker cannot process any jobs without it
    validate_kek_on_startup()
    logger.info("KEK validation passed")

    # Signal handlers for graceful shutdown — use loop.add_signal_handler
    # (the correct asyncio pattern) instead of signal.signal, which can
    # interact poorly with the event loop's signal wakeup fd.
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, SHUTDOWN.set)

    # Import healthz server
    from main_worker_healthz import start_healthz_server

    # Run all loops + healthz concurrently. sync_funding /
    # reconcile_strategies / cleanup_ack_tokens were temporarily co-located
    # here while Quantalyze was on the Vercel Hobby plan (2-cron cap); on
    # Pro they live in vercel.json again and the routes that handle them
    # (src/app/api/cron/...) thread correlation_id into compute_jobs.metadata.
    await asyncio.gather(
        dispatch_loop(WORKER_ID),
        watchdog_loop(),
        daily_enqueue_loop(),
        start_healthz_server(),
    )

    logger.info("Worker shut down cleanly")


if __name__ == "__main__":
    asyncio.run(main())
