"""The ONE shared pytest fake of the PostgREST query builder.

New matcher tests build a ``FakeDb`` from a ``{table: [row, ...]}`` dict and monkeypatch
``get_supabase`` to return it. The fake mirrors the parts of PostgREST the service reads
through:

* ``select`` / ``eq`` / ``in_`` / ``gte`` row filters;
* ``neq`` / ``gt`` / ``lt`` / ``lte`` / ``is_`` / ``like`` and the negations ``not_.in_`` /
  ``not_.is_`` / ``not_.eq``: a NULL never passes ``neq`` / ``gt`` / ``lt`` / ``lte`` /
  ``like``, and a negated ``eq`` / ``in_`` drops NULL rows too, as SQL does;
* ``select(..., count="exact", head=True)``: ``.count`` is the filtered row count, taken
  BEFORE range, limit and ``max_rows`` (PostgREST's ``Content-Range`` total), and ``head``
  returns no rows. Only ``exact`` is modelled; ``planned`` / ``estimated`` raise so a test
  never reads an estimate as a count;
* ``order(col, desc=...)`` called several times: keys apply in call order, the FIRST key
  is the most significant (what ``services.db.paginated_select`` relies on);
* ``limit`` and ``range(start, end)`` (inclusive end), and ``range`` may be called again on
  the same builder, which is how ``paginated_select`` drives its pages;
* a server-side ``max_rows`` cap that truncates any response without an error, exactly as
  PostgREST does (1000 on this project);
* ``select("alias:column->>key")``: the key of a JSON column, when the row has that column;
* ``maybe_single`` (``.data`` is one dict or ``None``);
* per-table injected errors via ``errors[table] = exc``.

Two records of every read are kept:

* ``read_log`` -- a ``FakeRead`` per execute (table, eq filters, gte filters, range, the
  other filters, count method, head flag). New tests read THIS, e.g. to prove every page of
  a service-role read carries the tenant filter.
* ``reads`` -- a 2-field ``(table, eq-list)`` compatibility view, in the exact shape the
  per-file ``_Db.reads`` had, so migrated assertions that unpack ``for name, eqs in db.reads``
  stay byte-identical.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class FakeRead:
    """One executed read: the table, its eq and gte filters, and the range it asked for.

    ``filters`` (every other filter, as ``(op, column, value)``; a negation is ``not.<op>``),
    ``count`` and ``head`` are defaulted and come last, so positional constructions and
    equality in existing tests keep working.
    """

    table: str
    eq: tuple[tuple[str, Any], ...]
    gte: tuple[tuple[str, Any], ...]
    range: tuple[int, int] | None
    filters: tuple[tuple[str, str, Any], ...] = ()
    count: str | None = None
    head: bool = False


class _Response:
    def __init__(self, data: Any, count: int | None = None) -> None:
        self.data = data
        self.count = count


def _truth(row: dict[str, Any], op: str, col: str, arg: Any) -> bool | None:
    """SQL three-valued truth of ``col <op> arg``: ``None`` is NULL (unknown).

    ``is`` is two-valued, as in SQL; every comparison against a NULL column is NULL.
    """
    value = row.get(col)
    if op == "is":
        if arg in ("null", None):
            return value is None
        if arg in (True, "true"):
            return value is True
        if arg in (False, "false"):
            return value is False
        raise ValueError(f"FakeDb: unsupported is_ operand {arg!r}")
    if value is None:
        return None
    if op == "eq":
        return bool(value == arg)
    if op == "neq":
        return bool(value != arg)
    if op == "in":
        return value in arg
    if op == "gt":
        return bool(value > arg)
    if op == "lt":
        return bool(value < arg)
    if op == "lte":
        return bool(value <= arg)
    if op == "like":
        regex = "".join(".*" if ch == "%" else "." if ch == "_" else re.escape(ch) for ch in arg)
        return re.fullmatch(regex, str(value), re.DOTALL) is not None
    raise ValueError(f"FakeDb: unsupported filter {op!r}")


class _Not:
    """What ``query.not_`` returns: each method records a NEGATED filter and returns the query."""

    def __init__(self, query: "FakeQuery") -> None:
        self._q = query

    def in_(self, col: str, vals: Any) -> "FakeQuery":
        return self._q._add_filter("not.in", col, tuple(vals))

    def is_(self, col: str, val: Any) -> "FakeQuery":
        return self._q._add_filter("not.is", col, val)

    def eq(self, col: str, val: Any) -> "FakeQuery":
        return self._q._add_filter("not.eq", col, val)


def _order_key(row: dict[str, Any], col: str) -> tuple[bool, Any]:
    """None (or a missing key) sorts before any value; test rows may omit ``id``."""
    value = row.get(col)
    return (value is not None, value)


class FakeQuery:
    def __init__(self, db: "FakeDb", name: str) -> None:
        self._db = db
        self._name = name
        self._eq: list[tuple[str, Any]] = []
        self._in: list[tuple[str, list[Any]]] = []
        self._gte: list[tuple[str, Any]] = []
        # Every other filter as (op, column, value); ``not.<op>`` is a negation.
        self._filters: list[tuple[str, str, Any]] = []
        self._count: str | None = None
        self._head = False
        self._order: list[tuple[str, bool]] = []
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None
        self._single = False
        self._json: list[tuple[str, str, str]] = []

    def select(self, *_a: Any, count: Any = None, head: bool | None = None, **_k: Any) -> "FakeQuery":
        if count is not None:
            # CountMethod is a StrEnum, so a member and its string compare equal.
            if count != "exact":
                raise ValueError(f"FakeDb models only count='exact', got {count!r}")
            self._count = "exact"
        self._head = bool(head)
        self._json = re.findall(r"(\w+):(\w+)->>(\w+)", ",".join(map(str, _a)))
        return self

    def _add_filter(self, op: str, col: str, val: Any) -> "FakeQuery":
        self._filters.append((op, col, val))
        return self

    @property
    def not_(self) -> _Not:
        return _Not(self)

    def neq(self, col: str, val: Any) -> "FakeQuery":
        return self._add_filter("neq", col, val)

    def gt(self, col: str, val: Any) -> "FakeQuery":
        return self._add_filter("gt", col, val)

    def lt(self, col: str, val: Any) -> "FakeQuery":
        return self._add_filter("lt", col, val)

    def lte(self, col: str, val: Any) -> "FakeQuery":
        return self._add_filter("lte", col, val)

    def is_(self, col: str, val: Any) -> "FakeQuery":
        return self._add_filter("is", col, val)

    def like(self, col: str, pattern: str) -> "FakeQuery":
        return self._add_filter("like", col, pattern)

    def _passes(self, row: dict[str, Any]) -> bool:
        for op, col, arg in self._filters:
            if op.startswith("not."):
                # NOT (NULL) is NULL: only a definite False passes a negation.
                if _truth(row, op[4:], col, arg) is not False:
                    return False
            elif _truth(row, op, col, arg) is not True:
                return False
        return True

    def eq(self, col: str, val: Any) -> "FakeQuery":
        self._eq.append((col, val))
        return self

    def in_(self, col: str, vals: Any) -> "FakeQuery":
        self._in.append((col, list(vals)))
        return self

    def gte(self, col: str, val: Any) -> "FakeQuery":
        self._gte.append((col, val))
        return self

    def order(self, col: str, desc: bool = False) -> "FakeQuery":
        self._order.append((col, desc))
        return self

    def limit(self, count: int) -> "FakeQuery":
        self._limit = count
        return self

    def range(self, start: int, end: int) -> "FakeQuery":
        self._range = (start, end)
        return self

    def maybe_single(self) -> "FakeQuery":
        self._single = True
        return self

    def execute(self) -> Any:
        self._db.read_log.append(
            FakeRead(
                self._name,
                tuple(self._eq),
                tuple(self._gte),
                self._range,
                tuple(self._filters),
                self._count,
                self._head,
            )
        )
        self._db.reads.append((self._name, list(self._eq)))
        error = self._db.errors.get(self._name)
        if error is not None:
            raise error
        data = [
            dict(r)
            for r in self._db.tables.get(self._name, [])
            if all(r.get(c) == v for c, v in self._eq)
            and all(r.get(c) in vs for c, vs in self._in)
            and all(r.get(c) is not None and r.get(c) >= v for c, v in self._gte)
            and self._passes(r)
        ]
        for alias, col, key in self._json:
            for row in data:
                if col in row:
                    row[alias] = (row[col] or {}).get(key)
        # PostgREST's exact count is the filtered total, before range, limit and max_rows.
        count = len(data) if self._count is not None else None
        # Stable sorts from the least to the most significant key give a multi-key ORDER BY.
        for col, desc in reversed(self._order):
            data.sort(key=lambda r, c=col: _order_key(r, c), reverse=desc)
        if self._range is not None:
            start, end = self._range
            data = data[start : end + 1]
        # PostgREST: a response never exceeds the explicit limit nor the server's
        # max_rows, and a capped read carries no error.
        ceilings = [n for n in (self._limit, self._db.max_rows) if n is not None]
        if ceilings:
            data = data[: min(ceilings)]
        if self._head:
            return _Response([], count)
        if self._single:
            return _Response(data[0] if data else None, count)
        return _Response(data, count)


class FakeDb:
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        self.tables = tables
        self.max_rows: int | None = None  # PostgREST's server-side cap
        self.errors: dict[str, Exception] = {}
        self.read_log: list[FakeRead] = []
        self.reads: list[tuple[str, list[tuple[str, Any]]]] = []

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self, name)
