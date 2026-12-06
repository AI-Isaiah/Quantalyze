---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
verified: 2026-12-06T13:45:00Z
status: passed
score: 6/6 entries verified (SC-1); SC-2 is a ship step
verified_at_sha: f88eae48936d9064dc6e714b9d129473bf716255
drift_subjects:
  - supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql
  - supabase/migrations/down/20261206120000-rollback.sql
  - supabase/tests/test_api_keys_venue_identity_uniq.sql
  - supabase/tests/test_swap_account_slot.sql
  - scripts/mutation-floors.mjs
  - analytics-service/routers/exchange.py
  - analytics-service/services/closed_sets.py
  - analytics-service/services/binance_sync_flags.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/analytics_runner.py
  - src/lib/wizardErrors.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/app/factsheet/[id]/v2/basis-context.tsx
behavior_unverified: 0
overrides_applied: 0
---

# Phase 265: CARRIEDMEDIUMS Verification Report

**Phase Goal:** Each of the six MEDIUM `TODOS.md` entries carried out of v1.22 is fixed with a test that is RED on the pre-fix code (PROOF-01), or is closed by a recorded founder ruling.
**Verified:** 2026-12-06 at `f88eae48936d9064dc6e714b9d129473bf716255` (branch `gsd/phase-265-carriedmediums`, worktree `quantalyze-265`)
**Status:** passed
**Re-verification:** No, initial verification

No database, no Docker. Local pg lanes, pytest from `analytics-service/`, vitest, mypy, tsc and the lint scripts were used. The worktree was clean (tracked files) before and after; every neuter below was restored from a byte backup and checked with `cmp`.

## Goal Achievement

### Observable Truths (one per entry, each against the entry's own gate)

| # | Entry / truth | Status | Evidence |
|---|---|---|---|
| 1 | `[225-MT5-SERVER-MISMATCH-TRANSIENT-COPY]`: a session on another server (or none) gets its own retryable answer, never `{valid:true}`, never the permanent blame; adapter twin exists | VERIFIED | `routers/exchange.py` raises 424 `MT5_SERVER_MISMATCH`, `recoverable=True`, `MT5_SERVER_MISMATCH_DETAIL` (static, in `closed_sets.py`) in the `Mt5ServerMismatchError` branch; the login half still answers `NETWORK_UNAVAILABLE`. Founder ruling "New retryable message" is quoted in CONTEXT. **RED check:** I reverted the raise to `NETWORK_UNAVAILABLE`/`NETWORK_ERROR_DETAIL`: 9 failed (`test_mt5_session_on_another_server_fails_closed_transient`, the four `no_server` variants, the two server-changed-mid-probe tests, and both `test_c4_mt5_server_mismatch_carries_its_own_machine_code` cases). Restored, `cmp` clean. Adapter twin `test_the_worker_keeps_retrying_a_session_on_another_server_with_a_named_message` (4 session shapes) exists and passes; it is a pin of unchanged behaviour by its own docstring, the RED gate is the router test, which matches the entry's gate. TS side: wire code row in `VENUE_WIRE_CODE_TO_VERDICT`, `KEY_MT5_SERVER_MISMATCH` card (static copy, `clear_and_retry`), rotate-dialog route membership, STATUS_CONTRACT S-32, contract fixture case; 15 vitest files, 1229 tests green including `wizardErrors`, rosters, dialog-envelope, seam-venue-vocabulary, parity test. |
| 2 | `[225-VENUE-SERVER-NORMALISED-CHECK]`: the database refuses a non-normalised `venue_server` | VERIFIED | Migration `20261206120000` adds `api_keys_venue_server_normal_form` (`IS NULL OR blank OR = lower(btrim(...) COLLATE "C")`), no data-reading `DO` guard (`lint-migration-data-dependence`: 83 allowlisted, 0 NEW), catalogue-only verify, `lock_timeout`, down file with presence precondition. Arm `6v-check-normal-form` has positive controls (normalised and NULL admitted) and asserts the refusal by constraint NAME for upper-case, leading space and trailing tab. Mutation runner `--file test_api_keys_venue_identity_uniq.sql`: `arms: 21/21/0`, `biting: 21`, `6v-check-normal-form  RED (identity ok)` (the `sql` twin drops the live CHECK, which is the pre-fix state). RED-UNDER-SETUP lists the new migration. |
| 3 | `[225-SWAP-LOCKSET-PIN]`: an arm fails when the dependent lock clause is reverted | VERIFIED | Arm `SWAP-lockset` reads the comment-stripped `pg_get_functiondef` and requires `IN (p_new_key, p_old_holder) OR account_shared_with_api_key_id = p_old_holder ORDER BY id FOR UPDATE`; I checked it against `20261123180100_swap_account_slot.sql:149-152`. Mutation runner `--file test_swap_account_slot.sql`: `arms: 25/25/0`, `biting: 25`, `SWAP-lockset  RED (identity ok)` (the `edit` twin replaces the clause with `OR false`, the exact revert). |
| 4 | `[251-FLAG-WRITE-FAILURE-LOG]`: a failed `data_quality_flags` upsert logs at ERROR naming the refusal state and owned keys, exception class only, outcome unchanged | VERIFIED | `job_worker.py` ~3611: `logger.error("... failed to write data_quality_flags ... phase1_read_refused=%s phase1_failed=%s owned_written=%s owned_cleared=%s")` with `type(flag_exc).__name__`, no exception text. **RED check:** `logger.error` -> `logger.warning`: `TestFlagWrite::test_failed_flag_write_logs_the_lost_keys_at_error` and `..._on_mt5_run_logs_without_the_daily_read` both FAILED (2 failed). Restored. |
| 5 | `[253-BINANCE-SYMBOLS-ON-PUBLIC-FLAGS]` (ruling "Counts only on public row"): no symbol string on the anon-readable flags; names go to the operator log | VERIFIED | `symbol_lists_to_counts` maps the seven list keys to `*_count` keys; `job_worker.py` writes `public_dq_flags` only, drops legacy list keys from a stored row, logs names in one WARNING; allowlist and `_valid` now count-only; CSV rebuild carries counts; `DataQualityFlags` TypedDict updated. In-process readers (cursor gate, Phase 250 quiet prefix) read the unconverted drained dict, so SC-3 of Phase 253 still holds. No non-test reader of the old keys remains outside the producers. Review round 1 WR-01 (`phase2_error` raw venue text) was fixed to the class name at both arms (`:2904`, `:3170`); WR-02 (nested `last_success_snapshot.flags`) closed by PROD measurement. **RED check:** `existing_flags.update(public_dq_flags)` -> `update(exchange_dq_flags)`: `TestNoSymbolStringOnPublicFlags::test_no_planted_symbol_reaches_the_upserted_flags` FAILED (the legacy-drop sibling stays green, as it covers separate code). Restored. |
| 6 | `[252-SINGLEKEY-OPTIONS-CASH]`: a single-key options book is stamped `unsmoothed_options_book` so Phase 252's withhold reaches it | VERIFIED | `run_derive_broker_dailies_job`: when `mtm_attempted` (strategy-mode, cash headline, option activity) the prestamp sets `mtm_gated_reason = MTM_REASON_OPTIONS` on success and on degrade; a degrade cause is kept in `mtm_degrade_reason` (review SFH-01), carried by the CSV rebuild under the `not _was_composite` exclusion, popped by the composite stitch; TS copy and tone prefer the degrade cause while every withhold reader still keys on `mtm_gated_reason`. **RED check:** removing the options stamp: 17 failed in `test_mtm_single_key.py`. Restored. The "key-mode" wording in the TODOS entry means a strategy with one key; `is_key_mode` in the code is the allocator-key derive, which owns no `strategy_analytics`, so the stamp's gate is correct. |

**Score:** 6/6 entries verified. SC-1 holds.

### Roadmap Success Criteria

| SC | Status | Evidence |
|---|---|---|
| SC-1: each of the six entries is fixed with a test RED on pre-fix code, or closed by a dated founder ruling | VERIFIED | Truths 1-6 above. Rulings of 2026-12-06 are recorded in `265-CONTEXT.md` for entries 1, 5, 2 and 6. |
| SC-2: each closed entry deleted from `TODOS.md` in the shipping PR and named in its CHANGELOG entry | SHIP STEP | Done by the ship PR, not this branch. Nothing blocks it: all six entries are still present as `[ ]` in `TODOS.md` (lines 188, 295, 314, 321, 326, 330) and no non-planning file cites an entry id as an open owner other than comments in the fix's own code and tests. The ship PR must delete the six entries and name them in its CHANGELOG entry. |

### Required Artifacts / Key Links

| Artifact | Status | Details |
|---|---|---|
| `supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql` and `down/...-rollback.sql` | VERIFIED | Substantive, wired into the gate's `RED-UNDER-SETUP`; sorts last in `supabase/migrations`. |
| `scripts/mutation-floors.mjs` `ARMS_FLOOR = 1169` and its literal mirrors | VERIFIED | `--parse-only`: `coverage: files 103/130`, `arms: 0/1169/0`, exit 0, "No static defects". The mirrors in `gate-family-meta.test.ts`, `mutation-annotation-parser.test.ts` and `mutation-runner-floors.test.ts` all read 1169; those tests pass. No stale `1167` literal is left outside history comments. |
| `closed_sets.MT5_SERVER_MISMATCH_DETAIL` -> router -> `VENUE_WIRE_CODE_TO_VERDICT` -> card -> dialog route set | WIRED | Parity and roster tests green. |
| `job_worker` stamp -> `analytics_runner` CSV carry -> stitch pop -> `composite-read-path` `degradeReason` -> `FactsheetView` copy | WIRED | Tests in `test_mtm_single_key.py`, `test_csv_analytics_runner.py`, `test_stitch_composite_job.py`, `composite-read-path.test.ts`, `basis-context.test.tsx`, `headline-basis.test.ts`. |

### Behavioral Spot-Checks and Gates Re-run (GREEN)

| Check | Result |
|---|---|
| `pytest` (from `analytics-service/`): `test_sync_trades_store_truth`, `test_binance_sync_flags`, `test_binancefills_cursor`, `test_binancefills_e2e`, `test_mtm_single_key`, `test_csv_analytics_runner`, `test_stitch_composite_job`, `test_ingestion_mt5`, `test_mt5_validate`, `test_mt5_validate_parity`, `test_mt5_server_known`, `test_validate_key_venue_transient`, `test_raw_5xx_census`, `test_job_worker`, `test_nullanchor_bound`, `test_derive_broker_dailies_dualmode` | 1201 passed, 2 skipped |
| `vitest` on 15 touched files (wizardErrors, rosters, dialog-envelope, seam-venue-vocabulary, validate-key parity, UpdateMt5SecretDialog, MultiKeyConnectStep, three mutation-floor tests, composite-read-path x2, headline-basis, basis-context, options-cash-wallet census) | 1229 passed |
| Mutation runner `--parse-only` | exit 0, `arms: 0/1169/0` |
| Mutation runner `--file` on both SQL gates | `21/21/0` and `25/25/0`, every arm `RED (identity ok)`, "No defects in the narrowed scope" (exit 2 by design) |
| `npm run typecheck`; `mypy` on `job_worker`, `analytics_runner`, `closed_sets`, `binance_sync_flags`, `routers/exchange` | clean; "no issues found in 5 source files" |
| `lint-migration-data-dependence`, `lint-sql-gates`, `lint-app-guc` | 0 NEW / 0 findings / 0 findings |

I did not re-run the full pytest or vitest suites. The known pre-existing local-env noise (quantstats version, no pytest-xdist, `compute.conventions.test.ts` float snapshot) is outside the phase diff and was not examined further.

### Probe Execution

Step 7c: SKIPPED. The phase declares no `probe-*.sh`.

### Requirements Coverage

None mapped (carried `TODOS.md` MEDIUMs). No orphaned requirements.

### Anti-Patterns Found

No debt marker (`TBD`, `FIXME`, `XXX`) without a reference was introduced in the phase's source diff that I could find in the files I read. No stubs: every new code path is exercised by a test shown RED on its neuter.

### Review State

`265-REVIEW.md` rounds 1 and 2 are `clean` (WR-01 and SFH-01 fixed in `265-REVIEW-FIX.md`; WR-02 closed by measurement). LOW and Info items stay in REVIEW.md per the TODOS rule.

## Notes for the ship step

1. **PROD legacy-key census is point-in-time.** The PROD count of `strategy_analytics` rows carrying any of the seven legacy list keys (top level and nested `last_success_snapshot.flags`) and `phase2_error` was 0 rows on 2026-12-06, taken before deploy. Pre-265 writers run until the deploy. Re-take the same census at ship time and once more after deploy (marker query first).
2. **Migration auto-applies TEST then PROD on merge with no human stop.** The census behind the CHECK (PROD: 11 servers, 0 non-normalised; TEST: 0 rows with a server) was taken on 2026-12-06. Re-run the TEST census if the merge is delayed. The remedy for a refused TEST apply is to revert the merge. A baseline re-dump PR follows the PROD apply (pre-authorized).
3. **CI `sql-mutation` FULL on the PR head compares the new floor with a real biting count.** Locally the two touched files bite 21/21 and 25/25; the 1169 total has not been measured in one full run here.
4. **Ship PR:** delete the six `TODOS.md` entries (SC-2, TODOS rule b), name them in the CHANGELOG entry (this repo's CHANGELOG mechanism, version bump in the same commit), and fix any pointer that cites an entry id as open. Keep `.planning` out of the ship branch.

## Advisory (non-gating)

- Two fixer-round changes are flagged in `265-REVIEW-FIX.md` as semantic choices for the founder: `phase2_error` now stores the exception class name only, and the factsheet MTM copy and tone prefer `mtm_degrade_reason`. The code and tests for both are verified here; they are not goal truths and do not change the status. The new wizard card copy for `KEY_MT5_SERVER_MISMATCH` was authored under the founder's "New retryable message" ruling; the founder has not been recorded as reading the exact text.
- Review LOW notes SFH-R2-L1 (no fall-through for an unknown degrade string) and R2-L1 (class-name collisions in `phase2_error`) stay in REVIEW.md only.

## Gaps Summary

None. All six entries meet their own gate; each key RED claim I spot-checked went red on a neutered copy and green on restore.

---

_Verified: 2026-12-06_
_Verifier: Claude (gsd-verifier)_

## Ship and post-apply readings (2026-12-06)

- Shipped as v0.133.139.0, PR #1469, squash merge `364abae4` (head `54a161f9`, 32/32 checks green, rebased once onto #1468). Main CI on the merge commit: 34 success, 3 skipped.
- Migration `20261206120000` applied to TEST then PROD by Supabase Migrate run `47660733857` (success). Baseline re-dump landed as v0.133.139.1 (`81204b30`).
- PROD, Supabase MCP, marker query first, 13:45Z before push: 0 `strategy_analytics` rows carry a legacy symbol-list key (top level or inside `last_success_snapshot.flags`), 0 carry `phase2_error`, 0 `api_keys` rows the CHECK would refuse. This is why no strip migration shipped.
- PROD, same method, 14:42Z after the apply: `api_keys_venue_server_normal_form` present and validated, ledger row for `20261206120000` present, legacy symbol-list rows 0 (top level and nested), `phase2_error` rows 0.
