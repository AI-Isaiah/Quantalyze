---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 04
subsystem: factsheet
tags: [factsheet, aum-gate, dollar-gate, withViewerAum, 194-D-22, proof-01]
requires: [283-02]
provides:
  - "withViewerAum strips tradeStats.dollars to 'gated' and panelSeries.exposure (present) to { state: 'gated' } for any viewer who may not see AUM, on the native payload and on usdView.payload"
  - "src/lib/factsheet/viewer-aum.test.ts, the first unit file for the strip"
  - "page-level arms: anonymous (the LP-report PDF renderer's shape), non-allocator, allocator, own manager, cached object untouched"
affects: [283-05, 283-07, 283-09]
tech-stack:
  added: []
  patterns:
    - "per-request copy by spreads only; the id-keyed cached payload is never mutated"
key-files:
  created:
    - src/lib/factsheet/viewer-aum.test.ts
  modified:
    - src/lib/factsheet/viewer-aum.ts
    - src/app/factsheet/[id]/v2/page.aum-gate.test.tsx
key-decisions:
  - "Absence verdicts survive the strip: an all-null dollar group and an absent or read_failed exposure block pass through, so the panel can tell 'not stored' / 'could not be read' from 'shown to allocators only'"
  - "Turnover (a percent of NAV), counts and ratios are not stripped"
metrics:
  tasks: 2
  completed: 2026-12-10
status: complete
actuals:
  tokens: 3700
  tasks: 2
  commits: 2
plan_head_before: 058c4d1c2613e71d4c04554ff99367aed3237080
plan_head_after: 7388b7d93e093e32b412e73c916f9c5f5a0769a3
---

# Phase 283 Plan 04: the dollar gate Summary

`withViewerAum` now removes the five Trades dollar figures (gross volume, mean trade size, daily and monthly dollar turnover, expectancy) and every USD exposure point for a viewer who may not see AUM, on the native payload and on `usdView.payload`, while keeping the absence verdict (founder ruling 2026-12-09, "Allocators + own manager"; 194 D-22).

## What changed

- `src/lib/factsheet/viewer-aum.ts`: the private `strip` also returns `tradeStats` with `dollars: "gated"` when the group carries at least one finite value, and `panelSeries` with `exposure: { state: "gated" }` when `exposure.state === "present"`. Everything is built with spreads. The `showAum` early return and the `usdView` branch are unchanged. The doc comment records the ruling, the five fields, why the verdict is kept and the anonymous PDF renderer.
- `src/lib/factsheet/viewer-aum.test.ts` (new, 12 arms): same reference for an allowed viewer, dollars present gated and other fields kept, one finite field enough, all-null kept, already gated kept, exposure present gated, absent and read_failed kept, turnover and its flag untouched, counts and ratios kept, both payloads with `aum` / `maxCapacity` still nulled, no mutation (deep-equal against a structured clone), no leak (none of the five dollar values or the two exposure numbers in the serialised payload).
- `src/app/factsheet/[id]/v2/page.aum-gate.test.tsx`: `builtPayload()` carries synthetic `tradeStats` and `panelSeries`; `request` also returns the `payload` prop; five new arms (anonymous, signed-in non-allocator, allocator, own manager, cached object after every viewer). The six existing D-22 arms pass unmodified.

## PDF-route and share-route reading (fact, read-only)

`src/app/api/factsheet/[id]/pdf/route.ts` launches a fresh headless Chromium (`browser.newPage()`), calls `page.setUserAgent(PDF_RENDERER_USER_AGENT)` and nothing else identity-bearing, and loads `${targetOrigin}/factsheet/${id}` built from the id alone. No cookie, header or session is forwarded, so the page's `createClient().auth.getUser()` is anonymous, `showAum` is false and the LP report carries the gated lines. `src/app/factsheet-share/[token]/page.tsx` passes `withViewerAum(payload, false)` for every share-token recipient (unchanged; acceptance grep = 1). The id page's call `withViewerAum(payloadForView, showAum)` is unchanged (grep = 1).

## PROOF-01 records

Backups lived outside the repo (scratchpad); every restore was `cp` back then `cmp` (no git checkout / restore / stash).

**Initial RED (HEAD strip, before the implementation).** Command: `npm run test -- src/lib/factsheet/viewer-aum.test.ts`. Result: `Tests  5 failed | 7 passed (12)`, first line `AssertionError: expected { gross_volume_usd: 987654321.5, …(4) } to be 'gated' // Object.is equality` (arm "dollars present: tradeStats.dollars becomes 'gated' ..."). After the implementation: `Test Files  1 passed (1)` / `Tests  12 passed (12)`.

**Neuter A: strip ignores tradeStats.**
- Edit: `if (p.tradeStats && dollars && dollars !== "gated" ...` to `if (false && p.tradeStats && dollars && dollars !== "gated" ...` (viewer-aum.ts line 62).
- Command: `npm run test -- src/lib/factsheet/viewer-aum.test.ts`
- RED: `FAIL ... > dollars present: tradeStats.dollars becomes 'gated' and every other tradeStats field is kept` / `AssertionError: expected { gross_volume_usd: 987654321.5, …(4) } to be 'gated' // Object.is equality`; `Tests  4 failed | 8 passed (12)` (also the single-finite-field, both-payloads and no-leak arms).
- Restore: `cp viewer-aum.ts.bak src/lib/factsheet/viewer-aum.ts && cmp ...` printed `CMP-OK-A`.
- GREEN: `Test Files  1 passed (1)` / `Tests  12 passed (12)`.

**Neuter B: strip only the native payload, not usdView.payload.**
- Edit: `usdView: { ...payload.usdView, payload: strip(payload.usdView.payload) }` to `usdView: { ...payload.usdView, payload: { ...payload.usdView.payload, aum: null, maxCapacity: null } }`.
- Command: `npm run test -- src/lib/factsheet/viewer-aum.test.ts`
- RED: `FAIL ... > both payloads: the USD view's payload is stripped too, and aum / maxCapacity are still nulled on both` / `AssertionError: expected { gross_volume_usd: 987654321.5, …(4) } to be 'gated' // Object.is equality`; `Tests  2 failed | 10 passed (12)` (also the no-leak arm: `the value 987654321.5 leaked`).
- Restore: `CMP-OK-B`.
- GREEN: `Test Files  1 passed (1)` / `Tests  12 passed (12)`.

**Neuter C: gate an absent exposure block too.**
- Edit: `p.panelSeries.exposure.state === "present"` to `p.panelSeries.exposure.state !== "gated"`.
- Command: `npm run test -- src/lib/factsheet/viewer-aum.test.ts`
- RED: `FAIL ... > exposure absent and read_failed keep their verdict (UI-SPEC State precedence)` / `AssertionError: expected { state: 'gated' } to deeply equal { Object (state, cause) }`; `Tests  1 failed | 11 passed (12)`.
- Restore: `CMP-OK-C`.
- GREEN: `Test Files  1 passed (1)` / `Tests  12 passed (12)`.

**Neuter P: page-level anonymous arm (strip ignores both panel fields).**
- Edit: `if (p.tradeStats && dollars` to `if (false && p.tradeStats && dollars` and `if (p.panelSeries && p.panelSeries` to `if (false && p.panelSeries && p.panelSeries`.
- Command: `npm run test -- "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx"`
- RED: `FAIL ... > Phase 283 UPKP-02 - the dollar gate on the panel fields (...) > an anonymous request (the LP-report PDF renderer's shape) gets 'gated' dollars and a gated exposure block` / `AssertionError: expected { gross_volume_usd: 987654321.5, …(4) } to be 'gated' // Object.is equality`; `Tests  2 failed | 9 passed (11)` (the signed-in non-allocator arm is the second).
- Restore: `CMP-OK-P`.
- GREEN: `npm run test -- "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx" src/lib/factsheet/viewer-aum.test.ts` gives `Test Files  2 passed (2)` / `Tests  23 passed (23)`.

## Verification

- `npm run test -- src/lib/factsheet/viewer-aum.test.ts "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx"`: 2 files, 23 tests passed.
- `npm run typecheck`: exit 0, no `error TS`.
- Acceptance greps: `tradeStats` in viewer-aum.ts = 4, `panelSeries` >= 1, `describe(` in the unit file >= 1, share and id call sites = 1 each.
- The shared node_modules is slightly older than this branch's lockfile (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44). Nothing run here depends on either: the tests are vitest/jsdom and the typecheck is tsc.

## Deviations from Plan

**1. [Rule 3 - Blocking] Test mocks for `server-only`.** `viewer-aum.ts` imports `@/lib/auth` (server-only) for `canViewAum`, so the new unit file failed to load until it mocked `server-only` and `@/lib/auth` (the page test already does the same). The strip under test is pure. Test-file only.

Otherwise the plan executed as written. `TradeStats.dollars` and `PanelSeries.exposure` already carried the `"gated"` states from plan 283-02, so no type or panel change was needed (files stayed within the plan's `files_modified`).

## Known Stubs

None.

## Threat Flags

None. T-283-11 and T-283-12 are mitigated and pinned as described above; no new surface.

## Self-Check: PASSED

- viewer-aum.test.ts, viewer-aum.ts and page.aum-gate.test.tsx exist; commits 554534c93 and 7388b7d93 are ancestors of HEAD.
