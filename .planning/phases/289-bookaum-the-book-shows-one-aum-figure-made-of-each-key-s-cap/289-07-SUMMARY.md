---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 07
subsystem: allocations UI / S2 Strategy cell line 2 and the e2e fixtures (UI PR, held under P-12)
tags: [aum, key-feeds, strategy-breakdown, census, e2e, reflow, axe, proof-01]
requires: [289-06, 289-11]
provides:
  - readKeyFeedsByApiKeyId (owner-scoped service-role feeds read, never fails the dashboard)
  - payload keyFeedsByApiKeyId, and apiKeys[].account_currency / history_inclusion in the payload type
  - S2 Strategy cell line 2 ("OKX · USDT · feeds Alpha")
  - seedAumBreakdownBook e2e helper, one-strategy and several-strategy reflow and axe cases, /profile?tab=exchanges axe case
affects: [289-08, 289-12, 289-13]
tech-stack:
  added: []
  patterns: [service-role read re-imposing ownership, counts-only failure log, trust-gated v2 curve seed]
key-files:
  created: []
  modified:
    - src/lib/queries.ts
    - src/lib/queries.my-allocation.test.ts
    - scripts/unbounded-select-census/ledger-ts.txt
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/app/(dashboard)/allocations/components/StrategyBreakdownTable.tsx
    - src/app/(dashboard)/allocations/components/StrategyBreakdownTable.test.tsx
    - e2e/helpers/seed-test-project.ts
    - e2e/reflow-sweep-authed.spec.ts
    - e2e/axe-app-wide.spec.ts
key-decisions:
  - "A key absent from keyFeedsByApiKeyId prints no feeds part (a failed read is {}); a key present with [] prints the venue and unit alone. Never 'feeds nothing' for a read that failed."
  - "A nameless composite feed prints 'a composite strategy'; a nameless single link prints 'Unnamed strategy', the fallback Profile's key card prints. Several feeds join with ', ' in sortFeeds order (interim, 289-13)."
requirements-completed: [BAUM-03]
status: partial
commits: 3
plan_head_before: 40bf0bb41ceb799d4dcbf2e207ebc400db8ec208
plan_head_after: 049fa72bf8e15ad3be34fc2ada0756bc45927cb7
actuals:
  tokens: 11250   # chars/4 over the realized diff (44,991 chars), plan_head_before..plan_head_after
  tasks: 2
  commits: 3
completed: 2026-12-21
---

# Phase 289 Plan 07: S2 Strategy cell line 2 and the seeded fixtures Summary

**Status: PARTIAL.** Task 1 is done and verified. Task 2's code is written, typechecked and collected by Playwright, but the seeded verify and its N7-B neuter were NOT run, because another session's local Supabase stack occupied the lane. That is a stated gap, not a pass. The UI PR is HELD under P-12: nothing here is pushed, opened or merged.

(`commits: 3` counts the code commits `de5dc9a06`, `793c761f4` and the review fix `049fa72bf` (which also carries this SUMMARY's first full form); a docs commit for the final frontmatter sits on top.)

## What changed

- `queries.ts`: the payload's `apiKeys` element type gains `account_currency` and `history_inclusion` (both optional, so hand-built fixtures compile; `getUserApiKeys` already projects them through `API_KEY_USER_COLUMNS`). New `readKeyFeedsByApiKeyId(userId, keyIds)` makes the two reads `GET /api/keys/feeds` makes, on the service role, in parallel: `strategy_keys` (`api_key_id, strategy_id, strategies ( name, status, user_id )`, `.in("api_key_id", keyIds)`) and `strategies` (`.eq("user_id", userId).in("api_key_id", keyIds)`). It builds the rows with the route's helpers (`compositeFeedFromRow`, `sortFeeds`). A failed read, or a throw, answers `{}` with ONE `console.error` and one `captureToSentry`, carrying stage, code and a key count only. `getMyAllocationDashboard` awaits it after the BTC benchmark read and sets `keyFeedsByApiKeyId` on both returns (fresh allocator and full book).
- `StrategyBreakdownTable.tsx`: new optional props `apiKeys` and `keyFeedsByApiKeyId`; line 2 (`data-testid="aum-strategy-line2"`, `text-caption text-text-secondary`) under the key label. `AllocationDashboardV2.tsx` passes both from the payload.
- `ledger-ts.txt`: two `PS` rows (`strategy_keys` and `strategies`, function `readKeyFeedsByApiKeyId`), `ENTRY_COUNT` 82 to 84.
- `seedAumBreakdownBook` (e2e helper): 1 or 3 keys on distinct venues (own `venue_account_id`, `account_currency` USDT, one holding each), and a version 2 trustworthy `equity_curve` row whose last point equals the sum of its `key_terminals` levels.
- Reflow sweep: `/allocations?tab=overview` for both fixtures at V390, V640 and V960, anchored on `h2:has-text("AUM by strategy")`, and the row count asserted equal to the key count. Axe spec: both `/allocations` fixtures on the Overview and Holdings tabs (UI-SPEC: "Overview and Holdings, one and several strategies") and `/profile?tab=exchanges` (several-strategy) at Desktop, mobile and ultrawide, strict all impacts. `anon-strategies-projection.test.ts` gains a `READER_CLASSES` entry for the new reader (Deviation 7).

## RED / GREEN records

Task 1, arms written first, RED at HEAD `40bf0bb41`:

```
component (StrategyBreakdownTable.test.tsx):   Tests  7 failed | 24 passed (31)
producer  (queries.my-allocation.test.ts -t):  Tests  7 failed | 1 passed | 247 skipped (255)
```
(The passing component arm is the negative arm "a key the payload's apiKeys does not carry prints no second line", which holds at HEAD by construction. The passing producer arm is "the payload's apiKeys carry account_currency and history_inclusion (R6)": the fake client returns the seeded rows whole, so it passes at HEAD; it pins the field names, and the type widening is what `npm run typecheck` checks. The seven producer failures include the rewritten Phase 224 pin, which failed on its new `keyFeedsByApiKeyId` assertion.)

GREEN after the change: `Test Files 7 passed (7)  Tests 356 passed (356)` over `queries.my-allocation.test.ts`, `StrategyBreakdownTable.test.tsx`, `unbounded-select-census.test.ts`, `api/keys/feeds/route.test.ts`, `aum-source-census.test.ts`, `copy-census.test.ts`, `degrade-warning-scan.test.ts`, `key-feeds.test.ts`.

Census before the ledger rows: `UNACCOUNTED src/lib/queries.ts:3740 strategy_keys readKeyFeedsByApiKeyId#1 UNBOUNDED` and `... :3744 strategies readKeyFeedsByApiKeyId#1 UNBOUNDED` (RED); after: `Test Files 2 passed (2)  Tests 19 passed (19)`.

`npm run typecheck`: exit 0 (run twice, the second time after the e2e edits, e2e is in `tsconfig`'s include). `npm run lint`: exit 0, 0 errors, 4 pre-existing warnings in files this plan did not touch, all repo check scripts printed OK.

`npx playwright test e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts --list --grep 'one-strategy|several-strategy|profile exchanges'`: `Total: 21 tests in 2 files` (15 axe: both `/allocations` fixtures on two tabs plus the profile case, each at 3 viewports; 6 reflow: 2 fixtures at 3 viewports). The Holdings axe rows were added after the first listing (15 tests then) on review; the final `typecheck` after that edit is recorded below.

## PROOF-01 records

### N7-A (feeds read unscoped) — recorded

Byte backup `queries.ts.bak07` in the session scratchpad, taken from the working source immediately before the Task 1 commit (`cmp` of the backup against the committed `src/lib/queries.ts` prints identical, checked after the commit). Neuter: the `.eq("user_id", userId)` line removed from the `strategies` read in `readKeyFeedsByApiKeyId`. Command: `npx vitest run src/lib/queries.my-allocation.test.ts -t "keyFeedsByApiKeyId"`.

```
First RED (neutered):
 × N7-A: another owner's strategy on the same key id never reaches the payload
     AssertionError: expected '{"k1":[{"strategy_id":"s-mine","name"…' not to contain 'Their Secret Fund'
 × the feeds reads ask only for the book's own key ids, and the strategies read carries the owner's id
     AssertionError: expected [] to deeply equal [ { column: 'user_id', …(1) } ]
 × the payload's apiKeys carry account_currency and history_inclusion (R6)   (cold-import test timeout at 5361 ms, the first test of the run; not a neuter RED, it passes in every other run)
 Test Files  1 failed (1)
      Tests  3 failed | 4 passed | 248 skipped (255)
Restore: cp queries.ts.bak07 -> src/lib/queries.ts, cmp: cmp ok
GREEN:  Test Files  1 passed (1)
        Tests  7 passed | 248 skipped (255)
```
The named arm for N7-A is the one that seeds another owner's strategy (and another owner's composite membership) on the same key id and asserts neither name reaches the payload. No git checkout, restore or stash was used.

### N7-B (the fixture does not drive S2) — NOT RUN

It needs the seeded lane. See "Seeded verify PENDING". No record exists, so none is claimed.

## Seeded verify PENDING

**The seeded verify was not run because the local lane was occupied.** `docker ps --filter name=^supabase_db_quantalyze$` printed `supabase_db_quantalyze` (up 51 minutes, another session's stack) at the start and again at the end of this plan. I did not touch it, per the brief. What this plan can claim for Task 2 is only: the code is written, `npm run typecheck` is green over it, and Playwright collects the 15 new cases. It cannot claim the cases PASS, that the fixture renders S2, or that `/profile?tab=exchanges` carries a visible `key-aum-basis` line for the seeded keys (that anchor is read from `AllocatorExchangeManager.tsx` and 289-11's SUMMARY, not observed).

Commands that remain, from the plan, in order, once no `supabase_db_quantalyze` container is running that you did not start:

1. `bash scripts/local-stack/run.sh --check-currency` (precondition, exit 0)
2. The five CI-step reproduction: `bash scripts/local-stack/run.sh up`; `bash scripts/local-stack/run.sh --assert-local-handoff scripts/local-stack/.stack-env`; export the six variables from the handoff's `API_URL`, `ANON_KEY` and `SERVICE_ROLE_KEY` lines as the `e2e-seeded` step "Lane handoff - assert loopback, then export the URL and keys to later steps" maps them (never print them); `SEED_CONFIRM_STAGING=true npx tsx scripts/seed-demo-data.ts`; `npm run build`; `npm run start &` and wait for `http://localhost:3000`.
3. The verify: `test -n "$TEST_SUPABASE_URL" && test -n "$TEST_SUPABASE_SERVICE_ROLE_KEY" && npx playwright test e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts --grep 'one-strategy|several-strategy|profile exchanges' --retries 0 --reporter=list` (every selected case passes, none skipped).
4. N7-B PROOF-01: in a byte copy of `e2e/helpers/seed-test-project.ts`, write the seeded row in `seedAumBreakdownBook` with `is_trustworthy: false`; run the verify; first RED expected: the one-strategy `/allocations` reflow case, failing while it waits for the `AUM by strategy` heading; restore with `cp`, `cmp`, run GREEN; record verbatim.
5. Teardown, pass or fail: stop the `npm run start` process by its PID, `bash scripts/local-stack/run.sh down`, then `bash scripts/local-stack/run.sh --assert-teardown` (exit 0).

Risks the seeded run may surface (unobserved): the `key-aum-basis` anchor on Profile for the seeded keys; whether `insert_api_key`'s follow-up UPDATE may set `account_currency` and `account_balance_usdt` on the service role (the columns' GRANT is for `authenticated`; the service role holds table-wide UPDATE elsewhere in these seeds, but this exact pair was not exercised); an axe finding on line 2 (`text-text-secondary` on white is the 6.65:1 token used elsewhere).

## Deviations from Plan

**1. [Rule 3 - Blocking] A Phase 224 pin contradicted the plan and was rewritten.**
- **Found during:** Task 1. `queries.my-allocation.test.ts` carried "the dashboard reads neither link table, and book membership is unchanged when both would fail" (Phase 224 DEAD-04), asserting zero `strategy_keys` and `strategies` reads in a dashboard load. The plan requires those two reads.
- **Fix:** the pin now asserts exactly one read of each, each keyed `.in("api_key_id", ...)` only, `keyFeedsByApiKeyId` equal to `{}` when both fail, and book membership unchanged. The membership half, which was the pin's point, is kept and still able to fail. The Phase 224 comment above it carries a dated note.
- **Commit:** `de5dc9a06`.

**2. [Rule 3] The payload `apiKeys` fields are optional** (`account_currency?`, `history_inclusion?`), not the plan's required `string | null`, because dozens of hand-built `MyAllocationDashboardPayload` fixtures would stop compiling. The producer always sets them through `getUserApiKeys`. The `history_inclusion` count in `queries.ts` is 4 as the acceptance criterion asks.

**3. [Rule 4 note, no change made] The feeds read is not inside `derivePhase07Fields`** (where `keyTerminals` is threaded), because that function is pure and synchronous and this read is async. The field is set at both return sites of `getMyAllocationDashboard` instead ("every site `keyTerminals` is threaded" is satisfied at the payload level: both returns).

**4. [Interim] A nameless single link prints `Unnamed strategy`.** The plan names only the nameless composite case. A single link with a null name reuses Profile's own fallback. Flag for 289-13 with the ", " join.

**5. [Scope] The axe Profile case asserts the first `key-aum-basis` line visible, not a count of three.** The count was a guess I could not check without the lane, and a wrong guess would fail CI for a reason unrelated to the gate.

**6. [Test-only] The fixture helper does not link a strategy to a key**, so the e2e books exercise line 2's venue and unit but not its `feeds` part. The `feeds` text is pinned by the component and producer arms.

**7. [Rule 3 - Blocking] `anon-strategies-projection.test.ts` classifies every exported reader of `strategies` in `queries.ts`**, and failed on the new one (`UNCLASSIFIED reader(s) of strategies in src/lib/queries.ts: readKeyFeedsByApiKeyId`). Added a `READER_CLASSES` entry, class `authenticated-owner`, scope `.eq("user_id", userId)`, reason naming the service role and that the owner filter is the only wall. The select (`id, name, status, api_key_id`) has no wildcard and no dollar-valued column, so the class's projection rules pass. File outside the plan's list; minimal.

**8. [Disclosure] The acceptance grep `feeds a composite strategy` is met by a docblock literal, not a rendered one.** The component prints the name part (`a composite strategy`) after `feeds `, so the full sentence is assembled at render time; the count of 1 comes from the doc comment that quotes 288's string. The real proof is the component test arm `a nameless composite feed prints feeds a composite strategy`.

**9. [Disclosure] The seed has no cleanup.** `seedAumBreakdownBook` mirrors `seedAllocatorBook` and the existing seeded describes: nothing tears the allocator down (`cleanupTestAllocator` exists in `cleanup-test-project.ts` and no sibling caller uses it for these). The seeded lane's database is private to the runner.

**Total deviations:** 9 (two blocking test touches, rest scope, interim and disclosure notes). **Impact:** none on UI-SPEC copy; no UI-SPEC and plan disagreement found (the plan's `text-text-secondary` for line 2 matches UI-SPEC "Muted: `text-text-secondary` for sentences").

## Out-of-scope failure found (not fixed here)

`src/__tests__/recompute-verdict-census.test.ts > retired surfaces are gone` FAILS at the plan's base commit `40bf0bb41`, independent of this plan: `retired: StrategyBreakdownTable is named by src/app/(dashboard)/allocations/AllocationDashboardV2.tsx, src/app/(dashboard)/allocations/components/StrategyBreakdownTable.tsx`. Phase 237's census lists the name `StrategyBreakdownTable` as a RETIRED surface (a different, removed component), and plan 289-06 reused the name for S2. Measured at base: 2 hits in `AllocationDashboardV2.tsx` and 1 in the component file, both from 289-06's commits (`29b96d895`, `f5e281924`). It will go red in CI on the UI PR. Needs a decision (rename the 289 component, or take the name off the `RETIRED` list with a reason); logged in `deferred-items.md`, not touched, because it is plan 06's collision and either fix touches a founder-ruled census.

## Other checks run

- `node scripts/verify-plan-anchors.mjs <289-07-PLAN.md>`: exit 0 (`claims: 3 checked`, `OK: 1 plan file(s), no stale claims`).
- `npx tsx scripts/check-planning-hygiene.ts`: OK (rules 1, 6, 7).
- Twenty test files that drive `getMyAllocationDashboard` or scan `queries.ts` (`queries.test.ts`, `queries.audit-2026-05-07.test.ts`, `getMyAllocationDashboard.scenario.test.ts`, `unit-switch-readers`, `phase-147-series-resolution-guards`, `holdings-history-reader-census`, `phase-84-asset-class-flow`, `outcomes-join-rls`, `holding-equity-contribution.parity`, `queries.benchmark-feed`, `figure-parity-pages`, `mt5-parity-surfaces`, `public-truth-census`, the allocations page and staleness tests, `scenario-share` page, and others): 516 passed, 4 failed. The four: the `anon-strategies-projection` classification (fixed, Deviation 7), the `recompute-verdict-census` collision above (pre-existing), and two `queries.audit-2026-05-07.test.ts` `getRealPortfolio` arms that timed out at 5.1 s under machine load and pass alone (known cold-import flake; the file passed on its own re-run).

## Not booked in WINDOWS.md

The unrun seeded verify and N7-B are NOT recorded in `.planning/WINDOWS.md` (this plan was told not to edit planning ledgers beyond its SUMMARY). A SUMMARY exists, so GSD tooling will count plan 07 as complete although the seeded verify and N7-B are open; `status: partial` in the frontmatter is the marker. The orchestrator should book the pending verify.

## Known Stubs

None.

## Threat Flags

None beyond the plan's register. T-289-16 (another tenant's strategy name in line 2) is mitigated and proven by N7-A; T-289-17 (unbounded read) by the two ledger rows, both `PS` with the route's own reasons.

## Self-Check: PASSED

- Files: `readKeyFeedsByApiKeyId` in `queries.ts` (1 export), `keyFeedsByApiKeyId` count in `queries.ts` 4 (>= 3), `history_inclusion` count 4 (>= 4), `feeds a composite strategy` in `StrategyBreakdownTable.tsx` 1, `AUM by strategy` in `reflow-sweep-authed.spec.ts` >= 1, `profile exchanges` in `axe-app-wide.spec.ts` >= 1, `seedAumBreakdownBook` exported.
- Commits `de5dc9a06` and `793c761f4` are ancestors of HEAD on `worktree-agent-289-p07`.
- Not self-checked, because not run: the seeded reflow and axe cases, N7-B, the teardown verify (the stack was never started by this plan).
- The UI PR is not merged (P-12).
