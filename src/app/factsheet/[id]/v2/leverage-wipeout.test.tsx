import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { buildFactsheetPayload, deriveSeriesBundle, fixtureBenchmarkPrices } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { BasisProvider, useBasisSeriesView, windowView } from "./basis-context";
import { CHART_CONFIGS } from "./chart-configs";
import { FactsheetProvider, useXRange } from "./factsheet-context";
import { FactsheetBody } from "./FactsheetView";
import { HistogramChart } from "./HistogramChart";
import { LeverageContext } from "./leverage-context";
import { MasterBrush } from "./MasterBrush";
import { TimeSeriesChart } from "./TimeSeriesChart";

/**
 * D-51 (founder 2026-12-30): "May the calculation stop at -100% on that day?" Yes, the curve ends
 * there, with a line giving the date.
 *
 * At 8x a day of -15% is a loss of 120%, and compounding it made the account negative and then
 * "recover" from below zero. Nothing is left after such a day, so every strategy figure must be the
 * one of a record that ends on it with exactly -100%, and the days after it must be blank. The
 * benchmark is not leveraged and did not end, so its own column stays.
 */
const N = 420;
const W = 260;
const BAD = -0.15;
const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const rows = (n: number, edit: Record<number, number> = {}) =>
  Array.from({ length: n }, (_, i) => ({
    date: day(i),
    value: edit[i] ?? Math.sin(i * 1.3) * 0.004 + Math.cos(i * 0.7) * 0.003 + 0.0008,
  }));
const build = (series: { date: string; value: number }[]) =>
  buildFactsheetPayload(
    {
      id: "wipeout", name: "Wipeout", types: ["test"], markets: ["crypto"],
      computedAt: "2026-12-30T00:00:00Z", trustTier: null, assetClass: "crypto", ingestSource: "api",
    },
    series,
    { benchmarkPrices: fixtureBenchmarkPrices([rows(N)]) },
  )!;

const at = (leverage: number) =>
  function Wrap({ children }: { children: ReactNode }) {
    return (
      <LeverageContext.Provider value={{ leverage, setLeverage: () => {} }}>
        <BasisProvider>{children}</BasisProvider>
      </LeverageContext.Provider>
    );
  };
const viewAt = (p: FactsheetPayload, leverage: number) =>
  renderHook(() => useBasisSeriesView(p), { wrapper: at(leverage) }).result.current;

const RECORD = build(rows(N, { [W]: BAD }));
/** The same record, really ending on the day, leveraged 8x with that day at exactly -100%. */
const ENDED = viewAt(build(rows(W + 1, { [W]: -0.125 })), 8);
const AT8 = viewAt(RECORD, 8);

describe("a leveraged day of -100% or worse", () => {
  it("ends the record that day, on the full date axis", () => {
    expect(AT8.wipedOutOn).toBe(day(W));
    expect(AT8.dates).toEqual(RECORD.dates);
    expect(AT8.strategyReturns[W]).toBe(-1);
    expect(AT8.strategyEquity[W]).toBe(0);
    expect(AT8.strategyDrawdowns[W]).toBe(-1);
    for (const values of [AT8.strategyReturns, AT8.strategyEquity, AT8.strategyDrawdowns]) {
      expect(values).toHaveLength(N);
      expect(values.slice(W + 1).every(Number.isNaN)).toBe(true);
    }
    expect(AT8.strategyRollingVol[W]).not.toBeNull();
    for (const values of [AT8.strategyRollingVol, AT8.strategyRollingSharpe, AT8.strategyRollingSortino]) {
      expect(values).toHaveLength(N);
      expect(values[W - 1]).not.toBeNull();
      expect(values.slice(W + 1).every((v) => v === null)).toBe(true);
    }
  });

  it("loses everything in the headline, the month and the year, and has no Sharpe or Sortino", () => {
    const m = AT8.strategyMetrics;
    expect([m.cum_ret, m.cagr, m.max_dd, m.calmar, m.mtd, m.ytd]).toEqual([-1, -1, -1, -1, -1, -1]);
    expect([m.sharpe, m.sortino]).toEqual([NaN, NaN]);
    expect([AT8.bootstrapCI.sharpe.point, AT8.bootstrapCI.sortino.point]).toEqual([NaN, NaN]);
    // Every other ratio that holds the day, too; the ones before it stay.
    expect([AT8.strategyRollingSharpe[W], AT8.strategyRollingSortino[W]]).toEqual([null, null]);
    expect([AT8.styleDrift!.h2.sharpe, AT8.styleDrift!.h2.sortino]).toEqual([NaN, NaN]);
    expect(AT8.styleDrift!.h1).toEqual(ENDED.styleDrift!.h1);
    expect(m.end).toBe(day(W));
    expect(AT8.monthlyReturns).toEqual(ENDED.monthlyReturns);
    expect(AT8.monthlyReturns.map((y) => y.year)).toEqual(["2024"]); // 260 days: no month of 2025
  });

  it("never pins the stored Sharpe and Sortino, which describe the record that did not end", () => {
    const stored = {
      ...RECORD,
      metricsByBasis: {
        cash_settlement: {
          cumulative_return: 0.4, cagr: 0.3, volatility: 0.2, max_drawdown: -0.2, sharpe: 1.5, sortino: 2, calmar: 1.5,
        },
      },
    } as FactsheetPayload;
    expect(viewAt(stored, 6).strategyMetrics.sharpe).toBe(1.5); // 6 x 15% = 90%: a real 6x record
    expect(viewAt(stored, 8).strategyMetrics.sharpe).toBeNaN();
    expect(viewAt(stored, 8).strategyMetrics.sortino).toBeNaN();
  });

  it("compares with a benchmark over the days up to the loss, as a record that ended there does", () => {
    for (const key of ["btc", "spx"] as const) {
      const got = AT8.comparators[key];
      const want = ENDED.comparators[key];
      expect(got.joint).not.toBeNull();
      expect(got.joint).toEqual(want.joint);
      expect(got.jointAnnualization).toEqual(want.jointAnnualization);
      expect(got.jointSessions).toEqual(want.jointSessions);
      for (const f of ["rollingBeta", "cumVsBench"] as const) {
        expect(got[f]!.slice(0, W + 1)).toEqual(want[f]);
        expect(got[f]!.slice(W + 1).every((v) => v === null)).toBe(true);
      }
    }
    expect(AT8.comparators.btc.rollingCorr!.slice(0, W + 1)).toEqual(ENDED.comparators.btc.rollingCorr);
    expect(AT8.correlations).toEqual(ENDED.correlations);
    expect(AT8.stressWindows).toEqual(ENDED.stressWindows);
  });

  it("leaves the benchmark's own column and lines as they are at 1x, only its vol-match follows", () => {
    for (const key of ["btc", "spx"] as const) {
      const { mtd, ytd, p3m, p6m, p1y, ...own } = AT8.comparators[key].summary!;
      expect(RECORD.comparators[key].summary).toMatchObject(own);
      const ended = ENDED.comparators[key].summary!;
      expect([mtd, ytd, p3m, p6m, p1y]).toEqual([ended.mtd, ended.ytd, ended.p3m, ended.p6m, ended.p1y]);
      expect(mtd).not.toBe(RECORD.comparators[key].summary!.mtd);
      for (const f of ["cumulative", "dailyReturns", "rollingVol", "rollingSharpe", "through"] as const) {
        expect(AT8.comparators[key][f]).toEqual(RECORD.comparators[key][f]);
      }
    }
    const btc = AT8.comparators.btc;
    expect(btc.volMatchedLabel).toBe(`BTC × ${(AT8.strategyMetrics.ann_vol / btc.summary!.ann_vol).toFixed(2)}`);
    expect(AT8.comparators.btc.volMatched!.at(-1)).not.toBeNull();
  });

  it("counts the first of two such days: a second one used to turn the loss into a gain", () => {
    const twice = viewAt(build(rows(N, { [W]: BAD, [W + 40]: BAD })), 8);
    expect(twice.wipedOutOn).toBe(day(W));
    expect(twice.strategyMetrics).toEqual(AT8.strategyMetrics);
  });

  it("starts at exactly -100%, not at -99.99%", () => {
    expect(viewAt(build(rows(N, { [W]: -0.125 })), 8).wipedOutOn).toBe(day(W));
    const close = viewAt(build(rows(N, { [W]: -0.9999 / 8 })), 8);
    expect(close.wipedOutOn).toBeUndefined();
    expect(close.strategyEquity.every((v) => v > 0)).toBe(true);
  });

  it("holds when the first day is the loss", () => {
    const v = viewAt(build(rows(N, { 0: BAD })), 8);
    expect([v.wipedOutOn, v.strategyMetrics.cum_ret, v.strategyEquity.length]).toEqual([day(0), -1, N]);
  });
});

describe("a selected range on such a record", () => {
  it("before the loss: the plain leveraged figures", () => {
    const args = windowView(AT8, 0, W - 1);
    expect(args.withheld).toBeUndefined();
    expect(args.strategyMetrics).toEqual(windowView(viewAt(build(rows(N)), 8), 0, W - 1).strategyMetrics);
  });

  it("across the loss: ends on it, and the benchmark covers the whole range", () => {
    const v = windowView(AT8, 100, W + 50);
    expect([v.strategyMetrics.cum_ret, v.strategyMetrics.end]).toEqual([-1, day(W)]);
    expect(v.strategyMetrics.sharpe).toBeNaN();
    expect(v.dates).toHaveLength(W + 50 - 100 + 1);
    expect(v.comparators.btc.summary!.cum_ret).toBe(windowView(RECORD, 100, W + 50).comparators.btc.summary!.cum_ret);
  });

  it.each([W, W + 1, N - 1])("from day %s on, the loss or later: no figure at all, with its own reason", (from) => {
    const v = windowView(AT8, from, N - 1);
    expect(v.withheld).toBe("after-total-loss");
    expect(v.strategyMetrics.cum_ret).toBeNaN();
  });
});

describe("a record that does not lose everything is untouched", () => {
  it.each([0, 0.5, 1.5, 2, 3, 6])("at %sx it is the plain re-derive", (leverage) => {
    const view = viewAt(RECORD, leverage);
    const plain = deriveSeriesBundle(
      RECORD.strategyReturns.map((r, i) => ({ date: RECORD.dates[i], value: leverage * r })),
      {
        periodsPerYear: RECORD.periodsPerYear!, isArithmetic: false, dayBasis: RECORD.dayBasis, calendarDense: false,
        markets: RECORD.markets, strategyName: RECORD.strategyName, missingSegments: RECORD.missingSegments,
        benchmarkPrices: RECORD.benchmarkPrices!, tinyBaseDays: RECORD.dataQuality?.tinyBaseDays,
        figureRecord: RECORD.figureRecord ?? null, totalRecordSeries: true,
      },
    );
    expect(view).toEqual({ ...RECORD, ...plain });
    expect("wipedOutOn" in view).toBe(false);
  });

  it("at 1x it is the payload itself, even when the record holds a day of -100%", () => {
    const lost = build(rows(N, { [W]: -1 }));
    expect(viewAt(lost, 1)).toBe(lost);
  });
});

describe("what the page shows", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0,
    });
  });
  const mount = (node: ReactNode, leverage: number) => {
    const Wrap = at(leverage);
    return render(<FactsheetProvider payload={RECORD} persist={false}><Wrap>{node}</Wrap></FactsheetProvider>);
  };
  const growth = CHART_CONFIGS.find((c) => c.key === "cumulative")!;
  const plain = (el: Element) => el.textContent!.replace(/\u00a0/g, " ");
  const LINE = "At 8× this record would have lost everything on Sep 17, 2024.";
  const page = (p: FactsheetPayload, leverage: string) => {
    const r = render(<FactsheetProvider payload={p} persist={false}><FactsheetBody payload={p} /></FactsheetProvider>);
    fireEvent.change(r.container.querySelector("#leverage-factsheet")!, { target: { value: leverage } });
    return r;
  };
  const lastY = (d: string) => Number(d.trim().split(" ").at(-1));

  it("draws the line down to the bottom edge on that day and marks it, on the log scale", () => {
    const { container, queryAllByTestId } = mount(<TimeSeriesChart config={growth} />, 8);
    const [mark] = queryAllByTestId("total-loss-mark");
    const plot = container.querySelector("clipPath rect")!;
    const bottom = Number(plot.getAttribute("y")) + Number(plot.getAttribute("height"));
    expect(Number(mark.getAttribute("cy"))).toBe(bottom);
    // The bottom edge reads like about -15% on this scale, so the mark carries the figure.
    expect(mark.parentElement!.querySelector("text")!.textContent).toBe("-100%");
    expect(plain(mark.parentElement!.querySelector("title")!)).toBe("Total loss on Sep 17, 2024");
    const line = [...container.querySelectorAll('path[stroke="var(--color-accent)"]')].at(-1)!;
    expect(lastY(line.getAttribute("d")!)).toBeCloseTo(bottom, 1);
  });

  it("draws no mark below that leverage", () => {
    expect(mount(<TimeSeriesChart config={growth} />, 6).queryAllByTestId("total-loss-mark")).toHaveLength(0);
  });

  it("drops the overview line to the bottom edge too", () => {
    const paths = (l: number) => [...mount(<MasterBrush />, l).container.querySelectorAll("path")].map((p) => p.getAttribute("d") ?? "");
    const longest = (l: number) => paths(l).sort((a, b) => b.length - a.length)[0];
    const ys = longest(8).split(/[ML]/).slice(1).map(lastY);
    expect(ys).toHaveLength(W + 1);
    expect(ys.at(-1)).toBe(Math.max(...ys));
  });

  it("says so once, with the date, under the leverage control", () => {
    const { container, getByTestId, queryByTestId } = render(
      <FactsheetProvider payload={RECORD} persist={false}><FactsheetBody payload={RECORD} /></FactsheetProvider>,
    );
    const set = (v: string) => fireEvent.change(container.querySelector("#leverage-factsheet")!, { target: { value: v } });
    set("6");
    expect(queryByTestId("total-loss-line")).toBeNull();
    set("8");
    expect(plain(getByTestId("total-loss-line"))).toBe(LINE);
    expect(getByTestId("total-loss-line").getAttribute("aria-live")).toBe("polite");
    set("1");
    expect(queryByTestId("total-loss-line")).toBeNull();
  }, 60_000);

  it("lists the drawdown that ended the record as unrecovered, and explains a range after it", () => {
    function Zoom() {
      const { setXRange } = useXRange();
      return <button type="button" data-testid="zoom" onClick={() => setXRange([W + 1, N - 1])} />;
    }
    const { getByTestId, getByText, queryByTestId } = render(
      <FactsheetProvider payload={RECORD} persist={false}>
        <Zoom />
        <FactsheetBody payload={RECORD} />
      </FactsheetProvider>,
    );
    fireEvent.change(document.querySelector("#leverage-factsheet")!, { target: { value: "8" } });
    const worst = getByText("Worst 10 Drawdowns").closest("section")!;
    expect(worst.querySelector("tbody tr")!.textContent).toContain("Unrecovered");
    expect(queryByTestId("window-withheld-reason")).toBeNull();
    fireEvent.click(getByTestId("zoom"));
    expect(getByTestId("window-withheld-reason").textContent).toBe(
      "The selected range starts on or after the day this record would have lost everything at this leverage, so it has no figures.",
    );
  }, 60_000);

  it("carries the line to paper and saved images, outside the control bar", () => {
    const line = page(RECORD, "8").getByTestId("total-loss-print");
    expect(plain(line)).toBe(LINE);
    expect(line.closest(".factsheet-v2-no-print")).toBeNull();
    expect(line.className).toContain("print:block");
    expect(line.hasAttribute("data-image-note")).toBe(true);
  }, 60_000);

  it("sets nothing beside the strategy that covers later days", () => {
    // The stored CAGR span describes the 1x headline.
    const { container, getByText } = page({ ...RECORD, cagrStart: day(0), cagrEnd: day(N - 1) }, "8");
    const text = plain(container);
    expect(text).toContain("CAGR over Jan 1, 2024 to Sep 17, 2024 (260 days)");
    expect(text).not.toContain("CAGR over Jan 1, 2024 to Feb 23, 2025");
    const btc2024 = AT8.comparators.btc.cumulative![W]! - 1;
    const eoy = [...getByText("EOY Returns").closest("section")!.querySelectorAll("tbody tr")];
    expect(eoy).toHaveLength(1);
    expect(plain(eoy[0])).toContain(`${(btc2024 * 100).toFixed(2)}%`);
    expect(plain(getByText(/^End-of-Year Returns vs/).closest("figure")!)).not.toContain("2025");
    expect(plain(getByText("Distribution of Daily Returns").closest("figure")!)).toMatch(/261 samples/);
  }, 60_000);

  it("overlays the benchmark's days up to the loss on the histogram", () => {
    const bars = (p: FactsheetPayload, l: number) => {
      const { container, unmount } = render(
        <FactsheetProvider payload={p} persist={false}>
          <LeverageContext.Provider value={{ leverage: l, setLeverage: () => {} }}><BasisProvider><HistogramChart /></BasisProvider></LeverageContext.Provider>
        </FactsheetProvider>,
      );
      const out = [...container.querySelectorAll("svg rect")].map((r) => r.outerHTML);
      unmount();
      return out;
    };
    expect(bars(RECORD, 8)).toEqual(bars(build(rows(W + 1, { [W]: -0.125 })), 8));
  });

  it("names the rolling window it draws when the loss comes early", () => {
    const early = page(build(rows(N, { 100: BAD })), "8");
    expect(plain(early.container)).toContain("Rolling Volatility (30d)");
    expect(plain(early.container)).not.toContain("(6mo)");
    early.unmount();
    expect(plain(page(build(rows(N, { 20: BAD })), "8").container)).not.toContain("Rolling Volatility (");
  }, 90_000);
});
