---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 14
subsystem: allocations page
status: complete
requirements-completed: [FX-02, FX-06]
ship_branch: ship/291-pr-ui
ship_head: 123ffe9f36591cb8885fb3748369ec3dc43d7ef3
base: 486f9f097
completed: 2026-12-24
---

# Phase 291 Plan 14: a BTC or EUR account shows its own amount and rate

The second line of an account row prints the amount and the dated rate behind its Capital, for example `0.5 BTC at $100,000.00, daily BTC close of Mar 15, 2027`. A native part that is incomplete, malformed or does not reproduce the Capital is dropped alone and the list stays.

Nothing prints until PR-B writes the four fields.

Deviations: see the corrected note at the top of the plan.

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
| N14-A | native segment after the feeds | `AumByStrategyTable.tsx` | Tests 2 failed, 41 passed (43) | BTC: the amount at the daily close and its day, after the unit and before the feeds |
| N14-B | close printed with formatUsd | `AumByStrategyTable.tsx` | Tests 1 failed, 42 passed (43) | BTC: the amount at the daily close and its day, after the unit and before the feeds |
| N14-C | no identity check | `aum-breakdown.ts` | Tests 1 failed, 42 passed (43) | a part that does not reproduce the dollar level is dropped alone: the list stays whole and one counts-only line is logged |
| N14-D | whole list null for a bad native part | `aum-breakdown.ts` | Tests 6 failed, 37 passed (43) | a part that does not reproduce the dollar level is dropped alone: the list stays whole and one counts-only line is logged |
| N14-E | no unit agreement | `AumByStrategyTable.tsx` | Tests 1 failed, 42 passed (43) | a native part in another unit than the account's prints nothing: the line never contradicts itself |
| N14-F | euro rate printed as a price | `AumByStrategyTable.tsx` | Tests 1 failed, 42 passed (43) | EUR: the amount at the ECB rate and its fixing day |

All restored, the four test files together: 169 passed (169), exit 0.
