"""Shared fakes for the Phase 290 FX tests (a helper module: no ``test_`` functions).

``FakeFxStore`` is an in-memory ``benchmark_prices`` behind a Supabase-client-shaped
object. It models exactly the PostgREST chains the FX code issues, over a store
keyed ``(symbol, iso date)``:

* ``select(cols, count=None)`` / ``eq`` / ``gte`` / ``lte`` / ``lt`` / ``order`` /
  ``limit`` / ``range`` / ``execute`` (what ``services.db.paginated_select`` and the
  newest-date probe need), and
* ``upsert(payload, on_conflict=..., ignore_duplicates=...)``.

A chain method this fake does not implement raises ``AttributeError``, so a new
query shape cannot silently read as a pass (the discipline stated in
``tests/test_benchmark_refresh.py``). The store is meant to ALSO hold BTC rows, so
a symbol-filter regression in the FX code is visible.

Every hook below exists because plans 290-02 and 290-04 use this fake as is and
never edit it:

* ``read_error``: every select's ``execute`` raises it.
* ``fail_select_n`` (1-based): only the nth executed select raises (a failing
  newest-date probe and a failing read-back are distinct cases).
* ``upsert_error``: every upsert's ``execute`` raises it.
* ``drop_writes``: an upsert that answers success and stores nothing.
* ``count_absent``: a counted select answers ``.count = None`` (the missing count
  header case).
* ``max_rows``: the PostgREST response ceiling (default 1000), applied AFTER the
  range/limit slice like the server.
* ``values_as_str``: ``close_price`` comes back as a string instead of a float.
* ``selects``: one entry per select that reached ``execute()``, each the ordered
  list of ``(method, column, value)`` calls it carried, so a test can assert what
  a read asked for. ``upserts`` / ``upsert_kwargs`` record every upsert.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from typing import Any

import httpx

ECB_HEADER = (
    "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE"
)
ECB_KEY = "EXR.D.USD.EUR.SP00.A"


class _Resp:
    def __init__(self, data: list[dict[str, Any]], count: int | None = None) -> None:
        self.data = data
        self.count = count


class _Query:
    def __init__(self, store: "FakeFxStore") -> None:
        self._s = store
        self._calls: list[tuple[str, Any, Any]] = []
        self._filters: list[tuple[str, str, Any]] = []
        self._orders: list[tuple[str, bool]] = []
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None
        self._count: str | None = None
        self._upsert: list[dict[str, Any]] | None = None
        self._upsert_kwargs: dict[str, Any] = {}

    def select(self, _cols: str, count: Any = None) -> "_Query":
        self._count = None if count is None else str(getattr(count, "value", count))
        return self

    def eq(self, col: str, val: Any) -> "_Query":
        self._filters.append(("eq", col, val))
        self._calls.append(("eq", col, val))
        return self

    def gte(self, col: str, val: Any) -> "_Query":
        self._filters.append(("gte", col, val))
        self._calls.append(("gte", col, val))
        return self

    def lte(self, col: str, val: Any) -> "_Query":
        self._filters.append(("lte", col, val))
        self._calls.append(("lte", col, val))
        return self

    def lt(self, col: str, val: Any) -> "_Query":
        self._filters.append(("lt", col, val))
        self._calls.append(("lt", col, val))
        return self

    def order(self, col: str, desc: bool = False) -> "_Query":
        self._orders.append((col, desc))
        self._calls.append(("order", col, desc))
        return self

    def limit(self, n: int) -> "_Query":
        self._limit = n
        self._calls.append(("limit", None, n))
        return self

    def range(self, start: int, end: int) -> "_Query":
        self._range = (start, end)
        self._calls.append(("range", start, end))
        return self

    def upsert(
        self,
        payload: list[dict[str, Any]],
        *,
        on_conflict: str = "",
        ignore_duplicates: bool = False,
    ) -> "_Query":
        self._upsert = payload
        self._upsert_kwargs = {
            "on_conflict": on_conflict,
            "ignore_duplicates": ignore_duplicates,
        }
        return self

    def _render(self, price: float) -> Any:
        return str(price) if self._s.values_as_str else price

    def execute(self) -> _Resp:
        s = self._s
        if self._upsert is not None:
            if s.upsert_error is not None:
                raise s.upsert_error
            s.upserts.append([dict(r) for r in self._upsert])
            s.upsert_kwargs.append(dict(self._upsert_kwargs))
            if s.drop_writes:
                return _Resp([dict(r) for r in self._upsert])
            inserted: list[dict[str, Any]] = []
            for r in self._upsert:
                key = (str(r["symbol"]), str(r["date"]))
                if self._upsert_kwargs["ignore_duplicates"] and key in s.store:
                    continue
                s.store[key] = float(r["close_price"])
                inserted.append(dict(r))
            return _Resp(inserted)

        s.select_calls += 1
        s.selects.append(list(self._calls))
        if s.read_error is not None:
            raise s.read_error
        if s.fail_select_n is not None and s.select_calls == s.fail_select_n:
            raise RuntimeError(
                "injected select failure https://example.invalid/rest/v1/benchmark_prices"
            )
        out = [
            {"symbol": sym, "date": d, "close_price": c}
            for (sym, d), c in s.store.items()
        ]
        for op, col, val in self._filters:
            if op == "eq":
                out = [r for r in out if r[col] == val]
            elif op == "gte":
                out = [r for r in out if r[col] >= val]
            elif op == "lte":
                out = [r for r in out if r[col] <= val]
            else:
                out = [r for r in out if r[col] < val]
        for col, desc in reversed(self._orders):
            out.sort(key=lambda r, c=col: r[c], reverse=desc)  # type: ignore[misc]
        total = len(out)
        if self._range is not None:
            start, end = self._range
            out = out[start : end + 1]
        elif self._limit is not None:
            out = out[: self._limit]
        if s.max_rows is not None:
            out = out[: s.max_rows]
        shaped = [
            {**r, "close_price": self._render(r["close_price"])} for r in out
        ]
        count: int | None = None
        if self._count is not None and not s.count_absent:
            count = total
        return _Resp(shaped, count)


class FakeFxStore:
    """An in-memory ``benchmark_prices`` (see the module docstring)."""

    def __init__(self, max_rows: int | None = 1000) -> None:
        self.store: dict[tuple[str, str], float] = {}
        self.max_rows = max_rows
        self.read_error: BaseException | None = None
        self.fail_select_n: int | None = None
        self.upsert_error: BaseException | None = None
        self.drop_writes = False
        self.count_absent = False
        self.values_as_str = False
        self.select_calls = 0
        self.selects: list[list[tuple[str, Any, Any]]] = []
        self.upserts: list[list[dict[str, Any]]] = []
        self.upsert_kwargs: list[dict[str, Any]] = []

    def seed(self, rows: Sequence[tuple[str, str, float | str]]) -> None:
        """Add ``(symbol, iso_date, value)`` triples."""
        for symbol, iso, value in rows:
            self.store[(symbol, iso)] = float(value)

    def value(self, symbol: str, iso: str) -> float | None:
        return self.store.get((symbol, iso))

    def dates(self, symbol: str) -> list[str]:
        return sorted(d for (s, d) in self.store if s == symbol)

    def snapshot(self, symbol: str) -> dict[str, float]:
        return {d: v for (s, d), v in sorted(self.store.items()) if s == symbol}

    def table(self, name: str) -> _Query:
        assert name == "benchmark_prices", name
        return _Query(self)


def ecb_csv_body(
    rows: Sequence[tuple[str, str] | tuple[str, str, str]],
    *,
    key: str = ECB_KEY,
    columns: Sequence[str] | None = None,
) -> str:
    """The measured ECB ``csvdata`` answer: the header line plus one line per row.

    ``rows`` are ``(iso_date, value_string)`` or ``(iso_date, value_string, key)``
    (a per-row KEY override). An empty value string produces the measured
    trailing-comma empty observation. ``columns`` reorders the columns (the parser
    must read them by header name).
    """
    order = list(columns) if columns is not None else ECB_HEADER.split(",")
    lines = [",".join(order)]
    for row in rows:
        iso, value = row[0], row[1]
        row_key = row[2] if len(row) == 3 else key  # type: ignore[misc]
        cells = {
            "KEY": row_key,
            "FREQ": "D",
            "CURRENCY": "USD",
            "CURRENCY_DENOM": "EUR",
            "EXR_TYPE": "SP00",
            "EXR_SUFFIX": "A",
            "TIME_PERIOD": iso,
            "OBS_VALUE": value,
        }
        lines.append(",".join(cells[c] for c in order))
    return "\n".join(lines) + "\n"


def frankfurter_body(
    rows: Sequence[tuple[Any, Any] | tuple[Any, Any, dict[str, Any]]],
) -> str:
    """The measured Frankfurter v2 answer: a bare JSON array of
    ``{"date", "base": "EUR", "quote": "USD", "rate"}`` with ``rate`` a JSON number.

    ``rows`` are ``(iso_date, rate)`` or ``(iso_date, rate, overrides)``; the
    overrides dict is merged over the row (a wrong ``base``, a string ``rate``...).
    """
    out: list[dict[str, Any]] = []
    for row in rows:
        item: dict[str, Any] = {
            "date": row[0],
            "base": "EUR",
            "quote": "USD",
            "rate": row[1],
        }
        if len(row) == 3:
            item.update(row[2])  # type: ignore[misc]
        out.append(item)
    return json.dumps(out)


class RecordingTransport(httpx.MockTransport):
    """``httpx.MockTransport`` that records every request's URL in ``urls``."""

    def __init__(self, handler: Callable[[httpx.Request], Any]) -> None:
        self.urls: list[httpx.URL] = []
        self.requests: list[httpx.Request] = []

        def _record(request: httpx.Request) -> Any:
            self.urls.append(request.url)
            self.requests.append(request)
            return handler(request)

        super().__init__(_record)


def mock_transport(handler: Callable[[httpx.Request], Any]) -> RecordingTransport:
    """An offline transport for ``fx_rates._fx_transport`` (no network in tests)."""
    return RecordingTransport(handler)
