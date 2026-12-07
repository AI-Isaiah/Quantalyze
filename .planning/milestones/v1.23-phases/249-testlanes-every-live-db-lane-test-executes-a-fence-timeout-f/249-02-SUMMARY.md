---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
plan: 02
subsystem: testing
tags: [eslint, ci, lint-gate, result-cache, proof-01]
requires: []
provides:
  - "scripts.lint runs ESLint with no result cache (eslint --no-cache src/)"
  - "no workflow restores, writes or runs an ESLint result cache"
  - "src/__tests__/lint-gate-cache-free.test.ts: P1..P4 structural pins with calibrate twins, B1 cold-equals-warm behavioural arm"
affects: [249-testlanes]
tech-stack:
  added: []
  patterns: ["behavioural pin runs the shipped flags taken from scripts.lint, in a temp cwd so the shared node_modules is never written", "PROOF-01 neuter on a byte backup, cp back, cmp"]
key-files:
  created:
    - src/__tests__/lint-gate-cache-free.test.ts
  modified:
    - package.json
    - .github/workflows/ci.yml
    - .github/workflows/contracts.yml
key-decisions:
  - "package.json's lint script itself becomes no-cache; no cached invocation remains anywhere and no lint:fast script is added (RESEARCH Open Question 4: no)"
  - "No --max-warnings and no warning-tolerance change: none exists and the four current warnings are not a LANE-03 requirement"
requirements-completed: [LANE-03]
status: complete
commits: 2
plan_head_before: a37062fdce41324847dcc5d15fae56c92e5b22a7
plan_head_after: a2a4da407c9fb4a96094646f7f61149c14860e32
actuals:
  tokens: 5000
  tasks: 2
  commits: 2
---

# Phase 249 Plan 02: LANE-03 the lint gate runs without the ESLint result cache Summary

The lint gate (`npm run lint`, `contracts.yml`, `frontend-lint`) lints with no ESLint result cache anywhere, and a new pin proves a local-plugin rule edit is reported on the very next gate run, identical to a cold run.

## What changed

- `package.json`: `scripts.lint` first `&&` segment is exactly `eslint --no-cache src/`; the rest of the chain and every other key (the `version` key included) are byte-unchanged (numstat 1/1).
- `.github/workflows/ci.yml`: `frontend-lint` loses the 5-line `PR-C: cache ESLint's per-file result cache` comment block and the 7-line `Cache ESLint` step (numstat 0/12). `- run: npm run lint` and the `node_modules` `actions/cache/restore` step stay. No replacement comment.
- `.github/workflows/contracts.yml`: the step `ESLint by-construction rules over src` runs `npx eslint --no-cache src/` (numstat 1/1).
- `src/__tests__/lint-gate-cache-free.test.ts` (new): arms P1..P4 (structural, each with a calibrate twin over mutated text) and B1 (behavioural). B1 builds a temp project (a local plugin whose rule reports a `NAMES` list, one source file), takes the gate's flags from `scripts.lint`, runs ESLint, edits the rule body without touching the source file, runs the gate flags again, then compares with a cold `--no-cache` reference. Every spawn runs with its cwd inside the temp directory, which carries its own empty `node_modules/.cache`, so the shared `node_modules` is never written (after all runs, `node_modules/.cache` holds only the pre-existing `jiti`).

## Task commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 26f141c3b | fix(249-02): the lint gate runs ESLint with no result cache, pinned cold equals warm |
| 2 | a2a4da407 | fix(249-02): no workflow restores or runs an ESLint result cache |

## Verbatim readings

### RED at HEAD (pin written, nothing else changed; `red-head.txt`)

```
 Test Files  1 failed (1)
      Tests  5 failed (5)
```

Failing lines (all five arms) and the B1 assertion, which is the cold-versus-warm mask itself and not a spawn error or timeout:

```
     × package.json's lint gate runs ESLint with no result cache
     × no workflow runs ESLint with a result cache or names its cache file
     × frontend-lint restores no ESLint result cache and still runs npm run lint
     × contracts.yml lints src with --no-cache
     × a local-plugin rule edit is reported on the very next gate run (cold equals warm)
AssertionError: COLD!=WARM: the gate reported 2 finding(s) after a rule edit but a cold run reports 4
AssertionError: these workflows run ESLint with a cache flag or name the ESLint cache file: expected [ 'ci.yml', 'contracts.yml' ] to deeply equal []
```

### After task 1 (`after-task1.txt`): package.json fixed, workflows not yet

```
     × no workflow runs ESLint with a result cache or names its cache file
     × frontend-lint restores no ESLint result cache and still runs npm run lint
     × contracts.yml lints src with --no-cache
      Tests  3 failed | 2 passed (5)
```

(P1 and B1 pass; P2, P3, P4 wait for task 2.)

### Final pin run (after task 2)

```
 Test Files  1 passed (1)
      Tests  5 passed (5)
```

Regression neighbours (contracts registry, ci-docs-path-filter, check-planning-hygiene, lint-sql-gates, check-demo-credential-digests): `Test Files  2 passed (2) / Tests  134 passed (134)` and `Test Files  3 passed (3) / Tests  162 passed (162)`. `grep` for `eslintcache`, `Cache ESLint` and `eslint --cache` across `src`, `scripts`, `docs`, `.github` finds no remaining hit outside the new pin.

### git diff --numstat against the starting commit (`package.json`, `ci.yml`, `contracts.yml`)

```
0	12	.github/workflows/ci.yml
1	1	.github/workflows/contracts.yml
1	1	package.json
```

### Workflow size gate

```
.github/workflows/ci.yml: 405754 bytes, 55046 to the ceiling 460800, 106246 to the hard limit 512000
workflow-size: OK, 18 file(s) at or under the 460800-byte ceiling; largest ci.yml at 405754 bytes.
```

Both edited workflows parse (`workflows parse`).

### Cold lint, twice in a row (`npm run lint`, checkout prefix stripped)

Both runs: exit 0 and `✖ 4 problems (0 errors, 4 warnings)`. The extracted ESLint sections diff empty (`DIFF_EMPTY`):

```
src/app/factsheet/[id]/v2/MetricsColumn.tsx
  14:35  warning  'nativeUnitReason' is defined but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
src/lib/factsheet/composite-read-path.ts
  21:31  warning  'isRankableAnalyticsRow' is defined but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
src/lib/queries.stale-analytics-detail.test.ts
  187:7  warning  'WARNED_ROW' is assigned a value but never used. Allowed unused vars must match /^_/u     @typescript-eslint/no-unused-vars
  189:7  warning  'COMPUTING_ROW' is assigned a value but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
✖ 4 problems (0 errors, 4 warnings)
```

The four warnings are the same as RESEARCH measured at planning; they are not a LANE-03 requirement and were not touched.

### PROOF-01 neuters (byte backups of the committed files; restore by `cp`, checked with `cmp`)

Totals: 6 `RED_OK`, 3 `GREEN_OK`, 3 `restore cmp exit=0`, 0 `RED_MISSING`/`GREEN_MISSING`. After the proof all three files `cmp`-identical to their backups and `git status` clean for tracked files.

**N1** — `package.json`: `eslint --no-cache src/` becomes HEAD's `eslint --cache --cache-location node_modules/.cache/.eslintcache src/`.

```
     × package.json's lint gate runs ESLint with no result cache 7ms
     × a local-plugin rule edit is reported on the very next gate run (cold equals warm) 833ms
      Tests  2 failed | 3 passed (5)
RED_OK N1 package.json's lint gate runs ESLint with no result cache
RED_OK N1 a local-plugin rule edit is reported on the very next gate run (cold equals warm)
restore cmp exit=0
      Tests  5 passed (5)
GREEN_OK N1
```

**N2** — `ci.yml`: replaced by the pre-fix file (12 lines back, `Cache ESLint` step included).

```
     × no workflow runs ESLint with a result cache or names its cache file 12ms
     × frontend-lint restores no ESLint result cache and still runs npm run lint 1ms
      Tests  2 failed | 3 passed (5)
RED_OK N2 no workflow runs ESLint with a result cache or names its cache file
RED_OK N2 frontend-lint restores no ESLint result cache and still runs npm run lint
restore cmp exit=0
      Tests  5 passed (5)
GREEN_OK N2
```

**N3** — `contracts.yml`: the `run:` line becomes HEAD's `run: npx eslint --cache --cache-location node_modules/.cache/.eslintcache src/`.

```
     × no workflow runs ESLint with a result cache or names its cache file 18ms
     × contracts.yml lints src with --no-cache 1ms
      Tests  2 failed | 3 passed (5)
RED_OK N3 no workflow runs ESLint with a result cache or names its cache file
RED_OK N3 contracts.yml lints src with --no-cache
restore cmp exit=0
      Tests  5 passed (5)
GREEN_OK N3
```

## Deviations from Plan

None - plan executed exactly as written. One note on the test file, not a deviation: P2's calibrate twin is written inline in the offender direction (the predicate must fire on `contracts.yml` with `--no-cache` swapped for `--cache` and stay quiet on the real file), because P2 is an absence check over many files and the shared `calibrate()` helper checks the opposite polarity.

## Known Stubs

None.

## Threat Flags

None. T-249-05 through T-249-07 are mitigated as planned (B1/P1, P2/P3, P4/P2, each proven RED by N1..N3). T-249-08: no home path or scratch path appears in this file; ESLint output is quoted with the checkout prefix stripped.

## Ship note for the orchestrator

- CHANGELOG `### Root cause`: the TODOS premise "exit 1 at zero-warning tolerance" was NOT reproducible (no `--max-warnings` exists anywhere; cold and warm report the same four warnings). The real mask: ESLint's result cache hashes the config with functions dropped, so an edit to a rule body in a local plugin (`tools/eslint-plugin-quantalyze`) leaves unchanged files replaying the OLD verdict on a warm cache (measured warm 3 problems vs cold 6 at planning; the pin's own reproduction: warm 2 vs cold 4). CI's `Cache ESLint` step was inert only by accident (a fresh checkout refreshes mtimes under the default metadata strategy); a switch to the content strategy would have made it mask. Fix: the gate lints with `--no-cache` everywhere.
- ci.yml must be rebased on `origin/main` right before the single CI run: Phase 248 also edits ci.yml (this plan touches only the 12 `frontend-lint` lines).
- TODOS.md, CHANGELOG.md, VERSION and `package.json`'s `version` key were not touched.

## Self-Check: PASSED

- Files: `src/__tests__/lint-gate-cache-free.test.ts`, `package.json`, `.github/workflows/ci.yml`, `.github/workflows/contracts.yml` present.
- Commits: 26f141c3b and a2a4da407 are ancestors of HEAD.
