---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 02
subsystem: ui
tags: [holdings, open-positions, quantity-unit, fx-04, react]
requires: []
provides:
  - OpenPositionRow.quantity_unit and the unit-bearing Open Positions Quantity cell
  - nativeValueBasis gated on venue mt5 and a mark that is not exactly 1
affects: [292-03]
tech-stack:
  added: []
  patterns: ["print a stored unit only through parseReturnsUnit + nativeAmount"]
key-files:
  created: []
  modified:
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.spot-derivative-split.test.tsx
    - src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx
    - src/app/(dashboard)/allocations/components/OpenPositionsTable.all-columns.test.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
    - src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx
key-decisions:
  - "Stored-close hover discriminator: venue is mt5 AND mark is not exactly 1 (RESEARCH A4, planner's choice, reversible)"
requirements-completed: [FX-04]
status: complete
commits: 2
plan_head_before: 90e1ce4033f6202e94a00b9d99179ba3f3ea63f2
plan_head_after: d14dc78ad1a6b1eda8d5acb970fcca98037b141b
actuals:
  tokens: 9000
  tasks: 2
  commits: 2
---

# Phase 292 Plan 02: Positions quantity unit and stored-close hover Summary

Open Positions now prints a stored quantity unit (`0.002 BTC` beside `$200`), and the "converted from {unit} at the stored daily {unit} close" hover renders only on an MT5 row valued at a stored close (mark not exactly 1).

## Resumed after outage

A previous executor was killed by a network outage (EHOSTUNREACH) after committing both tasks and before full verification and this SUMMARY. This run did not rewrite those commits. It re-checked every acceptance criterion against the committed code (no fix needed, no new code commit), re-ran the full verification, and ran all six PROOF-01 neuters (N2-A to N2-F) afresh. No change to STATE.md or ROADMAP.md.

## Tasks

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | afcc862be | `OpenPositionRow.quantity_unit`; Quantity cell prints `nativeAmount(quantity, unit)` when `parseReturnsUnit` returns a code, else the shipped `formatQuantity`; panel mapper carries `quantity_unit: h.quantity_unit ?? null` |
| 2 | d14dc78ad | `nativeValueBasis` returns null unless venue is `mt5` and mark is not exactly 1; doc comment updated |

Tracer gate: the slice (panel to table) was re-run end to end in this run (all three test files, 77 tests, green) before treating the plan as done.

## Verification (this run, at d14dc78ad)

- `npx vitest run` of the three plan test files: 3 files, 77 tests passed.
- `npx vitest run "src/app/(dashboard)/allocations/components" "src/app/(dashboard)/allocations/HoldingsTabPanel.spot-derivative-split.test.tsx"`: 66 files, 1651 tests passed.
- `npm run typecheck` (`tsc --noEmit`): no error output.
- `npx eslint --no-cache` on the 3 source files and 3 test files: exit 0.
- `npm run lint`: exit 0.
- `node scripts/verify-plan-anchors.mjs <plan>`: 11 claims checked, no stale claims.
- Acceptance greps: `nativeAmount` in OpenPositionsTable.tsx = 3 (>=2); `quantity_unit` in HoldingsTabPanel.tsx = 2 (>=2); `mt5` in HoldingsTable.tsx = 2 (>=1); `converted from BTC at the stored daily BTC close` in HoldingsTable.test.tsx = 1 (>=1).
- 7-header Open Positions guard unchanged and green; new arm "the unit adds no column: the header row stays at 7" also green.

Step 0 deviations, stated plainly: `npm ci` was NOT run (the worktree's `node_modules` is a symlink to the main checkout's, lockfile byte-identical, and the orchestrator forbade installs); no package was added or upgraded (T-292-SC). The HEAD-baseline run of the two vitest commands and typecheck on pre-plan code (90e1ce403) was not recorded by the killed executor and was not reconstructed here (no throwaway checkout of the base); the post-plan runs above are all green, so no failure exists that a baseline could excuse. No Next-specific code is touched (plain React only), so no `node_modules/next/dist/docs/` read was needed.

## PROOF-01 records

Method for every record: `cp <file> /private/tmp/claude-501/s/552213121432/scratchpad/292-p02/<name>.bak`, neuter the byte copy in place, run the named test file, `cp` the backup back, `cmp` it (printed `CMP_OK`), then run GREEN. Final `git status --short` after all neuters: clean.

**N2-A** (put bare `formatQuantity` back in the Quantity cell), `npx vitest run OpenPositionsTable.all-columns.test.tsx`:
```
× an OKX inverse row prints its quantity in BTC
AssertionError: expected '0.0020' to be '0.002 BTC' // Object.is equality
Test Files  1 failed (1)   Tests  1 failed | 22 passed (23)
CMP_OK
```
GREEN after restore: `Test Files 2 passed (2)  Tests 30 passed (30)` (Task 1 files together).

**N2-B** (drop `quantity_unit` from the `openPositionRows` mapper), `npx vitest run HoldingsTabPanel.spot-derivative-split.test.tsx`:
```
× an OKX inverse swap row carries quantity_unit BTC onto its Open Positions row
AssertionError: expected undefined to be 'BTC' // Object.is equality
× a derivative row with no stored unit carries null, never a unit read from its symbol
AssertionError: expected undefined to be null // Object.is equality
Test Files  1 failed (1)   Tests  2 failed | 5 passed (7)
CMP_OK
```

**N2-F** (print the stored string raw whenever non-null: `${formatQuantity(q)} ${r.quantity_unit}`, skipping `parseReturnsUnit`), `npx vitest run OpenPositionsTable.all-columns.test.tsx`:
```
× an OKX inverse row prints its quantity in BTC
AssertionError: expected '0.0020 BTC' to be '0.002 BTC' // Object.is equality
× a missing or malformed stored unit prints the shipped quantity, never the raw string (lowercase)
AssertionError: expected '0.0020 btc' to be '0.0020' // Object.is equality
× a missing or malformed stored unit prints the shipped quantity, never the raw string (markup)
AssertionError: expected '0.0020 <b>X</b>' to be '0.0020' // Object.is equality
Test Files  1 failed (1)   Tests  3 failed | 20 passed (23)
CMP_OK
```
The malformed-unit arm bites in the `btc` and `<b>X</b>` cases, as the plan required.

**N2-C** (remove the `venue mt5` line from `nativeValueBasis`, restoring the any-unit rule), `npx vitest run HoldingsTable.test.tsx`:
```
× an OKX spot row has no stored-close hover
AssertionError: expected '$5,231 (0.05231 BTC × $100,000.00, co…' to be '$5,231' // Object.is equality
Test Files  1 failed (1)   Tests  1 failed | 46 passed (47)
CMP_OK
```

**N2-D** (drop the `|| mark === 1` test), same command:
```
× a USDT MT5 row valued 1:1 has no stored-close hover
AssertionError: expected '$1,000 (1,000.00 USDT × $1.00, conver…' to be '$1,000' // Object.is equality
Test Files  1 failed (1)   Tests  1 failed | 46 passed (47)
CMP_OK
```

**N2-E** (invert the venue test, `!== "mt5"` to `=== "mt5"`), same command:
```
× shows the quantity in its stored unit, the unchanged em-dash entry price, and the USD value with the conversion as title and sr-only text
AssertionError: expected null to be '0.4213 BTC × $61,950.00, converted fr…' // Object.is equality
× an OKX spot row has no stored-close hover
AssertionError: expected '$5,231 (0.05231 BTC × $100,000.00, co…' to be '$5,231' // Object.is equality
Test Files  1 failed (1)   Tests  2 failed | 45 passed (47)
CMP_OK
```
This proves the shipped MT5 BTC text is pinned. GREEN after all restores: `Test Files 1 passed (1)  Tests 47 passed (47)`.

## Deviations from Plan

None to the code. Process notes: `npm ci` and the pre-plan baseline were not run (see Verification). One stray no-op `sed` against `/dev/null` in the N2-B command printed an error and changed nothing.

## Threat model

T-292-06 (mitigated: N2-C, N2-D, N2-E bite), T-292-07 (mitigated: N2-F bites; only `parseReturnsUnit` output is printed as React text), T-292-SC (no package added). No new threat surface.

## Known Stubs

None.

## Self-Check: PASSED

Both commits are ancestors of HEAD (afcc862be, d14dc78ad); all six modified files exist; `git status` clean before this SUMMARY; backups were byte-restored and `cmp` verified after every neuter.
