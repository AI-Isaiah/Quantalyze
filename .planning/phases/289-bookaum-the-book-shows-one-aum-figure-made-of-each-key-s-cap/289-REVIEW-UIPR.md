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
