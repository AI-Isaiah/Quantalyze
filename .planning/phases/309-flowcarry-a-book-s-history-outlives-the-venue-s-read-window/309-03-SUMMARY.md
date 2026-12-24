---
phase: 309-flowcarry
plan: 03
status: complete
requirements-completed: [PROOF-01]
---

# Phase 309 Plan 03: `bridge_outcomes` stay valid and owned (PR D)

One migration, `20261224056000_bridge_outcomes_stay_valid_and_owned.sql`, with its rollback. PROD held one `bridge_outcomes` row when it merged, and that row meets the new constraints. Merged on 2026-12-23 as #1599, v0.133.162.89, after Phase 305 PR-1 and PR-2.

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

## Follow-up: the nightly outcome batch (#1659, v0.133.162.126, merged 2026-12-24)
Found while reading the batch for this plan, and shipped as its own migration, `20261224056500_outcome_batch_rescores_and_fills_windows.sql`.

- The 90- and 180-day results of strategy and voluntary-add outcomes fill. The run that wrote the 30-day result used to close the row.
- A measured outcome queues one refresh of its allocator's match scores again, and a queued refresh stops at the match-engine switch.
- Gate `test_bridge_outcome_deltas_derived.sql`: arms `W2` and `Q1`, 33 to 44 mutations, all biting.
- Not refilled: an outcome whose decision was deleted.

Applied on PROD on 2026-12-24, after that night's 03:00Z run. The first run of the new function is on 2026-12-25 at 03:00Z and has not been read yet.
