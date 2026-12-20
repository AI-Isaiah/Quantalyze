"""Cross-language margin pin: the FX refresh deadline sits under the seam budget.

Phase 290 / plan 03 (FX-01). The service bounds the whole ``POST /api/fx-refresh``
under ``asyncio.wait_for`` with ``routers.cron._FX_REFRESH_DEADLINE_S``. That
deadline only helps if the service answers BEFORE the TypeScript seam aborts the
request: past the seam's ``timeoutMs`` the caller has already given up, so the
service's clean ``FX_REFRESH_FAILED`` 500 would reach nobody and the cron would
report a deadline instead of the service's own diagnosis.

The budget is read BY SYMBOL from ``src/lib/resilient-fetch.ts`` (the
``SEAM_BUDGETS["fx-refresh"]`` row's first key, ``timeoutMs``), never restated
here, so retuning either side without the other fails this file. The same shape
as ``tests/test_benchmark_refresh.py::test_deadline_sits_below_the_typescript_seam_budget``.
"""

from __future__ import annotations

import re
from pathlib import Path

from routers import cron as cron_mod

_SEAM_SOURCE = Path(__file__).resolve().parents[2] / "src" / "lib" / "resilient-fetch.ts"
_ROW_RE = re.compile(r'"fx-refresh":\s*\{\s*timeoutMs:\s*([\d_]+)')
_MARGIN_MS = 10_000


def _source() -> str:
    return _SEAM_SOURCE.read_text(encoding="utf-8")


def test_fx_refresh_deadline_sits_at_least_ten_seconds_below_the_seam_budget() -> None:
    matches = _ROW_RE.findall(_source())
    assert len(matches) == 1, (
        'SEAM_BUDGETS["fx-refresh"] must be read from exactly one row with '
        f"timeoutMs as its first key; found {len(matches)}"
    )
    budget_ms = int(matches[0].replace("_", ""))
    deadline_ms = cron_mod._FX_REFRESH_DEADLINE_S * 1000
    assert 0 < deadline_ms <= budget_ms - _MARGIN_MS, (deadline_ms, budget_ms)


def test_exactly_one_fx_refresh_budget_row_is_declared() -> None:
    """A duplicated or renamed row must fail loudly with the row text quoted,
    not silently leave the margin test reading the wrong one."""
    source = _source()
    rows = [m.group(0) for m in re.finditer(r'"fx-refresh":\s*\{[^\n]*\n[^\n]*', source)]
    assert len(rows) == 1, (
        f'expected exactly one "fx-refresh": {{ row in resilient-fetch.ts, '
        f"found {len(rows)}: {rows!r}"
    )
