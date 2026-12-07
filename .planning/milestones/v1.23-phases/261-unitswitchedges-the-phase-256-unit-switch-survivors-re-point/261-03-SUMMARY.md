---
phase: 261-unitswitchedges-the-phase-256-unit-switch-survivors-re-point
plan: 03
subsystem: factsheet
tags: [unit-switch, r3-07, estimated-days, payload-cache-key, vitest]
requires:
  - phase: 256-okxunitswitch
    provides: "parseUnitSegments, UnitSegmentsView and the UnitSwitchDisclosure masthead notes"
provides:
  - "UnitSegmentsView.estimatedDays, parsed at the one boundary from the record's additive estimated_days"
  - "unitSwitchEstimatedNote and the neutral data-testid=factsheet-unit-switch-estimated-note line"
  - "factsheet payload cache key factsheet-v2-payload-v33"
affects: [261-06, 261-07]
status: complete
actuals:
  tokens: 14000
  tasks: 3
  commits: 3
plan_head_before: 492bb6dc57b144e64e7894f3d0e563308f352e80
plan_head_after: 6dedc098e787848704c4ba6a2ab09389e303ea4b
key-files:
  created: []
  modified:
    - src/lib/factsheet/unit-segments.ts
    - src/lib/factsheet/unit-segments.test.ts
    - "src/app/factsheet/[id]/v2/FactsheetView.tsx"
    - "src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx"
    - "src/app/factsheet/[id]/v2/FactsheetView.unit-switch-leverage.test.tsx"
    - "src/app/factsheet/[id]/v2/TimeSeriesChart.unit-switch.test.tsx"
    - "src/app/factsheet/[id]/v2/page.tsx"
    - "src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx"
    - "src/app/factsheet-share/[token]/page.cache-isolation.test.tsx"
    - src/lib/factsheet/fetch-and-build-payload.ts
decisions:
  - "estimatedDays is REQUIRED on UnitSegmentsView (the withheldDays precedent), which forced the three test literals and the cache-key bump."
  - "The cache key moved v32 to v33 as the plan says (the branch's live number). origin/main already carries v33 from a different phase; the merge must re-key (see Deviations)."
---

# Phase 261 Plan 03: estimated-days line on the factsheet Summary

A record carrying `estimated_days` now shows one neutral masthead line, "USD returns on N days of the move into <coin> are estimated from daily holdings: <days>.", with the units and days from the record and the days through the app-wide formatter; a record without the field reads as none and renders exactly as before.

## What was built

- `src/lib/factsheet/unit-segments.ts`: `estimatedDays: string[]` on `UnitSegmentsView` (doc comment in the `withheldDays` voice); `parseUnitSegments` reads `raw.estimated_days` with the same two lines as `withheld_days` (`undefined` reads as `[]`, a malformed value reads the whole record as absent); one new exported composer `unitSwitchEstimatedNote(sw, days)` (empty for no day, `day`/`days` by count, `sw.fromUnit` and `sw.toUnit` as parameters, days only through `formatUnpricedDays`).
- `FactsheetView.tsx` `UnitSwitchDisclosure` only: one `estimatedNote` const beside `withheldNote` and one `<p className="text-caption text-text-muted" data-testid="factsheet-unit-switch-estimated-note">` after the withheld note.
- Tests: the three hand-built `UnitSegmentsView` literals gained `estimatedDays` (`segmentsWithUnpriced` takes a third parameter defaulting to `[]`); five render tests, one parse test, a six-row malformed table and one composer test.
- Cache key `factsheet-v2-payload-v32` to `factsheet-v2-payload-v33` in `page.tsx` (with a dated `// Bumped v32→v33 (Phase 261 UNITSWITCHEDGES, 2026-12-01)` line), `page.public-cache-key.test.tsx` (4 occurrences), `page.cache-isolation.test.tsx` (`EXPECTED_KEY_PREFIX`) and the `fetch-and-build-payload.ts` doc comment.

## Commits

- `0a8b89995` feat(261-03): the factsheet names the days whose USD return is estimated from daily holdings
- `dec3417d8` test(261-03): pin the estimated_days parse, its malformed table and the note wording
- `6dedc098e` feat(261-03): the factsheet payload cache key moves v32 to v33 for the required estimatedDays

## PROOF-01

RED before the change (render file only, code at the plan's start; the literals already carried `estimatedDays`, vitest does not typecheck):

```
     × R3-07: one unpriced, one withheld and one estimated day print four neutral lines (masthead plus three notes) 116ms
     × R3-07: estimated days get their own line, with the count, the coin and the days, in the neutral classes 137ms
     × R3-07: a second fixture renders its own unit and days (no literal) 113ms
      Tests  3 failed | 14 passed (17)
```

GREEN after Task 1: `Test Files  3 passed (3)`, `Tests  44 passed (44)` (render, leverage and chart files), `npm run typecheck` clean.

N1 (the `const estimatedDays = ...` right-hand side replaced with `[]` and the `if (estimatedDays === null) return null;` line deleted; byte backup taken with `cp` first), run over `unit-segments.test.ts` and `FactsheetView.unit-switch.test.tsx`:

```
== GREEN before N1
 Test Files  2 passed (2)
      Tests  85 passed (85)
== N1 (parse neutered)
     × R3-07: reads estimated_days apart from withheld_days, de-duplicated and sorted; a record without the field reads as none 6ms
     × R3-07: estimated_days that is a string reads the record as absent 1ms
     × R3-07: estimated_days that is a number reads the record as absent 1ms
     × R3-07: estimated_days that is a list with a non-day string reads the record as absent 1ms
     × R3-07: estimated_days that is a list with an impossible calendar day reads the record as absent 0ms
     × R3-07: estimated_days that is a list with a number reads the record as absent 0ms
     × R3-07: estimated_days that is an object reads the record as absent 1ms
     × R3-07: a stored record's estimated_days reaches the rendered line through parseUnitSegments 53ms
 Test Files  2 failed (2)
      Tests  8 failed | 77 passed (85)
== restore: cp from backup, then cmp
(cmp silent)
== GREEN after restore
 Test Files  2 passed (2)
      Tests  85 passed (85)
```

The note composer test stayed GREEN under N1, as the plan expects (it does not read the parser).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical test coverage] The plan's N1 expectation for the render arm could not hold**
- **Found during:** Task 2, first N1 run.
- **Issue:** The plan says the Task 1 render test goes RED under N1. It cannot: the render tests build the `UnitSegmentsView` by hand (`segmentsWithUnpriced`), bypassing `parseUnitSegments`. On the first N1 run the 7 parse arms went RED and every render arm stayed GREEN (77 passed, 7 failed). Under the plan's own rule ("if any named arm stays GREEN under N1, stop and report") this is reported here; the gap was closed in place rather than halting.
- **Fix:** added one render arm, "R3-07: a stored record's estimated_days reaches the rendered line through parseUnitSegments", which feeds a raw stored record through the boundary parser and renders the result. It goes RED under N1 (last line of the RED block above) and GREEN after the restore.
- **Files modified:** `src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx`
- **Commit:** `dec3417d8`

**2. [Awareness, no code change] origin/main already carries `factsheet-v2-payload-v33`**
- **Found during:** Task 3.
- **Issue:** the branch's live key was v32, so the plan's "bump by one" gives v33. The local `origin/main` ref already holds v33, taken by Phase 252 G252-SMOOTHED-SEGMENT (2026-12-01, a different payload change). Merging this branch will conflict on the comment block (both insert after the v31→v32 line), so it cannot merge silently, but the key literal must be re-keyed on merge to v34 (page.tsx, `page.public-cache-key.test.tsx`, `page.cache-isolation.test.tsx`, the `fetch-and-build-payload.ts` comment), as the plan's context allows ("if origin/main moves it before merge, re-key on merge"). Left at v33 here, per the plan.

## Verification

- `npx vitest run` over `page.public-cache-key.test.tsx`, `page.cache-isolation.test.tsx`, `unit-segments.test.ts`, `fetch-and-build-payload.test.ts`, and the three `FactsheetView.unit-switch*`/`TimeSeriesChart.unit-switch` files: 7 files, 302 tests passed.
- `npm run typecheck`: clean. `npm run lint`: 0 errors (4 pre-existing unused-var warnings in unrelated files, not touched here); planning-hygiene checks OK.
- Acceptance greps: `export function unitSwitchEstimatedNote` 1, `raw.estimated_days` 1, `factsheet-unit-switch-estimated-note` in FactsheetView 1, `estimatedDays` in the chart test 1, `Phase 261 UNITSWITCHEDGES` in page.tsx 1, `git grep factsheet-v2-payload-v32 -- src` exits 1 (no old key under src).
- The Python guard (`git diff --quiet $(merge-base HEAD origin/main) -- analytics-service`) exits 1, but only because plans 01 and 02 of this phase edit `analytics-service`; `git diff --name-only 492bb6dc5 HEAD -- analytics-service` (this plan's own range) is empty.

## Known Stubs

None.

## Threat Flags

None. The only new surface is one neutral text line rendered from the already-parsed record (T-261-05 to T-261-07 mitigated as planned: strict `parseDayList`, the line renders for every record carrying the list, cache key bumped).

## Self-Check: PASSED

- All ten modified files exist and are in the commits above; commits `0a8b89995`, `dec3417d8`, `6dedc098e` are ancestors of HEAD.
- STATE.md and ROADMAP.md were not touched.
