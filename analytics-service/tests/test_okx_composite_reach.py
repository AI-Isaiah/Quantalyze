"""Phase 263 OKXREACHEDGES SC-2 - an OKX composite member is bounded by the bills reach and the composite persist keeps its stored pre-reach rows.

CONTEXT decision "Bound and preserve" (263-CONTEXT.md, SC-2), quoted: the OKX member's
``combine_realized_and_funding`` call passes ``realized_reach_start=_okx_bills_reach_day(_now_utc)``
(the helper and expression the single-key derive uses), so no member day before the bills reach is
built from funding alone; AND the composite persist (``run_stitch_composite_job``: the upsert,
``_reconcile_full_delete`` and the in-span gap deletes) deletes no stored composite row dated before
that reach when an OKX member is present.

Rejected in CONTEXT: **bound only** (the stitch owns its series wholesale, so "fabricated" becomes
"deleted") and **degrade the OKX member** (a member older than 93 days would degrade on every derive,
and a degraded member's days still leave the composite). Trade-off, stated there: on a composite with
an OKX member, a stored row older than the reach that a shrunk member window would otherwise remove
stays; the reach makes those days unreadable, so keeping beats deleting. PROD has no OKX composite
member, so nothing on PROD changes when this ships.

The defect, by what the 262 code did
------------------------------------
OKX funding reaches back further than the 93-day bills walk (``OKX_BILLS_REACH_DAYS``).
``_reconstruct_ccxt_member`` passed no reach to the combiner, so an OKX member opened at its oldest
funding day with funding-only values, and the persist then replaced the stored composite wholesale:
the ``lt`` and ``gt`` deletes removed every row outside the payload's first..last day and the gap
deletes removed every in-span day the payload did not carry.

What each class pins, and why it can fail
-----------------------------------------
``TestOkxMemberKeepsPreReachRows`` (the tracer, and the ``lt`` delete): stored rows dated before the
reach are byte-unchanged after a DONE derive and no upserted day precedes the reach. Fails if the
member stops passing the reach (the payload opens on funding-only days and overwrites the stored
rows) or if the ``lt`` delete stops being floored.
``TestOkxMemberIsBoundedByTheReach`` (the bound, payload only): the payload carries no day before the
reach. Reads the payload and never a stored row, so it isolates the bound from the persist floor.
``TestGapDeleteIsFlooredAtTheReach`` (the in-span gap delete): an in-span gap day before the reach
survives, a gap day at or after it is still deleted. Fails if the gap list is not floored (survival)
or if the floor swallows the whole gap delete (the second half).
``TestGtDeleteIsFlooredAtTheReach`` (the ``gt`` delete, with an OKX member that contributes no days):
a stored row after the payload's last day and before the reach survives.
``TestNonOkxCompositeKeepsTheWholesaleReconcile`` (T-263-11): a composite with no ccxt member still
deletes a stored row before its first day (F5(a)). Fails if the floor is computed whatever the venues.

Oracle rule: dates are typed from today minus a LITERAL 93 (the value of ``OKX_BILLS_REACH_DAYS``),
never read back from the helper under test. The member's reach clock is the real
``datetime.now(timezone.utc)`` (``_reconstruct_ccxt_member`` has no ``_utc_now`` seam), so every
expected in-reach day sits at least 5 days inside the reach and every reach comparison is ``>=``: a UTC
midnight during the run can only move the member's reach one day LATER.

PROOF-01 (each guard neutered ALONE from a byte backup, its named arms go RED, restored with ``cp``,
``cmp`` silent, GREEN)
-----------------------------------------------------------------------------------------------
| id | guard | neuter | arms that go RED |
|----|-------|--------|------------------|
| N1 | the member's ``realized_reach_start`` kwarg | delete the kwarg | tracer, A (C and E may follow) |
| N2 | the persist floor | make the floor expression always None | tracer, C, E (A stays GREEN) |
| N3 | the gap-day filter | remove only the filter on the gap days | C |
| N4 | the ``lt`` handling | first statement of ``_reconcile_full_delete`` back to its unconditional form | tracer |
| N5 | the OKX gating | compute the floor whatever the venues | D |
| N6 | the Binance and Bybit rows of ``_member_floors`` (309) | delete each | its aged-out arm |
| N7 | the part-read day upsert (309) | write it like every other day | the part-read arm |
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import MagicMock

import pytest

from services.job_worker import DispatchOutcome, _ranges_outside, run_stitch_composite_job
from tests.test_okx_reach_guard import _funding, _realized
from tests.test_stitch_composite_job import (
    _STRATEGY_ID,
    _FakeSupabase,
    _apply,
    _ccxt_fetch_patches,
    _ctx,
    _deribit_patches,
    _member,
    _returns,
)

# The value of ``OKX_BILLS_REACH_DAYS``. Typed here, never read back from the code under test.
REACH_DAYS = 93

_STORED = 0.0123


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _day(back: int) -> str:
    return (_today() - timedelta(days=back)).isoformat()


# --------------------------------------------------------------------------------------
# A private stateful csv_daily_returns fake. The shared stitch fake records a delete as
# (table, eqs) and ignores every range filter, so it cannot show a surviving row.
# --------------------------------------------------------------------------------------


class _CsvStore:
    def __init__(self, seed: dict[str, float]) -> None:
        self.rows: dict[tuple[str, str], float] = {
            (_STRATEGY_ID, d): v for d, v in seed.items()
        }
        self.upserted_days: list[str] = []
        self.deletes: list[dict[str, Any]] = []

    def values(self) -> dict[str, float]:
        return {d: v for (s, d), v in self.rows.items() if s == _STRATEGY_ID}


class _CsvDeleteQuery:
    def __init__(self, store: _CsvStore) -> None:
        self._store = store
        self._eq: dict[str, Any] = {}
        self._range: dict[str, Any] = {}

    def eq(self, col: str, val: Any) -> "_CsvDeleteQuery":
        self._eq[col] = val
        return self

    def _bound(self, op: str, col: str, val: Any) -> "_CsvDeleteQuery":
        assert col == "date"
        self._range[op] = val
        return self

    def lt(self, col: str, val: Any) -> "_CsvDeleteQuery":
        return self._bound("lt", col, val)

    def gt(self, col: str, val: Any) -> "_CsvDeleteQuery":
        return self._bound("gt", col, val)

    def gte(self, col: str, val: Any) -> "_CsvDeleteQuery":
        return self._bound("gte", col, val)

    def lte(self, col: str, val: Any) -> "_CsvDeleteQuery":
        return self._bound("lte", col, val)

    def in_(self, col: str, val: Iterable[str]) -> "_CsvDeleteQuery":
        return self._bound("in", col, list(val))

    def execute(self) -> Any:
        r = self._range
        sid = self._eq["strategy_id"]
        gone = [
            (s, d)
            for (s, d) in list(self._store.rows)
            if s == sid
            and ("lt" not in r or d < r["lt"])
            and ("gt" not in r or d > r["gt"])
            and ("gte" not in r or d >= r["gte"])
            and ("lte" not in r or d <= r["lte"])
            and ("in" not in r or d in r["in"])
        ]
        for k in gone:
            del self._store.rows[k]
        self._store.deletes.append(
            {"filters": dict(r), "removed": sorted(d for _, d in gone)}
        )
        return MagicMock(data=[], count=len(gone))


class _CsvUpsertQuery:
    def __init__(
        self, store: _CsvStore, payload: list[dict[str, Any]], ignore_duplicates: bool
    ) -> None:
        self._store = store
        self._payload = payload
        self._ignore_duplicates = ignore_duplicates

    def execute(self) -> Any:
        for r in self._payload:
            if self._ignore_duplicates and (r["strategy_id"], r["date"]) in self._store.rows:
                continue
            self._store.rows[(r["strategy_id"], r["date"])] = float(r["daily_return"])
            self._store.upserted_days.append(str(r["date"]))
        return MagicMock(data=self._payload)


class _CsvQuery:
    """``csv_daily_returns`` for the stitch: a real upsert and a real delete over the store."""

    def __init__(self, store: _CsvStore, fallback: Any) -> None:
        self._store = store
        self._fallback = fallback

    def upsert(
        self,
        payload: list[dict[str, Any]],
        on_conflict: str | None = None,
        ignore_duplicates: bool = False,
        **_kw: Any,
    ) -> _CsvUpsertQuery:
        assert on_conflict == "strategy_id,date"
        return _CsvUpsertQuery(self._store, payload, ignore_duplicates)

    def delete(self, **_kw: Any) -> _CsvDeleteQuery:
        return _CsvDeleteQuery(self._store)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._fallback, name)


class _CsvRoutedSupabase(_FakeSupabase):
    """The shared stitch fake, with ``csv_daily_returns`` routed to the private store."""

    def __init__(self, store: _CsvStore, **kw: Any) -> None:
        super().__init__(**kw)
        self._csv_store = store

    def table(self, name: str) -> Any:
        shared = super().table(name)
        if name == "csv_daily_returns":
            return _CsvQuery(self._csv_store, shared)
        return shared


async def _derive(
    *,
    members: list[dict[str, Any]],
    exchanges: list[str],
    realized: list[dict[str, Any]],
    funding: list[dict[str, Any]],
    stored: dict[str, float],
    deribit: Any = None,
) -> tuple[Any, _CsvStore, _FakeSupabase]:
    """Drive the REAL ``run_stitch_composite_job`` persist and the REAL combiner for the ccxt members.

    ``exchanges`` is the member venue per seq, in order. ``deribit`` is the one stubbed Deribit
    member series (the per-key native combine is mocked by the shared harness), or None."""
    store = _CsvStore(stored)
    fake = _CsvRoutedSupabase(
        store,
        members=members,
        # Geometric/calendar convention, as the sibling ccxt-member arms: a ccxt member's
        # inception-day NaN is a chain-break the geometric compute honours.
        strategy_row={
            "id": _STRATEGY_ID,
            "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    combine = [(deribit, {})] if deribit is not None else []
    with _apply(
        _deribit_patches(
            fake,
            combine_returns=combine,
            has_option_activity=True,
            preflight_side_effect=[_ctx(x) for x in exchanges],
        )
        + _ccxt_fetch_patches(realized=realized, funding=funding)
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    return result, store, fake


def _okx_bills(first_back: int, last_back: int) -> list[dict[str, Any]]:
    """Daily-pnl records for every day from ``first_back`` to ``last_back`` days ago."""
    return [
        _realized("okx", _day(n), 10.0 if n % 2 else -4.0)
        for n in range(first_back, last_back - 1, -1)
    ]


class TestOkxMemberKeepsPreReachRows:
    """The tracer, and the ``lt`` delete (neuters N1, N2, N4)."""

    @pytest.mark.asyncio
    async def test_a_stored_row_before_the_reach_survives_and_no_funding_only_day_is_written(
        self,
    ) -> None:
        # One OKX member opening at today-130 with no end. Funding at today-113 and today-103
        # lies BEFORE the reach (today-93); the bills run today-85..today-1.
        result, store, _fake = await _derive(
            members=[_member(1, _day(130), None)],
            exchanges=["okx"],
            realized=_okx_bills(85, 1),
            funding=[_funding(_day(113), 0.5), _funding(_day(103), 0.5)],
            stored={_day(103): _STORED, _day(100): _STORED},
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        values = store.values()
        # The stored rows older than the reach are byte-unchanged (a rebuilt funding-only day or a
        # delete would change or remove them).
        assert values.get(_day(103)) == _STORED
        assert values.get(_day(100)) == _STORED
        # No member day before the reach was built from funding alone and upserted.
        assert store.upserted_days, "the derive upserted nothing, the arm tests nothing"
        assert min(store.upserted_days) >= _day(REACH_DAYS)


class TestOkxMemberIsBoundedByTheReach:
    """The bound alone (neuter N1). Reads the payload, never a stored row, so N2 leaves it GREEN."""

    @pytest.mark.asyncio
    async def test_no_member_day_before_the_reach_is_built_from_funding_alone(self) -> None:
        result, store, _fake = await _derive(
            members=[_member(1, _day(130), None)],
            exchanges=["okx"],
            realized=_okx_bills(85, 1),
            funding=[_funding(_day(113), 0.5), _funding(_day(103), 0.5)],
            stored={},
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert store.upserted_days, "the derive upserted nothing, the arm tests nothing"
        assert min(store.upserted_days) >= _day(REACH_DAYS)


class TestGapDeleteIsFlooredAtTheReach:
    """The in-span gap delete (neuters N1, N2, N3)."""

    @pytest.mark.asyncio
    async def test_a_gap_day_before_the_reach_survives_and_one_after_it_is_still_deleted(
        self,
    ) -> None:
        # A Deribit member [today-130, today-110) then an OKX member [today-100, no end): the span
        # between them is a real gap. today-105 is a gap day before the reach; today-90 is a gap
        # day at or after the reach that no payload day covers (the bounded member opens at its
        # first bill, today-85).
        deribit = _returns([(_day(125), 0.02), (_day(124), 0.01)])
        result, store, _fake = await _derive(
            members=[_member(1, _day(130), _day(110)), _member(2, _day(100), None)],
            exchanges=["deribit", "okx"],
            realized=_okx_bills(85, 1),
            funding=[_funding(_day(113), 0.5), _funding(_day(103), 0.5)],
            stored={_day(105): _STORED, _day(90): _STORED},
            deribit=deribit,
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        values = store.values()
        assert values.get(_day(105)) == _STORED, "a pre-reach gap day must survive unchanged"
        assert _day(90) not in values, "a gap day inside the reach is still reconciled away"


class TestGtDeleteIsFlooredAtTheReach:
    """The ``gt`` delete, with an OKX member that contributes no days (neuter N2)."""

    @pytest.mark.asyncio
    async def test_a_row_after_the_last_payload_day_and_before_the_reach_survives(self) -> None:
        # Deribit [today-130, today-110) carries the payload; the OKX member's window
        # [today-110, today-95) lies wholly before the reach (its bills start at today-85), so it
        # contributes no day. today-100 is after the payload's last day and before the reach.
        deribit = _returns([(_day(125), 0.02), (_day(124), 0.01)])
        result, store, _fake = await _derive(
            members=[_member(1, _day(130), _day(110)), _member(2, _day(110), _day(95))],
            exchanges=["deribit", "okx"],
            realized=_okx_bills(85, 1),
            funding=[_funding(_day(113), 0.5), _funding(_day(103), 0.5)],
            stored={_day(100): _STORED},
            deribit=deribit,
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert store.values().get(_day(100)) == _STORED


class TestBinanceAndBybitMembersKeepTheRowsTheirReadLeftBehind:
    """309 FLOWCARRY: the same preserve rule for the other two window-limited venues. The windows are
    typed: Binance reads 85 days of income, Bybit 365 days, and the day either read starts is only
    part-read, so the first day it may rewrite is the one after it."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("venue", "window"), [("binance", 85), ("bybit", 365)])
    async def test_an_aged_out_row_survives_and_a_row_inside_the_read_is_replaced(
        self, venue: str, window: int
    ) -> None:
        # The member's own days start at window-10, so the row at window+5 is before the payload
        # (the ``lt`` delete's target) and only the venue's floor keeps it.
        records = [
            _realized(venue, _day(n), 10.0 if n % 2 else -4.0) for n in range(window - 10, 0, -1)
        ]
        result, store, _fake = await _derive(
            members=[_member(1, _day(window + 40), None)],
            exchanges=[venue],
            realized=records,
            funding=[],
            stored={_day(window + 5): _STORED, _day(20): _STORED},
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert store.values().get(_day(window + 5)) == _STORED
        assert store.values()[_day(20)] != _STORED, "a day inside the read is rebuilt"

    @pytest.mark.asyncio
    async def test_bybits_part_read_first_day_fills_a_gap_and_never_replaces_a_stored_row(
        self,
    ) -> None:
        # The walk starts 365 days ago at the run's clock time, so that calendar day holds only the
        # P&L made after it. A stored value for the day was built when the day was read whole.
        records = [
            _realized("bybit", _day(n), 10.0 if n % 2 else -4.0) for n in range(365, 0, -1)
        ]
        outcomes = {}
        for stored in ({_day(365): _STORED}, {}):
            result, store, _fake = await _derive(
                members=[_member(1, _day(400), None)],
                exchanges=["bybit"],
                realized=records,
                funding=[],
                stored=dict(stored),
            )
            assert result.outcome == DispatchOutcome.DONE, result.error_message
            assert _day(365) in store.upserted_days or stored, "the member never carried the day"
            outcomes[bool(stored)] = store.values().get(_day(365))
        assert outcomes[True] == _STORED
        assert outcomes[False] is not None


class TestARemovedMembersRowsAreNotKept:
    """309 FLOWCARRY: the floor of a Binance or Bybit member speaks for that member's own days only."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("venue", "window"), [("binance", 85), ("bybit", 365)])
    async def test_a_row_outside_the_members_window_goes_and_one_inside_it_stays(
        self, venue: str, window: int
    ) -> None:
        # The composite once had another member before this one's window; its owner removed it.
        # The stitch is what clears that member's rows. In-window rows the venue no longer serves
        # stay, on both sides of the removed member's days.
        start = window + 20
        records = [
            _realized(venue, _day(n), 10.0 if n % 2 else -4.0) for n in range(window - 10, 0, -1)
        ]
        result, store, _fake = await _derive(
            members=[_member(1, _day(start), None)],
            exchanges=[venue],
            realized=records,
            funding=[],
            stored={_day(start + 30): _STORED, _day(start + 1): _STORED, _day(start): _STORED,
                    _day(window + 5): _STORED},
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        values = store.values()
        assert _day(start + 30) not in values and _day(start + 1) not in values
        assert values[_day(start)] == values[_day(window + 5)] == _STORED

    @pytest.mark.parametrize(
        ("kept", "outside"),
        [
            ([], [("2026-01-01", "2026-02-01")]),
            ([("0001-01-01", "2026-01-10")], [("2026-01-10", "2026-02-01")]),
            ([("2026-01-05", "2026-01-10")], [("2026-01-01", "2026-01-05"), ("2026-01-10", "2026-02-01")]),
            ([("2026-01-20", "2026-03-01"), ("2026-01-05", "2026-01-25")], [("2026-01-01", "2026-01-05")]),
            ([("2025-01-01", "2027-01-01")], []),
            ([("2026-03-01", "2026-04-01")], [("2026-01-01", "2026-02-01")]),
        ],
        ids=["none", "head", "middle", "overlapping", "all", "after"],
    )
    def test_ranges_outside(
        self, kept: list[tuple[str, str]], outside: list[tuple[str, str]]
    ) -> None:
        assert _ranges_outside(kept, "2026-01-01", "2026-02-01") == outside


class TestNonOkxCompositeKeepsTheWholesaleReconcile:
    """T-263-11 (neuter N5): the preserve rule never leaks into a composite with no OKX member."""

    @pytest.mark.asyncio
    async def test_a_stored_row_before_a_deribit_only_composites_first_day_is_deleted(
        self,
    ) -> None:
        deribit = _returns([(_day(125), 0.02), (_day(124), 0.01)])
        result, store, _fake = await _derive(
            members=[_member(1, _day(130), None)],
            exchanges=["deribit"],
            realized=[],
            funding=[],
            stored={_day(140): _STORED},
            deribit=deribit,
        )
        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert store.upserted_days, "the derive upserted nothing, the arm tests nothing"
        assert _day(140) not in store.values(), "F5(a): the wholesale reconcile still deletes it"
