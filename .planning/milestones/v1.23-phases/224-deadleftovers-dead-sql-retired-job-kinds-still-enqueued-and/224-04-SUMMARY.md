---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 04
subsystem: allocations-ui
tags: [dead-code, dead-03, live-holdings-summary, scenario-composer]
requires: []
provides:
  - "summarizeLiveHoldings without the manager-side argument; LiveHoldingsSummary without excludedManagerSide"
affects:
  - src/app/(dashboard)/allocations/lib/live-holdings-summary.ts
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
key-files:
  modified:
    - src/app/(dashboard)/allocations/lib/live-holdings-summary.ts
    - src/app/(dashboard)/allocations/lib/live-holdings-summary.test.ts
    - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
decisions:
  - "Conservation invariant kept; the manager-side part was removed from its sums, the invariant itself was not deleted."
metrics:
  tasks: 2
  files: 5
status: complete
actuals:
  tokens: 21000
  tasks: 2
  commits: 2
plan_head_before: 6879a682a4a0c615dd0833a955e2f6ca8102b9e1
plan_head_after: a9da0e4af70fb9eb017dd73b22fea699919e357f
completed: 2026-11-28
---

# Phase 224 Plan 04: manager-side leftovers (DEAD-03) Summary

`managerSideKeyIds`, the `managerSideApiKeyIds` argument and `excludedManagerSide` are deleted from the live-holdings summary and the composer, with their tests; the conservation invariant still bites.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 (tracer) | manager-side part leaves summary + composer in one path | a5f8912f4 |
| 2 | composer and holdings-panel tests stop passing the removed argument | a9da0e4af |

## What changed

- `live-holdings-summary.ts`: deleted `managerSideKeyIds`, the `managerSideApiKeyIds` argument, the `managerSide` Set and its first branch, `LiveHoldingsSummary.excludedManagerSide` (field, initialiser, `addTo` call), and the doc sentences naming them (including the "MINUS the keys the payload names as manager-side" clauses on `excludedUntrusted`, `excludedUnknownStatus` and `excludedTrusted`). The first branch of the narrowing chain is now `if (untrusted)`.
- `ScenarioComposer.tsx`: removed the import, the `useMemo` deriving `managerSideApiKeyIds`, and the argument and dependency passing it. `allocatorEligibleApiKeyIds` (live) untouched.
- `live-holdings-summary.test.ts`: deleted the `managerSideKeyIds` describe block, the three `it`s that asserted manager-side exclusion (round 3 WR-01 manager-side, D-20 review WR-01, D-20 residual) and the manager-side `it` of the SC-4 block. The D-20 `$Y` test was rewritten to its surviving half (sign_in_failed + revoked key counted, 15,555 over 2 holdings, hand-listed). In the generated-book conservation test the manager-side draw, sum term, count term and label were removed; the invariant stays (`excludedAmount` and `excludedCount` over the four remaining parts equal the independent oracle).
- `ScenarioComposer.test.tsx`: deleted the "D-20 (review round 2 WR-01)" `it` plus the pass-through `vi.mock` spy on `summarizeLiveHoldings` and the import that existed only for it (they would otherwise be dead and lint-warn). No `equityCurveSource` row touched (plan 07's).
- `HoldingsTabPanel.exposure-agreement.test.tsx`: dropped the one `managerSideApiKeyIds: []`.

## PROOF-01 (conservation invariant still bites)

Byte backup (`cp`), then `summarizeLiveHoldings`'s `addTo(out.excludedUntrusted, ...)` neutered (holding dropped), conservation test RED:

```
 ❯ |jsdom| src/app/(dashboard)/allocations/lib/live-holdings-summary.test.ts (81 tests | 1 failed | 80 skipped) 9ms
   ❯ summarizeLiveHoldings — [167.1.2 SC-4] conservation over generated books (1)
     × for every generated book: each toggled-on row is in exactly one of the total, an excluded part or pnlMissing, and the amounts match an independent inline rule 7ms
AssertionError: case 0: {"contributing":["aumtrust-key-a","aumtrust-key-h","conservation-key-x"]}: expected +0 to be close to -9416, received difference is 9416, but expected 5e-7
 Test Files  1 failed (1)
      Tests  1 failed | 80 skipped (81)
```

Restored with `cp` back; `cmp` printed `CMP-OK` (byte-identical); GREEN:

```
 Test Files  1 passed (1)
      Tests  81 passed (81)
```

The generator's non-vacuity floors (trusted exclusion, not-connected exclusion, pnlMissing, priceGap each >20 cases) still pass after the generator lost one `rand()` draw.

## Verification

- `npx vitest run "src/app/(dashboard)/allocations" src/__tests__/holding-scope-key-census.test.ts`: 193 files, 3499 tests passed.
- `npx tsc --noEmit -p tsconfig.json`: exit 0, no `error TS`.
- `npx eslint` on the five files: clean.
- `grep -cE 'managerSideKeyIds|excludedManagerSide|managerSideApiKeyIds'` on `live-holdings-summary.ts` and `ScenarioComposer.tsx`: 0 and 0; `grep -rlw managerSideApiKeyIds src`: nothing (exit 1); `allocatorEligibleApiKeyIds` in `ScenarioComposer.tsx`: 6 (>=1).

## Deviations from Plan

**1. [Rule 3 - Blocking/cleanliness] Removed the now-dead `summarizeLiveHoldings` pass-through spy and import in `ScenarioComposer.test.tsx`.** Found at lint: the import was unused after the D-20 test was deleted, and the `vi.mock` spy existed only for it. Both removed in the Task 2 commit. File was already in the plan's `files_modified`.

**2. Rewrote one survivor test rather than deleting it.** The "D-20 (review WR-01)" `$Y` test also covered the still-live sign_in_failed + revoked counting; kept as a manager-side-free test (same 15,555 figure).

Not touched, out of scope: `src/lib/queries.ts:3059` comment mentions "`managerSide*` plumbing" (queries.ts belongs to plans 03/07; the comment does not match the deleted identifiers' grep and is a plan 07 pointer to fix if wanted).

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

- Commits a5f8912f4 and a9da0e4af on `wt/224-p04`, ancestors of HEAD.
- All five modified files present; no STATE.md / ROADMAP.md changes.
