"""289 plan 01 (BAUM-01, BAUM-03) - the compose writes the per-key AUM terminals and proves they
add up to the curve's last point before it returns.

The invariant this file holds: ``payload["key_terminals"]`` is the curve's last point split by key,
from the SAME compose run that wrote the curve. Each entry is the key's own last-day contribution
(``AllocatorEquity.last_day_levels``, recorded inside ``allocator_equity_curve`` from the series the
curve sums), folded to its key through the compose's parent map. So the levels sum to
``curve[-1].equity_usd`` by construction, and a disagreement is a refusal, never a stored breakdown.

Hand literals (every shape below states its own):
  * the OKX tracer is the stored 03-10 mark, 1194.42, on one key;
  * the multi-key shapes use flat keys (r = 0) so a key's level on every day is its anchor, and the
    sum is read off the page: 40,000 + 60,000 = 100,000.
"""
from __future__ import annotations

import dataclasses
import math
from typing import Any

import pandas as pd
import pytest

import services.allocator_equity_compose as compose_mod
from services.allocator_equity_compose import compose_allocator_equity
from services.job_worker import DispatchOutcome
from services.nav_twr import NavReconstructionError
from tests.test_nav_marks_compose_roundtrip import (
    KEY,
    OKX_MARKS,
    KeyDb,
    compose_curve,
    derive_okx,
    levels,
    seed_okx_marks,
)
from tests.test_nav_marks_writer import _real_marks_writer  # noqa: F401  (autouse: re-binds the real writer)


def _terminal_sum(payload: dict[str, Any]) -> float:
    return math.fsum(t["level_usd"] for t in payload["key_terminals"])


def _sums_to_curve_last(payload: dict[str, Any]) -> bool:
    return math.isclose(
        _terminal_sum(payload),
        payload["curve"][-1]["equity_usd"],
        rel_tol=1e-9,
        abs_tol=1e-6,
    )


# --------------------------------------------------------------------------------------
# The tracer: one OKX key, through the real derive and the real compose job
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark() -> None:
    """The scenario of ``test_okx_key_mode_compose_reproduces_every_mark``: the last stored mark is
    03-10 at 1194.42. The persisted payload carries ONE terminal for the key, equal to that mark and
    to the curve's last point, priced through the curve's last day. ``reading_day`` and ``basis`` are
    None here: plan 289-02 fills them, and a row written before it reads the same."""
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message

    payload = await compose_curve(db, capture)
    last = levels(payload)["2026-03-10"]
    assert last == pytest.approx(OKX_MARKS["2026-03-10"], rel=1e-9)
    assert payload["key_terminals"] == [
        {
            "api_key_id": KEY,
            "level_usd": last,
            "priced_through": "2026-03-10",
            "reading_day": None,
            "basis": None,
        }
    ]


@pytest.mark.asyncio
async def test_okx_key_terminals_sum_to_the_curve_last_point_through_the_real_job() -> None:
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message

    payload = await compose_curve(db, capture)
    assert payload["curve"][-1]["date"] == "2026-03-10"
    assert _sums_to_curve_last(payload)


def test_an_empty_curve_carries_an_empty_terminal_list() -> None:
    """Every key unanchored: no curve, and the field is still present as [] (a row WITHOUT the field
    was written before 289). The sum check has nothing to assert and must not raise."""
    payload = compose_allocator_equity({}, {}, {"key-A": None}, {"key-A": "dust"})
    assert payload["curve"] == []
    assert payload["key_terminals"] == []


def test_the_curve_module_exposes_the_unit_levels_it_summed() -> None:
    """The core records, per contributing unit, the level it added on the union's last day. Two flat
    keys: 40,000 and 60,000 on every day, so the last-day levels are those anchors exactly."""
    from services.allocator_equity_derive import KeyEquity, allocator_equity_curve

    days = ["2026-06-01", "2026-06-02"]
    eq = {
        "a": KeyEquity(pd.Series([40_000.0, 40_000.0], index=days)),
        "b": KeyEquity(pd.Series([60_000.0, 60_000.0], index=days)),
    }
    out = allocator_equity_curve(eq, seams=[])
    assert out.last_day_levels == {"a": 40_000.0, "b": 60_000.0}
    assert out.equity is not None
    assert float(out.equity.iloc[-1]) == 100_000.0
    assert dataclasses.replace(out, last_day_levels={}).last_day_levels == {}
