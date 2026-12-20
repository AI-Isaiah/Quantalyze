---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 06
subsystem: allocations UI / S2 "AUM by strategy" (UI PR, held under P-12)
tags: [aum, key_terminals, strategy-breakdown, return-ytd, degrade-registry, census, proof-01]
requires: [289-05]
provides:
  - StrategyBreakdownTable (S2: header, rows, tfoot Total, rounding caption), mounted directly after MissingDataMessage
  - returnYtd in src/lib/aum-breakdown.ts
  - reader rule: a basis never travels without its reading day
  - registry entries allocation.aum-by-strategy.not-priced and allocation.aum-by-strategy.wallet-only
affects: [289-07, 289-08, 289-12, 289-13]
tech-stack:
  added: []
  patterns: [tfoot Total row with th scope=row, DegradeLine captions under a key label, printed-row rounding check]
key-files:
  created:
    - src/app/(dashboard)/allocations/components/StrategyBreakdownTable.tsx
    - src/app/(dashboard)/allocations/components/StrategyBreakdownTable.test.tsx
  modified:
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/lib/aum-breakdown.ts
    - src/lib/aum-breakdown.test.ts
    - src/lib/degrade-warnings.ts
    - src/lib/degrade-warnings.test.tsx
    - src/__tests__/degrade-warning-scan.test.ts
    - src/__tests__/aum-source-census.test.ts
key-decisions:
  - "The Total's Capital is aum.usd (the S1 figure); the rows are printed from their own terminals; the rounding caption compares the PRINTED rows' sum with the PRINTED total"
  - "Both new captions are registry class provenance, scope key_day, because judgeEntry forbids a degrade entry with no action and no key label in its text"
  - "Return YTD tone is signTone at 1 dp (the printed precision), not valueColorClass (2 dp), so +0.04% prints 0.0% with no tone"
requirements-completed: [BAUM-03, BAUM-05, EXPO-02, PROOF-01]
status: complete
commits: 2
plan_head_before: 52a6eb02c1d2edc752532bd24ff46aaa3bfdd44d
plan_head_after: f5e281924025340e0bf7ed0cc6229badc71f380f
actuals:
  tokens: 10700   # chars/4 over the realized diff (42,902 chars), plan_head_before..plan_head_after
  tasks: 2
  commits: 2
completed: 2026-12-20
---

# Phase 289 Plan 06: AUM by strategy (S2) Summary

The Overview now shows "AUM by strategy" under the glance: one row per key terminal (Capital, Share of AUM, Return YTD, Priced through), sorted by capital, with a Total row that is the S1 figure itself, the key-incomplete row, the wallet-only caption and the rounding caption. The UI PR is HELD under P-12: nothing here is merged.

(`commits:` counts the two code commits; this SUMMARY is committed on top of them.)

## What changed

- `StrategyBreakdownTable.tsx` (new): `<section>` with the `AUM by strategy` h2, a `ResponsiveTable` labelled `AUM by strategy` (distinct from the holdings tab's `Strategies`), `<th scope="col">` headers in the dense mono set, rows at `py-3` (over 44px), figures `font-mono tabular-nums`, and a `<tfoot>` Total row with `<th scope="row">`. Capital and Share carry no tone. Total label is `Total`, or `Total · {m} of {n} strategies have a capital figure` when a key has none. The rounding caption renders only when the printed rows' sum differs from the printed total, with the bound `ceil(m / 2)` through `formatUsd`. Renders nothing for zero rows.
- Mount in `AllocationDashboardV2.tsx` directly after `<MissingDataMessage>` (so the glance's "See the note below" pointer is still true), only when `aum !== null && strategyRows !== null && strategyRows.length > 0`. The Total's Return YTD is `allKeysStale ? null : liveBookFigures(props.liveBaselineMetrics).ytdTwr`, the exact expression the glance reads.
- `aum-breakdown.ts`: `returnYtd(points, asOfDay)` (window Jan 1 of the As-of year to the As-of day, `compound` over it, null on an empty window or any non-finite value, `fromDay` = the series' first day when later than Jan 1); `readKeyTerminals` now reads a basis with a null reading day as basis null and reading day null.
- `degrade-warnings.ts`: two entries (verbatim 288 text, ISO day in, `formatCloseDay` out).
- `aum-source-census.test.ts` lists the new file; `degrade-warning-scan.test.ts` gained its ledger row (2 `text-warning` hits, both ids).

## RED / GREEN records

Task 1 tracer, stub component returning null (module missing at HEAD was RED too, `Failed to resolve import "./StrategyBreakdownTable"`):

```
× tracer: one row per terminal, largest capital first, with the Total as the S1 figure
× the Total is S1, not the printed rows' sum (T-289-14)
× renders the section from the payload's terminals, below the glance
Tests  3 failed | 3 passed (6)
```
GREEN after the component: `Test Files 3 passed (3)  Tests 34 passed (34)` (table test, aum-source-census, degrade scan). Tracer re-verified end to end at the end: `Tests 166 passed (166)` over the five touched test files.

Task 2 arms, before any Task 2 source:
- `aum-breakdown.test.ts`: `Failed Tests 8` (`expected 'wallet_only' to be null`, `TypeError: returnYtd is not a function`).
- component test: `Tests  13 failed | 10 passed (23)` (incomplete row, wallet-only, rounding caption, all Return YTD arms, the two mount arms).
- GREEN: `Tests 32 passed (32)` and `Tests 23 passed (23)`.

## PROOF-01 records

Byte backups in the session scratchpad; restore by `cp`, verified by `cmp`; no git checkout, restore or stash. Every neuter was made on the committed source, and the working tree was clean (`git status --short` empty) after N6-D.

| Id | Neuter | First RED | Restore | GREEN |
|---|---|---|---|---|
| N6-A Total as the rows' sum | `StrategyBreakdownTable.tsx`: the Total's `formatUsd(aum.usd)` became `formatUsd(printedRowsSum)` (the PRINTED rows sum to $999,999; a raw unrounded sum would equal $1,000,000 and stay GREEN) | `289-06 S2: the breakdown table ... > the Total is S1, not the printed rows' sum (T-289-14)`; `AssertionError: expected '$999,999' to be '$1,000,000'`; `Tests  1 failed \| 22 passed (23)` | `cmp ok` | `Tests  23 passed (23)` |
| N6-B incomplete key dropped | `rows.map(` became `rows.filter((r) => r.capitalUsd !== null).map(` | `... > the incomplete row: capital a toneless dash with sr-only text, the amber caption through DegradeLine, last in order, and the Total counts it as having no figure`; `AssertionError: expected [ <tr ...>, ...(1) ] to have a length of 3 but got 2`; `1 failed \| 22 passed (23)` | `cmp ok` | `23 passed (23)` |
| N6-C wallet-only silent | `{r.basis === "wallet_only" && ...` became `{false && r.basis === "wallet_only" && ...` | `... > a wallet-only key prints the amber caption with its reading day; account equity and a null basis print none (BAUM-05)`; `AssertionError: expected undefined to be 'Counted as wallet balance only: open ...'`; `1 failed \| 22 passed (23)` | `cmp ok` | `23 passed (23)` |
| N6-D non-finite read as zero | `aum-breakdown.ts`: the `window.some(... !Number.isFinite ...) return null` line removed | `aum-breakdown.test.ts > returnYtd > a window holding a non-finite return is null, never read as zero (N6-D)`; `AssertionError: expected { value: +0, fromDay: '2027-01-02' } to be null`; and the component's `a window holding a NaN prints a toneless dash ...`: `expected '0.0%from Jan 2, 2027' to be '—'`; `2 failed \| 53 passed (55)` | `cmp ok` | `55 passed (55)` |

## Deviations from Plan

**1. [Rule 3 - Blocking] The registry entries cannot be `class: "degrade"`, `scope: "key"` with no action.**
- **Found during:** Task 2. Entries added exactly as the plan wrote them, then `degrade-warnings.test.tsx` run. Verbatim failure:
  ```
  allocation.aum-by-strategy.not-priced: a degrade entry needs an action id
  allocation.aum-by-strategy.not-priced: scope key but the sample carries no key label
  allocation.aum-by-strategy.wallet-only: a degrade entry needs an action id
  allocation.aum-by-strategy.wallet-only: scope key but the sample carries no key label
  ```
- **Issue:** `judgeEntry` requires a `degrade` entry to end on an action id and to name its key in the text. 288's two captions carry neither (the key is the row; 288 gives them no action), and the copy is verbatim.
- **Fix:** both entries are `class: "provenance"`, `scope: "key_day"`, `action: null` (the registry's closest honest class: how the row's figure is counted, or why it is absent). The judge and the copy are unchanged. The registry entries take an ISO day and format it with `formatCloseDay` (the registry convention; `formatCloseDay` and `formatDay` print the same string), not a pre-formatted day. **Flag for 289-13:** confirm the class, or rule that a `degrade` entry may carry no action.
- **Files:** `src/lib/degrade-warnings.ts`. **Commit:** `f5e281924`.

**2. [Rule 3 - Blocking] Files outside the plan's list had to move.** `degrade-warnings.test.tsx` (a `SAMPLES` row per new entry, or the registry test reports "no fixture sample") and `degrade-warning-scan.test.ts` (a ledger row for the new file: 2 `text-warning` hits and both ids). The plan said "add this file's ledger row if it asks"; the registry-test sample rows were not mentioned. Both minimal. **Commit:** `f5e281924`.

**3. [Rule 1 - tone precision] `valueColorClass` rounds at 2 dp but S2 prints at 1 dp**, so +0.04% would print `0.0%` in green. The cells call `signTone(v, 1, 100)` directly (a value that rounds to zero at the printed precision is neutral). Pinned by the `0.0%` neutral arm.

**Total deviations:** 3. **Impact:** none on copy; one open class question for 289-13.

## Orchestrator amendment (backend review round 1)

- **WR-01, S2 half:** the mount test `a key that holds a terminal and is also named by an exit list still renders in S2` is in the component test file. It passed on first run because nothing in S2 reads the exit lists; it pins the property for later. **The "and not in S3" half lands with the S3 plan:** S3 does not exist in this plan, and `FailingKeyExitNote` and the whole-kind `UnpricedAccountNote` were not touched.
- **SF-01, trust gate:** S2 reads only `rows` built from `keyTerminals`, which `readKeyTerminals` (plan 05) returns only for a `version === 2` and `is_trustworthy === true` payload, and the mount also requires `aum` from the accepted curve. A book carrying `dropped_key` is untrustworthy, so `keyTerminals` is null and S2 does not render (the mount test `renders nothing when the payload carries no terminals`).
- **SF-02:** a null basis reads as "not recorded" and prints no basis line (arm `a wallet-only basis with no reading day prints no caption`, and `account_equity` / null rows print none).

## For 289-13's checkpoint (flagged interims, none ruled here)

- OI-4: the Contribution YTD column is omitted until Phase 293. OI-5: the Total's Return YTD reads the glance's value; it prints at 1 decimal in S2 and 2 decimals in the glance (`+4.2%` against `+4.21%`, pinned side by side in the mount test). OI-11: key rows only. OI-12: a dated unpriced key stays in S2 as an incomplete row.
- A Return YTD `—` cell carries no sr-only text (288 has no reason string), and the Total row's Priced through cell is empty.
- A key whose series starts on Jan 2 (the first trading day of a year) is captioned `from Jan 2, <year>`, because 288 says "from its first day if that is later" than Jan 1; a ruling could treat that as noise.
- The rounding caption's bound `ceil(rows / 2)` counts the rows the table holds. If the reader drops a terminal (it reports the drop once, with counts), the printed rows no longer sum to AUM by more than rounding and the "at most $N" bound is false. Not handled; no behaviour was invented.
- The wallet-only caption is silent when the reading day is null (the reader now nulls such a basis), so a wallet-only terminal written without a day shows no caption.
- Class `provenance` for the two entries (Deviation 1).
- The Strategy cell's line 2 (venue, unit, feeds) is plan 289-07.

## Known Stubs

None.

## Threat Flags

None: no new endpoint, auth path or schema; the component reads data already in the SSR payload.

## Self-Check: PASSED

- Files: `StrategyBreakdownTable.tsx` and its test exist; `returnYtd` export count 1; `AUM by strategy` in the component; `<StrategyBreakdownTable` count 1 in `AllocationDashboardV2.tsx`; `allocation.aum-by-strategy.wallet-only` in `degrade-warnings.ts`; `Rows are rounded to whole dollars` in the component; `StrategyBreakdownTable` in `aum-source-census.test.ts`.
- Commits `29b96d895` and `f5e281924` are ancestors of HEAD.
- `npx vitest run 'src/app/(dashboard)/allocations' src/lib/aum-breakdown.test.ts src/lib/degrade-warnings.test.tsx` plus the census set (copy, figure-gate, display-sign-census-misses, annualization, aum-source, aum-breakdown-literal-pin, computed-at-reader, degrade-warning-scan): `Test Files 1 failed | 203 passed (204)`; the one failure, `RiskTabPanel.book-series.test.tsx > VaR renders a value computed from the book's 60 daily returns` (a lazy-widget load race under full-directory load, the same one plan 05 recorded), passes alone (`Tests 3 passed (3)`) and does not touch this plan's files.
- `npm run typecheck` exit 0 (no `error TS`). `npm run lint`: 0 errors, 4 warnings, all in files this plan did not touch (`queries.stale-analytics-detail.test.ts` and one other pre-existing); every repo check script printed OK.
- The UI PR is not merged (P-12).
