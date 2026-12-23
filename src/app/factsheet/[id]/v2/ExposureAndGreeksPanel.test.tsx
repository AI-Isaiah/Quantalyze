import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor, within } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { BenchmarkPricesOpt } from "@/lib/factsheet/build-payload";
import type { DailyPrice, DailyReturn, FactsheetPayload, PanelSeries } from "@/lib/factsheet/types";
import { EXPOSURE_WHY, TURNOVER_WHY } from "@/lib/factsheet/panel-series";
import { withViewerAum } from "@/lib/factsheet/viewer-aum";
import { parseTradeStats } from "@/lib/factsheet/trade-stats";
import { recordClears } from "@/lib/figure-gate";
import { FactsheetProvider, useXRange } from "./factsheet-context";
import { FactsheetBody, FactsheetView } from "./FactsheetView";
import { headlineCoverageNote } from "./MetricsColumn";
import { censusPayloadA, censusPayloadC } from "./test-fixtures/census-payloads";

/**
 * Phase 283 plan 09 (UPKP-02) - the "Exposure & benchmark greeks" section inside Advanced.
 *
 * WHY these arms exist: the greeks table repeats figures the page already prints twice (the KPI
 * strip's alpha and information ratio, the Detailed metrics rail's beta, correlation and Treynor),
 * so the cheap regression is a second derivation that drifts: a withheld record that still shows
 * a number here, a reason sentence worded differently from the rail's, a native-unit view that
 * prints a figure the rail dashes. Each arm compares PRINTED TEXT against the surface it mirrors,
 * and fails on exactly one of those. The section's mount is pinned apart from its content: it must
 * exist only inside an opened Advanced, only in the document layout.
 */

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

const lsStore = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((k: string) => lsStore.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => {
    lsStore.set(k, v);
  }),
  removeItem: vi.fn((k: string) => {
    lsStore.delete(k);
  }),
  clear: vi.fn(() => lsStore.clear()),
  key: vi.fn(() => null),
  length: 0,
};
// Installed PER TEST: `vitest.config.ts` sets `unstubGlobals: true` (DEF-16-1).
beforeEach(() => {
  lsStore.clear();
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", localStorageMock);
  Object.defineProperty(window, "localStorage", { value: localStorageMock, configurable: true });
  window.history.replaceState({}, "", "/");
});

function mountView(payload: FactsheetPayload) {
  return render(<FactsheetView payload={payload} />);
}

function mountDocument(payload: FactsheetPayload, scenarioMode = false) {
  return render(
    <FactsheetProvider payload={payload} persist={false}>
      <FactsheetBody payload={payload} layout="document" scenarioMode={scenarioMode} hideHeader hideFooter />
    </FactsheetProvider>,
  );
}

function advanced(container: HTMLElement): HTMLDetailsElement {
  const el = container.querySelector<HTMLDetailsElement>("details#factsheet-advanced");
  expect(el, "details#factsheet-advanced did not render").not.toBeNull();
  return el!;
}

async function openAdvanced(container: HTMLElement) {
  fireEvent.click(advanced(container).querySelector("summary")!);
  await waitFor(() => expect(advanced(container).querySelector("[data-advanced-contents]")).not.toBeNull());
}

const section = (container: HTMLElement) => container.querySelector<HTMLElement>("#factsheet-exposure");

/** The value `<dd>` beside a `<dt>` label inside the Exposure & benchmark greeks section. */
function greeks(container: HTMLElement): Record<string, string> {
  const root = section(container);
  expect(root, "#factsheet-exposure did not render").not.toBeNull();
  const out: Record<string, string> = {};
  for (const dt of Array.from(root!.querySelectorAll("figure[data-testid='greeks-figure'] dt"))) {
    out[dt.textContent!.trim()] = dt.nextElementSibling!.textContent!.trim();
  }
  return out;
}

/** The value cell of a row of the Detailed metrics rail (the document rail's tables). */
function railRow(container: HTMLElement, label: string): string {
  for (const tr of Array.from(container.querySelectorAll("[data-advanced-contents] tr"))) {
    if (section(container)?.contains(tr)) continue;
    const cells = tr.querySelectorAll("td");
    if (cells[0]?.textContent?.trim() === label) return cells[1]?.textContent?.trim() ?? "";
  }
  throw new Error(`rail row "${label}" not found`);
}

/** The strip's value cell, by label. */
function stripCell(container: HTMLElement, label: string): string {
  for (const el of Array.from(container.querySelectorAll('[data-testid="factsheet-kpi-label"]'))) {
    if (el.textContent?.trim() === label) return el.parentElement!.querySelectorAll("p")[1]?.textContent ?? "";
  }
  throw new Error(`strip cell "${label}" not found`);
}

const testId = (container: HTMLElement, id: string) =>
  Array.from(container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));

describe("the section mounts only inside an opened Advanced, in the document layout", () => {
  it("with Advanced opened, the contents line names it after Trades & positions and before Detailed metrics, and it follows #factsheet-trades", async () => {
    const { container } = mountView(censusPayloadA());
    const line = advanced(container).querySelector("summary")!.textContent ?? "";
    expect(line).toContain("Trades & positions · Exposure & benchmark greeks · Detailed metrics");
    await openAdvanced(container);
    const trades = container.querySelector("#factsheet-trades")!;
    const exposure = section(container)!;
    expect(exposure).not.toBeNull();
    expect(trades.compareDocumentPosition(exposure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(exposure.querySelector("summary h2")?.textContent?.trim()).toBe("Exposure & benchmark greeks");
  });

  it("with Advanced closed it is not in the DOM", () => {
    const { container } = mountView(censusPayloadA());
    expect(section(container)).toBeNull();
    expect(container.textContent).not.toContain("Benchmark greeks");
  });

  it("scenario mode mounts the Advanced disclosure and its other sections, but not this one", async () => {
    const { container } = mountDocument(censusPayloadA(), true);
    await openAdvanced(container);
    expect(container.querySelector("#factsheet-perf"), "control: Advanced's other sections mounted").not.toBeNull();
    expect(section(container)).toBeNull();
    expect(advanced(container).querySelector("summary")!.textContent).not.toContain("Exposure & benchmark greeks");
  });

  it("the full layout never mounts it", () => {
    const payload = censusPayloadA();
    const { container } = render(
      <FactsheetProvider payload={payload} persist={false}>
        <FactsheetBody payload={payload} />
      </FactsheetProvider>,
    );
    expect(container.querySelector("#factsheet-perf"), "control: the full layout mounted its sections").not.toBeNull();
    expect(section(container)).toBeNull();
  });
});

describe("Benchmark greeks: one source with the strip and the rail (CONTEXT one-source rule)", () => {
  it("BTC active: Alpha and Information Ratio print as the strip prints them, Beta, Correlation and Treynor as the rail prints them", async () => {
    const { container } = mountView(censusPayloadA());
    await openAdvanced(container);
    const g = greeks(container);
    expect(Object.keys(g)).toEqual(["Alpha (ann)", "Beta", "Correlation", "Information Ratio", "Treynor"]);
    // Positive control: the fixture must give real figures, or equality of dashes proves nothing.
    expect(stripCell(container, "α vs BTC")).toMatch(/\d/);
    expect(railRow(container, "Beta")).toMatch(/\d/);
    expect(g["Alpha (ann)"]).toBe(stripCell(container, "α vs BTC"));
    expect(g["Information Ratio"]).toBe(stripCell(container, "IR vs BTC"));
    expect(g["Beta"]).toBe(railRow(container, "Beta"));
    expect(g["Correlation"]).toBe(railRow(container, "Correlation"));
    expect(g["Treynor"]).toBe(railRow(container, "Treynor"));
    expect(section(container)!.querySelector("figure[data-testid='greeks-figure'] h3")?.textContent).toBe(
      "Benchmark greeks — vs BTC",
    );
  });

  it("a native-unit strategy: the panel's reason equals the rail's, character for character, and every cell is a dash", async () => {
    const payload = { ...censusPayloadA(), returnsUnit: "BTC", activeComparator: "none" } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    const railReason = testId(container, "joint-floor-reason").find((el) => !section(container)!.contains(el));
    expect(railReason, "premise: the rail states the native-unit reason").toBeTruthy();
    const panelReason = testId(section(container)!, "greeks-reason");
    expect(panelReason).toHaveLength(1);
    expect(panelReason[0].textContent).toBe(railReason!.textContent);
    expect(Object.values(greeks(container))).toEqual(["—", "—", "—", "—", "—"]);
    expect(section(container)!.querySelector("figure[data-testid='greeks-figure'] h3")?.textContent).toBe(
      "Benchmark greeks — vs BTC",
    );
  });

  it("below the paired floor (SPX active): the panel's reason equals the rail's", async () => {
    const base = censusPayloadA();
    const block = { ...base.comparators.spx, joint: null, jointWithheld: { paired: 3, floor: 10 } };
    const payload = {
      ...base,
      comparators: { ...base.comparators, spx: block },
      activeComparator: "spx",
    } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    const railReason = testId(container, "joint-floor-reason").find((el) => !section(container)!.contains(el));
    expect(railReason, "premise: the rail states the paired-floor reason").toBeTruthy();
    expect(railReason!.textContent).toContain("10");
    const panelReason = testId(section(container)!, "greeks-reason");
    expect(panelReason).toHaveLength(1);
    expect(panelReason[0].textContent).toBe(railReason!.textContent);
    expect(Object.values(greeks(container))).toEqual(["—", "—", "—", "—", "—"]);
    expect(section(container)!.querySelector("figure[data-testid='greeks-figure'] h3")?.textContent).toBe(
      "Benchmark greeks — vs SPX",
    );
  });
});

describe("Benchmark greeks: the record gate (CONTEXT, Clarified 2026-12-09 at plan check)", () => {
  const DAY = 86_400_000;
  const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

  /** A BTC-paired API record of `n` days, as `FactsheetBody.joint-floor.test.tsx` builds one. */
  function shortBtcRecord(n: number): FactsheetPayload {
    const start = "2026-04-27";
    const rows: DailyReturn[] = Array.from({ length: n }, (_, i) => ({
      date: addDays(start, i),
      value: ((i % 7) - 3) / 1000,
    }));
    const btc: DailyPrice[] = Array.from({ length: n + 1 }, (_, i) => ({
      date: addDays(start, i - 1),
      close: 90000 + ((i * 37) % 11) * 250,
    }));
    const opt: BenchmarkPricesOpt = { prices: btc, through: btc[btc.length - 1].date, dropped: [] };
    const payload = buildFactsheetPayload(
      {
        id: "s-283-09-record-gate",
        name: "Record Gate Strategy",
        types: ["quant"],
        markets: ["crypto"],
        computedAt: "2026-09-30T00:00:00Z",
        trustTier: null,
        assetClass: "crypto",
        ingestSource: "api" as const,
      },
      rows,
      { benchmarkPrices: opt },
    );
    if (!payload) throw new Error("fixture must build a payload");
    const tradeStats = parseTradeStats({ total_positions: 12, win_rate: 0.5, long_count: 7 }, null, null)!;
    return { ...payload, activeComparator: "btc", tradeStats } as FactsheetPayload;
  }

  it("a BTC-paired record under the 90-day minimum withholds Alpha, Information Ratio and Treynor with the rail's overlap sentence, shows Beta and Correlation, and leaves the trade figures unchanged", async () => {
    const payload = shortBtcRecord(60);
    // Loudly short: a record that clears the gate (or carries none) would pass this arm vacuously.
    expect(payload.figureRecord, "the fixture must carry a figure record").toBeTruthy();
    expect(recordClears(payload.figureRecord!)).toBe(false);
    const { container } = mountDocument(payload);
    await openAdvanced(container);
    const g = greeks(container);
    expect(g["Alpha (ann)"]).toBe("—");
    expect(g["Information Ratio"]).toBe("—");
    expect(g["Treynor"]).toBe("—");
    expect(g["Beta"]).not.toBe("—");
    expect(g["Beta"]).toMatch(/\d/);
    expect(g["Correlation"]).not.toBe("—");
    expect(g["Correlation"]).toMatch(/\d/);
    // The same dashes on the surfaces this mirrors.
    expect(stripCell(container, "α vs BTC")).toBe("—");
    expect(g["Beta"]).toBe(railRow(container, "Beta"));
    expect(g["Treynor"]).toBe(railRow(container, "Treynor"));
    // The overlap sentence is the rail's, character for character.
    const railNote = testId(container, "joint-annualization-note").find((el) => !section(container)!.contains(el));
    expect(railNote, "premise: the rail states the overlap sentence").toBeTruthy();
    const panelNote = testId(section(container)!, "greeks-annualization-note");
    expect(panelNote).toHaveLength(1);
    expect(panelNote[0].textContent).toBe(railNote!.textContent);
    // The trade half, on the SAME mounted page: counts are not annualized figures.
    const trades = container.querySelector("#factsheet-trades")!;
    const cells = Array.from(trades.querySelectorAll("dt")).filter((dt) => dt.textContent!.trim() === "Total trades");
    expect(cells[0]?.nextElementSibling?.textContent?.trim()).toBe("12");
  });
});

describe("Benchmark greeks: the strip's basis suppression", () => {
  const CASH = { cumulative_return: 0.6266, volatility: 0.12, max_drawdown: -0.041, cagr: 0.31, sharpe: 1.4, sortino: 2.1, calmar: 3.0 };
  const MTM = { cumulative_return: 0.5, volatility: 0.11, max_drawdown: -0.038, cagr: 0.26, sharpe: 1.2, sortino: 1.9, calmar: 2.7 };

  it("Mark-to-market with no MTM bundle: the strip dashes Alpha and Information Ratio (it would read the cash joint), so does the table, while Beta stays the rail's", async () => {
    const payload = {
      ...censusPayloadA(),
      dataQuality: { composite: true },
      metricsByBasis: { cash_settlement: CASH, mark_to_market: MTM },
      mtmGate: { available: true },
    } as unknown as FactsheetPayload;
    const { container, getByText } = mountView(payload);
    fireEvent.click(getByText("Mark-to-market"));
    await openAdvanced(container);
    // Positive control: the cash joint is real, so the dash below is a decision and not an absence.
    expect(railRow(container, "Beta")).toMatch(/\d/);
    expect(stripCell(container, "α vs BTC")).toBe("—");
    expect(stripCell(container, "IR vs BTC")).toBe("—");
    const g = greeks(container);
    expect(g["Alpha (ann)"]).toBe("—");
    expect(g["Information Ratio"]).toBe("—");
    expect(g["Beta"]).toBe(railRow(container, "Beta"));
    expect(g["Correlation"]).toBe(railRow(container, "Correlation"));
    expect(g["Treynor"]).toBe(railRow(container, "Treynor"));
  });
});

describe("Benchmark greeks: the other states", () => {
  const WITHHELD_DQ = { composite: false, twrChainBroken: true, headlineWithheld: true } as const;

  it("a Dated row names the span its figures cover; a clean row does not (Phase 308)", async () => {
    const base = censusPayloadA();
    const from = base.dates[Math.floor(base.dates.length / 2)];
    const dataQuality = { composite: false, twrChainBroken: true, headlineCoversFrom: from };
    const { container, unmount } = mountView({ ...base, dataQuality } as FactsheetPayload);
    await openAdvanced(container);
    const line = headlineCoverageNote(dataQuality, "cash_settlement", "benchmark")!.text;
    expect(line).toMatch(/^Measured since .+\. Every figure in this panel covers only that span\.$/);
    expect(testId(container, "greeks-span-note").map((e) => e.textContent!.trim())).toEqual([line]);
    unmount();
    const clean = mountView(base);
    await openAdvanced(clean.container);
    expect(testId(clean.container, "greeks-span-note")).toHaveLength(0);
  });

  it("a Withheld headline row: five dashes and the page's panel withheld note", async () => {
    const payload = { ...censusPayloadA(), dataQuality: WITHHELD_DQ } as FactsheetPayload;
    const note = headlineCoverageNote(payload.dataQuality, "cash_settlement", "panel");
    expect(note, "premise: this cause has a panel note").not.toBeNull();
    const { container } = mountView(payload);
    await openAdvanced(container);
    expect(Object.values(greeks(container))).toEqual(["—", "—", "—", "—", "—"]);
    const notes = testId(section(container)!, "panel-withheld-note");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain(note!.text);
  });

  it("a Withheld row whose cause has no panel note: the fixed sentence stands in", async () => {
    const payload = {
      ...censusPayloadA(),
      dataQuality: { ...WITHHELD_DQ, headlineWithheldCause: "failed" },
    } as FactsheetPayload;
    expect(headlineCoverageNote(payload.dataQuality, "cash_settlement", "panel")).toBeNull();
    const { container } = mountView(payload);
    await openAdvanced(container);
    expect(Object.values(greeks(container))).toEqual(["—", "—", "—", "—", "—"]);
    const reason = testId(section(container)!, "greeks-reason");
    expect(reason).toHaveLength(1);
    expect(reason[0].textContent).toBe("Benchmark greeks are withheld for this record, as the headline figures above are.");
  });

  it("no comparator on a USD record: the grid is replaced by the one line", async () => {
    const { container } = mountView(censusPayloadC());
    await openAdvanced(container);
    const line = testId(section(container)!, "greeks-no-comparator");
    expect(line).toHaveLength(1);
    expect(line[0].textContent).toBe(
      "No comparator is selected, so no benchmark greeks are shown. Choose BTC or SPX under Comparator.",
    );
    expect(section(container)!.querySelector("figure[data-testid='greeks-figure'] dl")).toBeNull();
    expect(section(container)!.querySelector("figure[data-testid='greeks-figure'] h3")?.textContent).toBe("Benchmark greeks");
  });

  it("a comparator is selected but the block carries neither a joint nor a floor verdict: the grid says so, never that no comparator is selected", async () => {
    const base = censusPayloadA();
    const block = { ...base.comparators.btc, joint: null, jointWithheld: undefined };
    const payload = { ...base, comparators: { ...base.comparators, btc: block } } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    expect(testId(section(container)!, "greeks-no-comparator")).toHaveLength(0);
    const line = testId(section(container)!, "greeks-unavailable");
    expect(line).toHaveLength(1);
    expect(line[0].textContent).toBe("No benchmark greeks are computed against BTC for this record.");
  });
});

// ---------------------------------------------------------------------------------------------
// Task 2: Net & gross exposure and Turnover
// ---------------------------------------------------------------------------------------------

/** Three snapshots: day 0, day 1 and day 11. A time-proportional axis puts the third ten times as far from the second as the second is from the first. */
const EXPOSURE_POINTS = [
  { date: "2026-03-01", gross: 3_141_592.5, net: 1_000_000.25 },
  { date: "2026-03-02", gross: 3_500_000.5, net: 2_718_281.25 },
  { date: "2026-03-12", gross: 3_333_333.5, net: -500_000.75 },
];
const TURNOVER_POINTS = [
  { date: "2026-03-01", value: 0.05 },
  { date: "2026-03-02", value: 0.1 },
  { date: "2026-03-12", value: 0.125 },
];

const SERIES: PanelSeries = {
  exposure: { state: "present", points: EXPOSURE_POINTS },
  turnover: { state: "present", points: TURNOVER_POINTS },
};

function withSeries(base: FactsheetPayload, panelSeries: PanelSeries | undefined): FactsheetPayload {
  return { ...base, ...(panelSeries ? { panelSeries } : {}) } as FactsheetPayload;
}

const figure = (container: HTMLElement, id: "exposure-figure" | "turnover-figure") =>
  section(container)!.querySelector<HTMLElement>(`figure[data-testid="${id}"]`)!;

/** The `x` of each vertex of a polyline. */
function xs(polyline: Element): number[] {
  return polyline
    .getAttribute("points")!
    .trim()
    .split(/\s+/)
    .map((pair) => Number(pair.split(",")[0]));
}

describe("Net & gross exposure: a static, time-proportional chart", () => {
  it("draws gross dashed and net solid, with the third point ten times as far from the second as the second from the first, and a caption of the latest values", async () => {
    const { container } = mountView(withSeries(censusPayloadA(), SERIES));
    await openAdvanced(container);
    const fig = figure(container, "exposure-figure");
    expect(fig.querySelector("h3")?.textContent).toBe("Net & gross exposure");
    const gross = fig.querySelector('polyline[data-series="gross"]')!;
    const net = fig.querySelector('polyline[data-series="net"]')!;
    expect(gross.getAttribute("stroke-dasharray")).toBe("6 3");
    expect(gross.getAttribute("stroke")).toBe("var(--color-text-secondary)");
    expect(net.getAttribute("stroke-dasharray")).toBeNull();
    expect(net.getAttribute("stroke")).toBe("var(--color-accent)");
    for (const line of [gross, net]) {
      const [x1, x2, x3] = xs(line);
      expect(x2).toBeGreaterThan(x1);
      expect(Math.abs(x3 - x2 - 10 * (x2 - x1))).toBeLessThan(1);
    }
    expect(fig.querySelector('[data-testid="exposure-caption"]')?.textContent).toBe(
      "Latest Mar 12, 2026: gross $3,333,334 · net -$500,001.",
    );
    const chart = fig.querySelector('[data-testid="static-series-chart"]')!;
    expect(chart.getAttribute("aria-label")).toMatch(/^Net & gross exposure, /);
    expect(chart.getAttribute("role")).toBe("img");
    // Static: not in the tab order and nothing focusable inside it.
    expect(chart.getAttribute("tabindex")).toBeNull();
    expect(fig.querySelector("[tabindex]")).toBeNull();
    expect(within(fig).getByText("Gross")).toBeTruthy();
    expect(within(fig).getByText("Net")).toBeTruthy();
  });

  it("while a range is selected both title rows carry the Full history note", async () => {
    function Zoom() {
      const { setXRange } = useXRange();
      return (
        <button data-testid="zoom" onClick={() => setXRange([100, 400])}>
          zoom
        </button>
      );
    }
    const payload = withSeries(censusPayloadA(), SERIES);
    const { container } = render(
      <FactsheetProvider payload={payload} persist={false}>
        <Zoom />
        <FactsheetBody payload={payload} layout="document" hideHeader hideFooter />
      </FactsheetProvider>,
    );
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector('[data-testid="scope-note"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-testid="zoom"]')!);
    await waitFor(() =>
      expect(figure(container, "exposure-figure").querySelector('[data-testid="scope-note"]')?.textContent).toBe(
        "Full history",
      ),
    );
    expect(figure(container, "turnover-figure").querySelector('[data-testid="scope-note"]')?.textContent).toBe(
      "Full history",
    );
  });
});

describe("Turnover: a static chart from zero", () => {
  it("draws from 0.0% with a subtitle, a caption and a note that all name peak gross exposure, whatever the flags say", async () => {
    const { container } = mountView(withSeries(censusPayloadA(), SERIES));
    await openAdvanced(container);
    const fig = figure(container, "turnover-figure");
    expect(fig.querySelector("h3")?.textContent).toBe("Turnover");
    expect(fig.querySelector("header p")?.textContent).toBe("Daily turnover as a percent of peak gross exposure.");
    expect(fig.querySelectorAll("polyline")).toHaveLength(1);
    expect(Array.from(fig.querySelectorAll("svg text")).map((t) => t.textContent)).toContain("0.0%");
    expect(fig.querySelector('[data-testid="turnover-caption"]')?.textContent).toBe(
      "Latest Mar 12, 2026: 12.5% of peak gross exposure.",
    );
    // The note no longer depends on any data-quality flag: nothing in the payload carries one.
    expect(fig.textContent).toContain(
      "Approximate: turnover is measured against peak gross exposure, not against the account balance.",
    );
    expect(fig.querySelector('[data-testid="static-series-chart"]')?.getAttribute("aria-label")).toMatch(/^Turnover, /);
  });

  it("an absent turnover series shows its cause and no approximation note", async () => {
    const absent: PanelSeries = {
      exposure: SERIES.exposure,
      turnover: { state: "absent", cause: "not_stored" },
    };
    const { container } = mountView(withSeries(censusPayloadA(), absent));
    await openAdvanced(container);
    const fig = figure(container, "turnover-figure");
    expect(fig.textContent).not.toContain("Approximate:");
    expect(fig.querySelector('[data-testid="static-series-chart"]')).toBeNull();
  });

  it("a series with too few points shows its own line and no approximation note", async () => {
    const few: PanelSeries = {
      exposure: SERIES.exposure,
      turnover: { state: "present", points: [{ date: "2026-03-01", value: 0.05 }] },
    };
    const { container } = mountView(withSeries(censusPayloadA(), few));
    await openAdvanced(container);
    const fig = figure(container, "turnover-figure");
    expect(fig.querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(TURNOVER_WHY.too_few_points);
    expect(fig.textContent).not.toContain("Approximate:");
    expect(fig.querySelector('[data-testid="static-series-chart"]')).toBeNull();
  });

  it("a failed read shows its own line and no approximation note", async () => {
    const failed: PanelSeries = {
      exposure: SERIES.exposure,
      turnover: { state: "read_failed" },
    };
    const { container } = mountView(withSeries(censusPayloadA(), failed));
    await openAdvanced(container);
    const fig = figure(container, "turnover-figure");
    expect(fig.querySelector('[data-testid="series-read-error"]')?.textContent).toBe(
      "Turnover could not be read. Reload the page to try again.",
    );
    expect(fig.textContent).not.toContain("Approximate:");
  });
});

describe("Exposure and Turnover: every absent series says why, by cause", () => {
  it("a CSV record with no series: the CSV sentence for each figure", async () => {
    const csv = censusPayloadC();
    expect(csv.panelSeries).toBeUndefined();
    const { container } = mountView(csv);
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure");
    const tu = figure(container, "turnover-figure");
    expect(ex.querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(EXPOSURE_WHY.csv);
    expect(tu.querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(TURNOVER_WHY.csv);
    // The header stays; no chart, no empty frame.
    expect(ex.querySelector("h3")?.textContent).toBe("Net & gross exposure");
    expect(ex.querySelector('[data-testid="static-series-chart"]')).toBeNull();
    expect(tu.querySelector('[data-testid="static-series-chart"]')).toBeNull();
  });

  it("a composite record (the builder tags it ingestSource csv): the not-stored sentences, never the CSV upload claim", async () => {
    const composite = { ...censusPayloadC(), dataQuality: { composite: true } } as unknown as FactsheetPayload;
    expect(composite.ingestSource).toBe("csv");
    expect(composite.panelSeries).toBeUndefined();
    const { container } = mountView(composite);
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent;
    const tu = figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent;
    expect(ex).toBe(EXPOSURE_WHY.not_stored);
    expect(tu).toBe(TURNOVER_WHY.not_stored);
    expect(ex).not.toMatch(/CSV/);
    expect(tu).not.toMatch(/CSV/);
  });

  it("an API record with no panelSeries on the payload: the not-stored sentences", async () => {
    const { container } = mountView(censusPayloadA());
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.not_stored,
    );
    expect(figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.not_stored,
    );
  });

  // Phase 286 SFH-M5: a failed writer is not "never stored".
  const writerFailed = (base: FactsheetPayload): FactsheetPayload =>
    ({ ...base, dataQuality: { composite: false, positionMetricsFailed: true } }) as FactsheetPayload;

  it("a record whose writer failed on the last run says so for each figure, in the muted say-why style", async () => {
    const { container } = mountView(writerFailed(censusPayloadA()));
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]');
    const tu = figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]');
    expect(ex?.textContent).toBe("Net and gross exposure could not be computed on the last run.");
    expect(tu?.textContent).toBe("Turnover could not be computed on the last run.");
    expect(ex?.className).toContain("text-text-muted");
    expect(tu?.className).not.toContain("text-warning");
    expect(figure(container, "exposure-figure").querySelector('[data-testid="series-read-error"]')).toBeNull();
  });

  it("the writer-failed sentence replaces only the not-stored cause: a CSV record and a short series keep theirs", async () => {
    const csv = mountView(writerFailed(censusPayloadC()));
    await openAdvanced(csv.container);
    expect(figure(csv.container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.csv,
    );
    expect(figure(csv.container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.csv,
    );
    csv.unmount();
    const ps: PanelSeries = {
      exposure: { state: "absent", cause: "too_few_points" },
      turnover: { state: "absent", cause: "legacy_rows" },
    };
    const short = mountView(withSeries(writerFailed(censusPayloadA()), ps));
    await openAdvanced(short.container);
    expect(figure(short.container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.too_few_points,
    );
    expect(figure(short.container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.legacy_rows,
    );
  });

  // Phase 286 SFH2-F1: a refusal (an unverifiable contract value) is not a failure and not "never stored".
  const refused = (base: FactsheetPayload): FactsheetPayload =>
    ({ ...base, dataQuality: { composite: false, panelInverseLegUnsupported: true } }) as FactsheetPayload;

  it("a record whose writer refused the panels says why for each figure, in the muted say-why style", async () => {
    const { container } = mountView(refused(censusPayloadA()));
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]');
    const tu = figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]');
    expect(ex?.textContent).toBe(
      "Net and gross exposure isn\u2019t computed for this strategy: it holds contracts whose US-dollar value can\u2019t be verified.",
    );
    expect(tu?.textContent).toBe(
      "Turnover isn\u2019t computed for this strategy: it holds contracts whose US-dollar value can\u2019t be verified.",
    );
    expect(ex?.className).toContain("text-text-muted");
    expect(tu?.className).not.toContain("text-warning");
  });

  it("the refusal sentence replaces only the not-stored cause: a CSV record and a short series keep theirs", async () => {
    const csv = mountView(refused(censusPayloadC()));
    await openAdvanced(csv.container);
    expect(figure(csv.container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.csv,
    );
    expect(figure(csv.container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.csv,
    );
    csv.unmount();
    const ps: PanelSeries = {
      exposure: { state: "absent", cause: "too_few_points" },
      turnover: { state: "absent", cause: "legacy_rows" },
    };
    const short = mountView(withSeries(refused(censusPayloadA()), ps));
    await openAdvanced(short.container);
    expect(figure(short.container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.too_few_points,
    );
    expect(figure(short.container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.legacy_rows,
    );
  });

  it("if both flags were ever set, the write-failed sentence wins", async () => {
    const both = {
      ...censusPayloadA(),
      dataQuality: { composite: false, positionMetricsFailed: true, panelInverseLegUnsupported: true },
    } as FactsheetPayload;
    const { container } = mountView(both);
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      "Net and gross exposure could not be computed on the last run.",
    );
    expect(figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      "Turnover could not be computed on the last run.",
    );
  });

  it("too few points, and legacy turnover rows, each name their own cause", async () => {
    const ps: PanelSeries = {
      exposure: { state: "absent", cause: "too_few_points" },
      turnover: { state: "absent", cause: "legacy_rows" },
    };
    const { container } = mountView(withSeries(censusPayloadA(), ps));
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.too_few_points,
    );
    expect(figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.legacy_rows,
    );
  });

  it("a present series with fewer than 2 points on real days says so, never an empty chart", async () => {
    const ps: PanelSeries = {
      exposure: { state: "present", points: [{ date: "not-a-day", gross: 1, net: 1 }, { date: "2026-03-01", gross: 2, net: 2 }] },
      turnover: { state: "present", points: [{ date: "x", value: 0.1 }, { date: "y", value: 0.2 }] },
    };
    const { container } = mountView(withSeries(censusPayloadA(), ps));
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(
      EXPOSURE_WHY.too_few_points,
    );
    expect(figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')?.textContent).toBe(
      TURNOVER_WHY.too_few_points,
    );
  });
});

describe("Exposure and Turnover: a failed read is not an absence (UI-SPEC state precedence, T-283-17)", () => {
  it("read_failed prints the amber could-not-be-read line, never a not-stored sentence", async () => {
    const ps: PanelSeries = { exposure: { state: "read_failed" }, turnover: { state: "read_failed" } };
    const { container } = mountView(withSeries(censusPayloadA(), ps));
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure").querySelector('[data-testid="series-read-error"]')!;
    const tu = figure(container, "turnover-figure").querySelector('[data-testid="series-read-error"]')!;
    expect(ex.textContent).toBe("Net and gross exposure could not be read. Reload the page to try again.");
    expect(tu.textContent).toBe("Turnover could not be read. Reload the page to try again.");
    expect(ex.className).toContain("text-warning");
    expect(tu.className).toContain("text-warning");
    expect(figure(container, "exposure-figure").querySelector('[data-testid="exposure-say-why"]')).toBeNull();
    expect(figure(container, "turnover-figure").querySelector('[data-testid="turnover-say-why"]')).toBeNull();
  });
});

describe("Exposure: the dollar gate (194 D-22, founder ruling 2026-12-09), end to end through withViewerAum", () => {
  it("a viewer without AUM sees the gated line and not one seeded exposure number, while turnover still draws", async () => {
    const stripped = withViewerAum(withSeries(censusPayloadA(), SERIES), false);
    expect(stripped.panelSeries?.exposure).toEqual({ state: "gated" });
    const { container } = mountView(stripped);
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure");
    expect(ex.querySelector('[data-testid="dollar-gate-line"]')?.textContent).toBe(
      "Exposure in dollars is shown to allocators and to the strategy's manager.",
    );
    expect(ex.querySelector('[data-testid="static-series-chart"]')).toBeNull();
    expect(ex.querySelector("polyline")).toBeNull();
    // The exposure figure's whole markup, and the whole section's visible text (the turnover chart's
    // SVG coordinates are long decimals that can contain any digit run, so its markup is not searched).
    const dom = `${ex.innerHTML} ${section(container)!.textContent}`;
    expect(section(container)!.textContent).not.toContain("$");
    for (const seeded of ["3141592", "3,141,592", "3500000", "3,500,000", "2718281", "2,718,281", "3333333", "3,333,333", "500000", "500,000", "1000000", "1,000,000"]) {
      expect(dom, `the DOM carries ${seeded}`).not.toContain(seeded);
    }
    expect(figure(container, "turnover-figure").querySelector("polyline")).not.toBeNull();
  });

  it("an allowed viewer (the same payload, not stripped) sees the chart", async () => {
    const { container } = mountView(withViewerAum(withSeries(censusPayloadA(), SERIES), true));
    await openAdvanced(container);
    expect(figure(container, "exposure-figure").querySelector("polyline")).not.toBeNull();
    expect(figure(container, "exposure-figure").querySelector('[data-testid="dollar-gate-line"]')).toBeNull();
  });

  it("absent is decided before gated: a stripped record with no stored series is told so, never that the figure is shown to allocators", async () => {
    const ps: PanelSeries = { exposure: { state: "absent", cause: "not_stored" }, turnover: SERIES.turnover };
    const stripped = withViewerAum(withSeries(censusPayloadA(), ps), false);
    const { container } = mountView(stripped);
    await openAdvanced(container);
    const ex = figure(container, "exposure-figure");
    expect(ex.querySelector('[data-testid="exposure-say-why"]')?.textContent).toBe(EXPOSURE_WHY.not_stored);
    expect(ex.querySelector('[data-testid="dollar-gate-line"]')).toBeNull();
  });
});

describe("Exposure and Turnover: the unit views", () => {
  function nativeWithUsdView(): FactsheetPayload {
    const usd = { ...censusPayloadA(), returnsUnit: "USD", convertedFrom: "BTC", activeComparator: "none", panelSeries: SERIES } as FactsheetPayload;
    return {
      ...censusPayloadA(),
      returnsUnit: "BTC",
      activeComparator: "none",
      panelSeries: SERIES,
      usdView: {
        payload: usd,
        convertedFrom: "BTC",
        usdStart: "2025-01-01",
        usdEnd: "2026-04-30",
        leadingHole: false,
        unpricedDays: [],
        removedReturns: 0,
      },
    } as FactsheetPayload;
  }

  it("both figures read the same before and after the toggle to USD", async () => {
    const { container } = mountView(nativeWithUsdView());
    await openAdvanced(container);
    const before = [figure(container, "exposure-figure").textContent, figure(container, "turnover-figure").textContent];
    expect(before[0]).toContain("Latest Mar");
    expect(before[1]).toContain("Latest Mar");
    const toggle = container.querySelector<HTMLElement>('[data-testid="factsheet-unit-toggle"]')!;
    fireEvent.click(within(toggle).getByRole("button", { name: "USD" }));
    await waitFor(() =>
      expect(within(toggle).getByRole("button", { name: "USD" }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() => expect(section(container)).not.toBeNull());
    expect([figure(container, "exposure-figure").textContent, figure(container, "turnover-figure").textContent]).toEqual(before);
  });

  it("the greeks carry the rail's own per-view reason in the native view and in the USD view", async () => {
    const { container } = mountView(nativeWithUsdView());
    await openAdvanced(container);
    const railReason = () =>
      testId(container, "joint-floor-reason").find((el) => !section(container)!.contains(el))?.textContent;
    const panelReason = () => testId(section(container)!, "greeks-reason")[0]?.textContent;
    const nativeReason = panelReason();
    expect(nativeReason).toBeTruthy();
    expect(nativeReason).toBe(railReason());
    const toggle = container.querySelector<HTMLElement>('[data-testid="factsheet-unit-toggle"]')!;
    fireEvent.click(within(toggle).getByRole("button", { name: "USD" }));
    await waitFor(() =>
      expect(within(toggle).getByRole("button", { name: "USD" }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() => expect(section(container)).not.toBeNull());
    // The USD view's returns were converted: its sentence differs from the native one, and is still the rail's.
    expect(panelReason()).toBeTruthy();
    expect(panelReason()).toBe(railReason());
    expect(panelReason()).not.toBe(nativeReason);
  });
});

// ---------------------------------------------------------------------------------------------
// Phase 283 plan 10 (UPKP-02, UI-SPEC Figure 5) - Rolling correlation (90d) with BTC.
//
// WHY these arms exist: the title names BTC and the chart is pinned to the BTC block, so the figure
// must read the same whatever comparator the picker holds, and every absence must name the cause
// that actually applies. The expensive regression is a figure drawn from too few paired days (an
// off-by-one on the draw rule) or an absence line naming the wrong cause (a native-unit record told
// "short history"). One rule, W + 1 paired days (W = BENCHMARK_ROLLING_WINDOW_DAYS), decides both
// the draw and the short-history line, so the boundary arms sit exactly on it.
// ---------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const CORR_STRATEGY = {
  id: "s-283-10-corr",
  name: "Correlation Fixture",
  types: ["quant"],
  markets: ["crypto"],
  computedAt: "2026-09-30T00:00:00Z",
  trustTier: null,
  assetClass: "crypto",
  ingestSource: "api" as const,
};

/** An API record of `n` days whose BTC closes start the day before, so every interval pairs with BTC. */
function buildBtcPaired(n: number, over: { flatStrategy?: boolean; sparse?: boolean } = {}): FactsheetPayload {
  const start = "2026-01-05";
  const rows: DailyReturn[] = Array.from({ length: n }, (_, i) => ({
    date: addDays(start, i),
    value: over.flatStrategy ? 0.001 : ((i % 7) - 3) / 1000,
  }));
  // `sparse`: BTC closes only on two consecutive days out of every ten, so one interval in ten pairs
  // and no 90-day window holds more than 9 paired days (below MIN_PAIRED_OBSERVATIONS).
  const btc: DailyPrice[] = Array.from({ length: n + 1 }, (_, i) => ({
    date: addDays(start, i - 1),
    close: 90000 + ((i * 37) % 11) * 250,
  })).filter((_, i) => !over.sparse || i % 10 <= 1);
  const opt: BenchmarkPricesOpt = { prices: btc, through: btc[btc.length - 1].date, dropped: [] };
  const payload = buildFactsheetPayload(CORR_STRATEGY, rows, { benchmarkPrices: opt });
  if (!payload) throw new Error("fixture must build a payload");
  return payload;
}

/** The Rolling correlation figure inside the mounted section, found by its title. */
function corrFigure(container: HTMLElement): HTMLElement {
  const root = section(container);
  expect(root, "#factsheet-exposure did not render").not.toBeNull();
  const fig = Array.from(root!.querySelectorAll<HTMLElement>("figure")).find(
    (f) => f.querySelector("h3")?.textContent === "Rolling correlation (90d) with BTC",
  );
  expect(fig, "the Rolling correlation figure did not render").toBeDefined();
  return fig!;
}

const ACCENT_LINE = 'path[stroke="var(--color-accent)"]';
const sayWhy = (fig: HTMLElement) => fig.querySelector('[data-testid="correlation-say-why"]')?.textContent;

describe("Rolling correlation with BTC: draws from the BTC block whatever comparator is active", () => {
  it("census payload with SPX active: a TimeSeriesChart draws, titled and subtitled for BTC", async () => {
    const payload = { ...censusPayloadA(), activeComparator: "spx" } as FactsheetPayload;
    expect(payload.comparators.btc.rollingCorrPaired).toBeGreaterThanOrEqual(91);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(fig.querySelector("h3")?.textContent).toBe("Rolling correlation (90d) with BTC");
    expect(fig.textContent).toContain("Pearson correlation of daily returns with BTC over a rolling 90-day window");
    expect(fig.querySelectorAll(ACCENT_LINE).length).toBeGreaterThan(0);
    expect(sayWhy(fig)).toBeUndefined();
  });

  it("with no comparator selected the figure still draws (it is BTC-pinned)", async () => {
    const payload = { ...censusPayloadA(), activeComparator: "none" } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    expect(corrFigure(container).querySelectorAll(ACCENT_LINE).length).toBeGreaterThan(0);
  });

  it("sits after Turnover and before Benchmark greeks", async () => {
    const { container } = mountView(censusPayloadA());
    await openAdvanced(container);
    const h3s = Array.from(section(container)!.querySelectorAll("h3")).map((h) => h.textContent ?? "");
    const turnover = h3s.indexOf("Turnover");
    const corr = h3s.indexOf("Rolling correlation (90d) with BTC");
    const greeksAt = h3s.findIndex((t) => t.startsWith("Benchmark greeks"));
    expect(turnover).toBeGreaterThanOrEqual(0);
    expect(corr).toBeGreaterThan(turnover);
    expect(greeksAt).toBeGreaterThan(corr);
  });
});

describe("Rolling correlation with BTC: the say-why ladder, first match wins", () => {
  it("BTC prices unavailable: says so under the kept header", async () => {
    const base = censusPayloadA();
    const payload = {
      ...base,
      comparators: { ...base.comparators, btc: { ...base.comparators.btc, summary: null, rollingCorr: undefined, rollingCorrPaired: undefined } },
    } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(sayWhy(fig)).toBe("BTC benchmark prices are unavailable for this record.");
    expect(fig.querySelectorAll(ACCENT_LINE)).toHaveLength(0);
    expect(fig.textContent).toContain("rolling 90-day window");
  });

  it("60 paired days: names the 91-day need and the record's own count", async () => {
    const payload = buildBtcPaired(60);
    expect(payload.comparators.btc.rollingCorrPaired).toBe(60);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(sayWhy(fig)).toBe(
      "Not enough history for the 90-day rolling correlation: it needs 91 days paired with BTC, and this record has 60.",
    );
    expect(fig.querySelectorAll(ACCENT_LINE)).toHaveLength(0);
  });

  it("90 paired days is one short: the short-history line, no chart", async () => {
    const payload = buildBtcPaired(90);
    expect(payload.comparators.btc.rollingCorrPaired).toBe(90);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(sayWhy(fig)).toContain("and this record has 90.");
    expect(fig.querySelectorAll(ACCENT_LINE)).toHaveLength(0);
  });

  it("91 paired days is enough: the chart draws and no line stands in for it", async () => {
    const payload = buildBtcPaired(91);
    expect(payload.comparators.btc.rollingCorrPaired).toBe(91);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(fig.querySelectorAll(ACCENT_LINE).length).toBeGreaterThan(0);
    expect(sayWhy(fig)).toBeUndefined();
  });

  it("a native-unit record is told why it is not paired, in the native view and in the USD view, ahead of every other rung", async () => {
    const usd = { ...censusPayloadA(), returnsUnit: "USD", convertedFrom: "BTC", activeComparator: "none" } as FactsheetPayload;
    const native = {
      ...censusPayloadA(),
      returnsUnit: "BTC",
      activeComparator: "none",
      usdView: {
        payload: usd,
        convertedFrom: "BTC",
        usdStart: "2025-01-01",
        usdEnd: "2026-04-30",
        leadingHole: false,
        unpricedDays: [],
        removedReturns: 0,
      },
    } as FactsheetPayload;
    // The BTC block here is fully drawable: only the native-unit rung can keep the chart away.
    expect(native.comparators.btc.rollingCorrPaired).toBeGreaterThanOrEqual(91);
    const { container } = mountView(native);
    await openAdvanced(container);
    expect(sayWhy(corrFigure(container))).toBe("Not paired with BTC: returns are in BTC.");
    expect(corrFigure(container).querySelectorAll(ACCENT_LINE)).toHaveLength(0);
    const toggle = container.querySelector<HTMLElement>('[data-testid="factsheet-unit-toggle"]')!;
    fireEvent.click(within(toggle).getByRole("button", { name: "USD" }));
    await waitFor(() =>
      expect(within(toggle).getByRole("button", { name: "USD" }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() => expect(section(container)).not.toBeNull());
    expect(sayWhy(corrFigure(container))).toBe("Not paired with BTC: returns are converted from BTC.");
  });

  it("W + 1 or more paired days but no finite value: says it is not computed (a flat strategy leg)", async () => {
    const payload = buildBtcPaired(120, { flatStrategy: true });
    expect(payload.comparators.btc.rollingCorrPaired).toBe(120);
    expect(payload.comparators.btc.rollingCorr?.some((v) => v != null)).toBe(false);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(sayWhy(fig)).toBe("Rolling correlation with BTC is not computed for this strategy.");
    expect(fig.querySelectorAll(ACCENT_LINE)).toHaveLength(0);
  });

  it("W + 1 or more paired days in total but every window under the floor: not computed, never a chart of plus or minus 1", async () => {
    const payload = buildBtcPaired(1000, { sparse: true });
    expect(payload.comparators.btc.rollingCorrPaired).toBe(100);
    expect(payload.comparators.btc.rollingCorr?.some((v) => v != null)).toBe(false);
    const { container } = mountView(payload);
    await openAdvanced(container);
    const fig = corrFigure(container);
    expect(sayWhy(fig)).toBe("Rolling correlation with BTC is not computed for this strategy.");
    expect(fig.querySelectorAll(ACCENT_LINE)).toHaveLength(0);
  });
});
