---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
round: 2
reviewed: 2026-12-09T19:55:00Z
reviewed_at_sha: 75ff8ac95
round_1_sha: a0576db02
depth: deep
files_reviewed: 24
files_reviewed_list:
  - src/app/(dashboard)/profile/components/AuditLogSubsection.tsx
  - src/app/(dashboard)/strategies/page.tsx
  - src/app/api/admin/match/allocators/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/app/api/cron/sync-funding/route.ts
  - src/app/api/me/audit-log/export/route.ts
  - src/components/admin/MatchQueueIndex.tsx
  - src/components/degrade/DegradeLine.tsx
  - src/lib/degrade-warnings.ts
  - src/lib/gdpr-export.ts
  - src/lib/queries.ts
  - src/lib/read-all-pages.ts
  - scripts/unbounded-select-census/scan.ts
  - scripts/unbounded-select-census/policy.ts
  - scripts/unbounded-select-census/judge.ts
  - scripts/unbounded-select-census/ledger-ts.txt
  - scripts/unbounded-select-census/ledger-py.txt
  - src/__tests__/unbounded-select-census.test.ts
  - analytics-service/tests/test_unbounded_select_census.py
  - analytics-service/services/position_reconstruction.py
  - analytics-service/tests/test_position_reconstruction_funding.py
  - analytics-service/routers/portfolio.py
  - src/__tests__/gdpr-export.test.ts
  - src/__tests__/degrade-warning-scan.test.ts
findings:
  critical: 0
  warning: 2
  info: 8
  total: 10
  necessity: 0
status: issues_found
---

# Phase 277: Code Review Report, Round 2

**Reviewed:** 2026-12-09 at HEAD `75ff8ac95`. Fix scope: `git diff 03e6d7164..HEAD -- . ':!.planning'` (fixers A, B, C and D, plus plan 277-14). Re-scan scope: `git diff 4001a44b2..HEAD -- . ':!.planning'`.
**Depth:** deep
**Status:** issues_found (2 MEDIUM, 8 LOW/INFO)

Severity map is the same as round 1. MEDIUM goes under Warnings (`R2-WR-`) and LOW/INFO under Info (`R2-IN-`). Each MEDIUM is tagged user-facing / data-integrity or not.

## Summary

Nine of the ten round-1 MEDIUM items are fully resolved. One is resolved for TS but only partly for Python (WR-03). One fix (WR-05) has its own side effect: it brings back the per-chunk "remaining budget" shape that an earlier audit fix (NEW-C16-07) removed as incorrect. The NEW-C16-07 paragraph that calls that shape incorrect is still in the same function. Round 1 suggested this fix and said it "changes no retained-row semantics beyond what the code has today". That claim was wrong (R2-WR-01).

Evidence gathered at HEAD:
- **Tests:** `vitest run` over the ten fix-touched TS test files: 10 files, 399 passed, 1 skipped. `tsc --noEmit -p .` exits 0. `eslint` on the touched production files is clean. `pytest tests/test_unbounded_select_census.py tests/test_position_reconstruction_funding.py`: 100 passed.
- **Python live census:** `files scanned=151 candidates=177 findings=49 (UNBOUNDED 49, LIMIT_OVER_CAP 0) accepted=128 ledger rows=49 residuals={'limit-at-cap': 6, 'limit-unresolved': 8}`.
- **Scanner probes:** both scanners were PROBED with planted sources through the real `scanSource` (TS, run with tsx) and `scan_source` (Python). The results are cited per finding. The Python probe ran on the main checkout's venv, which has postgrest-py 2.31.0, while the pin is 2.33.0. The 2.33.0 `range` signature was not read.

Necessity: `necessity-review.md` was read. No standalone necessity finding. One condition that is now unreachable is folded into R2-WR-01, because whether it stays dead depends on how that finding is fixed.

## Round-1 MEDIUM items: resolved or not

| Item | Verdict | Evidence |
|---|---|---|
| WR-01 = SFH-M1 (audit-log CSV truncation invisible) | **Resolved** | `AuditLogSubsection.tsx:47` sets `truncated` from `res.headers.get("X-Export-Truncated")`. `:108-115` renders a visible `role="status"` line. The flag resets on each download (`:35`). Test 10 covers both directions. |
| WR-02 = SFH-M4(d) (Python gate honours `pending/*.txt`) | **Resolved** | Neither `test_unbounded_select_census.py` nor the TS census sources contain any pending-file reader or constant (checked with grep, case-insensitive). The `pending/` directory is gone. `judge` (`:602`) reads ledger rows only. The ledger header (`ledger-py.txt`) now says it is the only row source. |
| WR-03 (embedded-resource limit accepted as a root bound) | **TS resolved. Python partly resolved.** | TS: `isEmbeddedBound` (`scan.ts:154-165`). Probed: `.limit(1, { referencedTable })`, `.range(0, 9, { referencedTable })` and `.limit(5, o)` (non-literal options) are all UNBOUNDED. Python: the keyword form is UNBOUNDED, but the positional `range(0, 9, "x")` is still accepted. See **R2-WR-02**. |
| WR-04 (unbounded enqueue concurrency) | **Resolved** | `ENQUEUE_BATCH_SIZE = 50`, with `allSettled` per slice in both cron routes. `results` stays index-aligned with `rows`. The tests assert a peak of exactly 50 in flight with 2500 candidates and an unchanged envelope. See R2-IN-07 for a side note. |
| WR-05 (GDPR indirect read memory ceiling) | **Memory resolved. New defect introduced.** | `maxRows: EXPORT_PER_TABLE_ROW_CAP - aggregated.length` (`gdpr-export.ts:1323`). A budget of 0 probes one page and reports `truncated` (traced through `readLoop`, `read-all-pages.ts:173-182`). The retained-row selection is now worse. See **R2-WR-01**. |
| SFH-M2 (allocators route: a failed prefs/intros page gave a 200 with nulls) | **Resolved** | `route.ts:178-191`: any failed dependent read now returns the stable 500/503 envelope. The raw error is logged only (M-0916). The only consumer, `MatchQueueIndex.tsx:63-66`, turns `!ok` into its visible error state. |
| SFH-M3 (strategies page: intros block vanishes on a failed read) | **Resolved** | The `introsUnreadable` flag renders the registry line `strategies.intros-unreadable` through `DegradeLine` (`page.tsx:1531-1541`, testid at `:1533`). The line is registered in `degrade-warnings.ts`, its sample is in `degrade-warnings.test.tsx`, and the scan ledger row and its reason are updated. `DegradeLine` defaults to a `span`, so the `<p>` wrapper nests validly. |
| SFH-M4(a) (`*` not evaluated, residuals ungated) | **Resolved** | `evalNum`/`_eval_int` handle `*`. Probed: `.limit(5 * 1000)` is LIMIT_OVER_CAP, rows=5000, on both layers. Residuals are pinned EXACTLY: TS `{limit-at-cap: 6, limit-unresolved: 6, paginator: 28}` (`unbounded-select-census.test.ts:53`) and Py `{limit-at-cap: 6, limit-unresolved: 8}` (`:123`). Both pins fail in either direction. |
| SFH-M4(b) (variable merging by name; handle reuse) | **Mostly resolved** | TS uses binder symbols (`checkerOf`/`variableOf`). Python uses `_binds`/`_loads`. Probed on TS: a shadowed `q` in a nested function, same-named `q` in sibling blocks, a reused table handle, and an arrow parameter shadow are now each judged on their own, with the unbounded one flagged. The other branch of an `if` is excluded on both layers. Gaps remain: an alias of a handle (R2-IN-01), a new false positive (R2-IN-02), and switch/try/ternary merging (R2-IN-03). |
| SFH-M4(c) (ledger class claims unchecked) | **Resolved** | `PS` is refused on `TIME_DRIVEN_TABLES` in both judges (`judge.ts:122-128`, `test_unbounded_select_census.py:616-624`), with red and green tests. The TS `portfolio_alerts` reads are now paged and their two UIS rows removed. The Python `portfolio_alerts _generate_alerts UIS` row was re-justified, and the justification checks out against `portfolio.py`: the `alerts` list holds only the five generic types, `rebalance_drift` is handled in its own block from `:1575` with its own `limit(1)` probe, and `portfolio_alerts_dedup_unacked` (`baseline.sql:17519`) is unique on `(portfolio_id, alert_type)` with `rebalance_drift` excluded. Completeness of the list: R2-IN-04. |
| funding_fees offset pages not a total order (out of diff, routed in) | **Resolved** | `position_reconstruction.py:874-875` is `.order("timestamp").order("id")`, and `funding_fees_pkey` is `("id")` (`baseline.sql:16836`). The new `_TieFlippingDb` test reverses the stored order on every execute. `FakeQuery` applies every order key (`fake_postgrest.py:194-195,237-238`), so with only `timestamp` the 1200 tied rows would skip and repeat across the page boundary. The test can fail. |

## Warnings

### R2-WR-01: The WR-05 fix brings back the per-chunk remaining budget that NEW-C16-07 removed as incorrect. A truncated GDPR indirect table now keeps a chunk-ordered subset, not the global first `cap` rows [MEDIUM, data-integrity (Art. 15 export content when one indirect table holds more than 50,000 rows; the cut is still flagged)]

**File:** `src/lib/gdpr-export.ts:1323` (the new `maxRows`), `:1269-1288` (the NEW-C16-07 paragraph, unchanged), `:1301-1312` and `:1338-1343` (the new comments)
**Issue:** The NEW-C16-07 paragraph in this same function says: "pre-fix, the loop used `remainingBudget` (= cap - aggregated.length) as the per-chunk LIMIT and short-circuited early once the running total hit the cap. This is INCORRECT for >1 chunk ... violating the H-0456 determinism contract". It then states the contract the fix restored: "the retained subset matches a single global `ORDER BY orderCol LIMIT cap`". The WR-05 fix reinstates exactly that pre-fix shape.

Worked example: two parent-id chunks of 30,000 child rows each, cap 50,000.
- **Before the fixer round:** both chunks were read with `maxRows: cap`, giving 60,000 rows. The global sort and splice kept the 50,000 smallest `orderCol` values of the union, which is exactly the contract for two chunks.
- **Now:** chunk 2 is read with a budget of 20,000. The kept set is all of chunk 1 plus the first 20,000 rows of chunk 2. If chunk 1's rows sort after chunk 2's (the NEW-C16-07 test's own `t-Z`/`t-A` scenario at a larger scale), the export drops globally earlier rows and keeps later ones.

The NEW-C16-07 test (`gdpr-export.test.ts:1590`) runs well under the cap, so it cannot see the change. The new WR-05 test (`:1779`) asserts only the row count and the one-page probe, not which rows are kept. Two comments are also now wrong:
- `:1311-1312` says "earlier chunks win over later ones, as before". Before this fix that was false for two chunks.
- The early exit's second arm, `aggregated.length > EXPORT_PER_TABLE_ROW_CAP` (`:1344`), and the matching arm of `aggregatedTruncated` (`:1359`) can no longer be true: each chunk returns at most `cap - aggregated.length` rows.

Nuance: NEW-C16-10's early break, which predates this phase, had already made the selection non-global for three or more chunks. So the contract was not fully held before round 1 either. This fix extends the violation to the two-chunk case, which used to be exact, and leaves the file contradicting itself.
**Fix:** Pick one and make the code, comments and tests agree:
- **(a) Restore the contract.** Read each chunk with `maxRows: EXPORT_PER_TABLE_ROW_CAP`. After each chunk, sort `aggregated` and splice it to the cap, setting `anyChunkTruncated` whenever rows were dropped. Do not break on aggregate size. Peak heap per spec is about 2 × cap (the figure WR-05 objected to, whose magnitude is still unmeasured), and every chunk is read, so the result is exactly the global `ORDER BY orderCol LIMIT cap` for any number of chunks.
  ```ts
  maxRows: EXPORT_PER_TABLE_ROW_CAP,
  // ...after pushing chunkRows:
  if (aggregated.length > EXPORT_PER_TABLE_ROW_CAP) {
    aggregated.sort(byOrderCol);
    aggregated.splice(EXPORT_PER_TABLE_ROW_CAP);
    anyChunkTruncated = true;
  }
  ```
- **(b) Keep the memory bound and change the contract on purpose.** Rewrite the NEW-C16-07/H-0456 paragraph to say the retained subset is "chunks in parent-id order, each in `orderCol` order, up to the cap". Delete the dead `> cap` arms. Add an over-cap two-chunk test that pins which rows are kept.

Either way, add a two-chunk over-cap test asserting the kept ids.

### R2-WR-02: The Python scanner still accepts `.range(a, b, "<embedded>")` as a root bound, because `foreign_table` is positional in postgrest-py's `range` [MEDIUM, non-user-facing (gate integrity; no live instance)]

**File:** `analytics-service/tests/test_unbounded_select_census.py:344-346` (`_embedded`)
**Issue:** `_embedded` checks only `call.keywords`. In postgrest-py, `limit(size, *, foreign_table=None)` is keyword-only, but `range(self, start, end, foreign_table=None)` takes it positionally as well (read in the installed 2.31.0, `base_request_builder.py:628-630`; the pinned 2.33.0 was not read). Probed with `sb.table("strategies").select("*, strategy_analytics(*)").range(0, 9, "strategy_analytics").execute()`: the result is `verdict='BOUNDED', via='syntax'`. The keyword form `range(0, 9, foreign_table=...)` is correctly UNBOUNDED. So round 1's WR-03 shape is still open on the Python layer, in the form the library's own signature allows. The module docstring (`:59-60`) claims the gap is closed. The TS twin is handled, because `isEmbeddedBound` reads `args[2]` for `range`. A grep of `analytics-service/services` and `routers` finds no three-argument `.range(` today, so the live gate is unaffected.
**Fix:**
```python
def _embedded(name: str, call: ast.Call) -> bool:
    if name not in ("limit", "range"):
        return False
    if any(kw.arg is None or kw.arg in EMBEDDED_KWARGS for kw in call.keywords):
        return True
    # range(start, end, foreign_table) takes the embedded table positionally
    return name == "range" and len(call.args) >= 3
```
Add a red needle for the positional form next to the keyword one.

## Info

### R2-IN-01: An alias of a table handle merges both selects again, on both layers [LOW]

**File:** `scripts/unbounded-select-census/scan.ts:442` (`analyse`), `analytics-service/tests/test_unbounded_select_census.py:349` (`_trace`)
**Issue:** The handle split applies only to the variable assigned directly from `.from()` / `.table()`. Given `const t = sb.from("trades"); const q = t;`, `q` is followed as an ordinary builder variable, so `await q.select("*")` and `await q.select("*").limit(3)` merge into one chain. Probed on both layers: one `accepted`/`BOUNDED` finding, no UNBOUNDED.
**Fix:** When a followed reference's walk has no methods and is itself assigned, treat the new variable as a handle too (recurse into the split).

### R2-IN-02: The handle split adds a false positive for the reassign idiom `q = table(); q = q.select(); q = q.limit(n)` [LOW, fails loud]

**File:** same functions as R2-IN-01
**Issue:** Probed on both layers. `q = sb.table("trades"); q = q.select("*").eq(...); q = q.limit(5); q.execute()` (and the TS `let q: any = sb.from(...)` twin) is reported UNBOUNDED. The handle symbol is pre-seeded in `seen`, so the reassignment back to `q` is never followed and the later `.limit` is lost. Before fixer C this was accepted. It is a false positive, so it fails loud, and the live gate is green, so there is no instance today. In Python, building a query this way is a common pattern.
**Fix:** When a use of the handle is reassigned to the handle variable itself, continue following it as a builder rather than stopping.

### R2-IN-03: Branch exclusion covers `if` (both layers) and `match` (Python) only. `switch` cases, `try`/`catch` and ternaries still merge [LOW, documented in part]

**File:** `scan.ts:270-284` (`exclusiveBranches`), `test_unbounded_select_census.py:308-325` (`_exclusive`)
**Issue:** Probed (all accepted): on TS, `switch` case 1 reassigns an unbounded builder and case 2 adds `.limit` to it; on both layers, `try { q.limit(5) } catch { q }` and `c ? q.limit(5) : q`. The flow caveat in the scanner headers covers the try/ternary cases. The TS/Python asymmetry over `switch`/`match` is not recorded.
**Fix:** Add `CaseClause` siblings to `exclusiveBranches`, or name the asymmetry in the TS header's "cannot see" list.

### R2-IN-04: `TIME_DRIVEN_TABLES` has no TS/Python parity test and omits several daily-snapshot tables [LOW]

**File:** `scripts/unbounded-select-census/policy.ts:75-86`, `analytics-service/tests/test_unbounded_select_census.py:127-140`
**Issue:**
- **Parity:** both lists say "keep the two in step", but no test compares them. Only the TS policy, the TS judge and test, and the Python file name the symbol.
- **Coverage:** `weight_snapshots` (one row per strategy per day, the table `portfolio.py:1622` pages for exactly that reason), `position_snapshots`, `compute_job_dedup_events` and `audit_log_cold` all have time-driven writers and are absent. A future `PS` row on any of them would pass. No ledger row hits them today.

**Fix:** Have the Python test parse the TS `Set([...])` literal and assert set equality. Add the missing tables.

### R2-IN-05: The new `getPortfolioAlerts` JS comparator is inconsistent when `triggered_at` is null [LOW]

**File:** `src/lib/queries.ts:2688-2692` (comparator from `:2689`)
**Issue:** `portfolio_alerts.triggered_at` is `DEFAULT now()` with no `NOT NULL` (`baseline.sql:15910`). For a null against a string, both `a.triggered_at < b.triggered_at` and its mirror are false, so the comparator returns -1 both ways and the sort order is undefined. The SQL it replaced (`ORDER BY triggered_at DESC`) put NULLs first. Writers rely on the default, so a null needs an explicit write.
**Fix:** Handle null explicitly (nulls first, to match the old SQL), or add `NOT NULL` in a migration.

### R2-IN-06: The audit-log truncation notice uses amber for a non-recoverable cut and hard-codes "10,000" [LOW, UI]

**File:** `src/app/(dashboard)/profile/components/AuditLogSubsection.tsx:108-115`
**Issue:** DESIGN.md's colour gate reserves amber for a "system- or user-recoverable disclosure". The 10,000-row cut cannot be recovered from this surface, so muted or neutral fits the rule better. The copy repeats `AUDIT_EXPORT_ROW_CAP` as a literal, while the header already carries it (`row-cap-10000`), so a cap change would leave the copy wrong. The profile page is not a degrade-registry surface (`SURFACE_ID_PREFIX`), so the registry rule does not apply here.
**Fix:** Use neutral styling and derive the number from the header value.

### R2-IN-07: Enqueue batches run serially, and neither cron route sets `maxDuration` [INFO]

**File:** `src/app/api/cron/sync-funding/route.ts:119-131`, `src/app/api/cron/reconcile-strategies/route.ts:112-124`
**Issue:** At the drain ceiling (100,000 candidates) the sweep makes 2,000 sequential `allSettled` rounds. A slow pooler then fails the invocation by platform timeout, and the envelope is lost rather than reporting partial counts. This is fine at current fleet size and loud when it fails.
**Fix:** None now. If the fleet grows, use a small worker pool (N concurrent, continuous) and an explicit `maxDuration`.

### R2-IN-08: An unrelated formatting edit in `degrade-warnings.test.tsx` [INFO]

**File:** `src/lib/degrade-warnings.test.tsx:231`
**Issue:** `"strategies.empty": {` became `"strategies.empty":{`, a collateral whitespace change in a line the fix did not need to touch. ESLint passes.
**Fix:** Revert the one character.

## Phase-wide re-scan (`4001a44b2..HEAD`)

Re-read: the Python production diffs (`cron.py`, `match.py`, `portfolio.py`, `equity_reconstruction.py`, `job_worker.py`, `match_eval.py`, `okx_archive_fills_chain.py`) and the TS fix surfaces. No new MEDIUM+ beyond the two above.
- `weight_snapshots` has a uuid `id` (`baseline.sql:16628`), so `portfolio.py`'s `(snapshot_date desc, id desc)` is a total order.
- The GDPR raw `fetch_error` text predates the phase (it is present at `4001a44b2`).
- The `portfolio_alerts` pages in `queries.ts` build a fresh chain per page, use keyset paging on the uuid `id`, and go through `assertOk` in the dashboard, so a failed page throws rather than tallying a prefix.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer), round 2_
_Depth: deep_

## Silent-failure hunter, round 2 (HEAD 75ff8ac95)

Verdict: every round-1 SFH MEDIUM is resolved (M1 audit-log notice, M2 allocators 500, M3 strategies intros line, M4 a-d gate holes, the funding_fees order). The fix diff adds no new MEDIUM or higher.

LOW (recorded only, not fixed):
- LOW-1: the TIME_DRIVEN_TABLES lists in policy.ts and the Python test are kept in step by a comment only; there is no cross-language parity test.
- LOW-2: variable scoping is not flow-sensitive; a loop-carried handle assigned in one if-branch and used in the other is missed; Python `self.q` handles are not followed.
- LOW-3: cron enqueue batches of 50 run sequentially and no `maxDuration` is set; a timeout would be loud.
- LOW-4: getPortfolioAlerts has no production caller; if one is added, its failure path returns [] (renders as "no alerts").
- LOW-5: "10,000" is hard-coded in AuditLogSubsection.tsx; the header value carries N.
- LOW-6: residual pins are counts only; swapping one resolved site for one new unresolved site leaves the count unchanged.
- LOW-7: the alerts read pays one extra empty-page round trip on every dashboard load.

## Fixer round 2 scope (orchestrator, 2026-12-09)

R2-WR-01 is a data-integrity MEDIUM, so a fixer round runs and fixes every MEDIUM.
- **R2-WR-01, option (a):** read each indirect chunk with the full cap, then sort and trim to the cap after each chunk. The kept rows then equal the global `ORDER BY ... LIMIT cap` for any number of chunks, at a peak of about 2 x cap rows per spec. This is the root-cause fix: it also repairs the older early exit that broke the contract for 3+ chunks. Add a two-chunk over-cap test asserting which ids are kept.
- **R2-WR-02:** treat Python `range` with three or more positional args as embedded; add a red test for the positional form.
- R2-IN-01..08 and SFH LOW-1..7: recorded only.
