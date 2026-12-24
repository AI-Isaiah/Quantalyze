"""Internal-only routes — VPC-gated by ``X-Internal-Token`` shared secret.

Sprint 5 Task 5.8 — Live Key Permission Viewer.

Why a separate router
---------------------
The other routers in this service auth via ``X-Service-Key`` (the global
service-to-service header validated in ``main.verify_service_key`` middleware).
This file intentionally uses a *separate* shared secret (``INTERNAL_API_TOKEN``)
because the routes here are even narrower: they're called only by the Next.js
app's per-key permission proxy, and we want a distinct rotateable secret so a
leak of ``SERVICE_KEY`` doesn't automatically grant access to the live-probe
endpoint.

v1 boundary note
----------------
"VPC-only" in v1 means: the secret must match. The middleware in ``main.py``
already enforces ``SERVICE_KEY`` for everything under ``/api/*`` — those
checks stack on top of this one for ``/internal/*``. Sprint 7 will add
network-level allowlist (Railway/Vercel private networking) so the endpoint
becomes physically unreachable from the public internet.

Per-key rate limit
------------------
We use a tiny in-process token bucket keyed by ``key_id`` (10 calls/minute).
The analytics service is single-process per the existing architecture, so an
in-memory bucket is sufficient — multi-instance deploys would need Redis.
The cap is intentionally low because each call decrypts a credential and
hits the exchange.
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Optional

import sentry_sdk
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from services.db import get_supabase, one
from services.closed_sets import MT5_DISABLED_DETAIL, mt5_enabled_server
from services.encryption import decrypt_credentials, encrypt_credentials, get_kek
# PYAPI-05 — the status-attributability contract. Every deliberate 5xx/424 in
# this file goes through service_error. Contract: docs/STATUS_CONTRACT.md.
from services.error_contract import VenueTransientHTTPException, service_error
from services.exchange import aclose_exchange, create_exchange
from services.key_permissions import detect_permissions
from services.mt5_validation import mt5_venue_account_id
# D-04 (164.5.3 / MT5CREDS) — the SAME live-broker probe /validate-key's MT5
# branch uses, reused verbatim rather than re-implemented. exchange.py imports
# nothing from routers.*, so this is not a cycle.
from routers.exchange import _validate_mt5_key

router = APIRouter(prefix="/internal", tags=["internal"])
logger = logging.getLogger("quantalyze.analytics")


# ---------------------------------------------------------------------------
# KEK-misconfiguration operator signal (PYAPI-06 site 4)
# ---------------------------------------------------------------------------

# A missing/rotated KEK leaves NO operator signal today: internal.py's arm logged
# nothing at all, and the response was a 4xx-shaped "encryption not configured"
# that nobody pages on. It gains one — but BOUNDED. A stale KEK fires on EVERY
# permission probe, and the dashboard renders five badges per page, so an
# unbounded capture turns the signal into a flood that gets muted, which is
# indistinguishable from having no signal.
_KEK_ALERT_WINDOW_S = 300.0
_last_kek_alert_at: float | None = None


def _reset_kek_alert() -> None:
    """Test-only helper to clear the capture window between cases."""
    global _last_kek_alert_at
    _last_kek_alert_at = None


def _alert_kek_unavailable() -> None:
    """Emit at most one Sentry capture per ``_KEK_ALERT_WINDOW_S`` for a KEK
    misconfiguration, plus a structured log on EVERY occurrence.

    Shape cloned from ``services/audit.py:428-467``: ``set_tag`` before the
    capture so events are greppable per-cause, and the whole capture wrapped in
    ``try/except: pass`` because a Sentry transport failure (DSN misconfigured,
    network down before the SDK connected) must never mask or crash the path it
    is reporting on.

    Neither the tag nor the message may carry any substring of any secret — an
    alert that leaks the credential it is complaining about is worse than the
    outage it reports. Nothing here reads the KEK value or the caller's token.
    """
    global _last_kek_alert_at
    # Logged every time: the RATE of rejection is itself the operator's evidence.
    logger.error(
        "KEK unavailable — /internal permission probe rejected; "
        "operator action required (no retry can clear this)"
    )
    now = time.monotonic()
    if _last_kek_alert_at is not None and (now - _last_kek_alert_at) < _KEK_ALERT_WINDOW_S:
        return
    _last_kek_alert_at = now
    try:
        sentry_sdk.set_tag("kek_unavailable", "true")
        sentry_sdk.capture_message(
            "KEK unavailable: /internal permission probe cannot decrypt credentials",
            level="error",
        )
    except Exception:
        pass  # never mask the original failure via a Sentry failure


# ---------------------------------------------------------------------------
# Per-key token bucket (10 / minute)
# ---------------------------------------------------------------------------

_RATE_LIMIT_MAX = 10
_RATE_LIMIT_WINDOW_S = 60
_CALL_LOG_MAX_KEYS = 200

# {key_id: [monotonic_ts, monotonic_ts, ...]} — only entries inside the window
# are kept; older ones are pruned on each touch. Bounded at _CALL_LOG_MAX_KEYS
# entries; oldest insertion is evicted when full so an attacker can't grow
# the dict by spraying random key_ids.
_call_log: dict[str, list[float]] = {}


def _consume_rate_limit(key_id: str) -> bool:
    """Return True if the call should proceed, False if rate-limited.

    A monotonic-time list-prune approach keeps memory usage O(allowed bursts)
    per key rather than per second. We don't need exact precision — slowapi's
    decorator-based limiter works on the IP key, which is the wrong dimension
    for "per-key" here.
    """
    now = time.monotonic()
    window_start = now - _RATE_LIMIT_WINDOW_S
    bucket = _call_log.get(key_id, [])
    # Prune expired calls
    bucket = [ts for ts in bucket if ts >= window_start]
    if len(bucket) >= _RATE_LIMIT_MAX:
        _call_log[key_id] = bucket  # persist pruned list
        return False
    bucket.append(now)
    _call_log[key_id] = bucket
    # Bound the total number of tracked keys (dict preserves insertion order).
    while len(_call_log) > _CALL_LOG_MAX_KEYS:
        oldest = next(iter(_call_log))
        if oldest == key_id:
            break
        _call_log.pop(oldest, None)
    return True


def _reset_rate_limit() -> None:
    """Test-only helper to clear the bucket between cases."""
    _call_log.clear()


# ---------------------------------------------------------------------------
# Internal-token gate
# ---------------------------------------------------------------------------


def _verify_internal_token(request: Request) -> None:
    """Raise 403 if the X-Internal-Token header doesn't match.

    Constant-time compare (``secrets.compare_digest``) — non-negotiable on
    auth headers. A naive ``==`` is timing-side-channel vulnerable.
    """
    expected = os.getenv("INTERNAL_API_TOKEN")
    if not expected:
        # Fail closed: an unconfigured secret means the route is not safe.
        logger.error("INTERNAL_API_TOKEN not set; rejecting /internal call")
        raise HTTPException(status_code=403, detail="Internal API not configured")

    provided = request.headers.get("X-Internal-Token", "")
    if not secrets.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Forbidden")


# ---------------------------------------------------------------------------
# POST /internal/keys/{key_id}/permissions
# ---------------------------------------------------------------------------


@router.post("/keys/{key_id}/permissions")
async def get_key_permissions(
    key_id: str,
    request: Request,
    force_refresh: bool = Query(
        False,
        description=(
            "When true, bypass the in-memory permission cache and re-probe "
            "the exchange. Used by the wizard finalize-scope-recheck so a "
            "user broadening their key in the exchange dashboard between "
            "Connect and Submit cannot be masked by the 15-minute TTL."
        ),
    ),
) -> dict[str, Any]:
    """Return live ``{read, trade, withdraw}`` scopes for an api_keys row.

    Flow:
      1. Auth via ``X-Internal-Token`` (constant-time compare).
      2. Per-key rate limit (10/min, in-memory token bucket).
      3. Audit insert into ``key_permission_audit`` (caller_ip, requested_at).
         Best-effort — a write failure here logs and continues; we'd rather
         answer the call than fail closed on an audit hiccup.
      4. Load + decrypt the api_keys row.
      5. Branch on the venue. ``sfox`` and ``mt5`` are NOT ccxt exchanges —
         ``create_exchange`` raises ValueError for both — so each has its own arm
         ABOVE the ccxt path, returning the honest STRUCTURAL read-only triple
         (neither adapter exposes a trade surface, so there is no scope to
         probe). Everything else opens a CCXT exchange and calls
         ``detect_permissions`` (TTL-cached).
      6. Return the triple plus a ``detected_at`` ISO timestamp.

    Errors (PYAPI-05 — see ``docs/STATUS_CONTRACT.md``; the status line alone is
    decidable, and only a genuine service fault counts against our health):
      403 — bad/missing X-Internal-Token, or INTERNAL_API_TOKEN unconfigured.
      404 — key_id not found.
      422 — the caller's own api_keys row has no exchange set (S-10).
      429 — per-key rate limit hit.
      424 — the caller's EXCHANGE did not answer the permission probe (S-12).
            Breaker-inert; `dependency` names the venue.
      500 — KEK unavailable (S-08), the stored key is undecryptable (S-09), or
            OUR adapter construction failed (S-11 — `create_exchange` does no
            network I/O, so its non-ValueError escapes are ours, not the
            venue's; PYAPIFIX-03). All are `retryable:false`: permanent until
            an operator or a deploy acts, and none names a venue.
    """
    _verify_internal_token(request)

    if not _consume_rate_limit(key_id):
        # PYAPIFIX2-03. This throttle answers the service's OWN envelope: the
        # 429 arm of `error_contract._validate` existed but had zero call sites
        # — unadopted, not unreachable — so a throttle carried no machine
        # `code` and read, to a discriminator keying on `body.detail.code`, like
        # any other 4xx. It is the one CALLER fault an identical retry clears.
        #
        # `code` is REUSED from the app-global RateLimitExceeded handler's
        # vocabulary (`main.py`'s 429 JSONResponse), never re-minted — two
        # synonyms for one condition is the defect this contract exists to stop.
        # The explicit `headers={"Retry-After": ...}` kwarg is REPLACED, not
        # dropped: `service_error` sets the header itself from `retry_after` via
        # `_retry_after_headers`. `dependency` is omitted (a 429 is ours to
        # impose, so naming one would mint a breaker key for our own throttle).
        #
        # ⚠️ This makes a THIRD 429 body shape coexist in the service: the flat
        # `main.py` handler body, this nested envelope, and the bare scalar
        # `{"detail": "<string>"}` still raised at match.py / simulator.py /
        # portfolio.py. Deliberate. Picking the winner belongs to TS-23's owner
        # (140.2 / 146) when it migrates those two — not here.
        raise service_error(
            429,
            "RATE_LIMITED",
            retryable=True,
            retry_after=int(_RATE_LIMIT_WINDOW_S),
            detail="Too many permission probes for this key. Try again in a moment.",
        )

    supabase = get_supabase()

    # Caller IP — Railway/Vercel forward via X-Forwarded-For. Take the
    # leftmost (original client) entry. Fall back to direct peer.
    forwarded = request.headers.get("x-forwarded-for", "")
    caller_ip: Optional[str]
    if forwarded:
        caller_ip = forwarded.split(",")[0].strip() or None
    else:
        caller_ip = request.client.host if request.client else None

    # Load the api_keys row FIRST. We deliberately insert the audit row
    # AFTER the FK target is confirmed to exist — otherwise an unknown
    # key_id would fire a stream of FK-failing audit inserts and silently
    # log them (the prior ordering swallowed those by best-effort), making
    # 404 attempts invisible to the audit trail.
    api_key_row = one(
        supabase.table("api_keys").select("*").eq("id", key_id).maybe_single().execute()
    )
    # maybe_single().execute() returns None (not an APIResponse) for an unknown
    # key_id; one() collapses both that and a null/non-dict .data to None so the
    # intended 404 fires instead of a 500.
    if not api_key_row:
        raise HTTPException(status_code=404, detail="API key not found")

    # Audit: best-effort — never let an audit failure break the call.
    try:
        supabase.table("key_permission_audit").insert({
            "api_key_id": key_id,
            "caller_ip": caller_ip,
        }).execute()
    except Exception as exc:
        logger.warning(
            "key_permission_audit insert failed for key=%s: %s", key_id, exc
        )

    key_data = api_key_row

    try:
        kek = get_kek()
    except RuntimeError:
        # S-08 / PYAPI-05 + PYAPI-06 — the same missing/rotated KEK as S-07 on
        # /api/encrypt-key, on the endpoint the findings doc never listed. It is
        # permanent until an operator acts, so R-1 makes it 500 retryable:false
        # and it can never feed the breaker.
        _alert_kek_unavailable()
        raise service_error(
            500,
            "KEK_UNAVAILABLE",
            dependency="kek",
            retryable=False,
            detail="Credential encryption is not configured. This needs an operator, not a retry.",
        )

    try:
        api_key, api_secret, passphrase = decrypt_credentials(key_data, kek)
    except Exception:
        # S-09 / PYAPI-05 — A-02. The status was already right; what was missing
        # is the machine code and the explicit retryable:false. A key that cannot
        # be decrypted will never decrypt on an identical retry, so counting it
        # guarantees a self-sustaining outage.
        logger.error("Failed to decrypt API key %s for permission probe", key_id)
        raise service_error(
            500,
            "KEY_UNDECRYPTABLE",
            dependency="kek",
            retryable=False,
            detail="This stored key could not be decrypted. It must be reconnected.",
        )

    exchange_name = key_data.get("exchange")
    if not exchange_name:
        # S-10 / PYAPI-05 — the clearest mis-attribution in the file. A NULL
        # column on the CALLER'S OWN row answered 502, i.e. "our upstream is
        # broken", which is false under any reading and counted against our
        # health. It is caller data: CALLER class, 422.
        raise service_error(
            422,
            "KEY_MISSING_EXCHANGE",
            retryable=False,
            detail="This API key has no exchange set and cannot be probed.",
        )

    # SFOX-05 (F2): sfox is NOT a ccxt exchange — create_exchange RAISES ValueError
    # for it, which the ccxt path below maps to a misleading 400/502 at the
    # finalize-wizard permission probe. Branch BEFORE create_exchange and probe via
    # the GET-only SfoxClient (mirroring routers/exchange._validate_sfox_key). sFOX
    # exposes NO per-key scope endpoint, so read-only is STRUCTURAL (the adapter is
    # GET-only, HTTP verb hardcoded) — a successful auth probe returns the honest
    # structural triple {read:True, trade:False, withdraw:False}; there is no
    # trade/withdraw surface to grant. This closes the phase-119 F2 misdirection.
    if exchange_name == "sfox":
        from services.closed_sets import SFOX_DISABLED_DETAIL, sfox_enabled_server
        from services.sfox_client import SfoxApiError
        from services.sfox_factory import make_sfox_client

        # SFOX-06 founder gate: NEVER fire a live sFOX read while the integration
        # is disabled — mirrors routers/exchange.validate_key + process_key. The DB
        # CHECK admits 'sfox' unconditionally, so a stored sfox key can exist
        # pre-go-live; without this gate the permission probe would decrypt its
        # token and hit sFOX production behind the static-egress proxy.
        if not sfox_enabled_server():
            raise HTTPException(status_code=400, detail=SFOX_DISABLED_DETAIL)

        now_iso = datetime.now(timezone.utc).isoformat()
        api_key_str = api_key.strip()
        if not api_key_str:
            # An empty/whitespace credential cannot authenticate — fail CLOSED
            # (probe_error), never a 500 from SfoxClient.__init__'s empty-key guard.
            return {
                "read": False,
                "trade": False,
                "withdraw": False,
                "probe_error": True,
                "detected_at": now_iso,
            }

        sfox_client = None
        try:
            # Construct INSIDE the try so a make_sfox_client / SfoxClient ctor
            # ValueError (e.g. a misconfigured WORKER_EGRESS_PROXY_URL) fails CLOSED
            # as a probe error, not an unhandled 500 at the finalize-wizard probe.
            sfox_client = make_sfox_client(api_key_str)
            await sfox_client.get_balances()
            # Auth + read proven; the structural read-only triple (no scope probe).
            return {
                "read": True,
                "trade": False,
                "withdraw": False,
                "probe_error": False,
                "detected_at": now_iso,
            }
        except SfoxApiError as exc:
            if exc.status in (401, 403):
                # DEFINITIVE auth rejection: the exchange ANSWERED, rejecting the
                # key. Consistent with routers/exchange._validate_sfox_key, which
                # maps a sfox 401/403 to the definitive AUTH_FAILED — the two
                # surfaces must agree on the same upstream signal, else a revoked
                # key reads as KEY_AUTH_FAILED at connect but a misleading
                # KEY_NETWORK_TIMEOUT ("could not contact") at the finalize probe.
                # Honestly scopeless: reads nothing, probe_error:False (the exchange
                # WAS contacted — not a network/"try again" state).
                # NOTE: the "a 4xx behind the shared static-egress proxy could be a
                # transient IP/WAF block, not a revoked key" ambiguity is real but
                # applies to BOTH surfaces identically; changing it is a founder
                # decision that must move validate_key + this probe together, not a
                # unilateral split here (see deferred-items).
                return {
                    "read": False,
                    "trade": False,
                    "withdraw": False,
                    "probe_error": False,
                    "detected_at": now_iso,
                }
            # 429 / 5xx / shape(0): an UPSTREAM/transport failure that yields NO
            # clear answer about the key -> fail CLOSED transient (probe_error:True,
            # not cached), the ccxt _FAIL_CLOSED semantics. Never a false grant.
            logger.warning(
                "internal permission probe: sFOX transient upstream failure "
                "(status=%s) for key=%s", exc.status, key_id,
            )
            return {
                "read": False,
                "trade": False,
                "withdraw": False,
                "probe_error": True,
                "detected_at": now_iso,
            }
        except ValueError as exc:
            logger.warning(
                "internal permission probe: sFOX client construction failed for "
                "key=%s: %s", key_id, exc,
            )
            return {
                "read": False,
                "trade": False,
                "withdraw": False,
                "probe_error": True,
                "detected_at": now_iso,
            }
        finally:
            if sfox_client is not None:
                await sfox_client.aclose()

    # MT5-13 — mt5 is NOT a ccxt exchange either, and it had no branch here. It
    # fell through to `create_exchange`, which raises ValueError("Unsupported
    # exchange: mt5") -> the 400 below -> finalize-wizard renders EVERY probe
    # failure as KEY_NETWORK_TIMEOUT ("we could not reach the exchange, try
    # again"). So a PERMANENT unsupported-venue condition was sold to the user as
    # a transient one, on a route that fires on EVERY submit: MT5 strategies
    # could not be finalized at all, and the retry the copy invited could never
    # work (measured 2026-08-04 — the founder clicked Submit five times before
    # this was traced). Branch BEFORE create_exchange, exactly as sfox does above.
    #
    # Read-only is STRUCTURAL here, so there is no scope to probe:
    #   * `Mt5Client` composes read methods + the `order_check` probe ONLY — no
    #     trade surface, no `__getattr__` passthrough. Our code cannot trade with
    #     this credential whatever it is. That is the same argument the sfox arm
    #     above makes for its GET-only adapter, and it is why neither venue emits
    #     a probed scope triple.
    #   * On TOP of that, the stored credential was proven investor-only
    #     BEHAVIOURALLY at connect: `routers/exchange._validate_mt5_key` runs
    #     `order_check` and REJECTS a trade-capable (master) login, persisting
    #     nothing. An MT5 investor password cannot be promoted to a master one —
    #     broadening means supplying a DIFFERENT credential, which re-runs connect
    #     and that validator.
    # The scope-broadening threat this `force_refresh` probe exists to catch
    # therefore has no MT5 instance, and the structural triple is the honest
    # answer rather than a convenient one.
    #
    # Deliberately NO live gateway round-trip, which is where this diverges from
    # the sfox arm's `get_balances()`: an RPyC `login` switches the ONE shared
    # terminal onto this account (the MT5CONC-02 hazard the worker serialises
    # behind a single gateway lock), and it would buy zero scope information
    # because the answer is fixed by construction. Liveness is the sync path's
    # job and fails loudly there; this endpoint answers scopes.
    if exchange_name == "mt5":
        return {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
            "detected_at": datetime.now(timezone.utc).isoformat(),
        }

    try:
        exchange = create_exchange(exchange_name, api_key, api_secret, passphrase)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        # S-11 / PYAPIFIX-03 (H-2) — the 424 this arm used to raise was wrong,
        # and deliberately reversed here. `services/exchange.py` create_exchange
        # is EXCHANGE_CLASSES.get(), a dict build, cls(config) and two attribute
        # sets: ZERO network I/O. Nothing has been sent to the venue when this
        # fires, so a non-ValueError escape is a TypeError / AttributeError /
        # ImportError / OOM in OUR adapter construction — ours, always.
        #
        # As a 424 it was breaker-inert AND a 4xx, so an outright bug in our own
        # code counted nowhere and paged nobody, while the body told the user
        # their venue was down. R-1 classes it SERVICE-PERMANENT: 500,
        # retryable:false, no Retry-After (only a deploy can clear it).
        #
        # No `dependency`: 140.2 keys its breaker on that field (SEAMCORE-01), so
        # a venue name on a 500 mints a per-dependency breaker key for something
        # that is not ours. Plan 140.1.1-01's C3 membership guard now REFUSES it
        # at construction — this is enforced, not merely intended.
        #
        # Code is ADAPTER_INIT_FAILED, not EXCHANGE_INIT_FAILED: the code names
        # OUR adapter construction. A code that names the exchange contradicts a
        # SERVICE-PERMANENT attribution in the one field 140.2 discriminates on.
        #
        # logger.error, not warning: a 500 is page-worthy, and the sibling arm
        # 18 lines below (permission detection) already uses error. The raw
        # exception stays in the log, never in the body.
        logger.error(
            "Adapter init failed for key=%s exchange=%s (our fault — create_exchange does no network I/O)",
            key_id, exchange_name,
        )
        raise service_error(
            500,
            "ADAPTER_INIT_FAILED",
            retryable=False,
            detail="Something went wrong on our side while opening this connection. Nothing is wrong with your key.",
        )

    try:
        perms = await detect_permissions(
            exchange,
            api_key_id=key_id,
            force_refresh=force_refresh,
        )
    except Exception as exc:
        logger.error(
            "Permission detection failed for key=%s exchange=%s: %s",
            key_id, exchange_name, exc,
        )
        # S-12 / PYAPI-05 — C-12's headline. Binance maintenance, a key revoked
        # at the venue and an IP-allowlist change ALL land here, uncached, five
        # badges per dashboard render. As a 502 that was five recorded failures
        # and a platform-wide trip that then denied Deribit users, the optimizer,
        # admin match and CSV finalize. As a 424 it is zero recorded failures,
        # and the user is told which venue is not answering.
        raise service_error(
            424,
            "EXCHANGE_PROBE_FAILED",
            dependency=str(exchange_name),
            retryable=True,
            detail="Your exchange did not answer the permission check. This is a problem at the venue — try again shortly.",
        )
    finally:
        try:
            await aclose_exchange(exchange)
        except Exception:
            pass

    return {
        "read": bool(perms.get("read", False)),
        "trade": bool(perms.get("trade", False)),
        "withdraw": bool(perms.get("withdraw", False)),
        # Forward probe_error so the Next layer (and downstream
        # KeyPermissionBadge) can distinguish "exchange API down" from
        # "key actually revoked / read missing". Defaults to False so a
        # successful probe stays explicit. See key_permissions._FAIL_CLOSED.
        "probe_error": bool(perms.get("probe_error", False)),
        # Set only when the venue DID answer, but not clearly: the finalize route
        # then does not claim the exchange was out of reach.
        **({"unreadable": True} if perms.get("unreadable") else {}),
        "detected_at": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# POST /internal/keys/{key_id}/rotate-secret
# ---------------------------------------------------------------------------


class RotateSecretRequest(BaseModel):
    new_secret: str
    # 164.5.3 fix-python (review finding 1, 2026-09-20) — OPTIONAL,
    # BACKWARD-COMPATIBLE owner-scoping field. Defense-in-depth: without it, a
    # holder of INTERNAL_API_TOKEN can use this endpoint as a rate-limited
    # password oracle against an arbitrary key_id (an attacker-supplied
    # candidate password, with a live broker login disclosed on success) — a
    # materially worse primitive than the read-only sibling `get_key_permissions`.
    # The primary control stays the session-scoped ownership check at the
    # Next.js caller (`src/app/api/keys/[id]/rotate-secret/route.ts`); this is
    # depth, not the control. Optional so either half can land first without a
    # broken window: when absent, behavior is UNCHANGED (no owner filter).
    # ⛔ CALLER CONTRACT — not wired here (a sibling owns that file): the
    # Next.js route must be updated to pass the session `user_id` in this
    # field for the depth to take effect.
    user_id: str | None = None


@router.post("/keys/{key_id}/rotate-secret")
async def rotate_key_secret(
    key_id: str, request: Request, req: RotateSecretRequest
) -> dict[str, Any]:
    """Re-validate a corrected MT5 investor password against the live broker
    and, only on success, re-encrypt and return fresh ciphertext.

    164.5.3 / MT5CREDS, D-04 (founder decision, 2026-09-20). This is the ONLY
    place in the phase that touches a live credential in plaintext — mirrors
    ``get_key_permissions``'s posture exactly: plaintext never leaves this
    service. The caller (a new Next.js route, plan 04 of this phase) supplies
    only the new password; the login and broker server the credential is
    checked against come from THIS SERVICE's own decrypt of the stored row,
    never from the browser or from Next.js (D-03: login/server cannot change
    via this path — that is what Delete + Add Key means).

    Flow, mirroring ``get_key_permissions``'s own ordering:
      1. Auth via ``X-Internal-Token`` (constant-time compare, reused verbatim).
      2. Per-key rate limit (the SAME ``_consume_rate_limit`` bucket
         ``get_key_permissions`` already uses, keyed on ``key_id`` — this is
         defense-in-depth mirroring the sibling endpoint's posture, not a new
         mechanism).
      3. Load the row; 404 if absent — BEFORE any decrypt. Optionally scoped
         to ``req.user_id`` when the caller supplies it (defense-in-depth
         owner check, review finding 1, 164.5.3 fix-python) — a mismatched
         owner also reads 404, never disclosing that the key_id exists under
         a different account.
      4. Venue-scope gate: 422 if the row's ``exchange`` is not ``mt5`` —
         BEFORE any decrypt. Defense-in-depth; the Next.js side (plan 04)
         enforces the same gate as the primary control.
      5. MT5 go-dark gate: 400 ``VENUE_DISABLED`` if ``mt5_enabled_server()`` is
         false — BEFORE the KEK load, any decrypt and any live probe (Phase 240
         plan 05, CONN-05). The same flat body ``/api/validate-key`` answers.
      6. Load the KEK; 500 ``KEK_UNAVAILABLE`` if unconfigured.
      7. ``decrypt_credentials`` the row to recover ``(login, OLD password,
         broker_server)``. The OLD password is only ever compared, after the
         probe in step 8 succeeded, in constant time over its UTF-8 bytes
         (``secrets.compare_digest``), to report ``secret_changed`` (Phase 228,
         CONN-02); it is never logged or returned; 500 ``KEY_UNDECRYPTABLE`` on a genuine
         decrypt failure (``InvalidToken`` / ``JSONDecodeError`` / ``KeyError``
         only — narrowed per review finding 3; an unrelated bug propagates as
         an unhandled 500 instead of being mislabeled as a broken key).
      8. Call ``_validate_mt5_key(login, req.new_secret, broker_server)`` —
         the SAME gateway probe MT5 create already uses, with the SAME
         three-argument credential-slot order (login -> api_key position, new
         password -> api_secret position, broker_server -> passphrase
         position). Its exceptions (``AUTH_FAILED_DETAIL`` /
         ``MT5_MASTER_PASSWORD_DETAIL`` / ``MT5_WRONG_SERVER_DETAIL``, a
         ``VenueTransientHTTPException``, or a gateway-unconfigured
         ``service_error``) PROPAGATE UNCAUGHT — this lets the Next.js
         caller's existing ``classifyKeyValidationError`` cascade recognise
         them byte-identically, with zero new TS vocabulary. Nothing is
         re-encrypted or returned on any of these paths (D-04). The returned
         result is captured and asserted to be the success shape ``{"valid":
         True, "read_only": True}`` (review finding 2) — its only non-raising
         exit — before proceeding, rather than trusting that invariant blindly
         across the module boundary.
      9. On success, ``encrypt_credentials`` the UNCHANGED login/server with
         the NEW password and return its six ciphertext fields plus
         ``venue_account_id`` and the boolean ``secret_changed`` (false when the
         typed password equals the stored one byte for byte, so the caller can
         skip the write). ``login`` is the ONLY plaintext value in the
         response — never the password, never the broker server
         (T-164.5.3-06).

    ⛔ No line in this function logs, echoes, or otherwise surfaces
    ``req.new_secret``, the decrypted old password, or the broker server.

    Errors:
      403 — bad/missing X-Internal-Token, or INTERNAL_API_TOKEN unconfigured.
      404 — key_id not found.
      422 — the row's exchange is not ``mt5``.
      429 — per-key rate limit hit.
      400 — MT5 is switched off (``VENUE_DISABLED``), or the broker rejected the new credential (three distinguishable
            detail strings, propagated from ``_validate_mt5_key`` uncaught).
      500 — KEK unavailable, the stored key is undecryptable, or
            ``_validate_mt5_key`` returned a non-success shape without
            raising (``MT5_VALIDATE_INVARIANT_VIOLATION`` — should be
            unreachable; see review finding 2).
    """
    _verify_internal_token(request)

    if not _consume_rate_limit(key_id):
        raise service_error(
            429,
            "RATE_LIMITED",
            retryable=True,
            retry_after=int(_RATE_LIMIT_WINDOW_S),
            detail="Too many secret-rotation attempts for this key. Try again in a moment.",
        )

    supabase = get_supabase()

    # Finding 1 (defense-in-depth): scope the row load to the caller's own
    # key when `req.user_id` is supplied. A mismatched owner reads as
    # "not found" (404), not 403 — this must not disclose that a key_id
    # exists under a different account. Absent `req.user_id` (old/existing
    # callers), the query is byte-identical to before this fix.
    query = supabase.table("api_keys").select("*").eq("id", key_id)
    if req.user_id:
        query = query.eq("user_id", req.user_id)
    key_data = one(query.maybe_single().execute())
    if not key_data:
        raise HTTPException(status_code=404, detail="API key not found")

    if key_data.get("exchange") != "mt5":
        raise HTTPException(
            status_code=422,
            detail="This endpoint only rotates MT5 credentials.",
        )

    # Phase 240 plan 05 (CONN-05), CONTEXT discretion resolution: a rotate while MT5
    # is dark would run a LIVE probe against a dark venue (`_validate_mt5_key` below
    # reaches the gateway). The gate sits AFTER the token, rate-limit, 404 and 422
    # arms so those keep their statuses, and BEFORE the KEK load and the decrypt so
    # nothing sensitive is touched. Same flat VENUE_DISABLED 400 and the same
    # detail constant as `/api/validate-key`'s MT5 gate.
    if not mt5_enabled_server():
        raise VenueTransientHTTPException(
            status_code=400,
            code="VENUE_DISABLED",
            detail=MT5_DISABLED_DETAIL,
            recoverable=False,
        )

    try:
        kek = get_kek()
    except RuntimeError:
        raise service_error(
            500,
            "KEK_UNAVAILABLE",
            dependency="kek",
            retryable=False,
            detail="Credential encryption is not configured. This needs an operator, not a retry.",
        )

    try:
        login, old_password, broker_server = decrypt_credentials(key_data, kek)
    except (InvalidToken, json.JSONDecodeError, KeyError):
        # Finding 3: narrowed from a bare `except Exception:` to the exception
        # types `decrypt_credentials` actually raises for a genuine decrypt
        # failure — InvalidToken (bad KEK/DEK, malformed/missing ciphertext
        # columns), JSONDecodeError (corrupted decrypted payload), KeyError
        # (payload missing an expected credential slot). A bug elsewhere (e.g.
        # a TypeError from a future signature change) now propagates as an
        # unhandled 500 instead of being mislabeled "reconnected" advice that
        # would instruct the founder to delete a perfectly good key.
        # `exc_info=True` records the type + traceback on the operator side —
        # the prior bare `logger.error` recorded neither. Never the credential
        # itself: decrypt_credentials raises before any plaintext is bound to
        # a local the log statement could reach.
        logger.error(
            "Failed to decrypt API key %s for secret rotation", key_id, exc_info=True
        )
        raise service_error(
            500,
            "KEY_UNDECRYPTABLE",
            dependency="kek",
            retryable=False,
            detail="This stored key could not be decrypted. It must be reconnected.",
        )

    # D-04: validate BEFORE persisting. A failed validation's exceptions
    # propagate uncaught — nothing below this line runs on that path.
    validate_result = await _validate_mt5_key(login, req.new_secret, broker_server)
    # Finding 2: capture and assert the probe's result rather than discarding
    # it. `_validate_mt5_key`'s only non-raising exit is the success shape
    # `{"valid": True, "read_only": True}` — an invariant that lives in
    # routers/exchange.py, not here. Make the guarantee local so a future
    # change to that invariant fails loudly at the one call site in this
    # phase that persists a credential, rather than silently re-encrypting
    # and returning ciphertext for a probe that did not actually succeed.
    if not (
        validate_result.get("valid") is True
        and validate_result.get("read_only") is True
    ):
        logger.error(
            "rotate_key_secret: _validate_mt5_key returned a non-success shape "
            "without raising for key=%s (invariant violation)", key_id,
        )
        raise service_error(
            500,
            "MT5_VALIDATE_INVARIANT_VIOLATION",
            retryable=False,
            detail="Credential validation returned an unexpected result. Nothing was changed.",
        )

    # Phase 228 (CONN-02): probe-then-compare. Computed only AFTER the broker
    # accepted the typed password, so `secret_changed: False` means the stored
    # password equals the typed one AND it signs in. Byte equality of the two
    # UTF-8 encodings, verbatim (no trim, no case fold, no normalisation: D-08).
    # Both sides are encoded because `compare_digest` raises TypeError on a
    # non-ASCII `str` pair. Neither password nor this result is logged.
    secret_changed = not secrets.compare_digest(
        old_password.encode("utf-8"), req.new_secret.encode("utf-8")
    )

    encrypted = encrypt_credentials(login, req.new_secret, broker_server, kek)
    # WR-04 (164.5.3 review) — normalise the identifier the caller may
    # BACKFILL from this response, matching every other writer of this
    # column: create-with-key and validate-and-encrypt both `.trim()`, and
    # create_wizard_strategy stamps `NULLIF(btrim(...), '')`. An untrimmed
    # value renders with a stray space on the key card AND does not collide
    # with its own trimmed twin in the partial UNIQUE index
    # `api_keys_user_exchange_venue_account_uniq`, which is the index that
    # exists to stop one broker account being connected twice.
    # ⛔ The ciphertext is built from the UNTRIMMED `login` on purpose: it
    # must stay byte-identical to what the broker authenticated. Only the
    # returned display/identity value is normalised.
    # The normalisation is services.mt5_validation.mt5_venue_account_id, the
    # one helper the poll's MT5 stamp also uses, so rotate and poll write the
    # same bytes.
    return {
        **encrypted,
        "venue_account_id": mt5_venue_account_id(login),
        "secret_changed": secret_changed,
    }
