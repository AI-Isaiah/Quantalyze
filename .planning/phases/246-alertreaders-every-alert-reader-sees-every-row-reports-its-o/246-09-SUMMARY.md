---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 09
subsystem: ops_staleness_check migration packaging (snapshot, VAC-04 pragma, rollback, retargeted gates)
tags: [ops-staleness-check, vac-04, snapshot, rollback, parity-test, schedule-census, runbook, alrt-05, alrt-07]
status: complete

requires:
  - phase: 246
    provides: plan 04's delivery read and plan 07's episodes in supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql (35-arm gate)
provides:
  - "supabase/schema/functions/ops_staleness_check.sql regenerated from the final body (source line names the delivery migration)"
  - "one earned-on-PR prod-body-ack pragma and the expected-PR-reds paragraph in the migration header"
  - "a guarded catalogue check in the verify block: net._http_response has the five columns the delivery read names and the function owner holds SELECT, NOTICE where the table is absent"
  - "supabase/migrations/down/20261201120000-rollback.sql, lane-proven with the base commit's gate"
  - "parity test reads the live definition; schedule census scans the new file as a second subject; runbook names the new observer keys"
affects: [246-10, 246-11]

actuals:
  tokens: 11000
  tasks: 3
  commits: 3
plan_head_before: 526a0648f5dea82ee8cac714e6e0b49464f145e6
plan_head_after: 525c995db3623874041522df3b4730e0922c974d

tech-stack:
  added: []
  patterns:
    - "the live definition of a re-based function is the newest migration that defines it (comment-stripped CREATE FUNCTION match), not the file with the original suffix"
    - "rollback proof = base gate RED without the rollback (S4) and GREEN with it (ALL 16 ARMS EXECUTED), plus a second application refused by the precondition"

key-files:
  created:
    - supabase/migrations/down/20261201120000-rollback.sql
  modified:
    - supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql
    - supabase/schema/functions/ops_staleness_check.sql
    - analytics-service/tests/test_ops_staleness_parity.py
    - src/__tests__/outagealert-migration-schedules-nothing.test.ts
    - docs/runbooks/ops-staleness-go-live.md

key-decisions:
  - "The pragma value is the `live` column of --diff-bodies (fifth tab field), 5f9da146... It differs from the hash the 242 header acked (bc790f0c..., the pre-242 body). Re-measured: the pre-edit snapshot reads MATCH against the baseline at 5f9da146 on both sides, so the baseline holds the 242 body and 5f9da146 is PROD's current body per the baseline."
  - "_migration_text matches `CREATE [OR REPLACE] FUNCTION [public.]ops_staleness_check` on comment-stripped text (the plan's regex, tightened so a header naming the function cannot stand in for the definition)."
  - "MIG-NAME kept as its own pytest test (test_exactly_one_suffix_named_migration) instead of an assert inside the helper, so the live-definition lookup and the uniqueness fence fail separately."
  - "Census restructured with describe.each over two suffixes; the original subject, its three tests and the four calibration tests are unchanged in content."

requirements-completed: [ALRT-05, ALRT-07]

duration: 70min
completed: 2026-12-01
---

# Phase 246 Plan 09: package the delivery and episodes migration Summary

The migration is now complete for the serial lane: snapshot regenerated from the final body, VAC-04 pragma derived from the baseline, a catalogue-only check that pg_net's response table has the shape and privilege the delivery read relies on, a lane-proven manual rollback to the 242 body, and the parity test and schedule census re-pointed at the live definition.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 35ce6ef14 | chore(246-09): snapshot, VAC-04 pragma and the net._http_response catalogue check for the delivery migration |
| 2 | 086c8f39d | feat(246-09): manual rollback for the delivery and episodes migration, proven by the base gate |
| 3 | 525c995db | test(246-09): parity and schedule census follow the live ops_staleness_check definition; runbook names the delivery keys |
| SUMMARY | (this file) | docs only |

`commits: 3` is MEASURED (`git rev-list --count 526a0648f..HEAD` at write time).

## Task 1: snapshot, pragma, catalogue check

- `npm run schema:functions` changed exactly one file, `supabase/schema/functions/ops_staleness_check.sql` (1 file changed, 462 insertions, 28 deletions). Its source line reads `-- source migration: 20261201120000_ops_staleness_delivery_and_episodes.sql`. `npm run schema:functions:check`: "SQL function snapshot is current (148 functions)."
- The merge-base diff over `supabase/schema` names only that one file (acceptance check printed it).
- Pragma, from `node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/ops_staleness_check.sql supabase/schema/baseline.sql`:

  ```
  DRIFT | ops_staleness_check | 0 | d54c2f0fe43a8caad9e93068c3cdac1a626bd876b7423583f570a6468ba3c82f | 5f9da14694397b742fc5742540b29c01ffa7590f45d9d9403e23f12917dcc6ef | 341
  ```

  (tabs shown as `|`; fourth field = new snapshot hash, FIFTH field = `live`.) The migration carries one line `-- prod-body-ack: 5f9da14694397b742fc5742540b29c01ffa7590f45d9d9403e23f12917dcc6ef`. The same command on the pre-edit snapshot (`git show origin/main:...`) reads `MATCH` with that same hash on both sides, which is why the live column is the right value. The ack is EARNED only if VAC-04 on the PR reports the same hash for PROD; the header says so and never to edit a pragma to match a log. Note for the orchestrator: this is not the hash the 242 header acked (`bc790f0c...`), which was the pre-242 body.
- Verify block: new check 5 after checks 0 to 4. When `to_regclass('net._http_response')` is not null it counts the five named columns in `pg_attribute` (RAISE EXCEPTION naming `Migration 20261201120000` unless 5) and requires `has_table_privilege(<function owner oid>, <table>, 'SELECT')`; otherwise `RAISE NOTICE` naming the table and `check_unreadable` (accepted limit for a lane without pg_net). It reads no row. The "GATES THAT MEASURE THIS FILE" header sentence was widened to say so.
- Data-dependence lint: self-test OK (5 refusals, red+green each); corpus: "355 migration(s), 437 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW."
- Gate, `node scripts/mutation-runner/run.mjs --parse-only`: "No static defects. Every prose marker has a twin and every needle still matches." `--file supabase/tests/test_ops_staleness_check.sql` (exit 2, the narrowed-run exit):

  ```
  arms: 35/35/0   (executed/annotated/waived)
  biting: 35
  lane-invocations: 35
    file test_ops_staleness_check.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35
  No defects in the narrowed scope.
  ```

  35 equals the arm count plan 07 recorded. (An earlier run of mine reported a `dirty-checkout` defect only because I wrote the rollback file into the tree while the runner was mid-run; the re-run with a still tree read as above.)
- Catalogue-check bite (neutered, recorded verbatim): a scratch copy of fixture 34 with `error_msg` renamed (repo fixture untouched), lane run with the full apply list and a trivial gate, exit 3:

  ```
  psql:supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql:909: ERROR:  P0001: Migration 20261201120000: net._http_response carries 4 of the 5 columns the delivery read names (id, status_code, timed_out, error_msg, created)
  ```

  Unmodified fixture, same run, exit 0: `NOTICE: Migration 20261201120000: applied (ops_staleness_check records its request ids and reads the previous tick's delivery outcome, verified from the catalogues)`. The privilege arm of the check is NOT exercised on the lane (the lane owner is the table owner); it is the TEST/PROD reading below that covers it.

### Database readings (taken by the orchestrator, read-only, 2026-12-01, marker query first; recorded here, no database read by this executor)

| | owner of `ops_staleness_check` | `to_regclass('net._http_response')` | owner SELECT on it | pg_net | `pg_net.ttl` |
|---|---|---|---|---|---|
| TEST (marker named TEST) | postgres | exists | true | 0.20.0 | 6 hours |
| PROD (same method) | postgres | exists | true | 0.20.0 | 6 hours |

So the new verify check passes on both, and `c_pgnet_ttl_default` ('6 hours') equals the live setting on both.

## Task 2: rollback, proven on the lane

`supabase/migrations/down/20261201120000-rollback.sql` follows the 242 rollback's shape: no transaction statements (run with `psql --single-transaction -v ON_ERROR_STOP=1`), the marker query first, "ROLLING BACK RE-OPENS THE DEFECT", "THE MIGRATION LEDGER ROW IS LEFT IN PLACE" with the `migration repair --status reverted 20261201120000` note, `SET LOCAL lock_timeout = '3s'`, a catalogue-only precondition (refuses with "Nothing was changed" unless the function exists and carries `c_inflight_grace`), the 242 function text (lines of `20261127130000_cron_destinations_exact.sql` from `CREATE OR REPLACE FUNCTION public.ops_staleness_check()` to `$ops$;`, diffed byte-identical) plus the owner-alone REVOKE, and a catalogue-only postcondition (aborts unless the body lacks `c_inflight_grace` and carries `c_allowed_origins`). No pg_cron call in it.

Lane proof, the base commit's gate (`git show origin/main:supabase/tests/test_ops_staleness_check.sql`), current RED-UNDER-SETUP list in order (25 files), then the rollback:

- Rollback applied once, exit 0, base gate GREEN:
  ```
  psql:.../base-gate.sql:928: NOTICE:  00000: ALL 16 ARMS EXECUTED (S1,S2,S3,S4,S5,S6,S7,S8,S12,S9,S10,S13,S11,W1,K1,G1): public.ops_staleness_check() posts one alert to the an
  ```
- Rollback listed twice, exit 3, the second application refused by the precondition:
  ```
  psql:supabase/migrations/down/20261201120000-rollback.sql:53: ERROR:  P0001: Rollback 20261201120000 refused: public.ops_staleness_check() does not carry the delivery read, so this database does not carry the migration being rolled back. Nothing was changed.
  ```
- Negative control (same apply list, NO rollback, base gate), exit 3, so the rollback is what turned the gate green:
  ```
  psql:.../base-gate.sql:928: ERROR:  P0001: TEST FAILED (S4): two consecutive error heartbeats (the newest only 5 minutes old) produced 0 post(s) and return value 0, expected EXACTLY 1 and 1 — a sync that fails every run while still writing its heartbeat reached no human.
  ```
- `node scripts/lint-app-guc.mjs`: "app-guc: findings 0". `npx vitest run src/__tests__/phase-29-frozen-spine-guards.test.ts`: "Tests  7 passed (7)".

## Task 3: retargeted gates and runbook

- `_migration_text` (parity test) now reads the newest migration whose comment-stripped text matches `CREATE [OR REPLACE] FUNCTION [public.]ops_staleness_check`, asserts at least one, keeps the comment strip; MIG-NAME is its own test `test_exactly_one_suffix_named_migration`.
- Census: `SUBJECT_SUFFIXES` holds both `_ops_staleness_check.sql` and `_ops_staleness_delivery_and_episodes.sql`; `describe.each` runs the three subject tests for each; the four calibration tests are unchanged; tokens still built from parts.
- Runbook: dated note `2026-12-01 (Phase 246 ALERTREADERS)` under the observer-row hand query, naming `posts`, `delivery_checked`, `delivery_failed`, `delivery_unknown`, `delivery_cause`, `episode`, the four delivery causes, the episode causes (`run_failed`, `key_sync_failed`, and the two recovered causes), that the next tick reads each post's outcome by id (the hand query is now a cross-check), and the prober's `cron-ops-staleness-delivery-failed` / `cron-ops-staleness-absent`. The original sentences are kept as lineage.

### PROOF N1 (parity test reads the new file)

Backup `cp` to the scratchpad, then with the Edit tool a third kind was appended to `c_backfill_kinds` in the new migration. First failing line:

```
E       AssertionError: SQL c_backfill_kinds ['derive_allocator_equity', 'derive_broker_dailies', 'derive_third_kind'] != main_worker.BACKFILL_KINDS ['derive_allocator_equity', 'derive_broker_dailies']: a kind added on one side only leaves its stall silent (worker-only) or pages on another worker's queue (reader-only)
FAILED tests/test_ops_staleness_parity.py::test_backfill_kind_list_equals_the_workers
1 failed, 7 passed in 22.30s
```

Restore by `cp`, then:

```
cmp=0
8 passed in 18.33s
```

### PROOF N2 (the census scans the new file)

Backup `cp`, then with the Edit tool a comment in the new migration was given the dotted schedule-call token (typed at edit time, restored after). First failing line:

```
FAIL  |jsdom| src/__tests__/outagealert-migration-schedules-nothing.test.ts > ops_staleness_check migration _ops_staleness_delivery_and_episodes.sql schedules nothing (D-10) > contains no pg_cron schedule or unschedule call, comments included
AssertionError: 20261201120000_ops_staleness_delivery_and_episodes.sql carries cron.schedule. ...
Tests  1 failed | 9 passed (10)
```

Restore by `cp`, then:

```
cmp=0
Tests  10 passed (10)
```

### MIG-NAME guard mutation

A copy of the 242 migration saved as `supabase/migrations/20261201121000_ops_staleness_check.sql` (removed afterwards) reddened both: vitest `... _ops_staleness_check.sql schedules nothing (D-10) > exists exactly once ...` (1 failed, 9 passed) and `FAILED tests/test_ops_staleness_parity.py::test_exactly_one_suffix_named_migration` (1 failed, 7 passed). After removal both green again; `git status` clean of it.

### Suite lines

- `pytest tests/test_ops_staleness_parity.py` (from analytics-service/): `8 passed in 18.33s`.
- `npx vitest run src/__tests__/outagealert-migration-schedules-nothing.test.ts`: `Tests  10 passed (10)`.
- mypy strict, CI's command over `services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 150 source files`; also over `tests/test_ops_staleness_parity.py`: `Success: no issues found in 1 source file`.
- `npm run lint`: `4 problems (0 errors, 4 warnings)`, all warnings in files this plan does not touch (`src/lib/queries.stale-analytics-detail.test.ts` and one other `no-unused-vars`); the check-* steps after it (planning hygiene, canonical domain, route contract) read OK.

## Deviations from Plan

None - plan executed as written. Two notes, neither a deviation: (1) `rm -rf` of a lane workdir was refused by the harness, so the lane was run with fresh workdir names (`w1b`, `w2`, `w3`, ...), which is equivalent; (2) the optional TEST measurement was taken by the orchestrator and is recorded above instead of read here.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary surface beyond the plan's threat register (T-246-27, T-246-28, T-246-29): the pragma is derived from the baseline and awaits VAC-04; the verify check is catalogue-only and guarded by `to_regclass`, and both databases pass it per the readings above; the rollback is lane-proven.

## Handover to the orchestrator

- PR-2 carries the new pragma `5f9da146...`; VAC-04 on the PR must report that same PROD hash. If it does not, PROD drifted out of band and the migration must be re-derived.
- Expected PR-2 reds (stated in the migration header): `baseline-content-drift-check` DRIFT for `ops_staleness_check` until the post-apply re-dump merges; `test-db-drift` (VAC-08) red for the new ledger row until `apply-test` runs.
- No Docker was used. Scratch files are in the session scratchpad under `246/09/`.

## Self-Check: PASSED

- FOUND: supabase/migrations/down/20261201120000-rollback.sql
- FOUND: supabase/schema/functions/ops_staleness_check.sql (names the delivery migration)
- FOUND commits 35ce6ef14, 086c8f39d, 525c995db (each an ancestor of HEAD)
- Acceptance greps: one `prod-body-ack` line of 64 hex; `to_regclass('net._http_response')` present; snapshot names the new file; only one snapshot moved; one `*_ops_staleness_check.sql` file; `delivery_cause` in the runbook; the census names the new suffix; the rollback carries `which_database`.
