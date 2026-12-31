"""Phase 272 OKXARCHIVE plan 05 (TODO-03, AUDT-01): the OKX bills archive's floor has its own rule,
and the docstring of its day-form reader names every consumer.

WHAT THIS PROTECTS. `services.job_worker._okx_archive_floor_day` is read by five consumers: the
`okx_zero_lead` lead start, the OKX derive write floor, the coin floor and the covered-from check
(three references inside `run_derive_broker_dailies_job`), and the archive job's seam
(`okx_archive_job._live_reference` sets `flow_window_first_day` from it). Until this plan the day
was computed from `services.exchange._okx_fills_begin_floor_ms`, so re-measuring the FILLS floor
(plan 06) would have silently moved all five BILLS readers. The bills floor now lives in
`services.exchange._okx_archive_floor_ms`, a separate copy of today's arithmetic that never calls
the fills floor. Equal at this commit, deliberately not tied: no arm asserts the two functions
equal, because that assertion would go red the moment the fills floor moves, which is the point.

Tests patch the NAME `_okx_archive_floor_day` directly, so no existing reader test could notice a
change in how it is computed; the arms below are the only guard.

NEUTER (PROOF-01; recorded verbatim in the 272-05 SUMMARY):
  A-N1 delete the covered-from reader's line from the docstring of `_okx_archive_floor_day`:
       test_okx_archive_floor_day_docstring_names_every_reader goes RED.
  A-N2 add one more reference to the imported name inside another function of
       `services/okx_archive_job.py`: test_every_reader_of_okx_archive_floor_day_is_named goes RED,
       naming the new (file, function) pair.
  B-N1 make `_okx_archive_floor_ms` return `_okx_fills_begin_floor_ms(now_ms)`:
       test_the_bills_floor_does_not_follow_the_fills_floor goes RED.

CENSUS (measured at plan 05): `services/job_worker.py::run_derive_broker_dailies_job` 3,
`services/okx_archive_job.py::_live_reference` 1, and the module-level import in
`services/okx_archive_job.py`. No router and no script reads it.
"""

from __future__ import annotations

import ast
import inspect
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import pytest

from services import exchange as ex
from services import job_worker as jw

_ROOT = Path(__file__).resolve().parent.parent
_NAME = "_okx_archive_floor_day"

# The same five instants and values the fills floor's own pin carries
# (test_nullanchor_bound.py::test_the_floor_is_three_calendar_months_plus_one_day), typed by hand:
# a millisecond fraction, a February clamp in a common and a leap year, a year wrap, and the
# fixtures' 2026-11-27 clock. The bills pin carries its OWN copy: when plan 06 moves the fills
# floor it edits the fills pin and leaves this one untouched.
_BILLS_FLOOR_CASES = [
    ("2026-07-15T12:00:00.250+00:00", "2026-04-16T12:00:00.250+00:00", "2026-04-16"),
    ("2026-05-31T09:30:00+00:00", "2026-03-01T09:30:00+00:00", "2026-03-01"),  # Feb 28 + 1 day
    ("2028-05-31T00:00:00+00:00", "2028-03-01T00:00:00+00:00", "2028-03-01"),  # Feb 29 + 1 day
    ("2026-03-31T00:00:00+00:00", "2026-01-01T00:00:00+00:00", "2026-01-01"),  # Dec 31 + 1 day
    ("2026-11-27T12:00:00+00:00", "2026-08-28T12:00:00+00:00", "2026-08-28"),
]


def _ms(iso: str) -> int:
    return round(datetime.fromisoformat(iso).timestamp() * 1000)


@pytest.mark.parametrize(("now_iso", "floor_iso", "floor_day"), _BILLS_FLOOR_CASES)
def test_the_bills_floor_has_its_own_rule_at_hand_typed_dates(
    now_iso: str, floor_iso: str, floor_day: str
) -> None:
    """Every bills reader's value is unchanged by the split (AUDT-01: no behaviour change)."""
    assert ex._okx_archive_floor_ms(_ms(now_iso)) == _ms(floor_iso)
    assert jw._okx_archive_floor_day(datetime.fromisoformat(now_iso)) == floor_day


def test_the_bills_floor_does_not_follow_the_fills_floor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """TODO-03: the bills floor never follows the fills floor. A probe that moves the fills floor
    must not move the OKX write floor, the coin floor, the covered-from check, `okx_zero_lead`'s
    lead start or the archive job's seam. A sentinel rule stands in for a re-measured fills floor."""
    now = datetime(2026, 11, 27, 12, 0, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(ex, "_okx_fills_begin_floor_ms", lambda now_ms: 0)
    assert jw._okx_archive_floor_day(now) == "2026-08-28", (
        "the bills archive day followed the fills floor"
    )
    # The rule itself references no fills-floor name (a second, structural look at the same fact).
    body = ast.parse(inspect.getsource(ex._okx_archive_floor_ms))
    referenced = {n.id for n in ast.walk(body) if isinstance(n, ast.Name)} | {
        n.attr for n in ast.walk(body) if isinstance(n, ast.Attribute)
    }
    assert "_okx_fills_begin_floor_ms" not in referenced


# Every reader the docstring must name, in the words a reader of the code would search for.
_DOCSTRING_MUST_NAME = (
    "okx_zero_lead",
    "write floor",
    "coin floor",
    "covered-from",
    "run_derive_broker_dailies_job",
    "okx_archive_job",
    "flow_window_first_day",
    "_okx_archive_floor_ms",
    "does not follow",
)


def test_okx_archive_floor_day_docstring_names_every_reader() -> None:
    doc = " ".join((jw._okx_archive_floor_day.__doc__ or "").split())
    missing = [phrase for phrase in _DOCSTRING_MUST_NAME if phrase not in doc]
    assert not missing, f"the docstring of {_NAME} no longer names: {missing}"
    assert "Only ``okx_zero_lead`` reads it" not in doc, "the stale single-reader sentence is back"


# (file relative to analytics-service, enclosing function) -> number of references. The module
# level import has no enclosing function and is counted under "<module>".
_DOCUMENTED_CENSUS: Counter[tuple[str, str]] = Counter(
    {
        # 3 -> 2 (2026-12-10, Phase 274 review CR-01 / R2-H1): the covered-from check reads the
        # floor through ``_okx_write_floor`` (on OKX the archive floor itself since Phase 309, the
        # same verdict), so it is no longer a direct call.
        # 2 -> 3 (2026-12-30, Phase 308): the unexplained-outflow check of a switched account.
        # 3 -> 4 (2026-12-31, Phase 308): the first evening on which stored holdings are held against the bills.
        ("services/job_worker.py", "run_derive_broker_dailies_job"): 4,
        ("services/okx_archive_job.py", "_live_reference"): 1,
        ("services/okx_archive_job.py", "<module>"): 1,
    }
)


def _census() -> Counter[tuple[str, str]]:
    found: Counter[tuple[str, str]] = Counter()
    for folder in ("services", "routers", "scripts"):
        for path in sorted((_ROOT / folder).rglob("*.py")):
            rel = path.relative_to(_ROOT).as_posix()
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=rel)
            stack: list[str] = []

            def visit(node: ast.AST) -> None:
                is_fn = isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                if is_fn:
                    stack.append(node.name)  # type: ignore[attr-defined]
                where = (rel, stack[0] if stack else "<module>")
                if isinstance(node, ast.Name) and node.id == _NAME:
                    found[where] += 1
                elif isinstance(node, ast.Attribute) and node.attr == _NAME:
                    found[where] += 1
                elif isinstance(node, ast.ImportFrom) and any(a.name == _NAME for a in node.names):
                    found[where] += 1
                for child in ast.iter_child_nodes(node):
                    visit(child)
                if is_fn:
                    stack.pop()

            visit(tree)
    return found


def test_every_reader_of_okx_archive_floor_day_is_named() -> None:
    found = _census()
    assert found, f"the scan found no reader of {_NAME}: the census is blind"
    # The definition is a FunctionDef name, not a Name node, so it never counts itself.
    unnamed = sorted(set(found) - set(_DOCUMENTED_CENSUS))
    assert not unnamed, (
        f"a reader of {_NAME} appeared that the docstring and this census do not name: {unnamed}. "
        "Name it in the docstring of services.job_worker._okx_archive_floor_day, then here."
    )
    assert found == _DOCUMENTED_CENSUS, f"reader counts moved: found {dict(found)}"
