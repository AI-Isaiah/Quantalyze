---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 01
subsystem: database
tags: [postgres, check-constraint, api_keys, venue_server, sql-gate, mutation-runner]
requires: []
provides:
  - "CHECK api_keys_venue_server_normal_form on public.api_keys (ASCII normal form of venue_server)"
  - "Gate arm 6v-check-normal-form with its sql RED-UNDER-M twin"
affects: [265-02 census move (ARMS_FLOOR and literal mirrors)]
tech-stack:
  added: []
  patterns: ["CHECK disjoint from blank so a sibling CHECK keeps refusing blank by name", "COLLATE C pin for collation-independent lower()"]
key-files:
  created:
    - supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql
    - supabase/migrations/down/20261206120000-rollback.sql
  modified:
    - supabase/tests/test_api_keys_venue_identity_uniq.sql
key-decisions:
  - "Expression is venue_server IS NULL OR btrim(venue_server, E' \\t\\r\\n') = '' OR venue_server = lower(btrim(venue_server, E' \\t\\r\\n') COLLATE \"C\"), disjoint from blank values, so arms 6v-check-blank and 6v-check-ws stay GREEN regardless of CHECK evaluation order"
  - "COLLATE C: collation-independent; cost is that an upper-case NON-ASCII letter is admitted (stated in the migration header)"
status: complete
commits: 1
plan_head_before: 1bcf2bc110fcef9e3cd8860461866f40af3735ab
plan_head_after: 577097316660451973440ce9c1b9779318e18a55
verified_at_sha: 577097316660451973440ce9c1b9779318e18a55
drift_subjects:
  - supabase/tests/test_api_keys_venue_identity_uniq.sql
  - supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql
metrics:
  completed: 2026-12-06
actuals:
  tokens: 14000
  tasks: 2
  commits: 1
---

# Phase 265 Plan 01: venue_server normal-form CHECK Summary

The database now refuses a non-normalised `api_keys.venue_server` (ASCII upper-case letter, or leading or trailing space, tab, CR or LF) through the CHECK `api_keys_venue_server_normal_form`, pinned by a new twinned arm `6v-check-normal-form` that is RED on the pre-fix schema.

Task 1 (tracer) is commit `577097316`. Task 2 is verification only: it changed no file, so it has no commit.

## What was built

- Migration `20261206120000_api_keys_venue_server_normal_form.sql`: `SET LOCAL lock_timeout = '3s'`, a validated `ADD CONSTRAINT`, and a catalogue-only verify block (reads `pg_constraint` only). The header reverses on purpose the 20261123180000 sentence "NO normal-form CHECK", explains the disjoint-from-blank shape and its equivalence with the CONTEXT literal, the `COLLATE "C"` cost, the absence of a data-reading `DO` guard, and "revert the merge, never edit supabase-migrate.yml".
- Down file `down/20261206120000-rollback.sql`: marker query first, catalogue-only precondition and verify, `DROP CONSTRAINT`, ledger row left in place, no BEGIN/COMMIT (verified by grep, count 0). It was also run on a lane after the migration and exits 0.
- Gate file: arm `6v-check-normal-form` placed after `6v-check-ws`, with its own synthetic login `wizcont265-s-norm`, a positive control (a normalised server is admitted), three refusal probes (upper-case, leading space, trailing tab) each asserted by `CONSTRAINT_NAME`, and a NULL positive control. The `sql` twin drops the live constraint. The new migration is appended LAST to `RED-UNDER-SETUP`. The header paragraph and the closing PASS notice were extended. No other arm changed.

## PROOF-01 evidence (verbatim)

RED on the pre-fix schema (setup list WITHOUT the new migration). The first failure names the arm, and psql exit was 3:

```
psql:supabase/tests/test_api_keys_venue_identity_uniq.sql:1228: ERROR:  P0001: TEST FAILED (6v-check-normal-form): an UPPER-CASE venue_server was ADMITTED — api_keys_venue_server_normal_form does not refuse it, so SRV-A and srv-a become two accounts at the identity index
```

GREEN with the migration in the setup list (exit 0, no `TEST FAILED (`), PASS notices (truncated at 400 chars per line by my display, the full text is in the file):

```
psql:supabase/tests/test_api_keys_venue_identity_uniq.sql:590: NOTICE:  00000: PASS (structural): WIZCONT-02 identity invariants intact (...)
psql:supabase/tests/test_api_keys_venue_identity_uniq.sql:1228: NOTICE:  00000: PASS (behavioural): duplicate LIVE identity refused (23505); ...
```

Whole-file mutation run, `node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_venue_identity_uniq.sql`: exit 2 (diagnostic mode, no defect), `No defects in the narrowed scope.`, 21 lines `RED (identity ok)`, including:

```
  arm 6v-check-blank           exit   3  RED (identity ok)  (2.3s)
  arm 6v-check-ws              exit   3  RED (identity ok)  (2.2s)
  arm 6v-check-normal-form     exit   3  RED (identity ok)  (2.0s)
arms: 21/21/0   (executed/annotated/waived)
biting: 21   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 21   (arm lanes actually spawned — tallied inside runLane, independent of the 21 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
```

This file carried 20 annotated arms before this plan and carries 21 now. Plan 02 must re-measure the census itself. The numbers above are an input, not a figure to restate.

Static lints:

```
lint-sql-gates self-test OK: 7 rules, red+green each.
lint-sql-gates: scanned 130 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).
lint-migration-data-dependence: corpus 357 migration(s), 440 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.
```

Corpus sweep, every `supabase/tests` file that mentions `venue_server` and loads 20261123180000, each on its own lane with the new migration appended: 12 PASS, 0 FAIL (test_api_keys_account_identity, test_api_keys_exchange_not_user_writable, test_api_keys_insert_not_client_writable, test_api_keys_user_id_immutable, test_api_keys_venue_identity_uniq, test_commit_scenario_batch_fingerprint_sameday_empty, test_commit_scenario_batch_fingerprint_unpriced, test_commit_scenario_batch_venue_server_identity, test_insert_api_key_rpc, test_swap_account_slot, test_wizard_composite_fence, test_wizard_session_idempotency).

## Deviations from Plan

None. The plan ran as written. One note, not a deviation: the RED proof for PROOF-01 used the plan's own method (lane without the migration, and the runner's mutation of copies), so no neuter-and-restore of a tracked file was needed and no byte backup was taken. The tree was never modified by a neuter.

## Expected RED until plan 02 (not a defect)

`src/__tests__/mutation-runner-floors.test.ts`, `src/__tests__/mutation-annotation-parser.test.ts` and `src/__tests__/gate-family-meta.test.ts` are ratchets that go RED by design once this arm lands. They were deliberately NOT run as a gate here. Plan 02 moves the census once for both SQL arms. This plan cannot ship alone.

## Known Stubs

None.

## Threat Flags

None. The plan's threat register (T-265-01 to T-265-03) is mitigated as designed: the CHECK, the 3s lock timeout, and no data-reading guard (lint clean).

## Open items

- The migration timestamp `20261206120000` is strictly above the newest file on `origin/main` at execution time (`20261202160000_ops_staleness_delivery_and_episodes.sql`). The ship step must re-check it against `origin/main` when the PR is opened.
- Migration-reviewer and rls-policy-auditor review belong to the ship step, before merge.

## Self-Check: PASSED

- FOUND: supabase/migrations/20261206120000_api_keys_venue_server_normal_form.sql
- FOUND: supabase/migrations/down/20261206120000-rollback.sql
- FOUND: commit 577097316 (ancestor of HEAD)
