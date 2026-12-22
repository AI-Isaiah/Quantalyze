---
phase: 294-keyremoval
plan: 13
subsystem: ui
tags: [react, nextjs, degrade-registry, recompute, api-keys, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 11: the payload field recomputeNotes and the RecomputeNoteLine type"
provides:
  - "registry ids allocation.recompute.pending and allocation.recompute.failed (UI-SPEC S8.4)"
  - "RecomputeNote, one polite status over RecomputeNoteLine[]"
  - "the note above the glance panel on Overview and above Exposure on Holdings"
affects: [294-15]

actuals:
  tokens: 6637
  tasks: 2
  commits: 2
plan_head_before: 53295873e25eb374cf8564f23402847a0acd4bc0
plan_head_after: 708d5eb32b960854966674f8c438f7085fb2ca05
commits: 2

key-files:
  created:
    - src/app/(dashboard)/allocations/components/RecomputeNote.tsx
    - src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.recompute-note.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.recompute-note.test.tsx
  modified:
    - src/lib/degrade-warnings.ts
    - src/lib/degrade-warnings.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
    - src/__tests__/degrade-warning-scan.test.ts

key-decisions:
  - "With no next daily run (day is null) the note drops only the daily-run clause (orchestrator-directed deviation from S8.4)."
  - "The note computes no rule: it renders the lines the payload carries, in their order."

requirements-completed: ["KEY-01"]

coverage:
  - id: D1
    description: "The two S8.4 sentences come from the registry, word for word, including the two no-daily-run variants"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/lib/degrade-warnings.test.tsx#allocation.recompute.*"
        status: pass
    human_judgment: false
  - id: D2
    description: "RecomputeNote is one polite status, never an alert or spinner, one line per change, nothing for null or empty"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx"
        status: pass
    human_judgment: false
  - id: D3
    description: "The note is above the glance panel on Overview and above Exposure on Holdings"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/app/(dashboard)/allocations/AllocationDashboardV2.recompute-note.test.tsx, src/app/(dashboard)/allocations/HoldingsTabPanel.recompute-note.test.tsx"
        status: pass
    human_judgment: false
  - id: D4
    description: "The note looks right on a real page at desktop and 320px widths"
    requirement: "KEY-01"
    verification: []
    human_judgment: true
    rationale: "Not opened in a browser; no e2e, axe or reflow run in this plan"

duration: "14 min"
completed: 2026-12-21
---

# Phase 294 Plan 13: the pending-recompute note on My allocation Summary

**My allocation now says which key removals and reconnects the figures on screen do not include yet, above the glance panel on Overview and above Exposure on Holdings.**

## Task Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 (tracer) | `de88a964e` | two registry ids, `RecomputeNote`, Overview mount |
| 2 | `708d5eb32` | Holdings mount, degrade-scan ledger row |

The tracer's verify (three test files and typecheck) passed on the tree that Task 1 committed.

## Proofs

Each was run before the code it covers, then green.

**Registry** (`degrade-warnings.test.tsx`, ids absent):

```
AssertionError: expected [ …(67) ] to deeply equal [ …(65) ]
Error: degrade warning allocation.recompute.pending has no text
Error: degrade warning allocation.recompute.failed has no text
      Tests  9 failed | 82 passed (91)
```

**Component and Overview mount** (component absent):

```
Error: Failed to resolve import "./RecomputeNote" from "src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx". Does the file exist?
TestingLibraryElementError: Unable to find an element by: [data-testid="recompute-note"]
 Test Files  2 failed (2)
      Tests  1 failed | 3 passed (4)
```

The 3 passes are the null, empty and absent arms of the mount test.

**No-daily-run variants** (builders still printing the clause):

```
Received: "... New figures replace them when the recompute finishes, and at the latest after the daily recompute that starts at 00:40 UTC on —. Reload this page to see the latest status."
Received: "... The figures on this page are from Sep 30, 2026, 00:45 UTC. The daily recompute at 00:40 UTC on — computes them again. Use the contact form to have it checked."
      Tests  2 failed | 101 passed (103)
```

Task 1 green: `Test Files 3 passed (3)`, `Tests 103 passed (103)`, `tsc_exit=0`.

**Task 2, before** (Holdings mount absent, no ledger row). The scan reported:

```
"src/app/(dashboard)/allocations/components/RecomputeNote.tsx: unledgered file renders a registered warning (allocation.recompute.failed, allocation.recompute.pending)",
"src/app/(dashboard)/allocations/components/RecomputeNote.tsx: unledgered file has 1 warning-styling hits, ledger pins 0",
"allocation.recompute.pending: orphan registry entry, no ledgered file renders it",
"allocation.recompute.failed: orphan registry entry, no ledgered file renders it",
TestingLibraryElementError: Unable to find an element by: [data-testid="recompute-note"]
      Tests  2 failed | 25 passed (27)
```

**After:** `Test Files 2 passed (2)`, `Tests 27 passed (27)`. Only the new ledger row was added; the dashboard and Holdings rows did not move.

**Neuters** (after the commits, one run): `role="status"` changed to `role="alert"`, the Overview mount moved below `GlancePanel`, the Holdings mount moved below Exposure.

```
× is one muted polite status: never an alert, never a progress bar or a spinner
× one pending line: the note follows Positions and precedes the Exposure section
× one pending line: the note precedes the glance figures in document order
      Tests  3 failed | 11 passed (14)
```

The three files were restored from byte copies; `cmp` identical, tree clean.

## Checks

- 106 test files that name the touched files or read `src` through a directory walk: `Tests 2785 passed (2785)`.
- A second pass over `degrade-markers.test.tsx` and 15 censuses the first selection missed: `Test Files 16 passed (16)`, `Tests 270 passed (270)`.
- Payload threading: `recomputeNotes` is on both payload returns in `queries.ts`, like `holdingsUnpricedCheckFailed`; no other pick-list names either.
- `npm run typecheck`: exit 0.
- eslint on the nine touched files: exit 0.
- Acceptance greps: the two ids in `degrade-warnings.ts` = 2; `role="alert"` in `RecomputeNote.tsx` = 0; `RecomputeNote` in the scan test = 1.

## Deviations from Plan

**1. [Orchestrator-directed, deviates from UI-SPEC S8.4] The daily-run clause is dropped when there is no next run.**
- **Source:** a message from agent `a200831e362785f70` during execution, citing the PR-2 review. It changes approved copy with no founder ruling; the message says the founder will be told.
- **Not recorded in CONTEXT or ROADMAP:** this plan may not edit them, so that is left to the orchestrator.
- **Why:** `RecomputeNoteLine.nextRunDay` becomes `string | null` on the PR-2 branch, null when the book has no key the daily job recomputes. The approved sentences would then promise a run that does not happen.
- **What:** pending drops `, and at the latest after the daily recompute that starts at {time} UTC on {day}`; failed drops the sentence `The daily recompute at {time} UTC on {day} computes them again.` Every other word is unchanged.
- **Here:** `src/lib/recompute-state.ts` was not edited. In this worktree `nextRunDay` is still `string`, so the null case is tested on the registry builders, not through the component.
- **Commit:** `de88a964e`

**2. Test commands.** The plan's verify commands were run under the machine lock with `--maxWorkers=2`, and the Holdings and Overview suites ran inside the wider 106-file run.

**3. `aria-live="polite"`** is set beside `role="status"`, as DESIGN.md's accessibility minimums ask.

No package installed. No database contacted. No MT5 figure moves (P-12): copy and layout only.

## Known Stubs

None.

## Open

- **No note on Overview after the last connected key is removed.** With an empty book and no connected key, `historyGate` answers `no_eligible_key` and the dashboard returns the connect-a-key card before the glance panel, so the mount never renders there. The plan and S8.4 place the note above the glance panel only. `HoldingsTabPanel` mounts it with no connected-key condition and `AllocationsTabs` has none for that tab (read from the code, not run for this state).
- **Left to CI:** the full vitest suite, repo-wide lint, the build, e2e, axe and reflow. The SQL, script and restore-workflow suites in `src/__tests__` were not run; this plan touches nothing they read.
- **Merge order (PR3):** PR2 must be merged and served in production first. Not checked here.

## Self-Check: PASSED

Commits `de88a964e` and `708d5eb32` are ancestors of HEAD; the four created files exist.
