import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor, within } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { BenchmarkPricesOpt } from "@/lib/factsheet/build-payload";
import type { DailyPrice, DailyReturn, FactsheetPayload, TradeStats } from "@/lib/factsheet/types";
import { parseTradeStats } from "@/lib/factsheet/trade-stats";
import { recordClears } from "@/lib/figure-gate";
import { FactsheetProvider, useXRange } from "./factsheet-context";
import { FactsheetBody, FactsheetView, advancedSectionContent } from "./FactsheetView";
import { censusPayloadA, censusPayloadB, censusPayloadC } from "./test-fixtures/census-payloads";

/**
 * Phase 283 plan 02 (UPKP-02, the phase tracer) - the Trades & positions section inside Advanced.
 *
 * WHY these arms exist: the panel is built on a data source with no writer at HEAD (PROD holds
 * no stored trade metrics), so the cheap regressions are all silent ones: the section mounts for
 * a CSV record that never had trades (a frame around nothing), the contents line names a section
 * that is not mounted, a figure prints before Advanced is opened, a record gate quietly dashes
 * counts that are not annualized, or a dollar figure reaches a viewer who may not see AUM. Each
 * arm fails on exactly one of those.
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

function withTrades(base: FactsheetPayload, blob: unknown): FactsheetPayload {
  const tradeStats = parseTradeStats(blob, null, null);
  return { ...base, ...(tradeStats ? { tradeStats } : {}) } as FactsheetPayload;
}

function mountView(payload: FactsheetPayload) {
  return render(<FactsheetView payload={payload} />);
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

/** The value `<dd>` beside a `<dt>` label inside the Trades section. */
function cell(container: HTMLElement, label: string): string | null {
  const section = container.querySelector("#factsheet-trades");
  if (!section) return null;
  for (const dt of Array.from(section.querySelectorAll("dt"))) {
    if (dt.textContent?.trim() === label) return dt.nextElementSibling?.textContent?.trim() ?? null;
  }
  return null;
}

describe("the Trades & positions section mounts inside Advanced (283-02 tracer)", () => {
  it("with Advanced opened, the contents line names it after Streaks and the Total trades row reads the stored count", async () => {
    const { container } = mountView(withTrades(censusPayloadA(), { total_positions: 12 }));
    const line = advanced(container).querySelector("summary")!.textContent ?? "";
    expect(line).toContain("Streaks · Trades & positions");
    await openAdvanced(container);
    expect(container.querySelector("#factsheet-trades")).not.toBeNull();
    expect(cell(container, "Total trades")).toBe("12");
  });

  it("with Advanced closed the section is not in the DOM and Trade statistics is not printed", () => {
    const { container } = mountView(withTrades(censusPayloadA(), { total_positions: 12 }));
    expect(container.querySelector("#factsheet-trades")).toBeNull();
    expect(container.textContent).not.toContain("Trade statistics");
  });

  it("an API record with no stored trade metrics mounts and says why in one line", async () => {
    const { container } = mountView(censusPayloadA());
    await openAdvanced(container);
    const line = container.querySelector('#factsheet-trades [data-testid="trades-say-why"]');
    expect(line?.textContent).toBe("Trade metrics are not computed for this strategy.");
  });

  // Phase 286 SFH-M5: a failed writer is not "never computed".
  it("a record whose writer failed on the last run says so, not that trade metrics are not computed", async () => {
    const failed = {
      ...censusPayloadA(),
      dataQuality: { composite: false, positionMetricsFailed: true },
    } as FactsheetPayload;
    expect(failed.tradeStats).toBeUndefined();
    const { container } = mountView(failed);
    await openAdvanced(container);
    const line = container.querySelector('#factsheet-trades [data-testid="trades-say-why"]');
    expect(line?.textContent).toBe("Trade metrics could not be computed on the last run.");
    // The muted say-why style, never the amber read-error line.
    expect(line?.className).toContain("text-text-muted");
    expect(line?.className).not.toContain("text-warning");
  });

  it("a record that carries stored trade metrics ignores the flag: the figures stand", async () => {
    const payload = {
      ...withTrades(censusPayloadA(), { total_positions: 12 }),
      dataQuality: { composite: false, positionMetricsFailed: true },
    } as FactsheetPayload;
    const { container } = mountView(payload);
    await openAdvanced(container);
    expect(cell(container, "Total trades")).toBe("12");
    expect(container.querySelector('[data-testid="trades-say-why"]')).toBeNull();
  });

  // Phase 308: the fills can start months after the record does and end months before it. The line used
  // to say "over the whole record".
  it("names the days of the first and the last fill the figures were computed from", async () => {
    const { container } = mountView(
      withTrades(censusPayloadA(), {
        total_positions: 12,
        first_fill_at: "2026-09-17T14:28:32.846+00:00",
        last_fill_at: "2026-10-01T22:04:41.758+00:00",
      }),
    );
    await openAdvanced(container);
    const text = container.querySelector("#factsheet-trades")!.textContent!.replace(/\u00a0/g, " ");
    expect(text).toContain("Computed from the strategy's trades from Sep 17, 2026 through Oct 1, 2026.");
  });

  it("a row stored before the field makes no claim about how far the trades reach", async () => {
    const { container } = mountView(withTrades(censusPayloadA(), { total_positions: 12 }));
    await openAdvanced(container);
    const text = container.querySelector("#factsheet-trades")!.textContent!;
    expect(text).toContain("Computed from the strategy's stored trades.");
    expect(text).not.toContain("whole record");
    expect(text).not.toContain("through");
  });

  it("an API record with zero positions says no trades are recorded", async () => {
    const { container } = mountView(withTrades(censusPayloadA(), { total_positions: 0 }));
    await openAdvanced(container);
    const line = container.querySelector('#factsheet-trades [data-testid="trades-say-why"]');
    expect(line?.textContent).toBe("No trades are recorded for this strategy.");
  });
});

describe("advancedSectionContent: the factsheet-trades predicate (recorded founder deviation, 2026-12-09)", () => {
  const api = censusPayloadA();
  const csv = censusPayloadC();

  it("is true for an API record with no tradeStats", () => {
    expect(advancedSectionContent(api, true)["factsheet-trades"]).toBe(true);
  });

  it("is false for a CSV record with no tradeStats", () => {
    expect(advancedSectionContent(csv, false)["factsheet-trades"]).toBe(false);
  });

  it("is true for a CSV record whose trade metrics show one position", () => {
    expect(advancedSectionContent(withTrades(csv, { total_positions: 1 }), false)["factsheet-trades"]).toBe(true);
  });

  it("is false for a CSV record whose trade metrics show zero positions", () => {
    expect(advancedSectionContent(withTrades(csv, { total_positions: 0 }), false)["factsheet-trades"]).toBe(false);
  });

  it("is false for an API record with no observations, even with 12 positions (196 D-04: no empty section)", () => {
    const empty = { ...withTrades(api, { total_positions: 12 }), dates: [], strategyReturns: [] } as FactsheetPayload;
    expect(advancedSectionContent(empty, true)["factsheet-trades"]).toBe(false);
  });

  it("is false in scenario mode for every payload", () => {
    expect(advancedSectionContent(withTrades(api, { total_positions: 12 }), true, true)["factsheet-trades"]).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Task 2: the complete Trade statistics figure and its gates
// ---------------------------------------------------------------------------------------------

/** Every Trade statistics field finite. Hand-picked so each printed string below is checkable by eye. */
const FULL_BLOB = {
  total_positions: 4,
  long_count: 7,
  short_count: 5,
  winners_count: 6,
  losers_count: 4,
  win_rate: 0.6,
  open_positions: 2,
  closed_positions: 10,
  avg_duration_days: 3.5,
  risk_reward_ratio: 1.8,
  weighted_risk_reward_ratio: -0.4,
  profit_factor: 1.3,
  payoff_ratio: 1.5,
  profit_factor_long: 1.2,
  profit_factor_short: 0.9,
  sqn: 2.1,
  expectancy: 12.5,
  gross_volume_usd: 1_000_000,
  mean_trade_size_usd: 50_000,
  mean_daily_turnover_usd: 20_000,
  mean_monthly_turnover_usd: 600_000,
};

/** The 21 UI-SPEC rows, label and printed value, written out by hand (an oracle independent of the formatters). */
const FULL_ROWS: [string, string][] = [
  ["Total trades", "4"],
  ["Long trades", "7"],
  ["Short trades", "5"],
  ["Winning trades", "6"],
  ["Losing trades", "4"],
  ["Trade win rate", "60.0%"],
  ["Open positions", "2"],
  ["Closed positions", "10"],
  ["Avg duration (days)", "3.5"],
  ["Risk-reward ratio", "1.80"],
  ["Weighted risk-reward ratio", "-0.40"],
  ["Trade profit factor", "1.30"],
  ["Payoff ratio", "1.50"],
  ["Long profit factor", "1.20"],
  ["Short profit factor", "0.90"],
  ["System quality number (SQN)", "+2.10"],
  ["Gross volume", "$1,000,000"],
  ["Mean trade size", "$50,000"],
  ["Daily turnover", "$20,000"],
  ["Monthly turnover", "$600,000"],
  ["Expectancy per trade", "+$12.50"],
];

function withStats(base: FactsheetPayload, tradeStats: TradeStats): FactsheetPayload {
  return { ...base, tradeStats } as FactsheetPayload;
}

function allCells(container: HTMLElement): [string, string][] {
  const section = container.querySelector("#factsheet-trades")!;
  return Array.from(section.querySelectorAll("dt")).map((dt) => [
    dt.textContent!.trim(),
    dt.nextElementSibling!.textContent!.trim(),
  ]);
}

describe("Trade statistics: every UI-SPEC row prints once with its formatter", () => {
  it("prints the 21 rows with their labels in reading order, and nothing else is a row", async () => {
    const { container } = mountView(withStats(censusPayloadA(), parseTradeStats(FULL_BLOB, null, null)!));
    await openAdvanced(container);
    expect(allCells(container)).toEqual(FULL_ROWS);
  });

  it("groups them under Trades, Positions, Risk-reward and Dollar figures, h2 to h3 to h4", async () => {
    const { container } = mountView(withStats(censusPayloadA(), parseTradeStats(FULL_BLOB, null, null)!));
    await openAdvanced(container);
    const section = container.querySelector("#factsheet-trades")!;
    expect(Array.from(section.querySelectorAll("h4")).map((h) => h.textContent)).toEqual([
      "Trades",
      "Positions",
      "Risk-reward",
      "Dollar figures",
    ]);
    expect(section.querySelector("h3")?.textContent).toBe("Trade statistics");
    expect(section.querySelector("h2")).not.toBeNull();
  });

  it("stacks the four groups in one column below the container width where two columns fit (UI-SPEC overflow at 320px)", async () => {
    // jsdom has no layout, so the narrow-width contract is pinned as the class pair that carries it:
    // one column by default, two only from the @2xl container breakpoint.
    const { container } = mountView(withStats(censusPayloadA(), parseTradeStats(FULL_BLOB, null, null)!));
    await openAdvanced(container);
    const groups = container.querySelector("#factsheet-trades h4")!.closest(".grid");
    expect(groups, "the groups' grid did not render").not.toBeNull();
    expect(groups!.classList.contains("grid-cols-1")).toBe(true);
    expect(groups!.classList.contains("@2xl:grid-cols-2")).toBe(true);
    expect(groups!.parentElement!.classList.contains("@container")).toBe(true);
  });

  it("prints a null figure as an uncoloured dash, and no value carries a tone class", async () => {
    const { container } = mountView(
      withStats(censusPayloadA(), parseTradeStats({ total_positions: 4, long_count: 3 }, null, null)!),
    );
    await openAdvanced(container);
    const cells = Object.fromEntries(allCells(container));
    expect(cells["Total trades"]).toBe("4");
    expect(cells["Long trades"]).toBe("3");
    expect(cells["Short trades"]).toBe("—");
    const values = Array.from(container.querySelectorAll("#factsheet-trades dd"));
    expect(values.length).toBeGreaterThan(0);
    for (const dd of values) expect(dd.className).not.toMatch(/text-(positive|negative|accent|warning)/);
  });

  it("replaces a group whose every cell is null with its say-why line", async () => {
    const { container } = mountView(withStats(censusPayloadA(), parseTradeStats({ total_positions: 4 }, null, null)!));
    await openAdvanced(container);
    const text = container.querySelector("#factsheet-trades")!.textContent!;
    expect(text).toContain("Positions figures are not computed for this strategy.");
    expect(text).toContain("Risk-reward figures are not computed for this strategy.");
    expect(text).toContain("Dollar figures are not computed for this strategy.");
    // The Trades group still has a figure, so it keeps its rows.
    expect(text).not.toContain("Trades figures are not computed");
  });

  it("says the figure is whole-record only while a range is selected, and keeps every value", async () => {
    function Zoom() {
      const { setXRange } = useXRange();
      return (
        <button data-testid="zoom" onClick={() => setXRange([100, 400])}>
          zoom
        </button>
      );
    }
    const payload = withStats(censusPayloadA(), parseTradeStats(FULL_BLOB, null, null)!);
    const { container } = render(
      <FactsheetProvider payload={payload} persist={false}>
        <Zoom />
        <FactsheetBody payload={payload} layout="document" hideHeader hideFooter />
      </FactsheetProvider>,
    );
    await openAdvanced(container);
    expect(container.querySelector("#factsheet-trades [data-testid='scope-note']")).toBeNull();
    fireEvent.click(container.querySelector('[data-testid="zoom"]')!);
    await waitFor(() =>
      expect(container.querySelector("#factsheet-trades [data-testid='scope-note']")?.textContent).toBe("Full history"),
    );
    // A whole-record figure does not move with the window.
    expect(allCells(container)).toEqual(FULL_ROWS);
  });
});

describe("Trade statistics: no record gate (CONTEXT, Clarified 2026-12-09 at plan check)", () => {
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
        id: "s-283-02-record-gate",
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
    return { ...payload, activeComparator: "btc" } as FactsheetPayload;
  }

  function kpiCell(container: HTMLElement, label: string): string {
    const text = within(container).getAllByText(label)[0];
    const cellEl = (text.closest('[data-testid="factsheet-kpi-label"]') ?? text).parentElement!;
    return cellEl.querySelectorAll("p")[1]?.textContent ?? "";
  }

  it("a BTC-paired API record under the 90-day minimum prints every trade figure unchanged while its alpha and information ratio are withheld", async () => {
    const base = shortBtcRecord(60);
    // The fixture must be short, loudly: a record that clears the gate (or carries none) would
    // pass this arm vacuously.
    expect(base.figureRecord, "the fixture must carry a figure record").toBeTruthy();
    expect(recordClears(base.figureRecord!)).toBe(false);
    const payload = withStats(base, parseTradeStats(FULL_BLOB, null, null)!);
    const { container } = render(
      <FactsheetProvider payload={payload} persist={false}>
        <FactsheetBody payload={payload} layout="document" hideHeader hideFooter />
      </FactsheetProvider>,
    );
    await openAdvanced(container);
    // The trade half: every cell holds its value, no dash where the blob holds one.
    expect(allCells(container)).toEqual(FULL_ROWS);
    // The annualized half, on the SAME record: the strip withholds them. This is what proves the
    // arm separates the two kinds of figure.
    expect(kpiCell(container, "α vs BTC")).toBe("—");
    expect(kpiCell(container, "IR vs BTC")).toBe("—");
  });

  it("a CSV record under the minimum with a position mounts the section and prints every trade figure unchanged", async () => {
    const csv = censusPayloadC();
    expect(recordClears(csv.figureRecord!)).toBe(false);
    const { container } = mountView(withStats(csv, parseTradeStats(FULL_BLOB, null, null)!));
    await openAdvanced(container);
    expect(allCells(container)).toEqual(FULL_ROWS);
  });
});

describe("Trade statistics: the unit views", () => {
  function nativeWithUsdView(): FactsheetPayload {
    // The server parses once with the native unit and spreads the same object onto both payloads.
    const tradeStats = parseTradeStats(FULL_BLOB, null, "BTC")!;
    const usd = { ...censusPayloadB(), returnsUnit: "USD", convertedFrom: "BTC", tradeStats } as FactsheetPayload;
    return {
      ...censusPayloadA(),
      returnsUnit: "BTC",
      tradeStats,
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

  it("every cell reads the same before and after the toggle to USD", async () => {
    const { container } = mountView(nativeWithUsdView());
    await openAdvanced(container);
    const before = allCells(container);
    expect(before.length).toBe(FULL_ROWS.length);
    const toggle = container.querySelector<HTMLElement>('[data-testid="factsheet-unit-toggle"]')!;
    fireEvent.click(within(toggle).getByRole("button", { name: "USD" }));
    await waitFor(() =>
      expect(within(toggle).getByRole("button", { name: "USD" }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() => expect(container.querySelector("#factsheet-trades")).not.toBeNull());
    expect(allCells(container)).toEqual(before);
  });

  it("a native-unit record prints Expectancy per trade as a dash, never a dollar figure (V-1)", async () => {
    const { container } = mountView(nativeWithUsdView());
    await openAdvanced(container);
    const row = Array.from(container.querySelectorAll("#factsheet-trades dt")).find(
      (dt) => dt.textContent === "Expectancy per trade",
    )!.parentElement!;
    expect(row.textContent).toBe("Expectancy per trade—");
    expect(row.textContent).not.toContain("$");
  });
});

describe("Trade statistics: the dollar gate (194 D-22, founder ruling 2026-12-09)", () => {
  const gated = (): TradeStats => ({ ...parseTradeStats(FULL_BLOB, null, null)!, dollars: "gated" });

  it("a gated payload shows the one line in the Dollar figures group and no dollar sign anywhere in the panel", async () => {
    const { container } = mountView(withStats(censusPayloadA(), gated()));
    await openAdvanced(container);
    const line = container.querySelector('#factsheet-trades [data-testid="dollar-gate-line"]');
    expect(line?.textContent).toBe("Dollar figures are shown to allocators and to the strategy's manager.");
    expect(container.querySelector("#factsheet-trades")!.textContent).not.toContain("$");
    // The non-dollar figures are untouched.
    expect(Object.fromEntries(allCells(container))["Total trades"]).toBe("4");
  });

  it("absent is decided before gated: with every dollar figure absent the group says not computed, with no gate line", async () => {
    const blob = { total_positions: 4, long_count: 3 };
    const { container } = mountView(withStats(censusPayloadA(), parseTradeStats(blob, null, null)!));
    await openAdvanced(container);
    const section = container.querySelector("#factsheet-trades")!;
    expect(section.textContent).toContain("Dollar figures are not computed for this strategy.");
    expect(section.querySelector('[data-testid="dollar-gate-line"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Plan 283-07: the Trade mix figure
// ---------------------------------------------------------------------------------------------

const bucket = (count: number) => ({ count, total_notional: 999_999 });

function mixBlob(buckets: Record<string, number>, total = 4) {
  return {
    total_positions: total,
    trade_mix: Object.fromEntries(Object.entries(buckets).map(([k, n]) => [k, bucket(n)])),
  };
}

function mixFigure(container: HTMLElement): HTMLElement | null {
  const h3 = Array.from(container.querySelectorAll("#factsheet-trades h3")).find(
    (h) => h.textContent === "Trade mix",
  );
  return (h3?.closest("figure") as HTMLElement | null) ?? null;
}

/** [label, share, count text] per row of the Trade mix figure, read off the DOM. */
function mixRows(container: HTMLElement): [string, string, string][] {
  const fig = mixFigure(container)!;
  return Array.from(fig.querySelectorAll("dt")).map((dt) => {
    const dd = dt.parentElement!.querySelector("dd")!;
    const parts = Array.from(dd.children).map((c) => c.textContent!.trim());
    return [dt.textContent!.trim(), parts[0], parts[1]];
  });
}

async function mountMix(blob: unknown, flags: unknown = null) {
  const tradeStats = parseTradeStats(blob, flags, null)!;
  const view = mountView(withStats(censusPayloadA(), tradeStats));
  await openAdvanced(view.container);
  return view;
}

describe("Trade mix: two or four fill buckets with share and count (283-07)", () => {
  it("four buckets: Long/Short maker/taker with shares of the rendered fills and singular/plural counts", async () => {
    const { container } = await mountMix(
      mixBlob({ long_maker: 2, long_taker: 1, short_maker: 1, short_taker: 0 }),
    );
    const fig = mixFigure(container)!;
    expect(fig.textContent).toContain("Share of fills by side, maker and taker.");
    expect(mixRows(container)).toEqual([
      ["Long maker", "50.0%", "(2 fills)"],
      ["Long taker", "25.0%", "(1 fill)"],
      ["Short maker", "25.0%", "(1 fill)"],
      ["Short taker", "0.0%", "(0 fills)"],
    ]);
  });

  it("two buckets: Long entries and Short entries", async () => {
    const { container } = await mountMix(mixBlob({ long: 3, short: 1 }));
    const fig = mixFigure(container)!;
    expect(fig.textContent).toContain("Share of fills by side.");
    expect(fig.textContent).not.toContain("maker and taker");
    expect(mixRows(container)).toEqual([
      ["Long entries", "75.0%", "(3 fills)"],
      ["Short entries", "25.0%", "(1 fill)"],
    ]);
  });

  it("mixed shape: any maker/taker key present decides the four-bucket form, absent buckets reading 0", async () => {
    const { container } = await mountMix(mixBlob({ long: 3, long_maker: 2 }));
    expect(mixRows(container)).toEqual([
      ["Long maker", "100.0%", "(2 fills)"],
      ["Long taker", "0.0%", "(0 fills)"],
      ["Short maker", "0.0%", "(0 fills)"],
      ["Short taker", "0.0%", "(0 fills)"],
    ]);
  });

  it("placement: the Trade mix heading follows the Trade statistics heading in document order", async () => {
    const { container } = await mountMix(mixBlob({ long: 3, short: 1 }));
    const heads = Array.from(container.querySelectorAll("#factsheet-trades h3")).map((h) => h.textContent);
    expect(heads.indexOf("Trade statistics")).toBeGreaterThanOrEqual(0);
    expect(heads.indexOf("Trade mix")).toBe(heads.indexOf("Trade statistics") + 1);
  });

  it("stacks each row's label and value over the bar below the container width where three columns fit (UI-SPEC overflow at 320px)", async () => {
    const { container } = await mountMix(mixBlob({ long_maker: 2, long_taker: 1, short_maker: 1, short_taker: 0 }));
    const rows = Array.from(mixFigure(container)!.querySelectorAll("dl > div"));
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.classList.contains("grid-cols-[1fr_auto]")).toBe(true);
      expect(row.classList.contains("@md:grid-cols-[8rem_1fr_8rem]")).toBe(true);
    }
    expect(mixFigure(container)!.classList.contains("@container")).toBe(true);
  });

  it("never prints a per-bucket notional, even when the stored blob carries one", async () => {
    const { container } = await mountMix(mixBlob({ long: 3, short: 1 }));
    expect(mixFigure(container)!.textContent).not.toContain("999");
    expect(mixFigure(container)!.textContent).not.toContain("$");
  });
});

describe("Trade mix: its approximation note and its absence (283-07)", () => {
  const NOTE =
    "Approximate: each fill is assigned to long or short by its side, so a buy that closes a short counts as a long entry.";
  const ABSENT = "Trade mix isn't available for this strategy: no fills are counted by side.";

  it("approximation flag true prints the muted note; false prints none", async () => {
    const on = await mountMix(mixBlob({ long: 3, short: 1 }), { trade_mix_approximation: true });
    expect(mixFigure(on.container)!.textContent).toContain(NOTE);
    on.unmount();
    const off = await mountMix(mixBlob({ long: 3, short: 1 }), { trade_mix_approximation: false });
    expect(mixFigure(off.container)!.textContent).not.toContain("Approximate:");
  });

  it("every rendered bucket 0: the say-why line replaces the rows, header kept, no NaN share", async () => {
    const { container } = await mountMix(mixBlob({ long: 0, short: 0 }));
    const fig = mixFigure(container)!;
    expect(fig.querySelector('[data-testid="trade-mix-say-why"]')?.textContent).toBe(ABSENT);
    expect(fig.querySelectorAll("dt")).toHaveLength(0);
    expect(fig.textContent).not.toContain("NaN");
    expect(fig.textContent).not.toContain("%");
  });

  it("trade_mix null while positions exist: the same line, header kept", async () => {
    const { container } = await mountMix({ total_positions: 4 });
    const fig = mixFigure(container)!;
    expect(fig.querySelector("h3")?.textContent).toBe("Trade mix");
    expect(fig.querySelector('[data-testid="trade-mix-say-why"]')?.textContent).toBe(ABSENT);
  });

  it("no tradeStats at all: the panel-level line shows and there is no Trade mix figure", async () => {
    const { container } = mountView(censusPayloadA());
    await openAdvanced(container);
    expect(container.querySelector('[data-testid="trades-say-why"]')?.textContent).toBe(
      "Trade metrics are not computed for this strategy.",
    );
    expect(mixFigure(container)).toBeNull();
    expect(container.textContent).not.toContain("Trade mix");
  });
});
