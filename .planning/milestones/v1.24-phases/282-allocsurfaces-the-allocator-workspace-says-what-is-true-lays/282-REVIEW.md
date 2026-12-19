---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
reviewed: 2026-12-14T16:28:12Z
depth: standard
files_reviewed: 25
files_reviewed_list:
  - e2e/allocations-add.spec.ts
  - e2e/helpers/seed-test-project.ts
  - e2e/layout-narrow.spec.ts
  - e2e/wizard-resume.spec.ts
  - src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx
  - src/app/(dashboard)/allocations/components/KpiStrip.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx
  - src/app/(dashboard)/allocations/components/ScenarioFooter.tsx
  - src/app/(dashboard)/strategies/StrategiesEmptyState.tsx
  - src/app/(dashboard)/strategies/StrategiesSection.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.test.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx
  - src/components/layout/DashboardChrome.test.tsx
  - src/components/layout/DashboardChrome.tsx
  - src/components/layout/MobileNav.test.tsx
  - src/components/layout/MobileNav.tsx
  - src/components/layout/MobileSidebarDrawer.tsx
  - src/components/layout/Sidebar.test.tsx
  - src/components/layout/Sidebar.tsx
findings:
  critical: 0
  warning: 2
  info: 6
  total: 8
  necessity: 0
status: issues_found
---

# Phase 282: Code Review Report

**Reviewed:** 2026-12-14T16:28:12Z
**Depth:** standard
**Files Reviewed:** 25
**Status:** issues_found

## Summary

Scope: every non-`.planning` file in `git diff 82a55345...HEAD` (25 files: 11 source, 10 unit tests, 4 e2e). I read each changed file in full context. I traced the UPKP-01 link to its consumer: `allocations/page.tsx` renders `AllocationsTabs` on every branch, so the `?add=` effect always runs and the nav entry is never a dead end. I traced the COPY-01 predicate through `activeAdapterOutput`, `buildAddedOnlySet` and `allDataSourcesExcluded`. That check is not vacuous at zero units, because it requires `showDataSources && dataSourceKeys.length > 0`. For COPY-03 I checked the other `fixed`/`sticky` bottom-anchored elements. None of them was tuned against the old 51.5px nav. For COPY-02 I checked the `hasConnectedKeys` threading against `isPerKeyDailiesEligibleKey`.

Local verification on HEAD:
- `npx tsc --noEmit -p .`: exit 0.
- `npx eslint` on the changed `src/` files: clean.
- `npx vitest run` on `src/components/layout`, `KpiStrip.blank-slate`, `HoldingsTable.strategy-rows`, `ScenarioFooter` and `CsvValidationEnvelope`: 10 files, 256 tests passed.
- `ScenarioComposer.test.tsx` and the e2e specs were read only, not run.

What is sound:
- The UPKP-01 link, the role-leak gate and the drawer close-on-navigate wiring.
- Removing the dead `add-strategy` plumbing. No dispatcher is left, and `ScenarioComposer` hosts its own `ContributionWizardOverlay`, so the Browse "Add your own" path is unaffected.
- The COPY-05 ternary.
- The COPY-02 arm order.

Two user-facing gaps remain:
- **WR-01:** the blank-slate factsheet slot still prints an "Illustrative shape only" disclosure under the new "no factsheet" card. In blank mode the scenario AUM is 0 by construction, so this happens on practically every blank slate.
- **WR-02:** the COPY-03 fix removed all slack between the sticky commit bar and the bottom nav, but the nav's height is content-driven (`min-h-16`) while the reservation is a fixed `pb-16`.

Necessity rubric (`necessity-review.md`) was read and applied. No finding met its evidence rule, so `necessity: 0`.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: A blank-slate Scenario still prints "Illustrative shape only — no live capital connected" under the empty factsheet card

**Classification:** WARNING (user-facing copy on the exact surface COPY-01 targets)
**File:** `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx:6351-6358`
**Issue:** COPY-01 swaps the factsheet chart for `EmptyStateCard` ("Scenario factsheet unavailable … there's no factsheet to show") and hides the BTC toggle on `isBlankSlate`. The NEW-C18-14 note that follows it in the same `<div className="relative mt-0">` is still gated only on `scenarioAum <= 0`.

`isBlankSlate` (`engineSet.strategies.length === 0`) is only true in blank or forced-blank mode, because book mode always has at least one per-key unit. In blank mode the AUM is 0 by construction. The composer's own comment at `:4884-4893` says so: "in blank mode there is no live sum by construction (holdingsSummary is [] at the entryMode switch)". So `scenarioAum = sanitizedManualAum ?? 0`.

The result: on every blank slate where the allocator has not typed a manual AUM, the card saying there is no factsheet is immediately followed by "Illustrative shape only — no live capital connected". That line describes a curve that is not drawn, and `aria-live="polite"` announces it. For a book holder who picked "Blank slate", "no live capital connected" is also false.

The UI-SPEC's "what sits beneath the factsheet on blank slate" list (§COPY-01) covers the BTC toggle, the leverage caveat and the rebuilding line, but not this note. No COPY-01 test asserts its absence. `COPY-01 blank slate: the factsheet slot is the empty card…` checks the card, the chart mock and the checkbox only.

**Fix:** gate the note on the same single answer the slot reads, and pin it:
```tsx
{!isBlankSlate && scenarioAum <= 0 && (
  <div aria-live="polite" className="mt-2 text-center text-fixed-11 text-text-muted">
    Illustrative shape only — no live capital connected
  </div>
)}
```
In the COPY-01 factsheet arm, add
`expect(screen.queryByText(/Illustrative shape only/)).toBeNull();`
and, in the "one added strategy mounts the factsheet" arm, assert that the note is back (AUM is still 0 there), so the gate reads the blank-slate predicate and not the AUM alone.

### WR-02: COPY-03 couples a fixed 64px reservation to a content-sized nav with zero slack, so a taller nav covers the commit bar

**Classification:** WARNING (robustness of a user-facing control at narrow widths)
**File:** `src/app/(dashboard)/allocations/components/ScenarioFooter.tsx:132`, `src/components/layout/MobileNav.tsx:60` (and the `pb-16` on `<main>` at `src/components/layout/DashboardChrome.tsx:145,209`)
**Issue:** Before this change, the bar stuck at `bottom-16` above a `pb-16` main. That double-counted the nav, which caused the measured 76.5px gap, but it also meant a nav of up to about 128px could never cover the bar.

Now the bar sticks at `bottom-0` of main's content box, exactly 64px above the viewport bottom. The nav is `min-h-16` (a floor, not a height), and the new comment states its intent: "a third wrapped line still grows the bar rather than clipping a label". Any growth past 64px now puts the nav (`z-30`, fixed) over the bottom of the sticky bar (`z-10`), which holds Reset and Commit.

The margin is already zero for a two-line label. Cell content is `py-2` (16) + icon `h-5` (20) + `gap-0.5` (2) + two lines at `text-fixed-10` × `leading-tight` (2 × 12.5) = 63px. Add the nav's 1px `border-t` and the nav is exactly 64px. A third line, or text-only scaling that enlarges glyphs without scaling the rem paddings, pushes the nav past 64px and overlaps the bar by the excess.

The e2e COPY-03 arms measure only the one-line nav at 390, 500 and 735 px, and the unit pin only asserts the class tokens. So the regression direction this change creates is unguarded.

**Fix:** make the reservation follow the nav instead of restating 64px in two places. For example, set a CSS variable from the nav's measured height and read it in both consumers:
```tsx
// MobileNav: publish the real height
const navRef = useRef<HTMLElement>(null);
useLayoutEffect(() => {
  const el = navRef.current; if (!el) return;
  const ro = new ResizeObserver(([e]) =>
    document.documentElement.style.setProperty("--mobile-nav-h", `${e.borderBoxSize[0].blockSize}px`));
  ro.observe(el); return () => ro.disconnect();
}, []);
// DashboardChrome <main>: pb-[var(--mobile-nav-h,4rem)] md:pb-0
```
At minimum, add an e2e arm that forces a two- and three-line label (a 320px viewport, or a test-only long label) and asserts `footer.bottom <= nav.top + 1`.

**Resolution (2026-12-14, phase agent): measured, not reachable today, and now pinned. No new mechanism.**
- Measured at HEAD `d89a22750` on the local-stack lane, production build: at 320, 360 and 390 px, for a role=both user and a pure allocator, at 30% and 60% of the scroll range, the widest nav label is 2 lines ("Add allocation" for the allocator at 320 px; every other cell is 1 line), the nav is 64 px tall, and footer.bottom equals nav.top (overlap 0). At a 200% root font (an approximation of text-only zoom) the nav is 128 px and the overlap is still 0, because `pb-16` and `min-h-16` are both rem-based and scale together. No label reached a third line at any measured width.
- Pinned: `e2e/layout-narrow.spec.ts` COPY-03 gained `V320-allocator` and `V320-both` arms. The allocator arm also asserts the nav carries a 2-line label, so it cannot pass on a one-line nav. Measured GREEN (5 passed). Neuter: the label's `leading-tight` changed to `leading-normal` in `MobileNav.tsx`, rebuilt: only `V320-allocator` went RED (`footer bottom 780 vs nav top 775, gap -5px, nav 69px tall`), the four one-line arms stayed green. Restored from a byte backup (`cmp` identical), rebuilt, GREEN again.
- Not booked in `TODOS.md`: with the arm in place the residual risk is LOW-equivalent, and only MEDIUM+ open items go there.

## Info

### IN-01: The blank slate silently drops the impossible-live-drawdown Sentry report

**File:** `src/app/(dashboard)/allocations/components/KpiStrip.tsx:548-549`
**Issue:** `liveCellImpossible` gained `!blankSlateActive`. On a blank slate the cell already prints "—" and `primaryRaw` is already null (`:557`), so this conjunct changes nothing on screen. Its only effect is to stop a positive live `max_drawdown` from reaching `captureToSentry`.

Before the phase, a blank scenario with the scenario gate open still reported the live baseline via `liveImpossible`. Now neither path fires. That contradicts the effect's own contract at `:632`: "a bad live baseline is reported whichever mode the allocator is viewing". The Overview strip still reports the same baseline, so this is a narrowing of the alarm, not a blind spot.
**Fix:** drop `&& !blankSlateActive` from `liveCellImpossible`, keep the display suppression in `primaryRaw`/`value`, and let the report fire.

### IN-02: The drawer closes on a modifier-click; `onClick` is used where Next's own `onNavigate` exists

**File:** `src/components/layout/Sidebar.tsx:482`, `src/components/layout/MobileSidebarDrawer.tsx:194`
**Issue:** `NavItemLink` wires the Sidebar's `onNavigate` prop to `<Link onClick>`. A ctrl- or cmd-click (open in a new tab) fires `click`, so the drawer closes while the current tab does not navigate. Next 16.5's `Link` has an `onNavigate` prop that fires only on an in-app SPA navigation, which is exactly the "close on link activation" this change wants. The Sidebar prop also reuses that name with different semantics, which invites confusion.
**Fix:** pass it as `<Link href={item.href} onNavigate={onNavigate}>`. Re-run the DashboardChrome drawer arms afterwards: whether `Link`'s `onNavigate` fires under their mocked `next/navigation` in jsdom is unverified.

### IN-03: Unrelated comment removed, and the JSX block left unindented, in the COPY-05 edit

**File:** `src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx:322-381`
**Issue:** converting the `.map` arrow to a block body deleted the `{/* Phase 16 / OBSERV-06 carrier marker — DOM shape stable. */}` comment above the `correlation_id` line. Nothing in COPY-05 needed that deletion (CLAUDE.md Rule 3, surgical changes). The `<details>` subtree inside the new `return (` also kept its old indentation.
**Fix:** restore the marker comment and re-indent the block. Or keep the expression body and compute `n` inline: `const n = …` is only used once, so `list.filter(isRealRow).length` in a small helper also works.

### IN-04: Stale citations left or re-written by this phase

**File:** `src/app/(dashboard)/strategies/StrategiesEmptyState.tsx:20`, `src/app/(dashboard)/strategies/StrategiesSection.tsx:22`, `src/app/(dashboard)/allocations/components/HoldingsTable.tsx:489`
**Issue:**
- Both strategies-page comments were rewritten in this phase and still cite "the AllocationsTabs:1010-1018 precedent". `AllocationsTabs.tsx:1008-1019` is now the Overview/Holdings tabpanels, and `AllocationsTabs` no longer mounts any `ContributionWizardOverlay`. This is the `[164.7-CITATION-DRIFT-01]` class.
- `HoldingsTable.tsx:489` still says the degraded arm sits "ahead of all three D-15 arms", directly under the rewritten "five arms" comment.
- Outside the diff, `ContributionWizardOverlay.tsx:7-8` still lists the "nav entry" as one of its mounts, which this phase made false.

**Fix:** cite by symbol (e.g. "the `ScenarioComposer` `contributeOpen` local-state precedent"), change "three" to "the D-15 empty arms", and update the overlay header's mount list.

### IN-05: Three DashboardChrome arms cannot fail

**File:** `src/components/layout/DashboardChrome.test.tsx:271, 307-310, 312-321`
**Issue:** `queryByRole("dialog", { name: "Add a strategy" })` is null whether or not the chrome hosts the overlay, because the overlay is closed by default. Re-adding the chrome-level host would leave all three green. The drawer-close arms (`:295-305`) do carry the UPKP-01 wiring.
**Fix:** assert the removal structurally (a source read that `DashboardChrome.tsx` does not import `ContributionWizardOverlay`, the pattern this repo already uses in `ScenarioComposer.test.tsx`'s GUARD-01 static guard), or delete the three arms.

### IN-06: E2E hygiene in the new UPKP-01 OQ-1 arm

**File:** `e2e/allocations-add.spec.ts:165, 312-381`
**Issue:**
- The new `UPKP-01` describe seeds a strategy (`:314`) but has no `afterAll` cleanup. Only the Phase 198 describe's `afterAll` (`:62`) cleans `NAME_PREFIX`.
- The arm's pre-cleanup `cleanupStrategiesByNamePrefix(NAME_PREFIX)` (`:312`) shares the prefix with the Phase 198 arm (`:73`). With `fullyParallel: true` and local `workers: undefined` (`playwright.config.ts:5,8`), one worker can delete the other's fixture mid-test. CI runs `workers: 1`, so this is a local flake only.
- `draftPresent` (`:377`) is read after a `toBeVisible` assertion on the same locator, so the logged "draft present = …" can only ever print `true`.

**Fix:** give the OQ-1 arm its own prefix (e.g. `"0 282-oq1 "`) with an `afterAll` cleanup, and log the reading from the assertion's outcome rather than re-reading after it passed.

---

_Reviewed: 2026-12-14T16:28:12Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
