"""The one-off refill of a hole in a Bybit strategy's stored trades (Phase 308).

WHY: it writes a live record by hand. It must store nothing unless asked with the exact count,
never store half a read as complete, and a second run must not count a trade twice.
The real reader and the real storing step run; only the venue and the database are doubles.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

import pytest

from scripts import bybit_fills_refill as script
from services import exchange as exchange_module

START, END = "2026-03-02T00:00:00Z", "2026-03-08T12:00:00Z"
T0 = int(datetime(2026, 3, 3, tzinfo=timezone.utc).timestamp() * 1000)
BASE = ["--project-ref", "ref", "--strategy-id", "s1", "--start", START, "--end", END]


def _row(i: int, **over: Any) -> dict[str, Any]:
    return {"execId": f"e{i}", "orderId": f"secret-order-{i}", "symbol": "BTCUSDT", "side": "Buy",
            "execPrice": "10", "execQty": "1", "execFee": "0.01", "feeCurrency": "USDT",
            "isMaker": False, "execType": "Trade", "execTime": str(T0 + i * 1000), **over}


class _Venue:
    """Newest first in two pages; ``stuck`` answers the cursor it was sent."""

    id = "bybit"

    def __init__(self, rows: list[dict[str, Any]], *, stuck: bool = False) -> None:
        self.rows, self.stuck, self.params = rows[::-1], stuck, list[dict[str, str]]()

    async def private_get_v5_execution_list(self, params: dict[str, str]) -> dict[str, Any]:
        self.params.append(params)
        half = (len(self.rows) + 1) // 2
        if "cursor" not in params:
            return {"result": {"list": self.rows[:half], "nextPageCursor": "c"}}
        return {"result": {"list": self.rows[half:], "nextPageCursor": "c" if self.stuck else ""}}

    async def close(self) -> None:
        pass


class _Db:
    """``trades`` with its unique index; any other table or write is an error."""

    def __init__(self) -> None:
        self.stored: dict[str, dict[str, Any]] = {}
        self.order: list[str] = []

    def table(self, name: str) -> _Db:
        assert name == "trades"
        return self

    def upsert(self, rows: list[dict[str, Any]], *, on_conflict: str, ignore_duplicates: bool) -> Any:
        assert (on_conflict, ignore_duplicates) == ("strategy_id,exchange,exchange_fill_id", True)
        for row in rows:
            self.order.append(row["timestamp"])
            self.stored.setdefault(row["exchange_fill_id"], row)
        return SimpleNamespace(execute=lambda: None)


@pytest.fixture
def run(monkeypatch: pytest.MonkeyPatch) -> Any:
    db = _Db()

    def _run(venue: _Venue, *extra: str, exchange: str = "bybit", hour: int = 12) -> int:
        async def _preflight(job: dict[str, Any], name: str) -> Any:
            return SimpleNamespace(supabase=db, key_row={"exchange": exchange}, exchange=venue)

        async def _ids(supabase: Any, args: Any) -> list[str]:
            return list(db.stored)

        monkeypatch.setenv("SUPABASE_URL", "https://ref.supabase.co")
        monkeypatch.setattr(script, "_exchange_preflight", _preflight)
        monkeypatch.setattr(script, "_stored_ids", _ids)
        monkeypatch.setattr(
            script, "_now", lambda: datetime(2027, 1, 3, hour, tzinfo=timezone.utc)
        )
        try:
            return script.main([*BASE, *extra])
        finally:
            logging.disable(logging.NOTSET)

    _run.db = db  # type: ignore[attr-defined]
    return _run


def test_a_dry_run_reads_the_exact_window_and_stores_nothing(run: Any, capsys: Any) -> None:
    venue = _Venue([_row(i) for i in range(5)])
    assert run(venue) == 0
    out = capsys.readouterr().out
    assert "trades read: 5" in out and "not stored: 5" in out and "DRY RUN" in out
    assert "secret-order" not in out and "e0" not in out
    assert not run.db.stored
    # Both bounds on every page, so the venue cannot answer with another span.
    assert {(p["startTime"], p["endTime"]) for p in venue.params} == {
        ("1772409600000", "1772971200000")
    }


def test_a_count_other_than_expected_stores_nothing(run: Any) -> None:
    assert run(_Venue([_row(i) for i in range(5)]), "--store", "--expect", "4") == 1
    assert not run.db.stored


def test_a_second_run_adds_nothing_and_rows_go_in_oldest_first(run: Any, capsys: Any) -> None:
    rows = [_row(i) for i in range(250)]
    assert run(_Venue(rows), "--store", "--expect", "250") == 0
    assert run.db.order == sorted(run.db.order) and len(run.db.stored) == 250
    assert "added: 250" in capsys.readouterr().out
    assert run(_Venue(rows), "--store", "--expect", "250") == 0
    assert len(run.db.stored) == 250 and "added: 0" in capsys.readouterr().out


@pytest.mark.parametrize(
    "venue",
    [
        _Venue([_row(i) for i in range(4)], stuck=True),
        _Venue([_row(0), _row(1, execPrice="x"), _row(2), _row(3)]),
        _Venue([_row(0), _row(1, execId=""), _row(2), _row(3)]),
    ],
    ids=["page-cannot-continue", "unreadable-trade", "trade-without-id"],
)
def test_an_incomplete_read_stores_nothing(run: Any, venue: _Venue) -> None:
    assert run(venue, "--store", "--expect", "4") == 1
    assert not run.db.stored


def test_a_page_cap_stores_nothing(run: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(exchange_module, "BYBIT_EXECUTION_WINDOW_PAGE_CAP", 1)
    assert run(_Venue([_row(i) for i in range(4)]), "--store", "--expect", "4") == 1
    assert not run.db.stored


def test_the_guards_refuse_before_the_venue_is_asked(run: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    venue = _Venue([_row(0)])
    assert run(venue, exchange="okx") == 1
    assert run(venue, hour=0) == 1  # inside 23:45-02:45
    assert run(venue, hour=4) == 1  # inside 03:25-04:30
    assert run(venue, "--start", "2024-12-01T00:00:00Z") == 1  # past the reader's 730 days
    assert run(venue, "--project-ref", "other") == 1
    assert venue.params == []
