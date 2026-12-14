---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 06
subsystem: testing
tags: [playwright, e2e, nav, mobile-drawer, local-stack, upkp-01]
status: complete

requires:
  - phase: 282-allocsurfaces
    provides: 282-01 founder-ruled nav link to /allocations?add= and the drawer's onNavigate close (unit layer)
provides:
  - four UPKP-01 browser arms in e2e/allocations-add.spec.ts (desktop, reopen, drawer at /allocations, bottom nav), each proven able to fail
  - the OQ-1 reading: a second activation on /allocations reopens the flow on a fresh production build (no checkpoint needed)
affects: [282-07]

actuals:
  tokens: 1640   # chars/4 over `git diff <base> HEAD` (6561 chars), single-repo
  tasks: 3
  commits: 2
plan_head_before: 81e1af63ee67a54e58e00b29ec51e693a8eae1e4
plan_head_after: 3576ff3ef1d6a50eb1950554bbf4886722150d06

tech-stack:
  added: []
  patterns:
    - "nav entries are driven by role + exact accessible name, scoped to the Primary / Primary mobile landmark or the Main navigation drawer"
    - "a focus-containment arm polls for focus inside the flow, then presses Tab four times and re-asserts after each press"

key-files:
  created: []
  modified:
    - e2e/allocations-add.spec.ts

key-decisions:
  - "No source change: OQ-1 passed on a production build of the shipped tree, so the same-pathname click-interception fallback was neither needed nor implemented (it would have needed a founder wording check)."
  - "Neuter A also turns the drawer arm RED (the link no longer carries add=), which is correct; the plan names desktop and bottom nav as A's primary arms."

requirements-completed: [UPKP-01]

coverage:
  - id: D1
    description: "From /strategies the desktop sidebar 'Add allocation' link lands on /allocations with the allocator's flow open at 'Step 1 of 2 · Strategy', no 'Add a strategy' wizard dialog, no add= in the URL"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/allocations-add.spec.ts#UPKP-01 desktop: from another route the sidebar link opens the flow at step 1"
        status: pass
    human_judgment: false
  - id: D2
    description: "After the flow is opened from the nav and closed, a second activation of the sidebar entry on /allocations reopens it (OQ-1)"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/allocations-add.spec.ts#UPKP-01 reopen: a second activation on /allocations reopens the flow"
        status: pass
    human_judgment: false
  - id: D3
    description: "At 390 px on /allocations the drawer's 'Add allocation' closes the drawer, opens the flow, focus is inside the flow, and four Tab presses keep it there (no armed drawer trap)"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/allocations-add.spec.ts#UPKP-01 drawer: at 390 px on /allocations the drawer closes and focus lands in the flow"
        status: pass
    human_judgment: false
  - id: D4
    description: "At 390 px the bottom nav's 'Add allocation' link opens the flow from /strategies"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/allocations-add.spec.ts#UPKP-01 bottom nav: at 390 px the bottom nav's link opens the flow from another route"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-14
---

# Phase 282 Plan 06: UPKP-01 browser arms Summary

**Four Playwright arms prove on a real production build that the founder-ruled nav link opens the allocator's add-allocation flow from another route, reopens it on a second click while already on /allocations, closes the mobile drawer with focus landing inside the flow, and works from the bottom nav; every arm went RED on a neutered, rebuilt app and GREEN after a byte-identical restore.**

## Performance

- **Duration:** about 25 min (lane boot, one build per neuter state, two Playwright runs per state)
- **Completed:** 2026-12-14T15:32:21Z
- **Tasks:** 3
- **Files modified:** 1 (`e2e/allocations-add.spec.ts`, +150 lines); no source file changed

## Accomplishments

- UPKP-01 desktop and reopen arms (Task 1, tracer) against a production build on the local-stack lane.
- UPKP-01 drawer and bottom-nav arms (Task 2); the two pre-existing Phase 198 tests pass unmodified.
- PROOF-01 neuters A, B and C each turn their arms RED from a rebuilt server and GREEN after `cp` + `cmp`.
- Lane, server and env file torn down; the source tree is byte-identical to its start.

## Task Commits

1. **Task 1 (tracer): desktop and reopen arms** - `93b65ec28` (test)
2. **Task 2: drawer and bottom-nav arms** - `3576ff3ef` (test)
3. **Task 3: PROOF-01 neuters and lane teardown** - no file change (every neuter restored byte-identical; records below)

**Plan metadata:** this SUMMARY commit (docs).

## OQ-1 reading (second click on /allocations)

Command (production build of the tree at the time, `npm run start` on port 3000, lane env loaded from the mode-600 file, no value printed):

```
npx playwright test e2e/allocations-add.spec.ts -g "UPKP-01 (desktop|reopen)" --workers=1 --reporter=list
  ✓  1 [chromium] › e2e/allocations-add.spec.ts:173:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 desktop: from another route the sidebar link opens the flow at step 1 (1.8s)
  ✓  2 [chromium] › e2e/allocations-add.spec.ts:199:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 reopen: a second activation on /allocations reopens the flow (1.8s)

  2 passed (4.7s)
```

The reopen arm passed: after the first open, `AllocationsTabs` strips `add` with `replaceState`, so the second click is a new `/allocations?add=` URL and the `searchParams.get("add")` effect fires again. The conditional checkpoint was not triggered and the click-interception fallback was not implemented.

## Full spec run (Task 2 verify)

```
npx playwright test e2e/allocations-add.spec.ts --workers=1 --reporter=list
  ✓  1 ... › UPKP-01 desktop: from another route the sidebar link opens the flow at step 1 (1.8s)
  ✓  2 ... › UPKP-01 reopen: a second activation on /allocations reopens the flow (1.9s)
  ✓  3 ... › UPKP-01 drawer: at 390 px on /allocations the drawer closes and focus lands in the flow (1.1s)
  ✓  4 ... › UPKP-01 bottom nav: at 390 px the bottom nav's link opens the flow from another route (1.7s)
  ✓  5 ... › Phase 198 — /allocations?add= deep link (ROUTE-06, D-07) › a valid id opens step 2 pre-filled, add leaves the URL, axe is clean on both steps, and a reload does not reopen it (3.2s)
  ✓  6 ... › Phase 198 — /allocations?add= deep link (ROUTE-06, D-07) › a malformed id opens step 1 with the not-available notice, never an error page (1.3s)

  6 passed (11.8s)
```

`npx tsc --noEmit` exit 0. Acceptance greps: `UPKP-01` in the spec = 4 lines (>= 3), `name: "Add allocation", exact: true` = 2 (>= 2), `UPKP-01 drawer` = 1, `UPKP-01 bottom nav` = 1.

## PROOF-01 records

Backups of the three source files under the session scratchpad (`282-06-bak/`), restored with `cp`, verified with `cmp` (no output, exit 0). Never git checkout/restore/stash. After every neuter and every restore the server was stopped (by the pid this plan started), rebuilt with `npm run build` and started again before the run.

### Neuter A (the link reaches the flow) - `src/components/layout/Sidebar.tsx`

- **Edit:** both `href: "/allocations?add="` entries (the sidebar workspace item and the bottom-nav filler) changed to `href: "/allocations"`. `git diff -U0`: `-      href: "/allocations?add=",` / `+      href: "/allocations",` and the same for the `fillers.push({ label: "Add allocation", ...})` line.
- **Command:** `npx playwright test e2e/allocations-add.spec.ts --workers=1 --reporter=list`
- **RED (first lines naming the arms):**
  - `✘  1 [chromium] › e2e/allocations-add.spec.ts:173:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 desktop: from another route the sidebar link opens the flow at step 1 (16.3s)`
  - `✘  4 [chromium] › e2e/allocations-add.spec.ts:278:7 › UPKP-01 — ... › UPKP-01 bottom nav: at 390 px the bottom nav's link opens the flow from another route (15.9s)`
  - Failure text of both: `Error: expect(locator).toBeVisible() failed` / `Locator: getByRole('dialog', { name: 'Add allocation' })` / `Expected: visible` / `Timeout: 15000ms` / `Error: element(s) not found`
  - The same run also turned `UPKP-01 reopen` (2) and `UPKP-01 drawer` (3) RED, as they depend on the same link; the two Phase 198 tests (5, 6) stayed green. Totals: `4 failed`, `2 passed (1.2m)`.
- **Restore:** `cp` from backup, `cmp` printed nothing (`cmp=0`), `git status --short` empty, rebuild, restart.
- **GREEN:** `6 passed (12.7s)` (all four UPKP-01 arms and both Phase 198 tests).

### Neuter B (reopen) - `src/app/(dashboard)/allocations/AllocationsTabs.tsx`

- **Edit:** the `add` effect opens at most once per mount: added `const neuterOpenedOnce = useRef(false);` before the effect and, right after the `if (raw === null) return;` line, `if (neuterOpenedOnce.current) return;` and `neuterOpenedOnce.current = true;`.
- **Command:** same full-spec run.
- **RED:** `✘  2 [chromium] › e2e/allocations-add.spec.ts:199:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 reopen: a second activation on /allocations reopens the flow (16.8s)`; `Error: expect(locator).toBeVisible() failed` / `Locator: getByRole('dialog', { name: 'Add allocation' })` / `Expected: visible` / `Timeout: 15000ms` / `Error: element(s) not found`. The other five passed (the first open still works): `1 failed`, `5 passed (26.8s)`.
- **Restore:** `cp` from backup, `cmp` printed nothing (`cmp=0`), `git status --short` empty, rebuild, restart.
- **GREEN:** `6 passed (12.6s)`.

### Neuter C (drawer close) - `src/components/layout/MobileSidebarDrawer.tsx`

- **Edit:** deleted the line `onNavigate={onClose}` (line 194).
- **Command:** same full-spec run.
- **RED:** `✘  3 [chromium] › e2e/allocations-add.spec.ts:234:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 drawer: at 390 px on /allocations the drawer closes and focus lands in the flow (10.9s)`; `Error: expect(locator).toBeHidden() failed` / `Locator:  getByRole('dialog', { name: 'Main navigation' })` / `Expected: hidden` / `Received: visible` / `Timeout:  10000ms`, with the call log resolving to `<div role="dialog" aria-modal="true" id="mobile-sidebar-drawer" aria-label="Main navigation" class="fixed inset-0 z-40 md:hidden">`. The other five passed: `1 failed`, `5 passed (23.2s)`.
- **Restore:** `cp` from backup, `cmp` printed nothing (`cmp=0`), `git status --short` empty, rebuild, restart.
- **GREEN:** `6 passed (12.5s)`.

### Restored tree

`npx vitest run src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/DashboardChrome.test.tsx "src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx"`: `Test Files  4 passed (4)`, `Tests  155 passed (155)`. `git status --short` after the plan: empty, so no change to `Sidebar.tsx`, `MobileSidebarDrawer.tsx` or `AllocationsTabs.tsx`.

## Teardown

Server: the `npm run start` this plan started (listener pid 11303, npm pid 11283) was stopped by pid; `lsof -nP -iTCP:3000 -sTCP:LISTEN` then printed 0 lines. Lane: `bash scripts/local-stack/run.sh down` printed `[local-stack] down complete`. Assertion: `bash scripts/local-stack/run.sh --assert-teardown` printed `[local-stack] SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`. Counts of `quantalyze` containers, volumes and networks in `docker ps` / `docker volume ls` / `docker network ls`: 0, 0, 0. The env file (mode 600, outside the repo) and the build log were deleted. No env value was printed or written under the repo.

## Decisions Made

- No fallback implemented: OQ-1 passed, so the plan stayed spec-only (one file).
- Neuter B uses a once-per-mount ref, as the plan suggested; it leaves the first open working, so only the reopen arm goes RED, which is the arm's specific claim.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The build needs the CI placeholder env**
- **Found during:** Task 1 (lane procedure, build)
- **Issue:** as recorded by 282-05, `npm run build` needs `ADMIN_EMAIL`, `PLATFORM_NAME`, `PLATFORM_EMAIL` and `SHARE_TOKEN_SECRET` besides the six lane variables.
- **Fix:** passed the CI placeholders from a scratchpad loader (`lane6.sh`), never written to the repo.
- **Verification:** build exit 0 on every rebuild; each Playwright run came from the build of the files on disk at that moment.

**2. [Rule 1 - Bug, plan wording] Neuter A also reddens the reopen and drawer arms**
- **Found during:** Task 3
- **Issue:** the plan expects desktop and bottom nav RED under neuter A; reopen and drawer go RED as well because they too need the link to carry `add=`.
- **Fix:** none needed; recorded as the true reading. The arms each still have a neuter that isolates them (B for reopen, C for drawer).

---

**Total deviations:** 1 auto-fixed (blocking env), 1 plan-wording note. **Impact:** none on scope; one spec file changed.

## Issues Encountered

None.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema change. T-282-10: the drawer arm asserts the drawer closes and four Tab presses stay in the flow; neuter C turned it RED. T-282-11: no arm presses the flow's submit. T-282-12: `--assert-local-handoff` passed before the env file was written; env file mode 600 outside the repo, deleted at teardown, no value printed.

## Next Phase Readiness

Lane, dev server and env are down. `TODOS.md` `[198-FD3-SIDEBAR-ADD-A-STRATEGY]` browser half is covered by these arms; the ship PR deletes the entry and names it in the CHANGELOG.

## Self-Check: PASSED

- `e2e/allocations-add.spec.ts` exists; commits `93b65ec28` and `3576ff3ef` are ancestors of HEAD; `git rev-list --count 81e1af63..HEAD` = 2 before this SUMMARY commit.
- `STATE.md`, `ROADMAP.md` and `state.json` untouched.

---
*Phase: 282-allocsurfaces*
*Completed: 2026-12-14*
