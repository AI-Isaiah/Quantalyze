"""Phase 277 (DEBT-04) - the unbounded-select census, Python half.

WHAT THIS PINS
--------------
PostgREST caps every response at ``max_rows`` (1000 on the hosted project; the local
stack's ``supabase/config.toml`` sets the same). It answers HTTP 200 with no error and a
PARTIAL body, so a supabase-py ``.table(...).select(...)`` with no bound truncates silently
once its filtered row set passes 1000 rows. This file walks ``analytics-service/**/*.py``
with ``ast`` and requires every such chain to be either bounded by syntax, fixed, or
itemised in ``scripts/unbounded-select-census/ledger-py.txt`` with a reason class. A NEW
unbounded select fails the live-tree test with its file, line, table and the three remedies.
The ledger file, not a literal in this test, is the expectation, and it is the ONLY row
source this judge reads: the gate is strict, so a defect is fixed and never excused by a
side file.

THE SCANNER'S PREDICATE, STATED IN FULL
---------------------------------------
Every count here is meaningless without the definition it was measured under.

1. A CHAIN ROOT is an ``ast.Call`` whose ``func`` is an ``ast.Attribute`` with attr ``table``
   or ``from_`` and a first positional argument. A string literal names the table; an
   ``ast.Name`` is recorded ``<NAME>`` (a module constant); anything else is
   ``<dynamic:EXPR>`` with ``ast.unparse`` output and all whitespace removed.
2. The chain walks UP while the parent is an ``ast.Attribute`` whose parent is a ``Call`` on
   it, collecting ``(attr, call)``. An uncalled ``.not_`` attribute is stepped over, because
   ``.not_.in_(...)`` is a property access followed by a call, not two calls.
3. A chain whose top is argument 0 (or the ``builder=`` keyword) of a call to
   ``paginated_select`` (bare name or attribute) is bounded, ``via=paginated_select``.
4. A chain whose top is the value of ``x = ...`` or ``x: T = ...`` is followed within the
   enclosing ``def``: every Load of ``x`` merges the methods it carries, a reassignment from
   a use of ``x`` is followed, and a Load passed as argument 0 of ``paginated_select``
   bounds it. A nested function, lambda or comprehension that binds its own ``x`` lends
   nothing, and neither does a Load in the other branch of an ``if`` (or another ``match``
   case) from the assignment. Following still ignores execution order: a variable rebound
   later in the same block merges both uses; findings carry ``var=True`` so a reviewer can
   see which acceptances relied on it. A root held in a variable with nothing chained on it
   (``t = sb.table("a")``) is a TABLE HANDLE: each use of ``t`` is its own query, so a
   bounded ``t.select("*").limit(3)`` never excuses an unbounded ``t.select("*")``.
5. A CANDIDATE is a chain whose merged methods include ``select``.
6. A candidate is accepted iff its methods intersect ``{limit, range, single,
   maybe_single}``, or ``select(...)`` has the keyword ``head=True`` (a literal ``True``),
   or an ``eq`` call has the string literal ``"id"`` as its first argument. Otherwise it is
   UNBOUNDED. A ``limit`` / ``range`` call carrying ``foreign_table=`` or ``referenced_table=``
   (or ``**kwargs``, or a third positional ``range`` argument) cuts an EMBEDDED resource, not the root rows, and counts as nothing.
7. THE LIMIT ARM. ``.limit(x)`` resolves when ``x`` is an int literal, a module-level
   ``NAME = <int>`` / ``NAME: T = <int>`` in the SAME module, or ``a +/- b`` or ``a * b`` of those;
   ``.range(a, b)`` resolves to ``b - a + 1`` when both resolve. A resolved value above
   1000 makes the candidate LIMIT_OVER_CAP (PostgREST truncates it at 1000 while the code
   believes it got N); it can never be ledgered. A value of exactly 1000 is accepted and
   printed as the residual ``limit-at-cap``; an unresolvable argument is accepted and
   printed as ``limit-unresolved``. Neither is a finding, but each count is PINNED
   (``RESIDUAL_PINS``): a new one fails the live test until it is read and the pin moved.
8. KEY: ``(repo-relative file, table, nearest def/async def name or <module>, ordinal)``.
   The ordinal is 1-based among ALL candidates on that table inside that function, bounded
   or not, ordered by ``(lineno, col_offset)`` (``ast.walk`` order is not source order).

LEDGER ROWS
-----------
Exactly 7 TAB-separated fields:
``layer<TAB>file<TAB>table<TAB>function<TAB>ordinal<TAB>class<TAB># note``.
Blank lines and lines starting ``#`` are comments; the ledger records its row count in a
comment line and that count must equal the number of data lines. Classes are the closed
set ``UK IN REF MUT PS UIS WC RET OP``. A finding verdict (``UNBOUNDED``,
``LIMIT_OVER_CAP``) in the class column is not a class and is refused as ``UNKNOWN CLASS``:
a defect is fixed, never ledgered. A ``LIMIT_OVER_CAP`` site cannot be ledgered at all
(``NOT LEDGERABLE``), and neither can a ``PS`` row on a table in ``TIME_DRIVEN_TABLES``
(a cron, a sync or a log writes it, so "bounded by human usage" is not a claim that holds).

ACCEPTED ASSUMPTION (OQ4)
-------------------------
``services.db.paginated_select`` stops on a SHORT page. That is accepted only while hosted
``max_rows`` equals its default ``page_size`` of 1000; a server cap below 1000 would make
every page short and truncate. Several keyset loops accepted by this gate stop the same
way. The TS helper stops on an empty page instead; ``paginated_select`` stays unchanged.

OMISSIONS, WITH REASONS
-----------------------
* ``tests/`` (test code), ``.venv``, ``venv``, ``__pycache__``, ``node_modules``.
* ``analytics-service/scripts/`` (OQ2): operator tools run by hand, the same reason the root
  ``scripts/`` is out. Measured by this scanner on 2026-12-07: 23 select chains, 11 of them
  unbounded.
* ``.rpc()`` set-returning calls are an UNMEASURED residual (3 distinct set-returning names
  upper bound: ``claim_compute_jobs``, ``claim_compute_jobs_with_priority``,
  ``renew_compute_job_claims``); they are not ``.select()`` chains.

WHAT THIS CENSUS CANNOT SEE
---------------------------
* A builder bounded in ANOTHER function (it is returned or passed to a helper), or a
  client wrapper that hides ``.table``.
* ``.rpc()`` set returns, and raw HTTP to PostgREST.
* An unresolvable ``.limit``/``.range`` argument (a function-local constant, a variable;
  printed as ``limit-unresolved`` and pinned by count), and whether an at-cap limit has a
  reach check. A consequence: ``routers/match.py``
  ``.limit(CRON_BATCH_SIZE + 1)`` is invisible here; plan 277-05 fixes it with its own test.
"""

from __future__ import annotations

import ast
import os
import re
from collections import Counter
from pathlib import Path
from typing import NamedTuple

import pytest

from tests._scan_helpers import _repo_root

# --------------------------------------------------------------------------------------
# Policy
# --------------------------------------------------------------------------------------

CAP = 1000
BOUND_METHODS = frozenset({"limit", "range", "single", "maybe_single"})
#: Keywords that aim a ``.limit`` / ``.range`` at an EMBEDDED resource: ``.limit(1,
#: foreign_table="x")`` cuts the embedded rows, not the root rows, so it bounds nothing.
EMBEDDED_KWARGS = frozenset({"foreign_table", "referenced_table"})
#: The accepted-but-unjudged limits, measured 2026-12-09 and pinned EXACTLY. CONTEXT accepts a
#: ``.limit`` / ``.range`` without a reach check, so none of these is a finding, but a NEW one is a
#: read nobody has looked at: the live test fails, names the site, and the pin moves only with a
#: reviewed reason in the diff. A residual that goes away fails too.
RESIDUAL_PINS = {"limit-at-cap": 6, "limit-unresolved": 8}
#: Tables with a TIME-DRIVEN writer (a cron, a sync, an append-only log): their rows grow with time,
#: so a ``PS`` ledger row (bounded by human usage) is refused for them. The TS gate declares the same
#: list (``TIME_DRIVEN_TABLES`` in ``scripts/unbounded-select-census/policy.ts``): keep the two in step.
TIME_DRIVEN_TABLES = frozenset(
    {
        "portfolio_alerts",
        "compute_jobs",
        "cron_runs",
        "trades",
        "positions",
        "funding_fees",
        "audit_log",
        "match_batches",
        "match_candidates",
        "token_price_history",
    }
)
PAGINATORS = frozenset({"paginated_select"})
TABLE_ATTRS = frozenset({"table", "from_"})
EXCLUDED_DIRS = frozenset({"tests", "scripts", ".venv", "venv", "__pycache__", "node_modules"})
LEDGER_CLASSES = ("UK", "IN", "REF", "MUT", "PS", "UIS", "WC", "RET", "OP")

CENSUS_DIR = "scripts/unbounded-select-census"
LEDGER_FILE = f"{CENSUS_DIR}/ledger-py.txt"

#: Where the walk starts. PROOF-01 neuter 7 points this at an empty directory.
ANALYTICS_ROOT = _repo_root() / "analytics-service"

# --------------------------------------------------------------------------------------
# Scanner
# --------------------------------------------------------------------------------------


class Finding(NamedTuple):
    """One select candidate. ``verdict`` is BOUNDED, UNBOUNDED or LIMIT_OVER_CAP."""

    file: str
    table: str
    function: str
    ordinal: int
    lineno: int
    verdict: str
    via: str  # why a BOUNDED chain is accepted; "" otherwise
    rows: int | None  # the resolved limit that exceeds the cap (LIMIT_OVER_CAP only)
    residuals: tuple[str, ...]  # limit-at-cap / limit-unresolved
    var: bool  # the acceptance or the select relied on following a variable

    @property
    def key(self) -> tuple[str, str, str, int]:
        return (self.file, self.table, self.function, self.ordinal)


def _parents(tree: ast.AST) -> dict[ast.AST, ast.AST]:
    parent: dict[ast.AST, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parent[child] = node
    return parent


def _module_consts(tree: ast.Module) -> dict[str, int]:
    """Module-level ``NAME = <int>`` and ``NAME: T = <int>`` (the limit arm's resolver)."""
    out: dict[str, int] = {}
    for stmt in tree.body:
        target: ast.expr | None = None
        value: ast.expr | None = None
        if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1:
            target, value = stmt.targets[0], stmt.value
        elif isinstance(stmt, ast.AnnAssign):
            target, value = stmt.target, stmt.value
        if (
            isinstance(target, ast.Name)
            and isinstance(value, ast.Constant)
            and isinstance(value.value, int)
            and not isinstance(value.value, bool)
        ):
            out[target.id] = value.value
    return out


def _eval_int(node: ast.expr, consts: dict[str, int]) -> int | None:
    if isinstance(node, ast.Constant):
        v = node.value
        return v if isinstance(v, int) and not isinstance(v, bool) else None
    if isinstance(node, ast.Name):
        return consts.get(node.id)
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult)):
        left = _eval_int(node.left, consts)
        right = _eval_int(node.right, consts)
        if left is None or right is None:
            return None
        if isinstance(node.op, ast.Add):
            return left + right
        return left - right if isinstance(node.op, ast.Sub) else left * right
    return None


def _chain_up(
    start: ast.AST, parent: dict[ast.AST, ast.AST]
) -> tuple[list[tuple[str, ast.Call]], ast.AST]:
    """Walk up ``start.m1(...).m2(...)``; return the methods and the top node."""
    methods: list[tuple[str, ast.Call]] = []
    cur = start
    while True:
        p = parent.get(cur)
        if not (isinstance(p, ast.Attribute) and p.value is cur):
            break
        gp = parent.get(p)
        if isinstance(gp, ast.Call) and gp.func is p:
            methods.append((p.attr, gp))
            cur = gp
            continue
        if p.attr == "not_":  # NOT-STEP-OVER: ``.not_`` is a property, not a call
            cur = p
            continue
        break
    return methods, cur


def _paginator_name(func: ast.expr) -> str | None:
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return None


def _is_paginator_arg(top: ast.AST, p: ast.AST | None) -> bool:
    if not isinstance(p, ast.Call) or _paginator_name(p.func) not in PAGINATORS:
        return False
    if p.args and p.args[0] is top:
        return True
    return any(kw.arg == "builder" and kw.value is top for kw in p.keywords)


def _assigned_name(top: ast.AST, p: ast.AST | None) -> str | None:
    if (
        isinstance(p, ast.Assign)
        and p.value is top
        and len(p.targets) == 1
        and isinstance(p.targets[0], ast.Name)
    ):
        return p.targets[0].id
    if isinstance(p, ast.AnnAssign) and p.value is top and isinstance(p.target, ast.Name):
        return p.target.id
    return None


def _enclosing_def(node: ast.AST, parent: dict[ast.AST, ast.AST]) -> ast.AST | None:
    cur = parent.get(node)
    while cur is not None:
        if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return cur
        cur = parent.get(cur)
    return None


class _Trace(NamedTuple):
    methods: list[tuple[str, ast.Call]]
    paginated: bool
    var: bool
    at: ast.expr  # the chain root, or the use of a table handle that starts this query


_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)


def _binds(scope: ast.AST, name: str) -> bool:
    """Does the nested function, lambda or comprehension ``scope`` bind its own ``name``?"""
    if isinstance(scope, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
        return any(isinstance(t, ast.Name) and t.id == name for g in scope.generators for t in ast.walk(g.target))
    if not isinstance(scope, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
        return False
    a = scope.args
    params = [*a.posonlyargs, *a.args, *a.kwonlyargs, *([a.vararg] if a.vararg else []), *([a.kwarg] if a.kwarg else [])]
    if any(p.arg == name for p in params):
        return True
    body = scope.body if isinstance(scope.body, list) else [scope.body]
    declared = any(isinstance(n, (ast.Nonlocal, ast.Global)) and name in n.names for b in body for n in ast.walk(b))
    return not declared and any(
        isinstance(n, ast.Name) and n.id == name and isinstance(n.ctx, ast.Store) for b in body for n in ast.walk(b)
    )


def _exclusive(a: ast.AST, b: ast.AST, parent: dict[ast.AST, ast.AST]) -> bool:
    """Do ``a`` and ``b`` sit in different branches of one ``if`` or different ``match`` cases?"""
    chain_a = [a]
    while chain_a[-1] in parent:
        chain_a.append(parent[chain_a[-1]])
    at = {id(n): i for i, n in enumerate(chain_a)}
    child_b = b
    while child_b in parent and id(parent[child_b]) not in at:
        child_b = parent[child_b]
    common = parent.get(child_b)
    if common is None or id(common) not in at or at[id(common)] == 0:
        return False
    child_a = chain_a[at[id(common)] - 1]
    if isinstance(common, ast.If):
        return (child_a in common.body and child_b in common.orelse) or (child_a in common.orelse and child_b in common.body)
    return hasattr(ast, "Match") and isinstance(common, ast.Match) and child_a is not child_b


def _loads(top: ast.AST, name: str, parent: dict[ast.AST, ast.AST], tree: ast.AST) -> list[ast.Name]:
    """Every Load of the variable ``name`` that ``top``'s binding can reach: its own function, never a
    nested scope that rebinds the name, never the other branch of an ``if`` or ``match``."""
    out: list[ast.Name] = []

    def visit(n: ast.AST) -> None:
        for child in ast.iter_child_nodes(n):
            if isinstance(child, _SCOPES) and _binds(child, name):
                continue
            if isinstance(child, ast.Name) and child.id == name and isinstance(child.ctx, ast.Load):
                if not _exclusive(top, child, parent):
                    out.append(child)
            visit(child)

    visit(_enclosing_def(top, parent) or tree)
    return out


def _embedded(name: str, call: ast.Call) -> bool:
    """A ``.limit`` / ``.range`` aimed at an embedded resource (or carrying ``**kwargs`` that may be).
    postgrest-py's ``limit`` takes the table keyword-only, but ``range(start, end, foreign_table=None)``
    also takes it positionally, so a third positional argument to ``range`` is an embedded bound too."""
    if name not in ("limit", "range"):
        return False
    if any(kw.arg is None or kw.arg in EMBEDDED_KWARGS for kw in call.keywords):
        return True
    return name == "range" and len(call.args) >= 3


def _trace(root: ast.Call, parent: dict[ast.AST, ast.AST], tree: ast.AST) -> list[_Trace]:
    """Every query that starts at the chain root. A root held in a variable with nothing chained on it
    is a TABLE HANDLE, and each use of the handle is its own query: ``t.select("*")`` and
    ``t.select("*").limit(3)`` on one handle are two reads, and the bounded one excuses nothing."""

    def follow(start: ast.AST, seen: set[str], at: ast.expr, var: bool) -> _Trace:
        methods: list[tuple[str, ast.Call]] = []
        paginated = False
        work: list[ast.AST] = [start]
        while work:
            ms, top = _chain_up(work.pop(), parent)
            methods.extend(ms)
            p = parent.get(top)
            if _is_paginator_arg(top, p):
                paginated = True
                continue
            name = _assigned_name(top, p)
            if name is None or name in seen:
                continue
            seen.add(name)
            var = True
            work.extend(_loads(top, name, parent, tree))
        return _Trace(methods, paginated, var, at)

    ms, top = _chain_up(root, parent)
    p = parent.get(top)
    handle = _assigned_name(top, p)
    if not ms and handle is not None and not _is_paginator_arg(top, p):
        return [follow(use, {handle}, use, True) for use in _loads(top, handle, parent, tree)]
    return [follow(root, set(), root, False)]


def _table_name(call: ast.Call) -> str:
    arg = call.args[0]
    if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
        return arg.value
    if isinstance(arg, ast.Name):
        return f"<{arg.id}>"
    return "<dynamic:" + re.sub(r"\s+", "", ast.unparse(arg)) + ">"


def _is_chain_root(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in TABLE_ATTRS
        and bool(node.args)
    )


def _head_true(select: ast.Call) -> bool:
    return any(
        kw.arg == "head" and isinstance(kw.value, ast.Constant) and kw.value.value is True
        for kw in select.keywords
    )


def _eq_id(eq: ast.Call) -> bool:
    return (
        bool(eq.args)
        and isinstance(eq.args[0], ast.Constant)
        and eq.args[0].value == "id"
    )


def _limit_arm(
    methods: list[tuple[str, ast.Call]], consts: dict[str, int]
) -> tuple[int | None, tuple[str, ...]]:
    """Resolved row bound above the cap (or None) plus the accepted residual tags."""
    resolved: list[int] = []
    residuals: set[str] = set()
    for name, call in methods:
        value: int | None
        if _embedded(name, call):
            continue
        if name == "limit":
            value = _eval_int(call.args[0], consts) if call.args else None
        elif name == "range":
            lo = _eval_int(call.args[0], consts) if len(call.args) >= 2 else None
            hi = _eval_int(call.args[1], consts) if len(call.args) >= 2 else None
            value = hi - lo + 1 if lo is not None and hi is not None else None
        else:
            continue
        if value is None:
            residuals.add("limit-unresolved")
        else:
            resolved.append(value)
    top = max(resolved) if resolved else None
    if top is not None and top == CAP:
        residuals.add("limit-at-cap")
    return (top if top is not None and top > CAP else None), tuple(sorted(residuals))


def scan_source(
    rel_path: str, source: str, consts: dict[str, int] | None = None
) -> list[Finding]:
    """Every select candidate in ``source``, per the module docstring's predicate.

    ONE implementation: the disk walk and every needle go through this function, so a
    needle never exercises a second copy of the logic. ``consts`` adds to (and overrides)
    the module's own integer constants.
    """
    tree = ast.parse(source)
    parent = _parents(tree)
    all_consts = {**_module_consts(tree), **(consts or {})}

    raw: list[tuple[ast.Call, str, str, _Trace]] = []
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and _is_chain_root(node)):
            continue
        enclosing = _enclosing_def(node, parent)
        fn = enclosing.name if isinstance(enclosing, (ast.FunctionDef, ast.AsyncFunctionDef)) else "<module>"
        for trace in _trace(node, parent, tree):
            if any(name == "select" for name, _ in trace.methods):
                raw.append((node, _table_name(node), fn, trace))

    raw.sort(key=lambda r: (r[3].at.lineno, r[3].at.col_offset))
    ordinals: Counter[tuple[str, str]] = Counter()
    findings: list[Finding] = []
    for node, table, fn, trace in raw:
        ordinals[(table, fn)] += 1
        # a limit aimed at an embedded resource bounds nothing about the root rows
        methods = [(n, c) for n, c in trace.methods if not _embedded(n, c)]
        names = {name for name, _ in methods}
        via = ""
        if trace.paginated:
            via = "paginated_select"
        elif names & BOUND_METHODS:
            via = "syntax"
        elif any(_head_true(c) for n, c in methods if n == "select"):
            via = "head"
        elif any(_eq_id(c) for n, c in methods if n == "eq"):
            via = "pk"
        over, residuals = _limit_arm(methods, all_consts)
        if over is not None:
            verdict = "LIMIT_OVER_CAP"
        else:
            verdict = "BOUNDED" if via else "UNBOUNDED"
        findings.append(
            Finding(
                rel_path,
                table,
                fn,
                ordinals[(table, fn)],
                trace.at.lineno,
                verdict,
                via,
                over,
                residuals,
                trace.var,
            )
        )
    return findings


def scanned_files(root: Path) -> list[Path]:
    """Every ``*.py`` under ``root`` outside ``EXCLUDED_DIRS`` (pruned, never descended)."""
    out: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDED_DIRS)
        out.extend(Path(dirpath) / f for f in sorted(filenames) if f.endswith(".py"))
    return out


# --------------------------------------------------------------------------------------
# Rows
# --------------------------------------------------------------------------------------


class Row(NamedTuple):
    source: str  # file label for messages
    line: int
    file: str
    table: str
    function: str
    ordinal: int
    tag: str  # ledger class
    note: str

    @property
    def key(self) -> tuple[str, str, str, int]:
        return (self.file, self.table, self.function, self.ordinal)


class Parsed(NamedTuple):
    rows: list[Row]  # well-formed, known-tag rows only
    problems: list[str]
    data_lines: int  # every non-blank, non-comment line, well-formed or not
    entry_counts: list[int]  # every recorded count found in a comment line


_ENTRY_COUNT_RE = re.compile(r"ENTRY_COUNT[ =:]+([0-9]+)")


def parse_rows(text: str, *, source: str) -> Parsed:
    """Parse a ledger file's text into rows and problems."""
    rows: list[Row] = []
    problems: list[str] = []
    counts: list[int] = []
    data_lines = 0
    for n, raw in enumerate(text.splitlines(), start=1):
        line = raw.rstrip("\r")
        if not line.strip():
            continue
        if line.lstrip().startswith("#"):
            counts.extend(int(m) for m in _ENTRY_COUNT_RE.findall(line))
            continue
        fields = line.split("\t")
        data_lines += 1
        note = fields[6] if len(fields) == 7 else ""
        if (
            len(fields) != 7
            or fields[0] != "py"
            or not fields[4].isdigit()
            or int(fields[4]) < 1
            or not note.startswith("# ")
            or not note[2:].strip()
        ):
            problems.append(
                f"MALFORMED line {n} of {source}: need 7 TAB-separated fields "
                "layer=py, file, table, function, ordinal>=1, class, '# note' "
                f"(got {len(fields)} fields): {line[:120]!r}"
            )
            continue
        if fields[5] not in LEDGER_CLASSES:
            problems.append(
                f"UNKNOWN CLASS {fields[5]!r} at line {n} of {source}: "
                f"ledger tags are {', '.join(LEDGER_CLASSES)}"
            )
            continue
        rows.append(
            Row(source, n, fields[1], fields[2], fields[3], int(fields[4]), fields[5], note)
        )
    return Parsed(rows, problems, data_lines, counts)


# --------------------------------------------------------------------------------------
# Judge
# --------------------------------------------------------------------------------------

REMEDIES = (
    "Remedies: (1) read every row through services.db.paginated_select(builder, "
    "order_by=...); (2) bound the read: .limit(N) with a comment saying why, .range(), "
    '.single()/.maybe_single(), or select(..., count="exact", head=True) when only the '
    "count is used; (3) ONLY if the row set is bounded by construction, add a row with a "
    f"reason class to {LEDGER_FILE} (never for a growth-table read)."
)


def _where(f: Finding) -> str:
    return f"{f.file}:{f.lineno} table={f.table} function={f.function}#{f.ordinal}"


def judge(findings: list[Finding], ledger: Parsed) -> list[str]:
    """Every problem with the live tree against the ledger, the only row source."""
    problems: list[str] = [*ledger.problems]

    if not ledger.entry_counts:
        problems.append(f"ENTRY_COUNT absent: {LEDGER_FILE} must record its row count")
    elif len(set(ledger.entry_counts)) > 1:
        problems.append(f"ENTRY_COUNT recorded more than once with different values: {ledger.entry_counts}")
    elif ledger.entry_counts[0] != ledger.data_lines:
        problems.append(
            f"ENTRY_COUNT {ledger.entry_counts[0]} != {ledger.data_lines} rows in {LEDGER_FILE}"
        )

    ledger_by_key: dict[tuple[str, str, str, int], list[Row]] = {}
    for row in ledger.rows:
        if row.tag == "PS" and row.table in TIME_DRIVEN_TABLES:
            # PS claims "bounded by human usage"; a cron or sync adds rows with no human action.
            # The row accounts for nothing, so the finding it is keyed at stays UNACCOUNTED.
            problems.append(
                f"NOT LEDGERABLE {row.source}:{row.line} {row.file} table={row.table} "
                f"function={row.function}#{row.ordinal}: PS is refused for {row.table}, a table "
                "with a time-driven writer; its rows grow with time, so the read is fixed, never ledgered."
            )
            continue
        ledger_by_key.setdefault(row.key, []).append(row)
    used_ledger: Counter[tuple[str, str, str, int]] = Counter()

    for f in sorted(findings, key=lambda x: (x.file, x.lineno)):
        if f.verdict == "BOUNDED":
            continue
        key = f.key
        if f.verdict == "LIMIT_OVER_CAP":
            if ledger_by_key.get(key):
                used_ledger[key] += 1  # matches a site; the problem is the class, not staleness
                problems.append(
                    f"NOT LEDGERABLE {_where(f)}: a .limit/.range resolving to {f.rows} rows "
                    f"is truncated at {CAP} by PostgREST; a ledger row cannot excuse it. "
                    "Paginate it or lower N to the cap and detect reaching it."
                )
            problems.append(
                f"UNACCOUNTED {_where(f)} verdict=LIMIT_OVER_CAP rows={f.rows}: the read "
                f"asks for {f.rows} rows but PostgREST returns at most {CAP}, so the code "
                "believes it got more than it did. Paginate it (services.db.paginated_select "
                "with a hard_cap_pages matching the old ceiling) or lower N to the cap and "
                "detect reaching it."
            )
            continue
        # UNBOUNDED
        if used_ledger[key] < len(ledger_by_key.get(key, [])):
            used_ledger[key] += 1
            continue
        problems.append(f"UNACCOUNTED {_where(f)} verdict=UNBOUNDED. {REMEDIES}")

    for key, rows in sorted(ledger_by_key.items()):
        for row in rows[used_ledger[key] :]:
            problems.append(
                f"STALE ledger row {row.source}:{row.line} {row.file} table={row.table} "
                f"function={row.function}#{row.ordinal} class={row.tag}: no unbounded chain "
                "has this key any more. Delete the row."
            )
    return problems


class Floors(NamedTuple):
    files: int
    candidates: int


#: Vacuity floors: 90% of the values measured on 2026-12-07 (rounded down), so a walk or a
#: predicate that quietly stops seeing the tree fails instead of agreeing with an empty ledger.
#: Measured 2026-12-07: 151 files scanned, 177 select candidates.
FLOORS = Floors(files=135, candidates=159)


def check_vacuity(files: int, candidates: int, floors: Floors) -> list[str]:
    out: list[str] = []
    if files < floors.files:
        out.append(f"VACUOUS scanned {files} files, floor {floors.files}")
    if candidates < floors.candidates:
        out.append(f"VACUOUS found {candidates} select candidates, floor {floors.candidates}")
    return out


# --------------------------------------------------------------------------------------
# Live tree
# --------------------------------------------------------------------------------------


class Census(NamedTuple):
    files: list[str]
    findings: list[Finding]
    ledger: Parsed
    unparseable: list[str]

    def summary(self) -> str:
        by_verdict = Counter(f.verdict for f in self.findings)
        residuals = Counter(r for f in self.findings for r in f.residuals)
        defects = by_verdict["UNBOUNDED"] + by_verdict["LIMIT_OVER_CAP"]
        return (
            f"unbounded-select census (py): files scanned={len(self.files)} "
            f"candidates={len(self.findings)} "
            f"findings={defects} (UNBOUNDED {by_verdict['UNBOUNDED']}, "
            f"LIMIT_OVER_CAP {by_verdict['LIMIT_OVER_CAP']}) "
            f"accepted={by_verdict['BOUNDED']} "
            f"ledger rows={len(self.ledger.rows)} "
            f"residuals={dict(sorted(residuals.items()))} "
            f"var-followed={sum(1 for f in self.findings if f.var)}"
        )


def live_census(root: Path | None = None) -> Census:
    root = root or ANALYTICS_ROOT
    repo = _repo_root()
    files = scanned_files(root)
    findings: list[Finding] = []
    unparseable: list[str] = []
    for path in files:
        rel = path.relative_to(repo).as_posix() if path.is_relative_to(repo) else path.as_posix()
        try:
            findings.extend(scan_source(rel, path.read_text(encoding="utf-8")))
        except SyntaxError as exc:
            unparseable.append(f"UNPARSEABLE {rel}: {exc}")
    ledger_path = repo / LEDGER_FILE
    ledger = parse_rows(
        ledger_path.read_text(encoding="utf-8") if ledger_path.exists() else "",
        source=LEDGER_FILE,
    )
    return Census([f.as_posix() for f in files], findings, ledger, unparseable)


def check_residuals(findings: list[Finding], pins: dict[str, int]) -> list[str]:
    """The accepted-but-unjudged limits, pinned: a NEW one (or one that went away) fails by name."""
    out: list[str] = []
    for kind, pinned in pins.items():
        hit = [f for f in findings if kind in f.residuals]
        if len(hit) == pinned:
            continue
        rows = CAP if kind == "limit-at-cap" else "?"
        where = "; ".join(f"{_where(f)} rows={rows}" for f in hit)
        out.append(
            f"RESIDUAL {kind} measured {len(hit)}, pinned {pinned}: {where}. A limit the gate accepts "
            "without judging it: read the new site and resolve it (a literal or a module constant) "
            "or, if it is sound, move RESIDUAL_PINS with the reason in the diff."
        )
    return out


def live_problems(census: Census) -> list[str]:
    return [
        *census.unparseable,
        *check_vacuity(len(census.files), len(census.findings), FLOORS),
        *judge(census.findings, census.ledger),
        *check_residuals(census.findings, RESIDUAL_PINS),
    ]


# --------------------------------------------------------------------------------------
# The gate
# --------------------------------------------------------------------------------------


def test_the_live_tree_is_fully_accounted() -> None:
    """Every unbounded ``.table(...)...select(...)`` chain is a ledger row; nothing else excuses one."""
    census = live_census()
    print(census.summary())
    problems = live_problems(census)
    assert not problems, (
        census.summary()
        + f"\n{len(problems)} problem(s):\n  - "
        + "\n  - ".join(problems)
    )


# --------------------------------------------------------------------------------------
# Needles: every arm proven able to fail (red fixture) and to stay quiet (green fixture).
# They drive ``scan_source``, ``parse_rows`` and ``judge`` - the one implementation the
# disk walk above uses - never a second copy of the logic.
# --------------------------------------------------------------------------------------

_F = "analytics-service/x.py"


def _findings(src: str, consts: dict[str, int] | None = None) -> list[Finding]:
    return scan_source(_F, src, consts)


def _verdicts(src: str) -> list[str]:
    return [f.verdict for f in _findings(src)]


def _row(table: str, fn: str, ordinal: int, tag: str, *, file: str = _F, note: str = "# why") -> str:
    return "\t".join(["py", file, table, fn, str(ordinal), tag, note])


def _ledger(*rows: str, count: int | None = None) -> Parsed:
    n = len(rows) if count is None else count
    text = f"# ENTRY_COUNT: {n}\n" + "\n".join(rows) + "\n"
    return parse_rows(text, source="ledger-py.txt")


_UNBOUNDED_SRC = "def f():\n    supabase.table('t').select('*').eq('a', 1).execute()\n"


def _starts(problems: list[str], prefix: str) -> list[str]:
    return [p for p in problems if p.startswith(prefix)]


class TestA1UnaccountedChain:
    def test_A1_unbounded_chain_red(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        assert [f.verdict for f in found] == ["UNBOUNDED"]
        problems = judge(found, _ledger())
        un = _starts(problems, "UNACCOUNTED")
        assert len(un) == 1
        # file, line, table, function#ordinal and the three remedies are all named.
        for needle in ("analytics-service/x.py:2", "table=t", "function=f#1", "paginated_select", ".limit(N)", LEDGER_FILE):
            assert needle in un[0], needle

    def test_A1_limit_twin_green(self) -> None:
        src = "def f():\n    supabase.table('t').select('*').eq('a', 1).limit(10).execute()\n"
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"]
        assert judge(found, _ledger()) == []

    def test_A1_a_ledger_row_accounts_for_the_chain(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        assert judge(found, _ledger(_row("t", "f", 1, "PS"))) == []



class TestA4SyntaxBounds:
    @pytest.mark.parametrize(
        "chain",
        [
            ".limit(10)",
            ".range(0, 9)",
            ".single()",
            ".maybe_single()",
            ".eq('id', x)",
        ],
    )
    def test_A4_each_syntax_bound_is_accepted(self, chain: str) -> None:
        src = f"def f(x):\n    supabase.table('t').select('*'){chain}.execute()\n"
        assert _verdicts(src) == ["BOUNDED"]

    def test_A4_head_true_is_accepted_and_head_false_is_flagged(self) -> None:
        ok = "def f():\n    supabase.table('t').select('*', count='exact', head=True).execute()\n"
        bad = "def f():\n    supabase.table('t').select('*', count='exact', head=False).execute()\n"
        assert _verdicts(ok) == ["BOUNDED"]
        assert _verdicts(bad) == ["UNBOUNDED"]

    def test_A4_a_non_id_equality_is_not_a_primary_key_bound(self) -> None:
        assert _verdicts("def f(x):\n    supabase.table('t').select('*').eq('user_id', x).execute()\n") == ["UNBOUNDED"]

    def test_A4_a_builder_variable_followed_to_its_limit_is_accepted(self) -> None:
        src = (
            "def f(x):\n"
            "    q = supabase.table('t').select('*')\n"
            "    q = q.eq('a', x)\n"
            "    q = q.limit(5)\n"
            "    return q.execute()\n"
        )
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"] and found[0].var

    def test_A4_a_builder_variable_never_bounded_is_flagged(self) -> None:
        src = "def f(x):\n    q = supabase.table('t').select('*')\n    q = q.eq('a', x)\n    return q.execute()\n"
        assert _verdicts(src) == ["UNBOUNDED"]

    def test_A4_an_insert_without_select_is_not_a_candidate(self) -> None:
        assert _findings("def f():\n    supabase.table('t').insert({'a': 1}).execute()\n") == []

    def test_table_naming_covers_literal_constant_and_dynamic(self) -> None:
        src = (
            "def f(spec):\n"
            "    supabase.from_('lit').select('*').execute()\n"
            "    supabase.table(SOME_TABLE).select('*').execute()\n"
            "    supabase.table(spec.name + 'x').select('*').execute()\n"
        )
        assert [f.table for f in _findings(src)] == ["lit", "<SOME_TABLE>", "<dynamic:spec.name+'x'>"]


class TestPaginatorAndNot:
    _BASE = "supabase.table('t').select('*').eq('a', 1)"

    def test_P1_paginated_select_arg0_accepted(self) -> None:
        src = f"def f():\n    return paginated_select({self._BASE}, order_by=(('id', False),))\n"
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"] and found[0].via == "paginated_select"

    def test_P1_attribute_paginator_is_seen(self) -> None:
        src = f"def f():\n    return db.paginated_select({self._BASE}, order_by=(('id', False),))\n"
        assert _verdicts(src) == ["BOUNDED"]

    def test_P1_builder_variable_passed_to_the_paginator_is_accepted(self) -> None:
        src = (
            "def f():\n"
            f"    builder = {self._BASE}\n"
            "    return paginated_select(builder, order_by=(('id', False),))\n"
        )
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"] and found[0].var

    def test_P1_the_same_chain_passed_to_an_unrelated_function_is_flagged(self) -> None:
        src = f"def f():\n    return something_else({self._BASE}, order_by=(('id', False),))\n"
        assert _verdicts(src) == ["UNBOUNDED"]
        src_var = f"def f():\n    builder = {self._BASE}\n    return something_else(builder)\n"
        assert _verdicts(src_var) == ["UNBOUNDED"]

    def test_P2_not_step_over_accepted(self) -> None:
        src = "def f(ids):\n    supabase.table('t').select('*').not_.in_('id', ids).limit(5).execute()\n"
        assert _verdicts(src) == ["BOUNDED"]

    def test_P2_not_chain_without_limit_flagged(self) -> None:
        src = "def f(ids):\n    supabase.table('t').select('*').not_.in_('a', ids).execute()\n"
        assert _verdicts(src) == ["UNBOUNDED"]

    def test_P2_not_step_over_does_not_hide_a_trailing_bound(self) -> None:
        # The bound sits AFTER the property step; a walk that stopped at `.not_` would miss it
        # and flag this chain, and a walk that never stopped would accept the unbounded twin.
        src = (
            "def f(ids):\n"
            "    supabase.table('t').select('*').not_.in_('a', ids).limit(3).execute()\n"
            "    supabase.table('t').select('*').not_.in_('a', ids).execute()\n"
        )
        assert _verdicts(src) == ["BOUNDED", "UNBOUNDED"]


class TestA6LimitArm:
    def test_A6_limit_over_cap_red(self) -> None:
        src = "def f():\n    supabase.table('t').select('*').limit(50_000).execute()\n"
        found = _findings(src)
        assert [f.verdict for f in found] == ["LIMIT_OVER_CAP"] and found[0].rows == 50000
        problems = judge(found, _ledger())
        un = _starts(problems, "UNACCOUNTED")
        assert len(un) == 1 and "LIMIT_OVER_CAP" in un[0] and "rows=50000" in un[0]

    def test_A6_a_module_constant_plus_one_resolves(self) -> None:
        src = "CAP = 1000\n\ndef f():\n    supabase.table('t').select('*').limit(CAP + 1).execute()\n"
        assert _verdicts(src) == ["LIMIT_OVER_CAP"]

    def test_A6_range_resolves_to_its_width(self) -> None:
        wide = "def f():\n    supabase.table('t').select('*').range(0, 4999).execute()\n"
        narrow = "def f():\n    supabase.table('t').select('*').range(0, 99).execute()\n"
        assert _verdicts(wide) == ["LIMIT_OVER_CAP"]
        assert _verdicts(narrow) == ["BOUNDED"]

    def test_A6_limit_at_cap_is_a_residual_not_a_finding(self) -> None:
        src = (
            "from typing import Final\n"
            "_PAGE: Final[int] = 1000\n\n"
            "def f():\n    supabase.table('t').select('*').limit(_PAGE).execute()\n"
        )
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"]
        assert found[0].residuals == ("limit-at-cap",)

    def test_A6_unresolved_limit_is_a_residual_not_a_finding(self) -> None:
        src = "def f(n):\n    supabase.table('t').select('*').limit(n + 1).execute()\n"
        found = _findings(src)
        assert [f.verdict for f in found] == ["BOUNDED"]
        assert found[0].residuals == ("limit-unresolved",)

    def test_A6_below_cap_has_no_residual(self) -> None:
        found = _findings("def f():\n    supabase.table('t').select('*').limit(999).execute()\n")
        assert found[0].residuals == () and found[0].verdict == "BOUNDED"


class TestLedgerArms:
    def test_A2_stale_ledger_row_red(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        ledger = _ledger(_row("t", "f", 1, "PS"), _row("t", "gone", 1, "PS"))
        problems = judge(found, ledger)
        assert len(_starts(problems, "STALE ledger row")) == 1
        assert "function=gone#1" in _starts(problems, "STALE ledger row")[0]

    def test_A2_a_row_whose_chain_became_bounded_is_stale(self) -> None:
        bounded = _findings("def f():\n    supabase.table('t').select('*').limit(5).execute()\n")
        assert _starts(judge(bounded, _ledger(_row("t", "f", 1, "PS"))), "STALE ledger row")

    def test_A2_a_duplicated_row_leaves_the_second_stale(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        problems = judge(found, _ledger(_row("t", "f", 1, "PS"), _row("t", "f", 1, "PS")))
        assert len(_starts(problems, "STALE ledger row")) == 1

    def test_A3_unknown_class_red(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        problems = judge(found, _ledger(_row("t", "f", 1, "ZZ")))
        assert _starts(problems, "UNKNOWN CLASS")
        assert "'ZZ'" in _starts(problems, "UNKNOWN CLASS")[0]
        # the site stays unaccounted: an unknown class excuses nothing.
        assert _starts(problems, "UNACCOUNTED")

    def test_A3_every_class_of_the_closed_set_is_known(self) -> None:
        for cls in LEDGER_CLASSES:
            assert _ledger(_row("t", "f", 1, cls)).problems == [], cls
        assert LEDGER_CLASSES == ("UK", "IN", "REF", "MUT", "PS", "UIS", "WC", "RET", "OP")

    @pytest.mark.parametrize("verdict", ["UNBOUNDED", "LIMIT_OVER_CAP"])
    def test_A3b_a_finding_verdict_in_the_class_column_is_refused(self, verdict: str) -> None:
        # A verdict is what the scanner says about a site, not a reason the site is safe.
        found = _findings(_UNBOUNDED_SRC)
        problems = judge(found, _ledger(_row("t", "f", 1, verdict)))
        refused = _starts(problems, "UNKNOWN CLASS")
        assert len(refused) == 1 and f"'{verdict}'" in refused[0]
        # the site stays unaccounted: a refused row excuses nothing.
        assert _starts(problems, "UNACCOUNTED")

    def test_A3b_the_look_alike_with_a_real_class_is_accepted(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        assert judge(found, _ledger(_row("t", "f", 1, "IN"))) == []

    def test_A8_malformed_row_names_its_line_number(self) -> None:
        good = _row("t", "f", 1, "PS")
        bad = good.replace("\t", "", 1)  # one TAB removed: 6 fields
        text = f"# ENTRY_COUNT: 2\n{good}\n{bad}\n"
        parsed = parse_rows(text, source="ledger-py.txt")
        assert _starts(parsed.problems, "MALFORMED line 3")
        # the malformed row is still a row: the count agrees and only MALFORMED is reported.
        assert judge(_findings(_UNBOUNDED_SRC), parsed) != []
        assert not _starts(judge(_findings(_UNBOUNDED_SRC), parsed), "ENTRY_COUNT")

    @pytest.mark.parametrize(
        "row",
        [
            "py\tf.py\tt\tf\tx\tPS\t# why",  # non-integer ordinal
            "py\tf.py\tt\tf\t0\tPS\t# why",  # ordinal below 1
            "py\tf.py\tt\tf\t1\tPS\twhy",  # note not starting '# '
            "py\tf.py\tt\tf\t1\tPS\t# ",  # empty note
            "ts\tf.ts\tt\tf\t1\tPS\t# why",  # wrong layer in a py ledger
        ],
    )
    def test_A8_each_malformed_shape_is_refused(self, row: str) -> None:
        parsed = parse_rows(row + "\n", source="ledger-py.txt")
        assert _starts(parsed.problems, "MALFORMED line 1") and parsed.rows == []

    def test_A8_entry_count_absent_or_wrong_is_red(self) -> None:
        found = _findings(_UNBOUNDED_SRC)
        row = _row("t", "f", 1, "PS")
        absent = parse_rows(row + "\n", source="ledger-py.txt")
        assert _starts(judge(found, absent), "ENTRY_COUNT absent")
        wrong = _ledger(row, count=3)
        assert _starts(judge(found, wrong), "ENTRY_COUNT 3 != 1 rows")
        assert not _starts(judge(found, _ledger(row)), "ENTRY_COUNT")

    def test_A11_a_ledger_row_at_a_limit_over_cap_site_is_not_ledgerable(self) -> None:
        found = _findings("def f():\n    supabase.table('t').select('*').limit(50_000).execute()\n")
        problems = judge(found, _ledger(_row("t", "f", 1, "PS")))
        assert _starts(problems, "NOT LEDGERABLE")
        # and the finding stays unaccounted: the ledger did not excuse it.
        assert _starts(problems, "UNACCOUNTED")


class TestScannerHygiene:
    def test_comments_and_strings_produce_no_finding(self) -> None:
        src = (
            "# supabase.table('x').select('*').execute()\n"
            "DOC = \"supabase.table('x').select('*').execute()\"\n"
            "def f():\n"
            '    """supabase.table(\'x\').select(\'*\').execute()"""\n'
            "    return 1\n"
        )
        assert _findings(src) == []

    def test_ordinals_follow_source_order_not_ast_walk_order(self) -> None:
        # ``ast.walk`` is breadth-first, so the shallower chain on line 4 is visited BEFORE
        # the nested one on line 3. The ordinal must still follow the source.
        src = (
            "def f(c):\n"
            "    if c:\n"
            "        a = supabase.table('t').select('*').execute()\n"
            "    b = supabase.table('t').select('*').execute()\n"
        )
        assert {f.lineno: f.ordinal for f in _findings(src)} == {3: 1, 4: 2}

    def test_ordinal_counts_bounded_candidates_too(self) -> None:
        src = (
            "def f():\n"
            "    supabase.table('t').select('*').limit(1).execute()\n"
            "    supabase.table('t').select('*').execute()\n"
        )
        found = _findings(src)
        assert [(f.ordinal, f.verdict) for f in found] == [(1, "BOUNDED"), (2, "UNBOUNDED")]

    def test_module_level_and_nested_def_functions_are_named(self) -> None:
        src = (
            "supabase.table('m').select('*').execute()\n"
            "def outer():\n"
            "    def _inner():\n"
            "        return supabase.table('n').select('*').execute()\n"
            "    return _inner\n"
        )
        assert [(f.table, f.function) for f in _findings(src)] == [("m", "<module>"), ("n", "_inner")]


class TestA7Vacuity:
    def test_A7_the_scan_saw_the_tree(self) -> None:
        census = live_census()
        assert FLOORS.files > 0 and FLOORS.candidates > 0, "a zero floor is no floor"
        assert len(census.files) >= FLOORS.files, f"scanned only {len(census.files)} files"
        assert len(census.findings) >= FLOORS.candidates
        walked = {Path(f).relative_to(ANALYTICS_ROOT).as_posix() for f in census.files}
        for anchor in ("routers/cron.py", "routers/match.py", "services/job_worker.py", "services/db.py"):
            assert anchor in walked, f"{anchor} is not in the walked set"
        assert not any(w.startswith(("tests/", "scripts/")) for w in walked), "an omitted dir was walked"

    def test_A7_vacuity_fires_on_an_empty_root(self, tmp_path: Path) -> None:
        census = live_census(tmp_path)
        problems = live_problems(census)
        assert _starts(problems, f"VACUOUS scanned 0 files, floor {FLOORS.files}")
        assert _starts(problems, f"VACUOUS found 0 select candidates, floor {FLOORS.candidates}")

    def test_A7_vacuity_is_quiet_at_the_floor(self) -> None:
        assert check_vacuity(FLOORS.files, FLOORS.candidates, FLOORS) == []

    def test_A7_an_unparseable_file_is_a_named_problem_not_a_skip(self, tmp_path: Path) -> None:
        (tmp_path / "bad.py").write_text("def f(:\n", encoding="utf-8")
        census = live_census(tmp_path)
        assert _starts(census.unparseable, "UNPARSEABLE")
        assert _starts(live_problems(census), "UNPARSEABLE")

    def test_A7_excluded_dirs_are_pruned(self, tmp_path: Path) -> None:
        for d in ("tests", "scripts", ".venv", "venv", "__pycache__", "node_modules", "services"):
            (tmp_path / d).mkdir()
            (tmp_path / d / "m.py").write_text("x = 1\n", encoding="utf-8")
        assert [p.relative_to(tmp_path).as_posix() for p in scanned_files(tmp_path)] == ["services/m.py"]


class TestWr03EmbeddedLimit:
    """A limit aimed at an embedded resource is not a bound on the root rows (WR-03)."""

    @staticmethod
    def _src(tail: str) -> str:
        return f"def f():\n    supabase.table('t').select('*, x(*)'){tail}.execute()\n"

    @pytest.mark.parametrize(
        "tail",
        [
            ".limit(1, foreign_table='x')",
            ".limit(1, referenced_table='x')",
            ".range(0, 9, foreign_table='x')",
            ".range(0, 9, 'x')",
            ".limit(1, **opts)",
        ],
    )
    def test_embedded_limit_leaves_the_root_read_unbounded_red(self, tail: str) -> None:
        assert _verdicts(self._src(tail)) == ["UNBOUNDED"]

    def test_an_embedded_limit_above_the_cap_says_nothing_about_the_root(self) -> None:
        found = _findings(self._src(".limit(5000, foreign_table='x')"))
        assert [(f.verdict, f.rows, f.residuals) for f in found] == [("UNBOUNDED", None, ())]

    def test_a_root_limit_beside_the_embedded_one_bounds_the_chain_green(self) -> None:
        found = _findings(self._src(".limit(1, foreign_table='x').limit(10)"))
        assert [(f.verdict, f.via) for f in found] == [("BOUNDED", "syntax")]

    def test_a_plain_limit_and_a_non_embedding_keyword_are_root_limits_green(self) -> None:
        assert _verdicts(self._src(".limit(10)")) == ["BOUNDED"]
        assert _verdicts(self._src(".limit(10, other=1)")) == ["BOUNDED"]


class TestSfhM4aEvaluator:
    def test_a_product_resolves_red(self) -> None:
        found = _findings("def f():\n    supabase.table('t').select('*').limit(5 * 1000).execute()\n")
        assert [(f.verdict, f.rows) for f in found] == [("LIMIT_OVER_CAP", 5000)]

    def test_a_constant_times_a_literal_and_a_product_inside_a_sum_resolve_red(self) -> None:
        src = "PAGE = 1000\n\ndef f():\n    supabase.table('t').select('*').limit(PAGE * 5).execute()\n"
        assert _verdicts(src) == ["LIMIT_OVER_CAP"]
        assert _verdicts("def f():\n    supabase.table('t').select('*').limit(2 * 500 + 1).execute()\n") == ["LIMIT_OVER_CAP"]

    def test_a_product_below_and_at_the_cap_green(self) -> None:
        below = _findings("def f():\n    supabase.table('t').select('*').limit(5 * 100).execute()\n")
        assert [(f.verdict, f.residuals) for f in below] == [("BOUNDED", ())]
        at = _findings("def f():\n    supabase.table('t').select('*').limit(5 * 200).execute()\n")
        assert [(f.verdict, f.residuals) for f in at] == [("BOUNDED", ("limit-at-cap",))]

    def test_a_product_with_an_unseen_operand_stays_unresolved(self) -> None:
        found = _findings("def f(n):\n    supabase.table('t').select('*').limit(n * 1000).execute()\n")
        assert found[0].residuals == ("limit-unresolved",)


class TestSfhM4aResidualPins:
    _AT_CAP = "def f():\n    supabase.table('t').select('*').limit(1000).execute()\n"
    _UNRESOLVED = "def f(n):\n    supabase.table('t').select('*').limit(n).execute()\n"

    def test_counts_equal_to_the_pins_pass_green(self) -> None:
        found = _findings(self._AT_CAP) + _findings(self._UNRESOLVED)
        assert check_residuals(found, {"limit-at-cap": 1, "limit-unresolved": 1}) == []

    def test_a_new_unresolved_limit_fails_naming_the_kind_both_counts_and_the_site_red(self) -> None:
        found = _findings(self._UNRESOLVED) + _findings(self._UNRESOLVED.replace("def f(", "def g("))
        problems = check_residuals(found, {"limit-at-cap": 0, "limit-unresolved": 1})
        assert len(problems) == 1
        assert problems[0].startswith("RESIDUAL limit-unresolved measured 2, pinned 1: ")
        assert "analytics-service/x.py:2 table=t function=f#1 rows=?" in problems[0]

    def test_a_residual_that_goes_away_fails_too_so_a_stale_pin_moves_down_on_purpose_red(self) -> None:
        found = _findings("def f():\n    supabase.table('t').select('*').limit(10).execute()\n")
        assert check_residuals(found, {"limit-at-cap": 1})[0].startswith("RESIDUAL limit-at-cap measured 0, pinned 1")

    def test_the_live_tree_sits_at_its_pins(self) -> None:
        census = live_census()
        assert check_residuals(census.findings, RESIDUAL_PINS) == []
        assert set(RESIDUAL_PINS) == {"limit-at-cap", "limit-unresolved"}


class TestSfhM4bVariableScope:
    def test_a_nested_function_that_rebinds_the_name_lends_nothing_red(self) -> None:
        src = (
            "def a(s, other):\n"
            "    q = s.table('trades').select('*')\n"
            "    q.execute()\n"
            "    def inner():\n"
            "        q = other.table('x').select('*')\n"
            "        return q.limit(1)\n"
            "    return inner\n"
        )
        assert [(f.table, f.verdict) for f in _findings(src)] == [("trades", "UNBOUNDED"), ("x", "BOUNDED")]

    def test_the_other_branch_of_an_if_lends_nothing_red(self) -> None:
        src = (
            "def f(s, c):\n"
            "    if c:\n"
            "        q = s.table('a').select('*')\n"
            "        q.execute()\n"
            "    else:\n"
            "        q = s.table('b').select('*')\n"
            "        q.limit(5).execute()\n"
        )
        assert [(f.table, f.verdict) for f in _findings(src)] == [("a", "UNBOUNDED"), ("b", "BOUNDED")]

    def test_a_bound_after_the_if_reaches_both_branches_green(self) -> None:
        src = (
            "def f(s, c):\n"
            "    if c:\n"
            "        q = s.table('a').select('*')\n"
            "    else:\n"
            "        q = s.table('b').select('*')\n"
            "    q.limit(5).execute()\n"
        )
        assert [f.verdict for f in _findings(src)] == ["BOUNDED", "BOUNDED"]

    def test_a_closure_that_uses_the_same_variable_is_still_merged_green(self) -> None:
        src = "def f(s):\n    q = s.table('t').select('*')\n    g = lambda: q.limit(5).execute()\n"
        assert _verdicts(src) == ["BOUNDED"]

    def test_a_comprehension_that_rebinds_the_name_lends_nothing_red(self) -> None:
        src = (
            "def f(s, qs):\n"
            "    q = s.table('t').select('*')\n"
            "    q.execute()\n"
            "    return [q.limit(1) for q in qs]\n"
        )
        assert _verdicts(src) == ["UNBOUNDED"]

    def test_a_table_handle_reused_for_two_selects_red(self) -> None:
        src = (
            "def f(s):\n"
            "    t = s.table('t')\n"
            "    t.select('*').execute()\n"
            "    t.select('*').limit(3).execute()\n"
        )
        assert [(f.ordinal, f.verdict) for f in _findings(src)] == [(1, "UNBOUNDED"), (2, "BOUNDED")]

    def test_the_order_does_not_matter_the_unbounded_select_can_come_second_red(self) -> None:
        src = (
            "def f(s):\n"
            "    t = s.table('t')\n"
            "    t.select('*').limit(3).execute()\n"
            "    t.select('*').execute()\n"
        )
        assert [f.verdict for f in _findings(src)] == ["BOUNDED", "UNBOUNDED"]

    def test_a_handle_used_once_or_with_a_mutation_beside_it_is_one_candidate_green(self) -> None:
        assert _verdicts("def f(s):\n    t = s.table('t')\n    t.select('*').limit(3).execute()\n") == ["BOUNDED"]
        src = "def f(s):\n    t = s.table('t')\n    t.insert({'a': 1}).execute()\n    t.select('*').limit(3).execute()\n"
        assert _verdicts(src) == ["BOUNDED"]

    def test_a_select_taken_through_a_second_variable_keeps_its_own_methods(self) -> None:
        src = (
            "def f(s):\n"
            "    t = s.table('t')\n"
            "    q = t.select('*')\n"
            "    q.limit(3).execute()\n"
            "    r = t.select('*')\n"
            "    r.execute()\n"
        )
        assert [f.verdict for f in _findings(src)] == ["BOUNDED", "UNBOUNDED"]


class TestSfhM4cTimeDrivenTables:
    @staticmethod
    def _read(table: str) -> list[Finding]:
        return _findings(f"def f():\n    supabase.table('{table}').select('*').eq('a', 1).execute()\n")

    def test_the_declared_list_names_the_tables_the_ledger_notes_call_time_driven(self) -> None:
        for table in ("portfolio_alerts", "compute_jobs", "cron_runs", "trades", "positions", "funding_fees", "audit_log"):
            assert table in TIME_DRIVEN_TABLES, table

    def test_a_ps_row_on_a_time_driven_table_is_not_ledgerable_and_the_finding_stays_unaccounted_red(self) -> None:
        problems = judge(self._read("trades"), _ledger(_row("trades", "f", 1, "PS")))
        refused = _starts(problems, "NOT LEDGERABLE")
        assert len(refused) == 1 and "time-driven writer" in refused[0] and "table=trades" in refused[0]
        assert _starts(problems, "UNACCOUNTED")
        assert not _starts(problems, "STALE")

    def test_the_same_ps_row_on_a_parent_scoped_table_accounts_for_the_finding_green(self) -> None:
        assert judge(self._read("portfolios"), _ledger(_row("portfolios", "f", 1, "PS"))) == []

    def test_the_refusal_is_ps_only_a_uis_row_on_a_time_driven_table_is_judged_as_before_green(self) -> None:
        assert judge(self._read("compute_jobs"), _ledger(_row("compute_jobs", "f", 1, "UIS"))) == []
