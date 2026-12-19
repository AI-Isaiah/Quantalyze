---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
plan: 04
subsystem: prod-census
tags: [provenance, series_completeness, debt-02, prod-read]
requires:
  - phase: 267
    provides: plans 267-01 to 267-03, shipped as v0.133.152.0 (#1506)
provides:
  - "the close-time PROD reading of strategy_analytics.series_completeness, marker first, in counts and classes"
  - "PR #1509 (v0.133.152.1) deleting TODOS DEF-142.2-09, opened for the coordinator to merge"
affects: []
status: complete
commits: 1
---

# Plan 267-04 Summary: the close-time PROD read closes DEBT-02

## Precondition

- PR #1506 merged as `1dd9bf4b8` (v0.133.152.0).
- Railway analytics `/health` reported `status: ok` and `git_sha: 1dd9bf4b8daeefc9651009d06119b33cc4f6e97b`, which equals the merge commit, so the ancestry check holds trivially.

## Task 1: the reading (Supabase MCP, read-only, one statement per call)

1. Marker: `which_database` named PRODUCTION.
2. Census: `total = 42`, `null_rows = 18`.
3. NULL class, one combination only: `source = csv`, `keyless = true`, `status = archived`, `computation_status = failed`, `has_dailies = false`, `has_members = false`, `n = 18`.
4. Producer evidence: `kind = compute_analytics_from_csv`, `status = failed_final`, `error_kind = permanent`, `n = 18`.

**Classification:** all 18 rows are "unproducible, no input". `compute_analytics_from_csv` has no `csv_daily_returns` rows to compute, and its job already refused each row permanently. They carry no key, so `derive_broker_dailies` does not apply. None is a composite. Task 2 was not reached. No statement was an UPDATE, INSERT, DELETE or RPC call, and no PROD write happened.

## Task 2

Not reached: Task 1 found only one class, and that class is unproducible.

## Task 3

- PR #1509 on branch `ship/267-def-142-2-09`, head `e7c7ee470`. It deletes the whole DEF-142.2-09 entry (item 9) from `TODOS.md`. It bumps `VERSION` and `package.json` to `0.133.152.1` (byte-equal) and adds a CHANGELOG entry with the reading in counts.
- Diff: `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`. Nothing under `.planning`.
- Guards: `grep -a -c -F 'DEF-142.2-09' TODOS.md` gives 0. `grep -a -c -F 'only ONE of the three producer paths validates its stamp' TODOS.md` gives 1. `critical-regressions.test.ts` passed 192.
- The coordinator merges it.

## Deviations

- None from the plan.
- Separately, an automated post-merge security review raised a MEDIUM about the read-to-stamp window. It is booked in `267-REVIEW.md` as a named limit, not fixed: a re-read narrows the window but cannot close it, and it would bring back the post-computation failure branch.
