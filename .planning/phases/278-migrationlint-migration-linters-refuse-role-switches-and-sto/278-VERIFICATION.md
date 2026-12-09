---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
verified: 2026-12-07T23:55:00Z
verified_at_sha: d21108f441e195aee135298d6a041c02a74df9e2
status: passed
score: 4/4 must-haves verified
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - scripts/lint-migration-role-switch.mjs
  - scripts/lint-migration-role-switch-fixtures/r1-set-role.red.sql
  - scripts/lint-migration-role-switch-fixtures/r1-set-role.green.sql
  - scripts/lint-migration-role-switch-fixtures/r4-grant-role-to-current-user.red.sql
  - scripts/lint-migration-data-dependence.mjs
  - scripts/lint-migration-data-dependence-baseline.txt
  - src/__tests__/lint-migration-role-switch.test.ts
  - src/__tests__/lint-migration-data-dependence.test.ts
  - src/__tests__/test-restore-workflow-wiring.test.ts
  - .github/workflows/ci.yml
  - CLAUDE.md
---

# Phase 278: MIGRATIONLINT Verification Report

**Phase Goal:** A migration that switches role before a possibly refused call, or grants a role to the current user, is refused at author time. The data-dependence ledger's test pins its own invariant instead of reading `TODOS.md`, per V-4. The founder ruled "Delete it" for `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`.
**Verified:** 2026-12-07
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP SC) | Status | Evidence |
|---|--------------------|--------|----------|
| 1 | SC1 (DEBT-11): executable `SET [LOCAL] ROLE` / `set_config('role', ...)` followed by a possibly refused call, or `GRANT <role> TO CURRENT_USER`, is refused by a `sql-gate-lint` rule over `supabase/migrations/*.sql`, red and green fixtures, no opt-out marker | VERIFIED | `scripts/lint-migration-role-switch.mjs` exists (R1 to R4, floor 4). `--self-test` exits 0: "4 refusals, red+green each", 9 red and 5 green legs. The corpus scan exits 0: 358 migrations, 0 refusals. I probed 13 ad hoc temp corpora: `SET LOCAL ROLE x; SELECT f()` (R1), lowercase `set role = 'x'; select f()` (R1), `SET SESSION ROLE` (R1), `set_config('role', ...)` + call (R2), `EXECUTE format('SET LOCAL ROLE %I'...)` + `PERFORM` (R3), `GRANT authenticated TO CURRENT_USER` and `GRANT anon TO current_role` (R4), a role switch in a DO body and a `$b$` function body (R1) were all refused, exit 1. Accepted, exit 0: `GRANT SELECT ON ... TO current_user`, `SET ROLE x; REVOKE ... ON ...; RESET ROLE`, `SET ROLE NONE; SELECT f()`, `UPDATE ... SET role=`, a comment and a `RAISE` string quoting `SET ROLE`. The script header says no opt-out marker; `--baseline` is an unknown argument. Wired in `ci.yml` job `sql-gate-lint` (self-test step, scan step, census assert step at ci.yml:1373-1400) ahead of the baseline content-drift steps. |
| 2 | SC2 (LEFT-01): the "booked destination" arm no longer reads `TODOS.md`; replaced by a pin on the invariant (shrink-only ledger; every entry names an existing migration and a declared rule) | VERIFIED | `grep -i todos` over the data-dependence test, the linter, the role-switch test and script, and the baseline file returns nothing. `grep -rlE "readFileSync\([^)]*TODOS" src scripts` returns 0 files. The test file now has `CLASS_LABEL`, the arm "every entry names a migration that exists, a declared rule and the class label, and no entry repeats" (test.ts:287), and the arm "ENTRY_CEILING - the ledger is at or under it, and the ceiling is not STALE" (:333) plus a runner-refusal arm at (:353). `export const ENTRY_CEILING = 83` is in the linter and `scanCorpus` refuses `LEDGER GREW` above it. The ceiling lives outside the ledger file, so a line add plus `ENTRY_COUNT` bump is caught (plan 02 PROOF-01 row P2 shows the old arms staying green, row (a) shows the new pin RED). |
| 3 | SC3 (LEFT-01): neither the ledger header nor `lint-migration-data-dependence-baseline.txt` needs the `TODOS.md` entry; the entry is deleted per the founder ruling | VERIFIED | `TODOS.md` contains neither `164.9-DATA-DEPENDENT-GUARD-CENSUS` nor `249-MIGRATION-ROLE-SWITCH-GUARD` (grep returns nothing). Ledger header rewritten 2026-12-07 with the trigger signature verbatim (`apply-test` RED on a RAISE from a data-reading DO block while PROD's plan dry-run is CLEAN ...), the four forbidden closures, and `ENTRY_CEILING` as the growth bound; the id survives only as a class label on the 83 lines. `CLAUDE.md` carries both `CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)` notes (lines 88 and 221) with the old sentences kept as lineage. Remaining occurrences of the ids outside `.planning` history are CHANGELOG lineage, the test's `CLASS_LABEL`, applied-migration comments, and the role-switch script header naming the id it closes. |
| 4 | SC4 (PROOF-01): each gate goes RED with its named arm first on a neutered copy, is restored from a byte backup (`cp`, `cmp`) and goes GREEN; neuter, command, RED and GREEN recorded verbatim in plan SUMMARY | VERIFIED | `278-01-SUMMARY.md` (rows a to q: 17 neuters of the linter, all `cmp` byte-identical, GREEN line quoted), `278-02-SUMMARY.md` (P1/P2 pre-fix plus (a) to (f), all CMP-OK), `278-03-SUMMARY.md` (rows a to f over the ci.yml wiring and the contract test, `cmp` identical, GREEN lines quoted). Each carries a PROOF-01 section with the neuter edit, command, RED line, `cmp` and GREEN line. Review-round fixes (3 rounds) each recorded RED-then-GREEN transcripts in the review files (round 3 transcript quoted RED fixtures before the code fix and GREEN after). The working tree is clean (`git status --short` empty). |

**Score:** 4/4 truths verified (0 present, behavior-unverified)

### Required Artifacts and Wiring

| Artifact | Status | Details |
|----------|--------|---------|
| `scripts/lint-migration-role-switch.mjs` | VERIFIED | Substantive lexer-based linter, self-test, census, floor 4; wired into `ci.yml` and the contract test |
| `scripts/lint-migration-role-switch-fixtures/` | VERIFIED | 14 red/green `.sql` fixtures consumed by the self-test legs (none under `supabase/migrations/`) |
| `src/__tests__/lint-migration-role-switch.test.ts` | VERIFIED | Contract test passes |
| `src/__tests__/test-restore-workflow-wiring.test.ts` | VERIFIED | Executed `bash -e` describe for the census assert step, passes |
| `ENTRY_CEILING` and the test edits | VERIFIED | Present, pinned in both directions |
| `.github/workflows/ci.yml` role-switch steps | WIRED | Three steps in `sql-gate-lint`, before the drift steps |

### Behavioral Spot-Checks and Gate Readings (run by me, at HEAD d21108f44)

| Command | Result | Status |
|---------|--------|--------|
| `node scripts/lint-migration-role-switch.mjs --self-test` | exit 0, 4 refusals, 9 red / 5 green legs, floor 4 | PASS |
| `node scripts/lint-migration-role-switch.mjs` | exit 0, corpus 358 migrations, 212 GRANT, 21 dynamic EXECUTE, 12 set_config, 0 refusals | PASS |
| `node scripts/lint-migration-data-dependence.mjs --self-test` | exit 0, 5 refusals, 8 red / 11 green legs, floor 5 | PASS |
| `node scripts/lint-migration-data-dependence.mjs` | exit 0, 358 migrations, 441 blocks, 83 refusals, 83 allowlisted, 0 NEW | PASS |
| `npx vitest run` over the 7 files in 278-VALIDATION.md, `--testTimeout 60000` | 7 files, 372 tests passed | PASS |
| `npm run lint` | exit 0 (eslint, route manifests, planning hygiene, canonical domain, demo credential digests) | PASS |
| `npm run typecheck` | exit 0 | PASS |
| `git diff --stat 3ee0fc6f1 HEAD -- supabase/migrations CHANGELOG.md VERSION package.json` | empty | PASS |

### Requirements Coverage

| Requirement | Status | Evidence |
|-------------|--------|----------|
| DEBT-11 | SATISFIED | Truth 1 |
| LEFT-01 | SATISFIED | Truths 2 and 3 |
| PROOF-01 | SATISFIED for this phase | Truth 4 (milestone-wide, closed at the v1.24 audit) |
| V-3 | SATISFIED | No migration changed since 3ee0fc6f1; no red specimen under `supabase/migrations/` |
| V-4 | SATISFIED in code; CHANGELOG naming pending at ship | Both ids deleted from `TODOS.md`; pointers fixed in the same branch; no test or script reads `TODOS.md` to keep an entry alive. The CHANGELOG entry naming both deletions is a ship obligation (listed in the 278-02 and 278-04 SUMMARY "ship obligations"), not a gap. |

No orphaned requirements.

### Anti-Patterns Found

None blocking. Debt-marker scan not triggered by this phase's source files. Static-linter limits are documented in the script header (for example a nested body split across concatenated literals, `\xHH`/octal in `E` bodies) and are accepted limitations by design, not stubs.

### Review Status

Three review rounds (`278-REVIEW.md`, `-R2`, `-R3`) plus fix rounds. All MEDIUM and above findings (CR-01 HIGH, WR-01, WR-02, SFH-M1, WR-R2-01, SFH-R2-M1, WR-R3-01) have fix commits and the final self-tests, scan and vitest are green at HEAD. LOW and Info survivors are recorded in the review files only, per V-4(a).

### Human Verification Required

None required for the phase goal. Advisory only: WR-R3-01's fix (E-string escape decoding in the classifier, commit `fbb8fc953`) was not re-reviewed in a fourth round; its fixtures and my 13 ad hoc probes pass, and no corpus migration is affected (0 refusals, 0 lex errors).

### Gaps Summary

No gaps. All four success criteria hold on the code at HEAD. Pending at ship (not gaps): the CHANGELOG entry and VERSION/package.json bump naming the two deleted `TODOS.md` ids and the two CLAUDE.md corrections. SUMMARY 01 quotes the pre-review leg count ("7 red"); the current count is 9 red, as the review fix rounds added fixtures. This is historical, not a defect.

---

_Verified: 2026-12-07_
_Verifier: Claude (gsd-verifier)_
