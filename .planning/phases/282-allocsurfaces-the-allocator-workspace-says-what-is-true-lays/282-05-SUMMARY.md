---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 05
subsystem: ui
tags: [sticky-bar, mobile-nav, layout, playwright, local-stack, vitest]
status: complete

requires:
  - phase: 282-allocsurfaces
    provides: 282-01 nav and MobileNav changes (the "Add allocation" link cell this plan's nav floor sits under)
provides:
  - the Scenario commit bar sits flush on the bottom nav at 500, 735 and 390 px (gap 0, measured)
  - the bottom nav is never shorter than the 64 px `main` reserves
  - a three-item change summary at 390 px is measured and pinned clear of Reset (already true at HEAD, no CSS change for COPY-04)
  - seedAllocatorBook option perKeyDailies (additive)
affects: [282-06, 282-07]

actuals:
  tokens: 5300   # chars/4 over `git diff <base> HEAD` (21233 chars), single-repo
  tasks: 3
  commits: 2
plan_head_before: c6d401b1160cce68580af7af4b8f21cf2fd4d2fc
plan_head_after: 905db99476e8bbab54895e4092fa7b8dedac9562

tech-stack:
  added: []
  patterns:
    - "sticky offset is taken from the scroll container's content box: reserve the bottom nav once (main pb-16), never twice"
    - "geometry gates read the page while the bar is STUCK (two scroll positions agree) and print a JSON reading line"

key-files:
  created: []
  modified:
    - e2e/layout-narrow.spec.ts
    - e2e/helpers/seed-test-project.ts
    - src/app/(dashboard)/allocations/components/ScenarioFooter.tsx
    - src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx
    - src/components/layout/MobileNav.tsx
    - src/components/layout/MobileNav.test.tsx

key-decisions:
  - "F1 selected from the real measurement: the bar was 128 px from the viewport bottom at every width (main pb-16 64 px + bar bottom-16 64 px) against a 51.5 px nav, a 76.5 px gap."
  - "COPY-04 needed no CSS: the three-item summary and Reset do not intersect at 390 px on HEAD; the reading is recorded and the arm pins it."
  - "min-h-16 on the nav (not a fixed height) so a third wrapped label line grows the bar instead of clipping."

requirements-completed: [COPY-03, COPY-04]
---

# Phase 282 Plan 05: COPY-03 / COPY-04 commit bar geometry Summary

**The Scenario commit bar now sticks at `bottom-0` while `MobileNav` keeps a `min-h-16` floor, so the bar's bottom edge meets the nav's top edge exactly (gap 0 at 500, 735 and 390 px, down from 76.5 px); the 390 px three-item summary was measured clear of Reset on HEAD and is pinned with no CSS change.**

## Performance

- **Duration:** about 55 min (lane boot, two builds per CSS state, 165-test neighbour run of 7 min)
- **Completed:** 2026-12-14T15:18:01Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- COPY-03: measured on the real page (production build on the local-stack lane), selected F1 by the plan's numeric rule, fixed, re-measured at gap 0 at all three widths.
- COPY-04: a seeded live-book scenario reaches the real three-item summary through the weight input (no injected text); geometry recorded and pinned.
- Class pins updated (T_F8, new MobileNav D-08 floor arm), every pin proven RED on a neutered byte copy.

## Task Commits

1. **Task 1 (tracer): COPY-03 and COPY-04 arms, before readings, no CSS change** - `ea6e84091` (test)
2. **Task 2: F1 fix, class pins, after readings, neighbours** - `905db9947` (fix)
3. **Task 3: PROOF-01 neuters and lane teardown** - no file change (neuters restored byte-identical; records below)

**Plan metadata:** this SUMMARY commit (docs).

## Before readings

Run on the production build (`npm run start`, port 3000) of the files at commit `ea6e84091`, which differs from HEAD~ only in the two e2e files; `git status --short` at that moment listed only `e2e/helpers/seed-test-project.ts` and `e2e/layout-narrow.spec.ts`. Command: `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-03|COPY-04" --workers=1 --reporter=list`.

```
COPY-03 reading {"viewport":"V500","width":500,"viewportHeight":900,"footerBottom":772,"navTop":848.5,"navHeight":51.5,"gap":76.5,"mainPaddingBottom":"64px","scrollRange":12355,"scrollTop":6131,"ancestorPaddingBottom":[{"tag":"div","cls":"mx-auto flex flex-col","pb":"0px"},{"tag":"div","cls":"space-y-6","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"p-6 pb-20","pb":"80px"},{"tag":"div","cls":"mx-auto max-w-full px-4 py-6 md:px-8 md:py-8","pb":"24px"}]}
  ✘  1 [chromium] › e2e/layout-narrow.spec.ts:341:9 › composed scenario — COPY-03 bar flush on the bottom nav › COPY-03 V500: the stuck bar's bottom edge meets the bottom nav's top edge (3.8s)
COPY-03 reading {"viewport":"V735","width":735,"viewportHeight":1000,"footerBottom":872,"navTop":948.5,"navHeight":51.5,"gap":76.5,"mainPaddingBottom":"64px","scrollRange":11880,"scrollTop":5940,"ancestorPaddingBottom":[{"tag":"div","cls":"mx-auto flex flex-col","pb":"0px"},{"tag":"div","cls":"space-y-6","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"p-6 pb-20","pb":"80px"},{"tag":"div","cls":"mx-auto max-w-full px-4 py-6 md:px-8 md:py-8","pb":"24px"}]}
  ✘  2 [chromium] › e2e/layout-narrow.spec.ts:341:9 › composed scenario — COPY-03 bar flush on the bottom nav › COPY-03 V735: the stuck bar's bottom edge meets the bottom nav's top edge (3.7s)
COPY-03 reading {"viewport":"V390","width":390,"viewportHeight":844,"footerBottom":716,"navTop":792.5,"navHeight":51.5,"gap":76.5,"mainPaddingBottom":"64px","scrollRange":12800,"scrollTop":6400,"ancestorPaddingBottom":[{"tag":"div","cls":"mx-auto flex flex-col","pb":"0px"},{"tag":"div","cls":"space-y-6","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"","pb":"0px"},{"tag":"div","cls":"p-6 pb-20","pb":"80px"},{"tag":"div","cls":"mx-auto max-w-full px-4 py-6 md:px-8 md:py-8","pb":"24px"}]}
  ✘  3 [chromium] › e2e/layout-narrow.spec.ts:341:9 › composed scenario — COPY-03 bar flush on the bottom nav › COPY-03 V390: the stuck bar's bottom edge meets the bottom nav's top edge (3.7s)
COPY-04 reading {"items":["−0.30 Sharpe","−11.1% Max DD","+6.3% TWR"],"summarySpan":{"x":56,"y":617,"width":278,"height":39},"summaryGroup":{"x":56,"y":589,"width":278,"height":67},"reset":{"x":119.71875,"y":664,"width":56.9375,"height":44},"actionGroup":{"x":119.71875,"y":664,"width":214.28125,"height":44},"spanScroll":{"scrollWidth":278,"clientWidth":278},"groupScroll":{"scrollWidth":278,"clientWidth":278},"overlapX":56.9375,"overlapY":-8}
  ✓  4 [chromium] › e2e/layout-narrow.spec.ts:487:7 › composed book scenario — COPY-04 summary clear of Reset › COPY-04 V390: a three-item change summary does not run under Reset and is not clipped (4.7s)
  3 failed
  1 passed (20.6s)
```

Failure text of the COPY-03 arms (V500 shown; V735 and V390 identical in shape): `Error: V500: footer bottom 772 vs nav top 848.5 (gap 76.5px, nav 51.5px tall, main padding-bottom 64px, viewport 900px)`, `Expected: <= 1  Received: 76.5`. The COPY-03 V500 / V735 / V390 failures are this gate's PROOF-01 RED on pre-fix code.

Reading the COPY-04 line: the summary span (y 617 to 656, two lines, 278 px wide, `scrollWidth` 278 = `clientWidth` 278) ends 8 px above Reset (y 664), so `overlapY` is -8: no intersection, no clip, actions on the second row. The summary group's own `scrollWidth`/`clientWidth` are 278/278. The summary text is the real one the composer prints for the seeded book plus one added strategy at weight 0.5: "−0.30 Sharpe · −11.1% Max DD · +6.3% TWR" (three `span.whitespace-nowrap` items, anti-vacuity count >= 3 enforced before measuring).

The ancestor paddings between the footer and `main` are in the readings: the only non-zero ones are `p-6 pb-20` (80 px) and `px-4 py-6` (24 px). Both sit on non-scrolling ancestors, so per the plan they only move where the bar docks at the end of its container; the two-reading stuck check excludes that and the stuck inset is measured from `main`.

## Candidate selected

Per width, Off = viewport height - footer bottom, NH = nav height, MP = main padding-bottom:

| width | Off | MP | MP + 64 | NH |
|---|---|---|---|---|
| 500 | 900 - 772 = 128 | 64 | 128 | 51.5 |
| 735 | 1000 - 872 = 128 | 64 | 128 | 51.5 |
| 390 | 844 - 716 = 128 | 64 | 128 | 51.5 |

`|Off - (MP + 64)| = 0 <= 2` at every width, MP = 64, NH = 51.5 <= 64: **F1 (double count)**. Applied: `ScenarioFooter` root `bottom-16 md:bottom-0` -> `bottom-0`; `MobileNav` root gains `flex min-h-16`, inner row gains `flex-1` (no inline style, no fixed `h-16`); both comments rewritten. COPY-04's before reading passed, so nothing changed for it. `DashboardChrome.tsx` stayed untouched (F3 not selected).

## After readings

Run on the rebuilt production build of the files at commit `905db9947` (`-g "COPY-03|COPY-04|N-FOOT"`):

```
COPY-03 reading {"viewport":"V500","width":500,"viewportHeight":900,"footerBottom":836,"navTop":836,"navHeight":64,"gap":0,"mainPaddingBottom":"64px","scrollRange":12416,"scrollTop":5942,"ancestorPaddingBottom":[ ... same six entries ... ]}
  ✓   8 [chromium] › e2e/layout-narrow.spec.ts:341:9 › composed scenario — COPY-03 bar flush on the bottom nav › COPY-03 V500: ... (2.7s)
COPY-03 reading {"viewport":"V735","width":735,"viewportHeight":1000,"footerBottom":936,"navTop":936,"navHeight":64,"gap":0,"mainPaddingBottom":"64px","scrollRange":11558,"scrollTop":5584, ...}
  ✓   9 [chromium] › ... › COPY-03 V735: ... (2.8s)
COPY-03 reading {"viewport":"V390","width":390,"viewportHeight":844,"footerBottom":780,"navTop":780,"navHeight":64,"gap":0,"mainPaddingBottom":"64px","scrollRange":12928,"scrollTop":6078, ...}
  ✓  10 [chromium] › ... › COPY-03 V390: ... (2.4s)
COPY-04 reading {"items":["−0.30 Sharpe","−11.1% Max DD","+6.3% TWR"],"summarySpan":{"x":56,"y":681,"width":278,"height":39},"summaryGroup":{"x":56,"y":653,"width":278,"height":67},"reset":{"x":119.71875,"y":728,"width":56.9375,"height":44},"actionGroup":{"x":119.71875,"y":728,"width":214.28125,"height":44},"spanScroll":{"scrollWidth":278,"clientWidth":278},"groupScroll":{"scrollWidth":278,"clientWidth":278},"overlapX":56.9375,"overlapY":-8}
  ✓  11 [chromium] › ... › COPY-04 V390: ... (2.7s)
  11 passed (35.6s)
```

Gap 0 at 500, 735 and 390 px (footer bottom == nav top, nav 64 px). The 7 N-FOOT and N-FOOT narrow arms (V390/V640/V960 and V320/V390/V768/V1280) are in the same run, all passed. After the last restore and rebuild the same 11 passed again (`11 passed (53.6s)`).

## Neighbour runs

Against the F1 build, lane env: `npx playwright test e2e/mobile-drawer-keyboard.spec.ts e2e/target-size.spec.ts e2e/no-clip-sweep.spec.ts e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts --workers=1 --reporter=list`: summary line `165 passed (7.0m)`; no failed, skipped or flaky line.

Unit: `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx" src/components/layout/MobileNav.test.tsx src/components/layout/DashboardChrome.test.tsx`: `Test Files  3 passed (3)`, `Tests  76 passed (76)`. `npx tsc --noEmit`: clean. eslint on the six changed files: no output.

Acceptance greps: `style=` in `ScenarioFooter.tsx` = 0; `bottom-16` in `ScenarioFooter.tsx` = 0 (header comment reworded); `COPY-03` in the spec >= 3, `COPY-04` >= 2, `perKeyDailies` in the seed helper = 2.

## PROOF-01 records

Backups under the session scratchpad (`282-05-bak/`), restored with `cp`, verified with `cmp` (no output). Never git checkout/restore/stash.

- **COPY-03 e2e arm:** RED on pre-fix code = the Before readings above (3 failed, gap 76.5 px); GREEN after = the After readings (gap 0).
- **Neuter B (footer class pin, T_F8):** edit: `className="sticky bottom-0 z-10` -> `className="sticky bottom-16 md:bottom-0 z-10` in `ScenarioFooter.tsx`. Command: `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx" src/components/layout/MobileNav.test.tsx`.
  RED: `FAIL |jsdom| src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx > ScenarioFooter > T_F8 footer has role='region' aria-label='Scenario draft summary and actions' + class sticky offset` / `AssertionError: the sticky offset is bottom-0: main's pb-16 already reserves the nav: expected [ 'sticky', 'bottom-16', …(13) ] to include 'bottom-0'` / `Test Files  1 failed | 1 passed (2)`, `Tests  1 failed | 38 passed (39)`.
  Restore: `cp` from backup, `cmp` printed nothing. GREEN: `Test Files  2 passed (2)`, `Tests  39 passed (39)`.
- **Neuter C (nav floor pin):** edit: `z-30 flex min-h-16 border-t` -> `z-30 flex border-t` in `MobileNav.tsx`. Same command.
  RED: `FAIL |jsdom| src/components/layout/MobileNav.test.tsx > MobileNav — role-aware rendering (NAV-01 / SC#4) > D-08: the bar is never shorter than main's 64px reservation (COPY-03)` / `AssertionError: expected [ 'fixed', 'bottom-0', 'left-0', …(7) ] to include 'min-h-16'` / `Test Files  1 failed | 1 passed (2)`, `Tests  1 failed | 38 passed (39)`.
  Restore: `cp`, `cmp` printed nothing. GREEN: `Test Files  3 passed (3)`, `Tests  76 passed (76)` (with `DashboardChrome.test.tsx`).
- **Neuter A (COPY-04 arm; the arm was green at HEAD, so the neuter is on the code under test):** edit: remove `basis-[14rem]` from the summary group (`flex min-w-0 basis-[14rem] flex-1 flex-wrap ...` -> `flex min-w-0 flex-1 flex-wrap ...`), rebuild, restart. Command: `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-04" --workers=1 --reporter=list`.
  RED: `✘  1 [chromium] › e2e/layout-narrow.spec.ts:487:7 › composed book scenario — COPY-04 summary clear of Reset › COPY-04 V390: ...` / `Error: V390: the summary and Reset intersect (overlap 37.6875px x 39px)` with reading `"summarySpan":{"x":56,"y":694,"width":101.40625,"height":78},"summaryGroup":{"x":56,"y":650,"width":51.71875,"height":122},"reset":{"x":119.71875,"y":689,...},"groupScroll":{"scrollWidth":101,"clientWidth":52}`. The first assertion fired is the intersection one.
  Restore: `cp` from backup, `cmp` printed nothing, rebuild, restart. GREEN: the 11-test run `11 passed (53.6s)`.

## Teardown

Server: the `npm run start` this plan started (listener pid 34989, npm pid 34944) was stopped by pid after the last run; nothing listens on port 3000. Lane: `bash scripts/local-stack/run.sh down` printed `Stopped supabase local development setup.` and `[local-stack] down complete`. Assertion: `bash scripts/local-stack/run.sh --assert-teardown` printed `[local-stack] SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`. `docker ps --format '{{.Names}}' | grep -c quantalyze` = 0; no quantalyze volume or network remains. The env file (mode 600, outside the repo) and the build log were deleted. No env value was printed or written under the repo.

## Decisions Made

- F1 over F1-nav: the reading satisfied the F1 predicate exactly (128 = 64 + 64 at all three widths, NH 51.5 <= 64), so both the footer offset and the nav floor changed.
- `min-h-16` on the `nav` root with `flex-1` on its row, so cells stretch to the floor and a third label line still grows the bar.
- COPY-04: no CSS. The summary span/group are 278 px wide and wrap between items only; Reset sits on a second row 8 px below.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `npm run build` needs the CI placeholder env**
- **Found during:** Task 1 (lane procedure step 3)
- **Issue:** the build died at "Failed to collect page data for /api/strategies/[id]/share": `SHARE_TOKEN_SECRET must be set`. The plan's env file holds only the six Supabase variables.
- **Fix:** added the four placeholders the `e2e-seeded` build step passes (`ADMIN_EMAIL`, `PLATFORM_NAME`, `PLATFORM_EMAIL`, `SHARE_TOKEN_SECRET` = the CI placeholder), via a scratchpad loader, not written to the repo.
- **Verification:** build exit 0; the readings come from that build.

**2. [Rule 1 - Bug] The seeded strategy was auto-excluded from the blend (spec helper)**
- **Found during:** Task 1 (COPY-04 helper)
- **Issue:** with `seedStrategyWithHistory` and `seedAllocatorBook` both anchored at "now", the strategy ended one day before the book and the composer showed "AUTO-EXCLUDED (OUTSIDE WINDOW)", so every delta stayed muted ("No material change yet.").
- **Fix:** anchor the strategy one day after the book (`anchorMs: bookAnchorMs + 86_400_000`), the pairing `openNarrowComposer` already uses. Also dropped the two `networkidle` waits in `openComposedBookScenario` (a book-mode page keeps requesting; the wait timed out at 120 s) in favour of the footer-visible and weight-input-visible expectations.
- **Files modified:** `e2e/layout-narrow.spec.ts`
- **Committed in:** `ea6e84091`

**3. [Rule 1 - Bug] The weight input takes a fraction, not a percentage**
- **Found during:** Task 1
- **Issue:** the plan's example "for example 50" does not fit the input (`min=0 max=1 step=0.001`).
- **Fix:** the helper fills `0.5`.

---

**Total deviations:** 3 auto-fixed (1 blocking env, 2 spec-helper bugs). **Impact:** none on the production change; all three are measurement-harness corrections found before the before-readings were taken.

## Issues Encountered

None beyond the deviations above. The summary group in the plan's wording is measured two ways in the COPY-04 reading (`summarySpan` = the mono items span, `summaryGroup` = the 14rem flex group); the arm asserts non-intersection and no clip on both.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema change. T-282-08: `--assert-local-handoff` passed before any export; env file at mode 600 outside the repo, deleted at teardown. T-282-09: the N-FOOT arms (footer clear of the nav, Commit inside the viewport and uncovered, >= 44 px) and `target-size.spec.ts` ran green on the fixed build.

## Next Phase Readiness

The local-stack lane and the dev server are down, so plan 282-06 can boot its own. `TODOS.md` `[169.1-UAT-SCENARIO-COMMIT-BAR-GAP]` is closed by this plan's code, and `[170.1-SC5-SCENARIO-NARROW-DEFECTS]` item (1) is closed (it was already true on HEAD; now gated). Both entries are for the ship PR to delete and name in the CHANGELOG; the before and after readings above belong under `### Notes` there.

## Self-Check: PASSED

- `e2e/layout-narrow.spec.ts`, `e2e/helpers/seed-test-project.ts`, `ScenarioFooter.tsx`, `ScenarioFooter.test.tsx`, `MobileNav.tsx`, `MobileNav.test.tsx` exist.
- Commits `ea6e84091` and `905db9947` are ancestors of HEAD; `git rev-list --count` from the plan base = 2.
- `STATE.md`, `ROADMAP.md` and `state.json` untouched.

---
*Phase: 282-allocsurfaces*
*Completed: 2026-12-14*
