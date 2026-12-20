---
phase: 297-dollarread
verified: 2026-12-20T18:40:00Z
status: passed
score: 4/4 success criteria verified (DOLLAR-01 satisfied)
verified_at_sha: b84700e5cf17cd6ad9956b2d2beccd8dfc0d6373
drift_subjects:
  - supabase/migrations/20261220120000_read_strategy_dollar_figures.sql
  - supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql
  - supabase/migrations/down/20261220120000-rollback.sql
  - supabase/migrations/down/20261220150000-rollback.sql
  - supabase/tests/test_read_strategy_dollar_figures.sql
  - supabase/tests/test_authenticated_dollar_columns_revoke.sql
  - supabase/tests/test_anon_dollar_columns_revoke.sql
  - supabase/tests/test_strategies_anon_grants.sql
  - supabase/tests/test_strategy_analytics_anon_grants.sql
  - src/lib/dollar-figures.ts
  - src/lib/signed-in-dollar-census.test.ts
  - src/lib/anon-strategies-projection.test.ts
  - src/lib/authenticated-dollar-live-probe.test.ts
  - src/lib/factsheet/viewer-aum.ts
  - src/lib/queries.ts
  - src/lib/wizard/draft-query.ts
  - src/app/(dashboard)/discovery/[slug]/page.tsx
  - src/app/(dashboard)/strategies/[id]/edit/page.tsx
  - src/app/api/strategies/draft/[id]/route.ts
behavior_unverified: 0
overrides_applied: 0
---

# Phase 297: DOLLARREAD Verification Report

**Phase Goal:** A signed-in user who is neither the owner nor an allocator cannot read a published strategy's `aum` or its three dollar-valued analytics blobs (`trade_metrics`, `volume_metrics`, `exposure_metrics`), while the owner and an allocator still can (194 D-22).
**Verified:** 2026-12-20, against origin/main `b84700e5cf17cd6ad9956b2d2beccd8dfc0d6373` (PR-1 #1544 `2b326b45d`, PR-2 #1546 `0b67834ad`, PR-3 #1551 `6623ed96e`, then the bot re-dump `b84700e5c`)
**Status:** passed
**Re-verification:** No, initial verification

**Evidence boundary.** I had no database or Sentry access. Every PROD reading below is the orchestrator's reading recorded in a SUMMARY (05, 12, 16, 17), taken through the Supabase MCP and Sentry tools, and is treated as PROD evidence on that basis only. Everything else was read from origin/main source, from CI check results bound to PR heads, or re-run here (vitest, `--parse-only`). The branch checkout `4b65bfeb0` differs from origin/main only in CHANGELOG, TODOS.md, VERSION, package.json and the bot's baseline re-dump, so source tests run there are source tests of origin/main.

## Goal Achievement

### Success Criteria

| # | Success Criterion | Status | Evidence |
|---|---|---|---|
| SC-1 | Every signed-in reader of `aum` and the three blobs is checked and changed first, so the access change breaks no owner or allocator surface | VERIFIED | PR-2 (#1546) merged and READY on its merge SHA before PR-3 was opened (297-12: `vercel-production-deployment=1 vercel-commit-status=success`; Sentry searched for `42501`, `readViewerAum`, `read_strategy_dollar_figures`: 0 events). Readers now on origin/main: Discovery (`discovery/[slug]/page.tsx`, `readViewerAum` + `mergeListAum`), edit page, draft route, wizard draft (`draft-query.ts`), My Strategies, Compare, the allocations overlay, all through `src/lib/dollar-figures.ts` or explicit column lists. `queries.ts` no longer carries the `signedInColumns = ", aum"` lane nor the `*, strategy_analytics (*)` selects. The standing census `signed-in-dollar-census.test.ts` is green (re-run) and holds 3 service-role exemptions only (landing AUM headline, factsheet payload builder, admin match queue). A separate grep of origin/main for `select("*")` in `src` finds only non-target tables (portfolios, portfolio_analytics, portfolio_alerts, profiles, preferences, admin GDPR export). Behavioral backstop: `authenticated-dollar-live-probe.test.ts` (arms a to j, real signed-in personas on a lane that replays the real migration) is in the live-DB corpus and `frontend-live-db-lane` and `e2e-seeded` are green on PR-3's head. After the PR-3 apply: 0 Sentry events for `42501`, `permission denied for`, `op:readViewerAum` (297-17). |
| SC-2 | A signed-in non-owner non-allocator is refused `aum` and each blob; owner and allocator still read them; a SQL gate proves both sides | VERIFIED | PROD after PR-3 (297-17, orchestrator MCP reading): `auth4=f,f,f,f auth_table=f,f auth_other=t,t auth_write=t svc4=t anon4=f,f,f,f fn_auth=t fn_anon=f`. Migration `20261220150000` revokes table-level SELECT from `authenticated` on both tables, re-grants the column list minus the four, and its own verify block raises if any of the four is still selectable, any other `authenticated` column was lost or gained, any anon/service_role SELECT moved, or any write privilege moved. Function `read_strategy_dollar_figures(uuid[])` (SECURITY DEFINER, STABLE, `search_path = public, pg_temp`, EXECUTE for `authenticated` and `service_role` only, no anon or PUBLIC): owner in any status, or approved allocator for `published`; unauthorised and unknown ids get the same empty answer. Its predicate equals `canViewAum` / `isProfileApproved` (read side by side) and the 54-row parity table is consumed by both the SQL PARITY arm and `viewer-aum.parity.test.ts` (re-run, green). Gates: `test_read_strategy_dollar_figures.sql` (25 arms, 25 `RED-UNDER:` + 25 `RED-UNDER-M:`) covers owner, allocator, both, admin-as-allocator, and the negatives (manager, unapproved allocator, half-approved `both`, admin with role manager), SAME-EMPTY, BATCH, ACL; `test_authenticated_dollar_columns_revoke.sql` (19 arms, 19/19 twins) covers refusal per column (42501 naming the table), neighbour columns still readable, a sweep that fails an ungranted later column, writes kept, service_role kept, owner and allocator through the gated path. Both are in the green `sql-tests` and `sql-mutation` jobs of PR-3's head. |
| SC-3 | Migration ships as its own PR with migration-reviewer and rls-policy-auditor both clean; tracked text names request shapes at class level only | VERIFIED | Both migrations shipped alone (PR-1 #1544, PR-3 #1551; neither PR contains a `src/app` or component file, checked by file list per merge commit). `REVIEW: migration-reviewer clean` and `REVIEW: rls-policy-auditor clean` are recorded in 297-04 (PR-1, before the merge) and 297-16 (PR-3). PR-1 review rounds: HIGH HI-01 (floor not moved) and MEDIUM ME-01 fixed, round 2 clean; PR-2 two MEDIUMs fixed, round 2 clean; PR-3 clean. A grep of the migrations, rollbacks, both new gates, the live probe, the census and `dollar-figures.ts` for REST path, curl, apikey header or query-string shapes finds none. |
| SC-4 | PROOF-01: every gate relied on goes RED on pre-fix code or a neutered copy, byte-restored, GREEN; neuter, command, RED and GREEN lines recorded verbatim in the plan SUMMARY; new SQL arm carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP` | VERIFIED | Recorded verbatim: 297-02 (gate neutered, `TEST FAILED (SEED)`, `cp` + `cmp OK`, GREEN `ALL 23 ARMS EXECUTED`; widened function body RED at NEG-MANAGER; all 23 twins `RED (identity ok)`), 297-03 (PARITY neuter RED then `cmp OK` then GREEN), 297-10 (census neuters (a) to (f) of real source files, each `RESTORED ... (cp+cmp clean)`; the three `[285.1-CENSUS-ALIAS-BLOB]` examples RED on the previous item check), 297-13 (live probe RED on a lane without the migration: 4 refusal arms failed, then GREEN `14 passed` after replay), 297-14 (every one of 19 arms with its twin; rollback turns the gate RED at CA-AUM, re-apply GREEN), 297-15 (three rewritten 285.1 gates each RED before edit, KEEP 1 twin `NO-RED` without the migration and `RED (identity ok)` with it, byte backup `cp`/`cmp`), 297-16 (each census floor seen RED at the old value, then set from a run's printed figure; FULL mutation run exit 0). Re-run here: `node scripts/mutation-runner/run.mjs --parse-only` reports `No static defects. Every prose marker has a twin and every needle still matches.`; `mutation-runner-floors`, `mutation-annotation-parser`, `lint-sql-gates`, `gate-family-meta`, `drift-check-scripts` all pass at `FILES_FLOOR=109`, `ARMS_FLOOR=1269`, `WAIVED_CEILING=0`. Both gate files carry one `RED-UNDER-SETUP` line ending in the migration(s) they depend on (PR-3's gate lists both migrations, PR-3's last). |

### Requirements Coverage

| Requirement | Source Plans | Status | Evidence |
|---|---|---|---|
| DOLLAR-01 (covers 285.1-AUTHENTICATED-DOLLAR-READ) | 297-01 to 297-17 | SATISFIED | SC-1 to SC-4 above. Closure of `[285.1-AUTHENTICATED-DOLLAR-READ]` and `[285.1-CENSUS-ALIAS-BLOB]`: `git grep` of origin/main `TODOS.md` for either id returns nothing (the PR-2 and PR-3 merges each deleted their entry and name it in the CHANGELOG, 297-12 and 297-17 record the rule-(b) check). The ids survive only as lineage comments in the census, `select-census.ts` and the PR-3 migration header. No orphaned requirement: REQUIREMENTS.md maps only DOLLAR-01 to Phase 297. |

### Founder rulings

| Ruling | Status | Evidence |
|---|---|---|
| 194 D-22: AUM only to an allocator or the strategy's own manager | HONOURED | Function and `canViewAum` agree on all 54 combinations (parity). Discovery shows the AUM column only when the gated read answered every row (`mergeListAum`, all-or-nothing); a plain manager gets an empty Map and no column (live probe (d), `StrategyTable.browse-no-aum.test.tsx`). |
| 194 D-12: admin who is neither owner nor allocator sees no AUM | HONOURED | `NEG-ADMIN-MANAGER` arm and the parity table row; function requires `role IN ('allocator','both')` before the admin override, as `canViewAum` does. |
| 2026-12-20 override "Admins may see AUM", scope match queue only | HONOURED | `src/lib/admin/match.ts` is in no PR of this phase; its read stays a service-role read and is one of the three census exemptions (service-role proof plus its single importer, the admin match route). No fourth PR. The ruling is quoted in 297-CONTEXT.md. |
| `max_capacity` and `avg_daily_turnover` stay public (285.1) | HONOURED | The migration removes only the four columns from the re-grant; the gate's SW-* sweep and neighbour-column arms keep every other column readable. |
| Order: readers first, each migration in its own PR | HONOURED | PR-1 function alone, PR-2 no migration, PR-3 grant alone; PR-3 opened after PR-2's production deployment READY. |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|---|---|---|---|
| Standing signed-in census, anon census, reader helper, TS/SQL parity, floors, lint, drift-check pins | `npx vitest run` over `signed-in-dollar-census`, `anon-strategies-projection`, `dollar-figures`, `viewer-aum.parity`, `mutation-runner-floors`, `gate-family-meta`, `lint-sql-gates`, `mutation-annotation-parser`, `drift-check-scripts` | 9 files, 1455 tests, all pass | PASS |
| Baseline content-drift ratchet (the one deferred item from plan 08) | `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts` | 18 pass (COMPARED_FLOOR moved by PR-1's follow-up) | PASS |
| SQL gate annotations parse, every twin has a needle | `node scripts/mutation-runner/run.mjs --parse-only` | `No static defects` | PASS |
| PR-3 head CI | `gh pr checks 1551` | 33 checks pass, including `sql-tests`, `sql-mutation`, `sql-gate-lint`, `frontend-live-db-lane`, `frontend-local-stack`, `e2e-seeded`, `test-db-drift`, `python`, `frontend` | PASS |
| SQL gates executed live | not run here (no Docker, no supabase CLI by instruction); proven by `sql-tests` / `sql-mutation` on PR heads and the SUMMARY lane reproductions | n/a | SKIP (CI evidence) |

### Anti-Patterns

No `TBD`, `FIXME`, `XXX` introduced in the phase's source files that lack a reference (debt marker gate: none found in the files read). No stub reader: `readViewerAum` returns `null` on failure and callers show no figure rather than a fabricated one.

### Human Verification

None required for any criterion. SC-1 is a behavioral claim, and it has behavioral evidence: real signed-in personas against the real replayed migration (live probe), `e2e-seeded` on the PR-3 head, and 0 Sentry signed-in read failures after both deploys. The one signed-in browser check the SUMMARIES leave pending for the founder (an approved allocator sees AUM on Discovery; an owner sees AUM on My Strategies and the edit form; a plain signed-in manager sees none) is a confirmation of already-gated behaviour, not a gate: it does not change the status.

### Notes and non-blocking observations

1. **Bookkeeping left to the records PR.** ROADMAP.md still shows Phase 297 and its 17 plan rows unticked and REQUIREMENTS.md shows DOLLAR-01 `Pending`; both flip at `phase complete`. The founder's 2026-12-20 match-queue ruling is in 297-CONTEXT.md but not yet in ROADMAP.md (the CONTEXT promises it for the records PR); do it there so the deviation record is in both places.
2. **PROOF-01 form for plan 14.** The PR-3 gate's per-arm RED/GREEN rests on the mutation runner's scratch-copy twins (restore leg exit 0, clean-checkout assertion) and the rollback-then-reapply RED/GREEN, not on a hand `cp`/`cmp` of the gate file as in plans 02, 03, 10 and 15. The runner never edits the tracked file, so no restore is needed; recorded, not a gap.
3. **Live-probe arms (g) and (h) before PR-3** could not fail (PR-2 review LR-03); arm (i) is the pre-fix RED and was seen RED in 297-13. PR-3 review LR-01 (header overclaims arm (j)) is LOW.
4. **Standing cost accepted by design (handback items in 297-17).** A column added to `strategies` or `strategy_analytics` later must be granted to `authenticated` in its own migration or every signed-in read naming it fails 42501; the gate's sweep arms fail a PR that forgets. Phase 299 CSVBOOK and any later AUM reader must use the gated function or a service-role path.
5. **Census honest scope.** The census reads source text; a table name in a variable or a read through an unfollowed helper is invisible to it. The independent grep above and the live probe are the backstop, and neither found a signed-in reader still naming a revoked column.

_Verified: 2026-12-20_
_Verifier: Claude (gsd-verifier)_
