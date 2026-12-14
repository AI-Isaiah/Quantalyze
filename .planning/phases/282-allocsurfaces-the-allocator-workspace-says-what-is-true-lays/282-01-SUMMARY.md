---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 01
subsystem: ui
tags: [nav, sidebar, mobile-nav, drawer, react, vitest, a11y]
status: complete

requires:
  - phase: 282-allocsurfaces
    provides: CONTEXT UPKP-01 founder ruling (2026-12-14, Q1 = A, Q2)
provides:
  - allocator nav entry "Add allocation" is a link to /allocations?add= in both builders (desktop rail, drawer Sidebar, bottom nav)
  - optional Sidebar/NavItemLink onNavigate seam; the drawer passes onClose so a same-pathname link closes it
  - dead client-action nav path and the DashboardChrome wizard overlay host removed
affects: [282-06, 282-07, e2e/wizard-resume.spec.ts]

actuals:
  tokens: 12700   # chars/4 over `git diff <base> HEAD` (50897 chars), single-repo
  tasks: 3
  commits: 3
plan_head_before: 9066b397d90de34ea8e7e96dac5f6fa0ecbe6e4a
plan_head_after: 49a746bd2c99dc1e0a853a0985d5f57973f1c9e3

tech-stack:
  added: []
  patterns:
    - "nav items are links only; one NavItem type"
    - "drawer closes on any link activation through an onNavigate callback, never preventDefault"

key-files:
  created: []
  modified:
    - src/components/layout/Sidebar.tsx
    - src/components/layout/MobileNav.tsx
    - src/components/layout/MobileSidebarDrawer.tsx
    - src/components/layout/DashboardChrome.tsx
    - src/components/layout/Sidebar.test.tsx
    - src/components/layout/MobileNav.test.tsx
    - src/components/layout/DashboardChrome.test.tsx
    - src/app/(dashboard)/strategies/StrategiesEmptyState.tsx
    - src/app/(dashboard)/strategies/StrategiesSection.tsx

key-decisions:
  - "Chrome host removed, not repointed: nothing but the two builder pushes dispatched the nav client action (grep re-run before deletion, below), so DashboardChrome hosts no overlay and the whole action path is gone."
  - "Drawer close is an optional onNavigate prop on Sidebar/NavItemLink wired to the drawer's onClose, replacing the MD-01 behaviour the action path gave."

requirements-completed: [UPKP-01]
---

# Phase 282 Plan 01: UPKP-01 "Add allocation" nav link Summary

**The allocator's sidebar, drawer and bottom-nav "add" entry is now an "Add allocation" link to `/allocations?add=` (allocator-only, never active), and the dead client-action nav path plus the chrome-level wizard overlay are gone.**

## Accomplishments

- Task 1 (tracer): both builders emit `{ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon }` inside the allocator branch only; sidebar, mobile-nav and chrome tests rewritten (84f19c8c0).
- Task 2: removed `NavAction`, `NavActionItem`, the button arms, the `onNavAction` props and the `DashboardChrome` overlay host/state/router; added `onNavigate` and wired `onNavigate={onClose}` in the drawer; the MD-01 test became two drawer-close arms (f3286c9e1).
- Task 3: the two stale comments in `StrategiesEmptyState.tsx` / `StrategiesSection.tsx` that claimed a chrome-level host were rewritten (comments only); PROOF-01 neuters A, B, C run; wider suites and lint green (49a746bd2).

## Verification

- `npx vitest run src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/DashboardChrome.test.tsx "src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx"`: Test Files 4 passed, Tests 150 passed (Task 1 state).
- Task 2 command (`DashboardChrome`, `Sidebar`, `MobileNav`, `MobileSidebarDrawer` tests): Test Files 4 passed (4), Tests 144 passed (144).
- Task 3 wider run (17 files incl. `src/components/layout`, copy-census, trim-removed-surfaces, StrategiesSection, page.merged): Test Files 17 passed (17), Tests 391 passed (391).
- `npx tsc --noEmit`: no output, clean.
- `npm run lint`: 0 errors; 4 pre-existing warnings in unrelated files (`MetricsColumn.tsx`, `composite-read-path.ts`, `queries.stale-analytics-detail.test.ts`); planning-hygiene, route and domain checks OK.
- Acceptance greps: `NavAction|onNavAction|"add-strategy"` across the four layout sources = 0; `ContributionWizardOverlay` in `DashboardChrome.tsx` = 0; `onNavigate={onClose}` = 1; `onNavigate` in `Sidebar.tsx` = 7; `WizardClient` in `DashboardChrome.test.tsx` = 0; `DashboardChrome level` / `inside DashboardChrome` in the two strategies files = 0; `ContributionWizardOverlay` still mounted by `ScenarioComposer.tsx`, `StrategiesSection.tsx`, `StrategiesEmptyState.tsx`.
- `git diff 9066b397d -- StrategiesEmptyState.tsx StrategiesSection.tsx` changes only comment lines (8 insertions, 14 deletions, all within `/** */` blocks).
- Dispatch grep re-run before deleting (`grep -rn -a "onNavAction\|add-strategy" src e2e`, with the `data-testid="add-strategy"` compare-page test ids filtered out): no hit outside `src/components/layout/`; inside it only the builders, `Sidebar`, `MobileNav`, `MobileSidebarDrawer`, `DashboardChrome` and their tests. Nothing else dispatched the action. `e2e/wizard-resume.spec.ts` matches the broader "Add a strategy" text pattern and is owned by plans 282-06/07 (not edited here).

## PROOF-01 records

Pre-fix RED lines (before the production edit):

- Task 1, on the untouched `Sidebar.tsx` (first arm, `red1.txt`, 13 failures, `Test Files 3 failed | 1 passed (4)`, `Tests 13 failed | 141 passed (154)`):
  `FAIL |jsdom| src/components/layout/Sidebar.test.tsx > Sidebar 'Add allocation' link entry (UPKP-01) > renders 'Add allocation' as a link to /allocations?add= in the allocator workspace`
  `TestingLibraryElementError: Unable to find an accessible element with the role "link" and name "Add allocation"`
- Task 1 GREEN: `Test Files 4 passed (4)` / `Tests 150 passed (150)`; `npx tsc --noEmit` clean.
- Task 2, drawer arm on the Task 1 code (before the `onNavigate` seam; `Test Files 1 failed | 3 passed (4)`, `Tests 2 failed | 152 passed (154)`):
  `FAIL |jsdom| src/components/layout/DashboardChrome.test.tsx > DashboardChrome — a drawer link closes the drawer (UPKP-01, replaces MD-01) > closes the drawer when 'Add allocation' is activated while the pathname is already /allocations`
  `AssertionError: expected <div …(5)>…(2)</div> to be null` (received the `role="dialog" aria-label="Main navigation"` drawer)
  The second arm (`closes the drawer when another nav link ('Compare') is activated`) failed the same way.
- Task 2 GREEN: `Test Files 4 passed (4)` / `Tests 144 passed (144)`.
  (The drawer describe was committed with Task 2, not Task 1, so the Task 1 commit is green on its own; the RED above was observed against the Task 1 code with the describe present.)

Neuter A (link arm). Backup: `cp src/components/layout/Sidebar.tsx $SP/bak/Sidebar.tsx`.
- Edit: in `buildNavSections`, the "Add allocation" item's `href: "/allocations?add="` changed to `href: "/allocations"`.
- Command: `npx vitest run src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/DashboardChrome.test.tsx "src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx"`
- RED: `Test Files 2 failed | 2 passed (4)`, `Tests 3 failed | 151 passed (154)`; first line:
  `FAIL |jsdom| src/components/layout/Sidebar.test.tsx > Sidebar 'Add allocation' link entry (UPKP-01) > renders 'Add allocation' as a link to /allocations?add= in the allocator workspace`
  `Expected the element to have attribute: href="/allocations?add=" / Received: href="/allocations"`. The other two failing arms were `... > never carries aria-current, even on /allocations where 'My allocation' does` and the DashboardChrome desktop-rail link arm (the neutered href made the entry the active page).
- Restore: `cp $SP/bak/Sidebar.tsx src/components/layout/Sidebar.tsx; cmp $SP/bak/Sidebar.tsx src/components/layout/Sidebar.tsx` printed `CMP_A_OK` (cmp silent, byte-equal).
- GREEN: `Test Files 4 passed (4)`, `Tests 154 passed (154)` (the Task-1 command now also includes the later suites at that point).

Neuter B (role leak).
- Edit: removed the `fillers.push({ label: "Add allocation", ... })` line from the `if (showsAllocatorWorkspace)` branch of `buildPrimaryMobileNav` and pushed it unconditionally just before the "Reserve one slot for Profile" step.
- Same command as A.
- RED: `Test Files` with failures in `MobileNav.test.tsx`; first lines:
  `× bare is_admin: only Profile — is_admin is an ops-overlay, not a workspace persona (Phase 109)`
  `× no roles: only the always-present Profile item`
  `× manager-only: does NOT surface 'Add allocation'`
  `× bare is_admin: does NOT surface 'Add allocation'`
  (`Failed Tests 7`.)
- Restore: `cp` back and `cmp` printed `CMP_B_OK`.
- GREEN: `Test Files 4 passed (4)`, `Tests 154 passed (154)`.

Neuter C (drawer close). Backup: `cp src/components/layout/MobileSidebarDrawer.tsx $SP/bak/MobileSidebarDrawer.tsx`.
- Edit: deleted the `onNavigate={onClose}` line.
- Command: `npx vitest run src/components/layout/DashboardChrome.test.tsx src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/MobileSidebarDrawer.test.tsx`
- RED: `Test Files 1 failed | 3 passed (4)`, `Tests 2 failed | 142 passed (144)`; first line:
  `× closes the drawer when 'Add allocation' is activated while the pathname is already /allocations` (`FAIL |jsdom| src/components/layout/DashboardChrome.test.tsx > DashboardChrome — a drawer link closes the drawer (UPKP-01, replaces MD-01) > ...`), plus the `Compare` arm.
- Restore: `cp` back and `cmp` printed `CMP_C_OK`.
- GREEN: `Test Files 4 passed (4)`, `Tests 144 passed (144)`; `git status` clean for both files afterwards.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Split the drawer describe across the Task 1/Task 2 commits**
- **Found during:** Task 1 verify.
- **Issue:** the plan authors the two drawer-close arms in Task 2 but I had written them alongside Task 1's DashboardChrome tests; with them present, Task 1's verify (all four files green) could not pass before the Task 2 seam existed.
- **Fix:** held the drawer describe out of the Task 1 commit (RED observed against the Task 1 code first), restored it byte-identically in Task 2.
- **Files modified:** `src/components/layout/DashboardChrome.test.tsx`.
- **Commits:** 84f19c8c0, f3286c9e1.

**2. [Rule 1 - Cleanup of own change] Removed unused test imports**
- `fireEvent` (Sidebar.test.tsx) and `afterEach` (DashboardChrome.test.tsx) became unused once their tests were deleted; removed so lint stays clean.

**3. [Plan note] `npm ci` skipped** per the orchestrator: satisfied by the orchestrator's install at the same lockfile (node_modules is a symlink to the phase worktree's install).

**4. [Plan note] No `next/link` mock needed.** Clicking the real `Link` in jsdom does not throw; it only logs `Not implemented: navigation to another Document` to stderr. The ForQuantsCtas anchor-stub fallback was therefore not adopted.

## Known Stubs

None.

## Threat Flags

None. The new link crosses no new trust boundary beyond the plan's T-282-01..03; T-282-01 (role leak) and T-282-02 (drawer Tab trap) are the arms proven by neuters B and C.

## Self-Check: PASSED

- Files FOUND: all nine `files_modified` paths; commits 84f19c8c0, f3286c9e1, 49a746bd2 are ancestors of HEAD.
