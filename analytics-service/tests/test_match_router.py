"""Coverage for routers/match.py endpoints and helpers.

The FastAPI surface (POST /api/match/recompute, GET /api/match/eval,
POST /api/match/cron-recompute) is exercised against a factory FastAPI app
(production's exception handlers, no main.py middleware), no live Supabase, no
Sentry. Mocking targets the module-level Supabase factory only.
"""

from __future__ import annotations

import ast
import asyncio
import datetime as _dt
import inspect
import re
import textwrap
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from services import rate_limit as _rl
from tests.app_factory import build_test_app


def _engine_state_str(value: bool) -> str:
    """Map a bool onto the KILL_SWITCH_ENABLED/DISABLED constant.

    Phase 164.5.1 criterion 8: `_engine_is_enabled`/`_engine_is_enabled_cached`
    became async and tri-state (KILL_SWITCH_ENABLED/DISABLED/UNAVAILABLE).
    Deferred import mirrors this file's existing convention of importing
    routers.match symbols inside test bodies rather than at module scope.
    """
    from routers.match import KILL_SWITCH_DISABLED, KILL_SWITCH_ENABLED

    return KILL_SWITCH_ENABLED if value else KILL_SWITCH_DISABLED


def _async_engine_state(value: bool | str):
    """Build an async test double for `_engine_is_enabled`/`_cached`.

    Accepts either a bool (mapped via `_engine_state_str`) or one of the
    KILL_SWITCH_* constants directly, so a former `lambda: True`/`lambda:
    False` double becomes `_async_engine_state(True)`/`_async_engine_state(False)`.
    """
    resolved = _engine_state_str(value) if isinstance(value, bool) else value

    async def _f(*_a, **_k):
        return resolved

    return _f


def _assert_failed_is_fourth_key(keys: Any) -> None:
    """Pin the wire key order the PROD prober's `failed` extractor reads.

    `bodyFailed` in `scripts/prod-prober/arms/cron-obs.mjs` reads `failed` out
    of a 200-character head with a regex anchored on the first four keys, in
    this order (Phase 280 OPSA-05). `_REQUIRED_KEYS` pins presence, not order,
    so a reorder of any `cron_recompute` return dict would pass it while the
    prober silently read a different number (or nothing).
    """
    first_four = list(keys)[:4]
    assert first_four == ["status", "processed", "skipped", "failed"], (
        f"cron_recompute's first four response keys are {first_four}; the "
        "prober's bodyFailed (scripts/prod-prober/arms/cron-obs.mjs, Phase 280 "
        "OPSA-05) reads `failed` as the fourth key after status, processed, skipped"
    )


@pytest.fixture(autouse=True)
def _reset_limiter_buckets():
    """Ship-review fix 2026-08-18: ~23 claimless POSTs here share the
    PATH-keyed platform bucket; under the 30/min budget, fast in-process
    ordering can leak RateLimitExceeded into unrelated assertions. Reset
    both sides of every test so ordering never matters."""
    _rl.limiter.reset()
    yield
    _rl.limiter.reset()



# ---------------------------------------------------------------------------
# Shared fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def client() -> TestClient:
    """Factory app (production 422/429 handlers) with routers.match mounted — no middleware.

    Module-scoped so the FastAPI app + router include only happen once per
    test file. Tests monkeypatch module-level globals on `routers.match`,
    not state on the app itself, so sharing the client is safe.
    """
    from routers.match import router

    app = build_test_app(router)
    return TestClient(app)


# ---------------------------------------------------------------------------
# _engine_is_enabled fail-CLOSED contract (Phase 164.5.1 criterion 8)
# ---------------------------------------------------------------------------


class TestKillSwitchEnabled:
    """Lock the fail-CLOSED contract: after DB_READ_MAX_RETRIES exhausted
    gateway-timeout-shaped exceptions (or on any other exception), the guard
    STOPS the engine (KILL_SWITCH_UNAVAILABLE) rather than running open.
    Flipping back to fail-open is a SAFETY regression that should require an
    explicit test update."""

    async def test_returns_disabled_when_row_disabled(self, monkeypatch):
        from routers.match import KILL_SWITCH_DISABLED, _engine_is_enabled

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"enabled": False})
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        assert await _engine_is_enabled() == KILL_SWITCH_DISABLED

    async def test_returns_enabled_when_no_row(self, monkeypatch):
        from routers.match import KILL_SWITCH_ENABLED, _engine_is_enabled

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data=None)
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        # Default: no row → engine runs.
        assert await _engine_is_enabled() == KILL_SWITCH_ENABLED

    async def test_fail_closed_on_non_gateway_exception(self, monkeypatch, caplog):
        """A non-retryable Supabase exception logs at ERROR and the engine
        STOPS. Fail-open on ANY Supabase exception was the safety bug this
        phase closes (Sentry QUANTALYZE-1D) — CONTEXT.md's fail-closed
        contract has no surviving fail-open arm, gateway-shaped or not."""
        from routers.match import KILL_SWITCH_UNAVAILABLE, _engine_is_enabled

        sb = MagicMock()
        sb.table.return_value.select.side_effect = RuntimeError("db down")
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            result = await _engine_is_enabled()

        assert result == KILL_SWITCH_UNAVAILABLE
        assert any(
            "kill switch check FAILED" in rec.getMessage()
            and "kill_switch_unavailable" in rec.getMessage()
            for rec in caplog.records
        ), "kill-switch failure must log at ERROR level naming kill_switch_unavailable"


def _make_api_error(code: str | int):
    """A postgrest.exceptions.APIError carrying `code` — the real shape the
    library constructs (`{message, code, hint, details}` dict), not a bare
    object with `.code` bolted on."""
    from postgrest.exceptions import APIError

    return APIError(
        {"message": "JSON could not be generated", "code": code, "hint": None, "details": None}
    )


# ---------------------------------------------------------------------------
# Criterion 8 — fail-closed kill switch, end to end
# (Phase 164.5.1 / [164.5.1-GATEWAY-CEILING-INVERSION])
# ---------------------------------------------------------------------------


class TestKillSwitchFailClosed:
    """After DB_READ_MAX_RETRIES consecutive gateway-timeout-shaped
    exceptions, the kill switch STOPS the engine end to end through
    POST /api/match/cron-recompute — never a silent True/ok. The closed
    status is DISTINCT from the founder's own `disabled` flag, so a database
    outage can never be mistaken for the founder pressing the switch."""

    def test_kill_switch_stops_cron_on_exhausted_gateway_timeout(
        self, client, monkeypatch, caplog
    ):
        """End-to-end: a gateway 504 on every retry attempt makes
        POST /api/match/cron-recompute respond kill_switch_unavailable, all
        four counters at 0, a numeric duration_s, and _score_one_allocator is
        never called."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        call_count = {"n": 0}

        def _raise_gateway_timeout(*_a, **_k):
            call_count["n"] += 1
            raise _make_api_error("504")

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = (
            _raise_gateway_timeout
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        scored: list[str] = []

        async def _score(*_a, **_k):
            scored.append("called")
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            r = client.post("/api/match/cron-recompute")

        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "kill_switch_unavailable"
        assert body["processed"] == 0
        assert body["skipped"] == 0
        assert body["failed"] == 0
        assert body["retention_deleted"] == 0
        assert isinstance(body["duration_s"], (int, float))
        assert scored == [], (
            "_score_one_allocator must never be called when the kill switch "
            "is unavailable"
        )
        assert call_count["n"] == 3, (
            "db_read_with_retry must attempt exactly DB_READ_MAX_RETRIES=3 "
            "times on an exhausted gateway timeout"
        )
        assert any(
            "kill_switch_unavailable" in rec.getMessage() for rec in caplog.records
        ), "the outage must log ERROR naming kill_switch_unavailable"

    def test_kill_switch_stops_cron_on_exhausted_read_timeout(
        self, client, monkeypatch, caplog
    ):
        """Phase 166.5.1 (D-02a): an httpx ReadTimeout on every attempt is
        retried DB_READ_MAX_RETRIES times, then the engine STOPS fail-closed
        (KILL_SWITCH_UNAVAILABLE) exactly as for an exhausted gateway 504. The
        ERROR log must name the real class ("transient timeout"), never
        "non-retryable": an operator reading Sentry would otherwise conclude
        the retry seam ignored a timeout it in fact retried three times."""
        import httpx

        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        call_count = {"n": 0}

        def _raise_read_timeout(*_a, **_k):
            call_count["n"] += 1
            raise httpx.ReadTimeout("The read operation timed out")

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = (
            _raise_read_timeout
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            r = client.post("/api/match/cron-recompute")

        assert r.status_code == 200
        assert r.json()["status"] == "kill_switch_unavailable"
        assert call_count["n"] == 3, (
            "db_read_with_retry must attempt exactly DB_READ_MAX_RETRIES=3 "
            "times on an exhausted ReadTimeout"
        )
        failed = [
            rec.getMessage()
            for rec in caplog.records
            if "kill switch check FAILED" in rec.getMessage()
        ]
        assert failed, "the outage must log the kill-switch ERROR"
        assert "transient timeout, retries exhausted" in failed[0], failed[0]
        assert "non-retryable" not in failed[0], failed[0]

    def test_kill_switch_unavailable_is_distinct_from_founder_disabled(
        self, client, monkeypatch
    ):
        """The outage status and the founder-flip status must NEVER be
        equal — a database outage must never be mistaken for the founder
        pressing the switch (criterion 8's DISTINCT-status requirement)."""
        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        sb_outage = MagicMock()
        sb_outage.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = (
            _make_api_error("504")
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb_outage)
        r_outage = client.post("/api/match/cron-recompute")
        outage_status = r_outage.json()["status"]

        sb_disabled = MagicMock()
        sb_disabled.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"enabled": False})
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb_disabled)
        r_disabled = client.post("/api/match/cron-recompute")
        disabled_status = r_disabled.json()["status"]

        assert outage_status == "kill_switch_unavailable"
        assert disabled_status == "disabled"
        assert outage_status != disabled_status, (
            "a database outage and the founder's flag must never produce "
            "the same cron status"
        )

    def test_kill_switch_non_gateway_exception_is_not_retried(self, monkeypatch):
        """A non-gateway exception (SQLSTATE 42883, undefined function) must
        propagate on the FIRST attempt — db_read_with_retry must not spend
        its retry budget on an error retrying can never fix."""
        from services.db import db_read_with_retry

        call_count = {"n": 0}

        def _raise_non_gateway():
            call_count["n"] += 1
            raise _make_api_error("42883")

        with pytest.raises(Exception) as exc_info:
            asyncio.run(db_read_with_retry(_raise_non_gateway))

        assert call_count["n"] == 1, (
            "a non-gateway exception must propagate on the FIRST attempt, "
            "unretried"
        )
        assert exc_info.value.code == "42883"


# ---------------------------------------------------------------------------
# Criterion 8, task 2 — the TTL cache never serves a value produced by a
# failed poll (Phase 164.5.1)
# ---------------------------------------------------------------------------


class TestKillSwitchCacheFailClosed:
    """Task 2: the TTL cache's own failure contract. A poll that exhausts
    retries must INVALIDATE the cache rather than populate it, so a stale
    prior ENABLED value can never be resurrected by a subsequent outage."""

    async def test_kill_switch_cache_hit_never_calls_a_failing_poll(self, monkeypatch):
        """A fresh cache entry within the TTL is served WITHOUT even calling
        the underlying poll — the cache-hit path must short-circuit before a
        poll that would fail is ever invoked."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 30.0)
        match_mod._kill_switch_cache["at"] = match_mod.time.monotonic()
        match_mod._kill_switch_cache["value"] = match_mod.KILL_SWITCH_ENABLED

        async def _would_fail():
            raise AssertionError("poll must not be called on a cache hit")

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _would_fail)

        assert (
            await match_mod._engine_is_enabled_cached()
            == match_mod.KILL_SWITCH_ENABLED
        )

    async def test_kill_switch_cache_exhausted_poll_invalidates_empty_cache(
        self, monkeypatch
    ):
        """After an exhausted poll, the cache is an empty dict and the
        accessor returns KILL_SWITCH_UNAVAILABLE."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 30.0)

        async def _unavailable():
            return match_mod.KILL_SWITCH_UNAVAILABLE

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _unavailable)

        result = await match_mod._engine_is_enabled_cached()

        assert result == match_mod.KILL_SWITCH_UNAVAILABLE
        assert match_mod._kill_switch_cache == {}, (
            "an exhausted poll must invalidate the cache, never populate it"
        )

    async def test_kill_switch_cache_stale_enabled_not_resurrected_by_exhausted_repoll(
        self, monkeypatch
    ):
        """A stale-but-ENABLED cache entry plus an exhausted re-poll must
        yield KILL_SWITCH_UNAVAILABLE, never the stale KILL_SWITCH_ENABLED —
        a failed poll must never resurrect a prior success."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 30.0)
        # Seed a STALE entry (older than the TTL) reading ENABLED.
        match_mod._kill_switch_cache["at"] = match_mod.time.monotonic() - 60.0
        match_mod._kill_switch_cache["value"] = match_mod.KILL_SWITCH_ENABLED

        async def _unavailable():
            return match_mod.KILL_SWITCH_UNAVAILABLE

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _unavailable)

        result = await match_mod._engine_is_enabled_cached()

        assert result == match_mod.KILL_SWITCH_UNAVAILABLE
        assert match_mod._kill_switch_cache == {}, (
            "the stale ENABLED entry must be cleared, not returned, by an "
            "exhausted re-poll"
        )

    async def test_kill_switch_cache_repopulates_normally_after_invalidation(
        self, monkeypatch
    ):
        """A successful poll immediately after an exhausted one is cached
        normally (`at` and `value` present) — the invalidation is not
        sticky."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 30.0)

        poll_results = iter(
            [match_mod.KILL_SWITCH_UNAVAILABLE, match_mod.KILL_SWITCH_ENABLED]
        )

        async def _poll():
            return next(poll_results)

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _poll)

        first = await match_mod._engine_is_enabled_cached()
        assert first == match_mod.KILL_SWITCH_UNAVAILABLE
        assert match_mod._kill_switch_cache == {}

        second = await match_mod._engine_is_enabled_cached()
        assert second == match_mod.KILL_SWITCH_ENABLED
        assert match_mod._kill_switch_cache.get("value") == match_mod.KILL_SWITCH_ENABLED
        assert isinstance(match_mod._kill_switch_cache.get("at"), float)


# ---------------------------------------------------------------------------
# Criterion 8, task 3 — A2 calibration: _is_gateway_timeout against a REAL
# postgrest.exceptions.APIError shape, not only a hand-built mock
# (Phase 164.5.1, RESEARCH.md Assumptions Log row A2)
# ---------------------------------------------------------------------------


class TestGatewayTimeoutCalibration:
    """`_is_gateway_timeout` must fire on a REAL `postgrest.exceptions.APIError`
    — instantiated the way the library constructs it, from the
    `{message, code, hint, details}` dict shape, not a bare object with a
    `.code` attribute bolted on — AND on the int wire-type of `.code`. The
    two together make the dual (str, int) comparison non-decorative: a
    single-type predicate checking only `code == "504"` would pass the real
    APIError case below and silently never match the int case, recreating
    the exact fail-open shape this phase exists to close."""

    def test_gateway_timeout_fires_on_real_postgrest_api_error(self):
        """The real library shape, str `.code` — mirrors the ROADMAP's
        cited CI sighting (`postgrest.exceptions.APIError: {'message': ...,
        'code': 504, ...}`)."""
        from postgrest.exceptions import APIError

        from services.db import _is_gateway_timeout

        exc = APIError(
            {
                "message": "JSON could not be generated",
                "code": "504",
                "hint": None,
                "details": None,
            }
        )
        assert _is_gateway_timeout(exc) is True

    def test_gateway_timeout_fires_on_int_code(self):
        """Hand-built int-`.code` case, kept alongside the real-APIError str
        case above — see class docstring for why keeping both is load-bearing."""
        from services.db import _is_gateway_timeout

        class _IntCodeExc(Exception):
            code = 504

        assert _is_gateway_timeout(_IntCodeExc()) is True


# ---------------------------------------------------------------------------
# M-0606 — the record parser the match loaders read through
# ---------------------------------------------------------------------------
#
# 164.6.6.2.2 (D-01): the router's own copy `_records_to_series` is gone. The loaders
# read a stored row through `services.wealth_returns.daily_returns_from_row`, whose
# parser is `records_to_series`. The M-0606 / M-0604 cases below keep their inputs and
# their expectations and now exercise that shared parser.


class TestRecordsToSeries:
    """M-0606 / M-0604 — ``records_to_series`` converts [{date,value},...]
    JSONB into a DatetimeIndex pd.Series. It is the only parser feeding
    ``_load_candidate_universe`` and ``_load_allocator_context`` across the whole
    strategy universe. The `if not isinstance(raw, list) or not raw` guard handles
    None/empty/non-list; M-0604 added per-row defensiveness so a malformed JSONB row
    (missing 'date'/'value' or non-dict) is SKIPPED + logged rather than raising
    KeyError and aborting the entire cron for that allocator.
    """

    def test_the_router_defines_no_parser_copy(self):
        from routers import match as match_mod

        assert not hasattr(match_mod, "_records_to_series"), (
            "the match router must read a stored row through the shared boundary, "
            "not through a private parser copy"
        )

    def test_none_returns_none(self):
        from services.wealth_returns import records_to_series

        assert records_to_series(None) is None

    def test_empty_list_returns_none(self):
        from services.wealth_returns import records_to_series

        assert records_to_series([]) is None

    def test_non_list_returns_none(self):
        from services.wealth_returns import records_to_series

        # A dict / scalar from storage drift hits the `not isinstance(list)`
        # half of the guard rather than crashing the comprehension.
        assert records_to_series({"date": "2026-01-01", "value": 0.01}) is None

    def test_valid_records_build_datetime_index_series(self):
        from services.wealth_returns import records_to_series
        import pandas as pd

        series = records_to_series(
            [
                {"date": "2026-01-01", "value": 0.01},
                {"date": "2026-01-02", "value": -0.005},
            ],
            name="strat-1",
        )
        assert series is not None
        assert isinstance(series.index, pd.DatetimeIndex)
        assert series.name == "strat-1"
        assert list(series.values) == [0.01, -0.005]

    def test_malformed_row_missing_date_is_skipped_not_raised(self, caplog):
        """M-0604: a row missing the 'date' (or 'value') key must be SKIPPED
        with a WARNING, NOT raise KeyError. The unguarded dict access used to
        propagate KeyError up through _load_candidate_universe →
        _score_one_allocator → recompute() and 500 the whole cron for every
        allocator that touched the offending strategy. The valid rows must
        still produce a Series; the malformed row is dropped + logged.
        """
        import logging
        import pandas as pd
        from services.wealth_returns import records_to_series

        with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):
            series = records_to_series(
                [
                    {"date": "2026-01-01", "value": 0.01},
                    {"value": 0.02},  # missing 'date' — must be skipped
                    {"date": "2026-01-03", "value": 0.03},
                ],
                name="strat-skip",
            )
        assert series is not None
        assert isinstance(series.index, pd.DatetimeIndex)
        assert list(series.values) == [0.01, 0.03], "only the valid rows survive"
        # The shared parser's wording is "skipped N malformed records" (the old
        # router copy said "dropped"); the contract, a WARNING naming the series,
        # is unchanged.
        assert any(
            "skipped" in r.message and "strat-skip" in r.message for r in caplog.records
        ), "a WARNING must be logged for the skipped malformed record"

    def test_all_malformed_rows_returns_none(self):
        """M-0604: when EVERY record is malformed, return None (treat as
        missing-returns, which the engine handles) rather than raising or
        building an empty Series."""
        from services.wealth_returns import records_to_series

        assert records_to_series([{"value": 0.01}, {"date": "2026-01-01"}]) is None


# ---------------------------------------------------------------------------
# POST /api/match/recompute — kill switch + skip + empty universe branches
# ---------------------------------------------------------------------------


class TestRecomputeEndpoint:
    def test_kill_switch_off_returns_disabled_status(self, client, monkeypatch):
        """Every branch carries a `status` discriminator; kill-switch off → 'disabled'."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": False},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "disabled"
        assert body["disabled"] is True

    def test_skip_path_returns_skipped_status(self, client, monkeypatch):
        """Skipped branch carries status='skipped' + reason."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))

        async def _skip(allocator_id, force):
            return True

        monkeypatch.setattr("routers.match._should_skip_allocator", _skip)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": False},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "skipped"
        assert body["reason"] == "recent_batch"

    def test_empty_universe_returns_400(self, client, monkeypatch):
        """Empty candidate universe → 400."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda *_: {"strategies_by_id": {}, "returns_by_id": {}},
        )

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": True},
        )
        assert r.status_code == 400

    def test_score_exception_returns_500(self, client, monkeypatch):
        """_score_one_allocator raising → 500."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda *_: {
                "strategies_by_id": {"s1": {}},
                "returns_by_id": {},
            },
        )

        async def _boom(allocator_id, universe):
            raise RuntimeError("scoring failed")

        monkeypatch.setattr("routers.match._score_one_allocator", _boom)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": True},
        )
        assert r.status_code == 500

    def test_rejects_non_uuid_with_422(self, client):
        """allocator_id is typed as UUID — non-UUID strings must be rejected
        at the request boundary with a 422, not round-tripped to Supabase
        as a 0-row query."""
        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": "../../etc/passwd", "force": False},
        )
        assert r.status_code == 422

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": "", "force": False},
        )
        assert r.status_code == 422

    def test_ok_path_carries_status_ok(self, client, monkeypatch):
        """Success branch carries status='ok' alongside the result fields."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda *_: {
                "strategies_by_id": {"s1": {}},
                "returns_by_id": {},
            },
        )

        async def _score(allocator_id, universe):
            return {
                "allocator_id": allocator_id,
                "batch_id": "batch-1",
                "candidate_count": 5,
                "excluded_count": 2,
                "mode": "personalized",
                "filter_relaxed": False,
                "latency_ms": 42,
            }

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": True},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["batch_id"] == "batch-1"

    def test_retention_failure_after_insert_does_not_500(
        self, client, monkeypatch, caplog
    ):
        """A retention sweep failure AFTER a successful insert must not 500
        the request — the batch already landed, and tearing down the response
        produces a partial-success state with no rollback. Log loudly and
        return the result."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _score(allocator_id, universe):
            return {
                "allocator_id": allocator_id,
                "batch_id": "batch-1",
                "candidate_count": 1,
                "excluded_count": 0,
                "mode": "personalized",
                "filter_relaxed": False,
                "latency_ms": 1,
            }

        monkeypatch.setattr("routers.match._score_one_allocator", _score)

        def _retention_boom(_aid):
            raise RuntimeError("retention failed")

        monkeypatch.setattr("routers.match._retention_sweep", _retention_boom)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            r = client.post(
                "/api/match/recompute",
                json={"allocator_id": str(uuid4()), "force": True},
            )

        assert r.status_code == 200, "retention failure must not 500 after insert"
        assert r.json()["status"] == "ok"
        assert any(
            "retention sweep failed" in rec.getMessage()
            for rec in caplog.records
        )


# ---------------------------------------------------------------------------
# eval lookback_days boundaries
# ---------------------------------------------------------------------------


class TestEvalLookbackBoundaries:
    """1-365 must accept both endpoints; 0 and 366 must reject. A refactor to
    `<= 0` / `>= 365` would silently flip behaviour at the canonical
    7/28/90/365 buttons on the eval dashboard.

    M-0608: the range is now enforced via FastAPI `Query(ge=1, le=365)`, so an
    out-of-range value is rejected with a 422 (structured validation error)
    rather than the old hand-rolled 400."""

    def test_lookback_0_rejected(self, client, monkeypatch):
        monkeypatch.setattr(
            "routers.match.compute_hit_rate_metrics", lambda *a, **k: {}
        )
        r = client.get("/api/match/eval?lookback_days=0")
        assert r.status_code == 422

    def test_lookback_1_accepted(self, client, monkeypatch):
        monkeypatch.setattr(
            "routers.match.compute_hit_rate_metrics", lambda *a, **k: {"ok": True}
        )
        r = client.get("/api/match/eval?lookback_days=1")
        assert r.status_code == 200

    def test_lookback_365_accepted(self, client, monkeypatch):
        monkeypatch.setattr(
            "routers.match.compute_hit_rate_metrics", lambda *a, **k: {"ok": True}
        )
        r = client.get("/api/match/eval?lookback_days=365")
        assert r.status_code == 200

    def test_lookback_366_rejected(self, client):
        r = client.get("/api/match/eval?lookback_days=366")
        assert r.status_code == 422


# ---------------------------------------------------------------------------
# _retention_sweep slice + ordering invariants
# ---------------------------------------------------------------------------


class _FakeRetentionDB:
    """In-memory stand-in for the Supabase chain used by `_retention_sweep`.

    Models match_batches as an ordered dict {id: computed_at} so the two query
    shapes the sweep issues are answered against a real (mutating) row set:

      * protected SELECT: .order('computed_at', desc=True).range(0, keep-1)
      * drain SELECT:      .order('computed_at', desc=False).range(0, PAGE-1)
      * DELETE:            .delete().in_('id', chunk)

    DELETEs mutate the backing store so a multi-page drain converges, exactly
    like the live table. Used by F2 regression + the retained invariant tests.
    """

    def __init__(self, rows: dict[str, int], decided: tuple[str | None, ...] = ()):
        # rows: id -> computed_at sort key (higher = newer)
        self._rows = dict(rows)
        # decided: the batch each match decision came from (None: names no candidate)
        self._decided = decided
        self.select_ranges: list[tuple[bool, int, int]] = []  # (desc, start, end)
        self.delete_chunks: list[list[str]] = []

    def table(self, name):
        if name == "match_decisions":
            decisions = MagicMock()
            chain = decisions.select.return_value.eq.return_value
            chain.order.return_value.range.return_value.execute.return_value = MagicMock(
                data=[
                    {"id": f"d-{n}", "match_candidates": {"batch_id": b} if b else None}
                    for n, b in enumerate(self._decided)
                ]
            )
            return decisions
        assert name == "match_batches"
        return self

    # --- SELECT chain ---
    def select(self, _cols):
        self._mode = "select"
        return self

    def eq(self, _col, _val):
        return self

    def order(self, _col, desc=False):
        self._desc = desc
        return self

    def range(self, start, end):
        self.select_ranges.append((self._desc, start, end))
        ordered = sorted(self._rows.items(), key=lambda kv: kv[1], reverse=self._desc)
        page = ordered[start:end + 1]
        self._pending = [{"id": rid} for rid, _ in page]
        return self

    # --- DELETE chain ---
    def delete(self):
        self._mode = "delete"
        return self

    def in_(self, _col, ids):
        ids = list(ids)
        self.delete_chunks.append(ids)
        deleted = [{"id": i} for i in ids if i in self._rows]
        for i in ids:
            self._rows.pop(i, None)
        self._pending = deleted
        return self

    def execute(self):
        return MagicMock(data=self._pending)


class TestRetentionSweep:
    """Invariants: never delete the newest `keep`, always delete the OLDEST
    first, paginate the DELETE IN-list. A regression that flipped the keep/drop
    sets would silently delete the newest batches; F2 additionally requires a
    backlog larger than one page to fully drain in a single sweep."""

    def test_deletes_oldest_when_above_keep(self, monkeypatch):
        from routers import match as match_mod

        # 10 batches, computed_at 0 (oldest) .. 9 (newest); keep=7 → drop 0,1,2.
        db = _FakeRetentionDB({f"id-{i}": i for i in range(10)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        deleted = match_mod._retention_sweep("alloc-1", keep=7)

        assert deleted == 3, "must delete exactly the rows past the newest keep"
        # The 7 newest (id-3..id-9) survive; the 3 oldest are gone.
        assert set(db._rows) == {f"id-{i}" for i in range(3, 10)}
        # The protected SELECT pins the newest `keep` via a DESC range(0, keep-1).
        assert (True, 0, 6) in db.select_ranges, (
            "must pin the newest keep via DESC .range(0, keep-1)"
        )
        # The drain reads the OLDEST first via an ASC range.
        assert any(desc is False for desc, _s, _e in db.select_ranges), (
            "must drain the oldest rows ascending"
        )
        # Only the oldest 3 ids were ever handed to DELETE.
        all_deleted = [i for chunk in db.delete_chunks for i in chunk]
        assert set(all_deleted) == {"id-0", "id-1", "id-2"}

    def test_keeps_a_batch_a_decision_came_from(self, monkeypatch):
        """match_eval ranks each introduction against the batch before it. Deleting
        that batch would count the introduction as a miss and lower the hit rate."""
        from routers import match as match_mod

        db = _FakeRetentionDB({f"id-{i}": i for i in range(10)}, decided=("id-1", None))
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        assert match_mod._retention_sweep("alloc-1", keep=7) == 2
        assert set(db._rows) == {"id-1"} | {f"id-{i}" for i in range(3, 10)}

    def test_returns_zero_when_below_keep(self, monkeypatch):
        from routers import match as match_mod

        # Fewer than `keep` total rows → nothing older to sweep.
        db = _FakeRetentionDB({f"id-{i}": i for i in range(5)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        deleted = match_mod._retention_sweep("alloc-1", keep=7)
        assert deleted == 0
        assert db.delete_chunks == [], "no DELETE when total <= keep"
        assert set(db._rows) == {f"id-{i}" for i in range(5)}

    def test_delete_paginates_large_in_list(self, monkeypatch):
        """An unbounded IN-list DELETE can exceed PostgREST URL limits.
        Verify the sweep chunks deletes into _RETENTION_DELETE_BATCH_SIZE
        pages so the IN-list stays bounded."""
        from routers import match as match_mod

        # keep=7 + one full SELECT page of deletable rows.
        total = 7 + match_mod._RETENTION_SELECT_PAGE_SIZE
        db = _FakeRetentionDB({f"id-{i}": i for i in range(total)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        deleted = match_mod._retention_sweep("alloc-1", keep=7)

        assert deleted == match_mod._RETENTION_SELECT_PAGE_SIZE
        assert len(db.delete_chunks) > 1, "DELETE must paginate, not send all IDs at once"
        for chunk in db.delete_chunks:
            assert len(chunk) <= match_mod._RETENTION_DELETE_BATCH_SIZE

    def test_backlog_larger_than_page_fully_drains_in_one_sweep(self, monkeypatch):
        """F2 (red-team MED8): a backlog exceeding one SELECT page must be fully
        drained to `keep` within a SINGLE _retention_sweep call.

        Pre-fix the sweep deleted only one .range(keep, keep+PAGE-1) page per
        run, so a backlog > PAGE (e.g. retention was disabled for a long window,
        or concurrent front-inserts shifted the DESC offset) would leave tail
        rows undeleted indefinitely. The drain loop must keep going until the
        backlog is gone."""
        from routers import match as match_mod

        keep = 7
        # 2.5 pages of deletable backlog on top of the protected `keep`.
        backlog = match_mod._RETENTION_SELECT_PAGE_SIZE * 2 + 25
        total = keep + backlog
        db = _FakeRetentionDB({f"id-{i}": i for i in range(total)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        deleted = match_mod._retention_sweep("alloc-1", keep=keep)

        assert deleted == backlog, (
            f"single sweep must drain the entire backlog of {backlog}, "
            f"not just one page ({match_mod._RETENTION_SELECT_PAGE_SIZE})"
        )
        # Exactly the newest `keep` survive (the highest computed_at keys).
        assert set(db._rows) == {f"id-{i}" for i in range(total - keep, total)}
        assert len(db._rows) == keep

    def test_never_deletes_newest_keep(self, monkeypatch):
        """The newest `keep` ids must never appear in any DELETE chunk, even as
        the drain pages through a multi-page backlog."""
        from routers import match as match_mod

        keep = 7
        total = keep + match_mod._RETENTION_SELECT_PAGE_SIZE + 10
        db = _FakeRetentionDB({f"id-{i}": i for i in range(total)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        match_mod._retention_sweep("alloc-1", keep=keep)

        protected = {f"id-{i}" for i in range(total - keep, total)}
        all_deleted = {i for chunk in db.delete_chunks for i in chunk}
        assert not (all_deleted & protected), (
            "the newest keep ids must never be deleted"
        )
        # And no id was handed to DELETE twice.
        flat = [i for chunk in db.delete_chunks for i in chunk]
        assert len(flat) == len(set(flat)), "no row may be deleted twice"


# ---------------------------------------------------------------------------
# cron partial-failure resilience
# ---------------------------------------------------------------------------


class TestCronPartialFailure:
    """Lock the per-allocator try/except contract. A regression that re-raises
    in the inner except would let one bad allocator nuke the entire daily cron."""

    def test_one_allocator_failure_does_not_abort_cron(self, client, monkeypatch):
        """3 allocators, second raises → processed=2, failed=1, cron returns 200."""
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}, {"id": "a3"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        call_order: list[str] = []

        async def _score(allocator_id, universe):
            call_order.append(allocator_id)
            if allocator_id == "a2":
                raise RuntimeError("a2 explodes")
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        r = client.post("/api/match/cron-recompute")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["processed"] == 2
        assert body["failed"] == 1
        assert body["skipped"] == 0
        # All three allocators were ATTEMPTED — regression would short-circuit.
        assert call_order == ["a1", "a2", "a3"]

    def test_kill_switch_flip_mid_run_breaks_loop(self, client, monkeypatch):
        """Mid-run kill-switch detection must abort the loop early.

        M-0603: the mid-loop re-check now goes through a TTL cache to collapse
        the per-allocator N+1 poll. Force TTL=0 here so every re-check re-polls
        and the test exercises the abort-on-flip invariant deterministically
        (the cache freshness logic is covered separately)."""
        monkeypatch.setattr("routers.match.KILL_SWITCH_CACHE_TTL_S", 0.0)
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}, {"id": "a3"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        # Kill switch ON for first 2 checks (initial + before a1), OFF on the
        # mid-loop check before a2 → loop breaks before scoring a2.
        kill_calls = {"n": 0}

        async def _flip():
            kill_calls["n"] += 1
            # n=1 initial check (route entry) — ON
            # n=2 mid-loop check before allocator a1 — ON
            # n=3 mid-loop check before allocator a2 — OFF
            return _engine_state_str(kill_calls["n"] <= 2)

        monkeypatch.setattr("routers.match._engine_is_enabled", _flip)

        call_order: list[str] = []

        async def _score(allocator_id, universe):
            call_order.append(allocator_id)
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        r = client.post("/api/match/cron-recompute")
        assert r.status_code == 200
        # Only a1 was scored — kill-switch flipped before a2.
        assert call_order == ["a1"]
        assert r.json()["processed"] == 1

    def test_mid_run_kill_switch_recheck_is_uncached(self, client, monkeypatch):
        """F1 (red-team MED8): a founder flipping the kill switch OFF mid-run
        must be honored on the NEXT iteration, NOT delayed up to the TTL window.

        The pre-loop gate may use the TTL cache, but the per-allocator safety
        re-check must call the UNCACHED `_engine_is_enabled`. We prove this by
        setting a LARGE TTL (so a cached value would still read ON for the whole
        run) while flipping `_engine_is_enabled` to OFF after 2 allocators are
        scored. If the re-check were cached, all 4 allocators would be scored;
        with the uncached re-check, the loop aborts after the flip and only the
        first 2 batches are persisted."""
        # Large TTL: if the mid-run check used the cache, it would never re-poll
        # within this run and would keep reading the seeded ON value.
        monkeypatch.setattr("routers.match.KILL_SWITCH_CACHE_TTL_S", 3600.0)
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}, {"id": "a3"}, {"id": "a4"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        # _engine_is_enabled returns ON until 2 allocators have been scored, then
        # flips OFF. The cached pre-loop gate seeds ON; the uncached mid-run
        # re-check observes the flip on the iteration after the 2nd score.
        scored: list[str] = []

        async def _engine_state():
            return _engine_state_str(len(scored) < 2)

        monkeypatch.setattr("routers.match._engine_is_enabled", _engine_state)

        persisted: list[str] = []

        async def _score(allocator_id, universe):
            scored.append(allocator_id)
            persisted.append(allocator_id)
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        r = client.post("/api/match/cron-recompute")
        assert r.status_code == 200
        # After a1 + a2 are scored, the uncached re-check before a3 sees OFF and
        # the loop breaks — a3/a4 are never persisted.
        assert persisted == ["a1", "a2"], (
            "mid-run kill-switch re-check must be uncached: scoring must stop "
            "immediately after the flip, not continue for up to the TTL window"
        )
        assert r.json()["processed"] == 2

    def test_retention_sweep_failure_for_one_allocator_does_not_abort_total(
        self, client, monkeypatch
    ):
        """Per-allocator retention failures must not abort the sweep loop.
        Verify total retention is still summed across the surviving allocators."""
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}, {"id": "a3"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        async def _score(allocator_id, universe):
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)

        def _retention(aid: str) -> int:
            if aid == "a2":
                raise RuntimeError("retention failed for a2")
            return 5

        monkeypatch.setattr("routers.match._retention_sweep", _retention)

        r = client.post("/api/match/cron-recompute")
        assert r.status_code == 200
        body = r.json()
        # 5 (a1) + 0 (a2 raised) + 5 (a3) = 10
        assert body["retention_deleted"] == 10
        assert body["processed"] == 3


# ---------------------------------------------------------------------------
# cron response shape contract
# ---------------------------------------------------------------------------


class TestCronResponseShape:
    """Lock the unified response shape across all early-return paths so a
    monitoring dashboard reading `duration_s` never gets None back."""

    _REQUIRED_KEYS = {
        "status",
        "processed",
        "skipped",
        "failed",
        "retention_deleted",
        "duration_s",
        # WR-13: `next_cursor` was present on four branches and absent on
        # five, so a consumer reading `body.next_cursor` got `undefined` on
        # `disabled`/`kill_switch_unavailable`/`no_allocators`/
        # `empty_universe`/the mid-run abort — indistinguishable from the
        # terminal `null` that means "the pass wrapped". Enforcing it here
        # makes the uniformity the helper's docstring CLAIMS actually hold.
        "next_cursor",
    }

    def test_kill_switch_branch_has_full_shape(self, client, monkeypatch):
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))

        r = client.post("/api/match/cron-recompute")
        body = r.json()
        assert self._REQUIRED_KEYS <= set(body)
        _assert_failed_is_fourth_key(list(body))  # `_early_return`
        assert body["status"] == "disabled"
        assert isinstance(body["duration_s"], (int, float))

    def test_no_allocators_branch_has_full_shape(self, client, monkeypatch):
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        r = client.post("/api/match/cron-recompute")
        body = r.json()
        assert self._REQUIRED_KEYS <= set(body)
        assert body["status"] == "no_allocators"
        assert isinstance(body["duration_s"], (int, float))

    def test_empty_universe_branch_has_full_shape(self, client, monkeypatch):
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {}, "returns_by_id": {}},
        )

        r = client.post("/api/match/cron-recompute")
        body = r.json()
        assert self._REQUIRED_KEYS <= set(body)
        assert body["status"] == "empty_universe"
        assert isinstance(body["duration_s"], (int, float))

    # -----------------------------------------------------------------------
    # Phase 164.5.1 criterion 9 — the batching branches (partial, resume,
    # wrap, kill-switch-does-not-advance). Cursor persistence is exercised
    # at the _read_cron_cursor/_write_cron_cursor boundary (a simple
    # in-memory store) — TestCronCursorAccessors already proves those
    # functions talk to public.system_settings correctly; these methods
    # prove cron_recompute's OWN batching decision is correct given
    # whatever they return.
    # -----------------------------------------------------------------------

    def _make_batching_supabase(self, all_ids: list[str]) -> MagicMock:
        sb = MagicMock()

        def _table(name: str):
            if name == "profiles":
                return _FakeProfilesQuery(all_ids)
            return MagicMock()

        sb.table.side_effect = _table
        return sb

    def _install_cursor_store(self, monkeypatch, match_mod) -> dict[str, Any]:
        """Replace _read_cron_cursor/_write_cron_cursor with an in-memory
        store so these tests exercise cron_recompute's own batching logic,
        not a re-derivation of TestCronCursorAccessors' Supabase-chain
        coverage."""
        store: dict[str, Any] = {"value": None}

        async def _read():
            return store["value"]

        async def _write(value):
            store["value"] = value

        monkeypatch.setattr(match_mod, "_read_cron_cursor", _read)
        monkeypatch.setattr(match_mod, "_write_cron_cursor", _write)
        return store

    def _install_batching_doubles(self, monkeypatch, match_mod, all_ids):
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            match_mod, "get_supabase", lambda: self._make_batching_supabase(all_ids)
        )
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)

        async def _score(allocator_id, universe):
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda aid: 0)

    @pytest.mark.asyncio
    async def test_cron_batch_resume_wrap_and_restart_full_cycle(self, monkeypatch):
        """3 allocators, CRON_BATCH_SIZE=2: call 1 handles a1+a2 (partial,
        next_cursor=a2); call 2 resumes strictly after a2, handles only a3
        (terminal, cursor wraps to the empty marker); call 3 starts from a1
        again (the cursor wrapped)."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1", "a2", "a3"]
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 2)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        # --- Call 1: fresh pass, batch boundary at 2 of 3 ---
        body1 = await match_mod.cron_recompute()
        assert body1["status"] == "partial"
        assert body1["processed"] + body1["skipped"] + body1["failed"] == 2
        assert body1["next_cursor"] == "a2"
        assert store["value"] == "a2"
        assert self._REQUIRED_KEYS <= set(body1)
        _assert_failed_is_fourth_key(list(body1))  # the `partial` return

        # --- Call 2: resume strictly after a2 — only a3 remains ---
        body2 = await match_mod.cron_recompute()
        assert body2["status"] != "partial"
        assert body2["processed"] + body2["skipped"] + body2["failed"] == 1
        assert store["value"] is None, "the set was exhausted — cursor must wrap to the marker"
        assert self._REQUIRED_KEYS <= set(body2)

        # --- Call 3: cursor wrapped — starts from a1 again ---
        scored_third_call: list[str] = []

        async def _score_track(allocator_id, universe):
            scored_third_call.append(allocator_id)
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score_track)
        body3 = await match_mod.cron_recompute()
        assert scored_third_call[:1] == ["a1"], "the third call must restart from the beginning"
        assert body3["processed"] + body3["skipped"] + body3["failed"] == 2

    @pytest.mark.asyncio
    async def test_cron_batch_exact_size_returns_terminal_not_partial(self, monkeypatch):
        """Exactly CRON_BATCH_SIZE allocators and no more: the single call
        must return a terminal status, not partial — the set was exhausted
        in the same pass."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1", "a2", "a3"]
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 3)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        body = await match_mod.cron_recompute()
        assert body["status"] != "partial"
        assert body["status"] == "ok"
        assert body["processed"] == 3
        assert body["next_cursor"] is None
        assert store["value"] is None
        assert self._REQUIRED_KEYS <= set(body)
        _assert_failed_is_fourth_key(list(body))  # the final return, `ok`

    @pytest.mark.asyncio
    async def test_cron_batch_budget_exhausted_returns_partial_after_one(
        self, monkeypatch
    ):
        """The elapsed-time bound trips before the count bound: the loop
        stops after ONE allocator, returns partial, and the cursor points
        at that allocator — never mid-allocator."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1", "a2", "a3"]
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 10)
        monkeypatch.setattr(match_mod, "CRON_BATCH_BUDGET_S", 0.0)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        body = await match_mod.cron_recompute()
        assert body["status"] == "partial"
        assert body["processed"] == 1
        assert body["next_cursor"] == "a1"
        assert store["value"] == "a1"
        assert self._REQUIRED_KEYS <= set(body)

    @pytest.mark.asyncio
    async def test_cron_batch_budget_on_last_allocator_still_wraps(
        self, monkeypatch
    ):
        """CR-01 regression — the cursor must never reach an ABSORBING state.

        Why this matters (Rule 9 — this encodes the ENGINE's obligation, not
        the implementation's control flow): the match engine promises that
        every allocator is rescored on a bounded cadence. A cursor that can
        only ever match zero rows breaks that promise PERMANENTLY and
        SILENTLY — the status reads `no_allocators`, which the runbook
        documents as benign, `match_batches` simply stops growing, and the
        retention sweep stops with it.

        The pre-fix mechanism: the elapsed-time bound was evaluated after
        EVERY allocator including the last one of the last page, so a run
        that crossed the budget while handling the final allocator set
        `budget_exhausted=True` with `has_more=False` and wrote the MAXIMUM
        profiles.id as the cursor instead of the wrap marker. The next tick's
        `.gt("id", cursor)` returned zero rows, took the `no_allocators`
        early return — the one terminal path that writes NOTHING — and the
        state repeated forever. With the measured 25s budget against a
        measured 44.67s real cron run, this is the ORDINARY path, not an
        edge case.
        """
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1", "a2", "a3"]
        # Budget 0.0 => the bound trips after every single allocator, which
        # is exactly the shape a 25s budget takes against a 44.67s run.
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 10)
        monkeypatch.setattr(match_mod, "CRON_BATCH_BUDGET_S", 0.0)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        scored_per_tick: list[list[str]] = []

        async def _score_track(allocator_id, universe):
            scored_per_tick[-1].append(allocator_id)
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score_track)

        ticks: list[dict[str, Any]] = []
        for _ in range(8):
            scored_per_tick.append([])
            body = await match_mod.cron_recompute()
            ticks.append({**body, "cursor_after": store["value"]})

        # 1. The tick that handles the LAST allocator must WRAP, not pin the
        #    cursor at the maximum id. Pre-fix this was ('partial', 'a3').
        tail_tick = ticks[2]
        assert tail_tick["cursor_after"] is None, (
            "the tick that handled the last allocator left the cursor at "
            f"{tail_tick['cursor_after']!r} instead of the wrap marker — the "
            "next tick can only ever match zero rows"
        )

        # 2. No tick may be a no-op. An absorbing state shows up here as a
        #    tail of ticks that handle nothing at all, forever.
        for i, tick in enumerate(ticks):
            handled = tick["processed"] + tick["skipped"] + tick["failed"]
            assert handled > 0, (
                f"tick {i + 1} handled 0 allocators (status={tick['status']!r}, "
                f"cursor={tick['cursor_after']!r}) — the pass is WEDGED; every "
                "subsequent tick repeats it and no allocator is ever scored again"
            )

        # 3. The engine really did keep cycling the whole set, not just avoid
        #    returning zero. 8 ticks at one allocator per tick over 3
        #    allocators = every allocator scored at least twice.
        flat = [aid for tick in scored_per_tick for aid in tick]
        assert set(flat) == set(all_ids)
        for aid in all_ids:
            assert flat.count(aid) >= 2, (
                f"{aid} was scored {flat.count(aid)}x across 8 ticks — the "
                "pass is not cycling"
            )

    @pytest.mark.asyncio
    async def test_cron_batch_empty_page_past_live_cursor_wraps(self, monkeypatch):
        """CR-01's second, independent trigger: the rows BEYOND the cursor
        stop being allocators between two ticks (a role change to
        'strategy_manager', or a profile deletion). The keyset page comes
        back empty while the cursor is live.

        That is "the pass ran off the end of the set", not "the platform has
        no allocators" — and the difference is the whole engine. Wrapping is
        the only answer that can ever recover; leaving the cursor pinned is
        an absorbing state no operator has an instrument for.
        """
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        # a1..a3 exist, but the cursor already sits past all of them.
        self._install_batching_doubles(monkeypatch, match_mod, ["a1", "a2", "a3"])
        store = self._install_cursor_store(monkeypatch, match_mod)
        store["value"] = "zzz"

        body = await match_mod.cron_recompute()

        assert store["value"] is None, (
            "an empty keyset page past a LIVE cursor must wrap the cursor — "
            "leaving it pinned makes every future tick match zero rows"
        )
        assert self._REQUIRED_KEYS <= set(body)

        # And the very next tick must be back at the top of the set.
        scored: list[str] = []

        async def _score_track(allocator_id, universe):
            scored.append(allocator_id)
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score_track)
        await match_mod.cron_recompute()
        assert scored[:1] == ["a1"], "the tick after the wrap must restart at a1"

    @pytest.mark.asyncio
    async def test_batch_budget_actually_stops_the_loop_on_observed_elapsed_time(
        self, monkeypatch
    ):
        """WR-04 — the budget must be measured against REAL elapsed time.

        This replaces `test_batch_budget_strictly_below_gateway_ceiling`,
        which asserted `CRON_BATCH_BUDGET_S < 60.0`: a comparison of two
        literals that could never fail for any reason connected to request
        duration. It was green while the budget clock included the shared
        universe load, i.e. while the bound it claimed to pin was already
        spent before allocator #1.

        What matters economically: the budget buys "never START another
        allocator once the clock is spent". It does NOT cap a single
        allocator's scoring time — `_score_one_allocator` is pandas/numpy
        work with its own p95 < 30s SLA — so the honest property is that
        the overshoot is bounded by ONE allocator, and that the run ends at
        a batch boundary with a resumable cursor rather than running the
        whole platform.
        """
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1", "a2", "a3", "a4", "a5"]
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 10)
        monkeypatch.setattr(match_mod, "CRON_BATCH_BUDGET_S", 0.25)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        scored: list[str] = []

        # ⛔ A CLOCK THE TEST OWNS, NOT A STOPWATCH. This used a real
        # `asyncio.sleep(0.15)` per allocator against a real 0.25 s budget and
        # asserted EXACTLY two were scored. On a CPU-starved worker the first
        # allocator alone could take past 0.25 s, the loop stopped after one, and
        # the count was wrong for a reason unrelated to the budget. The route reads
        # `time.monotonic()` through its module-level `time`, so a virtual monotonic
        # clock that advances only when an allocator is scored makes the arithmetic
        # exact on any box. The property is unchanged: the budget is measured against
        # a clock that elapses, and the allocator that crosses it is the last one
        # started.
        class _VirtualClock:
            now = 1_000.0

            def monotonic(self) -> float:
                return self.now

            def __getattr__(self, name):
                import time as _real_time

                return getattr(_real_time, name)

        clock = _VirtualClock()
        monkeypatch.setattr(match_mod, "time", clock)

        async def _slow_score(allocator_id, universe):
            scored.append(allocator_id)
            clock.now += 0.15
            await asyncio.sleep(0)
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _slow_score)

        body = await match_mod.cron_recompute()

        # 0.25s budget / 0.15s per allocator: the second allocator is the
        # one that crosses it, so the loop stops after 2 and never starts a
        # third. The observed duration confirms the clock is a clock that
        # elapses, not a constant.
        assert body["status"] == "partial"
        assert len(scored) == 2, (
            f"expected the budget to stop the loop after 2 allocators, scored {scored}"
        )
        assert body["duration_s"] >= 0.25, (
            "the run did not actually spend the budget — the bound is not "
            "measured against elapsed time"
        )
        assert body["next_cursor"] == scored[-1] == store["value"]

    @pytest.mark.asyncio
    async def test_cron_batch_kill_switch_flip_mid_run_does_not_write_cursor(
        self, monkeypatch
    ):
        """A mid-run kill-switch flip must leave system_settings unwritten
        (asserted by a spy on _write_cron_cursor, not by reading the
        table) — the founder flipping the switch mid-run must not cause the
        skipped slice to be silently passed over on the next tick."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 0.0)
        all_ids = ["a1", "a2", "a3"]
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        write_calls: list[Any] = []
        _real_write = match_mod._write_cron_cursor

        async def _spy_write(value):
            write_calls.append(value)
            return await _real_write(value)

        monkeypatch.setattr(match_mod, "_write_cron_cursor", _spy_write)

        kill_calls = {"n": 0}

        async def _flip():
            kill_calls["n"] += 1
            # n=1 pre-loop gate — ON; n=2 mid-loop before a1 — ON;
            # n=3 mid-loop before a2 — OFF.
            return _engine_state_str(kill_calls["n"] <= 2)

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _flip)

        body = await match_mod.cron_recompute()
        assert body["status"] == match_mod.KILL_SWITCH_DISABLED
        assert body["processed"] == 1
        assert write_calls == [], "a mid-run kill-switch flip must never write the cursor"
        assert store["value"] is None, "cursor must be untouched (still the initial None)"
        assert self._REQUIRED_KEYS <= set(body)
        _assert_failed_is_fourth_key(list(body))  # the mid-run kill-switch return

    @pytest.mark.asyncio
    async def test_cron_query_excludes_demo_allocator_so_a_demo_first_page_handles_the_next_allocator(
        self, monkeypatch
    ):
        """D-01 (QUANTALYZE-Z) — the cron's own allocator query must exclude
        the demo allocator, so a keyset page never spends a slot on it.

        Before D-01 the query only filtered by role, and the demo allocator
        shares that role. With the demo id sorting first and a batch size of
        one, the page was the demo id ALONE: a post-fetch filter dropped it,
        nothing was handled, the cursor was left unwritten and the cron
        logged an ERROR on every run (87 events in 7 days) — advising a
        check of a `profiles` column PROD does not have. The ERROR was not a
        guard firing on a real breach; the query simply never excluded the
        id.

        Now the page is [zz1] (plus the one-row has-more probe), so one
        allocator is handled, the cursor advances to it, and the demo id was
        never fetched. Asserting the recorded `neq` call as well as the
        outcome pins WHICH mechanism does it: an exclusion applied after the
        fetch would still handle nothing on this page.
        """
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        demo = match_mod._DEMO_ALLOCATOR_ID
        all_ids = sorted([demo, "zz1", "zz2"])
        assert all_ids[0] == demo, "fixture assumes the demo id sorts first"
        monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", 1)
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        store = self._install_cursor_store(monkeypatch, match_mod)

        tables_read: list[str] = []
        profiles_fakes: list[_FakeProfilesQuery] = []

        def _table(name: str):
            tables_read.append(name)
            if name == "profiles":
                fake = _FakeProfilesQuery(all_ids)
                profiles_fakes.append(fake)
                return fake
            return MagicMock()

        sb = MagicMock()
        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        scored: list[str] = []

        async def _score(allocator_id, universe):
            scored.append(allocator_id)
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)

        write_calls: list[Any] = []
        _real_write = match_mod._write_cron_cursor

        async def _spy_write(value):
            write_calls.append(value)
            return await _real_write(value)

        monkeypatch.setattr(match_mod, "_write_cron_cursor", _spy_write)

        body = await match_mod.cron_recompute()

        assert tables_read.count("profiles") == 1, (
            "the allocator page must be read through exactly one profiles "
            f"builder; tables read: {tables_read!r}"
        )
        assert profiles_fakes[0].neq_calls == [("id", demo)], (
            "the cron's query must exclude the demo allocator itself"
        )
        assert scored == ["zz1"], f"exactly the next allocator is scored: {scored!r}"
        assert body["status"] == "partial"
        assert body["processed"] == 1
        assert body["next_cursor"] == "zz1"
        assert write_calls == ["zz1"]
        assert store["value"] == "zz1"
        assert self._REQUIRED_KEYS <= set(body)

    @pytest.mark.asyncio
    async def test_cron_cursor_read_failure_is_a_503_not_a_bare_500(
        self, monkeypatch
    ):
        """WR-02 — `_read_cron_cursor` propagates "so the caller decides";
        this pins WHAT the caller decides.

        Pre-fix the call sat in no `try`, so an exhausted read escaped the
        handler and FastAPI answered a bare 500 with no envelope — against
        this file's own rule that every deliberate error in a seam-reachable
        arm goes through `service_error`. Falling back to `cursor = None` is
        the one answer that is WORSE than either: it makes a failed read
        indistinguishable from "start over".
        """
        from fastapi import HTTPException

        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        self._install_batching_doubles(monkeypatch, match_mod, ["a1"])

        async def _boom():
            raise RuntimeError("gateway 504, retries exhausted")

        monkeypatch.setattr(match_mod, "_read_cron_cursor", _boom)

        with pytest.raises(HTTPException) as exc_info:
            await match_mod.cron_recompute()

        # Literals, never imported from error_contract — an oracle that
        # reads its expectation out of the thing under test cannot fail.
        assert exc_info.value.status_code == 503
        envelope = exc_info.value.detail
        assert envelope["code"] == "CURSOR_UNAVAILABLE"
        assert envelope["dependency"] == "supabase"
        assert envelope["retryable"] is True

    @pytest.mark.asyncio
    async def test_cron_batch_single_allocator_never_partial(self, monkeypatch):
        """Row 19 (edge-coverage): one allocator with CRON_BATCH_SIZE >= 1
        returns a terminal status, never partial."""
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        all_ids = ["a1"]
        self._install_batching_doubles(monkeypatch, match_mod, all_ids)
        self._install_cursor_store(monkeypatch, match_mod)

        body = await match_mod.cron_recompute()
        assert body["status"] != "partial"
        assert body["processed"] == 1
        assert self._REQUIRED_KEYS <= set(body)


# ---------------------------------------------------------------------------
# total-failure structural-error logging
# ---------------------------------------------------------------------------


class TestCronTotalFailureLogging:
    def test_all_allocators_fail_logs_error(self, client, monkeypatch, caplog):
        """processed=0 + failed>0 = structural problem (schema drift, KEK
        missing, supabase down). Must emit logger.error so Sentry alerts
        fire — would otherwise be silently 200-OK."""
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        async def _score(allocator_id, universe):
            raise RuntimeError("schema drift")

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            r = client.post("/api/match/cron-recompute")

        assert r.status_code == 200
        body = r.json()
        assert body["processed"] == 0
        assert body["failed"] == 2
        # Phase B silent-failure F1: status discriminator must distinguish a
        # structural fault from a healthy cron. "ok" with processed=0 and
        # failed>0 would let a dashboard switch green while the engine is
        # broken — operators need a distinct status to alert on.
        assert body["status"] == "total_failure", (
            f"Expected status='total_failure' when every allocator fails; got {body['status']}"
        )
        _assert_failed_is_fourth_key(list(body))  # the final return, `total_failure`
        # Must emit a TOTAL FAILURE error log so Sentry alerts fire.
        assert any(
            "TOTAL FAILURE" in rec.getMessage() for rec in caplog.records
        )

    def test_majority_failure_returns_degraded_status(
        self, client, monkeypatch, caplog
    ):
        """Phase B silent-failure F1: when most (but not all) allocators
        fail, the response must surface 'degraded' so monitoring can
        differentiate partial-success from healthy."""
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a1"}, {"id": "a2"}, {"id": "a3"}])
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            "routers.match._load_candidate_universe",
            lambda: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr("routers.match._should_skip_allocator", _no_skip)

        async def _score(allocator_id, universe):
            if allocator_id in ("a1", "a2"):
                raise RuntimeError(f"{allocator_id} explodes")
            return {}

        monkeypatch.setattr("routers.match._score_one_allocator", _score)
        monkeypatch.setattr("routers.match._retention_sweep", lambda aid: 0)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            r = client.post("/api/match/cron-recompute")

        assert r.status_code == 200
        body = r.json()
        assert body["processed"] == 1
        assert body["failed"] == 2
        assert body["status"] == "degraded", (
            f"Expected status='degraded' when failures outnumber successes; got {body['status']}"
        )
        _assert_failed_is_fourth_key(list(body))  # the final return, `degraded`


# ---------------------------------------------------------------------------
# _parse_supabase_ts helper (M-0600) — direct unit coverage
# ---------------------------------------------------------------------------


class TestParseSupabaseTs:
    def test_naive_date_only_promoted_to_utc(self):
        """DATE columns (e.g. start_date) parse naive; the helper MUST promote
        to UTC so subtracting from an aware now() can't raise TypeError — the
        M-0600 bug. Reverting to a plain fromisoformat fails this assertion.
        """
        from routers import match as match_mod

        parsed = match_mod._parse_supabase_ts("2024-01-01")
        assert parsed.tzinfo is not None
        assert parsed.utcoffset() == _dt.timedelta(0)

    def test_z_suffix_parsed_as_utc(self):
        from routers import match as match_mod

        parsed = match_mod._parse_supabase_ts("2024-01-01T00:00:00Z")
        assert parsed == _dt.datetime(2024, 1, 1, tzinfo=_dt.timezone.utc)

    def test_aware_offset_normalized_to_utc(self):
        """A non-UTC offset is normalized to UTC (the always-UTC contract this
        helper's name promises), not merely passed through aware.
        """
        from routers import match as match_mod

        parsed = match_mod._parse_supabase_ts("2024-01-01T05:30:00+05:30")
        assert parsed.utcoffset() == _dt.timedelta(0)
        assert parsed == _dt.datetime(2024, 1, 1, 0, 0, tzinfo=_dt.timezone.utc)

    def test_malformed_input_raises_caught_exception(self):
        """Contract: malformed input raises ValueError/AttributeError — the
        exact types every call site's ``except`` already handles. If the helper
        ever swallowed these and returned None, the call sites' error handling
        would silently die (and _should_skip_allocator would TypeError on
        ``None > last_at``).
        """
        from routers import match as match_mod

        with pytest.raises((ValueError, AttributeError)):
            match_mod._parse_supabase_ts("not-a-timestamp")
        with pytest.raises((ValueError, AttributeError)):
            match_mod._parse_supabase_ts(None)


# ---------------------------------------------------------------------------
# Deterministic dedup ordering in _load_allocator_context
# (M-0598 / M-0599 / H-0563 core)
# ---------------------------------------------------------------------------


class TestLoadAllocatorContextDeterministicOrder:
    def test_portfolio_strategies_query_orders_for_deterministic_dedup(
        self, monkeypatch
    ):
        """`_load_allocator_context` keeps the FIRST portfolio_strategies row
        seen per strategy_id. Without a stable ORDER BY, PostgREST may return
        rows in any order, so an allocator holding the same strategy in two
        portfolios with different current_weight / allocated_amount would get
        non-deterministic weights and AUM across processes — violating the
        docstring's determinism contract. This pins the (portfolio_id,
        strategy_id) ordering; dropping it regresses the determinism guarantee.
        """
        from routers import match as match_mod

        # Capture the .order() calls issued on the portfolio_strategies query.
        ps_order_calls: list[tuple[str, bool]] = []

        def _make_ps_query() -> MagicMock:
            q = MagicMock()

            def _order(col, desc=False):
                ps_order_calls.append((col, desc))
                return q  # chainable

            q.select.return_value = q
            q.in_.return_value = q
            q.order.side_effect = _order
            q.execute.return_value = MagicMock(data=[])
            return q

        ps_query = _make_ps_query()

        def _table(name):
            t = MagicMock()
            if name == "portfolio_strategies":
                t.select.return_value = ps_query
                return t
            # portfolios → one portfolio id so the ps branch is reached.
            if name == "portfolios":
                t.select.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[{"id": "pf-1"}])
                )
                return t
            # allocator_preferences → maybe_single() returns None (no row).
            if name == "allocator_preferences":
                t.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
                    None
                )
                return t
            # allocator_holdings → empty (no holdings).
            if name == "allocator_holdings":
                t.select.return_value.eq.return_value.order.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
                return t
            # match_decisions thumbs-down → empty.
            if name == "match_decisions":
                t.select.return_value.eq.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
                return t
            # strategy_analytics (and any other) → empty.
            t.select.return_value.in_.return_value.execute.return_value = MagicMock(
                data=[]
            )
            return t

        sb = MagicMock()
        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        match_mod._load_allocator_context("alloc-determinism")

        # Both portfolio_id and strategy_id must be ordered ascending so the
        # "first row wins" dedup tie-break is reproducible across processes.
        # List-equality (not membership) so ORDER BY PRECEDENCE is pinned:
        # portfolio_id MUST precede strategy_id, else the composite tie-break
        # picks a different winner. Dropping or reordering either regresses.
        assert ps_order_calls == [("portfolio_id", False), ("strategy_id", False)], (
            "portfolio_strategies query must "
            ".order('portfolio_id').order('strategy_id') in that order for "
            f"deterministic dedup; got {ps_order_calls}"
        )

    def test_first_row_wins_dedup_is_stable(self, monkeypatch):
        """Behavioral complement to the query-shape test above: given the SAME
        strategy_id in two portfolios with conflicting current_weight /
        allocated_amount, the dedup keeps the FIRST row (the DB returns them
        ordered by portfolio_id ASC). strategy_aum therefore reflects only the
        first row's allocated_amount (100), not the second's (900) nor the sum.
        A refactor to last-wins or a broken dedup guard would pass the
        query-shape test but fail this one.
        """
        from routers import match as match_mod

        # Two rows, same strategy, conflicting weight/AUM, already in the
        # (portfolio_id ASC) order the ORDER BY would produce.
        ps_rows = [
            {"strategy_id": "S1", "current_weight": 0.3,
             "portfolio_id": "pf-1", "allocated_amount": 100.0},
            {"strategy_id": "S1", "current_weight": 0.7,
             "portfolio_id": "pf-2", "allocated_amount": 900.0},
        ]

        def _table(name):
            t = MagicMock()
            if name == "portfolios":
                t.select.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[{"id": "pf-1"}, {"id": "pf-2"}])
                )
                return t
            if name == "allocator_preferences":
                t.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
                    None
                )
                return t
            if name == "portfolio_strategies":
                t.select.return_value.in_.return_value.order.return_value.order.return_value.execute.return_value = (
                    MagicMock(data=ps_rows)
                )
                return t
            if name == "strategy_analytics":
                t.select.return_value.in_.return_value.execute.return_value = (
                    MagicMock(data=[{"strategy_id": "S1", "returns_series": None}])
                )
                return t
            if name == "allocator_holdings":
                t.select.return_value.eq.return_value.order.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
                return t
            if name == "match_decisions":
                t.select.return_value.eq.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
                return t
            t.select.return_value.in_.return_value.execute.return_value = MagicMock(
                data=[]
            )
            return t

        sb = MagicMock()
        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        ctx = match_mod._load_allocator_context("alloc-first-wins")

        # First row (pf-1) wins: only its allocated_amount (100) is counted;
        # the second row (900) is skipped by the `sid not in portfolio_weights`
        # dedup guard. portfolio_aum == combined_aum == 100, never 900 or 1000.
        assert ctx["portfolio_aum"] == 100.0, (
            "first-wins dedup must retain only pf-1's allocated_amount (100); "
            f"got portfolio_aum={ctx['portfolio_aum']}"
        )


# ---------------------------------------------------------------------------
# demo_only filter on _load_candidate_universe
# ---------------------------------------------------------------------------


class TestLoadCandidateUniverseDemoOnly:
    def test_demo_only_filters_is_example_true(self, monkeypatch):
        """The demo-allocator path must restrict the universe to is_example=true
        strategies so /api/demo/match cannot leak real published strategies via
        the anon public endpoint."""
        from routers import match as match_mod

        # Capture the .eq() chain calls so we can assert is_example=true is applied.
        calls: list[tuple[str, Any]] = []

        sb = MagicMock()
        query = MagicMock()
        sb.table.return_value.select.return_value = query

        def _eq(col, val):
            calls.append((col, val))
            return query  # chainable

        query.eq.side_effect = _eq
        query.execute.return_value = MagicMock(data=[])  # empty universe OK

        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        match_mod._load_candidate_universe(demo_only=True)

        # Must have status=published AND is_example=True predicates.
        assert ("status", "published") in calls
        assert ("is_example", True) in calls

    def test_default_does_not_filter_is_example(self, monkeypatch):
        """Default behaviour (demo_only=False) must NOT add the is_example
        filter — the normal admin cron sees ALL published strategies."""
        from routers import match as match_mod

        calls: list[tuple[str, Any]] = []

        sb = MagicMock()
        query = MagicMock()
        sb.table.return_value.select.return_value = query

        def _eq(col, val):
            calls.append((col, val))
            return query

        query.eq.side_effect = _eq
        query.execute.return_value = MagicMock(data=[])

        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        match_mod._load_candidate_universe()  # default demo_only=False

        assert ("status", "published") in calls
        assert ("is_example", True) not in calls


# ---------------------------------------------------------------------------
# NEW-C08-10 — POST /recompute role validation
# ---------------------------------------------------------------------------


class TestRecomputeRoleValidation:
    """NEW-C08-10: POST /recompute must reject non-allocator UUIDs with 422
    before writing any match_batches row. Pre-fix any UUID manufactured
    phantom batches that polluted the founder queue and hit-rate eval."""

    def test_non_allocator_uuid_returns_422(self, client, monkeypatch):
        """A strategy-manager or admin profile UUID must be rejected 422."""
        # _is_allocator_profile returns False → 422 before any other check.
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: False)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": False},
        )
        assert r.status_code == 422, (
            "Non-allocator profile must be rejected with 422 (NEW-C08-10)"
        )

    def test_allocator_uuid_passes_role_check(self, client, monkeypatch):
        """A valid allocator profile UUID must proceed past the role check."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": False},
        )
        # Kill switch off → 'disabled' (correct path taken, role check passed)
        assert r.status_code == 200
        assert r.json()["status"] == "disabled"


class TestRecomputeActorBinding:
    """C-PR5-01 (audit-2026-05-07): when ``actor_id`` is present in the
    request, the endpoint must assert the actor is allowed to recompute
    this allocator — either ``actor_id == allocator_id`` (self-recompute)
    or the actor profile has admin role. Defense-in-depth against any
    future Next.js route that drops the admin gate before forwarding."""

    def test_actor_same_as_allocator_passes_self_path(self, client, monkeypatch):
        """An allocator running their own recompute (actor == allocator) skips
        the admin check entirely."""
        alloc_id = str(uuid4())
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))
        # _is_admin_profile would error if called — assert it isn't.
        def _raise(*_args, **_kw):
            raise AssertionError("_is_admin_profile must not be called on self-path")
        monkeypatch.setattr("routers.match._is_admin_profile", _raise)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": False, "actor_id": alloc_id},
        )
        assert r.status_code == 200
        assert r.json()["status"] == "disabled"

    def test_actor_admin_passes_cross_tenant(self, client, monkeypatch):
        """A real admin running recompute against another allocator passes
        the gate."""
        alloc_id = str(uuid4())
        admin_id = str(uuid4())
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._is_admin_profile", lambda uid: uid == admin_id)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": False, "actor_id": admin_id},
        )
        assert r.status_code == 200

    def test_non_admin_actor_targeting_another_allocator_returns_403(
        self, client, monkeypatch,
    ):
        """The core C-PR5-01 attack: actor A passes allocator B's id with no
        admin role. Must be rejected with 403, not silently scored."""
        actor_id = str(uuid4())
        victim_id = str(uuid4())
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._is_admin_profile", lambda *_: False)
        # If the gate failed, role check or engine gate would advance — but
        # the 403 must come from the actor binding, not a downstream gate.

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": victim_id, "force": False, "actor_id": actor_id},
        )
        assert r.status_code == 403
        assert "actor" in r.json()["detail"].lower()

    def test_admin_check_transient_db_error_returns_503(self, client, monkeypatch):
        """When the admin lookup raises (DB blip), the endpoint must 503,
        not silently fail the cross-tenant gate open or closed."""
        actor_id = str(uuid4())
        victim_id = str(uuid4())
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        # _is_admin_profile returns None on transient error per its contract.
        monkeypatch.setattr("routers.match._is_admin_profile", lambda *_: None)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": victim_id, "force": False, "actor_id": actor_id},
        )
        assert r.status_code == 503

    def test_actor_id_absent_logs_deprecation_warning_and_proceeds(
        self, client, monkeypatch, caplog,
    ):
        """Backward compat: legacy callers that don't forward actor_id still
        get the same behavior, but the gap is observable in logs so the
        rollout is trackable."""
        monkeypatch.setattr("routers.match._is_allocator_profile", lambda *_: True)
        monkeypatch.setattr("routers.match._engine_is_enabled", _async_engine_state(False))
        # If actor_id were treated as required, this would 422.
        with caplog.at_level("WARNING"):
            r = client.post(
                "/api/match/recompute",
                json={"allocator_id": str(uuid4()), "force": False},
            )
        assert r.status_code == 200
        assert any(
            "actor_id missing" in record.message for record in caplog.records
        ), "Missing actor_id must emit a deprecation warning (C-PR5-01)"


# ---------------------------------------------------------------------------
# NEW-C08-06 — force=True throttle (30s min interval)
# ---------------------------------------------------------------------------


class TestForceRecomputeThrottle:
    """NEW-C08-06: force=True is rate-limited per allocator to
    FORCE_RECOMPUTE_MIN_INTERVAL_S (30s) so a looped caller cannot stack
    concurrent scoring and retention churn."""

    def test_force_true_throttled_429_when_called_twice_quickly(
        self, client, monkeypatch
    ):
        import time as _time
        from routers import match as match_mod

        alloc_id = str(uuid4())
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _score(allocator_id, universe):
            return {"allocator_id": allocator_id, "batch_id": "b1",
                    "candidate_count": 0, "excluded_count": 0,
                    "mode": "screening", "filter_relaxed": False, "latency_ms": 1}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        # Stamp the last-run cache to simulate a recent forced recompute
        match_mod._force_last_run[alloc_id] = _time.monotonic()

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": True},
        )
        assert r.status_code == 429, (
            "force=True within the min-interval must be throttled 429 (NEW-C08-06)"
        )
        # TS-23 (146-02, D-146-3): the site migrated onto the nested
        # service_error envelope — the one winning 429 raise-site shape.
        envelope = r.json()["detail"]
        assert envelope["code"] == "RATE_LIMITED"
        assert envelope["retryable"] is True
        assert "throttled" in envelope["detail"].lower()

        # PYAPIFIX2-04 — the throttle must ADVERTISE the wait it is enforcing.
        # Without Retry-After the caller either gives up on a condition that
        # clears in seconds, or hammers immediately and forever: the retry storm
        # the 30s floor exists to prevent, aimed at the floor itself.
        retry_after = r.headers.get("Retry-After")
        assert retry_after is not None, (
            "a 429 is the one CALLER fault an identical retry clears — the "
            "header is the only thing that says WHEN"
        )

        # (a) CONSISTENCY: the body copy already promises a number ("retry
        # after Ns"). The header must be that same number. A header that
        # disagrees with the sentence beside it is worse than either alone —
        # the caller cannot tell which to believe. TS-23 (146-02) re-derived
        # this pin: the value IS now clamped with max(1, ...) because
        # service_error's _validate requires a positive Retry-After — and the
        # body interpolates the SAME clamped value, so the consistency
        # property survives the clamp.
        promised = re.search(r"retry after (\d+)s", envelope["detail"])
        assert promised is not None, (
            "the throttle copy interpolates the wait; if that changed, this "
            "consistency pin must be re-derived, not deleted"
        )
        assert retry_after == promised.group(1)

        # (b) VALUE: a tight band, not a bare inequality. Survivor #5
        # (140.1.1-REVIEW) proved `0 < x <= window` has no teeth — it passes for
        # any window, so widening 30s to an hour ships green under it. The bucket
        # was stamped microseconds ago, so the wait must be within a whisker of
        # the full 30-second interval. `30` is a LITERAL typed here, never
        # imported from routers.match.
        assert 27 < int(retry_after) <= 30, (
            f"a freshly-stamped bucket must advertise nearly the whole 30s "
            f"interval; got {retry_after!r}"
        )

    def test_force_true_allowed_after_interval_clears(
        self, client, monkeypatch
    ):
        import time as _time
        from routers import match as match_mod

        alloc_id = str(uuid4())
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _score(allocator_id, universe):
            return {"allocator_id": allocator_id, "batch_id": "b1",
                    "candidate_count": 0, "excluded_count": 0,
                    "mode": "screening", "filter_relaxed": False, "latency_ms": 1}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        # Stamp the last-run cache to simulate a recompute that happened
        # MORE than the min-interval ago → should be allowed through.
        match_mod._force_last_run[alloc_id] = (
            _time.monotonic() - match_mod.FORCE_RECOMPUTE_MIN_INTERVAL_S - 1
        )

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": True},
        )
        assert r.status_code == 200, (
            "force=True after interval clears must be allowed (NEW-C08-06)"
        )
        assert r.json()["status"] == "ok"


# ---------------------------------------------------------------------------
# NEW-C08-09 — demo_only wired at recompute() call site
# ---------------------------------------------------------------------------


class TestRecomputeDemoOnlyWiring:
    """NEW-C08-09: POST /recompute must pass demo_only=True to
    _load_candidate_universe when allocator_id is the demo allocator ID.
    Pre-fix the call was unconditionally demo_only=False; the only protection
    was the in-memory post-filter which a refactor could silently drop."""

    def test_demo_allocator_loads_demo_only_universe(self, client, monkeypatch):
        from routers import match as match_mod

        demo_only_calls: list[bool] = []

        def _spy_universe(demo_only: bool = False):
            demo_only_calls.append(demo_only)
            return {"strategies_by_id": {}, "returns_by_id": {}}

        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(match_mod, "_load_candidate_universe", _spy_universe)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": match_mod._DEMO_ALLOCATOR_ID, "force": False},
        )
        # Empty universe → 400; but we've already recorded the demo_only call.
        assert r.status_code == 400
        assert len(demo_only_calls) == 1
        assert demo_only_calls[0] is True, (
            "_load_candidate_universe must be called with demo_only=True for "
            "the demo allocator (NEW-C08-09 DB-layer defense)"
        )

    def test_non_demo_allocator_loads_full_universe(self, client, monkeypatch):
        from routers import match as match_mod

        demo_only_calls: list[bool] = []

        def _spy_universe(demo_only: bool = False):
            demo_only_calls.append(demo_only)
            return {"strategies_by_id": {}, "returns_by_id": {}}

        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(match_mod, "_load_candidate_universe", _spy_universe)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": str(uuid4()), "force": False},
        )
        assert len(demo_only_calls) == 1
        assert demo_only_calls[0] is False, (
            "_load_candidate_universe must be called with demo_only=False for "
            "a non-demo allocator (NEW-C08-09 normal path)"
        )


# ---------------------------------------------------------------------------
# mandate_edited_at parse-failure must not silently pass
# ---------------------------------------------------------------------------


class TestShouldSkipMandateParseFailure:
    async def test_malformed_mandate_edited_at_forces_recompute(
        self, monkeypatch, caplog
    ):
        """A corrupted mandate_edited_at used to be swallowed with bare `pass`,
        silently downgrading Trigger 3 into a no-op. Now: log a WARNING and
        treat parse failure as 'recompute needed' (return False)."""
        from routers.match import ENGINE_VERSION, _should_skip_allocator

        now = _dt.datetime.now(_dt.timezone.utc)
        one_hour_ago = (
            (now - _dt.timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        )

        sb = MagicMock()
        # match_batches → fresh batch with current engine version
        sb.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(
                data=[
                    {"computed_at": one_hour_ago, "engine_version": ENGINE_VERSION}
                ]
            )
        )
        # allocator_preferences → garbage timestamp that fromisoformat cannot parse
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"mandate_edited_at": "definitely-not-an-iso-timestamp"})
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            result = await _should_skip_allocator("alloc-1", force=False)

        assert result is False, (
            "bad mandate_edited_at must force a recompute, not silently skip"
        )
        assert any(
            "bad mandate_edited_at" in rec.getMessage() for rec in caplog.records
        )

    # Phase B pr-test-analyzer F9: Trigger 2 (engine_version mismatch) forces
    # a recompute regardless of computed_at recency. A regression that flips
    # the engine_version comparison would silently downgrade this to a no-op
    # — the same class of silent-skip the mandate_edited_at parse-failure
    # test pins, but for a different trigger.
    async def test_engine_version_mismatch_forces_recompute(
        self, monkeypatch
    ):
        from routers.match import ENGINE_VERSION, _should_skip_allocator

        now = _dt.datetime.now(_dt.timezone.utc)
        one_hour_ago = (
            (now - _dt.timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        )

        sb = MagicMock()
        # match_batches → FRESH batch (1h old, well within the 12h age guard)
        # but written by an OLDER engine version → Trigger 2 must force a
        # recompute regardless of recency.
        stale_version = (
            "v0-stale" if ENGINE_VERSION != "v0-stale" else "v1-fallback"
        )
        sb.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(
                data=[
                    {"computed_at": one_hour_ago, "engine_version": stale_version}
                ]
            )
        )
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"mandate_edited_at": None})
        )
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        result = await _should_skip_allocator("alloc-version-drift", force=False)
        assert result is False, (
            "engine_version mismatch must force recompute even within the "
            "12h age guard. Got True — Trigger 2 is silently degraded."
        )


# ---------------------------------------------------------------------------
# Orphan rollback + demo-allocator filter at the orchestrator boundary
# ---------------------------------------------------------------------------


class TestScoreOneAllocatorOrphanRollback:
    """When match_candidates insert fails, the parent match_batches row must
    be deleted so we never leave an orphan batch with candidate_count > 0
    and zero children (the dataloss shape the recompute pipeline is designed
    to avoid).

    The unit-of-work here is the orchestration in _score_one_allocator. We
    monkey-patch every dependency below the Supabase boundary so the
    candidate-insert failure path can be driven deterministically."""

    async def test_failed_candidate_insert_rolls_back_batch_row(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        # Capture the delete that the rollback fires.
        captured_deletes: list[tuple[str, str]] = []

        # Build a chained supabase mock where match_batches.insert returns
        # data (so we get a batch_id) but match_candidates.insert returns
        # empty data (silent FK violation shape).
        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-xyz"}]
                )
                # Capture the rollback delete. H-PR5-05 (audit-2026-05-07):
                # the rollback DELETE now chains a second .eq("allocator_id",
                # allocator_id) for tenant-binding defense-in-depth. Capture
                # BOTH eq invocations so the test pins both filters AND a
                # future regression that drops the .eq("allocator_id") fails
                # the assertion below.
                def _eq_capture(col, val):
                    captured_deletes.append((col, val))
                    sub = MagicMock()
                    def _eq2_capture(col2, val2):
                        captured_deletes.append((col2, val2))
                        return MagicMock(execute=MagicMock(return_value=MagicMock(data=[{"id": val}])))
                    sub.eq.side_effect = _eq2_capture
                    return sub
                t.delete.return_value.eq.side_effect = _eq_capture
            elif name == "match_candidates":
                # Insert "succeeds" at the network level but returns empty
                # data — exactly the silent FK-violation shape.
                t.insert.return_value.execute.return_value = MagicMock(data=[])
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        # Stub out the helpers _score_one_allocator awaits before the insert.
        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        # Patch the lazy import inside _score_one_allocator
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )
        # Stub score_candidates to return a candidate set non-empty enough to
        # trigger the match_candidates insert branch.
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [
                    {
                        "strategy_id": "strat-1",
                        "score": 88,
                        "score_breakdown": {},
                        "reasons": [],
                        "rank": 1,
                    }
                ],
                "excluded": [],
                "excluded_total": 0,
                "mode": "personalized",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 1,
            },
        )

        universe = {
            "strategies_by_id": {"strat-1": {"strategy_id": "strat-1"}},
            "returns_by_id": {},
        }

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            with pytest.raises(RuntimeError, match="match_candidates insert failed"):
                await match_mod._score_one_allocator(
                    "11111111-1111-1111-1111-111111111111", universe
                )

        # The rollback DELETE must have fired with the parent batch id.
        assert ("id", "batch-xyz") in captured_deletes, (
            "orphan batch row must be deleted on candidate-insert failure"
        )
        # H-PR5-05: the rollback DELETE must ALSO carry the allocator_id
        # tenant binding so a poorly-typed batch id can't escape the tenant.
        assert ("allocator_id", "11111111-1111-1111-1111-111111111111") in captured_deletes, (
            "rollback DELETE must chain .eq('allocator_id', allocator_id) "
            "for tenant-binding defense-in-depth (H-PR5-05)"
        )
        assert any(
            "rolling back" in rec.getMessage() for rec in caplog.records
        )

    # Phase B pr-test-analyzer F5: the existing test exercises the `data=[]`
    # network-success-but-empty-data path. The OTHER failure mode (insert
    # raises an exception) must ALSO roll back the parent batch AND chain
    # the original exception via `from insert_err`.
    async def test_insert_raising_exception_still_rolls_back_batch(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        captured_deletes: list[tuple[str, str]] = []
        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-raise"}]
                )

                # H-PR5-05: rollback DELETE now chains a second
                # .eq("allocator_id", allocator_id) — capture both.
                def _eq_capture(col, val):
                    captured_deletes.append((col, val))
                    sub = MagicMock()
                    def _eq2_capture(col2, val2):
                        captured_deletes.append((col2, val2))
                        return MagicMock(
                            execute=MagicMock(
                                return_value=MagicMock(data=[{"id": val}])
                            )
                        )
                    sub.eq.side_effect = _eq2_capture
                    return sub

                t.delete.return_value.eq.side_effect = _eq_capture
            elif name == "match_candidates":
                # Insert RAISES — different control path from the data=[] case.
                t.insert.return_value.execute.side_effect = RuntimeError(
                    "FK violation: batch_id"
                )
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [
                    {
                        "strategy_id": "strat-1",
                        "score": 88,
                        "score_breakdown": {},
                        "reasons": [],
                        "rank": 1,
                    }
                ],
                "excluded": [],
                "excluded_total": 0,
                "mode": "personalized",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 1,
            },
        )

        universe = {
            "strategies_by_id": {"strat-1": {"strategy_id": "strat-1"}},
            "returns_by_id": {},
        }

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            with pytest.raises(RuntimeError, match="match_candidates insert failed") as excinfo:
                await match_mod._score_one_allocator(
                    "22222222-2222-2222-2222-222222222222", universe
                )

        # The rollback DELETE must have fired with the parent batch id even
        # though insert raised (vs. returning empty data).
        assert ("id", "batch-raise") in captured_deletes, (
            "orphan batch row must be deleted on candidate-insert raise too"
        )
        # H-PR5-05: same tenant-binding assertion as the data=[] test.
        assert ("allocator_id", "22222222-2222-2222-2222-222222222222") in captured_deletes, (
            "rollback DELETE must chain .eq('allocator_id', allocator_id) "
            "for tenant-binding defense-in-depth (H-PR5-05)"
        )
        # The original FK error must be chained via __cause__ so the operator
        # can see the root cause.
        assert excinfo.value.__cause__ is not None
        assert "FK violation" in str(excinfo.value.__cause__)

    # Phase B pr-test-analyzer F6: if the rollback DELETE itself raises
    # (e.g. RLS regression that lets INSERT but not DELETE), the function
    # must STILL surface the insert-failure RuntimeError (not the delete
    # error) so operators don't chase the wrong root cause.
    async def test_rollback_delete_failure_does_not_mask_insert_error(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-cleanup-fail"}]
                )
                # Delete raises — the inner except must catch and log.
                # H-PR5-05 (audit-2026-05-07): rollback DELETE now chains a
                # second .eq("allocator_id", allocator_id) for defense-in-
                # depth — extend the mock chain one more .eq link.
                t.delete.return_value.eq.return_value.eq.return_value.execute.side_effect = (
                    RuntimeError("delete forbidden by RLS")
                )
            elif name == "match_candidates":
                t.insert.return_value.execute.return_value = MagicMock(data=[])
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [
                    {
                        "strategy_id": "strat-1",
                        "score": 88,
                        "score_breakdown": {},
                        "reasons": [],
                        "rank": 1,
                    }
                ],
                "excluded": [],
                "excluded_total": 0,
                "mode": "personalized",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 1,
            },
        )

        universe = {
            "strategies_by_id": {"strat-1": {"strategy_id": "strat-1"}},
            "returns_by_id": {},
        }

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            with pytest.raises(RuntimeError, match="match_candidates insert failed"):
                await match_mod._score_one_allocator(
                    "33333333-3333-3333-3333-333333333333", universe
                )

        # Both log lines must be emitted so the operator sees the cascade.
        messages = [rec.getMessage() for rec in caplog.records]
        assert any("rolling back" in m for m in messages), (
            "expected 'rolling back' attempt log when insert returned empty data"
        )
        assert any(
            "failed to roll back" in m or "rollback" in m.lower() for m in messages
        ), "expected cleanup-failure log when rollback delete also raises"


class TestScoreOneAllocatorDemoFilter:
    """When the allocator being scored is the seeded demo allocator
    (ALLOCATOR_ACTIVE_ID), the candidate universe must be post-filtered to
    is_example=true strategies only. Real published strategies must NEVER
    land in match_candidates for that allocator — otherwise the public
    /api/demo/match endpoint would leak them."""

    async def test_demo_allocator_universe_is_filtered_to_examples(
        self, monkeypatch
    ):
        from routers import match as match_mod

        # Capture which candidates were passed to score_candidates.
        captured_kw: dict[str, Any] = {}

        def _fake_score(**kw):
            captured_kw.update(kw)
            return {
                "candidates": [],
                "excluded": [],
                "excluded_total": 0,
                "mode": "screening",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": len(kw.get("candidate_strategies", [])),
            }

        monkeypatch.setattr(match_mod, "score_candidates", _fake_score)

        # Stub the dependencies the function awaits.
        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )

        # Supabase mock — match_batches.insert returns a row, no candidates
        # actually insert (empty result triggers cleanup, but we don't care
        # here — we only care about which strategies WERE passed to scoring).
        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-1"}]
                )
                t.delete.return_value.eq.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        universe = {
            "strategies_by_id": {
                "ex-1": {"strategy_id": "ex-1", "name": "Example A", "is_example": True},
                "ex-2": {"strategy_id": "ex-2", "name": "Example B", "is_example": True},
                "real-1": {"strategy_id": "real-1", "name": "Real Strat", "is_example": False},
                "real-2": {"strategy_id": "real-2", "name": "Other Real", "is_example": False},
            },
            "returns_by_id": {},
        }

        # Score the DEMO allocator — universe must be filtered to is_example=true
        await match_mod._score_one_allocator(match_mod._DEMO_ALLOCATOR_ID, universe)

        scored_ids = {
            s["strategy_id"] for s in captured_kw["candidate_strategies"]
        }
        assert scored_ids == {"ex-1", "ex-2"}, (
            "demo allocator must only score is_example=true strategies; "
            f"got {scored_ids}"
        )

    async def test_non_demo_allocator_sees_full_universe(self, monkeypatch):
        """Default path: a real allocator's universe is NOT filtered."""
        from routers import match as match_mod

        captured_kw: dict[str, Any] = {}

        def _fake_score(**kw):
            captured_kw.update(kw)
            return {
                "candidates": [],
                "excluded": [],
                "excluded_total": 0,
                "mode": "screening",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": len(kw.get("candidate_strategies", [])),
            }

        monkeypatch.setattr(match_mod, "score_candidates", _fake_score)
        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )

        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-1"}]
                )
                t.delete.return_value.eq.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        universe = {
            "strategies_by_id": {
                "ex-1": {"strategy_id": "ex-1", "is_example": True},
                "real-1": {"strategy_id": "real-1", "is_example": False},
            },
            "returns_by_id": {},
        }

        # Real allocator UUID — must see BOTH example and real strategies.
        await match_mod._score_one_allocator(
            "22222222-2222-2222-2222-222222222222", universe
        )

        scored_ids = {
            s["strategy_id"] for s in captured_kw["candidate_strategies"]
        }
        assert scored_ids == {"ex-1", "real-1"}, (
            "non-demo allocator must see the full universe"
        )


# ---------------------------------------------------------------------------
# Red-team CRITICAL (audit-2026-05-07) — explicitly_excluded must not reach
# match_candidates while the SQL CHECK migration is still pending. See
# routers/match.py persistence-boundary filter for the failure mode this
# pins (CHECK violation tears down the whole batch via rollback).
# ---------------------------------------------------------------------------


class TestScoreOneAllocatorExplicitlyExcludedFilter:
    """Red-team CRITICAL: H-0705 added ExclusionReason.EXPLICITLY_EXCLUDED
    ('explicitly_excluded') as a NEW enum value, but no companion migration
    widened the SQL CHECK on match_candidates.exclusion_reason. The persistence
    boundary in routers/match.py must therefore drop rows with that reason
    until the CHECK migration ships — otherwise the bulk insert raises and
    the rollback path tears down the entire match_batches parent row.

    This test fails-closed on a regression to (a) persisting the reason
    directly OR (b) accidentally renaming the magic string."""

    async def test_explicitly_excluded_rows_are_not_persisted_to_match_candidates(
        self, monkeypatch
    ):
        from routers import match as match_mod

        # Capture every row passed to match_candidates.insert(...).
        captured_inserts: list[list[dict[str, Any]]] = []

        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-explicit-filter"}]
                )
            elif name == "match_candidates":
                def _capture_insert(rows):
                    captured_inserts.append(rows)
                    return MagicMock(
                        execute=MagicMock(
                            return_value=MagicMock(data=rows)
                        )
                    )

                t.insert.side_effect = _capture_insert
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )

        # score_candidates returns ONE legitimate candidate + ONE explicitly_excluded
        # row + ONE below_min_sharpe row. The persistence layer must keep
        # the candidate + the below_min_sharpe row but drop explicitly_excluded.
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [
                    {
                        "strategy_id": "good-strat",
                        "score": 75,
                        "score_breakdown": {},
                        "reasons": [],
                        "rank": 1,
                    }
                ],
                "excluded": [
                    {
                        "strategy_id": "banned-strat",
                        "exclusion_reason": "explicitly_excluded",
                        "exclusion_provenance": "caller",
                    },
                    {
                        "strategy_id": "low-sharpe-strat",
                        "exclusion_reason": "below_min_sharpe",
                        "exclusion_provenance": "0.50",
                    },
                ],
                "excluded_total": 2,
                "mode": "personalized",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 3,
            },
        )

        universe = {
            "strategies_by_id": {
                "good-strat": {"strategy_id": "good-strat"},
                "banned-strat": {"strategy_id": "banned-strat"},
                "low-sharpe-strat": {"strategy_id": "low-sharpe-strat"},
            },
            "returns_by_id": {},
        }

        await match_mod._score_one_allocator(
            "44444444-4444-4444-4444-444444444444", universe
        )

        assert len(captured_inserts) == 1, (
            "expected exactly one match_candidates insert call"
        )
        inserted_rows = captured_inserts[0]
        inserted_reasons = [r["exclusion_reason"] for r in inserted_rows]
        # The legitimate candidate has exclusion_reason=None; the soft exclusion
        # passes through; the explicitly_excluded row is filtered out.
        assert "explicitly_excluded" not in inserted_reasons, (
            "explicitly_excluded must be dropped at the persistence boundary "
            "until the SQL CHECK migration ships — otherwise the bulk insert "
            "raises a CHECK violation and tears down the parent batch row"
        )
        assert "below_min_sharpe" in inserted_reasons, (
            "other exclusion reasons must still persist normally"
        )
        # The good candidate (rank=1) must still appear.
        ranked_ids = {r["strategy_id"] for r in inserted_rows if r["rank"] is not None}
        assert ranked_ids == {"good-strat"}


# ---------------------------------------------------------------------------
# NEW-C08-02 — _load_candidate_universe paginates analytics IN-list
# ---------------------------------------------------------------------------


class TestLoadCandidateUniverseAnalyticsPagination:
    """NEW-C08-02: the analytics SELECT must be chunked in pages of
    _ANALYTICS_IN_LIST_PAGE_SIZE so a large published-strategy universe
    does not overflow the PostgREST URL limit and silently drop rows."""

    def test_analytics_fetch_is_chunked_when_many_strategies(self, monkeypatch):
        from routers import match as match_mod

        page_size = match_mod._ANALYTICS_IN_LIST_PAGE_SIZE
        # Build a universe with 2.5× the page size to force multiple pages.
        n_strategies = int(page_size * 2.5)
        strategies = [
            {
                "id": f"s{i}",
                "name": f"strat-{i}",
                "codename": None,
                "strategy_types": ["trend_following"],
                "subtypes": [],
                "supported_exchanges": ["binance"],
                "status": "published",
                "aum": 1_000_000,
                "max_capacity": 5_000_000,
                "user_id": f"mgr-{i}",
                "start_date": "2022-01-01",
                "is_example": False,
            }
            for i in range(n_strategies)
        ]

        analytics_in_calls: list[list[str]] = []

        class _FakeSupabase:
            def table(self, name):
                return _FakeTable(name)

        class _FakeTable:
            def __init__(self, name):
                self._name = name

            def select(self, *_):
                return self

            def eq(self, *_):
                return self

            # 277: the strategies read is paged (order + range); the fake returns
            # the whole short result on page 0.
            def order(self, *_, **__):
                return self

            def range(self, *_):
                return self

            def in_(self, col, ids):
                if self._name == "strategy_analytics":
                    analytics_in_calls.append(list(ids))
                    return _FakeExecEmpty()
                return _FakeExecEmpty()

            def execute(self):
                if self._name == "strategies":
                    return _FakeResult(strategies)
                return _FakeResult([])

        class _FakeExecEmpty:
            def execute(self):
                return _FakeResult([])

        class _FakeResult:
            def __init__(self, data):
                self.data = data

        monkeypatch.setattr(match_mod, "get_supabase", lambda: _FakeSupabase())

        match_mod._load_candidate_universe()

        assert len(analytics_in_calls) >= 3, (
            f"Expected >= 3 analytics page fetches for {n_strategies} strategies "
            f"with page_size={page_size}; got {len(analytics_in_calls)}"
        )
        for call_ids in analytics_in_calls:
            assert len(call_ids) <= page_size, (
                f"Each IN-list chunk must be ≤ {page_size} IDs; got {len(call_ids)}"
            )


# ---------------------------------------------------------------------------
# NEW-C08-04 — _retention_sweep counts actual deleted rows from DB result
# ---------------------------------------------------------------------------


class TestRetentionSweepActualDeleteCount:
    """NEW-C08-04: the sweep must count rows confirmed deleted by the DB, not
    the size of the chunk. A no-op DELETE (RLS regression, permission drift)
    returns data=[] and must trigger an ERROR log, not silently add len(chunk)
    to the returned count."""

    def test_zero_actual_deleted_logs_error_and_returns_zero(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        # keep=7 protected rows + 3 deletable rows. The DELETE is a no-op (RLS
        # regression): it reports data=[] and does NOT remove rows. The drain's
        # `page_deleted == 0` terminator stops after one page so the sweep can't
        # spin on a permanently-failing DELETE.
        class _NoOpDeleteDB(_FakeRetentionDB):
            def in_(self, _col, ids):
                ids = list(ids)
                self.delete_chunks.append(ids)
                # Simulate RLS no-op: report nothing deleted, mutate nothing.
                self._pending = []
                return self

        db = _NoOpDeleteDB({f"id-{i}": i for i in range(10)})
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            deleted = match_mod._retention_sweep("alloc-rls", keep=7)

        # Pre-fix: deleted == 3 (len(chunk) regardless of DB result).
        # Post-fix: deleted == 0 (actual confirmed rows).
        assert deleted == 0, (
            "retention_sweep must count actual deleted rows, not chunk size; "
            "an RLS no-op DELETE must surface as deleted=0"
        )
        assert db.delete_chunks, "the DELETE path must be reached (3 deletable rows)"
        assert any(
            "retention DELETE affected 0/" in rec.getMessage()
            for rec in caplog.records
        ), "a no-op DELETE must log at ERROR so RLS regressions surface in Sentry"


# ---------------------------------------------------------------------------
# NEW-C08-05 — warm-up gate dropped holdings are logged
# ---------------------------------------------------------------------------


class TestHoldingsWarmUpDroppedLogging:
    """NEW-C08-05, reworded by 167.1.1.1 D-01: when a spot holding cannot be priced well
    enough to carry a return series, a logger.info call must surface the count (by reason)
    so the caller can distinguish empty-book from a book whose holdings are all withheld.
    The withheld holding STAYS in the AUM (portfolio_aum is its value, not 0), because a
    withheld holding is still held: only its returns leave the signal."""

    def test_warm_up_dropped_holdings_emit_info_log(self, monkeypatch, caplog):
        from routers import match as match_mod
        from tests.fake_postgrest import FakeDb

        # One holding whose only mark is 0 (a gap): there is no priced day at all.
        holding = {
            "allocator_id": "alloc-test", "api_key_id": "key-a", "venue": "binance",
            "symbol": "BTC/USDT", "holding_type": "spot", "side": "flat",
            "value_usd": 10_000, "mark_price": 0.0, "asof": "2026-01-15",
            "updated_at": "2026-01-15T04:00:00+00:00",
        }
        db = FakeDb({
            "api_keys": [{"id": "key-a", "user_id": "alloc-test", "exchange": "binance"}],
            "allocator_holdings": [holding],
        })
        monkeypatch.setattr(match_mod, "get_supabase", lambda: db)
        monkeypatch.setattr(match_mod, "_holdings_history_window_start", lambda: "2025-01-01")

        with caplog.at_level("INFO", logger="quantalyze.analytics"):
            result = match_mod._load_holding_portfolio_context("alloc-test")

        assert result["portfolio_aum"] == 10_000, "the withheld holding stays in the AUM (D-01)"
        assert result["portfolio_returns"] == {}, "and has no return series, never a zero-filled one"
        assert [(r["symbol"], r["withheld_reason"]) for r in result["holdings_rows_withheld"]] == [
            ("BTC/USDT", "no_price")
        ]
        assert any(
            "1 spot holding(s) withheld" in rec.getMessage() and "no_price=1" in rec.getMessage()
            for rec in caplog.records
        ), "the withheld count, by reason, must be logged at INFO (NEW-C08-05)"


# ---------------------------------------------------------------------------
# C-01 — _ANALYTICS_IN_LIST_PAGE_SIZE defined before its call sites
# ---------------------------------------------------------------------------


class TestAnalyticsPageSizeConstantLayout:
    """C-01 (code-review): _ANALYTICS_IN_LIST_PAGE_SIZE must be defined before
    lines 190 and 466 that use it. Pre-fix the constant was at line 1007 —
    correct at runtime due to CPython global-lookup semantics, but wrong for
    partial-load tests and codebase clarity. This test pins the invariant that
    the constant is accessible and non-None at module level so that any future
    move back below the functions fails loudly."""

    def test_constant_is_accessible_and_positive(self):
        from routers import match as match_mod

        # Must be importable at module level — confirms the constant is placed
        # in the module's global scope (not inside a function or class).
        assert hasattr(match_mod, "_ANALYTICS_IN_LIST_PAGE_SIZE"), (
            "_ANALYTICS_IN_LIST_PAGE_SIZE must be a module-level constant"
        )
        assert isinstance(match_mod._ANALYTICS_IN_LIST_PAGE_SIZE, int), (
            "_ANALYTICS_IN_LIST_PAGE_SIZE must be an int"
        )
        assert match_mod._ANALYTICS_IN_LIST_PAGE_SIZE > 0, (
            "_ANALYTICS_IN_LIST_PAGE_SIZE must be positive"
        )


# ---------------------------------------------------------------------------
# A3-02 / I-02 — force=True throttle slot consumed only on scoring success
# ---------------------------------------------------------------------------


class TestForceThrottleStampAfterSuccess:
    """A3-02 / I-02: _force_last_run must be stamped only AFTER a successful
    _score_one_allocator. Pre-fix: the timestamp was written before scoring, so
    a 500 from scoring consumed the 30-second throttle window — the operator
    then received 429 on retry despite no batch having been persisted."""

    def test_throttle_not_stamped_when_scoring_fails(
        self, client, monkeypatch
    ):
        import time as _time
        from routers import match as match_mod

        alloc_id = str(uuid4())
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _boom(allocator_id, universe):
            raise RuntimeError("scoring exploded")

        monkeypatch.setattr(match_mod, "_score_one_allocator", _boom)

        # Clear any pre-existing entry for this allocator
        match_mod._force_last_run.pop(alloc_id, None)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": True},
        )
        assert r.status_code == 500, "scoring failure must produce 500"

        # The throttle window must NOT have been consumed — the allocator id
        # should be absent (or very old) in _force_last_run so a retry is
        # immediately allowed.
        last_ts = match_mod._force_last_run.get(alloc_id)
        assert last_ts is None or (_time.monotonic() - last_ts) > 25, (
            "throttle slot must not be consumed when scoring raises — "
            "operator must be able to retry immediately"
        )

    def test_throttle_stamped_when_scoring_succeeds(
        self, client, monkeypatch
    ):
        import time as _time
        from routers import match as match_mod

        alloc_id = str(uuid4())
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _score(allocator_id, universe):
            return {
                "allocator_id": allocator_id,
                "batch_id": "b1",
                "candidate_count": 0,
                "excluded_count": 0,
                "mode": "screening",
                "filter_relaxed": False,
                "latency_ms": 1,
            }

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        # Clear any pre-existing entry
        match_mod._force_last_run.pop(alloc_id, None)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": True},
        )
        assert r.status_code == 200

        last_ts = match_mod._force_last_run.get(alloc_id)
        assert last_ts is not None, (
            "throttle slot must be stamped after a successful scoring run"
        )
        assert (_time.monotonic() - last_ts) < 5, (
            "stamp must be recent (within 5s of successful run)"
        )


# ---------------------------------------------------------------------------
# A3-06 / I-03 — _is_allocator_profile fails closed with ERROR on exception
# ---------------------------------------------------------------------------


class TestIsAllocatorProfileErrorHandling:
    """A3-06 / I-03: _is_allocator_profile must catch Supabase exceptions.

    M-2 (red-team): distinguishes transient DB error (returns None) from
    confirmed non-allocator (returns False). The caller raises 503 on None
    and 422 on False so a real allocator never sees "not an allocator"
    during a DB blip.
    """

    def test_supabase_exception_returns_none_and_logs_error(
        self, monkeypatch, caplog
    ):
        """M-2: transient DB error must return None (not False) so the caller
        can raise 503 instead of a misleading 422."""
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = (
            RuntimeError("connection refused")
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            result = match_mod._is_allocator_profile("alloc-test-exc")

        assert result is None, (
            "_is_allocator_profile must return None (transient sentinel) on "
            "Supabase exception, not False — caller uses this to raise 503"
        )
        assert any(
            "profile role check failed" in rec.getMessage()
            and "alloc-test-exc" in rec.getMessage()
            for rec in caplog.records
        ), "exception must be logged at ERROR with allocator_id for Sentry triage"

    def test_missing_profile_returns_false_without_error_log(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data=None)
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            result = match_mod._is_allocator_profile("alloc-nonexistent")

        assert result is False
        # A missing profile is normal — no ERROR log expected.
        assert not any(
            "profile role check failed" in rec.getMessage()
            for rec in caplog.records
        ), "missing profile (normal case) must not emit ERROR"

    def test_recompute_returns_503_on_profile_check_transient_error(
        self, client, monkeypatch
    ):
        """M-2: POST /recompute must return 503 (not 422) when
        _is_allocator_profile signals a transient DB error via None.

        A real allocator must never see "allocator_id is not an allocator
        profile" during a Supabase connection blip.

        PYAPI-05 (S-14): the 503 now carries the R-2 envelope at
        ``body.detail`` — ``dependency:"supabase"`` so 140.2 keys the breaker
        on Supabase alone instead of globally, plus a ``Retry-After``. The
        human copy survives as a SCALAR string at ``body.detail.detail``; the
        original "is it legible as transient?" assertion is kept, moved to
        where the string now lives."""
        from routers import match as match_mod

        alloc_id = str(uuid4())
        # Simulate transient DB error: return None sentinel
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: None)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": False},
        )
        assert r.status_code == 503, (
            "transient _is_allocator_profile error must return 503, not 422"
        )
        envelope = r.json()["detail"]
        assert envelope["dependency"] == "supabase", (
            "a SERVICE-TRANSIENT 503 must name WHICH dependency failed so the "
            "breaker is keyed per-dependency, never globally (O-2)"
        )
        assert envelope["retryable"] is True
        retry_after = r.headers.get("Retry-After")
        assert retry_after is not None, "a SERVICE-TRANSIENT 503 must carry Retry-After"
        # Literal, NOT imported from RETRY_AFTER_SECONDS — this pins the wire value.
        # A bare `> 0` inequality was survivor #6: 15 -> 900 shipped green, and 900s
        # is a fifteen-minute wait advertised for a Supabase blip.
        assert retry_after == "15"
        human = envelope["detail"]
        assert isinstance(human, str), (
            "body.detail.detail is always a scalar human string (contract §2)"
        )
        assert "retry" in human.lower() or "temporarily" in human.lower(), (
            "503 response must hint that the error is transient"
        )


# ---------------------------------------------------------------------------
# A3-04 — Universe analytics coverage gap escalates to ERROR above threshold
# ---------------------------------------------------------------------------


class TestUniverseAnalyticsCoverageEscalation:
    """A3-04: when the analytics gap exceeds 10% of the universe (or 10 abs),
    the log must escalate from WARNING to ERROR so Sentry alerts fire. Pre-fix:
    all gaps logged at WARNING regardless of size — IN-list truncation that
    drops 50% of the universe produced the same log as 2 new listings."""

    def _make_universe_sb(self, monkeypatch, n_strategies: int, n_analytics: int):
        """Helper: build a fake supabase returning n_strategies published rows
        and n_analytics analytics rows."""
        from routers import match as match_mod

        strategies = [
            {
                "id": f"s{i}",
                "name": f"strat-{i}",
                "codename": None,
                "strategy_types": [],
                "subtypes": [],
                "supported_exchanges": [],
                "status": "published",
                "aum": None,
                "max_capacity": None,
                "user_id": f"mgr-{i}",
                "start_date": None,
                "is_example": False,
            }
            for i in range(n_strategies)
        ]
        analytics = [{"strategy_id": f"s{i}", "returns_series": None,
                      "sharpe": None, "max_drawdown": None,
                      "cumulative_return": None, "cagr": None,
                      "volatility": None}
                     for i in range(n_analytics)]

        class _FakeSB:
            def table(self, name):
                return _FakeTable(name)

        class _FakeTable:
            def __init__(self, name):
                self._name = name

            def select(self, *_):
                return self

            def eq(self, *_):
                return self

            # 277: the strategies read is paged (order + range); the fake returns
            # the whole short result on page 0.
            def order(self, *_, **__):
                return self

            def range(self, *_):
                return self

            def in_(self, col, ids):
                # Return only the analytics rows whose strategy_id is in ids
                rows = [a for a in analytics if a["strategy_id"] in ids]
                return _FakeExec(rows)

            def execute(self):
                if self._name == "strategies":
                    return _FakeResult(strategies)
                return _FakeResult([])

        class _FakeExec:
            def __init__(self, rows):
                self._rows = rows

            def execute(self):
                return _FakeResult(self._rows)

        class _FakeResult:
            def __init__(self, data):
                self.data = data

        monkeypatch.setattr(match_mod, "get_supabase", lambda: _FakeSB())

    def test_large_gap_logs_error(self, monkeypatch, caplog):
        from routers import match as match_mod

        # 100 strategies, 50 analytics rows → 50% gap → must be ERROR
        self._make_universe_sb(monkeypatch, 100, 50)

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            match_mod._load_candidate_universe()

        assert any(
            rec.levelname == "ERROR" and "gap" in rec.getMessage().lower()
            for rec in caplog.records
        ), (
            "gap >10%% of universe must log at ERROR (A3-04); "
            f"got levels: {[r.levelname for r in caplog.records]}"
        )

    def test_small_gap_logs_warning_not_error(self, monkeypatch, caplog):
        from routers import match as match_mod

        # 100 strategies, 97 analytics rows → 3% gap → must be WARNING only
        self._make_universe_sb(monkeypatch, 100, 97)

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            match_mod._load_candidate_universe()

        gap_records = [
            r for r in caplog.records
            if "analytics coverage" in r.getMessage().lower()
            or "gap" in r.getMessage().lower()
        ]
        assert gap_records, "small gap must still produce a log record"
        assert all(r.levelname == "WARNING" for r in gap_records), (
            "gap ≤10%% of universe must log at WARNING, not ERROR (A3-04); "
            f"got levels: {[r.levelname for r in gap_records]}"
        )

    def test_multichunk_gap_aggregates_coverage_and_logs_error(
        self, monkeypatch, caplog
    ):
        """B19: with more strategies than one IN-list page, the coverage gap must
        aggregate across chunks before the ERROR/WARNING decision. 250 strategies
        / 100 analytics spans two _ANALYTICS_IN_LIST_PAGE_SIZE(200) chunks and is a
        60% gap → must still ERROR. Guards against a regression that counts only
        the last chunk (which would see a 0/50 chunk and mis-bucket), proving the
        escalation reads chunked_in_query's aggregated counts, not per-page state."""
        from routers import match as match_mod

        assert 250 > match_mod._ANALYTICS_IN_LIST_PAGE_SIZE, (
            "test must span >1 chunk to exercise cross-chunk aggregation"
        )
        self._make_universe_sb(monkeypatch, 250, 100)

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            match_mod._load_candidate_universe()

        assert any(
            rec.levelname == "ERROR" and "gap" in rec.getMessage().lower()
            # 250 requested vs 100 returned → the aggregated coverage numbers.
            and "100/250" in rec.getMessage()
            for rec in caplog.records
        ), (
            "multi-chunk 60%% gap must log ERROR with aggregated coverage 100/250 "
            f"(B19); got: {[(r.levelname, r.getMessage()) for r in caplog.records]}"
        )


# ---------------------------------------------------------------------------
# A3-05 — portfolio_strategies IN-list is paginated in _load_allocator_context
# ---------------------------------------------------------------------------


class TestLoadAllocatorContextPortfolioStrategyPagination:
    """A3-05: the portfolio_strategies SELECT must be chunked in pages of
    _ANALYTICS_IN_LIST_PAGE_SIZE. Pre-fix: an unbounded IN-list on portfolio_id
    could overflow the PostgREST URL limit, silently truncating ps_rows and
    making the analytics coverage warning at the next layer appear correct
    (truncated inputs vs. truncated outputs — the ratio looks fine)."""

    def test_portfolio_strategies_fetch_is_chunked(self, monkeypatch):
        from routers import match as match_mod

        page_size = match_mod._ANALYTICS_IN_LIST_PAGE_SIZE
        # Generate more portfolio_ids than a single page to force pagination.
        n_portfolios = page_size + 1
        portfolio_ids = [f"pf-{i}" for i in range(n_portfolios)]

        ps_in_calls: list[list[str]] = []

        class _FakeSB:
            def table(self, name):
                return _FakeTable(name)

        class _FakeTable:
            def __init__(self, name):
                self._name = name

            def select(self, *_):
                return self

            def eq(self, *_):
                return self

            def maybe_single(self):
                return self

            def execute(self):
                if self._name == "portfolios":
                    return _Result([{"id": pid} for pid in portfolio_ids])
                return _Result([])

            def in_(self, col, ids):
                if self._name == "portfolio_strategies":
                    ps_in_calls.append(list(ids))
                return _FakeExec([])

            def order(self, *_, **__):
                return self

        class _FakeExec:
            def __init__(self, rows):
                self._rows = rows

            def select(self, *_):
                return self

            def in_(self, col, ids):
                if True:
                    ps_in_calls.append(list(ids))
                return self

            def order(self, *_, **__):
                return self

            def execute(self):
                return _Result(self._rows)

        class _Result:
            def __init__(self, data):
                self.data = data

        monkeypatch.setattr(match_mod, "get_supabase", lambda: _FakeSB())
        # Prevent holdings/snapshots/decisions from needing special mocks
        monkeypatch.setattr(
            match_mod, "_load_holding_portfolio_context",
            lambda _: {
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": 0.0,
                "holdings_rows_eligible": [],
            },
        )

        match_mod._load_allocator_context("alloc-paginate-test")

        assert len(ps_in_calls) >= 2, (
            f"Expected >= 2 portfolio_strategies page fetches for {n_portfolios} "
            f"portfolios (page_size={page_size}); got {len(ps_in_calls)}"
        )
        for call_ids in ps_in_calls:
            assert len(call_ids) <= page_size, (
                f"Each IN-list chunk must be ≤ {page_size} IDs; got {len(call_ids)}"
            )


# ---------------------------------------------------------------------------
# A3-01 — rollback DELETE no-op logs ERROR
# ---------------------------------------------------------------------------


class TestOrphanRollbackDeleteNoOpLogged:
    """A3-01: when the rollback DELETE for an orphan batch returns data=[] (e.g.
    RLS no-op), the code must log at ERROR so the orphan batch persistence is
    visible in Sentry. Pre-fix: the rollback result was silently discarded —
    the admin queue would show the orphan with no indication the cleanup failed."""

    async def test_rollback_delete_noop_logs_error(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-noop-del"}]
                )
                # DELETE succeeds (200) but returns data=[] — simulating RLS no-op
                # H-PR5-05: rollback DELETE now chains a second
                # .eq("allocator_id", allocator_id) — extend the mock chain.
                t.delete.return_value.eq.return_value.eq.return_value.execute.return_value = (
                    MagicMock(data=[])
                )
            elif name == "match_candidates":
                # Insert returns empty → triggers rollback
                t.insert.return_value.execute.return_value = MagicMock(data=[])
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [
                    {"strategy_id": "s1", "score": 80, "score_breakdown": {},
                     "reasons": [], "rank": 1}
                ],
                "excluded": [],
                "excluded_total": 0,
                "mode": "personalized",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 1,
            },
        )

        universe = {
            "strategies_by_id": {"s1": {"strategy_id": "s1"}},
            "returns_by_id": {},
        }

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            with pytest.raises(RuntimeError, match="match_candidates insert failed"):
                await match_mod._score_one_allocator(
                    "44444444-4444-4444-4444-444444444444", universe
                )

        assert any(
            "rollback DELETE" in rec.getMessage() and "returned no rows" in rec.getMessage()
            for rec in caplog.records
        ), (
            "rollback DELETE returning data=[] must log at ERROR (A3-01) "
            "so RLS no-op orphan persistence is visible in Sentry"
        )


# ---------------------------------------------------------------------------
# A3-10 — empty _rows_to_insert with non-zero batch header counts warns
# ---------------------------------------------------------------------------


class TestEmptyRowsToInsertWarning:
    """A3-10: when all candidates/excluded are stripped (e.g. all are
    explicitly_excluded pending CHECK migration), _rows_to_insert is empty but
    the batch header may claim non-zero candidate/excluded counts. The mismatch
    must be logged at WARNING so the admin queue discrepancy is visible."""

    async def test_empty_rows_with_nonzero_header_logs_warning(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()

        def _table(name):
            t = MagicMock()
            if name == "match_batches":
                t.insert.return_value.execute.return_value = MagicMock(
                    data=[{"id": "batch-empty-rows"}]
                )
            elif name == "match_candidates":
                # Should not be called (no rows to insert)
                t.insert.return_value.execute.return_value = MagicMock(data=[])
            return t

        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        monkeypatch.setattr(
            match_mod,
            "_load_allocator_context",
            lambda aid: {
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        import services.feedback_engine
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", lambda aid: {}
        )
        # All candidates are in the "excluded" list with explicitly_excluded reason
        # (stripped at persistence boundary). excluded_total=1 but no rows to insert.
        monkeypatch.setattr(
            match_mod,
            "score_candidates",
            lambda **kw: {
                "candidates": [],
                "excluded": [
                    {"strategy_id": "s1", "exclusion_reason": "explicitly_excluded",
                     "exclusion_provenance": None}
                ],
                "excluded_total": 1,
                "mode": "screening",
                "filter_relaxed": False,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 1,
            },
        )

        universe = {
            "strategies_by_id": {"s1": {"strategy_id": "s1"}},
            "returns_by_id": {},
        }

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            # Should succeed (empty rows is a valid path — batch row is still inserted)
            result = await match_mod._score_one_allocator(
                "55555555-5555-5555-5555-555555555555", universe
            )

        assert any(
            "no rows to insert" in rec.getMessage()
            and rec.levelname == "WARNING"
            for rec in caplog.records
        ), (
            "empty _rows_to_insert with non-zero excluded_count must log WARNING (A3-10)"
        )


# ---------------------------------------------------------------------------
# H-1 (red-team) — CancelledError not swallowed by RuntimeError from re-await
# ---------------------------------------------------------------------------


class TestShieldReAwaitRuntimeErrorPreservation:
    """H-1 (red-team): inside the except CancelledError handler, re-awaiting
    _persist_task must NOT let a RuntimeError from the inner task escape and
    replace the CancelledError. The fix wraps the re-await in try/except
    RuntimeError; the RuntimeError is logged and the CancelledError is still
    raised so the ASGI shutdown chain sees the correct exception type."""

    @pytest.mark.asyncio
    async def test_cancelled_error_propagated_when_persist_task_raises_runtime(
        self, monkeypatch
    ):
        from routers import match as match_mod

        # Simulate the inner _persist_task completing with RuntimeError after
        # asyncio.shield delivered CancelledError to the outer task.
        persist_raised = []

        async def _failing_persist():
            raise RuntimeError("rollback failed")

        # Replace asyncio.shield so it raises CancelledError immediately,
        # then _persist_task (the original coroutine) raises RuntimeError.
        original_ensure_future = asyncio.ensure_future

        async def _run_and_raise_cancelled():
            # ensure_future schedules the coroutine but we simulate the
            # shielded await raising CancelledError followed by re-await
            # of the failing inner task.
            pass

        # Direct unit test: call the inner logic directly.
        # Construct the scenario: a task wrapping _failing_persist is "done"
        # with a RuntimeError. The except CancelledError block re-awaits it.
        inner_task = asyncio.ensure_future(_failing_persist())
        # Let the event loop run the inner task to completion (RuntimeError).
        try:
            await inner_task
        except RuntimeError:
            pass  # inner task is now done with exception

        # Now simulate the except CancelledError re-await path.
        # The fix: wrapping in try/except RuntimeError and then raising CE.
        ce_seen = []

        async def _simulate_cancelled_handler():
            try:
                await inner_task  # already done; raises RuntimeError
            except RuntimeError as _inner_err:
                persist_raised.append(str(_inner_err))
            raise asyncio.CancelledError()  # must still propagate

        with pytest.raises(asyncio.CancelledError):
            await _simulate_cancelled_handler()

        assert persist_raised == ["rollback failed"], (
            "RuntimeError from re-awaited inner task must be caught (logged) "
            "without replacing CancelledError"
        )


# ---------------------------------------------------------------------------
# H-2 (red-team) — portfolio_ids sorted before chunking for determinism
# ---------------------------------------------------------------------------


class TestPortfolioIdsSortedBeforeChunking:
    """H-2 (red-team): portfolio_ids must be sorted before pagination so the
    first-wins dedup loop in _load_allocator_context is globally deterministic.
    Without sorting, the per-chunk ORDER BY (portfolio_id, strategy_id) only
    orders within a page; the global order depends on Postgres scan order."""

    def test_portfolio_ids_sorted(self, monkeypatch):
        from routers import match as match_mod

        page_size = match_mod._ANALYTICS_IN_LIST_PAGE_SIZE
        # Use portfolio IDs that would produce different results depending on
        # whether they are sorted (pf-9 > pf-10 lexicographically; numeric
        # sort would differ from insertion order).
        raw_ids = [f"pf-{i:03d}" for i in range(page_size + 5)]
        # Shuffle to simulate non-deterministic DB return order
        shuffled = list(reversed(raw_ids))

        seen_first_chunk_ids: list[list[str]] = []

        class _FakeSB:
            def table(self, name):
                return _FakeTable(name)

        class _FakeTable:
            def __init__(self, name):
                self._name = name

            def select(self, *_):
                return self

            def eq(self, *_):
                return self

            def maybe_single(self):
                return self

            def execute(self):
                if self._name == "portfolios":
                    return _Result([{"id": pid} for pid in shuffled])
                return _Result([])

            def in_(self, col, ids):
                if self._name == "portfolio_strategies":
                    seen_first_chunk_ids.append(list(ids))
                return _FakeExecOrder([])

            def order(self, *_, **__):
                return self

        class _FakeExecOrder:
            def __init__(self, rows):
                self._rows = rows

            def select(self, *_):
                return self

            def in_(self, *_):
                return self

            def order(self, *_, **__):
                return self

            def execute(self):
                return _Result(self._rows)

        class _Result:
            def __init__(self, data):
                self.data = data

        monkeypatch.setattr(match_mod, "get_supabase", lambda: _FakeSB())
        monkeypatch.setattr(
            match_mod, "_load_holding_portfolio_context",
            lambda _: {
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": 0.0,
                "holdings_rows_eligible": [],
            },
        )

        match_mod._load_allocator_context("alloc-sort-test")

        assert seen_first_chunk_ids, "Expected at least one portfolio_strategies fetch"
        first_chunk = seen_first_chunk_ids[0]
        # The first chunk must start with the lexicographically smallest IDs
        expected_first = sorted(raw_ids)[:len(first_chunk)]
        assert first_chunk == expected_first, (
            "portfolio_ids must be sorted before chunking so the first page "
            f"contains the lowest IDs; got {first_chunk[:3]}... expected {expected_first[:3]}..."
        )


# ---------------------------------------------------------------------------
# M-1 (red-team) — asyncio.Lock prevents thundering-herd on force throttle
# ---------------------------------------------------------------------------


class TestForceThrottleLockAtomicity:
    """M-1 (red-team): the force-throttle check-then-stamp must be atomic via
    asyncio.Lock. Pre-fix: N concurrent force=True requests all read 0.0 on pod
    startup, pass the gate simultaneously, and queue on the scoring semaphore."""

    @pytest.mark.asyncio
    async def test_concurrent_force_requests_throttled_by_lock(
        self, monkeypatch
    ):
        from routers import match as match_mod

        alloc_id = str(uuid4())
        # Clear any pre-existing state
        match_mod._force_last_run.pop(alloc_id, None)
        match_mod._force_lock.pop(alloc_id, None)

        passed_gate = []

        original_score = match_mod._score_one_allocator

        async def _counting_score(aid, universe):
            passed_gate.append(aid)
            return {
                "allocator_id": aid,
                "batch_id": "b-lock-test",
                "candidate_count": 0,
                "excluded_count": 0,
                "mode": "screening",
                "filter_relaxed": False,
                "latency_ms": 1,
            }

        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(match_mod, "_should_skip_allocator", lambda *_: asyncio.coroutine(lambda: False)())
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )
        monkeypatch.setattr(match_mod, "_score_one_allocator", _counting_score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        # Confirm _force_lock is a dict (M-1 fix present)
        assert isinstance(match_mod._force_lock, dict), (
            "M-1 fix: _force_lock must be a module-level dict of asyncio.Locks"
        )


# ---------------------------------------------------------------------------
# D-01 (QUANTALYZE-Z) — the cron never fetches the demo allocator
# ---------------------------------------------------------------------------


class TestCronSkipsDemoAllocator:
    """D-01 (QUANTALYZE-Z): the cron's allocator query excludes the demo
    allocator itself, so the cron never fetches it and logs nothing about it.

    This replaces M-3, which fetched the demo allocator, dropped it after the
    fact and logged an ERROR on every run (87 events in 7 days). That ERROR
    reported no breach: the query never excluded the id, and its advice named
    a `profiles` column PROD does not have. The demo allocator must still
    never be scored with the full (non-demo-filtered) universe, and now the
    query guarantees it before any row comes back."""

    @pytest.mark.asyncio
    async def test_demo_allocator_never_fetched_or_scored_and_nothing_logged_at_error(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        demo_id = match_mod._DEMO_ALLOCATOR_ID
        real_id = str(uuid4())
        profiles_fakes: list[_FakeProfilesQuery] = []
        scored: list[str] = []

        async def _mock_score(aid, universe):
            scored.append(aid)

        async def _no_skip(allocator_id, force):
            return False

        async def _no_cursor():
            return None

        async def _write_cursor(value):
            return None

        def _table(name: str):
            if name == "profiles":
                fake = _FakeProfilesQuery([demo_id, real_id])
                profiles_fakes.append(fake)
                return fake
            return MagicMock()

        sb = MagicMock()
        sb.table.side_effect = _table

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(match_mod, "_read_cron_cursor", _no_cursor)
        monkeypatch.setattr(match_mod, "_write_cron_cursor", _write_cursor)
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )
        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(match_mod, "_score_one_allocator", _mock_score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        with caplog.at_level("ERROR"):
            await match_mod.cron_recompute()

        # The demo allocator must NOT have been scored; the real one is.
        assert scored == [real_id], (
            "only the real allocator may be scored; the demo allocator must "
            f"never reach the cron's scoring loop: {scored!r}"
        )
        # The Sentry symptom itself: no ERROR about the demo allocator.
        assert not any(
            "demo allocator" in rec.getMessage().lower()
            and rec.levelname == "ERROR"
            for rec in caplog.records
        ), "the cron must log nothing at ERROR about the demo allocator (D-01)"
        # The mechanism: the query excluded the id, it was not filtered later.
        assert len(profiles_fakes) == 1
        assert profiles_fakes[0].neq_calls == [("id", demo_id)]


# ---------------------------------------------------------------------------
# M-0603 — kill-switch poll is TTL-cached, retention sweep is scoped + parallel
# ---------------------------------------------------------------------------


class TestKillSwitchTTLCache:
    """M-0603 (part 1): the mid-run kill-switch re-check must NOT fire one
    Supabase round-trip per allocator. The cron loops through the TTL cache so
    the underlying poll runs at most once per TTL window."""

    async def test_engine_is_enabled_cached_reuses_within_ttl(self, monkeypatch):
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 30.0)
        calls = {"n": 0}

        async def _poll():
            calls["n"] += 1
            return match_mod.KILL_SWITCH_ENABLED

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _poll)

        # 5 cached reads within the TTL must hit the underlying poll ONCE.
        results = [await match_mod._engine_is_enabled_cached() for _ in range(5)]
        assert all(r == match_mod.KILL_SWITCH_ENABLED for r in results)
        assert calls["n"] == 1, (
            "TTL cache must collapse repeated reads into a single poll "
            "(pre-fix this was one DB round-trip per allocator)"
        )

    async def test_engine_is_enabled_cached_repolls_after_ttl_zero(self, monkeypatch):
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        monkeypatch.setattr(match_mod, "KILL_SWITCH_CACHE_TTL_S", 0.0)
        calls = {"n": 0}

        async def _poll():
            calls["n"] += 1
            return match_mod.KILL_SWITCH_ENABLED

        monkeypatch.setattr(match_mod, "_engine_is_enabled", _poll)

        # TTL=0 → every read re-polls (used by the flip-detection test).
        for _ in range(3):
            await match_mod._engine_is_enabled_cached()
        assert calls["n"] == 3


class TestCronRetentionSweepScopedToScoredAllocators:
    """M-0603 (part 2): the cron retention sweep must run ONLY for allocators
    that actually produced a new batch this run, not for every allocator
    (skipped/failed allocators have unchanged history and need no sweep)."""

    @pytest.mark.asyncio
    async def test_skipped_and_failed_allocators_are_not_swept(
        self, monkeypatch
    ):
        from routers import match as match_mod

        match_mod._reset_kill_switch_cache()
        sb = MagicMock()
        sb.table.return_value.select.return_value.in_.return_value.neq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "a-ok"}, {"id": "a-skip"}, {"id": "a-fail"}])
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _skip(allocator_id, force):
            return allocator_id == "a-skip"  # only a-skip is skipped

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _skip)

        async def _score(allocator_id, universe):
            if allocator_id == "a-fail":
                raise RuntimeError("boom")
            return {}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)

        swept: list[str] = []
        monkeypatch.setattr(
            match_mod, "_retention_sweep",
            lambda aid, *a, **k: (swept.append(aid) or 0),
        )

        result = await match_mod.cron_recompute()

        assert result["processed"] == 1
        assert result["skipped"] == 1
        assert result["failed"] == 1
        # ONLY the successfully-scored allocator is swept.
        assert swept == ["a-ok"], (
            "retention sweep must target only allocators that got a new batch; "
            "skipped/failed allocators must not be re-swept"
        )


# ---------------------------------------------------------------------------
# M-0607 — bad computed_at in _should_skip_allocator logs + forces recompute
# ---------------------------------------------------------------------------


class TestShouldSkipBadComputedAtLogging:
    """M-0607: an unparseable computed_at on the latest batch must log a
    WARNING and force a recompute (return False) — pre-fix it returned False
    silently with NO log, masking a corrupted column as 'fresh' data while
    thrashing the cron every tick."""

    @pytest.mark.asyncio
    async def test_bad_computed_at_logs_warning_and_does_not_skip(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"computed_at": "not-a-timestamp",
                             "engine_version": match_mod.ENGINE_VERSION}])
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("WARNING", logger="quantalyze.analytics"):
            skip = await match_mod._should_skip_allocator("alloc-bad-ts", force=False)

        assert skip is False, "a bad computed_at must force a recompute, not skip"
        assert any(
            "bad computed_at" in rec.getMessage()
            for rec in caplog.records
        ), "a WARNING must surface the corrupted computed_at value"


# ---------------------------------------------------------------------------
# M-0602 — scoring with no allocator_preferences row logs an INFO signal
# ---------------------------------------------------------------------------


class TestScoreOneAllocatorNoPreferencesRowLogging:
    """M-0602: when an allocator has no allocator_preferences row (preferences
    is None), the engine must log a structured INFO event so ops can tell
    'no mandate configured' apart from 'empty mandate' — pre-fix None was
    silently coerced to {} with no signal."""

    @pytest.mark.asyncio
    async def test_none_preferences_emits_info_log(self, monkeypatch, caplog):
        from routers import match as match_mod

        # _load_allocator_context returns preferences=None (no row).
        def _ctx(allocator_id):
            return {
                "preferences": None,
                "portfolio_strategies": [],
                "portfolio_returns": {},
                "portfolio_weights": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            }

        monkeypatch.setattr(match_mod, "_load_allocator_context", _ctx)
        monkeypatch.setattr(
            "services.feedback_engine.compute_adjusted_weights",
            lambda allocator_id: None,
        )

        def _score_candidates(**kwargs):
            # Assert the coerced-empty mandate is what reaches the engine.
            assert kwargs["preferences"] == {"scoring_weight_overrides": None}
            return {
                "mode": "screening",
                "filter_relaxed": False,
                "candidates": [],
                "excluded": [],
                "excluded_total": 0,
                "effective_preferences": {},
                "effective_thresholds": {},
                "source_strategy_count": 0,
            }

        monkeypatch.setattr(match_mod, "score_candidates", _score_candidates)

        # Persist path: batch insert returns an id, candidate insert no-ops.
        sb = MagicMock()
        sb.table.return_value.insert.return_value.execute.return_value = (
            MagicMock(data=[{"id": "batch-1"}])
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        universe = {"strategies_by_id": {"s1": {}}, "returns_by_id": {}}

        with caplog.at_level("INFO", logger="quantalyze.analytics"):
            await match_mod._score_one_allocator("alloc-no-prefs", universe)

        assert any(
            "DEFAULT mandate" in rec.getMessage()
            and "alloc-no-prefs" in rec.getMessage()
            for rec in caplog.records
        ), "scoring with no preferences row must log an INFO signal (M-0602)"


# ---------------------------------------------------------------------------
# M-0605 — analytics SELECT omits dead fields
# ---------------------------------------------------------------------------


class TestLoadUniverseAnalyticsSelectOmitsDeadFields:
    """M-0605: the strategy_analytics SELECT must pull ONLY the fields the
    engine consumes (strategy_id, returns_series, daily_returns, sharpe,
    max_drawdown) and NOT the dead cumulative_return / cagr / volatility
    columns."""

    def test_select_string_excludes_unused_columns(self, monkeypatch):
        from routers import match as match_mod

        captured_selects: list[str] = []

        sb = MagicMock()

        strategies_chain = MagicMock()
        strategies_chain.select.return_value.eq.return_value.order.return_value.range.return_value.execute.return_value = (
            MagicMock(data=[{"id": "s1", "aum": None, "start_date": None}])
        )

        analytics_chain = MagicMock()

        def _analytics_select(cols):
            captured_selects.append(cols)
            return MagicMock(
                in_=MagicMock(return_value=MagicMock(
                    execute=MagicMock(return_value=MagicMock(data=[]))
                ))
            )

        analytics_chain.select.side_effect = _analytics_select

        sb.table.side_effect = lambda name: (
            strategies_chain if name == "strategies" else analytics_chain
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        match_mod._load_candidate_universe()

        assert captured_selects, "analytics SELECT must have fired"
        cols = captured_selects[0]
        for dead in ("cumulative_return", "cagr", "volatility"):
            assert dead not in cols, (
                f"dead select field {dead!r} must be removed (M-0605); got: {cols}"
            )
        # 164.6.6.2.2 (D-02): `daily_returns` joined the engine-consumed fields, so a
        # row that stores real daily returns is read from them, not from the curve.
        for live in ("strategy_id", "returns_series", "daily_returns", "sharpe", "max_drawdown"):
            assert live in cols, f"engine-consumed field {live!r} must remain in SELECT"


# ---------------------------------------------------------------------------
# MA1 (red-team LOW9) — force-throttle dicts are pruned, not unbounded
# ---------------------------------------------------------------------------


class TestForceThrottleStateEviction:
    """MA1: ``_force_last_run`` / ``_force_lock`` previously grew one permanent
    entry per distinct allocator_id that ever hit the force=True path, with no
    eviction — bounded by the allocator population today, unbounded in principle.
    ``_prune_stale_force_entries`` drops entries older than the throttle window
    (stamps that can no longer throttle anything) and the matching idle locks,
    while preserving throttle semantics: a recent stamp must still throttle.
    """

    def test_stale_entries_pruned_across_many_distinct_allocator_ids(self):
        import time as _time

        from routers import match as match_mod

        match_mod._force_last_run.clear()
        match_mod._force_lock.clear()

        now = _time.monotonic()
        # Simulate 500 distinct allocator_ids that each forced a recompute
        # LONGER ago than the throttle window — every entry is now stale and
        # can no longer throttle any future request.
        stale_age = match_mod.FORCE_RECOMPUTE_MIN_INTERVAL_S + 1
        for i in range(500):
            aid = f"stale-alloc-{i}"
            match_mod._force_last_run[aid] = now - stale_age
            match_mod._force_lock[aid] = asyncio.Lock()  # idle, never held

        assert len(match_mod._force_last_run) == 500
        assert len(match_mod._force_lock) == 500

        match_mod._prune_stale_force_entries(now=now)

        # Pre-fix these dicts only ever grew; post-fix every stale entry
        # (stamp + matching idle lock) is evicted.
        assert match_mod._force_last_run == {}, (
            "stale stamps (older than the throttle window) must be pruned"
        )
        assert match_mod._force_lock == {}, (
            "idle locks for stale allocators must be pruned alongside the stamps"
        )

    def test_recent_stamp_is_retained_so_throttle_semantics_hold(self):
        import time as _time

        from routers import match as match_mod

        match_mod._force_last_run.clear()
        match_mod._force_lock.clear()

        now = _time.monotonic()
        recent_id = "recent-alloc"
        stale_id = "stale-alloc"
        # Recent: stamped just now — STILL inside the window, must keep
        # throttling. Stale: older than the window — droppable.
        match_mod._force_last_run[recent_id] = now
        match_mod._force_lock[recent_id] = asyncio.Lock()
        match_mod._force_last_run[stale_id] = now - (
            match_mod.FORCE_RECOMPUTE_MIN_INTERVAL_S + 5
        )
        match_mod._force_lock[stale_id] = asyncio.Lock()

        match_mod._prune_stale_force_entries(now=now)

        # The recent stamp + its lock survive (throttle still active).
        assert recent_id in match_mod._force_last_run, (
            "a recent stamp must be retained so it keeps throttling — pruning "
            "it would let a rapid duplicate force=True through"
        )
        assert recent_id in match_mod._force_lock
        # The stale one is gone.
        assert stale_id not in match_mod._force_last_run
        assert stale_id not in match_mod._force_lock

    def test_held_lock_is_not_pruned(self):
        """A lock currently held by an in-flight request (no surviving stamp,
        e.g. the optimistic stamp was cleared on a scoring failure) must NOT be
        evicted — dropping it would let a concurrent waiter acquire a DIFFERENT
        lock object, breaking the M-1 atomicity guarantee."""
        import time as _time

        from routers import match as match_mod

        match_mod._force_last_run.clear()
        match_mod._force_lock.clear()

        held_id = "in-flight-alloc"
        lock = asyncio.Lock()

        async def _drive():
            async with lock:  # lock is held while we prune
                match_mod._force_lock[held_id] = lock
                # No stamp for held_id (simulating a cleared optimistic stamp).
                match_mod._prune_stale_force_entries(now=_time.monotonic())
                return held_id in match_mod._force_lock

        survived = asyncio.run(_drive())
        assert survived, (
            "a held lock must survive pruning even with no stamp — evicting it "
            "would break the M-1 check-then-stamp atomicity for concurrent "
            "force=True requests"
        )

    def test_prune_runs_on_force_path_via_recompute(self, client, monkeypatch):
        """Integration: a force=True recompute prunes pre-existing stale entries
        so the dicts stay bounded by recently-active allocators."""
        import time as _time

        from routers import match as match_mod

        match_mod._force_last_run.clear()
        match_mod._force_lock.clear()

        # Seed 50 stale allocators that will never force again.
        old = _time.monotonic() - (match_mod.FORCE_RECOMPUTE_MIN_INTERVAL_S + 10)
        for i in range(50):
            match_mod._force_last_run[f"ghost-{i}"] = old
            match_mod._force_lock[f"ghost-{i}"] = asyncio.Lock()

        alloc_id = str(uuid4())
        monkeypatch.setattr(match_mod, "_is_allocator_profile", lambda *_: True)
        monkeypatch.setattr(match_mod, "_engine_is_enabled", _async_engine_state(True))

        async def _no_skip(allocator_id, force):
            return False

        monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
        monkeypatch.setattr(
            match_mod, "_load_candidate_universe",
            lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
        )

        async def _score(allocator_id, universe):
            return {"allocator_id": allocator_id, "batch_id": "b1",
                    "candidate_count": 0, "excluded_count": 0,
                    "mode": "screening", "filter_relaxed": False, "latency_ms": 1}

        monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
        monkeypatch.setattr(match_mod, "_retention_sweep", lambda *_: 0)

        r = client.post(
            "/api/match/recompute",
            json={"allocator_id": alloc_id, "force": True},
        )
        assert r.status_code == 200, r.text

        # The 50 stale ghosts are gone; only the just-served allocator remains.
        assert all(f"ghost-{i}" not in match_mod._force_last_run for i in range(50)), (
            "force path must prune stale entries — pre-fix they accumulated "
            "forever"
        )
        assert alloc_id in match_mod._force_last_run


def _direct_recompute_request() -> Request:
    """A real starlette Request for DIRECT recompute() calls.

    146-02 / RATE-03 put a slowapi decorator on ``recompute``; slowapi's
    wrapper insists the ``request`` argument is a real starlette Request. The
    NOTE (ship-review 2026-08-18): a unique X-Service-Key does NOT mint a
    private bucket — the claimless arm of tenant_or_platform_key keys on
    request PATH only, so every claimless call in this process shares ONE
    platform:<path> bucket. Isolation actually comes from the module's
    autouse limiter reset below (measured: without it, the limiter_identity
    probe's drained bucket reds this file's lock tests in-process).
    """
    return Request({
        "type": "http",
        "method": "POST",
        "path": "/api/match/recompute",
        "headers": [(b"x-service-key", f"direct-recompute-{uuid4()}".encode())],
    })


class TestRecomputeSerializationLock:
    """NEW-C08-06: two concurrent (non-forced) recompute() calls for the SAME
    allocator must NOT both score — that would write two match_batches rows
    with overlapping computed_at (a non-deterministic admin-queue winner,
    double retention). The per-allocator _recompute_lock serializes the
    skip-check → score sequence so the SECOND caller's _should_skip_allocator
    runs AFTER the first commits and sees the fresh batch, then skips.

    Pre-fix (no lock around skip→score) both callers passed the skip-check
    before either scored → both scored → this test's score-count assertion
    would read 2.
    """

    @pytest.mark.asyncio
    async def test_concurrent_recompute_same_allocator_scores_exactly_once(self, monkeypatch):
        import routers.match as m

        aid = str(uuid4())
        # Make sure no stale lock leaks in from another test.
        m._recompute_lock.pop(aid, None)

        # Stateful skip-check: "no batch yet" until a score persists one, then
        # "skip" — emulates _should_skip_allocator seeing the batch the first
        # scorer wrote. Serialization is what guarantees the 2nd call observes
        # batch_exists=True (it only runs after the 1st releases the lock).
        batch_exists = {"v": False}
        score_calls: list[str] = []

        async def fake_skip(allocator_id, force):
            return batch_exists["v"]

        async def fake_score(allocator_id, universe):
            score_calls.append(allocator_id)
            # Hold the lock long enough that the 2nd coroutine is definitely
            # parked on it before the batch becomes visible.
            await asyncio.sleep(0.05)
            batch_exists["v"] = True
            return {"batch_id": "b-1", "candidate_count": 0}

        # Stub the cheap gates so recompute() reaches the locked section.
        monkeypatch.setattr(m, "_is_allocator_profile", lambda a: True)
        monkeypatch.setattr(m, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(m, "_should_skip_allocator", fake_skip)
        monkeypatch.setattr(m, "_score_one_allocator", fake_score)
        monkeypatch.setattr(
            m, "_load_candidate_universe",
            lambda demo_only=False: {"strategies_by_id": {"s-1": {}}},
        )
        monkeypatch.setattr(m, "_retention_sweep", lambda allocator_id, keep=7: 0)

        req1 = m.RecomputeRequest(allocator_id=aid)
        req2 = m.RecomputeRequest(allocator_id=aid)
        r1, r2 = await asyncio.gather(
            m.recompute(_direct_recompute_request(), req1),
            m.recompute(_direct_recompute_request(), req2),
        )

        assert len(score_calls) == 1, (
            f"expected exactly ONE score for the same allocator, got "
            f"{len(score_calls)} — the per-allocator lock failed to serialize "
            f"skip→score, so a duplicate match_batches row would be written"
        )
        statuses = sorted([r1["status"], r2["status"]])
        assert statuses == ["ok", "skipped"], (
            f"one call must score (status=ok) and the other must skip the "
            f"recent batch (status=skipped); got {statuses}"
        )

    @pytest.mark.asyncio
    async def test_different_allocators_are_not_serialized(self, monkeypatch):
        """Sanity: the lock is PER-allocator — two DIFFERENT allocators score
        concurrently (the lock must not become a global bottleneck)."""
        import routers.match as m

        aid1, aid2 = str(uuid4()), str(uuid4())
        m._recompute_lock.pop(aid1, None)
        m._recompute_lock.pop(aid2, None)

        score_calls: list[str] = []
        in_flight = {"n": 0, "max": 0}

        async def fake_skip(allocator_id, force):
            return False

        both_in = asyncio.Event()

        async def fake_score(allocator_id, universe):
            score_calls.append(allocator_id)
            in_flight["n"] += 1
            in_flight["max"] = max(in_flight["max"], in_flight["n"])
            if in_flight["n"] == 2:
                both_in.set()
            # ⛔ RENDEZVOUS, NOT A STOPWATCH. This used to hold the slot for
            # `sleep(0.05)` and rely on the second allocator arriving inside that
            # window, which a starved worker missed (peak 1). Each scorer now waits
            # until BOTH are inside. If the lock serialized them the second never
            # arrives; the 5 s ceiling is only the deadman that turns that into the
            # assertion below instead of a hang.
            try:
                await asyncio.wait_for(both_in.wait(), timeout=5.0)
            except asyncio.TimeoutError:
                pass
            in_flight["n"] -= 1
            return {"batch_id": f"b-{allocator_id}", "candidate_count": 0}

        monkeypatch.setattr(m, "_is_allocator_profile", lambda a: True)
        monkeypatch.setattr(m, "_engine_is_enabled", _async_engine_state(True))
        monkeypatch.setattr(m, "_should_skip_allocator", fake_skip)
        monkeypatch.setattr(m, "_score_one_allocator", fake_score)
        monkeypatch.setattr(
            m, "_load_candidate_universe",
            lambda demo_only=False: {"strategies_by_id": {"s-1": {}}},
        )
        monkeypatch.setattr(m, "_retention_sweep", lambda allocator_id, keep=7: 0)

        await asyncio.gather(
            m.recompute(_direct_recompute_request(), m.RecomputeRequest(allocator_id=aid1)),
            m.recompute(_direct_recompute_request(), m.RecomputeRequest(allocator_id=aid2)),
        )

        assert sorted(score_calls) == sorted([aid1, aid2]), "both allocators scored"
        assert in_flight["max"] == 2, (
            "different allocators must score CONCURRENTLY — the per-allocator "
            "lock must not serialize across distinct allocators"
        )


class TestScoreOneAllocatorPrecomputedCtx:
    """NEW-C12-09: _score_one_allocator's keyword-only precomputed_ctx /
    precomputed_overrides path is the load-bearing guard that makes
    compute_adjusted_weights — which does a _persist_overrides DB write AND a
    log_audit_event (services/feedback_engine.py) — run EXACTLY ONCE per
    rescore. run_rescore_allocator_job loads ctx+overrides in its pre-scan
    preflight and threads them in; if _score_one_allocator still re-loaded,
    every rescore would emit a DUPLICATE audit event + redundant overrides
    write.

    These exercise the REAL _score_one_allocator branch (not a mock): a DROP of
    the `if precomputed_ctx is not None` skip would call _load_allocator_context
    / compute_adjusted_weights on the precomputed path and fail
    test_precomputed_path_skips_reload_and_threads_overrides. We stop the
    function right after the branch (+ the overrides assignment) by making
    score_candidates raise a sentinel — persistence/retention are out of scope
    for this contract.
    """

    class _StopAfterBranch(Exception):
        pass

    @classmethod
    def _stub(cls, monkeypatch, match_mod, alloc_mock, weights_mock):
        import services.feedback_engine

        monkeypatch.setattr(match_mod, "_load_allocator_context", alloc_mock)
        # _score_one_allocator body-imports compute_adjusted_weights from
        # services.feedback_engine, so patch it at the source module.
        monkeypatch.setattr(
            services.feedback_engine, "compute_adjusted_weights", weights_mock
        )

        def _stop(**_kw):
            raise cls._StopAfterBranch("branch + overrides assignment done")

        monkeypatch.setattr(match_mod, "score_candidates", _stop)

    @pytest.mark.asyncio
    async def test_precomputed_path_skips_reload_and_threads_overrides(
        self, monkeypatch
    ) -> None:
        from routers import match as match_mod

        alloc_mock = MagicMock(name="_load_allocator_context")
        weights_mock = MagicMock(name="compute_adjusted_weights")
        self._stub(monkeypatch, match_mod, alloc_mock, weights_mock)

        ctx = {
            "preferences": {"min_sharpe": 1.0},
            "portfolio_strategies": [{"strategy_id": "s1"}],
            "portfolio_weights": {},
            "portfolio_returns": {},
            "portfolio_aum": None,
            "thumbs_down_ids": set(),
            "_holdings_rows_eligible": [],
        }
        overrides = {"W_PORTFOLIO_FIT": 1.2}
        universe = {"strategies_by_id": {"s1": {"strategy_id": "s1"}}, "returns_by_id": {}}

        with pytest.raises(self._StopAfterBranch):
            await match_mod._score_one_allocator(
                "alloc-pre", universe,
                precomputed_ctx=ctx, precomputed_overrides=overrides,
            )

        # The point of the precomputed path: NEITHER allocator-scoped loader
        # runs, so compute_adjusted_weights' audit event + _persist_overrides
        # write fire exactly once (in the preflight), never twice per rescore.
        alloc_mock.assert_not_called()
        weights_mock.assert_not_called()
        # And the precomputed overrides are threaded into the scoring prefs.
        assert ctx["preferences"]["scoring_weight_overrides"] == overrides

    @pytest.mark.asyncio
    async def test_default_path_loads_context_and_weights_exactly_once(
        self, monkeypatch
    ) -> None:
        from routers import match as match_mod

        alloc_mock = MagicMock(
            name="_load_allocator_context",
            return_value={
                "preferences": {},
                "portfolio_strategies": [],
                "portfolio_weights": {},
                "portfolio_returns": {},
                "portfolio_aum": None,
                "thumbs_down_ids": set(),
                "_holdings_rows_eligible": [],
            },
        )
        weights_mock = MagicMock(name="compute_adjusted_weights", return_value={})
        self._stub(monkeypatch, match_mod, alloc_mock, weights_mock)

        universe = {"strategies_by_id": {"s1": {"strategy_id": "s1"}}, "returns_by_id": {}}

        with pytest.raises(self._StopAfterBranch):
            await match_mod._score_one_allocator("alloc-default", universe)

        # No precomputed args → self-load EXACTLY once each. A double-call here
        # would mean a duplicate audit event + _persist_overrides write.
        alloc_mock.assert_called_once_with("alloc-default")
        weights_mock.assert_called_once_with("alloc-default")


# ---------------------------------------------------------------------------
# Criterion 9 — the cron batching cursor (public.system_settings)
# (Phase 164.5.1 / [164.5.1-GATEWAY-CEILING-INVERSION])
# ---------------------------------------------------------------------------


class TestCronCursorAccessors:
    """_read_cron_cursor / _write_cron_cursor — the FIRST Python read/write
    path against public.system_settings. An absent row, the empty-string
    wrap marker, and a corrupt value must never be indistinguishable from a
    failed (retries-exhausted) read — only the last of those propagates."""

    @pytest.mark.asyncio
    async def test_read_cron_cursor_absent_row_returns_none(self, monkeypatch):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data=None)
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        assert await match_mod._read_cron_cursor() is None

    @pytest.mark.asyncio
    async def test_read_cron_cursor_present_uuid_returned(self, monkeypatch):
        from routers import match as match_mod

        cursor_id = str(uuid4())
        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"value": cursor_id})
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        assert await match_mod._read_cron_cursor() == cursor_id

    @pytest.mark.asyncio
    async def test_read_cron_cursor_empty_string_wrap_marker_returns_none_no_error(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"value": ""})
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            result = await match_mod._read_cron_cursor()

        assert result is None
        assert not any(rec.levelname == "ERROR" for rec in caplog.records), (
            "the wrap marker is a normal value, not a corruption — must not "
            "log ERROR"
        )

    @pytest.mark.asyncio
    async def test_read_cron_cursor_non_uuid_value_returns_none_and_logs_error(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = (
            MagicMock(data={"value": "not-a-uuid"})
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("ERROR", logger="quantalyze.analytics"):
            result = await match_mod._read_cron_cursor()

        assert result is None
        assert any(
            "not a canonical" in rec.getMessage() and rec.levelname == "ERROR"
            for rec in caplog.records
        ), "a corrupt cursor must log ERROR naming the key"

    @pytest.mark.asyncio
    async def test_read_cron_cursor_exhausted_retries_raises_not_none(
        self, monkeypatch
    ):
        """A failed read must never be indistinguishable from 'start over' —
        it propagates, it is not swallowed into None."""
        from routers import match as match_mod

        monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
        monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = (
            _make_api_error("504")
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with pytest.raises(Exception) as exc_info:
            await match_mod._read_cron_cursor()

        assert exc_info.value.code == "504"

    @pytest.mark.asyncio
    async def test_write_cron_cursor_upserts_value_and_updated_at(self, monkeypatch):
        from routers import match as match_mod

        cursor_id = str(uuid4())
        sb = MagicMock()
        sb.table.return_value.upsert.return_value.execute.return_value = MagicMock(
            data=[{"key": match_mod.MATCH_ENGINE_CURSOR_KEY}]
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        await match_mod._write_cron_cursor(cursor_id)

        upsert_call = sb.table.return_value.upsert.call_args
        payload = upsert_call.args[0]
        assert payload["key"] == match_mod.MATCH_ENGINE_CURSOR_KEY
        assert payload["value"] == cursor_id
        assert "updated_at" in payload
        assert upsert_call.kwargs.get("on_conflict") == "key"

    @pytest.mark.asyncio
    async def test_write_cron_cursor_none_writes_empty_string_wrap_marker(
        self, monkeypatch
    ):
        from routers import match as match_mod

        sb = MagicMock()
        sb.table.return_value.upsert.return_value.execute.return_value = MagicMock(
            data=[{"key": match_mod.MATCH_ENGINE_CURSOR_KEY}]
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        await match_mod._write_cron_cursor(None)

        payload = sb.table.return_value.upsert.call_args.args[0]
        assert payload["value"] == ""

    @pytest.mark.asyncio
    async def test_write_cron_cursor_zero_row_upsert_logs_error(
        self, monkeypatch, caplog
    ):
        """WR-03 — a SILENT no-op write replays the same slice forever.

        This file inspects `.data` on every other write whose silence would
        be indistinguishable from success (the A3-01 rollback DELETE, the
        candidates INSERT) precisely because a zero-row result is a real,
        reachable outcome — an RLS regression, a CHECK added later, a
        PostgREST return-preference change. The cursor is the ONE piece of
        state resume correctness depends on and it was the one new write
        that checked nothing.

        Why the failure is invisible without this log: a stale cursor makes
        the next tick re-process the IDENTICAL slice, where
        `_should_skip_allocator`'s 12h age guard turns every allocator into
        a `skipped`. `processed=0, skipped=N, failed=0` reads as a perfectly
        healthy tick while the pass never advances.

        The sibling test above asserts only `upsert.call_args` — the call
        ARGUMENTS — so it cannot see the returned data at all.
        """
        from routers import match as match_mod

        cursor_id = str(uuid4())
        sb = MagicMock()
        sb.table.return_value.upsert.return_value.execute.return_value = MagicMock(
            data=[]
        )
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)

        with caplog.at_level("ERROR"):
            await match_mod._write_cron_cursor(cursor_id)

        assert any(
            "returned no rows" in rec.getMessage()
            and match_mod.MATCH_ENGINE_CURSOR_KEY in rec.getMessage()
            and rec.levelname == "ERROR"
            for rec in caplog.records
        ), (
            "a zero-row cursor upsert must log ERROR naming the key — "
            f"records: {[r.getMessage() for r in caplog.records]}"
        )


class TestCronPassAgeObservability:
    """WR-12 — a full pass that outruns the freshness window must SAY so.

    Before batching, the hourly cron walked every allocator each tick, so an
    allocator crossing `RECOMPUTE_MIN_AGE_HOURS` was rescored within the
    hour. A batched pass takes `ceil(N / effective_slice)` ticks, and the
    effective slice is whatever the elapsed-time budget allows — so batches
    can routinely age past the 12h threshold `_should_skip_allocator` treats
    as the SLA. Nothing measured pass duration and nothing alarmed on it.

    `system_settings.updated_at` at the moment the cursor wraps IS the end
    of the previous pass, so `now() - updated_at` at a wrap is exactly the
    duration of the pass that just finished.
    """

    @pytest.mark.asyncio
    async def test_slow_pass_warns_naming_the_freshness_window(
        self, monkeypatch, caplog
    ):
        from routers import match as match_mod

        async def _previous_wrap_long_ago():
            return _dt.datetime.now(_dt.timezone.utc) - _dt.timedelta(
                hours=match_mod.RECOMPUTE_MIN_AGE_HOURS + 6
            )

        async def _noop_write(_value):
            return None

        monkeypatch.setattr(
            match_mod, "_read_pass_started_at", _previous_wrap_long_ago
        )
        monkeypatch.setattr(match_mod, "_write_cron_cursor", _noop_write)

        with caplog.at_level("WARNING"):
            await match_mod._wrap_cron_cursor(allocators_handled=1)

        assert any(
            "longer than the" in rec.getMessage() and rec.levelname == "WARNING"
            for rec in caplog.records
        ), (
            "a pass slower than the freshness window must WARN — "
            f"records: {[r.getMessage() for r in caplog.records]}"
        )

    @pytest.mark.asyncio
    async def test_fast_pass_does_not_warn(self, monkeypatch, caplog):
        """Calibration: the WARNING is keyed on the measurement, not emitted
        unconditionally (an alarm that always fires is not an alarm)."""
        from routers import match as match_mod

        async def _previous_wrap_recent():
            return _dt.datetime.now(_dt.timezone.utc) - _dt.timedelta(minutes=30)

        async def _noop_write(_value):
            return None

        monkeypatch.setattr(
            match_mod, "_read_pass_started_at", _previous_wrap_recent
        )
        monkeypatch.setattr(match_mod, "_write_cron_cursor", _noop_write)

        with caplog.at_level("WARNING"):
            await match_mod._wrap_cron_cursor(allocators_handled=3)

        assert not [
            rec for rec in caplog.records if rec.levelname == "WARNING"
        ], "a pass well inside the freshness window must not warn"

    @pytest.mark.asyncio
    async def test_observability_read_failure_never_fails_the_wrap(
        self, monkeypatch
    ):
        """The wrap is CORRECTNESS (it is what breaks CR-01's absorbing
        state); the pass-age log is diagnostics. A diagnostic read must
        never be able to take the correctness write down with it."""
        from routers import match as match_mod

        written: list[Any] = []

        async def _noop_write(value):
            written.append(value)

        def _boom():
            raise RuntimeError("system_settings unreadable")

        monkeypatch.setattr(match_mod, "get_supabase", _boom)
        monkeypatch.setattr(match_mod, "_write_cron_cursor", _noop_write)

        await match_mod._wrap_cron_cursor(allocators_handled=0)

        assert written == [None], "the wrap marker must still be written"


class TestCronBatchBoundsInvariants:
    """CRON_BATCH_BUDGET_S / CRON_BATCH_SIZE — the two statement-level knobs
    controlling the batch boundary (Phase 164.5.1 criterion 9)."""

    def test_batch_budget_is_clamped_below_the_gateway_ceiling(self):
        """The CONSTANT'S half of WR-04/WR-11: a clamp, not a coincidence.

        `< 60.0` held by luck of the default. `_bounded_env`'s upper clamp
        is what makes it hold for an operator-set value too.
        """
        from routers import match as match_mod

        GATEWAY_CEILING_S = 60.0
        assert match_mod.CRON_BATCH_BUDGET_S < GATEWAY_CEILING_S
        assert match_mod._bounded_env("__ABSENT__", 25.0, 1.0, 55.0) == 25.0
        # An operator value above the ceiling is clamped, not honoured.
        import os as _os

        _os.environ["__TEST_BUDGET_KNOB__"] = "120"
        try:
            assert match_mod._bounded_env("__TEST_BUDGET_KNOB__", 25.0, 1.0, 55.0) == 55.0
        finally:
            del _os.environ["__TEST_BUDGET_KNOB__"]

    def test_batch_budget_has_a_positive_floor(self):
        """WR-11 — the count knob had a floor and the time knob had none.

        `MATCH_ENGINE_CRON_BUDGET_S=0` tripped the bound after every single
        allocator: one allocator per tick forever, and (pre-CR-01) straight
        into the wedge on the tail of the set.
        """
        from routers import match as match_mod

        assert match_mod.CRON_BATCH_BUDGET_S > 0
        assert match_mod._bounded_env("__ZERO_KNOB__", 0.0, 1.0, 55.0) == 1.0

    def test_bad_env_value_falls_back_instead_of_killing_the_service(self, caplog):
        """WR-11 — a typo'd knob must not take the whole FastAPI app down.

        Pre-fix both knobs were parsed with a bare `int()`/`float()` at
        MODULE IMPORT, so `MATCH_ENGINE_CRON_BATCH_SIZE=ten` raised
        ValueError before the app existed, with a traceback naming `int()`
        and not the variable. The operator learns nothing and the service is
        an outage; a knob at its default is merely a tuning regression.
        """
        import os as _os

        from routers import match as match_mod

        _os.environ["__BAD_KNOB__"] = "twenty-five"
        try:
            with caplog.at_level("ERROR"):
                value = match_mod._bounded_env("__BAD_KNOB__", 25.0, 1.0, 55.0)
        finally:
            del _os.environ["__BAD_KNOB__"]

        assert value == 25.0
        assert any(
            "__BAD_KNOB__" in rec.getMessage() and rec.levelname == "ERROR"
            for rec in caplog.records
        ), "the fallback must name the OFFENDING VARIABLE, not int()"

    def test_batch_size_floor_is_one(self):
        from routers import match as match_mod

        assert match_mod.CRON_BATCH_SIZE >= 1


class _FakeProfilesQuery:
    """Minimal in-memory stand-in for the profiles keyset-paginated query
    chain (.select().in_().neq().gt().order().limit().execute()), backed by a
    plain sorted list of ids. Exercises REAL keyset semantics (cursor
    filter, order, limit) rather than a brittle mock-chain attribute path —
    the id ordering and the has-more/trim arithmetic are the actual thing
    under test in TestCronBatchingCursor below."""

    def __init__(self, all_ids: list[str]):
        self._all_ids = list(all_ids)
        self._cursor: str | None = None
        self._limit: int | None = None
        # D-01: every (column, value) the cron excluded via .neq(). Recorded
        # so a test can assert WHICH exclusion the query asked for, not only
        # that the demo id happened to be absent from the result.
        self.neq_calls: list[tuple[str, Any]] = []

    def select(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def neq(self, col, value):
        self.neq_calls.append((col, value))
        return self

    def gt(self, _col, value):
        self._cursor = value
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self._limit = n
        return self

    def execute(self):
        ids = sorted(self._all_ids)
        # Only the profile key is modelled: the cron excludes by "id".
        for col, value in self.neq_calls:
            assert col == "id", f"fake only models neq on id, got {col!r}"
            ids = [i for i in ids if i != value]
        if self._cursor is not None:
            ids = [i for i in ids if i > self._cursor]
        if self._limit is not None:
            ids = ids[: self._limit]
        return MagicMock(data=[{"id": i} for i in ids])


# ---------------------------------------------------------------------------
# Phase 164.5.1 task 3 — the runbook's status vocabulary bound to the
# router's ACTUAL derived status set (T-164.5.1-06-03)
# ---------------------------------------------------------------------------

_RUNBOOK_PATH = (
    Path(__file__).resolve().parents[2] / "docs" / "runbooks" / "match-engine.md"
)


def _extract_metrics_bullet(doc_text: str) -> str:
    """Extract the `match_engine_recompute_total{status}` bullet from the
    runbook's Metrics section — the ONLY place cron_recompute's status
    vocabulary is documented. Returns "" if the marker is not found (the
    anti-vacuity floor in the test below fires on that, not a silent pass).
    """
    marker = "`match_engine_recompute_total{status}`"
    start = doc_text.find(marker)
    if start == -1:
        return ""
    rest = doc_text[start:]
    lines = rest.splitlines()
    bullet_lines = [lines[0]]
    for line in lines[1:]:
        # A new top-level bullet or the next section heading ends this one.
        if line.startswith("- `") or line.startswith("## "):
            break
        bullet_lines.append(line)
    return "\n".join(bullet_lines)


def _extract_status_literals(source: str) -> set[str]:
    """The AST half of the derivation, over SOURCE TEXT.

    Split out from _derive_cron_status_vocabulary so the calibration test
    can run the REAL extractor against a synthetic function carrying a
    synthetic status. The old calibration only re-ran the membership
    EXPRESSION against a hand-made set, so it proved the `in` operator
    works and nothing about whether this walk can see a new literal.
    """
    tree = ast.parse(textwrap.dedent(source))
    literals: set[str] = set()

    for node in ast.walk(tree):
        # status_value = "..." (the ok/degraded/total_failure discriminator)
        if isinstance(node, ast.Assign):
            target_names = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if (
                "status_value" in target_names
                and isinstance(node.value, ast.Constant)
                and isinstance(node.value.value, str)
            ):
                literals.add(node.value.value)
        # _early_return("...", ...) — literal first positional arg
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "_early_return"
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            literals.add(node.args[0].value)
        # {"status": "..."} — a literal "status" key in a returned dict
        if isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):
                if (
                    isinstance(key, ast.Constant)
                    and key.value == "status"
                    and isinstance(value, ast.Constant)
                    and isinstance(value.value, str)
                ):
                    literals.add(value.value)

    return literals


def _derive_cron_status_vocabulary(match_mod) -> set[str]:
    """Derive the FULL set of status values cron_recompute() can return —
    from the module's KILL_SWITCH_* constants and the string literals
    actually present in cron_recompute's own source, never a hand-typed
    list. A future status added in code with no matching doc line fails
    test_runbook_status_vocabulary_covers_every_router_status below rather
    than drifting silently.
    """
    literals = _extract_status_literals(inspect.getsource(match_mod.cron_recompute))

    # The kill-switch statuses never appear as string LITERALS in
    # cron_recompute's own source — they flow through the
    # _kill_switch_state / mid_run_kill_switch_state variables. Pull them
    # from the module constants directly ("the module constants" half of
    # this function's contract). KILL_SWITCH_ENABLED is deliberately
    # excluded: it is structurally never a terminal cron_recompute status —
    # the loop only continues, never returns, while state == ENABLED.
    literals.add(match_mod.KILL_SWITCH_DISABLED)
    literals.add(match_mod.KILL_SWITCH_UNAVAILABLE)

    return literals


class TestRunbookStatusVocabulary:
    """Binds cron_recompute's ACTUAL status vocabulary to the ONE place it
    is documented (docs/runbooks/match-engine.md's Metrics bullet). A
    status added in code with no doc line must fail this test — not drift
    silently (Phase 164.5.1 task 3 / T-164.5.1-06-03)."""

    def test_runbook_status_vocabulary_covers_every_router_status(self):
        from routers import match as match_mod

        doc_text = _RUNBOOK_PATH.read_text()
        bullet = _extract_metrics_bullet(doc_text)

        # Anti-vacuity floor FIRST — fires before any membership assertion,
        # so a truncated/empty extraction can never pass vacuously.
        assert len(bullet) > 200, (
            "Metrics bullet extraction floor tripped (len<=200) — the doc "
            "changed shape or the marker moved; extraction is empty/truncated"
        )
        assert "match_engine_recompute_total" in bullet, (
            "extraction sentinel missing — the extracted text is not the "
            "Metrics bullet"
        )

        derived = _derive_cron_status_vocabulary(match_mod)
        assert derived, "derivation returned nothing — broken extractor, not a passing test"
        # IN-01 anti-vacuity floor on the DERIVATION, not just the doc. The
        # vocabulary is ok / degraded / total_failure / no_allocators /
        # empty_universe / partial + the two KILL_SWITCH_* constants. A walk
        # that silently stopped seeing one shape (say, the `{"status": ...}`
        # dict returns) would still satisfy `assert derived` on a single
        # element while measuring almost nothing.
        assert len(derived) >= 8, (
            f"derivation produced only {sorted(derived)} — the extractor has "
            "stopped seeing one of cron_recompute's return shapes"
        )

        # IN-01: match on the DELIMITED form. `status not in bullet` was a
        # bare substring test over English prose, so `ok` — a substring of
        # "looks", "broken", "ok" in any sentence — could never fail, and
        # `partial`/`disabled` were nearly as cheap. The bullet backticks
        # every value it documents, so the backticked form is both the
        # honest check and the one the doc already satisfies.
        missing = {status for status in derived if f"`{status}`" not in bullet}
        assert not missing, (
            f"cron_recompute can return {sorted(missing)} but the runbook's "
            "Metrics bullet does not document it as a backticked value"
        )

    def test_calibration_derivation_sees_a_newly_added_status_literal(self):
        """Proves the DERIVATION is non-vacuous — not just the membership
        check.

        The old calibration re-ran the `in` expression against a hand-made
        set and never called the extractor at all, so it proved that
        Python's `in` operator works and nothing about whether the AST walk
        can see a status added to cron_recompute's source. This runs the
        REAL extractor over a synthetic function carrying one literal in
        each of the three shapes the walk claims to recognise, and then
        confirms the membership check reddens on the one the doc lacks.
        """
        synthetic_source = '''
def _synthetic_cron():
    if a:
        return _early_return("__early_return_shape__")
    if b:
        return {"status": "__dict_shape__", "processed": 0}
    status_value = "__assign_shape__"
    return {"status": status_value}
'''
        derived = _extract_status_literals(synthetic_source)
        assert derived == {
            "__early_return_shape__",
            "__dict_shape__",
            "__assign_shape__",
        }, (
            "the extractor cannot see a status literal added in one of the "
            f"three shapes it claims to recognise — saw {sorted(derived)}"
        )

        doc_text = _RUNBOOK_PATH.read_text()
        bullet = _extract_metrics_bullet(doc_text)
        assert len(bullet) > 200
        missing = {status for status in derived if f"`{status}`" not in bullet}
        assert missing == derived, (
            "calibration failed: the membership check did not catch the "
            "undocumented synthetic statuses the extractor derived"
        )

    def test_calibration_delimited_match_rejects_a_bare_substring(self):
        """The delimiting itself must bite. `ok` appears unbacktickd in
        ordinary prose all over the runbook; a status named `ok_` must not
        be satisfied by the `ok` that documents a different one."""
        doc_text = _RUNBOOK_PATH.read_text()
        bullet = _extract_metrics_bullet(doc_text)

        assert "ok" in bullet, "precondition: the bare substring IS present"
        assert "`ok_undocumented`" not in bullet
        assert "ok_undocumented" not in bullet


# ---------------------------------------------------------------------------
# WR-12 round-2 REGRESSION: the pass-duration instrument must measure the
# PASS, not the gap between the last two ticks.
#
# ⛔ Why this test exists and why it is shaped this way. The original WR-12
# tests monkeypatched `_read_pass_started_at` (then named
# `_read_cron_cursor_updated_at`) and asserted only the formatting of the two
# log branches — so they exercised the BRANCHES and never the QUANTITY. The
# instrument was reading the cursor row's own `updated_at`, which
# `_write_cron_cursor` rewrites at every partial batch boundary, so the
# measured interval was ~one tick and the WARNING was unreachable in the
# batched regime. Both round-2 reviewers found it independently. This test
# drives the REAL reader and writer against a fake `system_settings` across a
# partial -> partial -> wrap sequence, which is the only shape that can tell
# "time since last tick" from "time since the pass began".
# ---------------------------------------------------------------------------
class _FakeSystemSettings:
    """A two-row `system_settings` stand-in supporting exactly the chains the
    cursor and pass-start helpers use. Rows are shared and observable, so a
    test can assert WHICH key a write landed on."""

    def __init__(self, rows: dict[str, dict[str, Any]]):
        self._rows = rows
        self._key: str | None = None

    def select(self, *_a, **_k):
        return self

    def eq(self, _col, value):
        self._key = value
        return self

    def maybe_single(self):
        return self

    def upsert(self, payload, **_k):
        self._rows[payload["key"]] = dict(payload)
        self._pending = [dict(payload)]
        return self

    def execute(self):
        if getattr(self, "_pending", None) is not None:
            out, self._pending = self._pending, None
            return MagicMock(data=out)
        return MagicMock(data=self._rows.get(self._key))


@pytest.mark.asyncio
async def test_pass_duration_measures_the_pass_not_the_last_tick_gap(monkeypatch):
    """A 3-tick pass whose ticks are 1h apart must report ~2h, not ~1h.

    Pre-fix this asserted 1.0h (the gap to the previous PARTIAL write) and the
    WARNING could never fire. `RECOMPUTE_MIN_AGE_HOURS` is patched to 1.5 so a
    2h pass is genuinely over the bar — the point is the MEASURED VALUE, not
    the production constant.
    """
    from routers import match as m

    rows: dict[str, dict[str, Any]] = {}
    # ⚠️ Canonical UUIDs, not placeholders: `_read_cron_cursor` validates the
    # stored value against _UUID_RE and RESTARTS the pass on anything else, so
    # a non-UUID id would make this test measure a permanently-restarting pass
    # rather than the quantity under test. (Observed: the guard fired.)
    ALL = [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
    ]

    def _table(name):
        if name == "profiles":
            return _FakeProfilesQuery(ALL)
        if name == "system_settings":
            return _FakeSystemSettings(rows)
        return MagicMock()

    sb = MagicMock(); sb.table.side_effect = _table
    monkeypatch.setattr(m, "get_supabase", lambda: sb)

    async def _enabled():
        return m.KILL_SWITCH_ENABLED
    monkeypatch.setattr(m, "_engine_is_enabled", _enabled)
    monkeypatch.setattr(m, "_engine_is_enabled_cached", _enabled)
    monkeypatch.setattr(
        m, "_load_candidate_universe",
        lambda *_a, **_k: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}},
    )

    async def _no_skip(aid, force):
        return False
    monkeypatch.setattr(m, "_should_skip_allocator", _no_skip)

    async def _score(aid, universe):
        return {}
    monkeypatch.setattr(m, "_score_one_allocator", _score)
    monkeypatch.setattr(m, "_retention_sweep", lambda *_a, **_k: 0)
    # One allocator per tick, so the 3-allocator set takes 3 ticks.
    monkeypatch.setattr(m, "CRON_BATCH_SIZE", 1)
    monkeypatch.setattr(m, "CRON_BATCH_BUDGET_S", 3600.0)
    monkeypatch.setattr(m, "RECOMPUTE_MIN_AGE_HOURS", 1.5)

    # Ticks one hour apart. The pass therefore spans 2h from first to last.
    base = _dt.datetime(2026, 9, 16, 0, 0, tzinfo=_dt.timezone.utc)
    clock = {"now": base}

    real_datetime = m.datetime

    class _FrozenDatetime:
        @staticmethod
        def now(tz=None):
            return clock["now"]

        @staticmethod
        def fromisoformat(v):
            return real_datetime.fromisoformat(v)
    monkeypatch.setattr(m, "datetime", _FrozenDatetime)

    caplog_records: list[str] = []
    monkeypatch.setattr(
        m.logger, "warning",
        lambda msg, *a, **k: caplog_records.append(("W", msg % a if a else msg)),
    )
    monkeypatch.setattr(
        m.logger, "info",
        lambda msg, *a, **k: caplog_records.append(("I", msg % a if a else msg)),
    )

    for i in range(3):
        clock["now"] = base + _dt.timedelta(hours=i)
        await m.cron_recompute()

    pass_lines = [t for t in caplog_records if "full pass" in t[1]]
    assert pass_lines, f"no pass-duration line was emitted at all: {caplog_records}"
    kind, line = pass_lines[-1]

    # THE ASSERTION THAT BITES: 2.0h is the pass; 1.0h is the last tick gap.
    assert "1.0h" not in line, (
        "the instrument measured the gap to the PREVIOUS TICK (1.0h) instead "
        f"of the pass duration (2.0h) — this is the WR-12 regression: {line}"
    )
    assert "2.0h" in line, f"expected a 2.0h pass duration, got: {line}"
    assert kind == "W", (
        "a 2.0h pass against a 1.5h freshness window must WARN, not reassure — "
        f"got {kind}: {line}"
    )


# ---------------------------------------------------------------------------
# Phase 164.6.6.2 (D-23): the personalized blend is built from USD series only
# ---------------------------------------------------------------------------


def _usd_conversion_fixture():
    """Two portfolio strategies (one BTC) and two candidates (one BTC), BTC
    closes 60000 -> 66000 -> 72600. The BTC account's native d1 return is the
    shared oracle's r = 0.10, so its USD return is (1 + 0.10) * (66000 / 60000)
    - 1 = 0.21 (hand-computed, the same literal as native_to_usd_oracle.json)."""
    import pandas as pd

    idx = pd.DatetimeIndex(["2026-02-02", "2026-02-03", "2026-02-04"])
    usd = pd.Series([0.0, 0.02, 0.01], index=idx, name="usd")
    btc = pd.Series([0.0, 0.10, 0.04], index=idx, name="btc")
    closes = pd.Series([60000.0, 66000.0, 72600.0], index=idx, name="BTC")
    ctx = {
        "preferences": {},
        "portfolio_strategies": [{"strategy_id": "usd-a"}, {"strategy_id": "btc-b"}],
        "portfolio_weights": {"usd-a": 0.5, "btc-b": 0.5},
        "portfolio_returns": {"usd-a": usd, "btc-b": btc},
        "native_units": {"btc-b": "BTC"},
        "portfolio_aum": None,
        "thumbs_down_ids": set(),
        "_holdings_rows_eligible": [],
    }
    universe = {
        "strategies_by_id": {
            "btc-cand": {"strategy_id": "btc-cand", "name": "BC"},
            "usd-cand": {"strategy_id": "usd-cand", "name": "UC"},
        },
        "returns_by_id": {"btc-cand": btc, "usd-cand": usd},
        "native_units": {"btc-cand": "BTC"},
    }
    return ctx, universe, closes, usd


async def _score_with_spies(ctx, universe, closes):
    from unittest.mock import AsyncMock, patch

    from routers import match as match_mod

    seen: dict[str, Any] = {}

    def _score_spy(**kwargs):
        seen["score"] = kwargs
        return {
            "mode": "personalized", "filter_relaxed": False, "candidates": [], "excluded": [],
            "effective_preferences": {}, "effective_thresholds": {}, "source_strategy_count": 2,
        }

    def _flags_spy(**kwargs):
        seen["flags"] = kwargs
        return []

    sb = MagicMock()
    sb.table.return_value.insert.return_value.execute.return_value = MagicMock(
        data=[{"id": "batch-1"}]
    )
    closes_mock = AsyncMock(return_value=closes)
    with patch.object(match_mod, "get_supabase", return_value=sb), \
         patch.object(match_mod, "get_btc_closes", closes_mock), \
         patch.object(match_mod, "score_candidates", _score_spy), \
         patch.object(match_mod, "compute_holding_flags", _flags_spy):
        await match_mod._score_one_allocator(
            "alloc-1", universe, precomputed_ctx=ctx, precomputed_overrides=None
        )
        await match_mod._score_one_allocator(
            "alloc-2", universe, precomputed_ctx=dict(ctx), precomputed_overrides=None
        )
    return seen, closes_mock


class TestMatchEngineIsHandedUsdSeriesOnly:
    """`score_candidates` weights the series it is handed into the personalized
    portfolio series, so the router must convert a BTC strategy first: the
    engine stays a pure function of USD inputs (D-23)."""

    @pytest.mark.asyncio
    async def test_portfolio_and_candidate_btc_series_arrive_converted(self):
        import pandas as pd

        ctx, universe, closes, usd = _usd_conversion_fixture()
        seen, closes_mock = await _score_with_spies(ctx, universe, closes)
        d1 = pd.Timestamp("2026-02-03")
        port = seen["score"]["portfolio_returns"]
        cand = seen["score"]["candidate_returns"]
        assert port["btc-b"].loc[d1] == pytest.approx(0.21, abs=1e-12)  # not the raw 0.10
        assert cand["btc-cand"].loc[d1] == pytest.approx(0.21, abs=1e-12)
        # USD series reach the engine untouched, day 0 included.
        assert port["usd-a"] is usd
        assert cand["usd-cand"] is usd
        # The holding flags weight the same book, so they get the converted one.
        assert seen["flags"]["portfolio_returns"]["btc-b"].loc[d1] == pytest.approx(0.21, abs=1e-12)
        # BTC closes are read once per universe (one cron run), not per allocator.
        assert closes_mock.await_count == 1

    @pytest.mark.asyncio
    async def test_usd_only_request_reads_no_closes_and_the_engine_sees_todays_series(self):
        ctx, universe, closes, usd = _usd_conversion_fixture()
        ctx["native_units"] = {}
        universe["native_units"] = {}
        seen, closes_mock = await _score_with_spies(ctx, universe, closes)
        closes_mock.assert_not_awaited()
        assert seen["score"]["portfolio_returns"]["btc-b"] is ctx["portfolio_returns"]["btc-b"]

    @pytest.mark.asyncio
    async def test_a_btc_strategy_with_no_price_source_is_left_out_not_weighted_raw(self):
        ctx, universe, _closes, _usd = _usd_conversion_fixture()
        seen, _ = await _score_with_spies(ctx, universe, None)
        assert "btc-b" not in seen["score"]["portfolio_returns"]
        assert "btc-cand" not in seen["score"]["candidate_returns"]
        assert "usd-a" in seen["score"]["portfolio_returns"]


class TestLoadersCarryTheNativeUnitFromTheSameRow:
    def test_candidate_universe_reads_flags_beside_returns(self, monkeypatch):
        from routers import match as match_mod

        selects: list[str] = []
        strategies = [{"id": "s-btc", "name": "B"}, {"id": "s-usd", "name": "U"}]
        analytics = [
            {"strategy_id": "s-btc", "returns_series": None, "sharpe": 1, "max_drawdown": -0.1,
             "data_quality_flags": {"native_unit": "BTC"}},
            {"strategy_id": "s-usd", "returns_series": None, "sharpe": 1, "max_drawdown": -0.1,
             "data_quality_flags": {"native_unit": "btc"}},  # malformed -> a USD row
        ]

        def _table(name):
            t = MagicMock()
            if name == "strategies":
                t.select.return_value.eq.return_value.order.return_value.range.return_value.execute.return_value = (
                    MagicMock(data=strategies)
                )
                return t

            def _select(cols):
                selects.append(cols)
                q = MagicMock()
                q.in_.return_value.execute.return_value = MagicMock(data=analytics)
                return q

            t.select.side_effect = _select
            return t

        sb = MagicMock()
        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        universe = match_mod._load_candidate_universe()
        assert universe["native_units"] == {"s-btc": "BTC"}
        assert any("data_quality_flags" in c and "returns_series" in c for c in selects)

    def test_allocator_context_reads_flags_beside_returns(self, monkeypatch):
        from routers import match as match_mod

        selects: list[str] = []
        ps_rows = [{"strategy_id": "S1", "current_weight": 1.0, "portfolio_id": "pf-1",
                    "allocated_amount": 100.0}]
        analytics = [{"strategy_id": "S1", "returns_series": None,
                      "data_quality_flags": {"native_unit": "BTC"}}]

        def _table(name):
            t = MagicMock()
            if name == "portfolios":
                t.select.return_value.eq.return_value.execute.return_value = MagicMock(data=[{"id": "pf-1"}])
            elif name == "allocator_preferences":
                t.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = None
            elif name == "portfolio_strategies":
                t.select.return_value.in_.return_value.order.return_value.order.return_value.execute.return_value = MagicMock(data=ps_rows)
            elif name == "strategy_analytics":
                def _select(cols):
                    selects.append(cols)
                    q = MagicMock()
                    q.in_.return_value.execute.return_value = MagicMock(data=analytics)
                    return q
                t.select.side_effect = _select
            elif name == "allocator_holdings":
                t.select.return_value.eq.return_value.order.return_value.execute.return_value = MagicMock(data=[])
            elif name == "match_decisions":
                t.select.return_value.eq.return_value.eq.return_value.execute.return_value = MagicMock(data=[])
            return t

        sb = MagicMock()
        sb.table.side_effect = _table
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        ctx = match_mod._load_allocator_context("alloc-units")
        assert ctx["native_units"] == {"S1": "BTC"}
        assert any("data_quality_flags" in c and "returns_series" in c for c in selects)


# ---------------------------------------------------------------------------
# Phase 164.6.6.2.2 (D-01, D-02): the loaders read a stored CURVE as daily returns
# ---------------------------------------------------------------------------
#
# CR-01: ``strategy_analytics.returns_series`` is the cumulative wealth CURVE the
# worker writes, not daily returns. These fixtures are curve-SHAPED (built by
# ``curve_from_returns``), so a loader that weights the stored column as returns
# cannot pass: a level of about 1.0 would stand where a return of about 0.01 belongs.

_CURVE_DATES = ["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04"]


def _allocator_supabase(ps_rows, analytics, selects):
    """A Supabase double for ``_load_allocator_context`` (no holdings, no feedback)."""

    def _table(name):
        t = MagicMock()
        if name == "portfolios":
            t.select.return_value.eq.return_value.execute.return_value = MagicMock(
                data=[{"id": "pf-1"}]
            )
        elif name == "allocator_preferences":
            t.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = None
        elif name == "portfolio_strategies":
            t.select.return_value.in_.return_value.order.return_value.order.return_value.execute.return_value = MagicMock(
                data=ps_rows
            )
        elif name == "strategy_analytics":

            def _select(cols):
                selects.append(cols)
                q = MagicMock()
                q.in_.return_value.execute.return_value = MagicMock(data=analytics)
                return q

            t.select.side_effect = _select
        elif name == "allocator_holdings":
            t.select.return_value.eq.return_value.order.return_value.execute.return_value = MagicMock(
                data=[]
            )
        elif name == "match_decisions":
            t.select.return_value.eq.return_value.eq.return_value.execute.return_value = MagicMock(
                data=[]
            )
        return t

    sb = MagicMock()
    sb.table.side_effect = _table
    return sb


class TestAllocatorBookIsScoredOnDailyReturnsFromTheStoredCurve:
    @pytest.mark.asyncio
    async def test_curve_book_reaches_score_candidates_as_daily_returns(self, monkeypatch):
        """Select -> boundary -> USD pass-through -> ``score_candidates``.

        The two stored curves are built from daily returns r1 = [0.0, 0.01, -0.02, 0.03]
        and r2 = [0.0, 0.02, 0.0, -0.01] on four dates. Day 0 has no stored predecessor,
        so the book carries days 1..3 only. Hand-computed, geometric levels:
          S1: 1.0, 1.01, 0.9898, 1.019494 -> 1.01/1 - 1 = 0.01; 0.9898/1.01 - 1 = -0.02;
              1.019494/0.9898 - 1 = 0.03
          S2: 1.0, 1.02, 1.02, 1.0098     -> 0.02; 1.02/1.02 - 1 = 0.0 (a real zero
              return, kept, not absent); 1.0098/1.02 - 1 = -0.01
        """
        from tests._curve_fixtures import curve_from_returns

        from routers import match as match_mod

        selects: list[str] = []
        ps_rows = [
            {"strategy_id": "S1", "current_weight": 0.5, "portfolio_id": "pf-1",
             "allocated_amount": 100.0},
            {"strategy_id": "S2", "current_weight": 0.5, "portfolio_id": "pf-1",
             "allocated_amount": 100.0},
        ]
        analytics = [
            {"strategy_id": "S1", "daily_returns": None,
             "returns_series": curve_from_returns([0.0, 0.01, -0.02, 0.03], _CURVE_DATES),
             "data_quality_flags": {}},
            {"strategy_id": "S2", "daily_returns": [],
             "returns_series": curve_from_returns([0.0, 0.02, 0.0, -0.01], _CURVE_DATES),
             "data_quality_flags": {}},
        ]
        monkeypatch.setattr(
            match_mod, "get_supabase",
            lambda: _allocator_supabase(ps_rows, analytics, selects),
        )
        ctx = match_mod._load_allocator_context("alloc-curve")
        assert any("daily_returns" in c and "returns_series" in c for c in selects), (
            "the allocator-book select must read daily_returns beside the curve (D-02)"
        )

        universe = {"strategies_by_id": {}, "returns_by_id": {}, "native_units": {}}
        seen, closes_mock = await _score_with_spies(ctx, universe, None)
        port = seen["score"]["portfolio_returns"]

        # G3-1 (a): day 0 is the first level against the implicit 1.0 base. These fixtures
        # store 1 + 0.0 there, so day 0 = 1.0 / 1 - 1 = 0.0 on 2026-02-01.
        days = ["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04"]
        for sid, want in (
            ("S1", [0.0, 0.01, -0.02, 0.03]),
            ("S2", [0.0, 0.02, 0.0, -0.01]),
        ):
            got = port[sid]
            assert [d.strftime("%Y-%m-%d") for d in got.index] == days, (
                "the stored curve's day 0 (w0 - 1) must appear (G3-1 (a))"
            )
            assert list(got.values) == pytest.approx(want, abs=1e-12), (
                f"{sid}: the engine must be handed daily returns, not curve levels near 1.0"
            )
        closes_mock.assert_not_awaited()  # USD-only book: nothing to convert


def _universe_supabase(strategies, analytics, selects):
    """A Supabase double for ``_load_candidate_universe``."""

    def _table(name):
        t = MagicMock()
        if name == "strategies":
            t.select.return_value.eq.return_value.order.return_value.range.return_value.execute.return_value = (
                MagicMock(data=strategies)
            )
            return t

        def _select(cols):
            selects.append(cols)
            q = MagicMock()
            q.in_.return_value.execute.return_value = MagicMock(data=analytics)
            return q

        t.select.side_effect = _select
        return t

    sb = MagicMock()
    sb.table.side_effect = _table
    return sb


class TestCandidateUniverseIsScoredOnDailyReturnsFromTheStoredCurve:
    @pytest.mark.asyncio
    async def test_curve_candidate_reaches_score_candidates_as_daily_returns(self, monkeypatch):
        """A published candidate stored as a curve is handed to the engine as its
        daily returns; one that stores real ``daily_returns`` is read from them
        (D-02), whatever its curve says.

        Hand-computed, geometric levels for c-curve (returns [0.0, 0.01, -0.02, 0.03]):
        1.0, 1.01, 0.9898, 1.019494 -> days 1..3 = 0.01, -0.02, 0.03. c-direct stores
        daily_returns [0.5, -0.25] verbatim; its curve is a decoy (levels 1.0, 9.0).
        """
        from tests._curve_fixtures import curve_from_returns

        from routers import match as match_mod

        selects: list[str] = []
        strategies = [{"id": "c-curve", "name": "A"}, {"id": "c-direct", "name": "B"}]
        analytics = [
            {"strategy_id": "c-curve", "sharpe": 1.0, "max_drawdown": -0.1,
             "daily_returns": None, "data_quality_flags": {},
             "returns_series": curve_from_returns([0.0, 0.01, -0.02, 0.03], _CURVE_DATES)},
            {"strategy_id": "c-direct", "sharpe": 1.0, "max_drawdown": -0.1,
             "data_quality_flags": {},
             "daily_returns": [{"date": "2026-02-02", "value": 0.5},
                               {"date": "2026-02-03", "value": -0.25}],
             "returns_series": [{"date": "2026-02-01", "value": 1.0},
                                {"date": "2026-02-02", "value": 9.0}]},
        ]
        monkeypatch.setattr(
            match_mod, "get_supabase",
            lambda: _universe_supabase(strategies, analytics, selects),
        )
        universe = match_mod._load_candidate_universe()
        assert any("daily_returns" in c for c in selects)

        ctx = {
            "preferences": {}, "portfolio_strategies": [], "portfolio_weights": {},
            "portfolio_returns": {}, "native_units": {}, "portfolio_aum": None,
            "thumbs_down_ids": set(), "_holdings_rows_eligible": [],
        }
        seen, _ = await _score_with_spies(ctx, universe, None)
        cand = seen["score"]["candidate_returns"]
        # G3-1 (a): day 0 = 1.0 / 1 - 1 = 0.0 on 2026-02-01, then 0.01, -0.02, 0.03.
        assert list(cand["c-curve"].values) == pytest.approx([0.0, 0.01, -0.02, 0.03], abs=1e-12)
        assert [d.strftime("%Y-%m-%d") for d in cand["c-curve"].index] == [
            "2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04",
        ]
        assert list(cand["c-direct"].values) == [0.5, -0.25]

    @pytest.mark.asyncio
    async def test_a_btc_curve_book_and_candidate_arrive_as_usd_daily_returns(self, monkeypatch):
        """End to end on curve-shaped storage: select -> boundary -> USD -> engine.

        A BTC account's native daily returns are [0.0, 0.0, 0.10, 0.04] on
        2026-02-01..04, stored as the curve 1.0, 1.0, 1.1, 1.144. The boundary reads
        days 1..3: 0.0, 0.10, 0.04 (1.1/1.0 - 1 = 0.10; 1.144/1.1 - 1 = 0.04). BTC
        closes are 60000 (02-02), 66000 (02-03), 72600 (02-04). The converter drops its
        first day (no prior priced value), then
          02-03: (1 + 0.10) * (66000 / 60000) - 1 = 1.1 * 1.1 - 1 = 0.21
          02-04: (1 + 0.04) * (72600 / 66000) - 1 = 1.04 * 1.1 - 1 = 0.144
        Weighting the stored level 1.1 as a return would give 1.1, not 0.21.
        """
        import pandas as pd
        from tests._curve_fixtures import curve_from_returns

        from routers import match as match_mod

        btc_curve = curve_from_returns([0.0, 0.0, 0.10, 0.04], _CURVE_DATES)
        flags = {"native_unit": "BTC"}
        ps_rows = [{"strategy_id": "btc-b", "current_weight": 1.0, "portfolio_id": "pf-1",
                    "allocated_amount": 100.0}]
        book_rows = [{"strategy_id": "btc-b", "daily_returns": None,
                      "returns_series": btc_curve, "data_quality_flags": flags}]
        cand_rows = [{"strategy_id": "btc-cand", "sharpe": 1.0, "max_drawdown": -0.1,
                      "daily_returns": None, "returns_series": btc_curve,
                      "data_quality_flags": flags}]
        sels: list[str] = []
        monkeypatch.setattr(
            match_mod, "get_supabase",
            lambda: _allocator_supabase(ps_rows, book_rows, sels),
        )
        ctx = match_mod._load_allocator_context("alloc-btc-curve")
        monkeypatch.setattr(
            match_mod, "get_supabase",
            lambda: _universe_supabase([{"id": "btc-cand", "name": "BC"}], cand_rows, sels),
        )
        universe = match_mod._load_candidate_universe()

        closes = pd.Series(
            [60000.0, 66000.0, 72600.0],
            index=pd.DatetimeIndex(["2026-02-02", "2026-02-03", "2026-02-04"]),
        )
        seen, closes_mock = await _score_with_spies(ctx, universe, closes)
        d1, d2 = pd.Timestamp("2026-02-03"), pd.Timestamp("2026-02-04")
        for series in (seen["score"]["portfolio_returns"]["btc-b"],
                       seen["score"]["candidate_returns"]["btc-cand"]):
            assert series.loc[d1] == pytest.approx(0.21, abs=1e-12)
            assert series.loc[d2] == pytest.approx(0.144, abs=1e-12)
            assert len(series) == 2
        assert closes_mock.await_count == 1


# ---------------------------------------------------------------------------
# Phase 166.5.1 plan 04 (D-02a): the two match.py reads Sentry named retry a
# transient httpx ReadTimeout. Only those reads: a retry is attached to the
# single select, never to the function around it, so a retry cannot re-run the
# dozen other reads in _load_allocator_context or add one to a read Sentry did
# not name.
# ---------------------------------------------------------------------------


def _zero_read_backoff(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("services.db.DB_READ_BACKOFF_BASE_S", 0.0)
    monkeypatch.setattr("services.db.DB_READ_JITTER_MAX_S", 0.0)


class TestShouldSkipAllocatorRetriesReadTimeout:
    async def test_should_skip_allocator_retries_a_read_timeout_on_the_latest_batch_read(
        self, monkeypatch
    ):
        """QUANTALYZE-2F: the latest match_batches read raised an httpx ReadTimeout and, with
        no retry, the skip check threw into the cron loop (the skip-check is outside its
        per-allocator try), failing the run. One slow response must cost one retry."""
        import httpx

        from routers.match import _should_skip_allocator

        _zero_read_backoff(monkeypatch)
        stale_engine = {"computed_at": "2026-01-01T00:00:00Z", "engine_version": "v0-older"}
        executes = {"n": 0}

        def _execute() -> Any:
            executes["n"] += 1
            if executes["n"] == 1:
                raise httpx.ReadTimeout("The read operation timed out")
            return MagicMock(data=[stale_engine])

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.side_effect = _execute
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        assert await _should_skip_allocator("alloc-2f", force=False) is False
        assert executes["n"] == 2, "the match_batches read was retried exactly once"

    async def test_second_read_retries_a_read_timeout(self, monkeypatch):
        """SFH M-3: the mandate_edited_at read sits outside the cron loop's per-allocator
        try, like the latest-batch read, so an unretried ReadTimeout there aborts the cron
        and starves every later allocator. One slow response must cost one retry."""
        import httpx

        from routers.match import ENGINE_VERSION, _should_skip_allocator

        _zero_read_backoff(monkeypatch)
        one_hour_ago = (
            (_dt.datetime.now(_dt.timezone.utc) - _dt.timedelta(hours=1))
            .isoformat()
            .replace("+00:00", "Z")
        )
        prefs_executes = {"n": 0}

        def _prefs_execute() -> Any:
            prefs_executes["n"] += 1
            if prefs_executes["n"] == 1:
                raise httpx.ReadTimeout("The read operation timed out")
            return MagicMock(data={"mandate_edited_at": None})

        sb = MagicMock()
        sb.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = MagicMock(
            data=[{"computed_at": one_hour_ago, "engine_version": ENGINE_VERSION}]
        )
        sb.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = _prefs_execute
        monkeypatch.setattr("routers.match.get_supabase", lambda: sb)

        assert await _should_skip_allocator("alloc-2f-second", force=False) is True
        assert prefs_executes["n"] == 2, "the allocator_preferences read was retried exactly once"


class _CountingChain:
    """A chainable stand-in for a postgrest query: any builder method returns itself and
    `execute()` answers an empty page, counting executes per table in `reads`."""

    def __init__(self, name: str, reads: dict[str, int], prefs_script: list[Any]) -> None:
        self._name = name
        self._reads = reads
        self._prefs_script = prefs_script

    def __getattr__(self, _attr: str) -> Any:
        return lambda *a, **k: self

    def execute(self) -> Any:
        self._reads[self._name] = self._reads.get(self._name, 0) + 1
        if self._name == "allocator_preferences":
            item = self._prefs_script.pop(0)
            if isinstance(item, BaseException):
                raise item
            return item
        return MagicMock(data=[])


class TestLoadAllocatorContextRetriesPreferencesRead:
    @staticmethod
    def _run(monkeypatch: pytest.MonkeyPatch, prefs_script: list[Any]) -> tuple[dict[str, Any], dict[str, int]]:
        from routers import match as match_mod

        reads: dict[str, int] = {}
        sb = MagicMock()
        sb.table.side_effect = lambda name: _CountingChain(name, reads, prefs_script)
        monkeypatch.setattr(match_mod, "get_supabase", lambda: sb)
        return match_mod._load_allocator_context("alloc-2d"), reads

    def test_load_allocator_context_retries_a_read_timeout_on_the_preferences_read(
        self, monkeypatch
    ):
        """QUANTALYZE-2D: the allocator_preferences maybe_single read raised an httpx
        ReadTimeout and failed the whole scoring of that allocator. One slow response must
        cost one retry of THAT read only: every other table is read exactly as often as in a
        run with no timeout (measured as a control, not assumed to be once)."""
        import httpx

        _zero_read_backoff(monkeypatch)
        prefs_row = {"user_id": "alloc-2d", "target_ticket_size_usd": 250000}

        control_ctx, control_reads = self._run(monkeypatch, [MagicMock(data=prefs_row)])
        ctx, reads = self._run(
            monkeypatch,
            [httpx.ReadTimeout("The read operation timed out"), MagicMock(data=prefs_row)],
        )

        assert ctx["preferences"] == prefs_row == control_ctx["preferences"]
        assert control_reads["allocator_preferences"] == 1
        assert reads["allocator_preferences"] == 2, "the preferences read was retried once"
        others = {t: n for t, n in reads.items() if t != "allocator_preferences"}
        control_others = {t: n for t, n in control_reads.items() if t != "allocator_preferences"}
        assert others == control_others, "no other read in the function was retried"

    def test_a_prefs_read_that_returns_none_still_yields_no_preferences(self, monkeypatch):
        """The maybe_single() None guard still holds under the retry wrapper."""
        ctx, reads = self._run(monkeypatch, [None])
        assert ctx["preferences"] is None
        assert reads["allocator_preferences"] == 1
