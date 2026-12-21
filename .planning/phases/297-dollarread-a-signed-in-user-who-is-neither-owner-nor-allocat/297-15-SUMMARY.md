---
phase: 297-dollarread
plan: 15
subsystem: database
tags: [supabase, postgres, sql-gate, mutation-runner, grants, pr-3]
requires: ["297-14"]
provides:
  - "supabase/tests/test_strategy_analytics_anon_grants.sql: KEEP 1 reads authenticated's column-level SELECT on computed_at; twin is a column revoke that bites only because PR-3's migration is last in RED-UNDER-SETUP"
  - "supabase/tests/test_anon_dollar_columns_revoke.sql: K1 carries the four service_role rows only"
  - "supabase/tests/test_strategies_anon_grants.sql: KEEP 1 pins per-role verbs (authenticated INSERT/UPDATE/DELETE, service_role four) plus the api_key_id column SELECT"
  - "measured arm counts per file for plan 16 (all unchanged: 7, 10, 9)"
affects: [297-16]
tech-stack:
  added: []
  patterns: ["a rewritten KEEP arm whose twin changes shape from a table revoke to a column revoke, proven to bite only on a lane carrying the grant migration (NO-RED without it, RED with it)"]
key-files:
  created: []
  modified:
    - supabase/tests/test_strategy_analytics_anon_grants.sql
    - supabase/tests/test_anon_dollar_columns_revoke.sql
    - supabase/tests/test_strategies_anon_grants.sql
key-decisions:
  - "Stamp 20261220150000 everywhere the plan writes 20261222120000 (orchestrator fact, reason in 297-13-SUMMARY)."
  - "K1's setup list also gets PR-3's migration last, although K1's twin (a service_role table revoke) does not depend on it: the plan says each of the three lists it last, and it keeps the lane the shape of the local stack."
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: ae011cf8c189f45c4b0d91beae20ebdd0d572b3f
plan_head_after: ca06fde03df6974f2011db05186feaecf754b731
actuals:
  tokens: 12000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 15: PR-3 part 3, the three 285.1 gate arms that assumed authenticated's table-level SELECT Summary

**K1 and the two KEEP 1 arms now describe the column-level grant shape PR-3 creates: each was RED on the migrated local stack before its edit, each is GREEN after, every arm of every file still bites on the pg-lane, and the whole `supabase/tests` corpus is clean (136 files, 0 fail) with PR-3's migration replayed.**

`commits: 2` counts the two code commits (`a5e967c59` analytics KEEP 1, `ca06fde03` K1 and strategies KEEP 1); `plan_head_after` names the last of them and the commit that carries this SUMMARY follows it.

## Task 1 (tracer): analytics KEEP 1

Lane up (`bash scripts/local-stack/run.sh up`, `[local-stack] replayed 20261220150000_authenticated_dollar_columns_revoke.sql (ledger row written)`).

RED before the edit (all three gates, same lane):

```
test_strategy_analytics_anon_grants.sql:231: TEST FAILED (KEEP 1): a role lost a table-level privilege it must keep on public.strategy_analytics (missing role/verb: authenticated/SELECT). ...
test_anon_dollar_columns_revoke.sql:323: TEST FAILED (K1): a role lost SELECT on a dollar-valued column it must keep (missing role/table.column: authenticated/strategies.aum, authenticated/strategy_analytics.exposure_metrics, authenticated/strategy_analytics.trade_metrics, authenticated/strategy_analytics.volume_metrics). ...
test_strategies_anon_grants.sql:271: TEST FAILED (KEEP 1): a role lost a privilege it must keep on public.strategies (missing role/verb: authenticated/SELECT; authenticated SELECT on api_key_id: t). ...
```

The edit: the `('authenticated', 'SELECT')` table-level row became `has_column_privilege('authenticated', v_rel, 'computed_at', 'SELECT')` (unioned into `v_missing` as `authenticated/SELECT(computed_at)`), service_role's four table verbs kept; the twin is now `REVOKE SELECT (computed_at) ON public.strategy_analytics FROM authenticated`, prose `RED-UNDER` updated; the migration is appended LAST to `RED-UNDER-SETUP` (the narrow lane needed no extra fixture, per 297-13-SUMMARY); the sentinel's KEEP 1 clause now says authenticated keeps column SELECT outside the hidden columns; count stays 7. The acceptance grep for the old no-op twin (`REVOKE SELECT ON public.strategy_analytics FROM authenticated` on a `RED-UNDER-M` line) is gone.

GREEN on the migrated local stack (the verify precondition `has_table_privilege('authenticated','public.strategy_analytics','SELECT') = f` held):

```
NOTICE:  ALL 7 ARMS EXECUTED (GRANT 1, GRANT 2, GRANT 3, GRANT 4, WRITE 1, WRITE 2, KEEP 1): ... and authenticated keeps column SELECT outside the hidden columns (computed_at) and service_role its four write-path privileges (KEEP 1).
```

Runner on the pg-lane (`node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategy_analytics_anon_grants.sql`):

```
  arm KEEP 1                   exit   3  RED (identity ok)  (1.0s)
arms: 7/7/0   (executed/annotated/waived)
biting: 7
lane-invocations: 7
file test_strategy_analytics_anon_grants.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7
No defects in the narrowed scope.
```

**The twin needs the migration (RESEARCH Pitfall 4, measured).** With the migration entry removed from the setup list (byte backup, `cp` back, `cmp` clean) the same arm reads `arm KEEP 1  exit 0  NO-RED` and `biting: 0`, a defect; with it listed last, `RED (identity ok)`. So the new twin is a column revoke that bites exactly because the lane carries PR-3's migration.

## Task 2: K1 and the strategies KEEP 1

- **K1** (`test_anon_dollar_columns_revoke.sql`): the four `('authenticated', ...)` rows deleted; the four `service_role` rows and the `REVOKE SELECT ON public.strategy_analytics FROM service_role` twin kept. Prose, failure text and the sentinel's K1 clause now say "service_role keeps all four (K1)"; a dated 297 comment (header and arm) says the authenticated reading went to `test_authenticated_dollar_columns_revoke.sql` as refusals. PR-3's migration is last in `RED-UNDER-SETUP`. Count stays 10. `grep -acE "\('authenticated', 'strateg" ...` prints `0`.
- **Strategies KEEP 1** (`test_strategies_anon_grants.sql`): the verb loop is per role: authenticated INSERT, UPDATE, DELETE; service_role SELECT, INSERT, UPDATE, DELETE. The `has_column_privilege('authenticated', v_rel, 'api_key_id', 'SELECT')` check and the `REVOKE UPDATE ON public.strategies FROM authenticated` twin are unchanged. Prose and notice updated; PR-3's migration last in `RED-UNDER-SETUP`. Count stays 9.

Both GREEN on the migrated local stack:

```
test_anon_dollar_columns_revoke.sql: NOTICE:  ALL 10 ARMS EXECUTED (C1, C2, C3, C4, B1, B2, K1, F3, F1, F2): ...
test_strategies_anon_grants.sql:     NOTICE:  strategies anon grants OK: ... authenticated keeps INSERT, UPDATE and DELETE and its api_key_id column SELECT while service_role keeps all four verbs (KEEP 1).
```

Runners (pg-lane), both with `No defects in the narrowed scope.`:

```
test_anon_dollar_columns_revoke.sql:  arms: 10/10/0  biting: 10  lane-invocations: 10   arm K1  exit 3  RED (identity ok)
test_strategies_anon_grants.sql:      arms: 9/9/0    biting: 9   lane-invocations: 9    arm KEEP 1  exit 3  RED (identity ok)
```

Lint: `lint-sql-gates: scanned 136 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

### Arm counts per file, before and after (for plan 16)

| File | executed / annotated / waived / biting before | after | `RED-UNDER-M` lines before / after |
|---|---|---|---|
| test_strategy_analytics_anon_grants.sql | 7 / 7 / 0 / 7 | 7 / 7 / 0 / 7 | 7 / 7 |
| test_anon_dollar_columns_revoke.sql | 10 / 10 / 0 / 10 | 10 / 10 / 0 / 10 | 10 / 10 |
| test_strategies_anon_grants.sql | 9 / 9 / 0 / 9 | 9 / 9 / 0 / 9 | 9 / 9 |

No arm-count change in any file: plan 15 moves no census. `ALL N ARMS EXECUTED` sentinel counts are unchanged (analytics 7, K1 file 10; the strategies gate has no count sentinel).

### Corpus with PR-3 replayed

```
sql-corpus: files=135 ... (plan 11 baseline)   ->   sql-corpus: files=136 pass=129 fail=0 whole-file-skip=0 lane-only=7
```

The 136th file is plan 14's `test_authenticated_dollar_columns_revoke.sql` (present in the run). `Baseline FAIL lines` from 297-11-SUMMARY is `none`, so `CORPUS_BEFORE` was an empty file; the verify-3 comparison printed no new FAIL file (`CORPUS_DIFF_OK`). The three files plan 11 saw fail under the simulated revoke now pass.

Teardown: `bash scripts/local-stack/run.sh down` printed `down complete`; `--assert-teardown` printed `SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`; `docker ps` lists 0 containers.

## Census tests already stale from plan 14 (not caused here; plan 16 owns them)

Running the vitest files that read these gates (`mutation-annotation-parser`, `mutation-runner-floors`, `gate-family-meta`, `lint-sql-gates`, `drift-check-scripts`, `ci-anti-skip-gate.contract`) gives 10 failures, all from plan 14's new file and none from this plan's edits (this plan changes no arm count): `lint-sql-gates` expects `scanned 135 file`, the annotation parser corpus ratios say 135 vs 136 and 1250 vs 1269 twins, `FILES_FLOOR` is 108 vs 109 annotated, `ARMS_FLOOR` is 1250 vs 1269, and the `ci.yml` anti-skip derivation table lacks `test_authenticated_dollar_columns_revoke.sql`. Plan 16 should move exactly those, from the measured plan 14 figures (19 arms, one new annotated file), with nothing added by plan 15.

## Deviations from Plan

None. The pre-revoke baseline had no FAIL lines, so the plan's "subset of the baseline" comparison reduced to "no FAIL at all", which holds. No further gate was routed here by plan 11 (it named exactly these three).

## Known Stubs

None.

## Threat Flags

None: test files only.

## Self-Check: PASSED

- `supabase/tests/test_strategy_analytics_anon_grants.sql`, `test_anon_dollar_columns_revoke.sql`, `test_strategies_anon_grants.sql`: FOUND, carry `20261220150000_authenticated_dollar_columns_revoke.sql` last in `RED-UNDER-SETUP`
- commits `a5e967c59` and `ca06fde03`: ancestors of HEAD
