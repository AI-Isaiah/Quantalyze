---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
reviewed: 2026-12-10T16:16:33Z
depth: deep
files_reviewed: 33
files_reviewed_list:
  - .github/workflows/ci.yml
  - analytics-service/main_worker.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_asset_class_fill_interleaving.py
  - analytics-service/tests/test_csv_analytics_runner.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_ledger_refresh_reuse_collision.py
  - analytics-service/tests/test_main_worker.py
  - analytics-service/tests/test_refresh_snapshot_capture.py
  - analytics-service/tests/test_refresh_snapshot_restore.py
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/pg-lane/fixtures/46-fixture-strategy-analytics-series-payload.sql
  - src/__tests__/computed-at-reader-census.test.ts
  - src/__tests__/csv-finalize-cross-submission-merge.test.ts
  - src/__tests__/drift-check-scripts.test.ts
  - src/app/api/strategies/csv-finalize/route.ts
  - supabase/migrations/20261209150000_refresh_snapshot.sql
  - supabase/migrations/down/20261209150000-rollback.sql
  - supabase/schema/functions/capture_refresh_snapshot.sql
  - supabase/schema/functions/restore_refresh_snapshot.sql
  - supabase/tests/test_refresh_snapshot_capture_restore.sql
  - analytics-service/tests/test_refresh_snapshot_contract.py
  - analytics-service/tests/test_refresh_snapshot_restore_live.py
  - analytics-service/tests/test_sql_gate_scoped_updates.py
  - scripts/mutation-floors.mjs
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - TODOS.md
  - docs/runbooks/ledger-refresh-go-live.md
findings:
  critical: 0
  warning: 0
  info: 16
  total: 16
  necessity: 0
status: clean
# Round 3 counts (current open findings): no MEDIUM or above is open. WR-02 and SFH MEDIUM-1 are closed; CR-01, WR-01 and SFH M1-M4 closed earlier.
# info = round-1 IN-01..IN-04, IN-06, IN-07 (IN-05 closed by M3) + round-2 IN-09, IN-10, IN-12, IN-13, IN-14 (IN-08 and IN-11 closed by MEDIUM-1) + round-3 IN-15..IN-19.
---

# Phase 269: Code Review Report

**Reviewed:** 2026-12-10T15:02:58Z
**Depth:** deep
**Files Reviewed:** 23
**Status:** issues_found

**Severity mapping.** The brief's five levels map onto the frontmatter counts like this: CRITICAL and HIGH go in `critical`, MEDIUM goes in `warning`, and LOW and INFO go in `info`. Only MEDIUM and above need action (CR-01 and WR-01). The seven IN items are LOW or INFO and stay in this file only, per the TODOS rule.

## Summary

Scope: `git diff b1d96285a..5a28f61ae -- . ':(exclude).planning'`, plans 01-05. Plan 06 is still executing and was not read. No depth was configured; I chose `deep`. I reviewed the source diff of plans 01-05: the migration and its gate, the hop-1 capture, the hop-2 restore hook, the `main_worker` hook containment, the post-done asset-class check and the csv-finalize route. I traced the call chains into `run_csv_strategy_analytics`, `dispatch`, `_enqueue_compute_job_internal`, `_record_enqueue_dedup`, `claim_compute_jobs`, `mark_compute_job_failed`, the `strategy_analytics` triggers and the status bridge.

Much of it holds up:
- The hooks in `main_worker` catch only `Exception`, so `CancelledError` still propagates, and they run only after the mark has landed.
- The restore caller uses the service-role client. It takes `strategy_id` and the chain id from the claimed job row and its claim-time metadata, re-reads the live marker before the RPC, and the SQL refuses a chain that does not own the snapshot. `compute_jobs` has a deny-all RLS policy and grants only to `service_role`, and `enqueue_compute_job` is granted to `service_role` only. The route's own enqueue puts request-derived `fmt` into metadata, but it hardcodes `source: "csv-finalize"`. So no request input can supply the three keys the restore reads: `source`, `publish_status` and `refresh_snapshot_job_id`.
- The restore names only its four columns, and the three BEFORE UPDATE triggers stay inert. The status bridge writes none of the restored columns.
- Every user-facing string in the route is true as written. The wizard renders the server's `human_message` verbatim (`CsvSubmitStep.tsx:521-522`), and the 503's "submit again to queue it" holds: the resubmit takes the already-classified echo arm, which enqueues through `after()`.

**One defect needs a fix before merge (CR-01).** The restore never checks that the strategy's headline is still the pre-refresh generation. On at least three reachable paths, it puts the pre-refresh series, flags and by-basis figures under a NEWER headline. One of those paths needs no concurrency at all. That builds the mixed generation this phase exists to remove, on money figures, and the migration auto-applies to PROD on merge.

**The reviewer's low-confidence 23505 question** is IN-01. The error is real but needs a microsecond-wide window. When it fires it rolls back the whole restore loudly (ERROR log plus Sentry) and leaves the pre-phase state. The silent case the question points toward is the clobber in CR-01, which succeeds and answers `restored`.

Read depth. I read in full: the migration, the rollback, the worker and runner diffs, the `main_worker` hook tests, the interleaving model, the restore tracer and finality matrix, `test_timeout_abort`, the runner pin, and the route case-3 test. I only skimmed by name and grep: the capture test bodies, the SQL gate's arm bodies, the two small test diffs (dualmode and reuse-collision) and the generated function snapshots.

Necessity rubric: read (`necessity-review.md`). No necessity findings: the defensive guards I checked sit on trust boundaries (database rows, RPC answers), and the rubric excludes those.

## Critical Issues

### CR-01 (HIGH): The restore puts pre-refresh figures under a newer headline; nothing checks that the headline is still the one the snapshot belongs to

**Files:**
- `supabase/migrations/20261209150000_refresh_snapshot.sql:293-329` (restore), `:241-255` (capture's keep rule)
- `analytics-service/services/job_worker.py:22160-22250` (`_restore_hop1_writes`), `:22374-22384` (hook attached in `dispatch`)
- `analytics-service/services/analytics_runner.py:2616-2640, 2970-2976`

**Issue:** `restore_refresh_snapshot` checks only that the caller's chain id owns the snapshot. `_restore_hop1_writes` checks only the live marker. Neither checks that no successful compute landed between the capture and the restore. Plan 04's own reasoning (269-04-SUMMARY, "a retried hop 2 that later succeeds writes only the headline: restoring … would leave a new headline beside old by-basis figures") names exactly this end state. These three paths reach it:

1. **Final-attempt budget timeout after `_mark_complete`, with no concurrency.** The runner persists the cash series (`analytics_runner.py:2616`). It then writes the new headline, flags and `computed_at = now` (`_mark_complete`, `:2621`; the payload carries `"computed_at": "now"` at `:2554`). After that it awaits the sibling batch upsert (`:2638`) and, when that fails, a flag write. If the per-kind `wait_for` fires during those awaits, `CancelledError` takes the F3 arm (`:2970-2976`), which writes back only the publish pair. `dispatch` then files a `TimeoutError` as transient. At `attempts >= max_attempts`, `_hop2_failure_is_final` is true and the hook is attached (pinned by `test_timeout_abort` at 3 of 3). `restore_refresh_snapshot` then deletes this run's cash series and re-inserts the pre-refresh one. It also puts back the pre-refresh `data_quality_flags`, `metrics_json_by_basis`, `unit_segments`, `series_completeness` and mtm/smoothed rows, beside the headline this same run just wrote. The same happens when an earlier attempt passed `_mark_complete` before timing out and a later final attempt fails.
2. **The retry gap.** `failed_retry` is outside the dedupe's in-flight set (`_enqueue_compute_job_internal.sql`: `status IN ('pending', 'running', 'done_pending_children')`; the unique index `compute_jobs_one_inflight_per_kind_strategy` has the same predicate, `baseline.sql:17271`). While the marked hop 2 waits in `failed_retry` (backoff 30s up to 6h, `mark_compute_job_failed.sql:88-96`), any `compute_analytics_from_csv` enqueue inserts a FRESH job. Examples: the hop 2 of an unmarked nightly derive, or an asset-class follow-on. `claim_compute_jobs` runs that pending job first (the CLAIMPAIR exclusion) and it ends DONE with a new headline. No absorption happened, so the marker was never retracted. When the marked hop 2 later fails final, the hook restores the snapshot over that newer success.
3. **Hop 1's `kept` across a success.** Hop-1 attempt 1 captures and then fails transient, so the job sits in `failed_retry`, outside the in-flight set. An unmarked derive plus compute then completes. Attempt 2 reads terminal-success, and capture answers `kept`: the snapshot now predates that success. The same happens when the watchdog re-pends a hop 1 whose hop 2 already succeeded. A later final hop-2 failure restores the stale snapshot.

In every case, the state the restore leaves (new headline, old cash series, old flags) is worse than leaving it alone. The function answers `restored`, the worker logs it at WARNING as a success, and nothing alerts.

**Fix:** use `strategy_analytics.computed_at` as a compare-and-set in the RESTORE. That half is mandatory and closes all three paths.

Why `computed_at` works as the generation stamp:
- It moves only on a successful write. The hold trigger freezes it for `failed` and `computing`, and only the success payload sets it (`analytics_runner.py:2554`).
- Neither the protected stamps nor the F3 restore payload carry it.
- Hop 1 does not move it either. Its strategy-mode prestamp sets no status and no `computed_at`. `_stamp_strategy_analytics_failed` writes no `computed_at`, and the hold trigger would freeze it anyway. Measured by grepping `"computed_at"` in `job_worker.py`: the only strategy_analytics writer that sets it is the composite headline at `:17955`, which belongs to `stitch_composite`, not this chain.

Change in the migration, before merge:

```sql
-- table
analytics_computed_at timestamptz,          -- sa.computed_at at capture (in capture's SELECT)

-- restore: refuse, writing nothing, when the headline is no longer the captured one
IF v_snap.analytics_row_present AND EXISTS (
     SELECT 1 FROM public.strategy_analytics
      WHERE strategy_id = p_strategy_id
        AND computed_at IS DISTINCT FROM v_snap.analytics_computed_at) THEN
  RETURN 'superseded';
END IF;
```

With the refusal, path 1 leaves this run's own generation in place: new headline, new cash series and new flags, with this chain's hop-1 rows. Paths 2 and 3 leave the newer success in place. Each outcome is either consistent, or the pre-phase state, which was not created by the fix.

In the worker, treat `'superseded'` as a logged non-restore. Today it would land on the "did not restore" ERROR and Sentry arm, which is acceptable but noisy.

An optional second half for the capture: add `OR ... analytics_computed_at IS DISTINCT FROM EXCLUDED.analytics_computed_at` to the keep rule, so a same-chain retry re-captures after a success. This has a named limit. If only a compute (not a derive) succeeded between hop-1 attempts, the re-capture also takes in attempt 1's partial hop-1 rows. That state is the live state that success ran on, but it is not a clean pre-refresh state. The restore refusal alone is enough for correctness, so drop this half if it is not wanted.

The fix moves these in the same commit:
- the two computed-at census rows in `src/__tests__/computed-at-reader-census.test.ts`, whose count and class change because they now read `strategy_analytics.computed_at`;
- a new arm and its `RED-UNDER` / `RED-UNDER-M` twins in `supabase/tests/test_refresh_snapshot_capture_restore.sql`, which moves that file's `ALL N ARMS EXECUTED` sentinel, `ARMS_FLOOR` and the mutation floors (not `SENTINEL_FLOOR`, because no file joins);
- the generated `supabase/schema/functions/*.sql` snapshots;
- the plan-06 SQL-to-worker contract pin.

Add a pytest arm for path 1: a timeout injected after `_mark_complete` at 3 of 3 must end in no restore.

## Warnings

### WR-01 (MEDIUM): The post-done follow-on enqueue has no retry, so a single failed call leaves a case-3 fill on the old annualization class while the job reads green

**File:** `analytics-service/services/job_worker.py:4237-4239` (contained at `analytics-service/main_worker.py:1394-1408`)

**Issue:** the post-done check is now the only thing that reconciles a fill an in-flight job absorbed. The route's awaited enqueue was spent on the absorbing job. The two reads go through `db_read_with_retry`, but the enqueue is a bare `db_execute`. A single gateway 504, a transport error or a 40001 lost-race raises. `main_worker` contains the exception at ERROR and in Sentry, and the job stays `done`. Nothing re-runs, so the strategy shows `complete` with Sharpe off by sqrt(365/252) until some unrelated recompute. The route treats the same enqueue failure as a loud 503 because it changes a money figure. The worker side has no user channel, and it does not try again either. The founder's named residual covers the worker DYING in this window, not a failed call, so this window is not ruled on. A repeat is safe: the enqueue dedupes onto any in-flight job.

**Fix:** retry the enqueue a bounded number of times on transient errors before giving up, mirroring the route's retry-once on 40001. For example, wrap `_enqueue` in the same classification `db_read_with_retry` uses, or loop twice on `_is_gateway_timeout` and SQLSTATE 40001. If it still fails, keep the existing ERROR log and Sentry capture.

## Info

### IN-01 (LOW): The restore's DELETE-then-INSERT can raise 23505 against a concurrent writer; the raise is narrow and fails loud

**File:** `supabase/migrations/20261209150000_refresh_snapshot.sql:312-327`

**Issue (the reviewer's low-confidence question, assessed):** it is real, but it needs three things at once:
- a kind that is present in the snapshot is absent at the moment of the restore's DELETE (hop 1 heal-deleted it);
- a concurrent `upsert_strategy_analytics_series_batch` or `persist_basis_series` (for example, an unmarked derive of the same strategy, since `claim_compute_jobs` serialises only within a kind) inserts that same `(strategy_id, kind)`;
- that insert lands after the DELETE's snapshot and before the INSERT, within one plpgsql call.

The restore's INSERT then waits on the uncommitted index entry and raises `unique_violation`. The whole function is one statement, so the restore rolls back entirely. `main_worker` contains the exception (ERROR plus Sentry), and the pre-phase state stands. The opposite ordering does not raise: when the concurrent writer's `INSERT … ON CONFLICT DO UPDATE` blocks on the restore's row lock, it re-checks after commit and updates the restored row. Data is not corrupted. The silent failure of this kind is the clobber described in CR-01.

**Fix (optional):** for present kinds, use `INSERT … ON CONFLICT (strategy_id, kind) DO UPDATE SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at`, and DELETE only the kinds that were absent at capture. Two caveats: the pg-lane stand-in table (fixture 46) has no primary key on purpose, so the twins would need to be re-checked; and this does not address CR-01.

### IN-02 (LOW): The restore can run beneath a LOUD 'failed' row

**File:** `analytics-service/services/job_worker.py:22374-22384`

**Issue:** whether a job is protected is decided from claim-time metadata, not from whether the runner's protected stamp actually landed. Suppose the guarded stamp itself raises (`StampIOUnavailable`). The row is then still `computing`, so the bridge's `v_publish_healthy` is false and the bridge writes `failed` loudly. The hook still restores the pre-refresh series and flags beneath that row. This departs from CONTEXT ("every other hop-2 failure stays on today's LOUD path, byte-unchanged"). The effect is benign: a failed row is never published.

**Fix:** none required. If wanted, the CR-01 compare-and-set could also require that the live `computation_status` is terminal-success.

### IN-03 (LOW): No test drives the real `dispatch` into `after_done`

**Files:** `analytics-service/tests/test_asset_class_fill_interleaving.py`, `analytics-service/tests/test_main_worker.py:4916-5025`

**Issue:** the interleaving model calls `run_compute_analytics_from_csv_job` directly, and the `main_worker` tests mock `dispatch`. Today `dispatch` returns a handler's DONE result intact, so the hook survives. If `dispatch` ever rebuilt the result, the way it already does for FAILED with `_dataclass_replace`, `after_done` would silently be lost and every test would stay green.

**Fix:** add one assertion. Through the real `dispatch` with the runner patched, a `compute_analytics_from_csv` DONE carries a non-None `after_done`.

### IN-04 (LOW): The interleaving model does not cover an absorbing job that ends FAILED, or a job in `failed_retry`

**File:** `analytics-service/tests/test_asset_class_fill_interleaving.py:93-104`

**Issue:** the model's queue absorbs `pending` and `running` (correct). But no case covers a fill absorbed by a job that then fails, which leaves no figures and a loud failure. Nor does any case cover a job in `failed_retry`, which does not absorb. Both are pre-existing behaviour and not defects. The file's "every interleaving" framing slightly overstates what it covers.

**Fix:** state the covered set in the module docstring, or add the two cases.

### IN-05 (INFO): Both hooks run unbounded, after the healthz heartbeat is cancelled

**File:** `analytics-service/main_worker.py:1394-1408, 1518-1532`

**Issue:** the restore RPC (which takes `FOR UPDATE` plus row locks on `strategy_analytics` and the series table) and the post-done reads and enqueue run outside the per-kind `wait_for`, after `_hb.cancel()`. A lock wait would stall the dispatch loop and freeze `LAST_TICK_AT`. The adjacent `_safe_mark` calls are equally unbounded (`db_execute` without `wait_for`), so this is the existing class, not a new one.

**Fix:** none in this phase. If it is ever addressed, bound the marks and hooks together.

### IN-06 (INFO): An expected REUSE-01 skip is reported as an ERROR-level Sentry event

**File:** `analytics-service/services/job_worker.py:22201-22223`

**Issue:** when a dedup absorption retracted the marker, the restore is correctly skipped. That is the designed "protection LOST, not laundered" path. It still emits `logger.error` plus `sentry_sdk.capture_message(level="error")` on every occurrence. `READ_ERROR` deserves that; `ABSENT` after a retraction is expected.

**Fix:** log `MarkerLiveState.ABSENT` at WARNING without a Sentry event, and keep ERROR and Sentry for `READ_ERROR`, `NO_ROW` and a missing chain id.

### IN-07 (LOW): The route's case-3 test does not assert that the UPDATE comes before the enqueue

**File:** `src/__tests__/csv-finalize-cross-submission-merge.test.ts:2508-2556`

**Issue:** the test title says "the fill's enqueue is awaited after the UPDATE". The assertions check that exactly one UPDATE ran and exactly one enqueue was observable before `flushAfter()`, but not their relative order. The route calls that order load-bearing (the "⛔ ORDER IS LOAD-BEARING" note at the fill call site), and no 269-02 neuter moves the enqueue ahead of the UPDATE. Since the post-done check would still reconcile a reversed order, the practical risk is low. The test, though, claims more than it proves.

**Fix:** compare `invocationCallOrder` of the UPDATE mock and `enqueueRpcMock`, and record a neuter that swaps them.

---

_Reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 1: companion reviews (recorded by the phase orchestrator)

### silent-failure-hunter (round 1): 0 CRITICAL, 0 HIGH, 4 MEDIUM, 6 LOW

M1. job_worker.py ~:14287-14292 — the `_snapshot_answer not in ("captured","kept")` branch raises RefreshSnapshotCaptureUnavailable with no logger.error and no _capture_read_failure (the sibling except arm does both); dispatch does not log handler exceptions, so only a WARNING "Job failed" remains. Same gap for the non-str job id raise ~:14243. Fix: logger.error + _capture_read_failure before each raise, mirroring the except arm.

M2. main_worker.py ~:1462 (`elif not _is_lock_bound_failure(lock_exc): raise`) -> catch-all ~:1568: when mark_compute_job_failed raises something other than 55006/P0002/55P03, the catch-all re-marks the job failed (kind unknown); if attempts >= max_attempts the job is failed_final but after_final_failure never ran, so hop 1's writes stay (the DEBT-10 mixed generation) with only a generic log. Fix: when the fallback mark lands and the result carried after_final_failure, run the hook (or at minimum log ERROR + Sentry "restore NOT run"); add a test for this arm.

M3. main_worker.py ~:1395 and ~:1519 — both post-dispatch hooks run after `_hb.cancel()` with no timeout; a slow hook (db_read_with_retry can take ~364 s) can exceed healthz/watchdog thresholds and get the worker restarted mid-hook (restore/check lost silently). Fix: bound each hook with asyncio.wait_for, TimeoutError reported through the existing ERROR + Sentry arm (or keep the heartbeat alive across the hook).

M4. job_worker.py ~:4203-4227 — _post_done_asset_class_check reports an unreadable asset_class / missing or non-int stored periods_per_year at WARNING only; right after a confirmed DONE that is an invariant violation (the runner persists it on every success path). Fix: ERROR + capture_message with strategy id and reason in those arms; keep "no enqueue". Update the test that pins WARNING level.

LOW (do NOT fix; recorded in REVIEW.md only): L1 503 copy vs non-awaited echo arm; L2 restore Sentry discriminators; L3 no-chain-id silent skip; L4 no 40001 retry on follow-on enqueue; L5 restore 'restored' on 0-row UPDATE; L6 "(non-blocking)" warn wording.

### migration-reviewer: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW

- LOW (confidence 9): the migration header (about lines 48-53) and the restore COMMENT ON FUNCTION say the three BEFORE UPDATE triggers stay inert and computing_started_at does not move. That holds only under the JOB-01 invariant: strategy_analytics_stamp_computing_started normalises the stamp on any UPDATE of a row that breaks it, and RESTORE-SCOPE seeds only a complete row. Recorded only; not fixed (LOW).

### rls-policy-auditor: clean (0 at every severity)

## Round 2

**Reviewed:** 2026-12-10T17:55:00Z, at HEAD `e847142ad` (branch `phase-269-recompute`)
**Depth:** deep
**Scope:** the fixer-round diff `git diff 8350aa935..e847142ad -- . ':(exclude).planning'` (fixer A: CR-01; fixer B: WR-01 and M1-M4), and plan 06's diff `git diff 5a28f61ae..8350aa935 -- . ':(exclude).planning'`, which round 1 did not see.
**Status:** issues_found. One MEDIUM is open (WR-02, the part of M2 that is still open). No CRITICAL or HIGH.

### What I executed, not just read

- **pg-lane, the real gate.** `scripts/pg-lane/run.sh` with the file's own `RED-UNDER-SETUP` apply list, plus `supabase/tests/test_refresh_snapshot_capture_restore.sql`, printed `ALL 12 ARMS EXECUTED`.
- **The SUPERSEDED twin, applied by hand.** I replaced `computed_at IS DISTINCT FROM v_snap.analytics_computed_at` with `false` in a scratch copy of the migration and re-ran the same lane. It went RED with `TEST FAILED (SUPERSEDED): a restore after a newer success landed answered restored (expected superseded)`. The arm bites.
- **pytest, through the repo venv.** The run covered `test_refresh_snapshot_restore.py`, `test_refresh_snapshot_capture.py`, `test_refresh_snapshot_contract.py`, `test_asset_class_fill_interleaving.py`, `test_refresh_snapshot_restore_live.py`, `test_sql_gate_scoped_updates.py`, `TestPostFailureRestoreHook` and `TestPostDoneAssetClassHook`. Result: 127 passed. ⚠️ The only skips are the two plan-06 live tests (`LANE_DB_URL unset (local dev)`). **The real-PostgREST restore was therefore NOT executed locally, before or after the CR-01 change.** It runs only on CI's local-stack lane.
- **vitest, through the main checkout's `node_modules`.** The run covered `computed-at-reader-census`, `mutation-runner-floors`, `mutation-annotation-parser`, `gate-family-meta`, `drift-check-scripts`, `lint-sql-gates` and `contracts/ci-anti-skip-gate.contract`, and all of them passed.
- **Not run:** `node scripts/mutation-runner/run.mjs`, either full or `--file`. The floor moves (`FILES_FLOOR` 104 -> 105, `ARMS_FLOOR` 1180 -> 1191 -> 1192, and sql-tests `ARMS_FLOOR` 654 -> 655) are checked only by the vitest pins above, plus the one twin I applied by hand.

### Round-1 findings: verdicts

| id | verdict | evidence |
|---|---|---|
| CR-01 (HIGH) | **CLOSED** | Restore compares the live `strategy_analytics.computed_at` with the captured `analytics_computed_at` and answers `superseded` before any write (`20261209150000_refresh_snapshot.sql:317-322`). I re-checked the premise at HEAD. The only `computed_at` writers in this chain are the runner's success payload (`analytics_runner.py:2554`) and the composite headline (`job_worker.py:18013`). The other `"computed_at"` hits in `job_worker.py` (`:5402, 5469, 5785, 13200, 20182, 22087`) all write `allocator_equity_derived`. `sync_strategy_analytics_status` writes no `computed_at`, and `strategy_analytics_hold_computed_at_until_success` freezes it on `failed` and `computing`. So the check does not refuse every restore by accident. A worker capture always has `analytics_row_present = true`: capture is gated on a terminal-success `computation_status` read from that same row (`job_worker.py:7195-7197`, `:14281`). The unchecked `row_present = false` arm is therefore unreachable from the worker. Worker reads `superseded` as a WARNING non-restore (`job_worker.py:22307-22318`). The gate arm, the hand-applied twin and the pytest path-1 case are all green. Residuals are IN-10 and IN-11. |
| WR-01 (MEDIUM) | **CLOSED for fast failures**; residual IN-08 (LOW) | The enqueue now goes through `db_read_with_retry(..., retry_on=_is_transient_enqueue_error)` (`job_worker.py:4277-4280`): a 504, an httpx `TransportError` or SQLSTATE 40001. Retrying is safe because of the in-flight dedupe. The M3 bound limits this. See IN-08. |
| M1 (MEDIUM) | **CLOSED** | Both raises now log ERROR and call `_capture_read_failure` before raising (`job_worker.py:14284-14296`, `:14336-14350`). Tests are parametrized over `None` and `7`, plus an unexpected answer. |
| M2 (MEDIUM) | **PARTIALLY CLOSED; the open part is WR-02 (MEDIUM)** | The report fires only when the fallback mark LANDS (`main_worker.py:1612-1636`). It does not fire on the lost-response arm, where the first mark committed. |
| M3 (MEDIUM) | **CLOSED**; residual IN-11 (LOW) | `asyncio.wait_for(..., _POST_DISPATCH_HOOK_TIMEOUT_S=30.0)` wraps both hooks (`main_worker.py:1410-1412`, `:1538-1541`; constant at `:469`). A `TimeoutError` lands on the existing `except Exception` ERROR + Sentry arm, and the next job in the batch still runs (tested). `CancelledError` is still not swallowed. Round-1 IN-05 is closed by the same change. |
| M4 (MEDIUM) | **CLOSED** | Both "no observation" arms are now ERROR plus `capture_message(level="error")` naming the strategy, still with no enqueue (`job_worker.py:4224-4240`, `:4247-4263`). The test was updated to pin ERROR. |

The seven round-1 IN items are unchanged and still open as LOW or INFO, except IN-05, which M3 closed. SFH L4 (no 40001 retry on the follow-on enqueue) is closed by the WR-01 fix.

### Warnings

#### WR-02 (MEDIUM, M2 still open): a failed mark that COMMITTED but lost its response skips an owed restore, and nothing says so

**File:** `analytics-service/main_worker.py:1481-1482` (`elif not _is_lock_bound_failure(lock_exc): raise`), then `:1641-1666` (the catch-all's `except Exception as mark_exc` arm)

**Issue:** M2's trigger was "`mark_compute_job_failed` raises something other than 55006, P0002 or 55P03". The fix covers only one of the two ways that plays out:

- **(A) The first mark rolled back** (for example 57014, FI001, a connect error before send). The fallback mark lands with kind `unknown`, and the new `restore_owed` ERROR + Sentry fires. Covered.
- **(B) The first mark COMMITTED and its response was lost.** Examples: an httpx `ReadTimeout` at 120 s, a `RemoteProtocolError` after the server processed the call, or a gateway 504 while Postgres finished. `services/db.py:242-247` names this class itself: "A ReadTimeout on a WRITE may follow a commit". The job is already `failed_final` under its ORIGINAL kind, which is the kind `_hop2_failure_is_final` judged final when it attached the hook. The fallback mark is then refused with `P0002` (`mark_compute_job_failed.sql:78-79`, "not running (status=failed_final)"). That lands in the `except mark_exc` arm, which records an attempt error and logs two generic lines: "unhandled error … (mark_failed also raised)" and "could not mark job … failed". **The restore is not run, and no line or Sentry event mentions it.** Both log lines claim the mark failed, when the mark that mattered landed.

On arm (B) the fixer's reason for skipping does not apply. The original kind's finality is exactly what committed, so the restore is both owed and safe: the hook still re-reads the live marker, and the SQL still applies the CR-01 compare-and-set. The end state is hop 1's writes over the pre-refresh headline. That is the DEBT-10 mixed generation on money figures, and the phase exists to remove it, now with only a misleading generic log. This is a data-integrity MEDIUM, so under the founder rule a fixer round should take it.

**Fix (minimal):** in the catch-all's `except Exception as mark_exc` arm, when `restore_owed` is set and `_is_not_running_refusal(mark_exc)` is true, the job's own mark is what made the row non-running. Run the hook there, under the same 30 s `wait_for` and the same `except Exception` ERROR + Sentry containment as the FAILED branch. At the very least, emit the same "post-failure restore NOT run" ERROR + Sentry that arm (A) emits. Add a `test_main_worker.py` case: the first mark raises `httpx.ReadTimeout`, the fallback raises an `APIError` with code `P0002`, and the hook is awaited (or the report fires).

**Arm (A) at the cap, assessed on its merits (recorded, not a separate MEDIUM).** When `attempts >= max_attempts`, the fallback's `unknown` kind is also final, so arm (A) leaves hop 1's writes in place. The new ERROR + Sentry names that consequence and tags `compute_job_id`. It needs two faults: a mark error outside the three handled SQLSTATEs that rolled back, followed by a fallback that succeeds. The end state equals pre-phase behaviour, and it is now loud. I accept it as a named residual. Re-reading the job's status after the fallback lands, and running the hook only when it reads `failed_final`, would close it cheaply. That is optional and could go in the same edit as WR-02.

### Info (LOW / INFO, recorded here only per the TODOS rule)

#### IN-08 (LOW): the 30 s hook bound cuts off WR-01's retry for every SLOW failure class

**File:** `analytics-service/services/job_worker.py:4135-4147, 4277-4280`; `analytics-service/main_worker.py:1410-1412`

The whole post-done check runs inside the 30 s `wait_for`: two `db_read_with_retry` reads, the enqueue and the backoff sleeps. The PostgREST client read timeout is 120 s (`services/db.py:272-278`), and a gateway 504 is described there as arriving at the ~60 s gateway window. So a `ReadTimeout` or a slow 504 never reaches `_is_transient_enqueue_error`: the bound cancels the coroutine first. The same applies to the reads' existing `ReadTimeout` retry inside this hook. Only fast failures get a second attempt: 40001, connection errors, a fast 504. Those are what the new tests model, with errors raised instantly. The docstring's "retried on a transient error (a gateway 504, an httpx transport error or SQLSTATE 40001)" overstates the coverage. The miss is loud (ERROR + Sentry via `main_worker`), and because the enqueue thread keeps running after the cancel, the enqueue may still land. **Fix (optional):** say so in the docstring, or give the enqueue its own per-call timeout below the bound.

#### IN-09 (LOW): runbook "three named windows" is stale after the fix round

**File:** `docs/runbooks/ledger-refresh-go-live.md:1085-1097` ("three named windows" at `:1093`) (added by plan 06)

The note lists three windows where nothing restores. The fix round added three outcomes the runbook does not mention:
- `superseded`, a deliberate non-restore that leaves the newer success;
- the fallback-mark skip (M2 arm A, and WR-02's arm B until it is fixed);
- the 30 s hook cutoff, after which the restore may or may not have committed (IN-11).

A reader triaging a "restore NOT run" or "restore raised TimeoutError" Sentry event has no runbook text for it. **Fix:** add the three to the note.

#### IN-10 (LOW): the compare-and-set is not atomic with the write, and cannot stop a zombie headline write that commits after the restore

**File:** `supabase/migrations/20261209150000_refresh_snapshot.sql:317-331`

The `EXISTS` check reads `strategy_analytics` without a row lock, and the `UPDATE … WHERE strategy_id = p_strategy_id` that follows does not re-check `computed_at`. Under READ COMMITTED, a success that commits between the two statements is overwritten. A row lock (`PERFORM 1 FROM public.strategy_analytics WHERE strategy_id = p_strategy_id FOR UPDATE` before the check), or a `computed_at` predicate on the UPDATE, would close that gap cheaply while the migration is still unapplied.

The more plausible variant is path 1 with the per-kind `wait_for` firing while `_mark_complete`'s `db_execute` is still in flight. That thread keeps running (NEW-C12-08, `services/db.py:29-36`) and can commit the new headline AFTER the restore has committed, leaving old series and flags under a new headline. No restore-side lock can stop a write that lands later, because that needs a fence on the success write. Both need a timeout or commit to land inside a window of milliseconds to a round trip, at the final attempt. Recorded only.

#### IN-11 (LOW): a hook cut off at 30 s is reported as a failure, but its RPC thread keeps running

**File:** `analytics-service/main_worker.py:1538-1556`

`wait_for` cancels the awaiting coroutine. The `run_in_executor` thread keeps running (`services/db.py:29-36`), so a slow `restore_refresh_snapshot` can commit after the ERROR "the post-failure restore … raised (TimeoutError)" has been sent to Sentry. The operator then reads "not restored" for a restore that happened. Meanwhile the worker has moved on and may itself claim a fresh compute for the same strategy. The data effect is bounded by the CR-01 check, except for the IN-10 window. **Fix (optional):** word the timeout log as "outcome unknown", not "raised".

#### IN-12 (LOW): `services/db.py` docstrings now under-state the retry seam's write consumers

**File:** `analytics-service/services/db.py:242-247` ("No other write gains a retry."), `:310` ("Consumers: …")

The follow-on `enqueue_compute_job` is a third write consumer, safe through its in-flight dedupe. Neither docstring names it. **Fix:** add it to both.

#### IN-13 (INFO): the plan-06 live test covers the restore and the retracted marker, not `superseded`, on real SQL

**File:** `analytics-service/tests/test_refresh_snapshot_restore_live.py:282-345`

`superseded` is pinned by the pg-lane arm and by a pytest that mocks the RPC answer. No live case moves `strategy_analytics.computed_at` between capture and the hook and then asserts the overwritten state survives over real PostgREST. **Fix (optional):** a third live case, `UPDATE … SET computation_status='complete', computed_at=now()` after `_simulate_hop1_overwrite`, then assert `after == pre_hook`.

#### IN-14 (INFO): the plan-06 live test docstring says it overwrites "`computed_at`"

**File:** `analytics-service/tests/test_refresh_snapshot_restore_live.py:19-23`

`_simulate_hop1_overwrite` changes only the series rows' `computed_at`. It leaves `strategy_analytics.computed_at` alone, and since CR-01 that is required: changing it would make the restore answer `superseded`. The docstring line "four columns, the mtm and cash payloads and ``computed_at``" can be read as the headline stamp. **Fix (optional):** say "the series rows' `computed_at`".

### Plan 06 (first review)

- **Live restore test.** It is sound and scoped to its own rows: uuid-suffixed, FK-safe cleanup in `finally`, reached only through `connect_live_db` and `resolve_lane_postgrest`, skips locally and fails under `CI=true`. It compares against values read back after seeding, not retyped literals. It also asserts that the four stamp columns did not move across the hook. The smoothed kind is absent at capture, present after the overwrite and absent after the restore, which proves the DELETE runs for every kind. The CR-01 change does not break it: the overwrite sets `computation_status='failed'`, which the hold trigger freezes, and does not touch `strategy_analytics.computed_at`. It still did not execute locally (see above).
- **SQL-to-worker contract pin.** It is sound. It reads the migration with comments stripped, matches only a real `CREATE FUNCTION … AS $$…$$`, takes the answer set from `RETURN '…'` and the parameters from the worker's AST. It was updated for `superseded` in the fixer round. The "restore must not SET a stamp column" regex still passes, because the new check uses `IS DISTINCT FROM`, not `=`.
- **Census moves.** `test_sql_gate_scoped_updates.py` (3 scoped UPDATEs), the floors and the arm counts were checked by the passing pytest and vitest runs. The SUPERSEDED arm's UPDATEs are on the block-local `v_strat_s`, and the census still passes at 3, so it counts by its own pattern.
- **TODOS.md deletions.** The Phase 146.2 FILL-arm follow-up (closed by DEBT-12's post-done check) and 161.1 DEC-2 (closed by DEBT-10) were deleted, with "Two are still not implemented" changed to "One". `git grep` outside `.planning` and `CHANGELOG.md` finds no dangling pointer to either.

---

_Round 2 reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2: companion reviews (recorded by the phase orchestrator)

### silent-failure-hunter (round 2): 0 CRITICAL, 0 HIGH, 1 MEDIUM (new), 3 LOW

Round-1 status: M1 closed; M2 closed at the "at minimum" tier (restore still not run after a fallback mark, now ERROR + Sentry); M3 closed as written; M4 closed; CR-01 closed; WR-01 partly closed (see MEDIUM-1).

MEDIUM-1 (new, data-integrity): the 30 s asyncio.wait_for bound on the post-dispatch hooks (main_worker.py ~:469, ~:1410, ~:1538) makes the WR-01 retry (job_worker.py ~:4138-4143, ~:4277-4280, via services/db.py db_read_with_retry ~:316-334) unreachable for the errors it names: a gateway 504 arrives after ~60 s and an httpx ReadTimeout after ~120 s, so the hook is cancelled before the first attempt fails; only fast errors (40001, ConnectError) retry. The two reads inside the hook are cut off the same way. A transient blip still drops the follow-on enqueue (DEBT-12 under-heal), loudly but unhealed. The cancel does not stop the executor thread, so the RPC may still land after the log says nothing was enqueued / hop 1's writes stay (misleading). TimeoutError logs with an empty message. The healthz-bound test checks only 30+30<90 and ignores the unbounded _safe_mark before the hook.
Suggested fixes (either): keep the heartbeat alive across the hooks (cancel it after them, or a fresh heartbeat around each hook) and bound each hook by its real budget; or keep the bound but catch asyncio.TimeoutError separately with an "outcome UNKNOWN: the RPC thread may still complete" message and drop the claim that the enqueue/restore did not happen, and make the retry predicate honest (only retry what can be retried within the bound) or drop it.

LOW (record only): LOW-1 'superseded' WARNING has no event_type; LOW-2 the M2 report lacks error_kind/strategy id/attempts; LOW-3 the CAS is skipped when no analytics row existed at capture (rare; residual).

### migration-reviewer (re-review of the edited migration): 0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW

- LOW (confidence 9): the superseded compare is skipped when no strategy_analytics row existed at capture (`v_snap.analytics_row_present AND`); unreachable today because capture runs only after a terminal-success publish read. Recorded only.
- LOW (confidence 9): the restore checks then acts; the EXISTS read takes no row lock, so a success committing between the check and the UPDATE is overwritten (microsecond window, different-kind writer only). Recorded only.

### rls-policy-auditor (re-audit, incl. the restore caller's ADR-0022 conformance): clean (0 at every severity)

## Round 3

**Reviewed:** 2026-12-10T16:16:33Z, at HEAD `7d01ce339` (branch `phase-269-recompute`)
**Depth:** deep
**Scope:** the round-2 fix diff `git diff 76765ec64..7d01ce339 -- . ':(exclude).planning'`: `analytics-service/main_worker.py`, `analytics-service/services/job_worker.py` (docstring only) and `analytics-service/tests/test_main_worker.py`. I traced the calls into `mark_compute_job_failed`, `reset_stalled_compute_jobs`, `renew_compute_job_claims` and `claim_compute_jobs_with_priority` (generated snapshots under `supabase/schema/functions/`), plus `_safe_mark`, `db_read_with_retry`, `dispatch`, `_hop2_failure_is_final`, `_restore_hop1_writes`, `_post_done_asset_class_check` and the runner's cancel arm (`_restore_publish_state_on_abort`).
**Status:** clean. No CRITICAL, HIGH or MEDIUM is open. WR-02 and SFH MEDIUM-1 are closed. The five new items below are all LOW or INFO.

### What I executed, not just read

- **pytest, through the repo venv:** `tests/test_main_worker.py`, 124 passed (that is the whole file).
- **mypy** on `main_worker.py`: no issues.
- **Three neuters, each run against a scratch copy of `main_worker.py`.** The import was asserted to resolve to the copy, not the worktree file. Each neuter went RED:
  - The WR-02 branch replaced by `pass`: both `test_a_failed_mark_that_committed_but_lost_its_response_still_runs_the_restore` and `test_a_raising_restore_after_a_lost_mark_response_is_contained_and_reported` FAILED.
  - `_hb.cancel()` added right after `dispatch`: both `test_the_heartbeat_keeps_healthz_fresh_while_*` tests FAILED.
  - The new `finally` emptied: `test_heartbeat_cancelled_after_dispatch_no_leak` FAILED.
- **Not run:** the plan-06 live tests (no `LANE_DB_URL` locally) and anything else outside `test_main_worker.py`. The source diff outside `main_worker.py` is one docstring.

### Round-2 findings: verdicts

| id | verdict | evidence |
|---|---|---|
| WR-02 (MEDIUM) | **CLOSED** | The catch-all's `except mark_exc` arm now runs the hook when `restore_hook is not None and _is_not_running_refusal(mark_exc)` (`main_worker.py:1682-1695`). It goes through the shared `_run_after_final_failure` (`:930-952`), which has the same 600 s bound and the same `except Exception` ERROR + Sentry containment as the FAILED branch, and lets `CancelledError` through. `restore_hook` is reset to `None` at the top of every iteration (`:1335`), so it can never carry a previous job's hook. It is set only in the FAILED branch, so a DONE or dispatch-crash path cannot reach the run. Once the hook is attached, the only thing in the FAILED branch that can raise into the catch-all is the first mark: `_record_attempt_error` never raises, and `_run_after_final_failure` contains `Exception`. So "fallback refused with P0002" really does mean "the job's own mark raised first". The P0002-means-watchdog case is bounded in IN-16, and the fallback failing with something other than P0002 is IN-15. Neuter verified RED. |
| SFH MEDIUM-1 | **CLOSED** | The heartbeat now lives until a `finally` at the end of the per-job `try` (`:1696-1701`), so it stamps healthz and renews waiting claims through both marks, the fallback arm and both hooks. `_POST_DISPATCH_HOOK_TIMEOUT_S` is 600 s (`:474`), which is above one ReadTimeout blip on each call. Both timeout reports now say the outcome is UNKNOWN (`:944`, `:1448`). The 30 s test was replaced by a budget pin (`test_the_hook_bound_leaves_room_for_the_retries_it_wraps`) and two heartbeat-liveness tests. Residual wording gap: IN-17. |
| IN-08 (LOW) | **CLOSED** by the 600 s bound | |
| IN-11 (LOW) | **CLOSED for `TimeoutError`**; the ReadTimeout variant is IN-17 | |
| IN-09, IN-10, IN-12, IN-13, IN-14 | unchanged, still open (LOW/INFO) | no file they cite is in this diff. IN-09's runbook note now also lacks the WR-02 restore run and the UNKNOWN outcome. |

### The heartbeat move, question by question

- **Does the `finally` cover every exit?** Yes. Between `try:` (`:1336`) and `_hb = asyncio.create_task(...)` (`:1397`) there is only the `async def _heartbeat` statement. Its defaults are already-bound lists, so it cannot raise, and `_hb` is always bound when the `finally` runs. The `continue` statements (claim-fence skip, renew error) all come before the `try`, so they never create a task. Every other exit runs the `finally`: normal completion, an `Exception` handled by the catch-all, a `CancelledError` or other `BaseException` out of `dispatch`, a mark, `_record_attempt_error` or a hook, and an exception raised inside the catch-all itself. The leak test pins this, and it went RED when neutered.
- **Can it renew a claim of a job that is already marked?** No. It renews only `waiting_ids`, which is `jobs[index+1:]`, bound as a default argument at creation (`:1364-1367`). The current job is never in that list (DEC-08-B), and waiting jobs have not been dispatched. `renew_compute_job_claims` also fences on `status = 'running' AND claim_token = caller's`. The watchdog NULLs the token in the same UPDATE that re-pends the row, so a row the watchdog took can never be renewed. A renew that keeps failing during a long hook leaves the waiting jobs to age out, and the top-of-iteration fence (`:1176-1236`) then skips them instead of running them twice.
- **Can it renew after a teardown?** Only through a renew thread that is already in flight. `wait_for` cancels the coroutine, but the `run_in_executor` thread can still commit one `claimed_at = now()` after the cancel. That was already true during `dispatch` before this change. The window is now longer but the consequence is the same: those waiting rows reach the watchdog one threshold later. Not new.
- **Interaction with the watchdog for the RUNNING job:** none. The heartbeat never renews it. The hooks run only after its row has left `running` (a landed mark, or a P0002 that says it is not running).
- **A batch held ~10 min:** this is real but it is a liveness cost, not a correctness one. It is recorded as IN-19.
- **Double-cancel at `await _hb`:** if a teardown cancel lands while the `finally` awaits `_hb` on the normal path, `except asyncio.CancelledError: pass` swallows it and the loop carries on to the next job. That is the same pattern, with the same one-loop-step window, as the inner `finally` it replaced. Not new, so not booked.

### Info (LOW / INFO, recorded here only per the TODOS rule)

#### IN-15 (LOW): when the fallback mark fails with anything other than P0002, nothing says a restore was owed

**File:** `analytics-service/main_worker.py:1656-1695`

The new branch fires only on a P0002 fallback refusal. Take this path instead: the first mark raises `httpx.ReadTimeout` (it may have committed `failed_final`), and the fallback mark then raises a second `ReadTimeout` or a `ConnectError`, which is likely in the same network event. `_is_not_running_refusal(mark_exc)` is false, so there is no restore and no "restore NOT run" report. The operator sees only the two generic "mark_failed also raised" and "could not mark job … failed" ERROR lines. If the first mark committed, hop 1's writes stay over the pre-refresh headline.

**Why LOW, measured against round 2's grading.** Round 2 graded arm (B) MEDIUM because there the restore was both owed AND provably safe (P0002 says the row left `running`), yet it was skipped. Here the worker cannot know whether the first mark committed, so running the restore is not safe: the row may still be `running` and get re-pended. The end state is the pre-phase DEBT-10 state, not one the fix created. It needs a final protected hop-2 failure to coincide with two consecutive failed mark calls. It is loud at ERROR, though not about the restore. Round 2 accepted arm (A) at the cap on the same terms (pre-phase end state, two faults) because it was loud about the restore. This arm lacks only that last sentence.

**Fix (cheap, optional):** add `elif restore_hook is not None:` after `:1682`, emitting the same `restore_not_run_after_fallback_mark` ERROR + `capture_message(level="error")` as `:1637-1651`, worded "the failed mark's outcome is unknown, so the restore was NOT run; if the job is failed_final, hop 1's writes stay". Add one test: the first mark raises `ReadTimeout`, the fallback raises `ConnectError`, and the report fires.

#### IN-16 (LOW): the WR-02 run can restore beneath a re-run when P0002 means the watchdog re-pended the row; the in-code comment's compare-and-set claim does not cover that

**File:** `analytics-service/main_worker.py:1682-1695` (the comment at `:1692-1694`)

P0002 from `mark_compute_job_failed` covers every `status <> 'running'`, `pending` included (`mark_compute_job_failed.sql`, the `not running (status=%)` raise). After a watchdog reset the row is re-claimed and re-run: `claim_compute_jobs_with_priority` has no `attempts < max_attempts` filter. That run comes AFTER the restore, so the CR-01 compare-and-set, which compares against the headline at restore time, cannot protect it. That is the hazard `_restore_hop1_writes`'s own docstring names ("a restore that had already run would sit under that run's new headline").

**Bounded by timing.** The running job's `claimed_at` was last moved at the pre-dispatch fence (`:1183-1188`). After that:
- `dispatch` is capped by `TIMEOUT_PER_KIND["compute_analytics_from_csv"]` = 600 s, plus the runner's cancel arm, which is one shielded `db_execute` of at most about 120 s (`analytics_runner.py:2970-2972`). That makes about 720 s.
- The first mark is one `db_execute` of at most about 120 s. That makes about 840 s.
- The watchdog override is 15 min = 900 s (`main_worker.py:346`). The watchdog's cadence only delays a reset.

So on nominal bounds the reset cannot precede the fallback, with about 60 s to spare. To reach this case you need all of the following: the final attempt hitting its full 600 s budget, an abort write near its full timeout, a first mark that did NOT commit and whose response was lost, and at least 60 s of extra queueing before a call starts. Executor-pool queueing behind orphaned threads is not covered by the client timeout, so the 60 s margin is not a hard bound. LOW.

Separately, the arm still logs "could not mark job … failed" when the mark that mattered landed (round 2's note). The restore now runs, so that is wording only.

**Fix (cheap, optional):** run the hook only when the refusal says the row is terminal. Either match `status=failed_final` in the P0002 message, or re-read `compute_jobs.status, claim_token` and require `failed_final` with this worker's token (a landed mark leaves the token in place, while the watchdog NULLs it). Then drop the compare-and-set sentence from the comment.

#### IN-17 (LOW): the hook reports' "otherwise" halves are now reachable for a write that may have committed

**File:** `analytics-service/main_worker.py:941-947` (restore), `:1445-1449` (post-done check)

With a 30 s bound only the bound's `TimeoutError` could surface. With 600 s, the calls' own httpx errors surface too. Two cases:
- The restore RPC is a single `db_execute` (`job_worker.py`, `_restore_hop1_writes`, `answer = await db_execute(_restore)` at `:22299`). An `httpx.ReadTimeout` at 120 s is not a `TimeoutError`, so the report says "otherwise they stay in place". `services/db.py` itself says a ReadTimeout on a write may follow a commit.
- Likewise, an enqueue that fails after three retried attempts reports "otherwise none was", although any of those attempts may have committed. That one is harmless because the enqueue dedupes.

The wording fix covers only the `TimeoutError` class. **Fix (optional):** treat any `httpx.TimeoutException` / `TransportError` like `TimeoutError` in both messages (the outcome is "UNKNOWN").

#### IN-18 (INFO): stale comments and an over-counted budget

- `main_worker.py:1434`: "the heartbeat is already cancelled above" is now false. It runs until the `finally`.
- `tests/test_main_worker.py:5089`: the `test_a_hook_that_outlives_its_bound_is_cut_off_and_reported` docstring still says "the hook runs after the heartbeat is cancelled … can hold healthz past STALE_THRESHOLD".
- `main_worker.py:467-468` and `test_the_hook_bound_leaves_room_for_the_retries_it_wraps`: "up to four such calls (three reads and the enqueue)". `_post_done_asset_class_check` makes three `db_read_with_retry` calls, two reads and the enqueue (`job_worker.py:4221, 4242, 4277`). The error makes the bound more generous, not less, so it is wording only.

#### IN-19 (LOW): during a slow-but-up database a hooked job can pin its waiting batch-mates for up to 10 min while healthz stays green

**File:** `analytics-service/main_worker.py:474`, `:1364-1395`

The heartbeat now renews the waiting jobs' claims and stamps healthz through a hook that can take up to 600 s. Each `compute_analytics_from_csv` job in a five-job batch carries a hook. While the renew RPC still succeeds, the waiting jobs therefore stay claimed by this worker, renewed but not run, for up to batch × (600 s + the marks), instead of being re-pended to another worker. Healthz cannot see a yielding stall inside that bound, which is the same documented trade-off as the per-kind `wait_for`. The 600 s is acceptable only because the heartbeat spans it; the two changes are coupled and must not be split. No data effect. **Fix:** none required. If it ever matters, give the hooks a per-batch budget.

---

_Round 3 reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 3: companion review (recorded by the phase orchestrator)

### silent-failure-hunter (round 3): 0 CRITICAL, 0 HIGH, 0 MEDIUM, 4 LOW

- MEDIUM-1 (hook bound vs retry): CLOSED. 600 s bound covers the retry budget; the heartbeat now lives until a per-job finally; UNKNOWN wording on a cutoff; healthz-liveness tests can fail.
- WR-02 (committed mark, lost response): CLOSED. The P0002 fallback arm runs the owed restore under the shared containment; it cannot run twice.
- L1 (LOW): a fallback mark that fails with something other than P0002 (two faults in a row) skips the restore without naming it. Recorded only (same item as the reviewer's IN-15).
- L2 (LOW): the hook-bound test hard-codes 4 calls and 120 s; the check makes three calls. Recorded only.
- L3 (LOW): stale comments at main_worker.py about the heartbeat being cancelled above, and two test docstrings. Recorded only.
- L4 (LOW): a stuck hook can now hold the batch up to 600 s per job with healthz green (intended trade). Recorded only.

Review loop result: three rounds run; no MEDIUM+ open at the end of round 3. LOW/INFO items are recorded here and nowhere else, per the repo rule.

## Post-PR migration review rounds (recorded by the phase orchestrator, 2026-12-10)

### D: automated security review, 2 MEDIUM (both real, both fixed, commit 7376add8d)

- MEDIUM (fail-open): restore treated a headline row that appeared after capture as restorable. Fixed: a live row with `analytics_row_present = false` answers `superseded`. RED first in arm SUPERSEDED-NEW-ROW.
- MEDIUM (time-of-check race): the superseded comparison read the live row unlocked. Fixed: `SELECT ... FOR UPDATE` decides before any write. RED first in arm LOCK-BEFORE-WRITE.

### E: migration-reviewer + rls-policy-auditor on D, 1 MEDIUM (fixed, commit 3a86b4f29)

- MEDIUM (series-before-headline window): a compute commits its series before its headline in separate transactions, so the computed_at check alone missed an in-flight writer. Fixed: restore answers `superseded` while another running or done_pending_children `compute_analytics_from_csv` / `derive_broker_dailies` / `stitch_composite` job exists for the strategy (the chain's hop-1 excluded). Arms SUPERSEDED-INFLIGHT-WRITER plus INFLIGHT-OTHER-STRATEGY, INFLIGHT-STATUS, INFLIGHT-KIND, INFLIGHT-CHAIN-EXCLUDED. Residual (3) recorded in the migration header: an orphaned thread of a timed-out compute that commits its series before the restore and its headline after it is not seen.

### F: both reviewers on E, 1 MEDIUM (same finding from both, fixed, commit af526ac9e)

- MEDIUM: the in-flight check reads FORCE-RLS `compute_jobs` as the definer, so it depends on the owner's row-security exemption, which STEP 5 did not assert. Fixed: catalogue-only verify block raises unless the restore owner is `rolsuper` or `rolbypassrls` (NULL owner raises separately); header paragraph and COMMENT sentence added. Shown able to fire on the pg-lane by re-owning the function to a NOSUPERUSER NOBYPASSRLS role.

### Re-review of F: migration-reviewer CLEAN, rls-policy-auditor CLEAN

LOW/INFO recorded only:
- LOW: STEP 5 checks only the restore function's owner; capture shares the owner (same transaction, same role).
- LOW: table ACL verify does not check TRUNCATE for anon/authenticated; `REVOKE ALL` removes it.
- INFO: the owner assertion has no RED-UNDER arm (the lane owner is a superuser); it is an apply-time catalogue check like its precedents.
- INFO: snapshot jsonb columns carry no `jsonb_typeof` CHECK; they copy already-constrained columns.

### G: follow-up security review (no-row lock) judged by both reviewers, plus 1 MEDIUM found alongside (fixed, commit f393b0a13)

- Raised item (FOR UPDATE locks nothing when no headline row exists, so a first-row insert could race the restore): both reviewers judged it BELOW threshold. In that branch the restore writes only the three series kinds, which the in-flight check guards in both branches; every series writer runs inside a claimed job that loads inputs before its first write; a lock would have to be taken by every writer and still would not span a compute's separate series and headline commits. Booked as residual (4) in the migration header.
- MEDIUM (migration-reviewer, conf 8): the in-flight check counted only running and done_pending_children, so a sibling compute in failed_retry or pending was missed and could later write a newer headline over restored series. Fixed: every non-terminal status blocks. RED first in arm SUPERSEDED-QUEUED-WRITER; INFLIGHT-STATUS narrowed to failed_final and done. Residual (3) narrowed to the final-attempt orphan.
- CI on PR #1508 showed the live restore test RED: it called the hook with the hop-2 row still 'running', which the in-flight check (fix E) correctly treats as a writer. Fixed in the test (commit 7112af167): it lands the failed mark with the real RPC first, as main_worker does. Passed on the local stack before and after fix G; the gate file passed all 20 arms on the local stack.

### Re-review of G: migration-reviewer CLEAN, rls-policy-auditor CLEAN

LOW/INFO recorded only:
- LOW: on 'superseded' the worker WARNING (job_worker.py ~:22381) says "a newer successful compute landed", which is untrue when a queued or retrying writer caused the refusal.
- INFO: a refusal is never retried; if the queued writer that caused it ends failed_final, hop 1's writes stay (pre-phase behaviour; that writer's own failure is loud).
- INFO: hop 1 in failed_retry at restore time is excluded by id; its retry re-captures 'kept' and protects the new hop 2, so it heals.
- INFO: a headline row present at capture and gone now would restore series with a 0-row UPDATE; nothing deletes strategy_analytics rows except the cascade that also removes the snapshot.
- INFO: the owner check covers only the restore function; a later ALTER FUNCTION OWNER on capture alone would go unchecked.
- (rls-policy-auditor, earlier round) LOW: sync_trades owns keys inside data_quality_flags and writes them outside the three job kinds; a restore can revert those keys until the next sync re-derives them (admin health card only).
