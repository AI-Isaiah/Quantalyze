---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 04
subsystem: testing
tags: [sql-gate, mutation-runner, census, floors, function-snapshot, name-set-ratchet, baseline-content-drift]

requires:
  - phase: 280-03
    provides: test_prod_prober_dispatch.sql (eight twinned arms, LANE-ONLY) and public.prod_prober_dispatch() via migration 20261207120000
provides:
  - FILES_FLOOR 104 and ARMS_FLOOR 1180, each read off a full lane run, WAIVED_CEILING still 0
  - every corpus census (parser roster and pins, runner-floors synthetic log, gate-family-meta keys, lint scan count) counting the new gate
  - the LANE-ONLY register entry for test_prod_prober_dispatch.sql
  - the generated snapshot supabase/schema/functions/prod_prober_dispatch.sql, a dated snapshot-only NAME_SET_RATCHET row, COMPARED_FLOOR 151
affects: [280-05, 280-06, 280-07, ship]

tech-stack:
  added: []
  patterns: ["census constants read off a failing assertion or a full run, never summed", "expected SNAPSHOT_MISSING carried by a dated snapshot-only ratchet row, no allowlist row"]

key-files:
  created:
    - supabase/schema/functions/prod_prober_dispatch.sql
  modified:
    - scripts/mutation-floors.mjs
    - scripts/dump-sql-functions.ts
    - scripts/baseline-content-drift-check.mjs
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/gate-family-meta.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts

key-decisions:
  - "origin/main was 2 commits ahead (Phase 281 SEAMS ship and its records commit) and none of its 25 changed files is a census input (no supabase/, scripts/ or __tests__ path), so it was NOT merged into the phase branch; the censuses are measured on this branch's own tree and CI sql-mutation FULL on the PR is the arbiter."
  - "gate-family-meta.test.ts needed only its two floor keys (FILES_FLOOR, ARMS_FLOOR) and their prose; it was green before the floors moved and goes red on a moved constant, so it was edited in step with the floors."
  - "The per-arm lane time line in the runner-floors synthetic log keeps its synthetic mean (1.7s): the run's own mean (5.2s then 4.3s) is host load, not a census."

patterns-established:
  - "A new LANE-ONLY gate adds its register triple in the same plan that moves the floors."

requirements-completed: [OPSA-01]

status: complete
duration: 115min
completed: 2026-12-07
commits: 2
plan_head_before: c7056b8650eebf21c0cf4d6d3b3ab50a3a8bb2a3
plan_head_after: 5c736861092131f9e97ed9655403b53a404c829e
actuals:
  tokens: 21000
  tasks: 2
  commits: 2
---

# Phase 280 Plan 04: Census moves for the dispatch gate and function Summary

**Floors raised to FILES_FLOOR 104 and ARMS_FLOOR 1180 off one full lane run (exit 0, `No defects`), every corpus census, the LANE-ONLY register and the function snapshot now count `test_prod_prober_dispatch.sql` and `prod_prober_dispatch`, and the one baseline-content-drift finding left is the expected `SNAPSHOT_MISSING` for the new function.**

`commits: 2` counts the two code commits (`45d59510b`, `5c7368610`); the docs commit that adds this file is the third. `plan_head_before` is the HEAD this plan started from (`c7056b865`).

## Task 1 (tracer): floors and corpus censuses

Commit `45d59510b`. Files: `scripts/mutation-floors.mjs`, `src/__tests__/mutation-annotation-parser.test.ts`, `src/__tests__/mutation-runner-floors.test.ts`, `src/__tests__/gate-family-meta.test.ts`.

**RED, before any edit** (`npx vitest run` on the three files: `Test Files 2 failed | 1 passed (3)`, `Tests 8 failed | 254 passed (262)`). The assertion lines, verbatim:

```
mutation-annotation-parser > REAL CORPUS: no annotation that exists today rewrites an identity
AssertionError: expected 1180 to be 1172 // Object.is equality
mutation-annotation-parser > no `find` or `anchor` in the REAL corpus names the literal — rule 3b's needle half
AssertionError: expected 1316 to be 1308 // Object.is equality
mutation-annotation-parser > scanCorpus reports the measured annotated-of-total corpus ratio
AssertionError: expected 131 to be 130 // Object.is equality
mutation-annotation-parser > the FIVE classes sum to filesTotal — annotated + pending + unreachable + inert + lane-blocked
AssertionError: expected 131 to be 130 // Object.is equality
mutation-runner-floors > counts markers at line start only — the PARSER's count is STRICTLY below a naive substring count
AssertionError: expected 1180 to be 1172 // Object.is equality
mutation-runner-floors > FILES_FLOOR ratchet > matches the measured corpus exactly — drift in EITHER direction fails
AssertionError: RATCHET STALE: 104 of 131 gate files are now annotated but FILES_FLOOR is still 103. Raise FILES_FLOOR in scripts/mutation-floors.mjs to 104.: expected 104 to be 103
mutation-runner-floors > ARMS_FLOOR ratchet > equals the number of NON-WAIVED twins — the biting count the run measured
AssertionError: The corpus declares 1180 twin(s) of which 0 are waivers, so a green run bites 1180. ARMS_FLOOR is 1172. ...: expected 1172 to be 1180
mutation-runner-floors > 164.9.6 D-04 ... RED: subset on a feature-branch push ... (a 5000 ms timeout under host load, not a census; green on the next run)
```

`gate-family-meta.test.ts` was green at RED (it reads the live constants) and went red the moment the constants moved; it is edited with them.

**ONE full lane run, `node scripts/mutation-runner/run.mjs`, nothing edited during it** (exit 0). Summary lines verbatim:

```
scope: FULL 104/104 annotated files
coverage: files 104/131
arms: 1180/1180/0   (executed/annotated/waived)
biting: 1180   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1180   (arm lanes actually spawned ... plus 104 baseline / 104 restore leg(s))
lane-blocked: 0 file(s) ...   /   lane-probe: pg_cron AVAILABLE — lane-blocked class is empty
  file test_prod_prober_dispatch.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8
per-arm lane time: mean 5.2s over 1180 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
```

Which number came from which line:

| Constant | Old | New | Read from |
|---|---|---|---|
| `FILES_FLOOR` | 103 | 104 | `scope: FULL 104/104` and `coverage: files 104/131`; the vitest RATCHET STALE assertion printed 104 |
| `ARMS_FLOOR` | 1172 | 1180 | `biting: 1180`; the ARMS_FLOOR assertion printed 1180 |
| `WAIVED_CEILING` | 0 | 0 | unchanged, `arms: 1180/1180/0` waived column |
| parser `armsSeen` / `totalAnchored` | 1172 | 1180 | the failing assertions `expected 1180 to be 1172` |
| parser `stepsSeen` and `needles.length` | 1308 | 1316 | the failing assertion `expected 1316 to be 1308` (`stepsSeen` read off the next failure after the others moved, not derived) |
| parser `filesTotal`, `filesAnnotated`, `annotatedFiles` | 130, 103, 103 | 131, 104, 104 | `expected 131 to be 130`, `coverage: files 104/131`, `scope: FULL 104/104` |
| runner-floors synthetic log | 1172 / 103 / 130 | 1180 / 104 / 131 | same run; plus one per-file row for the new gate, `sections 8 / judged 8 / annotated 8 / waived 0 / biting 8` |

Every constant carries a dated `2026-12-07 (Phase 280 PROBER, plan 04)` comment in the file's own house style (`Phase 280` appears in `scripts/mutation-floors.mjs` twice, once per floor). The roster entry `"test_prod_prober_dispatch.sql"` sits alphabetically after `test_prod_prober_cadence.sql`.

**GREEN:** the three vitest files, `Test Files 3 passed (3)`, `Tests 262 passed (262)`. A second full lane run after both commits, with the raised floors in place, printed the identical `scope`, `coverage`, `arms`, `biting` and `lane-invocations` lines, the same per-file row, `per-arm lane time: mean 4.3s over 1180 arm run(s)`, `No defects`, exit 0.

## Task 2: lint corpus, LANE-ONLY register, function snapshot

Commit `5c7368610`. Files: `src/__tests__/lint-sql-gates.test.ts`, `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`, `supabase/schema/functions/prod_prober_dispatch.sql` (generated), `scripts/dump-sql-functions.ts`, `scripts/baseline-content-drift-check.mjs`.

**RED, before any edit:**

```
lint-sql-gates > exits 0 over the real supabase/tests corpus with the allowlist applied
AssertionError: expected 'lint-sql-gates: scanned 131 file(s); …' to match /scanned 130 file/
ci-anti-skip-gate.contract > LANE-ONLY exclusion register > derives exactly the pinned LANE-ONLY set from the corpus, triple by triple
AssertionError: the corpus's marker-bearing files no longer match LANE_ONLY_SITES. A new lane-only gate must be added to this register in the SAME diff that adds its marker; ...
npm run schema:functions:check (exit 1)
SQL function snapshot is stale (2 finding(s)) ...
  missing:  supabase/schema/functions/prod_prober_dispatch.sql
  snapshot-only: prod_prober_dispatch
node scripts/baseline-content-drift-check.mjs (exit 0, snapshot absent so nothing to compare)
baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: findings 0
```

**What changed:** the lint scan count 130 -> 131 (`node scripts/lint-sql-gates.mjs` printed `scanned 131 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s)`); the register triple `{test_prod_prober_dispatch.sql, net._lane_posts, fixture 34}` with a why naming fixture 34's never-applied-to-TEST-or-PROD recorder and the outbound-HTTP risk on shared TEST; the snapshot generated by `npm run schema:functions` (hermetic text replay of the migrations, no database; it wrote 149 files and the only new path was `prod_prober_dispatch.sql`); one dated `snapshot-only` NAME_SET_RATCHET row (`capturedAt` 2026-12-07, `clearedBy` the post-apply re-dump); `COMPARED_FLOOR` 150 -> 151 with a MOVED comment in the SEEDHOLD comment's shape.

**Final printed lines of the three commands:**

```
npm run schema:functions:check
SQL function snapshot is current (149 functions).
DRIFT-05 gate (a): baseline 148 name(s) vs migration-replay 149 name(s) — agree, with 1 ratcheted disagreement(s) carried. ...

node scripts/baseline-content-drift-check.mjs   (exit 1 by design: the one expected finding)
::error file=supabase/schema/functions/prod_prober_dispatch.sql,line=0::content-drift — SNAPSHOT_MISSING prod_prober_dispatch/0 snapshot=(absent) chain=c424c6a6… — ... no CONTENT_DRIFT_ALLOWLIST row pins this disagreement.
baseline-content-drift: functions compared 151 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 1, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: allowlisted rows 3 — check_fan_in_ready/1, reject_sentinel_writes/0, retention_delete_guard/0
baseline-content-drift: findings 1

vitest lint-sql-gates + ci-anti-skip-gate.contract
Test Files 2 passed (2), Tests 107 passed (107)
```

The single finding is the expected `SNAPSHOT_MISSING` for `prod_prober_dispatch`, cleared only by the baseline re-dump taken after migration 20261207120000 applies to PROD. No `CONTENT_DRIFT_ALLOWLIST` row was added. The step exits 1 until that re-dump, exactly as it did for SEEDHOLD; that is the documented expectation, not a defect.

Also run and green: `baseline-content-drift-allowlist`, `drift-check-scripts`, `status-bridge-side-kinds-drift` vitest files (the other files that read these constants).

## Deviations from Plan

### Auto-fixed Issues

None in the code. Two environment notes:

**1. [Rule 3 - Blocking] The worktree had no installed dependencies.** `node_modules` in this worktree held only vitest/vite cache directories, so `npx vitest` could not resolve `vitest/config`. I replaced that directory (gitignored, caches only) with a symlink to the main checkout's `node_modules`. Nothing tracked changed; no package was installed.

**2. [Environment] Two host-load timeouts, neither a census.** `mutation-runner-floors.test.ts` (three 5000 ms timeouts in the first combined run, green on the next) and `local-stack-lane-wiring.test.ts > run.sh --assert-local-handoff ...` (5000 ms timeout while this host also ran other worktrees; it spawns `run.sh` several times, each 0.3 s measured by hand, and passes in full, `Tests 74 passed (74)`, with `--testTimeout=120000`). This plan touches neither `run.sh` nor that test. CI is the arbiter.

**Plan deviation, stated plainly:** step 0 of Task 1 says to bring origin/main in if the worktree is behind. It is 2 commits behind; see key-decisions for why it was not merged.

## Known Stubs

None.

## Threat Flags

None. This plan adds no endpoint, auth path or file-access surface; it moves constants and a generated snapshot.

## Notes for the ship (CHANGELOG themes, the orchestrator writes it)

- `### Tests`: the census moves for the new gate and function (FILES_FLOOR 103 -> 104, ARMS_FLOOR 1172 -> 1180, `COMPARED_FLOOR` 150 -> 151, lint scan 131, the LANE-ONLY register entry, the generated snapshot).
- `### Notes`: the `SNAPSHOT_MISSING` finding for `prod_prober_dispatch` is expected until the post-apply baseline re-dump, with no allowlist row; the ratchet row `prod_prober_dispatch` in `NAME_SET_RATCHET` is deleted by that re-dump once the gate reports it `ratchet-stale`. The floors must be re-read if a parallel phase moves them before merge (CI `sql-mutation` FULL on the PR head is the comparison).

## Self-Check: PASSED

- FOUND: `supabase/schema/functions/prod_prober_dispatch.sql`
- FOUND: commits `45d59510b` and `5c7368610` on `phase-280-prober`
- FOUND: `export const WAIVED_CEILING = 0;` unchanged; `Phase 280` in `scripts/mutation-floors.mjs` and `scripts/baseline-content-drift-check.mjs`; `name: "prod_prober_dispatch"` in `scripts/dump-sql-functions.ts`
- STATE.md, ROADMAP.md and state.json untouched
