"""Phase 259 OKXARCHIVEFILLS plan 03: the chain from `sync_trades` to the archive-fills read.

WHY THE CHAIN EXISTS. OKX's `fills-history` endpoint reaches back about three months, so a
strategy whose track record starts earlier has no stored fills for its oldest quarters; only the
bills archive can recover them. Left to an operator that read never runs for a future strategy,
so a finished `sync_trades` chains one `okx_archive_rebuild` job (mode `fills_apply`) on the
account's lowest-id connected OKX key, the way it already chains `derive_broker_dailies`.

WHY IT MUST NEVER CHANGE THE SYNC OUTCOME. The chain is a best-effort bonus on a job whose real
work (the daily store, the fills store, the cursor, the follow-on enqueue) is already done. A
raised read or a hung read in the chain must not turn a DONE sync into a retry, which would
re-read OKX for nothing and could re-store rows. The raise and hang arms read the outcome and
`trade_count` back and compare them with a run whose chain does nothing.

WHY A CALIBRATE MUST NOT SUPPRESS THE BACKFILL. `fills_calibrate` is the PROD dry run that
precedes the first apply. If it counted toward the 14-day cooldown, the dry run that proves the
read is safe would be the thing that stops the backfill from ever running. It still must not
suppress the backfill; the Phase 272 spend guard can only DELAY it to the next UTC day, because any
archive job of the account that is in flight or was written today (a calibrate included) holds the
chain until then (W3).

WHY THE QUARTER WALK (VROB-01). One job reads at most four archive quarters. Before Phase 272 a done
read that left older quarters started a 14-day cooldown and the next read re-read the same newest
four, so only an operator reached the rest. Now a done, applied, derived-mode read that left quarters
in `info.over_cap_quarters` makes the next UTC day's chained read take exactly those (W1, W14 in
`test_okx_archive_fills_walk.py`). ONE step per account per UTC day, because the archive apply is
budgeted per OKX user and the spend guard keeps a day's chained spend at one job's worth (W2, W2b,
W16). A malformed stored result is no cursor (W7), a calibrate is never one (W8), and an operator's
override read between two steps neither ends nor redirects the walk (W15).

WHY CONCURRENT SIBLING SYNCS COLLAPSE INTO ONE JOB. The spend guard is read-then-enqueue, so two syncs
of sibling keys of one account can both pass it. The in-flight dedupe is per (api_key, kind), so the
chain enqueues on the account's lowest-id working OKX key (connected and not last synced `error`,
`sign_in_failed` or `revoked`; the syncing key only when none is working): both syncs name the same key and the `compute_jobs_one_inflight_per_kind_api_key`
unique index keeps one job, atomically in the database (W18, W19, W20 and the connected-rule binding).

THE FAKES. `_FakeSupabase.table()` serves `csv_daily_returns`, `trades`, `api_keys`,
`compute_jobs` and `strategy_analytics` with REAL `eq`, `in_`, `gt`, `order` and `limit`
filtering (a `metadata->>mode` column reads `row["metadata"]["mode"]`; `gt` compares parsed
instants), so a query that forgot a filter returns the wrong rows instead of passing on a
MagicMock default. `rpc()` records every call by name and payload in order. Every instant is a
typed literal with its epoch ms hand-typed beside it, never computed by the code under test.

NEUTER (restored from a byte backup, recorded in plan 08): the arms
`test_chain_after_follow_on_enqueue`, `test_chain_exception_leaves_outcome_done`,
`test_cooldown_ignores_calibrate` and `test_seam_skips_failed_fills_read` are the PROOF-01 arms.
Phase 272 VROB-01 PROOF-01 neuters (each on a byte backup of the chain module, restored with cp and
cmp): a walk step that is never due (W1, W14), a spend guard that reads `created_at` (W2b),
`walk_cursor` taking an override row (W15), `walk_remaining` accepting any outcome (W7), the enqueue
key set back to the syncing key (W18), the connected rule dropped from the canonical choice (W19) and
the syncing key always a candidate (W20).
Phase 272 VROB-02 adds `exhausted_link_expired_holds_the_cooldown` (a `test_cooldown_rules` param):
re-adding `link_expired` to `_UNANSWERED_STOP_CLASSES` turns it and
`test_cooldown_unanswered_classes_bind_the_job_sets` RED.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
from datetime import datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import services.exchange as exchange_module
import services.okx_archive_fills_chain as chain_module
from services.job_worker import (
    JOB_CHAIN_FOLLOW_ON,
    TIMEOUT_PER_KIND,
    DispatchOutcome,
    run_sync_trades_job,
)
from services.okx_archive_fills_chain import CHAIN_VERDICTS, chain_okx_archive_fills
from tests._binance_fills import RereadBounds

STRATEGY_ID = "strat-259-chain"
KEY_ID = "key-1"
SIBLING_KEY_ID = "key-2"
OTHER_ACCOUNT_KEY_ID = "key-3"
ACCOUNT = "U1"

# Instants, each with its epoch ms hand-typed beside it.
NOW_MS = 1795780800000  # 2026-11-27T12:00:00Z; the write bound is 2026-08-29T12:00:00Z
# A clock inside the daily-chain window. (The plan carried 1795745520000 here, which is
# 2026-11-27T02:12:00Z, outside the window; this is 2026-11-27T00:12:00Z.)
WINDOW_NOW_MS = 1795738320000
EXPECTED_RUN_AT = "2026-11-27T01:50:00+00:00"
ANCHOR_OLD = "2026-02-23"  # 1771804800000, below the write bound
ANCHOR_IN_REACH = "2026-10-01"  # 1790812800000, above the write bound
FILL_1_DAY_AFTER_ANCHOR = "2026-02-24T09:00:00+00:00"
FILL_3_DAYS_AFTER_ANCHOR = "2026-02-26T09:00:00+00:00"

# `created_at` of a compute_jobs row N days before NOW_MS; the cooldown cutoff is 2026-11-13T12:00Z.
CREATED_1_DAY = "2026-11-26T12:00:00+00:00"
CREATED_3_DAYS = "2026-11-24T12:00:00+00:00"
CREATED_15_DAYS = "2026-11-12T12:00:00+00:00"
# `updated_at` of a row, relative to the UTC day of NOW_MS (2026-11-27; 00:00Z is 1795737600000).
UPDATED_TODAY = "2026-11-27T03:00:00+00:00"  # 1795748400000
UPDATED_YESTERDAY = "2026-11-26T22:00:00+00:00"  # 1795730400000

ARCHIVE_ENQUEUE = {
    "p_strategy_id": None,
    "p_api_key_id": KEY_ID,
    "p_kind": "okx_archive_rebuild",
    "p_metadata": {"mode": "fills_apply"},
}


def _key_row(**extra: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": KEY_ID,
        "exchange": "okx",
        "user_id": "user-1",
        "last_sync_at": "2026-11-13T06:00:00+00:00",
        "last_fetched_trade_timestamp": None,
        "venue_account_id": ACCOUNT,
    }
    row.update(extra)
    return row


def _job_row(
    status: str,
    *,
    api_key_id: str = KEY_ID,
    mode: str = "fills_apply",
    created_at: str = CREATED_3_DAYS,
    last_error: str | None = None,
    updated_at: str | None = None,
    progress: dict[str, Any] | None = None,
    quarters: list[dict[str, Any]] | None = None,
    fill_strategy_ids: list[str] | None = None,
) -> dict[str, Any]:
    """A ``compute_jobs`` row. ``updated_at`` defaults to ``created_at`` (the spend guard reads it
    and holds on a missing one), ``progress`` becomes ``metadata.member_progress``, ``quarters``
    becomes ``metadata.quarters`` (an operator's override read) and ``fill_strategy_ids`` becomes
    ``metadata.fill_strategy_ids`` (an operator's narrowed read)."""
    metadata: dict[str, Any] = {"mode": mode}
    if progress is not None:
        metadata["member_progress"] = progress
    if quarters is not None:
        metadata["quarters"] = quarters
    if fill_strategy_ids is not None:
        metadata["fill_strategy_ids"] = fill_strategy_ids
    return {
        "kind": "okx_archive_rebuild",
        "api_key_id": api_key_id,
        "status": status,
        "last_error": last_error,
        "created_at": created_at,
        "updated_at": created_at if updated_at is None else updated_at,
        "metadata": metadata,
    }


def _fill_row(timestamp: str) -> dict[str, Any]:
    return {
        "strategy_id": STRATEGY_ID,
        "is_fill": True,
        "exchange": "okx",
        "timestamp": timestamp,
    }


class _World:
    """Rows by table, plus everything the fake saw."""

    def __init__(
        self,
        *,
        anchor: str | None = ANCHOR_OLD,
        fills: list[dict[str, Any]] | None = None,
        jobs: list[dict[str, Any]] | None = None,
        key_columns: dict[str, dict[str, Any]] | None = None,
    ) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "csv_daily_returns": (
                [] if anchor is None else [{"strategy_id": STRATEGY_ID, "date": anchor}]
            ),
            "trades": list(fills or []),
            "api_keys": [
                {"id": KEY_ID, "exchange": "okx", "venue_account_id": ACCOUNT},
                {"id": SIBLING_KEY_ID, "exchange": "okx", "venue_account_id": ACCOUNT},
                {"id": OTHER_ACCOUNT_KEY_ID, "exchange": "okx", "venue_account_id": "U2"},
            ],
            "compute_jobs": list(jobs or []),
        }
        # Connection columns by key id (default: none, so no key reads connected and the chain
        # names the syncing key, as ARCHIVE_ENQUEUE expects).
        for key_row in self.tables["api_keys"]:
            key_row.update((key_columns or {}).get(key_row["id"], {}))
        self.table_reads: list[str] = []
        self.rpcs: list[tuple[str, dict[str, Any]]] = []
        self.bounds = RereadBounds()

    def archive_enqueues(self) -> list[dict[str, Any]]:
        return [
            payload
            for name, payload in self.rpcs
            if name == "enqueue_compute_job"
            and payload.get("p_kind") == "okx_archive_rebuild"
        ]

    def supabase(self) -> Any:
        return _FakeSupabase(self)


def _value(row: dict[str, Any], col: str) -> Any:
    if "->>" in col:
        head, key = col.split("->>")
        inner = row.get(head)
        return inner.get(key) if isinstance(inner, dict) else None
    return row.get(col)


class _Query:
    def __init__(self, world: _World, name: str) -> None:
        self._world = world
        self._name = name
        self._cols: list[str] | None = None
        self._filters: list[tuple[str, str, Any]] = []
        self._order: tuple[str, bool] | None = None
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None

    def select(self, cols: str = "*", *_a: Any, **_k: Any) -> "_Query":
        names = [c.strip() for c in cols.split(",")]
        self._cols = None if names == ["*"] else names
        return self

    def eq(self, col: str, val: Any) -> "_Query":
        self._filters.append(("eq", col, val))
        return self

    def in_(self, col: str, vals: Any) -> "_Query":
        self._filters.append(("in", col, list(vals)))
        return self

    def gt(self, col: str, val: Any) -> "_Query":
        self._filters.append(("gt", col, val))
        return self

    def order(self, col: str, desc: bool = False) -> "_Query":
        self._order = (col, desc)
        return self

    def limit(self, n: int) -> "_Query":
        self._limit = n
        return self

    # 277: the cooldown read is paged through `paginated_select` (order, range, execute).
    def range(self, start: int, end: int) -> "_Query":
        self._range = (start, end)
        return self

    def _keep(self, row: dict[str, Any]) -> bool:
        for kind, col, val in self._filters:
            got = _value(row, col)
            if kind == "eq" and got != val:
                return False
            if kind == "in" and got not in val:
                return False
            if kind == "gt":
                if not isinstance(got, str) or not (
                    datetime.fromisoformat(got) > datetime.fromisoformat(val)
                ):
                    return False
        return True

    def execute(self) -> Any:
        self._world.table_reads.append(self._name)
        matched = [r for r in self._world.tables.get(self._name, []) if self._keep(r)]
        if self._order is not None:
            col, desc = self._order
            # `.get`: the cooldown read orders by `id` (277), which job rows here omit.
            matched.sort(key=lambda r: str(r.get(col)), reverse=desc)
        if self._limit is not None:
            matched = matched[: self._limit]
        if self._range is not None:
            matched = matched[self._range[0] : self._range[1] + 1]
        if self._cols is not None:
            matched = [{c: r.get(c) for c in self._cols} for r in matched]
        return SimpleNamespace(data=[dict(r) for r in matched])

    def upsert(self, *_a: Any, **_k: Any) -> Any:
        return MagicMock(execute=lambda: MagicMock(data=None))


class _FakeAnalytics:
    def select(self, *_a: Any, **_k: Any) -> "_FakeAnalytics":
        return self

    def eq(self, *_a: Any, **_k: Any) -> "_FakeAnalytics":
        return self

    def maybe_single(self) -> "_FakeAnalytics":
        return self

    def execute(self) -> Any:
        return MagicMock(data={"data_quality_flags": {}})

    def upsert(self, *_a: Any, **_k: Any) -> Any:
        return MagicMock(execute=lambda: MagicMock(data=None))


class _FakeSupabase:
    def __init__(self, world: _World) -> None:
        self._world = world

    def table(self, name: str) -> Any:
        if name in self._world.tables:
            return _Query(self._world, name)
        if name == "strategy_analytics":
            return _FakeAnalytics()
        if name == "strategy_fills_reread_bounds":
            return self._world.bounds.table()
        return MagicMock()

    def rpc(self, name: str, payload: dict[str, Any]) -> Any:
        self._world.rpcs.append((name, dict(payload)))
        if name == "set_strategy_fills_reread_bound":
            return self._world.bounds.rpc(payload)
        return MagicMock(
            execute=lambda: MagicMock(data=True if name == "advance_sync_cursor" else 0)
        )


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Any:
    """Pin `services.exchange._now_ms` (the chain reads it at call time)."""

    def _set(now_ms: int) -> None:
        monkeypatch.setattr(exchange_module, "_now_ms", lambda: now_ms)

    _set(NOW_MS)
    return _set


async def _run_handler(
    world: _World,
    *,
    key_extra: dict[str, Any] | None = None,
    exchange: str = "okx",
    ingestion: bool = True,
    raw_error: Exception | None = None,
    fills_flags: dict[str, Any] | None = None,
    daily_flags: dict[str, Any] | None = None,
    daily_trades: list[dict[str, Any]] | None = None,
) -> Any:
    """Drive the REAL `run_sync_trades_job` against `world`. Mirrors
    `tests/test_okxtrades_cursor.py::_run_job`'s patch list; `ctx.key_row` carries
    `venue_account_id`, which that driver's does not."""
    mock_exchange = AsyncMock()
    mock_exchange.close = AsyncMock()
    mock_ctx = MagicMock()
    mock_ctx.exchange = mock_exchange
    mock_ctx.supabase = world.supabase()
    mock_ctx.strategy_row = {"id": STRATEGY_ID, "user_id": "user-1"}
    mock_ctx.key_row = _key_row(exchange=exchange, **(key_extra or {}))

    fetch_raw = (
        AsyncMock(side_effect=raw_error)
        if raw_error is not None
        else AsyncMock(return_value=[])
    )
    job = {"id": "job-259-03", "kind": "sync_trades", "strategy_id": STRATEGY_ID}
    patches: list[Any] = [
        patch(
            "services.job_worker._exchange_preflight",
            new=AsyncMock(return_value=mock_ctx),
        ),
        patch(
            "services.job_worker.fetch_all_trades",
            new=AsyncMock(return_value=daily_trades or []),
        ),
        patch(
            "services.job_worker.fetch_usdt_balance",
            new=AsyncMock(return_value=10000.0),
        ),
        patch("services.job_worker.fetch_raw_trades", new=fetch_raw),
        patch(
            "services.job_worker.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ),
        patch("services.job_worker._RAW_TRADE_INGESTION_ENABLED", ingestion),
    ]
    if fills_flags is not None or daily_flags is not None:
        # call 1 = the daily drain, call 2 = the fills drain.
        patches.append(
            patch(
                "services.job_worker.get_and_clear_last_dq_flags",
                side_effect=itertools.chain(
                    [daily_flags or {}, fills_flags or {}], itertools.repeat({})
                ),
            )
        )
    for p in patches:
        p.start()
    try:
        result = await run_sync_trades_job(job)
    finally:
        for p in reversed(patches):
            p.stop()
    return result


def _spy(monkeypatch: pytest.MonkeyPatch, **kwargs: Any) -> AsyncMock:
    """Replace the chain with a recorder. The seam imports it at call time, so the patch on the
    module attribute is what the handler sees."""
    spy = AsyncMock(**kwargs)
    monkeypatch.setattr(chain_module, "chain_okx_archive_fills", spy)
    return spy


class TestTracer:
    async def test_chain_after_follow_on_enqueue(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        daily = [{"timestamp": "2026-11-26T00:00:00+00:00", "symbol": "BTC-USDT-SWAP"}] * 2

        # Baseline: the same sync with the chain doing nothing.
        baseline_world = _World()
        with monkeypatch.context() as patched:
            patched.setattr(chain_module, "chain_okx_archive_fills", AsyncMock())
            baseline = await _run_handler(baseline_world, daily_trades=daily)
        assert baseline.outcome == DispatchOutcome.DONE

        world = _World()
        result = await _run_handler(world, daily_trades=daily)

        assert result.outcome == DispatchOutcome.DONE
        assert result.trade_count == baseline.trade_count == 2
        enqueues = [p for n, p in world.rpcs if n == "enqueue_compute_job"]
        kinds = [p["p_kind"] for p in enqueues]
        assert kinds.count("derive_broker_dailies") == 1
        assert kinds.count("okx_archive_rebuild") == 1
        assert kinds.index("derive_broker_dailies") < kinds.index("okx_archive_rebuild")
        assert world.archive_enqueues() == [ARCHIVE_ENQUEUE]


async def _call(world: _World, key_row: dict[str, Any] | None = None) -> str:
    return await chain_okx_archive_fills(
        world.supabase(), key_row if key_row is not None else _key_row(), STRATEGY_ID
    )


# (verdict, world builder, key row builder). One table drives both the per-verdict arm and the
# arm that asserts every verdict in CHAIN_VERDICTS is produced by at least one case.
VERDICT_CASES: list[tuple[str, Any, Any]] = [
    ("not_okx", lambda: _World(), lambda: _key_row(exchange="bybit")),
    ("no_account", lambda: _World(), lambda: _key_row(venue_account_id="")),
    ("no_anchor", lambda: _World(anchor=None), _key_row),
    ("unreadable", lambda: _World(anchor="garbage"), _key_row),
    ("anchor_in_reach", lambda: _World(anchor=ANCHOR_IN_REACH), _key_row),
    (
        "fills_reach_anchor",
        lambda: _World(fills=[_fill_row(FILL_1_DAY_AFTER_ANCHOR)]),
        _key_row,
    ),
    (
        "cooldown",
        lambda: _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], jobs=[_job_row("done")]
        ),
        _key_row,
    ),
    (
        "enqueued",
        lambda: _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)]),
        _key_row,
    ),
]


class TestVerdicts:
    @pytest.mark.parametrize(
        ("verdict", "build_world", "build_key"),
        VERDICT_CASES,
        ids=[case[0] for case in VERDICT_CASES],
    )
    async def test_chain_verdicts(
        self, clock: Any, verdict: str, build_world: Any, build_key: Any
    ) -> None:
        world = build_world()
        assert await _call(world, build_key()) == verdict
        # Only the enqueued verdict writes; every other verdict leaves the queue alone.
        assert len(world.archive_enqueues()) == (1 if verdict == "enqueued" else 0)
        if verdict in ("not_okx", "no_account"):
            assert world.table_reads == []

    async def test_every_verdict_is_produced(self, clock: Any) -> None:
        produced = {
            await _call(build_world(), build_key())
            for _verdict, build_world, build_key in VERDICT_CASES
        }
        assert produced == CHAIN_VERDICTS

    async def test_an_unparseable_stored_fill_instant_is_unreadable(
        self, clock: Any
    ) -> None:
        world = _World(fills=[_fill_row("not-an-instant")])
        assert await _call(world) == "unreadable"
        assert world.archive_enqueues() == []

    async def test_enqueued_payload_is_exactly_the_account_free_literal(
        self, clock: Any
    ) -> None:
        # No strategy list and no quarter list ride in the metadata: the per-api_key in-flight
        # dedupe drops new metadata, so the job derives both in-claim.
        world = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)])
        assert await _call(world) == "enqueued"
        assert world.archive_enqueues() == [ARCHIVE_ENQUEUE]


class TestCooldown:
    async def test_cooldown_counts_sibling_key_apply(self, clock: Any) -> None:
        # The read is scoped per OKX ACCOUNT and one job serves every strategy of it, so a
        # recent apply on a sibling key of the same account answers this key's sync.
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=[_job_row("done", api_key_id=SIBLING_KEY_ID, created_at=CREATED_3_DAYS)],
        )
        assert await _call(world) == "cooldown"
        assert world.archive_enqueues() == []

    async def test_cooldown_ignores_calibrate(self, clock: Any) -> None:
        # The PROD dry run must not suppress the backfill it precedes: a calibrate never counts
        # toward the 14-day cooldown. Its own activity holds the chain only for the rest of its UTC
        # day (the Phase 272 spend guard, W3); this one was last written yesterday.
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=[_job_row("done", mode="fills_calibrate", created_at=CREATED_1_DAY)],
        )
        assert await _call(world) == "enqueued"
        assert world.archive_enqueues() == [ARCHIVE_ENQUEUE]

    @pytest.mark.parametrize(
        ("job", "expected"),
        [
            pytest.param(
                _job_row("failed_final", last_error="okx_archive_rebuild: invalid_input"),
                "enqueued",
                id="old_worker_invalid_input_rechains",
            ),
            # The walk stops carry their reason after the class (WR-R2-02): the cooldown reads the
            # first token only, so a reason does not change what the row means.
            pytest.param(
                _job_row(
                    "failed_final", last_error="okx_archive_rebuild: invalid_input walk_cursor_stale"
                ),
                "enqueued",
                id="invalid_input_with_a_reason_rechains",
            ),
            # OKX refused the job key (WR-R2-01): it answers nothing about the account, so it must
            # not start the account-wide cooldown the healthy siblings would sit out.
            pytest.param(
                _job_row(
                    "failed_final",
                    last_error="okx_archive_rebuild: job_key_refused AuthenticationError",
                ),
                "enqueued",
                id="a_refused_job_key_does_not_start_the_cooldown",
            ),
            pytest.param(
                _job_row(
                    "failed_final",
                    last_error="okx_archive_rebuild: archive_incomplete cause=bal_chain_break",
                ),
                "cooldown",
                id="named_stop_cools_down",
            ),
            pytest.param(
                _job_row("failed_final", last_error=None),
                "enqueued",
                id="unnamed_failure_rechains",
            ),
            pytest.param(
                _job_row("failed_final", last_error="some other worker: archive_incomplete"),
                "enqueued",
                id="error_outside_the_rebuild_prefix_rechains",
            ),
            pytest.param(
                _job_row("failed_final", last_error="okx_archive_rebuild: "),
                "enqueued",
                id="prefix_without_a_class_rechains",
            ),
            *(
                pytest.param(
                    _job_row(
                        "failed_final", last_error=f"okx_archive_rebuild: {stop} step=write"
                    ),
                    "enqueued",
                    id=f"exhausted_transient_{stop}_rechains",
                )
                for stop in (
                    "claim_budget_exceeded",
                    "live_fetch_failed",
                    "fills_write_failed",
                    "fills_count_not_persisted",
                )
            ),
            # An exhausted dead link is OKX's answer: the job already re-applied and re-read within
            # its own retries, so a fresh chained read only spends the shared apply budget again.
            # VROB-02 (Phase 272): this class, alone among the transient ones, starts the cooldown.
            pytest.param(
                _job_row(
                    "failed_final", last_error="okx_archive_rebuild: link_expired step=write"
                ),
                "cooldown",
                id="exhausted_link_expired_holds_the_cooldown",
            ),
            pytest.param(
                _job_row(
                    "failed_final",
                    last_error="okx_archive_rebuild: fills_legacy_mismatch position=0 unequal=1",
                ),
                "cooldown",
                id="permanent_fills_stop_cools_down",
            ),
            pytest.param(_job_row("pending"), "cooldown", id="in_flight_cools_down"),
            pytest.param(
                _job_row("done", created_at=CREATED_15_DAYS),
                "enqueued",
                id="done_15_days_ago_is_outside_the_window",
            ),
            pytest.param(
                _job_row("done", api_key_id=OTHER_ACCOUNT_KEY_ID),
                "enqueued",
                id="another_account_does_not_count",
            ),
        ],
    )
    async def test_cooldown_rules(
        self, clock: Any, job: dict[str, Any], expected: str
    ) -> None:
        world = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], jobs=[job])
        assert await _call(world) == expected


class TestCooldownClassBinding:
    def test_cooldown_unanswered_classes_bind_the_job_sets(self) -> None:
        """Why this matters: the chain cannot import the job modules (a cycle), so its list of
        classes that do not answer the read is a copy. If a transient class is added to the job
        without being added here, an exhausted transient stop would start a 14-day cooldown and a
        partial write would never be completed. ``invalid_input`` is the one non-transient member.

        The one transient class NOT in the chain's set is ``link_expired`` (Phase 272 VROB-02): an
        exhausted dead link is OKX's answer, not a partial write a retry can resume, so it is the
        one transient class that counts toward the cooldown. The job must still retry it, so the
        second assertion fails by name the day a later edit stops that."""
        from services import okx_archive_fills, okx_archive_job

        transient = (
            okx_archive_job.TRANSIENT_STOP_CLASSES | okx_archive_fills.FILLS_TRANSIENT_STOP_CLASSES
        )
        assert chain_module._UNANSWERED_STOP_CLASSES == (transient - {"link_expired"}) | {
            "invalid_input",
            "job_key_refused",
        }
        assert "link_expired" in okx_archive_job.TRANSIENT_STOP_CLASSES
        # ``job_key_refused`` is a stop the fills job really raises (a typo here would otherwise
        # leave the chain waiting on a class no job ever writes).
        assert "job_key_refused" in okx_archive_fills.FILLS_STOP_CLASSES


CONNECTED: dict[str, Any] = {"is_active": True, "disconnected_at": None, "sync_status": "idle"}


def _jobs_after_the_inflight_index(payloads: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What the database keeps when these enqueues all land while no job is in flight: the
    compute_jobs_one_inflight_per_kind_api_key unique index (supabase/schema/baseline.sql) allows one
    pending / running / done_pending_children row per (api_key_id, kind), so the first insert wins and
    every later one returns it (the enqueue RPC's dedupe)."""
    kept: dict[tuple[str, str], dict[str, Any]] = {}
    for payload in payloads:
        kept.setdefault((payload["p_api_key_id"], payload["p_kind"]), payload)
    return list(kept.values())


class TestConcurrentSiblingSyncs:
    """Two syncs of sibling keys of one account can both pass the read-then-enqueue spend guard
    (each reads before either enqueue lands). The in-flight dedupe is per (api_key, kind), so the
    chain enqueues on the account's lowest-id connected key: both name the same key and the unique
    index keeps ONE job, atomically in the database."""

    async def test_W18_concurrent_sibling_syncs_collapse_to_one_job(self, clock: Any) -> None:
        columns = {KEY_ID: CONNECTED, SIBLING_KEY_ID: CONNECTED}
        first = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], key_columns=columns)
        second = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], key_columns=columns)

        assert await _call(first, _key_row(id=KEY_ID)) == "enqueued"
        assert await _call(second, _key_row(id=SIBLING_KEY_ID)) == "enqueued"

        payloads = first.archive_enqueues() + second.archive_enqueues()
        assert [p["p_api_key_id"] for p in payloads] == [KEY_ID, KEY_ID]
        assert len(_jobs_after_the_inflight_index(payloads)) == 1

    @pytest.mark.parametrize(
        "state",
        [
            pytest.param({"is_active": False}, id="inactive"),
            pytest.param({"disconnected_at": "2026-11-01T00:00:00+00:00"}, id="disconnected"),
            pytest.param({"sync_status": "revoked"}, id="revoked"),
        ],
    )
    async def test_W19_the_canonical_key_skips_a_key_that_is_not_connected(
        self, clock: Any, state: dict[str, Any]
    ) -> None:
        # The lowest-id key is not connected, so the job rides the lowest-id CONNECTED key.
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            key_columns={KEY_ID: {**CONNECTED, **state}, SIBLING_KEY_ID: CONNECTED},
        )
        assert await _call(world, _key_row(id=SIBLING_KEY_ID)) == "enqueued"
        assert [p["p_api_key_id"] for p in world.archive_enqueues()] == [SIBLING_KEY_ID]

    @pytest.mark.parametrize(
        ("status", "enqueued_on"),
        [
            pytest.param("error", SIBLING_KEY_ID, id="error"),
            pytest.param("sign_in_failed", SIBLING_KEY_ID, id="sign_in_failed"),
            # ``rate_limited`` is the repo's own "still working" (a pause, not a refusal): the lowest
            # id stays the canonical key.
            pytest.param("rate_limited", KEY_ID, id="rate_limited_still_works"),
        ],
    )
    async def test_WR01_the_canonical_key_skips_a_key_whose_last_sync_failed(
        self, clock: Any, status: str, enqueued_on: str
    ) -> None:
        """Why this matters: the chain used to name the account's lowest-id key that merely read
        connected, so a lower-id sibling OKX was refusing (``error``, ``sign_in_failed``) carried the
        job, which then failed before any apply and was never counted, and the account's archive
        backfill stalled while the healthy syncing key went unused. ``working_holder_predicate``'s
        ``NOT_WORKING_SYNC_STATUSES`` is the repo's notion of a key that is not working."""
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            key_columns={KEY_ID: {**CONNECTED, "sync_status": status}, SIBLING_KEY_ID: CONNECTED},
        )
        assert await _call(world, _key_row(id=SIBLING_KEY_ID)) == "enqueued"
        assert [p["p_api_key_id"] for p in world.archive_enqueues()] == [enqueued_on]

    async def test_WR01_with_no_working_key_the_syncing_key_carries_the_job(
        self, clock: Any
    ) -> None:
        # Every key of the account reads connected but none is working: the syncing key, which has
        # just been read at the venue, is the fallback (as when no key reads connected).
        columns = {
            KEY_ID: {**CONNECTED, "sync_status": "error"},
            SIBLING_KEY_ID: {**CONNECTED, "sync_status": "sign_in_failed"},
        }
        world = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], key_columns=columns)
        assert await _call(world, _key_row(id=SIBLING_KEY_ID)) == "enqueued"
        assert [p["p_api_key_id"] for p in world.archive_enqueues()] == [SIBLING_KEY_ID]

    @pytest.mark.parametrize("syncing", [KEY_ID, SIBLING_KEY_ID])
    async def test_WR_R2_01_the_canonical_key_skips_a_key_whose_job_okx_refused(
        self, clock: Any, syncing: str
    ) -> None:
        """Why this matters: ``sync_status`` is written only by the allocator poll, so a lower-id key
        that only strategies sync, and that OKX now refuses (the user deleted the API key at OKX),
        still reads as working. Its archive job fails at the account check with ``job_key_refused``;
        before this arm that row counted toward the account-wide cooldown, which held the healthy
        sibling's backfill for 14 days, and the chain kept naming the dead key. One dead key must
        affect only itself: the chain passes over it (whichever key syncs) and the sibling carries
        the job."""
        refused = _job_row(
            "failed_final",
            api_key_id=KEY_ID,
            last_error="okx_archive_rebuild: job_key_refused AuthenticationError",
        )
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=[refused],
            key_columns={KEY_ID: CONNECTED, SIBLING_KEY_ID: CONNECTED},
        )
        assert await _call(world, _key_row(id=syncing)) == "enqueued"
        assert [p["p_api_key_id"] for p in world.archive_enqueues()] == [SIBLING_KEY_ID]

    async def test_WR_R2_01_with_every_key_refused_the_syncing_key_carries_the_job(
        self, clock: Any
    ) -> None:
        # No key of the account is usable: the syncing key is the fallback, as when none is working.
        jobs = [
            _job_row(
                "failed_final",
                api_key_id=key,
                last_error="okx_archive_rebuild: job_key_refused PermissionDenied",
            )
            for key in (KEY_ID, SIBLING_KEY_ID)
        ]
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=jobs,
            key_columns={KEY_ID: CONNECTED, SIBLING_KEY_ID: CONNECTED},
        )
        assert await _call(world, _key_row(id=SIBLING_KEY_ID)) == "enqueued"
        assert [p["p_api_key_id"] for p in world.archive_enqueues()] == [SIBLING_KEY_ID]

    async def test_W20_a_syncing_key_that_is_not_connected_defers_to_a_connected_sibling(
        self, clock: Any
    ) -> None:
        # KEY_ID is the lower id and is syncing, but it was disconnected mid-sync. It must not pick
        # itself: the sibling's own chain would name SIBLING_KEY_ID, so the pair still collapses.
        columns = {
            KEY_ID: {**CONNECTED, "disconnected_at": "2026-11-27T11:00:00+00:00"},
            SIBLING_KEY_ID: CONNECTED,
        }
        syncing = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], key_columns=columns)
        sibling = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], key_columns=columns)
        assert await _call(syncing, _key_row(id=KEY_ID)) == "enqueued"
        assert await _call(sibling, _key_row(id=SIBLING_KEY_ID)) == "enqueued"
        payloads = syncing.archive_enqueues() + sibling.archive_enqueues()
        assert [p["p_api_key_id"] for p in payloads] == [SIBLING_KEY_ID, SIBLING_KEY_ID]
        assert len(_jobs_after_the_inflight_index(payloads)) == 1


def _applied(tags: list[str], *, outcome: str = "applied") -> dict[str, Any]:
    """The part of a finished read's stored result block the walk reads."""
    return {"info": {"outcome": outcome, "over_cap_quarters": tags}}


def _walk_step_row(**extra: Any) -> dict[str, Any]:
    """A finished derived read that left 2025-Q3, last written yesterday: a walk step is due."""
    return _job_row(
        "done", progress=_applied(["2025-Q3"]), updated_at=UPDATED_YESTERDAY, **extra
    )


# (id, jobs, verdict). Every id is a behavior of the walk or of the spend guard; the verdict
# `enqueued` is the only one that adds an enqueue.
WALK_CASES: list[tuple[str, list[dict[str, Any]], str]] = [
    ("W1_walk_step_due_next_utc_day", [_walk_step_row()], "enqueued"),
    (
        "W2_walk_held_same_utc_day",
        [_job_row("done", progress=_applied(["2025-Q3"]), updated_at=UPDATED_TODAY)],
        "cooldown",
    ),
    (
        # created yesterday, last written today: only the spend guard's day test can tell.
        "W2b_day_guard_reads_updated_at_not_created_at",
        [
            _job_row(
                "done",
                progress=_applied(["2025-Q3"]),
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_TODAY,
            )
        ],
        "cooldown",
    ),
    (
        # An OKXHISTORY rebuild (mode `calibrate`) on the SIBLING key touched the account today.
        "W3_walk_held_when_another_archive_job_ran_today[okxhistory]",
        [
            _walk_step_row(),
            _job_row(
                "done",
                api_key_id=SIBLING_KEY_ID,
                mode="calibrate",
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_TODAY,
            ),
        ],
        "cooldown",
    ),
    (
        "W3_walk_held_when_another_archive_job_ran_today[fills_calibrate]",
        [
            _walk_step_row(),
            _job_row(
                "done",
                api_key_id=SIBLING_KEY_ID,
                mode="fills_calibrate",
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_TODAY,
            ),
        ],
        "cooldown",
    ),
    (
        # created and last written yesterday, so only its being in flight can hold the chain.
        "W4_walk_held_when_another_archive_job_is_in_flight",
        [
            _walk_step_row(),
            _job_row(
                "pending",
                api_key_id=SIBLING_KEY_ID,
                mode="preflight",
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_YESTERDAY,
            ),
        ],
        "cooldown",
    ),
    (
        "W5_nothing_left_holds_the_14_day_cooldown",
        [_job_row("done", progress=_applied([]), updated_at=UPDATED_YESTERDAY)],
        "cooldown",
    ),
    (
        "W6_walk_held_when_a_step_stopped_permanently",
        [
            _walk_step_row(),
            _job_row(
                "failed_final",
                last_error="okx_archive_rebuild: archive_incomplete cause=bal_chain_break",
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_YESTERDAY,
            ),
        ],
        "cooldown",
    ),
    (
        "W8_calibrate_result_is_never_a_cursor",
        [
            _job_row(
                "done",
                mode="fills_calibrate",
                progress=_applied(["2025-Q3"], outcome="read_complete"),
                updated_at=UPDATED_YESTERDAY,
            )
        ],
        "enqueued",
    ),
    (
        # The override row is NEWER and its own result left nothing: the walk is still due.
        "W15_an_override_read_between_steps_keeps_the_walk",
        [
            _walk_step_row(),
            _job_row(
                "done",
                progress=_applied([]),
                quarters=[{"year": 2025, "quarter": "Q3"}],
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_YESTERDAY,
            ),
        ],
        "enqueued",
    ),
    (
        # SFH-M1: a derived read narrowed with ``fill_strategy_ids`` computes ``over_cap_quarters``
        # from ITS targets' anchors only, so it is never a cursor and never ends the account's walk.
        "W22_a_narrowed_read_between_steps_keeps_the_walk",
        [
            _walk_step_row(),
            _job_row(
                "done",
                progress=_applied([]),
                fill_strategy_ids=["00000000-0000-4000-8000-000000000001"],
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_YESTERDAY,
            ),
        ],
        "enqueued",
    ),
    (
        # No fills_apply row at all: a FRESH read, which the spend guard also bounds.
        "W16_a_fresh_read_is_also_held_by_the_spend_guard",
        [
            _job_row(
                "done",
                mode="preflight",
                created_at=CREATED_1_DAY,
                updated_at=UPDATED_TODAY,
            )
        ],
        "cooldown",
    ),
]

# A stored result block that is not exactly the shape the job writes is NO cursor, and no cursor
# means the 14-day cooldown holds (T-272-04).
MALFORMED_PROGRESS: list[tuple[str, dict[str, Any] | None]] = [
    ("member_progress_missing", None),
    ("info_not_a_mapping", {"info": "applied"}),
    ("over_cap_quarters_not_a_list", {"info": {"outcome": "applied", "over_cap_quarters": "2025-Q3"}}),
    ("tag_not_in_the_YYYY_Qn_form", _applied(["2025Q3"])),
    ("tag_with_a_quarter_outside_Q1_to_Q4", _applied(["2025-Q5"])),
    ("outcome_read_complete", _applied(["2025-Q3"], outcome="read_complete")),
    ("outcome_nothing_to_read", _applied(["2025-Q3"], outcome="nothing_to_read")),
]


class TestWalk:
    @pytest.mark.parametrize(
        ("jobs", "verdict"),
        [pytest.param(jobs, verdict, id=case_id) for case_id, jobs, verdict in WALK_CASES],
    )
    async def test_walk_and_spend_guard(
        self, clock: Any, jobs: list[dict[str, Any]], verdict: str
    ) -> None:
        world = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)], jobs=jobs)
        assert await _call(world) == verdict
        assert world.archive_enqueues() == ([ARCHIVE_ENQUEUE] if verdict == "enqueued" else [])

    @pytest.mark.parametrize(
        ("jobs", "verdict"),
        [
            pytest.param([_walk_step_row()], "enqueued", id="a_due_walk_step_goes_ahead"),
            pytest.param(
                [_job_row("done", progress=_applied([]), updated_at=UPDATED_YESTERDAY)],
                "fills_reach_anchor",
                id="a_finished_walk_is_answered_by_the_fill",
            ),
            pytest.param([], "fills_reach_anchor", id="no_walk_is_answered_by_the_fill"),
            pytest.param(
                [_job_row("done", progress=_applied(["2025-Q3"]), updated_at=UPDATED_TODAY)],
                "cooldown",
                id="a_walk_step_held_by_the_spend_guard_still_holds",
            ),
        ],
    )
    async def test_WR03_a_due_walk_step_outranks_fills_reaching_the_anchor(
        self, clock: Any, jobs: list[dict[str, Any]], verdict: str
    ) -> None:
        """Why this matters: an operator's ``quarters`` override that stores a fill within two days of
        the anchor made every later sync of the strategy answer ``fills_reach_anchor`` BEFORE the
        walk check, so the older quarters a walk still had to read were never chained again (the gap
        was permanent for a one-strategy account). The walk is account-wide: a due step goes ahead
        whatever the earliest fill says; with no walk pending the fill still answers."""
        world = _World(fills=[_fill_row(FILL_1_DAY_AFTER_ANCHOR)], jobs=jobs)
        assert await _call(world) == verdict
        assert world.archive_enqueues() == ([ARCHIVE_ENQUEUE] if verdict == "enqueued" else [])

    @pytest.mark.parametrize(
        "progress",
        [pytest.param(progress, id=f"W7_malformed_result_block_fails_closed[{name}]")
         for name, progress in MALFORMED_PROGRESS],
    )
    async def test_W7_malformed_result_block_fails_closed(
        self, clock: Any, progress: dict[str, Any] | None
    ) -> None:
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=[_job_row("done", progress=progress, updated_at=UPDATED_YESTERDAY)],
        )
        assert await _call(world) == "cooldown"
        assert world.archive_enqueues() == []

    async def test_SFH_R2_F1_a_hold_on_an_unreadable_cursor_is_logged_by_reason(
        self, clock: Any, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Why this matters: the chain holds on a cursor it cannot read, exactly as it holds a healthy
        ``walk_not_due`` cooldown, and logged nothing, so the runbook's "read the stop's reason in the
        worker log" had no line to read. The warning carries the strategy id and a closed reason token
        and nothing from the stored row."""
        progress = {"info": {"outcome": "applied", "over_cap_quarters": "row-content-marker"}}
        world = _World(
            fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)],
            jobs=[_job_row("done", progress=progress, updated_at=UPDATED_YESTERDAY)],
        )
        caplog.set_level(logging.WARNING)

        assert await _call(world) == "cooldown"

        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert any(STRATEGY_ID in m and "walk_cursor_unreadable" in m for m in warnings), warnings
        assert "row-content-marker" not in caplog.text

    @pytest.mark.parametrize(
        ("name", "progress", "unreadable"),
        [
            pytest.param(name, progress, name not in {"outcome_read_complete", "outcome_nothing_to_read"},
                         id=f"SFH-M3_{name}")
            for name, progress in MALFORMED_PROGRESS
        ],
    )
    def test_SFH_M3_unreadable_is_not_absent(
        self, name: str, progress: dict[str, Any] | None, unreadable: bool
    ) -> None:
        """Why this matters: ``walk_cursor`` used to answer None for BOTH "no cursor" and "a cursor I
        cannot read". The chain holds on either, but the job read None as ``fresh`` and spent applies
        re-reading the newest four quarters over a walk that may still be pending. A block that is not
        the shape the job writes must raise; only a legitimate answer (a non-applied outcome, an empty
        ``over_cap_quarters``) is None."""
        row = _job_row("done", progress=progress, updated_at=UPDATED_YESTERDAY)
        if unreadable:
            with pytest.raises(chain_module.WalkCursorUnreadable):
                chain_module.walk_cursor([row])
        else:
            assert chain_module.walk_cursor([row]) is None
        assert chain_module.walk_cursor([_job_row("done", progress=_applied([]))]) is None

    def test_SFH_M3_an_unparseable_created_at_is_unreadable(self) -> None:
        row = _job_row("done", progress=_applied(["2025-Q3"]), created_at="not-an-instant")
        with pytest.raises(chain_module.WalkCursorUnreadable):
            chain_module.walk_cursor([row])

    def test_walk_remaining_parses_the_job_tag_form(self) -> None:
        """Why this matters: the cursor is the job's own ``over_cap_quarters`` text, so the chain's
        parser must read back exactly what ``okx_archive_job._quarter_tag`` writes. Were the job's
        tag form to change, every walk would read as no cursor and silently stop."""
        from services import okx_archive_job

        tag = okx_archive_job._quarter_tag(2025, "Q3")
        row = _job_row("done", progress=_applied([tag, okx_archive_job._quarter_tag(2025, "Q4")]))
        assert chain_module.walk_remaining(row) == ((2025, "Q3"), (2025, "Q4"))


class TestConnectedRuleBinding:
    def test_the_chain_connected_rule_binds_the_job_rule(self) -> None:
        """Why this matters: the chain cannot import the job modules (they import it), so its
        notion of a connected key is a copy. If the job's rule changed and the copy did not, the
        chain would name a key the job refuses, and the chained read would stop at its own key check
        every day."""
        from services import okx_archive_job

        for is_active, disconnected_at, sync_status in itertools.product(
            (True, False, None), (None, "2026-11-01T00:00:00+00:00"), ("idle", "revoked")
        ):
            row = {
                "is_active": is_active,
                "disconnected_at": disconnected_at,
                "sync_status": sync_status,
            }
            assert chain_module._key_reads_connected(row) == okx_archive_job._key_is_connected(row), row
        assert chain_module._key_reads_connected({}) == okx_archive_job._key_is_connected({})


class TestWindowDeferral:
    async def test_chain_window_run_at(self, clock: Any) -> None:
        clock(WINDOW_NOW_MS)
        deferred = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)])
        assert await _call(deferred) == "enqueued"
        assert deferred.archive_enqueues() == [{**ARCHIVE_ENQUEUE, "p_run_at": EXPECTED_RUN_AT}]

        clock(NOW_MS)
        immediate = _World(fills=[_fill_row(FILL_3_DAYS_AFTER_ANCHOR)])
        assert await _call(immediate) == "enqueued"
        assert "p_run_at" not in immediate.archive_enqueues()[0]


class TestSeamGating:
    async def test_seam_runs_on_empty_clean_read(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Control for the skip arms below: the plain clean run, whose fills read is EMPTY, does
        # reach the chain and enqueue, so a skip arm cannot pass by never reaching the seam.
        spy = _spy(monkeypatch, wraps=chain_okx_archive_fills)
        world = _World()
        await _run_handler(world)
        spy.assert_awaited_once()
        assert world.archive_enqueues() == [ARCHIVE_ENQUEUE]

    async def test_seam_skips_non_okx(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        spy = _spy(monkeypatch)
        await _run_handler(_World(), exchange="bybit")
        spy.assert_not_awaited()

    async def test_seam_skips_ingestion_off(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        spy = _spy(monkeypatch)
        await _run_handler(_World(), ingestion=False)
        spy.assert_not_awaited()

    async def test_seam_skips_failed_fills_read(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # A raised fills fetch sets `phase2_failed`: the stored fills are not a clean answer, so
        # the archive reconcile must not run against them.
        spy = _spy(monkeypatch)
        result = await _run_handler(_World(), raw_error=RuntimeError("fills fetch down"))
        assert result.outcome == DispatchOutcome.DONE
        spy.assert_not_awaited()

    async def test_seam_skips_truncated_fills_read(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        spy = _spy(monkeypatch)
        await _run_handler(_World(), fills_flags={"sync_truncated_okx": True})
        spy.assert_not_awaited()

    async def test_seam_runs_on_refused_daily_read(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # The three PROD OKX strategies' daily read is refused on every sync today
        # (`daily_pnl_non_usd_okx`) while their fills read is clean. The archive reconcile depends
        # on the stored fills, not the daily rows, so the refusal must not block the chain.
        spy = _spy(monkeypatch, wraps=chain_okx_archive_fills)
        world = _World()
        daily = [{"timestamp": "2026-11-26T00:00:00+00:00", "symbol": "BTC-USDT-SWAP"}] * 2
        await _run_handler(
            world, daily_flags={"daily_pnl_non_usd_okx": True}, daily_trades=daily
        )
        # Premise: the daily store really was refused (a store would have called sync_trades).
        assert [n for n, _p in world.rpcs if n == "sync_trades"] == []
        spy.assert_awaited_once()
        assert world.archive_enqueues() == [ARCHIVE_ENQUEUE]


class TestSeamIsolation:
    async def test_chain_exception_leaves_outcome_done(
        self,
        clock: Any,
        monkeypatch: pytest.MonkeyPatch,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        daily = [{"timestamp": "2026-11-26T00:00:00+00:00", "symbol": "BTC-USDT-SWAP"}] * 2
        with monkeypatch.context() as patched:
            patched.setattr(chain_module, "chain_okx_archive_fills", AsyncMock())
            baseline = await _run_handler(_World(), daily_trades=daily)

        spy = _spy(monkeypatch, side_effect=RuntimeError("chain read down"))
        with caplog.at_level(logging.ERROR):
            result = await _run_handler(_World(), daily_trades=daily)

        spy.assert_awaited_once()  # the seam was reached, so the DONE below is the isolation
        assert result.outcome == DispatchOutcome.DONE
        assert result.trade_count == baseline.trade_count == 2
        assert any(
            STRATEGY_ID in r.getMessage() and "chain failed" in r.getMessage()
            for r in caplog.records
        )

    async def test_chain_timeout_leaves_outcome_done(
        self, clock: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        async def _hang(_fn: Any) -> Any:
            await asyncio.sleep(30)

        monkeypatch.setattr(chain_module, "CHAIN_TIMEOUT_S", 0.05)
        monkeypatch.setattr(chain_module, "db_read_with_retry", _hang)
        daily = [{"timestamp": "2026-11-26T00:00:00+00:00", "symbol": "BTC-USDT-SWAP"}] * 2
        world = _World()
        result = await _run_handler(world, daily_trades=daily)
        assert result.outcome == DispatchOutcome.DONE
        assert result.trade_count == 2
        assert world.archive_enqueues() == []


class TestTopology:
    def test_topology_pins_unchanged(self) -> None:
        # The chain is a cross-target re-entry, not a parented follow-on: the reaper ceiling
        # and the follow-on topology must not learn the kind.
        assert "okx_archive_rebuild" not in JOB_CHAIN_FOLLOW_ON
        assert all("okx_archive_rebuild" not in tail for tail in JOB_CHAIN_FOLLOW_ON.values())
        assert len(TIMEOUT_PER_KIND) == 14
