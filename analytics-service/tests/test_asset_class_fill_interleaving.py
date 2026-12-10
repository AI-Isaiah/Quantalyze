"""Phase 269 / DEBT-12 -- a classification fill that lands while a CSV analytics job is
running must still end with the stored figures on the NEW annualization class.

What this file is, and what it is not
-------------------------------------
This is a DETERMINISTIC EVENT-SEQUENCE MODEL of the queue's dedupe and the worker's
steps. It is NOT a concurrency proof: nothing here runs two things at once, and a
mocked client cannot show real concurrency. What it can show is that for EVERY ORDER
of the events below, the worker's real handler plus the real post-done check plus a
modelled dedupe converge on the new class. The orders are enumerated by hand from the
research's interleaving table and each one is its own test.

Events (the letters used in every docstring below)
    P  the runner's one strategy probe: it reads ``asset_class`` and keeps that value
       for the whole run
    U  the fill: ``strategies.asset_class`` changes
    E  the route's enqueue of a recompute, issued right after U. Against the queue it
       is ABSORBED (the dedupe returns an in-flight job), DROPPED (lost) or NEVER
       ISSUED (the route's empty-series arm enqueues nothing)
    W  the runner's terminal write: the cash_settlement row's
       ``conventions.periods_per_year`` is persisted from the class P saw
    D  the worker's done-mark for the job
    H  the post-done check (``_post_done_asset_class_check``), run by ``main_worker``
       only after D is confirmed

The queue model mirrors ``_enqueue_compute_job_internal``: an enqueue for a strategy and
kind that already has a ``pending`` or ``running`` job returns that job's id and inserts
nothing; otherwise it inserts a fresh pending job.

What is real and what is faked
    real   ``run_compute_analytics_from_csv_job``, ``_post_done_asset_class_check``,
           ``periods_per_year_for_asset_class``
    faked  the supabase client (a stateful world: what the model writes is what the
           next read returns), and ``run_csv_strategy_analytics`` (probe, write)
The real runner's persisted value is NOT proved here -- the fake runner writes it
itself. It is pinned separately, on the REAL runner, in
``tests/test_csv_analytics_runner.py`` (the ``269`` tests). The two together are the
oracle: the check compares exactly the value the real runner persists.
"""
from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest

from services.basis_series import KIND_CASH_SETTLEMENT
import services.job_worker as job_worker
from services.job_worker import (
    LEDGER_REFRESH_SINGLE_KEY_SOURCE,
    DispatchOutcome,
    DispatchResult,
    run_compute_analytics_from_csv_job,
)
from services.metrics import periods_per_year_for_asset_class

_SID = "strategy-1"
_KIND = "compute_analytics_from_csv"
_DRAIN_CAP = 5

_PPY_CRYPTO = periods_per_year_for_asset_class("crypto")
_PPY_TRAD = periods_per_year_for_asset_class("traditional")


class _World:
    """The state the worker and the route both touch."""

    def __init__(self, *, asset_class: str = "traditional") -> None:
        self.asset_class: str | None = asset_class
        self.strategy_exists = True
        # None means no cash_settlement row at all.
        self.series_payload: dict[str, Any] | None = None
        self.jobs: list[dict[str, Any]] = [
            {"id": "J", "status": "pending", "metadata": {}}
        ]
        # (job id, class that run's probe saw)
        self.runs: list[tuple[str, str | None]] = []
        # one entry per enqueue call that reached the queue: (metadata, absorbed)
        self.enqueues: list[tuple[dict[str, Any], bool]] = []
        self.dropped_enqueues = 0
        self._next_id = 0
        # Review WR-01: errors the enqueue RPC raises, one per call, before it answers;
        # ``enqueue_attempts`` counts every call that reached the RPC.
        self.enqueue_errors: list[BaseException] = []
        self.enqueue_attempts = 0

    # -- the stored annualization basis ---------------------------------
    @property
    def stored_ppy(self) -> Any:
        if self.series_payload is None:
            return None
        conventions = self.series_payload.get("conventions")
        return conventions.get("periods_per_year") if isinstance(conventions, dict) else None

    @stored_ppy.setter
    def stored_ppy(self, value: Any) -> None:
        self.series_payload = {"conventions": {"periods_per_year": value}}

    # -- the queue --------------------------------------------------------
    def enqueue(self, metadata: dict[str, Any] | None) -> str:
        """``_enqueue_compute_job_internal``'s dedupe: pending or running absorbs."""
        for job in self.jobs:
            if job["status"] in ("pending", "running"):
                self.enqueues.append((dict(metadata or {}), True))
                return str(job["id"])
        self._next_id += 1
        new_id = f"N{self._next_id}"
        self.jobs.append({"id": new_id, "status": "pending", "metadata": dict(metadata or {})})
        self.enqueues.append((dict(metadata or {}), False))
        return new_id

    def pending(self) -> list[dict[str, Any]]:
        return [j for j in self.jobs if j["status"] == "pending"]

    # -- the route's half: U then E ----------------------------------------
    def fill(self, new_class: str, *, enqueue: str = "issue") -> None:
        """U, then E: ``issue`` goes through the dedupe (absorbed or inserted),
        ``drop`` loses the enqueue, ``never`` is the empty-series arm."""
        self.asset_class = new_class
        if enqueue == "issue":
            self.enqueue({"source": "asset-class-fill"})
        elif enqueue == "drop":
            self.dropped_enqueues += 1
        else:
            assert enqueue == "never"


class _Table:
    def __init__(self, world: _World, name: str) -> None:
        self._world = world
        self._name = name
        self._filters: dict[str, Any] = {}

    def select(self, *_a: Any, **_kw: Any) -> "_Table":
        return self

    def eq(self, col: str, val: Any) -> "_Table":
        self._filters[col] = val
        return self

    def maybe_single(self) -> "_Table":
        return self

    def execute(self) -> MagicMock:
        w = self._world
        data: Any = None
        if self._name == "strategies":
            if w.strategy_exists and self._filters.get("id") == _SID:
                data = {"asset_class": w.asset_class}
        elif self._name == "strategy_analytics_series":
            if (
                self._filters.get("strategy_id") == _SID
                and self._filters.get("kind") == KIND_CASH_SETTLEMENT
                and w.series_payload is not None
            ):
                data = {"payload": w.series_payload}
        else:  # a read the model does not know is a test bug, not a miss
            raise AssertionError(f"unexpected table read: {self._name}")
        return MagicMock(data=data)


class _Rpc:
    def __init__(self, world: _World, name: str, payload: dict[str, Any]) -> None:
        self._world = world
        self._name = name
        self._payload = payload

    def execute(self) -> MagicMock:
        assert self._name == "enqueue_compute_job", self._name
        assert self._payload["p_strategy_id"] == _SID
        assert self._payload["p_kind"] == _KIND
        self._world.enqueue_attempts += 1
        if self._world.enqueue_errors:
            raise self._world.enqueue_errors.pop(0)
        return MagicMock(data=self._world.enqueue(self._payload.get("p_metadata")))


class _Client:
    def __init__(self, world: _World) -> None:
        self._world = world

    def table(self, name: str) -> _Table:
        return _Table(self._world, name)

    def rpc(self, name: str, payload: dict[str, Any]) -> _Rpc:
        return _Rpc(self._world, name, payload)


async def _run_job(
    world: _World,
    job_id: str,
    *,
    after_probe: Callable[[], None] | None = None,
    after_write: Callable[[], None] | None = None,
    after_done_mark: Callable[[], None] | None = None,
    run_hook: bool = True,
) -> DispatchResult:
    """Claim a pending job and run it the way ``main_worker`` does: the REAL handler,
    the done-mark, then (on a confirmed mark) the hook the handler returned.

    The three callbacks place U (and E) at P < U < W, W < U < D and D < U < H.
    ``run_hook=False`` models the worker dying after D and before H.
    """
    job = next(j for j in world.jobs if j["id"] == job_id)
    assert job["status"] == "pending", f"job {job_id} is {job['status']}, not claimable"
    job["status"] = "running"

    async def _fake_runner(strategy_id: str, **_kw: Any) -> dict[str, Any]:
        probed = world.asset_class  # P
        world.runs.append((job_id, probed))
        if after_probe is not None:
            after_probe()
        world.stored_ppy = periods_per_year_for_asset_class(probed)  # W
        if after_write is not None:
            after_write()
        return {"status": "complete", "strategy_id": strategy_id}

    with (
        patch("services.analytics_runner.run_csv_strategy_analytics", _fake_runner),
        patch("services.job_worker.get_supabase", return_value=_Client(world)),
    ):
        result = await run_compute_analytics_from_csv_job(
            {
                "id": job_id,
                "kind": _KIND,
                "strategy_id": _SID,
                "metadata": dict(job["metadata"]),
            }
        )
        assert result.outcome == DispatchOutcome.DONE
        job["status"] = "done"  # D
        if after_done_mark is not None:
            after_done_mark()
        if run_hook:
            # main_worker awaits the hook only after a confirmed mark. A handler that
            # returns no hook is the defect this model exists to catch.
            assert result.after_done is not None, (
                "run_compute_analytics_from_csv_job returned DONE with no after_done "
                "hook: a fill absorbed into this job can never be re-checked"
            )
            await result.after_done()
    return result


async def _drain(world: _World) -> None:
    """Run every pending job to completion with no further injection."""
    for _ in range(_DRAIN_CAP):
        pending = world.pending()
        if not pending:
            return
        await _run_job(world, str(pending[0]["id"]))
    assert not world.pending(), (
        f"the queue was still not empty after {_DRAIN_CAP} runs: the follow-on chain "
        "does not terminate"
    )


def _assert_converged(world: _World, *, runs: int) -> None:
    assert world.stored_ppy == _PPY_CRYPTO, (
        f"stored periods_per_year is {world.stored_ppy}, the strategy is "
        f"{world.asset_class!r}: the figures are on the OLD class"
    )
    assert not world.pending(), f"jobs still pending: {world.pending()}"
    assert len(world.runs) == runs, f"expected {runs} run(s), saw {world.runs}"


# ---------------------------------------------------------------------------
# Task 1: the tracer
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_fill_mid_compute_absorbed_ends_on_new_class_after_one_followon() -> None:
    """P < U < W, E absorbed into the running job (the tracer).

    The job probed 'traditional', the fill landed, its enqueue was absorbed into the
    still-running job, and the job then wrote 252. Nothing is pending and the route's
    enqueue is spent, so without the post-done check the strategy is on the OLD class
    until the next unrelated recompute. With it, exactly one follow-on runs and the
    stored value is 365. Pins DEBT-12 criterion 3.
    """
    world = _World()
    await _run_job(world, "J", after_probe=lambda: world.fill("crypto"))
    assert world.stored_ppy == _PPY_TRAD, "precondition: the first run wrote the old class"
    assert world.enqueues[0][1] is True, "precondition: the fill's enqueue was absorbed"
    await _drain(world)
    _assert_converged(world, runs=2)
    followon_metadata = world.enqueues[-1][0]
    assert followon_metadata["source"] == job_worker.ASSET_CLASS_FOLLOWON_SOURCE
    assert followon_metadata["chained_from_job"] == "J"


# ---------------------------------------------------------------------------
# Task 2: every enumerated interleaving
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_fill_before_probe_absorbed_into_pending_job_needs_no_followon() -> None:
    """U < P, E absorbed into the still-PENDING job.

    The run has not probed yet, so its probe sees the new class and writes 365. This is
    the case the queue's dedupe was built for; the check must find nothing to do, or the
    absorbed fill would cost a pointless second recompute every time.
    """
    world = _World()
    world.fill("crypto")
    assert world.enqueues == [({"source": "asset-class-fill"}, True)]
    await _run_job(world, "J")
    await _drain(world)
    _assert_converged(world, runs=1)
    assert len(world.enqueues) == 1, "the check enqueued although the run probed the new class"


@pytest.mark.asyncio
async def test_fill_mid_compute_enqueue_dropped_ends_on_new_class() -> None:
    """P < U < W with E DROPPED (the route's enqueue lost, so the queue never saw it).

    Nothing in the queue knows about the fill at all. Only the post-done comparison of
    stored basis against current class can notice, and it inserts a fresh job because
    the first one is done by then.
    """
    world = _World()
    await _run_job(world, "J", after_probe=lambda: world.fill("crypto", enqueue="drop"))
    assert world.dropped_enqueues == 1
    await _drain(world)
    _assert_converged(world, runs=2)
    assert world.enqueues[-1][1] is False, "the follow-on should have inserted a fresh job"


@pytest.mark.asyncio
async def test_fill_mid_compute_enqueue_never_issued_ends_on_new_class() -> None:
    """P < U < W with E NEVER ISSUED (the route's empty-series arm enqueues nothing).

    A strategy with no series yet takes the route's early-out, so the fill never asks
    for a recompute. The running job is the only thing that can pick it up, and only the
    check does.
    """
    world = _World()
    await _run_job(world, "J", after_probe=lambda: world.fill("crypto", enqueue="never"))
    sources = [metadata["source"] for metadata, _ in world.enqueues]
    assert sources == [job_worker.ASSET_CLASS_FOLLOWON_SOURCE], (
        "the route issued nothing, so the only enqueue is the check's own"
    )
    await _drain(world)
    _assert_converged(world, runs=2)


@pytest.mark.asyncio
async def test_tail_sliver_absorbed_ends_on_new_class() -> None:
    """W < U < D, E absorbed (the tail sliver).

    The terminal write already carries 252, the job has not been marked done, so the
    fill's enqueue is absorbed by a job that will never look at it. A compare-and-set at
    the write could not see this; the check after the done-mark does.
    """
    world = _World()
    await _run_job(world, "J", after_write=lambda: world.fill("crypto"))
    assert world.stored_ppy == _PPY_TRAD
    assert world.enqueues[0][1] is True
    await _drain(world)
    _assert_converged(world, runs=2)


@pytest.mark.asyncio
async def test_tail_sliver_enqueue_dropped_ends_on_new_class() -> None:
    """W < U < D, E dropped: the tail sliver with no enqueue to ride on."""
    world = _World()
    await _run_job(world, "J", after_write=lambda: world.fill("crypto", enqueue="drop"))
    await _drain(world)
    _assert_converged(world, runs=2)


@pytest.mark.asyncio
async def test_fill_between_done_mark_and_check_costs_at_most_one_extra_run() -> None:
    """D < U < H, E issued.

    The job is done, so the fill's own enqueue inserts a fresh job; the check then finds
    the stale stored value and its enqueue JOINS that in-flight job. Two enqueues, one
    extra run: the dedupe is what keeps the heal from doubling.
    """
    world = _World()
    await _run_job(world, "J", after_done_mark=lambda: world.fill("crypto"))
    assert world.enqueues[0][1] is False, "the fill's enqueue should have inserted N1"
    assert world.enqueues[1][1] is True, "the check's enqueue should have joined N1"
    await _drain(world)
    _assert_converged(world, runs=2)


@pytest.mark.asyncio
async def test_fill_after_the_check_is_a_plain_enqueue_that_inserts() -> None:
    """U after H, E issued.

    The check found a consistent world and enqueued nothing. The fill then arrives at a
    queue with no in-flight job, so the route's own enqueue is enough on its own.
    """
    world = _World()
    await _run_job(world, "J")
    assert world.enqueues == []
    world.fill("crypto")
    assert world.enqueues[0][1] is False
    await _drain(world)
    _assert_converged(world, runs=2)
    assert len(world.enqueues) == 1, "the follow-on check enqueued although the probe was current"


@pytest.mark.asyncio
async def test_refresh_marked_job_with_absorbed_fill_still_heals() -> None:
    """A job marked as a ledger refresh absorbs a fill: the check is NOT gated on source.

    Hop 2 of a refresh is the job most likely to be running when a fill lands (it is the
    long one), and its metadata source is the refresh marker. A check gated on an
    unmarked source would skip exactly that job. The follow-on itself is unmarked.
    """
    world = _World()
    world.jobs[0]["metadata"] = {"source": LEDGER_REFRESH_SINGLE_KEY_SOURCE}
    await _run_job(world, "J", after_probe=lambda: world.fill("crypto"))
    await _drain(world)
    _assert_converged(world, runs=2)
    followon = world.jobs[-1]
    assert followon["metadata"]["source"] == job_worker.ASSET_CLASS_FOLLOWON_SOURCE
    assert followon["metadata"]["source"] != LEDGER_REFRESH_SINGLE_KEY_SOURCE


@pytest.mark.asyncio
async def test_follow_on_that_probed_the_current_class_enqueues_nothing() -> None:
    """Termination: the chain has exactly one link when the class moves once.

    The follow-on's probe sees 'crypto' and persists 365, so its own check compares equal
    and stops. If a run could reach DONE without rewriting the stored value, or the check
    compared anything else, this drain would hit its cap (and `_drain` would fail).
    """
    world = _World()
    await _run_job(world, "J", after_probe=lambda: world.fill("crypto"))
    await _drain(world)
    assert world.runs == [("J", "traditional"), ("N1", "crypto")]
    assert len(world.enqueues) == 2, "fill + exactly one follow-on, no third enqueue"


@pytest.mark.asyncio
async def test_consistent_world_enqueues_nothing() -> None:
    """A strategy whose class never moved: the check is silent after every run."""
    world = _World()
    await _run_job(world, "J")
    assert world.enqueues == []
    assert world.stored_ppy == _PPY_TRAD
    assert not world.pending()


@pytest.mark.asyncio
async def test_fill_reverted_before_the_check_enqueues_nothing() -> None:
    """traditional -> crypto -> traditional during the run: the stored 252 is right.

    The check compares the CURRENT class with the stored value, not 'was there a fill',
    so a fill that was undone before the check must not cost a recompute.
    """
    world = _World()

    def _flip_and_back() -> None:
        world.fill("crypto", enqueue="never")
        world.fill("traditional", enqueue="never")

    await _run_job(world, "J", after_probe=_flip_and_back)
    assert world.enqueues == []
    assert world.stored_ppy == _PPY_TRAD


@pytest.mark.parametrize(
    "setup",
    [
        pytest.param(lambda w: setattr(w, "series_payload", None), id="no-cash-series-row"),
        pytest.param(
            lambda w: setattr(w, "series_payload", {"conventions": {}}), id="stored-value-missing"
        ),
        pytest.param(lambda w: setattr(w, "series_payload", {}), id="conventions-missing"),
        pytest.param(lambda w: setattr(w, "stored_ppy", True), id="stored-value-is-a-bool"),
        pytest.param(lambda w: setattr(w, "stored_ppy", 365.0), id="stored-value-is-a-float"),
        pytest.param(lambda w: setattr(w, "stored_ppy", "365"), id="stored-value-is-a-string"),
        pytest.param(lambda w: setattr(w, "strategy_exists", False), id="strategy-row-missing"),
        pytest.param(lambda w: setattr(w, "asset_class", None), id="asset-class-not-a-string"),
    ],
)
@pytest.mark.asyncio
async def test_no_observation_enqueues_nothing_and_reports_an_error(
    setup: Callable[[_World], None], caplog: pytest.LogCaptureFixture
) -> None:
    """A missing or malformed observation is silence, never a mismatch.

    The world's class is 'crypto' on purpose: a check that read a missing stored value
    as 0 or as the 252 default would see a mismatch against 365 and enqueue a recompute
    out of nothing. The job is done so an enqueue would not be hidden by the dedupe.

    Review M4: right after a confirmed done-mark the runner has persisted both facts, so
    their absence is an invariant violation. It is an ERROR and a Sentry message naming
    the strategy, not a WARNING nobody pages on. Still no enqueue.
    """
    world = _World(asset_class="crypto")
    world.stored_ppy = _PPY_TRAD
    world.jobs[0]["status"] = "done"
    setup(world)
    with (
        patch("services.job_worker.get_supabase", return_value=_Client(world)),
        patch("services.job_worker.sentry_sdk.capture_message") as captured,
        caplog.at_level(logging.WARNING, logger="services.job_worker"),
    ):
        await job_worker._post_done_asset_class_check(_SID, "J")
    assert world.enqueues == []
    reports = [
        r for r in caplog.records
        if r.levelno == logging.ERROR and "post-done asset-class check" in r.getMessage()
    ]
    assert len(reports) == 1, [(r.levelname, r.getMessage()) for r in caplog.records]
    assert _SID in reports[0].getMessage()
    captured.assert_called_once()
    assert _SID in captured.call_args.args[0]
    assert captured.call_args.kwargs["level"] == "error"


# ---------------------------------------------------------------------------
# Review WR-01: the follow-on enqueue retries a transient error
# ---------------------------------------------------------------------------
def _mismatched_world() -> _World:
    """Stored 252, the strategy is crypto, the job is done: the check must enqueue."""
    world = _World(asset_class="crypto")
    world.stored_ppy = _PPY_TRAD
    world.jobs[0]["status"] = "done"
    return world


def _api_error(code: str) -> Exception:
    from postgrest.exceptions import APIError

    return APIError({"message": f"boom {code}", "code": code, "details": None, "hint": None})


async def _check_with_instant_backoff(world: _World) -> None:
    with (
        patch("services.job_worker.get_supabase", return_value=_Client(world)),
        patch("services.db.DB_READ_BACKOFF_BASE_S", 0.0),
        patch("services.db.DB_READ_JITTER_MAX_S", 0.0),
    ):
        await job_worker._post_done_asset_class_check(_SID, "J")


@pytest.mark.parametrize(
    "transient",
    [
        pytest.param(lambda: _api_error("504"), id="gateway-504"),
        pytest.param(lambda: _api_error("40001"), id="serialization-40001"),
        pytest.param(lambda: httpx.ConnectError("reset"), id="transport-error"),
    ],
)
@pytest.mark.asyncio
async def test_followon_enqueue_retries_a_transient_error_and_lands(
    transient: Callable[[], BaseException],
) -> None:
    """One lost enqueue must not leave a case-3 fill on the old class under a green job.

    Neuter to redden: put the enqueue back on a bare ``db_execute``.
    """
    world = _mismatched_world()
    world.enqueue_errors = [transient()]
    await _check_with_instant_backoff(world)
    assert world.enqueue_attempts == 2
    assert len(world.enqueues) == 1, "the retried enqueue must have reached the queue"
    assert len(world.pending()) == 1


@pytest.mark.asyncio
async def test_followon_enqueue_retry_is_bounded_then_propagates() -> None:
    """A database that stays down is not retried forever: after the bound the error
    propagates, so ``main_worker``'s ERROR + Sentry containment still runs."""
    world = _mismatched_world()
    world.enqueue_errors = [_api_error("504") for _ in range(10)]
    with pytest.raises(Exception, match="boom 504"):
        await _check_with_instant_backoff(world)
    assert world.enqueue_attempts == 3  # DB_READ_MAX_RETRIES
    assert world.enqueues == []


@pytest.mark.asyncio
async def test_followon_enqueue_does_not_retry_a_non_transient_error() -> None:
    world = _mismatched_world()
    world.enqueue_errors = [_api_error("42501")]
    with pytest.raises(Exception, match="boom 42501"):
        await _check_with_instant_backoff(world)
    assert world.enqueue_attempts == 1


@pytest.mark.asyncio
async def test_residual_worker_death_between_done_mark_and_check() -> None:
    """NAMED RESIDUAL (founder ruling 2026-12-09, DEBT-12, "Record as named residual").

    W < U < D with E absorbed, and the worker dies after its done-mark and before the
    check (the hook is never run). The figures stay on the OLD class and nothing is
    pending, so nothing will ever re-run: the next recompute of any kind fixes it.

    This test CHARACTERISES the gap; it does not endorse it. It exists so the window is
    recorded by name in a test as well as in the code comment beside the check and in
    the plan SUMMARY, and so the day somebody closes it (a sweep, or moving the compare
    into the done-mark) this test is the one that must change.
    """
    world = _World()
    await _run_job(world, "J", after_write=lambda: world.fill("crypto"), run_hook=False)
    assert world.stored_ppy == _PPY_TRAD, "residual: the figures are still on the old class"
    assert world.asset_class == "crypto"
    assert not world.pending(), "residual: no follow-on exists to heal it"
