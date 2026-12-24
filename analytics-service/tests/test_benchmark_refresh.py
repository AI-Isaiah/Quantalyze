"""Tests for POST /api/benchmark-refresh (analytics-service/routers/cron.py).

Phase 169.2 / plan 01 (SC3, D-08). The daily Vercel cron (plan 169.2-02) calls
this endpoint to refresh the BTC benchmark cache through the ONE existing
fetcher, ``services.benchmark.get_benchmark_returns``. Nothing refreshed that
cache on a schedule before, so the benchmark went stale silently.

WHY the status assertions are exact:

* A refresh that produced no current series (``None``, a stale series, an
  exception) must answer NON-2xx, because the cron runner only alarms on a
  non-2xx (RESEARCH Pitfall 5). A 200 with a stale body would read green.
* It must answer exactly 500 and NEVER 503 (W2): in the TypeScript seam's
  status table only a 503 records a breaker failure, and that breaker is
  shared by every analytics call. One stale upstream price must not be able
  to trip it. The ``!= 503`` assertions are separate so a neuter that flips
  the status to 503 reddens a line that names the reason.

``get_benchmark_returns`` is patched where ``routers.cron`` looks it up: no
network, no database. Router-logic cases run against a bare app; the
service-key case drives the real ``main.app`` middleware stack, mirroring the
split in ``tests/test_prober_cadence_alert.py``.

Review-fix round 1 (REVIEW CR-01 / WR-01, SFH CR-01 / HR-01): a 200 must
prove the TABLE moved, not that the fetcher returned. ``get_benchmark_returns``
swallows a failed cache upsert and still returns ``(series, False)``, and its
fresh-fetch arm never compares the series to the calendar. So the handler
re-reads the newest stored completed BTC day and answers 500 unless it is at
least yesterday (UTC), and reports ``through`` from that row. Every test here
therefore installs an in-memory ``benchmark_prices`` table (``_FakeTable``) at
both places the code looks the client up; the real-path cases run the real
``get_benchmark_returns`` with only the upstream fetch patched.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from routers import cron as cron_mod
from services import benchmark as benchmark_mod
from tests.app_factory import build_test_app

ROUTE = "/api/benchmark-refresh"


# Review-fix round 2 (REVIEW IN-02): the clock is PINNED, through the one
# wall-clock read ``services.benchmark._utc_now`` that both the fetcher and the
# handler use, so no case can flip across 00:00 UTC. The pin is in the PAST on
# purpose: a handler that read ``datetime.now`` instead would compute a
# yesterday years after every seeded row and answer 500 on every 200 case, so
# the pin itself proves the handler reads the pinnable clock.
_NOW = datetime(2020, 1, 2, 0, 10, tzinfo=timezone.utc)
_TODAY = _NOW.date()


def _yesterday() -> date:
    return _TODAY - timedelta(days=1)


def _returns_ending(last: date, n: int = 3) -> pd.Series:
    idx = pd.DatetimeIndex(
        [pd.Timestamp(last - timedelta(days=n - 1 - i)) for i in range(n)]
    )
    return pd.Series([0.01, -0.02, 0.03][:n], index=idx, name="BTC")


def _prices_ending(last: date, n: int = 6) -> pd.Series:
    """Upstream daily closes ending on ``last``, plus a partial row for today
    (which the real fetcher drops before caching)."""
    days = [last - timedelta(days=n - 1 - i) for i in range(n)]
    if last < _TODAY:
        days.append(_TODAY)
    idx = pd.DatetimeIndex([pd.Timestamp(d) for d in days])
    return pd.Series(
        [40_000.0 + 100.0 * i for i in range(len(days))], index=idx, name="BTC"
    )


class _Resp:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _Query:
    """The two PostgREST chains the refresh path uses, over an in-memory table:
    ``select/eq/lt/order/limit/execute`` and ``upsert/execute``. A chain method
    this fake does not implement raises AttributeError, so a new query shape
    cannot silently read as a pass."""

    def __init__(self, table: "_FakeTable") -> None:
        self._t = table
        self._filters: list[tuple[str, str, Any]] = []
        self._desc = False
        self._limit: int | None = None
        self._upsert: list[dict[str, Any]] | None = None
        self._upsert_kwargs: dict[str, Any] = {}

    def select(self, _cols: str) -> "_Query":
        return self

    def eq(self, col: str, val: Any) -> "_Query":
        self._filters.append(("eq", col, val))
        return self

    def lt(self, col: str, val: Any) -> "_Query":
        self._filters.append(("lt", col, val))
        return self

    def order(self, _col: str, desc: bool = False) -> "_Query":
        self._desc = desc
        return self

    def limit(self, n: int) -> "_Query":
        self._limit = n
        return self

    def upsert(
        self,
        payload: list[dict[str, Any]],
        *,
        on_conflict: str = "",
        ignore_duplicates: bool = False,
    ) -> "_Query":
        # Models the two PostgREST upsert modes: the default is
        # ``ON CONFLICT DO UPDATE`` (an existing row IS overwritten);
        # ``ignore_duplicates=True`` is ``ON CONFLICT DO NOTHING``.
        self._upsert = payload
        self._upsert_kwargs = {
            "on_conflict": on_conflict,
            "ignore_duplicates": ignore_duplicates,
        }
        return self

    def execute(self) -> _Resp:
        if self._upsert is not None:
            if self._t.upsert_error is not None:
                raise self._t.upsert_error
            self._t.upserts.append(list(self._upsert))
            self._t.upsert_kwargs.append(dict(self._upsert_kwargs))
            for r in self._upsert:
                key = (r["symbol"], r["date"])
                if self._upsert_kwargs["ignore_duplicates"] and key in self._t.store:
                    continue
                self._t.store[key] = float(r["close_price"])
            return _Resp(list(self._upsert))
        if self._t.read_error is not None:
            raise self._t.read_error
        self._t.requests.append((self._limit, list(self._filters)))
        out = [
            {"symbol": s, "date": d, "close_price": c}
            for (s, d), c in self._t.store.items()
        ]
        for op, col, val in self._filters:
            if op == "eq":
                out = [r for r in out if r[col] == val]
            else:
                out = [r for r in out if r[col] < val]
        out.sort(key=lambda r: r["date"], reverse=self._desc)
        if self._limit is not None:
            out = out[: self._limit]
        # Phase 170.2 (SC-5): a PostgREST server caps a response at its
        # `max_rows` setting whatever `limit` asked for, and answers 200 with
        # the partial body. Applied AFTER the limit slice, like the server.
        if self._t.max_rows is not None:
            out = out[: self._t.max_rows]
        return _Resp(out)


class _FakeTable:
    """An in-memory ``benchmark_prices`` behind a Supabase-client-shaped object."""

    def __init__(self, max_rows: int | None = None) -> None:
        self.store: dict[tuple[str, str], float] = {}
        # Server-side response cap (PostgREST `max_rows`); None = uncapped.
        self.max_rows = max_rows
        # Every select request issued, as (limit, [(op, col, val), ...]).
        self.requests: list[tuple[int | None, list[tuple[str, str, Any]]]] = []
        self.upsert_error: BaseException | None = None
        # Every payload that reached a successful upsert, in call order.
        self.upserts: list[list[dict[str, Any]]] = []
        # The ``on_conflict`` / ``ignore_duplicates`` each upsert was issued with.
        self.upsert_kwargs: list[dict[str, Any]] = []
        # When set, every select ``execute`` raises it (a failed cache read);
        # an upsert is unaffected.
        self.read_error: BaseException | None = None

    def seed_through(self, last: date, n: int = 5) -> None:
        for i in range(n):
            d = last - timedelta(days=i)
            self.store[("BTC", d.isoformat())] = 50_000.0 + i

    def newest(self) -> str | None:
        dates = [d for (s, d) in self.store if s == "BTC"]
        return max(dates) if dates else None

    def table(self, name: str) -> _Query:
        assert name == "benchmark_prices", name
        return _Query(self)


@pytest.fixture
def table(monkeypatch: pytest.MonkeyPatch) -> _FakeTable:
    """Rows through yesterday by default, installed where the handler reads the
    table (``routers.cron.get_supabase``) and where the real fetcher reads and
    writes it (``services.benchmark.get_supabase``)."""
    monkeypatch.setattr(benchmark_mod, "_utc_now", lambda: _NOW)
    fake = _FakeTable()
    fake.seed_through(_yesterday())
    monkeypatch.setattr(cron_mod, "get_supabase", lambda: fake)
    monkeypatch.setattr(benchmark_mod, "get_supabase", lambda: fake)
    return fake


@pytest.fixture(autouse=True)
def price_check(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    """The price check that follows the refresh asks outside sources: never here."""
    mock = AsyncMock(return_value=None)
    monkeypatch.setattr(cron_mod.daily_prices, "check_daily_prices", mock)
    return mock


@pytest.fixture
def client(table: _FakeTable) -> Iterator[TestClient]:
    app = build_test_app(cron_mod.router)
    yield TestClient(app, raise_server_exceptions=False)


def _patch(monkeypatch: pytest.MonkeyPatch, **kwargs: Any) -> AsyncMock:
    mock = AsyncMock(**kwargs)
    monkeypatch.setattr(cron_mod, "get_benchmark_returns", mock, raising=False)
    return mock


def test_current_series_answers_200_with_through(client, monkeypatch):
    yesterday = _yesterday()
    mock = _patch(monkeypatch, return_value=(_returns_ending(yesterday), False))

    resp = client.post(ROUTE)

    assert resp.status_code == 200
    assert resp.json() == {
        "symbol": "BTC",
        "through": yesterday.isoformat(),
        "stale": False,
        "points": 3,
    }
    mock.assert_awaited_once()
    assert mock.await_args.args[0] == "BTC"
    # REVIEW WR-02: the refresh is the one caller that must see a failed write.
    assert mock.await_args.kwargs["require_persist"] is True


def test_none_refresh_answers_exactly_500(client, monkeypatch):
    _patch(monkeypatch, return_value=(None, True))

    resp = client.post(ROUTE)

    assert resp.status_code == 500
    assert "benchmark refresh" in resp.text.lower()
    # No series detail leaks: the body names the failure, nothing else.
    assert "points" not in resp.text


def test_none_refresh_is_never_503(client, monkeypatch):
    """W2: a 503 would record a failure on the breaker every analytics call reads."""
    _patch(monkeypatch, return_value=(None, True))

    resp = client.post(ROUTE)

    assert resp.status_code != 503


def test_stale_series_answers_exactly_500_and_names_through(client, monkeypatch):
    stale_through = _yesterday() - timedelta(days=4)
    _patch(monkeypatch, return_value=(_returns_ending(stale_through), True))

    resp = client.post(ROUTE)

    assert resp.status_code == 500
    assert resp.status_code != 503
    # The operator sees HOW stale from the alarm itself.
    assert stale_through.isoformat() in resp.text


def test_empty_series_answers_exactly_500(client, monkeypatch):
    empty = pd.Series([], index=pd.DatetimeIndex([]), dtype=float, name="BTC")
    _patch(monkeypatch, return_value=(empty, False))

    resp = client.post(ROUTE)

    assert resp.status_code == 500


def test_failure_arms_answer_the_error_contract_envelope(client, monkeypatch):
    """Every failure arm goes through ``service_error``, never a raw 500.

    A raw ``HTTPException(500)`` skips the contract's ``_validate`` and answers a
    bare ``{"detail": "<string>"}``, which ``test_raw_5xx_census.py`` forbids.
    The envelope must say ``retryable: false`` (R-1: the cron's retry is
    tomorrow's run) and name NO dependency, so the TypeScript budget row's
    ``dependencies: []`` stays true and no breaker key can be minted.
    """
    stale_through = _yesterday() - timedelta(days=4)
    arms = {
        "no series": {"return_value": (None, True)},
        "stale": {"return_value": (_returns_ending(stale_through), True)},
        "raised": {"side_effect": RuntimeError("boom")},
    }
    for label, kwargs in arms.items():
        _patch(monkeypatch, **kwargs)

        resp = client.post(ROUTE)

        assert resp.status_code == 500, (label, resp.text)
        envelope = resp.json()["detail"]
        assert envelope["code"] == "BENCHMARK_REFRESH_FAILED", (label, envelope)
        assert envelope["retryable"] is False, (label, envelope)
        assert envelope["dependency"] is None, (label, envelope)
        assert envelope["detail"].startswith("Benchmark refresh"), (label, envelope)


def test_exception_answers_exactly_500_logged_by_type_only(client, monkeypatch, caplog):
    secret_detail = "upstream said: sensitive-detail-canary"
    raised = RuntimeError(secret_detail)
    _patch(monkeypatch, side_effect=raised)
    # REVIEW IN-04 / SFH MD-02: the log line and the response stay type-only,
    # but the exception itself (with its stack) goes to Sentry, where
    # `sentry_init`'s redacting `before_send` applies. Without the capture the
    # daily alarm says only "RuntimeError".
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(ROUTE)

    assert resp.status_code == 500
    assert resp.status_code != 503
    assert "sensitive-detail-canary" not in resp.text
    messages = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert any("RuntimeError" in m for m in messages), messages
    assert not any("sensitive-detail-canary" in m for m in messages), messages
    capture.assert_called_once_with(raised)


# --- Review-fix round 1: the 200 must be proven by the TABLE ----------------


def test_through_is_reported_from_the_table_not_the_series(client, monkeypatch, table):
    """A current in-memory series is not a refresh: the handler reports what the
    table holds. Here the series ends yesterday but the table stops 3 days
    earlier (the write was lost), so the answer is 500 naming the stored day."""
    table.store.clear()
    stored = _yesterday() - timedelta(days=3)
    table.seed_through(stored)
    _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert stored.isoformat() in resp.text


def test_failed_upsert_through_the_real_fetcher_answers_500(client, monkeypatch, table):
    """REVIEW CR-01 / SFH CR-01, end to end through the REAL
    ``get_benchmark_returns``: the upstream fetch succeeds, the cache upsert
    raises, the fetcher swallows it at warning level and returns
    ``(series, False)``. The table never moved, so the cron must NOT read
    green. Before the fix this answered 200 with ``through`` = yesterday.

    Since review-fix round 2 (REVIEW WR-02) the refresh passes
    ``require_persist=True``, so the lost write is named directly
    (``BenchmarkCacheWriteError``) before the table read-back is reached. The
    read-back itself stays pinned by
    ``test_through_is_reported_from_the_table_not_the_series``."""
    table.store.clear()
    stored = _yesterday() - timedelta(days=3)
    table.seed_through(stored)
    table.upsert_error = RuntimeError("permission denied for table benchmark_prices")
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(_yesterday())),
    )

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert "BenchmarkCacheWriteError" in resp.text
    assert table.newest() == stored.isoformat()


def test_successful_upsert_through_the_real_fetcher_answers_200(client, monkeypatch, table):
    """The control for the case above: same fetch, the upsert lands, so the
    table reaches yesterday and ``through`` is read back from it.

    The fetch spans the whole 1000-day window (``n=1001``): since Phase 170.2 a
    window the merged series cannot span is served flagged stale, so a short
    fetch would answer 500 here for a reason this test is not about."""
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=3))
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(_yesterday(), n=1001)),
    )

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["through"] == _yesterday().isoformat()
    assert body["stale"] is False
    assert body["symbol"] == "BTC"
    assert table.newest() == _yesterday().isoformat()


def test_fetch_ending_before_yesterday_answers_500(client, monkeypatch, table):
    """REVIEW WR-01 / SFH HR-01: the fetcher's fresh arm returns ``is_stale=False``
    for whatever the upstream sent. A lagging upstream whose newest completed
    day is the day before yesterday is written, but it is not a current
    benchmark, so the cron must page."""
    table.store.clear()
    lagging = _yesterday() - timedelta(days=1)
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(lagging)),
    )

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert lagging.isoformat() in resp.text
    # The lagging rows DID land: this is a freshness failure, not a write one.
    assert table.newest() == lagging.isoformat()


def test_a_row_for_today_does_not_count_as_fresh(client, monkeypatch, table):
    """Only COMPLETED UTC days count (the fetcher's own rule,
    ``_completed_days_only``). A partial-day row for today must not satisfy the
    freshness check when yesterday is missing."""
    table.store.clear()
    today = _yesterday() + timedelta(days=1)
    table.seed_through(_yesterday() - timedelta(days=2))
    table.store[("BTC", today.isoformat())] = 60_000.0
    _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    # The read picked the newest COMPLETED day, not today's partial row.
    assert (_yesterday() - timedelta(days=2)).isoformat() in resp.text


def test_empty_table_answers_500(client, monkeypatch, table):
    table.store.clear()
    _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503


def test_table_read_failure_answers_500_type_only_and_captured(client, monkeypatch, caplog):
    """The verification read itself failing (not configured, PostgREST error,
    transport) must page as a 500 too, type-only, with a Sentry capture."""
    _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))
    raised = RuntimeError("Supabase not configured: read-canary")

    def _boom() -> Any:
        raise raised

    monkeypatch.setattr(cron_mod, "get_supabase", _boom)
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert "read-canary" not in resp.text
    messages = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert any("RuntimeError" in m for m in messages), messages
    assert not any("read-canary" in m for m in messages), messages
    capture.assert_called_once_with(raised)


# --- Review-fix round 2 --------------------------------------------------------


def _seed_with_gap(table: _FakeTable, *, days: int = 1000) -> str:
    """``days + 1`` calendar days through yesterday with ONE middle day removed:
    the newest ``days`` rows then span ``days`` calendar days, so
    ``_cache_miss_reason`` reports a GAP (not too few rows, not a stale newest
    day). Returns the removed date."""
    table.store.clear()
    table.seed_through(_yesterday(), n=days + 1)
    hole = (_yesterday() - timedelta(days=days // 2)).isoformat()
    del table.store[("BTC", hole)]
    return hole


def test_gap_refetch_with_failed_upsert_answers_500(client, monkeypatch, table, caplog):
    """REVIEW WR-02. The newest stored day is ALREADY yesterday, so the table
    read-back alone reads green. The cache has a mid-window gap, so the fetcher
    refetches; the upsert that would fill the gap fails. Before the fix the
    fetcher swallowed that at warning level and the refresh answered 200 while
    the gap stayed in the table."""
    hole = _seed_with_gap(table)
    assert benchmark_mod._cache_miss_reason(
        [date.fromisoformat(d) for (_s, d) in table.store],
        days=1000,
        yesterday=_yesterday(),
    ).startswith("gaps between"), "precondition: the cache miss must be the GAP arm"
    raised = RuntimeError("permission denied: write-canary")
    table.upsert_error = raised
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(_yesterday(), n=1001)),
    )
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert "BenchmarkCacheWriteError" in resp.text
    assert "write-canary" not in resp.text
    assert not any("write-canary" in r.getMessage() for r in caplog.records)
    # The newest day was current all along and the hole is still there: this
    # is a persist failure, not a freshness one.
    assert table.newest() == _yesterday().isoformat()
    assert ("BTC", hole) not in table.store
    capture.assert_called_once()
    sent = capture.call_args.args[0]
    assert isinstance(sent, benchmark_mod.BenchmarkCacheWriteError)
    assert sent.__cause__ is raised


def test_too_few_rows_refetch_with_failed_upsert_answers_500(client, monkeypatch, table):
    """REVIEW WR-02, the other miss arm: the default fixture holds 5 rows
    through yesterday, far fewer than the 1000-day window, so the fetcher
    refetches; its write fails, and the refresh must page."""
    table.upsert_error = RuntimeError("write failed")
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(_yesterday())),
    )

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    # Tied to its cause (SFH LW-R3-03): the lost write, not any other 500.
    assert "BenchmarkCacheWriteError" in resp.text
    assert table.newest() == _yesterday().isoformat()


@pytest.mark.asyncio
async def test_other_callers_keep_the_lenient_write(monkeypatch, table):
    """``require_persist`` defaults to False: an analytics compute still gets
    the fresh series when the cache write fails (its pre-phase behaviour)."""
    table.upsert_error = RuntimeError("write failed")
    # Spans the whole window: a short fetch is served stale since Phase 170.2.
    monkeypatch.setattr(
        benchmark_mod,
        "fetch_btc_daily_prices",
        AsyncMock(return_value=_prices_ending(_yesterday(), n=1001)),
    )

    series, is_stale = await benchmark_mod.get_benchmark_returns("BTC")

    assert series is not None and not series.empty
    assert is_stale is False


def test_refresh_past_its_deadline_answers_500_and_captures(client, monkeypatch, caplog):
    """REVIEW IN-01: a refresh that outlives its deadline is a 500 (never a
    503), logged and captured like the other failure arms, so the service
    answers before the TypeScript seam gives up on it."""
    monkeypatch.setattr(cron_mod, "_BENCHMARK_REFRESH_DEADLINE_S", 0.05)

    async def _hangs(*_a: Any, **_k: Any) -> Any:
        await asyncio.sleep(5)
        return _returns_ending(_yesterday()), False

    _patch(monkeypatch, side_effect=_hangs)
    capture = MagicMock()
    monkeypatch.setattr(cron_mod.sentry_sdk, "capture_exception", capture)

    with caplog.at_level("ERROR", logger="quantalyze.analytics"):
        resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert "deadline" in resp.text
    assert any("deadline" in r.getMessage() for r in caplog.records)
    capture.assert_called_once()
    assert isinstance(capture.call_args.args[0], TimeoutError)


def test_deadline_sits_below_the_typescript_seam_budget():
    """REVIEW IN-01: the deadline only helps if the service answers BEFORE the
    TypeScript seam aborts. Read ``SEAM_BUDGETS["benchmark-refresh"].timeoutMs``
    from ``src/lib/resilient-fetch.ts`` by symbol (never a restated number) and
    require at least 10 s of margin for the network hop."""
    source = (
        Path(__file__).resolve().parents[2] / "src" / "lib" / "resilient-fetch.ts"
    ).read_text(encoding="utf-8")
    match = re.search(r'"benchmark-refresh":\s*\{\s*timeoutMs:\s*([\d_]+)', source)
    assert match, 'SEAM_BUDGETS["benchmark-refresh"].timeoutMs not found'
    budget_ms = int(match.group(1).replace("_", ""))
    total_ms = cron_mod._BENCHMARK_REFRESH_TOTAL_S * 1000
    assert 0 < total_ms <= budget_ms - 10_000, (total_ms, budget_ms)
    # The price check that follows the refresh gets at least 10 s of the total.
    deadline_ms = cron_mod._BENCHMARK_REFRESH_DEADLINE_S * 1000
    assert 0 < deadline_ms <= total_ms - 10_000, (deadline_ms, total_ms)


@pytest.mark.parametrize(
    "outcome", [{"return_value": (None, True)}, {"side_effect": RuntimeError("boom")}]
)
def test_the_price_check_runs_even_when_the_btc_refresh_fails(
    client, monkeypatch, price_check, outcome
):
    """ETH, gold, US 10Y and S&P closes must not be lost on a night BTC fails, and the
    check must not turn that night's 500 into anything else."""
    _patch(monkeypatch, **outcome)

    assert client.post(ROUTE).status_code == 500

    price_check.assert_awaited_once()
    assert price_check.await_args.args == (_TODAY,)
    assert price_check.await_args.kwargs["timeout_s"] >= 10


def test_the_price_check_runs_after_a_good_refresh(client, monkeypatch, price_check):
    _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))

    assert client.post(ROUTE).status_code == 200

    price_check.assert_awaited_once()


def test_today_is_read_once_before_the_fetch(client, monkeypatch, table):
    """REVIEW IN-02: a run that crosses 00:00 UTC while the fetch is in flight
    must judge freshness against the day the fetcher aimed at, not demand the
    next one. The clock advances a day DURING the (mocked) fetch; the table
    holds yesterday relative to the start, so the answer must be 200."""
    after_midnight = _NOW + timedelta(days=1)

    async def _crosses_midnight(*_a: Any, **_k: Any) -> Any:
        monkeypatch.setattr(benchmark_mod, "_utc_now", lambda: after_midnight)
        return _returns_ending(_yesterday()), False

    _patch(monkeypatch, side_effect=_crosses_midnight)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == _yesterday().isoformat()


@pytest.mark.asyncio
async def test_missing_service_key_is_refused_by_the_middleware(monkeypatch):
    import main

    monkeypatch.setattr(main, "SERVICE_KEY", "a-real-service-key-value")
    mock = _patch(monkeypatch, return_value=(_returns_ending(_yesterday()), False))

    transport = httpx.ASGITransport(app=main.app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.post(ROUTE)

    assert resp.status_code == 401, resp.text
    mock.assert_not_awaited()


# --- Phase 170.2 plan 01 (SC-2): Binance down, CoinGecko free tier ----------
#
# CoinGecko's free tier refuses any ``days`` above 365 with an HTTP 401 (measured
# 2026-10-09: 365 -> 200, 366 -> 401, error_code 10012). The refresh asked for
# ``days + 1`` = 1001, so ANY Binance failure lost that day's close. These cases
# drive the real route -> ``get_benchmark_returns`` -> fetch -> merge -> table
# chain with only the two upstream HTTP calls stubbed.

_DAY_MS = 86_400_000


def _ms(d: date) -> int:
    """UTC midnight of ``d`` in epoch milliseconds."""
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp() * 1000)


def _coingecko_price(close_day: date) -> float:
    """A deterministic price for the close of ``close_day``: distinct per day
    and never equal to the seeded cache closes (50_000.x), so a wrongly
    overwritten or wrongly dated row is visible."""
    return 70_000.0 + (close_day - date(2019, 1, 1)).days


class _Resp401:
    """The status line the free tier answers an over-window request with."""

    status_code = 401

    def raise_for_status(self) -> None:
        raise httpx.HTTPStatusError(
            "401 Unauthorized",
            request=httpx.Request("GET", "https://api.coingecko.com/"),
            response=httpx.Response(401),
        )

    def json(self) -> Any:  # pragma: no cover - raise_for_status fires first
        raise AssertionError("a 401 body must never be parsed")


class _Resp200:
    def __init__(self, data: Any) -> None:
        self._data = data

    def raise_for_status(self) -> None:
        return None

    def json(self) -> Any:
        return self._data


class _BinanceDownCoingeckoFreeTier:
    """Binance and OKX raise. CoinGecko answers like its free tier: 401 above 365
    days, else one midnight-aligned stamp per day from ``days - 1`` days ago
    through today 00:00 UTC, plus the intraday "now" point.

    ``today`` is read from the pinned module clock, never ``datetime.now``.
    ``up`` False makes CoinGecko raise too (a total outage)."""

    requested_days: list[int] = []
    up: bool = True

    def __init__(self, *_a: Any, **_k: Any) -> None:
        pass

    async def __aenter__(self) -> "_BinanceDownCoingeckoFreeTier":
        return self

    async def __aexit__(self, *_a: Any) -> None:
        return None

    async def get(self, url: str, params: Any = None) -> Any:
        if "binance" in url or "okx" in url:
            raise RuntimeError("geo-blocked")
        if not type(self).up:
            raise httpx.ConnectError("coingecko down")
        days = int(params["days"])
        type(self).requested_days.append(days)
        if days > 365:
            return _Resp401()
        today = benchmark_mod._utc_now().date()
        points: list[list[float]] = [
            [_ms(today - timedelta(days=k)), _coingecko_price(today - timedelta(days=k + 1))]
            for k in range(days - 1, -1, -1)
        ]
        # The intraday "now" point: not a whole UTC day, not a close.
        points.append(
            [int(benchmark_mod._utc_now().timestamp() * 1000), 99_999.0]
        )
        return _Resp200({"prices": points})


@pytest.fixture
def coingecko_only(monkeypatch: pytest.MonkeyPatch) -> type[_BinanceDownCoingeckoFreeTier]:
    stub = _BinanceDownCoingeckoFreeTier
    stub.requested_days = []
    stub.up = True
    monkeypatch.setattr(benchmark_mod.httpx, "AsyncClient", stub)
    return stub


def test_binance_down_coingecko_free_tier_keeps_the_cache_current(
    client, table, coingecko_only
):
    """SC-2 tracer. Binance raises, CoinGecko refuses ``days`` above 365. The
    cache holds the older part of the 1000-day window, three days short of
    yesterday. The refresh must answer 200 through yesterday with every
    CoinGecko request inside the free window. On the old code it requested
    ``days=1001``, got the 401, and answered 500 "no BTC series"."""
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=3), n=1000)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == _yesterday().isoformat()
    assert resp.json()["stale"] is False
    assert coingecko_only.requested_days, "the CoinGecko fallback was never reached"
    assert all(d <= 365 for d in coingecko_only.requested_days), coingecko_only.requested_days
    assert table.newest() == _yesterday().isoformat()
    # The stamp-shift rule at route level: yesterday's stored close is the
    # fallback point stamped today 00:00 (the close of yesterday), never the
    # point stamped yesterday 00:00 (the close of the day before).
    assert table.store[("BTC", _yesterday().isoformat())] == _coingecko_price(_yesterday())


def _stored_dates(table: _FakeTable) -> list[date]:
    return sorted(date.fromisoformat(d) for (s, d) in table.store if s == "BTC")


def test_cache_closes_win_over_the_fallback(coingecko_only, table):
    """SC-2 data-integrity rule: a close already in ``benchmark_prices`` is the
    source of record (Binance's) and a fallback value never replaces it.

    The cache holds 1000 days through yesterday minus 3 at closes near 50_000;
    the fallback quotes every date near 70_000. Three things must hold: the
    cached rows are untouched, ONLY the three dates absent from the cache are in
    the upsert payload, and the SERVED series is built from the cached closes on
    the overlap (its returns equal the cached ratios, an invariant that does
    not depend on how the merge is coded)."""
    table.store.clear()
    last_cached = _yesterday() - timedelta(days=3)
    table.seed_through(last_cached, n=1000)
    cached_before = dict(table.store)

    returns, stale = asyncio.run(
        benchmark_mod.get_benchmark_returns("BTC", require_persist=True)
    )

    assert stale is False
    assert returns is not None
    for key, close in cached_before.items():
        assert table.store[key] == close, f"cached close for {key[1]} was overwritten"
    assert len(table.upserts) == 1
    written = {r["date"] for r in table.upserts[0]}
    assert written == {
        (last_cached + timedelta(days=k)).isoformat() for k in (1, 2, 3)
    }
    # Independent invariant: on a day inside the cached stretch the served
    # return is the cached ratio close[d] / close[d-1] - 1, not the fallback's.
    probe = last_cached - timedelta(days=10)
    expected = (
        cached_before[("BTC", probe.isoformat())]
        / cached_before[("BTC", (probe - timedelta(days=1)).isoformat())]
        - 1.0
    )
    assert returns.loc[pd.Timestamp(probe)] == pytest.approx(expected)


def test_nothing_new_writes_nothing(coingecko_only, table):
    """When every fetched date is already cached the upsert is skipped, not
    sent empty. The cache holds 400 days through yesterday (a window miss for
    1000 days, so the fetch runs) and the free-tier window lies inside it."""
    table.store.clear()
    table.seed_through(_yesterday(), n=400)
    before = dict(table.store)

    returns, stale = asyncio.run(benchmark_mod.get_benchmark_returns("BTC"))

    assert table.upserts == []
    assert table.store == before
    # 400 days cannot span the 1000-day window: honest, flagged stale.
    assert stale is True
    assert returns is not None and len(returns) == 399


def test_a_missed_day_is_backfilled_by_the_next_run(
    client, monkeypatch, table, coingecko_only
):
    """SC-2: "a missed day is backfilled by the next run".

    Run 1: every source is down, the table is one day short of yesterday, the
    cron answers 500 and writes nothing. Run 2, one day later, with only
    CoinGecko up: its window still covers the day run 1 missed, so the table
    gains BOTH the missed day and the new yesterday, with no gap."""
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=1), n=1000)
    coingecko_only.up = False

    first = client.post(ROUTE)

    assert first.status_code == 500, first.text
    assert table.newest() == (_yesterday() - timedelta(days=1)).isoformat()
    assert table.upserts == []

    next_day = _NOW + timedelta(days=1)
    monkeypatch.setattr(benchmark_mod, "_utc_now", lambda: next_day)
    coingecko_only.up = True

    second = client.post(ROUTE)

    assert second.status_code == 200, second.text
    new_yesterday = _yesterday() + timedelta(days=1)
    assert second.json()["through"] == new_yesterday.isoformat()
    stored = _stored_dates(table)
    assert _yesterday() in stored, "the day run 1 missed was not backfilled"
    assert new_yesterday in stored
    assert all(
        (b - a).days == 1 for a, b in zip(stored, stored[1:])
    ), "the stored run has a gap"


def test_cold_cache_binance_down_answers_500_naming_the_stale_series(
    client, table, coingecko_only
):
    """RESEARCH Q-4. An empty cache with Binance down: CoinGecko's 365 days
    cannot span the 1000-day window, so the series is stale and the cron pages
    instead of reading green."""
    table.store.clear()

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert resp.status_code != 503
    assert resp.json()["detail"]["detail"].startswith("Benchmark refresh stale")


def test_cold_cache_binance_down_is_served_stale(coingecko_only, table):
    """The service half of the case above: the series is returned (the 365 days
    it has) but is never flagged fresh."""
    table.store.clear()

    returns, stale = asyncio.run(benchmark_mod.get_benchmark_returns("BTC"))

    assert stale is True
    assert returns is not None and len(returns) == 364


# ---------------------------------------------------------------------------
# [270-BENCHMARK-REFRESH-HALF-FAILS] / Sentry QUANTALYZE-1M: api.binance.com
# answers 418 (its IP auto-ban) and CoinGecko 429 at the 00:05Z refresh.
# ---------------------------------------------------------------------------


def _binance_close(day: date) -> float:
    """A deterministic Binance daily close, distinct from both the seeded
    cache closes (50_000.x) and the CoinGecko quotes (70_000.x)."""
    return 90_000.0 + (day - date(2019, 1, 1)).days


class _Resp418:
    def raise_for_status(self) -> None:
        raise httpx.HTTPStatusError(
            "418 I'm a teapot",
            request=httpx.Request("GET", "https://api.binance.com/api/v3/klines"),
            response=httpx.Response(418),
        )

    def json(self) -> Any:  # pragma: no cover - raise_for_status fires first
        raise AssertionError("a 418 body must never be parsed")


class _MainBinanceBannedMarketDataHostUp:
    """The night shape Sentry recorded on 2026-12-14: ``api.binance.com``
    answers 418 and CoinGecko 429. The market-data-only host
    ``data-api.binance.vision`` serves the same klines: one daily candle per
    day from ``today - 1000`` through today (today's is still forming)."""

    urls: list[str] = []

    def __init__(self, *_a: Any, **_k: Any) -> None:
        pass

    async def __aenter__(self) -> "_MainBinanceBannedMarketDataHostUp":
        return self

    async def __aexit__(self, *_a: Any) -> None:
        return None

    async def get(self, url: str, params: Any = None) -> Any:
        type(self).urls.append(url)
        if "api.binance.com" in url:
            return _Resp418()
        if "coingecko" in url:
            raise httpx.HTTPStatusError(
                "429 Too Many Requests",
                request=httpx.Request("GET", url),
                response=httpx.Response(429),
            )
        assert url == "https://data-api.binance.vision/api/v3/klines", url
        # One page holds the whole window; a second request (the cursor moved
        # past the pinned today, but not past the real clock) gets nothing.
        if sum(u == url for u in type(self).urls) > 1:
            return _Resp200([])
        today = benchmark_mod._utc_now().date()
        candles = []
        for k in range(1000, -1, -1):
            d = today - timedelta(days=k)
            open_ms = _ms(d)
            candles.append(
                [open_ms, "0", "0", "0", str(_binance_close(d)), "0", open_ms + _DAY_MS - 1]
            )
        return _Resp200(candles)


def test_main_binance_host_banned_close_still_comes_from_a_binance_candle(
    client, table, monkeypatch
):
    """The TODOS gate: the first source answers 418 and the night's close is
    still stored from an exchange daily candle, not from CoinGecko. On the old
    code the 418 went straight to CoinGecko, whose 429 made the run answer 500
    "no BTC series" (Sentry QUANTALYZE-1M, 2026-12-14 00:05Z)."""
    stub = _MainBinanceBannedMarketDataHostUp
    stub.urls = []
    monkeypatch.setattr(benchmark_mod.httpx, "AsyncClient", stub)
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=3), n=1000)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == _yesterday().isoformat()
    assert resp.json()["stale"] is False
    assert table.store[("BTC", _yesterday().isoformat())] == _binance_close(_yesterday())
    assert not any("coingecko" in u for u in stub.urls), stub.urls


def _okx_close(day: date) -> float:
    """A deterministic OKX daily close, distinct from the cache (50_000.x),
    CoinGecko (70_000.x) and Binance (90_000.x)."""
    return 80_000.0 + (day - date(2010, 1, 1)).days / 10


class _BinanceBannedOkxUp:
    """The nights of 2026-12-17, -19 and -20: BOTH Binance hosts answer 418 and
    CoinGecko 429. OKX serves its documented shape: HTTP 200 with ``code`` "0",
    at most ``limit`` rows newest first, ``after`` meaning strictly older, and
    ``[ts,o,h,l,c,vol,volCcy,volCcyQuote,confirm]`` rows of strings, with
    today's candle still forming (``confirm`` "0").

    ``overrides`` replaces the row served for a day (None omits it).
    ``error_body`` replaces the whole OKX answer. ``coingecko_up`` makes
    CoinGecko answer with the free-tier stub's points instead of the 429."""

    calls: list[tuple[str, dict[str, Any]]] = []
    overrides: dict[date, list[str] | None] = {}
    error_body: dict[str, Any] | None = None
    coingecko_up: bool = False

    def __init__(self, *_a: Any, **_k: Any) -> None:
        pass

    async def __aenter__(self) -> "_BinanceBannedOkxUp":
        return self

    async def __aexit__(self, *_a: Any) -> None:
        return None

    async def get(self, url: str, params: Any = None) -> Any:
        cls = type(self)
        cls.calls.append((url, dict(params)))
        if "binance" in url:
            return _Resp418()
        if "coingecko" in url:
            if cls.coingecko_up:
                return await _BinanceDownCoingeckoFreeTier().get(url, params)
            raise httpx.HTTPStatusError(
                "429 Too Many Requests",
                request=httpx.Request("GET", url),
                response=httpx.Response(429),
            )
        assert url == "https://www.okx.com/api/v5/market/history-candles", url
        assert params["instId"] == "BTC-USDT" and params["bar"] == "1Dutc", params
        if cls.error_body is not None:
            return _Resp200(cls.error_body)
        today = benchmark_mod._utc_now().date()
        newest = today
        if "after" in params:
            after = datetime.fromtimestamp(int(params["after"]) / 1000, timezone.utc).date()
            newest = after - timedelta(days=1)
        data = []
        for k in range(min(int(params["limit"]), 300)):
            d = newest - timedelta(days=k)
            row = cls.overrides.get(d, _okx_row(d, confirm="0" if d == today else "1"))
            if row is not None:
                data.append(row)
        return _Resp200({"code": "0", "msg": "", "data": data})


def _okx_row(day: date, *, close: str | None = None, confirm: str = "1") -> list[str]:
    # Open, high and low are distinct from the close, so a wrong index shows.
    return [
        str(_ms(day)), "1", "2", "3", close or str(_okx_close(day)), "5", "6", "7", confirm,
    ]


@pytest.fixture
def okx_up(monkeypatch: pytest.MonkeyPatch) -> type[_BinanceBannedOkxUp]:
    stub = _BinanceBannedOkxUp
    stub.calls = []
    stub.overrides = {}
    stub.error_body = None
    stub.coingecko_up = False
    monkeypatch.setattr(_BinanceDownCoingeckoFreeTier, "up", True)
    monkeypatch.setattr(benchmark_mod.httpx, "AsyncClient", stub)
    return stub


def test_both_binance_hosts_banned_close_comes_from_an_okx_candle(client, table, okx_up):
    """The TODOS gate `[270-BENCHMARK-REFRESH-HALF-FAILS]`: Binance answers 418
    and the night's close is still stored from an exchange daily candle. Before
    OKX was a source this night answered 500 "no BTC series". Yesterday's row
    must carry the close of the candle that OPENED yesterday, and the closes
    already stored must not move."""
    table.store.clear()
    last_cached = _yesterday() - timedelta(days=3)
    table.seed_through(last_cached, n=1000)
    cached_before = dict(table.store)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert resp.json()["through"] == _yesterday().isoformat()
    assert resp.json()["stale"] is False
    new = {k: v for k, v in table.store.items() if k not in cached_before}
    assert new == {
        ("BTC", d.isoformat()): _okx_close(d)
        for d in (_yesterday() - timedelta(days=k) for k in (2, 1, 0))
    }
    assert {k: table.store[k] for k in cached_before} == cached_before
    urls = [u for u, _ in okx_up.calls]
    assert [u for u in urls if "binance" in u] == [
        f"{base}/api/v3/klines" for base in benchmark_mod._BINANCE_KLINES_BASES
    ]
    assert not any("coingecko" in u for u in urls), urls


def test_okx_pages_cover_the_whole_window_on_a_cold_cache(client, table, okx_up):
    """OKX serves 300 candles a page, so the window takes several.
    A cold cache is filled with exactly the window: contiguous, ending
    yesterday, no older day written and never today's forming candle."""
    table.store.clear()

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    first = benchmark_mod.BTC_FIRST_DAY  # floors the window at the pinned clock
    assert _stored_dates(table) == [
        first + timedelta(days=k) for k in range((_yesterday() - first).days + 1)
    ]
    assert sum("okx" in u for u, _ in okx_up.calls) == 3, "867 days are three pages"
    assert all(v == _okx_close(date.fromisoformat(d)) for (_, d), v in table.store.items())


@pytest.mark.parametrize(
    "newest",
    [
        pytest.param(lambda d: _okx_row(d, confirm="0"), id="unconfirmed"),
        pytest.param(lambda d: None, id="absent"),
        pytest.param(lambda d: _okx_row(d, close="0"), id="zero"),
        pytest.param(lambda d: _okx_row(d, close="nan"), id="nan"),
        pytest.param(
            # `1D` instead of `1Dutc`: opens at 16:00 UTC, so its close is not
            # this day's 24:00 UTC close.
            lambda d: [str(_ms(d) + 16 * 3_600_000), *_okx_row(d)[1:]], id="not-a-utc-day"
        ),
    ],
)
def test_okx_without_a_usable_newest_close_falls_through_to_coingecko(
    client, table, okx_up, newest
):
    """A close OKX has not confirmed, or that is not a price, is never stored:
    CoinGecko is asked, and its close is the one stored."""
    okx_up.overrides = {_yesterday(): newest(_yesterday())}
    okx_up.coingecko_up = True
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=1), n=1000)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert table.store[("BTC", _yesterday().isoformat())] == _coingecko_price(_yesterday())


def test_okx_error_code_in_a_200_body_falls_through_to_coingecko(client, table, okx_up):
    """OKX reports errors as HTTP 200 with a non-zero ``code``. That is a failed
    source even when the body also carries rows."""
    okx_up.error_body = {"code": "50011", "msg": "Too Many Requests", "data": [_okx_row(_yesterday())]}
    okx_up.coingecko_up = True
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=1), n=1000)

    resp = client.post(ROUTE)

    assert resp.status_code == 200, resp.text
    assert table.store[("BTC", _yesterday().isoformat())] == _coingecko_price(_yesterday())


def test_every_source_down_with_okx_unconfirmed_stores_nothing(client, table, okx_up):
    """No source has yesterday's close: 500, and nothing is written."""
    okx_up.overrides = {_yesterday(): _okx_row(_yesterday(), confirm="0")}
    table.store.clear()
    table.seed_through(_yesterday() - timedelta(days=1), n=1000)

    resp = client.post(ROUTE)

    assert resp.status_code == 500, resp.text
    assert table.upserts == []


def test_a_day_okx_lacks_is_never_filled(okx_up, table):
    """A hole inside the window stays a hole: the day is not stored, and the
    series served is the run after it, flagged stale."""
    hole = _yesterday() - timedelta(days=10)
    okx_up.overrides = {hole: None}
    table.store.clear()

    returns, stale = asyncio.run(benchmark_mod.get_benchmark_returns("BTC"))

    assert ("BTC", hole.isoformat()) not in table.store
    assert ("BTC", (hole - timedelta(days=1)).isoformat()) in table.store
    assert stale is True
    assert returns is not None and len(returns) == 9
