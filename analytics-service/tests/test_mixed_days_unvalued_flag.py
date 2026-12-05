"""Phase 261 R3-07 fallback: ``mixed_days_unvalued`` is a guard flag, so a pre-stamped one is
published by the CSV runner and promotes the row to ``complete_with_warnings``.

The decision this implements (CONTEXT ``### R3-07``, coordinator decision 2026-12-01, option A):
"If any lacks one, that run makes no estimate: its mixed days are withheld by name (the Phase 256
behaviour) and the row carries a DQ warning `mixed_days_unvalued` (complete_with_warnings) saying
the earlier USD returns are not adjusted for the coin held during the move."

Why the flag has to be a ``NAV_TWR_GUARD_KEYS`` member and not just a flag the builder sets: the
derive's prestamp loop, the CSV runner's lift loop and the composite bridge each copy ONLY tuple
members. A flag outside the tuple is dropped at the first of them and the row stays ``complete``,
which is a withheld run with no warning.

What each test can fail on:

* ``test_mixed_days_unvalued_promotes_complete_with_warnings`` fails when the runner neither
  publishes the flag nor promotes the status (PROOF-01 neuter N1: delete the tuple entry).
* ``test_without_mixed_days_unvalued_the_same_rows_stay_complete`` is the control: the same rows
  without the flag stay ``complete``, so the promotion above is the flag's doing and not the
  harness's baseline.
* ``test_mixed_days_unvalued_is_a_guard_key_and_a_declared_field`` fails when the key leaves the
  tuple, or when either TypedDict loses the declaration mypy strict needs for the lift loop's
  variable key.

Every value is synthetic.
"""
from __future__ import annotations

import pytest

from services.analytics_runner import DataQualityFlags
from services.nav_twr import NAV_TWR_GUARD_KEYS, NAV_TWR_LEGACY_GUARD_KEYS, NavTWRMeta
from tests.test_nav_marks_runner import _PRESTAMP, _rows, _run


@pytest.mark.asyncio
async def test_mixed_days_unvalued_promotes_complete_with_warnings() -> None:
    """A pre-stamped ``mixed_days_unvalued`` reaches the published flags as ``True`` and the row is
    ``complete_with_warnings`` with ``computation_warned`` set."""
    payload, _series = await _run(_rows(), {**_PRESTAMP, "mixed_days_unvalued": True})
    dq = payload["data_quality_flags"]

    assert dq.get("mixed_days_unvalued") is True, f"the flag was dropped: {dq!r}"
    assert payload["computation_status"] == "complete_with_warnings"
    assert payload["computation_warned"] is True


@pytest.mark.asyncio
async def test_without_mixed_days_unvalued_the_same_rows_stay_complete() -> None:
    """Control: the identical rows and prestamp without the flag stay ``complete`` and publish no
    ``mixed_days_unvalued`` key, so the promotion above is the flag's own effect."""
    payload, _series = await _run(_rows(), dict(_PRESTAMP))

    assert payload["computation_status"] == "complete"
    assert "mixed_days_unvalued" not in payload["data_quality_flags"]


def test_mixed_days_unvalued_is_a_guard_key_and_a_declared_field() -> None:
    """The registry membership and both declarations: ``NavTWRMeta`` (the worker's meta) and
    ``DataQualityFlags`` (what mypy strict needs for the lift loop's literal key). It is a live
    key, so it is not in the retired carry-only tuple."""
    assert "mixed_days_unvalued" in NAV_TWR_GUARD_KEYS
    assert "mixed_days_unvalued" in NavTWRMeta.__annotations__
    assert "mixed_days_unvalued" in DataQualityFlags.__annotations__
    assert "mixed_days_unvalued" not in NAV_TWR_LEGACY_GUARD_KEYS
