---
phase: 273-syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-nev
verified: 2026-12-10T22:30:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: 421932e507390a48bc4525fdd71e958b30195539
drift_subjects:
  - analytics-service/services/trade_resume.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/mt5_client.py
  - analytics-service/services/mt5_concurrency.py
  - analytics-service/services/mt5_xlease.py
  - analytics-service/tests/test_seedhold_bound.py
  - analytics-service/tests/test_mt5_two_process.py
  - analytics-service/tests/test_mt5_xlease.py
  - supabase/migrations/20261210120000_clear_compute_job_seed_hold.sql
  - supabase/schema/functions/clear_compute_job_seed_hold.sql
  - supabase/tests/test_clear_compute_job_seed_hold.sql
  - scripts/mutation-floors.mjs
behavior_unverified: 0
overrides_applied: 0
---

# Phase 273: SYNCFAULTS Verification Report

**Phase Goal:** Two faults that leave stale state behind stop making the next read skip what was never read: a sync run whose re-read bound RPC is down and whose seed-hold mark is then lost, and a process whose MT5 terminal was moved by another process.
**Verified:** 2026-12-10
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

Verified against the code at HEAD, not against SUMMARY claims. The roadmap success criteria are the contract. The CORRECTED notes (founder rulings "Every status (Recommended)", "Two only (Recommended)", the `acquired_at` identity, and the case (iii) booking) are applied as written.

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1: after a down bound RPC and a lost mark (failed mark write, or a mark on a `failed_final` row), the next run does not seed past the unread span | VERIFIED | `trade_resume.py::load_strategy_seed_hold` now takes the MINIMUM mark over every `sync_trades` row of the strategy, any status. It drains every page with `paginated_select`, filters server-side with `.not_.is_("metadata->seed_hold_ms","null")`, and has no `status` filter. A malformed mark on any row returns the malformed shape, so the caller floors at the reach anchor. `job_worker.py` clears through `CLEAR_SEED_HOLD_RPC` only in the `elif _hold_seen:` arm, after the provisional bound landed owned. The clear floor is `max(0, _provisional_unread_ms)`. A failed clear is logged at ERROR and the run finishes. I ran the arms: 179 passed, 7 xfailed. |
| 2 | SC-2: `[okx-set-C]` and `[bybit-set-C]` GREEN with the marker removed; a `failed_final`-with-mark arm is added; each shown RED first | VERIFIED | `_HANDOFF_PARAMS` lines 662-670 of `test_seedhold_bound.py` carry the `okx-set-C` and `bybit-set-C` params with no `marks=`. `grep RESIDUAL_DOUBLE_FAULT` finds only the docstring lineage at lines 54-55 (INTENT CHANGE note), never a marker. `TestSeedHoldDurableHandOff::test_a_failed_final_row_keeps_its_mark_for_the_next_run` exists with 8 venue and state params. 273-02-SUMMARY records the RED-at-HEAD run (`11 failed, 1 passed`) with the set-C `SEEDHOLD-WALK-START` lines and the `failed_final` lines, taken before any production edit. |
| 3 | SC-3: after another process moves the MT5 terminal, the settled and holder records are dropped via the kept lease row, so `mt5_history_wait_due` is True and a two-process test shows the wait is taken; relaunch debt and scrub owed survive (pinned) | VERIFIED | `mt5_xlease.py` pre-reads the lease row and `note_own_grant` re-reads it inside the lease `try`. The foreign verdict rests on `acquired_at`, per the planning correction. `mt5_concurrency.py` calls `forget_mt5_terminal_holder_and_settled` before `before` is read. `mt5_client.py::forget_mt5_terminal_holder_and_settled` pops `_MT5_TERMINAL_HOLDERS` and `_MT5_TERMINAL_HISTORY_SETTLED` and nothing else. `test_mt5_two_process.py` runs a real second OS process over a shared SQLite lease table: A1 wait due, A2 same holder and site, A3 kept when no foreign hold, A4 relaunch debt and scrub owed survive. Neuter V3, which also discards relaunch debt, turns A4 RED. The founder's named limit (the read-then-acquire window) is documented at `mt5_concurrency.py` and in IN-02. |
| 4 | SC-4: PROOF-01 (V-2): each gate relied on goes RED first, is restored from a byte backup (`cp`, `cmp`) and goes GREEN; neuter, command, RED line and GREEN line recorded verbatim per SUMMARY | VERIFIED | All three SUMMARYs carry a PROOF-01 section. Plan 01: RED without the migration (`TEST FAILED (1)` ... "does not exist"), GREEN 14 arms and later 15, twin diagnostic, N-SQL-1 and N-SQL-2 with `cmp-exit=0`, and the verify-block neuter. Plan 02: RED-at-head lines, a neuter table N1 to N7, H2 and H6 with first RED line, summary line and `cmp` [0], plus GREEN-after-neuters `96 passed, 7 xfailed`. Plan 03: RED at head, neuters V1 to V5 each with edit, command, RED line, `cmp_exit=0`, and GREEN `82 passed`. A few of Plan 02's RED lines are elided with `...` in the table, but each row still names its first RED line. |

**Score:** 4/4 truths verified (0 present-but-behavior-unverified).

### Additional ruling and booking checks

| Item | Status | Evidence |
|------|--------|----------|
| Triple-fault arms (case iii) carry a strict marker naming `[273-SEEDHOLD-TRIPLE-FAULT]` | VERIFIED | `RESIDUAL_TRIPLE_FAULT = xfail(strict=True, raises=AssertionError, reason="named residual [273-SEEDHOLD-TRIPLE-FAULT] ...")`, applied to 7 of 8 arms. `binance-first` is GREEN and kept as a regression pin. The run reports 7 xfailed with 0 xpassed, which matches. |
| Relaunch debt and scrub owed survive a handover (pinned) | VERIFIED | `test_mt5_two_process.py` A4, plus `TestForeignHoldThroughTheLease::test_a_foreign_hold_drops_holder_and_settled_and_keeps_the_obligations`. |
| The reader does not hold the daily writers | VERIFIED | The diff touches no writer. `cron.py` and `exchange.py` are unchanged. |
| The migration is a plain `CREATE FUNCTION` that is SECDEF, pins `search_path` and `lock_timeout=3s`, revokes PUBLIC, anon and authenticated, has a catalogue-only verify block, and has a rollback and a generated snapshot | VERIFIED (read) | I read the migration header and the function attributes. |
| Mutation census agrees with the floors | VERIFIED | `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 105/132` and `arms: 0/1195/0`. `mutation-floors.mjs` has `FILES_FLOOR=105`, `ARMS_FLOOR=1195`, `WAIVED_CEILING=0`. |

### Behavioral Spot-Checks (run by me)

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Seed-hold, two-process and lease arms | `cd analytics-service && .venv/bin/python -m pytest tests/test_seedhold_bound.py tests/test_mt5_two_process.py tests/test_mt5_xlease.py -q -p no:cacheprovider` | `179 passed, 7 xfailed in 119.84s` | PASS |
| Census, gate-family, lint and floors vitest | `npx vitest run` on `gate-family-meta`, `lint-sql-gates`, `mutation-annotation-parser`, `mutation-runner-floors` | `4 files, 336 tests passed` | PASS |

I did not re-run the PostgreSQL gate `supabase/tests/test_clear_compute_job_seed_hold.sql` or the local-stack live arm. The first needs a pg-lane and the second needs Docker, and I was told not to start Docker. Their evidence is the SUMMARY's recorded RED and GREEN lines, which are internally consistent with the file. CI's `sql-tests` and `sql-mutation` jobs are the independent re-run.

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| TODO-02 | 273-01, 273-02 | SATISFIED at code level | Truths 1 and 2. The single-run triple fault is booked as a named residual per the founder ruling, not an open gap. |
| VROB-04 | 273-03 | SATISFIED | Truth 3, with the "Two only" correction applied. |

Both stay `Pending` in REQUIREMENTS.md until the phase is closed by `phase complete`, which is the orchestrator's step. They are not orphaned.

### Anti-Patterns Found

No debt marker (`TBD`, `FIXME`, `XXX`) is in the production diff. The review in `273-REVIEW.md` found 0 CRITICAL, 0 HIGH and 0 MEDIUM, with 7 LOW and 3 INFO. The one MEDIUM from the silent-failure hunter (SFH-M1, an observability matter) is not user-facing and not data-integrity. Per the review rule it is booked at ship as `[273-SEEDHOLD-CLEAR-FAILURE-CODE]`, not fixed here.

Noted LOW items that do not block the goal:
- WR-03: the strict xfail on the triple-fault arms also swallows an `AssertionError` raised by a broken premise. It can still go XPASS when the case is closed. It is a pin-strength limit, not a goal gap.
- WR-04: no arm proves the reader drains past page one. It is a gate gap, and in practice the marked set is a handful of rows.
- WR-02: the post-grant lease read can take the full 15 s RPC timeout while the terminal is held.

### Ship-owned items (expected absent on this branch, not gaps)

- `TODOS.md` deletions of `[257-SEEDHOLD-DOUBLE-FAULT]` and `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]`.
- Booking of `[273-SEEDHOLD-TRIPLE-FAULT]` and `[273-SEEDHOLD-CLEAR-FAILURE-CODE]`.
- The CHANGELOG entry, the VERSION bump, and the migration timestamp re-pick after the PROD ledger tip.
- The migration-reviewer and rls-policy-auditor pass required before merge.

### Human Verification Required

None. The orchestrator's WR-05 measurement is already recorded in the review: 0 PROD rows carry a mark, so there is no deploy-time over-fetch.

### Gaps Summary

No gaps. All four success criteria hold in the code at HEAD, with behavioral tests I ran. The two set-C arms are unmarked and GREEN, a `failed_final`-with-mark arm exists, and the seven triple-fault arms are strict-xfail and name `[273-SEEDHOLD-TRIPLE-FAULT]`. The handover drops exactly the holder and settled records, and a real second OS process shows the wait is taken. PROOF-01 RED and GREEN evidence is recorded in every SUMMARY. The limits are the SQL gate and the live arm, which I could not re-run here, and the founder-accepted residuals (the triple fault and the read-then-acquire window).

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_
