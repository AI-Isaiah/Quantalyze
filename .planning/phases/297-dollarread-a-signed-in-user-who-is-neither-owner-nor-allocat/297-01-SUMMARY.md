---
phase: 297-dollarread
plan: 01
subsystem: database
tags: [supabase, postgres, security-definer, rls, dollar-figures, migration]
requires: []
provides:
  - "public.read_strategy_dollar_figures(p_strategy_ids uuid[]): owner / approved-allocator gated batch read of strategies.aum and strategy_analytics.trade_metrics, volume_metrics, exposure_metrics"
  - "generated supabase/schema/functions snapshot and database.types.ts Functions entry"
  - "measured pg-lane apply list for plan 02's RED-UNDER-SETUP"
affects: [297-02, 297-03, 297-05]
tech-stack:
  added: []
  patterns: ["RETURNS TABLE as column allow-list", "missing row = refusal (never null-for-refused)", "catalogue-only DO $verify$ block"]
key-files:
  created:
    - supabase/migrations/20261220120000_read_strategy_dollar_figures.sql
    - supabase/schema/functions/read_strategy_dollar_figures.sql
  modified:
    - src/lib/database.types.ts
    - scripts/dump-sql-functions.ts
key-decisions:
  - "No organisation arm (CONTEXT overrides RESEARCH Pattern 1): owner any status, approved allocator on published only"
  - "Added a snapshot-only NAME_SET_RATCHET row so schema:functions:check is green until the post-apply baseline re-dump (precedent: Phase 269 rows)"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: 83b3331bba28fe371ad03b390d097cbd06aeaa8b
plan_head_after: 0732dc5cd67b667b06c781649c884bcb628d6d24
actuals:
  tokens: 12000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 01: gated dollar-figures read Summary

**One SECURITY DEFINER batch function `public.read_strategy_dollar_figures(uuid[])` that returns the four dollar-valued figures only to a strategy's owner (any status) or an approved allocator (published only), additive, with no grant or RLS change.**

## Commits

- `f24c189e9` Task 1 (tracer): the migration
- `0732dc5cd` Task 2: generated snapshot, types entry, name-set ratchet row

## Stamp decision (Task 1 Step 0)

- `git fetch` + `git merge origin/main`: already up to date.
- PROD ledger tip: NOT re-read through the Supabase MCP (no Supabase MCP tool was available to this executor). Used CONTEXT's measurement: PROD tip `20261211120000` (2026-12-20). Every other source agrees (see below).
- Highest stamp found across all local and remote refs: `20261211120000` (1751 refs scanned with a `git ls-tree` loop, `sort -u`).
- `20261220120000` is above both, so it was kept. Plans 02-05 use `20261220120000`.

## Task 1 proof (local stack)

- `baseline-replay: 1 migration(s) newer than the dump: 20261220120000_read_strategy_dollar_figures.sql`
- The migration's own verify block printed: `migration 20261220120000: read_strategy_dollar_figures installed (catalogue verified: one definer function, pinned search_path, STABLE, five-column allow-list, EXECUTE for authenticated and service_role only).`
- Catalogue line (verbatim): `1|t|TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)|f|t|t`
- Ledger row present (`schema_migrations` count 1 for the stamp).
- Scratch persona probe (scratchpad only, not in the repo), as role `authenticated` with JWT claims per persona, array = published id, draft id, fresh random uuid:
  `NOTICE:  counts owner=2 alloc=1 mgr=0 unverified_alloc=0 admin_mgr=0 nouid=0` then `NOTICE:  SCRATCH PROBE OK` (ROLLBACK). Owner's published row carried the seeded aum and all three non-null blobs.
  The probe's first run failed on my own seed (profile status value `unverified` violates the CHECK; the allowed set is newbie/pending/verified); fixed the seed, not the function.
- Teardown: `run.sh down` then `--assert-teardown`: `surviving quantalyze containers -> 0`.
- Acceptance greps: organisation/attestation/user_app_roles names on non-comment lines: none; `SET ROLE` / `EXECUTE format` lines: none; `OR REPLACE` outside comments: 0.

## Task 2 results

- `npm run schema:functions` wrote the snapshot; its `-- source migration:` line names the new migration; no other snapshot changed.
- `npm run schema:functions:check` green after the ratchet row: `baseline 152 name(s) vs migration-replay 153 name(s) — agree, with 1 ratcheted disagreement(s) carried.`
- `npm run typecheck` clean; `database-types-functions-have-schema-files.test.ts` 3 passed; `drift-check-scripts` + `status-bridge-side-kinds-drift` tests 1005 passed (one earlier cold run of the same two files reported 26 failures I could not reproduce in two re-runs; treated as a flake, not investigated further).
- `node scripts/baseline-content-drift-check.mjs`: `functions compared 155 — MATCH 151, DRIFT 3, SNAPSHOT_MISSING 1 ...`, `baseline-content-drift: findings 0`, `baseline-content-drift: awaiting-redump 1`, `awaiting read_strategy_dollar_figures/1 — SNAPSHOT_MISSING, source migration 20261220120000_read_strategy_dollar_figures.sql is not carried by the dump yet`.
- `lint-migration-data-dependence: ... 83 refusal(s), 83 allowlisted, 0 NEW.`
- `lint-migration-role-switch: ... 0 refusal(s).`
- `prod-body-ack` occurrences in the migration: 0. `baseline.sql` and `baseline-carried-migrations.txt` untouched.

### Measured pg-lane apply list (for plan 02's RED-UNDER-SETUP)

Final list, in order, applied with `scripts/pg-lane/run.sh --workdir <tmp> --apply ... --gate <scratch gate>`; exit 0, `SCRATCH GATE OK`; no change to the proposed list was needed:

1. `scripts/pg-lane/fixtures/01-fixture-core.sql`
2. `scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql`
3. `scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql`
4. `scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql`
5. `scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql`
6. `scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql`
7. `scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql`
8. `scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql`
9. `scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql`
10. `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql`

Fixture 07 measured as load-bearing for the anon arm. Control: a neutered copy of the migration whose REVOKE names only PUBLIC (and whose verify no longer checks anon) was applied with and without fixture 07. With 07 the scratch gate went RED (`SCRATCH GATE FAILED: anon holds EXECUTE`, exit 3); without 07 it stayed GREEN (exit 0, vacuous). So plan 02 must keep fixture 07 or its anon arm cannot fail. The neutered copy lived only in the session scratchpad; the repo migration was never edited, so no byte-restore step applied (no gate file was neutered in place).

## PROOF-01 note

This plan ships no repo gate; the neuter/RED/restore/GREEN cycle for the SQL gate belongs to plan 02. The only neuter performed here is the scratch control above (scratchpad copy; original migration untouched and still the byte-identical committed file).

## Deviations from Plan

**1. [Rule 3 - Blocking] NAME_SET_RATCHET row added in `scripts/dump-sql-functions.ts`**
- Found during: Task 2, `npm run schema:functions:check` exited 1 with `snapshot-only: read_strategy_dollar_figures` (the committed PROD baseline cannot carry a function whose migration is not on PROD yet).
- Fix: one `snapshot-only` row with `clearedBy: a re-dump of supabase/schema/baseline.sql taken after its migration applied to PROD`, exactly as Phase 269 (`capture_refresh_snapshot`, `restore_refresh_snapshot`) did. The gate itself reports the row `ratchet-stale` once the re-dump lands, and the row must be deleted then (plan 05 owns the re-dump note). The file is not in the plan's `files_modified`.
- Commit: `0732dc5cd`

**2. PROD ledger tip not read through the MCP.** No Supabase MCP tool was available to this executor. The tip came from CONTEXT's 2026-12-20 measurement and the repo-wide stamp scan; the chosen stamp is above both. Plan 05's pre-push re-pick still applies.

## Known Stubs

None.

## Threat Flags

None. The function adds one RPC surface for `authenticated` and `service_role`; it is the surface the plan's threat model (T-297-01..06) covers.

## Cleanup

Local stack torn down (`--assert-teardown`: 0 surviving containers). Docker Desktop itself was not running at the start; I launched it for the lane and left the application open (no containers) in case another session has since started using it.

## Self-Check: PASSED

- supabase/migrations/20261220120000_read_strategy_dollar_figures.sql: FOUND
- supabase/schema/functions/read_strategy_dollar_figures.sql: FOUND
- commits f24c189e9, 0732dc5cd: ancestors of HEAD
