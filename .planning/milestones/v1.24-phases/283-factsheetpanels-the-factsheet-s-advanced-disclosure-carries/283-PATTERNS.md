# Phase 283: FACTSHEETPANELS - Pattern Map

**Mapped:** 2026-12-09
**Base read at:** HEAD `ebc8b2934` (line numbers below are "at `ebc8b2934`"; **anchor by symbol first**, per the UI-SPEC: other v1.24 phases edit `FactsheetView.tsx` and `MetricsColumn.tsx` in parallel, and `plan-anchor-verify` fails on a miss)
**Files analyzed:** 31 new or modified source files, plus 14 test files
**Analogs found:** 31 / 31 for source (3 are partial; see "No Analog Found")
**Path rule:** every path below is repo-relative and was checked git-TRACKED (`git ls-files`). Paths beginning `git show f4a2ab4ce~1:` are history, labelled "logic reference"; they are never an edit target and each is paired with a tracked HEAD analog.

> `283-VALIDATION.md` in the phase directory is still the unfilled template (`{pytest 7.x / ...}` placeholders, `ESTIMATED runtime ~283 seconds`). Nothing here depends on it; the planner owns filling it.

---

## Conflicts between the inputs (surfaced, not averaged; the planner must pick, and this file says which way it leans)

| # | RESEARCH says | UI-SPEC / CONTEXT says | This file follows | Why |
|---|---------------|------------------------|-------------------|-----|
| C1 | Restore the history formatters (`fmtUsdCompactDeterministic`, `fmtNum`, `fmtPct`, `fmtCount`) because they avoid Node-ICU divergence ("Don't Hand-Roll" table, row "Compact USD") | UI-SPEC "Component Inventory": "No local `fmt*` helper and no inline `toFixed` / `toLocaleString` is restored from history"; Dollar figures use `formatUsd` / `formatUsdSigned` from `src/lib/dollar-validation.ts` (whole dollars, en-US, deterministic by construction) | UI-SPEC | Later, approved, and it makes display-sign gate R6 (`.toFixed(` count per file) trivially 0. `fmtUsdCompactDeterministic` ends in `.toFixed(0)` and `.toFixed(1)`: copying it adds R6 hits. Do not excerpt the history formatters as copy targets. |
| C2 | Two files: `ExposureChart.tsx`, `TurnoverChart.tsx` | One static chart component used twice ("Static series chart", the only new primitive) | UI-SPEC | The two charts share axis, tick and caption logic; one component, two configs. |
| C3 | Pitfall 5: put `tradeStats` / `panelSeries` on `FactsheetApiPayload` only ("a CSV payload cannot carry them by construction") | CONTEXT founder-ruling: Trades mounts for "API-sourced records **or any record whose trade metrics show at least one position**"; Exposure mounts for "any record with observations", and its say-why ladder has a CSV rung ("uploaded as a CSV file") | **Flag; do not put on api arm only** | A CSV record with an uploaded trade file has positions, so `tradeStats` must be readable on the csv arm; `exposureWhy` must be able to tell "csv + no series" from "api + no series". Put the new fields on `FactsheetCommon` as optional (or on both arms) and update the `FactsheetApiPayload` doc comment. The builder still skips the series read for composite and CSV-with-NULL-fills, so a CSV payload simply carries `undefined`. Planner decision required. |
| C4 | Greeks one-source: extract `benchmarkSection`'s decision from `MetricsColumn`; the table repeats all five from the rail's joint | UI-SPEC Figure 6: Beta, Correlation, Treynor read the rail's joint; **Alpha (ann) and Information Ratio read what the KPI strip shows** (`shown` joint, including `suppressRelative` / `relativeWithheld`) | UI-SPEC | The rail and the strip use different withhold predicates (see "Shared Patterns / one-source selector"). The selector must take both gates as inputs; anchoring it only in `MetricsColumn` misses the strip. |
| C5 | Rolling correlation: "the existing `rollingBetaWindow` pick" in one place, "do NOT reuse the beta window pick" in another | W fixed at `BENCHMARK_ROLLING_WINDOW_DAYS` (90), no 30-day tier, no `beta.enough` gate; BTC-pinned | UI-SPEC + RESEARCH Pattern 2 final text | Copy the `rollingBetaOverPaired` LOOP, never its caller's window choice. |

---

## File Classification

### A. Library (pure, `src/lib/factsheet/`)

| New/Modified File | Role | Data Flow | Closest Analog (tracked) | Match |
|-------------------|------|-----------|--------------------------|-------|
| `src/lib/factsheet/trade-stats.ts` (new) + `trade-stats.test.ts` | utility (allowlist parser) | transform | `src/lib/factsheet/composite-read-path.ts` `parseMtmSeriesPayload` | exact (role + flow) |
| `src/lib/factsheet/panel-series.ts` (new) + `panel-series.test.ts` | utility (parsers + say-why ladders) | transform | `parseMtmSeriesPayload` for the parse half; logic reference `git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.ts` for the ladders | exact (history is the spec) |
| `src/lib/factsheet/benchmark-joint-state.ts` (new) + test | utility (shared selector) | transform | `src/app/factsheet/[id]/v2/MetricsColumn.tsx` `benchmarkSection` and `src/app/factsheet/[id]/v2/FactsheetView.tsx` `KpiStrip` (the `shown` joint) | role-match (extraction, two sources) |
| `readPanelSeries` (new; in `src/lib/factsheet/composite-read-path.ts` or a sibling file) | service (admin read) | request-response / CRUD read | `readMtmSeries` in `src/lib/factsheet/composite-read-path.ts` | exact |
| `src/lib/factsheet/composite-read-path.ts` (modify: `FactsheetSeriesRead` gains `"panel_series"`) | model (type union) | n/a | itself, `FactsheetSeriesRead` | exact |
| `src/lib/factsheet/fetch-and-build-payload.ts` (modify: embed + one read + cache-key doc comment) | service (builder) | request-response | itself: the `readSingleKeyBasisOpts` call block and the `strategy_analytics ( ... )` embed | exact |
| `src/lib/factsheet/types.ts` (modify: payload fields, `ComparatorBlock.rollingCorr`) | model | n/a | itself: `FactsheetApiPayload`, `ComparatorBlock.rollingBeta` | exact |
| `src/lib/factsheet/comparator-block.ts` (modify: `rollingCorrOverPaired`, `rollingCorr` key) | utility | transform | itself: `rollingBetaOverPaired` | exact |
| `src/lib/factsheet/viewer-aum.ts` (modify: `withViewerAum` strips dollar fields) | middleware (per-viewer strip) | request-response | itself: `withViewerAum` | exact |
| `src/lib/factsheet/align.ts` (modify: VROB-03 day-one one-day rule) | utility | transform | itself: `alignCoveredReturns`, `isPastCoverage` (calendar-walk idiom) | exact |
| `src/lib/factsheet/benchmark-source.ts` (modify: `prevDate` stamp, stale doc) | utility | transform | itself: `pricesToDailyReturns` | exact |

### B. UI (`src/app/factsheet/[id]/v2/`)

| New/Modified File | Role | Data Flow | Closest Analog (tracked) | Match |
|-------------------|------|-----------|--------------------------|-------|
| `TradesAndPositionsPanel.tsx` (new) | component (client, figure groups) | request-response (props from payload) | `AnalyticalPanels.tsx` `StreakDistributionPanel` (figure shell, `@container`) + `DistributionPanels.tsx` `Kpi` (dl cell) + `AnalyticalPanels.tsx` `CalmarByYearPanel` (header + `ScopeNote`); logic reference `git show f4a2ab4ce~1:src/components/strategy-v2/TradeAndPositionPanel.tsx`, `TradeMixSubPanel.tsx` | role-match |
| `ExposureAndGreeksPanel.tsx` (new; includes the greeks table) | component (client) | request-response | `DistributionPanels.tsx` `QuantileBoxPlotPanel` (figure + SVG + Kpi row) + `MetricsColumn.tsx` `BenchmarkMetricsBody` (reason lines) | role-match |
| `StaticSeriesChart.tsx` (new; one component, two uses, name is the planner's) | component (static SVG) | transform (series -> SVG) | `DistributionPanels.tsx` `QuantileBoxPlotPanel` body (ResponsiveChartFrame, tick fitting) | role-match |
| `chart-configs.ts` (modify: `rollingCorr` config + `pinComparator` option) | config | n/a | itself: `rollingBeta` entry | exact |
| `TimeSeriesChart.tsx` (modify: read `pinComparator`) | component | event-driven (hover/zoom) | itself: `useActiveComparator()` use at the `cmp` line | exact |
| `FactsheetView.tsx` (modify: two section ids, predicates, mounts, KPI/strip selector call) | component (composition) | request-response | itself: `advancedSectionList`, `advancedSectionContent`, `FactsheetSections` `factsheet-streak` block | exact |
| `MetricsColumn.tsx` (modify: call the extracted selector) | component | request-response | itself: `benchmarkSection` | exact |
| `page.tsx` (modify: cache key v34 -> next) | config | n/a | itself: the `unstable_cache` keyParts + dated bump comments | exact |

### C. Orphans (UPKP-02, `196-ORPHANS-01` R3/R4)

| File | Change | Analog |
|------|--------|--------|
| `src/components/charts/chart-tokens.ts` (NOT `src/lib/`, per RESEARCH correction 1) | delete 13 exports | the file's own export block (keep `CHART_ACCENT`, `CHART_BORDER`, `CHART_REFERENCE_DASH`, `CHART_TEXT_MUTED`, `CHART_TEXT_SECONDARY`, `CHART_AXIS_TICK`, `CHART_FONT_MONO`, `CHART_POSITIVE`, `CHART_NEGATIVE`, `CHART_TOOLTIP_STYLE`; they keep readers) |
| `src/lib/min-history.ts` | delete `CORRELATION_90D_MIN_DAYS`, `WORST_DRAWDOWNS_MIN_DAYS`; READ `BENCHMARK_ROLLING_WINDOW_DAYS`; fix its JSDoc, which says "Distinct from CORRELATION_90D_MIN_DAYS above" | itself |
| `src/lib/sample-floor.ts` | one comment names `CORRELATION_90D_MIN_DAYS` | itself |
| `src/__tests__/display-sign-single-source.test.ts` | NO import of any token (string fixture `"const t = CHART_NEGATIVE_100;"` only); re-run it, R5 `chart-tokens.ts` census row stays 2 | itself |

### D. Tests

| Test file | New / update | Analog (read unless noted) |
|-----------|--------------|----------------------------|
| `src/lib/factsheet/align.test.ts` | update (VROB-03 day-one arm, RED at HEAD) | itself: `day one with a close before it ...` case |
| `src/lib/factsheet/benchmark-source.test.ts` | update (`prevDate` arm) | itself (named, not read) |
| `src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts` | update (consumer-level day-one arm; overlay arm already exists) | itself: `pairScenarioWithBtc` describe and `btcLevelsFromCloses (D-66)` describe |
| `src/lib/factsheet/comparator-block.coverage.test.ts` | update (overlay-across-missing-day arm, GREEN at HEAD, neuter for PROOF-01) | itself: the `block()` helper and `prices()` / `days()` fixtures |
| `src/lib/factsheet/comparator-block.rolling-corr.test.ts` | new | `comparator-block.coverage.test.ts` harness (there is NO dedicated rolling-beta paired test at HEAD: `rollingBeta` is pinned only indirectly in `comparator-block.d14.test.ts` line ~77 (JSON equality on vs off) and `return-stats.sites-joint.test.ts` T17, which tests `rolling.ts` `rollingBeta`, not `rollingBetaOverPaired`) |
| `src/lib/factsheet/viewer-aum.test.ts` | new | **No unit analog exists at HEAD** (`viewer-aum.ts` has no test file). Closest: `src/app/factsheet/[id]/v2/page.aum-gate.test.tsx` (page-level, stubbed builder). |
| `src/lib/factsheet/composite-read-path.test.ts` (or new `fetch-and-build-payload.panel-series.test.ts`) | update / new | itself: `describe("169 D-41 readCompositeFactsheet — a failed ... read is not an empty composite")` |
| `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx`, `ExposureAndGreeksPanel.test.tsx` | new | `src/app/factsheet/[id]/v2/FactsheetBody.joint-floor.test.tsx` (build a real payload with `buildFactsheetPayload`, mount `FactsheetProvider` + `FactsheetBody`, assert printed cells) |
| `src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx` | update (`ADVANCED_SECTION_IDS` +2, contents-line arm, API-no-metrics mounts / CSV-no-metrics does not) | itself |
| `src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx` | update (`ROLLING_REPEATS_OPEN_ITEM` gains the named greeks set) | itself |
| `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx`, `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx` | update (key string) | themselves |
| `src/app/factsheet/[id]/v2/page.aum-gate.test.tsx` | update (dollar fields stripped for a no-AUM viewer) | itself |
| `src/app/factsheet/[id]/v2/test-fixtures/census-payloads.ts` | extend with NEW variants carrying `tradeStats` / `panelSeries`; do not edit A, B, C | itself (named, not read) |

---

## Pattern Assignments

### `src/lib/factsheet/trade-stats.ts` and `panel-series.ts` (utility, transform)

**Analog:** `src/lib/factsheet/composite-read-path.ts`, `parseMtmSeriesPayload` (lines 49-103). Copy the untrusted-JSONB discipline: type `unknown`, null on a non-object, per-row keep-only-named-finite fields, `console.warn` once on a partial drop, never throw on a malformed row.

**Core pattern** (lines 49-71):
```typescript
export function parseMtmSeriesPayload(raw: unknown): ParsedMtmSeries | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.rows)) return null;

  const dailyReturns: DailyReturn[] = [];
  for (const row of obj.rows) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) continue;
    const { date, return: ret } = row as { date?: unknown; return?: unknown };
    if (typeof date !== "string" || date.length === 0) continue;
    if (typeof ret !== "number" || !Number.isFinite(ret)) continue;
    dailyReturns.push({ date, value: ret });
  }
  if (dailyReturns.length < obj.rows.length) {
    console.warn("[factsheet] parseMtmSeriesPayload — dropped malformed mtm_daily_returns rows", {
      total: obj.rows.length, kept: dailyReturns.length, dropped: obj.rows.length - dailyReturns.length,
    });
  }
```

**`trade-stats.ts` specifics**
- Allowlist: the named keys the panel prints (about 25 of the 31 in `FROZEN_TRADE_METRICS_KEYS`, `src/lib/metrics-parity-helper.ts` line 97). Never `as TradeMetrics`; never pass the blob whole. `realized_pnl_per_trade` must never be an allowed key (audit H-0737, see the comment block in that same list).
- Type reference: `TradeMetrics` and `TradeMixBuckets` in `src/lib/types.ts` (lines 639 and 705). Flags read: `AnalyticsDataQualityFlags.trade_mix_approximation`, `account_balance_unavailable`, `no_linked_api_key`, `csv_source` (lines 544-573).
- Also carry the absence verdict (which say-why rung, or "present") so `withViewerAum` can keep it while removing every dollar value (UI-SPEC "What the stripped payload keeps").

**`panel-series.ts` specifics (logic reference, tracked HEAD analog = the parser above):**
`git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.ts` is "restore as-is" (RESEARCH). Keep: `keepExposurePoints` (string date, finite `gross` and `net`), `keepTurnoverPoints` (string date, finite `value`; a legacy `{date, turnover}` row is NEVER mapped or charted), `exposureWhy`, `turnoverWhy`, `isAbsentOrEmpty`, `hasLegacyTurnoverRow`, the first-match ladders, and the verbatim copy that the UI-SPEC Copywriting table also fixes. Two edits only: (1) its `SeriesWhyInputs.flags: AnalyticsDataQualityFlags` reads `csv_source`; at HEAD pass `payload.ingestSource === "csv"` (or the flag, planner's call; see C3), (2) add a point cap in the parsers (writer-side cap is 10,000, `_EXPOSURE_SERIES_CAP`; RESEARCH Security V5). Restore its test: `git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.test.ts`.

```typescript
// history, panel7-series.ts: the shape to restore
export function keepExposurePoints(raw: unknown): ExposureSeriesPoint[] {
  if (!Array.isArray(raw)) return [];
  const kept: ExposureSeriesPoint[] = [];
  for (const entry of raw) {
    if (isRecord(entry) && typeof entry.date === "string" && isFiniteNumber(entry.gross) && isFiniteNumber(entry.net)) {
      kept.push({ date: entry.date, gross: entry.gross, net: entry.net });
    }
  }
  return kept;
}
```

---

### `readPanelSeries` + `FactsheetSeriesRead` (service, request-response read)

**Analog:** `readMtmSeries`, `src/lib/factsheet/composite-read-path.ts` lines 118-130, and its throw contract.

**Core pattern** (lines 118-130):
```typescript
export async function readMtmSeries(
  admin: SupabaseClient,
  strategyId: string,
): Promise<ParsedMtmSeries | null> {
  const { data, error } = await admin
    .from("strategy_analytics_series")
    .select("payload")
    .eq("strategy_id", strategyId)
    .eq("kind", MTM_DAILY_RETURNS_SERIES_KIND)
    .maybeSingle();
  if (error) throw new CompositeSeriesReadError(error.code || "none", error.message, "mtm_daily_returns");
  return parseMtmSeriesPayload((data as { payload?: unknown } | null)?.payload);
}
```
Differences: `.select("kind, payload")` and `.in("kind", ["exposure_series", "turnover_series"])` (two rows, not `maybeSingle`), then route each row to its parser; read tag `"panel_series"`.

**Type union to extend** (lines 198-203):
```typescript
export type FactsheetSeriesRead =
  | "csv_daily_returns"
  | "mtm_daily_returns"
  | "smoothed_mtm_daily_returns"
  | typeof CASH_SETTLEMENT_SERIES_KIND;
```
**Error class** (lines 213-221): `CompositeSeriesReadError(code, postgrestMessage?, read)`; `.message` names the read, never the strategy id.

**Call site / error handling:** `fetchAndBuildPayload`'s `resolveFactsheetInputs`, the `readSingleKeyBasisOpts` block (about lines 636-695): the throw is caught by class and answered through `seriesReadError(id, caller, err)`:
```typescript
    } catch (err) {
      if (!(err instanceof CompositeSeriesReadError)) throw err;
      return seriesReadError(id, caller, err);
    }
```
Wrap the new read the same way so a failed read is never cached as "absent" (UI-SPEC: "a failed read is not an absence"; RESEARCH A6 / Open Question 5 left throw vs flag to the planner; the UI-SPEC's error line `series-read-error` implies the payload may need to carry a read-failed marker if the planner chooses degrade over throw).

**Embed change:** add `trade_metrics` to the `strategy_analytics ( daily_returns, returns_series, ... )` select list at `fetch-and-build-payload.ts` lines 324-329 (backtick template). Observe the existing `figure_defs_version:metrics_json->...` alias style if a JSON sub-key is needed. Skip the series read when the strategy is composite (`isComposite`) or CSV, as the existing `if (!isComposite) { ... }` guard does.

**Visibility:** the read rides the same service-role `supabase` handle behind the injected `StrategyVisibility` predicate (comment at the `singleKeyOpts` block: "Same service-role handle, behind the same visibility gate"). Do not add a read to `src/app/factsheet-share/[token]/page.tsx` (its header contract: "NEVER read an arbitrary id").

---

### `src/lib/factsheet/comparator-block.ts` (utility, transform): `rollingCorrOverPaired`

**Analog:** the same file, `rollingBetaOverPaired` (lines 312-334), wired at the return object (`rollingBeta: rollingBetaOverPaired(stratReturns, aligned, rollBetaWindowDays),` line 257). `noneComparatorBlock` (line 351) and `unavailableComparatorBlock` hand-built blocks must still compile, so the new key is optional on `ComparatorBlock` (`src/lib/factsheet/types.ts`, beside `rollingBeta` at line 243).

**Core pattern to copy** (lines 312-334):
```typescript
function rollingBetaOverPaired(
  stratReturns: readonly number[],
  aligned: CoveredAlignment,
  window: number,
): Array<number | null> {
  const n = Math.min(stratReturns.length, aligned.returns.length);
  const out: Array<number | null> = new Array(n).fill(null);
  for (let i = window - 1; i < n; i++) {
    if (!aligned.paired[i] || aligned.returns[i] == null) continue;
    const ws: number[] = [];
    const wb: number[] = [];
    for (let k = i - window + 1; k <= i; k++) {
      const b = aligned.returns[k];
      if (aligned.paired[k] && b != null) {
        ws.push(stratReturns[k]);
        wb.push(b);
      }
    }
    if (ws.length < 2) continue;
    out[i] = rollingBeta(ws, wb, ws.length)[ws.length - 1];
  }
  return out;
}
```
Replace the statistic with `pearson(ws, wb)` from `src/lib/return-stats.ts` (line 129, returns `number | null`; null when either leg is flat or fewer than 2 points, which is the "null, never 0" rule). Window argument: `BENCHMARK_ROLLING_WINDOW_DAYS` (C5): no `pickRollingWindow`, no 30-day tier. Compute for the BTC block only (RESEARCH: avoids five arrays per payload). Add a one-line pin test that `BENCHMARK_ROLLING_WINDOW_DAYS === ROLL_WINDOW_90D` (`src/lib/factsheet/rolling.ts`).

Imports to add at the top (existing line 5 imports `rollingBeta` from `./rolling`): `import { pearson } from "@/lib/return-stats";`

**Test harness to copy:** `src/lib/factsheet/comparator-block.coverage.test.ts` lines 1-33 (`addDays`, `days`, `prices`, `block()` builds `alignCoveredReturns` then `buildComparatorBlock("BTC-USD", "BTC", a, STRAT, cumEq(STRAT), DATES, 0.2, 30, 60, 365, 365)`).

---

### `src/lib/factsheet/align.ts` and `benchmark-source.ts` (VROB-03, utility, transform)

**Which consumers change (honest classification):** only `benchmark-source.ts` (additive stamp) and `align.ts` (day-one rule) are edited, plus doc comments. `scenario-benchmark.ts` (`pairScenarioWithBtc`), `AlphaBetaDecomposition.tsx`, `comparator-block.ts`, `build-payload.ts`, `native-to-usd.ts` INHERIT the fix and get test arms only. `native-to-usd.ts` loops `k >= 1` only and drops day 0 by design. `src/app/api/benchmark/btc/prices/route.ts` and `benchmark-read.ts` are listed by grep for these names and are not consumers of the day-one rule (named, not read).

**`benchmark-source.ts` pattern** (interface at lines 198-201, bridge at `pricesToDailyReturns` lines 227-247):
```typescript
export interface BenchmarkReturnPoint {
  date: string;
  value: number;
}
// ...
    const value = cur.close / prev.close - 1;
    if (!Number.isFinite(value)) continue;
    out.push({ date: cur.date, value });
```
Change: add `prevDate: string` to the interface and `out.push({ date: cur.date, value, prevDate: prev.date })`. The bridge's behaviour is unchanged. `BenchmarkReturnPoint` has no consumer outside this file (grep: only `benchmark-source.ts` names it), so the required field breaks nothing at compile time. Update the two "Known limit" JSDoc paragraphs (file header near line 56 and the `pricesToDailyReturns` doc) in the same commit.

**`align.ts` pattern** (the day-one block, lines 202-207, and the calendar-walk idiom to reuse, lines 74-77 of `isPastCoverage`):
```typescript
  // Index 0: the benchmark's own return dated the first strategy date.
  const p0 = lastAtOrBefore(pointDates, dates[0]);
  if (p0 >= 0 && pointDates[p0] === dates[0]) {
    returns[0] = points[p0].value;
    paired[0] = true;
  }
```
```typescript
  const to = utcDay(lastDate);
  for (let day = utcDay(through) + 1; day <= to; day++) {
    if (calendar[weekdayOfDay(day)]) return true;
  }
```
Add a private `isOneDayMove(p: { date; prevDate }, calendar)` in this file (it owns `utcDay`, `weekdayOfDay`, `COMPARATOR_CALENDARS`) that walks the days strictly between `prevDate` and `date` and returns false when any calendar day sits between; call it as an extra `&&` on the day-one condition (RESEARCH Pattern 4 has the exact code). It must use the benchmark's OWN calendar (SPX Friday to Monday is one day for SPX). Update the `alignCoveredReturns` JSDoc ("index 0 is the point dated exactly the first strategy date") and the `pairScenarioWithBtc` header claim in `src/app/(dashboard)/allocations/lib/scenario-benchmark.ts`.

**Tests to copy from:**
- `src/lib/factsheet/align.test.ts` lines 30-42, the existing day-one case (same shape, add the 2023-12-30 / 2024-01-01 bridged variant from RESEARCH "VROB-03 metrics test"):
```typescript
  it("day one with a close before it is the benchmark's own return for that date, paired (D-64, 166.4 D-05)", () => {
    const a = alignCoveredReturns(
      [ { date: "2023-12-31", close: 40 }, { date: "2024-01-01", close: 50 } ],
      [], ["2024-01-01"], CALENDAR_7D,
    );
    expect(a.returns[0]).toBeCloseTo(0.25, 12);
    expect(a.paired).toEqual([true]);
  });
```
- `src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts` lines 110-129 (the `closes({...})` helper, `pairScenarioWithBtc(portfolio, { prices: btc, dropped: [] })`, expected value written from the price-ratio definition, "never from the function under test"). The header of that describe (lines ~100-107) states that rule; keep it. Fixture helper: `src/app/(dashboard)/allocations/lib/btc-closes.test-utils.ts`.
- Overlay arm: copy the `block()` setup of `comparator-block.coverage.test.ts` and assert `blk.cumulative![last]` equals the close ratio (RESEARCH "VROB-03 overlay test"). GREEN at HEAD by construction, so PROOF-01 needs the neutered copy named in RESEARCH ("add `if (!closeSet.has(prev)) continue;` before `returns[k] = value`"). Existing second overlay pin: `describe("btcLevelsFromCloses (D-66)...")` in the pairing test file.

---

### `src/lib/factsheet/viewer-aum.ts` (middleware, request-response)

**Analog:** itself, `withViewerAum` (lines 43-48). Extend `strip` to also remove the dollar fields (gross volume, mean trade size, dollar turnover, expectancy, and the exposure points) from BOTH the native payload and `usdView.payload`:
```typescript
export function withViewerAum(payload: FactsheetPayload, showAum: boolean): FactsheetPayload {
  if (showAum) return payload;
  const strip = (p: FactsheetPayload): FactsheetPayload => ({ ...p, aum: null, maxCapacity: null });
  if (!payload.usdView) return strip(payload);
  return { ...strip(payload), usdView: { ...payload.usdView, payload: strip(payload.usdView.payload) } };
}
```
Rules (UI-SPEC "Figure Gates"): per-request COPY, never mutate the cached object; keep the absence verdict, remove every point/value/dollar digit; ratios, counts and percent-of-NAV turnover stay. Applied already on every route: `src/app/factsheet/[id]/v2/page.tsx` (`payload={withViewerAum(payloadForView, showAum)}`, near line 1220) and `src/app/factsheet-share/[token]/page.tsx` (`withViewerAum(payload, false)`), so no route edit is needed.
**Test:** no unit file exists (`viewer-aum.test.ts` is new); behavioural analog is `src/app/factsheet/[id]/v2/page.aum-gate.test.tsx` (its header lines 1-14 explain "two viewers on the SAME cached payload object get different answers, and the object still carries its `aum` afterwards"; copy that last case for the new fields).

---

### `TradesAndPositionsPanel.tsx` (component, request-response)

**Primary analog (shell + grid):** `src/app/factsheet/[id]/v2/AnalyticalPanels.tsx` `StreakDistributionPanel` (lines 38-70):
```tsx
    <figure
      className="@container flex flex-col gap-2"
      style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${VB_H_DESKTOP + 80}px` }}
    >
      <header>
        <h3 className="text-sm font-semibold uppercase tracking-wider text-text-primary">
          Consecutive-Day Streak Distribution
        </h3>
        <p className="text-micro text-text-muted"> ... </p>
      </header>
      <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-4 mt-2"> ... </div>
    </figure>
```
Reading state: `const payload = usePayload(); const view = useBasisSeriesView(payload);` (line 40) and `const selected = useWindowedView(payload).scope.kind === "selected";` (CalmarByYearPanel, `AnalyticalPanels.tsx`).

**Full-history note idiom (lines 276-286, and the header at CalmarByYearPanel):**
```tsx
export const FULL_HISTORY_NOTE = "Full history";
export function ScopeNote({ text }: { text: string }) { /* font-mono text-fixed-9 uppercase tracking-[0.18em] text-text-muted */ }
// header:
{selected ? (
  <div className="flex items-baseline gap-2">
    <h3 className="text-small font-semibold uppercase tracking-wider text-text-primary">...</h3>
    <ScopeNote text={FULL_HISTORY_NOTE} />
  </div>
) : ( <h3 ...>...</h3> )}
```
(Trades and the two static charts say "Full history" while a range is selected; the greeks table and rolling correlation do NOT, they follow the range.)

**Leverage note:** `BaseLeverageNote` (`basis-context.tsx` lines 855-872): `<BaseLeverageNote payload={payload} label="Trade figures shown at base 1× leverage" />`; imported as at `BatchDPanels.tsx` line 5 (`import { useBasisOrCash, useBasisSeriesView, BaseLeverageNote } from "./basis-context";`). Used the same way at `BatchDPanels.tsx` line 203.

**Metric cell shape (UI-SPEC "Typography"):** a `<dl>` row `flex items-baseline justify-between gap-3 py-1 border-b border-border/30 last:border-0`, value `text-small font-semibold font-mono tabular-nums`; the Quantile `Kpi` (`DistributionPanels.tsx` lines 409-421) is the nearest existing cell, but it uses `<p>` not `<dl>` and an inline accent colour; do not copy its tone logic (UI-SPEC: no tone on these values).

**Formatters (C1):** `intl`, `pct`, `ratio`, `signed` from `src/app/factsheet/[id]/v2/format.ts` (lines 54-77), `formatUsd` / `formatUsdSigned` from `src/lib/dollar-validation.ts` (lines 53 and 96). `formatFixedSigned` / `signTone` from `src/lib/factsheet/display-sign.ts` (lines 42, 68) for anything signed; never a raw `> 0` for a glyph or tone, never `.toFixed(` (display-sign gate R1-R8).

**Logic reference (history, NOT a tracked analog):** `git show f4a2ab4ce~1:src/components/strategy-v2/TradeAndPositionPanel.tsx` for the field-to-label mapping and the two volume flags; `TradeMixSubPanel.tsx` for the 2-vs-4-bucket detection (`has4Bucket = !!(buckets?.long_maker || ...)`), share = count / total of rendered buckets, total 0 -> say-why. Drop its `PartialDataBanner`, `MetricCell`, hook and hex-token fills (UI-SPEC maps Long to `var(--color-accent)`, Short to `var(--color-text-muted)`).

**Gate map (do not invent a record gate):** per RESEARCH "Gate map" the Trades panel has no annualized figure; its arms are no-trades, AUM and source. "Trade win rate" / "Trade profit factor" labels are fixed by the UI-SPEC so the census counter sees no repeat.

---

### `ExposureAndGreeksPanel.tsx` (component, request-response)

**Analog (figure + SVG on `ResponsiveChartFrame` + Kpi row):** `src/app/factsheet/[id]/v2/DistributionPanels.tsx` `QuantileBoxPlotPanel` (lines 264-405). Copy:
- degenerate-state shell: when the data is unusable, keep the `<figure>` + `<header>` and replace the body with one line (lines 270-290), the same idiom the UI-SPEC wants for every say-why ("header kept");
- mobile/desktop viewBox via `useBreakpoint() === "mobile"` (line 268) with `VB_H = isMobile ? 200 : 130` style constants (UI-SPEC: 880 x 200 desktop, 880 x 280 mobile for the static charts);
- `fitTickLabel` for edge labels; ticks drawn as `<line>` + `<text fontFamily="var(--font-mono)" fill="var(--color-text-muted)">`.

**Greeks table values and reasons: the one-source selector (see "Shared Patterns").** Cell grid: `<dl className="grid grid-cols-3 @md:grid-cols-5 gap-3">` with `Term` labels (`src/components/ui/Term`; keys `alpha`, `beta`, `correlation`, `information_ratio`, `treynor`, as `BenchmarkMetricsBody` uses them).

**Withheld note on a whole-record withhold:** reuse `PanelWithheldNote` (`MetricsColumn.tsx` line 235, exported) and `headlineCoverageNote(payload.dataQuality, basis, "panel")` (line 145, exported). `AnalyticalPanels.tsx` cannot import `MetricsColumn` (cycle, per its comment at `CalmarByYearPanel`: the note arrives as `withheldBody`), so `ExposureAndGreeksPanel.tsx` is a NEW file that may import `MetricsColumn` exports directly, but check it does not create the same cycle (`MetricsColumn` does not import it).

**Rolling correlation figure:** rendered through `TimeSeriesChart` with the new `rollingCorr` config (below); the short-history and other say-why lines are plain `<p className="text-micro text-text-muted">` under the figure header, never `NotEnoughDataPanel`. History ladder to rewrite against the factsheet's states: `git show f4a2ab4ce~1:src/lib/benchmark-why.ts`, `btcCorrelationWhy` (first-match: native unit via `nativeUnitReason`, benchmark unavailable, short history `BENCHMARK_ROLLING_WINDOW_DAYS + 1`, generic). Do NOT copy `greeksReason` (superseded by the selector; its "flat line" sentence is false in the USD view).

---

### Static series chart (component, transform: series -> SVG)

**Analog:** `QuantileBoxPlotPanel` body above (`ResponsiveChartFrame` from `@/components/ResponsiveChartFrame`; `useBreakpoint` from `@/hooks/useBreakpoint`; tick helpers from `@/lib/chart-ticks`: `niceStepValues` (line 68), `estLabelWidth` (122), `fitXTickValues` (150), `fitTickLabel` (191), `fitBaselineY` (221)). Other real users of `fitXTickValues` / `niceStepValues` to read before writing: `TimeSeriesChart.tsx`, `SignaturePanels.tsx`, `CrossSignaturePanels.tsx` (the Cross signature chart, `CrossSignaturePanels.tsx` lines ~260-406, is the closest multi-line SVG on its own date axis; named, not read).

```tsx
// DistributionPanels.tsx QuantileBoxPlotPanel, the frame and tick idiom to copy
<ResponsiveChartFrame width={VB_W} height={VB_H} role="img" aria-label="...">
  <line x1={PAD.left} y1={cy} x2={PAD.left + plotW} y2={cy} stroke="var(--color-text-muted)" strokeOpacity={0.3} strokeWidth={1} />
  ...
  <text x={X(t.value)} y={VB_H - PAD.bottom + 16} textAnchor="middle" fontSize={axisTickFont}
        fontFamily="var(--font-mono)" fill="var(--color-text-muted)">{t.label}</text>
</ResponsiveChartFrame>
```
Colours only as `var(--color-*)` (UI-SPEC: Net = accent solid, Gross = `--color-text-secondary` dashed `6 3`). Static: no hover, no focus, not in the tab order. Time-proportional x axis (UI-SPEC): x = (utcDay(date) - first) / span, never the index. Month labels via `formatMonth` from `@/lib/utils`. Draw rule: 2 or more valid points (the history guards), else the block's say-why line.

---

### `chart-configs.ts` + `TimeSeriesChart.tsx` (config + component)

**Analog:** `chart-configs.ts` `rollingBeta` entry (lines 262-275):
```typescript
  {
    key: "rollingBeta",
    title: "Rolling β (90d) vs Comparator",
    subtitle: "rolling regression β of strategy on comparator · first 90d are warmup",
    valueFormat: "ratio", scalable: false, defaultScale: "linear",
    baseline: 0, warmup: 90, height: 200,
    stratField: null,
    comparatorField: "rollingBeta",
    comparatorAsPrimary: true,
    comparatorAsPrimaryPrefix: "Rolling β vs ",
  },
```
`ComparatorSeriesKey` (line ~28) restricts `comparatorField` to numeric-array keys; with `rollingCorr` optional it already qualifies (the `-?` / `Exclude<..., undefined>` trick at line 30 exists for exactly that, plan 24 D-14).

**Two wiring traps (RESEARCH Pattern 2, Anti-patterns):**
1. `TimeSeriesChart.tsx` reads `const { key: cmpKey } = useActiveComparator(); const cmp = view.comparators[cmpKey];` (lines 111-112). A BTC-pinned chart needs one additive `ChartConfig` option (e.g. `pinComparator?: "btc"`) read at that line.
2. `PerformanceCharts` (`FactsheetView.tsx`) maps `CHART_CONFIGS`; a `rollingCorr` entry there would also draw inside Performance. Keep it out of that map (a separate exported const rendered only by the panel). Note `PerformanceCharts` has its own `rollingBeta` handling (`.filter(cfg => !(cfg.key === "rollingBeta" && !beta.enough))`, line ~1172, and the title/warmup rewrite at ~1191); the new chart must not inherit it (C5).

---

### `FactsheetView.tsx` (component, request-response): sections, predicates, mounts

**Analog:** itself. Four edit sites, all by symbol:

1. `AdvancedSectionId` union (line 696) and `ALL_SECTIONS_PRESENT` (line 706): add `"factsheet-trades"` and `"factsheet-exposure"`. In `ALL_SECTIONS_PRESENT` set both to **`false`** (UI-SPEC: the full layout / allocator mounts carry neither); this is the one place where "every section present" is not literally true, so also fix the comment "Every section present: the full layout, which never hides a section".
2. `advancedSectionList` (line 685): append, after Streaks, `{ id: "factsheet-trades", title: "Trades & positions" }`, `{ id: "factsheet-exposure", title: "Exposure & benchmark greeks" }` (contents line order in UI-SPEC; `AdvancedDisclosure` appends "Detailed metrics" itself).
3. `advancedSectionContent` (line 740), the predicate shape to copy:
```typescript
    "factsheet-streak": view.streaks.totalWins + view.streaks.totalLosses > 0,
```
   New keys (UI-SPEC "Mount predicates"; CONTEXT founder deviation): trades = `payload.ingestSource === "api" || tradeStats reports >= 1 position`; exposure = `view.dates.length > 0`. The function takes `(view, showSignatures)`; `ingestSource` and `tradeStats` live on the payload, so the planner must pass what the new predicates need (the function already receives the basis `view`, which spreads the payload; confirm `tradeStats` survives `useBasisSeriesView`, or read it off `payload`). `scenarioMode` is already a `DocumentAdvanced` prop: in scenario mode both keys are false.
4. `FactsheetSections` (line 820): add two `CollapsibleSection` blocks after the `factsheet-streak` block (lines 912-922), same shape:
```tsx
      {present["factsheet-streak"] && (
        <CollapsibleSection
          id="factsheet-streak"
          title="Streaks"
          storageKey={`factsheet-collapse:${payload.strategyId}:streak`}
          defaultOpen
          onToggle={trackSectionToggle("factsheet-streak")}
        >
          <StreakDistributionPanel />
        </CollapsibleSection>
      )}
```
   Storage keys per UI-SPEC: `...:trades`, `...:exposure`. Do NOT wrap in `LazyMount` (UI-SPEC; the Returns Signatures block does, `LazyMount minHeight={500}`, and is the counter-example). Mount order per CONTEXT: after Streaks (UI-SPEC) and before the Detailed metrics rail (the rail is a sibling, not inside `FactsheetSections`). `DocumentAdvanced` (line 761) needs no structural change: it builds `sections` from `present`.

**KPI strip Alpha/IR source (for C4):** `KpiStrip` (line 2151), lines ~2281-2322:
```typescript
  const suppressRelative =
    (basis === "mark_to_market" && !mtmBundlePresent) ||
    (basis === "smoothed_mtm" && !smoothedBundlePresent);
  const relativeWithheld = (!selected || rangeWithheld) && !leverageApplied && isHeadlineWithheld(payload.dataQuality, basis);
  ...
    const shown = suppressRelative || relativeWithheld ? null : j;
    items.push({ label: `α vs ${cn}`, value: shown ? formatSignedPercent(shown.alpha, 1) : "—", ... });
    items.push({ label: `IR vs ${cn}`, value: shown ? formatRatio(shown.info_ratio, 2) : "—", ... });
```

---

### `MetricsColumn.tsx` + `benchmark-joint-state.ts` (the one-source selector)

**Analog:** `MetricsColumn.tsx` `benchmarkSection` (lines 568-632), the four-state decision, and `jointAnnualizationNote` (line 1031) / `BenchmarkMetricsBody` (line 1041). The states, in rail order:

```typescript
if (payload.returnsUnit && cmpKey === "none") {          // native unit
  withheldReason = payload.convertedFrom != null
    ? `Not measurable: ${benchmarkWithheldReason(payload.returnsUnit, payload.convertedFrom)}, so they carry the ${payload.convertedFrom} price by construction.`
    : `Not measurable: ${benchmarkWithheldReason(payload.returnsUnit)}. A BTC benchmark measured in ${payload.returnsUnit} is a flat line.`;
}
if (jointCmp.joint) {                                     // computed
  joint = wholeRecordWithheld ? null : jointCmp.joint;
  withheldReason = jointCmp.flatLeg && !wholeRecordWithheld ? flatLegReason(selected ? "range" : "record") : undefined;
  annualizationNote = wholeRecordWithheld ? undefined : jointAnnualizationNote(jointCmp.jointAnnualization, figureRec);
}
if (jointCmp.jointWithheld && bn != null) {               // below the paired floor
  withheldReason = pairedFloorReason(bn, jointCmp.jointWithheld.paired, selected ? "range" : "record", jointCmp.jointWithheld.floor, benchThrough);
}
```
Row formatters on the rail (lines 1076-1080): Beta/Correlation/Treynor are `ratio(...)` from `format.ts`; alpha is `pctSigned(j.alpha, 2)` on the rail but the strip prints `formatSignedPercent(shown.alpha, 1)` and `formatRatio(shown.info_ratio, 2)`; UI-SPEC Figure 6 fixes the table to the SURFACE each cell mirrors (alpha/IR as the strip, beta/corr/Treynor as the rail), "so one figure never shows at two precisions on the page".

**Gate inputs the selector must take (they differ between rail and strip):**
- rail: `wholeRecordWithheld = fullHistoryWithheld && (!selected || isRangeWithheld(payload.dataQuality, railBasis))` (`MetricsColumn.tsx` line 410; `useFullHistoryWithheld` line 138, `isRangeWithheld` line 126, both exported);
- strip: `relativeWithheld` and `suppressRelative` (above), which also carry `!leverageApplied` and the MTM / smoothed bundle-present flags.
Extraction is two functions or one with both gates; the panel then renders printed text and the test (below) pins table == rail for three cells and table == strip for two cells. Constants and helpers to import from `@/lib/factsheet/joint` (`flatLegReason`, `pairedFloorReason`, `MIN_PAIRED_OBSERVATIONS`), `@/lib/factsheet/returns-unit` (`benchmarkWithheldReason`, `nativeUnitReason`), `@/lib/figure-gate` (`widenedWithheldReason`, `widenedShortNote` used by `jointAnnualizationNote`). `jointAnnualizationNote` is a module-private function in `MetricsColumn.tsx` (line 1031, not exported): moving or exporting it is part of the extraction.

**Test analog for the pin:** `FactsheetBody.joint-floor.test.tsx` (build a real payload with `buildFactsheetPayload`, mount, read printed cells with a `cellValue(label)` helper that walks `data-testid="factsheet-kpi-label"`). The deleted `v2-joint.parity.test.ts` (history) pinned `computeV2Joint` equal to `comparators.btc.joint`; this is its replacement.

---

### `page.tsx` cache key bump (config)

**Analog:** itself, the keyParts line (line 353) and its dated-comment convention:
```typescript
    // Bumped v33→v34 (Phase 261 UNITSWITCHEDGES, 2026-12-01): the payload's unitSegments gains the required estimatedDays; a cached entry lacks it, so for the 1 h TTL drain ...
    ["factsheet-v2-payload-v34", id, computedAt, tradesFetchedAt ?? "none", provenanceKey, computationStatus],
```
Add `// Bumped v34→v35 (Phase 283 FACTSHEETPANELS, <date>): the payload gains tradeStats / panelSeries / rollingCorr; a cached entry lacks them, so for the 1 h TTL drain ...`. **Five pin sites** to move in the same commit (RESEARCH Pitfall 3): `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx` (lines 330, 400, 421, 524), `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx` line 156 (`EXPECTED_KEY_PREFIX`), and the keyParts doc comment in `src/lib/factsheet/fetch-and-build-payload.ts` (line ~760). Other v1.24 phases may bump the same key: re-pick the number from `origin/main` before the single CI run (ship rule).

---

### Orphans (config)

`src/components/charts/chart-tokens.ts`: delete exactly `CHART_SURFACE`, `CHART_TRACK`, `CHART_NEUTRAL`, `CHART_POSITIVE_100/300/700/800`, `CHART_NEGATIVE_100/300/700/800`, `CHART_TEXT_ON_LIGHT_POSITIVE`, `CHART_TEXT_ON_LIGHT_NEGATIVE`, plus the comment blocks that only described them (the "Diverging heatmap ramp" JSDoc and the `CHART_TRACK` "lightweight-charts grid lines" comment). Keep `CHART_POSITIVE` and `CHART_NEGATIVE` (the R5 census in `display-sign-single-source.test.ts` matches `\bCHART_NEGATIVE\b` plus `#DC2626` and pins count 2 for this file).
`src/lib/min-history.ts`: remove the two constants and rewrite the `BENCHMARK_ROLLING_WINDOW_DAYS` JSDoc ("Distinct from CORRELATION_90D_MIN_DAYS above (a different, stricter floor)"). Verify with `npx knip --include files,exports --reporter compact` (RESEARCH Orphans) and `grep -rn` for each name.

---

## Shared Patterns

### Display-sign gate (R1-R8), applies to EVERY new `.tsx`/`.ts` under `src/`
**Source:** `src/__tests__/display-sign-single-source.test.ts` (scans all of `src` per file); helpers `formatFixedSigned`, `signTone`, `formatSignedPercent`, `formatRatio`, `formatUnsignedPercent` in `src/lib/factsheet/display-sign.ts` (lines 42-133).
New files start at count 0: no raw `v > 0` choosing a glyph/tone, no `.toFixed(`, no valueless `negative` prop. UI-SPEC adds: no semantic tone on any value in these panels, so `signTone` is for the glyph only.

### Reading state in a factsheet panel
**Source:** `AnalyticalPanels.tsx` lines 38-41 and `CalmarByYearPanel`:
```typescript
const payload = usePayload();
const view = useBasisSeriesView(payload);
const selected = useWindowedView(payload).scope.kind === "selected";
```
Active comparator: `const { key: cmpKey } = useActiveComparator();` (`factsheet-context.tsx` line 542), then `view.comparators[cmpKey]`.

### Fail-loud on a failed read; allowlist on untrusted JSONB
**Source:** `readMtmSeries` / `parseMtmSeriesPayload` (above). A failed read is `CompositeSeriesReadError`, never an absence; a malformed row is dropped with one warn, never a crash.

### Say-why line
**Source:** UI-SPEC Copywriting table (verbatim strings; ladders restored from `panel7-series.ts` and rewritten from `benchmark-why.ts`). Every line `text-micro text-text-muted`, figure header kept, plain `<p>`, stable test ids from UI-SPEC "Census and Test Hooks" (`trades-say-why`, `trade-mix-say-why`, `exposure-say-why`, `turnover-say-why`, `correlation-say-why`, `greeks-reason`, `greeks-annualization-note`, `greeks-no-comparator`, `dollar-gate-line`, `series-read-error`).

### Census and warnings
**Source:** `FactsheetBody.census.test.tsx`, `ROLLING_REPEATS_OPEN_ITEM` (line 466) and the open arm (lines 495-508):
```typescript
const ROLLING_REPEATS_OPEN_ITEM: Record<string, string[]> = {
  A: ["sharpe", "sortino", "volatility"],
  B: ["sharpe", "sortino"],
  C: ["sharpe", "sortino"],
};
...
    expect(c.repeatedMetrics).toEqual(ROLLING_REPEATS_OPEN_ITEM[name]);
```
Add a named, commented `GREEKS_TABLE_REPEATS` (alpha, beta, correlation, information ratio, treynor; 196 D-13 and 283), keep the arm two-sided. The counter is `scripts/factsheet-census/count.ts` (named, not read). Small-sample warnings must stay <= 1 open; the new panels print none of that family. Heading order h2 -> h3 -> h4 (axe `heading-order`, same test file).

### Component-test harness (record-gate arm, unit arm, mount-in-Advanced arm)
**Source:** `FactsheetBody.advanced.test.tsx` lines 1-100: `localStorage` stub installed PER TEST in `beforeEach` (`vitest.config.ts` has `unstubGlobals: true`), `mountView(payload)`, `openAdvanced(container)` clicking `details#factsheet-advanced > summary`, `ADVANCED_SECTION_IDS` (add `factsheet-trades`, `factsheet-exposure`), `censusPayloadA()` from `test-fixtures/census-payloads.ts`. Build-your-own-payload harness: `FactsheetBody.joint-floor.test.tsx` lines 1-80 (`buildFactsheetPayload(STRATEGY, rows, { benchmarkPrices: opt })`, `FactsheetProvider payload persist={false}` + `FactsheetBody hideHeader hideFooter`).
The existing "shows no chart outside the equity pair while Advanced is closed" arm is the PROOF-01 neuter target for mount-on-open (RESEARCH PROOF-01 table).

### PROOF-01 (every gate)
**Source:** RESEARCH "PROOF-01 neuter plan" table (edit, command, expected RED arm); CLAUDE.md / MEMORY rule: byte backup, `cp` back, `cmp`, never `git checkout/restore/stash`. Record edit, command, RED line, `cmp` result and GREEN line verbatim in each plan SUMMARY.

### TODOS and CHANGELOG at ship
CLAUDE.md rule (b): delete `196-V2-PANELS-REVIVAL-01` and `[169.2-BTC-GAP-RETURN-STAMP]`, edit `196-ORPHANS-01` to drop R3/R4, name all three in the CHANGELOG entry (same commit as the VERSION bump), and name Phase 286 WRITERS (founder ruling). A ship branch must change nothing under `.planning`.

---

## No Analog Found / Partial

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `src/lib/factsheet/viewer-aum.test.ts` | test | unit | `viewer-aum.ts` has no test file at HEAD. Use `page.aum-gate.test.tsx` as the behavioural model and write the unit arms (native payload and `usdView.payload` both stripped; cached object not mutated; `showAum` true returns the same reference). |
| `comparator-block.rolling-corr.test.ts` | test | unit | No dedicated test for `rollingBetaOverPaired` exists; only indirect pins (`comparator-block.d14.test.ts` ~line 77, `return-stats.sites-joint.test.ts` T17 for `rolling.ts`). Build from the `comparator-block.coverage.test.ts` harness. |
| Static series chart on position-snapshot dates | component | transform | No existing factsheet chart draws a series on a non-return calendar with a time-proportional axis. `QuantileBoxPlotPanel` supplies the frame and tick idiom; the date-proportional x scale and month ticks are new (UI-SPEC "Static series chart"). |
| `benchmark-joint-state.ts` | utility | transform | An extraction, not an existing file: its two sources (`MetricsColumn.benchmarkSection`, `KpiStrip`'s `shown`) have DIFFERENT withhold predicates (C4), so there is no single existing function to copy; the planner designs the signature. |

## Named but not read (fail-loud coverage)

`src/lib/factsheet/benchmark-source.test.ts`, `src/app/factsheet/[id]/v2/test-fixtures/census-payloads.ts`, `scripts/factsheet-census/count.ts`, `src/app/factsheet/[id]/v2/CrossSignaturePanels.tsx` (chart idiom), `src/app/factsheet/[id]/v2/SignaturePanels.tsx`, `src/app/factsheet/[id]/v2/MetricsColumn.withheld-panels.test.tsx` (a second component-test model for panel withhold states), `src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx`, `src/lib/factsheet/native-to-usd.ts`, `src/app/api/factsheet/[id]/pdf/route.ts` (RESEARCH and the HEAD commit `da6780a8a` record how the PDF renders; the planner records the anonymous-renderer fact per CONTEXT). The first, second, fourth and sixth were confirmed tracked; the rest were found by grep of `src/`. Run `git ls-files` on any of them before anchoring a plan to it.

## Metadata

**Analog search scope:** `src/lib/factsheet/`, `src/app/factsheet/[id]/v2/`, `src/app/(dashboard)/allocations/lib/`, `src/components/charts/`, `src/lib/` (`figure-gate.ts`, `min-history.ts`, `dollar-validation.ts`, `return-stats.ts`, `chart-ticks.ts`), and git history `f4a2ab4ce~1` for the deleted panels.
**Tracked check:** every source and test path named above was confirmed tracked by `git ls-files` (47 paths in two batches, 0 missing), except `src/app/api/factsheet/[id]/pdf/route.ts`, `src/app/api/benchmark/btc/prices/route.ts`, `src/lib/factsheet/benchmark-read.ts`, `src/lib/factsheet/native-to-usd.ts`, `src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx`, `src/app/factsheet/[id]/v2/SignaturePanels.tsx` and `src/lib/factsheet/build-payload.ts`, which were found by grep of tracked `src/` and not separately listed.
**Files scanned:** about 40 read in whole or by range.
**Pattern extraction date:** 2026-12-09
