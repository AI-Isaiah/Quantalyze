"""Phase 164.9.8.1 PYXDIST (SC-1, D-01): the ``shared_test_db`` xdist group is REAL.

``tests/conftest.py`` has declared, since Phase 97, that every test module which
reaches the lane database is pinned to one xdist group so those modules never
run concurrently on different workers. The declaration was not enough: the hook
that adds the marker ran AFTER xdist's own worker hook had already turned
markers into scheduling keys, so no nodeid ever got the ``@shared_test_db``
suffix and the live fence tests raced each other across workers (the Phase 97
flake).

WHY A SUBPROCESS, NOT ``iter_markers()`` OR ``--collect-only``
--------------------------------------------------------------
The marker is VISIBLE to ``iter_markers()`` and to ``--collect-only`` even when
xdist computed the scheduling key before the conftest added it, so an in-process
check is green over a group that never formed. Only the result lines of a real
distributed run (the ``@shared_test_db`` nodeid suffix and the worker id) prove
that the group exists. This test therefore launches a real ``-n 2 --dist
loadgroup`` child session and reads what a CI reader would read.

The child selection is three OFFLINE tests from a module the conftest sentinels
pin (the partition-column tests of the fence module), so no database is needed.

2026-12-14 (pytest-xdist 3.9.0): the ``@shared_test_db`` nodeid suffix is no
longer evidence and this test no longer reads it. xdist 3.9.0 ships
pytest-dev/pytest-xdist#1388: the worker sends each item's group name beside its
nodeid, and only the controller's ``LoadGroupScheduling`` appends ``@group`` to
its own scheduling keys. A result line therefore never carries the suffix, even
when the group forms. Measured on xdist 3.9.0: with the conftest marker all three
tests ran on one worker; with the marker removed they split 2/1 across both. The
proof is now the worker set and the order. The paragraph above that names the
suffix is kept as lineage.
"""

from __future__ import annotations

import sys
from pathlib import Path

from tests.child_deadman import run_child

SERVICE_ROOT = Path(__file__).resolve().parents[1]

_CHILD_MODULE = "tests/test_compute_jobs_fencing.py"
_CHILD_SELECTION = "partition_columns"


def _nodeid_of(result_line: str) -> str:
    """The ``tests/...`` token of a verbose result line."""
    return next(t for t in result_line.split() if t.startswith("tests/"))


def test_shared_db_group_runs_on_one_worker_in_serial_order() -> None:
    """Grouped modules share ONE worker and keep serial collection order.

    Without the group, the live fence tests (which seed ``compute_jobs`` rows and
    claim through global RPCs) interleave across workers and one test's claim
    moves another's pending row. That is the Phase 97 flake, so this gate must
    fail whenever the marker stops landing before xdist reads it.
    """
    # The verdict is each child's exit code and output, never how long it took
    # (a child pytest session took 50-130 s under heavy load); `run_child` carries
    # only the shared DEADMAN, which names this test if a child hangs.
    distributed = run_child(
        "the shared_test_db xdist group forms and pins its tests to one worker "
        "(nested `-n 2 --dist loadgroup` session)",
        [
            sys.executable,
            "-m",
            "pytest",
            "-n",
            "2",
            "--dist",
            "loadgroup",
            "-v",
            "-p",
            "no:cacheprovider",
            "--no-cov",
            _CHILD_MODULE,
            "-k",
            _CHILD_SELECTION,
        ],
        cwd=SERVICE_ROOT,
    )
    assert distributed.returncode == 0, distributed.stdout + distributed.stderr

    result_lines = [
        line for line in distributed.stdout.splitlines() if line.startswith("[gw")
    ]
    # AIM: the run produced results. An empty list would pass every `all(...)`.
    assert len(result_lines) >= 3, distributed.stdout

    # The discriminating check. Ungrouped, `--dist loadgroup` makes each test its
    # own work unit and spreads three of them over both workers (measured 2/1).
    workers = {line.split()[0] for line in result_lines}
    assert len(workers) == 1, (
        f"grouped tests ran on {sorted(workers)}, expected exactly one worker, so "
        f"the shared_test_db group never formed under xdist:\n{distributed.stdout}"
    )

    serial = run_child(
        "the serial collection order the distributed run must reproduce",
        [
            sys.executable,
            "-m",
            "pytest",
            "--collect-only",
            "-q",
            "-p",
            "no:xdist",
            "-p",
            "no:cacheprovider",
            "--no-cov",
            _CHILD_MODULE,
            "-k",
            _CHILD_SELECTION,
        ],
        cwd=SERVICE_ROOT,
    )
    assert serial.returncode == 0, serial.stdout + serial.stderr
    collected = [line for line in serial.stdout.splitlines() if line.startswith("tests/")]

    assert [_nodeid_of(line) for line in result_lines] == collected, (
        "grouped tests did not run in serial collection order:\n"
        f"distributed:\n{distributed.stdout}\nserial collection:\n{serial.stdout}"
    )
