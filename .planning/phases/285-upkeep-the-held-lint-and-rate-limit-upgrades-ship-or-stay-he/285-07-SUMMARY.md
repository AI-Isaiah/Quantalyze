---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 07
subsystem: lint
tags: [react-hooks, eslint-plugin-react-hooks-7.1, error-boundaries, fail-closed, compliance-gate, useSyncExternalStore]
requires: []
provides:
  - nine source files clean under eslint-plugin-react-hooks 7.1.1 recommended rules (24 errors down to 0)
  - src/app/(dashboard)/discovery/layout.test.tsx, the fail-closed pin for the accredited-investor gate
affects: [285-08]
tech-stack:
  added: []
  patterns:
    - "refs written in one effect declared first, never in render (cross-tab hook)"
    - "adjust-during-render behind a once-flag (StrategyTable prefsMirrored)"
    - "useSyncExternalStore with a false server snapshot (FactsheetView share mode)"
    - "no JSX returned inside try/catch; one post-try gate return"
key-files:
  created:
    - src/app/(dashboard)/discovery/layout.test.tsx
  modified:
    - src/lib/storage/cross-tab.ts
    - src/components/notes/BridgeOutcomeNoteSection.tsx
    - src/components/notes/HoldingNoteRow.tsx
    - src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx
    - src/components/strategy/StrategyTable.tsx
    - src/app/factsheet/[id]/v2/FactsheetView.tsx
    - src/app/(dashboard)/discovery/layout.tsx
    - src/app/(dashboard)/recommendations/page.tsx
    - src/app/factsheet/[id]/v2/page.tsx
key-decisions:
  - "RESEARCH P9 hoist keeps the single `if (!attestedAt)` gate return; the in-try `else` keeps the old error semantics exactly (an error never reads the row)"
  - "EquityChart takes an optional nowMs prop (wrapper minute tick) with a lazy mount-time useState fallback; the Scenario tab keeps working with no wrapper"
  - "StrategyTable scroll-cue reset folded into the effect-local measure() so the project's 7.0.1 lint stays green once the prefs-mirror directive is gone"
requirements-completed: [LINT-01]
status: complete
duration: resumed run (earlier executor died mid-plan)
completed: 2026-12-09
commits: 3
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: 981b7c782bfb0fd6b40fd726adcc8fe3301d8614
actuals:
  tokens: 7600
  tasks: 3
  commits: 3
---

# Phase 285 Plan 07: LINT-01 part C4, hooks 7.1 errors in nine files Summary

All 24 react-hooks 7.1.1 errors in the cross-tab hook, both note components, the equity chart, the strategy table, the factsheet view and the three server components are fixed at their root, with no suppression and no severity change. The accredited-investor gate stays fail-closed and now has its own four-arm test.

## BASE and commits

BASE = `417a270bc006b45716d1f7d33258a15654a376ea` (recorded before any edit of this resumed run).

| Task | Commit | Files |
|------|--------|-------|
| 1 (tracer) | `4c536d2b2` (inherited from the died executor, re-measured here, left as is) | cross-tab.ts, BridgeOutcomeNoteSection.tsx, HoldingNoteRow.tsx |
| 2 | `12e229656` | EquityChart.tsx, StrategyTable.tsx, FactsheetView.tsx |
| 3 | `981b7c782` | discovery/layout.tsx, discovery/layout.test.tsx (new), recommendations/page.tsx, factsheet/[id]/v2/page.tsx |

`actuals.tokens` is chars/4 over `git diff 417a270bc HEAD` (30573 chars). The plan carried an estimate of 120000 tokens on the harness-count scale, so this is not comparable to a harness token count.

## Re-measure of the inherited commit 4c536d2b2

The previous executor's scratch gate scripts did not exist on disk, so all of them were rebuilt from the plan (`check.sh`, `suppress-gate.sh`, an eslint flat config using plugin 7.1.1 from the research install and the repo's typescript-eslint parser, plus a result reader that exits 2 on a count mismatch or a fatal message). Findings on 4c536d2b2:
- the diff matches the plan exactly (four ref writes moved into one first-declared effect, lazy initialiser reads `key`/`codec`, disabled branch returns `!enabled || isHydrated`, note components reordered);
- harness on the three files: `react-hooks: files=3 errors=0 warnings=0`; `suppress-gate.sh` green; project eslint `--max-warnings 0` exit 0; consumer tests green (see below). Nothing needed fixing in a new commit.

The ref-sync effect as committed:

```ts
useEffect(() => {
  codecRef.current = codec;
  keyRef.current = key;
  enabledRef.current = enabled;
  sentryAreaRef.current = sentryArea;
});
```

It is the first effect in `useCrossTabStorage`, declared before the hydration, cross-tab and flush effects, so each of them sees this render's values.

### Recorded changed edge (cross-tab, T-285-15, accepted)

A hook that never hydrated, is then disabled, then enabled again reads `isHydrated === false` until its hydration effect runs (the old code returned a stale `true` set while disabled). A disabled hook reports hydrated through `!enabled || isHydrated`, with no setState in the disabled branch. No test pins that edge.

Second, smaller consequence noted while reviewing: refs now update in the parent's effect pass, which runs after child effects of the same commit. A child effect that calls the hook's `setValue` in the very commit where `key` or `enabled` changed would see the previous render's values. No in-repo consumer does that; all 452 consumer tests pass.

## PROOF-01 transcripts (verbatim)

### Pre-fix RED, harness on the nine source files at BASE

The files were materialised with `git show 417a270bc:<path>` into a scratch tree and the harness run from there:

```
react-hooks: files=9 errors=24 warnings=0
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1619 react-hooks/purity
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1673 react-hooks/refs
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1681 react-hooks/refs
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1682 react-hooks/refs
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1683 react-hooks/refs
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:1684 react-hooks/refs
src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:2060 react-hooks/purity
src/app/(dashboard)/discovery/layout.tsx:56 react-hooks/error-boundaries
src/app/(dashboard)/recommendations/page.tsx:119 react-hooks/error-boundaries
src/app/factsheet/[id]/v2/FactsheetView.tsx:2782 react-hooks/set-state-in-effect
src/app/factsheet/[id]/v2/page.tsx:1172 react-hooks/error-boundaries
src/app/factsheet/[id]/v2/page.tsx:1173 react-hooks/error-boundaries
src/components/notes/BridgeOutcomeNoteSection.tsx:64 react-hooks/immutability
src/components/notes/BridgeOutcomeNoteSection.tsx:153 react-hooks/immutability
src/components/notes/HoldingNoteRow.tsx:180 react-hooks/immutability
src/components/notes/HoldingNoteRow.tsx:278 react-hooks/immutability
src/components/strategy/StrategyTable.tsx:904 react-hooks/set-state-in-effect
src/components/strategy/StrategyTable.tsx:949 react-hooks/preserve-manual-memoization
src/lib/storage/cross-tab.ts:233 react-hooks/refs
src/lib/storage/cross-tab.ts:235 react-hooks/refs
src/lib/storage/cross-tab.ts:237 react-hooks/refs
src/lib/storage/cross-tab.ts:249 react-hooks/refs
src/lib/storage/cross-tab.ts:303 react-hooks/refs
src/lib/storage/cross-tab.ts:414 react-hooks/set-state-in-effect
```

### Final GREEN, harness on the nine files at HEAD (from the worktree root)

```
react-hooks: files=9 errors=0 warnings=0
```

### N1, the lint gate (cross-tab.ts)

- Backup: `cp src/lib/storage/cross-tab.ts <session-scratchpad>/h285-07/cross-tab.n1.bak`, then `cmp` (silent).
- Neuter: inserted `keyRef.current = key;` right after `const keyRef = useRef(key);` in the hook body.
- Command: `<session-scratchpad>/h285-07/check.sh src/lib/storage/cross-tab.ts`
- RED:
  ```
  react-hooks: files=1 errors=1 warnings=0
  src/lib/storage/cross-tab.ts:234 react-hooks/refs
  exit=1
  ```
- Restore: `cp <session-scratchpad>/h285-07/cross-tab.n1.bak src/lib/storage/cross-tab.ts`, then `cmp` printed nothing, `cmp=0`.
- GREEN:
  ```
  react-hooks: files=1 errors=0 warnings=0
  exit=0
  ```

### N2, the compliance gate (discovery/layout.tsx)

- First, the new test run on the PRE-FIX layout (before the hoist): `npx vitest run "src/app/(dashboard)/discovery/layout.test.tsx"`:
  ```
   Test Files  1 passed (1)
        Tests  4 passed (4)
  ```
- Backup: `cp "src/app/(dashboard)/discovery/layout.tsx" <session-scratchpad>/h285-07/layout.n2.bak`, then `cmp` (silent), on the hoisted layout.
- Neuter: the final gate `if (!attestedAt) {` became `if (!attestedAt && false) {`.
- Command: `npx vitest run "src/app/(dashboard)/discovery/layout.test.tsx"`
- RED:
  ```
       × an attestation lookup ERROR renders the gate, not the children, and logs it 28ms
       × an attestation lookup that THROWS renders the gate, not the children 3ms
       × NO attestation row renders the gate, not the children 2ms
   Test Files  1 failed (1)
        Tests  3 failed | 1 passed (4)
  ```
  The attested arm correctly stays green; the three fail-closed arms go RED because the children render.
- Restore: `cp <session-scratchpad>/h285-07/layout.n2.bak "src/app/(dashboard)/discovery/layout.tsx"`, then `cmp`, `cmp=0`.
- GREEN:
  ```
   Test Files  1 passed (1)
        Tests  4 passed (4)
  ```

`git status --porcelain` after both restores listed only the intended uncommitted work at that point (the Task 3 files), and prints nothing at the end of the plan.

## Final gates (all at HEAD 981b7c782)

- Harness: `react-hooks: files=9 errors=0 warnings=0`.
- Project eslint `npx eslint --no-cache --max-warnings 0` on all ten files (nine sources plus the new test): exit 0.
- `suppress-gate.sh 417a270bc` on the ten files: `suppress-gate: files=10 new=0 timers=0`. EquityChart's pre-existing zero-delay timer is unchanged.
- `npx tsc --noEmit`: exit 0.
- Consumer tests, 146 entries (the union of the consumer-grep lists plus the verify directories), all in one run: `Test Files 245 passed (245)`, `Tests 4225 passed (4225)`, exit 0.
  - consumer-grep counts: EquityChart 37, StrategyTable 31, FactsheetView 84, notes components 2 (`BridgeOutcomeNoteSection.test.tsx`, `HoldingNoteRow.test.tsx`); importers of `storage/cross-tab`: `src/lib/storage/cross-tab.test.ts` and `src/instrumentation-client.test.ts`.
  - Directories run beyond the verify commands' own: `src/lib/storage`, `src/components/notes`, `src/lib/discovery-prefs`, `src/components/ui`, `src/components/admin`, `src/app/(dashboard)/allocations` (importers of the cross-tab hook), `src/app/(dashboard)/discovery`, `src/app/(dashboard)/recommendations`, `src/app/factsheet/[id]/v2`, `src/app/(dashboard)/allocations/widgets/performance`, `src/components/strategy/StrategyTable*`.
- Acceptance greps: `useSyncExternalStore` in FactsheetView 2 (>= 1), `AccreditedInvestorGate` in the new test 2 (>= 1), `return <AccreditedInvestorGate />` in the layout 1 (>= 1).
- No existing test file edited: `git log --format=%h 417a270bc..HEAD --diff-filter=M -- '*.test.ts' '*.test.tsx'` prints nothing.

## What changed, per file

- `cross-tab.ts`: see above; public API unchanged.
- Note components: `persisted` state and `pendingSaveRef` declared above the load effect that captures them; reorder only.
- `EquityChart.tsx`: `useTapPin`'s return is destructured (`tapSelectedIdx`, `setTapChartEl`, four pointer handlers), clearing the five `refs` errors. The two render-time `Date.now()` reads (inner sync stamp, stale overlay's "Last updated") now use `clockMs = nowMs ?? mountedAtMs`, where `mountedAtMs` is a lazy `useState(() => Date.now())`. The widget wrapper passes its minute-tick `now` as `nowMs` (null until its first tick, so first paint uses the fallback). The B14 comment names the new clock source and `react-hooks/purity`. Consequence: on the Scenario tab the stamp is the mount-time age and no longer re-reads the clock on each render.
- `StrategyTable.tsx`: `prefsMirrored` state; the former effect body now runs in render behind `prefsHydrated && !prefsMirrored`; its comments' reasoning (hydrated-only gate, per-mount, the remount-by-key rule, the `initialSort` and `managerRows` guards, the SSR byte pin and the e2e mark) is kept. `handleOpenCustomize` is a plain function.
- `FactsheetView.tsx`: `useShareMode` is `React.useSyncExternalStore(subscribe, getSnapshot, () => false)` with a `popstate` subscription; hook name, call sites and D-09 comments unchanged.
- Discovery layout and recommendations page: the in-try and in-catch gate returns are gone, both `console.error` calls kept, the lookup result is read only in the no-error branch, and the single `if (!attestedAt)` gate return handles every non-attested path.
- Factsheet v2 page: `noteCard: { content, updatedAt } | null` computed in the try, the `StrategyNoteCard` JSX built after the try/catch.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A second project-lint error surfaced in StrategyTable once the prefs-mirror effect was removed**
- **Found during:** Task 2, project-config `eslint --max-warnings 0` (the repo pins eslint-plugin-react-hooks 7.0.1, while the harness runs 7.1.1)
- **Issue:** removing the effect also removed its `eslint-disable-next-line react-hooks/exhaustive-deps` line. After that the repo's lint reported `react-hooks/set-state-in-effect` at the scroll-cue effect's `if (!el) { setHasMoreToScroll(false); return; }` branch. The 7.1.1 harness did not report it, so the harness alone would have missed it.
- **Fix:** the effect-local `measure()` now sets `hasMoreToScroll` to `false` when the container is absent and the effect calls it before the `!el` early return. Same behaviour (no stale cue after a view change); the one setState sits next to the DOM reads it reports. No suppression, no render-scope helper.
- **Files modified:** src/components/strategy/StrategyTable.tsx
- **Commit:** 12e229656

**2. [Rule 1 - semantics kept] `else` branch in the P9 hoist**
- **Issue:** the plan said to delete the two gate returns and keep the log calls. Doing only that would let an attestation read that returns both an `error` and a `data` row set `attestedAt`, which the old code never did (an error always returned the gate).
- **Fix:** `attestedAt` is assigned only when there is no error, in the layout and the recommendations page. The behaviour is identical to before, and stricter than the bare deletion.
- **Commit:** 981b7c782

### Process deviations

- The harness and gate scripts were rebuilt from the plan because none existed in the scratchpad (only unrelated leftovers from the died executor, none reused). Config, reader and scripts are in `<session-scratchpad>/h285-07/`.
- The pre-fix RED was measured from `git show 417a270bc:<path>` copies in a scratch tree, not by checking out BASE, because the worktree already held the inherited commit.

### Flaky tests seen, not caused by this plan

- `RiskTabPanel.book-series.test.tsx` ("VaR renders a value ...") failed in two full `allocations` runs and once on a cold single run (`findByTestId` timed out while a lazy widget still showed "Loading"), then passed on the next isolated run and in the final 245-file run. Neither file imports anything this plan changed.
- `AlphaBetaDecomposition.book-btc.test.tsx` hit the 5000 ms test timeout once under a 136-file parallel run; 17 of 17 pass alone and in the final run.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema surface; T-285-14 (gate) is mitigated and pinned, T-285-15 recorded above, T-285-16 held by the false server snapshot, T-285-SC unchanged (no install, research copy reused).

## Self-Check: PASSED

- `src/app/(dashboard)/discovery/layout.test.tsx` exists; all nine source files modified.
- Commits `4c536d2b2`, `12e229656`, `981b7c782` are ancestors of HEAD.
- STATE.md and ROADMAP.md were not touched, as instructed; VERSION, CHANGELOG.md and the `package.json` version field were not touched.
