---
phase: 294-keyremoval
plan: 15
subsystem: ui
tags: [react, nextjs, api-keys, recompute, tombstone, accessibility, playwright, vitest]
status: complete

requires:
  - phase: 294-keyremoval
    provides: "plan 11: readRecomputeState and buildRecomputeNotes; plan 13: RecomputeNote; plan 14: the S8.1 to S8.3 removal dialog"
provides:
  - "the S8.4 pending-recompute note under the changed key on Profile, Exchanges"
  - "the S8.5 tombstone row and the Disconnected and deleted keys card heading"
  - "the row button label Disconnect key, with focus returning to it"
  - "key removal describes in the axe and reflow specs"
affects: []

actuals:
  tokens: 12033
  tasks: 3
  commits: 4
plan_head_before: 7c821734acafcf051f5dbb7eae359cf00088a554
plan_head_after: d4cc6d69d5528bdd8f6e6108bd8769f4ddc82bdc
commits: 4

key-files:
  created: []
  modified:
    - src/app/(dashboard)/profile/page.tsx
    - src/components/auth/ProfileTabs.tsx
    - src/components/exchanges/ExchangesTabContent.tsx
    - src/components/exchanges/AllocatorExchangeManager.tsx
    - src/components/exchanges/AllocatorExchangeManager.test.tsx
    - src/components/exchanges/AllocatorExchangeManager.departed-history.test.tsx
    - src/components/exchanges/ExchangesTabContent.test.tsx
    - src/components/auth/ProfileTabs.test.tsx
    - src/app/(dashboard)/allocations/components/RecomputeNote.test.tsx
    - src/lib/departed-history.test.ts
    - e2e/axe-app-wide.spec.ts
    - e2e/reflow-sweep-authed.spec.ts

key-decisions:
  - "The profile page reads the recompute state only when a key carries a lifecycle stamp, as My allocation does"
  - "A tombstone row, and a disconnected row with a pending note, are not dimmed to 75%"
  - "Focus returns through a ref to the clicked row button, not through the dialog's native return"
  - "A tombstone offers no Reconnect, Sync now or Update password"

requirements-completed: ["KEY-01", "KEY-02"]

coverage:
  - id: D1
    description: "Each key row shows its own pending or failed recompute line, and nothing when the status read failed"
    requirement: "KEY-01"
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#the pending-recompute note on a key row (294-15, S8.4)"
        status: pass
      - kind: unit
        ref: "src/components/auth/ProfileTabs.test.tsx#the API keys tab receives the recompute notes (294-15)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The profile page builds the lines from the owner's own status read"
    requirement: "KEY-01"
    verification:
      - kind: e2e
        ref: "e2e/axe-app-wide.spec.ts#key removal"
        status: unknown
    human_judgment: true
    rationale: "No unit test renders the page; only typecheck and the acceptance greps ran. The e2e-seeded run on the PR head is the first run that exercises it"
  - id: D3
    description: "A deleted key stays as a tombstone row with its history controls and no credential action"
    requirement: "KEY-02"
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#the tombstone row and the key row button (294-15)"
        status: pass
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.departed-history.test.tsx#a deleted key keeps its history controls (294-15)"
        status: pass
      - kind: unit
        ref: "src/lib/departed-history.test.ts#isDepartedKey, a tombstone (294-15)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The row button reads Disconnect key and gets focus back when the dialog closes without a removal"
    verification:
      - kind: unit
        ref: "src/components/exchanges/AllocatorExchangeManager.test.tsx#closing with Keep key / Esc returns focus to that row's button"
        status: pass
    human_judgment: true
    rationale: "Proven in jsdom only; no real browser was run"
  - id: D5
    description: "axe reports zero violations and no sideways page scroll across the removal states"
    verification:
      - kind: e2e
        ref: "e2e/axe-app-wide.spec.ts and e2e/reflow-sweep-authed.spec.ts, titles containing key removal"
        status: unknown
    human_judgment: true
    rationale: "Registered with --list only; not run locally"
  - id: D6
    description: "The note inside a key row and the tombstone row look right in a browser"
    verification: []
    human_judgment: true
    rationale: "Not opened in a browser. On a wide row the long sentence wraps inside the label column, and nobody has seen it"
  - id: D7
    description: "Long text on the S8 surfaces at 320px"
    verification: []
    human_judgment: true
    rationale: "Visual check; this phase wires no 320px run (plan backstop)"

duration: "28 min"
completed: 2026-12-22
---

# Phase 294 Plan 15: note under the key row, tombstone row, e2e coverage Summary

**Profile, Exchanges now shows a pending recompute under the changed key, keeps a deleted key as a record with no credential actions, and labels the row button Disconnect key.**

## Task Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 (tracer) | `6c9b26f0e` | page read, prop through `ExchangesTabContent`, note in each row, `nextRunDay` null component pin |
| 2 | `b21e6b35c` | tombstone row, card heading, row button label and focus, pins |
| fix | `a4a4530b0` | `ProfileTabs` forwards the notes |
| 3 | `d4cc6d69d` | axe and reflow `key removal` describes |

## RED evidence

Test names and assertion lines as vitest printed them.

**Task 1**, before the implementation (`Tests 3 failed | 150 passed (153)`):

```
× hands the server-built note lines to the key manager
× a pending line renders inside its own key's row, active or disconnected, and no other
× a failed line renders the failed sentence under that key's row
TestingLibraryElementError: Unable to find an element by: [data-testid="recompute-note"]
TestingLibraryElementError: Unable to find an element by: [data-testid="recompute-note"]
AssertionError: expected { initialKeys: [], …(2) } to match object { recomputeNotes: [ { …(8) } ] }
```

The null-read case and the `nextRunDay` null case pass without any change, so both were neutered (a fabricated line for a null read; `day: line.nextRunDay ?? "2026-10-03"`):

```
× with no next daily run the sentence drops the daily-run clause and promises none
× a failed status read (null) renders no note
TestingLibraryElementError: Found multiple elements by: [data-testid="recompute-note"]
AssertionError: expected [ [ …(2) ] ] to deeply equal [ [ …(2) ] ]
      Tests  2 failed | 153 skipped (155)
CMP_OK
```

Green: `Test Files 3 passed (3)`, `Tests 160 passed (160)`, `tsc_exit=0`.

**Task 2**, before the implementation (`Tests 7 failed | 243 passed (250)`):

```
× reads Deleted with its day, and offers no Reconnect, Sync now or Update password
× names the card for both once one tombstone exists
× after Delete key the row moves to the card at once, and stays on the refreshed list
× a key deleted elsewhere drops the failed-reconnect helper with its Reconnect button
× names the row button Disconnect key, and Delete key for a manager
× closing with Keep key returns focus to that row's button
× closing with Esc returns focus to that row's button
TestingLibraryElementError: Unable to find an element with the text: Deleted. ...
TestingLibraryElementError: Unable to find an accessible element with the role "heading" and name "Disconnected and deleted keys"
AssertionError: expected 'Disconnect' to be 'Disconnect key'
AssertionError: expected <body><div>…(1)</div></body> to be <button …(2)></button>
```

Neuters for the four that pass without the change: `isDepartedKey` returns false; the active row's balance element copied into the disconnected row; every disconnected key treated as deleted; no departed history on a tombstone. Each file was restored from a `cp` copy and compared with `cmp`.

```
× reads a deleted key, shaped as the key list returns it, as departed
× a disconnected key keeps Reconnect and Update password and is not called deleted
× shows no key-list balance on a disconnected or a deleted row (287 FIND-05)
× a key deleted elsewhere drops the failed-reconnect helper with its Reconnect button
      Tests  4 failed | 6 passed | 209 skipped (219)
CMP_OK_1
× the tombstone row carries the departed-history line and a live switch
TestingLibraryElementError: Unable to find an element by: [data-testid="departed-history-key-dep"]
      Tests  1 failed | 30 skipped (31)
CMP_OK_2
```

Green: `Test Files 3 passed (3)`, `Tests 250 passed (250)`.

The tombstone row test stops at its first failure, so its RED above covers only the chip. Its other lines were then each broken alone (update password shown, Reconnect shown, a relative age in the caption), restored and compared with `cmp`:

```
AssertionError: expected <button …(2)></button> to be null            (AllocatorExchangeManager.test.tsx:3783, Update password)
AssertionError: expected <button …(2)></button> to be null            (AllocatorExchangeManager.test.tsx:3781, Sync or Reconnect group, Reconnect shown)
AssertionError: expected 'MT5Removed MT5DeletedMT5 · Deleted 81…' to contain 'Deleted Oct 1, 2026 · credentials rem…'
CMP_OK password / CMP_OK reconnect / CMP_OK caption
```

**Changes to tests between RED and green.** Task 1's row helper found a row by label text, which the note repeats; it now finds the row by its title line (first green run: `2 failed | 151 passed`). Task 2's caption assertion used `toHaveTextContent` with `normalizeWhitespace: false`, which rewrites non-breaking spaces; it now compares `textContent` (first green run: `2 failed | 388 passed` over the exchanges folder and `departed-history.test.ts`).

No shipped test pinned the row vanishing after a delete, so none needed inverting.

**ProfileTabs fix**, before (`Tests 1 failed | 27 passed (28)`):

```
× shows a key row's note from the page's lines
TestingLibraryElementError: Unable to find an element by: [data-testid="recompute-note"]
```

After: `Tests 28 passed (28)`.

## Task 3: Step 0 and what was run

- **Step 0.** The `e2e-seeded` job in `ci.yml` boots the local Supabase stack and `npm run start`. No step starts an analytics worker, so the recompute job stays pending and the specs assert the note.
- **Listing.** `npx playwright test e2e/axe-app-wide.spec.ts e2e/reflow-sweep-authed.spec.ts --list`: exit 0, 6 tests containing `key removal` (axe at Desktop, mobile, ultrawide; reflow at V390, V640, V960). eslint on both specs exit 0.
- **Not run.** The local stack was not booted (dispatch instruction). The proof is the PR head's `e2e-seeded` run; its run id does not exist yet.
- **What a first run could surface.** No other spec runs axe on `/profile?tab=exchanges`, or on the Overview and Holdings tabs with a seeded book, so violations already on those pages are unmeasured.
- **Limit of the reflow row.** It measures the page's two scrollers. A modal dialog is in the top layer, so the row does not see overflow inside the dialog.

## Acceptance criteria

- `readRecomputeState(supabase` in `profile/page.tsx`: 1. `createAdminClient` in `profile/page.tsx`: 2.
- `Disconnected and deleted keys` in `AllocatorExchangeManager.tsx`: 1. `managerOnly ? "Delete key" : "Disconnect key"`: 1.
- `npm run typecheck`: exit 0. eslint on the touched files: exit 0.

## Census run

At `d4cc6d69d`, with `--maxWorkers=2` under the machine lock: `Test Files 130 passed (130)`, `Tests 3880 passed | 5 skipped (3885)`. The selection is every test file that names a touched file, every test file that walks a directory, `audit-coverage` and `computed-at-reader-census`, less the SQL, migration, lint-rule, prober and restore suites, which read nothing this plan touched. It was not the full suite. The 5 skips are tests that need a live database: the four `it.skipIf(!HAS_LIVE_DB)` cases in `delete-allocator-api-key-rpc.test.ts` and the one in `strategy-analytics-match-columns-schema-sync.test.ts`.

## Deviations from Plan

**1. [Rule 1] `ProfileTabs` dropped the notes.** It passes a chosen set of props to the API keys tab and was not in the plan's file list. The prop is optional, so typecheck was silent and the plan's two component tests passed while no note could reach the page. Fixed in `a4a4530b0`.

**2. [Dispatch] Eligible keys and no next run.** `buildRecomputeNotes` gets `eligibleKeyIds` built with `isPerKeyDailiesEligibleKey`, and `RecomputeNote.test.tsx` pins the `nextRunDay` null sentence.

**3. [Dispatch] A tombstone offers no Update password** either; the route answers 409.

**4. [Codebase convention] The page read is gated on a lifecycle stamp.** The plan says to call `readRecomputeState` after `initialKeys`. The profile page re-renders every 5 s, and a book with no stamp can produce no line, so it follows the dashboard's gate and passes `holdCapture`.

**5. [Rule 2] Dimming removed from two row states.** Disconnected rows carry `opacity-75`, and axe folds ancestor opacity into contrast. By calculation the muted caption falls to about 3:1 and secondary text to about 4:1. The spec puts the Deleted chip at 6.87:1, so a tombstone row is not dimmed, and neither is a disconnected row that carries a note.

**6. [Rule 1] A row that becomes a tombstone drops its client-only helper.** Otherwise "Reconnect failed" could stay under a row with no Reconnect button.

**7. Test hook.** Disconnected rows got `data-testid="allocator-disconnected-row"`.

Each task's tests and code share one commit, as in plan 14.

## Known limits and open items

- A disconnected row with no pending note is still dimmed to 75%, so its muted text is below AA. It was like this before this plan, and the new e2e flows delete rather than disconnect, so no scan covers it.
- The tombstone row keeps the shipped Last sync block, which shows a relative age. The plan bans a relative age in the caption and the note only.
- The card's subline, `Historical holdings stay reflected in past performance.`, is kept as S8.5 and the plan say.
- After a delete the row button no longer exists; no new focus target is set (plan discretion).
- Merge order for PR3: PR2 merged and served in production first. Not checked here.
- `readRecomputeState` reports every failed call to Sentry, and this page re-renders every 5 s. For a book with a lifecycle stamp, a persistent read failure reports once per poll per open tab.
- Every disconnected row's label now sits in a flex wrapper for the chip. `measureKeyRow` in `e2e/manager-keys.spec.ts` measures that label: by reading it, the nearest `.min-w-0` ancestor is still the label column, and the label's scroll and client widths are its own box. Not run.
- `aria-dialog-name` in the installed axe-core matches `[role="dialog"], [role="alertdialog"]` only, so the unnamed `<dialog>` of `Modal` is outside it.
- Left to CI: the full vitest suite, coverage thresholds, repo-wide lint, the build and e2e.

No package installed. No PROD or TEST database contacted. No MT5 figure moves (P-12).

## Known Stubs

None.

## Self-Check: PASSED

Commits `6c9b26f0e`, `b21e6b35c`, `a4a4530b0` and `d4cc6d69d` are ancestors of HEAD; the modified files exist.

## PR-3 gate evidence on the shipped tree (2026-12-23)

Covers plans 13, 14 and 15 and the founder's wording answers. Each row edits one source file, runs the named test files, then restores the file from a byte copy and compares it (`restored True`). Command per row: `npx vitest run --maxWorkers=2 <test files>`.

The edits, as `(name, file, text, replacement, test files)`; `M` is `AllocatorExchangeManager.tsx`, `K` is `key-feeds-confirm.ts`, `D` is `degrade-warnings.ts`, `A` is `src/app/(dashboard)/allocations/`, `MT` is the path of `M` without its extension:

```
('allocator-refusal',K,'if (role === "allocator") {','if (false) {',['src/components/exchanges/key-feeds-confirm.test.ts',MT+'.test.tsx']),
('card-subline',M,'" : "s"} stopped syncing.\n','" : "s"} stopped syncing.\n              Historical holdings stay reflected in past performance.\n',[MT+'.test.tsx']),
('manager-note',M,'(isAllocatorRole && recomputeNotes','(recomputeNotes',[MT+'.test.tsx']),
('refused-says-so',M,'refusedByServer && !refusal\n','false\n',[MT+'.test.tsx']),
('daily-run-clause',D,'a.day === null ? "" : `, and at','false ? "" : `, and at',['src/lib/degrade-warnings.test.tsx',A+'components/RecomputeNote.test.tsx']),
('undimmed-rows',M,'deleted || rowNotes?.length ? "" : " opacity-75"','false ? "" : " opacity-75"',[MT+'.test.tsx']),
('delete-held-history-failed',M,'feedsUnknownOrOpen || daysOpen || daysFailed','feedsUnknownOrOpen || daysOpen',[MT+'.departed-history.test.tsx']),
('refusal-hides-delete',M,'{refusal ? null : (','{false ? null : (',[MT+'.test.tsx']),
('overview-note',A+'AllocationDashboardV2.tsx','<RecomputeNote lines={props.recomputeNotes ?? null} />','',[A+'AllocationDashboardV2.recompute-note.test.tsx']),
('holdings-note',A+'HoldingsTabPanel.tsx','<RecomputeNote lines={props.recomputeNotes ?? null} />','',[A+'HoldingsTabPanel.recompute-note.test.tsx']),
```

RED per edit, then GREEN on the restored tree:

```
## allocator-refusal restored True
× tells an allocator to disconnect and never sends them to the edit page 5ms
× allocator: a linked key offers no Delete key, keeps Disconnect key and says why in amber 24ms
× a server 23503 re-runs the checks and says the same sentence as an amber alert 1026ms
× a server 23503 whose re-read fails holds Delete key with Retry check, never a silent dialog 1034ms
× a server 23503 whose re-read names no strategy holds Delete key with Retry check, never a silent dialog 1028ms
Tests  5 failed | 166 passed (171)
## card-subline restored True
× allocator: the card's subline counts the stopped keys and claims nothing about performance 12ms
× both: the card's subline counts the stopped keys and claims nothing about performance 11ms
× manager: the card's subline counts the stopped keys and claims nothing about performance 5ms
Tests  3 failed | 158 passed (161)
## manager-note restored True
× a manager, who has no allocation, is told of no recompute on any row 14ms
Tests  1 failed | 160 passed (161)
## refused-says-so restored True
× a server 23503 whose re-read fails holds Delete key with Retry check, never a silent dialog 26ms
× a server 23503 whose re-read names no strategy holds Delete key with Retry check, never a silent dialog 23ms
Tests  2 failed | 159 passed (161)
## daily-run-clause restored True
× pending with no daily run promises none, and keeps every other word 6ms
× with no next daily run the sentence drops the daily-run clause and promises none 7ms
Tests  2 failed | 102 passed (104)
## undimmed-rows restored True
× a pending line renders inside its own key's row, active or disconnected, and no other 12ms
× reads Deleted with its day, and offers no Reconnect, Sync now or Update password 3ms
Tests  2 failed | 159 passed (161)
## delete-held-history-failed restored True
× a failed returns read holds Delete key, offers Disconnect and says it could not check 19ms
× a returns read that never answers fails at the feeds read's bound and holds nothing for good 20ms
Tests  2 failed | 34 passed (36)
## refusal-hides-delete restored True
× allocator: a linked key offers no Delete key, keeps Disconnect key and says why in amber 39ms
× both: a linked key offers no Delete key, keeps Disconnect key and says why in amber 18ms
× a server 23503 re-runs the checks and says the same sentence as an amber alert 24ms
× manager: a linked key leaves only Keep key, with the manager sentence and no mention of Disconnect 15ms
Tests  4 failed | 157 passed (161)
## overview-note restored True
× one pending line: the note precedes the glance figures in document order 40ms
Tests  1 failed | 3 passed (4)
## holdings-note restored True
× one pending line: the note follows Positions and precedes the Exposure section 50ms
Tests  1 failed | 3 passed (4)
## GREEN
Tests  319 passed (319)
```

One local failure is not this PR's: `StrategyTable.default-mounts.test.tsx` differs by `outline: medium` against `outline: none`, on a machine with jsdom 30.1.3 where the lockfile pins 31.0.1. CI installs the lockfile and decides that test.

**Later the same day:** the note was removed from Holdings (`294-CONTEXT.md`, "Proposed, awaiting founder"), so the `holdings-note` row above and its test file no longer apply.
