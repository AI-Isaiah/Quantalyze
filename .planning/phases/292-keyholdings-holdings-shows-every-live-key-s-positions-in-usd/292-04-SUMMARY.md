---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 04
subsystem: holdings
tags: [EXPO-04, FIND-06, holdings, supersession, historyGate]
requires: []
provides:
  - supersedeHoldings(rows, keys, accountOf) => { counted, departed }
  - MyAllocationDashboardPayload.departedHoldings?
affects: [292-05, 292-06, 292-07, 292-08, 292-11]
tech-stack:
  added: []
  patterns: ["partition by isLiveKey BEFORE oneKeyPerAccountDay", "fingerprint rows built from every key before the display filter"]
key-files:
  created:
    - src/lib/holdings-supersession.ts
    - src/lib/holdings-supersession.test.ts
  modified:
    - src/lib/queries.ts
    - src/lib/queries.holdings-per-key.test.ts
    - src/lib/queries.my-allocation.test.ts
    - src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx
    - src/app/(dashboard)/allocations/lib/history-gate.ts
    - src/app/(dashboard)/allocations/lib/history-gate.test.ts
    - src/app/(dashboard)/allocations/lib/live-holdings-summary.ts
decisions:
  - "holdingsSummary holds live keys only; departed keys' last rows travel in departedHoldings, which no total reads"
  - "historyGate counts holdingsSummary plus departedHoldings, so its behaviour is unchanged"
metrics:
  duration: "resumed run after a network outage; first executor killed mid-Task-2"
  completed: 2026-12-20
status: complete
commits: 2
plan_head_before: 90e1ce4033f6202e94a00b9d99179ba3f3ea63f2
plan_head_after: 5e35eca80d2906c44a9cad6e1cbbd6e155635cf0
actuals:
  tokens: 40000
  tasks: 2
  commits: 2
---

# Phase 292 Plan 04: live keys only in holdingsSummary Summary

One shared helper, `supersedeHoldings`, drops a revoked, inactive or disconnected key's rows from `holdingsSummary` before the account-day rule runs. Those rows now travel in `departedHoldings`, which no total reads. The Scenario fingerprint is untouched.

`commits: 2` is the count of code commits measured before this SUMMARY's own commit. `plan_head_after` is the last code commit.

## Resumed after outage

The first executor was killed mid-Task-2 by a network outage (EHOSTUNREACH). This run inherited:
- commit `be2679772` (Task 1, complete: all Task 1 acceptance greps and the 3-file vitest gate verified GREEN at start), and
- an uncommitted `history-gate.test.ts` (+28 lines, the two new gate arms), kept and committed unchanged.

Nothing was reset, amended, stashed or discarded. The dead executor had recorded no PROOF-01 neuters, so every one (N4-A to N4-H) was run here against the committed code.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `be2679772` | `supersedeHoldings` helper, derive change, FIND-06 and helper arms, SC-1 agreement re-pins |
| 2 | `5e35eca80` | `historyGate` counts departed rows, `queries.my-allocation` re-pins with discriminating arms, `excludedNotConnected` comment |

## What changed

- `src/lib/holdings-supersession.ts` (new): partition by `isLiveKey` first, then `oneKeyPerAccountDay` on the live rows. An absent key is never departed, so `strictAccountOf`'s `HoldingsIdentityError` stays loud. `keys` requires all three liveness fields.
- `src/lib/queries.ts`: `holdingsFingerprintRows` still built from every key, then `supersedeHoldings`; one local `toSummaryRow` mapper feeds `holdingsSummary` and the new `departedHoldings`; two stale comments corrected.
- `history-gate.ts`: `bookEmpty` counts `holdingsSummary` plus `departedHoldings`.
- `queries.my-allocation.test.ts`: four arms re-pinned (RT1 weighted, RT1 `disconnected_at`, C1 regression, AUM-04 [6]). Each asserts the live sum AND a non-empty hand-typed departed sum (30_000 / 20_000; 105_000 / 20_000). Rival "leaked" blends take hand-typed rows (`handRow`) instead of `result.holdingsSummary`, which no longer carries the departed key, so they can still diverge.

## Step 0 baseline note

`npm ci` was not run (the plan worktree symlinks the main checkout's `node_modules`, lockfile byte-identical; the task prompt forbids it). The previous executor recorded no HEAD baseline. At the end of this run the plan's gates show: the three Task 1 files 3/3 passed (47 tests); the four Task 2 files 4/4 passed (421 tests); `npx vitest run src/lib "src/app/(dashboard)/allocations" src/app/api/allocator/scenario` gives 536 of 537 files and 12667 tests passed, the one failing file being unrelated (see Deferred Issues). `npx tsc --noEmit` exit 0 with no output; `npm run lint` exit 0; `npx eslint --no-cache` on the five edited source files and the re-pinned test exit 0. The second verify command (scenario contract files byte-unchanged against the merge base) exits 0. Reader gate `grep -a -c -E 'supersedeHoldings|isLiveKey' src/lib/latest-holdings-per-key.ts` is 0.

AGENTS.md: no Next API was added (server TS inside the existing read), so `node_modules/next/dist/docs/` was not consulted.

## PROOF-01 records

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/292-p04/` (`hs.bak`, `queries.bak`, `lhpk.bak`, `gate.bak`). Each neuter: edit, run, record RED, `cp` the backup back, `cmp` (all printed `CMP_OK`), GREEN.

- **N4-A** (`holdings-supersession.ts`: `oneKeyPerAccountDay` first, partition after). `npx vitest run src/lib/holdings-supersession.test.ts`. RED: `× a departed key that would win the account-day tie does not take the live key's rows` , `Tests  1 failed | 11 passed (12)`. Restored, `CMP_OK`. GREEN: `Tests  12 passed (12)`.
- **N4-B** (partition treats every key as live: `keys.filter((k) => false && !isLiveKey(k))`). RED: `× is_active false`, `× sync_status revoked`, `× disconnected_at set`, `× a departed key that would win the account-day tie does not take the live key's rows`, `Tests  4 failed | 8 passed (12)`. Restored, `CMP_OK`.
- **N4-C** (absent key treated as departed). RED: `× a key absent from the key list stays counted`, `× an absent key's rows still reach accountOf, so its identity failure stays loud (HOLD-01)`, `Tests  2 failed | 10 passed (12)`. Restored, `CMP_OK`. GREEN: `Tests  12 passed (12)`.
- **N4-D** (`queries.ts`: `holdingsFingerprintRows` built from `supersedeHoldings(...).counted`). `npx vitest run src/lib/queries.holdings-per-key.test.ts`. RED: `× the fingerprint rows keep EVERY contributing key's tokens (the RPC's contributing set)`, `× holdingsFingerprintRows still holds every key`, `Tests  2 failed | 15 passed (17)`. Restored, `CMP_OK`.
- **N4-E** (`queries.ts`: `perKeyRows` straight to `oneKeyPerAccountDay`, no departed rows). `npx vitest run src/lib/queries.holdings-per-key.test.ts "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"`. RED: `× FIND-06: a revoked key's rows are not in holdingsSummary`, `× departedHoldings rows carry the same shape as holdingsSummary rows`, `× a key whose sign-in is failing is live: its rows stay in the total`, `× the partial-read note leaves the page with the departed key's rows`, `× Holdings: only the live key's BTC spot row is in the table, total 40000 (EXPO-04)`, `× Open Positions: only the live key's swap row is in the table, no untrusted note (EXPO-04)`, `× the departed key's row leaves the card and both table totals`, `× the 167.1 marker, degrade branch: ...`, `× the 167.1 marker, narrowed branch (what production runs): ...`, `Tests  9 failed | 26 passed (35)`. Restored, `CMP_OK`; GREEN: 3 files, 47 tests passed.
- **N4-H** (guard mutation, byte copy of `src/lib/latest-holdings-per-key.ts`: import `isLiveKey` and filter the reader's `keys` read). Reader gate `grep -a -c -E 'supersedeHoldings|isLiveKey'` on the neutered copy: **2** (the plan expected 1; `grep -c` counts lines and the edit adds an import line and a filter line; non-zero, so the gate goes RED either way). Vitest arms turned red by the edit: none (`src/lib/latest-holdings-per-key.test.ts` 95 passed). Restored, `CMP_OK`; gate count back at **0**.
- **N4-F** (`history-gate.ts`: `departedHoldings` dropped from `bookEmpty`). RED: `× an allocator whose only keys are departed keeps its ready history`, `Tests  1 failed | 19 passed (20)`. Restored, `CMP_OK`. GREEN: `Tests  20 passed (20)`.
- **N4-G** (derive neutered as N4-E; `queries.my-allocation.test.ts`). RED: `× RT1 parity: a revoked key with STALE per-key dailies + holdings is EXCLUDED from the live-book baseline blend ...`, `× RT1 parity, disconnected_at axis: ...`, `× C1 regression: a revoked-but-active key ...`, `× AUM-04 [6]: with the book-entry gate TRUE, ...`, `Tests  4 failed | 244 passed (248)`. Restored, `CMP_OK`. GREEN: `Tests  248 passed (248)`. (Before the re-pin the same neuter left all 248 green, which is why the re-pin's departed-sum arms were needed.)

## Deviations from Plan

None in code scope. Two notes:
- **N4-H count** recorded as 2, not the expected 1 (line count of a two-line neuter); the plan's invariant (0 on the real reader) holds.
- Step 0 baselines were not captured at the pre-plan HEAD by the dead executor; the end-state gates above have zero failures that touch this plan, so there is nothing to diff against.

## Deferred Issues (out of scope, not fixed)

- `src/lib/upstash-ratelimit.pin.test.ts` fails 4 tests (`EVALSHA`/`EVAL` wire-form pins). It touches none of the files this plan edits (the plan's diff is the nine files listed above) and concerns the `@upstash/ratelimit` version in the symlinked `node_modules`. Not investigated further.

## Known limits reported (from the plan, unchanged)

- The scenario commit's persisted `size_at_decision_usd` still sums departed keys' rows (SQL `contributing` CTE contract; needs a migration; CONTEXT Deferred Ideas).
- Reader supersession when a departed key's reading is strictly newer than a live sibling's on one account is routed to Phase 295 (KEY-04); latent on PROD; no test asserts it as desired.
- A departed key's partial-read note leaves the page with its rows (`shownKeyIds` is live-only).
- The Scenario composer's disclosure parts (`excludedUntrusted`, not-connected) lose departed keys' holdings.
- `mandate-gates.ts` `minAumGate` has no production caller and `book-risk-input.ts` never gave a departed key a risk weight; neither moves.
- Both over-time series still count departed keys until 292-11 lands; this plan alone does not ship.

## 155.2 classification

PR-C, HELD under CONTEXT's 155.2 test ("a total that includes one"): one PROD book holds both departed and live MT5 rows, so its holdings total and Scenario default weights move, though no MT5 row's own value moves. The coordinator may rule the narrower reading instead. PR-C is stacked on PR-A and ships only with 292-04, 05, 06, 07, 08 and 11.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change.

## Self-Check: PASSED

Files found: `src/lib/holdings-supersession.ts`, `src/lib/holdings-supersession.test.ts`. Commits `be2679772` and `5e35eca80` are ancestors of HEAD.
