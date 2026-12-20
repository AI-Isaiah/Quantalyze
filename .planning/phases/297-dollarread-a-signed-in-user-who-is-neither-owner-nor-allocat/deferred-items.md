# Phase 297 deferred items

## From plan 08 (2026-12-20)

- `src/__tests__/baseline-content-drift-allowlist.test.ts` > `[WR-C] a PARTIAL drop out of the corpus is a MEASURE_FAIL > RATCHET: COMPARED_FLOOR equals what the REAL corpus compares` is red on `phase-297-dollarread`:
  `the real corpus now compares 155 function(s) but COMPARED_FLOOR is pinned at 154`.
  Cause: PR-1's migration added `public.read_strategy_dollar_figures`, so the compared corpus grew by one function. Out of scope for plan 08 (a readers-only plan, nothing under `supabase/` or `scripts/`). It belongs to whoever owns PR-1's baseline bookkeeping (the re-dump or the floor constant, in the same commit as the change that moved it).
