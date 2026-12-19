# Phase 267: PROVENANCE - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-10
**Phase:** 267-provenance
**Areas discussed:** Provenance identity, DEBT-06, DEBT-02 outcome, Tests

The ROADMAP's composite re-stitch ruling has no row to apply to: PROD holds no NULL composite row. One question goes to the founder: DEBT-06's premise does not hold at HEAD (see CONTEXT.md), so whether to close it with a pinning test and no code fix is the founder's call.

## DEBT-02 outcome

| Option | Description | Selected |
|--------|-------------|----------|
| Re-run `compute_analytics_from_csv` for all 18 | Each has zero CSV rows; it would fail again and leave NULL | |
| Name the 18 rows and the reason (no input) | SC-4's named-remainder arm; no PROD write | ✓ |
| Backfill `UPDATE` | Forbidden by the TODOS entry and the ROADMAP | |

## Decided autonomously

[auto] [Provenance identity] — Q: "What structural check replaces the api_key_id null test for user_supplied?" → Selected: "positive identity: source = csv, no api_key_id, no strategy_keys members; anything else stamps nothing" (reversible technical — decided autonomously: one code site, a revert undoes it)
[auto] [Provenance identity] — Q: "What structural identity replaces the composite marker in the exclusion?" → Selected: "strategy_keys membership plus the positive identity; other _was_composite readers unchanged" (reversible technical — decided autonomously: confined to the stamp decision)
[auto] [Provenance identity] — Q: "How is the strategy_keys read failure handled?" → Selected: "fail loud, stamp nothing" (reversible technical — decided autonomously: local)
[auto] [Tests] — Q: "Where do the tests go?" → Selected: "next to each function's existing tests" (reversible technical — decided autonomously: layout only)

## Deferred Ideas

- 8 archived NULL rows carry a stale returns_series from 2026-05-27; observation only.
