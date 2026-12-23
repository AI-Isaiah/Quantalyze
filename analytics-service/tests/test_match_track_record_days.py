"""311 D-10: the matcher's track-record length is the length of the RECORD.

It used to be ``now() - strategies.start_date``. Nothing fills that column, so every
strategy counted as 0 days: the admin match queue said "Track record 0mo" for a 13-month
record, its track-record sub-score was 0, and the default 180-day minimum excluded every
strategy (which is why every batch said "Eligibility was relaxed to find these").

The length now comes from the return series' own first and last day, the record the same
row's Sharpe is judged on. It is NOT measured to today: a record that ended two years ago
does not keep growing.

An unreadable date still scores against the strategy (0 days), so it is logged with the
strategy id and the value (audit-2026-05-07 #38: never a quiet ranking drift).
"""

from __future__ import annotations

import logging
from typing import Any

import pytest

import routers.match as match_mod
from services.match_engine import score_candidates
from tests.fake_postgrest import FakeDb


def _strategy(sid: str, **over: Any) -> dict[str, Any]:
    return {
        "id": sid,
        "name": f"Strategy {sid}",
        "codename": None,
        "strategy_types": ["systematic"],
        "subtypes": [],
        "supported_exchanges": ["binance"],
        "status": "published",
        "aum": None,
        "max_capacity": None,
        "user_id": "manager-1",
        "start_date": None,
        "is_example": False,
        "asset_class": "crypto",
        **over,
    }


def _analytics(sid: str, first: Any, last: Any, **over: Any) -> dict[str, Any]:
    return {
        "strategy_id": sid,
        "sharpe": 1.0,
        "max_drawdown": -0.15,
        "series_start": first,
        "series_end": last,
        "headline_since": None,
        "record_observations": None,
        **over,
    }


def _load(
    monkeypatch: pytest.MonkeyPatch,
    strategies: list[dict[str, Any]],
    analytics: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    db = FakeDb({"strategies": strategies, "strategy_analytics": analytics})
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)
    by_id: dict[str, dict[str, Any]] = match_mod._load_candidate_universe()["strategies_by_id"]
    return by_id


def test_length_is_the_span_of_the_return_series(monkeypatch: pytest.MonkeyPatch) -> None:
    by_id = _load(
        monkeypatch, [_strategy("s1")], [_analytics("s1", "2024-01-01", "2025-01-31")]
    )
    # 366 days of the leap year 2024 plus 31 days of January, both ends counted.
    assert by_id["s1"]["track_record_days"] == 397


def test_a_typed_in_start_date_is_not_the_record(monkeypatch: pytest.MonkeyPatch) -> None:
    """The hand-entered field can claim any age; the record is what exists."""
    by_id = _load(
        monkeypatch,
        [_strategy("s1", start_date="2001-01-01")],
        [_analytics("s1", "2025-01-01", "2025-03-01")],
    )
    assert by_id["s1"]["track_record_days"] == 60


def test_no_stored_record_counts_as_zero_days(monkeypatch: pytest.MonkeyPatch) -> None:
    by_id = _load(monkeypatch, [_strategy("s1")], [])
    assert by_id["s1"]["track_record_days"] == 0


def test_unreadable_record_date_warns_with_the_id_and_the_value(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):
        by_id = _load(
            monkeypatch,
            [_strategy("bad-one"), _strategy("good-one")],
            [
                _analytics("bad-one", "not-a-real-date", "2025-01-31"),
                _analytics("good-one", "2024-01-01", "2025-01-31"),
            ],
        )
    assert by_id["bad-one"]["track_record_days"] == 0
    warnings = [r.getMessage() for r in caplog.records if "unreadable record dates" in r.getMessage()]
    assert len(warnings) == 1, "exactly the bad row warns"
    assert "bad-one" in warnings[0]
    assert "not-a-real-date" in warnings[0]


def test_thirteen_month_records_pass_the_default_minimum_without_relaxation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Loader to score: the default 180-day minimum no longer excludes everybody."""
    ids = [f"s{i}" for i in range(5)]
    by_id = _load(
        monkeypatch,
        [_strategy(sid) for sid in ids],
        [_analytics(sid, "2024-01-01", "2025-01-31") for sid in ids],
    )
    result = score_candidates("a1", {}, [], {}, {}, list(by_id.values()), {})
    assert result["filter_relaxed"] is False
    first = result["candidates"][0]
    assert first["score_breakdown"]["track_record"] == pytest.approx(397 / 730)
    assert first["score_breakdown"]["raw"]["track_record_days"] == 397


def test_no_reason_calls_a_candidate_high_conviction(monkeypatch: pytest.MonkeyPatch) -> None:
    """A reason states a fact about the record. "High-conviction" was a verdict given on
    Sharpe and length alone, whatever the score, and only stayed silent while every record
    counted as 0 days."""
    by_id = _load(
        monkeypatch,
        [_strategy("s1")],
        [_analytics("s1", "2023-06-01", "2025-01-31", sharpe=1.8, max_drawdown=-0.6)],
    )
    result = score_candidates("a1", {}, [], {}, {}, list(by_id.values()), {})
    reasons = result["candidates"][0]["reasons"]
    assert "Comfortably above the minimum track record we screen for" in reasons
    assert not [r for r in reasons if "conviction" in r.lower()]
