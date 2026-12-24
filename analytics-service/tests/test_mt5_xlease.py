"""Tests for ``services/mt5_xlease.py`` and its wiring into ``mt5_terminal_lease``
(Phase 230 MT5NIGHTLY, plan 02, MT5D-02: the cross-process terminal lease).

THE ORACLE IS ORDERING OF TWO HOLDERS THAT SHARE ONLY THE FAKE DATABASE. Two holders in
one event loop already serialize on the in-process ``asyncio.Lock``, so a test that puts
both in one registry is green with the cross-process acquire removed (RESEARCH Pitfall
8). XPROC-01 therefore gives each "process" its OWN lock registry and lets them meet
only in ``FakeXLeaseBackend``; the control test proves the single-registry shape still
serializes, so the pair separates "the lock works" from "the database lease works".

No network, no database, no MT5 terminal.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from contextvars import ContextVar

import pytest
from postgrest.exceptions import APIError

from services import mt5_client, mt5_concurrency, mt5_xlease
from services.mt5_client import HOLDER_UNATTRIBUTED, _mt5_epoch_for, mt5_terminal_holder
from services.mt5_handover import SITE_DERIVE, SITE_HOLDINGS
from tests.xlease_fakes import FakeXLeaseBackend, sleep_forever

_XLEASE_LOGGER = "quantalyze.analytics.mt5_xlease"
_KEY = "h:1"


@pytest.fixture(autouse=True)
def _reset_terminal_state():
    """The ONE reset (``reset_terminal_state_for_tests``), before and after: a leaked
    lock or epoch must not reach the next test."""
    mt5_concurrency.reset_terminal_state_for_tests()
    yield
    mt5_concurrency.reset_terminal_state_for_tests()


async def test_xproc_01_two_holders_two_registries_one_database(monkeypatch) -> None:
    """XPROC-01 — two holders that share NO in-process lock registry but share one
    lease database never hold the same terminal at once (the cause in
    230-DISCUSSION-LOG R-3, fixed per D-01)."""
    fake = FakeXLeaseBackend()
    mt5_xlease.set_xlease_backend_for_tests(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_S", 0.01)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_JITTER_S", 0.005)

    registries: dict[str, dict[str, asyncio.Lock]] = {"a": {}, "b": {}}
    proc: ContextVar[str] = ContextVar("proc")

    def _registry_of_this_process(key: str) -> asyncio.Lock:
        return registries[proc.get()].setdefault(key, asyncio.Lock())

    monkeypatch.setattr(
        mt5_concurrency, "_mt5_terminal_lock_for", _registry_of_this_process
    )

    events: list[str] = []

    async def hold(name: str) -> None:
        proc.set(name)
        async with mt5_concurrency.mt5_terminal_lease("h:1"):
            events.append(f"{name}-enter")
            await asyncio.sleep(0.05)  # a real await: an unserialized peer WOULD enter
            events.append(f"{name}-exit")

    task_a = asyncio.create_task(hold("a"))
    task_b = asyncio.create_task(hold("b"))
    # DEADMAN: a regression that never releases the row waits forever.
    await asyncio.wait_for(asyncio.gather(task_a, task_b), timeout=10.0)

    assert events == ["a-enter", "a-exit", "b-enter", "b-exit"], (
        f"XPROC-01 the second process entered before the first left (events={events}) "
        "- the cross-process lease is not serializing the terminal"
    )


async def test_xproc_01_control_one_registry_still_serializes() -> None:
    """Control: ONE registry (the production shape inside one process) serializes
    too, with the database lease granting every call. If this were red the pair
    above would be measuring the fixture, not the lease."""
    events: list[str] = []

    async def hold(name: str) -> None:
        async with mt5_concurrency.mt5_terminal_lease("h:1"):
            events.append(f"{name}-enter")
            await asyncio.sleep(0.05)
            events.append(f"{name}-exit")

    await asyncio.wait_for(asyncio.gather(hold("a"), hold("b")), timeout=10.0)

    assert events == ["a-enter", "a-exit", "b-enter", "b-exit"]


# --------------------------------------------------------------------------- #
# Task 2 — the bound, the late grant, cancellation, the wait event, redaction.
# --------------------------------------------------------------------------- #
def _digest(key: str = _KEY) -> str:
    return mt5_xlease.terminal_lease_digest(key)


@pytest.fixture
def fast_poll(monkeypatch):
    """A short poll so a contended acquire does not dominate the test's runtime."""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_S", 0.01)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_JITTER_S", 0.005)


def _install(fake) -> None:
    mt5_xlease.set_xlease_backend_for_tests(fake)


async def _another_process_holds(fake: FakeXLeaseBackend, key: str = _KEY) -> uuid.UUID:
    """Stand in for the OTHER process: it holds the terminal in the shared database
    for an hour, with a token this process never sees."""
    foreign = uuid.uuid4()
    assert await fake.acquire(_digest(key), foreign, "house", SITE_DERIVE, 3600)
    fake.calls.clear()
    return foreign


async def test_bound_another_process_holds_raises_busy_and_leaks_nothing(
    monkeypatch, fast_poll
) -> None:
    """A bounded caller finds the terminal held by another PROCESS past its bound: it
    gets the existing busy answer, and a caller that never held the terminal changes
    NOTHING about it (no stamp, no bump, no handover row, local lock released)."""
    fake = FakeXLeaseBackend()
    _install(fake)
    await _another_process_holds(fake)
    handovers: list[dict] = []

    async def _record(**kwargs) -> None:
        handovers.append(kwargs)

    monkeypatch.setattr(mt5_concurrency, "record_mt5_terminal_handover", _record)
    epoch_before = _mt5_epoch_for(_KEY)
    started = time.monotonic()

    async def _attempt() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=0.3):
            pytest.fail("the body must never run when another process holds the terminal")

    with pytest.raises(mt5_concurrency.Mt5TerminalBusyError):
        await asyncio.wait_for(_attempt(), timeout=10.0)

    assert time.monotonic() - started < 5.0
    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked(), (
        "the refused caller kept the in-process lock"
    )
    assert _mt5_epoch_for(_KEY) == epoch_before, "a refused caller fenced the real holder"
    assert mt5_client._MT5_LEASE_OCCUPANCY.get() is None
    assert mt5_client._MT5_LEASE_HOLDER.get() is None
    assert mt5_terminal_holder(_KEY) is None
    assert handovers == []


async def test_bound_is_one_deadline_across_the_local_and_the_database_stage(
    fast_poll,
) -> None:
    """``wait_s`` is ONE deadline. The local lock frees after 0.6 s of a 1.0 s bound;
    the database stage gets the remaining 0.4 s, so the busy answer lands at about
    1.0 s. Two deadlines (a fresh ``wait_s`` for the database stage) would land at
    about 1.6 s."""
    fake = FakeXLeaseBackend()
    _install(fake)
    await _another_process_holds(fake)
    lock = mt5_concurrency._mt5_terminal_lock_for(_KEY)
    await lock.acquire()

    async def _free_the_local_lock_later() -> None:
        await asyncio.sleep(0.6)
        lock.release()

    releaser = asyncio.create_task(_free_the_local_lock_later())
    started = time.monotonic()
    with pytest.raises(mt5_concurrency.Mt5TerminalBusyError):
        async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=1.0):
            pytest.fail("the body must never run")
    elapsed = time.monotonic() - started
    await releaser

    assert elapsed < 1.4, (
        f"the busy answer took {elapsed:.2f}s of a 1.0s bound - the database stage "
        "got a second deadline of its own"
    )
    assert fake.count("acquire") >= 1, "the database stage was never attempted"


async def test_a_spent_bound_makes_exactly_one_attempt_and_a_free_lease_is_granted() -> None:
    """``bound_s <= 0`` is one attempt, not zero: the bound must never turn a FREE
    lease into busy (a ``wait_for`` with no time left can time out before the RPC
    future has even started)."""
    fake = FakeXLeaseBackend()
    _install(fake)
    await _another_process_holds(fake)
    with pytest.raises(mt5_xlease.XLeaseBoundExpired):
        await mt5_xlease.acquire_terminal_xlease(
            _KEY, holder=None, site=None, bound_s=0.0, on_lost=lambda: None
        )
    assert fake.count("acquire") == 1, (
        f"a spent bound must make exactly one attempt, made {fake.count('acquire')}"
    )

    free = FakeXLeaseBackend()
    _install(free)
    hold = await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=None, bound_s=-1.0, on_lost=lambda: None
    )
    assert free.holds(_digest()), "a free lease was refused because the bound was spent"
    await hold.release()
    assert not free.holds(_digest())


async def test_lease_unavailable_releases_the_local_lock_and_stamps_nothing(
    monkeypatch, fast_poll
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = RuntimeError("boom")
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_ERROR_BUDGET_S", 0.2)
    epoch_before = _mt5_epoch_for(_KEY)

    with pytest.raises(mt5_concurrency.Mt5TerminalLeaseUnavailableError):
        async with mt5_concurrency.mt5_terminal_lease(_KEY):
            pytest.fail("the body must never run")

    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked()
    assert _mt5_epoch_for(_KEY) == epoch_before
    assert mt5_client._MT5_LEASE_OCCUPANCY.get() is None


async def test_late_grant_after_bound_expiry_is_released(monkeypatch, fast_poll) -> None:
    """Pitfall 2: an acquire that commits AFTER its caller gave up must not wedge the
    terminal for a TTL. The caller raises busy; once the late call lands, release is
    called with THAT token and the row is free."""
    fake = FakeXLeaseBackend()

    async def _slow() -> None:
        await asyncio.sleep(0.4)

    fake.before["acquire"] = _slow
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_MIN_ATTEMPT_S", 0.01)

    with pytest.raises(mt5_concurrency.Mt5TerminalBusyError):
        async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=0.1):
            pytest.fail("the body must never run")

    await asyncio.sleep(0.8)  # the late call lands, then its cleanup release does
    acquire_token = next(c[2] for c in fake.calls if c[0] == "acquire")
    assert fake.calls[-1] == ("release", _digest(), acquire_token), (
        f"the late grant was never released (calls={[c[0] for c in fake.calls]})"
    )
    assert not fake.holds(_digest()), "the terminal stayed held after a late grant"


async def test_late_grant_after_a_normal_hold_is_released_again(monkeypatch) -> None:
    """An acquire that timed out client-side, then a retry that was granted and
    released: the first call landing AFTER the hold released re-takes the row, and
    the cleanup callback must release it again."""
    fake = FakeXLeaseBackend()
    first = {"seen": False}

    async def _first_is_slow() -> None:
        if not first["seen"]:
            first["seen"] = True
            await asyncio.sleep(0.4)

    fake.before["acquire"] = _first_is_slow
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_S", 0.01)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_JITTER_S", 0.005)

    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        pass
    assert not fake.holds(_digest())

    await asyncio.sleep(0.8)
    tokens = {c[2] for c in fake.calls}
    assert len(tokens) == 1, "one acquisition must use one token on every poll"
    assert fake.count("acquire") == 2
    assert fake.calls[-1][0] == "release" and fake.count("release") == 2, (
        f"the late-landing acquire was never released (calls={[c[0] for c in fake.calls]})"
    )
    assert not fake.holds(_digest()), "a late grant wedged the terminal after a normal hold"


async def test_cancel_during_the_database_release_never_strands_the_local_lock() -> None:
    """Pitfall 3 / DEC-02-A: the release now runs inside the local hold, so a
    cancellation during the RPC must still free the in-process lock for everyone."""
    fake = FakeXLeaseBackend()
    gate = asyncio.Event()

    async def _blocked() -> None:
        await gate.wait()

    fake.before["release"] = _blocked
    _install(fake)
    entered = asyncio.Event()

    async def _holder() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY):
            entered.set()
            await asyncio.sleep(3600)

    task = asyncio.create_task(_holder())
    await asyncio.wait_for(entered.wait(), timeout=10.0)
    task.cancel()  # the body unwinds into the finally, blocked in the release RPC
    await asyncio.sleep(0.05)
    assert not task.done(), "the release RPC was supposed to be in flight"
    task.cancel()  # cancel the holder again, while the database release is pending
    with pytest.raises(asyncio.CancelledError):
        await task

    lock = mt5_concurrency._mt5_terminal_lock_for(_KEY)
    assert not lock.locked(), "a cancelled release stranded the in-process lock"
    gate.set()  # the shielded RPC lands
    await asyncio.sleep(0.05)
    async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=5.0):
        assert lock.locked()


async def test_in_process_handover_makes_no_refused_acquire_and_logs_no_wait(
    caplog,
) -> None:
    """DEC-02-A: two holders on ONE registry hand over with zero acquire calls
    answered False, and zero ``mt5_xlease_waited`` records. Releasing the row before
    the local lock is what keeps the event a CROSS-PROCESS signal."""
    fake = FakeXLeaseBackend()
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    async def hold() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
            await asyncio.sleep(0.05)

    await asyncio.wait_for(asyncio.gather(hold(), hold()), timeout=10.0)

    assert fake.refusals == 0, "an in-process successor met its predecessor's row"
    assert [r for r in caplog.records if getattr(r, "event_type", "") == "mt5_xlease_waited"] == []


async def test_waited_event_is_one_info_record_with_counts_only(
    monkeypatch, caplog, fast_poll
) -> None:
    """XPROC-01's shape: holder b waits on the OTHER process, and that wait is logged
    ONCE with the site and a duration, never a key. Holder a emits nothing.

    ``mt5_xlease_waited`` is the positive signal plan 09 counts each night, so its
    name is a contract."""
    fake = FakeXLeaseBackend()
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    registries: dict[str, dict[str, asyncio.Lock]] = {"a": {}, "b": {}}
    proc: ContextVar[str] = ContextVar("proc")
    monkeypatch.setattr(
        mt5_concurrency,
        "_mt5_terminal_lock_for",
        lambda key: registries[proc.get()].setdefault(key, asyncio.Lock()),
    )
    started_a = asyncio.Event()

    async def hold(name: str, site: str) -> None:
        proc.set(name)
        if name == "b":
            await started_a.wait()
        async with mt5_concurrency.mt5_terminal_lease(_KEY, site=site):
            started_a.set()
            await asyncio.sleep(0.1)

    await asyncio.wait_for(
        asyncio.gather(hold("a", SITE_DERIVE), hold("b", SITE_HOLDINGS)), timeout=10.0
    )

    waited = [r for r in caplog.records if getattr(r, "event_type", "") == "mt5_xlease_waited"]
    assert len(waited) == 1, f"expected exactly one wait record, got {len(waited)}"
    record = waited[0]
    assert record.levelno == logging.INFO
    assert record.site == SITE_HOLDINGS, "the wait is attributed to the waiter, not the holder"
    assert isinstance(record.duration_ms, int) and record.duration_ms >= 1
    assert _KEY not in record.getMessage()


def test_digest_is_64_hex_and_collapses_spellings_and_hides_the_key() -> None:
    digest = mt5_xlease.terminal_lease_digest("h:1")
    assert re.fullmatch(r"[0-9a-f]{64}", digest)
    assert mt5_xlease.terminal_lease_digest(" H:1 ") == digest
    assert mt5_xlease.terminal_lease_digest("h:2") != digest
    hidden = mt5_xlease.terminal_lease_digest("host.example:8001")
    assert "host" not in hidden and "8001" not in hidden


async def test_redaction_nothing_a_full_hold_writes_carries_the_terminal_key(
    monkeypatch, caplog, fast_poll
) -> None:
    """Scan the logs, every exception message and the fake's stored row for the raw
    key, its host part and its port, over a granted hold, a refused bounded caller
    and a backend failure whose OWN text carries the host."""
    key = "gateway-host.example:8001"
    leaks = ("gateway-host", "example", "8001", key)
    caplog.set_level(logging.DEBUG)
    fake = FakeXLeaseBackend()
    _install(fake)
    messages: list[str] = []

    async with mt5_concurrency.mt5_terminal_lease(key, site=SITE_DERIVE):
        pass

    foreign = await _another_process_holds(fake, key)
    try:
        async with mt5_concurrency.mt5_terminal_lease(key, wait_s=0.05):
            pass
    except mt5_concurrency.Mt5TerminalBusyError as exc:
        messages += [str(exc), repr(exc)]
    await fake.release(_digest(key), foreign)

    fake.raises["acquire"] = RuntimeError(f"connection to {key} refused")
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_ERROR_BUDGET_S", 0.2)
    try:
        async with mt5_concurrency.mt5_terminal_lease(key):
            pass
    except mt5_concurrency.Mt5TerminalLeaseUnavailableError as exc:
        messages += [str(exc), repr(exc)]
        assert exc.__cause__ is None

    stored = [
        f"{digest} {row.holder} {row.site}" for digest, row in fake.rows.items()
    ]
    haystack = "\n".join(messages + stored + [r.getMessage() for r in caplog.records])
    assert messages and stored
    for leak in leaks:
        assert leak not in haystack, f"{leak!r} reached a row, a log line or an exception"
    assert all(row.holder == HOLDER_UNATTRIBUTED or row.holder for row in fake.rows.values())


# --------------------------------------------------------------------------- #
# Task 3 — renewal while the body runs, the self-fence, timing validation, reset.
# --------------------------------------------------------------------------- #
@pytest.fixture
def quick_renew(monkeypatch):
    """Renew every 50 ms and call the lease lost after 250 ms of silence."""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RENEW_INTERVAL_S", 0.05)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_LOST_AFTER_S", 0.25)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_TTL_S", 2.0)


async def _grant(lost: list[int]) -> mt5_xlease.XLeaseHold:
    return await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: lost.append(1)
    )


async def test_renew_a_long_body_keeps_its_lease_by_renewing_with_its_own_token(
    quick_renew,
) -> None:
    fake = FakeXLeaseBackend()
    _install(fake)

    async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
        await asyncio.sleep(0.35)  # seven renew intervals
        assert fake.holds(_digest()), "the lease lapsed under a body that was still running"

    acquire_token = next(c[2] for c in fake.calls if c[0] == "acquire")
    renews = [c for c in fake.calls if c[0] == "renew"]
    assert len(renews) >= 2, f"expected at least two renews, got {len(renews)}"
    assert {c[2] for c in renews} == {acquire_token}, "a renew used a token it never acquired"


async def test_lost_when_renew_answers_false_fences_the_body_and_stops_renewing(
    quick_renew, caplog
) -> None:
    fake = FakeXLeaseBackend()
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    epoch_before = _mt5_epoch_for(_KEY)

    async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
        # Another process takes the row (its expiry on the database clock passed):
        # this holder's next renew is answered False.
        fake.rows[_digest()].owner_token = uuid.uuid4()
        await asyncio.sleep(0.3)
        assert _mt5_epoch_for(_KEY) == epoch_before + 1, (
            "a lost lease did not bump the terminal epoch while the body still ran"
        )
        renews_when_lost = fake.count("renew")
        await asyncio.sleep(0.2)
        assert fake.count("renew") == renews_when_lost, "renewal continued after the loss"

    lost = [r for r in caplog.records if getattr(r, "event_type", "") == "mt5_xlease_lost"]
    assert len(lost) == 1 and lost[0].levelno == logging.ERROR
    assert _KEY not in lost[0].getMessage()
    assert lost[0].site == SITE_DERIVE


async def test_lost_on_silence_runs_the_same_path_once_lost_after_elapses(
    quick_renew, caplog
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["renew"] = RuntimeError(f"connection to {_KEY} refused")
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    lost: list[int] = []

    hold = await _grant(lost)
    await asyncio.sleep(0.12)
    assert lost == [], "the lease was called lost before LOST_AFTER elapsed"
    await asyncio.sleep(0.4)

    assert lost == [1], "silence past LOST_AFTER must run on_lost exactly once"
    assert hold.lost
    records = [r for r in caplog.records if getattr(r, "event_type", "") == "mt5_xlease_lost"]
    assert len(records) == 1
    assert _KEY not in "".join(r.getMessage() for r in caplog.records)
    await hold.release()


async def test_renew_task_never_lets_an_exception_escape_and_dies_with_the_holder(
    quick_renew,
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["renew"] = RuntimeError("boom")
    _install(fake)
    hold = await _grant([])
    task = hold._renew_task
    assert task is not None
    await asyncio.sleep(0.4)
    assert task.done() and not task.cancelled() and task.exception() is None, (
        "an exception inside the renew loop escaped the task (it would reach "
        "main.lifespan's crash handler)"
    )

    healthy = FakeXLeaseBackend()
    _install(healthy)
    hold2 = await _grant([])
    task2 = hold2._renew_task
    assert task2 is not None
    await hold2.release()
    await asyncio.sleep(0)
    assert task2.cancelled() or task2.done(), "releasing the hold left its renew task alive"
    await hold.release()


async def test_stop_on_exit_no_renew_happens_after_a_normal_exit(quick_renew) -> None:
    fake = FakeXLeaseBackend()
    _install(fake)

    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        await asyncio.sleep(0.2)

    renews_at_exit = fake.count("renew")
    await asyncio.sleep(0.3)
    assert fake.count("renew") == renews_at_exit, "a renew fired after the lease exited"
    assert not fake.holds(_digest())


async def test_cancelling_the_holder_cancels_its_renew_task(quick_renew) -> None:
    fake = FakeXLeaseBackend()
    _install(fake)
    entered = asyncio.Event()

    async def _holder() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY):
            entered.set()
            await asyncio.sleep(3600)

    task = asyncio.create_task(_holder())
    await asyncio.wait_for(entered.wait(), timeout=10.0)
    await asyncio.sleep(0.12)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    renews_at_cancel = fake.count("renew")
    await asyncio.sleep(0.3)
    assert fake.count("renew") == renews_at_cancel


@pytest.mark.parametrize(
    ("poll", "renew", "ttl", "rpc", "budget", "named"),
    [
        (0.5, 0.5, 90.0, 5.0, 60.0, "_MT5_XLEASE_POLL_S"),  # poll not below renew
        (0.0, 20.0, 90.0, 15.0, 60.0, "_MT5_XLEASE_POLL_S"),  # poll not above zero
        (0.5, 90.0, 90.0, 15.0, 60.0, "_MT5_XLEASE_RENEW_INTERVAL_S"),  # renew not below ttl
        (0.5, 20.0, 90.0, 20.0, 60.0, "_MT5_XLEASE_RPC_TIMEOUT_S"),  # rpc not below renew
        (0.5, 20.0, 50.0, 15.0, 60.0, "_MT5_XLEASE_TTL_S"),  # ttl below 2*renew + rpc
        # error budget not above one RPC's timeout: a single slow call would spend it
        (0.5, 20.0, 90.0, 15.0, 15.0, "_MT5_XLEASE_ERROR_BUDGET_S"),
    ],
)
def test_timing_each_broken_inequality_raises_and_the_shipped_values_pass(
    poll: float, renew: float, ttl: float, rpc: float, budget: float, named: str
) -> None:
    with pytest.raises(ValueError, match=named):
        mt5_xlease._validate_xlease_timing(poll, renew, ttl, rpc, budget)
    mt5_xlease._validate_xlease_timing(
        mt5_xlease._MT5_XLEASE_POLL_S,
        mt5_xlease._MT5_XLEASE_RENEW_INTERVAL_S,
        mt5_xlease._MT5_XLEASE_TTL_S,
        mt5_xlease._MT5_XLEASE_RPC_TIMEOUT_S,
        mt5_xlease._MT5_XLEASE_ERROR_BUDGET_S,
    )


async def test_reset_clears_the_clients_cleanup_task_set() -> None:
    task = asyncio.create_task(asyncio.sleep(3600))
    mt5_xlease._CLEANUP_TASKS.add(task)
    mt5_concurrency.reset_terminal_state_for_tests()
    assert mt5_xlease._CLEANUP_TASKS == set()
    await asyncio.sleep(0)
    assert task.cancelled()


# --------------------------------------------------------------------------- #
# Plan 04 Task 1 — a MISSING lease RPC degrades loudly to the in-process lock.
#
# A deploy-order gap (the worker runs before the migration applies, or after a
# rollback) must not turn into a night of refused MT5 work, but it is also the ONE path
# where two processes may share the terminal, so it is loud (an ERROR event, re-logged
# on a clock) and never latched (the next acquisition asks the database again).
# --------------------------------------------------------------------------- #
_MISSING_TEXT = "Could not find the function gateway-host.example:8001/rpc/acquire"


def _missing_rpc_error() -> APIError:
    """What PostgREST raises while the function is absent from its schema cache."""
    return APIError({"message": _MISSING_TEXT, "code": "PGRST202", "details": None})


def _events(caplog, event_type: str) -> list[logging.LogRecord]:
    return [r for r in caplog.records if getattr(r, "event_type", "") == event_type]


class _ScriptedBackend:
    """A backend whose acquire answers from a script, one step per call (the last step
    repeats). A step is an async callable returning the answer or raising. Renew and
    release answer True and are recorded, so a test can assert which RPCs were called."""

    def __init__(self, acquire_script) -> None:
        self._script = list(acquire_script)
        self.calls: list[str] = []
        self.tokens: list[uuid.UUID] = []

    async def peek(self, digest):
        # Phase 273 VROB-04: "no row" (not foreign). Deliberately NOT recorded in
        # `calls`, so every existing assertion on the RPC sequence is unchanged.
        return None

    async def acquire(self, digest, token, holder, site, ttl_s) -> bool:
        self.calls.append("acquire")
        self.tokens.append(token)
        step = self._script.pop(0) if len(self._script) > 1 else self._script[0]
        return await step()

    async def renew(self, digest, token, ttl_s) -> bool:
        self.calls.append("renew")
        return True

    async def release(self, digest, token) -> bool:
        self.calls.append("release")
        return True


def _raises(exc: BaseException):
    async def _step() -> bool:
        raise exc

    return _step


def _answers(value: bool, delay_s: float = 0.0):
    async def _step() -> bool:
        if delay_s:
            await asyncio.sleep(delay_s)
        return value

    return _step


async def test_missing_rpc_falls_back_to_the_local_lock_and_relogs_every_900s(
    monkeypatch, caplog
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = _missing_rpc_error()
    _install(fake)
    clock = [5000.0]
    monkeypatch.setattr(mt5_xlease, "_relog_clock", lambda: clock[0])
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    ran: list[int] = []

    async def _one_acquisition() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
            ran.append(1)
            assert mt5_concurrency._mt5_terminal_lock_for(_KEY).locked(), (
                "the fallback must still hold the in-process lock"
            )

    await _one_acquisition()
    assert ran == [1], "a missing RPC refused the body instead of falling back"
    first = _events(caplog, "mt5_xlease_unavailable")
    assert len(first) == 1, f"expected exactly one unavailable record, got {len(first)}"
    record = first[0]
    assert record.levelno == logging.ERROR
    assert record.rpc == mt5_xlease.XLEASE_ACQUIRE_RPC
    assert record.site == SITE_DERIVE
    assert "in-process" in record.getMessage(), "the line must say the terminal is serialized in-process only"
    assert record.exc_info is None
    assert _MISSING_TEXT not in record.getMessage() and _KEY not in record.getMessage()

    clock[0] += 10.0
    await _one_acquisition()
    assert len(_events(caplog, "mt5_xlease_unavailable")) == 1, (
        "a second acquisition 10 s later must not re-log"
    )

    clock[0] += 891.0  # 901 s after the first line
    await _one_acquisition()
    assert len(_events(caplog, "mt5_xlease_unavailable")) == 2, (
        "901 s after the first line the fault must be told again (never one line per process)"
    )
    assert ran == [1, 1, 1]


async def test_missing_rpc_is_never_latched_the_next_acquisition_leases_again() -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = _missing_rpc_error()
    _install(fake)

    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        assert not fake.holds(_digest()), "nothing is leased while the RPC is missing"

    del fake.raises["acquire"]  # the migration applied
    fake.calls.clear()
    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        assert fake.count("acquire") >= 1, "the fallback was latched: the RPC was never tried again"
        assert fake.holds(_digest()), "the lease did not become cross-process once the RPC answered"
    assert not fake.holds(_digest())


async def test_the_fallback_hold_makes_no_renew_and_no_release_call(quick_renew) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = _missing_rpc_error()
    _install(fake)
    lost: list[int] = []

    hold = await _grant(lost)
    assert hold.cross_process is False
    assert hold._renew_task is None, "the fallback hold started a renew task"
    await asyncio.sleep(0.3)  # six renew intervals, past LOST_AFTER: nothing may fire
    await hold.release()

    assert [c[0] for c in fake.calls] == ["acquire"], (
        f"the fallback hold called the backend again: {[c[0] for c in fake.calls]}"
    )
    assert lost == [] and not hold.lost


async def test_a_late_grant_from_an_earlier_poll_is_released_when_the_fallback_is_taken(
    monkeypatch, fast_poll
) -> None:
    """Poll 1 outlives its RPC bound and is granted AFTER poll 2 learns the RPC is
    missing (the migration rolled back mid-acquisition). Without releasing the pending
    future that late grant would hold the row for a whole TTL."""
    backend = _ScriptedBackend([_answers(True, delay_s=0.3), _raises(_missing_rpc_error())])
    mt5_xlease.set_xlease_backend_for_tests(backend)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)

    hold = await _grant([])
    assert hold.cross_process is False
    await asyncio.sleep(0.6)

    assert backend.calls.count("acquire") == 2
    assert backend.calls.count("release") == 1, (
        f"the late grant of the abandoned poll was never released (calls={backend.calls})"
    )
    await hold.release()
    assert backend.calls.count("release") == 1


async def test_cr2_01_a_hung_database_never_has_more_than_the_cap_of_calls_in_flight(
    monkeypatch, fast_poll
) -> None:
    """CR-01's concern, kept: a database that never answers must not get a new pool
    thread (up to 120 s each) on every poll with `pending` growing without limit. A
    fresh call follows a timed-out wait (CR2-01), but only up to the cap."""
    fake = FakeXLeaseBackend()
    fake.before["acquire"] = sleep_forever
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.02)
    _small_budget(monkeypatch, 0.4)  # about 20 timed-out waits, far more than the cap

    with pytest.raises(mt5_xlease.XLeaseUnavailable):
        await asyncio.wait_for(
            mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=None, bound_s=None, on_lost=lambda: None
            ),
            timeout=5.0,
        )

    assert fake.count("acquire") == mt5_xlease._MT5_XLEASE_MAX_INFLIGHT, (
        f"{fake.count('acquire')} acquire calls for a database that never answers; "
        f"expected exactly the cap ({mt5_xlease._MT5_XLEASE_MAX_INFLIGHT})"
    )


# --------------------------------------------------------------------------- #
# Plan 04 Task 2 — every OTHER database error fails closed.
#
# T-230-12: a database fault must never let a caller onto the terminal unserialized. An
# unbounded (batch) caller tolerates consecutive errors for ERROR_BUDGET_S so a PostgREST
# blip does not burn a derive attempt (the quantity the seven nights count), then gets a
# classifiable error. A bounded caller keeps polling to ITS OWN deadline and gets busy.
# --------------------------------------------------------------------------- #
_SECRET = "SECRET-MARKER-gateway-host.example:8001"


def _small_budget(monkeypatch, seconds: float) -> None:
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_ERROR_BUDGET_S", seconds)


async def test_budget_unbounded_caller_fails_closed_only_after_the_budget(
    monkeypatch, fast_poll
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = RuntimeError(f"connection to {_SECRET} refused")
    _install(fake)
    _small_budget(monkeypatch, 0.3)
    epoch_before = _mt5_epoch_for(_KEY)
    started = time.monotonic()

    async def _attempt() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY):
            pytest.fail("the body must never run while the lease database errors")

    with pytest.raises(mt5_concurrency.Mt5TerminalLeaseUnavailableError):
        await asyncio.wait_for(_attempt(), timeout=10.0)
    elapsed = time.monotonic() - started

    assert elapsed >= 0.3, (
        f"the caller gave up after {elapsed:.2f}s, before its 0.3s error budget - one "
        "blip would burn a derive attempt"
    )
    assert elapsed < 5.0
    assert fake.count("acquire") > 1, "the caller did not keep polling through the errors"
    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked()
    assert _mt5_epoch_for(_KEY) == epoch_before
    assert mt5_client._MT5_LEASE_OCCUPANCY.get() is None
    assert mt5_client._MT5_LEASE_HOLDER.get() is None
    assert mt5_terminal_holder(_KEY) is None
    assert fake.rows == {}, "a failed acquisition left a lease row behind"


async def test_budget_a_database_answer_resets_the_error_window(
    monkeypatch, fast_poll
) -> None:
    """Errors for most of the budget, one refusal (the database ANSWERED), then errors
    again: the window restarts, so the caller does not give up at the original mark."""
    t0 = time.monotonic()
    state = {"refused": False}

    async def _step() -> bool:
        if time.monotonic() - t0 < 0.25 or state["refused"]:
            raise RuntimeError("blip")
        state["refused"] = True
        return False

    mt5_xlease.set_xlease_backend_for_tests(_ScriptedBackend([_step]))
    _small_budget(monkeypatch, 0.4)

    with pytest.raises(mt5_xlease.XLeaseUnavailable):
        await asyncio.wait_for(
            mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=None, bound_s=None, on_lost=lambda: None
            ),
            timeout=10.0,
        )
    elapsed = time.monotonic() - t0

    assert state["refused"], "the scripted refusal never happened"
    assert elapsed >= 0.6, (
        f"gave up at {elapsed:.2f}s: an answered call did not reset the 0.4s error budget "
        "(without a reset it would give up at about 0.4s)"
    )


async def test_budget_one_rpc_error_per_acquisition_is_a_warning_with_the_class_only(
    monkeypatch, caplog, fast_poll
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = RuntimeError(f"connection to {_SECRET} refused")
    _install(fake)
    _small_budget(monkeypatch, 0.2)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    with pytest.raises(mt5_concurrency.Mt5TerminalLeaseUnavailableError):
        async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
            pass

    errors = _events(caplog, "mt5_xlease_rpc_error")
    assert fake.count("acquire") > 2, "the test must have polled several times"
    assert len(errors) == 1, f"expected one warning per acquisition, got {len(errors)}"
    record = errors[0]
    assert record.levelno == logging.WARNING
    assert record.rpc == mt5_xlease.XLEASE_ACQUIRE_RPC
    assert record.site == SITE_DERIVE
    assert "RuntimeError" in record.getMessage()
    assert _events(caplog, "mt5_xlease_unavailable") == [], "a non-missing error is not a missing RPC"


async def test_bounded_caller_keeps_polling_through_errors_and_gets_unavailable_at_its_bound(
    monkeypatch, fast_poll
) -> None:
    """A bounded caller ignores the error budget and polls to ITS OWN deadline. What it is
    then told depends on whether the database ever ANSWERED (SF-M1): errors only means an
    outage, which is a busy SUBCLASS (every busy arm still skips) the heal and the
    liveness probe can tell apart from 'somebody holds the terminal'."""
    fake = FakeXLeaseBackend()
    fake.raises["acquire"] = RuntimeError("blip")
    _install(fake)
    _small_budget(monkeypatch, 0.1)  # a bounded caller must ignore the budget
    started = time.monotonic()

    with pytest.raises(mt5_concurrency.Mt5TerminalLeaseUnavailableError) as raised:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=0.3):
            pytest.fail("the body must never run while the lease database errors")
    elapsed = time.monotonic() - started

    assert isinstance(raised.value, mt5_concurrency.Mt5TerminalBusyError), (
        "a lease outage must stay a busy subclass so every existing busy arm skips"
    )
    assert elapsed >= 0.3, f"the answer came at {elapsed:.2f}s, before the 0.3s bound"
    assert fake.count("acquire") > 1
    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked()


async def test_sf_m4_renew_missing_rpc_is_a_failed_renew_loud_and_fenced_at_the_deadline(
    quick_renew, caplog
) -> None:
    """SF-M4 reversed the plan-04 shape "a missing renew RPC stops renewing, unfenced".
    PGRST202 also fires on a signature drift of ``renew`` alone, where the row SURVIVES,
    expires within a TTL and another process takes it while this holder keeps driving the
    terminal with no fence at all. A missing renew is now what it is for the holder, a
    renew that did not succeed: loud on the relog clock, retried, and fenced at the loss
    deadline like any other silence. (DEC-04-A is the ACQUIRE's fallback hold and is
    untouched.)"""
    fake = FakeXLeaseBackend()
    fake.raises["renew"] = _missing_rpc_error()
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    epoch_before = _mt5_epoch_for(_KEY)

    async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
        await asyncio.sleep(0.12)  # inside LOST_AFTER (0.25 s): nothing fenced yet
        assert _mt5_epoch_for(_KEY) == epoch_before, "fenced before the loss deadline"
        await asyncio.sleep(0.4)  # past it
        assert _mt5_epoch_for(_KEY) == epoch_before + 1, (
            "a holder whose renew RPC is missing kept the terminal unfenced past the "
            "loss deadline"
        )
        assert fake.count("renew") > 1, "a missing renew RPC ended the renew loop"

    assert len(_events(caplog, "mt5_xlease_lost")) == 1
    missing = [
        r for r in _events(caplog, "mt5_xlease_unavailable")
        if r.rpc == mt5_xlease.XLEASE_RENEW_RPC
    ]
    assert len(missing) == 1 and missing[0].levelno == logging.ERROR


async def test_sf_m4_a_missing_renew_that_then_answers_never_fences(quick_renew) -> None:
    """The deploy-order blip (the function reappears after one miss): the next renew
    succeeds, so the holder was never lost."""
    fake = FakeXLeaseBackend()
    state = {"n": 0}

    async def _missing_once() -> None:
        state["n"] += 1
        if state["n"] == 1:
            raise _missing_rpc_error()

    fake.before["renew"] = _missing_once
    _install(fake)
    epoch_before = _mt5_epoch_for(_KEY)

    async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
        await asyncio.sleep(0.6)  # well past LOST_AFTER, with renews succeeding
        assert _mt5_epoch_for(_KEY) == epoch_before
        assert fake.count("renew") >= 3


async def test_release_error_never_masks_the_bodys_exception(caplog) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["release"] = RuntimeError(f"connection to {_SECRET} refused")
    _install(fake)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    with pytest.raises(ValueError, match="the body failed"):
        async with mt5_concurrency.mt5_terminal_lease(_KEY):
            raise ValueError("the body failed")

    failed = _events(caplog, "mt5_xlease_release_failed")
    assert len(failed) == 1 and failed[0].levelno == logging.WARNING
    assert "RuntimeError" in failed[0].getMessage()
    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked()


async def test_release_missing_rpc_is_logged_on_the_relog_clock_and_never_raises(
    monkeypatch, caplog
) -> None:
    fake = FakeXLeaseBackend()
    fake.raises["release"] = _missing_rpc_error()
    _install(fake)
    clock = [9000.0]
    monkeypatch.setattr(mt5_xlease, "_relog_clock", lambda: clock[0])
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        pass
    clock[0] += 10.0
    async with mt5_concurrency.mt5_terminal_lease(_KEY):
        pass

    missing = _events(caplog, "mt5_xlease_unavailable")
    assert len(missing) == 1, "release shares the relog clock: a second release 10 s later must not re-log"
    assert missing[0].rpc == mt5_xlease.XLEASE_RELEASE_RPC
    assert _events(caplog, "mt5_xlease_release_failed") == [], (
        "a missing release RPC is the unavailable event, not a release failure"
    )


async def test_redaction_no_record_from_the_failure_paths_carries_the_exception_text(
    monkeypatch, caplog, fast_poll, quick_renew
) -> None:
    """Every failure path with an exception whose OWN text carries a host and port: the
    text must not reach a message, an extra field, exc_info or exc_text."""
    caplog.set_level(logging.DEBUG)
    _small_budget(monkeypatch, 0.2)
    error = RuntimeError(f"connection to {_SECRET} refused")
    missing = APIError({"message": f"no function at {_SECRET}", "code": "PGRST202"})

    for method, exc in (("acquire", error), ("acquire", missing), ("release", error),
                        ("release", missing), ("renew", missing)):
        fake = FakeXLeaseBackend()
        fake.raises[method] = exc
        _install(fake)
        mt5_concurrency.reset_terminal_state_for_tests()
        try:
            async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
                await asyncio.sleep(0.12)
        except mt5_concurrency.Mt5TerminalLeaseUnavailableError:
            pass

    assert caplog.records
    for record in caplog.records:
        rendered = " ".join(
            [record.getMessage(), str(record.__dict__.get("exc_text")), repr(record.args)]
            + [str(v) for k, v in record.__dict__.items() if k not in {"args", "msg"}]
        )
        assert "SECRET-MARKER" not in rendered and "gateway-host" not in rendered, (
            f"exception text reached a log record: {record.getMessage()!r}"
        )
        assert record.exc_info is None, "a log record carried a traceback"


# --------------------------------------------------------------------------- #
# Round-1 review fixes (230-REVIEW.md, SF-M6).
# --------------------------------------------------------------------------- #
class _StubRpcClient:
    """A supabase-client stand-in whose ``.rpc(...).execute()`` answers ``data``."""

    def __init__(self, data) -> None:
        self._data = data

    def rpc(self, _name, _params):
        class _Call:
            def __init__(self, data) -> None:
                self._data = data

            def execute(self):
                class _Result:
                    pass

                result = _Result()
                result.data = self._data
                return result

        return _Call(self._data)


@pytest.mark.parametrize(("data", "answer"), [(True, True), (False, False)])
async def test_sf_m6_a_boolean_rpc_answer_passes_through_unchanged(data, answer) -> None:
    backend = mt5_xlease._PostgrestXLeaseBackend(client=_StubRpcClient(data))
    assert await backend.acquire(_digest(), uuid.uuid4(), "house", SITE_DERIVE, 90) is answer


@pytest.mark.parametrize("data", [None, "t", 1, [], {"acquire": True}])
async def test_sf_m6_a_non_boolean_rpc_answer_raises_it_never_reads_as_refused(data) -> None:
    """The three RPCs are declared ``boolean``. Anything else (a NULL, a changed return
    type, a wrapped payload) is a broken contract, and reading it as ``False`` would make
    the acquire poll forever as 'another process holds it' with nothing in the log. It
    must raise, so it takes the visible backend-error path."""
    backend = mt5_xlease._PostgrestXLeaseBackend(client=_StubRpcClient(data))
    with pytest.raises(TypeError):
        await backend.acquire(_digest(), uuid.uuid4(), "house", SITE_DERIVE, 90)
    with pytest.raises(TypeError):
        await backend.renew(_digest(), uuid.uuid4(), 90)


async def test_sf_m6_a_non_boolean_answer_is_counted_and_logged_as_a_backend_error(
    monkeypatch, caplog, fast_poll
) -> None:
    mt5_xlease.set_xlease_backend_for_tests(
        mt5_xlease._PostgrestXLeaseBackend(client=_StubRpcClient(None))
    )
    _small_budget(monkeypatch, 0.2)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    with pytest.raises(mt5_xlease.XLeaseUnavailable):
        await asyncio.wait_for(
            mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: None
            ),
            timeout=10.0,
        )

    errors = _events(caplog, "mt5_xlease_rpc_error")
    assert len(errors) == 1 and errors[0].exc_class == "TypeError"


# --------------------------------------------------------------------------- #
# Round-1 review fixes (230-REVIEW.md, CR-01 = SF-M2).
# --------------------------------------------------------------------------- #
async def test_cr01_a_hung_acquire_is_counted_logged_once_and_ends_unavailable(
    monkeypatch, caplog, fast_poll
) -> None:
    """A database that HANGS (no answer, no error) used to leave an unbounded caller
    waiting silently for as long as the hang lasted: no log line, no budget spent, and
    the in-process lock held the whole time so every wizard validate answered busy. A
    call that outlives its RPC bound is no answer, so it counts toward the error window
    like a raised error (DEC-04-C) and the caller gets the classifiable error."""
    fake = FakeXLeaseBackend()
    fake.before["acquire"] = sleep_forever
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
    _small_budget(monkeypatch, 0.2)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
    started = time.monotonic()

    async def _attempt() -> None:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, site=SITE_DERIVE):
            pytest.fail("the body must never run while the lease database hangs")

    with pytest.raises(mt5_concurrency.Mt5TerminalLeaseUnavailableError):
        await asyncio.wait_for(_attempt(), timeout=3.0)
    elapsed = time.monotonic() - started

    assert elapsed >= 0.2, f"gave up at {elapsed:.2f}s, before the 0.2s error budget"
    errors = _events(caplog, "mt5_xlease_rpc_error")
    assert len(errors) == 1, f"expected one rpc_error record for the hang, got {len(errors)}"
    assert errors[0].levelno == logging.WARNING
    assert errors[0].exc_class == "TimeoutError" and errors[0].site == SITE_DERIVE
    assert 1 <= fake.count("acquire") <= mt5_xlease._MT5_XLEASE_MAX_INFLIGHT, (
        "a hung database must not get an unbounded number of calls"
    )
    assert not mt5_concurrency._mt5_terminal_lock_for(_KEY).locked()


async def test_cr01_a_hang_that_then_answers_resets_the_window_and_grants(
    monkeypatch, fast_poll
) -> None:
    """The budget is for CONSECUTIVE no-answers: a call that finally answers True after
    several timed-out waits (all inside one budget) is a grant, not an outage."""
    fake = FakeXLeaseBackend()
    first = {"seen": False}

    async def _slow_once() -> None:
        if not first["seen"]:
            first["seen"] = True
            await asyncio.sleep(0.2)

    fake.before["acquire"] = _slow_once
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
    _small_budget(monkeypatch, 1.0)

    hold = await asyncio.wait_for(_grant([]), timeout=5.0)
    assert hold.cross_process and fake.holds(_digest())
    await hold.release()


# --------------------------------------------------------------------------- #
# Round-1 review fixes (SF-M3): giving up is an ERROR that names what it gave up on.
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("hang", "exc_class"), [(False, "RuntimeError"), (True, "TimeoutError")]
)
async def test_sf_m3_budget_exhaustion_logs_one_error_with_the_last_class_site_and_counts(
    monkeypatch, caplog, fast_poll, hang, exc_class
) -> None:
    """The WARNING says 'retrying' once, at the first failure. When the budget then runs
    out the job gets fixed text, and without this line nothing in the log said the lease
    gave up, after how long, how many tries, or on what class of failure. The event is
    NOT one of the six existing ``mt5_xlease_*`` names (plan 09 counts two of them)."""
    fake = FakeXLeaseBackend()
    if hang:
        fake.before["acquire"] = sleep_forever
    else:
        fake.raises["acquire"] = RuntimeError(f"connection to {_SECRET} refused")
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
    _small_budget(monkeypatch, 0.2)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    with pytest.raises(mt5_xlease.XLeaseUnavailable) as raised:
        await asyncio.wait_for(
            mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: None
            ),
            timeout=5.0,
        )

    gave_up = _events(caplog, "mt5_xlease_acquire_gave_up")
    assert len(gave_up) == 1, f"expected one give-up record, got {len(gave_up)}"
    record = gave_up[0]
    assert record.levelno == logging.ERROR
    assert record.exc_class == exc_class and record.site == SITE_DERIVE
    assert isinstance(record.duration_ms, int) and record.duration_ms >= 200
    assert isinstance(record.attempts, int) and record.attempts >= 2
    assert "SECRET-MARKER" not in record.getMessage() and _KEY not in record.getMessage()
    assert str(raised.value) == "the cross-process terminal lease could not be reached", (
        "the user/job text is fixed and must not change"
    )
    existing = {
        "mt5_xlease_waited", "mt5_xlease_unavailable", "mt5_xlease_rpc_error",
        "mt5_xlease_release_failed", "mt5_xlease_renew_failed", "mt5_xlease_lost",
    }
    assert "mt5_xlease_acquire_gave_up" not in existing


# --------------------------------------------------------------------------- #
# Round-1 review fixes (SF-M1): a bounded caller's outage is not "busy".
# --------------------------------------------------------------------------- #
async def test_sf_m1_a_bounded_deadline_with_no_answer_at_all_raises_unavailable(
    monkeypatch, caplog, fast_poll
) -> None:
    fake = FakeXLeaseBackend()
    fake.before["acquire"] = sleep_forever  # a hang: no answer, no error either
    _install(fake)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_MIN_ATTEMPT_S", 0.01)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    with pytest.raises(mt5_xlease.XLeaseUnavailable):
        await asyncio.wait_for(
            mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=SITE_DERIVE, bound_s=0.2, on_lost=lambda: None
            ),
            timeout=5.0,
        )
    assert len(_events(caplog, "mt5_xlease_acquire_gave_up")) == 1, (
        "a bounded outage must be as loud as an unbounded one"
    )


async def test_sf_m1_a_genuine_refusal_stays_plain_busy(fast_poll) -> None:
    """The database ANSWERED False for the whole bound: that is somebody else holding the
    terminal, and the existing busy behaviour is unchanged for it (exact type)."""
    fake = FakeXLeaseBackend()
    _install(fake)
    await _another_process_holds(fake)

    with pytest.raises(mt5_concurrency.Mt5TerminalBusyError) as raised:
        async with mt5_concurrency.mt5_terminal_lease(_KEY, wait_s=0.2):
            pytest.fail("the body must never run when another process holds the terminal")
    assert type(raised.value) is mt5_concurrency.Mt5TerminalBusyError, (
        f"a genuine refusal was reclassified as {type(raised.value).__name__}"
    )


async def test_sf_m1_one_refusal_then_errors_is_still_busy_at_the_bound(fast_poll) -> None:
    """'No answer at all' is strict: once the database has said False the terminal WAS
    held a moment ago, so a later outage does not turn the answer into 'unavailable'."""
    calls = {"n": 0}

    async def _refuse_once_then_error() -> bool:
        calls["n"] += 1
        if calls["n"] == 1:
            return False
        raise RuntimeError("blip")

    mt5_xlease.set_xlease_backend_for_tests(_ScriptedBackend([_refuse_once_then_error]))
    with pytest.raises(mt5_xlease.XLeaseBoundExpired):
        await mt5_xlease.acquire_terminal_xlease(
            _KEY, holder=None, site=None, bound_s=0.2, on_lost=lambda: None
        )
    assert calls["n"] > 1


# --------------------------------------------------------------------------- #
# Round-1 review fixes (WR-01 = SF-M5): the self-fence fires before the row expires.
# --------------------------------------------------------------------------- #
@pytest.fixture
def scaled_timing(monkeypatch):
    """The reviewer's 1:100 copy of the shipped constants (TTL 90, renew 20, RPC 15,
    LOST_AFTER = TTL - renew), which still passes ``_validate_xlease_timing``."""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_TTL_S", 0.9)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RENEW_INTERVAL_S", 0.2)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.15)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_LOST_AFTER_S", 0.7)
    mt5_xlease._validate_xlease_timing(0.005, 0.2, 0.9, 0.15, 0.6)


class _FailFastThenHang(FakeXLeaseBackend):
    """Renew raises at once ``fast_failures`` times, then never answers."""

    def __init__(self, fast_failures: int) -> None:
        super().__init__()
        self._fast_failures = fast_failures
        self.renews = 0

    async def renew(self, digest, token, ttl_s) -> bool:
        self.renews += 1
        if self.renews <= self._fast_failures:
            raise RuntimeError("fast fail")
        await sleep_forever()
        return False


async def test_wr01_the_fence_fires_before_the_row_expires_when_a_renew_hangs(
    scaled_timing,
) -> None:
    """The database stamps ``expires_at`` when it EXECUTES a statement, so the row
    expires ``TTL`` after the last successful renew was SENT. The loop used to check
    loss only after a renew call returned and to measure silence from when the reply
    ARRIVED, so with fast failures followed by a hang it fenced at about
    LOST_AFTER + RENEW + RPC_TIMEOUT (0.957 s here) against a row that expired at 0.9 s:
    another process could already hold the terminal while this holder still drove it.
    Loss is a deadline measured from SEND time that also bounds the sleep and the call."""
    fake = _FailFastThenHang(fast_failures=3)
    _install(fake)
    fenced_at: list[float] = []
    t0 = time.monotonic()
    hold = await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=None, bound_s=None,
        on_lost=lambda: fenced_at.append(time.monotonic() - t0),
    )
    row_expires = 0.9
    await asyncio.sleep(1.3)
    hold.stop_renewing()

    assert fenced_at, "on_lost never fired"
    assert fenced_at[0] < row_expires, (
        f"the self-fence fired at {fenced_at[0]:.3f}s, after the row expired "
        f"({row_expires}s)"
    )
    assert fenced_at[0] < 0.7 + 0.1, f"fence at {fenced_at[0]:.3f}s, not at LOST_AFTER (0.7s)"
    assert hold.lost


async def test_wr01_a_renew_that_hangs_from_the_first_tick_is_cut_off_at_the_deadline(
    scaled_timing, monkeypatch
) -> None:
    """The RPC timeout is set to 0.19 (just under the 0.2 renew interval, still valid) so
    the old loop's drift shows: renews sent at 0.2 and 0.59 each ran their whole bound,
    and it fenced at about 0.78 s, after the 0.7 s deadline. The bounded loop cuts the
    second renew at the deadline. (At the 0.15 s bound this test used to pass on the old
    code too, because the two renew windows happened to end exactly on the deadline.)"""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.19)
    fake = _FailFastThenHang(fast_failures=0)
    _install(fake)
    fenced_at: list[float] = []
    t0 = time.monotonic()
    hold = await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=None, bound_s=None,
        on_lost=lambda: fenced_at.append(time.monotonic() - t0),
    )
    await asyncio.sleep(1.1)
    hold.stop_renewing()
    assert fenced_at and fenced_at[0] < 0.75, (
        f"fenced at {fenced_at}: the in-flight renew was not cut off at the 0.7 s deadline"
    )


async def test_wr01_a_successful_renew_moves_the_deadline_from_its_send_time(
    scaled_timing,
) -> None:
    """The control: a healthy renewing holder is never fenced, however long it runs.
    Without the reset the new deadline would fence it at 0.7 s."""
    fake = FakeXLeaseBackend()
    _install(fake)
    lost: list[int] = []
    hold = await _grant(lost)
    await asyncio.sleep(1.2)  # well past LOST_AFTER, with renews every 0.2 s
    assert lost == [] and not hold.lost
    assert fake.count("renew") >= 4
    await hold.release()


# --------------------------------------------------------------------------- #
# Round-2 fixes (230-REVIEW.md, CR2-01 and WR2-01).
# --------------------------------------------------------------------------- #
@pytest.fixture
def scaled_stuck(monkeypatch):
    """The reviewer's 1:100 scale for the acquire path (RPC 15 -> 0.15, budget 60 ->
    0.6, poll 0.5 -> 0.005) plus the renew timing of ``scaled_timing``."""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_TTL_S", 0.9)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RENEW_INTERVAL_S", 0.2)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.15)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_LOST_AFTER_S", 0.7)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_ERROR_BUDGET_S", 0.6)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_S", 0.005)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_POLL_JITTER_S", 0.0025)
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_MIN_ATTEMPT_S", 0.005)


def _first_call_hangs(fake: FakeXLeaseBackend) -> None:
    state = {"n": 0}

    async def _hook() -> None:
        state["n"] += 1
        if state["n"] == 1:
            await sleep_forever()

    fake.before["acquire"] = _hook


@pytest.mark.parametrize("bound", [None, 0.2])
async def test_cr2_01_one_lost_response_is_survived_by_a_fresh_call_and_granted(
    scaled_stuck, bound
) -> None:
    """THE LOSS CLASS THIS PHASE IS ABOUT. One acquire request whose response is lost (a
    half-open pooled connection: httpx resolves it only at its 120 s read timeout, which
    is later than the ~75 s the unbounded budget lasts) must not turn into
    `XLeaseUnavailable`, a transient retry and `attempts > 1` on the derive row (DEC-04-C:
    'a PostgREST blip must not burn a derive attempt'). The timeout is still counted and
    logged, but a FRESH call with the same token follows it, so the next answer grants."""
    fake = FakeXLeaseBackend()
    _first_call_hangs(fake)
    _install(fake)
    started = time.monotonic()

    hold = await asyncio.wait_for(
        mt5_xlease.acquire_terminal_xlease(
            _KEY, holder=None, site=SITE_DERIVE, bound_s=bound, on_lost=lambda: None
        ),
        timeout=5.0,
    )
    elapsed = time.monotonic() - started

    # (`ttl_s` is `int(0.9) == 0` at this scale, so the row is checked by presence.)
    assert hold.cross_process and _digest() in fake.rows
    assert fake.count("acquire") == 2, "the stuck call was not followed by a fresh one"
    assert elapsed < 0.4, f"granted after {elapsed:.2f}s"
    assert len({c[2] for c in fake.calls}) == 1, "one acquisition must use one token"
    await hold.release()


async def test_cr2_01_the_renew_deadline_is_seeded_by_the_granting_calls_own_send_time(
    scaled_stuck,
) -> None:
    """The first call hangs, the second (sent about 0.155 s later) grants. The row's
    expiry was stamped when the SECOND call executed, so the loss deadline is measured
    from its send time. Seeding it from the first call's send time would fence about
    0.155 s early (at 0.70 instead of about 0.86) and burn the attempt for nothing."""
    fake = FakeXLeaseBackend()
    _first_call_hangs(fake)

    async def _renews_hang() -> None:
        await sleep_forever()

    fake.before["renew"] = _renews_hang
    _install(fake)
    fenced_at: list[float] = []
    t0 = time.monotonic()
    hold = await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=None, bound_s=None,
        on_lost=lambda: fenced_at.append(time.monotonic() - t0),
    )
    await asyncio.sleep(1.2)
    hold.stop_renewing()

    assert fenced_at, "on_lost never fired"
    assert fenced_at[0] > 0.78, (
        f"fenced at {fenced_at[0]:.3f}s: the deadline was measured from the stuck "
        "first call's send time, not the granting call's"
    )
    assert fenced_at[0] < 0.9, "fenced after the row's expiry"


async def test_wr2_01_a_grant_that_lands_late_gets_a_renew_before_any_fence(
    scaled_stuck,
) -> None:
    """Every acquire call takes 0.55 s, so the granting call (sent at 0) answers when the
    loss deadline (0.7 s) is only 0.15 s away. Renew matches the token regardless of
    expiry and is sent before the earliest possible expiry (0.9 s), so it settles the
    question safely. The loop used to sleep until the deadline and fence without one
    renew attempt, burning the derive attempt on a healthy lease."""
    fake = FakeXLeaseBackend()

    async def _slow() -> None:
        await asyncio.sleep(0.55)

    fake.before["acquire"] = _slow
    _install(fake)
    fenced: list[float] = []
    t0 = time.monotonic()
    hold = await mt5_xlease.acquire_terminal_xlease(
        _KEY, holder=None, site=None, bound_s=None,
        on_lost=lambda: fenced.append(time.monotonic() - t0),
    )
    assert time.monotonic() - t0 >= 0.5, "the grant was not late; the test proves nothing"
    await asyncio.sleep(0.5)
    hold.stop_renewing()

    assert fenced == [], f"a late grant was fenced at {fenced} without being given a renew"
    assert fake.count("renew") >= 1
    await hold.release()


# --------------------------------------------------------------------------- #
# Phase 273 VROB-04 - the foreign-hold verdict: "did another process hold this terminal
# since MY last grant?", read from the kept row's `acquired_at`.
# --------------------------------------------------------------------------- #
_K1 = "11111111-1111-4111-8111-111111111111"


@pytest.fixture
def vkey() -> str:
    """A terminal key unique to the test (the registries are process-wide)."""
    return f"verdict-{uuid.uuid4().hex}.example:443"


async def _take(key: str, *, record: bool = True, bound_s: float | None = None) -> bool:
    """One lease the way ``mt5_terminal_lease`` takes it, minus the body: acquire, read
    the verdict, record the own grant, release. Returns ``foreign_since_record``."""
    hold = await mt5_xlease.acquire_terminal_xlease(
        key, holder=None, site=SITE_DERIVE, bound_s=bound_s, on_lost=lambda: None
    )
    foreign = hold.foreign_since_record
    try:
        if record:
            await hold.note_own_grant(key)
    finally:
        hold.stop_renewing()
        await hold.release()
    return foreign


async def _another_process_held_and_released(fake: FakeXLeaseBackend, key: str) -> None:
    """The row as another process leaves it: granted to its own token, then released."""
    foreign = uuid.uuid4()
    assert await fake.acquire(_digest(key), foreign, "house", SITE_DERIVE, 3600)
    assert await fake.release(_digest(key), foreign)
    fake.calls.clear()


class TestForeignHoldVerdict:
    async def test_no_row_and_no_refusal_is_not_foreign(self, vkey) -> None:
        _install(FakeXLeaseBackend())
        assert await _take(vkey) is False

    async def test_a_row_with_no_own_record_is_foreign(self, vkey) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        await _another_process_held_and_released(fake, vkey)
        assert await _take(vkey) is True

    async def test_an_own_record_equal_to_the_row_is_not_foreign(self, vkey) -> None:
        _install(FakeXLeaseBackend())
        assert await _take(vkey) is False  # no row yet; records the own grant
        assert await _take(vkey) is False, (
            "the row still carries this process's own grant, so nothing says another "
            "process held the terminal"
        )

    async def test_another_token_granted_and_released_since_is_foreign(self, vkey) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        assert await _take(vkey) is False
        await _another_process_held_and_released(fake, vkey)
        assert await _take(vkey) is True

    async def test_a_refused_acquire_is_foreign_whatever_the_pre_read_said(
        self, vkey, fast_poll
    ) -> None:
        """The pre-read saw no row, yet another token held the terminal when this
        process asked: the refusal alone is the evidence."""
        backend = _ScriptedBackend([_answers(False), _answers(True)])
        mt5_xlease.set_xlease_backend_for_tests(backend)
        assert await _take(vkey, record=False) is True
        assert backend.calls.count("acquire") == 2

    async def test_an_unreadable_row_is_foreign_and_warns_once_per_window(
        self, vkey, caplog
    ) -> None:
        fake = FakeXLeaseBackend()
        fake.raises["peek"] = RuntimeError(f"connection to {vkey} refused")
        _install(fake)
        caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

        assert await _take(vkey) is True
        warned = _events(caplog, "mt5_xlease_peek_unknown")
        assert len(warned) == 1, f"expected exactly one WARNING, got {len(warned)}"
        assert warned[0].levelno == logging.WARNING
        assert warned[0].exc_class == "RuntimeError"
        assert warned[0].site == SITE_DERIVE
        assert vkey not in caplog.text and _digest(vkey) not in caplog.text

        assert await _take(vkey) is True
        assert len(_events(caplog, "mt5_xlease_peek_unknown")) == 1, (
            "a second failure inside the relog window must log nothing more"
        )

    async def test_a_peek_that_never_answers_is_foreign(self, vkey, monkeypatch) -> None:
        fake = FakeXLeaseBackend()
        fake.before["peek"] = sleep_forever
        _install(fake)
        monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_RPC_TIMEOUT_S", 0.05)
        assert await asyncio.wait_for(_take(vkey), timeout=5.0) is True

    async def test_a_hung_pre_read_never_holds_a_bounded_caller_past_its_own_bound(
        self, vkey
    ) -> None:
        """The pre-read is bounded by the caller's remaining bound (floored at the
        minimum attempt), not by the 15 s RPC timeout: an interactive caller with a 0.6 s
        bound must not wait 15 s on a SELECT that never answers. `record=False` skips
        the post-grant read, which is not under test here."""
        fake = FakeXLeaseBackend()
        fake.before["peek"] = sleep_forever
        _install(fake)
        started = time.monotonic()
        foreign = await asyncio.wait_for(_take(vkey, record=False, bound_s=0.6), timeout=5.0)
        elapsed = time.monotonic() - started

        assert foreign is True, "an unreadable row must read as foreign"
        assert elapsed < 3.0, (
            f"the pre-read held a 0.6 s-bounded caller for {elapsed:.1f}s; it must not "
            "outlast the caller's bound by the 15 s RPC timeout"
        )

    async def test_the_missing_rpc_local_only_hold_is_foreign(self, vkey) -> None:
        fake = FakeXLeaseBackend()
        fake.raises["acquire"] = _missing_rpc_error()
        _install(fake)
        hold = await mt5_xlease.acquire_terminal_xlease(
            vkey, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: None
        )
        assert hold.cross_process is False
        assert hold.foreign_since_record is True

    async def test_an_own_record_meeting_a_fresh_backend_with_no_row_is_not_foreign(
        self, vkey
    ) -> None:
        _install(FakeXLeaseBackend())
        assert await _take(vkey) is False
        _install(FakeXLeaseBackend())  # the table was emptied: no row, no refusal
        assert await _take(vkey) is False

    async def test_two_spellings_of_one_terminal_never_share_an_own_record(self) -> None:
        """The digest lower-cases and strips, so both spellings share ONE row, while the
        registries are keyed by the raw spelling. Each lease after the OTHER
        spelling's is foreign (an own record keyed by digest would say it was not)."""
        _install(FakeXLeaseBackend())
        suffix = uuid.uuid4().hex
        mixed, lower = f"Host-{suffix}.Example:443", f"host-{suffix}.example:443"
        assert _digest(mixed) == _digest(lower)

        assert await _take(mixed) is False  # no row yet
        assert await _take(lower) is True
        assert await _take(mixed) is True
        assert await _take(lower) is True


class TestOwnGrantRecord:
    async def test_the_own_record_is_stored_only_when_the_row_is_owned_by_the_token(
        self, vkey
    ) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        hold = await mt5_xlease.acquire_terminal_xlease(
            vkey, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: None
        )
        hold.stop_renewing()
        await hold.note_own_grant(vkey)
        assert mt5_xlease._XLEASE_OWN_GRANT[vkey] == fake.rows[_digest(vkey)].acquired_at

        fake.rows[_digest(vkey)].owner_token = uuid.uuid4()  # someone else owns it now
        await hold.note_own_grant(vkey)
        assert vkey not in mt5_xlease._XLEASE_OWN_GRANT, (
            "an own record was stored for a row another token owns"
        )

    async def test_a_failing_post_grant_read_drops_the_record_so_the_next_lease_is_foreign(
        self, vkey
    ) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        assert await _take(vkey) is False
        assert vkey in mt5_xlease._XLEASE_OWN_GRANT

        hold = await mt5_xlease.acquire_terminal_xlease(
            vkey, holder=None, site=SITE_DERIVE, bound_s=None, on_lost=lambda: None
        )
        fake.raises["peek"] = RuntimeError("peek down")
        await hold.note_own_grant(vkey)  # never raises
        hold.stop_renewing()
        await hold.release()
        del fake.raises["peek"]

        assert vkey not in mt5_xlease._XLEASE_OWN_GRANT
        assert await _take(vkey) is True

    async def test_a_cancellation_during_the_post_grant_read_releases_the_granted_token(
        self, vkey
    ) -> None:
        """T-273-17. The read runs inside `mt5_terminal_lease`'s `try`, so the `finally`
        releases the row; run between the grant and the `try`, the cancellation would
        leave the terminal held for a full TTL."""
        fake = FakeXLeaseBackend()
        gate: list[int] = []

        async def _block_the_second_peek() -> None:
            gate.append(1)
            if len(gate) >= 2:
                await sleep_forever()

        fake.before["peek"] = _block_the_second_peek
        _install(fake)
        entered: list[int] = []

        async def _lease() -> None:
            async with mt5_concurrency.mt5_terminal_lease(vkey, site=SITE_DERIVE):
                entered.append(1)

        task = asyncio.create_task(_lease())
        while len(fake.peeks) < 2:  # the pre-read, then the blocked post-grant read
            await asyncio.sleep(0.01)
        assert fake.holds(_digest(vkey)), "premise: the row is granted while the read hangs"
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

        assert entered == [], "the body must not run when the post-grant read was cancelled"
        assert not fake.holds(_digest(vkey)), "a cancelled lease left its row held"
        assert fake.count("release") == 1
        assert not mt5_concurrency._mt5_terminal_lock_for(vkey).locked()


class TestForeignHoldThroughTheLease:
    async def test_a_foreign_hold_drops_holder_and_settled_and_keeps_the_obligations(
        self, vkey
    ) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        await _another_process_held_and_released(fake, vkey)
        mt5_client._MT5_TERMINAL_HOLDERS[vkey] = _K1
        mt5_client._MT5_TERMINAL_HISTORY_SETTLED[vkey] = _K1
        mt5_client.note_mt5_relaunch_debt(vkey)
        mt5_client.note_mt5_scrub_owed(vkey)

        async with mt5_concurrency.mt5_terminal_lease(vkey, holder=_K1, site=SITE_DERIVE):
            assert mt5_terminal_holder(vkey) is None
            assert vkey not in mt5_client._MT5_TERMINAL_HISTORY_SETTLED
            assert mt5_client.mt5_history_wait_due(vkey, _K1) is True
            assert mt5_client.mt5_relaunch_debt(vkey) is True
            assert mt5_client.mt5_scrub_owed(vkey) is True

    async def test_the_handover_row_after_a_foreign_hold_names_an_unknown_predecessor(
        self, vkey, monkeypatch
    ) -> None:
        """Before this change a stale `before == after` wrote NO handover row here. Now
        the record was dropped, so a login in the body is a change from nothing and the
        row says the predecessor is unknown."""
        fake = FakeXLeaseBackend()
        _install(fake)
        mt5_client._MT5_TERMINAL_HOLDERS[vkey] = _K1
        await _another_process_held_and_released(fake, vkey)
        recorded: list[dict] = []

        async def _record(**kwargs) -> None:
            recorded.append(kwargs)

        monkeypatch.setattr(mt5_concurrency, "record_mt5_terminal_handover", _record)

        async with mt5_concurrency.mt5_terminal_lease(vkey, holder=_K1, site=SITE_DERIVE):
            mt5_client._note_terminal_holder(vkey, _K1)

        assert len(recorded) == 1
        assert recorded[0]["previous_holder"] == mt5_client.HOLDER_UNKNOWN
        assert recorded[0]["incoming_holder"] == _K1

    async def test_the_new_log_lines_never_name_the_key_or_the_digest(
        self, vkey, caplog
    ) -> None:
        fake = FakeXLeaseBackend()
        _install(fake)
        caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)
        await _another_process_held_and_released(fake, vkey)
        async with mt5_concurrency.mt5_terminal_lease(vkey, site=SITE_DERIVE):
            pass
        fake.raises["peek"] = RuntimeError(f"connection to {vkey} refused")
        async with mt5_concurrency.mt5_terminal_lease(vkey, site=SITE_DERIVE):
            pass

        assert _events(caplog, "mt5_xlease_foreign_hold"), "the INFO line never appeared"
        assert _events(caplog, "mt5_xlease_peek_unknown"), "the WARNING never appeared"
        for record in caplog.records:
            assert vkey not in record.getMessage()
            assert _digest(vkey) not in record.getMessage()


async def test_307_one_bounded_miss_warns_and_the_second_in_a_row_errors(
    monkeypatch, caplog, fast_poll
) -> None:
    """D-15, per site: another site's miss and an answered acquire both leave a site at
    its first miss. An unbounded acquire that gives up has failed for a whole budget and
    stays ERROR at once (``test_sf_m3_budget_exhaustion...``)."""
    monkeypatch.setattr(mt5_xlease, "_MT5_XLEASE_MIN_ATTEMPT_S", 0.01)
    caplog.set_level(logging.INFO, logger=_XLEASE_LOGGER)

    async def _acquire(site: str, *, down: bool) -> None:
        fake = FakeXLeaseBackend()
        if down:
            fake.raises["acquire"] = RuntimeError("down")
        _install(fake)
        try:
            hold = await mt5_xlease.acquire_terminal_xlease(
                _KEY, holder=None, site=site, bound_s=0.02, on_lost=lambda: None
            )
        except mt5_xlease.XLeaseUnavailable:
            return
        await hold.release()

    await _acquire(SITE_DERIVE, down=True)
    await _acquire(SITE_HOLDINGS, down=True)
    await _acquire(SITE_DERIVE, down=False)
    await _acquire(SITE_DERIVE, down=True)
    await _acquire(SITE_DERIVE, down=True)
    assert [
        (r.site, r.levelno) for r in _events(caplog, "mt5_xlease_acquire_gave_up")
    ] == [
        (SITE_DERIVE, logging.WARNING),
        (SITE_HOLDINGS, logging.WARNING),
        (SITE_DERIVE, logging.WARNING),
        (SITE_DERIVE, logging.ERROR),
    ]
