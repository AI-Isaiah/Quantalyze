---
phase: 282-allocsurfaces-the-allocator-workspace-says-what-is-true-lays
plan: 07
subsystem: testing
tags: [playwright, e2e, wizard-resume, scenario-draft, local-stack, upkp-01]
status: complete

requires:
  - phase: 282-allocsurfaces
    provides: 282-01 nav link to /allocations?add= (the sidebar no longer opens the manager wizard); 282-05 bottom-nav floor; 282-06 UPKP-01 arms
provides:
  - e2e/wizard-resume.spec.ts reaches the ContributionWizardOverlay through the Scenario composer's Browse drawer ("Add your own track record") and still resumes the seeded draft
  - the UPKP-01 OQ-1 draft arm in e2e/allocations-add.spec.ts and its recorded reading (the flow opens over Overview; the draft survives)
  - the phase's final seeded batch green on one production build
affects: [ship]

actuals:
  tokens: 1830   # chars/4 over `git diff <base> HEAD` (7317 chars), single-repo, two e2e files
  tasks: 3
  commits: 2
plan_head_before: 3f7f282d5a050a45f6f6137e502c8dc30ee6e928
plan_head_after: 4895b81efc041107c75d65e7438edac014644477

tech-stack:
  added: []
  patterns:
    - "an e2e spec that needs a manager-wizard overlay as an allocator opens it from a real renderer of the overlay (the composer's Browse drawer), never from the route"

key-files:
  created: []
  modified:
    - e2e/wizard-resume.spec.ts
    - e2e/allocations-add.spec.ts

key-decisions:
  - "Browse-drawer route, not the route: the spec still drives the overlay, so its resume oracles (two route spies, OWN-SEED draft id, banner, sync body strategy id) are byte-identical."
  - "OQ-1 arm clicks the nav link immediately after the composer shows the fixture (inside the 150 ms persist debounce), so it exercises the unmount flush, not a settled write."
  - "Neuter B replaces the codec's decode with the default draft in useScenarioState.ts: the narrowest edit in the read-back path that leaves the composer rendering."

requirements-completed: [UPKP-01]

coverage:
  - id: D1
    description: "wizard-resume reaches the wizard overlay through the Browse drawer and resumes the seeded draft"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/wizard-resume.spec.ts#an existing draft is offered — and resumed — from the overlay"
        status: pass
    human_judgment: false
  - id: D2
    description: "A Scenario draft survives the nav entry's tab change on a real page (OQ-1)"
    requirement: UPKP-01
    verification:
      - kind: e2e
        ref: "e2e/allocations-add.spec.ts#UPKP-01 OQ-1 draft: a Scenario draft survives the nav entry's tab change"
        status: pass
    human_judgment: false
  - id: D3
    description: "The phase's browser gates (COPY-03, COPY-04, N-FOOT, ROUTE-06, UPKP-01, WIZCONT-01, drawer keyboard, target-size, no-clip, reflow, axe) are green together on one build"
    verification:
      - kind: e2e
        ref: "npx playwright test (three batches, see Final batch)"
        status: pass
    human_judgment: false

duration: 70min
completed: 2026-12-14
---

# Phase 282 Plan 07: wizard-resume re-route, OQ-1 draft arm and the final seeded batch Summary

**`e2e/wizard-resume.spec.ts` now opens the wizard overlay through the Scenario composer's Browse drawer ("Add your own track record") and still resumes the seeded draft; a new OQ-1 arm reads on a real page that the nav's "Add allocation" link opens the flow over Overview and the unsaved Scenario draft survives the tab change; both arms were proven able to fail, and the phase's browser gates are green on one production build.**

## Performance

- **Duration:** about 70 min (lane boot, four builds for two neuters, 184 Playwright tests, two full vitest runs)
- **Completed:** 2026-12-14
- **Tasks:** 3
- **Files modified:** 2 (both e2e specs; no source file changed)

## Accomplishments

- UPKP-01 / ROADMAP criterion 4: the wizard-resume spec reaches the overlay without the sidebar, and its resume oracles are untouched.
- OQ-1 measured on a real page and recorded below.
- PROOF-01 for both arms, each from a rebuilt server, restored with `cp` and `cmp`.
- The lane, the production server and the env file are down.

## Task Commits

1. **Task 1 (tracer): wizard-resume through the Browse drawer** - `572082e26` (test)
2. **Task 2: OQ-1 draft arm** - `4895b81ef` (test)
3. **Task 3: PROOF-01 neuters, final batch, teardown** - no file change (both neuters restored byte-identical; records below)

**Plan metadata:** this SUMMARY commit (docs).

## wizard-resume pass line (Task 1 verify, production build on the local-stack lane)

```
npx playwright test e2e/wizard-resume.spec.ts --workers=1 --reporter=list
  ✓  1 [chromium] › e2e/wizard-resume.spec.ts:84:7 › Phase 154 — wizard continuity (WIZCONT-01) › an existing draft is offered — and resumed — from the overlay (2.2s)

  1 passed (3.1s)
```

Acceptance greps: `browse-connect-own` = 2, `getByRole("button", { name: "Add a Strategy" })` = 0, `goto("/strategies/new/wizard` = 0, `page.route(` = 2.

## OQ-1 reading

```
npx playwright test e2e/allocations-add.spec.ts -g "OQ-1" --workers=1 --reporter=list
OQ-1 reading: tab under the flow = Overview; draft present after returning = true
  ✓  1 [chromium] › e2e/allocations-add.spec.ts:302:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 OQ-1 draft: a Scenario draft survives the nav entry's tab change (2.6s)

  1 passed (4.0s)
```

The locked href carries no tab, so the flow opens over Overview; the click is made straight after the composer shows the fixture, inside the 150 ms persist debounce, and the draft was still listed after "Close without adding" and a click on the Scenario tab. The conditional checkpoint was not triggered and no fallback was implemented.

## PROOF-01 records

Backups under the session scratchpad (`282-07-bak/`), restored with `cp`, verified with `cmp` (no output, exit 0). Never git checkout, restore or stash. Every neuter and every restore was followed by a rebuild and a server restart before the run.

- **Neuter A (wizard-resume reaches the overlay only through the Browse drawer).** Edit in `StrategyBrowseDrawer.tsx`: `{onAddOwn && (` -> `{false && onAddOwn && (` on the "Add your own track record" block. Command: `npx playwright test e2e/wizard-resume.spec.ts --workers=1 --reporter=list`.
  RED: `✘  1 [chromium] › e2e/wizard-resume.spec.ts:84:7 › Phase 154 — wizard continuity (WIZCONT-01) › an existing draft is offered — and resumed — from the overlay (17.3s)` / `TimeoutError: locator.click: Timeout 15000ms exceeded.` / `- waiting for getByTestId('browse-connect-own')` / `> 135 |     await page.getByTestId("browse-connect-own").click({ timeout: 15_000 });` / `1 failed`.
  Restore: `cp` from backup, `cmp` printed nothing (exit 0), rebuild, restart. GREEN: `✓  1 [chromium] › e2e/wizard-resume.spec.ts:84:7 › ... (2.2s)` / `1 passed (3.1s)`.
- **Neuter B (draft arm: the draft starts empty on mount instead of reading the stored one).** Edit in `useScenarioState.ts`: `const codec = useMemo(() => scenarioDraftCodec(defaultDraft), [defaultDraft]);` replaced by a codec spread from `scenarioDraftCodec(defaultDraft)` whose `decode` returns `{ value: defaultDraft, outcome: "ok", reason: null }` (the narrowest edit in the read-back path; `tsc` stayed clean and the composer still rendered). Command: `npx playwright test e2e/allocations-add.spec.ts -g "OQ-1" --workers=1 --reporter=list`.
  RED: `✘  1 [chromium] › e2e/allocations-add.spec.ts:302:7 › UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow › UPKP-01 OQ-1 draft: a Scenario draft survives the nav entry's tab change (13.1s)` / `Error: expect(locator).toBeVisible() failed` / `Locator: locator('h2').filter({ hasText: 'Scenario draft' }).first()` / `Expected: visible` / `Error: element(s) not found`, raised at `e2e/allocations-add.spec.ts:372` (`await expect(draftHeading).toBeVisible` after the return to the Scenario tab, not at the earlier line 342 pre-condition).
  Restore: `cp` from backup, `cmp` printed nothing (exit 0), rebuild, restart. GREEN: `OQ-1 reading: tab under the flow = Overview; draft present after returning = true` / `✓ ... (3.0s)` / `1 passed (4.0s)`.
- After both restores `git status --short` listed nothing: `StrategyBrowseDrawer.tsx` and `useScenarioState.ts` are byte-identical to the plan's starting commit.

## Final batch (one restored, rebuilt tree, local-stack lane, production server)

1. `npx playwright test e2e/layout-narrow.spec.ts e2e/allocations-add.spec.ts e2e/wizard-resume.spec.ts -g "COPY-03|COPY-04|N-FOOT|ROUTE-06|UPKP-01|WIZCONT-01" --workers=1 --reporter=list`: `19 passed (45.1s)` (7 allocations-add, 3 + 4 N-FOOT, 3 COPY-03, 1 COPY-04, 1 wizard-resume); no failed, skipped or flaky line.
2. `npx playwright test e2e/mobile-drawer-keyboard.spec.ts --workers=1 --reporter=list`: `1 passed (2.2s)`.
3. `npx playwright test e2e/target-size.spec.ts e2e/no-clip-sweep.spec.ts e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts --workers=1 --reporter=list`: `164 passed (4.3m)`; no failed, skipped or flaky line (`grep -c skipped` = 0). Together with batch 2 this is the 165 plan 282-05 recorded.

## Phase gate (no lane)

- `npx tsc --noEmit`: exit 0, no output.
- `npm run lint`: exit 0 (`check-planning-hygiene` rules 1, 6 and 7 OK).
- `npm run test:coverage` (run twice; the second with `--coverage.reportOnFailure=true`, because vitest prints no coverage table when a test fails): `All files | 92.65 | 88.98 | 91.52 | 94.16 |` and no `does not meet` threshold line. Both runs: `Tests  10 failed | 29359 passed | 313 skipped (29682)`. The failed set is NOT clean, and none of it comes from this plan, which changed two e2e spec files:
  - **One deterministic failure, pre-existing and environmental:** `src/lib/factsheet/compute.conventions.test.ts > compute() with no conventions argument is byte-identical to the pre-change compute() (D-36, W1, FROZEN) > fixture B: a series with zero-return days` and `> fixture C: a series with interior calendar gaps`. Inline snapshot mismatch in the last digit of a float (`"skew": -0.11360716852722537` expected, `-0.11360716852722538` received), on this host (arm64, node v25.8.1). Phase 282 touches nothing under `src/lib/factsheet` (`git diff --stat $(git merge-base HEAD origin/main)..HEAD -- src/lib/factsheet` is empty). It fails again on a lone re-run. Logged in `deferred-items.md`; not fixed (scope boundary).
  - **Load flakes, each passing on a lone re-run** (all `Test timed out in 5000ms` except the apt one): `scripts/factsheet-census/count.test.tsx > ... profile A: the selectors find real charts, sections and labels, and the layout's repeats`; `src/__tests__/self-referential-oracle.test.ts > ... BLOCKING corpus scan over src/__tests__ — exact against SRO_ALLOWLIST`; `src/lib/return-stats.single-source.test.ts > ... whole-tree retirements: the deleted correlation module and its tokens stay gone`; `src/__tests__/contracts/spec-disabling.invariant.test.ts > ... no non-exempt spec file disables a spec unconditionally`; `src/__tests__/contracts/ci-apt-bounded.contract.test.ts > ... R4: scripts/ci-apt.sh --self-test exits 0` (`SIGKILL` at its 55 s spawn timeout); on the first run also `src/__tests__/check-planning-hygiene.test.ts > the live repository > has zero violations at HEAD` and `src/lib/seam-venue-vocabulary.invariant.test.ts > ... every SCAN EXCLUSION is PINNED by what it removes`; on the second run also `src/__tests__/accounttruth-census.test.ts > ... (6) ... (e) the untrustworthy reason` and `src/__tests__/mutation-runner-floors.test.ts > ... GREEN: a FULL log passes on every event and ref`. The 8 first-run files re-run together: `Test Files  1 failed | 7 passed (8)` (only compute.conventions); the 2 second-run extras re-run: `Test Files  2 passed (2)`, `Tests  187 passed (187)`. The plan's verify wording ("any failed test") therefore reads RED on this host, for the reasons above; the thresholds themselves are met.

## Teardown

Server: the `npm run start` this plan started (listener pid 15754, npm pid 15734) was stopped by pid; `lsof -nP -iTCP:3000 -sTCP:LISTEN` then printed 0 lines. Lane: `bash scripts/local-stack/run.sh down` printed `[local-stack] down complete`. Assertion: `bash scripts/local-stack/run.sh --assert-teardown` printed `[local-stack] SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)`. Counts of `quantalyze` containers, volumes and networks: 0, 0, 0. The env file (mode 600, outside the repo) and the build log were deleted; `scripts/local-stack/.stack-env` is gone. No env value was printed or written under the repo.

## Decisions Made

- Browse-drawer path chosen for wizard-resume, as the plan and RESEARCH prescribe; the route stays off limits.
- The OQ-1 arm reads the selected tab with a CSS locator because the open modal hides the page behind it from the accessibility tree.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `npm run build` needs the CI placeholder env**
- **Found during:** Task 1 (lane procedure, build)
- **Issue:** as recorded by 282-05 and 282-06, the build needs `ADMIN_EMAIL`, `PLATFORM_NAME`, `PLATFORM_EMAIL` and `SHARE_TOKEN_SECRET` besides the six lane variables.
- **Fix:** passed the CI placeholders from a scratchpad loader, never written to the repo.
- **Verification:** build exit 0 on all five builds; each Playwright run came from the build of the files on disk at that moment.

**2. [Out of scope, logged] vitest full run has 10 failures not caused by this plan**
- **Found during:** Task 3 (phase gate)
- **Issue:** see "Phase gate" above: one deterministic float-ULP snapshot failure and several 5 s timeouts under full-suite load.
- **Fix:** none (scope boundary); named precisely above and in `deferred-items.md`.

---

**Total deviations:** 1 auto-fixed (blocking env), 1 out-of-scope finding logged. **Impact:** none on scope; two e2e spec files changed.

## Issues Encountered

The phase-gate `npm run test:coverage` command does not exit 0 on this host (see above); the Playwright, lint and tsc gates are all clean.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema change. T-282-13: the OQ-1 arm asserts the draft after the return, and neuter B turned it RED at the post-return assertion. T-282-14: the wizard-resume OWN-SEED assertion is unchanged. T-282-15: `--assert-local-handoff` passed before the env file was written; mode 600 outside the repo, deleted at teardown, no value printed.

## Next Phase Readiness

All browser gates of Phase 282 are green on one build and the lane is down. Ship bookkeeping is for `/gsd-ship` (not done here): delete the five `TODOS.md` entries this phase closes, `[198-FD3-SIDEBAR-ADD-A-STRATEGY]`, `[170.1-SC5-SCENARIO-NARROW-DEFECTS]`, `[169.1-UAT-SCENARIO-COMMIT-BAR-GAP]`, `[167.1.2.2-SCENARIO-BLANK-SLATE-COPY]` and `170.4-STRATEGIES-TABLE-CONNECT-COPY`, and name them in the CHANGELOG with the COPY-03/04 readings (282-05) and the OQ-1 reading above.

## Self-Check: PASSED

- `e2e/wizard-resume.spec.ts` and `e2e/allocations-add.spec.ts` exist; commits `572082e26` and `4895b81ef` are ancestors of HEAD; `git rev-list --count 3f7f282d5..HEAD` = 2 before this SUMMARY commit.
- `STATE.md`, `ROADMAP.md` and `state.json` untouched.

---
*Phase: 282-allocsurfaces*
*Completed: 2026-12-14*
