---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 03
subsystem: database
tags: [pg_cron, pg_net, vault, security-definer, github-actions, workflow_dispatch, sql-gate, mutation-runner]

requires:
  - phase: 164.1.1 PROBERCADENCE
    provides: the prod_prober_cadence_check pattern (Vault read, equality allow-list, un-swallowed post) this function copies
provides:
  - public.prod_prober_dispatch(), an owner-only SECURITY DEFINER callable that posts the Vault token to the prober workflow's dispatch endpoint
  - the lane-only twinned gate, arms D1 to D8, each RED under its own machine-executed twin
  - the manual rollback file
affects: [280-04 (censuses), 280-05 (workflow trigger input, go-live runbook, binding test), 280-06 (live cron.schedule)]

tech-stack:
  added: []
  patterns: ["new-name plain CREATE FUNCTION + catalogue-only verify block", "post-scoped exception-handler twin for a no-swallow arm", "origin-constant-only rewrite via pg_get_functiondef for a destination-guard arm"]

key-files:
  created:
    - supabase/migrations/20261207120000_prod_prober_dispatch.sql
    - supabase/migrations/down/20261207120000-rollback.sql
    - supabase/tests/test_prod_prober_dispatch.sql
  modified: []

key-decisions:
  - "Migration timestamp 20261207120000 kept: the newest migration on this branch and on origin/main is 20261206120000, so nothing moved."
  - "Wrapped the migration in BEGIN/COMMIT (as 20261127130000 and 20261202160000 do) so SET LOCAL lock_timeout binds and the function, REVOKE and verify block apply atomically."
  - "No loopback literal in the allow-list: the lane's net.http_post is a recorder that never connects."
  - "D6 drops the vault stand-in's primary key inside the rolled-back transaction to make a duplicate; D7 rewrites only the c_origin declaration, never the allow-list."

patterns-established:
  - "A secret-posting SECDEF function trims a trailing line break and refuses an embedded one, so no header can be built from a multi-line value."

requirements-completed: [OPSA-01]

status: complete
duration: 35min
completed: 2026-12-07
commits: 2
plan_head_before: 54d8c793ef0396ebc32e7244b22fcd3d23f2eac1
plan_head_after: d15fde9652b9df85249f39aa8b4d4689644f3796
actuals:
  tokens: 12400
  tasks: 2
  commits: 2
---

# Phase 280 Plan 03: PROD-side prober dispatch callable Summary

**Owner-only `public.prod_prober_dispatch()` that posts the Vault-held GitHub token to the one exact `workflow_dispatch` URL with the exact body, refusing every unsafe input by name, with an eight-arm lane-only gate in which every arm is RED under its own twin.**

## What was built

- **Migration `20261207120000_prod_prober_dispatch.sql`**: plain `CREATE FUNCTION public.prod_prober_dispatch() RETURNS BIGINT`, SECURITY DEFINER, `search_path = public, pg_catalog`. It reads Vault secret `github_prober_dispatch_token` (count and value off one scan), refuses more than one row, a NULL or blank value (btrim over space, tab, CR, LF) and a value that still holds CR or LF after trailing ones are trimmed, checks `c_origin = ANY (c_allowed_origins)` (one-element allow-list, equality), then calls `net.http_post` with named arguments: `url := c_origin || c_path`, five explicit headers (`Content-Type`, `Accept`, `X-GitHub-Api-Version`, `User-Agent`, `Authorization: Bearer <token>`), body `{"ref":"main","inputs":{"mode":"probe","trigger":"pg_cron"}}`, `timeout_milliseconds := 10000`. No EXCEPTION section anywhere. `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role`, no GRANT. The verify block is catalogue-only: one overload, `to_regprocedure` not NULL, bigint return, `prosecdef`, pinned `search_path` compared by value, owner-only `aclexplode` count, three `has_function_privilege` checks, and the comment-stripped definition carrying the one-origin allow-list declaration (needle built by concatenation). It schedules nothing (no `cron.schedule` outside a comment), reads no row, calls nothing and does not need the secret at apply time.
- **Down file `down/20261207120000-rollback.sql`**: callers first (unschedule the cron job and re-capture the manifest), what rolling back costs, token revocation by the founder through the dashboard, ledger row left in place, then `BEGIN; SET lock_timeout; DROP FUNCTION IF EXISTS public.prod_prober_dispatch();` verify, `COMMIT;`.
- **Gate `test_prod_prober_dispatch.sql`**: LANE-ONLY on the pg-net stand-in, no completion sentinel notice, `RED-UNDER-SETUP` applying fixtures 01, 07, 32, 34 and the new migration (assumption A5 held: no further base fixture was needed). Arms D1 to D8 in execution order with the order's reason written in the header.

## Deviations from Plan

None - plan executed exactly as written. Two points the plan left open, both resolved without a deviation:

- The migration timestamp did not need to move (see key-decisions).
- The plan said "`SET LOCAL lock_timeout` then plain CREATE FUNCTION" and pointed at the seed-hold frame, which has no `BEGIN`. I added `BEGIN;`/`COMMIT;` (precedent: `20261127130000`, `20261202160000`) so `SET LOCAL` is meaningful. The lane applies it cleanly and the baseline went GREEN.

**Total deviations:** 0. **Impact:** none.

## PROOF-01 evidence (the runner is the RED/GREEN oracle)

Each twin is executed by the mutation runner on a throwaway pg-lane against SCRATCH COPIES of the migration (the checkout is never mutated; the runner's `dirty-checkout` check passed). The runner's `RED (identity ok)` row is the RED line, its `restore ... exit 0` row is the GREEN-after-restore line, and `baseline ... exit 0` is the GREEN-before line. The neuter for each arm is the twin's own edit:

| Arm | Twin (edit on the migration copy, or post-apply sql) |
|---|---|
| D1 | post-apply `GRANT EXECUTE ON FUNCTION public.prod_prober_dispatch() TO authenticated` |
| D2 | path tail `prod-prober.yml/dispatches'` becomes `prod-prober.yml/dispatch'` |
| D3 | blank guard `IF v_tok IS NULL OR btrim(v_tok, E' \t\r\n') = '' THEN` becomes `IF FALSE THEN` |
| D4 | same guard line becomes `IF v_tok IS NULL OR btrim(v_tok) = '' THEN` (space-only trim) |
| D5 | `IF v_tok ~ E'[\r\n]' THEN` becomes `IF FALSE THEN` |
| D6 | `IF v_cnt > 1 THEN` becomes `IF FALSE THEN` |
| D7 | `IF NOT (c_origin = ANY (c_allowed_origins)) THEN` becomes `IF FALSE THEN` |
| D8 | two edits: `BEGIN` inserted before the post statement and `EXCEPTION WHEN OTHERS THEN RETURN NULL; END;` after its `INTO v_req;` |

Command: `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` (exit 2 is this mode's normal exit). Output, verbatim:

```
mutation-runner: scope supabase/tests
scope: DIAGNOSTIC supabase/tests/test_prod_prober_dispatch.sql
scope-reason: a narrowed DIAGNOSTIC run (--file/--arm)
lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 1 for this run's 1 target file(s); lanes within a file run in order)
  baseline  supabase/tests/test_prod_prober_dispatch.sql — exit 0 (1.6s)
  arm D1                       exit   3  RED (identity ok)  (1.6s)
  arm D2                       exit   3  RED (identity ok)  (1.5s)
  arm D3                       exit   3  RED (identity ok)  (1.5s)
  arm D4                       exit   3  RED (identity ok)  (1.5s)
  arm D5                       exit   3  RED (identity ok)  (1.5s)
  arm D6                       exit   3  RED (identity ok)  (1.5s)
  arm D7                       exit   3  RED (identity ok)  (1.8s)
  arm D8                       exit   3  RED (identity ok)  (1.5s)
  restore   supabase/tests/test_prod_prober_dispatch.sql — exit 0 (1.5s)

arms: 8/8/0   (executed/annotated/waived)
biting: 8   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 8   (arm lanes actually spawned — tallied inside runLane, independent of the 8 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
  file test_prod_prober_dispatch.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8
per-arm lane time: mean 1.5s over 8 arm run(s)

No defects in the narrowed scope.
```

(Task 1's own run, with only D1 and D2, read `arms: 2/2/0`, both `RED (identity ok)`, baseline and restore exit 0, `No defects in the narrowed scope.`)

`--parse-only` line for the new file: `supabase/tests/test_prod_prober_dispatch.sql: 8 prose / 8 twin(s) / 0 waiver(s)`; the `pending:` line does not name it.

Lints:
- `node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 131 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`
- `node scripts/lint-migration-data-dependence.mjs`: `corpus 359 migration(s), 442 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`

Acceptance greps: `CREATE FUNCTION public.prod_prober_dispatch()` 1; the REVOKE line 1; the body literal 1; non-comment `cron.schedule` 0; `^-- LANE-ONLY:` 1; `RED-UNDER-M:` 8; `ARMS EXECUTED` 0; rollback `DROP FUNCTION IF EXISTS` 1.

## Task Commits

1. **Task 1 (tracer): the post is proven on the lane, owner-only** - `d8a68664b` (feat)
2. **Task 2: every refusal is a twinned arm, rollback file** - `d15fde965` (test)

The tracer feedback gate (auto mode or end-of-phase with automated-only `<verify>`) was satisfied by re-running the runner end to end after Task 1 and again after Task 2; both passed.

## Issues Encountered

None. First lane run of each task was GREEN at baseline and RED under every twin.

## Known limits (recorded, not fixed)

- The gate proves the callable against the fixture author's model of Vault and pg_net. It does not prove GitHub accepts the token or its scopes, and does not prove the endpoint answers 204; that is a post-apply reading owned by the go-live runbook (plan 05/06).
- The body's `inputs` keys must be declared `workflow_dispatch` inputs or GitHub answers 422 behind a green tick. Plan 05 adds `trigger` and binds the two in a vitest; until it lands the callable is unscheduled, so nothing can post.
- Token readability in `net.http_request_queue` while queued is the accepted platform property T-280-13 (runbook, plan 05).

## Expected reds for plan 04 (not repaired here, per the plan)

The vitest census files (mutation parser, runner floors, gate-family meta, lint-sql-gates test, ci-anti-skip contract) and the full-corpus runner floors (`FILES_FLOOR`, `ARMS_FLOOR`) now see one more annotated file and eight more biting arms. They were not touched.

## CHANGELOG themes for the ship (the orchestrator writes the entry)

- `### Added`: the owner-only `public.prod_prober_dispatch()` that starts the prober through GitHub's `workflow_dispatch` API from PROD pg_cron's side, and its manual rollback.
- `### Tests`: the lane-only gate `test_prod_prober_dispatch.sql`, arms D1 to D8, each proven RED by its own twin.
- `### Notes`: the function is unscheduled until the go-live runbook runs; the migration auto-applies to TEST then PROD on merge and needs no secret at apply time.

## Threat Flags

None beyond the plan's threat model. T-280-08 to T-280-12 and T-280-14 are mitigated and each has a named arm or the catalogue-only verify block; T-280-13 is accepted as planned.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: supabase/migrations/20261207120000_prod_prober_dispatch.sql
- FOUND: supabase/migrations/down/20261207120000-rollback.sql
- FOUND: supabase/tests/test_prod_prober_dispatch.sql
- FOUND: d8a68664b and d15fde965 (both ancestors of HEAD)
