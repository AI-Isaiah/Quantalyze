---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 03
subsystem: ui
tags: [holdings, fx, ecb, price-basis, formatters, react, vitest]
status: complete

requires:
  - phase: 291-fxconvert
    provides: "plan 291-02 stores allocator_holdings.raw_payload.price_basis {unit, rate, fixing_day} on euro-valued spot rows (wire shape only; this plan reads it)"
provides:
  - "readPriceBasis strict reader and the PriceBasis type (src/lib/price-basis.ts)"
  - "formatEur and formatEurUsdRate in the one money-formatter module"
  - "The Holdings Value cell states the ECB rate beside its fixing day from the stored basis only"
  - "The shipped stored-daily-close sentence is stated only for unit BTC on venue mt5"
affects: [291-09, 291-10, 291-11, 291-14]

actuals:
  tokens: 7255
  tasks: 2
  commits: 3
plan_head_before: e0641a46555a5b844bc1e4aa63d119e3f4fc1624
plan_head_after: 0d8e62c9eecaa1ddecf12e5cd3e5463876c52a27

tech-stack:
  added: []
  patterns:
    - "A basis is triggered by a stored, strictly parsed field, never by the symbol"
    - "Untrusted worker-written jsonb is read as one aliased JSON path and parsed at the boundary"

key-files:
  created:
    - src/lib/price-basis.ts
    - src/lib/price-basis.test.ts
  modified:
    - src/lib/dollar-validation.ts
    - src/lib/dollar-validation.test.ts
    - src/lib/queries.ts
    - src/lib/queries.my-allocation.test.ts
    - "src/app/(dashboard)/allocations/HoldingsTabPanel.tsx"
    - "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"
    - "src/app/(dashboard)/allocations/components/HoldingsTable.tsx"
    - "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"

key-decisions:
  - "The euro basis requires price_basis.rate === mark_price_usd: a basis describing another valuation reads as absent"
  - "The MT5 stored-close arm is gated on unit === BTC (UI-SPEC census row 9); the two PROD BTC MT5 rows keep their exact text"
  - "The queries test seeds the post-alias key price_basis, since the mock returns rows verbatim; the select-string arm pins the JSON path"

requirements-completed: [FX-03]
---

# Phase 291 Plan 03: Holdings euro price basis Summary

A euro-valued spot row's Value cell now states how it was valued, for example `1,000.00 EURC at 1 EUR = 1.0842 USD, ECB fixing of Dec 18, 2026; 1 EURC counts as 1 EUR`, read only from the stored `price_basis`; the BTC close sentence is narrowed to BTC; `formatEur` and `formatEurUsdRate` exist for later 291 surfaces.

## PR membership

PR-A, not held under 155.2 (P-12): the only change to a shipped MT5 string is narrowing it to the BTC unit it was written for, and the shipped arm (expected string unedited) pins the two PROD BTC MT5 rows.

## Accomplishments

- Task 1 (tracer): the holdings read selects the one JSON path `price_basis:raw_payload->price_basis` (never the whole blob), `readPriceBasis` parses it into `holdingsSummary[].price_basis`, `HoldingsTabPanel` carries it into `HoldingRow`, and `valueBasis` (renamed from `nativeValueBasis`) has the euro arm first.
- Task 2: `readPriceBasis` arms for every malformed shape, euro-basis edge arms (EUR, EURI, price gap, no basis, rate differs from mark, MT5 EUR with and without a basis), `formatEur`, and the BTC-only guard on the MT5 arm.

## Step 0 baseline (HEAD e0641a465)

```
npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx" src/lib/dollar-validation.test.ts
 Test Files  2 passed (2)
      Tests  92 passed (92)
```

`node scripts/verify-plan-anchors.mjs <plan>` printed `claims: 15 checked` / `OK: 1 plan file(s), no stale claims.` (exit 0).

## Task commits

| Task | Commit | Subject |
|---|---|---|
| 1 | 6413f1da6 | feat(291-03): a stored ECB price basis reaches the Holdings Value cell |
| 1 (follow-up) | 4cf793dfe | test(291-03): the exposure-agreement read column pin follows the price_basis alias |
| 2 | 0d8e62c9e | feat(291-03): the basis reads strictly from stored fields and the BTC sentence stays BTC-only |

## PROOF-01 records

All neuters were applied to a copy of the file in place with a byte backup kept in the session scratchpad, restored with `cp`, and verified with `cmp` (printed `CMP_OK_*`).

### Task 1 RED (pre-implementation, HEAD code, euro arms plus the two MT5 arms later moved to Task 2)

Command: `npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"`

```
     × a EURC row valued at the ECB rate states its rate and fixing day 5ms
     × a EUR row reads the same without the counts-as clause 2ms
     × an EURI row carries the counts-as clause 2ms
     × an MT5 row in EUR with no stored basis prints no BTC-worded close sentence 3ms
     × a stored EUR basis on an MT5 account row states the ECB basis, not the BTC close 4ms
 Test Files  1 failed (1)
      Tests  5 failed | 51 passed (56)
Received: "5,000.00 EUR × $1.08, converted from EUR at the stored daily EUR close"
```

(The last two arms were moved to Task 2's commit; their RED stays valid at HEAD code. The Task 1 euro arms alone gave 3 failed.)

### Task 1 GREEN

```
npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx" src/lib/dollar-validation.test.ts src/lib/queries.my-allocation.test.ts src/lib/latest-holdings-per-key.test.ts
 Test Files  4 passed (4)
      Tests  447 passed (447)
```

### N3T-A: euro arm triggered from the symbol

- Edit: in `valueBasis`, `const basis = h.price_basis;` became `const basis = h.price_basis ?? (h.symbol.startsWith("EUR") && mark != null ? { unit: "EUR" as const, rate: mark, fixingDay: "2026-12-18" } : null);`
- Command: `npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"`
- RED:
```
     × a EURC row with no stored price_basis prints no basis (partial: a rate is never printed without its fixing day)
     × a row whose symbol looks like a euro ticker but stores no basis prints no basis (the symbol never triggers it)
 Test Files  1 failed (1)
      Tests  2 failed | 52 passed (54)
```
- Restore: `cp` from backup, `cmp` printed `CMP_OK_A`. GREEN: Task 1 GREEN above.

### N3T-B: price_basis dropped from the select string

- Edit: `, updated_at, price_basis:raw_payload->price_basis",` became `, updated_at",` in `src/lib/queries.ts`.
- Command: `npx vitest run src/lib/queries.my-allocation.test.ts`
- RED:
```
     × selects the one JSON path price_basis, never the whole raw_payload 10ms
 Test Files  1 failed (1)
      Tests  1 failed | 252 passed (253)
```
- Restore: `cmp` printed `CMP_OK_B`. GREEN: Task 1 GREEN above (`queries.my-allocation.test.ts` passes).

### Task 2 RED (before formatEur and the BTC guard)

Command: `npx vitest run src/lib/price-basis.test.ts src/lib/dollar-validation.test.ts "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"`

```
     × formats 400000 as €400,000 4ms
     × formats -100000 as -€100,000 1ms
     × formats 1234.5 as €1,235 1ms
     × formats -0.4 as €0 0ms
     × formats 0 as €0 0ms
     × renders null as the em-dash, never €0 0ms
     × renders NaN as the em-dash, never €0 0ms
     × renders Infinity as the em-dash, never €0 0ms
     × an MT5 row in EUR with no stored basis prints no BTC-worded close sentence 6ms
 FAIL ... TypeError: formatEur is not a function
```
(`formatEurUsdRate` arms and the `readPriceBasis` arms passed on Task 1 code, as expected: Task 1 added them.)

### Task 2 GREEN

```
npx vitest run src/lib/price-basis.test.ts src/lib/dollar-validation.test.ts src/lib/signed-in-dollar-census.test.ts "src/app/(dashboard)/allocations/components"
 Test Files  68 passed (68)
      Tests  1769 passed (1769)
```

### N3T-C: mark === rate identity check removed

- Edit: `if (basis != null && mark != null && mark === basis.rate) {` became `if (basis != null && mark != null) {`
- RED:
```
     × a stored basis whose rate differs from the row's mark prints no basis 5ms
 Test Files  1 failed (1)
      Tests  1 failed | 55 passed (56)
```
- Restore: `cmp` printed `CMP_OK_C`.

### N3T-D: unit BTC guard removed

- Edit: `if (unit !== "BTC") return null;` became `if (unit === null) return null;`
- RED:
```
     × an MT5 row in EUR with no stored basis prints no BTC-worded close sentence 6ms
 Test Files  1 failed (1)
      Tests  1 failed | 55 passed (56)
```
- Restore: `cmp` printed `CMP_OK_D`.

### N3T-E: readPriceBasis accepts a string rate

- Edit: `typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0` became `!Number.isFinite(Number(rate)) || Number(rate) <= 0`
- Command: `npx vitest run src/lib/price-basis.test.ts`
- RED:
```
     × reads a boolean rate as absent 5ms
     × reads a string rate as absent 1ms
 Test Files  1 failed (1)
      Tests  2 failed | 18 passed (20)
```
- Restore: `cmp` printed `CMP_OK_E`.

### Final GREEN

```
npx vitest run "src/app/(dashboard)/allocations" src/lib   -> 2 transient failures, both re-run clean (see Deviations)
npx tsc --noEmit                                           -> exit 0, no output
npm run lint                                               -> exit 0
npx eslint --no-cache <the five touched source files>      -> exit 0
```

Acceptance greps: `raw_payload->price_basis` in queries.ts = 1; `export function formatEurUsdRate` = 1; `export function formatEur(` = 1; shipped `converted from BTC at the stored daily BTC close` arm in the test file = 1; `nativeValueBasis` in HoldingsTable.tsx = 0; `src/lib/price-basis.test.ts` present.

## Deviations from Plan

**1. [Rule 3 - Blocking] The exposure-agreement test pins the dashboard's column string**
- **Found during:** final full run of `src/app/(dashboard)/allocations` and `src/lib`
- **Issue:** `HoldingsTabPanel.exposure-agreement.test.tsx` asserts `queries.ts` contains its own `DASHBOARD_COLUMNS` string verbatim; appending the alias to the select string reddened it.
- **Fix:** `DASHBOARD_COLUMNS` now carries the same string with `, price_basis:raw_payload->price_basis`. The file is not in the plan's `files_modified`.
- **Commit:** 4cf793dfe

**2. [Scope note] `queries.my-allocation.test.ts` and the exposure-agreement test are outside `files_modified`**
- The queries arm required by Task 1's `<behavior>` lives in `src/lib/queries.my-allocation.test.ts` (where `holdingsSummary` is already tested), so it was added there.

**3. [Observation] NBSP in the formatted day**
- `formatCloseDay` goes through the app-wide `formatDay`, which joins the day with non-breaking spaces (`Dec\u00a018,\u00a02026`). The plan's sentence is written with plain spaces; the tests type `\u00a0` literally, matching the repo convention (`trade-fetch-lines.test.ts`). The UI prints the app-wide day form.

**4. [Transient] `return-stats.single-source.test.ts`** failed once in the full 528-file run (a 5 s whole-tree scan under load) and passed on its own re-run; it does not touch this plan's files.

## Known Stubs

None.

## Threat Flags

None. The only new read is the one JSON path of `raw_payload` under the existing owner RLS policy (T-291-10, mitigated as planned); no new endpoint or auth path.

## Open items for the founder (flagged assumptions carried from the plan)

- UI-SPEC OI-1: the rate reads `1 EUR = 1.0842 USD` beside `ECB fixing of {day}` (DESIGN.md form).
- UI-SPEC OI-4: euro rows keep the Type `Spot` (`CASH_SYMBOLS` unchanged).

## Self-Check: PASSED

- FOUND: src/lib/price-basis.ts, src/lib/price-basis.test.ts
- FOUND commits: 6413f1da6, 4cf793dfe, 0d8e62c9e (all ancestors of HEAD)
