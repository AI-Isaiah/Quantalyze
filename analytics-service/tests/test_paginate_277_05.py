"""Phase 277 plan 05: the match engine's reads can no longer be silently cut at 1000 rows.

PostgREST answers any read with at most ``max_rows`` (1000 on this project) rows and no
error, so a read of a growing table that is not paged looks complete while it is not.
Three sites of the match engine were exposed:

* ``routers.match._load_candidate_universe`` read EVERY published strategy in one request.
  Past 1000 published strategies the candidate universe silently lost the rest, so those
  strategies could never be recommended to any allocator.
* ``services.match_eval.compute_hit_rate_metrics`` read EVERY ``sent_as_intro`` decision of
  its window in one request, so the hit rate was computed over the first 1000 only.
* ``routers.match.CRON_BATCH_SIZE`` was clamped at 1000 while the allocator page asks for
  ``CRON_BATCH_SIZE + 1`` rows to learn whether more allocators remain. At 1000 the extra
  row could never arrive, ``has_more`` could never be true, and the pass silently wrapped
  past every allocator beyond the first page.

Every test drives the real function against the shared ``FakeDb`` at ``max_rows = 1000``,
the PostgREST ceiling, so the fake truncates exactly as the server does.
"""

from __future__ import annotations

import ast
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from routers import match as match_mod
from services import match_eval
from services.db import PaginatedSelectTruncated, paginated_select
from tests.fake_postgrest import FakeDb

POSTGREST_MAX_ROWS = 1000
PUBLISHED = 2500
EXAMPLE_PUBLISHED = 1100  # more than one page, so the demo read must drain too


def _strategy(i: int, *, status: str = "published", is_example: bool = False) -> dict[str, Any]:
    return {
        "id": f"s-{i:05d}",
        "name": f"Strategy {i}",
        "codename": None,
        "strategy_types": ["systematic"],
        "subtypes": [],
        "supported_exchanges": ["binance"],
        "status": status,
        "aum": 0,
        "max_capacity": 0,
        "user_id": "manager-1",
        "start_date": "2024-01-01",
        "is_example": is_example,
        "asset_class": "crypto",
    }


def _universe_db() -> FakeDb:
    published = [
        _strategy(i, is_example=i < EXAMPLE_PUBLISHED) for i in range(PUBLISHED)
    ]
    # Rows the status predicate must keep out on EVERY page, example or not.
    unpublished = [
        _strategy(PUBLISHED + j, status=status, is_example=True)
        for j, status in enumerate(["draft", "pending_review", "archived"] * 5)
    ]
    analytics = [
        {"strategy_id": s["id"], "sharpe": 1.0, "max_drawdown": -0.1}
        for s in published
    ]
    db = FakeDb({"strategies": published + unpublished, "strategy_analytics": analytics})
    db.max_rows = POSTGREST_MAX_ROWS
    return db


# --- the candidate universe --------------------------------------------------------------------------


def test_the_universe_holds_every_published_strategy_past_the_1000_row_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Why it matters: a published strategy missing from the universe is never scored for
    any allocator. The read used to return 1000 of 2500."""
    db = _universe_db()
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

    universe = match_mod._load_candidate_universe()

    assert len(universe["strategies_by_id"]) == PUBLISHED, (
        f"universe holds {len(universe['strategies_by_id'])} strategies, expected {PUBLISHED} "
        f"(max_rows = {POSTGREST_MAX_ROWS})"
    )
    assert set(universe["strategies_by_id"]) == {f"s-{i:05d}" for i in range(PUBLISHED)}


def test_every_strategies_page_carries_the_published_predicate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The service-role read keeps its ``status`` predicate on every page it asks for."""
    db = _universe_db()
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

    match_mod._load_candidate_universe()

    pages = [r for r in db.read_log if r.table == "strategies"]
    assert [p.range for p in pages] == [(0, 999), (1000, 1999), (2000, 2999)]
    for page in pages:
        assert ("status", "published") in page.eq
        assert ("is_example", True) not in page.eq, "the normal cron universe is not demo-only"


def test_the_demo_universe_holds_every_example_strategy_and_no_other(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The demo allocator's universe is served through an anon endpoint and must never include
    a real published strategy: ``is_example`` rides on every page, and the pages are complete."""
    db = _universe_db()
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

    universe = match_mod._load_candidate_universe(demo_only=True)

    assert set(universe["strategies_by_id"]) == {f"s-{i:05d}" for i in range(EXAMPLE_PUBLISHED)}
    assert all(s["is_example"] for s in universe["strategies_by_id"].values())
    pages = [r for r in db.read_log if r.table == "strategies"]
    assert len(pages) == 2
    for page in pages:
        assert ("status", "published") in page.eq
        assert ("is_example", True) in page.eq


def test_a_strategies_read_error_propagates_and_never_yields_a_partial_universe(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _universe_db()
    db.errors["strategies"] = RuntimeError("strategies read failed")
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

    with pytest.raises(RuntimeError, match="strategies read failed"):
        match_mod._load_candidate_universe()


def test_a_universe_that_reaches_the_page_ceiling_raises_instead_of_returning_a_partial_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A truncation must be loud. The ceiling is lowered to two pages through the router's own
    ``paginated_select`` name so 2500 rows overflow it; the read raises
    ``PaginatedSelectTruncated`` and no universe is built."""
    db = _universe_db()
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)

    def _two_page_ceiling(builder: Any, **kwargs: Any) -> list[dict[str, Any]]:
        return paginated_select(builder, **{**kwargs, "hard_cap_pages": 2})

    monkeypatch.setattr(match_mod, "paginated_select", _two_page_ceiling)

    with pytest.raises(PaginatedSelectTruncated):
        match_mod._load_candidate_universe()


# --- the hit-rate decision window --------------------------------------------------------------------

DECISIONS = 2500
_NOW = datetime.now(timezone.utc)


def _decision(i: int, *, decision: str = "sent_as_intro", days_ago: float = 1.0) -> dict[str, Any]:
    return {
        "id": f"d-{i:05d}",
        "allocator_id": f"alloc-{i % 7}",
        "strategy_id": f"s-{i % 50:05d}",
        "created_at": (_NOW - timedelta(days=days_ago, seconds=i)).isoformat(),
        "candidate_id": f"c-{i:05d}",
        "decision": decision,
    }


def _decisions_db() -> FakeDb:
    inside = [_decision(i) for i in range(DECISIONS)]
    # Rows the decision and created_at predicates must keep out on every page.
    wrong_decision = [_decision(DECISIONS + j, decision="dismissed") for j in range(20)]
    outside_window = [_decision(DECISIONS + 20 + j, days_ago=400.0) for j in range(20)]
    db = FakeDb(
        {
            "match_decisions": inside + wrong_decision + outside_window,
            "match_batches": [],
            "match_candidates": [],
            "profiles": [{"id": f"alloc-{k}", "partner_tag": "pilot", "role": "allocator"} for k in range(3)],
        }
    )
    db.max_rows = POSTGREST_MAX_ROWS
    return db


def test_the_hit_rate_window_counts_every_sent_as_intro_decision_past_the_1000_row_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Why it matters: the hit rate is hits over intros shipped. With the denominator cut at
    1000 it is silently wrong for every window larger than that."""
    db = _decisions_db()
    monkeypatch.setattr("services.db.get_supabase", lambda: db)

    metrics = match_eval.compute_hit_rate_metrics(lookback_days=28)

    assert metrics["intros_shipped"] == DECISIONS, (
        f"hit-rate window saw {metrics['intros_shipped']} intros, expected {DECISIONS} "
        f"(max_rows = {POSTGREST_MAX_ROWS})"
    )
    pages = [r for r in db.read_log if r.table == "match_decisions"]
    assert [p.range for p in pages] == [(0, 999), (1000, 1999), (2000, 2999)]
    for page in pages:
        assert ("decision", "sent_as_intro") in page.eq
        assert [c for c, _ in page.gte] == ["created_at"], "every page keeps the window's lower bound"


def test_the_partner_scoped_hit_rate_window_counts_every_decision_of_its_allocators(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With ``partner_tag`` the allocator filter rides on every page and the count is still
    complete: allocators alloc-0..alloc-2 own the ids with ``i % 7`` in {0, 1, 2}."""
    db = _decisions_db()
    monkeypatch.setattr("services.db.get_supabase", lambda: db)
    expected = sum(1 for i in range(DECISIONS) if i % 7 in (0, 1, 2))
    assert expected > POSTGREST_MAX_ROWS, "fixture must exceed the cap for the scoped read too"

    metrics = match_eval.compute_hit_rate_metrics(lookback_days=28, partner_tag="pilot")

    assert metrics["intros_shipped"] == expected
    pages = [r for r in db.read_log if r.table == "match_decisions"]
    assert len(pages) >= 2
    for page in pages:
        assert ("decision", "sent_as_intro") in page.eq


def test_a_hit_rate_window_that_reaches_the_page_ceiling_raises_instead_of_a_partial_count(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _decisions_db()
    monkeypatch.setattr("services.db.get_supabase", lambda: db)

    def _two_page_ceiling(builder: Any, **kwargs: Any) -> list[dict[str, Any]]:
        return paginated_select(builder, **{**kwargs, "hard_cap_pages": 2})

    monkeypatch.setattr(match_eval, "paginated_select", _two_page_ceiling)

    with pytest.raises(PaginatedSelectTruncated):
        match_eval.compute_hit_rate_metrics(lookback_days=28)


# --- L-4: the cron's allocator page ------------------------------------------------------------------

MATCH_PY = Path(match_mod.__file__)


def test_the_batch_size_clamp_tops_out_at_999_so_the_probe_row_can_arrive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The allocator page asks for ``CRON_BATCH_SIZE + 1`` rows. PostgREST returns at most 1000,
    so a knob of 1000 asks for 1001, receives 1000, and ``len(page) > CRON_BATCH_SIZE`` is never
    true: the pass wraps with allocators unprocessed. 999 is the largest size whose probe fits."""
    monkeypatch.setenv("MATCH_ENGINE_CRON_BATCH_SIZE", "5000")

    clamped = match_mod._bounded_env("MATCH_ENGINE_CRON_BATCH_SIZE", 10.0, 1.0, match_mod._CRON_BATCH_SIZE_MAX)

    assert clamped == 999.0
    assert int(match_mod._CRON_BATCH_SIZE_MAX) + 1 <= POSTGREST_MAX_ROWS


def test_the_module_level_batch_size_uses_that_clamp() -> None:
    """The constant above is only worth anything if ``CRON_BATCH_SIZE`` is built with it. The
    module cannot be re-imported under another environment, so read the assignment itself."""
    tree = ast.parse(MATCH_PY.read_text())
    assignments = [
        node
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "CRON_BATCH_SIZE" for t in node.targets)
    ]
    assert len(assignments) == 1
    bounded_calls = [
        n
        for n in ast.walk(assignments[0].value)
        if isinstance(n, ast.Call)
        and isinstance(n.func, ast.Name)
        and n.func.id == "_bounded_env"
        and n.args
        and isinstance(n.args[0], ast.Constant)
        and n.args[0].value == "MATCH_ENGINE_CRON_BATCH_SIZE"
    ]
    assert len(bounded_calls) == 1
    upper = bounded_calls[0].args[3]
    assert isinstance(upper, ast.Name) and upper.id == "_CRON_BATCH_SIZE_MAX", (
        "the MATCH_ENGINE_CRON_BATCH_SIZE clamp must end at _CRON_BATCH_SIZE_MAX"
    )
    assert match_mod.CRON_BATCH_SIZE <= int(match_mod._CRON_BATCH_SIZE_MAX)


@pytest.mark.asyncio
async def test_a_maximum_size_allocator_page_still_reports_that_more_allocators_remain(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """At the knob's maximum, with more allocators than one page and the server capped at 1000,
    the cron must come back ``partial`` with a cursor at the last allocator of the page, never
    wrap as though the pass were over."""
    allocator_ids = [f"a-{i:05d}" for i in range(1500)]
    db = FakeDb({"profiles": [{"id": a, "role": "allocator"} for a in allocator_ids]})
    db.max_rows = POSTGREST_MAX_ROWS
    page_size = int(match_mod._CRON_BATCH_SIZE_MAX)

    store: dict[str, Any] = {"value": None}

    async def _read_cursor() -> Any:
        return store["value"]

    async def _write_cursor(value: Any) -> None:
        store["value"] = value

    async def _enabled() -> str:
        return match_mod.KILL_SWITCH_ENABLED

    async def _no_skip(allocator_id: str, force: bool) -> bool:
        return False

    scored: list[str] = []

    async def _score(allocator_id: str, universe: Any) -> dict[str, Any]:
        scored.append(allocator_id)
        return {}

    match_mod._reset_kill_switch_cache()
    monkeypatch.setattr(match_mod, "CRON_BATCH_SIZE", page_size)
    monkeypatch.setattr(match_mod, "get_supabase", lambda: db)
    monkeypatch.setattr(match_mod, "_engine_is_enabled", _enabled)
    monkeypatch.setattr(match_mod, "_read_cron_cursor", _read_cursor)
    monkeypatch.setattr(match_mod, "_write_cron_cursor", _write_cursor)
    monkeypatch.setattr(
        match_mod, "_load_candidate_universe", lambda *_: {"strategies_by_id": {"s1": {}}, "returns_by_id": {}}
    )
    monkeypatch.setattr(match_mod, "_should_skip_allocator", _no_skip)
    monkeypatch.setattr(match_mod, "_score_one_allocator", _score)
    monkeypatch.setattr(match_mod, "_retention_sweep", lambda aid: 0)

    body = await match_mod.cron_recompute()

    assert len(scored) == page_size
    assert body["status"] == "partial", f"a page of {page_size} of 1500 allocators must report more to come: {body!r}"
    assert body["next_cursor"] == allocator_ids[page_size - 1]
    assert store["value"] == allocator_ids[page_size - 1]
