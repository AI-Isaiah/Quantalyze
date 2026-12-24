"""Tests for analytics-service/services/match_engine.py — the perfect-match engine.

Unit tests cover eligibility (hard + soft split), relaxation invariants,
sub-scores, mode selection, exclusion reasons, single-element normalization,
short-overlap None corr, zero-AUM fallback, determinism, and helper alias
imports.

Phase 3 / D-15 extends with mandate-fit tests covering per-dimension math,
composition, overrides renormalization, determinism, backward compat, and a
v1→v2 golden-snapshot regression. Audit-2026-05-07 closures C-0239 / C-0240 /
C-0241 / H-0779 / M-0741..M-0744 added precondition-first assertions and the
2× floor-clamp boundary parametrized case (test 5b).

See docs/superpowers/plans/2026-04-07-perfect-match-engine.md Phase 2 Task 4.
"""

import os
from pathlib import Path
from typing import Any

import pandas as pd
import pytest

from services.match_engine import (
    ENGINE_VERSION,
    WEIGHTS_VERSION,
    W_SCREENING_PREFERENCE_FIT,
    W_SCREENING_TRACK_RECORD,
    W_SCREENING_CAPACITY_FIT,
    score_candidates,
    to_canonical_json,
    _normalize_min_max,
    _compute_corr_with_portfolio,
)

# Phase 3 / D-15: _compute_mandate_fit_score ships in services/match_engine.py
# (Wave 1 has landed; ENGINE_VERSION == v2.6.0). Lazy import is retained as a
# defensive guard so that if a future refactor renames or removes the helper,
# the mandate-fit tests degrade to skips with a clear flag rather than collapsing
# the whole module on collection. Under normal operation MANDATE_FIT_IMPORTED is
# always True.
try:
    from services.match_engine import _compute_mandate_fit_score  # noqa: F401
    MANDATE_FIT_IMPORTED = True
except ImportError:
    _compute_mandate_fit_score = None  # type: ignore
    MANDATE_FIT_IMPORTED = False

# tech-debt #26: fail loud in CI instead of silently skipping. As the comment
# above notes, MANDATE_FIT_IMPORTED is always True under normal operation. The
# match_engine core imports (lines above) are unguarded and already fail loud,
# but a broken _compute_mandate_fit_score import would flip ~31 mandate-fit
# tests to green skips with no red signal. Mirror the _need_supabase CI=true
# hard-fail precedent: blow up collection in CI, keep the graceful local skip.
if not MANDATE_FIT_IMPORTED and os.environ.get("CI", "").lower() == "true":
    raise ImportError(
        "test_match_engine.py: services.match_engine._compute_mandate_fit_score "
        "import failed in CI — failing loud instead of silently skipping the "
        "mandate-fit tests (tech-debt #26)."
    )

FIXTURES_DIR = Path(__file__).parent / "fixtures"


# ---------------------------------------------------------------------------
# Test fixtures
# ---------------------------------------------------------------------------


def _make_candidate(
    strategy_id: str = "s1",
    sharpe: float = 1.5,
    track_record_days: int = 365,
    max_drawdown_pct: float = -0.15,
    manager_aum: float | None = 5_000_000,
    exchange: str = "binance",
    strategy_type: str = "trend_following",
    subtype: str | None = None,  # Phase 3 / D-06: style_exclusions field
) -> dict[str, Any]:
    return {
        "strategy_id": strategy_id,
        "sharpe": sharpe,
        "track_record_days": track_record_days,
        "max_drawdown_pct": max_drawdown_pct,
        "manager_aum": manager_aum,
        "exchange": exchange,
        "strategy_type": strategy_type,
        "subtype": subtype,
    }


def _make_returns_series(
    n_days: int = 100,
    seed: int = 42,
    daily_return: float = 0.001,
) -> pd.Series:
    """Make a synthetic daily returns series with mild positive drift."""
    import numpy as np
    rng = np.random.default_rng(seed)
    rets = rng.normal(loc=daily_return, scale=0.01, size=n_days)
    dates = pd.date_range("2024-01-01", periods=n_days, freq="D")
    return pd.Series(rets, index=dates, name="ret")


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


def test_cold_start_returns_screening_mode():
    """Empty portfolio → mode='screening', no portfolio_fit in score breakdown."""
    candidates = [_make_candidate("s1"), _make_candidate("s2")]
    result = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["mode"] == "screening"
    assert len(result["candidates"]) > 0
    for c in result["candidates"]:
        assert "portfolio_fit" not in c["score_breakdown"]


def test_personalized_returns_personalized_mode():
    """Non-empty portfolio → mode='personalized', all 4 sub-scores present."""
    candidates = [_make_candidate("s2"), _make_candidate("s3")]
    portfolio_strategies = [{"strategy_id": "owned1"}]
    portfolio_returns = {"owned1": _make_returns_series(seed=1)}
    cand_returns = {
        "s2": _make_returns_series(seed=2),
        "s3": _make_returns_series(seed=3),
    }
    result = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=1_000_000,
    )
    assert result["mode"] == "personalized"
    assert len(result["candidates"]) > 0
    for c in result["candidates"]:
        assert "portfolio_fit" in c["score_breakdown"]
        assert "preference_fit" in c["score_breakdown"]
        assert "track_record" in c["score_breakdown"]
        assert "capacity_fit" in c["score_breakdown"]


def test_eligibility_excludes_low_sharpe_with_reason():
    """Sharpe 0.3, min 1.0 → in excluded[] with reason='below_min_sharpe'.

    Audit closure C-0239 / M-0741 / M-0744(a): the prior implementation passed
    a single below-threshold candidate. With only 1 candidate the relaxation
    path (eligible < 5) ALWAYS fires, so `filter_relaxed is True` short-circuits
    the disjunction and the exclusion-reason assertion never runs. Provide ≥5
    healthy candidates so relaxation does NOT fire, then assert the exclusion
    reason directly with no escape hatch. Per CLAUDE.md Rule 9 — tests must
    encode WHY behavior matters, not just appear to pass.
    """
    # Five healthy candidates + one low-sharpe → eligible >= 5, no relaxation.
    candidates = [
        _make_candidate(f"healthy{i}", sharpe=1.5, track_record_days=400)
        for i in range(5)
    ]
    candidates.append(_make_candidate("s1", sharpe=0.3, track_record_days=400))
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 1.0},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    # Precondition: relaxation must NOT have fired — otherwise the exclusion
    # reason is bypassed and this test would degrade to vacuous-pass.
    assert result["filter_relaxed"] is False, (
        "Test setup invariant: with ≥5 healthy candidates, relaxation must not fire"
    )
    # The low-sharpe candidate is excluded with the precise reason.
    assert any(
        e["strategy_id"] == "s1" and e["exclusion_reason"] == "below_min_sharpe"
        for e in result["excluded"]
    ), (
        "below_min_sharpe exclusion reason missing — engine soft-filter regression. "
        f"Excluded={result['excluded']}"
    )
    # And the low-sharpe candidate is NOT in the scored set.
    assert all(c["strategy_id"] != "s1" for c in result["candidates"])


def test_eligibility_relaxation_resurrects_low_sharpe():
    """Companion to test_eligibility_excludes_low_sharpe_with_reason.

    When fewer than 5 candidates clear the soft filter, relaxation fires and
    below_min_sharpe candidates are resurrected (sharpe is a soft check). The
    excluded list still carries the reason for audit, but the candidate now
    appears in result['candidates']. Pins the relaxation branch so a future
    change that drops the soft-filter resurrection trips this test.
    """
    candidates = [_make_candidate("s1", sharpe=0.3, track_record_days=400)]
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 1.0},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    # Only 1 candidate → eligible < 5 → relaxation fires.
    assert result["filter_relaxed"] is True
    # Soft filter dropped → candidate resurfaces.
    assert any(c["strategy_id"] == "s1" for c in result["candidates"])


def test_owned_strategy_excluded_with_reason():
    """Owned strategy → in excluded[] with reason='owned'. Hard exclusion."""
    candidates = [_make_candidate("s1"), _make_candidate("owned1")]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[{"strategy_id": "owned1"}],
        portfolio_returns={"owned1": _make_returns_series(seed=1)},
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns={},
        portfolio_aum=1_000_000,
    )
    assert any(
        e["strategy_id"] == "owned1" and e["exclusion_reason"] == "owned"
        for e in result["excluded"]
    )
    # Owned is NOT in candidates
    assert all(c["strategy_id"] != "owned1" for c in result["candidates"])


def _with_manager(cand: dict[str, Any], manager_id: str | None) -> dict[str, Any]:
    """`routers/match.py` projects `manager_id` from the strategy's owner."""
    out = dict(cand)
    if manager_id is not None:
        out["manager_id"] = manager_id
    return out


def test_authored_strategy_excluded_as_owned_for_its_author():
    """Phase 169.3 / D-05: a strategy the allocator AUTHORED is a hard OWNED
    exclusion even when it is not in their portfolio.

    WHY: `owned_set` was built from portfolio holdings only, so an allocator
    who also manages a strategy was recommended their own strategy back. The
    provenance says `authored`, so the audit row can tell it from a holding.
    """
    candidates = [
        _make_candidate("s1"),
        _with_manager(_make_candidate("mine"), "a1"),
        _make_candidate("s3"),
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert any(
        e["strategy_id"] == "mine"
        and e["exclusion_reason"] == "owned"
        and e["exclusion_provenance"] == "authored"
        for e in result["excluded"]
    ), result["excluded"]
    assert all(c["strategy_id"] != "mine" for c in result["candidates"])


def test_authored_exclusion_survives_relaxation():
    """The relaxation pass re-runs only the HARD rules; authored must be one."""
    candidates = [
        _make_candidate(f"s{i}", sharpe=0.1, track_record_days=10)
        for i in range(20)
    ]
    candidates.append(_with_manager(_make_candidate("mine"), "a1"))
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 2.0, "min_track_record_days": 1000},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["filter_relaxed"] is True
    assert all(c["strategy_id"] != "mine" for c in result["candidates"])


def test_strategy_authored_by_another_manager_is_unaffected():
    candidates = [
        _make_candidate("s1"),
        _with_manager(_make_candidate("theirs"), "b2"),
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert any(c["strategy_id"] == "theirs" for c in result["candidates"])
    assert all(e["strategy_id"] != "theirs" for e in result["excluded"])


def test_candidate_without_manager_id_is_unaffected():
    candidates = [_make_candidate("s1"), _make_candidate("anon")]
    assert "manager_id" not in candidates[1]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert any(c["strategy_id"] == "anon" for c in result["candidates"])
    assert all(e["strategy_id"] != "anon" for e in result["excluded"])


def test_thumbs_down_strategy_excluded_with_reason():
    candidates = [_make_candidate("s1"), _make_candidate("s2")]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
        thumbs_down_ids={"s2"},
    )
    assert any(
        e["strategy_id"] == "s2" and e["exclusion_reason"] == "thumbs_down"
        for e in result["excluded"]
    )
    assert all(c["strategy_id"] != "s2" for c in result["candidates"])


def test_excluded_exchange_excluded_with_reason():
    candidates = [
        _make_candidate("s1", exchange="binance"),
        _make_candidate("s2", exchange="bybit"),
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences={"excluded_exchanges": ["bybit"]},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert any(
        e["strategy_id"] == "s2" and e["exclusion_reason"] == "excluded_exchange"
        for e in result["excluded"]
    )


def test_preference_fit_rewards_track_record():
    """Long track record beats short on preference_fit."""
    candidates = [
        _make_candidate("short", track_record_days=200),
        _make_candidate("long", track_record_days=1500),
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_track_record_days": 180},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    by_id = {c["strategy_id"]: c for c in result["candidates"]}
    assert by_id["long"]["score"] > by_id["short"]["score"]


def test_portfolio_fit_uses_correlation():
    """Uncorrelated candidate should beat correlated one with same metrics.

    Audit closure C-0240 / M-0744(b): the prior implementation guarded the
    only meaningful assertion behind `if corr_unc is not None and corr_cor is
    not None`. _compute_portfolio_fit_components requires len(aligned) >= 30 to
    produce a non-None corr; the prior 100-day series with identical date
    indexes does meet that bar, but the if-guard left the test passing in any
    future where overlap shrinks. Use 200-day series + assert corr non-None as
    a hard precondition so a regression that silently returns None FAILS LOUD
    instead of green-passing.
    """
    portfolio_returns = {"owned1": _make_returns_series(n_days=200, seed=1)}
    portfolio_strategies = [{"strategy_id": "owned1"}]
    # Correlated candidate uses same seed; uncorrelated uses different
    cand_returns = {
        "correlated": _make_returns_series(n_days=200, seed=1),  # Identical to portfolio
        "uncorrelated": _make_returns_series(n_days=200, seed=999),
    }
    candidates = [
        _make_candidate("correlated"),
        _make_candidate("uncorrelated"),
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=1_000_000,
    )
    by_id = {c["strategy_id"]: c for c in result["candidates"]}
    corr_unc = by_id["uncorrelated"]["score_breakdown"]["raw"]["corr_with_portfolio"]
    corr_cor = by_id["correlated"]["score_breakdown"]["raw"]["corr_with_portfolio"]
    # Precondition: with a 200-day overlap (well above the 30-day minimum) the
    # engine MUST compute a correlation. A None here means
    # _compute_portfolio_fit_components silently regressed — fail loud, do not
    # skip the meaningful assertion.
    assert corr_unc is not None, (
        "corr_with_portfolio is None for the uncorrelated candidate — "
        "test setup insufficient or engine regression"
    )
    assert corr_cor is not None, (
        "corr_with_portfolio is None for the correlated candidate — "
        "test setup insufficient or engine regression"
    )
    # The uncorrelated candidate should have a strictly lower correlation than
    # the identical-returns candidate.
    assert corr_unc < corr_cor, (
        f"Expected uncorrelated ({corr_unc}) < correlated ({corr_cor}) "
        "— portfolio_fit ordering broken"
    )


def test_relaxed_filter_when_sparse():
    """<5 eligible → soft filter dropped, filter_relaxed=true."""
    candidates = [
        _make_candidate(f"s{i}", sharpe=0.1, track_record_days=10)
        for i in range(20)
    ]
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 2.0, "min_track_record_days": 1000},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["filter_relaxed"] is True
    assert len(result["candidates"]) > 0  # After relaxation, should have candidates


def test_relaxed_filter_does_not_resurrect_thumbs_down():
    """Hard filter (thumbs_down) survives relaxation."""
    candidates = [
        _make_candidate(f"s{i}", sharpe=0.1, track_record_days=10)
        for i in range(20)
    ]
    candidates.append(_make_candidate("hated"))
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 2.0, "min_track_record_days": 1000},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
        thumbs_down_ids={"hated"},
    )
    assert result["filter_relaxed"] is True
    # Thumbs-down strategy is NOT in candidates even after relaxation
    assert all(c["strategy_id"] != "hated" for c in result["candidates"])
    # And it IS in excluded with the correct reason
    assert any(
        e["strategy_id"] == "hated" and e["exclusion_reason"] == "thumbs_down"
        for e in result["excluded"]
    )


def test_relaxed_filter_does_not_resurrect_owned():
    """Hard filter (owned) survives relaxation."""
    candidates = [
        _make_candidate(f"s{i}", sharpe=0.1, track_record_days=10)
        for i in range(20)
    ]
    candidates.append(_make_candidate("ours"))
    result = score_candidates(
        allocator_id="a1",
        preferences={"min_sharpe": 2.0, "min_track_record_days": 1000},
        portfolio_strategies=[{"strategy_id": "ours"}],
        portfolio_returns={"ours": _make_returns_series(seed=1)},
        portfolio_weights={"ours": 1.0},
        candidate_strategies=candidates,
        candidate_returns={},
        portfolio_aum=1_000_000,
    )
    assert result["filter_relaxed"] is True
    assert all(c["strategy_id"] != "ours" for c in result["candidates"])


def test_relaxed_filter_does_not_resurrect_excluded_exchange():
    """Hard filter (excluded_exchange) survives relaxation."""
    candidates = [
        _make_candidate(f"s{i}", sharpe=0.1, track_record_days=10)
        for i in range(20)
    ]
    candidates.append(
        _make_candidate("blocked", exchange="bybit")
    )
    result = score_candidates(
        allocator_id="a1",
        preferences={
            "min_sharpe": 2.0,
            "min_track_record_days": 1000,
            "excluded_exchanges": ["bybit"],
        },
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["filter_relaxed"] is True
    assert all(c["strategy_id"] != "blocked" for c in result["candidates"])


def test_no_eligible_candidates_returns_empty_with_relaxed_flag():
    """All hard-excluded → filter_relaxed=true, candidates=[]."""
    candidates = [_make_candidate(f"s{i}") for i in range(3)]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
        thumbs_down_ids={"s0", "s1", "s2"},
    )
    assert len(result["candidates"]) == 0
    # All excluded under thumbs_down
    assert all(e["exclusion_reason"] == "thumbs_down" for e in result["excluded"])


def test_determinism():
    """Same inputs → byte-identical JSON output."""
    candidates = [_make_candidate(f"s{i}") for i in range(5)]
    args = dict(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    r1 = score_candidates(**args)
    r2 = score_candidates(**args)
    assert to_canonical_json(r1) == to_canonical_json(r2)


def test_screening_mode_does_not_produce_portfolio_fit_in_breakdown():
    """Cold-start guard against future regression."""
    candidates = [_make_candidate("s1")]
    result = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["mode"] == "screening"
    for c in result["candidates"]:
        assert "portfolio_fit" not in c["score_breakdown"]


def test_add_weight_derived_from_ticket_size():
    """Tiny allocator vs whale produces different sharpe_lift for same candidate.

    Audit closure C-0241 / M-0744(b): the prior assertion was wrapped in
    `if tiny_lift is not None and whale_lift is not None:` with a comment
    documenting that both could be None — i.e. a self-documented escape hatch
    that lets the test green-pass without verifying that ticket_size /
    portfolio_aum actually influences the portfolio_fit math. Use 200-day
    series so _compute_portfolio_fit_components meets its 30-day overlap floor
    deterministically and assert sharpe_lift non-None as a hard precondition.
    """
    portfolio_returns = {"owned1": _make_returns_series(n_days=200, seed=1)}
    portfolio_strategies = [{"strategy_id": "owned1"}]
    candidates = [_make_candidate("s1")]
    cand_returns = {"s1": _make_returns_series(n_days=200, seed=42)}

    # Tiny allocator: $10k ticket against $10M portfolio = 0.1% concentration → tiny add_weight
    tiny = score_candidates(
        allocator_id="a1",
        preferences={"target_ticket_size_usd": 10_000},
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=10_000_000,
    )
    # Whale: $1M ticket against $10M portfolio = 10% concentration → larger add_weight
    whale = score_candidates(
        allocator_id="a1",
        preferences={"target_ticket_size_usd": 1_000_000},
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=10_000_000,
    )
    tiny_lift = tiny["candidates"][0]["score_breakdown"]["raw"]["sharpe_lift"]
    whale_lift = whale["candidates"][0]["score_breakdown"]["raw"]["sharpe_lift"]
    # Precondition: 200-day overlap forces sharpe_lift to be computable. A
    # None value here means the engine silently dropped the lift computation
    # — surface as a test failure, do not skip.
    assert tiny_lift is not None, (
        "sharpe_lift is None for tiny allocator — overlap insufficient or engine regression"
    )
    assert whale_lift is not None, (
        "sharpe_lift is None for whale allocator — overlap insufficient or engine regression"
    )
    # Different ticket-size / portfolio_aum ratios must produce meaningfully
    # different portfolio_fit math. We require a non-trivial difference
    # (> 1e-6) rather than exact inequality so the test is not flaky to
    # last-bit FP drift across numpy/pandas versions but still catches a
    # regression where add_weight has no influence on sharpe_lift.
    assert abs(tiny_lift - whale_lift) > 1e-6, (
        f"sharpe_lift indistinguishable for tiny ({tiny_lift}) and whale "
        f"({whale_lift}) — add_weight derivation from ticket_size / "
        "portfolio_aum is broken (or numerically masked)"
    )


def test_short_overlap_returns_none_corr():
    """Candidate with very short overlap → corr_with_portfolio = None."""
    portfolio = _make_returns_series(n_days=100, seed=1)
    cand_short = _make_returns_series(n_days=5, seed=2)
    # Slice cand to dates AFTER portfolio ends so there's zero overlap
    cand_short.index = pd.date_range("2030-01-01", periods=5, freq="D")
    corr = _compute_corr_with_portfolio(portfolio, cand_short, min_overlap_days=10)
    assert corr is None


def test_single_eligible_candidate_does_not_nan():
    """Eligible set of size 1 → finite score, no NaN from min-max."""
    candidates = [_make_candidate("only_one")]
    result = score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert len(result["candidates"]) == 1
    score = result["candidates"][0]["score"]
    assert score is not None
    assert score == score  # NaN check (NaN != NaN)


def test_zero_aum_falls_back_to_neutral_capacity():
    """manager_current_aum = 0 → capacity_fit = 0.5."""
    candidates = [_make_candidate("s1", manager_aum=0)]
    result = score_candidates(
        allocator_id="a1",
        preferences={"target_ticket_size_usd": 50000},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    assert result["candidates"][0]["score_breakdown"]["capacity_fit"] == 0.5


def test_helper_imports_from_both_locations():
    """Helpers must be importable from both portfolio_optimizer and match_engine."""
    from services.portfolio_optimizer import _compute_sharpe as _orig_sharpe
    from services.match_engine import compute_sharpe as _alias_sharpe
    assert _orig_sharpe is _alias_sharpe


def test_reason_generation_skips_none_metrics():
    """If correlation is None, the diversification reason is not produced.

    Audit closure H-0779 / M-0744(c): the prior implementation wrapped reason
    inspection in `if result['candidates']:` — an empty candidates list would
    silently pass with zero assertions. Assert `len(result['candidates']) == 1`
    unconditionally so an empty result FAILS the test instead of bypassing it.
    """
    portfolio_returns = {"owned1": _make_returns_series(seed=1)}
    portfolio_strategies = [{"strategy_id": "owned1"}]
    # Candidate with returns that don't overlap with portfolio at all
    cand_returns_short = pd.Series(
        [0.001, 0.002, 0.003],
        index=pd.date_range("2030-01-01", periods=3, freq="D"),
        name="s1",
    )
    candidates = [_make_candidate("s1")]
    result = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns={"s1": cand_returns_short},
        portfolio_aum=1_000_000,
    )
    # Precondition: the candidate must be scored (single eligible row). An
    # empty list means hard-filter or relaxation ate the row — invalidates
    # the reason-generation invariant we are trying to assert.
    assert len(result["candidates"]) == 1, (
        f"Expected 1 scored candidate, got {len(result['candidates'])}. "
        f"Excluded={result['excluded']}"
    )
    # The candidate's corr_with_portfolio must be None — that is the
    # precondition for the "skips diversification reason" behavior under test.
    raw = result["candidates"][0]["score_breakdown"]["raw"]
    assert raw.get("corr_with_portfolio") is None, (
        f"Test setup invariant: corr_with_portfolio must be None to exercise "
        f"the skip-reason branch. Got {raw.get('corr_with_portfolio')!r}."
    )
    reasons = result["candidates"][0]["reasons"]
    # The diversification reason (services/match_engine.py:_generate_reasons)
    # has the literal format "Diversifies the book (correlation …)". Match
    # that exact prefix so we catch the silent-misled case (None formatted as
    # 0.00 via a buggy format string) without false-firing on unrelated future
    # reasons that happen to mention "correlation" descriptively.
    assert not any("Diversifies the book" in r for r in reasons), (
        f"Diversification reason produced despite None correlation: {reasons}"
    )
    assert not any("correlation 0.00" in r for r in reasons), (
        f"Reason contains 'correlation 0.00' — None misformatted as 0.00: {reasons}"
    )


# ---------------------------------------------------------------------------
# Bonus: helper-level tests
# ---------------------------------------------------------------------------


def test_normalize_min_max_handles_single_element():
    # Positive single value clamps to itself (bounded in [0,1])
    assert _normalize_min_max([0.5]) == [0.5]
    assert _normalize_min_max([None]) == [0.0]


def test_normalize_min_max_single_negative_value_clamps_to_zero():
    """A candidate that actively HURTS the portfolio (negative sharpe_lift)
    must NOT be normalized to 1.0 just because it's the only data point.
    This was a real adversarial-review finding.
    """
    assert _normalize_min_max([-0.8]) == [0.0]
    assert _normalize_min_max([1.5]) == [1.0]  # Over-range clamps down to 1.0


def test_normalize_min_max_handles_all_equal():
    result = _normalize_min_max([0.5, 0.5, 0.5])
    assert all(v == 0.5 for v in result)


def test_normalize_min_max_handles_all_none():
    result = _normalize_min_max([None, None, None])
    assert all(v == 0.0 for v in result)


def test_engine_version_is_set():
    assert ENGINE_VERSION
    assert WEIGHTS_VERSION


# =========================================================================
# Phase 3 / D-15 — mandate fit tests
# =========================================================================
# These tests cover the _compute_mandate_fit_score helper and its composition
# inside W_PREFERENCE_FIT. Wave 1 has shipped the production helper; tests are
# green under the live build. The MANDATE_FIT_IMPORTED guard remains as a
# defensive skip path if a future refactor renames or removes the helper.
# =========================================================================


def _make_personalized_args(
    candidates: list[dict[str, Any]],
    preferences: dict[str, Any] | None = None,
    portfolio_aum: float = 1_000_000,
) -> dict[str, Any]:
    """Shared helper for mandate-fit tests that need personalized mode."""
    portfolio_strategies = [{"strategy_id": "owned1"}]
    portfolio_returns = {"owned1": _make_returns_series(seed=1)}
    cand_returns = {
        c["strategy_id"]: _make_returns_series(seed=hash(c["strategy_id"]) % 1000)
        for c in candidates
    }
    return dict(
        allocator_id="a1",
        preferences=preferences or {},
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=portfolio_aum,
    )


# --- 1/20 -----------------------------------------------------------------
def test_empty_mandates_fit_score_one():
    """SCORING-04: allocator with all-NULL mandates → mandate_fit_score = 1.0
    on every candidate."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    candidates = [_make_candidate(f"s{i}") for i in range(5)]
    args = _make_personalized_args(candidates, preferences={})
    result = score_candidates(**args)
    for c in result["candidates"]:
        assert c["score_breakdown"]["mandate_fit_score"] == 1.0


# --- 2/20 -----------------------------------------------------------------
def test_partial_mandates_averaging_correctness():
    """Mandate with 1–2 dimensions set → other dimensions return 1.0, average
    reflects only active dimensions."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # max_weight is the only active dimension; add_weight (10%) > max_weight (5%)
    # so mw_score < 1.0, other three dims = 1.0 → score ∈ (0, 1).
    candidates = [_make_candidate("s1")]
    args = _make_personalized_args(
        candidates,
        preferences={"max_weight": 0.05, "target_ticket_size_usd": 100_000},
        portfolio_aum=1_000_000,  # 100k/1m = 10% add_weight
    )
    result = score_candidates(**args)
    score = result["candidates"][0]["score_breakdown"]["mandate_fit_score"]
    # 3 dims at 1.0 + 1 dim < 1.0 → average strictly between 0.75 and 1.0
    assert 0.75 <= score < 1.0


# --- 3/20 -----------------------------------------------------------------
def test_fully_specified_mandates_four_dimensions_active():
    """All 4 mandate dimensions active → mandate_fit_raw has per-dimension
    breakdown. style_exclusions_honored=True for scored rows."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    candidates = [_make_candidate("s1", manager_aum=5_000_000, subtype="Momentum")]
    args = _make_personalized_args(
        candidates,
        preferences={
            "max_weight": 0.20,
            "correlation_ceiling": 0.5,
            "liquidity_preference": "medium",
            "style_exclusions": [],  # empty → no exclude
        },
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]["mandate_fit_raw"]
    assert "max_weight" in raw
    assert "correlation_ceiling" in raw
    assert "liquidity_preference" in raw
    assert "style_exclusions_honored" in raw
    assert raw["style_exclusions_honored"] is True


# --- 4/20 -----------------------------------------------------------------
def test_max_weight_violation_tapers_below_one():
    """ROADMAP SC3: add_weight > max_weight → mandate_fit_score < 1.0 AND
    final_score lower than the same candidate with add_weight ≤ max_weight."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # Candidate A: add_weight (10%) > max_weight (5%) → penalty
    cand_a = [_make_candidate("s1")]
    args_a = _make_personalized_args(
        cand_a,
        preferences={"max_weight": 0.05, "target_ticket_size_usd": 100_000},
        portfolio_aum=1_000_000,
    )
    result_a = score_candidates(**args_a)
    # Candidate B: add_weight (10%) ≤ max_weight (20%) → no penalty
    cand_b = [_make_candidate("s1")]
    args_b = _make_personalized_args(
        cand_b,
        preferences={"max_weight": 0.20, "target_ticket_size_usd": 100_000},
        portfolio_aum=1_000_000,
    )
    result_b = score_candidates(**args_b)
    score_a = result_a["candidates"][0]["score_breakdown"]["mandate_fit_score"]
    score_b = result_b["candidates"][0]["score_breakdown"]["mandate_fit_score"]
    assert score_a < 1.0
    assert score_b == 1.0
    # Final score should also be lower for A than B
    assert result_a["candidates"][0]["score"] < result_b["candidates"][0]["score"]


# --- 5/20 -----------------------------------------------------------------
def test_max_weight_boundary_equality_returns_one():
    """add_weight == max_weight → mandate_fit = 1.0 exactly."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    cand = [_make_candidate("s1")]
    args = _make_personalized_args(
        cand,
        preferences={"max_weight": 0.10, "target_ticket_size_usd": 100_000},
        portfolio_aum=1_000_000,  # 10% add_weight = 10% max_weight
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]["mandate_fit_raw"]
    assert raw["max_weight"] == 1.0


# --- 5b -------------------------------------------------------------------
# Audit closure M-0743: the prior mandate-fit suite covered equality (test 5)
# and one violation case (test 4, add_weight=10% vs max_weight=5%) but never
# the 2× floor-clamp boundary. The taper formula is
# `mw_score = max(0.0, 1 - (add_weight - max_w) / max_w)` — without the
# `max(0.0, …)` clamp, add_weight = 3 × max_w would produce a NEGATIVE
# mw_score that then biases the four-dim average downward. The parametrized
# test below pins the floor at the 2× boundary AND beyond, so a regression
# that drops the floor clamp fails loudly.
# add_weight in this engine is clamped to [0.01, 0.5] (services/match_engine.py:662),
# so to drive add_weight to 2× and 3× max_w we set max_w to small values
# (e.g. 0.05 → 2× = 0.10, 3× = 0.15, both ≤ 0.5).
@pytest.mark.parametrize(
    "ticket_size_usd,portfolio_aum,max_w,expected",
    [
        # ticket/aum gives add_weight; max_w is the ceiling.
        # add_weight = 2 × max_w → 1 - (2x - x)/x = 0 (floor clamp boundary)
        (100_000, 1_000_000, 0.05, 0.0),
        # add_weight = 3 × max_w → 1 - (3x - x)/x = -1; clamped to 0
        (150_000, 1_000_000, 0.05, 0.0),
        # add_weight = 1.5 × max_w → 1 - 0.5 = 0.5 (midpoint, no clamp)
        (75_000, 1_000_000, 0.05, 0.5),
    ],
)
def test_max_weight_floor_clamp_at_two_times_boundary(
    ticket_size_usd: int,
    portfolio_aum: int,
    max_w: float,
    expected: float,
):
    """add_weight ≥ 2 × max_weight → mw_score floored to 0.0 (no negative)."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    cand = [_make_candidate("s1")]
    args = _make_personalized_args(
        cand,
        preferences={"max_weight": max_w, "target_ticket_size_usd": ticket_size_usd},
        portfolio_aum=portfolio_aum,
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]["mandate_fit_raw"]
    assert raw["max_weight"] == pytest.approx(expected, abs=1e-9), (
        f"mw_score floor regression: add_weight≈{ticket_size_usd/portfolio_aum:.2%}, "
        f"max_w={max_w:.2%}, expected mw_score={expected}, got {raw['max_weight']}"
    )
    # Defense in depth: the clamp must never produce a negative value, even
    # if a future maintainer changes the formula.
    assert raw["max_weight"] >= 0.0, (
        f"mw_score went negative ({raw['max_weight']}) — floor clamp missing"
    )


# --- 6/20 -----------------------------------------------------------------
def test_style_excluded_hard_exclude():
    """SCORING-07b: candidate.subtype in style_exclusions → in excluded[] with
    reason='style_excluded', NOT in candidates[]. Full-universe run (≥5 eligible)
    so relaxation does not kick in."""
    # Need enough eligible candidates (≥5) so relaxation does NOT fire
    candidates = [_make_candidate(f"s{i}", subtype="Momentum") for i in range(5)]
    candidates.append(_make_candidate("bad", subtype="Mean Reversion"))
    args = _make_personalized_args(
        candidates,
        preferences={"style_exclusions": ["Mean Reversion"]},
    )
    result = score_candidates(**args)
    assert all(c["strategy_id"] != "bad" for c in result["candidates"])
    assert any(
        e["strategy_id"] == "bad" and e["exclusion_reason"] == "style_excluded"
        for e in result["excluded"]
    )


# --- 7/20 -----------------------------------------------------------------
def test_style_excluded_relaxation_branch():
    """<5 eligible → SOFT exclusions (including style_excluded) drop, candidate
    resurfaces."""
    candidates = [
        _make_candidate(f"s{i}", subtype="Mean Reversion")
        for i in range(3)  # only 3 — relaxation kicks in
    ]
    args = _make_personalized_args(
        candidates,
        preferences={"style_exclusions": ["Mean Reversion"]},
    )
    result = score_candidates(**args)
    assert result["filter_relaxed"] is True
    # After relaxation, all 3 appear in candidates[]
    assert len(result["candidates"]) == 3


# --- 8/20 -----------------------------------------------------------------
def test_correlation_ceiling_breach_penalty():
    """SCORING-07c: corr_with_portfolio > correlation_ceiling → mandate_fit < 1.0."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # Same-seed returns → perfect correlation (~1.0) > ceiling
    portfolio_strategies = [{"strategy_id": "owned1"}]
    portfolio_returns = {"owned1": _make_returns_series(seed=1)}
    cand_returns = {"s1": _make_returns_series(seed=1)}  # identical
    candidates = [_make_candidate("s1")]
    args = dict(
        allocator_id="a1",
        preferences={"correlation_ceiling": 0.3},
        portfolio_strategies=portfolio_strategies,
        portfolio_returns=portfolio_returns,
        portfolio_weights={"owned1": 1.0},
        candidate_strategies=candidates,
        candidate_returns=cand_returns,
        portfolio_aum=1_000_000,
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]
    if raw.get("corr_with_portfolio") is not None and raw["corr_with_portfolio"] > 0.3:
        assert result["candidates"][0]["score_breakdown"]["mandate_fit_score"] < 1.0


# --- 9/20 -----------------------------------------------------------------
def test_correlation_ceiling_null_corr_is_neutral():
    """corr_with_portfolio is None (sparse overlap) → correlation dimension = 1.0
    (no penalty for data sparseness)."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # Screening mode → no portfolio correlation to compute
    candidates = [_make_candidate(f"s{i}") for i in range(5)]
    result = score_candidates(
        allocator_id="a1",
        preferences={"correlation_ceiling": 0.5},
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    for c in result["candidates"]:
        raw = c["score_breakdown"]["raw"]["mandate_fit_raw"]
        assert raw["correlation_ceiling"] == 1.0


# --- 10/20 ----------------------------------------------------------------
def test_liquidity_two_tier_gap_high_to_low():
    """allocator=high, candidate tier=low → lp_score = 0.0."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # manager_aum = $500k → low tier (< $1M)
    candidates = [_make_candidate("s1", manager_aum=500_000)]
    args = _make_personalized_args(
        candidates,
        preferences={"liquidity_preference": "high"},
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]["mandate_fit_raw"]
    assert raw["liquidity_preference"] == 0.0


# --- 11/20 ----------------------------------------------------------------
def test_liquidity_low_to_high_is_neutral():
    """allocator=low, candidate tier=high → lp_score = 1.0 (more liquid is
    strictly better; penalize only when candidate tier is LOWER)."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    candidates = [_make_candidate("s1", manager_aum=50_000_000)]  # high tier
    args = _make_personalized_args(
        candidates,
        preferences={"liquidity_preference": "low"},
    )
    result = score_candidates(**args)
    raw = result["candidates"][0]["score_breakdown"]["raw"]["mandate_fit_raw"]
    assert raw["liquidity_preference"] == 1.0


# --- 12/20 ----------------------------------------------------------------
def test_weight_overrides_normalization_invariant():
    """Under any scoring_weight_overrides input (even extreme) the four
    effective top-level weights sum to 1.0 ± 1e-9.

    Audit closure M-0742: the prior implementation only asserted
    `0 <= score <= 100.001`, which is automatically satisfied as long as
    `total > 0` and each sub-score is in [0, 1] — meaning a regression that
    forgot the renormalize division (final_score = 100 × Σ wᵢsᵢ instead of
    100 × Σ wᵢsᵢ / Σ wᵢ) would still pass when sub-component scores are
    sufficiently small. Per CLAUDE.md Rule 9 — assert the underlying invariant
    directly.

    Strategy: hold the FOUR sub-scores constant across runs by using the same
    candidate inputs, then vary only the override scale uniformly. If the
    renormalization is correct, scaled_i = W_i × s and total = s × Σ W_i = s
    (since Σ W_i = 1.0 by construction), so effective_i = W_i — i.e. uniform
    scaling cancels and the final score must equal the no-overrides baseline.
    A regression that omits the division by `total` would break this
    cancellation and produce a different score under each scale. The exact-
    equality check (within 1e-9) is the direct invariant assertion.

    The original bounds-only check is preserved as a defense-in-depth tail
    so extreme / clamped overrides still trip if the clamp itself regresses.
    """
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")

    # Strategy: hold sub-scores CONSTANT across override sets by using the
    # SAME candidate inputs. Then if renormalize is correct, final_score is
    # IDENTICAL across all override shapes (because Σ effective_w = 1.0 always
    # and each sub-score is the same). If renormalize is broken, scores drift.
    candidates = [_make_candidate("s1", sharpe=1.5, track_record_days=400, manager_aum=5_000_000)]

    # Baseline: no overrides → uses raw 0.40/0.30/0.15/0.15
    baseline = score_candidates(**_make_personalized_args(
        candidates, preferences={"scoring_weight_overrides": {}},
    ))
    assert baseline["candidates"], "baseline run produced no candidates"
    baseline_score = baseline["candidates"][0]["score"]

    # Sub-scores are determined ONLY by candidate + portfolio + non-weight prefs.
    # Override scaling × renormalization should NOT change them. So with a
    # uniform scaling (all four overrides at the same value), the renormalize
    # cancels out the scale and final_score must equal baseline_score.
    for uniform_scale in [0.5, 1.0, 1.5]:
        args = _make_personalized_args(
            candidates,
            preferences={"scoring_weight_overrides": {
                "W_PORTFOLIO_FIT": uniform_scale,
                "W_PREFERENCE_FIT": uniform_scale,
                "W_TRACK_RECORD": uniform_scale,
                "W_CAPACITY_FIT": uniform_scale,
            }},
        )
        result = score_candidates(**args)
        assert result["candidates"], f"uniform scale {uniform_scale} produced no candidates"
        score = result["candidates"][0]["score"]
        # Uniform scaling cancels: scaled_i = W_i × s, total = s × Σ W_i = s,
        # effective_i = W_i × s / s = W_i. So scores must match baseline.
        assert score == pytest.approx(baseline_score, abs=1e-9), (
            f"uniform override scale={uniform_scale} drifted score "
            f"({score}) from baseline ({baseline_score}) — renormalization broken"
        )

    # Extreme / clamped overrides must still stay in [0, 100].
    for overrides in [
        {"W_PORTFOLIO_FIT": 10.0},      # clamped to 1.5
        {"W_PREFERENCE_FIT": 0.01},     # clamped to 0.5
        {"W_TRACK_RECORD": 100.0, "W_CAPACITY_FIT": 0.0},  # both clamped
        {},                              # no overrides
    ]:
        args = _make_personalized_args(
            candidates,
            preferences={"scoring_weight_overrides": overrides},
        )
        result = score_candidates(**args)
        assert result["candidates"], f"overrides={overrides} produced no candidates"
        score = result["candidates"][0]["score"]
        # Final score is a weighted average of sub-scores in [0, 1] times 100,
        # with effective weights summing to 1.0 — must stay in [0, 100].
        assert 0 <= score <= 100.001, (
            f"overrides={overrides} produced out-of-range score={score}"
        )


# --- 13/20 ----------------------------------------------------------------
def test_weight_overrides_missing_keys_default_one():
    """Override dict with only one key → other three scale by 1.0,
    renormalized across all four."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # overrides = {"W_PORTFOLIO_FIT": 1.3} → other 3 scale by 1.0, bumps
    # portfolio_fit weight relative to v1 default 0.40.
    candidates = [_make_candidate(f"s{i}") for i in range(5)]
    args = _make_personalized_args(
        candidates,
        preferences={"scoring_weight_overrides": {"W_PORTFOLIO_FIT": 1.3}},
    )
    result = score_candidates(**args)
    # Sanity: at least produces a non-trivial result — normalization didn't
    # zero everything out. Actual weight values are internal; verified via
    # the golden-snapshot test.
    assert len(result["candidates"]) > 0
    for c in result["candidates"]:
        assert 0 <= c["score"] <= 100.001


# --- 14/20 ----------------------------------------------------------------
def test_weight_overrides_clamp_to_one_point_five():
    """Override value 10.0 → clamped to 1.5 before renormalize (no runaway
    weight). Test by showing override of 10.0 produces same result as 1.5."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    candidates = [_make_candidate(f"s{i}") for i in range(3)]
    args_extreme = _make_personalized_args(
        candidates,
        preferences={"scoring_weight_overrides": {"W_PORTFOLIO_FIT": 10.0}},
    )
    args_clamped = _make_personalized_args(
        candidates,
        preferences={"scoring_weight_overrides": {"W_PORTFOLIO_FIT": 1.5}},
    )
    r_extreme = score_candidates(**args_extreme)
    r_clamped = score_candidates(**args_clamped)
    # Same ordering, same scores (clamp collapsed them)
    assert [c["strategy_id"] for c in r_extreme["candidates"]] == \
           [c["strategy_id"] for c in r_clamped["candidates"]]
    for c1, c2 in zip(r_extreme["candidates"], r_clamped["candidates"]):
        assert abs(c1["score"] - c2["score"]) < 1e-9


# --- 15/20 ----------------------------------------------------------------
def test_weight_overrides_none_is_v1_behavior():
    """scoring_weight_overrides = None → engine uses unmodified v1 top-level
    weights (0.40/0.30/0.15/0.15)."""
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # Compare None override with no scoring_weight_overrides key at all —
    # both should produce identical scores.
    candidates = [_make_candidate(f"s{i}") for i in range(3)]
    args_none = _make_personalized_args(
        candidates,
        preferences={"scoring_weight_overrides": None},
    )
    args_missing = _make_personalized_args(candidates, preferences={})
    r_none = score_candidates(**args_none)
    r_missing = score_candidates(**args_missing)
    for c1, c2 in zip(r_none["candidates"], r_missing["candidates"]):
        assert c1["strategy_id"] == c2["strategy_id"]
        assert abs(c1["score"] - c2["score"]) < 1e-9


# --- 16/20 ----------------------------------------------------------------
def test_determinism_with_mandates():
    """Same inputs with fully-specified mandates → byte-identical JSON output."""
    candidates = [
        _make_candidate(f"s{i}", subtype="Momentum", manager_aum=5_000_000)
        for i in range(5)
    ]
    args = _make_personalized_args(
        candidates,
        preferences={
            "max_weight": 0.10,
            "correlation_ceiling": 0.5,
            "liquidity_preference": "medium",
            "style_exclusions": [],
            "scoring_weight_overrides": {"W_PORTFOLIO_FIT": 1.2},
        },
    )
    r1 = score_candidates(**args)
    r2 = score_candidates(**args)
    assert to_canonical_json(r1) == to_canonical_json(r2)


# --- 17/20 ----------------------------------------------------------------
def test_mandate_fit_key_present_both_modes():
    """SCORING-02: every scored candidate row has score_breakdown.mandate_fit_score
    in both personalized and screening modes."""
    # Screening mode
    candidates = [_make_candidate(f"s{i}") for i in range(5)]
    result_screening = score_candidates(
        allocator_id="a1",
        preferences=None,
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    for c in result_screening["candidates"]:
        assert "mandate_fit_score" in c["score_breakdown"]
        v = c["score_breakdown"]["mandate_fit_score"]
        assert isinstance(v, (int, float))
        assert 0.0 <= v <= 1.0

    # Personalized mode
    candidates_p = [_make_candidate(f"s{i}") for i in range(5)]
    args_p = _make_personalized_args(candidates_p, preferences={})
    result_personalized = score_candidates(**args_p)
    for c in result_personalized["candidates"]:
        assert "mandate_fit_score" in c["score_breakdown"]
        v = c["score_breakdown"]["mandate_fit_score"]
        assert isinstance(v, (int, float))
        assert 0.0 <= v <= 1.0


# --- 18/20 ----------------------------------------------------------------
def test_weights_version_pinned_v2():
    """SCORING-01: WEIGHTS_VERSION pinned to 'v2.0.0' — weight composition is
    unchanged across Phase 09's input-layer rewire (D-17). ENGINE_VERSION is
    asserted separately in the Phase 09 D-17 section below."""
    assert WEIGHTS_VERSION == "v2.0.0", \
        f"Expected WEIGHTS_VERSION='v2.0.0', got {WEIGHTS_VERSION!r}"


# --- 19/20 ----------------------------------------------------------------
def test_v1_prefs_backward_compat_rank_order():
    """SCORING-04 is interpreted as rank-order invariance, NOT absolute-score
    equality (absolute scores shift uniformly by +0.12 under the 0.6/0.4
    composition per D-02). User sign-off captured in CONTEXT Open Question Q5
    / RESEARCH 2026-04-18.

    An allocator whose preferences dict has no mandate keys (pre-Phase-3 shape)
    gets mandate_fit_score = 1.0 AND produces the SAME rank order across a
    5-candidate universe as engine v1 did.
    """
    if not MANDATE_FIT_IMPORTED:
        pytest.skip("wave 0 — _compute_mandate_fit_score not yet imported")
    # Deterministic 5-candidate universe with varied sharpe/track record
    candidates = [
        _make_candidate("s1", sharpe=0.8, track_record_days=100),
        _make_candidate("s2", sharpe=1.5, track_record_days=500),
        _make_candidate("s3", sharpe=2.0, track_record_days=1000),
        _make_candidate("s4", sharpe=1.2, track_record_days=300),
        _make_candidate("s5", sharpe=0.5, track_record_days=50),
    ]
    # v1-shaped preferences (no mandate keys)
    result = score_candidates(
        allocator_id="a1",
        preferences={
            "min_sharpe": 0.3,
            "min_track_record_days": 30,
            "max_drawdown_tolerance": 0.5,
        },
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    # All candidates get mandate_fit_score = 1.0
    for c in result["candidates"]:
        assert c["score_breakdown"]["mandate_fit_score"] == 1.0
    # Rank order: longer track + higher sharpe beats shorter/lower.
    # s3 > s2 > s4 > s1 > s5 by preference_fit + track_record
    ranks = [c["strategy_id"] for c in result["candidates"]]
    assert ranks.index("s3") < ranks.index("s2")
    assert ranks.index("s2") < ranks.index("s4")
    assert ranks.index("s4") < ranks.index("s1")


# --- 20/20 ----------------------------------------------------------------
def test_v1_to_v2_golden_snapshot():
    """Frozen v2.0.0 output for a deterministic 3-candidate universe. Catches
    accidental math drift across future refactors. Regenerate via
    REGENERATE_GOLDEN=1 pytest tests/test_match_engine.py::test_v1_to_v2_golden_snapshot.
    """
    candidates = [
        _make_candidate(f"s{i}", sharpe=1.0 + i * 0.1, subtype="Mean Reversion")
        for i in range(3)
    ]
    args = dict(
        allocator_id="a1",
        preferences={
            "max_weight": 0.10,
            "correlation_ceiling": 0.5,
            "liquidity_preference": "high",
            "style_exclusions": [],
            "scoring_weight_overrides": None,
        },
        portfolio_strategies=[],
        portfolio_returns={},
        portfolio_weights={},
        candidate_strategies=candidates,
        candidate_returns={},
    )
    result = score_candidates(**args)
    actual = to_canonical_json(result)
    expected_path = FIXTURES_DIR / "match_engine_v2_golden.json"
    if os.environ.get("REGENERATE_GOLDEN"):
        expected_path.write_text(actual + "\n")
        pytest.skip(
            "Regenerated golden fixture — re-run without REGENERATE_GOLDEN to assert"
        )
    expected = expected_path.read_text().strip()
    assert actual == expected, (
        "Golden snapshot drift — regen via REGENERATE_GOLDEN=1 if math change is intentional"
    )


# --- H-0755: independent sanity guard on the committed golden fixture --------
def test_v2_golden_fixture_passes_sanity_invariants():
    """The match_engine_v2 golden is a single-line minified blob extracted
    verbatim from engine output — a human cannot read it to validate the math,
    and REGENERATE_GOLDEN=1 overwrites it with NO sanity check (unlike
    test_feedback_engine's golden, which fails if ceiling/floor regen to {}).

    This test reads the COMMITTED fixture and asserts engine-independent
    range/structural invariants that any correct score composition MUST satisfy.
    It is the sanity oracle the regen path lacks: a silent math drift that
    produced an out-of-range score, a NaN/inf, an impossible sub-score, or a
    broken rank ordering would be frozen as the new 'expected' by a naive regen
    — but it would fail HERE, because these bounds come from the spec, not from
    re-running the engine.
    """
    import json
    import math

    data = json.loads((FIXTURES_DIR / "match_engine_v2_golden.json").read_text())

    # Structural shape that a non-empty, non-{} regen must preserve.
    assert isinstance(data, dict) and data, "golden regenerated to empty/non-dict"
    assert data["engine_version"] == ENGINE_VERSION, (
        f"golden engine_version {data['engine_version']!r} != current "
        f"{ENGINE_VERSION!r} — regen forgot the version bump, or vice versa"
    )
    assert data["weights_version"] == WEIGHTS_VERSION
    candidates = data["candidates"]
    assert isinstance(candidates, list) and len(candidates) == 3, (
        "golden must hold the deterministic 3-candidate universe"
    )

    SUBSCORE_KEYS = (
        "capacity_fit",
        "mandate_fit_score",
        "preference_fit",
        "track_record",
    )

    prev_score = None
    seen_ranks = []
    for c in candidates:
        score = c["score"]
        # Composite score is a 0..100 percentage. A drift that pushed it out of
        # band (e.g. a missing /total renormalization, or a *100 applied twice)
        # would be invisible in the minified blob but caught here.
        assert isinstance(score, (int, float)) and math.isfinite(score), (
            f"score {score!r} is non-finite — NaN/inf leaked into the golden"
        )
        assert 0.0 <= score <= 100.0, f"score {score} out of [0,100]"
        assert c["score_error"] is False, "golden froze a score_error=True row"

        bd = c["score_breakdown"]
        for k in SUBSCORE_KEYS:
            v = bd[k]
            assert isinstance(v, (int, float)) and math.isfinite(v), (
                f"sub-score {k}={v!r} non-finite"
            )
            # Each component sub-score is a normalized 0..1 weight.
            assert 0.0 <= v <= 1.0, f"sub-score {k}={v} out of [0,1]"

        seen_ranks.append(c["rank"])
        # rank 1 is the best; score must be monotonically non-increasing as rank
        # increases (the engine sorts descending by score).
        if prev_score is not None:
            assert score <= prev_score + 1e-9, (
                f"rank {c['rank']} score {score} exceeds the better-ranked "
                f"score {prev_score} — ranking/score ordering is inconsistent"
            )
        prev_score = score

    # Ranks are a dense 1..N permutation — no gaps, no dupes.
    assert sorted(seen_ranks) == list(range(1, len(candidates) + 1)), (
        f"ranks {seen_ranks} are not a dense 1..N sequence"
    )


# --- H-0756: ULP-scale composition anchor on the committed golden ------------
def test_v2_golden_composite_score_matches_independent_recomposition():
    """H-0756: the range/structural sanity guard above closes the catastrophic
    drift class (NaN/inf/out-of-range/broken-rank) but is BLIND to the specific
    hazard this finding names: a composition-order refactor (hoisting the
    renormalization out of the candidate loop, or swapping `0.6*p + 0.4*m` for
    an fma) shifts each per-row score by ~1 ULP — e.g. 74.14999999999999 -> 74.15.
    Every sanity invariant still passes (74.15 is in [0,100], sub-scores
    unchanged, rank order intact), so a naive `REGENERATE_GOLDEN=1` (which has
    NO sanity check at all) would silently re-baseline the drifted math and the
    TOP_N intro boundary could move WITHOUT anyone noticing.

    This test is the independent ULP anchor the byte-exact snapshot lacks: it
    recomposes the screening-mode composite score FROM the committed sub-scores
    (preference_fit / mandate_fit_score / track_record / capacity_fit) using the
    documented D-02 + screening-weight spec formula — NOT by re-running
    score_candidates. The recomposition is asserted EXACTLY equal to the stored
    `score` (today the gap is bit-for-bit 0.0). A 1-ULP composition drift makes
    the regenerated `score` diverge from this spec-anchored value by ~1.4e-14
    and fails HERE, forcing whoever regenerates to consciously confirm the math
    move instead of rubber-stamping it.

    Note the weights are imported from the engine (not hard-coded): if the
    weight CONSTANTS themselves are retuned that is a deliberate, separately
    WEIGHTS_VERSION-gated change and this anchor moves with them. What it pins
    is the COMPOSITION (the operation that combines sub-scores into the score),
    which is exactly the surface H-0756 says a refactor silently perturbs.
    """
    import json

    data = json.loads((FIXTURES_DIR / "match_engine_v2_golden.json").read_text())
    assert data["mode"] == "screening", (
        "this anchor assumes the golden's screening-mode composition "
        "(no portfolio_fit term); regen changed the fixture's mode"
    )

    for c in data["candidates"]:
        bd = c["score_breakdown"]
        # The golden is screening mode: there is no portfolio_fit term, so the
        # composite reduces to the three screening weights over the composed
        # effective_preference_fit + track_record + capacity_fit.
        assert "portfolio_fit" not in bd, (
            f"{c['strategy_id']}: screening-mode golden unexpectedly carries a "
            "portfolio_fit sub-score — composition formula below would be wrong"
        )
        # D-02 composition: effective_preference_fit = 0.6*preference + 0.4*mandate
        effective_preference_fit = (
            0.6 * bd["preference_fit"] + 0.4 * bd["mandate_fit_score"]
        )
        recomposed = 100 * (
            W_SCREENING_PREFERENCE_FIT * effective_preference_fit
            + W_SCREENING_TRACK_RECORD * bd["track_record"]
            + W_SCREENING_CAPACITY_FIT * bd["capacity_fit"]
        )
        # EXACT equality: catches a 1-ULP composition drift the [0,100] sanity
        # band cannot. The float-stable golden was produced by this exact op
        # order, so the gap is 0.0 today; any reassociation/fma/renorm-hoist
        # that perturbs the LSB of the stored score breaks this assertion.
        assert recomposed == c["score"], (
            f"H-0756: {c['strategy_id']} stored score {c['score']!r} != "
            f"independent spec recomposition {recomposed!r} "
            f"(delta {abs(recomposed - c['score']):.3e}). A composition-order "
            "refactor shifted the per-row score; do NOT blindly "
            "REGENERATE_GOLDEN — confirm the math move is intended and that the "
            "TOP_N intro boundary did not silently shift."
        )


# ---------------------------------------------------------------------------
# Phase 09 / D-17: ENGINE_VERSION bump assertion
# ---------------------------------------------------------------------------


def test_engine_version_phase09_bump():
    """Phase 09 D-17 bumped ENGINE_VERSION to v2.1.0 after the input-layer rewire;
    Phase 166.1.1 DDSIGN bumps it to v2.2.0; Phase 167.1.1.1 BRIDGERETURNS bumps it to v2.3.0
    (D-12: the input layer changed, returns from marks and the AUM from holdingEquityContribution);
    Phase 167.1.1.1 GAP-01 bumps it to v2.4.0 (the persisted score_breakdown.raw shape changed:
    the short-overlap marker keys, and data_completeness None on that path);
    Phase 311 ROLEWALK bumps it to v2.5.0 (the input layer changed: track_record_days is the
    span of the strategy's own record, no longer the never-filled strategies.start_date);
    Phase 308 NUM-01 bumps it to v2.6.0 (the drawdown axis counts a loss on the first shared day).

    _should_skip_allocator trigger #2 auto-invalidates cached v2.0.0 / v2.1.0
    batches on first post-ship cron run via engine_version != ENGINE_VERSION check.
    Phase 166.1.1 DDSIGN: the drawdown axis of portfolio_fit changed sign, so
    batches scored before and after the fix must be distinguishable by
    match_batches.engine_version. WEIGHTS_VERSION stays v2.0.0 (no weight changed).
    """
    assert ENGINE_VERSION == "v2.6.0", (
        f"Phase 308 NUM-01: expected ENGINE_VERSION='v2.6.0', got '{ENGINE_VERSION}'. "
        "Bump ENGINE_VERSION in services/match_engine.py."
    )
    # WEIGHTS_VERSION unchanged per D-17 (weight composition identical; only input layer changed)
    assert WEIGHTS_VERSION == "v2.0.0", (
        f"WEIGHTS_VERSION should remain 'v2.0.0', got '{WEIGHTS_VERSION}'. "
        "D-17 specifies WEIGHTS_VERSION is NOT bumped."
    )


# --- C-0230: renormalization guard survives python -O -----------------------
def test_C0230_renormalization_guard_raises_valueerror_not_assert(monkeypatch):
    """C-0230 regression: the renormalization guard in `score_candidates`
    must be a real `if ... raise ValueError(...)` so it survives stripping
    under `python -O` (which removes bare `assert` statements).

    Failure mode the audit caught: with a bare `assert total > 0`, running
    production containers with `PYTHONOPTIMIZE=1` (or `python -O`) would
    silently turn the guard into a no-op. The very next line
    `effective = {k: v / total for ...}` then divides by zero, propagating
    `inf`/NaN into every candidate score and corrupting ALL match decisions
    without surfacing an exception — exactly the failure mode flagged in
    the v0.17.1 KPI-17 retro ("silent zeros are the failure mode").

    We can't trigger `total <= 0` through ordinary inputs because each scaled
    weight is `W_X * _clamp(override, 0.5, 1.5)` and all four W_X constants
    are positive, so total >= 0.5 * sum(W_X) = 0.5 > 0 always. The only way
    to exercise the guard is to monkeypatch the weight constants to zero,
    which mirrors the structural shape of the bug (some upstream change
    setting a weight to 0/negative).
    """
    import pytest as _pytest

    from services import match_engine

    # Zero out the four top-level weight constants so scaled values become
    # 0 regardless of any override → total == 0 → guard MUST fire.
    monkeypatch.setattr(match_engine, "W_PORTFOLIO_FIT", 0.0)
    monkeypatch.setattr(match_engine, "W_PREFERENCE_FIT", 0.0)
    monkeypatch.setattr(match_engine, "W_TRACK_RECORD", 0.0)
    monkeypatch.setattr(match_engine, "W_CAPACITY_FIT", 0.0)

    candidates = [_make_candidate("s1")]
    args = _make_personalized_args(candidates, preferences={})

    # Must raise ValueError with a clear, allocator-tagged message. Under
    # `python -O` this is the exact assertion that protects production:
    # if someone reverts to `assert total > 0`, this test will NOT raise
    # ValueError and the test fails — catching the regression at CI time.
    with _pytest.raises(ValueError, match=r"renormalization produced.*non-positive sum"):
        match_engine.score_candidates(**args)

    # And the message MUST include the allocator_id so on-call can
    # reconstruct the failing batch from a JSONB error trail.
    with _pytest.raises(ValueError, match=r"allocator_id=a1"):
        match_engine.score_candidates(**args)


# --- NEW-C12-09: compute_effective_weights shared validator -------------------
class TestComputeEffectiveWeights:
    """NEW-C12-09: compute_effective_weights is the SINGLE source of truth for
    the personalized-mode override renormalization — shared by score_candidates
    (live scoring) and run_rescore_allocator_job's pre-universe-scan preflight.

    Pinning its contract directly is what lets the rescore preflight catch a
    poison overrides dict and fail 'permanent' BEFORE the ~30k universe scan: a
    corrupt overrides dict must raise the exact same error type the live scorer
    would have raised, with no drift between the two call sites.
    """

    def test_none_overrides_normalizes_to_base_weight_ratios(self) -> None:
        from services import match_engine as me

        eff = me.compute_effective_weights(None, "a1")
        assert abs(sum(eff.values()) - 1.0) < 1e-9
        # No overrides → each weight equals its base constant (they already
        # sum to 1.0, so renormalization is the identity).
        assert abs(eff["W_PORTFOLIO_FIT"] - me.W_PORTFOLIO_FIT) < 1e-9
        assert abs(eff["W_PREFERENCE_FIT"] - me.W_PREFERENCE_FIT) < 1e-9
        assert abs(eff["W_TRACK_RECORD"] - me.W_TRACK_RECORD) < 1e-9
        assert abs(eff["W_CAPACITY_FIT"] - me.W_CAPACITY_FIT) < 1e-9

    def test_empty_dict_overrides_equals_none(self) -> None:
        from services import match_engine as me

        assert me.compute_effective_weights({}, "a1") == me.compute_effective_weights(None, "a1")

    def test_uniform_override_cancels_in_renormalization(self) -> None:
        from services import match_engine as me

        base = me.compute_effective_weights(None, "a1")
        scaled = me.compute_effective_weights({k: 1.3 for k in base}, "a1")
        # A uniform multiplier on all four weights cancels in the /total step,
        # so the renormalized weights are unchanged.
        for k in base:
            assert abs(base[k] - scaled[k]) < 1e-9

    def test_extreme_override_is_clamped_to_band(self) -> None:
        from services import match_engine as me

        # 10.0 clamps to 1.5; -5 clamps to 0.5 — same as scoring the clamped
        # values directly.
        a = me.compute_effective_weights({"W_PORTFOLIO_FIT": 10.0}, "a1")
        b = me.compute_effective_weights({"W_PORTFOLIO_FIT": 1.5}, "a1")
        assert a == b
        assert abs(sum(a.values()) - 1.0) < 1e-9

    def test_non_dict_overrides_raises_attributeerror(self) -> None:
        from services import match_engine as me

        with pytest.raises(AttributeError):
            me.compute_effective_weights(["not", "a", "dict"], "a1")

    def test_non_numeric_override_value_raises_typeerror(self) -> None:
        from services import match_engine as me

        with pytest.raises(TypeError):
            me.compute_effective_weights({"W_PORTFOLIO_FIT": "high"}, "a1")

    def test_nonpositive_sum_raises_valueerror_with_allocator_id(self, monkeypatch) -> None:
        from services import match_engine as me

        # Zero the base constants so the scaled sum is 0 regardless of override —
        # mirrors the C-0230 guard, proving the extracted helper carries it.
        monkeypatch.setattr(me, "W_PORTFOLIO_FIT", 0.0)
        monkeypatch.setattr(me, "W_PREFERENCE_FIT", 0.0)
        monkeypatch.setattr(me, "W_TRACK_RECORD", 0.0)
        monkeypatch.setattr(me, "W_CAPACITY_FIT", 0.0)
        with pytest.raises(ValueError, match=r"non-positive sum.*allocator_id=a9"):
            me.compute_effective_weights({}, "a9")


# ---------------------------------------------------------------------------
# 194 D-11/D-15: the span each lift is measured over, the verdict of the two records
# it compares, and the reason text that follows it. Expected spans come from the
# fixture's own dates, never from the code under test.
# ---------------------------------------------------------------------------


def _dated_series(n_days: int, start: str, seed: int) -> pd.Series:
    import numpy as np

    rng = np.random.default_rng(seed)
    dates = pd.date_range(start, periods=n_days, freq="D")
    return pd.Series(rng.normal(0.001, 0.01, n_days), index=dates, name="ret")


def _fit(book: pd.Series, cand: pd.Series) -> dict[str, Any]:
    from services.match_engine import _compute_portfolio_fit_components

    return _compute_portfolio_fit_components(
        portfolio_returns_series=book,
        portfolio_weights={"b1": 1.0},
        portfolio_strategies_returns={"b1": book},
        candidate_returns=cand,
        add_weight=0.10,
    )


def test_fit_components_carry_span_and_state_of_the_aligned_window():
    # Both records 60 days: the window is 60 days covered, and a 60-day record fails D-15.
    book60 = _dated_series(60, "2025-01-01", 1)
    cand60 = _dated_series(60, "2025-01-01", 2)
    out = _fit(book60, cand60)
    assert out["sharpe_lift_span_days"] == (book60.index[-1] - book60.index[0]).days + 1 == 60
    assert out["sharpe_lift_state"] == "withheld"

    # 400-day book, 400-day candidate overlapping the book's last 60 days: records clear,
    # window 60 < 365 -> short.
    book = _dated_series(400, "2025-01-01", 3)
    cand = _dated_series(400, "2025-12-07", 4)
    overlap = book.index.intersection(cand.index)
    out = _fit(book, cand)
    assert out["sharpe_lift_span_days"] == (overlap[-1] - overlap[0]).days + 1
    assert out["sharpe_lift_state"] == "short"

    # Two 400-day records over 400 days: the window covers 400 days, a full year -> full.
    out = _fit(_dated_series(400, "2025-01-01", 5), _dated_series(400, "2025-01-01", 6))
    assert out["sharpe_lift_span_days"] == 400
    assert out["sharpe_lift_state"] == "full"


def test_empty_and_no_candidate_components_carry_none_for_both():
    from services.match_engine import _empty_pf_components, _no_candidate_returns_components

    for comps in (_empty_pf_components(), _no_candidate_returns_components()):
        assert comps["sharpe_lift_span_days"] is None
        assert comps["sharpe_lift_state"] is None
    # No candidate returns at all goes through the real entry point too.
    book = _dated_series(100, "2025-01-01", 7)
    out = _fit(book, pd.Series(dtype=float))
    assert out["sharpe_lift_span_days"] is None and out["sharpe_lift_state"] is None


def _personalized(book: pd.Series, cand: pd.Series) -> dict[str, Any]:
    return score_candidates(
        allocator_id="a1",
        preferences={},
        portfolio_strategies=[{"strategy_id": "b1"}],
        portfolio_returns={"b1": book},
        portfolio_weights={"b1": 1.0},
        candidate_strategies=[_make_candidate("s1")],
        candidate_returns={"s1": cand},
    )


def test_score_breakdown_raw_carries_the_component_span_and_state():
    book = _dated_series(150, "2025-01-01", 8)
    cand = _dated_series(150, "2025-01-01", 9)
    comps = _fit(book, cand)
    raw = _personalized(book, cand)["candidates"][0]["score_breakdown"]["raw"]
    assert raw["sharpe_lift_span_days"] == comps["sharpe_lift_span_days"] == 150
    assert raw["sharpe_lift_state"] == comps["sharpe_lift_state"] == "short"


def test_gate_state_never_moves_the_score(monkeypatch):
    """The state is a display rule: forcing it to every other value leaves score and lift fixed."""
    import services.match_engine as me

    book = _dated_series(60, "2025-01-01", 10)
    cand = _dated_series(60, "2025-01-01", 11)
    base = _personalized(book, cand)["candidates"][0]
    assert base["score_breakdown"]["raw"]["sharpe_lift_state"] == "withheld"
    for forced in ("full", "short", "null"):
        monkeypatch.setattr(me, "sharpe_lift_gate", lambda *a, _f=forced, **k: (59, _f, None))
        other = _personalized(book, cand)["candidates"][0]
        assert other["score"] == base["score"]
        assert other["score_breakdown"]["raw"]["sharpe_lift"] == base["score_breakdown"]["raw"]["sharpe_lift"]
        assert other["score_breakdown"]["raw"]["sharpe_lift_state"] == forced


def _reasons(state: Any, span: Any) -> list[str]:
    from services.match_engine import _generate_reasons

    raw: dict[str, Any] = {"sharpe_lift": 0.3, "corr_with_portfolio": None}
    if state is not None:
        raw["sharpe_lift_state"] = state
        raw["sharpe_lift_span_days"] = span
    cand = _make_candidate("s1", track_record_days=0)
    return _generate_reasons(cand, {}, {"raw": raw}, "personalized")


def test_lift_reason_withheld_is_dropped():
    assert not [r for r in _reasons("withheld", 59) if "Lifts portfolio Sharpe" in r]


@pytest.mark.parametrize("span", [60, 200])
def test_lift_reason_short_is_qualified_with_the_overlap(span):
    assert f"Lifts portfolio Sharpe by +0.30 over {span} days of overlap, under one year" in _reasons(
        "short", span
    )


@pytest.mark.parametrize("state", ["full", None])
def test_lift_reason_full_or_legacy_is_todays_text(state):
    assert "Lifts portfolio Sharpe by +0.30" in _reasons(state, 400)


# ---------------------------------------------------------------------------
# 194 round 2 WR-02: the lift reason is gated on each record's REAL asset class, not on
# the crypto bound for everyone. D-15: a non-crypto record clears on 60 observations, a
# crypto (or unknown-class) record on 90 calendar days. The fixture is a weekday series, so
# 62 observations span 85 days: over D-15's non-crypto minimum and under the crypto bound.
# Without the class the engine withheld this reason where the optimizer and the TS readers
# showed it, two verdicts for one record.
# ---------------------------------------------------------------------------


def _weekday_series(n_obs: int, seed: int, drift: float, vol: float) -> pd.Series:
    import numpy as np

    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2025-01-06", periods=n_obs)
    return pd.Series(rng.normal(drift, vol, n_obs), index=dates, name="ret")


def _fit_classes(
    n_obs: int, cand_class: str | None, book_class: str | None
) -> dict[str, Any]:
    from services.match_engine import _compute_portfolio_fit_components

    book = _weekday_series(n_obs, 21, 0.0002, 0.012)
    cand = _weekday_series(n_obs, 22, 0.002, 0.004)
    return _compute_portfolio_fit_components(
        portfolio_returns_series=book,
        portfolio_weights={"b1": 1.0},
        portfolio_strategies_returns={"b1": book},
        candidate_returns=cand,
        add_weight=0.10,
        candidate_asset_class=cand_class,
        book_asset_classes={"b1": book_class},
    )


def test_traditional_records_of_62_observations_over_85_days_keep_the_lift():
    out = _fit_classes(62, "traditional", "traditional")
    assert out["sharpe_lift_span_days"] == 86  # 61 weekday gaps = 85 days apart, 86 covered, from the fixture's own dates
    assert out["sharpe_lift_state"] == "short"  # shown, qualified: under one year


def test_traditional_records_of_59_observations_lose_the_lift():
    assert _fit_classes(59, "traditional", "traditional")["sharpe_lift_state"] == "withheld"


@pytest.mark.parametrize(
    "cand_class,book_class",
    [("crypto", "traditional"), ("traditional", "crypto"), (None, "traditional"), ("traditional", None)],
)
def test_a_crypto_or_unknown_class_keeps_the_stricter_90_day_bound(cand_class, book_class):
    # 85 days is under 90: a crypto or unknown-class record on either side withholds.
    assert _fit_classes(62, cand_class, book_class)["sharpe_lift_state"] == "withheld"


def test_the_lift_reason_is_shown_end_to_end_for_a_traditional_record():
    book = _weekday_series(62, 21, 0.0002, 0.012)
    cand = _weekday_series(62, 22, 0.002, 0.004)
    cand_row = {**_make_candidate("s1"), "asset_class": "traditional"}

    def run(book_class: str | None) -> dict[str, Any]:
        return score_candidates(
            allocator_id="a1",
            preferences={},
            portfolio_strategies=[{"strategy_id": "b1", "asset_class": book_class}],
            portfolio_returns={"b1": book},
            portfolio_weights={"b1": 1.0},
            candidate_strategies=[cand_row],
            candidate_returns={"s1": cand},
        )["candidates"][0]

    shown = run("traditional")
    assert shown["score_breakdown"]["raw"]["sharpe_lift"] > 0.1  # the fixture must give a lift to gate
    assert any("Lifts portfolio Sharpe" in r for r in shown["reasons"])
    withheld = run(None)  # an unprojected book leg is unknown, so crypto
    assert not any("Lifts portfolio Sharpe" in r for r in withheld["reasons"])
    assert withheld["score"] == shown["score"]  # a display rule: the score never moves
