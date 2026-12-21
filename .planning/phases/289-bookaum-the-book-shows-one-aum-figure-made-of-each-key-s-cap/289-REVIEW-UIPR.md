---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
round: UI PR (plans 05-11), round 1
reviewed: 2026-12-21T09:49:37Z
reviewed_at_sha: ee3db164d
depth: standard
files_reviewed: 43
files_reviewed_list:
  - e2e/axe-app-wide.spec.ts
  - e2e/helpers/seed-test-project.ts
  - e2e/reflow-sweep-authed.spec.ts
  - scripts/unbounded-select-census/ledger-ts.txt
  - src/__tests__/aum-breakdown-literal-pin.test.ts
  - src/__tests__/aum-source-census.test.ts
  - src/__tests__/degrade-warning-scan.test.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.failing-key.test.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-account.test.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-check.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.addalloc.test.tsx
  - src/app/(dashboard)/allocations/AllocationsTabs.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.dust.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.positions-header.test.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
  - src/app/(dashboard)/allocations/HoldingsTabPanel.unpriced-check.test.tsx
  - src/app/(dashboard)/allocations/components/AddAllocationFlow.test.tsx
  - src/app/(dashboard)/allocations/components/AddAllocationFlow.tsx
  - src/app/(dashboard)/allocations/components/AumByStrategyTable.test.tsx
  - src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx
  - src/app/(dashboard)/allocations/components/GlancePanel.scenario-parity.test.tsx
  - src/app/(dashboard)/allocations/components/GlancePanel.test.tsx
  - src/app/(dashboard)/allocations/components/GlancePanel.tsx
  - src/app/(dashboard)/allocations/components/NotInAumList.test.tsx
  - src/app/(dashboard)/allocations/components/NotInAumList.tsx
  - src/app/(dashboard)/allocations/lib/add-allocation.test.ts
  - src/app/(dashboard)/allocations/lib/add-allocation.ts
  - src/app/(dashboard)/allocations/lib/dust.test.ts
  - src/app/(dashboard)/allocations/lib/dust.ts
  - src/app/api/allocator/scenario/commit/route.allocation-aum.test.ts
  - src/app/api/allocator/scenario/commit/route.ts
  - src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx
  - src/components/exchanges/AllocatorExchangeManager.tsx
  - src/lib/anon-strategies-projection.test.ts
  - src/lib/aum-breakdown.test.ts
  - src/lib/aum-breakdown.ts
  - src/lib/degrade-warnings.test.tsx
  - src/lib/degrade-warnings.ts
  - src/lib/departed-history.ts
  - src/lib/queries.my-allocation.test.ts
  - src/lib/queries.test.ts
  - src/lib/queries.ts
findings:
  critical: 0
  warning: 4
  info: 8
  total: 12
  necessity: 1
round_2_reviewed: 2026-12-21T10:18:39Z
round_2_reviewed_at_sha: 33b191997
round_2_findings:
  critical: 0
  warning: 1
  low: 7
status: issues_found
---

# Phase 289: Code Review Report (UI PR, plans 05-11)

**Reviewed:** 2026-12-21T09:49:37Z
**Depth:** standard, with cross-file traces into the Python compose (`account_groups` / kept-key choice in `job_worker.py`), the `delete_allocator_api_key` RPC and `commit_scenario_batch`
**Files Reviewed:** 43 (the non-planning files `git diff origin/main...HEAD` changes at `ee3db164d`)
**Status:** issues_found

## Summary

The core money path holds up. The S1 figure is `allocationAum(...)`, the last point of the curve that `extractTrustworthyDerivedSeries` accepts, with no transform between the stored curve and the figure. The S2 Total is `aum.usd` and never a sum of rows. Rows print through `formatUsd`, and the rounding comparison uses the same `toFixed(0)` rounding. `bookEquityUsd` has no production caller left. The commit route reads the caller's own curve through the real `extractTrustworthyDerivedSeries` and `equityHistoryReadiness`, with an explicit `allocator_id` filter. Its test mocks only the I/O, so the 25,000 vs 15,000 assertion can fail. The service-role feeds read is tenant-gated, and `compositeFeedFromRow` redacts any foreign strategy name. Both new selects are in the unbounded-select ledger.

There are four MEDIUM findings. Each is a path where two displayed figures, or a figure and a sentence, can disagree without anything saying so, or where a duplicate record can be written:

1. After a key is hard-deleted, the S2 rows stop adding up to the Total, and the rounding caption states a false bound.
2. On a shared account, the S9 balance can sit on a different key from the one the compose counts.
3. The S9 read is gated more loosely than S1 and S2, so S9 can say "Counted in AUM" while AUM is withheld.
4. The Add allocation AUM refusal, answering a retry, drops the idempotency key. That opens a duplicate-outcome path, and the refusal claims "Nothing was recorded".

None is a BLOCKER. All four are low-to-moderate likelihood, user-facing or data-integrity.

The interim readings plans 12 and 13 own are not reported: `S3_AWAITING_RULING`, the `—` Strategies cell, the plain eyebrow, OI-1, OI-5, OI-7, the `provenance` class of the two S2 captions, the `, ` feeds join, and the BTC `≈ $` from `api_keys`.

Necessity: `$HOME/.claude/gsd-core/references/necessity-review.md` was read. One Info necessity finding (IN-08).

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: A hard-deleted key's capital stays in the Total, but no row carries it, and the rounding caption states a false bound (MEDIUM, data integrity, user-facing)

**File:** `src/lib/aum-breakdown.ts:113-151`, `src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx:126-131`, `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx:211-221`
**Issue:** `readKeyTerminals` drops each entry whose `api_key_id` is not in `apiKeys`, then returns the rest. The dashboard renders S2 from that partial list, with the Total read from `aum.usd`, the curve's last point. The path is real:
- `AllocatorExchangeManager.handleDeleteKey` calls `delete_allocator_api_key` (allocator role, "Also delete N historical holdings").
- That RPC (`20261104120000_drop_allocator_equity_snapshots.sql`, the latest definition) deletes the `equity_curve` row only when **no** keys remain. It does not enqueue a recompute.

So in a multi-key book, after a delete and until the next daily compose:
- `aum.usd` still includes the deleted key's level.
- The S2 rows sum short of it by that whole level.
- The key is in neither S2 nor S3, because `notInAumLines` only enumerates `apiKeys`.
- `roundingCaption` fires on any mismatch and tells the allocator "their sum can differ from the total by at most $⌈m/2⌉", which is false. The real gap is the deleted key's capital.

This is the "figures that silently disagree" failure BAUM-03 exists to prevent: the compose asserted the sum, and the reader broke it. A duplicated `api_key_id` in the list would also pass through. It would double a row and collide the React `key`. The compose writes one entry per owner, so the reader is the only place that can damage the sum.
**Fix:** Make the reader all-or-nothing, as `extractTrustworthyDerivedSeries` is. A list it cannot read whole means the breakdown is not known. S1 then prints the shipped partial line "The breakdown by strategy appears after the next daily recompute.", which is true here. S2 is not rendered, and S9 falls back to the shipped segment.
```ts
// aum-breakdown.ts, after the loop (keep the counts-only report)
const ids = new Set(out.map((t) => t.apiKeyId));
if (out.length < raw.length || ids.size !== out.length) {
  /* existing console.error + captureToSentry */
  return null;
}
```
Add an arm that hands the reader a terminal for an id missing from `apiKeys` and asserts the result is `null`, the partial line prints, and no `aum-rounding-caption` renders.

### WR-02: S9 — on a shared account the balance can sit on a key the compose does not count, so the key list disagrees with S2 (MEDIUM, user-facing, BAUM-04)

**File:** `src/components/exchanges/AllocatorExchangeManager.tsx:312-317` (the `rank` in `balanceBearers`), used at `:1783` and in the row render (`showBalance`, `terminalById.get`)
**Issue:** For a group of keys reading one account, S9 shows a balance on one row only: the `balanceBearers` pick, ranked working → has an `api_keys` balance → unmarked → id. The compose picks which key of the group it counts with a different rule. In `job_worker.py`, near `for group in account_groups(key_rows)`, `kept = min(pool, key=(first_return_day, _is_marked_in_group, id))`, and an unmarked key with no returns yet drops out of `working`. Only `kept` gets a terminal.

Traced case: holder `key-a` (unmarked, working, has an `api_keys` balance, no returns yet) and member `key-b` (`composite_member` marked to `key-a`, has returns).
- The compose keeps `key-b`, so `key-b` holds the terminal.
- S9 makes `key-a` the bearer.
- `key-a`'s row prints the shipped `api_keys.account_balance_usdt`, with no date and no basis line.
- `key-b`'s row says "Balance shown on {key-a}".

The figure S9 prints is not the figure S2 prints as that account's capital, and the terminal is shown nowhere on Profile. The founder treats one account under several logins as intended, so this is a live configuration. The existing arm (`aum-terminal.test.tsx`, "the account's other key names the bearer…") only covers a terminal on the bearer.
**Fix:** When terminals are known, let the terminal pick the bearer. Pass the map into `balanceBearers` and put a terminal first in `rank`:
```ts
const rank = (k) => [terminalById.has(k.id) ? 0 : 1, isWorkingHolder(k) ? 0 : 1, hasBalance(k) ? 0 : 1, isMarked(k) ? 1 : 0, k.id];
```
With no terminals (an empty map), the order is unchanged. Add the traced case as an arm.

### WR-03: S9 shows terminals, and "Counted in AUM as account equity", while My allocation withholds AUM, and S3 can say the same key "is not counted" (MEDIUM, user-facing)

**File:** `src/components/exchanges/AllocatorExchangeManager.tsx:811-836` (the mount read) and `:400-416` (`aumBasisLine`); compare `src/lib/queries.ts` `derivePhase07Fields` (`keyTerminals = equityHistoryState === "ready" ? readKeyTerminals(...) : null`)
**Issue:** The two surfaces gate the same terminals differently:
- **S1, S2 and S3:** terminals only when `equityHistoryReadiness` says `ready`. That adds the account-identity hold (`account_identity_pending`, `key_not_syncing`) and a well-formed curve and returns.
- **S9:** only `version === 2 && is_trustworthy === true`.

The 289-11 amendment ("Trust gates every AUM read") is met to the letter, but it does not consider the readiness hold. Traced case: an OKX book with one healthy key that holds a terminal, plus one newly connected key with no `venue_account_id` yet. The book is `rebuilding`, so S1 prints `—` with "AUM appears with your allocation's history", and S2 is not rendered. Profile prints the healthy key's terminal balance and "Counted in AUM as account equity…".

It gets worse when the pending key is `sign_in_failed` (reason `key_not_syncing`) and still holds a carried terminal. `inAumKeyIds` is empty while rebuilding, so S3 prints "{label}: the exchange refused its credentials, so its capital is not counted." Profile prints that same key's terminal with "Counted in AUM as account equity". These are two contradictory statements about one key, on two pages.
**Fix:** Apply the readiness hold in S9 too. `equityHistoryReadiness` and its helpers (`identityStillPending`, `failingToSync`, `knownVenueAccountId`) are pure, but they live in server-only `queries.ts`. Move them to a client-safe module, re-export them from `queries.ts`, and in the mount effect skip the terminals when the key list is identity-pending:
```ts
const held = equityHistoryReadiness(mountKeysRef.current, { curve: [{date:"", value:0}], returns: [] }).state !== "ready";
if (held) return; // every row keeps the shipped segment, as S1 shows "—"
```
A cleaner version passes the readiness through a tiny shared predicate (`identityHoldReason(keys)`) used by both. Add an arm: an identity-pending sibling means no `key-aum-basis` line.

### WR-04: The AUM refusal on a retry drops the kept Idempotency-Key, which opens a duplicate Add allocation outcome, and the 422 says "Nothing was recorded" (MEDIUM, data integrity, low likelihood)

**File:** `src/app/(dashboard)/allocations/components/AddAllocationFlow.tsx:439-441`, `src/app/api/allocator/scenario/commit/route.ts:599-643`
**Issue:**
1. The flow keeps the first body under a kept key precisely so that a send whose response was lost (`fetch` threw: "retrying on the same key is safe") can be retried and replayed.
2. The route now reads AUM and refuses 422 **before** the RPC, and so before the idempotency lookup inside `commit_scenario_batch`. Plan 09 records this as a known limit.
3. The flow's new branch then sets `idempotencyKeyRef.current = null`.

Traced: send 1 commits (a `match_decisions` row plus a `bridge_outcomes` `allocated` row), but the response is lost. AUM becomes a dash, for example a key goes identity-pending. The user presses Retry and gets 422 "Your AUM is not available … Nothing was recorded.", which is false, and the key is dropped. Once AUM is back, the next send carries a fresh key. `commit_scenario_batch`'s `voluntary_add` arm has no per-strategy duplicate guard, so it inserts a second outcome for the same allocation.

Plan 09 records the limit as a misleading message only. The key drop is what turns it into a duplicate-write path.
**Fix (minimal, flow side):** drop the key only when this was the key's first send. On a retry, keep it, so the next send replays under the same key and the RPC returns the cached outcome:
```ts
// track whether the kept key has been sent before
if (refused?.error === AUM_UNAVAILABLE_ERROR) {
  if (!keySentBeforeRef.current) idempotencyKeyRef.current = null;
  return AUM_REFUSED;
}
```
Also stop the route asserting "Nothing was recorded" when the request carried an `Idempotency-Key`, for example "…cannot be sized now." Alternatively, look up `scenario_commit_idempotency` for `(allocator_id, key)` before the AUM refusal and let a recorded key fall through to the RPC's replay.

## Info

### IN-01: The route does not refuse a non-positive server AUM (LOW)

**File:** `src/app/api/allocator/scenario/commit/route.ts:618-643`, `:1225-1233`
**Issue:** `allocationAum` returns any finite last point, including `0` or a negative value (`trustworthyDerivedCurve` checks only finiteness). The 422 fires only on `null`, so a crafted `sizing_base` request against a curve ending at `<= 0` records `server_allocation_aum` with a size of 0 or below. The holdings arm has a named sentinel for exactly this (`server_aum_not_positive`). The client refuses `<= 0`, so only a direct API call reaches it, and only for the caller's own audit row.
**Fix:** `if (allocationAumUsd === null || !(allocationAumUsd > 0))` → the same 422, or record `server_aum_not_positive` with a null size.

### IN-02: The audit size uses the AUM at commit time, while `percent_allocated` was taken on the page's AUM (LOW)

**File:** `src/app/api/allocator/scenario/commit/route.ts:1225-1233`
**Issue:** If the daily compose runs between page load and submit, `pct × AUM_now ≠ typed amount`. It is recorded under `server_allocation_aum` with no conflict marker. The holdings path names the same divergence (`server_aum_manual_conflict`).
**Fix:** Compare against the client's `size_at_decision_usd` and stamp a conflict variant when it differs materially. Or accept it, and record that in the route comment.

### IN-03: Reader drops report to Sentry on every 30-second refresh (LOW)

**File:** `src/lib/aum-breakdown.ts:141-150`, `src/lib/queries.ts` `readStoredKeyList`
**Issue:** `derivePhase07Fields` runs on every `router.refresh()` (`PERFORMANCE_POLL_INTERVAL_MS = 30_000`). A persistent drop, such as WR-01's deleted key, captures a warning on every load, up to 120 events an hour per open tab. That is the pattern R3-WR-04 fixed with `DERIVED_ROW_CAPTURE_WINDOW_MS`.
**Fix:** Route both captures through the same per-(allocator, op) window.

### IN-04: The S9 terminal read relies on RLS alone (LOW, defense in depth)

**File:** `src/components/exchanges/AllocatorExchangeManager.tsx` `readOwnKeyTerminals` (`:425-437`)
**Issue:** The owner-only SELECT policy and the `(allocator_id, kind)` primary key make the read correct today. Unlike the route (`.eq("allocator_id", user.id)`, T-289-28), though, it carries no explicit owner filter. A future broader SELECT policy, such as an admin read, would turn `.maybeSingle()` into a multi-row error, or worse, read another allocator's row.
**Fix:** Add `.eq("allocator_id", <auth uid>)`. The component already has the user's id through its client session.

### IN-05: `aum-source-census` covers only 4 of the files that now present or divide by AUM (LOW, test reach)

**File:** `src/__tests__/aum-source-census.test.ts:32-46`
**Issue:** `HoldingsTabPanel.tsx` (dust base), `AllocationsTabs.tsx`, `AddAllocationFlow.tsx` / `add-allocation.ts` (G5), `NotInAumList.tsx` and `route.ts` are not listed. Nothing is missed today: `bookEquityUsd` has no production caller left. But the census would not catch a re-introduction in those files. The behaviour arms N9-A and N10-A cover two of them.
**Fix:** Append those files with their anchors.

### IN-06: A connected key with no terminal and no compose record is in neither S2 nor S3 (LOW, spec gap)

**File:** `src/app/(dashboard)/allocations/components/NotInAumList.tsx:173-181`, `src/lib/aum-breakdown.ts:189-235`
**Issue:** A key connected after the last compose, or one healthy but absent from every list, prints no S2 row and no S3 line, and the S1 `{n}` leaves it out. 288 has no state for it: "pending recompute" is 294's. Recorded so the 289-13 checkpoint can see it, not fixed.

### IN-07: Shared-account keys counted twice under login identity (pre-295) show one S9 balance (LOW)

**File:** `src/components/exchanges/AllocatorExchangeManager.tsx:287-330`
**Issue:** S9 groups keys by login identity (`accountIdentityTokens`). The compose's `account_groups` merges by marker only, so two unmarked keys on one login can each hold a terminal, and S2 shows both. S9 shows only the bearer's, and the other row says "Balance shown on …". This is 295's dedupe, noted because the S9 and S2 counts differ until then.

### IN-08: Impossible-state guard — `Number.isFinite(r.capitalUsd)` in the strategy line

**File:** `src/app/(dashboard)/allocations/components/GlancePanel.tsx` :164-166 (`AumRow`, the `counted` filter)
**Category:** necessity
**Issue:** `capitalUsd` is either `null` (a dated-unpriced row) or a terminal's `levelUsd`. `readKeyTerminals` keeps a level only when `Number.isFinite(level)` (`aum-breakdown.ts:125`), and `buildStrategyRows` copies it unchanged. The guard cannot fire. `AumByStrategyTable` counts the same rows with `capitalUsd !== null` alone, so the two counters read differently for no reason.
**Fix:** Use `r.capitalUsd !== null` in both places.

---

_Reviewed: 2026-12-21T09:49:37Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Silent-failure-hunter (round 1, same SHA) — MEDIUM findings

Merged by the phase agent. Overlaps with the reviewer's findings are noted; LOWs are not recorded here beyond a list.

### SF-01: A partly-read terminal list is shown as the full breakdown (MEDIUM; same root as WR-01)
`src/lib/aum-breakdown.ts:128,138,141` drops a whole terminal entry for any bad field (malformed `reading_day`, unknown basis token, unowned id) and keeps going. The key stays inside AUM, leaves S2, and is not in S3; `AumByStrategyTable.tsx:127-131` then prints a rounding bound that is false, and the glance strategy count is wrong. Fixed together with WR-01 (all-or-nothing reader).

### SF-02: AUM with no breakdown and no explanation when the terminal list reads `[]` (MEDIUM)
`readKeyTerminals` returns `[]` when every entry is dropped or the stored list is empty; `GlancePanel.tsx:157-168` leaves `line` null and the dashboard's S2 gate hides the table, so the headline has nothing under it and no reason. Fix: a non-empty raw list that reads to nothing, or an empty list under a non-null AUM, reads as `null` (the shipped pending line).

### SF-03: Priority rule 1 in NotInAumList suppresses the only stale-read warning for a key that is in AUM (MEDIUM, needs a ruling)
`NotInAumList.tsx:185` skips any key holding a terminal, so a `failing_key_exits` key that is also in AUM (a `read_incomplete` key carried forward) now gets no warning line; before 289 `FailingKeyExitNote` named it. This follows the 2026-12-20 amendment to rule 1, so it is not fixed by the fixer round: it is added to plan 13's founder checkpoint as q9.

### SF-04: Profile → Exchanges reads terminals without the Overview's readiness gate, once, and falls back silently (MEDIUM; same root as WR-03)
`AllocatorExchangeManager.tsx:810-836,1870`. Fixed together with WR-03. The read-error fallback marker needs copy, so it is not added (OI-7 / q4 own the no-terminal reading).

LOW (not fixed, per repo rule): L1 commit route 422 for an infrastructure failure; L2 `allocationAum` accepts a non-positive last point; L3 dust caption with AUM `—`; L4 per-key Return YTD ending early; L5 feeds-read failure invisible; L6 `disconnected —`; L7 AUM under `allKeysStale`; L8 seeded e2e skip without env.

## Round 2

**Reviewed:** 2026-12-21T10:18:39Z, at `33b191997` (branch `phase-289-bookaum`)
**Delta:** `git diff 919f014cc..HEAD -- . ':!.planning'`, commits `c33e8c99e`, `bcf5fd4fc`, `232a4363d` and `bde9a031b` (12 files)
**Reviewer:** Claude (gsd-code-reviewer), standard depth, with traces into every `keyTerminals` / `readKeyTerminals` caller, the compose's `key_terminals` writer and its disjointness doc (`allocator_equity_compose.py`), and `getUserApiKeys`
**Status:** issues_found. One new MEDIUM (R2-WR-01), a regression of the WR-01 fix. The other fixes close their findings.

### What was run at HEAD

- `npx tsc --noEmit -p .` exited 0.
- This command passed, `Test Files 9 passed (9)`, `Tests 448 passed (448)`:
  ```
  npx vitest run src/lib/aum-breakdown.test.ts \
    src/components/exchanges/AllocatorExchangeManager.aum-terminal.test.tsx \
    'src/app/(dashboard)/allocations/components/AddAllocationFlow.test.tsx' \
    src/app/api/allocator/scenario/commit/route.allocation-aum.test.ts \
    'src/app/(dashboard)/allocations/components/NotInAumList.test.tsx' \
    src/__tests__/phase-149-my-strategies-parity.test.ts \
    src/lib/__tests__/holder-matrix-parity.test.ts \
    src/lib/__tests__/writer-residual-parity.test.ts \
    src/lib/queries.test.ts --testTimeout=90000
  ```
  It covers the touched files and the source-pin and parity tests that read the moved names. These are the first runs after the WR-04 merge: part 1's gates ran before it.
- Not run: pytest. No Python changed in the delta.

### Per finding: closed at the root?

| Finding | Verdict | Evidence |
|---|---|---|
| WR-01, SF-01 | **Closed for S2.** It regresses S3: see R2-WR-01. | `aum-breakdown.ts:116,145-155` returns `null` for an empty list, any dropped entry, or a repeated id. `buildStrategyRows(null)` returns `null`, so `GlancePanel` prints `AUM_PARTIAL_LINE`, the S2 gate (`AllocationDashboardV2.tsx:354`) hides the table, and no rounding caption can render. |
| SF-02 | Closed | `raw.length === 0` → `null` (`aum-breakdown.ts:116`). The compose writes `[]` only on an empty curve (`allocator_equity_compose.py:1121`), and an empty curve gives `allocationAum` `null`. So no AUM figure sits over `[]`. |
| WR-02 | Closed | The `rank` term `terminalById.has(k.id) ? 0 : 1` leads (`AllocatorExchangeManager.tsx:319-325`). The comparator was extended to five terms correctly. An empty map ranks every key equal on that term, so the shipped order is unchanged. Only live keys are bearers (`:336`), and the compose never carries a level for a departed key, so a terminal can never sit on a key that is not a bearer candidate. |
| WR-03, SF-04 | **Closed** for what round 1 traced. Two LOW residuals are listed below. | The guard is at `AllocatorExchangeManager.tsx:828-833`. Profile's keys come from the same `getUserApiKeys(user.id)` as the dashboard (`profile/page.tsx:50`; dashboard at `queries.ts:5580`). `normalizeInitialKey` carries `venue_account_id`, `venue_server`, `account_share_kind`, `account_shared_with_api_key_id`, `is_active`, `sync_status` and `disconnected_at` through unchanged. So the identity half of `equityHistoryReadiness` sees the same key set My allocation passes. A non-null series argument reduces the call to the key-list half, which is what was intended. |
| Module move | Byte-equivalent and client-safe | The removed `queries.ts` lines, diffed against `equity-history-readiness.ts:8-183` (blank lines and the `export ` prefix ignored), differ only by the added `import type { DailyPoint }`. The new module imports `@/lib/account-share-note`, which imports only `@/lib/api-key-label` (no imports), plus a type-only import. There is no server-only path. The re-exports cover every importer found by an unfiltered grep: `EquityHistoryRebuildReason` ×4, `isPerKeyDailiesEligibleKey` in two tests, and `equityHistoryReadiness` in the parity tests. `ACCOUNT_IDENTITY_EXCHANGES`, `knownVenueAccountId`, `identityStillPending` and `failingToSync` were never imported from `@/lib/queries`. Prose mentions of `queries.ts` (`scripts/accounttruth-census.mjs:93-97,270-277`, the two Python parity docstrings) are now stale pointers. LOW. |
| WR-04 | Closed for retry without an edit | `keySentBefore` is read before `??=` (`AddAllocationFlow.tsx:402`). A kept key always re-sends its kept body (`:415`). Every amount and date edit clears the key (`:746`, `:771`), so a kept key never goes out with a changed body, and no `IDEMPOTENCY_BODY_MISMATCH` comes from the client. `requestHash` is the sha256 of the raw body (`route.ts:459`), and the server AUM is not part of it, so a retry after AUM returns replays. `idempotencyKeyValid` in the 422 detail is the same predicate the RPC call uses (`route.ts:496,673`). |
| SF-03 | Not fixed, by decision (plan 13 q9) | — |

### Warnings

#### R2-WR-01: A partly unreadable terminal list now empties S3's in-AUM set, so a key counted in the shown AUM is listed under "Not in AUM" as "its capital is not counted" (MEDIUM, user-facing, regression of the WR-01 fix)

**File:** `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx:222-225`, `src/app/(dashboard)/allocations/components/NotInAumList.tsx:173-185`, `src/lib/aum-breakdown.ts:145-155`

**Issue:** S3 knows a key is in AUM only through `inAumKeyIds = new Set((strategyRows ?? []).map((r) => r.apiKeyId))`. The compose documents that `key_terminals` is **not** disjoint from `failing_key_exits` or `no_capital_exited_keys` (`allocator_equity_compose.py:665-668`). A key that is `sign_in_failed` or `revoked` today can also still hold a terminal when its returns reach the curve's last day. `NotInAumList.test.tsx:644` and `:658` pin exactly that overlap, and `inAumKeyIds` is the only thing that keeps those keys out of S3.

Before the fix, one unreadable entry dropped only that entry, and every other terminal holder stayed in `inAumKeyIds`. Now the whole list reads `null`, so `inAumKeyIds` is empty, while S1 still prints `aum.usd`, which includes those keys.

Traced case, using round 1's own WR-01 trigger: a three-key ready book.
- Key B is `sign_in_failed` and holds a carried terminal.
- The allocator hard-deletes key C on Profile. The RPC enqueues no recompute.
- C's terminal is now unowned, so `readKeyTerminals` returns `null` and `inAumKeyIds` is `∅`.
- `notInAumLines` takes B as a candidate (`sync_status === "sign_in_failed"`, `:175`) and does not skip it (`:185`). It prints "B: the exchange refused its credentials, so its capital is not counted." under the "Not in AUM" heading.
- S1 still prints AUM including B's capital.

The same thing happens for a revoked holder ("…no longer accepts this key, so its capital is not counted.") and for a key on `no_capital_exited_keys` whose exit day is the curve's last day. The figure and the sentence contradict each other until the next daily compose, and indefinitely for a malformed entry. This is the class round 1 graded MEDIUM (WR-03).

The same `null` with a shown AUM already happened for a pre-289 v2 row, but only for one compose cycle after deploy. The fix extends it to any hard delete in a multi-key book.

**Fix (minimal):** keep the all-or-nothing reading for the S2 rows, but do not treat "terminals unknown" as "no key is in AUM" in S3. When the figure is shown and the breakdown is unknown, leave out the S3 candidates that can overlap `key_terminals`. Those are the sync-status lines, `failingKeyExits` and `noCapitalExitedKeys`. Keep the lines that are disjoint by construction: `keyOmissions` (which "never names a terminal holder"), whole-unpriced, and departed.

```tsx
// AllocationDashboardV2.tsx
const membershipUnknown = aum !== null && strategyRows === null;
<NotInAumList
  …
  inAumKeyIds={inAumKeyIds}
  membershipUnknown={membershipUnknown}
/>
// NotInAumList.tsx, notInAumLines: when membershipUnknown, build `candidates` from
// departed keys, whole-unpriced and keyOmissions only (skip the revoked / sign_in_failed
// status arm, failing and noCapital).
```

An equivalent alternative: do not render `NotInAumList` while `membershipUnknown`. S1's partial line already says the breakdown is pending. Add an arm built on round 1's WR-01 case (a terminal for an unowned id, plus a `sign_in_failed` terminal holder) that asserts S3 has no line for the holder.

### LOW (not booked, per repo rule)

- **L-R2-1 (WR-03 residual, mount snapshot).** The hold is evaluated once, against `mountKeysRef.current` (effect deps `[isAllocatorRole]`). A ccxt key added on Profile during the session arrives with `venue_account_id` null, so My allocation goes `account_identity_pending`, while Profile keeps the terminals and the "Counted in AUM" lines it already loaded until a remount. This matches plan 11's "read once on mount" design for the terminals themselves.
- **L-R2-2 (WR-03 residual, the series half).** Profile gates the row on `version === 2 && is_trustworthy === true` only. My allocation also needs `extractTrustworthyDerivedSeries` to accept it (`queries.ts:4755-4779`: a well-formed `curve`, plus a non-empty, strictly increasing, finite `returns`). If a trustworthy v2 row with a malformed or empty `returns` ever exists, S1 prints `—` while Profile says "Counted in AUM". The writer makes this unlikely.
- **L-R2-3 (WR-01 side effect).** A terminal for a key `getUserApiKeys` drops (an exchange outside `SUPPORTED_EXCHANGE_SET`, `queries.ts:3895-3900`) now nulls the whole breakdown permanently. S1's "appears after the next daily recompute" would then never come true. That needs a typo row, because all six venues are supported. The reader's Sentry capture also fires on every 30-second refresh in the hard-delete window (round 1 IN-03, unchanged).
- **L-R2-4 (WR-04 residual).** The AUM refusal focuses the amount field (`AddAllocationFlow.tsx:509-510`), and any edit there clears the kept key (`:746`). An edit after a refused retry still opens round 1's duplicate path. So does closing and reopening the panel (`choose()` clears it). This is inherent to "a body change is a new request". A kept body sent after AUM returns at a different value records a size on the new AUM against the old percentage (round 1 IN-02 class).
- **L-R2-5 (WR-02).** The bearer can move from the shipped pick to the terminal holder once the async terminal read lands, so a "Balance shown on …" caption can flip after the first paint.
- **L-R2-6 (test fixture).** `makeKey()` now defaults `venue_account_id` to `"V-0"` for every key. Arms that render two default keys on one venue now share a login identity. They still pass, and every multi-key arm reviewed overrides the id, but a future arm could be grouped without meaning to be.
- **L-R2-7 (stale pointers).** The prose citations of `queries.ts` for the moved predicates: `scripts/accounttruth-census.mjs:93-97,270-277`, `analytics-service/tests/test_holder_matrix_parity.py:4`, and the `writer-residual-parity` / `holder-matrix-parity` test headers.

---

_Round 2 reviewed: 2026-12-21T10:18:39Z at `33b191997`_
_Reviewer: Claude (gsd-code-reviewer)_

### Round 2, silent-failure-hunter (merged by the phase agent)

SR2-01 (MEDIUM) is the same finding as R2-WR-01: with `strategyRows` null, `inAumKeyIds` is empty and S3 can say "its capital is not counted" for a key the Total counts. LOWs SR2-02..08 recorded only (empty-list null with no report under an all-rotated-out edge; partial line on an unknown basis token; Profile gate read once at mount; no "may have saved" hint after an AUM refusal of a retry, and the route's `detail` never reaches the UI; balance flicker on Profile; a failing terminal holder ranks first; key-list and curve read at different moments).
