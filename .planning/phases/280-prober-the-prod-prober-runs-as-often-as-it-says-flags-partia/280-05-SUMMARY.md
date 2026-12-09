---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 05
subsystem: infra
tags: [github-actions, workflow_dispatch, pg_cron, prod-prober, runbook, vitest, wiring-test]

requires:
  - phase: 280-03
    provides: public.prod_prober_dispatch() and its dispatch body (ref main, inputs mode=probe, trigger=pg_cron)
  - phase: 164.1.1 PROBERCADENCE
    provides: the go-live runbook skeleton and the 10 h 25 m watchdog that is the alarm when dispatch stops
provides:
  - the `trigger` workflow_dispatch input and `TRIGGER: ${{ inputs.trigger }}` env entry in prod-prober.yml
  - the unattended exit-0 posture extended to `schedule` OR `trigger == pg_cron`
  - src/__tests__/prod-prober-dispatch-wiring.test.ts (function body to workflow; runbook schedule to manifest; calibration mutants)
  - docs/runbooks/prod-prober-dispatch-go-live.md (founder-gated go-live, measurement, rotation, rollback)
affects: [280-06 (live cron.schedule, manifest re-capture), 280-07]

tech-stack:
  added: []
  patterns: ["a SQL function's jsonb body literal is parsed out of the comment-stripped migration and bound to the workflow it dispatches", "runbook-resident live statement bound to the committed cron manifest by job name"]

key-files:
  created:
    - src/__tests__/prod-prober-dispatch-wiring.test.ts
    - docs/runbooks/prod-prober-dispatch-go-live.md
  modified:
    - .github/workflows/prod-prober.yml
    - src/__tests__/prod-prober-wiring.test.ts
    - src/__tests__/prod-prober-incident.test.ts
    - docs/runbooks/prod-prober-cadence-go-live.md

key-decisions:
  - "The posture condition is `schedule` OR `TRIGGER == pg_cron`; the pins were edited to the new text, never normalised so the old `if` stayed intact (RESEARCH Pitfall 1)."
  - "The runbook schedule is minute 5 (`5 * * * *`), re-derived from the manifest captured 2026-11-24: match_engine_cron at 0, cadence check at 20, no hourly job at 5."
  - "Window arithmetic treats the 90 s cron-obs window as two whole minutes (offsets 0 and 1 from the match engine's minute), so the test is stricter than the arithmetic needs rather than looser."

patterns-established:
  - "Dispatch input binding: every key the function posts must be a declared input; the posture literal must equal the body's trigger value; the input reaches a shell only as a whole env value."

requirements-completed: [OPSA-01]

status: complete
duration: 40min
completed: 2026-12-07
commits: 2
plan_head_before: f40a24d72fea0ce4dfc8ca2f3a9fa97c41237bbb
plan_head_after: 8d306abd4ba89d87da0045d471b80e047e12b7d1
actuals:
  tokens: 12000
  tasks: 2
  commits: 2
---

# Phase 280 Plan 05: The workflow accepts PROD's pg_cron dispatch, and the founder go-live runbook Summary

**`prod-prober.yml` declares the `trigger` input the dispatch function posts, gives a `trigger=pg_cron` run the unattended exit-0 posture, and a new vitest binds the function's body, the workflow and the founder runbook's schedule to each other.**

`commits: 2` counts the two code commits (`722320956`, `8d306abd4`); this SUMMARY's own commit follows them.

## What was built

- **Workflow** (`.github/workflows/prod-prober.yml`):
  - `workflow_dispatch.inputs.trigger` (string, default empty) after `arm`, with a description saying only PROD's function sets it.
  - `TRIGGER: ${{ inputs.trigger }}` in the probe step's `env:` beside `ARM:`. It is the only place `inputs.trigger` appears outside a comment.
  - The posture line is now `if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ] || [ "${TRIGGER:-}" = "pg_cron" ]; then`. The `::warning::`, the single `exit 0` and the trailing `exit $status` are unchanged, so a human dispatch (empty `trigger`) still reports the script's status.
  - The POSTURE LINE comment is reworded around "unattended trigger" (both members named). The old sentence calling `schedule:` the PRIMARY trigger is kept as lineage beside a dated `⛔ CORRECTED 2026-12-07 (Phase 280 PROBER, OPSA-01)` note. A new comment records the accepted Pitfall 6 (a write-access user can set `trigger=pg_cron` by hand and soften one run's exit code; the issue is still filed).
  - A dated block inside the `schedule:` region (nothing removed) says PROD pg_cron job `prod_prober_dispatch` is now the primary trigger, `schedule:` stays a best-effort fallback, the 10 h 25 m watchdog is the alarm when dispatch stops, and the 2026-09-18 figures describe GitHub's schedule. `- cron: "0 * * * *"` and the five figures are intact.
- **Moved pins**: in `prod-prober-wiring.test.ts` the guard needle, its `guardAt` anchor (now on `= "pg_cron" ]; then`) and the CALIBRATION mutant (full new line replaced by `if true; then`, asserting both the new needle and the `pg_cron` anchor are gone); in `prod-prober-incident.test.ts` the "[164.6.8-03] workflow wiring" regex, with the same `exit 0 ... fi ... exit $status` tail. `softeningOffenders` still permits exactly one guarded `exit 0`. Nothing was added to the incident step or `incident.mjs` (the `[164.8.3-01]` gate).
- **Binding test** `prod-prober-dispatch-wiring.test.ts` (17 tests, self-contained, throwing anchors): parses the one `*_prod_prober_dispatch.sql`, strips comments, reads its `body :=` jsonb literal and `c_path`; checks every `inputs` key is declared, `ref` is `main`, `mode` is a `mode` option and is `probe`, the URL's file exists and is `prod-prober.yml`, the posture literal equals the body's `trigger`, and `inputs.trigger` is only the whole env value. Runbook half: exactly one `cron.schedule('prod_prober_dispatch', '<expr>', $$...$$);` statement, `M * * * *`, command `SELECT public.prod_prober_dispatch();`, minute outside `match_engine_cron`'s 90 s window and strictly before `prod_prober_cadence_check`'s minute (both read from the manifest by job name, throwing by name when absent), and, if the manifest ever carries a `prod_prober_dispatch` row, its schedule, command and `active` equal the statement.
- **Runbook** `docs/runbooks/prod-prober-dispatch-go-live.md`: Owner/Audience/Risk, What this activates (with the pre-fix baseline), the order as the safety property, the founder token and Vault steps (fine-grained, this repository only, Actions read and write, expiry recorded; statement shape with a placeholder only), the schedule and its derivation, blast radius, pre-flight P0 to P5, Step 1 (the schedule), Step 2 (same-session manifest re-capture, expect exactly one new row), first tick (`net._http_response` status classification 401/403/404/422, then `gh run list` and `cron_runs`), the SC-1 measurement with its acceptance stated first, rotation, rollback, and what it does not cover. A dated pointer was added near the top of the cadence runbook.

## Deviations from Plan

None - plan executed exactly as written. Two small judgment calls, neither a deviation:

- The plan's acceptance grep `primary trigger` counts 2 (the schedule header block and the POSTURE LINE correction); both are intended.
- The runbook's first draft contained the phrase "wait-for-CI skip" in prose. It was reworded before commit so the file cannot be mistaken for carrying a CI skip token (no bracketed token was ever present; this is belt-and-braces).

**Total deviations:** 0.

## PROOF-01 evidence

### Task 1: the binding test, RED before the workflow edit

`npx vitest run src/__tests__/prod-prober-dispatch-wiring.test.ts` with the test written and the workflow untouched:

```
 ❯ |jsdom| src/__tests__/prod-prober-dispatch-wiring.test.ts (10 tests | 7 failed) 50ms
     × every inputs key the function sends is a declared workflow_dispatch input (GitHub answers 422 otherwise) 7ms
     × the posture line compares TRIGGER to exactly the body's trigger value, so an unattended dispatch exits 0 3ms
     × inputs.trigger reaches the shell only as the whole env value `TRIGGER: ${{ inputs.trigger }}` (T-280-16) 4ms
     × CALIBRATION: a workflow without the `trigger` input fails the declared-input check 12ms
     × CALIBRATION: a posture that compares another literal fails the posture check 1ms
     × CALIBRATION: a posture without the TRIGGER clause has no unattended-trigger literal at all 1ms
     × CALIBRATION: inlining it into the posture line (in place of the env variable) fails two checks at once 1ms
AssertionError: expected 2 to be greater than or equal to 3   (the declared-input slice found only mode and arm)
AssertionError: no probe-step line has the shape `if [ GITHUB_EVENT_NAME = schedule ] || [ TRIGGER = <literal> ]; then`: expected null not to be null
AssertionError: exactly one env: entry carries it: expected +0 to be 1
 Test Files  1 failed (1)
      Tests  7 failed | 3 passed (10)
```

(The four CALIBRATION failures here are the mutation helpers finding nothing to mutate in a workflow that has no `trigger` yet.)

### Task 1: neuters on a byte copy of prod-prober.yml (backup in the scratchpad, restore, `cmp`, GREEN)

Each neuter ran the three wiring files (`prod-prober-dispatch-wiring`, `prod-prober-wiring`, `prod-prober-incident`).

(i) the `|| [ "${TRIGGER:-}" = "pg_cron" ]` clause deleted:
```
=== NEUTER (i): clause deleted
     × the posture line compares TRIGGER to exactly the body's trigger value, so an unattended dispatch exits 0 5ms
     × CALIBRATION: a posture that compares another literal fails the posture check 1ms
     × CALIBRATION: a posture without the TRIGGER clause has no unattended-trigger literal at all 1ms
     × CALIBRATION: inlining it into the posture line (in place of the env variable) fails two checks at once 1ms
     × the unattended paths (schedule, pg_cron dispatch) still exit 0 whatever the probe found (D-07: Railway's wait-for-CI) 5ms
     × the ONLY softening is the measured unattended-path posture, and it is guarded 9ms
     × CALIBRATION: an UNGUARDED exit 0 on the probe path is still caught 1ms
 Test Files  3 failed (3)
      Tests  7 failed | 153 passed (160)
cmp exit=0
```

(ii) the `trigger` input deleted:
```
=== NEUTER (ii): trigger input deleted
     × every inputs key the function sends is a declared workflow_dispatch input (GitHub answers 422 otherwise) 7ms
     × CALIBRATION: a workflow without the `trigger` input fails the declared-input check 2ms
 Test Files  1 failed | 2 passed (3)
      Tests  2 failed | 158 passed (160)
cmp exit=0
```

(iii) `${{ inputs.trigger }}` inlined into the posture line in place of the env variable:
```
=== NEUTER (iii): inputs.trigger inlined into the posture line
     × the unattended paths (schedule, pg_cron dispatch) still exit 0 whatever the probe found (D-07: Railway's wait-for-CI) 4ms
     × the posture line compares TRIGGER to exactly the body's trigger value, so an unattended dispatch exits 0 4ms
     × inputs.trigger reaches the shell only as the whole env value `TRIGGER: ${{ inputs.trigger }}` (T-280-16) 3ms
     × CALIBRATION: a posture that compares another literal fails the posture check 1ms
     × CALIBRATION: a posture without the TRIGGER clause has no unattended-trigger literal at all 1ms
     × CALIBRATION: inlining ${{ inputs.trigger }} into a run: body fails the env-only check 1ms
     × CALIBRATION: inlining it into the posture line (in place of the env variable) fails two checks at once 1ms
     × the ONLY softening is the measured unattended-path posture, and it is guarded 9ms
     × CALIBRATION: an UNGUARDED exit 0 on the probe path is still caught 1ms
 Test Files  3 failed (3)
      Tests  9 failed | 151 passed (160)
cmp exit=0
```

GREEN after the last restore (`cmp` exit 0):
```
=== GREEN after restore
 Test Files  3 passed (3)
      Tests  160 passed (160)
```

(Under a neutered DISK file the in-memory CALIBRATION mutants also report red because their `replace` finds nothing to change; the load-bearing reds are the non-CALIBRATION rows: declared input, posture literal, env-only, and the two moved posture pins.)

### Task 2: the runbook binding, RED before the runbook existed

```
     × the runbook carries exactly one cron.schedule statement, `M * * * *`, calling the dispatch function 5ms
     × its minute is outside match_engine_cron's window and strictly before the cadence check's minute 1ms
     × when the manifest carries a prod_prober_dispatch job, it equals the runbook's statement and is active 1ms
     × CALIBRATION: a manifest copy whose prod_prober_dispatch row disagrees with the runbook fails 2ms
Error: RUNBOOK MISSING: ... docs/runbooks/prod-prober-dispatch-go-live.md does not exist, so its cron.schedule statement cannot be anchored
 Test Files  1 failed (1)
      Tests  4 failed | 13 passed (17)
```

### Task 2: neuter, on a byte copy of the runbook (expression `5 * * * *` changed to `1 * * * *`)

```
=== NEUTER: runbook expression 5 -> 1
     × its minute is outside match_engine_cron's window and strictly before the cadence check's minute 22ms
AssertionError: expected [ Array(1) ] to deeply equal []
 Test Files  1 failed (1)
      Tests  1 failed | 16 passed (17)
cmp exit=0
=== GREEN
 Test Files  1 passed (1)
      Tests  17 passed (17)
```

## Verification results

- `npx vitest run` over `prod-prober-dispatch-wiring`, `prod-prober-wiring`, `prod-prober-incident`, `ghcr-login-before-image-pull.contract`, `workflow-size-gate`: 5 files, **211 tests passed**.
- `node scripts/prod-prober/run.mjs --self-test`: `=== SELF-TEST PASSED: 138/138 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`.
- Acceptance greps (all as the plan states): `TRIGGER: ${{ inputs.trigger }}` 1; `"${TRIGGER:-}" = "pg_cron"` 1; `^      trigger:` 1; `- cron: "0 * * * *"` 1; `primary trigger` 2; runbook `cron.schedule('prod_prober_dispatch', '5 * * * *'` 1; `github_prober_dispatch_token` 6; `ghp_|github_pat_` 0; cadence runbook pointer 1; `shobj_description` 1. No home path, email or skip token in the runbook.

### Not green, and why it is not this plan's

`src/__tests__/contracts/ci-apt-bounded.contract.test.ts` (named in the plan's verify list) fails one test, `bash scripts/ci-apt.sh --self-test did not exit 0 ... a null status means it hit the 55 s spawn timeout`. Run alone and by hand, the self-test prints `ci-apt self-test OK` but takes about 61 s of wall clock on this machine, over the test's 55 s spawn timeout. It reads no file this plan touched (`prod-prober.yml` is only scanned by the other tests in that file, which pass: 67 of 68). Recorded rather than fixed (scope boundary); treat it as machine load until a re-run on CI says otherwise.

## Noticed, not changed

- `docs/runbooks/prod-prober-cadence-go-live.md` Step 1 still says applied migrations reach PROD "by merge → the apply-test workflow → the Production environment's human-reviewer gate". Root CLAUDE.md records that reviewer gate removed 2026-09-23. The plan says not to copy it and not to edit that runbook's other sentences, so it stands. The new runbook states the correct fact.
- `[PGCRON-LIVENESS-UNWATCHED-01]` is cited by the new runbook as the named residual (as CONTEXT says), but `TODOS.md` carries no entry under that id (grep returns nothing there; it appears only in runbooks and phase artifacts).

## Known Stubs

None.

## Threat Flags

None. The surface this plan touches (an `inputs.*` value reaching a shell, an hourly red check on main's HEAD, a public runbook, an over-scoped token) is the plan's own threat model, T-280-16 to T-280-20; T-280-16 and T-280-18 are pinned by the binding test and the neuters above.

## Next-step handoff

The dispatch is NOT live. Nothing was scheduled, no token exists, and PROD was not touched. The live steps (token, Vault secret, pre-flight, `cron.schedule`, same-session manifest re-capture) are the runbook's, and the workflow edit must be on `main` before they run (pre-flight P3 checks it). CHANGELOG themes for the ship: the workflow accepts PROD's pg_cron dispatch and keeps the unattended exit-0 posture for it (`### Changed`); the founder go-live runbook (`### Added`); the dispatch-wiring binding (`### Tests`); the dispatch is not live until the runbook runs, and a dead token is caught only by the 10 h 25 m watchdog (`### Notes`).

## Self-Check: PASSED

- FOUND: `.github/workflows/prod-prober.yml`, `src/__tests__/prod-prober-dispatch-wiring.test.ts`, `docs/runbooks/prod-prober-dispatch-go-live.md`
- FOUND commits: `722320956` (task 1), `8d306abd4` (task 2), both ancestors of HEAD
- STATE.md, state.json and ROADMAP.md untouched
