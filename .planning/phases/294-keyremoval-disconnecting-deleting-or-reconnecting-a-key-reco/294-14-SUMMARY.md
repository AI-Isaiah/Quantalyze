---
phase: 294-keyremoval
plan: 14
subsystem: ui
tags: [react, modal, api-keys, accessibility, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "PR1 lifecycle RPCs with p_history_inclusion and the 23503 strategy-link refusal; database.types.ts from plan 09"
provides:
  - "The S8.1 to S8.3 removal dialog on Profile, Exchanges"
  - "strategyLinkedRefusal in key-feeds-confirm.ts"
affects: [294-15]

actuals:
  tokens: 28286
  tasks: 3
  commits: 6
plan_head_before: 4b219319d8ded510228ec8bc276db81ddebfd3e6
plan_head_after: 238d5fffa57dc505741df2e6e25e26b15af62b25

key-files:
  created:
    - src/components/exchanges/key-feeds-confirm.test.ts
  modified:
    - src/components/exchanges/AllocatorExchangeManager.tsx
    - src/components/exchanges/key-feeds-confirm.ts
    - src/components/exchanges/AllocatorExchangeManager.test.tsx
    - src/components/exchanges/AllocatorExchangeManager.feeds.test.tsx
    - src/components/exchanges/AllocatorExchangeManager.departed-history.test.tsx
    - src/app/(dashboard)/strategies/StrategiesSection.tsx
    - src/__tests__/holdings-history-reader-census.test.ts

key-decisions:
  - "The include choice rides the removal call as p_history_inclusion ('include' or null); no second RPC"
  - "A delete refused with 23503 whose re-read names no strategy holds Delete key with Retry check"
  - "StrategiesSection's disconnect confirm copy is unchanged (see StrategiesSection reading)"

requirements-completed: [KEY-02, KEY-03]

coverage:
  - id: D1
    description: "The allocator and both removal dialog reads S8.1, and every removed literal is gone"
    requirement: KEY-02
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#the removal dialog (294-14, S8.1)"
        status: pass
    human_judgment: false
  - id: D2
    description: "An unknown-identity key shows the include switch and its state rides the removal"
    requirement: KEY-02
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.departed-history.test.tsx#the include switch with a removal (294-14, S8.2)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A strategy-linked key offers no Delete key and the refusal names the strategy, in every role"
    requirement: KEY-03
    verification:
      - kind: unit
        ref: "src/components/exchanges/key-feeds-confirm.test.ts#strategyLinkedRefusal"
        status: pass
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#a strategy-linked key (294-14, S8.3, FQ-10)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The dialog opens on Keep key, holds Delete key while checking, and ignores Esc while a removal is in flight"
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#removal dialog states and focus (294-14)"
        status: pass
    human_judgment: true
    rationale: "Esc is proven in jsdom through the cancel event only; no real browser was run"
  - id: D5
    description: "Several strategy names in the refusal wrap inside the dialog at 320px"
    requirement: KEY-03
    verification: []
    human_judgment: true
    rationale: "Visual check; the line carries break-words and nothing measured it"

duration: resumed session, not measured
completed: 2026-12-22
---

# Phase 294 Plan 14: removal dialog (S8.1 to S8.3) Summary

**The removal dialog on Profile, Exchanges now says what Disconnect and Delete do, offers the include switch with the removal, and refuses a strategy-linked key's delete by name.**

This plan was resumed. The first executor committed Task 1 and died with Task 2's tests written and uncommitted. Those tests were kept and are the ones committed.

## Task Commits

1. **Task 1: the allocator dialog reads S8.1** - `a6857aa51`
2. **Task 2: include switch, strategy-linked refusal, manager dialog** - `ba7d6ab30`
3. **Task 3: dialog states and focus** - `7e83d367e`
4. **Fix found at review: the dialog's returns read outlived the dialog** - `a393069d7`
5. **Fix to that fix: a departed card lost its reading** - `238d5fffa`

The sixth counted commit is the first version of this summary (`42b6a5b92`).

## Step 0: has Phase 299 (CSV-01) shipped?

No. The CSV half of the only-connected-key line stays with Phase 299.

```
$ ls .planning/phases/299-*/*-SUMMARY.md
(eval):1: no matches found: .planning/phases/299-*/*-SUMMARY.md
exit 1
$ grep -an 'CSV-01' .planning/REQUIREMENTS.md   (lines cut at 240 characters)
122:- [ ] **CSV-01**: A strategy added from uploaded daily returns (CSV) is part of the portfolio alongside key-based strategies: it counts in performance, risk and the per-strategy breakdown, and in AUM where it carries a capital figure; w
237:| CSV-01 | Phase 299 (v1.25) | Pending |
```

## RED evidence

In the blocks below `AEM` stands for `AllocatorExchangeManager`, and test paths are relative to `src/components/exchanges/` or `src/__tests__/`. Assertion lines are cut at 170 characters.

### Task 1 (reproduced, not the original)

The first executor's RED output was lost. It was reproduced by putting the component back to its `4b219319d` version (a `cp` backup, restored and compared with `cmp`) under the resumed test files. That run was `54 failed | 159 passed (213)`. The cases below fail there and pass at Task 1's component:

```
holdings-history-reader-census.test.ts > allocator_holdings reader census (Phase 268 DEBT-01) > every TypeScript reader of allocator_holdings is classified, with an exact count
    AssertionError: unclassified: src/components/exchanges/AllocatorExchangeManager.tsx reads allocator_holdings (1 call(s), 0 name(s)) and has no TS CENSUS row; classify it 
AEM.departed-history.test.tsx > departed-account history overview > the removal dialog never says a delete removes the account's history (P-10)
    TestingLibraryElementError: Unable to find role="button" and name "Keep key"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > a manager, who has no allocator book, is asked nothing and no returns day is read
    Error: expect(element).toBeEnabled()
AEM.feeds.test.tsx > feeds line (200-07, D-01, D-02) > STALE-ANSWER-DROPPED: a feeds answer older than the newest read never overwrites it
    TestingLibraryElementError: Unable to find role="button" and name "Disconnect key"
AEM.feeds.test.tsx > feeds line (200-07, D-01, D-02) > REFRESH-AFTER-DELETE: a completed Disconnect re-reads the feeds
    TestingLibraryElementError: Unable to find role="button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-UNCHECKED (500): the confirm says it could not check, never that the key feeds nothing
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-UNCHECKED (rejected fetch): the confirm says it could not check, never that the key feeds nothing
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-UNCHECKED (no feeds array): the confirm says it could not check, never that the key feeds nothing
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > R2-03 DISCONNECT-WARNS-ONLY: an unchecked read leaves Disconnect enabled and it runs
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > R2-03 DELETE-HELD-ON-UNCHECKED: with an unchecked read Disconnect is enabled and the irreversible Delete key stays disabled, with Retry offered
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > SFH-3 CONFIRM-RETRY: an unchecked confirm offers one Retry that re-reads and then releases the confirm
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-HELD-WHILE-READING: the confirm button stays disabled until the feeds read answers
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-STALE-ANSWER-DROPPED: an answer for a key whose confirm was closed does not name its strategies on the next key
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Keep key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > is titled 'Remove {key label}?' and says what each action does, dated today in UTC
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > says nothing is erased: no holdings checkbox, count or delete-removes-history sentence, and no holdings read
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > offers Keep key, Disconnect key and Delete key; Keep key closes and changes nothing
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > names the only connected key as such, when no other live key exists
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > does not call a key the only connected one beside another live key, or when it is not live itself
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > Disconnect key sends one call with the key and no history choice
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > Delete key sends one call with the key and no history choice
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > Disconnect key reads 'Disconnecting…' while the RPC is in flight
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > the removal dialog (294-14, S8.1) > Delete key reads 'Deleting…' while the RPC is in flight
    TestingLibraryElementError: Unable to find role="button" and name "Delete key"
AEM.test.tsx > round-2 review: state crossing sections > R2-1: a stale 'click Sync now' helper does not follow a same-tab disconnect
    Error: Unable to fire a "click" event - please provide a DOM element.
AEM.test.tsx > round-2 review: state crossing sections > R2-3: a same-tab disconnect during a queued hold leaves Reconnect enabled, before and after the refresh
    Error: Unable to fire a "click" event - please provide a DOM element.
AEM.test.tsx > manager-only parity (200-10, D-06) > manager-only parity: delete
    Error: expect(element).not.toBeInTheDocument()
AEM.test.tsx > manager-only parity (200-10, D-06) > role both: Disconnect key and Delete key are both offered, each calling its own RPC
    TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Disconnect key"
```

Many of those fail at a helper (no `Delete key` button, or the mock refusing the holdings read) before their NOT-present assertions run. So each removed literal was checked again with soft assertions in a temporary test file (since deleted), against the same old component: `6 failed`, with these lines:

```
AssertionError: literal present: Disconnect Binance?
AssertionError: literal present: We'll stop syncing this key
AssertionError: literal present: stay available for audit
AssertionError: literal present: No historical holdings
AssertionError: literal present: Deleting also removes
AssertionError: button present: Cancel
AssertionError: button present: Disconnect
AssertionError: literal present: Also delete
AssertionError: literal present
AssertionError: checkbox present
AssertionError: literal present
AssertionError: literal present: Deleting also removes
AssertionError: literal present: If this is your last key
AssertionError: literal present: Checking holdings
AssertionError: literal present: Could not check this key's holdings.
AssertionError: button present: Retry
AssertionError: literal present: still has allocator holdings tied to it
AssertionError: literal present: This removes the key from your account
AssertionError: literal present: still has allocator holdings tied to it
```

The two bare `literal present` lines are the `Unchecked:` and `Checked:` help lines.

One case in that block, `a manager, who has no allocator book, is asked nothing`, belongs to Task 2. It fails on the old component only through the shared dialog helper; its own RED is the neuter below.

### Task 2

Run against the component as Task 1 committed it: `28 failed | 185 passed (213)`.

```
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > shows the unknown-identity line with the switch, off by default
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > Disconnect key with disconnect_allocator_api_key, switch on=true, sends p_history_inclusion include
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > Disconnect key with disconnect_allocator_api_key, switch on=false, sends p_history_inclusion null
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > Delete key with delete_allocator_api_key, switch on=true, sends p_history_inclusion include
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > Delete key with delete_allocator_api_key, switch on=false, sends p_history_inclusion null
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > a switch left on is off again when the dialog is reopened
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > after a Disconnect with the switch on, the key's card holds the history as included
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > shows no line or switch for a key whose account is known
    AssertionError: expected [] to have a length of 2 but got +0
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > shows no line or switch for a key the owner already excluded
    AssertionError: expected [] to have a length of 2 but got +0
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > shows no line or switch for a key with no returns to include
    AssertionError: expected [] to have a length of 2 but got +0
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > allocator: a linked key offers no Delete key, keeps Disconnect key and says why in amber
    Error: expect(element).not.toBeInTheDocument()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > both: a linked key offers no Delete key, keeps Disconnect key and says why in amber
    Error: expect(element).not.toBeInTheDocument()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > renders a strategy name holding markup as text
    Error: expect(element).toHaveTextContent()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > a server 23503 re-runs the checks and says the same sentence as an amber alert
    Error: expect(element).toHaveTextContent()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > a server 23503 whose re-read fails holds Delete key with Retry check, never a silent dialog
    TestingLibraryElementError: Unable to find role="button" and name "Retry check"
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > a server 23503 whose re-read names no strategy holds Delete key with Retry check, never a silent dialog
    TestingLibraryElementError: Unable to find role="button" and name "Retry check"
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > manager: titled Delete {venue}?, its own body, Keep key and Delete key only
    Error: expect(element).toHaveTextContent()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > manager: a linked key leaves only Keep key, with the manager sentence and no mention of Disconnect
    Error: expect(element).toHaveTextContent()
AEM.test.tsx > a strategy-linked key (294-14, S8.3, FQ-10) > manager: a server 23503 shows the manager sentence as an amber alert
    Error: expect(element).toHaveTextContent()
key-feeds-confirm.test.ts > strategyLinkedRefusal > answers null for a key that feeds no strategy, so it is deletable
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > names one strategy, twice, and offers Disconnect to an allocator or both
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > names several strategies and asks for another key on each
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > names a composite that holds the key in two windows once
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > a composite with no readable name alone takes the nameless sentence
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > a composite with no readable name beside a named one (linking another key to that one would not unlock it) takes the nameless sentence
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > a composite with no readable name with a blank name takes the nameless sentence
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > never mentions Disconnect to a manager, who is not offered it
    TypeError: strategyLinkedRefusal is not a function
key-feeds-confirm.test.ts > strategyLinkedRefusal > returns a name holding markup as plain text
    TypeError: strategyLinkedRefusal is not a function
```

The manager case passed on that run (nothing read returns days yet). It was seen RED by neutering the role guard on the dialog's returns read, then restoring:

```
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > a manager, who has no allocator book, is asked nothing and no returns day is read
    AssertionError: expected [ { keyId: 'key-x', …(2) }, …(1) ] to have a length of +0 but got 2
```

The feeds pins rewritten for the S8.3 sentence, run against Task 1's component: `3 failed | 22 passed (25)`:

```
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-NAMES: the confirm names every strategy the key feeds, from one read, and does not say they lose anything
    Error: expect(element).toHaveTextContent()
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > SFH-3 CONFIRM-RETRY: an unchecked confirm offers one Retry that re-reads and then releases the confirm
    Error: expect(element).toHaveTextContent()
AEM.feeds.test.tsx > Disconnect / Delete confirm names what the key feeds (200-07, D-01, T-200-15) > CONFIRM-HELD-WHILE-READING: the confirm button stays disabled until the feeds read answers
    Error: expect(element).toHaveTextContent()
```

Not seen RED: the `memberFeeds = []` rewrite of the two manager-only parity delete cases. It is a fixture change (an unlinked key), not a new pin.

### Task 3

Four cases RED before the implementation (`4 failed | 2 passed`):

```
AEM.test.tsx > removal dialog states and focus (294-14) > opens only from a key row: nothing before, and nothing once its key is gone
    AssertionError: expected <dialog …(2)>…(1)</dialog> to be null
AEM.test.tsx > removal dialog states and focus (294-14) > opens with focus on Keep key
    AssertionError: expected <body><div>…(1)</div></body> to be <button …(1)></button> // Object.is equality
AEM.test.tsx > removal dialog states and focus (294-14) > does not close on Esc while Disconnect key is in flight
    AssertionError: expected null to be <dialog …(1)>…(1)</dialog> // Object.is equality
AEM.test.tsx > removal dialog states and focus (294-14) > does not close on Esc while Delete key is in flight
    AssertionError: expected null to be <dialog …(1)>…(1)</dialog> // Object.is equality
```

The other two pin behaviour that already held, so their RED comes from neuters, each restored and proven with `cmp`. Neuter 1 (`onCancel` always prevents):

```
AEM.test.tsx > removal dialog states and focus (294-14) > closes on Esc when nothing is in flight, and sends nothing
    AssertionError: expected <dialog …(2)>…(1)</dialog> to be null
```

Neuter 2 (`Delete key` not held during the checks):

```
AEM.test.tsx > removal dialog states and focus (294-14) > holds Delete key while the checks run
    Error: expect(element).toBeDisabled()
```

### Returns-read fix

A failed read first, then a cached one, each seen RED before its fix:

```
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > a returns read that failed for the dialog is read again for the departed card
    Error: expect(element).toBeEnabled()
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > the dialog's returns read is not kept after it closes: a later open reads again
    TestingLibraryElementError: Unable to find role="switch" and name "Include this account's history"
```

The fix in `a393069d7` also dropped the days of a live key that a departed key's card reads, sending that card back to its loading line. Seen RED before `238d5fffa`:

```
AEM.departed-history.test.tsx > the include switch with a removal (294-14, S8.2) > closing the dialog on a live key leaves a departed sibling's card as it was
    AssertionError: expected 'Checking this key\'s history…' to be 'History included until Jun 10, 2026. …' // Object.is equality
```

## Audit of Task 1's deleted tests

The test titles before and after `a6857aa51` were compared. The vanished ones pinned the holdings checkbox, its count read, the cascade call and the holdings refusals, all removed on purpose. The behaviour that survives keeps a pin: the late-answer drop (`CONFIRM-STALE-ANSWER-DROPPED`), the card staying after a failed delete, and the `Disconnect OKX key` row label. No test needed restoring. Two absence assertions were added (the checkbox help lines and the old holdings refusal), and two stale comments about the cascade were corrected.

## Acceptance criteria

`grep -ac` on `AllocatorExchangeManager.tsx` at the final commit: the old history, stop-syncing, last-key, `Also delete`, holdings-refusal and old manager-body literals each print `0`; `Keep key` prints `2`. `uses this key, so it cannot be deleted` in `key-feeds-confirm.ts` prints `1`.

## Verification

Run locally at `238d5fffa`, all green:

- vitest with `--maxWorkers=2`, `24` files, `674 passed`: every suite in `src/components/exchanges`, both `StrategiesSection` suites, `ProfileTabs`, `holdings-history-reader-census`, `degrade-warning-scan`, `key-storage-census`, `recompute-verdict-census`, `display-sign-single-source`, `no-email-in-copy`, `unbounded-select-census`, `dialog-envelope.invariant`, `signed-in-dollar-census`, `dollar-validation`, `unit-switch-readers`, `check-planning-hygiene`
- `scripts/check-planning-hygiene.ts` (with the first version of this summary tracked)
- `npm run typecheck`
- eslint on the eight touched files

**Not run locally, left to CI on the PR.** A message from agent `a200831e362785f70` during the plan limited local runs to the touched files (under `lockf`, `--maxWorkers=2`) because the machine was overloaded. So these suites that mention the touched files were not run: the `strategies/page.*` suites, `my-strategies-retired`, `phase-149-my-strategies-parity`, `ApiKeyManager`, `ApiKeyForm` (both files), `StrategyForm`, `StrategyTable.default-mounts`, `ContributionWizardOverlay.preselect`, the `wizardErrors` suites, the `validate-and-encrypt` route test and `delete-allocator-api-key-rpc` (needs a database). Also left to CI: the rest of the vitest suite, the coverage thresholds, the build and e2e.

A full `vitest run` had been started and was terminated (exit 143) on that message; it gives no result. Its partial output showed one `ScenarioComposer` case failing at 5027 ms, outside the touched files. It was not rerun alone, although the dispatch asked for that with timeouts.

**Not run at all:** the axe check with the dialog open and the 320px wrap check.

## StrategiesSection reading

No copy change. Its allocator sentence is `We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance.` The 294 disconnect RPC adds a recompute and an include argument; it stopped doing nothing this sentence states. Its only edit is the `deleteFeedsNote` call.

**For the owner to decide:** that is the sentence S8.1 removes from the Profile dialog, and it still shows on `/strategies` (pinned by `StrategiesSection.disconnect.test.tsx`). "Reflected in past performance" is not true for an unknown-identity key, whose history is excluded by default (since 167.1.2), and that confirm has no include switch.

## Deviations from Plan

**1. [Rule 1] The dialog's returns read outlived the dialog.** S8.2 needs the key's first and last returns day, so the dialog now reads them when it opens (allocator and both). A cached or failed read would then have been what the key's card decided from after a removal. Closing the dialog now drops both, unless a departed key's card reads that key (its own, or a live key on the same account). Fixed in `a393069d7` and `238d5fffa`.

**2. Orphaned wording removed.** S8.3 replaces the "loses its key / loses this member" line wherever it could show, so `deleteFeedsNote` lost its `hardDelete` parameter. This touched `StrategiesSection.tsx` in Task 2, outside that task's file list.

**3. `open={!!confirmRow}` replaced `open={!!confirmDeleteId}`,** so the dialog closes when its row is gone.

**4. Refusal forms beyond the two-name copy.** Three or more names join as `A, B and C`; a composite holding the key twice is named once; any nameless or blank-named feed takes the nameless sentence.

**5. Order of body lines.** The unknown-identity line sits directly under paragraph 2 (S8.2), above the only-connected-key line; the Copywriting Contract lists them the other way round.

**6. Process.** Each task's tests and code share one commit, as the dispatch asked. The branch is `phase-294-p14`, not the executor's usual `agent-*` name; the dispatch's branch check was followed.

## Known limits

- The buttons are not held while the returns days are read. A removal clicked before the switch appears sends no include choice, so the default (excluded) applies; the card's switch still offers it afterwards.
- If that read fails, the dialog shows no unknown-identity line and no message; the card reads again after the removal.
- The only-connected-key line ignores CSV strategies until Phase 299.

## Next Phase Readiness

- Merge order for the PR: PR2 merged and served in production before PR3 merges (the plan's precondition). Not checked here.
- Plans 10 to 12 have no SUMMARY on this branch; the orchestrator built this plan ahead of them.
- The key row's button rename and the focus return to it belong to plan 15.

## Self-Check: PASSED

The created and modified files exist and the four task commits are ancestors of HEAD.
