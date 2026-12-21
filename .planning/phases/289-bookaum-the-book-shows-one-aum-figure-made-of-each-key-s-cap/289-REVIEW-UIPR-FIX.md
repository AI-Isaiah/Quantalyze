---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
fixed_at: 2026-12-21T10:30:00Z
review_path: .planning/phases/289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap/289-REVIEW-UIPR.md
iteration: 1
findings_in_scope: 7
fixed: 7
skipped: 0
status: all_fixed
---

# Phase 289: UI PR review fix report (round 1, part 1)

**Scope:** WR-01 + SF-01 + SF-02 (one root), WR-02, WR-03 + SF-04 (one root). WR-04 (the commit
route and `AddAllocationFlow.tsx`) is another fixer's. LOW and Info findings are not fixed, per the
repo rule. SF-03 is plan 13's founder checkpoint q9.

**Verification ran in:** the main checkout of this worktree (`quantalyze-289`, branch
`phase-289-bookaum`), not an isolated temp worktree, as the caller instructed. The numbers are
reproducible from this tree.

Logic fixes, so each is `fixed: requires human verification` for its semantics (the tests below
prove each arm can fail, not that the chosen reading is the founder's).

## Fixed Issues

### WR-01 + SF-01 + SF-02: `readKeyTerminals` is all-or-nothing

**Files modified:** `src/lib/aum-breakdown.ts`, `src/lib/aum-breakdown.test.ts`,
`src/lib/queries.test.ts`, `src/app/(dashboard)/allocations/components/GlancePanel.tsx` (one stale
comment)
**Commit:** c33e8c99e
**Applied fix:** the reader returns `null` when any entry is dropped (bad field or unowned id),
when an `api_key_id` repeats, or when the list is empty. The counts-only console and Sentry report
on a drop is kept (a repeated id reports `received N, kept N`). The doc comment is rewritten.

Callers checked: `queries.ts` `derivePhase07Fields` (`keyTerminals` is `null` or the whole list),
`AllocationDashboardV2.tsx` -> `buildStrategyRows(null, ...)` is `null` -> `GlancePanel` prints
`AUM_PARTIAL_LINE` and the S2 gate (`strategyRows !== null && length > 0`) hides the table;
`AllocatorExchangeManager.tsx` reads `terminals ?? []`, so `null` keeps the shipped segment.

`[]` as "no strategy": the only writer of an empty list is the compose on an EMPTY curve
(`allocator_equity_compose.py`: "`[]` when the curve is empty"), and an empty curve has no AUM
(`allocationAum` is `null`, the refused caption). So no AUM figure sits over an empty list, and
the "no strategy" reading is not reachable otherwise; `GlancePanel`'s `length === 0` branch is
kept as it was and its comment now says it is unreachable from the reader.

**Neuter (PROOF-01):** backup `.../scratchpad/aum-breakdown.ts.fixed`; neutered file =
`git show HEAD:src/lib/aum-breakdown.ts` (the pre-fix reader) written over
`src/lib/aum-breakdown.ts`.

Command: `npx vitest run src/lib/aum-breakdown.test.ts --testTimeout=90000`

RED (12 arms, named):
```
× an empty list is null (pending), never []: an empty list has no strategy to show and no row to explain the AUM (SF-02)
× reads the whole list as null for an entry with a key the owner does not hold, counts it once, and reports counts only (WR-01)
  (same arm for: a non-string id, a string level, a boolean level, a NaN level, an infinite level,
   a calendar-invalid priced_through, a null priced_through, a calendar-invalid reading_day,
   a basis outside the closed set)
× reads a list that repeats a key id as null (it would double a row and collide the React key) and reports counts only
 Test Files  1 failed (1)
      Tests  12 failed | 21 passed (33)
```
Restored with `cp`, then `cmp` printed no difference (`CMP_OK`). GREEN:
```
 Test Files  1 passed (1)
      Tests  33 passed (33)
```

Query-level arm (`src/lib/queries.test.ts`, `keyTerminals: whole list or null (289 WR-01, SF-02)`),
same neuter and same restore:
```
× is null, not the readable part, when one entry names a key the owner no longer holds
× is null, not [], for an empty stored list
 Tests  2 failed | 1 passed | 154 skipped (157)
```
GREEN after restore: `Tests  3 passed | 154 skipped (157)`.

### WR-02: S9 ranks a key holding a terminal first

**Files modified:** `src/components/exchanges/AllocatorExchangeManager.tsx`,
`src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx`
**Commit:** bcf5fd4fc
**Applied fix:** `balanceBearers(activeKeys, identity, terminalById)`; `rank` gains a leading
`terminalById.has(k.id) ? 0 : 1`. An empty map ranks every key equal on that term, so the shipped
order is unchanged. New arm: the traced holder/member case (terminal on the marked member only):
the member's row prints `Balance $500,000` and the basis line, the holder says
`Balance shown on Member Bybit` and prints no `$480,000`.

**Neuter:** backup `.../scratchpad/AEM.wr02.fixed`; `sed` replaced the line
`    terminalById.has(k.id) ? 0 : 1,` with `    1,`.

Command: `npx vitest run src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx --testTimeout=90000`

RED:
```
× the balance sits on the key that holds the terminal, even when the shipped rank would pick its twin (WR-02)
AssertionError: expected 'Bybit · Read-only' to contain 'Balance $500,000'
 Test Files  1 failed (1)
      Tests  1 failed | 21 passed (22)
```
Restored, `cmp` clean (`CMP_OK`). GREEN: `Tests  22 passed (22)`.

### WR-03 + SF-04: Profile uses terminals only when the book is `ready`

**Files modified:** `src/lib/equity-history-readiness.ts` (new),
`src/lib/queries.ts`, `src/components/exchanges/AllocatorExchangeManager.tsx`,
`src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx`
**Commit:** 232a4363d
**Applied fix:** the server page does not hold the readiness (the Profile page loads keys only), so
the smaller correct change was the move. `equityHistoryReadiness` and what it reads
(`isPerKeyDailiesEligibleKey`, `ACCOUNT_IDENTITY_EXCHANGES`, `knownVenueAccountId`,
`identityStillPending`, `failingToSync`, `EquityHistoryKey`, `EquityHistoryRebuildReason`,
`MissingSeriesReason`) moved byte-for-byte into the client-safe `src/lib/equity-history-readiness.ts`
(three helpers gained `export`). `queries.ts` imports them and re-exports the five names that were
exported (`equityHistoryReadiness`, `isPerKeyDailiesEligibleKey`, the three types), so every
`from "@/lib/queries"` import is unchanged. The manager's mount effect returns before the curve read
when `equityHistoryReadiness(mountKeysRef.current, { curve: [], returns: [] }).state !== "ready"`.
No marker and no new copy: the rows keep the shipped segment, as S1 shows its refusal caption.

Test fixture note: `makeKey()` in the test file now defaults `venue_account_id` to `"V-0"` (a key
with no account id is identity-pending, which is exactly the held case, so the default fixture
would otherwise be held). New arms: an identity-pending sibling, working and `sign_in_failed`
(`key_not_syncing`), leaves every row on the shipped segment with no `key-aum-basis`; and a held
book is not asked for the curve.

**Neuter:** backup `.../scratchpad/AEM.wr03.fixed`; the guard `.state !==\n      "ready"` was
changed to `.state ===\n      "neutered"` (never true, so the hold never applies).

Command: same file, same flags.

RED:
```
× a sibling whose account id is not known yet (working) keeps every row on the shipped segment and prints no basis line
× a sibling whose account id is not known yet (failing to sync (key_not_syncing)) keeps every row on the shipped segment and prints no basis line
AssertionError: expected 'Bybit · Read-only · Balance $500,000 …' to be 'Bybit · Read-only · Balance $480,000'
× a held book is not asked for the curve at all
AssertionError: expected [ { …(3) } ] to have a length of +0 but got 1
 Test Files  1 failed (1)
      Tests  3 failed | 22 passed (25)
```
Restored, `cmp` clean (`CMP_OK`). GREEN: `Tests  25 passed (25)`.

## Skipped Issues

None in scope. Out of this fixer's scope: WR-04 (another fixer), SF-03 (plan 13 q9), IN-01..IN-08
and the LOW list (not fixed, per repo rule).

## Final gates (run after the third commit)

- `npm run typecheck`: `tsc --noEmit` exit 0, no output.
- `npm run lint`: `0 errors, 4 warnings` (all four pre-existing and in files this round did not
  touch: `MetricsColumn.tsx`, `composite-read-path.ts`, `queries.stale-analytics-detail.test.ts`),
  and the five `scripts/check-*` steps OK.
- `npx vitest run src/lib/aum-breakdown.test.ts 'src/app/(dashboard)/allocations' src/components/exchanges src/lib/queries.test.ts src/lib/queries.my-allocation.test.ts src/__tests__/aum-source-census.test.ts src/__tests__/aum-breakdown-literal-pin.test.ts src/__tests__/degrade-warning-scan.test.ts --testTimeout=90000`:
  `Test Files  210 passed (210)` / `Tests  4360 passed (4360)`.
- Extra, because the move touches `queries.ts` (holder-matrix-parity, writer-residual-parity,
  accounttruth-census, unbounded-select-census, api-key-id-compile-guard, api-key-id-owner-read-pin):
  `Test Files  6 passed (6)` / `Tests  156 passed (156)`.

---

_Fixed: 2026-12-21T10:30:00Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_

## Part 2: WR-04 (separate fixer, merged by the phase agent)

Commit `bde9a031b` fix(289): WR-04 keep the Idempotency-Key on an AUM refusal of a retry, and drop 'Nothing was recorded' from a keyed 422.

- `AddAllocationFlow.tsx`: `keySentBefore = idempotencyKeyRef.current !== null` is read before the key is minted; the `AUM unavailable` branch drops the key only when `!keySentBefore`. A retry keeps key and body, so once AUM is back the same key reaches `commit_scenario_batch` and replays the cached outcome.
- `route.ts`: the 422 `detail` drops "Nothing was recorded." when the request carried a valid Idempotency-Key; the unkeyed text is unchanged. No new copy.
- Ordering: the AUM refusal still runs before the RPC (the idempotency lookup lives inside the RPC), so a kept key gets the 422 until AUM returns; reordering would need a new DB read in the route and was not minimal.

PROOF-01 (fixer's record, verbatim lines):
- Neuter, flow: `if (!keySentBefore) idempotencyKeyRef.current = null;` → `idempotencyKeyRef.current = null;`. Neuter, route: the ternary → the unconditional old string.
- Command: `npx vitest run src/app/api/allocator/scenario/commit/route.allocation-aum.test.ts 'src/app/(dashboard)/allocations/components/AddAllocationFlow.test.tsx' --testTimeout=90000`
- RED:
  ```
  × a keyed request is never told 'Nothing was recorded' (it may retry a send that landed), an unkeyed one still is (WR-04)
  × an 'AUM unavailable' refusal on a RETRY keeps the key and body, so the next send replays instead of recording twice (WR-04)
   Test Files  2 failed (2)
        Tests  2 failed | 86 passed (88)
  ```
- Restore: `cp` back from the scratchpad backups, `cmp` printed `CMP_OK`. GREEN: `Test Files  2 passed (2)` / `Tests  88 passed (88)`.

SF-03 is not fixed: it follows the 2026-12-20 amendment to rule 1 and is added to plan 13's founder checkpoint as q9.

## Round 2 fix: R2-WR-01 / SR2-01

When AUM is shown but the terminal list could not be read whole (`aum !== null && strategyRows === null`), `AllocationDashboardV2.tsx` passes `membershipUnknown` to `NotInAumList`, and `notInAumLines` skips every key that can also hold a terminal. No new copy, no new abstraction (one boolean, one local predicate `mayHoldTerminal`). With AUM null the flag is false and behaviour is unchanged.

Overlap set, checked against the compose doc (`allocator_equity_compose.py`, the `key_terminals` docstring) and the core (`allocator_equity_derive.py`, `last_day_levels`):
- Omitted under the flag: the `revoked` and `sign_in_failed` lines, `failing_key_exits`, `no_capital_exited_keys` (the doc says these are NOT disjoint from `key_terminals`, and `NotInAumList.test.tsx` pins the overlap), and the departed (`disconnected_at`) lines. Moved from the brief's "keep" set to "omit": a departed key clipped to an end day equal to the curve's last day, or a lone departed key, is carried by the core (`key_last >= union_days[-1] or k not in rotated_out`) and so sits in `key_terminals`; its line says "Reconnect it ... to count it again", which would contradict the Total.
- Kept under the flag: `key_omissions` (the doc: "never names a terminal holder") and whole-unpriced keys (`native_unpriced_keys`, out of the curve whole, so no unit and no terminal).
- Side effect, recorded: a pre-289 row (no `key_terminals`) with a shown AUM now also prints no revoked or sign-in-failed line for the same reason, until the next compose writes the list.

PROOF-01 (verbatim lines):
- Backups: `/private/tmp/claude-501/s/545128050954/scratchpad/r2fix/V2.tsx` and `NL.tsx`.
- Neuter 1 (the flag never set), `AllocationDashboardV2.tsx`: `const membershipUnknown = aum !== null && strategyRows === null;` → `const membershipUnknown = false;`
- Neuter 2 (the guard disabled), `NotInAumList.tsx`: `if (membershipUnknown && mayHoldTerminal(id)) continue;` → `if (false && membershipUnknown && mayHoldTerminal(id)) continue;`
- Command: `npx vitest run 'src/app/(dashboard)/allocations/components/NotInAumList.test.tsx' --testTimeout=90000`
- RED, neuter 1:
  ```
  × a sign_in_failed key that holds a terminal gets no 'its capital is not counted' line when the list is unreadable
  × a key_omissions line still renders under the unreadable list, beside the silenced status line
   Test Files  1 failed (1)
        Tests  2 failed | 40 passed (42)
  ```
- RED, neuter 2:
  ```
  × a sign_in_failed key that holds a terminal gets no 'its capital is not counted' line when the list is unreadable
  × a key_omissions line still renders under the unreadable list, beside the silenced status line
  × omits only the lines whose keys can overlap a terminal, and keeps key_omissions and whole-unpriced
   Test Files  1 failed (1)
        Tests  3 failed | 39 passed (42)
  ```
- Restore: `cp` back from the backups after each neuter, `cmp` silent and `restored1` / `restored2` printed. GREEN: `Test Files  1 passed (1)` / `Tests  42 passed (42)`.
- Gates at the fix: `npm run typecheck` exit 0, `npm run lint` exit 0, `npx vitest run 'src/app/(dashboard)/allocations' src/lib/aum-breakdown.test.ts src/__tests__/degrade-warning-scan.test.ts --testTimeout=90000` gave `Test Files  197 passed (197)` / `Tests  3631 passed (3631)`.

## Round 4 fix

SR4-M1 (MEDIUM, user-facing). `terminalsKnown`, one boolean set at mount in `AllocatorExchangeManager.tsx`, was combined at render with the CURRENT `isLiveKey(key)`, so a key added after mount, or a revoked key reconnected after mount, read " · Balance —" until reload. Fix, minimal: the boolean is replaced by `offBookEligible`, the set of ids of the keys that were live in `mountKeysRef.current` when a trusted terminal list was read (empty set when the read yields null, fails, the role is manager, or the book is not ready). The dash test is now `offBookEligible.has(key.id) && isLiveKey(key)`, and `balanceSegment` still dashes only when `terminal === undefined`. A key that appears or turns live after the read keeps the shipped segment. No new copy, no new read.

PROOF-01 (verbatim lines):
- Backups: `/private/tmp/claude-501/s/545128050954/scratchpad/sr4/AEM.tsx` (pre-fix source), `AEM.test.tsx` (pre-fix test) and `AEM.fixed.tsx` (the fixed source, restored from after each neuter).
- New arms, both in the `289-13 S9 q4-dash` describe of `AllocatorExchangeManager.aum-terminal.test.tsx`: `SR4-M1: a live key that appears after the trusted read keeps the shipped Balance segment, not the dash` (a live key added through a re-render with new `initialKeys`) and `SR4-M1: a key revoked at mount that becomes live afterwards keeps the shipped Balance segment`.
- Neuter (the boolean behaviour restored: any non-empty set dashes every live key), `AllocatorExchangeManager.tsx`: `offBookEligible.has(key.id) && isLiveKey(key)` -> `offBookEligible.size > 0 && isLiveKey(key)`
- Command: `npx vitest run src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx --testTimeout=90000`
- RED:
  ```
  × SR4-M1: a live key that appears after the trusted read keeps the shipped Balance segment, not the dash
  × SR4-M1: a key revoked at mount that becomes live afterwards keeps the shipped Balance segment
   Test Files  1 failed (1)
        Tests  2 failed | 30 passed (32)
  ```
- Restore: `cp` back from `AEM.fixed.tsx`, `cmp` silent, `restored` printed. GREEN: `Test Files  1 passed (1)` / `Tests  32 passed (32)`.
- Gates at the fix: `npm run typecheck` exit 0, `npm run lint` exit 0, `npx vitest run src/components/exchanges --testTimeout=90000` gave `Test Files  9 passed (9)` / `Tests  317 passed (317)`.

## CI fix (PR #1564 e2e-seeded axe)

CI job `e2e-seeded` (run `50863994146`) failed `e2e/axe-app-wide.spec.ts` "zero WCAG-AA violations on /allocations {one-strategy|several-strategy} (holdings)" (plan 289-07's strict all-impacts scan). Two violations, both in markup that predates Phase 289; the scan only sees them once the lazy Holdings panel has mounted, which is why one viewport passed.

- `empty-table-header` (minor): `HoldingsTable.tsx` had `<th aria-label="Notes" />` (legacy table) and `<th aria-label="Status" />` (design table). axe wants text content. Both now carry `<span className="sr-only">…</span>`; the `<th>` classes are unchanged, so layout is identical.
- `heading-order` (moderate): after the page `<h1>` "My allocation" the Holdings tab's first heading was an `<h3>` and the Exposure cards were `<h4>`. Fixed minimally, no new prop: the tab's top-level headings are now `<h2>` with identical classes (`HoldingsTable` "Strategies", and in `HoldingsTabPanel.tsx` Positions, Exposure, Outcomes, Watchlist & Optimizer, plus `DashboardNoteCard` "Notes"). The three Exposure card titles (`ExposureByClass`, `NetExposureChart`, `AllocationOverTime`) went `<h4>` -> `<h3>` so they do not skip under the new h2. The Holdings/Open Positions tables' own `<h3>` stay (they sit under h2 Positions); the Watchlist/Optimizer/Outcomes `<h3>` inside their h2 sections already nest correctly. Every consumer was checked: `HoldingsTable` strategy mode, `DashboardNoteCard` and the three Exposure widgets render only from `HoldingsTabPanel`, so no other context gets a skip.
- Spec anchor (`e2e/axe-app-wide.spec.ts`, holdings branch): after the h1 it now also waits for `#holdings-positions-heading` and `#positions-spot table thead th` (the seeded spot table's header cells) before `analyze()`. The panel is a client-only lazy chunk, so the h1 alone did not prove the table existed. The seeded e2e was NOT run locally (no local stack was started); the proof is the unit arms below, and `npx playwright test e2e/axe-app-wide.spec.ts --list | grep -c holdings` printed `6` (collection only).
- Unit tests updated without weakening: `HoldingsTable.all-columns.test.tsx` (the Notes and Status header cells must now carry sr-only text content and no `aria-label`; `headerLabels` now lists them), `HoldingsTabPanel.test.tsx` (section headings read as h2; new arm `the Holdings tab's headings never skip a level below the page h1 (axe heading-order)`), `HoldingsTabPanel.key-read-notes.test.tsx` (Positions h2), `HoldingsTabPanel.exposure.test.tsx` (card title h3).

PROOF-01 (verbatim):
- Backups: `/private/tmp/claude-501/s/545128050954/scratchpad/axe/HoldingsTable.tsx.bak`, `HoldingsTabPanel.tsx.bak`, `ExposureByClass.tsx.bak`.
- Neuter 1, `HoldingsTable.tsx`: both sr-only `<th>` bodies restored to the empty `<th … aria-label="Notes" />` / `aria-label="Status"`. `npx vitest run 'src/app/(dashboard)/allocations/components/HoldingsTable.all-columns.test.tsx' --testTimeout=90000`:
  ```
  × renders EXACTLY 7 columnheaders — the 6 named material headers + the Notes icon 186ms
  × renders EXACTLY 9 columnheaders — the Status icon + 8 named material headers 23ms
   Test Files  1 failed (1)
        Tests  2 failed | 7 passed (9)
  ```
  Restore `cp` from the `.bak`, `cmp` silent (`CMP1 ok`).
- Neuter 2, `HoldingsTabPanel.tsx`: the Exposure section heading `<h2>` -> `<h3>`. `npx vitest run 'src/app/(dashboard)/allocations/HoldingsTabPanel.test.tsx' --testTimeout=90000`:
  ```
  × mounts Positions → Exposure → Outcomes → Watchlist & Optimizer → Notes in order 23ms
  × SC-4: the Phase-99 Exposure section is unchanged and still precedes the new sections 19ms
  × the Holdings tab's headings never skip a level below the page h1 (axe heading-order) 28ms
   Test Files  1 failed (1)
        Tests  3 failed | 13 passed (16)
  ```
  Restore `cp`, `cmp` silent (`CMP2 ok`).
- Neuter 3, `ExposureByClass.tsx`: card title `<h3>` -> `<h4>`. `HoldingsTabPanel.test.tsx` stayed green (its fixture renders the empty card, no title), so the arm that bites is `HoldingsTabPanel.exposure.test.tsx`:
  ```
  × builds the Exposure card from holdingsSummary: gross and net in whole dollars, no position rows (D-01, LEAN-06) 46ms
  × sums two keys' spot rows into one gross, with the card still listing no position (D-08, LEAN-06) 19ms
   Test Files  1 failed (1)
        Tests  2 failed | 10 passed (12)
  ```
  Restore `cp`, `cmp` silent (`CMP3 ok`). Note this arm fails because its `h3` locator finds nothing, not because it measures the skip itself; the generic outline arm covers the h2 level only.
- GREEN after all restores: `Test Files  3 passed (3)` / `Tests  37 passed (37)` (exposure + HoldingsTabPanel + all-columns); full `npx vitest run 'src/app/(dashboard)/allocations' --testTimeout=90000`: `Test Files  195 passed (195)` / `Tests  3598 passed (3598)`.
- Gates: `npm run typecheck` clean (tsc no output); `npm run lint` all checks OK.
