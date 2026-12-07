---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 04
subsystem: ops_staleness_check delivery read (database half of ALRT-05)
tags: [ops-staleness-check, pg-net, delivery, observer-row, sql-gate, mutation-twins, alrt-05]
status: complete

requires:
  - phase: 242
    provides: the fourth ops_staleness_check body (two-origin allow-list, four-character blank-key trim) that this migration re-bases
provides:
  - "ops_staleness_check records the pg_net request ids it posts in its own observer row and reads the previous tick's outcome from net._http_response, without RAISE"
  - "observer row keys on every tick: posts, delivery_checked, delivery_failed, delivery_unknown, delivery_cause"
  - "lane model of net._http_response (fixture 34) and gate arms D1 to D8 with twins"
affects: [246-07, 246-09, 246-10, 246-11]

actuals:
  tokens: 19800
  tasks: 3
  commits: 2
plan_head_before: 719b90c8ab8c7366deab2fcf64b2c604fd76897c
plan_head_after: e6cce2811df453678e12ad799ed88f167cc87950

tech-stack:
  added: []
  patterns:
    - "delivery classification in one CTE statement: LEFT JOIN of the previous row's ids to a sub-select that names only id, status_code, timed_out, error_msg, created"
    - "one narrow handler (insufficient_privilege, undefined_table, invalid_schema_name) on the read only; a second handler (data_exception) on the retention-setting cast"

key-files:
  created:
    - supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql
  modified:
    - scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql
    - supabase/tests/test_ops_staleness_check.sql

key-decisions:
  - "Migration stamp 20261201120000, re-measured free on origin/main and this branch (newest on both: 20261201090000); no open PR touches supabase/migrations at that date."
  - "Re-base target re-measured: grep -alE over supabase/migrations on HEAD and on origin/main names 20261020120000 and 20261127130000 only; 20261127130000 (its fourth body) is the live definition and was not edited."
  - "delivery_checked counts delivered plus failed ids; pending (young, no row) and unknown (older than retention, no row) are not counted as checked."
  - "Classification is by row presence (contract (d)), not gated on the previous row's age: a young previous row with a 401 row is still a failure, a young one with no row is pending."

requirements-completed: [ALRT-05]

duration: 75min
completed: 2026-12-01
---

# Phase 246 Plan 04: ops_staleness_check reads its own delivery outcome Summary

`ops_staleness_check()` now records the pg_net request id of every post in its own observer row and, on the next tick, joins those ids to `net._http_response` and writes a named delivery outcome (`non_2xx`, `transport_error`, `no_response`, `check_unreadable`, or a clean read) into that tick's row, with no RAISE and without skipping the tick's own posts.

## Picked stamp and re-base target

- `<TS>` = `20261201120000`; file `supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql` (does not end `_ops_staleness_check.sql`; `ls supabase/migrations/*_ops_staleness_check.sql | wc -l` still prints 1).
- Re-base target, re-measured after `git fetch origin main` with `grep -alE "FUNCTION (public\.)?ops_staleness_check" supabase/migrations/*.sql` on HEAD and `git grep -alE` on origin/main: `20261020120000_ops_staleness_check.sql` and `20261127130000_cron_destinations_exact.sql`. No newer definition. The body is the fourth function of the 242 file byte for byte apart from the delta (diffed: 11 removed lines, all in the observer INSERT, the early-return comment and the rewritten DEL-COMMENT block).
- `20261127130000_cron_destinations_exact.sql` is byte-identical to the merge base (`git diff --quiet` exit 0).

## What changed

- **Fixture 34**: additive `CREATE TABLE IF NOT EXISTS net._http_response` with pg_net's real columns; the "deliberately NOT modelled" header sentence rewritten; the model-not-pg_net caveat and the never-applied-to-TEST-or-PROD paragraph kept. `net.http_post` and `net._lane_posts` untouched.
- **Migration**: one `CREATE OR REPLACE FUNCTION public.ops_staleness_check()`. New constants `c_inflight_grace` ('120 seconds') and `c_pgnet_ttl_default` ('6 hours'). New DELIVERY block before ARM 1 reads the immediately previous observer row (`ORDER BY completed_at DESC, id DESC LIMIT 1`, before this tick's INSERT), reads `pg_net.ttl` in a `data_exception` handler with the default as fallback, and classifies every recorded id in one statement. The observer INSERT now `RETURNING id INTO v_obs_id`, carries the five delivery keys on every row, sets status `error` when any cause (the delivery cause included) is non-null, and adds `delivery=<cause or ok>` to the error text. Each post appends `{id, kind}` (`sync_stale`, `backfill`) and one final UPDATE writes `posts` into the same row. DEL-COMMENT rewritten to describe the code. Allow-list, blank-key trim, every RAISE text, `search_path` and the owner-alone REVOKE are unchanged. The verify block is catalogue-only for this one function (checks 0 to 4).
- **Gate**: re-pointed every edit twin (15) at the new file (the three `nth` 4 needles became `occurrences` 1), appended the new migration as the last RED-UNDER-SETUP entry, rewrote the "which file the arms measure" header paragraph, added an observer-row reset line before the pre-call snapshot of each of the 14 existing arms that call the function, and added arms D1 to D8 between K1 and G1. S4 and S5 are byte-equal apart from their twin's `file` field.

## Verification (verbatim)

Full gate run, `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` (exit 2, the narrowed-run exit):

```
arms: 24/24/0   (executed/annotated/waived)
biting: 24   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 24
  file test_ops_staleness_check.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24
No defects in the narrowed scope.
```

Every twin's verdict line was `exit 3  RED (identity ok)` on its own arm: S1, S2, S3, S4, S5, S6, S7, S8, S12, S9, S10, S13, S11, W1, K1, D1, D2, D3, D4, D5, D6, D7, D8, G1. After Task 1 alone the same run read `arms: 17/17/0`, `biting: 17`. Baseline before this plan was `arms: 16/16/0`. `node scripts/mutation-runner/run.mjs --parse-only` read "No static defects."

### PROOF-01 hand proof for D1 (neuter, RED, cp restore, cmp, GREEN)

Backup taken with `cp` to the scratchpad before the edit. The non-2xx classification branch was edited to `WHEN FALSE THEN 'non_2xx'`, then the lane was run with the gate's RED-UNDER-SETUP list in order.

First failure, neutered (exit 3):

```
psql:supabase/tests/test_ops_staleness_check.sql:1508: ERROR:  P0001: TEST FAILED (D1): after a 401 on the previous request the call wrote 1 observer row(s) with status error, delivery_checked 1, delivery_failed 1 and delivery_cause transport_error, expected exactly 1 with status error, 1, 1 and non_2xx — a refused alert read as a green history.
```

Restore by `cp` from the byte backup, then `cmp`:

```
cmp=0
```

Re-run, exit 0, sentinel:

```
psql:supabase/tests/test_ops_staleness_check.sql:1508: NOTICE:  00000: ALL 24 ARMS EXECUTED (S1,S2,S3,S4,S5,S6,S7,S8,S12,S9,S10,S13,S11,W1,K1,D1,D2,D3,D4,D5,D6,D7,D8,G1): public.ops_staleness_check()
```

### Sibling gates that apply fixture 34 (still green with the extra table)

- `test_cron_sync_tick.sql`: `arms: 11/11/0`, `biting: 11`, "No defects in the narrowed scope." (exit 2)
- `test_prod_prober_cadence.sql`: `arms: 9/9/0`, `biting: 9`, "No defects in the narrowed scope." (exit 2)

### Linters (all exit 0)

```
lint-sql-gates: scanned 129 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).
lint-sql-gates self-test OK: 7 rules, red+green each.
lint-app-guc self-test OK: 4 finding kinds, red+green each (11 red, 2 green fixtures; 2 kind(s) vitest-covered by declaration).
app-guc: findings 0
lint-migration-data-dependence self-test OK (5 refusals, red+green each.)
lint-migration-data-dependence: corpus 355 migration(s), 437 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.
```

`npm run schema:functions:check` reports the snapshot stale, as expected until plan 09 regenerates it on the final body.

## Commits

- `3a73ae94d` feat(246-04): ops_staleness_check records its request ids and reads the previous tick's pg_net outcome
- `e6cce2811` test(246-04): arms D2 to D8 pin every delivery classification and the unreadable table
- the SUMMARY commit that carries this file

## TODOS id this plan helps close

`164.6.8-F5-READER-DELIVERY-UNOBSERVED`, together with plans 06 (prober reads the observer rows) and 07 (episodes). Not deleted here; the orchestrator owns TODOS.md.

## Deviations from Plan

**1. [Contract (d) over the action text] Classification by row presence, not gated on the previous row's age.** The action said to classify only when the previous row is older than `c_inflight_grace`. Contract (d) defines pending as "no row and younger than the grace", so the CASE does that, and a young previous row with a response row is classified normally. D4 and D5 are unaffected and D5's zero-grace twin bites.

**2. [Rule 2 - alarm protection] Malformed recorded ids cannot raise.** The id extraction is filtered with `(e.elem ->> 'id') ~ '^[0-9]{1,18}$'` instead of a bare `jsonb_typeof = 'number'`, because a fractional or oversized number would fail the BIGINT cast outside the narrow handler and end the tick. Files: the migration.

**3. [Measurement] The plan's `git diff --quiet "$(git merge-base HEAD origin/main)" -- analytics-service scripts/prod-prober src ...` acceptance check cannot exit 0 on this branch**, because plans 01 to 03 already committed under `analytics-service`, `scripts/prod-prober` and `src`. Measured against the plan's own ledger base (`719b90c8a`) the same check exits 0, and `git diff --name-only` from that base lists exactly the three files of this plan.

**4. [Scope, recorded] The S10 failure message in the gate still repeats the retired sentence "the absence is the next tick's evidence".** The plan allows exactly one edit to an existing arm's body (the observer-row reset line), so the message was left byte-equal. It is the prober-reads-absence wording plan 06 and 07 touch; flagging it for them.

## Owed to other plans (not done here, by plan scope)

- Censuses that move with 8 new biting arms: `ARMS_FLOOR` in `scripts/mutation-floors.mjs` (read by symbol), the per-file row in `src/__tests__/mutation-runner-floors.test.ts` (sections 16 to 24), the `armsSeen`/`stepsSeen` totals, the `test_ops_staleness_check.sql 16` row in the `sql-tests` sentinel table in `.github/workflows/ci.yml`, and the contract tests that re-derive it. Run the full runner once and read the figures; do not do arithmetic.
- `prod-body-ack` pragma, the `net._http_response` catalogue check, the rollback file, regeneration of `supabase/schema/functions/` snapshots, and retargeting `test_ops_staleness_parity.py` and the schedules-nothing census to the new file: plan 09.
- Known PR-2 reds that are not defects: `baseline-content-drift-check` DRIFT for `ops_staleness_check` until the post-apply re-dump; `test-db-drift` (VAC-08) for the new ledger row until `apply-test` runs.

## Known limits

- The stand-in is a model of pg_net's table shape, not of its behaviour. That PROD's `net._http_response` has the five read columns and that this role may read it is proven only by plan 09's catalogue check and the post-apply PROD read.
- If `pg_net.ttl` is set below the tick interval every previous post reads `unknown` and no failure is ever raised; `delivery_unknown` is written into every row so the post-apply read can see it.
- The retired two-error-rows cause (`two_consecutive_errors`) is intentionally unchanged; plan 07 replaces it.

## Threat Flags

None. The only new data read is the five named columns of `net._http_response`; `headers` and `content` are never selected (T-246-10), and every handler is narrow and read-only (T-246-11).

## Self-Check: PASSED

- FOUND: `supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql`
- FOUND: `scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql` (modified), `supabase/tests/test_ops_staleness_check.sql` (modified)
- FOUND commits `3a73ae94d` and `e6cce2811` (ancestors of HEAD)
- No Docker was started; no remote database or linked CLI command was used.
