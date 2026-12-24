"""Non-ccxt venue dispatch at the ONE holdings chokepoint (Phase 151 / AUM-02).

PROD defect this file exists for: `_make_exchange_client` (the CONSTRUCTION
chokepoint) grew `sfox` and `mt5` branches while its holdings CONSUMER
(`fetch_allocator_holdings`) stayed ccxt-only, so an `Mt5Session` reached
`_fetch_spot_rows` → `exchange.fetch_balance()` → AttributeError, and the
handler's generic `except Exception` stamped the raw Python text into
`api_keys.sync_error` — a user-visible column rendered verbatim by
`AllocatorSyncStatus`. PROD census 2026-08-05: all three founder MT5 keys.

Required tests (numbered per 151-03-PLAN):

  Task 1 — dispatch + honest skip + transient plumbing
  1.  test_ccxt_venue_reaches_fetch_balance_unchanged
  2.  test_unknown_non_ccxt_venue_skips_honestly_without_touching_client
  3.  test_handler_stamps_human_copy_on_transient_failure
  4.  test_user_visible_copy_never_leaks_python_internals
  4b. test_non_ccxt_venues_agrees_with_exchange_client_factory

  Task 2 — the MT5 account-equity branch
  5.  test_mt5_kill_switch_skips_without_terminal_ipc
  6.  test_mt5_usd_account_emits_one_equity_row
  7.  test_mt5_symbol_is_account_scoped
  8.  test_mt5_non_usd_currency_skips_honestly
      test_mt5_absent_currency_is_transient_not_an_fx_support_gap
  9.  test_mt5_read_timeout_restarts_and_raises_transient
  10. test_mt5_holdings_branch_shares_the_one_terminal_lock_registry
      test_mt5_holdings_read_contends_on_the_shared_terminal_lock
  11. test_mt5_login_mismatch_never_emits_a_wrong_account_row

  151-04 Task 1 — the sFOX balance branch (AUM-05)
  12. test_sfox_stablecoin_rows_contribute_and_the_rest_skip_honestly
  13. test_sfox_all_priceable_book_has_no_warning
  14. test_sfox_kill_switch_skips_without_touching_the_api
  15. test_sfox_fetch_failure_raises_transient_human_copy
  16. test_sfox_empty_book_is_not_an_error

  151-04 Task 2 — the CLASS-closure proof (AUM-02 + AUM-05)
  17. test_non_ccxt_venue_class_is_closed          [parametrized: mt5 / sfox /
                                                    an unknown venue]
  18. test_two_accounts_under_one_allocator_do_not_collapse_on_upsert
  19. test_ccxt_venue_is_untouched_by_the_dispatch  [the control arm]

AUM-05 — why the sFOX branch is proven by TEST and not by a live probe: sFOX
is dark behind `SFOX_ENABLED` with zero stored keys, so "the same test shape
passes for sFOX BEFORE its go-live flip" is the ONLY way this venue's holdings
path can be known-good on the day the founder flips it. `SfoxClient` exposes
`get_balances()`, not ccxt's `fetch_balance()` — a byte-identical latent crash
to the MT5 PROD defect above, invisible only because the flag is off.

Test 17 is the reason this file is shaped the way it is. The ROADMAP binding
trap for this phase is fixing the MT5 INSTANCE rather than the venue CLASS: a
per-venue test suite proves each venue works and proves NOTHING about the next
one. ONE parametrized body over mt5 + sfox + a venue that does not exist is
what makes "no non-ccxt venue can put Python internals in front of a user" a
class-level fact — and it is why the third arm is a made-up venue name, which
by construction cannot have been special-cased.

Fakes are SPEC-CONSTRAINED on purpose (151-PATTERNS Correction 3): an
`AsyncMock`/`MagicMock` synthesizes any attribute, which would make a
"the client was never touched" assertion vacuous.
"""
from __future__ import annotations

import ast
import asyncio
import inspect
import logging
import re
import textwrap
import time
from datetime import date
from unittest.mock import AsyncMock, MagicMock

import pytest

import services.allocator_positions as ap
from services.allocator_positions import (
    MT5_NON_POSITIVE_EQUITY_NOTE,
    MT5_NON_USD_NOTE,
    SFOX_UNPRICED_ASSETS_NOTE,
    UNSUPPORTED_VENUE_NOTE,
    fetch_allocator_holdings,
)
from services.closed_sets import NON_CCXT_VENUES
from services.fx_rates import FxFixingsReadError, FxRate


ALLOCATOR_ID = "00000000-0000-0000-0000-0000000000aa"
API_KEY_ID = "46293712-59e6-46c0-8204-5dd32afe2503"
OTHER_API_KEY_ID = "9f0c1d2e-0000-4000-8000-000000000abc"
EXPECTED_LOGIN = 123456
# Hand literals (economic-oracle discipline): equity ≠ balance, so a row built
# from `balance` turns the assertion RED. MT5's account_info().equity is
# balance + floating uPnL — it is the account's mark-to-market value and
# therefore the only honest AUM contribution.
ACCOUNT_EQUITY = 123456.78
ACCOUNT_BALANCE = 120000.00

# Every substring that must NEVER appear in a worker-written, user-visible
# string. These are the literal fragments of the PROD sync_error.
BANNED_INTERNALS = (
    "Traceback",
    "AttributeError",
    "object has no attribute",
    "Mt5Session",
    "SfoxClient",
    "fetch_balance",
    "fetch_positions",
)

# The ccxt surface no non-ccxt client may ever be asked for. Handing a
# non-ccxt client to the ccxt body IS the AUM-02 defect, so "these names were
# never invoked" is the structural half of the class proof.
CCXT_METHOD_NAMES = frozenset(
    {"fetch_balance", "fetch_positions", "fetch_tickers", "fetch_ticker"}
)


class _SpecConstrainedClient:
    """A non-ccxt client double with NO ccxt surface whatsoever.

    Deliberately NOT a MagicMock: a mock synthesizes `fetch_balance`,
    `fetch_positions` and `id` on demand, so the ccxt body would run happily
    against it and "the client was never touched" would assert nothing
    (151-PATTERNS Correction 3). Here ANY attribute access the dispatch
    attempts fails LOUD — including `getattr(exchange, "id", None)`, whose
    default cannot swallow an AssertionError.
    """

    def __getattr__(self, name: str) -> object:
        raise AssertionError(
            f"a non-ccxt venue must never reach the ccxt body; touched {name!r}"
        )


# ---------------------------------------------------------------------------
# Test 1 — ccxt venues fall through byte-unchanged
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_ccxt_venue_reaches_fetch_balance_unchanged():
    """The dispatch must be a pure PREPEND: a ccxt venue still reaches
    fetch_balance/fetch_positions exactly as before (the existing
    tests/test_allocator_positions.py suite is the wider pin; this is the
    in-file guard so a dispatch regression fails here too)."""
    exchange = AsyncMock()
    exchange.id = "binance"
    exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 1000.0}})
    exchange.fetch_positions = AsyncMock(return_value=[])

    rows, warning = await fetch_allocator_holdings("binance", exchange)

    exchange.fetch_balance.assert_awaited_once()
    assert warning is None
    assert [r["symbol"] for r in rows] == ["USDT"]
    assert rows[0]["value_usd"] == 1000.0


# ---------------------------------------------------------------------------
# Test 2 — an unregistered non-ccxt venue skips HONESTLY, never crashes
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_unknown_non_ccxt_venue_skips_honestly_without_touching_client(
    monkeypatch,
):
    """A venue that `_make_exchange_client` can build but this path has no
    fetcher for returns ([], human copy) — the class fix. The synthetic
    venue name is deliberate: pinning this on a REAL venue (e.g. "sfox")
    would silently invalidate the test the moment wave 3 registers its
    fetcher."""
    monkeypatch.setattr(
        ap, "NON_CCXT_VENUES", NON_CCXT_VENUES | {"testvenue"}, raising=True
    )
    client = _SpecConstrainedClient()

    rows, warning = await fetch_allocator_holdings("testvenue", client)

    assert rows == []
    assert warning == UNSUPPORTED_VENUE_NOTE.format(venue="Testvenue")


# ---------------------------------------------------------------------------
# Test 3 — the handler stamps HUMAN copy (not str(exc) internals) and retries
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_handler_stamps_human_copy_on_transient_failure(
    monkeypatch, api_key_row_factory
):
    """WIRING test (Rule 9): drives the REAL handler. A venue branch raising
    AllocatorHoldingsSyncTransientError must reach its DEDICATED except arm —
    stamping str(exc) verbatim as sync_error with sync_status='error' and
    error_kind='transient' — and must NEVER fall through to the generic
    `except Exception` arm whose classify_exception str(exc) stamped the PROD
    AttributeError.

    FALSIFIER OBSERVED: with the dedicated arm commented out, this fails —
    classify_exception maps the unknown exception type to 'permanent'.
    """
    import services.job_worker as jw
    from services import audit as audit_module
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        MT5_UNREACHABLE_NOTE,
    )

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )

    updates: list[tuple[str, dict]] = []
    mock_supabase = MagicMock()

    def _table(name: str) -> MagicMock:
        tbl = MagicMock()

        def _update(payload: dict) -> MagicMock:
            updates.append((name, payload))
            chain = MagicMock()
            chain.eq.return_value = chain
            chain.execute.return_value = MagicMock(data=[{"id": API_KEY_ID}])
            return chain

        tbl.update.side_effect = _update
        return tbl

    mock_supabase.table.side_effect = _table

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=MagicMock(),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    async def _raise_transient(exchange_name, exchange, api_key_id=None):
        raise AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE)

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)
    monkeypatch.setattr(ap, "fetch_allocator_holdings", _raise_transient)
    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())

    result = await jw.run_poll_allocator_positions_job(
        {"id": "job-1", "kind": "poll_allocator_positions", "api_key_id": API_KEY_ID}
    )

    assert result.outcome == jw.DispatchOutcome.FAILED
    assert result.error_kind == "transient", (
        "a genuine venue transport failure must RETRY, not fail permanently"
    )

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, "expected an api_keys status update"
    final = api_key_updates[-1]
    assert final["sync_status"] == "error"
    assert final["sync_error"] == MT5_UNREACHABLE_NOTE


# ---------------------------------------------------------------------------
# Test 3b (151 review WR-03) — the success arm caps sync_error like its siblings
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_handler_caps_the_success_arm_sync_error_length(
    monkeypatch, api_key_row_factory
):
    """WIRING test (Rule 9): the cap must live at the WRITE SITE, not in each
    producer.

    Every sibling arm in this handler truncates at [:500] before touching
    `api_keys.sync_error`; the complete_with_warnings success arm did not. That
    made the column's length a property of whichever producer happened to build
    the warning — so ONE producer forgetting (or a venue returning more data
    than expected) writes an unbounded, verbatim-rendered string. Proving it
    here, with a deliberately over-long warning from a stubbed fetch, is what
    makes the guarantee producer-independent.
    """
    import services.job_worker as jw
    from services import audit as audit_module

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="sfox"
    )

    updates: list[tuple[str, dict]] = []
    mock_supabase = MagicMock()

    def _table(name: str) -> MagicMock:
        tbl = MagicMock()

        def _update(payload: dict) -> MagicMock:
            updates.append((name, payload))
            chain = MagicMock()
            chain.eq.return_value = chain
            chain.execute.return_value = MagicMock(data=[{"id": API_KEY_ID}])
            return chain

        tbl.update.side_effect = _update
        return tbl

    mock_supabase.table.side_effect = _table

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=MagicMock(),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    over_long = "A" * 2_000

    async def _rows_with_long_warning(exchange_name, exchange, api_key_id=None):
        return ([], over_long)

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)
    monkeypatch.setattr(ap, "fetch_allocator_holdings", _rows_with_long_warning)
    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())

    await jw.run_poll_allocator_positions_job(
        {"id": "job-1", "kind": "poll_allocator_positions", "api_key_id": API_KEY_ID}
    )

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    final = api_key_updates[-1]
    assert final["sync_status"] == "complete_with_warnings"
    assert len(final["sync_error"]) == 500, (
        "the success arm must truncate like every sibling write arm; wrote "
        f"{len(final['sync_error'])} chars"
    )


# ---------------------------------------------------------------------------
# Test 4 — the leak invariant (T-151-05 / ASVS V7)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_user_visible_copy_never_leaks_python_internals(monkeypatch):
    """Every worker-written string this plan can put in `api_keys.sync_error`
    is END-USER copy: no traceback, no exception class name, no internal
    type or method name."""
    from services.allocator_positions import (
        MT5_NON_USD_NOTE,
        MT5_UNREACHABLE_NOTE,
    )

    monkeypatch.setattr(
        ap, "NON_CCXT_VENUES", NON_CCXT_VENUES | {"testvenue"}, raising=True
    )
    _rows, skip_note = await fetch_allocator_holdings(
        "testvenue", _SpecConstrainedClient()
    )

    candidates = [
        skip_note,
        MT5_UNREACHABLE_NOTE,
        MT5_NON_USD_NOTE.format(ccy="EUR"),
        UNSUPPORTED_VENUE_NOTE.format(venue="MT5"),
    ]
    for copy in candidates:
        assert copy is not None
        for banned in BANNED_INTERNALS:
            assert banned not in copy, f"{banned!r} leaked into user copy {copy!r}"
        # The copy class: "{what happened} — {what next}", em dash, one sentence.
        assert "—" in copy, f"missing the em-dash copy pattern: {copy!r}"


# ---------------------------------------------------------------------------
# Test 4c (151 review CR-03) — the leak invariant, BEHAVIOURAL, on the CCXT arm
#
# The enumerate-the-constants test above is necessary but not sufficient: it can
# only see strings someone remembered to add to its list, so it stayed GREEN
# while `fetch_allocator_holdings`' ccxt derivative arm stamped
# `str(exc)[:500]` — a raw Python exception — into `api_keys.sync_error` for
# binance/bybit/okx/deribit. This drives the real code path with a poisoned
# exception and asserts on the string the worker would WRITE.
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_ccxt_derivative_failure_never_leaks_the_exception_text():
    """A derivative-side failure on a CCXT venue surfaces END-USER copy.

    The exception message here is deliberately the PROD defect's own text, so a
    regression that re-introduces `str(exc)` fails on the exact string three
    founder accounts were shown.
    """
    exchange = AsyncMock()
    exchange.id = "binance"
    exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 1000.0}})
    exchange.fetch_positions = AsyncMock(
        side_effect=AttributeError(
            "'Mt5Session' object has no attribute 'fetch_positions'"
        )
    )

    rows, warning = await fetch_allocator_holdings("binance", exchange)

    # PARTIAL SUCCESS is preserved: the spot side still persists. (A "fix" that
    # simply re-raised would pass every leak assertion below and silently cost
    # the allocator their whole spot book.)
    assert [r["symbol"] for r in rows] == ["USDT"]

    assert warning is not None
    for banned in BANNED_INTERNALS:
        assert banned not in warning, (
            f"{banned!r} leaked into the user-visible sync_error {warning!r}"
        )
    assert "—" in warning, f"missing the em-dash copy pattern: {warning!r}"
    assert "Binance" in warning, (
        "the copy must name the venue in product casing, not a raw code"
    )


# ---------------------------------------------------------------------------
# Test 4d (151 review CR-03) — the CLASS gate: no arm may write `str(exc)`
#
# Tests 4 and 4c both prove things about arms that EXIST today. This one is the
# class-level closure the review asked for: it bites on ANY except-arm in the
# module that builds a value from the raw exception text outside of logging —
# including one added tomorrow, for a venue nobody has written yet.
#
# Logging is exempt BY CONSTRUCTION, not by allow-list: `logger.*(...)` calls
# are where the exception text BELONGS (they reach engineers, never the browser).
# ---------------------------------------------------------------------------
def test_no_except_arm_builds_user_copy_from_the_raw_exception():
    """`str(exc)` may reach the log chain and nothing else.

    `api_keys.sync_error` is rendered VERBATIM by AllocatorSyncStatus, and every
    non-logging value an except-arm produces in this module is a candidate for
    that column (a returned `warning`, an
    `AllocatorHoldingsSyncTransientError(...)` message, an f-string built from
    either). Interpolating the exception is therefore the defect, independent of
    which arm does it.
    """
    tree = ast.parse(inspect.getsource(ap))

    def _is_logger_call(node: ast.AST) -> bool:
        return (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "logger"
        )

    offenders: list[str] = []
    for handler in (n for n in ast.walk(tree) if isinstance(n, ast.ExceptHandler)):
        if handler.name is None:
            continue
        bound = handler.name
        for stmt in handler.body:
            # Skip whole statements that ARE a logger call — the exception text
            # is welcome there.
            if isinstance(stmt, ast.Expr) and _is_logger_call(stmt.value):
                continue
            for node in ast.walk(stmt):
                if (
                    isinstance(node, ast.Call)
                    and isinstance(node.func, ast.Name)
                    and node.func.id == "str"
                    and any(
                        isinstance(a, ast.Name) and a.id == bound for a in node.args
                    )
                ):
                    offenders.append(f"line {node.lineno}: str({bound}) outside logging")
                # An f-string interpolating the bound exception is the same leak
                # wearing different syntax.
                if isinstance(node, ast.FormattedValue) and (
                    isinstance(node.value, ast.Name) and node.value.id == bound
                ):
                    offenders.append(f"line {node.lineno}: f-string {{{bound}}}")

    assert offenders == [], (
        "allocator_positions except-arms may pass the raw exception to logging "
        "ONLY — every other use can reach api_keys.sync_error, which the browser "
        f"renders verbatim (AUM-02). Offenders: {offenders}"
    )


# ---------------------------------------------------------------------------
# Test 4b — the single-source drift gate
# ---------------------------------------------------------------------------
def test_non_ccxt_venues_agrees_with_exchange_client_factory():
    """NON_CCXT_VENUES must mirror `_make_exchange_client`'s non-ccxt branches
    EXACTLY. A venue added to the factory without an entry here re-opens the
    AUM-02 crash class (it would be built, then handed to the ccxt body); an
    entry here without a factory branch would skip a venue that in fact syncs
    fine."""
    import services.job_worker as jw

    tree = ast.parse(textwrap.dedent(inspect.getsource(jw._make_exchange_client)))
    fn = tree.body[0]
    assert isinstance(fn, ast.FunctionDef)

    branch_venues: set[str] = set()
    for node in ast.walk(fn):
        if not isinstance(node, ast.Compare):
            continue
        if not (isinstance(node.left, ast.Name) and node.left.id == "exchange_name"):
            continue
        if not (len(node.ops) == 1 and isinstance(node.ops[0], ast.Eq)):
            # A future `in (...)` / `not in` arm changes the extraction shape —
            # fail LOUD rather than silently under-reporting the factory's set.
            raise AssertionError(
                "unrecognized _make_exchange_client dispatch shape — update this "
                "gate (and NON_CCXT_VENUES) deliberately"
            )
        comparator = node.comparators[0]
        assert isinstance(comparator, ast.Constant) and isinstance(
            comparator.value, str
        ), "expected a string-literal venue comparison"
        branch_venues.add(comparator.value)

    assert branch_venues, "extracted no venue literals — the gate would be vacuous"
    assert branch_venues == set(NON_CCXT_VENUES), (
        f"_make_exchange_client branches on {sorted(branch_venues)} but "
        f"closed_sets.NON_CCXT_VENUES holds {sorted(NON_CCXT_VENUES)} — keep "
        "them in lockstep (AUM-02)"
    )


# ===========================================================================
# Task 2 — the MT5 account-equity branch
# ===========================================================================
#
# The doubles below drive the REAL Mt5Client facade through its `_connect`
# injection seam (the same offline posture tests/test_mt5_derive_branch.py and
# tests/test_mt5_sync_path.py use): no mt5linux, no network, no Wine terminal.
# Using the real facade rather than a mock is deliberate — it makes "the branch
# never touches a ccxt surface" and "the branch never reads open positions"
# STRUCTURAL facts (the facade has no such methods), not mock etiquette.


class _NT:
    """A netref-namedtuple stand-in: Mt5Client._materialize needs ._asdict()."""

    def __init__(self, d: dict) -> None:
        self._d = dict(d)

    def _asdict(self) -> dict:
        return dict(self._d)



class _FakeRpycConn:
    """The name-mangled `_MetaTrader5__conn` seam mt5linux 0.1.9 exposes — and since
    153.3-06 / **D-35** the ONLY thing `Mt5Client.close()`/`release()` touch.

    Present so this double EXERCISES the real transport teardown instead of falling
    through to the "no rpyc transport close reachable" WARNING branch, which would
    mean the close paths here were silently walking a route production never takes.
    """

    def __init__(self, calls: list) -> None:
        self._calls = calls
        self.close_calls = 0

    def close(self):
        self.close_calls += 1
        self._calls.append("transport_close")

class _RecordingMt5Transport:
    """Records every terminal call so 'zero IPC' assertions are falsifiable.

    Spec-constrained by OMISSION: it exposes only initialize/login/account_info/
    last_error/shutdown. It deliberately has NO ``history_deals_get`` and no
    ccxt surface, so a branch that tried to read the deal ledger (the derive
    job's job, not this one) or to call fetch_balance would fail LOUD.
    """

    def __init__(
        self, *, account: dict, on_account_info=None, report_server: bool = True
    ) -> None:
        self._account = account
        self._on_account_info = on_account_info
        self.calls: list[str] = []
        self._MetaTrader5__conn = _FakeRpycConn(self.calls)
        # 225-21: a correct session reports the broker server it was logged in to.
        # `login` records the server it is given and `account_info` echoes it ONLY when
        # the configured dict names none (a configured "server" of any value is returned
        # verbatim); `report_server=False` turns the echo off. Subclasses that override
        # `login` either call `super().login` or never reach `account_info`.
        self._report_server = report_server
        self._logged_in_server: object = None

    def initialize(self, **kwargs):
        # **kwargs: initialize() carries its own `timeout=` ms ceiling (153.3 / D-24).
        self.calls.append("initialize")
        return True

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        self.calls.append("login")
        self._logged_in_server = server
        return True

    def account_info(self):
        self.calls.append("account_info")
        if self._on_account_info is not None:
            self._on_account_info()
        reported = dict(self._account)
        if self._report_server and "server" not in reported:
            reported["server"] = self._logged_in_server
        return _NT(reported)

    def last_error(self):
        return (0, "unknown")

    def shutdown(self):
        self.calls.append("shutdown")


def _account(**overrides: object) -> dict:
    base: dict = {
        "login": EXPECTED_LOGIN,
        "equity": ACCOUNT_EQUITY,
        "balance": ACCOUNT_BALANCE,
        "currency": "USD",
    }
    base.update(overrides)
    return base


def _session(transport: _RecordingMt5Transport):
    from services.mt5_client import Mt5Client, Mt5Session

    def _connect(*, host, port, timeout):  # noqa: ANN001
        return transport

    # host/port "h"/1 → terminal_key "h:1", the key the lock-identity tests use.
    client = Mt5Client("h", 1, _connect=_connect)
    return Mt5Session(
        client=client,
        login=EXPECTED_LOGIN,
        investor_password="pw",
        server="Broker-Live",
        venue_account_id=str(EXPECTED_LOGIN),
    )


@pytest.fixture
def mt5_enabled(monkeypatch):
    """MT5_ENABLED is fail-closed and read per-call; turn it ON explicitly."""
    monkeypatch.setenv("MT5_ENABLED", "true")


@pytest.fixture(autouse=True)
def _reset_terminal_locks():
    """Clear the ONE shared registry between tests so a Lock parked here can
    never leak into another test (mirrors tests/test_mt5_concurrency.py).

    Since WIZFORM-ABANDON / D-36 it also clears the per-terminal EPOCH registry,
    via the ONE shared helper (RESEARCH Pitfall 8: a leaked epoch fences a client
    another test builds for the same key — a sixth flake mechanism)."""
    from services import mt5_concurrency

    mt5_concurrency.reset_terminal_state_for_tests()
    yield
    mt5_concurrency.reset_terminal_state_for_tests()


# ---------------------------------------------------------------------------
# Test 5 — kill switch: no terminal IPC at all while MT5 is dark
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_kill_switch_skips_without_terminal_ipc(monkeypatch):
    """The derive arm gates on mt5_enabled_server() BEFORE any decrypt/login/
    read so an incident rollback stops live RPyC reads. The holdings arm holds
    the same posture — but through the honest-skip channel, not a
    DispatchResult."""
    from services.closed_sets import MT5_DISABLED_DETAIL

    monkeypatch.delenv("MT5_ENABLED", raising=False)
    transport = _RecordingMt5Transport(account=_account())

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == MT5_DISABLED_DETAIL
    assert transport.calls == [], (
        f"kill switch must gate BEFORE any terminal IPC; observed {transport.calls}"
    )


# ---------------------------------------------------------------------------
# Test 6 — a USD account yields exactly ONE equity row (equity, NOT balance)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_usd_account_emits_one_equity_row(mt5_enabled):
    """ECONOMIC ORACLE: the row's value is account_info().equity — the
    mark-to-market account value — never ``balance``, which drops the floating
    uPnL of open positions and would under-report a live book's AUM. The
    fixture is built with equity != balance precisely so the two are
    distinguishable."""
    transport = _RecordingMt5Transport(account=_account())

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1, f"expected exactly one account row, got {rows}"
    row = rows[0]

    assert row["value_usd"] == ACCOUNT_EQUITY
    assert row["quantity"] == ACCOUNT_EQUITY
    assert row["value_usd"] != ACCOUNT_BALANCE, (
        "the row must carry EQUITY (balance + floating uPnL), not balance"
    )
    assert row["venue"] == "mt5"
    assert row["holding_type"] == "spot"
    assert row["side"] == "flat"
    assert row["mark_price"] == 1.0
    # A USD cash-equivalent account row has no basis and no derivative uPnL:
    # None is the conforming value, and a fabricated 0.0 would read downstream
    # as a real measured zero.
    assert row["entry_price"] is None
    assert row["unrealized_pnl_usd"] is None
    assert row["cost_basis_usd"] is None

    # The read is login → account_info, nothing else. No deal ledger (that is
    # run_derive_broker_dailies_job's single path), no open-positions read.
    assert "login" in transport.calls
    assert "account_info" in transport.calls
    assert "history_deals_get" not in transport.calls


# ---------------------------------------------------------------------------
# Test 7 — the symbol is ACCOUNT-SCOPED (Pitfall 1 / T-151-06 / T-151-07)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_symbol_is_account_scoped(mt5_enabled):
    """allocator_holdings was UNIQUE (allocator_id, venue, symbol, asof) with NO
    api_key_id in the key until 170.4 D-10 (migration 20261011120000 added it).
    If every MT5 account wrote the same symbol, the founder's three accounts
    would upsert over each other on the old key and AUM would show ONE of them;
    the account-scoped token keeps them apart on either side of that migration. The token must also match [A-Za-z0-9_-]+ (the commit route's
    HOLDING_REF_RE) and must NOT be the broker login (T-151-06, ASVS V8)."""
    rows_a, _ = await fetch_allocator_holdings(
        "mt5", _session(_RecordingMt5Transport(account=_account())), API_KEY_ID
    )
    rows_b, _ = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account())),
        OTHER_API_KEY_ID,
    )

    symbol_a = rows_a[0]["symbol"]
    symbol_b = rows_b[0]["symbol"]

    assert symbol_a == "ACCOUNT-46293712"
    assert re.fullmatch(r"[A-Za-z0-9_-]+", symbol_a), (
        "symbol must satisfy HOLDING_REF_RE — no colons, slashes or spaces"
    )
    assert symbol_a != symbol_b, (
        "two MT5 accounts must produce two DISTINCT symbols, else they collapse "
        "into one holdings row under the unique index"
    )
    assert str(EXPECTED_LOGIN) not in symbol_a, (
        "the broker account number must not ride into the Holdings UI or the "
        "commit fingerprint"
    )


# ---------------------------------------------------------------------------
# Test 7b (151 review WR-01, reworked by review [1]) — a non-positive account
# equity emits a FLOORED $0 ROW, never silence
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize("equity", [-4_200.0, 0.0])
async def test_mt5_non_positive_equity_emits_a_floored_zero_row(
    mt5_enabled, equity
):
    """ECONOMIC ORACLE: two ways to misstate AUM, and only one row avoids both.

    AUM is a sum, so a NEGATIVE row is subtraction: a stopped-out MT5 account
    reporting negative equity would silently DEFLATE the allocator's AUM,
    including the commit route's server-side audit recompute. That is WR-01's
    half, and the floor at 0 is what closes it.

    But WR-01 closed it by emitting NO ROW, and silence misstates AUM in the
    other direction — and worse, because it PERSISTS. `persist_allocator_holdings`
    only upserts what it is handed: it never deletes or zeroes the prior day's
    row, and the dashboard collapses holdings to the LATEST asof per symbol. So
    an account that blew up kept publishing its last POSITIVE equity forever,
    under a clean `complete` sync. On this venue the row IS the account's whole
    contribution, so "no row" cannot mean "nothing held" — only a $0 row can.

    The invariant, stated without reference to the implementation: after a sync
    that observes a flat or negative account, the value this venue contributes
    to AUM is exactly 0 — and the allocator is told, because losing an account's
    balance is a fact about their book, not an internal detail.

    Parametrized over both signs so this is a RULE, not a negative-number case.
    """
    transport = _RecordingMt5Transport(account=_account(equity=equity))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert len(rows) == 1, (
        "a flat/negative account must still publish a row, or the previous "
        f"positive row survives as the latest asof: {rows}"
    )
    row = rows[0]
    # THE oracle: the contribution to AUM is zero — neither stale nor negative.
    assert row["value_usd"] == 0.0, (
        f"equity {equity} must contribute exactly $0, got {row['value_usd']}"
    )
    assert row["quantity"] == 0.0
    # Account-scoped symbol, so the $0 upserts OVER the stale positive row
    # rather than landing beside it (the unique key is on symbol, not equity).
    assert row["symbol"] == "ACCOUNT-46293712"
    # Not an error — nothing failed — but not silent either: user-visible copy,
    # never a raw identifier.
    assert warning == MT5_NON_POSITIVE_EQUITY_NOTE
    assert "equity" in warning and "$0" in warning
    # NON-VACUITY: the read really happened (this is not an early bail on some
    # unrelated gate), so the zero is the flooring rule's doing.
    assert "account_info" in transport.calls


# ---------------------------------------------------------------------------
# Test 7c (review [2] H2) — the floor is an ECONOMIC decision, not a rewrite of
# what the broker said
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_raw_payload_keeps_the_negative_equity_the_floor_hides(
    mt5_enabled,
):
    """`raw_payload` is the NORMALIZER'S INPUT: what the venue reported.

    Test 7b above pins the economic half — a stopped-out account contributes
    exactly $0, never a negative that would subtract from the allocator's AUM.
    This test pins the FORENSIC half, and the two are only compatible if the
    floored figure and the reported figure are different values in the row.

    They were not: the floor rebound `equity` in place, and forty lines later
    that same name was serialized into `raw_payload`. So a broker that reported
    -4,200.00 was recorded as having reported 0.00 — byte-identical to an
    account that genuinely sat flat. Once the worker logs roll (days), the row
    is the ONLY surviving record that the account blew up rather than emptied,
    and the row had been overwritten with the answer we chose instead of the
    answer we got. A reconciliation against the broker statement then shows a
    discrepancy with nothing to explain it.

    The invariant, implementation-free: after a sync of a NEGATIVE-equity
    account, the value contributed to AUM is 0 AND the stored raw payload still
    says what the broker said.
    """
    reported = -4_200.0
    transport = _RecordingMt5Transport(account=_account(equity=reported))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    row = rows[0]
    # Economic half (7b's ruling still holds — no deflation of AUM).
    assert row["value_usd"] == 0.0
    assert row["quantity"] == 0.0
    # Forensic half: the diagnostic payload is UNFLOORED.
    assert row["raw_payload"]["equity"] == reported, (
        "raw_payload must carry the equity the broker REPORTED; storing the "
        "floored 0.0 makes a blown-up account indistinguishable from a flat one"
    )
    # And the two really are distinguishable, which is the whole point.
    assert row["raw_payload"]["equity"] != row["value_usd"]
    assert warning == MT5_NON_POSITIVE_EQUITY_NOTE


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({"balance": None}, id="balance-omitted"),
        pytest.param({"balance": "n/a"}, id="balance-non-numeric"),
        pytest.param({"balance": float("nan")}, id="balance-nan"),
    ],
)
async def test_mt5_missing_balance_never_kills_a_healthy_equity_sync(
    mt5_enabled, overrides
):
    """`balance` is DIAGNOSTIC — it reaches `raw_payload` and nothing else.

    Pre-fix it shared the fail-loud extraction with `equity`, so a terminal that
    omitted it (or returned it non-numeric) raised the transient: the allocator
    saw "MT5 terminal unreachable" indefinitely and the account contributed ZERO
    to AUM even though the only economically load-bearing figure — equity — was
    present. The row is what the phase exists to produce; a missing diagnostic
    must never veto it.
    """
    account = _account()
    if overrides["balance"] is None:
        account.pop("balance")
    else:
        account["balance"] = overrides["balance"]
    transport = _RecordingMt5Transport(account=account)

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1, f"a healthy equity must still emit its row, got {rows}"
    # The economic figure is untouched by the diagnostic's absence.
    assert rows[0]["value_usd"] == ACCOUNT_EQUITY
    # …and the diagnostic degrades to "not reported", never a fabricated 0.0
    # (which would read downstream as a measured zero balance).
    assert rows[0]["raw_payload"]["balance"] is None


@pytest.mark.asyncio
async def test_mt5_present_balance_is_still_reported(mt5_enabled):
    """Control arm for the degradation above: a real balance still rides into
    raw_payload, so WR-02's fix cannot degenerate into 'always None'."""
    transport = _RecordingMt5Transport(account=_account())

    rows, _ = await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert rows[0]["raw_payload"]["balance"] == ACCOUNT_BALANCE


# ---------------------------------------------------------------------------
# 289-04 / 287 FIND-13 -- `account_info().credit` is STORED beside currency, equity
# and balance, and it is a MEASUREMENT only. Whether MT5 `equity` already includes
# credit is unmeasured; this field settles it after deploy. Founder ruling
# 2026-12-20 ("Yes, store it"). Using credit in any figure is a founder decision
# after the 155.2 freeze (CONTEXT F-9), so nothing here lets it reach one.
# MQL5 `ACCOUNT_CREDIT`: "Account credit in the deposit currency" (double).
# ---------------------------------------------------------------------------
CREDIT_FIXTURE = 250.0


@pytest.mark.asyncio
async def test_mt5_credit_is_stored(mt5_enabled):
    """A reported credit rides into raw_payload as reported (deposit currency,
    float), and the economic figure is still equity, to the cent."""
    transport = _RecordingMt5Transport(account=_account(credit=CREDIT_FIXTURE))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    assert rows[0]["raw_payload"]["credit"] == CREDIT_FIXTURE
    # credit is not AUM: the row's value is equity, exactly, not equity + credit.
    assert rows[0]["value_usd"] == ACCOUNT_EQUITY


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "credit",
    [
        pytest.param(None, id="omitted"),
        pytest.param("n/a", id="non-numeric"),
        pytest.param(float("nan"), id="nan"),
        pytest.param(float("inf"), id="inf"),
    ],
)
async def test_mt5_missing_or_malformed_credit_is_not_reported(mt5_enabled, credit):
    """`credit` is DIAGNOSTIC like `balance`: absent / non-numeric / non-finite
    reads as None ("not reported"), never a fabricated 0.0 (which would read as a
    measured zero credit), and never vetoes a healthy equity sync."""
    account = _account()
    if credit is not None:
        account["credit"] = credit
    transport = _RecordingMt5Transport(account=account)

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1, f"a healthy equity must still emit its row, got {rows}"
    assert rows[0]["value_usd"] == ACCOUNT_EQUITY
    assert rows[0]["raw_payload"]["credit"] is None


def _credit_reader_hits(text: str) -> int:
    """Comment-stripped lines that READ the stored MT5 credit: `raw_payload` and
    `credit` on one line, or a literal `["credit"]` subscript. A bare dict key
    `"credit": 3` (an MT5 deal-type table) is not a read of the stored field."""
    hits = 0
    for line in text.splitlines():
        if line.lstrip().startswith("#"):
            continue
        if ("raw_payload" in line and "credit" in line) or '["credit"]' in line:
            hits += 1
    return hits


def test_no_reader_reads_the_mt5_credit():
    """F-9: the stored credit is a measurement used by nobody until a founder
    ruling after 155.2. No Python module other than the writer may read it. The
    walk is the repo's shared scan surface (rglob, not a hand list) and is
    anti-vacuity checked, so a gate that stopped looking cannot stay green."""
    from tests._scan_helpers import _py_scan_files

    # Scanner self-test: it must be able to fail on a planted reader.
    assert _credit_reader_hits('x = row["raw_payload"].get("credit")') == 1
    assert _credit_reader_hits('x = payload["credit"]') == 1
    assert _credit_reader_hits('# row["raw_payload"]["credit"] (comment)') == 0
    assert _credit_reader_hits('"credit": 3,') == 0

    writer = "services/allocator_positions.py"
    files = _py_scan_files()
    assert len(files) >= 50, f"scan walked only {len(files)} files: vacuous"
    names = [f.as_posix() for f in files]
    assert any(n.endswith("services/job_worker.py") for n in names)
    assert any(n.endswith(writer) for n in names)

    readers = {
        n: _credit_reader_hits(f.read_text())
        for n, f in zip(names, files)
        if not n.endswith(writer)
    }
    offenders = {n: c for n, c in readers.items() if c}
    assert not offenders, f"a module reads the MT5 raw_payload credit: {offenders}"


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["usd", "btc", "non-positive-equity"])
async def test_mt5_credit_changes_no_figure(mt5_enabled, monkeypatch, case):
    """The stored credit moves NO figure: the row built with credit=500.0 equals
    the row built without it in every key except raw_payload.credit, on a USD
    account, a BTC account (native close) and a non-positive-equity account."""
    if case == "usd":
        overrides: dict = {}
    elif case == "btc":
        _freeze_clock_and_closes(
            monkeypatch, {"2026-10-07": 60000.0, "2026-10-08": 61950.0}
        )
        overrides = {"currency": "BTC", "equity": 0.4213, "balance": 0.4}
    else:
        overrides = {"equity": -4_200.0}

    async def _poll(account: dict):
        transport = _RecordingMt5Transport(account=account)
        return await fetch_allocator_holdings(
            "mt5", _session(transport), API_KEY_ID
        )

    rows_without, warning_without = await _poll(_account(**overrides))
    rows_with, warning_with = await _poll(_account(credit=500.0, **overrides))

    assert len(rows_without) == len(rows_with) == 1
    assert warning_with == warning_without
    assert rows_without[0]["raw_payload"]["credit"] is None
    assert rows_with[0]["raw_payload"]["credit"] == 500.0

    def _without_credit(row: dict) -> dict:
        stripped = dict(row)
        payload = dict(stripped["raw_payload"])
        payload.pop("credit")
        stripped["raw_payload"] = payload
        return stripped

    assert _without_credit(rows_with[0]) == _without_credit(rows_without[0])


@pytest.mark.asyncio
async def test_mt5_missing_equity_still_fails_loud(mt5_enabled):
    """The other half of WR-02: relaxing the DIAGNOSTIC must not relax the
    ANCHOR. A missing/non-numeric equity is still a transient — publishing a
    guessed AUM anchor is the one thing worse than not publishing one."""
    account = _account()
    account.pop("equity")
    transport = _RecordingMt5Transport(account=account)

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError):
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)


@pytest.mark.asyncio
async def test_mt5_positive_equity_still_emits_its_row(mt5_enabled):
    """The positivity guard's control arm: the smallest positive equity still
    contributes, so WR-01's filter cannot degenerate into 'MT5 never syncs'."""
    transport = _RecordingMt5Transport(account=_account(equity=0.01))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    assert rows[0]["value_usd"] == 0.01


# ---------------------------------------------------------------------------
# Test 8 — non-USD / unknown currency skips honestly, never assumed USD
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_non_usd_currency_skips_honestly(mt5_enabled):
    """A GBP account has no USD figure without an FX rate we do not have.
    Defaulting to USD would fabricate a rate of 1.0 — an invented number inside
    an AUM total. Skip with honest copy instead."""
    from services.allocator_positions import MT5_NON_USD_NOTE

    transport = _RecordingMt5Transport(account=_account(currency="GBP"))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == MT5_NON_USD_NOTE.format(ccy="GBP")


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["EURR", "DAI"])
async def test_mt5_poll_skips_eurr_and_dai_by_name(mt5_enabled, code):
    """164.6.6.2 / D-04, "behaviour for those is unchanged"; narrowed by 292 / FX-05.
    The poll prices positions at a $1.00 mark for "USD", USDT and USDC only. EURR and DAI
    stay skipped by name, word for word: pricing an EURR holding at $1.00 is the known
    wrong rate (P-5) and DAI is not in FX-05. The parametrization lost USDT and USDC
    because the requirement admits them and
    ``test_mt5_poll_values_usdt_and_usdc_one_to_one`` gives them an exact positive arm, so
    no expectation is loosened.
    Falsify: replace the two-member ``MT5_PAR_VALUED_CODES`` test with membership in the
    whole stablecoin family and EURR and DAI go red."""
    from services.allocator_positions import MT5_NON_USD_NOTE

    transport = _RecordingMt5Transport(account=_account(currency=code))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == MT5_NON_USD_NOTE.format(ccy=code)


def test_par_valued_codes_are_exactly_the_requirement():
    """292 / FX-05, T-292-08. The set of MT5 deposit currencies valued at $1.00 is EXACTLY
    the two the requirement names. A third member inflates AUM by an invented rate, so the
    set cannot grow without this test going red and a founder decision behind the edit.
    Falsify: add "DAI" (or "EURR") to ``MT5_PAR_VALUED_CODES``."""
    assert ap.MT5_PAR_VALUED_CODES == frozenset({"USDT", "USDC"})


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["USDT", "USDC"])
async def test_mt5_poll_values_usdt_and_usdc_one_to_one(mt5_enabled, code):
    """292 / FX-05 (SC-3). An MT5 account whose ACCOUNT_CURRENCY is USDT or USDC is in the
    holdings poll as ONE row valued 1:1 as USD, with its deposit currency as the stored
    unit and no warning. Per MQL5 ``AccountInfo`` ``ACCOUNT_EQUITY`` is "Account equity in
    the deposit currency", so the equity IS a number of USDT/USDC and the unit is
    truthful. The equity is typed by hand (12345.67), never derived from the code under
    test. Falsify: drop the set test from the skip condition and both codes return no
    row with the shipped ``MT5_NON_USD_NOTE`` instead."""
    equity = 12345.67
    transport = _RecordingMt5Transport(account=_account(currency=code, equity=equity))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    row = rows[0]
    assert row["quantity"] == equity
    assert row["value_usd"] == equity
    assert row["mark_price"] == 1.0
    assert row["quantity_unit"] == code
    assert row["holding_type"] == "spot"


@pytest.mark.asyncio
async def test_mt5_poll_still_values_a_usd_account(mt5_enabled):
    """The other side of the same test: "USD" is the one code that is valued."""
    transport = _RecordingMt5Transport(account=_account(currency="USD"))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows, "a USD account must still produce its holdings row"
    assert warning is None or "currency" not in warning.lower()
    assert "quantity_unit" not in rows[0], (
        "a USD row is byte-identical to before 164.6.6.2.1: no quantity_unit key"
    )


# ---------------------------------------------------------------------------
# 164.6.6.2.1 / D-17, D-09 -- a BTC account is priced at the stored close of the
# latest COMPLETED UTC day, or left out by name. The clock is frozen at
# 2026-10-09 12:00Z, so the latest completed day is 2026-10-08.
# ---------------------------------------------------------------------------
def _freeze_clock_and_closes(
    monkeypatch, closes: dict[str, float] | None | BaseException
):
    """Freeze the module clock seam and patch the closes reader the price registry
    reaches (``services.benchmark.read_btc_closes``, see the conftest fixture).
    ``None`` is a SUCCESSFUL read with no usable close stored; an exception INSTANCE
    is a read that failed (SFH-01)."""
    from datetime import datetime, timezone

    import pandas as pd

    from services import benchmark

    monkeypatch.setattr(
        ap, "_utc_now", lambda: datetime(2026, 10, 9, 12, 0, tzinfo=timezone.utc)
    )
    series = (
        None
        if closes is None or isinstance(closes, BaseException)
        else pd.Series(
            list(closes.values()), index=pd.DatetimeIndex(list(closes.keys()))
        )
    )

    async def _fake_closes():
        if isinstance(closes, BaseException):
            raise closes
        return series

    monkeypatch.setattr(benchmark, "read_btc_closes", _fake_closes)


@pytest.mark.asyncio
async def test_mt5_poll_prices_a_btc_account_at_the_latest_completed_close(
    mt5_enabled, monkeypatch
):
    """0.4213 BTC at the 2026-10-08 close of 61950.00 is 26099.535
    (0.4213 x 61950.00 = 24780 + 1319.535). The row carries the NATIVE quantity,
    its unit, the close as the mark and the USD value; a BTC amount must never be
    counted as dollars in AUM (T-24)."""
    _freeze_clock_and_closes(monkeypatch, {"2026-10-07": 60000.0, "2026-10-08": 61950.0})
    transport = _RecordingMt5Transport(
        account=_account(currency="BTC", equity=0.4213, balance=0.4)
    )

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    row = rows[0]
    assert row["symbol"] == f"ACCOUNT-{API_KEY_ID[:8]}"
    assert row["quantity"] == pytest.approx(0.4213, abs=1e-12)
    assert row["quantity_unit"] == "BTC"
    assert row["mark_price"] == pytest.approx(61950.0, abs=1e-9)
    assert row["value_usd"] == pytest.approx(26099.535, abs=1e-9)
    assert row["entry_price"] is None
    assert row["raw_payload"] == {
        "currency": "BTC",
        "equity": 0.4213,
        "balance": 0.4,
        "credit": None,
    }


@pytest.mark.asyncio
async def test_mt5_poll_leaves_out_a_btc_account_whose_day_has_no_close(
    mt5_enabled, monkeypatch
):
    """An older close is present, the completed day's is not: no row, and the
    named end-user note. Never the older close, never 0 (D-17, D-09)."""
    _freeze_clock_and_closes(monkeypatch, {"2026-10-07": 60000.0})
    transport = _RecordingMt5Transport(account=_account(currency="BTC", equity=0.4213))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == "No BTC close stored for Oct 8 yet; left out of holdings."
    assert warning == ap.MT5_NATIVE_UNPRICED_NOTE.format(day="Oct 8")
    assert len(warning) <= 60


@pytest.mark.asyncio
async def test_mt5_poll_marks_the_unpriced_note_so_the_handler_need_not_read_its_text(
    mt5_enabled, monkeypatch
):
    """CR-01. The poll handler flags the poll's audit event ``native_unpriced`` so the
    dashboard stops counting the key's earlier row. It must decide that from the TYPE of
    the warning, never by matching the copy: copy is end-user text and gets reworded.
    The other warnings of a native account (a floored non-positive equity, with its row
    written) are NOT that case."""
    _freeze_clock_and_closes(monkeypatch, {"2026-10-07": 60000.0})
    unpriced = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account(currency="BTC", equity=0.4213))),
        API_KEY_ID,
    )
    assert isinstance(unpriced[1], ap.NativeUnpricedNote)

    _freeze_clock_and_closes(monkeypatch, {"2026-10-08": 61950.0})
    floored_rows, floored_note = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account(currency="BTC", equity=-0.05))),
        API_KEY_ID,
    )
    assert floored_rows and floored_note == MT5_NON_POSITIVE_EQUITY_NOTE
    assert not isinstance(floored_note, ap.NativeUnpricedNote)

    skipped_rows, skipped_note = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account(currency="EURR"))),
        API_KEY_ID,
    )
    assert skipped_rows == []
    assert not isinstance(skipped_note, ap.NativeUnpricedNote)


@pytest.mark.asyncio
async def test_mt5_poll_closes_outage_is_a_retry_naming_the_read_not_a_missing_close(
    mt5_enabled, monkeypatch, caplog
):
    """SFH-01. A closes READ that failed is not "no close stored for Oct 8": the close
    may well be there. Telling the allocator the account was left out for a missing
    close names a cause nobody checked (and, through CR-01, would tell the readers to
    drop the key's row). It is a transient failure naming the read; the poll retries.
    ``None`` from a SUCCESSFUL read stays the honest "no close stored" (test above)."""
    from services.allocator_positions import (
        MT5_BTC_CLOSES_UNREADABLE_NOTE,
        AllocatorHoldingsSyncTransientError,
    )
    from services.benchmark import BtcClosesReadError

    _freeze_clock_and_closes(monkeypatch, BtcClosesReadError("benchmark read failed"))
    transport = _RecordingMt5Transport(account=_account(currency="BTC", equity=0.4213))

    with pytest.raises(AllocatorHoldingsSyncTransientError) as err:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(err.value) == MT5_BTC_CLOSES_UNREADABLE_NOTE
    assert not isinstance(str(err.value), ap.NativeUnpricedNote)
    assert "left out" not in str(err.value) and "stored for" not in str(err.value)
    assert len(MT5_BTC_CLOSES_UNREADABLE_NOTE) <= 60
    assert "BTC" in MT5_BTC_CLOSES_UNREADABLE_NOTE


@pytest.mark.asyncio
async def test_mt5_poll_closes_outage_does_not_touch_a_usd_account(mt5_enabled, monkeypatch):
    """A USD account never reads the closes (D-04): an outage cannot fail its poll."""
    from services.benchmark import BtcClosesReadError

    _freeze_clock_and_closes(monkeypatch, BtcClosesReadError("benchmark read failed"))
    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(_RecordingMt5Transport(account=_account(currency="USD"))), API_KEY_ID
    )
    assert rows and "quantity_unit" not in rows[0]


@pytest.mark.asyncio
async def test_mt5_poll_unpriced_note_fits_its_sixty_character_budget_at_the_longest_day():
    """UI-SPEC F: at most 60 characters. 'Sep 30' is the longest day label."""
    assert len(ap.MT5_NATIVE_UNPRICED_NOTE.format(day="Sep 30")) <= 60


@pytest.mark.asyncio
async def test_mt5_poll_leaves_out_a_btc_account_with_no_price_source(
    mt5_enabled, monkeypatch
):
    _freeze_clock_and_closes(monkeypatch, None)
    transport = _RecordingMt5Transport(account=_account(currency="BTC", equity=0.4213))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == ap.MT5_NATIVE_UNPRICED_NOTE.format(day="Oct 8")


@pytest.mark.asyncio
async def test_mt5_poll_floors_a_negative_btc_equity_at_zero_with_the_existing_note(
    mt5_enabled, monkeypatch
):
    """The WR-01 floor and its note hold for a native unit too; the reported
    equity stays in raw_payload (a blow-up must stay distinguishable)."""
    _freeze_clock_and_closes(monkeypatch, {"2026-10-08": 61950.0})
    transport = _RecordingMt5Transport(account=_account(currency="BTC", equity=-0.05))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning == MT5_NON_POSITIVE_EQUITY_NOTE
    assert len(rows) == 1
    assert rows[0]["quantity"] == 0.0
    assert rows[0]["value_usd"] == 0.0
    assert rows[0]["quantity_unit"] == "BTC"
    assert rows[0]["raw_payload"]["equity"] == -0.05


@pytest.mark.asyncio
async def test_mt5_poll_still_skips_an_unsupported_code_with_a_native_price_source(
    mt5_enabled, monkeypatch
):
    """GBP and ETH are not native units: skipped by name even when closes exist."""
    _freeze_clock_and_closes(monkeypatch, {"2026-10-08": 61950.0})
    for code in ("GBP", "ETH"):
        transport = _RecordingMt5Transport(account=_account(currency=code))
        rows, warning = await fetch_allocator_holdings(
            "mt5", _session(transport), API_KEY_ID
        )
        assert rows == []
        assert warning == MT5_NON_USD_NOTE.format(ccy=code)


# ---------------------------------------------------------------------------
# 291 plan 08 (FX-02, FX-03, A-4) -- a EUR account is valued at the ECB rate the
# read rule gives the latest completed UTC day. The clock is frozen at
# 2026-12-21 01:00Z (Monday), so that day is Sunday the 20th and its rate is
# Friday the 18th's fixing.
# ---------------------------------------------------------------------------
def _arrange_eur_poll(monkeypatch, rates):
    """``rates`` is what ``read_eur_rates`` answers, or the exception it raises. Returns
    (the rate reader, the BTC reader). The BTC reader holds a close for the same day,
    so a EUR account priced at it would produce a figure rather than a skip."""
    from datetime import datetime, timezone

    import pandas as pd

    from services import benchmark, native_price_sources

    monkeypatch.setattr(
        ap, "_utc_now", lambda: datetime(2026, 12, 21, 1, 0, tzinfo=timezone.utc)
    )
    rate_reader = (
        AsyncMock(side_effect=rates)
        if isinstance(rates, BaseException)
        else AsyncMock(return_value=rates)
    )
    monkeypatch.setattr(native_price_sources, "read_eur_rates", rate_reader)
    btc_reader = AsyncMock(
        return_value=pd.Series([61950.0], index=pd.DatetimeIndex(["2026-12-20"]))
    )
    monkeypatch.setattr(benchmark, "read_btc_closes", btc_reader)
    return rate_reader, btc_reader


@pytest.mark.asyncio
async def test_mt5_poll_values_a_eur_account_at_the_ecb_rate(mt5_enabled, monkeypatch):
    """EUR 400,000 at USD 1.0842 per euro is 433,680.00 (the inverted rate would give
    368,935.62). ``ACCOUNT_EQUITY`` is "in the deposit currency" (MQL5
    AccountInfoDouble), so the quantity is a number of euros. The row carries the
    fixing's own date, never the valuation day."""
    rate_reader, btc_reader = _arrange_eur_poll(
        monkeypatch, {date(2026, 12, 20): FxRate(1.0842, date(2026, 12, 18))}
    )
    transport = _RecordingMt5Transport(
        account=_account(currency="EUR", equity=400000.0, balance=390000.0)
    )

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    row = rows[0]
    assert (btc_reader.await_count, row["mark_price"]) == (0, 1.0842)
    rate_reader.assert_awaited_once_with(date(2026, 12, 20), date(2026, 12, 20))
    assert row["quantity"] == 400000.0
    assert row["quantity_unit"] == "EUR"
    assert row["value_usd"] == pytest.approx(433680.0, abs=1e-6)
    assert row["raw_payload"] == {
        "currency": "EUR",
        "equity": 400000.0,
        "balance": 390000.0,
        "credit": None,
        "price_basis": {"unit": "EUR", "rate": 1.0842, "fixing_day": "2026-12-18"},
    }


@pytest.mark.asyncio
async def test_mt5_poll_eur_without_a_fixing_is_left_out_by_name(
    mt5_enabled, monkeypatch
):
    """No ECB fixing from Dec 16 to Dec 20, the carry window of the 20th: no row, and a
    note naming that window in euro words, never the BTC one. Typed
    ``NativeUnpricedNote`` so the handler records the unpriced day (CR-01)."""
    _, btc_reader = _arrange_eur_poll(monkeypatch, {date(2026, 12, 20): None})
    transport = _RecordingMt5Transport(account=_account(currency="EUR", equity=400000.0))

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert rows == []
    assert warning == "No ECB fixing from Dec 16 to Dec 20; left out of holdings."
    assert isinstance(warning, ap.NativeUnpricedNote)
    btc_reader.assert_not_awaited()


def test_mt5_eur_unpriced_note_fits_sixty_characters():
    """UI-SPEC census row 8: at most 60 characters. Two-digit days at both ends are the
    longest rendering, inside a month or across a month boundary."""
    for i, month in enumerate(ap._MONTH_ABBR):
        previous = ap._MONTH_ABBR[i - 1]
        for start, day in (
            (f"{month} 26", f"{month} 30"),
            (f"{previous} 26", f"{month} 2"),
        ):
            note = ap.MT5_EUR_NATIVE_UNPRICED_NOTE.format(start=start, day=day)
            assert len(note) <= 60, note


@pytest.mark.asyncio
async def test_mt5_poll_eur_read_failure_retries(mt5_enabled, monkeypatch):
    """A rate READ that failed is not "no fixing stored": the fixing may well be there.
    It retries under the EUR rates note and is never told as a missing fixing."""
    _arrange_eur_poll(
        monkeypatch, FxFixingsReadError("benchmark_prices EUR read raised TimeoutError")
    )
    transport = _RecordingMt5Transport(account=_account(currency="EUR", equity=400000.0))

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as err:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(err.value) == ap.EUR_RATES_UNREADABLE_NOTE


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_ccy", [None, "", "   "])
async def test_mt5_absent_currency_is_transient_not_an_fx_support_gap(
    mt5_enabled, bad_ccy, caplog
):
    """151 specialist F-2 — an account_info payload that reports NO currency is
    PAYLOAD DEGRADATION, not a product FX limitation.

    The same payload is treated as transient when `equity` is missing (a
    terminal/transport condition that a retry heals). Pre-fix a missing
    `currency` instead produced the user-visible copy "MT5 account currency is
    unknown — USD conversion isn't supported yet", which:
      - blames the wrong thing and implies no retry will ever help, and
      - stamped `complete_with_warnings` (a HEALTHY-looking sync state) while
        the account silently contributed $0 to AUM.

    [A3] still holds and is in fact STRONGER: a transient emits no row at all,
    so an unknown denomination is still never read as USD.

    Falsify: restore the `return ([], MT5_NON_USD_NOTE.format(ccy="unknown"))`
    arm for the blank case and this goes red on the raise.
    """
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        MT5_UNREACHABLE_NOTE,
    )

    transport = _RecordingMt5Transport(account=_account(currency=bad_ccy))

    with caplog.at_level(logging.WARNING):
        with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
            await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    # Retryable, and the copy names the terminal — not an FX gap.
    assert str(excinfo.value) == MT5_UNREACHABLE_NOTE
    # Ops-visible: pre-fix BOTH currency arms were the only refusals in this
    # function with no logger call at all, so a fleet-wide gateway regression
    # dropping the field would have shown zero log/Sentry signal.
    assert any(
        "reported no currency" in r.getMessage() for r in caplog.records
    ), "the absent-currency refusal must be logged"


@pytest.mark.asyncio
async def test_mt5_currency_is_never_echoed_raw_into_user_copy(
    mt5_enabled, caplog
):
    """The currency string is TERMINAL-controlled text landing in a column the
    browser renders verbatim. Only a plain currency code may be echoed; any
    other shape renders as "unknown" (T-151-05 / ASVS V7).

    F-2 boundary: a PRESENT-but-unparseable currency keeps the honest SKIP (the
    terminal did report a denomination, we simply cannot parse it) — only an
    ABSENT/blank field routes to the transient arm above. It now also logs."""
    from services.allocator_positions import MT5_NON_USD_NOTE

    hostile = "<script>alert(1)</script>"
    transport = _RecordingMt5Transport(account=_account(currency=hostile))

    with caplog.at_level(logging.WARNING):
        rows, warning = await fetch_allocator_holdings(
            "mt5", _session(transport), API_KEY_ID
        )

    assert rows == []
    assert warning == MT5_NON_USD_NOTE.format(ccy="unknown")
    assert hostile not in (warning or "")
    # The diagnostic is bounded and must not dump the whole hostile string.
    assert any("not a bare" in r.getMessage() for r in caplog.records)
    assert not any(hostile in r.getMessage() for r in caplog.records)


# ---------------------------------------------------------------------------
# Test 9 — a hung read is bounded, restarts the terminal, and RETRIES
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_read_timeout_restarts_and_raises_transient(
    mt5_enabled, monkeypatch
):
    """WEDGE-01 / MT5CONC-01 class: a blocked Wine pipe will not self-unblock,
    so the read is wall-clock bounded, the terminal is ACTIVELY (and boundedly)
    restarted, and the failure is a RETRYABLE transient carrying human copy —
    never an unbounded wedge of the sequential worker, never str(exc)."""
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        MT5_UNREACHABLE_NOTE,
    )

    restarts: list[object] = []
    # R2/WR-01 — capture the PREFIX PRODUCTION PASSES, not merely that the keyword
    # is accepted. Every double in this file takes `log_prefix` WITH A DEFAULT, so a
    # wrong production value was invisible to all of them: round 1 shipped an
    # INVENTED `refresh_allocator_positions` — a job kind that exists nowhere in the
    # tree — into the one log line whose whole purpose is naming the job correctly
    # during a wedged-terminal triage.
    restart_prefixes: list[str] = []

    async def _fake_restart(client, *, log_prefix="derive_broker_dailies"):
        restarts.append(client)
        restart_prefixes.append(log_prefix)

    monkeypatch.setattr(ap, "_MT5_DERIVE_READ_TIMEOUT_S", 0.05)
    # Phase 307: a hang inside a round trip is waited for up to rpyc's own limit; zero
    # it, so this one has outlived that limit and is the wedge the restart is for.
    monkeypatch.setattr("services.mt5_concurrency._MT5_REQUEST_TIMEOUT_S", 0.0)
    monkeypatch.setattr(ap, "_mt5_bounded_restart", _fake_restart)

    transport = _RecordingMt5Transport(
        account=_account(), on_account_info=lambda: time.sleep(0.6)
    )

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(excinfo.value) == MT5_UNREACHABLE_NOTE
    assert restarts, "a timed-out read must actively restart the terminal"
    # ⛔ R2/WR-01 — the prefix must be THIS job's real dispatcher kind: the string
    # `job_worker`'s dispatch branch matches on, and the one the ~10 sibling
    # `logger.warning` calls in this function already use. A literal naming no real
    # job sends incident triage to the wrong handler, which is the very defect the
    # `log_prefix` parameter was added to remove.
    assert restart_prefixes == ["poll_allocator_positions"], restart_prefixes


# ---------------------------------------------------------------------------
# Test 10 — the holdings branch uses the ONE terminal-lock registry
# ---------------------------------------------------------------------------
def test_mt5_holdings_branch_shares_the_one_terminal_lock_registry():
    """THE binding trap (151-RESEARCH Pitfall 2): a private
    ``_TERMINAL_LOCKS = {}`` in allocator_positions hands out a perfectly
    functional Lock, so any "it locked" assertion stays green while the derive
    and holdings arms hold DIFFERENT locks against the same Wine terminal. The
    only oracle that bites is OBJECT IDENTITY."""
    from services import job_worker as jw
    from services import mt5_concurrency

    assert ap._mt5_terminal_lock_for is mt5_concurrency._mt5_terminal_lock_for
    assert ap._mt5_terminal_lock_for is jw._mt5_terminal_lock_for

    lock = ap._mt5_terminal_lock_for("h:1")
    assert lock is mt5_concurrency._mt5_terminal_lock_for("h:1")
    assert lock is jw._mt5_terminal_lock_for("h:1")


@pytest.mark.asyncio
async def test_mt5_holdings_read_contends_on_the_shared_terminal_lock(mt5_enabled):
    """Identity of the helper is necessary but not sufficient — the branch must
    actually ACQUIRE the lock around its terminal IPC. Hold the shared lock for
    this terminal and the holdings read must BLOCK. Under a duplicate registry
    (or an unlocked read) it would sail straight through."""
    from services import mt5_concurrency

    transport = _RecordingMt5Transport(account=_account())
    held = mt5_concurrency._mt5_terminal_lock_for("h:1")

    async with held:
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(
                fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID),
                timeout=0.25,
            )

    assert transport.calls == [], (
        "the read must wait for the terminal lock before any IPC; observed "
        f"{transport.calls}"
    )


# ---------------------------------------------------------------------------
# Test 10b — WIZFORM-ABANDON / D-36 / ABANDON-05: the holdings RELEASE advances
# the terminal epoch. `allocator_positions.py:656` is the call site the author of
# the "the lease is the ONE release point" claim did NOT have in mind, which is
# exactly why it is pinned here and not left to the derive-path assertion.
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_holdings_release_bumps_the_terminal_epoch_exactly_once(
    mt5_enabled,
):
    """EXACT delta, hand-typed. The holdings read takes the terminal lease exactly
    ONCE (the currency gate / row build below it is pure computation and stays
    outside), so the epoch must advance by exactly 1.

    "It changed" would be green under a DOUBLE bump, and a double bump fences a
    successor that legitimately holds the terminal. 0 means the acquisition went
    back to the raw ``asyncio.Lock``, which has no release hook to bump from —
    silently disarming the abandoned-session fence on this path while every
    lock-identity and lock-contention assertion above stayed green.
    """
    from services.mt5_client import _mt5_epoch_for

    transport = _RecordingMt5Transport(account=_account())
    session = _session(transport)
    # The SHIPPED property, never a retyped "host:port": a drifted literal would
    # measure an unrelated registry slot and read 0 → 0 forever.
    key = session.client.terminal_key
    before = _mt5_epoch_for(key)

    rows, warning = await fetch_allocator_holdings("mt5", session, API_KEY_ID)

    # The read really happened — a skipped/gated read would "prove" the delta by
    # never taking the lease at all.
    assert warning is None
    assert len(rows) == 1
    assert "account_info" in transport.calls

    assert _mt5_epoch_for(key) - before == 1, (
        f"the holdings read's terminal release must advance the epoch by EXACTLY "
        f"1 (one lease hold); got {_mt5_epoch_for(key) - before} for key={key!r}"
    )


# ---------------------------------------------------------------------------
# Test 11 — the login bracket: never a wrong-account equity row
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_mt5_login_mismatch_never_emits_a_wrong_account_row(
    mt5_enabled, monkeypatch
):
    """T-151-09 / MT5CONC-02: the live terminal presenting a DIFFERENT account
    than the connected key is a mis-routed/stale-terminal infra fault. The
    equity read must be REFUSED (no row at all — a wrong-account figure inside
    a user's AUM is data corruption), the terminal restarted, and the job
    retried with human copy."""
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        MT5_UNREACHABLE_NOTE,
    )

    restarts: list[object] = []

    async def _fake_restart(client, *, log_prefix="derive_broker_dailies"):
        restarts.append(client)

    monkeypatch.setattr(ap, "_mt5_bounded_restart", _fake_restart)
    transport = _RecordingMt5Transport(account=_account(login=999_999))

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(excinfo.value) == MT5_UNREACHABLE_NOTE
    assert restarts, "a mis-routed terminal must be restarted"
    for banned in BANNED_INTERNALS:
        assert banned not in str(excinfo.value)


@pytest.mark.asyncio
async def test_mt5_missing_login_field_fails_loud(mt5_enabled, monkeypatch):
    """A MISSING ``login`` field must FAIL LOUD, never default-match. ``info.get``
    returning None compared against an int login is the exact silent
    default-match this guard exists to prevent."""
    from services.allocator_positions import AllocatorHoldingsSyncTransientError

    async def _fake_restart(client, *, log_prefix="derive_broker_dailies"):
        return None

    monkeypatch.setattr(ap, "_mt5_bounded_restart", _fake_restart)
    account = _account()
    del account["login"]
    transport = _RecordingMt5Transport(account=account)

    with pytest.raises(AllocatorHoldingsSyncTransientError):
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)


# ---------------------------------------------------------------------------
# Poisoned / missing equity — refuse the anchor
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        {"equity": float("nan")},
        {"equity": float("inf")},
        {"equity": "not-a-number"},
    ],
)
async def test_mt5_poisoned_equity_is_refused(mt5_enabled, monkeypatch, overrides):
    """A NaN/Inf/garbage equity would sail past every downstream denominator
    guard as a silently poisoned AUM figure. Refuse it — no row."""
    from services.allocator_positions import AllocatorHoldingsSyncTransientError

    async def _fake_restart(client, *, log_prefix="derive_broker_dailies"):
        return None

    monkeypatch.setattr(ap, "_mt5_bounded_restart", _fake_restart)
    transport = _RecordingMt5Transport(account=_account(**overrides))

    with pytest.raises(AllocatorHoldingsSyncTransientError):
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)


# ---------------------------------------------------------------------------
# WIZFORM-ABANDON / D-40 — the refusal's CLASSIFICATION on the HOLDINGS path
#
# WHY this matters (Rule 9). `Mt5SessionAbandoned` is a plain `Exception` (D-42),
# so it matches none of this branch's three existing arms. Escaping them it would
# leave `fetch_allocator_holdings` as a raw exception type the caller's dedicated
# `AllocatorHoldingsSyncTransientError` arm cannot see — which is how a fault
# whose user copy is a FIXED constant turns into `str(exc)` leaking Python
# internals into an allocator's `sync_error` column (the very class
# `test_user_visible_copy_never_leaks_python_internals` guards).
# ---------------------------------------------------------------------------


class _EpochBumpingTransport(_RecordingMt5Transport):
    """The ONE shared Wine terminal, whose `login()` advances the terminal
    generation — i.e. the lease this session began under releases mid-read.

    Bumping from INSIDE the transport is what makes the next session touch be
    refused by the SHIPPED `_assert_live` rather than by a hand-thrown stand-in,
    so the test proves the refusal can actually ARRIVE at this arm.
    """

    def __init__(self, *, account: dict, terminal_key: str) -> None:
        super().__init__(account=account)
        self._terminal_key = terminal_key

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        out = super().login(login, password=password, server=server, timeout=timeout)
        from services.mt5_client import bump_mt5_terminal_epoch

        # The SHIPPED release hook — the same call `mt5_terminal_lease`'s finally
        # makes. Never a hand-poked registry entry.
        bump_mt5_terminal_epoch(self._terminal_key)
        return out


@pytest.mark.asyncio
async def test_mt5_abandoned_session_raises_the_transient_with_the_fixed_copy(
    mt5_enabled, monkeypatch
):
    """⭐ The D-40 holdings arm, driven by the SHIPPED fence.

    The oracles are the TYPE and the `str()` — the user-copy contract every
    sibling arm on this branch already satisfies — plus the CHAIN, so an operator
    reading the traceback still sees what actually happened. The internal text
    never reaches the user; only the fixed constant does.
    """
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        MT5_UNREACHABLE_NOTE,
    )
    from services.mt5_client import Mt5SessionAbandoned

    restarts: list[object] = []

    async def _spy_restart(client, *, log_prefix="derive_broker_dailies"):
        restarts.append(client)

    monkeypatch.setattr(ap, "_mt5_bounded_restart", _spy_restart)
    # "h:1" is what `_session`'s Mt5Client("h", 1, ...) produces; the assertion
    # below derives it from the shipped property so a drifted literal cannot make
    # this case vacuous by bumping an unrelated registry slot.
    transport = _EpochBumpingTransport(account=_account(), terminal_key="h:1")
    session = _session(transport)
    assert session.client.terminal_key == "h:1"

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await fetch_allocator_holdings("mt5", session, API_KEY_ID)

    # The fence really fired: login ran and `account_info` never reached the
    # terminal.
    assert transport.calls == ["initialize", "login"], (
        f"the fence did not refuse account_info; calls={transport.calls!r}"
    )
    # The user-copy contract: the FIXED constant, never str(exc).
    assert str(excinfo.value) == MT5_UNREACHABLE_NOTE
    # Chained, so the operator-side cause survives in the traceback.
    assert isinstance(excinfo.value.__cause__, Mt5SessionAbandoned)
    # ⛔ No self-harm: a fence refusal means the terminal was handed on, so
    # restarting it would land on the NEXT holder's session.
    assert restarts == [], (
        "the refusal arm restarted a terminal that now belongs to someone else"
    )


# ===========================================================================
# 151-04 Task 1 — the sFOX balance branch (AUM-05)
# ===========================================================================


class _SpecConstrainedSfoxClient:
    """A `SfoxClient` double exposing ONLY the four read methods it really has.

    Spec-constrained by CONSTRUCTION: `__getattr__` fails loud on anything
    else, so a branch that reached for `fetch_balance` (the sFOX shape of the
    MT5 PROD defect) raises HERE with a readable message instead of quietly
    working against a synthesizing mock. `get_balances` is the CONTEXT-locked
    read; the other three exist so the double's shape matches the real facade
    and a future branch calling one of them is visible in `calls`.
    """

    def __init__(
        self,
        *,
        balances: list[dict[str, object]] | None = None,
        raises: BaseException | None = None,
        delay_s: float = 0.0,
    ) -> None:
        self._balances = list(balances or [])
        self._raises = raises
        self._delay_s = delay_s
        self.calls: list[str] = []

    async def get_balances(self) -> list[dict[str, object]]:
        self.calls.append("get_balances")
        if self._delay_s:
            await asyncio.sleep(self._delay_s)
        if self._raises is not None:
            raise self._raises
        return list(self._balances)

    async def get_transactions(self, *args: object, **kwargs: object) -> list:
        self.calls.append("get_transactions")
        return []

    async def get_trades(self, *args: object, **kwargs: object) -> list:
        self.calls.append("get_trades")
        return []

    async def get_balance_history(self, *args: object, **kwargs: object) -> list:
        self.calls.append("get_balance_history")
        return []

    def __getattr__(self, name: str) -> object:
        raise AssertionError(
            f"the sFOX branch must only use the read facade; touched {name!r}"
        )


@pytest.fixture
def sfox_enabled(monkeypatch):
    """SFOX_ENABLED is fail-closed and read per-call; turn it ON explicitly."""
    monkeypatch.setenv("SFOX_ENABLED", "true")


# ---------------------------------------------------------------------------
# Test 12 — USD + stablecoins contribute at 1.0; everything else skips HONESTLY
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_stablecoin_rows_contribute_and_the_rest_skip_honestly(
    sfox_enabled,
):
    """sFOX's `get_balances` returns per-asset STRING quantities with NO USD
    valuation field, and the GET-only facade has no ticker endpoint — so a
    non-stable asset CANNOT be priced here without inventing a rate. USD and
    stablecoins mark at 1.0 (the ccxt spot path's own convention); every other
    asset is skipped and NAMED, never valued at a made-up number."""
    from services.allocator_positions import SFOX_UNPRICED_ASSETS_NOTE

    client = _SpecConstrainedSfoxClient(
        balances=[
            {"currency": "usd", "balance": "1000.5"},
            {"currency": "USDC", "balance": "250"},
            {"currency": "btc", "balance": "0.5"},
        ]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert len(rows) == 2, f"only the priceable assets may contribute: {rows}"
    by_symbol = {r["symbol"]: r for r in rows}
    assert set(by_symbol) == {"USD", "USDC"}

    # ECONOMIC ORACLE (hand literals): a cash-equivalent row's USD value IS its
    # quantity at a mark of exactly 1.0 — never recomputed from the impl.
    assert by_symbol["USD"]["quantity"] == 1000.50
    assert by_symbol["USD"]["value_usd"] == 1000.50
    assert by_symbol["USDC"]["quantity"] == 250.00
    assert by_symbol["USDC"]["value_usd"] == 250.00

    for row in rows:
        assert row["venue"] == "sfox"
        assert row["mark_price"] == 1.0
        assert row["holding_type"] == "spot"
        assert row["side"] == "flat"
        assert row["entry_price"] is None
        assert row["unrealized_pnl_usd"] is None
        assert row["cost_basis_usd"] is None
        assert re.fullmatch(r"[A-Za-z0-9_-]+", str(row["symbol"])), (
            "symbol must satisfy the commit route's HOLDING_REF_RE alphabet"
        )

    assert warning == (
        "sFOX balances in BTC can't be valued in USD yet — those balances "
        "were skipped."
    )
    assert warning == SFOX_UNPRICED_ASSETS_NOTE.format(assets="BTC")
    assert client.calls == ["get_balances"], (
        f"the CONTEXT-locked read is get_balances and nothing else: {client.calls}"
    )


# ---------------------------------------------------------------------------
# Test 12b (151 review WR-03) — the unpriced enumeration is BOUNDED
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_unpriced_note_names_a_handful_and_counts_the_rest(sfox_enabled):
    """`api_keys.sync_error` is rendered VERBATIM by AllocatorSyncStatus.

    Pre-fix the note joined EVERY unpriced asset code the venue returned, and
    those codes are venue-controlled text: a 60-asset book produced a wall of
    tickers in a column meant for one sentence (and, with the write site's
    missing length cap, a multi-kilobyte row — a storage-poison surface for a
    misbehaving upstream). The honest shape names a few and COUNTS the rest, so
    the allocator still learns the true scale of what was skipped.
    """
    codes = [f"AST{i:02d}" for i in range(60)]
    client = _SpecConstrainedSfoxClient(
        balances=(
            [{"currency": "USD", "balance": "100"}]
            + [{"currency": c, "balance": "1"} for c in codes]
        )
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    # The priceable side is untouched by the copy bound.
    assert [r["symbol"] for r in rows] == ["USD"]
    assert warning is not None
    # HAND-WRITTEN oracle (never recomputed from the impl): the six
    # alphabetically-first codes, then the count of the remaining 54.
    assert warning == (
        "sFOX balances in AST00, AST01, AST02, AST03, AST04, AST05 and 54 more "
        "can't be valued in USD yet — those balances were skipped."
    )
    # The bound is what makes the column safe regardless of book size.
    assert len(warning) < 200, f"unbounded venue text in user copy: {warning!r}"


@pytest.mark.asyncio
async def test_sfox_unpriced_note_below_the_bound_still_names_every_asset(
    sfox_enabled,
):
    """Control arm: a small book is named IN FULL with no 'and N more' tail, so
    the bound cannot degenerate into 'the copy never tells you what was
    skipped'."""
    client = _SpecConstrainedSfoxClient(
        balances=[
            {"currency": "USD", "balance": "100"},
            {"currency": "BTC", "balance": "1"},
            {"currency": "ETH", "balance": "2"},
        ]
    )

    _rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert warning == SFOX_UNPRICED_ASSETS_NOTE.format(assets="BTC, ETH")
    assert "more" not in warning


# ---------------------------------------------------------------------------
# Test 13 — an all-priceable book warns about nothing
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_all_priceable_book_has_no_warning(sfox_enabled):
    """A warning is a USER-VISIBLE stamp (`complete_with_warnings` +
    `api_keys.sync_error`). A fully-valued book must produce NONE — otherwise
    the channel cries wolf and the honest skip stops meaning anything."""
    client = _SpecConstrainedSfoxClient(
        balances=[
            {"currency": "USD", "balance": "10"},
            {"currency": "USDT", "balance": "20"},
        ]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert warning is None
    assert sorted(r["symbol"] for r in rows) == ["USD", "USDT"]
    assert sum(r["value_usd"] for r in rows) == 30.0


# ---------------------------------------------------------------------------
# Test 14 — kill-switch parity with the MT5 arm: zero API traffic while dark
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_kill_switch_skips_without_touching_the_api(monkeypatch):
    """`SFOX_ENABLED` is fail-closed and gates BEFORE any network call, exactly
    as the MT5 arm gates before any terminal IPC — so the go-live flip is the
    ONLY thing that can put live sFOX traffic on this path."""
    from services.closed_sets import SFOX_DISABLED_DETAIL

    monkeypatch.delenv("SFOX_ENABLED", raising=False)
    client = _SpecConstrainedSfoxClient(
        balances=[{"currency": "USD", "balance": "10"}]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert rows == []
    assert warning == SFOX_DISABLED_DETAIL
    assert client.calls == [], (
        f"the kill switch must gate BEFORE any sFOX request; observed {client.calls}"
    )


# ---------------------------------------------------------------------------
# Test 15 — a transport failure is human copy + a RETRY, never str(exc)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_fetch_failure_raises_transient_human_copy(sfox_enabled):
    """`SfoxApiError` carries an upstream, scrubbed-but-INTERNAL detail. Only
    the fixed copy constant may reach `api_keys.sync_error`; the upstream text
    reaches the log and the exception chain (T-151-10 / ASVS V7)."""
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        SFOX_FETCH_FAILED_NOTE,
    )
    from services.sfox_client import SfoxApiError

    upstream = SfoxApiError(503, "upstream said SfoxClient.fetch_balance blew up")
    client = _SpecConstrainedSfoxClient(raises=upstream)

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert str(excinfo.value) == SFOX_FETCH_FAILED_NOTE
    for banned in BANNED_INTERNALS:
        assert banned not in str(excinfo.value)
    assert excinfo.value.__cause__ is upstream, (
        "the upstream detail must survive in the chain for logs/Sentry"
    )


# ---------------------------------------------------------------------------
# Test 16 — an empty book is not an error
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_empty_book_is_not_an_error(sfox_enabled):
    """A funded-but-emptied sFOX account legitimately holds nothing. Zero rows
    with no warning is the truthful answer — an error here would stamp a red
    sync status on a perfectly healthy key."""
    client = _SpecConstrainedSfoxClient(balances=[])

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert rows == []
    assert warning is None


# ---------------------------------------------------------------------------
# Rule-2 additions: hostile/zero/garbage rows (T-151-10 / T-151-11)
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_sfox_asset_code_is_never_echoed_raw_into_user_copy(sfox_enabled):
    """The currency code is VENUE-controlled text landing in a column the
    browser renders verbatim. Only a plain code may be echoed; anything else
    is named "unknown" (T-151-10 / ASVS V7) — the same allow-list posture the
    MT5 currency gate takes."""
    from services.allocator_positions import SFOX_UNPRICED_ASSETS_NOTE

    hostile = "<script>alert(1)</script>"
    client = _SpecConstrainedSfoxClient(
        balances=[{"currency": hostile, "balance": "5"}]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert rows == [], "an unidentifiable asset must contribute NO row"
    assert warning == SFOX_UNPRICED_ASSETS_NOTE.format(assets="unknown")
    assert hostile not in (warning or "")


@pytest.mark.asyncio
async def test_sfox_zero_balances_are_skipped_and_never_named(sfox_enabled):
    """A zero balance is not skipped MONEY — naming it in the warning would
    tell the user their BTC was dropped when they hold no BTC."""
    client = _SpecConstrainedSfoxClient(
        balances=[
            {"currency": "USD", "balance": "100"},
            {"currency": "USD", "balance": "0"},
            {"currency": "BTC", "balance": "0"},
            {"currency": "ETH", "balance": "0.0"},
        ]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert [r["symbol"] for r in rows] == ["USD"]
    assert rows[0]["value_usd"] == 100.0
    assert warning is None, (
        f"zero-balance assets are not skipped money; got {warning!r}"
    )


@pytest.mark.asyncio
async def test_sfox_unparseable_balance_is_skipped_not_valued(sfox_enabled):
    """[A3] no-invented-data: a null/NaN/garbage quantity has no honest USD
    value. It is skipped and NAMED (degrading the one asset) rather than
    coerced to 0.0 — a fabricated zero inside an AUM total — and rather than
    failing the whole key, which would drop the rest of a healthy book."""
    from services.allocator_positions import SFOX_UNPRICED_ASSETS_NOTE

    client = _SpecConstrainedSfoxClient(
        balances=[
            {"currency": "USD", "balance": "100"},
            {"currency": "USDC", "balance": None},
            {"currency": "USDT", "balance": "NaN"},
        ]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert [r["symbol"] for r in rows] == ["USD"]
    assert warning == SFOX_UNPRICED_ASSETS_NOTE.format(assets="USDC, USDT")


@pytest.mark.asyncio
async def test_sfox_malformed_row_is_named_not_dropped(sfox_enabled):
    """A non-dict element violates the row shape pinned by
    tests/test_sfox_client.py. It cannot be read, so it must not disappear
    silently — an asset the user holds that the sync quietly forgot is worse
    than one it names as skipped."""
    from services.allocator_positions import SFOX_UNPRICED_ASSETS_NOTE

    client = _SpecConstrainedSfoxClient(
        balances=[{"currency": "USD", "balance": "7"}, "not-a-row"]
    )

    rows, warning = await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert [r["symbol"] for r in rows] == ["USD"]
    assert warning == SFOX_UNPRICED_ASSETS_NOTE.format(assets="unknown")


@pytest.mark.asyncio
async def test_sfox_read_is_wall_clock_bounded(sfox_enabled, monkeypatch):
    """T-151-12 / WEDGE-01: the worker loop is SEQUENTIAL. A stalled sFOX read
    must hit a known ceiling and classify transient, never hold the loop."""
    from services.allocator_positions import (
        AllocatorHoldingsSyncTransientError,
        SFOX_FETCH_FAILED_NOTE,
    )

    monkeypatch.setattr(ap, "_SFOX_HOLDINGS_READ_TIMEOUT_S", 0.05)
    client = _SpecConstrainedSfoxClient(
        balances=[{"currency": "USD", "balance": "1"}], delay_s=0.6
    )

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await fetch_allocator_holdings("sfox", client, API_KEY_ID)

    assert str(excinfo.value) == SFOX_FETCH_FAILED_NOTE


# ===========================================================================
# 151-04 Task 2 — the CLASS-closure proof
# ===========================================================================
#
# Each probe returns (client, get_calls). Every arm is deliberately steered at
# its branch's WARNING path: the warning is the string that actually reaches
# `api_keys.sync_error`, so an arm that only exercised the happy path would
# assert the leak invariant against copy no user ever sees.

# A venue that DOES NOT EXIST. Chosen so the arm cannot have been special-cased
# anywhere in the production code — the only thing that can make it pass is the
# generic skip arm, which is what "the class is closed" means.
UNKNOWN_VENUE = "kraken-futures-hypothetical"


def _mt5_class_probe():
    """MT5 arm: a GBP account — the branch's honest-skip path."""
    transport = _RecordingMt5Transport(account=_account(currency="GBP"))
    return _session(transport), (lambda: list(transport.calls))


def _sfox_class_probe():
    """sFOX arm: a non-priceable asset — the branch's honest-skip path."""
    client = _SpecConstrainedSfoxClient(
        balances=[{"currency": "btc", "balance": "0.5"}]
    )
    return client, (lambda: list(client.calls))


def _unknown_class_probe():
    """Unknown-venue arm: buildable by a future factory branch, no fetcher."""
    client = _SpecConstrainedClient()
    return client, (lambda: [])


CLASS_PROBES = [
    ("mt5", _mt5_class_probe, MT5_NON_USD_NOTE.format(ccy="GBP")),
    ("sfox", _sfox_class_probe, SFOX_UNPRICED_ASSETS_NOTE.format(assets="BTC")),
    (
        UNKNOWN_VENUE,
        _unknown_class_probe,
        UNSUPPORTED_VENUE_NOTE.format(venue=UNKNOWN_VENUE.title()),
    ),
]


# ---------------------------------------------------------------------------
# Test 17 — THE class proof: one body, every non-ccxt venue
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "venue,make_probe,expected_warning",
    CLASS_PROBES,
    ids=["mt5", "sfox", "unknown-venue"],
)
async def test_non_ccxt_venue_class_is_closed(
    venue, make_probe, expected_warning, monkeypatch, mt5_enabled, sfox_enabled
):
    """THE class proof (AUM-02 + AUM-05). ONE test body over every non-ccxt
    venue — the live ones AND a venue that does not exist — asserting the three
    properties that together mean this defect class is closed:

      (a) the call either returns or raises ONLY
          AllocatorHoldingsSyncTransientError (any other exception type escapes
          to the handler's generic arm, which is what stamped the PROD
          AttributeError);
      (b) no ccxt method is ever invoked on the venue's client (the fakes are
          spec-constrained, so an attempt fails LOUD rather than being
          synthesized);
      (c) nothing the user can see — the returned warning or the raised
          exception's str() — contains a Python internal.

    The acceptance sentence this file exists to satisfy: "the same test shape
    passes for sFOX BEFORE its go-live flip". sFOX has no live key and no live
    API to observe, so a per-venue suite written after each flip would learn
    about the next venue's crash from a user's sync_error, exactly as MT5 did.
    """
    monkeypatch.setattr(
        ap, "NON_CCXT_VENUES", NON_CCXT_VENUES | {venue}, raising=True
    )
    client, get_calls = make_probe()

    warning: str | None = None
    raised: Exception | None = None
    # (a) Only the purpose-built transient may escape. Any other exception type
    # propagates out of this `try` and fails the test — deliberately NOT caught,
    # because "it raised something" is the defect, and swallowing it here would
    # reproduce the bug the module exists to prevent.
    try:
        rows, warning = await fetch_allocator_holdings(venue, client, API_KEY_ID)
    except ap.AllocatorHoldingsSyncTransientError as exc:
        raised = exc
    else:
        assert isinstance(rows, list)

    # (b) STRUCTURAL: the ccxt surface is not even present on these clients, so
    # the ccxt body could not have run against them silently.
    for name in CCXT_METHOD_NAMES:
        assert name not in dir(type(client)), (
            f"{venue}: the probe grew a ccxt surface ({name}) — the "
            "'never reached the ccxt body' assertion would be vacuous"
        )
    # ...and BEHAVIOURAL: nothing ccxt-shaped was actually called.
    assert CCXT_METHOD_NAMES.isdisjoint(get_calls()), (
        f"{venue}: a ccxt method was invoked on a non-ccxt client: {get_calls()}"
    )

    # (c) THE greppable UI-SPEC invariant (T-151-05 / T-151-10 / ASVS V7).
    user_visible = [s for s in (warning, str(raised) if raised else None) if s]
    assert user_visible, f"{venue}: the arm produced no user-visible outcome"
    for copy in user_visible:
        for banned in BANNED_INTERNALS:
            assert banned not in copy, (
                f"{venue}: {banned!r} leaked into user copy {copy!r}"
            )
        assert "—" in copy, f"{venue}: missing the em-dash copy pattern: {copy!r}"

    # And the arm reached ITS OWN branch, not a neighbour's. Without this the
    # whole parametrization would stay green with a venue's fetcher deleted —
    # the generic skip arm produces banned-substring-clean copy too.
    assert warning == expected_warning, (
        f"{venue}: expected its own branch's copy, got {warning!r}"
    )


# ---------------------------------------------------------------------------
# Test 18 — ECONOMIC ORACLE 5: two accounts, two rows, no collapse
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_two_accounts_under_one_allocator_do_not_collapse_on_upsert(
    mt5_enabled,
):
    """T-151-07 / Pitfall 1, proven at the WIRING (Rule 9), not on a helper.

    `allocator_holdings` was UNIQUE on (allocator_id, venue, symbol, asof) with
    NO api_key_id in the key until 170.4 D-10 (migration 20261011120000), and
    the writer upserts on the per-key target only. The founder runs THREE
    MT5 accounts under one allocator: if their rows shared a symbol, an upsert
    on the old key would converge them to ONE row and AUM would report a single account's equity
    while the survivor's attribution flipped between syncs. So this drives the
    real `persist_allocator_holdings` against a mock supabase and asserts on
    the captured payload."""
    rows_a, warn_a = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account(equity=111111.11))),
        API_KEY_ID,
    )
    rows_b, warn_b = await fetch_allocator_holdings(
        "mt5",
        _session(_RecordingMt5Transport(account=_account(equity=222222.22))),
        OTHER_API_KEY_ID,
    )

    assert warn_a is None and warn_b is None
    assert rows_a[0]["symbol"] != rows_b[0]["symbol"], (
        "two funded accounts must produce two DISTINCT symbols"
    )

    captured: dict[str, object] = {}
    mock_supabase = MagicMock()

    def _upsert(rows, on_conflict=None):  # noqa: ANN001
        captured["rows"] = rows
        captured["on_conflict"] = on_conflict
        chain = MagicMock()
        chain.execute.return_value = MagicMock(data=rows)
        return chain

    table = MagicMock()
    table.upsert.side_effect = _upsert
    mock_supabase.table.return_value = table

    written = await ap.persist_allocator_holdings(
        mock_supabase,
        rows_a + rows_b,
        allocator_id=ALLOCATOR_ID,
        api_key_id=API_KEY_ID,
        asof_date="2026-08-07",
    )

    assert written == 2
    upserted = captured["rows"]
    assert isinstance(upserted, list) and len(upserted) == 2, (
        f"both accounts must survive to the upsert: {upserted}"
    )

    # HAND LITERALS (economic-oracle discipline): never recomputed from the
    # implementation, so a branch that summed, averaged or dropped one account
    # turns this RED instead of agreeing with itself.
    assert sorted(r["value_usd"] for r in upserted) == [111111.11, 222222.22]

    # The conflict target is what actually decides collapse — so assert the two
    # rows differ in the KEY TUPLE, not merely in some field.
    # (D-10: the writer upserts once, on the per-key target.)
    assert captured["on_conflict"] == ap.HOLDINGS_CONFLICT_TARGET
    keys = {
        (r["allocator_id"], r["venue"], r["symbol"], r["asof"]) for r in upserted
    }
    assert len(keys) == 2, (
        f"both rows landed on ONE conflict key — the upsert would keep one: {keys}"
    )


# ---------------------------------------------------------------------------
# Test 19 — the control arm: a ccxt venue is untouched by all of the above
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_ccxt_venue_is_untouched_by_the_dispatch(mt5_enabled, sfox_enabled):
    """The class fix is ADDITIVE by construction: the dispatch is a prepend,
    and a venue in neither the fetcher table nor NON_CCXT_VENUES still falls
    through to the byte-unchanged ccxt body. Without this control arm the
    parametrized proof above could be satisfied by a dispatch that swallowed
    every venue — including the ones that sync fine today."""
    assert "binance" not in NON_CCXT_VENUES
    assert "binance" not in ap._NON_CCXT_HOLDINGS_FETCHERS

    exchange = AsyncMock()
    exchange.id = "binance"
    exchange.fapiPrivateV3GetBalance = AsyncMock(return_value=[])
    exchange.fetch_balance = AsyncMock(return_value={"total": {"USDT": 4200.0}})
    exchange.fetch_positions = AsyncMock(return_value=[])

    rows, warning = await fetch_allocator_holdings("binance", exchange, API_KEY_ID)

    exchange.fetch_balance.assert_awaited_once()
    assert warning is None
    assert [r["symbol"] for r in rows] == ["USDT"]
    assert rows[0]["value_usd"] == 4200.0


# ===========================================================================
# Phase 167-04 Task 1 (D-11 arm B) — the END-TO-END wiring case.
#
# Plan 03 made `sign_in_failed` REPRESENTABLE (the widened CHECK constraint)
# and RENDERABLE (the amber pill + authored helper). This case is the proof
# that the daily holdings poll actually PRODUCES it for the measured failure,
# and it drives the REAL handler through the REAL MT5 arm rather than
# monkeypatching `fetch_allocator_holdings` — the two silent failures this
# plan exists to close (the handler's subclass-shadowing arm order, and
# `sync_error_copy`'s unknown-status fallback) are BOTH invisible to a case
# that stubs the chokepoint out.
#
# The transport's `login()` returns a falsy value, which is the MEASURED
# wrong-password shape: `Mt5Client.login` documents that bad credentials and
# a wrong server "both surface as an opaque False" and routes that to
# `_raise_last` -> a real `Mt5ClientError`. So the exception under test is
# produced by the shipped client, not hand-built by the test.
# ===========================================================================
class _RefusingLoginMt5Transport(_RecordingMt5Transport):
    """A terminal that ATTACHES and then REFUSES the sign-in.

    `initialize()` succeeds (the pipe is healthy — this is deliberately NOT a
    transport fault) and `login()` returns False, the opaque refusal a wrong
    investor password produces. `account_info` is inherited and would succeed
    if it were ever reached; that it is NOT reached is what makes the arm
    under test the sign-in arm.
    """

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        self.calls.append("login")
        return False

    def last_error(self):
        # The ROADMAP's own measured corpus string for this path. Its TEXT must
        # never reach the user-visible column — only the authored copy may.
        return (0, "Invalid account")


def _drive_poll_handler(monkeypatch, *, exchange, venue):
    """Drive the REAL `run_poll_allocator_positions_job` against a real client.

    Returns (coroutine, updates) where `updates` accumulates every
    `(table, payload)` the handler writes, so the assertion can be made on the
    `api_keys` write itself rather than on a return value.
    """
    import services.job_worker as jw
    from services import audit as audit_module

    key_row = {
        "id": API_KEY_ID,
        "user_id": ALLOCATOR_ID,
        "exchange": venue,
        "is_active": True,
    }

    updates: list[tuple[str, dict]] = []
    mock_supabase = MagicMock()

    def _table(name: str) -> MagicMock:
        tbl = MagicMock()

        def _update(payload: dict) -> MagicMock:
            updates.append((name, payload))
            chain = MagicMock()
            chain.eq.return_value = chain
            chain.execute.return_value = MagicMock(data=[{"id": API_KEY_ID}])
            return chain

        tbl.update.side_effect = _update
        return tbl

    mock_supabase.table.side_effect = _table

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=exchange,
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)
    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())

    coro = jw.run_poll_allocator_positions_job(
        {
            "id": "job-sign-in",
            "kind": "poll_allocator_positions",
            "api_key_id": API_KEY_ID,
        }
    )
    return coro, updates


@pytest.mark.asyncio
async def test_mt5_refused_sign_in_writes_sign_in_failed_end_to_end(
    mt5_enabled, monkeypatch
):
    """167-04 Task 1 — the whole chain, in one case.

    A refused MT5 sign-in during the daily holdings poll must land in
    `api_keys` as sync_status='sign_in_failed' with the AUTHORED sign-in copy
    — NOT as 'error', and NOT as the generic holdings-sync sentence.

    TWO distinct failures each turn this RED, both MEASURED under their own
    neuter rather than asserted from the shape of the code:
      1. the MT5 client-error arm raising the generic transient type again
         (observed: the write becomes 'error');
      2. the handler's new `except` arm sitting BELOW its parent — the new type
         is a SUBCLASS, so a below-parent arm is dead code and every sign-in
         failure silently reverts to 'error', today's defect restored
         (observed by physically swapping the two arms).

    ⚠️ AND ONE IT DOES *NOT* CATCH, stated rather than implied because an
    over-claimed test is worse than a missing one. Deleting the new status's
    `SYNC_ERROR_COPY_BY_STATUS` row leaves this case GREEN: the handler's
    typed arm stamps `str(exc)` — the copy constant the venue branch raised —
    and never consults `sync_error_copy` at all. That fallback is covered by
    its own fallback-SPECIFIC pin in tests/test_allocator_positions.py
    (`test_sign_in_copy_is_not_the_unknown_status_FALLBACK`), which asserts
    against the generic sentence itself, plus the roster pin beside it. The
    inequality assertion below is a cheap CONSISTENCY check between the two
    strings, not the fallback gate.
    """
    import services.job_worker as jw
    from services.allocator_positions import (
        SIGN_IN_FAILED_NOTE,
        SIGN_IN_FAILED_SYNC_STATUS,
        SYNC_ERROR_COPY_BY_STATUS,
    )

    transport = _RefusingLoginMt5Transport(account=_account())
    session = _session(transport)

    coro, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    result = await coro

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, f"expected an api_keys write; got {updates!r}"
    final = api_key_updates[-1]

    assert final["sync_status"] == SIGN_IN_FAILED_SYNC_STATUS, (
        "a refused sign-in must be NAMED as one. 'error' is the 17-day PROD "
        f"defect this phase removes; got {final['sync_status']!r}"
    )
    assert final["sync_error"] == SIGN_IN_FAILED_NOTE.format(venue="MT5")
    # The FALLBACK, specifically: a missing copy row renders the generic
    # holdings-sync sentence, which claims we could not REACH the venue for a
    # credential the venue actively refused.
    assert final["sync_error"] != SYNC_ERROR_COPY_BY_STATUS["error"].format(
        venue="MT5"
    ), "the new status fell through sync_error_copy's unknown-status fallback"
    assert "retry" not in final["sync_error"].lower(), (
        "a refused sign-in must promise NO retry — a later poll cannot guess a "
        "credential"
    )

    # The refusal reached the sign-in arm, not a transport arm: the terminal
    # attached and was asked to log in, and was never asked for the account.
    assert transport.calls.count("login") == 1
    assert "account_info" not in transport.calls

    # 167 WR-04 — the job does NOT climb the backoff ladder. Each rung would
    # re-run the SAME stored password against the one shared MT5 terminal (the
    # D-08 harm). A rotated credential is still picked up: the daily cron
    # re-enqueues every non-revoked key, and rotate-secret resets it to idle.
    assert result.outcome == jw.DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    # And exactly ONE sign-in was attempted in this job.
    assert transport.calls.count("login") == 1

    # No internal text anywhere in the user-visible column.
    for banned in BANNED_INTERNALS + ("Invalid account",):
        assert banned not in final["sync_error"]


# ===========================================================================
# Phase 167 CR-01 — the faults that are NOT a refused sign-in, end to end.
#
# The case above proves a login-stage refusal is NAMED. These prove the arm is
# NARROW: every other way an `Mt5ClientError` reaches it keeps the pre-167
# write (sync_status='error', MT5_UNREACHABLE_NOTE). Each drives the REAL
# `Mt5Client` over a transport double, so the stage marker under test is
# produced (or NOT produced) by the shipped client, never hand-built.
# A gateway redeploy or wedge hits every MT5 key on the terminal at once;
# stamping these `sign_in_failed` told every MT5 owner to fix a working
# credential (D-03).
# ===========================================================================
class _StagedFaultMt5Transport(_RecordingMt5Transport):
    """A terminal that fails at ONE chosen stage.

    `initialize_raises` — the RPyC bridge drops inside `initialize()`, before
    any credential is sent (a gateway redeploy). `login_ok=False` with
    `last_error` — the terminal answers the sign-in itself falsy with that
    code. `account_info_none` — the login SUCCEEDS and the post-login read then
    returns None (an IPC detach mid-read).
    """

    def __init__(
        self,
        *,
        initialize_raises: BaseException | None = None,
        login_ok: bool = True,
        account_info_none: bool = False,
        last_error: tuple[int, str] = (0, "unknown"),
    ) -> None:
        super().__init__(account=_account())
        self._initialize_raises = initialize_raises
        self._login_ok = login_ok
        self._account_info_none = account_info_none
        self._last_error = last_error

    def initialize(self, **kwargs):
        self.calls.append("initialize")
        if self._initialize_raises is not None:
            raise self._initialize_raises
        return True

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        self.calls.append("login")
        return self._login_ok

    def account_info(self):
        if self._account_info_none:
            self.calls.append("account_info")
            return None
        return super().account_info()

    def last_error(self):
        return self._last_error


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "transport_kwargs, expected_calls",
    [
        pytest.param(
            {"account_info_none": True, "last_error": (-10004, "No IPC connection")},
            ["initialize", "login", "account_info"],
            id="account_info-none-after-a-successful-login",
        ),
        pytest.param(
            {"initialize_raises": EOFError("stream has been closed")},
            ["initialize"],
            id="initialize-raises-EOFError-before-any-credential",
        ),
        pytest.param(
            {"initialize_raises": ConnectionResetError("connection reset by peer")},
            ["initialize"],
            id="initialize-raises-ConnectionResetError-before-any-credential",
        ),
        # D-17 — the login stage answered falsy, but with an IPC-infrastructure
        # code (-10000…-10004) or the success code 1. None of them is a verdict
        # on the credential. (-10005 is, and is driven in the next test.)
        pytest.param(
            {"login_ok": False, "last_error": (-10000, "internal fail")},
            ["initialize", "login"],
            id="login-falsy-with-10000-internal-fail",
        ),
        pytest.param(
            {"login_ok": False, "last_error": (-10001, "internal fail send")},
            ["initialize", "login"],
            id="login-falsy-with-10001-send",
        ),
        pytest.param(
            {"login_ok": False, "last_error": (-10002, "internal fail receive")},
            ["initialize", "login"],
            id="login-falsy-with-10002-receive",
        ),
        pytest.param(
            {"login_ok": False, "last_error": (-10003, "internal fail init")},
            ["initialize", "login"],
            id="login-falsy-with-10003-init",
        ),
        pytest.param(
            {"login_ok": False, "last_error": (-10004, "No IPC connection")},
            ["initialize", "login"],
            id="login-falsy-with-10004-connect",
        ),
        pytest.param(
            {"login_ok": False, "last_error": (1, "Success")},
            ["initialize", "login"],
            id="login-falsy-with-1-res-s-ok",
        ),
    ],
)
async def test_mt5_fault_that_is_not_a_login_refusal_writes_error_not_sign_in_failed(
    mt5_enabled, monkeypatch, transport_kwargs, expected_calls
):
    """167 CR-01 / D-17 — only a login-stage refusal is a sign-in failure. Each
    case here is a transport, post-login or IPC-infrastructure fault and must
    land exactly as it did before Phase 167: sync_status='error' with
    MT5_UNREACHABLE_NOTE."""
    from services.allocator_positions import (
        MT5_UNREACHABLE_NOTE,
        SIGN_IN_FAILED_SYNC_STATUS,
    )

    transport = _StagedFaultMt5Transport(**transport_kwargs)
    session = _session(transport)

    coro, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    result = await coro

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, f"expected an api_keys write; got {updates!r}"
    final = api_key_updates[-1]

    assert final["sync_status"] != SIGN_IN_FAILED_SYNC_STATUS, (
        f"{transport.calls!r} is not a refused sign-in, yet the key was told its "
        "credentials failed — the D-03 false blame, fleet-wide on a gateway wedge"
    )
    assert final["sync_status"] == "error"
    assert final["sync_error"] == MT5_UNREACHABLE_NOTE
    # The fault really happened at the stage the case names: the calls the
    # terminal saw, in order (terminal teardown calls excluded).
    assert [c for c in transport.calls if c != "transport_close"] == expected_calls
    assert result.error_kind == "transient"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "last_error",
    [
        pytest.param((-10005, "IPC timeout"), id="login-falsy-with-10005-modal-dialog"),
        pytest.param((0, "authorization failed"), id="login-falsy-with-0"),
        pytest.param((-6, "Authorization failed"), id="login-falsy-with-6-auth-failed"),
    ],
)
async def test_mt5_login_stage_refusal_code_writes_sign_in_failed_end_to_end(
    mt5_enabled, monkeypatch, last_error
):
    """167 CR-01 / D-17 — the positive half, end to end through the REAL
    `Mt5Client`: the terminal answers `login()` falsy with -10005, 0 or -6, and
    the key lands as sync_status='sign_in_failed' with the sign-in copy and a
    `permanent` job disposition.

    -10005 is the modal login dialog D-08 measured for a wrong MT5 password.
    Before D-17 it was written 'error' / MT5_UNREACHABLE_NOTE and retried on
    every backoff rung against the shared terminal."""
    from services.allocator_positions import (
        SIGN_IN_FAILED_NOTE,
        SIGN_IN_FAILED_SYNC_STATUS,
    )

    transport = _StagedFaultMt5Transport(login_ok=False, last_error=last_error)
    session = _session(transport)

    coro, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    result = await coro

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, f"expected an api_keys write; got {updates!r}"
    final = api_key_updates[-1]

    assert final["sync_status"] == SIGN_IN_FAILED_SYNC_STATUS, (
        f"login() answered falsy with {last_error[0]}, a sign-in refusal, yet "
        f"the key was written {final['sync_status']!r}"
    )
    assert final["sync_error"] == SIGN_IN_FAILED_NOTE.format(venue="MT5")
    assert result.error_kind == "permanent"
    assert [c for c in transport.calls if c != "transport_close"] == [
        "initialize",
        "login",
    ]


# ===========================================================================
# Phase 230 (MT5D-02) — a lease outage or a cross-process busy at the holdings
# poll's lease ENTRY.
#
# The poll takes the lease unbounded, so before Phase 230 its entry could not raise
# a busy error. The cross-process lease fails CLOSED when its database is
# unreachable (`Mt5TerminalLeaseUnavailableError`, a busy subclass), and that raise
# comes from `mt5_terminal_lease(...)` itself, OUTSIDE the body's own arms. Without
# the entry arm it escapes `_fetch_mt5_account_rows` as a raw type, and the
# handler's `except Exception` stamps `str(exc)` (infrastructure text) into the
# allocator-visible `api_keys.sync_error`. The user-safe answer is the one the rest
# of this function already gives for an unreachable terminal.
# ===========================================================================
def _lease_raising_on_entry(exc: Exception):
    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def _lease(terminal_key, **kwargs):  # noqa: ANN001, ANN202
        raise exc
        yield  # pragma: no cover

    return _lease


def _lease_error_cases():
    from services.mt5_concurrency import (
        Mt5TerminalBusyError,
        Mt5TerminalLeaseUnavailableError,
    )

    return [
        pytest.param(Mt5TerminalLeaseUnavailableError, id="lease-unavailable"),
        pytest.param(Mt5TerminalBusyError, id="plain-busy"),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("exc_type", _lease_error_cases())
async def test_mt5_holdings_lease_entry_failure_is_the_user_safe_transient(
    mt5_enabled, monkeypatch, exc_type
):
    """The lease entry's busy / lease-unavailable raise becomes
    `AllocatorHoldingsSyncTransientError(MT5_UNREACHABLE_NOTE)`, with the lease
    error chained as the cause and its text nowhere in the user-visible string.
    Mutation guard: drop the entry arm and the raw lease error escapes."""
    marker = "lease-rpc-host-10.0.0.9-digest-feedface"
    monkeypatch.setattr(
        ap, "mt5_terminal_lease", _lease_raising_on_entry(exc_type(marker))
    )
    transport = _RecordingMt5Transport(account=_account())

    with pytest.raises(ap.AllocatorHoldingsSyncTransientError) as info:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(info.value) == ap.MT5_UNREACHABLE_NOTE
    assert marker not in str(info.value)
    assert isinstance(info.value.__cause__, exc_type)
    # The terminal was never touched: the lease refused before the read.
    assert [c for c in transport.calls if c != "transport_close"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize("exc_type", _lease_error_cases())
async def test_mt5_holdings_lease_entry_failure_stamps_the_safe_note_end_to_end(
    mt5_enabled, monkeypatch, exc_type
):
    """End to end through the REAL poll handler: the allocator-visible
    `sync_error` is exactly `MT5_UNREACHABLE_NOTE`, never the lease error's text,
    and the status stays the retried `error`, never `sign_in_failed`."""
    from services.allocator_positions import (
        MT5_UNREACHABLE_NOTE,
        SIGN_IN_FAILED_SYNC_STATUS,
    )

    marker = "lease-rpc-host-10.0.0.9-digest-feedface"
    monkeypatch.setattr(
        ap, "mt5_terminal_lease", _lease_raising_on_entry(exc_type(marker))
    )
    session = _session(_RecordingMt5Transport(account=_account()))

    coro, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    result = await coro

    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, f"expected an api_keys write; got {updates!r}"
    final = api_key_updates[-1]
    assert final["sync_error"] == MT5_UNREACHABLE_NOTE
    assert marker not in final["sync_error"]
    assert final["sync_status"] == "error"
    assert final["sync_status"] != SIGN_IN_FAILED_SYNC_STATUS
    assert result.error_kind == "transient"
