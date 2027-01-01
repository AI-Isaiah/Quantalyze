import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

// queries.ts is server-only; the SFH-01 test reads its `emptyLiveBaselineMetrics`
// builder only, so the guard is replaced with an empty module.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { withheldCellTitle, shortTrackMarkerTitle } from "@/lib/figure-gate";
import { emptyLiveBaselineMetrics } from "@/lib/queries";
import { termDefinition } from "@/lib/glossary";
import { FX_MAX_CARRY_DAYS } from "@/lib/native-price-inputs";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";

// ---------------------------------------------------------------------------
// Phase 198 plan 01 (D-06, ROUTE-07, SC-2, research C5-C7). The Overview opens
// with one at-a-glance panel: return, risk and holdings. The heavy Overview
// children are mocked the way AllocationDashboardV2.failing-key.test.tsx does.
// Phase 293 plan 05 (PERF-01, G3): return and risk come from the factsheet payload,
// so the builder is REAL here; the live baseline below is a trap no cell may print.
// ---------------------------------------------------------------------------

vi.mock("@/components/portfolio/InsightStrip", () => ({
  InsightStrip: () => <div data-testid="mock-insight-strip" />,
}));
vi.mock("./AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("../widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));

type Holding = MyAllocationDashboardPayload["holdingsSummary"][number];

const spot = (value: number, over: Partial<Holding> = {}): Holding =>
  ({
    symbol: "BTC",
    quantity: 1,
    mark_price_usd: value,
    value_usd: value,
    venue: "okx",
    holding_type: "spot",
    api_key_id: "k1",
    side: null,
    entry_price: null,
    unrealized_pnl_usd: null,
    ...over,
  }) as Holding;

const deriv = (pnl: number | null, over: Partial<Holding> = {}): Holding =>
  ({
    symbol: "BTC-PERP",
    quantity: 1,
    mark_price_usd: 50_000,
    value_usd: 50_000,
    venue: "okx",
    holding_type: "derivative",
    api_key_id: "k1",
    side: "long",
    entry_price: 49_000,
    unrealized_pnl_usd: pnl,
    ...over,
  }) as Holding;

/** `days` consecutive daily points ending on `end`: they cover exactly `days` days. */
function equityEnding(end: string, days: number) {
  const endMs = Date.parse(`${end}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(endMs - (days - 1 - i) * 86_400_000)
      .toISOString()
      .slice(0, 10),
    value: 1 + i * 0.001,
  }));
}

/**
 * `days` daily returns ending on `end`, all flat but two: +10%, then -5% from that peak.
 * By hand: YTD 1.10 * 0.95 - 1 = +4.5%, max drawdown -5.0%. Sharpe (sample sd, 365):
 * over 400 days mean 0.05/400, variance (0.0125 - 0.05^2/400)/399, so 0.0223383 * 19.10497
 * = 0.43; over 200 days 0.0315595 * 19.10497 = 0.60.
 */
function returnsEnding(end: string, days: number) {
  return equityEnding(end, days).map(({ date }, i) => ({
    date,
    value: i === days - 30 ? 0.1 : i === days - 10 ? -0.05 : 0,
  }));
}

function baseline(days: number, over: Record<string, unknown> = {}) {
  return {
    aum: 999_999_999, // a trap: Allocation equity must never read this (C5)
    ytdTwr: 0.0421,
    sharpe: 1.37,
    maxDd: -0.068,
    avgRho: 0.2,
    equity: equityEnding("2026-11-06", days),
    drawdown: [],
    ...over,
  };
}

function payload(
  over: Partial<MyAllocationDashboardPayload> = {},
): MyAllocationDashboardPayload {
  return {
    portfolio: {
      id: "p1",
      user_id: "u1",
      name: "Test Portfolio",
      description: null,
      created_at: "2023-01-01T00:00:00Z",
      is_test: false,
    },
    strategies: [],
    analytics: { total_aum: 100_000 } as never,
    apiKeys: [] as never,
    holdingsSummary: [spot(50_000), spot(2_000, { symbol: "ETH" })],
    flaggedHoldings: [],
    equityDailyPoints: [],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2026-05-28T11:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    equityDailyReturns: returnsEnding("2026-11-06", 400),
    liveBaselineMetrics: baseline(400),
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

/** The record the Sharpe gate judges, off the builder's own payload for these returns. */
const recordOf = (dailyReturns: ReturnType<typeof returnsEnding>) =>
  buildAllocatorPortfolioFactsheetPayload([], { allocatorId: "alloc-1", dailyReturns })!
    .figureRecord!;

function glance() {
  return screen.getByRole("region", { name: "Allocation at a glance" });
}

function glanceCaption() {
  return within(glance()).getByText(/^Return and risk:/).textContent;
}

// ---------------------------------------------------------------------------
// Phase 289 plan 05 (BAUM-01, EXPO-02; 288 S1). The glance opens with one AUM
// figure: the accepted curve's last point. The fixtures below put a holdings
// sum (310,000) beside a curve ending at a different figure (1,250,000), so the
// source of the printed figure is unambiguous.
// ---------------------------------------------------------------------------

const OKX_KEY = {
  id: "key-okx",
  exchange: "okx",
  label: "Main",
  is_active: true,
};

function terminal(over: Record<string, unknown> = {}) {
  return {
    apiKeyId: "key-okx",
    levelUsd: 1_250_000,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
    ...over,
  };
}

function aumPayload(over: Partial<MyAllocationDashboardPayload> = {}) {
  return payload({
    apiKeys: [OKX_KEY] as never,
    holdingsSummary: [spot(310_000)],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_200_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [terminal()] as never,
    ...over,
  });
}
// A label names a year once it is over (`endedYear`), so the clock stands still inside the fixtures' year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
});

describe("289-05 S1: the AUM row opens the glance (BAUM-01, EXPO-02)", () => {
  afterEach(() => cleanup());

  it("tracer: the figure is the curve's last point, with its two-part stamp and the one-key line, never the holdings sum", () => {
    render(<AllocationDashboardV2 {...aumPayload()} />);
    const row = screen.getByTestId("glance-aum-row");
    expect(within(row).getByText("AUM")).toBeInTheDocument();
    const figure = within(row).getByTestId("glance-aum");
    expect(figure.textContent).toBe("$1,250,000");
    const stamp = within(row).getByTestId("glance-aum-stamp");
    expect(stamp.textContent).toBe(
      "As of Mar\u00a015,\u00a02027 \u00b7 computed Mar\u00a016,\u00a02027, 01:52\u00a0UTC",
    );
    expect(figure.getAttribute("aria-describedby")).toBe(stamp.id);
    expect(stamp.id).not.toBe("");
    expect(within(row).getByTestId("glance-aum-line").textContent).toBe(
      "OKX \u2014 Main is the only strategy in your allocation.",
    );
    // The holdings sum (310,000) is on the page, in the Holdings group, never in the AUM row.
    expect(row.textContent).not.toContain("310,000");
  });

  it("the AUM eyebrow is a Term on the aum key whose tooltip is the allocation context, not the discovery text (289-12 d1-shorten)", () => {
    vi.useFakeTimers();
    try {
      render(<AllocationDashboardV2 {...aumPayload()} />);
      const row = screen.getByTestId("glance-aum-row");
      const trigger = row.querySelector<HTMLElement>('[data-term="aum"]');
      expect(trigger?.textContent).toBe("AUM");
      fireEvent.focus(trigger!);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      const text = screen.getByRole("tooltip").textContent;
      expect(text).toBe(
        "The capital in your allocation's accounts: each counts its balance plus open profit and loss once. A derivative's notional is exposure, not capital, and never counts.",
      );
      expect(text).toBe(termDefinition("aum", "allocation"));
      expect(text).not.toBe(termDefinition("aum", "discovery"));
    } finally {
      vi.useRealTimers();
    }
  });

  const OTHER_KEYS = [
    { id: "key-bin", exchange: "binance", label: "Spot", is_active: true },
    { id: "key-byb", exchange: "bybit", label: "Perp", is_active: true },
    { id: "key-dbt", exchange: "deribit", label: "Opts", is_active: true },
  ];
  const THREE_TERMINALS = [
    terminal({ apiKeyId: "key-okx", levelUsd: 500_000 }),
    terminal({ apiKeyId: "key-bin", levelUsd: 450_000 }),
    terminal({ apiKeyId: "key-byb", levelUsd: 300_000 }),
  ];

  it("several strategies: the line counts every row and those counted in AUM", () => {
    render(
      <AllocationDashboardV2
        {...aumPayload({
          apiKeys: [OKX_KEY, ...OTHER_KEYS] as never,
          keyTerminals: THREE_TERMINALS as never,
          // A dated-unpriced key that holds no terminal is a fourth row with no capital.
          unpricedNativeAccounts: [
            { apiKeyId: "key-dbt", label: "Deribit \u2014 Opts", kind: "dated", day: "2027-03-15", input: "btc_close" },
          ],
        })}
      />,
    );
    expect(screen.getByTestId("glance-aum-line").textContent).toBe(
      "4 strategies \u00b7 3 counted in AUM",
    );
  });

  it("several strategies, all counted: the line reads the count alone", () => {
    render(
      <AllocationDashboardV2
        {...aumPayload({
          apiKeys: [OKX_KEY, ...OTHER_KEYS] as never,
          keyTerminals: THREE_TERMINALS as never,
        })}
      />,
    );
    expect(screen.getByTestId("glance-aum-line").textContent).toBe("3 strategies");
  });

  it("a terminal's key that no longer carries a label name is read from the key rule, never the raw id", () => {
    render(
      <AllocationDashboardV2
        {...aumPayload({
          apiKeys: [{ ...OKX_KEY, label: "" }] as never,
        })}
      />,
    );
    const line = screen.getByTestId("glance-aum-line").textContent!;
    expect(line).toContain("OKX \u2014 \u2022\u2022\u2022\u2022");
    expect(line).not.toContain("key-okx");
  });

  it.each([
    ["rebuilding", { equityHistoryState: "rebuilding", equityDailyPoints: [] }],
    ["ready with an empty curve", { equityHistoryState: "ready", equityDailyPoints: [] }],
  ] as const)(
    "refused (%s): the figure is a toneless dash with the note pointer, no stamp, no line, and the holdings sum is not printed",
    (_name, over) => {
      render(<AllocationDashboardV2 {...aumPayload(over as never)} />);
      const row = screen.getByTestId("glance-aum-row");
      const figure = within(row).getByTestId("glance-aum");
      expect(figure.textContent).toBe("\u2014");
      expect(figure.className).not.toMatch(/text-(positive|negative|warning|accent)/);
      expect(figure.hasAttribute("aria-describedby")).toBe(false);
      expect(within(row).getByTestId("glance-aum-caption").textContent).toBe(
        "AUM appears with your allocation's history. See the note below.",
      );
      expect(within(row).queryByTestId("glance-aum-stamp")).toBeNull();
      expect(within(row).queryByTestId("glance-aum-line")).toBeNull();
      // 310,000 is the holdings sum on this page: it is never the figure.
      expect(row.textContent).not.toContain("310,000");
      expect(row.textContent).not.toContain("$");
    },
  );

  it("partial: a payload written before 289 still prints the figure and says the breakdown comes with the next recompute", () => {
    render(<AllocationDashboardV2 {...aumPayload({ keyTerminals: null })} />);
    expect(screen.getByTestId("glance-aum").textContent).toBe("$1,250,000");
    expect(screen.getByTestId("glance-aum-line").textContent).toBe(
      "The breakdown by strategy appears after the next daily recompute.",
    );
  });

  it("a figure with no rows (every terminal dropped by the reader) prints no strategy line at all", () => {
    render(<AllocationDashboardV2 {...aumPayload({ keyTerminals: [] })} />);
    expect(screen.getByTestId("glance-aum").textContent).toBe("$1,250,000");
    expect(screen.queryByTestId("glance-aum-line")).toBeNull();
    expect(screen.getByTestId("glance-aum-row").textContent).not.toMatch(/0 strategies/);
  });

  it("stamp halves: each half renders only when its value exists", () => {
    render(<AllocationDashboardV2 {...aumPayload({ derivedCurveComputedAt: null })} />);
    expect(screen.getByTestId("glance-aum-stamp").textContent).toBe("As of Mar\u00a015,\u00a02027");
  });

  it("the AUM row sits inside the panel's own container, so its stamp wraps on the panel's width", () => {
    render(<AllocationDashboardV2 {...aumPayload()} />);
    const host = glance().querySelector(".\\@container");
    expect(host).not.toBeNull();
    expect(host!.contains(screen.getByTestId("glance-aum-row"))).toBe(true);
    expect(screen.getByTestId("glance-aum-row").outerHTML).not.toMatch(/(^|\s)(sm|md|lg|xl):/);
  });
});

// ---------------------------------------------------------------------------
// Phase 291 plan 13 (FX-06, P-9; 288 S1, G8). A key not priced on the latest day is named
// in the AUM headline with the price it waits for: one sentence per (input, day), the euro
// ones first, each with its own day.
// ---------------------------------------------------------------------------

describe("291-13 S1: the incomplete-day line (FX-06)", () => {
  afterEach(() => cleanup());

  type Unpriced = NonNullable<MyAllocationDashboardPayload["unpricedNativeAccounts"]>[number];
  const dated = (label: string, day: string, input: "eur_rate" | "btc_close" | null): Unpriced => ({
    apiKeyId: `id-${label}`,
    label,
    kind: "dated",
    day,
    input,
  });
  const EUR = (day: string, labels: string) =>
    `Mar\u00a0${day},\u00a02027 is incomplete: the AUM leaves out ${labels} for that day, because no ECB fixing ` +
    `from that day or the ${FX_MAX_CARRY_DAYS} days before it is stored. It is priced once an ECB fixing for that day is stored.`;
  const BTC = (day: string, labels: string) =>
    `Mar\u00a0${day},\u00a02027 is incomplete: the AUM leaves out ${labels} for that day, because no BTC close ` +
    `is stored for that day. It is priced once that day's BTC close is stored.`;
  const renderWith = (accounts: Unpriced[], over: Partial<MyAllocationDashboardPayload> = {}) =>
    render(<AllocationDashboardV2 {...aumPayload({ unpricedNativeAccounts: accounts, ...over })} />);
  const incomplete = () => screen.queryByTestId("glance-aum-incomplete");

  it("tracer: a euro key names itself, its own day and the missing ECB fixing, in amber, after the strategy line", () => {
    renderWith([dated("MT5 \u2014 EUR account", "2027-03-15", "eur_rate")]);
    const line = incomplete()!;
    expect(line.textContent).toBe(`\u26a0 ${EUR("15", "MT5 \u2014 EUR account")}`);
    expect(line.className).toContain("text-sm");
    expect(line.className).toContain("text-warning");
    expect(line.className).not.toMatch(/bg-|text-negative/);
    expect(line.hasAttribute("role")).toBe(false);
    expect(screen.getByTestId("glance-aum-line").nextElementSibling).toBe(line);
  });

  it("both inputs missing on one day: one line, the euro sentence first, one glyph", () => {
    // Label order would put the BTC key first.
    renderWith([dated("A desk", "2027-03-15", "btc_close"), dated("Z desk", "2027-03-15", "eur_rate")]);
    expect(incomplete()!.textContent).toBe(`\u26a0 ${EUR("15", "Z desk")} ${BTC("15", "A desk")}`);
    expect(screen.getAllByTestId("glance-aum-incomplete")).toHaveLength(1);
  });

  it("R-1: one sentence per input and day, each with its own day and never the As-of day, earlier day first", () => {
    renderWith([
      dated("A", "2027-03-15", "eur_rate"),
      dated("B", "2027-03-14", "eur_rate"),
      dated("C", "2027-03-14", "btc_close"),
    ]);
    expect(incomplete()!.textContent).toBe(`\u26a0 ${EUR("14", "B")} ${EUR("15", "A")} ${BTC("14", "C")}`);
  });

  it("several keys on one input and day share one sentence, sorted by label", () => {
    renderWith([
      dated("C key", "2027-03-15", "btc_close"),
      dated("A key", "2027-03-15", "btc_close"),
      dated("B key", "2027-03-15", "btc_close"),
    ]);
    expect(incomplete()!.textContent).toBe(`\u26a0 ${BTC("15", "A key, B key and C key")}`);
  });

  it.each([
    ["nothing is unpriced", []],
    [
      "only whole and history entries",
      [
        { apiKeyId: "w", label: "W", kind: "whole", day: null },
        { apiKeyId: "h", label: "H", kind: "history", day: null, holeDays: 2, input: "eur_rate" },
      ],
    ],
  ] as Array<[string, Unpriced[]]>)("no line when %s", (_name, accounts) => {
    renderWith(accounts);
    expect(screen.getByTestId("glance-aum").textContent).toBe("$1,250,000");
    expect(incomplete()).toBeNull();
  });

  it("OI-6: an unknown input yields no sentence, in either unit's words, and its S2 row still names the day", () => {
    renderWith([{ ...dated("OKX \u2014 Main", "2027-03-15", null), apiKeyId: "key-okx" }], {
      keyTerminals: [terminal({ apiKeyId: "key-bin" })] as never,
      apiKeys: [OKX_KEY, { id: "key-bin", exchange: "binance", label: "Spot", is_active: true }] as never,
    });
    expect(incomplete()).toBeNull();
    expect(document.body.textContent).not.toMatch(/ECB fixing|BTC close/);
    expect(document.querySelector('[data-api-key-id="key-okx"]')?.textContent).toContain(
      "not priced for Mar\u00a015,\u00a02027",
    );
  });

  it("a refused AUM prints its caption and no incomplete line", () => {
    renderWith([dated("A", "2027-03-15", "eur_rate")], { equityDailyPoints: [] });
    expect(screen.getByTestId("glance-aum-caption")).toBeInTheDocument();
    expect(incomplete()).toBeNull();
  });

  it("a payload written before 289 (no terminals) still names the key", () => {
    renderWith([dated("A", "2027-03-15", "eur_rate")], { keyTerminals: null });
    expect(screen.getByTestId("glance-aum-line").textContent).toMatch(/^The breakdown by strategy/);
    expect(incomplete()!.textContent).toBe(`\u26a0 ${EUR("15", "A")}`);
  });

  it("the figure is described by its stamp and then the line; the glyph is hidden from a screen reader", () => {
    renderWith([dated("A", "2027-03-15", "btc_close")]);
    const line = incomplete()!;
    expect(line.id).not.toBe("");
    expect(screen.getByTestId("glance-aum").getAttribute("aria-describedby")).toBe(
      `${screen.getByTestId("glance-aum-stamp").id} ${line.id}`,
    );
    expect(line.firstElementChild?.textContent).toBe("\u26a0");
    expect(line.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("GlancePanel on the Overview (198 plan 01)", () => {
  afterEach(() => cleanup());

  it("a ready payload with a 400-day record prints the series' figures and the holdings figures", () => {
    render(<AllocationDashboardV2 {...payload()} />);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
    expect(screen.getByTestId("glance-sharpe").textContent).toBe("0.43");
    expect(screen.getByTestId("glance-maxdd").textContent).toBe("-5.00%");
    // 289 G1: the holdings sum (50,000 + 2,000) no longer prints as capital, and the
    // baseline's `aum` trap never did. The cell that stood here counts strategies.
    expect(screen.queryByTestId("glance-book-equity")).toBeNull();
    expect(screen.getByTestId("glance-positions").textContent).toBe("2");
    expect(screen.getByTestId("glance-ytd").className).toContain(
      "text-positive",
    );
    expect(screen.getByTestId("glance-maxdd").className).toContain(
      "text-negative",
    );
  });

  it("Positions counts every row, and the holdings sum of spot value plus derivative P&L prints nowhere in the glance", () => {
    render(
      <AllocationDashboardV2
        {...payload({
          holdingsSummary: [spot(10_000), deriv(1_500), deriv(-500)],
        })}
      />,
    );
    expect(screen.getByTestId("glance-positions").textContent).toBe("3");
    // 10,000 + 1,500 - 500 = 11,000 was the figure the removed cell printed.
    expect(glance().textContent).not.toContain("11,000");
  });

  it("Positions prints thousands separators", () => {
    const rows = Array.from({ length: 1234 }, (_, i) =>
      spot(1, { symbol: `S${i}` }),
    );
    render(<AllocationDashboardV2 {...payload({ holdingsSummary: rows })} />);
    expect(screen.getByTestId("glance-positions").textContent).toBe("1,234");
  });

  it("a 60-day record withholds Sharpe: a toneless dash, the 194 reason in title and sr-only text", () => {
    // 60 days ending 2026-03-01 start on 1 January, so the year is covered and YTD prints.
    const equityDailyReturns = returnsEnding("2026-03-01", 60);
    render(<AllocationDashboardV2 {...payload({ equityDailyReturns })} />);
    const cell = screen.getByTestId("glance-sharpe");
    const reason = withheldCellTitle(recordOf(equityDailyReturns));
    expect(cell.querySelector("[title]")?.getAttribute("title")).toBe(reason);
    expect(cell.querySelector(".sr-only")?.textContent).toBe(reason);
    expect(cell.textContent).not.toMatch(/\d\.\d\d/);
    expect(cell.className).not.toContain("text-positive");
    expect(cell.className).not.toContain("text-negative");
    // The other two risk and return cells are judged by nothing: they stay.
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
    expect(screen.getByTestId("glance-maxdd").textContent).toBe("-5.00%");
  });

  it("a 200-day record shows Sharpe with the under-one-year marker", () => {
    render(
      <AllocationDashboardV2
        {...payload({ equityDailyReturns: returnsEnding("2026-11-06", 200) })}
      />,
    );
    const cell = screen.getByTestId("glance-sharpe");
    expect(cell.textContent).toContain("0.60");
    expect(cell.textContent).toContain("<1y");
    expect(cell.querySelector("[title]")?.getAttribute("title")).toBe(
      shortTrackMarkerTitle(200),
    );
  });

  it("293 PERF-01 (supersedes 198 C7): a rebuilding history prints dashes for Return and Risk and keeps Holdings", () => {
    render(
      <AllocationDashboardV2
        {...payload({ equityHistoryState: "rebuilding" })}
      />,
    );
    // The factsheet prints nothing while the history rebuilds, so neither does the glance,
    // even with a live baseline in the payload.
    for (const id of ["glance-ytd", "glance-sharpe", "glance-maxdd"]) {
      expect(screen.getByTestId(id).textContent, id).toMatch(/^—/);
      expect(screen.getByTestId(id).textContent, id).not.toMatch(/\d/);
      expect(screen.getByTestId(id).className, id).not.toMatch(/text-(positive|negative)/);
    }
    expect(screen.getByTestId("glance-positions").textContent).toBe("2");
  });

  it("allKeysStale keeps the three return and risk values, as the factsheet does (293 OI-11), and Holdings", () => {
    render(<AllocationDashboardV2 {...payload({ allKeysStale: true })} />);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
    expect(screen.getByTestId("glance-sharpe").textContent).toBe("0.43");
    expect(screen.getByTestId("glance-maxdd").textContent).toBe("-5.00%");
    expect(screen.getByTestId("glance-positions").textContent).toBe("2");
  });

  it("the glance no longer prints the unreported-derivative caption: it described the figure that left (288 OI-1)", () => {
    render(
      <AllocationDashboardV2
        {...payload({ holdingsSummary: [spot(1_000), deriv(null), deriv(null)] })}
      />,
    );
    expect(glance().textContent).not.toContain("Excludes");
  });

  it("the empty-book connect card replaces everything: no glance region", () => {
    render(
      <AllocationDashboardV2
        {...payload({ holdingsSummary: [], hasConnectedKeys: false })}
      />,
    );
    expect(screen.queryByRole("region", { name: "Allocation at a glance" })).toBeNull();
    expect(screen.queryByTestId("glance-ytd")).toBeNull();
  });

  it("the stamp names the series' last day and the newest holdings read, from the payload and never a clock", () => {
    render(
      <AllocationDashboardV2
        {...payload({
          holdingsSummary: [
            spot(1, { asof: "2026-11-05" }),
            spot(1, { symbol: "ETH", asof: "2026-11-07" }),
          ],
        })}
      />,
    );
    expect(glance().textContent).toContain(
      "Figures through Nov\u00a06,\u00a02026 · holdings read Nov\u00a07,\u00a02026",
    );
  });

  it("with no asof on any row only the first half of the stamp renders", () => {
    render(<AllocationDashboardV2 {...payload()} />);
    expect(glance().textContent).toContain("Figures through Nov\u00a06,\u00a02026");
    expect(glance().textContent).not.toContain("holdings read");
  });

  // 293 G6: the reader learns which series the figures are, and how old it is.
  it("293 G6: the caption names the one series and the allocation's stored compute time", () => {
    render(
      <AllocationDashboardV2
        {...payload({ derivedCurveComputedAt: "2027-03-16T01:52:00Z" })}
      />,
    );
    expect(within(glance()).getByText("YTD TWR")).toBeInTheDocument();
    expect(glanceCaption()).toBe(
      "Return and risk: one series for your allocation, each strategy weighted by its capital the day before. Computed Mar\u00a016,\u00a02027, 01:52\u00a0UTC.",
    );
  });

  it("293 G6: with no compute time the caption says nothing about time", () => {
    render(<AllocationDashboardV2 {...payload({ derivedCurveComputedAt: null })} />);
    expect(glanceCaption()).toBe(
      "Return and risk: one series for your allocation, each strategy weighted by its capital the day before.",
    );
  });

  // 293 OI-13: a figure in dollars says so, beside the group it belongs to.
  it("293 OI-13: the Return and Risk groups name the USD view; Holdings counts things and does not", () => {
    render(<AllocationDashboardV2 {...payload()} />);
    const eyebrowOf = (testId: string) =>
      screen.getByTestId(testId).closest(".grid")!.previousElementSibling!.textContent;
    expect(eyebrowOf("glance-ytd")).toBe("Return \u00b7 USD");
    expect(eyebrowOf("glance-sharpe")).toBe("Risk \u00b7 USD");
    expect(eyebrowOf("glance-positions")).toBe("Holdings");
  });

  it.each(["ready", "rebuilding"] as const)(
    "293 OI-13: the Risk section says it is in USD beside its heading, and stays named Risk (%s history)",
    (equityHistoryState) => {
      render(<AllocationDashboardV2 {...payload({ equityHistoryState })} />);
      const heading = within(screen.getByRole("region", { name: "Risk" })).getByRole("heading", {
        name: "Risk",
      });
      expect(heading.nextElementSibling?.textContent).toBe("Risk \u00b7 USD");
    },
  );

  it("a book with no returns yet prints dashes for return and risk and never throws", () => {
    render(<AllocationDashboardV2 {...payload({ equityDailyReturns: [] })} />);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("—No return to show for this year yet.");
    expect(screen.getByTestId("glance-sharpe").textContent).toBe("—");
    expect(screen.getByTestId("glance-positions").textContent).toBe("2");
  });

  it("stacks on its own container's width, never a viewport breakpoint (E2)", () => {
    render(<AllocationDashboardV2 {...payload()} />);
    const html = glance().outerHTML;
    expect(html).toContain("@container");
    // Not earlier: at 655px (a tablet) a seven-figure amount ran into the next cell.
    expect(html).toContain("@4xl:grid-cols-3");
    // The AUM row above holds one figure, so its label and date may share a line earlier.
    expect(html).not.toMatch(/@(sm|md|lg|xl|2xl|3xl):(grid-cols-\d|border)/);
    expect(html).not.toMatch(/(^|\s)(sm|md|lg|xl):grid-cols/);
  });
});

describe("289-05 G1: the Strategies cell takes the place of Allocation equity", () => {
  afterEach(() => cleanup());

  const THREE = [
    { id: "key-okx", exchange: "okx", label: "Main", is_active: true },
    { id: "key-bin", exchange: "binance", label: "Spot", is_active: true },
    { id: "key-byb", exchange: "bybit", label: "Perp", is_active: true },
  ];

  it("prints the number of strategy rows in the shipped Cell value style", () => {
    render(
      <AllocationDashboardV2
        {...aumPayload({
          apiKeys: THREE as never,
          keyTerminals: [
            terminal({ apiKeyId: "key-okx", levelUsd: 500_000 }),
            terminal({ apiKeyId: "key-bin", levelUsd: 450_000 }),
            terminal({ apiKeyId: "key-byb", levelUsd: 300_000 }),
          ] as never,
        })}
      />,
    );
    const cell = screen.getByTestId("glance-strategies");
    expect(cell.textContent).toBe("3");
    expect(cell.className).toContain("font-mono text-lg font-medium tabular-nums");
    expect(within(glance()).getByText("Strategies")).toBeInTheDocument();
    // It sits in the Holdings group beside Positions.
    expect(cell.closest("div[class*='grid-cols-2']")).toBe(
      screen.getByTestId("glance-positions").closest("div[class*='grid-cols-2']"),
    );
  });

  it("Rule 9: the removed cell, its label and its holdings-sum figure are gone from the glance", () => {
    render(<AllocationDashboardV2 {...aumPayload()} />);
    expect(screen.queryByTestId("glance-book-equity")).toBeNull();
    expect(within(glance()).queryByText("Allocation equity")).toBeNull();
    expect(glance().textContent).not.toContain("Allocation equity");
    // The holdings sum on this page is 310,000: no cell of the glance prints it.
    expect(glance().textContent).not.toContain("310,000");
  });

  it.each([
    ["the terminals are not known (a row written before 289)", { keyTerminals: null }],
    ["the history is rebuilding", { equityHistoryState: "rebuilding", equityDailyPoints: [] }],
  ] as const)("a dash with no tone when %s (OI-8 interim)", (_name, over) => {
    render(<AllocationDashboardV2 {...aumPayload(over as never)} />);
    const cell = screen.getByTestId("glance-strategies");
    expect(cell.textContent).toBe("\u2014");
    expect(cell.className).not.toMatch(/text-(positive|negative|warning|accent)/);
  });

  it("a ready curve whose terminal list is empty has no S2 rows to count: a dash, never a 0 beside a printed AUM", () => {
    render(<AllocationDashboardV2 {...aumPayload({ keyTerminals: [] })} />);
    expect(screen.getByTestId("glance-strategies").textContent).toBe("\u2014");
  });
});

// ---------------------------------------------------------------------------
// Gap 198-UAT-01 (D-10, research C7, D-06). Rule 9: in the 2026-11-09 browser
// UAT the founder read a glance printing YTD TWR, Sharpe and Max DD, and
// directly under it a note saying those figures were not shown. Phase 293
// (PERF-01): the glance's figures are the withheld history's own, so they are
// dashes that point at the note. This agreement test renders the full Overview for
// every rebuild reason, because a per-component pin cannot see the two surfaces
// disagree.
// ---------------------------------------------------------------------------

describe("198-UAT-01: the glance and the missing-data note agree on a rebuilding Overview", () => {
  afterEach(() => cleanup());

  const REASONS = [
    "duplicate_account",
    "key_not_syncing",
    "shared_account_no_working_key",
    "history_read_failed",
    "account_identity_pending",
    "awaiting_derivation",
    "derivation_rejected",
    "shared_account_history_truncated",
    null,
  ] as const;

  // 198-14 SFH-02: the claim is "the note says return or risk is missing", so the
  // check matches the singular and the plural. The one legitimate use of the word
  // is awaiting_derivation's description of the daily run ("each account's returns
  // and cash flows"), which is stripped first.
  const namesReturnOrRisk = (text: string) =>
    /\b(returns?|risks?)\b/i.test(
      text.replace("each account's returns and cash flows", ""),
    );

  // The reasons whose book-level line names what the history hides.
  const NAMES_THE_HIDDEN_HISTORY = new Set<string | null>([
    "awaiting_derivation",
    "derivation_rejected",
    null,
  ]);

  it.each(REASONS)(
    "reason %s: each return and risk cell is a dash that points at the note, and the note names neither return nor risk",
    (reason) => {
      render(
        <AllocationDashboardV2
          {...payload({
            equityHistoryState: "rebuilding",
            equityHistoryRebuildReason: reason,
          })}
        />,
      );
      const pointer = "No live figures yet. See the note below.";
      for (const id of ["glance-ytd", "glance-sharpe", "glance-maxdd"]) {
        expect(screen.getByTestId(id).textContent, id).toBe(`—${pointer}`);
      }

      const note = screen.getByTestId("overview-missing-data");
      expect(namesReturnOrRisk(note.textContent!)).toBe(false);
      // 289-05: the AUM row's refused-state caption ends "See the note below." by
      // the approved 288 copy, and it points at this very note about a dash it
      // prints. 198-UAT-01 (D-10) is about cells that PRINT a value, so the AUM row
      // is taken out of the text, with the three dash pointers above, and everything
      // else is held to the original rule.
      const aumRowText = screen.getByTestId("glance-aum-row").textContent!;
      expect(
        document.body.textContent!.replace(aumRowText, "").replaceAll(pointer, ""),
      ).not.toMatch(/note below/i);
      const riskLine = document.querySelector("#risk > p");
      expect(riskLine, "the Risk section's not-ready line").not.toBeNull();
      expect(namesReturnOrRisk(riskLine!.textContent!)).toBe(false);
      expect(riskLine!.textContent).toContain("See the note above.");
      if (NAMES_THE_HIDDEN_HISTORY.has(reason)) {
        expect(note.textContent!.toLowerCase()).toContain(
          "the equity chart and the ratios built from it",
        );
      }
    },
  );
});

// ---------------------------------------------------------------------------
// 198-14 SFH-01. A rebuilding history prints every Return and Risk cell as a
// dash, and the note below is the only explanation. So that state, and only that
// state, carries the sr-only pointer. A cell that prints a value never does (the
// 198-UAT-01 contradiction), and a withheld Sharpe carries its own reason.
// ---------------------------------------------------------------------------

describe("198-14 SFH-01: the sr-only pointer is narrow", () => {
  afterEach(() => cleanup());

  const POINTER = "No live figures yet. See the note below.";
  const CELLS = ["glance-ytd", "glance-sharpe", "glance-maxdd"] as const;
  // A ready history with a gap to name: values above, a note below.
  const READY_WITH_NOTE = {
    apiKeys: [OKX_KEY] as never,
    keyDataGaps: [
      {
        apiKeyIds: ["key-okx"],
        cause: "not_syncing",
        firstMissingDay: "2026-10-03",
        ranges: [{ from: "2026-10-03", to: "2026-10-11" }],
      },
    ] as never,
  };

  it("with the empty live baseline and a rebuilding reason, each Return and Risk dash points at the note", () => {
    render(
      <AllocationDashboardV2
        {...payload({
          equityHistoryState: "rebuilding",
          equityHistoryRebuildReason: "key_not_syncing",
          liveBaselineMetrics: emptyLiveBaselineMetrics([]),
        })}
      />,
    );
    expect(screen.getByTestId("overview-missing-data")).toBeInTheDocument();
    for (const id of CELLS) {
      const cell = screen.getByTestId(id);
      expect(cell.textContent, id).toBe(`—${POINTER}`);
      expect(cell.querySelector(".sr-only")?.textContent, id).toBe(POINTER);
    }
    // Holdings cells are not Return or Risk cells and carry no pointer.
    expect(screen.getByTestId("glance-positions").textContent).not.toContain(
      POINTER,
    );
  });

  it("with every key stale and the history rebuilding the dashes still point at the note: stale blanks nothing (293 OI-11)", () => {
    render(
      <AllocationDashboardV2
        {...payload({
          allKeysStale: true,
          equityHistoryState: "rebuilding",
          equityHistoryRebuildReason: "key_not_syncing",
          liveBaselineMetrics: emptyLiveBaselineMetrics([]),
        })}
      />,
    );
    for (const id of CELLS) {
      expect(screen.getByTestId(id).textContent, id).toBe(`—${POINTER}`);
    }
  });

  it("a cell that prints a value never carries the pointer, even with a note below", () => {
    render(<AllocationDashboardV2 {...payload(READY_WITH_NOTE)} />);
    expect(screen.getByTestId("overview-missing-data")).toBeInTheDocument();
    expect(glance().textContent).not.toContain(POINTER);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
  });

  it("a withheld Sharpe carries its own reason, never the pointer", () => {
    render(
      <AllocationDashboardV2
        {...payload({
          ...READY_WITH_NOTE,
          equityDailyReturns: returnsEnding("2026-03-01", 60),
        })}
      />,
    );
    expect(screen.getByTestId("overview-missing-data")).toBeInTheDocument();
    const cell = screen.getByTestId("glance-sharpe");
    expect(cell.textContent).not.toContain(POINTER);
    expect(cell.querySelector(".sr-only")?.textContent).toBe(
      withheldCellTitle(recordOf(returnsEnding("2026-03-01", 60))),
    );
  });

  it("a ready book with no returns yet renders dashes with no note and no pointer", () => {
    render(<AllocationDashboardV2 {...payload({ equityDailyReturns: [] })} />);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("—No return to show for this year yet.");
    expect(screen.queryByTestId("overview-missing-data")).toBeNull();
    expect(glance().textContent).not.toContain(POINTER);
  });
});
