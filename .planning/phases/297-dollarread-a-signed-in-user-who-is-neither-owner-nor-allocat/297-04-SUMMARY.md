---
phase: 297-dollarread
plan: 04
subsystem: database
tags: [sql-gate, mutation-runner, census, ci, dollar-figures]
requires:
  - phase: 297-03
    provides: "the 24-arm gate supabase/tests/test_read_strategy_dollar_figures.sql"
provides:
  - "every census the new gate file moves, set from a printed figure after being seen RED at the old value"
  - "one FULL mutation run, exit 0, on the tree PR-1 ships"
  - "the pre-open check readings and the ready-to-open block for PR-1"
affects: [297-05]
tech-stack:
  added: []
  patterns: ["floors read by symbol, moved only from a run's printed figure", "pin seen RED at the old value, then set, then GREEN"]
key-files:
  created: []
  modified:
    - scripts/mutation-floors.mjs
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/gate-family-meta.test.ts
    - .github/workflows/ci.yml
    - src/__tests__/drift-check-scripts.test.ts
    - docs/sql-gate-lineage.md
key-decisions:
  - "Two full runs: the first printed every figure but exited 1 on a restore-leg flake in an unrelated file; the second, with no edit during it, exited 0 and is the run the lineage cites"
status: complete
completed: 2026-12-20
commits: 3
plan_head_before: a05fcb2abd5884aaced979f520c94c203d74bcad
plan_head_after: 393f98c3e286baf096ddd0f5ace3ffc5b703097b
actuals:
  tokens: 14000
  tasks: 3
  commits: 3
---

# Phase 297 Plan 04: censuses for the dollar-figures gate Summary

**FILES_FLOOR 107 -> 108, ARMS_FLOOR 1225 -> 1249, the sql-tests anti-skip floors 43/673 -> 44/697 and every pin that counts the gate corpus, each seen RED at its old value and set from a figure a run printed; one full mutation run exits 0 on the tree PR-1 ships.**

## Commits

- `d1eb5604d` Task 1 (tracer): mutation-side floors and pins (mutation-floors.mjs, mutation-runner-floors, mutation-annotation-parser, lint-sql-gates, gate-family-meta)
- `de4d498be` Task 2: ci.yml sql-tests SENTINEL_FLOOR / ARMS_FLOOR with the derivation row, drift-check-scripts pin
- `393f98c3e` Task 2 follow-up: lineage paragraph in docs/sql-gate-lineage.md, lane-time mean in the floor comments corrected to the exit-0 run

## Base

- `git fetch` + `git merge origin/main`: already up to date. Merged origin/main sha: `cb1825722555c63d9f6fffbc52b1087a89bf1fa3`.
- origin/main newest migration stamp: `20261211120000`. PR-1's stamp: `20261220120000`, above it. No collision.
- PROD ledger tip: NOT re-read by this executor. No Supabase MCP tool is available to it (same as plan 01), and the project rules reserve PROD reads for the orchestrator through the MCP. Plan 01 recorded PROD tip `20261211120000` (CONTEXT, 2026-12-20). The orchestrator must re-read it (marker query first) before the PR opens.

## Task 1: RED at the old values (no edit yet), verbatim

`npx vitest run src/__tests__/lint-sql-gates.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/gate-family-meta.test.ts` exited 1, `Tests  8 failed | 328 passed (336)`:

```
lint-sql-gates.test.ts > exits 0 over the real supabase/tests corpus with the allowlist applied
  AssertionError: expected 'lint-sql-gates: scanned 135 file(s); …' to match /scanned 134 file/
mutation-annotation-parser.test.ts > REAL CORPUS: no annotation that exists today rewrites an identity
  AssertionError: expected 1249 to be 1225 // Object.is equality
mutation-annotation-parser.test.ts > no `find` or `anchor` in the REAL corpus names the literal — rule 3b's needle half
  AssertionError: expected 1365 to be 1347 // Object.is equality
mutation-annotation-parser.test.ts > scanCorpus reports the measured annotated-of-total corpus ratio
  AssertionError: expected 135 to be 134 // Object.is equality
mutation-annotation-parser.test.ts > the FIVE classes sum to filesTotal — annotated + pending + unreachable + inert + lane-blocked
  AssertionError: expected 135 to be 134 // Object.is equality
mutation-runner-floors.test.ts > counts markers at line start only — the PARSER's count is STRICTLY below a naive substring count
  AssertionError: expected 1249 to be 1225 // Object.is equality
mutation-runner-floors.test.ts > FILES_FLOOR ratchet > matches the measured corpus exactly — drift in EITHER direction fails
  AssertionError: RATCHET STALE: 108 of 135 gate files are now annotated but FILES_FLOOR is still 107. Raise FILES_FLOOR in scripts/mutation-floors.mjs to 108.: expected 108 to be 107 // Object.is equality
mutation-runner-floors.test.ts > ARMS_FLOOR ratchet > equals the number of NON-WAIVED twins — the biting count the run measured
  AssertionError: The corpus declares 1249 twin(s) of which 0 are waivers, so a green run bites 1249. ARMS_FLOOR is 1225. ...: expected 1225 to be 1249
```

gate-family-meta.test.ts passed at the old values because nothing had moved yet. Its pin is seen RED by moving the floor without the keys: with the floors at 108/1249 and the two `KNOWN_THRESHOLD_SITES` keys put back to `FILES_FLOOR=107` / `ARMS_FLOOR=1225` (byte backup, restored with `cmp`), it failed: `AssertionError: a threshold site not in KNOWN_THRESHOLD_SITES — a new floor appeared in the family ... expected [ …(2) ] to deeply equal []`, `Tests  1 failed | 20 passed (21)`. Restored, 21 passed.

## Task 1: measurement

Full run 1 (`node scripts/mutation-runner/run.mjs`, from the merged tree before any edit): printed every census figure below but **exited 1 with one defect**:

```
  restore   supabase/tests/test_cron_runs_rls.sql — exit 1 (4.9s)
  restore               -                         supabase/tests/test_cron_runs_rls.sql
      pristine corpus did not go GREEN after the arm runs (exit 1)
```

That file is not touched by this phase. Its five arms printed `RED (identity ok)` and its baseline leg was exit 0 (1.0s) in the same run. A standalone `node scripts/mutation-runner/run.mjs --file supabase/tests/test_cron_runs_rls.sql` then printed baseline exit 0 (2.7s), restore exit 0 (0.9s), `arms: 5/5/0`, `No defects in the narrowed scope.` Treated as a transient restore-leg flake (cause not investigated), not as a verdict, and the run was repeated rather than accepted.

Full run 2, on the committed tree (HEAD `de4d498be` for the code; the only later changes are docs and two comment lines), no file edited during it (the runner's `dirty-checkout` guard compares the tree before and after), **EXIT=0**:

```
scope: FULL 108/108 annotated files
scope-reason: no derivation reason supplied (a direct invocation)
lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 4 for this run's 108 target file(s); lanes within a file run in order)
coverage: files 108/135
lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — (none; ...)
arms: 1249/1249/0   (executed/annotated/waived)
biting: 1249   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1249   (arm lanes actually spawned — tallied inside runLane, independent of the 1249 the verdict loop counted; plus 108 baseline / 108 restore leg(s))
  file test_read_strategy_dollar_figures.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24
per-arm lane time: mean 1.6s over 1249 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
```

Run 1 printed the same `scope`, `coverage`, `arms`, `biting`, `lane-invocations` and per-file row; only the lane-time mean differed (1.7s, load-dependent), and the floor comments were corrected to run 2's 1.6s.

Other readings: `node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 135 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` `node scripts/mutation-runner/run.mjs --parse-only`: `coverage: files 108/135`.

## Task 1: values set (each equals a printed figure)

| Pin | Old | New | Source |
|---|---|---|---|
| `FILES_FLOOR` | 107 | 108 | `coverage: files 108/135`, RATCHET STALE message |
| `ARMS_FLOOR` | 1225 | 1249 | `arms: 1249/1249/0`, `biting: 1249` |
| `WAIVED_CEILING` | 0 | 0 | unchanged |
| `totalAnchored` (runner-floors) | 1225 | 1249 | failing assertion |
| `armsSeen` (parser) | 1225 | 1249 | failing assertion |
| `stepsSeen`, `needles.length` (parser) | 1347 | 1365 | failing assertion (`expected 1365 to be 1347`) |
| `filesTotal` (parser, two sites) | 134 | 135 | failing assertion |
| `filesAnnotated`, `annotatedFiles` length (parser) | 107 | 108 | `coverage: files 108/135` |
| by-name annotated list | | + `test_read_strategy_dollar_figures.sql` | alphabetical, before `test_reconcile_dropped_enqueue_sweep.sql` |
| lint `scanned N file` | 134 | 135 | failing assertion |
| `KNOWN_THRESHOLD_SITES` keys | 107 / 1225 | 108 / 1249 | seen RED above |
| synthetic FULL and SUBSET logs in runner-floors | 107/134/1225 and derived 1224/1226, mean 4.3s | 108/135/1249, 1248/1250, 1.6s, plus the new per-file row | the run's own lines; 30 tests failed against the moved floors until the fixture moved |

`WAIVED_CEILING` is 0; `grep -aq 'export const WAIVED_CEILING = 0;'` and the dated 297 comments on both floors are present. The four suites: `Test Files 4 passed (4)`, `Tests 336 passed (336)`.

## Task 2: sql-tests floors

RED at the old values: `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/drift-check-scripts.test.ts` failed `Tests  2 failed | 1033 passed (1035)`:

```
AssertionError: expected 44 to be 43 // Object.is equality
AssertionError: the set of files declaring an 'ALL N ARMS EXECUTED' sentinel no longer matches ci.yml's derivation table. ...: expected [ …(44) ] to deeply equal [ …(43) ]
```

The new file's own first sentinel: `grep -a -o -m1 'ALL [0-9]* ARMS EXECUTED'` printed `ALL 24 ARMS EXECUTED`.

Set in `ci.yml` (`sql-tests` step): `SENTINEL_FLOOR=44` (was 43), `ARMS_FLOOR=697` (was 673, the sum line gained `+ 24`), a dated "Re-measured 2026-12-20" paragraph and the row `test_read_strategy_dollar_figures.sql 24` in the derivation table. The `drift-check-scripts.test.ts` pin moved to `SENTINEL_FLOOR=44` / `ARMS_FLOOR=697` with a CURRENCY comment; seen RED by reverting only the two pin literals (byte backup, restored with `cmp`): `AssertionError: expected 1 to be +0`, `Tests  1 failed | 1001 passed (1002)`. After the move: `Test Files 3 passed (3)`, `Tests 1056 passed (1056)` (contract, drift-check-scripts, gate-family-meta). `gate-family-meta.test.ts` does not pin the sentinel floors, so no deviation was needed there.

`docs/sql-gate-lineage.md` gained the dated 2026-12-20 paragraph (gate, migration, 24 arms, run 2's figures, the run-1 flake, ending that it is history and not a live constant). Both greps (`test_read_strategy_dollar_figures.sql` in the lineage doc and `test_read_strategy_dollar_figures` in ci.yml) pass.

## Task 3: pre-open checks (verbatim tails)

- Wider set: `npx vitest run src/__tests__/sql-mutation-scope-step.test.ts ... src/__tests__/contracts/ ... database-types-functions-have-schema-files.test.ts` -> `Test Files  21 passed (21)`, `Tests  1042 passed (1042)`.
- `node scripts/lint-app-guc.mjs --self-test`: `lint-app-guc self-test OK: 4 finding kinds, red+green each ...`; `app-guc: findings 0`.
- `lint-sql-gates: scanned 135 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`
- `lint-migration-data-dependence: corpus 363 migration(s), 447 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`
- `lint-migration-role-switch: corpus 363 migration(s), 217 GRANT statement(s), 21 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).`
- `npm run schema:functions:check`: `DRIFT-05 gate (a): baseline 152 name(s) vs migration-replay 153 name(s) — agree, with 1 ratcheted disagreement(s) carried.`
- `baseline-content-drift: findings 0`
- `npm run typecheck` exit 0; `npm run lint` exit 0 (last line `[check-demo-credential-digests] OK — 13849 tracked files ... 0 matches.`).
- Newest-stamp check: `origin/main newest=20261211120000 pr-1=20261220120000`, PR-1 is above.
- PR-1-only diff check: the plan's verify command **exits 1** on one file it does not allow-list, `scripts/dump-sql-functions.ts` (plan 01's deviation 1: one `snapshot-only` NAME_SET_RATCHET row for `read_strategy_dollar_figures`, which `npm run schema:functions:check` needs green until the post-apply baseline re-dump). It is a PR-1 file: the diff in it is that one row and its comment, no grant, no reader. Every other non-`.planning` file in `git diff --name-only origin/main...HEAD` is in the allow-list. No file under `src/app`, `src/components` or any reader is in the diff; the migration's only GRANT/REVOKE lines are the function's (`REVOKE ALL ON FUNCTION public.read_strategy_dollar_figures(uuid[]) FROM PUBLIC, anon;` and `GRANT EXECUTE ... TO authenticated, service_role;`), so no grant on the two tables moves. Plan 05's version of this check (and any future copy of the allow-list) must add `scripts/dump-sql-functions.ts`.

## Ready to open (PR-1)

- **Stamp:** `20261220120000`. PROD ledger tip last recorded `20261211120000` (plan 01, CONTEXT 2026-12-20; to be re-read by the orchestrator through the MCP, marker query first). origin/main's newest stamp at `cb1825722`: `20261211120000`.
- **PR-1 files (non-planning):** `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql`, `supabase/migrations/down/20261220120000-rollback.sql`, `supabase/schema/functions/read_strategy_dollar_figures.sql`, `supabase/tests/test_read_strategy_dollar_figures.sql`, `src/lib/database.types.ts`, `scripts/dump-sql-functions.ts` (ratchet row), `scripts/mutation-floors.mjs`, `src/__tests__/{mutation-runner-floors,mutation-annotation-parser,lint-sql-gates,gate-family-meta,drift-check-scripts}.test.ts`, `.github/workflows/ci.yml`, `docs/sql-gate-lineage.md`. CHANGELOG, VERSION and package.json are the ship's.
- **Text the ship's CHANGELOG must carry:** a new gated read, `public.read_strategy_dollar_figures(uuid[])`, for the four dollar-valued figures (`strategies.aum`, `strategy_analytics.trade_metrics`, `volume_metrics`, `exposure_metrics`): owner on any status, approved allocator on published strategies only. No grant changed in this PR. Known limit: every signed-in user still reads the four figures directly until PR-3 revokes it. The admin match queue reads `aum` through the service role and is a founder question (CONTEXT § Known limits). Census moves: FILES_FLOOR 107 -> 108, ARMS_FLOOR 1225 -> 1249, sql-tests SENTINEL_FLOOR 43 -> 44 / ARMS_FLOOR 673 -> 697. The one flaky restore leg seen in a full run (`test_cron_runs_rls.sql`, 4.9s, green on rerun) should be mentioned as unexplained.
- **VAC-04:** treat `read_strategy_dollar_figures` as a new function (the migration carries no `prod-body-ack` pragma; plan 01 measured 0 occurrences).
- **Carried for the post-apply baseline re-dump (plan 05):** delete the `read_strategy_dollar_figures` `snapshot-only` row in `scripts/dump-sql-functions.ts` once the re-dump turns it `ratchet-stale`.
- **Orchestrator next:** migration-reviewer and rls-policy-auditor over the migration, the rollback and the gate, plus the phase code review. Any fix to the migration or the gate means re-running the verifies of plans 01 to 04, and the floors above need re-measuring if an arm count moves. Then re-pick the stamp against origin/main and PROD before the single CI run.

## Deviations from Plan

**1. [Observation] The first full run exited 1.** One restore leg of an unrelated gate file failed once and passed on a standalone rerun (see Task 1 measurement). The run was repeated in full on the final committed tree rather than accepted; the second run exited 0. Cause not investigated; recorded here and in the lineage paragraph.

**2. [Rule 3] The plan's PR-1-only diff allow-list omits `scripts/dump-sql-functions.ts`.** See Task 3. The file is legitimately part of PR-1 (plan 01 deviation 1), so the verify command as written exits 1 on a correct tree.

**3. Task 2 split into two commits.** The lineage paragraph cites the exit-0 run, and the runner's `dirty-checkout` guard forbids editing the tree during that run, so the ci.yml move was committed, the full run taken on the committed tree, and the lineage written after. The same follow-up commit corrected the lane-time mean in the floor comments from the first run's 1.7s to the cited run's 1.6s.

**4. Not done by this executor:** the PROD ledger tip re-read (no Supabase MCP tool available; the orchestrator owns PROD reads).

## Known Stubs

None.

## Threat Flags

None. Test, CI-config and doc files only; no endpoint, auth path or schema change.

## Cleanup

No Docker or local stack was used (the mutation runner uses its own throwaway PostgreSQL clusters); `pgrep` for the runner and pg-lane found nothing running, `docker ps -q` empty. STATE.md and ROADMAP.md untouched. No PROD or TEST access. No push, no PR.

## Self-Check: PASSED

- Commits `d1eb5604d`, `de4d498be`, `393f98c3e`: ancestors of HEAD.
- `scripts/mutation-floors.mjs` carries `FILES_FLOOR = 108`, `ARMS_FLOOR = 1249`, `WAIVED_CEILING = 0` and dated 297 comments.
- `.github/workflows/ci.yml` carries `SENTINEL_FLOOR=44` and `ARMS_FLOOR=697` and names `test_read_strategy_dollar_figures`; `docs/sql-gate-lineage.md` names `test_read_strategy_dollar_figures.sql`.

## Orchestrator lines (appended 2026-12-20)

REVIEW: migration-reviewer clean
REVIEW: rls-policy-auditor clean
PR-1: #1544

- migration-reviewer: clean on the migration (f24c189e9), then on the rollback and gate; one MEDIUM there was the census move this plan made.
- rls-policy-auditor: clean (0 MEDIUM+); LOW F1 (allocator refusal tested on draft only) was fixed by the review round (ME-01).
- Code review round 1 (gsd-code-reviewer + silent-failure-hunter): HI-01, ME-01, SFH-M1, SFH-M2, all fixed in the ship branch (c99ba1204, 84928c021, e922e6a08, ce9ecc052; cherry-picked to the phase branch as 6d5296105..8f1db2982); round 2 clean. Review file: 297-PR1-REVIEW.md.
- Ship branch ship/297-pr1-dollar-read-fn, head 44904ea32 (v0.133.161.6). The PR-1-only diff check allow-list must also include scripts/dump-sql-functions.ts and scripts/baseline-content-drift-check.mjs.
