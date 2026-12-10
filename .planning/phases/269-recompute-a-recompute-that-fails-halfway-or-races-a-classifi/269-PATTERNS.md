# Phase 269: RECOMPUTE - Pattern Map

**Mapped:** 2026-12-09
**Files analyzed:** 14 new or modified (6 production, 1 migration pair, 7 test files)
**Analogs found:** 13 / 14 (one partial: the pg-lane fixture for the series table)
**Reading taken at:** worktree HEAD (branch `phase-269-recompute`); line numbers are readings, cite by symbol.

Every analog path below was checked with `git ls-files --error-unmatch` (all tracked source, no `.gsd/capabilities` mirror paths).

Founder rulings already recorded in CONTEXT.md (side table for DEBT-10; no-migration fix plus named residual for DEBT-12) are taken as given. Research banner items 1 to 3 (metadata cap 8192 bytes, restore on FINAL hop-2 failure only, post-done check not crash-safe) are carried as decisions, not re-argued.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/<ts>_refresh_snapshot.sql` (table `strategy_refresh_snapshots`, `capture_refresh_snapshot`, `restore_refresh_snapshot`) | migration (service-role-only table + SECDEF fns) | CRUD, atomic txn | `supabase/migrations/20261114130000_enqueue_dedup_record_retract.sql` (STEP 1, 2, 4 and the verify block) | exact (house style) |
| `supabase/migrations/down/<ts>-rollback.sql` | migration (rollback) | batch | `supabase/migrations/down/20261114130000-rollback.sql`, shape also `down/20261207120000-rollback.sql` | exact |
| `supabase/tests/test_refresh_snapshot_capture_restore.sql` | test (SQL gate, RED-UNDER / RED-UNDER-M / RED-UNDER-SETUP) | request-response | `supabase/tests/test_enqueue_dedup_record_retract.sql` | exact |
| `scripts/pg-lane/fixtures/46-fixture-*.sql` (probable, see Gaps) | test fixture | config | `scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql` | role-match |
| `analytics-service/services/job_worker.py` `run_derive_broker_dailies_job` (capture call + chain-edge key) | service (worker handler, hop 1) | request-response + RPC write | same file: `_read_entry_publish_state` / `_read_last_success_row` / `_enqueue_csv_analytics` | exact (in-file) |
| `analytics-service/services/job_worker.py` `run_compute_analytics_from_csv_job` (read + validate `refresh_snapshot_job_id`, compute `refresh_final_attempt`, `after_done` hook) | service (worker handler, hop 2 entry) | request-response | same file: its own `_publish_status` / `_publish_warned` block | exact (in-file) |
| `analytics-service/services/job_worker.py` `DispatchResult` (+ optional `after_done`) | model (frozen slots dataclass) | event-driven (post-done callback) | same file: `DispatchResult` (`trade_count` optional field precedent) | exact |
| `analytics-service/services/analytics_runner.py` `run_csv_strategy_analytics` (restore helper at 4 try-arms, the re-issue, the abort arm) | service | request-response + shielded RPC | same file: `_guard_failure_payload_inplace`, `_restore_publish_state_on_abort` | exact (in-file) |
| `analytics-service/main_worker.py` DONE branch (run `after_done` only when `_safe_mark` returned False) | controller (queue dispatch loop) | event-driven | same file: DONE branch at `dispatch_tick` + `_safe_mark` | exact (in-file) |
| `src/app/api/strategies/csv-finalize/route.ts` (drop `'computing'` refusal, await fill-arm enqueue) | controller (API route) | request-response, CRUD | same file: `enqueueCsvAnalyticsAfter`, the `refuse(...)` arms, the `CSV_PERSIST_FAIL` 503 arms | exact (in-file) |
| `src/__tests__/csv-finalize-cross-submission-merge.test.ts` (rewrite two CASE 3 tests) | test (vitest) | request-response | same file: CASE 4 tests, `flushAfter`, `enqueuedRpcNames`, `armNeverClassifiedRow` | exact |
| `analytics-service/tests/test_ledger_refresh_hop2_oracle.py` (+ new hop-1 capture and hop-2 restore tests) | test (pytest) | request-response | same file: `_run_derive`, `_stub_status_read`, `_runner_supabase`, `_enqueued_metadata` | exact |
| `analytics-service/tests/test_main_worker.py` (after_done tests) | test (pytest) | event-driven | same file: `test_three_jobs_all_done` | exact |
| new `analytics-service/tests/test_*interleaving*.py` (DEBT-12 event model) | test (pytest) | event-driven | `_runner_supabase` stateful-fake pattern in `test_ledger_refresh_hop2_oracle.py` | role-match |

## Pattern Assignments

### `supabase/migrations/<ts>_refresh_snapshot.sql` (migration, atomic CRUD)

**Analog:** `supabase/migrations/20261114130000_enqueue_dedup_record_retract.sql` (the Phase 211 side-table-plus-SECDEF-helper migration; also the table house style the research names).

**Header style to copy** (lines 1-130): WHY / RULES / ACL / DEVIATION blocks. Keep the "Transaction style: NO explicit BEGIN or COMMIT", "every RAISE format string is a SINGLE literal", and the "verify block is CATALOGUE-ONLY, no data-dependent condition" clauses (lines ~125-135). The CATALOGUE-ONLY rule is load-bearing: `scripts/lint-migration-data-dependence.mjs` refuses a data-reading `DO` guard.

**Lock timeout and table** (lines 133-189):
```sql
SET LOCAL lock_timeout = '3s';
-- Plain CREATE TABLE, not IF NOT EXISTS: the name is new, so a collision must fail loud.
CREATE TABLE public.compute_job_dedup_events (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id           uuid        NOT NULL REFERENCES public.compute_jobs(id) ON DELETE CASCADE,
  caller_metadata  jsonb       NOT NULL,
  deduped_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compute_job_dedup_events_caller_metadata_object_chk
    CHECK (jsonb_typeof(caller_metadata) = 'object'),
  ...
);
COMMENT ON TABLE ... 'No user_id column, so the GDPR export does not cover it. Reachable only through the SECURITY DEFINER writer; service_role holds SELECT for operators.';
```
Deviations for the new table (research decisions): `strategy_id uuid PRIMARY KEY REFERENCES public.strategies(id) ON DELETE CASCADE`, `chain_job_id uuid NOT NULL` with NO FK to `compute_jobs`, `analytics jsonb`, `series jsonb` (per kind `{payload, computed_at}` or null = absent), `captured_at timestamptz NOT NULL DEFAULT now()`. Table and column names are planner discretion.

**RLS + grants** (lines 207-229), copy verbatim in shape, including the ENABLE-without-FORCE decision comment:
```sql
ALTER TABLE public.compute_job_dedup_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY compute_job_dedup_events_deny_all ON public.compute_job_dedup_events
  FOR ALL USING (false) WITH CHECK (false);
REVOKE ALL ON TABLE public.compute_job_dedup_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.compute_job_dedup_events TO service_role;
```

**SECDEF function header** (lines 252-264): `CREATE FUNCTION` (not OR REPLACE), `LANGUAGE plpgsql`, `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, "There is NO exception handler. A failure here is a defect, and a swallowed one would be silent." Capture is `INSERT ... ON CONFLICT (strategy_id) DO UPDATE ... WHERE <table>.chain_job_id IS DISTINCT FROM EXCLUDED.chain_job_id` (a retry with the same chain id is a no-op; research "Snapshot transport"). Restore: lock snapshot row, return `'no_snapshot'` on absent or chain mismatch, else UPDATE the four `strategy_analytics` columns (`data_quality_flags`, `series_completeness`, `unit_segments`, `metrics_json_by_basis`), then per kind (`mtm_daily_returns`, `cash_settlement`, `smoothed_mtm_daily_returns`) DELETE the live row and re-INSERT `(payload, computed_at)` verbatim.

**ACL restate after DDL** (lines 714-717), full signature, all three grantees named:
```sql
REVOKE ALL ON FUNCTION public._record_enqueue_dedup(uuid, text, jsonb, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._record_enqueue_dedup(uuid, text, jsonb, uuid[])
  TO service_role;
```
Also copy the service_role-only EXECUTE intent from the research (the dedup migration also restates REVOKE for service_role on the table, not on the function).

**Catalogue-only verify block** (lines ~770-865), copy the structure: `to_regprocedure` exists, `prosecdef`, `'search_path=public, pg_catalog' = ANY(p.proconfig)`, `has_function_privilege` for service_role true and anon/authenticated false, `aclexplode` PUBLIC check, `relrowsecurity` true and `relforcerowsecurity` false, deny-all `pg_policy` row with `polcmd = '*'`, `has_table_privilege` anon/authenticated false, final `RAISE NOTICE`.
```sql
IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn_oid), false) THEN
  RAISE EXCEPTION 'Migration 20261114130000: % is NOT SECURITY DEFINER', v_sig;
END IF;
IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
            WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
  RAISE EXCEPTION '... PUBLIC still holds EXECUTE on %', v_sig;
END IF;
```
The verify block must NOT assert function body text (the gate's twins edit the body; line ~127).

**What differs from the analog:** this migration writes `public.strategy_analytics` and `public.strategy_analytics_series` from inside the SECDEF body, so the three `BEFORE UPDATE` triggers on `strategy_analytics` fire on the restore UPDATE (`strategy_analytics_drop_stale_error_provenance_trigger`, `..._hold_computed_at_until_success_trigger`, `..._stamp_computing_started_trigger`, `supabase/schema/baseline.sql` ~17919-17935). The planner must read what each does to a restore UPDATE (research states series `computed_at` is preserved by design; the `strategy_analytics.computed_at` hold trigger is the one to check). No VAC-04 `prod-body-ack` is needed: both functions are new (the analog needed acks only because it re-based existing functions).

---

### `supabase/migrations/down/<ts>-rollback.sql` (rollback, batch)

**Analog:** `supabase/migrations/down/20261114130000-rollback.sql` (header lines 1-45) and the tighter `down/20261207120000-rollback.sql`.

Copy: the "Manual, off the auto-apply path" opening, WHAT IT UNDOES / WHAT IT DELIBERATELY KEEPS / WHAT ROLLING BACK COSTS / "THE MIGRATION LEDGER ROW IS LEFT IN PLACE" paragraphs, then:
```sql
BEGIN;
SET lock_timeout = '3s';
DROP FUNCTION IF EXISTS public.prod_prober_dispatch();
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'prod_prober_dispatch'
                AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'Rollback 20261207120000: prod_prober_dispatch still exists after the DROP';
  END IF;
  RAISE NOTICE 'Rollback 20261207120000: prod_prober_dispatch dropped.';
END $$;
COMMIT;
```
Decision to record (analog precedent): the dedup rollback KEEPS the side table and its rows; the planner chooses whether the snapshot table is dropped or kept (it holds only derived, re-capturable figures). Drop functions first, table after.

---

### `supabase/tests/test_refresh_snapshot_capture_restore.sql` (SQL gate, RED-UNDER twins)

**Analog:** `supabase/tests/test_enqueue_dedup_record_retract.sql` (992 lines, 18 arms).

**File shape to copy:**
- Header lines 1-93: Background, "Arms (LISTED and EXECUTED in this order; the order is LOAD-BEARING because each twin's FIRST `TEST FAILED (N)` must name its own arm...)", "Every `TEST FAILED (N)` raise sits DIRECTLY in the DO body (the mutation runner reads an identity only from a single-frame `inline_code_block` raise); the pg_temp helpers return values and never raise an identity", lanes note (runs on BOTH pg-lane and local stack; no dblink, no psql meta-command), "pgTAP is NOT installed", usage line.
- `-- RED-UNDER-SETUP:` single-line JSON (line 99-100 in the analog) listing fixtures then migrations in apply order. Schema: `scripts/mutation-runner/GRAMMAR.md`.
- `BEGIN;` ... one `DO $$` body ... `ROLLBACK;` (lines 102 and 990-992).
- pg_temp helper functions that seed and never raise (lines 104-170): `pg_temp.dd_seed`, `dd_strat`, `dd_call`, `dd_job`.

**Arm anatomy** (lines 212-224, copy the three-line annotation form per arm):
```sql
  -- ===== ARM SITE-A - the optimistic look-up hit retracts and records ==========
  -- RED-UNDER: delete the SITE A helper call from the 10-argument overload in the migration ...
  -- RED-UNDER-M: {"arm":"SITE-A","apply":[{"kind":"edit","file":"supabase/migrations/20261114130000_enqueue_dedup_record_retract.sql","find":"    PERFORM public._record_enqueue_dedup(v_existing_id, p_kind, p_metadata, p_parent_job_ids);  -- Phase 211 D11, SITE A (10-arg)","replace":"","occurrences":1}]}
  ...
  IF v_ret IS DISTINCT FROM v_seed THEN
    RAISE EXCEPTION 'TEST FAILED (SITE-A): the enqueue returned % but ...', v_ret, v_seed;
  END IF;
```
Edit-kind twins neuter the migration text (`find`/`replace`/`occurrences`). For catalogue arms use the post-apply `sql` kind (lines 853 and 889):
```sql
-- RED-UNDER-M: {"arm":"ACL-HELPER","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public._record_enqueue_dedup(uuid, text, jsonb, uuid[]) TO authenticated"}]}
-- RED-UNDER-M: {"arm":"TABLE","apply":[{"kind":"sql","stmt":"GRANT SELECT ON TABLE public.compute_job_dedup_events TO authenticated"}]}
```
(An edit widening the GRANT would trip the migration's own verify block during apply and the gate would never run; hence `sql` post-apply for ACL arms.)

**ACL and TABLE arm bodies** (lines 843-931) are directly reusable by substituting the new names: `to_regprocedure(...)` NULL is an EXCEPTION never a skip ("must not skip"), `prosecdef`, `proconfig` regex `search_path=public,pg_catalog`, `has_function_privilege` x3, `aclexplode` PUBLIC check; `relrowsecurity`, `relforcerowsecurity`, one deny-all `pg_policy` (`polname`, `polcmd = '*'`, `q = 'false'`, `w = 'false'`), the `aclexplode(c.relacl)` anon/authenticated/PUBLIC string_agg, `has_table_privilege('service_role', ..., 'INSERT'/'UPDATE'/'DELETE')` false.

**BODY-PIN arm last** (lines 933-968): strip comments with `regexp_replace(pg_get_functiondef(v_oid), '--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', '', 'g')`, count regex matches, assert. Placed LAST because earlier twins change the counts it reads. Final line is a `RAISE NOTICE 'ALL N ARMS EXECUTED (...)'` that lists every arm; update N and the list.

**Arms the research requires (Validation Architecture):** RESTORE (4 columns + 3 kinds incl. one absent-at-entry kind that hop-1 "writes" and one present kind that hop-1 deletes; `computed_at` preserved), RETRY (second capture for the SAME chain after a mutation keeps first values), NEW-CHAIN (a different chain id replaces), NO-SNAPSHOT (chain mismatch returns `'no_snapshot'`), ACL-CAPTURE, ACL-RESTORE, TABLE, BODY-PIN. Twins per research PROOF-01: delete the per-kind `DELETE`; drop the present-kind `INSERT`; change `WHERE chain_job_id IS DISTINCT FROM` to `WHERE true`.

**RED-UNDER-SETUP list to start from:** the series-completeness gate's list (strategy_analytics + series lane) is `fixtures 01, 02, 03` then `supabase/migrations/20260803150000_strategy_analytics_series_completeness.sql` (`supabase/tests/test_strategy_analytics_series_completeness.sql` line 71). The dedup gate's list (line 99-100) is the one to take for the enqueue/`compute_jobs` chain if the gate needs jobs; the snapshot functions do not read `compute_jobs`, so the shorter list is likely enough. See Gaps for the series `payload` column problem.

**Census follow-ups to grep and move** (CLAUDE.md "a new supabase/tests file or arm moves several censuses"): `FILES_FLOOR`/`ARMS_FLOOR`/`WAIVED_CEILING` in `scripts/mutation-floors.mjs` (read by symbol), `src/__tests__/mutation-runner-floors.test.ts` (`RATCHET STALE`), `node scripts/lint-sql-gates.mjs --self-test` (7 rules), `scripts/lint-app-guc.mjs`, `npm run schema:functions`. `WAIVED_CEILING` stays 0.

---

### `scripts/pg-lane/fixtures/46-fixture-*.sql` (fixture, probable new file; see Gaps)

**Analog:** `scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql` (whole file, 19 lines):
```sql
ALTER TABLE public.strategy_analytics ADD COLUMN IF NOT EXISTS metrics_json_by_basis JSONB;
GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES ON public.strategy_analytics TO anon, authenticated;
GRANT ALL ON public.strategy_analytics TO service_role;
```
Header comment style: "WHY THIS FIXTURE EXISTS" naming the stand-in's missing column and the gate that needs it. The pg-lane `strategy_analytics` stand-in (`03-fixture-compute-jobs.sql` ~lines 42-55) has only `strategy_id, computation_status, computed_at, computing_started_at, returns_series, data_quality_flags`; `series_completeness` arrives from migration `20260803150000`, `unit_segments` from `20261127200000_strategy_analytics_unit_segments.sql`, `metrics_json_by_basis` from fixture 45. The `strategy_analytics_series` stand-in (`03` lines ~66-72) is `(strategy_id UUID, kind TEXT, computed_at TIMESTAMPTZ)` with NO `payload` and NO primary key, so the gate cannot insert snapshot rows without a fixture adding `payload JSONB` (and ideally the `(strategy_id, kind)` PK).

---

### `analytics-service/services/job_worker.py` `run_derive_broker_dailies_job` (hop 1: capture + chain edge)

**Analog (all in-file, tracked):** the entry publish-state read, the `_read_last_success_row` read, and `_enqueue_csv_analytics`.

**Marked-refresh gate** (symbol `_entry_source`; the research text calls it `_is_marked_refresh_job`, that name does not exist in the file). Lines ~6901-6975:
```python
_refresh_publish_status: str | None = None
_refresh_publish_warned = False
if not is_key_mode:
    _entry_metadata = job.get("metadata")
    _entry_source = (
        _entry_metadata.get("source") if isinstance(_entry_metadata, dict) else None
    )
    if _entry_source == LEDGER_REFRESH_SINGLE_KEY_SOURCE:
        def _read_entry_publish_state() -> dict[str, Any]: ...
        try:
            _entry_row = await db_read_with_retry(_read_entry_publish_state)
        except Exception as _entry_exc:  # noqa: BLE001
            ...
            raise RefreshMarkerRereadUnavailable(...) from _entry_exc
        _entry_status = _entry_row.get("computation_status")
        if isinstance(_entry_status, str):
            _refresh_publish_status = _entry_status
```
Capture gate = `_entry_source == LEDGER_REFRESH_SINGLE_KEY_SOURCE` AND `_refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES` (`STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES = frozenset({"complete", "complete_with_warnings"})`, line 1214). Declare `_entry_source` visibility: it is bound inside `if not is_key_mode:`; hoist or recompute from `job.get("metadata")` at the capture site as the chain edge already does (`_job_metadata_out` / `_refresh_source_out`, lines ~14304-14310).

**Capture site** (lines ~14016-14048): insert immediately BEFORE the `_read_last_success_row` read, after the crawl and before the first series persist. The failure idiom to mirror (a read/IO failure before a write fails the job, programming errors propagate as themselves, everything else is transient):
```python
    try:
        _prior_analytics_row = await db_read_with_retry(_read_last_success_row)
        _last_success = _last_success_snapshot(_prior_analytics_row)
    except Exception as _snapshot_exc:  # noqa: BLE001 — logged, captured, re-raised
        _log_snapshot_failure = (
            logger.error
            if isinstance(_snapshot_exc, _READ_PROGRAMMING_ERRORS)
            else logger.warning
        )
        _log_snapshot_failure("derive_broker_dailies strategy=%s: could not read ... failing the job before the prestamp ...", strategy_id, _read_failure_text(_snapshot_exc))
        _capture_read_failure(_snapshot_exc, job_id=job.get("id"))
        raise
```
The capture is a write-capable RPC, not a retry-safe read, so use `db_execute` (not `db_read_with_retry`) and raise a NEW `HandlerIOUnavailable` subclass beside `RefreshMarkerRereadUnavailable` (class definitions at lines 4579-4600; `classify_exception` maps every `HandlerIOUnavailable` subclass to TRANSIENT, line ~1408). Capture is idempotent per chain id in SQL, so a transient retry is safe.

**Service-role RPC via `db_execute`** (the exact in-file idiom, lines 14390-14425, and `services/db.py` `db_execute`, line 137):
```python
    def _enqueue_csv_analytics() -> Any:
        _payload: dict[str, Any] = {"p_strategy_id": strategy_id, "p_kind": _csv_analytics_kind}
        ...
        return ctx.supabase.rpc("enqueue_compute_job", _payload).execute().data

    _tail_job_id = await db_execute(_enqueue_csv_analytics)
```
For the new call: `def _capture() -> object: return ctx.supabase.rpc("capture_refresh_snapshot", {"p_strategy_id": strategy_id, "p_chain_job_id": job.get("id")}).execute().data` then `await db_execute(_capture)`. `db_execute` runs the sync supabase-py call on the bounded `_DB_EXECUTOR`; never call `.execute()` raw on the loop (WEDGE-01).

**Chain-edge key** (lines 14395-14420): add one key inside the existing block, only when capture ran:
```python
            if _refresh_publish_status in STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES:
                _metadata_out["publish_status"] = _refresh_publish_status
                _metadata_out["publish_warned"] = _refresh_publish_warned
                # NEW: _metadata_out["refresh_snapshot_job_id"] = job.get("id")  (only when captured)
```
Deduped enqueue discards it exactly like `publish_status` ("protection LOST, not laundered", lines 14427-14452); no extra handling.

**Pytest harness to extend:** `analytics-service/tests/test_ledger_refresh_hop2_oracle.py` `_run_derive`, `_stub_status_read`, `_enqueued_metadata`, and `tests/test_derive_broker_dailies_dualmode.py` `_build_ctx` (capture dict with `rpc_calls`, `upserts`, `deletes`, `ops`; line 68-156) and `_patches_with_combine`.

---

### `analytics-service/services/job_worker.py` `run_compute_analytics_from_csv_job` (hop 2 entry)

**Analog:** its own marker-gated metadata read (lines 4040-4075):
```python
    _metadata = job.get("metadata")
    _source = _metadata.get("source") if isinstance(_metadata, dict) else None
    _is_marked_refresh = _source == LEDGER_REFRESH_SINGLE_KEY_SOURCE
    _publish_status = (
        _metadata.get("publish_status")
        if _is_marked_refresh and isinstance(_metadata, dict)
        else None
    )
    ...
    await run_csv_strategy_analytics(
        strategy_id,
        refresh_source=_source if _is_marked_refresh else None,
        refresh_publish_status=_publish_status if isinstance(_publish_status, str) else None,
        refresh_publish_warned=bool(_publish_warned),
        job_id=job.get("id"),
    )
    return DispatchResult(outcome=DispatchOutcome.DONE)
```
New keyword-only args mirror this shape (default `None` / `False` so every other caller is byte-unchanged): `refresh_snapshot_job_id` (read only when marked, validate as a uuid string before use, V5 in the research), `refresh_final_attempt` computed as `isinstance(attempts, int) and isinstance(max_attempts, int) and attempts >= max_attempts` from `job.get("attempts")` / `job.get("max_attempts")` (fail-safe: absent counts reads as NOT final; the in-file precedent is `_refusal_attempts` / `_clock_attempts`, grep them for the exact idiom before copying). `return DispatchResult(outcome=DispatchOutcome.DONE, after_done=<hook>)` for the DEBT-12 post-done class check, registered for kind `compute_analytics_from_csv` only; do NOT gate the hook on `source` (research anti-pattern: an absorbed fill rides a refresh-marked job).

**Post-done hook shape** (research Mechanics 5, no in-file analog): reads `strategies.asset_class` and the persisted `cash_settlement` series payload `conventions.periods_per_year` (`basis_series.py` line ~338 writes `"periods_per_year": periods_per_year` into the conventions echo), compares with `periods_per_year_for_asset_class(...)` (`services/metrics.py:63-65`), and on mismatch calls `enqueue_compute_job` through the same `rpc(...)`/`db_execute` idiom with `{"source": "asset-class-followon", "chained_from_job": <id>}` metadata. Missing or non-numeric stored value is "no observation" (WARNING, no enqueue). Never raises into the loop. JOB-07: no reaper identifier on the dispatch surface, string literals included.

---

### `analytics-service/services/job_worker.py` `DispatchResult` (model)

**Analog:** the class itself, lines 1094-1103:
```python
@dataclass(frozen=True, slots=True)
class DispatchResult:
    outcome: DispatchOutcome
    error_message: str | None = None
    error_kind: ErrorKind | None = None
    trade_count: int | None = None  # sync_trades success only
```
Add `after_done: Callable[[], Awaitable[None]] | None = None` as the last field (optional field after defaults, same style as `trade_count`; mypy `--strict` applies to `services/` and `main_worker.py`). `slots=True` plus `frozen=True` means no mutation after construction, so the handler must build it with the hook already set.

---

### `analytics-service/services/analytics_runner.py` `run_csv_strategy_analytics` (hop 2: restore)

**Analog (in-file):** the D-15 guard and the abort restore.

**Snapshot gating** (lines 1704-1723): `_publish_snapshot` is non-None only for a recognised marker AND a terminal-success `refresh_publish_status`. The new restore helper's first line is the same fail-safe: `if _publish_snapshot is None or refresh_snapshot_job_id is None or not refresh_final_attempt: return`.

**Five guarded stamp sites** use the in-place guard (lines 1725-1762):
```python
        if _publish_snapshot is None:
            return
        payload["computation_status"] = _publish_snapshot["computation_status"]
        payload["computation_warned"] = _publish_snapshot["computation_warned"]
        payload.pop("data_quality_flags", None)
```
Call sites: `_mark_failed` (insufficient history, ~2019-2055), `_mark_truncated`, `_mark_config_failed`, `_mark_unrecoverable` primary (~2890-2905), and the PGRST204 re-issue `_unrecoverable_reissue_payload` (~2905-2915). Add the restore RPC AFTER the stamp lands, via a new async helper beside `_restore_publish_state_on_abort`, not as a new `.table("strategy_analytics")` write (JOB-01 census `tests/test_computing_started_at_stamp.py`: `EXPECTED_STATUS_DICTS = 12` etc. read dict literals only; an `.rpc(...)` restore adds no site). Do not add a dict literal with status keys.

**Never mask the original failure** (the abort arm's idiom, lines 1901-1924):
```python
        try:
            await asyncio.shield(db_execute(_upsert_restore))
        except Exception as _restore_exc:  # noqa: BLE001
            logger.error("csv analytics: could not restore the publish state for strategy %s after %s (%s). ...", strategy_id, reason, _restore_exc)
        else:
            logger.warning("csv analytics: a MARKED ledger refresh (source=%s) ... restored ...", ...)
```
Pitfall 5 (research): on the abort arm put the restore RPC INSIDE the same shielded closure after the status upsert (`_upsert_restore`, a sync function run in one thread job), not as a second `await`, so a re-cancellation cannot skip it. On `'no_snapshot'` log ERROR plus capture and keep today's protected behaviour; never fall to the loud path.

**Where the success path writes hop-2's own cash row** (lines 2604-2610): `_persist_cash_series` runs before `await db_execute(_mark_complete)`. A failure injected at `_mark_complete` (or after the cash persist) leaves hop 2's cash row in place on a protected row because `_heal_delete_cash_series` is skipped (`if _publish_snapshot is None:`, lines ~2943-2949). The restore to hop-1-entry state covers both writers, so the test MUST inject its failure at `_mark_complete`, not only at an early arm.

**Strategy probe / asset class read** (for DEBT-12 context only; no edit expected here): `_strategy_row` read at the top (line ~1641) and consumed at `_periods_per_year = periods_per_year_for_asset_class(_strategy_row.get("asset_class") if isinstance(_strategy_row, dict) else None)` (lines 2234-2236). The return contract (`{"status": "complete", "strategy_id": ...}`) is pinned by four tests and must not change; the hook reads state instead.

---

### `analytics-service/main_worker.py` DONE branch (after_done hook)

**Analog (in-file):** lines 1370-1384 and `_safe_mark` (lines 803-855):
```python
            if result.outcome == DispatchOutcome.DONE:
                def _mark_done(jid: str = job["id"], tok: str | None = claim_token) -> None:
                    supabase.rpc(
                        "mark_compute_job_done",
                        {"p_job_id": jid, "p_claim_token": tok},
                    ).execute()

                await _safe_mark(
                    _mark_done,
                    job_id=job["id"],
                    claim_token=claim_token,
                    worker_id=worker_id,
                    label="mark_done",
                )
                logger.info("Job %s done (trade_count=%s)", job["id"], result.trade_count)
```
`_safe_mark` returns `False` when the mark succeeded, `True` when it swallowed a 55006 fence preemption (another worker owns the job); it re-raises everything else. The DONE branch currently DISCARDS the return value. Change: `_preempted = await _safe_mark(...)`, then `if not _preempted and result.after_done is not None:` await the hook inside its own try/except that logs ERROR and captures to Sentry and never raises into the loop. The heartbeat task is already cancelled in a `finally` before this (line ~1363), so the hook runs outside the heartbeat.

**Test analog:** `analytics-service/tests/test_main_worker.py` `test_three_jobs_all_done` (lines 105-152): `mock_supabase.rpc.side_effect = _rpc_side_effect` returning a claim chain for `claim_compute_jobs_with_priority` and a mark chain otherwise, `patch("main_worker.get_supabase", ...)`, `patch("main_worker.dispatch", new=AsyncMock(return_value=DispatchResult(outcome=DispatchOutcome.DONE)))`, then `rpc_names.count("mark_compute_job_done") == N`. New tests give `DispatchResult(..., after_done=<AsyncMock>)` and assert it is awaited after the mark on success, NOT awaited when `_safe_mark` swallows a 55006, and that a hook raising does not propagate.

---

### `src/app/api/strategies/csv-finalize/route.ts` (DEBT-12 route)

**Analog (in-file):** the truth-table block and `enqueueCsvAnalyticsAfter`.

**The arm to remove/narrow** (lines 1683-1700):
```ts
    const computeInFlight =
      storedKpis !== null &&
      (typeof storedKpis.computation_status !== "string" ||
        storedKpis.computation_status === "computing");
    if (computeInFlight) {
      return refuse(
        "clock-safety: a compute job is in flight on a never-classified row (computation_status is not a measured terminal value), and its worker already snapshotted the pre-fill asset_class",
        "An earlier attempt in this wizard session had already saved this " +
          "strategy, and its metrics are being computed right now. ... ",
      );
    }
```
Research A4 recommendation: delete the measured `=== "computing"` refusal; keep a refusal only for the absent / non-string `computation_status` corner with its own reason and copy that does not say "being computed right now". Also rewrite the large comment blocks at ~1560-1640 and 1505-1535 that describe case 3 as a refusal (stale prose becomes false). Case 2 (`storedKpiPresent`) stays byte-unchanged.

**Refusal helper and fill flags** (lines 1270-1300, 1702-1722): `refuse(reason, humanMessage?)` and the fill setup `fillClassification = true; fillHumanMessage = "...so we applied them to it now. ..."`. The fill message already makes no promise of recomputed figures; leave it.

**Awaited enqueue, the helper to extract** (lines 2030-2132): currently `function enqueueCsvAnalyticsAfter(strategyId, fmt, opts): void { after(async () => { ... }) }` with the 40001 retry, `captureToSentry`, and the failed-placeholder write. Excerpt of the retry and error handling to keep:
```ts
      const { error: enqueueErr } = await retryOnceOnSerializationFailure(
        () =>
          admin.rpc("enqueue_compute_job", {
            p_strategy_id: strategyId,
            p_kind: "compute_analytics_from_csv",
            p_metadata: { source: "csv-finalize", fmt, correlation_id: opts.correlationId },
          }),
        (first) => { retried = true; console.warn(...); },
      );
      if (enqueueErr) {
        enqueueFailed = true;
        enqueueErrMessage = enqueueErr.message ?? "(no message)";
        enqueueLostRace = enqueueErr.code === "40001";
        captureToSentry(enqueueErr, { tags: { surface: "csv-finalize", step: "csv-analytics-enqueue" }, extra: { strategy_id: strategyId, correlation_id: opts.correlationId } });
      }
```
Extract the body of the `after(async () => {...})` into a plain `async function` that returns whether the enqueue failed; keep `enqueueCsvAnalyticsAfter` as `after(() => body())` for the fresh-create path so its behaviour is byte-unchanged (the `after-failloud` test pins it).

**Call site** (lines 2894-2900), the tail:
```ts
  if (args.dailyReturnsSeries.length > 0) {
    enqueueCsvAnalyticsAfter(outcome.strategyId, args.fmt, {
      logPrefix: args.logPrefix,
      correlationId: args.correlationId,
    });
  }
```
Branch on `outcome.fillClassification`: `await` the extracted function; on failure return the `CSV_PERSIST_FAIL` 503 envelope in the in-file shape:
```ts
      return NextResponse.json(
        {
          ok: false,
          code: "CSV_PERSIST_FAIL",
          human_message: "... that write did not land, so nothing was changed. Submit the same file again shortly; ...",
          debug_context: { strategy_id: outcome.strategyId },
          correlation_id: args.correlationId,
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
```
Copy for the new 503 must say the classification WAS applied but analytics could not be queued and a resubmit will retry (the resubmit takes the already-classified arm, which no-ops the UPDATE and re-issues the enqueue; verify that claim against the already-classified arm before writing it, it is the research's claim not a read of that arm). The empty-series arm (`args.rows.length === 0`) never enqueues; unchanged.

**AGENTS.md:** before touching `after()` usage read the relevant guide under the MAIN checkout's `node_modules/next/dist/docs/` (this worktree has no `node_modules`).

---

### `src/__tests__/csv-finalize-cross-submission-merge.test.ts` (vitest rewrite)

**Analog:** the same file's CASE 4 tests (lines 2576-2620 region). Harness already in place: `analyticsProbe.row`, `armNeverClassifiedRow()` (line ~2487), `armCommitted2024()`, `postWithMetadata(SERIES_2024, {...})`, `postTradesWithMetadata`, `flushAfter()` (line 356; runs the recorded `after()` callbacks), `enqueuedRpcNames()` (line 1293), `updateCalls`, `enqueueRpcMock` (hoisted, line 305), `afterCallbacks` (hoisted, line 329), `analyticsRowAllNull(status)` (line ~2461).

The two tests that pin today's 409 and must be rewritten: `"🔴 CASE 3: the row is still 'computing' — the fill is REFUSED..."` (line 2500) and `"🔴 CASE 3 on the EMPTY-SERIES arm too — one rule, both arms"` (line 2601). Template for the replacement (CASE 4 reading, lines 2533-2567):
```ts
    armNeverClassifiedRow();
    armCommitted2024();
    analyticsProbe.row = analyticsRowAllNull("failed");   // use "computing"

    const res = await postWithMetadata(SERIES_2024, { asset_class: "crypto", category_id: CATEGORY_ID });
    await flushAfter();

    expect(res.status, "...").toBe(200);
    expect(analyticsProbe.reads).toEqual([EXISTING_ID]);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].payload).toMatchObject({ asset_class: "crypto", category_id: CATEGORY_ID });
    expect(enqueuedRpcNames()).toContain("enqueue_compute_job");
```
New cases: awaited enqueue is observable BEFORE `flushAfter()` (assert `enqueueRpcMock` called without flushing, which distinguishes await from `after()`); enqueue returning `{ error }` yields 503 `CSV_PERSIST_FAIL` (error injection through `enqueueRpcMock.mockResolvedValueOnce`; see `csv-finalize-after-failloud.test.ts` lines 54, 116-160, 272 for the "enqueue RPC errors" driver); empty-series arm with `'computing'` fills and issues no enqueue; absent-status corner keeps its re-worded refusal; case 2 still 409. Update the file's stale block comment (lines 2430-2485) that documents case 3 as refuse.

Other vitest files in the set the research lists: `csv-finalize-concurrent-never-classified.test.ts`, `csv-finalize-after-failloud.test.ts`, `src/app/api/strategies/csv-finalize/route.test.ts`. Run all four after the change.

---

### `analytics-service/tests/` pytest additions (hop-1 capture, hop-2 restore, interleaving)

**Primary analog:** `tests/test_ledger_refresh_hop2_oracle.py`.
- Hop 1: `_run_derive(published_status=..., fail=...)` (lines 148-188) builds a marked job `{"id": "job-1", "kind": "derive_broker_dailies", "strategy_id": ..., "metadata": {"source": _MARKER, ...}}`, stubs the status read with `_stub_status_read`, patches via `_patches_with_combine`, and returns `(result, capture)`; `_enqueued_metadata(capture)` (lines 191-204) asserts exactly one `enqueue_compute_job` and returns its `p_metadata`. For the new key assert `meta.get("refresh_snapshot_job_id") == "job-1"` only when captured, and `capture["rpc_calls"]` shows `capture_refresh_snapshot` with `{"p_strategy_id": ..., "p_chain_job_id": "job-1"}` BEFORE the first series upsert (use `capture["ops"]` ordering: the RPC is recorded in `rpc_calls`, the series writes in `upserts`/`ops`; the planner may need to extend `_build_ctx`'s rpc recorder to add an ordered op, line 156). Retry test: drive the handler twice with the same `job["id"]` and assert the same chain id is passed both times (the once-per-chain mechanism itself is SQL-gated).
- Hop 2: `_runner_supabase(rows, row_status=..., row_warned=...)` (lines 266+) is a STATEFUL fake (what the runner writes is what the next read returns); extend with an `rpc` recorder and assert `restore_refresh_snapshot` is called once after the stamp on a final attempt, not on a non-final attempt, not when `_publish_snapshot is None`, not without a chain id; restore failure and `'no_snapshot'` never mask the original exception; failure injected at `_mark_complete`.
- Falsifiability docstring convention: each test class names "Neuter to redden: ..." (lines 54-60, 207-211). Copy it; PROOF-01 requires the RED line recorded verbatim in the SUMMARY.
- Census: `pytest tests/test_computing_started_at_stamp.py -x` must stay green with the five counts unchanged.

**DEBT-12 interleaving file (no direct analog):** model with a scripted fake DB applying U (the fill) at positions P<U<W, W<U<D, D<U, each with E absorbed / dropped / awaited, asserting the final persisted `periods_per_year` is 365 after the follow-on runs. Start from `_runner_supabase`'s stateful-fake pattern (lines 266-330) plus the `main_worker` dispatch harness above. Research is explicit: a mocked client cannot prove real concurrency, so the test is a deterministic event-sequence model and the summary must say so.

**Type gate** (CLAUDE.md agent-gates memory and research): `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`. Local mypy is not CI-equivalent (local 2.0.0 on Python 3.14 versus CI 2.4.0 on 3.12).

## Shared Patterns

### Fail-safe direction (anything unrecognised means no restore, loud path unchanged)
**Source:** `analytics_runner.py` `_publish_snapshot` gating (lines 1704-1723) and `_guard_failure_payload_inplace` early return (line 1743).
**Apply to:** the new restore helper, the capture gate in hop 1, the `refresh_snapshot_job_id` read in hop 2. A missing id, a non-uuid id, an absent attempts count, a missing snapshot: all take today's protected behaviour byte-unchanged; none ever restore speculatively.

### Writes through `db_execute`, never raw on the loop
**Source:** `services/db.py` `db_execute` (line 137) and the call sites above (`_enqueue_csv_analytics`, `_upsert_restore`).
**Apply to:** capture RPC, restore RPC, hook reads and the follow-on enqueue. Restore on the abort arm is `asyncio.shield(db_execute(...))` with the RPC inside the same closure (Pitfall 5).

### Read or IO failure before a write fails the job, programming errors propagate as themselves
**Source:** `job_worker.py` lines 14031-14048 and `_READ_PROGRAMMING_ERRORS`, `_read_failure_text`, `_capture_read_failure`; `HandlerIOUnavailable` family (lines 4579-4600).
**Apply to:** the hop-1 capture failure policy (new TRANSIENT exception). Hook failures in `main_worker` log ERROR plus Sentry capture and never raise into the loop.

### Service-role-only table and SECDEF function ACL
**Source:** `20261114130000_enqueue_dedup_record_retract.sql` STEP 1, 2, 4 and verify block; gate arms ACL-HELPER and TABLE in `test_enqueue_dedup_record_retract.sql` (lines 843-931).
**Apply to:** the new table and both functions, and their gate arms. EXECUTE for `service_role` only; `REVOKE ... FROM PUBLIC, anon, authenticated` restated with the full signature after the DDL.

### JOB-01 and JOB-07 static censuses
**Source:** `tests/test_computing_started_at_stamp.py` (reads dict literals only), `tests/test_job07_reaper_off_worker_loop.py` (no reaper identifier on the dispatch surface, string literals included).
**Apply to:** `analytics_runner.py` edits (use `.rpc`, no new `strategy_analytics` dict-literal write) and any log/comment text in `job_worker.py`/`main_worker.py` (describe, never name, the pg_cron reaper function).

### PROOF-01 neuter / RED / restore / cmp
**Source:** CONTEXT "Decided autonomously" and research PROOF-01 table.
**Apply to:** every new gate. Record edit, command, RED line, `cp` back from a byte backup, `cmp`, GREEN line verbatim in the plan SUMMARY. Never `git checkout`/`restore`/`stash` on uncommitted work. `WAIVED_CEILING` stays 0.

### V-3 migration rules and V-4 TODOS closure
**Source:** CLAUDE.md. Never `supabase db push`; the migration applies through `supabase-migrate.yml` on merge (apply-test then PROD, no human gate), so `migration-reviewer` and `rls-policy-auditor` must be clean BEFORE merge; no new data-reading `DO` guard (`scripts/lint-migration-data-dependence.mjs`); a pre-authorised baseline re-dump PR follows the PROD apply (memory: re-dumps pre-authorised). The closing plan deletes the two TODOS entries and names them in the CHANGELOG (CHANGELOG discipline: VERSION and package.json byte-equal, never write a CI skip token).

## No Analog Found

| File / piece | Role | Data Flow | Reason |
|---|---|---|---|
| `after_done` post-done hook body (class check + follow-on enqueue) | service | event-driven | No existing post-done callback on `DispatchResult`; the shape comes from research Mechanics 4-5 plus the `rpc`/`db_execute` idiom above. |
| DEBT-12 interleaving test harness | test | event-driven | No existing scripted-event model test; closest is the stateful fake `_runner_supabase`. |
| `strategy_analytics_series` with a `payload` column in the pg-lane | fixture | config | See Gaps. |

## Gaps and cautions for the planner

1. **pg-lane `strategy_analytics_series` has no `payload`.** The stand-in created by `scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql` is `(strategy_id UUID, kind TEXT, computed_at TIMESTAMPTZ)` and `CREATE TABLE IF NOT EXISTS` makes the real migration `20260428120919_strategy_analytics_series.sql` a no-op if fixture 03 ran first. No existing RED-UNDER-annotated gate seeds series payloads (the only gate that references that migration, `test_upsert_strategy_analytics_series_batch_privilege.sql`, has no `RED-UNDER-SETUP`). Wave 0 must add a fixture (probable `46-...`) or an apply ordering that gives the lane `payload JSONB` and the `(strategy_id, kind)` key. This is unmeasured: the pg-lane could not be run from this worktree (research A8).
2. **pg-lane `strategy_analytics` stand-in lacks the four snapshotted columns** except `data_quality_flags`; the gate's setup must apply `20260803150000` (series_completeness), `20261127200000` (unit_segments) and fixture 45 (metrics_json_by_basis).
3. **Research names `_is_marked_refresh_job`; the file has no such symbol.** Use `_entry_source` (bound inside `if not is_key_mode:`) or re-derive from `job.get("metadata")` as the chain edge does (`_job_metadata_out`).
4. **The three BEFORE UPDATE triggers on `strategy_analytics`** fire on the restore's UPDATE inside the SECDEF function. Read each trigger function before writing the restore, and give the gate an arm that restores through a real trigger set (the pg-lane fixture is a stand-in without the triggers, so the arm may only be provable on the local-stack lane, `sql-tests`; say so in the gate header as the dedup gate does for lanes).
5. **`_safe_mark`'s return is ignored today** at the DONE branch; the research's "returns False when confirmed" reading is right (False = mark succeeded, True = swallowed 55006). Naming in the hook code should avoid inverted booleans.
6. **Hop-2 attempts semantics (research A5)** are unverified: confirm in the claim function and a test that the claimed `job` dict carries the post-increment `attempts` before relying on `attempts >= max_attempts`.

## Metadata

**Analog search scope:** `supabase/migrations`, `supabase/migrations/down`, `supabase/tests`, `scripts/pg-lane/fixtures`, `analytics-service/services`, `analytics-service/main_worker.py`, `analytics-service/tests`, `src/app/api/strategies/csv-finalize`, `src/__tests__`.
**Files read for excerpts:** 12 (the dedup migration and rollback, the dedup SQL gate, `job_worker.py` (4 regions), `analytics_runner.py` (6 regions), `main_worker.py` (2 regions), `route.ts` (6 regions), `csv-finalize-cross-submission-merge.test.ts` (3 regions), `test_ledger_refresh_hop2_oracle.py`, `test_main_worker.py`, fixtures 03 and 45).
**Pattern extraction date:** 2026-12-09
