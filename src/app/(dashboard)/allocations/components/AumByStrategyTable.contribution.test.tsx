import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

// queries.ts is server-only; the mount arms below render the dashboard, which imports it.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { AumByStrategyTable } from "./AumByStrategyTable";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { readKeyContributions, type KeyContribution } from "@/lib/book-performance";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { bookGlanceFigures } from "../lib/book-glance";

// ---------------------------------------------------------------------------
// Phase 293 plan 09 (PERF-01; 293 UI-SPEC S2). "Contribution YTD": each strategy's stored
// share of the allocation's YTD return, in points. An allocator reads the column as an
// explanation of the YTD TWR above it, so the Total must be the whole stored sum and a
// figure that does not exist must be a dash, never a zero.
// ---------------------------------------------------------------------------

vi.mock("./AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("../widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));

// The hand literal of plan 01: the book returned 10% then 5%, so 1.10 * 1.05 - 1 = 0.155.
// Key a earned the whole first day and key b the whole second one. Linked (Carino), a day's
// factor is [ln(1+r)/r] / [ln(1.155)/0.155]:
//   a = 0.155 * ln(1.10) / ln(1.155) = 0.102519...
//   b = 0.155 * ln(1.05) / ln(1.155) = 0.052480...
const YTD = 0.155;
const A = 0.10251937963701728;
const B = 0.05248062036298275;

const AUM = { usd: 1_250_000, asOfDay: "2027-03-15" };

function row(over: Partial<StrategyRow> & { apiKeyId: string }): StrategyRow {
  return {
    label: over.apiKeyId,
    capitalUsd: 625_000,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
    incompleteDay: null,
    ...over,
  };
}

const ROWS = [row({ apiKeyId: "a" }), row({ apiKeyId: "b" })];

function renderTable(
  keyContributions: KeyContribution[] | null,
  {
    rows = ROWS,
    ytd = YTD,
    perKey = {},
  }: {
    rows?: StrategyRow[];
    ytd?: number | null;
    perKey?: Record<string, Array<{ date: string; value: number }>>;
  } = {},
) {
  return render(
    <AumByStrategyTable
      aum={AUM}
      rows={rows}
      perKeyReturnsByApiKeyId={perKey}
      totalYtdTwr={ytd}
      keyContributions={keyContributions}
    />,
  );
}

const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent).join(" | ");
const WITHOUT_CONTRIBUTION = "Strategy | AUM | Share of AUM | Share of risk | Last day | Return YTD";
const WITH_CONTRIBUTION = "Strategy | AUM | Share of AUM | Share of risk | Last day | Return YTD | Contribution YTD";
const FIGURE = '[data-testid="aum-contribution-ytd"]';
const contributionCells = () =>
  screen.getAllByTestId("aum-strategy-row").map((r) => within(r).getAllByRole("cell")[6]);
const totalCells = () => within(screen.getByTestId("aum-total-row")).getAllByRole("cell");
const totalContribution = () => totalCells()[5];

// 1.10 * 1.05 * 1.00 - 1 = 0.155 year to date.
const BOOK_RETURNS = [
  { date: "2027-01-01", value: 0.1 },
  { date: "2027-01-02", value: 0.05 },
  { date: "2027-03-15", value: 0 },
];

function mountPayload(over: Partial<MyAllocationDashboardPayload> = {}): MyAllocationDashboardPayload {
  const terminal = (apiKeyId: string, levelUsd: number) => ({
    apiKeyId,
    levelUsd,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
  });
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
    analytics: null,
    apiKeys: [
      { id: "a", exchange: "okx", label: "Main", is_active: true },
      { id: "b", exchange: "binance", label: "Spot", is_active: true },
    ],
    holdingsSummary: [],
    flaggedHoldings: [],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_250_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2027-03-16T01:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    equityDailyReturns: BOOK_RETURNS,
    liveBaselineMetrics: null,
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [terminal("a", 850_000), terminal("b", 400_000)],
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}
// A label names a year once it is over (`endedYear`), so the clock stands still inside the fixtures' year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
});

describe("293-09 S2: Contribution YTD (PERF-01)", () => {
  afterEach(() => cleanup());

  it("tracer: each strategy's stored contribution in points, in the last column, and the Total prints the YTD TWR's digits", () => {
    renderTable([
      { apiKeyId: "b", contributionYtd: B },
      { apiKeyId: "a", contributionYtd: A },
    ]);
    expect(headers()).toBe(WITH_CONTRIBUTION);
    // Matched by key, not by position: the stored list is in the other order.
    expect(contributionCells().map((c) => c.textContent)).toEqual(["+10.3 pts", "+5.2 pts"]);
    for (const cell of contributionCells()) {
      expect(cell.querySelector(FIGURE)).toHaveClass("text-positive");
    }
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(totalCells()[4].textContent).toBe("+15.5%");
  });

  it("a key with no row stays in the Total: the Total contribution is the YTD TWR, not the sum of the rows shown", () => {
    // b's 0.05248... split between b and a key that has left the allocation. Rows alone: 14.3.
    const departed = 0.01248062036298275;
    const list = [
      { apiKeyId: "a", contributionYtd: A },
      { apiKeyId: "b", contributionYtd: 0.04 },
      { apiKeyId: "gone", contributionYtd: departed },
    ];
    expect(Math.abs(A + 0.04 + departed - YTD)).toBeLessThan(1e-12);
    renderTable(list);
    expect(screen.getAllByTestId("aum-strategy-row")).toHaveLength(2);
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(totalCells()[4].textContent).toBe("+15.5%");
  });

  it("the dashboard hands the stored contributions to the table, and their sum is the glance's own YTD TWR", () => {
    const keyContributions = [
      { apiKeyId: "a", contributionYtd: A },
      { apiKeyId: "b", contributionYtd: B },
    ];
    const glance = bookGlanceFigures(
      buildAllocatorPortfolioFactsheetPayload([], {
        allocatorId: "alloc-1",
        portfolioName: null,
        computedAt: "2027-03-16T01:52:00Z",
        dailyReturns: BOOK_RETURNS,
      }),
    );
    expect(Math.abs(A + B - (glance.ytd as number))).toBeLessThan(1e-12);

    render(<AllocationDashboardV2 {...mountPayload({ keyContributions })} />);
    expect(headers()).toBe(WITH_CONTRIBUTION);
    expect(contributionCells().map((c) => c.textContent)).toEqual(["+10.3 pts", "+5.2 pts"]);
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+15.5%");
  });

  it("a curve that enters a new year before its first return prints no year in the Total: last year's figure would sit under this year's day", () => {
    const day = "2027-01-01";
    const returns = [{ date: "2026-01-01", value: 0.1 }, { date: "2026-12-31", value: 0.05 }];
    render(
      <AllocationDashboardV2
        {...mountPayload({
          keyContributions: [{ apiKeyId: "a", contributionYtd: A }, { apiKeyId: "b", contributionYtd: B }],
          equityDailyReturns: returns,
          equityDailyPoints: [...returns, { date: day }].map((r, i, all) => ({
            date: r.date,
            value: i === all.length - 1 ? AUM.usd : AUM.usd - 1,
          })),
        })}
      />,
    );
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+15.5%");
    expect(totalCells()[4].textContent).toBe("\u2014No return to show for this year yet.");
    expectNoContribution(totalContribution());
  });

  it("a payload without the field has no contribution column on the dashboard", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    expect(headers()).toBe(WITHOUT_CONTRIBUTION);
  });
});

// OI-8: its own sentence. "No return to show" would sit beside a Return YTD that prints one.
const NO_CONTRIBUTION = "\u2014No contribution to show for this year yet.";

/** The dash with its reason, and no tone: a missing figure is neither good nor bad news. */
function expectNoContribution(cell: HTMLElement) {
  expect(cell.textContent).toBe(NO_CONTRIBUTION);
  expect(cell.querySelector(".sr-only")?.textContent).toBe("No contribution to show for this year yet.");
  expect(cell.innerHTML).not.toMatch(/text-(positive|negative)/);
}

const otherRow = () => screen.queryByTestId("aum-other-row");

describe("293-09 S2: Contribution YTD states (OI-8, OI-9, OI-12, OI-17)", () => {
  afterEach(() => cleanup());

  it("no stored list: no contribution column, no contribution cell and no caption (OI-9)", () => {
    renderTable(null);
    expect(headers()).toBe(WITHOUT_CONTRIBUTION);
    expect(within(screen.getAllByTestId("aum-strategy-row")[0]).getAllByRole("cell")).toHaveLength(6);
    expect(totalCells()).toHaveLength(5);
    expect(otherRow()).toBeNull();
  });

  it("a stored but empty list: every contribution is a dash with its reason, the Total included, never 0.0 pts", () => {
    renderTable([]);
    expect(headers()).toBe(WITH_CONTRIBUTION);
    contributionCells().forEach(expectNoContribution);
    expectNoContribution(totalContribution());
    expect(otherRow()).toBeNull();
  });

  it("a stored value that is not a number reaches the table as a dash, never a zero", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderTable(
      readKeyContributions({
        version: 2,
        is_trustworthy: true,
        key_contributions: [
          { api_key_id: "a", contribution_ytd: Number.NaN },
          { api_key_id: "b", contribution_ytd: B },
        ],
      }),
    );
    vi.restoreAllMocks();
    contributionCells().forEach(expectNoContribution);
    expectNoContribution(totalContribution());
  });

  it("one gate: while the glance's YTD TWR is a dash no contribution prints, though values are stored (OI-17)", () => {
    renderTable(
      [
        { apiKeyId: "a", contributionYtd: A },
        { apiKeyId: "b", contributionYtd: 0.04 },
        { apiKeyId: "gone", contributionYtd: 0.0125 },
      ],
      { ytd: null },
    );
    contributionCells().forEach(expectNoContribution);
    expectNoContribution(totalContribution());
    expect(otherRow()).toBeNull();
  });

  it("a key with no stored entry is a dash with its reason, and the Total sums the entries there are", () => {
    renderTable([{ apiKeyId: "a", contributionYtd: 0.032 }], { ytd: 0.032 });
    const [a, b] = contributionCells();
    expect(a.textContent).toBe("+3.2 pts");
    expectNoContribution(b);
    expect(totalContribution().textContent).toBe("+3.2 pts");
  });

  it("a key not priced on the latest day and a wallet-only key keep their stored contributions", () => {
    renderTable(
      [
        { apiKeyId: "wallet", contributionYtd: 0.021 },
        { apiKeyId: "late", contributionYtd: -0.008 },
      ],
      {
        rows: [
          row({ apiKeyId: "wallet", basis: "wallet_only" }),
          row({ apiKeyId: "late", capitalUsd: null, pricedThrough: null, incompleteDay: "2027-03-15" }),
        ],
        ytd: 0.013,
      },
    );
    expect(contributionCells().map((c) => c.textContent)).toEqual(["+2.1 pts", "-0.8 pts"]);
    expect(contributionCells()[1].querySelector(FIGURE)).toHaveClass("text-negative");
    expect(totalContribution().textContent).toBe("+1.3 pts");
  });

  it("a contribution that rounds to zero prints 0.0 pts with no tone: no gain or loss the reader cannot see", () => {
    renderTable([
      { apiKeyId: "a", contributionYtd: 0.0004 },
      { apiKeyId: "b", contributionYtd: -0.0004 },
    ]);
    for (const cell of contributionCells()) {
      expect(cell.textContent).toBe("0.0 pts");
      expect(cell.innerHTML).not.toMatch(/text-(positive|negative)/);
    }
  });

  it("one strategy: its contribution, the Total and the YTD TWR print the same digits, as does its own return (OI-12)", () => {
    renderTable([{ apiKeyId: "a", contributionYtd: 0.155 }], {
      rows: [row({ apiKeyId: "a", capitalUsd: AUM.usd })],
      perKey: { a: BOOK_RETURNS },
    });
    expect(contributionCells()[0].textContent).toBe("+15.5 pts");
    expect(totalContribution().textContent).toBe("+15.5 pts");
    expect(totalCells()[4].textContent).toBe("+15.5%");
    expect(
      within(screen.getByTestId("aum-strategy-row")).getByTestId("aum-return-ytd").textContent,
    ).toBe("+15.5%");
  });
});

describe("293-09 S2: the keys the Total counts that have no row", () => {
  afterEach(() => cleanup());

  const withDeparted = (...departed: number[]) => [
    { apiKeyId: "a", contributionYtd: A },
    { apiKeyId: "b", contributionYtd: 0.04 },
    ...departed.map((contributionYtd, i) => ({ apiKeyId: `gone-${i}`, contributionYtd })),
  ];

  // Without the row the figures shown do not reach the Total and nothing says why. Such a key can
  // still be connected (its key only stopped working), so the row never says it has left.
  it("they share one row of their own, last above the Total, that claims nothing about why", () => {
    // 0.0042 + 0.0001 = 0.0043, so 0.43 pts.
    renderTable(withDeparted(0.0042, 0.0001));
    expect(otherRow()?.textContent).toBe("Accounts not in today's AUM+0.4 pts");
    expect(screen.getByTestId("aum-by-strategy").textContent).not.toContain("no longer in your allocation");
    const rows = screen.getAllByTestId("aum-strategy-row");
    expect(rows[rows.length - 1].nextElementSibling).toBe(otherRow());
  });

  it("a loss keeps its minus", () => {
    renderTable(withDeparted(-0.0043));
    expect(otherRow()?.textContent).toBe("Accounts not in today's AUM-0.4 pts");
  });

  it("a sum that rounds to zero says nothing, and neither does a book with every key shown", () => {
    renderTable(withDeparted(0.0004));
    expect(otherRow()).toBeNull();
    cleanup();
    renderTable(withDeparted());
    expect(otherRow()).toBeNull();
  });
});

describe("the contribution steps", () => {
  afterEach(() => cleanup());

  // jsdom 31 prints a style number with six significant digits, as browsers do: 66.6667. Two edges
  // can then differ by 0.0002; three decimals allow that and stay far under a pixel.
  const DRAWN = 3;

  /** Where a bar starts and ends, in percent of the scale, read off its inline style. */
  const bars = () =>
    screen.getAllByTestId("aum-contribution-bar").map((b) => {
      const left = parseFloat(b.style.left);
      return { left, right: left + parseFloat(b.style.width) };
    });

  it("each bar starts where the one above ended, and the last one ends where the Total's bar ends", () => {
    renderTable(
      [
        { apiKeyId: "a", contributionYtd: 0.06 },
        { apiKeyId: "b", contributionYtd: -0.02 },
        { apiKeyId: "gone", contributionYtd: 0.01 },
      ],
      { ytd: 0.05 },
    );
    const [a, b, other, total] = bars();
    // The scale runs from 0 to 6 points: a fills it, b takes 2 back, the rest adds 1.
    expect(a.left).toBe(0);
    expect(a.right).toBeCloseTo(100, DRAWN);
    expect(b.right).toBeCloseTo(a.right, DRAWN);
    expect(b.left).toBeCloseTo((4 / 6) * 100, DRAWN);
    expect(other.left).toBeCloseTo(b.left, DRAWN);
    expect(total.left).toBe(0);
    expect(other.right).toBeCloseTo(total.right, DRAWN);
    expect(total.right).toBeCloseTo((5 / 6) * 100, DRAWN);
  });

  it("a year that is down keeps zero inside the scale, and a key without a figure draws no bar", () => {
    renderTable([{ apiKeyId: "a", contributionYtd: -0.04 }], { ytd: -0.04 });
    const [a, total] = bars();
    expect(bars()).toHaveLength(2);
    expect(a.left).toBeCloseTo(0, DRAWN);
    expect(a.right).toBeCloseTo(100, DRAWN);
    expect(total).toEqual(a);
  });
});
