import asyncio
import functools
import logging
import pytest
import pandas as pd
import numpy as np
import json
from pathlib import Path


# Some test leaves an exchange client open. It is garbage-collected during a later test on the
# same worker, and ccxt and asyncio then log about it into THAT test's caplog, so tests that
# count log lines go red for it (main, 2026-12-23). The leaking test has NOT been found: this
# filter hides its leak in test output. Only these messages are dropped, never the loggers.
_LEAKED_CLIENT_MESSAGES = {
    "ccxt.base.exchange": (
        "requires to release all resources with an explicit call to the .close() coroutine",
    ),
    "asyncio": ("Unclosed connector", "Unclosed client session"),
}


def _is_not_leaked_client_message(record: logging.LogRecord) -> bool:
    message = record.getMessage()
    return not any(text in message for text in _LEAKED_CLIENT_MESSAGES[record.name])


for _name in _LEAKED_CLIENT_MESSAGES:
    logging.getLogger(_name).addFilter(_is_not_leaked_client_message)


# ── CI speed: parallelize the offline test bulk with pytest-xdist ─────────────
# The suite runs under `pytest -n auto --dist loadgroup` in CI and `make test`.
# ~3.6k tests are pure/offline and distribute freely across workers. A handful
# of files exercise the SHARED remote Supabase test project (fencing/claim,
# drain, RPC round-trips). Running two of those concurrently races the shared
# rows exactly like two CI runs would — which is why the python job also carries
# a repo-wide `concurrency: shared-test-db` group. We pin every DB-touching
# module to a single xdist group so they land on ONE worker and stay serialized
# relative to each other (the same no-intra-run-race property the old serial job
# had), while the offline bulk parallelizes.
#
# Detection is content-based (not a hardcoded file list) so a future DB test is
# grouped automatically: any test module whose source references the shared
# test-DB env vars or the `_need_supabase` guard is treated as DB-touching.
# Both the PostgREST idiom (SUPABASE_TEST_URL / SUPABASE_TEST_SERVICE_KEY /
# _need_supabase) and the psycopg idiom (TEST_SUPABASE_DB_URL / HAS_LIVE_DB) hit
# the shared remote test project, so both must group. Deliberately NOT the bare
# `SUPABASE_URL`: it names the app/prod env var and appears in ~10 offline unit
# files that never touch the shared DB — grouping them would pin the bulk to one
# worker and defeat the parallelism.
#
# Phase 164.9 plan 05 (`[164.9-SHARED-TEST-TRANSPORT-FLAKE]`): "live_db_transport"
# joins the vocabulary too. A future test module that imports ONLY the retry
# helper (not `_need_supabase` directly, e.g. a thin module built on a shared
# fixture) still executes RPCs against the shared TEST project through the
# wrapped client, so it must still land on the single serialized worker — the
# same hazard the other four sentinels above exist to catch, one layer up.
#
# Phase 164.9.8.1 PYXDIST (2026-10-14): the group above never formed before this
# phase. The hook below ran AFTER xdist's own worker hook had already turned
# markers into scheduling keys, so no nodeid carried the `@shared_test_db` suffix
# and the live fence tests ran concurrently on different workers (the Phase 97
# flake). `tryfirst=True` makes this marker land first, and
# `tests/test_xdist_group_is_real.py` proves it on a real distributed run. Two
# claims in the paragraphs above are lineage: the suite ran serially in CI and
# `make test` until this phase, and since Phase 164.9.4 the python job reaches a
# local-stack lane private to its runner, not the shared remote project and not a
# repo-wide concurrency group.
#
# 2026-12-14: since pytest-xdist 3.9.0 (pytest-dev/pytest-xdist#1388) no nodeid
# carries the `@shared_test_db` suffix even when the group forms. The worker sends
# group names separately and only the controller's scheduler appends them, so the
# suffix sentence above describes xdist 3.8.0 and is kept as lineage.
_DB_MODULE_SENTINELS = (
    "SUPABASE_TEST_URL",
    "SUPABASE_TEST_SERVICE_KEY",
    "_need_supabase",
    "TEST_SUPABASE_DB_URL",
    "HAS_LIVE_DB",
    "live_db_transport",
    # 2026-11-15 (Phase 215 TESTREACH plan 02): the 7 psycopg live-DB modules resolve their DSN
    # through the `live_db_dsn` fixture and no longer contain the old shared-TEST DSN name. Without
    # this entry they silently leave the `shared_test_db` group and race the fencing tests on the
    # one lane database. The old entry above stays: other content may still carry it.
    "live_db_dsn",
)


@functools.lru_cache(maxsize=None)
def _is_shared_db_module(path: str) -> bool:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            source = fh.read()
    except OSError:
        return False
    return any(sentinel in source for sentinel in _DB_MODULE_SENTINELS)


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(config, items):
    for item in items:
        if _is_shared_db_module(str(item.fspath)):
            item.add_marker(pytest.mark.xdist_group("shared_test_db"))


# Phase 215 TESTREACH plan 02: the lane DSN for the psycopg live-DB modules. Resolution and the
# CI-fails-never-skips rule live in `tests/live_db_dsn.py`; this fixture is the single seam a
# module's `service_role_conn` requests, so a module cannot grow its own DSN read.
@pytest.fixture(scope="session")
def live_db_dsn() -> str:
    from tests.live_db_dsn import resolve_live_db_dsn

    return resolve_live_db_dsn()


# Phase 215 TESTREACH plan 03 (SC-3): a test app built by the factory carries the SAME three
# app-global exception handlers production main.py installs (422 credential-safe body, 429
# RATE_LIMITED + Retry-After, venue-transient 424), through one production function. A bare
# `FastAPI()` answers with FastAPI's default 422 (which echoes the request input) and slowapi's
# default 429, bodies production never sends. Modules whose app is built inside a helper or a
# class fixture import `build_test_app` from `tests.app_factory` directly.
@pytest.fixture
def app_factory():
    from tests.app_factory import build_test_app

    return build_test_app


# PR #181 take-2 red-team F16: services.metrics maintains a process-level
# `_FAIL_LOUD_TRACEBACK_EMITTED` set so the first occurrence of each
# (scalar_name, exc-type) pair emits `exc_info=True` and subsequent
# occurrences emit a single-line WARNING without traceback. Tests that
# pin the exc_info contract assume "first occurrence" semantics, so we
# reset the set before every test. The reset is a no-op for tests that
# don't import metrics.
@pytest.fixture(autouse=True)
def _reset_fail_loud_traceback_dedupe():
    try:
        from services.metrics import (
            _reset_fail_loud_traceback_dedupe_for_tests,
        )
    except ImportError:
        # services.metrics not on the path for this test (e.g., import-failure
        # smoke tests) — nothing to reset.
        yield
        return
    _reset_fail_loud_traceback_dedupe_for_tests()
    yield
    _reset_fail_loud_traceback_dedupe_for_tests()


# Phase 164.6.6 criterion 1: `mt5_terminal_lease` awaits the handover recorder
# whenever a lease body's login changes the terminal's recorded holder, and a
# large part of this suite drives the REAL lease over a fake login that
# SUCCEEDS. Unpatched, every one of those tests would reach the real
# `get_supabase()`. ⛔ That is a WRITE to a real project whenever `SUPABASE_URL`
# is set, and `main.py` / `main_worker.py` call `load_dotenv` on the TEST
# project's local env file at import, so any test that imports `main` sets it
# for the rest of a local run. The default here is a sink that refuses. The
# recorder's never-raises contract turns the refusal into one warning, and a
# test that wants rows patches `mt5_handover.get_supabase` itself (this fixture
# runs first, so the test's own patch wins).
@pytest.fixture(autouse=True)
def _handover_recorder_never_reaches_a_real_project(monkeypatch):
    from services import mt5_handover

    def _refuse():
        raise RuntimeError(
            "unit tests never write a handover row to a real project"
        )

    monkeypatch.setattr(mt5_handover, "get_supabase", _refuse)
    yield


# Phase 230 (MT5NIGHTLY, MT5D-02) — the cross-process terminal lease. `mt5_terminal_lease`
# now calls three lease RPCs through `services.mt5_xlease`, and about 17 test modules drive
# the real lease. Local runs load the TEST project's env at import (the note above), so an
# unpatched lease would call the shared TEST project (T-230-08).
#
# ⛔ Why this GRANTS rather than refuses, unlike the handover sink above: the lease FAILS
# CLOSED. A refusing sink would make every lease raise `Mt5TerminalLeaseUnavailableError`
# and break every module that merely passes through the lease. So the default backend
# answers True, and `get_supabase` stays refusing as the second wall: nothing reaches a
# real project even if a test installs the production backend by mistake. A test ABOUT the
# lease installs its own backend through `set_xlease_backend_for_tests`; this fixture runs
# first, so theirs wins.
#
# Two scopes on purpose. The SESSION fixture covers a lease driven from a module- or
# session-scoped fixture (several suites run a whole derive inside one, and a
# function-scoped patch does not exist yet when those instantiate). The FUNCTION fixture
# gives every test a fresh recording backend and restores the previous one afterwards.
def _install_granting_xlease_defaults(patch: pytest.MonkeyPatch):
    from services import mt5_xlease
    from tests.xlease_fakes import GrantingXLeaseBackend

    def _refuse_xlease_get_supabase():
        raise RuntimeError("unit tests never call a lease RPC on a real project")

    patch.setattr(mt5_xlease, "get_supabase", _refuse_xlease_get_supabase)
    return mt5_xlease.set_xlease_backend_for_tests(GrantingXLeaseBackend())


@pytest.fixture(autouse=True, scope="session")
def _xlease_session_default_never_reaches_a_real_project():
    from services import mt5_xlease

    with pytest.MonkeyPatch.context() as session_patch:
        previous = _install_granting_xlease_defaults(session_patch)
        try:
            yield
        finally:
            mt5_xlease.set_xlease_backend_for_tests(previous)


@pytest.fixture(autouse=True)
def _xlease_backend_defaults_to_granting(
    monkeypatch, _xlease_session_default_never_reaches_a_real_project
):
    from services import mt5_xlease

    previous = _install_granting_xlease_defaults(monkeypatch)
    yield
    mt5_xlease.set_xlease_backend_for_tests(previous)


# Phase 291 plan 07: the MT5 derive reads BTC closes through ``load_unit_prices``, whose registry
# module binds ``read_btc_closes`` at import. Delegating to the ``services.benchmark`` name at
# call time keeps that the ONE name a test doubles to control a BTC read, as every derive test
# already does. A test that patches the registry's own name still wins (it patches later).
@pytest.fixture(autouse=True)
def _registry_btc_read_follows_the_benchmark_name(monkeypatch):
    from services import benchmark, native_price_sources

    async def _read():
        return await benchmark.read_btc_closes()

    monkeypatch.setattr(native_price_sources, "read_btc_closes", _read)


# Phase 286 WRITERS: a keyed strategy's CSV analytics run now computes the trade, volume and
# exposure panels (`_compute_trade_panels`) before it flips. The ~30 suites that drive the CSV
# analytics runner mock tables that cannot serve the writer's reads (a bare MagicMock `trades`,
# `position_snapshots` and `positions`), and their subject is not the writer. The default here is
# the writer as if it had not run: all three columns stay NULL and no series call is made, which
# is exactly what a keyless strategy writes. `tests/test_trade_panels_writer.py` re-binds the
# real function in its own autouse function-scoped fixture, which runs after this one, so its
# binding wins and is undone back to this default. The signature is deliberately agnostic
# (`*_args, **_kwargs`): later plans add keyword arguments at the call site.
@pytest.fixture(autouse=True)
def _trade_panels_writer_defaults_to_not_run(monkeypatch):
    from services import analytics_runner

    async def _not_run(*_args, **_kwargs):
        return analytics_runner._TRADE_PANELS_NOT_RUN

    monkeypatch.setattr(analytics_runner, "_compute_trade_panels", _not_run)


# Phase 167.2.1.1.1 NAVMTM plan 06 (2026-10-26): every derive of an OKX, Deribit, MT5 or sFOX
# key now stores that key's marked NAV through `nav_marks.write_nav_mark`, which INSERTS and
# then RE-SELECTS the stored row. The ~35 suites that drive `run_derive_broker_dailies_job`
# over a MagicMock supabase were written before it: their `.execute().data` is a MagicMock, so
# the re-select finds no row and the writer (correctly) raises. Unpatched, each of them would
# have to learn a table it is not about. The default here is the writer as if THIS derive's read
# won the day (the stored row equals the read), with no database call. A suite that is ABOUT the
# marks (`test_nav_marks_writer.py`, `test_nav_marks_reads.py`) re-binds the real function in
# its own autouse function-scoped fixture, which runs after this module-scoped one, so its
# binding wins and is undone back to this default.
@pytest.fixture(autouse=True, scope="module")
def _nav_mark_write_defaults_to_this_reads_row():
    from services import job_worker, nav_marks

    def _write_as_first_writer(supabase, read, *, api_key_id, allocator_id):
        return nav_marks.StoredMark(
            mark_day=read.mark_day.isoformat(),
            marked_at=read.marked_at.isoformat(),
            venue=read.venue,
            nav_usd=read.nav_usd,
            open_pnl_usd=read.open_pnl_usd,
            nav_native=read.nav_native,
            native_unit=read.native_unit,
            price_day=None if read.price_day is None else read.price_day.isoformat(),
        )

    # MODULE scope on purpose: several suites run their derive inside a module-scoped
    # fixture, which a function-scoped patch would not cover. A test's own function-scoped
    # `monkeypatch.setattr` still wins and is undone back to this default.
    with pytest.MonkeyPatch.context() as module_patch:
        module_patch.setattr(job_worker, "write_nav_mark", _write_as_first_writer)
        yield


# Phase 164.6.6.1 plan 06 (2026-10-04): both validate sites now SCHEDULE the
# validation-terminal scrub after their verdict, so every test that drives a
# validation past its login spawns a real background scrub task. Unpatched, that
# task would (a) write its `mt5_terminal_scrub` row through the real
# `get_supabase()` (the handover hazard above, same reason), and (b) build a REAL
# `Mt5Client`, whose rpyc connect to a fabricated host has no timeout of its own.
# The defaults here refuse both, and the scrub's never-raises contract turns each
# refusal into a recorded `failed` kind. The module's process-local registries
# (the pending-key set, the probe-event registry, the task set and the alert
# window) are NOT covered by `mt5_concurrency.reset_terminal_state_for_tests`, and
# a pending key leaked from one test would dedupe the next test's schedule onto a
# dead task, so they are reset around every test. So is the per-terminal state in
# `services.mt5_client` (through the ONE reset, `reset_terminal_state_for_tests`):
# every validation now SETS the scrub-owed mark and only a verified scrub clears
# it, so a mark left by one test's validation would refuse the next test's
# validation of the same fabricated terminal (measured: the C5 wire cases in
# `test_validate_key_venue_transient.py` went red on exactly that leak).
# A test that wants a scrub double or rows patches these itself (this fixture runs
# first, so its patch wins).
@pytest.fixture(autouse=True)
def _validation_scrub_never_reaches_a_real_terminal_or_project(monkeypatch):
    from services import mt5_concurrency, mt5_terminal_scrub

    def _refuse_project():
        raise RuntimeError(
            "unit tests never write a scrub row to a real project"
        )

    def _refuse_client(*_args, **_kwargs):
        raise RuntimeError(
            "unit tests never open a real rpyc connection from the validation scrub"
        )

    monkeypatch.setattr(mt5_terminal_scrub, "get_supabase", _refuse_project)
    monkeypatch.setattr(mt5_terminal_scrub, "Mt5Client", _refuse_client)
    mt5_concurrency.reset_terminal_state_for_tests()
    mt5_terminal_scrub._reset_terminal_scrub_state_for_tests()
    yield
    mt5_concurrency.reset_terminal_state_for_tests()
    mt5_terminal_scrub._reset_terminal_scrub_state_for_tests()


# Phase 164.6.8 plan 04 (D-04): `record_mt5_session_reading` now feeds the outage
# tracker, which PAGES (a Sentry capture) once a
# run of non-authorized readings reaches the escalation threshold. Many existing
# tests drive well past that threshold, so unpatched they would capture to Sentry.
# The default here swaps the tracker's `ops_alert` for a
# recording stub, and the fixture yields the list of pages it received so a test can
# assert on them. A test that wants the real channel puts `ops_alert` back on
# `mt5_outage_alert` itself (this fixture runs first, so its patch wins). The
# tracker's per-role run is process state, so it is cleared around every test.
@pytest.fixture(autouse=True)
def mt5_outage_pages(monkeypatch):
    import types

    from services import mt5_outage_alert, ops_alert

    pages: list[types.SimpleNamespace] = []

    async def _record_page(
        source, cause, *, event="outage", since=None, detail="", extra_tags=None
    ):
        pages.append(
            types.SimpleNamespace(
                source=source, cause=cause, event=event, since=since, detail=detail
            )
        )
        # The real `page` returns its delivery OUTCOME (review WR-R2-01). The stub
        # delivers by default; a test of a page that reaches no channel sets
        # `mt5_outage_alert.ops_alert.page.delivers = False`.
        outcome = asyncio.get_running_loop().create_future()
        outcome.set_result(_record_page.delivers)
        return outcome

    _record_page.delivers = True

    monkeypatch.setattr(
        mt5_outage_alert,
        "ops_alert",
        types.SimpleNamespace(
            page=_record_page, scrub_alert_detail=ops_alert.scrub_alert_detail
        ),
    )
    mt5_outage_alert._reset_outage_state_for_tests()
    yield pages
    mt5_outage_alert._reset_outage_state_for_tests()


# Phase 164.6.8 review WR-01 - the durable "a page is open" record
# (`services.ops_alert_open`, a `cron_runs` row per open page). Every test gets an
# in-memory store in its place, so no tracker test reaches a real project, and a
# test can read what was recorded, pre-seed an open page "from before a restart",
# or make the sink fail. `store.read_calls` / `record_calls` / `close_calls` count
# the sink round trips (the tracker must not read it on every tick).
@pytest.fixture(autouse=True)
def ops_alert_open_store(monkeypatch):
    import types

    from services import ops_alert_open

    store = types.SimpleNamespace(
        pages={},
        read_fails=False,
        record_fails=False,
        close_fails=False,
        read_calls=0,
        record_calls=0,
        close_calls=0,
        stale=set(),
    )

    async def _read(source):
        store.read_calls += 1
        if store.read_fails:
            raise RuntimeError("sink unreadable")
        return store.pages.get(source)

    async def _record(source, cause, since):
        store.record_calls += 1
        if store.record_fails:
            return False
        if source in store.stale:
            # The real record supersedes a row the caller marked stale (review
            # WR-R2-02): the new incident does not inherit its cause or `since`.
            store.pages.pop(source, None)
            store.stale.discard(source)
        store.pages.setdefault(
            source, ops_alert_open.OpenPage(source=source, cause=cause, since=since)
        )
        return True

    async def _close(source):
        store.close_calls += 1
        if store.close_fails:
            store.stale.add(source)
            return False
        store.pages.pop(source, None)
        store.stale.discard(source)
        return True

    def _mark_stale(source):
        store.stale.add(source)

    monkeypatch.setattr(ops_alert_open, "read_open_page", _read)
    monkeypatch.setattr(ops_alert_open, "record_open_page", _record)
    monkeypatch.setattr(ops_alert_open, "close_open_page", _close)
    monkeypatch.setattr(ops_alert_open, "mark_open_page_stale", _mark_stale, raising=False)
    return store


# Phase 164.6.8 plan 06 (D-09): `run_mt5_session_monitor_tick` now runs the
# validation terminal's liveness probe and the scrub-row reader after the jobs heal,
# so every test that
# drives the tick with a validation gateway configured would build a REAL
# `Mt5Client`, whose rpyc connect to a fabricated host has no timeout of its own.
# The default refuses it; the probe's never-raises contract turns the refusal into a
# counted `probe_failed` reading. A test that wants a fake terminal patches
# `mt5_validation_liveness.Mt5Client` itself (this fixture runs first, so its patch
# wins).
@pytest.fixture(autouse=True)
def _validation_liveness_never_opens_a_real_connection(monkeypatch, mt5_outage_pages):
    from services import mt5_outage_alert, mt5_validation_liveness

    def _refuse_client(*_args, **_kwargs):
        raise RuntimeError(
            "unit tests never open a real rpyc connection from the validation "
            "liveness probe"
        )

    def _refuse_project():
        raise RuntimeError(
            "unit tests never read a scrub row from a real project"
        )

    monkeypatch.setattr(mt5_validation_liveness, "Mt5Client", _refuse_client)
    # The scrub-row reader pages through its own `ops_alert` binding; it shares the
    # recording stub (and the `pages` list) `mt5_outage_pages` installed, and the
    # sink refuses so a test that wants rows patches `get_supabase` itself.
    monkeypatch.setattr(mt5_validation_liveness, "ops_alert", mt5_outage_alert.ops_alert)
    monkeypatch.setattr(mt5_validation_liveness, "get_supabase", _refuse_project)
    mt5_validation_liveness._reset_validation_liveness_state_for_tests()
    yield
    mt5_validation_liveness._reset_validation_liveness_state_for_tests()


# Phase 164.6.6.3 / D-04 — the MT5 deal-history settle loop never sleeps for real.
#
# Every derive and backfill test starts FRESH now: `reset_terminal_state_for_tests`
# (autouse, above) empties the holder registry, so `mt5_history_wait_due` says "wait"
# and `read_mt5_deal_ledger` polls. A real `time.sleep` would add a poll interval to
# each of those tests, and a real clock would busy-spin a never-settling case for the
# whole 30 s budget (RESEARCH Pitfall 1). So the loop gets a per-test fake clock
# whose sleep ADVANCES time instead of waiting (`tests/test_mt5_relogin.py::_FakeClock`'s
# shape, copied rather than imported). This fixture runs first, so a test that wants
# its own clock patches over it.
class _Mt5ReadFakeClock:
    def __init__(self) -> None:
        self.now = 1_000.0
        self.sleeps: list[float] = []

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


@pytest.fixture(autouse=True)
def _mt5_read_never_sleeps_for_real(monkeypatch):
    from services import mt5_read

    clock = _Mt5ReadFakeClock()
    monkeypatch.setattr(mt5_read, "_clock", clock.monotonic)
    monkeypatch.setattr(mt5_read, "_sleep", clock.sleep)
    return clock


# Phase 164.6.6.3 plan 05 (D-09, D-14) - the MT5 known-server pre-check fails CLOSED,
# so a legacy validate test that submits a made-up broker server would be refused as
# `MT5_SERVER_UNKNOWN` (or, with an empty list, `MT5_GATEWAY_UNCONFIGURED`) before it
# reached its own subject. The suite's synthetic servers are admitted here once. A new
# synthetic server that is not added fails by NAMING `MT5_SERVER_UNKNOWN`, which is the
# loud direction. Each item 9 test sets or deletes `MT5_KNOWN_SERVERS` itself, and its
# own patch wins because this fixture runs first. The tuple was DERIVED, not counted: the
# full `pytest tests/` ran with a list that admitted nothing the suite uses, a spy on
# the refusal's sanitiser recorded every server either validate path refused, and those
# are the entries here. Plan 05 measured the router path (`Broker-Demo`, `MyBroker-Live`);
# plan 06 re-measured it with the worker adapter wired and the only addition was
# `SomeBroker-Live 5` (`test_long_fetch.py`'s master-password case, which reaches
# `Mt5Adapter.validate` for real). `Broker-Live`, which plan 05 expected to be refused on
# the adapter path, never reaches the pre-check: the suites that name it replace the
# adapter's `validate`. Servers that tests name but that never reach the pre-check, such
# as the client-contract suite's, are deliberately absent.
#
# CORRECTED 2026-10-07 (Phase 164.6.6.3.2 D-01): the empty-list refusal named in the first
# sentence now answers `MT5_VALIDATION_UNCONFIGURED`, not `MT5_GATEWAY_UNCONFIGURED`
# (that code is the D-31 arm's alone). Original kept as lineage; nothing else here moved.
_SUITE_MT5_SERVERS = (
    "Broker-Demo",
    "MyBroker-Live",
    "SomeBroker-Live 5",
)


@pytest.fixture(autouse=True)
def _mt5_known_servers_admit_the_suites_synthetic_servers(monkeypatch):
    from services import mt5_probe

    monkeypatch.setenv("MT5_KNOWN_SERVERS", ",".join(_SUITE_MT5_SERVERS))
    mt5_probe._reset_server_unknown_alerts_for_tests()
    yield
    mt5_probe._reset_server_unknown_alerts_for_tests()


# Phase 175 (MT5OFFSET): the MT5 broker clock is resolved by
# ``services.mt5_server_clock.resolve_mt5_server_clock``, which FAILS LOUD when neither
# ``MT5_SERVER_TIME_RULE`` nor ``MT5_SERVER_UTC_OFFSET_S`` is set. Before 175 every site
# read ``int(os.getenv("MT5_SERVER_UTC_OFFSET_S", "0"))`` and a silent "0" was the default.
# At least 54 tests drove the MT5 branch without setting the variable (measured by RESEARCH
# with a simulated fail-loud), so this default reproduces their pre-175 arithmetic EXACTLY
# (the fixed form 0). It is a suite default and nothing more: a test of a rule or of the
# fail-loud table overrides it with its own monkeypatch calls (setenv / delenv), which run
# later in the same test and so win over this fixture.
@pytest.fixture(autouse=True)
def _mt5_server_clock_defaults_to_the_fixed_zero_form(monkeypatch):
    monkeypatch.setenv("MT5_SERVER_UTC_OFFSET_S", "0")
    monkeypatch.delenv("MT5_SERVER_TIME_RULE", raising=False)
    # Phase 217: a shell or CI per-server map must not leak into the MT5 tests.
    monkeypatch.delenv("MT5_SERVER_TIME_RULES", raising=False)


# Phase 134 (smoothed_mtm kill-switch): the v1.14 smoothed THIRD pass ships DARK
# behind SMOOTHED_MTM_ENABLED (services.closed_sets.is_smoothed_mtm_enabled),
# default OFF. The Phase 131-133 tests were written when the pass ran
# unconditionally, so they assert smoothed runs. Rather than silently defaulting
# the flag ON in tests (which would hide the gate), the smoothed-assuming modules
# opt in EXPLICITLY via `pytestmark = pytest.mark.usefixtures("smoothed_mtm_enabled")`
# — making the gate VISIBLE at the top of each such module. A dark-launch test can
# still `monkeypatch.delenv("SMOOTHED_MTM_ENABLED")` in its own body to override
# (the flag is read per-call at job-run time), which is how the kill-switch's
# flag-OFF assertions run inside those same modules.
@pytest.fixture
def smoothed_mtm_enabled(monkeypatch):
    """Enable the SMOOTHED_MTM_ENABLED worker kill-switch for the duration of a
    test (auto-reverted by monkeypatch). See the module note above."""
    monkeypatch.setenv("SMOOTHED_MTM_ENABLED", "true")


FIXTURES_DIR = Path(__file__).parent / "fixtures"


@pytest.fixture
def golden_returns() -> pd.Series:
    """500 trading days of synthetic returns with known statistical properties.

    Constructed so expected metrics can be verified analytically:
    - Mean daily return ~0.05% (annualized ~13%)
    - Std daily return ~1.5% (annualized vol ~24%)
    - Contains a drawdown period (days 200-250) and a recovery
    - Mix of positive and negative days (~55% positive)
    """
    rng = np.random.default_rng(42)
    n_days = 500
    dates = pd.bdate_range("2023-01-01", periods=n_days)

    # Normal returns with slight positive drift
    base_returns = rng.normal(0.0005, 0.015, n_days)

    # Inject a drawdown period (days 200-250)
    base_returns[200:230] = rng.normal(-0.015, 0.02, 30)
    base_returns[230:250] = rng.normal(0.005, 0.01, 20)

    return pd.Series(base_returns, index=dates, name="returns")


@pytest.fixture
def zero_vol_returns() -> pd.Series:
    """Returns with zero volatility — should produce Inf Sharpe."""
    dates = pd.bdate_range("2023-01-01", periods=100)
    return pd.Series(0.001, index=dates, name="returns")


@pytest.fixture
def single_trade_returns() -> pd.Series:
    """Minimum viable: 2 days of returns."""
    dates = pd.bdate_range("2023-01-01", periods=2)
    return pd.Series([0.05, -0.02], index=dates, name="returns")


@pytest.fixture
def empty_returns() -> pd.Series:
    """Empty returns series."""
    return pd.Series(dtype=float, name="returns")


@pytest.fixture
def benchmark_returns() -> pd.Series:
    """BTC-like benchmark returns aligned with golden_returns dates."""
    rng = np.random.default_rng(123)
    dates = pd.bdate_range("2023-01-01", periods=500)
    return pd.Series(
        rng.normal(0.0003, 0.025, 500),
        index=dates,
        name="BTC",
    )


@pytest.fixture
def sample_trades() -> list[dict]:
    """Realistic trade records for testing transforms."""
    return [
        {"timestamp": "2023-01-02T10:00:00Z", "symbol": "BTCUSDT", "side": "buy", "price": "16500.00", "quantity": "0.1", "fee": "1.65", "order_type": "market"},
        {"timestamp": "2023-01-02T14:00:00Z", "symbol": "BTCUSDT", "side": "sell", "price": "16600.00", "quantity": "0.1", "fee": "1.66", "order_type": "market"},
        {"timestamp": "2023-01-03T09:00:00Z", "symbol": "BTCUSDT", "side": "buy", "price": "16550.00", "quantity": "0.2", "fee": "3.31", "order_type": "limit"},
        {"timestamp": "2023-01-03T15:00:00Z", "symbol": "BTCUSDT", "side": "sell", "price": "16400.00", "quantity": "0.2", "fee": "3.28", "order_type": "market"},
        {"timestamp": "2023-01-04T11:00:00Z", "symbol": "BTCUSDT", "side": "buy", "price": "16450.00", "quantity": "0.15", "fee": "2.47", "order_type": "limit"},
        {"timestamp": "2023-01-04T16:00:00Z", "symbol": "BTCUSDT", "side": "sell", "price": "16700.00", "quantity": "0.15", "fee": "2.51", "order_type": "market"},
    ]


# ---------------------------------------------------------------------------
# Phase 06 (allocator-api-ingestion): api_keys row factory for worker tests
# ---------------------------------------------------------------------------
# Added for plan 06-02. Allocator worker tests need a shape-correct api_keys
# row (the worker's preflight loads by id and reads exchange, user_id,
# is_active, sync_status, sync_error, api_key_encrypted, dek_encrypted,
# kek_version, last_429_at). Keep the default shape permissive; tests
# override per case via keyword args.

@pytest.fixture
def api_key_row_factory():
    """Return a dict shaped like an api_keys row for worker tests."""
    def _make(**overrides):
        row = {
            "id": "00000000-0000-0000-0000-000000000001",
            "user_id": "00000000-0000-0000-0000-000000000aaa",
            "exchange": "binance",
            "label": "test-key",
            "is_active": True,
            "api_key_encrypted": "enc",
            "dek_encrypted": "enc",
            "sync_status": "idle",
            "sync_error": None,
            "kek_version": 1,
            "last_429_at": None,
            "last_sync_at": None,
        }
        row.update(overrides)
        return row
    return _make


# ---------------------------------------------------------------------------
# Phase 12 / METRICS-13 — golden_252d cross-runtime parity fixtures
# ---------------------------------------------------------------------------
# Read the deterministic 252-day input parquet + the committed expected JSON
# (regenerated via `python -m tests.fixtures.regen_golden` from analytics-service/).
# See .planning/phases/12-backend-metric-contracts/12-09-PLAN.md for the contract.

@pytest.fixture
def golden_252d_input() -> dict:
    """Read the deterministic 252-day input fixture (returns + benchmark).

    Audit H-0752: pin the column list and ASSERT the dtype. The cross-runtime
    parity assertions run at 1e-12 / 1e-9 tolerances, so a silent dtype drift
    in ``regen_golden.py`` (e.g. float32 instead of float64) would trip them
    under environment-only changes with no schema signal. ``columns=`` fails
    loudly if a column is renamed; the dtype assert fails loudly on drift —
    deliberately NOT an ``.astype`` cast, which would upcast lossy float32 back
    to float64 and MASK the very drift we want to surface.
    """
    df = pd.read_parquet(
        FIXTURES_DIR / "golden_252d_input.parquet",
        columns=["returns", "benchmark"],
    )
    assert df["returns"].dtype == np.float64 and df["benchmark"].dtype == np.float64, (
        f"golden_252d_input.parquet dtype drift: returns={df['returns'].dtype}, "
        f"benchmark={df['benchmark'].dtype} (expected float64 — regenerate via "
        "`python -m tests.fixtures.regen_golden`)"
    )
    return {
        "returns": df["returns"],
        "benchmark": df["benchmark"],
    }


@pytest.fixture
def golden_252d_expected() -> dict:
    """Read the committed expected metrics output (metrics_json + sibling kinds)."""
    return json.loads((FIXTURES_DIR / "golden_252d_expected.json").read_text())


# ── live-DB transport retries: visible on a GREEN run ────────────────────────
#
# Phase 164.9 plan 05 review. `tests/live_db_transport.py`'s bounded retry logs a
# WARNING per retry, and its stated contract is that "a run that retried is
# DISTINGUISHABLE from one that did not" — the whole justification for a retry
# over a bare re-run. But pytest CAPTURES log records and renders them only in the
# report of a FAILING test, and this repo's `pytest.ini` sets no `log_cli`. So on
# exactly the run where it matters — a shared-TEST transport fault absorbed by
# attempt 2, suite GREEN — the warning printed nothing and the degrading gateway
# was laundered into a slow pass.
#
# The summary line below is emitted UNCONDITIONALLY, including the "0" case, so
# the absence of retries is itself a measurement rather than an absence of output.
# Chosen over turning `log_cli` on in `pytest.ini`, which would change the
# rendering of the whole ~6k-test suite for one module's benefit.
#
# xdist: retries happen in WORKER processes, whose terminal writes are never
# shown. Each worker ships its counters through `config.workeroutput` at
# sessionfinish; the controller accumulates them as each node goes down. In a
# serial run `pytest_testnodedown` never fires and the controller's own counters
# are the whole story, so the two paths never double-count.
_LIVE_DB_RETRY_FROM_WORKERS = {"retries": 0, "calls": 0}


def pytest_sessionfinish(session, exitstatus):
    workeroutput = getattr(session.config, "workeroutput", None)
    if workeroutput is None:
        return  # controller (or a serial run): counted in the summary hook below
    from tests.live_db_transport import retry_stats

    retries, calls = retry_stats()
    workeroutput["live_db_retries"] = retries
    workeroutput["live_db_retry_calls"] = calls


class _LiveDbRetryNodeCollector:
    """`pytest_testnodedown` is an XDIST hookspec. Declaring it unconditionally in
    a conftest makes pluggy raise `PluginValidationError: unknown hook` whenever
    xdist is absent or switched off (`-p no:xdist`), so it is registered only when
    xdist is actually active."""

    def pytest_testnodedown(self, node, error):
        workeroutput = getattr(node, "workeroutput", None) or {}
        _LIVE_DB_RETRY_FROM_WORKERS["retries"] += workeroutput.get("live_db_retries", 0)
        _LIVE_DB_RETRY_FROM_WORKERS["calls"] += workeroutput.get(
            "live_db_retry_calls", 0
        )


def pytest_configure(config):
    if config.pluginmanager.hasplugin("xdist"):
        config.pluginmanager.register(_LiveDbRetryNodeCollector(), "live-db-retry-nodes")


def live_db_retry_summary_line() -> str:
    """The exact line `pytest_terminal_summary` writes. Split out so it can be
    asserted against a REAL run's stdout rather than re-spelled in a test."""
    from tests.live_db_transport import retry_stats

    retries, calls = retry_stats()
    retries += _LIVE_DB_RETRY_FROM_WORKERS["retries"]
    calls += _LIVE_DB_RETRY_FROM_WORKERS["calls"]
    return f"live-db transport: {retries} retry/retries across {calls} call(s)"


def pytest_terminal_summary(terminalreporter):
    terminalreporter.write_line(live_db_retry_summary_line())
    # Phase 166 D-07: the quantstats AST gate's census, printed on EVERY run. A
    # print() inside a passing test is captured and never reaches a green CI log
    # (166-RESEARCH Pitfall 5), so the census is written here. It is a pure
    # function of source text, so the controller computes it directly; no xdist
    # aggregation is needed. Extend THIS hook: a second definition in this file
    # would silently shadow it. `safe_census_lines` turns a census that cannot be
    # built into one named line instead of an INTERNALERROR (review IN-06).
    from tests.qstats_gate import safe_census_lines

    for line in safe_census_lines():
        terminalreporter.write_line(line)
