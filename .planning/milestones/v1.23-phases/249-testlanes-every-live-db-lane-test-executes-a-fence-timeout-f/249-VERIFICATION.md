---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
verified: 2026-12-01T16:30:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: dc3d3dd7c4601808c38b1aadaab4cac1ef1e13b0
drift_subjects:
  - scripts/live-db-execution-ledger.mjs
  - scripts/live-db-execution-ledger.txt
  - src/__tests__/live-db-execution-ledger.contract.test.ts
  - src/__tests__/wizard-rpcs-live-db.test.ts
  - src/__tests__/sanitize-user-finite-ban.test.ts
  - src/__tests__/lint-gate-cache-free.test.ts
  - supabase/migrations/20261201150000_sanitize_user_finite_ban.sql
  - supabase/migrations/down/20261201150000-rollback.sql
  - supabase/schema/functions/sanitize_user.sql
  - analytics-service/tests/test_compute_jobs_fencing.py
  - analytics-service/tests/live_db_transport.py
  - .github/workflows/ci.yml
  - .github/workflows/contracts.yml
behavior_unverified: 1
behavior_unverified_items:
  - truth: "SC1 / LANE-01: the live-DB execution ledger reads ENTRY_COUNT = 0 with no assertion weakened, and the wizard RPC role-gate failure is resolved per the founder's ruling (the arms actually PASS on the lane)"
    test: "Read the PR's frontend-live-db-lane job log: the ledger gate line `[live-db-ledger] OK ... (0/0)`, the `executed: N (N passed, 0 failed)` line with N at or above EXECUTED_FLOOR (425), and no `NEW:` / `STALE:` block. Bind the reading to the PR head SHA."
    expected: "The wizard arms re-seeded as service_role pass, the P916 arm passes against migration 20261201150000, the WR-02 throw does not fire (discovery_categories is replayed by the refdata allowlist), and executed count >= 425."
    why_human: "The lane boots a Docker local stack, which this verification may not do. The lane-measured evidence (436 executed, 0 failed, ENTRY_COUNT 0/0) is plan 04's SUMMARY and PREDATES review round 1 and 2 fixes (WR-02 wizard throws, the beforeAll fail-loud guard, EXECUTED_FLOOR = 425, SF-M3 repair block). Locally the 7 wizard arms are skipped (no live DB), so presence and wiring is all that can be shown here."
---

# Phase 249: TESTLANES Verification Report

**Phase Goal:** Every test lane runs what it claims: a live-DB ledger at `ENTRY_COUNT = 0` with the wizard 42501 resolved per the founder ruling; a fence-RPC timeout fails and never skips green, with `rpc` still non-idempotent; the lint gate reports the same warnings cold and warm; and PROD's image crash risk is measured locally and routed.
**Verified:** 2026-12-01
**HEAD:** 375c365f912bff818a71dbae94023d5189927b3d, branch `gsd/phase-249-testlanes`
**Status:** passed (2026-12-01: the human item was resolved by the PR's lane CI run; see Resolution below)
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | SC1 / LANE-01: ledger reads `ENTRY_COUNT = 0`, no assertion weakened, wizard 42501 resolved per ruling | PRESENT_BEHAVIOR_UNVERIFIED | Static half VERIFIED: `scripts/live-db-execution-ledger.txt` has zero non-comment lines and `# ENTRY_COUNT = 0`; `ENTRY_CEILING = 0` in `live-db-execution-ledger.mjs:135`; self-test `OK: 23 cases` rerun; contract test passes. Founder ruling applied: six seeds call `admin.rpc("create_wizard_strategy")`, no migration grants `authenticated` back, the create-RPC arm is a service_role happy path and the refusal arm pins `42501` plus `/permission denied for function create_wizard_strategy/` for a matching and a mismatching `p_user_id`, with a no-row-written check. The 7 `it.skipIf` arms are all still present (8 grep hits before, 1 was a header comment), no arm deleted, none added. The P916 arm (`sanitize-user-rpc.test.ts`) is byte-untouched. The sanitize_user root cause is fixed by migration `20261201150000` (finite `9999-12-31` ban). BEHAVIORAL half not verifiable here: see Human Verification. |
| 2 | SC2 / LANE-02: a sustained fence RPC read timeout fails, never skips green; `rpc` stays off the retried side | VERIFIED | `_rpc_retry_timeout` (`test_compute_jobs_fencing.py:773-805`) is a single call; a timeout (type-classified, `httpx.TimeoutException` or `TransportRetryExhausted.last_exc_type`) goes to `pytest.fail(..., pytrace=False)` outside the except block (no chained text); other errors re-raise unchanged. `_NON_IDEMPOTENT_BUILDER_METHODS` still contains `rpc` (`live_db_transport.py:147`), file byte-unchanged since plan start. Reran `-k rpc_retry_timeout`: `4 passed`. Round-1 fixes also made the missing-supabase-py CI case and the M-1133 backlog precondition FAIL instead of skip (`:720-735`, `:2962-2966`). The six `admin.rpc(` call sites are byte-unchanged. |
| 3 | SC3 / LANE-03: lint gate reports the same warnings cold and warm | VERIFIED | Root cause removed, not papered over: `package.json` lint is `eslint --no-cache src/ && ...`; the `Cache ESLint` step is deleted from `ci.yml` `frontend-lint`; `contracts.yml` runs `npx eslint --no-cache src/`. A repo-wide grep finds no remaining `eslint --cache` / `.eslintcache` in workflows or scripts. `lint-gate-cache-free.test.ts` passes (P1-P4 structural pins with calibrate twins, plus B1 which runs the shipped flags around a rule-body edit in a temp cwd and compares with a cold reference). |
| 4 | SC4 / LANE-04: function-denial crash measured on PROD's image locally, verdict recorded, crash followed by a fix of the exposure | VERIFIED (per founder ruling) | Verdict recorded verbatim in `249-05-SUMMARY.md`: `17.6.1.104` crashes 3/3 on V1, `.113` survives 3/3, `.104` with `hint_roles` emptied survives 3/3 (probe read both ways), V3 `GRANT <role> TO CURRENT_USER` crashes both images 3/3, V2 no crash. Throwaway local containers only, no PROD or TEST connection. Routed per ruling "Rule now, upgrade later (Recommended)" in commit `24e92180c`: dated interim operating rule banning both shapes added to `CLAUDE.md` (present at the lane-pin bullet, with a CORRECTED note keeping the old UNMEASURED sentence as lineage); `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` converted to a founder-owned infra entry (upgrade PROD to `17.6.1.113`+; V3 stays after upgrade); `[249-MIGRATION-ROLE-SWITCH-GUARD]` booked, not built. The ROADMAP wording "a crash is followed by a fix of the exposure" is satisfied by the ruling's rule-now-upgrade-later routing; the exposure itself (PROD image) remains a founder infra action, recorded as such. The measurement was NOT re-run here (needs Docker, forbidden). |
| 5 | SC5 / PROOF-01: each gate RED on a neutered copy with its named arm, restored from byte backup, GREEN; no ledger line, no `skipIf`; migration passes migration-reviewer and rls-policy-auditor | VERIFIED | Neuter tallies recorded verbatim in the plan SUMMARYs with `restore cmp exit=0` (01: 7 RED_OK / 5 GREEN_OK; 02: 6 / 3; 03: 7 / 4 plus pg-lane real-PostgreSQL RED runs; 04: 9 / 7). Working tree clean (`git status --short` empty) at HEAD. No ledger line added (zero entries), no `skipIf` or `pytest.mark.skip` added in the diff. Gate-can-fail evidence reproduced: ledger `--self-test` shows RED cases for GREW, MODULE ERRORS, ARM FLOOR, EXECUTED FLOOR, CORPUS COLLAPSED, STALE ARTIFACT. `249-REVIEW.md`: migration-reviewer 0 findings and rls-policy-auditor 0 findings on `20261201150000` and the wizard grant invariant; round 2 left no MEDIUM+ after HIGH-01 (repair UPDATE wrapped in a DO block) was fixed in `d089dfd57`. Single migration, one serial lane. |

**Score:** 4/5 truths verified (1 present and wired, behavior pending the lane run)

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `scripts/live-db-execution-ledger.txt` | empty entry list, `ENTRY_COUNT = 0` | VERIFIED | no non-comment lines |
| `scripts/live-db-execution-ledger.mjs` | `ENTRY_CEILING = 0`, `EXECUTED_FLOOR` guard | VERIFIED | `ENTRY_CEILING = 0` (:135), `EXECUTED_FLOOR = 425` (:165), both passed into `evaluate` (:660-663); self-test has an EXECUTED FLOOR red case |
| `src/__tests__/wizard-rpcs-live-db.test.ts` | six seeds as service_role, GRANT-refusal invariant | VERIFIED (static) | skipped locally, no live DB |
| `supabase/migrations/20261201150000_sanitize_user_finite_ban.sql` | sanitize_user re-based, finite ban only | VERIFIED | body diff against `20261124120700_sanitize_user_attempt_failures.sql` is the ban value plus comments only; `sanitize_in_progress` signal and all earlier erasure arms intact; self-verify block rejects `'infinity'`; repair UPDATE inside `DO $repair$` |
| `supabase/migrations/down/20261201150000-rollback.sql`, `supabase/schema/functions/sanitize_user.sql` | rollback and snapshot | VERIFIED | snapshot carries the same finite value (pinned by test S2) |
| `src/__tests__/sanitize-user-finite-ban.test.ts` | pins the finite value, RED when infinity returns | VERIFIED | S0-S4 pass, S3 is the calibration arm |
| `analytics-service/tests/test_compute_jobs_fencing.py` | fail-not-skip helper plus 4 unit arms | VERIFIED | |
| `src/__tests__/lint-gate-cache-free.test.ts` | P1-P4, B1 | VERIFIED | |
| `CLAUDE.md`, `TODOS.md` | interim rule, converted and new entries, four closed entries deleted | VERIFIED | `[164.9-LIVEDB-LANE-EXECUTION-CENSUS]`, `[164.4.2-WIZARD-ARMS-SEED-AS-AUTHENTICATED]`, `[164.9-RPC-RETRY-NARROWED-SKIP-REOPENED]`, `[LINT-CACHE-MASKS-WARNINGS]` have 0 hits in `TODOS.md` |

### Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| `ci.yml` `frontend-live-db-lane` | ledger gate | runs `--self-test` (:995) and the gate over the lane artifact | WIRED (the run itself is the pending item) |
| ledger `evaluate` | `EXECUTED_FLOOR` / `ENTRY_CEILING` | `executedFloor`, `entryCeiling` options | WIRED |
| `package.json` lint, `ci.yml` `frontend-lint`, `contracts.yml` | `--no-cache` | one flag everywhere | WIRED, pinned by P1-P4 |
| `_rpc_retry_timeout` | six fence RPC call sites | helper called around each `admin.rpc` | WIRED |
| `sanitize_user` migration | `supabase/schema/functions/sanitize_user.sql` snapshot | regenerated in the same commit | WIRED |

### Behavioral Spot-Checks (run locally on this tree)

| Behavior | Command | Result | Status |
|---|---|---|---|
| Ledger gate can go RED and GREEN | `node scripts/live-db-execution-ledger.mjs --self-test` | `OK: 23 cases, red and green both observed` | PASS |
| Ledger contract, lint cache, sanitize pin, wizard module | `npx vitest run --cache=false <4 files>` | 4 files passed, 17 passed, 7 skipped (the 7 wizard live-DB arms: no live DB, expected) | PASS, with the skip caveat |
| Fence timeout fails, never skips | `pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout` | `4 passed, 48 deselected` | PASS |
| New migration passes the reference-data audit | `node scripts/extract-reference-inserts.mjs --audit` | `audit OK`, `C5 OK ... 0 unaccounted` | PASS |
| No new data-dependent guard | `node scripts/lint-migration-data-dependence.mjs` | `83 refusal(s), 83 allowlisted, 0 NEW` | PASS |
| ci.yml size | `node scripts/check-workflow-size.mjs` | `OK`, ci.yml 405754 bytes under 460800 | PASS |

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|---|---|---|---|
| LANE-01 | ledger zero, wizard 42501 resolved | SATISFIED statically; lane run pending | truth 1 |
| LANE-02 | fence timeout fails, `rpc` stays non-idempotent | SATISFIED | truth 2 |
| LANE-03 | lint cold equals warm | SATISFIED | truth 3 |
| LANE-04 | PROD image measured locally, verdict recorded, exposure fixed or routed | SATISFIED per founder ruling | truth 4 |

No orphaned requirements: REQUIREMENTS.md maps LANE-01..04 to Phase 249 and the plans claim them. (The REQUIREMENTS traceability table still reads Pending; that is the ship or close step's bookkeeping.)

### Anti-Patterns Found

No blockers. No TBD/FIXME/XXX introduced. No new `skipIf`, `pytest.mark.skip` or ledger line. Recorded-only, never fixed (per repo rule, LOW and Info stay in the review):

| File | Pattern | Severity |
|---|---|---|
| `test_compute_jobs_fencing.py:1288-1289` | comment still says the helper "only pytest.skips on a genuine shared-DB timeout" (stale prose; the code fails) | Info |
| `test_compute_jobs_fencing.py` three `@pytest.mark.skip` tests | pre-existing static skips, premise gone; booked as `[249-FENCE-STATIC-SKIPS-REENABLE]` | Info (routed) |
| `supabase/tests/test_strategy_shares_rls.sql` comments | still say `banned_until = 'infinity'` | Info |
| `ci.yml:992` | comment says "Ten cases", self-test now runs 23 | Info |
| `EXECUTED_FLOOR` | no contract-test staleness arm; it goes stale-low as the corpus grows (same precedent as `ARM_FLOOR`) | Info |

### Human Verification Required

#### 1. frontend-live-db-lane run on the PR head

**Test:** open the PR's `frontend-live-db-lane` job at the head SHA and read the ledger gate output.
**Expected:** `[live-db-ledger] OK ... (0/0)`, `executed: N (N passed, 0 failed)` with N >= 425 (plan 04 measured 436 before the round-1 and round-2 fixes), no `NEW:` or `STALE:` block, all six wizard arms and the P916 arm passing.
**Why human:** this verification may not boot Docker or reach TEST or PROD. The lane evidence in plan 04's SUMMARY predates the fixes that touched the wizard arms (fail-loud throws, `beforeAll` guard), `EXECUTED_FLOOR`, and the repair block. Treat the wizard throws and the 425 floor as UNMEASURED until that job reads green.

### Gaps Summary

No gaps. Each success criterion is delivered by code that exists, is wired, and was re-run where it can run locally. The only open item is empirical: whether the post-fix wizard arms and the `EXECUTED_FLOOR` of 425 hold on the real lane, which only the PR's `frontend-live-db-lane` job measures. LANE-04's measurement itself was accepted from the plan 05 SUMMARY (verbatim attempt lines, with a both-ways control) and its routing was verified in `CLAUDE.md` and `TODOS.md`.

---

_Verified: 2026-12-01_
_Verifier: Claude (gsd-verifier)_

## Resolution of the human item (2026-12-01, orchestrator)

PR #1451's `frontend-live-db-lane` job (job 142731629690, head 82bb905, after every review fix) printed:
- `[live-db-ledger] executed: 436 test(s) (436 passed, 0 failed), 81 skipped, 517 collected, across 51 file(s)`
- `[live-db-ledger] OK — the failing set is EXACTLY the ledger (0/0). Every corpus file executed; no arm outside the ledger failed; no ledger entry has gone stale.`
- the self-test's `ok    RED (EXECUTED FLOOR) …` case.
`python` and `sql-tests` were green on the same head. The PR merged as dc3d3dd7; `supabase-migrate` applied 20261201150000 to TEST then PROD (all jobs success), and the post-apply re-dump landed as v0.133.132.1. PROD read-only after the apply (marker named PRODUCTION): `sanitize_user` carries the finite ban and not the infinite one, 0 `auth.users` rows hold `'infinity'`, and the ledger row for 20261201150000 exists. SC1 is therefore verified, and the phase passes 5/5.
