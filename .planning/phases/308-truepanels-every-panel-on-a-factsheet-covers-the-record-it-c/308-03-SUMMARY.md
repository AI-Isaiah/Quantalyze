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

## PROOF-01, overview
`copy-sparse-twin-days-sql-exec.test.ts` runs the real files on a throwaway PostgreSQL: 8 passed. Five changed states (a changed twin value, a changed target row, a missing day too few or too many, an absent strategy) each write nothing. The same arms passed with PROD's exact bytes.

## PROOF-01, verbatim
Each edit was made on a file with a byte copy beside it. The file was put back with `cp` and `cmp` was silent. Long lines are cut where the log cut them.

**supabase/migrations/20261223020000_copy_sparse_twin_days.sql**
```
edit:    = 'b5c7d06d22c735c01b29bd0026ee1a98' => = 'b5c7d06d22c735c01b29bd0026ee1a98' IS NOT NULL
command: npx vitest run src/__tests__/copy-sparse-twin-days-sql-exec.test.ts --maxWorkers=2
RED:     Tests  1 failed | 7 passed (8)
RED:     FAIL  |jsdom| src/__tests__/copy-sparse-twin-days-sql-exec.test.ts > the copy of the missing twin days, executed > writes nothing, and does not fail, when a twin value differs
RED:     AssertionError: expected [ Array(90) ] to deeply equal [ Array(24) ]
```

**supabase/migrations/20261223020000_copy_sparse_twin_days.sql**
```
edit:    = 'f53f5707be5e4630200c02f04f28bfee' => = 'f53f5707be5e4630200c02f04f28bfee' IS NOT NULL
command: npx vitest run src/__tests__/copy-sparse-twin-days-sql-exec.test.ts --maxWorkers=2
RED:     Tests  1 failed | 7 passed (8)
RED:     FAIL  |jsdom| src/__tests__/copy-sparse-twin-days-sql-exec.test.ts > the copy of the missing twin days, executed > writes nothing, and does not fail, when a stored target value differs
RED:     AssertionError: expected [ Array(90) ] to deeply equal [ Array(24) ]
```

**supabase/migrations/down/20261223020000-rollback.sql**
```
edit:       AND float8send(o.daily_return) = float8send(t.daily_return) => 
command: npx vitest run src/__tests__/copy-sparse-twin-days-sql-exec.test.ts --maxWorkers=2
RED:     Tests  1 failed | 7 passed (8)
RED:     FAIL  |jsdom| src/__tests__/copy-sparse-twin-days-sql-exec.test.ts > the copy of the missing twin days, executed > the rollback removes the copied rows and keeps one that was rewritten since
RED:     AssertionError: expected [ '2026-02-23 0000000000000000', …(1) ] to have a length of 25 but got 2
```

**After the last restore**
```
command: npx vitest run src/__tests__/copy-sparse-twin-days-sql-exec.test.ts --maxWorkers=2
GREEN:   Tests  8 passed (8)
```
