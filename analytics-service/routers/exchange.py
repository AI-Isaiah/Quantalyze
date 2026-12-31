import asyncio
import logging
import os
import threading
import time
from dataclasses import dataclass
from functools import partial
from datetime import datetime, timezone
from typing import Any, Callable, Final
import ccxt
from fastapi import APIRouter, HTTPException, Request
from models.schemas import ValidateKeyRequest, FetchTradesRequest
from services.exchange import aclose_exchange, create_exchange, validate_key_permissions, fetch_all_trades, parse_since_ms, fetch_usdt_balance, daily_pnl_read_verdict, get_and_clear_last_dq_flags, AUTH_FAILED_DETAIL, RATE_LIMITED_DETAIL, NETWORK_ERROR_DETAIL, SIGN_IN_FAILED_DETAIL, PERMANENT_VALIDATION_ERROR_CODES
from services.trade_resume import load_strategy_high_waters
from services.encryption import encrypt_credentials, decrypt_credentials, get_kek, get_kek_version
from services.sfox_client import SfoxApiError, SFOX_PROD_BASE_URL
from services.sfox_factory import make_sfox_client
from services.closed_sets import (
    sfox_enabled_server,
    SFOX_DISABLED_DETAIL,
    mt5_enabled_server,
    MT5_DISABLED_DETAIL,
    MT5_MASTER_PASSWORD_DETAIL,
    MT5_WRONG_SERVER_DETAIL,
    MT5_SERVER_MISMATCH_DETAIL,
    MT5_SERVER_UNKNOWN_DETAIL,
    MT5_SIGN_IN_REFUSED_DETAIL,
    MT5_TERMINAL_BUSY_DETAIL,
    MT5_TERMINAL_NOT_READY_DETAIL,
)
from services.mt5_client import (
    Mt5Client,
    Mt5ClientError,
    Mt5AccountMismatchError,
    Mt5ServerMismatchError,
    Mt5SessionAbandoned,
    MT5_VALIDATE_REQUEST_TIMEOUT_S,
    emit_mt5_stage_event,
    mt5_relaunch_debt,
    mt5_scrub_owed,
    mt5_terminal_key,
)
# D-29 — the ONE terminal-lock registry, imported (never re-declared) exactly as the
# three job call sites import it. `_MT5_LEASE_WAIT_S` is re-bound here as a module
# global so this path's bound is monkeypatchable/tunable independently of the batch's
# (which passes wait_s=None and keeps unbounded patient queueing).
from services.mt5_concurrency import (
    _MT5_LEASE_WAIT_S,
    Mt5TerminalBusyError,
    mt5_terminal_lease,
)
from services.mt5_handover import HOLDER_VALIDATION, SITE_VALIDATE_WIZARD
# Phase 164.6.6.1 D-08 — the validation terminal's post-verdict scrub, scheduled
# from this site's held lease. A service leaf over mt5_client / mt5_concurrency /
# mt5_relogin; it never imports `routers.*`.
from services.mt5_terminal_scrub import (
    _MIN_INLINE_SCRUB_WAIT_S,
    SCRUB_KIND_SCRUBBED,
    SCRUB_KIND_SKIPPED_NO_HOUSE_CREDENTIALS,
    pay_owed_validation_scrub_in_lease,
    schedule_validation_terminal_scrub,
)
# Phase 164.6.6 D-02 / D-05 — the ONE reader of the validation terminal's endpoint
# and the alert this site fires when it is absent. Never the job pair.
from services.mt5_relogin import (
    alert_mt5_validation_gateway_unconfigured,
    alert_mt5_validation_timeout_chain_inverted,
    read_env_mt5_credentials,
    read_env_validation_gateway_endpoint,
)
from services.mt5_validation import (
    ACCOUNT_CHANGE_ALGO_DISABLE_OPTION,
    Mt5ValidationError,
    classify_mt5_login_error,
    classify_trade_capability,
    is_ipc_transport_fault,
    is_mt5_login_refusal,
    parse_mt5_credentials,
    terminal_trade_permission_off,
)
# 153.6 / PARITY-01 — the ONE login+read+probe body, shared with
# `services/ingestion/mt5.py`. This router used to carry its own hand-written
# copy; the three fixes 153.3 landed on that copy never reached the worker's.
# Importing it is the whole remedy: there is now one body, so a fix cannot land
# on one path only. `services/mt5_probe.py` is a LEAF over mt5_client +
# mt5_validation and must never import back into `routers.*` (D-07).
from services.mt5_probe import (
    Mt5KnownServersUnconfigured,
    Mt5ServerUnknownError,
    assert_mt5_server_known,
    is_bridge_glitch,
    mt5_gateway_misconfigured_detail,
    park_on_house_account,
    report_park_skipped,
    run_probe,
)
from services import ops_alert
from services.db import get_supabase, db_execute, one, rows
# PYAPI-05 — the status-attributability contract. Every deliberate 5xx/424 in
# this file goes through service_error so the five classes cannot drift apart
# site-by-site. Contract: analytics-service/docs/STATUS_CONTRACT.md.
from services.error_contract import RETRY_AFTER_SECONDS, service_error
# PYAPIFIX2-01 — the FLAT venue-transient shape for the SEVEN classified-upstream
# sites on /api/validate-key. Deliberately NOT service_error: see the C1 raise
# block below and the class's own docstring for why an object at body.detail
# regresses three working wizard codes to UNKNOWN/500 on this seam.
from services.error_contract import VenueTransientHTTPException
# PYAPI-03 — the canonical process-wide Limiter. This module used to declare its
# own ``Limiter(key_func=get_remote_address)``, which (a) keyed on the Railway
# EDGE ip so both 100/hour budgets were platform-wide (G-10/G-11) and (b) got its
# own isolated ``memory://`` storage (G-3), so its counters were invisible to
# ``app.state.limiter``. Same repair, same reasoning as the Phase-19/API-5 fix
# documented in services/rate_limit.py's own docstring.
from services.rate_limit import limiter, tenant_or_platform_key, verify_tenant_claim
from pydantic import BaseModel

router = APIRouter(prefix="/api", tags=["exchange"])
logger = logging.getLogger("quantalyze.analytics")

# --------------------------------------------------------------------------- #
# THE MT5 VALIDATE TIMEOUT CHAIN (153.3 / D-02 + D-03). Nested, and the NESTING is
# the property — each layer must fire strictly before the layer outside it, so a
# failure is diagnosed at the innermost layer that can name a cause:
#
#   initialize / login IPC   45 000 ms   (MT5's own pipe timeout — a real MT5 code)
#   rpyc round-trip          55 000 ms   MT5_VALIDATE_REQUEST_TIMEOUT_S
#   per-stage ceiling        60 000 ms   _MT5_VALIDATE_STAGE_TIMEOUT_S
#   end-to-end deadline      75 000 ms   _MT5_VALIDATE_DEADLINE_S
#   + release (OUTSIDE it)   10 000 ms   _MT5_RELEASE_TIMEOUT_S
#
# Server worst case = 75 + 10 = 85s; plan 153.3-04 adds a bounded 20s lease wait
# for 105s total, inside D-26's 120 000ms client ceiling with 15s of margin. The
# ordering is ASSERTED by tests/test_mt5_validate.py, not assumed.
#
# 2026-10-04: the Phase 164.6.6.1 scrub of the validation terminal runs AFTER the
# response, in its own lease (D-08), so it adds no term to the 105s server worst
# case; an owed scrub REFUSES this request (the recoverable 424) rather than
# running inside it.
# ⛔ CORRECTED 2026-11-19 (Phase 218): an owed scrub no longer refuses this request. The
# owed gate pays the scrub INLINE under the lease it already holds and runs the check in
# the same request; it refuses only when that scrub does not end `scrubbed`. The 75 s
# envelope is anchored at lease acquisition, so scrub time comes out of the probe's
# timeout and the server worst case stays 105 s. The sentence above is kept as lineage.
#
# Phase 218 envelope arithmetic: E - S - record = 75 - 30 - 5 = 40 = FLOOR
# (`_MT5_VALIDATE_PROBE_FLOOR_S`), so the floor holds by construction with ZERO slack.
# Accepted residue: a scrub that ends `scrubbed` within a hair of its 30 s bound, whose
# cron row write also runs close to its 5 s ceiling, leaves just under 40 s and refuses
# with `MT5_TERMINAL_NOT_READY`; recoverable, the mark is already cleared, the Retry
# probes at once. The worst case stays 20 + 75 + 10 = 105 s because the scrub runs
# INSIDE the envelope. The floor sitting below the stage ceiling is an inversion
# accepted only when scrub and probe are both slow (218-CONTEXT "Amended after
# research" "Budget"). The constants carry the full derivation.
# --------------------------------------------------------------------------- #

# The per-call MT5 IPC ceilings for the INTERACTIVE validate chain (D-25). Named
# constants, not inline literals, so the whole chain is readable in one place and
# pinnable by the ordering test.
_MT5_VALIDATE_INITIALIZE_TIMEOUT_MS: Final[int] = int(
    os.getenv("MT5_VALIDATE_INITIALIZE_TIMEOUT_MS", "45000")
)
_MT5_VALIDATE_LOGIN_TIMEOUT_MS: Final[int] = int(
    os.getenv("MT5_VALIDATE_LOGIN_TIMEOUT_MS", "45000")
)

# The event-loop bound for ONE stage of the SYNCHRONOUS Mt5Client probe (connect,
# then login+read+order_check — all run off the loop via asyncio.to_thread). A
# margin above the client's own rpyc sync_request_timeout so a hung terminal fails
# its round-trip first and this outer bound is the last-resort ceiling — a hung
# RPyC pipe must NEVER wedge the event loop / healthz (the v1.11 WEDGE-01 failure
# class, T-135-12).
#
# D-02 — what the `+ 5.0` IS: a DIAGNOSTIC ORDERING MARGIN over the inner rpyc
# sync_request_timeout, sized only so the inner client timeout fires FIRST and the
# caller gets a real MT5 error with venue detail instead of a bare
# asyncio.TimeoutError that names nothing. It is NOT a budget, and it must never be
# treated as one: the request's budget is the end-to-end deadline below. Widening
# this margin buys no time and only degrades the diagnosis.
_MT5_VALIDATE_STAGE_TIMEOUT_S: Final[float] = MT5_VALIDATE_REQUEST_TIMEOUT_S + 5.0

# D-03 — the ONE end-to-end deadline for the whole validate probe. Before 153.3 the
# stage ceiling was applied SEPARATELY to connect, probe and close, so the honest
# worst case was ~3x it (~105s) before any terminal contention — a number no client
# budget was ever set against. One deadline now governs connect + probe together.
#
# Arithmetic: it must EXCEED the stage ceiling (60s), so that in the ordinary hung-
# terminal case a stage fires first and carries venue detail, and this fires only
# when the stages themselves are somehow outlived. Together with the release bound
# below (10s) and the bounded lease wait plan 153.3-04 adds (20s), the server worst
# case is 105s — inside D-26's 120 000ms client ceiling with 15s of margin. D-26 and
# its seam-budget gate are Phase 153.4's; this file must stay under that ceiling.
# Env-overridable following the mt5_concurrency.py derived-constant convention, so
# Phase 155 can retune from measurement without a deploy of new code.
_MT5_VALIDATE_DEADLINE_S: Final[float] = float(os.getenv("MT5_VALIDATE_DEADLINE_S", "75.0"))

# Phase 225 (SIGNINREFUSED) - MT5 `last_error` -6, `RES_E_AUTH_FAILED` ("authorization
# failed", MT5 Python docs `mt5lasterror_py`). The validate arm answers a login-stage -6
# with the honest `MT5_SIGN_IN_REFUSED`; every other login-stage code keeps SIGN_IN_FAILED.
_MT5_AUTH_FAILED_CODE: Final[int] = -6

# Phase 218 (SELFHEAL) - the event-loop bound on the owed gate's inline scrub (the W-1
# wait plus the blocking scrub together), about 5 x the measured 6 s scrub, per
# 218-CONTEXT "Amended after research" "Budget". It bounds the WAIT only: the scrub
# thread keeps its own, longer deadline so the credentialed relaunch can still verify.
_MT5_INLINE_SCRUB_BUDGET_S: Final[float] = float(
    os.getenv("MT5_VALIDATE_SCRUB_BUDGET_S", "30.0")
)

# Phase 218 (SELFHEAL) - the least envelope the probe may start with after an inline
# scrub (research option B). 75 - 30 - 5 = 40 = this floor, so it holds BY CONSTRUCTION
# with ZERO slack: the clamp below keeps `_MT5_INLINE_SCRUB_BUDGET_S + record` from ever
# exceeding `E - FLOOR`. Accepted residue: a scrub that ends `scrubbed` within a hair
# of its 30 s bound, whose cron row write also runs close to its 5 s ceiling, leaves
# just under 40 s and refuses with `MT5_TERMINAL_NOT_READY`. That refusal is
# recoverable and the mark is already cleared, so the Retry probes at once; the
# measured scrub is about 6 s and a row write takes milliseconds, so it takes both
# terms near their ceilings together. The server worst case stays 20 + 75 + 10 = 105 s
# because the scrub runs INSIDE the envelope (anchored at lease acquisition), not
# beside it. The floor sits BELOW `_MT5_VALIDATE_STAGE_TIMEOUT_S` on purpose: that
# inversion is accepted only when the scrub and the probe are both slow (218-CONTEXT
# "Amended after research" "Budget"); `tests/test_mt5_validate.py` pins it by name.
_MT5_VALIDATE_PROBE_FLOOR_S: Final[float] = float(
    os.getenv("MT5_VALIDATE_PROBE_FLOOR_S", "40.0")
)

# The cron-row write the inline scrub awaits before it returns (`_scrub_under_lease`),
# so it is a real term of the envelope beside the scrub's own wait. Mirrors
# `mt5_terminal_scrub._SCRUB_RECORD_TIMEOUT_S`; pinned equal by test.
_MT5_INLINE_SCRUB_RECORD_S: Final[float] = 5.0


def _check_inline_scrub_budget() -> None:
    """Phase 218 review round 2 (WR-01): name a misconfigured envelope at startup.

    The owed gate clamps the inline scrub's budget to
    `min(budget, deadline - record - probe_floor)`. A clamp at or below
    `_MIN_INLINE_SCRUB_WAIT_S` makes the scrub refuse to start on EVERY owed
    validation (reported as `abandoned`, a timing cause), so the terminal is never
    healed from the wizard. That is a configuration fault, not a timing one: log
    it as an ERROR naming the env knobs. The defaults clamp to 30 s and stay silent.
    """
    clamped = max(
        0.0,
        min(
            _MT5_INLINE_SCRUB_BUDGET_S,
            _MT5_VALIDATE_DEADLINE_S
            - _MT5_INLINE_SCRUB_RECORD_S
            - _MT5_VALIDATE_PROBE_FLOOR_S,
        ),
    )
    if clamped <= _MIN_INLINE_SCRUB_WAIT_S:
        logger.error(
            "MT5 validate envelope misconfigured: the inline scrub budget clamps to "
            "%.0fs, at or below the %.0fs minimum a scrub is started with, so every "
            "owed wizard validation will refuse as abandoned without scrubbing. "
            "Check MT5_VALIDATE_SCRUB_BUDGET_S, MT5_VALIDATE_DEADLINE_S and "
            "MT5_VALIDATE_PROBE_FLOOR_S.",
            clamped,
            _MIN_INLINE_SCRUB_WAIT_S,
        )


_check_inline_scrub_budget()

# The bound on releasing our own transport — deliberately SMALL and deliberately
# OUTSIDE the end-to-end deadline (see the finally block). Mirrors the magnitude of
# services/exchange.py's _ACLOSE_TIMEOUT_S (EXCHANGE_CLOSE_TIMEOUT_S, 10s): giving
# up a socket is not a venue round-trip and must never be given a venue-sized
# budget.
_MT5_RELEASE_TIMEOUT_S: Final[float] = float(os.getenv("MT5_RELEASE_TIMEOUT_S", "10.0"))

# Phase 164.6.6 D-07 part 2 (`H3-MASTER-PASSWORD-MODE: park-after-login`) — the
# least UNSPENT end-to-end deadline a park may start with, and the park's own
# ceiling. DERIVED, never a second hand-set number: an alias of the stage bound
# above, the codebase's own outer bound for ONE stage on this client, sized
# (D-02) as a margin over the client's rpyc `MT5_VALIDATE_REQUEST_TIMEOUT_S` so
# the inner bound fires first and the park thread returns before this does. A
# park started with less could have its ceiling fire with the park still on the
# wire after release: two callers on one MT5 pipe, the W-1 class.
# Cost, stated: at the defaults (75 s deadline, 60 s floor) a validation whose
# connect and probe took longer than 15 s skips the park and alerts
# `budget_exhausted`; that alert rate is the observable, and the founder may move
# the floor. ⚠️ Residual the floor cannot remove: `Mt5Client.login` makes two
# bounded round-trips (`initialize`, then `login`), so the ceiling can still fire
# when both are slow but each inside its own bound, or on a hang outside a bounded
# round-trip; that exit alerts `ceiling`. It is the same assumption this stage
# bound already makes for every probe stage.
# ⛔ The park runs only inside the UNSPENT deadline, so it adds no term to the
# 105 s worst case above.
_MT5_PARK_MIN_BUDGET_S: Final[float] = _MT5_VALIDATE_STAGE_TIMEOUT_S

# The clock the park's budget is read from. A seam, so a test can drive the floor
# boundary exactly without patching the process-wide `time.monotonic`.
_park_clock: Callable[[], float] = time.monotonic

# ⭐ D-24's construction-time ORDERING guard (services/mt5_client.py's __init__)
# raises a plain ``ValueError`` when ANY MT5 IPC ceiling in ``MT5_IPC_TIMEOUTS_MS``
# is not strictly below the rpyc request timeout. That inversion is an OPERATOR
# fault — e.g. someone sets ``MT5_VALIDATE_REQUEST_TIMEOUT_S=40`` while
# ``MT5_VALIDATE_INITIALIZE_TIMEOUT_MS`` stays at its 45 000 default — and it stays
# broken until an operator edits an env var. It is therefore SERVICE-PERMANENT
# (R-1: 500, retryable:false), exactly like the unset-env and malformed-port arms
# below, and NOT the transient bridge fault its raise SITE makes it look like: it
# fires inside the connect ``to_thread``, so by TYPE it is indistinguishable there
# from a refused socket. It is discriminated instead by the guard's own invariant
# SENTENCE.
#
# ⛔ Matching the SENTENCE rather than ``ValueError`` the class is the whole point.
# An unrelated construction ValueError must keep its EXISTING transient
# classification rather than being silently re-labelled a permanent operator fault
# — this arm may only narrow what reaches the 503, never widen what reaches the
# 500. The coupling to that wording is not assumed on trust: the S-13 test drives
# the REAL ``Mt5Client`` guard end to end through this router, so a reworded
# message turns that test RED instead of silently restoring the self-sustaining
# 503 (A-08/A-25: the breaker trips, expires, re-probes and re-trips forever on a
# fault no retry can ever clear).
_MT5_IPC_ORDERING_SENTINEL: Final[str] = "IPC timeout must be strictly below the rpyc"


def _is_ipc_timeout_ordering_inversion(exc: BaseException) -> bool:
    """True iff ``exc`` is D-24's construction-time IPC/rpyc timeout-ordering
    ``ValueError`` — see ``_MT5_IPC_ORDERING_SENTINEL`` for why the discriminator
    is the guard's sentence and not the exception class."""
    return isinstance(exc, ValueError) and _MT5_IPC_ORDERING_SENTINEL in str(exc)


class EncryptKeyRequest(BaseModel):
    exchange: str
    api_key: str
    api_secret: str
    passphrase: str | None = None


async def _validate_sfox_key(api_key: str) -> dict[str, Any]:
    """Validate a sFOX Bearer token via the non-ccxt SfoxClient (SFOX-03).

    Proof-of-auth + read access is a single `get_balances()` (GET
    /v1/user/balance) — a list body (even empty) means the token authenticates
    AND can read. On success we return ``read_only=True`` asserted STRUCTURALLY,
    NOT probed: the SfoxClient adapter has no order/withdraw/transfer surface
    (Phase-118 WR-03, HTTP verb hardcoded to GET) and sFOX exposes no per-key
    scope endpoint, so we NEVER emit a probed ``{read, trade, withdraw}`` triple
    or claim an observed read-only scope (A1 — no invented data).

    Error mapping (F4 — every arm fails CLOSED; NEVER returns {"valid": true},
    and only a genuine 401/403 blames the user's credentials):
      * 401/403 → HTTPException(400, AUTH_FAILED_DETAIL) — the exact same string
        the ccxt AUTH_FAILED arm emits → TS classifyKeyValidationError maps it to
        KEY_AUTH_FAILED with zero TS edits.
      * 429 → HTTPException(400, RATE_LIMITED_DETAIL) — the SAME shared string the
        ccxt RateLimitExceeded arm emits → KEY_RATE_LIMIT. A throttle is upstream,
        not a bad key (recreates the 110.1 honesty fix for sFOX).
      * 5xx or status==0 (transport/shape) → HTTPException(400, NETWORK_ERROR_DETAIL)
        — the SAME shared string the ccxt NetworkError arm emits, mapped identically.
      * a malformed-token ValueError raised by aiohttp at request time (F5) →
        HTTPException(400, AUTH_FAILED_DETAIL): a control-char token IS a
        credential problem, and must not escape as an unhandled 500.

    `api_secret` is intentionally ignored: sFOX auth is a single Bearer token
    (Q1 worker contract), so the branch takes only `api_key`. No proxy is wired
    here (the phase-121 static-IP egress seam is threaded later).
    """
    # IN-01: an empty/whitespace-only Bearer token cannot authenticate.
    # SfoxClient.__init__ raises ValueError("… non-empty api_key") on an empty
    # token (sfox_client.py:108); constructed BELOW the try/finally that
    # ValueError would escape the fail-closed mapping and surface as an unhandled
    # FastAPI 500 (an 8-space token arrives here as "" after analytics-client's
    # trimCredential). Guard up front and fail CLOSED with the SAME AUTH_FAILED
    # string a bad ccxt key emits, so the TS classifyKeyValidationError maps it to
    # KEY_AUTH_FAILED — matching this function's documented fail-closed contract
    # rather than leaking a raw 500. Keeps the ctor's non-empty invariant intact.
    if not api_key or not api_key.strip():
        raise VenueTransientHTTPException(
            status_code=400,
            code="AUTH_FAILED",
            detail=AUTH_FAILED_DETAIL,
            recoverable=False,
        )
    try:
        client = make_sfox_client(api_key, base_url=SFOX_PROD_BASE_URL)
    except ValueError:
        # A CONSTRUCTION-time ValueError is a SERVER egress-proxy misconfig
        # (WORKER_EGRESS_PROXY_URL malformed) — NOT the user's key. It was thrown
        # OUTSIDE the get_balances try below, so it used to escape as an unhandled
        # 500 + Sentry traceback (and pre-fix carried the proxy token in the
        # message). Never a misleading AUTH_FAILED that blames the user's
        # credentials. The factory's ValueError is already secret-free
        # (sfox_factory.py), but do not log it here either.
        #
        # S-01 / PYAPI-05: this is SERVICE-PERMANENT, not transient. A malformed
        # env var stays malformed until an operator edits it, so no retry can
        # ever clear it — the previous 503 made the platform breaker trip,
        # expire, re-probe and re-trip forever (A-08/A-25). R-1: 500,
        # retryable:false. See docs/STATUS_CONTRACT.md.
        logger.error("validate_key: sFOX client construction failed (egress proxy misconfig)")
        raise service_error(
            500,
            "EGRESS_PROXY_MISCONFIGURED",
            dependency="egress-proxy",
            retryable=False,
            detail="The service's outbound proxy is misconfigured. This needs an operator, not a retry.",
        )
    try:
        await client.get_balances()
        return {"valid": True, "read_only": True}
    except SfoxApiError as e:
        if e.status in (401, 403):
            # CONN-05 (Phase 240 plan 03): the flat coded body, the SAME shape the
            # ccxt auth verdict already answers, so one condition has one body on
            # every venue. `detail` is the byte-identical AUTH_FAILED_DETAIL the TS
            # classifier matches on; permanent for these credentials, so
            # `recoverable=False`. Status stays 400 (a caller-request fault).
            raise VenueTransientHTTPException(
                status_code=400,
                code="AUTH_FAILED",
                detail=AUTH_FAILED_DETAIL,
                recoverable=False,
            )
        if e.status == 429:
            # F4: a throttle is an UPSTREAM condition, not bad credentials —
            # recreates the 110.1 honesty fix the ccxt path already made. Emit the
            # SAME shared RATE_LIMITED_DETAIL the ccxt RateLimitExceeded arm emits,
            # so classifyKeyValidationError maps it to KEY_RATE_LIMIT (not the
            # misleading "check your credentials"). Fails CLOSED (never valid:true);
            # logged at WARNING (not exception) since a throttle is not Sentry-grade.
            logger.warning("validate_key: sFOX rate-limited (status=429)")
            # PYAPIFIX2-01 (C1). Flat shape, NOT service_error: this reply is
            # classified by a SUBSTRING CASCADE over body.detail
            # (wizardErrors.ts:936-1035, reached via analytics-client.ts's
            # `error.detail ?? …`), so nesting an envelope under `detail` would
            # stringify to "[object Object]" and regress RATE_LIMITED,
            # PROBE_FAILED and DDOS_PROTECTION to UNKNOWN/500. Same reasoning,
            # same shape as main.py's app-global 429 (PYAPI-08): scalar `detail`
            # byte-unchanged so the TS side needs ZERO change (TS-07 is the
            # negative obligation confirming it), machine `code` beside it so
            # 140.3 can retire the cascade. DO NOT "unify" these seven sites onto
            # service_error.
            #
            # ⚠️ STATUS IS 424, REMAPPED FROM 400 BY 140.3-06 (ledger row TS-32).
            # 424 is CALLER'S EXCHANGE in STATUS_CONTRACT.md §5: the third party
            # THE CALLER NAMED is at fault. A 400 here said the caller's request
            # was malformed, which is a false accusation on every one of these
            # seven arms — the venue failed, not the user.
            #
            # The row's stated `BLOCKED-BY: TS-05` named the WRONG row. The remap
            # is BODY-NEUTRAL: main.py's handler serialises {detail, code,
            # recoverable} from `verdict.status_code` independent of status, and
            # the class guard already admits any 400 <= status < 500, so nothing
            # about the body moves and "[object Object]" is structurally
            # impossible. The real blocker was TS-35 — `classifyKeyValidationError`
            # deriving everything from the message string — and it landed in
            # 140.3-05, which made the wizard read `body.code` first.
            #
            # Breaker-safe by construction: 424 is a 4xx, and
            # src/lib/seam-discriminator.ts classifies it `caller-exchange` /
            # `counts:false` / `breakerKey:null`, so a Binance outage cannot open
            # OUR breaker. This flat shape carries no `dependency` — unlike the
            # nested `service_error(424, …)` form, whose `_validate` arm REQUIRES
            # a venue slug there — so the two 424 shapes cannot be confused and
            # the venue vocabulary never collides with SERVICE_DEPENDENCIES.
            raise VenueTransientHTTPException(
                status_code=424,
                code="RATE_LIMITED",
                detail=RATE_LIMITED_DETAIL,
                recoverable=True,
            )
        # 5xx (exchange down) or status==0 (transport/shape blip): an UPSTREAM /
        # transport problem, never the user's key. Same shared NETWORK_ERROR_DETAIL
        # the ccxt NetworkError arm emits so the TS classifier maps it identically.
        # Still fails CLOSED; WARNING-level (mirrors the ccxt transient arms) so a
        # transient blip no longer spams Sentry via logger.exception.
        logger.warning("validate_key: sFOX transient upstream failure (status=%s)", e.status)
        # PYAPIFIX2-01 (C2) — see the C1 block above for the shape rationale. The
        # code matches what the copy already says; vocabulary reused, never
        # re-minted.
        raise VenueTransientHTTPException(
            status_code=424,
            code="NETWORK_UNAVAILABLE",
            detail=NETWORK_ERROR_DETAIL,
            recoverable=True,
        )
    except ValueError:
        # F5: a token with an embedded control char (\n / \r survive
        # trimCredential, which strips only LEADING/TRAILING whitespace) makes
        # aiohttp raise a bare ValueError("Forbidden control character in
        # header ...") at request time — neither SfoxApiError nor
        # aiohttp.ClientError, so it would otherwise escape this function as an
        # unhandled FastAPI 500 (same class as the IN-01 empty-token wart). A
        # malformed token IS a credential problem: fail CLOSED with the honest
        # AUTH_FAILED classification (400 → KEY_AUTH_FAILED), never a 500.
        # Deliberately DO NOT log the exception: aiohttp's message can embed the
        # offending header value (the token), so this branch never writes it
        # anywhere. Fails CLOSED — never returns {"valid": true}.
        raise VenueTransientHTTPException(
            status_code=400,
            code="AUTH_FAILED",
            detail=AUTH_FAILED_DETAIL,
            recoverable=False,
        )
    finally:
        await client.aclose()


@dataclass
class _Mt5ValidateTrace:
    """The categorical result of ONE validate, carried out to the terminal event.

    153.3 / D-32. Every arm of ``_validate_mt5_key_probe`` writes its verdict
    here on the way past, and the wrapper below emits it exactly once. A dataclass
    rather than a ``nonlocal`` because ``_connect_and_probe`` is a nested
    coroutine and three of the ten categories are produced inside it.

    ``outcome`` deliberately starts at ``"unknown"``: an arm that forgets to set
    it produces a VISIBLE ``outcome="unknown"`` in the telemetry rather than
    silently borrowing a neighbouring category and corrupting the counts a
    Phase-155 histogram is built from.
    """

    outcome: str = "unknown"
    terminal_key: str | None = None


async def _validate_mt5_key(
    api_key: str, api_secret: str, passphrase: str | None
) -> dict[str, Any]:
    """Time the WHOLE validate and emit exactly ONE categorical outcome event.

    153.3 / D-32 + D-27. This is a thin bracket over ``_validate_mt5_key_probe``
    (which holds the contract — read its docstring). It exists as a separate
    frame for one structural reason: the "emits on EVERY path" property is then
    inherited from a ``finally`` at the function boundary rather than re-derived
    at fifteen raise sites.

    ⚠️ The obvious alternative — hanging the emission off the release's
    ``finally`` — measures the wrong population. That block lives INSIDE the
    terminal lease, so it never runs for the two categories that never reach the
    terminal at all: ``lease_busy`` (refused at the acquisition bound) and
    ``gateway_unconfigured`` (refused before any client is built). Those are
    exactly the outcomes an operator most needs counted.

    The event carries the categorical ``outcome`` and ``duration_ms`` only —
    Phase 155 groups by the former to get a p50/p95 per verdict, which is what
    turns the PROVISIONAL 45 000/55/60/75/20/10 chain into a measured one.
    ⛔ No login, password or broker server: see ``emit_mt5_stage_event``'s closed
    allow-list (T-153.3-23).
    """
    trace = _Mt5ValidateTrace()
    started_at = time.perf_counter()
    try:
        return await _validate_mt5_key_probe(api_key, api_secret, passphrase, trace)
    finally:
        emit_mt5_stage_event(
            "validate",
            started_at,
            # `ok` is the SUCCESS predicate, not "no exception": every other
            # category below raises, and a master-password rejection is a correct
            # verdict but not a successful validation.
            ok=trace.outcome == "read_only",
            terminal_key=trace.terminal_key,
            outcome=trace.outcome,
        )


async def _validate_mt5_key_probe(
    api_key: str, api_secret: str, passphrase: str | None, trace: _Mt5ValidateTrace
) -> dict[str, Any]:
    """Validate an MT5 investor login via the Phase-134 read-only ``Mt5Client``
    (RPyC facade) — the MT5SRC-02 worker half.

    This is the ``is_mt5`` clone of ``_validate_sfox_key`` (same fail-CLOSED
    posture: every arm 400s and NEVER returns ``{"valid": true}`` on any failure),
    with the MT5-specific divergences:

    Credential-slot reuse (the ONE MT5 wrinkle, documented LOUDLY at the encrypt
    chokepoint below): login -> ``api_key``, investor password -> ``api_secret``,
    broker server -> ``passphrase``. No new columns; the Next.js caller populates
    these slots in this order and this branch reads them back identically.

    read_only=True is asserted STRUCTURALLY (the sFOX A1 posture): ``Mt5Client``
    composes ONLY read methods + the ``order_check`` probe, exposes no trade
    surface and no ``__getattr__`` passthrough — so this NEVER emits a probed
    ``{read, trade, withdraw}`` scope triple. On TOP of that structural guarantee
    it runs a BEHAVIORAL investor-vs-master probe sFOX has no analog for: a
    trade-capable (master) login is REJECTED with a targeted 400 and is NEVER
    persisted (the TS caller only proceeds to /encrypt-key after ``valid:true``).

    THREE distinguishable failure paths (each pinned to the exact 135-01 contract
    string so the TS ``classifyKeyValidationError`` substring matcher routes them
    with zero TS edits):
      * bad creds -> ``AUTH_FAILED_DETAIL`` (KEY_AUTH_FAILED byte-identity)
      * master (trade-capable) login -> ``MT5_MASTER_PASSWORD_DETAIL`` (persisted
        NOTHING)
      * wrong / missing broker server -> ``MT5_WRONG_SERVER_DETAIL``

    The synchronous RPyC probe runs off the event loop
    (``asyncio.to_thread`` + a ``wait_for`` ceiling) — a blocking round-trip on
    the loop reopens the v1.11 WEDGE-01 wedge (T-135-12). The forbidden
    trade-submit method (named here in prose only, without call parentheses, so
    the grep gate stays clean) is NEVER wrapped — the probe is ``order_check``
    only.
    """
    # Offline pre-probe credential-shape validation via the ONE mt5_validation
    # seam (server-required, numeric login, non-blank password, in the canonical
    # server->login->password ordering). BOTH this router and Mt5Adapter.validate
    # call parse_mt5_credentials, so every missing/blank combination classifies
    # IDENTICALLY on the two paths and cannot drift (WR-01). Guard BEFORE any
    # client construction — never a live probe on a structurally-invalid request.
    try:
        login, investor_pw, server = parse_mt5_credentials(
            api_key, api_secret, passphrase
        )
    except Mt5ValidationError as e:
        # wrong_server -> the required/mismatched broker-server copy
        # (distinguishable from bad-password by wording, so the wizard surfaces a
        # distinct remedy); auth -> the byte-identical AUTH_FAILED string a bad
        # ccxt key emits (-> KEY_AUTH_FAILED, zero TS edits). Both fail CLOSED with
        # a 400, never a 500, never {"valid": true}.
        if e.kind == "wrong_server":
            trace.outcome = "wrong_server"
            raise VenueTransientHTTPException(
                status_code=400,
                code="MT5_WRONG_SERVER",
                detail=MT5_WRONG_SERVER_DETAIL,
                recoverable=False,
            )
        trace.outcome = "auth"
        raise VenueTransientHTTPException(
            status_code=400,
            code="AUTH_FAILED",
            detail=AUTH_FAILED_DETAIL,
            recoverable=False,
        )

    # Gateway config: a missing/malformed MT5_VALIDATION_GATEWAY_HOST /
    # MT5_VALIDATION_GATEWAY_PORT is a SERVER misconfig, NEVER the user's key —
    # mirror the sfox construction-time posture. Log secret-free (no login/pw/server
    # values), never a misleading AUTH_FAILED.
    #
    # ⭐ Phase 164.6.6 D-02 — a validation leases the VALIDATION terminal, read
    # through `read_env_validation_gateway_endpoint`, so an onboarding login can no
    # longer switch the terminal that serves live jobs. ⛔ D-05: with the validation
    # endpoint absent this REFUSES and alerts; it never falls back to
    # MT5_GATEWAY_HOST / MT5_GATEWAY_PORT, which would silently restore the eviction.
    #
    # S-02 / S-03 / PYAPI-05: SERVICE-PERMANENT. Unset env is deterministic — it
    # is exactly half of A-01, where the 503 tripped the ONE global breaker key
    # and denied every Deribit user over an MT5 config gap. R-1: 500,
    # retryable:false. The genuinely transient MT5 arms are S-04/S-05 below.
    #
    # ⭐ Phase 164.6.6.3.2 D-01 (2026-10-07) — the three ENV-GAP arms (this one, the
    # empty known-server list below, and the inverted IPC timeout chain in
    # `_connect_and_probe`) now carry their OWN wire code, MT5_VALIDATION_UNCONFIGURED,
    # so the wizard can say the connection is not set up on our side. The D-31
    # `undetermined` arm alone keeps MT5_GATEWAY_UNCONFIGURED: there the terminal ran
    # and refused to classify, and a "not set up" card would be false. Status, body
    # shape, dependency, retryable and the detail string are unchanged; only the code
    # literal moved.
    endpoint = read_env_validation_gateway_endpoint()
    if endpoint is None:
        # D-05's ALERT, fired BEFORE the refusal; it never raises.
        alert_mt5_validation_gateway_unconfigured(site=SITE_VALIDATE_WIZARD)
        logger.error(
            "validate_key: MT5 validation gateway not configured or port malformed "
            "(server misconfig)"
        )
        trace.outcome = "gateway_unconfigured"
        raise service_error(
            500,
            "MT5_VALIDATION_UNCONFIGURED",
            dependency="mt5-gateway",
            retryable=False,
            detail="The MetaTrader gateway is not configured. This needs an operator, not a retry.",
        )
    host, port = endpoint

    # ⭐ Phase 164.6.6.3 D-09 / D-10 / D-11 / D-14 — the KNOWN-SERVER pre-check.
    # An unlisted broker server used to reach the terminal, hang for the whole 45.6 s
    # chain and then be named as bad credentials (a spoof of the cause). It is now
    # refused here, by the ONE shared check the worker adapter calls too (PARITY-01).
    #
    # PLACEMENT (RESEARCH Pitfall 7): after the kill switch and the
    # validation-endpoint check, so an MT5-disabled or unconfigured service still
    # answers its own cause, and BEFORE the client, the lease and `login_attempted`,
    # so nothing touches a terminal for a server we have no terminal set up for.
    #
    # `recoverable=True`: a corrected spelling, or our adding the server, clears it,
    # and nothing was sent to the broker. D-11: a LISTED server's login-stage -10005
    # keeps answering SIGN_IN_FAILED below — this arm never sees it.
    #
    # An EMPTY effective list is OUR misconfiguration (D-14 fails closed): it answers
    # the existing MT5_GATEWAY_UNCONFIGURED 500 body, never "your server is
    # unknown". That gives the wire code its FIFTH router emitter (after the ~531,
    # ~686, port-malformed and D-31 ~1159 sites); Phase 164.6.6.3.2 owns its wizard
    # mapping.
    #
    # ⛔ CORRECTED 2026-10-07 (Phase 164.6.6.3.2 D-01): the paragraph above called this
    # arm the FIFTH emitter of MT5_GATEWAY_UNCONFIGURED and left its wizard mapping to
    # this phase. It now answers MT5_VALIDATION_UNCONFIGURED, with the other two env-gap
    # arms, so the wizard names the cause; the D-31 arm alone keeps the old code.
    # "We have been alerted" holds here because `assert_mt5_server_known` logs ERROR and
    # calls `_capture_server_unknown_once` on its unconfigured path before it raises.
    # The original sentences are kept as lineage.
    try:
        assert_mt5_server_known(server, site=SITE_VALIDATE_WIZARD)
    except Mt5ServerUnknownError:
        trace.outcome = "server_unknown"
        raise VenueTransientHTTPException(
            status_code=424,
            code="MT5_SERVER_UNKNOWN",
            detail=MT5_SERVER_UNKNOWN_DETAIL,
            recoverable=True,
        )
    except Mt5KnownServersUnconfigured:
        trace.outcome = "gateway_unconfigured"
        raise service_error(
            500,
            "MT5_VALIDATION_UNCONFIGURED",
            dependency="mt5-gateway",
            retryable=False,
            detail="The MetaTrader gateway is not configured. This needs an operator, not a retry.",
        )

    # D-03 — the probe is ONE bounded unit. Connect and probe were previously timed
    # SEPARATELY at the same ceiling (and so was the close), so the honest worst case
    # was ~3x it before any terminal contention — a number no client budget was ever
    # set against. They now share a single end-to-end deadline; each keeps its own
    # inner stage ceiling so the inner-fires-first ordering (D-02) survives and a
    # timeout is still attributable to a STAGE.
    #
    # `client` is assigned from inside this coroutine so the finally below can
    # release it even when the END-TO-END deadline fires mid-probe. Keeping that
    # release outside the deadline is load-bearing — see the finally's own comment.
    client: Mt5Client | None = None
    # ⭐ Phase 164.6.6 D-07 part 2 — the park gate's three facts, published from
    # inside `_connect_and_probe` the same way `client` is (see the park in the
    # finally below). `probe_thread_done` is set by the probe THREAD itself, so it
    # measures "in flight" directly rather than by which exception arrived.
    login_attempted = False
    probe_thread_done = threading.Event()
    probe_disqualified: str | None = None
    # How the validation ended, for the park's alert level (founder decision,
    # CONTEXT D-07 part 2 "Park alert level"): True only on the two arms where
    # the validation itself hit a bridge glitch (C5 and D-15 below).
    validation_hit_glitch = False

    async def _connect_and_probe() -> tuple[
        dict[str, Any], dict[str, Any], dict[str, Any] | None
    ]:
        nonlocal client, login_attempted, probe_disqualified, validation_hit_glitch

        # STAGE 1 — connect.
        #
        # RED-TEAM: Mt5Client.__init__ opens the RPyC socket SYNCHRONOUSLY (a
        # blocking connect). Run construction — and the release in the finally — OFF
        # the event loop under a ceiling; a hung/unreachable gateway connect on the
        # loop would wedge FastAPI / healthz (the v1.11 WEDGE-01 class), exactly what
        # the probe body already guards. A connect failure is a server/bridge fault,
        # never the user's key.
        #
        # D-25: the INTERACTIVE chain is passed per-instance. Raising the module
        # constants instead would lengthen the SEQUENTIAL worker's chain too and
        # reopen WEDGE-01 for every job; the worker keeps 30s / 20 000ms.
        #
        # S-04 / S-05 / PYAPI-05: these two are the GENUINELY transient MT5 arms —
        # the gateway restarts on every deploy — so they stay 503. What they gain is
        # the dependency name (so 140.2 keys the breaker on `mt5-gateway` instead of
        # the single global `breaker:railway` that made A-01 a platform outage) and
        # an honest Retry-After from the ONE literal table in
        # services/error_contract.py.
        try:
            connected = await asyncio.wait_for(
                asyncio.to_thread(
                    lambda: Mt5Client(
                        host,
                        port,
                        request_timeout_s=MT5_VALIDATE_REQUEST_TIMEOUT_S,
                        initialize_timeout_ms=_MT5_VALIDATE_INITIALIZE_TIMEOUT_MS,
                        login_timeout_ms=_MT5_VALIDATE_LOGIN_TIMEOUT_MS,
                    )
                ),
                timeout=_MT5_VALIDATE_STAGE_TIMEOUT_S,
            )
        except asyncio.TimeoutError:
            logger.warning("validate_key: MT5 gateway connect timed out (bridge hung)")
            trace.outcome = "gateway_unreachable"
            raise service_error(
                503,
                "MT5_GATEWAY_UNREACHABLE",
                dependency="mt5-gateway",
                retryable=True,
                retry_after=RETRY_AFTER_SECONDS["mt5-gateway"],
                detail="The MetaTrader gateway is not responding. Try again shortly.",
            )
        except Mt5SessionAbandoned:
            # ⭐ WIZFORM-ABANDON / 153.6 B2 (D-15). `Mt5SessionAbandoned` is a
            # PLAIN `Exception` by design (D-42, so no credential-classify arm can
            # absorb an operator-side refusal into a user verdict) — which means
            # it matches NONE of the arms around it and is caught by the broad
            # `except Exception as connect_err:` below. THE CONSTRUCTION FENCE
            # RAISES IT FROM INSIDE THIS `to_thread` (D-36 AMENDED (ii): the
            # lease-occupancy ContextVar, checked pre- AND post-connect), so this
            # is a live arrival and not a theoretical one.
            #
            # ⚠️ THIS IS NOT ARM-REORDERING. The dedicated D-40 arm already in
            # this file sits on the STAGE-2 probe `try`, a different block
            # entirely; the connect stage had no arm of its own at all.
            #
            # ⛔ WHY 424 AND NEVER THE 503 BELOW — the whole of B2. A 503 carrying
            # `dependency="mt5-gateway"` is not merely a status: it is one of
            # exactly THREE sites that COUNT toward `breaker:mt5-gateway`
            # (`src/lib/resilient-fetch.ts`), where a 424 counts nowhere. An
            # abandoned construction is OUR OWN zombie thread outliving its lease
            # — it says nothing whatever about the gateway's health, and the very
            # next request clears it by taking a fresh lease. Answered 503 it
            # casts votes to trip the breaker against a healthy gateway, and every
            # user's MT5 validate is then told "the gateway is not responding, try
            # again shortly" for a fault no retry of theirs caused.
            #
            # ⚠️ NOBODY REACHES THIS ON THE GENUINELY ABANDONED PATH. There the
            # caller has already unwound, so asyncio discards the zombie's raise
            # (D-39 — which is why the fence LOGS as well as raising). This arm
            # exists for the FALSE-POSITIVE path: a legitimate caller that trips
            # the fence must be told "transient, retry".
            #
            # Disposition is byte-mirrored from the stage-2 D-40 arm: the route's
            # EXISTING transient shape, minting no new user-facing code (153.1
            # owns that table), `trace.outcome` staying inside the existing
            # category set — the same discipline the `_is_ipc_timeout_ordering_
            # inversion` branch below follows. WARNING (not exception) — a fence
            # refusal is a designed outcome, not a Sentry-grade fault — and it
            # names the DECISION only: no host, port, terminal key, generation
            # number or credential (S2 / WIZFORM-03 / T-134-01).
            logger.warning(
                "validate_key: MT5 session was abandoned by its own lease "
                "during connect — classified transient (WIZFORM-ABANDON / B2)"
            )
            trace.outcome = "transient"
            raise VenueTransientHTTPException(
                status_code=424,
                code="NETWORK_UNAVAILABLE",
                detail=NETWORK_ERROR_DETAIL,
                recoverable=True,
            )
        except Exception as connect_err:  # noqa: BLE001 — connect failure is server/bridge, not the key
            # ⭐ NOT every construction failure is a bridge fault. D-24's ordering
            # guard fires INSIDE this to_thread, and answering it 503 reports a
            # PERMANENT misconfiguration as a transient outage: every MT5 validate
            # then says "the gateway is not responding, try again shortly" while
            # keying the `mt5-gateway` breaker, which trips, expires, re-probes and
            # re-trips forever because no retry can edit an env var
            # (A-08/A-25/C-17). This file already documents the correct treatment
            # for exactly this class at the sFOX construction arm and at the
            # unset-env / malformed-port arms above: 500, retryable:false, the same
            # "needs an operator, not a retry" copy. The guard fires CORRECTLY —
            # only its translation on the way out was wrong.
            #
            # Code and dependency are REUSED, never re-minted (153.1 owns the
            # user-facing code table), and `outcome` stays inside the existing
            # category set: an inverted timeout chain IS a gateway that is not
            # correctly configured, refused before any client exists.
            #
            # ⛔ CORRECTED 2026-10-07 (Phase 164.6.6.3.2 D-01, D-07): the code is no
            # longer reused from the endpoint arm's old literal. This arm answers
            # MT5_VALIDATION_UNCONFIGURED with the other two env-gap arms, and the
            # D-31 arm alone keeps MT5_GATEWAY_UNCONFIGURED. The wizard card for the
            # new code says "we have been alerted", and this arm only LOGGED, so it now
            # makes a windowed Sentry capture before it raises. The original sentences
            # above are kept as lineage.
            if _is_ipc_timeout_ordering_inversion(connect_err):
                # Names the fault class only — no timeout values, no login,
                # password or broker server (T-153.3-15).
                logger.error(
                    "validate_key: MT5 IPC/rpyc timeout ordering inverted "
                    "(server misconfig) — permanent, not a bridge outage"
                )
                alert_mt5_validation_timeout_chain_inverted(site=SITE_VALIDATE_WIZARD)
                trace.outcome = "gateway_unconfigured"
                raise service_error(
                    500,
                    "MT5_VALIDATION_UNCONFIGURED",
                    dependency="mt5-gateway",
                    retryable=False,
                    detail="The MetaTrader gateway is not configured. This needs an operator, not a retry.",
                )
            logger.warning("validate_key: MT5 gateway connect failed (server/bridge)")
            trace.outcome = "gateway_unreachable"
            raise service_error(
                503,
                "MT5_GATEWAY_UNREACHABLE",
                dependency="mt5-gateway",
                retryable=True,
                retry_after=RETRY_AFTER_SECONDS["mt5-gateway"],
                detail="The MetaTrader gateway is not responding. Try again shortly.",
            )
        # Publish the client to the enclosing scope IMMEDIATELY: from this line on a
        # fired deadline must still find something to release.
        client = connected

        # STAGE 2 — login + read + probe.
        #
        # Mt5Client is SYNCHRONOUS blocking RPyC. Run the login+read+probe body off
        # the event loop and bound it with its own stage ceiling so a hung terminal
        # can never wedge the loop / healthz (WEDGE-01, T-135-12).
        # ⭐ 153.6 / PARITY-01. The login+read+probe MECHANICS live in ONE module,
        # `services/mt5_probe.py`, which `services/ingestion/mt5.py` calls too.
        # Until this extraction each path carried its own hand-written copy of the
        # three bodies below, and 153.3 landed three fixes here that never reached
        # the worker (A1 the terminal short-circuit, A2 the class-only broad arm,
        # A3 the operator-fault refusal). A fix can no longer land once.
        #
        # ⛔ ONLY the mechanics moved. Every DISPOSITION stays here — the
        # service_error / VenueTransientHTTPException / HTTPException arms below,
        # and `trace.outcome` — because they are this path's HTTP contract and the
        # adapter's are deliberately different. So does the bounded lease
        # (`_MT5_LEASE_WAIT_S`, the interactive bound) and this path's own stage
        # timeout: both DIVERGE from the worker's on purpose (D-03/D-26) and their
        # rationale is written at the sites.
        def _probe() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any] | None]:
            try:
                return run_probe(
                    connected,
                    login=login,
                    investor_pw=investor_pw,
                    server=server,
                    log_prefix="validate_key",
                    site=SITE_VALIDATE_WIZARD,
                )
            finally:
                # Set by THIS thread when `run_probe` exits, however it exits.
                probe_thread_done.set()

        # `run_probe`'s first step is the login, so from here on a terminal may
        # hold the user's session.
        login_attempted = True
        try:
            return await asyncio.wait_for(
                asyncio.to_thread(_probe), timeout=_MT5_VALIDATE_STAGE_TIMEOUT_S
            )
        except asyncio.TimeoutError:
            # A hung upstream bridge — transient, not the user's key. Fail CLOSED
            # with the shared NETWORK detail (mirrors the sfox transient arm);
            # WARNING (not exception) so a blip does not spam Sentry.
            logger.warning("validate_key: MT5 probe timed out (upstream bridge hung)")
            trace.outcome = "transient"
            # PYAPIFIX2-01 (C3) — see the C1 block for the shape rationale. This
            # arm and the two below were found by the BEHAVIOURAL predicate, not
            # by the consumer list: `_validate_mt5_key` never calls
            # `validate_key_permissions`, so a call-graph enumeration misses all
            # three even though they are structurally identical to C2.
            raise VenueTransientHTTPException(
                status_code=424,
                code="NETWORK_UNAVAILABLE",
                detail=NETWORK_ERROR_DETAIL,
                recoverable=True,
            )
        except Mt5SessionAbandoned:
            # D-07 part 2: the lease fence fired on this session. No park.
            probe_disqualified = "probe_session_abandoned"
            # ⭐ WIZFORM-ABANDON / D-40. `Mt5SessionAbandoned` is a PLAIN
            # `Exception` by design (D-42, so no credential-classify arm can
            # absorb an operator fault into a user verdict) — which means it
            # matches NONE of the arms around it and none of the outer handlers
            # either. Without this arm it left as an unhandled bodyless 500, and
            # under STATUS_CONTRACT R-1 a 500 says SERVICE-PERMANENT, "do not
            # retry". That is the exact inverse of the truth: an abandoned
            # session is the most retryable condition in this subsystem, because
            # the next request simply gets a fresh lease.
            #
            # ⚠️ NOBODY REACHES THIS ON THE GENUINELY ABANDONED PATH. There the
            # caller has already unwound, so asyncio discards the zombie's raise
            # (`_copy_future_state` returns early on a cancelled destination) —
            # which is why the sink LOGS as well as raising (D-39). This arm
            # exists for the FALSE-POSITIVE path: a legitimate caller that trips
            # the fence must be told "transient, retry", never "your key or your
            # broker server is wrong" and never "permanent".
            #
            # Disposition is byte-mirrored from the stage-timeout arm above: the
            # route's EXISTING transient shape, minting no new user-facing code
            # (153.1 owns that table). WARNING (not exception) — a fence refusal
            # is a designed outcome, not a Sentry-grade fault — and it names the
            # decision only: no host, port, terminal key, generation number or
            # credential (WIZFORM-03 / T-134-01).
            logger.warning(
                "validate_key: MT5 session was abandoned by its own lease "
                "mid-probe — classified transient (WIZFORM-ABANDON / D-40)"
            )
            trace.outcome = "transient"
            raise VenueTransientHTTPException(
                status_code=424,
                code="NETWORK_UNAVAILABLE",
                detail=NETWORK_ERROR_DETAIL,
                recoverable=True,
            )
        except Mt5AccountMismatchError as exc:
            # D-07 part 2: another actor switched the terminal mid-probe. No park.
            if isinstance(exc, Mt5ServerMismatchError):
                # WR-02 (225 PR-2c): the SERVER bracket refused — the session is on
                # another broker server than requested. Not a concurrency race, and
                # it must not read as one in the log, the trace or the park alert
                # (Task 3's revert gate reads this line). No login, no server value.
                probe_disqualified = "probe_server_mismatch"
                logger.warning(
                    "validate_key: MT5 session not on the requested broker server "
                    "— failing closed transient"
                )
                trace.outcome = "transient_server_mismatch"
                # Phase 265 (founder ruling 2026-12-06, "New retryable message"): its
                # own code, not NETWORK_UNAVAILABLE. The refusal is deterministic for
                # a wrong name, so "network blip, try again" misled; but the aliasing
                # case (one trade server under several access-point names) is
                # unmeasured, so it stays RECOVERABLE and never becomes the
                # permanent MT5_WRONG_SERVER. Covers a different server AND none.
                raise VenueTransientHTTPException(
                    status_code=424,
                    code="MT5_SERVER_MISMATCH",
                    detail=MT5_SERVER_MISMATCH_DETAIL,
                    recoverable=True,
                )
            else:
                probe_disqualified = "probe_account_mismatch"
                # RED-TEAM: a concurrent validate re-logged the shared terminal
                # onto another account mid-probe — an INFRA/concurrency fault,
                # never the user's key. Fail CLOSED transient (never valid, never
                # auth-failed, never a wrong-account verdict). No account values
                # in the log line.
                logger.warning(
                    "validate_key: MT5 terminal account mismatch mid-probe "
                    "(concurrent validate) — failing closed transient"
                )
                trace.outcome = "transient"
            # PYAPIFIX2-01 (C4) — see the C1 block for the shape rationale.
            raise VenueTransientHTTPException(
                status_code=424,
                code="NETWORK_UNAVAILABLE",
                detail=NETWORK_ERROR_DETAIL,
                recoverable=True,
            )
        except Mt5ClientError as e:
            # Classify via the ONE mt5_validation seam. NEVER log the interpolated
            # remote text (it can carry the scrubbed code only) and never
            # login/pw/server values.
            kind = classify_mt5_login_error(e)
            if kind == "auth":
                trace.outcome = "auth"
                raise VenueTransientHTTPException(
                    status_code=400,
                    code="AUTH_FAILED",
                    detail=AUTH_FAILED_DETAIL,
                    recoverable=False,
                )
            if kind == "wrong_server":
                trace.outcome = "wrong_server"
                raise VenueTransientHTTPException(
                    status_code=400,
                    code="MT5_WRONG_SERVER",
                    detail=MT5_WRONG_SERVER_DETAIL,
                    recoverable=False,
                )
            # transient. 167-CREDTRUST (D-05, D-07) narrows this tail, and only
            # this tail, out of the file's nine `NETWORK_UNAVAILABLE` sites. The
            # other eight (stage timeout, the abandoned-session fence, the
            # account-mismatch bracket, and the sFOX/ccxt/portfolio arms) are
            # transport, lease or concurrency faults where no sign-in is
            # implicated. Their `code=` stays byte-unchanged.
            #
            # ⭐ WR-01 — and even here, ONLY A LOGIN-STAGE REFUSAL is a sign-in
            # failure. `run_probe` runs login → account_info → terminal_info →
            # order_check → account_info inside this one `try`, so a post-login
            # read failing (an IPC timeout on `order_check`, say) arrives here
            # AFTER the credential was accepted. `is_mt5_login_refusal` is the
            # ONE predicate the holdings poll applies to the same boundary: the
            # terminal answered `login()` itself falsy AND the code is not one
            # of the -10000…-10004 IPC-infrastructure codes or the success code
            # 1. Every other transient keeps the pre-167 answer,
            # NETWORK_UNAVAILABLE with `recoverable=True`.
            #
            # ⭐ D-17 — a login-stage -10005 IS a sign-in refusal and reaches
            # SIGN_IN_FAILED. D-08 names it as the measured wrong-password
            # mechanism (a modal login dialog blocking IPC). The classifier call
            # above cannot pre-empt it: its code-gate answers "transient" for
            # -10005, which is this tail, and only then does the predicate split
            # it. The marker is raised only after `initialize()` attached, so a
            # terminal that is already wedged fails at `initialize()` as a plain
            # `Mt5ClientError` and keeps NETWORK_UNAVAILABLE.
            # ⚠️ MERGE NOTE 2026-09-23 (164.6.5 MT5VALIDATEWEDGE integrated): that
            # already-wedged terminal now answers MT5_TERMINAL_UNRESPONSIVE (500,
            # not retryable) when its code is -10004/-10005, via the 164.6.5 arm
            # inside the not-a-refusal branch below. It is still NOT a sign-in
            # failure, which is what D-17 decides; and it no longer offers the
            # Retry that D-08 names as the harmful action against a wedged
            # terminal. Every non-IPC transient keeps NETWORK_UNAVAILABLE.
            #
            # WARNING with the scrubbed code only.
            trace.outcome = "transient"
            if not is_mt5_login_refusal(e):
                # 164.6.5 / criterion 5 (D-12/D-13) — an IPC transport fault: OUR OWN
                # terminal bridge, never the caller's key. `classify_mt5_login_error`
                # code-gates -10004/-10005 into its "transient" bucket (164.5.4 /
                # D-02: its three-way contract is pinned and must not grow a fourth
                # class), so this arm asks the narrower question directly, on the
                # SAME code tuple, BEFORE the generic transient tail below.
                #
                # MEASURED 2026-09-21: a wedged gateway terminal answered -10005
                # across two retries 45s and 55s apart — one with CORRECT
                # credentials — and stayed wedged 1h39m. The generic transient copy
                # below says "try again in a moment", which was false both times: no
                # retry from the wizard could ever have cleared this. 500,
                # retryable=False, dependency named — an operator, not a retry,
                # clears it, following the gateway-unconfigured arm's shape above.
                # Fails CLOSED and reaches no persistence, like every other arm of
                # this function.
                #
                # ⚠️ MERGE NOTE 2026-09-23 — 164.6.5 integrated with Phase 167
                # CREDTRUST (shipped first, live in PROD). This arm now sits INSIDE
                # 167's not-a-login-refusal branch, so a login-stage refusal —
                # including a login-stage -10005, which 167 D-17 routes to
                # SIGN_IN_FAILED — never reaches it. It decides only the IPC-coded
                # faults 167 left on the transport answer: an `initialize()`
                # failure (where an already-wedged terminal answers, which is what
                # the measured retries above hit), a login-stage -10004, and a
                # post-login read timing out. The login-stage -10005 overlap is
                # recorded in the merge commit body for a founder decision.
                if is_ipc_transport_fault(e):
                    # 164.6.5 review round 1 / SFH-08 + WR-06 — LOGGED AT ERROR,
                    # on the D-15 arm's reasoning below: this is THE SHARED
                    # TERMINAL SERVING EVERY CLIENT, not one user's refusal, and
                    # the user's card says "tell us". At WARNING it was no Sentry
                    # event, and this path does not trigger the heal, so nothing
                    # reached an operator. The Next-side key routes also page it
                    # (`OUR_DEFECT_KEY_ERROR_CODES`). Codes only, as before.
                    # ⛔ CORRECTED 2026-09-25 (164.6.5 review round 2 / R2-SFH-10):
                    # the sentence above was true for two of the three routes —
                    # `keys/[id]/rotate-secret` only logged it — and is true for
                    # all three now that that route captures the same set. So one
                    # wedged validate is TWO Sentry events (this line and the Next
                    # capture). Recorded as noise and kept: this one carries the
                    # IPC code, the Next one the key route the user was on.
                    logger.error(
                        "validate_key: MT5 terminal IPC transport fault (code=%s)",
                        e.code,
                    )
                    trace.outcome = "terminal_unresponsive"
                    # ⛔ CORRECTED 2026-09-25 (164.6.5 review round 1 / WR-05): the
                    # detail said "This needs an operator, not a retry", which
                    # asserted permanence. -10004 (bridge not attached) clears on a
                    # gateway redeploy, -10005 is what this phase's heal recycles,
                    # and the recycle's own relaunch window answers both. The detail
                    # now matches the wizard copy: NOT NOW and OURS, and a later
                    # attempt can succeed. `retryable=False` stands — it describes
                    # an IMMEDIATE retry, which is the harmful action (167 D-08).
                    raise service_error(
                        500,
                        "MT5_TERMINAL_UNRESPONSIVE",
                        dependency="mt5-gateway",
                        retryable=False,
                        detail=(
                            "The MetaTrader terminal we use to check this key "
                            "stopped answering. This is ours to fix: an immediate "
                            "retry will not help, but a later attempt can succeed."
                        ),
                    )
                logger.warning(
                    "validate_key: MT5 transient upstream failure, not a "
                    "login-stage refusal (code=%s)",
                    e.code,
                )
                # The C5 arm: the validation ended on a bridge glitch. Decided by
                # the same predicate the park applies to its own error.
                validation_hit_glitch = is_bridge_glitch(e)
                # PYAPIFIX2-01 (C5, post-login / transport half) — the pre-167
                # answer, byte-for-byte.
                raise VenueTransientHTTPException(
                    status_code=424,
                    code="NETWORK_UNAVAILABLE",
                    detail=NETWORK_ERROR_DETAIL,
                    recoverable=True,
                )
            logger.warning(
                "validate_key: MT5 sign-in refused at the login stage (code=%s)",
                e.code,
            )
            # PYAPIFIX2-01 (C5) — see the C1 block for the shape rationale.
            # ⚠️ `recoverable=False` DIVERGES from the sibling MT5 arms' hardcoded
            # `recoverable=True` above — deliberately. 167-PATTERNS Pattern
            # Assignment 5 names the hazard that the wire `recoverable` flag and
            # the TypeScript-derived Retry (`buildEnvelope`, src/lib/envelope.ts)
            # can disagree invisibly; here they are made to AGREE. Only a
            # login-stage refusal reaches this raise: the terminal received the
            # credential and answered `login()` falsy, either with a sign-in
            # code (0, -6, …) or with -10005, the modal login dialog a wrong
            # password raises (D-08, D-17). A retry re-runs the SAME credential
            # against that terminal, which either refuses it again or puts the
            # dialog back up, and repeated validate attempts against that one
            # shared terminal are the operation implicated in wedging and account
            # eviction (164.6.5 / 164.6.6) — so offering one would be the harmful
            # action, not merely a useless one (D-08).
            # ⭐ Phase 225 (SIGNINREFUSED) — a login-stage `last_error` of exactly -6
            # is `RES_E_AUTH_FAILED`, "authorization failed" (MT5 Python docs,
            # `mt5lasterror_py`). MEASURED on PROD 2026-11-25: a wrong broker server
            # with a real investor password answered -6 within ~0.5 s, so the broker
            # ANSWERED and refused, and `SIGN_IN_FAILED_DETAIL`'s "did not complete"
            # was false for it. Same shape (424, `recoverable=False`, same reasoning),
            # new wire code and an honest detail. -6 is identical for a wrong login, a
            # wrong investor password and a wrong server, so neither the detail nor the
            # wizard copy claims one. ⛔ VALIDATE SURFACE ONLY: the holdings poll,
            # ingestion and the job worker classify -6 through
            # `is_mt5_login_refusal` / `classify_mt5_login_error`, which this branch
            # does not touch. Every other login-stage code (0, -10005, …) falls
            # through to `SIGN_IN_FAILED` below, byte-unchanged.
            if e.code == _MT5_AUTH_FAILED_CODE:
                raise VenueTransientHTTPException(
                    status_code=424,
                    code="MT5_SIGN_IN_REFUSED",
                    detail=MT5_SIGN_IN_REFUSED_DETAIL,
                    recoverable=False,
                )
            raise VenueTransientHTTPException(
                status_code=424,
                code="SIGN_IN_FAILED",
                detail=SIGN_IN_FAILED_DETAIL,
                recoverable=False,
            )

    # ⭐ D-29 — TAKE THE LEASE. Until this line `routers/exchange.py` acquired the
    # per-terminal lock ZERO times while `job_worker.py` (x2) and
    # `allocator_positions.py` all took it — the wizard's validate path was the ONE
    # caller that skipped it. Two concurrent submissions therefore both called
    # login(...) on the ONE shared Wine terminal and made each OTHER fail via the
    # mismatch bracket below, instead of queueing (153-EVIDENCE §4).
    #
    # ⭐ PLACEMENT IS THE WHOLE POINT. The acquisition wait sits OUTSIDE the
    # end-to-end deadline: `_MT5_VALIDATE_DEADLINE_S` must start counting when we
    # HOLD the terminal, not when we start queueing for it, or the two budgets
    # silently share one number and a queued caller gets a truncated probe. The
    # release stays INSIDE the lease — the terminal is held until our transport is
    # given up (the finally's Pitfall-6 block still runs inside this `async with`).
    #
    # ⛔ What is capped here is CONCURRENCY, and nothing else — there is no limit on
    # how many accounts exist. MT5 binds one account per terminal AT A TIME — a
    # serialization constraint, not a capacity one — so one terminal cycles through
    # hundreds of accounts across a day (D-29, REVISED 2026-08-08).
    #
    # The key MUST be byte-identical to `Mt5Client.terminal_key` (both spelled by
    # `mt5_client.mt5_terminal_key`, never a hand-typed f-string), because that is
    # what the job sites key on: a divergent format yields a DIFFERENT Lock object
    # and serializes nothing (MT5CONC-02 / Pitfall 2). It is derived from the same host/port
    # resolved above, and BEFORE construction — construction opens the rpyc socket
    # that races, so the lease must already be held when it happens.
    terminal_key = mt5_terminal_key(host, port)
    trace.terminal_key = terminal_key
    # ⭐ D-32 — TIME THE QUEUE WAIT SEPARATELY FROM THE TERMINAL WORK. This is the
    # measurement nothing in this system has ever had, and the separation is the
    # whole value: a budget sized off a COMBINED number is wrong for the second
    # concurrent user by construction (EVIDENCE §4 "Consequence for budgeting") —
    # user #1's total is a terminal read, user #2's is a terminal read plus user
    # #1's read, and only a split measurement can tell those apart after the fact.
    # Emitted on BOTH outcomes: a refusal at the bound is the longest wait there
    # is, so an acquired-only instrument reports a distribution truncated at
    # exactly the interesting end.
    lease_started_at = time.perf_counter()
    try:
        # ⭐ Phase 164.6.6 criterion 1 — a validation has no `api_key_id` yet, so
        # the lease is held for the `validation` literal; a login it makes over
        # a job key's session is recorded against the key it displaced.
        async with mt5_terminal_lease(
            terminal_key,
            wait_s=_MT5_LEASE_WAIT_S,
            holder=HOLDER_VALIDATION,
            site=SITE_VALIDATE_WIZARD,
        ):
            emit_mt5_stage_event(
                "lease_wait", lease_started_at, ok=True, terminal_key=terminal_key
            )
            # Phase 218: set by the owed gate when it pays the scrub inline, so the
            # probe's deadline is measured from lease acquisition (the envelope anchor).
            healed_inline = False
            inline_scrub_elapsed_s = 0.0
            probe_timeout = _MT5_VALIDATE_DEADLINE_S
            lease_held_at = 0.0
            # ⭐ Phase 164.6.6.1 D-08 — THE OWED GATE. A terminal still marked
            # scrub-owed (a previous validation's scrub has not verified yet) or
            # carrying relaunch debt (ended and not seen house-verified) may hold a
            # client's saved login, or no account at all. A probe now would log a
            # second client in over the first, or hang on an account-less terminal.
            # So this validation is REFUSED with the existing recoverable 424, and
            # the owed scrub is scheduled; nothing is connected, logged in or probed.
            # ⛔ CORRECTED 2026-11-19 (Phase 218): this gate no longer refuses an owed
            # terminal and no longer schedules. It pays the scrub inline under the held
            # lease (`pay_owed_validation_scrub_in_lease`) and the check runs in the same
            # request; it refuses (before any client is built) only when that scrub does
            # not end `scrubbed`. The paragraph above is kept as lineage.
            #
            # ⛔ DECISION 6 — why the wizard refuses rather than paying the scrub
            # in-request: the scrub and its credentialed relaunch are 5 rpyc
            # crossings, and at the interactive 55 s rpyc bound that is 275 s,
            # which fits neither the 75 s deadline / 60 s stage chain nor the
            # 120 s client ceiling. The worker, with no client budget, pays it
            # inline instead (`services/ingestion/mt5.py`).
            # ⛔ CORRECTED 2026-11-19 (Phase 218): Decision 6 is reversed for the wizard.
            # The measured scrub is about 6 s, not 275 s: the 275 s figure assumed every
            # crossing at the 55 s interactive bound. The wizard now pays inline, bounded
            # by `_MT5_INLINE_SCRUB_BUDGET_S`, and refuses only on a non-`scrubbed` kind.
            # The paragraph above is kept as lineage.
            #
            # ⛔ REPORT BEFORE SCHEDULE. The reporter reads whether a scrub was
            # already pending BEFORE this request: pending (a validation queued
            # behind the one whose scrub is waiting for the lock) is one WARNING
            # with no capture; nothing pending (a scrub genuinely missed, or the
            # boot mark) is ERROR plus a windowed capture. Scheduling first would
            # mark the key pending and make the ERROR branch unreachable.
            #
            # ⚠️ Residue, stated: while the scrub keeps failing (the house
            # credential unset or wrong, the terminal unreachable), EVERY wizard
            # validation is refused here; the per-cause ERROR alert is the
            # operator signal. A validation already queued behind another one is
            # refused while that one's scrub waits (the founder-visible cost that
            # partly reverses D-29's queue-instead-of-fail).
            if mt5_scrub_owed(terminal_key) or mt5_relaunch_debt(terminal_key):
                # Phase 218: the envelope anchor. Read ONLY inside the owed branch so the
                # unowed path keeps its HEAD read count of exactly two (the deadline
                # stamp and the park gate). `scrub_started_at` is the `perf_counter`
                # clock `lease_started_at` uses, for the stage event's duration.
                lease_held_at = _park_clock()
                scrub_started_at = time.perf_counter()
                # The event-loop bound, CLAMPED so an env override of
                # `MT5_VALIDATE_SCRUB_BUDGET_S` can never push scrub + cron row + probe
                # floor past the envelope (and so past D-26's client ceiling). At the
                # defaults the clamp is exactly 30 s. Read at call time.
                kind = await pay_owed_validation_scrub_in_lease(
                    host,
                    port,
                    site=SITE_VALIDATE_WIZARD,
                    budget_s=max(
                        0.0,
                        min(
                            _MT5_INLINE_SCRUB_BUDGET_S,
                            _MT5_VALIDATE_DEADLINE_S
                            - _MT5_INLINE_SCRUB_RECORD_S
                            - _MT5_VALIDATE_PROBE_FLOOR_S,
                        ),
                    ),
                )
                emit_mt5_stage_event(
                    "owed_scrub",
                    scrub_started_at,
                    ok=kind == SCRUB_KIND_SCRUBBED,
                    terminal_key=terminal_key,
                    outcome="scrub_healed"
                    if kind == SCRUB_KIND_SCRUBBED
                    else "scrub_" + kind,
                )
                # The single post-scrub clock read, taken for every kind so the floor
                # can be decided before the refusal. The envelope left for the probe.
                inline_scrub_elapsed_s = _park_clock() - lease_held_at
                remaining = _MT5_VALIDATE_DEADLINE_S - inline_scrub_elapsed_s
                # ⭐ THE PROBE FLOOR (218-SC-4, research option B). A scrub that ended
                # `scrubbed` but left less than `_MT5_VALIDATE_PROBE_FLOOR_S` would have
                # its probe cut off by the deadline mid-login, so the request refuses
                # instead. The `owed_scrub` event above says `scrub_healed` (the scrub
                # DID finish and the mark is cleared) and the request then ends
                # `scrub_unhealed`: together that reads "scrubbed, but too late to
                # probe". Owed branch only: the unowed path has no scrub to floor.
                if kind != SCRUB_KIND_SCRUBBED or remaining < _MT5_VALIDATE_PROBE_FLOOR_S:
                    # No alert on a non-`scrubbed` kind: the scrub already paged with its
                    # real per-cause label and wrote its cron row (`_scrub_under_lease`, or
                    # the sibling's own `failed` alert when a raise escaped it). The inline
                    # path never adds the key to `_PENDING_SCRUB_KEYS`, so
                    # `report_scrub_owed_refusal` here would page a second time under the
                    # wrong cause (review round 1, IN-01). The floor breach has nothing to
                    # page about: that scrub verified and nothing is owed.
                    if kind == SCRUB_KIND_SCRUBBED:
                        logger.warning(
                            "validate_key: owed MT5 terminal scrub paid inline but left "
                            "%.0fs of the %.0fs envelope, under the %.0fs probe floor; "
                            "refusing, the Retry probes at once",
                            remaining,
                            _MT5_VALIDATE_DEADLINE_S,
                            _MT5_VALIDATE_PROBE_FLOOR_S,
                        )
                    trace.outcome = "scrub_unhealed"
                    if kind == SCRUB_KIND_SKIPPED_NO_HOUSE_CREDENTIALS:
                        # An env gap, not a transient: the house credential is unset.
                        raise service_error(
                            500,
                            "MT5_VALIDATION_UNCONFIGURED",
                            dependency="mt5-gateway",
                            retryable=False,
                            detail="The MetaTrader gateway is not configured. This needs an operator, not a retry.",
                        )
                    # NOT scheduling a scrub here: the post-check `finally` schedules only
                    # when a login was attempted (still False on a refusal), and
                    # scheduling would race the user's Retry into `lease_busy`.
                    raise VenueTransientHTTPException(
                        status_code=424,
                        code="MT5_TERMINAL_NOT_READY",
                        detail=MT5_TERMINAL_NOT_READY_DETAIL,
                        recoverable=True,
                    )
                probe_timeout = remaining
                healed_inline = True
                logger.info(
                    "validate_key: owed MT5 terminal scrub paid inline, check continues"
                )
            # D-07 part 2 — where the deadline starts, so the park can read how much
            # of it is still unspent.
            deadline_started_at = lease_held_at if healed_inline else _park_clock()
            try:
                # ⭐ THE ONE END-TO-END DEADLINE (D-03). It bounds connect + probe TOGETHER;
                # the release in the finally is deliberately NOT inside it (see below).
                try:
                    info, probe, terminal = await asyncio.wait_for(
                        _connect_and_probe(), timeout=probe_timeout
                    )
                except asyncio.TimeoutError:
                    # The end-to-end deadline fired — the stages themselves were outlived, so
                    # no stage can name a cause. Same verdict as a probe-stage timeout (a hung
                    # terminal, transient, never the user's key) but a DISTINCT warning, so
                    # the two are separable in Railway logs: a stage timeout means one
                    # round-trip hung, this means the whole probe did. Names a stage and a
                    # bound only — no login, password or broker server (T-153.3-15).
                    logger.warning(
                        "validate_key: MT5 validate exceeded the end-to-end deadline "
                        "(%.0fs, connect+probe) — hung terminal",
                        _MT5_VALIDATE_DEADLINE_S,
                    )
                    trace.outcome = "deadline_exceeded"
                    raise VenueTransientHTTPException(
                        status_code=424,
                        code="NETWORK_UNAVAILABLE",
                        detail=NETWORK_ERROR_DETAIL,
                        recoverable=True,
                    )

                verdict = classify_trade_capability(info, probe, terminal)

                if verdict == "trade_capable":
                    # Master (trade-capable) login REJECTED — never persisted (the TS
                    # caller only encrypts after valid:true). The EoP gate (T-135-09).
                    trace.outcome = "master_rejected"
                    raise VenueTransientHTTPException(
                        status_code=400,
                        code="MT5_MASTER_PASSWORD",
                        detail=MT5_MASTER_PASSWORD_DETAIL,
                        recoverable=False,
                    )

                if verdict == "undetermined":
                    # D-31: we CANNOT distinguish investor from master, so we refuse
                    # rather than stamp read-only. Routed BY CAUSE off the SAME terminal
                    # dict that produced the verdict (never a re-probe), using only arms
                    # that already exist — 153.1 owns the user-facing code table.
                    operator_fault = terminal_trade_permission_off(terminal)
                    if operator_fault:
                        # A setting in OUR gateway terminal. No retry can clear it;
                        # the remedy is an operator changing that setting
                        # (docs/runbooks/mt5-go-live.md). PERMANENT operator fault.
                        #
                        # ⚠️ 161-02: WHICH setting is derived from the terminal
                        # flags, not assumed. Founder-measured live 2026-08-13, the
                        # cause is the Expert-Advisors "Allow algorithmic trading"
                        # option (`Enabled` in [Experts]); MetaQuotes' separate
                        # default-ON "Disable automatic trading through the external
                        # Python API" (`Api`, reported as `tradeapi_disabled`) was
                        # measured OFF at the same moment, and the old copy named it
                        # to the operator regardless.
                        # ⛔ CORRECTED 2026-09-25 (164.6.5-06): this comment said
                        # the gateway re-sets that option off on every account
                        # change. Only while ACCOUNT_CHANGE_ALGO_DISABLE_OPTION is
                        # ticked — founder-read UNCHECKED 2026-09-24.
                        #
                        # ⭐ 164.6.5 / D-15 — LOGGED AT ERROR, above an ordinary
                        # verdict (WARNING) and level with the unset-env-var arms
                        # above. This line means THE SHARED TERMINAL SERVING EVERY
                        # CLIENT HAS LOST ALGO PERMISSION, and one likely cause is
                        # validation itself: every validate is an account change,
                        # so a ticked ACCOUNT_CHANGE_ALGO_DISABLE_OPTION is tripped
                        # by the very call that observed it. Logging that below a
                        # missing env var is the severity inversion mt5_relogin's
                        # WR-01 already corrected for its own verdicts. The setting
                        # cannot be read directly (it reaches disk only on a clean
                        # exit), so this consequence IS the check — and it is
                        # one-way: nothing here writes a terminal option.
                        # Only the LEVEL and the line changed; the raised fault
                        # below is byte-for-byte what it was.
                        logger.error(
                            "validate_key: MT5 capability undetermined — the shared "
                            "gateway terminal reports its own trade permission OFF "
                            "('Allow algorithmic trading' is not in force) for every "
                            "client. Validation is an account change: if '%s' is "
                            "ticked, every validate switches algo trading off again. "
                            "Refusing rather than stamping read-only; needs an "
                            "operator (docs/runbooks/mt5-go-live.md)",
                            ACCOUNT_CHANGE_ALGO_DISABLE_OPTION,
                        )
                        # Distinct from the env-gap `gateway_unconfigured` above even
                        # though both answer the same code: this one means the terminal
                        # ran and refused to classify, which is the D-31 signal Phase
                        # 155 needs counted on its own.
                        trace.outcome = "undetermined"
                        raise service_error(
                            500,
                            "MT5_GATEWAY_UNCONFIGURED",
                            dependency="mt5-gateway",
                            retryable=False,
                            # 161-02 / WIZERR-01 — the CAUSE, from the SAME
                            # terminal dict the verdict was taken from, through
                            # the ONE builder the worker's raise site also uses.
                            # The env-gap arms above keep their own sentence:
                            # they hold no terminal dict, so they have no cause
                            # to name and saying one would be a guess.
                            detail=mt5_gateway_misconfigured_detail(terminal),
                        )
                    if not operator_fault:
                        # Terminal unreadable or detached from the trade server — our
                        # bridge blipping, and it clears on retry. TRANSIENT.
                        logger.warning(
                            "validate_key: MT5 capability undetermined (terminal signal "
                            "unavailable) — refusing rather than stamping read-only"
                        )
                        # The D-15 bridge blip, glitch by decision (CONTEXT D-07 part 2):
                        # "a validation that ends on a bridge blip then parks over the
                        # same failing bridge".
                        validation_hit_glitch = True
                        trace.outcome = "transient"
                        raise VenueTransientHTTPException(
                            status_code=424,
                            code="NETWORK_UNAVAILABLE",
                            detail=NETWORK_ERROR_DETAIL,
                            recoverable=True,
                        )

                # Investor (read-only) login — reachable ONLY when the terminal itself
                # reported connected AND trade-permitting, so the account's refusal is
                # attributable to the ACCOUNT. read_only=True is STRUCTURAL (Mt5Client
                # exposes no trade surface — the sFOX A1 posture), PLUS the behavioral
                # investor-vs-master probe above that sfox lacks.
                trace.outcome = "read_only"
                return {"valid": True, "read_only": True}
            finally:
                # RED-TEAM: bounded, off-loop RELEASE. Blocking RPyC (a hung teardown on the
                # loop would wedge FastAPI), so off-loop under its own small ceiling.
                #
                # ⭐ D-30 — this RELEASES our transport and does NOT call shutdown().
                # `mt5linux` serves every rpyc connection from ONE ThreadedServer process
                # over ONE shared MetaTrader5 instance holding ONE IPC pipe (153-EVIDENCE
                # §A2 / Correction C-1), so the close() this used to call destroyed that pipe
                # for every CONCURRENT caller, who then observed `-10004 No IPC connection`.
                # A per-request shutdown of a shared session is a denial of service against
                # ourselves. Attach once; release the lease, never the pipe.
                #
                # ⛔ Pitfall 6 — this is LEXICALLY OUTSIDE the end-to-end wait_for above, and
                # must stay there. Wrapping it inside means a deadline fired during the probe
                # abandons the RPyC session unreleased — the session leak this block exists to
                # prevent, and a WEDGE-01-class regression. Its bound is therefore the small
                # release ceiling, never the stage ceiling and never the deadline.
                #
                # Runs on EVERY path (success, master-reject, undetermined, auth/server fail,
                # mismatch, transient/timeout, END-TO-END DEADLINE) so the session never
                # leaks. `client is None` means the connect stage never produced one — there
                # is nothing to release, and the same is true of every pre-construction guard
                # above, which return before this block is ever entered.
                #
                # ⭐ RE-CUT 2026-08-11 (153.5 / WIZFORM-ABANDON, finding #6a). The sentence
                # above stays TRUE and its consequence has changed. `client` is assigned from
                # INSIDE `_connect_and_probe`, so on a CONNECT-STAGE timeout the assignment
                # never happens and this block genuinely releases nothing — while the
                # abandoned `to_thread` kept running and went on to construct an rpyc session
                # against the gateway's ONE `ThreadedServer` that no path here would ever
                # close. That was a leak: one orphaned socket per timed-out validate, on
                # exactly the path that runs when the gateway is already unhealthy.
                #
                # It is no longer one. `Mt5Client.__init__` now reads the lease-occupancy
                # token `asyncio.to_thread` froze into the zombie's thread (D-36 AMENDED (ii))
                # and refuses a construction whose spawning lease has already released —
                # PRE-connect (opening nothing at all) or POST-connect, in which case it
                # disposes the socket it just opened BEFORE raising. So the orphaned
                # construction now SELF-disposes at the sink, and "the finally releases
                # nothing" describes a path where there is correctly nothing left to release
                # rather than a session going unreleased. Pinned end-to-end by
                # `tests/test_mt5_validate.py::test_a_connect_stage_timeout_leaves_no_rpyc_socket_open`,
                # whose oracle is the open/close BALANCE (which arm the zombie takes depends
                # on where its thread was when the bump landed).
                #
                # ⛔ THIS BLOCK STILL MUST NOT BE FENCED. `release`/`close`/
                # `_teardown_transport` are D-41-EXEMPT from the epoch guard precisely so a
                # stale client can still give up its OWN socket; guarding them would strand
                # it and reintroduce the very leak this block exists to prevent — the fix
                # causing the bug it is fixing.
                #
                # ⚠️ One window is narrowed, not closed (D-43): a construction that COMPLETES
                # between the `wait_for` firing and the lease's bump passes both checks and
                # still has no recipient. No sink-side mechanism can do better without the
                # caller-side holder RESEARCH §Open Q-1 ruled out.
                #
                # ✅ CLOSED by wave 6 / D-35 (2026-08-09). This block once carried a
                # present-tense residual saying the WORKER path "still reaches" shutdown()
                # via services/exchange.py's `aclose_exchange` mt5 arm and
                # services/ingestion/mt5.py. That is no longer true: D-35 deleted the
                # teardown at the SINK — `Mt5Client.close()` no longer calls
                # `mt5.shutdown()` — which fixed all three callers with zero call-site
                # edits. Exactly ONE shutdown() call node now survives, inside
                # `Mt5Client.restart`, and it is lease-held.
                # ⚠️ Corrected after 153.3 verification found this comment still asserting
                # the old state while TODOS.md already recorded it RESOLVED: `a7e88c7d`
                # updated three sibling sites and missed this one. Behaviour was right,
                # the record was wrong — which is the more dangerous of the two.
                # ⭐ Phase 164.6.6 D-07 part 2, as the founder amended it
                # (`H3-MASTER-PASSWORD-MODE: park-after-login`): a master-password
                # session must not outlive its probe, so the validation terminal is
                # logged back into the house account HERE, inside the lease and
                # before the release; never by a second caller on a pipe the probe
                # thread may still hold (the W-1 class), and never with less budget
                # than the park needs to finish. The saved password on disk is Phase
                # 164.6.6.1's scrub. DEFAULT-DENY: the park runs only when every fact
                # below is positively true; every other post-login exit alerts with
                # a named cause and parks nothing. Decided ONCE, never retried.
                # ⭐ Phase 164.6.6.1 D-08 + W-1 — the post-verdict SCRUB of the
                # validation terminal. Every validation that reached its login
                # attempt may have left a client's saved login (accounts.dat) and
                # deal caches on this terminal, so this `finally` SCHEDULES the
                # scrub on every post-login exit: success, every refusal, every
                # transient arm and both timeouts.
                #
                # ⛔ WHY HERE: AFTER the park and the release, so the scrub never
                # races this request's own client; and still INSIDE the held
                # lease, so the task queues on the terminal's lock AHEAD of any
                # later acquirer, and the probe thread's event is registered
                # before the scrub can take the terminal. The task is created and
                # NEVER awaited: `asyncio.Lock` is not re-entrant, so awaiting a
                # second acquisition of the lease we hold would deadlock.
                #
                # ⛔ W-1: `probe_thread_done` is the probe THREAD's own event,
                # never the exception type. On the stage-timeout and deadline
                # exits the thread may still be logging in; the scrub waits for
                # that event, bounded, and skips (mark kept, `probe_in_flight`
                # alert) rather than cross while it is unset.
                #
                # The schedule is synchronous and never raises, so it cannot
                # change the verdict leaving this function. The scrub itself
                # runs after the response, so it adds nothing to the 105 s chain.
                try:
                    try:
                        if login_attempted and client is not None:
                            park_skip: str | None = None
                            if not probe_thread_done.is_set():
                                # The stage ceiling or the end-to-end deadline fired
                                # with the probe thread still on the wire.
                                park_skip = "probe_in_flight"
                            elif probe_disqualified is not None:
                                park_skip = probe_disqualified
                            elif (
                                park_budget_left := _MT5_VALIDATE_DEADLINE_S
                                - (_park_clock() - deadline_started_at)
                            ) < _MT5_PARK_MIN_BUDGET_S:
                                park_skip = "budget_exhausted"
                            if (
                                park_skip == "budget_exhausted"
                                and healed_inline
                                and park_budget_left + inline_scrub_elapsed_s
                                >= _MT5_PARK_MIN_BUDGET_S
                            ):
                                # CONTEXT "Amended after research" "Park skip after a
                                # healed inline scrub" + RESEARCH assumption A6: THIS
                                # request's inline scrub is what spent the budget (the
                                # park would have fit without it), and the post-check
                                # scrub scheduled on every post-login exit ends and
                                # relaunches the terminal, so the master-password
                                # session does not outlive the check. INFO, no page.
                                # Any other skip, and a healed request whose probe
                                # alone spent the budget, still pages below.
                                logger.info(
                                    "validate_key: park skipped (budget_exhausted) after "
                                    "an inline owed scrub; the post-check scrub ends and "
                                    "relaunches the terminal"
                                )
                            elif park_skip is not None:
                                report_park_skipped(park_skip, site=SITE_VALIDATE_WIZARD)
                            else:
                                try:
                                    await asyncio.wait_for(
                                        asyncio.to_thread(
                                            park_on_house_account,
                                            client,
                                            house=read_env_mt5_credentials(),
                                            site=SITE_VALIDATE_WIZARD,
                                            validation_hit_glitch=validation_hit_glitch,
                                        ),
                                        timeout=_MT5_PARK_MIN_BUDGET_S,
                                    )
                                except asyncio.TimeoutError:
                                    # The park thread may still be on the wire; the
                                    # only thing that touches the client from here is
                                    # the bounded release below, exactly as before.
                                    report_park_skipped("ceiling", site=SITE_VALIDATE_WIZARD)
                                except asyncio.CancelledError:
                                    # Per the founder decision (CONTEXT D-07 part 2 "Park
                                    # alert level"), every other skip or failure still
                                    # pages, and a cancelled park is one; cancellation
                                    # keeps propagating.
                                    report_park_skipped("park_cancelled", site=SITE_VALIDATE_WIZARD)
                                    raise
                    except Exception as park_exc:  # noqa: BLE001 — the park must never replace the verdict
                        logger.error(
                            "validate_key: the D-07 park failed unexpectedly "
                            "(error_class=%s)",
                            type(park_exc).__name__,
                        )
                        # T-164.6.6-07: the park did not run, so this pages through
                        # the closed cause set. `report_park_skipped` never raises.
                        report_park_skipped("unrecognised_cause", site=SITE_VALIDATE_WIZARD)
                    finally:
                        if client is not None:
                            try:
                                await asyncio.wait_for(
                                    asyncio.to_thread(client.release),
                                    timeout=_MT5_RELEASE_TIMEOUT_S,
                                )
                            except asyncio.TimeoutError:
                                logger.warning(
                                    "validate_key: MT5 client.release() timed out — abandoning session"
                                )
                            except Exception:  # noqa: BLE001 — release must never mask the probe verdict
                                logger.warning(
                                    "validate_key: MT5 client.release() failed — abandoning session"
                                )
                finally:
                    if login_attempted:
                        schedule_validation_terminal_scrub(
                            host,
                            port,
                            site=SITE_VALIDATE_WIZARD,
                            probe_thread_done=probe_thread_done,
                        )
    except Mt5TerminalBusyError:
        # The terminal was still held when the INTERACTIVE acquisition bound
        # expired. We never touched it, so nothing is known about this key — routed
        # to the EXISTING transient arm, by cause, minting no new code (153.1 owns
        # the user-facing code table).
        #
        # ⛔ CORRECTED 2026-10-07 (Phase 164.6.6.3.2 D-02): "minting no new code" is no
        # longer true. This arm answered NETWORK_UNAVAILABLE, so the wizard told the user
        # a network timeout while OUR terminal was held. It now answers MT5_TERMINAL_BUSY,
        # the same code the owed-scrub gate answers (flat 424, recoverable, no
        # dependency), so the card names the real cause and the remedy is "try again in a
        # minute". The two sites are two in-place edits, never a shared helper, and
        # `trace.outcome` stays `lease_busy` so Railway logs still tell them apart. The
        # paragraph above is kept as lineage.
        # ⛔ CORRECTED 2026-11-19 (Phase 218): the owed-scrub gate no longer answers
        # MT5_TERMINAL_BUSY; it answers MT5_TERMINAL_NOT_READY (STATUS_CONTRACT S-31).
        # This arm is the only MT5_TERMINAL_BUSY site left (S-30).
        #
        # WHY this arm: it is genuinely RECOVERABLE — the terminal frees up — so
        # "try again" is honest advice rather than a shrug, which is what
        # WIZFORM-04's "copy names an action" requires of the server leg. And it
        # leaks NO infrastructure (WIZFORM-03): no terminal key, host, port, queue
        # depth or wait value reaches the body; the WARNING below names the bound
        # only, and it is DISTINCT from the deadline/probe warnings so queueing is
        # separable from hanging in Railway logs.
        #
        # 📌 A distinct USER-VISIBLE "waiting for the connection" state — different
        # from "validating" — plus the long-wait card and `Stop waiting` are
        # **Phase 153.4's** (D-05 / D-29's UI clause). 153.4 may re-map this arm
        # onto 153.1's honest `serialized` code once that lands. ⛔ Nothing here
        # depends on it.
        logger.warning(
            "validate_key: MT5 terminal busy — gave up queueing at the %.0fs "
            "acquisition bound (serialized, not hung; D-29)",
            _MT5_LEASE_WAIT_S,
        )
        # D-32: the refusal is the LONGEST queue wait there is, and it is the one
        # a bound-tuning decision turns on. Emitted here rather than inside the
        # `async with` because `Mt5TerminalBusyError` is raised by the lease's
        # __aenter__ — the body, and therefore the acquired-path emission above,
        # never runs on this path.
        emit_mt5_stage_event(
            "lease_wait",
            lease_started_at,
            ok=False,
            terminal_key=terminal_key,
            error_class="Mt5TerminalBusyError",
        )
        trace.outcome = "lease_busy"
        raise VenueTransientHTTPException(
            status_code=424,
            code="MT5_TERMINAL_BUSY",
            detail=MT5_TERMINAL_BUSY_DETAIL,
            recoverable=True,
        )


# CONN-05 (Phase 240 plan 05). The flat-body constructor refuses an EMPTY detail, so
# an empty ValueError message would otherwise turn a caller 400 into a bodyless 500
# (the G-8 class). `create_exchange` only raises the non-empty "Unsupported exchange:
# {name}" today, so this fallback is unreachable now and pinned by a test.
_INVALID_REQUEST_FALLBACK_DETAIL = "Unsupported exchange."


async def _is_connected_account(request: Request, exchange: str, account_id: str | None) -> bool:
    """Does the caller already have a key on this exchange account? The filter is that of
    ``readLiveSameLoginKeys`` (``src/lib/venue-identity.ts``), which then swaps the keys.

    True, with an error in the log, when it cannot be told: a connected account must not be lost."""
    user_id = verify_tenant_claim(request)
    try:
        if user_id is None or account_id is None:
            raise LookupError("no caller or no account id")
        found = await db_execute(
            lambda: get_supabase().table("api_keys").select("id")
            .eq("user_id", user_id).eq("exchange", exchange).eq("venue_account_id", account_id)
            .is_("disconnected_at", "null").limit(1).execute()
        )
        return bool(found.data)
    except Exception as exc:  # noqa: BLE001
        logger.error(
            "validate_key: uncounted coin not judged, the caller's own keys are unknown (exc_class=%s)",
            type(exc).__name__,
        )
        return True


@router.post("/validate-key")
@limiter.limit(
    "100/hour", key_func=partial(tenant_or_platform_key, scope="validate_key")
)
async def validate_key(request: Request, req: ValidateKeyRequest) -> dict[str, Any]:
    """Validate that an API key is read-only and functional.

    Phase 18 / observability: the swallowed ccxt exception classes are
    now logged via `logger.exception` so Railway logs surface the actual
    upstream error (e.g., `ccxt.PermissionDenied: 451 Unavailable`) with
    full traceback. User-facing `detail` strings are unchanged so the
    Next.js classifier in `/api/strategies/create-with-key` and the
    wizard envelope wording remain stable. (Pre-fix: a bare `except
    Exception:` discarded the ccxt class + message, leaving operators
    debug-blind on the recurring "code: UNKNOWN" wizard fail. Found
    2026-05-05 via Bybit E2E + Railway log archaeology.)
    """
    # SFOX-03: sFOX is NOT a ccxt exchange, so it must NOT route through
    # create_exchange/EXCHANGE_CLASSES (a dict of ccxt classes — sfox
    # ValueErrors there). Intercept BEFORE the ccxt path and validate via the
    # Phase-118 non-ccxt SfoxClient. The ccxt branch below is byte-for-byte
    # unchanged for every real exchange.
    if req.exchange == "sfox":
        # F2 (Phase 122 — STRUCTURAL worker gate): sFOX is founder-gated until
        # go-live. Fail CLOSED with an honest "not yet available" 400 BEFORE
        # _validate_sfox_key constructs a client or fires a live get_balances()
        # probe — never a live probe when disabled, never a false AUTH_FAILED.
        # A clean 400 (not a 500) so the TS layer surfaces it as a normal
        # rejection. Mirrors the TS isSfoxEnabledServer() gate at the three key
        # routes; defense-in-depth for any direct/worker caller of /validate-key.
        if not sfox_enabled_server():
            # CONN-05 (Phase 240 plan 05): the flat coded 400, same detail constant.
            # `recoverable=False`: switching the venue on is an operator act, not a
            # retry. The credentials DID reach this service before the gate refused
            # them, which is why the TS side renders UNKNOWN rather than a
            # "nothing was sent" verdict (UI-SPEC ruling R1).
            raise VenueTransientHTTPException(
                status_code=400,
                code="VENUE_DISABLED",
                detail=SFOX_DISABLED_DETAIL,
                recoverable=False,
            )
        return await _validate_sfox_key(req.api_key)

    # MT5SRC-02 (Phase 135): MT5 is NOT a ccxt exchange — it speaks RPyC to a
    # terminal bridge, never ccxt — so it must NOT route through
    # create_exchange/EXCHANGE_CLASSES. Intercept BEFORE the ccxt path (cloning the
    # sfox intercept shape + F2 gate comment) and validate via the Phase-134
    # read-only Mt5Client. The ccxt branch below stays byte-for-byte unchanged.
    if req.exchange == "mt5":
        # Go-dark gate (Q-C, mirrors the sfox F2 gate): MT5 is founder-gated until
        # go-live (Phase 139). Fail CLOSED with an honest "not yet available" 400
        # BEFORE any client construction or live probe — never a live probe when
        # disabled, never a false AUTH_FAILED. Mirrors the TS isMt5EnabledServer()
        # gate at the key routes; defense-in-depth for any direct/worker caller.
        if not mt5_enabled_server():
            # CONN-05 (Phase 240 plan 05): the same flat coded 400 as the sFOX gate.
            raise VenueTransientHTTPException(
                status_code=400,
                code="VENUE_DISABLED",
                detail=MT5_DISABLED_DETAIL,
                recoverable=False,
            )
        return await _validate_mt5_key(req.api_key, req.api_secret, req.passphrase)

    try:
        exchange = create_exchange(req.exchange, req.api_key, req.api_secret, req.passphrase)
    except ValueError as e:
        # CONN-05 (Phase 240 plan 05): the flat coded 400. `str(e) or fallback`
        # because the flat-body constructor refuses an empty detail.
        raise VenueTransientHTTPException(
            status_code=400,
            code="INVALID_REQUEST",
            detail=str(e) or _INVALID_REQUEST_FALLBACK_DETAIL,
            recoverable=False,
        )
    except Exception as e:  # noqa: BLE001
        logger.exception(
            "validate_key: create_exchange(%s) failed — %s: %s",
            req.exchange,
            type(e).__name__,
            e,
        )
        # B2 / PYAPIFIX-03 (H-2). create_exchange is EXCHANGE_CLASSES.get(), a
        # dict build, cls(config) and two attribute sets — ZERO network I/O — so
        # nothing has been sent to the venue when this fires. A non-ValueError
        # escape is a ccxt signature change, an ImportError on a missing extra or
        # an OOM: OURS. The shipped 400 told the user their REQUEST was malformed
        # — a lie they cannot act on — and being a 4xx it meant a plain bug in our
        # code counted against nothing and paged nobody.
        #
        # SERVICE-PERMANENT (R-1): 500, retryable:false, no dependency (140.2 keys
        # its breaker on that field — SEAMCORE-01), no Retry-After. The same code
        # and the same copy as B1 (routers/internal.py) and B3
        # (routers/portfolio.py): one class, one verdict, no drift. The raw
        # exception stays in the logger.exception above, never in the body.
        raise service_error(
            500,
            "ADAPTER_INIT_FAILED",
            retryable=False,
            detail="Something went wrong on our side while opening this connection. Nothing is wrong with your key.",
        )

    try:
        result = await validate_key_permissions(exchange)
    # S-06 / PYAPI-05 — the SPLIT. services/exchange.py:982-1021 already
    # classifies every known ccxt error into a stable `error_code`, so a ccxt
    # exception ESCAPING to here is by definition unclassified — but a `ccxt.*`
    # escape is still attributable to the VENUE, not to us. Answer 424 (CALLER'S
    # EXCHANGE): a 4xx, therefore breaker-inert by construction, carrying the
    # venue name so the UI can say which venue. A 5xx here is C-12 verbatim —
    # five keys on one dashboard render during a Binance maintenance window
    # becomes five 5xx and a platform-wide trip. This arm MUST stay above the
    # generic one.
    except ccxt.BaseError as e:
        logger.warning(
            "validate_key: venue-attributable ccxt escape on %s — %s",
            req.exchange,
            type(e).__name__,
        )
        raise service_error(
            424,
            "EXCHANGE_PROBE_FAILED",
            dependency=req.exchange,
            retryable=True,
            detail="Your exchange did not complete the permission check. This is a problem at the venue — try again shortly.",
        )
    except Exception as e:  # noqa: BLE001
        logger.exception(
            "validate_key: validate_key_permissions raised on %s — %s: %s",
            req.exchange,
            type(e).__name__,
            e,
        )
        # C-16: the shipped copy here was "Key validation failed. Please check
        # your credentials." — an accusation aimed at the user for OUR
        # unclassified bug, and one they cannot act on. A non-ccxt escape is
        # SERVICE-PERMANENT: 500, retryable:false, and copy that names no
        # credential. The raw exception stays in the log above, never in the body.
        raise service_error(
            500,
            "INTERNAL",
            retryable=False,
            detail="Something went wrong on our side while checking this key. Nothing is wrong with your key.",
        )
    finally:
        try:
            await aclose_exchange(exchange)
        except Exception:
            pass

    if result["error"]:
        # PYAPIFIX2-01 (C6) — the LIVE key-connect collapse, and the site the
        # whole class is named after. `validate_key_permissions` computes a
        # stable `error_code` discriminator and this raise used to DISCARD it,
        # leaving the human sentence as the only carrier. See the C1 block for
        # why the shape is flat and why service_error is forbidden here.
        #
        # The code is carried VERBATIM — no fallback, no route-minted default.
        # A default here would hand the wizard a fabricated code and hide a real
        # service-layer bug behind a plausible-looking envelope (CLAUDE.md
        # Rule 12: fail loud). It is safe because the producer's invariant holds:
        # every branch of `validate_key_permissions` that sets `error` also sets
        # `error_code` in the same branch — verified branch-by-branch, and
        # mechanised as a test so a future branch that breaks it reddens at the
        # PRODUCER rather than raising here. If it is ever broken anyway, the
        # exception class's own guard raises a loud ValueError.
        #
        # `recoverable` derives from PERMANENT_VALIDATION_ERROR_CODES, which is
        # an ALLOW-LIST OF PERMANENT: non-membership means "not known to be
        # permanent", which that constant's contract defines as retryable. So an
        # unrecognised future code fails SAFE (offers a retry). The code rides
        # for EVERY verdict here, permanent ones included — that is closing the
        # site, not absorbing the separate permanent-only gap.
        raise VenueTransientHTTPException(
            status_code=424,
            code=result["error_code"],
            detail=result["error"],
            recoverable=result["error_code"] not in PERMANENT_VALIDATION_ERROR_CODES,
        )

    # 308 (founder 2026-12-30): a Bybit account held mostly in a coin our figures leave out would show
    # wrong returns. Refused here, where a key is new; a connected account is never refused for it,
    # also not when its owner replaces the key.
    coin = result.get("coin_not_counted")
    if coin is not None and not await _is_connected_account(request, req.exchange, result.get("account_id")):
        await ops_alert.page(
            "coin_not_counted", f"bybit:{coin.lower()}",
            detail=f"A new Bybit account was refused: it is held mostly in coins we do not count, the largest is {coin}.",
        )
        raise VenueTransientHTTPException(
            status_code=424,
            code="COIN_NOT_COUNTED",
            detail="This Bybit account is held mostly in a coin we cannot calculate with yet.",
            recoverable=False,
        )

    # Phase 167.1.2 (D-01): the ccxt success path also carries the venue
    # account id (None when the venue returned none), so the connect routes can
    # stamp `api_keys.venue_account_id`. `.get`, never `[...]`: a missing key
    # is None, never a 500. This is the ONLY place the id leaves the service;
    # the failure paths above and the sFOX / MT5 returns never carry it.
    return {
        "valid": result["valid"],
        "read_only": result["read_only"],
        "venue_account_id": result.get("account_id"),
    }


@router.post("/encrypt-key")
@limiter.limit(
    "100/hour", key_func=partial(tenant_or_platform_key, scope="encrypt_key")
)
async def encrypt_key(request: Request, req: EncryptKeyRequest) -> dict[str, Any]:
    """Encrypt exchange credentials for storage. Returns encrypted fields to store in Supabase."""
    try:
        kek = get_kek()
    except RuntimeError:
        # S-07 / PYAPI-05 — C-17 verbatim. A missing or rotated KEK is permanent
        # until an operator acts, and /api/encrypt-key is the busiest seam
        # endpoint, so the previous 503 was the self-sustaining-outage shape at
        # its worst: trip, expire, re-probe, re-trip, forever. R-1: 500,
        # retryable:false, so it can never feed the breaker.
        logger.error("encrypt_key: KEK unavailable (encryption not configured)")
        raise service_error(
            500,
            "KEK_UNAVAILABLE",
            dependency="kek",
            retryable=False,
            detail="Credential encryption is not configured. This needs an operator, not a retry.",
        )

    # ==============================================================================
    # MT5 CREDENTIAL-SLOT MAPPING (MT5SRC-02, CONTEXT-locked) — THE ONE CHOKEPOINT
    # ------------------------------------------------------------------------------
    # For exchange == 'mt5' the three MT5 login fields REUSE the existing encrypted
    # credential slots — NO new columns:
    #     login            -> api_key
    #     investor password -> api_secret
    #     broker server     -> passphrase
    # The Next.js key wizard populates these slots in exactly this order, and the
    # worker is_mt5 validate branch (_validate_mt5_key above) reads them back
    # identically (api_key=login, api_secret=investor pw, passphrase=broker server).
    # encrypt_credentials is exchange-agnostic — it just encrypts whatever three
    # fields it is handed — so there is deliberately NO mt5 carve-out here; this
    # comment IS the contract. Change the slot order on ONE side and MT5 validate
    # silently breaks, so the mapping lives loudly at this single chokepoint.
    # ==============================================================================
    encrypted = encrypt_credentials(req.api_key, req.api_secret, req.passphrase, kek)
    return encrypted


@router.post("/fetch-trades")
@limiter.limit(
    "10/hour", key_func=partial(tenant_or_platform_key, scope="fetch_trades")
)
async def fetch_trades(request: Request, req: FetchTradesRequest) -> dict[str, Any]:
    """Fetch trades from exchange for a strategy using stored encrypted API key."""
    try:
        kek = get_kek()
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Encryption not configured")

    supabase = get_supabase()

    # Look up strategy
    strategy_result = one(supabase.table("strategies").select("id, user_id, api_key_id").eq(
        "id", req.strategy_id
    ).single().execute())

    if not strategy_result or not strategy_result.get("api_key_id"):
        raise HTTPException(status_code=400, detail="Strategy has no connected API key")

    # Fetch encrypted API key and verify ownership.
    #
    # C-0202 (audit-2026-05-07) — filter on is_active=True. A deactivated
    # key (user revoked, admin disabled, sole-source purge) must NOT be
    # usable by /fetch-trades; otherwise the deactivation gate becomes a
    # paper-only control. .single() returns no row when the filter rejects,
    # and the existing 404 below fires with an operator-safe message
    # (doesn't disclose that the key exists but is deactivated).
    api_key_row = one(supabase.table("api_keys").select("*").eq(
        "id", strategy_result["api_key_id"]
    ).eq("is_active", True).single().execute())

    if not api_key_row:
        raise HTTPException(status_code=404, detail="API key not found")

    # Verify the API key belongs to the same user as the strategy
    if api_key_row.get("user_id") != strategy_result.get("user_id"):
        raise HTTPException(status_code=403, detail="API key does not belong to strategy owner")

    key_data = api_key_row

    # Decrypt credentials
    try:
        api_key, api_secret, passphrase = decrypt_credentials(key_data, kek)
    except Exception:
        logger.error("Failed to decrypt API key %s", key_data["id"])
        raise HTTPException(status_code=500, detail="Failed to decrypt credentials")

    exchange = create_exchange(key_data["exchange"], api_key, api_secret, passphrase)
    # Seed from the strategy's STORED high-water (newest is_fill = false row,
    # floored to 00:00 UTC): the same rule as the cron, one shared definition
    # (Phase 211 LASTSYNC-SEED decision 2). `None` means full reach.
    # `last_sync_at` is no longer a seed: the daily holdings poll overwrites
    # it for every active key, so a fresh value hid gaps in the stored days.
    # A failed read already failed open to None inside the helper and was
    # logged there, so `_hw_err` needs no second log.
    _hw_by_strategy, _hw_err = load_strategy_high_waters(supabase, [req.strategy_id])
    since_ms = parse_since_ms(_hw_by_strategy.get(req.strategy_id))

    # PR #260 follow-up: if this strategy's existing trade history is below
    # the gate threshold, ignore `since_ms` and force a full-lookback walk.
    # A poisoned checkpoint scenario (e.g. v0.24.5.10's pre-fix Bybit code
    # advanced `last_sync_at` after a truncated 7-day pull) leaves stale
    # users in a state where every re-verify only walks `[last_sync_at..now]`
    # and the trades table can never accumulate enough history to pass the
    # gate. The data fix for known affected users went in directly; this
    # guard prevents the same pattern recurring from any future truncation
    # regression.
    if since_ms is not None:
        try:
            span = (
                supabase.table("trades")
                .select("timestamp")
                .eq("strategy_id", req.strategy_id)
                .order("timestamp", desc=False)
                .limit(1)
                .execute()
            )
            span_max = (
                supabase.table("trades")
                .select("timestamp")
                .eq("strategy_id", req.strategy_id)
                .order("timestamp", desc=True)
                .limit(1)
                .execute()
            )
            _span_rows = rows(span)
            _span_max_rows = rows(span_max)
            earliest = _span_rows[0]["timestamp"] if _span_rows else None
            latest = _span_max_rows[0]["timestamp"] if _span_max_rows else None
            if earliest and latest:
                from datetime import datetime as _dt

                e = _dt.fromisoformat(earliest.replace("Z", "+00:00"))
                lt = _dt.fromisoformat(latest.replace("Z", "+00:00"))
                span_days = (lt - e).total_seconds() / 86400.0
                STRATEGY_GATE_MIN_DAYS = 7
                if span_days < STRATEGY_GATE_MIN_DAYS:
                    logger.info(
                        "fetch-trades: trade-span %.2fd < %dd for strategy %s; ignoring stale since_ms checkpoint to walk full lookback",
                        span_days,
                        STRATEGY_GATE_MIN_DAYS,
                        req.strategy_id,
                    )
                    since_ms = None
        except Exception as e:
            # Best-effort guard. If the trade-table probe fails for any
            # reason (RLS shift, schema drift, network blip) we keep the
            # stored high-water seed we started with (still never
            # `last_sync_at`). That degrades toward the over-fetch
            # direction, never toward skipping days: the guard only ever
            # widens the reach.
            logger.warning("fetch-trades clamp probe failed: %s", e)

    try:
        trades = await fetch_all_trades(exchange, since_ms=since_ms)
        # 274 review SF-M1: drain the realized read's DQ flags on the next statement (the balance
        # call below must not reset them), exactly as the cron sync does.
        _read_verdict = daily_pnl_read_verdict(get_and_clear_last_dq_flags())
        account_balance = await fetch_usdt_balance(exchange)
    except Exception:
        raise HTTPException(status_code=500, detail="Failed to fetch trades from exchange")
    finally:
        await aclose_exchange(exchange)

    # A refused or incomplete realized read (a non-USD Binance account's `[]`, a ceiling prefix, the
    # spot fallback, a failed read) is not a successful sync: store nothing and leave the cursor.
    # The venue is the cause, so it is the CALLER'S EXCHANGE class (424), the shape this router's
    # venue verdicts already use; the closed refusal token is the code and carries no exchange text.
    if _read_verdict.reasons:
        raise VenueTransientHTTPException(
            status_code=424,
            code=_read_verdict.reasons[0],
            detail="Failed to fetch trades from exchange: " + ", ".join(_read_verdict.reasons),
            recoverable=set(_read_verdict.reasons) == {"daily_pnl_fetch_error"},
        )

    # Store trades atomically with advisory lock (prevents concurrent sync race).
    # Pass `trades` (list[dict]) directly — pre-serializing via json.dumps causes
    # PostgREST to cast the JSON string into a JSONB scalar string instead of a
    # JSONB array, which trips migration 007's `jsonb_array_elements(p_trades)`
    # with 22023 "cannot extract elements from a scalar". The supabase Python
    # client does the JSON serialization once on the request body.
    if trades:
        result = supabase.rpc("sync_trades", {
            "p_strategy_id": req.strategy_id,
            "p_trades": trades,
        }).execute()
        logger.info("Synced %s trades for strategy %s (atomic)", result.data, req.strategy_id)

    # Always advance the sync cursor (even when no new trades) to avoid re-fetching the same window
    update_data: dict[str, Any] = {"last_sync_at": datetime.now(timezone.utc).isoformat()}
    if account_balance is not None:
        update_data["account_balance_usdt"] = account_balance
    supabase.table("api_keys").update(update_data).eq("id", key_data["id"]).execute()

    return {"trades_fetched": len(trades), "strategy_id": req.strategy_id}
