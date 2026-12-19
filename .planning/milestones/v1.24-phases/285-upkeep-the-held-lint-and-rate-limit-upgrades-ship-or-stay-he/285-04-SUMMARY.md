---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 04
subsystem: allocations / lint
tags: [react-hooks-7.1, scenario-composer, lint-01, useEffectEvent]
requires: []
provides:
  - "ScenarioComposer.tsx clean under eslint-plugin-react-hooks 7.1.1 recommended rules (0 errors, 0 warnings, down from 19)"
affects: [285-08]
tech-stack:
  added: []
  patterns: [useEffectEvent registration, key-stamped async result, adjust-state-during-render]
key-files:
  created: []
  modified:
    - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
key-decisions:
  - "All 19 sites fixed at the root; no directive, no timer, no severity change"
status: complete
commits: 2
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: 1b4b7f7ec378457d7693e5fdbdc84ec9a2818331
actuals:
  tokens: 40000
  tasks: 3
  commits: 2
---

# Phase 285 Plan 04: ScenarioComposer react-hooks 7.1 fixes Summary

All 19 react-hooks 7.1.1 errors in `ScenarioComposer.tsx` are fixed at their root (declaration hoists, `useEffectEvent`, nonce state, `windowTouched` state seeded during render, request-keyed peer result), with no suppression, no new timer and no severity change. The five ScenarioComposer test files pass unedited (603/603).

BASE (`plan_head_before`) = `417a270bc006b45716d1f7d33258a15654a376ea`.

## Who did what (resume)

The first executor died in a network outage after two code commits. This executor (resume) found a clean tree, treated both commits as unreviewed, and re-measured everything.

**From the previous executor (reviewed and kept unchanged, no fix needed):**
- `4bc8f5e79` refactor(285-04): hoist ScenarioComposer declarations above their first capturing closure. Task 1's 13 declaration-order errors. Reviewed as a pure reorder: the multiset of added vs removed lines (whitespace-trimmed) in that commit balances exactly.
- `1b4b7f7ec` fix(285-04): clear the ScenarioComposer ref and set-state-in-effect sites at the root. Task 2: `useEffectEvent` registration for `onRegisterOpen` and `onRegisterOpenBrowse`, `provenanceOpenNonce` state, `windowTouched` state with the render-time seed (seed effect removed), request-keyed `peerResult`.
- The scratch gate scripts under `<session-scratchpad>/p285-04/` (`check.sh`, `suppress-gate.sh`, `tests.sh`, `eslint.config.mjs`, `report.cjs`). Re-read before reuse; they match the plan's spec.

**From this executor (no source change was needed, so no new code commit):**
- Re-measured the two commits: harness, suppress gate, project eslint, tsc, five test files (all below).
- Re-measured the pre-fix RED on a byte copy of the BASE file (19).
- Read the diff of the `windowTouched`, peer-rank and registration conversions for behaviour drift (see Review notes).
- The whole of Task 3 (PROOF-01 N1 and N2), and this SUMMARY.

## Task results

| Task | Result | Commit |
|---|---|---|
| 1 tracer: harness, 19 RED, 13 declaration-order errors cleared | done (previous executor) | 4bc8f5e79 |
| 2 refs and set-state-in-effect sites | done (previous executor) | 1b4b7f7ec |
| 3 PROOF-01 neuters | done (this executor), commits nothing | none |

## Verification readings (this executor, on HEAD 1b4b7f7ec, file byte-identical to it)

```
check.sh (react-hooks 7.1.1 harness):  react-hooks: files=1 errors=0 warnings=0   exit 0
suppress-gate.sh 417a270bc:            suppress-gate: files=1 new=0 timers=0       exit 0
npx eslint --no-cache --max-warnings 0 <file>:                                     exit 0
npx tsc --noEmit:                                                                  exit 0
5 ScenarioComposer test files:         Test Files  5 passed (5)
                                       Tests  603 passed (603)
```

`useEffectEvent` count in the file: 5 grep hits (import, two wrappers, two comments). `windowTouchedRef` and `provenanceOpenNonceRef`: 0 occurrences as identifiers. No ScenarioComposer test file changed since BASE.

### PROOF-01 RED on pre-fix code (BASE file copied byte-for-byte to a temporary sibling path inside the worktree, harness run, copy deleted)

```
react-hooks: files=1 errors=19 warnings=0
 ...:1902 react-hooks/immutability
 ...:2187 react-hooks/immutability
 ...:2315 react-hooks/refs
 ...:2326 react-hooks/refs
 ...:3382 react-hooks/preserve-manual-memoization
 ...:3518 / 3531 / 3544 / 3557 / 3563 react-hooks/preserve-manual-memoization
 ...:3652 react-hooks/set-state-in-effect
 ...:3701 react-hooks/preserve-manual-memoization
 ...:4215 react-hooks/set-state-in-effect
 ...:4866 / 4918 / 5027 / 5634 react-hooks/immutability
 ...:5977 / 5988 react-hooks/refs
exit 1
```

6 immutability, 7 preserve-manual-memoization, 4 refs, 2 set-state-in-effect, as the plan expected.

### PROOF-01 N1: lint gate bites a re-inserted render-time ref write

Backup: `cp <file> <session-scratchpad>/p285-04/SC.final.bak`.

Neuter: in the registration block, added `const neuterRegRef = useRef(onRegisterOpen); neuterRegRef.current = onRegisterOpen;` and made the effect event call `neuterRegRef.current?.(fn)`.

Command: `bash <session-scratchpad>/p285-04/check.sh "src/app/(dashboard)/allocations/components/ScenarioComposer.tsx"`

RED:
```
react-hooks: files=1 errors=1 warnings=0
src/app/(dashboard)/allocations/components/ScenarioComposer.tsx:2252 react-hooks/refs
```

Restore: `cp SC.final.bak <file>`, then `cmp <file> SC.final.bak` printed nothing (exit 0). Re-run:

GREEN:
```
react-hooks: files=1 errors=0 warnings=0
```

### PROOF-01 N2: behaviour suite over the two riskiest conversions

**N2a, peer-rank keying.** Neuter: replaced the derivation with `const scenarioPeer = peerResult?.peer ?? null;` (ignores the stored key). Command: `npx vitest run` over the five ScenarioComposer test files.

Result: NOT RED.
```
Test Files  5 passed (5)
      Tests  603 passed (603)
```
Recorded finding: **peer-rank keying is not pinned by any existing test.** A stale peer rank surviving a changed blend would not fail the suite. No test was added (plan: record, do not hide). Restored with `cp` plus `cmp` (silent), re-run GREEN.

**N2b, `windowTouched` render-time seed.** Neuter: `if (!windowTouched) {` became `if (windowTouched || !windowTouched) {`, so the default window re-seeds even after the user touched it. Same command, same five files, run under `timeout 300`.

Result: RED. 81 test failures were printed before the 300 s timeout killed the run (exit 124, so no summary line was printed), for example:
```
 × 40 days of crypto record: both cells are a muted dash carrying the withheld reason, and no absence note 2224ms
 × 200 days of crypto record: the figures plus the <1y marker and its title 2069ms
 × a non-crypto leg with 59 observations is withheld on the 60 trading-day bar 1530ms
 × a settled lazy leg whose route withheld both figures still earns the absence note (raw pair, not gated) 821ms
 × F5 / decision (d): a leg whose probe FAILED ends pending, and the figure stays on the 365 rule 2507ms
```
(failing files include `ScenarioComposer.constituent-figure-gate.test.tsx` and `ScenarioComposer.added-metrics.test.tsx`). Restored with `cp` plus `cmp` (silent), harness GREEN (`errors=0 warnings=0`), and the full five-file run GREEN (603/603, 30.87 s).

### Final state

`git status --porcelain` printed nothing after the last restore; the file is byte-identical to `1b4b7f7ec`.

## Review notes (behaviour of the previous executor's conversions)

- `windowTouched` seed now runs on every render while untouched, where the old effect ran on `selectedSpans` change. The result is idempotent (the first non-null default sets `windowTouched`), so the end state matches. The draft-window invalidation effect now clears via the setter, so the re-seed lands one render later than the old same-commit ref flip; the final state is the same and the 603 tests agree.
- Peer rank: when the blend goes A to B and back to A, the stored result for A is shown again at once while the refetch runs. Same blend gives the same request, so this is not a stale value of another blend. The `setTimeout` in that effect is the pre-existing debounce (count unchanged; the suppress gate agrees).
- `onRegisterOpen` and `onRegisterOpenBrowse` register only from effects through `useEffectEvent`; `onRegisterOpen` still re-registers when `openSavedScenario` changes.

## Deviations from Plan

None to the code. Process notes: the resume split the work between two executors; PROOF-01 N2b's run hit the 300 s timeout I set because the neuter makes the suite slow and failing, so it has no summary line (81 failing tests were printed first).

## Known Stubs

None.

## Threat Flags

None. No new endpoints, auth paths or schema.

## Self-Check: PASSED

- Commits `4bc8f5e79` and `1b4b7f7ec` are ancestors of HEAD.
- File exists and is byte-identical to `1b4b7f7ec` (`git status --porcelain` empty).
- Harness 0/0, suppress gate clean, project eslint, tsc and the five test files green.
