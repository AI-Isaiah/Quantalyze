---
phase: 308-truepanels
plan: 03
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 03: the 64 missing days (PR #1588)

A guarded copy from the twin on the same OKX account. The dry run on PROD on 2026-12-22 read 64 missing days and both guards true.

| | before | after |
|---|---|---|
| headline from | 23 May | 23 February |
| CAGR | -37.3% | -28.0% |
| volatility | 36.5% | 30.8% |
| Sharpe | -1.10 | -0.91 |

The before column reproduces the stored figures to 15 digits. No MT5 figure moves.

## PROOF-01
`copy-sparse-twin-days-sql-exec.test.ts` runs the real files on a throwaway PostgreSQL: 8 passed. Five changed states (a changed twin value, a changed target row, a missing day too few or too many, an absent strategy) each write nothing. The same arms passed with PROD's exact bytes.
