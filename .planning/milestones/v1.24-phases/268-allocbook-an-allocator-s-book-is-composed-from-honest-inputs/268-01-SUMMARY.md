---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 01
subsystem: ui
tags: [allocations, allocator-holdings, okx, recharts, gap-bands, copy-census]

requires:
  - phase: 170.4
    provides: "D-11 one-key-per-account-day counting in the two over-time series"
provides:
  - "getAllocationSeries withholds every day with a counted pre-fix OKX spot cash row (asof <= 2026-10-28), as a named closed gap kind"
  - "Closed ASOF_GAP_KINDS tuple and AsofGapKind; GapBand.kind with a Withheld band title and label"
  - "Allocation-over-time withheld-only empty state (count plus cutoff day, never the ~0 notional copy)"
affects: [268-05 reader census, allocations]

actuals:
  tokens: 8500
  tasks: 3
  commits: 3
plan_head_before: 9ec831f8178088b3e46a6540aaae72fb41f6451d
plan_head_after: ba2e7fae4df3bd2df99751526febf45bb938ce02

tech-stack:
  added: []
  patterns:
    - "Whole-day withhold with a closed gap kind, so a typo in a kind cannot type-check"
    - "Client-visible constant in its own module when the owning module is server-only"

key-files:
  created:
    - src/lib/okx-cash-cutoff.ts
    - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.withheld.test.tsx
  modified:
    - src/lib/portfolio-exposure.ts
    - src/lib/portfolio-exposure.test.ts
    - src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx
    - src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx
    - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx
    - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx

key-decisions:
  - "Withhold the WHOLE day (not only the OKX cash row) so no partial point is drawn; a day withheld is never also a plain gap"
  - "The cutoff constant lives in src/lib/okx-cash-cutoff.ts and portfolio-exposure.ts re-exports it, because the widget must stay a type-only importer of the server reader"
  - "The predicate reuses isCashHolding, so no second symbol list exists"

requirements-completed: [DEBT-01]

duration: 25min
completed: 2026-12-07
status: complete
---

# Phase 268 Plan 01: Withhold pre-fix OKX cash days from the allocation series Summary

**getAllocationSeries now withholds every day carrying a counted OKX spot cash row dated on or before 2026-10-28 as a named `withheld_okx_cash_open_profit` gap, drawn as a "Withheld" band, with a withheld-only empty state that never prints the zero-notional copy; getNetExposureSeries is pinned unchanged.**

## Performance

- **Duration:** about 25 min
- **Started:** 2026-12-07T19:00Z (approx.)
- **Completed:** 2026-12-07T19:23Z
- **Tasks:** 3 (Task 1 tracer, Tasks 2 and 3 auto)
- **Files modified:** 8 (2 created)

## Accomplishments

- Reader: `OKX_CASH_DOUBLE_COUNT_LAST_DAY`, closed `ASOF_GAP_KINDS` / `AsofGapKind`, private `isPreFixOkxCash` (reuses `isCashHolding`), whole-day withhold in `getAllocationSeries`, withheld spans sorted with plain gaps. An all-withheld book returns `{ points: [], gaps: [withheld span] }`, not honest-empty.
- Band: `GapBand.kind`; the plain copy is unchanged (`No data {start} → {end} ({days} days)`, `{days}d — no data`); the withheld kind reads `Withheld {start} → {end} ({days} days): OKX cash balances read on these days counted open profit twice` and `{days}d — withheld` at the same `days >= 5` threshold.
- Widget: a points-empty window with any withheld gap renders `We withhold {n} day(s) of allocation weights in this window.` plus `OKX cash balances read on or before {formatDay(cutoff)} counted open profit twice, so those days are not shown as measured.`; n counts only the withheld days; the zero-notional card is reserved for all-plain gaps.
- Tests: end-to-end arm (stored rows to the rendered Withheld band), 8 reader arms, 2 band arms, 4 widget arms. `portfolio-exposure.test.ts` went from 30 tests at HEAD to 38.

## Task Commits

1. **Task 1 (tracer): stored rows to a rendered Withheld band** - `09cbf6d9f` (feat)
2. **Task 2: scope, boundary, mixed-run, all-withheld, net pin, band arms** - `c74730caf` (test)
3. **Task 3: withheld-only empty state** - `ba2e7fae4` (feat)

**Plan metadata:** the commit that adds this file (docs).

## Recorded facts (as the plan requires)

- (a) **Unmeasured assumption.** The cutoff assumes the Railway deploy of #1141 landed before the 2026-10-29 poll (rows of 2026-10-29 were written at about 04:04Z; the deploy instant is not measured). CONTEXT measured the 2026-10-28 rows at about 04:09Z, before the 09:00Z merge, which is why the whole fix day is pre-fix. (The plan text said the poll writes at about 01:00Z; I used CONTEXT's measured 04:00Z-ish times in the constant's docblock.)
- (b) **Audit half closed by measurement, no code.** CONTEXT records 0 scenario-commit audit rows from OKX-holding allocators on 2026-12-07.
- (c) **Withheld population = the ruling's cash rows.** Non-cash OKX spot rows before the fix (RESEARCH A5) are outside it and stay drawn (scope arm: okx BTC spot).
- (d) **Superset by design.** The predicate reuses `isCashHolding`, so a day is withheld for any `CASH_SYMBOLS` member on OKX (USDT, USDC, DAI, BUSD, TUSD, FDUSD, USD), a superset of the measured USDT/USDC/USD rows, so no second symbol list exists.

## PROOF-01 records

Commands. Neuters A to J ran the three reader/band files together:
`npm run test -- src/lib/portfolio-exposure.test.ts "src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx" "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.withheld.test.tsx"`
(driver: a script that copied the file to a backup outside the repo, applied one string replacement, ran the command, restored with `cp`, compared with `cmp`-equivalent byte comparison, which printed `identical=True`, and reran). Every restore printed `identical=True` and every rerun exited 0. GREEN line for A to J: `Test Files  3 passed (3)`, `Tests  53 passed (53)`. No git command was used to restore.

**Task 1 tracer, RED on HEAD reader (before any source edit):**
RED: `AssertionError: expected [ '2026-10-27', '2026-10-28', …(1) ] to deeply equal [ '2026-10-27', '2026-10-29' ]` in `AllocationOverTime.withheld.test.tsx` (`Test Files  1 failed (1)`, `Tests  1 failed (1)`).
GREEN after the change: `Test Files  3 passed (3)`, `Tests  43 passed (43)` (e2e + chart-gaps + portfolio-exposure); `copy-census.test.ts`: `Tests  23 passed (23)`, no `scripts/copy-census/policy.ts` change.

| Neuter | Edit (in `src/lib/portfolio-exposure.ts` unless noted) | First RED line (test) | RED counts |
|---|---|---|---|
| A | `isPreFixOkxCash` body replaced by `return false;` | `portfolio-exposure.test.ts > 268 DEBT-01 ... > boundary: 2026-10-28 is withheld, 2026-10-29 is a measured okx weight (the constant is inclusive)`; also venue case, mixed runs, all-withheld, e2e | `Tests  5 failed \| 48 passed (53)` |
| B | constant `"2026-10-28"` to `"2026-10-27"` (re-run after the move, in `src/lib/okx-cash-cutoff.ts`) | `... > boundary: 2026-10-28 is withheld, ...`; also venue case, mixed runs, all-withheld, e2e, and the widget caption arm | `Tests  6 failed \| 68 passed (74)` (4-file run) |
| C | `getNetExposureSeries` drops days `isPreFixOkxCash` flags | `... > getNetExposureSeries is pinned unchanged: cash is already excluded, so the day still reads from the derivative alone` | `Tests  1 failed \| 52 passed (53)` |
| D | venue clause removed from `isPreFixOkxCash` | `... > scope: a pre-cutoff binance USDT spot row leaves the day a normal point` (and the ROUTE-08 `getAllocationSeries still counts the USDT value in its venue weight`) | `Tests  2 failed \| 51 passed (53)` |
| E | `isCashHolding(r) &&` removed | `... > scope: a pre-cutoff okx BTC spot row leaves the day a normal point (only cash withholds)`; also the derivative scope arm and two D-11 arms | `Tests  4 failed \| 49 passed (53)` |
| F | `isCashHolding(r)` replaced by `r.symbol.toUpperCase() === "USDT"` | `... > scope: a pre-cutoff okx USDT derivative-typed row leaves the day a normal point (the cash rule is spot-only)` | `Tests  1 failed \| 52 passed (53)` |
| G | `.toLowerCase()` dropped from the venue | `... > venue case: an 'OKX' row on 2026-10-28 is withheld like 'okx'` | `Tests  1 failed \| 52 passed (53)` |
| H | `chart-gaps.tsx`: `const withheld = false;` (ignore `band.kind`) | `chart-gaps.test.tsx > 268 DEBT-01: a withheld_okx_cash_open_profit band says Withheld, not No data > titles a 6-day withheld band and labels it '6d — withheld'`; also the 4-day arm and the e2e | `Tests  3 failed \| 50 passed (53)` |
| I | `chart-gaps.tsx`: `{(withheld \|\| band.days >= 5) && (` | `... > keeps the title and OMITS the label for a 4-day withheld band` | `Tests  1 failed \| 52 passed (53)` |
| J | `chart-gaps.tsx`: `const withheld = true;` | `chart-gaps.test.tsx > chart-gaps — renderGapAreas (factsheet-parity hatch + label rule) > emits one <title> per band with the EXACT factsheet copy`; also `renders the '{days}d — no data' label for a ≥5-day gap` and `OMITS the label for a <5-day gap but keeps the <title>` | `Tests  3 failed \| 50 passed (53)` |

**Task 3 widget arms.** RED against the Task 1 widget (before the branch existed), command `npm run test -- "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx"`:
`Unable to find an element with the text: We withhold 3 days of allocation weights in this window..`, `Tests  3 failed | 18 passed (21)` (withheld-only, singular and withheld-plus-plain arms; the points-present arm already passed from Task 1).
Neuters, command `npm run test -- <AllocationOverTime.test.tsx> <portfolio-exposure/chart-gaps/e2e files>` (4 files, 74 tests):
- **W** (`AllocationOverTime.tsx`: `if (withheldDays > 0) {` to `if (false) {`, the branch never entered): RED `AllocationOverTime.test.tsx > 268 DEBT-01: AllocationOverTime — a withheld window is named, not 'no non-zero-gross days' > points empty + one 3-day withheld span ...`; `Tests  3 failed | 71 passed (74)`. `cp` restore + byte compare `identical=True`. GREEN `Test Files  4 passed (4)`, `Tests  74 passed (74)`.
- **X** (day count sums every gap: the `.filter((g) => g.kind === ...)` line removed): RED `... > points empty + a withheld span AND a plain gap: the withheld card, counting only the withheld days` and the existing F-2 arm; `Tests  2 failed | 72 passed (74)`. Restore `identical=True`; GREEN `Tests  74 passed (74)`.

**Plan-level results.**
- `npm run test` on the plan's 8 files: `Test Files  8 passed (8)`, `Tests  316 passed (316)` (run before the constant move; the 4-file post-move rerun is above, and the full `src/lib` plus `src/app/(dashboard)/allocations` run is under Issues).
- `npm run typecheck`: exit 0, 0 `error TS`. `npm run lint`: exit 0, `✖ 4 problems (0 errors, 4 warnings)`, none in this plan's files; every `check-*` script printed OK.
- `copy-census.test.ts` and `display-sign-single-source.test.ts` pass with no policy or census row change; no `.toFixed(` added.
- Acceptance: `getNetExposureSeries` body has no diff (the one hunk near it is the `getAllocationSeries` docblock).

## Files Created/Modified

- `src/lib/okx-cash-cutoff.ts` - the cutoff constant and its dated docblock (client-safe).
- `src/lib/portfolio-exposure.ts` - re-exports the constant, `ASOF_GAP_KINDS`, `AsofGapKind`, `isPreFixOkxCash`, `withheldSpans`, whole-day withhold, docblocks.
- `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx` - `GapBand.kind`, kind-specific title and label, header note.
- `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx` - withheld empty state.
- Tests: `portfolio-exposure.test.ts`, `chart-gaps.test.tsx`, `AllocationOverTime.test.tsx`, new `AllocationOverTime.withheld.test.tsx`.

## Decisions Made

See key-decisions. No stored `allocator_holdings` row is read for write, corrected or deleted; no database was touched.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The widget cannot runtime-import `@/lib/portfolio-exposure`**
- **Found during:** Task 3 (full `src/app/(dashboard)/allocations` run)
- **Issue:** the plan has the widget import `OKX_CASH_DOUBLE_COUNT_LAST_DAY` from `@/lib/portfolio-exposure`. That module imports the server Supabase client, `AllocationOverTime.tsx` is a `"use client"` component, and `HoldingsTabPanel.exposure.test.tsx` ("each widget imports portfolio-exposure as TYPE-ONLY") failed on the value import. The value import would also pull a server module into the client bundle.
- **Fix:** moved the constant and its docblock to `src/lib/okx-cash-cutoff.ts`; `portfolio-exposure.ts` imports and re-exports it (the planned symbol is still exported from there); the widget imports from the new module. The test was not touched. Neuter B was re-run against the moved constant.
- **Files modified:** `src/lib/okx-cash-cutoff.ts` (new), `src/lib/portfolio-exposure.ts`, `AllocationOverTime.tsx`
- **Verification:** `HoldingsTabPanel.exposure.test.tsx` passes; typecheck and lint exit 0.
- **Committed in:** `ba2e7fae4`
- **Plan acceptance impact:** the grep `export const OKX_CASH_DOUBLE_COUNT_LAST_DAY = "2026-10-28"` in `portfolio-exposure.ts` now matches the module `okx-cash-cutoff.ts` instead; `portfolio-exposure.ts` carries `export { OKX_CASH_DOUBLE_COUNT_LAST_DAY }`. Plan 268-05 greps should look in both.

**2. [Doc wording] Poll time in the constant's docblock**
- The plan text said "about 01:00Z"; CONTEXT's measured readings are about 04:09Z (2026-10-28) and about 04:04Z (2026-10-29). The docblock uses the measured values.

**Total deviations:** 1 auto-fixed (Rule 3), 1 wording note. **Impact:** no behavior change versus the plan; one extra small module.

## Issues Encountered

- A full `npm run test -- "src/app/(dashboard)/allocations" src/lib` run showed `src/lib/factsheet/compute.conventions.test.ts` (2 snapshot mismatches, floating-point values in factsheet compute) and, once under load, `src/lib/return-stats.single-source.test.ts` (passes alone). Neither imports this plan's files (`grep` in `src/lib/factsheet` for `portfolio-exposure` / `okx-cash-cutoff`: no hits). Out of scope, not fixed; I did not re-measure them on a clean HEAD, so this is an unverified claim of pre-existence.
- Testing Library normalizes U+00A0 to a plain space before matching, so the caption arm matches `Oct 28, 2026` and separately asserts the raw ISO day is absent.
- A `node_modules` symlink was not needed: `npm run test`, `typecheck` and `lint` resolved through the parent checkout.

## Known Stubs

None.

## Threat Flags

None. The change adds no endpoint, auth path or write path (T-268-01 to T-268-03 mitigations hold: user client only, closed gap kind, no write).

## Next Phase Readiness

Plan 268-05 can census the readers; `getNetExposureSeries` and the other readers are unchanged. `OKX_CASH_DOUBLE_COUNT_LAST_DAY` is importable from both `@/lib/okx-cash-cutoff` and `@/lib/portfolio-exposure`.

## Self-Check: PASSED

- Files exist: `src/lib/okx-cash-cutoff.ts`, `AllocationOverTime.withheld.test.tsx` (FOUND).
- Commits `09cbf6d9f`, `c74730caf`, `ba2e7fae4` are ancestors of HEAD (FOUND).
