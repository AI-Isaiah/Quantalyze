---
phase: 297-dollarread
plan: 13
subsystem: database
tags: [supabase, postgres, grants, migration, pr-3, live-probe]
requires: ["297-12"]
provides:
  - "supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql: table-level REVOKE of SELECT on strategies and strategy_analytics from authenticated, a catalogue-derived column re-grant without the four dollar-valued columns, catalogue-only self-check"
  - "live probe arms (i) (four refusals) and (j) (non-owner neighbour reads)"
  - "measured pg-lane apply list for plan 14 and the narrow-lane result for plan 15"
affects: [297-14, 297-15, 297-16]
tech-stack:
  added: []
  patterns: ["derived column re-grant (string_agg quote_ident ORDER BY attnum, EXECUTE format)", "sorted-array relative before/after snapshot", "table-level REVOKE then column GRANT"]
key-files:
  created:
    - supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql
  modified:
    - src/lib/authenticated-dollar-live-probe.test.ts
key-decisions:
  - "Stamp 20261220150000, not the provisional 20261222120000: a future-dated stamp applied today would force every other phase's migrations to be dated after 2026-12-22 by the backdate guard (migration-policy.yml). Orchestrator decision, re-verified before commit."
  - "Extra snapshot beyond the plan: authenticated's column-level INSERT, UPDATE and REFERENCES (has_any_column_privilege) are compared before/after as well as the table-level six"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: 9401334b26a1438bdbdef20605b017b8bfdc9779
plan_head_after: d78da2fe7d4f43f3fcdf5b3efcec71dc7379cc22
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 13: PR-3 part 1, the `authenticated` grant migration Summary

**A migration that revokes table-level SELECT from `authenticated` on `strategies` and `strategy_analytics` and re-grants a catalogue-derived column list without `aum`, `trade_metrics`, `volume_metrics` and `exposure_metrics`; replayed on a real local Supabase stack, a signed-in non-owner non-allocator is refused each of the four with 42501 and every PR-2 arm stays green.**

`commits: 2` is the code commit `d78da2fe7` plus the commit that carries this SUMMARY (`plan_head_after` names the code commit; the SUMMARY commit follows it).

## Task 1 (tracer)

### Precondition and branch (Step 0)

- `297-12-SUMMARY.md` carries `PR-2 merge SHA: 0b67834adc955717a7ff17b9f0ae9856a95e6539` and the READY line `sha=0b67834adc955717a7ff17b9f0ae9856a95e6539 vercel-production-deployment=1 vercel-commit-status=success`.
- `git fetch -q origin`: `origin/main` is `0b67834a...` and an ancestor of HEAD; no re-merge was needed. `git diff --name-only origin/main...HEAD -- . ':!.planning'` was empty before this plan's work.

### Stamp (Step 1)

- Stamp used: **`20261220150000`**; error prefix `migration 20261220150000 failed:`. The plan's provisional `20261222120000` was not used (reason in key-decisions: a future-dated stamp would force every other phase's migrations later than 2026-12-22 through the backdate guard).
- PROD ledger tip read by the orchestrator via MCP (marker first, answered PRODUCTION) on 2026-12-20: `20261220120000`, 363 rows. Not re-read here (no MCP).
- Highest stamp on any ref: `20261220120000` (read by a bash loop over `git for-each-ref refs/heads refs/remotes` with `git ls-tree --name-only <ref> supabase/migrations/`), 1764 refs after a fresh `git fetch -q origin` (the orchestrator counted 1759 earlier), the highest on `refs/heads/phase-288-bookdesign`. Every `git worktree` working tree was also scanned: highest `20261220120000`. Re-checked immediately before the commit: unchanged. `20261220150000` is above all of them.

### RED, seen before the migration (Step 2)

Lane booted with no PR-3 migration (`baseline-replay: 0 migration(s) newer than the dump (none)`). Spec `src/lib/authenticated-dollar-live-probe.test.ts` on `vitest.livedb.config.ts`: `Tests  4 failed | 10 passed (14)`. The four (i) failure lines:

```
AssertionError: strategies.aum must be refused outright; data was returned: expected null not to be null
AssertionError: strategy_analytics.trade_metrics must be refused outright; data was returned: expected null not to be null
AssertionError: strategy_analytics.volume_metrics must be refused outright; data was returned: expected null not to be null
AssertionError: strategy_analytics.exposure_metrics must be refused outright; data was returned: expected null not to be null
```

(j) and (a) to (h) were green before the migration, as expected: the neighbour read and PR-2's gated-read arms do not depend on the revoke.

### GREEN, after the migration (Step 3)

- Lane `down` then `up` replayed the migration. Verbatim: `baseline-replay: 1 migration(s) newer than the dump: 20261220150000_authenticated_dollar_columns_revoke.sql` and `[local-stack] replayed 20261220150000_authenticated_dollar_columns_revoke.sql (ledger row written)`.
- Catalogue line (the plan's verify query): `f|f|t|t|t|f|t|t`; the ledger row count for the version is `1`.
- Spec `authenticated-dollar-live-probe.test.ts` (verbose): `Tests  14 passed (14)`, named arms green: (a) allocator readViewerAum, (b) plain manager empty Map, (c) Discovery as allocator, (d) Discovery as plain manager, (e) owner wizard draft, (f) owner readViewerAum over own draft, (g) owner edit round trip (now after the revoke), (h) owner list/edit selects and allocator compare select, (i) x4 refusal arms (aum, trade_metrics, volume_metrics, exposure_metrics: 42501 naming the table, null data), (j) non-owner neighbour reads (compare page select and `strategy_id, computed_at`), plus the skip-reason advert.
- With the anonymous probe: `authenticated-dollar-live-probe.test.ts` + `anon-strategies-live-probe.test.ts`: `Test Files  2 passed (2)`, `Tests  41 passed (41)`, no skip.
- No PR-2 reader arm went red under the real migration; nothing was routed back.
- Lints: `lint-migration-data-dependence: corpus 364 migration(s), 448 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`; `lint-migration-role-switch: corpus 364 migration(s), 217 GRANT statement(s), 23 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).`
- Typed-list check: `grep -avE '^[[:space:]]*--' ... | grep -acE 'GRANT SELECT \((id|user_id|name)'` prints `0`. ESLint on the spec clean; `tsc --noEmit` reports nothing for the spec.
- Teardown: `bash scripts/local-stack/run.sh down` then `--assert-teardown`: `SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`; `docker ps` lists 0 containers afterwards.

## Task 2 (pg-lane)

Scratch gate (session scratchpad, not committed): raises unless `authenticated` cannot SELECT the four columns, holds no table-level SELECT on either table, can SELECT `strategies.name` and `strategy_analytics.computed_at`, and holds EXECUTE on `read_strategy_dollar_figures(uuid[])`.

**Measured list for plan 14** (in order; PR-1's list from plan 01's SUMMARY, plus the two anon revokes and this migration LAST; no change to the proposed list was needed; exit 0, `SCRATCH GATE OK`, zero `ERROR` lines in the full log):

1. `scripts/pg-lane/fixtures/01-fixture-core.sql`
2. `scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql`
3. `scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql`
4. `scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql`
5. `scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql`
6. `scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql`
7. `scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql`
8. `scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql`
9. `scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql`
10. `supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql`
11. `supabase/migrations/20261127220000_strategy_analytics_anon_column_revoke.sql`
12. `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql`
13. `supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql`

**Narrow lane** (the anon analytics gate's exact list: fixtures 01, 02, 03, 45, then `20261127220000_strategy_analytics_anon_column_revoke.sql`, then this migration last): applies, exit 0, tail ends `SELECT 1 ... (1 row)`. No `strategies` stand-in fixture was needed (fixture 01 supplies the table), so plan 15 can list the migration after the anon analytics migration with no extra fixture.

**The self-check can fail (neutered run).** On the wide list with `GRANT SELECT (aum) ON TABLE public.strategies TO PUBLIC;` inserted before this migration, the apply exits 3 with `ERROR:  P0001: migration 20261220150000 failed: authenticated can still SELECT public.strategies.aum or one of public.strategy_analytics.trade_metrics, ...` (a PUBLIC grant survives a REVOKE from one role, one of the two silent-failure traps the error text names).

## Deviations from Plan

### Auto-fixed Issues

None beyond the stamp decision (orchestrator-directed, recorded above) and one small addition: the relative check also compares authenticated's column-level INSERT, UPDATE and REFERENCES, not only the six table-level privileges (a stricter reading of "every other privilege unchanged", no behaviour change).

The plan's `<verify>` quoted `20261222120000` in file names; the picked stamp is used everywhere. Plans 14 to 17 must read `20261220150000` wherever they write `20261222120000` (the rollback is `supabase/migrations/down/20261220150000-rollback.sql`).

## Known Stubs

None.

## Threat Flags

None: the migration reduces a grant; no new endpoint, auth path or file access.

## Self-Check: PASSED

- `supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql`: FOUND
- `src/lib/authenticated-dollar-live-probe.test.ts` carries (i) and (j): FOUND
- commit `d78da2fe7`: an ancestor of HEAD
