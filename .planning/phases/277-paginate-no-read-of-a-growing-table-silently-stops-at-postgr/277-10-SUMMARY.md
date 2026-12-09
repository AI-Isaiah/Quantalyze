---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 10
subsystem: api
tags: [debt-04, postgrest-max-rows, gdpr, audit-log, pagination, vitest]
requires:
  - phase: 277-03
    provides: readAllRanges (src/lib/read-all-pages.ts) and createPostgrestPages (src/test/helpers/postgrest-pages.ts)
  - phase: 277-04
    provides: live TS unbounded-select census gate and pending/277-10.txt
provides:
  - "src/lib/gdpr-export.ts: totalOrderFor(spec) and four paged reads (direct, projected, parent-id probe, indirect chunks) via readAllRanges"
  - "src/app/api/me/audit-log/export/route.ts: AUDIT_EXPORT_ROW_CAP = 10000 paged read and the X-Export-Truncated: row-cap-10000 header"
  - "pending/277-10.txt deleted; the TS census gate is green without it"
affects: [277-13, DEBT-04]
tech-stack:
  added: []
  patterns:
    - "fresh query chain per page (postgrest-js builders mutate in place), offset paging over a total order"
    - "helper's truncated OR-ed into each existing truncation flag, so each flag keeps its old semantics and can now fire"
key-files:
  created: []
  modified:
    - src/lib/gdpr-export.ts
    - src/app/api/me/audit-log/export/route.ts
    - src/app/api/me/audit-log/export/route.test.ts
    - src/__tests__/gdpr-export.test.ts
    - src/__tests__/gdpr-export-redaction.test.ts
  deleted:
    - scripts/unbounded-select-census/pending/277-10.txt
key-decisions:
  - "Offset paging (readAllRanges), not keyset, for both exports: their order is part of the contract and several manifest tables have no id column"
  - "The audit CSV past 10,000 rows returns the newest 10,000 and says so in a response header plus a server warning; a 500 would leave a heavy user with no export"
  - "totalOrderFor lives in gdpr-export.ts, not the manifest file, whose shape gdpr-export-coverage-hook.test.ts reads"
status: complete
estimate:
  tokens: 90000
  raw_tokens: 90000
  tasks: 3
  confidence: low
actuals:
  tokens: 12950   # chars/4 over the lines added under src/ (51810 chars)
  tasks: 3
  commits: 3
plan_head_before: 5cdfc0073decac0cbe19ff4efe98a89b16d448e1
plan_head_after: 27c5bcf1d70cf33b55452d8435cbd6a3e7bef881
requirements-completed: []  # DEBT-04 stays open: other 277 plans still own pending defects
completed: 2026-12-07
---

# Phase 277 Plan 10: GDPR export and audit-log CSV pagination Summary

**The GDPR Art. 15 export and the audit-log CSV now read every row up to their stated ceilings (50,000 per table, 2,000 parents, 10,000 audit rows) over a total order, and the truncation flags that could never fire before (every read stopped at PostgREST's 1000) can now fire and name themselves.**

BASE: `5cdfc0073decac0cbe19ff4efe98a89b16d448e1`.

## What was built

- **Audit CSV (task 1, tracer, `d01614359`).** The single read capped at 10,000 rows (it really returned at most 1000, because PostgREST caps every response) is now `readAllRanges({ maxRows: AUDIT_EXPORT_ROW_CAP })` on the same user-scoped client (RLS `audit_log_owner_read` still gates every page), ordered `created_at desc, id desc`, five-column select, `created_at >= 90 days ago` on every page. Past the ceiling the CSV holds the newest 10,000 rows, the response carries `X-Export-Truncated: row-cap-10000`, and the route `console.warn`s. A page error is still 500 `Failed to read audit log` with `NO_STORE_HEADERS`. BLOCK-1 docblock and inline comment rewritten in words (no quoted old call). `@audit-skip` kept.
- **GDPR direct + projected reads (task 2, `fe4ad8295`).** `totalOrderFor(spec)` plus a `TOTAL_ORDER_TIEBREAKS` map; each read is `readAllRanges` with `maxRows: EXPORT_PER_TABLE_ROW_CAP`, a fresh chain per page carrying the subject filter (`eq(user_column)` or the projected spec's `or_filter`), one `.order()` per `totalOrderFor` column, then `.range()`. `source_truncated: read.truncated || arr.length >= EXPORT_PER_TABLE_ROW_CAP`. Error strings and `FetchRowsResult` fields unchanged.
- **GDPR parent probe + indirect chunks (task 2/3, same commit and `27c5bcf1d`).** The parent-id probe pages to `EXPORT_PARENT_ID_CAP`; `parent_id_truncated = read.truncated || length >= cap`. Each `EXPORT_PARENT_ID_IN_CHUNK` chunk pages to the per-table cap over `totalOrderFor(spec)`; a chunk that reports `truncated` sets `source_truncated` and exits the loop exactly as the old cap-plus-one read did.
- **Tests (`27c5bcf1d`).** The GDPR admin doubles and the audit client double now carry PostgREST's 1000-row cap (`createPostgrestPages`); `pending/277-10.txt` removed with `git rm`.

## totalOrderFor, per manifest table

Hand-typed in `src/__tests__/gdpr-export.test.ts` (`EXPECTED_ORDER_BY_QUERIED_TABLE`, 38 queried tables) from `supabase/schema/baseline.sql`, not computed by the function under test. Tables not listed in the tiebreak map order by `getOrderColumn` alone, which is the single-column primary key `id`.

| Queried table | totalOrderFor | Why it is total (baseline constraint) |
|---|---|---|
| allocator_equity_derived | kind | PK (allocator_id, kind); the read pins allocator_id |
| allocator_preferences | updated_at, user_id | PK (user_id); updated_at alone is not unique |
| investor_attestations | attested_at, user_id | PK (user_id) |
| organization_members | joined_at, organization_id | PK (organization_id, user_id); the read pins user_id |
| user_app_roles | granted_at, role | PK (user_id, role); the read pins user_id |
| user_favorites | created_at, strategy_id | PK (user_id, strategy_id); the read pins user_id |
| portfolio_strategies | added_at, portfolio_id, strategy_id | PK (portfolio_id, strategy_id); an indirect chunk spans up to 500 portfolios, so the whole PK is the tiebreak |
| audit_log, audit_log_cold | created_at, id | created_at is not unique and the `.or()` filter spans several users; PK id is the tiebreak |
| every other manifest table (allocator_holdings, api_key_nav_marks, api_keys, bridge_outcome_dismissals, bridge_outcomes, compute_job_attempt_failures, contact_requests, csv_daily_returns, data_deletion_requests, funding_fees, match_batches, match_candidates, match_decisions, portfolio_alerts, portfolio_analytics, portfolios, position_snapshots, positions, profiles, reconciliation_reports, scenario_shares, scenarios, strategies, strategy_analytics, strategy_shares, trades, user_notes, weight_snapshots, allocation_events) | id | surrogate `id` primary key |

No manifest table needed the STOP path: every order could be made total from its constraints.

## PROOF-01 (every run, byte backups with cp/cmp, no git checkout/restore/stash)

Backups under the session scratchpad `bak277-10/` (`gdpr-export.ts.base`, `audit-route.ts.head`, `*.fixed`).

| Run | Edit | Command | RED (what failed) | GREEN after restore |
|---|---|---|---|---|
| p1 | `gdpr-export.ts` replaced by its BASE content | `npx vitest run src/__tests__/gdpr-export.test.ts` | 17 failed, among them the 277 tests: 1500 parent ids, 2001 parent ids, one chunk over 1000 rows, the 2500-row direct and projected tests, `totalOrderFor` | GDPR file green after restore |
| p2 | same BASE `gdpr-export.ts` | `npx vitest run src/__tests__/unbounded-select-census.test.ts` | 1 failed, four UNACCOUNTED LIMIT_OVER_CAP rows: `gdpr-export.ts` `spec.table` fetchRowsForSpec#1, `spec.source_table` #1, `spec.parent_table` #1, `spec.table` #2 | green after restore |
| p3 | audit route replaced by its HEAD content (old single read) | same census command | 1 failed, UNACCOUNTED `route.ts:92 audit_log GET#1 LIMIT_OVER_CAP` | green after restore; `cmp` against `audit-route.ts.fixed` empty |
| p4 | mutation n1 of `gdpr-export.ts` | `npx vitest run src/__tests__/gdpr-export.test.ts` | 5 failed (total-order table, `totalOrderFor`, PK coverage, `.or()` on every page, projected 2500 rows) | restored |
| p5 | mutation n3 (chunk loop stops accumulating) | same | 1 failed: NEW-C16-10 memory-bound test | restored; the committed code carries `chunkRead.truncated \|\| aggregated.length > cap` |
| p6 | mutation n4 of the audit route (truncation header) | `npx vitest run src/app/api/me/audit-log/export/route.test.ts` | 1 failed: Test 9b, the 10,000-row ceiling and `X-Export-Truncated` | restored |

Final `cmp` of the audit route against its fixed backup is empty. The `gdpr-export.ts.fixed` backup predates the last committed edit (the `chunkRead.truncated ||` early exit, see p5); the committed file is the reference and the tree is clean at `27c5bcf1d`.

## Verification at HEAD `27c5bcf1d`

- Plan targeted tests (gdpr-export, redaction, coverage-hook, route, schema, unbounded-select-census, audit route, no-store-coverage, limiter-ordering, audit-coverage): **10 files passed, 208 tests passed, 3 skipped** (the `HAS_LIVE_DB` block, which needs a live database).
- `npx tsc --noEmit`: exit 0. `npx eslint` on `gdpr-export.ts`, the audit route and the three edited test files: exit 0.
- `grep -c ".limit(10000)"` on the route: 0. `grep -c ".limit(EXPORT_"` on `gdpr-export.ts`: 0. `readAllRanges` present in both files; `X-Export-Truncated` present in the route.
- `pending/277-10.txt` absent; `git diff --quiet 5cdfc0073 HEAD -- scripts/unbounded-select-census/ledger-ts.txt` succeeds (ledger untouched).

### Full-suite status (the plan's "full `npx vitest run` exits 0" is NOT met literally)

Fail loud: the full `npx vitest run` in this worktree exits 1. It was run three times and the failing set changed from run to run:

- The first full run was red on `pending/277-10.txt` being tracked-but-unreadable (drift-check-scripts, check-demo-credential-digests, the tracked-file count); that was my own deletion being in the wrong state and is gone after `git rm` (no `277-10` reference remains in the second full run).
- The second full run (`p277-10-full2.log`) still had 14 failing files, mostly `Test timed out in 5000ms` under load (ci-anti-skip-gate, drift-check-scripts, supabase-migrate-test-first, oneaccountonce-delete-sql-exec and others).
- Re-running those 14 files together at HEAD gave 6 failing files; re-running the 6 files that failed (ci-apt-bounded, ci-docs-path-filter, mutation-annotation-parser, mutation-runner-floors, compute.conventions, return-stats.single-source) at HEAD and, in a throwaway detached worktree at BASE, gave the **same result**: 5 files pass, and only `src/lib/factsheet/compute.conventions.test.ts` fails with 2 FROZEN snapshot mismatches (fixtures B and C). That failure is identical at BASE `5cdfc0073` and unrelated to this plan (factsheet compute snapshots). The throwaway worktree was removed.
- Logged, not fixed (out of scope): `compute.conventions.test.ts` 2 snapshot failures, pre-existing at BASE; load-induced timeouts in the long-running CI-contract tests when 14+ files run concurrently.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Chunk loop early exit did not see a truncated chunk**
- **Found during:** Task 3 mutation check (p5)
- **Issue:** after the move to paged reads a chunk past the per-table cap reports `truncated` rather than carrying cap + 1 rows, so the `aggregated.length > cap` break alone would keep reading further chunks.
- **Fix:** break on `chunkRead.truncated || aggregated.length > EXPORT_PER_TABLE_ROW_CAP`, preserving the NEW-C16-10 memory bound.
- **Files modified:** `src/lib/gdpr-export.ts`
- **Commit:** `27c5bcf1d` (the committed state is what is on the branch; see the cmp note above)

### Plan items not needed

- `src/__tests__/gdpr-export-route.test.ts` and `src/__tests__/gdpr-export-schema.test.ts` are listed in `files_modified` but needed no edit: they pass unchanged, so the bundle JSON shape and the route's refusal to mint a URL on `fetch_error` are proven unchanged.

## Notes

- The `HAS_LIVE_DB` block of `route.test.ts` was left alone as the plan said. Its Test 10 re-implements the query chain against a live database instead of calling the route, so it does not exercise the new paged read; it is skipped here (no live DB).
- The `X-Export-Truncated` header is readable by the existing `fetch` in `AuditLogSubsection.tsx`; surfacing it in the profile UI is not in this phase.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or trust-boundary file access: both reads keep their subject filter on every page (asserted from the doubles' call logs), and the audit read stays on the user-scoped client under RLS.

## Self-Check: PASSED

- Commits `d01614359`, `fe4ad8295`, `27c5bcf1d` are ancestors of HEAD.
- `src/lib/gdpr-export.ts`, `src/app/api/me/audit-log/export/route.ts` and the three edited test files exist; `scripts/unbounded-select-census/pending/277-10.txt` is absent.
