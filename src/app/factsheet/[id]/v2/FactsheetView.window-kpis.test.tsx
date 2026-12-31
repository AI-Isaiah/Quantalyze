import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, act, screen, within } from "@testing-library/react";

// Count deriveSeriesBundle calls AS IMPORTED BY basis-context.tsx: a passthrough
// over the real implementation, so every figure is genuinely computed.
vi.mock("@/lib/factsheet/build-payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/factsheet/build-payload")>();
  return { ...actual, deriveSeriesBundle: vi.fn(actual.deriveSeriesBundle) };
});

import { buildFactsheetPayload, deriveSeriesBundle } from "@/lib/factsheet/build-payload";
import type { BenchmarkPricesOpt } from "@/lib/factsheet/build-payload";
import { compute } from "@/lib/factsheet/compute";
import { MIN_PAIRED_OBSERVATIONS, pairedFloorReason } from "@/lib/factsheet/joint";
import { shortTrackNote, coveredDays, widenedShortNote, widenedWithheldReason, withheldReason } from "@/lib/figure-gate";
import type { DailyPrice, DailyReturn, FactsheetPayload } from "@/lib/factsheet/types";
import { buildScenarioFactsheetPayload } from "@/app/(dashboard)/allocations/widgets/performance/scenario-factsheet-payload";
import { FactsheetProvider, useXRange } from "./factsheet-context";
import { FactsheetBody } from "./FactsheetView";
import { headlineCoverageNote, isoToMonthDay, windowCoverageNote } from "./MetricsColumn";
import { useWindowedView, type WindowedView } from "./basis-context";
import { pct, pctSigned, ratio as num } from "./format";

const deriveSpy = vi.mocked(deriveSeriesBundle);

/**
 * Phase 169.1 plan 02 (SC10, D-27) — the KPI strip follows the MasterBrush zoom
 * window. Founder, 2026-09-25: "when I look at a different time, it should
 * adjust all KPIs, as why would I want to zoom into a certain part of the
 * strategy?" Before this plan the charts moved and the strip kept describing the
 * whole record, so the page showed a window it did not measure.
 *
 * The strip is rendered through the REAL FactsheetBody inside the REAL
 * FactsheetProvider; a sibling harness drives the SAME `setXRange` /
 * `resetXRange` the MasterBrush and "Reset view" use.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

const lsStore = new Map<string, string>();
beforeEach(() => {
  lsStore.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => void lsStore.set(k, v),
    removeItem: (k: string) => void lsStore.delete(k),
    clear: () => lsStore.clear(),
    key: () => null,
    length: 0,
  });
});

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const STRATEGY = {
  id: "s-169-1-02-strip",
  name: "Window Strip Strategy",
  types: ["quant"],
  markets: ["crypto"],
  computedAt: "2026-09-30T00:00:00Z",
  trustTier: null,
  assetClass: "crypto",
  ingestSource: "api" as const,
};

const START = "2024-01-01";

const stratValue = (i: number) => 0.0009 + Math.sin(i * 0.31) * 0.012 + Math.cos(i * 0.07) * 0.004;

/**
 * An `n`-day crypto record. BTC closes run from the day before the first date
 * through `btcThroughIdx` (default: the last date), so every interval up to
 * there pairs with BTC.
 */
function build400(
  n = 400,
  btcThroughIdx = n - 1,
  opts: Parameters<typeof buildFactsheetPayload>[2] = {},
): FactsheetPayload {
  const rows: DailyReturn[] = Array.from({ length: n }, (_, i) => ({ date: addDays(START, i), value: stratValue(i) }));
  const btc: DailyPrice[] = Array.from({ length: btcThroughIdx + 2 }, (_, i) => ({
    date: addDays(START, i - 1),
    close: 40000 * (1 + 0.15 * Math.sin(i * 0.05)) + ((i * 37) % 11) * 120,
  }));
  const opt: BenchmarkPricesOpt = { prices: btc, through: btc[btc.length - 1].date, dropped: [] };
  const payload = buildFactsheetPayload(STRATEGY, rows, { benchmarkPrices: opt, ...opts });
  if (!payload) throw new Error("fixture must build a payload");
  return payload;
}

/**
 * The stored full-record headline (the persisted overlay of 169-01, D-10) is
 * deliberately distinct from compute()'s, so a cell that keeps showing it while
 * zoomed is caught.
 */
function withStoredHeadline(p: FactsheetPayload): FactsheetPayload {
  return {
    ...p,
    strategyMetrics: {
      ...p.strategyMetrics,
      cum_ret: 0.4321,
      cagr: 0.3456,
      sharpe: 3.21,
      sortino: 4.32,
      calmar: 5.43,
      max_dd: -0.0654,
      ann_vol: 0.0987,
    },
  } as FactsheetPayload;
}

function RangeHarness({ range = [100, 299] as const }: { range?: readonly [number, number] }) {
  const { setXRange, resetXRange } = useXRange();
  return (
    <>
      <button data-testid="zoom" onClick={() => setXRange(range)}>zoom</button>
      <button data-testid="reset" onClick={() => resetXRange()}>reset</button>
    </>
  );
}

function mount(payload: FactsheetPayload, range?: readonly [number, number]) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <RangeHarness range={range} />
      <FactsheetBody payload={payload} hideHeader hideFooter />
    </FactsheetProvider>,
  );
}

function stripCells(): Record<string, string> {
  const labels = screen.getAllByTestId("factsheet-kpi-label");
  const values = screen.getAllByTestId("factsheet-kpi-value");
  const out: Record<string, string> = {};
  labels.forEach((l, i) => {
    out[l.textContent ?? ""] = values[i].textContent ?? "";
  });
  return out;
}

async function click(testId: string) {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

const SEVEN = ["Cum. Return", "CAGR", "Sharpe", "Sortino", "Calmar", "Max DD", "Ann. Vol"] as const;

function expectedSeven(m: ReturnType<typeof compute>): Record<(typeof SEVEN)[number], string> {
  return {
    "Cum. Return": pctSigned(m.cum_ret, 1),
    CAGR: pctSigned(m.cagr, 1),
    Sharpe: num(m.sharpe),
    Sortino: num(m.sortino),
    Calmar: num(m.calmar),
    "Max DD": pct(m.max_dd, 2),
    "Ann. Vol": pct(m.ann_vol, 1),
  };
}

describe("KPI strip follows the zoom window (SC10, D-27)", () => {
  it("narrowing to [100, 299] moves the seven scalars to compute() of the slice; the stored headline is not shown", async () => {
    const payload = withStoredHeadline(build400());
    mount(payload);
    const before = stripCells();
    expect(before.Sharpe).toBe("3.21");

    await click("zoom");
    const after = stripCells();
    const slice = compute(
      payload.strategyReturns.slice(100, 300),
      payload.dates.slice(100, 300),
      0,
      payload.periodsPerYear!,
    );
    const want = expectedSeven(slice);
    for (const label of SEVEN) {
      expect(after[label], label).toBe(want[label]);
      expect(after[label], `${label} moved off the stored value`).not.toBe(before[label]);
    }
  });

  it("a reset returns every strip cell to its pre-zoom text, the stored Sharpe included", async () => {
    const payload = withStoredHeadline(build400());
    mount(payload);
    const before = stripCells();
    await click("zoom");
    expect(stripCells()).not.toEqual(before);
    await click("reset");
    expect(stripCells()).toEqual(before);
    expect(stripCells().Sharpe).toBe("3.21");
  });

  it("the eyebrow reads Full history before the zoom and after the reset, Selected range with the slice's dates while zoomed", async () => {
    const payload = build400();
    mount(payload);
    const full = `Full history: ${isoToMonthDay(payload.dates[0])} – ${isoToMonthDay(payload.dates[399])}`;
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toBe(full);
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toBe(
      `Selected range: ${isoToMonthDay(payload.dates[100])} – ${isoToMonthDay(payload.dates[299])}`,
    );
    await click("reset");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toBe(full);
  });

  // Phase 194 (D-04 as superseded by D-15, D-13): the amber "Only N observations" caveat is retired.
  // A 400-day crypto record clears D-15's minimum and is over a year, so the full-history strip
  // carries no note; a zoom shows the figures and ONE muted note naming the range's span.
  it("a zoom under a year keeps the figures and carries the range's short-track note; the amber observation count is gone", async () => {
    const payload = build400();
    const { container } = mount(payload);
    expect(screen.queryByTestId("strip-figure-gate-note")).toBeNull();
    await click("zoom");
    const note = screen.getByTestId("strip-figure-gate-note");
    expect(note.textContent).toContain(shortTrackNote("range", coveredDays(payload.dates[100], payload.dates[299])));
    expect(container.textContent).not.toMatch(/Only \d+ observations? — annualized/);
    expect(stripCells().Sharpe).not.toBe("—");
  });
});

/** A sibling reader of the windowed view, outside FactsheetBody's own providers (cash, L = 1). */
const windowReads: WindowedView[] = [];
function WindowProbe({ payload }: { payload: FactsheetPayload }) {
  windowReads.push(useWindowedView(payload).view);
  return null;
}

function mountScenario(payload: FactsheetPayload, range: readonly [number, number]) {
  windowReads.length = 0;
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <RangeHarness range={range} />
      <WindowProbe payload={payload} />
      <FactsheetBody payload={payload} scenarioMode />
    </FactsheetProvider>,
  );
}

function scenarioPayload(): FactsheetPayload {
  return buildScenarioFactsheetPayload({
    portfolioDaily: Array.from({ length: 120 }, (_, i) => ({ date: addDays("2025-03-01", i), value: stratValue(i) })),
    benchmark: null,
    periodsPerYear: 365,
  });
}

/** The text of the cells in the rail row whose first cell is `label`, in the panel titled `title`. */
function railRow(title: string, label: string): string[] {
  const h = [...document.querySelectorAll("h3")].find((el) => el.textContent === title);
  const p = h?.closest("section");
  if (!p) throw new Error(`no panel titled "${title}"`);
  const tr = [...p.querySelectorAll("tr")].find((r) => r.querySelector("td")?.textContent === label);
  if (!tr) throw new Error(`no row "${label}" in "${title}"`);
  return [...tr.querySelectorAll("td")].map((td) => td.textContent ?? "");
}

function hasPanel(title: string): boolean {
  return [...document.querySelectorAll("h3")].some((el) => el.textContent === title);
}

describe("the window holds across basis and leverage and never fabricates a figure (SC10, D-27)", () => {
  it("under MTM (basis set first, then the range) the strip's Sharpe is compute() of the MTM slice, not the cash slice and not the persisted MTM scalar", async () => {
    const cash = build400();
    const mtmRows: DailyReturn[] = Array.from({ length: 400 }, (_, i) => ({
      date: addDays(START, i),
      value: 0.0006 + Math.sin(i * 0.23 + 1) * 0.013,
    }));
    const payload = build400(400, 399, {
      mtmGate: { available: true },
      mtmSeries: { dailyReturns: mtmRows, gapSpans: [] },
      metricsByBasis: {
        mark_to_market: {
          cumulative_return: 0.5,
          volatility: 0.3,
          max_drawdown: -0.2,
          cagr: 0.4,
          sharpe: 6.66,
          sortino: 7.77,
          calmar: 2,
        },
      },
    } as Parameters<typeof buildFactsheetPayload>[2]);
    expect(payload.seriesByBasis?.mark_to_market, "fixture: the MTM bundle is present").toBeDefined();
    mount(payload);
    await act(async () => {
      fireEvent.click(screen.getByText("Mark-to-market"));
    });
    expect(stripCells().Sharpe).toBe("6.66");
    await click("zoom");
    const mtmSlice = compute(mtmRows.slice(100, 300).map((r) => r.value), mtmRows.slice(100, 300).map((r) => r.date), 0, payload.periodsPerYear!);
    const cashSlice = compute(cash.strategyReturns.slice(100, 300), cash.dates.slice(100, 300), 0, payload.periodsPerYear!);
    expect(stripCells().Sharpe).toBe(num(mtmSlice.sharpe));
    expect(num(mtmSlice.sharpe)).not.toBe(num(cashSlice.sharpe));
    expect(stripCells().Sharpe).not.toBe("6.66");
  });

  it("on cash at leverage 2 the window shows compute() of the LEVERED slice, with no re-pin to the persisted Sharpe / Sortino", async () => {
    const base = build400();
    const payload = {
      ...base,
      metricsByBasis: {
        cash_settlement: {
          cumulative_return: 0.5,
          volatility: 0.3,
          max_drawdown: -0.2,
          cagr: 0.4,
          sharpe: 5.55,
          sortino: 6.66,
          calmar: 2,
        },
      },
    } as FactsheetPayload;
    mount(payload);
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Leverage multiplier/), { target: { value: "2" } });
    });
    // Full history at L = 2: the leverage arm re-pins the two invariant ratios (D-25).
    expect(stripCells().Sharpe).toBe("5.55");
    expect(stripCells().Sortino).toBe("6.66");
    await click("zoom");
    const levered = compute(
      base.strategyReturns.slice(100, 300).map((r) => 2 * r),
      base.dates.slice(100, 300),
      0,
      base.periodsPerYear!,
    );
    expect(stripCells().Sharpe).toBe(num(levered.sharpe));
    expect(stripCells().Sortino).toBe(num(levered.sortino));
    expect(stripCells().CAGR).toBe(pctSigned(levered.cagr, 1));
    expect(stripCells()["Max DD"]).toBe(pct(levered.max_dd, 2));
  });

  it("a BTC comparator whose prices stop inside the window is measured over the paired intervals only; a window wholly after them is the unavailable form", async () => {
    const payload = build400(400, 250);
    const { unmount } = mount(payload);
    await click("zoom");
    const slice = payload.strategyReturns.slice(100, 300).map((value, i) => ({ date: payload.dates[100 + i], value }));
    const expected = vi.mocked(deriveSeriesBundle).getMockImplementation()!(slice, {
      periodsPerYear: payload.periodsPerYear!,
      isArithmetic: false,
      markets: payload.markets,
      strategyName: payload.strategyName,
      missingSegments: payload.missingSegments,
      benchmarkPrices: payload.benchmarkPrices ?? { unavailable: true },
      figureRecord: null,
    }).comparators.btc;
    expect(expected.through).toBe(payload.dates[250]);
    expect(expected.summary).not.toBeNull();
    expect(railRow("Main Metrics", "Cumulative Return")[2]).toBe(
      `${expected.summary!.cum_ret >= 0 ? "+" : ""}${(expected.summary!.cum_ret * 100).toFixed(2)}%`,
    );
    expect(stripCells()["α vs BTC"]).toBe(pctSigned(expected.joint!.alpha, 1));
    unmount();

    mount(payload, [300, 399]);
    await click("zoom");
    expect(railRow("Main Metrics", "Cumulative Return")[2]).toBe("—");
    expect(railRow("Main Metrics", "Sharpe")[2]).toBe("—");
    expect(stripCells()["α vs BTC"] ?? "—").toBe("—");
  });

  it("below the paired floor inside a window the strip keeps 9 cells, alpha and IR read the em-dash, and the strip AND §IV name the range's count (D-85)", async () => {
    const payload = build400();
    mount(payload, [100, 107]);
    expect(screen.queryAllByTestId("joint-floor-reason")).toHaveLength(0);
    await click("zoom");
    const cells = stripCells();
    expect(Object.keys(cells)).toHaveLength(9);
    expect(cells["α vs BTC"]).toBe("—");
    expect(cells["IR vs BTC"]).toBe("—");
    const sentence = pairedFloorReason("BTC", 8, "range", MIN_PAIRED_OBSERVATIONS);
    expect(sentence).toBe("Alpha and beta need at least 10 days paired with BTC; the selected range has 8.");
    const reasons = screen.getAllByTestId("joint-floor-reason").map((el) => el.textContent);
    expect(reasons).toEqual([sentence, sentence]);
  });

  // 169.1 review round 1 (SFH MEDIUM-2). D-78 dropped the chain-broken caveat inside
  // a window, but the window re-derive compounds every return in the slice, while the
  // full-history figures cover only the record from `headlineCoversFrom` on. A range
  // starting before that day showed break-spanning figures with nothing on the page
  // saying so. The strip and the rail are asserted SEPARATELY, so a fix to only one of
  // them stays red.
  // Phase 164.6.6.3.3 plan 04 (UI-SPEC 1.3 "Selected range", B16, B17): after D-01 every
  // headline figure is on the suffix, so the subject is "Its figures" on both surfaces
  // and the sentence is the same on both. A Dated row's sentence is muted with no
  // glyph; the one undated sentence belongs to a Withheld row (amber, with the glyph).
  function chainBroken(extra: Record<string, unknown>): FactsheetPayload {
    const base = build400();
    return {
      ...base,
      dataQuality: { ...(base.dataQuality ?? {}), twrChainBroken: true, ...extra },
    } as FactsheetPayload;
  }
  const BEFORE_JUN_1 =
    "This range starts before Jun\u00a01,\u00a02024, where the full-history figures begin. Its figures include returns from before that date, which the full-history figures leave out.";
  const UNNAMEABLE =
    "The record has a break in the return chain at a date this view cannot name, so this range may span it. Its figures compound across any break inside it.";
  const ANY_SPAN_NOTE = /Measured since|This range starts before|a date this view cannot name|Headline figures withheld/;
  const paragraphsWith = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll<HTMLElement>("p")].filter((p) => (p.textContent ?? "").trim() === text);

  it("on a chain-broken record a range starting before the break keeps a sentence on the strip and the rail; the full-history note returns on reset", async () => {
    const payload = chainBroken({ headlineCoversFrom: "2024-06-01" });
    const stored = headlineCoverageNote(payload.dataQuality, "cash_settlement", "strip")?.text;
    expect(stored).toContain("Measured since Jun\u00a01,\u00a02024;");
    const { container } = mount(payload); // zoom [100, 299]: 2024-04-10 to 2024-10-26
    expect(container.textContent).toContain(stored!);
    await click("zoom");
    expect(container.textContent).not.toContain(stored!);
    // The rail's span labels (Returns, Max Drawdown, Cumulative Return Metrics) are full-history
    // only: the trailing rows are hidden in a range, so the labels would restate a span the
    // panels no longer show.
    expect(container.textContent).not.toContain("Measured since");
    // The sentence is pinned literally, so the date and the claim are read, not just echoed.
    const found = paragraphsWith(container, BEFORE_JUN_1);
    expect(found, "one on the KPI strip, one in the rail's Main Metrics").toHaveLength(2);
    for (const p of found) {
      expect(p.getAttribute("style")).toContain("var(--color-text-muted, #64748B)");
      expect(p.textContent).not.toContain("⚠");
    }
    await click("reset");
    expect(container.textContent).toContain(stored!);
    expect(container.textContent).not.toContain(BEFORE_JUN_1);
  });

  it("on a chain-broken record a range starting after the break, or on its first day, shows no span sentence", async () => {
    for (const range of [[200, 299], [152, 299]] as const) {
      const payload = chainBroken({ headlineCoversFrom: "2024-06-01" });
      expect(payload.dates[152]).toBe("2024-06-01");
      const { container, unmount } = mount(payload, range);
      await click("zoom");
      expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Selected range/);
      expect(container.textContent, `range ${range.join("-")}`).not.toMatch(ANY_SPAN_NOTE);
      unmount();
    }
  });

  it("on a Withheld row (the break date cannot be named) every range keeps the undated sentence, amber, with the glyph", async () => {
    const payload = chainBroken({ headlineWithheld: true });
    const { container } = mount(payload, [200, 299]);
    await click("zoom");
    const found = paragraphsWith(container, `⚠ ${UNNAMEABLE}`);
    expect(found, "one on the KPI strip, one in the rail's Main Metrics").toHaveLength(2);
    for (const p of found) expect(p.getAttribute("style")).toContain("var(--color-warning, #B45309)");
  });

  it("a chain-broken record with neither a date nor the withheld flag shows no sentence in a window, as at full history (the unreachable arm)", async () => {
    const payload = chainBroken({});
    const { container } = mount(payload);
    expect(container.textContent).not.toMatch(ANY_SPAN_NOTE);
    await click("zoom");
    expect(container.textContent).not.toMatch(ANY_SPAN_NOTE);
  });

  it("a 60-row window of an 800-day record shows its figures with the range's note; with no zoom the strip shows no note", async () => {
    const long = build400(800);
    const { container, unmount } = mount(long, [100, 159]);
    expect(screen.queryByTestId("strip-figure-gate-note")).toBeNull();
    await click("zoom");
    expect(screen.getByTestId("strip-figure-gate-note").textContent).toContain(
      shortTrackNote("range", coveredDays(long.dates[100], long.dates[159])),
    );
    expect(container.textContent).not.toMatch(/Only \d+ observations? — annualized/);
    expect(stripCells().Sharpe).not.toBe("—");
    unmount();
  });

  // Phase 194 plan 08 (D-15 as the founder typed it: "Only if in total, there is less than three
  // months ... do we not show the KPIs. Otherwise, if a client zooms in, then he wants the KPIs on
  // shorter timeframes"). The TOTAL record decides; the window only qualifies.
  it("D-15: a 30-day selected range inside a cleared 400-day record prints its figures, with the 'range' short-track note and no withheld sentence", async () => {
    const payload = build400();
    mount(payload, [100, 130]);
    await click("zoom");
    const slice = compute(
      payload.strategyReturns.slice(100, 131),
      payload.dates.slice(100, 131),
      0,
      payload.periodsPerYear!,
    );
    const cells = stripCells();
    expect(cells.Sharpe).toBe(num(slice.sharpe));
    expect(cells.CAGR).toBe(pctSigned(slice.cagr, 1));
    expect(cells["Ann. Vol"]).toBe(pct(slice.ann_vol, 1));
    expect(coveredDays(payload.dates[100], payload.dates[130])).toBe(31); // 31 daily returns cover 31 days (D-20)
    const note = screen.getByTestId("strip-figure-gate-note").textContent ?? "";
    expect(note).toContain(shortTrackNote("range", 31));
    expect(note).not.toContain("Annualized figures appear once");
  });

  it("D-15: a 45-day crypto blend in the Scenario mount withholds the five annualised cells and states the blend's wording once", () => {
    const payload = buildScenarioFactsheetPayload({
      portfolioDaily: Array.from({ length: 45 }, (_, i) => ({ date: addDays("2025-03-01", i), value: stratValue(i) })),
      benchmark: null,
      periodsPerYear: 365,
    });
    expect(payload.figureRecord?.crypto).toBe(true);
    mountScenario(payload, [10, 30]);
    const cells = stripCells();
    for (const label of ["CAGR", "Sharpe", "Sortino", "Calmar", "Ann. Vol"]) expect(cells[label], label).toBe("—");
    expect(cells["Cum. Return"]).not.toBe("—");
    const notes = screen.getAllByTestId("strip-figure-gate-note");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain(withheldReason("blend", payload.figureRecord!));
    expect(notes[0].textContent).toContain("blend's overlapping record");
  });

  it("D-11 / D-15: on a 60-day crypto record alpha and IR print a dash and the one strip note carries the overlap withheld reason", () => {
    const payload = build400(60);
    expect(payload.comparators.btc.jointAnnualization?.state).toBe("withheld");
    mount(payload);
    const cells = stripCells();
    expect(cells["α vs BTC"]).toBe("—");
    expect(cells["IR vs BTC"]).toBe("—");
    expect(cells.Sharpe).toBe("—");
    const notes = screen.getAllByTestId("strip-figure-gate-note");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain(widenedWithheldReason("overlap", payload.figureRecord!));
  });

  it("D-11 / D-15: a 60-day BTC overlap on a cleared 400-day record prints alpha and IR, and the note carries the overlap's short-track sentence", () => {
    const payload = build400(400, 59);
    const marker = payload.comparators.btc.jointAnnualization;
    expect(marker?.state).toBe("short");
    expect(marker!.days).toBeGreaterThanOrEqual(59);
    expect(marker!.days).toBeLessThanOrEqual(60);
    mount(payload);
    const cells = stripCells();
    expect(cells["α vs BTC"]).not.toBe("—");
    expect(cells["IR vs BTC"]).not.toBe("—");
    const note = screen.getByTestId("strip-figure-gate-note").textContent ?? "";
    expect(note).toContain(widenedShortNote("overlap", marker!.days));
  });

  it("the strip and the rail at one window run deriveSeriesBundle ONCE, and a second render at that window runs it zero more times", async () => {
    const payload = build400();
    mount(payload);
    deriveSpy.mockClear();
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Selected range/);
    expect(screen.getByTestId("range-eyebrow-rail").textContent).toMatch(/^Selected range/);
    expect(deriveSpy).toHaveBeenCalledTimes(1);
    deriveSpy.mockClear();
    // The same window again: a new range object, the same indices.
    await click("zoom");
    expect(deriveSpy).toHaveBeenCalledTimes(0);
  });

  it("the Scenario mount shows window figures equal to compute() of its slice, keeps its inert comparator blocks, renders no leverage control, and resets exactly (D-82, W2)", async () => {
    const payload = scenarioPayload();
    expect(payload.periodsPerYear).toBe(365);
    mountScenario(payload, [10, 60]);
    const before = stripCells();
    const benchBefore = railRow("Main Metrics", "Sharpe")[2];
    expect(screen.queryByLabelText(/Leverage multiplier/)).toBeNull();

    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Selected range: /);
    const slice = compute(payload.strategyReturns.slice(10, 61), payload.dates.slice(10, 61), 0, 365);
    const cells = stripCells();
    expect(cells.Sharpe).toBe(num(slice.sharpe));
    expect(cells.CAGR).toBe(pctSigned(slice.cagr, 1));
    expect(cells["Max DD"]).toBe(pct(slice.max_dd, 2));
    // The BTC column keeps its unavailable form: the same text as at full history.
    expect(railRow("Main Metrics", "Sharpe")[2]).toBe(benchBefore);
    const w = windowReads[windowReads.length - 1];
    expect(w.withheld).toBeUndefined();
    for (const key of ["btc", "spx", "none"] as const) {
      expect(w.comparators[key], `${key} stays the base block`).toBe(payload.comparators[key]);
    }
    expect(screen.queryByLabelText(/Leverage multiplier/)).toBeNull();

    await click("reset");
    expect(stripCells()).toEqual(before);
  });

  it("a Scenario payload with no periodsPerYear withholds every window figure on the strip AND the rail, with one sentence (D-82, W1)", async () => {
    const full = scenarioPayload();
    const noBasis = { ...full } as Record<string, unknown>;
    delete noBasis.periodsPerYear;
    const payload = noBasis as unknown as FactsheetPayload;
    mountScenario(payload, [10, 60]);
    const railCells: Array<[string, string]> = [
      ["Main Metrics", "Sharpe"],
      ["Main Metrics", "CAGR"],
      ["Max Drawdown", "Max Drawdown"],
      ["Extended Metrics", "P5 (daily)"],
      ["Extended Metrics", "P95 (daily)"],
      ["Bootstrap 95% Confidence", "Sharpe"],
      ["Bootstrap 95% Confidence", "Max Drawdown"],
      ["Compound Performance", "Start Date"],
      ["Compound Performance", "End Date"],
    ];
    const stripFull = stripCells();
    const railFull = railCells.map(([t, l]) => railRow(t, l)[1]);
    expect(hasPanel("Worst 10 Drawdowns")).toBe(true);
    expect(screen.queryByTestId("window-withheld-reason")).toBeNull();

    await click("zoom");
    const strip = stripCells();
    for (const [label, text] of Object.entries(strip)) {
      expect(text, label).toBe("—");
      expect(text).not.toBe(stripFull[label]);
    }
    expect(screen.getByTestId("window-withheld-reason").textContent).toBe(
      "The figures for a selected range need an annualization basis this view does not carry. Resetting the range shows the full-history figures.",
    );
    railCells.forEach(([t, l], i) => {
      const v = railRow(t, l)[1];
      expect(v, `${t} / ${l}`).not.toBe(railFull[i]);
      if (t !== "Compound Performance") expect(v, `${t} / ${l}`).toBe("—");
    });
    expect(railRow("Compound Performance", "Start Date")[1]).toBe(isoToMonthDay(payload.dates[10]));
    expect(railRow("Compound Performance", "End Date")[1]).toBe(isoToMonthDay(payload.dates[60]));
    expect(hasPanel("Worst 10 Drawdowns")).toBe(false);
    expect(within(document.body).queryByText(/stationary block-bootstrap resamples/)).toBeNull();
  });
});

/**
 * Phase 193 plan 05 (D-03, TRUST-02) — a narrowed range carries a one-click
 * "Reset to full history" beside the label that already names its dates. The
 * control lives in the shared RangeEyebrow, so the strip and the rail cannot
 * drift apart. It calls `resetXRange()` and nothing else, then hands focus to
 * the label (the button unmounts once the range is full, so focus would
 * otherwise fall to <body>, WCAG 2.4.3).
 */
describe("RangeEyebrow reset to full history (D-03)", () => {
  // Byte-for-byte the ControlBar "Reset view" recipe, plus the print opt-out.
  const RECIPE =
    "px-2.5 py-1 text-caption rounded-sm border bg-surface-subtle text-text-2 border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-h-[28px] pointer-coarse:min-h-[44px] factsheet-v2-no-print";

  it("at full history no reset control renders on either surface (D-03)", () => {
    mount(build400());
    expect(screen.queryByTestId("range-reset-strip")).toBeNull();
    expect(screen.queryByTestId("range-reset-rail")).toBeNull();
  });

  it("a selected range keeps the label text and shows the reset control on both surfaces (D-03)", async () => {
    const payload = build400();
    mount(payload);
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toBe(
      `Selected range: ${isoToMonthDay(payload.dates[100])} – ${isoToMonthDay(payload.dates[299])}`,
    );
    const btn = screen.getByTestId("range-reset-strip");
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.textContent).toBe("Reset to full history");
    expect(btn.className).toBe(RECIPE);
    expect(screen.getByTestId("range-reset-rail")).toBeTruthy();
  });

  it("one click returns the full history, removes both controls and focuses the label (D-03)", async () => {
    const payload = build400();
    mount(payload);
    const before = stripCells();
    await click("zoom");
    expect(stripCells()).not.toEqual(before);
    await click("range-reset-strip");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toBe(
      `Full history: ${isoToMonthDay(payload.dates[0])} – ${isoToMonthDay(payload.dates[399])}`,
    );
    expect(screen.queryByTestId("range-reset-strip")).toBeNull();
    expect(screen.queryByTestId("range-reset-rail")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("range-eyebrow-strip"));
    expect(stripCells()).toEqual(before);
  });

  it("the className prop sits on a wrapping flex row, not on the label (D-03)", () => {
    mount(build400());
    const wrap = screen.getByTestId("range-eyebrow-strip").parentElement!;
    expect(wrap.className).toContain("mt-6");
    expect(wrap.className).toContain("flex");
    expect(wrap.className).toContain("flex-wrap");
    expect(screen.getByTestId("range-eyebrow-strip").className).not.toContain("mt-6");
  });

  it("one index short of the full history and the 5-sample minimum show the reset (D-03)", async () => {
    const first = mount(build400(), [0, 398]);
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Selected range/);
    expect(screen.getByTestId("range-reset-strip")).toBeTruthy();
    first.unmount();

    mount(build400(), [100, 104]);
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Selected range/);
    expect(screen.getByTestId("range-reset-strip")).toBeTruthy();
  });

  it("a range equal to the full history shows no reset (D-03)", async () => {
    mount(build400(), [0, 399]);
    await click("zoom");
    expect(screen.getByTestId("range-eyebrow-strip").textContent).toMatch(/^Full history/);
    expect(screen.queryByTestId("range-reset-strip")).toBeNull();
  });
});

/**
 * Phase 252 plan 02 (W3, orchestrator decision 2026-11-25, revision round 1): inside a selected
 * range an options book's figures are withheld too, with the cash-wallet sentence in muted text;
 * the charts still draw. A chain-broken Withheld row of another cause keeps its slice figures.
 */
describe("252: a selected range on an options book withholds its figures with the named reason", () => {
  const NULL_SEVEN = { cumulative_return: null, volatility: null, max_drawdown: null, cagr: null, sharpe: null, sortino: null, calmar: null };
  const OPTIONS_DQ = { composite: true, headlineWithheld: true, headlineWithheldCause: "options_cash_wallet" } as const;
  /** HAND-TYPED: the range sentence (muted, no glyph). */
  const RANGE_SENTENCE =
    "Figures for this range are withheld with the headline figures, which are measured on the cash wallet and leave out the market value of open option positions.";
  const optionsRow = () => build400(400, 399, { dataQuality: OPTIONS_DQ, metricsByBasis: { cash_settlement: NULL_SEVEN } });
  const paragraphsWith = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll<HTMLElement>("p")].filter((p) => (p.textContent ?? "").trim() === text);

  it("windowCoverageNote: the structural range sentence for any range start on the cash basis, none off it", () => {
    for (const start of ["2024-01-01", "2024-06-01", "2025-01-01"]) {
      expect(windowCoverageNote(OPTIONS_DQ, "cash_settlement", start), start).toEqual({ variant: "structural", text: RANGE_SENTENCE });
    }
    expect(windowCoverageNote({ ...OPTIONS_DQ, twrChainBroken: true }, "cash_settlement", "2024-06-01")?.text).toBe(RANGE_SENTENCE);
    expect(windowCoverageNote(OPTIONS_DQ, "smoothed_mtm", "2024-06-01")).toBeNull();
    expect(windowCoverageNote(OPTIONS_DQ, "mark_to_market", "2024-06-01")).toBeNull();
  });

  it("windowCoverageNote: a chain-broken Withheld row of another cause and a Dated row keep today's sentences", () => {
    const recomputing = { composite: false, twrChainBroken: true, headlineWithheld: true, headlineWithheldCause: "recomputing" } as const;
    expect(windowCoverageNote(recomputing, "cash_settlement", "2024-06-01")).toEqual({
      variant: "withheld",
      text: "The record has a break in the return chain at a date this view cannot name, so this range may span it. Its figures compound across any break inside it.",
    });
    expect(windowCoverageNote({ composite: false, twrChainBroken: true, headlineCoversFrom: "2024-06-01" }, "cash_settlement", "2024-06-01")).toBeNull();
    expect(windowCoverageNote({ composite: false }, "cash_settlement", "2024-06-01")).toBeNull();
  });

  it("the strip: the seven cells and alpha and IR read the dash, and one muted range note names the reason", async () => {
    const payload = optionsRow();
    expect(payload.dataQuality?.twrChainBroken).toBeUndefined();
    const { container } = mount(payload, [100, 299]);
    await click("zoom");
    const cells = stripCells();
    expect(Object.keys(cells), "premise: seven cells plus alpha and IR").toHaveLength(9);
    for (const [label, value] of Object.entries(cells)) expect(value, label).toBe("—");
    const found = paragraphsWith(container, RANGE_SENTENCE);
    expect(found, "one on the KPI strip, one in the rail's Main Metrics").toHaveLength(2);
    for (const p of found) {
      expect(p.getAttribute("style")).toContain("var(--color-text-muted, #64748B)");
      expect(p.textContent).not.toContain("⚠");
    }
  });

  it("the strip: no cell carries a tone inside the range", async () => {
    mount(optionsRow(), [100, 299]);
    await click("zoom");
    for (const v of screen.getAllByTestId("factsheet-kpi-value")) {
      expect(v.getAttribute("style") ?? "", "a dash conveys no signal").not.toMatch(/--color-(positive|negative)/);
    }
  });

  it("the equity chart still draws its series inside the range (only the figures are withheld)", async () => {
    const { container } = mount(optionsRow(), [100, 299]);
    await click("zoom");
    expect(container.querySelectorAll("svg").length, "charts keep drawing").toBeGreaterThan(0);
    expect(container.querySelector('svg[aria-label*="quity" i], svg[role="img"]'), "an svg chart is mounted").not.toBeNull();
  });

  it("controls: a chain-broken Withheld row of another cause keeps its slice figures; a clean row is unchanged", async () => {
    const recomputing = build400(400, 399, {
      dataQuality: { composite: false, twrChainBroken: true, headlineWithheld: true, headlineWithheldCause: "recomputing", headlineGuardReasons: ["negative_nav"] },
      metricsByBasis: { cash_settlement: NULL_SEVEN },
    });
    const a = mount(recomputing, [100, 299]);
    await click("zoom");
    expect(stripCells().Sharpe, "chain-broken Withheld keeps its slice").not.toBe("—");
    a.unmount();
    const b = mount(build400(), [100, 299]);
    await click("zoom");
    expect(stripCells().Sharpe).not.toBe("—");
    expect(paragraphsWith(b.container, RANGE_SENTENCE)).toHaveLength(0);
    b.unmount();
  });
});
