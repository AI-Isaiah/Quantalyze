---
phase: 294-keyremoval
pr: 3
reviewed: 2026-12-22
depth: deep
diff_base: phase-294-keyremoval
head: c5ba91a79
files_reviewed: 25
files_reviewed_list:
  - e2e/axe-app-wide.spec.ts
  - e2e/reflow-sweep-authed.spec.ts
  - src/__tests__/degrade-warning-scan.test.ts
  - src/__tests__/holdings-history-reader-census.test.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.recompute-note.test.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.recompute-note.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx
  - src/app/(dashboard)/allocations/components/RecomputeNote.tsx
  - src/app/(dashboard)/profile/page.tsx
  - src/app/(dashboard)/strategies/StrategiesSection.tsx
  - src/components/auth/ProfileTabs.test.tsx
  - src/components/auth/ProfileTabs.tsx
  - src/components/exchanges/AllocatorExchangeManager.departed-history.test.tsx
  - src/components/exchanges/AllocatorExchangeManager.feeds.test.tsx
  - src/components/exchanges/AllocatorExchangeManager.test.tsx
  - src/components/exchanges/AllocatorExchangeManager.tsx
  - src/components/exchanges/ExchangesTabContent.test.tsx
  - src/components/exchanges/ExchangesTabContent.tsx
  - src/components/exchanges/key-feeds-confirm.test.ts
  - src/components/exchanges/key-feeds-confirm.ts
  - src/lib/degrade-warnings.test.tsx
  - src/lib/degrade-warnings.ts
  - src/lib/departed-history.test.ts
status: issues_found
findings:
  critical: 0
  high: 0
  medium: 3
  low: 5
  info: 4
  total: 12
---

# Phase 294 PR-3 (UI): code review

Review by reading only. No test, typecheck, lint, browser or e2e run was made for this review.

## Summary

The destructive path is sound. Each button sends exactly one RPC, with the key id of the row that was opened. `p_history_inclusion` is `"include"` only while the switch is shown and on, and `null` otherwise. A 23503 re-runs the checks in the same tick, so `Delete key` is never briefly enabled. Tombstones offer no credential action and keep the history switch. The notes are filtered per key and read from props, not state.

The three MEDIUM findings are about what the owner is told. All three are user-facing. None sends a wrong RPC or loses data. WR-02 and WR-03 change copy that the plan or the UI-SPEC pins, so they need the founder's word.

## MEDIUM

### WR-01: the removal can be confirmed before, or without, the unknown-identity question

**Classification:** WARNING, MEDIUM, user-facing (not data integrity: the history is kept and the row's switch can include it later)
**File:** `src/components/exchanges/AllocatorExchangeManager.tsx:857` (`unknownAccount`), `:1117` (`handleDeleteKey`), `:2261` and `:2270` (the two buttons)

**Issue:** `unknownAccount` needs the key's first and last returns day. Until that read answers, `departedHistoryInclusion` returns `no_returns`, so the line and the switch are absent. The buttons wait only for the feeds read (`deleteFeeds`), never for the returns read. Two scenarios follow for a live key with no account id and with returns:

1. The feeds read answers first. The owner clicks `Delete key`. `p_history_inclusion: null` is sent and the history leaves the book, while the dialog said only "Its history through {day} stays in your allocation's performance."
2. The returns read fails. The dialog never shows the line, the switch or any error, for as long as it stays open. `Retry check` is not offered, because it belongs to the feeds read. The same false sentence stands.

P-10 requires the dialog to say that this history is excluded. The repo's own test shows scenario 2: "a returns read that failed for the dialog is read again for the departed card" (`AllocatorExchangeManager.departed-history.test.tsx:566`) disconnects with no question asked and ends with the switch off. Plan 14's summary lists this as a known limit. It is not among the items already going to the founder.

**Fix:** treat the returns read as one of the dialog's checks, with the same rule the feeds read has.

```tsx
const daysOpen =
  isAllocatorRole && confirmDeleteId !== null &&
  !(confirmDeleteId in returnsDays) && !historyLoadFailed[confirmDeleteId];
const daysFailed =
  isAllocatorRole && confirmDeleteId !== null && !!historyLoadFailed[confirmDeleteId];
// Disconnect key: disabled={deleteLoading || feedsOpen || daysOpen}
// Delete key:     disabled={deleteLoading || feedsUnknownOrOpen || daysOpen || daysFailed}
```

On `daysFailed`, show a "could not check this key's history" line and offer `Retry check`, which also clears `historyLoadFailed` for that key so the effect reads again. Change the test above, and add one that holds the returns read open and asserts both buttons are disabled.

### WR-02: the Disconnected card says history is reflected when it is not

**Classification:** WARNING, MEDIUM, user-facing
**File:** `src/components/exchanges/AllocatorExchangeManager.tsx:1941-1942`

**Issue:** the card's subline always reads "{n} keys stopped syncing. Historical holdings stay reflected in past performance." This PR makes it untrue in two common states:

- **Manager-only.** Before 294 a manager's deleted key vanished. Now every delete leaves a tombstone in this card, under a sentence about holdings and performance. A manager has no allocator book, and a deletable key feeds no strategy, so there is no performance for it to be reflected in.
- **Allocator or both, unknown identity, switch off (the default).** The row directly below says "History not included: we cannot tell whether this key read the same exchange account…". The subline says the opposite.

Plan 15 says "the shipped subline stays". UI-SPEC S8.5 does not mention the subline, although plan 15's summary cites S8.5 for keeping it.

**Fix:** drop the second sentence. Each allocator row already states whether its own history counts, and until which day. If the founder wants to keep it for allocators, render it only when `isAllocatorRole` and accept the second contradiction.

### WR-03: an allocator is told to use an edit page they cannot open

**Classification:** WARNING, MEDIUM, user-facing
**File:** `src/components/exchanges/key-feeds-confirm.ts:105-118` (`strategyLinkedRefusal`), called at `AllocatorExchangeManager.tsx:2142`

**Issue:** an allocator-only owner opens the dialog on a key that feeds their strategy. The dialog says "Disconnect it instead, or link another key to {Strategy} on its edit page first." `/strategies/[id]/edit` is guarded by `requireRolePage(supabase, user, "manager")` (`strategies/[id]/layout.tsx:46`), which redirects an allocator to their own home. `/strategies` gives an allocator no Edit link either (`strategies/page.tsx:1473`, `editHref: isManager ? … : undefined`). `feedHref` in the same component already documents this: "an allocator has no edit route". The second half of the instruction is a dead end for that role.

This is the approved S8.3 text for "allocator, both", so it is a spec gap and not an implementation slip. It needs a founder decision.

**Fix:** pass the role instead of `managerOnly`, and end the allocator form after the first option: `{Strategy} uses this key, so it cannot be deleted. Disconnect it instead.` Keep the current text for `both`.

## LOW

### WR-04: a second Esc during a request can hide the dialog that would show the failure

**File:** `AllocatorExchangeManager.tsx:2156-2162`; `src/components/ui/Modal.tsx`
By the HTML close-watcher rules, a browser may make only the first `cancel` preventable without a new user gesture. A second Esc then closes the `<dialog>`, `onClose` returns early on `deleteLoading`, and React still holds `open`. If the RPC then fails, the error is invisible. No removal dialog opens again until a reload, because `open` never changes. On success everything resets. The path is read from the code and the spec; it was **not verified in a browser**. The jsdom test models a single Esc only. `StrategiesSection` ships the same pattern.
**Fix:** in `Modal`, call `showModal()` again when `close` fires while `open` stays true.

### WR-05: Disconnect ignores the RPC's `false` answer

**File:** `AllocatorExchangeManager.tsx:1130`
`disconnect_allocator_api_key` returns `false`, and stores no history choice, when the key was already disconnected (for example in another tab). The handler reads only `error`, so it stamps `history_inclusion: "include"` locally and closes as a success. The next refresh turns the switch back off without a word.
**Fix:** read `data`, and apply the local `history_inclusion` only when it is `true`.

### WR-06: a poll already in flight can put the removed row back for one round trip

**File:** `AllocatorExchangeManager.tsx:1147` and the `prevInitialKeys` merge
A 5-second refresh rendered before the RPC committed, but delivered after the local stamp, restores the active row with `Sync now` and `Disconnect key` until the next refresh lands. The pattern is older than this PR and corrects itself.
**Fix:** none needed for this PR.

### WR-07: a persistent status-read failure reports to Sentry on every poll

**File:** `src/app/(dashboard)/profile/page.tsx:63`
The page re-renders every 5 seconds per open tab, and `readRecomputeState` captures each failure. An outage gives about 12 events a minute per tab for every owner with a lifecycle stamp. Plan 15's summary records this.
**Fix:** capture once per outage, or sample this tag.

### WR-08: the `/strategies` disconnect confirm still carries the sentence S8.1 removed

**File:** `src/app/(dashboard)/strategies/StrategiesSection.tsx:166`
"Your historical holdings … are reflected in past performance" is untrue for an unknown-identity key, and this confirm offers no include switch. The sentence is older than this PR. Plan 14's summary leaves it to the owner.
**Fix:** decide it together with WR-02.

## INFO

- **IN-01:** S8.1 paragraph 2 ("Its history … stays in your allocation's performance") is unconditional. It is also untrue for a revoked key the owner already excluded and for a key with no returns. The copy is approved verbatim.
- **IN-02:** when the owner removes their only live key, the Overview returns the connect-a-key state before `RecomputeNote`, so no note shows there. There are no figures on that screen to date. Holdings and Profile still show it.
- **IN-03:** stale text: `profile/page.tsx:107` still mentions the disconnect modal's "holdings-purge", and one test is still titled "row button label reads 'Disconnect'".
- **IN-04:** the removal dialog's title now carries the owner's label and has no wrap rule, so one long unbroken label can widen the dialog. The reflow spec cannot see this: it measures the page, and its label contains spaces.

## The new e2e flows

By reading, the seeding, selectors and login fit the helpers and nothing blocks them:

- Both seeded keys get an account id, so the switch does not appear, and neither feeds a strategy, so `Delete key` is offered.
- `seedAllocatorBook` writes an `equity_curve` row with `computed_at` defaulting to `now()` and no watermark, so the later delete yields a pending line.
- One key stays live, so the Overview does not take the empty branch.
- Only the active allocations tab mounts, so `recompute-note` resolves to one element there.
- `aria-prohibited-attr` returns "needs review", not a violation, for the venue tags in the installed axe-core 4.14.0. Its `region` rule exempts `<dialog>`.

Existing specs that match the row button use its `aria-label`, which did not change. The `Cancel` clicks in `manager-keys.spec.ts` belong to other dialogs.

**Not verified:** whether `/profile?tab=exchanges`, or the Overview and Holdings tabs with a seeded book, are already free of axe violations. No earlier spec scans them under the strict rule set. A first red there may be an older defect on the page.

## Tests

The changed unit tests assert the exact RPC name and arguments, exact copy, and disabled states, and their fakes throw on an unexpected table read. They can fail for the behaviour they name. The gap is WR-01: one test pins the silent path as correct, and none covers the race.

## Fix round 1

Only WR-01 was in scope (the silent-failure review reported the same defect). WR-02, WR-03 and every LOW and INFO item are unchanged.

### WR-01: fixed in `75c9e16f3`

**Fix** (`AllocatorExchangeManager.tsx`, allocator and both roles; manager-only is unchanged):

- While the opened key's returns-day read is pending, `Disconnect key` and `Delete key` are held.
- The read is bounded by `FEEDS_READ_BOUND_MS`, so a hang becomes a failure. The bound covers the whole returns-day and anchor batch, because both are committed together.
- When the read failed, `Delete key` stays held, `Disconnect key` is offered, the dialog shows the shipped history-load sentence, and `Retry check` clears that key's failure and reads again. The same button still re-runs a failed feeds read.
- A key whose returns days are already loaded behaves as before.

**Tests** (`AllocatorExchangeManager.departed-history.test.tsx`): the test that pinned the silent failure now asserts the sentence. Added: the click before the answer, the failed read, the retry (returns read alone, and with the feeds read), the bound.

**RED**, unfixed component with the final test file: `Tests  6 failed | 30 passed (36)`

- `× a returns read that failed for the dialog is read again for the departed card`
- `× holds both buttons until the returns read answers, then the switch's choice rides the call`
- `× a failed returns read holds Delete key, offers Disconnect and says it could not check`
- `× Retry check reads again after the returns read failed`
- `× Retry check reads again after the returns read and the feeds read failed`
- `× a returns read that never answers fails at the feeds read's bound and holds nothing for good`

**Neuters** of the fixed component, each restored from a byte copy and checked with `cmp`:

- bound removed: `Tests  1 failed | 35 passed (36)` (the bound test)
- `Delete key` not held on failure: `Tests  2 failed | 34 passed (36)` (failed read, bound)
- `Retry check` keeps the failure: `Tests  2 failed | 34 passed (36)` (both retry tests)

**GREEN:**

- the changed test file: `Tests  36 passed (36)`
- `src/components/exchanges`, the two `StrategiesSection` suites, `ProfileTabs` and the six censuses that name the file: `Tests  1 failed | 496 passed | 4 skipped (501)`. The one failure was a fault in a new test (its one-time fetch failure was used by the mount-time list read). The test was corrected and its file re-run; the component did not change after this run. The 4 skips are the live-database tests in `delete-allocator-api-key-rpc.test.ts`.
- `npm run typecheck` and `eslint` on the two changed files: exit 0.

**Open:**

- The history-load sentence says "Refresh the page to try again" beside a `Retry check` button. It is the shipped copy, reused as decided. A change is a copy item for the founder.
- The departed-key cards share the bounded read, so a hung read now shows their failed line after the bound instead of loading for good.
- No e2e or browser run was made.

## Founder ruling and review round 2 (2026-12-23)

PR-3 was rebuilt on current `main` (`ship/294-pr3`): only its own 26 files were applied, with no conflict.

- **WR-02: fixed.** The card's subline ends after "stopped syncing." (founder ruling, 294-CONTEXT.md).
- **WR-03: fixed.** `strategyLinkedRefusal` takes the role; the allocator form ends at "Disconnect it instead." (same ruling).
- **WR-08 stays open.** The `/strategies` disconnect confirm still says "reflected in past performance". It was not one of the ruled items.

Round 2, `gsd-code-reviewer` and `silent-failure-hunter` on the rebuilt diff: 0 CRITICAL, 0 HIGH, 2 MEDIUM, both user-facing, both fixed.

- **R2-01 MEDIUM, fixed.** A manager-only account could be told "Recomputing your allocation since…": the daily run composes a row for any key owner. The note on a key row is now for `allocator` and `both` only.
- **R2-02 MEDIUM, fixed.** When the server refused a delete (23503) and the re-check then failed, the dialog said only that the check failed. It now says "Could not delete this key." first, the words its other delete failure already uses.

LOW, recorded and not fixed:

- `returnsDays` read for a departed card survives a Reconnect in the same page session, so the next removal dialog can miss the include switch until a reload.
- Reconnect on a key deleted in another tab says "Reconnect failed — try again"; the next refresh turns the row into a tombstone.
- `delete_allocator_api_key` answers the same for a key that was already deleted, so a history choice that was not stored is not reported (as WR-05).
- A disconnect or delete RPC that hangs has no client bound, and the dialog cannot be closed until it ends.
- The page-level wiring in `profile/page.tsx` is covered by the e2e flows only. A manager's page still runs the status read, whose lines are not shown.
- The dialog body explains Delete key when a linked key does not offer it (approved S8.1 text).

Round 3, `gsd-code-reviewer` on the round 2 fixes: both hold, 0 CRITICAL, 0 HIGH, 0 MEDIUM. LOW, recorded and not fixed: after a refused delete, a failed Disconnect leaves both sentences on screen (both are true), and a second failed `Retry check` drops the "Could not delete this key." part.

## Coordinator review of #1582 (2026-12-23)

- **C-01, fixed, awaiting founder.** The recompute note on Holdings was untrue, because Holdings' figures do not come from the recompute. The mount and its test are removed. The payload prop stays, because Overview reads it. The e2e flows check the note on Profile and Overview.
- **C-02, fixed, awaiting founder.** "its positions leave Holdings" is replaced by a sentence that is true on `main` and after #1562. RED on the shipped sentence: `× is titled 'Remove {key label}?' and says what each action does, dated today in UTC`, `Tests  1 failed | 160 passed (161)`.
- **Found by the first CI run of the new axe flow, not fixed here.** The Holdings tab fails two axe best-practice rules on markup that is already on `main`: `empty-table-header` (the "Notes" column of the positions table has no text) and `heading-order` (an `h3` follows the page's `h1`). The run scanned Profile, the open dialog, the tombstone row and Overview clean first. This PR no longer changes Holdings, so its flow no longer scans that tab; the two defects need an owner.

## Independent review of the late corrections (2026-12-23)

`gsd-code-reviewer` on `77ed50592..b684deabe`: 0 CRITICAL, 0 HIGH, 4 MEDIUM, all user-facing copy. Holdings, the "keeps listing" sentence and the note's naming of the curve and factsheet were confirmed.

- **M1, fixed.** A draft with key windows keeps its keys even when it has only one, because `api_key_id` stays NULL. The dialog names key windows, not the number of keys.
- **M2, fixed.** The note could date the figures "before that change" with a time after it (a reconnect and a disconnect close together).
- **M3, fixed.** While the history is rebuilding, Overview draws neither the curve nor the factsheet, so the note no longer dates them. It dates the last finished recompute.
- **M4, for the founder.** "its capital leaves AUM" is untrue until #1562 ships. Approved text, not changed; the question is in 294-CONTEXT.md.
- LOW, recorded: "removed" means a key's credentials, its history can stay as a Deleted row; three docstrings still say "the figures".

Re-review of these fixes: M1 to M3 hold; one more MEDIUM, fixed: "Both show new figures when the recompute finishes" was untrue when the last live key is gone or the history is rebuilding, so the sentence says when the note clears. LOW, recorded: a failed derive that also saved a refusal row can be named as the last finished recompute.
