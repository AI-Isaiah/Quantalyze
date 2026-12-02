---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
plan: 02
subsystem: database
tags: [sql-gates, mutation-runner, rls, column-grants, rollback, pg-lane]
requires: []
provides:
  - "GRANT 5a / 5b: every HIDDEN_COLUMN_EXEMPTIONS entry exists and is denied to anon"
  - "provenance gate arms 1b 2b 3b 4b 7 7b 8 8b 9 9b on a 29-entry setup chain with the real stamp trigger"
  - "counted, access-revoked backup in down/20261010130000-rollback.sql"
  - "ARMS_FLOOR 1128 -> 1140 with every census pin moved in the same commits"
affects: [248-05, 248-03]
tech-stack:
  added: []
  patterns: ["role-switch denial probes narrowed to insufficient_privilege, assertions after RESET ROLE", "scratch-lane --post-apply neuters to prove twinless vacuity guards"]
key-files:
  created: []
  modified:
    - supabase/tests/test_strategies_anon_grants.sql
    - supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql
    - supabase/migrations/down/20261010130000-rollback.sql
    - scripts/mutation-floors.mjs
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/gate-family-meta.test.ts
    - docs/sql-gate-lineage.md
decisions:
  - "Arms 9 and 9b run on the REAL stamp trigger via the 29-entry setup chain (orchestrator ruling); cost measured, not assumed."
  - "A 9-WROTE row-count vacuity guard was added inside arm 9 (precedent: 5-WROTE); it adds no judged arm."
  - "No applied migration edited; only the manual down/ rollback."
metrics:
  duration: "~50 min"
  completed: 2026-12-01
status: complete
commits: 3
plan_head_before: a4cfd6c5816bc1edb25858e3984c1bb356f32c9f
plan_head_after: 6fa6905050d468f5d82ab370d4fa0308ea33841f
actuals:
  tokens: 11700
  tasks: 3
  commits: 3
---

# Phase 248 Plan 02: SQLG-02 and SQLG-03 gate arms, rollback backup, census Summary

GRANT 5a/5b close the unenforced hidden-column exemptions, ten new biting arms (plus vacuity sub-arms) close the provenance gate's residuals on the real stamp trigger, the manual rollback now copies and counts the provenance values into a revoked backup table before any DROP, and ARMS_FLOOR moved 1128 -> 1140 by measurement.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 8ee1f39b8 | test(248-02): GRANT 5a and 5b assert every hidden-column exemption exists and is denied to anon |
| 2 | 9726b83ff | test(248-02): provenance gate twins for series_provenance, the CHECK definition, read and write denial, and the stamp-trigger states |
| 3 | 6fa690505 | fix(248-02): the provenance rollback takes a counted, access-revoked backup before dropping the columns |

`plan_head_before` a4cfd6c58, `git rev-list --count` over the range = 3.

## Census, read off the tools

N0 (pre-change `--parse-only`): `coverage: files 102/129`, `arms: 0/1128/0`.

| Pin | HEAD | after Task 1 | final |
|-----|------|--------------|-------|
| `--parse-only` annotated | 1128 | 1130 | 1140 |
| `ARMS_FLOOR` (by symbol) | 1128 | 1130 | 1140 |
| parser `armsSeen` | 1128 | 1130 | 1140 |
| parser `stepsSeen` / `needles.length` | 1267 | 1269 | 1277 |
| floors test `totalAnchored` | 1128 | 1130 | 1140 |
| gate-family-meta registry key | `ARMS_FLOOR=1128` | `=1130` | `=1140` |
| anon grants per-file row | sections 7 / judged 7 | 8 / 9 | `sections 8 / judged 9 / annotated 9 / waived 0 / biting 9` |
| provenance per-file row | sections 7 / judged 7 | unchanged | `sections 10 / judged 17 / annotated 17 / waived 0 / biting 17` |

`FILES_FLOOR` stays 102, `WAIVED_CEILING` stays 0 (read by symbol: `1140 102 0`). The shipped tree carries ONE dated phase entry per site (`1128 -> 1140`), rewritten from Task 1's `1128 -> 1130`. Steps: +10 `edit` steps (GRANT 5a 1, GRANT 5b 1, 1b 3, 2b 2, 3b 2, 4b 1); the six `sql` twins (7, 7b, 8, 8b, 9, 9b) add none.

Census tests, final tree: `mutation-annotation-parser`, `mutation-runner-floors`, `gate-family-meta`, `lint-sql-gates` -> `Test Files 4 passed (4)`, `Tests 336 passed (336)` (same result after Task 1 and Task 2).

## PROOF-01 reading 1: GRANT gate, `--file` run (Task 1, unreachable-list line elided)

```
mutation-runner: scope supabase/tests
scope: DIAGNOSTIC supabase/tests/test_strategies_anon_grants.sql
scope-reason: a narrowed DIAGNOSTIC run (--file/--arm)
  baseline  supabase/tests/test_strategies_anon_grants.sql — exit 0 (2.0s)
  arm GRANT 1                  exit   3  RED (identity ok)  (2.0s)
  arm GRANT 2                  exit   3  RED (identity ok)  (2.3s)
  arm GRANT 3                  exit   3  RED (identity ok)  (2.1s)
  arm GRANT 4                  exit   3  RED (identity ok)  (1.9s)
  arm GRANT 5a                 exit   3  RED (identity ok)  (1.9s)
  arm GRANT 5b                 exit   3  RED (identity ok)  (1.9s)
  arm WRITE 1                  exit   3  RED (identity ok)  (2.3s)
  arm WRITE 2                  exit   3  RED (identity ok)  (2.3s)
  arm KEEP 1                   exit   3  RED (identity ok)  (1.9s)
  restore   supabase/tests/test_strategies_anon_grants.sql — exit 0 (1.6s)

coverage: files 102/129
lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
  pending: 0 idiom file(s) without RED-UNDER — 
arms: 9/9/0   (executed/annotated/waived)
biting: 9   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 9   (arm lanes actually spawned — tallied inside runLane, independent of the 9 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
  file test_strategies_anon_grants.sql: sections 8 / judged 9 / annotated 9 / waived 0 / biting 9
per-arm lane time: mean 2.1s over 9 arm run(s)

⚠️ NARROWED DIAGNOSTIC RUN (--file/--arm): coverage floors NOT enforced.
   This mode never exits 0, so it can never be mistaken for a passing gate.

No defects in the narrowed scope.
```

Exit 2 (diagnostic by design). The exit-0 one-file `--subset-from` run printed `arms: 9/9/0`, `✅ No defects in the SUBSET`.

## PROOF-01 reading 2: provenance gate, `--file` run (Task 2, unreachable-list line elided)

```
mutation-runner: scope supabase/tests
scope: DIAGNOSTIC supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql
scope-reason: a narrowed DIAGNOSTIC run (--file/--arm)
  baseline  supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql — exit 0 (2.7s)
  arm 0                        exit   3  RED (identity ok)  (2.6s)
  arm 1                        exit   3  RED (identity ok)  (2.5s)
  arm 1b                       exit   3  RED (identity ok)  (2.5s)
  arm 2                        exit   3  RED (identity ok)  (2.4s)
  arm 2b                       exit   3  RED (identity ok)  (2.5s)
  arm 3                        exit   3  RED (identity ok)  (2.6s)
  arm 3b                       exit   3  RED (identity ok)  (2.7s)
  arm 4                        exit   3  RED (identity ok)  (2.6s)
  arm 4b                       exit   3  RED (identity ok)  (2.6s)
  arm 5                        exit   3  RED (identity ok)  (2.7s)
  arm 6                        exit   3  RED (identity ok)  (3.2s)
  arm 7                        exit   3  RED (identity ok)  (3.0s)
  arm 7b                       exit   3  RED (identity ok)  (3.0s)
  arm 8                        exit   3  RED (identity ok)  (4.2s)
  arm 8b                       exit   3  RED (identity ok)  (3.5s)
  arm 9                        exit   3  RED (identity ok)  (3.9s)
  arm 9b                       exit   3  RED (identity ok)  (4.1s)
  restore   supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql — exit 0 (2.4s)

coverage: files 102/129
lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
  pending: 0 idiom file(s) without RED-UNDER — 
arms: 17/17/0   (executed/annotated/waived)
biting: 17   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 17   (arm lanes actually spawned — tallied inside runLane, independent of the 17 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
  file test_strategy_analytics_trade_fetch_provenance.sql: sections 10 / judged 17 / annotated 17 / waived 0 / biting 17
per-arm lane time: mean 3.0s over 17 arm run(s)

⚠️ NARROWED DIAGNOSTIC RUN (--file/--arm): coverage floors NOT enforced.
   This mode never exits 0, so it can never be mistaken for a passing gate.

No defects in the narrowed scope.
```

Exit 2 (diagnostic by design). The exit-0 one-file `--subset-from` run printed `arms: 17/17/0`, `biting: 17`, `lane-invocations: 17`, `per-arm lane time: mean 2.5s over 17 arm run(s)`, `✅ No defects in the SUBSET`.

**Per-arm lane time of the chained gate:** mean 3.0 s (`--file`), 2.5 s (`--subset-from`); the arms behind the role switches and the trigger seeds (8, 8b, 9, 9b) read 3.5 to 4.2 s. RESEARCH measured about 3.0 s against 1.9 s before the chain; confirmed.

## PROOF-01 reading 3: vacuity sub-arms 7-SETUP, 7-OWN, 9-SETUP seen RED once (scratch lane, `--post-apply`)

GREEN control (29-entry setup chain, gate untouched): `exit=0`, ends `BEGIN` / `DO` / `ROLLBACK`.

Neuter files live only in the scratchpad. First `TEST FAILED (` per run:

- G1 `neuter-7setup.sql` (BEFORE INSERT trigger setting `series_provenance := NULL` for the strategy named `sa-tfp-arm-7`): exit 3, `ERROR:  P0001: TEST FAILED (7-SETUP): the unpublished strategy_analytics row did not read back with both seeded values ...`
- G2 `neuter-7own.sql` (`CREATE POLICY zz_neuter_hide_own ON public.strategy_analytics AS RESTRICTIVE FOR SELECT TO authenticated USING (false);`): exit 3, `ERROR:  P0001: TEST FAILED (7-OWN): the owner read 0 row(s) of its own strategy_analytics row (trades_fetched_at=NULL, series_provenance=NULL), expected 1 row carrying both seeded values ...`
- G3 `neuter-9setup.sql` (BEFORE INSERT trigger setting `computing_started_at := now()` for `sa-tfp-arm-9a`): exit 3, `ERROR:  P0001: TEST FAILED (9-SETUP): 2 of the 3 seeded strategy_analytics rows read back as seeded ...`

Each guard's first failure is its own identity.

## PROOF-01 reading 4: rollback lane (Task 3)

Recipe in the scratchpad: seed (A both columns, B only trades_fetched_at, C neither), `cat rollback.sql assert.sql`, lane chain 01, 07, 02, 03, 10, rls_policies, provenance migration, `--post-apply seed.sql`.

GREEN (first run): exit 0, `NOTICE: Rollback 20261010130000: backed up 1 series_provenance value(s) and 2 trades_fetched_at value(s) to public.strategy_analytics_provenance_backup_20261010130000 before dropping them.`, `NOTICE: Rollback 20261010130000: both columns and the object CHECK are gone ...`, `NOTICE: rollback lane assert OK: backup has 2 rows, ACL closed, columns dropped.`

Byte backup `cp` to `rollback.sql.bak` (`cmp=0`), then one neuter at a time, each restored by `cp` and checked with `cmp`:

- B1, whole `CREATE TABLE ... AS ... ;` deleted: exit 3, `ERROR:  42P01: relation "public.strategy_analytics_provenance_backup_20261010130000" does not exist`; the verify block never ran. `cmp=0`.
- B2, `REVOKE ALL ...` line deleted: exit 3, `ERROR:  P0001: TEST FAILED (BACKUP-ACL): anon or authenticated can SELECT the backup table.` `cmp=0`.
- B3, CREATE's WHERE narrowed to `series_provenance IS NOT NULL`: exit 3, `ERROR:  P0001: Rollback 20261010130000 refused: the backup holds 1 series_provenance / 1 trades_fetched_at value(s) but the table holds 1 / 2. Nothing was dropped.` `cmp=0`.
- GREEN again after the restores: exit 0, same NOTICE (`backed up 1 series_provenance value(s) and 2 trades_fetched_at value(s)`), `rollback lane assert OK`.

## Whole-plan gate (Task 3 step 4)

`node scripts/mutation-runner/run.mjs --subset-from <both gates>` exit 0:

```
scope: SUBSET 2/102 annotated files: test_strategies_anon_grants.sql test_strategy_analytics_trade_fetch_provenance.sql
arms: 26/26/0   (executed/annotated/waived)
biting: 26   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 26   (arm lanes actually spawned — tallied inside runLane, independent of the 26 the verdict loop counted; plus 2 baseline / 2 restore leg(s))
per-arm lane time: mean 1.4s over 26 arm run(s)
✅ No defects in the SUBSET: every annotated arm of these 2 of 102 annotated files bit its own arm first. NOT full-corpus coverage.
```

Also: `lint-sql-gates self-test OK: 7 rules, red+green each.`; `lint-sql-gates ... 0 finding(s)`; `lint-app-guc self-test OK: 4 finding kinds` and `app-guc: findings 0`; `sql-gate-subset --self-test`: `SELF-TEST PASSED: 31/31 rows, 99/99 assertions`; `lint-migration-data-dependence: corpus 354 migration(s), 436 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.` `git diff --quiet HEAD -- supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql` exit 0 (the applied migration is untouched).

## Closed work

- SQLG-02: TODOS `170.6.1.1-GATE-HIDDEN-EXEMPTIONS-UNENFORCED` is closed by GRANT 5a and 5b.
- SQLG-03: TODOS `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]` items 1 to 5 are closed by arms 1b/2b/3b, 4b, 7/7b/8/8b, the rollback backup, and arms 9/9b.
- Plan 05 deletes both TODOS entries and repoints the two `analytics-service` citations to arms 9 and 9b. This plan did not touch TODOS.md.

## For plan 05

The PG17 baseline run of both gate files (local-stack lane) is still owed. Arm 4b's expected definition text is PostgreSQL's deparse, which was measured on the Homebrew pg-lane only (it passed there); RESEARCH A2 asks for the PG17 reading. Arms 7 to 9b also carry `INSERT INTO public.strategies ... status 'draft'` and a `computing_started_at` column assumption that the baseline must confirm.

## Deviations from Plan

None - plan executed as written. One addition inside the plan's design: arm 9 carries a `9-WROTE` row-count vacuity guard (precedent `5-WROTE`), and arm 9b folds its own row-count check into its named message; neither adds a judged arm (floors measured with them).

## Known Stubs

None.

## Threat Flags

None. T-248-05 to T-248-11 are mitigated as the plan assigned (GRANT 5a/5b twins; 7/7b behind 7-OWN; 8/8b; 9/9b on the real trigger; B2 for the backup ACL; B1 and B3 for the counted backup; floors moved by measurement).

## Self-Check: PASSED

- Commits 8ee1f39b8, 9726b83ff, 6fa690505 are ancestors of HEAD.
- Files modified exist; `git status` shows only untracked pre-existing planning files, `STATE.md` and `ROADMAP.md` were not touched by this plan.
