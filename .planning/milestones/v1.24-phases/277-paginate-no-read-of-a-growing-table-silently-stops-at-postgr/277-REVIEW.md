---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
reviewed: 2026-12-09T16:17:24Z
reviewed_at_sha: a0576db02
depth: deep
files_reviewed: 33
files_reviewed_list:
  - analytics-service/routers/cron.py
  - analytics-service/routers/match.py
  - analytics-service/routers/portfolio.py
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/match_eval.py
  - analytics-service/services/okx_archive_fills_chain.py
  - analytics-service/services/position_reconstruction.py
  - analytics-service/tests/test_unbounded_select_census.py
  - analytics-service/tests/fake_postgrest.py
  - src/lib/read-all-pages.ts
  - src/lib/queries.ts
  - src/lib/gdpr-export.ts
  - src/lib/discovery/shared-account-partners.ts
  - src/app/(dashboard)/admin/page.tsx
  - src/app/(dashboard)/strategies/page.tsx
  - src/app/(marketing)/page.tsx
  - src/app/api/admin/match/allocators/route.ts
  - src/app/api/admin/partner-import/route.ts
  - src/app/api/cron/cleanup-ack-tokens/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/app/api/cron/sync-funding/route.ts
  - src/app/api/me/audit-log/export/route.ts
  - scripts/unbounded-select-census/scan.ts
  - scripts/unbounded-select-census/policy.ts
  - scripts/unbounded-select-census/judge.ts
  - scripts/unbounded-select-census/run.ts
  - scripts/unbounded-select-census/ledger-ts.txt
  - scripts/unbounded-select-census/ledger-py.txt
  - src/__tests__/unbounded-select-census.test.ts
  - src/test/helpers/postgrest-pages.ts
  - src/app/(dashboard)/profile/components/AuditLogSubsection.tsx
  - src/lib/gdpr-export-manifest.ts
findings:
  critical: 0
  warning: 5
  info: 9
  total: 14
  necessity: 0
status: issues_found
---

# Phase 277: Code Review Report

**Reviewed:** 2026-12-09T16:17:24Z (HEAD `a0576db02`, scope `git diff 4001a44b2..HEAD -- . ':!.planning'`)
**Depth:** deep
**Files Reviewed:** 33 (the production and gate files in the brief, plus three files read to trace a call: `AuditLogSubsection.tsx`, `gdpr-export-manifest.ts` and the two test doubles). The other test files in the diff were treated as supporting evidence only.
**Status:** issues_found

Severity map: CRITICAL/HIGH go under `critical`, MEDIUM under Warnings (`WR-`), and LOW/INFO under Info (`IN-`). Each MEDIUM is tagged **user-facing / data-integrity** or **non-user-facing**, per the repo's fixer-round rule.

## Summary

The pagination mechanics hold up under adversarial tracing. `readAllPages` and `readAllRanges` (`src/lib/read-all-pages.ts`) stop on an EMPTY page, advance the offset by the rows actually returned, and treat a failed page, a null body and the page ceiling as errors. They never return a prefix as the whole, and `maxRows` reads one row past the cap. Every touched TS site builds a fresh chain per page, keeps its filters and select string on every page, and pages over a total order:
- keyset on the uuid PK for the cron sweeps and catalogue reads;
- offset over `(order col, PK tiebreak)` for exports and admin queues.

The GDPR tiebreak map checks out against `baseline.sql` (every id-less table's PK, or an `id`). Other things verified:
- **Cron and anon reads:** the cron `total_candidates` is now the drained total. M-0916 stable codes are in place on `reconcile-strategies` and `cleanup-ack-tokens`. The anon `id` and `aum` reads are covered by `GRANT SELECT("id")` on `strategies` (`baseline.sql:20746`).
- **cleanup-ack-tokens:** the null-count check fails loud.
- **Python sites:** every one goes through `paginated_select` with a total order. `position_snapshots_unique_per_day` is exactly `(strategy_id, snapshot_date, symbol, side)` with all columns NOT NULL. `token_price_history` has PK `(symbol, asof)`. `match_decisions`, `match_batches`, `contact_requests`, `strategy_keys` and `allocation_events` all have a uuid `id` PK.
- **Live gates:** both pass at HEAD.
  - TS: vitest, 2/2.
  - Python: `files scanned=151 candidates=177 unbounded=49 limit_over_cap=0 ledger rows=49 pending rows=0 residuals={'limit-at-cap': 6, 'limit-unresolved': 8}`.

No CRITICAL or HIGH was proven. The MEDIUM findings fall into three groups:
1. **One user-facing truncation.** The audit-log CSV is now cut at 10,000 rows instead of 1,000. The cut is named only in a response header the client never reads (WR-01).
2. **Gate strictness and false negatives.** The Python gate still honours `pending/*.txt`, because plan 277-14 has not executed (WR-02). Both scanners accept an embedded-resource `.limit(n, { referencedTable })` as a root bound, which I confirmed by probing (WR-03).
3. **Consequences of un-truncating that were recorded but never routed.** The cron enqueue fan-out now has unbounded concurrency (WR-04). The GDPR indirect read's memory ceiling doubled behind a stale comment (WR-05).

Gate false negatives were PROBED, not inferred. I fed planted sources through the real `scanSource` (TS) and `scan_source` (Python). Results: `.limit(5 * 1000)`, a function-local `const CAP = 5000`, `.range(off, off + 4999)`, an embedded-resource limit, a builder variable shadowed in a nested function, and a bound in one branch only were all ACCEPTED, on both layers where the shape applies. `Promise.all([...select()])`, a returned builder, and a `.from()` split from its `.select()` were correctly UNBOUNDED.

Necessity: `$HOME/.claude/gsd-core/references/necessity-review.md` was read. No necessity finding is reported.

## Warnings

### WR-01: The audit-log CSV is still silently truncated from the user's point of view [MEDIUM, user-facing / data-integrity]

**File:** `src/app/api/me/audit-log/export/route.ts:107-135`, `src/app/(dashboard)/profile/components/AuditLogSubsection.tsx:35-58`
**Issue:** The route now pages up to `AUDIT_EXPORT_ROW_CAP = 10000` and, past it, sets `X-Export-Truncated: row-cap-10000` and logs a server warning. The only client is `AuditLogSubsection.handleDownload`. It reads `res.ok`, `res.blob()` and `Content-Disposition`, never the truncation header (grep: no reader of `X-Export-Truncated` outside the route and its test). The user clicks "Download CSV (last 90 days)", which the UI copy offers "for your records or compliance review", and gets a file that looks whole and holds only the newest 10,000 rows. CONTEXT's rule for a limit at or above the cap is "fail loud or report truncation by name. It never treats the page as whole". Here the name reaches a header and a log line, not the person holding the file. The defect class is the same as before the phase. Only the threshold moved from 1,000 to 10,000.
**Fix:** Surface the header in the client. A same-origin `fetch` can read custom response headers.
```tsx
const truncated = res.headers.get("X-Export-Truncated");
// ...after triggering the download:
if (truncated) setNotice("This file holds the newest 10,000 audit events of the last 90 days; older events in the window are not included.");
```
Alternatively, have the route write a final CSV comment line naming the cut, so the truncation travels with the file.

### WR-02: The Python gate still lets a `pending/*.txt` file excuse UNBOUNDED and LIMIT_OVER_CAP findings (plan 277-14 not executed) [MEDIUM, non-user-facing]

**File:** `analytics-service/tests/test_unbounded_select_census.py:110`, `:114`, `:438`, `:498-571`, `:636-643`
**Issue:** `live_census` globs `scripts/unbounded-select-census/pending/*.txt` (`:639-641`). `judge` lets a pending row with verdict `UNBOUNDED` or `LIMIT_OVER_CAP` consume a matching finding (`:532-536` for LIMIT_OVER_CAP, `:549-552` for UNBOUNDED). Pending files carry no `ENTRY_COUNT`. So a contributor who drops a one-line pending file next to a new growth-table read turns the Python gate green, and that includes a limit-over-cap read, which the ledger itself refuses as NOT LEDGERABLE. This contradicts CONTEXT ("Defect sites are fixed, not ledgered") and the gate's own docstring promise that only `ledger-py.txt` is the expectation. The TS gate removed its pending reader in 277-13. The Python half was split into `277-14-PLAN.md`, which has no SUMMARY at HEAD. `pending/` is currently absent, so the live gate is green, but the shipped gate has the backdoor.
**Fix:** Execute plan 277-14 before the phase ships: delete `PENDING_VERDICTS`, `PENDING_DIR`, the `pending` parameter of `judge` and the `live_census` glob, and run its S1-py strictness proof. Until then, treat the Python gate as non-strict.

### WR-03: Both scanners accept an embedded-resource limit as a bound on the root rows [MEDIUM, non-user-facing]

**File:** `scripts/unbounded-select-census/scan.ts:334-342` (`acceptedBy`), `analytics-service/tests/test_unbounded_select_census.py:369` (`names & BOUND_METHODS`)
**Issue:** `acceptedBy` accepts the chain as soon as any method name is in `BOUND`, whatever its arguments. In postgrest-js, `.limit(n, { referencedTable: "x" })` (and `.range(a, b, { referencedTable })`) limits only the EMBEDDED rows of `x`. The root select stays unbounded and PostgREST still cuts it at 1000. The same holds in Python for `.limit(n, foreign_table="x")`. Probed:
- TS `sb.from("strategies").select("*, strategy_analytics(*)").limit(1, { referencedTable: "strategy_analytics" })` gives `kind: accepted, via: ["syntax"]`.
- Python `....limit(1, foreign_table='strategy_analytics')` gives `BOUNDED syntax`, and it does not even record a residual.

This shape is a real idiom in this codebase. `src/lib/queries.ts:765-768` describes scoping an embed "via PostgREST's referencedTable order+limit modifiers", so a future catalogue read written that way would pass the gate unbounded. Nothing in the scanner header's "WHAT IT CANNOT SEE" list names it, so a green gate overstates what it proves.
**Fix:** In `acceptedBy` (TS), skip a `limit`/`range` whose last argument is an object literal with a `referencedTable` or `foreignTable` property. In `scan_source` (Python), skip a `limit`/`range` call carrying a `foreign_table` or `referenced_table` keyword. Add a red fixture per layer.

### WR-04: The cron sweeps now fire one RPC per candidate with no concurrency cap, and the drained total is unbounded (recorded, never routed) [MEDIUM, non-user-facing]

**File:** `src/app/api/cron/sync-funding/route.ts:111-118`, `src/app/api/cron/reconcile-strategies/route.ts:104`
**Issue:** Before this phase, the truncation capped `rows` at 1000, so `Promise.allSettled(rows.map(rpc))` launched at most 1000 concurrent `enqueue_compute_job` requests. After the phase `rows` is the full drained set, up to `READ_ALL_MAX_PAGES x 1000 = 100,000`, and every RPC is in flight at once. undici's default agent does not cap connections per origin, so the load lands on PostgREST and the pooler in one burst, inside a single Vercel invocation. Failures are counted (`failed`, `errors_total`), so they are not silent. But at scale a sweep can fail most of its enqueues and run past its time budget. `277-08-SUMMARY.md:140` records it ("2500 concurrent RPCs instead of 1000. A concurrency cap would be a separate change"), and RESEARCH Pattern 2 flagged it. It is not booked in any phase or `TODOS.md` entry.
**Fix:** Run the enqueue in bounded batches, for example slices of 50 with `allSettled` per slice, keeping the envelope arithmetic on `rows`. If it is left as is, book it with an owner rather than leaving it only in a SUMMARY.

### WR-05: The GDPR indirect read's real memory ceiling is now 2 x `EXPORT_PER_TABLE_ROW_CAP` rows per spec, and the comment still claims cap + one chunk [MEDIUM, non-user-facing]

**File:** `src/lib/gdpr-export.ts:1300-1301` (comment), `:1313-1340`
**Issue:** Each parent-id chunk is now a paged read with `maxRows: EXPORT_PER_TABLE_ROW_CAP` (50,000). The early exit fires only when the aggregate EXCEEDS the cap. A first chunk of exactly 50,000 rows does not exit, and the second chunk can add up to another 50,000 before `aggregated.length > CAP` breaks, so about 100,000 `select *` rows sit in memory per indirect spec. `EXPORT_FETCH_CONCURRENCY = 10` specs run concurrently (`:643-646`). Before this phase, the 1000-row server cap made all of this theoretical, which is why NEW-C16-10's "~600MB heap ... DoS amplification" analysis never bit. With paging the cap is real, so the ceiling is real too, and the code comment ("Memory ceiling is now cap + EXPORT_PARENT_ID_IN_CHUNK x max_row_width") is wrong. The failure is loud (an OOM or 500 for a heavy user's Art. 15 export), not a wrong answer. The magnitude is unmeasured.
**Fix:** Give each chunk only the remaining budget, so the ceiling stays at cap + one page:
```ts
const chunkRead = await readAllRanges({
  label: `gdpr-export indirect ${spec.table}`,
  maxRows: EXPORT_PER_TABLE_ROW_CAP - aggregated.length, // >= 0; 0 still probes one page and reports truncated
  fetchRange: ...
});
```
Then correct the comment. The current early exit already prefers earlier chunks over a strict global sort, so this changes no retained-row semantics beyond what the code has today.

## Info

### IN-01: Builder-variable following merges same-named identifiers across nested functions (shadowing) [LOW]

**File:** `scripts/unbounded-select-census/scan.ts:207-220` (`referencesOf`), `:362-364`; `analytics-service/tests/test_unbounded_select_census.py:271-273`
**Issue:** `referencesOf(scope, name)` walks the whole enclosing function, nested functions included, with no binding check. A builder named `q` in an inner closure therefore lends its `.limit()` to an outer, unbounded `q`. Probe: an outer `const q = sb.from("trades").select("*"); await q;` plus an inner `const q = other.from("x").select("*"); return q.limit(1)` gives `trades` `accepted, via: ["syntax","var","escapes"]`. Python's `ast.walk(scope)` has the same behaviour. The header names branch-merging but not shadowing.
**Fix:** Stop the reference walk at a nested function that declares the same name, or at minimum add it to the "cannot see" header.

### IN-02: Unresolved and at-cap limits are accepted, and their counts are printed but not pinned [LOW, recorded decision]

**File:** `scripts/unbounded-select-census/scan.ts:411-422`, `src/__tests__/unbounded-select-census.test.ts:70-76`
**Issue:** `.limit(5 * 1000)`, `.limit(localConst)` and `.range(off, off + 4999)` all resolve to "unresolved" and are accepted, on both layers (probed). `.limit(1000)` with no reach check is accepted as `limit-at-cap`. This follows the recorded 277-01 plan decision (`277-01-PLAN.md:61`, under CONTEXT's lock that `.limit` and `.range` are accepted). It does mean a new over-cap read written with an expression slips through. The test prints `limit-at-cap=6 limit-unresolved=6`, but nothing fails when either count grows.
**Fix (cheap, within the decision):** Pin the two residual counts as exact-equal, the way `ENTRY_COUNT` is pinned, so a new residual shows up in review. Separately, `rowsOf` could compute `to - from + 1` when `to` is `from + k`.

### IN-03: The audit-log export's offset pages run newest-first, so a concurrent insert repeats a row at each later page boundary [LOW]

**File:** `src/app/api/me/audit-log/export/route.ts:107-117`
**Issue:** Offset paging over `created_at desc, id desc` on an append-only table is the worst case for offset: a row inserted for the user while the 10-page read is running shifts every later page by one and duplicates a boundary row in the CSV. RESEARCH Pitfall 2 accepts offset for point-in-time exports, but this export is not point-in-time.
**Fix:** Capture `const asOf = new Date().toISOString()` once and add `.lte("created_at", asOf)` to every page. Or keyset on `(created_at, id)`.

### IN-04: The admin queue reads and allocator-roster dependent reads use offset paging over newest-first orders [LOW]

**File:** `src/app/(dashboard)/admin/page.tsx:60-110`, `src/app/api/admin/match/allocators/route.ts:134-172`
**Issue:**
- **Admin queues:** a signup during the read duplicates a card (React key collision).
- **Allocator roster:** `match_batches` is pruned by `_retention_sweep`, and a delete mid-read shifts later pages BACK, which skips a row. If the skipped row is an allocator's newest batch, that allocator shows its previous batch.

Both are admin-only and transient.
**Fix:** Keyset these reads (`readAllPages` on `id`, then the existing JS sort), as was done for `contact_requests` and `allocation_events`.

### IN-05: `paginated_select` reuses one builder, and postgrest-py's `range()` appends rather than replaces, so it relies on PostgREST's last-value-wins [INFO, pre-existing]

**File:** `analytics-service/services/db.py:515-522` (not in the diff, but every Python fix rests on it)
**Issue:** postgrest-py `range()` does `self.request.params = self.request.params.add("offset", ...)` (checked in the installed 2.31.0, `base_request_builder.py`). It mutates the builder in place, so page N sends N `offset` and N `limit` parameters. This works only because PostgREST builds its range map with `HashMap.fromList`, where the last value wins. `tests/fake_postgrest.py:202-203` REPLACES `_range`, so no test exercises the accumulation, and I found no live-PostgREST test that drains more than one page through this helper. The pinned version is 2.33.0, which I did not inspect.
**Fix:** None required for this phase. Rebuilding the builder per page, or a live-lane test draining 3 pages, would turn this from assumed into proven.

### IN-06: The rebalance-drift alert now reads the portfolio's entire weight history on every analytics compute [LOW, performance]

**File:** `analytics-service/routers/portfolio.py:1622-1629`
**Issue:** Correctness is now right: the newest row per strategy can no longer be cut. But the read grows linearly with portfolio age, for example 100 strategies over 2 years is about 73 sequential requests per compute, to keep one row per strategy. RESEARCH T2-2 suggested a `snapshot_date` window.
**Fix:** Add `.gte("snapshot_date", <today - N days>)` under the paged read, with N comfortably above the snapshot cadence.

### IN-07: The default page ceiling with `maxRows` assumes the server returns full 1000-row pages [INFO]

**File:** `src/lib/read-all-pages.ts:147-151`
**Issue:** With `maxRows: 50_000` the ceiling is `max(100, 51) = 100` requests. If hosted `max_rows` ever drops below 1000, for example to 500, the offset reader needs 101 pages to reach 50,001 rows and fails with "read exceeded 100 pages". It fails loud, never silent. Noted because the module's own rationale for the empty-page stop is exactly a sub-1000 server cap.
**Fix:** Optional. Derive the ceiling from `maxRows` alone (`maxRows + 1` requests as an upper bound) when `maxRows` is set.

### IN-08: The `admin/usage` `profiles` ledger row rests on an external, unpinned bound [INFO]

**File:** `scripts/unbounded-select-census/ledger-ts.txt` (row `src/app/(dashboard)/admin/usage/page.tsx  profiles  AdminUsagePage  1  IN`), `src/app/(dashboard)/admin/usage/page.tsx:63-68`
**Issue:** The id list is the `(distinct_id, day)` rows of a HogQL query with no `LIMIT`, bounded only by PostHog's default row limit, which "this repo does not pin" (the row's own note). It grows with 14-day active users. The read also discards `error`, which is pre-existing. Today PostHog's default keeps it small.
**Fix:** Add an explicit `LIMIT` to the HogQL query in `src/lib/admin/usage-metrics.ts` and cite it in the ledger note.

### IN-09: The Python offset paging of fills is not a snapshot read [LOW, accepted decision]

**File:** `analytics-service/services/position_reconstruction.py:381-389`
**Issue:** For a strategy with more than 1000 fills, `_fetch_fills` is now several statements. A trade inserted with an older timestamp, or a trades scrub deleting rows, between two pages repeats or skips a fill, and FIFO reconstruction would count it twice or drop it. Under 1000 fills the read is still a single page. CONTEXT chose `paginated_select` (offset) for Python, so this is accepted. It is noted because the position math is a money path.
**Fix:** Optional hardening: de-duplicate `fills` by `id` after the read.

---

_Reviewed: 2026-12-09T16:17:24Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunter (round 1, run alongside this review)

- SFH-M1 (MEDIUM, user-facing): `src/app/api/me/audit-log/export/route.ts:128-147` signals truncation only via `X-Export-Truncated: row-cap-10000`; the only client `src/app/(dashboard)/profile/components/AuditLogSubsection.tsx:35-60` (`handleDownload`) never reads it. User gets a CSV that looks complete. Fix: read the header in handleDownload and show a visible note ("Only the newest 10,000 events are included."), or suffix the filename server-side.
- SFH-M2 (MEDIUM, user-facing admin): `src/app/api/admin/match/allocators/route.ts:192-201` — a failed `allocator_preferences` or `match_decisions` page is only console.error'd; response 200 with null archetype/notes/last-intro for the failed chunk(s). Fix: return 500 like the match_batches branch, or return `degraded: [...]` and surface it.
- SFH-M3 (MEDIUM, user-facing): `src/app/(dashboard)/strategies/page.tsx:697-702` (rendered ~:1528) — a failed contact_requests page leaves introRequests [] and the PendingIntros block vanishes with no note. Fix: `introsLoadFailed` flag + small inline notice where PendingIntros sits.
- SFH-M4 (MEDIUM, gate integrity): census gate can silently accept reads: (a) `evalNum` (scripts/unbounded-select-census/scan.ts:277) and `_eval_int` (analytics-service/tests/test_unbounded_select_census.py:171) handle only literals/constants/+/-; `.limit(5 * 1000)`, function-local const, etc. become ungated `limit-unresolved`; (b) builder-variable methods merge by name across the whole function ignoring block scope and table-handle reuse (`const t = s.from("a"); await t.select("*"); await t.select("*").limit(3)` → accepted; same-named `q` in sibling blocks → accepted), same in Python; (c) ledger class is a label only (PS not enforced against time-driven-writer tables; portfolio_alerts UIS rows admit a time-driven stream); (d) the Python gate still honours `scripts/unbounded-select-census/pending/*.txt` (removed by plan 277-14 — verify after merge). Fix: handle `*`; gate (or pin counts of) `limit-unresolved` outside a paginator; merge builder variables only within the declaring block and split per `.select` call; drop the pending path in Python.
- Out of diff, pre-existing (MEDIUM data-integrity, ROUTE not fix): `analytics-service/services/position_reconstruction.py:~867` funding_fees loop pages `.order("timestamp").range()` — not a total order (shared 8-hourly timestamps) → rows can be skipped/duplicated across pages, changing funding_pnl.

LOW (record only): audit_log offset paging can repeat a boundary row under concurrent inserts; `_read_cached_prices` except→{} with warning; getAllocationEvents [] after Sentry; partner-import 500 bodies carry raw PostgREST text (admin, pre-existing); cron.py `portfolio_recomputes_error` puts `{exc}` in response (pre-existing); shared-account-partners fails closed to no notices; readAllPages does not catch a throwing fetchPage.

## Fixer round 1 scope (orchestrator, 2026-12-09)

Three user-facing MEDIUMs (WR-01 = SFH-M1, SFH-M2, SFH-M3), so every MEDIUM+ is fixed this round, split by topic:

- **Fixer A, TS surfaces:** WR-01/SFH-M1 (audit-log export truncation visible to the user), SFH-M2 (allocators route: a failed allocator_preferences or match_decisions page is not a silent 200 with nulls), SFH-M3 (strategies page: a failed intros read shows a visible notice), WR-04 (cron enqueue concurrency cap in sync-funding and reconcile-strategies), WR-05 (GDPR indirect read passes the remaining budget as maxRows; fix the comment).
- **Fixer B, Python data-integrity:** the adjacent `position_reconstruction.py` funding_fees loop (`.order("timestamp").range()` is not a total order) gets a unique tiebreak; in scope because it is the same class DEBT-04 closes (a paged read that silently skips or repeats rows).
- **Fixer C, census gate (after plan 277-14 merges):** WR-03 (embedded-resource `.limit(…, {referencedTable})` / `foreign_table=` is not a bound on the root read, both scanners), SFH-M4(a) (evaluate `*`; pin the `limit-unresolved` and `limit-at-cap` residual counts so a new one fails), SFH-M4(b) (builder variables merged only within the declaring block/function, and a reused table handle does not let a bounded later chain excuse an unbounded earlier one; both scanners), SFH-M4(c) (a ledger class claim the gate can check is checked: `PS` refused for a declared time-driven-writer table list; the portfolio_alerts UIS rows re-justified or fixed), WR-02/SFH-M4(d) (confirm 277-14 removed the Python pending path).

LOW/INFO findings are recorded here only and not fixed (repo rule).
