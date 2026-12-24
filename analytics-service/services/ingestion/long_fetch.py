"""Phase 19 / BACKBONE-09 — process_key_long worker handler.

Runs the same 5-method IngestionAdapter pipeline as routers/process_key.py
(P4) but for queued (long-fetch) flows. Dispatched from
services.job_worker.dispatch when compute_jobs.kind='process_key_long'.

The handler reads compute_jobs.metadata for:
  - unified_backbone_at_claim — drain check (Pitfall 3); legacy claims FAIL
  - correlation_id, verification_id, flow_type, source, context

Writes results back to strategy_verifications via
transition_strategy_verification RPC at each pipeline step. Idempotent on
retry — if verification_id is already at status='published', returns DONE
without re-running the pipeline.

D-2 — Legacy claim handling
    Legacy claims (metadata['unified_backbone_at_claim'] != 'true', including
    missing metadata or NULL) MUST NOT re-enter the unified path. PR-B's
    operational gate requires the queue to be drained of process_key_long
    jobs before flag-flip, so this branch is reached only on operator error.
    Returning FAILED-permanent moves the row to failed_final → /admin review.

Pitfall 3 — Drain semantics
    Read `flag_at_claim` from `job.metadata['unified_backbone_at_claim']`,
    the snapshot stamped atomically at claim time by migration 104 — the
    source-of-truth for this job's path. (Phase 106: the live kill-switch
    reader is deleted and the backbone is permanent-on, so the claim stamp
    is now a constant True; the metadata read stays for stamp compatibility.)
"""
from __future__ import annotations

from typing import TYPE_CHECKING, Any, Final, cast, get_args

import sentry_sdk
import structlog

from services.closed_sets import MT5_DISABLED_DETAIL, mt5_enabled_server
from services.db import get_supabase
from services.ingestion import get_adapter
from services.ingestion.adapter import FlowType, KeySubmissionRequest, Source
from services.ingestion.serde import metrics_to_jsonb as _metrics_to_jsonb
from services.redact import scrub_freeform_string

if TYPE_CHECKING:
    from services.job_worker import DispatchResult

log = structlog.get_logger("quantalyze.analytics.long_fetch")

# F1 (P120 red-team) — sources whose returns are ledger/balance-history-backed,
# NOT fill-derived. Their adapters raise NotImplementedError from fetch_raw /
# compute_metrics BY DESIGN, so the fill steps must be skipped and the factsheet
# produced by the derive_broker_dailies tail. deribit = txn-log ledger; sfox =
# balance-history usd_value series (both feed the broker-dailies ONE-path).
#
# MT5RECON-01 (Phase 136): mt5 is ALSO ledger-backed — its returns come from the
# history_deals_get deal ledger reconstructed against account_info().equity via
# combine_mt5_deal_ledger (the THIRD combiner sibling), fed through the SAME
# broker-dailies ONE-path. Mt5Adapter.fetch_raw + compute_metrics both raise
# NotImplementedError BY DESIGN (there is no fill-based mt5 consumer — a fill path
# would reopen the BYB-02 corruption class the sfox F1 incident exposed: sfox once
# fell into the fill branch → fetch_raw NotImplementedError crashed EVERY onboard
# in prod). Admitting mt5 here routes onboard/resync to run validate + encrypt +
# the state machine and enqueue the derive_broker_dailies tail, never the fill
# steps — exactly like deribit and sfox.
_LEDGER_BACKED_SOURCES: frozenset[str] = frozenset({"deribit", "sfox", "mt5"})


# Phase 191 D-01 — the refresh-marker retraction is ONE SQL function, not a
# read-modify-write over ``compute_jobs.metadata``. These two are cross-language
# contracts: the rpc name is hand-typed in the TypeScript twin
# (``src/lib/ledger-refresh-marker.ts``) and the outcome vocabulary is the
# function's own (``supabase/schema/functions/retract_ledger_refresh_marker.sql``).
# Plan 191-09's parity test pins both ends.
RETRACT_REFRESH_MARKER_RPC: Final[str] = "retract_ledger_refresh_marker"
RETRACTION_OUTCOMES: Final[frozenset[str]] = frozenset(
    {"retracted", "done", "no_marker", "no_row"}
)


def _retract_refresh_marker_on_reuse(
    supabase: Any, job_id: Any, *, correlation_id: Any
) -> None:
    """Phase 161.1 / REUSE-01 — a user's resync may not INHERIT the D-15 refresh
    protection from a job row the enqueue dedup handed it.

    ``process_key_long`` is enqueued from exactly two places, both HTTP request
    handlers (``routers/process_key.py``), so its tail is ALWAYS a request a user
    is waiting on. If that tail enqueue deduped onto a recurring ledger refresh,
    the marker on the row has stopped describing reality and must be retracted.

    ⛔ WHY THE RETRACTION IS A WRITE TO ``metadata->>'source'`` AND NOT A NEW KEY.
    Two independent consumers read that exact expression and only that one: the
    Python guard in ``services/job_worker.py`` and, in SQL, the ``is_protected``
    predicate of ``sync_strategy_analytics_status``
    (mig 20260825150000). The SQL end cannot be taught about a new key from here,
    and it is the end that decides the publish state on every path where NO
    Python stamp runs at all — a preflight refusal, a circuit breaker, a wedged
    venue gateway, a budget timeout. Retracting the marker itself is what stands
    BOTH ends down with one write. The old value is preserved under
    ``refresh_marker_retracted`` so the row still reads as what it was, and the
    ``correlation_id`` the dedup discarded is restored so operators can join this
    job to the request it is actually serving.
    ⚠️ Both are provenance only — nothing keys on either, deliberately: a second
    thing to keep in sync with the first is the drift this phase keeps paying for.

    ⛔ The UNION of markers, not the single-key one, and here that is the SAFE
    direction rather than the F5/F7 one. Those notes narrow a PROTECTION to the
    arm that owns it; retraction is the LOUD direction, so widening it can only
    make more failures visible. A ``stitch_composite`` marker cannot reach this
    site today (``process_key_long``'s tails are ``derive_broker_dailies`` and
    ``sync_trades``), and if a future arm changes that it should be retracted too.

    ⛔ Phase 191 D-01 — THE RETRACTION IS ONE UPDATE IN SQL. It used to read
    ``metadata`` here, drop ``source`` and write the whole object back, so any key
    another writer added between the read and the write (a refusal marker, the
    claim's ``unified_backbone_at_claim``) was undone by this stale copy. It is now
    a single call to ``public.retract_ledger_refresh_marker`` (``supabase/schema/
    functions/retract_ledger_refresh_marker.sql``), which merges in the database in
    one statement and answers ``retracted``, ``done``, ``no_marker`` or ``no_row``.
    Python sends only the job id and the correlation id, so it has no stale copy to
    write back. The function never rewrites a ``done`` job: its protection was
    decided when it ran, and the ``updated_at`` trigger would falsify its finish time.
    ``no_row`` is LOUD here, as in the TypeScript twin: an error line plus one
    tagged Sentry capture (D-08), because a user's resync left protected as a
    refresh job is the very failure this helper exists to prevent.
    ⚠️ D-02, CLOSED IN SQL by Phase 211 D11 (2026-11-14) for this caller: the enqueue
    dedup used to return the existing id and discard ``p_metadata``, and this call
    ran afterwards, so there was a gap between the deduped enqueue and the
    retraction. This resync tail sends ``correlation_id`` on a marker-capable kind,
    so ``_enqueue_compute_job_internal`` now records the caller's ``p_metadata`` in
    ``compute_job_dedup_events`` and retracts the refresh marker itself, through
    ``retract_ledger_refresh_marker``, in the same call as the dedup (D11-1, D11-2,
    D11-12). This helper stays as the BACKSTOP (D11-4): on that collision it
    answers ``no_marker`` and stays silent. It is still the only retraction for a
    caller the SQL does not cover.

    Best-effort by design: a failed retraction (rpc error, non-object answer,
    unrecognised outcome) is logged as ``refresh_marker_retraction_failed`` with
    one tagged Sentry capture and never raised, so the caller does not mislabel it
    as ``enqueue_tail_failed``.
    """
    if not job_id:
        return

    try:
        res = supabase.rpc(
            RETRACT_REFRESH_MARKER_RPC,
            {"p_job_id": job_id, "p_correlation_id": correlation_id},
        ).execute()
        answer = getattr(res, "data", None)
        if not isinstance(answer, dict):
            raise RuntimeError(
                f"{RETRACT_REFRESH_MARKER_RPC} answered a non-object: {answer!r}"
            )
        outcome = answer.get("outcome")
        if outcome not in RETRACTION_OUTCOMES:
            raise RuntimeError(
                f"{RETRACT_REFRESH_MARKER_RPC} answered an unrecognised outcome: {answer!r}"
            )
    except Exception as exc:  # noqa: BLE001
        # A failed retraction leaves the inherited refresh marker on a user's job.
        # It is its own failure, named as such: the caller's ``try:`` would log it
        # as ``enqueue_tail_failed`` with no capture, though the enqueue succeeded.
        log.error(
            "process_key_long.refresh_marker_retraction_failed",
            job_id=str(job_id),
            error_type=type(exc).__name__,
            error=str(scrub_freeform_string(str(exc)))[:200],
        )
        try:
            with sentry_sdk.new_scope() as scope:
                scope.set_tag("compute_job_id", str(job_id))
                scope.set_tag("refresh_marker", "unknown")
                scope.set_tag("error_type", type(exc).__name__)
                sentry_sdk.capture_message(
                    "process_key_long.refresh_marker_retraction_failed: "
                    "the inherited refresh marker may still be on the job",
                    level="error",
                )
        except Exception as sentry_exc:  # noqa: BLE001 — never mask the enqueue
            log.warning(
                "process_key_long.refresh_marker_retraction_sentry_failed",
                error_type=type(sentry_exc).__name__,
            )
        return
    marker = answer.get("marker")

    if outcome == "retracted":
        log.warning(
            "process_key_long.refresh_marker_retracted",
            job_id=str(job_id),
            marker=marker,
        )
        return
    if outcome == "done":
        if marker:
            log.info(
                "process_key_long.refresh_marker_retraction_skipped_done",
                job_id=str(job_id),
                marker=marker,
            )
        return
    if outcome == "no_marker":
        return
    # "no_row": the only member of RETRACTION_OUTCOMES left. The function found no
    # row at all, so there is no marker or status to report.
    log.error(
        "process_key_long.refresh_marker_retraction_matched_no_row",
        job_id=str(job_id),
        marker=None,
        status=None,
    )
    # D-08 / round-2 SFH: a log line alone is not an operator signal. Pair it with
    # one tagged capture, the shape ``services/job_worker.py`` uses
    # (``new_scope`` + static message, ids as tags, no PII). Wrapped because
    # telemetry must never fail the work it observes, and this helper must not
    # raise on a Sentry failure: its caller would mislabel a successful enqueue
    # as ``enqueue_tail_failed``.
    try:
        with sentry_sdk.new_scope() as scope:
            scope.set_tag("compute_job_id", str(job_id))
            scope.set_tag("refresh_marker", "unknown")
            sentry_sdk.capture_message(
                "process_key_long.refresh_marker_retraction_matched_no_row: "
                "the job vanished before the marker could be retracted",
                level="error",
            )
    except Exception as sentry_exc:  # noqa: BLE001 — never mask the enqueue
        log.warning(
            "process_key_long.refresh_marker_retraction_sentry_failed",
            error_type=type(sentry_exc).__name__,
        )


async def run_process_key_long_job(job: dict[str, Any]) -> "DispatchResult":
    """Phase 19 / BACKBONE-09 — long-fetch worker handler.

    Returns a DispatchResult; the calling job_worker dispatch loop handles
    mark_compute_job_done / mark_compute_job_failed atomically.
    """
    # Late import to avoid circular dependency at module load time
    # (services.job_worker imports from services.ingestion when it dispatches).
    from services.job_worker import DispatchOutcome, DispatchResult

    metadata = job.get("metadata") or {}
    verification_id = metadata.get("verification_id")
    flow_type = metadata.get("flow_type")
    source = metadata.get("source")
    correlation_id = metadata.get("correlation_id", "")
    flag_at_claim = metadata.get("unified_backbone_at_claim")

    structlog.contextvars.bind_contextvars(
        correlation_id=correlation_id,
        verification_id=verification_id,
        flow_type=flow_type,
        source=source,
    )
    log.info("process_key_long.start")

    # Drain check (Pitfall 3 + D-2): legacy claims (or missing metadata) MUST
    # NOT re-enter the unified path. This is the worker-side enforcement of
    # BACKBONE-05 drain semantics.
    if flag_at_claim != "true":
        log.info("process_key_long.drain_skip", flag_at_claim=flag_at_claim)
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message=(
                f"process_key_long claimed under legacy backbone "
                f"(unified_backbone_at_claim={flag_at_claim!r}); D-2 — legacy "
                f"claims must be drained pre-PR-B; failed_final triggers "
                f"/admin review."
            ),
            error_kind="permanent",
        )

    if not verification_id or not source:
        log.error("process_key_long.bad_metadata", metadata=metadata)
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message="process_key_long: missing verification_id or source in metadata",
            error_kind="permanent",
        )

    # Narrow Any → Literal so the dataclass construction below is type-safe.
    # The metadata blob is JSON, so flow_type / source can be anything; reject
    # values outside the locked enum (CONTEXT.md L72) as permanent failures
    # instead of letting them propagate into the adapter pipeline.
    if flow_type not in get_args(FlowType) or source not in get_args(Source):
        log.error(
            "process_key_long.bad_enum",
            flow_type=flow_type,
            source=source,
        )
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message=(
                f"process_key_long: invalid flow_type={flow_type!r} or "
                f"source={source!r} (locked enum violation)"
            ),
            error_kind="permanent",
        )

    supabase = get_supabase()

    # Idempotency: if already published, return success without re-running.
    # Worker retries (transient errors) and watchdog reclaims can both land
    # back here for a verification that already finished. The transition RPC
    # would reject illegal transitions anyway, but skipping the pipeline is
    # cheaper and avoids spurious side effects (broker fetch, encryption).
    try:
        existing = (
            supabase.table("strategy_verifications")
            .select("status")
            .eq("id", verification_id)
            .maybe_single()
            .execute()
        )
        existing_data = getattr(existing, "data", None)
    except Exception as exc:  # noqa: BLE001
        log.warning("process_key_long.idempotency_check_failed", error=str(exc)[:200])
        existing_data = None

    if existing_data and existing_data.get("status") == "published":
        log.info("process_key_long.already_published_skip")
        return DispatchResult(outcome=DispatchOutcome.DONE)

    # I-perf-5 — broker-work short-circuit. If the verification has already
    # advanced past draft (validated / metrics_captured / encrypted /
    # report_queued / near-published), the validate + broker fetch +
    # metrics compute are at minimum wasted, and on metrics_captured the
    # subsequent `transition validated → metrics_captured` would RAISE
    # because metrics_captured → validated is not a legal pair in
    # migration 103. On a worker retry-after-transient-error this
    # avoids hammering the broker for trades we already have AND
    # avoids the illegal-transition crash. We still return DONE rather
    # than re-running the post-fetch tail because those side effects
    # already landed before the transient-failure checkpoint. A
    # follow-up that resumes the tail from metrics_captured belongs in
    # a separate plan.
    #
    # CT-6 (army2) — pre-fix this set was {'encrypted','report_queued'},
    # missing 'validated' and 'metrics_captured'. A retry that landed on
    # metrics_captured would re-run validate (transition validated→validated
    # raises) + broker fetch (burning quota) and then crash on the
    # transition_strategy_verification('metrics_captured' → 'validated').
    # The crash poisoned the next retry. Source of truth: status CHECK in
    # migration 093 (strategy_verifications).
    #
    # Any non-draft status short-circuits. The migration-093 status
    # vocabulary is closed: {draft, validated, metrics_captured, encrypted,
    # report_queued, published}. Published is already short-circuited by the
    # `existing_data.status == 'published'` branch above; we keep it here too
    # for symmetry against any future status value the closed-set CHECK
    # constraint may add (so the worker fails closed, not open).
    advanced_statuses = {
        "validated",
        "metrics_captured",
        "encrypted",
        "report_queued",
        "published",
    }
    if existing_data and existing_data.get("status") in advanced_statuses:
        log.info(
            "process_key_long.advanced_status_skip",
            status=existing_data.get("status"),
        )
        return DispatchResult(outcome=DispatchOutcome.DONE)

    # Build the request from the job's strategy + stored credentials.
    #
    # The /process-key long-fetch enqueue (routers/process_key.py) puts only
    # {correlation_id, verification_id, flow_type, source} in compute_jobs.metadata
    # -- it does NOT forward `context`. So BOTH queued flows (onboard and resync)
    # arrive here credential-less, and we resolve + decrypt the stored key
    # server-side: the strategy already has an api_key_id linkage. Reuses the
    # same load+decrypt the legacy sync_trades handler uses
    # (job_worker._load_strategy_and_key + services.encryption.decrypt_credentials,
    # including the key-belongs-to-strategy-owner check). Without it the adapter
    # pipeline below hit `context["api_key"]` KeyError / validated against empty
    # creds. This path never ran in prod before 2026-05-27 because resync 422'd
    # at the /process-key validator first (onboard's callers use
    # step=validate/finalize, which take the synchronous branches, not this one).
    # csv carries no broker credentials, so it is excluded.
    context = dict(metadata.get("context") or {})
    stored_key = False
    if source != "csv" and ("api_key" not in context or "api_secret" not in context):
        from services.encryption import decrypt_credentials, get_kek
        from services.job_worker import _load_strategy_and_key

        cred_strategy_id = context.get("strategy_id") or job.get("strategy_id")
        if not cred_strategy_id:
            log.error("process_key_long.no_strategy_id_for_creds", metadata=metadata)
            return DispatchResult(
                outcome=DispatchOutcome.FAILED,
                error_message=(
                    "process_key_long: missing strategy_id -- cannot resolve "
                    "stored credentials for a credential-less flow"
                ),
                error_kind="permanent",
            )
        _strategy_row, key_row, cred_err = await _load_strategy_and_key(
            supabase, cred_strategy_id
        )
        if cred_err or not key_row:
            log.error(
                "process_key_long.credential_resolution_failed",
                error=cred_err or "api key not found",
                verification_id=verification_id,
                correlation_id=correlation_id,
            )
            return DispatchResult(
                outcome=DispatchOutcome.FAILED,
                error_message=f"process_key_long: {cred_err or 'API key not found'}",
                error_kind="permanent",
            )
        api_key, api_secret, passphrase = decrypt_credentials(key_row, get_kek())
        context["api_key"] = api_key
        context["api_secret"] = api_secret
        if passphrase:
            context["passphrase"] = passphrase
        stored_key = True

    request = KeySubmissionRequest(
        flow_type=cast(FlowType, flow_type),
        source=cast(Source, source),
        context=context,
        stored_key=stored_key,
    )

    adapter = get_adapter(source)

    # P72 — Deribit returns are ledger-backed (txn-log settlement cash deltas),
    # NOT fill-derived: DeribitAdapter.compute_metrics raises NotImplementedError
    # by design. So the fill steps (fetch_raw → compute_metrics → fingerprint →
    # reconstruct_positions) cannot serve Deribit. For a ledger-backed source we
    # still run validate (the scope gate applies) + encrypt + advance the state
    # machine, but the factsheet is produced by the derive_broker_dailies ledger
    # job enqueued at the tail (the exact analogue of the perp sync_trades tail).
    #
    # F1 (P120 red-team): sFOX is ALSO ledger/balance-history-backed — its
    # returns come from the /v1/account/balance/history usd_value series via the
    # broker-dailies ONE-path. SfoxAdapter.fetch_raw + compute_metrics both raise
    # NotImplementedError BY DESIGN (there is no fill-based sfox consumer). Before
    # this fix, sfox fell into the fill branch below → fetch_raw NotImplementedError
    # crashed every onboard/resync in production, and the tail enqueued sync_trades
    # (which also re-fetches fills) instead of derive_broker_dailies. Treat sfox as
    # ledger-backed so it routes to the derive_broker_dailies tail, exactly like
    # deribit.
    is_ledger_backed = source in _LEDGER_BACKED_SOURCES

    # RED-TEAM (defense-in-depth kill-switch): mirror the derive_broker_dailies
    # mt5 gate. The DB CHECK admits 'mt5' unconditionally, so an onboard/resync
    # job enqueued BEFORE an incident rollback (MT5_ENABLED flipped off) would
    # otherwise still fire ONE live RPyC probe (adapter.validate → login) when the
    # queue drains. Fail CLOSED — permanent, no live probe — BEFORE validate, the
    # same posture the worker's derive arm and the TS/router key gates take.
    if source == "mt5" and not mt5_enabled_server():
        log.warning("process_key_long.mt5_disabled_skip")
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message=f"process_key_long: {MT5_DISABLED_DETAIL}",
            error_kind="permanent",
        )

    # 1. validate
    val = await adapter.validate(request)

    # C-1 (red-team): probe_error=True means detect_permissions() hit a
    # transient network/WAF failure and returned _FAIL_CLOSED
    # {read:T, trade:T, withdraw:T, probe_error:T}. exchange.py derives
    # read_only=False + error_code="PROBE_FAILED" from those fail-closed
    # defaults (DOGFOOD-3) — NOT from real scope evidence. Treating those as
    # a permanent scope rejection would permanently ban a legitimately
    # read-only key that happened to hit an exchange 502. Bail out early
    # with transient so the worker retries the whole probe.
    # Defensive: only inspect debug_context when it is actually a dict
    # (CSV/mock adapters may leave it None or MagicMock in tests).
    _debug = val.debug_context if isinstance(val.debug_context, dict) else {}
    _probe_error = bool(_debug.get("probe_error", False))
    if _probe_error:
        log.warning(
            "process_key_long.probe_error_transient",
            error_code=val.error_code,
            verification_id=verification_id,
            correlation_id=correlation_id,
        )
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message="validate: probe_error — transient permission-probe failure",
            error_kind="transient",
        )

    # Unified rejection gate: covers both ordinary validation failures
    # (not val.valid — e.g. AUTH_FAILED, PERMISSION_DENIED) and
    # NEW-C31-01: write-capable key scope violations that must be caught
    # BEFORE any encryption step. The read_only arm only blocks on
    # explicit False — None (CSV, scope not applicable) is not rejected.
    # The error_code arm fires even when read_only is True (IMP-2: a
    # broker that sets a scope error_code without clearing read_only=True
    # must still be rejected — see test "error_code_wins").
    _scope_rejected = (
        not val.valid
        or val.read_only is False
        or val.error_code in {"TRADE_SCOPE", "WITHDRAW_SCOPE"}
    )
    if _scope_rejected:
        # SF-2: use VALIDATION_UNEXPECTED as the fallback — it is a registered
        # WizardErrorCode (adapter.py:74) and has defined copy in wizardErrors.ts.
        # "VALIDATION_FAILED" is not registered, causing a silent blank UI state.
        # _is_unexpected_fallback tracks whether the VALIDATION_UNEXPECTED code
        # was chosen by us as a fallback (val.error_code was None → write-capable
        # key with no scope code) vs set by the adapter for a genuine unexpected
        # exception. Only the fallback case is permanent — an adapter-set
        # VALIDATION_UNEXPECTED may be a transient exchange error (M-1 fix).
        _is_unexpected_fallback = (val.error_code is None)
        _reject_code = val.error_code or "VALIDATION_UNEXPECTED"
        # SF-1 + SF-4: security-sensitive scope rejection must be observable;
        # log verification_id + correlation_id so the operator can correlate
        # this worker event with the user's submission (DispatchResult does not
        # carry tracing fields, so the log entry is the authoritative trace anchor).
        log.warning(
            "process_key_long.write_capable_key_rejected",
            reject_code=_reject_code,
            read_only=val.read_only,
            is_unexpected_fallback=_is_unexpected_fallback,
            verification_id=verification_id,
            correlation_id=correlation_id,
        )
        # SF-3: wrap the RPC call so a Supabase failure does not leave the
        # verification in limbo AND swallow the security outcome. Best-effort
        # transition: returning FAILED to the dispatcher is more important
        # than atomicity with the DB state machine.
        try:
            supabase.rpc(
                "transition_strategy_verification",
                {
                    "p_verification_id": verification_id,
                    "p_new_status": "draft",
                    "p_metadata": {
                        "errors": [
                            {
                                "code": _reject_code,
                                "human_message": val.human_message,
                            }
                        ]
                    },
                },
            ).execute()
        except Exception as _rpc_err:
            log.error(
                "process_key_long.scope_rejection_rpc_failed",
                reject_code=_reject_code,
                verification_id=verification_id,
                correlation_id=correlation_id,
                error=str(_rpc_err),
            )
        # IMP-1 (M-1 fix): VALIDATION_UNEXPECTED is permanent ONLY when it
        # is our own fallback for read_only=False + no error_code — i.e. the
        # adapter confirmed write scope but did not set an error_code. When the
        # adapter itself sets VALIDATION_UNEXPECTED (unexpected exception during
        # validate), the failure MAY be transient (e.g. ccxt.ExchangeNotAvailable
        # not in the typed exception hierarchy) and must remain retryable.
        #
        # PYAPIFIX2-02 (Phase 140.1.2): this local set is STRUCTURALLY
        # UNCOMPLETABLE and must not be grown code-by-code. csv_adapter.py mints
        # error_code from a pandera rule name (`first_rule.upper()`) — an open
        # code space no enumeration can close — and MT5 mints MT5_WRONG_SERVER /
        # MT5_MASTER_PASSWORD, neither of which any list here remembered. Both
        # are unfixable-by-retry, so both were classified transient and retried
        # 3x, each attempt serialising through the single MT5 gateway lock.
        # The correct channel is PROVENANCE: the adapter that minted the code
        # states `ValidationResult.permanent`, consulted FIRST below. The set
        # stays byte-unchanged as the fallback for adapters that state no
        # verdict (permanent=None) — in particular MISSING_SCOPE stays OMITTED,
        # the deliberate divergence from PERMANENT_VALIDATION_ERROR_CODES
        # recorded at services/exchange.py (re-pointing it is a production
        # behaviour change named in no requirement).
        permanent_codes = {
            "AUTH_FAILED", "PERMISSION_DENIED",
            "TRADE_SCOPE", "WITHDRAW_SCOPE",
        }
        if val.permanent is not None:
            # The adapter that MINTED the code is the only component that knows
            # whether it can clear, so a STATED verdict is authoritative in BOTH
            # directions — that is what makes the field tri-state rather than an
            # extra way to spell "add me to the list".
            #
            # An explicit False therefore SUPPRESSES the list, which is the
            # fail-safe direction: it can only move a rejection permanent ->
            # transient (retry next attempt), never transient -> permanent
            # (failed_final, a user locked out of a key that works). That is the
            # same omission polarity cron.py's CREDENTIAL_REJECTION_CODES has and
            # the one this programme unifies toward. Cost of a wrong False is
            # bounded by max_attempts; cost of a wrong permanent is a support
            # ticket.
            #
            # `is not None` (identity, not truthiness) so None — "no verdict",
            # every adapter but MT5 today — still falls through to the list logic
            # below completely unchanged. No adapter states False at HEAD, so
            # this branch is behaviour-identical to `val.permanent is True` for
            # every code path in production today.
            _is_permanent = val.permanent
        else:
            _is_permanent = (
                _reject_code in permanent_codes
                or (
                    _reject_code == "VALIDATION_UNEXPECTED"
                    and _is_unexpected_fallback
                )
            )
        return DispatchResult(
            outcome=DispatchOutcome.FAILED,
            error_message=f"validate failed: {_reject_code}",
            error_kind="permanent" if _is_permanent else "transient",
        )

    if stored_key and val.read_only is None:
        # The venue's permission answer could not be read. The stored key is kept
        # (services/exchange.py, `stored_key`), but its rights are unverified.
        log.warning(
            "process_key_long.stored_key_rights_not_verified",
            source=source,
            verification_id=verification_id,
            correlation_id=correlation_id,
        )

    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "validated",
            "p_metadata": {},
        },
    ).execute()

    # 2. fetch_raw — the long-fetch step (multi-year backfill)
    # 3. compute_metrics
    #
    # Skipped entirely for a ledger-backed source: fetch_raw would hit the
    # fills endpoint and compute_metrics raises by design. metrics_captured is
    # still emitted (empty metadata) so the state machine advances and the
    # wizard poller sees forward progress.
    if is_ledger_backed:
        trades = None
        metrics = None
        supabase.rpc(
            "transition_strategy_verification",
            {
                "p_verification_id": verification_id,
                "p_new_status": "metrics_captured",
                "p_metadata": {},
            },
        ).execute()
    else:
        trades = await adapter.fetch_raw(context)
        metrics = adapter.compute_metrics(trades)
        supabase.rpc(
            "transition_strategy_verification",
            {
                "p_verification_id": verification_id,
                "p_new_status": "metrics_captured",
                "p_metadata": {"metrics_snapshot": _metrics_to_jsonb(metrics)},
            },
        ).execute()

    # 3.5 The status step only; no credential copy is stored (Phase 305). Nothing read it, and a
    # copy written here could outlive a key replaced or erased while this job ran.
    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "encrypted",
            "p_metadata": {},
        },
    ).execute()

    # 4. compute_fingerprint + persist
    #
    # Skipped for a ledger-backed source: the fingerprint is fill-derived, so
    # Deribit is deferred out of similarity matching until a follow-up (P72
    # accepted risk 4). The state machine still advances to report_queued.
    if not is_ledger_backed:
        # Invariant: the fill branch above assigns trades + metrics whenever
        # is_ledger_backed is False (they are only None on the ledger path).
        assert trades is not None and metrics is not None
        fp = adapter.compute_fingerprint(trades, metrics)
        strategy_id = context.get("strategy_id") or job.get("strategy_id")
        if strategy_id:
            try:
                supabase.table("strategies").update(
                    {"fingerprint": fp.to_jsonb()}
                ).eq("id", strategy_id).execute()
            except Exception as exc:  # noqa: BLE001
                # Fingerprint persistence is best-effort — a failure here doesn't
                # block the rest of the pipeline. The state machine still advances
                # and the row can be re-fingerprinted via a follow-up job.
                log.warning(
                    "process_key_long.fingerprint_persist_failed",
                    error=str(exc)[:200],
                )

    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "report_queued",
            "p_metadata": {},
        },
    ).execute()

    # 5. (removed 2026-09-24) This step used to await
    # adapter.reconstruct_positions(trades) and discard the result. Nothing
    # persisted it, and each call logged "equity understated" for every open
    # position without a mark price, which misreported a diagnostic as a data
    # defect. Positions are derived where they are used (the equity curve and
    # services/position_reconstruction.py), not here.

    # Final transition
    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "published",
            "p_metadata": {},
        },
    ).execute()

    # Produce the verified factsheet the wizard waits on. This handler advances
    # the strategy_verifications state machine and captures a metrics_snapshot,
    # but it does NOT write `strategy_analytics` -- which is exactly what the
    # wizard's SyncPreviewStep polls (`computation_status='complete'`). Enqueue
    # the proven tail job: it persists the return series and auto-chains to the
    # analytics compute, which writes strategy_analytics; the dispatch loop's
    # sync_strategy_analytics_status bridge then flips computation_status to
    # 'complete'.
    #
    # - Fill-based sources (okx/binance/bybit): enqueue `sync_trades` — it
    #   persists trades and auto-chains to compute_analytics.
    # - Ledger-backed source (deribit): enqueue `derive_broker_dailies`
    #   (strategy-mode, p_strategy_id) — it crawls the txn-log ledger, asserts
    #   completeness (fails loud if partial), upserts csv_daily_returns and
    #   auto-chains to compute_analytics_from_csv.
    # CSV has no broker fills, so it is excluded (csv analytics run via
    # compute_analytics_from_csv on the synchronous path).
    #
    # FOLLOW-UP (noted in QUEUED-PATH-COMPLETION-PLAN.md): sync_trades re-fetches
    # from the broker, duplicating this handler's fetch_raw above. The redundant
    # in-handler fetch should be retired once the delegate path is E2E-verified
    # and the verification-state-machine consumers are mapped; kept additive
    # here to avoid changing the published/fingerprint behavior other code reads.
    analytics_strategy_id = context.get("strategy_id") or job.get("strategy_id")
    if source != "csv" and analytics_strategy_id:
        # Best-effort, mirroring run_sync_trades_job's follow-on compute_analytics
        # enqueue (which is also wrapped). The verification is already 'published',
        # so a worker retry short-circuits on that status (idempotency check above)
        # and would NOT re-run this tail — therefore we must NOT let an enqueue
        # blip crash the handler. Log loudly instead; strategy_analytics can be
        # recomputed via a manual re-sync if this rare path is hit.
        #
        # D-15: the topology read and the unpack live INSIDE this try:, not above
        # it. They are the same class of failure as an enqueue blip — a future
        # edit that widens the chain entry (a third tail) would otherwise raise
        # ValueError out of the handler, and because the verification is already
        # 'published' the retry short-circuits and NEVER re-reaches this block:
        # the strategy stays published with no analytics chain and no recorded
        # failure. Pinned by tests/test_long_fetch_follow_on_guard.py.
        tail_kind: str | None = None
        try:
            # JOB-03: read the canonical chain topology instead of inline
            # literals, so the reaper-threshold oracle can never be pinned to a
            # stale copy of these edges. Late import mirrors the DispatchResult
            # import above — services.job_worker imports services.ingestion when
            # it dispatches, so a module-level import here would close the cycle.
            from services.job_worker import JOB_CHAIN_FOLLOW_ON

            # Tuple order is (ledger-backed tail, trade-backed tail).
            ledger_tail, trade_tail = JOB_CHAIN_FOLLOW_ON["process_key_long"]
            tail_kind = ledger_tail if is_ledger_backed else trade_tail
            tail_job_id = supabase.rpc(
                "enqueue_compute_job",
                {
                    "p_strategy_id": analytics_strategy_id,
                    "p_kind": tail_kind,
                    "p_metadata": {"correlation_id": correlation_id},
                },
            ).execute().data
            log.info(
                "process_key_long.enqueued_tail",
                tail_kind=tail_kind,
                strategy_id=analytics_strategy_id,
            )
            # ⛔ Phase 161.1 / REUSE-01. THIS ENQUEUE MAY NOT HAVE CREATED A JOB.
            # `_enqueue_compute_job_internal` dedupes on (target, kind) over the
            # in-flight statuses and RETURNS the existing id — `p_metadata` is
            # discarded, there is no merge arm (mig 20260716090000:229-262,
            # MEASURED against that body). If a recurring ledger refresh already
            # holds the tail's (strategy, kind), this user resync is now SERVED BY
            # A JOB CARRYING THE D-15 REFRESH MARKER — a protection that exists
            # for background work nobody is watching, silently inherited by a
            # request someone is watching. Retract it.
            # ⭐ Phase 211 D11 (2026-11-14): since D11 the database records this
            # call's metadata in `compute_job_dedup_events` and retracts the marker
            # in SQL, in the same call as the dedup (D11-1, D11-2). The call below
            # is the BACKSTOP (D11-4). "There is no merge arm" above stays true:
            # no caller key is merged into the job row (D11-3).
            _retract_refresh_marker_on_reuse(
                supabase, tail_job_id, correlation_id=correlation_id
            )
        except Exception as exc:  # noqa: BLE001
            log.error(
                "process_key_long.enqueue_tail_failed",
                tail_kind=tail_kind,
                error=str(exc)[:200],
                strategy_id=analytics_strategy_id,
                verification_id=verification_id,
            )

    log.info("process_key_long.complete")
    return DispatchResult(outcome=DispatchOutcome.DONE)
