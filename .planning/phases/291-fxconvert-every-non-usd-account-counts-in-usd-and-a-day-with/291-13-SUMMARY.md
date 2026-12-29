---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 13
subsystem: allocations page
status: complete
requirements-completed: [FX-06]
ship_branch: ship/291-pr-ui
ship_head: 123ffe9f36591cb8885fb3748369ec3dc43d7ef3
base: 486f9f097
completed: 2026-12-24
---

# Phase 291 Plan 13: the AUM headline names each account its latest day leaves out

The line under the AUM figure prints one sentence per missing price and day, euro first, and a screen reader hears it with the figure. The old dated note left the page in the same change. The seed helper gained the incomplete-day book, and the reflow and axe specs use it.

Plans 13 and 14 are one commit on the ship branch, because they share the table and the seed.

Deviations: see the corrected note at the top of the plan.

Review (code and silent failures, 2026-12-24): nothing at MEDIUM or above caused by this plan. Two MEDIUM faults were already on `main`. The returns of a Bybit account without a price for its BTC or euros are fixed in their own PR (`ship/bybit-short-base`). The wrong reason for an account that stopped answering is fixed in PR-B.

**HELD by P-12:** PR-UI merges after the last 155.2 check, before PR-B (#1576) or in the same run.

## Checks

- RED on the code before the change, five test files: 30 failed, 226 passed, the new arms being the failures.
- GREEN: 979 passed in 34 test files; `tsc` clean; `eslint` clean on the touched files. After the rebase onto 0.133.162.152: 490 passed in 8 test files, `tsc` clean.
- The nine new e2e titles are listed by `playwright --list`. They have not run: they need the seeded CI lane.
- Not run locally: the full vitest suite. CI runs it on the PR.

## PROOF-01

Each defect was put into the real file, its test file run, and the file restored from a byte copy and compared.

| Id | Defect | File | Result | First failing test |
| --- | --- | --- | --- | --- |
| N13-A | btc groups first | `GlancePanel.tsx` | Tests 2 failed, 56 passed (58) | R-1: one sentence per input and day, each with its own day and never the As-of day, earlier day first |
| N13-B | group by input only | `GlancePanel.tsx` | Tests 1 failed, 57 passed (58) | R-1: one sentence per input and day, each with its own day and never the As-of day, earlier day first |
| N13-C | line on a refused AUM | `GlancePanel.tsx` | Tests 1 failed, 57 passed (58) | a refused AUM prints its caption and no incomplete line |
| N13-D | unknown input read as btc | `GlancePanel.tsx` | Tests 1 failed, 57 passed (58) | OI-6: an unknown input yields no sentence, in either unit's words, and its S2 row still names the day |
| N13-E | the old note prints the latest day too | `AllocationDashboardV2.tsx` | Tests 5 failed, 20 passed (25) | G8: an account left out of the latest day is named once, in the AUM headline, and the old note is gone |
| N13-F | describedby drops the line | `GlancePanel.tsx` | Tests 1 failed, 57 passed (58) | the figure is described by its stamp and then the line; the glyph is hidden from a screen reader |

All restored, the four test files together: 169 passed (169), exit 0.
