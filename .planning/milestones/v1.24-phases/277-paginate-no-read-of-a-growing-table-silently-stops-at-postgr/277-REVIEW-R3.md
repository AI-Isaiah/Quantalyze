---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
round: 3
reviewed: 2026-12-09T20:40:00Z
reviewed_at_sha: 0548e50e0d3094ae8580ae72fbd0b15568ef207f
round_2_sha: 75ff8ac95
depth: deep
files_reviewed: 3
files_reviewed_list:
  - src/lib/gdpr-export.ts
  - src/__tests__/gdpr-export.test.ts
  - analytics-service/tests/test_unbounded_select_census.py
findings:
  critical: 0
  warning: 1
  info: 7
  total: 8
  necessity: 0
status: issues_found
---

# Phase 277: Code Review Report, Round 3

**Reviewed:** 2026-12-09 at HEAD `0548e50e0`.
**Scope:** `git diff 04f3a5228..HEAD`, excluding planning paths. That is three fix commits:
- `ef00fc933`: R2-WR-01, `gdpr-export.ts` and its test. The indirect read now takes the full cap per chunk, re-sorts and trims after each chunk, and has no early exit.
- `bdf0f9d38`: R2-WR-02. The Python census treats a positional third `range` argument as an embedded bound.
- `bcc1d50d8`: R2b. This scope extension came from the orchestrator. Once the aggregate holds the cap, each later chunk adds `.lt(orderCols[0], boundary)`, and the comparator now compares numbers numerically.

`51c459034` (`277-SECURITY.md`) is planning-only and out of scope.
**Depth:** deep
**Status:** issues_found (1 MEDIUM, non-user-facing; 7 LOW/INFO)

Severity map is the same as rounds 1 and 2. MEDIUM goes under Warnings (`R3-WR-`) and LOW/INFO under Info (`R3-IN-`).

## Summary

Both round-2 MEDIUMs are resolved, and the production code is correct at HEAD. The R2b keyset is exact for every indirect spec in the current manifest (traced below). The one MEDIUM is gate integrity: three behaviour-changing mutants of the Art. 15 trim path survive the suite. The round-3 changes are what made two of the three pieces of code involved load-bearing.

Evidence at HEAD `0548e50e0`:
- `npx vitest run src/__tests__/gdpr-export.test.ts src/lib/read-all-pages.test.ts`: 2 files, **106 passed, 1 skipped**. At `91cc10ab7`, before R2b, the count was 105 passed and 1 skipped.
- `python -m pytest tests/test_unbounded_select_census.py -q` (venv277, postgrest **2.33.0**, run from `analytics-service/`): **82 passed**.
- `npx tsc --noEmit -p .`: exit 0, no output. `npx eslint` on both touched TS files: exit 0.
- **Mutation runs.** These ran on a scratch copy of HEAD made with `git archive` (`src`, `scripts`, `supabase/schema` and the vitest configs, with `node_modules` symlinked). The worktree was not edited. Each mutant ran against the full `gdpr-export.test.ts`:

| Mutant | Result |
|---|---|
| `maxRows: cap - aggregated.length` (the round-2 budget) | **RED** (R2-WR-01 test) |
| delete the `.lt(...)` keyset line | **RED** (R2b test) |
| `.lt` changed to `.lte` | **RED**, but only from the R2b test's filter-name assertion. `lte` would still be exact, so this is not evidence of tie handling. |
| break once `chunkRead.truncated \|\| aggregated.length > cap` (the full NEW-C16-10 shape) | **RED** (R2b test: chunk 2 pushes the aggregate over the cap) |
| break after a chunk the helper reports `truncated` | **GREEN, survives** |
| delete the numeric comparator line (`:1340`) | **GREEN, survives** |
| `source_truncated: aggregatedTruncated`, dropping the `>= cap` arm (`:1373`) | **GREEN, survives** |
| delete `aggregatedTruncated = true` at the trim | GREEN. This one is equivalent today, because the `>=` arm covers it. |

- **Python probe:** for `sb.table('t').select('*, x(*)').range(0, 9, 'x').execute()`, the fixed `_embedded` gives `['UNBOUNDED']`. With the pre-fix `_embedded` monkeypatched back in, it gives `['BOUNDED']`. So the new parametrized needle can fail.

Necessity: `necessity-review.md` was read. The fix diff adds no necessity finding. One pre-existing branch is unreachable (the comparator's null branches), and it is recorded as R3-IN-02 for a reason other than necessity.

## Round-2 MEDIUM items: resolved or not

| Item | Verdict | Evidence |
|---|---|---|
| R2-WR-01 (the WR-05 per-chunk budget broke the global first-`cap` contract) | **Resolved** | `gdpr-export.ts:1315` reads each chunk with `maxRows: EXPORT_PER_TABLE_ROW_CAP`. `:1330-1346` sorts globally after every chunk and splices to the cap. There is no early exit. The NEW-C16-07 paragraph (`:1269-1276`) now states the contract the code keeps, for any number of chunks. The round-2 dead `> cap` arms are gone. The new two-chunk over-cap test (`gdpr-export.test.ts:1627`) asserts the exact kept ids and goes RED on the round-2 budget mutant. |
| R2-WR-02 (Python accepted positional `range(a, b, "<embedded>")` as a root bound) | **Resolved** | `test_unbounded_select_census.py:352` adds `name == "range" and len(call.args) >= 3`. The signature was read in the PINNED postgrest **2.33.0** (`base_request_builder.py:665-667`, `range(self, start, end, foreign_table=None)`), which closes round 2's "2.33.0 not read" caveat. The new needle (`:1149`) is RED under the old logic (probe above). The docstring (`:44`) is updated. The live census is unchanged, and the residual pins still hold. |

## R2b keyset exactness (scope extension, `bcc1d50d8`)

Claim checked: once the aggregate holds the cap, a later chunk filtered by `orderCol < boundary` returns every row that could enter the kept set.

- **NOT NULL order columns.** For every indirect spec except `portfolio_strategies`, `orderCols[0]` is `id`: a uuid PK, or a bigint `NOT NULL` for `csv_daily_returns` (`baseline.sql:15091`). `portfolio_strategies.added_at` is `timestamptz ... NOT NULL` (`baseline.sql:15929`). So SQL `lt`, which drops NULLs, never disagrees with the comparator's nulls-first branch.
- **Ties (`portfolio_strategies.added_at`).** The comparator sorts on `orderCols[0]` only, but the result still equals the full SQL `ORDER BY added_at, portfolio_id, strategy_id`, for three reasons:
  1. The sort is stable, so a row already kept stays ahead of a later row that ties with it.
  2. The parent probe is SQL-ordered by the parent PK (`gdpr-export.ts:1140`), so the chunks are ascending, disjoint ranges of `portfolio_id`.
  3. `portfolio_id` is both the via column and the first tiebreak.

  So a later-chunk row with `added_at == boundary` always has a larger `portfolio_id` than every kept row it ties with. It can never displace one, and strict `lt` is exact. This depends on all three invariants, and no test covers a tie (R3-IN-01).
- **uuid.** The canonical lowercase hex string order equals PostgreSQL's uuid byte order.
- **bigint.** PostgREST returns int8 as a JSON number, and `:1340` now compares two numbers numerically, which matches SQL `ORDER BY` and `lt`. The identity values are far below 2^53.
- **ISO timestamps against SQL `lt`.** PostgREST trims trailing fractional zeros, so the strings vary in length. `+` (0x2B) and `-` (0x2D) both sort below `.` (0x2E) and the digits, so within one UTC offset, string order equals time order. The boundary string is passed back unchanged. postgrest-js `lt` is `searchParams.append(column, \`lt.${value}\`)` (`index.cjs:1610-1611`), and `URLSearchParams` encodes `+` as `%2B` (checked with node: `...00%3A00%3A00.5%2B00%3A00`), so no precision is lost and `+` is not turned into a space. This assumes PostgREST renders every value with the same offset, which is UTC on hosted Supabase (R3-IN-03, pre-existing).
- **Truncated later chunk.** A later chunk with more than the cap rows below the boundary returns its first cap rows in SQL order, and those cover every row of that chunk that can enter the global first cap. Still exact.
- **The R2b test can fail.** Deleting the keyset line makes it RED: the 9,000 `c-` rows come back, and `returned` is no longer 15. The double applies `lt` with SQL-flavoured comparison (`postgrest-pages.ts:84-89,113-116`, numbers compared numerically), so the test exercises real filtering, not just call recording.

## Warnings

### R3-WR-01: Three behaviour-changing mutants of the GDPR indirect trim survive the suite: the break after a truncated chunk, the numeric comparator, and the `>= cap` truncation arm [MEDIUM, non-user-facing (gate integrity; the code is correct today)]

**Files:**
- `src/__tests__/gdpr-export.test.ts:1627-1653` (R2-WR-01 test) and `:1655-1709` (R2b test).
- `src/lib/gdpr-export.ts:1340` (numeric comparator) and `:1373` (the `>=` arm).

**Issue:** Each survivor would change the rows or the flags of an Art. 15 export, and nothing goes RED:

1. **A break after a truncated chunk survives.** NEW-C16-10's early exit was added, removed, re-added in a budget form, and removed again, all within this phase. It is the most likely regression to come back. A full `chunkRead.truncated || aggregated.length > cap` break is now RED (R2b test). A plain `if (chunkRead.truncated) break;` is not, because no test has a chunk holding MORE than the cap followed by another chunk. Both over-cap tests give chunk 1 exactly `cap` rows, which the helper reports as `truncated: false` (`read-all-pages.ts:177-179`). If the mutant comes back, globally earlier rows in later chunks are dropped. The R2-WR-01 test's comment says it catches "an early exit once chunk 1 fills the cap". That holds for a `>= cap` break and not for the truncated-chunk break.
2. **The numeric comparator (`:1340`) is unpinned.** The R2b keyset makes it load-bearing. Without it, `csv_daily_returns` bigint ids sort as strings: the boundary becomes the lexically last kept id, while SQL `lt` filters numerically. The kept set is then neither order's first `cap`. Any under-cap export of that table also comes out in string order.
3. **The `>= cap` arm of `source_truncated` (`:1373`) is now the only flag for one real cut, and it is unpinned.** The R2b keyset caused this. Take chunk 1 with exactly the cap rows and later chunks whose rows all sort after the boundary. The later reads return 0 rows through `lt`, so neither `chunkRead.truncated` nor the in-loop trim fires. Rows WERE dropped, and only the `>=` arm reports it. Before R2b, those later chunks were read in full, the trim fired, and `aggregatedTruncated` carried the flag. The removed WR-05 test (chunk 1 = `a-` × cap, chunk 2 = `b-` × cap) asserted `truncated_at_cap` on exactly this shape. With it gone, dropping the arm goes unnoticed and the cut ships unflagged.

Round 2 graded R2-WR-02 MEDIUM for the same reason: a gate hole with no live instance.

**Fix:** These are test-only changes, one per mutant. No production change.
```ts
// (1) In the R2b test (:1666) or the R2-WR-01 test (:1635), give chunk 1 one more row than
//     the cap, so its read is `truncated`. The kept-id assertion is unchanged, because the
//     extra row sorts last.
const late = Array.from({ length: cap + 1 }, (_, i) => `b-${String(i).padStart(6, "0")}`);

// (2) Restore the WR-05 shape as a flag test: chunk 1 = cap rows "a-...", chunk 2 = rows
//     "b-..." that sort after every kept row. Assert row_count === cap,
//     truncated_at_cap === true, and that the chunk-2 pages returned 0 rows (keyset).

// (3) csv_daily_returns with numeric ids across a digit boundary: chunk 1 = cap rows with
//     ids 100000..149999, chunk 2 = ids 7 and 99999. Assert the kept ids are
//     [7, 99999, 100000, ..., 149997]. The double already compares numbers numerically
//     (postgrest-pages.ts:85), so no helper change is needed.
```

## Info

### R3-IN-01: Keyset exactness on `portfolio_strategies` ties rests on three unstated-in-code invariants, and no test covers a tie [LOW]

**File:** `src/lib/gdpr-export.ts:1289-1299` (R2b comment), `:1307-1319`
**Issue:** The comment justifies strict `lt` with "the kept sort is stable, so a tying later row never displaces an earlier one". Exactness against the SQL total order also needs two more things: chunks must arrive in ascending parent-id order (the probe's `ORDER BY`, `:1140`), and the via column must be the first tiebreak (`TOTAL_ORDER_TIEBREAKS.portfolio_strategies`). Today all three hold. A future indirect spec with a non-unique `orderCols[0]` whose first tiebreak is not the via column would break it silently.
**Fix:** Name both extra invariants in the comment, or add an `added_at`-tie test across two chunks.

### R3-IN-02: The comparator's nulls-first branch disagrees with SQL `NULLS LAST` and with `lt`, which drops NULLs [LOW, pre-existing, unreachable today]
**File:** `src/lib/gdpr-export.ts:1335-1337`
**Issue:** Every indirect order column is NOT NULL, so the branch is dead. If a nullable order column were ever added, the in-memory sort, the per-chunk SQL truncation and the keyset would each treat NULLs differently.
**Fix:** None needed now. If a nullable order column appears, sort NULLs last to match SQL.

### R3-IN-03: Timestamp string ordering assumes a single UTC offset in PostgREST output [LOW, pre-existing]
**File:** `src/lib/gdpr-export.ts:1341`
**Issue:** String order equals time order only while every value carries the same offset. Hosted PostgREST renders in UTC. This predates the phase. R2b now also feeds the string back to SQL as a keyset boundary, which is exact.
**Fix:** None needed now.

### R3-IN-04: Peak heap stays about 2 x cap rows per spec for the chunk that fills the cap, at concurrency 10, and the export route sets no `maxDuration` [INFO]
**File:** `src/lib/gdpr-export.ts:1302-1346`, `src/app/api/account/export/route.ts`
**Issue:** This is the accepted cost of option (a). R2b bounds every LATER chunk to the rows that displace kept ones. Every chunk is still read, at most 4.
**Fix:** None.

### R3-IN-05: Per-chunk re-sort [INFO]
**File:** `src/lib/gdpr-export.ts:1330-1342`
**Issue:** At most 4 sorts of up to about 2 x cap elements per spec. The input is two sorted runs (the kept prefix plus a chunk in SQL order), which V8's TimSort merges in near-linear time. Not a correctness issue.
**Fix:** None.

### R3-IN-06: The Python positional-`range` rule over-flags a falsy third argument, and starred arguments are caught only by the residual pin [LOW]
**File:** `analytics-service/tests/test_unbounded_select_census.py:352`
**Issue:** postgrest-py's `range(0, 9, None)` targets the root (`if foreign_table`), but the rule calls it embedded. That is a false positive, so it fails loud. `.range(*args)` with a hidden third element passes `_embedded`. `_limit_arm` then records it as `limit-unresolved`, so it shows up only because the residual counts are pinned exactly. No live instance of either.
**Fix:** None needed. Optionally, treat a literal `None` third argument as root.

### R3-IN-07: Two tests share `SUBJECT = "22222222-…"` [INFO]
**File:** `src/__tests__/gdpr-export.test.ts:1663`, `:1791`
**Issue:** It is harmless, because each test builds its own mock. Every other test in the file uses a distinct subject.
**Fix:** Give the R2b test its own uuid.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer), round 3_
_Depth: deep_

## Fixer round 3 outcome (orchestrator, 2026-12-09)

R3-WR-01 was fixed test-only in `89e798a6d`. The tests guard GDPR export content, a data-integrity gate, so it was fixed rather than booked.
- **Mutation 1, break after a truncated chunk:** now RED.
- **Mutation 2, numeric comparator deleted:** now RED.
- **Mutation 3, `>= cap` arm dropped from the indirect return:** an equivalent mutant. `gdpr-export.ts:835` re-derives `tableTruncated = source_truncated || rows.length >= cap`, so the bundle still flags the shape, and R3's "only flag for one real cut" premise is incorrect. The new test pins the flag at the bundle level: it goes RED when both checks are removed.
- **Gates:** gdpr-export suites and read-all-pages, 198 passed and 1 skipped; tsc and eslint clean.
- **Closure:** this was the third fixer round. No MEDIUM+ survives. R3-IN-01..07 are recorded only.
