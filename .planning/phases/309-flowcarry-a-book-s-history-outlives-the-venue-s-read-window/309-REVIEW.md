---
phase: 309-flowcarry
status: in_progress
---

# Phase 309 review record (MEDIUM and above)

## PR A, round 1 (gsd-code-reviewer and silent-failure-hunter, diff 46abbb6b2..29e528130)

Both found the same two, independently. No flow was found lost or counted twice.

| id | severity | finding | disposition |
|---|---|---|---|
| A-01 | MEDIUM, data integrity | The exit for fewer than two returns ignored the write floor: it deleted the first mark's row and rewrote a day below the floor | fixed (D-09) |
| A-02 | MEDIUM, data integrity | With a quiet stretch before the first mark, its row was deleted while still inside the window, once the older days aged out | fixed (D-09) |
| A-03 | recorded limit understated | A deposit made while marks were refused for longer than the window came back as that day's return | fixed (D-10), not only reworded |

## PR D (migration-reviewer and rls-policy-auditor)

| id | severity | finding | disposition |
|---|---|---|---|
| D-01 | MEDIUM | Deltas measured for one strategy stayed on a row its owner pointed at another | fixed: `bridge_outcomes_set_updated_at` clears them, arm OD12 |
| D-02 | MEDIUM, older than the phase | The nightly batch measures any strategy a client names, an unpublished one included | Phase 305's reference trigger refuses the naming; a strategy unpublished after the fact is passed to Phase 305 |
| D-03 | MEDIUM, process | Merged before Phase 305, this migration makes 305's files backdated | merge after 305 |

Both reviewers are clean on 4d0d63011. PROD holds 0 `bridge_outcomes` rows (2026-12-23).
