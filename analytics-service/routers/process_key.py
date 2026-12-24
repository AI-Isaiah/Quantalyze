"""Phase 19 / BACKBONE-01 — unified key-submission RPC.

Wraps the IngestionAdapter Protocol (BACKBONE-02) and the
strategy_verifications state-machine RPC (BACKBONE-03 / migration 103).
Auth via INTERNAL_API_TOKEN (constant-time compare; mirrors
routers/internal.py:117).

Two execution modes
-------------------
  - SYNCHRONOUS (default for csv flow_type, teaser, internal_report):
    Runs the full 5-method pipeline inline, returns a VerificationResult-
    shaped dict.
  - QUEUED (for resync + onboard):
    Returns ``{queued, correlation_id, verification_id}`` synchronously;
    enqueues a process_key_long compute_job; the worker (P6) writes the
    result back to strategy_verifications. See BACKBONE-09 / P6.

NOTE — DO NOT add ``from __future__ import annotations`` to this module.
FastAPI 0.115.x (pinned in requirements.txt) inspects ``param.annotation``
(the raw, source-form annotation) to decide body-vs-query for a route
parameter. Under PEP-563 stringification, the BaseModel-typed ``body``
parameter becomes the string ``"_ProcessKeyBody"`` and FastAPI falls
back to treating it as a query parameter — every JSON-body POST then
422s with ``loc:["query","body"], "Field required"``. The Annotated
``Body()`` marker survives PEP-563 in newer fastapi but not in the
pinned version. Until fastapi is bumped (separate PR), this module
must keep annotations evaluated at function-definition time.
"""

import asyncio
import contextvars
import dataclasses
import os
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Annotated, Any

import httpx
import sentry_sdk
import structlog
from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse
from postgrest.exceptions import APIError
from pydantic import BaseModel, ValidationInfo, field_validator, model_validator

from services import exchange as exchange_svc
from services import ops_alert
from services.basis_series import derive_basis_series
from services.csv_fault import shown_value
from services.db import _is_gateway_timeout, db_read_with_retry, get_supabase, one, rows
from services.ingestion import get_adapter
from services.ingestion.adapter import FlowType, KeySubmissionRequest, Source, Trade
from services.ingestion.serde import metrics_to_jsonb as _metrics_to_jsonb
from services.closed_sets import CRYPTO_VENUES as _CRYPTO_VENUES
from services.closed_sets import sfox_enabled_server
from services.closed_sets import mt5_enabled_server
from services.job_worker import CLAIMABLE_STATUSES, JOB_CHAIN_FOLLOW_ON
from services.metrics import periods_per_year_for_asset_class
# WIZFORM-ABANDON / D-40 — imported from the module that OWNS it
# (`services.mt5_client`, a leaf whose only in-tree import is `services.redact`),
# never through a re-export: a name reached through a re-export is a DIFFERENT
# binding and an `except` on it would still be a class match, but the import edge
# would be one nobody can reason about. Two `adapter.validate` call sites below
# had no enclosing try at all before this phase.
from services.mt5_client import Mt5SessionAbandoned
# Phase 230 (MT5D-02) — the cross-process lease can fail closed at entry
# (`Mt5TerminalLeaseUnavailableError`, a subclass of `Mt5TerminalBusyError`). Both are
# plain `Exception`s from the leaf `services.mt5_concurrency`, caught beside the
# abandoned-session arm at both validate sites below.
from services.mt5_concurrency import Mt5TerminalBusyError
from services.rate_limit import (
    anon_aggregate_key,
    anon_bucket_key,
    classify_tenant_claim,
    csv_bucket_key,
    limiter,
    platform_ceiling_key,
    tenant_rate_limit_key,
)
from services.teaser_anchor import TEASER_ANCHOR_STRATEGY_ID

if TYPE_CHECKING:
    import pandas as pd

router = APIRouter(prefix="/process-key", tags=["process-key"])
log = structlog.get_logger("quantalyze.analytics.process_key")

# CT-8 (army2) — module-level strong-reference set for the I-perf-3
# fire-and-forget audit tasks. Per CPython docs, asyncio.create_task()
# only holds a WEAK reference to the returned Task; if the caller
# discards the reference and there are no other strong refs, the GC
# may collect the Task mid-flight and raise
#   RuntimeError: Task was destroyed but it is pending!
# losing the audit row silently. Holding a strong ref in this set —
# combined with task.add_done_callback(_audit_tasks.discard) — keeps
# the Task alive until completion and self-cleans on success.
_audit_tasks: set[asyncio.Task[None]] = set()

#: When this process last alerted on a failed audit write (Phase 306).
_audit_alert_at: float | None = None


async def _alert_audit_write_failed(error_class: str) -> None:
    """One founder alert an hour: without these rows the error-rate alerts count nothing."""
    global _audit_alert_at  # noqa: PLW0603
    now = time.monotonic()
    if _audit_alert_at is not None and now - _audit_alert_at < 3600:
        return
    _audit_alert_at = now
    # In an empty context: Sentry would add this request's body and headers to the event.
    # `every_event`: the hour is counted here, where a suppressed call logs no ERROR line,
    # which would be a Sentry event of its own.
    await asyncio.create_task(
        ops_alert.page(
            "process_key_audit",
            "write_failed",
            detail=f"error_class={error_class}",
            every_event=True,
        ),
        context=contextvars.Context(),
    )


# ---------------------------------------------------------------------------
# Rate limiting (PYAPI-02 — RESEARCH Q1.2, mechanisms (a) + (c) + (d))
# ---------------------------------------------------------------------------
#
# API-5 keyed this route on a hash of the bearer token, which was the strongest
# identity available at the time: `X-User-Id` is unsigned client-controlled
# input, so composing it in let a caller mint a fresh bucket per request (the
# PR#241 bypass). But the bearer is a SINGLE SHARED platform token, so "one
# bucket per calling service" is in practice ONE 100/hour bucket for the entire
# platform — and Vercel caps the anonymous teaser at 10 req/60s per IP, i.e.
# 600/hour, so one anonymous IP drained the whole platform's window in about ten
# minutes (RESEARCH G-16 / X-3 / C-09).
#
# X-Tenant-Claim is the signed identity surface API-5's docstring was waiting
# for. The verification half lives in services/rate_limit.py so PYAPI-03 can
# re-key its nine IP-keyed routes onto the same mechanism instead of copying it.

#: Per-tenant window. Unchanged from the pre-fix number — what changes is that
#: it is now PER TENANT rather than per platform.
_PROCESS_KEY_TENANT_LIMIT = "100/hour"

#: The public teaser's shared window. Deliberately BELOW a tenant's (OPEN-3's
#: technical recommendation; founder-retunable): anonymous traffic is the
#: untrusted half and must not be able to consume a paying tenant's worth of
#: capacity. It is also the arm with the least recourse — an anonymous visitor
#: cannot be contacted, rate-limited by account, or billed.
_PROCESS_KEY_ANON_LIMIT = "30/hour"

#: The anonymous AGGREGATE: every anonymous visitor together, across all per-IP
#: pseudonyms and the legacy shared bucket. 40% of the 500/hour ceiling, so six
#: IPs at their full 30/hour are needed to exhaust it and at least 300/hour of the
#: ceiling is always left for everyone else. It bounds rotation too: however many
#: pseudonyms an attacker mints (IPv6 or XFF rotation), total anonymous work is
#: capped here. Founder-retunable (CONTEXT RLIM-01 discretion resolution).
_PROCESS_KEY_ANON_AGGREGATE_LIMIT = "200/hour"

#: The CSV-scoped per-user window (Phase 240 RLIM-02): a signed-in user's CSV
#: validations, carried by the signed ``csv:<uuid>`` claim, get their own bucket
#: apart from the user's onboard and resync window. The edge is an Upstash sliding
#: window of 20 per 60 s, so one exact 60 s span can hold up to two edge buckets
#: (40), and the upstream hit trails the edge check by up to the seam budget, so a
#: third bucket's worth covers latency. It is sized at three times the edge's
#: per-window cap so latency between the edge check and the upstream hit cannot push
#: an admitted user over it. That is a reading of the documented algorithm, not an
#: Upstash run, and it is not airtight. Founder-ruled 2026-11-24 (CONTEXT RLIM-02).
_PROCESS_KEY_CSV_LIMIT = "60/minute"

#: The stacked backstop, keyed on the credential hash. Post-PYAPI-04 every
#: admitted caller presents the same INTERNAL_API_TOKEN, so this is one
#: platform-wide bucket — 5x the 100/hour the whole platform shared before this
#: phase, and the only thing standing between N tenants each inside their own
#: window and a collectively buried service.
#:
#: CSV-SCOPED TRAFFIC IS EXEMPT (Phase 240 RLIM-02, ``exempt_when`` on the ceiling
#: decorator below). The edge admits 20 CSV validations per 60 s per user, which is
#: 1,200/hour for ONE user against a 500/hour ceiling, so only an exemption keeps
#: "a CSV user inside the edge limit is never refused upstream" true. What still
#: bounds CSV traffic: the per-user edge limit, authentication, the request body
#: cap, the row cap and the per-user 60/minute csv tier. The trade-off is that the
#: ceiling no longer backstops CSV traffic in aggregate (founder-ruled, recorded in
#: the CHANGELOG). Only a STRICT csv claim is exempt; see
#: ``_process_key_is_csv_scoped``.
_PROCESS_KEY_CEILING_LIMIT = "500/hour"


def _process_key_rate_limit_key(request: Request) -> str:
    """Per-identity limiter key for /process-key. See services/rate_limit.py.

    Returns ``process_key:t:<user_id>`` for a valid tenant claim,
    ``process_key:anon`` for the public teaser, ``process_key:csv:<uuid>`` for a
    CSV-scoped claim (RLIM-02), and
    ``process_key:unverified:<credential-hash>`` (plus a WARN) when the claim is
    absent, malformed, expired or forged. NEVER raises — RESEARCH G-8.
    """
    return tenant_rate_limit_key(request, "process_key")


def _process_key_ceiling_key(request: Request) -> str:
    """Stacked platform-ceiling key for /process-key. NEVER raises."""
    return platform_ceiling_key(request, "process_key")


def _process_key_anon_aggregate_limit() -> str:
    """The anonymous aggregate window, as a callable provider.

    It declares NO parameter on purpose: a provider that declares ``key`` makes
    slowapi run the key function for every request, exempt or not, so tenant
    traffic would pay for a key function it never uses. It is a provider rather
    than a literal because static string limits ALWAYS evaluate before callable
    ones, which would put the aggregate ahead of the per-identity limit and let a
    refused anonymous call spend an aggregate token.
    """
    return _PROCESS_KEY_ANON_AGGREGATE_LIMIT


def _process_key_anon_aggregate_key(request: Request) -> str:
    """The one anonymous-aggregate bucket key. Never empty, never raises.

    An empty key makes slowapi log an ERROR per request and skip the limit, so the
    exemption for non-anonymous traffic is ``exempt_when``, never an empty key.
    """
    return anon_aggregate_key("process_key")


def _process_key_not_anonymous(request: Request) -> bool:
    """``exempt_when`` for the aggregate: True when the caller is NOT anonymous.

    Tenant and unverified traffic never spends an aggregate slot. Never raises: an
    ``exempt_when`` that raises becomes a bodyless 500, and one that defaulted to
    exempt would skip the limit on a fault. On a fault it answers False (not
    exempt), so a fault refuses rather than skips (G-8).
    """
    try:
        return classify_tenant_claim(request).kind not in ("anon", "anon_ip")
    except Exception:
        log.error("process_key.aggregate_exemption_degraded", exc_info=True)
        return False


def _process_key_is_csv_scoped(request: Request) -> bool:
    """``exempt_when`` for the platform ceiling: True only for a STRICT csv claim.

    The kind comes from the one classifier, which fullmatches ``csv:`` plus a
    canonical lowercase uuid over the HMAC-verified payload; a malformed ``csv:``
    payload is a plain tenant there and is NOT exempt. The scope is never read from
    an unsigned header or the body. Never raises: an ``exempt_when`` that raises
    becomes a bodyless 500, and one that defaulted to exempt would skip the ceiling
    on a fault. On a fault it answers False (not exempt), so a fault refuses rather
    than skips (G-8).
    """
    try:
        return classify_tenant_claim(request).kind == "csv"
    except Exception:
        log.error("process_key.ceiling_exemption_degraded", exc_info=True)
        return False


def _process_key_limit_for(key: str) -> str:
    """Size the per-identity window from the bucket the key function chose.

    slowapi supports a CALLABLE limit provider and passes it the key function's
    output when the provider declares a parameter named ``key``
    (``slowapi/wrappers.py`` ``LimitGroup.__iter__``). That is what lets one
    decorator serve two different sizes. (slowapi 0.1.10 does pass the request to
    a one-parameter ``exempt_when`` callable, which the aggregate limit below
    uses; a key-sized provider is still the simpler fit for a per-bucket size.)
    """
    anon_key = anon_bucket_key("process_key")
    if key == anon_key or key.startswith(anon_key + ":"):
        return _PROCESS_KEY_ANON_LIMIT
    # ``process_key:csv:`` is disjoint from ``process_key:t:``, so a tenant id can
    # never be sized as a csv bucket.
    if key.startswith(csv_bucket_key("process_key", "")):
        return _PROCESS_KEY_CSV_LIMIT
    return _PROCESS_KEY_TENANT_LIMIT


def _process_key_ceiling_limit_for(key: str) -> str:
    """The ceiling, as a callable provider so it is read per-request.

    Same size for every bucket; a provider rather than a literal so the two
    stacked limits are configured the same way and either can be exercised in a
    test without a five-hundred-request loop.
    """
    return _PROCESS_KEY_CEILING_LIMIT


# ---------------------------------------------------------------------------
# Request body
# ---------------------------------------------------------------------------


class _ProcessKeyBody(BaseModel):
    # FlowType / Source are the canonical Literal aliases shared with
    # services.ingestion.adapter.KeySubmissionRequest. Reusing them (rather
    # than a local regex pattern) keeps this body in lockstep with the adapter
    # contract and lets the values pass straight into KeySubmissionRequest
    # without a cast. Pydantic validates a Literal field by membership — the
    # same accept/reject set the prior `Field(pattern=...)` enforced.
    flow_type: FlowType
    source: Source
    context: dict[str, Any]

    # H-11 — per-flow_type source whitelist. Without this, a malicious caller
    # can send flow_type='teaser', source='csv' which routes to the CSV
    # adapter whose fetch_raw expects raw_bytes context — producing 500 +
    # traceback noise that consumes the cron's error budget and triggers
    # auto-rollback (DoS).
    #
    # P72 — `deribit` is admitted to `onboard` and `resync` ONLY (not
    # `teaser`/`internal_report`/`csv`). Deribit returns are ledger-backed and
    # its fill-based `compute_metrics` raises NotImplementedError by design, so
    # the synchronous teaser preview cannot serve it; the async onboard/resync
    # flows route Deribit through the broker-dailies ledger path
    # (run_process_key_long_job → derive_broker_dailies) instead.
    #
    # SFOX-05 — `sfox` is admitted to `onboard`/`resync` ONLY, for the SAME
    # reason: SfoxAdapter.compute_metrics/fetch_raw fail loud by design (returns
    # come from the balance-history usd_value series via the sfox broker-dailies
    # branch, NOT fills), so the synchronous teaser/internal_report/csv preview
    # cannot serve it. Admitting it here kills the phase-119 F2 422-on-source; the
    # async flows route sfox through run_process_key_long_job → derive_broker_dailies.
    #
    # MT5RECON-01 — `mt5` is admitted to `onboard`/`resync` ONLY, for the SAME
    # reason (Mt5Adapter.compute_metrics/fetch_raw fail loud by design; returns
    # come from the history_deals_get deal ledger via the mt5 broker-dailies
    # branch, NOT fills). It rides the SAME long-fetch tail and stays fully
    # founder-gated behind mt5_enabled_server until go-live.
    @field_validator("source")
    @classmethod
    def _validate_source_per_flow(cls, source: Source, info: ValidationInfo) -> Source:
        flow_type = info.data.get("flow_type")
        if flow_type is None:
            # If flow_type is absent or already invalid, let its own
            # validator surface the error rather than masking it here.
            return source
        # F2 (Phase 122 — STRUCTURAL worker gate): sFOX is founder-gated until
        # go-live. Fail CLOSED at the wire boundary — a sfox onboard/resync body
        # is REJECTED (422) BEFORE any compute_job is enqueued or any live
        # balance-history crawl runs, until SFOX_ENABLED=true is set on the
        # worker (lockstep with the Vercel server env — 121/122 runbook). Never a
        # live probe, never a false-verified draft. ccxt sources are unaffected.
        if source == "sfox" and not sfox_enabled_server():
            raise ValueError(
                "SFOX-F2: sFOX integration is not yet available "
                "(SFOX_ENABLED is off)."
            )
        # MT5RECON-01 (Phase 136 — the go-dark gate, verbatim mirror of the sfox
        # F2 seam above): mt5 is founder-gated until go-live (Phase 139). Fail
        # CLOSED at the wire boundary — an mt5 onboard/resync body is REJECTED
        # (422) BEFORE any compute_job is enqueued or any live RPyC deal read runs,
        # until MT5_ENABLED=true is set on the worker (lockstep with the Vercel
        # server env — the 135/139 runbook). Never a live probe, never a
        # false-verified draft. ccxt/deribit/sfox sources are unaffected.
        if source == "mt5" and not mt5_enabled_server():
            raise ValueError(
                "MT5-F2: MT5 integration is not yet available "
                "(MT5_ENABLED is off)."
            )
        valid: dict[str, set[str]] = {
            "teaser": {"okx", "binance", "bybit"},
            "onboard": {"okx", "binance", "bybit", "deribit", "sfox", "mt5"},
            "internal_report": {"okx", "binance", "bybit"},
            "resync": {"okx", "binance", "bybit", "deribit", "sfox", "mt5"},
            "csv": {"csv"},
        }
        allowed = valid.get(flow_type, set())
        if source not in allowed:
            raise ValueError(
                f"H-11: source={source!r} not allowed for flow_type={flow_type!r}; "
                f"allowed={sorted(allowed)}"
            )
        return source

    # I-API2 — per-flow_type required-keys assertion. Pre-fix, missing
    # context fields surfaced deep inside the adapter as KeyError 500s;
    # this model_validator surfaces them as a clean 422 at the wire
    # boundary. Validate-only flows (step='validate') skip the credential
    # / file-bytes assertion because those keys are still being collected
    # by the wizard step.
    @model_validator(mode="after")
    def _validate_per_flow_required_keys(self) -> "_ProcessKeyBody":
        ctx = self.context or {}
        step = ctx.get("step")

        # Validate-only and finalize-step flows have their own pre-strategy
        # branches in the route handler; skip the credential / file-bytes
        # assertion here so those branches can run.
        if step in {"validate", "finalize"}:
            return self

        # resync is excluded: it re-syncs an EXISTING strategy whose api_key is
        # already stored (api_key_id linkage), so the worker resolves
        # credentials server-side from the stored key — the /api/keys/sync body
        # carries no api_key/api_secret and no step. Pre-fix resync sat in this
        # set, so that credential-less body 422'd before any compute_job was
        # enqueued and the wizard "Verify data" step surfaced SYNC_FAILED with
        # zero analytics written. teaser (synchronous, reads creds from context
        # below) and onboard (may be a first-time connect; its callers pass
        # step=validate/finalize which is skipped above) still require creds.
        if self.flow_type in {"teaser", "onboard"}:
            missing = [k for k in ("api_key", "api_secret") if k not in ctx]
            if missing:
                raise ValueError(
                    f"flow_type={self.flow_type!r} requires context keys "
                    f"{missing!r}"
                )
        elif self.flow_type == "csv":
            # CSV needs raw_bytes_base64 (canonical) OR raw_bytes (legacy)
            # AND fmt AND wizard_session_id. internal_report has its own
            # set; keeping the strict check for csv only here keeps the
            # validator low-risk and tightly scoped.
            if "fmt" not in ctx:
                raise ValueError("flow_type='csv' requires context.fmt")
            if "wizard_session_id" not in ctx:
                raise ValueError(
                    "flow_type='csv' requires context.wizard_session_id"
                )
            if (
                "raw_bytes_base64" not in ctx
                and "raw_bytes" not in ctx
            ):
                raise ValueError(
                    "flow_type='csv' requires context.raw_bytes_base64 "
                    "(canonical) or context.raw_bytes (legacy)"
                )
        return self


# ---------------------------------------------------------------------------
# Auth (mirrors routers/internal.py:104-118)
# ---------------------------------------------------------------------------


def _verify_internal_token(request: Request) -> None:
    """Constant-time compare on Authorization header.

    Mirrors routers/internal.py:117 verbatim. The X-Internal-Token header
    is the wire shape used by the existing /internal/* surface, but the
    Phase 19 thin adapters (P5) post `Authorization: Bearer ${token}`
    (the standard idiom for cross-service calls between Vercel and
    Railway). We accept both shapes — the bearer form for the new
    callers and a bare token for any internal call that piggybacks on
    this seam — but always run the compare via secrets.compare_digest.
    """
    expected = os.getenv("INTERNAL_API_TOKEN")
    if not expected:
        log.error("INTERNAL_API_TOKEN not set", path="/process-key")
        raise HTTPException(
            status_code=403, detail="Internal API not configured"
        )
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        provided = auth[len("Bearer ") :]
    else:
        provided = auth
    if not secrets.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Forbidden")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


# PYAPI-10 (C-22, Phase 140.1) — the ONE discriminator on this route's 200
# surface. Two rules, and they hold for EVERY 200 `/process-key` can emit:
#
#   1. `ok` is present and is a JSON boolean.
#   2. when `ok` is false, `code` is a non-empty string.
#
# Before this, three of the then-six 200 shapes carried no discriminator at all
# and consumers classified replies by sniffing which fields happened to be
# present. The shapes, by behaviour: WIZARD_DUPLICATE (`_wizard_duplicate_reply`,
# TWO emitters), `queued:true`, validate-only success, csv-finalize success
# (branch deleted in Phase 145 — the route finalizes via the folded RPC now),
# synchronous success, and this envelope. `job_state` (PYAPI-09) rides the
# duplicate shape rather than existing as a parallel discriminator.
#
# This envelope is the route's OWN vocabulary (Phase 17 DESIGN-05: top-level
# `ok`/`code`/`human_message`, read directly off the body by the wizard's error
# renderer). It is deliberately NOT `services/error_contract.py`'s PYAPI-05
# envelope, which nests under `body.detail` and exists for the 5xx-capable seam
# routes — `/process-key` has zero explicit 5xx sites (STATUS_CONTRACT.md S-22).
# One route, one envelope: never a second parallel one.
# PYAPIFIX-02 (Phase 140.1.1) — the error codes THIS ROUTE mints itself, as
# opposed to the codes a venue probe produced. They are terminal by
# construction: no retry of an identical request changes the verdict (a caller
# does not become the owner of someone else's strategy by asking twice). They
# are enumerated so the probe-code derivation below cannot reach them.
#
# The two universes fail safe in OPPOSITE directions, which is why both are
# named rather than one blanket default: an unknown VENUE code must default
# RECOVERABLE (retry and succeed, rather than "go rotate credentials that were
# never broken"), while an unknown code from OUR OWN vocabulary must default
# TERMINAL. `_envelope_error` cannot tell the universes apart from the string,
# so the caller may also STATE the verdict outright — the 424 arm does.
#
# "VALIDATION_UNEXPECTED" sits here because the code string alone cannot say
# whether it was OUR fallback (a confirmed write-capable key with no scope code
# — permanent) or adapter-set (an unexpected exception during validate — may be
# transient). Terminal is the safe default; the 424 arm, the only place an
# adapter-set one can land, passes recoverable=True explicitly.
_ROUTE_TERMINAL_ERROR_CODES = frozenset(
    {
        "UNKNOWN",
        "CSV_FINALIZE_FAILED",
        "MISSING_STRATEGY_ID",
        "STRATEGY_NOT_OWNED",
        "STRATEGY_HAS_NO_KEY",
        "STRATEGY_USES_UPLOADED_FILE",
        "VALIDATION_UNEXPECTED",
    }
)

# 161-03 / WIZERR-13 — THE PER-ROW BREAKDOWN'S DATA HALF, AND THE PROJECTION
# THAT KEEPS IT SAFE.
#
# `CsvValidationEnvelope.tsx` has always read `debug_context.pandera_errors`
# and this route never wrote the key: `_envelope_error` rebuilt `debug_context`
# from the verification id alone, so every submit-path CSV rejection rendered a
# headline with nothing beneath it. The upload path never had the problem —
# `routers/csv.py` returns `validate_csv`'s envelope whole and `CsvUploadStep`
# maps its `errors` onto `pandera_errors` client-side. This closes the gap at
# the producer so BOTH paths render identically with zero client edits.
#
# ⛔ A PROJECTION, NEVER A PASSTHROUGH, AND THAT IS THE SECURITY PROPERTY.
# `csv_validator` emits exactly {rule, row, message} today and takes deliberate
# care never to include `failure_case` (the raw failing cell — untrusted CSV
# content that can carry PII). Forwarding `val.debug_context["violations"]` by
# reference would make that discipline a promise held in ANOTHER file: the day
# a producer adds a fourth key, it crosses the wire and lands in
# strategy_verifications metadata silently. Naming the three keys here means an
# added key is dropped by construction rather than by remembering.
#
# 170.1-01 / D-10 — `column` joins the whitelist: the SCHEMA's column name (never
# a cell or a header from the file), forwarded only when it is a non-empty str of
# at most `_MAX_FORWARDED_COLUMN_LEN` characters. `failure_case` stays out.
_FORWARDED_ROW_KEYS = ("rule", "row", "message", "column", "value")
_MAX_FORWARDED_COLUMN_LEN = 128


def _forwarded_pandera_rows(source_debug_context: Any) -> list[dict[str, Any]]:
    """Project an adapter's per-row CSV errors into the wizard's wire shape.

    Reads `debug_context["violations"]` — where `services/ingestion/
    csv_adapter.py` puts `validate_csv`'s `errors` list — and returns
    `{rule, row, message}` rows. Defensive about every reading: an adapter with
    no debug context, a non-list `violations`, or a non-dict member yields an
    empty list rather than raising, because a malformed upstream payload must
    not turn a 403 verdict into a 500.
    """
    if not isinstance(source_debug_context, dict):
        return []
    raw = source_debug_context.get("violations")
    if not isinstance(raw, list):
        return []
    rows: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        row_raw = item.get("row")
        projected: dict[str, Any] = {
            "rule": str(item.get("rule", "unknown")),
            # A row index that did not come back is reported as 0 — the
            # same "no row" sentinel `csv_validator` already uses for a
            # dataframe-level failure. Never invented, never omitted.
            "row": row_raw if isinstance(row_raw, int) and not isinstance(row_raw, bool) else 0,
            "message": str(item.get("message", "")),
        }
        column_raw = item.get("column")
        if (
            isinstance(column_raw, str)
            and column_raw.strip()
            and len(column_raw) <= _MAX_FORWARDED_COLUMN_LEN
        ):
            projected["column"] = column_raw
        # Phase 315: the refused value, only in the shape `shown_value` lets out.
        value_raw = item.get("value")
        if isinstance(value_raw, str) and shown_value(value_raw) == value_raw:
            projected["value"] = value_raw
        rows.append(projected)
    return rows


def _envelope_error(
    code: str | None,
    msg: str | None,
    cid: str,
    vid: str | None,
    recoverable: bool | None = None,
    source_debug_context: Any = None,
) -> dict[str, Any]:
    """Phase 17 DESIGN-05 envelope. ok=False renders as wizard error UI.

    ``source_debug_context`` (161-03 / WIZERR-13): the rejecting
    ``ValidationResult``'s own ``debug_context``. Pass it at every arm that has
    a ``val`` in scope; its ``violations`` are PROJECTED onto
    ``debug_context.pandera_errors`` (see ``_forwarded_pandera_rows``). No
    rows ⇒ the key is ABSENT, mirroring what the panel treats as absent
    (``pandera_errors ?? []``); an empty list would tell a reader of the
    persisted envelope that a breakdown was produced and was empty.

    ``recoverable`` (PYAPIFIX-02): pass an explicit bool to STATE the verdict.
    Left as ``None`` it is DERIVED from ``code`` — a probe code that is in
    neither the shared permanent-code allow-list (``services/exchange.py``) nor
    this route's own vocabulary is a fault at the caller's VENUE and IS
    recoverable.

    Pre-140.1.1 the derivation was an allow-list of RECOVERABLE codes
    (``{RATE_LIMITED, EXCHANGE_UNAVAILABLE, NETWORK_UNAVAILABLE}``). It omitted
    ``PROBE_FAILED`` and ``DDOS_PROTECTION``, so those shipped ``recoverable:
    false`` beside the human copy "Try again in a moment." — one reply saying
    the opposite of itself. That shape fails UNSAFE: a code nobody remembered
    to list is reported terminal. Inverting it to an allow-list of PERMANENT
    codes makes the forgetful case retryable instead.
    """
    _code = code or "UNKNOWN"
    debug_context: dict[str, Any] = {"verification_id": vid} if vid else {}
    forwarded_rows = _forwarded_pandera_rows(source_debug_context)
    if forwarded_rows:
        debug_context["pandera_errors"] = forwarded_rows
    return {
        "ok": False,
        "code": _code,
        "human_message": msg or "Unknown error",
        "debug_context": debug_context,
        "correlation_id": cid,
        "recoverable": (
            recoverable
            if recoverable is not None
            else (
                _code not in _ROUTE_TERMINAL_ERROR_CODES
                and _code not in exchange_svc.PERMANENT_VALIDATION_ERROR_CODES
            )
        ),
    }


def _caller_owns_strategy(
    supabase: Any, strategy_id: str, user_id: Any
) -> bool:
    """PYAPI-01e / C-08 — does ``user_id`` own ``strategy_id``?

    Scoping the strategy_verifications reads by ``strategy_id`` (PYAPI-01d) is
    necessary but NOT sufficient, because ``context.strategy_id`` is entirely
    caller-supplied: a caller that supplies a FOREIGN strategy_id simply gets a
    read that is consistently foreign. This is the second layer.

    **Fails closed on a missing/blank user_id.** A row cannot be owned by
    nobody, so "no user_id" is a miss, not a bypass — otherwise the whole gate
    would be opt-out by omission. Every non-teaser production caller forwards
    ``context.user_id`` (``keys/sync/route.ts``,
    ``finalize-wizard/route.ts``, ``keys/validate-and-encrypt/route.ts``;
    csv-finalize left this seam in Phase 145 — the route calls the folded RPC
    directly), and the I-SEC2 warning below already flags the absent case —
    this promotes that warning to a refusal on the one path that then reads
    ANOTHER table by that caller-supplied id.

    ⭐ **THIS FILTER IS THE ONLY BELT, PERMANENTLY, AND THAT IS NOW A DECISION
    RATHER THAN A GAP.** Phase 146.1 / B2 (2026-08-18) settled the drop-vs-wire
    adjudication in favour of DROPPING: ``X-User-Access-Token`` is no longer
    forwarded by ANY Next route. It had two emitters (keys/sync,
    verify-strategy) and zero readers — ``get_user_scoped_supabase`` (db.py)
    has had no callers since Phase 145 deleted the csv-finalize branch that
    consumed it, and ``tests/test_process_key.py`` (~:2220) pins that non-use —
    so a live end-user JWT was crossing a service boundary and being read by
    nobody. The Phase 140.2 obligation to "forward it on every authenticated
    flow" is therefore DISCHARGED BY SUBSTITUTION: this explicit filter IS the
    substitute, already shipped and gated. See
    ``.planning/phases/140.1-.../140.1-TS-OBLIGATIONS.md`` TS-15 for the dated
    superseding note and the NOT-TAKEN option (b).

    ⛔ Do not "restore" the forward to make a 42501 go away. Wiring a genuinely
    user-scoped client is option (b): it needs the non-use gate flipped and an
    RLS analysis for every read that would newly run as the user rather than
    ``service_role``. It remains a founder call, which is why
    ``get_user_scoped_supabase`` was kept rather than deleted.

    Not wrapped in try/except on purpose: a lookup failure is a service-side
    fault, and answering 403 to it would blame the caller for our outage. The
    exception propagates, exactly like the draft INSERT below.
    """
    if not user_id or not isinstance(user_id, str):
        return False
    owned = one(
        supabase.table("strategies")
        .select("id")
        .eq("id", strategy_id)
        .eq("user_id", user_id)
        .maybe_single()
        .execute()
    )
    return owned is not None


def _trade_to_dict(t: Trade | dict[str, Any]) -> dict[str, Any]:
    """Normalize a fetch_raw element to a plain dict for trades_to_daily_returns.

    fetch_raw is typed list[Trade] (dataclass instances); ``asdict()`` converts
    those. An element that is already a dict is passed through unchanged —
    preserving the inline comprehension's pre-migration defensive shape (never
    ``asdict()`` a non-dataclass).
    """
    if isinstance(t, dict):
        return t
    return dataclasses.asdict(t)


# Phase 105.1-01 (D1/D2/D4/D5/D6) — the sync-pipeline derive swap.
#
# The teaser/csv/internal_report return-based scalars used to come off the
# backbone (EquityCurveBuilder on a synthetic 100k-NAV curve at √252). They now
# route through derive_basis_series — the ONE backbone compute path — annualized
# by asset_class (#597 / D2). NOTHING is persisted (D1): derive is compute-only
# (basis_series.py:181 — persist_basis_series is a SEPARATE function this module
# NEVER calls; the archived `00000…0001` teaser anchor makes any series row
# unreadable + PK-colliding by construction).

# venue → asset_class is a property of the VENUE, not the flow: an api_key
# sourced from a crypto exchange is crypto regardless of flow_type. Only
# okx/binance/bybit are sync-eligible today (H-11 whitelist, :137-143); deribit
# is included defensively so a future H-11 admission of it classifies here too.
# A NEW sync-eligible venue MUST be classified in this set (grep the H-11
# whitelist above when admitting one).
# MD-01: `_CRYPTO_VENUES` now aliases the canonical `services.metrics.CRYPTO_VENUES`
# (imported above) so the teaser preview clock can never drift from the composite
# blend clock. Do NOT redefine a local literal here.

# D6 degrade contract: the five legacy landing-card enrichment keys null out
# together on any insufficient-history path (len<2 pre-check OR derive's <2
# FINITE-rows ValueError). Single literal so both arms emit an identical shape.
# The FOUR return-based snapshot keys (twr/sharpe/ytd/max_drawdown) are
# separately pre-nulled at the call site (see the swap block) — the builder's
# off-backbone values for them must NEVER persist (D1).
_LEGACY_NULL_ENRICHMENT: dict[str, Any] = {
    "return_24h": None,
    "return_mtd": None,
    "return_ytd": None,
    "equity_curve": None,
    "matched_strategy_id": None,
}


def _resolve_asset_class(
    source: str, strategy_id: str, supabase: Any
) -> str | None:
    """FLAG C — resolve the annualization asset_class for the sync derive.

    Branches on `source` (the axis H-11 already keys on — NOT flow_type, so the
    anti-cosplay doctrine at :470-473 stays intact):
      - a crypto exchange venue (okx/binance/bybit, deribit defensively) ⇒
        "crypto" WITHOUT a DB read — matches the #597 backfill convention that
        api_key-sourced rows are crypto.
      - source == "csv" ⇒ read `strategies.asset_class` for the REAL strategy_id
        present in every sync csv run (`process_key`'s `MISSING_STRATEGY_ID`
        422 guard returns before this helper is ever called when it is
        missing). This is the SAME signal finalize reads — the
        `periods_per_year_for_asset_class(_strategy_row.get("asset_class"))`
        call in `analytics_runner.run_csv_strategy_analytics` — keeping preview
        and finalize annualization on one clock.
    A missing/None row or any lookup failure ⇒ None (fail-soft to
    periods_per_year_for_asset_class(None) = 252, the DB column's own DEFAULT
    'traditional'). Reads ONLY asset_class; no value is echoed to the caller.
    """
    if source in _CRYPTO_VENUES:
        return "crypto"
    if source == "csv":
        try:
            resp = (
                supabase.table("strategies")
                .select("asset_class")
                .eq("id", strategy_id)
                .maybe_single()
                .execute()
            )
            data = getattr(resp, "data", None)
            if data:
                asset_class = data.get("asset_class")
                return asset_class if isinstance(asset_class, str) else None
        except Exception as exc:  # noqa: BLE001
            # Fail-soft to 252 (L2, Fable red team) — but log it: a transient
            # lookup failure for a crypto CSV strategy silently understates the
            # preview Sharpe by ~1.204× (√252 vs √365) vs finalize, with no
            # other signal.
            log.warning(
                "process_key.resolve_asset_class_failed",
                error=str(exc)[:200],
                strategy_id=strategy_id,
            )
            return None
    return None


def _derive_return_scalars(
    returns: "pd.Series", asset_class: str | None
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Derive the four return-based teaser scalars + equity_curve on the ONE
    backbone compute path (D1). Returns `(four_key_dict, equity_curve)`.

    Single `derive_basis_series` call, annualized by asset_class (#597 / D2 —
    crypto √365 / traditional √252). geometric + calendar are the analytics
    seam defaults (the `_cumulative_method` / `_day_basis` assignments in
    `analytics_runner.run_csv_strategy_analytics`); the teaser has no
    denominator_config and passes no scalar_returns/densify_policy (no
    byte-identity machinery — Pitfall 4).

    FLAG A: `ytd` lives in the NESTED result.metrics_json["metrics_json"]["ytd"]
    (metrics.py:846) — a top-level scalars["ytd"] KeyErrors. The other three are
    top-level (cumulative_return/sharpe/max_drawdown, metrics.py:1178-1189).

    equity_curve is a running geometric cumprod over the derive's series_rows
    (the persisted-truth sparse form) — coherent with cumulative_return by
    construction (absent gap days are the multiplicative identity).

    Raises `ValueError` when <2 finite rows survive sanitize
    (basis_series.py:225-228); the caller maps it onto the degrade arm (D6).
    """
    result = derive_basis_series(
        returns,
        None,
        periods_per_year=periods_per_year_for_asset_class(asset_class),
        cumulative_method="geometric",
        day_basis="calendar",
    )
    scalars = dict(result.metrics_json)
    four_keys = {
        "twr": scalars["cumulative_return"],
        "sharpe": scalars["sharpe"],
        # FLAG A: nested ytd — NOT scalars["ytd"] (that KeyErrors).
        "ytd": scalars["metrics_json"]["ytd"],
        "max_drawdown": scalars["max_drawdown"],
    }
    equity_curve: list[dict[str, Any]] = []
    value = 1.0
    for row in result.series_rows:
        value *= 1 + row["return"]
        equity_curve.append({"date": row["date"], "value": float(value)})
    return four_keys, equity_curve


def _is_long_fetch(body: _ProcessKeyBody) -> bool:
    """Heuristic per RESEARCH §P4 L1034-1045.

    teaser/csv/internal_report run inline (Vercel 300s ceiling sufficient);
    onboard + resync queue via worker dyno (BACKBONE-09).
    """
    return body.flow_type in {"onboard", "resync"}


# PYAPI-09 (Phase 140.1) — the WIZARD_DUPLICATE reply contract.
#
# `queued` used to mean "this call reached the enqueue statement", which is
# unobservable to the caller and was FALSE BY CONSTRUCTION on the duplicate
# path: that path returns ~170 lines above the enqueue. It now means:
#
#     a non-terminal compute_job exists for this verification at the moment
#     of reply
#
# — a predicate the caller can act on, and one this code makes TRUE rather than
# merely asserting. `job_state` names the three cases the old blanket
# `queued:false` collapsed into one (140.1-RESEARCH Q4):
#
#   "not_applicable" — no background job applies: a synchronous flow, or a
#                      verification that already finished
#   "running"        — a compute_job for this strategy is already in flight
#   "enqueued"       — a compute_job exists because this call put it there
#
# strategy_verifications statuses a long-fetch session can still be resumed
# from. Anything else is a FINISHED session: `_enqueue_compute_job_internal`
# dedupes only over non-terminal job statuses, so an unguarded re-enqueue there
# would mint a fresh job on every stray refresh and silently re-sync a
# verification the user already completed.
_RESUMABLE_VERIFICATION_STATUSES = frozenset({"draft"})

# OPS-09 (Phase 163) — how far back the resync draft pre-check (the
# `body.flow_type == "resync"` block in `process_key`) is willing to reach. A
# draft older than this is treated as ABSENT, not as work in progress.
#
# DERIVED, not a round number picked to feel safe.
#
# (1) WHICH ENVELOPE APPLIES. A draft `strategy_verifications` row leaves `draft`
#     INSIDE the `process_key_long` handler — `services/ingestion/long_fetch.py`
#     advances the state machine and only THEN enqueues the tail job — so the
#     longest a HEALTHY draft can still be awaiting its work is ONE hop. No
#     follow-on kind in `JOB_CHAIN_FOLLOW_ON` can hold a row at `draft`, which is
#     why this is sized off the single-hop envelope and NOT off the 4-hop
#     chain-inclusive ceiling the strategy_analytics reaper uses.
#
# (2) THE SINGLE-HOP CEILING, using the same per-hop formula
#     `tests/test_main_worker.py::_chain_inclusive_ceiling_seconds` applies:
#
#       (P_BATCH_SIZE - 1) x max(TIMEOUT_PER_KIND)  4 x 1800 = 7200s  batch-tail
#       + TIMEOUT_PER_KIND["process_key_long"] x 3  3 x 1800 = 5400s  retried handler
#       + RETRY_BACKOFF_TOTAL_S (30 + 120 + 480)               630s  scheduled waits
#       = 13,230s ~ 3.7h
#
#     (13,230s is the "single-hop 13,230s" figure already on the record in that
#     test's TestReaperThresholdInvariant docstring.)
#
# (3) THE SIZING RULE is the house one at `services/job_worker.py:546-551` —
#     the smallest whole 4-hour multiple >= 1.25x the ceiling. 1.25 x 13,230s =
#     16,538s = 4.6h -> 8 hours (ratio 2.18x). That sits strictly BELOW
#     `STRATEGY_ANALYTICS_REAP_THRESHOLD` ("16 hours"), the point at which the
#     platform itself declares such a chain dead — so this window can never
#     resume a session the reaper has already written off.
#
# ⚠️ THE ERROR DIRECTION IS DELIBERATE. Too TIGHT re-opens the duplicate-submit
# residual this guard exists to close: every slow-but-healthy resync would mint a
# second draft row, which is a real regression on a live surface. Too LOOSE only
# leaves the (low-severity, T-163-19) ancient-orphan revival partly open. Err
# loose. Do not shrink this without re-deriving (2).
_RESYNC_DRAFT_RESUME_WINDOW = timedelta(hours=8)

# compute_jobs statuses that mean "already being worked" rather than "waiting".
# Mirrors the non-terminal set _enqueue_compute_job_internal dedupes over
# (migrations/20260716090000...sql:181+) minus 'pending'.
_IN_FLIGHT_JOB_STATUSES = frozenset({"running", "done_pending_children"})

# Every compute_jobs status that will still do work: the claimable set
# (`pending`, `failed_retry`) plus the in-flight set above. `done` and
# `failed_final` are the only terminal statuses. The TypeScript mirror is
# `IN_FLIGHT_JOB_STATUSES` in `src/lib/compute-state.ts`.
_NON_TERMINAL_JOB_STATUSES = frozenset(CLAIMABLE_STATUSES) | _IN_FLIGHT_JOB_STATUSES


def _chain_kinds_from(head: str) -> frozenset[str]:
    """The job kinds a chain starting at ``head`` can reach, walked over the
    canonical ``JOB_CHAIN_FOLLOW_ON`` map rather than re-listed here."""
    seen: set[str] = set()
    frontier = [head]
    while frontier:
        kind = frontier.pop()
        if kind in seen:
            continue
        seen.add(kind)
        frontier.extend(JOB_CHAIN_FOLLOW_ON.get(kind, ()))
    return frozenset(seen)


# The chain a resync starts: process_key_long and every follow-on it can
# enqueue (sync_trades, derive_broker_dailies, compute_analytics_from_csv).
# This is `FACTSHEET_CHAIN_KINDS` in `src/lib/compute-state.ts` minus the
# legacy `compute_analytics` kind, which nothing enqueues any more.
_RESYNC_CHAIN_KINDS = _chain_kinds_from("process_key_long")

# Review-fix round 1 (HIGH-1) — how old a non-terminal chain job may be and
# still count as LIVE for the resync chain-in-flight guard in `process_key`. An
# older row reads as absent, so it cannot refuse a resync for ever.
#
# DERIVED, the same way as `_RESYNC_DRAFT_RESUME_WINDOW` above. Each
# compute_jobs row is ONE hop of the chain: a follow-on hop is a NEW row with
# its own `created_at`. So the most a healthy row can age is the single-hop
# ceiling. `process_key_long` has the largest `TIMEOUT_PER_KIND` of the four
# chain kinds (1800 s), so its 13,230 s (~3.7 h) single-hop figure bounds every
# kind, and the house sizing rule gives 8 hours. That is strictly below
# `STRATEGY_ANALYTICS_REAP_THRESHOLD` ("16 hours").
#
# ⚠️ Err loose, as the draft window does: too tight lets a slow but healthy
# hop admit a second chain, which is the defect this guard closes.
_RESYNC_CHAIN_JOB_LIVE_WINDOW = timedelta(hours=8)

# The only `last_error` that `reset_stalled_compute_jobs` writes when it puts
# a stuck `running` row back to `pending` (migration
# 20260516104201_compute_jobs_audit_2026_05_07_residual.sql). A claim clears
# `last_error`, so only a reset row that has not been re-claimed carries it.
_WORKER_STALLED_LAST_ERROR = "worker_stalled"


# Round-2 review (SFH MED-2) — the failures a resync chain-guard read may meet
# and still be reported QUIETLY (a warning, no exception capture): a PostgREST
# error, and a transport or timeout error. The same split as
# `services/benchmark.py`'s `_CACHE_READ_ERRORS`. Anything else is a
# programming or infrastructure error: it logs at error level and is captured.
_GUARD_READ_QUIET_ERRORS: tuple[type[BaseException], ...] = (
    APIError,
    httpx.HTTPError,
    OSError,
)


def _sentry_report(send: Any, *, what: str) -> None:
    """Run one Sentry call without ever masking the request it reports on, and
    say so in the log when it fails (round-2 review, LOW-6: this used to be a
    bare ``except: pass``)."""
    try:
        send()
    except Exception as sentry_exc:  # noqa: BLE001 — the report must not break the resync
        log.warning(
            "process_key.sentry_report_failed",
            what=what,
            error_type=type(sentry_exc).__name__,
        )


def _report_guard_read_failure(
    exc: BaseException,
    *,
    event: str,
    strategy_id: Any,
    correlation_id: str,
    guard_skipped: bool,
) -> None:
    """Log and report a failed resync chain-guard read (round-2 review, SFH
    MED-2).

    A DB or network error (`_GUARD_READ_QUIET_ERRORS`) logs at warning. Any
    other exception logs at error level and is captured. When the failure
    makes the guard SKIP (``guard_skipped``), that fall-through is itself
    reported to Sentry whatever the error, because it can admit a second
    chain."""
    fields: dict[str, Any] = {
        "strategy_id": strategy_id,
        "correlation_id": correlation_id,
        "error_type": type(exc).__name__,
        "error": str(exc)[:200],
    }
    if isinstance(exc, _GUARD_READ_QUIET_ERRORS):
        log.warning(event, **fields)
    else:
        log.error(event, **fields)
        _sentry_report(lambda: sentry_sdk.capture_exception(exc), what=event)
    if guard_skipped:
        _sentry_report(
            lambda: sentry_sdk.capture_message(
                "resync chain guard skipped: its compute_jobs read failed "
                f"({type(exc).__name__}); a second chain may start",
                level="warning",
            ),
            what=event,
        )


def _chain_job_dead_reason(job: dict[str, Any]) -> str | None:
    """Why a non-terminal chain job is NOT live evidence of a running chain, or
    None when it is live.

    `reset_stalled_compute_jobs` puts a stuck `running` row back to `pending`
    without touching `attempts`, and the claim increments `attempts` with no
    cap. So a job whose worker keeps dying cycles running -> pending for ever
    and never reaches a terminal status. Such a row must not refuse a resync.
    - ``worker_stalled``: the watchdog reset it; the last worker died on it.
    - ``attempts_exhausted``: it has used its whole attempt budget and is not
      running. A normal failure at that count goes `failed_final`, so only a
      stall reset leaves such a row claimable.
    - ``attempts_over_budget``: it is running past its budget, which only a
      stall reset plus a re-claim can produce. A `running` row AT its budget
      is its legitimate final attempt (the claim counts it), so it stays live.
    """
    if job.get("last_error") == _WORKER_STALLED_LAST_ERROR:
        return "worker_stalled"
    attempts = job.get("attempts")
    max_attempts = job.get("max_attempts")
    if isinstance(attempts, int) and isinstance(max_attempts, int):
        if attempts > max_attempts:
            return "attempts_over_budget"
        if attempts >= max_attempts and job.get("status") != "running":
            return "attempts_exhausted"
    return None


def _resume_duplicate_job(
    *,
    supabase: Any,
    body: _ProcessKeyBody,
    strategy_id: Any,
    existing: dict[str, Any],
    correlation_id: str,
) -> tuple[bool, str]:
    """Make an idempotent hit's ``(queued, job_state)`` true, and return it.

    This is the fix for C-19: re-calling ``enqueue_compute_job`` on the
    duplicate path is safe because the RPC already dedupes on
    ``(target, kind)`` over non-terminal statuses and returns the existing id
    instead of inserting — so a live job is not duplicated, and a MISSING job
    (the wedge: the draft INSERT committed, the enqueue never ran) is created.
    That behaviour is a shared RPC's, with many other callers, so it is pinned
    by ``supabase/tests/test_enqueue_compute_job_dedupe_non_terminal.sql``
    rather than assumed.

    The RPC failure is deliberately NOT swallowed — it propagates exactly as it
    does on the fresh enqueue below. Reporting ``queued`` for an enqueue that
    raised would re-create the same lie in a new place.
    """
    if not _is_long_fetch(body):
        return False, "not_applicable"
    if existing.get("status") not in _RESUMABLE_VERIFICATION_STATUSES:
        return False, "not_applicable"

    job_id = supabase.rpc(
        "enqueue_compute_job",
        {
            "p_strategy_id": strategy_id,
            "p_kind": "process_key_long",
            "p_metadata": {
                "correlation_id": correlation_id,
                "verification_id": existing["id"],
                "flow_type": body.flow_type,
                "source": body.source,
            },
        },
    ).execute().data
    log.info(
        "process_key.duplicate_resumed",
        verification_id=existing["id"],
        job_id=str(job_id),
    )

    # The RPC returns only the job id, so read the state back to label it. This
    # read is LABEL-ONLY: the RPC returning an id already establishes that a
    # non-terminal job exists, so a failure here cannot make `queued` wrong —
    # it can only cost precision between the two true labels. Degrade to
    # "enqueued" with a WARN rather than failing an otherwise-correct reply.
    job_state = "enqueued"
    if job_id:
        try:
            job = one(
                supabase.table("compute_jobs")
                .select("status")
                .eq("id", job_id)
                .maybe_single()
                .execute()
            )
        except Exception as exc:  # noqa: BLE001
            log.warning(
                "process_key.duplicate_job_state_read_failed",
                error=str(exc)[:200],
                job_id=str(job_id),
            )
            job = None
        if job is not None and job.get("status") in _IN_FLIGHT_JOB_STATUSES:
            job_state = "running"
    return True, job_state


def _wizard_duplicate_reply(
    *,
    existing: dict[str, Any],
    correlation_id: str,
    queued: bool,
    job_state: str,
) -> dict[str, Any]:
    """The single WIZARD_DUPLICATE body, shared by BOTH emitters.

    There are two of them — the pre-check and the 23505 race-winner arm — and
    they drifted apart in every prior fix to this contract. (A third caller,
    the resync chain-in-flight guard in ``process_key``, reuses this builder
    for the same reason.) One builder means a
    future change to the shape cannot land on one arm only.

    Status 200 (NOT 409) per the API-7 spec: idempotency is a feature, not a
    failure — hence `ok: True` (PYAPI-10a). `code` is present alongside it
    because "this was a duplicate" is a condition worth naming even on a
    success; the contract is `code` MUST be a non-empty string when `ok` is
    false, not that it is absent when `ok` is true.
    """
    return {
        "ok": True,
        "code": "WIZARD_DUPLICATE",
        "idempotent": True,
        "verification_id": existing["id"],
        "status": existing["status"],
        "trust_tier": existing.get("trust_tier"),
        "correlation_id": correlation_id,
        "queued": queued,
        "job_state": job_state,
    }


async def _run_validate_only(
    *,
    body: "_ProcessKeyBody",
    correlation_id: str,
    started_at: float,
) -> dict[str, Any] | JSONResponse:
    """CR-02 — pre-strategy validation flow.

    Runs only `adapter.validate()` (no DB insert, no state-machine
    transitions, no fingerprint/encryption). Used by the two wizard steps
    that fire BEFORE a strategy_verifications row exists:
      - keys/validate-and-encrypt (onboard step 2, context.step='validate')
      - strategies/csv-validate    (CSV step 1, context.step='validate')

    Returns the same envelope shape both legacy callers were already
    consuming (`{ ok, code, human_message, debug_context, ... }` for failure;
    `{ valid: true, ... }` for success), so the thin adapters do not need
    to branch on the flow shape.

    ⚠️ The return type widened to include ``JSONResponse`` for the
    WIZFORM-ABANDON transient arm below, which needs a STATUS as well as a
    body. Every pre-existing return is untouched and still a bare dict at 200.
    """
    submission = KeySubmissionRequest(
        flow_type=body.flow_type,
        source=body.source,
        context=body.context,
    )
    adapter = get_adapter(body.source)
    try:
        val = await adapter.validate(submission)
    except (Mt5SessionAbandoned, Mt5TerminalBusyError) as exc:
        # ⭐ 2026-11-25 (Phase 230 MT5D-02): `Mt5TerminalBusyError` (and its subclass
        # `Mt5TerminalLeaseUnavailableError`, the cross-process lease failing closed)
        # is answered by this SAME arm: it is just as plain an `Exception`, so it left
        # here as the same bodyless 500, and the next submission finds the lease
        # reachable. No new code or copy is minted; `cause` logs the class name only.
        #
        # ⭐ WIZFORM-ABANDON / D-40. Until this arm existed, `adapter.validate`
        # here had NO enclosing try at all (ast-verified), and
        # `Mt5SessionAbandoned` is a plain `Exception` by design (D-42, so no
        # credential-classify arm anywhere can absorb an operator fault into a
        # user verdict) — so it left as an unhandled BODYLESS 500 on the wizard's
        # own validate-and-encrypt leg. Under STATUS_CONTRACT R-1 a 500 means
        # SERVICE-PERMANENT, "do not retry", the exact inverse of the truth: the
        # next submission simply gets a fresh lease.
        #
        # ⚠️ On the genuinely abandoned path nobody awaits this call, so the arm
        # never runs (D-39 — the sink's WARNING is the signal). It exists for the
        # FALSE-POSITIVE path: a legitimate submission that trips the fence must
        # be told "transient, retry", never that its credentials are wrong.
        #
        # Disposition is the route's EXISTING venue-transient shape — the 424
        # FAILED_DEPENDENCY / `recoverable: True` envelope the synchronous
        # pipeline's own pre-gate emits (PYAPIFIX-02 H-1). ⛔ No new user-facing
        # code is minted (153.1 owns that table): `NETWORK_UNAVAILABLE` is an
        # existing venue code, absent from both permanent allow-lists, and the
        # copy is the ONE shared transient string this service already uses at
        # every arm of this class. ⛔ Never a 4xx blaming credentials or the
        # broker server, and never a 500 with `retryable: false`.
        #
        # The log names the decision only — no host, port, terminal key,
        # generation number or credential (WIZFORM-03 / T-134-01).
        log.warning(
            "process_key.validate_only_session_abandoned",
            source=body.source,
            correlation_id=correlation_id,
            cause=type(exc).__name__,
            duration_ms=int((time.monotonic() - started_at) * 1000),
        )
        return JSONResponse(
            status_code=424,
            content=_envelope_error(
                "NETWORK_UNAVAILABLE",
                exchange_svc.NETWORK_ERROR_DETAIL,
                correlation_id,
                None,
                recoverable=True,
            ),
        )
    duration_ms = int((time.monotonic() - started_at) * 1000)
    if not val.valid:
        log.info(
            "process_key.validate_only_failed",
            error_code=val.error_code,
            duration_ms=duration_ms,
        )
        # 161-03 / WIZERR-13 — `val.debug_context` is threaded so the CSV
        # adapter's per-row `violations` reach the panel that has always read
        # them. Projected, not passed through.
        #
        # Phase 240 CONN-05: an adapter's STATED permanent True is honoured
        # here (recoverable false); a stated False or None keeps the
        # code-derived verdict. The status stays 200 by design. See the
        # PYAPIFIX-02 pre-gate in the synchronous arm for the rule's source.
        return _envelope_error(
            val.error_code,
            val.human_message,
            correlation_id,
            None,
            recoverable=False if val.permanent is True else None,
            source_debug_context=val.debug_context,
        )
    log.info("process_key.validate_only_ok", duration_ms=duration_ms)
    envelope: dict[str, Any] = {
        "ok": True,
        "valid": True,
        "read_only": val.read_only,
        "correlation_id": correlation_id,
        "step": "validate",
    }
    # Phase 19.1 fix (2026-05-27) — surface the CSV preview + normalized
    # daily-return series the wizard's CsvUploadStep requires. It raises
    # CSV_UPSTREAM_FAIL when `preview` is absent and forwards
    # `daily_returns_series` to csv-finalize. Only the CSV adapter populates
    # these; the API-key validate-only flow leaves them None, so the keys are
    # omitted and that envelope is unchanged.
    if val.preview is not None:
        envelope["preview"] = val.preview
    if val.daily_returns_series is not None:
        envelope["daily_returns_series"] = val.daily_returns_series
    return envelope


# ---------------------------------------------------------------------------
# POST /process-key
# ---------------------------------------------------------------------------


@router.post("", response_model=None)
# THREE stacked limits, evaluated in ONE pass (RESEARCH G-9): functools.wraps
# keeps __module__.__name__ identical, so all land under the same endpoint name
# and the outermost wrapper evaluates the whole list before setting
# request.state._rate_limiting_complete.
#
# ORDER IS THE POINT. slowapi evaluates the BOTTOM decorator first and stops at
# the first refusal, and every limit it evaluated before the refusal has already
# spent a token. So the order below, read bottom to top, is: per-identity
# (tenant / anon / unverified), then the anonymous aggregate, then the platform
# ceiling. A request refused by the per-identity limit therefore spends no
# aggregate token and no ceiling token (RLIM-01). The comment that used to sit here
# said "inner = per-identity" and had the order backwards: the ceiling was
# evaluated FIRST, so every refused anonymous call burned a ceiling token.
# A side effect, recorded on purpose: a tenant already over its own 100/hour no
# longer spends ceiling tokens either (strictly less ceiling spend).
#
# The ceiling carries an exempt_when predicate (_process_key_is_csv_scoped): a strictly csv-scoped
# request spends no ceiling token (see _PROCESS_KEY_CEILING_LIMIT's docblock).
#
# All three are CALLABLE providers, never strings: static string limits always
# run before callable ones regardless of decorator order, so a string would jump
# the queue and re-create the burn. The aggregate carries exempt_when, so tenant
# and unverified traffic never touches it. Pinned by live-TestClient tests
# because RESEARCH read slowapi 0.1.9 while production pins 0.1.10
# (ASSUMPTION-1), and the literal order is read off limiter._dynamic_route_limits.
@limiter.limit(
    _process_key_ceiling_limit_for,
    key_func=_process_key_ceiling_key,
    exempt_when=_process_key_is_csv_scoped,
)
@limiter.limit(
    _process_key_anon_aggregate_limit,
    key_func=_process_key_anon_aggregate_key,
    exempt_when=_process_key_not_anonymous,
)
@limiter.limit(_process_key_limit_for, key_func=_process_key_rate_limit_key)
async def process_key(
    request: Request,
    body: Annotated[_ProcessKeyBody, Body()],
) -> dict[str, Any] | JSONResponse:
    # `Annotated[_ProcessKeyBody, Body()]` — explicit Body marker. Without it,
    # `from __future__ import annotations` (line 18) stringifies the type hint
    # to "_ProcessKeyBody", and FastAPI 0.115.x's body-vs-query auto-detection
    # falls back to query, producing 422s with `loc:["query","body"]`. Newer
    # fastapi (0.135.x) auto-detects the BaseModel correctly, but the pinned
    # version in requirements.txt does not — and this is the request-body
    # contract surface, so explicit beats implicit.
    #
    # Slowapi inspects the function signature for a parameter literally named
    # `request` (or `websocket`) to attach the limiter context — see
    # slowapi/extension.py:713. Renaming this parameter from `req` to
    # `request` is non-negotiable; the closer-spelled `req` raised
    # `Exception: No "request" or "websocket" argument on function`.
    _verify_internal_token(request)

    # 2026-05-27 — the client-supplied correlation id flows into structured
    # logs AND the UUID column strategy_verifications.correlation_id. Accept it
    # only if it is a well-formed UUID; otherwise mint one. This prevents
    # log-shaping via an unbounded/newline header and the empty-string-into-
    # UUID-column insert failure. The TS client always sends a UUID, so this is
    # a no-op for the real caller.
    _raw_cid = request.headers.get("X-Correlation-Id", "")
    try:
        correlation_id = str(uuid.UUID(str(_raw_cid)))
    except (ValueError, AttributeError, TypeError):
        correlation_id = str(uuid.uuid4())
    started_at = time.monotonic()

    structlog.contextvars.bind_contextvars(
        correlation_id=correlation_id,
        flow_type=body.flow_type,
        source=body.source,
    )
    log.info("process_key.start")

    # CT-4 (army2) — emit a structured WARN when a non-teaser flow lacks
    # the X-User-Id header. The Vercel thin adapters MUST forward it (see
    # src/lib/process-key-client.ts) so the 100/hour rate-limit window
    # buckets per-tenant. teaser is the public/unauthenticated landing
    # form and intentionally passes 'public' as a shared anon bucket.
    # If a future caller drops the header, this WARN keeps it visible in
    # observability before cross-tenant burst can starve other tenants.
    if (
        body.flow_type != "teaser"
        and request.headers.get("X-User-Id") is None
    ):
        log.warning(
            "process_key.x_user_id_header_missing",
            flow_type=body.flow_type,
            source=body.source,
            wizard_session_id=body.context.get("wizard_session_id"),
        )

    # Phase 106 (Stage B): the unified backbone is permanent-on. The former
    # BACKBONE-04/05 feature-flag gate (503 UNIFIED_BACKBONE_DISABLED when the
    # kill-switch read off) is deleted — the kill-switch row is inert and its
    # reader is gone. The body below now runs unconditionally; a row-off state
    # is unreachable by construction (there is no legacy route to fall back to).
    supabase = get_supabase()

    # H-2 — write audit row at entry (after the flag gate) so the
    # flag-monitor cron's denominator is non-zero on the served path.
    # Without this row, the cron computes errorRate = errorCount/0 = 0 and
    # never trips even at 100% Sentry error rate. Use the existing
    # log_audit_event_service RPC (migration 058) so the service-role client
    # can write without auth.uid(). Audit-write failure is non-fatal — the
    # request continues — but we log so a sustained outage surfaces in
    # Sentry (cron P7 also alerts when the denominator stays at 0 for >2
    # windows). We intentionally write AFTER the flag gate so the cron
    # measures only requests that actually traversed the unified backbone;
    # flag-off rejections should not inflate the denominator.
    #
    # WR-06 fix: audit_log.entity_id is NOT NULL (migration 010 line 72) and
    # log_audit_event_service raises when p_entity_id is NULL (migration 058
    # line 105-106). For validate-only flows (CR-02), strategy_id is absent
    # because the wizard step happens before strategy creation; fall back to
    # wizard_session_id (a UUID, schema-compatible with the entity_id UUID
    # column). The cron's denominator query keys on entity_type='process_key'
    # only, so the entity_id sentinel does not affect the rollback math.
    # PR-X5 / D7 (2026-05-15) — unify the API key ingestion path. Teaser
    # submissions arrive from the public landing page without a
    # caller-owned strategy (the user is probing keys against the
    # universe of published strategies; no strategy exists yet) AND
    # without a wizard_session_id (no wizard — single-shot submission).
    #
    # Inject BOTH here, BEFORE audit_entity_id is computed below, so the
    # H-2 audit row write does not fail with NULL p_entity_id (which
    # log_audit_event_service raises). That keeps teaser submissions in
    # the flag-monitor cron's denominator post-flag-flip, preserving the
    # auto-rollback math.
    #
    # SECURITY (PR-X5 review fix): override UNCONDITIONALLY for teaser.
    # The TS handler at src/app/api/verify-strategy/route.ts is supposed
    # to allowlist context fields (post-X5), but if a future change
    # regresses and spreads the raw body again, an unauthenticated
    # attacker could POST `{strategy_id:<victim-uuid>,
    # wizard_session_id:<chosen>}` and bypass a fill-if-null injection,
    # writing an SV row anchored to an arbitrary strategy. Treating
    # teaser as anchor-less by definition closes that hole at the
    # backend boundary regardless of upstream input shape.
    #
    # NO downstream branches on `flow_type == 'teaser'` — that would be
    # unification cosplay. The fingerprint write on the sentinel and
    # reconstruct_positions(trades) on a discarded return value are both
    # harmless side effects, so they run unmodified.
    #
    # The injected wizard_session_id is a fresh uuid4 per submission;
    # teaser submissions are deliberately NOT idempotent (each landing-
    # page submission is a separate verification, so a fresh UUID
    # always misses the SELECT-pre-check below and writes a new row).
    if body.flow_type == "teaser":
        body.context["strategy_id"] = TEASER_ANCHOR_STRATEGY_ID
        body.context["wizard_session_id"] = str(uuid.uuid4())

    audit_entity_id = (
        body.context.get("strategy_id") or body.context.get("wizard_session_id")
    )

    # I-SEC2 — emit a structured warning when context.user_id is missing on
    # a non-public flow. The teaser flow_type is intentionally
    # unauthenticated and runs without a user_id (the public homepage form
    # can be submitted by anyone). For onboard / resync / csv / internal_report
    # the wizard ALWAYS has an auth session, so a missing user_id signals a
    # caller misconfiguration that the cron's audit-log denominator cannot
    # subsequently disambiguate.
    if (
        body.context.get("user_id") is None
        and body.flow_type != "teaser"
    ):
        log.warning(
            "process_key.user_id_missing",
            flow_type=body.flow_type,
            source=body.source,
            wizard_session_id=body.context.get("wizard_session_id"),
        )

    # I-perf-3 — fire-and-forget the audit row write. The RPC is
    # best-effort (non-fatal on failure; the request continues either
    # way), so adding its RTT to the synchronous /process-key path is
    # pure latency tax. Wrapping in asyncio.to_thread + create_task
    # detaches the write from the response path; failures still surface
    # via structlog WARN inside the helper. We intentionally do NOT
    # await the resulting task — that would re-serialize.
    #
    # CT-8 (army2) — hold a strong reference to the Task in
    # `_audit_tasks` and add a done_callback to discard it on
    # completion. Pre-fix the bare `asyncio.create_task(...)` discarded
    # the return value; CPython holds only a WEAK ref so the GC could
    # collect the Task mid-flight, raising
    #   RuntimeError: Task was destroyed but it is pending!
    # and silently losing the audit row.

    def _write_audit_sync() -> str | None:
        """Write the row. Answers the class of the error that stopped it."""
        try:
            supabase.rpc(
                "log_audit_event_service",
                {
                    "p_user_id": body.context.get("user_id"),
                    "p_action": "process_key.entry",
                    "p_entity_type": "process_key",
                    "p_entity_id": audit_entity_id,
                    "p_metadata": {
                        "flow_type": body.flow_type,
                        "source": body.source,
                        "correlation_id": correlation_id,
                        "entity_id_source": (
                            "strategy_id"
                            if body.context.get("strategy_id")
                            else "wizard_session_id"
                        ),
                    },
                },
            ).execute()
        except Exception as exc:  # noqa: BLE001
            log.warning("process_key.audit_write_failed", error=str(exc))
            return type(exc).__name__
        return None

    async def _write_audit() -> None:
        failed = await asyncio.to_thread(_write_audit_sync)
        # Without a user the RPC refuses the row by design (every teaser): not a fault.
        if failed is not None and body.context.get("user_id") is not None:
            await _alert_audit_write_failed(failed)

    _audit_task = asyncio.create_task(_write_audit())
    _audit_tasks.add(_audit_task)
    _audit_task.add_done_callback(_audit_tasks.discard)

    submission = KeySubmissionRequest(
        flow_type=body.flow_type,
        source=body.source,
        context=body.context,
    )

    # strategy_verifications.wizard_session_id is NOT NULL. The wizard-driven
    # flows (onboard/csv finalize) always supply one, but `resync` via
    # /api/keys/sync carries no wizard_session_id (it re-syncs an existing
    # strategy, not a wizard session) -- so the draft insert below 23502'd with
    # a NULL wizard_session_id once resync got past the validator. Mint a fresh
    # uuid4 when absent (same pattern teaser uses above).
    wizard_session_id = body.context.get("wizard_session_id") or str(uuid.uuid4())

    # PYAPI-09d (Phase 140.1) — idempotency-by-session is available ONLY to a
    # flow that CARRIES a caller-supplied wizard_session_id.
    #
    # resync (/api/keys/sync sends `context: {strategy_id, user_id}` only) and
    # teaser (its session id is overwritten with a fresh uuid4 above) both run
    # on a SERVER-MINTED id, so their duplicate arm was unreachable by luck — a
    # fresh uuid4 never matches — rather than by construction. That left
    # `keys/sync/route.ts:438`'s `WIZARD_DUPLICATE` branch as dead code which
    # nonetheless documented a reachable state. Make it unreachable by
    # construction instead: a server-minted session id never consults, and
    # never emits, the idempotent-hit path. Each resync/teaser submission is
    # its own verification; downstream sync_trades enqueues still dedupe on
    # (strategy_id, kind).
    idempotent_by_session = body.flow_type != "teaser" and bool(
        body.context.get("wizard_session_id")
    )

    # CR-02 fix (REVIEW.md 2026-05-08): two flag-on entry routes do NOT carry
    # strategy_id because the wizard step runs BEFORE the strategy row exists:
    #   - keys/validate-and-encrypt (onboard wizard step 2, context.step="validate")
    #   - strategies/csv-validate    (CSV wizard step 1, context.step="validate")
    # The pre-fix `body.context["strategy_id"]` lookup raised KeyError on every
    # such call. We treat `step=="validate"` AND missing strategy_id as the
    # pre-strategy validation flow: run only adapter.validate() and return the
    # envelope without persisting a strategy_verifications row. The eventual
    # full pipeline runs later via finalize-wizard / verify-strategy once a
    # strategy_id has been allocated.
    step = body.context.get("step")
    strategy_id = body.context.get("strategy_id")
    if strategy_id is None:
        if step == "validate":
            return await _run_validate_only(
                body=body,
                correlation_id=correlation_id,
                started_at=started_at,
            )
        # ⛔ Phase 145 (D-06 option i-b, obligation 2) — the csv-finalize
        # branch that lived here (API-3, Phase 19.1 token forwarding, the
        # SEAMRIM-03 23505 resolve arm and its CR-01 name check) was DELETED.
        # The Next.js route now calls the folded SECURITY DEFINER
        # `finalize_csv_strategy_with_returns` RPC directly on its SSR
        # user-scoped client (migration 20260819120000; the founder decision
        # is recorded in .planning/phases/145-job-csv-finalize-atomicity/
        # 145-DECISION.md). Leaving this branch live would have been a second
        # writer to strategies/csv_daily_returns — a drift bomb. The 23505
        # resolve arm and the CR-01 identity checks moved into the route
        # (csv-finalize/route.ts, resolveExistingStrategyOrRefuse). A
        # flow_type='csv' step='finalize' request now deliberately falls
        # through to the API-6 422 below: this service no longer finalizes
        # CSV strategies, and answering anything else here would silently
        # re-open the second-writer path.
        #
        # API-6 — Phase 17 DESIGN-05 envelope (top-level code/human_message,
        # not nested under `detail`). The wizard's error renderer reads the
        # envelope shape directly off the response body.
        #
        # Phase 146.1-07 (C4) — TOMBSTONE MESSAGE, NOT A NEW CODE. The
        # fall-through above is deliberate, but the sentence a caller reads was
        # not: "context.strategy_id is required" tells a stale or external CSV
        # finalize caller to supply a field, when the truth is that this
        # endpoint stopped being a writer for that flow entirely. Supplying the
        # field would not help; it would take them down a path that no longer
        # exists here.
        #
        # ⛔ The code stays `MISSING_STRATEGY_ID`. Minting `CSV_FINALIZE_MOVED`
        # would put a NEW code into the WIZFORM-02 coverage-law population, and
        # that class is recorded OPEN — server-classified codes still render as
        # `code: UNKNOWN` at the wizard, so a new code would ship straight into
        # a known-broken classification path. The option is filed in TODOS.md
        # gated on WIZFORM-02 closing.
        #
        # ⚠️ The DEFAULT sentence below is byte-identical to what every other
        # caller received before this change. A copy fix that leaks into
        # unrelated 422s is a regression dressed as copy; both arms are pinned
        # by tests.
        if body.flow_type == "csv" and step == "finalize":
            human_message = (
                "CSV finalize moved to the Next.js route in migration "
                "20260819120000 and this service is no longer a writer for "
                "that flow. Supplying context.strategy_id will not change "
                "this answer — submit through /api/strategies/csv-finalize."
            )
        else:
            human_message = (
                "context.strategy_id is required for this flow_type. "
                "Validate-only flows must set context.step='validate'."
            )
        return JSONResponse(
            status_code=422,
            content=_envelope_error(
                "MISSING_STRATEGY_ID",
                human_message,
                correlation_id,
                None,
            ),
        )
    # 1) Ownership gate (PYAPI-01e / C-08, Phase 140.1).
    #
    # From here down the handler reads and writes rows keyed on the
    # caller-supplied `strategy_id`. Assert the caller owns it BEFORE the first
    # such read, so a foreign strategy_id can never produce a row — not even
    # one the reply then echoes. teaser is exempt: it has no tenant, and its
    # strategy_id is force-overwritten with TEASER_ANCHOR_STRATEGY_ID above, so
    # there is nothing caller-supplied left to check.
    if body.flow_type != "teaser" and not _caller_owns_strategy(
        supabase, strategy_id, body.context.get("user_id")
    ):
        log.warning(
            "process_key.strategy_not_owned",
            flow_type=body.flow_type,
            source=body.source,
            strategy_id=strategy_id,
        )
        return JSONResponse(
            status_code=403,
            content=_envelope_error(
                "STRATEGY_NOT_OWNED",
                "context.strategy_id is not owned by context.user_id.",
                correlation_id,
                None,
            ),
        )

    # 1b) Both flows read an exchange through the strategy's own key, and the row
    # inserted below says "api_verified" before the worker has read anything. So a
    # strategy without a key is refused, and one that began as an uploaded file
    # keeps its upload label even when a key was linked later. The upload is read
    # from strategy_verifications because an owner can edit strategies.source.
    # Composites never come here: keys/sync and finalize-wizard send them to
    # stitch_composite.
    if body.flow_type in {"onboard", "resync"}:
        linked = one(
            supabase.table("strategies")
            .select("api_key_id, strategy_verifications(trust_tier)")
            .eq("id", strategy_id)
            .maybe_single()
            .execute()
        )
        refusal: tuple[str, str] | None = None
        if not linked or not linked.get("api_key_id"):
            refusal = (
                "STRATEGY_HAS_NO_KEY",
                "This strategy has no API key connected, so there is nothing to sync.",
            )
        elif any(
            row["trust_tier"] == "csv_uploaded"
            for row in linked.get("strategy_verifications") or []
        ):
            refusal = (
                "STRATEGY_USES_UPLOADED_FILE",
                "This strategy uses an uploaded file. To use an API key, submit it as a new strategy.",
            )
        if refusal:
            log.warning(
                "process_key.sync_refused",
                code=refusal[0],
                flow_type=body.flow_type,
                source=body.source,
                strategy_id=strategy_id,
            )
            return JSONResponse(
                status_code=409,
                content=_envelope_error(refusal[0], refusal[1], correlation_id, None),
            )

    # 2) Idempotency check (BACKBONE-08): the wizard_session_id UNIQUE INDEX.
    #
    # POSITION IS LOAD-BEARING (Phase 140.1, C-19/C-20 + PYAPI-01d). This block
    # used to run ~150 lines earlier, above the `strategy_id is None` branch,
    # which caused two distinct defects:
    #   (a) there was no strategy_id in scope yet, so the read could only
    #       filter on the caller-supplied wizard_session_id — a platform-global
    #       key — and returned another tenant's row on any collision;
    #   (b) it short-circuited EVERY flow, including the then-live csv-finalize
    #       delegate (deleted in Phase 145). Once the finalize RPC had written
    #       an SV row carrying that session id, every later csv call for the
    #       session hit this return instead of the finalize branch — a plain
    #       double-submit, no timeout needed.
    # Running it here fixes both: `strategy_id` exists (so the read key equals
    # the DB's `UNIQUE (strategy_id, wizard_session_id)` key), and the arms
    # that write no SV row at all — validate-only, and since Phase 145 the
    # csv step='finalize' 422 refusal — have already returned above.
    if idempotent_by_session:
        existing = one(
            supabase.table("strategy_verifications")
            .select("*")
            .eq("strategy_id", strategy_id)
            .eq("wizard_session_id", wizard_session_id)
            .maybe_single()
            .execute()
        )
        # `.maybe_single().execute()` returns None (NOT a response object with
        # data=None) when zero rows match — which is the normal case for a
        # brand-new upload (no prior strategy_verifications row for this
        # wizard_session_id). The pre-fix `if existing.data:` therefore raised
        # `AttributeError: 'NoneType' object has no attribute 'data'` and 500'd
        # the ENTIRE ingestion for every first-time upload once the
        # unified-backbone flag was flipped on. Guard the None: absent row →
        # not idempotent → fall through to the normal insert path below.
        if existing:
            log.info(
                "process_key.idempotent_hit",
                verification_id=existing["id"],
            )
            # API-7 — emit WIZARD_DUPLICATE so the wizard renders the
            # idempotent-resume affordance. Pre-fix this path returned a
            # plain happy-shape dict and the wizard had no observable
            # signal that the row pre-existed.
            #
            # PYAPI-09a: it also returned a hardcoded `queued: False` without
            # ever reaching the enqueue below, so a session whose draft INSERT
            # committed but whose enqueue never ran was told "duplicate, not
            # queued" on every subsequent retry — forever, with no state from
            # which it could recover. Resume the job first, then report what is
            # actually true.
            _queued, _job_state = _resume_duplicate_job(
                supabase=supabase,
                body=body,
                strategy_id=strategy_id,
                existing=existing,
                correlation_id=correlation_id,
            )
            return _wizard_duplicate_reply(
                existing=existing,
                correlation_id=correlation_id,
                queued=_queued,
                job_state=_job_state,
            )

    # 2b) SEAM-06 (Phase 141) — resync draft-SV dedup against a duplicate submit.
    #
    # ⚠️ WHAT THIS GUARD IS FOR HAS BEEN CORRECTED TWICE; READ THE CORRECTION
    # BEFORE REASONING FROM IT (141.2 / D-03). It was introduced as the thing
    # that made resync safe to REPLAY: Phase 141 added a bounded Vercel->Railway
    # seam retry and allowlisted resync for it ONLY on the strength of this
    # pre-check. Phase 141.1 re-derived that claim and found it false. Phase
    # 141.2 acted on the finding and WITHDREW the retry: the TypeScript seam
    # registry now carries a NO verdict for resync, so no resync retry is issued
    # at all, and the sentence below that used to say this "closes the
    # SEQUENTIAL retry class" is gone rather than merely softened.
    #
    # This guard still earns its place — it is defense-in-depth against a
    # DUPLICATE SUBMIT (a user or client re-issuing the sync) — but it is not an
    # idempotency key and must never again be cited as one.
    #
    # resync runs on a SERVER-MINTED wizard_session_id (:1018), so it is
    # `idempotent_by_session == False` by construction — the :1351 block above
    # never fires for it. Without this guard a seam retry that re-reaches the
    # handler mints a SECOND draft strategy_verifications row for the same
    # strategy (the compute_job is already deduped by
    # compute_jobs_one_inflight_per_kind_strategy; this closes the SV-row half).
    #
    # Structurally MIRRORS the :1351 idempotent-by-session block: SELECT the
    # existing draft resync row, and on a hit resume its compute_job and return
    # the SAME WIZARD_DUPLICATE body both onboard emitters use — one builder, so
    # the cross-process contract (keys/sync/route.ts:563-599 already translates
    # WIZARD_DUPLICATE + queued) cannot drift. The draft window mirrors the
    # compute_jobs dedup's non-terminal restriction: a FINISHED (non-draft)
    # resync verification is a genuinely new sync, not a retry.
    #
    # TENANT SCOPE (PYAPI-01d): this runs strictly AFTER the `_caller_owns_strategy`
    # gate (:1307 — anchored by NAME as well, because the bare line number in this
    # sentence had drifted ~47 lines before OPS-09 re-measured it), so
    # `strategy_id` has already passed the strategies id+user_id check
    # (140.1-02). Scoping this read by strategy_id therefore carries the tenant
    # scope — no wizard_session_id / user_id echo of a foreign row is possible.
    #
    # SCOPE BOUND (documented residual, restated 141.2 / D-03): this guard does
    # NOT make a resync replay safe, and the original text here claiming it
    # closed the SEQUENTIAL retry class was the over-claim that kept a retry
    # grant alive after the evidence for it had been withdrawn. (That correction
    # IS the discharge of DEF-141.1-02-A — landed 2026-08-01 by 141.2 plan 02,
    # `71d5b3ab`, and recorded discharged at TODOS.md:1778. Re-verified unchanged
    # at HEAD by Phase 163 / OPS-09: no sequential-class over-claim survives in
    # this block. Do not re-open it.) The filter is
    # status='draft', and the compute worker's tick advances the first draft
    # verification OUT of draft — so a second attempt arriving after that
    # transition matches nothing here and inserts a second draft row. What the
    # guard does close is the case where the first attempt's draft is still IN
    # draft when a duplicate submit arrives. A CONCURRENT two-tab race (both
    # SELECTs pass before either INSERT; distinct server-minted uuid4s, so
    # neither 23505s on the session index) can still mint two drafts. Both
    # residuals are OUT of scope here: no new
    # migration and no new unique index (PATTERNS records the migration path as
    # the scope decision deliberately NOT taken); this is an application-level
    # SELECT-then-guarded-INSERT.
    #
    # ORDERED AND BOUNDED (OPS-09, Phase 163). This block used to end: "`.limit(1)`
    # keeps `.maybe_single()` from raising on that rare two-draft residual rather
    # than papering over it." That was true and remains true — but it was the whole
    # story only if you never asked WHICH of the two drafts `.limit(1)` hands back.
    # With no ORDER BY the answer was whatever PostgREST and the planner happened
    # to emit first, so the two-tab residual resolved ARBITRARILY: the same pair of
    # rows could resume either tab's session, run to run, with nothing in the code
    # expressing a preference. Two clauses close that:
    #
    #   .order("created_at", desc=True)  the NEWEST draft always wins — the row the
    #                                    caller in front of the browser is actually
    #                                    waiting on, not an arbitrary sibling.
    #   .gte("created_at", cutoff)       a draft older than
    #                                    `_RESYNC_DRAFT_RESUME_WINDOW` reads as
    #                                    ABSENT, so an orphan left behind by a dead
    #                                    worker is never silently revived into a
    #                                    live session; it falls through to the
    #                                    fresh-draft INSERT below instead.
    #
    # ⚠️ This makes the residual's RESOLUTION deterministic. It does not stop the
    # residual OCCURRING — two concurrent tabs can still mint two drafts, and only
    # the unique index deliberately not taken above would change that.
    #
    # Reordering this read is tenant-safe for the reason stated in TENANT SCOPE
    # above: it runs strictly after the `_caller_owns_strategy` gate, so every row
    # it can possibly see is already known to belong to the caller.
    if body.flow_type == "resync":
        resume_cutoff = datetime.now(timezone.utc) - _RESYNC_DRAFT_RESUME_WINDOW
        existing_resync = one(
            supabase.table("strategy_verifications")
            .select("*")
            .eq("strategy_id", strategy_id)
            .eq("flow_type", "resync")
            .eq("status", "draft")
            .gte("created_at", resume_cutoff.isoformat())
            .order("created_at", desc=True)
            .limit(1)
            .maybe_single()
            .execute()
        )
        if existing_resync:
            log.info(
                "process_key.resync_draft_dedup_hit",
                verification_id=existing_resync["id"],
            )
            _queued, _job_state = _resume_duplicate_job(
                supabase=supabase,
                body=body,
                strategy_id=strategy_id,
                existing=existing_resync,
                correlation_id=correlation_id,
            )
            return _wizard_duplicate_reply(
                existing=existing_resync,
                correlation_id=correlation_id,
                queued=_queued,
                job_state=_job_state,
            )

    # CHAIN-IN-FLIGHT GUARD (2026-09-24). The draft pre-check above only sees a
    # verification that is still `draft`, and process_key_long moves it out of
    # draft within seconds. A full chain (process_key_long -> sync_trades ->
    # derive_broker_dailies -> compute) can take many minutes after that. Before
    # this guard, every wizard reload or Retry in that window started a SECOND
    # chain. The SQL status bridge then wrote `computing` back while any job of
    # the strategy was non-terminal, so the first chain's `complete` lasted
    # under a second and the wizard poll never saw it.
    #
    # So a resync is refused as a duplicate while ANY job of the chain it would
    # start is non-terminal for this strategy. No draft is minted and nothing is
    # enqueued. `queued` is True because a non-terminal job does exist, and
    # `job_state` is "running" because it was in flight before this call (the
    # PYAPI-09 contract above).
    #
    # WHICH VERIFICATION THE REPLY NAMES (review-fix round 1, MEDIUM-4). Only a
    # `process_key_long` row carries its session's `verification_id` (in
    # `metadata`); the follow-on hops are enqueued with none. The newest
    # verification of the strategy is NOT necessarily that chain's session, so
    # its status is reported only when its id equals the job's own
    # `verification_id`. Otherwise (a follow-on hop, or a newer unrelated
    # verification) the reply carries the job's verification id, which may be
    # None, and `status: None`, and a warning is logged. An unrelated
    # verification's status is never presented as this chain's.
    #
    # Tenant scope is the same as the draft pre-check's: this runs after the
    # `_caller_owns_strategy` gate, so the strategy_id filter carries it.
    #
    # Both reads go through `db_read_with_retry` with `retry_on=_is_gateway_timeout`
    # (a gateway 504 is retried inside one gateway window; a ReadTimeout is one
    # attempt, so a user's click is never held for the ReadTimeout retry budget:
    # Phase 166.5.1, D-06). If the job read still fails, the guard is SKIPPED and
    # the resync takes the path it took before this guard existed, logged with
    # context and reported (`_report_guard_read_failure`: a DB or network error
    # at warning, anything else at error with an exception capture, and the
    # fall-through itself always to Sentry): a read failure must never become a
    # bare 500 on a user's Retry.
    # The cost is the pre-guard behaviour (a possible second chain), not a
    # stuck user.
    #
    # A job that is non-terminal is not always LIVE (review-fix round 1,
    # HIGH-1). A row older than `_RESYNC_CHAIN_JOB_LIVE_WINDOW` reads as absent,
    # and a crash-looping row (`_chain_job_dead_reason`) is logged at warning
    # and reported to Sentry, then skipped, so the resync goes through. Without
    # both, a job whose worker keeps dying would refuse every resync for ever.
    if body.flow_type == "resync":
        live_cutoff = datetime.now(timezone.utc) - _RESYNC_CHAIN_JOB_LIVE_WINDOW
        try:
            chain_job_rows = rows(
                await db_read_with_retry(
                    lambda: supabase.table("compute_jobs")
                    .select(
                        "id,kind,status,attempts,max_attempts,last_error,created_at,metadata"
                    )
                    .eq("strategy_id", strategy_id)
                    .in_("kind", sorted(_RESYNC_CHAIN_KINDS))
                    .in_("status", sorted(_NON_TERMINAL_JOB_STATUSES))
                    .gte("created_at", live_cutoff.isoformat())
                    .order("created_at", desc=True)
                    .limit(20)
                    .execute(),
                    retry_on=_is_gateway_timeout,
                )
            )
        except Exception as exc:  # noqa: BLE001 — classified and reported below
            _report_guard_read_failure(
                exc,
                event="process_key.resync_chain_inflight_read_failed",
                strategy_id=strategy_id,
                correlation_id=correlation_id,
                guard_skipped=True,
            )
            chain_job_rows = []
        inflight_chain_job: list[dict[str, Any]] = []
        for chain_job in chain_job_rows:
            dead_reason = _chain_job_dead_reason(chain_job)
            if dead_reason is None:
                inflight_chain_job = [chain_job]
                break
            log.warning(
                "process_key.resync_chain_job_not_live",
                strategy_id=strategy_id,
                correlation_id=correlation_id,
                job_id=str(chain_job.get("id")),
                job_kind=chain_job.get("kind"),
                job_status=chain_job.get("status"),
                attempts=chain_job.get("attempts"),
                max_attempts=chain_job.get("max_attempts"),
                reason=dead_reason,
            )
            _sentry_report(
                lambda: sentry_sdk.capture_message(
                    f"resync chain guard skipped a non-live {chain_job.get('kind')} "
                    f"job ({dead_reason})",
                    level="warning",
                ),
                what="process_key.resync_chain_job_not_live",
            )
        if inflight_chain_job:
            try:
                latest_verification = one(
                    await db_read_with_retry(
                        lambda: supabase.table("strategy_verifications")
                        .select("id,status,trust_tier")
                        .eq("strategy_id", strategy_id)
                        .order("created_at", desc=True)
                        .limit(1)
                        .maybe_single()
                        .execute(),
                        retry_on=_is_gateway_timeout,
                    )
                )
            except Exception as exc:  # noqa: BLE001 — a job IS in flight; reply without it
                _report_guard_read_failure(
                    exc,
                    event="process_key.resync_chain_inflight_verification_read_failed",
                    strategy_id=strategy_id,
                    correlation_id=correlation_id,
                    guard_skipped=False,
                )
                latest_verification = None
            live_job = inflight_chain_job[0]
            job_metadata = live_job.get("metadata")
            chain_verification_id = (
                job_metadata.get("verification_id")
                if isinstance(job_metadata, dict)
                else None
            )
            if (
                chain_verification_id is not None
                and latest_verification is not None
                and latest_verification.get("id") == chain_verification_id
            ):
                reply_verification: dict[str, Any] = latest_verification
            else:
                log.warning(
                    "process_key.resync_chain_inflight_verification_unmatched",
                    strategy_id=strategy_id,
                    correlation_id=correlation_id,
                    job_id=str(live_job.get("id")),
                    job_kind=live_job.get("kind"),
                    chain_verification_id=chain_verification_id,
                    latest_verification_id=(
                        latest_verification.get("id") if latest_verification else None
                    ),
                )
                reply_verification = {
                    "id": chain_verification_id,
                    "status": None,
                    "trust_tier": None,
                }
            log.info(
                "process_key.resync_chain_inflight_dedup_hit",
                job_id=str(live_job.get("id")),
                job_kind=live_job.get("kind"),
                job_status=live_job.get("status"),
            )
            return _wizard_duplicate_reply(
                existing=reply_verification,
                correlation_id=correlation_id,
                queued=True,
                job_state="running",
            )

    trust_tier = "csv_uploaded" if body.source == "csv" else "api_verified"
    try:
        draft_insert = (
            supabase.table("strategy_verifications")
            .insert(
                {
                    "strategy_id": strategy_id,
                    "wizard_session_id": wizard_session_id,
                    "status": "draft",
                    "trust_tier": trust_tier,
                    "flow_type": body.flow_type,
                    "source": body.source,
                    "correlation_id": correlation_id,
                }
            )
            .execute()
        )
        verification_id = rows(draft_insert)[0]["id"]
    except Exception as exc:
        # Pitfall 2 — TOCTOU race: SELECT pre-check passed but INSERT loses
        # to a concurrent insert from another wizard tab. Catch SQLSTATE
        # 23505 and return the row that actually won the race.
        msg = str(exc)
        if "23505" in msg or "duplicate key" in msg.lower():
            # PYAPI-09d — a server-minted session id has no idempotent identity
            # (see `idempotent_by_session` above), so a 23505 on such a request
            # is NOT a wizard duplicate: it is a real constraint violation from
            # some other index, and returning someone's row for it would be a
            # fabricated success. Surface the original error.
            if not idempotent_by_session:
                raise
            # PYAPI-01d — the SECOND read site of the cross-tenant class, and
            # the more reachable one: with `UNIQUE (strategy_id,
            # wizard_session_id)` live, this is the arm a genuine collision
            # takes. It MUST carry the same tenant scope as the pre-check —
            # filtering on wizard_session_id alone would re-fetch, and echo,
            # another strategy's row.
            #
            # Re-fetch the row that won the race. Use maybe_single (returns
            # None on zero rows) rather than single (raises PGRST116): if a
            # TOCTOU delete / RLS hide between the failed insert and this
            # re-select leaves no row, we must surface the ORIGINAL 23505
            # rather than mask it with a cryptic None-deref or PGRST116 500.
            race_winner = one(
                supabase.table("strategy_verifications")
                .select("*")
                .eq("strategy_id", strategy_id)
                .eq("wizard_session_id", wizard_session_id)
                .maybe_single()
                .execute()
            )
            if not race_winner:
                raise
            log.info(
                "process_key.idempotent_race_resolved",
                verification_id=race_winner["id"],
            )
            # API-7 — race-resolved idempotent hit emits WIZARD_DUPLICATE
            # for the same reason as the SELECT-pre-check path above, and is
            # enqueue-aware for the same reason (PYAPI-09a): losing the insert
            # race says nothing about whether the winner's job was ever
            # enqueued, so this arm must resume it too. Both emitters go
            # through one builder so the contract cannot drift between them.
            _queued, _job_state = _resume_duplicate_job(
                supabase=supabase,
                body=body,
                strategy_id=strategy_id,
                existing=race_winner,
                correlation_id=correlation_id,
            )
            return _wizard_duplicate_reply(
                existing=race_winner,
                correlation_id=correlation_id,
                queued=_queued,
                job_state=_job_state,
            )
        raise

    # 3) Long-fetch dispatch (BACKBONE-09) — onboard/resync go to worker dyno.
    if _is_long_fetch(body):
        supabase.rpc(
            "enqueue_compute_job",
            {
                "p_strategy_id": strategy_id,
                "p_kind": "process_key_long",
                "p_metadata": {
                    "correlation_id": correlation_id,
                    "verification_id": verification_id,
                    "flow_type": body.flow_type,
                    "source": body.source,
                },
            },
        ).execute()
        log.info("process_key.queued", verification_id=verification_id)
        return {
            # PYAPI-10a — accepting the session for the worker is a success.
            "ok": True,
            "queued": True,
            "verification_id": verification_id,
            "correlation_id": correlation_id,
        }

    # 4) Synchronous pipeline (teaser / csv / internal_report).
    adapter = get_adapter(body.source)

    # validate
    try:
        val = await adapter.validate(submission)
    except (Mt5SessionAbandoned, Mt5TerminalBusyError) as exc:
        # ⭐ 2026-11-25 (Phase 230 MT5D-02): the cross-process lease's busy and
        # lease-unavailable raises ride this arm too; see `_run_validate_only`.
        #
        # ⭐ WIZFORM-ABANDON / D-40 — the SECOND unguarded `adapter.validate`
        # site, and it is covered because the class is "an unguarded validate
        # call site", not "the one an author had in mind". See
        # `_run_validate_only`'s arm above for the full rationale; the
        # disposition is the SAME shape this function already emits ~40 lines
        # below at its PYAPIFIX-02 venue-transient pre-gate — 424 with
        # `recoverable` STATED rather than derived, and no new code minted.
        #
        # ⚠️ Not reachable by an mt5 body TODAY: `mt5` is admitted to
        # `onboard`/`resync` only (MT5RECON-01) and both are long-fetch, so they
        # return at the enqueue above. Written anyway — an instance fix at the
        # first site alone leaves this one open the day any lease-taking adapter
        # is admitted to a synchronous flow, and the wizard would then meet the
        # bodyless 500 this phase exists to remove.
        #
        # ⛔ NO `transition_strategy_verification` to 'draft' with an errors
        # array, unlike the scope-rejection arm below. That transition RECORDS A
        # VERDICT about the caller's key on their verification row; there is no
        # verdict here, because the terminal was never read. Leaving the row in
        # its current state is what makes an identical retry able to succeed.
        log.warning(
            "process_key.validate_session_abandoned",
            source=body.source,
            verification_id=verification_id,
            correlation_id=correlation_id,
            cause=type(exc).__name__,
        )
        return JSONResponse(
            status_code=424,
            content=_envelope_error(
                "NETWORK_UNAVAILABLE",
                exchange_svc.NETWORK_ERROR_DETAIL,
                correlation_id,
                verification_id,
                recoverable=True,
            ),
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
        # "VALIDATION_FAILED" is not registered and causes a silent blank wizard
        # error state when the frontend lookup returns undefined.
        _reject_code = val.error_code or "VALIDATION_UNEXPECTED"
        # SF-1: security-sensitive scope rejections must be observable in the
        # structlog stream so operators can detect regressions / anomalies.
        log.warning(
            "process_key.write_capable_key_rejected",
            reject_code=_reject_code,
            read_only=val.read_only,
            verification_id=verification_id,
            correlation_id=correlation_id,
        )
        # SF-3: wrap the RPC call so a Supabase failure does not replace the
        # security-correct envelope error with an unexpected 500. Best-effort
        # status transition: returning the error to the caller is more
        # important than atomicity with the DB state machine.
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
                "process_key.scope_rejection_rpc_failed",
                reject_code=_reject_code,
                verification_id=verification_id,
                correlation_id=correlation_id,
                error=str(_rpc_err),
            )
        # Phase 216 CSVSTATUS (founder decision, ROADMAP Phase 216 and
        # 215-CONTEXT Option A) — CSV VALIDATOR VERDICT. A CSV validator
        # verdict is the caller's input at fault, and a retry of the same bytes
        # cannot succeed, so it is STATUS_CONTRACT's CALLER class: 422, and
        # `recoverable` is STATED False because _envelope_error's derivation
        # would return True for these codes (none of them is a route-terminal
        # or permanent code).
        #
        # The discriminator is the request SOURCE, not the code string: the
        # CSV rule family is open-ended (`first_rule.upper()` in csv_adapter)
        # so it cannot be named in an allow-list, and venue codes must keep the
        # PYAPIFIX-02 default-transient shape below. CSV_UPSTREAM_FAIL is
        # excluded because it is the adapter's internal-fault code (an
        # exception inside validate_csv): a retry can succeed, so it falls
        # through to the 424 pre-gate.
        #
        # This arm precedes the pre-gate because the pre-gate would otherwise
        # claim every CSV code as venue-transient.
        if (
            body.source == "csv"
            and val.error_code is not None
            and val.error_code != "CSV_UPSTREAM_FAIL"
        ):
            log.warning(
                "process_key.csv_validation_rejected",
                reject_code=_reject_code,
                verification_id=verification_id,
                correlation_id=correlation_id,
            )
            return JSONResponse(
                status_code=422,
                content=_envelope_error(
                    _reject_code,
                    val.human_message,
                    correlation_id,
                    verification_id,
                    recoverable=False,
                    source_debug_context=val.debug_context,
                ),
            )
        # PYAPIFIX-02 (H-1, Phase 140.1.1) — VENUE-TRANSIENT PRE-GATE. This
        # MUST precede the 403 return below, mirroring long_fetch.py:296-319
        # where the transient escape comes first and the scope verdict second.
        #
        # The gate above fires on `read_only is False`, and
        # services/exchange.py derives read_only=False from the fail-CLOSED
        # {read:T, trade:T, withdraw:T} default whenever the permission probe
        # hit a network / WAF / exchange-5xx failure (DOGFOOD-3) — those scopes
        # are NOT evidence. Delivering that as 403 tells the caller their
        # credentials are at fault and that an identical retry cannot succeed,
        # when the truth is that their exchange blipped and a retry WOULD
        # succeed. 424 FAILED_DEPENDENCY is the UPSTREAM-TRANSIENT class
        # (STATUS_CONTRACT R-1): not the caller's fault, retry can succeed,
        # still 4xx and therefore breaker-inert.
        #
        # The condition is an ALLOW-LIST of PERMANENT codes defaulting to
        # transient, never a denylist of transient ones. A denylist fails
        # UNSAFE — a venue code nobody remembered to list becomes a permanent
        # credential accusation — and is literally the shape of the defect
        # being closed here. A caller-fault code must be NAMED in the shared
        # allow-list (services/exchange.py) to stay on the 403 path.
        #
        # `val.error_code is not None` keeps OUR OWN VALIDATION_UNEXPECTED
        # fallback on the permanent path: no error_code at all means the
        # adapter confirmed a write-capable key and had no scope code to name
        # it, which is a caller fault. An ADAPTER-set VALIDATION_UNEXPECTED may
        # be a transient exchange error and does escape here — the same
        # distinction long_fetch draws with `_is_unexpected_fallback`.
        #
        # Phase 240 CONN-05 — STATED PERMANENCE. `ValidationResult.permanent`
        # is the adapter's own verdict (services/ingestion/adapter.py). A
        # stated True ("this can never clear by retrying": MT5_WRONG_SERVER,
        # MT5_MASTER_PASSWORD) is honoured: it skips this 424 arm and answers
        # the 403 below with recoverable stated False, whatever the code, so no
        # code list grew. A stated False or None keeps this arm's code-derived
        # verdict byte for byte, so an adapter's say-so can never turn a
        # credential or scope 403 into a retryable 424. services/ingestion/
        # long_fetch.py is the field's first consumer and honours BOTH
        # directions; this arm is the second and honours True only, by the
        # Phase 240 CONTEXT decision (light touch: feed the MT5 permanent codes
        # into the recoverable derivation and move nothing else). Latent for
        # MT5 today: MT5 is admitted to onboard and resync only, and both route
        # to the worker.
        if (
            val.permanent is not True
            and val.error_code is not None
            and val.error_code
            not in exchange_svc.PERMANENT_VALIDATION_ERROR_CODES
        ):
            log.warning(
                "process_key.venue_transient_validation",
                reject_code=_reject_code,
                read_only=val.read_only,
                verification_id=verification_id,
                correlation_id=correlation_id,
            )
            # recoverable is STATED, not derived: everything reaching this arm
            # is retryable by construction — that is what selected the arm.
            # The envelope key set is identical to the 403 return below.
            return JSONResponse(
                status_code=424,
                content=_envelope_error(
                    _reject_code,
                    val.human_message,
                    correlation_id,
                    verification_id,
                    recoverable=True,
                    source_debug_context=val.debug_context,
                ),
            )

        # PYAPI-10b (C-22, Phase 140.1) — this is a VERDICT about the caller's
        # credentials, and it used to be delivered as HTTP 200 with ok:false. A
        # consumer that branches on the status line alone — which TRAP-2 says it
        # may have to, since an unhandled fault is a bodyless 500 — read that as
        # "your write-capable key was accepted". 403 per PYAPI-05's CALLER class:
        # the caller's credentials are at fault, nothing of ours failed, an
        # identical retry cannot succeed, and a 4xx is breaker-inert.
        #
        # The gate above is deliberately unified, so this covers ordinary
        # validation failures (`not val.valid` — AUTH_FAILED, PERMISSION_DENIED)
        # as well as the two scope arms. They are all caller-credential/input
        # faults, and one return site means the security arm cannot drift back
        # to a success status while the others move. A CSV validator verdict
        # leaves earlier, at the Phase 216 422 arm, and a venue code at the
        # PYAPIFIX-02 424 pre-gate.
        #
        # The body is unchanged: the route's own top-level DESIGN-05 envelope,
        # not error_contract's `body.detail` one. Same envelope as the 401/422
        # arms above, wrapped the same way.
        return JSONResponse(
            status_code=403,
            content=_envelope_error(
                _reject_code,
                val.human_message,
                correlation_id,
                verification_id,
                recoverable=False if val.permanent is True else None,
                source_debug_context=val.debug_context,
            ),
        )

    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "validated",
            "p_metadata": {},
        },
    ).execute()

    # fetch_raw
    trades = await adapter.fetch_raw(body.context)

    # compute_metrics
    metrics = adapter.compute_metrics(trades)

    # PR-X5 (2026-05-15) — Enrich metrics_snapshot with the legacy
    # verify_strategy response shape so the landing-page card
    # (src/components/landing/VerificationSection.tsx::VerificationResultData)
    # renders fully for every flow_type. Pre-X5 the unified pipeline
    # only persisted MetricsSnapshot fields (sharpe/twr/ytd/...),
    # missing return_24h/mtd, equity_curve, and matched_strategy_id —
    # the legacy verify_strategy (portfolio.py:1055-1063) computed all
    # of them. D7 unification: enrichment runs for ALL flow_types so the
    # SV row's metrics_snapshot column has the same shape regardless of
    # how the row was created.
    #
    # account_balance is None here (the unified adapter pipeline doesn't
    # fetch USDT balance — that's an exchange-API call the legacy path
    # makes via fetch_usdt_balance). trades_to_daily_returns falls back
    # to the heuristic-capital path documented in services/transforms.py
    # (degrades 5–10× on volatile strategies). Same fallback the legacy
    # path uses when fetch_usdt_balance fails — no regression vs status
    # quo. Wiring real balance is a follow-up that touches the adapter
    # Protocol.
    enriched_metrics_snapshot: dict[str, Any] = _metrics_to_jsonb(metrics)
    # Phase 105.1-01 (D1): the EquityCurveBuilder's return-based scalars
    # (twr/sharpe/ytd/max_drawdown) are DEAD — computed off the backbone, they
    # must NEVER persist. Pre-null them here so EVERY path below (success,
    # derive ValueError, len<2, or the best-effort generic except) leaves them
    # None unless the derive-backed override sets them. The builder now serves
    # ONLY trade-level stats (total_pnl/trade_count/win_rate — D5) and the
    # compute_fingerprint(trades, metrics) call at :973 (so `metrics` itself is
    # left intact).
    enriched_metrics_snapshot.update(
        {"twr": None, "sharpe": None, "ytd": None, "max_drawdown": None}
    )
    matched_strategy_id: str | None = None
    try:
        from services.portfolio_metrics import compute_period_returns
        from services.strategy_matching import find_matched_strategy
        from services.transforms import trades_to_daily_returns

        trades_as_dicts = [_trade_to_dict(t) for t in trades]
        returns = trades_to_daily_returns(
            trades_as_dicts, account_balance=None
        )
        # The len<2 pre-check guards None/empty PRE-sanitize; derive's ValueError
        # guards <2 FINITE rows POST-sanitize (basis_series.py:225-228) — two
        # different boundaries that share the ONE degrade-to-nulls arm (D6). The
        # four return-based snapshot keys are already pre-nulled above, so the
        # degrade path only needs to null the five legacy landing-card keys.
        if returns is not None and len(returns) >= 2:
            try:
                four_keys, equity_curve = _derive_return_scalars(
                    returns,
                    _resolve_asset_class(body.source, strategy_id, supabase),
                )
            except ValueError as exc:
                # D6: <2 FINITE returns after sanitize → same degrade arm as len<2.
                # Fail-loud (M2, Fable red team): compute_all_metrics also raises
                # ValueError on BUG-class conditions (non-monotonic index, unknown
                # convention, a pandas/quantstats regression) — without this line a
                # real bug would render every public teaser all-dashes with zero
                # signal, indistinguishable from a genuine <2-day-history degrade.
                log.warning(
                    "process_key.derive_return_scalars_degraded",
                    error=str(exc)[:200],
                    verification_id=verification_id,
                )
                enriched_metrics_snapshot.update(_LEGACY_NULL_ENRICHMENT)
            else:
                # Backbone-derived scalars FIRST (D5) so a later period-returns
                # or matching exception can never strand the builder values —
                # the four keys stay pre-nulled if this update never ran.
                enriched_metrics_snapshot.update(four_keys)
                period_returns = compute_period_returns(returns)
                matched_strategy_id = await find_matched_strategy(returns, supabase)
                enriched_metrics_snapshot.update(
                    {
                        "return_24h": period_returns.get("return_24h"),
                        "return_mtd": period_returns.get("return_mtd"),
                        "return_ytd": period_returns.get("return_ytd"),
                        # equity_curve re-sourced from the SAME derived series
                        # the scalars derive from (D1 honesty condition c).
                        "equity_curve": equity_curve,
                        "matched_strategy_id": matched_strategy_id,
                    }
                )
        else:
            # Insufficient trade history — null out the legacy-shape fields so
            # the landing-page card explicitly renders dashes rather than
            # silently omitting the keys (the four snapshot keys are already
            # pre-nulled above).
            enriched_metrics_snapshot.update(_LEGACY_NULL_ENRICHMENT)
    except Exception as exc:  # noqa: BLE001
        # Enrichment is best-effort. If the pandas math or the matching
        # SELECT raises, persist the base MetricsSnapshot shape and let
        # the user see partial data rather than failing the entire
        # verification. Same precedent as the legacy verify_strategy's
        # try/except around find_matched_strategy (portfolio.py:1052).
        # Post-pre-null this can no longer persist off-backbone builder
        # scalars — the four return-based keys are already None here.
        # LW-01 (Fable code-review): the four scalars are applied BEFORE
        # find_matched_strategy/compute_period_returns (D5 ordering), so a raise
        # there would otherwise leave the 5 legacy keys ABSENT (a "scalars-present,
        # curve-absent" card) instead of the explicit-dashes contract the two inner
        # degrade arms uphold. Null them here too so every degrade path is uniform.
        enriched_metrics_snapshot.update(_LEGACY_NULL_ENRICHMENT)
        log.warning(
            "process_key.enrichment_failed",
            error=str(exc)[:200],
            verification_id=verification_id,
        )

    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "metrics_captured",
            "p_metadata": {"metrics_snapshot": enriched_metrics_snapshot},
        },
    ).execute()

    # The status step stays; no credential copy is stored (Phase 305). Nothing read it, and
    # the key row is the one place that keeps the credentials.
    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "encrypted",
            "p_metadata": {},
        },
    ).execute()

    # compute_fingerprint + persist on strategies row
    fp = adapter.compute_fingerprint(trades, metrics)
    supabase.table("strategies").update({"fingerprint": fp.to_jsonb()}).eq(
        "id", strategy_id
    ).execute()

    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "report_queued",
            "p_metadata": {},
        },
    ).execute()

    # No reconstruct_positions call here (removed 2026-09-24): its result was
    # discarded, never persisted, and its missing-mark warning misreported
    # a diagnostic as understated equity. Same removal as long_fetch step 5.

    # Final transition
    supabase.rpc(
        "transition_strategy_verification",
        {
            "p_verification_id": verification_id,
            "p_new_status": "published",
            "p_metadata": {},
        },
    ).execute()

    duration_ms = int((time.monotonic() - started_at) * 1000)
    log.info(
        "process_key.complete",
        verification_id=verification_id,
        duration_ms=duration_ms,
    )

    return {
        # PYAPI-10a — the shape consumers used to SNIFF (they keyed on
        # `verification_id` being present: verify-strategy/route.ts:197-198,
        # csv-finalize/route.ts:1213-1214). `code` is an explicit null rather
        # than an absent key: this terminal success names no sub-condition, and
        # making the absence explicit means a consumer reading `body.code` on
        # the one shape it used to sniff never gets `undefined`.
        "ok": True,
        "code": None,
        "verification_id": verification_id,
        "status": "published",
        "trust_tier": trust_tier,
        # PR-X5 — return the enriched snapshot (with return_24h/mtd/ytd,
        # equity_curve, matched_strategy_id) so the response shape
        # mirrors the SV row's metrics_snapshot column. Mirrors the
        # legacy verify_strategy's `results` payload shape.
        "metrics_snapshot": enriched_metrics_snapshot,
        # PR-X5 — top-level matched_strategy_id matches the legacy
        # verify_strategy response shape (portfolio.py:1075). The TS
        # legacy handler at src/app/api/verify-strategy/route.ts already
        # folds it into metrics_snapshot when stamping the SV row;
        # unified callers can read either location.
        "matched_strategy_id": matched_strategy_id,
        "fingerprint": fp.to_jsonb(),
        # Always null since Phase 305; the key stays for the response shape.
        "encrypted_credentials": None,
        "errors": [],
        "correlation_id": correlation_id,
    }
