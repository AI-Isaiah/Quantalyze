"""Tests for services/mt5_validation_liveness.py (Phase 164.6.8 plan 06, D-09).

WHY these properties matter (Rule 9: a test that cannot fail when the business
logic changes is wrong):

* a wedged or logged-out VALIDATION terminal was noticed only when a client's key
  failed to validate -- the tracer proves the monitor tick now pages the founder
  for it at the existing threshold, through the shared tracker;
* the probe runs on a cadence against a terminal that holds CLIENT accounts between
  scrubs, so it must never log in, never change the account, never delay a real
  validation (busy is a skip) and never write a handover row;
* a terminal held through EVERY tick, or a gateway nobody configured, is not proven
  alive -- both extend the run and page, they do not read as healthy;
* the probe and the reader run inside the monitor loop; a raise there reaches
  ``_crash_handler`` and stops the dispatch, watchdog and enqueue loops behind a
  green ``/health``;
* the reader exists because ``_alert_scrub_failed`` captures at WRITE time and
  nothing read the ROW back: a skipped scrub leaves a client's saved login on the
  terminal.

Each reader below was neutered, observed RED by name, and restored byte-identical.
See the plan 06 SUMMARY.
"""

from __future__ import annotations

import ast
import asyncio
import hashlib
import inspect
import logging
import textwrap
import threading
import types
from collections.abc import Iterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from services import (
    mt5_concurrency,
    mt5_outage_alert,
    mt5_session_episodes,
    mt5_session_monitor,
    mt5_validation_liveness,
    ops_alert,
)
from services.mt5_client import (
    HOLDER_HOUSE,
    HOLDER_VALIDATION,
    Mt5Client,
    _note_terminal_holder,
    mt5_terminal_key,
    mt5_terminal_holder,
)
from services.mt5_handover import SITE_VALIDATION_LIVENESS
from tests.budget_rendezvous import expire_budget_when_reached
from tests.test_mt5_relogin import (  # noqa: F401 - _reset_state is an autouse fixture
    _FakeMt5,
    _heal_guard_defects,
    _info_tuple,
    _reset_state,
)

_CADENCE_S = 600.0
_THRESHOLD = mt5_session_episodes.blind_run_escalation_threshold(_CADENCE_S)
assert _THRESHOLD == 6, "the tracer arithmetic below is ceil(3600 / 600)"

_VALIDATION_SOURCE = "mt5_validation_terminal"
_JOBS_SOURCE = "mt5_jobs_terminal"

# Values that must never appear in a log line. The host is a private IP literal so
# `is_private_gateway_host` admits it.
_HOST = "10.77.66.55"
_PORT = "19183"
_LOGIN = "5551234"
_SERVER = "Hostile-Server-9"

_DARK = {"initialize": False, "last_error": (-6, "no authorized account")}
_IPC_FAULT = {"initialize": False, "last_error": (-10005, "IPC timeout")}
_AUTHORIZED = {"initialize": True}


@pytest.fixture(autouse=True)
def _validation_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MT5_ENABLED", "true")
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_HOST", _HOST)
    monkeypatch.setenv("MT5_VALIDATION_GATEWAY_PORT", _PORT)
    monkeypatch.setenv("MT5_LOGIN", _LOGIN)
    monkeypatch.setenv("MT5_SERVER", _SERVER)


@pytest.fixture(autouse=True)
def _jobs_heal_is_a_noop(monkeypatch: pytest.MonkeyPatch) -> None:
    """The jobs heal is not the subject: the tick runs it first, and an
    unconfigured jobs terminal would otherwise feed the JOBS role."""

    async def _noop(**_kwargs: Any) -> None:
        return None

    monkeypatch.setattr(mt5_session_monitor, "heal_mt5_terminal_session", _noop)


def _install_probe_client(
    monkeypatch: pytest.MonkeyPatch, scenario: dict[str, Any]
) -> tuple[_FakeMt5, list[tuple[str, int, int]]]:
    """Point the probe's `Mt5Client` at the REAL client wired to an in-memory wire.

    Returns ``(fake, constructions)``; ``constructions`` records
    ``(host, port, thread_ident)``, which makes "built INSIDE the thread" a
    measurement rather than a reading of the source."""
    fake = _FakeMt5(scenario)
    constructions: list[tuple[str, int, int]] = []

    def _connect(*, host: str, port: int, timeout: float) -> _FakeMt5:
        return fake

    def _factory(host: str, port: int, **kwargs: Any) -> Mt5Client:
        constructions.append((host, port, threading.get_ident()))
        return Mt5Client(host, port, _connect=_connect, **kwargs)

    monkeypatch.setattr(mt5_validation_liveness, "Mt5Client", _factory)
    return fake, constructions


def _validation_pages(pages: list[Any]) -> list[Any]:
    return [p for p in pages if p.source == _VALIDATION_SOURCE]


async def _ticks(n: int) -> None:
    for _ in range(n):
        await mt5_session_monitor.run_mt5_session_monitor_tick()


# --------------------------------------------------------------------------- #
# TRACER (Task 1)
# --------------------------------------------------------------------------- #


async def test_TRACER_a_validation_terminal_reading_dark_for_the_threshold_pages_through_the_tick(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """The whole slice: tick -> probe -> lease -> credential-free probe -> classify
    -> tracker -> ``ops_alert.page``. One page, source ``mt5_validation_terminal``,
    cause ``dark``, after exactly ``ceil(3600 / 600)`` ticks and not before."""
    _install_probe_client(monkeypatch, _DARK)

    await _ticks(_THRESHOLD - 1)
    assert _validation_pages(mt5_outage_pages) == [], (
        "paged before the threshold -- a terminal that blips once must not page"
    )

    await _ticks(1)
    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == "dark"
    assert page.event == "outage"
    assert [p for p in mt5_outage_pages if p.source == _JOBS_SOURCE] == [], (
        "the validation terminal's outage must not be filed under the jobs role"
    )


async def test_the_probe_takes_the_VALIDATION_key_with_a_short_bounded_wait_for_the_validation_holder(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Which terminal is leased, how long it waits, and who it claims to be are the
    whole safety argument (T-164.6.8-26): a long or unbounded wait would queue the
    probe ahead of a human's validation."""
    _install_probe_client(monkeypatch, _AUTHORIZED)
    acquisitions: list[tuple[Any, ...]] = []
    real = mt5_validation_liveness.mt5_terminal_lease

    @asynccontextmanager
    async def _counting(terminal_key: str, *, wait_s=None, holder=None, site=None):
        acquisitions.append((terminal_key, wait_s, holder, site))
        async with real(terminal_key, wait_s=wait_s, holder=holder, site=site):
            yield

    monkeypatch.setattr(mt5_validation_liveness, "mt5_terminal_lease", _counting)

    await mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S)

    assert acquisitions == [
        (
            mt5_terminal_key(_HOST, int(_PORT)),
            mt5_validation_liveness._MT5_RELOGIN_LEASE_WAIT_DEFAULT_S,
            HOLDER_VALIDATION,
            SITE_VALIDATION_LIVENESS,
        )
    ]
    assert 0 < acquisitions[0][1] <= 5.0, "the acquire must stay SHORT and bounded"


async def test_the_client_is_built_inside_the_thread_not_on_the_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`rpyc.classic.connect` has no timeout of its own; only the caller's
    `wait_for` bounds it, and only if the construction is off the loop."""
    _, constructions = _install_probe_client(monkeypatch, _AUTHORIZED)

    await mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S)

    [(host, port, thread_id)] = constructions
    assert (host, port) == (_HOST, int(_PORT))
    assert thread_id != threading.get_ident()


async def test_a_read_only_probe_records_NO_handover_row(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The lease records a handover only when the terminal's holder CHANGED across
    the hold. The probe logs nothing in, so a terminal last held by the house
    account is still held by it afterwards. Pre-stamping the registry makes this
    non-vacuous: an empty registry would also record nothing."""
    _install_probe_client(monkeypatch, _AUTHORIZED)
    recorded: list[dict[str, Any]] = []

    async def _spy(**kwargs: Any) -> None:
        recorded.append(kwargs)

    monkeypatch.setattr(mt5_concurrency, "record_mt5_terminal_handover", _spy)
    key = mt5_terminal_key(_HOST, int(_PORT))
    async with mt5_concurrency.mt5_terminal_lease(
        key, holder=HOLDER_HOUSE, site="session_heal"
    ):
        _note_terminal_holder(key, holder=HOLDER_HOUSE, stage="login")
    assert len(recorded) == 1, "the pre-stamp must itself be seen as a handover"
    recorded.clear()

    await mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S)

    assert recorded == []
    assert mt5_terminal_holder(key) == HOLDER_HOUSE


# --------------------------------------------------------------------------- #
# Task 2 -- edge cases
# --------------------------------------------------------------------------- #


async def test_a_lease_busy_for_every_tick_extends_the_run_and_pages_as_busy_skip(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """A terminal held through every tick is not proven alive. If a busy probe read
    as healthy, a validation terminal stuck inside a hung validation would never
    page."""
    fake, constructions = _install_probe_client(monkeypatch, _AUTHORIZED)
    key = mt5_terminal_key(_HOST, int(_PORT))
    monkeypatch.setattr(
        mt5_validation_liveness, "_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S", 0.01
    )

    async with mt5_concurrency.mt5_terminal_lease(key, holder=HOLDER_VALIDATION):
        # A probe that queued instead of skipping would hang here forever; the
        # outer bound turns that into a failure, not a stuck suite.
        await asyncio.wait_for(_ticks(_THRESHOLD), timeout=10.0)

    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == "busy_skip"
    assert constructions == [], "a busy terminal must not be touched"
    assert fake.round_trips == []


async def test_sf_m1_a_lease_database_outage_is_a_probe_failure_and_never_a_busy_skip(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Phase 230 round 1, SF-M1. ``Mt5TerminalLeaseUnavailableError`` is a busy SUBCLASS,
    so the busy arm used to read a lease-database outage as "somebody is using the
    terminal" and page it as `busy_skip`. The terminal is not busy; the probe could not
    be taken at all, which is the `probe_failed` reading. Driven through the REAL lease
    with a backend that errors, so the classification is the production one."""
    from services import mt5_xlease
    from tests.xlease_fakes import FakeXLeaseBackend

    fake, constructions = _install_probe_client(monkeypatch, _AUTHORIZED)
    outage = FakeXLeaseBackend()
    outage.raises["acquire"] = RuntimeError("connection refused")
    previous = mt5_xlease.set_xlease_backend_for_tests(outage)
    monkeypatch.setattr(
        mt5_validation_liveness, "_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S", 0.01
    )
    readings: list[tuple[str, str]] = []

    async def _spy(role: str, state: str, kind: str, code: object, **_k: object) -> None:
        readings.append((state, kind))

    monkeypatch.setattr(mt5_validation_liveness, "note_outage_reading", _spy)
    try:
        await asyncio.wait_for(
            mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S),
            timeout=10.0,
        )
    finally:
        mt5_xlease.set_xlease_backend_for_tests(previous)

    assert readings == [
        (mt5_session_episodes.STATE_NOT_MEASURED, mt5_validation_liveness.KIND_PROBE_FAILED)
    ], readings
    assert constructions == [], "the terminal must not be touched without the lease"


async def test_sf_m1_a_genuinely_refused_lease_is_still_a_busy_skip(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The control for the test above: the database ANSWERED, another process holds the
    terminal, and the existing `busy_skip` reading is unchanged."""
    import uuid

    from services import mt5_xlease
    from tests.xlease_fakes import FakeXLeaseBackend

    _install_probe_client(monkeypatch, _AUTHORIZED)
    held = FakeXLeaseBackend()
    key = mt5_terminal_key(_HOST, int(_PORT))
    assert await held.acquire(
        mt5_xlease.terminal_lease_digest(key), uuid.uuid4(), "house", "derive", 3600
    )
    previous = mt5_xlease.set_xlease_backend_for_tests(held)
    monkeypatch.setattr(
        mt5_validation_liveness, "_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S", 0.01
    )
    readings: list[str] = []

    async def _spy(role: str, state: str, kind: str, code: object, **_k: object) -> None:
        readings.append(kind)

    monkeypatch.setattr(mt5_validation_liveness, "note_outage_reading", _spy)
    try:
        await asyncio.wait_for(
            mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S),
            timeout=10.0,
        )
    finally:
        mt5_xlease.set_xlease_backend_for_tests(previous)

    assert readings == [mt5_session_episodes.KIND_BUSY_SKIP], readings


async def test_an_unconfigured_validation_gateway_is_counted_and_pages_at_the_threshold(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """Never a silent skip: a validation gateway nobody configured is the exact
    state in which the terminal is unwatched."""
    monkeypatch.delenv("MT5_VALIDATION_GATEWAY_HOST")
    _, constructions = _install_probe_client(monkeypatch, _AUTHORIZED)

    await _ticks(_THRESHOLD - 1)
    assert _validation_pages(mt5_outage_pages) == []
    await _ticks(1)

    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == "gateway_not_configured"
    assert constructions == []


async def test_dark_for_the_threshold_then_authorized_pages_once_then_recovers_once_and_leaves_the_jobs_role_alone(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """D-04 / D-06 for the validation role: one outage page, then exactly one
    recovered notice on the first MEASURED authorized reading. The jobs role is
    keyed separately and must not be touched by either."""
    _install_probe_client(monkeypatch, _DARK)
    await _ticks(_THRESHOLD)
    assert [p.event for p in _validation_pages(mt5_outage_pages)] == ["outage"]

    _install_probe_client(monkeypatch, _AUTHORIZED)
    await _ticks(3)

    pages = _validation_pages(mt5_outage_pages)
    assert [p.event for p in pages] == ["outage", "recovered"]
    assert pages[1].cause == "recovered_from_dark"
    assert [p for p in mt5_outage_pages if p.source == _JOBS_SOURCE] == []


async def test_an_ipc_fault_pages_with_its_own_cause(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """`-10005` means the bridge answered and the terminal did not: a different
    remedy from `-6`, so a different cause."""
    _install_probe_client(monkeypatch, _IPC_FAULT)
    await _ticks(_THRESHOLD)
    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == "ipc_fault"
    assert "-10,005" in page.detail, "the code must survive the digit scrub"


async def test_a_probe_that_raises_is_a_counted_not_measured_reading_and_nothing_raises(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """A gateway that refuses the connection is an outage on that terminal, not an
    excuse to skip the reading; and a raise here would stop the worker loops."""

    def _boom(*_a: Any, **_k: Any) -> Any:
        raise ConnectionRefusedError("refused")

    monkeypatch.setattr(mt5_validation_liveness, "Mt5Client", _boom)

    await _ticks(_THRESHOLD)  # must not raise

    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == mt5_validation_liveness.KIND_PROBE_FAILED


async def test_a_probe_that_hangs_past_its_bound_is_counted_as_budget_abandoned(
    monkeypatch: pytest.MonkeyPatch, mt5_outage_pages: list[Any]
) -> None:
    """The thread is not cancelled by `wait_for`; the lease release fences it. The
    reading is `budget_abandoned`: unknowable, so it extends the run."""
    release = threading.Event()

    def _hang(host: str, port: int) -> tuple[str, int | None]:
        release.wait(5.0)
        return ("already_authorized", None)

    monkeypatch.setattr(mt5_validation_liveness, "_probe_blocking", _hang)
    monkeypatch.setattr(mt5_validation_liveness, "_PROBE_THREAD_BOUND_S", 0.05)
    try:
        await _ticks(_THRESHOLD)
    finally:
        release.set()

    [page] = _validation_pages(mt5_outage_pages)
    assert page.cause == "budget_abandoned"


@pytest.mark.parametrize(
    "scenario", [_DARK, _IPC_FAULT, _AUTHORIZED], ids=["dark", "ipc_fault", "authorized"]
)
async def test_the_probe_never_logs_in_never_sends_a_credential_and_never_clears_the_scrub_mark(
    monkeypatch: pytest.MonkeyPatch, scenario: dict[str, Any]
) -> None:
    """T-164.6.8-25. Asserted on the mocked wire, not on the source: every
    `initialize` the terminal saw was the bare, credential-free form, and the
    scrub-owed mark the 164.6.6.1 scrub owns is exactly as it was."""
    from services.mt5_client import mt5_scrub_owed, note_mt5_scrub_owed

    fake, _ = _install_probe_client(monkeypatch, scenario)
    key = mt5_terminal_key(_HOST, int(_PORT))
    note_mt5_scrub_owed(key)

    await _ticks(2)

    assert fake.initialize_kwargs, "the probe must have reached the terminal"
    for kwargs in fake.initialize_kwargs:
        assert not ({"login", "password", "server"} & set(kwargs)), kwargs
    assert fake.credentialed_accepted is False
    assert "login" not in fake.call_order
    assert mt5_scrub_owed(key) is True, "the probe cleared the scrub-owed mark"


@pytest.mark.asyncio
async def test_307_the_validation_terminal_logs_its_build_on_each_check(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    info = _info_tuple("TerminalInfo", 22, build=6230, connected=True)
    _install_probe_client(monkeypatch, {"initialize": True, "terminal_info": info})
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.mt5_relogin"):
        await _ticks(2)
    lines = [r.getMessage() for r in caplog.records if "terminal build" in r.getMessage()]
    assert len(lines) == 2, lines
    assert all("6230" in line and "validation" in line for line in lines)



async def test_no_log_line_carries_the_host_port_login_or_server(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """T-164.6.8-27: kinds and codes only, on the happy path, the dark path and the
    raising path alike."""
    caplog.set_level(logging.DEBUG)
    _install_probe_client(monkeypatch, _DARK)
    await _ticks(2)

    def _boom(*_a: Any, **_k: Any) -> Any:
        raise ConnectionRefusedError(f"{_HOST}:{_PORT} {_LOGIN} {_SERVER}")

    monkeypatch.setattr(mt5_validation_liveness, "Mt5Client", _boom)
    await _ticks(1)

    own = [
        r
        for r in caplog.records
        if r.name == "quantalyze.analytics.mt5_validation_liveness"
    ]
    assert own, "the module logged nothing, so this test measured nothing"
    for record in own:
        text = record.getMessage()
        for secret in (_HOST, _PORT, _LOGIN, _SERVER):
            assert secret not in text, text


# --------------------------------------------------------------------------- #
# The never-raises shape (T-164.6.8-28), by the ONE shared predicate
# --------------------------------------------------------------------------- #

_GUARDED = (
    mt5_validation_liveness.probe_validation_terminal,
    mt5_validation_liveness.read_unscrubbed_validation_terminal,
    # Phase 246 ALERTREADERS (SCRUB-F6): the two new coroutines carry the same shape.
    mt5_validation_liveness.note_scrub_reader_failure,
    mt5_validation_liveness._note_scrub_reader_success,
)


@pytest.mark.parametrize("symbol", _GUARDED, ids=lambda s: s.__name__)
def test_the_public_coroutines_satisfy_the_SHARED_never_raises_predicate(
    symbol: Any,
) -> None:
    source = textwrap.dedent(inspect.getsource(symbol))
    assert _heal_guard_defects(source, required_names=()) == [], symbol.__name__


async def test_the_tick_survives_a_probe_that_raises_past_its_own_guard(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Belt and braces: even if the probe's own guard were narrowed one day, the
    tick's outer guard contains it and the loop continues."""

    async def _escapes(**_kwargs: Any) -> None:
        raise RuntimeError("escaped")

    monkeypatch.setattr(mt5_session_monitor, "probe_validation_terminal", _escapes)
    await mt5_session_monitor.run_mt5_session_monitor_tick()  # must not raise


async def test_the_tick_bounds_the_probe_with_its_own_wait_for(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A probe that hangs INSIDE its own guard (the lease, the tracker's page) must
    cost the tick at most its bound, and be said aloud."""

    async def _hangs(**_kwargs: Any) -> None:
        await asyncio.sleep(30)

    monkeypatch.setattr(mt5_session_monitor, "probe_validation_terminal", _hangs)
    monkeypatch.setattr(mt5_session_monitor, "PROBE_TICK_BOUND_S", 0.05)
    caplog.set_level(logging.WARNING)

    await mt5_session_monitor.run_mt5_session_monitor_tick()

    assert any(
        "validation terminal probe did not complete" in r.getMessage()
        for r in caplog.records
    )


async def test_a_validation_probe_that_always_overruns_its_tick_bound_pages_at_the_threshold(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    mt5_outage_pages: list[Any],
) -> None:
    """Phase 245 ALERTPAGE (ALRT-04 / WR05). A probe whose `wait_for` bites on EVERY
    tick never reaches the tracker by itself, so before this phase it left one
    WARNING per tick that no rule sees and never paged. The monitor's probe-bound
    arm now logs at ERROR and feeds a `tick_deadline` reading, so such a terminal
    pages at the existing threshold and not before."""

    async def _hangs(**_kwargs: Any) -> None:
        await asyncio.sleep(30)

    monkeypatch.setattr(mt5_session_monitor, "probe_validation_terminal", _hangs)
    monkeypatch.setattr(mt5_session_monitor, "PROBE_TICK_BOUND_S", 0.05)
    caplog.set_level(logging.WARNING)

    await _ticks(_THRESHOLD - 1)
    assert _validation_pages(mt5_outage_pages) == [], (
        "paged before the threshold -- a probe that overruns once must not page"
    )

    await _ticks(1)
    pages = _validation_pages(mt5_outage_pages)
    assert len(pages) == 1, f"paged {len(pages)} times at the threshold, expected 1"
    assert pages[0].event == "outage"
    assert pages[0].cause == "tick_deadline"

    errors = [
        r
        for r in caplog.records
        if "validation terminal probe did not complete" in r.getMessage()
        and r.levelno == logging.ERROR
    ]
    assert len(errors) == _THRESHOLD, (
        f"{len(errors)} ERROR records for {_THRESHOLD} overruns; a WARNING arm "
        "reaches no Sentry rule"
    )
    assert [p for p in mt5_outage_pages if p.source == _JOBS_SOURCE] == [], (
        "the validation terminal's outage must not be filed under the jobs role"
    )


def test_the_probe_runs_after_the_jobs_heal_in_the_tick_source() -> None:
    """Order is part of the design: the cadence argument (the call cannot pre-empt
    the heal's own abandon arm) only holds if the probe comes AFTER the heal."""
    source = inspect.getsource(mt5_session_monitor.run_mt5_session_monitor_tick)
    heal = source.index("heal_mt5_terminal_session(")
    probe = source.index("probe_validation_terminal(")
    assert heal < probe


# --------------------------------------------------------------------------- #
# Task 3 -- the reader of non-scrubbed mt5_terminal_scrub rows (D-09 (b))
# --------------------------------------------------------------------------- #

_SCRUB_SOURCE = "mt5_terminal_scrub"
_T0 = "2026-10-13T12:00:00+00:00"
_T1 = "2026-10-13T13:00:00+00:00"


class _Resp:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _ScrubSink:
    """A fake `cron_runs` that answers the reader's cursor query honestly: it keeps
    a list of rows, applies the recorded `gte` lower bound on `completed_at`, sorts
    by the recorded `order` calls and cuts to the recorded `limit`, and records
    exactly what was asked."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []
        self.selected: list[str] = []
        self.filters: list[tuple[str, Any]] = []
        self.gte_filters: list[tuple[str, Any]] = []
        self.orders: list[tuple[str, bool]] = []
        self.limits: list[int] = []
        self.raises: Exception | None = None
        self._pending_gte: list[tuple[str, Any]] = []
        self._pending_orders: list[tuple[str, bool]] = []
        self._pending_limit: int | None = None

    @property
    def newest(self) -> dict[str, Any] | None:
        return self.rows[-1] if self.rows else None

    @newest.setter
    def newest(self, row: dict[str, Any] | None) -> None:
        """Existing tests set ONE row; the sink then holds exactly that row."""
        self.rows = [row] if row is not None else []

    def table(self, name: str) -> "_ScrubSink":
        assert name == "cron_runs"
        # One query per `table()` call: forget the previous query's shape.
        self._pending_gte: list[tuple[str, Any]] = []
        self._pending_orders: list[tuple[str, bool]] = []
        self._pending_limit: int | None = None
        return self

    def select(self, columns: str) -> "_ScrubSink":
        self.selected.append(columns)
        return self

    def eq(self, column: str, value: Any) -> "_ScrubSink":
        self.filters.append((column, value))
        return self

    def gte(self, column: str, value: Any) -> "_ScrubSink":
        self.gte_filters.append((column, value))
        self._pending_gte.append((column, value))
        return self

    def order(self, column: str, *, desc: bool = False) -> "_ScrubSink":
        self.orders.append((column, desc))
        self._pending_orders.append((column, desc))
        return self

    def limit(self, count: int) -> "_ScrubSink":
        self.limits.append(count)
        self._pending_limit = count
        return self

    def execute(self) -> _Resp:
        if self.raises is not None:
            raise self.raises
        found = list(self.rows)
        for column, bound in self._pending_gte:
            floor = datetime.fromisoformat(bound)
            found = [r for r in found if datetime.fromisoformat(r[column]) >= floor]
        # A stable multi-key sort: apply the LAST order key first.
        for column, desc in reversed(self._pending_orders):
            found.sort(
                key=lambda r, c=column: (
                    datetime.fromisoformat(r[c]) if c == "completed_at" else r[c]
                ),
                reverse=desc,
            )
        if self._pending_limit is not None:
            found = found[: self._pending_limit]
        return _Resp(found)


def _row(row_id: str, kind: str, completed_at: str = _T0, **extra: Any) -> dict[str, Any]:
    metadata = {
        "schema_version": 1,
        "kind": kind,
        "terminal_role": "validation",
        "site": "terminal_scrub",
        "refused": 0,
        "accounts_deleted": 1,
        "accounts_missing": 0,
        "accounts_errors": 0,
        "trades_deleted": 2,
        "trades_errors": 0,
        "profile_accounts_found": 0,
        "profile_errors": 0,
        "relaunch_status": "verified",
        "records_account_number": False,
    }
    metadata.update(extra)
    return {"id": row_id, "completed_at": completed_at, "metadata": metadata}


@pytest.fixture
def scrub_sink(monkeypatch: pytest.MonkeyPatch) -> _ScrubSink:
    sink = _ScrubSink()
    monkeypatch.setattr(mt5_validation_liveness, "get_supabase", lambda: sink)
    # The cold-start bound is `_utcnow() - _COLD_LOOKBACK_S`: pin the clock five
    # minutes after `_T0` so the rows these tests write are inside the lookback.
    monkeypatch.setattr(
        mt5_validation_liveness,
        "_utcnow",
        lambda: datetime.fromisoformat(_T0) + timedelta(minutes=5),
    )
    return sink


def _cause(kind: str, row_id: str) -> str:
    """A row's page cause, computed independently of the module under test:
    `<kind>:<md5-8 of the row id>` (Phase 246 SCRUB-N3)."""
    return f"{kind}:{hashlib.md5(row_id.encode()).hexdigest()[:8]}"


def _at(minutes: int) -> str:
    """A scrub row's `completed_at`, `minutes` after `_T0`."""
    return (datetime.fromisoformat(_T0) + timedelta(minutes=minutes)).isoformat()


def _scrub_pages(pages: list[Any]) -> list[Any]:
    return [p for p in pages if p.source == _SCRUB_SOURCE]


async def _read() -> None:
    await mt5_validation_liveness.read_unscrubbed_validation_terminal()


async def test_a_refused_row_pages_once_with_its_kind_as_the_cause_and_its_completion_time(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """The write-time alert reaches nobody if nothing reads the row: a refused
    scrub leaves a client's saved login on the terminal."""
    scrub_sink.newest = _row("r1", "refused")
    await _read()

    [page] = _scrub_pages(mt5_outage_pages)
    assert (page.cause, page.event) == (_cause("refused", "r1"), "outage")
    assert page.since is not None and page.since.isoformat() == _T0
    assert "kind=refused" in page.detail


async def test_the_reader_selects_only_the_three_columns_it_needs_for_the_scrub_cron(
    scrub_sink: _ScrubSink,
) -> None:
    """A wider select would pull a row's whole metadata into memory for nothing, and
    the cron_name filter is what keeps it off the heartbeat and episode rows."""
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    assert scrub_sink.selected == ["id,completed_at,metadata"]
    assert scrub_sink.filters == [("cron_name", "mt5_terminal_scrub")]
    # Phase 246 (SCRUB-CURSOR): the query is now a bounded, ordered cursor read. A
    # cold read is bounded below by the lookback and newest first; both orders are
    # asked for, so a tie on `completed_at` is still totally ordered.
    assert [column for column, _ in scrub_sink.gte_filters] == ["completed_at"]
    assert scrub_sink.orders == [("completed_at", True), ("id", True)]
    assert scrub_sink.limits == [mt5_validation_liveness._SCRUB_BATCH_LIMIT]


async def test_the_same_row_read_on_the_next_tick_does_not_page_again(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    await _read()
    await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 1


async def test_a_newer_failed_row_pages_again_with_its_own_cause(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    scrub_sink.newest = _row("r2", "failed", _T1)
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("refused", "r1"),
        _cause("failed", "r2"),
    ]


async def test_a_newer_scrubbed_row_after_a_page_sends_exactly_one_recovered_notice(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    scrub_sink.newest = _row("r1", "relaunch_unverified")
    await _read()
    scrub_sink.newest = _row("r2", "scrubbed", _T1)
    await _read()
    await _read()

    pages = _scrub_pages(mt5_outage_pages)
    assert [(p.event, p.cause) for p in pages] == [
        ("outage", _cause("relaunch_unverified", "r1")),
        ("recovered", "recovered_from_" + _cause("relaunch_unverified", "r1")),
    ]
    assert pages[1].since is not None and pages[1].since.isoformat() == _T0


async def test_a_scrubbed_newest_row_with_nothing_paged_sends_nothing(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """A recovered notice with no outage page before it tells the founder about an
    outage they never heard of."""
    scrub_sink.newest = _row("r1", "scrubbed")
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []


# -- Phase 246 ALERTREADERS (SCRUB-CURSOR, SCRUB-N3): every row, each its own page -- #

_T2 = "2026-10-13T14:00:00+00:00"


async def _confirms(_event_id: str, _timeout: float) -> bool:
    """Stands in for ``sentry_ack.confirmed``: Sentry answered the event 2xx."""
    return True


def _captured(spy: Any) -> list[str]:
    """The event of every Sentry capture, read off its message."""
    return [
        c.args[0].split("[", 1)[1].split("]", 1)[0]
        for c in spy.capture_message.call_args_list
    ]


class _OpsClock:
    """A monotonic clock the test drives, substituted for `ops_alert.time`."""

    def __init__(self) -> None:
        self.now = 1000.0

    def monotonic(self) -> float:
        return self.now


async def test_a_second_same_kind_failure_twenty_minutes_later_is_admitted_and_credited(
    scrub_sink: _ScrubSink,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SC-2 / SCRUB-N3, through the REAL window and the REAL Sentry credit logic.
    Two `failed` rows twenty minutes apart with no `scrubbed` row between are two
    incidents, and the second must reach a human. Under a bare-kind cause both rows
    shared one `(source, cause, event)` window key and one Sentry fingerprint, so the
    second was suppressed by the hourly window; a window bypass alone would still
    have been swallowed by the per-fingerprint credit rule. The fix is the cause:
    each row's own tag makes a new key, a new credit and a new Sentry issue."""
    from unittest.mock import MagicMock

    spy = MagicMock()
    event_ids = iter(f"synthetic-event-{n}" for n in range(1, 10))
    spy.capture_message.side_effect = lambda *_a, **_k: next(event_ids)
    scopes: list[Any] = []

    def _new_scope() -> Any:
        scope = MagicMock()
        scope.tags = {}
        scope.set_tag.side_effect = lambda k, v: scope.tags.__setitem__(k, v)
        scopes.append(scope)
        cm = MagicMock()
        cm.__enter__.return_value = scope
        cm.__exit__.return_value = False
        return cm

    spy.new_scope.side_effect = _new_scope
    clock = _OpsClock()
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    monkeypatch.setattr(ops_alert, "time", clock)
    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", _confirms)
    monkeypatch.setattr(mt5_validation_liveness, "ops_alert", ops_alert)
    ops_alert._reset_ops_alert_for_tests()
    try:
        row_a = _row("row-a", "failed", _T0)
        row_b = _row("row-b", "failed", _T1)
        with caplog.at_level(logging.ERROR, logger="quantalyze.analytics.ops_alert"):
            scrub_sink.rows = [row_a]
            await _read()
            clock.now += 1200.0  # twenty minutes, inside the hourly window
            scrub_sink.rows = [row_a, row_b]
            await _read()
            await ops_alert._drain_ops_alert_tasks_for_tests()

        tags = [dict(scope.tags) for scope in scopes]
        assert [t["ops_alert_event"] for t in tags] == ["outage", "outage"], tags
        assert [t["ops_alert_cause"] for t in tags] == [
            _cause("failed", "row-a"),
            _cause("failed", "row-b"),
        ]
        assert tags[0]["ops_alert_cause"] != tags[1]["ops_alert_cause"]
        assert spy.capture_message.call_count == 2, "the second failure was suppressed"
        credited = {key[1] for key in ops_alert._sentry_credited_at}
        assert credited == {_cause("failed", "row-a"), _cause("failed", "row-b")}, (
            "the second capture was not credited by the Sentry credit logic"
        )
        assert not [
            r for r in caplog.records if "inside_rule_interval" in r.getMessage()
        ], "the second capture fell inside the Sentry rule's interval"
    finally:
        ops_alert._reset_ops_alert_for_tests()


async def test_three_rows_written_between_ticks_are_all_paged_oldest_first(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """SCRUB-CURSOR. The reader selected the NEWEST row, so three failures written
    inside one tick interval were one page and two silent ones: a client's saved
    login left on the terminal, reported once. The sink holds the rows out of order
    on purpose, so the order is the reader's, not the fixture's."""
    scrub_sink.rows = [
        _row("r3", "failed", _T2),
        _row("r1", "refused", _T0),
        _row("r2", "abandoned", _T1),
    ]
    await _read()

    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("refused", "r1"),
        _cause("abandoned", "r2"),
        _cause("failed", "r3"),
    ]
    assert [p.since.isoformat() for p in _scrub_pages(mt5_outage_pages) if p.since] == [
        _T0,
        _T1,
        _T2,
    ]

    await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 3, "a second tick re-paged a row"


def _fresh_process() -> None:
    """A redeploy: the reader's in-process state (cursor, paged row) is forgotten."""
    mt5_validation_liveness._reset_validation_liveness_state_for_tests()


async def test_a_backlog_larger_than_the_batch_drains_over_ticks_without_skipping(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """SCRUB-CURSOR. More rows than one batch must drain, oldest first, over the
    following ticks: none skipped (a missed row is a saved login left on the
    terminal) and none paged twice. The cursor is warmed by a first tick, because a
    COLD start keeps at most one batch (documented limit)."""
    warm = _row("w0", "scrubbed", _at(0))
    scrub_sink.rows = [warm]
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []

    backlog = [_row(f"b{n:02d}", "failed", _at(n)) for n in range(1, 13)]
    scrub_sink.rows = [warm, *backlog]
    expected = [_cause("failed", row["id"]) for row in backlog]
    limit = mt5_validation_liveness._SCRUB_BATCH_LIMIT
    assert limit == 10 and len(backlog) > limit

    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == expected[:limit]
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == expected
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == expected, "a row paged twice"


async def test_rows_sharing_the_cursor_timestamp_are_each_read_once(
    scrub_sink: _ScrubSink,
    mt5_outage_pages: list[Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """PostgREST cannot compare `(completed_at, id)` as a tuple, so the read is `>=`
    the cursor's timestamp and an in-process id set drops the ties already seen.
    Five rows share ONE timestamp and the batch holds two: the already-seen ties
    come back every tick and must neither be paged again nor take a slot from a row
    not yet read (else the cursor would stall on them for good)."""
    warm = _row("w0", "scrubbed", _at(0))
    scrub_sink.rows = [warm]
    await _read()

    ties = [_row(f"t{n}", "failed", _at(10)) for n in range(1, 6)]
    scrub_sink.rows = [warm, *ties]
    monkeypatch.setattr(mt5_validation_liveness, "_SCRUB_BATCH_LIMIT", 2)

    seen_per_tick: list[int] = []
    for _ in range(4):
        before = len(_scrub_pages(mt5_outage_pages))
        await _read()
        seen_per_tick.append(len(_scrub_pages(mt5_outage_pages)) - before)

    assert seen_per_tick == [2, 2, 1, 0], seen_per_tick
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("failed", f"t{n}") for n in range(1, 6)
    ], "a tie was skipped or paged twice"


async def test_cold_start_neither_repages_recovered_history_nor_misses_the_unrecovered_tail(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """SCRUB-CURSOR, the cold start. A redeploy forgets the cursor. It must NOT page
    a row older than the lookback (history), nor a row a later `scrubbed` row
    recovered, and it must NOT miss a failure the previous process could not read:
    the unrecovered tail after the newest `scrubbed` row. Redeploying again with no
    new row re-reads that tail ONCE more (documented), and pages nothing else."""
    old = _row("old", "failed", _at(-180))
    # Only history on the sink: a fresh process pages nothing.
    scrub_sink.rows = [old]
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []

    _fresh_process()
    scrub_sink.rows = [
        old,
        _row("a", "failed", _at(0)),
        _row("b", "scrubbed", _at(1)),
        _row("c", "failed", _at(2)),
    ]
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [_cause("failed", "c")]

    _fresh_process()
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("failed", "c"),
        _cause("failed", "c"),
    ], "the second redeploy paged something other than the unrecovered tail"


async def test_a_failed_read_leaves_the_cursor_where_it_was(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """A failed read cannot have examined anything, so it must not move the cursor:
    the next good read starts from the last row actually examined."""
    r1 = _row("r1", "refused", _at(0))
    r2 = _row("r2", "failed", _at(1))
    scrub_sink.rows = [r1, r2]
    await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 2

    scrub_sink.raises = RuntimeError("sink down")
    await _read()
    scrub_sink.raises = None

    r3 = _row("r3", "abandoned", _at(2))
    scrub_sink.rows = [r1, r2, r3]
    await _read()

    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("refused", "r1"),
        _cause("failed", "r2"),
        _cause("abandoned", "r3"),
    ]
    assert scrub_sink.gte_filters[-1] == ("completed_at", _at(1)), (
        "the failed read moved the cursor"
    )


async def test_one_recovered_notice_per_tick_and_the_rest_next_tick(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """The tick's `READ_TICK_BOUND_S` covers ONE recovery (the delivery wait and the
    close), so a batch holding two recoveries sends one and leaves the rest for the
    next tick. Warm cursor: a cold start would have dropped the history anyway."""
    warm = _row("w0", "scrubbed", _at(0))
    scrub_sink.rows = [warm]
    await _read()

    rows_ = [
        warm,
        _row("a", "failed", _at(1)),
        _row("b", "scrubbed", _at(2)),
        _row("c", "failed", _at(3)),
        _row("d", "scrubbed", _at(4)),
    ]
    scrub_sink.rows = rows_

    await _read()
    assert [(p.event, p.cause) for p in _scrub_pages(mt5_outage_pages)] == [
        ("outage", _cause("failed", "a")),
        ("recovered", "recovered_from_" + _cause("failed", "a")),
    ]

    await _read()
    assert [(p.event, p.cause) for p in _scrub_pages(mt5_outage_pages)] == [
        ("outage", _cause("failed", "a")),
        ("recovered", "recovered_from_" + _cause("failed", "a")),
        ("outage", _cause("failed", "c")),
        ("recovered", "recovered_from_" + _cause("failed", "c")),
    ]


# -- Phase 304 D-16: an outage page nobody took is sent again --------------------- #


async def test_a_scrub_page_that_reached_no_channel_is_sent_again_on_the_next_tick_and_once_delivered_not_repeated(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """The reader ignored the outcome of an outage page, so a page Sentry did not
    take was never sent again and a client's saved login stayed on the terminal
    unnoticed."""
    mt5_outage_alert.ops_alert.page.delivers = False
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    await _read()
    mt5_outage_alert.ops_alert.page.delivers = True
    await _read()  # delivered now
    await _read()  # and not repeated

    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [_cause("refused", "r1")] * 3


async def test_rows_behind_an_undelivered_page_wait_and_drain_in_order_once_it_is_delivered(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """The cursor is held at the undelivered row: the rows after it are neither
    paged nor skipped."""
    warm = _row("w0", "scrubbed", _at(0))
    scrub_sink.rows = [warm]
    await _read()
    scrub_sink.rows = [warm, *(_row(f"r{n}", "failed", _at(n)) for n in (1, 2, 3))]
    first, second, third = (_cause("failed", f"r{n}") for n in (1, 2, 3))

    mt5_outage_alert.ops_alert.page.delivers = False
    await _read()
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [first, first]

    mt5_outage_alert.ops_alert.page.delivers = True
    await _read()
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        first,
        first,
        first,
        second,
        third,
    ]


async def test_a_tick_cancelled_while_waiting_on_an_outage_page_pages_the_row_again(
    scrub_sink: _ScrubSink,
    mt5_outage_pages: list[Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The tick bound can cancel the reader inside the wait for the outage page's
    outcome. Nothing said Sentry took it, so the next tick pages the row again."""
    recording_page = mt5_outage_alert.ops_alert.page
    pending: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
    reached = asyncio.Event()

    async def _unsettled(*args: Any, **kwargs: Any) -> Any:
        await recording_page(*args, **kwargs)
        reached.set()
        return pending

    scrub_sink.newest = _row("r1", "refused")
    with monkeypatch.context() as patch:
        patch.setattr(mt5_outage_alert.ops_alert, "page", _unsettled)
        await expire_budget_when_reached(_read(), reached)
    await _read()

    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [_cause("refused", "r1")] * 2


async def test_a_cold_reader_does_not_lose_an_undelivered_row_to_a_later_scrub(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """A process with no cursor drops every row before the newest `scrubbed` one.
    The undelivered row must be held AT, or a later scrub drops it unpaged and
    then announces the recovery of a page nobody received."""
    failed = _row("r1", "failed", _at(0))
    scrub_sink.rows = [failed]
    mt5_outage_alert.ops_alert.page.delivers = False
    await _read()

    mt5_outage_alert.ops_alert.page.delivers = True
    scrub_sink.rows = [failed, _row("r2", "scrubbed", _at(1))]
    await _read()

    cause = _cause("failed", "r1")
    assert [(p.event, p.cause) for p in _scrub_pages(mt5_outage_pages)] == [
        ("outage", cause),
        ("outage", cause),
        ("recovered", "recovered_from_" + cause),
    ]


# -- Review WR-01: the scrub reader's open page survives a restart ---------------- #


def _seed_scrub_page(store: Any, cause: str = "relaunch_unverified") -> None:
    """A scrub page the PREVIOUS process sent and never recovered."""
    from services.ops_alert_open import OpenPage

    store.pages[_SCRUB_SOURCE] = OpenPage(
        source=_SCRUB_SOURCE,
        cause=cause,
        since=datetime.fromisoformat(_T0),
    )


async def test_a_scrub_page_that_goes_out_leaves_a_durable_open_record_once(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any
) -> None:
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    await _read()
    await _read()

    record = ops_alert_open_store.pages[_SCRUB_SOURCE]
    assert record.cause == _cause("refused", "r1")
    assert record.since is not None and record.since.isoformat() == _T0
    assert ops_alert_open_store.record_calls == 1


async def test_a_failed_scrub_record_is_retried_on_the_next_tick_while_the_page_is_open(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    """The row is paged ONCE (by id), so the retry cannot ride on a new page: it
    rides on the tick, for as long as the page is open and unrecorded."""
    ops_alert_open_store.record_fails = True
    scrub_sink.newest = _row("r1", "refused")
    await _read()
    assert ops_alert_open_store.pages == {}

    ops_alert_open_store.record_fails = False
    await _read()
    assert ops_alert_open_store.pages[_SCRUB_SOURCE].cause == _cause("refused", "r1")
    assert len(_scrub_pages(mt5_outage_pages)) == 1, "the retry must not re-page"

    calls = ops_alert_open_store.record_calls
    await _read()
    assert ops_alert_open_store.record_calls == calls


async def test_a_scrub_recovery_in_this_process_closes_the_record(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    scrub_sink.newest = _row("r1", "relaunch_unverified")
    await _read()
    scrub_sink.newest = _row("r2", "scrubbed", _T1)
    await _read()

    assert [p.event for p in _scrub_pages(mt5_outage_pages)] == ["outage", "recovered"]
    assert ops_alert_open_store.pages == {}


async def test_a_scrub_recovered_notice_that_reached_no_channel_keeps_the_record_and_is_sent_again(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    """Review WR-R2-01 / SFH-N1. The recovered notice is one-shot: this process
    forgets the page the moment it recovers. If no channel took the notice and the
    reader closed the record anyway, the founder's last message stays 'terminal not
    scrubbed' for good. The record stays open and the next tick sends it again."""
    scrub_sink.newest = _row("r1", "relaunch_unverified")
    await _read()
    mt5_outage_alert.ops_alert.page.delivers = False
    scrub_sink.newest = _row("r2", "scrubbed", _T1)

    await _read()

    assert [p.event for p in _scrub_pages(mt5_outage_pages)] == ["outage", "recovered"]
    assert _SCRUB_SOURCE in ops_alert_open_store.pages, "closed over an undelivered notice"
    assert ops_alert_open_store.close_calls == 0
    # Kept on purpose for the re-send: a new incident must replace it, not inherit it.
    assert ops_alert_open_store.stale == {_SCRUB_SOURCE}

    mt5_outage_alert.ops_alert.page.delivers = True
    await _read()

    assert [p.event for p in _scrub_pages(mt5_outage_pages)] == [
        "outage",
        "recovered",
        "recovered",
    ]
    assert ops_alert_open_store.pages == {}
    await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 3, "a delivered notice is not repeated"


async def test_d16_a_confirmed_scrub_recovered_notice_closes_the_record_and_later_reads_send_nothing(
    scrub_sink: _ScrubSink,
    ops_alert_open_store: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-16, through the REAL channel and the scrub reader: a RECOVERED notice counts
    as delivered once Sentry took it. So the read that sees the scrub succeed closes
    the open-page record, and the reads after it send nothing. Expectations are typed
    by hand."""
    from unittest.mock import MagicMock

    spy = MagicMock()
    spy.capture_message.return_value = "synthetic-event-id"
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", _confirms)
    monkeypatch.setattr(mt5_validation_liveness, "ops_alert", ops_alert)
    ops_alert._reset_ops_alert_for_tests()
    try:
        scrub_sink.newest = _row("r1", "relaunch_unverified")
        await _read()
        scrub_sink.newest = _row("r2", "scrubbed", _T1)
        await _read()
        await ops_alert._drain_ops_alert_tasks_for_tests()

        assert _captured(spy) == ["outage", "recovered"]
        assert ops_alert_open_store.pages == {}, "the credited recovery left its record open"
        assert ops_alert_open_store.close_calls == 1

        for _ in range(2):
            await _read()
            await ops_alert._drain_ops_alert_tasks_for_tests()

        assert _captured(spy) == ["outage", "recovered"]
        assert ops_alert_open_store.close_calls == 1
    finally:
        ops_alert._reset_ops_alert_for_tests()


async def test_a_reader_failed_recovery_does_not_suppress_the_same_batch_row_recovery(
    scrub_sink: _ScrubSink,
    ops_alert_open_store: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-04, through the REAL window. `reader_failed` and the row pages share one
    source, and `ops_alert` admits ONE recovery per source per window whatever cause it
    names. The reader's recovery used to go out BEFORE the batch, so the same batch's
    row recovery was suppressed, `page` handed back the reader notice's delivered
    outcome, and the durable record was closed on someone else's delivery: the
    terminal's own recovery was never announced and nothing could resend it."""
    from unittest.mock import MagicMock

    spy = MagicMock()
    event_ids = iter(f"synthetic-event-{n}" for n in range(1, 20))
    spy.capture_message.side_effect = lambda *_a, **_k: next(event_ids)
    scopes: list[Any] = []

    def _new_scope() -> Any:
        scope = MagicMock()
        scope.tags = {}
        scope.set_tag.side_effect = lambda k, v: scope.tags.__setitem__(k, v)
        scopes.append(scope)
        cm = MagicMock()
        cm.__enter__.return_value = scope
        cm.__exit__.return_value = False
        return cm

    spy.new_scope.side_effect = _new_scope
    monkeypatch.setattr(ops_alert, "sentry_sdk", spy)
    monkeypatch.setattr(ops_alert, "time", _OpsClock())
    monkeypatch.setattr(ops_alert.sentry_ack, "confirmed", _confirms)
    monkeypatch.setattr(mt5_validation_liveness, "ops_alert", ops_alert)
    ops_alert._reset_ops_alert_for_tests()
    try:
        row_out = _row("r1", "failed", _T0)
        scrub_sink.rows = [row_out]
        await _read()  # a row outage is open and recorded
        assert _SCRUB_SOURCE in ops_alert_open_store.pages

        scrub_sink.raises = RuntimeError("sink down")
        for _ in range(3):
            await _read()  # about 30 minutes of failed reads: reader_failed pages
        scrub_sink.raises = None
        scrub_sink.rows = [row_out, _row("r2", "scrubbed", _T1)]
        await _read()  # one good batch holding the row's own recovery

        causes = [(dict(sc.tags)["ops_alert_event"], dict(sc.tags)["ops_alert_cause"]) for sc in scopes]
        row_recovery = ("recovered", "recovered_from_" + _cause("failed", "r1"))
        assert row_recovery in causes, causes
        assert ("recovered", "recovered_from_reader_failed") not in causes, (
            "the reader notice must not take the one recovery the window admits: "
            + repr(causes)
        )
        assert ops_alert_open_store.pages == {}, "closed on the row recovery's own delivery"
        assert ops_alert_open_store.close_calls == 1
    finally:
        ops_alert._reset_ops_alert_for_tests()


async def test_a_reader_cancelled_while_waiting_on_the_recovered_notice_marks_the_row_stale(
    scrub_sink: _ScrubSink,
    ops_alert_open_store: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Review WR-R3-03. The tick bound can cancel the reader inside the wait for the
    recovered notice's outcome. The row stays open (the restart check is left to run
    again) but, unmarked, the next scrub that fails would find an open row that is not
    stale and keep it, so the NEW incident would inherit the old cause and `since`."""
    scrub_sink.newest = _row("r1", "relaunch_unverified")
    await _read()
    pending: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
    reached = asyncio.Event()

    async def _unsettled(*_a: Any, **_k: Any) -> Any:
        reached.set()
        return pending

    monkeypatch.setattr(mt5_outage_alert.ops_alert, "page", _unsettled)
    scrub_sink.newest = _row("r2", "scrubbed", _T1)

    # ⛔ RENDEZVOUS, NOT A STOPWATCH. This used `wait_for(_read(), timeout=0.05)`,
    # but before the reader reaches the notice it makes a thread-pool read of the
    # newest row, and on a loaded box that hop alone could outlast 50 ms: the
    # cancellation then landed BEFORE `_close_after_recovered` and the row was
    # never marked stale, which is a failure of the harness, not of the reader.
    # The budget now expires only once the notice's outcome is being awaited.
    await expire_budget_when_reached(_read(), reached)

    assert _SCRUB_SOURCE in ops_alert_open_store.pages
    assert ops_alert_open_store.stale == {_SCRUB_SOURCE}
    assert mt5_validation_liveness._SCRUB_STATE.restart_checked is False


def test_the_tick_bounds_cover_the_recovery_work_they_wrap() -> None:
    """Review R3-SFH-01 / WR-R3-03. The scrub reader's recovery is inline work: the
    newest-row read, the open-record read, the wait for the notice's outcome and the
    close. A bound smaller than that sum cancels the very work it wraps, mid-notice."""
    from services import ops_alert, ops_alert_open

    open_s = ops_alert_open._OPEN_PAGE_TIMEOUT_S
    assert mt5_validation_liveness.READ_TICK_BOUND_S >= (
        mt5_validation_liveness._READ_TIMEOUT_S
        + open_s
        + ops_alert._DELIVERY_WAIT_S
        + open_s
    )


async def test_the_probe_bound_covers_every_open_page_call_a_credited_post_restart_recovery_makes(
    monkeypatch: pytest.MonkeyPatch,
    ops_alert_open_store: Any,
    mt5_outage_pages: list[Any],
) -> None:
    """Phase 245 ALRT-03 / WR-D16-01. A recovered notice whose outcome is already
    decided when ``page`` returns (the stub's is) has its durable record closed INLINE
    instead of in a held task. A recovery after a restart then awaits TWO open-page
    calls on the probe's path (the read in ``_durable_recovery_request`` and the close in
    ``_finish_recovered``), plus the lease release RPC ``mt5_terminal_lease`` awaits in
    its ``finally``. ``PROBE_TICK_BOUND_S`` is the tick's ``wait_for`` around the
    probe: a bound shorter than the sum of those calls cancels the probe mid-close and
    leaves the record open.

    The call count is MEASURED here, not asserted from the source, and the sum is
    rebuilt from the named bounds, so a term dropped from the bound or a third inline
    call added to the path both turn this RED."""
    from services import mt5_xlease, ops_alert_open
    from services.mt5_relogin import _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S

    ops_alert_open_store.pages[_VALIDATION_SOURCE] = ops_alert_open.OpenPage(
        source=_VALIDATION_SOURCE,
        cause="dark",
        since=datetime(2026, 10, 14, 6, 0, 0, tzinfo=timezone.utc),
    )
    _install_probe_client(monkeypatch, _AUTHORIZED)

    await mt5_validation_liveness.probe_validation_terminal(poll_interval_s=_CADENCE_S)

    recovered = [p for p in _validation_pages(mt5_outage_pages) if p.event == "recovered"]
    assert len(recovered) == 1, [p.event for p in mt5_outage_pages]
    calls = (
        ops_alert_open_store.read_calls
        + ops_alert_open_store.close_calls
        + ops_alert_open_store.record_calls
    )
    budgeted = mt5_validation_liveness._PROBE_TRACKER_OPEN_PAGE_CALLS
    assert calls <= budgeted, (
        f"the probe made {calls} open-page calls; PROBE_TICK_BOUND_S budgets {budgeted}"
    )
    terms = {
        "_MT5_RELOGIN_LEASE_WAIT_DEFAULT_S": _MT5_RELOGIN_LEASE_WAIT_DEFAULT_S,
        "_MT5_XLEASE_MIN_ATTEMPT_S": mt5_xlease._MT5_XLEASE_MIN_ATTEMPT_S,
        "_PROBE_THREAD_BOUND_S": mt5_validation_liveness._PROBE_THREAD_BOUND_S,
        "_MT5_XLEASE_RPC_TIMEOUT_S": mt5_xlease._MT5_XLEASE_RPC_TIMEOUT_S,
        f"{budgeted} * _OPEN_PAGE_TIMEOUT_S": budgeted
        * ops_alert_open._OPEN_PAGE_TIMEOUT_S,
    }
    needed = sum(terms.values())
    assert mt5_validation_liveness.PROBE_TICK_BOUND_S >= needed, (
        f"PROBE_TICK_BOUND_S={mt5_validation_liveness.PROBE_TICK_BOUND_S} is below "
        f"the sum of the bounds on the probe's path ({needed}): "
        + ", ".join(f"{name}={value}" for name, value in terms.items())
    )


async def test_a_failed_scrub_close_is_retried_by_the_next_tick(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    """Review WR-R2-02. A recovery whose close fails must not leave the reader
    believing the record is settled: the `running` row would outlive the incident
    until the next deploy, which would then send a spurious RECOVERED. The restart
    check runs again on the next tick (the real `page` suppresses the repeat notice
    inside the hour; this stub does not, so it shows as a second recovered)."""
    scrub_sink.newest = _row("r1", "relaunch_unverified")
    await _read()
    ops_alert_open_store.close_fails = True
    scrub_sink.newest = _row("r2", "scrubbed", _T1)
    await _read()
    assert _SCRUB_SOURCE in ops_alert_open_store.pages

    ops_alert_open_store.close_fails = False
    await _read()

    assert ops_alert_open_store.pages == {}
    reads = ops_alert_open_store.read_calls
    await _read()
    assert ops_alert_open_store.read_calls == reads, "closed: the sink is not read again"


async def test_a_restart_with_an_open_scrub_page_still_sends_the_recovered_notice(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    """THE WR-01 SCENARIO for the reader. The previous process paged a non-scrubbed
    row; a redeploy forgot it; the newest row is now ``scrubbed``. With no memory the
    reader sent nothing and the founder's last message stayed 'terminal not scrubbed'.
    """
    _seed_scrub_page(ops_alert_open_store, "relaunch_unverified")
    scrub_sink.newest = _row("r9", "scrubbed", _T1)

    await _read()
    await _read()
    await _read()

    [page] = _scrub_pages(mt5_outage_pages)
    assert (page.event, page.cause) == (
        "recovered",
        "recovered_from_relaunch_unverified",
    )
    assert page.since is not None and page.since.isoformat() == _T0
    assert ops_alert_open_store.pages == {}
    assert ops_alert_open_store.read_calls == 1


async def test_a_restart_check_waits_for_a_scrubbed_row_and_reads_the_sink_for_nothing_else(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    """A non-scrubbed newest row is not a recovery, and no row at all is not either:
    neither may consult the record, or an open page would be closed while the
    terminal is still unscrubbed."""
    _seed_scrub_page(ops_alert_open_store)

    scrub_sink.newest = None
    await _read()
    scrub_sink.newest = _row("r1", "refused")
    await _read()

    assert [p.event for p in _scrub_pages(mt5_outage_pages)] == ["outage"]
    assert ops_alert_open_store.read_calls == 0
    assert _SCRUB_SOURCE in ops_alert_open_store.pages


async def test_an_unreadable_record_does_not_mark_the_scrub_restart_check_done(
    scrub_sink: _ScrubSink, ops_alert_open_store: Any, mt5_outage_pages: list[Any]
) -> None:
    _seed_scrub_page(ops_alert_open_store)
    ops_alert_open_store.read_fails = True
    scrub_sink.newest = _row("r9", "scrubbed", _T1)

    await _read()
    assert _scrub_pages(mt5_outage_pages) == []

    ops_alert_open_store.read_fails = False
    await _read()
    assert [p.event for p in _scrub_pages(mt5_outage_pages)] == ["recovered"]


async def test_no_row_at_all_sends_nothing(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """No validation has run since 164.6.6.1 shipped: that is not an outage."""
    scrub_sink.newest = None
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []


async def test_an_unrecognised_kind_pages_as_unrecognised_and_is_never_dropped(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """A row the reader cannot read is still a row that did not say "scrubbed"."""
    scrub_sink.newest = _row("r1", "something_new_from_a_future_phase")
    await _read()
    [page] = _scrub_pages(mt5_outage_pages)
    assert page.cause == _cause("unrecognised", "r1")
    assert "something_new" not in page.detail

    # And a row with no metadata at all.
    scrub_sink.newest = {"id": "r2", "completed_at": _T1, "metadata": None}
    await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == [
        _cause("unrecognised", "r1"),
        _cause("unrecognised", "r2"),
    ]


async def test_a_read_that_raises_is_logged_at_ERROR_and_nothing_raises(
    scrub_sink: _ScrubSink,
    mt5_outage_pages: list[Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Phase 246 ALERTREADERS (SCRUB-F6): a WARNING reaches no Sentry rule, so a
    reader that cannot read was a silent alarm. The one failed read still pages
    nothing (the threshold is three)."""
    caplog.set_level(logging.WARNING)
    scrub_sink.raises = RuntimeError("sink down")
    await _read()  # must not raise
    assert _scrub_pages(mt5_outage_pages) == []
    assert any(
        r.levelno == logging.ERROR and "scrub-row reader" in r.getMessage()
        for r in caplog.records
    )
    assert not any(
        r.levelno == logging.WARNING and "scrub-row reader" in r.getMessage()
        for r in caplog.records
    )


class _SteppingClock:
    """A fake `_utcnow`: every call answers one minute after the last."""

    def __init__(self) -> None:
        self._t = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
        self.calls: list[datetime] = []

    def __call__(self) -> datetime:
        self._t = self._t + timedelta(minutes=1)
        self.calls.append(self._t)
        return self._t


async def test_three_consecutive_failed_reads_page_reader_failed_once(
    monkeypatch: pytest.MonkeyPatch,
    scrub_sink: _ScrubSink,
    mt5_outage_pages: list[Any],
) -> None:
    """SCRUB-F6. A reader that cannot read is not evidence of health: the third
    consecutive failure pages `reader_failed` once, stamped with the FIRST failure's
    time, and a fourth failure pages nothing more (one page per episode)."""
    clock = _SteppingClock()
    monkeypatch.setattr(mt5_validation_liveness, "_utcnow", clock)
    scrub_sink.raises = RuntimeError("sink down")

    await _read()
    await _read()
    assert _scrub_pages(mt5_outage_pages) == [], "paged before the threshold"

    await _read()
    [page] = _scrub_pages(mt5_outage_pages)
    assert (page.cause, page.event) == ("reader_failed", "outage")
    assert clock.calls, "the episode's `since` must come from the module's clock seam"
    # Each cold read takes the clock once for its lookback bound, then the failure
    # takes it: call 0 is read 1's bound, call 1 is the FIRST failure. (Phase 246
    # SCRUB-CURSOR added the bound's call; the assertion still pins the FIRST failure.)
    assert page.since == clock.calls[1], "since is the FIRST failure's time"
    assert "consecutive failed scrub-row reads=3" in page.detail

    await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 1, "a fourth failure must not page again"


async def test_two_failed_reads_then_a_good_read_page_nothing_and_reset(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """One blip must not page, and a good read resets the count: two failures, a
    good read, then two more failures is still below the threshold."""
    scrub_sink.raises = RuntimeError("sink down")
    await _read()
    await _read()
    scrub_sink.raises = None
    scrub_sink.newest = None
    await _read()
    scrub_sink.raises = RuntimeError("sink down")
    await _read()
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []


async def test_the_first_good_read_after_reader_failed_sends_one_recovered(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    scrub_sink.raises = RuntimeError("sink down")
    for _ in range(3):
        await _read()
    scrub_sink.raises = None
    scrub_sink.newest = None
    await _read()
    await _read()
    assert [(p.cause, p.event) for p in _scrub_pages(mt5_outage_pages)] == [
        ("reader_failed", "outage"),
        ("recovered_from_reader_failed", "recovered"),
    ]


async def test_a_reader_failed_page_no_channel_took_is_sent_again_on_the_next_failed_read(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """SFH-M3. `reader_paged` was set after `page` whether or not any channel took
    it, so a flapping reader's page that reached nobody was never re-sent. It is
    credited only on delivery, and the page repeats until one lands."""
    mt5_validation_liveness.ops_alert.page.delivers = False
    scrub_sink.raises = RuntimeError("sink down")
    for _ in range(3):
        await _read()
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == ["reader_failed"]

    await _read()  # still undelivered: sent again
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == ["reader_failed"] * 2

    mt5_validation_liveness.ops_alert.page.delivers = True
    await _read()  # delivered now
    await _read()  # and credited: no further page
    assert [p.cause for p in _scrub_pages(mt5_outage_pages)] == ["reader_failed"] * 3


async def test_a_reader_recovered_notice_no_channel_took_stays_owed_until_delivered(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """SFH-M3. The recovered notice was dropped the moment it was attempted, so a
    notice that reached nobody was lost and the founder kept a standing outage page.
    It stays owed until its delivery resolves True, then is sent no more."""
    scrub_sink.raises = RuntimeError("sink down")
    for _ in range(3):
        await _read()
    scrub_sink.raises = None
    scrub_sink.newest = None

    mt5_validation_liveness.ops_alert.page.delivers = False
    await _read()
    await _read()  # still owed: the notice is sent again
    mt5_validation_liveness.ops_alert.page.delivers = True
    await _read()  # delivered now
    await _read()  # credited: nothing more

    assert [(p.cause, p.event) for p in _scrub_pages(mt5_outage_pages)] == [
        ("reader_failed", "outage"),
        ("recovered_from_reader_failed", "recovered"),
        ("recovered_from_reader_failed", "recovered"),
        ("recovered_from_reader_failed", "recovered"),
    ]


async def test_a_reader_that_overruns_every_tick_pages_reader_failed_at_the_threshold(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    mt5_outage_pages: list[Any],
) -> None:
    """Phase 246 ALERTREADERS (SCRUB-F6), the shape of the probe-overrun test above.
    A reader the monitor cancels at `READ_TICK_BOUND_S` cannot record its own
    failure, so the monitor's arm feeds the counter; without the feed this is one
    log line per tick, forever, and no page."""

    async def _hangs() -> None:
        await asyncio.sleep(30)

    async def _probe_noop(**_kwargs: Any) -> None:
        return None

    monkeypatch.setattr(mt5_session_monitor, "probe_validation_terminal", _probe_noop)
    monkeypatch.setattr(mt5_session_monitor, "read_unscrubbed_validation_terminal", _hangs)
    monkeypatch.setattr(mt5_session_monitor, "READ_TICK_BOUND_S", 0.05)
    caplog.set_level(logging.WARNING)

    await _ticks(2)
    assert _scrub_pages(mt5_outage_pages) == [], "paged before the threshold"

    await _ticks(1)
    [page] = _scrub_pages(mt5_outage_pages)
    assert (page.cause, page.event) == ("reader_failed", "outage")

    errors = [
        r
        for r in caplog.records
        if "scrub-row reader did not complete" in r.getMessage()
        and r.levelno == logging.ERROR
    ]
    assert len(errors) == 3, (
        f"{len(errors)} ERROR records for 3 overruns; a WARNING arm reaches no Sentry rule"
    )


async def test_reader_failed_is_never_written_to_the_durable_open_page_record(
    scrub_sink: _ScrubSink,
    ops_alert_open_store: Any,
    mt5_outage_pages: list[Any],
) -> None:
    """One `ops_alert_open` row per source keeps the FIRST cause, so a `reader_failed`
    record would collide with a row page's record (RESEARCH Open Question 3)."""
    scrub_sink.raises = RuntimeError("sink down")
    for _ in range(4):
        await _read()
    assert len(_scrub_pages(mt5_outage_pages)) == 1
    assert ops_alert_open_store.record_calls == 0


async def test_a_read_that_times_out_is_logged_and_nothing_raises(
    monkeypatch: pytest.MonkeyPatch,
    mt5_outage_pages: list[Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def _hangs() -> None:
        await asyncio.sleep(30)

    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(mt5_validation_liveness, "_read_scrub_rows", _hangs)
    monkeypatch.setattr(mt5_validation_liveness, "_READ_TIMEOUT_S", 0.05)
    await _read()
    assert _scrub_pages(mt5_outage_pages) == []
    assert any("scrub-row reader" in r.getMessage() for r in caplog.records)


async def test_the_page_detail_carries_closed_fields_only_even_for_a_hostile_row(
    scrub_sink: _ScrubSink, mt5_outage_pages: list[Any]
) -> None:
    """T-164.6.8-27. The row's metadata is a closed key set, but the page is the
    last line of defence: a string in an open slot (`site`, `relaunch_status`) or an
    extra key must not reach Sentry."""
    scrub_sink.newest = _row(
        "r1",
        "failed",
        site=f"{_HOST}:{_PORT}",
        relaunch_status=f"login {_LOGIN} on {_SERVER}",
        login=_LOGIN,
        server=_SERVER,
        host=_HOST,
        accounts_errors=_LOGIN,
    )
    await _read()
    [page] = _scrub_pages(mt5_outage_pages)
    for secret in (_HOST, _PORT, _LOGIN, _SERVER):
        assert secret not in page.detail, page.detail
    assert "accounts_errors=unknown" in page.detail


async def test_the_reader_is_called_by_the_tick_after_the_probe_and_a_raising_reader_cannot_stop_the_tick(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    order: list[str] = []

    async def _probe(**_k: Any) -> None:
        order.append("probe")

    async def _escapes() -> None:
        order.append("reader")
        raise RuntimeError("escaped")

    monkeypatch.setattr(mt5_session_monitor, "probe_validation_terminal", _probe)
    monkeypatch.setattr(mt5_session_monitor, "read_unscrubbed_validation_terminal", _escapes)

    await mt5_session_monitor.run_mt5_session_monitor_tick()  # must not raise

    assert order == ["probe", "reader"]


async def test_the_tick_bounds_the_reader_with_its_own_wait_for(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def _hangs() -> None:
        await asyncio.sleep(30)

    monkeypatch.setattr(mt5_session_monitor, "read_unscrubbed_validation_terminal", _hangs)
    monkeypatch.setattr(mt5_session_monitor, "READ_TICK_BOUND_S", 0.05)
    caplog.set_level(logging.WARNING)

    await mt5_session_monitor.run_mt5_session_monitor_tick()

    assert any(
        "scrub-row reader did not complete" in r.getMessage() for r in caplog.records
    )
