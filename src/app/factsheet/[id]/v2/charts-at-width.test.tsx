/** @vitest-environment jsdom */
/**
 * Phase 313 (DP B4, S1, S9): every factsheet chart is drawn at the width of its own box, so a label
 * set at 10 px is read at 10 px on a phone, a tablet and a desktop.
 *
 * Why it matters: the charts used to be 880-unit drawings scaled to the screen, which left the equity
 * chart's axis at 4 px on a phone and the signature charts at 5 px on a full desktop. jsdom has no
 * layout, so the svg's box is given here; what is checked is what a reader sees at that box:
 *   - one drawing unit is one CSS pixel, and the height does not depend on the width;
 *   - no text under 10 px, none cut by the svg's edge, and no two labels of one row touching.
 * The e2e spec measures the same in a real browser.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { PRINT_CHART_W } from "@/components/ResponsiveChartFrame";
import { FactsheetProvider } from "./factsheet-context";
import { BasisProvider } from "./basis-context";
import { CorrelationStripPanel, CorrelationsMatrixPanel, EndOfYearBarsPanel, QuantileBoxPlotPanel } from "./DistributionPanels";
import { SignaturesSection } from "./SignaturePanels";
import { CrossSignaturesSection } from "./CrossSignaturePanels";
import { HistogramChart } from "./HistogramChart";
import { LazyMount } from "./LazyMount";
import { MasterBrush } from "./MasterBrush";
import { BootstrapCIPanel, StreakDistributionPanel } from "./AnalyticalPanels";
import { StaticSeriesChart } from "./StaticSeriesChart";
import { TimeSeriesChart } from "./TimeSeriesChart";
import { CHART_CONFIGS } from "./chart-configs";

// The chart column at 390, 768, 1024 (two columns) and 1440 px, and half of it for paired charts.
const WIDTHS = [300, 358, 442, 516, 720, 932];

/** Six years of days whose swings are large enough to give long labels and ten real drawdowns. */
function payload(days: number, start = Date.UTC(2020, 10, 20)): FactsheetPayload {
  const p = buildFactsheetPayload(
    {
      id: "charts-at-width",
      name: "A Strategy With A Name Longer Than Twenty-Seven Characters",
      types: ["test"],
      markets: ["crypto"],
      computedAt: "2026-12-20T00:00:00Z",
      trustTier: null,
      assetClass: "crypto",
      ingestSource: "api",
    },
    Array.from({ length: days }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: Math.sin(i / 9) * 0.02 + Math.cos(i / 41) * 0.012 + 0.0008,
    })),
  );
  if (!p) throw new Error("fixture must build");
  return p;
}
const LONG = payload(2190);
const TWO_YEARS = payload(760);

let boxW = 0;
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0 });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ left: 0, top: 0, right: boxW, bottom: 100, width: boxW, height: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mount = (node: React.ReactElement, p: FactsheetPayload) =>
  render(
    <FactsheetProvider payload={p} persist={false}>
      <BasisProvider>{node}</BasisProvider>
    </FactsheetProvider>,
  );

type Box = { text: string; x0: number; x1: number; y: number };
/** The estimated box of every text the svg draws (Geist Mono advances 0.6 em). */
function textBoxes(svg: Element): Box[] {
  return Array.from(svg.querySelectorAll("text")).map((t) => {
    const text = t.textContent ?? "";
    const w = text.length * Number(t.getAttribute("font-size")) * 0.6;
    const x = Number(t.getAttribute("x"));
    const anchor = t.getAttribute("text-anchor") ?? "start";
    const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    return { text, x0, x1: x0 + w, y: Number(t.getAttribute("y")) };
  });
}

const STATIC = (
  <StaticSeriesChart
    ariaLabel="static"
    formatY={(v) => `${(v * 100).toFixed(0)}%`}
    series={[{ key: "a", stroke: "accent", points: Array.from({ length: 40 }, (_, i) => ({ date: new Date(Date.UTC(2023, i, 9)).toISOString().slice(0, 10), value: Math.sin(i) })) }]}
  />
);
const PANELS: [string, React.ReactElement][] = [
  ["end-of-year bars", <EndOfYearBarsPanel key="1" fullHistoryWithheld={false} />],
  ["quantile box", <QuantileBoxPlotPanel key="2" />],
  ["correlation strip", <CorrelationStripPanel key="3" />],
  ["signatures", <SignaturesSection key="4" />],
  ["cross signatures", <CrossSignaturesSection key="5" />],
  ["histogram", <HistogramChart key="6" />],
  ["timeline", <MasterBrush key="7" />],
  ["streaks", <StreakDistributionPanel key="8" />],
  ["bootstrap", <BootstrapCIPanel key="9" wholeRecordWithheld={false} />],
  ["static series", STATIC],
  ...CHART_CONFIGS.map((c): [string, React.ReactElement] => [`time series ${c.key}`, <TimeSeriesChart key={c.key} config={c} />]),
];

function problemsAt(node: React.ReactElement, p: FactsheetPayload, w: number): { problems: string[]; heights: string[] } {
  boxW = w;
  const { container, unmount } = mount(node, p);
  const problems: string[] = [];
  const heights: string[] = [];
  const svgs = Array.from(container.querySelectorAll("svg"));
  for (const svg of svgs) {
    const [, , vw, vh] = (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
    const who = `${svg.getAttribute("aria-label")} at ${w}`;
    heights.push(`${vh}`);
    if (vw !== w) problems.push(`${who}: drawn ${vw} wide`);
    if (svg.style.height !== `${vh}px`) problems.push(`${who}: box height ${svg.style.height}, drawn ${vh}`);
    for (const t of svg.querySelectorAll("text")) {
      if (Number(t.getAttribute("font-size")) < 10) problems.push(`${who}: "${t.textContent}" under 10 px`);
    }
    const boxes = textBoxes(svg);
    for (const [i, a] of boxes.entries()) {
      if (a.x0 < -0.5 || a.x1 > w + 0.5) problems.push(`${who}: "${a.text}" cut (${a.x0.toFixed(1)}..${a.x1.toFixed(1)})`);
      for (const b of boxes.slice(i + 1)) {
        if (Math.abs(a.y - b.y) < 9 && a.x0 < b.x1 && b.x0 < a.x1) problems.push(`${who}: "${a.text}" touches "${b.text}"`);
      }
    }
  }
  unmount();
  return { problems, heights };
}

describe("every factsheet chart is drawn at its own width", () => {
  for (const [name, node] of PANELS) {
    it(`${name}: 10 px text, nothing cut, nothing touching, one height at every width`, () => {
      const problems: string[] = [];
      let drawn = 0;
      for (const p of [LONG, TWO_YEARS]) {
        const seen = new Set<string>();
        for (const w of WIDTHS) {
          const r = problemsAt(node, p, w);
          problems.push(...r.problems);
          seen.add(r.heights.join());
          drawn += r.heights.length;
        }
        if (seen.size !== 1) problems.push(`heights change with the width: ${[...seen].join(" | ")}`);
      }
      expect(problems).toEqual([]);
      expect(drawn, "charts drawn").toBeGreaterThan(0);
    });
  }

  it("the equity chart is 280 px high and the drawdown chart 160 px on a phone", () => {
    boxW = 358;
    for (const [key, h] of [["cumulative", 280], ["underwaterAcc", 160]] as const) {
      const config = CHART_CONFIGS.find((c) => c.key === key);
      if (!config) throw new Error(`no ${key} chart`);
      const { container, unmount } = mount(<TimeSeriesChart config={config} />, LONG);
      expect(container.querySelector("svg")!.getAttribute("viewBox")).toBe(`0 0 358 ${h}`);
      unmount();
    }
  });

  it("the correlation matrix keeps every cell and scrolls instead of shrinking under 52 px", () => {
    boxW = 300;
    const { container } = mount(<CorrelationsMatrixPanel />, LONG);
    const n = LONG.correlationMatrix.labels.length;
    const svg = container.querySelector("svg")!;
    const cells = Array.from(svg.querySelectorAll("rect"));
    expect(cells).toHaveLength(n * n);
    for (const c of cells) expect(Number(c.getAttribute("width"))).toBeGreaterThanOrEqual(50);
    expect(Number(svg.getAttribute("viewBox")!.split(" ")[2])).toBe(parseFloat(svg.style.minWidth));
    // A column name never runs into the next one: 52 px hold about seven mono characters.
    const heads = Array.from(svg.children).filter((c) => c.tagName === "text").map((t) => t.textContent ?? "");
    expect(heads).toHaveLength(n);
    for (const h of heads) expect(h.length, h).toBeLessThanOrEqual(7);
  });
});

describe("a chart on paper", () => {
  it("is redrawn at the printed column's width before the page is laid out, and goes back after", () => {
    boxW = 932;
    const { container } = mount(<TimeSeriesChart config={CHART_CONFIGS[0]} />, LONG);
    const drawn = () => container.querySelector("svg")!.getAttribute("viewBox")!.split(" ")[2];
    expect(drawn()).toBe("932");
    // No act and no await: the browser lays the print out as soon as the listeners return.
    window.dispatchEvent(new Event("beforeprint"));
    expect(drawn()).toBe(String(PRINT_CHART_W));
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(drawn()).toBe("932");
  });

  it("is drawn for paper too when printing is what mounts it", () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    boxW = 358;
    const { container } = mount(<LazyMount><TimeSeriesChart config={CHART_CONFIGS[0]} /></LazyMount>, TWO_YEARS);
    expect(container.querySelector("svg")).toBeNull();
    window.dispatchEvent(new Event("beforeprint"));
    const drawn = () => container.querySelector("svg")!.getAttribute("viewBox")!.split(" ")[2];
    expect(drawn()).toBe(String(PRINT_CHART_W));
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(drawn()).toBe("358");
  });
});

describe("the days before a rolling chart has a value", () => {
  it("are named inside their band, and never over the line beside it", () => {
    const beta = CHART_CONFIGS.find((c) => c.key === "rollingBeta")!;
    const named = (w: number, p: FactsheetPayload) => {
      cleanup();
      boxW = w;
      return mount(<TimeSeriesChart config={beta} />, p).container.textContent!.includes("no value yet");
    };
    expect(named(932, TWO_YEARS)).toBe(true);
    // 90 of 2190 days on a phone is a 13 px band.
    expect(named(358, LONG)).toBe(false);
  });
});

describe("data gap labels", () => {
  const day = (i: number) => TWO_YEARS.dates[i];
  const labels = (at: number[]) => {
    boxW = 932;
    const gaps = at.map((i) => ({ start: day(i - 1), end: day(i - 1), kind: "gap" as const, days: 120 }));
    const { container } = mount(<TimeSeriesChart config={CHART_CONFIGS[0]} />, { ...TWO_YEARS, missingSegments: gaps });
    return Array.from(container.querySelectorAll("text")).filter((t) => t.textContent === "120d — no data").length;
  };

  it("leaves out only a label that would touch one that is drawn", () => {
    // About 51 px apart: the second touches the first, the third touches only the one left out.
    expect(labels([300, 345, 390])).toBe(2);
    cleanup();
    expect(labels([200, 345, 500])).toBe(3);
  });
});

describe("a chart's labels have their own room above the curves", () => {
  /** The highest point a curve reaches, the labels printed at the plot's top, and the curves' own space. */
  function room(key: string, marksSince?: string) {
    boxW = 932;
    const config = CHART_CONFIGS.find((c) => c.key === key)!;
    const { container } = mount(<TimeSeriesChart config={config} />, { ...TWO_YEARS, marksSince });
    const plot = container.querySelector("clipPath rect")!;
    const bottom = Number(plot.getAttribute("y")) + Number(plot.getAttribute("height"));
    const curves = [...container.querySelectorAll('path[stroke^="var(--color-"]')].flatMap((p) =>
      [...(p.getAttribute("d") ?? "").matchAll(/[ML] -?[\d.]+ (-?[\d.]+)/g)].map((m) => Number(m[1])),
    );
    expect(curves.length).toBeGreaterThan(100);
    const labels = [...container.querySelectorAll("svg g[pointer-events='none'] text")]
      .filter((t) => /RECORDED/i.test(t.textContent ?? ""))
      .map((t) => Number(t.getAttribute("y")));
    return { top: Math.min(...curves), labels, curveSpace: bottom - Math.min(...curves) };
  }

  it("keeps the recorded-equity label off the curves and does not squeeze them", () => {
    const plain = room("cumulative");
    cleanup();
    const marked = room("cumulative", TWO_YEARS.dates[600]);
    expect(marked.labels).toHaveLength(1);
    expect(marked.top).toBeGreaterThan(marked.labels[0]);
    expect(marked.curveSpace).toBeCloseTo(plain.curveSpace, 0);
  });

  it("names a rolling chart's average over the days without a value, not on a line", () => {
    boxW = 932;
    for (const config of CHART_CONFIGS.filter((c) => c.showStratAverage)) {
      const { container, unmount } = mount(<TimeSeriesChart config={config} />, TWO_YEARS);
      const band = container.querySelector('rect[fill^="url(#warmup"]')!;
      const label = textBoxes(container.querySelector("svg")!).find((t) => t.text.startsWith("avg "))!;
      expect(label.x1, config.key).toBeLessThanOrEqual(Number(band.getAttribute("x")) + Number(band.getAttribute("width")));
      unmount();
    }
  });
});
