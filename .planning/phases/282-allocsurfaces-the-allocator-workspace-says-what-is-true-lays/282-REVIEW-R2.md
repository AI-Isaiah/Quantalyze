---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
reviewed: 2026-12-14T17:20:39Z
depth: standard
files_reviewed: 3
files_reviewed_list:
  - e2e/layout-narrow.spec.ts
  - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
findings:
  critical: 0
  warning: 0
  info: 0
  total: 0
  necessity: 0
status: clean
---

# Phase 282: Code Review Report, round 2

**Reviewed:** 2026-12-14T17:20:39Z (HEAD `46234ad10`)
**Depth:** standard
**Files Reviewed:** 3
**Status:** clean (MEDIUM and above only, as briefed; LOW/Info were not collected)

## Summary

Scope: `git diff e410f6e00..HEAD -- . ':!.planning'`, which is three files. The WR-01 fix is in commit `8493a9d0d` (`ScenarioComposer.tsx` and `ScenarioComposer.test.tsx`). The WR-02 e2e arms are in commit `ceb18d65b` (`e2e/layout-narrow.spec.ts`).

To check whether the fixes interact with the rest of the phase, I read part of the whole-phase diff `82a553459...HEAD`. I took the full `--stat`, and read the full diffs of the files the COPY-03 arms measure or depend on: `ScenarioFooter.tsx`, `DashboardChrome.tsx` and `e2e/helpers/seed-test-project.ts`. I also read `MobileNav.tsx` and `buildPrimaryMobileNav` in `Sidebar.tsx` at HEAD. I did not read the rest of the whole-phase diff line by line. Round 1 already covered it.

The necessity rubric (`necessity-review.md`) was read and applied. The new `!isBlankSlate` conjunct guards a state that does occur (blank mode, AUM 0 by construction), so `necessity: 0`.

**WR-01 (fixed, verified).**
- The note is now gated `!isBlankSlate && scenarioAum <= 0` (`ScenarioComposer.tsx:6352`). It reads the same `isBlankSlate` as the factsheet slot (`:6273`) and the BTC toggle (`:6330`). `isBlankSlate` is defined at `:3459` as `engineSet.strategies.length === 0`, so all three branch on one answer.
- `Illustrative shape only` is rendered in exactly one place in `src/`, so no ungated copy remains.
- The two COPY-01 arms work as a pair:
  - The blank-slate arm asserts the note is absent.
  - The "one added strategy" arm asserts the note is absent before the add and present after it. `scenarioAum` stays 0 across that `addStrategy`, because blank mode has no live sum and no manual AUM is typed. `isBlankSlate` is therefore the only gate input that changes between the two readings.
  - If the `!isBlankSlate` conjunct were dropped, the "absent before the add" assertion would go RED. This is reasoned, not run: a neuter would mean editing source, and this review does not edit source.
- The AUM half of the gate is still pinned by two earlier tests: NEW-C18-14 at `:4248`, and AUM-01 Test 5 at `:13517`, which checks that the note clears once an AUM is typed.

**WR-02 (resolved as measured-not-reachable, pinned).**
- **Coverage of nav sets.** `V320-allocator` and `V320-both` cover both nav item sets that can reach `/allocations?tab=scenario`. `buildPrimaryMobileNav` (`Sidebar.tsx:255-319`) emits the allocator cells only for `isAllocator`, and a pure manager or a role-less admin has no Scenario cell.
- **What `maxLabelLines` reads.** It reads the label span `<span className="text-center leading-tight">` (`MobileNav.tsx:83`), which carries `leading-tight` itself, so its computed `line-height` is numeric. The badge span is absolutely positioned and is not `text-center`.
- **Cannot pass vacuously.** If no label matches, `Math.max()` returns `-Infinity`. If `line-height` ever computed to `normal`, the result would be `NaN`. Both fail the `>= minLabelLines` assertion.
- **Font on CI.** The nav font is DM Sans through `next/font/google` (`src/app/layout.tsx:4`). That is self-hosted at build time, so the "Add allocation" wrap at 320 does not depend on the CI runner's system fonts.
- **What the 200% reading covers.** The resolution's 200% root-font reading covers proportional scaling only. `--text-fixed-10` is `0.625rem` (`globals.css:163`), so at 200% the glyphs, `min-h-16` and `pb-16` all grow together.
- **Text-only enlargement is not measured.** One example is a browser minimum-font-size above 10px, where the glyphs grow while rem stays fixed. The resolution's own neuter shows that shape: a 69px nav and a 5px overlap. The overlap starts at the bar's bottom edge. In `ScenarioFooter.tsx`, the buttons are `min-h-[44px]` inside the bar's `py-2`, so the bar's bottom 8px is padding. A wrapped two-line label grown by a few px therefore covers padding, not the Reset and Commit hit area. Reaching the buttons would take more than 8px of overlap, which means a third line. That is the case round 1 already rated and the phase measured as not reached. I rate this below MEDIUM and do not report it as a finding.
- **CI wiring.** The spec is already in the `e2e-seeded` list (`ci.yml`, the seeded `npx playwright test` block), so the new arms run in CI.

**Whole-phase interaction.** None found. The footer's `sticky bottom-0` (`ScenarioFooter.tsx:132`), the `pb-16` on `<main>` and the nav's `min-h-16` are unchanged by the round-2 commits. The `perKeyDailies` seed option is opt-in and is not used by `openComposedScenario`.

**Local verification at `46234ad10`:**
- `npx vitest run ScenarioComposer.test.tsx -t "COPY-01|NEW-C18-14|AUM-01 Test 5"`: 11 passed, 486 skipped.
- `npx eslint` on the three files: exit 0.
- `npx tsc --noEmit -p .`: exit 0.
- **The e2e arms were read, not run.** Their GREEN and RED readings are the phase agent's, recorded in the WR-02 Resolution in `282-REVIEW.md`.

No BLOCKER or WARNING finding.

## Narrative Findings (AI reviewer)

None at MEDIUM or above.

---

_Reviewed: 2026-12-14T17:20:39Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
