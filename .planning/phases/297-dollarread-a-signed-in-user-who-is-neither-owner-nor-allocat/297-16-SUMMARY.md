---
phase: 297-dollarread
plan: 16
subsystem: database
tags: [sql-gate, mutation-runner, census, ci, dollar-figures, pr-3]
requires:
  - phase: 297-13
    provides: "migration 20261220150000_authenticated_dollar_columns_revoke.sql"
  - phase: 297-14
    provides: "the 19-arm gate supabase/tests/test_authenticated_dollar_columns_revoke.sql and the manual rollback"
  - phase: 297-15
    provides: "the three rewritten 285.1 gates (arm counts unchanged)"
provides:
  - "every census the PR-3 gate moves, set from a figure a run printed after being seen RED at the old value"
  - "one FULL mutation run, exit 0, on the committed tree PR-3 ships (run 1 before the floors moved also exit 0)"
  - "the pre-open check readings and the ready-to-open block for PR-3"
affects: [297-17]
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
  - "Stamp 20261220150000 everywhere the plan writes 20261222120000 (orchestrator fact, reason in 297-13-SUMMARY)."
  - "Two full runs, both exit 0: run 1 on the merged tree before any floor moved (the measurement), run 2 on the committed tree after (the run the lineage cites). The lane-time mean in the floor comments and the synthetic fixture was corrected to run 2's 1.9s."
status: complete
completed: 2026-12-20
commits: 8
plan_head_before: b33911125920eca8b99bef9dee0027750ad0e2e0
plan_head_after: e8305c6853ca197e562d6ea4bce144ab3d86a414
actuals:
  tokens: 16000
  tasks: 3
  commits: 8
---

# Phase 297 Plan 16: PR-3 part 4, censuses for the authenticated dollar-column gate Summary

**FILES_FLOOR 108 -> 109, ARMS_FLOOR 1250 -> 1269, the sql-tests anti-skip floors 44/698 -> 45/717 and every pin that counts the gate corpus, each seen RED at its old value and set from a figure a run printed; the full mutation run exits 0 on the tree PR-3 ships.**

`commits: 8` is the measured `git rev-list --count` over the ledger base; only three are this plan's own work (`e910b85d9`, `59b10a6f2`, `9edccb0ea`). The other five are two merge commits (`7a507dccc`, `e8305c685`) and the three origin/main commits they brought in (`78b99a19d`, `5bd3eb071`, `9194cbb16`).

## Commits

- `e910b85d9` Task 1 (tracer): mutation-side floors and pins (mutation-floors.mjs, mutation-runner-floors, mutation-annotation-parser, lint-sql-gates, gate-family-meta)
- `59b10a6f2` Task 2: ci.yml sql-tests SENTINEL_FLOOR / ARMS_FLOOR with the derivation row, drift-check-scripts pin
- `9edccb0ea` Task 2 follow-up: lineage paragraph in docs/sql-gate-lineage.md, lane-time mean in the floor comments and the synthetic fixture corrected to the cited exit-0 run

## Base

- Step 0: `git fetch -q origin && git merge --no-edit origin/main` merged `78b99a19d` (Phase 290 FXRATES, #1542) with no conflict (`7a507dccc`); it touches no migration, `supabase/tests`, mutation floor, ci.yml or census file (checked by `git diff --name-only b33911125 HEAD`). Near the end origin/main moved again to `9194cbb16` (two records commits, `.planning`, CHANGELOG, VERSION, package.json and DESIGN.md only); merged as `e8305c685`, no conflict, no census file touched, and the full vitest run below is on that merged tree.
- origin/main newest migration stamp: `20261220120000` (PR-1). PR-3's stamp `20261220150000` is above it.

## Task 1: RED at the old values (no edit yet), verbatim

On the first merged tree (`7a507dccc`), `npx vitest run src/__tests__/lint-sql-gates.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/gate-family-meta.test.ts` exited 1, `Tests  8 failed | 328 passed (336)`:

```
lint-sql-gates.test.ts > exits 0 over the real supabase/tests corpus with the allowlist applied
  AssertionError: expected 'lint-sql-gates: scanned 136 file(s); …' to match /scanned 135 file/
mutation-annotation-parser.test.ts > REAL CORPUS: no annotation that exists today rewrites an identity
  AssertionError: expected 1269 to be 1250
mutation-annotation-parser.test.ts > no `find` or `anchor` in the REAL corpus names the literal — rule 3b's needle half
  AssertionError: expected 1372 to be 1366
mutation-annotation-parser.test.ts > scanCorpus reports the measured annotated-of-total corpus ratio
  AssertionError: expected 136 to be 135
mutation-annotation-parser.test.ts > the FIVE classes sum to filesTotal — annotated + pending + unreachable + inert + lane-blocked
  AssertionError: expected 136 to be 135
mutation-runner-floors.test.ts > counts markers at line start only — the PARSER's count is STRICTLY below a naive substring count
  AssertionError: expected 1269 to be 1250
mutation-runner-floors.test.ts > FILES_FLOOR ratchet > matches the measured corpus exactly — drift in EITHER direction fails
  AssertionError: RATCHET STALE: 109 of 136 gate files are now annotated but FILES_FLOOR is still 108. Raise FILES_FLOOR in scripts/mutation-floors.mjs to 109.
mutation-runner-floors.test.ts > ARMS_FLOOR ratchet > equals the number of NON-WAIVED twins — the biting count the run measured
  AssertionError: The corpus declares 1269 twin(s) of which 0 are waivers, so a green run bites 1269. ARMS_FLOOR is 1250. Update the floor in scripts/mutation-floors.mjs from a MEASURED run, never from this number.
```

`gate-family-meta.test.ts` passed at the old values (nothing had moved yet). Its pin was seen RED by moving the floors without the keys: with the floors at 109/1269 and the two `KNOWN_THRESHOLD_SITES` keys put back to `FILES_FLOOR=108` / `ARMS_FLOOR=1250` (byte backup, restored with `cmp`) it failed `AssertionError: a threshold site not in KNOWN_THRESHOLD_SITES — a new floor appeared in the family ... expected [ …(2) ] to deeply equal []`, `Tests  1 failed | 20 passed (21)`. Restored, 21 passed.

## Task 1: measurement

Run 1 (`node scripts/mutation-runner/run.mjs`, merged tree, nothing edited, EXIT=0; every figure below). Run 2 (committed tree after the Task 2 commit, no file edited during it, EXIT=0) printed the same figures except the lane-time mean:

```
scope: FULL 109/109 annotated files
scope-reason: no derivation reason supplied (a direct invocation)
lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 4 for this run's 109 target file(s); lanes within a file run in order)
coverage: files 109/136
arms: 1269/1269/0   (executed/annotated/waived)
biting: 1269   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1269   (arm lanes actually spawned — tallied inside runLane, independent of the 1269 the verdict loop counted; plus 109 baseline / 109 restore leg(s))
  file test_authenticated_dollar_columns_revoke.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19
  (run 1 also: test_anon_dollar_columns_revoke.sql 10/10/10/0/10, test_strategies_anon_grants.sql 8/9/9/0/9, test_strategy_analytics_anon_grants.sql 7/7/7/0/7)
per-arm lane time: mean 1.7s over 1269 arm run(s)    (run 1)   /   mean 1.9s over 1269 arm run(s)   (run 2, the cited one)
✅ No defects. Every annotated arm bit its own arm first.
```

No restore-leg flake this time (the one plan 04 saw in `test_cron_runs_rls.sql` did not recur in either run). Other readings: `node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 136 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` `node scripts/mutation-runner/run.mjs --parse-only`: `coverage: files 109/136`.

## Task 1: values set (each equals a printed or failing-assertion figure)

| Pin | Old | New | Source |
|---|---|---|---|
| `FILES_FLOOR` | 108 | 109 | `coverage: files 109/136`, RATCHET STALE message |
| `ARMS_FLOOR` | 1250 | 1269 | `arms: 1269/1269/0`, `biting: 1269` |
| `WAIVED_CEILING` | 0 | 0 | unchanged (`export const WAIVED_CEILING = 0;`) |
| `totalAnchored` (runner-floors) | 1250 | 1269 | failing assertion |
| `armsSeen` (parser) | 1250 | 1269 | failing assertion |
| `stepsSeen`, `needles.length` (parser) | 1366 | 1372 | failing assertion (`expected 1372 to be 1366`); the +6 split across the four files is not separately measured |
| `filesTotal` (parser, two sites) | 135 | 136 | failing assertion |
| `filesAnnotated`, `annotatedFiles` length (parser) | 108 | 109 | `coverage: files 109/136` |
| by-name annotated list | | + `test_authenticated_dollar_columns_revoke.sql` | after `test_auth_user_has_password.sql` |
| lint `scanned N file` | 135 | 136 | failing assertion |
| `KNOWN_THRESHOLD_SITES` keys | 108 / 1250 | 109 / 1269 | seen RED above |
| synthetic FULL and SUBSET logs in runner-floors | 108/135/1250, derived 1249/1251, rows 109 vs 108, mean 1.8s | 109/136/1269, derived 1268/1270, rows 110 vs 109, mean 1.9s, plus the new per-file row | the run's own lines |

Four suites after the move: `Test Files 4 passed (4)`, `Tests 336 passed (336)`.

## Task 2: sql-tests floors

RED at the old values: `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/drift-check-scripts.test.ts` failed `Tests  2 failed | 1033 passed (1035)`:

```
AssertionError: expected 45 to be 44 // Object.is equality
AssertionError: the set of files declaring an 'ALL N ARMS EXECUTED' sentinel no longer matches ci.yml's derivation table. ...: expected [ …(45) ] to deeply equal [ …(44) ]
```

The new file's sentinel (`grep -a -o -m1 'ALL [0-9]* ARMS EXECUTED'`): `ALL 19 ARMS EXECUTED`.

Set in `ci.yml` (`sql-tests` step): `SENTINEL_FLOOR=45` (was 44), `ARMS_FLOOR=717` (was 698, the sum line gained `+ 19`), a dated "Re-measured 2026-12-20" paragraph and the row `test_authenticated_dollar_columns_revoke.sql 19` in the derivation table. The `drift-check-scripts.test.ts` pin (test title and both `grep -ac` literals) moved to `SENTINEL_FLOOR=45` / `ARMS_FLOOR=717` with a CURRENCY comment; seen RED with ci.yml moved and the pin not: `AssertionError: expected 1 to be +0`, `Tests  1 failed | 1001 passed (1002)`. After the move: `Test Files 3 passed (3)`, `Tests 1056 passed (1056)` (contract, drift-check-scripts, gate-family-meta). The three rewritten 285.1 gates kept their sentinel counts (plan 15: 7, 10, 9), so no other row moved. `docs/sql-gate-lineage.md` gained the dated 2026-12-20 PR-3 paragraph (gate, migration, 19 arms, the three rewrites, the cited run's figures, ending that it is history and not a live constant). Both greps pass.

## Task 3: pre-open checks (tails)

- Wider set (plan 04's list plus the two reader censuses): `Test Files  22 passed (22)`, `Tests  1125 passed (1125)`.
- Full `npx vitest run` on the final merged tree (`e8305c685`): `Test Files  1345 passed | 20 skipped (1365)`, `Tests  29583 passed | 335 skipped (29918)`, exit 0. The 20 skipped files and 335 skipped tests are pre-existing skips (gated suites that need a live database or credentials); none was added by this plan. Not itemised here.
- `node scripts/lint-app-guc.mjs --self-test`: `lint-app-guc self-test OK: 4 finding kinds, red+green each (11 red, 2 green fixtures; 2 kind(s) vitest-covered by declaration).`; `app-guc: findings 0`.
- `lint-sql-gates: scanned 136 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`
- `lint-migration-data-dependence: corpus 364 migration(s), 448 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`
- `lint-migration-role-switch: corpus 364 migration(s), 217 GRANT statement(s), 23 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).`
- `npm run schema:functions:check` exit 0: `DRIFT-05 gate (a): baseline 153 name(s) vs migration-replay 153 name(s) — agree, with 0 ratcheted disagreement(s) carried.`
- `baseline-content-drift: findings 0`
- `npm run typecheck` exit 0; `npm run lint` exit 0 (last line `[check-demo-credential-digests] OK — 13912 tracked files, 303214423 bytes scanned against 4 digest rows; 0 matches.`).
- PR-3-only diff check (the plan's own command, run at origin/main `9194cbb16`): no file outside the allow-list. The 15 non-`.planning` files in `git diff --name-only origin/main...HEAD` are `ci.yml`, `docs/sql-gate-lineage.md`, `scripts/mutation-floors.mjs`, the five census tests, `src/lib/authenticated-dollar-live-probe.test.ts`, the migration, the rollback and the four gate files. No reader, no `src/app`, `src/components`.
- Newest-stamp check: `origin/main newest=20261220120000 pr-3=20261220150000`, PR-3 is above.
- PROD ACL re-read: NOT done by this executor. No Supabase MCP tool is available to it (same as plans 01 and 04) and PROD reads belong to the orchestrator through the MCP. The orchestrator must run it (marker query first) before PR-3 opens; see the block below.

## Ready to open (PR-3)

- **PR-2 READY reference:** `297-12-SUMMARY.md`, PR-2 (#1546) merge SHA `0b67834adc955717a7ff17b9f0ae9856a95e6539`, `sha=0b67834adc955717a7ff17b9f0ae9856a95e6539 vercel-production-deployment=1 vercel-commit-status=success`, no Sentry dollar-read failure since the deploy. It is an ancestor of this branch.
- **Stamp:** `20261220150000`. PROD ledger tip last read by the orchestrator (297-13-SUMMARY, 2026-12-20): `20261220120000`, 363 rows (to be re-read). origin/main's newest stamp at `9194cbb16`: `20261220120000`. PR-3 is above both. Highest stamp on any ref at plan 13: `20261220120000`.
- **PROD ACL reading: pending, orchestrator.** One query through the Supabase MCP, marker query first (`shobj_description` must name PRODUCTION): `has_table_privilege('authenticated', ..., 'SELECT')` for `public.strategies` and `public.strategy_analytics` (expected t,t), the count of `authenticated` column-level SELECT grants on each (0,0 on 2026-12-20; the migration derives its re-grant from the current set, so a non-zero count does not stop the plan), whether PUBLIC holds any SELECT on either table (expected none; a PUBLIC grant would keep the four readable after the revoke and stops the plan), and the ledger tip (must stay below `20261220150000`). A missing table-level grant, a PUBLIC SELECT grant or a tip at or above the stamp stops the plan.
- **PR-3 files (non-planning):** `supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql`, `supabase/migrations/down/20261220150000-rollback.sql`, `supabase/tests/test_authenticated_dollar_columns_revoke.sql`, `supabase/tests/test_anon_dollar_columns_revoke.sql`, `supabase/tests/test_strategies_anon_grants.sql`, `supabase/tests/test_strategy_analytics_anon_grants.sql`, `src/lib/authenticated-dollar-live-probe.test.ts`, `scripts/mutation-floors.mjs`, `src/__tests__/{mutation-runner-floors,mutation-annotation-parser,lint-sql-gates,gate-family-meta,drift-check-scripts}.test.ts`, `.github/workflows/ci.yml`, `docs/sql-gate-lineage.md`. CHANGELOG, VERSION, package.json and TODOS.md are the ship's.
- **Text the ship's CHANGELOG must carry:** a signed-in user who is neither owner nor approved allocator can no longer read `strategies.aum`, `strategy_analytics.trade_metrics`, `volume_metrics` or `exposure_metrics` (table-level SELECT revoked from `authenticated` on both tables, column grants re-issued without those four); the owner and approved allocator read them through `read_strategy_dollar_figures`; a column added to `strategies` or `strategy_analytics` from now on must be granted to `authenticated` in the migration that adds it or it is unreadable to every signed-in user, and the PR-3 gate's sweep fails until it is; the manual rollback is `supabase/migrations/down/20261220150000-rollback.sql`. Three 285.1 gates were rewritten to the column-level shape (K1, the two KEEP 1 arms), arm counts unchanged. Census moves: `FILES_FLOOR` 108 -> 109, `ARMS_FLOOR` 1250 -> 1269, sql-tests `SENTINEL_FLOOR` 44 -> 45 / `ARMS_FLOOR` 698 -> 717, `WAIVED_CEILING` stays 0. The ship deletes `[285.1-AUTHENTICATED-DOLLAR-READ]` from `TODOS.md` and names it in the CHANGELOG; `[285.1-CENSUS-ALIAS-BLOB]` was deleted by PR-2's ship.
- **Handback notes:** the admin match queue question was resolved by the founder ruling (CONTEXT § Known limits, service-role read untouched). Phase 299 CSVBOOK must read `aum` through the gated function or a service-role compose, and any phase adding a column to either table must grant it to `authenticated`.
- **`e2e-seeded` on PR-3's head is merge-blocking.** It replays the real migration and drives the signed-in flows. A signed-in failure there is a reader PR-2 missed and is fixed by a readers-shaped PR that ships and is READY first, never inside PR-3.
- **Orchestrator next:** migration-reviewer and rls-policy-auditor over the migration, the rollback, the new gate and the three rewrites, plus the phase code review; then re-pick the stamp against origin/main and PROD before the single CI run. Any fix means re-running the verifies of plans 13 to 15 and 16, and re-measuring if an arm count moves.

## Deviations from Plan

**1. [Observation] Two origin/main merges, not one.** The plan's Step 0 merge was done first; origin/main moved a second time (two records commits, no code, test or floor) before the final checks, so it was merged too and the full vitest run is on that tree. The mutation runs were taken on the earlier merged tree; the later merge touched no mutation input.

**2. [Observation] The PROD ACL re-read was not done.** Same constraint as plans 01 and 04: the executor has no Supabase MCP tool. Recorded as pending in the ready-to-open block rather than shipped unchecked.

**3. [Observation] `commits: 8` includes merged origin/main commits.** See the Commits note; only three commits are this plan's work.

**4. Task 2 split into two commits.** The lineage paragraph cites the exit-0 run on the committed tree, and the runner's dirty-checkout guard forbids editing during a run, so the ci.yml move was committed, run 2 taken, and the lineage written after (same as plan 04). The same follow-up corrected the lane-time mean from run 1's 1.7s to the cited run 2's 1.9s.

## Known Stubs

None.

## Threat Flags

None. Test, CI-config and doc files only; no endpoint, auth path or schema change.

## Cleanup

No Docker and no local stack were used (the mutation runner boots its own throwaway PostgreSQL clusters): `docker ps -q` empty, no `mutation-runner` or pg-lane process running afterwards, no mktemp workdir created; scratch logs are in the session scratchpad. A Homebrew `postgresql@16` server process on the machine pre-dates this plan and is not ours. STATE.md, ROADMAP.md, TODOS.md, CHANGELOG, VERSION untouched. No PROD or TEST access. No push, no PR.

## Self-Check: PASSED

- Commits `e910b85d9`, `59b10a6f2`, `9edccb0ea`, `e8305c685`: ancestors of HEAD.
- `scripts/mutation-floors.mjs` carries `FILES_FLOOR = 109`, `ARMS_FLOOR = 1269`, `WAIVED_CEILING = 0` and dated 297 PR-3 comments naming `test_authenticated_dollar_columns_revoke`.
- `.github/workflows/ci.yml` carries `SENTINEL_FLOOR=45` and `ARMS_FLOOR=717` and names `test_authenticated_dollar_columns_revoke`; `docs/sql-gate-lineage.md` names `test_authenticated_dollar_columns_revoke.sql`.

PROD-ACL-READING-PRE-PR3 (orchestrator, MCP, marker answered PRODUCTION, 2026-12-20): auth_table_select=t,t auth_column_select_grants=0,0 public_select=0 ledger_tip=20261220120000; table grants from the table owner; no view, policy or invoker function on PROD reads the four columns (positive control matched the two SECDEF functions).
REVIEW: migration-reviewer clean
REVIEW: rls-policy-auditor clean
PR-3: #1551
