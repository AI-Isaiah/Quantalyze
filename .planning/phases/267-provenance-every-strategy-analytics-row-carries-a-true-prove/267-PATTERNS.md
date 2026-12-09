# Phase 267: PROVENANCE - Pattern Map

**Mapped:** 2026-12-10
**Files analyzed:** 3 (all modifications of existing, git-tracked files; no new files)
**Analogs found:** 3 / 3 (each analog is in-file or a sibling fixture; all verified with `git ls-files`)

All line numbers re-measured at HEAD of `gsd/phase-267` this session. Anchors in PLAN.md should cite symbols (`_stamp_user_supplied`, `_csv_supabase_mock`) with these lines as hints only (`plan-anchor-verify` re-resolves them).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `analytics-service/services/analytics_runner.py` (stamp decision `_stamp_user_supplied` at :2529, `strategies` select at :1623, one new `strategy_keys` read) | service (worker runner) | CRUD / request-response (read-then-upsert) | `analytics-service/services/job_worker.py:15090-15101` (`_load_members`, `strategy_keys` by `strategy_id`) and, in-file, `_read_existing_flags` at `analytics_runner.py:2114-2125` | exact (second-table read by id) |
| `analytics-service/tests/test_analytics_runner.py` (stamp arms near :3265-3500, helper `_csv_supabase_mock` at :2971) | test | request-response (mock table router) | `analytics-service/tests/test_csv_analytics_runner.py:948-1016` `_make_broker_supabase_mock` (name router) plus in-file `_csv_supabase_mock` and the three stamp tests | exact |
| `analytics-service/tests/test_broker_dailies.py` (new sFOX pins beside :1136-1175) | test | transform (pure function) | in-file `test_sfox_clean_span_stamps_ledger_complete` (:1136) / `test_sfox_interior_hole_stamps_sampled_gapped` (:1154); flows helper from `tests/test_sfox_reconstruct.py:59` | exact |

## Pattern Assignments

### `analytics-service/services/analytics_runner.py` (service, read-then-upsert)

**Analog A (second-table read by `strategy_id`, short-circuit style):** `analytics-service/services/job_worker.py:15087-15107`, and in-file `_read_existing_flags` (:2114-2125).

**Imports pattern** (`analytics_runner.py:39-44`; the file imports `db_execute` but NOT `db_read_with_retry`, `rows` or `one`):
```python
from services.db import (
    PaginatedSelectTruncated,
    db_execute,
    get_supabase,
    paginated_select,
)
```
Adding the read means extending this block with `db_read_with_retry` and `rows` (`services/db.py:252` and `:413`), alphabetically as the block is ordered. Plain `db_execute` is the file's own norm for every other read (see below); `db_read_with_retry` is justified only if the planner wants transient-504 retry on the read. Either is mypy-strict clean.

**The select to extend** (`analytics_runner.py:1621-1644`). Add `source` to the column list; leave `_is_broker_sourced` byte-unchanged:
```python
    strategy_result = await db_execute(
        lambda: supabase.table("strategies")
        .select("id, user_id, api_key_id, returns_denominator_config, asset_class")
        .eq("id", strategy_id)
        .single()
        .execute()
    )
    if not strategy_result.data:
        raise CsvStrategyNotFound()
    ...
    _strategy_row = strategy_result.data
    _is_broker_sourced = bool(
        isinstance(_strategy_row, dict) and _strategy_row.get("api_key_id")
    )
```

**Core pattern to copy for the new read: nested sync closure, then `await db_execute(...)`** (in-file, `analytics_runner.py:2114-2125`):
```python
            def _read_existing_flags() -> dict[str, Any]:
                res = (
                    supabase.table("strategy_analytics")
                    .select("data_quality_flags")
                    .eq("strategy_id", strategy_id)
                    .maybe_single()
                    .execute()
                )
                row = getattr(res, "data", None) or {}
                return dict(row.get("data_quality_flags") or {})

            existing_flags = await db_execute(_read_existing_flags)
```

**`strategy_keys` read precedent, filter by `strategy_id`** (`job_worker.py:15090-15101`; also `account_identity.py:421-429` which uses `getattr(await db_execute(_q), "data", None) or []`):
```python
    def _load_members() -> Any:
        return (
            supabase.table("strategy_keys")
            .select("api_key_id, owner_id, window_start, window_end, seq")
            .eq("strategy_id", strategy_id)
            .order("seq")
            .execute()
        )

    members_res = await db_execute(_load_members)
    members = list(getattr(members_res, "data", None) or [])
```
For this phase narrow it to `.select("id").eq("strategy_id", strategy_id).limit(1)` per RESEARCH Pattern 2. Fail-closed reading of the result: `bool(...data)` truthy means members present means do not stamp; a read that raises means do not stamp.

**Decision site to replace** (`analytics_runner.py:2363`, `:2494`, `:2529`; the three `_was_composite` readers other than the stamp stay as is):
```python
            _was_composite = bool(existing_flags.get("composite"))
            ...
            _clear_stale_by_basis = _was_composite
            ...
            _stamp_user_supplied = not _is_broker_sourced and not _was_composite
```
Place the new read before `_stamp_user_supplied` (:2529), after `_clear_stale_by_basis` (:2494), inside the same `try:` as the rest of the success path. The stamp stays a sibling payload key written only under the flag (:2577-2584), omission preserving the derive-stamped verdict:
```python
                if _stamp_user_supplied:
                    payload["series_completeness"] = "user_supplied"
```
Rewrite the comment block at :2496-2528: its "FORMER COMPOSITE ... self-heals" paragraph becomes false (RESEARCH "Deprecated/outdated"). Keep the "PROVENANCE, never current column state" paragraph (D-15 warning).

**Error handling / logging style for a non-fatal auxiliary read** (the file's own idiom, `analytics_runner.py:2628-2654`): broad `except Exception as ...:  # noqa: BLE001`, module `logger` (`quantalyze.analytics.runner`), `%s` formatting with `strategy_id`, no row values:
```python
                except Exception as sibling_exc:  # noqa: BLE001
                    logger.warning(
                        "csv analytics: sibling-table batch upsert failed for %s: %s",
                        strategy_id,
                        str(sibling_exc),
                    )
                    try:
                        ...
                    except Exception as flag_exc:  # noqa: BLE001
                        logger.error(
                            "csv analytics: failed to record sibling_kinds_failed flag for %s: %s",
                            strategy_id, str(flag_exc),
                        )
```
Copy: prefix `"csv analytics: ..."`, `logger.error` for the CONTEXT's "fails loud", `# noqa: BLE001`. RESEARCH V7: log exception class and `strategy_id` only (`type(exc).__name__`), never `str(exc)` of a PostgREST `APIError` (account_identity's `_safe_message` docstring, `account_identity.py:443-453`, explains why a PostgREST error's `details` can echo a row). Contrast: raising (the catch-all at :2798 `logger.error("csv analytics failed for %s: %s", ...)` marks the run failed and heal-deletes the cash series) is the alternative to reject; RESEARCH A1 recommends log-and-complete. This is the one open design call to surface in PLAN.md.

**Auth/validation:** none. Service-role client via `get_supabase()` (:1617); no new grant.

---

### `analytics-service/tests/test_analytics_runner.py` (test, mock table router)

**Analog:** in-file `_csv_supabase_mock` (:2971-3024) for the run harness, `tests/test_csv_analytics_runner.py:948-1016` `_make_broker_supabase_mock` for the by-name router.

**Imports already present** (`test_analytics_runner.py:17-30`): `asyncio`, `logging`, `pytest`, `from unittest.mock import AsyncMock, MagicMock, patch`. `caplog` precedent with logger name: `with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.runner"):` (:2276-2278) and filtering `r.levelno == logging.WARNING and "..." in r.getMessage()` (:2293-2296). Use `logging.ERROR` for the read-failure arm.

**Harness: every table resolves to ONE shared `table_mock`** (`test_analytics_runner.py:2971-3024`, the pitfall RESEARCH names):
```python
def _csv_supabase_mock(rows, *, existing_flags, strategy_row=None):
    sb = MagicMock()
    table_mock = MagicMock()
    sb.table.return_value = table_mock
    ...
    single_chain.execute.return_value = MagicMock(
        data=dict(strategy_row) if strategy_row is not None
        else {"id": "s1", "user_id": "u1"}
    )
    eq_chain.single.return_value = single_chain
    ...
    sb.upserts = []

    def _upsert(payload, **_kw):
        sb.upserts.append(dict(payload))
        m = MagicMock()
        m.execute = MagicMock(return_value=MagicMock(data=[]))
        return m

    table_mock.upsert.side_effect = _upsert
```
A `strategy_keys` read through this mock lands on `select_chain.eq.return_value` (shared with `strategy_analytics`), so `.limit(1).execute().data` would be an auto-MagicMock (truthy). Do not rely on it: the members arms need a name router over `sb.table`.

**Name-router pattern to copy** (`test_csv_analytics_runner.py:948-1016`, memoised per name so call history accumulates on one mock per table):
```python
    sb = MagicMock()
    _tables: dict[str, MagicMock] = {}

    def _table(name: str) -> MagicMock:
        if name in _tables:
            return _tables[name]
        tbl = MagicMock()
        _tables[name] = tbl
        if name == "strategies":
            ...
        elif name == "strategy_analytics":
            tbl.select.return_value.eq.return_value.maybe_single.return_value.execute = (
                MagicMock(return_value=MagicMock(
                    data={"data_quality_flags": existing_flags or {}}
                ))
            )
            tbl.upsert.return_value = MagicMock(execute=MagicMock())
        else:
            tbl.upsert.return_value = MagicMock(execute=MagicMock())
        return tbl

    sb.table.side_effect = _table
```
Recommended shape for the Wave 0 helper (RESEARCH Wave 0 gap): wrap `_csv_supabase_mock` rather than fork it. Build `sb = _csv_supabase_mock(...)`, keep `default = sb.table.return_value`, and set `sb.table.side_effect = lambda name: keys_tbl if name == "strategy_keys" else default`, where `keys_tbl.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(data=[...])` (use `data=[]` explicitly for the zero-members arm, `data=[{"id": "k1"}]` for members present, and `.execute.side_effect = RuntimeError(...)` for the read-failure arm). Record `sb.table.call_args_list` names for the short-circuit arm ("never calls `table('strategy_keys')`" for a keyed row and for a `wizard` row). Do not change `_csv_supabase_mock`'s signature or default row: `test_wealth_returns_census.py`/`test_failed_status_logged.py` import from the sibling file, and ~27 files run the runner.

**Existing stamp tests to re-aim** (`test_analytics_runner.py:3265-3400`). Shared helpers to reuse verbatim:
```python
_CSV_ROWS_3D = [
    {"date": "2024-01-01", "daily_return": 0.005},
    {"date": "2024-01-02", "daily_return": -0.003},
    {"date": "2024-01-03", "daily_return": 0.008},
]

def _completion_upsert(sb):
    complete = [
        u for u in sb.upserts
        if u.get("computation_status") in ("complete", "complete_with_warnings")
    ]
    assert complete, "expected a completion upsert"
    return complete[-1]

def _assert_no_verdict_anywhere(sb, why: str):
    offenders = [
        u for u in sb.upserts if "series_completeness" in u
    ]
    assert not offenders, (...)
```
Test body idiom (copy exactly for every new arm):
```python
@pytest.mark.asyncio
async def test_csv_keyed_run_omits_series_completeness_from_every_payload():
    from services.analytics_runner import run_csv_strategy_analytics

    sb = _csv_supabase_mock(
        _CSV_ROWS_3D,
        existing_flags={"csv_source": True},
        strategy_row={"id": "s1", "user_id": "u1", "api_key_id": "key-1"},
    )
    with patch("services.analytics_runner.get_supabase", return_value=sb), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=([], False))), \
         patch("services.analytics_runner.compute_all_metrics",
               return_value=_clean_metrics_result()):
        await run_csv_strategy_analytics("s1")

    assert sb.upserts, "expected the run to issue strategy_analytics upserts"
    _completion_upsert(sb)  # the run really reached completion, not an early exit
    _assert_no_verdict_anywhere(sb, "...")
```
Specific re-aims (RESEARCH Pitfall 1): `test_csv_keyless_run_stamps_user_supplied` (:3303) passes `strategy_row={"id": "s1", "user_id": "u1", "api_key_id": None, "source": "csv"}` and a zero-members router; `test_csv_former_composite_keyless_omits_series_completeness` (:3366, `existing_flags={"csv_source": True, "composite": True}`) becomes the two DEBT-07 arms; its sanity assert `final.get("metrics_json_by_basis", "absent") is None` ties to `_clear_stale_by_basis`, keep it on any arm that still sets the composite marker. New arms (DEBT-05 deleted-key `wizard` row; membership leg; cascade leg; read-failure with `caplog`; short-circuit pin) per RESEARCH Q3. Each must go RED on pre-fix code before the fix (PROOF-01 with `cp` backup, `cmp`, GREEN).

---

### `analytics-service/tests/test_broker_dailies.py` (test, pure-function transform)

**Analog:** the two sFOX verdict tests directly above the insertion point.

**Imports pattern** (`test_broker_dailies.py:12-24`): `import pandas as pd`, `import pytest`, then `from services.broker_dailies import (combine_realized_and_funding, funding_rows_to_daily_pnl_records, gap_fill_daily_returns)`. The sFOX tests import the function locally inside the test body (`from services.broker_dailies import combine_sfox_balance_history`), copy that.

**Helper** (`test_broker_dailies.py:1057-1060`):
```python
def _sfox_nav(values: list[float], days: list[str]) -> pd.Series:
    """sFOX daily ``usd_value`` NAV observations on the given calendar days."""
    idx = pd.DatetimeIndex([pd.Timestamp(d) for d in days]).as_unit("us")
    return pd.Series([float(v) for v in values], index=idx, name="usd_value")
```
`_sfox_nav` takes arbitrary days, so late-start / early-end spans need no new NAV helper. There is NO flows helper in this file; the existing tests pass an empty `pd.Series(dtype="float64", name="flows")`. For out-of-span flows, build the series inline in the same `_sfox_nav` idiom or copy `_flows` from `tests/test_sfox_reconstruct.py:59-66`:
```python
def _flows(mapping: dict[str, float]) -> pd.Series:
    """Signed USD flow-per-day Series ({'YYYY-MM-DD': usd_signed})."""
    if not mapping:
        return pd.Series(dtype="float64", name="flows")
    days = sorted(mapping)
    idx = pd.DatetimeIndex([pd.Timestamp(d) for d in days]).as_unit("us")
    return pd.Series([float(mapping[d]) for d in days], index=idx, name="flows")
```
(a test file importing a private helper from another test file is not the norm here; define a small local equivalent, `_sfox_flows`, beside `_sfox_nav` instead.)

**Core pattern to copy** (`test_broker_dailies.py:1136-1175`): fixture, call, a PREMISE assert (so the case is not vacuous), then the verdict assert:
```python
def test_sfox_interior_hole_stamps_sampled_gapped():
    from services.broker_dailies import combine_sfox_balance_history

    nav = _sfox_nav(
        [10_000.0, 10_100.0, 10_300.0, 10_400.0],
        ["2026-04-01", "2026-04-02", "2026-04-04", "2026-04-05"],  # 04-03 ABSENT
    )
    _returns, meta = combine_sfox_balance_history(
        nav, pd.Series(dtype="float64", name="flows")
    )

    # Premise: the hole really registered (else this would pass for the wrong reason).
    assert meta.get("nav_coverage_gap_days", 0) >= 1
    assert meta["series_completeness"] == "sampled_gapped"
```
New pins (DEBT-06, test-only pending the founder ruling): (1) late-start: NAV observed from a later day, a flow dated before the first NAV day, expect `meta["series_completeness"] == "ledger_complete"` and `"nav_coverage_gap_days" not in meta` (RESEARCH measured it absent); (2) early-end: flow dated after the last NAV day, same assertions; (3) an interior-hole sibling kept as the positive control (the existing test already is one; a combined arm with out-of-span flows AND an interior hole asserting `nav_coverage_gap_days == 1` proves only the interior hole counts). Use `meta.get("nav_coverage_gap_days", 0) == 0` plus the key-absent assert, the existing tests' idiom. Out-of-span flow behaviour is already described by `tests/test_sfox_reconstruct.py:129-165` (`test_deposit_after_last_nav_day_ingests_no_orphan_raise_cr01`, `test_pre_inception_deposit_does_not_raise_orphan_cr01`) but those assert the index, not the verdict; this is the gap the pin fills. PROOF-01 neuter: widen `span_idx` at `broker_dailies.py:614-616` to the flow union, back up with `cp`, show the arm RED, restore, `cmp`, GREEN.

---

## Shared Patterns

### Omission preserves the prior verdict
**Source:** `analytics-service/services/analytics_runner.py:2514-2517` (comment) and `:2577-2584` (the one write site).
**Apply to:** the stamp decision and every new test arm. The verdict key is never added to any payload except under the positive identity; never add a "clear" or a default. Tests assert absence across EVERY captured upsert via `_assert_no_verdict_anywhere`, not only the completion one.

### Fail-closed on any doubt, loud on read failure
**Source:** `analytics_runner.py:2628-2654` (non-fatal auxiliary failure: `logger.warning/error`, `# noqa: BLE001`, `"csv analytics: ... for %s"` message prefix).
**Apply to:** the new `strategy_keys` read. Stamp nothing on error; log at ERROR with `strategy_id` and exception class only; the run still completes (RESEARCH A1 / Open Question 1, decide in PLAN.md).

### Keep identifiers and the other `_was_composite` readers
**Source:** `analytics_runner.py:2363-2372` (mtm reason carry) and `:2494` (`_clear_stale_by_basis`); neuter docstrings in `tests/test_csv_analytics_runner.py` (:1447, :1523, :2592-2594) name `_was_composite` and `_is_broker_sourced`.
**Apply to:** the plan. Do not rename either identifier, do not reuse `_is_broker_sourced` as the identity (it also drives `densify_policy` at :2271 and NaN reinstatement at :2129).

### Mock coupling
**Source:** `tests/test_csv_analytics_runner.py:32-94` (`_make_supabase_mock`, default row has no `source`) and `:948` (`_make_broker_supabase_mock`, imported by `test_wealth_returns_census.py` and `test_failed_status_logged.py`).
**Apply to:** the plan. Default rows without `source` become "not the identity" and stamp nothing, the safe direction. Do not edit these shared helpers' defaults; the short-circuit (read `strategy_keys` only when `source == "csv"` and keyless) is what keeps their blast radius at zero.

### CI invocation (cite verbatim in the plan)
**Source:** `.github/workflows/ci.yml` (per RESEARCH Q6).
```
cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py
pytest tests/test_analytics_runner.py tests/test_csv_analytics_runner.py tests/test_broker_dailies.py tests/test_sfox_reconstruct.py -p no:cacheprovider -q
```
Run pytest only from `analytics-service/`; tests dir is not type-checked by CI; shared venv at `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/`. Census modules that scan `analytics_runner.py` and must be re-run: `test_computed_at_stamp_census.py`, `test_computation_error_provenance_census.py`, `test_computing_started_at_stamp.py`, `test_wealth_returns_census.py`, `test_dark_path_deleted.py`, `test_benchmark_since_census.py`, `test_failed_status_logged.py`.

## No Analog Found

None. The one thing without a direct precedent is a `strategy_keys` EXISTENCE probe (`.select("id").limit(1)`) inside `analytics_runner.py`; the two existing readers (`job_worker.py:15090-15101`, `account_identity.py:421-429`) select member columns with no `limit`, and RESEARCH records that no PostgREST embed of `strategy_keys` from `strategies` exists anywhere, which is why the second query is recommended over an embed.

## Metadata

**Analog search scope:** `analytics-service/services/{analytics_runner,job_worker,account_identity,db,broker_dailies}.py`, `analytics-service/tests/{test_analytics_runner,test_csv_analytics_runner,test_broker_dailies,test_sfox_reconstruct}.py`
**Files scanned:** 9 (git-tracked, verified with `git ls-files`; no gitignored mirror paths)
**Pattern extraction date:** 2026-12-10
