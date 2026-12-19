# Phase 282: ALLOCSURFACES - Research

**Researched:** 2026-12-14
**Domain:** Next.js 16 app-router client components (allocator workspace chrome, Scenario composer, Holdings table, wizard CSV envelope), Tailwind v4 sticky geometry, vitest 5 + Playwright test gates
**Confidence:** HIGH on code sites, test pins and census hazards (all opened this session). MEDIUM on COPY-03 root cause (modelled on a faithful replica, not yet read off the real page). MEDIUM on the second-click reopen (source-verified mechanism, not browser-verified).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

### UPKP-01 — the allocator's nav "Add a strategy" entry (FOUNDER RULING 2026-12-14)
- Founder ruling, 2026-12-14 (via AskUserQuestion, Q1 = A): the allocator's sidebar and mobile-nav entry opens the allocator's add-allocation flow (`AddAllocationFlow`). It is a LINK to `/allocations?add=`, not the `add-strategy` client action. An empty `?add=` value already opens the flow with no deep link (`AllocationsTabs.tsx`, the `searchParams.get("add")` effect). From any dashboard route, the link navigates to /allocations and the flow opens. It no longer opens `ContributionWizardOverlay` / the manager `WizardClient`. — **Reversibility:** costly — the nav entry is a user-facing contract pinned by sidebar, mobile-nav and role-leak tests and by `e2e/wizard-resume.spec.ts`.
- Founder ruling, 2026-12-14 (Q2): the entry is renamed **"Add allocation"**, matching the My allocation header's "+ Allocation" button and its accessible name. It sits in the same positions it holds now: in the desktop sidebar directly under Strategies, and in the mobile nav as the leading allocator filler.
- The entry stays inside the `showsAllocatorWorkspace` branches only (the T-110-16 role-leak pin): no manager gains it. A manager-only nav entry was NOT chosen.
- The wizard stays reachable for allocators through the Browse drawer's "Add your own track record" link (`StrategyBrowseDrawer.tsx`), which still opens `ContributionWizardOverlay`. It also stays reachable through the direct `/strategies/new/wizard` route. `e2e/wizard-resume.spec.ts`, which reaches the wizard through the sidebar today, is updated to reach it through one of those paths, so it still reaches the wizard.
- Whether `DashboardChrome` still needs to host `ContributionWizardOverlay` once no nav action dispatches `add-strategy` is decided by the planner, after reading every opener (the Browse drawer CTA's path to the overlay must keep working). Dead `add-strategy` action plumbing is removed only if nothing else dispatches it.

### COPY-01 — blank-slate Scenario
- Blend tiles: on a blank-slate Scenario (no strategy, 0 overlapping days), every blend tile says to add strategies. They no longer show the generic warm-up line `warmupCopy` (`KpiStrip.tsx`), "Warming up — need N more days of synced data". The wording follows the sibling panels' existing copy ("This scenario has no projected return history yet… Add strategies with enough history to the scenario first." in `MonteCarloSection.tsx`, `StressVarSection.tsx` and `ScenarioBenchmarkSection.tsx`), shortened to fit a tile. A scenario WITH strategies but under 30 days keeps the warm-up line, so the branch is on "no strategy in the scenario", not on the day count alone.
- Embedded factsheet: on a blank slate it shows an honest empty state in the same voice (add strategies to see the scenario's factsheet). It no longer shows "0 observations" or the generic thesis "Scenario is a systematic strategy".

### COPY-02 — Holdings Strategies table empty state
- The empty state of the Strategies table in `HoldingsTable.tsx` branches on the shared `hasConnectedKeys` predicate (the one the dashboard already uses; do not add a second derivation). With a connected key, it says no strategy is linked to the connected accounts yet. Without one, it keeps today's connect prompt.

### COPY-03 / COPY-04 — narrow-width commit bars
- COPY-03: the scroll container's own bottom padding and the gap are measured at 500 px and 735 px on /allocations?tab=scenario BEFORE the fix, and recorded. The sticky "No changes yet / Commit scenario" bar (`ScenarioFooter.tsx`) then sits flush on the bottom nav, with no gap the chart scrolls through. The fix is re-measured at both widths.
- COPY-04: at 390 px, the scenario composer's sticky commit-bar change summary ("+0.67 Sharpe · −6.5% Max DD · +4.5% TWR") no longer runs underneath the Reset button. Measured at 390 px before and after.

### COPY-05 — CSV envelope pluralisation
- The CSV envelope summary (`CsvValidationEnvelope.tsx`, the `(N rows)` suffix) reads "1 row" for one row and "N rows" otherwise. The shape is the one the roadmap specifies ("1 row", not "(1 rows)"). The planner checks whether the parentheses stay for N > 1, and keeps the change to the count noun.

### Decided autonomously
- [COPY-01] Q: "Exact blank-slate wording for tiles and factsheet" → Selected: "reuse the sibling panels' 'no projected return history yet … Add strategies' voice, tile-length" — copy-only, one constant per surface.
- [COPY-03/04] Q: "How to fix the bar gap and the overlap" → Selected: "CSS/layout fix in the existing footer and composer bar, measured before and after in a browser at the named widths" — local style change.
- [COPY-05] Q: "Pluralisation helper" → Selected: "use an existing plural helper if the codebase has one, else an inline ternary" — one call site.
- [Tests] Q: "Gate shape" → Selected: "vitest unit/component tests per requirement, each proven RED on a neutered copy and restored from a byte backup (PROOF-01); the nav change is pinned in the existing sidebar/mobile-nav tests; the e2e spec is updated" — test-only.

### Claude's Discretion
- Exact tile-length wording within the voice above, and the exact COPY-02 sentence, provided they mean what COPY-01 and COPY-02 say.

### Deferred Ideas (OUT OF SCOPE)

None — discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| COPY-01 | Blank-slate Scenario: every blend tile says to add strategies; embedded factsheet shows an honest empty state | Predicate = zero engine units (`engineSet.strategies.length === 0`); `KpiStrip` gets one explicit prop; factsheet slot gated in the composer; copy-census rule B trap; 20 + 1 existing composer tests sit on an unreachable fixture state (see Pitfall 2) |
| COPY-02 | Holdings Strategies table empty state branches on the shared `hasConnectedKeys` | `HoldingsTabPanel` already holds `props.hasConnectedKeys`; thread one defaulted prop to `StrategyRowsTable`; census matrix does not collide |
| COPY-03 | Commit bar flush on the bottom nav at 500 / 735 px | Hypothesis: `pb-16` on `main` plus `bottom-16` on the bar count the 64 px reservation twice, and the nav is shorter than 64 px at one-line labels. Replica reproduces ~77 px (logged 74 px). Real measurement protocol and decision table below |
| COPY-04 | 390 px change summary clear of Reset | Replica shows no intersection at HEAD (Phase 201.1 `basis-[14rem]`); plan = measure, pin, no CSS change unless the real page disagrees |
| COPY-05 | CSV envelope reads "1 row" | One call site, inline ternary; four existing test lines pin the defect (`(1 rows)`) and must flip |
| UPKP-01 | Nav entry becomes the `/allocations?add=` link, renamed "Add allocation" | Two builders, role-leak pins, drawer-close seam, dead plumbing inventory, `wizard-resume` re-route via Browse drawer |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Read `DESIGN.md` before any visual change; do not deviate (UI-SPEC says: no new token, colour, font, size or component).
- `AGENTS.md`: "This is NOT the Next.js you know" — read `node_modules/next/dist/docs/` before relying on a Next API. Done for `Link` scroll and `window.history.replaceState` integration (see Sources). **Version caveat:** the main checkout resolves `next` 16.4.2, the worktree lockfile pins 16.5.0 `[VERIFIED: package-lock.json "node_modules/next" version 16.5.0]`. Router internals below were read in 16.4.2. Re-read `node_modules/next/dist/client/components/app-router.js` after `npm ci` in the worktree.
- Every ship writes a CHANGELOG entry (unified per version, repo vocabulary, named closed `TODOS.md` ids), bumps `VERSION` and `package.json` as byte-equal 4-digit strings, never `npm version`. Never write the CI-skip trailer tokens anywhere, not even to deny them.
- `TODOS.md` holds open work only: the ship PR deletes every entry this phase closes and names them in the CHANGELOG.
- PROOF-01 (V-2): neuter, RED with the named arm first, restore by `cp` from a byte backup, `cmp`, GREEN; record edit, command, RED line, GREEN line verbatim in the plan SUMMARY. Never `git checkout`, `restore` or `stash`.
- Never dispatch `gsd-*` agents by hand; run `/gsd-execute-phase` workflow. Subagents ignore context warnings.
- Docker cleanup after any Docker Desktop use. No AI-authorship trailers in commits or PR bodies (founder memory 2026-10-20).
- Public repo with `.planning/` tracked: no home paths, username, secrets or PROD ids in tracked text (`scripts/check-planning-hygiene.ts` rule 1). This file uses repo-relative paths only.
- Anchors in PLAN.md are by symbol, never by line (`plan-anchor-verify`; `ScenarioComposer.tsx` is ~9,000 lines and drifts).

## Summary

The phase is six small edits to existing components plus one shared-chrome change, and its real cost is in the tests that pin today's behaviour, not in the production code. Five findings drive the plan.

1. **The nav change deletes a whole plumbing chain.** `add-strategy` is dispatched from exactly two places, `buildNavSections` and `buildPrimaryMobileNav`; the chrome-level `ContributionWizardOverlay` in `DashboardChrome` is opened only by that dispatch. The Browse drawer CTA opens a *different* overlay instance mounted inside `ScenarioComposer` (two mounts there), and `StrategiesSection` / `StrategiesEmptyState` mount their own. So after UPKP-01 the chrome host, `openContribute`, `NavAction`, `NavActionItem`, both button arms, the `onNavAction` props and `DashboardChrome`'s `useRouter` are dead and should go, with their CONTRIB-01 pins. A plain `Link` does not close the mobile drawer on a same-pathname click, so a close seam is needed.
2. **COPY-03 is probably a double count, not a missing offset.** Chromium and WebKit both measure a sticky `bottom` offset from the scroll container's content box, so `main`'s `pb-16` and the bar's `bottom-16` stack to 128 px from the viewport bottom, while the nav is 52-64 px tall depending on label wrapping. A faithful Tailwind-compiled replica gives a 77 px gap at 390-767 px, 64 px at 320 px (labels wrap, nav = 64), against the 74 px logged on 2026-10-01. This is a hypothesis for the real page; the plan must read it off the real DOM first.
3. **COPY-04 is probably already fixed.** Phase 201.1's `basis-[14rem]` drops the actions to a second row below ~768 px; the replica shows no intersection at 320 or 390 px. The existing e2e only exercises the one-sentence summary ("No material change yet."), so the three-item shape has never been gated; the gate is the deliverable.
4. **COPY-01's predicate is clean in production but the composer test fixtures sit on an unreachable state.** Gating the factsheet on zero engine units breaks 20 existing tests (plus 1 more if the BTC toggle is hidden). The test file's own comment says the default fixture "is not a production-reachable state". Budget the fixture edits, or choose the narrower seam.
5. **OQ-1 is answered in part.** The Scenario draft survives the tab change (unmount flush plus an existing integration test, run green this session). Whether a second click on the same href reopens the flow after the strip is a source-verified inference that needs one browser step.

**Primary recommendation:** Do UPKP-01 as link + `onNavigate` drawer-close seam + delete the dead action plumbing; do COPY-01 with one `engineSet.strategies.length === 0` boolean read by both `KpiStrip` and the factsheet slot; measure COPY-03/04 on the real page in a Wave-0 plan with the e2e geometry gate, and choose the CSS from the decision table; put every new e2e arm into `e2e/layout-narrow.spec.ts` and `e2e/allocations-add.spec.ts` (already in the `e2e-seeded` list) so `ci.yml` needs no edit.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Allocator nav entry + route to the add flow | Browser / Client (`Sidebar`, `MobileNav`, `Link`) | Frontend Server (RSC refetch of `/allocations`) | Pure navigation; role gate is already a prop derived server-side in `(dashboard)/layout.tsx` |
| `?add=` consume-and-strip | Browser / Client (`AllocationsTabs` effect, History API) | — | URL param to React state; no server read |
| Blank-slate predicate, tile and factsheet copy | Browser / Client (`ScenarioComposer`, `KpiStrip`) | — | Derived from the in-memory engine set; no new data |
| Holdings empty-state branch | Browser / Client (`HoldingsTable`) | API / Backend (`hasConnectedKeys` computed in `src/lib/queries.ts`) | Predicate is server-derived once and threaded; the client must not re-derive it |
| Commit bar / bottom nav geometry | Browser / Client (CSS in `ScenarioFooter`, `MobileNav`, `DashboardChrome`) | — | Layout only |
| CSV envelope count noun | Browser / Client (`CsvValidationEnvelope`) | — | Presentation of an already-built envelope |
| `TODOS.md` / CHANGELOG / VERSION bookkeeping | Repo (ship step) | — | Planning artifacts |

## Standard Stack

### Core
No new package. Everything is existing in-repo code.

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| next | worktree lock 16.5.0 (main checkout 16.4.2) | `Link`, `usePathname`, `useSearchParams` | Existing `[VERIFIED: package-lock.json]` |
| react | 19.3.1 | components | Existing `[VERIFIED: package-lock.json]` |
| vitest | 5.0.5 | unit/component gates | Existing `[VERIFIED: package-lock.json]` |
| @playwright/test | 1.64.1 | e2e geometry gates | Existing `[VERIFIED: package-lock.json]` |
| tailwindcss | 4.3.3 | utilities (no new token) | Existing `[VERIFIED: package-lock.json]` |

### Supporting
`src/components/ui/EmptyStateCard.tsx` (props `heading: string`, `body: ReactNode`) is the factsheet empty card `[VERIFIED: src/components/ui/EmptyStateCard.tsx, `interface EmptyStateCardProps`]`.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Composer-level factsheet gate (UI-SPEC) | A `blankSlate` prop on the scenario-owned `ScenarioFactsheetChart` that renders the card itself | Leaves all composer tests that mock the chart untouched; moves the empty card into `widgets/performance/`. Use only if the 21 fixture edits collide with parallel phases |
| Inline ternary for "row/rows" | `plural()` in `src/lib/figure-gate.ts` | `plural` is module-private (`function plural(n: number, one: string, many: string): string`, no `export`) `[VERIFIED: src/lib/figure-gate.ts:349]`. Inline ternary, matching the headline line's idiom |

**Installation:** none.

**Version verification:** no package is added; versions above are read from the worktree `package-lock.json`.

## Package Legitimacy Audit

No external package is installed by this phase. `gsd-tools query package-legitimacy check` was not run because there is nothing to check. Disposition: not applicable.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
UPKP-01 (nav entry)
 allocator clicks "Add allocation" (desktop rail | mobile bottom nav | mobile drawer)
   |-- <Link href="/allocations?add="> ----------------------------------------------+
   |        (drawer only: Sidebar onNavigate -> MobileSidebarDrawer.onClose)          |
   v                                                                                  v
 Next client navigation (RSC refetch: /allocations is dynamic; tab param dropped -> Overview)
   v
 AllocationsTabs: useSearchParams().get("add") === ""  -> setAddFlow({open:true,deepLink:null})
   |                                                      + history.replaceState strips ?add=
   |  (Next patches replaceState -> router canonicalUrl = /allocations, so a 2nd click is a NEW url)
   v
 AddAllocationFlow slide-over  --close--> focus returns to header "+ Allocation"
 (ScenarioComposer unmounts on the tab change; useScenarioState flushes its draft to localStorage on unmount)

COPY-01 (blank slate)
 ScenarioComposer: engineSet.strategies.length === 0  -> isBlankSlate (ONE boolean)
   +--> KpiStrip(mode="scenario", blankSlate)  -> 4 tiles: "—" + BLANK_SLATE_SUB, no pill, no tone
   +--> factsheet slot: EmptyStateCard(heading const, body const) instead of ScenarioFactsheetChart
   +--> BTC Benchmark toggle not rendered
 engineSet.strategies.length > 0 -> today's path (warm-up / stale / scenario values unchanged)

COPY-02: HoldingsTabPanel(props.hasConnectedKeys) -> HoldingsTable(hasConnectedKeys=false default)
         -> StrategyRowsTable arms: failed -> rows -> hasAnyStrategies -> hasConnectedKeys (NEW) -> connect prompt

COPY-03/04: <main overflow-y-auto pb-16 md:pb-0> ... <ScenarioFooter sticky bottom-16 md:bottom-0> ...
            <MobileNav fixed bottom-0 md:hidden>   (nav height is content-driven: 51.5-64 px)
```

### Recommended Project Structure
No new files in `src/` except new test files colocated with their subjects:
```
src/app/(dashboard)/allocations/components/
  KpiStrip.blank-slate.test.tsx        # new, modelled on KpiStrip.warmup.test.tsx
  HoldingsTable.strategy-rows.test.tsx # extend the "D-15 ... empty-state arms" describe
e2e/layout-narrow.spec.ts              # new COPY-03/04 arms (already in the e2e-seeded list)
e2e/allocations-add.spec.ts            # new UPKP-01 arms (already in the list)
e2e/wizard-resume.spec.ts              # re-routed through the Browse drawer
```

### Pattern 1: one boolean, read twice
Compute once in the composer from the same value the sibling panels already receive (`strategyCount={engineSet.strategies.length}` `[VERIFIED: ScenarioComposer.tsx, `<StressVarSection ... strategyCount={engineSet.strategies.length}`]`):
```tsx
// ScenarioComposer.tsx, near engineSet
const isBlankSlate = engineSet.strategies.length === 0;
// ... <KpiStrip mode="scenario" blankSlate={isBlankSlate} .../>
// ... {isBlankSlate ? <EmptyStateCard heading={BLANK_FACTSHEET_HEADING} body={BLANK_FACTSHEET_BODY} /> : <ScenarioFactsheetChart .../>}
```
Production reachability `[VERIFIED: ScenarioComposer.tsx]`: `const usePerKeySources =\n    entryMode === "book" && (payload.bookEntryGateSatisfied ?? false);` and the engine set is "per-key + added units only". So the predicate is true for blank mode or forced-blank with nothing added, and false for book mode (the gate guarantees at least one contributing key), for any added strategy (even one whose returns are still loading), and for the all-sources-excluded case (the units exist, they are just deselected; the existing `allDataSourcesExcluded` card keeps its meaning).

### Pattern 2: `KpiStrip` blank-slate branch
`KpiStrip` today resolves each cell's sub-line through `resolveSub` / `resolveAvgRhoSub` with the documented precedence "allKeysStale -> warmupHelper && raw == null -> default" `[VERIFIED: KpiStrip.tsx `function resolveSub(`]`. Add `blankSlate?: boolean` (default `false`), apply only when `mode === "scenario"`, and make it the first rung. It must also force the value to `—` and drop the delta pill, because on a blank slate the live path can still print a live-book figure (warm-up gate is `snapshotCount`, the **live book's** drawn days, passed straight through from the payload, not the scenario's day count `[VERIFIED: ScenarioComposer.tsx `snapshotCount={snapshotCount}` and `warmingUp = snapshotCount !== null && snapshotCount < 30 && !allKeysStale`]`). `KpiStrip` is used with `mode` only by the composer (`<KpiStrip` appears in `FactsheetView.tsx` and `OutcomesWidget.tsx` as different components) `[VERIFIED: grep "<KpiStrip"]`.

### Pattern 3: nav entry as a link (both builders)
```tsx
// Sidebar.tsx buildNavSections, replacing the action push (same position, directly after Strategies)
workspaceItems.push({ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon });
// buildPrimaryMobileNav, replacing the filler (still the leading filler)
fillers.push({ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon });
```
Current code to replace `[VERIFIED: src/components/layout/Sidebar.tsx:168-172]`: `workspaceItems.push({\n      label: "Add a strategy",\n      icon: PlusIcon,\n      action: "add-strategy",\n    });` and `[VERIFIED: Sidebar.tsx:310]`: `fillers.push({ label: "Add a strategy", icon: PlusIcon, action: "add-strategy" });`. React keys: `NavItemLink` keys by `item.href ?? item.action`; `/allocations?add=` is distinct from `/allocations`, so keys stay unique.

### Anti-Patterns to Avoid
- **A second `hasConnectedKeys` derivation in `HoldingsTable`** (CONTEXT forbids it; the matrix test `AllocationsTabs.connect-key-predicate.test.tsx` exists to catch drift).
- **Branching COPY-01 on the day count or `isBlankMode`.** `isBlankMode` stays true after strategies are added; the day count is the live book's.
- **An inline `heading="Scenario factsheet unavailable"` attribute** — copy-census rule B fires (Pitfall 3).
- **Hard-coding the nav height** to fix COPY-03 (UI-SPEC: measure the nav at each width).
- **Inline `style` offsets** on the bar (Phase 170 N-FOOT rule).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Opening the add flow from the nav | A new context, event bus or route | `<Link href="/allocations?add=">` + the existing `AllocationsTabs` effect | The effect already consumes the param and strips it; Next syncs `useSearchParams` to `replaceState` `[CITED: node_modules/next/dist/docs/01-app/02-guides/single-page-applications.md "The `pushState` and `replaceState` calls integrate into the Next.js Router"]` |
| Draft persistence across the tab change | A "save before navigate" hook | `useCrossTabStorage` unmount flush | Already flushes on unmount and on `pagehide` `[VERIFIED: src/lib/storage/cross-tab.ts:488-507]` |
| Empty-state card | A new component | `EmptyStateCard` (the three siblings use it) | Same family, same tokens |
| "Is there a connected key" | A holdings-based check | `props.hasConnectedKeys` in `HoldingsTabPanel` `[VERIFIED: HoldingsTabPanel.tsx:901 `hasConnectedKeys={props.hasConnectedKeys ?? false}`]`, derived server-side as `apiKeys.some(isPerKeyDailiesEligibleKey)` `[VERIFIED: src/lib/queries.ts:5113]` | One answer per tab (Phase 170.4 D-07) |
| Plural noun | A shared helper | Inline ternary | The only helper is module-private |

**Key insight:** this phase adds almost no logic. Every risk is a pin that encodes the old behaviour; hunting those is the work.

## Runtime State Inventory

The label rename "Add a strategy" -> "Add allocation" and the action->link change are code-only. Explicit answers per category:

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | None. The label is not stored anywhere (no DB column, no localStorage key, no usage-event name): grep of `src/`, `e2e/`, `docs/`, root docs for "Add a strategy" / `add-strategy` / `onNavAction` found only the nav code, its tests and comments, plus the unrelated `compare` testid `add-strategy` | none |
| Live service config | None. No external service references the nav label | none |
| OS-registered state | None | none |
| Secrets / env vars | None | none |
| Build artifacts | None that carry the label; `.next` rebuilds on the next build | none |
| In-repo census / pin state | Copy census (`src/__tests__/copy-census.test.ts`, pinned count `PINNED_EXCEPTION_COUNT = 36`), nav tests, the e2e spec | Update tests; no census row is added if copy follows Pitfall 3 |

## Common Pitfalls

### Pitfall 1: the drawer stays open on a same-pathname click
**What goes wrong:** On `/allocations` the drawer's route-change auto-close never fires (`if (open && previousPathname.current !== pathname) onClose();`), and an open drawer keeps its window-level Tab trap armed behind the flow (WCAG 2.1.2). **Why:** the old action path called `setMenuOpen(false)` in `openContribute`; a `Link` gives it no equivalent. **How to avoid:** add an optional `onNavigate?: () => void` to `Sidebar`, call it from `NavItemLink`'s `Link` `onClick`, and have `MobileSidebarDrawer` pass `onNavigate={onClose}`. The alternative, a delegated `onClick` on the drawer panel checking `closest("a[href]")`, is equivalent; pick one and pin it with a component test. **Warning sign:** drawer visible after the flow opens; focus trap swallowing Tab in the flow. Note the close effect focuses the hamburger (`triggerRef.current?.focus()`); the flow must still end with focus inside the dialog, so the e2e arm asserts focus after the open.

### Pitfall 2: the composer fixtures model an unreachable state
**What goes wrong:** gating the factsheet on `engineSet.strategies.length === 0` made **20 tests fail** in `src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx`: the whole "167.1.2 D-02 own-book comparison hidden while rebuilding" describe (11), T_C2, T_C3b, T_C4, T_C5, T_C19, BENCH-01 `ScenarioFactsheetChart.benchmark is wired as the BTC close level`, SC11 / D-66 overlay close level, and "ScenarioFactsheetChart receives NO sync-stamp props". Hiding the BTC toggle too failed one more (D-67 "a closes body with no close leaves the benchmark unavailable: the toggle is disabled"). **Why:** `makePayload` defaults `perKeyDailiesGateSatisfied: true` with `eligibleApiKeyIds: []`; its own comment says that "reproduces the OLD flag's own vacuous truth ..., not a production-reachable state; `perKeyBook` is the real-book helper" `[VERIFIED: ScenarioComposer.test.tsx makePayload comment]`. So the fixtures are in book mode with zero engine units. **How to avoid:** `[ASSUMED]` fix by giving those tests a constituent (`perKeyBook([...])` or the in-file `addStrategy(...)`); the other four composer test files, `AllocationsTabs*` and `scenario-shared-window.test.tsx` passed unchanged. Experiment was run on a patched copy and restored from a byte backup (`cmp` clean). If the edits collide with a parallel phase touching the 19k-line file, use the Alternatives-table prop seam instead.

### Pitfall 3: copy census rule B on the factsheet heading
`scripts/copy-census/policy.ts` builds rule B from the glossary, which registers "Scenario". Probe through `scanSource` with the real `POLICY` `[VERIFIED: ran this session]`: `<EmptyStateCard heading="Scenario factsheet unavailable" body="..."/>` reports `B:scenario`; the same words in a module constant (`const H = "Scenario factsheet unavailable";`) and the tile string `"Add strategies to the scenario first."` report none; the Holdings strings and the label "Add allocation" report none. Rule A retired words to avoid in new copy: portfolio, book, favorites, starred, preference, "my strategies", "My Allocation" (capital A), "My Watchlist", "Bridge". **How to avoid:** put heading/body in module constants like the siblings (`NO_SCENARIO_RETURNS_HEADING`). The census is pinned at 36 exception rows; no row should be added.

### Pitfall 4: existing tests pin the defects this phase fixes
- `CsvValidationEnvelope.test.tsx` lines 563, 766, 876, 902 assert `(1 rows)`; they flip to `(1 row)` `[VERIFIED: grep]`. `(2 rows)` at line 150 stays.
- `ScenarioFooter.test.tsx` T_F8 asserts `expect(region.className).toContain("bottom-16");` and `md:bottom-0` `[VERIFIED: ScenarioFooter.test.tsx:243-244]`. A class pin is not a geometry gate; update it with the CSS choice and rely on the e2e for the real claim.
- `MobileNav.test.tsx`: the `NavItem`-shape test (action-or-href loop), "pure allocator: surfaces the href-less 'Add a strategy' action filler", the two "does NOT surface" tests, the `<button>` test, D-08 "every bottom-nav cell can shrink (link and button arms)" (`expect(cells.some((c) => c.tagName === "BUTTON")).toBe(true)`), the D-08 clipping regex `/^(My allocation|Risk|Scenario|Add a strategy|Profile)$/`.
- `Sidebar.test.tsx`: "allocator order ... directly above the Add a strategy CTA" uses `screen.getByRole("button", { name: "Add a strategy" })`; the whole `describe("Sidebar 'Add a strategy' action entry (CONTRIB-01)"`; the workspace-order test name.
- `DashboardChrome.test.tsx`: the `vi.mock(".../WizardClient")`, `hoisted.refresh`, and `describe("DashboardChrome — ContributionWizardOverlay host (CONTRIB-01)"` including MD-01 "closes the mobile drawer ... when contribute fires from inside it" (rewrite as the drawer-close test for the link).

### Pitfall 5: the `?add=` round trip drops the active tab
The locked href has no `tab`, so from `?tab=scenario` or `?tab=holdings` the user lands on Overview with the flow open (UI-SPEC OQ-1 accepts it). The Scenario composer unmounts; see OQ-1 for why the draft survives.

### Pitfall 6: PROOF-01 on a gate that passes at HEAD (COPY-04)
If the real 390 px measurement shows no overlap, the gate is green before any edit. The neuter must therefore be on the code under test. In the replica, changing the bar's outer `flex-wrap` to `flex-nowrap` produced an intersection at 320 px and squeezed the summary to ~100 px (wrapped, not intersecting) at 390 px, so the 390 arm must assert both "boxes do not intersect" and "summary is not wrapped to the squeezed width / not clipped (`scrollWidth <= clientWidth` on its group)", otherwise the neuter can pass vacuously.

### Pitfall 7: hygiene and CI-skip text
This file and the plans are tracked in a public repo: no home paths or username (rule 1). Do not write the CI-skip trailer tokens in any commit or PR text.

## Code Examples

### KpiStrip blank-slate branch (sketch)
```tsx
// KpiStrip.tsx — next to STALE_SUB
const BLANK_SLATE_SUB = "Add strategies to the scenario first.";
// props: blankSlate?: boolean  (default false)
const blankSlateActive = mode === "scenario" && blankSlate;
// in the panelCells map, before the existing value/pill logic:
//   value: blankSlateActive ? "—" : (drawdownImpossible ? "—" : primaryFormatted)
//   valueClassName: blankSlateActive ? valueColorClass(null, ...) : ...   // no tone
//   showDeltaPill: !blankSlateActive && (...)
//   sub: blankSlateActive ? BLANK_SLATE_SUB : sub
```
Existing contract to preserve `[VERIFIED: KpiStrip.tsx]`: `function warmupCopy(snapshotCount: number): string {\n  return \`Warming up — need ${30 - snapshotCount} more days of synced data.\`;\n}`, and `KpiStrip.warmup.test.tsx` Test B/C/D/N keep passing untouched (live mode and strategies-but->0 constituents are unchanged).

### Holdings arm 4 (copy the arm-3 markup exactly)
Existing arms `[VERIFIED: HoldingsTable.tsx `{sortedRows.length === 0 && !strategiesReadFailed && (`]`: `hasAnyStrategies ? (... "No strategies marked as own capital." ... "Go to Strategies →") : (... "No strategies yet." ... "Connect an exchange API key or upload a CSV to see your\n                  strategies here.")`. Insert `hasConnectedKeys ?` between them; thread the prop `HoldingsTabPanel -> HoldingsTable (props.hasConnectedKeys ?? false) -> StrategyRowsTable`, following `hasAnyStrategies` verbatim (`hasAnyStrategies={props.hasAnyStrategies ?? false}` in both hops). Link: `href="/profile?tab=exchanges"`, label "Manage exchanges →" `[VERIFIED: EmptyState.tsx:73-76 and ScenarioComposer.tsx `{hasConnectedKeys ? "Manage exchanges →" : "Connect Exchange →"}`]`. UI-SPEC supplies the strings.

### CSV envelope
`[VERIFIED: CsvValidationEnvelope.tsx:327]` `{list.some(isRealRow) ? \` (${list.filter(isRealRow).length} rows)\` : ""}` becomes
```tsx
{(() => { const n = list.filter(isRealRow).length; return n > 0 ? ` (${n} ${n === 1 ? "row" : "rows"})` : ""; })()}
```
(or hoist `n` above the JSX). Keep the `isRealRow` guard (166.1 WR-01). The headline already uses the idiom: `${realRowCount} ${realRowCount === 1 ? "row" : "rows"} failed validation`.

### Drawer close seam
```tsx
// Sidebar.tsx NavItemLink Link: onClick={() => onNavigate?.()}
// MobileSidebarDrawer.tsx: <Sidebar ... variant="drawer" onNavigate={onClose} />
```

## COPY-03 / COPY-04: measurement and fix selection

### What is known (replica, not the page)
A Tailwind v4 build of the real class strings from `DashboardChrome` (`flex-1 md:ml-[260px] overflow-y-auto pb-16 md:pb-0`), `ScenarioFooter` (`sticky bottom-16 md:bottom-0 z-10 min-h-[56px] flex flex-wrap ...`) and `MobileNav` (`fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-surface md:hidden`, cells `min-h-[44px] py-2 text-fixed-10 ... leading-tight`), rendered in Playwright Chromium, scrolled to mid-page `[ASSUMED for the real page; measured on the replica]`:

| viewport | nav height | bar bottom from viewport bottom | gap (nav top - bar bottom) |
|---|---|---|---|
| 320 | 64 | 128 | 64 |
| 390 / 500 / 735 / 767 | 51.5 | 128 | 76.5-77 |
| 768 (md) | hidden | 0 | n/a, `md:bottom-0` and `md:pb-0` |

The logged 2026-10-01 reading was 74 px; 128 - 74 = 54, consistent with a real one-line nav height of ~54 px (replica fonts give 51.5). Chromium and WebKit (Playwright webkit 2370, 735 px only) agree that the bar sits 128 px up; Firefox failed to launch here, so its behaviour is unmeasured `[ASSUMED]`. The mechanism: the sticky inset is taken from the scroll container's **content box**, so `pb-16` (64) plus `bottom-16` (64) double-reserve, and the nav is shorter than 64 whenever no label wraps (at 320 px labels wrap to two lines and the nav is exactly 64). The CSS Positioned Layout spec text I could read says insets are "from the respective edges of the scrollport" and does not say whether padding is excluded `[CITED: drafts.csswg.org/css-position-3 section 3.4]`, so the engine behaviour is empirical, not specified.

### The real measurement (Wave 0, before any edit; UI-SPEC LOCKED fields)
At 500, 735 and 390 px on `/allocations?tab=scenario` with a composed scenario, `#main-content` scrolled to a mid position while the bar is stuck (not at `scrollHeight`; V640's existing step scrolls to the end, where the bar docks and proves nothing): record viewport height, footer bottom edge, nav top edge and height, `main`'s computed `padding-bottom`, and the computed `padding-bottom` of every ancestor between the footer and `main`. Anti-vacuity: assert `main.scrollHeight - main.clientHeight` is well above the scroll position used, so the bar really is stuck.

### Decision table (choose after the measurement)
| Candidate | Change | Reach | Replica result |
|---|---|---|---|
| F1 | `ScenarioFooter` `bottom-0` (drop `bottom-16`/`md:bottom-0`), `MobileNav` root `min-h-16` plus inner flex `h-full` so the nav is never shorter than the 64 px `main` reserves | Shared nav (every role, every route) and its D-08 comments; T_F8 pin | Gap 0 at 320-767 px (Chromium; WebKit at 735) |
| F2 | `ScenarioFooter` `bottom-0` only | Footer only | Residual gap = 64 - nav height (~12 px at one-line nav): fails "flush" |
| F3 | Replace `main`'s `pb-16` with an in-flow `h-16 md:hidden` spacer, keep `bottom-16` | `DashboardChrome` both layouts (all routes); removes the engine dependence on padding-in-sticky; nav must still be 64 | Not run |
| F4 | CSS variable written by `MobileNav` (ResizeObserver) read by the footer | Over-engineered, JS in a layout path | Not run |

Recommendation: F1, subject to the real measurement. Use `min-h-16` not `h-16`, so a third wrapped line grows the nav rather than clipping a label (then the gate shows a negative gap, which is honest). If the real measurement contradicts the double-count hypothesis (for example the gap is not 128 - navH), stop and re-derive from the recorded ancestor paddings; do not apply F1.

### COPY-04
Replica at HEAD, three-item summary: at 390 the summary spans x 32-306, y 637-656 and Reset starts at y 664 (second row), no intersection; 320 likewise; 735 shares one row with Reset starting at x 489 beyond the summary's 394. Expected outcome: record the real reading, pin it, no CSS change. The existing N-FOOT narrow e2e only sees "No material change yet." because its allocator has no book. A three-item summary needs a seeded book plus a strategy: `seedAllocatorBook({ allocatorUserId })` is already imported in `e2e/layout-narrow.spec.ts`. The number of non-muted deltas depends on the seed, so the arm asserts geometry against whatever items render and carries an anti-vacuity check `[summary item spans >= 3]` (the items are the `whitespace-nowrap` spans); if the seed cannot reach three, report that rather than faking the text in the DOM.

### e2e harness and commands (real measurement, before and after)
The seeded specs run on the local-stack lane. From the worktree (needs `npm ci` first; the worktree has no `node_modules`):
```bash
bash scripts/local-stack/run.sh --check-currency
bash scripts/local-stack/run.sh up                 # Docker + Supabase CLI stack, writes scripts/local-stack/.stack-env
bash scripts/local-stack/run.sh --assert-local-handoff scripts/local-stack/.stack-env
# export NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY and the
# TEST_SUPABASE_URL / TEST_SUPABASE_ANON_KEY / TEST_SUPABASE_SERVICE_ROLE_KEY aliases from API_URL / ANON_KEY /
# SERVICE_ROLE_KEY in .stack-env, exactly as the "Lane handoff" step in .github/workflows/ci.yml does
SEED_CONFIRM_STAGING=true npx tsx scripts/seed-demo-data.ts
npm run build && npm run start &                   # port 3000
npx playwright test e2e/layout-narrow.spec.ts -g "COPY-03|N-FOOT" --reporter=list
npx playwright test e2e/allocations-add.spec.ts e2e/wizard-resume.spec.ts --reporter=list
bash scripts/local-stack/run.sh down               # then confirm docker ps is empty
```
A spec runs only with `TEST_SUPABASE_URL` and `TEST_SUPABASE_SERVICE_ROLE_KEY` set (`HAS_SEED_ENV`), otherwise it skips, and a skip is not a green. The `e2e-seeded` job in `.github/workflows/ci.yml` lists `e2e/layout-narrow.spec.ts` and `e2e/wizard-resume.spec.ts` and the allocations-add spec, so adding arms to those files needs no CI list edit; a new spec file would need the list entry too (FLOW-01 two-place rule). **Not run by this research:** the lane (Docker daemon is up, Supabase CLI 2.84.2 present) was not booted, because `npm ci` + `npm run build` + image pulls were out of proportion for a research pass. A faster, non-gating cross-check is the replica harness described above (Tailwind compile via `@tailwindcss/postcss` against an HTML copy of the real class strings, Playwright reading `getBoundingClientRect`). It is evidence, never a PROOF-01 gate.

## OQ-1 and the second click

1. **Draft survives the tab change** `[VERIFIED]`. `AllocationsTabs` conditionally mounts the scenario panel (`{activeTab === "scenario" && <ScenarioComposer/>}` per the H-0058 test header), so the Link-driven tab change unmounts the composer; `useCrossTabStorage` flushes pending state on unmount (`[VERIFIED: src/lib/storage/cross-tab.ts:488-507]` `return () => {\n      if (hasWindow()) {\n        window.removeEventListener("beforeunload", flush);\n        window.removeEventListener("pagehide", flush);\n      }\n      flush();\n    };`), with the debounce at 150 ms (`debounceMs: 150` in `useScenarioState.ts`). `AllocationsTabs.scenario-state-preservation.test.tsx` (real composer, real hook, unmount then remount) passed green this session, 17/17 together with `AllocationsTabs.add-param.test.tsx`. The holdings fingerprint is unchanged by the RSC refetch, so no mismatch banner is expected. The plan still records the browser reading: add a strategy on Scenario, click the nav entry, close the flow, return to Scenario, see the draft.
2. **Second click reopens** `[ASSUMED]` (mechanism source-verified, behaviour not browser-verified). The effect is `[VERIFIED: AllocationsTabs.tsx:617-626]` `const raw = searchParams.get("add");\n    if (raw === null) return;` ... `setAddFlow({ open: true, deepLink: raw === "" ? null : { raw } });` followed by `window.history.replaceState(null, "", qs ? \`${pathname}?${qs}\` : pathname);`. Next patches `replaceState` so the router's canonical URL follows it `[VERIFIED: node_modules/next/dist/client/components/app-router.js:271-312 (next 16.4.2)]` `(0, _navigator.restore)(new URL(url ?? href, href), appHistoryState);`. After the strip the router believes it is on `/allocations`, so a click on `/allocations?add=` is a different URL, `useSearchParams` changes, and the effect re-fires. The page is `force-dynamic`, so each click refetches the RSC payload (cost, not correctness). **Prescribed browser step** in `e2e/allocations-add.spec.ts`: click the nav entry, assert the dialog, close it, click again, assert the dialog reopens, and assert `add` is absent from the URL after each open. **If it fails:** the fallback is an `onClick` on the nav `Link` that, when `pathname === "/allocations"`, calls `event.preventDefault()` and dispatches the open directly; that needs a founder check against the ruling's "is a LINK" wording first, as UI-SPEC says.

## Every opener of `ContributionWizardOverlay` (UPKP-01 decision input)

| Mount | File | Opened by | Survives UPKP-01 |
|---|---|---|---|
| Chrome host (`contributionOverlay`) | `src/components/layout/DashboardChrome.tsx` | only `onNavAction` -> `openContribute` | **dead**: remove host, `contributeOpen` state, `openContribute`, the import, `useRouter`/`router` (used only in this overlay's `onSuccess`: `router.refresh()`), and the five `onNavAction={openContribute}` props |
| Empty-state mount + main-body mount | `ScenarioComposer.tsx` (two `<ContributionWizardOverlay`) | Browse drawer `onAddOwn` (`browse-connect-own` "Connect a key" under the "Add your own track record" heading, and `browse-contribute-own` "Can't find it? Add your own") | alive |
| Strategies list | `src/app/(dashboard)/strategies/StrategiesSection.tsx` | "Finish setup" | alive |
| Strategies empty state | `src/app/(dashboard)/strategies/StrategiesEmptyState.tsx` | its "Add a strategy" button (`setWizardOpen`) | alive (its label is a separate string; not in scope) |

Nothing else dispatches `add-strategy` `[VERIFIED: grep over src/ e2e/ scripts/ - only Sidebar.tsx:171 and :310 produce it]`. Remove: `NavAction`, `NavActionItem` (keep `NavItem` as the link type), the `item.action` arm of `NavItemLink` and `MobileNav`, the `key={item.href ?? item.action}` fallback, `onNavAction` on `Sidebar` / `MobileNav` / `MobileSidebarDrawer`, and the `Phase 110 CONTRIB-01` comments. Coverage thresholds are read from `vitest.config.ts` by symbol, never restated (a deletion removes covered and uncovered branches together; check the gate when the suite runs). Comment-only references to fix: `StrategiesEmptyState.tsx` header ("ContributionWizardOverlay hosted at the DashboardChrome level"), `StrategyBrowseDrawer` and `wizard-draft/route.ts` mention only the overlay, not the chrome host.

`e2e/wizard-resume.spec.ts` (header lines 12-16 and the click at lines 120-127) reaches the overlay through `.getByRole("navigation", { name: "Primary", exact: true }).getByRole("button", { name: "Add a Strategy" })`. Its header says it drives the OVERLAY and that asserting `/strategies/new/wizard` "would report green against the untouched bug", so **do not** switch it to the route. Re-route through the composer's Browse drawer, which mounts the same `ContributionWizardOverlay` (dialog `aria-label="Add a strategy"` `[VERIFIED: ContributionWizardOverlay.tsx:228]`): `page.goto("/allocations?tab=scenario")`, click the "Browse strategies" button (the empty-state front door for a no-book seeded allocator, the same opening as `openComposedScenario`), wait for `[role="dialog"][aria-label="Browse strategies"]`, click `getByTestId("browse-connect-own")` (button text "Connect a key"), then the existing `getByRole("dialog", { name: "Add a strategy" })` and everything after it is unchanged. Update the header and the inline comment; keep both route spies.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Nav "Add a strategy" opens the manager wizard overlay from the chrome | Nav "Add allocation" links to `/allocations?add=` and opens the allocator flow | This phase (founder 2026-12-14) | Chrome overlay host and action plumbing go dead |
| `history.replaceState` invisible to the router | Next patches `pushState`/`replaceState` and syncs `usePathname`/`useSearchParams` | Next 14+ (documented) | The `?add=` strip is router-visible, so a re-click is a new URL |

**Deprecated/outdated:** the CONTRIB-01 chrome-host contract (Phase 110) after this phase.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | COPY-03 root cause is the `pb-16` + `bottom-16` double count plus a nav shorter than 64 px; replica gives ~77 px vs logged 74 px | COPY-03 | A wrong fix (F1 would overshoot and hide the bar behind the nav if the real cause is different). Mitigated by the Wave-0 real measurement and the "stop and re-derive" rule |
| A2 | Firefox applies the same content-box sticky inset as Chromium/WebKit | COPY-03 | Bar misplaced in Firefox only; e2e is Chromium-only. Firefox failed to launch in this sandbox |
| A3 | The 21 composer tests are fixed by supplying a constituent (`perKeyBook` / `addStrategy`) | Pitfall 2 | More edits than budgeted; fallback is the prop seam |
| A4 | A second nav click reopens the flow after the strip | OQ-1 | Needs the `preventDefault`-open fallback and a founder wording check |
| A5 | COPY-04 is already satisfied at HEAD on the real page | COPY-04 | A CSS change is needed; the replica and the real fonts could differ (Geist Mono in app vs fallback mono in replica) |
| A6 | A real one-line mobile nav is ~54 px tall | COPY-03 | Only changes the expected gap number |
| A7 | Closing the drawer on every nav link click (not just this entry) is acceptable | Pitfall 1 | Modifier-click closes the drawer too; harmless but visible |

## Open Questions

1. **Does the real page reproduce ~74-77 px at 500/735 px?**
   - Known: replica and the 2026-10-01 log agree within 3 px.
   - Unclear: ancestor paddings between the footer and `main`, real nav height, WebKit/Firefox on the real page.
   - Recommendation: Wave-0 measurement plan with the LOCKED fields before any CSS edit.
2. **Which COPY-01 factsheet seam (composer gate vs prop on the scenario-owned chart)?**
   - Recommendation: composer gate as UI-SPEC approved, with the fixture edits budgeted; switch to the prop seam only on a merge collision.
3. **Does the BTC Benchmark toggle hide on blank slate?** UI-SPEC says not rendered; it costs one more test (D-67), fixed with a constituent.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| node | everything | yes | 25.8.1 | — |
| `node_modules` in the worktree | tests, build | no (worktree has none) | — | `npm ci` in the worktree before any plan task. This research ran vitest and the replica through a temporary symlink to the main checkout's modules; the symlink is removed again, and `npm run build` through a symlink was not attempted |
| Docker daemon | local-stack lane for seeded e2e | yes (`docker ps` answered, empty) | Desktop 29.9.2 client | none for seeded geometry; replica harness is non-gating evidence |
| Supabase CLI | local-stack lane | yes | 2.84.2 | — |
| Playwright chromium | e2e | yes | 1.64.1 | — |
| Playwright webkit / firefox | cross-engine sticky check | webkit launched, firefox failed to launch | webkit 2370, firefox 1555 | WebKit cross-check only; both were downloaded by this research into the Playwright cache outside the repo and deleted again afterwards (only chromium remains) |

**Missing dependencies with no fallback:** none for the unit gates. The seeded e2e gates need `npm ci` and the lane.
**Missing dependencies with fallback:** worktree `node_modules`.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (unit/component, jsdom or node per file pragma); Playwright 1.64.1 (seeded geometry, local-stack lane) |
| Config file | `vitest.config.ts` (coverage thresholds are a ratchet; read them there), `playwright.config.ts` |
| Quick run command | `npx vitest run "<path>"` (one file, typically under 30 s) |
| Full suite command | `npx vitest run` and the seeded Playwright batch via the lane above |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| COPY-01 | `blankSlate` makes all four tiles "—" + `BLANK_SLATE_SUB`, no pill, no tone; outranks stale and warm-up; absent in live mode; strategies-but-<30 days keeps the warm-up line | unit | `npx vitest run "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx"` | Wave 0 (new; model: `KpiStrip.warmup.test.tsx`) |
| COPY-01 | Composer passes `blankSlate` true only with zero engine units (blank mode, forced blank), false in book mode via `perKeyBook`, with an added strategy, and all-excluded; factsheet slot shows the card and the chart mock is not called; toggle absent | component | `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx" -t "blank slate"` | Extend; 21 existing tests need fixture edits (Pitfall 2) |
| COPY-01 | Copy census stays green | unit | `npx vitest run src/__tests__/copy-census.test.ts` | exists |
| COPY-02 | Arm order: failed -> rows -> hasAnyStrategies -> connected key -> connect prompt (byte-identical) | component | `npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx" "src/app/(dashboard)/allocations/components/HoldingsTable.degraded-strategies-read.test.tsx"` | exists; add arm 4 |
| COPY-02 | One predicate across tabs: Strategies table on the Holdings tab follows the flag; Arm A (key) shows the new sentence, Arm B (disconnected) shows the connect sentence | integration | `npx vitest run "src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx"` | exists; extend the Holdings row. Its regexes `CONNECT_SENTENCE = /^Connect a read-only exchange API key/` and `CONNECT_LINK = /Connect Exchange/i` do not collide with the new copy `[VERIFIED: file]` |
| COPY-03 | `\|footer bottom - nav top\| <= 1` at 500, 735 and 390 while the bar is stuck | e2e (seeded) | `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-03"` | Wave 0 (new arm in existing spec) |
| COPY-03 | Class contract of the chosen CSS | unit | `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx" src/components/layout/MobileNav.test.tsx` | exists; update T_F8 and add a nav `min-h-16` pin if F1 |
| COPY-04 | Three-item summary box does not intersect Reset and is not clipped at 390 | e2e (seeded) | `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-04"` | Wave 0 (new arm; needs book seed) |
| COPY-05 | `(1 row)` / `(N rows)`; suffix only with real rows | unit | `npx vitest run "src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.test.tsx" "src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.producer-parity.test.tsx"` | exists; flip 4 lines |
| UPKP-01 | Both builders emit the link, label "Add allocation", href `/allocations?add=`, allocator-only; manager-only and bare admin do not get it; never `aria-current` | unit | `npx vitest run src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx` | exists; rewrite pins (Pitfall 4) |
| UPKP-01 | Drawer closes on activation while pathname is already `/allocations` | component | `npx vitest run src/components/layout/DashboardChrome.test.tsx src/components/layout/MobileSidebarDrawer.test.tsx` | exists; replace MD-01 |
| UPKP-01 | Nav click opens the flow from another route, second click reopens, draft survives, drawer path closes drawer and focus lands in the dialog | e2e (seeded) | `npx playwright test e2e/allocations-add.spec.ts` | Wave 0 (new arms) |
| UPKP-01 | Wizard still reachable and resumes via Browse drawer | e2e (seeded) | `npx playwright test e2e/wizard-resume.spec.ts` | exists; re-route |
| UPKP-01 | Draft preservation across the tab change | integration | `npx vitest run "src/app/(dashboard)/allocations/AllocationsTabs.scenario-state-preservation.test.tsx" "src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx"` | exists, green at HEAD |

### PROOF-01 neuter plan (one named arm each; backup, edit, run, `cp` back, `cmp`, run)
| Gate | Neuter | Expected first RED |
|---|---|---|
| KpiStrip blank slate | make `blankSlateActive` always false in `KpiStrip.tsx` | the blank-slate "all four tiles say Add strategies" arm |
| Composer predicate | change `isBlankSlate` to `false` | the composer arm asserting `blankSlate` true at zero engine units |
| Holdings arm 4 | ignore `hasConnectedKeys` in `StrategyRowsTable` | arm 4 "No strategies linked yet." |
| COPY-05 | restore `rows` literal in the suffix | `(1 row)` arm (the four flipped lines) |
| COPY-03 | restore `bottom-16` on `ScenarioFooter` (and drop the nav `min-h-16` if F1) | e2e "COPY-03 ... gap" arm at 500 and 735 (and 390) |
| COPY-04 | `flex-wrap` -> `flex-nowrap` on the bar root (replica: intersects at 320, squeezes the summary at 390) | e2e "COPY-04" non-intersection or not-clipped arm |
| UPKP-01 link | revert one builder to the old action item | Sidebar / MobileNav "link, not button" arm |
| Drawer close | remove `onNavigate={onClose}` | drawer-closes component arm |
| Second click | (browser) hold the strip but skip the second navigation | e2e reopen arm; if no honest neuter exists, say so in the SUMMARY |

### Sampling Rate
- **Per task commit:** the single touched test file(s) via `npx vitest run`.
- **Per wave merge:** all files in the table above plus `npx vitest run src/__tests__/copy-census.test.ts` and `npm run lint`.
- **Phase gate:** full `npx vitest run`, the seeded Playwright batch on the lane, `npm run lint` (includes `check-planning-hygiene`), typecheck, then `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `KpiStrip.blank-slate.test.tsx`
- [ ] Real-page COPY-03/04 measurement record (before) in a plan SUMMARY
- [ ] e2e arms in `layout-narrow.spec.ts` and `allocations-add.spec.ts`
- [ ] `npm ci` in the worktree

## Security Domain

`security_enforcement` is not set to false in `.planning/config.json`, so it applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no auth change) | — |
| V3 Session Management | no | — |
| V4 Access Control | yes | The entry stays inside `showsAllocatorWorkspace` in both builders (T-110-16); keep the manager-only, bare-admin and role-both pins. `/allocations` itself is role-gated server-side (`requireRolePage`) |
| V5 Input Validation | yes (small) | The `?add=` value is never trusted: the flow validates it as a uuid and resolves it against the allocator-gated browse list (`AllocationsTabs` comment, Research C8); the nav href carries an empty value |
| V6 Cryptography | no | — |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Role leak of an allocator-only nav item to a manager | Information disclosure | Keep emission inside the allocator branch; pins in `Sidebar.test.tsx` / `MobileNav.test.tsx` |
| Open redirect / URL-param injection through `?add=` | Tampering | The flow treats the raw value as untrusted (uuid check, allocator-gated list); the nav passes an empty value; no write without a press (ROUTE-06) |
| Keyboard trap from an open drawer behind a modal | Denial of service (a11y) | Close the drawer on activation (Pitfall 1) |

## Seams and tools not run

The gsd seam steps (`init.phase-op`, `graphify`, `research-plan` / `classify-confidence` / `research-store`) were not run in this pass; no external library question arose (everything was answered from this repo and the Next docs shipped in `node_modules`), and Context7 needed authentication. Claim tags are therefore set by hand: `[VERIFIED]` only where a file or tool output was read this session, `[CITED]` for the shipped Next docs and the CSS spec page, `[ASSUMED]` otherwise.

## TODOS.md and ship bookkeeping (delete in the ship PR, name in the CHANGELOG)

No test, script, e2e spec, CI file or current doc cites any of the five ids `[VERIFIED: grep over the whole repo excluding node_modules and .git; hits only in TODOS.md, CHANGELOG.md (historical entries, leave), REQUIREMENTS.md, ROADMAP.md and archived or finished .planning phase files]`. Nothing needs repointing, and `src/` has no reader that keeps an entry alive.

| Id | Shape in `TODOS.md` | Delete |
|---|---|---|
| `[198-FD3-SIDEBAR-ADD-A-STRATEGY]` | one bullet line | the line |
| `[170.1-SC5-SCENARIO-NARROW-DEFECTS]` | one bullet line, items (1) and (4) open | the line (REQUIREMENTS COPY-05: "Once COPY-04 and COPY-05 both close, the entry is deleted") |
| `` `[169.1-UAT-SCENARIO-COMMIT-BAR-GAP]` `` | a 7-line bullet block under the 164.x entries | the whole block, to the next blank line |
| `[167.1.2.2-SCENARIO-BLANK-SLATE-COPY]` | one bullet inside `## Phase 167.1.2.2 (DERIVECRON) — routed items`, which holds other entries | the bullet only; keep the section |
| `### 170.4-STRATEGIES-TABLE-CONNECT-COPY` | a `###` entry that is the **only** entry under `## Phase 170.4 (ALLOCHOLDINGS) — routed review items` | the entry and its `##` heading |

Delete by marker with a byte backup and `cmp`, the 221-05 precedent. CHANGELOG: follow the repo mechanism (enumerate commits, group by theme, one unified `## [X.Y.Z.B]` entry written in the same commit as the VERSION/package.json bump, cross-check every commit maps to a bullet); name the five ids under the right headings (`### Fixed`, `### Changed`, `### Removed` for the action plumbing, `### Tests`). Record the COPY-03/04 before and after readings and the OQ-1 reading under `### Notes`. No AI-attribution trailers; no CI-skip token anywhere in the commit or PR body.

## Sources

### Primary (HIGH confidence, read this session)
- `src/components/layout/Sidebar.tsx`, `MobileNav.tsx`, `MobileSidebarDrawer.tsx`, `DashboardChrome.tsx` and their tests - nav builders, action plumbing, drawer close effect, `pb-16`.
- `src/app/(dashboard)/allocations/components/KpiStrip.tsx`, `ScenarioFooter.tsx`, `HoldingsTable.tsx`, `ScenarioComposer.tsx` (named symbols), `MonteCarloSection.tsx` (sibling copy), `src/app/(dashboard)/allocations/AllocationsTabs.tsx`, `HoldingsTabPanel.tsx`, `hooks/useScenarioState.ts`, `src/lib/storage/cross-tab.ts`.
- `src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx` and test, `src/__tests__/copy-census.test.ts`, `scripts/copy-census/policy.ts` and `scan.ts` (probed with `scanSource`).
- `e2e/wizard-resume.spec.ts`, `e2e/layout-narrow.spec.ts`, `e2e/allocations-add.spec.ts`, `.github/workflows/ci.yml` (`e2e-seeded`), `scripts/local-stack/run.sh` header.
- Experiments: vitest runs of `copy-census`, the composer and tabs suites on a patched-then-restored composer copy; Tailwind-compiled replica measured in Playwright Chromium and WebKit.

### Secondary (MEDIUM confidence)
- `node_modules/next/dist/docs/01-app/02-guides/single-page-applications.md` and `03-api-reference/02-components/link.md` (Next 16.4.2 docs, main checkout): `replaceState` integration, `Link` scroll behaviour.
- `node_modules/next/dist/client/components/app-router.js` (16.4.2), lines 271-312.

### Tertiary (LOW confidence)
- drafts.csswg.org/css-position-3 section 3.4 (insets "from the respective edges of the scrollport"; padding handling not stated in the part read).
- A web search on sticky-in-padded-scroller engine differences returned only old, mixed bug reports; not relied on.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - no new package; versions from the lockfile.
- Architecture / code sites: HIGH - every file opened, pins enumerated by grep and by running suites.
- COPY-03 cause: MEDIUM - replica-consistent with the logged number, not yet read off the real page.
- OQ-1 second click: MEDIUM-LOW - mechanism in source, behaviour unverified in a browser.
- Pitfalls: HIGH for test pins and census (executed), MEDIUM for cross-engine CSS.

**Research date:** 2026-12-14
**Valid until:** 2026-12-28 (the composer and the nav files are edited by parallel phases; re-resolve symbols at plan time)
