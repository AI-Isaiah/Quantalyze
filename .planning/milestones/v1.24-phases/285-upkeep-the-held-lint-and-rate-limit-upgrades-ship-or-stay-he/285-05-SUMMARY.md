---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 05
subsystem: frontend-lint
tags: [react-hooks, eslint, async-loaders, LINT-01]
requires: []
provides:
  - eight async-loader components clean under eslint-plugin-react-hooks 7.1.1 (16 errors to 0)
affects: [285-08]
tech-stack:
  added: []
  patterns:
    - "P2: fetch inside the effect behind a per-effect cancelled flag, retry by attempt bump"
    - "P3: reset state during render keyed on a previous-value state"
    - "P10: lazy useState(() => Date.now()) clock refreshed after the await"
key-files:
  created: []
  modified:
    - src/components/admin/MatchQueueIndex.tsx
    - src/components/admin/MatchEvalDashboard.tsx
    - src/components/admin/ComputeJobsTable.tsx
    - src/components/connect/KeyPermissionBadge.tsx
    - src/components/portfolio/PortfolioImpactPanel.tsx
    - src/components/strategy/ApiKeyManager.tsx
    - src/app/(dashboard)/allocations/widgets/outcomes/OutcomesWidget.tsx
    - src/components/admin/AllocatorMatchQueue.tsx
decisions:
  - "AllocatorMatchQueue keeps an awaitable load() with loadIdRef; the effect takes its own loadIdRef id so a handler load that starts mid-read wins"
  - "u, d, r and the detail pane's KEEP / SKIP check readOnly inline instead of through guard (react-hooks/refs rejects a ref-reading closure handed to guard)"
  - "A key or allocator change resets state during render (P3) where the old effect reset it synchronously"
metrics:
  duration: "about 40 min"
  completed: 2026-12-08
status: complete
actuals:
  tokens: 16800
  tasks: 3
  commits: 3
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: 1a57b1296763bcbe233aec17260004976f7fa2cd
---

# Phase 285 Plan 05: Async-loader lint fixes (LINT-01 part C2) Summary

Eight async-loader components now fetch inside their effects, set state only after an `await` behind a per-effect `cancelled` flag, and retry through an `attempt` bump. The harness reading went from 16 errors to 0 with no test edited, no suppression and no timer.

BASE (`plan_head_before`): `417a270bc006b45716d1f7d33258a15654a376ea`. This plan did not touch VERSION, CHANGELOG.md, package.json or eslint.config.mjs.

## Commits

| Task | Commit | Files |
|------|--------|-------|
| 1 (tracer) | 79e3c4ead | MatchQueueIndex, MatchEvalDashboard, ComputeJobsTable |
| 2 | 064f38b99 | KeyPermissionBadge, PortfolioImpactPanel, ApiKeyManager, OutcomesWidget |
| 3 | 1a57b1296 | AllocatorMatchQueue |

## Harness (scratch, nothing added to the repo)

The scratch gate scripts live in `<session-scratchpad>/p285-05/`: `eslint.config.mjs` (react-hooks 7.1.1 recommended rules, typescript-eslint parser from the worktree), `check.sh`, `suppress-gate.sh`. The plugin copy at `<session-scratchpad>/hooks71/` was reused read-only (version 7.1.1 confirmed); no install ran.

### Pre-fix reading (PROOF-01 RED, before any edit)

```
react-hooks: files=8 errors=16 warnings=0
src/app/(dashboard)/allocations/widgets/outcomes/OutcomesWidget.tsx:346 react-hooks/set-state-in-effect
src/components/admin/AllocatorMatchQueue.tsx:244 react-hooks/set-state-in-effect
src/components/admin/AllocatorMatchQueue.tsx:393 react-hooks/refs
src/components/admin/AllocatorMatchQueue.tsx:402 react-hooks/refs
src/components/admin/AllocatorMatchQueue.tsx:411 react-hooks/refs
src/components/admin/AllocatorMatchQueue.tsx:463 react-hooks/purity
src/components/admin/AllocatorMatchQueue.tsx:714 react-hooks/refs
src/components/admin/AllocatorMatchQueue.tsx:717 react-hooks/refs
src/components/admin/ComputeJobsTable.tsx:170 react-hooks/set-state-in-effect
src/components/admin/ComputeJobsTable.tsx:205 react-hooks/purity
src/components/admin/MatchEvalDashboard.tsx:95 react-hooks/set-state-in-effect
src/components/admin/MatchQueueIndex.tsx:84 react-hooks/set-state-in-effect
src/components/connect/KeyPermissionBadge.tsx:235 react-hooks/set-state-in-effect
src/components/connect/KeyPermissionBadge.tsx:423 react-hooks/purity
src/components/portfolio/PortfolioImpactPanel.tsx:242 react-hooks/set-state-in-effect
src/components/strategy/ApiKeyManager.tsx:668 react-hooks/set-state-in-effect
```

### Final reading (all eight, HEAD 1a57b1296)

```
react-hooks: files=8 errors=0 warnings=0
suppress-gate: files=8 new=0 timers=0
```

Project-config `npx eslint --no-cache --max-warnings 0` on the eight files exits 0. `npx tsc --noEmit` exits 0.

## Consumer test list (union, every one run after the last edit)

Run as one vitest invocation after the final commit: 43 files, 1002 tests, all passed, none edited.

- MatchQueueIndex: `src/components/admin/MatchQueueIndex.test.tsx`
- MatchEvalDashboard: `src/components/admin/MatchEvalDashboard.test.tsx`
- ComputeJobsTable: `src/components/admin/ComputeJobsTable.test.tsx`
- KeyPermissionBadge: `src/components/connect/KeyPermissionBadge.test.tsx`, `src/app/(dashboard)/strategies/[id]/edit/page.test.tsx`, and 11 `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.*.test.tsx` files
- PortfolioImpactPanel: `src/components/portfolio/PortfolioImpactPanel.test.tsx`, `src/components/portfolio/portfolio.signed-zero.test.tsx`
- ApiKeyManager: `src/components/strategy/ApiKeyManager.test.tsx`, `ApiKeyManager.poll.test.tsx`, the edit page test above
- OutcomesWidget: `OutcomesWidget.v2.test.tsx`, `outcomes.test.tsx`, `OutcomesWidget.boundary.test.tsx` (under `src/app/(dashboard)/allocations/widgets/outcomes/`), `src/app/(dashboard)/allocations/allocations.signed-zero.test.tsx`
- AllocatorMatchQueue: `src/components/admin/AllocatorMatchQueue.test.tsx`, `SendIntroPanel.test.tsx`, `CandidateDetail.test.tsx`, `src/app/(dashboard)/admin/match/[allocator_id]/page.metadata.test.tsx`, `src/__tests__/figure-parity-pages.test.tsx`

`git log --format=%h BASE..HEAD -- src/components/admin/AllocatorMatchQueue.test.tsx` prints nothing.

## What changed per file

- **MatchQueueIndex**: RESEARCH P2. `attempt` state, `reload()` sets loading, clears error and bumps `attempt`; the effect fetches in a named async function behind `cancelled`. The 503 migration message, `body.error ||` fallbacks and the `finally` loading-off (guarded) are unchanged. Both handlers call `reload()`.
- **MatchEvalDashboard**: P2 plus a request key `lookback|partnerTag|attempt` compared with the key of the last settled request, so `loading` and `error` are derived and a dependency change shows the spinner with no synchronous setState. Retry bumps `attempt`. The 424 venue-outage arm is unchanged.
- **ComputeJobsTable**: a module-level pure `requestJobsPage`. Page one runs inside an effect keyed on both filters and a `refreshTick`; the 10 s interval callback sets loading and error and bumps the tick; the filter handlers reset `offset` to 0 and set loading and error; `loadMore` keeps its own handler path. The kind-facet read also moved inline into its own effect with a `cancelled` flag (a render-scope `fetchKinds` was flagged next, Pitfall 1), which replaces `kindsRequestRef` latest-wins one for one, and the `console.error` stays before the staleness check as before. The clock is `useState(() => Date.now())` refreshed after each page lands.
  - `Date.now()` lines: 129 (lazy initialiser), 147 (page-one setter after the await), 237 (`loadMore` setter after the await).
- **KeyPermissionBadge**: the probe is in the effect behind `cancelled` (replaces `mountedRef`); `recheck()` keeps the invalidations in the existing order with the B-27 / 164.5.4-D3 comments verbatim, then bumps `attempt`. A different `apiKeyId` invalidates every verdict during render (P3), because the old effect did it on a key change. The "Detected ... ago" clock is captured when permissions land.
- **PortfolioImpactPanel**: the effect owns the `AbortController` and aborts in cleanup (`abortRef` removed, nothing else read it). Retry sets loading and bumps `attempt`; a portfolio or candidate change resets to loading during render (P3).
- **ApiKeyManager**: see below.
- **OutcomesWidget**: see below.
- **AllocatorMatchQueue**: module-level pure `fetchQueue(allocatorId)`; the effect reads inline behind `cancelled` and a `loadIdRef` id; `load()` stays awaitable with `loadIdRef` latest-wins; `handleRecompute` still has `await load()`. An allocator change resets loading, error and the recompute notice during render. Clock is lazy state refreshed with `setNowMs(Date.now())` after `setData` in both paths.

### ApiKeyManager case

`loadKeys` takes a sequence number, builds the client and then awaits the read: it sets no state before its first `await`. So the first read runs from an async `firstRead()` function inside the effect, and its `catch` (log, `setLoadError`, `setFirstReadSettled`) is unchanged. The other callers (post-sync reread, poll path, retry) are untouched.

### OutcomesWidget keying confirmation

`ExpandedPanel` is rendered in exactly one place (`TimelineRow`, inside `isExpanded &&`), and `TimelineRow` is rendered by `outcomes.map` with `key={o.id}`. So `outcome.id` cannot change under a mounted panel and each expand mounts fresh state. The synchronous `setError(null)` and the cache-hit `setCurve` were removed (`curve` already initialises lazily from the cache); the effect returns early on a cache hit. WR-04 comment kept; the M2 comment now says the reset is structural.

## PROOF-01 transcripts

All neuters were made on the committed file with a byte backup (`<session-scratchpad>/p285-05/AMQ.backup.tsx`, copy of the file at HEAD 1a57b1296), restored with `cp` and checked with `cmp` (silent, exit 0). `git status --porcelain` printed nothing afterwards.

**Harness RED on the pre-fix files**: see "Pre-fix reading" above (`errors=16`).

**N1 (lint gate): render-time `Date.now()` re-inserted in the "Computed Nh ago" figure.**
- Neuter edit: line 516 `Math.floor((nowMs - Date.parse(batch.computed_at)) / 3_600_000)` to `Math.floor((Date.now() - Date.parse(batch.computed_at)) / 3_600_000)`.
- Command: `check.sh src/components/admin/AllocatorMatchQueue.tsx`
- RED: `react-hooks: files=1 errors=1 warnings=0` / `src/components/admin/AllocatorMatchQueue.tsx:516 react-hooks/purity` (exit 1)
- Restore: `cp <backup> src/components/admin/AllocatorMatchQueue.tsx`, `cmp <backup> ...` printed `cmp=0`.
- GREEN: `react-hooks: files=1 errors=0 warnings=0` (exit 0)

**N2 (behaviour gate): `handleRecompute` calls `load()` without awaiting it.** NOT PINNED.
- Neuter edit: line 367 `await load();` to `void load();`
- Command: `npx vitest run src/components/admin/AllocatorMatchQueue.test.tsx`
- Result: `Test Files  1 passed (1)` / `Tests  35 passed (35)`. No test went RED.
- Restore and `cmp`: `cmp=0`.

The plan expected RED here and it did not happen. Recorded plainly: no existing test pins "`handleRecompute` awaits the reload". The recompute tests pin that a failure goes to the error state and a success calls `load()`, not that the call is awaited. The acceptance grep (`await load()` at least once) holds, but it is the grep and the code that carry the await, not a test. The test file was not edited, per the plan's own acceptance line. A follow-up test (for example, `recomputing` stays true until the reload settles) is the way to make this bite and is flagged for the orchestrator.

**N2b (substitute proof that the recompute pins can fail): the `res.ok` guard in `handleRecompute` neutered.**
- Neuter edit: line 334 `if (!res.ok) {` to `if (false) {`
- Command: same vitest command
- RED: `Test Files  1 failed (1)` / `Tests  8 failed | 27 passed (35)`, including `a breaker 503 does NOT call load() and DOES render the error state (B-05/B-17)`, `a 500 with no JSON body still reaches the error state, not load()` and six TS-18 arms (`a 424 naming a venue renders THAT venue and a retry control`, `a SECOND venue renders too`, `a 424 with a MISSING dependency degrades truthfully`, `the 424 copy never says OUR service is degraded`, `a 500 still renders the route's own generic copy`, `a breaker 503 still renders the breaker sentence`).
- Restore and `cmp`: `cmp=0`.
- GREEN: `Test Files  1 passed (1)` / `Tests  35 passed (35)`

**N3 (ordering edge): `load()` applies its result even when its id is no longer the latest.** NOT PINNED.
- Neuter edit: in `load()`, lines 257 and 261 `if (loadIdRef.current !== thisLoadId) return;` to `if (false) return;`, and line 264 `if (loadIdRef.current === thisLoadId) {` to `if (true) {`.
- Command: same vitest command
- Result: `Test Files  1 passed (1)` / `Tests  35 passed (35)`. No test went RED.
- Restore and `cmp`: `cmp=0`; GREEN `Tests  35 passed (35)`.

Recorded: **latest-wins on the handler path is not pinned by an existing test.** No test was added, per the plan. The effect path's `cancelled` and id check is likewise unmeasured by a test (not neutered separately).

## Deviations from Plan

**1. [Rule 1 - Bug, found by the harness] `AllocatorMatchQueue`: the other four `refs` errors needed inline handlers too.**
- **Found during:** Task 3
- **Issue:** RESEARCH said P2 clears 5 of the 6 `refs` errors and only the `r` handler needs inlining. That was measured on a prototype whose `load` read no ref. With the plan's required shape (`load()` keeps `loadIdRef`), `handleDecision` also reads a ref, so the `u` and `d` shortcut handlers and the detail pane's `onKeep` / `onSkip` stayed flagged (4 errors after inlining only `r`).
- **Fix:** wrote all five inline without `guard`, each keeping the `readOnly` early return (`readOnly || !isLg` for shortcuts). `j`, `k`, `s` and the other `guard` uses are unchanged. A comment above `guard` records why.
- **Files modified:** `src/components/admin/AllocatorMatchQueue.tsx`
- **Commit:** 1a57b1296

**2. [Rule 1 - Bug] The mount effect also takes a `loadIdRef` id.**
- **Issue:** with a bare `cancelled` flag, the `r` shortcut works behind the skeleton, so a handler `load()` started during the initial read could be overwritten by the older initial response (and the initial read's `finally` could clear `loading` mid-reload).
- **Fix:** the effect takes `++loadIdRef.current` and treats `cancelled || id mismatch` as stale. The existing `loadIdRef.current++` in the cleanup (with its existing `eslint-disable-next-line react-hooks/exhaustive-deps`, same rule, unchanged) is kept.
- **Commit:** 1a57b1296

**3. [Rule 1] P3 render-time resets added where the old effect reset state on a prop change.** `KeyPermissionBadge` (`apiKeyId`), `PortfolioImpactPanel` (`portfolioId`, `candidateStrategyId`) and `AllocatorMatchQueue` (`allocatorId`) used to set loading/clear verdicts synchronously on a key change; the effect now cannot, so the same resets run during render on a previous-value state. This preserves what an admin or user sees on a key change (T-285-11: no stale permission verdict).

**4. [Rule 1] `ComputeJobsTable` kind-facet read moved inline.** A render-scope `fetchKinds` was flagged once the first diagnostic cleared (Pitfall 1). It became an inline effect with a `cancelled` flag in place of `kindsRequestRef`.

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None. No new endpoints, auth paths or schema changes.

## Issues for the orchestrator

- N2 and N3 found no test that pins `await load()` or handler-path latest-wins in `AllocatorMatchQueue`. T-285-10's mitigation therefore rests on code review plus the 35 pinned tests, not on a test that can fail for those two properties.
- Local Node is v25 (EBADENGINE noise is not from this plan, RESEARCH Pitfall 6). No `npm ci` or install ran in this worktree.

## Self-Check: PASSED

- Commits 79e3c4ead, 064f38b99 and 1a57b1296 are ancestors of HEAD.
- All eight modified source files exist; `git status --porcelain` clean before this SUMMARY.
