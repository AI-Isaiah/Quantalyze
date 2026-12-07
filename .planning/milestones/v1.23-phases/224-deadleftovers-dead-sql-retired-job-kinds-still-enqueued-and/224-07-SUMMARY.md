---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 07
subsystem: allocations-equity-chart
tags: [dead-leftovers, equityCurveSource, provenance, pr-1-gate]
requires: ["224-01", "224-02", "224-03", "224-04", "224-05", "224-06"]
provides:
  - "equityCurveSource is the single value derived or absent, end to end (type, producer, zod schema, chart)"
  - "EquityChart prints a provenance line only for a derived curve"
  - "PR-1 whole-tree gate readings"
affects: [224-08, 224-09, 224-10]
tech-stack:
  added: []
  patterns: ["absence is the observable no-curve state; the widget renders nothing rather than a false source claim"]
key-files:
  created: []
  modified:
    - src/lib/queries.ts
    - src/app/(dashboard)/allocations/widgets/lib/widget-data.ts
    - src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx
    - src/app/(dashboard)/allocations/widgets/performance/equity-curve.equitydailypoints.test.tsx
    - src/lib/queries.test.ts
    - src/lib/queries.my-allocation.test.ts
    - src/lib/__tests__/derive-refusal-rows.test.ts
    - src/app/(dashboard)/allocations/AllocationDashboardV2.rebuilding.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.addalloc.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.onboarding.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.scenario-composer.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.scenario-state-preservation.test.tsx
    - src/app/(dashboard)/allocations/AllocationsTabs.test.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.d11.test.tsx
    - src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx
    - TODOS.md
    - .planning/phases/224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and/224-01-SUMMARY.md
decisions:
  - "Schema narrowed to z.literal(\"derived\").optional(): the value is computed per request, never persisted or cached (RESEARCH Appendix D 5.3), and the widget boundary renders empty on an invalid payload, so nothing can throw"
  - "No provenance line without a derived curve; no new copy, derived string and styling unchanged"
status: complete
commits: 3
plan_head_before: 32b07550ba2683e050823f0678676c08e1b80c3e
plan_head_after: 7c15583d6ab06fd94693ac89f149d106e8416fe6
actuals:
  tokens: 8600
  tasks: 3
  commits: 3
---

# Phase 224 Plan 07: DEAD-03 legacy source value Summary

`equityCurveSource` is now `"derived"` or absent from producer to chart; EquityChart no longer prints the false "Broker snapshot history" line for a curve it does not have, and PR-1's whole-tree gate is green apart from two environment-only families.

## Commits

| Task | Commit | What |
|------|--------|------|
| 1 (tracer) | 4398fb754 | type, producer, zod schema, EquityChart; FLIPRETRY-03 and the provenance arms assert absence |
| 2 | 6e1b39d3a | nine fixtures/props and parametrised rows moved off the removed value; `176-INERT-LEFTOVERS` deleted from TODOS.md |
| 3 | 7c15583d6 | gate fix: a home path in the plan 01 SUMMARY (see Deviations) |

## PROOF-01: RED first, then GREEN

Tests were changed first and run against the unchanged source (RED):

```
 × FAIL: the BYTE-IDENTICAL curve with is_trustworthy=false carries no source and stays rebuilding with no curve
 × no row or a pre-v2 row is awaiting_derivation; a v2 row the reader rejects is derivation_rejected; a failed read is history_read_failed
 × no source → renders NO provenance line (no derived curve, no claim) and no api_verified treatment
 × absent source field → no provenance line (warm-up / first-connect safety)
AssertionError: expected <div …(3)></div> to be null   (x2, equity-curve test)
AssertionError: expected 'legacy' to be undefined      (x2, queries.test.ts)
 Test Files  2 failed (2)
      Tests  4 failed | 144 passed (148)
```

GREEN after the implementation (same two files plus the widgets directory):

```
 Test Files  52 passed (52)
      Tests  634 passed (634)
```

`npx tsc --noEmit -p tsconfig.json` after Task 1 listed only the test fixtures still setting the removed value (as expected); after Task 2 it is clean (no output).

Guard mutation (byte backup, restored, `cmp` identical): replacing the render condition `isDerivedCurve` with `false` turned
`derived source → renders the derived provenance label` and `advances the derived provenance stamp when its bucket flips ...` RED (`Tests  2 failed | 8 passed (10)`); restored, `Tests  10 passed (10)`.

Acceptance greps: `z.enum(["derived", "legacy"])` in widget-data.ts 0; `"derived" | "legacy"` in queries.ts 0; `Broker snapshot history` in EquityChart.tsx 0 (the test file has none either); `data-testid="equity-provenance"` in EquityChart.tsx 1; the removed-value fixture grep over `src` prints nothing (`grep-exit=1`); `git grep -n '176-INERT-LEFTOVERS' -- . ':!.planning' ':!CHANGELOG.md'` prints nothing.

## Task 2 notes

- Parametrised rows keep their meaning with `undefined` in place of the removed value: `AllocationDashboardV2.rebuilding.test.tsx` HISTORY_SHAPES (labels now "no source") and four `ScenarioComposer.test.tsx` tables. No row was deleted: every one still exercises a distinct state or count, only its source column changed.
- `queries.my-allocation.test.ts`: six casted reads kept their cast and now assert `toBeUndefined()`; three test titles/comments that said the source "stamps legacy" were reworded to match. The `TODOS.md` entry covered `managerSide*` too; plans 01-06 already deleted that plumbing (`git grep managerSide` over `src` and `analytics-service` is empty), so the whole entry is deleted.

## Whole-tree gate (Task 3)

| Gate | Result |
|------|--------|
| `npx tsc --noEmit -p tsconfig.json` | clean |
| `npm run lint` | `lint-exit=0` (eslint 0 errors, 4 pre-existing warnings; route contract, planning hygiene, canonical domain, demo digests OK) |
| mypy strict (the CI command: `--strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`) | `Success: no issues found in 150 source files` |
| full pytest with coverage | `18 failed, 18109 passed, 104 skipped, 2 xfailed`; `Required test coverage of 80% reached. Total coverage: 95.14%` |
| full vitest | `Test Files  3 failed | 1306 passed | 20 skipped`; `Tests  6 failed | 28516 passed | 313 skipped` |

Failures, each classified:

- pytest 18: 17 in `tests/test_metrics.py` plus 1 in `tests/test_qstats_gate.py`, all `test_fig03_*` quantstats tests; the symlinked venv carries quantstats 0.0.81 against the 0.0.86 pin (known environment issue, not touched, CI installs the pin).
- vitest `check-planning-hygiene.test.ts` (1): real, caused by plan 01's SUMMARY (fixed in 7c15583d6; the file now passes 71/71, `npm run lint` exit 0).
- vitest `return-stats.single-source.test.ts` (3): `Test timed out in 5000ms` while pytest, lint and vitest ran concurrently (whole-tree `git grep`). Rerun alone: `Tests  34 passed (34)`.
- vitest `src/lib/factsheet/compute.conventions.test.ts` (2, fixtures B and C): inline snapshot differs in the last float digit of `skew` (`-0.11360716852722537` vs `-0.11360716852722538`; `0.036844507138639` vs `0.036844507138638946`). Platform float rounding on this macOS machine; `git diff --stat origin/main...HEAD -- src/lib/factsheet` is empty, so this phase never touched it. Not fixed (CLAUDE.md surgical changes); expect it green on Linux CI.

### Caller re-census

`git grep -nwE 'perp_quote|sort_events_stable|is_price_gap_holding|close_on_or_before|gap_holds_the_day|opening_agrees|managerSideKeyIds|excludedManagerSide|reconstructCappedKeyIds|historyReconstructFailed|RECONSTRUCT_JOB_KIND|trade_read_store|report_orphaned_capped_reconstructs' -- src analytics-service ':!*.md'` prints 4 hits:

- `analytics-service/tests/test_legacy_allocator_jobs_retired.py:214` (names `report_orphaned_capped_reconstructs`): removal pin from plan 05.
- `analytics-service/tests/test_legacy_allocator_jobs_retired.py:219` and `:220` (`services.trade_read_store`): removal pin, `find_spec(...) is None`.
- `analytics-service/tests/test_okx_close_precision.py:146` (`opening_agrees`): lineage sentence in a docstring recording that the opening tolerance went with it in Phase 224.

The stale-comment pointers the dispatch named are already clean: `src/lib/queries.ts` has no `managerSide` text (the field doc that cited `176-INERT-LEFTOVERS` was rewritten in Task 1), `analytics-service/tests/test_history_reconstruct_cap_twins.py` no longer exists, and `services/equity_reconstruction.py` carries no reference to a deleted TS twin. The remaining "TS twin" mentions in analytics-service name live twins.

### Open-branch collision re-run (origin/main `5cc6a0402`, open PRs 1425, 1426, 1427, dependabot excluded)

Symbol-diff over `analytics-service supabase src scripts .github` against the Appendix E symbol list plus `equityCurveSource`, `TIMEOUT_PER_KIND` and `_capture_history_reconstruct_capped` printed no hits on any branch. Files overlapping this phase's targets: `gsd/phase-252-crawl-pr` edits `analytics-service/services/job_worker.py`; `gsd/phase-245-alertpage-pr` edits `TODOS.md`; `ship/259-okx-tradeshape` none. `git merge-tree --write-tree HEAD origin/<branch>` returned a tree id (no conflict) for all three, so each merges cleanly onto this branch.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A home path in `224-01-SUMMARY.md` failed `npm run lint` and a vitest test**
- **Found during:** Task 3 (whole-tree gate)
- **Issue:** `check-planning-hygiene` rule ABSOLUTE-HOME-PATH / LOCAL-USERNAME at `224-01-SUMMARY.md:89` (a quoted pytest line with an absolute worktree path). Public repo with `.planning/` tracked.
- **Fix:** replaced the username segment with `<user>`. Task 3 allowed only `queries.ts` edits; this is the one other file edited, because a red lint gate blocks the PR-1 ship gate and the fix is one line of prose in a file this phase owns.
- **Files modified:** `.planning/phases/224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and/224-01-SUMMARY.md`
- **Commit:** 7c15583d6

**2. [Scope note] Stale test titles and comments reworded**
- Three `queries.my-allocation.test.ts` titles/comments and three `equity-curve.equitydailypoints.test.tsx` comments said "legacy" about the source; reworded because they sit on the lines this plan rewrites and would otherwise assert the opposite of the code.

## Known Stubs

None.

## Threat Flags

None. T-224-14: no persisted or cached carrier of the removed value exists, and the widget boundary renders empty on an invalid payload. T-224-15: the provenance line renders only for a derived curve, asserted absent without a source and proven RED first.

## Self-Check: PASSED

Commits 4398fb754, 6e1b39d3a and 7c15583d6 are ancestors of HEAD; every modified file listed above exists in the tree; no STATE.md or ROADMAP.md change.
