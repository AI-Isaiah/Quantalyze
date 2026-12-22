---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 02
subsystem: allocations-lib
tags: [glance, factsheet-payload, windowView, leg-clock, annualization, proof-01]
requires: []
provides:
  - "bookGlanceFigures(payload): the glance's ytd, gated Sharpe and trailing-year Max DD read off one FactsheetPayload"
  - "bookAssetClass(legKeyIds, exchangeById): the one leg-to-clock rule for the book"
affects: [293-04, 293-05]
tech-stack:
  added: []
  patterns:
    - "figures read off the payload's own derive (windowView over a trailing index range), never a second computation"
    - "the leg clock calls the shipped closed-sets helpers; no 365 or 252 literal"
key-files:
  created:
    - "src/app/(dashboard)/allocations/lib/book-glance.ts"
    - "src/app/(dashboard)/allocations/lib/book-glance.test.ts"
    - "src/lib/book-asset-class.ts"
    - "src/lib/book-asset-class.test.ts"
  modified: []
decisions:
  - "A payload with no figureRecord returns Sharpe null with state \"null\" (not the gate's value-passing \"null\" state): an ungated Sharpe is never returned."
  - "bookAssetClass ignores a non-string exchange entry (typeof guard), so an inherited object property such as \"constructor\" reads as an unknown leg (crypto) instead of throwing in assetClassForExchange."
status: complete
commits: 2
plan_head_before: 067cf60301a29b0b8655ce96e1b4b4b76412fc29
plan_head_after: c42a12e26bcde010f82cddc3c1bed21be33da3d9
actuals:
  tokens: 4000
  tasks: 2
  commits: 2
metrics:
  completed: 2026-12-21
---

# Phase 293 Plan 02: the glance figures and the leg clock as tested pure helpers Summary

Two new pure modules, no production importer yet: `bookGlanceFigures` reads YTD, the gated Sharpe and the trailing-year Max DD off the one `FactsheetPayload` (YTD and Sharpe as the payload's own, Max DD 12m through the shipped `windowView` over the days after the last return day minus 365), and `bookAssetClass` turns a leg roster into the risk clock (pure MT5 is traditional/252; any crypto, unknown or unsupported leg and an empty or absent roster are crypto/365) through `assetClassForExchange` + `blendPeriodsPerYear` + `annualizationPeriods`. No displayed figure moves.

## What was built

- `book-glance.ts`: `bookGlanceFigures(payload)` and `BookGlanceFigures` (`ytd`, `sharpe`, `sharpeState`, `sharpeRecord`, `maxDd12m`, `seriesEndDay`). Reads no clock. Non-finite figures read null. The doc states the caller memoises it once per payload, above the `no_eligible_key` early return.
- `book-glance.test.ts` (7 tests), every payload from the real `buildAllocatorPortfolioFactsheetPayload`: the three figures against the payload and an independent index scan; the cross-language literal (0.10 then 0.05 equals 0.10251937963701728 + 0.05248062036298275 at rel 1e-12); the hand-computed 20% trailing drawdown (peak 1.10, trough 0.88) beside an older -50% day; a series starting after the year's first session (ytd null, Sharpe and Max DD still derived); a one-year gap (trailing year under 2 returns, Max DD 12m null); null/undefined payload; no figure record and NaN inputs.
- `book-asset-class.ts` + `book-asset-class.test.ts` (7 tests): one `it` per arm, each also asserting `annualizationPeriods(class)` against `PERIODS_PER_YEAR_*`.

## Verification

- `npx vitest run "src/app/(dashboard)/allocations/lib/book-glance.test.ts" src/lib/book-asset-class.test.ts`: 14 passed.
- `npx vitest run src/lib/book-asset-class.test.ts src/lib/closed-sets.test.ts src/__tests__/annualization-census.test.ts`: 66 passed, census test unedited.
- `npm run typecheck`: exit 0. `npx eslint` on all four files: clean.
- `node scripts/verify-plan-anchors.mjs <this plan>`: OK, no stale claims (before editing and at the end).
- `git rev-list --count 067cf6030..HEAD` = 2.

## PROOF-01 records

Method for all four: byte backup outside the repo, neuter, run, take the RED lines, `cp` back, `cmp`, re-run GREEN. No neuter is in any commit. `npm ci` was run first (the worktree had no `node_modules`).

**N6** (Task 1; Max DD 12m reads the whole-record drawdown)
- Neuter: in `book-glance.ts`, `finiteOrNull(view.strategyMetrics.max_dd)` replaced by `finiteOrNull(payload.strategyMetrics.max_dd)`.
- Command: `npx vitest run "src/app/(dashboard)/allocations/lib/book-glance.test.ts"`
- RED: `× takes the trailing year's drawdown, not the whole record's, when the deepest drawdown is older` / `AssertionError: expected 0.5599999999999999 to be close to 0.2, received difference is 0.35999999999999993, but expected 5e-13` / `Tests  1 failed | 6 passed (7)`
- `cmp restore: identical`; GREEN: `Tests  7 passed (7)`

**N7a** (Task 2; empty-roster guard removed, `length === 0` clause dropped)
- Neuter: `if (!legKeyIds || legKeyIds.length === 0) return "crypto";` replaced by `if (!legKeyIds) return "crypto";`.
- Command: `npx vitest run src/lib/book-asset-class.test.ts`
- RED: `× reads an empty, null or absent roster as crypto, never the empty blend's traditional count` / `AssertionError: expected 'traditional' to be 'crypto'` / `Tests  1 failed | 6 passed (7)`
- `cmp restore: identical`; GREEN: `Tests  7 passed (7)`

**N7b** (Task 2; function forced to return "crypto")
- Neuter: the final `return blendPeriodsPerYear(legs) === ... ? "traditional" : "crypto"` replaced by `void legs; return "crypto";`.
- Command: `npx vitest run src/lib/book-asset-class.test.ts`
- RED: first arm `× reads a pure-MT5 book as traditional (252)` / `AssertionError: expected 'crypto' to be 'traditional'` / `Tests  3 failed | 4 passed (7)`
- `cmp restore: identical`; GREEN: `Tests  7 passed (7)`

**N7c** (extra, for T-293-05; unknown legs dropped before the blend)
- Neuter: `blendPeriodsPerYear(legs)` replaced by `blendPeriodsPerYear(legs.filter((l) => l.asset_class !== null))`.
- Command: `npx vitest run src/lib/book-asset-class.test.ts`
- RED: `× reads an id with no exchange entry as crypto: an unknown leg is never dropped` and `× reads an unsupported exchange string as crypto` / `AssertionError: expected 'traditional' to be 'crypto'` / `Tests  2 failed | 5 passed (7)`
- `cmp restore: identical`; GREEN: `Tests  7 passed (7)`

## Deviations from Plan

**1. [Rule 2 - robustness] typeof guard on the exchange map entry.** The plan maps `assetClassForExchange(exchangeById[id])` directly; an id such as `"constructor"` against a plain object returns an inherited function and `assetClassForExchange` would throw on `.toLowerCase`. `bookAssetClass` passes only string entries and reads anything else as unknown (crypto). Arm pinned in the unknown-id test. Commit `c42a12e26`.

Otherwise none: the plan executed as written. The N7c neuter is additive evidence for T-293-05, not a plan requirement.

## Known Stubs

None.

## Threat Flags

None. Both modules are pure and read no network, auth or storage surface.

## Flagged assumptions carried to the hand-back

- CONTEXT window anchor: the trailing year anchors to the series' last return day, never the clock [ASSUMPTION, founder to confirm].
- A3: `windowView`'s per-render cost is acceptable once memoised (measured in plan 05).
- CONTEXT founder question: a BTC-denominated MT5 account keeps the venue rule (252), default taken.
- Both modules have no production importer until plans 04 and 05; knip is a non-blocking report.
- Branch not pushed; no PROD write; no Docker used.

## Self-Check: PASSED

- Files present: `src/app/(dashboard)/allocations/lib/book-glance.ts`, `src/app/(dashboard)/allocations/lib/book-glance.test.ts`, `src/lib/book-asset-class.ts`, `src/lib/book-asset-class.test.ts`.
- Commits `d22f56904` and `c42a12e26` are ancestors of HEAD.
