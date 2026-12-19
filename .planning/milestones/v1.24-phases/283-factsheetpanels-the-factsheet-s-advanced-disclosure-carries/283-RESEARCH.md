# Phase 283: FACTSHEETPANELS - Research

**Researched:** 2026-12-09
**Domain:** Next.js factsheet (server payload, client SVG panels), BTC benchmark alignment (TypeScript), no new packages, no migration
**Confidence:** MEDIUM overall. HIGH on the code facts (read and probed at HEAD `31a82d0ed`). LOW on what PROD rows hold: nothing in this session could read PROD, and the code shows nothing at HEAD writes the panel data (finding 1).

<user_constraints>
## User Constraints (from CONTEXT.md)

Copied verbatim from `283-CONTEXT.md`. One correction sits OUTSIDE this block (see "Corrections to CONTEXT" below) so the block stays verbatim.

### Locked Decisions

**Panel content (UPKP-02)**
- Trades & positions carries what the deleted panel carried (TODOS `196-V2-PANELS-REVIVAL-01`): trade counts (total, long, short, wins, losses, win rate), position counts (open, closed, average duration), risk-reward (R:R, weighted R:R, profit factor, payoff ratio, long and short profit factor, expectancy, SQN), volume (gross volume, mean trade size, daily and monthly turnover) and the Trade mix sub-panel. Source: `strategy_analytics.trade_metrics`, as before.
- Exposure & benchmark greeks carries the net and gross exposure chart, the turnover chart, the benchmark greeks table (alpha, beta, information ratio, Treynor, and the correlation cell 170.5 D-07 added) and the 90-day rolling correlation with BTC chart. Exposure and turnover come from `strategy_analytics_series` kinds `exposure_series` / `turnover_series` (the `fetch_strategy_lazy_metrics` 'exposure' mapping still exists in the baseline).
- The greeks table is kept even though the same figures sit in Detailed metrics: Phase 196 D-13 (founder, 2026-11-10) narrowed "no metric shown twice" to the opening view, so a repeat inside Advanced is not a defect. ⛔ The table must read the SAME values the Detailed metrics rail reads (one source, never a re-derivation), per Phase 194 FIGURETRUTH; a test pins that the two agree.
- Rebuilt in the factsheet's document idiom (DESIGN.md, Phase 196 UI-SPEC), not the deleted strategy-v2 card styling. History (`git show f4a2ab4ce~1:<path>`) is the reference for logic, formatters and say-why ladders; copy it where it still fits rather than reinventing.

**Gates and say-why (UPKP-02)**
- Both panels sit behind the same figure gates as the rest of the page: the record gate (short-track withholding; KPI gate = total record, withhold under ~3 months of TOTAL record, 60 obs / 90 d crypto) and the unit gates (returns-unit / native-unit handling the page already applies). A withheld figure shows as withheld, never re-derived (Phase 194 D-04/D-11/D-20/D-21).
- Every absent series renders a say-why line, never an empty chart or a silent omission. Uncomputable figures are null and render as such (never invented data).
- The panels mount only when Advanced is opened (the disclosure already mounts children on first open); they add their titles to the disclosure's `sections` list from the same conditions that mount them, so the contents line never names an absent section.

**Orphans (UPKP-02, `196-ORPHANS-01` R3/R4)**
- Each of the 13 chart-token exports and the three min-history constants (`CORRELATION_90D_MIN_DAYS`, `BENCHMARK_ROLLING_WINDOW_DAYS`, `WORST_DRAWDOWNS_MIN_DAYS`) is either read by the rebuilt panels or deleted together with its pinning test rows in the same commit. The ship edits `196-ORPHANS-01` to drop R3/R4 (the other items stay open) and deletes `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]`, naming them in the CHANGELOG (CLAUDE.md TODOS rule (b)).

**BTC gap (VROB-03)**
- Two clearly separated paths: the cumulative overlay is built from closes (levels), so it stays on BTC's real level across a missing day; the inner-joined metrics use only exactly-one-day returns (a return whose previous close is not the immediately preceding calendar day of the benchmark's calendar is not used as one day's return). The returns rule is fixed at its root (the bridge in `benchmark-source.ts` and its consumers), not patched per consumer.
- One test per path across a missing stored day: the overlay test proves the cumulative level matches the closes; the metrics test proves the bridged two-day move is not paired as one day. Each goes RED on pre-fix code (PROOF-01).

**Decided autonomously**
- [Data loading] Q: "Fetch the exposure/turnover series client-side on intersection (as before) or server-side with the page payload?" → Selected: "Server-side with the page payload, through the same authorization path the rest of the factsheet payload uses" — cheap to undo (one loader); needed because the LP-report PDF renders Advanced open in a server-only print-all mode (196 D-08) and a client lazy fetch would race the screenshot, and the deleted client mirror `queries-client.ts` is gone.
- [Placement] Q: "Where inside Advanced do the panels sit?" → Selected: "After the existing analytical sections and before the Detailed metrics rail, Trades & positions first" — cheap to undo (ordering only).
- [Test approach] Q: "How are gates proven?" → Selected: "Component tests per panel with record-gate (short record withholds) and unit (native-unit / USD) arms, plus a FactsheetBody-level test that the panels appear only inside Advanced; PROOF-01 neuter-RED-restore per gate" — cheap to undo (tests only).
- [Orphans] Q: "Keep unused tokens for future use?" → Selected: "No; an unread export is deleted with its test rows" — cheap to undo (git history).

### Claude's Discretion
- Exact layout, typography and copy of the two panels within DESIGN.md and the 196 UI-SPEC idiom (the UI-SPEC step for this phase settles them).
- Whether the window gesture (zoomed range) affects the panels or the panels state they cover the whole record; follow what the neighbouring Advanced panels do.
- Which existing chart primitive renders exposure, turnover and rolling correlation.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.

Out of scope (CONTEXT `<domain>`): every other `196-*` TODOS entry, `196-ORPHANS-01` items other than R3/R4, any Python engine change, any migration unless research proves the panels cannot be fed without one.
</user_constraints>

### Corrections to CONTEXT (found by reading; not part of the locked block)

1. `chart-tokens.ts` lives at `src/components/charts/chart-tokens.ts`, not `src/lib/`. The TODOS entry and the REQUIREMENTS text say "chart-tokens.ts" without a directory; any plan anchor must use the `src/components/charts/` path or `plan-anchor-verify` fails. [VERIFIED: Read of `src/components/charts/chart-tokens.ts`; `src/lib/chart-tokens.ts` does not exist.]
2. The `196-ORPHANS-01` text says "token-drift tests pin them". At HEAD no test imports any of the 13. The only hit is a string fixture inside a regex self-test (finding in Orphans below). Nothing pins them, so deletion needs no test-row removal. [VERIFIED: repo-wide search of `src/`, `scripts/`, `e2e/` for the 13 names returned exactly one hit, `src/__tests__/display-sign-single-source.test.ts`, line 1480, inside a string.]
3. Beta, correlation, R2 and Treynor in Detailed metrics, and alpha and IR in the KPI strip, are the figures the greeks table repeats (see Standard Stack, "one source").

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| UPKP-02 | Trades & positions and Exposure & benchmark greeks panels live in Advanced under the document layout, each with a say-why for an absent series, behind the same figure gates, with record-gate and unit arms; the 13 chart tokens and three min-history constants are used or removed | Data path (server payload, admin read), deleted-panel inventory, gate map, orphan disposition, test analogs, census and AUM constraints |
| VROB-03 | A BTC gap across a missing stored day is never stamped as one day's return in the metrics; overlay from closes, metrics from exactly-one-day returns, a test for each | Consumer trace: overlay half already correct; the live defect is day one (index 0) in `alignCoveredReturns`, reproduced by two probes; root-fix design and the two tests |
| PROOF-01 (milestone-wide) | Every gate RED on pre-fix or neutered copy, byte-restored, GREEN | Neuter plan per gate in Validation Architecture |
</phase_requirements>

## Summary

**Three findings change the plan, and they come before everything else.**

**Finding 1: nothing at HEAD writes the data the panels read, so say-why is the dominant render state.**
- `strategy_analytics.trade_metrics`: both current success writers store it as NULL (`analytics_runner.py` CSV success write `"trade_metrics": None,    # CSV has no fills`; `job_worker.py` composite write `"trade_metrics": None,     # composite has no fills`). The legacy exchange runner `run_strategy_analytics`, the only writer of real trade metrics, exposure series and turnover series, was deleted in Phase 106 Stage B (commit `b196de6c8`); `106-09-SUMMARY.md` records "Zero live callers", and the CHANGELOG 166.1 entry says in terms: "that function has had no production caller since Phase 106 (`b196de6c8`), and both current success writers store `trade_metrics` as NULL". [VERIFIED: `analytics-service/services/analytics_runner.py`, `analytics-service/services/job_worker.py`, `.planning/milestones/v1.10-phases/106-cutover-flip-delete-legacy-janitor/106-09-SUMMARY.md`, `CHANGELOG.md` 166.1 "The SQN residual (D-21 W1)" bullet.]
- `exposure_series` / `turnover_series`: `compute_exposure_metrics` and `compute_turnover_series_with_flags` have no production caller (only tests), and the CSV batch upsert passes only `compute_all_metrics`' kinds. `metrics.py` says the two kinds "are added by analytics_runner since they require position_snapshots data", and `analytics_runner.py` no longer does. The deleted `panel7-series.ts` already said stored turnover rows are "`{date, turnover}` with price-scaled values and no writer (Phase 106 Stage B)". [VERIFIED: grep of `analytics-service/` non-test code returned no caller; `git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.ts`.]
- Consequence: on any row recomputed since v0.42, Trades & positions has no data; legacy rows that were never recomputed may carry stale pre-cutover values (so a panel built on `trade_metrics` could show stale figures with no freshness caption). Exposure and turnover will almost always take their say-why branch. How many PROD rows carry data is **unmeasured** [ASSUMED: mostly none]; it is Open Question 1 and a Wave 0 PROD read (read-only, marker query first, via the Supabase MCP).
- This does not make the phase wrong (the requirement is the panels plus say-why, and Python is out of scope), but it decides what "done" looks like and it is the first thing the founder should know.

**Finding 2: two founder-locked rules conflict, and one reading must be chosen before planning.**
- 196 D-04 + UI-SPEC "Empty sections and '— on request' rows": "A section, panel or chart whose every figure is absent or withheld is not rendered: no heading, no 'Not enough data' card, no empty frame." (`196-UI-SPEC.md` "Empty sections", the first bullet). Implemented by `advancedSectionContent` in `FactsheetView.tsx` (predicates per section) and pinned by `FactsheetBody.census.test.tsx` ("empty sections are not rendered (D-04)").
- 283 CONTEXT (newer): "Every absent series renders a say-why line, never an empty chart or a silent omission."
- **Two readings exist, and `283-UI-SPEC.md` (present untracked in this worktree when I finished; authored by another process, not by me) has already picked the second.**
  - Reading A (strict D-04): the 196 rule decides whether a PANEL mounts; the 283 say-why rule applies only at SERIES level inside a mounted panel. Under A, Trades & positions mounts only when parsed `trade_metrics` has `total_positions > 0`.
  - Reading B (the UI-SPEC's "reconciled, not blended" text): the 196 rule decides whether a SECTION mounts, with one exception: Trades & positions mounts for every `ingestSource === "api"` record even with no metrics, because "an API record is built from trades, so their absence is a fact the page must state (one say-why line) rather than omit"; a CSV record never mounts it. Exposure & benchmark greeks mounts when the basis view has observations (`view.dates.length > 0`).
  - My recommendation: take B, because 283 CONTEXT forbids "a silent omission" and Finding 1 makes the trade panel's absent state the common one; under A the founder asking for trades would find no section at all. B is, however, a literal exception to the UI-SPEC-196 sentence "A section, panel or chart whose every figure is absent or withheld is not rendered", so **record it** in the 283 CONTEXT and the ROADMAP entry (CLAUDE.md deviation policy: the phase's CONTEXT.md and the ROADMAP, never one alone), and pin it in `FactsheetBody.advanced.test.tsx` (an API fixture with no trade metrics still mounts and names the section; a CSV fixture does not).
- **Consequence to surface (Open Question 2):** with B and Finding 1, every API strategy's Advanced shows a "Trades & positions" section whose body is one say-why line until a producer exists. That is honest, and it is also the thing a founder may not expect from "revive the panels".

**Finding 3: VROB-03's live defect is day one (index 0), and the overlay half is already correct.**
- At HEAD `alignCoveredReturns` (`src/lib/factsheet/align.ts`) pairs index 0 with "the point dated exactly the first strategy date" without asking whether that point is a one-day move. If the benchmark's previous stored close is two days earlier, the point is a bridged two-day move, stamped one day and `paired[0] = true`. [VERIFIED by running the function at HEAD: closes 2023-12-30 (40), 2024-01-01 (50), 2024-01-02 (55), strategy dates 2024-01-01 and 2024-01-02, calendar 7D, output `{"returns":[0.25,0.10000000000000009],"paired":[true,true],...}`; the 0.25 is the bridged 2023-12-30 to 2024-01-01 move.]
- Every `paired` consumer inherits it: `pairScenarioWithBtc`, `computeBookAlphaBeta` (`AlphaBetaDecomposition.tsx`), `buildComparatorBlock` (joint, rolling beta), `build-payload.ts` comparator pairing. [VERIFIED by running `pairScenarioWithBtc` at HEAD on closes 2024-01-01, 01-03, 01-04 and a portfolio starting 2024-01-03: output paired 2024-01-03 with b = 0.21 (the bridged 01-01 to 01-03 move), contradicting the function's own header, which promises "a BTC return that bridges a missing stored day is never paired as one day's move".] `convertNativeReturnsToUsd` is the exception: it loops `k >= 1` only and drops day 0 by design.
- For `k >= 1` the pairing is already right: an interval with a missing date inside it is unpaired (`count === expected`), and the bridged value stays in the SERIES only. [VERIFIED by probe: BTC missing 2024-01-10, 40 daily dates, unpaired indices `[9, 10]`.]
- The cumulative overlay is already correct on both surfaces: the Scenario overlay is the close LEVEL (`btcLevelsFromCloses`, `scenario-benchmark.ts`, Phase 169.4 D-66, with an existing missing-day arm at `scenario-benchmark.pairing.test.ts` "btcLevelsFromCloses (D-66)"), and the factsheet comparator `cumulative` compounds series values that are "the move since the last close". [VERIFIED by probe: `buildComparatorBlock` over a series with 2024-01-10 missing gave `cumulative` at the last date `1.0050950324497023` against the close ratio `1.0050950324497026`.] So **the overlay test is GREEN at HEAD** and needs a neutered copy for PROOF-01, while the metrics test (day one) is RED at HEAD.

**Primary recommendation:** Build both panels as client components in the factsheet's own SVG idiom, fed by ONE new server-side step in `fetchAndBuildPayload` (an admin read behind the existing visibility gate, parsed with an allowlist) plus a TypeScript rolling correlation series beside `rollingBeta`; extract the benchmark-joint selection out of `MetricsColumn` so the greeks table and the rail share one function; fix VROB-03 at the root by stamping each bridged return with its previous-close date and refusing a non-one-day move at day one in `alignCoveredReturns`; delete the 13 tokens and two of the three constants, and read `BENCHMARK_ROLLING_WINDOW_DAYS` in the rolling-correlation title and short-history line. `283-UI-SPEC.md` was written alongside this research and agrees with the orphan, AUM and day-one conclusions; its differences from my first draft are folded in below (mount predicate, BTC-pinned chart, fixed 90-day window).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Authorization of trade and series reads | Server (`fetchAndBuildPayload`, admin client behind the injected visibility predicate) | - | `strategy_analytics_series` is deny-all RLS; every lane (published cache, owner, share token) already authorizes in this one function |
| Parsing `trade_metrics` JSONB and series JSONB | Server (allowlist parsers) | - | Untrusted JSONB must not reach the RSC payload whole; precedent `parseMtmSeriesPayload` |
| Rolling correlation series | Server payload build (`buildComparatorBlock`, TS) | Client basis views re-derive via the same function | Pairing, unit and window rules live there; follows basis, leverage, USD view and zoom for free |
| Greeks figures and their gates | Shared selector used by `MetricsColumn` and the new panel | - | "One source": a second derivation is the defect Phase 194 exists to remove |
| Panel render, say-why copy, chart drawing | Client components in Advanced | - | Mount-on-first-open already lives in `AdvancedDisclosure`; PDF route opens it and waits only for `[data-advanced-contents]` |
| AUM-scale gating of USD notionals | Server per-request copy (`withViewerAum`) | - | The payload is serialized to the client; hiding in the view is not enough (194 D-22) |
| BTC one-day-return rule | `align.ts` (owns calendars) + `benchmark-source.ts` (owns the bridge stamp) | - | One root, all consumers inherit |

## Standard Stack

No new packages. The phase is TypeScript inside the existing factsheet. [VERIFIED: nothing in the recommended design imports a package not already in `package.json`.]

### Core (all existing, in-repo)
| Module | Role in this phase |
|--------|--------------------|
| `src/lib/factsheet/fetch-and-build-payload.ts` | The one payload builder all lanes call; add the trade-metrics column to its embed and one series read |
| `src/lib/factsheet/composite-read-path.ts` (`readMtmSeries`) | Pattern for the series read: admin client, `.eq("kind", ...)`, failed read throws `CompositeSeriesReadError` |
| `src/lib/factsheet/comparator-block.ts` (`rollingBetaOverPaired`) | Pattern for a paired rolling series; add `rollingCorr` beside it |
| `src/lib/factsheet/rolling.ts` (`ROLL_WINDOW_90D`, `pickRollingWindow`) | The 90-day window and its `enough` verdict; rolling beta already uses them |
| `src/lib/factsheet/joint.ts` (`jointMetrics`, `pairedFloorReason`, `flatLegReason`, `MIN_PAIRED_OBSERVATIONS = 10`) | The five greeks and their reasons |
| `src/lib/figure-gate.ts` (`gateAnnualized`, `gateRollingWindow`, `recordClears`, `widenedWithheldReason`) | Record gate. Constants: `MIN_ANNUALIZATION_DAYS = 90`, `MIN_ANNUALIZATION_OBS = 60`, `ONE_YEAR_DAYS = 365` |
| `src/app/factsheet/[id]/v2/TimeSeriesChart.tsx` + `chart-configs.ts` | The factsheet's SVG chart; a new `rollingCorr` config mirrors `rollingBeta` (`comparatorAsPrimary`) |
| `src/components/ResponsiveChartFrame` + `src/lib/chart-ticks` | Primitives for the two small purpose-built SVG charts (exposure, turnover) |
| `src/lib/factsheet/display-sign.ts` (`formatFixedSigned`, `signTone`) | Mandatory for every signed figure (display-sign gate, see Pitfalls) |
| `src/lib/factsheet/returns-unit.ts` (`parseReturnsUnit`, `nativeUnitReason`, `benchmarkWithheldReason`) | Unit gate copy |

### Chart primitive decision (Claude's Discretion, recommendation)
The factsheet uses hand-rolled SVG (`TimeSeriesChart`, `ResponsiveChartFrame`); a search of `src/app/factsheet` and `src/components/factsheet` for recharts and lightweight-charts imports found none. The deleted panels used recharts with hex tokens from `chart-tokens.ts`. Recommendation: rolling correlation through `TimeSeriesChart` with a new `ChartConfig`; exposure and turnover as two small SVG components (their dates are position-snapshot dates, not `view.dates`, so `TimeSeriesChart`'s shared axis does not fit). All colours via CSS variables, which is why none of the 13 hex tokens has a reader (see Orphans).

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| TS rolling correlation | Stored `metrics_json.btc_rolling_correlation_90d` (still written, `metrics.py` around line 3040) | Stored series is Python's intersection pairing (bridges gaps), BTC-fixed, and ignores basis, USD view and zoom. A new payload alias would also need the DBACC-01 pinned-select treatment. Rejected. |
| Admin read of series rows | RPC `fetch_strategy_lazy_metrics` | RPC visibility is `status = 'published' OR user_id = auth.uid()` [VERIFIED: `supabase/schema/baseline.sql`, function body, the `v_visible` SELECT], so it cannot serve the share route's unpublished strategies for an anonymous token holder. Rejected. |
| Client lazy fetch | - | Locked out by CONTEXT (PDF race, deleted client mirror) |

**Installation:** none. **Version verification:** not applicable (no packages).

## Package Legitimacy Audit

No external packages are installed or recommended by this phase. No audit rows. Packages removed due to [SLOP]: none. Packages flagged [SUS]: none. (CLAUDE.md banned packages are untouched.)

## Architecture Patterns

### System Architecture Diagram

```
 viewer ──> /factsheet/[id]  (published cached lane | owner lane)    ┐
 viewer ──> /factsheet-share/[token]  (HMAC match = the authorization)├─> fetchAndBuildPayload(id, visibility)
 LP PDF  ──> /api/factsheet/[id]/pdf ──(anonymous renderer)──> /factsheet/[id], opens <details#factsheet-advanced>
                                                                      │  admin client, visibility predicate injected
                                   ┌──────────────────────────────────┤
                                   v                                  v
              strategy_analytics embed (+ trade_metrics)   strategy_analytics_series
                   parseTradeStats (allowlist)             .in(kind, [exposure_series, turnover_series])
                                   │                         parseExposure / parseTurnover (keep* guards)
                                   v                                  v
                         payload.tradeStats                payload.panelSeries  (read failure THROWS, never "absent")
                                   │
   BTC closes (readBenchmarkPrices) ──> alignCoveredReturns (one-day rule) ──> buildComparatorBlock
                                                       │ paired idx          ├─ joint (alpha, beta, corr, IR, Treynor)
                                                       └────────────────────>└─ rollingCorr (new, beside rollingBeta)
                                   │
                    withViewerAum(payload, showAum): strips USD-notional panel fields when not shown
                                   v
   FactsheetView ─> DocumentAdvanced ─> sections [..., Trades & positions, Exposure & benchmark greeks] + Detailed metrics rail
                                   │ (mount on first open; panels read useWindowedView + useActiveComparator)
                                   v
        TradesAndPositionsPanel     ExposureAndGreeksPanel
        (tradeStats, say-why)       net/gross SVG | turnover SVG | rollingCorr via TimeSeriesChart | greeks table
                                                                   (table = shared selector with MetricsColumn)
```

### Recommended Project Structure
```
src/lib/factsheet/
├── trade-stats.ts            # parseTradeStats(raw): allowlist of the TradeMetrics keys; say-why ladder inputs
├── panel-series.ts           # keepExposurePoints / keepTurnoverPoints / exposureWhy / turnoverWhy (restore from history)
├── benchmark-joint-state.ts  # the extracted selector MetricsColumn and the panel both call
src/app/factsheet/[id]/v2/
├── TradesAndPositionsPanel.tsx
├── ExposureAndGreeksPanel.tsx
├── ExposureChart.tsx, TurnoverChart.tsx   # small SVG, factsheet idiom
```

### Pattern 1: one authorized read inside the shared builder
**What:** add `trade_metrics` to the `strategy_analytics ( ... )` embed in `resolveFactsheetInputs`, and one `readPanelSeries(admin, id)` call after the visibility gate, shaped like `readMtmSeries`.
**When to use:** every lane needs it; the builder is the only place all three lanes pass through, and the share page's boundary comment forbids new reads outside it ("NEVER read an arbitrary id").
```typescript
// Source: pattern of readMtmSeries in src/lib/factsheet/composite-read-path.ts
export async function readPanelSeries(admin: SupabaseClient, strategyId: string) {
  const { data, error } = await admin
    .from("strategy_analytics_series")
    .select("kind, payload")
    .eq("strategy_id", strategyId)
    .in("kind", ["exposure_series", "turnover_series"]);
  // A FAILED read is an outage, not an absent series: throw, so the cache wrapper does not store a
  // payload that prints a false "no series is stored" for the whole TTL (the 169 D-41 / WR-05 class).
  if (error) throw new CompositeSeriesReadError(error.code || "none", error.message, "panel_series");
  /* parse each payload through keepExposurePoints / keepTurnoverPoints */
}
```
`FactsheetSeriesRead` (the `read` literal union) must gain `"panel_series"`. Skip the read for composite and CSV payloads (their fills are NULL by construction), so the extra query is paid only by single-key API strategies. [ASSUMED: the throw-versus-degrade choice follows the MTM precedent; it is Open Question 5 because a series outage then blanks the whole factsheet.]

### Pattern 2: a TS rolling correlation beside rolling beta
**What:** `rollingCorrOverPaired(stratReturns, aligned, window)` in `comparator-block.ts`, a copy of `rollingBetaOverPaired` using `pearson` from `@/lib/return-stats` over the window's PAIRED indices; carried as optional `rollingCorr` on `ComparatorBlock` (optional so hand-built blocks, the scenario adapter and the unavailable form still compile). The window is the existing `rollingBetaWindow` pick (`pickRollingWindow` with 90d then 30d tiers, `enough` flag).
**Window (reconciled with `283-UI-SPEC.md`):** W is fixed at 90, with no 30-day fallback tier. The UI-SPEC titles the chart "Rolling correlation ({W}d) with BTC" with `W = BENCHMARK_ROLLING_WINDOW_DAYS` and says "Not enough history ... it needs {W + 1} days paired with BTC"; `rollingBetaWindow` (`pickRollingWindow` with a 30d fallback) would draw a 30-day line under a 90-day title. So do NOT reuse the beta window pick; use W directly. `ROLL_WINDOW_90D` in `rolling.ts` equals it (both 90), so add a one-line pin test that the two stay equal, and read `BENCHMARK_ROLLING_WINDOW_DAYS` as the UI-SPEC says (that makes it a reader, which satisfies the orphan rule).
**Which comparator (CONTEXT vs my first recommendation):** CONTEXT locks "the 90-day rolling correlation with BTC chart", and the UI-SPEC default (OQ-3) is BTC always, reading `view.comparators.btc`. I earlier preferred "follow the active comparator" for consistency with the greeks table; I defer to the locked text. The cost is that with SPX active the table beside it says "vs SPX" and the chart "with BTC"; the UI-SPEC accepts that and names it. A native-unit strategy's BTC block is the withheld form, so the chart takes the unit say-why.
**Chart wiring consequence of BTC-pinning:** `TimeSeriesChart` takes its comparator from `useActiveComparator()` (`const cmp = view.comparators[cmpKey]`, `TimeSeriesChart.tsx` around lines 111-112), so a BTC-pinned chart needs a small additive option on `ChartConfig` (for example `pinComparator?: "btc"`, read at that line), or a purpose-built SVG. Following the picker (UI-SPEC OQ-3's alternative) needs neither. Either way keep the new key out of the `CHART_CONFIGS` list that `PerformanceCharts` maps over, or the chart also draws inside Performance.
**Why:** it needs no read, so authorization is inherent; it follows basis, leverage, the USD view and the zoom through `buildComparatorBlock`; and it uses the same pairing as the correlation cell beside it. The `jointMetrics` function's own `corr` is `pearson(rets, bench) ?? NaN` (`joint.ts`).
**Cost:** one more array per comparator in the payload (compute it for the BTC block only to avoid five), and a cache-key bump (below).

### Pattern 3: one source for the greeks (the CONTEXT "test pins that the two agree")
**What:** `MetricsColumn.tsx`'s `benchmarkSection` closure decides, from `payload.returnsUnit`, `cmpKey`, `wholeRecordWithheld`, `jointCmp.joint`, `jointCmp.flatLeg`, `jointCmp.jointWithheld` and `jointCmp.jointAnnualization`, which of four states the Benchmark section is in (native-unit reason, joint, flat-leg reason, paired-floor reason). Extract that decision into a pure function (`benchmarkJointState`) returning `{ joint, reason, annualizationNote }`, call it from both places, and add a test that renders both on one fixture and compares the printed cells. A second derivation inside the panel would re-create the defect the deleted `v2-joint.parity.test.ts` pinned (`computeV2Joint` equal to `comparators.btc.joint`); `v2-joint.ts` itself is gone and its job is exactly this selector.
**Which comparator for the TABLE:** the rail reads the ACTIVE comparator (`useActiveComparator`). Default is BTC (`activeComparator: opts?.returnsUnit ? "none" : "btc"`, `build-payload.ts`), "none" for a native-unit strategy. The table follows it and prints its short name ("Benchmark greeks — vs {short name}"), matching `283-UI-SPEC.md` OQ-2. The rolling correlation chart is BTC-pinned (see Pattern 2).

### Pattern 4: VROB-03 root fix (design)
```typescript
// benchmark-source.ts: additive stamp, behaviour of the bridge unchanged
export interface BenchmarkReturnPoint { date: string; value: number; prevDate: string }
// ... in pricesToDailyReturns:  out.push({ date: cur.date, value, prevDate: prev.date });

// align.ts (owns utcDay / weekdayOfDay / calendars, so the predicate lives here)
function isOneDayMove(p: { date: string; prevDate: string }, calendar: WeekdayCalendar): boolean {
  for (let day = utcDay(p.prevDate) + 1; day < utcDay(p.date); day++) {
    if (calendar[weekdayOfDay(day)]) return false;   // a calendar day sits between the two closes
  }
  return true;
}
// day one:
if (p0 >= 0 && pointDates[p0] === dates[0] && isOneDayMove(points[p0], calendar)) {
  returns[0] = points[p0].value;
  paired[0] = true;
}
```
- Week-day calendars stay right: Friday to Monday has no SPX-calendar day between, so it is one day for SPX and not for BTC.
- The same predicate handles the `mergeWithFixture` seam (a fixture-last to DB-first bridge shows up as a point whose `prevDate` is not adjacent).
- Day one becomes `null` and unpaired when its move is bridged. Alternative (keep the series value, unpair): rejected, because the overlay's first value would then be a multi-day move relative to a strategy that starts that day, and the existing invariant "`paired[0]` is true exactly when the index-0 value is non-null" (D-64) would break.
- Update the stale docs in the same commit: the "Known limit" paragraphs in `benchmark-source.ts` (header and `pricesToDailyReturns` JSDoc), the `alignCoveredReturns` JSDoc, and the `pairScenarioWithBtc` header's claim.
- Python parity (Python is out of scope): `_interval_matched_benchmark` (`metrics.py`) cannot tell a bridged return because it receives returns, not closes (its docstring: "This helper receives returns, so it cannot tell the two apart"), and the stored Python alpha and beta bridge too. The fix therefore makes the TypeScript joint stricter than the engine's stored values; say so in the SUMMARY. The helper's docstring also carries two stale sentences (index 0 "keeps index 0 = 0", and "The TypeScript twin has no such rule") that no longer describe `align.ts`; that is a comment-only Python edit, out of scope, so book it rather than touch it.

### Anti-Patterns to Avoid
- **Re-deriving the greeks in the panel** (a second `jointMetrics` call): breaks one source; use the selector.
- **A failed series read degrading to "absent":** prints a false say-why and caches it for the TTL.
- **Reading `trade_metrics` whole into the payload:** the stored blob is allowlisted at the writer today (per-trade P&L was stripped, H-0737), but the parser must still keep only the named keys so a future writer cannot leak through the RSC payload. `FROZEN_TRADE_METRICS_KEYS` (`src/lib/metrics-parity-helper.ts`) lists the 31 keys; the panel needs about 25.
- **Raw sign comparisons for tone or glyph, bare `.toFixed(`, valueless `negative` props:** each is a failing rule in the display-sign gate (see Pitfalls).
- **Mounting the panels inside `PerformanceCharts`:** `PerformanceCharts` iterates `CHART_CONFIGS`, so a `rollingCorr` entry added there would also draw inside the Performance section. Keep it out of that map (a new key set, or render from the panel only).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Signed number formatting and tone | `v > 0 ? "text-positive"`, `.toFixed` | `formatFixedSigned`, `signTone` from `display-sign.ts` | The display-sign gate (R1-R8) fails any raw-sign choice |
| Record gate | a local "under 90 days" test | `gateAnnualized`, `gateRollingWindow`, `recordClears`, `widenedWithheldReason` from `figure-gate.ts` | One verdict for every surface (194 D-15) |
| Paired floor, flat-leg and native-unit sentences | new copy | `pairedFloorReason`, `flatLegReason`, `nativeUnitReason`, `benchmarkWithheldReason` | The rail prints these; one cause, one sentence |
| Pearson / beta | local formulas | `@/lib/return-stats` (`pearson`, `beta`) | Shared residue floor (166.2 D-17) |
| Pairing a benchmark | any date-intersection join | `alignCoveredReturns` | The engine's rule; 169.4 removed the old join |
| Untrusted JSONB | `as TradeMetrics` casts | allowlist parsers (pattern `parseMtmSeriesPayload`) | RSC boundary |
| Compact USD | a new formatter | restore `fmtUsdCompactDeterministic` from history (its comment explains the Node ICU divergence: `$320.0K` vs `$320K`) | Deterministic across Node versions |

**Key insight:** every figure this phase shows already has a source of truth in the factsheet; the work is routing, gating and copy, not computing.

## What each deleted file did (at `f4a2ab4ce~1`) and the restore decision

| Deleted file | Read | Restore verdict |
|--------------|------|-----------------|
| `strategy-v2/TradeAndPositionPanel.tsx` | Props `trade_metrics`, `data_quality_flags`; `useLazyPanelMetrics("panel6", { fetchOnIntersect: false })` (an intersection lifecycle only; no fetch); `noTrades = !trade_metrics \|\| total_positions === 0` shows `PartialDataBanner`; four sections (Trade summary, Position summary, Risk-reward, Volume) plus TradeMixSubPanel; formatters `fmtNum`, `fmtPct`, `fmtCount`, `fmtUsdCompactDeterministic`; `isNegativeRatio` through `signTone(v, 2)` | Rebuild the shell (drop the hook, drop `PartialDataBanner` and `MetricCell` styling, which are strategy-v2 card chrome; `MetricCell` no longer exists at HEAD, `PartialDataBanner` still does under `src/components/strategy-v2/`). Copy the field mapping, the formatters and the two volume flags (`account_balance_unavailable` "Approximate — turnover denominated against gross exposure", `no_linked_api_key` "Demo — turnover scaled against gross exposure"). Its `avg_duration_days.toFixed(1)` must become `formatFixedSigned` (R6). |
| `strategy-v2/TradeMixSubPanel.tsx` | 4-bucket (long/short x maker/taker) vs 2-bucket bars; "Trade mix unavailable for this strategy."; an `approximate` flag driven by `data_quality_flags.trade_mix_approximation` ("Approximate — close-shorts bucketed by fill side") | Copy logic and copy; rebuild bars as plain SVG or CSS in factsheet idiom; fills `CHART_ACCENT` / `CHART_TEXT_MUTED` become CSS variables. |
| `strategy-v2/ExposureAndGreeksPanel.tsx` | Lazy `panel7` fetch; sub-sections Net & gross exposure, Turnover, Correlation with BTC, Benchmark greeks; `history_days < 30` banner replaced only exposure and turnover; greeks and correlation sat outside both gates (170.5 WR-01/02, R2-03) | Keep the structure and the "greeks and correlation do not depend on the 30-day exposure gate" rule; drop the lazy hook (data now arrives in the payload). |
| `strategy-v2/BenchmarkGreeksTable.tsx` | 5 cells (alpha ann, beta, correlation, IR, Treynor), alpha as signed percent 2 dp, ratios 2 dp, one `greeks-reason` line under the grid; IR never sign-flagged | Rebuild as a factsheet table; values and reason from the shared selector. |
| `strategy-v2/panel7-series.ts` | `keepExposurePoints` (date string, finite `gross` and `net`), `keepTurnoverPoints` (date string, finite `value`; a legacy `{date, turnover}` row is never mapped or charted), `exposureWhy`, `turnoverWhy` (ladders; copy "Net and gross exposure isn’t available for this strategy: ..."), pure and React-free | **Restore as-is** into `src/lib/factsheet/panel-series.ts`, with its tests (`git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.test.ts`). It reads `AnalyticsDataQualityFlags.csv_source`; at HEAD use `payload.ingestSource`. |
| `charts/NetGrossExposureChart.tsx` | Recharts ComposedChart: gross as `Area` (opacity 0.2), net as `Line`, zero reference line; USD notional, "never converted to a percent: no NAV is in the series" | Rebuild as SVG; keep the unit statement. |
| `charts/TurnoverChart.tsx` | Single recharts `Line` of `value` as percent of NAV, one decimal | Rebuild as SVG. It can only ever draw rows with a finite `value`, and no writer emits those, so expect say-why in PROD. |
| `charts/CorrelationWithBenchmark.tsx` | Resolved the stored `metrics_json.btc_rolling_correlation_90d` (ok / computing / insufficient / unavailable); a client recompute was deleted for disagreeing with the server by 0.02-0.05 (audit P64) | Not restored. The TS series replaces it; its say-why ladder is restored in slim form below. |
| `lib/benchmark-why.ts` | `rollingAlphaBetaWhy`, `btcCorrelationWhy` (native unit, benchmark unavailable, short history `BENCHMARK_ROLLING_WINDOW_DAYS + 1`, generic), and `greeksReason` keyed on `V2JointStatus` | `greeksReason` is superseded by the rail's own four-state logic (the selector). Restore only the correlation ladder, rewritten against the factsheet's states (native unit via `nativeUnitReason`; no comparator; paired floor; `rollingBetaWindow.enough` false). |
| `lib/factsheet/v2-joint.ts` | `computeV2Joint`: `alignCoveredReturns` then `gateFlatLeg` then `jointMetrics`, pinned equal to `comparators.btc.joint` | Not restored; replaced by the shared selector. |
| `lib/queries-client.ts`, `hooks/useLazyPanelMetrics.ts` | Client RPC mirror and the intersection hook | Not restored (server payload decision). |

## Gate map: which gate applies to which figure (UPKP-02)

| Figure | Gate that applies at HEAD | Evidence |
|--------|--------------------------|----------|
| Alpha (ann), IR, Treynor, tracking error | Annualized: withheld NaN when the TOTAL record fails D-15 (`gateAnnualized`), short note when the overlap is under a year; whole-record withhold dashes everything | `comparator-block.ts` `jointAnnualization`; `MetricsColumn.tsx` `wholeRecordWithheld` and `jointAnnualizationNote` |
| Beta, correlation, R2, captures | Not annualized, never withheld by the record gate; withheld only by the paired floor (`MIN_PAIRED_OBSERVATIONS = 10`), the flat-leg gate, the whole-record withhold, or no comparator | `comparator-block.ts` comment "Beta, correlation, R-squared and the captures are not annualized and are never touched here" |
| Rolling correlation / rolling beta | Not annualized: no `gateAnnualized`; gated by `rollingBetaWindow.enough` (90d then 30d tiers, needs `window + 5` points) and the unavailable comparator | `FactsheetView.tsx` `PerformanceCharts`: `.filter(cfg => !(cfg.key === "rollingBeta" && !beta.enough))` |
| Native-unit strategy (`payload.returnsUnit`) | Active comparator is "none"; the rail prints `Not measurable: returns are in BTC. A BTC benchmark measured in BTC is a flat line.` (native view) or the "converted from" sentence (USD view) | `MetricsColumn.tsx` `benchmarkSection` |
| Trade counts, win rate, R:R, PF, SQN, expectancy | **No shared figure gate applies**: they are not return-derived or annualized. [ASSUMED] They do not follow basis, leverage, USD view or zoom (base figures like PeerRanks); say so once on the panel. | no `trade_metrics` reader exists at HEAD |
| Gross volume, mean trade size, turnover USD, exposure notional | USD notional, so the AUM rule is the live gate (Security section) | `viewer-aum.ts`, 194 D-06/D-22 |

So the CONTEXT phrase "record gate (short-track withholding)" has teeth only for the greeks table; the Trades panel's gate arms are the no-trades arm, the AUM arm and the source arm. State this in the plan so no executor invents a record gate for trade counts.

## Figure gates and where the Detailed metrics greeks come from (question 3)

- Source: `useWindowedView(payload)` then `view.comparators[cmpKey]` (`MetricsColumn.tsx`, `jointCmp`). `jointCmp.joint` is `JointMetrics` from `buildComparatorBlock`; the rail's `BenchmarkMetricsBody` prints `alpha`, `beta`, `corr`, `r2`, `info_ratio`, `treynor`, `tracking_error`, `up_capture`, `down_capture`; in the document layout (`variant="document"`) Alpha and IR are dropped from the rail because the KPI strip owns them (UI-SPEC "Metric home table"). The panel repeats all five; that is allowed by D-13 for the opening view's rule, but see the census constraint below.
- The windowed view means the table follows a zoomed range, with the rail. Recommendation: the table and the rolling correlation follow the zoom (same as neighbours); the Trades panel and the exposure and turnover series state they cover the whole record. [ASSUMED]

## Orphans (question 4)

The 13 exports, all in `src/components/charts/chart-tokens.ts` [VERIFIED: Read, lines 13, 17, 26, 43-52]:
`CHART_SURFACE = "#FFFFFF"` (13), `CHART_TRACK = "#F1F5F9"` (17), `CHART_NEUTRAL = "#FFFFFF"` (26), `CHART_POSITIVE_100/300/700/800 = "#DCFCE7" / "#86EFAC" / "#15803D" / "#166534"` (43-46), `CHART_NEGATIVE_100/300/700/800 = "#FEE2E2" / "#FCA5A5" / "#B91C1C" / "#991B1B"` (47-50), `CHART_TEXT_ON_LIGHT_POSITIVE = "#0F3D2D"` (51), `CHART_TEXT_ON_LIGHT_NEGATIVE = "#7F1D1D"` (52). Their JSDoc says the ramp "Mirrors the MonthlyHeatmap.tsx baked-tint pairs" and `CHART_TRACK` "Used for lightweight-charts grid lines"; both consumers are gone.

The 3 constants, `src/lib/min-history.ts` [VERIFIED: Read, lines 20, 29, 32]: `CORRELATION_90D_MIN_DAYS = 250`, `BENCHMARK_ROLLING_WINDOW_DAYS = 90`, `WORST_DRAWDOWNS_MIN_DAYS = 365`. `ROLLING_SHARPE_MIN_DAYS = 365` (line 35) and `insufficientHistoryMessage` are read by `RollingMetrics.tsx` and stay.

**Disposition (recommended, matches the CONTEXT rule "an unread export is deleted"):**
- Delete all 13 tokens. The rebuilt panels use CSS variables (the factsheet idiom), so none would be read; `CHART_ACCENT`, `CHART_BORDER`, `CHART_REFERENCE_DASH`, `CHART_TEXT_MUTED`, `CHART_TICK_STYLE`, `CHART_POSITIVE`, `CHART_NEGATIVE` stay for their recharts readers.
- Constants (agrees with `283-UI-SPEC.md` "Orphans"): **read** `BENCHMARK_ROLLING_WINDOW_DAYS` (the rolling-correlation title, subtitle and short-history line use `W` and `W + 1`; it duplicates `ROLL_WINDOW_90D` in `rolling.ts`, so pin the two equal); **delete** `CORRELATION_90D_MIN_DAYS` (250 described the retired Python resolver's stricter floor; the producer wrote the series from 90 aligned returns, and the factsheet draws Rolling β at its window) and `WORST_DRAWDOWNS_MIN_DAYS` (belonged to the deleted report; the factsheet's Worst 10 chart and table carry their own gates). A comment in `src/lib/sample-floor.ts` names `CORRELATION_90D_MIN_DAYS` ("`min-history.ts`'s 250/365 chart bars (`CORRELATION_90D_MIN_DAYS` etc)"); update it in the same commit. Net: 13 tokens deleted, 2 constants deleted, 1 constant read. (Corrected 2026-12-09: the UI researcher withdrew its first-draft claim that the TODOS line was stale. A word-match grep at `f4a2ab4ce~1` shows the 13 tokens' last readers were the deleted `DailyHeatmap`, `MonthlyHeatmap` and `EquityCurve`, so the TODOS line is accurate; the deleted panel files themselves did not read them.)
- Tests that "pin" them: none import them. `display-sign-single-source.test.ts` carries a green-fixture STRING `"const t = CHART_NEGATIVE_100;"` (line 1480), a regex self-test input, not an import; it can stay. The R5 pin for `chart-tokens.ts` is `count: 2` ("The CHART_NEGATIVE token and its hex value"); the matcher is `\bCHART_NEGATIVE\b` plus `#DC2626` [VERIFIED: `display-sign-single-source.test.ts` line 178-180 `NEG_TOKEN`], and `\b` does not match inside `CHART_NEGATIVE_100`, so deleting the suffixed exports leaves the count at 2. Still run the file after the deletion.
- Check: `npx knip --include files,exports --reporter compact` must show no entry the `## pre-phase` section of `196-KNIP-BASELINE.txt` lacks (that file lists these 13 and 3 under `## end of phase`, lines 164 and 194).

## Common Pitfalls

### Pitfall 1: the census open arm goes RED for a reason that is intended
**What goes wrong:** `FactsheetBody.census.test.tsx` asserts `expect(c.repeatedMetrics).toEqual(ROLLING_REPEATS_OPEN_ITEM[name])` with Advanced open (A: `["sharpe","sortino","volatility"]`, B and C: `["sharpe","sortino"]`). The counter reads labels from `table.text-fixed-12 > tbody > tr > td:first-child`, `dl > dt` and the KPI labels; a greeks table repeating Alpha, Beta, Correlation, IR, Treynor adds repeats.
**How to avoid:** this is D-13's allowed repeat, so name it: extend the pinned open item with the greeks labels as an explicit, commented set (`GREEKS_TABLE_REPEATS`, citing 196 D-13 and 283), keeping the arm two-sided so a NEW repeat still fails. Do not exempt the panel in the counter and do not hide the table behind a class the counter cannot see (that is the blind spot `196-STYLE-DRIFT-CENSUS-BLIND-01` records, and it is out of scope). Also: the same file caps `smallSampleWarnings` at 1 with Advanced open and counts `strip-figure-gate-note`, `figure-gate-note`, bootstrap line, rolling subtitle suffix and not-enough-data cards; the new panels must print none of those families (the greeks reason line is a per-figure withheld reason, which the UI-SPEC keeps).
**Warning signs:** `repeatedMetrics` differs from the pin; `charts` count arms (`>= 6` open) are fine.

### Pitfall 2: the display-sign gate (R1-R8) fails new panels
`src/__tests__/display-sign-single-source.test.ts` scans all of `src` per file: raw zero comparisons choosing a `+` glyph or tone token (R1, R2, R3, R7), constant negative tone tokens counted per file (R5), every `.toFixed(` counted per file (R6), valueless `negative` attributes (R8). New files start at count 0; any new hit needs a pinned, reasoned allowlist entry, which is a last resort. The deleted panel's `avg_duration_days.toFixed(1)` and `fmtCount` via `toLocaleString` are the traps.

### Pitfall 3: the payload cache key and its five pin sites
Any new payload field (`tradeStats`, `panelSeries`, `rollingCorr`) needs a bump of `"factsheet-v2-payload-v34"` in `src/app/factsheet/[id]/v2/page.tsx` (with a `// Bumped v34→v35 (Phase 283 ...)` comment in the established style), or a cached v34 entry lacks the field for the 1 h TTL. Pin sites: `page.public-cache-key.test.tsx` (lines 330, 400, 421, 524), `factsheet-share/[token]/page.cache-isolation.test.tsx` line 156 (`EXPECTED_KEY_PREFIX`), and a comment at `fetch-and-build-payload.ts` line 760. Other parallel v1.24 phases may bump the same key: re-pick the number from `origin/main` before the single CI run (ship rule).

### Pitfall 4: the AUM rule and the anonymous PDF renderer
See Security. The LP PDF is rendered by a headless browser that loads `/factsheet/[id]`; `showAum` is computed per request in `v2/page.tsx` (around line 1131). A search of the PDF route found no cookie or session forwarding, so the renderer is [ASSUMED] anonymous and USD-notional figures gated by `showAum` would be absent from the PDF (`283-UI-SPEC.md` assumes the same and cites T-196-31). Verify with a real PDF render before relying on it.

### Pitfall 5: `advancedSectionList` and the contents line
`advancedSectionList` and `advancedSectionContent` (`FactsheetView.tsx`) are the one place a section is both mounted and named; `FactsheetBody.advanced.test.tsx` compares the contents line against the `details[id^='factsheet-']` actually mounted. Add the two sections to the `AdvancedSectionId` type, `ALL_SECTIONS_PRESENT` and both functions, and to the test's `ADVANCED_SECTION_IDS`. The full layout (`variant "all"`, allocator mounts) uses `ALL_SECTIONS_PRESENT`; the UI-SPEC sets both new keys `false` there (a scenario blend has no trades or positions), so do not add them to `ALL_SECTIONS_PRESENT` as `true`. The `FactsheetApiPayload` doc comment in `src/lib/factsheet/types.ts` says the api-only fields exist "ONLY on the 'api' arm ... a future panel added here physically cannot render for a CSV strategy": put the new payload fields on that arm so a CSV payload cannot carry them by construction.

### Pitfall 6: the share route boundary
`/factsheet-share/[token]` has a header contract: four reads, "NEVER read an arbitrary id, never widen the projection to owner identity / api_keys / holdings / AUM". Adding the series read INSIDE `fetchAndBuildPayload` keeps that file untouched. The token route calls `withViewerAum(payload, false)` (`page.tsx` line 466), so a recipient never sees AUM-gated figures.

### Pitfall 7: tearsheet and PDF
`printView` skips `DocumentAdvanced` (`{!printView && (<DocumentAdvanced .../>)}` in `FactsheetBody`), so the tearsheet never shows the panels; only the PDF route, which screenshots `/factsheet/[id]` and opens `details#factsheet-advanced`, does. The PDF route waits for `[data-advanced-contents]` only, so any data fetched after mount would be missing from the report; this is why the server payload decision stands.

### Pitfall 8: pairing semantics for weekday comparators
The one-day test must use the benchmark's own calendar (`COMPARATOR_CALENDARS`), never "previous calendar day": SPX Friday to Monday is one trading day. The helper in Pattern 4 does.

## Code Examples

### VROB-03 metrics test (RED at HEAD)
```typescript
// src/lib/factsheet/align.test.ts (new arm)
it("day one whose previous close is missing: the bridged two-day move is not paired (VROB-03)", () => {
  const prices = [
    { date: "2023-12-30", close: 40 },   // 2023-12-31 is missing
    { date: "2024-01-01", close: 50 },
    { date: "2024-01-02", close: 55 },
  ];
  const a = alignCoveredReturns(prices, [], ["2024-01-01", "2024-01-02"], CALENDAR_7D);
  expect(a.paired[0]).toBe(false);          // HEAD: true
  expect(a.returns[0]).toBeNull();          // HEAD: 0.25
  expect(a.paired[1]).toBe(true);
  expect(a.returns[1]).toBeCloseTo(0.1, 12);
});
```
Add one consumer-level arm in `scenario-benchmark.pairing.test.ts` (closes 2024-01-01 (100), 01-03 (121), 01-04 (133.1), portfolio starting 2024-01-03: after the fix `pairScenarioWithBtc` returns only `2024-01-04`; HEAD returns both, with `b[0] = 0.21`), and a `pricesToDailyReturns` arm for the new `prevDate`.

### VROB-03 overlay test (GREEN at HEAD; PROOF-01 needs a neutered copy)
```typescript
// comparator-block.coverage.test.ts or align.test.ts: closes with one day missing, 7D calendar
const al = alignCoveredReturns(prices, [], dates, CALENDAR_7D);
const blk = buildComparatorBlock("BTC", "BTC", al, strat, eq, dates, 0.1, 30, 30, 365, 365);
expect(blk.cumulative![last]).toBeCloseTo(closeAt(dates[last]) / closeAt(baseDate), 12);
```
Probe at HEAD printed `1.0050950324497023` against `1.0050950324497026`. Neuter: in `alignCoveredReturns`, skip the series value when `prev` is not a close (the behaviour 169.2 round 2 briefly shipped: `if (!closeSet.has(prev)) continue;` before `returns[k] = value`); the cumulative then stops compounding the bridged move and the assertion goes RED naming the arm. Keep the existing Scenario arm (`btcLevelsFromCloses (D-66)`, `scenario-benchmark.pairing.test.ts`) as the second overlay pin.

### Greeks reason (reuse, do not rewrite)
```typescript
// MetricsColumn.tsx benchmarkSection, unchanged strings, now behind benchmarkJointState():
//  native unit  -> `Not measurable: ${benchmarkWithheldReason(unit)}. A BTC benchmark measured in ${unit} is a flat line.`
//  flat leg     -> flatLegReason(selected ? "range" : "record")
//  below floor  -> pairedFloorReason(bn, paired, selected ? "range" : "record", floor, benchThrough)
//  annualized   -> jointAnnualizationNote(jointCmp.jointAnnualization, figureRec)
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| Lazy RPC per panel on intersection (`useLazyPanelMetrics`, `queries-client.ts`) | Server payload, one authorized builder for all lanes | Phase 196 D-08 / 164 D-06 | Panels must be fed by the builder; the RPC cannot serve the share lane |
| Stored Python `btc_rolling_correlation_90d` and v2 `computeV2Joint` | TS joint and TS rolling series from `buildComparatorBlock` | 170.5 D-07, 169.5 | One number across surfaces |
| Date-intersection join with BTC | `alignCoveredReturns` interval pairing (engine rule) | 169.4 / 169.5 | The only remaining stamp defect is day one |
| `run_strategy_analytics` wrote trade, exposure and turnover | Writers deleted | Phase 106 Stage B, `b196de6c8` | Panel data absent at HEAD (Finding 1) |

**Deprecated / outdated:** `TradeMetrics.avg_duration_days` and friends are typed in `src/lib/types.ts` but have no live producer; the `LazyMetricsPayload` type and `fetch_strategy_lazy_metrics` mapping remain only as history.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Most PROD `strategy_analytics` rows have NULL `trade_metrics`, and `strategy_analytics_series` holds no `exposure_series`/`turnover_series` rows (read nothing; inferred from the absence of writers) | Summary Finding 1 | If rows exist, panels show real data and tests/fixtures need realistic shapes; if none, the Trades panel never renders in PROD |
| A2 | Any legacy non-NULL `trade_metrics` row is stale relative to the current record | Finding 1 | A stale figure shown as current; may need a "computed at" caption |
| A3 | USD notionals (exposure series, gross volume, mean trade size, USD turnover) are an AUM proxy under 194 D-06/D-22 and must be stripped by `withViewerAum` when `showAum` is false | Security | If the founder allows them, the strip is unneeded; if they count as AUM and we skip it, a disclosure regression |
| A4 | Greeks table follows the ACTIVE comparator and the zoom; rolling correlation is BTC-pinned (CONTEXT lock, UI-SPEC OQ-3 default); Trades and exposure state whole record | Pattern 2, Pattern 3, Gate map | Founder may prefer the chart to follow the picker (UI-SPEC OQ-3 alternative) |
| A5 | Trade-count figures take no record gate and do not follow basis, leverage or the USD view | Gate map | A founder reading of "same figure gates" may expect more |
| A6 | A failed series read should throw (MTM precedent) rather than degrade | Pattern 1 | Whole factsheet shows the read-error placeholder on a series outage |
| A7 | The cache key becomes v35 (another phase may take it first) | Pitfall 3 | Collision at merge |
| A8 | Day one with a bridged move should read `null`/unpaired, not "series value kept, unpaired" | Pattern 4 | A different overlay start |
| A9 | The comparator's own daily-return summary (vol, Sharpe, win rate, rolling vol/Sharpe/Sortino, `dailyReturns`) staying on bridged series values is acceptable for VROB-03 | Open Question 4 | If "metrics" is read to include them, a larger change |

## Open Questions (RESOLVED)

1. **How many PROD rows carry data for these panels?** RESOLVED: measured 2026-12-09 (addendum below).
   - Known: no writer at HEAD (Finding 1); the 166.1 CHANGELOG entry says a recompute NULLs `trade_metrics`. Unknown: counts of non-NULL `trade_metrics` and of `exposure_series` / `turnover_series` rows, published and not.
   - Recommendation: a Wave 0 read-only PROD measurement through the Supabase MCP (marker query first, one query per call): `count(*) filter (where trade_metrics is not null)` over `strategy_analytics`, and `kind, count(*)` over `strategy_analytics_series where kind in ('exposure_series','turnover_series')`. Record counts in the plan SUMMARY (counts only, no ids). If every count is 0, tell the founder before building polish: the panels are correct but permanently in say-why, and reviving a producer is a Python phase the founder has not booked.
2. **D-04 versus say-why (Finding 2):** RESOLVED: founder ruling 2026-12-09, recorded deviation in CONTEXT and ROADMAP. the UI-SPEC took Reading B (Trades & positions mounts for every API record, with one say-why line when there are no metrics). Confirm it, and record the exception in the 283 CONTEXT and ROADMAP entry; Reading A is the alternative. Also from the UI-SPEC: expectancy is a dollar figure, and its plan-time check V-1 (the realized P&L unit of a coin-margined account) is a real gate before the Trades panel formats it.
3. **AUM scope:** RESOLVED: founder ruling 2026-12-09 "Allocators + own manager"; LP PDF renders anonymously (CONTEXT). are USD notionals "AUM" under 194 D-06/D-22? Recommendation (same as UI-SPEC OQ-1): yes, strip them per viewer through `withViewerAum` (gross volume, mean trade size, dollar turnover, expectancy and the exposure series; ratios, counts and percent-of-NAV turnover stay), fail-closed, because a book-size disclosure cannot be taken back. Needs a founder yes or no: it empties the share view and the anonymously rendered LP PDF of those figures, and the deleted panels showed them to everyone.
4. **Scope of "inner-joined metrics":** RESOLVED (CONTEXT clarification 2026-12-09): the benchmark's own per-day statistics also use exactly-one-day returns; the overlay stays on closes. the comparator's own summary (`benchSummary`), rolling vol/Sharpe/Sortino and `dailyReturns` are built from series values, and at HEAD a bridged two-day move enters them as one observation (probe: `dailyReturns[10]` and the `compute` input carry `-0.0108508...`, the bridged 2024-01-09 to 2024-01-11 move). The joint metrics exclude it. Recommendation: do NOT change the series in this phase (it is what keeps the overlay on level, D-58 amendment), state the known limit explicitly in the SUMMARY and `align.ts`, and let the founder say if "metrics" should reach the benchmark's own summary (that would need a per-index `oneDay` array on `CoveredAlignment` and a wider test sweep).
5. **Series read failure policy** (A6): RESOLVED: plan 283-03 decision C6, degrade with `read_failed` and never cache the degraded payload. throw (recommended, the repo's fail-loud precedent) or carry a `panelSeriesUnavailable` flag.
6. **Panel presence on the allocator and scenario mounts** RESOLVED: absent (CONTEXT recorded deviation, UI-SPEC mount rules). (`variant "all"`): recommend absent (no fills there).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | tests, tsx probes | yes | v25.8.1 | - |
| vitest | all validation | yes (`vitest` v5.0.5 ran `align.test.ts` in this worktree using the main checkout's binary: 13 passed) | 5.0.5 | an executor worktree needs its own `node_modules` or the same invocation |
| PROD DB read (Supabase MCP) | Open Question 1 | not used here | - | founder-authorized reads per MEMORY; none attempted in this session |
| Docker / local stack | none (no SQL, no migration) | not needed | - | - |

**Missing dependencies with no fallback:** none. The Next.js docs under `node_modules/next/dist/docs/` could not be read (this worktree has no `node_modules`); nothing here depends on a new Next.js API (the design uses existing client components, RSC props and the existing `unstable_cache` wrapper untouched except for its key string), so no Next.js claim in this document rests on the docs.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (node and jsdom lanes; `vitest.node-env.ts` lists node-env files) |
| Config file | `vitest.config.ts` (thresholds are a ratchet; read live values there) |
| Quick run command | `vitest run src/lib/factsheet/align.test.ts` (confirmed runnable, 13 passed) |
| Full suite command | `npm test` (`vitest run`); also `npm run typecheck`, `npm run lint` (includes planning-hygiene) |

### Phase Requirements to Test Map
| Req ID | Behavior | Test type | Automated command | File exists? |
|--------|----------|-----------|-------------------|--------------|
| VROB-03 | Day one bridged move is unpaired and null | unit | `vitest run src/lib/factsheet/align.test.ts` | arm to add (RED at HEAD, probe-verified) |
| VROB-03 | `pairScenarioWithBtc` does not pair a bridged day one | unit | `vitest run "src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts"` | arm to add |
| VROB-03 | `pricesToDailyReturns` stamps `prevDate`; bridge unchanged | unit | `vitest run src/lib/factsheet/benchmark-source.test.ts` | arm to add |
| VROB-03 | Overlay equals the close ratio across a missing day (factsheet comparator and `btcLevelsFromCloses`) | unit | `vitest run src/lib/factsheet/comparator-block.coverage.test.ts` and the pairing file | arm to add; GREEN at HEAD, neuter for PROOF-01 |
| UPKP-02 | `parseTradeStats` keeps only allowlisted finite keys | unit | `vitest run src/lib/factsheet/trade-stats.test.ts` | Wave 0 |
| UPKP-02 | exposure and turnover guards and say-why ladders | unit | `vitest run src/lib/factsheet/panel-series.test.ts` | Wave 0 (restore from `panel7-series.test.ts` in history) |
| UPKP-02 | A failed series read throws; an empty read is "absent" | unit | `vitest run src/lib/factsheet/fetch-and-build-payload.panel-series.test.ts` | Wave 0 |
| UPKP-02 | Rolling correlation: paired indices only, window, null in warm-up | unit | `vitest run src/lib/factsheet/comparator-block.rolling-corr.test.ts` | Wave 0 |
| UPKP-02 | Trades panel: figures, no-trades, volume flags, AUM arm, source arm | component | `vitest run "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx"` | Wave 0 |
| UPKP-02 | Greeks panel record-gate arm (short record: alpha/IR/Treynor dash, beta and correlation stay), unit arm (native: reason, no figures), flat-leg, paired-floor | component | `vitest run "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"` | Wave 0 |
| UPKP-02 | Panel table equals the rail's Benchmark rows on one fixture (one source) | component | same file or `FactsheetBody.greeks-one-source.test.tsx` | Wave 0 |
| UPKP-02 | Panels only inside Advanced; contents line names exactly what mounts; section absent when nothing draws | component | `vitest run "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx"` | update existing |
| UPKP-02 | Census open arm with the named greeks repeats; warnings still at most 1 | component | `vitest run "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx"` | update existing |
| UPKP-02 | USD notional stripped when `showAum` false (anonymous, share, PDF renderer), on the native payload and `usdView.payload` | unit | `vitest run src/lib/factsheet/viewer-aum.test.ts` (new; `viewer-aum.ts` has no test file at HEAD) and `vitest run "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx"` | Wave 0 new + update existing |
| UPKP-02 | Cache key bump | unit | `vitest run "src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx" "src/app/factsheet-share/[token]/page.cache-isolation.test.tsx"` | update existing |
| UPKP-02 | No orphan left; display-sign gate; closure floor | static | `npx knip --include files,exports --reporter compact`; `vitest run src/__tests__/display-sign-single-source.test.ts src/__tests__/phase-148-owner-lane-cache-isolation.test.ts` | existing |

### Sampling Rate
- **Per task commit:** the named test file for that task.
- **Per wave merge:** `vitest run src/lib/factsheet "src/app/factsheet" "src/app/(dashboard)/allocations/lib" src/__tests__/display-sign-single-source.test.ts` plus `npm run typecheck`.
- **Phase gate:** `npm test`, `npm run lint`, `npm run typecheck`, the knip report, then `/gsd-verify-work`.

### PROOF-01 neuter plan (each: edit, command, RED line, `cp` back from byte backup, `cmp`, GREEN)
| Gate | Neuter edit | Expected first RED arm |
|------|-------------|------------------------|
| Day-one one-day rule | `cp align.ts` to a backup; remove the `isOneDayMove(...)` condition at index 0 (this is also the pre-fix code) | `align.test.ts` "day one whose previous close is missing" (`paired[0]` expected false) |
| Overlay across a missing day | in `alignCoveredReturns` add `if (!closeSet.has(prev)) continue;` before `returns[k] = value` | the new cumulative-equals-close-ratio arm |
| Scenario overlay level | make `btcLevelsFromCloses` compound `pricesToDailyReturns` points instead of dividing by the base | the existing D-66 arm |
| Series read failure | make `readPanelSeries` return empty on `error` | "a failed series read throws" |
| Greeks record gate | pass `joint` through ungated in the shared selector | the panel's short-record arm and the one-source arm |
| Unit gate | drop the native-unit branch from the selector | the panel's unit arm |
| AUM strip | make `withViewerAum` ignore the new fields | the AUM arm |
| Mount-on-open / contents line | mount the panels outside `AdvancedDisclosure` children | `FactsheetBody.advanced.test.tsx` "shows no chart outside the equity pair while Advanced is closed" |
| Census | add a repeated label outside the named set | the census open arm |
Record the edit, command, RED line, `cmp` result and GREEN line verbatim in each plan SUMMARY.

### Wave 0 Gaps
- [ ] PROD counts (Open Question 1), read-only via MCP, founder-authorized class.
- [ ] Census fixtures A, B, C (`test-fixtures/census-payloads.ts`) have no `tradeStats`/`panelSeries`; add fixture variants with data rather than editing A, B, C so existing census arms keep their meaning.
- [ ] `trade-stats.test.ts`, `panel-series.test.ts` (restored), panel component tests, rolling-correlation test, read-failure test.
- [ ] No framework install needed.

## Security Domain

`security_enforcement` is not set to false in `.planning/config.json` (the key is absent), so this section applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no new auth surface) | - |
| V3 Session Management | no | - |
| V4 Access Control | yes | Reads only through `fetchAndBuildPayload` behind the injected visibility predicate and the admin client; share route keeps its HMAC match as the sole authorization; no new route, no RPC |
| V5 Input Validation | yes | Allowlist parsers for `trade_metrics` and both series (finite numbers, string dates, bounded array length); the series cap writer-side is 10,000 points (`_EXPOSURE_SERIES_CAP`), so the parser should also cap |
| V6 Cryptography | no | - |
| V8 Data Protection | yes | `withViewerAum` per-request copy for USD-notional fields (194 D-22); never mutate the cached object; strip on `usdView.payload` too |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| AUM inferred from exposure notional or gross volume | Information disclosure | strip via `withViewerAum`; the usd view branch must be stripped too (the existing function strips both) |
| Per-trade P&L reaching the client | Information disclosure | allowlist excludes `realized_pnl_per_trade` (removed at the writer, audit H-0737); parser keeps named keys only |
| Cache poisoning across lanes | Information disclosure | no new import of `next/cache` into the builder closure; `phase-148-owner-lane-cache-isolation.test.ts` enforces a closure FLOOR of 30 (measured 38), not an exact count, so a new in-closure module does not move it |
| False absence cached for the TTL | Repudiation / integrity | failed read throws; never stored |
| Unvalidated JSONB in labels | Tampering | `parseReturnsUnit` before any unit reaches text |

## Sources

### Primary (HIGH confidence, read in this session)
- `src/lib/factsheet/benchmark-source.ts`, `align.ts`, `comparator-block.ts`, `native-to-usd.ts`, `joint.ts`, `rolling.ts`, `returns-unit.ts`, `fetch-and-build-payload.ts`, `composite-read-path.ts`, `viewer-aum.ts`
- `src/app/factsheet/[id]/v2/AdvancedDisclosure.tsx`, `FactsheetView.tsx`, `MetricsColumn.tsx`, `page.tsx`, `chart-configs.ts`; `src/app/factsheet-share/[token]/page.tsx` (header contract); `src/app/api/factsheet/[id]/pdf/route.ts`
- `src/app/(dashboard)/allocations/lib/scenario-benchmark.ts`, `btc-closes.test-utils.ts`, `widgets/attribution/AlphaBetaDecomposition.tsx`
- `src/components/charts/chart-tokens.ts`, `src/lib/min-history.ts`, `src/lib/figure-gate.ts`
- Tests: `align.test.ts`, `scenario-benchmark.pairing.test.ts`, `FactsheetBody.advanced.test.tsx`, `FactsheetBody.census.test.tsx`, `FactsheetView.rolling-gate.test.tsx`, `display-sign-single-source.test.ts`, `phase-148-owner-lane-cache-isolation.test.ts`
- Deleted code: `git show f4a2ab4ce~1:` the files listed in the restore table
- `analytics-service/services/analytics_runner.py`, `job_worker.py`, `metrics.py`, `position_reconstruction.py`; `supabase/schema/baseline.sql` (`fetch_strategy_lazy_metrics`)
- `.planning/milestones/v1.21-phases/196-onestrategypage-.../196-CONTEXT.md` (D-04, D-06, D-08, D-13), `196-UI-SPEC.md` (Empty sections; Advanced disclosure), `196-KNIP-BASELINE.txt`; `.planning/milestones/v1.10-phases/106-cutover-flip-delete-legacy-janitor/106-09-SUMMARY.md`; `CHANGELOG.md` 166.1 entry
- Execution evidence at HEAD `31a82d0ed`: three `tsx` probes (day one, `pairScenarioWithBtc`, comparator overlay and own-summary) and one vitest run (`align.test.ts`, 13 passed)

### Secondary / Tertiary
- None. No web sources were needed; no Context7 lookups apply (no new library).

## Project Constraints (from CLAUDE.md)

- **Prod safety:** the checkout's Supabase CLI is linked to PRODUCTION; run the `COMMENT ON DATABASE` marker query before any write, and PROD reads are MCP-first, one query per call. This phase needs no migration and no write; the only PROD touch is the optional Wave 0 read.
- **CHANGELOG discipline:** every ship writes a unified CHANGELOG entry (enumerate commits, group by theme, cross-check) in the same commit as the VERSION bump; `VERSION` and `package.json` byte-equal 4-digit; never `npm version`; never write a CI-skip token in a commit or PR body.
- **TODOS.md holds open work only:** the ship deletes `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]`, edits `196-ORPHANS-01` to drop R3 and R4 (other items stay), names all three in the CHANGELOG; LOW and Info review survivors are not booked in TODOS.
- **Verification drift:** VERIFICATION files use `verified_at_sha` + `drift_subjects`, never `covered_digest` / `covered_files`; never list `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` in `drift_subjects`.
- **Test gates:** coverage thresholds are a ratchet in `vitest.config.ts`; a gate must be able to fail (neuter, see RED, restore from a byte backup, never `git checkout/restore/stash`); no waivers; do not loosen a tolerance or re-pin a value to go green.
- **GSD handlers:** never hand-dispatch `gsd-*` agents; `git diff` after every state handler run; a ship branch must change nothing under `.planning`.
- **Design:** read `DESIGN.md` before any visual decision; the document idiom and 196 UI-SPEC govern (the phase carries a UI hint, so the UI-SPEC step settles layout and copy).
- **Next.js:** `AGENTS.md` says this Next.js differs from training data; read `node_modules/next/dist/docs/` before asserting an API. No new Next.js API is used here.
- **Global user rules:** surgical changes, root-cause fixes, match codebase conventions, fail loud, tests encode intent; never recommend a banned package (none involved).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (all in-repo, no packages).
- Architecture (data path, gates, census, cache, AUM): HIGH on the code; MEDIUM on the AUM and D-04 readings (founder-owned decisions).
- VROB-03: HIGH (defect and neutered-overlay design reproduced by running HEAD code).
- Panel data availability in PROD: LOW (inferred from missing writers; unmeasured).
- Pitfalls: HIGH (each cites a test or file read).

**Research date:** 2026-12-09
**Valid until:** about 2026-12-16 (v1.24 phases run in parallel; the payload cache key, `FactsheetView.tsx`, and the census pins are hot files, so re-read them at plan time).

## Addendum 2026-12-09 — Open Question 1 measured on PROD (orchestrator, read-only, Supabase MCP, marker query first: it named PRODUCTION)

| reading | value |
|---|---|
| `strategy_analytics` rows | 42 |
| rows with non-NULL `trade_metrics` | **0** (0 on published strategies) |
| `strategy_analytics_series` `exposure_series` rows | 3 (computed 2026-05-27, 2026-05-28, 2026-06-01; 21, 7 and 10 points) |
| `strategy_analytics_series` `turnover_series` rows | 3 (same three strategies and dates) |

So at HEAD the Trades & positions panel has no data on any strategy, and the exposure and turnover charts have only three stale six-month-old legacy rows that no current writer refreshes. Only the greeks table and the TS-computed rolling correlation would carry live figures. This is routed to the founder before planning (scope: ship the panels with say-why only, restore the writers, or narrow).
