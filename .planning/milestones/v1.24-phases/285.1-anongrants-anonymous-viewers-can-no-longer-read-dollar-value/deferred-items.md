# Deferred items, phase 285.1

## Plan 01 (found 2026-12-14, out of scope, not caused by this phase)

Both fail identically at `8c45bf65e` (before plan 01's commits) in a detached throwaway worktree: 6 failed, 24 passed.

- `src/lib/factsheet/compute.conventions.test.ts`: 2 frozen snapshots mismatch (fixtures B and C of the byte-identical `compute()` pin).
- `src/lib/upstash-ratelimit.pin.test.ts`: 4 wire-form assertions fail (EVALSHA versus EVAL on the NOSCRIPT fallback and the reset script).

A third file failed once in the first broad run and was green in the second, so it was a load flake.
  status: acknowledged
