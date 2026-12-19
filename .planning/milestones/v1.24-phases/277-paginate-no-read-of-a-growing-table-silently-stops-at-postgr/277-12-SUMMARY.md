---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 12
subsystem: api
tags: [debt-04, postgrest-max-rows, pagination, keyset, strategies-page, shared-account-partners, vitest]
requires:
  - phase: 277-03
    provides: readAllPages and the cap-honouring createPostgrestPages double
  - phase: 277-04
    provides: live src/ unbounded-select census gate and pending/277-12.txt
provides:
  - "a manager's /strategies introductions list carries every contact_requests row past the 1000-row cap, newest created_at first"
  - "the admin shared-account notice reads every strategy_keys link of each 100-id chunk"
affects: [277-13, DEBT-04]
tech-stack:
  added: []
  patterns:
    - "keyset read on a uuid PK, then a newest-first sort in code, when the consumer renders in received order"
    - "per-chunk readAllPages: the chunk bounds the URL, the page bounds the rows"
key-files:
  created: []
  modified:
    - "src/app/(dashboard)/strategies/page.tsx"
    - "src/app/(dashboard)/strategies/page.merged.test.tsx"
    - "src/app/(dashboard)/strategies/page.wizard-submitted.test.tsx"
    - src/lib/discovery/shared-account-partners.ts
    - src/lib/discovery/shared-account-partners.test.ts
  deleted:
    - scripts/unbounded-select-census/pending/277-12.txt
key-decisions:
  - "strategy_keys is paged per chunk (IN_CHUNK stays 100), not fixed by halving the chunk: halving leaves no syntactic bound and the gate would still need a ledger row."
  - "contact_requests uses keyset on id plus a newest-first sort in code (ties by id descending), not readAllRanges: offset paging can repeat a row when an intro is inserted between pages, and keyset calls .gt only from page 2."
  - "No visible degrade line for a failed intros read: it would move degrade-warning-scan's row for this page. The failure is logged and captured with stage intros; the page renders no intros section, as before."
requirements-completed: [DEBT-04]
status: complete
duration: ~60min
completed: 2026-12-08
estimate:
  tokens: 60000
  tasks: 2
actuals:
  tokens: 14000   # chars/4 over the 5 source and test files changed
  tasks: 2
  commits: 2
plan_head_before: e12b666afc5158ea56af9a300ba827b8eed2a165
plan_head_after: c1f89bb2a5097c6fbb50ca8d27f1151773ef1295
---

# Phase 277 Plan 12: manager intros and shared-account notice read past the PostgREST cap Summary

The manager's `contact_requests` list on `/strategies` and the admin shared-account notice's `strategy_keys` read both run through `readAllPages` now, each proven by a test that goes RED on the pre-fix file, and `pending/277-12.txt` is gone.

BASE_SHA = `e12b666afc5158ea56af9a300ba827b8eed2a165` (HEAD before the first edit).

## What was built

- **`strategies/page.tsx`** (`StrategiesPage`). The `isManager && strategyIds.length > 0` condition is kept. The read is `readAllPages` with `keyOf: r => r.id`; each page starts from a fresh `supabase.from("contact_requests")` with the select string byte for byte, `.in("strategy_id", strategyIds)`, `.gt("id", after)` from page 2, `.order("id", asc)`, `.limit(n)`. On success a copy is sorted newest `created_at` first (ISO strings in one format, so a string compare is exact; ties by `id` descending). On error: `console.error("[strategies/page] contact_requests read failed", message)`, `captureToSentry(new Error(message), { tags: { route: "strategies/page", stage: "intros" } })`, no intros list. The owner list read (`const ownerList = supabase`), the wizard-draft lookup, `strategy_shares`, `strategy_keys` and `api_keys` reads are untouched.
- **`shared-account-partners.ts`**. Per `IN_CHUNK` slice (still 100), `readAllPages` over `admin.from("strategy_keys").select("id, strategy_id, api_key_id").in("strategy_id", ids)` (+ `.gt`, `.order("id")`, `.limit`, `.returns<StrategyKeyPageRow[]>()`). `id` is the keyset key and never leaves the function (`StrategyKeyPageRow` extends `StrategyKeyRow`; `groupSharedAccountPartners`' input type is unchanged). A page error returns `failed("strategy_keys_read_error", message)`. The `strategies` range loop, the `api_keys` chunked read, the admin check before `createAdminClient` (D-01) and the outer try/catch are unchanged.
- **PAGE docblock, rewritten sentence** (quoted): "The `strategy_keys` read is paged per chunk too (`readAllPages`, keyset on the link id): the chunk bounds the URL, the page bounds the rows, because a strategy can carry more than ten links (the ten-member figure is a route cap, not a schema cap) and 100 ids x 10 links is exactly the cap with no headroom. `api_keys` stays one request per chunk: `.in("id", ...)` on a unique column returns at most the chunk's 100 rows."
- **Tests.** `page.merged.test.tsx`: `contact_requests` is served by `createPostgrestPages({ maxRows: 1000 })` (rebuilt per test, `state.tables` record kept); the `PendingIntros` mock exposes `data-count`, `data-first`, `data-last`; four new cases (2500 requests newest first and the three out-of-scope rows excluded; every page carries the unchanged select, `in(strategy_id, [s-pub, s-priv])` and `order id`, pages `[1000, 1000, 500, 0]`; allocator-only makes no read; a failed 2nd page renders no list, logs and captures with stage `intros`). `page.wizard-submitted.test.tsx`: page-aware arm, row seeded with `strategy_id` and `created_at`. The other four page suites needed no change (their arm answers an empty first page). `shared-account-partners.test.ts`: the local fake gained `gt` and `limit`; a new describe serves 100 strategies x 11 links (1100 rows) through `createPostgrestPages`, with the pair sharing an account only through the link with the greatest id (row 1100 of the chunk).
- **Census.** `pending/277-12.txt` lost the `contact_requests` row in the Task 1 commit and was `git rm`'d in the Task 2 commit. `ledger-ts.txt` has no diff against BASE (`git diff --quiet BASE HEAD -- scripts/unbounded-select-census/ledger-ts.txt` exit 0). `pending/` still holds 277-07.txt and 277-15.txt, so the live census reads an existing directory; the "empty pending directory" gap the plan anticipated did not arise.
- **Unchanged and recorded:** the `strategies` page loop in `getSharedAccountPartners` (hand-rolled `.range`, stops on a short page, safe while `max_rows` >= its PAGE of 1000; plan 277-04/13's range-bounded example).

## Verification (exact lines)

- Task 1 verify (strategies suites, `api-key-id-owner-read-pin`, `degrade-warning-scan`, `wizard-draft-query-single-source`, `options-cash-wallet-withhold.census`, `phase-149-my-strategies-parity`, `recompute-verdict-census`, `my-strategies-retired`, `unbounded-select-census`): `Test Files  63 passed (63)` / `Tests  1295 passed (1295)`. An earlier full run under load had 3 timeouts at 5000 ms (key-pill SINGLE-KEY-SIGNIN, two merged arms); the same three files re-run alone: `Test Files  3 passed (3)` / `Tests  198 passed (198)`, and the full run above passed.
- Task 2 verify (`src/lib/discovery`, discovery page dir, `StrategyTable.shared-account`, `phase-149-my-strategies-parity`, `unbounded-select-census`): `Test Files  6 passed (6)` / `Tests  88 passed (88)`.
- `npx tsc --noEmit`: exit 0, no output (after each task). `npx eslint` on page.tsx, both strategies test files, shared-account-partners.ts and its test: exit 0.
- Greps: `grep -ac readAllPages` page.tsx = 3, shared-account-partners.ts = 3; `grep -ac 'stage: "intros"'` page.tsx = 1; `grep -ac "const ownerList = supabase"` page.tsx = 1; `const IN_CHUNK = 100` prints one line (line 55); `pending/277-12.txt` absent.

## PROOF-01 (BASE in place, RED, cp restore, cmp, GREEN)

Byte backups of both fixed sources and of both BASE contents are in the agent scratchpad. BASE content for page.tsx and the module is a byte copy of the unmodified working tree at BASE, taken before the first edit (the tree was clean at BASE), rather than a `git show` redirect; a `git show BASE:<path>` comparison of the module against that copy was blocked by the sandbox and is not claimed.

1. **Task 1 behaviour (2500 intros).** Edit: `src/app/(dashboard)/strategies/page.tsx` replaced by its BASE content. Command: `npx vitest run "src/app/(dashboard)/strategies/page.merged.test.tsx" -t "277-12"`.
   RED: `× a manager with 2500 requests gets all 2500, newest created_at first` with `AssertionError: expected '1000' to be '2500'`, `Expected: "2500"` / `Received: "1000"`; also `× every page is read on the request client ...` (`expected [ 1000 ] to deeply equal [ 1000, 1000, 500, +0 ]`) and `× a failed 2nd page renders no intros list ...` (`data-count="1000"` rendered); `Tests  3 failed | 1 passed | 106 skipped (110)`.
   Restore: `cp page.tsx.fixed "src/app/(dashboard)/strategies/page.tsx"`; `cmp` printed nothing (exit 0). GREEN: `Tests  4 passed | 106 skipped (110)`.
2. **Task 2 behaviour (1100 links).** Edit: `src/lib/discovery/shared-account-partners.ts` replaced by its BASE content. Command: `npx vitest run src/lib/discovery/shared-account-partners.test.ts`.
   RED: `× names a pair that shares an account only through a link past row 1000 of the chunk`, `× reads id, strategy_id and api_key_id only, on at most 100 ids per page: 2 non-empty pages and 1 empty one`, `× a strategy_keys error on its 2nd page returns null, captured once, never a partial map`; `Tests  3 failed | 25 passed (28)`.
   Restore by `cp`, `cmp` printed nothing (exit 0). GREEN: `Test Files  1 passed (1)` / `Tests  28 passed (28)`.
3. **Gate, `strategy_keys` site.** Edit: the module replaced by BASE content (with `pending/277-12.txt` already `git rm`'d). Command: `npx vitest run src/__tests__/unbounded-select-census.test.ts`.
   RED: `× accounts for every unbounded chain: a ledger row, a pending row, or a syntactic bound`; `UNACCOUNTED src/lib/discovery/shared-account-partners.ts:177 strategy_keys getSharedAccountPartners#1 UNBOUNDED — remedies: (1) COUNT with `head: true`; (2) `.range()` or keyset pagination that reads every page; (3) an explicit `.limit(N)` that detects reaching its cap`; `Tests  1 failed | 1 passed (2)`.
   Restore by `cp`, `cmp` exit 0. GREEN: `Test Files  1 passed (1)` / `Tests  2 passed (2)` (run after the `cp` of the page restore below, with both fixed files in place).
4. **Gate, `contact_requests` site.** Edit: page.tsx replaced by BASE content. Same command.
   RED: `UNACCOUNTED src/app/(dashboard)/strategies/page.tsx:667 contact_requests StrategiesPage#1 UNBOUNDED — remedies: ...`; `Tests  1 failed | 1 passed (2)`.
   Restore by `cp`, `cmp` exit 0. GREEN: `Test Files  1 passed (1)` / `Tests  2 passed (2)`.

`git status` showed the two sources equal to their committed bytes after the last restore.

## Deviations from Plan

None - plan executed as written, with these notes:

- **[Process] Default intros fixture changed.** `page.merged.test.tsx`'s default `state.intros` was `[{ id: "i-1" }]` and is now set in `beforeEach` to a row carrying `strategy_id: "s-pub"` and `created_at`, because the capped double honours the `in("strategy_id", ...)` filter and a row without a matching `strategy_id` would be filtered out. Existing manager arms (`pending-intros` present) hold unchanged in intent.
- **[Process] Task 1 ran as the plan's tracer.** After its commit the Task 1 verify was re-run end to end and passed before Task 2 expanded.
- No TDD RED commits: plan is `type: execute`; the RED evidence is the PROOF-01 entries above.
- A mid-task harness interruption was reported by the orchestrator; the worktree held unreviewed uncommitted changes of mine, which were re-read against the plan and kept (they match the committed diff).

## Known Stubs

None.

## Flagged for the orchestrator

- A manager whose intros read fails sees no intros section and no note (existing behaviour, now logged and captured with stage `intros`). No degrade line was added: it would move `degrade-warning-scan`'s `tripHits: 3` row and the copy registry, outside DEBT-04.
- `ci-apt-bounded.contract` R4 and the compute.conventions snapshots were not run or chased (known local-only failures).

## Threat Flags

None. T-277-25 (request-scoped client, `in` filter on every page, select unchanged: asserted from `calls`), T-277-26 (admin check before `createAdminClient`, published-only strategies, `id` never returned: names-only tests unchanged and green) and T-277-27 (no partial list or map on a failed page: tests above) are mitigated.

## Self-Check: PASSED

- FOUND: the five modified files and the SUMMARY; `pending/277-12.txt` absent.
- FOUND commits: c83d5c389, c1f89bb2a (ancestors of HEAD).
