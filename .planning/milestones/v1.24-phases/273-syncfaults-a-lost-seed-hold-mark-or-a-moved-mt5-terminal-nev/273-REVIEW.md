---
phase: 273-syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-nev
reviewed: 2026-12-10T00:00:00Z
depth: deep
diff_base: 1dd9bf4b8daeefc9651009d06119b33cc4f6e97b
files_reviewed: 22
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/services/trade_resume.py
  - analytics-service/services/mt5_client.py
  - analytics-service/services/mt5_concurrency.py
  - analytics-service/services/mt5_xlease.py
  - analytics-service/tests/test_compute_job_metadata_merge_live.py
  - analytics-service/tests/test_mt5_two_process.py
  - analytics-service/tests/test_mt5_xlease.py
  - analytics-service/tests/test_mt5_xlease_live.py
  - analytics-service/tests/test_seedhold_bound.py
  - analytics-service/tests/xlease_fakes.py
  - scripts/baseline-content-drift-check.mjs
  - scripts/dump-sql-functions.ts
  - scripts/mutation-floors.mjs
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql
  - supabase/migrations/down/20261210120000-rollback.sql
  - supabase/schema/functions/clear_compute_job_seed_hold.sql
  - supabase/tests/test_clear_compute_job_seed_hold.sql
findings:
  critical: 0
  high: 0
  medium: 0
  low: 7
  info: 3
  warning: 7
  total: 10
  necessity: 1
status: issues_found
---

# Phase 273: Code Review Report

**Reviewed:** 2026-12-10
**Depth:** deep (cross-file: the worker seed block through the epilogue bound write, the bound RPC's R-branches, the lease migration's acquire upsert, every `mt5_history_wait_due` and `mt5_terminal_holder` caller)
**Files Reviewed:** 22
**Status:** issues_found (LOW and INFO only)

## Summary

**No CRITICAL, HIGH or MEDIUM finding.** Every finding is LOW or INFO. Under the repo rule (CLAUDE.md, "TODOS.md holds open work only" (a)), they are recorded here and nowhere else.

**Severity mapping to the frontmatter keys.** `critical` counts CRITICAL plus HIGH. `warning` counts MEDIUM plus LOW. `info` counts INFO. The `high`, `medium` and `low` keys are given for readers who use the five levels. `necessity` counts necessity findings among `warning` and `info` and is not added to `total`.

**Rulings respected.** The review does not re-raise any of the three founder rulings: "Durable hand-off (Recommended)", "Every status (Recommended)" and "Two only (Recommended)". It also does not re-raise the booked case (iii) `[273-SEEDHOLD-TRIPLE-FAULT]`, or the named read-then-acquire limit. A finding that touches the limit (IN-02) is filed only because the window is wider than its wording says.

### What was traced and holds (so nobody re-traces it)

**Seed data integrity.**
- Can the clear remove a mark whose span the bound just recorded does not cover? No.
  - The clear runs only in the `elif _hold_seen:` arm (`job_worker.py:2777`), after the provisional `set_strategy_fills_reread_bound` returned owned.
  - `_hold_seen` is set only inside `if fills_since_ms is not None` (`job_worker.py:2623`), so the floor is the seed, which is at or below every term the run read.
  - On an owned answer the bound RPC leaves `unread_from` at or below the passed value: R1 inserts it or takes LEAST, R2 re-points to it, R5 takes LEAST (`supabase/schema/functions/set_strategy_fills_reread_bound.sql`). Every mark the SQL clears (at or above the floor) is therefore covered by the bound row.
  - A mark written after the read can only come from a re-claimed row. The zombie's clear is fenced by token.
  - Even when the `tgt` CTE re-checks a concurrently written mark under EvalPlanQual, that mark is at or below the new owner's seed, and that seed is at or below the zombie's bound, so it is covered.
- Paths from the clear to the epilogue `_set_bound` (`job_worker.py:3391`) that could reach R6, R4 or R3 without the walk running from the seed: none found.
  - `_bound_read` is set only under `_RAW_TRADE_INGESTION_ENABLED` (`job_worker.py:2468`, `2514`).
  - `_fills_read_skipped` with `_bound_read` still True occurs only on the provisional-write exception path. That path sets `phase2_failed`, so `_earliest_through()` gives walk start minus 1 and the epilogue takes R4 at or below the seed.
  - An early return or a raise after the clear never reaches the epilogue, so the provisional row survives.
- Deribit `-1` seed. A `-1` seed can only come from an existing bound row at or below `-1`, since marks, the column and the high-waters are at least 0. That row already covers the span, so `max(0, …)` on the clear and the mark RPC's 22023 on `-1` lose nothing.
- Malformed marks. `_bound_read` implies `_reach_anchor_ms is not None`, so a malformed mark always floors the seed at the reach. A valid mark that the malformed answer discarded and that sits below the floor is kept by the SQL's below-floor rule.
- Python/SQL malformed parity holds for strings, booleans, JSON null, arrays, objects, negatives and fractions, including `1.0`. The jsonb numeric normalisation of exponents (`1e3` becomes `1000`) agrees on both sides.

**Clear call.**
- A 55P03 lock timeout, a missing function and a network blip all land in the `except Exception` at `job_worker.py:2812`. Each is logged at ERROR with the class only, and the run finishes.
- An orphan answer (0) changes nothing (see WR-01 for its logging).

**Migration.**
- Plain `CREATE FUNCTION`, SECURITY DEFINER, pinned `search_path` and `lock_timeout=3s`.
- The REVOKE names PUBLIC, anon and authenticated. The verify block reads the catalogue only and asserts all of it.
- `ORDER BY j.id … FOR UPDATE OF j` locks in sort order and waits rather than skipping.
- The only UPDATE trigger that does work is `AFTER UPDATE OF status`, which a metadata-only UPDATE does not fire.
- The rollback drops the function only and documents the ledger row.

**Census.** Re-measured with `node scripts/mutation-runner/run.mjs --parse-only`: `coverage: files 105/132`, `arms: 0/1195/0`. This agrees with `FILES_FLOOR=105`, `ARMS_FLOOR=1195` and `WAIVED_CEILING=0` in `scripts/mutation-floors.mjs`.

**MT5 verdict.**
- The one production `mt5_history_wait_due` call (`job_worker.py:9997`) runs inside the lease body, after the forget.
- The only readers of the holder registry are `mt5_history_wait_due` and the lease's own before/after diff.
- Rows in `mt5_terminal_leases` are never deleted. The acquire upsert stamps a fresh `now()` only for a different token (`20261126140000_mt5_terminal_lease.sql:146-150`). So "no row, no refusal" really does mean nobody ever held the terminal, and `acquired_at` really does identify the grant.
- Refusals, an unreadable row, a missing own record and the local-only fallback all read as foreign, which is the safe direction.
- Relaunch debt and scrub owed are not touched (`mt5_client.py:834-835`).
- The pre-read sits before the `try` with nothing pending. The post-grant read sits inside the lease's `try` (`mt5_concurrency.py:585`). No `await` separates the grant from that `try`.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01 (LOW): an orphan answer from the clear is silent, unlike the mark write's

**File:** `analytics-service/services/job_worker.py:2810-2825`
**Issue:** `_clear_seed_hold` returns 0 when the caller fence fails, which means the watchdog re-claimed the job between the owned bound write and the clear. It also returns 0 when there is nothing to clear. The `else` arm logs only when `_cleared > 0`.
- Because `_hold_seen` is True, this run did read at least one mark, or a malformed value that the SQL always clears. A 0 here is therefore almost always an orphan.
- The sibling mark write logs `worker_orphan_write_blocked` on its False answer (`job_worker.py:2746-2751`), so the two halves of one mechanism disagree on observability.
- Nothing is lost, because the next owner re-reads the marks. But a fence that stays mismatched (for example a claim token that never reaches `job`) would leave every run of the strategy re-reading from its oldest mark until the reapers remove the row, and nothing would show it.

**Fix:** In the `else` arm, when `_hold_seen` and `_cleared == 0`, log one WARNING in the existing orphan shape: `worker_orphan_write_blocked: clear_compute_job_seed_hold changed no row for strategy %s (job %s) after the run read a mark — watchdog reclaim race or a fence mismatch; the next run re-reads the mark`.

### WR-02 (LOW): the post-grant read takes the full 15 s RPC timeout inside the hold, ignoring the caller's bound

**File:** `analytics-service/services/mt5_xlease.py:659-678`, called from `analytics-service/services/mt5_concurrency.py:585`
**Issue:**
- The pre-read was bounded by the caller's remaining bound after review (deviation 2, V5), because "a hung SELECT would otherwise delay a bounded (interactive) caller by up to 15 s".
- `note_own_grant` runs on every lease, interactive `wait_s` callers included, and its `_bounded_peek` uses `_MT5_XLEASE_RPC_TIMEOUT_S` (15.0 s, `mt5_xlease.py:147`). It does this while holding the terminal and before the body starts.
- A hung SELECT therefore adds up to 15 s to an interactive validate's body and to the terminal hold seen by every other caller, which is the hazard V5 removed from the pre-read.
- Nothing is lost, because the timeout pops the record and the next lease reads as foreign.

**Fix:** Bound the post-grant read with a short constant, for example `_MT5_XLEASE_MIN_ATTEMPT_S` (0.5 s) or a dedicated 2 s constant, instead of the RPC timeout. On timeout it already pops the own record, which is the safe direction. Add an arm beside `test_a_hung_pre_read_never_holds_a_bounded_caller_past_its_own_bound` that hangs the second peek and asserts that the body is entered within the short bound.

### WR-03 (LOW): the strict xfail on the triple-fault arms also swallows a broken premise

**File:** `analytics-service/tests/test_seedhold_bound.py:231-241` (marker), `977-985` and `577-586` (premise asserts)
**Issue:** `RESIDUAL_TRIPLE_FAULT` is `xfail(strict=True, raises=AssertionError)`. The premise checks are plain `assert` statements, which also raise `AssertionError`: `_premise_run1`, "run 1 must have lost its mark write" and "`bounds.rows == {}`".
- Suppose the harness drifts so that run 1 no longer loses its writes, for example because a bound-RPC name change means `FlakyBounds` stops failing the call. Then the premise fails, the arm reports `xfailed` and the suite stays green.
- After that the arm pins nothing, and it can never XPASS when case (iii) is really closed. `strict=True` only catches an XPASS, not a broken premise.
- For a booked MEDIUM data-integrity residual this is a pin that cannot fail in one direction (CLAUDE.md: gates "must be able to fail").

**Fix:** Raise the premise failures as something other than `AssertionError`, for example `pytest.fail(...)`, which raises `Failed` and is not covered by `raises=AssertionError`. Alternatively, move the premises into a helper that raises a dedicated `PremiseError`. Only the final `_verdict` should raise `AssertionError`.

### WR-04 (LOW): no arm proves the reader drains past page one

**File:** `analytics-service/services/trade_resume.py:255`; `analytics-service/tests/test_seedhold_bound.py:1283-1332`
**Issue:** The reader moved to `paginated_select` because "a missed row would be a skipped span".
- The query pin asserts `order=id.asc` and `offset=0` on a single request whose mock answers two rows.
- No arm puts the minimum mark on page two, with 1000 rows on page one.
- A regression to one bounded read, `.order("id").range(0, 999).execute()` or `.limit(1000).execute()`, would pass the pin, every `JobsStore` arm, and the unbounded-select census, which accepts a literal `.limit` under the cap as BOUNDED (`tests/test_unbounded_select_census.py`, the limit arm).
- In practice the marked set is a handful of rows, so this is a gate gap, not a live defect.

**Fix:** Add one mock-transport arm whose handler answers 1000 rows of mark 5 to `offset=0` and one row of mark 3 to `offset=1000`. Assert two requests and `got == (3, None, False)`.

### WR-05 (LOW): marks hidden under Phase 257 become live at deploy, and nobody has counted them

**File:** `analytics-service/services/trade_resume.py:205-275`
**Issue:**
- Under Phase 257 a mark on an older row was superseded once a newer mark-less `done` row existed (newest-`done`-only reader).
- The min-over-every-status reader now reads every surviving mark, up to 30 days back for `done` rows and 90 days for failed ones, which covers everything since 257 shipped on 2026-11-28.
- At the first run after deploy, each strategy carrying such a row lowers its seed to the oldest mark and over-fetches once. On Bybit that can use the whole read deadline and continue through the bound on later runs.
- This is the safe direction and converges, because the same run records its bound and clears. But neither RESEARCH nor the PLANs measured how many rows carry the key (`grep` for legacy, rollout or PROD counts: none).

**Fix:** Before the ship's merge, run a PROD read through the MCP, with the marker query first:

```sql
SELECT count(*), count(DISTINCT strategy_id), min((metadata->>'seed_hold_ms')::numeric)
  FROM compute_jobs
 WHERE kind = 'sync_trades' AND metadata ? 'seed_hold_ms';
```

Record the answer in the ship's CHANGELOG "Notes". A non-zero count is an expected one-time over-fetch, not a defect.

### WR-06 (LOW): the cancellation test's wait loop has no timeout

**File:** `analytics-service/tests/test_mt5_xlease.py:1740`
**Issue:** `while len(fake.peeks) < 2: await asyncio.sleep(0.01)` waits for the post-grant read to start. If a regression removes `note_own_grant` or moves it after `yield`, the second peek never happens and the test hangs instead of failing. `analytics-service/pytest.ini` sets only `faulthandler_timeout = 900`, which dumps tracebacks and kills nothing, so the `python` job sits until its job timeout.

**Fix:** Bound the wait, for example `await asyncio.wait_for(_until_two_peeks(), timeout=5.0)`, or count iterations and `pytest.fail("the post-grant read never started")` after a deadline.

### WR-07 (LOW): the claimed row's own-mark read is already covered by the reader (already-defended-elsewhere)

**File:** `analytics-service/services/job_worker.py:2608-2619`
**Category:** necessity
**Issue:** The every-status reader selects every `sync_trades` row of the strategy carrying the key, with no status filter (`trade_resume.py:238-246`). That includes the claimed `running` row itself, read fresh rather than from the claim-time snapshot in `job["metadata"]`. So `_own_hold_ms`, and its malformed `_hold_read_failed` arm, can never add a term the reader did not already return. Measured by the plan's own neuter: "H6 alone … `if False:` … 96 passed, 7 xfailed: GREEN" (273-02-SUMMARY). The planner kept it as "redundant but harmless" (planner decision 3, not a founder ruling).

**Fix:** Removal is a scope decision, not a defect fix. Either delete the own-row read in a later cleanup and re-point H6, or keep it with a one-line comment stating that it is redundant with the every-status reader and kept as defence in depth. It is listed so the next reader does not take it for a load-bearing term.

## Info

### IN-01 (INFO): every foreign lease now writes an "unknown → K" handover row, even when the terminal never left K

**File:** `analytics-service/services/mt5_concurrency.py:636-641`
**Issue:**
- After the forget, `before` is None. Any successful login in the body then writes a `mt5_terminal_handover` row with `previous_holder = HOLDER_UNKNOWN`.
- This includes the A2 shape: the same key in both processes, where no account switch happened.
- With the worker and the API alternating, that is roughly one row per lease. The behaviour is stated and pinned (`test_the_handover_row_after_a_foreign_hold_names_an_unknown_predecessor`).
- No code reads these `cron_runs` rows today (`grep` over `src/`, `analytics-service/` and `supabase/migrations/` finds only the writer and tests), so the cost is noise in an audit record that is meant to name a displaced holder.

**Fix:** None required. If the record gains a reader, consider suppressing the row when `after` equals the lease's own `holder` and the forget was the only reason `before` is None.

### IN-02 (INFO): the pre-read can go stale across the whole acquire retry loop, not only across one acquire

**File:** `analytics-service/services/mt5_xlease.py:908-913`, `1052-1054`
**Issue:**
- The row is read once, before the loop. When the acquire answers with errors or timeouts and no refusal, the loop can poll for up to `_MT5_XLEASE_ERROR_BUDGET_S` (unbounded caller) or to the deadline.
- Another process that acquires and releases during that time is not seen: there is no refusal, and the pre-read row is stale.
- This is the founder's named limit by letter ("between this process's pre-read and its own acquire"). It is filed only so that the window is known to stretch over the retry loop. It is not a request to close it.

**Fix:** None (named limit). If it is ever revisited, re-reading the row after the last errored attempt, before the grant, narrows the window back to a single round-trip without a migration.

### IN-03 (INFO): the test fakes are looser than production on two fences

**File:** `analytics-service/tests/test_seedhold_bound.py:324-341`; `analytics-service/tests/_binance_fills.py:450-469`
**Issue:**
- `JobsStore.rpc`, the mark write, merges into any running row with a matching token without checking `kind = 'sync_trades'`.
- `RereadBounds.rpc` answers owned without consulting the claim token, unless `owned=False` is set.
- Neither changes a verdict today, because every arm sets the fences explicitly. But an arm that relies on the fake to reject a wrong-kind or stale-token call would pass vacuously.

**Fix:** Optional. Add the kind check to `JobsStore.rpc` to match `clear_rpc`'s caller fence.

---

_Reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_


## Silent-failure hunter (round 1, 2026-12-10)

Run alongside gsd-code-reviewer over the same diff. 0 CRITICAL, 0 HIGH, 1 MEDIUM, 3 LOW.

- **SFH-M1 (MEDIUM, observability; not user-facing, not data-integrity)**: the clear-failure log in `analytics-service/services/job_worker.py` (about lines 2812-2818) carries only the exception class, so every PostgREST failure reads `APIError`: a transient 55P03 lock timeout looks the same as a missing function, a permission error or a 22023. Because the every-status reader makes a mark sticky until cleared, a clear that fails on EVERY run means every later run re-reads from the oldest mark (or the reach anchor) until the 30/90-day reaper. Fix direction: log the PostgREST error code (`getattr(clear_exc, "code", None)`, never message text) and branch on `is_missing_rpc`. **Disposition:** the only MEDIUM, and not user-facing, so per the review rule there is no fixer round; booked in `TODOS.md` at ship as `[273-SEEDHOLD-CLEAR-FAILURE-CODE]`.
- SFH-L2 (LOW): a clear returning 0 while a mark was read logs nothing (same as WR-01).
- SFH-L3 (LOW): `_foreign_reason` returns not-foreign when the lease row is gone though an own record exists; no code deletes lease rows.
- SFH-L4 (LOW): the `_note_peek_unknown` rate limit is shared across exception classes and sites.

LOW and INFO items are recorded here only, per the repo rule.

## Orchestrator measurement for WR-05 (2026-12-10)

PROD (marker query first, via the Supabase MCP, read-only): `compute_jobs` rows with `kind = 'sync_trades'` carrying `seed_hold_ms`, grouped by status: **0 rows** in every status. No mark hidden under the Phase 257 reader becomes live at deploy, so there is no deploy-time over-fetch.
