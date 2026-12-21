---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 10
subsystem: allocations UI / Holdings tab (UI PR, HELD under P-12)
tags: [aum, dust, positions-header, G2, G4, proof-01]
requires: [289-05]
provides:
  - "G2: the Positions header row (testid positions-header) reads 'Positions · read {day}' with the day in positions-read-day, absent when no row carries a day"
  - "G4: isDust(row, aumUsd), DUST_AUM_SHARE, DUST_RULE_CAPTION 'Small positions are under $50 or under 0.1% of AUM.'"
affects: [289-12]
tech-stack:
  added: []
  patterns: [allocationAum feeds the dust base; holdings sum no longer printed or divided by on the Holdings tab]
key-files:
  created: []
  modified:
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.positions-header.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.dust.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.unpriced-check.test.tsx
    - src/app/(dashboard)/allocations/lib/dust.ts
    - src/app/(dashboard)/allocations/lib/dust.test.ts
key-decisions:
  - "The header prints the read day through the shipped formatCloseDay (it returns formatDay of a valid calendar day), so it prints 288's formatDay string; the span text carries its own ' · read ' separator"
  - "The dust base is allocationAum(equityHistoryState, equityDailyPoints)?.usd ?? null, computed once and passed to both isDust calls"
  - "OI-1 unreported-derivative caption left as shipped (289-12 rules on it)"
requirements-completed: [EXPO-02, BAUM-01, PROOF-01]
status: complete
commits: 2
plan_head_before: 52a6eb02c1d2edc752532bd24ff46aaa3bfdd44d
plan_head_after: d6ae2c7aab7fe72075da07224e4f5f0861b075f0
actuals:
  tokens: 5900   # chars/4 over the realized diff (23,707 chars), plan_head_before..plan_head_after (SUMMARY commit excluded)
  tasks: 2
  commits: 2
duration: ~30min (approximate, from commit times)
---

# Phase 289 Plan 10: Holdings G2 header and G4 dust denominator Summary

The Holdings Positions header no longer prints the holdings sum as capital (it reads `Positions · read {day}`), and the dust rule's 0.1% test divides by AUM, the curve's last point, with only the $50 test applying when AUM is a dash. UI PR, HELD under P-12: built and green, not merged.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `994bdd241` | G2 header, tests re-pointed to `positions-header` / `positions-read-day` |
| 2 | `d6ae2c7aa` | G4: `isDust(row, aumUsd)`, `DUST_AUM_SHARE`, caption, `allocationAum` base, `bookEquity` memo removed |

## RED / GREEN records

Tracer (Task 1). To make the RED about the copy and not just a missing testid, the row testid was added first, then the arms were run against the shipped `Allocation equity` span:

```
FAIL  HoldingsTabPanel.positions-header.test.tsx > ... > tracer: reads 'Positions · read {day}' ...
AssertionError: expected 'PositionsAllocation equity $43,700 · …' to be 'Positions · read Nov 7, 2026'
FAIL ... > prints no holdings-sum figure ...      expected 'PositionsAllocation equity $43,700 · …' not to contain '$'
FAIL ... > with no read day the header reads 'Positions' alone ...  expected 'PositionsAllocation equity $43,700' to be 'Positions'
FAIL ... > an empty book reads 'Positions' alone ...                expected 'PositionsAllocation equity —' to be 'Positions'
Tests  4 failed | 8 passed (12)
```
After the header edit: `Test Files 3 passed (3)  Tests 28 passed (28)` over the three Holdings files. Tracer verified end-to-end before expanding.

Task 2 arms (before `dust.ts` / the denominator changed):

```
FAIL HoldingsTabPanel.dust.test.tsx > the rule's edges > 289 G4 / N10-A: the 0.1% share divides by AUM, never by the holdings sum
AssertionError: expected [ 'BTC', 'EIGHTY' ] to deeply equal [ 'BTC' ]
FAIL lib/dust.test.ts > dust copy > the caption states the rule the function implements
Tests  2 failed | 37 passed (39)
```
After: the Holdings directory run is `Test Files 194 passed | 1 failed (195)`; the one failure, `RiskTabPanel.book-series.test.tsx > ready, empty legacy strategies: VaR ...`, is a file this plan does not touch and passes alone (`Tests 3 passed (3)`), a load flake of the 195-file parallel run. With the two copy-census files and the four plan test files: `Test Files 6 passed (6)  Tests 97 passed (97)`. `npm run typecheck` exit 0, `npm run lint` exit 0.

## PROOF-01 records

Byte backups in the session scratchpad (`Holdings.n10.bak`), restore by `cp`, verified by `cmp`; no git checkout, restore or stash.

| Id | Neuter | First RED | Restore | GREEN |
|---|---|---|---|---|
| N10-A holdings sum back as the dust denominator | `HoldingsTabPanel.tsx`: the `aumUsd` memo body became `bookEquityUsd(holdingsSummary)` (import re-added) | `FAIL HoldingsTabPanel.dust.test.tsx > the rule's edges > 289 G4 / N10-A: the 0.1% share divides by AUM, never by the holdings sum`; `AssertionError: expected [ 'BTC', 'EIGHTY' ] to deeply equal [ 'BTC' ]`; `Tests  1 failed \| 17 passed (18)` | `cmp ok` | `Tests  18 passed (18)` |
| N10-B old header back | `HoldingsTabPanel.tsx`: the `positions-read-day` span replaced by the shipped `positions-book-equity` span with `Allocation equity {formatUsd(bookEquityUsd(holdingsSummary))}` and the read-day tail | `FAIL positions-header.test.tsx > ... > tracer: reads 'Positions · read {day}' ...`; `AssertionError: expected 'PositionsAllocation equity $43,700 · …' to be 'Positions · read Nov 7, 2026'`; `Tests  4 failed \| 4 passed (8)` | `cmp ok` | `Tests  8 passed (8)` |

## Acceptance greps (at d6ae2c7aa)

- `Allocation equity` in `HoldingsTabPanel.tsx`: 0. `positions-book-equity` in it: 0.
- `of allocation equity` in `dust.ts`: 0. `under 0.1% of AUM` in `dust.ts`: 1.
- `DUST_BOOK_SHARE` in `src`: 0.

## Deviations from Plan

**1. [Rule 3 - Blocking] The dust tests that exercise the 0.1% share needed an AUM input.** The Holdings dust test payload had `equityDailyPoints: []` and no `equityHistoryState`, so with the denominator now AUM the share arms (exactly $50, exactly 0.1% of 1,000,000) would see a dash. `renderBook(book, aum)` now supplies a `ready` one-point curve (or `rebuilding` with none); the unit arms in `dust.test.ts` only had their wording renamed. Values and edges are unchanged, nothing re-pinned.

**2. [Scope] `formatUsd` import removed from `HoldingsTabPanel.tsx`** (unused after the header lost the figure; lint warning otherwise). `bookEquityUsd` is no longer imported by the Holdings panel; `lib/book-figures.ts` keeps it for `AllocationsTabs.tsx` until 289-12 removes it, as the plan flags.

**3. [Commit split] The header testid rename in `HoldingsTabPanel.dust.test.tsx` was committed with Task 1 (header-only edits), and its G4 arms with Task 2**, so each commit is green on its own.

**Total deviations:** 3, none changing the contract. No UI-SPEC copy was altered or invented (header and caption verbatim).

## Known Stubs

None.

## Threat Flags

None. T-289-21 mitigated: one base (AUM), $50-only fallback when AUM is a dash, N10-A shows the base cannot silently revert.

## Notes for 289-12

- OI-1: the `positions-unreported-caption` under the Positions header is unchanged.
- `bookEquityUsd` in `lib/book-figures.ts` now has `AllocationsTabs.tsx` (the `AddAllocationFlow` share line) as its only non-test consumer in the Holdings area; removal is 289-12's.
- Held under P-12: nothing merged or pushed.

## Self-Check: PASSED

Commits `994bdd241` and `d6ae2c7aa` are ancestors of HEAD; all six modified files exist; the three acceptance greps and both PROOF-01 records are in this file.
