---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 03
subsystem: testing
tags: [postgrest, pagination, max_rows, keyset, vitest, test-double]
requires: []
provides:
  - "src/lib/read-all-pages.ts: readAllPages (keyset), readAllRanges (offset), READ_ALL_PAGE_SIZE, READ_ALL_MAX_PAGES, PageKey, PageResponse, ReadAllResult"
  - "src/test/helpers/postgrest-pages.ts: createPostgrestPages, a cap-honouring supabase-js chain double with a call log"
affects: [277-08, 277-09, 277-10, 277-11, 277-12, 277-15]
tech-stack:
  added: []
  patterns:
    - "error-as-value paging helper that stops on an EMPTY page, never a short one"
    - "fresh chain per page factory (postgrest-js builders mutate in place)"
key-files:
  created:
    - src/lib/read-all-pages.ts
    - src/lib/read-all-pages.test.ts
    - src/test/helpers/postgrest-pages.ts
    - src/test/helpers/postgrest-pages.test.ts
  modified: []
key-decisions:
  - "Two readers share one private readLoop; only the cursor step differs (key vs rows returned)."
  - "The double is generic in the row type (createPostgrestPages().client.from<Row>(table)) so a builder satisfies PageResponse<Row> without a cast."
  - "A table nobody seeded answers an empty set (the Python twin does), but an unmodelled filter operator throws."
requirements-completed: []
status: complete
duration: ~35min
completed: 2026-12-07
actuals:
  tokens: 11500
  tasks: 3
  commits: 3
plan_head_before: 4001a44b2f4750518505a1bdfecaa7c3a7bc6a25
plan_head_after: 380b82db988540af9551a17ecd142264434b98ce
---

# Phase 277 Plan 03: shared TS pagination helper and cap-honouring double Summary

One keyset reader, one offset reader and a TS twin of `fake_postgrest.py` that applies `max_rows` to every response, so the five TS fix plans can write tests that go RED on a truncated read.

`requirements-completed` is deliberately empty: DEBT-04 spans the whole phase and this plan only supplies the instruments.

## What was built

- `readAllPages({ label, keyOf, fetchPage, pageSize?, maxPages?, maxRows? })`: keyset on a caller-named key. Strict-increase check on same-typed keys (string or finite number; a type change, a null/NaN/object key, a repeat or a backwards key all fail loud).
- `readAllRanges({ label, fetchRange, pageSize?, maxPages?, maxRows? })`: offset with the caller's total order; the next `from` is the previous `from` plus the rows ACTUALLY returned.
- Both: stop on an empty page; error messages `"<label>: page <n> failed: <message>"` (with `cause`), `"<label>: page <n> returned no data and no error"`, `"<label>: read exceeded <maxPages> pages of <pageSize> rows without an empty page"`; `maxRows` reads one past the cap, returns the first `maxRows` and reports `truncated`; default `maxPages` is `max(100, ceil(maxRows / pageSize) + 1)`. Nothing logs; no `server-only` import.
- `createPostgrestPages({ tables, maxRows? })` -> `{ client, calls }` exactly as the plan contract states (select/eq/neq/gt/gte/lt/lte/in/is/not/or/like/order/limit/range/returns/delete/then, exact count, head, delete, lazy `rows`, `error()`, `errorOnCall`). Execution order is the Python `FakeQuery.execute` order.

Docblock of `read-all-pages.ts` carries the contract, the empty-page rule, offset-reader staleness caveat and the fresh-chain-per-page rule with the postgrest-js `eq(column, value) { this.url.searchParams.append(...); return this; }` mutation as its reason (confirmed in `node_modules/@supabase/postgrest-js/dist/index.cjs`).

## Contract notes for the TS fix plans (additions beyond the plan text)

- `client.from<Row>(table)` is generic: pass the row type so the builder is assignable to `PageResponse<Row>` (`tsc` otherwise rejects `Record<string, unknown>` rows).
- Call-log record also carries `referencedLimits: [referencedTable, count][]`. A referenced `.order` is logged in `order` as `["<referencedTable>.<column>", ascending]`; `.or(f)` is logged `["or", "", f]`; a negation `.not(col, op, v)` is logged `["not.<op>", col, v]`.
- Responses always carry `count` (`null` unless requested). `delete()` with no `.select()` answers `data: null`.
- A seed given as an array is mutated in place by `delete`; a lazy `rows` provider must return the same array to keep a deletion.
- An unmodelled filter operator in `.not(col, op, v)` throws rather than silently matching.

## Verification (exact lines)

- `npx vitest run src/lib/read-all-pages.test.ts src/test/helpers/postgrest-pages.test.ts`: `Test Files  2 passed (2)` / `Tests  60 passed (60)` (36 in read-all-pages, 24 in postgrest-pages).
- `npx tsc --noEmit`: exit 0, no output.
- `npx eslint` on the four files: clean. `npm run lint`: 0 errors (4 pre-existing warnings in `src/lib/queries*.test.ts`, none in this plan's files); all five `check-*` scripts OK.
- Coverage: `npx vitest run src/lib/read-all-pages.test.ts src/test/helpers/postgrest-pages.test.ts --coverage --coverage.include=src/lib/read-all-pages.ts --coverage.thresholds.lines=90` exit 0, printed `Statements : 100% ( 46/46 )`, `Branches : 100% ( 38/38 )`, `Functions : 100% ( 8/8 )`, `Lines : 100% ( 41/41 )`.
- Tracer gate (re-run of Task 1 `<verify>` after its commit): `Test Files  2 passed (2)` / `Tests  7 passed (7)`, both acceptance greps return 1. Logged "Tracer verified end-to-end, expanding".
- Repo census scan: `computed_at` appears 0 times in the four files (`grep -a -c`); `src/__tests__/computed-at-reader-census.test.ts` passes.
- Wider `npx vitest run src/__tests__` run (full directory, under load, only the tail of the log was kept): failures were reported in marksource-okx-census-sql, mutation-annotation-parser, mutation-runner-floors, mutation-runner-neuter, self-referential-oracle and ci-apt-bounded (the log's summary lines were not captured, so the full failure list is not claimed). Re-run in isolation, `self-referential-oracle`, `mutation-annotation-parser`, `mutation-runner-floors`, `mutation-runner-neuter`, `marksource-okx-census-sql` and `computed-at-reader-census` pass (`Test Files  1 failed | 5 passed (6)` in the grouped re-run, the one failure below). The remaining failure is `src/__tests__/contracts/ci-apt-bounded.contract.test.ts` R4: `ci-apt self-test FAILED in scenario 'retry-after-hang': expected exactly one '::warning::apt update' line`. That runs `scripts/ci-apt.sh --self-test` (a bash/apt script, untouched by this plan, on macOS); outside this plan's files, not fixed, reported.

## PROOF-01 (neuter, RED, cp restore, cmp, GREEN)

Byte backups of both source files taken first into the scratchpad (`cp src/lib/read-all-pages.ts .../p277-03/read-all-pages.ts.bak`, same for `postgrest-pages.ts`). Restores by `cp`; `cmp` printed nothing (my echo `CMP-EMPTY-OK` fired because `cmp` exited 0). Command for every entry: `npx vitest run src/lib/read-all-pages.test.ts` (entry 4 adds `src/test/helpers/postgrest-pages.test.ts`).

1. **Short-page stop.** Edit in `readLoop`: `if (data.length === 0) break;` replaced by `if (data.length < pageSize) { for (const row of data) rows.push(row); break; }`.
   RED: `× does not stop on a short page when the server cap is below the page size` and `× does not stop on a short page: it advances by the rows returned, not the page size` (18 failed in all; `drains 2500 uuid-keyed rows` also red). Restore, `cmp` empty. GREEN: `Tests  36 passed (36)`.
2. **Strict-increase check removed.** Edit: `if (!(key > last)) {` replaced by `if (false) {`.
   RED: `× returns an error naming the key that is not strictly after the last one when the cursor is ignored`; `Expected: "t: page 2 returned key 00000000-0000-4000-8000-000000000001, not strictly after 00000000-0000-4000-8000-000000000005"` / `Received: "t: read exceeded 100 pages of 1000 rows without an empty page"` (`Tests  1 failed | 35 passed (36)`). Restore, `cmp` empty. GREEN: `Tests  36 passed (36)`.
3. **Offset reader advances by page size.** Edit: `(from, data) => ({ cursor: from + data.length }),` replaced by `(from) => ({ cursor: from + READ_ALL_PAGE_SIZE }),`.
   RED: `× does not stop on a short page: it advances by the rows returned, not the page size`, `× asks for pageSize rows per range when a smaller pageSize is given` and the three default-maxPages arms for `readAllRanges` (`Tests  5 failed | 31 passed (36)`). Restore, `cmp` empty. GREEN: `Tests  36 passed (36)`.
4. **Double's `maxRows` ceiling dropped.** Edit in `postgrest-pages.ts`: `[s.limit, opts.maxRows]` replaced by `[s.limit]`.
   RED: `× applies maxRows to an unbounded read and reports no error`, `× the same seed read once with no bound is silently cut to the cap`, `× delete().select() answers a RETURNING body capped at maxRows and still removes every row`, `× does not stop on a short page when the server cap is below the page size` and more, in both test files. Restore, `cmp` empty. GREEN: `Test Files  2 passed (2)` / `Tests  60 passed (60)`.
5. **Rows-so-far returned on a page error.** Edit: ``return fail(`page ${page + 1} failed: ${errorMessage(error)}`, error);`` replaced by `return { data: rows, error: null, truncated: false };`.
   RED: `× returns data: null and the original error as cause when a later page fails` and `× names a thrown non-object error by its string form`, each for both readers (`Tests  4 failed | 32 passed (36)`); `AssertionError: expected [ Array(1000) ] to be null`. Restore, `cmp` empty. GREEN: `Test Files  2 passed (2)` / `Tests  60 passed (60)`.

`git status --short` was empty after the last restore (the sources match the committed bytes).

## Deviations from Plan

### Auto-fixed / process notes

**1. [Plan seam] Whole `tables` seed contract and the full builder surface landed in the Task 1 commit.** Task 2's tests need `errorOnCall` and a null-returning `rows` provider, and the double is one coherent file, so `createPostgrestPages` (all operators, count/head, delete) and both readers (`readAllRanges`, `maxRows`) were written in one pass and committed with Task 1. Tasks 2 and 3 then committed their tests (Task 2: the reader tests, Task 3: the double's filters/count/head/referencedTable/delete/seed tests). No behaviour was dropped; the commit scope of Task 1 is wider than the plan's text. Commits: `64e9335ca` (Task 1), `97c68505d` (Task 2), `380b82db9` (Task 3).

**2. [TDD ceremony] No separate RED commits.** The plan is `type: execute` (task-level `tdd="true"`), tests and implementation were written together and each commit is green. The proof that every arm can fail is the five PROOF-01 neuter entries above, run on the committed bytes; no `tdd-red-evidence` classifier record was produced.

**3. [Rule 3 - typing] Double made generic in the row type.** `PostgrestPagesBuilder<R>` / `from<R>(table)` because a builder returning `Record<string, unknown>` rows is not assignable to `PageResponse<{ id: string }>` (`tsc` error TS2322 on the first test run). Documented under "Contract notes".

## Known Stubs

None.

## Threat Flags

None. T-277-05 (page ceiling is an error, `maxRows` bounds memory) and T-277-06 (error-as-value; truncation is a boolean) are mitigated and each arm has a PROOF-01 entry (T-277-06: entries 1, 3, 5; T-277-05: the "exceeded" tests, covered by the 100% coverage line).

## Open / for the orchestrator

- `src/__tests__/contracts/ci-apt-bounded.contract.test.ts` R4 fails locally (macOS bash `ci-apt.sh --self-test`), outside this plan's files.
- The full `src/__tests__` directory run was load-sensitive; the other five reported files pass when re-run in isolation (`self-referential-oracle` alone: `Tests  6 passed (6)`).
- STATE.md, ROADMAP.md and REQUIREMENTS.md untouched; no state handler was run.

## Self-Check: PASSED

- FOUND: src/lib/read-all-pages.ts, src/lib/read-all-pages.test.ts, src/test/helpers/postgrest-pages.ts, src/test/helpers/postgrest-pages.test.ts
- FOUND commits: 64e9335ca, 97c68505d, 380b82db9 (all ancestors of HEAD)
