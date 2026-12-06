---
phase: 266-keyaheadcap-the-no-advance-weekly-cap-releases-when-a-strate
verified: 2026-12-06T13:00:00Z
verified_at_sha: 16c932832abba4808b40fbf243cdd429ce2d0e07
status: passed
score: 6/6 must-haves verified
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql
  - supabase/migrations/down/20261206103400-rollback.sql
  - supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql
  - supabase/tests/test_ledger_refresh_fanout.sql
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_key_mode_linked_strategy_recompute.py
  - analytics-service/tests/test_ledger_refresh_gates.py
  - scripts/mutation-floors.mjs
  - .github/workflows/ci.yml
human_verification_resolved: "2026-12-06 post-deploy PROD read passed (see section Post-deploy PROD reading)"
human_verification:
  - test: "Post-deploy PROD read (read-only, Supabase MCP, marker query first) after the merge and the PROD apply of 20261206103400. Read PROD's live body of public.enqueue_ledger_refresh_for_strategies and confirm it carries the key-ahead conjunct twice. Then, for the three strategies (prober md5 tags 6c8f6fec, a1697b00, bd9af788), read compute_jobs and csv_daily_returns."
    expected: "Each of the three gets a strategy-mode derive_broker_dailies at the next :25 tick after the apply. Their strategy-mode series then reaches their key's newest key-mode day (2026-12-04 or later). The Phase 246 strategy-freshness prober check clears. The tiny-base days 2026-11-26..12-03 stay absent (no backfill)."
    why_human: "Needs PROD, which cannot be reached before merge. The migration auto-applies TEST then PROD on merge, so this reading only exists afterwards. Confound: with no fix the cap re-admits these strategies at about 2026-12-09 16:25Z/17:25Z. A reading after that time cannot tell the fix from the window expiring. In that case the verdict rests on lane arm KA1 plus the live PROD function body read, and must say so."
---

# Phase 266: KEYAHEADCAP Verification Report

**Phase Goal:** A key-backed strategy whose own key has written a key-mode day newer than the strategy's last return date gets its strategy re-derive at the next refresher pass, instead of being held up to 7 days by Phase 214 FRESHTRUTH's no-advance weekly cap. Idle accounts (key series idle too) and composites keep the cap.
**Verified:** 2026-12-06
**Status:** human_needed
**Re-verification:** No, initial verification

All evidence below was re-run in this session on HEAD `16c932832abba4808b40fbf243cdd429ce2d0e07`, not read from the SUMMARYs.

## Goal Achievement

### Observable Truths

| #  | Truth | Status | Evidence |
| -- | ----- | ------ | -------- |
| B1 | A cap-shaped strategy whose own key holds a key-mode day after its last return date gets one `derive_broker_dailies` from the next fan-out tick (arm KA1) | VERIFIED | Fan-out gate on a pg-lane with the file's own 26-entry RED-UNDER-SETUP list (last entry the new migration): exit 0, `ALL 44 ARMS EXECUTED (... KA1, KA2 ... SK5 ...)`. Same gate on a lane stopped at 20261114152300 (25 entries): exit 3, `TEST FAILED (KA1): ... produced 0 new job(s), expected exactly 1 — the no-advance weekly cap still holds a strategy whose key is ahead of it`. KA1 is RED before the fix and GREEN after. |
| B2 | The cap still holds a no-advance strategy whose key has no newer day (KA2); all older arms stay green | VERIFIED | KA2 executes and passes in the same 44-arm run. NA1-NA6 and SK1-SK4 are in the passed roster. The predicate is `AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date)`. It sits inside the no-advance OR-group only; the marks-paused branch is untouched. A composite has `api_key_id` NULL, so the equality is never true and the branch is unchanged. |
| B3 | A key-ahead, cap-shaped strategy that loses its slot to the per-venue cap is named in no `no_advance_weekly_cap` skip row (SK5) | VERIFIED | SK5 passes in the 44-arm run. The same conjunct is in the skip-count statement. The snapshot diff shows it spliced after `cj4`, before the marks-paused NOT EXISTS, character-identical to the candidate copy. |
| B4 | The key-derive helper no longer holds a key-ahead strategy behind the no-advance window (a completed derive+compute pair 30 h or 6 d old). The 20-hour cooldown, the marks-paused weekly arm and the in-flight guard are kept | VERIFIED | `git diff d7302f814..HEAD -- analytics-service/services/job_worker.py` shows only the arm's removal, the narrowed `select("last_return_date")`, and comment and docstring rewrites. The five `_LINKED_RECOMPUTE_*` constants are untouched. `last_end >= per_key_end: continue` (job_worker.py:5598) precedes the window check, so under the narrowed predicate the removed arm was provably always false. Pytest of the two target files: 69 passed. The tests against the pre-phase helper (swapped in from `d7302f814`, then restored byte-identical): `test_a_key_derive_that_runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week[30-mt5]` and `[144-mt5]` FAIL, 30 others pass. With the new helper restored: 32 passed in that module. The 8-day parametrization passes on both versions, so it adds no discrimination; the 30 h and 6 d cases do. |
| B5 | The re-based SECURITY DEFINER body keeps `SET search_path`, the REVOKE, a catalogue-only STEP 2, and a VAC-04 ack that matches the pre-regeneration snapshot | VERIFIED | The migration's `prod-body-ack` is `89213e64...3ed3473ce`. Re-measured: `node scripts/sql-body-normalize.mjs --diff-bodies <d7302f814 snapshot> <same>` prints `MATCH` with that exact hash. `lint-migration-data-dependence`: 0 NEW refusals. `lint-sql-gates`: 0 findings. `npm run schema:functions:check`: snapshot current (148 functions). The snapshot's source line names the new migration. |
| B6 | Every twin of the gate bites and the census moved consistently | VERIFIED | `node scripts/mutation-runner/run.mjs --parse-only`: no static defects. Subset run `--file supabase/tests/test_ledger_refresh_fanout.sql`: `arms: 50/50/0`, `biting: 50`, `lane-invocations: 50`, `No defects in the narrowed scope`, and KA1, KA2, SK5 each `RED (identity ok)`. The exit code of 2 is the runner's documented exit for a narrowed run. `ci.yml` ARMS_FLOOR 640 to 643 (fan-out term 41 to 44) and `mutation-floors.mjs` ARMS_FLOOR 1167 to 1170, both +3. Vitest on the four census files plus `ci-anti-skip-gate.contract.test.ts`: 5 files, 1262 passed. |

**Score:** 6/6 truths verified (0 present, behavior-unverified). The PROD behavior is the human item below, not a failed truth.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql` | Forward migration, 1440 lines | VERIFIED | Newest migration by stamp. The only migration newer than 20261114152300 that defines the function. Applied in the lane. |
| `supabase/migrations/down/20261206103400-rollback.sql` | Rollback restoring the 20261114152300 body | VERIFIED | Present. The review byte-diffed its body against the 20261114152300 body: identical. Not re-run here. |
| `supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql` | Regenerated snapshot | VERIFIED | `schema:functions:check` current; carries the conjunct twice. |
| `supabase/tests/test_ledger_refresh_fanout.sql` | Arms KA1, KA2, SK5, apply list +4 | VERIFIED | 44-arm sentinel executed. |
| `analytics-service/services/job_worker.py` | Helper without the no-advance arm | VERIFIED | mypy strict as CI runs it: `Success: no issues found in 150 source files`. |
| `analytics-service/tests/test_key_mode_linked_strategy_recompute.py` | Narrowed behavior pinned both directions | VERIFIED | RED on the old helper, GREEN on the new. |
| `analytics-service/tests/test_ledger_refresh_gates.py` | Census moved to the new file, window 9 | VERIFIED | Passes (69 with the sibling file). |
| `scripts/mutation-floors.mjs`, `.github/workflows/ci.yml` | Floors +3 | VERIFIED | See B6. |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| fan-out gate | new migration | last RED-UNDER-SETUP entry (line 405) and the edit-twin steps | WIRED | The lane built from that list ran green; the mutation runner reported 0 occurrence-mismatch lines. |
| fan-out gate | `20260624120000_csv_daily_returns_per_key_axis.sql` | RED-UNDER-SETUP | WIRED | In the apply list; the body reads that table without a 42P01. |
| `test_ledger_refresh_gates.py` | new migration | `_FANOUT_MIGRATION_NAME`, superseded set, window 9 | WIRED | Passes. |
| helper constants comment | fan-out snapshot | names the function and snapshot path, not a stamp | WIRED | Diff confirms. |
| helper tests | `_derive` call sites | drive the real epilogue | WIRED | The review traced both call sites (short exit and main exit); `per_key_end` is a key-mode row that exists at call time. |

### Data-Flow Trace (Level 4)

Not applicable in the UI sense. The predicate reads `csv_daily_returns` (`api_key_id`, `date`), which the key-mode derive writes through the shared writer, via the unique index `csv_daily_returns_api_key_date_key`. The `csv_daily_returns_source_xor` CHECK makes an `api_key_id` row always a key-mode row. KA1 exercises this end to end on a real Postgres cluster.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Fan-out gate on the new body | pg-lane run, apply list from the gate header | exit 0, `ALL 44 ARMS EXECUTED` | PASS |
| KA1 RED before the fix | pg-lane run stopped at 20261114152300 | exit 3, `TEST FAILED (KA1)` | PASS |
| Mutation twins | `run.mjs --parse-only`, and `--file` subset | no static defects; 50/50/0, biting 50 | PASS |
| Snapshot current | `npm run schema:functions:check` | current, 148 functions | PASS |
| Helper tests | `pytest tests/test_key_mode_linked_strategy_recompute.py tests/test_ledger_refresh_gates.py -q` | 69 passed | PASS |
| Helper tests RED on old helper | swap in `d7302f814` job_worker.py, rerun, restore | 2 failed (30 h, 144 h), file restored byte-identical | PASS |
| mypy strict | CI's command from `ci.yml` | no issues in 150 files | PASS |
| Census vitest | five files | 1262 passed | PASS |

### Probe Execution

No phase-declared `probe-*.sh`. The fan-out gate and mutation runner above are the executable probes. Step skipped otherwise.

### Requirements Coverage

No requirement IDs are mapped (ROADMAP: "none mapped (debug-session finding)"). No orphaned requirement.

### Anti-Patterns Found

None. No `TBD`, `FIXME` or `XXX` in any phase-modified file. No new log line, no constant changed, no CHANGELOG, VERSION or package.json edit (the 266-02 prohibitions hold), and no baseline file touched (the 266-01 write scope holds).

### Human Verification Required

#### 1. Post-deploy PROD reading

**Test:** After the merge and the PROD apply, with PROD read only through the Supabase MCP and the marker query first, read the live function body. Then read the three strategies (prober tags 6c8f6fec, a1697b00, bd9af788).
**Expected:** Each gets a strategy-mode `derive_broker_dailies` at the next :25 tick. Their strategy-mode series reaches their key's newest key-mode day. The Phase 246 strategy-freshness check clears.
**Why human:** Needs PROD. If the apply lands after about 2026-12-09 16:25Z/17:25Z, the window would have expired anyway, so the verdict then rests on arm KA1 plus the live body read, and says so.

### Gaps Summary

No gaps. Every must-have that can be checked before merge is verified by re-running it. Two things were not re-run: the full-corpus mutation run (CI `sql-mutation` compares it against a real biting count) and the Docker `sql-tests` lane. The review round reported not running them either. The rollback's execution on the lane was not repeated here.

---

_Verified: 2026-12-06_
_Verifier: Claude (gsd-verifier)_


## Post-deploy PROD reading (2026-12-06, read-only via the Supabase MCP, marker query first: PRODUCTION)

- **Merge and deploy:** #1467 was squash-merged as 7b26ee80 at 12:21Z. Supabase Migrate run 47648796749 applied the migration to TEST and then PROD, and the bot pushed the re-dump v0.133.138.1 (6ab299d80) to main. The analytics `/health` endpoint reports git_sha 6ab299d80, so the helper change is live as well.
- **Live function:** the PROD ledger tip is `20261206103400`. The live body of `public.enqueue_ledger_refresh_for_strategies` carries the key read `csv_daily_returns r` twice (the candidate query and the skip statement).
- **The three strategies (prober tags 6c8f6fec, a1697b00, bd9af788):**
  - The 12:25Z tick, the first after the apply, enqueued a strategy-mode `derive_broker_dailies` (source `ledger-refresh`) for 6c8f6fec and a1697b00. The 13:25Z tick did the same for bd9af788. This is the per-venue cap of 2 per tick, as designed. Each chained a compute, and all six jobs are `done`.
  - Each one's strategy-mode series now ends at 2026-12-05, equal to its key's newest key-mode day, and the staleness view reads `is_stale = false`. The tiny-base days 2026-11-26..12-03 hold 0 strategy rows, so nothing was backfilled.
  - The prober's strategy-freshness comparison (key newest minus strategy newest > 2 days) now reads a gap of 0 days for all three.
- **The idle account keeps the cap:** 657695af still reads 2026-10-09 on both its series.
- **Confound ruled out:** all of this happened on 2026-12-06, three days before the cap alone would have re-admitted these strategies (about 2026-12-09 16:25Z). So the fix produced it.

Status moved from `human_needed` to `passed`.
