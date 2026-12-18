# Phase 286: WRITERS - Pattern Map

**Mapped:** 2026-12-14
**Files analyzed:** 14 classification rows (the TS pinning tests and the 5 flag-census files are grouped into rows)
**Analogs found:** 14 / 14 rows (13 exact or role-match, 1 partial: the cross-language allowlist pin). Four sub-pieces inside those rows have no analog; see "No Analog Found".

All analog paths below are git-tracked (verified with `git ls-files`: 20 Python paths and 16 TS paths named here all print as tracked). The deleted-runner analog is a git blob, `git show b196de6c8~1:analytics-service/services/analytics_runner.py`; its line numbers below are from that blob (2684 lines). Every other line number is at worktree HEAD `f631dbb2b`, in `analytics-service/services/analytics_runner.py` unless a path says otherwise. The RESEARCH line numbers for the deleted blob (~1208-2000) are slightly off; use the ones here.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `analytics-service/services/analytics_runner.py` (add `_compute_trade_panels`, `_project_trade_metrics`, `_usd_grid_to_quantity_grid`, `_delete_panel_series`, `TradePanelsResult`, `DataQualityFlags.trade_pnl_unit_unverified`, `import os`; wire into `run_csv_strategy_analytics`) | service (compute + write side-output) | batch / CRUD (reads -> transform -> RPC upsert + delete + column payload) | deleted `run_strategy_analytics` writer section (blob `b196de6c8~1`, lines 1414-2021) for the compute; current `run_csv_strategy_analytics` lines 2601-2724 for the write ordering | role-match (restore, with 7 named deltas) |
| series delete for `exposure_series` / `turnover_series` (inside the same file) | service helper | CRUD (delete) | `persist_basis_series(result=None)` in `analytics-service/services/basis_series.py:418-426`, called by `_heal_delete_cash_series` (`analytics_runner.py:3013-3016`) | exact idiom, cannot be reused directly (basis kinds only) |
| unshared-key probe (inside the same file) | service helper | request-response (read) | `_read_strategy_members` + `db_read_with_retry` (`analytics_runner.py:1667-1694`) and `compute_exposure_metrics._fetch_siblings` (`position_reconstruction.py:1770-1783`) | exact + deliberate inversion (fail closed, not open) |
| `analytics-service/tests/test_trade_panels_writer.py` (new) | test | request-response over `FakeDb` | `tests/test_paginate_277_07.py` (`_Db`, `_run`, `rpc_calls`) + `tests/test_csv_analytics_runner.py` (`_make_recording_supabase_mock`, `_make_metrics_result`) | role-match |
| `analytics-service/tests/test_csv_analytics_runner.py` (modify: NULL pin becomes the CSV-class arm) | test | request-response | itself, lines 128-160 | exact |
| the 15 exact-equality `data_quality_flags == {...}` sites in 5 files | test | request-response | `tests/test_csv_analytics_runner.py:148-152` | exact (census, edit only where the run changes) |
| `analytics-service/tests/test_job_worker_sync_funding.py:596-606` (docstring edit only) | test | n/a | itself | exact |
| cross-language allowlist pin (inside `test_trade_panels_writer.py`) | test | file-I/O (parse a TS const) | `tests/_scan_helpers.py:_repo_root` + `src/__tests__/metrics-parity.test.ts:134-137` | partial |
| `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx` (subtitle, caption, approximation note) | component | request-response (render) | itself, lines 212-217 and 340-358 | exact |
| `src/lib/factsheet/panel-series.ts` (`TURNOVER_WHY.legacy_rows`, header comment, `turnoverApproximationOf`) | utility | transform | itself, lines 1-17, 101-105, 150-153 | exact |
| `src/lib/factsheet/types.ts` (`TurnoverPoint` comment, `PanelSeries.turnoverApproximation`) | model | n/a | itself, lines 722, 744-755 | exact |
| `src/lib/factsheet/viewer-aum.ts` (comment at :51) | utility | transform | itself | exact |
| TS pins: `ExposureAndGreeksPanel.test.tsx`, `panel-series.test.ts`, `viewer-aum.test.ts`, `fetch-and-build-payload.panels.test.ts`, `page.aum-gate.test.tsx` | test | n/a | themselves | exact |
| `.planning/phases/283-*/283-UI-SPEC.md` (copy table rows 252, 253, 319, 321, 326, 327) | doc | n/a | itself | planning artifact, not a ship-branch file |

## Pattern Assignments

### `analytics-service/services/analytics_runner.py` (service, batch/CRUD)

**Analog A (compute): the deleted writer, blob `b196de6c8~1`, lines 1414-1706.** Copy the helper call order verbatim, then apply the deltas listed under "Required deltas".

**Imports it needs.** Current imports (`analytics_runner.py:22-72`) have `asyncio, logging, math, re` and NO `os`. Add `import os` (the `TRADE_MIX_HAS_MAKER_TAKER` gate). `services.db` already imports `PaginatedSelectTruncated, db_execute, db_read_with_retry, get_supabase, paginated_select` (:39-45); add `rows` to that list (the old writer used `rows(pos_result)`; `position_reconstruction.py:29` shows `from services.db import db_execute, paginated_select, rows`). Function-local import idiom for the helpers (old blob :1419-1425; the file already avoids a cycle this way, `from services.position_reconstruction import _normalize_side` is the only top-level import from it, :72):

```python
from services.position_reconstruction import (
    ExposureMetrics,
    PositionTradeMetrics,
    reconstruct_positions,
    compute_exposure_metrics,
    compute_turnover_series_with_flags,
)
```

**Core compute pattern, reconstruction + snapshots as two separate failure surfaces** (old blob :1443-1485). Keep the stable enum code, never `str(exc)`, in anything that reaches a flag:

```python
try:
    trade_metrics_from_positions = (
        await reconstruct_positions(strategy_id, supabase) or {}
    )
    exposure_metrics = (
        await compute_exposure_metrics(strategy_id, supabase) or {}
    )
except Exception as exc:  # noqa: BLE001
    logger.warning("Position reconstruction failed for %s: %s", strategy_id, str(exc))
    # Audit 2026-05-07 G12.G.10: store a stable enum code in the
    # data_quality_flags blob (which leaks to allocators via PostgREST)
    position_reconstruction_error = "RECONSTRUCTION_FAILED"

try:
    (positions_by_date, prices_by_date, nav_by_date) = await _load_position_time_series(strategy_id, supabase)
except PaginatedSelectTruncated:
    raise            # audit #52 fail-loud contract
except Exception as exc:  # noqa: BLE001
    position_snapshots_error = "SNAPSHOTS_LOAD_FAILED"
```

**Fills read** (old blob :1506-1536). `trades` has `cost` and `is_maker`, no `notional_usd`/`filled_at`, so the projection is required:

```python
raw_fills = await db_execute(
    lambda: paginated_select(
        supabase.table("trades")
        .select("side, cost, is_maker, timestamp")
        .eq("strategy_id", strategy_id)
        .eq("is_fill", True),
        order_by=(("timestamp", False), ("id", False)),
        truncation_hint=f"trades fills strategy_id={strategy_id}",
    )
)
fills_data = [
    {**row, "notional_usd": abs(float(row.get("cost") or 0.0)), "filled_at": row.get("timestamp")}
    for row in raw_fills
]
# except PaginatedSelectTruncated: raise
# except Exception: fills_fetch_error = "FILLS_FETCH_FAILED"
```

**Volume / derived / trade mix / merge** (old blob :1540-1546, 1591-1595, 1623-1650):

```python
volume_metrics = _compute_volume_metrics(fills_data) if fills_data else {}
volume_aggregator = _compute_volume_aggregator(fills_data) if fills_data else {}
derived = _compute_derived_trade_metrics(volume_metrics, trade_metrics_from_positions)
env_flag = os.getenv("TRADE_MIX_HAS_MAKER_TAKER", "false").lower() == "true"
has_maker_taker = env_flag and _has_maker_taker_coverage(fills_data)
trade_mix = _compute_trade_mix(fills_data, has_maker_taker=has_maker_taker)
merged_trade_metrics = {
    **(trade_metrics_from_positions or {}),
    **volume_metrics, **position_side_pcts, **volume_aggregator, **derived,
    "trade_mix": trade_mix,
}
merged_trade_metrics.pop("realized_pnl_per_trade", None)   # H-0737, per-trade P&L never persisted
```

**Turnover + exposure series pop** (old blob :1658-1660, 1692-1706). The old code appended both to `metrics_result.sibling_kinds`; do NOT do that now (it writes after the flip):

```python
turnover_series, turnover_flags = compute_turnover_series_with_flags(
    positions_by_date, prices_by_date, nav_by_date
)
exposure_series_payload = (
    exposure_metrics.pop("exposure_series", None) if isinstance(exposure_metrics, dict) else None
)
```

**Column payload at the old flip** (old blob :1960-1962). The `volume_metrics` column took the AGGREGATOR, not `_compute_volume_metrics` (CONTEXT: "keeps the legacy aggregator shape"):

```python
"trade_metrics": merged_trade_metrics,
"volume_metrics": volume_aggregator,
"exposure_metrics": exposure_metrics,
```

**Flag stamping idiom, stable enum codes only** (old blob :1731-1771, shown for the keys and values to reuse; the keys exist in `DataQualityFlags` at `analytics_runner.py:144-155`, `345-346`, `361-368`):

```python
data_quality_flags["position_reconstruction_failed"] = True
data_quality_flags["position_reconstruction_error"] = position_reconstruction_error   # "RECONSTRUCTION_FAILED"
data_quality_flags["position_snapshots_unavailable"] = True
data_quality_flags["position_snapshots_error"] = position_snapshots_error             # "SNAPSHOTS_LOAD_FAILED"
data_quality_flags["fills_fetch_failed"] = True
data_quality_flags["fills_fetch_error"] = fills_fetch_error                           # "FILLS_FETCH_FAILED"
data_quality_flags["position_side_volume_failed"] = True                              # "POSITION_SIDE_VOLUME_FAILED"
data_quality_flags["trade_mix_approximation"] = True
data_quality_flags["fills_missing_is_maker_pct"] = round(fills_missing_is_maker_pct, 4)
```

Producer-flag lift (old blob :1864-1885): `_merge_into_top_level_flags(top_level_flags, inner_position_flags)` and the same for `turnover_flags`. `_merge_into_top_level_flags` is at `analytics_runner.py:422-461` and delegates to `merge_dq_flags`. Per RESEARCH Pitfall 7, do NOT lift `exposure_metrics_no_snapshots` / `exposure_metrics_apikey_lookup_failed`; log them.

**Required deltas from the deleted writer (planner: each is a plan task, not an option):**

1. Drop the whole `account_balance` block (old blob :1270-1360) and `no_linked_api_key` / `account_balance_*` flag stamps (old :1783-1793). Nothing consumes them once the 283 note is reworded; the read touches `api_keys.account_balance_usdt`.
2. Compute everything inside ONE try; the first non-truncation exception discards every partial value (store nothing, Q2). The old code degraded each part independently and kept partials; do not copy that.
3. Page the `positions` read (old blob :1558-1563 used a bare `.execute()`, capped at 1000 rows, which Phase 277 forbids). Use `paginated_select(... .select("side, opened_at, closed_at").eq("strategy_id", strategy_id), order_by=(("opened_at", False), ("id", False)), truncation_hint=...)`.
4. Convert the USD grid to a base-quantity grid before `compute_turnover_series_with_flags` (CONTEXT plan-time decision 1; RESEARCH Finding 1). `_load_position_time_series` returns signed `size_usd`; the helper multiplies by `mark_price` again. Skeleton from RESEARCH Pattern 2: `qty = usd / px[s]` for each symbol-day with a positive finite mark; keep `nav_by_date` (peak gross USD) unchanged. Map `{date, turnover}` to `{date, value}` and drop `turnover is None` entries.
5. Project `merged_trade_metrics` through an explicit allowlist (the old code wrote everything). Off-list keys measured: `capital_weighted_roi`, nested `data_quality_flags`, `turnover_timestamp_coverage`. Lift the nested flags to the top level instead of nesting.
6. Native/switched unit: `if _native_unit is not None or _unit_switch is not None:` null `expectancy`, `avg_winning_trade`, `avg_losing_trade` AND the dollar volume keys (`total_volume_usd`, `gross_volume_usd`, `mean_trade_size_usd`, `mean_daily_turnover_usd`, `mean_monthly_turnover_usd`; CONTEXT plan-time decision, which overrides RESEARCH OQ6), stamp `trade_pnl_unit_unverified = True` (declare it in `DataQualityFlags`). `_native_unit` is set at `analytics_runner.py:2250`; `_unit_switch` at :2448.
7. Series are written BEFORE the flip, as a separate RPC, not via `metrics_result.sibling_kinds`.
8. **Empty means NULL, not `{}` and not a zero blob.** The copied merge (old blob :1623-1630) always yields a dict carrying `trade_mix`, so a strategy with no fills would store a zero-count blob and the panel would say "No trades are recorded" (`TradesAndPositionsPanel.tsx`, `total_positions === 0`). When `fills_data` is empty and reconstruction yields no positions, `trade_metrics` and `volume_metrics` are NULL. (The old code's `volume_aggregator` is `{}` on empty fills, old :1541-1543; NULL it.)
9. **What the `exposure_metrics` column gets.** `compute_exposure_metrics` returns `{"data_quality_flags": {...}}` and nothing else on the no-snapshots arm (`position_reconstruction.py:1837-1844`, symbol `exposure_metrics_no_snapshots`) and on the shared-key arm (:1783-1805), and nests `data_quality_flags` inside the aggregates on truncation (:1900-1903). The old writer popped only `exposure_series` and stored the rest (old blob :1692-1696, :1962). New rule for the plan: pop `exposure_series` AND `data_quality_flags` (lift the flags out, log the informational ones); if no aggregate key (`mean_gross_exposure` etc.) remains, the column is NULL, never a flags-only dict.
10. **Native/switched unit also nulls the `volume_metrics` COLUMN dollar keys.** The column holds the legacy aggregator (`gross_volume_usd`, `mean_trade_size_usd`, `mean_daily_turnover_usd`, `mean_monthly_turnover_usd`), the same dollar keys delta 6 nulls inside `trade_metrics`; null them in both places or the unverified unit leaks through the sibling column.
11. **The two-surface excerpt above is the COMPUTE shape only.** Each surface keeps its own enum code so the log and the failure flag name the cause, but ANY failure in either surface (reconstruction, snapshots, fills, positions read, series upsert) discards every partial value: columns NULL, both series kinds deleted, flags stamped, scalars still flip. This contradicts the old writer, which kept partials per section; delta 2 governs. Do not copy the per-section `data_quality_flags = data_quality_flags or {}` partial-degradation blocks (old blob :1760-1782) as if they were independent.

**Analog B (write ordering): current `run_csv_strategy_analytics`.**

*Insertion point* is after `csv_status` and the `insufficient_window` / `headline_since` lifts (`analytics_runner.py:2524-2538`, flags final, `_warned` decided) and before `def _mark_complete()` (:2601). The writer must never touch `_warned` / `csv_status` (the 8 exact-string `"complete"` consumers; see the comment at old blob :1887-1910).

*The payload stays a DICT LITERAL* (the two AST censuses `tests/test_computing_started_at_stamp.py` and `tests/test_computation_error_provenance_census.py` read a payload only when it is a literal). Replace only the three values (:2639-2641):

```python
                    "data_quality_flags": data_quality_flags,
                    "trade_metrics": None,    # CSV has no fills
                    "volume_metrics": None,
                    "exposure_metrics": None,
```

with the writer result's three fields (still literal keys in the literal). Do not build the payload through a helper call.

*Series before the flip.* The existing cash-series persist is the template (:2668-2680):

```python
def _persist_cash_series() -> None:
    persist_basis_series(
        supabase, strategy_id, basis="cash_settlement", result=metrics_result,
    )
await db_execute(_persist_cash_series)

await db_execute(_mark_complete)
```

Add the panel-series write between `_persist_cash_series` and `_mark_complete` (RESEARCH Pattern 3, code example at RESEARCH lines 411-421): one `upsert_strategy_analytics_series_batch` RPC with only the kinds that have points, one delete for the kinds that do not. A failed UPSERT is a writer failure (store nothing: delete both, NULL the columns, flag `sibling_kinds_failed` + `sibling_kinds_error = "SIBLING_BATCH_UPSERT_FAILED"`); a failed DELETE propagates to the catch-all (CONTEXT plan-time decision 5, deliberately fail-loud).

*Do NOT copy the post-flip sibling block* (:2682-2724). It is the existing guarded-upsert shape (try/except, `existing["sibling_kinds_failed"] = True`, flag-only upsert), but it runs AFTER `_mark_complete`, so it is the wrong order for the new kinds. Keep it untouched for the basis kinds.

**Analog C (series delete idiom), `analytics-service/services/basis_series.py:418-426`:**

```python
    if result is None:
        (
            supabase.table("strategy_analytics_series")
            .delete()
            .eq("strategy_id", strategy_id)
            .eq("kind", kind)
            .execute()
        )
        return
```

and its caller (`analytics_runner.py:3013-3016`):

```python
def _heal_delete_cash_series() -> None:
    persist_basis_series(supabase, strategy_id, basis="cash_settlement", result=None)
```

`persist_basis_series` raises `ValueError` for any basis outside `_KIND_BY_BASIS` (`basis_series.py:411-415`; the delete arm is :418-426), so it cannot delete `exposure_series` / `turnover_series`. Use a direct service-role delete in the same shape, wrapped in a nested `def` run through `await db_execute(...)`:

```python
def _delete_panel_series() -> None:
    (
        supabase.table("strategy_analytics_series")
        .delete()
        .eq("strategy_id", strategy_id)
        .in_("kind", ["exposure_series", "turnover_series"])
        .execute()
    )
```

Test-mock consequence (see the test section): the existing recorder `_make_recording_supabase_mock` (`tests/test_csv_analytics_runner.py:2518-2533`) records only `.eq(...)` filters on the delete chain, so an `.in_` filter is not captured. Either extend the recorder with an `in_` side effect, or delete per kind with two `.eq("kind", k)` calls (the existing shape, recordable as-is). The planner picks one; per-kind `.eq` keeps `persist_basis_series` parity and needs no recorder change.

**Analog D (unshared-key probe), fail CLOSED.** The retry-wrapped read idiom is `analytics_runner.py:1667-1694`:

```python
def _read_strategy_members() -> Any:
    return (
        supabase.table("strategy_keys").select("id").eq("strategy_id", strategy_id).limit(1).execute()
    )
try:
    _members_res = await db_read_with_retry(_read_strategy_members)
except Exception as exc:
    logger.error("csv analytics: strategy_keys membership read failed for %s (%s)", strategy_id, type(exc).__name__)
    raise CsvMembershipReadUnavailable() from exc
_members = getattr(_members_res, "data", None)
if not isinstance(_members, list):
    raise CsvMembershipReadUnavailable()
```

and the sibling query it must mirror is `position_reconstruction.py:1770-1783` (`_fetch_siblings`: `supabase.table("strategies").select("id").eq("api_key_id", api_key_id)`; `len(sib_rows) > 1` at :1783 means shared). The inversion that is the whole point of Finding 4: that function logs a lookup failure and publishes anyway (fail-open, the `except` arm at :1805-1809, which logs `shared-key check failed` and stamps no flag; the intent is stated at :1738). The writer's probe must treat an exception or a non-list payload as a WRITER FAILURE (store nothing), never as "assume unshared". Use `.limit(2)`.

*Strategy row already in scope* (`analytics_runner.py:1625-1656`): `_strategy_row`, `_is_broker_sourced = bool(isinstance(_strategy_row, dict) and _strategy_row.get("api_key_id"))`, `_is_csv_upload`. The probe key is `_strategy_row["api_key_id"]`. Shared-key arm stamps `exposure_metrics_skipped_shared_api_key` and `exposure_series_skipped_shared_api_key` (already declared, `analytics_runner.py:361-368`).

**Dark-path constraints for the new text** (`tests/test_dark_path_deleted.py:47-86`, `tests/_scan_helpers.py:_is_pure_comment` = line whose stripped text starts with `#`). Docstrings and trailing inline comments count. Do not write `run_strategy_analytics`, `run_compute_analytics_job`, the quoted `"compute_analytics"`, or `BROKER_DAILIES_VIA_FUNDING` anywhere under `services/`, `routers/`, `scripts/`, `main*.py`. The old blob's comments name them (e.g. old :1665-1677, "dark in prod behind BROKER_DAILIES_VIA_FUNDING"); do NOT copy those comment blocks. Say "the retired trades-based runner".

**mypy strict.** `DataQualityFlags` is a `TypedDict`; every literal key must be declared (`trade_pnl_unit_unverified: bool`). A variable-key write needs `# type: ignore[literal-required]` (`analytics_runner.py` already does this for `_guard_key` loops; old blob :1840).

---

### `analytics-service/tests/test_trade_panels_writer.py` (new, test)

**Analog 1: `tests/test_paginate_277_07.py:21-77` for driving the REAL helpers against `FakeDb` at `max_rows = 1000`, with an RPC recorder.**

```python
from tests.fake_postgrest import FakeDb, FakeQuery
POSTGREST_MAX_ROWS = 1000

class _WriteQuery(FakeQuery):
    def insert(self, payload: Any, **_k: Any) -> "_WriteQuery":
        self._db.writes.append(("insert", self._name, payload))
        return self
    def single(self) -> "_WriteQuery":
        return self.maybe_single()
    def order(self, col: str, desc: bool = False) -> "_WriteQuery":
        self._db.order_log.append((self._name, col, desc))
        super().order(col, desc=desc)
        return self

class _Db(FakeDb):
    def __init__(self, tables):
        super().__init__(tables)
        self.max_rows = POSTGREST_MAX_ROWS
        self.writes = []; self.order_log = []; self.rpc_calls = []
    def table(self, name): return _WriteQuery(self, name)
    def rpc(self, name, payload=None):
        self.rpc_calls.append((name, payload))
        return MagicMock(execute=MagicMock(return_value=MagicMock(data=None)))

async def _run(fn):            # "db_execute without the thread pool"
    return fn()
```

Gap the new file must fill: `FakeQuery` (`tests/fake_postgrest.py`) has `select`, `eq`, `in_`, `order`, `limit`, `range`, `maybe_single`, `execute`, but NO `delete` / `upsert`. The writer's delete and the `strategy_analytics` upsert need a `_WriteQuery` subclass that records `delete()` (with its `eq` / `in_` filters) and `upsert()`; add them in the new test file, not in the shared `fake_postgrest.py` (shared by 9+ files).

Patch seam to use for the helper modules (as in the analog): `patch("services.position_reconstruction.db_execute", side_effect=_run)`. For the runner's own reads, patch `services.analytics_runner.db_execute` the way `tests/test_analytics_runner.py:1869-1874` does (`async def _mock_db_execute(fn): return await asyncio.to_thread(fn)`), or the `_run` shim.

Fill and snapshot fixtures to copy: `_fill(...)` at `test_paginate_277_07.py:218-232` (fields `id, strategy_id, symbol, side, price, quantity, fee, timestamp, raw_data, is_fill, exchange`), the snapshot rows at :296-305 (`id, strategy_id, snapshot_date, symbol, side, size_usd`; add `mark_price`), and the single-call unpack in `_rebuilt_positions` (`test_paginate_277_07.py:234-237`, `(name, payload), = db.rpc_calls`, which only holds when exactly one RPC fired). `reconstruct_positions` writes via RPC `reconstruct_positions_atomic`, so `db.rpc_calls` will also contain that call: the order test filters by `name == "upsert_strategy_analytics_series_batch"`.

**Analog 2: `tests/test_csv_analytics_runner.py` for driving `run_csv_strategy_analytics` end to end.**

- Metrics stub that keeps the run off the real derive: `_make_metrics_result()` (:95-122, `MetricsResult(metrics_json={...}, sibling_kinds={}, headline_since=None)`), patched at `"services.basis_series.compute_all_metrics"`.
- Standard patch block (`test_csv_analytics_happy_path`, :138-143):

```python
with patch("services.analytics_runner.get_supabase", return_value=sb), \
     patch("services.analytics_runner.get_benchmark_returns",
           new=AsyncMock(return_value=(pd.Series([0.001] * 15), False))), \
     patch("services.basis_series.compute_all_metrics",
           return_value=_make_metrics_result()):
    result = await run_csv_strategy_analytics("test-strategy-uuid")
```

- Broker-sourced strategy row: `_make_broker_supabase_mock(daily_rows, api_key_id="key-123", existing_flags=...)` (:957-1021). It memoizes one mock per table name (`_tables` dict) so upsert history accumulates; every table other than `strategies`, `csv_daily_returns`, `strategy_analytics` is a bare `MagicMock` with an inert `upsert`. A bare `MagicMock` `trades` / `position_snapshots` table is NOT a usable fill source for the new writer; the writer-subject tests should use `_Db`-style `FakeDb` tables (or add `trades`, `position_snapshots`, `positions` branches to a local copy of the `_table` factory).
- Order recorder to copy for the series-before-flip arm: `_make_recording_supabase_mock(daily_rows, events=..., deletes=..., api_key_id=...)` (:2467-2550), with `_rpc` appending `"cash_series_persist"` and `_upsert` appending `"scalar_complete_upsert"`. The existing arm `test_cash_series_persists_before_complete_scalar_upsert` (:2553-2582) is the model for the new order arm (series RPC index < `_mark_complete` upsert index), and `test_terminal_failure_heals_cash_series_row` (:2585-2613) is the model for the delete arm (`deletes[0]["filters"].get("eq:kind")`, `eq:strategy_id`).
- Existing NULL pin (`test_csv_analytics_happy_path`, :156-158), keep valid as the CSV-class arm (`api_key_id: None`):

```python
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
```

**Analog 3 for loader-grid arms: `tests/test_analytics_runner.py:1670-1713` (`_make_paged_range`, `_make_paginated_order_mock`) and :1830-1887** (`test_nav_proxy_uses_rolling_max_gross_exposure`: snapshot rows with string `size_usd` / `mark_price`, NAV == 12000 for two days). Leave those ten loader tests untouched (the repair is at the writer, so they keep their `size_usd`-grid meaning).

**Mock-shape consequence for every keyed existing test (measure this first).** `_make_broker_supabase_mock` wires `strategies` for the existence probe only: `tbl.select.return_value.eq.return_value.single.return_value.execute` (`tests/test_csv_analytics_runner.py:982-991`). The writer's probe calls `.select("id").eq("api_key_id", k).limit(2).execute()`, which on that mock returns a bare `MagicMock` whose `.data` is not a list. Under the fail-closed rule (non-list payload or exception = writer failure) EVERY existing keyed test would take the failure arm: columns NULL (unchanged), but also a series delete and failure flags stamped into `data_quality_flags`, breaking the exact-equality asserts. Keyed `api_key_id` string literals in the 30 run_csv_strategy_analytics test files, measured with `grep -c 'api_key_id="\|"api_key_id": "'`: 46 occurrences in 10 files (`test_csv_analytics_runner.py` 18, `test_derive_broker_dailies_dualmode.py` 17, `test_analytics_runner.py` 2, `test_cash_basis_series_sc4.py` 2, `test_tradesync_legacy_merge.py` 2, and 1 each in `test_failed_status_logged.py`, `test_nav_marks_runner.py`, `test_okx_archive_derive_survival.py`, `test_okx_unit_switch_readers.py`, `test_wealth_returns_census.py`). Occurrences include mock constructors, not only runs, so the number of affected runs is lower; the plan's first task re-measures it. This is the reason the plan needs ONE shared seam stub (patch the writer entry, `_compute_trade_panels`, to the empty "ineligible" result) for every keyed test whose subject is not the writer, instead of editing each mock.

**Arms to write (CONTEXT "Decided autonomously", each RED on a neutered copy first, PROOF-01):** single-key API with fills; shared key; CSV; deleted-key broker; native unit; writer failure (store nothing, both kinds deleted); stale legacy rows deleted when no snapshots; truncation stays fail-loud; turnover units (constant 1-coin holding whose mark doubles gives `0.0`; a known USD delta over a known peak gives the exact fraction); series RPC before flip; scale (7k fills, 3k snapshots, generous ceiling). The neuter list is RESEARCH lines 523-524.

**Cross-language allowlist pin (inside this file).** No exact analog. Pieces to assemble:
- Locate the TS file with `from tests._scan_helpers import _repo_root` (`tests/_scan_helpers.py:47-60`, walks up to the ancestor holding both `src/` and `analytics-service/`).
- The TS list is `FROZEN_TRADE_METRICS_KEYS` in `src/lib/metrics-parity-helper.ts:97-143` (export on :97, members :98-142), a flat array of double-quoted strings with `//` comment lines between members. Parse by slicing from `export const FROZEN_TRADE_METRICS_KEYS` to the closing `];`, strip `//` lines, and `re.findall(r'"([a-z_]+)"', ...)`.
- TS-side twin already exists: `src/__tests__/metrics-parity.test.ts:134-137` asserts every key of the golden `trade_metrics` is in the list (`for (const key of Object.keys(tm)) expect(FROZEN_TRADE_METRICS_KEYS).toContain(key)`). That test cannot see the live producers (the fixtures predate `capital_weighted_roi`), which is exactly the gap the Python pin closes.
- Python side asserts `Python allowlist set == TS set`, and that the real-producer key union minus the declared drop set (`capital_weighted_roi`, `data_quality_flags`, `turnover_timestamp_coverage`, `realized_pnl_per_trade`) is a subset of it.

---

### Existing Python tests the writer can break (modify only where the census says)

- `tests/test_csv_analytics_runner.py`: the happy-path arm (`test_csv_analytics_happy_path`, :125-160) stays valid (keyless). Exact-equality `data_quality_flags == {...}` asserts, re-measured at HEAD with `grep -n 'data_quality_flags"\] == {\|data_quality_flags == {'`: 12 across 5 files by the `-n` pattern (`test_csv_analytics_runner.py` 4 at :152, :557, :2251, :2426; `test_derive_broker_dailies_dualmode.py` 5 at :442, :533, :1542, :1553, :1640; `test_computation_error_provenance_fallback.py:635`; `test_nav_marks_runner.py:226`; `test_pgrst204_recovery_fallback.py:225`). A looser `grep -c` over the same five files counted 14 (6 in `test_csv_analytics_runner.py`), and RESEARCH said 15; the difference is unexplained, so the plan's census task prints both counts and uses the larger as the checklist. The template assert, `test_csv_analytics_runner.py:152-155`:

```python
    assert payload["data_quality_flags"] == {
        "csv_source": True,
        "cumulative_method": "geometric",
    }
```

  Only a keyed (`api_key_id` set) test whose mock now yields real fills/snapshots, or whose writer stamps a flag, changes this dict. Keyless tests are byte-identical by design (writer not entered).
- 30 test files import `run_csv_strategy_analytics` (`grep -l run_csv_strategy_analytics tests/*.py`); give the ones whose subject is not the writer one shared stub of the seam rather than editing each (RESEARCH Pitfall 7).
- `tests/test_job_worker_sync_funding.py:596-606` docstring says `reconstruct_positions` has "no non-test caller"; this phase gives it one. Edit that sentence only; the test body's premise (no published number reads `funding_fees`) stays true.
- `tests/test_dark_path_deleted.py` and `tests/_scan_helpers.py`: unedited.
- `tests/fixtures/golden_252d_{input,expected}.json`, `tests/test_metrics_parity.py`, `tests/fixtures/regen_golden.py`: unchanged (the golden `positions_by_date` are base quantities, which is why the repair lives at the writer and not in `compute_turnover_series_with_flags`).

---

### TS copy sites (Q1 ruling: name peak gross exposure as the denominator)

All paths under `<repo>/`. Current text, to be edited by the plan; the apostrophes in `panel-series.ts` copy are U+2019 and a test pins that (`panel-series.test.ts`, "all seven sentences are distinct and use U+2019").

| Site | Line | Current text / shape |
|---|---|---|
| `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx` | 212-217 | `const TURNOVER_APPROXIMATION: Record<"account_balance_unavailable" \| "no_linked_api_key", string>` with the two "Approximate: turnover is measured against gross exposure because ..." sentences |
| same | 348 | `const approximation = payload.panelSeries?.turnoverApproximation ?? null;` |
| same | 349 | ``const caption = last ? `Latest ${formatCloseDay(last.date)}: ${pct(last.value, 1)} of NAV.` : "";`` |
| same | 353-356 | `<FigureHeader title={title} subtitle="Daily turnover as a percent of NAV." ...>` and `{last && approximation ? (<p className="text-micro italic text-text-muted">{TURNOVER_APPROXIMATION[approximation]}</p>) : null}` |
| `src/lib/factsheet/panel-series.ts` | 13-14 | header comment "percent of NAV as a decimal ... price-scaled" |
| same | 79 | comment "the price-scaled legacy row" (keep; still true of legacy rows) |
| same | 101-105 | `turnoverApproximationOf(flags)` reads `account_balance_unavailable` then `no_linked_api_key` |
| same | 135 | `turnoverApproximation: turnoverApproximationOf(flags),` in `buildPanelSeries` |
| same | 151-153 | `TURNOVER_WHY.legacy_rows`: "Turnover isn’t available for this strategy: the stored turnover figures are not on a percent-of-NAV scale, so they are not shown." |
| `src/lib/factsheet/types.ts` | 722 | `/** ... one day of the turnover series, a percent of NAV as a decimal. */` |
| same | 744-755 | `PanelSeries` doc "turnover is a percent of NAV" and `turnoverApproximation: "account_balance_unavailable" \| "no_linked_api_key" \| null;` |
| `src/lib/factsheet/viewer-aum.ts` | 51 | comment "turnover series (a percent of NAV) are not an AUM proxy" |

**Pinning tests that move with the copy** (verified by grep; line numbers at HEAD):

- `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx`: 377 (`turnoverApproximation: null` fixture), 455-470 (caption `"Latest Mar 12, 2026: 12.5% of NAV."` and the `no_linked_api_key` sentence), 473-480 (the `account_balance_unavailable` arm "reads its own sentence"), 483-492 (`turnoverApproximation: "no_linked_api_key"` fixture and the `not.toContain("Approximate:")` assert), 538-550 (`legacy_rows`, uses `TURNOVER_WHY.legacy_rows` so it follows the map), 558, 573, 617.
- `src/lib/factsheet/panel-series.test.ts`: 92 (legacy rows beside valid rows), 137-190 (turnover ladder), 192-202 (`describe("buildPanelSeries: turnoverApproximation reads the two data-quality flags, account balance first")`), 236-250 (`TURNOVER_WHY maps every cause`, `TURNOVER_LEGACY` constant defined earlier in the file; the distinct-sentences / U+2019 test is just below).
- `src/lib/factsheet/viewer-aum.test.ts`: 62 (`turnoverApproximation: "no_linked_api_key"` fixture), 118-122 ("turnover (a percent of NAV, a ratio) and its approximation flag are never touched").
- `src/lib/factsheet/fetch-and-build-payload.panels.test.ts`: 234 (`expect(payload!.panelSeries?.turnoverApproximation).toBeNull();`), 315-319 (legacy row -> `legacy_rows`).
- `src/app/factsheet/[id]/v2/page.aum-gate.test.tsx`: 87 (`turnoverApproximation: null` fixture); ~230 per RESEARCH, re-grep.
- `src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx`: grep for `turnover|Turnover|panelSeries|NAV` returned NO matches, so it carries no turnover string and needs no edit.

**LOCKED (CONTEXT plan-time decision, Approximation note; Q1 ruling), not an open choice:** the turnover subtitle and the approximation note are reworded to name peak gross exposure as the denominator, the note is shown whenever a turnover chart is drawn, and its copy no longer depends on `account_balance_unavailable` / `no_linked_api_key`. The caption and the `legacy_rows` sentence stop saying "percent of NAV" / "percent-of-NAV scale" for the same reason. The one remaining discretion is plumbing: whether `turnoverApproximationOf` (`panel-series.ts:101-105`), `PanelSeries.turnoverApproximation` (`types.ts:754`) and the flag-keyed `TURNOVER_APPROXIMATION` map (`ExposureAndGreeksPanel.tsx:212-217`) are deleted (the note becomes one unconditional sentence) or left as dead plumbing. Deleting them removes the fixtures at the pinned test sites above; leaving them means the note's text must still be unconditional, since the writer never sets those two flags again. If `PanelSeries` loses or gains a field, check the payload cache key literal `factsheet-v2-payload-v35` (`src/app/factsheet/[id]/v2/page.tsx:372`; pinned in `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx:156` and `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx` lines 348, 418, 439, 542): rewording client copy needs no bump, a non-optional new payload field does.

**Copy-table doc rows** (`.planning/phases/283-*/283-UI-SPEC.md`, lines 252, 253, 319, 321, 326, 327): planning artifact; a ship branch changes nothing under `.planning` (memory rule), so these are updated on `main` after the ship, not in the PR.

---

## Shared Patterns

### Stable enum codes in anon-readable flags
**Source:** old blob :1454-1459 (comment) and `analytics_runner.py:2707` (`existing["sibling_kinds_error"] = "SIBLING_BATCH_UPSERT_FAILED"`).
**Apply to:** every flag the writer stamps. Booleans, counts, dates, fixed enum strings only; never `str(exc)`, never a dollar amount (CONTEXT).

### `PaginatedSelectTruncated` stays fail-loud
**Source:** old blob :1473-1479 and :1524-1528; current catch arm `analytics_runner.py:2734-2748`.
**Apply to:** every read the writer makes. `except PaginatedSelectTruncated: raise` BEFORE `except Exception`. All reads are done before any write so a truncation aborts with nothing new written.

### Paged, totally-ordered reads
**Source:** `paginated_select(..., order_by=(...), truncation_hint=...)` as in `_load_position_time_series` (`_load_position_time_series` in `analytics_runner.py`, order `snapshot_date, symbol, side`) and the fills read (old blob :1506-1515, order `timestamp, id`).
**Apply to:** the new `positions` read (order `opened_at, id`). The shared-key probe is the only bounded read (`.limit(2)`).

### Write nothing partial (Q2)
**Source:** new, no analog. Template is `TradePanelsResult` frozen dataclass in RESEARCH Pattern 1. Compose results in memory in one try; writes happen outside it.

### Never touch `_warned` / `csv_status` from the writer
**Source:** `analytics_runner.py:2524-2538` (the `insufficient_window` / `headline_since` lifts are explicitly "AFTER csv_status and NOT touching `_warned`"). Same discipline for every writer flag.

### Cite by symbol
`analytics_runner.py` is edited by several phases. Plans should cite `_mark_complete`, `_persist_cash_series`, `_heal_delete_cash_series`, `_load_position_time_series`, not line numbers, in their action text.

## No Analog Found

| File / piece | Role | Data Flow | Reason |
|---|---|---|---|
| Python allowlist parse of a TS constant | test | file-I/O | No existing pytest reads `FROZEN_TRADE_METRICS_KEYS` or any TS const body; only `_repo_root()` and the TS-side `metrics-parity.test.ts:134-137` exist to assemble from |
| `FakeQuery.delete` / `.upsert` recorder | test fake | CRUD | `tests/fake_postgrest.py` implements reads only; per-file subclasses (`_WriteQuery`) add `insert`. A delete/upsert recorder must be added locally in the new test file |
| USD-grid to base-quantity-grid converter | utility | transform | No existing converter; `_load_position_time_series` returns signed USD, `compute_turnover_series_with_flags` expects base quantities (docstring: `delta * price`). The golden fixture feeds quantities, which is why nothing existing can be copied |
| Store-nothing failure arm | service | transform | The deleted writer kept partial results per section; CONTEXT Q2 requires the opposite |

## Metadata

**Analog search scope:** `analytics-service/services/` (`analytics_runner.py`, `position_reconstruction.py`, `basis_series.py`, `db.py` imports), `analytics-service/tests/` (`test_csv_analytics_runner.py`, `test_paginate_277_07.py`, `test_analytics_runner.py`, `fake_postgrest.py`, `_scan_helpers.py`, `test_dark_path_deleted.py`, `test_metrics_parity.py`, `test_job_worker_sync_funding.py`), `src/lib/factsheet/`, `src/app/factsheet/[id]/v2/`, `src/lib/metrics-parity-helper.ts`, `src/__tests__/metrics-parity.test.ts`, git blob `b196de6c8~1:analytics-service/services/analytics_runner.py`.
**Files scanned:** ~30 read or grepped; 11 Python paths confirmed tracked via `git ls-files`.
**Pattern extraction date:** 2026-12-14
