---
phase: 309-flowcarry
plan: 03
status: complete
requirements-completed: [PROOF-01]
---

# Phase 309 Plan 03: `bridge_outcomes` stay valid and owned (PR D)

One migration, `20261224010000_bridge_outcomes_stay_valid_and_owned.sql`, with its rollback. PROD held no `bridge_outcomes` row on 2026-12-23. It merges after Phase 305 PR-1 and PR-2, on which its branch is stacked.

## What changed
- A deleted voluntary decision leaves its outcome with the former decision id, which the kind CHECKs now accept.
- The 365-day limit on `allocated_at` counts from the day of recording.
  The outcome route still counts from today, so posting an old outcome again is refused there. No page offers that edit. Booked as `309-OUTCOME-EDIT-DATE-LIMIT`.
- `authenticated` writes the nine columns `POST /api/bridge/outcome` sends; `anon` writes none.
- `bridge_outcomes_set_updated_at` clears measured deltas on a changed strategy or decision.

## Phase 305's trigger
`guard_strategy_reference` runs before insert and on a changed `strategy_id`. It returns early without a signed-in user, and its own gate writes only granted columns, so the two do not meet.

## PROOF-01
`node scripts/mutation-runner/run.mjs --file supabase/tests/test_bridge_outcomes_decision_delete_cascade.sql` printed `arms: 12/12/0`, `biting: 12`; baseline and restore legs green.

| Mutation | RED arm |
|---|---|
| the rejected-kind CHECK loses the former decision id | OD9 |
| the client is granted the holding ref as well | OD10 |
| the 365 days count from today again | OD11 |
| a changed strategy no longer clears the measurement | OD12 |

migration-reviewer and rls-policy-auditor: clean on 4d0d63011.

VAC-04 stopped the PR until the migration acknowledged PROD's body of `bridge_outcomes_set_updated_at`. It was read on PROD on 2026-12-23 and equals the committed copy line for line.
