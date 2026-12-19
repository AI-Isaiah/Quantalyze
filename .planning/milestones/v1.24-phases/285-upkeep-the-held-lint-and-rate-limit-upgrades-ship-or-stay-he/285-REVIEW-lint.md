---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
slice: LINT-01 (react-hooks 7.1 root fixes in React files)
reviewed: 2026-12-09T00:00:00Z
depth: standard
diff_base: 417a270bc
head: 0f464eba5
files_reviewed: 29
files_reviewed_list:
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/allocations/components/BridgeDrawer.tsx
  - src/app/(dashboard)/allocations/components/ContributionWizardOverlay.tsx
  - src/app/(dashboard)/allocations/widgets/outcomes/OutcomesWidget.tsx
  - src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx
  - src/app/(dashboard)/discovery/layout.tsx
  - src/app/(dashboard)/discovery/layout.test.tsx
  - src/app/(dashboard)/recommendations/page.tsx
  - src/app/(dashboard)/strategies/new/wizard/WizardClient.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/CsvUploadStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/MetadataStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/components/admin/AllocatorMatchQueue.tsx
  - src/components/admin/ComputeJobsTable.tsx
  - src/components/admin/MatchEvalDashboard.tsx
  - src/components/admin/MatchQueueIndex.tsx
  - src/components/connect/KeyPermissionBadge.tsx
  - src/components/mandate/MandateSlider.tsx
  - src/components/notes/BridgeOutcomeNoteSection.tsx
  - src/components/notes/HoldingNoteRow.tsx
  - src/components/portfolio/PortfolioImpactPanel.tsx
  - src/components/strategy/ApiKeyManager.tsx
  - src/components/strategy/StrategyForm.tsx
  - src/components/strategy/StrategyTable.tsx
  - src/lib/storage/cross-tab.ts
  - src/app/(dashboard)/recommendations/page.*.test.tsx (read for gate coverage only)
findings:
  critical: 0
  warning: 3
  info: 7
  total: 10
  necessity: 0
status: issues_found
---

# Phase 285: Code Review Report (LINT-01 slice)

**Reviewed:** 2026-12-09
**Depth:** standard (with targeted cross-file tracing of the self-reported edges)
**Files Reviewed:** 29 (28 changed source files plus the new `discovery/layout.test.tsx`; the five recommendations page tests were read only to check gate coverage)
**Status:** issues_found

## Summary

Scope: `git diff 417a270bc HEAD` over the React files and `cross-tab.ts` changed by plans 285-04 to 285-07, excluding the ratelimit files. Every hunk was read against the base. The executors' claims in 285-04..07-SUMMARY.md were checked against the code, not taken on trust.

Overall this is a careful refactor. Most conversions behave the same as before. Several are strictly better: `KeyPermissionBadge` drops the old shared `mountedRef`, whose reset let a superseded key's in-flight probe paint its verdict onto the new key. `PortfolioImpactPanel` and `ComputeJobsTable` page one gain per-effect cancellation. `StrategyTable` and `ScenarioComposer` no longer paint an unmirrored or unseeded intermediate frame.

Checked and confirmed sound:

- **Compliance gates.** `discovery/layout.tsx` and `recommendations/page.tsx` are still fail-closed. An error never reads the row (the new `else`), a throw leaves `attestedAt` null, and the single `if (!attestedAt)` return covers every non-attested path. `factsheet/[id]/v2/page.tsx` changed only the strategy-note card: the JSX moved out of the try, and a failed or thrown read still renders no card. The factsheet page diff contains no attestation-gate change.
- **ScenarioComposer reorder commit `4bc8f5e79`.** I re-measured the claim. The added and removed line multisets are equal apart from one blank line. The ordered list of all 14 `useEffect` call sites is identical at base and at the commit, so the AUM seed effect did not cross another effect.
- **ScenarioComposer `windowTouched` render-time seed.** It reaches the same end state as the old ref-plus-effect. The old seed effect re-ran on almost every draft change anyway, because `selectedSpans` identity follows `engineSet`. Render-phase setState of the component's own state is legal, and the `windowTouched` guard bounds it.
- **useEffectEvent.** `onSignedOut`, `registerOpen` and `registerOpenBrowse` are called only from effects or from a listener an effect subscribes. None appears in a dependency array, a prop or a handler.
- **MetadataStep.** `metadataFieldIsRendered` agrees with the DOM: every `MetadataFieldId` except `capitalOwnership` has an unconditionally rendered ref'd control, and `capitalOwnership` renders exactly when `showCapitalQuestion` is true. `markBlurred` is local setState, so calling it during render is legal.
- **StrategyForm.** No raw read of `categoryId` remains outside `effectiveCategoryId`: the submit payload and the select value both use the derived value.
- **StrategyTable render-time prefs mirror.** It causes no hydration mismatch. A signed-in mount uses deferred hydration, so `prefsHydrated` is false on the server and on the first client render. An anonymous mount is `enabled: false` and applies `DEFAULTS` on both sides. The `initialSort` and `managerRows` guards are kept.
- **Lint evasion.** No new `eslint-disable`, timer, microtask or async-IIFE deferral was added; `eslint-disable` lines fell net by 2. Two sites moved a call behind a function boundary, and I take an explicit position on each:
  - `ApiKeyManager` `firstRead()` is legitimate. I verified that `loadKeys` sets no state before its first `await` (seq bump, `createClient()`, then `await`), and a synchronous throw inside an async function becomes a rejection either way.
  - `StrategyTable` scroll-cue `measure()` is a DOM-measurement setState derived from a ref read. It is the sanctioned effect use, not hidden derived state.
- **Self-reported edges, judged:**
  - **ConnectKeyStep:** the edge is real and worse than reported. See WR-01.
  - **cross-tab `isHydrated`:** practically unreachable. See IN-02.
  - **EquityChart Scenario-tab stamp:** it has no live caller. See IN-03.
  - **AllocatorMatchQueue handler latest-wins:** the code is correct, but no test pins it. See IN-06.
  - **ScenarioComposer peer-rank keying:** the code is correct, but no test pins it. See WR-03.

Necessity was assessed against `necessity-review.md`; no finding qualified.

User-facing or data-integrity Warnings: **WR-01 (user-facing)**. WR-02 and WR-03 are test gaps on a compliance gate and a user-facing honesty invariant whose code currently reads correct.

## Warnings

### WR-01: ConnectKeyStep, the derived `cancelled` resurrects the cancelled line and steals focus, or drops focus to `<body>`

**User-facing:** yes (keyboard focus and the cancelled message, both in the strategy wizard)
**File:** `src/app/(dashboard)/strategies/new/wizard/steps/ConnectKeyStep.tsx:808-814`, `:1000-1005`, `:1306`
**Issue:** `cancelled` is now derived by equality, `cancelledFor === inputsKey`. The old code reset a boolean on every field change, so a cleared line stayed cleared. Equality is not "changed since", and the focus-to-submit effect (`useEffect(..., [cancelled, submitting])`, lines 1000-1005) is keyed on the derived value. That produces two user-visible regressions:

1. **Focus theft while typing (new, not in the SUMMARY).** The user presses Stop waiting and focus moves to submit, as designed. They click into the API key field and type one character: the line hides. They backspace, and `inputsKey` again equals `cancelledFor`, so `cancelled` flips back to `true`. The cancelled line reappears, and the effect calls `.focus()` on the submit button, pulling the caret out of the field the user is editing. Any edit that returns to the cancel-time values triggers it: a typo fix, a paste of the same key, or clicking another exchange card and back.
2. **Focus lost to `<body>` (the SUMMARY records only the missing line).** The key fields are not disabled during a validate (the only `disabled=` on the form is the submit button, line 2045). `setCancelledFor(inputsKey)` at line 1306 uses the submit handler's closure, which holds the submit-time values. If the user edits a field mid-wait and then presses Stop waiting, `cancelled` stays `false`. The cancelled line never shows, and the focus effect never fires. The Stop waiting card unmounts with focus inside it, so focus falls to `<body>`. That is exactly the WCAG failure the effect's own docblock (lines 990-999) exists to prevent.

Both break 285-06-PLAN's own must-haves. The plan says the line "disappears as soon as any of the five fields changes" and the change "MUST NOT change … what a cancelled or refused attempt tells the user". The `cancelledFor` shape came from the plan, so the defect starts there, but the shipped code carries it.
**Fix:** Restore "reset on change" semantics with the adjust-during-render shape this phase already uses elsewhere. That keeps the old behaviour exactly and needs no effect:
```tsx
const [cancelled, setCancelled] = useState(false);
const inputsKey = JSON.stringify([exchange, nickname, apiKey, apiSecret, passphrase]);
const [prevInputsKey, setPrevInputsKey] = useState(inputsKey);
if (prevInputsKey !== inputsKey) {
  setPrevInputsKey(inputsKey);
  setCancelled(false);   // one place; a sixth field must join inputsKey
}
// fresh attempt: setCancelled(false); user abort: setCancelled(true);
```
An edit mid-wait then clears a still-false flag, and the later cancel sets `true`. The line shows and focus moves, as before. A revert no longer re-arms the line. Add one test: type a character, delete it, and assert the line stays hidden and `document.activeElement` is still the input.

### WR-02: Recommendations page, the rewritten fail-closed gate arms have no test that can fail

**User-facing:** compliance gate. The code reads correct today.
**File:** `src/app/(dashboard)/recommendations/page.tsx:113-131`
**Issue:** This phase rewrote the recommendations attestation gate the same way as the discovery layout: it removed the in-try and in-catch returns, added the `else`, and left one post-try return. 285-07 added `discovery/layout.test.tsx` to pin the error, throw and no-row arms, but nothing pins them for the recommendations page. All five `recommendations/page.*.test.tsx` files seed only the attested arm (`{ data: { attested_at: "2026-01-01…" }, error: null }`). If `if (!attestedAt)` were neutered, or `attestedAt` were assigned in the error branch, every existing test would stay green. CLAUDE.md's testing rule says compliance and data-integrity gates must be able to fail.
**Fix:** Add `recommendations/page.attestation-gate.test.tsx`, mirroring `discovery/layout.test.tsx`, with four arms: an error renders the gate with no children and logs `[recommendations] attestation lookup failed:`; a throw renders the gate; no row renders the gate; attested renders the page. Prove it can fail by neutering the final `if (!attestedAt)`, restoring from a byte backup.

### WR-03: ScenarioComposer, the rewritten peer-rank "never a stale real rank" invariant is not pinned

**User-facing:** the honesty invariant on a displayed percentile rank. The code reads correct today.
**File:** `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx:4226-4276`
**Issue:** The red-team rule "a new blend must never keep showing the previous blend's real decile rank" used to be enforced by `setScenarioPeer(null)` at the top of the fetch effect. 1b4b7f7ec replaced it with a request-keyed result: `scenarioPeer` is derived only while `peerResult.key === peerRequestKey`. I traced it and it is correct: a new key derives `null` at once, a non-finite blend derives `null`, and the abort plus the key guard stop a superseded response. But 285-04's PROOF-01 N2a showed that replacing the derivation with `peerResult?.peer ?? null` (ignoring the key) leaves all 603 ScenarioComposer tests green. The mechanism behind a user-facing honesty property was rewritten in this phase, and nothing can catch it regressing.
**Fix:** Add a test with a mocked `/api/scenario/peer-rank` and fake timers. Resolve a rank for blend A, then change a weight so blend B's metric triple differs, and assert `scenario-peer-percentile` (or the panel's test id) is absent before B's debounce and response land. Prove it RED with the N2a neuter.

## Info

### IN-01: cross-tab, latest-value refs now lag one effect pass behind child effects
**File:** `src/lib/storage/cross-tab.ts:245-250`
**Issue:** The refs are synced in the host component's first passive effect. Child effects, and layout effects anywhere, run before it in the same commit. If a child effect called `removeStored` (reads `keyRef`) in the commit where `key` flips, it would act on the previous key. `persist` (reads `codecRef` and `sentryAreaRef`) is only reached from the host's own later effects, timers and the unmount flush, so it is unaffected. The SUMMARY records this edge, and no in-repo consumer does it.
**Fix:** None needed now. If a consumer ever needs it, sync the refs in `useLayoutEffect` (insertion and layout run before child passive effects), or pass `key` explicitly to `removeStored`.

### IN-02: cross-tab, the `isHydrated` edge recorded as T-285-15 is effectively unreachable
**File:** `src/lib/storage/cross-tab.ts:543`
**Issue:** "Never hydrated, then disabled, then enabled reads `false`" needs the hook to have been enabled and deferred without its mount hydration effect ever running, which React does not allow. For every reachable path the result equals the old value: a mount while disabled initialises `isHydrated` to `true`, and a mount while enabled hydrates in its first effect. Recorded so nobody spends time on it.
**Fix:** None.

### IN-03: EquityChart, the "Scenario tab mount-time stamp" has no live caller, and two comments name a consumer that no longer exists
**File:** `src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx:340`, `:625-626`, `:1636-1646`
**Issue:** ScenarioComposer no longer mounts `EquityChart`: it imports only `toWealth` (ScenarioComposer.tsx:201, with the swap noted at :10-18). The only header-showing mount is `scenario-share/[token]/page.tsx:522`, and it passes no `lastSyncAt` or `stale`, so its header always reads "no sync yet" and the stale overlay never renders. The frozen `mountedAtMs` clock therefore changes nothing visible today. If a future caller passes `lastSyncAt` without `nowMs`, a sync that lands after mount gives a negative age, which `formatRelativeTime` renders as "just now". That is the "sync just now" lie B14 exists to kill.
**Fix:** Fix the comments: "the Scenario tab" should read "the scenario-share page, which passes no `lastSyncAt`". Optionally, make `nowMs` required wherever `lastSyncAt` is passed.

### IN-04: ComputeJobsTable, a page-one response slower than the 10 s tick is never applied
**File:** `src/components/admin/ComputeJobsTable.tsx:137-160`, `:204-211`
**Issue:** With auto-refresh on, each tick bumps `refreshTick`, which cancels the in-flight page-one read. If the API takes longer than 10 s, no response is ever applied, and the table shows the loading line indefinitely. The old code applied every response as it landed. The interval also no longer restarts on a filter change (its deps dropped `fetchJobs`), so the first refresh after a filter change can arrive sooner than 10 s. Admin only.
**Fix:** Optional: skip a tick while a page-one read is in flight, or restart the interval on a filter change by adding the filters to its deps.

### IN-05: MatchEvalDashboard, A to B to A shows A's last settled outcome while A refetches
**File:** `src/components/admin/MatchEvalDashboard.tsx:59-68`
**Issue:** `settled` holds only the last settled key. If the lookback goes A to B and back to A before B settles, `settled.key === requestKey` again. A's previous error or metrics render while the A refetch is in flight, with no spinner. The data is A's own, so this is a missing loading state rather than wrong data. Admin only.
**Fix:** None required. To restore the spinner, include a monotonically increasing request id in `requestKey`.

### IN-06: AllocatorMatchQueue, handler-path latest-wins and `await load()` are correct but unpinned
**File:** `src/components/admin/AllocatorMatchQueue.tsx:251-302`
**Issue:** I traced the code and it is correct. The effect takes its own `loadIdRef` id, so a handler `load()` started during the initial read supersedes it. The initial read's `finally` does not clear `loading`, and the cleanup bump invalidates both paths. 285-05 N2 and N3 showed that no test fails if the id checks are removed or `await load()` becomes `void load()`. The handler path is code this phase left unchanged, and the page is admin only.
**Fix:** Optional test: `recomputing` stays true until the reload settles, and an older load resolving after a newer one does not overwrite `data`.

### IN-07: Relative-age captions now freeze between fetches
**File:** `src/components/connect/KeyPermissionBadge.tsx:121`, `:236`; `src/components/admin/ComputeJobsTable.tsx:129`, `:254`; `src/components/admin/AllocatorMatchQueue.tsx:234`, `:516`
**Issue:** "Detected … ago", the job ages and "Computed Nh ago" used to re-read `Date.now()` on every render. They now read a clock stamped when data lands. While the user stays on the page with no new fetch, for example with auto-refresh off, the age no longer advances on unrelated re-renders. The old code did not tick either (it had no timer), so the visible difference is small.
**Fix:** None required. If an advancing age matters, feed a minute tick the way `EquityChartWidgetInner` does.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
