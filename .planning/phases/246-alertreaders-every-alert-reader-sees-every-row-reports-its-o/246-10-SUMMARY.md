---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 10
subsystem: censuses (mutation-runner arms floor, sql-tests sentinel table) for the extended ops_staleness_check gate
tags: [census, arms-floor, mutation-runner, sql-tests-sentinel, proof-01, alrt-05, alrt-07]
status: complete

requires:
  - phase: 246
    provides: plans 04 and 07 added gate arms D1 to D8 and E1 to E11 to test_ops_staleness_check.sql (16 -> 35 arms); plan 09 froze the migration text
provides:
  - "ARMS_FLOOR 1128 -> 1147 in scripts/mutation-floors.mjs, read off a full runner run, with its dated RAISED/MEASURED comment"
  - "every test that restates the floor or the ops gate's arm count agrees with the measured tree"
  - "the ops gate's row in ci.yml's sql-tests sentinel table (16 -> 35) and the re-derived ARMS_FLOOR sum (618 -> 637)"
affects: [246-11]

actuals:
  tokens: 4100
  tasks: 2
  commits: 2
plan_head_before: d860cab0c2cf6ca2a79184a7b876d565488e8b12
plan_head_after: c763a54472ed7e1d5f3766131e1a9c5bf975f8c6

tech-stack:
  added: []
  patterns:
    - "a census value is read off the instrument that owns it (full runner run, the file's own sentinel, a failing assertion), never summed by hand; the sum in ci.yml is the table's own sum and the contract test re-derives it"

key-files:
  created: []
  modified:
    - scripts/mutation-floors.mjs
    - src/__tests__/gate-family-meta.test.ts
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - .github/workflows/ci.yml
    - src/__tests__/drift-check-scripts.test.ts

key-decisions:
  - "ARMS_FLOOR is the measured biting count of one full local run (1147), not the static annotated count; the two agree."
  - "ci-anti-skip-gate.contract.test.ts was not edited: it re-derived the new table and sum and passed once ci.yml carried them (it was RED before, with the expected 16 versus 35 pair)."
  - "Neither FILES_FLOOR nor WAIVED_CEILING nor SENTINEL_FLOOR moved: no gate file joined, no waiver was added, no sentinel-bearing file joined."

requirements-completed: [ALRT-05, ALRT-07]

duration: 95min
completed: 2026-12-01
---

# Phase 246 Plan 10: move every census the new SQL arms touch Summary

The arms floor, the sql-tests sentinel table and every test that restates them now agree with the 35-arm ops_staleness_check gate, so deleting a D or E arm later goes red instead of unseen.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 13073edd6 | chore(246-10): raise ARMS_FLOOR by the new delivery and episode arms; census tests to measured values |
| 2 | c763a5447 | chore(246-10): sql-tests sentinel census for the extended ops_staleness_check gate |

## Step 0 (base check)

`node scripts/verify-plan-anchors.mjs` on the plan: `claims: 5 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0. After `git fetch origin main`, `ARMS_FLOOR` on origin/main, on the merge base and on this branch before the edit were all `1128`; `git diff <merge-base> origin/main --stat -- scripts/mutation-floors.mjs .github/workflows/ci.yml src/__tests__/gate-family-meta.test.ts` was empty, so no other phase moved the floor and nothing needed re-basing.

## Values moved, and where each was read

| Value | Before | After | Read from |
|-------|--------|-------|-----------|
| `ARMS_FLOOR` (`scripts/mutation-floors.mjs`) | 1128 | 1147 | one full `node scripts/mutation-runner/run.mjs` run: `arms: 1147/1147/0   (executed/annotated/waived)`, `biting: 1147`, `lane-invocations: 1147`; `--parse-only`: `arms: 0/1147/0` |
| `KNOWN_THRESHOLD_SITES` key `scripts/mutation-floors.mjs :: ARMS_FLOOR=` (gate-family-meta) | 1128 | 1147 | the floor, via the gate-family-meta audit going RED when the floor moved alone |
| `totalAnchored` (mutation-runner-floors) | 1128 | 1147 | failing assertion `expected 1147 to be 1128` |
| synthetic FULL log: `arms`, `biting`, `lane-invocations`, mean line, `arm lane(s) spawned`, and the derived offsets (`rows sum to`, `reports`, `executed=... lane-invocations=...`, `biting (...) exceeds executed (...)`, `biting arms N >= N`) | 1128 / 1127 / 1129 | 1147 / 1146 / 1148 | the runner's own output line formats; offsets are the value minus or plus one, as before |
| per-file row `test_ops_staleness_check.sql` in the synthetic log | 16 | 35 | the full run's own line: `file test_ops_staleness_check.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35` |
| `armsSeen` (mutation-annotation-parser) | 1128 | 1147 | failing assertion `expected 1147 to be 1128` |
| `stepsSeen` | 1267 | 1286 | failing assertion `expected 1286 to be 1267` (read after the `armsSeen` assertion stopped hiding it) |
| `needles.length` | 1267 | 1286 | failing assertion `expected 1286 to be 1267` |
| ops gate row in ci.yml sentinel table | 16 | 35 | the gate's first `ALL 35 ARMS EXECUTED` notice (`grep -ao 'ALL [0-9]* ARMS EXECUTED' supabase/tests/test_ops_staleness_check.sql`) |
| `ARMS_FLOOR=` in ci.yml (`sql-tests` step) | 618 | 637 | the table's own sum, term 29 of the derivation 16 -> 35; the contract test's failing pair `expected 637 to be 618` agreed |
| drift-check-scripts `ARMS_FLOOR=` pin (title and `grep -ac` argument) | 618 | 637 | the same ci.yml value |

Unchanged on purpose: `FILES_FLOOR = 102`, `WAIVED_CEILING = 0` (git diff of the floors file shows no `FILES_FLOOR` or `WAIVED_CEILING` line moved), `SENTINEL_FLOOR=41` (no `SENTINEL_FLOOR=` line in the ci.yml diff), the leg counts 102 and `coverage: files 102/129`, and the LANE-ONLY register entry in the contract test.

Delta check: 1147 - 1128 = 19 = D1 to D8 (8) + E1 to E11 (11). S4 and S5 were rewritten in place and added no arm. 637 - 618 = 19 as well.

## Verification

Full runner run on a clean tree (all edits committed), exit 0:

```
scope: FULL 102/102 annotated files
coverage: files 102/129
arms: 1147/1147/0   (executed/annotated/waived)
biting: 1147   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1147   (arm lanes actually spawned — tallied inside runLane, independent of the 1147 the verdict loop counted; plus 102 baseline / 102 restore leg(s))
  file test_ops_staleness_check.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35
per-arm lane time: mean 3.5s over 1147 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
exit=0
```

All 1147 `arm` lines read `RED (identity ok)` (0 lines without it). `--parse-only` printed `arms: 0/1147/0   (executed/annotated/waived)`, `coverage: files 102/129` and `No static defects. Every prose marker has a twin and every needle still matches.` `node scripts/lint-sql-gates.mjs`: `scanned 129 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

Final census-set line (the six files of the plan's command, run after both commits): `Test Files  6 passed (6)`, `Tests  1331 passed (1331)`, exit 0.

Task acceptance commands: delta `N - B` printed `B=1128 N=1147 delta=19` (exit 0); the `FILES_FLOOR|WAIVED_CEILING` diff guard printed `0`; the gate-family-meta key count printed `1`; the ops sentinel row grep printed `1`; the `SENTINEL_FLOOR=` diff guard printed `0`.

Note on a first full run: a first full run (same counts: `arms: 1147/1147/0`, `biting: 1147`, `lane-invocations: 1147`, 0 non-biting arms) exited 1 with a single `dirty-checkout` defect, because this plan's own census edits were being made in the working tree while it ran (the runner lists the four edited files). That is the runner's working-tree guard doing its job, not a gate defect, and it is why the run above was repeated on a clean tree.

## PROOF-01 recordings (neuter, RED with the named arm, restore by cp with cmp, GREEN)

Backups live in the session scratchpad (`floors.good`, `ci.good`); restores were `cp` followed by `cmp`, never git checkout, restore or stash.

**P0 (before any edit, expected RED, the ratchet).** Census set at the plan's start, with the corpus at 1147 and the floor at 1128, 6 failures:

```
AssertionError: The corpus declares 1147 twin(s) of which 0 are waivers, so a green run bites 1147. ARMS_FLOOR is 1128. Update the floor in scripts/mutation-floors.mjs from a MEASURED run, never from this number.: expected 1128 to be 1147
AssertionError: ci.yml's derivation credits test_ops_staleness_check.sql with 16 arms; the file declares 35. A derivation the next reader cannot re-derive is the exact defect the floors exist to remove, one level up — update the table AND ARMS_FLOOR.: expected 35 to be 16
```

plus `expected 1147 to be 1128` (armsSeen and the floors-test corpus count), `expected 1286 to be 1267` (needles) and `expected 637 to be 618` (the contract test's sentinel sum). `Test Files  3 failed | 3 passed (6)`, `Tests  6 failed | 1325 passed (1331)`.

**P1 (the new floor can fail: ARMS_FLOOR lowered by one).** `scripts/mutation-floors.mjs` neutered `ARMS_FLOOR = 1147` -> `1146`:

```
FAIL  src/__tests__/mutation-runner-floors.test.ts > ARMS_FLOOR ratchet > equals the number of NON-WAIVED twins — the biting count the run measured
AssertionError: The corpus declares 1147 twin(s) of which 0 are waivers, so a green run bites 1147. ARMS_FLOOR is 1146. ...: expected 1146 to be 1147
FAIL  src/__tests__/gate-family-meta.test.ts > 164.3.1-12 — META-ARM bare-measurement audit ... the found set is exactly KNOWN_THRESHOLD_SITES
FAIL  src/__tests__/mutation-runner-floors.test.ts > 164.3.1-10 — ... GREEN: a FULL log passes on every event and ref — every existing arm, ARMS_FLOOR included (D-07)
Tests  3 failed | 151 passed (154)
```

Restored with `cp` from the byte backup; `cmp` clean (`RESTORED-cmp-ok`); re-run: `Test Files  2 passed (2)`, `Tests  154 passed (154)`.

**P2 (the sentinel table can fail: the ops row lowered by one).** `.github/workflows/ci.yml` row `test_ops_staleness_check.sql  35` neutered to `34`:

```
FAIL  src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts > anti-SKIP CI gate (ci.yml sql-tests) — F10 pin > keeps ci.yml's per-file arm derivation re-derivable from the corpus (E1/E3)
AssertionError: ci.yml's derivation credits test_ops_staleness_check.sql with 34 arms; the file declares 35. ...: expected 35 to be 34
Tests  1 failed | 32 passed (33)
```

Restored with `cp` from the byte backup; `cmp` clean; re-run: `Test Files  1 passed (1)`, `Tests  33 passed (33)`.

**P3 (the ci.yml floor pin can fail: `ARMS_FLOOR=637` lowered to `636`).** drift-check-scripts, `OPS-08-F9`:

```
FAIL  src/__tests__/drift-check-scripts.test.ts > OPS-08-F9 — the anti-skip floors are already raised (verify and record, do NOT change) > ci.yml still declares SENTINEL_FLOOR=41 and ARMS_FLOOR=637 at HEAD
AssertionError: expected 1 to be +0
Tests  1 failed | 961 skipped (962)
```

Restored with `cp` from the byte backup; `cmp` clean; re-run: `Tests  1 passed | 961 skipped (962)`.

The mutation runner's own twins for D1 to E11 were proven by plans 04 and 07 (RED on their named arm before restore); this plan's full run re-confirmed all 35 of them bite (`biting 35` for the file, `lane-invocations` equal to arms).

## Deviations from Plan

None - plan executed as written. One observation, not a deviation: the plan expected the floors-ratchet and annotation-parser counts to be RED at the start; they were, and so were the contract test's sentinel assertions (it needed no edit of its own once ci.yml carried the new table and sum).

## Known Stubs

None. No placeholder, empty-value or mock-data path was added.

## Threat Flags

None. Edits are census literals, comments and test pins only; no endpoint, auth path, file access or schema surface was added.

## Housekeeping

No database was read or written (PROD or TEST), no linked supabase CLI command was run, Docker was not used (`docker ps` shows no containers), and the throwaway lane clusters were removed by the runner's own cleanup. Three older postgres processes started days earlier by other sessions were left alone. STATE.md and ROADMAP.md were not touched.

## Self-Check: PASSED

- scripts/mutation-floors.mjs, src/__tests__/gate-family-meta.test.ts, src/__tests__/mutation-runner-floors.test.ts, src/__tests__/mutation-annotation-parser.test.ts, .github/workflows/ci.yml, src/__tests__/drift-check-scripts.test.ts: FOUND and modified.
- Commits 13073edd6 and c763a5447 are ancestors of HEAD.
- `git rev-list --count d860cab0c..HEAD` at SUMMARY write: 2 (matches `commits: 2`).
