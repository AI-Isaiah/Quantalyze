# Phase 273: SYNCFAULTS - Pattern Map

**Mapped:** 2026-12-10
**Files analyzed:** 24 new or modified files in 18 table rows (4 SQL, 3 analytics services plus 1 for `job_worker.py`/`trade_resume.py`, 4 test modules, 7 census/script/test pins, 4 ship docs; the snapshot is generated, the ci-anti-skip contract file is conditional and not counted)
**Analogs found:** 24 / 24 files (23 exact or role-match, 1 partial: `test_mt5_two_process.py`). Three sub-pieces inside files have no analog (see "No Analog Found"); the locking CTE and the `jsonb_typeof` guard DO have in-repo analogs.

Every existing path named below was checked with `git ls-files` in the worktree (one batch of 23 paths for the SQL/service/test/script analogs, one earlier batch of 16 for services, tests and census files) and prints as tracked. No gitignored capability mirror is named. Paths that do not exist yet (new migration, new tests, the generated snapshot) are marked NEW or GENERATED.

Line numbers were re-resolved with `grep -n` or numbered `Read` output on 2026-12-10 at HEAD of `gsd/phase-273` (21a3807eb). Where a number came from RESEARCH and was not re-resolved it is marked "(RESEARCH, unverified)". Cite by symbol when a later plan edits the same file; the numbers drift.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/<ts>_clear_compute_job_seed_hold.sql` (NEW) | migration (SECDEF RPC) | CRUD (fenced single-statement metadata write) | `supabase/migrations/20261128120000_compute_job_seed_hold.sql` | exact |
| `supabase/migrations/down/<ts>-rollback.sql` (NEW) | migration (rollback) | batch (manual DROP) | `supabase/migrations/down/20261128120000-rollback.sql` | exact |
| `supabase/tests/test_clear_compute_job_seed_hold.sql` (NEW) | test (SQL gate, RED-UNDER twins) | request-response | `supabase/tests/test_compute_job_seed_hold.sql` | exact |
| `supabase/schema/functions/clear_compute_job_seed_hold.sql` (GENERATED) | config (snapshot) | transform | `supabase/schema/functions/set_compute_job_seed_hold.sql` | exact (never hand-edit) |
| `analytics-service/services/trade_resume.py` `load_strategy_seed_hold` (MOD) | service (reader) | CRUD (read) | itself (HEAD body) + `load_strategy_fills_reread_bound` sibling in the same file | exact |
| `analytics-service/services/job_worker.py` `run_sync_trades_job` (MOD) | service (job handler) | request-response + event-driven | itself: seed-hold block `:2570-2621`, provisional bound write `:2645-2757` | exact |
| `analytics-service/services/job_worker.py` `CLEAR_SEED_HOLD_RPC` const (MOD) | config | n/a | `SEED_HOLD_RPC` `:455` | exact |
| `analytics-service/tests/test_seedhold_bound.py` (MOD) | test | request-response (two-run harness) | itself (`JobsStore`, `FlakyBounds`, `_run`, `_verdict`, `TestSeedHoldHandOff`, `TestSeedHoldMechanism`) | exact |
| `analytics-service/services/mt5_xlease.py` (MOD: `peek`, own-record registry, reset) | service (lease client) | request-response (RPC poll) | itself: `XLeaseBackend`, `_PostgrestXLeaseBackend`, `acquire_terminal_xlease`, `_reset_xlease_state_for_tests` | exact |
| `analytics-service/services/mt5_concurrency.py` `mt5_terminal_lease` (MOD) | service (context manager) | event-driven | itself `:559` (`before = mt5_terminal_holder(...)`) | exact |
| `analytics-service/services/mt5_client.py` (MOD: one drop function) | service (registry owner) | transform (in-process state) | `_note_terminal_holder` `:745-807` (drops settled when holder changes) + `_reset_mt5_epochs_for_tests` | role-match |
| `analytics-service/tests/xlease_fakes.py` (MOD: `peek` on both fakes, `acquired_at`) | test (double) | request-response | itself (`GrantingXLeaseBackend`, `FakeXLeaseBackend`, `_Row`) | exact |
| `analytics-service/tests/test_mt5_xlease.py` (`_ScriptedBackend` MOD: gains `peek`; `_FailFastThenHang` inherits from the fake) | test (double) | request-response | `xlease_fakes.py` | role-match |
| `analytics-service/tests/test_mt5_two_process.py` (NEW) | test (subprocess two-process) | request-response over pipes | `tests/test_mt5_concurrency.py::test_importing_leaf_does_not_import_job_worker` (`:176-205`) | partial (subprocess form only; no stdin-driven child exists) |
| `scripts/mutation-floors.mjs` | config (census) | n/a | Phase 280 ship `17ed34853` edit | exact |
| `src/__tests__/gate-family-meta.test.ts`, `lint-sql-gates.test.ts`, `mutation-annotation-parser.test.ts`, `mutation-runner-floors.test.ts` | test (census pins) | n/a | Phase 280 ship `17ed34853` edits | exact |
| `scripts/baseline-content-drift-check.mjs` (`COMPARED_FLOOR`), `scripts/dump-sql-functions.ts` (`NAME_SET_RATCHET`) | config (census) | n/a | Phase 280 ship `17ed34853` edits | exact (re-measure first, see Census) |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` (ship) | docs | n/a | Phase 280 ship `17ed34853` | exact |

## Pattern Assignments

### `supabase/migrations/<ts>_clear_compute_job_seed_hold.sql` (migration, fenced single-statement merge)

**Analog:** `supabase/migrations/20261128120000_compute_job_seed_hold.sql` (read in full, 162 lines).

Copy the whole skeleton: header prose (WHY / WHAT IT DOES / WHY ONE STATEMENT / WHAT IT DOES NOT DO / ACL / rollback pointer), `SET LOCAL lock_timeout = '3s';`, plain `CREATE FUNCTION` (a new name so a collision fails loud), `COMMENT ON FUNCTION`, `REVOKE ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO service_role`, catalogue-only verify `DO` block.

**Function header and guard** (lines 74-88):
```sql
CREATE FUNCTION public.set_compute_job_seed_hold(
  p_job_id      uuid,
  p_claim_token uuid,
  p_floor_ms    bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF p_floor_ms IS NULL OR p_floor_ms < 0 THEN
    RAISE EXCEPTION 'set_compute_job_seed_hold: p_floor_ms must be a non-negative epoch-millisecond value (got %)', p_floor_ms
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
```

**Claim fence (copy the three predicates verbatim into the clear's `me` CTE)** (lines 96-99, same fence as `set_compute_job_progress`):
```sql
   WHERE id = p_job_id
     AND claim_token IS NOT DISTINCT FROM p_claim_token
     AND claim_token IS NOT NULL
     AND status = 'running';
  RETURN FOUND;
```
For the clear, RESEARCH Pattern 2 sketch uses `me` (the fenced running row names the strategy) then `tgt` (all of that strategy's `sync_trades` rows carrying the key, `ORDER BY j.id FOR UPDATE`) then a single `UPDATE ... SET metadata = c.metadata - 'seed_hold_ms'`. RESEARCH marks that SQL ASSUMED and not run on Postgres; the SQL gate on the local-stack lane is its first execution.

**ACL + verify block** (lines 110-156). Copy unchanged except names; keep it catalogue-only (pg_proc, `prosecdef`, `proconfig`, `has_function_privilege` for service_role/anon/authenticated, `aclexplode` for PUBLIC grantee 0). `scripts/lint-migration-data-dependence.mjs` refuses a data-reading `DO` guard, so the verify block must read no table.

**Core-pattern analog for the locking CTE feeding one `UPDATE` (this IS an in-repo precedent):** `supabase/schema/functions/reclaim_stuck_compute_jobs.sql:30-50` (`WITH old AS (SELECT ... ORDER BY claimed_at LIMIT 500 FOR UPDATE SKIP LOCKED), upd AS (UPDATE compute_jobs cj SET ... FROM old WHERE cj.id = old.id RETURNING ...)`), and `reset_stalled_compute_jobs.sql:51-62` and `:98-109` are the same shape. Excerpt (`reclaim_stuck_compute_jobs.sql:30-50`):
```sql
  WITH old AS (
    SELECT id,
           claim_token AS old_claim_token
      FROM compute_jobs
     WHERE status = 'running'
       AND claimed_at IS NOT NULL
       AND claimed_at < (now() - p_older_than)
     ORDER BY claimed_at
     LIMIT 500
     FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE compute_jobs cj
       SET status          = 'pending',
           ...
      FROM old
     WHERE cj.id = old.id
    RETURNING cj.id, ...
```
Differences the clear must NOT inherit: (a) `SKIP LOCKED` and `LIMIT 500` are for a queue sweep; the clear must lock every matching row of the strategy in a deterministic `ORDER BY j.id` pass and wait (no `SKIP LOCKED`), so a locked mark row is never silently left behind and the order matches the fan-in cascade (Pitfall 4); (b) the clear's first CTE is the claim-token fence (`me`), which the sweeps do not have. Lock-order reference for migration-reviewer: `supabase/schema/functions/_fan_in_lock_rows.sql` locks in `ORDER BY depth.d, j.id ... FOR UPDATE OF j`, and `mark_compute_job_failed.sql:216` calls it.

**Core-pattern analog for the guarded numeric cast (T5, a string/array/scalar/JSON-null mark must not abort the clear):** `supabase/schema/functions/_scoring_weight_overrides_is_valid.sql:48-53` and `supabase/schema/functions/commit_scenario_batch.sql:349-352`:
```sql
         WHERE jsonb_typeof(kv.value) <> 'number'
            OR CASE
                 WHEN jsonb_typeof(kv.value) = 'number'
                 THEN (kv.value::text)::numeric NOT BETWEEN 0.5 AND 1.5
                 ELSE false
               END
```
```sql
               WHEN jsonb_typeof(e.poll_meta->'row_count') IS DISTINCT FROM 'number' THEN NULL
               WHEN (e.poll_meta->>'row_count')::numeric < 0 THEN NULL
```
Both use a `CASE` to keep the cast behind the type test, which is the form RESEARCH's sketch uses (`CASE WHEN jsonb_typeof(j.metadata->'seed_hold_ms') = 'number' THEN (j.metadata->>'seed_hold_ms')::numeric >= p_recorded_ms ELSE TRUE END`). The combination (this guard inside a locking CTE feeding an `UPDATE`) is still untested SQL: RESEARCH marks it ASSUMED, and it auto-applies to PROD on merge, so the local-stack SQL gate is the first execution.

**Timestamp:** `origin/main` newest migration is `20261207120000_prod_prober_dispatch.sql`. Pick strictly after `max(PROD ledger tip, origin/main tip, every open phase's migration)`, and re-pick from `origin/main` immediately before the single CI run. Neither the PROD tip nor other worktrees' unpushed migrations were measured (RESEARCH A5).

**Do not** edit `set_compute_job_seed_hold` or migration 20261128120000. Its nine-arm gate `RED-UNDER-M` twins `edit` that migration file by path (`"file":"supabase/migrations/20261128120000_compute_job_seed_hold.sql"`), so touching it breaks the shipped gate.

---

### `supabase/migrations/down/<ts>-rollback.sql` (rollback, manual)

**Analog:** `supabase/migrations/down/20261128120000-rollback.sql` (52 lines). Copy: banner naming the manual, off-auto-apply status; WHAT IT UNDOES; CALLERS FIRST (revert the worker's clear call before dropping, noise not data loss); WHAT ROLLING BACK COSTS (marks already written stay and age out); the paragraph "THE MIGRATION LEDGER ROW IS LEFT IN PLACE" (supabase_migrations row stays, `supabase migration repair --status reverted <ts>`).

**Core** (lines 35-52):
```sql
BEGIN;

SET lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.set_compute_job_seed_hold(uuid, uuid, bigint);

-- Catalogue-only check: the function is gone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE proname = 'set_compute_job_seed_hold'
                AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'Rollback 20261128120000: set_compute_job_seed_hold still exists after the DROP';
  END IF;
  RAISE NOTICE 'Rollback 20261128120000: set_compute_job_seed_hold dropped.';
END $$;

COMMIT;
```
The rollback must name `clear_compute_job_seed_hold(uuid, uuid, bigint)` (signature per RESEARCH; planner may change the third type). Its comment also needs to stop naming `[257-SEEDHOLD-DOUBLE-FAULT]` if that id is deleted from `TODOS.md`: the existing rollback comment line 17 names "the named double-fault residual"; RESEARCH Open Question 4 says grep the repo (not only `TODOS.md`) for that id at ship. At the time of this mapping the id string appears only in `CHANGELOG.md`, `TODOS.md` and `analytics-service/tests/test_seedhold_bound.py` outside `.planning/` (no hit under `supabase/`).

---

### `supabase/tests/test_clear_compute_job_seed_hold.sql` (SQL gate, 9-ish twinned arms)

**Analog:** `supabase/tests/test_compute_job_seed_hold.sql` (362 lines, read in full).

**Header contract to copy** (lines 1-71): arm list "LISTED and EXECUTED in this order; the order is LOAD-BEARING"; every identity carries a digit; every `TEST FAILED (N)` raise sits DIRECTLY in the DO body (the mutation runner reads an identity only from a single-frame `inline_code_block` raise); pg_temp helpers return values and never raise an identity; **no completion sentinel notice** (moves the SENTINEL_FLOOR census); `BEGIN; ... ROLLBACK;`; `now()` is frozen so "unchanged" is asserted with `ctid` plus metadata; `RED-UNDER-SETUP` apply list.

**RED-UNDER-SETUP** (line 71; replace the last entry with the new migration, keep the rest):
```
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","supabase/migrations/20260515114555_compute_jobs_claim_token_fencing.sql","supabase/migrations/20261128120000_compute_job_seed_hold.sql"]}
```
The clear's gate needs `set_compute_job_seed_hold` applied too if it seeds marks through it (or seeds marks as raw metadata through the helper, which needs only the table). Add the new migration last.

**Seeding helper (copy, extend to take a strategy so several rows can share one strategy)** (lines 79-102):
```sql
CREATE FUNCTION pg_temp.sh_job(p_status text, p_token uuid, p_meta jsonb) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_user  uuid := gen_random_uuid();
  v_strat uuid;
  v_job   uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email)
    VALUES (v_user, 'sh-' || v_user || '@invalid.local');
  INSERT INTO public.profiles (id, display_name)
    VALUES (v_user, 'sh') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.strategies (user_id, name)
    VALUES (v_user, 'sh-strat') RETURNING id INTO v_strat;
  INSERT INTO public.compute_jobs (id, kind, strategy_id, status, claim_token, metadata)
    VALUES (v_job, 'sync_trades', v_strat, p_status, p_token, p_meta);
  RETURN v_job;
END
$f$;
```
**Constraint the clear's gate hits and 257's did not:** one in-flight job per strategy and kind (header line 53-55: "one job per row (one in-flight job per strategy and kind)"). The clear's arms need MANY `sync_trades` rows of ONE strategy (one `running` plus several `done`/`failed_final`/`failed_retry`), so the helper must take a `p_strategy` param and the extra rows must be finished statuses (the in-flight unique index excludes `done`, `failed_final`, `failed_retry`, per RESEARCH Pattern 1). `sh_ctid` / `sh_meta` helpers (lines 99-109) copy unchanged.

**Arm template, ACL arm with a post-apply `sql` twin** (lines 141-175): `RED-UNDER-M: {"arm":"1","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.clear_compute_job_seed_hold(uuid, uuid, bigint) TO authenticated"}]}`. The comment explains why: the migration's own verify block pins the ACL, so an `edit` widening the GRANT would abort the apply.

**Arm template, `edit` twin** (arm 3, line 208):
```
-- RED-UNDER-M: {"arm":"3","apply":[{"kind":"edit","file":"supabase/migrations/20261128120000_compute_job_seed_hold.sql","find":"     AND claim_token IS NOT DISTINCT FROM p_claim_token","replace":"     AND TRUE","occurrences":1}]}
```
Point `file` at the NEW migration and make every `find` string unique-once in it (`occurrences":1`).

**Layered twin** (arm 9, line 348) for an arm whose only edit also trips earlier arms: `"neuter":[{"arm":"3"},{"arm":"4"},{"arm":"5"}]`.

**Input-guard arm** (arm 7, lines 294-322): loop of NULL / negative raising SQLSTATE 22023 with `GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE`, ctid + metadata unchanged, then the accepted boundary value (0).

**Single-statement-shape arm** (arm 8, lines 333-340): comment-stripped `pg_get_functiondef` counted for `compute_jobs`. **Does not copy over as written**: the clear's CTE form mentions `compute_jobs` several times (the `me` fence, the `tgt` lock, the `UPDATE`). The planner must restate the shape pin (for example: exactly one `UPDATE`, no `PERFORM`, no `SELECT ... INTO` of metadata) rather than the "exactly 1 mention" count.

Arm list per RESEARCH (planner may reorder; each arm needs its own twin): catalogue/ACL; clears marks at or above the floor and keeps marks below; keeps every other metadata key; stale token / NULL token / non-running status clear nothing; non-object metadata untouched; another strategy's rows untouched; another kind's rows untouched; malformed marks cleared (string, array, scalar, JSON null: the CASE-guarded cast, T5); input guard 22023; single-statement shape; unknown job id.

---

### `supabase/schema/functions/clear_compute_job_seed_hold.sql` (generated snapshot)

**Analog:** `supabase/schema/functions/set_compute_job_seed_hold.sql`. First line: `-- @generated by scripts/dump-sql-functions.ts — DO NOT EDIT BY HAND.` then `-- source migration: <basename>`. Produced by `npm run schema:functions`, verified by `npx tsx scripts/dump-sql-functions.ts --check`. Never hand-write it. The Python parity test reads it (see below), so it must exist in the same commit as the worker change.

---

### `analytics-service/services/trade_resume.py` `load_strategy_seed_hold` (reader redesign)

**Analog:** the HEAD body at `:202-264` plus its sibling `load_strategy_fills_reread_bound` (same file, `:140`; the module's other top-level functions are `high_water_floor_iso` `:31`, `load_strategy_high_waters` `:44`, `load_strategy_fill_high_water` `:96`) for the `try/except` and `rows()` idiom.

**What stays (copy exactly):** signature `-> tuple[int | None, str | None, bool]`, `parse_seed_hold` guard (`:192-199`, `type(value) is int and value >= 0`), the three return shapes, NEVER RAISES with the `except Exception` tail (`:258-264`), and the malformed ERROR log (`:251-256`).

**What changes** (HEAD `:229-257` is the part replaced):
```python
        result = (
            supabase.table("compute_jobs")
            .select("metadata")
            .eq("strategy_id", strategy_id)
            .eq("kind", "sync_trades")
            .eq("status", "done")
            .order("claimed_at", desc=True)
            .limit(1)
            .execute()
        )
        found = rows(result)
        if not found:
            return None, None, False
        metadata = found[0].get("metadata")
        if not isinstance(metadata, dict) or SEED_HOLD_KEY not in metadata:
            return None, None, False
```
becomes (RESEARCH Pattern 1, prototype-measured): no `status` filter, no `order`/`limit`, `.select("id, metadata")`, iterate every row, skip rows without the key, collect `parse_seed_hold` results, set `bad` on any invalid value, return `(min(marks) if marks else None)`, or the existing malformed tuple when `bad`. The docstring paragraph "Only a `done` row is read (research V3)" must be rewritten with a dated INTENT CHANGE note.

**Production filter is ASSUMED (RESEARCH A1):** `.not_.is_("metadata->seed_hold_ms", "null")`. The repo already filters jsonb paths with `.eq("metadata->>mode", ...)` at `services/okx_archive_fills_chain.py:217` (`.eq("metadata->>mode", FILLS_APPLY_MODE)`). The first task must print the built URL or run it on the local-stack lane. Whatever filter ships, `_JobsQuery` in `tests/test_seedhold_bound.py` must implement the exact same filter (Pitfall 6) or every arm is vacuous.

**Constant comment** (`:184-189`) names the cross-language contract with migration 20261128120000; extend it for the clear RPC.

---

### `analytics-service/services/job_worker.py` `run_sync_trades_job` (clear call)

**Analog:** itself. Two touch points.

**1. State init** beside `_bound_read = False` (`:2317`) and `_hold_read_failed = False` (`:2325`): add `_hold_consumed` (bool) and `_consumed_unclamped_min` (`int | None`). The hold block only runs when `fills_since_ms is not None`, so these must exist before it (RESEARCH Code Examples).

**2. Hold block** `:2570-2621`. The existing read and combine (copy these lines' shapes; capture the UNCLAMPED minimum before the reach clamp is applied):
```python
                    if fills_since_ms is not None:
                        _hold_ms, _hold_err, _hold_malformed = await db_execute(
                            lambda: load_strategy_seed_hold(ctx.supabase, strategy_id)
                        )
                        if _hold_err is not None and not _hold_malformed:
                            ... return DispatchResult(
                                outcome=DispatchOutcome.FAILED,
                                error_kind="transient",
                                error_message="sync_trades: the seed-hold read failed",
                            )
                        _hold_read_failed = _hold_err is not None
                        ...
                        _hold_terms = [
                            t for t in (_hold_ms, _own_hold_ms) if t is not None
                        ]
                        if _hold_read_failed and _reach_anchor_ms is not None:
                            _hold_terms.append(_reach_anchor_ms)
                        if _hold_terms and min(_hold_terms) < fills_since_ms:
                            fills_since_ms = min(_hold_terms)
```
The reach clamp (Pitfall 2, `hold = max(mark, _reach_anchor_ms)`) is NEW code in this block; the epilogue's `"-infinity"` reasoning at `job_worker.py:3000-3010` is its precedent.

**3. Clear call** after the provisional bound write returns owned. The anchor is the `else:` of the `try`/`except` at `:2734` (`else: if not _bound_owned: ...`). The new `if _bound_owned and _hold_consumed:` block goes in that `else` after the orphan branch. Its error-handling idiom is the failed seed-hold write at `:2717-2733`:
```python
                        try:
                            _hold_owned = await db_execute(_write_seed_hold)
                        except Exception as hold_exc:  # noqa: BLE001
                            logger.error(
                                "sync_trades: could not write the seed-hold mark for strategy "
                                "%s (%s) after the re-read bound write failed; ...",
                                strategy_id, type(hold_exc).__name__,
                            )
```
and its RPC closure shape (`:2706-2715`):
```python
                        def _write_seed_hold() -> bool:
                            res = ctx.supabase.rpc(
                                SEED_HOLD_RPC,
                                {
                                    "p_job_id": job["id"],
                                    "p_claim_token": job.get("claim_token"),
                                    "p_floor_ms": _provisional_unread_ms,
                                },
                            ).execute()
                            return bool(res.data)
```
The claim token is passed UNCONDITIONALLY (comment `:2702-2704`: gating on `WORKER_FENCE_V2` would switch the mark off with the kill switch). Log strategy id and exception class only, never exception text (pinned by `test_a_failed_seed_hold_write_is_logged_and_the_run_finishes`, `test_seedhold_bound.py:771-793`). The clear floor is `max(0, min(_provisional_unread_ms, _consumed_unclamped_min))`, `0` for a malformed-only read, never negative (Deribit seed can be `-1`).

**4. RPC name constant.** Copy `SEED_HOLD_RPC` at `:448-455`, including its "cross-language contract" comment, as `CLEAR_SEED_HOLD_RPC: Final[str] = "clear_compute_job_seed_hold"`:
```python
SEED_HOLD_RPC: Final[str] = "set_compute_job_seed_hold"
```

**Do not touch** `_fetch_raw_trades_okx` (firing `[255-OKX-BEGIN-REACH-PROBE]`'s trigger) or the Phase 232 seed rule.

---

### `analytics-service/tests/test_seedhold_bound.py` (TODO-02 arms)

**Analog:** itself (1242 lines, read `:1-640`, `:706-815`, `:940-985`).

**Harness pieces to extend, not replace:**
- `FlakyBounds` (`:204-223`), `PERSISTENT = 99` (`:226`): a bound store raising while `fail_next > 0`.
- `JobsStore` (`:229-302`): `_add`, `row`, `start`, `finish`, `add_row`, `reclaim`, `rpc`. Add `clear_rpc` modelling the SQL fence (running row, non-NULL equal token) and stripping the key from every row of the strategy whose mark is `>= p_recorded_ms` or not an int. `JobsStore.rpc` hard-codes `{**row["metadata"], SEED_HOLD_KEY_NAME: payload["p_floor_ms"]}` (`:295`); the new RPC is a separate method.
- `_JobsQuery` (`:305-349`) supports `select`, `eq`, `in_`, `order`, `limit` only. The reader no longer orders/limits, but it needs whatever filter production uses (`not_`/`is_` or a Python-side filter). **The fake must apply the same filter** (Pitfall 6).
- `_wire` (`:352-370`): routes `table("compute_jobs")` and one RPC name. Add a second `if name == CLEAR_SEED_HOLD_RPC_NAME: return jobs.clear_rpc(payload)` branch beside it (`:363-366` shape).
- `_as_job` (`:373-390`): gives each run a distinct job id, token and the claimed row's own metadata.
- `_run` (`:401-429`), `_premise_run1` (`:451-460`), `_verdict` (`:463-473`).

**Autouse clock** (`:185-188`); the (a2) moving-clock arm re-pins `ex._now_ms` per run with `monkeypatch.setattr(ex, "_now_ms", ...)`:
```python
@pytest.fixture(autouse=True)
def _pinned_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS)
```
A new test module outside this file does NOT get this fixture (Pitfall 7); keep new arms in this module.

**Marker removal** (`:191-201`, `:536`, `:544`): the two `marks=RESIDUAL_DOUBLE_FAULT` params become unmarked.
```python
    pytest.param("okx", "set", "C", marks=RESIDUAL_DOUBLE_FAULT, id="okx-set-C"),
    ...
    pytest.param("bybit", "set", "C", marks=RESIDUAL_DOUBLE_FAULT, id="bybit-set-C"),
```
Add a NEW strict marker for case (iii) with the same shape as the existing one (`strict=True, raises=AssertionError`, reason naming `[273-SEEDHOLD-TRIPLE-FAULT]`). The old constant's reason text ("hides any earlier mark", "[257-SEEDHOLD-DOUBLE-FAULT]") is stale after the fix; rename it for the (iii) arm rather than keep the old text.

**New `failed_retry`-row arm (the shape that drove the founder's "Every status" ruling; RESEARCH item 2b):** a marked row waits in `failed_retry` while a NEWER row B runs first. The two-row scaffolding to copy is `test_an_older_rows_retry_mark_outranks_a_newer_done_row` (`:668-706`): `jobs.add_row("job-A", "failed_retry", {})`, `jobs.add_row("job-B", ...)`, `jobs.reclaim("job-A", "tok-A2")`, `_run(... start=False)`, then `jobs.finish(...)`, `bounds.fail_next = 0`, a final run, and `_verdict(label, r2.out, RUN1_WALK_MS)`. The new arm differs in that row A must END in `failed_retry` with its mark written (so `jobs.finish("job-A", "failed_retry")` after a run-1 style write, as the retry arms do at `:646-647`) and row B, created later, runs first with the RPCs recovered and a daily row stored; the verdict is A's walk start. It is RED under the literal "newest mark across `done` and `failed_final`" reader and GREEN under the every-status reader; RESEARCH measured 4/4 RED vs 80 passed.

**New case (iii) arm (strict xfail under the new marker):** copy the intervening-run scaffolding of shape C (`:584-606`): `bounds.fail_next = PERSISTENT` and `jobs.rpc_error = RuntimeError("seed hold write failed")` set BEFORE run 1 (so the provisional bound write, the mark write and the epilogue bound write all fail in ONE run with no earlier mark), restore them in a `try/finally` (`:590-598` shows the idiom), finish run 1, store `DAILY_MOVED`, recover (`bounds.fail_next = 0`), run 2, `_verdict(label, r2.out, _run1_walk_ms(venue, state))`. Parametrize okx/bybit by `set`/`first` (RESEARCH measured 4/4 RED at HEAD; the `nullseed` state is GREEN via the Phase 232 bootstrap anchor). Mark it with the new strict marker (`strict=True, raises=AssertionError`) like `RESIDUAL_DOUBLE_FAULT` (`:192-201`).

**New `failed_final`-with-mark arm (shape E):** extend `_HANDOFF_PARAMS` (`:533-550`) or add a sibling test. Run-1 shape to copy is `TestSeedHoldHandOff.test_an_intervening_row_never_hides_run1_hold` (`:555-618`): run 1 with `FlakyBounds(PERSISTENT)` (mark written), then `jobs.finish("job-run1", "failed_final")` instead of `"done"`, the cron-style daily row (`carried_rows = [*rows, DAILY_MOVED]`), `bounds.fail_next = 0`, run 2, then `_verdict(label, r2.out, _run1_walk_ms(venue, state))`.

**Intent-change note to copy (`:579-583`):** the existing arms record a dated `INTENT CHANGE 2026-11-28 (Phase 257 review WR-R2-01)` comment where they re-specify behaviour. B and D comments say the row "ends `failed_retry`, which the `done`-only reader skips"; that sentence goes stale with the new reader and needs its own dated INTENT CHANGE.

**Mechanism-test idioms to copy for the clear arms** (`TestSeedHoldMechanism`, `:736-815`):
- clean run writes no RPC: `assert jobs.rpc_calls == []` (`:750`), extended so a run that read no mark also writes no clear;
- orphan answer: `bounds.owned = False` (`:758`);
- failed write logged, text not leaked: `caplog.at_level(logging.WARNING, logger=HOLD_LOGGER)`, `assert "RuntimeError" in text and STRATEGY_ID in text`, `assert "secret-detail-from-the-database" not in text`;
- log filter helper `_seed_hold_errors` (`:721-726`) is `startswith(...)` on the message; add a sibling for the clear's ERROR.

**Python-to-SQL parity pin** (`:712-715`, `:729-734`, `:948-961`):
```python
SNAPSHOT_PATH = (
    Path(__file__).resolve().parents[2]
    / "supabase" / "schema" / "functions" / "set_compute_job_seed_hold.sql"
)
_PARITY_NAMES = [jw.SEED_HOLD_RPC, tr.SEED_HOLD_KEY, "p_job_id", "p_claim_token", "p_floor_ms"]
...
    def test_parity_detects_a_misspelled_copy(self) -> None:
        sql = SNAPSHOT_PATH.read_text()
        misspelled = [n[:-1] + "x" for n in _PARITY_NAMES]
        assert _names_missing_from(sql, misspelled) == misspelled
```
Copy as a second pair for `clear_compute_job_seed_hold.sql` with names `[jw.CLEAR_SEED_HOLD_RPC, tr.SEED_HOLD_KEY, "p_job_id", "p_claim_token", "p_recorded_ms"]`, including the "can fail" misspelling twin.

**Module docstring NEUTER block** (`:70-131`) is the PROOF-01 record format: `Hn in <file>, <exact edit> (<meaning>): <test ids> go RED.` H2 (`:100-101`) and H3 (`:102-104`, `.eq("status", "done")` becomes `.in_(...)`) are stale after the reader change and must be re-pointed (RESEARCH "Deprecated/outdated"). Add N1 to N4 for this phase (RESEARCH test-harness item 7). Restore method in the docstring and the plan SUMMARY: `cp` from a byte backup, then `cmp`; never `git checkout`, `restore` or `stash`.

**Existing numbers to hold:** module at HEAD is `70 passed, 2 xfailed`; `72 passed` with markers ignored under the prototype reader (RESEARCH measurements). The 24-arm matrix and 16 mechanism pins must stay unchanged.

---

### `analytics-service/services/mt5_xlease.py` (peek, own-record, reset)

**Analog:** itself.

**Backend seam** (`:208-217`): add `peek` to the protocol:
```python
class XLeaseBackend(Protocol):
    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool: ...
    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool: ...
    async def release(self, digest: str, token: uuid.UUID) -> bool: ...
```

**Production backend** (`_PostgrestXLeaseBackend`, `:220-278`). Pattern to copy: the client is resolved AT CALL TIME and the work goes through `db_execute`:
```python
    async def _call(self, rpc_name: str, params: dict[str, Any]) -> bool:
        client = self._client if self._client is not None else get_supabase()

        def _rpc() -> Any:
            return client.rpc(rpc_name, params).execute()

        result = await db_execute(_rpc)
```
`peek` is a table SELECT, not an RPC: `client.table("mt5_terminal_leases").select("owner_token, holder, site, acquired_at").eq("terminal_digest", digest)`. `service_role` holds `SELECT` on that table only (migration `20261126140000_mt5_terminal_lease.sql:92-93`). It must never raise: an error or missing table returns "unknown" (RESEARCH Design 1).

**Acquire loop hooks** in `acquire_terminal_xlease` (`:652-844`). Existing state: `refusals = 0` at `:684` (`refusals += 1` at `:747` on a refused answer). Splice points: pre-read before the loop's first `backend.acquire(...)` call (`new_call = asyncio.ensure_future(backend.acquire(digest, token, holder_n, site_n, ttl_s))`, `:714-715`); a refused acquire (`refusals`) already proves a foreign token held it; post-grant read after the `if granted_sends: ... break` (`:748-751`) and before the `XLeaseHold(...)` construction at `:834`. The `mt5_xlease_waited` event (`if refusals:` at `:815`, to `:833`) "IS A CONTRACT": do not change its name or extra keys.

**Reset hook** (`:416-431`): any new per-terminal own-record registry is cleared in `_reset_xlease_state_for_tests`, which `mt5_concurrency.reset_terminal_state_for_tests` (`:348`) already calls:
```python
def _reset_xlease_state_for_tests() -> None:
    for task in list(_CLEANUP_TASKS):
        ...
    _CLEANUP_TASKS.clear()
    global _UNAVAILABLE_LAST_LOGGED
    _UNAVAILABLE_LAST_LOGGED = None
```

**Logging rule (T-153.3-20 / T12):** counts and closed literals only, never key, host, port, digest or account. The existing no-leak log idiom is the `mt5_terminal_lease: gave up waiting for the terminal after %.1fs` warning at `mt5_concurrency.py:497` and `:537` (bound only, never key, host, port or queue depth).

---

### `analytics-service/services/mt5_concurrency.py` `mt5_terminal_lease` (invalidation)

**Analog:** itself. The splice is between the acquire's `except` arms and the holder read (`begin_mt5_lease_occupancy` at `:557`, `before = ...` at `:559`):
```python
    token = begin_mt5_lease_occupancy(terminal_key)
    holder_token = begin_mt5_lease_holder(holder)
    before = mt5_terminal_holder(terminal_key)
```
The foreign-hold drop goes BEFORE `before = ...`, so `before` reads `None` after the drop and the handover recorder at the end (`:613-619`) writes `previous_holder = HOLDER_UNKNOWN`:
```python
        after = mt5_terminal_holder(terminal_key)
        if after is not None and after != before:
            await record_mt5_terminal_handover(
                previous_holder=before or HOLDER_UNKNOWN,
                incoming_holder=after,
                site=site or HOLDER_UNATTRIBUTED,
            )
```
That effect is stated in RESEARCH Design 6 and needs its own arm. The drop must be one function in `mt5_client.py` (the registries are module-private); do not reach into `_MT5_TERMINAL_HOLDERS` from `mt5_concurrency`.

The finally-block ordering comment (`:574`, "ORDER IS LOAD-BEARING") must not be disturbed; nothing here changes release order.

---

### `analytics-service/services/mt5_client.py` (one registry-drop function)

**Analog:** `_note_terminal_holder` (`:745-807`), which already drops the settled record when a different holder is stamped. Copy its comment style and its reasoning ("Dropping a claim is always the safe direction (a re-wait), so no lock is needed beyond the GIL"):
```python
    if _MT5_TERMINAL_HISTORY_SETTLED.get(terminal_key, holder) != holder:
        _MT5_TERMINAL_HISTORY_SETTLED.pop(terminal_key, None)
    _MT5_TERMINAL_HOLDERS[terminal_key] = holder
```
Registries and their declaration lines: `_MT5_TERMINAL_HOLDERS: dict[str, str]` `:723`, `_MT5_TERMINAL_RELAUNCH_DEBT: set[str]` `:843`, `_MT5_TERMINAL_HISTORY_SETTLED: dict[str, str]` `:885`, `_MT5_TERMINAL_SCRUB_OWED: set[str]` `:984`. `mt5_history_wait_due` (`:941-962`) is False only when holder is real, equals `mt5_terminal_holder` and equals the settled record; its docstring says it MUST be called before `login()`.

**Founder ruling 2026-12-10 ("Two only"):** the new function pops `HOLDERS` and `HISTORY_SETTLED` only. Relaunch debt and scrub-owed are NOT cleared, and a test pins both survive. Readers that make a stale TRUE the safe direction (all re-resolved by `grep -n`): `routers/exchange.py:1317` (`if mt5_scrub_owed(terminal_key) or mt5_relaunch_debt(terminal_key):`), `services/mt5_outage_alert.py:100` (`SOURCE_RELAUNCH_DEBT`) and `:635` (the page), `services/mt5_relogin.py:2238` and `:2560` (`if mt5_relaunch_debt(client.terminal_key):`), `services/ingestion/mt5.py:298`.

---

### `analytics-service/tests/xlease_fakes.py` and the module-local backends (doubles gain `peek`)

**Analog:** itself (124 lines, read in full).

`_Row` dataclass (`:49-54`) gains `acquired_at`; `FakeXLeaseBackend.acquire` (`:83-93`) must set it with the SQL's semantics: new token gets a new `acquired_at`, the same token keeps the old one (the SQL is `acquired_at = CASE WHEN l.owner_token IS NOT DISTINCT FROM EXCLUDED.owner_token THEN l.acquired_at ELSE now() END`, per RESEARCH Pitfall 9). `renew` (`:95-102`) must NOT touch `acquired_at` (matches `renew_mt5_terminal_lease.sql:39-42`, whose `UPDATE` sets only `expires_at`); `release` (`:104-112`) clears `owner_token` and keeps `holder`, `site` and `acquired_at` (matches `release_mt5_terminal_lease.sql`).

`GrantingXLeaseBackend` (`:28-46`) is the SUITE DEFAULT installed by autouse fixtures in `tests/conftest.py:167-198`; its `peek` must return a row consistent with its own last acquire so the roughly 17 lease-driving modules keep today's behaviour (RESEARCH A8: run the four existing MT5 modules first). Making `peek` optional via `getattr` is rejected (RESEARCH): a missing `peek` reads as "unknown = foreign" and re-waits everywhere.

Module-local backends, located by `grep -n "acquire\|^class \|peek\|XLeaseBackend"` this session: `tests/test_mt5_xlease.py` defines `_ScriptedBackend` (`:638`, a bare acquire/renew/release double that needs its own `peek`) and `_FailFastThenHang(FakeXLeaseBackend)` (`:1312`, inherits `peek` once the fake has it). **`tests/test_mt5_validation_liveness.py` defines no backend class**: it imports and uses `FakeXLeaseBackend` (`:273-278`, `outage = FakeXLeaseBackend()`), so it inherits. **`tests/test_mt5_xlease_live.py` defines none either**: it drives the production `_PostgrestXLeaseBackend(client=lane)` (`:262`) against the local-stack lane, so the new production `peek` is exercised there for free and is where an arm that proves `service_role` can SELECT the row belongs. RESEARCH's "roughly 17 lease-driving modules" count of GrantingXLeaseBackend users is NOT re-verified here (RESEARCH, unverified).

Seam: `services.mt5_xlease.set_xlease_backend_for_tests(backend)` returns the previous backend; tests restore it.

---

### `analytics-service/tests/test_mt5_two_process.py` (NEW, subprocess two-process)

**Analog (partial):** `tests/test_mt5_concurrency.py::test_importing_leaf_does_not_import_job_worker` (`:176-205`). It is the only in-repo subprocess precedent; it runs one `-c` probe and reads `returncode` and stdout:
```python
    service_root = Path(__file__).resolve().parents[1]
    probe = (
        "import sys; "
        "import services.mt5_concurrency; "
        ...
        "print('LEAF_OK')"
    )
    result = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=service_root,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, (
        f"leaf-import probe failed:\nstdout={result.stdout}\nstderr={result.stderr}"
    )
    assert "LEAF_OK" in result.stdout
```
What is different here: two **long-lived** children that take commands, not a one-shot `-c`. No stdin-driven child exists in the repo; the harness (child script, JSON-lines protocol, sqlite-file backend implementing `acquire`/`renew`/`release`/`peek` with `FakeXLeaseBackend`'s semantics plus `acquired_at`) is new code. Use `subprocess.Popen([sys.executable, "-I", child_script], stdin=PIPE, stdout=PIPE)` with `cwd=service_root` (RESEARCH). Do not `importlib.reload` (project rule); one subprocess per process because the registries are module globals.

Arms (RESEARCH): different holder handover; same holder AND same site handover (identity must be `acquired_at`, so a holder+site compare would call it "unchanged"); no handover (P1 leases twice, wait NOT taken: RED if the fix always invalidates); peek raises (wait taken); debt and scrub-owed survive. RED-first neuter: force `foreign` to `False`, expect the named line `MT5-HANDOVER-WAIT: ...`. The named-verdict convention is `SEEDHOLD-WALK-START: ...` at `test_seedhold_bound.py:463-473`.

Run time budget: the four existing MT5 modules take about 132 s together (RESEARCH measurement, `197 passed`), so keep the two-process arms cheap.

---

## Shared Patterns

### Fenced single-statement metadata merge (applies to the new RPC)
**Source:** `supabase/migrations/20261128120000_compute_job_seed_hold.sql:74-102` and `supabase/schema/functions/set_compute_job_progress.sql`.
No Python read-modify-write of `compute_jobs.metadata` (Phase 191 REFUSALRACE). Every `.table("compute_jobs")` use in the service is a SELECT or an insert of a new row; keep it so.

### Service-role-only RPC ACL
**Source:** the migration's STEP 2 and STEP 3 (`:107-156`).
`REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` plus a catalogue-only verify block. Supabase default privileges grant EXECUTE on new functions to anon and authenticated directly, so all three are named.

### Never-raises readers and best-effort writers with class-only logs
**Source:** `trade_resume.py:258-264` (reader tail) and `job_worker.py:2717-2733` (writer). `logger.exception` in the reader is fine; the writer's `logger.error` carries `strategy_id` and `type(exc).__name__` only. Pinned by `test_seedhold_bound.py:771-793`.

### Fail-safe direction
A malformed or unreadable mark lowers the seed to the reach anchor (one over-fetching run, never a skipped span). A read ERROR fails the attempt as transient before anything is written (WR-R2-01). A failed clear only over-fetches once more. For MT5, a stale TRUE of debt/scrub-owed is the safe direction; dropping holder/settled is the safe direction (a re-wait).

### RED-first, neuter and restore (PROOF-01 / V-2)
**Source:** `test_seedhold_bound.py:70-131` (NEUTER block) and the SQL gates' `RED-UNDER-M` twins. Each plan SUMMARY records verbatim: the neuter edit, the command, the RED line, the restore (`cp` from a byte backup, then `cmp`) and the GREEN line. Never `git checkout`, `git restore` or `git stash` on uncommitted work.

### Named failure verdicts
Test failures carry a stable prefix (`SEEDHOLD-WALK-START`, `SEEDHOLD-PREMISE`, `SEEDHOLD-MECHANISM`, `SEEDHOLD-HOLD-READ`) so a neuter's RED line is greppable. Use `MT5-HANDOVER-WAIT` for VROB-04 per RESEARCH.

### Type gate
CI runs `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` with `mypy==2.4.0` (local is 2.0.0 and not binding). Include it in every analytics-touching plan's pre-push check. Annotated locals as at `_own_hold_ms: int | None = None` (`job_worker.py:2595`) and `Final[str]` constants are the house style.

---

## Census files a new SQL gate file and migration move

**Template:** two ships, unioned. Phase 280's `17ed34853` is the most recent addition of a gate file plus a migration; Phase 257's `9a6e30391` is the commit that added `test_compute_job_seed_hold.sql` and the migration this one extends. Both touched the same census set: `scripts/mutation-floors.mjs`, `scripts/baseline-content-drift-check.mjs`, `scripts/dump-sql-functions.ts`, and the four `src/__tests__/` pins (`gate-family-meta`, `lint-sql-gates`, `mutation-annotation-parser`, `mutation-runner-floors`), plus the migration, rollback, snapshot and gate. 257 additionally edited `analytics-service/tests/test_okxtrades_cursor.py` (the `_run_job` `expect_outcome` parameter that `test_seedhold_bound.py` relies on at `:594`) and `test_nullanchor_bound.py` (a Bybit deadline INTENT CHANGE); neither is expected to move for 273. Phase 280 additionally edited `ci-anti-skip-gate.contract.test.ts` (pg-lane-only fixture row) which does not apply here. Phase 279 changed the re-dump mechanism, so **re-measure each number; do not copy**. Read floors by symbol:
`grep -nE '^export const (FILES_FLOOR|ARMS_FLOOR|WAIVED_CEILING)' scripts/mutation-floors.mjs` (at HEAD: `FILES_FLOOR = 104` at `:1413`, `ARMS_FLOOR = 1180` at `:3627`, `WAIVED_CEILING = 0` at `:3745`; those are today's readings, not constants to restate in a plan). `WAIVED_CEILING` stays 0.

| File | What Phase 280 did to it (and where the HEAD value lives) |
|---|---|
| `scripts/mutation-floors.mjs` | `FILES_FLOOR` +1 and `ARMS_FLOOR` +N with a dated `// RAISED a -> b` comment above each (see the 257 comments at `:1407` and `:3610` for the house format) |
| `src/__tests__/gate-family-meta.test.ts` | the `"scripts/mutation-floors.mjs :: FILES_FLOOR=104"` and `... ARMS_FLOOR=1180` pin strings (`:944`, `:946`) |
| `src/__tests__/lint-sql-gates.test.ts` | `expect(res.out).toMatch(/scanned 131 file/)` (`:1194`) plus a `CURRENCY` comment line quoting the measured `node scripts/lint-sql-gates.mjs` output |
| `src/__tests__/mutation-annotation-parser.test.ts` | `armsSeen`, `edit`-step totals, `filesTotal`, `filesAnnotated`, and the by-name annotated-file list (257 landed its file at `:3024-3025`) |
| `src/__tests__/mutation-runner-floors.test.ts` | `totalAnchored`, the per-file line `"  file <name>.sql: sections N / judged N / annotated N / waived 0 / biting N"` (257's at `:2401`), and the offset-1 case's aggregate |
| `scripts/baseline-content-drift-check.mjs` | `COMPARED_FLOOR = 151` (`:547`) +1 with a dated `MOVED` comment; since Phase 279 a function whose migration the dump does not carry yet reads as `awaiting-redump`, not a finding (header `:40-70`). Confirm before adding any allowlist row: Phase 280 added none |
| `scripts/dump-sql-functions.ts` | `NAME_SET_RATCHET` (`:394`): Phase 280 added a dated `snapshot-only` row; the row was later deleted by the post-re-dump records commit `d183f8e9f`. Re-measure whether a row is needed under the Phase 279 mechanism |
| `scripts/check-baseline-currency.mjs` + `supabase/schema/baseline-carried-migrations.txt` (baseline currency) | READ, not edited. The marker lists the migrations the dump ALREADY carries; the local-stack lane replays every migration NOT listed (`--replay-set`, header `:50-75`), so a brand-new migration is replayed automatically and nothing is added to the marker. The marker is regenerated only with a re-dump of `baseline.sql` in the same commit (`supabase/schema/BASELINE.md`, `## Regenerating`), which is the post-PROD-apply re-dump, not this phase's PR. Run `node scripts/check-baseline-currency.mjs --replay-set` and confirm it prints the new migration on its `baseline-replay:` line. |
| `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` `LANE_ONLY_SITES` | Phase 280 added a row only because its gate asserts against a pg-lane-only `net._lane_posts` stand-in. **Not expected to apply here** (the clear's gate uses ordinary `compute_jobs`); confirm by running the contract test |

Gates to run (RESEARCH): `node scripts/lint-sql-gates.mjs --self-test`, `node scripts/mutation-runner/run.mjs`, `node scripts/baseline-content-drift-check.mjs`, `npm run schema:functions` then `npx tsx scripts/dump-sql-functions.ts --check`. Start Docker only for the SQL plan and clean up after (standing rule).

**Ship files (Phase 280 precedent, repo CLAUDE.md rules):** `CHANGELOG.md` entry written BEFORE the push in the same commit as the VERSION bump (`VERSION` and `package.json` byte-equal 4-digit strings, never `npm version`), grouped by theme with every commit mapped; delete `[257-SEEDHOLD-DOUBLE-FAULT]` (`TODOS.md:271`) and `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]` (`TODOS.md:1039`) in the same PR and name them in the CHANGELOG entry; book `[273-SEEDHOLD-TRIPLE-FAULT]` (MEDIUM, data-integrity). Never write the CI skip tokens in a commit message or PR body. A ship branch must change nothing under `.planning`.

## No Analog Found

| File / piece | Role | Data Flow | Reason |
|---|---|---|---|
| The clear's SQL as a WHOLE (fence CTE, then deterministic lock CTE with a type-guarded cast, then one `UPDATE ... FROM`) | migration | CRUD | Each part has an analog (`reclaim_stuck_compute_jobs.sql` for the lock-CTE-into-UPDATE shape, `_scoring_weight_overrides_is_valid.sql` and `commit_scenario_batch.sql` for the guarded cast, `set_compute_job_seed_hold` for the fence), but the combination is new and RESEARCH marks the SQL ASSUMED, not run on Postgres. It is not a "no analog" for review purposes; it is the least-tested piece of the phase. |
| VROB-04 stdin-driven child process and sqlite-file `XLeaseBackend` | test harness | request-response over pipes | Only the one-shot `subprocess.run([sys.executable, "-c", probe])` precedent exists. |
| `XLeaseBackend.peek` (a table SELECT behind the lease seam) | service | request-response | Every existing backend method is an RPC returning a boolean (`_PostgrestXLeaseBackend._call` raises `TypeError` on a non-boolean). `peek` returns a row, so it cannot reuse `_call`. |
| Python-side reach clamp of a hold term and the unclamped-minimum bookkeeping | service | transform | The epilogue's `"-infinity"` handling at `job_worker.py:3000-3010` is the reasoning precedent only; the seed block has no clamp today. |

## Conflicts and notes for the planner

- **Resolved by the founder (CONTEXT 2026-12-10):** reader scope is "Every status", relaunch debt and scrub-owed are NOT cleared, (iii) is booked. RESEARCH Open Questions 1 and 2 are therefore closed; follow CONTEXT, not RESEARCH's "needs a ruling" wording. CONTEXT notes the ROADMAP/REQUIREMENTS wording was corrected (CORRECTED 2026-12-10).
- **Migration ledger caveat:** the 257 migration's header says its caller changes "in a later plan of this phase, after this migration has applied". For 273 the worker tests fake the RPC, so the worker plan does not need the migration applied to run its tests, only at PROD (RESEARCH primary recommendation). A merge applies the migration to TEST, then PROD, with no human stop; both reviews (migration-reviewer, rls-policy-auditor, no MEDIUM+) precede the merge.
- **Gate arm count differs from 257's:** the 257 file has 9 arms; the clear needs more (floor/keep, strategy and kind isolation, malformed marks), so `ARMS_FLOOR` and the per-file `sections N / ... biting N` line move by the real measured number.
- **Do not widen to** `_fetch_raw_trades_okx`, the Phase 232 seed rule, `api_keys.last_fetched_trade_timestamp`, or any anon-readable `data_quality_flags` key.

## Metadata

**Analog search scope:** `supabase/migrations`, `supabase/migrations/down`, `supabase/tests`, `supabase/schema/functions`, `analytics-service/services`, `analytics-service/tests`, `scripts`, `src/__tests__`, git history of Phase 280's ship commit `17ed34853`.
**Files read in full or by targeted range:** 24 (migration 20261128120000, its rollback, its gate, its snapshot, `set_compute_job_progress.sql`, `_fan_in_lock_rows.sql`, `trade_resume.py:170-264`, `job_worker.py:445-464, 2555-2770`, `test_seedhold_bound.py:1-640, 706-815, 940-985`, `xlease_fakes.py`, `mt5_xlease.py:200-282, 405-435, 640-844`, `mt5_concurrency.py:340-375, 520-625`, `mt5_client.py:715-830, 930-965`, `test_mt5_concurrency.py:165-230`, `tests/conftest.py:160-198`, census diffs of `17ed34853`, `reclaim_stuck_compute_jobs.sql`, `reset_stalled_compute_jobs.sql`, `commit_scenario_batch.sql`, `_scoring_weight_overrides_is_valid.sql`, `check-baseline-currency.mjs` header, `baseline-carried-migrations.txt` header, `git show --stat 9a6e30391`).
**Not re-verified (carried from RESEARCH):** the count of lease-driving modules that use the granting default; `renew`/`acquire` SQL semantics beyond the `grep` hits quoted. **Not measured:** the PROD ledger tip, unpushed migrations in other worktrees, the `.not_.is_` URL form on postgrest-py, the SQL on a Postgres, mypy 2.4.0, the VROB-04 design (all carried from RESEARCH).
**Pattern extraction date:** 2026-12-10
