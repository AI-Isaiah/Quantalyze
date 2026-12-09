---
phase: 277-paginate-no-read-of-a-growing-table-silently-stops-at-postgr
plan: 08
subsystem: api
tags: [debt-04, postgrest-max-rows, keyset-pagination, cron, marketing, vitest]
requires:
  - phase: 277-03
    provides: readAllPages (keyset reader) and createPostgrestPages (cap-honouring double)
  - phase: 277-04
    provides: live src/ unbounded-select census gate and pending/277-08.txt
provides:
  - "sync-funding and reconcile-strategies sweeps that enqueue EVERY candidate through readAllPages and fail whole on any page error"
  - "reconcile-strategies stable codes: strategy_fetch_failed and <id>: enqueue_failed (OQ5, M-0916)"
  - "marketing AUM headline that sums every published strategy or renders the dash"
  - "cleanup-ack-tokens count from delete({ count: exact }) with stable codes cleanup_delete_failed and cleanup_count_unavailable"
  - "src/__tests__/cleanup-ack-tokens-delete-count.test.ts lane spec and its LOCAL_STACK_LANE_FILES entry"
affects: [277-13, DEBT-04]
tech-stack:
  added: []
  patterns:
    - "fresh admin.from chain per page + .gt(id, after) + .order(id) + .limit(pageSize) inside readAllPages"
    - "per-route 500 with a stable code, raw error in console.error only"
key-files:
  created:
    - src/__tests__/cleanup-ack-tokens-delete-count.test.ts
  modified:
    - src/app/api/cron/sync-funding/route.ts
    - src/app/api/cron/sync-funding/route.test.ts
    - src/app/api/cron/reconcile-strategies/route.ts
    - src/app/api/cron/reconcile-strategies/route.test.ts
    - src/app/api/cron/cleanup-ack-tokens/route.ts
    - src/app/api/cron/cleanup-ack-tokens/route.test.ts
    - "src/app/(marketing)/page.tsx"
    - "src/app/(marketing)/page.stat-errors.test.tsx"
    - "src/app/(marketing)/page.signed-in.test.tsx"
    - src/__tests__/public-truth-census.test.tsx
    - src/__tests__/public-truth-copy.test.tsx
    - vitest.local-stack-files.ts
  deleted:
    - scripts/unbounded-select-census/pending/277-08.txt
key-decisions:
  - "The lane spec dropped its RETURNING-body-cap arm: the real PostgREST does not cap a DELETE RETURNING body (A3 second half false), so the arm failed on a correct stack. The finding is written into the spec header, the route comment and the unit-test header."
  - "Marketing read selects 'id, aum' (keyset needs id); anon holds column SELECT on both; the read carries no count option, so the one-landing-count pin holds."
requirements-completed: [DEBT-04]
status: complete
estimate:
  tokens: 85000
  tasks: 3
actuals:
  tokens: 19900   # chars/4 over the realized diff of the 14 files (79736 chars)
  tasks: 3
  commits: 3      # MEASURED over the code commits; the commit carrying this SUMMARY follows
plan_head_before: 5cdfc0073decac0cbe19ff4efe98a89b16d448e1
plan_head_after: 60ba4136e9ff01482a1c5f4a7b72ec2a34744206
duration: ~65min
completed: 2026-12-07
---

# Phase 277 Plan 08: cron sweeps, marketing AUM sum and cleanup count Summary

**The four named DEBT-04 candidates are fixed: both sweeps read every candidate by keyset on `id` and fail whole on any page error, the AUM headline sums every published strategy or shows the dash, and cleanup-ack-tokens reports the DELETE's own exact count with a fail-loud null check. One of RESEARCH's premises (A3, second half) was measured FALSE on the real PostgREST, see Findings.**

BASE = `5cdfc0073decac0cbe19ff4efe98a89b16d448e1` (HEAD recorded before the first edit).

## What was built

- `sync-funding` and `reconcile-strategies`: `readAllPages<{ id: string }>` with a fresh `admin.from("strategies")` chain per page (route's own select string unchanged, byte-stable for the sec-005 pin; the same filters; reconcile keeps `.gt("api_keys.last_sync_at", cutoff)`), then `.gt("id", after)` when set, `.order("id")`, `.limit(pageSize)`. `read.error` logs the raw error and answers the stable 500 `strategy_fetch_failed`. Downstream (`rows`, `allSettled` fan-out, envelope, `SyncFundingResponse`) is untouched.
- `reconcile-strategies` OQ5: the fetch failure is `strategy_fetch_failed` (was `fetchError.message`), a resolved RPC error is `<id>: enqueue_failed` (raw message in `console.error` only). A rejected promise keeps its JS message, as in sync-funding.
- Marketing `getSocialProofStats`: the third read of the `Promise.all` is `readAllPages<{id; aum}>` over `withPublishedOnly(supabase.from("strategies").select("id, aum")).not("aum", "is", null)` built fresh per page. The helper error's `cause.code` is passed to `reported("aum", ...)`. `aum` is `null` (the dash) on any read error, otherwise the full reduce.
- `cleanup-ack-tokens`: `const { count, error } = await admin.from("used_ack_tokens").delete({ count: "exact" }).lt("used_at", cutoff)`; no `.select()`. Error -> 500 `cleanup_delete_failed`; `count === null` -> 500 `cleanup_count_unavailable`; else `{ deleted: count }`. The `@audit-skip:` pragma sits directly above the chain.
- Tests migrated to `createPostgrestPages`: sync-funding and reconcile route tests (2500-candidate arm asserting select string, all embedded filters, order on every page; mid-read page error arm; reconcile raw-message and `enqueue_failed` arms), cleanup route test (2500 rows, zero rows, delete error, null count), marketing `page.stat-errors.test.tsx` (the AUM read is a real double builder; 2500 x 1000 -> `$2.5M`; page-2 error -> dash plus code `57014`, other stats untouched).
- Lane spec `cleanup-ack-tokens-delete-count.test.ts` (fails rather than skips, env via `vi.stubEnv` in `beforeEach`, per-run `token_hash` prefix, own rows cleaned in `afterAll`) and its `LOCAL_STACK_LANE_FILES` entry.
- `pending/277-08.txt` removed row by row across the three commits, then deleted with `git rm`; `ledger-ts.txt` is byte-unchanged against BASE.

## Findings (read these)

1. **RESEARCH A3, second half, is FALSE on the real PostgREST.** The first lane run had a spec arm asserting that `delete().select("token_hash")` over 1200 rows returns a body of at most 1000. It FAILED: `AssertionError: expected 1200 to be less than or equal to 1000`. So `max_rows` caps a SELECT, not a DELETE's RETURNING body. The first half holds and is proven: `delete({ count: "exact" })` over 1200 rows answers `count: 1200`, `data: null`, and removes all of them.
   Consequences, stated plainly:
   - The pending-row claim "deleted count comes from data.length of a RETURNING body capped at 1000" was not true on the lane's PostgREST. The old `cleanup-ack-tokens` was not measurably under-reporting there. The new code is still the better primitive (the server's own answer, no body, null detectable), but its "fix" is removal of a dependency, not a repair of a measured undercount.
   - The 277-03 double (`src/test/helpers/postgrest-pages.ts`) models a capped RETURNING body. That model is conservative and unmeasured. The cleanup unit test's 2500 arm therefore proves "the route does not read a body", not "a real server under-reports". I rewrote the route comment and the unit-test headers to say so, and removed the lane arm instead of pinning a vendor behaviour (a test that fails on a harmless PostgREST change and says nothing about the product is a trap). The lane route arm (`deleted >= 1200`) would also pass on the BASE route, because the body is not capped there.
   - For whoever owns 277-03 or a later review: the doc comment about the capped RETURNING body in `postgrest-pages.ts` should be corrected, and other plans' arms that depend on a capped DELETE RETURNING body (if any) should be re-measured. Hosted PostgREST was not measured; only the local-stack lane was.
2. The plan's `<files>` did not list `src/__tests__/public-truth-census.test.tsx` and `src/__tests__/public-truth-copy.test.tsx`, but both mock the landing page's supabase chain with `select/eq/not` only, so the new paged read threw into `getSocialProofStats`'s catch (public-truth-census went red: 4 failures). Both now add `gt/order/limit` to the chain (Rule 3, a blocking consequence of this task). `page.signed-in.test.tsx` got the same three lines.

## Verification (exact lines)

- Plan verify, final run over the union of all three tasks' commands: `npx vitest run src/app/api/cron "src/app/(marketing)" src/lib/anon-strategies-projection.test.ts src/lib/sec-005-api-keys-projection.test.ts src/__tests__/audit-coverage.test.ts src/__tests__/local-stack-lane-wiring.test.ts src/__tests__/unbounded-select-census.test.ts src/__tests__/public-truth-census.test.tsx src/__tests__/public-truth-copy.test.tsx src/__tests__/vercel-cron-limits.test.ts src/__tests__/role-home-call-sites.test.ts` -> `Test Files  25 passed (25)` / `Tests  568 passed (568)`.
- `npx vitest list --config vitest.local-stack.config.ts` names the `cleanup-ack-tokens-delete-count.test.ts` tests (four at the time of that check, three after the arm was removed) (and the two csv-finalize ones).
- `npx tsc --noEmit`: no output, exit 0 (run three times: after Task 1, after Task 2, after Task 3's source).
- `npx eslint "src/app/(marketing)" src/app/api/cron src/__tests__/cleanup-ack-tokens-delete-count.test.ts src/__tests__/public-truth-census.test.tsx src/__tests__/public-truth-copy.test.tsx vitest.local-stack-files.ts`: exit 0, no output.
- Acceptance greps: see the file list; `grep -a -c` of `readAllPages` in the two cron routes and the marketing page is >= 2 each, `fetchError.message` count 0 in reconcile, `data?.length` count 0 in cleanup, `cleanup_count_unavailable` and `@audit-skip` present, `test ! -e scripts/unbounded-select-census/pending/277-08.txt` true, `git diff --quiet BASE HEAD -- scripts/unbounded-select-census/ledger-ts.txt` true.

### Lane run (Docker was already running with no containers; the lane was booted and torn down by me)

`bash scripts/local-stack/run.sh up` -> `[local-stack] replay complete: 0 migration(s) applied on top of the dump` / `up complete`, exit 0.
`npm run test:local-stack`, first run (with the arm that disproved A3): `Test Files  1 failed | 1 passed (2)` / `Tests  1 failed | 5 passed (6)`.
`npm run test:local-stack`, after removing that arm: `Test Files  2 passed (2)` / `Tests  5 passed (5)` (3 in this spec, 2 csv-finalize).
Lane spec neuter (see PROOF-01 entry 9). `bash scripts/local-stack/run.sh down` -> `down complete`; `bash scripts/local-stack/run.sh --assert-teardown` -> `SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`. `docker ps` then listed no containers. I did not quit Docker Desktop itself: it was already running before this plan and other agents share it.

## PROOF-01 (neuter, RED, restore by cp from a byte backup, cmp, GREEN)

Byte backups taken with `cp` into a private scratchpad directory before any edit (`p277-08/*.base` for each BASE source file, `*.fixed` for the committed bytes). No `git checkout`, `restore` or `stash` was used. `CMP-EMPTY-OK` is an `echo` that fires only because `cmp` exited 0 with no output. GREEN lines are from the same commands re-run after the restore.

Behaviour tests (BASE source copied over the fixed route/page, the new test file run):

1. **sync-funding on BASE** (`cp sync-funding.route.base route.ts`): `npx vitest run src/app/api/cron/sync-funding/route.test.ts`.
   RED: `× DEBT-04: enqueues ALL 2500 candidates when the server caps a response at 1000 rows` and `× DEBT-04: a page error on the SECOND page answers 500 strategy_fetch_failed and enqueues nothing` (each for GET and POST), `AssertionError: expected 1000 to be 2500`, `Tests  4 failed | 24 passed (28)`. Restore, `CMP-EMPTY-OK`. GREEN: the plan verify run, `Test Files  4 passed (4)` / `Tests  62 passed (62)`.
2. **reconcile on BASE**: `npx vitest run src/app/api/cron/reconcile-strategies/route.test.ts`.
   RED: `× returns 500 when the strategy fetch errors, with a stable code and none of the raw message`, `× DEBT-04: enqueues ALL 2500 candidates ...`, `× DEBT-04: a page error on the SECOND page ...`, `× a resolved RPC error becomes \`<id>: enqueue_failed\` and leaks none of the raw message` (x2 verbs); `AssertionError: expected { error: 'DB connection failed' } to deeply equal { error: 'strategy_fetch_failed' }`, `expected 1000 to be 2500`, `expected [ Array(1) ] to deeply equal [ 'strat-a: enqueue_failed' ]`; `Tests  8 failed | 12 passed (20)`. Restore, `CMP-EMPTY-OK`. GREEN: `Test Files  14 passed (14)` / `Tests  244 passed (244)` (the Task 2 verify set).
3. **marketing on BASE**: `npx vitest run "src/app/(marketing)/page.stat-errors.test.tsx"`.
   RED: `× DEBT-04: the AUM headline sums EVERY published strategy when the server caps a response at 1000 rows` (`AssertionError: expected '$1.0M' to be '$2.5M'`) and `× DEBT-04: an aum page error on page 2 renders the dash ...` (`expected '$1.0M' to be '—'`); `Tests  2 failed | 16 passed (18)`. Restore, `CMP-EMPTY-OK`. GREEN as entry 2.
4. **cleanup on BASE**: `npx vitest run src/app/api/cron/cleanup-ack-tokens/route.test.ts`.
   RED: `× DEBT-04: reports 2500 when 2500 rows go under a 1000-row cap, keeps the 10 newer rows, and asks for the count instead of a body` (`expected { deleted: 1000 } to deeply equal { deleted: 2500 }`), `× returns 500 cleanup_delete_failed ...` (`expected { error: 'deadlock detected' } to deeply equal { error: 'cleanup_delete_failed' }`), `× returns 500 cleanup_count_unavailable ...`; `Tests  6 failed | 10 passed (16)`. Restore, `CMP-EMPTY-OK`. GREEN: `Test Files  25 passed (25)` / `Tests  568 passed (568)`. Caveat: the 2500 arm is RED only because of the double's capped-RETURNING model, which Finding 1 shows the real server does not share.

Census gate (the four source files replaced by BASE in turn, `pending/277-08.txt` already deleted; command `npx vitest run src/__tests__/unbounded-select-census.test.ts`, filtered with `grep -a -E "UNACCOUNTED|Tests "`):

5. **sync-funding**: RED `UNACCOUNTED src/app/api/cron/sync-funding/route.ts:59 strategies handle#1 UNBOUNDED — remedies: (1) COUNT with \`head: true\`; (2) \`.range()\` or keyset pagination that reads every page; (3) an explicit \`.limit(N)\` that detects reaching its cap`, `Tests  1 failed | 1 passed (2)`. `cp` back, `CMP-EMPTY-OK`, GREEN `Tests  2 passed (2)`.
6. **reconcile-strategies**: RED `UNACCOUNTED src/app/api/cron/reconcile-strategies/route.ts:53 strategies handle#1 UNBOUNDED — remedies: ...`, `Tests  1 failed | 1 passed (2)`. `cp` back, `CMP-EMPTY-OK`, GREEN `Tests  2 passed (2)`.
7. **cleanup-ack-tokens**: RED `UNACCOUNTED src/app/api/cron/cleanup-ack-tokens/route.ts:40 used_ack_tokens handle#1 UNBOUNDED — remedies: ...`, `Tests  1 failed | 1 passed (2)`. `cp` back, `CMP-EMPTY-OK`, GREEN `Tests  2 passed (2)`.
8. **marketing page**: RED `UNACCOUNTED src/app/(marketing)/page.tsx:86 strategies getSocialProofStats#2 UNBOUNDED — remedies: ...`, `Tests  1 failed | 1 passed (2)`. `cp` back, `CMP-EMPTY-OK`, GREEN `Tests  2 passed (2)`.

Lane spec and audit gate:

9. **Lane spec neuter**: `sed -i '' 's/\.delete({ count: "exact" })/.delete()/'` on `cleanup-ack-tokens-delete-count.test.ts`, command `npm run test:local-stack`. RED: `× delete({ count: 'exact' }) answers the full count above max_rows and no body, and removes every row`, `AssertionError: expected null to be 1200`, `Tests  1 failed | 4 passed (5)`. `cp` back from the byte backup, `CMP-EMPTY-OK`, GREEN `Test Files  2 passed (2)` / `Tests  5 passed (5)`.
10. **`@audit-skip` guard** (acceptance criterion's GUARD MUTATION): `sed -i '' 's/@audit-skip:/@no-pragma:/'` on `cleanup-ack-tokens/route.ts`, command `npx vitest run src/__tests__/audit-coverage.test.ts`. RED: `× every .insert/.update/.delete/.upsert has a logAuditEvent or @audit-skip`, naming `src/app/api/cron/cleanup-ack-tokens/route.ts:52`, `Tests  1 failed | 27 passed (28)`. `cp` back, `CMP-EMPTY-OK`, GREEN `Tests  28 passed (28)`.

## Deviations from Plan

**1. [Rule 3 - blocking] Two test files outside `<files>` needed `gt/order/limit` on their chain mock.** `src/__tests__/public-truth-census.test.tsx` (went red, 4 tests) and `src/__tests__/public-truth-copy.test.tsx` (same shape, preventive). Three added lines each. Commit `a3089310b`.

**2. [Plan expectation not met, recorded] The lane's body-cap premise is false (Finding 1).** The spec has three arms plus the clean-up, not the four-property list the plan sketched, and the route arm does not discriminate BASE from the fix on this server. Recorded rather than papered over.

**3. [Process] No separate RED commits.** Tasks are `tdd="true"` but test and fix landed together per task; RED is the PROOF-01 table. No `tdd-red-evidence` record was produced. (Same as 277-03 and 277-04.)

**4. [Process] Marketing and signed-in page tests: partial migration to the double.** `page.stat-errors.test.tsx` serves the AUM read from `createPostgrestPages` and keeps its canned thenable for the two `head: true` count reads (their error injection, including the throwing `count` getter, is the file's own contract). `page.signed-in.test.tsx` only gained `gt/order/limit` (its chain returns an empty set, which `readAllPages` treats as an empty page).

**Total deviations:** 1 auto-fixed (Rule 3), 3 process or expectation notes.

## Behaviour flagged and left unchanged (out of scope)

Both sweeps still fire `Promise.allSettled` over every row at once; the drained total can now exceed what one invocation enqueued before (2500 concurrent RPCs instead of 1000). A concurrency cap would be a separate change.

## Known Stubs

None.

## Threat Flags

None. T-277-15 (raw text in a response) mitigated: reconcile and cleanup now return stable codes, with tests asserting the body holds no part of the raw message. T-277-17 (silent-zero count) mitigated: a null count is a 500, lane-proven for the count above `max_rows`. T-277-16 accepted as planned (one request per 1000 published strategies per anonymous view, `id` already anon-readable).

## Self-Check: PASSED

- FOUND: src/__tests__/cleanup-ack-tokens-delete-count.test.ts and the 12 modified files; `scripts/unbounded-select-census/pending/277-08.txt` is absent.
- FOUND commits `40705be54`, `a3089310b`, `60ba4136e` (ancestors of HEAD); `git rev-list --count 5cdfc0073decac0cbe19ff4efe98a89b16d448e1..HEAD` = 3 at write time, matching `commits: 3`.
- STATE.md and ROADMAP.md untouched; no state handler run; `ledger-ts.txt` byte-unchanged against BASE.
