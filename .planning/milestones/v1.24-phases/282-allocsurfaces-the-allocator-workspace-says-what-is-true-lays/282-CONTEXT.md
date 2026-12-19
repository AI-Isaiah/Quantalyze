# Phase 282: ALLOCSURFACES — the allocator workspace says what is true, lays out cleanly at narrow widths, and its Add a Strategy entry does what the founder rules - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

The allocator's Scenario and Holdings surfaces show honest empty states (COPY-01, COPY-02). The Scenario commit bars sit cleanly at the measured narrow widths of 500, 735 and 390 px (COPY-03, COPY-04). The CSV envelope summary pluralises correctly (COPY-05). The allocator's sidebar and mobile-nav "Add a strategy" entry follows the founder's ruling below (UPKP-01). COPY-04 and COPY-05 together close the `TODOS.md` entry `[170.1-SC5-SCENARIO-NARROW-DEFECTS]`. The phase also closes `[167.1.2.2-SCENARIO-BLANK-SLATE-COPY]`, `170.4-STRATEGIES-TABLE-CONNECT-COPY`, `[169.1-UAT-SCENARIO-COMMIT-BAR-GAP]` and `[198-FD3-SIDEBAR-ADD-A-STRATEGY]`. Every entry it closes is deleted from `TODOS.md` in the ship PR and named in the CHANGELOG.

</domain>

<decisions>
## Implementation Decisions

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

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `AddAllocationFlow` (`src/app/(dashboard)/allocations/components/AddAllocationFlow.tsx`) and the `?add=` effect in `AllocationsTabs.tsx`: an empty value opens the flow, and the param is stripped from the URL.
- The sibling-panel blank-scenario copy constants in `MonteCarloSection.tsx`, `StressVarSection.tsx` and `ScenarioBenchmarkSection.tsx`.
- The `hasConnectedKeys` predicate, used by `AllocationDashboardV2.tsx`, `HoldingsTabPanel.tsx`, `EmptyState.tsx` and `lib/history-gate.ts`.

### Established Patterns
- Nav items are built in `src/components/layout/Sidebar.tsx`: `buildNavSections` for the desktop and drawer, and the mobile primary/filler builder with a cap of 5 or fewer. An item is either `href` or `action`. Allocator-only items live inside `showsAllocatorWorkspace` (role-leak pin T-110-16).
- `DashboardChrome.tsx` hosts `ContributionWizardOverlay` and wires `onNavAction`. `MobileNav.tsx` and `MobileSidebarDrawer.tsx` forward the action.

### Integration Points
- `KpiStrip.tsx` `warmupCopy`, the ScenarioComposer blend tiles, the embedded scenario factsheet, `HoldingsTable.tsx`, `ScenarioFooter.tsx`, the composer's sticky commit bar, `CsvValidationEnvelope.tsx`, and `e2e/wizard-resume.spec.ts`.

</code_context>

<specifics>
## Specific Ideas

- The founder ruling on UPKP-01 is recorded verbatim above: Q1 = A (link to `/allocations?add=`, opening the add-allocation flow), Q2 = rename to "Add allocation".
- Read DESIGN.md before any visual change. PROOF-01 (V-2) applies to every gate.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
