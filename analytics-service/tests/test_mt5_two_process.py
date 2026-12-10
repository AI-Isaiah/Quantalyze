"""Phase 273 SYNCFAULTS plan 03 (VROB-04) - two REAL OS processes, one terminal.

``[230-MT5-REGISTRY-CROSS-PROCESS-STALE]``: the holder record and the history-settled
record are module globals PER PROCESS. When the backfill worker and the API process
take turns on the one terminal, a process that recorded a key as settled kept believing
it after the other process had logged a different account in, so
``mt5_history_wait_due`` returned False and the history wait was skipped (a partial
history read, 164.6.6.3 D-15).

The fix reads the kept lease row (``acquired_at`` is stamped fresh for every new token),
so the test needs a second process that really holds the lease: a thread or a second
registry in this process would share the module globals and prove nothing. The two
processes share one ``SqliteXLeaseBackend`` file, which has the SQL's semantics.

The child is ``sys.executable -c <program>`` with ``cwd`` at the service root (the
precedent in ``test_mt5_concurrency.py::test_importing_leaf_does_not_import_job_worker``),
and its environment is a COPY of this process's with a denylist removed, so it can never
reach a real project. It closes ``get_supabase`` and the handover recorder itself,
because it has no conftest.

Failure prefixes: ``MT5-HANDOVER-PREMISE`` (the harness is broken), ``MT5-HANDOVER-WAIT``
(the wait was not due after a foreign hold), ``MT5-HANDOVER-KEPT`` (a settled key was
invalidated with no other process in between), ``MT5-HANDOVER-OBLIGATION`` (relaunch debt
or scrub owed was dropped, against the founder ruling "Two only (Recommended)").
"""
from __future__ import annotations

import os
import subprocess
import sys
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

from services import mt5_xlease
from services.mt5_client import (
    _note_terminal_holder,
    mt5_history_wait_due,
    mt5_relaunch_debt,
    mt5_scrub_owed,
    note_mt5_history_settled,
    note_mt5_relaunch_debt,
    note_mt5_scrub_owed,
)
from services.mt5_concurrency import mt5_terminal_lease, reset_terminal_state_for_tests
from services.mt5_handover import SITE_BALANCE, SITE_DERIVE
from tests.xlease_fakes import SqliteXLeaseBackend

_SERVICE_ROOT = Path(__file__).resolve().parents[1]

#: Two real-looking api_key_id values (canonical lower-case UUIDs: the lease RPC and
#: ``_is_real_holder`` both require one for a settled record).
_K1 = "11111111-1111-4111-8111-111111111111"
_K2 = "22222222-2222-4222-8222-222222222222"

_CHILD_PROGRAM = """
import asyncio
import sys

db_path, terminal_key, holder, site = sys.argv[1:5]

import services.mt5_concurrency as conc
import services.mt5_handover as handover
import services.mt5_xlease as xlease
from tests.xlease_fakes import SqliteXLeaseBackend


def _refuse():
    raise RuntimeError("the child process must never reach a real project")


async def _no_handover_row(**_kwargs):
    return None


xlease.get_supabase = _refuse
handover.get_supabase = _refuse
conc.record_mt5_terminal_handover = _no_handover_row
xlease.set_xlease_backend_for_tests(SqliteXLeaseBackend(db_path))


async def _main():
    async with conc.mt5_terminal_lease(terminal_key, holder=holder, site=site):
        pass


asyncio.run(_main())
print("CHILD_HELD")
"""

#: Names (and prefixes / suffixes) the child must not inherit: a real project's URL or
#: key, a database DSN. A COPY with a denylist removed, not an allowlist: CI's Linux
#: runner exports interpreter variables the interpreter may need to start.
_DENY_PREFIXES = ("SUPABASE", "LANE_", "TEST_SUPABASE")
_DENY_SUFFIXES = ("_SERVICE_KEY",)
_DENY_NAMES = ("DATABASE_URL",)


def _child_env() -> dict[str, str]:
    return {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(_DENY_PREFIXES)
        and not name.endswith(_DENY_SUFFIXES)
        and name not in _DENY_NAMES
    }


def _hold_in_another_process(db_path: Path, terminal_key: str, holder: str, site: str) -> None:
    """Run one empty lease in a child OS process and assert it really held the lease."""
    result = subprocess.run(
        [sys.executable, "-c", _CHILD_PROGRAM, str(db_path), terminal_key, holder, site],
        cwd=_SERVICE_ROOT,
        env=_child_env(),
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0 and "CHILD_HELD" in result.stdout, (
        "MT5-HANDOVER-PREMISE: the child process did not hold the lease "
        f"(exit={result.returncode})\nstdout={result.stdout}\nstderr={result.stderr}"
    )


@pytest.fixture
def two_process_terminal(tmp_path: Path) -> Iterator[tuple[str, Path]]:
    """A terminal key unique to the test, over a lease table in a file both processes
    open. The sqlite backend replaces the suite's granting default for this test."""
    reset_terminal_state_for_tests()
    db_path = tmp_path / "lease.sqlite3"
    previous = mt5_xlease.set_xlease_backend_for_tests(SqliteXLeaseBackend(str(db_path)))
    terminal_key = f"two-process-{uuid.uuid4().hex}.example:443"
    try:
        yield terminal_key, db_path
    finally:
        mt5_xlease.set_xlease_backend_for_tests(previous)
        # Clears the holder, settled, relaunch-debt and scrub-owed registries too.
        reset_terminal_state_for_tests()


async def test_a_foreign_holder_in_another_process_makes_the_wait_due(
    two_process_terminal: tuple[str, Path],
) -> None:
    """A1 - the tracer. P1 settles K1, a real second process holds the terminal for K2
    at another site, and P1's NEXT lease must take the history wait."""
    terminal_key, db_path = two_process_terminal

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        _note_terminal_holder(terminal_key, _K1)
        note_mt5_history_settled(terminal_key)
    assert mt5_history_wait_due(terminal_key, _K1) is False, (
        "MT5-HANDOVER-PREMISE: K1 should be settled after the first lease"
    )

    _hold_in_another_process(db_path, terminal_key, _K2, SITE_BALANCE)

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        assert mt5_history_wait_due(terminal_key, _K1) is True, (
            "MT5-HANDOVER-WAIT: another OS process held the terminal between this "
            "process's two leases, yet its settled record still says K1's history is "
            "complete, so the history wait would be skipped (a partial read)"
        )


async def test_the_same_holder_and_site_in_another_process_still_makes_the_wait_due(
    two_process_terminal: tuple[str, Path],
) -> None:
    """A2 - holder and site equality cannot be the identity. The child holds the
    terminal for the SAME key at the SAME site (two processes can do exactly that, e.g.
    the worker's derive and the API's retry of one key), and the wait is still due,
    because the evidence is the grant's ``acquired_at``, which is fresh per token."""
    terminal_key, db_path = two_process_terminal

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        _note_terminal_holder(terminal_key, _K1)
        note_mt5_history_settled(terminal_key)
    assert mt5_history_wait_due(terminal_key, _K1) is False, (
        "MT5-HANDOVER-PREMISE: K1 should be settled after the first lease"
    )

    _hold_in_another_process(db_path, terminal_key, _K1, SITE_DERIVE)

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        assert mt5_history_wait_due(terminal_key, _K1) is True, (
            "MT5-HANDOVER-WAIT: another OS process held the terminal for the SAME "
            "holder at the SAME site, and the settled record still skips the wait; "
            "holder and site equality is not evidence that nobody else held it"
        )


async def test_no_other_process_keeps_a_settled_key_settled(
    two_process_terminal: tuple[str, Path],
) -> None:
    """A3 - the other direction. With no other process in between, a settled key stays
    settled across leases and the history wait is NOT taken (no over-invalidation: a
    wait on every lease would cost every cached read its settle budget)."""
    terminal_key, _db_path = two_process_terminal

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        _note_terminal_holder(terminal_key, _K1)
        note_mt5_history_settled(terminal_key)

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        assert mt5_history_wait_due(terminal_key, _K1) is False, (
            "MT5-HANDOVER-KEPT: no other process held the terminal, yet the settled "
            "record was dropped, so every lease would pay the history wait"
        )


async def test_relaunch_debt_and_scrub_owed_survive_a_foreign_hold(
    two_process_terminal: tuple[str, Path],
) -> None:
    """A4 - founder ruling 2026-12-10, "Two only (Recommended)": the handover drops the
    holder and settled records and NOTHING else. A stale TRUE debt or scrub mark is the
    safe direction (the wizard scrub gate and the outage page), and clearing one on a
    guess would skip a scrub of a client's saved account data."""
    terminal_key, db_path = two_process_terminal

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        _note_terminal_holder(terminal_key, _K1)
        note_mt5_history_settled(terminal_key)
        note_mt5_relaunch_debt(terminal_key)
        note_mt5_scrub_owed(terminal_key)

    _hold_in_another_process(db_path, terminal_key, _K2, SITE_BALANCE)

    async with mt5_terminal_lease(terminal_key, holder=_K1, site=SITE_DERIVE):
        assert mt5_history_wait_due(terminal_key, _K1) is True, (
            "MT5-HANDOVER-WAIT: the premise of the obligation arm - the handover "
            "must have been seen"
        )
        debt, owed = mt5_relaunch_debt(terminal_key), mt5_scrub_owed(terminal_key)
        assert debt and owed, (
            "MT5-HANDOVER-OBLIGATION: the handover cleared relaunch debt or scrub "
            f"owed (debt={debt} scrub_owed={owed}); founder ruling 'Two only "
            "(Recommended)' keeps both, because a stale TRUE is the safe direction"
        )
