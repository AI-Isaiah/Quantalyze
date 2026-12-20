---
phase: 297-dollarread
plan: 14
subsystem: database
tags: [supabase, postgres, grants, sql-gate, mutation-runner, rollback, pr-3]
requires: ["297-13"]
provides:
  - "supabase/tests/test_authenticated_dollar_columns_revoke.sql: the PR-3 gate, 19 arms, every one biting on the pg-lane, green on the local stack, with the AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS arrays"
  - "supabase/migrations/down/20261220150000-rollback.sql: the manual rollback, proven against the gate"
  - "measured arm count for plan 16's census moves: 19 executed / 19 annotated / 0 waived / 19 biting, one new annotated file"
affects: [297-15, 297-16]
tech-stack:
  added: []
  patterns: ["default-deny column sweep with per-table exemption arrays and exemption-integrity arms on both tables", "state-in-handler probe helper (pg_temp) for refusal arms", "edit-twin needles spelled with JSON unicode escapes so the needle does not match its own annotation"]
key-files:
  created:
    - supabase/tests/test_authenticated_dollar_columns_revoke.sql
    - supabase/migrations/down/20261220150000-rollback.sql
  modified: []
key-decisions:
  - "Stamp 20261220150000 everywhere the plan writes 20261222120000 (orchestrator fact, reason in 297-13-SUMMARY)."
  - "The rollback clears authenticated's column-level SELECT (a table-level REVOKE) before re-granting the table-level SELECT, so the tables end in exactly the pre-migration shape, and its verify block asserts no column-level SELECT residue."
status: complete
completed: 2026-12-20
commits: 3
plan_head_before: a2b2a5af6c97847853d745978b3886527321dea1
plan_head_after: fbf9fdf9b05988bcf0e23e72ff7bff6a58851fd1
actuals:
  tokens: 26000
  tasks: 3
  commits: 3
---

# Phase 297 Plan 14: PR-3 part 2, the SQL gate and the manual rollback Summary

**A 19-arm SQL gate that holds both sides of ROADMAP SC-2 and the ADD-COLUMN guard (a later column nobody granted to `authenticated` goes RED), every arm shown biting on the pg-lane and green on a real local Supabase stack, plus a manual rollback proven to turn that gate RED at CA-AUM and back to green on re-apply.**

`commits: 3` counts the three code commits (`ed700e70c` tracer, `03e3faeb1` sweep/keep/path arms, `fbf9fdf9b` rollback); `plan_head_after` names the last of them and the commit that carries this SUMMARY follows it.

## Task 1 (tracer): frame, catalogue arms, seed, refusal arms

Gate frame: header (class-level why, per-arm meaning, arm-order rule, supautils rule, `max_capacity` and `avg_daily_turnover` out of scope, K1 pointer), one `RED-UNDER-SETUP` line (13 entries, plan 13's measured list, the PR-3 migration last), `BEGIN; DO $$ ... $$; ROLLBACK;`, house failure form `TEST FAILED (<arm>): ...`. Three `pg_temp` helpers (`adr_user`, `adr_probe`, `adr_read`); their handlers only record state (lint R1).

Arms of this task: CA-AUM, CA-TRADE, CA-VOLUME, CA-EXPOSURE, CA-TABLE, SEED, BA-AUM, BA-TRADE, BA-VOLUME, BA-EXPOSURE. Measured at the end of the task (10 arms, first run, no defect):

```
arms: 10/10/0   (executed/annotated/waived)
biting: 10   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 10   (arm lanes actually spawned ...; plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

Lint: `lint-sql-gates: scanned 136 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

Local stack (`bash scripts/local-stack/run.sh up`: `[local-stack] replayed 20261220150000_authenticated_dollar_columns_revoke.sql (ledger row written)`), psql with `ON_ERROR_STOP=1`, exit 0:
`NOTICE:  ALL 10 ARMS EXECUTED (CA-AUM, CA-TRADE, CA-VOLUME, CA-EXPOSURE, CA-TABLE, SEED, BA-AUM, BA-TRADE, BA-VOLUME, BA-EXPOSURE): ...`

Acceptance: `grep -an '^-- RED-UNDER-SETUP'` prints exactly one line, ending with the PR-3 migration path.

## Task 2: sweep, exemption, keep and gated-path arms

Appended SW-SETUP, SW-STRATEGIES, SW-ANALYTICS, EX-EXISTS, EX-DENIED, KEEP-WRITE, SVC, OWNER-PATH, ALLOC-PATH, the two exemption arrays (strategies: `aum`; strategy_analytics: `trade_metrics`, `volume_metrics`, `exposure_metrics`, each with its reason on its own comment line) and the updated sentinel. Measured on the pg-lane (final file):

```
arms: 19/19/0   (executed/annotated/waived)
biting: 19   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 19   (arm lanes actually spawned ...; plus 1 baseline / 1 restore leg(s))
file test_authenticated_dollar_columns_revoke.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19
No defects in the narrowed scope.
```

Local stack, exit 0: `NOTICE:  ALL 19 ARMS EXECUTED (CA-AUM, ..., OWNER-PATH, ALLOC-PATH): ...`. `lint-sql-gates` again 0 findings. `grep -anE 'REVOKE (ALL|EXECUTE)[^"]*read_strategy_dollar_figures'` on the gate prints nothing.

### Every arm's twin (each shown `RED (identity ok)`, i.e. the first `TEST FAILED (...)` named its own arm)

| Arm | Twin kind | Mutation | occurrences | neuter |
|---|---|---|---|---|
| CA-AUM | sql | `GRANT SELECT (aum) ON public.strategies TO authenticated` | n/a | none |
| CA-TRADE | sql | `GRANT SELECT (trade_metrics) ... TO authenticated` | n/a | none |
| CA-VOLUME | sql | `GRANT SELECT (volume_metrics) ... TO authenticated` | n/a | none |
| CA-EXPOSURE | sql | `GRANT SELECT (exposure_metrics) ... TO authenticated` | n/a | none |
| CA-TABLE | sql | `GRANT SELECT ON public.strategies TO authenticated` | n/a | CA-AUM |
| SEED | edit (this gate) | seed variable `1250000.5` becomes `NULL` | 1 | none |
| BA-AUM | sql | `GRANT SELECT (aum) ON public.strategies TO authenticated` | n/a | CA-AUM |
| BA-TRADE | sql | `GRANT SELECT (trade_metrics) ...` | n/a | CA-TRADE |
| BA-VOLUME | sql | `GRANT SELECT (volume_metrics) ...` | n/a | CA-VOLUME |
| BA-EXPOSURE | sql | `GRANT SELECT (exposure_metrics) ...` | n/a | CA-EXPOSURE |
| SW-SETUP | edit (this gate) | candidate query's `attrelid = ANY (ARRAY[v_strategies, v_analytics])` becomes an empty regclass array | 1 | none |
| SW-STRATEGIES | sql | `REVOKE SELECT (name) ON public.strategies FROM authenticated` | n/a | none |
| SW-ANALYTICS | sql | `REVOKE SELECT (computation_status) ON public.strategy_analytics FROM authenticated` | n/a | none |
| EX-EXISTS | edit (this gate) | strategies array gains `'no_such_column'` | 1 | none |
| EX-DENIED | edit (this gate) | strategies array gains `'name'` | 1 | none |
| KEEP-WRITE | sql | `REVOKE UPDATE ON public.strategies FROM authenticated` | n/a | none |
| SVC | sql | `REVOKE SELECT ON public.strategy_analytics FROM service_role` | n/a | none |
| OWNER-PATH | edit (PR-1 migration body) | `s.user_id = auth.uid()` becomes `false` | 1 | none |
| ALLOC-PATH | edit (PR-1 migration body) | allocator branch `p.role = 'allocator' AND p.allocator_status = 'verified'` gets `verified_never` | 1 | none |

Neuters used: CA-AUM (CA-TABLE, BA-AUM), CA-TRADE (BA-TRADE), CA-VOLUME (BA-VOLUME), CA-EXPOSURE (BA-EXPOSURE). No twin revokes EXECUTE from a role the gate calls as; the path twins edit the PR-1 body. `WAIVED_CEILING` untouched (0 waived, no waivers).

**For plan 16 (census):** one new annotated gate file, `arms: 19/19/0`, `biting: 19`, `lane-invocations: 19` for this file alone. This plan moved no census floor and touched no file outside its two.

## Task 3: the rollback, proven on the local stack

`supabase/migrations/down/20261220150000-rollback.sql`: header (manual, off the auto-apply path; marker query first; ledger row left in place; the reopening warning; do not apply PR-1's rollback while this migration is live; PROD pre-migration shape read by the orchestrator via MCP on 2026-12-20, class level only), `BEGIN; SET LOCAL lock_timeout = '5s';`, `REVOKE SELECT ON TABLE` then `GRANT SELECT ON TABLE` on both tables, a verify block raising `rollback 20261220150000 failed: ...`, `COMMIT;`.

Re-grant shape, from the orchestrator's PROD reading (table-level SELECT held by `authenticated` on both tables, granted by `postgres`; no PUBLIC SELECT; no column-level SELECT for `authenticated`): the REVOKE first clears the migration's derived column grants (a table-level REVOKE removes the same grantor's column-level grants too), then the table-level GRANT restores the pre-migration shape; the verify block asserts both table-level grants, all four columns readable, and no leftover column-level SELECT for `authenticated` (`aclexplode(attacl)`).

Proof (one command, lane up from Task 1): gate green; rollback applied (`BEGIN SET REVOKE REVOKE GRANT GRANT DO COMMIT`); gate then failed with

```
ERROR:  TEST FAILED (CA-AUM): authenticated can SELECT public.strategies.aum. The column is a dollar-valued strategy figure, row-l...
```

then the migration file re-applied and the gate printed `NOTICE:  ALL 19 ARMS EXECUTED (CA-AUM, CA-TRADE, C...` again.

`npm run schema:functions:check`: `SQL function snapshot is current (153 functions).` and `DRIFT-05 gate (a): baseline 153 name(s) vs migration-replay 153 name(s) — agree, with 0 ratcheted disagreement(s) carried.` (the rollback is invisible to it, as planned).

Teardown: `bash scripts/local-stack/run.sh down` then `--assert-teardown` exit 0, `SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`; `docker ps` lists 0 containers. The pg-lane runs removed their own workdirs; the two scratch logs this plan wrote were deleted.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] SW-ANALYTICS twin revokes `computation_status`, not `computed_at`**
- **Found during:** Task 2 design (confirmed by reading the arm order).
- **Issue:** the plan names `REVOKE SELECT (computed_at) ON public.strategy_analytics FROM authenticated` as the SW-ANALYTICS twin, but BA-TRADE, BA-VOLUME and BA-EXPOSURE (which run earlier) read `strategy_id, computed_at` as their neighbour columns, so that twin would trip BA-TRADE first and SW-ANALYTICS would never be the first arm to raise.
- **Fix:** the twin revokes `computation_status`, a column present on the pg-lane's stand-in and in PROD's catalogue and not read by any earlier arm. Measured `RED (identity ok)`.
- **Files modified:** `supabase/tests/test_authenticated_dollar_columns_revoke.sql`.
- **Commit:** `03e3faeb1`.

**2. [Rule 1 - Bug] edit-twin needles that matched their own annotation**
- **Found during:** Task 1 (SEED) and Task 2 (SW-SETUP), the second one seen as `MEASURE_FAIL ... occurs 2x ... annotation claims 1x`.
- **Issue:** a needle quoted in the `RED-UNDER-M` JSON also appears in the annotation line itself, so the runner counted 2 occurrences.
- **Fix:** the needles spell one character as a JSON unicode escape (`.`, `[`), which the runner decodes, so each needle occurs once in the file (the same device the existing gates use).
- **Commits:** `ed700e70c`, `03e3faeb1`.

**3. Stamp.** `20261220150000` is used wherever the plan writes `20261222120000` (orchestrator-directed; reason recorded in `297-13-SUMMARY.md`).

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None: a SQL test file and a manual rollback script that only reverses a grant; no new endpoint, auth path or file access.

## Self-Check: PASSED

- `supabase/tests/test_authenticated_dollar_columns_revoke.sql`: FOUND
- `supabase/migrations/down/20261220150000-rollback.sql`: FOUND
- commits `ed700e70c`, `03e3faeb1`, `fbf9fdf9b`: ancestors of HEAD
