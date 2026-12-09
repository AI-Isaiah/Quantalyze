---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
plan: 03
subsystem: ci
tags: [sql-gate-lint, role-switch, wiring, contract-test, proof-01, debt-11]

requires:
  - phase: 278-01
    provides: scripts/lint-migration-role-switch.mjs (R1 to R4, floor 4, self-test, census)
provides:
  - three steps in ci.yml job sql-gate-lint (self-test, scan, census assert) ahead of the baseline content-drift steps
  - an executed `bash -e` describe for the assert step with a stub node
  - src/__tests__/lint-migration-role-switch.test.ts, the DEBT-11 contract test
affects: [278-04 TODOS and CLAUDE.md close-out]

actuals:
  tokens: 8500    # chars/4 over the three changed files' added text (about 34000 chars); not a harness count
  tasks: 3
  commits: 2      # MEASURED: git rev-list --count d0f1d4ee0..HEAD at SUMMARY write

plan_head_before: d0f1d4ee0cebcbe57f60e4029eecb290ef5af205
plan_head_after: 961182e6189ca4d5680390aa8aa44f3c4d727386

tech-stack:
  added: []
  patterns: [stdout-census assert step executed under bash -e with unbounded twins, contract test with calibrated arms]

key-files:
  created:
    - src/__tests__/lint-migration-role-switch.test.ts
  modified:
    - .github/workflows/ci.yml
    - src/__tests__/test-restore-workflow-wiring.test.ts

key-decisions:
  - "The three steps sit BEFORE the baseline content-drift steps, not after the data-dependence trio (deviation from PATTERNS and RESEARCH Pitfall 5, reason below)"
  - "No docs/ci-yml-notes.md anchor: the new comment stays inline and under 2,000 bytes"

requirements-completed: [DEBT-11]

duration: 70min
completed: 2026-12-07
status: complete
---

# Phase 278 Plan 03: CI wiring and contract test for the role-switch refusal Summary

**The role-switch refusal now runs on every PR that `sql-gate-lint` runs on, ahead of the step that reds on function-touching migrations, its census assert step cannot be satisfied by silence, and a calibrated contract test pins the aim, the floor, the wiring, the placement and the output policy.**

## What changed

Two code commits:

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | 074648e77 | ci(278-03): run the role-switch refusal in sql-gate-lint ahead of the drift steps |
| 2 | 961182e61 | test(278-03): contract test for the role-switch refusal |

Task 3 (PROOF-01) commits no code.

- `.github/workflows/ci.yml`, job `sql-gate-lint`, between the step `App-GUC gate - zero unannotated app-GUC reads in supabase/migrations` and the comment `# Rationale: docs/ci-yml-notes.md#sql-gate-lint-2` (that pointer stays directly above the drift self-test step): an inline comment block (no counts, no mention of the production prober), then `Role-switch gate self-test - every refusal fires on its red fixture`, `Role-switch gate - no role switch before a possibly refused call in supabase/migrations`, and `Assert the role-switch scan PRINTED its corpus census`. The assert step copies the data-dependence assert step line for line, with `set -uo pipefail`, both `|| ...=$?` bounds, `grep -a`, a MEASURE_FAIL for each of: grep fault, silent exit 0, 0 migrations, and (in place of the anonymous-block witness) 0 GRANT statements, and no softening token.
- `src/__tests__/test-restore-workflow-wiring.test.ts`: `ROLESWITCH_STEP`, the stub-node arm for `lint-migration-role-switch.mjs` ahead of the `--self-test` arm, `ROLESWITCH_SCAN_LOG` in `runStep`'s env, and a new describe copying the five MIGDEP arms with their `unbind` twins (GREEN, SILENT ZERO, NON-ZERO scan, FAULTING grep, 0-migration and 0-GRANT).
- `src/__tests__/lint-migration-role-switch.test.ts` (new, 17 arms): AIM (switch followed by a call refused once via `statement-between` with no specimen text in the reason; the CONTEXT remedy accepted with a call-in-place-of-REVOKE calibration; a comment marker never exempts; `UPDATE ... SET role =` accepted with the bare-clause calibration; role grant to CURRENT_USER refused and privilege grant accepted); no specimen text in any reason over every red fixture, calibrated; the floor ratchet in both directions with fixtures on disk; the wiring (live bare run lines exactly once each, self-test before scan, stdout capture, census pattern, silent-exit MEASURE_FAIL), PLACEMENT before the drift steps (calibrated by moving the block to the end of the job), the tolerance arm (the real scan prints no `::` line, and `parseBaselineDriftLog(syntheticDriftLog())` stays `ok: true` with the real scan's group spliced before the drift self-test header, `ok: false` with one `##[error]` line added), the softening-token region arm (each of three tokens calibrated); and the three end-to-end commands (self-test, census with non-zero counts and `0 refusal(s)`, a red fixture copied into a `mkdtempSync` corpus exits 1 naming file and rule with no fixture identifier).

## Placement deviation from PATTERNS and RESEARCH Pitfall 5

PATTERNS and RESEARCH put the new steps after the data-dependence assert step. They are placed immediately BEFORE the baseline content-drift steps instead. Measured at planning: `scripts/baseline-content-drift-check.mjs` compares committed `baseline.sql` function bodies with the migration chain, so a PR whose migration adds or changes a function prints DRIFT or SNAPSHOT_MISSING and that step reds until the re-dump. A failed step skips every later step in the job, and that red is merged under the stale-baseline convention. A trio after it would be skipped on exactly the PRs this gate exists for. `parseBaselineDriftLog` reads only the LAST step header before the exit line, so passing steps placed earlier leave the tolerance proof's reading unchanged (the contract test's tolerance arm proves it by splicing the real scan output, and PROOF row (c) proves the placement arm can fail).

## OPEN EXPOSURE this plan did NOT fix

The data-dependence trio (`Data-dependence gate self-test`, `Data-dependence gate`, `Assert the data-dependence scan PRINTED its corpus census`) still sits AFTER the baseline content-drift steps. On a PR whose drift step is red, that refusal is skipped. It was out of scope here (it is a sibling plan's gate, and moving it would also move the sibling's softening-token region). It is a candidate for the ship notes or a follow-up; it is not in `TODOS.md` from this plan.

## PROOF-01

Method for every row: byte backup of the neutered file into a throwaway directory with `cp`, one in-place edit (an anchor asserted to exist exactly once), the command, the RED lines, `cp` back, `cmp` against the backup (every row printed `cmp: restored byte-identical`), the same command again for GREEN. No git checkout, restore or stash. Paths scrubbed to `<repo>`. `git status --short` was empty after the last row. RED and GREEN lines are verbatim vitest output (long lines cut at 300 characters where marked `...`).

| Row | Neuter edit | Command | RED line, verbatim | cmp | GREEN line, verbatim |
|-----|-------------|---------|--------------------|-----|----------------------|
| (a) | ci.yml: the `if [ -z "$census" ]; then ... fi` silent-exit MEASURE_FAIL branch of `Assert the role-switch scan PRINTED its corpus census` deleted | `npx vitest run src/__tests__/test-restore-workflow-wiring.test.ts` | `× a SILENT ZERO reaches its own MEASURE_FAIL (unbounded twin: bash's silence)`; `AssertionError: the silent-no-op MEASURE_FAIL did not print - under `bash -e` the non-matching grep killed the step before its own diagnosis: expected '::error::MEASURE_FAIL: could not read...' to contain 'printed NO 'lint-migration-role-swit...'`; `Tests  1 failed \| 150 passed (151)` | identical | `Tests  151 passed (151)` |
| (b) | ci.yml: `run: node scripts/lint-migration-role-switch.mjs` commented out | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts` | `× runs the self-test and then the corpus scan, each bare line exactly once`; `AssertionError: `node scripts/lint-migration-role-switch.mjs` is not a LIVE run line: expected -1 to be greater than -1`; the placement arm also red; `Tests  2 failed \| 15 passed (17)` | identical | `Tests  17 passed (17)` |
| (c) | ci.yml: the comment block and the three steps moved to the end of the job, after `Assert the data-dependence scan PRINTED its corpus census` | same | `× PLACEMENT - all three steps sit before the baseline content-drift steps`; `AssertionError: the role-switch steps sit AFTER the drift step: a red drift step skips every later step, so the refusal would not run on the PRs that touch functions: expected false to be true // Object.is equality`; the softening region arm also red (`the region's end bound is not in ci.yml: expected 1358 to be greater than 1649`, an incidental consequence of the move); `Tests  2 failed \| 15 passed (17)` | identical | `Tests  17 passed (17)` |
| (d) | script: `REFUSALS_FLOOR` 4 changed to 3 | same | `× REFUSALS_FLOOR is not STALE-LOW`; `AssertionError: RATCHET STALE: the table declares 4 refusal(s) but REFUSALS_FLOOR is still 3. Raise the floor in the same commit that grew the table, or the runner's own gate stops measuring the growth.: expected 4 to be 3 // Object.is equality`; `Tests  1 failed \| 16 passed (17)` | identical | `Tests  17 passed (17)` |
| (e) | script: the `judgeScope` check `if (!/^(?:GRANT\|REVOKE)\b/i.test(t) \|\| !/\bON\b/i.test(t)) return "statement-between";` replaced by `if (false) return "statement-between";` (any segment between a switch and its reset accepted) | same | `× refuses a role switch followed by a call, once, and prints a verdict not a specimen`; `AssertionError: the canonical crash shape was not refused exactly once: expected [] to have a length of 1 but got +0`; also `AssertionError: the scope rule no longer discriminates a call from a privilege statement: expected +0 to be 1 // Object.is equality` and `AssertionError: trailing line comment: a comment changed the verdict: expected [] to have a length of 1 but got +0`; `Tests  6 failed \| 11 passed (17)` (the self-test and the red-specimen end-to-end arm also red) | identical | `Tests  17 passed (17)` |
| (f) | script: `record` appends the matched source line to every reason (`... ${REASON_TAIL} :: ${src.split("\n")[line - 1].trim()}`) | same | `× no reason over any red fixture carries a source line or a fixture identifier`; `AssertionError: r1-set-role.red.sql: a refusal reason carries statement text or a fixture identifier: expected true to be false // Object.is equality`; also `AssertionError: the reason names the switch target: expected 'a role switch can reach a function th...' not to contain 'aim_target_role'` and `AssertionError: the scan printed a fixture identifier: expected 'lint-migration-role-switch: corpus 1 ...' not to match /fixture_[a-z_]+/`; `Tests  3 failed \| 14 passed (17)` | identical | `Tests  17 passed (17)` |

Rows (a) to (f) cover the six pins the plan names: the wiring arm (a, an executed arm of the wiring test), the live-run-line arm (b), the placement arm (c), the floor arm (d), the aim arm (e) and the no-specimen-text arm (f).

## Verification

- `python3 -I -c 'import yaml; yaml.safe_load(open(".github/workflows/ci.yml"))'`: parses. The bare scan run line precedes the drift self-test run line (awk check true). `grep -a -c "prod-prober" .github/workflows/ci.yml` is 0.
- Full suite command from 278-VALIDATION.md (`npx vitest run` over the contract test, the data-dependence test, the wiring test, workflow-size-gate, lint-sql-gates, refdata-allowlist and the ci-docs-path-filter contract test): `Test Files  7 passed (7)`, `Tests  372 passed (372)`. The prober wiring test (D-18) and path-filter, size-gate and data-dependence files were also green in an earlier run.
- Quick run command: self-test OK `(4 refusals, red+green each.)`; scan `corpus 358 migration(s), 212 GRANT statement(s), 21 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).`; data-dependence self-test `(5 refusals, ...)` and scan `83 refusal(s), 83 allowlisted, 0 NEW.`
- `npx tsc --noEmit` exit 0; `npx eslint --no-cache` on both test files exit 0.

## Deviations from Plan

None to the plan's content. Two notes:

- Commit subject for Task 1 is `ci(278-03): ...` as the plan specifies, not `feat`.
- When several heavy vitest files ran in one invocation under load, `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` timed out on tests that spawn the classifier's self-test (one measured at 65 s against its 60 s timeout) and the wiring test file reported failures on the first combined run. Run alone or in the 7-file full-suite invocation, all of them are green. This is sandbox slowness, not a change of this plan (no file those tests read was touched in a way they assert on; the full suite is green). Recorded here rather than hidden.
- Harness slip: the scratchpad is shared with other sessions; a first PROOF harness collided with a stale file of another session's name, was stopped, and rerun from a private subdirectory. No tracked file was left modified (`git status --short` empty before the rerun).

## Known Stubs

None.

## Threat Flags

None. The new steps read local files and print file names, line numbers, rule ids and counts; T-278-11 to T-278-15 are mitigated as planned (executed MEASURE_FAIL arms, placement arm, region arm, no-specimen-text arm, no mention of the prober in ci.yml).

## CHANGELOG themes for the ship (the orchestrator writes it)

- `### Added`: the role-switch refusal runs in `sql-gate-lint` (self-test, scan, census assert) ahead of the baseline content-drift steps, so a red drift step cannot skip it.
- `### Tests`: the DEBT-11 contract test and the executed `bash -e` describe for the assert step.
- `### Notes`: the data-dependence trio still sits after the drift step, so on a PR whose drift step is red that refusal is skipped (named, not fixed).

## Self-Check: PASSED

- ci.yml, the wiring test and `src/__tests__/lint-migration-role-switch.test.ts` present; commits 074648e77 and 961182e61 are ancestors of HEAD.
- `git status --short` empty before this file was written; the neutered files were byte-restored after every row (cmp identical).
