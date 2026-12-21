---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 11
subsystem: holdings
tags: [EXPO-04, series, supersession, portfolio-exposure]
requires: [292-04]
provides:
  - SERIES_KEY_COLUMNS (local select constant in portfolio-exposure.ts)
  - fetchHoldings applies supersedeHoldings per asof day
affects: [292-12]
tech-stack:
  added: []
  patterns: ["departed keys leave before oneKeyPerAccountDay, per asof day, through the card's own helper"]
key-files:
  created: []
  modified:
    - src/lib/portfolio-exposure.ts
    - src/lib/portfolio-exposure.test.ts
    - src/lib/signed-in-dollar-census.test.ts
decisions:
  - "SERIES_KEY_COLUMNS is local; the shared KEY_IDENTITY_COLUMNS is not widened"
  - "supersedeHoldings signature matched 292-04's SUMMARY exactly: (rows, keys, accountOf) => { counted, departed }; no deviation"
metrics:
  completed: 2026-12-21
status: complete
commits: 3
plan_head_before: 7bce495a559dd4ee3dd14930c879955b42f8ece9
plan_head_after: c6098f26a
actuals:
  tokens: 9000
  tasks: 2
  commits: 3
---

# Phase 292 Plan 11: both over-time series count live keys only Summary

`fetchHoldings` now reads the three liveness columns through a local `SERIES_KEY_COLUMNS` and runs `supersedeHoldings` once per asof day, so a revoked, inactive or disconnected key's rows leave both `getNetExposureSeries` and `getAllocationSeries` on every day, through the same helper the dashboard card uses.

`commits: 3` counts the code commits (`7bce495a5..c6098f26a`) before the SUMMARY commits.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `53ec69411` | `SERIES_KEY_COLUMNS`, `supersedeHoldings` per asof day, net-series revoked-key arm, exact-union select pin |
| 2 | `61adafc2a` | allocation-series arm, honest-empty arm, sign-in-failing arm |
| fix (Rule 3) | `c6098f26a` | signed-in census resolves `SERIES_KEY_COLUMNS` |

## What changed

- `src/lib/portfolio-exposure.ts`: `SERIES_KEY_COLUMNS = \`${KEY_IDENTITY_COLUMNS}, is_active, sync_status, disconnected_at\`` (local, plus a `SeriesKeyRow` type). `fetchHoldings` selects it and pushes `supersedeHoldings(byDay.get(asof)!, keys, accountOf).counted` inside the existing per-day loop (D-03, D-11 unchanged: per day, never over the window). The direct `oneKeyPerAccountDay` import and call are gone. Module and function docblocks (D-11 paragraphs) say departed keys leave first, through the card's helper.
- `src/lib/portfolio-exposure.test.ts`: `KeyRow` and `keyRow` carry the three liveness fields (default live); the key-identity select pin is now an exact set of the shared identity columns plus the three, still with the secret-material regex, and asserts the shared constant does not carry `is_active`. New describe `292-11 EXPO-04` with four arms (below).

Task 2's three arms passed on Task 1's code as expected (both series share `fetchHoldings`); none is claimed RED against HEAD. Its RED evidence is the neuters N11-C to N11-E.

## Step 0 baselines

- `npm ci`: NOT run, by the task prompt (the worktree's `node_modules` symlinks a fresh `npm ci` install of the phase branch's lockfile). Exit line: n/a (instruction-driven skip).
- `node scripts/verify-plan-anchors.mjs <this plan>`: `claims: 8 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0.
- HEAD vitest baseline, `npx vitest run src/lib/portfolio-exposure.test.ts src/lib/holdings-supersession.test.ts`: `Test Files  2 passed (2)`, `Tests  50 passed (50)`.
- HEAD `npm run typecheck` (`tsc --noEmit`): exit 0, no output.
- `grep -a -c 'is_active' src/lib/latest-holdings-per-key.ts` at Step 0: **0**. After: 0 (shared identity columns not widened; the file is not in this plan's `files_modified`).
- `grep -a -c 'sign_in_failed' src/lib/portfolio-exposure.test.ts` at Step 0: 0; after: 1 (EXPECT greater than the Step 0 count).
- AGENTS.md: no Next API was added (server TS inside the existing read), so `node_modules/next/dist/docs/` was not consulted.

## Acceptance greps (after)

- `grep -a -c 'SERIES_KEY_COLUMNS' src/lib/portfolio-exposure.ts` = 2 (HEAD 0).
- `grep -a -c 'oneKeyPerAccountDay(' src/lib/portfolio-exposure.ts` = 0 (HEAD 1). The name survives only in two docblock sentences, without a call paren.
- `npx eslint --no-cache src/lib/portfolio-exposure.ts src/lib/portfolio-exposure.test.ts` exit 0.

## Tests added (hand-typed expectations, arithmetic in the test comments)

World: K1 live (binance, own account) wrote 300 on 07-02 and 400 on 07-03; K2 revoked (`is_active` false, `sync_status` "revoked", `disconnected_at` set; its own account, so the account rule alone would keep it) wrote 700 on 07-01.

- `a revoked key's old rows are not in the net series`: points on 07-02 (300/300) and 07-03 (400/400) only, no gaps.
- `a revoked key's old rows are not in the allocation series`: points on 07-02 and 07-03 only, one binance venue weight 1 each.
- `a series left with no day after the filter is the honest empty shape`: only a revoked key's rows gives `{ points: [], gaps: [] }` from both reads.
- `a sign-in-failing key stays in the series`: `sync_status` "sign_in_failed", `is_active` true, `disconnected_at` null keeps 250 and 350 in both series.

## PROOF-01 records

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/292-p11/` (`pe.bak`, `pet.bak` before Task 1's neuters; `pe2.bak`, `pet2.bak` before Task 2's). Each neuter: edit, run, record RED, `cp` the backup back, `cmp` (all printed `CMP_OK`), GREEN. Command for all: `npx vitest run src/lib/portfolio-exposure.test.ts`.

- **Pre-fix RED (Task 1 Step 1, tests written, source at HEAD).** `× the key-identity read (T-170.4-40): the per-key reader's identity columns, owner-scoped, on the user client`, `× a revoked key's old rows are not in the net series`, `Tests  2 failed | 37 passed (39)`. The fix then gave `Test Files  2 passed (2)`, `Tests  51 passed (51)` (with `holdings-supersession.test.ts`). This is the SC-4 evidence: the revoked-key net arm failed first on HEAD.
- **N11-A** (`portfolio-exposure.ts`: the loop calls `oneKeyPerAccountDay` directly again). RED: `× a revoked key's old rows are not in the net series`, `Tests  1 failed | 38 passed (39)`. Restored, `CMP_OK`. GREEN: `Tests  39 passed (39)`.
- **N11-B** (`SERIES_KEY_COLUMNS` drops the three columns). RED: `× the key-identity read (T-170.4-40): the per-key reader's identity columns, owner-scoped, on the user client`, `Tests  1 failed | 38 passed (39)`. Restored, `CMP_OK`. GREEN: `Tests  39 passed (39)`.
- **N11-C** (rows filtered by `keyNeedsAttention(k) || !k.is_active` instead of the helper's partition, so sign-in-failing keys drop too). RED: `× a sign-in-failing key stays in the series (keyNeedsAttention is not the filter)`, `Tests  1 failed | 41 passed (42)`. Restored, `CMP_OK`. GREEN: `Tests  42 passed (42)`.
- **N11-D** (a neutered copy of `fetchHoldings` calling `oneKeyPerAccountDay` directly, and `getAllocationSeries` reading through it). RED: `× a revoked key's old rows are not in the allocation series`, `× a series left with no day after the filter is the honest empty shape`, `Tests  2 failed | 40 passed (42)`. Restored, `CMP_OK`. GREEN: `Tests  42 passed (42)`. The honest-empty arm also bites here because the old path keeps the lone revoked key's rows. The net arms stay green, as expected: only the allocation read was rerouted.
- **N11-E** (both reads' empty path returns one zero point dated today instead of no points). RED: `× a series left with no day after the filter is the honest empty shape`, `× honest-empty: zero rows → { points: [], gaps: [] } (no fabricated point)`, `× honest-empty: zero rows → { points: [], gaps: [] }`, `Tests  3 failed | 39 passed (42)`. Restored, `CMP_OK`. GREEN: `Tests  42 passed (42)`. The neuter is one zero point rather than one per window day; it falsifies the same arm either way.

## Final gates

- `npx vitest run src/lib/portfolio-exposure.test.ts src/lib/holdings-supersession.test.ts`: `Test Files  2 passed (2)`, `Tests  51 passed (51)` after Task 1; the Task 2 file alone is `Tests  42 passed (42)`.
- `npx tsc --noEmit`: exit 0, no output.
- `npm run lint`: every check printed OK through the last one (`check-demo-credential-digests ... 0 matches`) with no error line and no ELIFECYCLE.
- Wider gate `npx vitest run src/lib "src/app/(dashboard)/allocations"` (run with `--testTimeout=60000`, machine at load average about 21): 12471 of 12534 tests passed first run, 6 files failed. Re-run alone at a 120 s timeout: 4 of the 6 files passed (load timeouts). `RiskTabPanel.book-series.test.tsx` failed in the 6-file concurrent re-run and passed alone (3/3): a load flake. `src/lib/signed-in-dollar-census.test.ts` failed for a REAL reason caused by this plan (below) and passes after the fix (37/37). A first run at the default 5 s timeout had 179 failures, all load timeouts: the two files sampled (`queries.audit-2026-05-07`, `scenario-backbone-gates`) pass 49/49 at 60 s.
- `npx tsc --noEmit` after the census fix: exit 0. `npx eslint --no-cache` on the census file: exit 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The signed-in dollar census could not resolve the series key read's new constant**
- **Found during:** the wider gate run after Task 2.
- **Issue:** `src/lib/signed-in-dollar-census.test.ts` listed `portfolio-exposure.ts` under the non-literal select argument `KEY_IDENTITY_COLUMNS`. The read now passes `SERIES_KEY_COLUMNS`, so the census failed by name: "a non-literal select argument on api_keys (SERIES_KEY_COLUMNS) is not in NONLITERAL_READS". The file is not in the plan's `files_modified`; the failure is caused directly by this plan's change.
- **Fix:** split the shared entry: `latest-holdings-per-key.ts` keeps `KEY_IDENTITY_COLUMNS`; `portfolio-exposure.ts` gets a `SERIES_KEY_COLUMNS` entry that resolves the constant's own template against the identity constant from source, so the full nine-column text is still judged by the census. Neuter (byte backup `census.bak`/`pe3.bak`, `cmp` restore `CMP_OK`): adding an unresolvable `${MYSTERY}` interpolation to `SERIES_KEY_COLUMNS` made `every RESOLVERS and NONLITERAL_READS entry resolves from source` and `no signed-in read of strategies or strategy_analytics names a dollar-valued column, a wildcard or an empty select` fail (`Tests  2 failed | 35 passed (37)`); restored, 37/37.
- **Files modified:** `src/lib/signed-in-dollar-census.test.ts`
- **Commit:** see Commits table.

`npm ci` was skipped by the dispatch prompt's instruction, not by choice.

## Known limits reported (recorded, not fixed here)

- On the charts, an interior removed day becomes a gap span, while a leading or trailing removed run shortens the series with no marker.
- A rotated account loses its pre-rotation history in the charts while the equity curve keeps it through `departedHistoryInclusion` (the cost of the plain reading; alternatives (a) and (b) in CONTEXT).

## Known Stubs

None.

## Threat Flags

None. The key read selects three more columns of the owner's own `api_keys` rows on the same user client, same RLS and `.eq("user_id")`; the select pin still fails the secret-material regex (T-292-14, N11-B). T-292-30 is mitigated by N11-A and N11-D, with sign-in-failing keys kept by N11-C.

## Self-Check: PASSED
