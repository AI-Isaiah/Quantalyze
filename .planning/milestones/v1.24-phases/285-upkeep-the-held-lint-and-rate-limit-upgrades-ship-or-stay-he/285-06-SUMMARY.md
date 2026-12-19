---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
plan: 06
subsystem: frontend-lint
tags: [react-hooks, eslint-plugin-react-hooks-7.1.1, set-state-in-effect, refs, useEffectEvent, wizard]
requires: []
provides:
  - "nine wizard, drawer, overlay, slider and form components clean under react-hooks 7.1.1 recommended rules (10 errors to 0)"
affects: [285-08]
key-files:
  modified:
    - src/components/strategy/StrategyForm.tsx
    - src/components/mandate/MandateSlider.tsx
    - src/app/(dashboard)/allocations/components/BridgeDrawer.tsx
    - src/app/(dashboard)/allocations/components/ContributionWizardOverlay.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/CsvUploadStep.tsx
    - src/app/(dashboard)/strategies/new/wizard/WizardClient.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx
    - src/app/(dashboard)/strategies/new/wizard/steps/MetadataStep.tsx
decisions:
  - "SyncPreviewStep: the tuple route lints clean, so RESEARCH's fallback (handler-only reset plus a key at the WizardClient call site) was NOT used"
  - "MetadataStep: the no-control drop of a server refusal moved from the effect to render time via metadataFieldIsRendered; the effect keeps DOM focus only (new state-free focusField)"
requirements: [LINT-01]
status: complete
commits: 3
plan_head_before: 417a270bc006b45716d1f7d33258a15654a376ea
plan_head_after: d97602584d766b88628eb28c68296a552f378147
actuals:
  tasks: 3
  commits: 3
---

# Phase 285 Plan 06: LINT-01 wizard, drawer, overlay, slider and form Summary

Ten react-hooks 7.1.1 errors (9 `set-state-in-effect`, 1 `refs`) in nine components are fixed at the root by deriving state, adjusting it during render on a previous-value state compared with `Object.is`, or moving the ref read into `useEffectEvent`. No suppression, no severity change, no timer, no test edited.

BASE = `417a270bc006b45716d1f7d33258a15654a376ea`.

## Commits

| Task | Commit | Files |
|---|---|---|
| 1 (tracer) | `5113b178b` | StrategyForm, MandateSlider, BridgeDrawer |
| 2 | `611c8313b` | ContributionWizardOverlay, ConnectKeyStep, CsvUploadStep |
| 3 | `d97602584` | WizardClient, SyncPreviewStep, MetadataStep |

## What changed, per file

- **StrategyForm**: removed the defaulting effect; `effectiveCategoryId = categoryId || categories[0]?.id || ""` feeds the submit `category_id` and the select `value`. Empty list gives `""`.
- **MandateSlider**: `prevRenderValue` state, `draftValue` re-synced during render when `!Object.is(prev, renderValue)`.
- **BridgeDrawer**: `prevIsOpen` state; `setState(INITIAL_STATE)` on the open-to-closed transition during render. Esc effect kept. IN-04 comment rewritten for the new shape, call-site-key rejection sentence kept.
- **ContributionWizardOverlay**: one render-time open-to-closed block resets source, preselect dismissal and draft read; both effects keep everything else (Esc, focus, fetch).
- **ConnectKeyStep**: `cancelledFor: string | null` plus one `inputsKey` (JSON of the five fields); `cancelled = cancelledFor !== null && cancelledFor === inputsKey`; fresh attempt sets `null`.
- **CsvUploadStep**: render-time backfill keyed on `initialStrategyName` with the `strategyName === ""` clobber guard; the effect and its `eslint-disable-next-line` are gone, `useEffect` import dropped.
- **WizardClient**: `onSignedOut = useEffectEvent(...)` reads the current `step`; subscription effect still depends only on `wizardSessionId`; `stepRef` removed (nothing else read it). `useEffectEvent` confirmed exported by installed React 19.3.1.
- **SyncPreviewStep**: `resetInFlightEvidence` split. Ref half `resetInFlightRefs` stays at effect start and in Retry; `setSettledPastGrace(false)` runs during render when `[strategyId, cachedSnapshot, kickoffNonce]` changes (element-wise `Object.is`), and in the Retry handler. Route used: the tuple route (no fallback).
- **MetadataStep**: `serverRefusal` mirror and `markBlurred` happen during render on a previous-value state that starts at `null` (so a step mounted with a refusal still reveals it). Only DOM focus stays in the effect, now through a state-free `focusField`; `revealAndFocus` (submit path) calls it and keeps the drop-on-no-control arm.

## Harness readings (react-hooks 7.1.1, scratch config, not in the repo)

Pre-fix, all nine files, before any edit (BASE):

```
react-hooks: files=9 errors=10 warnings=0
BridgeDrawer.tsx:151 react-hooks/set-state-in-effect
ContributionWizardOverlay.tsx:121 react-hooks/set-state-in-effect
ContributionWizardOverlay.tsx:155 react-hooks/set-state-in-effect
WizardClient.tsx:641 react-hooks/refs
ConnectKeyStep.tsx:980 react-hooks/set-state-in-effect
CsvUploadStep.tsx:264 react-hooks/set-state-in-effect
MetadataStep.tsx:617 react-hooks/set-state-in-effect
SyncPreviewStep.tsx:770 react-hooks/set-state-in-effect
MandateSlider.tsx:85 react-hooks/set-state-in-effect
StrategyForm.tsx:94 react-hooks/set-state-in-effect
```

Final, all nine, at `plan_head_after`:

```
react-hooks: files=9 errors=0 warnings=0
```

Iteration note: MetadataStep needed a second pass. After the mirror moved to render, the harness reported `MetadataStep.tsx:634 react-hooks/set-state-in-effect` through `revealAndFocus`'s drop arm; fixed by the `focusField` split above.

## Consumer test list (step 2), union

StrategyForm: `strategies/[id]/edit/page.test.tsx`, `StrategyForm.credential-input.test.tsx`, `StrategyForm.test.tsx`, `lib/wizardErrors.roster-render.test.tsx`. MandateSlider: `MandateForm.test.tsx`. BridgeDrawer: AllocationsTabs scenario-state-preservation and connect-key-predicate, BridgeDrawer.test, ScenarioComposer (x6 files), BridgeWidget.variants, bridge-to-composer-seam. Overlay: page.merged, StrategiesSection (x2), ContributionWizardOverlay (x5), ScenarioComposer files. ConnectKeyStep: 5 ConnectKeyStep/MultiKey files plus roster-render. CsvUploadStep: 2 own plus WizardClient csv-burn-persistence, csv-durable-mint, overlay csv-preselect-burn. WizardClient: 9 files incl. page.test, resume-hold, AllocationsTabs.addalloc, DashboardChrome. SyncPreviewStep: 19 files. MetadataStep: 9 files. Full list is generated by the same grep the plan gave.

Runs (all green, no test edited):

- Task 1 consumers: 22 files, 935 tests passed.
- Task 2 consumers (overlay, ConnectKeyStep, MultiKey, CsvUploadStep, roster-render, strategies page/section): 15 files, 574 tests passed.
- Task 3: whole wizard directory plus overlay, AllocationsTabs.addalloc, DashboardChrome, roster-render: 50 files, 1106 tests passed.

## Project gates

- `npx eslint --no-cache --max-warnings 0` on all nine: exit 0.
- `npx tsc --noEmit`: exit 0, no output (after Task 2 and again after Task 3).
- `suppress-gate.sh BASE` on all nine: `suppress-gate: files=9 new=0 timers=0`.
- `git log --format=%h BASE..HEAD -- '*.test.ts' '*.test.tsx'`: prints nothing.
- `git status --porcelain`: clean after the neuters were restored.

## PROOF-01

**Harness RED on pre-fix code**: `react-hooks: files=9 errors=10 warnings=0` (above).

**N1, lint gate (WizardClient).** Backup `cp` to the scratchpad, then re-inserted in the render body, directly above `onSignedOut`:

```
  const stepRef = useRef(step);
  stepRef.current = step;
```

Command: `check.sh "src/app/(dashboard)/strategies/new/wizard/WizardClient.tsx"`

RED:
```
react-hooks: files=1 errors=1 warnings=0
.../wizard/WizardClient.tsx:643 react-hooks/refs
```
Restore: `cp <session-scratchpad>/p285-06/WizardClient.tsx.bak <file>` then `cmp` printed nothing, exit 0.

GREEN:
```
react-hooks: files=1 errors=0 warnings=0
```

**N2, behaviour gate (CsvUploadStep clobber guard).** Backup `cp`, then the render-time backfill condition `initialStrategyName && strategyName === ""` was changed to `initialStrategyName`. Command: `npx vitest run "src/app/(dashboard)/strategies/new/wizard/steps/CsvUploadStep"`.

RED:
```
 × does NOT clobber a value the user already typed when a late prop arrives
AssertionError: expected 'Stale-LS-name' to be 'User-typed-name' // Object.is equality
 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 18 passed (19)
```
Restore: `cp <session-scratchpad>/p285-06/CsvUploadStep.tsx.bak <file>` then `cmp` printed nothing, exit 0.

GREEN:
```
 Test Files  2 passed (2)
      Tests  19 passed (19)
```

## Deviations from Plan

**1. [Rule 1 - Bug] MetadataStep drop-on-no-control moved out of the effect.** The plan's step 3 expected only the mirror and blur flag to move. The harness showed `revealAndFocus`'s no-control arm (a `setServerRefusal`) still flagged when called from the effect. Fix: a state-free `focusField` for the effect, and the unrendered-field drop decided at render from the file's own `metadataFieldIsRendered`. The WR-01 test ("a refusal naming a field this surface does NOT render cannot block the submit") passes unedited. Commit `d97602584`.

**2. [Rule 3 - Blocking] Unused import.** Removing the CsvUploadStep effect left `useEffect` unused (`--max-warnings 0` failure); import removed. Commit `611c8313b`.

No Rule 4 items. Scratch gate scripts live in the session scratchpad (`p285-06/gate/`), not in the repo, as the plan says.

## Known limit, not fixed (recorded, not hidden)

`ConnectKeyStep` records the cancel against the field values in the submit handler's closure, per the plan's decision 3. The key fields are not disabled while a validate is in flight, so if a user edits a field mid-wait and THEN presses Stop waiting, the cancelled line no longer shows (the old effect would have shown it, because it had already fired before the cancel). The line says "your key details are still on this page", which is not true of the edited form, so this is arguably the more honest behaviour, but it is a change. No test covers it. If it should match the old behaviour exactly, store the key from the render after the cancel instead.

## Known Stubs

None.

## Threat Flags

None. No new endpoints, auth paths or schema.

## Self-Check: PASSED

- Commits `5113b178b`, `611c8313b`, `d97602584` exist on `worktree-agent-p285-06` (`git rev-list --count BASE..HEAD` = 3 before this SUMMARY).
- All nine files modified and present; working tree clean after the neuters.
