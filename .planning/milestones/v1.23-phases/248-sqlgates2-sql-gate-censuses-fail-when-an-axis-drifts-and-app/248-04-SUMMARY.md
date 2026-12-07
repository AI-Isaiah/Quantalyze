---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
plan: 04
status: complete
subsystem: infra
tags: [supabase-migrate, prod-apply, proven-on-test, zero-applied-guard, wiring-tests, runbook]
requires: ["248-03"]
provides:
  - "PROD apply refuses (exit 1, before the push) any version in its own dry-run plan that is not in apply-test's proven_versions, on push and dispatch alike"
  - "PROD zero-applied guard on a push tolerates ONLY the exact verdict no-version-changed"
  - "Neither zero-applied message recommends a dispatch re-run; the advice string survives only in dispatch-ref-guard and apply-test-verdict cause (1)"
  - "runbook remedy: ship a NEW migration version, never edit the workflow"
affects: [248-05]
requirements-completed: [SQLG-04]
commits: 2
plan_head_before: 745e381e7f9ce5d64c7b10acebb9e7370ac1a91c
plan_head_after: cc698a3111d98594f07fb3b08185a02e1413a4d6
actuals:
  tokens: 14000
  tasks: 3
  commits: 2
tech-stack:
  added: []
  patterns:
    - "job outputs reach the PROD script through env only, never inline"
    - "neuterRefusal defang idiom: neuter exactly one exit 1, assert the scenario then exits 0"
key-files:
  created: []
  modified:
    - .github/workflows/supabase-migrate.yml
    - src/__tests__/supabase-migrate-test-first.test.ts
    - docs/runbooks/migration-failure.md
key-decisions:
  - "The only tolerated PROD zero-applied verdict is no-version-changed (CONTEXT wins over RESEARCH's tolerated-noop); an edited already-applied version is tolerated on TEST and refused on PROD, tested on both sides."
  - "The new scrape is named plan_versions_of so extractScrapeFragment and the APPLIED_FN count of 2 stay intact."
---

# Phase 248 Plan 04: the PROD apply only applies what crossed TEST Summary

The PROD `Push migrations to production` step now reads `PROVEN_ON_TEST` and `NOOP_VERDICT` (apply-test's job outputs, through `env:` only). It refuses before its push any planned version missing from the proof set, and its zero-applied guard tolerates exactly `no-version-changed`.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | `964c977a5` | feat(248-04): the PROD apply refuses any planned version not proven on TEST, before its push |
| 2 | `cc698a311` | feat(248-04): the PROD zero guard tolerates only no-version-changed and no message routes around TEST |
| 3 | (this SUMMARY's docs commit) | Task 3 changes no code: the neuters were restored byte-identical |

`commits: 2` is measured with `git rev-list --count 745e381e7..HEAD` before this SUMMARY's own commit.

## What changed in the workflow (job `apply`, that one step only)

- Env: `PROVEN_ON_TEST: ${{ needs.apply-test.outputs.proven_versions }}`, `NOOP_VERDICT: ${{ needs.apply-test.outputs.noop_verdict }}`.
- Between the PROD dry-run line and the PROD push line: `plan_versions_of() {` (same awk 14-digit scrape, `sort -u`), `plan_now=`, `unproven=` (awk lookup against the proof set), a refusal (`not proven on TEST`, names each version, exit 1), and the audit line `proven-on-TEST check: <n> planned version(s), every one proven on TEST.`
- Zero guard: inside the unchanged `if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ]; then`, `[ "${NOOP_VERDICT}" = "no-version-changed" ]` prints the `tolerated` line, anything else prints the two `::error::` lines (verdict named, remedy = a NEW migration version) and exits 1. The dispatch "tolerated" line is now conditional on `IS_PUSH` not being `true`.
- Untouched: `needs:`, `if:`, `environment:`, `versions_of`/`applied_versions_of`, `planned=`/`applied=`, the `planned != applied` refusal, the C-0331 tail, the apply-test job, ci.yml, migrations.

## Executed scenarios (PROD arm, all green)

P1 (proven plan applies, audit line printed), P2 (V2 unproven: exit 1, output holds neither `Do you want to push` nor `Applying migration`, so the push never ran), P3 (empty proof set with a non-empty plan fails closed), P4 (dispatch held to the same proof set), P5 (empty plan passes the subset check), the existing short-apply refusal with a covering proof set. Z1 (`no-version-changed` tolerated), Z2 (`already-applied-on-test` refused), Z3 `dispatch-noop`, Z4 `applied`, Z5 empty, Z6a trailing space, Z6b `No-Version-Changed`, Z6c `no-version-changed-extra`, Z6d `tolerated-noop` all refuse, Z7 (empty dispatch with `dispatch-noop` tolerated). No refusing output contains the advice string. Calibrations in the tests: subset `exit 1` neutered (P2 and P4 then exit 0), comparison forced false (Z1 refuses), forced true (Z2 tolerated), prefix match (Z6c tolerated), order pin on a moved line, env-line removal, and the advice pins on three mutants.

## Test count lines

```
npx vitest run src/__tests__/supabase-migrate-test-first.test.ts
 Test Files  1 passed (1)
      Tests  45 passed (45)

npx vitest run <the ten workflow-reading files>
 Test Files  10 passed (10)
      Tests  710 passed (710)
```

`node scripts/check-workflow-size.mjs`: `workflow-size: OK, 18 file(s) at or under the 460800-byte ceiling; largest ci.yml at 406544 bytes.` `npm run typecheck` and `npx eslint` over the wiring test exit 0. `node scripts/verify-plan-anchors.mjs` on the plan: OK.

## PROOF-01: manual neuters of `supabase-migrate.yml` (byte backup restored by `cp`)

First failing test lines, verbatim from the run (M5 to M8 are numbered after plan 03's M1 to M4):

```
M5  delete the exit 1 of the subset refusal
    × EXECUTED (PROD): a planned version that is not proven on TEST is refused BEFORE the push, on a push and on a dispatch alike (Phase 248, SQLG-04 (b))
    AssertionError: P2: an unproven planned version must refuse.
    Tests  1 failed | 44 passed (45)
    cmp=0

M6  move the four subset-check lines (function, plan_now, unproven, refusal, audit line) after the PROD push line
    × EXECUTED (PROD): a planned version that is not proven on TEST is refused BEFORE the push, ...
    AssertionError: P2: the refusal came AFTER the PROD push ('Do you want to push' is in the output). An unproven version already reached production; the check must sit between the dry-run and the push.
    × the proven-on-TEST check sits between the PROD dry-run and the PROD push, and its two inputs arrive through env only (Phase 248, SQLG-04 (b))
    AssertionError: the PROD proven-on-TEST subset check is not strictly between the dry-run and the push. After the push it is an autopsy: the unproven version is already in production.: expected false to be true
    Tests  2 failed | 43 passed (45)
    cmp=0

M7  change the tolerance to a prefix match (case "${NOOP_VERDICT}" in no-version-changed*)
    × EXECUTED (PROD): a push that applied nothing is tolerated ONLY on the exact verdict no-version-changed, and no refusal routes around TEST (Phase 248, SQLG-04)
    AssertionError: Z6a: verdict "no-version-changed " was tolerated on PROD; only the exact string no-version-changed may be.
    Tests  1 failed | 44 passed (45)
    cmp=0

M8  re-insert a dispatch re-run recommendation into the PROD zero message
    × EXECUTED (PROD): a push that applied nothing is tolerated ONLY on the exact verdict ...
    AssertionError: the PROD zero-applied message recommends a dispatch re-run (verdict "already-applied-on-test"); that routes around TEST: expected 'Finished supabase link.\nConnecting t…' not to contain 'gh workflow run supabase-migrate.yml'
    × the dispatch re-run advice survives only where it names the right ref, never in a zero-applied refusal (Phase 248, SQLG-04)
    AssertionError: the dispatch re-run advice appears in a live line outside dispatch-ref-guard and apply-test-verdict, most likely a zero-applied refusal recommending a way past TEST: expected 3 to be 2
    Tests  2 failed | 43 passed (45)
    cmp=0

GREEN (after the last restore)
 Test Files  1 passed (1)
      Tests  45 passed (45)
git diff --quiet HEAD -- .github/workflows/supabase-migrate.yml  ->  exit 0
git diff --quiet HEAD -- .github/workflows/ci.yml supabase/migrations  ->  exit 0
```

## Acceptance greps (comment lines filtered, `grep -a`)

`needs.apply-test.outputs.proven_versions` 1; `plan_versions_of` 2; `applied_versions_of() {` definitions 2; `versions_of() {` definitions 2; `gh workflow run supabase-migrate.yml --ref main` 2 (dispatch-ref-guard and apply-test-verdict cause (1)); `"${NOOP_VERDICT}" = "no-version-changed"` 1; runbook `no-version-changed` 2 and `proven on TEST` 1.

## Post-merge reading for the ship step

On the `Supabase Migrate` push run of this phase's merge (a `down/`-only change, `supabase/migrations/down/20261010130000-rollback.sql`):
- apply-test prints `tolerated: noop_verdict=no-version-changed` naming that file;
- the PROD apply prints `proven-on-TEST check: 0 planned version(s)` and then the `tolerated: the PROD push applied nothing, and apply-test's verdict is no-version-changed` line, and applies nothing;
- any red is fixed forward; nothing is applied to either database on that run. Actions itself (depth-0 checkout, the real `github.event.before`, the two job outputs crossing jobs) is exercised for the first time there, and the wiring tests cannot reproduce it. Plan 05 records the reading.

## TODOS id closed

`[164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED]` is closed by this plan together with plan 03. This plan did not edit TODOS.md; plan 05 deletes the entry, and the ship's CHANGELOG names it. The ship's commit message and CHANGELOG should say this is the founder-approved planned fix of a named gate defect, with no gate removed or relaxed (the PROD side is strictly tighter than before: a dispatch can no longer bypass TEST, and the zero guard tolerates one fixed verdict instead of recommending a re-run).

## Deviations from Plan

None. The plan's wording `the four subset-check lines` in M6 was implemented as moving the whole subset block (function, `plan_now`, `unproven`, refusal, audit line) after the push.

## Known Stubs

None.

## Threat Flags

None. The two new env values are digits plus a fixed verdict word from a job output and never reach `run:` through `${{ }}`; a pin asserts the extracted script has no `${{`.

## Follow-ups

- STATE.md and ROADMAP.md left untouched for the orchestrator.

## Self-Check: PASSED

- FOUND commits 964c977a5 and cc698a311 (ancestors of HEAD)
- `cmp` of the workflow against its byte backup after the last restore: 0
- `git diff --quiet HEAD` on supabase-migrate.yml, ci.yml and supabase/migrations: 0
