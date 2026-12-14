# Phase 282: ALLOCSURFACES - Pattern Map

**Mapped:** 2026-12-14
**Files analyzed:** 17 (production 9, test 8)
**Analogs found:** 17 / 17 (every file is a modification, or a new test with an in-repo sibling to copy)

All paths are repo-relative and git-tracked. Anchors are by symbol, not by line, because `ScenarioComposer.tsx` drifts (plan-anchor-verify). Line numbers appear only for small files and are as of 2026-12-14.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/components/layout/Sidebar.tsx` (`buildNavSections`, `buildPrimaryMobileNav`, `NavItemLink`, types) | config / component | request-response (nav) | itself: the `Strategies` href push and the `Discovery` filler | exact |
| `src/components/layout/MobileNav.tsx` | component | request-response | its own link-cell arm | exact |
| `src/components/layout/MobileSidebarDrawer.tsx` | component | event-driven | itself (`onClose` already exists) | exact |
| `src/components/layout/DashboardChrome.tsx` | component | event-driven | deletion only | exact |
| `src/app/(dashboard)/allocations/components/KpiStrip.tsx` | component | transform | `warmupCopy` / `resolveSub` / `STALE_SUB` precedence in the same file | exact |
| `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx` | component | request-response | sibling `StressVarSection` / `MonteCarloSection` empty cards | role-match |
| `src/app/(dashboard)/allocations/components/HoldingsTable.tsx` (`StrategyRowsTable`) | component | request-response | arm 2 (`hasAnyStrategies`) markup in the same file | exact |
| `src/app/(dashboard)/allocations/components/HoldingsTabPanel.tsx` | component | prop threading | its `hasAnyStrategies={props.hasAnyStrategies ?? false}` hop | exact |
| `src/app/(dashboard)/allocations/components/ScenarioFooter.tsx` (+ maybe `MobileNav` root class) | component | layout | itself | exact |
| `src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx` | component | transform | headline line `realRowCount === 1 ? "row" : "rows"` in the same file | exact |
| `KpiStrip.blank-slate.test.tsx` (new) | test | unit | `KpiStrip.warmup.test.tsx` | exact |
| `HoldingsTable.strategy-rows.test.tsx` | test | unit | its `describe("HoldingsTable - D-15 three empty-state arms...")` | exact |
| `Sidebar.test.tsx`, `MobileNav.test.tsx`, `DashboardChrome.test.tsx`, `MobileSidebarDrawer.test.tsx` | test | unit | themselves (rewrite pins) | exact |
| `ScenarioComposer.test.tsx` | test | component | its own `perKeyBook` / `addStrategy` helpers | exact |
| `CsvValidationEnvelope.test.tsx`, `ScenarioFooter.test.tsx` | test | unit | themselves (flip pins) | exact |
| `e2e/layout-narrow.spec.ts` | test | e2e geometry | `composed scenario - N-FOOT narrow` describe | exact |
| `e2e/allocations-add.spec.ts`, `e2e/wizard-resume.spec.ts` | test | e2e | themselves | exact |

## Pattern Assignments

### `src/components/layout/Sidebar.tsx` (UPKP-01)

**Analog:** the same file.

**Replace the action push in `buildNavSections`** (inside `showsAllocatorWorkspace`, directly after the `Strategies` push). Today:
```tsx
workspaceItems.push({ label: "Strategies", href: "/strategies", icon: BarChartIcon });
// Phase 110 CONTRIB-01 ... A CLIENT ACTION ... lives INSIDE showsAllocatorWorkspace so it never leaks to a manager (T-110-16)
workspaceItems.push({ label: "Add a strategy", icon: PlusIcon, action: "add-strategy" });
```
Becomes `workspaceItems.push({ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon });` Rewrite the CONTRIB-01 comment: keep the T-110-16 sentence (allocator branch only), drop the "client action / wizard overlay / redirect-bounce" prose. Also fix the comment above Strategies ("sits directly ABOVE 'Add a Strategy'").

**Replace the mobile filler** in `buildPrimaryMobileNav` (still the LEADING filler, before Discovery):
```tsx
fillers.push({ label: "Add a strategy", icon: PlusIcon, action: "add-strategy" });
fillers.push({ label: "Discovery", href: "/discovery/crypto-sma", icon: SearchIcon });
```
Becomes `fillers.push({ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon });`.

**Drawer-close seam** (new optional prop, Pitfall 1). Copy the shape of the existing `onNavAction?` prop on `Sidebar` and `NavItemLink`, but name it `onNavigate?: () => void` and call it from the `<Link>` `onClick` in `NavItemLink`. `MobileSidebarDrawer` passes `onNavigate={onClose}` at the `<Sidebar ... variant="drawer">` call, where `onNavAction={onNavAction}` sits today.

**Dead plumbing to delete** (only `Sidebar.tsx` produces `add-strategy`; verified by RESEARCH grep):
- `export type NavAction`, `NavActionItem`; keep `NavItem` as the link type (currently `NavLinkItem | NavActionItem`).
- `NavItemLink`'s `if (item.action) { ... <button onClick={() => onNavAction?.(item.action)} ...>` arm.
- `key={item.href ?? item.action}` becomes `key={item.href}`.
- the `onNavAction` prop on `Sidebar` / `NavItemLink`.

**Link arm to keep unchanged** (`NavItemLink` link branch): `const active = pathname === item.href || pathname.startsWith(item.href + "/");` then `<Link href={item.href} aria-current={active ? "page" : undefined} ...>`. For `/allocations?add=` the href is not equal to the pathname, so `aria-current` is never set on the entry, but `pathname.startsWith("/allocations/")` is false too. The test must still assert there is no `aria-current` (RESEARCH, UPKP-01 row). Note `My allocation` (`/allocations`) stays the active one.

### `src/components/layout/MobileNav.tsx` (UPKP-01)

**Analog:** its own link cell. Delete the `if (item.action) { return <button key={item.action} ... onClick={() => onNavAction?.(item.action)} ...> }` arm, the `type NavAction` import and the `onNavAction` prop with its CONTRIB-01 doc comment. The remaining link cell is:
```tsx
const active = pathname === item.href || pathname.startsWith(item.href + "/");
<Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} aria-describedby={describedBy} className={cn("... min-h-[44px] ...", "focus-visible:outline ...")}>
```
`iconAndLabel` is reused by the link arm, so keep it. Do not hard-code a nav height here for COPY-03 unless the measurement picks F1 (`min-h-16` on the root; see below).

### `src/components/layout/DashboardChrome.tsx` (UPKP-01, deletion)

Delete the `ContributionWizardOverlay` host, `contributeOpen` state, `openContribute`, the import, `useRouter`/`router` (used only for `router.refresh()` in the overlay's `onSuccess`), and the five `onNavAction={openContribute}` props (currently at the `MobileSidebarDrawer`, `Sidebar` and `MobileNav` call sites). Planner step: before deleting, re-run `grep -rn "add-strategy\|onNavAction" src e2e scripts` to confirm nothing else dispatches. The Browse drawer opens a separate overlay instance inside `ScenarioComposer` (two mounts), and `StrategiesSection` and `StrategiesEmptyState` mount their own, so those survive.

### `src/app/(dashboard)/allocations/components/KpiStrip.tsx` (COPY-01, tiles)

**Analog:** the same file's precedence helpers. Existing constants and resolvers:
```tsx
function warmupCopy(snapshotCount: number): string {
  return `Warming up — need ${30 - snapshotCount} more days of synced data.`;
}
const STALE_SUB = "Last sync stale — awaiting next update";
// inside the component:
const warmupHelper = warmingUp ? warmupCopy(snapshotCount) : null;
function resolveSub(raw: number | null, defaultSub: string | null): string | null {
  if (allKeysStale) return STALE_SUB;
  if (warmupHelper && raw == null) return warmupHelper;
  return defaultSub;
}
function resolveAvgRhoSub(raw: number | null): string | null { /* same first two rungs, then AVG_RHO_HONEST_NULL_SUB ... */ }
```
**Copy this:** add a module constant next to `STALE_SUB`, `const BLANK_SLATE_SUB = "Add strategies to the scenario first.";` (voice from `MonteCarloSection`'s `NO_SCENARIO_RETURNS_BODY`, shortened). Add `blankSlate?: boolean` (default false), apply only when `mode === "scenario"`, and make it the FIRST rung of both `resolveSub` and `resolveAvgRhoSub` (outranks stale and warm-up). On the blank-slate path also force value `—`, drop the delta pill and tone, per RESEARCH Pattern 2. The branch is on "no strategy in the scenario", never on the day count; a scenario with strategies under 30 days keeps `warmupCopy`.

**Caller** in `ScenarioComposer.tsx` (`<KpiStrip` at one site, `mode="scenario"`): pass `blankSlate={isBlankSlate}`.

### `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx` (COPY-01, factsheet slot)

**Analog (empty-card copy as module constants):** `MonteCarloSection.tsx`
```tsx
const NO_SCENARIO_RETURNS_HEADING = "Forward uncertainty unavailable";
const NO_SCENARIO_RETURNS_BODY =
  "This scenario has no projected return history yet, so there's nothing to simulate. Add strategies with enough history to the scenario first.";
...
return <EmptyStateCard heading={NO_SCENARIO_RETURNS_HEADING} body={NO_SCENARIO_RETURNS_BODY} />;
```
`StressVarSection.tsx` and `ScenarioBenchmarkSection.tsx` repeat it, and `StressVarSection` already receives `strategyCount={engineSet.strategies.length}`.

**Copy this:** one boolean near `engineSet`, `const isBlankSlate = engineSet.strategies.length === 0;`, read twice (KpiStrip prop and the factsheet slot, `{isBlankSlate ? <EmptyStateCard heading={BLANK_FACTSHEET_HEADING} body={BLANK_FACTSHEET_BODY} /> : <ScenarioFactsheetChart ...existing props... />}`). **Pitfall 3 (copy census rule B):** heading and body MUST be module constants, never inline JSX attributes; an inline `heading="Scenario factsheet unavailable"` reports `B:scenario`. Avoid retired words (portfolio, book, favorites, starred, preference). Census pin `PINNED_EXCEPTION_COUNT = 36` must not move. The UI-SPEC supplies the exact strings; take them from there. Hide the BTC toggle on blank slate (UI-SPEC).

### `src/app/(dashboard)/allocations/components/HoldingsTable.tsx` + `HoldingsTabPanel.tsx` (COPY-02)

**Analog (arm markup to copy exactly):** arm 2 in `StrategyRowsTable`, inside `{sortedRows.length === 0 && !strategiesReadFailed && (...)}`:
```tsx
{hasAnyStrategies ? (
  <>
    <p className="text-body font-medium text-text-primary">No strategies marked as own capital.</p>
    <p className="mt-2 text-small text-text-secondary">Set the mark from Strategies, or when you connect a new key.</p>
    <p className="mt-4"><Link href="/strategies" className="text-small font-medium text-accent underline">Go to Strategies →</Link></p>
  </>
) : (
  <>
    <p className="text-body font-medium text-text-primary">No strategies yet.</p>
    <p className="mt-2 text-small text-text-secondary">Connect an exchange API key or upload a CSV to see your strategies here.</p>
  </>
)}
```
**Copy this:** insert a `hasConnectedKeys ? (...) :` arm between them, so the order is failed, rows, `hasAnyStrategies`, `hasConnectedKeys`, connect prompt (byte-identical to today). Strings come from UI-SPEC; link `href="/profile?tab=exchanges"`, label "Manage exchanges →" (same as `EmptyState.tsx` and the composer).

**Prop threading** (follow `hasAnyStrategies` verbatim): `HoldingsTabPanel` already has `props.hasConnectedKeys` (`hasConnectedKeys={props.hasConnectedKeys ?? false}` appears at its other call). Add `hasConnectedKeys?: boolean` to `HoldingsTable` props (defaulted false, same as `hasAnyStrategies?: boolean`, whose hop is `hasAnyStrategies={props.hasAnyStrategies ?? false}` at the `StrategyRowsTable` call) and to `StrategyRowsTable`'s typed props. Do NOT derive the flag from holdings in the client.

### `src/app/(dashboard)/allocations/components/ScenarioFooter.tsx` (COPY-03) and COPY-04

**Analog:** itself. Current bar (single class string): `sticky bottom-16 md:bottom-0 z-10 min-h-[56px] flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 bg-surface border-t border-border`. Header comment says "Below md it sticks at bottom-16 so it clears MobileNav". The `<main>` in `DashboardChrome` carries `pb-16 md:pb-0`. RESEARCH hypothesis: `pb-16` plus `bottom-16` double-reserve (128 px up) while the nav is 52-64 px. **Do not edit CSS until the Wave-0 measurement is recorded** (CONTEXT locks measure-before-fix). Decision table F1-F4 is in RESEARCH; recommended F1 (`bottom-0`, nav root `min-h-16`) subject to the measurement. No inline `style` offsets (N-FOOT rule). COPY-04 is probably a no-CSS-change pin; if the real reading shows overlap, the existing mechanism is the `basis-[14rem]` action group in this file. Update `ScenarioFooter.test.tsx` T_F8 (`expect(region.className).toContain("bottom-16")` / `md:bottom-0`) to match whichever CSS is chosen.

### `src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx` (COPY-05)

**Analog (idiom already in this file, headline):** `` `${realRowCount} ${realRowCount === 1 ? "row" : "rows"} failed validation` ``.
**Site to change** (inside `Object.entries(byRule).map` summary):
```tsx
{/* 166.1 WR-01: a row count only when this rule failed on real rows. */}
{list.some(isRealRow) ? ` (${list.filter(isRealRow).length} rows)` : ""}
```
Keep the `isRealRow` guard and the parentheses, change only the noun: hoist `const n = list.filter(isRealRow).length;` and render `n > 0 ? \` (${n} ${n === 1 ? "row" : "rows"})\` : ""`. `plural()` in `src/lib/figure-gate.ts` is module-private; do not export it for one call site. Flip the four `(1 rows)` assertions in `CsvValidationEnvelope.test.tsx` (RESEARCH cites lines 563, 766, 876, 902; re-grep); `(2 rows)` stays.

### Tests

**`KpiStrip.blank-slate.test.tsx` (new)** - copy the structure of `KpiStrip.warmup.test.tsx`: `import { render, screen } from "@testing-library/react"`, an `EMPTY_METRICS: ComputedMetrics` skeleton (all numerics null, `n: 0`, `equity_curve: []`), `describe("KpiStrip - ...")` with named `it("Test X ...")` cases. Cases: all four tiles show `—` plus `BLANK_SLATE_SUB`; no warm-up line; outranks `allKeysStale`; live mode unaffected; strategies-but-under-30-days still shows `Warming up — need N more days of synced data.`.

**`HoldingsTable.strategy-rows.test.tsx`** - extend `describe("HoldingsTable - D-15 three empty-state arms, in priority order")`, which uses `renderRows({...})`, string constants `ARM_2_HEADING`, `ARM_3_HEADING` etc., and `screen.queryByText(...).not.toBeInTheDocument()`. Add an ARM for `hasConnectedKeys: true` (new sentence shown, connect prompt absent) and keep ARM 3 byte-identical for `false`; assert `hasAnyStrategies` beats `hasConnectedKeys`. Also extend the Holdings row of `AllocationsTabs.connect-key-predicate.test.tsx`.

**`ScenarioComposer.test.tsx`** - ~21 tests sit on `makePayload`'s unreachable default (book mode, zero engine units; `perKeyDailiesGateSatisfied: true`, `eligibleApiKeyIds: []`). Fix by supplying a constituent via the in-file `perKeyBook([...])` or `addStrategy(...)` helper, or fall back to the `blankSlate`-prop seam on `ScenarioFactsheetChart` (RESEARCH Alternatives). Pitfall 2 lists the failing tests.

**`Sidebar.test.tsx` / `MobileNav.test.tsx` / `DashboardChrome.test.tsx`** - rewrite the pins listed in RESEARCH Pitfall 4: the CONTRIB-01 describe becomes "allocator gets the Add allocation link, href `/allocations?add=`, no `aria-current`, manager-only and bare admin do not get it (T-110-16)"; the `getByRole("button", { name: "Add a strategy" })` order test becomes `getByRole("link", { name: "Add allocation" })`; the MobileNav D-08 `cells.some(c => c.tagName === "BUTTON")` and clipping regex `/^(My allocation|Risk|Scenario|Add a strategy|Profile)$/` change; the DashboardChrome overlay-host describe and `vi.mock(".../WizardClient")` go, MD-01 becomes the drawer-closes-on-link-activation test via `onNavigate`.

**`e2e/layout-narrow.spec.ts`** - copy the `composed scenario - N-FOOT narrow` describe: `test.skip(!HAS_SEED_ENV, ...)`, `afterAll cleanupStrategiesByNamePrefix(NAME_PREFIX)`, a viewport loop, `await page.setViewportSize(...)`, `await openComposedScenario(page)`, `boxOf(locator, label)` helper, an anti-vacuity `expect(sentence).toBeVisible()` before measuring. New COPY-03 arm: scroll `#main-content` to a mid position (not the end; V640's end-scroll proves nothing), assert `main.scrollHeight - main.clientHeight` exceeds the scroll position, then `|footer bottom - nav top| <= 1` at 500/735/390. New COPY-04 arm: summary box does not intersect Reset and `scrollWidth <= clientWidth` on the summary group, with an anti-vacuity check of at least 3 summary spans. New arms live in this existing file, so `ci.yml`'s `e2e-seeded` list needs no edit (a new spec file would, FLOW-01 two-place rule).

**`e2e/allocations-add.spec.ts`** - add arms: click the nav entry from another route, assert the dialog, assert `add` is absent from the URL, close, click again and assert it reopens (OQ-1 second-click), mobile-drawer path closes the drawer and focus lands in the dialog.

**`e2e/wizard-resume.spec.ts`** - currently clicks `getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Add a Strategy" })` (header lines ~12-16, click ~120-127). Re-route: `page.goto("/allocations?tab=scenario")`, click "Browse strategies", wait for `[role="dialog"][aria-label="Browse strategies"]`, click `getByTestId("browse-connect-own")`, then the existing `getByRole("dialog", { name: "Add a strategy" })` flow is unchanged. Update header and inline comments; do not switch to the `/strategies/new/wizard` route (the spec's own header says that would be green against the bug). Keep both route spies.

## Shared Patterns

### Allocator-only gate (T-110-16)
**Source:** `Sidebar.tsx`, `showsAllocatorWorkspace` branches in both builders. **Apply to:** the new "Add allocation" link in both builders. Never emit it in the manager branch.

### Empty-state copy as module constants
**Source:** `MonteCarloSection.tsx` / `StressVarSection.tsx` (`NO_SCENARIO_RETURNS_HEADING` / `_BODY`, rendered through `EmptyStateCard` from `src/components/ui/EmptyStateCard.tsx`, props `heading: string`, `body: ReactNode`). **Apply to:** COPY-01 factsheet and tile strings. Keeps `src/__tests__/copy-census.test.ts` green (rule B).

### One predicate, threaded not re-derived
**Source:** `hasConnectedKeys` from `src/lib/queries.ts` (`apiKeys.some(isPerKeyDailiesEligibleKey)`), via `HoldingsTabPanel`. **Apply to:** COPY-02 only.

### `?add=` consume-and-strip
**Source:** `AllocationsTabs.tsx` `useEffect` on `searchParams.get("add")` (empty string opens the flow, then `window.history.replaceState` strips it). **Apply to:** the nav link; no change to this file expected.

### PROOF-01 (V-2) for every new gate
Neuter, see the named RED arm, restore by `cp` from a byte backup, `cmp`, GREEN. Never `git checkout`, `restore` or `stash`. COPY-04's gate can be green before any edit, so neuter the code under test (for example `flex-wrap` to `flex-nowrap`) and assert both non-intersection and not-clipped (RESEARCH Pitfall 6).

## No Analog Found

None. COPY-03's CSS fix has no code analog but is a local class change decided by the Wave-0 measurement, not by a pattern.

## Metadata

**Analog search scope:** `src/components/layout`, `src/app/(dashboard)/allocations/components`, `src/app/(dashboard)/strategies/new/wizard/steps`, `e2e/`.
**Tracked-source check:** `git ls-files` confirmed `e2e/layout-narrow.spec.ts`, `e2e/allocations-add.spec.ts`, `e2e/wizard-resume.spec.ts`; all `src/` analogs are ordinary tracked source (no `.gsd/capabilities` mirrors involved).
**Files scanned:** ~20 (targeted reads and greps; RESEARCH.md lines 425-513 and UI-SPEC were not re-read here, so exact UI strings must be taken from UI-SPEC).
**Pattern extraction date:** 2026-12-14
