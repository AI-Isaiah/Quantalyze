---
phase: 297-dollarread
plan: 12
subsystem: release
tags: [pr-2, deploy, vercel, sentry]
requires: ["297-11"]
provides: ["PR-2 is the live production deploy; PR-3 cleared to start"]
affects: []
key-files:
  created: []
  modified: []
key-decisions:
  - "Taken by the orchestrator inline: the readings need the Sentry tools, which executors do not have."
  - "The plan's PR-number extraction (tr -dc '0-9') reads the '2' of 'PR-2' too; the digits after '#' were used."
requirements-completed: []
duration: 25min
completed: 2026-12-20
---

# Phase 297 Plan 12: PR-2 close-out Summary

**PR-2 (#1546) is what production serves: READY on its merge SHA with both Vercel signals, no migration in it, main CI green, and no signed-in dollar-read failure in Sentry since the deploy.**

## Task 1: READY on the merge SHA

- PR-2 merge SHA: 0b67834adc955717a7ff17b9f0ae9856a95e6539 (merged 2026-12-20T13:19:20Z; an ancestor of origin/main; `git diff --name-only S^ S -- supabase/migrations` is empty).
- READY line, verbatim: `sha=0b67834adc955717a7ff17b9f0ae9856a95e6539 vercel-production-deployment=1 vercel-commit-status=success` (first reading at merge time was `=0 ... pending`; re-run after the Vercel build finished).
- Production deployment created 2026-12-20T13:21:25Z by `vercel[bot]`.
- Main CI on the merge SHA: 4 workflow runs, all `success`: CI `50630360802`, Contracts `50630360675`, Workflow size `50630360626`, Main CI cancelled watcher `50632243888`.
- TODOS rule (b) on the merge commit: `TODOS.md` at `0b67834a` does not name `[285.1-CENSUS-ALIAS-BLOB]`; the CHANGELOG lines the merge adds name it (2 lines). PASS.

## Task 2: post-deploy signals

- Sentry since deploy: none
- Searched the errors dataset over the 2 h window covering the deploy for `op:readViewerAum`, `42501`, `read_strategy_dollar_figures` and the owner-arm "returned no row" capture: 0 events each. The same tool returned unrelated events over 24 h, so the empty answer is a real reading, not a broken search.
- Signed-in human check (Discovery as an approved allocator shows the AUM column with figures; /strategies shows the owner's AUM; the edit page shows it in the form): pending founder. It does not block PR-3.

## Deviations

- Orchestrator-inline, as above. No repo file changed.

## Self-Check: PASSED
