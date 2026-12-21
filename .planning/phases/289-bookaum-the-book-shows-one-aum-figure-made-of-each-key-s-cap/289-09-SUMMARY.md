---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 09
subsystem: allocations UI + commit route (UI PR, held under P-12)
tags: [aum, add-allocation, G5, sizing_base, commit-route, audit, proof-01]
requires: [289-05]
provides:
  - AddAllocationFlow share line "≈ {p}% of your AUM ({AUM})." on allocationAum(...).usd, not rendered when AUM is a dash
  - aumUsd prop and buildAllocationRequest argument (renamed from bookEquityUsd), AUM_UNAVAILABLE_MESSAGE, aboveAumMessage
  - optional closed-set sizing_base "allocation_aum" on the commit request, sent by the Add allocation flow only
  - audit sentinel server_allocation_aum (percent_allocated x the curve's last point) and the pre-RPC 422 "AUM unavailable"
affects: [289-10 to 289-13]
tech-stack:
  added: []
  patterns: [additive-optional request field in the manual_aum_usd voice, pre-RPC server-side read of the dashboard's own curve and key readers, one-literal cross-pin between route and flow]
key-files:
  created:
    - src/app/api/allocator/scenario/commit/route.allocation-aum.test.ts
  modified:
    - src/app/(dashboard)/allocations/AllocationsTabs.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.addalloc.test.tsx
    - src/app/(dashboard)/allocations/components/AddAllocationFlow.tsx
    - src/app/(dashboard)/allocations/components/AddAllocationFlow.test.tsx
    - src/app/(dashboard)/allocations/lib/add-allocation.ts
    - src/app/(dashboard)/allocations/lib/add-allocation.test.ts
    - src/app/api/allocator/scenario/commit/route.ts
key-decisions:
  - "Add allocation divides by allocationAum(equityHistoryState, equityDailyPoints).usd; the holdings sum no longer reaches the flow (ruling (e), EXPO-02)"
  - "The route re-base is scoped by sizing_base (orchestrator ruling 2026-12-20): the Scenario composer's commits keep the holdings-equity base on percent and audit size"
  - "The AUM-dash refusal is a 422 with error 'AUM unavailable', mapped by the flow to the amount-field refusal and not to an envelope; the kept idempotency key and body are dropped because nothing was recorded"
  - "sizing_base is closed to voluntary_add and refused 400 before the rate-limit token is spent (B15 ordering)"
requirements-completed: [EXPO-02, BAUM-01, PROOF-01]
status: complete
commits: 3
plan_head_before: 52a6eb02c1d2edc752532bd24ff46aaa3bfdd44d
plan_head_after: fddf36f0d4cee79ee54a64f17be1be24130080a0
actuals:
  tokens: 14300   # chars/4 over the realized diff (57,194 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 3
duration: ~65min (approximate)
completed: 2026-12-20
---

# Phase 289 Plan 09: Add allocation sizes against AUM Summary

The Add allocation flow's share line, its two refusals and the stored `percent_allocated` now rest on the allocation's AUM (the accepted curve's last point), and the commit route sizes that row's audit entry on the same figure, so the audit size equals the typed amount. The UI PR is HELD under P-12: nothing here is merged.

## What changed

- `AllocationsTabs.tsx`: the `bookEquity` memo over the holdings rows became `aumUsd` over `allocationAum(equityHistoryState, equityDailyPoints)?.usd ?? null`, passed to the flow. The `bookEquityUsd` import left the file.
- `AddAllocationFlow.tsx`: prop `bookEquityUsd` renamed `aumUsd`; the share line reads `≈ {p}% of your AUM ({AUM}).` and keeps its guards (not under `allKeysStale`, not on a non-positive or non-finite AUM, not on an unparsable amount). A 422 whose `error` is `AUM unavailable` sets the amount-field refusal and focus, drops the kept idempotency key and body (nothing was recorded), and shows no envelope.
- `lib/add-allocation.ts`: argument `aumUsd`; `AUM_UNAVAILABLE_MESSAGE` and `aboveAumMessage` replace the two allocation-equity refusals; the third-party body carries `sizing_base: "allocation_aum"` beside `diffs` (the own-capital body is unchanged).
- `commit/route.ts`: optional `sizing_base: z.literal("allocation_aum")`. When present: a non-`voluntary_add` diff is a 400 (before the rate-limit token); then, before the RPC, the caller's own `equity_curve` row (user client, `.eq("allocator_id", user.id)`, `.maybeSingle()`) and `getUserApiKeys(user.id)` feed `extractTrustworthyDerivedSeries`, `equityHistoryReadiness` and `allocationAum`. AUM `—`, or a failed read (logged and sent to Sentry with no amount), is a 422 `AUM unavailable` and no RPC. In the audit arm a `voluntary_add` of such a request is sized `percent_allocated x AUM / 100` under the new sentinel `server_allocation_aum`; every other request takes the shipped arms unchanged.

## RED / GREEN records

Task 1 tracer, before any source edit (`AllocationsTabs.addalloc.test.tsx`, the flow receives the curve's last point while holdings sum to 60,000):

```
AssertionError: expected undefined to be 100000 // Object.is equality      (T_ADDALLOC_3)
AssertionError: expected undefined to be null                              (T_ADDALLOC_3b)
Tests  2 failed | 11 passed (13)
```
After the source edit: `Test Files  2 passed (2)  Tests  83 passed (83)` over the two Task 1 files; `⚡ Tracer verified end-to-end — expanding`.

Rule 9, the leaving copy (`of your allocation equity`): the new arm `prints no 'of your allocation equity' wording even with a share line showing` went RED with the old wording restored in a byte copy of the flow (`Unable to find an element with the text: /of your AUM/`, 1 failed), then `cp` back, `cmp` OK, 70 passed. The negative `queryByText(/of your allocation equity/)` assertions sit after the positive one in that arm and in the `prints no share line when %s` arms, so the RED fired on the positive assertion first.

Task 2 arms, after the test edits and before the helper edit: `Tests 17 failed` across `add-allocation.test.ts` and `AddAllocationFlow.test.tsx` (the refusal, body and divisor arms). GREEN after: the allocations directory ran 3,517 tests, 1 failure under CPU load (`RiskTabPanel.book-series.test.tsx`), which passes alone (3 passed).

Task 3 arms, new file before the route edit: 10 of 15 failed (`expected 'server_aum' to be 'server_allocation_aum'`, `expected 200 to be 422` on all five refusal arms, the three closed-scope arms, and the string pin). After: `src/app/api/allocator/scenario/commit` plus the flow file plus the unbounded-select census: `Test Files 7 passed  Tests 197 passed | 1 skipped` (the skip is the pre-existing `[live-DB]` `it.skipIf(!HAS_LIVE_DB)` in `route.test.ts`).

## PROOF-01 records

Byte backups in the session scratchpad; restore by `cp`, verified by `cmp`; no git checkout, restore or stash; no value re-pinned; no skip added.

| Id | Neuter | First RED | Restore | GREEN |
|---|---|---|---|---|
| N9-A | byte copy of `AllocationsTabs.tsx`: `aumUsd` computed as `bookEquityUsd(props.holdingsSummary ?? [])` | `T_ADDALLOC_3`: `AssertionError: expected 60000 to be 100000`; `T_ADDALLOC_3b`: `expected 60000 to be null`; `Tests 2 failed \| 11 passed (13)` | `cp` back, `cmp` `CMP_OK` | `Tests 13 passed (13)` |
| N9-B | byte copy of `add-allocation.ts`: divide `percent_allocated` by `aumUsd * 2` | the `percent_allocated: 25` arm: `expected 12.5 to be 25`; also `expected 50 to be 100`, `expected 16.666666666666664 to be 33.33333333333333`; `Tests 4 failed \| 51 passed (55)` | `cp` back, `cmp` `CMP_OK` | `Tests 55 passed (55)` |
| N9-C | byte copy of `route.ts`: the `server_allocation_aum` arm sized from `serverAumUsd` | the one-base arm: `AssertionError: expected 15000 to be 25000`; `Tests 1 failed \| 14 passed (15)` | `cp` back, `cmp` `CMP_OK` | `Tests 15 passed (15)` |
| N9-D | byte copy of `route.ts`: the pre-RPC refusal skipped (`if (false as boolean)`) | the five refusal arms, `AssertionError: expected 200 to be 422`; `Tests 5 failed \| 10 passed (15)`. The 200 status assertion precedes the `mockRpc not called` assertion in each arm, so the named arm reds on status first | `cp` back, `cmp` `CMP_OK` | `Tests 15 passed (15)` |
| N9-E (extra, T-289-28) | byte copy of `route.ts`: the `.eq("allocator_id", user.id)` line on the curve read deleted | the own-row arm (another allocator's 999,999 curve served first): `AssertionError: expected 249999.75 to be 25000`; `Tests 1 failed \| 13 passed (14)` | `cp` back, `cmp` `CMP_OK` | `Tests 14 passed (14)` |

## Flagged copy

- `We cannot size this allocation until your AUM is available.` and `Enter an amount up to your AUM ({AUM in USD}).` are NOT in 288's tables. They are the G5 substitution ("allocation equity" becomes "AUM", ruling (e)) applied to the two shipped refusals with their structure kept. The 288 owner may replace them; the strings live as `AUM_UNAVAILABLE_MESSAGE` and `aboveAumMessage` in `lib/add-allocation.ts`.
- The share line is G5's text verbatim: `≈ {p}% of your AUM ({AUM in USD}).`
- The 422 route error `AUM unavailable` and its `detail` sentence (`Your AUM is not available, so this allocation cannot be sized. Nothing was recorded.`) are API text, never shown: the flow replaces them with the refusal above.

## Deviations from Plan

**1. [Rule 2 - missing critical] Rate-limit ordering for the closed-scope check**
- **Found during:** Task 3
- **Issue:** the plan places the `sizing_base` / non-`voluntary_add` 400 "after parsing and before the commit RPC". Putting it next to the AUM read would spend the caller's rate-limit token on a request that is pure-validation invalid, against the route's B15 limiter-ordering rule.
- **Fix:** the 400 sits immediately after the diff normalisation and before the rate-limit; the AUM read stays after `createClient()` and before the RPC.
- **Files modified:** `src/app/api/allocator/scenario/commit/route.ts`
- **Commit:** fddf36f0d

**2. [Rule 2 - missing critical] The kept idempotency key is dropped on the AUM refusal**
- **Found during:** Task 3
- **Issue:** the flow keeps the first body under a kept `Idempotency-Key` for Retry. After a pre-RPC 422 nothing was recorded, so a later send with another amount would re-send the stale body.
- **Fix:** on `AUM unavailable` the flow nulls `idempotencyKeyRef`, so the next send builds a fresh body under a fresh key (pinned by a new flow arm).
- **Files modified:** `AddAllocationFlow.tsx`, `AddAllocationFlow.test.tsx`
- **Commit:** fddf36f0d

**3. [Rule 3 - blocker] The route test harness gained `maybeSingle`, a keys error and a curve-read error**
- **Found during:** Task 3
- **Issue:** the copied per-key-aum harness had no `maybeSingle` and one shared `holdingsError` for keys and holdings.
- **Fix:** the new test file's harness adds `maybeSingle` (first row or null), `keysError` and `derivedError`. `route.per-key-aum.test.ts` is untouched.
- **Commit:** fddf36f0d

**Total deviations:** 3 auto-fixed (2 Rule 2, 1 Rule 3). **Impact:** none on scope or on the plan's truths.

## Known limit (recorded, not fixed)

An idempotent RETRY of an Add allocation commit that already landed, sent after AUM has become a dash (for example the curve was rebuilt in between), is refused 422 before the RPC, so the cached replay is not reached. The allocator sees the AUM refusal while the row exists under Outcomes. The route comment names it. Closing it would need the idempotency lookup ahead of the AUM read, which the plan does not ask for.

## Verification

- `npx vitest run 'src/app/(dashboard)/allocations' src/app/api/allocator/scenario/commit src/__tests__/copy-census.test.ts src/__tests__/aum-source-census.test.ts src/__tests__/unbounded-select-census.test.ts`: green. Run in three groups because a single run under load timed out unrelated, heavy files (`ScenarioComposer.save`, `AlphaBetaDecomposition.book-btc`, `DrawdownChart.scenario`, `scenario-factsheet-payload.pending`, `RiskTabPanel.book-series`), each of which passes alone; `components/` 65 files 1,654 tests, `lib` + `widgets` + `AllocationsTabs` + the route directory + the censuses 98 files 1,517 passed | 1 skipped.
- Route-adjacent files (`holding-scope-key-census`, `scenario-commit-rls`, `bridge-outcomes-voluntary-schema`, `scenario-commit-batch-tx`, `contracts-registry`, `check-zod-db-check-parity`, `audit-coverage`, `limiter-ordering`, `withAuth`): 7 passed, 2 skipped (live-DB). `src/__tests__/contracts/ci-apt-bounded.contract.test.ts` R4 (`scripts/ci-apt.sh --self-test`) timed out at 55 s in this worktree; it does not touch this plan's files and was not investigated.
- `npm run typecheck` exit 0. `npm run lint` exit 0 (eslint, route-manifest, route-contract, planning hygiene, canonical domain, demo digests).
- Acceptance: `grep -a -c 'of your allocation equity'` in the flow is 0; `grep -a -c 'allocationAum('` in `AllocationsTabs.tsx` is 1; `grep -a -c 'allocation equity'` in `add-allocation.ts` is 0; `grep -rn -a -E 'BOOK_EQUITY_UNAVAILABLE_MESSAGE|aboveBookEquityMessage' src | wc -l` is 0; `server_allocation_aum` in `route.ts` is 3 and `sizing_base` is 8.
- The UI PR is not merged (P-12).

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: T-289-20 (one divisor, N9-A and N9-B), T-289-27 (closed literal, `voluntary_add` only, N9-C and the closed-scope arms), T-289-28 (own-row read, N9-E; the read error is logged with no amount).

## Self-Check: PASSED

- Created file present: `src/app/api/allocator/scenario/commit/route.allocation-aum.test.ts`.
- Commits `fdf48d2f3`, `ef6366b61` and `fddf36f0d` are ancestors of HEAD.
