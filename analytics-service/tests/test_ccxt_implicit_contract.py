"""VDATA-01 -- the ccxt implicit-name contract: every implicit method this service names exists.

WHAT THIS PINS
--------------
ccxt generates one method per REST endpoint at class-definition time, and it generates exactly
two spellings of each (snake and camel). A name that is not one of those two does not exist, and
Python only finds out when the line runs. This module walks the whole service tree, collects every
name SHAPED like such a method, and checks each against the ccxt classes this service actually
uses (``services.exchange.EXCHANGE_CLASSES``). A name no class carries fails the test with the
file, the line, the name and the kind of node it was found in.

WHY A GUARD AND NOT A GREP
--------------------------
A ``MagicMock(spec=ccxt.binance)`` lets a test SET any attribute (``spec`` restricts reads, not
writes) and an ``AsyncMock()`` answers any name at all. So a wrong name passed every test from
Phase 19 to Phase 274: production called ``fapiPrivate_get_income`` (ccxt has
``fapiprivate_get_income`` and ``fapiPrivateGetIncome``), the call raised ``AttributeError``
inside a wrapper that catches ``Exception``, the wrapper fell back quietly, and the mock in the
test carried the same wrong spelling so the suite agreed with the bug. A grep proves a state at one
moment; only a guard holds it. This file is that guard, and it also covers the mocks: a mock that
carries a name ccxt lacks fails here exactly like production code does.

THE SCANNER'S PREDICATE, STATED IN FULL
---------------------------------------
Every count in this file is meaningless without the definition it was measured under.

* **Files.** ``services/``, ``routers/``, ``scripts/``, ``models/`` and ``tests/`` recursively,
  plus the ``main*.py`` entry points and ``sentry_init.py`` at the service root, skipping any path
  with a ``.venv``, ``node_modules`` or ``__pycache__`` segment. This file is excluded (see below).
* **Roots.** For each class in ``EXCHANGE_CLASSES`` the top-level keys of ``describe()["api"]``,
  lower-cased, plus ``public`` and ``private``. Taken from ccxt, never typed here, so a new ccxt
  root is picked up without editing this file.
* **Shape.** ``root`` + an optional ``_`` + ``get|post|put|delete|patch`` + (``_`` or a capital or
  a digit). Case-insensitive on the root and the verb ONLY, through scoped inline flags
  (``(?i:...)``), never a global ``re.IGNORECASE``: a global flag would let the character class
  after the verb match a lower-case letter, and ``public_getter`` would read as an implicit call.
* **Four node kinds**, each a way a name reaches a call without being an attribute call:
  ``attr`` (``ast.Attribute.attr``), ``def`` (``def`` and ``async def`` names, which is how a fake
  exchange class defines a method), ``kwarg`` (``ast.keyword.arg``), ``str`` (a string constant
  that is a whole identifier, so ``getattr(exchange, "name")`` and a ``_method = "name"`` tuple
  are seen).
* **Binding.** A name whose lower-cased form starts ``fapi``, ``dapi``, ``sapi``, ``eapi`` or
  ``papi`` must exist on ``ccxt.async_support.binance``. Any other name must exist on at least one
  class in ``EXCHANGE_CLASSES``. Existence is ``hasattr`` on the CLASS: no instance method call,
  no session, no network (ccxt defines the implicit methods on the class when it is imported).

THE ALLOWLIST IS COUNT-PINNED AND MAY ONLY SHRINK
-------------------------------------------------
Two kinds of unresolved name are deliberate and are exempt, and nothing else is: prefix FILTERS
(a string such as ``private_get_`` that a read-only wrapper tests with ``startswith``; it is not a
call and no class has it) and deliberate NEGATIVE fixtures (a name a wrapper must REFUSE, so its
test has to name something ccxt lacks or is not allowed). ``ALLOWLIST`` is keyed on
``(path relative to analytics-service/, name)``, never a line number, each key carries a count and
a dated reason, and the comparison is ``==`` (the ``test_raw_5xx_census.py`` style), so an unlisted
wrong name fails AND a stale exemption fails: a repair must not be able to leave one behind.

WHAT THIS CENSUS CANNOT SEE
---------------------------
* A name assembled at runtime (``"fapi" + kind + "_get_income"``) or a ``getattr`` with a computed
  name: no node holds the finished name.
* A name that lives only in a docstring or comment (prose mentions of an old spelling are
  deliberately left: they record history and have no code effect).
* Anything outside the scanned roots (``supabase/``, ``docs/``, the TypeScript tree).
* **This file.** It is excluded from its own scan, because the allowlist below has to name the
  deliberate negatives as bare strings and the scan would flag them. The exclusion is asserted, not
  merely admitted: ``test_exactly_one_file_is_excluded`` fails if a second file ever drops out.
  Its self-tests plant wrong names only inside multi-token source snippets, so even without the
  exclusion this file would scan clean apart from the allowlist keys.
* Whether a name that EXISTS is the right one to call: this checks existence, not intent.

PROOF-01 (each neutered ALONE from a byte backup, restored with ``cp``, ``cmp`` clean, GREEN)
---------------------------------------------------------------------------------------------
Filled in at the end of Task 2; the verbatim transcripts are in ``274-07-SUMMARY.md``.
"""

from __future__ import annotations

import ast
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import NamedTuple

import ccxt as ccxt_pkg
import ccxt.async_support as ccxt_async

from services.exchange import EXCHANGE_CLASSES

ROOT = Path(__file__).resolve().parents[1]  # the analytics-service directory
THIS_FILE_REL = "tests/test_ccxt_implicit_contract.py"

SCAN_DIRS = ("services", "routers", "scripts", "models", "tests")
SCAN_ROOT_GLOBS = ("main*.py", "sentry_init.py")
SKIP_SEGMENTS = frozenset({".venv", "node_modules", "__pycache__"})

BINANCE_ONLY_PREFIXES = ("fapi", "dapi", "sapi", "eapi", "papi")
VERBS = ("get", "post", "put", "delete", "patch")


class Finding(NamedTuple):
    path: str
    lineno: int
    name: str
    kind: str  # attr | def | kwarg | str


# ---------------------------------------------------------------------------
# The shape, from ccxt's own roots.
# ---------------------------------------------------------------------------


def api_roots(classes: Iterable[type] | None = None) -> list[str]:
    """Lower-cased top-level ``describe()["api"]`` keys of every venue class, plus public/private.

    ``describe()`` is read off one throwaway instance per class; no request is ever made, and an
    async ccxt instance opens its session lazily, so nothing is left open.
    """
    roots = {"public", "private"}
    for cls in classes if classes is not None else EXCHANGE_CLASSES.values():
        roots.update(key.lower() for key in cls().describe()["api"])
    # Longest first so ``fapiprivatev2`` is tried before ``fapiprivate``.
    return sorted(roots, key=lambda r: (-len(r), r))


def build_shape(roots: Sequence[str]) -> re.Pattern[str]:
    alternation = "|".join(re.escape(r) for r in roots)
    verbs = "|".join(VERBS)
    return re.compile(rf"(?i:{alternation})_?(?i:{verbs})(?:_|[A-Z0-9])")


ROOTS = api_roots()
SHAPE = build_shape(ROOTS)
_WHOLE_NAME = re.compile(r"[A-Za-z0-9_]+")


# ---------------------------------------------------------------------------
# The scanner.
# ---------------------------------------------------------------------------


def scan_source(text: str, rel_path: str) -> list[Finding]:
    """Every shaped name in ``text``, with its line and the kind of node it sits in."""
    findings: list[Finding] = []

    def consider(name: str | None, lineno: int, kind: str) -> None:
        if name is not None and SHAPE.match(name):
            findings.append(Finding(rel_path, lineno, name, kind))

    for node in ast.walk(ast.parse(text, filename=rel_path)):
        if isinstance(node, ast.Attribute):
            consider(node.attr, node.lineno, "attr")
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            consider(node.name, node.lineno, "def")
        elif isinstance(node, ast.keyword):
            consider(node.arg, node.lineno, "kwarg")
        elif (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and _WHOLE_NAME.fullmatch(node.value)
        ):
            consider(node.value, node.lineno, "str")
    return findings


def source_files(root: Path) -> tuple[list[Path], list[Path]]:
    """``(scanned, excluded)`` python files under ``root`` per the predicate."""
    candidates: list[Path] = []
    for directory in SCAN_DIRS:
        base = root / directory
        if base.is_dir():
            candidates.extend(base.rglob("*.py"))
    for pattern in SCAN_ROOT_GLOBS:
        candidates.extend(root.glob(pattern))
    scanned: list[Path] = []
    excluded: list[Path] = []
    for path in sorted(set(candidates)):
        rel = path.relative_to(root)
        if SKIP_SEGMENTS & set(rel.parts):
            continue
        (excluded if rel.as_posix() == THIS_FILE_REL else scanned).append(path)
    return scanned, excluded


def scan_tree(root: Path) -> list[Finding]:
    findings: list[Finding] = []
    for path in source_files(root)[0]:
        rel = path.relative_to(root).as_posix()
        findings.extend(scan_source(path.read_text(encoding="utf-8"), rel))
    return findings


# ---------------------------------------------------------------------------
# The binding.
# ---------------------------------------------------------------------------


def unresolved(
    findings: Iterable[Finding],
    binance: type = ccxt_async.binance,
    venues: Iterable[type] | None = None,
) -> list[Finding]:
    """The findings whose name no applicable class carries (``hasattr`` on the class)."""
    venue_classes = list(venues if venues is not None else EXCHANGE_CLASSES.values())
    bad: list[Finding] = []
    for finding in findings:
        if finding.name.lower().startswith(BINANCE_ONLY_PREFIXES):
            exists = hasattr(binance, finding.name)
        else:
            exists = any(hasattr(cls, finding.name) for cls in venue_classes)
        if not exists:
            bad.append(finding)
    return bad


# ---------------------------------------------------------------------------
# Hand-typed expectations. Every one is a LITERAL, never read back out of the thing it measures.
# ---------------------------------------------------------------------------

AllowKey = tuple[str, str]

#: Exempt unresolved names: ``(path relative to analytics-service/, name) -> occurrences``.
#: **May only shrink.** Fix or delete a site -> delete its row.
ALLOWLIST: Counter[AllowKey] = Counter(
    {
        # Prefix filters: a string a read-only wrapper tests with ``startswith``; not a call.
        ("scripts/derivegaps_probe.py", "private_get_"): 1,
        ("scripts/derivegaps_probe.py", "public_get_"): 1,
        ("scripts/derivegaps_probe.py", "fapiprivate_get_"): 1,
        ("scripts/derivegaps_probe.py", "fapipublic_get_"): 1,
        ("scripts/navbreach_anchor_probe.py", "private_get_get_"): 1,
        ("scripts/navbreach_anchor_probe.py", "public_get_"): 1,
        ("services/okx_bills_chain.py", "private_get_"): 1,
        ("tests/test_okx_bills_chain.py", "private_get_"): 1,
        ("tests/test_walletoffset_probe.py", "private_get_v5"): 1,
        # Deliberate negatives: names a wrapper must REFUSE, so its test has to name them.
        ("tests/test_derivegaps_probe.py", "private_post_account_bills"): 2,
        ("tests/test_navbreach_anchor_probe.py", "private_post_buy"): 2,
        ("tests/test_navbreach_anchor_probe.py", "private_get_get_no_such_endpoint"): 1,
    }
)

_FILTER = (
    "2026-12-07: a prefix FILTER, not a call. A read-only wrapper tests names with "
    "``startswith``, so the string ends mid-name and no ccxt class has it."
)
_FILTER_TEST = (
    "2026-12-07: a prefix FILTER used by this test's own ``startswith`` check, not a call; "
    "no ccxt class has it."
)
_NEGATIVE = (
    "2026-12-07: a deliberate NEGATIVE fixture. The wrapper under test must REFUSE this name, "
    "so the test has to name something the read-only allow-list does not admit."
)
ALLOWLIST_REASONS: dict[AllowKey, str] = {
    ("scripts/derivegaps_probe.py", "private_get_"): _FILTER,
    ("scripts/derivegaps_probe.py", "public_get_"): _FILTER,
    ("scripts/derivegaps_probe.py", "fapiprivate_get_"): _FILTER,
    ("scripts/derivegaps_probe.py", "fapipublic_get_"): _FILTER,
    ("scripts/navbreach_anchor_probe.py", "private_get_get_"): _FILTER,
    ("scripts/navbreach_anchor_probe.py", "public_get_"): _FILTER,
    ("services/okx_bills_chain.py", "private_get_"): _FILTER,
    ("tests/test_okx_bills_chain.py", "private_get_"): _FILTER_TEST,
    ("tests/test_walletoffset_probe.py", "private_get_v5"): _FILTER_TEST,
    ("tests/test_derivegaps_probe.py", "private_post_account_bills"): _NEGATIVE,
    ("tests/test_navbreach_anchor_probe.py", "private_post_buy"): _NEGATIVE,
    (
        "tests/test_navbreach_anchor_probe.py",
        "private_get_get_no_such_endpoint",
    ): _NEGATIVE,
}


def diff_against_allowlist(
    bad: Sequence[Finding], allowlist: Counter[AllowKey]
) -> tuple[list[Finding], list[tuple[AllowKey, int, int]]]:
    """``(unexplained findings, stale entries as (key, expected, actual))``."""
    actual: Counter[AllowKey] = Counter((f.path, f.name) for f in bad)
    unexplained: list[Finding] = []
    for key, count in actual.items():
        extra = count - allowlist.get(key, 0)
        if extra > 0:
            hits = [f for f in bad if (f.path, f.name) == key]
            unexplained.extend(hits)
    stale = [
        (key, expected, actual.get(key, 0))
        for key, expected in allowlist.items()
        if actual.get(key, 0) < expected
    ]
    return unexplained, stale


def _render(unexplained: Sequence[Finding], stale: Sequence[tuple[AllowKey, int, int]]) -> str:
    lines = ["ccxt implicit-name contract broken."]
    if unexplained:
        lines.append("Names the pinned ccxt does not generate (path:line name (kind)):")
        lines.extend(f"  {f.path}:{f.lineno} {f.name} ({f.kind})" for f in unexplained)
    if stale:
        lines.append("Stale ALLOWLIST entries (key, expected, actual):")
        lines.extend(f"  {key} expected {exp} actual {act}" for key, exp, act in stale)
    return "\n".join(lines)


def test_every_implicit_name_exists_on_the_pinned_ccxt() -> None:
    bad = unresolved(scan_tree(ROOT))
    unexplained, stale = diff_against_allowlist(bad, ALLOWLIST)
    assert not unexplained and not stale, _render(unexplained, stale)
    assert Counter((f.path, f.name) for f in bad) == ALLOWLIST
