---
phase: 283-factsheetpanels
reviewed: 2026-12-10T14:54:34Z
depth: deep
files_reviewed: 50
files_reviewed_list:
  - src/__tests__/degrade-warning-scan.test.ts
  - src/__tests__/figure-gate-census.test.ts
  - src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts
  - src/app/(dashboard)/allocations/lib/scenario-benchmark.ts
  - src/app/factsheet-share/[token]/page.cache-isolation.test.tsx
  - src/app/factsheet/[id]/v2/DistributionPanels.tsx
  - src/app/factsheet/[id]/v2/EoyComparatorCoverage.test.tsx
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx
  - src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx
  - src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx
  - src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/MetricsColumn.signed-zero.test.tsx
  - src/app/factsheet/[id]/v2/MetricsColumn.tsx
  - src/app/factsheet/[id]/v2/StaticSeriesChart.tsx
  - src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx
  - src/app/factsheet/[id]/v2/TimeSeriesChart.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
  - src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts
  - src/app/factsheet/[id]/v2/benchmark-joint-state.ts
  - src/app/factsheet/[id]/v2/chart-configs.ts
  - src/app/factsheet/[id]/v2/page.aum-gate.test.tsx
  - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/components/charts/chart-tokens.ts
  - src/lib/factsheet/__snapshots__/build-payload.test.ts.snap
  - src/lib/factsheet/align.test.ts
  - src/lib/factsheet/align.ts
  - src/lib/factsheet/benchmark-source.test.ts
  - src/lib/factsheet/benchmark-source.ts
  - src/lib/factsheet/build-payload.benchmark-opt.test.ts
  - src/lib/factsheet/build-payload.ts
  - src/lib/factsheet/comparator-block.coverage.test.ts
  - src/lib/factsheet/comparator-block.one-day.test.ts
  - src/lib/factsheet/comparator-block.rolling-corr.test.ts
  - src/lib/factsheet/comparator-block.ts
  - src/lib/factsheet/composite-read-path.test.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/fetch-and-build-payload.panels.test.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/panel-series.test.ts
  - src/lib/factsheet/panel-series.ts
  - src/lib/factsheet/trade-stats.test.ts
  - src/lib/factsheet/trade-stats.ts
  - src/lib/factsheet/types.ts
  - src/lib/factsheet/viewer-aum.test.ts
  - src/lib/factsheet/viewer-aum.ts
  - src/lib/min-history.ts
  - src/lib/sample-floor.ts
findings:
  critical: 1
  warning: 3
  info: 6
  total: 10
  necessity: 0
status: clean
---

# Phase 283: Code Review Report

**Reviewed:** 2026-12-10T14:54:34Z
**Depth:** deep
**Files Reviewed:** 50 in scope (source read in full; tests at the depth stated under "Coverage")
**Status:** issues_found

## Summary

Scope: `git diff 0cdb8e15b..HEAD -- . ':!.planning'` on `phase-283-factsheetpanels` (head `2c3e1cac0`). The diff covers 50 files:
- the Trades & positions and Exposure & benchmark greeks panels;
- their server read path (`readPanelSeries`, `parseTradeStats`, `buildPanelSeries`);
- the per-viewer dollar strip in `withViewerAum`;
- the degraded-payload cache refusal and the v34 to v35 cache-key bump;
- the shared `benchmarkJointState` / `relativeFiguresShown` selector;
- the rolling BTC correlation;
- the orphan token and constant deletions;
- the VROB-03 one-day rule in `align.ts`, `benchmark-source.ts` and `comparator-block.ts`.

I read the intent from 283-CONTEXT (the 2026-12-09 founder rulings are locked), 283-UI-SPEC, the PLAN and SUMMARY files of plans 01 and 08, REQUIREMENTS (UPKP-02, VROB-03), CLAUDE.md and DESIGN.md (colour, warning and data-panel rules).

**What holds up (checked, not assumed):**
- The new server reads run in `buildFromResolved` only, after the caller's visibility predicate, on the same admin handle. That covers the public, owner and share-token lanes. The probe never reads them.
- `strategy_analytics_series` has PK `(strategy_id, kind)`, so `.maybeSingle()` cannot fail on duplicates.
- `trade_metrics` is parsed through a named allowlist. The raw analytics row is never spread into the payload.
- `withViewerAum` strips the native payload and `usdView.payload` alike, never mutates the cached object, and keeps the absence verdict.
- The three routes that build a payload with the new fields all pass it through `withViewerAum`: the v2 page, the share page and the tearsheet. The allocator and scenario mounts of `FactsheetView` do not call it, but their builders write neither `tradeStats` nor `panelSeries`. `json-ld.ts` reads none of the new fields.
- A `read_failed` block throws `FactsheetDegradedBuildError` out of the `unstable_cache` callback. The test shows nothing is stored (`cacheStore.size === 0`) and the next request rebuilds.
- `yearlyFromCumulative` agrees with the base's year compounding: `cumEq`'s first element is `1 + r0`, so a first-year base of 1 is right.
- The comparator summary splits per-day fields (one-day values) from level fields (every covered value) consistently.
- `rollingCorrOverPaired` reads only paired intervals, with the joint's `MIN_PAIRED_OBSERVATIONS` floor per window.
- The greeks table uses the same formatters as the strip (`formatSignedPercent(.,1)`, `formatRatio(.,2)`) and the rail (`ratio`). Its "one source" test renders both surfaces and compares their DOM text. It does not compare the selector with itself, and it has a positive control that the fixture holds real figures.
- The SUMMARYs carry PROOF-01 RED lines for the day-one rule (neuter D) and the seven-day scope (neuter E).

**Coverage.** All 25 non-test source files in scope were read in full. Tests were reviewed at three depths:
- Read for assertion quality:
  - `viewer-aum.test.ts`;
  - the `align.test.ts` diff;
  - the `page.aum-gate.test.tsx` diff;
  - the `page.public-cache-key.test.tsx` 283-03 block;
  - the one-source block of `ExposureAndGreeksPanel.test.tsx`.
- Skimmed by case title only:
  - the rest of `ExposureAndGreeksPanel.test.tsx`;
  - `TradesAndPositionsPanel.test.tsx`;
  - `comparator-block.one-day.test.ts`;
  - `comparator-block.rolling-corr.test.ts`;
  - `trade-stats.test.ts`;
  - `fetch-and-build-payload.panels.test.ts`.
- Not opened: the remaining test files and the snapshot.

No test was run. The one runtime probe is the WR-01 call, run through `tsx` against the worktree's `align.ts`.

**Key concerns:**
1. **CR-01:** the v2 page computes `showAum` only when `payload.aum != null`. On every strategy with no AUM stored, the owner and every allocator get the stripped payload, and the page tells them dollar figures are "shown to allocators and to the strategy's manager". That contradicts the locked founder ruling and is user-facing.
2. **WR-01 (needs a ruling):** the day-one one-day rule also applies to weekday comparators. An SPX first date after a market holiday loses its value, which changes SPX's own figures against CONTEXT's locked scope sentence. Pairing is the separate half: whether that day should pair depends on how the inner-joined rule is read.
3. **WR-02:** expectancy is not nulled for a unit-switched record. One premise is verified, the other is inferred; see the finding.
4. **WR-03 (pre-existing, outside the diff, needs a migration):** database grants still reach the gated figures from the anon role. The dollar strip is therefore a page control, not an access control.

Necessity rubric (`necessity-review.md`) was read. No reachable guard here defends against a state that provably cannot occur: the point cap and the parsers sit on a trust boundary. No necessity finding.

## Critical Issues

### CR-01 [HIGH]: The dollar figures and exposure chart are withheld from allocators and the owner on every strategy with no AUM stored

**File:** `src/app/factsheet/[id]/v2/page.tsx:1150-1157` (symbol: the `showAum` block before `payloadForView`), consumed at `:1239` (`withViewerAum(payloadForView, showAum)`)

**Issue:** `showAum` stays `false` unless `payloadWithTrust.aum != null`:

```ts
let showAum = false;
if (payloadWithTrust.aum != null) {
  if (lane === "owner") showAum = true;
  else showAum = await canViewAum(supabase, sessionUser?.id ?? null, signature.user_id, "[factsheet/v2/page]");
}
```

Before this phase, `showAum` controlled only the AUM chip and JSON-LD. With no AUM there was nothing to show, so the guard was harmless. Phase 283 reuses the same boolean as the dollar gate in `withViewerAum`, which now also strips `tradeStats.dollars` and `panelSeries.exposure`. Those figures do not depend on `aum` being set. So on a strategy with `aum == null`, two groups of viewers receive `dollars: "gated"` and `exposure: { state: "gated" }`:
- an allocator;
- the strategy's own manager, on both the published lane and the owner lane.

They then read `Dollar figures are shown to allocators and to the strategy's manager.` (`TradesAndPositionsPanel.tsx:88`) and `Exposure in dollars is shown to allocators and to the strategy's manager.` (`ExposureAndGreeksPanel.tsx:209`). That statement is false for exactly the viewers it names. It breaks the locked ruling "Allocators + own manager" (283-CONTEXT, Founder rulings).

It fails closed, so nothing leaks. Every `page.aum-gate.test.tsx` arm uses a fixture with `aum: AUM` set, so no test covers this. How many PROD strategies have `aum` null was not measured. The tearsheet calls `canViewAum` unconditionally (`tearsheet/page.tsx:176-178`) and the share page strips by ruling, so only the v2 page is affected.

**Fix:** Decide the viewer's right to see AUM regardless of whether a figure is stored, and feed that to the strip. Keep `showAum` as is for the chip and JSON-LD, or make it equal, which is harmless because a null AUM renders nothing:

```ts
const viewerMaySeeAum =
  lane === "owner" ||
  (await canViewAum(supabase, sessionUser?.id ?? null, signature.user_id, "[factsheet/v2/page]"));
const showAum = payloadWithTrust.aum != null && viewerMaySeeAum;
// ...
<FactsheetView payload={withViewerAum(payloadForView, viewerMaySeeAum)} showAum={showAum} ... />
```

Add a `page.aum-gate.test.tsx` arm with `aum: null` where an allocator and the manager get `tradeStats.dollars` and the exposure points whole. Show it RED on the current code.

## Warnings

### WR-01 [MEDIUM, data-integrity; needs a ruling on the pairing half]: The day-one one-day rule drops a weekday comparator's real post-holiday move from its own figures

**File:** `src/lib/factsheet/align.ts:257` (the index-0 condition in `alignCoveredReturns`). `sevenDay` is already declared at `:242`.

**Issue:** Plan 01 added `&& isOneDayMove(points[p0], calendar)` to the day-one condition for every calendar. On `COMPARATOR_CALENDARS.spx`, a first strategy date that is the trading day after a market holiday has a weekday with no close between `prevDate` and `date`. So `isOneDayMove` is false, and `returns[0]` and `paired[0]` both drop.

I ran this through `tsx` on the worktree's `align.ts`:

```ts
alignCoveredReturns([{2024-01-12,101},{2024-01-16,103},{2024-01-17,104}], [], ["2024-01-16","2024-01-17"], spx)
```

2024-01-15 is the MLK holiday. It returned `{"returns":[null,0.0097...],"paired":[false,true],"oneDay":[false,true]}`.

At the base `0cdb8e15b` the condition was `p0 >= 0 && pointDates[p0] === dates[0]`. That condition gives `returns[0] = 103/101 - 1`, paired. I derived this from the diff and did not run it.

There are two halves, and they are not equally clear.

**The value half breaks a locked sentence.** CONTEXT, VROB-03 scope sentence: "For Monday-to-Friday comparators (SPX, GLD, IEF) ... a gap may be a market holiday and a real one-trading-day move; their own statistics stay as at HEAD (dropping holiday moves would be a new wrong number)."
- Dropping `returns[0]` removes the move from SPX's cumulative return, CAGR and summary.
- The k >= 1 interior holiday move stays in the level, with `oneDay` true (plan 283-08 pins that half).
- So one holiday case is treated two ways.

**The pairing half is a reading, not a proven defect.**
- The 283-01 SUMMARY records "null and unpaired" at day one as deliberate, to keep the D-64 invariant `paired[0] === (returns[0] !== null)`.
- At k >= 1 the same holiday move is unpaired: the weekday arm asserts `paired[4]` false.
- So "unpaired at day one" matches the k >= 1 pairing. Only "dropped from the level" contradicts the scope sentence.

No test covers a weekday day one after a holiday: the align arm covers Friday to Monday, and the SPX-unchanged arm starts on 2024-01-03. No limit is recorded in any SUMMARY.

**Fix (pick one; each satisfies a different locked sentence):**
- **(a) Restore the base behaviour on weekday calendars.** Change the condition to `(!sevenDay || isOneDayMove(points[p0], calendar))`. This satisfies the scope sentence fully: SPX's own figures are as at the base. The cost is that the post-holiday day one pairs, while the same move at k >= 1 does not.
- **(b) Keep the value, leave it unpaired, on weekday calendars only.** Set `returns[0]` and `oneDay[0] = true`, with `paired[0] = isOneDayMove(...)`. This satisfies the scope sentence for the value and keeps day-one pairing consistent with k >= 1. It breaks D-64's `paired[0] === (returns[0] !== null)`, which plan 01 chose to keep, so it needs that invariant's owner to agree.

Either way, add an align arm for SPX with the first date the Tuesday after a Monday holiday, RED on the current code. BTC and ETH day-one behaviour is unchanged under both.

### WR-02 [MEDIUM, data-integrity; one premise inferred, confirm before fixing]: Expectancy on an OKX unit-switched record prints as dollars, though its P&L unit may be a coin's

**File:** `src/lib/factsheet/fetch-and-build-payload.ts:1133` (`parseTradeStats(a?.trade_metrics, dqf, unit)`), with `src/lib/factsheet/trade-stats.ts` (`if (returnsUnit !== null) dollarValues.expectancy = null;`)

**Issue:** V-1 (trade-stats.ts header, types.ts `TradeDollarFigures`) holds that the producer's `realized_pnl` has no inverse-contract handling and sums fees in the charged currency. So for coin-margined fills its unit is unknown, and expectancy must be null. The parser nulls it only when `unit = parseReturnsUnit(dqf?.native_unit)` is non-null.

- **Verified:** a Phase 256 unit-switched strategy never carries `native_unit`. `analytics-service/services/job_worker.py:13850-13853` says so: "It is NOT a native_unit ... `native_unit` / `daily_pnl_non_usd_okx` are never written for it". The TS comment at `fetch-and-build-payload.ts:1120-1123` agrees. So `unit` is null and a finite stored expectancy is printed as `formatUsdSigned` dollars.
- **Inferred, not shown:** that the fills after the switch, when the account "moved from USDT into a coin" (same comment), are coin-margined, so their `realized_pnl` is in coin. I did not read a switched key's fills.

If the inference holds, a user-facing figure carries an invented unit. `unitSwitch` is computed at `:1124`, before the parse. No `trade-stats.test.ts` or panels arm covers a switched record.

**Fix (after confirming one switched key's post-switch fills are coin-margined):** Null expectancy whenever any part of the record is native. Either pass the switch:

```ts
const tradeStats = parseTradeStats(a?.trade_metrics, dqf, unit ?? (unitSwitch ? unitSwitch.toUnit : null));
```

or give the parser an explicit `pnlUnitVerified` flag (`unit === null && unitSwitch === null`). Add an arm with a `unit_switch` flag and a finite expectancy that reads null on the payload.

If the post-switch fills turn out to be USDT-margined, record that as the V-1 reading for switched keys and drop this finding.

### WR-03 [MEDIUM, security; pre-existing, outside the diff, route with a migration]: Database grants reach the gated dollar figures and exposure series from the anon role, so the strip is page-level only

**Files:** `supabase/schema/baseline.sql`:
- `:21134`, `:21142` and `:21146`: column-level SELECT grants to `anon` on `strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics`;
- `:18639`: row policy `analytics_read`, published OR owner;
- `:20025`: an EXECUTE grant to `anon` on `fetch_strategy_lazy_metrics`, whose `'exposure'` panel returns the stored `exposure_series` and `turnover_series` of a published strategy;
- `:20866`: the same pre-existing class for `strategies.aum`.

**Issue:** The founder ruling (283-CONTEXT) strips gross volume, mean trade size, dollar turnover, expectancy and the USD exposure series for anonymous, share-token and non-allocator viewers. Threat entries T-283-03, T-283-04 and T-283-16 record that as mitigated. The mitigation holds only for the page payload.

The grants above let the anon role read the same stored data straight from the database for any published strategy. That includes the whole `trade_metrics` blob, with its per-trade P&L (audit H-0737) and per-bucket notionals, which the T-283-03 allowlist exists to keep out of the payload.

`strategies.aum` is anon-selectable too, although 194 D-22 says an anonymous visitor "sees no AUM". So this phase did not introduce the gap. It extended a page-level control to new fields without the access-level half.

**Fix:** Do not fix this in this phase's code round. Route it to a phase with migration-reviewer and rls-policy-auditor. The fix is one migration that:
- revokes the anon column grants on `trade_metrics`, `volume_metrics` and `exposure_metrics` (re-measure their client readers first, for example `src/lib/health-score.ts:65`);
- and either drops the `'exposure'` arm of `fetch_strategy_lazy_metrics` (no app reader remains since 196 deleted `queries-client.ts`) or restricts it to owner or allocator.

Decide `strategies.aum` / `max_capacity` in the same pass. Record this in the CHANGELOG as a known limit rather than claiming T-283-03, T-283-04 and T-283-16 are closed.

## Info

These are LOW. Recorded here only; this repo does not fix or book LOW or INFO items.

### IN-01 [LOW]: A `trade_metrics` blob with no usable key prints five say-why lines

**File:** `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx:172-205, 296`
**Issue:** `parseTradeStats({})` returns an object, so `stats !== undefined`. `total_positions` is null, not 0, so no panel-level line applies. The result is four "{Group} figures are not computed" lines plus the Trade mix line where one "Trade metrics are not computed for this strategy." would do.
**Fix:** Treat a stats object with every count, ratio and dollar null and no mix as `undefined` for the panel-level line.

### IN-02 [LOW]: The greeks fallback line says "for this record" when the cause is a withheld short window

**File:** `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx:198-203`
**Issue:** In a selected window that `windowView` withholds as `short-slice`, the block has no joint and no floor verdict. The line then reads "No benchmark greeks are computed against BTC for this record." The cause is the range.
**Fix:** Branch on `view.withheld` (or `selected`) for range wording.

### IN-03 [LOW]: The static-chart captions are `<p>` where the UI-SPEC says `<figcaption>`

**File:** `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx:329, 370`
**Fix:** Use `<figcaption>` (one per figure).

### IN-04 [LOW]: Four-bucket Trade mix prints a missing bucket as "0.0% (0 fills)"

**File:** `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx:240-243`
**Issue:** `mix?.[b.key] ?? 0` turns an absent bucket into a zero count, including one the parser dropped as malformed. `TradesAndPositionsPanel.test.tsx` ("mixed shape ... absent buckets reading 0") pins this as intended. It is listed only because a dropped-as-malformed bucket then reads as a real zero.
**Fix:** Render a dash for a bucket the parser dropped, if it is ever told apart from an absent one.

### IN-05 [LOW]: The panel series are not in the cache key

**File:** `src/app/factsheet/[id]/v2/page.tsx` (keyParts `factsheet-v2-payload-v35`)
**Issue:** `strategy_analytics_series` rows carry their own `computed_at`. A writer that updates `exposure_series` / `turnover_series` without moving `strategy_analytics.computed_at` is served stale for up to the 1 h TTL. There is no writer at HEAD; Phase 286 WRITERS should keep the two in step.

### IN-06 [LOW]: The correlation ladder admits a chart with a single finite point

**File:** `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.tsx:389-403`
**Issue:** `hasPoint` needs one finite value. A sparse pairing can meet `paired >= W + 1` with exactly one window above the floor, which draws a line with no segment.
**Fix:** Require two finite points.

---

_Reviewed: 2026-12-10T14:54:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunter (round 1, 2026-12-10) and orchestrator dispositions

- SFH M1 = CR-01 (same defect): fix this round.
- SFH M2 [MEDIUM, user-facing]: `missingCause` in `ExposureAndGreeksPanel.tsx` tells a composite record its exposure and turnover were "uploaded as a CSV file", because the builder sets `ingestSource: "csv"` for composites. Fix: return `not_stored` when `payload.dataQuality?.composite === true`, before the `ingestSource` test; add a composite say-why arm. Fix this round.
- WR-01: fixed to reading (a), `!sevenDay || isOneDayMove(...)` at day one, because CONTEXT locks both "their own statistics stay as at HEAD" for Monday-to-Friday comparators and "the inner-joined pairing rule is unchanged for every comparator". Weekday comparators return to the base behaviour at day one; seven-day comparators keep the VROB-03 refusal.
- WR-02: fix this round by nulling expectancy when the record carries a unit switch (the P&L unit is unverified there, and an uncomputable figure is null, never a guess).
- WR-03: pre-existing, outside the diff, needs a migration with migration-reviewer and rls-policy-auditor; routed to the coordinator for a booking decision (disclosure in a public repo is the founder's call). Not fixed in this phase.
- SFH L1 to L4 and IN-01 to IN-06: LOW/INFO, recorded here only.

## Round 2 (2026-12-10)

**Scope:** `git diff 798abfc3d..HEAD -- . ':!.planning'` at head `7bd8b9ca8`. Eight files changed: four source files and four test files.
- Source: `page.tsx`, `ExposureAndGreeksPanel.tsx`, `align.ts`, `fetch-and-build-payload.ts`.
- Tests: `page.aum-gate.test.tsx`, `ExposureAndGreeksPanel.test.tsx`, `align.test.ts`, `fetch-and-build-payload.panels.test.ts`.

WR-03 is routed out of the phase and was not re-reviewed.

**How each new test was shown able to fail.**
1. I made a throwaway worktree at HEAD and restored the four source files to `798abfc3d`, keeping the new tests.
2. Run there, 5 of the 8 new arms went RED, each with the expected assertion:
   - align `returns[0]`: expected null to be close to 0.0198;
   - WR-02: expected 12.5 to be null;
   - SFH M2: the CSV sentence where the not-stored sentence was expected;
   - CR-01 allocator and owner: expected `'gated'` to deeply equal the dollar object.
3. The other three arms pass on both versions by design:
   - **CR-01 anonymous** is a fail-closed guard. A second throwaway neuter forced `canSeeAum = true ||` in `page.tsx`. That turned this arm RED, together with the six existing D-22/UPKP-02 arms that pin the anonymous and non-allocator paths.
   - **WR-02 no-switch** is the control that keeps expectancy whole.
   - **The SFH M2 arm's own `ingestSource` precondition** is part of the arm and is not a separate arm.
4. Both throwaway worktrees were removed.

**Suites run at HEAD:**
- The six directly affected files: 112/112 passed.
- The wider consumer set of `align.ts` and the payload: `src/lib/factsheet`, `src/app/factsheet`, `src/app/(dashboard)/allocations/lib`, `figure-gate-census` and `degrade-warning-scan`. Result: 261 of 262 files and 5050 of 5052 tests passed, none skipped.
  - The two failures are in `compute.conventions.test.ts`, fixtures B and C. Each is a last-ULP difference in `skew` in an inline snapshot (`-0.11360716852722537` vs `...538`).
  - `compute.ts` and that test file are untouched between the phase base `0cdb8e15b` and HEAD, so the failure does not come from this diff. It is a floating-point result on this host and is recorded here as an observation, not a finding.
- `tsc --noEmit` exit 0 (incremental). `eslint` on the eight files: clean.

### Verdicts

**CR-01: RESOLVED.**
- `page.tsx` now computes `canSeeAum = lane === "owner" || await canViewAum(...)` without reading `aum`, and passes it to `withViewerAum`.
- `showAum = payloadWithTrust.aum != null && canSeeAum`. This is the same truth table as before (`aum != null && (owner || canViewAum)`), so:
  - the AUM chip is unchanged: `FactsheetView` still renders `CapacityChip` only behind `showAum && payload.aum != null`;
  - the JSON-LD is unchanged: `buildFactsheetJsonLd(payloadWithTrust, { showAum })`.

  The existing D-22 arms pass unchanged and pin both.
- **Fails closed for anonymous viewers:** `canViewAum` returns false on `viewerId == null` before any roles read. A failed or thrown roles read also returns false. `lane === "owner"` is reachable only when the session owns the unpublished row.
- One behaviour moved, and it is entitled. An allocator or the manager on an `aum: null` strategy now receives `maxCapacity` un-nulled, because `withViewerAum(p, true)` returns the payload untouched. Before the fix this happened only when `aum` was set. These viewers are entitled to it under D-06, and it renders only inside `CapacityChip`, which needs a stored `aum`. Not a finding.
- The roles read now runs on every signed-in non-owner render. That is a cost, not a correctness issue, and is out of scope.

**WR-01: RESOLVED to disposition (a).**
- The day-one condition is now `(!sevenDay || isOneDayMove(points[p0], calendar))`. A Monday-to-Friday calendar takes the base behaviour (value, `paired[0]` and `oneDay[0]` true). A seven-day calendar keeps the VROB-03 refusal.
- `isOneDayMove` is consulted only on seven-day calendars now, at day one and at k >= 1 alike. That matches the `oneDay` interface doc and the function docblock, both updated in the same commit.
- The new SPX arm is the exact round-1 runtime probe: 2024-01-12 to 2024-01-16 across MLK day. It is RED on the old source.
- No other day-one rule exists. `comparator-block.ts` treats a plain array as one-day for every non-null value, and `benchmark-source.ts` only documents `prevDate`.
- The seven-day day-one arms (plan 01, neuter D) and the wider suite stay green.

**WR-02: RESOLVED.**
- `parseTradeStats` now receives `unit ?? unitSwitch?.toUnit ?? null`. `parseUnitSwitch` always returns a non-empty `toUnit` (the coin) when it returns a switch, so expectancy is null on a unit-switched record.
- The parser nulls ONLY `expectancy` on a non-null unit. Gross volume, mean trade size and the turnovers are kept, and the new arm asserts `gross_volume_usd` stays 5000.
- `unitSwitch` is null for a composite (`isComposite ? null : ...`), which is correct: the members are USD.
- The arm checks that its fixture really parsed into `payload.unitSwitch`, so it cannot pass vacuously on a malformed flag.

**SFH M2: RESOLVED.**
- `missingCause` returns `not_stored` when `payload.dataQuality?.composite === true`, before the `ingestSource` test.
- The flag reaches real composite payloads. `composite-read-path.ts` sets `dataQuality: { composite: true, ... }` in its `buildOpts`, and `buildFactsheetPayload` copies `opts?.dataQuality` onto the payload (`build-payload.ts`, the `dataQuality: opts?.dataQuality` line). It also reads `opts.dataQuality.composite` itself for `calendarDense`.
- The builder sets `ingestSource: isComposite ? "csv" : ...` and skips `resolvePanelSeries` for composites, so a composite always takes this path.
- `missingCause` feeds both say-why sites (exposure and turnover), and the arm asserts both. No other panel sentence derives a CSV claim from `ingestSource`.

### New findings

No new MEDIUM+ issue. One LOW, recorded here only:

- **R2-IN-01 [LOW]: a malformed `unit_switch` flag keeps expectancy in dollars.**
  - **File:** `src/lib/factsheet/fetch-and-build-payload.ts`, the `parseTradeStats(..., unit ?? unitSwitch?.toUnit ?? null)` call.
  - **Issue:** a malformed flag parses to `unitSwitch = null`, so expectancy is printed even though the raw flag says the record switched units. This matches how the rest of the build treats a malformed switch flag (as absent, byte-identical).
  - **Fix:** if wanted, pass a non-null sentinel whenever `dqf?.unit_switch` is present but unparseable.

**Status:** CR-01, WR-01, WR-02 and SFH M2 are resolved. WR-03 is routed out of the phase, and LOW/INFO items do not count, so the frontmatter `status` is set to `clean`. The round-1 `findings:` counts are left as the round-1 record.

_Round 2 reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
