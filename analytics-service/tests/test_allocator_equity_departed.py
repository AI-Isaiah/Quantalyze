"""167.1.2 plan 09 — a departed account's history stays in the book up to its end day.

D-05 (founder): "do not delete the data when a key is disconnected ... they would
be included only till the day that the key was deleted." D-09: a disconnected
key ends on the UTC day of ``disconnected_at``; a revoked key ends on its last
``csv_daily_returns`` day.

What the book must show, and why each assertion matters:

* Through the end day the departed key's level is IN the $-curve. Plan 05 drops
  it entirely, so the book reads as if that capital never existed.
* The day after, it is OUT of the $-curve and out of both sums of
  ``payload.returns``. Its leaving is an exit of capital, not a loss: the
  return that day is exactly the remaining key's own return (no cliff), and the
  $-curve steps down by the departed key's last level. A carried level
  (last-observation-carried-forward) would keep dead capital in the book forever.
* A departed key's inputs are kept while its key row exists, so the owner's
  include/exclude switch stays reversible.

Fakes only; no network, no database.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity
from tests.test_derive_allocator_equity_job import (
    DERIVED_TABLE,
    _curve_deletes,
    _curve_upserts,
    _extract_payload,
    _FakeSupabase,
    _gate_key,
)

ALLOC = "alloc-departed"
DAYS = [f"2026-06-{d:02d}" for d in range(1, 21)]
LIVE_R = 0.01
LIVE_ANCHOR = 1_000.0
DEP_R = 0.02
DEP_ANCHOR = 500.0


def _level(anchor: float, r: float, days_to_anchor: int) -> float:
    """The backward replay of a constant-return key with no flows."""
    return anchor / (1.0 + r) ** days_to_anchor


def _csv(key_id: str, days: list[str], r: float) -> list[dict[str, Any]]:
    return [
        {"api_key_id": key_id, "allocator_id": ALLOC, "date": day, "daily_return": r}
        for day in days
    ]


def _key_inputs(
    key_id: str,
    anchor: float,
    asof: str,
    *,
    unpriced_days: Any = None,
    segment_terminals: Any = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "flows": [],
        "anchor_usd": anchor,
        "anchor_asof": asof,
        "venue": "binance",
    }
    # 268 DEBT-09: the two native fields a USD key that crossed a missing close carries. Absent by
    # default, so every existing arm's payload is byte-identical to before.
    if unpriced_days is not None:
        payload["unpriced_days"] = unpriced_days
    if segment_terminals is not None:
        payload["segment_terminals"] = segment_terminals
    return {"allocator_id": ALLOC, "kind": f"key_inputs:{key_id}", "payload": payload}


async def _run(fake: _FakeSupabase) -> Any:
    from services.job_worker import run_derive_allocator_equity_job

    job = {"id": "j-departed", "kind": "derive_allocator_equity", "allocator_id": ALLOC}
    with patch("services.job_worker.get_supabase", return_value=fake):
        return await run_derive_allocator_equity_job(job)


def _book(fake: _FakeSupabase) -> dict[str, Any]:
    upserts = _curve_upserts(fake)
    assert len(upserts) == 1, f"expected one equity_curve upsert, got {fake.upserts!r}"
    return _extract_payload(upserts[0][1])


def _curve(payload: dict[str, Any]) -> dict[str, float]:
    return {row["date"]: row["equity_usd"] for row in payload["curve"]}


def _returns(payload: dict[str, Any]) -> dict[str, float]:
    return {row["date"]: row["r"] for row in payload["returns"]}


def _live_level(day: str) -> float:
    return _level(LIVE_ANCHOR, LIVE_R, len(DAYS) - 1 - DAYS.index(day))


def _live_and_departed(
    departed: dict[str, Any],
    dep_days: list[str],
    dep_inputs: dict[str, Any] | None = None,
) -> _FakeSupabase:
    return _FakeSupabase({
        "api_keys": [
            _gate_key("key-L", ALLOC, venue_account_id="acct-live"),
            departed,
        ],
        "csv_daily_returns": _csv("key-L", DAYS, LIVE_R) + _csv(departed["id"], dep_days, DEP_R),
        DERIVED_TABLE: [
            _key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]),
            dep_inputs or _key_inputs(departed["id"], DEP_ANCHOR, dep_days[-1]),
        ],
    })


def _assert_exit(payload: dict[str, Any], end_day: str) -> None:
    """The departed key counts through ``end_day`` and exits cleanly after it."""
    curve = _curve(payload)
    returns = _returns(payload)
    next_day = DAYS[DAYS.index(end_day) + 1]
    departed_last = DEP_ANCHOR  # its anchor is its level on its own last day

    # In the book through its end day (plan 05 dropped it: curve == live only).
    assert curve[end_day] == pytest.approx(_live_level(end_day) + departed_last, rel=1e-12)
    assert curve[DAYS[0]] == pytest.approx(
        _live_level(DAYS[0])
        + _level(DEP_ANCHOR, DEP_R, DAYS.index(end_day)),
        rel=1e-12,
    )
    # Out of the book the next day: no carried level.
    assert curve[next_day] == pytest.approx(_live_level(next_day), rel=1e-12)
    # The $-curve steps down by the departed key's last level, less nothing else
    # than the live key's own growth.
    step = curve[next_day] - curve[end_day]
    assert step == pytest.approx(
        _live_level(next_day) - _live_level(end_day) - departed_last, rel=1e-9
    )
    # The exit is not a return: the next day's return is the live key's own.
    assert returns[next_day] == pytest.approx(LIVE_R, abs=1e-15)
    assert returns[next_day] > 0.0, "the stop day must not read as a loss"
    # On the end day both keys are in both sums (prior-capital weights).
    prev = DAYS[DAYS.index(end_day) - 1]
    live_prev = _live_level(prev)
    dep_prev = _level(DEP_ANCHOR, DEP_R, 1)
    expected = (live_prev * LIVE_R + dep_prev * DEP_R) / (live_prev + dep_prev)
    assert returns[end_day] == pytest.approx(expected, rel=1e-12)
    # Every later day is the live key alone.
    for day in DAYS[DAYS.index(next_day):]:
        assert returns[day] == pytest.approx(LIVE_R, abs=1e-15), day
        assert curve[day] == pytest.approx(_live_level(day), rel=1e-12), day
    assert payload["is_trustworthy"] is True
    assert "departed_history_included" in payload["flags"]


@pytest.mark.asyncio
async def test_disconnected_distinct_account_counts_through_its_disconnect_day() -> None:
    """Case (1): a known account no other key holds. Disconnected at 15:30 UTC on
    June 10, so June 10 is its last day in the book."""
    dep_days = DAYS[:10]
    departed = _gate_key(
        "key-D", ALLOC,
        venue_account_id="acct-departed",
        disconnected_at="2026-06-10T15:30:00+00:00",
    )
    fake = _live_and_departed(departed, dep_days)
    result = await _run(fake)
    assert result.outcome.name == "DONE"
    _assert_exit(_book(fake), "2026-06-10")


@pytest.mark.asyncio
async def test_a_departed_key_ending_on_the_last_day_carries_its_stored_aum_basis() -> None:
    """289 WR-02 (BAUM-05). A key disconnected on the curve's last day holds a terminal (ruling (f)),
    and its stored ``key_inputs`` row carries the pair the derive wrote while the key was live. A
    departed key never derives again, so if the compose job did not read the pair here the terminal
    would say "not recorded" for as long as the curve's last day is the key's end day, on a key
    that is counted in AUM. The live key's row carries no pair: its terminal stays not recorded,
    so the assertion cannot be met by a pair read for the wrong key."""
    days = DAYS[:10]
    last = days[-1]
    departed = _gate_key(
        "key-D", ALLOC,
        venue_account_id="acct-departed",
        disconnected_at=f"{last}T15:30:00+00:00",
    )
    dep_inputs = _key_inputs("key-D", DEP_ANCHOR, last)
    dep_inputs["payload"].update({"aum_basis": "wallet_only", "aum_reading_day": days[-2]})
    fake = _FakeSupabase({
        "api_keys": [_gate_key("key-L", ALLOC, venue_account_id="acct-live"), departed],
        "csv_daily_returns": _csv("key-L", days, LIVE_R) + _csv("key-D", days, DEP_R),
        DERIVED_TABLE: [_key_inputs("key-L", LIVE_ANCHOR, last), dep_inputs],
    })
    assert (await _run(fake)).outcome.name == "DONE"
    payload = _book(fake)

    assert payload["curve"][-1]["date"] == last
    by_id = {t["api_key_id"]: t for t in payload["key_terminals"]}
    assert set(by_id) == {"key-D", "key-L"}, "the departed key ends on the last day: it holds a terminal"
    assert by_id["key-D"]["level_usd"] == pytest.approx(DEP_ANCHOR, rel=1e-9)
    assert by_id["key-D"]["basis"] == "wallet_only"
    assert by_id["key-D"]["reading_day"] == days[-2]
    assert by_id["key-L"]["basis"] is None and by_id["key-L"]["reading_day"] is None


@pytest.mark.asyncio
async def test_revoked_key_stops_on_its_last_returns_day() -> None:
    """Success criterion 3 (the revoked key's stop): a key revoked mid-window,
    never disconnected, ends on its last csv_daily_returns day, and the stop day
    carries no negative return."""
    dep_days = DAYS[:8]
    departed = _gate_key(
        "key-R", ALLOC, venue_account_id="acct-revoked", sync_status="revoked",
    )
    fake = _live_and_departed(departed, dep_days)
    result = await _run(fake)
    assert result.outcome.name == "DONE"
    _assert_exit(_book(fake), "2026-06-08")


_HOLE = [DAYS[4], DAYS[5]]


def _hole_native_fields() -> dict[str, Any]:
    """The two native fields of a key whose USD series skips ``_HOLE``: the interior unpriced days
    and the realized USD level on the last priced day before them (the key's own level on DAYS[3],
    the constant-return replay from its 500 anchor on DAYS[9])."""
    return {
        "unpriced_days": list(_HOLE),
        "segment_terminals": [
            {"utc_day_iso": DAYS[3], "level_usd": _level(DEP_ANCHOR, DEP_R, 9 - 3)}
        ],
    }


@pytest.mark.asyncio
async def test_a_departed_btc_key_is_split_at_its_interior_hole_like_a_counted_key() -> None:
    """268 DEBT-09 (164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT). A departed key composed from the same
    flows as a counted one must also be split at the holes its saved row names: on the hole days it
    is NOT in the book. Read as unsplit, the replay carries it through the hole (the curve is the
    live level plus the departed level, and ``missing_return_inside_coverage`` is raised) and the
    $-curve overstates the book on days the key had no priced close. The control is the same
    native fields on a COUNTED key: the departed key must match it, so the two paths cannot drift."""
    dep_days = [d for d in DAYS[:10] if d not in _HOLE]
    departed = _gate_key(
        "key-R", ALLOC, venue_account_id="acct-revoked", sync_status="revoked",
    )
    fake = _live_and_departed(
        departed,
        dep_days,
        _key_inputs("key-R", DEP_ANCHOR, DAYS[9], **_hole_native_fields()),
    )
    result = await _run(fake)
    assert result.outcome.name == "DONE", (result.error_kind, result.error_message)
    payload = _book(fake)
    curve = _curve(payload)
    for day in _HOLE:
        assert curve[day] == pytest.approx(_live_level(day), rel=1e-9), day
    assert "native_unpriced_key_omitted" in payload["flags"]
    assert "missing_return_inside_coverage" not in payload["flags"]

    # Control: the same hole on a COUNTED key (live through the window) leaves the book the same way.
    counted_days = [d for d in DAYS if d not in _HOLE]
    control = _FakeSupabase({
        "api_keys": [
            _gate_key("key-L", ALLOC, venue_account_id="acct-live"),
            _gate_key("key-C", ALLOC, venue_account_id="acct-counted"),
        ],
        "csv_daily_returns": _csv("key-L", DAYS, LIVE_R) + _csv("key-C", counted_days, DEP_R),
        DERIVED_TABLE: [
            _key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]),
            _key_inputs("key-C", DEP_ANCHOR, DAYS[-1], **_hole_native_fields()),
        ],
    })
    control_result = await _run(control)
    assert control_result.outcome.name == "DONE"
    control_curve = _curve(_book(control))
    for day in _HOLE:
        assert control_curve[day] == pytest.approx(curve[day], rel=1e-9), day


# 268 WR-01 / R2-WR-01: the three ways a stored native field can be unreadable, each a different
# failure of ``read_native_key_inputs`` (ValueError, ValueError, KeyError), plus one readable control.
# The rows live in ONE fixture that ``src/lib/departed-history.test.ts`` reads too, so the derive's
# verdict and the Exchanges card's cannot drift. The stored value must never reach a log line.
_ANCHOR_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "departed_anchor_payloads.json").read_text()
)["cases"]
_MALFORMED_NATIVE = {c["name"]: c["native"] for c in _ANCHOR_CASES if not c["readable"]}


@pytest.mark.asyncio
@pytest.mark.parametrize("fields", list(_MALFORMED_NATIVE.values()), ids=list(_MALFORMED_NATIVE))
async def test_a_departed_key_with_an_unreadable_native_field_is_left_out_by_name(
    fields: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    """268 WR-01 (T-268-11). The departed branch reads the native hole fields, and the row is
    worker-written but untrusted. A departed row is never rewritten, so a field the reader cannot
    use must not refuse the owner's WHOLE book for good (INPUT_CORRUPT): the key is left out BY
    NAME, as a counted key with the same field is, and the book carries the benign
    ``departed_history_unavailable`` flag. Nothing is priced on a guess, and no stored value or
    key id reaches a log line."""
    import logging

    dep_days = DAYS[:10]
    departed = _gate_key(
        "key-R", ALLOC, venue_account_id="acct-revoked", sync_status="revoked",
    )
    fake = _live_and_departed(
        departed,
        dep_days,
        _key_inputs("key-R", DEP_ANCHOR, DAYS[9], **fields),
    )
    with caplog.at_level(logging.WARNING):
        result = await _run(fake)
    assert result.outcome.name == "DONE", (result.error_kind, result.error_message)
    payload = _book(fake)
    assert "departed_history_unavailable" in payload["flags"]
    assert "departed_history_included" not in payload["flags"]
    assert payload["inputs"]["departed_history_unavailable_keys"] == 1
    # R2-WR-01 / SFH-R2 M3: the key HAS a saved anchor, so it is not a failed balance read. It is
    # counted in its own bucket and never as "no anchor".
    assert payload["inputs"]["departed_history_unavailable_unreadable_keys"] == 1
    assert payload["inputs"]["departed_history_unavailable_no_anchor_keys"] == 0
    assert "key_inputs_mismatch" not in payload["degrade_reasons"], payload["degrade_reasons"]
    assert payload["is_trustworthy"] is True
    curve = _curve(payload)
    for day in DAYS:  # the departed key is out of every day: the book is the live key alone
        assert curve[day] == pytest.approx(_live_level(day), rel=1e-9), day
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "20260605" not in logged
    assert "key-R" not in logged
    # SFH-R2 M1: the cause is logged once, as the exception class and the reader's message (which
    # names the field and never the stored value, a key id or the allocator id).
    causes = [r.getMessage() for r in caplog.records if "cannot be read" in r.getMessage()]
    assert len(causes) == 1, causes
    assert ALLOC not in causes[0], causes
    assert any(f"({name}: " in causes[0] for name in ("ValueError", "TypeError", "KeyError")), causes
    # SFH-R2 M2: the unavailable warning does not call this a failed balance read.
    assert "native_unpriced" not in logged
    unavailable = [r.getMessage() for r in caplog.records if "no usable anchor" in r.getMessage()]
    assert len(unavailable) == 1, unavailable
    assert "0 whose last balance read gave no anchor" in unavailable[0], unavailable
    assert "1 whose saved inputs could not be read" in unavailable[0], unavailable


@pytest.mark.asyncio
@pytest.mark.parametrize("case", _ANCHOR_CASES, ids=[c["name"] for c in _ANCHOR_CASES])
async def test_the_derives_anchored_verdict_matches_the_shared_fixture(
    case: dict[str, Any]
) -> None:
    """268 R2-WR-01. The Exchanges card (``departedAnchorOf``) reads this same fixture and must
    call a departed key anchored exactly when the derive does. A readable row leaves the key in the
    book; an unreadable one leaves it out under ``departed_history_unavailable`` and counts it in
    its own bucket, never as a failed balance read."""
    departed = _gate_key(
        "key-R", ALLOC, venue_account_id="acct-revoked", sync_status="revoked",
    )
    fake = _live_and_departed(
        departed,
        DAYS[:10],
        _key_inputs("key-R", DEP_ANCHOR, DAYS[9], **case["native"]),
    )
    result = await _run(fake)
    assert result.outcome.name == "DONE", (result.error_kind, result.error_message)
    inputs = _book(fake)["inputs"]
    assert inputs.get("departed_history_unavailable_unreadable_keys", 0) == (
        0 if case["readable"] else 1
    )
    assert inputs.get("departed_history_unavailable_no_anchor_keys", 0) == 0


@pytest.mark.asyncio
async def test_a_departed_keys_inputs_survive_while_its_key_row_exists() -> None:
    """The orphan cleanup deleted every non-eligible key's key_inputs row, so a
    departed key's anchor and flows were gone after the next compose and the
    owner's switch could never bring its history back. Now only a row whose key
    no longer exists is deleted, whether the departed key is included or not."""
    included = _gate_key(
        "key-D", ALLOC,
        venue_account_id="acct-departed",
        disconnected_at="2026-06-10T15:30:00+00:00",
    )
    excluded = _gate_key(
        "key-N", ALLOC, disconnected_at="2026-06-05T09:00:00+00:00",
    )  # NULL identity: excluded by default, its inputs still kept
    fake = _FakeSupabase({
        "api_keys": [
            _gate_key("key-L", ALLOC, venue_account_id="acct-live"),
            included,
            excluded,
        ],
        "csv_daily_returns": (
            _csv("key-L", DAYS, LIVE_R)
            + _csv("key-D", DAYS[:10], DEP_R)
            + _csv("key-N", DAYS[:5], DEP_R)
        ),
        DERIVED_TABLE: [
            _key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]),
            _key_inputs("key-D", DEP_ANCHOR, DAYS[9]),
            _key_inputs("key-N", DEP_ANCHOR, DAYS[4]),
            _key_inputs("key-gone", DEP_ANCHOR, DAYS[4]),
        ],
    })
    result = await _run(fake)
    assert result.outcome.name == "DONE"
    deleted_kinds = {
        d[1].get("kind") for d in fake.deletes if d[0] == DERIVED_TABLE
    }
    assert deleted_kinds == {"key_inputs:key-gone"}, deleted_kinds
    assert _curve_deletes(fake, ALLOC) == []
    _assert_exit(_book(fake), "2026-06-10")


# ── compose level ─────────────────────────────────────────────────────────────


def _series(days: list[str], r: float) -> pd.Series:
    return pd.Series([r] * len(days), index=days, dtype="float64")


def test_compose_replays_the_full_series_then_clips_at_the_end_day() -> None:
    """A departed key's anchor is its level on its OWN last return day. When its
    returns run past the end day (a successor on the account, or a disconnect
    mid-day), the level on the end day is the full replay's level, not the
    anchor re-hung on the end day."""
    dep_days = DAYS[:12]
    payload = compose_allocator_equity(
        {"L": _series(DAYS, LIVE_R), "D": _series(dep_days, DEP_R)},
        {"L": [], "D": []},
        {"L": LIVE_ANCHOR, "D": DEP_ANCHOR},
        departed_end_by_key={"D": "2026-06-10"},
    )
    curve = _curve(payload)
    returns = _returns(payload)
    d_on_end = _level(DEP_ANCHOR, DEP_R, 2)
    assert curve["2026-06-10"] == pytest.approx(_live_level("2026-06-10") + d_on_end, rel=1e-12)
    assert curve["2026-06-11"] == pytest.approx(_live_level("2026-06-11"), rel=1e-12)
    assert curve["2026-06-12"] == pytest.approx(_live_level("2026-06-12"), rel=1e-12)
    assert returns["2026-06-11"] == pytest.approx(LIVE_R, abs=1e-15)
    assert payload["is_trustworthy"] is True


def test_compose_books_the_exit_as_an_outflow_not_a_loss() -> None:
    """The KEPT cashflow scalars read the ledger. The exit leaves the book as
    the departed key's last level, so a flat book with a departure reads a
    Modified-Dietz return of 0, not a loss of the departed capital."""
    payload = compose_allocator_equity(
        {"L": _series(DAYS, 0.0), "D": _series(DAYS[:10], 0.0)},
        {"L": [], "D": []},
        {"L": LIVE_ANCHOR, "D": DEP_ANCHOR},
        departed_end_by_key={"D": "2026-06-10"},
    )
    scalars = payload["scalars"]
    assert scalars["computable"] is True
    assert scalars["dietz"] is not None and math.isfinite(scalars["dietz"])
    assert scalars["dietz"] == pytest.approx(0.0, abs=1e-12)
    curve = _curve(payload)
    assert curve["2026-06-10"] == pytest.approx(LIVE_ANCHOR + DEP_ANCHOR)
    assert curve["2026-06-11"] == pytest.approx(LIVE_ANCHOR)


def test_compose_without_departures_is_unchanged() -> None:
    """A live key is never in departed_end_by_key: its math is the frozen
    core's. An overlapped key that ends early is still carried (plan 05)."""
    base = compose_allocator_equity(
        {"L": _series(DAYS, LIVE_R), "D": _series(DAYS[:10], DEP_R)},
        {"L": [], "D": []},
        {"L": LIVE_ANCHOR, "D": DEP_ANCHOR},
    )
    same = compose_allocator_equity(
        {"L": _series(DAYS, LIVE_R), "D": _series(DAYS[:10], DEP_R)},
        {"L": [], "D": []},
        {"L": LIVE_ANCHOR, "D": DEP_ANCHOR},
        departed_end_by_key={},
    )
    for key in ("curve", "returns", "flags", "degrade_reasons", "is_trustworthy"):
        assert base[key] == same[key], key
    assert _curve(base)["2026-06-11"] == pytest.approx(
        _live_level("2026-06-11") + DEP_ANCHOR
    )


@pytest.mark.asyncio
async def test_a_departed_key_whose_inputs_are_gone_is_left_out_and_the_book_stays_ready() -> None:
    """Before plan 09 the orphan cleanup deleted every departed key's key_inputs
    row, and a departed key is never derived again, so its anchor cannot come
    back. Composing it would drop it as DROPPED_KEY and hold the book
    untrustworthy forever. It is left out under a benign flag instead: the book
    is what it was before plan 09 for that key, never worse."""
    departed = _gate_key(
        "key-D", ALLOC,
        venue_account_id="acct-departed",
        disconnected_at="2026-06-10T15:30:00+00:00",
    )
    fake = _FakeSupabase({
        "api_keys": [_gate_key("key-L", ALLOC, venue_account_id="acct-live"), departed],
        "csv_daily_returns": _csv("key-L", DAYS, LIVE_R) + _csv("key-D", DAYS[:10], DEP_R),
        DERIVED_TABLE: [_key_inputs("key-L", LIVE_ANCHOR, DAYS[-1])],
    })
    result = await _run(fake)
    assert result.outcome.name == "DONE"
    payload = _book(fake)
    assert payload["is_trustworthy"] is True
    assert "departed_history_unavailable" in payload["flags"]
    assert "departed_history_included" not in payload["flags"]
    curve = _curve(payload)
    for day in DAYS:
        assert curve[day] == pytest.approx(_live_level(day), rel=1e-12), day


@pytest.mark.asyncio
async def test_a_departed_key_whose_last_balance_read_failed_is_counted_apart(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SFH-C4-06: a departed key whose key_inputs row EXISTS with a null anchor
    (its last balance read failed) is not a key whose row was deleted. The
    WARNING counts the two apart and names the stamped reason, so an operator
    reading it is not sent looking for a cleanup that never ran. The book still
    stays ready (the key cannot be leveled either way)."""
    import logging

    departed = _gate_key(
        "key-D", ALLOC,
        venue_account_id="acct-departed",
        disconnected_at="2026-06-10T15:30:00+00:00",
    )
    null_anchor = _key_inputs("key-D", DEP_ANCHOR, DAYS[9])
    null_anchor["payload"] = {
        **null_anchor["payload"],
        "anchor_usd": None,
        "anchor_null_reason": "balance_error",
    }
    fake = _FakeSupabase({
        "api_keys": [_gate_key("key-L", ALLOC, venue_account_id="acct-live"), departed],
        "csv_daily_returns": _csv("key-L", DAYS, LIVE_R) + _csv("key-D", DAYS[:10], DEP_R),
        DERIVED_TABLE: [_key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]), null_anchor],
    })
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        result = await _run(fake)
    assert result.outcome.name == "DONE"
    payload = _book(fake)
    assert payload["is_trustworthy"] is True
    assert "departed_history_unavailable" in payload["flags"]
    lines = [r.getMessage() for r in caplog.records if "departed_history_unavailable" in r.getMessage()]
    assert len(lines) == 1, lines
    assert "0 with no saved inputs row" in lines[0]
    assert "1 whose last balance read gave no anchor (balance_error=1)" in lines[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("gone", ["no_row", "null_anchor"])
async def test_an_unanchored_departed_key_does_not_zero_the_key_it_would_have_covered(
    gone: str, caplog: pytest.LogCaptureFixture,
) -> None:
    """WR-R2-02. Two departed keys read one exchange account: A from June 1 to
    June 15, B from June 5 to June 10. A would cover B (it reads the account over
    all of B's days), but A has no saved balance, so the derive cannot count it.
    B's days must then count through B. Before the fix the rule chose A as the
    account's carrier first and the job dropped A afterwards: B counted zero days,
    the account was out of a book shown as ready, and B's card said an earlier
    key read those days."""
    import logging

    key_a = _gate_key(
        "key-A", ALLOC,
        venue_account_id="acct-9",
        disconnected_at="2026-06-15T12:00:00+00:00",
    )
    key_b = _gate_key(
        "key-B", ALLOC,
        venue_account_id="acct-9",
        disconnected_at="2026-06-10T12:00:00+00:00",
    )
    derived = [_key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]), _key_inputs("key-B", DEP_ANCHOR, DAYS[9])]
    if gone == "null_anchor":
        row = _key_inputs("key-A", DEP_ANCHOR, DAYS[14])
        row["payload"] = {**row["payload"], "anchor_usd": None, "anchor_null_reason": "balance_error"}
        derived.append(row)
    fake = _FakeSupabase({
        "api_keys": [_gate_key("key-L", ALLOC, venue_account_id="acct-live"), key_a, key_b],
        "csv_daily_returns": (
            _csv("key-L", DAYS, LIVE_R)
            + _csv("key-A", DAYS[:15], DEP_R)
            + _csv("key-B", DAYS[4:10], DEP_R)
        ),
        DERIVED_TABLE: derived,
    })
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        result = await _run(fake)
    assert result.outcome.name == "DONE"
    payload = _book(fake)
    assert payload["is_trustworthy"] is True
    # B is in the book over its own days, and the unlevellable A is disclosed.
    assert "departed_history_included" in payload["flags"]
    assert "departed_history_unavailable" in payload["flags"]
    curve = _curve(payload)
    for day in DAYS[4:10]:
        expected = _live_level(day) + _level(DEP_ANCHOR, DEP_R, 9 - DAYS.index(day))
        assert curve[day] == pytest.approx(expected, rel=1e-12), day
    for day in DAYS[10:]:
        assert curve[day] == pytest.approx(_live_level(day), rel=1e-12), day
    lines = [
        r.getMessage() for r in caplog.records
        if "departed_history_unavailable" in r.getMessage()
    ]
    assert len(lines) == 1, lines
    assert lines[0].startswith("derive_allocator_equity: 1 departed key(s)"), lines[0]
    if gone == "null_anchor":
        assert "1 whose last balance read gave no anchor (balance_error=1)" in lines[0]
    else:
        assert "1 with no saved inputs row" in lines[0]


# ── Task 2: the D-09 rule, ONE spec for Python and TypeScript ─────────────────

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "departed_history_inclusion.json"
FIXTURE = json.loads(FIXTURE_PATH.read_text())
CASES = FIXTURE["cases"]


def test_the_fixture_carries_the_plan_rows() -> None:
    """At least the nine rows of the plan, including two DEPARTED keys that share
    a known account (B4)."""
    assert len(CASES) >= 9
    names = {case["name"] for case in CASES}
    assert "03_two_departed_keys_on_one_account_never_count_on_the_same_day" in names


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_python_rule_matches_every_fixture_row(case: dict[str, Any]) -> None:
    from services.job_worker import departed_history_inclusion

    decisions = departed_history_inclusion(case["keys"])
    actual = {
        key_id: {"included": d.included, "until": d.until, "reason": d.reason}
        for key_id, d in decisions.items()
    }
    assert actual == case["expected"]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_no_two_counted_keys_share_a_known_account_on_any_day(case: dict[str, Any]) -> None:
    """B4 over the history set the rule builds: every live key from its first
    returns day, every included departed key over the days it counts."""
    from services.job_worker import (
        account_identity_collisions,
        account_identity_tokens,
        departed_history_inclusion,
    )

    keys = case["keys"]
    tokens = account_identity_tokens(keys)
    decisions = departed_history_inclusion(keys)
    counted = [
        {
            "id": key["id"],
            "exchange": "account",
            "venue_account_id": tokens[key["id"]],
            "first_counted_day": key["first_returns_day"],
            "last_counted_day": None,
        }
        for key in keys
        if key["id"] not in decisions
    ] + [
        {
            "id": key_id,
            "exchange": "account",
            "venue_account_id": tokens[key_id],
            "first_counted_day": next(k for k in keys if k["id"] == key_id)["first_returns_day"],
            "last_counted_day": d.until,
        }
        for key_id, d in decisions.items()
        if d.included and _anchored(next(k for k in keys if k["id"] == key_id))
    ]
    assert account_identity_collisions(counted) == []


def _anchored(key: dict[str, Any]) -> bool:
    """WR-R2-02: a key with no saved balance is left out by the derive, whatever
    the rule decides for it. Only an anchored key is ever in the book."""
    return key.get("anchored", True) is not False


def _own_days(key: dict[str, Any]) -> list[str]:
    """Every day a departed key could count: first returns day to min(end, last)."""
    from services.job_worker import _utc_day

    first, last = key["first_returns_day"], key["last_returns_day"]
    if not first or not last:
        return []
    until = min(_utc_day(key["disconnected_at"]) or last, last)
    if until < first:
        return []
    return [d.date().isoformat() for d in pd.date_range(first, until, freq="D")]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_no_day_of_a_known_account_is_dropped(case: dict[str, Any]) -> None:
    """SFH-C4-07: the other half of B4. On a known account, every day some
    counted-eligible departed key read (not excluded, before any live key on the
    account takes over) is counted by exactly one key. Without it, a later key
    that ends first cut the earlier key's tail and those days counted nowhere,
    with no flag. A live key with no returns yet is skipped: the book rebuilds
    until it has them (WR-04).

    WR-R2-02: the derive drops an included key that has no saved balance, so
    such a key counts nothing here. Every day an ANCHORED key read must still be
    counted, by exactly one anchored key: a dropped key never leaves a gap that
    another key the book can count would have filled. Before the fix an
    unanchored key covered or bounded an anchored one and those days counted
    nowhere, on a curve shown as ready."""
    from services.job_worker import (
        _is_live_key,
        account_identity_tokens,
        departed_history_inclusion,
    )

    keys = case["keys"]
    tokens = account_identity_tokens(keys)
    decisions = departed_history_inclusion(keys)
    for token in {t for t in tokens.values() if t is not None}:
        on_account = [k for k in keys if tokens[k["id"]] == token]
        live = [k for k in on_account if _is_live_key(k)]
        if any(not k["first_returns_day"] for k in live):
            continue
        live_start = min((k["first_returns_day"] for k in live), default=None)
        needed = {
            day
            for k in on_account
            if not _is_live_key(k)
            and k.get("history_inclusion") != "exclude"
            and _anchored(k)
            for day in _own_days(k)
            if live_start is None or day < live_start
        }
        counted: dict[str, int] = {}
        for k in on_account:
            decision = decisions.get(k["id"])
            if decision is None or not decision.included or not _anchored(k):
                continue
            for day in _own_days({**k, "last_returns_day": decision.until}):
                counted[day] = counted.get(day, 0) + 1
        assert sorted(needed - set(counted)) == [], token
        assert {d: n for d, n in counted.items() if n > 1} == {}, token


def _fixture_supabase(case: dict[str, Any]) -> _FakeSupabase:
    """Every key of the case as an api_keys row, dense daily returns from its first
    to its last returns day, and a key_inputs row with an anchor, so the job has
    everything it needs to compose. A key marked ``anchored: false`` gets no
    key_inputs row (WR-R2-02): its saved balance is gone."""
    api_keys = []
    csv: list[dict[str, Any]] = []
    derived = []
    for key in case["keys"]:
        row = _gate_key(key["id"], ALLOC)
        row.update({
            k: v
            for k, v in key.items()
            if not k.endswith("_returns_day") and k != "anchored"
        })
        api_keys.append(row)
        first, last = key["first_returns_day"], key["last_returns_day"]
        if first and last:
            days = [
                d.date().isoformat()
                for d in pd.date_range(first, last, freq="D")
            ]
            csv += _csv(key["id"], days, 0.001)
        if _anchored(key):
            derived.append(_key_inputs(key["id"], 1_000.0, last or "2026-06-30"))
    return _FakeSupabase({
        "api_keys": api_keys,
        "csv_daily_returns": csv,
        DERIVED_TABLE: derived,
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
async def test_the_job_passes_the_rules_end_days_to_the_compose(case: dict[str, Any]) -> None:
    """The job's history set and each departed key's clip day are the fixture's."""
    import services.allocator_equity_compose as compose_module

    captured: dict[str, Any] = {}
    real = compose_module.compose_allocator_equity

    def _spy(*args: Any, **kwargs: Any) -> dict[str, Any]:
        captured["departed_end_by_key"] = dict(kwargs.get("departed_end_by_key") or {})
        captured["returns_keys"] = set(args[0])
        return real(*args, **kwargs)

    fake = _fixture_supabase(case)
    with patch.object(compose_module, "compose_allocator_equity", _spy):
        result = await _run(fake)
    assert result.outcome.name == "DONE"
    anchored = {key["id"] for key in case["keys"] if _anchored(key)}
    expected_end = {
        key_id: row["until"]
        for key_id, row in case["expected"].items()
        if row["included"] and key_id in anchored
    }
    assert captured.get("departed_end_by_key", {}) == expected_end
    departed = set(case["expected"])
    assert captured["returns_keys"] & departed == set(expected_end)


# ── IN-02 / IN-03: one eligibility rule and one marker-kind set ───────────────


@pytest.mark.parametrize("is_active", [True, False])
@pytest.mark.parametrize("sync_status", [None, "complete", "error", "sign_in_failed", "revoked"])
@pytest.mark.parametrize("disconnected_at", [None, "2026-06-10T00:00:00+00:00"])
def test_the_rules_live_key_is_the_derives_eligible_key(
    is_active: bool, sync_status: str | None, disconnected_at: str | None
) -> None:
    """A key the D-09 rule calls live must be exactly a key the derive counts as
    eligible. If the two drift, the rule bounds a departed key by a key the book
    does not count (days lost), or treats a counted key as departed (days
    counted twice). The fixture adapter's only difference: a MISSING is_active
    means active there, and the job always selects the column."""
    from services.allocator_equity_derive import eligible_key_predicate
    from services.job_worker import _is_live_key

    row = {"is_active": is_active, "sync_status": sync_status, "disconnected_at": disconnected_at}
    assert _is_live_key(row) is eligible_key_predicate(row)


def test_account_identity_reads_the_derives_marker_kinds(monkeypatch: pytest.MonkeyPatch) -> None:
    """The identity token and account_groups must agree on what a marker is. A
    private copy of the kinds meant a new kind would join keys in one and not
    the other (IN-03, the root of WR-03's divergence)."""
    import services.allocator_equity_derive as derive
    from services.job_worker import account_identity_tokens

    monkeypatch.setattr(
        derive, "SHARED_ACCOUNT_KINDS", derive.SHARED_ACCOUNT_KINDS | {"future_kind"}
    )
    tokens = account_identity_tokens([
        {"id": "k-holder", "exchange": "okx", "venue_account_id": "acct-1"},
        {
            "id": "k-marked",
            "exchange": "okx",
            "venue_account_id": None,
            "account_share_kind": "future_kind",
            "account_shared_with_api_key_id": "k-holder",
        },
    ])
    assert tokens["k-marked"] == tokens["k-holder"] is not None


# ---------------------------------------------------------------------------
# 167.1.2.1.1 WRITERRESIDUALS plan 02, SC-7 (decision D-06): a departed key the
# history rule includes but that cannot be levelled is left out under a benign flag.
# The flag is invisible in Sentry and a WARNING log is only a breadcrumb, so a book
# silently shorter than its history looked like every healthy one. It is now ONE
# Sentry warning event with a static message and a count in the payload.
# ---------------------------------------------------------------------------

_SC7_KEYS = (
    "departed_history_unavailable_keys",
    "departed_history_unavailable_no_inputs_keys",
    "departed_history_unavailable_no_anchor_keys",
    "departed_history_unavailable_unreadable_keys",
)


def _two_unavailable_departed_keys() -> _FakeSupabase:
    """Two departed keys the rule includes: key-D1 has no saved inputs row, key-D2 has
    a row whose last balance read gave no anchor."""
    null_anchor = _key_inputs("key-D2", DEP_ANCHOR, DAYS[9])
    null_anchor["payload"] = {
        **null_anchor["payload"], "anchor_usd": None, "anchor_null_reason": "balance_error",
    }
    return _FakeSupabase({
        "api_keys": [
            _gate_key("key-L", ALLOC, venue_account_id="acct-live"),
            _gate_key(
                "key-D1", ALLOC, venue_account_id="acct-d1",
                disconnected_at="2026-06-10T15:30:00+00:00",
            ),
            _gate_key(
                "key-D2", ALLOC, venue_account_id="acct-d2",
                disconnected_at="2026-06-10T15:30:00+00:00",
            ),
        ],
        "csv_daily_returns": (
            _csv("key-L", DAYS, LIVE_R) + _csv("key-D1", DAYS[:10], DEP_R)
            + _csv("key-D2", DAYS[:10], DEP_R)
        ),
        DERIVED_TABLE: [_key_inputs("key-L", LIVE_ANCHOR, DAYS[-1]), null_anchor],
    })


@pytest.mark.asyncio
async def test_departed_history_unavailable_reaches_sentry_with_a_count() -> None:
    fake = _two_unavailable_departed_keys()
    with patch("services.job_worker.sentry_sdk") as sentry:
        assert (await _run(fake)).outcome.name == "DONE"
    assert sentry.capture_message.call_count == 1
    args, kwargs = sentry.capture_message.call_args
    message = args[0]
    assert kwargs.get("level") == "warning"
    # Static: no key id, allocator id, venue id or USD figure rides in the message.
    for secret in ("key-D1", "key-D2", "key-L", ALLOC, "acct-", "500", "1000"):
        assert secret not in message
    assert "departed_history_unavailable" in message
    scope = sentry.new_scope.return_value.__enter__.return_value
    tags = {call.args[0]: call.args[1] for call in scope.set_tag.call_args_list}
    assert tags == {
        "compute_job_id": "j-departed",
        "derive_outcome": "departed_history_unavailable",
    }
    inputs = _book(fake)["inputs"]
    assert inputs["departed_history_unavailable_keys"] == 2
    assert inputs["departed_history_unavailable_no_inputs_keys"] == 1
    assert inputs["departed_history_unavailable_no_anchor_keys"] == 1
    # The benign flag the reader reads stays.
    assert "departed_history_unavailable" in _book(fake)["flags"]


@pytest.mark.asyncio
async def test_healthy_derive_writes_no_departed_count() -> None:
    """A derive with nothing unavailable raises no such event and its payload
    carries none of the three keys."""
    departed = _gate_key(
        "key-D", ALLOC, venue_account_id="acct-departed",
        disconnected_at="2026-06-10T15:30:00+00:00",
    )
    fake = _live_and_departed(departed, DAYS[:10])
    with patch("services.job_worker.sentry_sdk") as sentry:
        assert (await _run(fake)).outcome.name == "DONE"
    assert sentry.capture_message.call_count == 0
    payload = _book(fake)
    assert "departed_history_unavailable" not in payload["flags"]
    for key in _SC7_KEYS:
        assert key not in payload["inputs"]
