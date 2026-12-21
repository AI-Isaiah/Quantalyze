# Phase 289 deferred items

## From plan 289-07 (found, not fixed: outside its scope)

- `src/__tests__/recompute-verdict-census.test.ts` ("retired surfaces are gone ...") fails at the 289-07 base `40bf0bb41`:
  `retired: StrategyBreakdownTable is named by src/app/(dashboard)/allocations/AllocationDashboardV2.tsx, src/app/(dashboard)/allocations/components/StrategyBreakdownTable.tsx`.
  Phase 237 retired a different component of that name and listed it in the census' `RETIRED` array; plan 289-06 reused the name.
  Options: rename the 289 component (and its test, mount and census entries), or take the name off `RETIRED` with a dated reason.
  Introduced by 289-06 (`29b96d895`, `f5e281924`). Not run by 289-06's own verification.
- Seeded verify and N7-B PROOF-01 for plan 289-07 (see 289-07-SUMMARY.md, "Seeded verify PENDING").

## Resolved 2026-12-21 (orchestrator): S2 component renamed to `AumByStrategyTable`

`recompute-verdict-census.test.ts` lists `StrategyBreakdownTable` as a retired surface (Phase 237), and plan 289-06 reused the name for S2. The retired list is the older pinned invariant, so the 289 component was renamed instead of taking the name off the list (Rule 7). Source, tests, and the forward-facing docs (plans 08 and 13, UI-SPEC, VALIDATION, PATTERNS) now say `AumByStrategyTable`. The SUMMARYs of plans 06 and 07 keep the old name as the historical record.
