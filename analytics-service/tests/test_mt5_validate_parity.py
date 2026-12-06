"""Phase 135 / WR-01 regression — the MT5 pre-probe credential validation must
classify EVERY missing/blank credential combination IDENTICALLY on both call
sites (the FastAPI ``_validate_mt5_key`` router branch and the
``Mt5Adapter.validate`` worker branch).

Before the fix the two paths hand-implemented the guard set independently and
DIVERGED: the adapter lacked the router's blank-password guard, and the two used
different check ordering (router: server -> login -> password; adapter: login ->
server). A doubly-blank login+server request therefore classified as
``MT5_WRONG_SERVER`` through the router but ``AUTH_FAILED`` through the adapter —
the exact drift the single ``mt5_validation`` seam exists to prevent. Both now
call ``parse_mt5_credentials``, so the classification cannot drift.

These tests FAIL against the pre-fix divergent code (the doubly-blank case
returns two different details; the blank-password case burns a live client build
on the adapter path) and PASS once both sides defer to the one seam.

Phase 153.6 / PARITY-01 — THE SECOND DIVERGENCE, same shape, same file. The
OFFLINE seam above held, and the ONLINE probe drifted instead: each path carried
its own hand-written ``_read_terminal`` / ``_probe`` closure, and all THREE fixes
153.3 landed on the router's copy were missing from the adapter's —

  * **A1** the terminal short-circuit. Without it ``order_check`` still ran on an
    already-``"undetermined"`` verdict, and the refusal that the *"Disable
    automatic trading through the external Python API"* option produces was read
    through the wrong-server table — which then carried the bare word
    "terminal" — as *the user's broker server is wrong*, an accusation against
    the user for a checkbox in OUR gateway. ⚠️ 164.5.4 replaced those bare tokens
    with anchored phrases (``_WRONG_SERVER_PHRASES``) and added the refusal rule,
    so an unrecognised refusal degrades to ``"transient"`` instead of being
    guessed at. The short-circuit is still the fix this file is about: not running
    a probe that cannot improve the verdict is correct whatever the classifier
    would have made of its refusal.
  * **A2** the broad arm around netref materialization. Without it a raw
    transport raise escaped the refusal entirely, and with it the exception TEXT
    would have been logged — ``mt5linux`` f-string-interpolates the password into
    remotely-eval'd source, so only the CLASS is safe (T-134-01 / T-153.3-23).
  * **A3** the operator-fault refusal. On the adapter it was a bare
    ``RuntimeError``, which fell through ``job_worker.classify_exception`` to
    ``("unknown", str(exc))`` — so the worker RETRIED a fault no retry can clear,
    re-running the whole serialized probe against the ONE shared terminal each
    time, and rendered internal copy naming investor/master passwords.

Both paths now call ``services/mt5_probe.py``, so the three cannot drift. ⭐ The
cases below compare the two paths' DISPOSITIONS, never their implementations —
an assertion that both call the same function proves only that today's code was
written today. Each drives a fake client through BOTH the router (via the
``exchange_module`` fixture) and the adapter (via ``_adapter_req``).

⭐ **TWO GUARDS, TWO QUESTIONS. Do not ask either to do the other's job.**

| Guard | Question it answers | Can it catch a second COPY? |
|---|---|---|
| this file (behavioural) | *"do the two paths DISPOSE of the same input identically?"* | ❌ never — two copies that agree today pass every case here, and that is precisely the state 153.3 shipped |
| ``tests/test_mt5_probe_parity_roster.py`` (structural, 153.6-05) | *"does a hand-written second copy of the probe body EXIST at all?"* | ✅ that is its only job |

The roster cross-references this file the same way. Neither is redundant: a
single shared body that somebody BREAKS is invisible to the roster (one wrong
copy is still one copy) and is caught here.
"""
from __future__ import annotations

import asyncio
import sys

import pytest
from fastapi import HTTPException
from unittest.mock import MagicMock

from services import mt5_concurrency, mt5_terminal_scrub
from services.closed_sets import MT5_SERVER_MISMATCH_DETAIL, MT5_WRONG_SERVER_DETAIL
from services.exchange import AUTH_FAILED_DETAIL
from services.ingestion.adapter import KeySubmissionRequest
from services.ingestion.mt5 import Mt5Adapter

# 161-02 / WIZERR-01 — imported at MODULE level (the rest of this file imports
# mt5_probe inside test bodies) for one reason: `@pytest.mark.parametrize`
# evaluates at COLLECTION time, and parametrizing the fence over the whole
# emittable family is what makes a newly-added cause arm fence-checked
# automatically instead of only when somebody remembers to add a case.
from services.mt5_probe import MT5_GATEWAY_MISCONFIGURED_DETAILS
from tests.limiter_stub import build_shared_limiter_from_real_slowapi, evicted, patch_shared_limiter


@pytest.fixture(autouse=True)
def _reset_mt5_terminal_locks():
    """MT5CONC-02: clear the ONE process-wide per-terminal ``asyncio.Lock`` +
    epoch registry around every test here, exactly as ``tests/test_ingestion_mt5.py``
    and ``tests/test_mt5_concurrency.py`` do.

    Load-bearing for the two-path cases below: each runs its own ``asyncio.run``
    loop through BOTH callers, and a Lock left in the registry by the router half
    would be re-entered from a DIFFERENT loop by the adapter half."""
    mt5_concurrency.reset_terminal_state_for_tests()
    yield
    mt5_concurrency.reset_terminal_state_for_tests()


@pytest.fixture()
def exchange_module(monkeypatch):
    """Import ``routers.exchange`` with slowapi stubbed (no-op Limiter). The
    pre-probe guards under test run BEFORE the MT5_ENABLED gate / any client
    construction, so no gateway env or live transport is needed here."""

    class _NoopLimiter:
        def __init__(self, *args, **kwargs):
            pass

        def limit(self, *args, **kwargs):
            def decorator(fn):
                return fn

            return decorator

    slowapi_stub = MagicMock()
    slowapi_stub.Limiter = _NoopLimiter
    slowapi_util_stub = MagicMock()
    slowapi_util_stub.get_remote_address = lambda *a, **k: "1.2.3.4"
    # Build the shared limiter from the REAL slowapi before it is stubbed.
    build_shared_limiter_from_real_slowapi()
    monkeypatch.setitem(sys.modules, "slowapi", slowapi_stub)
    monkeypatch.setitem(sys.modules, "slowapi.util", slowapi_util_stub)

    # PYAPI-03: the routers no longer CONSTRUCT a Limiter, they import the
    # singleton from services.rate_limit — so rebinding `slowapi.Limiter` above
    # no longer reaches them and the REAL slowapi wrapper would reject the
    # MagicMock request this suite passes. Stub the INSTANCE too; must run
    # before the router is re-imported below. See tests/limiter_stub.py.
    patch_shared_limiter(monkeypatch)

    with evicted("routers.exchange"):
        from routers import exchange

        yield exchange


def _adapter_req(*, api_key, api_secret, passphrase):
    return KeySubmissionRequest(
        flow_type="onboard",
        source="mt5",
        context={
            "api_key": api_key,
            "api_secret": api_secret,
            "passphrase": passphrase,
        },
    )


def _router_detail(exchange_module, *, api_key, api_secret, passphrase):
    with pytest.raises(HTTPException) as ei:
        asyncio.run(
            exchange_module._validate_mt5_key(api_key, api_secret, passphrase)
        )
    assert ei.value.status_code == 400
    return ei.value.detail


def test_doubly_blank_login_and_server_classifies_identically(exchange_module):
    """A request blank in BOTH login and server must classify the SAME through
    the router and the adapter. (Pre-fix: router -> wrong_server, adapter ->
    auth_failed — divergent.)"""
    router_detail = _router_detail(
        exchange_module, api_key="", api_secret="some-pw", passphrase=""
    )

    result = asyncio.run(
        Mt5Adapter().validate(
            _adapter_req(api_key="", api_secret="some-pw", passphrase="")
        )
    )

    # The seam's canonical (router) ordering checks server first -> wrong_server.
    assert result.human_message == router_detail
    assert result.human_message == MT5_WRONG_SERVER_DETAIL
    assert result.error_code == "MT5_WRONG_SERVER"
    assert result.valid is False


def test_blank_password_rejected_offline_on_both_paths(
    exchange_module, monkeypatch
):
    """A blank investor password must fail CLOSED (AUTH_FAILED) offline on BOTH
    paths, WITHOUT constructing a client / burning a live probe. (Pre-fix: the
    adapter had no blank-password guard and reached the client build.)"""
    # Router: any Mt5Client construction here is a regression.
    exchange_module.Mt5Client = MagicMock(
        side_effect=AssertionError("router must not build a client for a blank password")
    )
    # Adapter: any _build_client call here is a regression.
    monkeypatch.setattr(
        "services.ingestion.mt5._build_client",
        MagicMock(side_effect=AssertionError("adapter must not build a client for a blank password")),
    )
    # Gateway env set so the ONLY thing that can stop an unguarded old adapter is
    # the (now-hoisted) offline password guard — not a missing-env short-circuit.
    monkeypatch.setenv("MT5_GATEWAY_HOST", "mt5-gw.internal")
    monkeypatch.setenv("MT5_GATEWAY_PORT", "18812")
    # Phase 164.6.6 D-02 — the wizard reads the VALIDATION pair, set BESIDE the
    # job pair (never instead of it) so this keeps reaching the verdict it pins.
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_HOST", "mt5-validate-gw.internal")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_PORT", "18813")

    router_detail = _router_detail(
        exchange_module, api_key="123456", api_secret="   ", passphrase="Broker-Demo"
    )

    result = asyncio.run(
        Mt5Adapter().validate(
            _adapter_req(api_key="123456", api_secret="   ", passphrase="Broker-Demo")
        )
    )

    assert result.human_message == router_detail
    assert result.human_message == AUTH_FAILED_DETAIL
    assert result.error_code == "AUTH_FAILED"
    assert result.valid is False


def test_an_unlisted_server_disposes_identically_on_both_paths(
    exchange_module, monkeypatch
):
    """Phase 164.6.6.3 plan 06 (D-09, PARITY-01): an unlisted broker server is named
    the same way, with the same wire code and detail, through the router and through
    the adapter, and neither path builds a client for it."""
    from services.closed_sets import MT5_SERVER_UNKNOWN_DETAIL

    monkeypatch.setenv("MT5_KNOWN_SERVERS", "Listed-Live")
    monkeypatch.setenv("MT5_SERVER", "House-Live")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_HOST", "mt5-validate-gw.internal")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_PORT", "18813")
    router_factory = MagicMock(
        side_effect=AssertionError("router must not build a client for an unlisted server")
    )
    exchange_module.Mt5Client = router_factory
    adapter_factory = MagicMock(
        side_effect=AssertionError("adapter must not build a client for an unlisted server")
    )
    monkeypatch.setattr("services.ingestion.mt5._build_client", adapter_factory)

    with pytest.raises(HTTPException) as ei:
        asyncio.run(
            exchange_module._validate_mt5_key("123456", "investor-pw", "Unlisted-Live")
        )
    result = asyncio.run(
        Mt5Adapter().validate(
            _adapter_req(
                api_key="123456", api_secret="investor-pw", passphrase="Unlisted-Live"
            )
        )
    )

    assert ei.value.status_code == 424
    assert ei.value.code == result.error_code == "MT5_SERVER_UNKNOWN"
    assert ei.value.detail == result.human_message == MT5_SERVER_UNKNOWN_DETAIL
    assert result.valid is False
    router_factory.assert_not_called()
    adapter_factory.assert_not_called()


# ---------------------------------------------------------------------------
# Phase 153.6 / PARITY-01 — the SHARED probe body (`services/mt5_probe.py`)
# ---------------------------------------------------------------------------
# The cases above pin the OFFLINE pre-probe seam. The block below pins the ONLINE
# probe seam that replaced the second hand-written copy: 153.3 landed three fixes
# on `routers/exchange.py` and none of them reached `services/ingestion/mt5.py`,
# because each path carried its own `_read_terminal` / `_probe` closure. There is
# now ONE body in `services/mt5_probe.py` and both paths call it, so the three
# fixes cannot land once again.
#
# These are UNIT cases over the shared body itself; the two-path cases that prove
# the CALLERS actually reach it live further below.


class _FakeProbeClient:
    """Duck-typed stand-in for ``Mt5Client``. Records every verb the probe calls,
    so "``order_check`` was never reached" is asserted as an observation rather
    than inferred from a return value."""

    def __init__(self, *, account_info, terminal_info=None, terminal_raises=None):
        self._account_info = account_info
        self._terminal_info = terminal_info
        self._terminal_raises = terminal_raises
        self.calls: list[str] = []

    def login(self, login, password, server) -> None:
        self.calls.append("login")

    def account_info(self) -> dict:
        self.calls.append("account_info")
        return dict(self._account_info)

    def terminal_info(self) -> dict:
        self.calls.append("terminal_info")
        if self._terminal_raises is not None:
            raise self._terminal_raises
        return dict(self._terminal_info or {})

    def order_check(self, request) -> dict:
        self.calls.append("order_check")
        return {"retcode": 10017}

    # Both teardown verbs, deliberately: the router releases and the adapter
    # closes, and a double offering only one would hide a leak on that path.
    def release(self) -> None:
        self.calls.append("release")

    def close(self) -> None:
        self.calls.append("close")


#: The investor-shaped account snapshot: authenticated, and the ACCOUNT-level
#: trade permission is off. On its own that proves nothing — under the terminal
#: option a MASTER password produces the identical negative (D-31 / EVIDENCE
#: §C12), which is why every case below turns on the TERMINAL signal.
_INVESTOR_ACCOUNT = {"login": 123456, "trade_allowed": False, "server": "Broker-Demo"}

#: Terminal attached but refusing automated trading — MetaQuotes' default-ON
#: *"Disable automatic trading through the external Python API"*. This is the
#: OPERATOR FAULT: branch 5 of `classify_trade_capability` -> "undetermined".
_TERMINAL_TRADE_PERMISSION_OFF = {"connected": True, "trade_allowed": False}


def _drive_both_paths(exchange_module, monkeypatch, make_client):
    """Run ONE scenario through BOTH callers and return
    ``(router_outcome, router_client, adapter_outcome, adapter_client)``.

    Each outcome is the raised exception or the returned value — whichever the
    path produced — so a case can assert that the two DISPOSITIONS agree without
    either path's shape being privileged. A FRESH client per path: sharing one
    would let the router's calls satisfy an assertion about the adapter's.
    """
    monkeypatch.setenv("MT5_GATEWAY_HOST", "mt5-gw.internal")
    monkeypatch.setenv("MT5_GATEWAY_PORT", "18812")
    # Phase 164.6.6 D-02 — the wizard reads the VALIDATION pair, set BESIDE the
    # job pair (never instead of it) so this keeps reaching the verdict it pins.
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_HOST", "mt5-validate-gw.internal")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_PORT", "18813")

    router_client = make_client()
    exchange_module.Mt5Client = MagicMock(return_value=router_client)
    try:
        router_outcome = asyncio.run(
            exchange_module._validate_mt5_key("123456", "investor-pw", "Broker-Demo")
        )
    except BaseException as exc:  # noqa: BLE001 — the raise IS the disposition
        router_outcome = exc

    # Phase 164.6.6.1 plan 06 (2026-10-04): the router half's login now marks the
    # validation terminal scrub-owed (D-08), and the adapter half validates the
    # SAME fabricated terminal, so it would pay that scrub inline first and never
    # reach the probe this case compares. Each half is about a fresh terminal, so
    # the per-terminal state is reset between them. The owed gate itself is pinned
    # in tests/test_mt5_validation_park.py.
    mt5_concurrency.reset_terminal_state_for_tests()
    mt5_terminal_scrub._reset_terminal_scrub_state_for_tests()

    adapter_client = make_client()
    monkeypatch.setattr(
        "services.ingestion.mt5._build_client", MagicMock(return_value=adapter_client)
    )
    try:
        adapter_outcome = asyncio.run(
            Mt5Adapter().validate(
                _adapter_req(
                    api_key="123456", api_secret="investor-pw", passphrase="Broker-Demo"
                )
            )
        )
    except BaseException as exc:  # noqa: BLE001
        adapter_outcome = exc

    return router_outcome, router_client, adapter_outcome, adapter_client


def test_read_terminal_reraises_an_abandoned_session_before_the_broad_arm():
    """⭐ D-09 / D-14 — B1 and A2 are ONE edit.

    `Mt5SessionAbandoned` is a plain `Exception` by design (D-42), so a broad
    `except Exception` swallows it. Absorbed here it becomes a `None` terminal
    read: an operator triaging in Railway reads a gateway MATERIALIZATION fault
    that never happened, and the probe continues on a "terminal unreadable"
    premise that is false. The fence type must reach its own arm first.
    """
    from services.mt5_client import Mt5SessionAbandoned
    from services.mt5_probe import read_terminal

    client = _FakeProbeClient(
        account_info={"login": 42},
        terminal_raises=Mt5SessionAbandoned("lease moved on"),
    )

    with pytest.raises(Mt5SessionAbandoned):
        read_terminal(client, log_prefix="unit")


def test_read_terminal_materialize_failure_logs_the_class_only(caplog):
    """A2 / T-134-01. An unconverted transport raise escapes `_guarded_read`'s
    scrubbing, and `mt5linux` f-string-interpolates the password into the source
    it evaluates remotely — so the exception MESSAGE is a credential-disclosure
    surface and only the CLASS is safe to log. The read must still fail CLOSED
    (None -> "undetermined" -> refusal)."""
    from services.mt5_probe import read_terminal

    secret = "s3cr3t-investor-pw"
    client = _FakeProbeClient(
        account_info={"login": 42},
        terminal_raises=OSError(f"rpyc eval failed: login(42, {secret}, Broker)"),
    )

    with caplog.at_level("WARNING"):
        assert read_terminal(client, log_prefix="unit") is None

    logged = caplog.text
    assert "error_class=OSError" in logged, logged
    assert secret not in logged, "the exception MESSAGE reached the log (T-134-01)"


def test_run_probe_short_circuits_order_check_on_an_undetermined_terminal():
    """⭐ A1 — the exact documented incident.

    Under MetaQuotes' default-ON *"Disable automatic trading through the external
    Python API"* the terminal refuses the probe, and that refusal's
    `Mt5ClientError` leaves by a different door: `classify_mt5_login_error`'s
    wrong-server table carried the bare word "terminal", so it came out as a 400
    telling the user their BROKER SERVER is wrong — an accusation against the user
    for a checkbox in OUR gateway. Once the seam already answers "undetermined",
    `order_check` cannot improve the verdict and must not run.

    ⚠️ 164.5.4 narrowed the second half of that hazard: `_WRONG_SERVER_PHRASES` is
    anchored on the broker-server lookup and an unrecognised refusal degrades to
    `"transient"` by the refusal rule. ⛔ NARROWER, not gone — the probe still
    produces a refusal we would then have to classify, and the only reliable way
    not to mis-classify it is not to provoke it. The short-circuit stays.

    The POST login bracket still runs: the terminal read we classify on must
    belong to OUR account, exactly as a probe result would have had to.
    """
    from services.mt5_probe import run_probe

    client = _FakeProbeClient(
        account_info={"login": 42, "trade_allowed": False, "server": "Broker-Demo"},
        terminal_info={"connected": True, "trade_allowed": False},
    )

    info, probe, terminal = run_probe(
        client,
        login=42,
        investor_pw="pw",
        server="Broker-Demo",
        log_prefix="unit",
        site="validate_wizard",
    )

    assert "order_check" not in client.calls, client.calls
    assert probe == {}
    assert terminal == {"connected": True, "trade_allowed": False}
    assert info["login"] == 42
    # POST bracket: account_info is read a SECOND time and re-asserted.
    assert client.calls.count("account_info") == 2, client.calls


_VERDICT_MSG = "mt5 poll server verdict"
_REQUESTED = "Broker-Live"
_OTHER = "Broker-Demo-7"
_ACCT_LOGIN = 4242424


def _verdict_lines(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if _VERDICT_MSG in r.getMessage()]


@pytest.mark.parametrize("site", ["validate_wizard", "validate_worker"])
@pytest.mark.parametrize(
    ("reported", "label"),
    [
        (_REQUESTED, "True"),
        (_OTHER, "False"),
        (None, "not_captured"),
    ],
    ids=["matching", "other-server", "no-server"],
)
def test_run_probe_writes_one_log_only_server_verdict_on_the_validation_terminal(
    caplog, site, reported, label
):
    """225-20 WR-01 — PR-2c enforces the server check on the VALIDATION terminal
    inside ``run_probe``, so the measurement that gates it must come from there too,
    not only from the poll terminal. One INFO line per probe (the POST bracket
    re-reads ``account_info`` and must not write a second), keyed by the validate
    site and ``holder=validation``. Since PR-2c (225-18) a False or not_captured
    session is REFUSED by ``assert_expected_server`` right after that line, so the
    line is written BEFORE the refusal: the measurement survives the refusal it
    gates, and a refused probe still writes exactly one line.
    """
    import logging

    from services.mt5_client import Mt5ServerMismatchError
    from services.mt5_probe import run_probe

    account = {"login": _ACCT_LOGIN, "trade_allowed": False}
    if reported is not None:
        account["server"] = reported
    client = _FakeProbeClient(
        account_info=account,
        terminal_info={"connected": True, "trade_allowed": False},
    )

    def _probe():
        return run_probe(
            client,
            login=_ACCT_LOGIN,
            investor_pw="pw",
            server=_REQUESTED,
            log_prefix="unit",
            site=site,
        )

    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.mt5_read"):
        if label == "True":
            info, probe, _terminal = _probe()
            assert info["login"] == _ACCT_LOGIN and probe == {}
        else:
            with pytest.raises(Mt5ServerMismatchError):
                _probe()
            # Refused at the PRE bracket: nothing after it ran.
            assert "terminal_info" not in client.calls, client.calls

    lines = _verdict_lines(caplog)
    assert lines == [
        f"{_VERDICT_MSG} site={site} holder=validation "
        f"session_server_matches_requested={label}"
    ], lines
    for secret in (_REQUESTED, _OTHER, str(_ACCT_LOGIN), "pw"):
        assert secret.casefold() not in lines[0].casefold()


def test_run_probe_on_a_login_mismatch_writes_no_server_verdict(caplog):
    """The verdict is judged only on the snapshot whose login the PRE bracket
    accepted; a wrong-account snapshot refuses first and logs nothing."""
    import logging

    from services.mt5_client import Mt5AccountMismatchError
    from services.mt5_probe import run_probe

    client = _FakeProbeClient(
        account_info={"login": _ACCT_LOGIN + 1, "server": _REQUESTED},
        terminal_info={"connected": True, "trade_allowed": False},
    )

    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.mt5_read"):
        with pytest.raises(Mt5AccountMismatchError):
            run_probe(
                client,
                login=_ACCT_LOGIN,
                investor_pw="pw",
                server=_REQUESTED,
                log_prefix="unit",
                site="validate_wizard",
            )

    assert _verdict_lines(caplog) == []


@pytest.mark.parametrize(
    "curated", MT5_GATEWAY_MISCONFIGURED_DETAILS, ids=lambda s: s[:32]
)
def test_every_builder_emittable_constant_is_curated_and_credential_free(curated):
    """A3's condition half, widened at 161-02 to EVERY constant the flag->cause
    builder can emit.

    The operator-fault copy is a curated constant rendered to a human, so it must
    name no credential and must come back BLAME-FREE from the live classifier — a
    message the classifier RECOGNISES is one call away from being re-read as "the
    user's broker server is wrong", which is the very accusation A1 removed.

    ⭐ Parametrized over the FAMILY, not over a hand-listed pair: 161-02 turned one
    constant into three, and a fence that scans only the one it was written for
    would have gone on passing while two unchecked sentences shipped. The verdict
    is taken from the LIVE seam, so a phrase added to `mt5_validation` reds here.

    ⭐ 164.5.4 — the assertion moved from substring-absence over the live tables to
    the classifier itself. The old loop had teeth only while the members were
    short common words ("terminal", "server"); the anchored-phrase rewrite would
    have left it TRIVIALLY GREEN WHILE MEASURING NOTHING. Running the seam and
    demanding `"transient"` is the property the docstring always named, it is
    strictly stronger, and it survives the next reshape of the tables.
    """
    from services.mt5_client import Mt5ClientError
    from services.mt5_validation import (
        _AUTH_PHRASES,
        _WRONG_SERVER_PHRASES,
        classify_mt5_login_error,
    )

    text = curated.lower()
    # ANTI-VACUITY, both directions. A BLANKED constant classifies "transient" for
    # free (it matches no phrase), and EMPTY tables would make every message
    # classify "transient" whatever it said. Both are guarded before the verdict
    # is taken.
    assert len(text) > 40, "the curated constant is too short to be the real copy"
    assert _WRONG_SERVER_PHRASES and _AUTH_PHRASES, "empty phrase table proves nothing"
    # Code 0 so `_IPC_TRANSPORT_CODES` cannot answer for the text.
    verdict = classify_mt5_login_error(Mt5ClientError(0, curated))
    assert verdict == "transient", (
        f"curated copy classifies {verdict!r} — a PERMANENT user-blaming verdict"
    )
    for word in ("password", "investor", "master", "secret"):
        assert word not in text, f"curated copy names the credential word {word!r}"


def test_the_curated_family_is_the_measured_three_and_they_are_distinct():
    """The family's SIZE is hand-typed, so a fourth cause arm cannot join the
    builder without a human deciding it belongs — and the three must be DISTINCT,
    or the arm-selection cases below would pass without selecting anything.
    """
    from services.mt5_probe import (
        MT5_GATEWAY_EXTERNAL_API_BLOCKED_DETAIL,
        MT5_GATEWAY_MISCONFIGURED_DETAIL,
        MT5_GATEWAY_TRADE_PERMISSION_OFF_DETAIL,
        Mt5GatewayMisconfigured,
    )

    assert len(MT5_GATEWAY_MISCONFIGURED_DETAILS) == 3
    assert len(set(MT5_GATEWAY_MISCONFIGURED_DETAILS)) == 3, (
        "two arms carry the SAME sentence — selecting between them is unobservable"
    )
    assert set(MT5_GATEWAY_MISCONFIGURED_DETAILS) == {
        MT5_GATEWAY_MISCONFIGURED_DETAIL,
        MT5_GATEWAY_TRADE_PERMISSION_OFF_DETAIL,
        MT5_GATEWAY_EXTERNAL_API_BLOCKED_DETAIL,
    }

    # The exception defaults to the GENERIC constant, so no call site can raise it
    # with raw remote text by omission. Unchanged by 161-02 and load-bearing:
    # `mt5linux` interpolates the password into remotely-eval'd source (T-134-01).
    assert str(Mt5GatewayMisconfigured()) == MT5_GATEWAY_MISCONFIGURED_DETAIL
    assert isinstance(Mt5GatewayMisconfigured(), Exception)


# --- 161-02 / WIZERR-01: the flag->cause builder ----------------------------
#
# ⭐ The expected sentences below are HAND-TYPED from 161-UI-SPEC § Copy Spec
# WIZERR-01, never imported from the module under test. An oracle that reads its
# expectation out of the thing it is testing asserts `copy(X) == copy(X)` and
# cannot fail (161-VALIDATION § Anti-Vacuity).
# ⛔ 164.6.5-06 (2026-09-25): the trade-permission sentence dropped its claim that
# the gateway "switches it off again whenever it changes users". That re-clear is
# gated by the account-change option, founder-read UNCHECKED 2026-09-24, so the
# claim was false at HEAD. Still hand-typed, never imported.
_EXPECTED_TRADE_PERMISSION_OFF = (
    "The MT5 gateway has 'Allow algorithmic trading' switched off, so read-only "
    "capability cannot be proven. Turning it back on needs an operator, not a "
    "retry, and the gateway's 'Disable algorithmic trading when the account has "
    "been changed' option must stay unticked, because every key check changes "
    "the account — see docs/runbooks/mt5-go-live.md."
)
_EXPECTED_EXTERNAL_API_BLOCKED = (
    "The MT5 gateway blocks outside automated access (the 'Disable automatic "
    "trading through the external Python API' option is in force), so read-only "
    "capability cannot be proven. This needs an operator, not a retry — see "
    "docs/runbooks/mt5-go-live.md."
)
# ⛔ 212-01 (2026-11-14, Phase 212 WIZTRUTH, founder-approved copy): the generic
# arm no longer names a cause. It used to assert the external-Python-API option
# was in force, which is arm 2's cause and is only known when the terminal
# reports it. This arm is reached when the terminal names no cause at all, so the
# sentence now says that. Still hand-typed, never imported.
_EXPECTED_GENERIC = (
    "The MT5 gateway would not let us prove read-only capability, and it did not "
    "report why. This needs an operator, not a retry — see "
    "docs/runbooks/mt5-go-live.md."
)


@pytest.mark.parametrize(
    "terminal,expected,why",
    [
        (
            {"connected": True, "trade_allowed": False},
            _EXPECTED_TRADE_PERMISSION_OFF,
            "THE FOUNDER-MEASURED LIVE CASE (2026-08-13): trade_allowed false with "
            "the named option NOT in force. The pre-161-02 copy asserted that "
            "option WAS in force — a sentence measured to be false about the "
            "user's situation, on a founder-hit surface.",
        ),
        (
            {"connected": True, "trade_allowed": False, "tradeapi_disabled": False},
            _EXPECTED_TRADE_PERMISSION_OFF,
            "the flag is PRESENT and falsy — the option is not in force, so the "
            "cause is the algorithmic-trading setting, same as above",
        ),
        (
            {"connected": True, "trade_allowed": True, "tradeapi_disabled": True},
            _EXPECTED_EXTERNAL_API_BLOCKED,
            "the named option IS in force and is the only blockage reported",
        ),
        (
            {"connected": True, "trade_allowed": False, "tradeapi_disabled": True},
            _EXPECTED_EXTERNAL_API_BLOCKED,
            "PRECEDENCE: both flags indicate blockage and the NAMED option wins, "
            "deterministically — it subsumes the permission it already forces off",
        ),
        (
            {"connected": True, "trade_allowed": True},
            _EXPECTED_GENERIC,
            "⭐ THE A1 QUARANTINE: the flag is ABSENT and nothing else indicates a "
            "cause, so no cause may be asserted. A1 was founder-measured ONCE with "
            "zero production readers; an absent key must never select an arm.",
        ),
        (
            {},
            _EXPECTED_GENERIC,
            "an EMPTY terminal dict names no cause and must not raise KeyError — a "
            "raise here would fail the whole job permanently (T-161-05)",
        ),
        (
            None,
            _EXPECTED_GENERIC,
            "an UNREADABLE terminal (read_terminal fails CLOSED to None) names no "
            "cause and must not raise AttributeError",
        ),
        (
            {"connected": False, "trade_allowed": False},
            _EXPECTED_GENERIC,
            "DETACHED from the trade server: trade_allowed is false but the "
            "terminal-permission seam refuses to attribute it, so neither cause is "
            "provable and the honest generic ships",
        ),
        (
            "not-a-mapping",
            _EXPECTED_GENERIC,
            "a non-dict-ish terminal (untrusted remote shape) degrades, never raises",
        ),
    ],
)
def test_builder_selects_the_cause_arm_the_flags_actually_support(
    terminal, expected, why
):
    """⭐ 161-02 / WIZERR-01 — the ONE flag->cause seam both raise sites consume.

    WHY it is load-bearing (Rule 9). The single pre-161-02 constant asserted that
    the *'Disable automatic trading through the external Python API'* option was
    in force. On the live gateway the founder measured `tradeapi_disabled` FALSE
    while `trade_allowed` was FALSE: the real blocker was the Expert-Advisors
    "Allow algorithmic trading" setting, which the gateway re-sets off on every
    account change. So the sentence the operator read named the wrong checkbox and
    sent them to look at a setting that was already correct.

    The rows below pin the CAUSE each flag combination actually supports — and,
    just as load-bearing, pin that an unsupported combination asserts NO cause.
    """
    from services.mt5_probe import mt5_gateway_misconfigured_detail

    assert mt5_gateway_misconfigured_detail(terminal) == expected, why


def test_builder_never_names_a_flag_to_the_user():
    """The surface gets the CAUSE, never the sensor reading. `tradeapi_disabled`
    and `trade_allowed` are internal field names; leaking them tells the user
    nothing they can act on and couples our copy to a remote schema.
    """
    from services.mt5_probe import mt5_gateway_misconfigured_detail

    terminals = [
        {"connected": True, "trade_allowed": False},
        {"connected": True, "trade_allowed": False, "tradeapi_disabled": True},
        None,
    ]
    rendered = [mt5_gateway_misconfigured_detail(t) for t in terminals]
    assert len(set(rendered)) == 3, (
        "the sweep below must cover BOTH cause arms AND the generic fallback — if "
        "two of these collapse to one sentence it is scanning less than it claims"
    )
    for text in rendered:
        low = text.lower()
        for flag in ("tradeapi_disabled", "trade_allowed", "terminal_info"):
            assert flag not in low, f"user-facing copy names the flag {flag!r}"


def test_worker_sink_lets_a_curated_cause_through_but_never_raw_remote_text():
    """`classify_exception` reads the message through an ALLOW-LIST.

    Both halves matter and neither implies the other: returning the generic
    constant unconditionally (the pre-161-02 behaviour) is SAFE but discards the
    cause the raise site derived, while returning `str(exc)` would deliver the
    cause and also deliver anything else — and `mt5linux` f-string-interpolates
    the password into remotely-eval'd source (T-134-01 / T-153.3-23).
    """
    from services.job_worker import classify_exception
    from services.mt5_probe import Mt5GatewayMisconfigured

    for curated in MT5_GATEWAY_MISCONFIGURED_DETAILS:
        kind, message = classify_exception(Mt5GatewayMisconfigured(curated))
        assert kind == "permanent"
        assert message == curated, "a curated cause must reach the operator intact"

    kind, message = classify_exception(
        Mt5GatewayMisconfigured("raw remote text carrying s3cr3t-pw")
    )
    assert kind == "permanent"
    assert message == _EXPECTED_GENERIC
    assert "s3cr3t-pw" not in message


def test_the_exception_docstring_names_the_sink_the_worker_actually_calls():
    """161-REVIEW / WR-06 — the class docstring is a claim about `job_worker`.

    It said ``classify_exception`` maps this type onto
    ``("permanent", MT5_GATEWAY_MISCONFIGURED_DETAIL)``. 161-02 changed that arm
    to ``curated_gateway_detail(exc)`` — an allow-list read — and left this
    carrier behind, in the very file the new builder lives in. A comment
    describing behaviour that no longer exists is this phase's own defect class,
    so the correction gets a pin rather than a promise.

    ⛔ THE ORACLE IS ANCHORED, not free-floating: the positive needle is checked
    against the LIVE sink in the same case, so the docstring cannot be "fixed"
    into naming a function the worker does not call.
    """
    import re

    from services.mt5_probe import Mt5GatewayMisconfigured

    doc = Mt5GatewayMisconfigured.__doc__
    assert isinstance(doc, str) and len(doc) > 400, (
        "the class lost its docstring — every needle below would match nothing "
        "and this case would assert about an empty string"
    )
    # RST wraps across source lines; compare on collapsed whitespace so the
    # needles are about the CLAIM, not about where the line happens to break.
    flat = re.sub(r"\s+", " ", doc)

    superseded = '``("permanent", MT5_GATEWAY_MISCONFIGURED_DETAIL)``'
    current = '``("permanent", curated_gateway_detail(exc))``'
    # `"" in anything` is True in Python — pin both needles as real strings
    # before relying on either direction.
    assert len(superseded) > 20 and len(current) > 20

    assert current in flat, (
        "the docstring does not name the sink 161-02 actually wired: "
        f"{flat[:400]!r}"
    )
    assert superseded not in flat, (
        "the docstring still claims the classify arm returns the generic "
        "constant unconditionally. It reads through curated_gateway_detail's "
        "allow-list, and the generic constant is the DEGRADATION TARGET."
    )

    # ANCHOR: the sentence above is true of the running code, not just of the
    # prose. A curated cause survives the sink intact — which is the whole
    # difference between the two mappings the needles discriminate.
    from services.job_worker import classify_exception

    probe_cause = MT5_GATEWAY_MISCONFIGURED_DETAILS[1]
    assert probe_cause != _EXPECTED_GENERIC, (
        "the anchor sampled the generic constant, so it cannot tell the two "
        "mappings apart"
    )
    assert classify_exception(Mt5GatewayMisconfigured(probe_cause)) == (
        "permanent",
        probe_cause,
    )


# ---------------------------------------------------------------------------
# The THREE parity cases — each driven through BOTH callers
# ---------------------------------------------------------------------------


def test_order_check_short_circuit_on_both_paths(exchange_module, monkeypatch):
    """⭐ A1 — ZERO ``order_check`` calls on EITHER path.

    The terminal is attached but refuses automated trading, so the ONE capability
    seam already answers "undetermined" from the terminal signal alone. Running
    ``order_check`` after that cannot improve the verdict and can DESTROY it: the
    refusal it produces is an ``Mt5ClientError`` that leaves by a different door,
    and the wrong-server table carried the bare word "terminal", so it came back
    as a 400 telling the user their BROKER SERVER is wrong. ⚠️ 164.5.4's anchored
    ``_WRONG_SERVER_PHRASES`` plus the refusal rule make that particular
    mis-read unreachable; the hazard is NARROWER, not gone, so the call count
    below stays the oracle.

    ⚠️ THE CALL COUNT IS THE ORACLE, not the response. Both paths refused before
    this fix too — they just refused for a fabricated reason on the way. Asserting
    the probe was never ATTEMPTED is what distinguishes the two.

    Reds with the short-circuit deleted from ``mt5_probe.run_probe``: the adapter
    half is the one that was live for months, and this file's whole subject is a
    fix that landed once.
    """
    def make_client():
        return _FakeProbeClient(
            account_info=_INVESTOR_ACCOUNT,
            terminal_info=_TERMINAL_TRADE_PERMISSION_OFF,
        )

    router_outcome, router_client, adapter_outcome, adapter_client = _drive_both_paths(
        exchange_module, monkeypatch, make_client
    )

    assert "order_check" not in router_client.calls, router_client.calls
    assert "order_check" not in adapter_client.calls, adapter_client.calls
    # The PARITY assertion: the two paths agree that the probe is not attempted.
    assert (
        "order_check" in router_client.calls
    ) == ("order_check" in adapter_client.calls)

    # ...and neither path stamped a permissive verdict on the two account
    # negatives it could not attribute.
    assert isinstance(router_outcome, BaseException)
    assert isinstance(adapter_outcome, BaseException)
    # Never the accusation the missing short-circuit produced.
    assert MT5_WRONG_SERVER_DETAIL not in repr(router_outcome)
    assert MT5_WRONG_SERVER_DETAIL not in repr(adapter_outcome)


def test_a_session_on_another_server_is_refused_the_same_way_on_both_paths(
    exchange_module, monkeypatch
):
    """Phase 225 plan 18 (CONTEXT Q6 item 2) — A4: the SERVER bracket, driven
    through BOTH callers beside the login bracket it mirrors.

    The terminal answers the requested login (123456) but on a DIFFERENT server.
    Both paths call the one `run_probe`, so both must refuse before the probe:
    ZERO `order_check` calls, never a `valid` result, and the same DISPOSITION
    the login mismatch gets: the router answers its transient 424, the adapter
    propagates the original `Mt5ServerMismatchError` untouched (a subclass of
    `Mt5AccountMismatchError`, so no new `except` arm exists on either path).
    Neither answer is the `wrong_server` or `auth` verdict that would blame the
    user for what is a session fact.

    Reds with `assert_expected_server` removed from `run_probe`: both paths then
    validate the session and this file's whole subject is that they cannot
    diverge on it."""
    from services.mt5_client import Mt5AccountMismatchError, Mt5ServerMismatchError

    def make_client():
        return _FakeProbeClient(
            account_info={**_INVESTOR_ACCOUNT, "server": "MyBroker-Live"},
            terminal_info={"connected": True, "trade_allowed": True},
        )

    router_outcome, router_client, adapter_outcome, adapter_client = _drive_both_paths(
        exchange_module, monkeypatch, make_client
    )

    assert "order_check" not in router_client.calls, router_client.calls
    assert "order_check" not in adapter_client.calls, adapter_client.calls

    # The router: its existing account-mismatch arm, a 424 that is still
    # recoverable but, since Phase 265 (founder ruling 2026-12-06, "New retryable
    # message"), names the server mismatch instead of a network blip. The adapter
    # below keeps re-raising the original exception: the two paths still refuse the
    # session the same way, and only the router has a user to tell.
    assert isinstance(router_outcome, HTTPException), router_outcome
    assert router_outcome.status_code == 424
    assert getattr(router_outcome, "code", None) == "MT5_SERVER_MISMATCH"
    assert getattr(router_outcome, "recoverable", None) is True
    assert router_outcome.detail == MT5_SERVER_MISMATCH_DETAIL
    assert router_outcome.detail != MT5_WRONG_SERVER_DETAIL
    assert router_outcome.detail != AUTH_FAILED_DETAIL

    # The adapter: the original exception, type-identical, no ValidationResult.
    assert type(adapter_outcome) is Mt5ServerMismatchError, adapter_outcome
    assert isinstance(adapter_outcome, Mt5AccountMismatchError)

    # Both paths released their session.
    assert "release" in router_client.calls
    assert "close" in adapter_client.calls


def test_terminal_materialize_failure_yields_no_signal_on_both_paths(
    exchange_module, monkeypatch, caplog
):
    """⭐ A2 — a materialization failure yields ``None`` from the terminal read on
    BOTH paths, and only the exception CLASS is logged.

    ``Mt5Client.terminal_info`` materializes the rpyc netref AFTER ``_guarded_read``
    has returned, so a connection dropped in that window raises a RAW transport
    exception that is NOT an ``Mt5ClientError``. Pre-fix the adapter's
    ``Mt5ClientError``-only catch let it escape the refusal entirely.

    ⛔ And the message must never be logged. ``mt5linux`` f-string-interpolates the
    password into the source it evaluates remotely, so the exception TEXT is a
    credential-disclosure surface (T-134-01 / T-153.3-23) — the double below
    embeds the live password in its message so a leak is observable rather than
    argued.
    """
    secret = "investor-pw"

    def make_client():
        return _FakeProbeClient(
            account_info=_INVESTOR_ACCOUNT,
            terminal_raises=OSError(
                f"rpyc: eval failed for login(123456, {secret}, Broker-Demo)"
            ),
        )

    with caplog.at_level("WARNING", logger="quantalyze.analytics"):
        (
            router_outcome,
            router_client,
            adapter_outcome,
            adapter_client,
        ) = _drive_both_paths(exchange_module, monkeypatch, make_client)

    # The read was ATTEMPTED on both paths and yielded no signal, so neither could
    # reach a read_only verdict.
    assert "terminal_info" in router_client.calls
    assert "terminal_info" in adapter_client.calls
    assert isinstance(router_outcome, BaseException)
    assert isinstance(adapter_outcome, BaseException)

    # ⭐ CLASS ONLY — asserted on the two-path log, so a leak on EITHER path reds.
    assert caplog.text.count("error_class=OSError") == 2, caplog.text
    assert secret not in caplog.text, (
        "the raw transport exception MESSAGE reached the log — mt5linux "
        "interpolates the password into remotely-eval'd source, so this is a "
        "credential disclosure (T-134-01)"
    )
    assert "Broker-Demo" not in caplog.text


def test_mt5_gateway_misconfigured_operator_fault_on_both_paths(
    exchange_module, monkeypatch
):
    """⭐ A3 — the operator fault is refused as OPERATOR, NOT-RETRYABLE, on both
    paths, and neither refusal names a credential.

    Same inputs as the short-circuit case: this is what an "undetermined" verdict
    CAUSED BY our own terminal must produce. The two transports differ by design —
    the router owns an HTTP contract and the adapter raises for the worker's
    classify sink — so the parity claim is about the MEANING, asserted three ways:
    not retryable, no credential vocabulary, and never a verdict against the user's
    key or their broker server.
    """
    from services.job_worker import classify_exception
    from services.mt5_probe import Mt5GatewayMisconfigured

    def make_client():
        return _FakeProbeClient(
            account_info=_INVESTOR_ACCOUNT,
            terminal_info=_TERMINAL_TRADE_PERMISSION_OFF,
        )

    router_outcome, _router_client, adapter_outcome, _adapter_client = (
        _drive_both_paths(exchange_module, monkeypatch, make_client)
    )

    # ROUTER: the 500 operator arm — deliberately NOT retryable (R-1).
    assert isinstance(router_outcome, HTTPException)
    assert router_outcome.status_code == 500
    assert router_outcome.detail["code"] == "MT5_GATEWAY_UNCONFIGURED"
    assert router_outcome.detail["retryable"] is False
    assert "needs an operator, not a retry" in router_outcome.detail["detail"]

    # ADAPTER: the dedicated type, which the worker's sink classifies PERMANENT —
    # so the fault can no longer serialize retries against the ONE shared terminal
    # ahead of every other user's validate.
    assert isinstance(adapter_outcome, Mt5GatewayMisconfigured)
    kind, message = classify_exception(adapter_outcome)
    assert kind == "permanent"
    # ⭐ RE-POINTED at 161-02, deliberately. This fixture IS the founder-measured
    # live case (connected, trade permission off, the named option NOT reported),
    # so the honest sentence is the algorithmic-trading one — the generic constant
    # this line used to expect is the very sentence WIZERR-01 measured false here.
    # Hand-typed above from 161-UI-SPEC, never imported from the module under test.
    assert message == _EXPECTED_TRADE_PERMISSION_OFF

    # ⭐ THE PARITY CLAIM, widened at 161-02: both paths name the SAME cause,
    # because both derive it from ONE builder over the SAME terminal dict. A
    # second copy of the flag->cause rule on either side would show up HERE.
    assert router_outcome.detail["detail"] == message

    # ⭐ And both say "an operator must act", neither says "retry",
    # and neither blames the user.
    assert router_outcome.detail["retryable"] is False and kind == "permanent"
    for rendered in (router_outcome.detail["detail"], message):
        low = rendered.lower()
        for word in ("password", "investor", "master", "secret"):
            assert word not in low, f"refusal copy names the credential word {word!r}"
        assert MT5_WRONG_SERVER_DETAIL not in rendered
        assert AUTH_FAILED_DETAIL not in rendered


def test_d15_the_trade_permission_sentence_names_the_landmine_and_no_recurrence():
    """164.6.5-06 / D-15 — the user-facing trade-permission sentence was FALSE at
    HEAD: it told an operator the gateway "switches it off again whenever it changes
    users". That re-clear only happens while "Disable algorithmic trading when the
    account has been changed" is ticked, and the founder read it UNCHECKED over VNC
    on 2026-09-24. The corrected sentence names THAT option as the one that must
    stay unticked — true whichever way the box sits — and stays inside the curated
    family, which the whole-family fence above keeps credential-free and blame-free.

    The label is hand-typed here AND read from `mt5_validation`, so a drift in the
    sentence's label, in the named constant, or in both apart reds this test.
    """
    from services.mt5_probe import MT5_GATEWAY_TRADE_PERMISSION_OFF_DETAIL
    from services.mt5_validation import ACCOUNT_CHANGE_ALGO_DISABLE_OPTION

    label = "Disable algorithmic trading when the account has been changed"
    assert ACCOUNT_CHANGE_ALGO_DISABLE_OPTION == label
    sentence = MT5_GATEWAY_TRADE_PERMISSION_OFF_DETAIL
    assert sentence in MT5_GATEWAY_MISCONFIGURED_DETAILS, (
        "the reworded sentence left the curated family — the worker's allow-list "
        "would silently degrade it to the generic constant"
    )
    assert f"'{label}' option must stay unticked" in sentence, (
        f"the sentence no longer names the landmine as what must stay unticked: {sentence!r}"
    )
    assert "every key check changes the account" in sentence, (
        f"the sentence no longer says WHY the landmine matters: {sentence!r}"
    )
    assert "needs an operator, not a retry" in sentence
