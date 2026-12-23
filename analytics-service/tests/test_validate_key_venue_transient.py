"""PYAPIFIX2-01 — the venue-transient class on the LIVE key-connect route.

**The defect.** `POST /api/validate-key` is the live key-connect path
(`create-with-key`, `composite/add-key`, `keys/validate-and-encrypt`). When a
venue is having a bad day, the router has ALREADY classified which condition
occurred — and then throws that classification away, emitting only a human
sentence: `HTTPException(400, detail="<scalar str>")`. The TypeScript seam
(`src/lib/analytics-client.ts:174-181`) wraps that sentence as an
`AnalyticsUpstreamError` **message** and `classifyKeyValidationError`
(`src/lib/wizardErrors.ts:936-1035`) SUBSTRING-MATCHES it. Two of the five
transient verdicts match no branch:

    EXCHANGE_UNAVAILABLE  "Exchange is currently unavailable…"  -> UNKNOWN / 500
    NETWORK_UNAVAILABLE   "Network error reaching the exchange…" -> UNKNOWN / 500

⇒ **a Binance maintenance window during key-connect renders as "something went
wrong, our team has been notified", with no retry affordance** — verbatim the
DOGFOOD-3 dead end `wizardErrors.ts` was written to kill.

**What this file pins.** The Python half of the fix, at ALL SEVEN members of the
class (enumerated by BEHAVIOUR, not by the two sites the review happened to
name — closing a class at a subset is the instance-not-class defect that cost
this programme 37 scrapped commits):

    C1  routers/exchange.py   sFOX HTTP 429                    (except SfoxApiError)
    C2  routers/exchange.py   sFOX 5xx / status==0 transport   (except SfoxApiError)
    C3  routers/exchange.py   MT5 probe timeout                (except asyncio.TimeoutError)
    C4  routers/exchange.py   MT5 account mismatch             (except Mt5AccountMismatchError)
    C5  routers/exchange.py   MT5 transient client error       (except Mt5ClientError)
    C6  routers/exchange.py   the ccxt verdict collapse        (if result["error"]:)
    C7  routers/portfolio.py  the verify-strategy collapse     (if validation.get("error"):)

Each now answers **424** with a FLAT body — `{detail, code, recoverable}` — where
`detail` is a scalar string **byte-identical to the copy that shipped before**,
so the substring cascade's INPUT is provably unchanged (zero regression on the
three codes that classify correctly today), while a machine `code` and a
`recoverable` boolean ride alongside for 140.3 to branch on.

C7 is a **DEAD ROUTE** — `/api/verify-strategy` has no TypeScript caller (zero
hits among the nine seam paths in `src/lib/analytics-client.ts`). It is closed
here on **CLASS INTEGRITY** grounds only, never on a "carries real traffic"
argument, which is false for this site (RESEARCH C-3).

Why each assertion matters (Rule 9 — these encode ECONOMICS, not the
implementation's own formula):

  - **`type(body["detail"]) is str`** is not a style check. `service_error(...)`
    nests an OBJECT at `body["detail"]`; through `error.detail ?? …` that
    stringifies to `"[object Object]"`, misses every cascade branch, and takes
    `RATE_LIMITED`, `PROBE_FAILED` and `DDOS_PROTECTION` from correct-or-nearly
    to the terminal dead end. **This assertion, together with the exact key-set
    pin, IS the 3-code regression fence** — a grep cannot be, because every
    `service_error` call in these routers is multi-line, so a regressing
    `service_error(\n    424,` scores zero grep hits and sails through.
  - **`body["detail"] == <literal typed here>`** is the cross-language contract.
    A reword on either side silently breaks classification.
  - **`recoverable` pinned in BOTH directions.** A field that is always `True`
    pins nothing. The permanent control (`AUTH_FAILED` ⇒ `False`) and the
    unknown-code control (⇒ `True`) are what give it teeth.
  - **status is 424, remapped from 400 by 140.3-06 (ledger row TS-32).** 424 is
    CALLER'S EXCHANGE (STATUS_CONTRACT.md §5) — the third party THE CALLER NAMED
    is at fault. The 400 these sites used to answer said the CALLER'S REQUEST
    was at fault, which is false on every one of the seven arms: each is a venue
    failure the router has already classified as such. That is an
    ATTRIBUTABILITY defect on the wire, and it is what this remap closes.
    The row's stated `BLOCKED-BY: TS-05` named the WRONG row (CONTEXT
    correction C-4): the remap is BODY-NEUTRAL, because `main.py`'s handler
    serialises the flat body independent of status and the class guard already
    admitted the whole 4xx band. The real blocker was **TS-35** — the TS
    classifier deriving everything from the message string — and it landed in
    `140.3-05`, which made `classifyKeyValidationError` read `body.code` first.
    ⚠️ The wizard's RENDER of a 424 is still owed (TS-18, plan `140.3-11`), and
    `job_worker.py`'s `_HTTP_TRANSIENT_4XX` deliberately does NOT yet contain
    424 (TS-10, re-homed to Phase 141). Neither is in scope here.

ORACLE DISCIPLINE (programme non-negotiable #3). Every WIRE expectation below —
status, key set, `detail`, `code`, `recoverable` — is a **literal typed into
this file**. The `recoverable` derivation lives in the router and is imported
nowhere here. **Exactly one class of production import is permitted, and it is
REQUIRED**: the cross-artifact copy pins at the bottom of this file import the
copy constants from `services.exchange` *inside the pin function bodies* and
compare them to the same module-level `EXPECTED_*` literals the wire cases use.
That is the `tests/test_sfox_validate.py:462-471` pattern, and it is permitted
precisely because it makes the oracle CROSS-artifact (test literal vs production
constant) rather than self-referential.

⚠️ **Why the pins are not optional.** C1-C5 name their constant in the router,
so the wire cases genuinely prove byte-identity there. **C6 and C7 read
`result["error"]` / `validation["error"]` — values THIS FILE STUBS.** Those
cases prove PASS-THROUGH only; on their own they could not detect a reword of
the real production copy, so a copy change would silently break the cascade at
the two highest-traffic sites with every test still green. The pins close that.

⚠️ **ANALOG WARNING.** `tests/test_mt5_validate.py` imports the production
detail constants at module scope and asserts `ei.value.detail ==
NETWORK_ERROR_DETAIL` — the oracle reading its expectation out of the thing
under test, so rewording the constant ships green. That file's own 140.1.1
correction says so at `:483-489`. **Do not copy it.** The pattern copied here is
`tests/test_sfox_validate.py:48` / `:242` / `:462-471`.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient


# --------------------------------------------------------------------------- #
# The copy, typed here. Read once at HEAD and retyped — never imported at module
# scope. These are the EXACT strings the TS substring cascade classifies; if one
# of them changes, `classifyKeyValidationError` changes behaviour.
# --------------------------------------------------------------------------- #

EXPECTED_RATE_LIMITED_DETAIL = (
    "Exchange rate-limited the validation request. Wait a moment and try "
    "again — repeated failures may indicate a missing read scope."
)
EXPECTED_NETWORK_ERROR_DETAIL = (
    "Network error reaching the exchange. Check connectivity and try again."
)
EXPECTED_AUTH_FAILED_DETAIL = (
    "Authentication failed. Check your API key and secret."
)
EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL = (
    "Exchange is currently unavailable. Try again in a few minutes."
)
EXPECTED_DDOS_PROTECTION_DETAIL = (
    "Exchange blocked the validation request at the edge "
    "(DDoS / WAF protection). Check region / IP allowlist."
)
EXPECTED_PROBE_FAILED_DETAIL = (
    "Could not verify the key's permission scopes — the permission probe "
    "failed. Try again in a moment."
)
# 167-CREDTRUST plan 01 (D-05, D-07, S-27) — the narrowed MT5
# `except Mt5ClientError` transient tail's own detail, no longer
# EXPECTED_NETWORK_ERROR_DETAIL. Byte-identical to `SIGN_IN_FAILED_DETAIL`
# (services/exchange.py), asserted below rather than assumed.
EXPECTED_SIGN_IN_FAILED_DETAIL = (
    "The sign-in attempt did not complete, and the venue did not confirm "
    "the credential."
)

# Phase 225 (SIGNINREFUSED) - the login-stage -6 refusal's own detail, the wire body of
# the C5 `mt5_sign_in_refused` case. Typed here independently of
# `services/closed_sets.py`; the hoisted-copy pin below COMPARES the two.
EXPECTED_MT5_SIGN_IN_REFUSED_DETAIL = (
    "Your broker answered and refused this sign-in. Check the account number, the "
    "investor password and the server name."
)

# Phase 164.6.6.3 plan 05 (D-09, D-10) - the known-server pre-check's own detail, the
# wire body of C8. Typed here independently of `services/closed_sets.py`; the
# hoisted-copy pin below COMPARES the two. Not an echo of the submitted server.
EXPECTED_MT5_SERVER_UNKNOWN_DETAIL = (
    "Our MetaTrader terminals do not recognise this server yet. Check the "
    "spelling of the name; if it is right, we have been notified and will add it."
)

# Phase 265 (CARRIEDMEDIUMS, founder ruling 2026-12-06 "New retryable message") - the
# server half of site C4: the session reports ANOTHER broker server, or none. Typed here
# independently of `services/closed_sets.py`; the hoisted-copy pin below COMPARES the two.
# Static: no submitted text and no reported server value is interpolated into it.
EXPECTED_MT5_SERVER_MISMATCH_DETAIL = (
    "We signed in, but your broker reported a different server name than the one you "
    "entered, or reported none. Check the server name against your MT5 login window, "
    "character for character. If it matches, submitting it again can end here too."
)

# Phase 164.6.6.3.2 D-02 - the terminal-busy refusals' shared detail, the wire body of
# C9 (an owed scrub) and C10 (a held lease). Typed here independently of
# `services/closed_sets.py`; the hoisted-copy pin below COMPARES the two. It is true at
# BOTH sites: at C9 nothing else is running, the terminal owes a scrub from an earlier
# check, so it must never say another check is using the connection.
EXPECTED_MT5_TERMINAL_BUSY_DETAIL = (
    "Our MetaTrader connection was busy and could not take this check yet. "
    "Try again in a minute."
)

# Phase 218 (SELFHEAL) - the wire body of C9 now. The owed-scrub gate pays the scrub inline
# and refuses only when it does not end `scrubbed`; that refusal names its own code. Typed
# here independently of `services/closed_sets.py`; the hoisted-copy pin below COMPARES them.
EXPECTED_MT5_TERMINAL_NOT_READY_DETAIL = (
    "Our MetaTrader connection could not be made ready for this check, so it did not run. "
    "Try again in a minute."
)

# The synthetic unknown-code control. Deliberately NOT a member of any real
# vocabulary — if a future phase mints this string as a real code, this control
# stops testing what it claims to and must be re-synthesised.
UNKNOWN_CODE = "ZZ_UNRECOGNISED_VENUE_CODE"
UNKNOWN_CODE_DETAIL = "A synthetic verdict from a venue code this router has never seen."

# The contract's own shape. A key ADDED or DROPPED on either side reddens.
EXPECTED_BODY_KEYS = {"detail", "code", "recoverable"}
# 424 = CALLER'S EXCHANGE (STATUS_CONTRACT.md §5). Remapped from 400 by 140.3-06
# (ledger row TS-32); see `_assert_flat_venue_body` for why the old 400 was a
# false accusation and why the remap did not move a single byte of the body.
EXPECTED_STATUS = 424

_SERVICE_KEY = "venue-transient-suite-service-key"

# --------------------------------------------------------------------------- #
# The committed cross-language fixture. LOADED, never generated: the `python`
# and `frontend-test` CI jobs are siblings with no `needs:` edge, so a file one
# writes is invisible to the other. 140.3 binds its TS parity test to these same
# bytes (ledger row TS-35).
# --------------------------------------------------------------------------- #

_FIXTURE = Path(__file__).parent / "fixtures" / "validate_key_venue_transient_contract.json"
_SPEC: dict[str, Any] = json.loads(_FIXTURE.read_text(encoding="utf-8"))
_CASES: list[dict[str, Any]] = _SPEC["cases"]
_BY_TRIGGER: dict[str, dict[str, Any]] = {c["trigger"]: c for c in _CASES}

# The census of cases this suite CLAIMS, retyped from the fixture at HEAD. The
# fence below is one-to-one in BOTH directions, which the per-case assertions
# alone are not: deleting a case reddens (`_BY_TRIGGER[trigger]` → KeyError), but
# nothing stopped a case being ADDED. The fixture is 140.3's TypeScript parity
# input, so a fabricated 15th case would hand the other language a contract this
# service never emits — the same drift the `spec["body"] == body` assertion
# prevents, arriving from the other side.
EXPECTED_FIXTURE_TRIGGERS = {
    "sfox_http_429",
    "sfox_http_503",
    "mt5_probe_timeout",
    "mt5_account_mismatch",
    "mt5_server_mismatch",
    "mt5_client_error_transient",
    "mt5_sign_in_refused",
    "mt5_post_login_client_error",
    "mt5_server_unknown",
    "mt5_scrub_owed",
    "mt5_lease_busy",
    "ccxt_rate_limited",
    "ccxt_ddos_protection",
    "ccxt_exchange_unavailable",
    "ccxt_network_unavailable",
    "ccxt_probe_failed",
    "ccxt_auth_failed_permanent_control",
    "unknown_future_code_control",
    "verify_strategy_exchange_unavailable",
    "verify_strategy_auth_failed_permanent_control",
}


# --------------------------------------------------------------------------- #
# Harness
# --------------------------------------------------------------------------- #


@pytest.fixture()
def app_client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """The FULL ``main.app`` as a TestClient.

    The BODY on the wire is what this file asserts, so the request MUST traverse
    the app's exception handlers — a bare ``FastAPI()`` with the router mounted
    would not have the ``VenueTransientHTTPException`` handler registered and
    would render the DEFAULT ``{"detail": …}`` shape, i.e. it would silently
    "pass" a body that never carried the machine code. Cloned from
    ``tests/test_process_key_onboard_contract.py``'s ``full_stack_client``.

    ``SERVICE_KEY`` is patched on the MODULE GLOBAL because that is what
    ``verify_service_key`` compares against (main.py captures it once at import).
    The sFOX/MT5 go-live gates are set via env, which
    ``sfox_enabled_server()`` / ``mt5_enabled_server()`` read PER CALL.

    The shared slowapi limiter is reset: PYAPI-03 made every router share one
    process-wide ``memory://`` store, so a sibling module's earlier requests can
    push these routes past their ceiling and a slowapi 429 would masquerade as
    the arm under test. The exact-status and exact-key-set assertions are the
    second, independent guard against that false green.
    """
    monkeypatch.setenv("SFOX_ENABLED", "true")
    monkeypatch.setenv("MT5_ENABLED", "true")
    monkeypatch.setenv("MT5_GATEWAY_HOST", "mt5-gw.internal")
    monkeypatch.setenv("MT5_GATEWAY_PORT", "18812")
    # Phase 164.6.6 D-02 — the wizard reads the VALIDATION pair, set BESIDE the
    # job pair (never instead of it) so this keeps reaching the verdict it pins.
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_HOST", "mt5-validate-gw.internal")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_PORT", "18813")

    import main

    # Reset the limiter the APP holds, not whatever `services.rate_limit` resolves
    # to now — same stale-module hazard as `_handler_globals` documents.
    _reset = getattr(getattr(main.app.state, "limiter", None), "reset", None)
    if callable(_reset):
        _reset()

    monkeypatch.setattr(main, "SERVICE_KEY", _SERVICE_KEY)
    return TestClient(main.app, raise_server_exceptions=False)


def _handler_globals(path: str, method: str = "POST") -> dict[str, Any]:
    """The namespace the REGISTERED route handler actually reads at request time.

    ⚠️ Resolving the router by ``from routers import exchange`` is WRONG here and
    silently produces false greens. Several sibling suites call
    ``tests/limiter_stub.evict_module("routers.exchange")``, which pops the module
    from ``sys.modules``; the next import builds a **new module object**, while
    ``main.app``'s routes still hold the function objects from the FIRST import —
    whose ``__globals__`` is the ORIGINAL module dict. Patching the re-imported
    module therefore does not reach the code the wire request executes: run alone
    this file passed, run inside the full suite the venue boundary was UNPATCHED
    and the stubs never applied.

    So the namespace is taken from the registered endpoint itself (unwrapped past
    the slowapi decorator, whose own ``__globals__`` belongs to slowapi). That is
    the one dict the handler is guaranteed to read, whatever import order the rest
    of the suite imposed.
    """
    import inspect

    import main

    # fastapi 0.139.0 (deps bump #592, 0.138.0 -> 0.139.0) made include_router()
    # LAZY: instead of flattening a sub-router's APIRoutes into app.routes it
    # leaves a single `_IncludedRouter` placeholder whose `.original_router`
    # holds the real routes. Routing still works (the TestClient reaches every
    # endpoint), but a FLAT scan of `main.app.routes` no longer sees
    # /api/validate-key (exchange) or /api/verify-strategy (portfolio) — the two
    # MULTI-route routers this file drives — so the pre-0.139 flat loop below
    # was vacuously "route not registered". Descend through the wrapper so the
    # lookup holds on BOTH shapes: pre-0.139 flat (route has no `original_router`
    # -> yielded as-is) and 0.139+ lazy (recurse into `original_router.routes`).
    # Local dev on an older globally-installed fastapi keeps the flat shape,
    # which is exactly why this only ever reddened under CI's pinned 0.139.0.
    def _effective(routes: Any) -> Any:
        for route in routes:
            original = getattr(route, "original_router", None)
            if original is not None:
                yield from _effective(original.routes)
            else:
                yield route

    for route in _effective(main.app.routes):
        if getattr(route, "path", None) != path:
            continue
        if method not in (getattr(route, "methods", None) or set()):
            continue
        return inspect.unwrap(route.endpoint).__globals__
    raise AssertionError(
        f"no {method} {path} route is registered on main.app — the harness is "
        f"pointing at nothing and every assertion below would be vacuous"
    )


def _post_validate_key(client: TestClient, **overrides: Any) -> Any:
    fields: dict[str, Any] = {
        "exchange": "binance",
        "api_key": "synthetic-key",
        "api_secret": "synthetic-secret",
        "passphrase": None,
    }
    fields.update(overrides)
    return client.post(
        "/api/validate-key",
        json=fields,
        headers={"X-Service-Key": _SERVICE_KEY},
    )


def _verdict(error: str, error_code: str) -> dict[str, Any]:
    """A ``validate_key_permissions`` return whose ONLY variable is the verdict.

    The two producers of this shape (the ccxt path at C6 and verify-strategy at
    C7) are stubbed with the SAME helper so a divergence between the two sites
    cannot hide behind two different fakes.
    """
    return {
        "valid": False,
        "read_only": False,
        "error": error,
        "error_code": error_code,
        "markets_loaded": True,
        "markets_error": None,
        "probe_error": False,
    }


def _arrange_ccxt(monkeypatch: pytest.MonkeyPatch, verdict: dict[str, Any]) -> None:
    """Walk POST /api/validate-key's ccxt path down to the C6 collapse."""
    g = _handler_globals("/api/validate-key")

    monkeypatch.setitem(
        g, "create_exchange", MagicMock(return_value=MagicMock(name="ccxt"))
    )
    monkeypatch.setitem(g, "aclose_exchange", AsyncMock(return_value=None))
    monkeypatch.setitem(
        g, "validate_key_permissions", AsyncMock(return_value=verdict)
    )


def _arrange_sfox(monkeypatch: pytest.MonkeyPatch, status: int) -> None:
    """Walk the sFOX branch into ``except SfoxApiError`` with the given status."""
    from services.sfox_client import SfoxApiError

    g = _handler_globals("/api/validate-key")

    client = MagicMock(name="SfoxClient-instance")
    client.get_balances = AsyncMock(side_effect=SfoxApiError(status, "synthetic"))
    client.aclose = AsyncMock(return_value=None)
    monkeypatch.setitem(g, "make_sfox_client", MagicMock(return_value=client))


def _arrange_mt5(
    monkeypatch: pytest.MonkeyPatch,
    *,
    login_raises: BaseException | None = None,
    account: dict[str, Any] | None = None,
    account_info_raises: BaseException | None = None,
) -> None:
    """Walk the MT5 branch to the probe with a stubbed synchronous Mt5Client.

    `account_info_raises` makes the FIRST post-login read raise, i.e. a fault
    that arrives after the sign-in was already accepted."""
    g = _handler_globals("/api/validate-key")

    client = MagicMock(name="Mt5Client-instance")
    if login_raises is not None:
        client.login = MagicMock(side_effect=login_raises)
    else:
        client.login = MagicMock(return_value=None)
    if account_info_raises is not None:
        client.account_info = MagicMock(side_effect=account_info_raises)
    else:
        client.account_info = MagicMock(
            return_value=account if account is not None else {}
        )
    client.order_check = MagicMock(return_value={})
    client.close = MagicMock()
    monkeypatch.setitem(g, "Mt5Client", MagicMock(return_value=client))


_MT5_FIELDS: dict[str, Any] = {
    # Credential-slot reuse: login -> api_key, investor pw -> api_secret,
    # broker server -> passphrase.
    "exchange": "mt5",
    "api_key": "123456",
    "api_secret": "investor-pw",
    "passphrase": "Broker-Demo",
}


# --------------------------------------------------------------------------- #
# THE assertion. Every wire case funnels through here so no site can be pinned
# more weakly than any other — a per-site helper is how a class gets closed at a
# subset without anyone noticing.
# --------------------------------------------------------------------------- #


def _assert_flat_venue_body(
    response: Any,
    *,
    trigger: str,
    detail: str,
    code: str,
    recoverable: bool,
) -> None:
    body = response.json()

    assert response.status_code == EXPECTED_STATUS, (
        f"{trigger}: status must be {EXPECTED_STATUS} — CALLER'S EXCHANGE "
        f"(STATUS_CONTRACT.md §5): the third party THE CALLER NAMED is at "
        f"fault. Every arm in this class is a venue failure, so the 400 this "
        f"site used to answer told the wire the CALLER sent a bad request — a "
        f"false accusation at all seven sites, and the attributability defect "
        f"140.3-06 exists to close. Reverting to 400 re-asserts it. "
        f"The remap is BODY-NEUTRAL: main.py's handler serialises "
        f"{{detail, code, recoverable}} from `verdict.status_code` independent "
        f"of status, and the class guard already admitted any 400 <= s < 500, "
        f"so the body assertions below are unchanged by it — a status "
        f"regression can therefore only be seen HERE. "
        f"424 is also breaker-safe by construction: it is a 4xx, and "
        f"src/lib/seam-discriminator.ts classifies it caller-exchange / "
        f"counts:false / breakerKey:null, so a venue outage cannot open OUR "
        f"breaker. "
        f"got {response.status_code} with {body!r}"
    )
    assert set(body) == EXPECTED_BODY_KEYS, (
        f"{trigger}: the wire body must be EXACTLY {sorted(EXPECTED_BODY_KEYS)} — "
        f"got {sorted(body)}. A missing 'code' means the site still raises a "
        f"plain HTTPException (or the app-global handler never matched); extra "
        f"keys mean the envelope drifted."
    )
    assert type(body["detail"]) is str, (
        f"{trigger}: body.detail MUST be a scalar string. An object here "
        f"stringifies to '[object Object]' through analytics-client.ts's "
        f"`error.detail ?? …`, misses every substring branch, and regresses "
        f"RATE_LIMITED / PROBE_FAILED / DDOS_PROTECTION from correct "
        f"classification to UNKNOWN/500. got {type(body['detail']).__name__}"
    )
    assert body["detail"] == detail, (
        f"{trigger}: the human string IS the classification channel today. This "
        f"literal is typed in the test; a mismatch means the copy was reworded "
        f"and classifyKeyValidationError's behaviour changed with it."
    )
    assert body["code"] == code, (
        f"{trigger}: the machine discriminator must be {code!r} — reused from "
        f"the vocabulary the site already computes, never re-minted at the route."
    )
    assert type(body["recoverable"]) is bool, (
        f"{trigger}: recoverable must be a JSON boolean, not a truthy value."
    )
    assert body["recoverable"] is recoverable, (
        f"{trigger}: expected recoverable={recoverable}. A wrong False is the "
        f"defect this phase exists to kill — a real venue blip rendered with no "
        f"retry affordance. A wrong True on a permanent credential fault invites "
        f"a pointless retry on a key that can never work."
    )

    # Fixture parity — the committed case table is 140.3's TS input, so it must
    # not be allowed to drift away from the pins above.
    spec = _BY_TRIGGER[trigger]
    assert spec["status"] == EXPECTED_STATUS
    assert spec["body"] == {
        "detail": detail,
        "code": code,
        "recoverable": recoverable,
    }, (
        f"{trigger}: the committed fixture disagrees with the literals pinned in "
        f"this test. The fixture is what 140.3's TypeScript parity test reads; a "
        f"drift here hands the other language a contract nobody emits."
    )
    assert spec["body"] == body, (
        f"{trigger}: the committed fixture disagrees with the REAL wire body."
    )


# --------------------------------------------------------------------------- #
# C1 / C2 — the sFOX arms
# --------------------------------------------------------------------------- #


def test_c1_sfox_rate_limited_carries_a_machine_code(app_client, monkeypatch) -> None:
    """C1 — sFOX answered 429.

    A throttle is an UPSTREAM condition, never bad credentials. This verdict
    already classifies correctly today (the copy contains "rate"), so the value
    of this case is the ZERO-REGRESSION half: the string must not move by a
    single byte while the machine code is added beside it.
    """
    _arrange_sfox(monkeypatch, 429)

    r = _post_validate_key(app_client, exchange="sfox", api_key="tok")

    _assert_flat_venue_body(
        r,
        trigger="sfox_http_429",
        detail=EXPECTED_RATE_LIMITED_DETAIL,
        code="RATE_LIMITED",
        recoverable=True,
    )


def test_c2_sfox_transport_failure_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C2 — sFOX answered 5xx (exchange down) or status==0 (transport blip).

    An upstream/transport problem, never the user's key. Today's copy matches no
    cascade branch, so this is one of the two verdicts that renders as the
    UNKNOWN/500 dead end.
    """
    _arrange_sfox(monkeypatch, 503)

    r = _post_validate_key(app_client, exchange="sfox", api_key="tok")

    _assert_flat_venue_body(
        r,
        trigger="sfox_http_503",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        code="NETWORK_UNAVAILABLE",
        recoverable=True,
    )


# --------------------------------------------------------------------------- #
# C3 / C4 / C5 — the three MT5 arms the call-graph enumeration missed
#
# `_validate_mt5_key` never calls `validate_key_permissions`, so an enumeration
# by "consumers of validate_key_permissions" finds none of these three — they
# are found only by the BEHAVIOURAL predicate. They are structurally identical
# to C2 and were outside TS-32's carve-out entirely.
# --------------------------------------------------------------------------- #


def test_c3_mt5_probe_timeout_carries_a_machine_code(app_client, monkeypatch) -> None:
    """C3 — the MT5 RPyC probe timed out: a hung upstream bridge.

    The code is `NETWORK_UNAVAILABLE` because that is what the copy this arm
    already emits SAYS. Vocabulary reused, never re-minted (the ADAPTER_INIT_FAILED
    lesson: a second name for one condition is the defect the contract exists to
    stop).

    ⚠️ 167-CREDTRUST plan 01 — THE SIBLING-ARM-UNCHANGED CONTROL. No login was
    attempted on this arm (the stage deadline fires before one completes), so
    this case is BYTE-UNCHANGED while C5 immediately below narrows: proof the
    167 change is NARROW, not a rename of the shared constant.
    """
    _arrange_mt5(monkeypatch, login_raises=asyncio.TimeoutError())

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_probe_timeout",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        code="NETWORK_UNAVAILABLE",
        recoverable=True,
    )


def test_c4_mt5_account_mismatch_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C4 — a concurrent validate re-logged the shared terminal mid-probe.

    An INFRA/concurrency fault the router's own comment calls "never the user's
    key". Driven through the REAL `_assert_expected_login` bracket (the stubbed
    `account_info` returns a DIFFERENT login than the request's), not by stubbing
    the exception in — so the case proves the production bracket still routes
    here.
    """
    _arrange_mt5(monkeypatch, account={"login": 999999})

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_account_mismatch",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        code="NETWORK_UNAVAILABLE",
        recoverable=True,
    )


@pytest.mark.parametrize(
    "account",
    [
        pytest.param({"login": 123456, "server": "Other-Broker-Live"}, id="another_server"),
        pytest.param({"login": 123456}, id="no_server"),
    ],
)
def test_c4_mt5_server_mismatch_carries_its_own_machine_code(
    app_client, monkeypatch, account
) -> None:
    """C4, the SERVER half of the same `except Mt5AccountMismatchError` arm.

    WHY this exists: the shared arm answered both halves with `NETWORK_UNAVAILABLE`,
    which told a user whose broker named a different server (or none) that a network
    blip had happened and to try again. Founder ruling 2026-12-06 ("New retryable
    message"): its own recoverable code, so the wizard can render copy that is true.
    Recoverable, not the permanent `MT5_WRONG_SERVER`, because the aliasing case (one
    trade server under several access-point names) is unmeasured.

    Driven through the REAL server bracket: the stubbed `account_info` returns the
    REQUESTED login (so the login half does not fire) on another server, and then on
    none; the exception is never stubbed in. The LOGIN half keeps its own case above.
    """
    _arrange_mt5(monkeypatch, account=account)

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_server_mismatch",
        detail=EXPECTED_MT5_SERVER_MISMATCH_DETAIL,
        code="MT5_SERVER_MISMATCH",
        recoverable=True,
    )


def test_c5_mt5_transient_client_error_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C5 — a LOGIN-STAGE refusal classified `transient` by the ONE
    mt5_validation seam.

    ⭐ 167 WR-01 — the trigger is `Mt5LoginRefusedError` (what the real
    `Mt5Client.login` raises when the terminal answers the sign-in falsy) with a
    code-0 text the classifier does not recognise. Until WR-01 this case drove
    code -10004 ("No IPC connection"), and that was the defect: a detached bridge
    was answered SIGN_IN_FAILED. A login-stage -10000…-10004 or 1, or any
    post-login fault, now keeps NETWORK_UNAVAILABLE — see
    `test_c5_mt5_post_login_client_error_keeps_the_network_code` below. A
    login-stage -10005 lands HERE (D-17) — see
    `test_c5_mt5_login_stage_refusal_codes_share_the_sign_in_body`.

    ⚠️ 167-CREDTRUST plan 01 (D-05, D-07, S-27) — THIS IS THE ARM THE PHASE
    NARROWS, and this case's own expectation moved with it: `code` and
    `detail` are no longer the shared `NETWORK_UNAVAILABLE` /
    `EXPECTED_NETWORK_ERROR_DETAIL` — a login was actually ATTEMPTED on this
    arm, which is what `SIGN_IN_FAILED` claims and the shared network detail
    does not. `recoverable` flips to `False`, deliberately diverging from
    every sibling MT5 arm's hardcoded `True` (D-08): a retry re-sends the same
    credential to a terminal that refused it, or that a wrong password put
    behind a modal login dialog (D-17). The eight sibling `NETWORK_UNAVAILABLE`
    sites (C1-C4, C6, C7 and the two others) are BYTE-UNCHANGED — see C3
    immediately below for the sibling-arm-unchanged control that proves the
    narrowing did not widen.

    📜 164.6.5 lineage (kept on merge 2026-09-23). On the 164.6.5 branch this
    case was RE-CUT 2026-09-22 (criterion 5, D-12/D-13) off -10004 for a
    different reason from 167's WR-01: -10004 and -10005 LEAVE the
    venue-transient class for an honest, non-retryable 500
    (`MT5_TERMINAL_UNRESPONSIVE`, see
    `test_c5b_ipc_transport_codes_leave_the_venue_transient_class` below).
    Both phases moved the case off -10004, and 167's trigger (a login-stage
    code-0 refusal) is the one kept. ⚠️ MERGED ROUTING: 167's refusal
    predicate runs FIRST, so a login-stage -10005 stays here (SIGN_IN_FAILED);
    164.6.5's arm then claims every OTHER -10004/-10005 — an `initialize()`
    failure, a login-stage -10004 and a post-login IPC fault — so those no
    longer keep NETWORK_UNAVAILABLE as the 167 text above says.
    """
    from services.mt5_client import Mt5LoginRefusedError

    _arrange_mt5(
        monkeypatch,
        # 167 SFH-LOW-3 — a neutral login answer, not timeout-worded text.
        login_raises=Mt5LoginRefusedError(0, "authorization failed"),
    )

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_client_error_transient",
        detail=EXPECTED_SIGN_IN_FAILED_DETAIL,
        code="SIGN_IN_FAILED",
        recoverable=False,
    )


@pytest.mark.parametrize(
    ("code", "text"),
    [
        pytest.param(-10005, "IPC timeout", id="-10005-modal-login-dialog"),
        pytest.param(0, "authorization failed", id="0-no-answer-code"),
    ],
)
def test_c5_mt5_login_stage_refusal_codes_share_the_sign_in_body(
    app_client, monkeypatch, code, text
) -> None:
    """C5, the D-17 code set on the wire — a login-stage -10005 or 0 answers the
    SAME body as the fixture's `mt5_client_error_transient` case. ⭐ Phase 225: a
    login-stage -6 is NOT in this set any more, it answers `MT5_SIGN_IN_REFUSED`
    (`test_c5_mt5_login_stage_minus_6_answers_sign_in_refused` below), and this
    parametrization is what fails if that branch is widened past exactly -6. -10005 is the
    modal login dialog D-08 measured for a wrong password; before D-17 it was
    answered `NETWORK_UNAVAILABLE` / `recoverable: true`, which is the pre-phase
    Retry D-08 calls the harmful action.

    Reuses the fixture case rather than adding one: the wire answer is the same
    contract, only the code that reaches it differs."""
    from services.mt5_client import Mt5LoginRefusedError

    _arrange_mt5(monkeypatch, login_raises=Mt5LoginRefusedError(code, text))

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_client_error_transient",
        detail=EXPECTED_SIGN_IN_FAILED_DETAIL,
        code="SIGN_IN_FAILED",
        recoverable=False,
    )


def test_c5_mt5_login_stage_minus_6_answers_sign_in_refused(
    app_client, monkeypatch
) -> None:
    """Phase 225 (SIGNINREFUSED) — a login-stage `last_error` of exactly -6
    (`RES_E_AUTH_FAILED`) answers 424 `MT5_SIGN_IN_REFUSED`, `recoverable=False`,
    through the real route and handler stack, as a raise that reaches no persistence.

    MEASURED on PROD 2026-11-25: a wrong broker server with a real investor password
    answered -6 within about 0.5 s. The broker answered and refused, so the answer
    must not be `SIGN_IN_FAILED`, whose detail says the attempt "did not complete".
    `recoverable` stays False for the same reason as C5's other case: a Retry re-sends
    the SAME credential to the one shared terminal.

    The sibling parametrization above (`-10005`, `0`) is the other half of this
    pin: it fails if this branch is widened past exactly -6 or removed."""
    from services.mt5_client import Mt5LoginRefusedError

    _arrange_mt5(
        monkeypatch,
        login_raises=Mt5LoginRefusedError(-6, "Authorization failed"),
    )

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_sign_in_refused",
        detail=EXPECTED_MT5_SIGN_IN_REFUSED_DETAIL,
        code="MT5_SIGN_IN_REFUSED",
        recoverable=False,
    )
    # The old, untrue claim for this code must not ride the body in any field.
    assert "did not complete" not in r.text


def test_c5_mt5_post_login_client_error_keeps_the_network_code(
    app_client, monkeypatch
) -> None:
    """C5, post-login half (167 WR-01) — the SAME `except Mt5ClientError` arm,
    reached AFTER the sign-in was accepted.

    `login()` succeeds and the first post-login `account_info()` read raises an
    IPC timeout. No sign-in failed, so the arm must give the pre-167 answer
    byte-for-byte: `NETWORK_UNAVAILABLE`, the shared network detail and
    `recoverable=True`, so the Retry survives. Before WR-01 this answered
    `SIGN_IN_FAILED` / `recoverable=False` after a sign-in that had succeeded.

    ⚠️ MERGE 2026-09-23 (164.6.5 integrated) — this case drove an IPC timeout
    (-10005) on `account_info()`. An IPC-coded post-login fault now leaves this
    class for 164.6.5's `MT5_TERMINAL_UNRESPONSIVE` (pinned by the post-login
    case of `test_c5b_ipc_transport_codes_leave_the_venue_transient_class`), so
    the case drives a NON-IPC post-login fault: the population that still keeps
    the pre-167 answer. Its claim, "no sign-in failed, so not SIGN_IN_FAILED",
    is unchanged.
    """
    from services.mt5_client import Mt5ClientError

    _arrange_mt5(
        monkeypatch,
        account_info_raises=Mt5ClientError(0, "account_info returned no data"),
    )

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_post_login_client_error",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        code="NETWORK_UNAVAILABLE",
        recoverable=True,
    )


@pytest.mark.parametrize(
    ("stage", "code", "detail"),
    [
        ("login", -10004, "No IPC connection"),
        ("login", -10005, "IPC timeout"),
        # MERGE 2026-09-23 (164.6.5 integrated with 167) — the post-login IPC
        # fault 167's `test_c5_mt5_post_login_client_error_keeps_the_network_code`
        # used to drive: not a sign-in failure (167 WR-01), and an IPC code, so
        # it leaves the class too.
        ("post_login", -10005, "IPC timeout"),
    ],
)
def test_c5b_ipc_transport_codes_leave_the_venue_transient_class(
    app_client, monkeypatch, stage: str, code: int, detail: str
) -> None:
    """164.6.5 / criterion 5 (D-12/D-13) — THE CLASS BOUNDARY, proven at the
    LIVE route. Both IPC transport codes no longer answer this file's flat
    424 venue-transient shape at all: they answer a DIFFERENT, honest,
    non-retryable 500 — the wedged terminal is ours to fix, not a venue
    hiccup a retry can clear. MEASURED 2026-09-21: -10005 stayed wedged
    1h39m across two retries, one with CORRECT credentials — the "try again
    in a moment" copy this class's shape carries was false both times.

    The router-level assertions (machine code, dependency, retryable, outcome
    category, log scrub) live in `test_mt5_validate.py`; this test's job is
    narrower and specific to THIS file: prove the live route no longer routes
    this pair through the flat venue-transient body at all.

    ⚠️ MERGE 2026-09-23 — a PLAIN `Mt5ClientError` only (what `initialize()`
    raises for an already-wedged terminal). A login-stage
    `Mt5LoginRefusedError(-10005)` is 167's refused sign-in and stays in the
    class as SIGN_IN_FAILED (`test_c5_mt5_login_stage_refusal_codes_share_the_sign_in_body`).
    """
    from services.mt5_client import Mt5ClientError

    if stage == "login":
        _arrange_mt5(monkeypatch, login_raises=Mt5ClientError(code, detail))
    else:
        _arrange_mt5(
            monkeypatch, account_info_raises=Mt5ClientError(code, detail)
        )

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    assert r.status_code == 500, (
        f"an IPC transport fault (code={code}) must not answer this class's "
        f"424 shape any more — got {r.status_code} with {r.json()!r}"
    )
    assert r.status_code != EXPECTED_STATUS, (
        f"EXPECTED_STATUS ({EXPECTED_STATUS}) is this file's flat "
        f"venue-transient 424 — an IPC transport fault must have LEFT that "
        f"class, not merely changed its body"
    )
    body = r.json()
    assert body["detail"]["code"] == "MT5_TERMINAL_UNRESPONSIVE"
    assert body["detail"]["retryable"] is False
    assert body["detail"]["dependency"] == "mt5-gateway"
    # Never the class's own flat shape — that shape's `code` lives at the top
    # level of `detail`, not nested one further, and never claims recoverable.
    assert "recoverable" not in body["detail"] or body["detail"].get(
        "recoverable"
    ) is not True


# --------------------------------------------------------------------------- #
# C8 - the known-server pre-check (Phase 164.6.6.3 plan 05, D-09 / D-10)
# --------------------------------------------------------------------------- #


def test_c8_mt5_unlisted_server_is_refused_before_login(
    app_client, monkeypatch
) -> None:
    """C8 - a broker server that is not on the curated list is refused at the router
    BEFORE any client is built or any login is attempted, through the real route and
    the real exception-handler stack.

    It is its own site, not a C5 case: C5 is the login-stage refusal class, and
    nothing here reaches a terminal. `recoverable` is TRUE, the opposite of C5's
    SIGN_IN_FAILED, because a corrected spelling or our adding the server clears it
    and a resubmit harms nothing. The other seven sites are byte-unchanged.

    The client double is armed to FAIL if it is ever built, so a regression that
    moved the check after the connect cannot pass by answering the same body."""
    from unittest.mock import MagicMock

    from services import mt5_probe

    monkeypatch.setenv("MT5_KNOWN_SERVERS", "Some-Other-Live")
    monkeypatch.delenv("MT5_SERVER", raising=False)
    mt5_probe._reset_server_unknown_alerts_for_tests()
    g = _handler_globals("/api/validate-key")
    factory = MagicMock(side_effect=AssertionError("a client was built"))
    monkeypatch.setitem(g, "Mt5Client", factory)

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_server_unknown",
        detail=EXPECTED_MT5_SERVER_UNKNOWN_DETAIL,
        code="MT5_SERVER_UNKNOWN",
        recoverable=True,
    )
    factory.assert_not_called()


def test_c9_mt5_owed_scrub_unhealed_answers_terminal_not_ready(
    app_client, monkeypatch
) -> None:
    """C9 - a terminal that owes a scrub (or a relaunch) whose INLINE scrub does not end
    `scrubbed` refuses the wizard validation BEFORE any connect, login or probe, through
    the real route and the real exception-handler stack, and the code names the cause:
    MT5_TERMINAL_NOT_READY.

    Phase 218: before it, this site answered MT5_TERMINAL_BUSY (Phase 164.6.6.3.2 D-02)
    on EVERY owed terminal. The gate now heals an owed terminal itself and reaches this
    refusal only on a non-`scrubbed` kind (stubbed here as `abandoned`). C10 keeps
    MT5_TERMINAL_BUSY: it is the only remaining emitter of that code.

    Phase 164.6.6.3.2 D-02. This arm used to answer NETWORK_UNAVAILABLE, so a user whose
    check was refused by OUR terminal read "the validation request did not complete in
    time ... a network blip". The mark is the REAL one (`note_mt5_scrub_owed`, not a
    patched predicate), so a regression that stopped reading it cannot pass. The
    scheduler is stubbed: this file asserts the WIRE body, and the
    scrub and its alert have their own tests in test_mt5_validation_park.py.

    The client double is armed to FAIL if it is ever built: nothing may reach the
    terminal on this path."""
    from unittest.mock import MagicMock

    from services import mt5_client
    from services.mt5_terminal_scrub import SCRUB_KIND_ABANDONED

    g = _handler_globals("/api/validate-key")
    factory = MagicMock(side_effect=AssertionError("a client was built"))
    monkeypatch.setitem(g, "Mt5Client", factory)
    schedule =MagicMock(side_effect=AssertionError("the owed gate must not schedule"))
    monkeypatch.setitem(g, "schedule_validation_terminal_scrub", schedule)

    async def _unhealed(*args: Any, **kwargs: Any) -> str:
        return SCRUB_KIND_ABANDONED

    monkeypatch.setitem(g, "pay_owed_validation_scrub_in_lease", _unhealed)
    key = mt5_client.mt5_terminal_key("mt5-validate-gw.internal", 18813)
    mt5_client.note_mt5_scrub_owed(key)
    try:
        r = _post_validate_key(app_client, **_MT5_FIELDS)
    finally:
        mt5_client.clear_mt5_scrub_owed(key)

    _assert_flat_venue_body(
        r,
        trigger="mt5_scrub_owed",
        detail=EXPECTED_MT5_TERMINAL_NOT_READY_DETAIL,
        code="MT5_TERMINAL_NOT_READY",
        recoverable=True,
    )
    factory.assert_not_called()
    schedule.assert_not_called()


def test_c10_mt5_held_lease_answers_terminal_busy(app_client, monkeypatch) -> None:
    """C10 - a terminal still held when the interactive lease bound expires refuses the
    wizard validation, through the real route and the real exception-handler stack,
    with MT5_TERMINAL_BUSY. Phase 164.6.6.3.2 D-02; this arm used to answer
    NETWORK_UNAVAILABLE. (⛔ CORRECTED 2026-11-19, Phase 218: it used to share its code and
    detail with C9, the owed-scrub gate. C9 now answers MT5_TERMINAL_NOT_READY, so this is
    the only emitter of MT5_TERMINAL_BUSY.)

    The lease is replaced by one that raises `Mt5TerminalBusyError` on entry, which is
    exactly what the real lease does at its bound; the real-lock path has its own test
    in test_mt5_validate.py. The client double is armed to FAIL if it is ever built: the
    refusal happens before any client exists."""
    from contextlib import asynccontextmanager
    from unittest.mock import MagicMock

    from services.mt5_concurrency import Mt5TerminalBusyError

    @asynccontextmanager
    async def _held_lease(*args: Any, **kwargs: Any):
        raise Mt5TerminalBusyError("held")
        yield  # pragma: no cover - makes this an async generator

    g = _handler_globals("/api/validate-key")
    factory = MagicMock(side_effect=AssertionError("a client was built"))
    monkeypatch.setitem(g, "Mt5Client", factory)
    monkeypatch.setitem(g, "mt5_terminal_lease", _held_lease)

    r = _post_validate_key(app_client, **_MT5_FIELDS)

    _assert_flat_venue_body(
        r,
        trigger="mt5_lease_busy",
        detail=EXPECTED_MT5_TERMINAL_BUSY_DETAIL,
        code="MT5_TERMINAL_BUSY",
        recoverable=True,
    )
    factory.assert_not_called()


# --------------------------------------------------------------------------- #
# C6 — the ccxt verdict collapse on the live route
# --------------------------------------------------------------------------- #


def test_c6_ccxt_rate_limited_carries_a_machine_code(app_client, monkeypatch) -> None:
    """C6 / RATE_LIMITED — classifies correctly today; must still classify
    correctly after. The whole point of the flat shape is that this stays true."""
    _arrange_ccxt(
        monkeypatch, _verdict(EXPECTED_RATE_LIMITED_DETAIL, "RATE_LIMITED")
    )

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_rate_limited",
        detail=EXPECTED_RATE_LIMITED_DETAIL,
        code="RATE_LIMITED",
        recoverable=True,
    )


def test_c6_ccxt_ddos_protection_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C6 / DDOS_PROTECTION — routes to KEY_IP_ALLOWLIST today (wrong code, right
    flavour). The machine code is what lets 140.3 fix the code without touching
    the copy."""
    _arrange_ccxt(
        monkeypatch, _verdict(EXPECTED_DDOS_PROTECTION_DETAIL, "DDOS_PROTECTION")
    )

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_ddos_protection",
        detail=EXPECTED_DDOS_PROTECTION_DETAIL,
        code="DDOS_PROTECTION",
        recoverable=True,
    )


def test_c6_binance_maintenance_shape_is_machine_classifiable(
    app_client, monkeypatch
) -> None:
    """⭐ C6 / EXCHANGE_UNAVAILABLE — **the phase's headline case**.

    This is the Binance-maintenance-shaped failure during key-connect. Its copy
    matches NO branch of the substring cascade, so today it renders as
    `UNKNOWN`/500 — "something went wrong, our team has been notified", with no
    retry affordance — for a condition that will clear itself in minutes.

    After this plan the wire carries `code=EXCHANGE_UNAVAILABLE` and
    `recoverable=true`: a machine discriminator a wizard can branch on, with the
    human string untouched so nothing that works today stops working. The render
    half (a `WizardErrorCode` branch reading `body.code`) is 140.3's obligation,
    ledger row TS-35 — deliberately NOT attempted here.
    """
    _arrange_ccxt(
        monkeypatch,
        _verdict(EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL, "EXCHANGE_UNAVAILABLE"),
    )

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_exchange_unavailable",
        detail=EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL,
        code="EXCHANGE_UNAVAILABLE",
        recoverable=True,
    )


def test_c6_ccxt_network_unavailable_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C6 / NETWORK_UNAVAILABLE — the second of the two UNKNOWN/500 verdicts.

    The copy contains "Network", but the cascade branch tests "timeout" /
    "etimedout": a two-string near-miss. Rewording the copy to squeak past the
    cascade was considered and rejected as a bandaid (CLAUDE.md Rule 6) — the
    machine code is the root-cause fix.
    """
    _arrange_ccxt(
        monkeypatch, _verdict(EXPECTED_NETWORK_ERROR_DETAIL, "NETWORK_UNAVAILABLE")
    )

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_network_unavailable",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        code="NETWORK_UNAVAILABLE",
        recoverable=True,
    )


def test_c6_ccxt_probe_failed_carries_a_machine_code(app_client, monkeypatch) -> None:
    """C6 / PROBE_FAILED — classifies correctly today ("could not verify"). Pinned
    so the flat shape does not cost us a code that already works."""
    _arrange_ccxt(monkeypatch, _verdict(EXPECTED_PROBE_FAILED_DETAIL, "PROBE_FAILED"))

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_probe_failed",
        detail=EXPECTED_PROBE_FAILED_DETAIL,
        code="PROBE_FAILED",
        recoverable=True,
    )


def test_c6_permanent_auth_failure_is_not_recoverable(app_client, monkeypatch) -> None:
    """C6 / AUTH_FAILED — the PERMANENT control, and half of what gives
    `recoverable` teeth.

    `AUTH_FAILED` is in `PERMANENT_VALIDATION_ERROR_CODES`, so `recoverable` must
    be `False`: no number of retries turns a bad key into a good one, and telling
    the user to try again is the mirror-image of the defect this phase fixes.
    Without this case a hard-coded `recoverable=True` would pass every other
    assertion in this file.

    Note also that the `code` rides for EVERY verdict at this site, permanent ones
    included. That is CLOSING THE SITE — not absorbing the separate,
    still-open gap that the permanent-only arms (C1's siblings at the
    AUTH_FAILED / MT5_WRONG_SERVER raises) carry no machine code either.
    """
    _arrange_ccxt(monkeypatch, _verdict(EXPECTED_AUTH_FAILED_DETAIL, "AUTH_FAILED"))

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="ccxt_auth_failed_permanent_control",
        detail=EXPECTED_AUTH_FAILED_DETAIL,
        code="AUTH_FAILED",
        recoverable=False,
    )


def test_c6_unrecognised_code_still_offers_a_retry_affordance(
    app_client, monkeypatch
) -> None:
    """C6 / unknown code — the FAIL-SAFE control, the other polarity.

    `PERMANENT_VALIDATION_ERROR_CODES` is an ALLOW-LIST OF PERMANENT, not a
    denylist of transient. Non-membership therefore means "not known to be
    permanent", which that constant's own contract defines as retryable — so an
    unrecognised future code MUST yield `recoverable=True`.

    The harm asymmetry is what decides it, and it is decided for THIS route: a
    wrong `True` here costs one pointless user click, because nothing on
    `/api/validate-key` consumes this field in an automated loop (the worker's
    automated-retry decision is a different field on a different path). A wrong
    `False` is the UNKNOWN/500 dead end — an unrecognised venue verdict must
    still offer a retry affordance. ⚠️ If 140.3 ever wires `recoverable` into an
    AUTOMATED retry loop this polarity must be re-derived; recorded in the
    ledger as part of TS-35.
    """
    _arrange_ccxt(monkeypatch, _verdict(UNKNOWN_CODE_DETAIL, UNKNOWN_CODE))

    r = _post_validate_key(app_client)

    _assert_flat_venue_body(
        r,
        trigger="unknown_future_code_control",
        detail=UNKNOWN_CODE_DETAIL,
        code=UNKNOWN_CODE,
        recoverable=True,
    )


# --------------------------------------------------------------------------- #
# Phase 167.1.2 (D-01) — the ccxt SUCCESS path carries the venue account id.
#
# Why: `api_keys_user_exchange_venue_account_uniq` refuses a second live key on
# one exchange account, but only for a row whose `venue_account_id` is written,
# and the connect routes can only write what this response carries. A venue
# whose id never reaches this body is a venue where one account behind two keys
# is summed twice by every consumer that adds keys together.
#
# These drive the REAL `validate_key_permissions` (only `create_exchange` and
# `aclose_exchange` are stubbed), so the oracle is the whole chain: the venue
# response the validator already fetches, the detector or balance read, the
# result dict and the router's return. Each fake answers like the venue does,
# including Deribit's: `id` is present ONLY when `extended` is passed.
# Every id is synthetic. These are NOT `_assert_flat_venue_body` cases and add
# no fixture trigger.
# --------------------------------------------------------------------------- #

_UID = "100000001"


def _fake_ccxt(venue: str, uid: object, *, trade_scope: bool = False) -> MagicMock:
    """A ccxt exchange double answering the calls the validator already makes."""
    ex = MagicMock(name=f"ccxt-{venue}")
    ex.id = venue
    ex.apiKey = "synthetic-key"
    ex.secret = "synthetic-secret"
    ex.load_markets = AsyncMock(return_value={})
    if venue == "okx":
        perm = "read_only,trade" if trade_scope else "read_only"
        ex.private_get_account_config = AsyncMock(
            return_value={"code": "0", "data": [{"perm": perm, "uid": uid, "mainUid": "100000000"}]}
        )
        ex.fetch_balance = AsyncMock(return_value={"info": {"code": "0", "data": []}})
    elif venue == "bybit":
        ex.private_get_v5_user_query_api = AsyncMock(
            return_value={
                "retCode": 0,
                "result": {
                    "readOnly": "0" if trade_scope else "1",
                    "permissions": {"Spot": ["SpotTrade"]} if trade_scope else {},
                    "userID": uid,
                    "parentUid": "100000000",
                    "isMaster": False,
                },
            }
        )
        ex.fetch_balance = AsyncMock(return_value={"info": {"retCode": 0, "result": {}}})
    elif venue == "binance":
        ex.sapi_get_account_apirestrictions = AsyncMock(
            return_value={
                "enableReading": True,
                "enableSpotAndMarginTrading": trade_scope,
                "enableMargin": False,
                "enableFutures": False,
                "enableVanillaOptions": False,
                "enablePortfolioMarginTrading": False,
                "enableFixApiTrade": False,
                "enableWithdrawals": False,
                "enableInternalTransfer": False,
                "permitsUniversalTransfer": False,
            }
        )
        ex.fetch_balance = AsyncMock(
            return_value={"info": {"accountType": "SPOT", "balances": [], "uid": uid}}
        )
    elif venue == "deribit":
        scope = "trade:read_write account:read" if trade_scope else (
            "trade:read account:read wallet:read custody:read block_trade:read"
        )
        ex.public_get_auth = AsyncMock(return_value={"result": {"scope": scope}})

        async def _deribit_balance(params: dict[str, Any] | None = None) -> dict[str, Any]:
            # private/get_account_summaries returns `id` only with extended=true.
            info: dict[str, Any] = {"summaries": []}
            if (params or {}).get("extended") is True:
                info["id"] = uid
            return {"info": info}

        ex.fetch_balance = AsyncMock(side_effect=_deribit_balance)
    else:  # pragma: no cover - guards a typo in the parametrisation
        raise AssertionError(f"no fake for {venue}")
    return ex


def _arrange_real_validator(monkeypatch: pytest.MonkeyPatch, ex: MagicMock) -> None:
    g = _handler_globals("/api/validate-key")
    monkeypatch.setitem(g, "create_exchange", MagicMock(return_value=ex))
    monkeypatch.setitem(g, "aclose_exchange", AsyncMock(return_value=None))


@pytest.mark.parametrize(
    ("venue", "uid"),
    [
        ("okx", _UID),
        ("bybit", int(_UID)),  # Bybit documents userID as an integer
        ("binance", int(_UID)),
        ("deribit", int(_UID)),
    ],
)
def test_ccxt_success_carries_the_venue_account_id(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch, venue: str, uid: object
) -> None:
    ex = _fake_ccxt(venue, uid)
    _arrange_real_validator(monkeypatch, ex)

    r = _post_validate_key(app_client, exchange=venue)

    assert r.status_code == 200, r.text
    assert r.json() == {"valid": True, "read_only": True, "venue_account_id": _UID}


def test_deribit_asks_for_the_extended_account_summary(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One query parameter on the call the validator already makes: no new
    request, no new scope (DRB-03 already requires account:read)."""
    ex = _fake_ccxt("deribit", _UID)
    _arrange_real_validator(monkeypatch, ex)

    r = _post_validate_key(app_client, exchange="deribit")

    assert r.status_code == 200, r.text
    assert ex.fetch_balance.await_count == 1
    assert ex.fetch_balance.await_args.args == ({"extended": True},)


def test_bybit_never_reads_parent_uid_as_the_identity(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A Bybit sub-account has its own userID; parentUid is the master's.
    Reading parentUid would make every sub-account look like its master and
    refuse a genuinely different account."""
    ex = _fake_ccxt("bybit", None)
    _arrange_real_validator(monkeypatch, ex)

    r = _post_validate_key(app_client, exchange="bybit")

    assert r.status_code == 200, r.text
    assert r.json()["venue_account_id"] is None


@pytest.mark.parametrize("venue", ["okx", "bybit", "binance", "deribit"])
@pytest.mark.parametrize("uid", [None, "", "   "])
def test_a_missing_or_blank_id_never_fails_validation(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch, venue: str, uid: object
) -> None:
    """Venue schema drift must not become a connect outage: the key stays
    valid and read-only, and the id is null (never '')."""
    ex = _fake_ccxt(venue, uid)
    _arrange_real_validator(monkeypatch, ex)

    r = _post_validate_key(app_client, exchange=venue)

    assert r.status_code == 200, r.text
    assert r.json() == {"valid": True, "read_only": True, "venue_account_id": None}


@pytest.mark.parametrize("venue", ["okx", "bybit", "binance", "deribit"])
def test_a_failure_path_carries_no_account_id(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch, venue: str
) -> None:
    """A refused key (write scope) answers the flat venue body: no
    `venue_account_id` key, and the uid appears nowhere in it."""
    ex = _fake_ccxt(venue, _UID, trade_scope=True)
    _arrange_real_validator(monkeypatch, ex)

    r = _post_validate_key(app_client, exchange=venue)

    assert r.status_code == EXPECTED_STATUS, r.text
    body = r.json()
    assert set(body) == EXPECTED_BODY_KEYS
    assert _UID not in r.text


# --------------------------------------------------------------------------- #
# C7 — the verify-strategy collapse (DEAD ROUTE, closed for CLASS INTEGRITY)
# --------------------------------------------------------------------------- #


def _post_verify_strategy(client: TestClient, email: str) -> Any:
    return client.post(
        "/api/verify-strategy",
        json={
            "email": email,
            "exchange": "binance",
            "api_key": "synthetic-key",
            "api_secret": "synthetic-secret",
            "passphrase": None,
        },
        headers={"X-Service-Key": _SERVICE_KEY},
    )


def _arrange_verify_strategy(
    monkeypatch: pytest.MonkeyPatch, verdict: dict[str, Any]
) -> None:
    g = _handler_globals("/api/verify-strategy")

    monkeypatch.setitem(
        g, "create_exchange", MagicMock(return_value=MagicMock(name="ccxt"))
    )
    monkeypatch.setitem(g, "aclose_exchange", AsyncMock(return_value=None))
    monkeypatch.setitem(
        g, "validate_key_permissions", AsyncMock(return_value=verdict)
    )


def test_c7_dead_route_collapse_carries_a_machine_code(
    app_client, monkeypatch
) -> None:
    """C7 — the structurally identical collapse in `verify_strategy`.

    ⚠️ **This route is DEAD.** `/api/verify-strategy` appears among none of the
    nine seam paths in `src/lib/analytics-client.ts`; the Next.js route of the
    same name calls `/process-key`, not this handler. The rationale for closing
    it is therefore **CLASS INTEGRITY, not user impact** — a class closed at six
    of its seven structurally identical sites re-opens the moment the seventh is
    revived, and "we fixed the ones with traffic" is exactly how the
    instance-not-class defect gets re-introduced.

    Same producer (`validate_key_permissions`), same verdict shape, so it must
    answer with the same envelope and the same `recoverable` rule.
    """
    _arrange_verify_strategy(
        monkeypatch,
        _verdict(EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL, "EXCHANGE_UNAVAILABLE"),
    )

    r = _post_verify_strategy(app_client, "c7-transient@example.test")

    _assert_flat_venue_body(
        r,
        trigger="verify_strategy_exchange_unavailable",
        detail=EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL,
        code="EXCHANGE_UNAVAILABLE",
        recoverable=True,
    )


def test_c7_permanent_auth_failure_is_not_recoverable(app_client, monkeypatch) -> None:
    """C7 / AUTH_FAILED — the permanent control at the SECOND collapse site.

    Duplicated deliberately. The `recoverable` derivation has to be the same rule
    at both sites, not a rule that happens to hold at the one with traffic; a
    site-local re-derivation is how two sites drift apart.
    """
    _arrange_verify_strategy(
        monkeypatch, _verdict(EXPECTED_AUTH_FAILED_DETAIL, "AUTH_FAILED")
    )

    r = _post_verify_strategy(app_client, "c7-permanent@example.test")

    _assert_flat_venue_body(
        r,
        trigger="verify_strategy_auth_failed_permanent_control",
        detail=EXPECTED_AUTH_FAILED_DETAIL,
        code="AUTH_FAILED",
        recoverable=False,
    )


# --------------------------------------------------------------------------- #
# The exception class's own guard
# --------------------------------------------------------------------------- #


def test_venue_transient_exception_refuses_a_non_scalar_detail() -> None:
    """The second layer of the 3-code regression fence, at CONSTRUCTION time.

    `service_error(...)` nests an object at `body["detail"]`. If someone later
    "unifies" these seven sites onto it — a natural-looking cleanup — the wire
    body becomes `{"detail": {...}}`, `error.detail ?? …` yields an object,
    `AnalyticsUpstreamError.message` becomes "[object Object]", and three codes
    that classify correctly today collapse to UNKNOWN/500.

    The class refuses to be constructed with a non-scalar detail, so the mistake
    cannot even reach the wire. A `ValueError` escaping a raise site becomes a
    bodyless 500, which contract rule R-1 makes safe — and loud.
    """
    from services.error_contract import VenueTransientHTTPException

    # The exact shape `service_error(...)` would nest here, typed as Any so the
    # test states the runtime contract without a `# type: ignore`.
    nested_envelope: Any = {
        "code": "EXCHANGE_UNAVAILABLE",
        "dependency": None,
        "retryable": True,
        "detail": EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL,
    }

    with pytest.raises(ValueError) as ei:
        VenueTransientHTTPException(
            status_code=400,
            code="EXCHANGE_UNAVAILABLE",
            detail=nested_envelope,
            recoverable=True,
        )

    assert "scalar" in str(ei.value).lower()


def test_venue_transient_exception_refuses_an_empty_code() -> None:
    """Fail LOUD, never default (CLAUDE.md Rule 12).

    C6/C7 carry `result["error_code"]` VERBATIM — there is no route-minted
    fallback, because a route-minted code default is the refuted shape this phase
    fences out. The invariant that makes that safe (`error` set ⇒ `error_code`
    set) lives in `services/exchange.py` and was verified branch-by-branch. This
    guard is what happens if that invariant is ever broken there: a loud
    `ValueError` naming the contract, never a plausible-looking fabricated code
    handed to the wizard on the live key-connect route.
    """
    from services.error_contract import VenueTransientHTTPException

    bad_codes: list[Any] = ["", None]
    for bad in bad_codes:
        with pytest.raises(ValueError):
            VenueTransientHTTPException(
                status_code=400,
                code=bad,
                detail="anything",
                recoverable=True,
            )


def test_venue_transient_exception_refuses_a_non_4xx_status() -> None:
    """The class is a CALLER-class 4xx shape, and that is now enforced.

    The flat body carries no `dependency`, no `Retry-After` and no
    `correlation_id`. A future site copying one of the C3-C5 blocks and writing
    `status_code=503` would therefore emit a flat 5xx naming no dependency — a
    direct R-2 violation, refused by `service_error`'s own `_validate`, and one
    that 140.2's per-dependency breaker would mis-key onto the global bucket.
    The wire tests pin 424 at the seven sites; nothing pinned the class's
    ADMISSIBLE RANGE until this guard existed.

    The whole 4xx band is admitted, not just the status the sites currently
    emit. 400 stays admissible ON PURPOSE, and the validate-key permanent arms use
    it since Phase 240: this guard pins the class's RANGE, and narrowing it to the
    one value in use would turn a range guard into a duplicate of the wire pins
    above — and would have fenced out the 140.3-06 remap itself while it was still
    scheduled.
    """
    from services.error_contract import VenueTransientHTTPException

    for refused in (500, 502, 503, 504, 200, 302, 399, 600):
        with pytest.raises(ValueError) as ei:
            VenueTransientHTTPException(
                status_code=refused,
                code="NETWORK_UNAVAILABLE",
                detail=EXPECTED_NETWORK_ERROR_DETAIL,
                recoverable=True,
            )
        assert "4xx" in str(ei.value), (
            f"status {refused} was refused, but not for the documented reason — "
            f"the message must name the class rule: {ei.value}"
        )

    # …and the band the class OWNS still constructs, including the scheduled 424.
    for admitted in (400, 424, 429, 499):
        allowed = VenueTransientHTTPException(
            status_code=admitted,
            code="NETWORK_UNAVAILABLE",
            detail=EXPECTED_NETWORK_ERROR_DETAIL,
            recoverable=True,
        )
        assert allowed.status_code == admitted


# --------------------------------------------------------------------------- #
# The HANDLER's parity with the handler it SHADOWS
# --------------------------------------------------------------------------- #


def test_venue_transient_handler_forwards_exception_headers() -> None:
    """A shadowing handler must not be lossy.

    `VenueTransientHTTPException` is an `HTTPException` SUBCLASS, so Starlette's
    `type(exc).__mro__` walk routes it to `main.venue_transient_exception_handler`
    INSTEAD of FastAPI's default `HTTPException` handler — which forwards
    `exc.headers` onto the response. Dropping them here would make the shadowing
    silently lossy for any future site, and the sibling handler two blocks above
    in `main.py` exists PRECISELY to emit a `Retry-After`, so "a venue-transient
    site that wants a header" is a plausible next step rather than a hypothetical.

    Asserted at the handler rather than over the wire because no raise site sets a
    header today (the subclass `__init__` forwards none) — there is no request
    that could exercise it end to end, and a test that waits for one is a test
    that never runs.
    """
    import main
    from services.error_contract import VenueTransientHTTPException

    verdict = VenueTransientHTTPException(
        status_code=EXPECTED_STATUS,
        code="NETWORK_UNAVAILABLE",
        detail=EXPECTED_NETWORK_ERROR_DETAIL,
        recoverable=True,
    )
    verdict.headers = {"Retry-After": "37", "X-Venue-Probe": "synthetic"}

    response = asyncio.run(
        main.venue_transient_exception_handler(cast(Any, None), verdict)
    )

    assert response.headers["Retry-After"] == "37", (
        "the handler dropped exc.headers. FastAPI's default HTTPException "
        "handler — the one this subclass handler shadows — forwards them, so "
        "dropping them makes the shadowing lossy with no trace."
    )
    assert response.headers["X-Venue-Probe"] == "synthetic"

    # …and forwarding headers must not have disturbed the body contract.
    assert json.loads(bytes(response.body)) == {
        "detail": EXPECTED_NETWORK_ERROR_DETAIL,
        "code": "NETWORK_UNAVAILABLE",
        "recoverable": True,
    }


def test_venue_transient_handler_handles_the_no_header_case() -> None:
    """`exc.headers` is `None` at all seven current sites — the forwarding must
    be a no-op there, not a crash. This is the case every wire test above
    actually exercises; it is pinned directly so the two cannot drift apart.
    """
    import main
    from services.error_contract import VenueTransientHTTPException

    verdict = VenueTransientHTTPException(
        status_code=EXPECTED_STATUS,
        code="RATE_LIMITED",
        detail=EXPECTED_RATE_LIMITED_DETAIL,
        recoverable=True,
    )
    assert verdict.headers is None

    response = asyncio.run(
        main.venue_transient_exception_handler(cast(Any, None), verdict)
    )

    assert response.status_code == EXPECTED_STATUS
    assert "retry-after" not in {k.lower() for k in response.headers}
    assert json.loads(bytes(response.body)) == {
        "detail": EXPECTED_RATE_LIMITED_DETAIL,
        "code": "RATE_LIMITED",
        "recoverable": True,
    }


# --------------------------------------------------------------------------- #
# The fixture's OTHER direction — no case may exist that no test drives
# --------------------------------------------------------------------------- #


def test_every_fixture_case_is_named_and_driven_here() -> None:
    """One-to-one, both ways, between the committed fixture and this suite.

    Two independent oracles, because either alone leaves a hole:

    1. **Named.** `EXPECTED_FIXTURE_TRIGGERS` is retyped at the top of this file
       from the fixture at HEAD. A case added to the JSON and not to that set
       reddens. This is the assertion the phase's own verification asked for
       (W-03) and it is what stops a fabricated case reaching 140.3's TS parity
       test with no Python counterpart.
    2. **Driven.** The literal set could itself be padded in the same edit, so
       the second oracle reads the CALL SITES: every wire case in this file
       funnels through `_assert_flat_venue_body(..., trigger="…")`, and those
       trigger literals are extracted from this module's own AST. A fixture case
       with no call site therefore reddens even if someone remembered to widen
       the literal set.

    Neither side is self-referential: the fixture is JSON, the literal set is
    typed prose, the driven set is this file's syntax tree. All three must agree.
    """
    import ast

    source = Path(__file__).read_text(encoding="utf-8")
    driven: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.Call):
            continue
        if getattr(node.func, "id", None) != "_assert_flat_venue_body":
            continue
        for kw in node.keywords:
            if kw.arg == "trigger" and isinstance(kw.value, ast.Constant):
                driven.add(kw.value.value)

    assert set(_BY_TRIGGER) == EXPECTED_FIXTURE_TRIGGERS, (
        "the committed fixture's case set drifted from the census typed in this "
        f"file. only in fixture: {sorted(set(_BY_TRIGGER) - EXPECTED_FIXTURE_TRIGGERS)}; "
        f"only in census: {sorted(EXPECTED_FIXTURE_TRIGGERS - set(_BY_TRIGGER))}. "
        "The fixture is 140.3's TypeScript parity input — an unpinned case there "
        "is a contract the other language will test and this service never emits."
    )
    assert driven == EXPECTED_FIXTURE_TRIGGERS, (
        "the fixture cases actually exercised by a wire test in this file do not "
        f"match the census. named but not driven: {sorted(EXPECTED_FIXTURE_TRIGGERS - driven)}; "
        f"driven but not named: {sorted(driven - EXPECTED_FIXTURE_TRIGGERS)}. "
        "A case nobody drives is a claim nobody checked."
    )
    assert len(_CASES) == len(_BY_TRIGGER), (
        "two fixture cases share a `trigger`, so one of them is silently "
        "shadowed in _BY_TRIGGER and is never asserted against the wire."
    )


# --------------------------------------------------------------------------- #
# W-3 — the CROSS-ARTIFACT copy pins.
#
# THE ONE permitted production import in this file, and it is REQUIRED. The wire
# cases at C6/C7 stub `result["error"]`, so on their own they prove PASS-THROUGH,
# not byte-identity with the REAL production copy: a reword in
# services/exchange.py would break `classifyKeyValidationError` at the two
# highest-traffic sites with every wire case still green.
#
# The imports live INSIDE these functions and appear in no wire case. Compared
# against the SAME module-level EXPECTED_* literals the wire cases use, this
# makes the oracle cross-artifact (test literal vs production constant) rather
# than self-referential — the justification `tests/test_sfox_validate.py:470`
# already carries.
# --------------------------------------------------------------------------- #


def test_hoisted_copy_constants_match_the_literals_pinned_here() -> None:
    """The three HOISTED constants C1-C5 and two C6 verdicts emit."""
    from services.exchange import (
        AUTH_FAILED_DETAIL,
        NETWORK_ERROR_DETAIL,
        RATE_LIMITED_DETAIL,
        SIGN_IN_FAILED_DETAIL,
    )

    assert RATE_LIMITED_DETAIL == EXPECTED_RATE_LIMITED_DETAIL
    assert NETWORK_ERROR_DETAIL == EXPECTED_NETWORK_ERROR_DETAIL
    assert AUTH_FAILED_DETAIL == EXPECTED_AUTH_FAILED_DETAIL
    # 167-CREDTRUST plan 01 — the C5 arm's own hoisted constant, byte-identical
    # to the wire case's expectation above.
    assert SIGN_IN_FAILED_DETAIL == EXPECTED_SIGN_IN_FAILED_DETAIL
    # Phase 164.6.6.3 plan 05 - C8's detail, hoisted in `services/closed_sets.py`
    # and byte-identical to the literal typed above.
    from services.closed_sets import MT5_SERVER_UNKNOWN_DETAIL

    assert MT5_SERVER_UNKNOWN_DETAIL == EXPECTED_MT5_SERVER_UNKNOWN_DETAIL
    # Phase 164.6.6.3.2 D-02 - C9/C10's shared detail, hoisted in the same module.
    from services.closed_sets import MT5_TERMINAL_BUSY_DETAIL

    assert MT5_TERMINAL_BUSY_DETAIL == EXPECTED_MT5_TERMINAL_BUSY_DETAIL
    # Phase 225 - the C5 `mt5_sign_in_refused` detail, hoisted in the same module.
    from services.closed_sets import MT5_SIGN_IN_REFUSED_DETAIL

    assert MT5_SIGN_IN_REFUSED_DETAIL == EXPECTED_MT5_SIGN_IN_REFUSED_DETAIL
    # Phase 265 - the server half of C4, hoisted in the same module.
    from services.closed_sets import MT5_SERVER_MISMATCH_DETAIL

    assert MT5_SERVER_MISMATCH_DETAIL == EXPECTED_MT5_SERVER_MISMATCH_DETAIL
    # Phase 218 - C9's detail, hoisted in the same module.
    from services.closed_sets import MT5_TERMINAL_NOT_READY_DETAIL

    assert MT5_TERMINAL_NOT_READY_DETAIL == EXPECTED_MT5_TERMINAL_NOT_READY_DETAIL

    # The substring the cascade actually keys on, asserted separately: equality
    # to a literal proves the string did not move, this proves WHY it matters.
    assert "rate" in RATE_LIMITED_DETAIL.lower()
    assert "authentication failed" in AUTH_FAILED_DETAIL.lower()


def test_terminal_busy_detail_claims_nothing_false_at_scrub_owed() -> None:
    """W1 (plan-check round 1). The busy detail is shared by C9 and C10. At C9 the
    terminal owes a scrub from an EARLIER check and nothing else is running, so any
    sentence saying another check, or another user, is using the connection is false
    there. Every sentence must be true at both sites: "was busy and could not take this
    check yet" is true of an owed scrub and of a held lease alike.

    ⛔ CORRECTED 2026-11-19 (Phase 218): since Phase 218 the BUSY detail is emitted ONLY at
    the held lease (C10); the owed-scrub gate (C9) answers MT5_TERMINAL_NOT_READY_DETAIL.
    The assertion is kept, since the copy is unchanged and still must claim nothing false
    wherever it is ever shown."""
    from services.closed_sets import MT5_TERMINAL_BUSY_DETAIL

    lowered = MT5_TERMINAL_BUSY_DETAIL.lower()
    for false_at_scrub_owed in ("another", "in use", "someone", "other user", "other check"):
        assert false_at_scrub_owed not in lowered, (
            f"the busy detail says {false_at_scrub_owed!r}, which is false at the "
            "scrub_owed site where nothing else is running"
        )
    # It keeps the retry promise D-02 makes, and says nothing the user cannot act on.
    assert "try again in a minute" in lowered


def test_inline_verdict_copy_matches_the_literals_pinned_here() -> None:
    """The three verdict strings that are NOT hoisted constants.

    `EXCHANGE_UNAVAILABLE`, `DDOS_PROTECTION` and `PROBE_FAILED` are written
    inline inside `validate_key_permissions`' except/if arms, so there is no
    constant to import. They are extracted from the SOURCE by AST — the literal
    assigned to `result["error"]` in the same branch that assigns the matching
    `result["error_code"]` — and compared to the literals typed at the top of
    this file. A reword of any of them changes what
    `classifyKeyValidationError` sees, and for `DDOS_PROTECTION` it would
    actively break a code that classifies correctly today (via "ip" + "allow").
    """
    import ast
    import inspect

    import services.exchange as exchange_service

    source = inspect.getsource(exchange_service)
    tree = ast.parse(source)

    by_code: dict[str, str] = {}
    for node in ast.walk(tree):
        if not (
            isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            and node.name == "validate_key_permissions"
        ):
            continue
        # Walk the branch bodies so an `error` literal is paired with the
        # `error_code` assigned in the SAME branch, never with a neighbour's.
        for block in ast.walk(node):
            body = getattr(block, "body", None)
            if not isinstance(body, list):
                continue
            pending: str | None = None
            for stmt in body:
                if not (isinstance(stmt, ast.Assign) and len(stmt.targets) == 1):
                    continue
                target = ast.unparse(stmt.targets[0])
                if target == "result['error']" and isinstance(stmt.value, ast.Constant):
                    pending = stmt.value.value
                elif target == "result['error_code']" and isinstance(
                    stmt.value, ast.Constant
                ):
                    if pending is not None:
                        by_code[stmt.value.value] = pending
                    pending = None

    assert by_code.get("EXCHANGE_UNAVAILABLE") == EXPECTED_EXCHANGE_UNAVAILABLE_DETAIL
    assert by_code.get("DDOS_PROTECTION") == EXPECTED_DDOS_PROTECTION_DETAIL
    assert by_code.get("PROBE_FAILED") == EXPECTED_PROBE_FAILED_DETAIL

    # The substrings the cascade keys on for the one of the three that works.
    ddos = by_code["DDOS_PROTECTION"].lower()
    assert "ip" in ddos and "allow" in ddos
    assert "could not verify" in by_code["PROBE_FAILED"].lower()


def test_error_implies_error_code_at_every_producer_branch() -> None:
    """The invariant that makes "carry the code VERBATIM, no fallback" safe.

    C6 and C7 read `result["error_code"]` with NO default, because a
    route-minted code default is the refuted shape this phase fences out and
    would mask a real service-layer bug behind a plausible envelope. That is only
    correct while EVERY branch which sets `error` also sets `error_code`. This
    test is that invariant, mechanised: if someone adds a branch in
    `validate_key_permissions` that sets `error` alone, it reddens HERE — at the
    producer — instead of surfacing as a `ValueError` on the live key-connect
    route.

    ⚠️ Two failure modes of the walk itself are fenced, because a mechanised
    invariant that stops matching its own subject passes vacuously:

    * **Order.** The obligation is "the SAME branch also sets `error_code`", not
      "sets it AFTERWARDS". A branch writing the code first is correct and must
      not be reported as unpaired, so the two assignment sets are collected over
      the whole statement list and compared, never walked as a pending pair.
    * **Vacuity.** If a refactor moves the producer off bare
      `result["error"] = …` (e.g. onto `result.update({...})`, an `ast.Call`
      this walk cannot see), the walk finds NOTHING and every branch trivially
      satisfies the invariant. `found` is therefore asserted non-empty against a
      literal floor, so that refactor reddens HERE and forces the walk to be
      re-pointed rather than silently going blind.
    """
    import ast
    import inspect

    import services.exchange as exchange_service

    tree = ast.parse(inspect.getsource(exchange_service))

    # The number of `result["error"] = …` sites the walk must keep seeing. A
    # literal FLOOR, not `==`: 12 were counted at HEAD, and the slack is
    # deliberate so that adding or retiring a correctly-paired branch is not a
    # test edit, while the walk going blind (12 -> ~0) still reddens.
    MIN_ERROR_ASSIGNMENTS = 9

    # `body` alone is not the whole tree: an `else:` / `finally:` suite is a
    # separate statement list, so a branch that set `error` there would be an
    # invisible false green. None exist at HEAD; scanning them keeps it that way.
    _STMT_LISTS = ("body", "orelse", "finalbody")

    unpaired: list[int] = []
    found: list[int] = []
    for node in ast.walk(tree):
        if not (
            isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            and node.name == "validate_key_permissions"
        ):
            continue
        for block in ast.walk(node):
            for attr in _STMT_LISTS:
                suite = getattr(block, attr, None)
                if not isinstance(suite, list):
                    continue
                error_lines: list[int] = []
                code_assigned = False
                for stmt in suite:
                    if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1:
                        target = ast.unparse(stmt.targets[0])
                        if target == "result['error']":
                            error_lines.append(stmt.lineno)
                            continue
                        if target == "result['error_code']":
                            code_assigned = True
                            continue
                found.extend(error_lines)
                if error_lines and not code_assigned:
                    unpaired.extend(error_lines)

    assert unpaired == [], (
        "validate_key_permissions sets result['error'] with no result['error_code'] "
        f"anywhere in the same branch at line(s) {unpaired}. The routers carry the "
        "code VERBATIM with no fallback (a route-minted default is forbidden), so "
        "this branch would raise on the LIVE key-connect route. Set the code in the "
        "same branch in services/exchange.py."
    )
    assert len(found) >= MIN_ERROR_ASSIGNMENTS, (
        f"this walk found only {len(found)} `result['error'] = …` assignment(s) in "
        f"validate_key_permissions, below the floor of {MIN_ERROR_ASSIGNMENTS} read "
        "at HEAD. The producer invariant is unchecked, not satisfied: the sites "
        "probably moved to a form this AST walk cannot see (result.update({...}), "
        "a helper, a comprehension). Re-point the walk — do not lower the floor to "
        "make this pass."
    )
