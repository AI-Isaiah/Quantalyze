---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
verified: 2026-12-14T19:40:00Z
status: passed
score: 6/6 must-haves verified
verified_at_sha: ecb10eab0813c30f9133cc4d0d16979d840e11cd
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - src/components/layout/Sidebar.tsx
  - src/components/layout/MobileNav.tsx
  - src/components/layout/MobileSidebarDrawer.tsx
  - src/components/layout/DashboardChrome.tsx
  - src/app/(dashboard)/allocations/components/KpiStrip.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/allocations/components/ScenarioFooter.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.tsx
  - e2e/layout-narrow.spec.ts
  - e2e/allocations-add.spec.ts
  - e2e/wizard-resume.spec.ts
---

# Phase 282: ALLOCSURFACES Verification Report

**Phase Goal:** The allocator's Scenario and Holdings surfaces show honest empty states, the Scenario commit bars sit cleanly at the measured narrow widths, the CSV envelope summary pluralises correctly, and the sidebar and mobile-nav "Add a Strategy" entry stops opening the manager WizardClient for an allocator (founder ruling: an "Add allocation" link to /allocations?add=).
**Verified:** 2026-12-14T19:40:00Z at HEAD `ecb10eab0813c30f9133cc4d0d16979d840e11cd` (worktree `quantalyze-282`, branch `feat/282-allocsurfaces`)
**Status:** passed
**Re-verification:** No, initial verification

Phase-owned source diff measured as `git diff 82a553459..HEAD -- . ':!.planning'` (25 files, the merge-base with main is `82a553459`). Docs-only commits after `46234ad10` do not touch source.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | COPY-01: blank-slate Scenario says to add strategies in every blend tile (no warm-up line), and its embedded factsheet is an honest empty state | VERIFIED | `KpiStrip.tsx`: new `blankSlate` prop, `blankSlateActive = mode==="scenario" && blankSlate` is the first rung of `resolveSub` and `resolveAvgRhoSub`, closes `scenarioActive`, prints "—" with `BLANK_SLATE_SUB` ("Add strategies to the scenario first."), no tone, no delta. `ScenarioComposer.tsx`: `isBlankSlate = engineSet.strategies.length === 0` (never `snapshotCount`/`isBlankMode`), passed as `blankSlate={isBlankSlate}`; factsheet slot renders `EmptyStateCard` ("Scenario factsheet unavailable") instead of `ScenarioFactsheetChart`; BTC toggle and the "Illustrative shape only" note are not rendered on a blank slate (WR-01 fixed). A scenario WITH strategies under 30 days keeps the warm-up line (branch is on strategy count, pinned by the per-key-book arm). `KpiStrip.blank-slate.test.tsx` and the `ScenarioComposer.test.tsx` COPY-01 arms pass; neuters A-D RED then GREEN recorded in 282-02 and 282-03 SUMMARY. |
| 1b | COPY-02: Holdings Strategies empty state branches on shared `hasConnectedKeys` | VERIFIED | `HoldingsTable.tsx`: `hasConnectedKeys` prop forwarded to `StrategyRowsTable`; arm order read-failed, rows, `hasAnyStrategies`, `hasConnectedKeys` ("No strategies linked yet." / "No strategy is linked to your connected accounts yet." + Manage exchanges link), else the unchanged connect prompt. `HoldingsTabPanel.tsx` forwards `props.hasConnectedKeys ?? false`, the server flag from `src/lib/queries.ts`; no second derivation. `HoldingsTable.strategy-rows.test.tsx` and `AllocationsTabs.connect-key-predicate.test.tsx` pass; dropped-forward neuter goes RED only in the matrix arm (282-04 SUMMARY). |
| 2 | COPY-03: Scenario commit bar sits flush on the bottom nav at 500 and 735 px; scroll container padding measured before the fix | VERIFIED | Pre-fix readings recorded (282-05 SUMMARY): gap 76.5 px at 500/735/390, `main` pb 64 px, ancestor paddings listed; numeric rule selected F1 (double count: Off 128 = MP 64 + 64). Fix: `ScenarioFooter.tsx` `sticky bottom-0` (was `bottom-16 md:bottom-0`), `MobileNav.tsx` `flex min-h-16` + inner `flex-1`. After: gap 0, nav 64 px at all three widths. Orchestrator's fresh production-build run at 46234ad10: `91 passed` across layout-narrow, allocations-add, wizard-resume, mobile-drawer-keyboard; new V320-allocator arm RED under a `leading-tight` to `leading-normal` neuter (gap -5 px) and GREEN after byte restore. Class pins (ScenarioFooter T_F8, MobileNav D-08 floor) pass in the unit run and were each neutered RED/GREEN. Review WR-02 (zero slack at 64 px) measured not reachable at 320/360/390 px for allocator and both roles, pinned by the V320 arms. |
| 3 | COPY-04: at 390 px the commit-bar change summary does not run under Reset; COPY-05: CSV envelope reads "1 row" | VERIFIED | COPY-04: real three-item summary reached through the seeded book plus one added strategy; reading `overlapY -8`, `scrollWidth == clientWidth` 278/278 before and after (the Phase 201.1 `basis-[14rem]` layout already satisfied it; the phase adds the measuring gate). Neuter A (remove `basis-[14rem]`) turns the arm RED (overlap 37.7 x 39 px), restored GREEN. COPY-05: `CsvValidationEnvelope.tsx` `n > 0 ? \` (${n} ${n === 1 ? "row" : "rows"})\` : ""`; `CsvValidationEnvelope.test.tsx` passes; neuter RED/GREEN recorded (282-04). |
| 4 | UPKP-01: allocator Add a Strategy entry no longer opens the manager WizardClient; `e2e/wizard-resume.spec.ts` still reaches the wizard | VERIFIED | `Sidebar.tsx`: both `buildNavSections` and `buildPrimaryMobileNav` emit `{label:"Add allocation", href:"/allocations?add="}` inside the `showsAllocatorWorkspace`/allocator branches only (T-110-16 role-leak pin, tests pass). `NavAction`/`NavActionItem`/`onNavAction` and the chrome-level `ContributionWizardOverlay` host removed: `grep add-strategy|NavAction|onNavAction src e2e` finds only unrelated compare-page test ids. `MobileSidebarDrawer` passes `onNavigate={onClose}` so the drawer releases its Tab trap on a same-pathname link. `AllocationsTabs.tsx` `add` effect (empty value opens the flow, param stripped) already existed. `e2e/wizard-resume.spec.ts` reaches the overlay through Scenario tab, Browse strategies, `browse-connect-own`. Browser arms in `e2e/allocations-add.spec.ts` (desktop open, reopen on /allocations, drawer close with focus in flow, bottom nav, OQ-1 draft survives) all GREEN, each with a neuter RED record (282-06, 282-07). |
| 5 | PROOF-01 (V-2): every gate goes RED with its named arm on pre-fix code or a neutered copy, restored via `cp`+`cmp`, GREEN; records verbatim in SUMMARY | VERIFIED | All seven SUMMARYs carry neuter edit, command, RED line, `cp`/`cmp` restore and GREEN line (01: neuters A,B,C; 02: A-D; 03: three; 04: Task 1 and 2 neuters; 05: COPY-03/04 e2e plus T_F8 and D-08 pins; 06: A,B,C; 07: wizard-resume and OQ-1). WR-01 and WR-02 fixes add their own neuter records (282-REVIEW-FIX, 282-REVIEW WR-02 Resolution). |

**Score:** 6/6 truths verified (SC1 split into COPY-01 and COPY-02), 0 behavior-unverified.

### Required Artifacts / Key Links

| Artifact | Status | Details |
|----------|--------|---------|
| `Sidebar.tsx` / `MobileNav.tsx` / `MobileSidebarDrawer.tsx` / `DashboardChrome.tsx` | VERIFIED | Link entries in both builders; action path and overlay host fully removed; `onNavigate` wired from drawer to Sidebar to `Link onClick`. |
| `KpiStrip.tsx` to `ScenarioComposer.tsx` (`blankSlate={isBlankSlate}`) | WIRED | Single predicate feeds tiles, factsheet slot, BTC toggle and illustrative note. |
| `HoldingsTabPanel.tsx` to `HoldingsTable.tsx` (`hasConnectedKeys`) | WIRED | Server flag threaded, not re-derived; matrix arm pins the forward. |
| `ScenarioFooter.tsx` `bottom-0` with `DashboardChrome` `pb-16` and `MobileNav` `min-h-16` | WIRED | The three reservations agree at 64 px; measured gap 0. |
| `CsvValidationEnvelope.tsx` | VERIFIED | Pluralisation at the single call site. |

### Data-Flow Trace (Level 4)

The values rendered are copy constants and layout classes. The only data-driven branches are `engineSet.strategies.length` (composer's real engine units) and `hasConnectedKeys` (`apiKeys.some(isPerKeyDailiesEligibleKey)` in `queries.ts`, server flag spread through `AllocationsTabs`). Both flow from real sources; no hardcoded-empty props.

### Behavioral Spot-Checks (unit, run by this verifier at HEAD)

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Nav links, drawer close, chrome without overlay, blank-slate tiles, footer pin, Holdings arms, CSV envelope, connect-key predicate | `npx vitest run` on Sidebar, MobileNav, DashboardChrome, KpiStrip.blank-slate, ScenarioFooter, HoldingsTable.strategy-rows, CsvValidationEnvelope, AllocationsTabs.connect-key-predicate tests | `Test Files 8 passed (8)`, `Tests 253 passed (253)` | PASS |
| Browser arms (COPY-03/04, UPKP-01, wizard-resume, drawer) | Not re-run (no browser/Docker permitted); orchestrator reading at 46234ad10 on a fresh production build: `91 passed (4.5m)`, plus V320 neuter RED/GREEN | recorded evidence | PASS (recorded) |

### Probe Execution

No probes declared by this phase. SKIPPED.

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|-------------|-------------|--------|----------|
| COPY-01 | 282-02, 282-03 | SATISFIED | Truth 1 |
| COPY-02 | 282-04 | SATISFIED | Truth 1b |
| COPY-03 | 282-05 (and WR-02 pin) | SATISFIED | Truth 2 |
| COPY-04 | 282-05 | SATISFIED | Truth 3 |
| COPY-05 | 282-04 | SATISFIED | Truth 3 |
| UPKP-01 | 282-01, 282-06, 282-07 | SATISFIED | Truth 4 |

All six IDs appear in REQUIREMENTS.md (lines 96-100, 141) and in the ROADMAP Phase 282 `Requirements` line. No orphaned requirement maps to Phase 282. REQUIREMENTS.md traceability rows (208-212, 235) still read `Pending`, and the ROADMAP plan checkboxes are `[ ]`; both are bookkeeping that `phase complete` and the ship records PR perform, not goal gaps.

### Anti-Patterns Found

| File | Pattern | Severity | Impact |
|------|---------|----------|--------|
| (phase-modified files) | TBD/FIXME/XXX debt markers | none found in the phase diff | none |
| `KpiStrip.tsx:548` | `!blankSlateActive` also stops a positive live drawdown reaching Sentry on a blank slate (REVIEW IN-01) | Info | alarm narrowing only; Overview strip still reports the same baseline |
| `Sidebar.tsx:482` / drawer | `onClick` closes the drawer on a modifier-click (REVIEW IN-02) | Info | cosmetic |
| `CsvValidationEnvelope.tsx` | OBSERV-06 comment removed in the COPY-05 edit (IN-03); stale `AllocationsTabs:1010-1018` citations (IN-04) | Info | per repo rule, LOW/Info review survivors are recorded in REVIEW.md only |
| `DashboardChrome.test.tsx` | three arms cannot fail on a re-added host (IN-05); the drawer-close arms do carry the wiring | Info | covered by other arms |
| `e2e/allocations-add.spec.ts` | OQ-1 arm lacks its own prefix/cleanup (IN-06) | Info | local-parallel flake only; CI runs workers 1 |

No BLOCKER and no WARNING. Review rounds: round 1 (WR-01 fixed, WR-02 resolved as measured-not-reachable and pinned), round 2 clean, no MEDIUM+.

### Human Verification Required

None. Browser-only checks are covered by the recorded production-build Playwright readings with neuter RED/GREEN records, as instructed.

### Notes for the ship step (not gaps)

- Pre-existing, unrelated host failures logged in `deferred-items.md`: `src/lib/factsheet/compute.conventions.test.ts` fixtures B and C (arm64/node 25 float last digit; phase touches nothing under `src/lib/factsheet`), plus load-sensitive 5 s timeouts that pass alone.
- The four layout-narrow failures in an earlier unfiltered run were an environment artifact (server lacked `NEXT_PUBLIC_ALLOWED_ORIGINS`), reproduced green with it set and green on main CI run 49336016703.
- The closed `TODOS.md` entries (`[167.1.2.2-SCENARIO-BLANK-SLATE-COPY]`, `170.4-STRATEGIES-TABLE-CONNECT-COPY`, `[169.1-UAT-SCENARIO-COMMIT-BAR-GAP]`, `[170.1-SC5-SCENARIO-NARROW-DEFECTS]`, `[198-FD3-SIDEBAR-ADD-A-STRATEGY]`) are to be deleted and named in the CHANGELOG in the ship PR per repo rule.

### Gaps Summary

None. Every ROADMAP success criterion is evidenced in code, unit tests re-run green at HEAD, and the browser behaviours carry recorded measurements and neuter proofs.

---

_Verified: 2026-12-14T19:40:00Z_
_Verifier: Claude (gsd-verifier)_
