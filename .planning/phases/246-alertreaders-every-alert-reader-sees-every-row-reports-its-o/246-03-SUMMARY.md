---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 03
subsystem: prod-prober cron-obs arm (match-engine response body status)
tags: [prod-prober, cron-obs, match-engine, body-status, manifest-binding, alrt-08]
status: complete

requires:
  - phase: 164.1
    provides: the cron-obs arm, its net._http_response join and the fixture-driven self-test
provides:
  - "cron-body-failed / cron-body-unreadable: a 2xx match-engine answer is judged on its body status under the founder's rule"
  - "MATCH_BODY_FAILING / MATCH_BODY_HEALTHY / bodyStatus: the vocabulary and a pure extractor that survives the 200-character cap"
  - "MATCH_ENGINE_JOB / MATCH_ENGINE_FUNCTION: bound to scripts/prod-prober/cron-manifest.json by a wiring pin with calibration"
affects: []

actuals:
  tokens: 9400
  tasks: 3
  commits: 2
plan_head_before: 0af1b6fbde0ea2d1dfb89542f91c539c1f6ecaee
plan_head_after: fb495405e1bc7dd61a8204480e00bf67d51a89c5

tech-stack:
  added: []
  patterns:
    - "status read from the first key of a possibly truncated body: JSON.parse, then a regex anchored on the first key"
    - "only a [a-z_] token ever leaves the body, so the public issue never carries body text"

key-files:
  created:
    - scripts/prod-prober/fixtures/cron-obs/body-failed.json
    - scripts/prod-prober/fixtures/cron-obs/body-unreadable.json
  modified:
    - scripts/prod-prober/arms/cron-obs.mjs
    - scripts/prod-prober/run.mjs
    - scripts/prod-prober/fixtures/cron-obs/ok.json
    - scripts/prod-prober/fixtures/cron-obs/ambiguous-window.json
    - scripts/prod-prober/fixtures/cron-obs/recent-run-pending.json
    - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-failed.json
    - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-failure-rows.json
    - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-stuck.json
    - scripts/prod-prober/fixtures/cron-obs/ledger-fanout-too-few-runs.json
    - src/__tests__/prod-prober-wiring.test.ts
    - docs/runbooks/match-engine.md

key-decisions:
  - "The fallback regex is anchored on the first key (`^\\s*\\{\\s*\"status\"`), not the plan's unanchored form: an unanchored match would read a nested status of a foreign body as the engine's own verdict, which is the unreadable-reads-green defect T-246-08 exists to stop."
  - "A status string that is not a lowercase token is unreadable, never printed."
  - "ok.json's middle run carries a partial body with failed=1, so the accepted limit (partial with failed>0 is healthy) is exercised end to end by the green control."

requirements-completed: [ALRT-08]

duration: 40min
completed: 2026-12-01
---

# Phase 246 Plan 03: a failed match-engine run is readable outside the cron Summary

The prober's cron-obs arm already paged non-2xx, timeouts and missing responses for the hourly match-engine job. It now also reads the 200 body's `status` and pages `cron-body-failed` on total_failure, degraded, kill_switch_unavailable and empty_universe, and `cron-body-unreadable` on a body it cannot read or a status outside the eight the engine returns. The job name the arm reads is bound to the cron manifest, so a rename fails a pin instead of reading zero jobs behind a green fixture.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | db3f3b512 | feat(246-03): cron-obs judges the match engine's 200 body status under the founder rule |
| 2 | fb495405e | feat(246-03): every match status through the judge, the match job bound to the manifest, runbook corrected |
| 3 | (this SUMMARY) | PROOF only; no tracked change besides this file |

`commits: 2` and `plan_head_after` count the two code commits; this SUMMARY's own commit comes after.

## RED first

Task 1, after the two red fixtures and their roster, table and assertion entries were registered and before any arm edit (the new fixtures fire nothing):

```
SELF-TEST FAIL: body-failed.json exits 1 (got 0)
SELF-TEST FAIL: body-unreadable.json exits 1 (got 0)
SELF-TEST FAIL: the counted scenario set is complete: 111 header(s) printed, SELF_TEST_SCENARIOS is 109
```

(The third line is the count assertion working: two new table fixtures add two counted scenarios, so `SELF_TEST_SCENARIOS` moved 109 to 111 in the Task 1 commit.)

## PROOF (N1 to N4): neutered, seen RED by name, restored by `cp` from a byte backup, `cmp` 0, seen GREEN

Backup: `cron-obs.mjs.bak` in the session scratchpad (`246/03/`), taken after Task 2's commit. Each neuter was applied with the Edit tool; the restore was `cp` from the backup, then `cmp`, then a GREEN re-run.

| Row | Neuter | Command | First RED line (verbatim) | cmp | GREEN |
|-----|--------|---------|---------------------------|-----|-------|
| N1 | `"total_failure"` removed from `MATCH_BODY_FAILING` | `node scripts/prod-prober/run.mjs --self-test` | `SELF-TEST FAIL: the defect kind is cron-body-failed (got cron-body-unreadable)` then `SELF-TEST FAIL: total_failure raises exactly one cron-body-failed (got cron-body-unreadable)` | `cmp=0` | `=== SELF-TEST PASSED: 115/115 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |
| N2 | a status in neither set treated as healthy (`if (status === null)`) | same | `SELF-TEST FAIL: skipped raises exactly one cron-body-unreadable (got nothing)` then `SELF-TEST FAIL: a future status raises exactly one cron-body-unreadable (got nothing)` | `cmp=0` | same PASSED line, 115/115 |
| N3 | the regex fallback in `bodyStatus` deleted | same | `SELF-TEST FAIL: a cut degraded head raises cron-body-failed (got cron-body-unreadable)` | `cmp=0` | same PASSED line, 115/115 |
| N4 | `MATCH_ENGINE_JOB` changed to `match_engine_cron_x` | `npx vitest run src/__tests__/prod-prober-wiring.test.ts --testTimeout=120000` | `AssertionError: no manifest job is named match_engine_cron_x: expected undefined to be defined` (also reddened `CALIBRATION: a renamed job or function is caught`; `Tests  2 failed \| 125 passed (127)`) | `cmp=0` | `Test Files  1 passed (1)` and `Tests  127 passed (127)` |

N1 and N2 landed on different kinds on purpose: N1 turns a failing status into an unreadable one (the by-name kind check catches it), N2 turns an unknown status into green (scenario (c) catches it). Under N3 the cut `ok` head would also go unreadable; the scenario's `&&` chain stops at the first failure, so only the degraded line prints.

## Suite

```
node scripts/prod-prober/run.mjs --self-test
  ok — the counted scenario set is complete: 115 header(s) printed, SELF_TEST_SCENARIOS is 115
=== SELF-TEST PASSED: 115/115 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===
npx vitest run src/__tests__/prod-prober-wiring.test.ts --testTimeout=120000
 Test Files  1 passed (1)
      Tests  127 passed (127)
npx eslint src/__tests__/prod-prober-wiring.test.ts   (exit 0, no output)
```

Other vitest files that import from `scripts/prod-prober/` (found with `grep -al "scripts/prod-prober" src/__tests__/*.ts`), each run under its own vitest project: `accounttruth-census` (54 passed), `computed-at-reader-census` (17 passed), `gitleaks-allowlist` (21 passed, 1 skipped; the skip is in the test file's own gating, not touched here), `lint-app-guc` (65 passed), `readmit-exhaustion-predicate-parity` (4 passed), `prod-prober-incident` (17 passed).

Scenario count: 109 to 115. Two come from the table loop (the two new red fixtures), four are the new hand scenarios (a) to (d) in `run.mjs`. The wiring pin moved with them, with dated comment lines naming this plan (`109 -> 111`, then `111 -> 115`).

Plan-scope guard: `git diff --quiet 0af1b6fbd HEAD -- supabase analytics-service scripts/prod-prober/arms/freshness.mjs scripts/prod-prober/cron-manifest.json TODOS.md CHANGELOG.md VERSION package.json` exits 0 (nothing outside scope moved during this plan). The manifest is also byte-equal to its base: `git diff --quiet "$(git merge-base HEAD origin/main)" -- scripts/prod-prober/cron-manifest.json` exits 0.

## TODOS

This plan closes the id-less TODOS bullet "Match-engine cron health check missing" (REQUIREMENTS cites it as L2255). The orchestrator deletes it at ship. No TODOS edit here.

`167.1.2.2.2-CRONOBS-SCOPE` stays open: the response join is still by time (`h.created BETWEEN r.start_time AND r.start_time + interval '90 seconds'`), and the attribution fence for a two-response window is unchanged.

## Accepted limit

`partial` with `failed > 0` is healthy under the founder's ruling (decision MATCH-ARM). The arm logs `failed=<n>` beside a healthy body so a human reading the run sees it, and pages nothing for it. Recorded in the arm header, on the `MATCH_BODY_HEALTHY` set and in the runbook correction.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] the truncation fallback regex is anchored on the first key**
- **Found during:** Task 1 step 2 (design of `bodyStatus`).
- **Issue:** the plan gives the fallback as `/"status"\s*:\s*"([a-z_]+)"/`, unanchored. Against a head that is not the engine's own body (an error page, or `{"detail":{"status":"ok"}}` cut at 200 characters) it would read a nested `"status":"ok"` as healthy, which is the "unreadable body reads green" defect T-246-08 is meant to prevent.
- **Fix:** `/^\s*\{\s*"status"\s*:\s*"([a-z_]+)"/`. `status` is the first key of every dict `cron_recompute` returns (the plan's own premise), so every real body still matches; scenario (d) uses a head starting `{"status":"degraded"`.
- **Files modified:** `scripts/prod-prober/arms/cron-obs.mjs`
- **Commit:** db3f3b512

**2. [Rule 2 - Missing critical functionality] a status that is not a lowercase token is unreadable**
- `bodyStatus` returns null for a parsed `status` string that fails `^[a-z_]{1,40}$` (scenario (c) covers `"Total Failure"`), so the only text a defect can print from a body is a bounded lowercase token (T-246-07).
- **Commit:** db3f3b512

**3. [Rule 3 - Blocking] `npm ci` was needed in the worktree**
- The Task 1 precondition (`node_modules/.bin/vitest`) failed because the new worktree had no `node_modules`. Ran the plan's own fallback, `npm ci --ignore-scripts`, from the committed lockfile. No package was added or changed; `package.json` and the lockfile are untouched.

**4. [Plan acceptance grep, literal form] one acceptance command read 0 under the shell**
- `grep -a -c "jobname = '\${MATCH_ENGINE_JOB}'"` printed 0 in this shell (the `$` plus `{` in a basic regular expression), while the file carries the line `SELECT jobid FROM cron.job WHERE jobname = '${MATCH_ENGINE_JOB}'` exactly once. The fixed-string form (`grep -a -c -F`) prints 1. No code change.

**5. [Plan acceptance guard, base] the `merge-base HEAD origin/main` scope guard in Task 3 is red on this branch for a reason outside this plan**
- Against `origin/main`'s merge base it exits 1 because plans 01 and 02 (earlier in this phase, same branch) changed `analytics-service`. Measured against this plan's own start (`0af1b6fbd`) it exits 0, which is the intent of the guard; both results are recorded above.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change. The two new defect kinds print an extracted lowercase status token only; the judge never prints the body (scenario (b) and (c) assert the detail carries no `{` and no `<`).

## Self-Check: PASSED

- `scripts/prod-prober/fixtures/cron-obs/body-failed.json`, `scripts/prod-prober/fixtures/cron-obs/body-unreadable.json`, `scripts/prod-prober/arms/cron-obs.mjs`, `scripts/prod-prober/run.mjs`, `src/__tests__/prod-prober-wiring.test.ts` and `docs/runbooks/match-engine.md` exist and carry the changes above.
- Commits `db3f3b512` and `fb495405e` are ancestors of HEAD.
- `STATE.md` and `ROADMAP.md` were not touched.
