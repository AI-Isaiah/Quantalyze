---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
fixed_at: 2026-12-14T18:35:00Z
review_path: .planning/phases/282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays/282-REVIEW.md
iteration: 1
findings_in_scope: 2
fixed: 1
skipped: 1
status: partial
wr02_resolution: measured-not-reachable, pinned by the COPY-03 V320 arms (see 282-REVIEW.md WR-02 Resolution)
---

# Phase 282: Code Review Fix Report

**Fixed at:** 2026-12-14
**Source review:** 282-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 2 (WR-01, WR-02; the orchestrator excluded IN-01 to IN-06)
- Fixed: 1
- Skipped: 1

**Where this ran:** the phase worktree (`quantalyze-282`) on branch `feat/282-allocsurfaces`, edited and committed in place, with no nested worktree. The orchestrator named this checkout, and a nested worktree has no `node_modules`, so it could not run the gates. All gate numbers below are reproducible from this tree.

## Fixed Issues

### WR-01: A blank-slate Scenario still prints "Illustrative shape only" under the empty factsheet card

**Files modified:** `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx`, `src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx`
**Commit:** 8493a9d0d
**Status:** fixed (a gate in the REVIEW's logic-condition class, so a human should confirm the predicate reads right)
**Applied fix:** the NEW-C18-14 note's condition is now `!isBlankSlate && scenarioAum <= 0`, with a two-line comment. In the existing COPY-01 describe, the blank-slate arm asserts `queryByText(/Illustrative shape only/)` is null. The "one added strategy" arm asserts it is null before the add and present after it, since AUM is still 0 there. That second assertion shows the gate reads the blank-slate predicate and not AUM alone.

**Gate that can fail (neuter, RED, restore, GREEN):**
- Backups: `/private/tmp/claude-501/s/731910287873/scratchpad/bk/SC.tsx.orig` (pre-fix) and `SC.tsx.fixed`.
- Neuter: `sed` removed `!isBlankSlate &&` from the condition.
- RED: both COPY-01 arms failed (2 failed), each on `Illustrative shape only — no live capital connected` being present.
- Restore: `cp` of the fixed backup, then `cmp` printed identical, and the grep shows `!isBlankSlate && scenarioAum` at line 6352.
- GREEN: `ScenarioComposer.test.tsx` has 497 of 497 passing, including the AUM-01 arm that still expects the note on a one-strategy, zero-AUM scenario.
- `npx tsc --noEmit`: exit 0.
- `npx eslint` on both touched files: exit 0.

## Skipped Issues

### WR-02: COPY-03 couples a fixed 64px reservation to a content-sized nav with zero slack

**File:** `src/components/layout/MobileNav.tsx:60`, `src/app/(dashboard)/allocations/components/ScenarioFooter.tsx:132`, `src/components/layout/DashboardChrome.tsx:145,209`
**Reason:** skipped on the orchestrator's rule, because the robust fix needs a new mechanism, and the minimal alternatives are each wrong or unmeasurable here.

I read MobileNav, ScenarioFooter, DashboardChrome (`pb-16` on both `<main>` elements) and `e2e/layout-narrow.spec.ts`. The coupling is as the reviewer describes: `<main>` reserves a fixed 64px, `bottom-0` on the sticky bar makes it end 64px above the viewport bottom, and the nav is `min-h-16`. Growth past 64px puts the `z-30` nav over the `z-10` bar.

The CSS-only options each fail one requirement:
- **A fixed `h-16` or `max-h-16` on the nav:** guarantees no overlap, but it clips a third wrapped label line. The D-08 comment in MobileNav forbids `overflow-hidden`, `truncate` and `line-clamp`, and the COPY-03 comment says the bar must "grow rather than clip a label".
- **Raising `pb-*` or `bottom-*` above 64px:** re-opens the gap COPY-03 just closed (measured gap 0 at 500, 735 and 390 px), and it would just move the threshold.
- **Adding a test-only e2e arm for a 2- or 3-line label (the reviewer's "at minimum"):** it needs a browser run (the local stack is off limits here), so I could not prove it can fail or pass. An unrun e2e arm would be a gate nobody has seen go RED.

**Concrete fix to route (the one the REVIEW proposes, taken as an actual plan):**
1. `MobileNav.tsx`: add a `ref` on the `<nav>` and a `useLayoutEffect` with a `ResizeObserver` that sets `--mobile-nav-h` on `document.documentElement` from `borderBoxSize[0].blockSize`, and removes the property on cleanup.
2. `DashboardChrome.tsx` (both `<main>` sites): replace `pb-16` with `pb-[var(--mobile-nav-h,4rem)]`. The 4rem fallback keeps the SSR and one-line result unchanged, so the measured COPY-03 flush stays at gap 0.
3. Update the class-token pins in `MobileNav.test.tsx:284-288` and `ScenarioFooter.test.tsx:245-253` for the new token.
4. Add the e2e arm in `e2e/layout-narrow.spec.ts`: a 320px viewport or a test-only long label, asserting `footer.bottom <= nav.top + 1` at a measured 2-line and 3-line nav height. This needs a browser re-measure at 500, 735 and 390 px as well.

Because MobileNav is hidden at `md`, the `md:pb-0` side needs no change. Confirm the jsdom `ResizeObserver` stub the unit tests use, since it needs one.

**Original issue:** the bar's `bottom-0` flush with a `pb-16` reservation leaves no margin if the nav grows past 64px (already exactly 64px for a two-line label), and nothing guards the regression direction.

---

_Fixed: 2026-12-14_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
