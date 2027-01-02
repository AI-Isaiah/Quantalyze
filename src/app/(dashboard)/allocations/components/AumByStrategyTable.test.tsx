import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

// queries.ts is server-only; the mount arm below renders the dashboard, which imports it.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import { AumByStrategyTable } from "./AumByStrategyTable";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { formatDay } from "@/lib/utils";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 289 plan 06 (BAUM-03, BAUM-05, EXPO-02; 288 S2). "AUM by strategy": one row
// per key terminal under the glance, a Total row that is the S1 figure and never the
// sum of the printed rows. Expected day strings are built with `formatDay`, which
// joins its parts with U+00A0.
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

function row(over: Partial<StrategyRow> & { apiKeyId: string; label: string }): StrategyRow {
  return {
    capitalUsd: 0,
    pricedThrough: "2027-03-15",
    readingDay: "2027-03-15",
    basis: "account_equity",
    incompleteDay: null,
    ...over,
  };
}

const AUM = { usd: 1_250_000, asOfDay: "2027-03-15" };

function renderTable(
  rows: StrategyRow[],
  aum: { usd: number; asOfDay: string } = AUM,
  perKey: Record<string, Array<{ date: string; value: number }>> = {},
  totalYtdTwr: number | null = null,
) {
  return render(
    <AumByStrategyTable
      aum={aum}
      rows={rows}
      perKeyReturnsByApiKeyId={perKey}
      totalYtdTwr={totalYtdTwr}
    />,
  );
}

const cellsOf = (r: HTMLElement) => within(r).getAllByRole("cell");

// The founder's sr-only reason for a Return YTD dash (plan 289-13, q6-copy, 2026-12-21).
const NO_RETURN_SR = "No return to show for this year yet.";
// A label names a year once it is over (`endedYear`), so the clock stands still inside the fixtures' year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
});

describe("289-06 S2: the breakdown table (BAUM-03, EXPO-02)", () => {
  afterEach(() => cleanup());

  it("tracer: one row per terminal, largest capital first, with the Total as the S1 figure", () => {
    // Rows are handed over in the wrong order on purpose: the table sorts nothing itself
    // other than what `buildStrategyRows` already sorted, so the order here is the
    // reader's. The tracer feeds them sorted and pins what each cell prints.
    renderTable([
      row({ apiKeyId: "a", label: "OKX — Main", capitalUsd: 600_000, pricedThrough: "2027-03-15" }),
      row({ apiKeyId: "b", label: "Binance — Spot", capitalUsd: 400_000, pricedThrough: "2027-03-14" }),
      row({ apiKeyId: "c", label: "Bybit — Perp", capitalUsd: 250_000, pricedThrough: "2027-03-13" }),
    ]);
    const heading = screen.getByRole("heading", { level: 2, name: "AUM by strategy" });
    expect(heading).toBeInTheDocument();

    const table = screen.getByRole("table");
    const bodyRows = within(table).getAllByTestId("aum-strategy-row");
    expect(bodyRows).toHaveLength(3);
    const cells = bodyRows.map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(cells.map((c) => c[1])).toEqual(["$600,000", "$400,000", "$250,000"]);
    expect(cells.map((c) => c[2])).toEqual(["48.0%", "32.0%", "20.0%"]);
    // A row says its own day only when it is not the AUM day.
    expect(bodyRows.map((r) => within(r).queryByTestId("aum-priced-through")?.textContent)).toEqual([
      undefined,
      `Priced through ${formatDay("2027-03-14")}`,
      `Priced through ${formatDay("2027-03-13")}`,
    ]);

    const total = within(table).getByTestId("aum-total-row");
    expect(within(total).getByRole("rowheader").textContent).toBe("Total");
    const totalCells = within(total).getAllByRole("cell").map((c) => c.textContent);
    expect(totalCells[0]).toBe("$1,250,000");
    expect(totalCells[1]).toBe("100.0%");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Strategy",
      "AUM",
      "Share of AUM",
      "Share of risk",
      "Last day",
      "Return YTD",
    ]);
  });

  it("the Total is S1, not the printed rows' sum (T-289-14)", () => {
    // 333333.4 + 333333.3 + 333333.3 = 1,000,000 unrounded; each row prints $333,333, so the
    // PRINTED rows sum to $999,999. The Total must read the S1 figure.
    renderTable(
      [
        row({ apiKeyId: "a", label: "A", capitalUsd: 333_333.4 }),
        row({ apiKeyId: "b", label: "B", capitalUsd: 333_333.3 }),
        row({ apiKeyId: "c", label: "C", capitalUsd: 333_333.3 }),
      ],
      { usd: 1_000_000, asOfDay: "2027-03-15" },
    );
    const bodyRows = screen.getAllByTestId("aum-strategy-row");
    for (const r of bodyRows) {
      expect(within(r).getAllByRole("cell")[1].textContent).toBe("$333,333");
    }
    const totalCells = within(screen.getByTestId("aum-total-row"))
      .getAllByRole("cell")
      .map((c) => c.textContent);
    expect(totalCells[0]).toBe("$1,000,000");
  });

  it("is not rendered when there are no rows to show", () => {
    const { container } = renderTable([]);
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });
});

describe("289-06 S2: one strategy, the incomplete row, the basis caption, the rounding caption", () => {
  afterEach(() => cleanup());

  it("one strategy: one row plus the Total, the row's Capital equal to the Total, Share 100.0%, no rounding caption (FQ-2)", () => {
    renderTable([row({ apiKeyId: "a", label: "OKX \u2014 Main", capitalUsd: 1_250_000 })]);
    const only = screen.getByTestId("aum-strategy-row");
    const total = screen.getByTestId("aum-total-row");
    expect(cellsOf(only)[1].textContent).toBe("$1,250,000");
    expect(cellsOf(only)[1].textContent).toBe(cellsOf(total)[0].textContent);
    expect(cellsOf(only)[2].textContent).toBe("100.0%");
    expect(within(total).getByRole("rowheader").textContent).toBe("Total");
    expect(screen.queryByTestId("aum-rounding-caption")).toBeNull();
  });

  it("the incomplete row: capital a toneless dash with sr-only text, the amber caption through DegradeLine, last in order, and the Total counts it as having no figure", () => {
    renderTable([
      row({ apiKeyId: "a", label: "OKX \u2014 Main", capitalUsd: 800_000 }),
      row({ apiKeyId: "b", label: "Bybit \u2014 Perp", capitalUsd: 450_000 }),
      row({
        apiKeyId: "c",
        label: "Deribit \u2014 BTC",
        capitalUsd: null,
        pricedThrough: null,
        readingDay: null,
        basis: null,
        incompleteDay: "2027-03-15",
      }),
    ]);
    const rows = screen.getAllByTestId("aum-strategy-row");
    expect(rows).toHaveLength(3);
    const last = rows[2];
    const cells = cellsOf(last);
    // Capital: a dash, no tone, with its reason for a screen reader.
    expect(cells[1].textContent).toBe(`\u2014not priced for ${formatDay("2027-03-15")}`);
    expect(cells[1].className).not.toMatch(/text-(positive|negative|warning)/);
    const sr = cells[1].querySelector(".sr-only");
    expect(sr?.textContent).toBe(`not priced for ${formatDay("2027-03-15")}`);
    expect(cells[2].textContent).toBe(`\u2014not priced for ${formatDay("2027-03-15")}`);
    // The visible amber caption: one DegradeLine in the Strategy cell.
    const caption = cells[0].querySelector('[data-degrade-id="allocation.aum-by-strategy.not-priced"]');
    expect(caption?.textContent).toBe(`not priced for ${formatDay("2027-03-15")}`);
    expect(caption?.className).toMatch(/text-warning/);
    // The Total label counts it.
    expect(within(screen.getByTestId("aum-total-row")).getByRole("rowheader").textContent).toBe(
      "Total \u00b7 2 of 3 strategies have a capital figure",
    );
  });

  it("every row with a capital figure is plain Total", () => {
    renderTable([
      row({ apiKeyId: "a", label: "A", capitalUsd: 800_000 }),
      row({ apiKeyId: "b", label: "B", capitalUsd: 450_000 }),
    ]);
    expect(within(screen.getByTestId("aum-total-row")).getByRole("rowheader").textContent).toBe("Total");
  });

  it("a wallet-only key prints the amber caption with its reading day; account equity and a null basis print none (BAUM-05)", () => {
    renderTable([
      row({ apiKeyId: "a", label: "A", capitalUsd: 600_000, basis: "wallet_only", readingDay: "2027-03-14" }),
      row({ apiKeyId: "b", label: "B", capitalUsd: 400_000, basis: "account_equity" }),
      row({ apiKeyId: "c", label: "C", capitalUsd: 250_000, basis: null, readingDay: null }),
    ]);
    const rows = screen.getAllByTestId("aum-strategy-row");
    const caption = rows[0].querySelector('[data-degrade-id="allocation.aum-by-strategy.wallet-only"]');
    expect(caption?.textContent).toBe(
      `Counted as wallet balance only: open profit and loss could not be read on ${formatDay("2027-03-14")}.`,
    );
    expect(caption?.className).toMatch(/text-warning/);
    expect(rows[1].querySelector("[data-degrade-id]")).toBeNull();
    expect(rows[2].querySelector("[data-degrade-id]")).toBeNull();
  });

  it("a wallet-only basis with no reading day prints no caption (a basis never travels without its day)", () => {
    renderTable([
      row({ apiKeyId: "a", label: "A", capitalUsd: 1_250_000, basis: "wallet_only", readingDay: null }),
    ]);
    expect(screen.getByTestId("aum-strategy-row").querySelector("[data-degrade-id]")).toBeNull();
  });

  it("the rounding caption renders when the printed rows do not add up to the printed total, with the bound", () => {
    renderTable(
      [
        row({ apiKeyId: "a", label: "A", capitalUsd: 333_333.4 }),
        row({ apiKeyId: "b", label: "B", capitalUsd: 333_333.3 }),
        row({ apiKeyId: "c", label: "C", capitalUsd: 333_333.3 }),
      ],
      { usd: 1_000_000, asOfDay: "2027-03-15" },
    );
    expect(screen.getByTestId("aum-rounding-caption").textContent).toBe(
      "Rows are rounded to whole dollars; their sum can differ from the total by at most $2.",
    );
  });

  it("the rounding caption does not render when the printed rows add up", () => {
    renderTable([
      row({ apiKeyId: "a", label: "A", capitalUsd: 600_000 }),
      row({ apiKeyId: "b", label: "B", capitalUsd: 650_000 }),
    ]);
    expect(screen.queryByTestId("aum-rounding-caption")).toBeNull();
  });
});

describe("289-06 S2: Return YTD (BAUM-03)", () => {
  afterEach(() => cleanup());

  const one = (id: string, label: string, capitalUsd: number) => row({ apiKeyId: id, label, capitalUsd });

  it("a key's own compounded return, signed at 1 decimal in the positive tone, captioned from its first day when that is after Jan 1", () => {
    renderTable(
      [one("a", "A", 1_250_000)],
      AUM,
      {
        a: [
          { date: "2027-01-02", value: 0.01 },
          { date: "2027-01-03", value: -0.02 },
          { date: "2027-01-04", value: 0.03 },
        ],
      },
    );
    const cell = cellsOf(screen.getByTestId("aum-strategy-row"))[5];
    expect(cell.textContent).toBe(`+1.9%from ${formatDay("2027-01-02")}`);
    const figure = cell.querySelector('[data-testid="aum-return-ytd"]');
    expect(figure?.textContent).toBe("+1.9%");
    expect(figure?.className).toMatch(/text-positive/);
    expect(cell.querySelector('[data-testid="aum-return-from"]')?.className).toMatch(/text-text-muted|text-text-secondary/);
  });

  it("a series that starts the year before has no from-day caption", () => {
    renderTable(
      [one("a", "A", 1_250_000)],
      AUM,
      {
        a: [
          { date: "2026-12-30", value: 0.5 },
          { date: "2027-01-02", value: 0.01 },
        ],
      },
    );
    const cell = cellsOf(screen.getByTestId("aum-strategy-row"))[5];
    expect(cell.textContent).toBe("+1.0%");
  });

  it("a negative return takes the negative tone; one that rounds to zero is neutral", () => {
    renderTable(
      [one("a", "A", 700_000), one("b", "B", 550_000)],
      AUM,
      {
        a: [{ date: "2026-12-31", value: 0 }, { date: "2027-01-02", value: -0.05 }],
        b: [{ date: "2026-12-31", value: 0 }, { date: "2027-01-02", value: 0.0004 }],
      },
    );
    const [ra, rb] = screen.getAllByTestId("aum-strategy-row");
    const a = cellsOf(ra)[5].querySelector('[data-testid="aum-return-ytd"]');
    const b = cellsOf(rb)[5].querySelector('[data-testid="aum-return-ytd"]');
    expect(a?.textContent).toBe("-5.0%");
    expect(a?.className).toMatch(/text-negative/);
    expect(b?.textContent).toBe("0.0%");
    expect(b?.className).not.toMatch(/text-(positive|negative)/);
  });

  it("a window holding a NaN prints a toneless dash with the ruled sr-only text (q6-copy); so does a key with no points", () => {
    renderTable(
      [one("a", "A", 700_000), one("b", "B", 550_000)],
      AUM,
      { a: [{ date: "2027-01-02", value: Number.NaN }] },
    );
    for (const r of screen.getAllByTestId("aum-strategy-row")) {
      const cell = cellsOf(r)[5];
      expect(cell.textContent).toBe(`\u2014${NO_RETURN_SR}`);
      expect(cell.className).not.toMatch(/text-(positive|negative|warning)/);
      expect(cell.querySelector(".sr-only")?.textContent).toBe(NO_RETURN_SR);
    }
  });

  it("is never withheld by the record-length gate: a one-day record still prints", () => {
    renderTable([one("a", "A", 1_250_000)], AUM, { a: [{ date: "2027-03-15", value: 0.02 }] });
    expect(cellsOf(screen.getByTestId("aum-strategy-row"))[5].textContent).toContain("+2.0%");
  });

  it("the Total row prints the glance's YTD TWR at 1 decimal, signed, in its tone", () => {
    renderTable([one("a", "A", 1_250_000)], AUM, {}, 0.0421);
    const total = screen.getByTestId("aum-total-row");
    const figure = total.querySelector('[data-testid="aum-return-ytd"]');
    expect(figure?.textContent).toBe("+4.2%");
    expect(figure?.className).toMatch(/text-positive/);
  });

  it("the Total row prints a dash when the glance has none", () => {
    renderTable([one("a", "A", 1_250_000)], AUM, {}, null);
    expect(cellsOf(screen.getByTestId("aum-total-row"))[4].textContent).toBe(`\u2014${NO_RETURN_SR}`);
  });

  // The two columns of design build step 6. K1 and K2 each move 1% a day in patterns that cancel
  // over 4 days: equal variance, covariance 0, so a share of risk is w^2 / (sum of w^2).
  const moves = (every: number) =>
    Array.from({ length: 28 }, (_, i) => ({
      date: `2027-02-${String(i + 1).padStart(2, "0")}`,
      value: Math.floor(i / every) % 2 === 0 ? 0.01 : -0.01,
    }));
  const lastDay = (value: number) => [{ date: "2027-03-15", value }];
  const table = () => screen.getByTestId("aum-by-strategy");

  it("share of risk beside share of AUM, the last day of each strategy, and one sentence that compares them", () => {
    render(
      <AumByStrategyTable
        aum={{ usd: 1_000_000, asOfDay: "2027-03-15" }}
        rows={[one("a", "A", 600_000), one("b", "B", 400_000)]}
        perKeyReturnsByApiKeyId={{ a: [...moves(1), ...lastDay(0.0123)], b: moves(2) }}
        totalYtdTwr={null}
        totalLastDay={-0.0042}
      />,
    );
    const [a, b] = screen.getAllByTestId("aum-strategy-row");
    // 0.36 / 0.52 and 0.16 / 0.52.
    expect(cellsOf(a).slice(2, 5).map((c) => c.textContent)).toEqual(["60.0%", "69.2%", "+1.23%"]);
    expect(cellsOf(b).slice(2, 4).map((c) => c.textContent)).toEqual(["40.0%", "30.8%"]);
    // B has no return for the AUM day: a dash with the day, never an older day's figure.
    expect(cellsOf(b)[4].textContent).toBe(`\u2014No return to show for ${formatDay("2027-03-15")}.`);
    const total = cellsOf(screen.getByTestId("aum-total-row")).map((c) => c.textContent);
    expect(total.slice(1, 4)).toEqual(["100.0%", "100.0%", "-0.42%"]);
    expect(table().textContent).toContain("A carries 69% of the risk on 60% of AUM.");
  });

  it("without enough shared days: dashes with the reason, the same reason in words below, and no sentence", () => {
    renderTable([one("a", "A", 750_000), one("b", "B", 500_000)], AUM, {
      a: moves(1).slice(0, 9),
      b: moves(2),
    });
    for (const r of screen.getAllByTestId("aum-strategy-row")) {
      expect(cellsOf(r)[3].textContent).toBe("\u2014Too few shared days of returns yet.");
    }
    expect(table().textContent).toContain("share at least 10 days of returns.");
    expect(table().textContent).not.toContain("of the risk on");
  });

  it("a strategy with no returns is a dash with its reason and is named below; the others still split the risk", () => {
    renderTable([one("a", "A", 750_000), one("b", "B", 250_000), one("c", "C", 250_000)], AUM, {
      a: moves(1),
      c: moves(2),
    });
    const [a, b, c] = screen.getAllByTestId("aum-strategy-row");
    // 0.75^2 / (0.75^2 + 0.25^2) and the rest.
    expect(cellsOf(a)[3].textContent).toBe("90.0%");
    expect(cellsOf(c)[3].textContent).toBe("10.0%");
    expect(cellsOf(b)[3].textContent).toBe("\u2014No daily returns yet.");
    expect(table().textContent).toContain("B is not in the share of risk or the correlation matrix");
    // "A carries 90% of the risk on 60% of AUM" would be false: nobody measured B.
    expect(table().textContent).not.toContain("of the risk on");
  });
});

// ---------------------------------------------------------------------------
// The mount: S2 sits directly under MissingDataMessage and renders only when there is
// an AUM figure and rows to show.
// ---------------------------------------------------------------------------

function mountPayload(over: Partial<MyAllocationDashboardPayload> = {}): MyAllocationDashboardPayload {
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
    apiKeys: [
      { id: "key-okx", exchange: "okx", label: "Main", is_active: true },
      { id: "key-bin", exchange: "binance", label: "Spot", is_active: true },
    ] as never,
    holdingsSummary: [],
    flaggedHoldings: [],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_200_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2026-05-28T11:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    // By hand: 1.10 * 0.95 - 1 = +4.5% year to date. The live baseline below disagrees.
    equityDailyReturns: [
      { date: "2027-01-01", value: 0.1 },
      { date: "2027-01-02", value: -0.05 },
      { date: "2027-03-15", value: 0 },
    ],
    liveBaselineMetrics: {
      aum: 999_999_999,
      ytdTwr: 0.0421,
      sharpe: 1.37,
      maxDd: -0.068,
      avgRho: 0.2,
      equity: [],
      drawdown: [],
    },
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [
      {
        apiKeyId: "key-okx",
        levelUsd: 850_000,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
      {
        apiKeyId: "key-bin",
        levelUsd: 400_000,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
    ] as never,
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

describe("289-06 S2: the mount under the glance (BAUM-03)", () => {
  afterEach(() => cleanup());

  it("renders the section from the payload's terminals, below the glance", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    const glance = screen.getByRole("region", { name: /^(As of|Your allocation)/ });
    const heading = screen.getByRole("heading", { level: 2, name: "AUM by strategy" });
    expect(glance.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const table = screen.getByRole("table");
    const total = within(table).getByTestId("aum-total-row");
    expect(within(total).getAllByRole("cell")[0].textContent).toBe("$1,250,000");
  });

  it("renders nothing when the curve is refused (S1 is a dash, the table is not rendered)", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({ equityHistoryState: "rebuilding", equityDailyPoints: [] })}
      />,
    );
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });

  it("renders nothing when the payload carries no terminals (written before 289)", () => {
    render(<AllocationDashboardV2 {...mountPayload({ keyTerminals: null })} />);
    expect(screen.queryByRole("heading", { name: "AUM by strategy" })).toBeNull();
  });

  it("the Total's Return YTD is the glance's YTD TWR: one value, the same 1-decimal digits (293 PERF-01)", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    const total = screen.getByTestId("aum-total-row");
    expect(total.querySelector('[data-testid="aum-return-ytd"]')?.textContent).toBe("+4.5%");
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
  });

  it("when every key is stale the glance's YTD TWR and the Total's both still print (293 OI-11)", () => {
    render(<AllocationDashboardV2 {...mountPayload({ allKeysStale: true })} />);
    expect(screen.getByTestId("glance-ytd").textContent).toBe("+4.5%");
    expect(
      screen.getByTestId("aum-total-row").querySelector('[data-testid="aum-return-ytd"]')?.textContent,
    ).toBe("+4.5%");
  });

  it("when the glance's YTD TWR is a dash, so is the Total's", () => {
    render(<AllocationDashboardV2 {...mountPayload({ equityDailyReturns: [] })} />);
    expect(screen.getByTestId("glance-ytd").textContent).toContain("\u2014");
    const total = screen.getByTestId("aum-total-row");
    expect(cellsOf(total)[4].textContent).toBe(`\u2014${NO_RETURN_SR}`);
  });

  it("a key that holds a terminal and is also named by an exit list still renders in S2 (review WR-01)", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          failingKeyExits: [
            { apiKeyId: "key-bin", label: "Binance \u2014 Spot", reason: "read_incomplete", day: "2027-03-15" },
          ] as never,
        })}
      />,
    );
    const rows = screen.getAllByTestId("aum-strategy-row");
    expect(rows.map((r) => r.getAttribute("data-api-key-id"))).toContain("key-bin");
  });
});

// ---------------------------------------------------------------------------
// Phase 289 plan 13 (q9-s2line, founder 2026-12-21): a key named in failing_key_exits that
// also holds a terminal is in AUM, so S3 says nothing about it. Its S2 row carries the shipped
// failing-key sentence for its exit as a muted line, so the stale-read warning stays next to the
// figure it qualifies. No new copy: the registry entries the shipped note printed.
// ---------------------------------------------------------------------------

describe("289-13 S2 q9-s2line: a failing key that holds a terminal gets a muted line under its row", () => {
  afterEach(() => cleanup());

  const rows2 = () => [
    row({ apiKeyId: "a", label: "OKX \u2014 Main", capitalUsd: 800_000 }),
    row({ apiKeyId: "b", label: "Bybit \u2014 Perp", capitalUsd: 450_000 }),
  ];
  const withExits = (failingKeyExits: Array<{ apiKeyId: string; label: string; reason: "sync_failing" | "read_incomplete"; day: string | null }>) =>
    render(
      <AumByStrategyTable
        aum={AUM}
        rows={rows2()}
        perKeyReturnsByApiKeyId={{}}
        totalYtdTwr={null}
        failingKeyExits={failingKeyExits}
      />,
    );
  const lineIn = (keyId: string) =>
    document.querySelector(`[data-api-key-id="${keyId}"] [data-degrade-id^="allocation.failing-key-"]`);

  it("a read_incomplete exit reuses the shipped failing-key-read-incomplete sentence, muted, under that row only", () => {
    withExits([{ apiKeyId: "a", label: "OKX \u2014 Main", reason: "read_incomplete", day: "2027-03-15" }]);
    const el = lineIn("a");
    expect(el?.getAttribute("data-degrade-id")).toBe("allocation.failing-key-read-incomplete");
    expect(el?.textContent).toBe(
      `The total counts OKX \u2014 Main through ${formatDay("2027-03-15")}: the latest read of its exchange history came back incomplete, so the total holds its last complete day. Wait for the next sync, or reconnect the key on the Exchanges page if this persists.`,
    );
    expect(el?.tagName).toBe("P");
    expect(el?.className).toContain("text-explanation");
    expect(el?.className).toContain("text-text-muted");
    expect(el?.className).not.toMatch(/text-warning/);
    expect(lineIn("b")).toBeNull();
  });

  it("a sync_failing exit reuses its own shipped sentence", () => {
    withExits([{ apiKeyId: "b", label: "Bybit \u2014 Perp", reason: "sync_failing", day: "2027-03-15" }]);
    expect(lineIn("b")?.getAttribute("data-degrade-id")).toBe("allocation.failing-key-sync-failing");
  });

  it("an exit with no day prints nothing in S2 (it cannot hold a terminal, and the sentence needs a day)", () => {
    withExits([{ apiKeyId: "a", label: "OKX \u2014 Main", reason: "sync_failing", day: null }]);
    expect(document.querySelector('[data-degrade-id^="allocation.failing-key-"]')).toBeNull();
  });

  it("no exits, no line", () => {
    withExits([]);
    expect(document.querySelector('[data-degrade-id^="allocation.failing-key-"]')).toBeNull();
  });

  it("the mount: a key in both key_terminals and failing_key_exits renders its row, its S2 line, and no S3 line", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          failingKeyExits: [
            { apiKeyId: "key-bin", label: "Binance \u2014 Spot", reason: "read_incomplete", day: "2027-03-15" },
          ] as never,
        })}
      />,
    );
    const rowEl = document.querySelector('[data-testid="aum-strategy-row"][data-api-key-id="key-bin"]') as HTMLElement;
    expect(rowEl.querySelector('[data-degrade-id="allocation.failing-key-read-incomplete"]')).not.toBeNull();
    expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
    expect(document.querySelectorAll('[data-degrade-id="allocation.failing-key-read-incomplete"]')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Phase 289 plan 07 (BAUM-03; 288 S2 Strategy cell, line 2): the venue, the key's
// account unit and the strategy it feeds, under the key label. The unit is
// api_keys.account_currency (UI-SPEC OI-9); the feeds come from the payload's
// keyFeedsByApiKeyId, the same shape GET /api/keys/feeds answers.
// ---------------------------------------------------------------------------

type Feed = { strategy_id: string | null; name: string | null; status: string | null; kind: "single" | "composite" };
const feed = (name: string | null, kind: Feed["kind"] = "single", id: string | null = name): Feed => ({
  strategy_id: id,
  name,
  status: "published",
  kind,
});

function renderWithLine2(
  apiKeys: Array<{ id: string; exchange: string; account_currency?: string | null }>,
  feeds: Record<string, Feed[]>,
) {
  return render(
    <AumByStrategyTable
      aum={AUM}
      rows={apiKeys.map((k, i) =>
        row({ apiKeyId: k.id, label: `Key ${i}`, capitalUsd: 1_000 - i }),
      )}
      perKeyReturnsByApiKeyId={{}}
      totalYtdTwr={null}
      apiKeys={apiKeys}
      keyFeedsByApiKeyId={feeds}
    />,
  );
}

const line2Of = (keyId: string): HTMLElement | null =>
  document.querySelector(`[data-api-key-id="${keyId}"] [data-testid="aum-strategy-line2"]`);

describe("289-07 S2: the Strategy cell's second line (BAUM-03)", () => {
  afterEach(() => cleanup());

  it("tracer: an OKX key in USDT that feeds Alpha prints `OKX · USDT · feeds Alpha` under its label, as a muted caption", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: "USDT" }], { k1: [feed("Alpha")] });
    const line = line2Of("k1");
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe("OKX · USDT · feeds Alpha");
    expect(line?.className).toContain("text-explanation");
    expect(line?.className).toContain("text-text-secondary");
    // Under the label, in the same cell.
    const cell = line?.closest("td") as HTMLElement;
    expect(within(cell).getByText("Key 0")).toBeInTheDocument();
  });

  it("a nameless composite feed prints `feeds a composite strategy`", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: "USDT" }], {
      k1: [feed(null, "composite", null)],
    });
    expect(line2Of("k1")?.textContent).toBe("OKX · USDT · feeds a composite strategy");
  });

  it("a key that feeds nothing prints the venue and unit alone", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: "USDT" }], { k1: [] });
    expect(line2Of("k1")?.textContent).toBe("OKX · USDT");
  });

  it("a null unit prints the venue alone", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: null }], { k1: [] });
    expect(line2Of("k1")?.textContent).toBe("OKX");
  });

  it("two feeds are joined with a comma in the order handed over (interim reading, 289-13)", () => {
    renderWithLine2([{ id: "k1", exchange: "binance", account_currency: "USDT" }], {
      k1: [feed("Alpha"), feed("Beta")],
    });
    expect(line2Of("k1")?.textContent).toBe("Binance · USDT · feeds Alpha, Beta");
  });

  it("a feeds read that failed ({}) leaves the feeds part out and keeps venue and unit", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: "USDT" }], {});
    expect(line2Of("k1")?.textContent).toBe("OKX · USDT");
  });

  it("a key the payload's apiKeys does not carry prints no second line, never a guess", () => {
    renderWithLine2([{ id: "k1", exchange: "okx", account_currency: "USDT" }], {});
    const { container } = render(
      <AumByStrategyTable
        aum={AUM}
        rows={[row({ apiKeyId: "other", label: "Other", capitalUsd: 5 })]}
        perKeyReturnsByApiKeyId={{}}
        totalYtdTwr={null}
        apiKeys={[]}
        keyFeedsByApiKeyId={{}}
      />,
    );
    expect(container.querySelector('[data-testid="aum-strategy-line2"]')).toBeNull();
  });

  it("the mount reads the payload's apiKeys and keyFeedsByApiKeyId", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          apiKeys: [
            { id: "key-okx", exchange: "okx", label: "Main", is_active: true, account_currency: "USDT" },
            { id: "key-bin", exchange: "binance", label: "Spot", is_active: true, account_currency: null },
          ] as never,
          keyFeedsByApiKeyId: { "key-okx": [feed("Alpha")], "key-bin": [] },
        })}
      />,
    );
    expect(line2Of("key-okx")?.textContent).toBe("OKX · USDT · feeds Alpha");
    expect(line2Of("key-bin")?.textContent).toBe("Binance");
  });
});

// ---------------------------------------------------------------------------
// Phase 291 plan 14 (FX-02, FX-06; UI-SPEC S2). A non-USD key's second line states the amount
// in its own unit and the dated rate that converted it. Capital stays in USD.
// ---------------------------------------------------------------------------

describe("291-14 S2: the native amount and its rate, behind Held as", () => {
  afterEach(() => cleanup());

  const EUR_NATIVE = { unit: "EUR", level: 400_000, rateUsd: 1.1, rateDay: "2027-03-15" } as const;
  const BTC_NATIVE = { unit: "BTC", level: 0.5, rateUsd: 100_000, rateDay: "2027-03-15" } as const;
  const DAY = formatDay("2027-03-15");

  function renderKey(unit: string, over: Partial<StrategyRow>) {
    return render(
      <AumByStrategyTable
        aum={AUM}
        rows={[row({ apiKeyId: "k1", label: "Key", ...over })]}
        perKeyReturnsByApiKeyId={{}}
        totalYtdTwr={null}
        apiKeys={[{ id: "k1", exchange: "mt5", account_currency: unit }]}
        keyFeedsByApiKeyId={{ k1: [feed("Alpha Fund")] }}
      />,
    );
  }
  const capital = () => cellsOf(screen.getByTestId("aum-strategy-row"))[1];
  const heldAs = () => screen.queryByTestId("aum-held-as")?.textContent;
  const toggle = () => screen.queryByRole("button", { name: /held as/i });

  it("BTC: the amount at the daily close and its day, behind the toggle", () => {
    renderKey("BTC", { capitalUsd: 50_000, native: BTC_NATIVE });
    expect(line2Of("k1")?.textContent).toBe("MT5 · BTC · feeds Alpha Fund");
    expect(heldAs()).toBeUndefined();
    fireEvent.click(toggle() as HTMLElement);
    expect(heldAs()).toBe(`0.5 BTC at $100,000.00, daily BTC close of ${DAY}`);
    fireEvent.click(toggle() as HTMLElement);
    expect(heldAs()).toBeUndefined();
    expect(capital().textContent).toBe("$50,000");
  });

  it("EUR: the amount at the ECB rate and its fixing day", () => {
    renderKey("EUR", { capitalUsd: 440_000, native: EUR_NATIVE });
    fireEvent.click(toggle() as HTMLElement);
    expect(heldAs()).toBe(`€400,000 at 1 EUR = 1.1000 USD, ECB fixing of ${DAY}`);
    expect(capital().textContent).toBe("$440,000");
  });

  it("a native part in another unit than the account's prints nothing: the line never contradicts itself", () => {
    renderKey("USDT", { capitalUsd: 440_000, native: EUR_NATIVE });
    expect(line2Of("k1")?.textContent).toBe("MT5 · USDT · feeds Alpha Fund");
    expect(toggle()).toBeNull();
  });

  it("without the native part the line keeps its 289 form, and no rate is derived", () => {
    renderKey("EUR", { capitalUsd: 440_000 });
    expect(line2Of("k1")?.textContent).toBe("MT5 · EUR · feeds Alpha Fund");
    expect(toggle()).toBeNull();
  });

  it("the mount: a euro key left out of the latest day keeps its row, not priced, with no amount and no rate", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          apiKeys: [
            { id: "key-okx", exchange: "okx", label: "Main", is_active: true, account_currency: "USDT" },
            { id: "key-eur", exchange: "mt5", label: "Euro", is_active: true, account_currency: "EUR" },
          ] as never,
          unpricedNativeAccounts: [
            { apiKeyId: "key-eur", label: "MT5 — Euro", kind: "dated", day: "2027-03-15", input: "eur_rate" },
          ],
        })}
      />,
    );
    const r = document.querySelector('[data-testid="aum-strategy-row"][data-api-key-id="key-eur"]') as HTMLElement;
    expect(line2Of("key-eur")?.textContent).toBe("MT5 · EUR");
    expect(cellsOf(r)[1].textContent).toBe(`—not priced for ${DAY}`);
    expect(r.querySelector(".text-warning")?.textContent).toBe(`not priced for ${DAY}`);
  });
});

describe("open items: the list stands last on the page, the first panel carries its number", () => {
  afterEach(() => cleanup());

  const flagged = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ venue: "okx", symbol: `S${i}`, holding_type: "spot" })) as never;

  it("the number at the top is the number in the list, and links to it", () => {
    render(<AllocationDashboardV2 {...mountPayload({ flaggedHoldings: flagged(2) })} />);
    const link = screen.getByRole("link", { name: "2 open items" });
    const list = screen.getByRole("region", { name: "Open items" });
    expect(link).toHaveAttribute("href", `#${list.id}`);
    expect(list.textContent).toContain("2 holdings outside your mandate");
    // Below everything else, the mandate included.
    const mandate = document.getElementById("mandate") as HTMLElement;
    expect(mandate.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.nextElementSibling).toBeNull();
  });

  it("nothing waits: no number and no empty box", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    expect(screen.queryByText(/open item/i)).toBeNull();
  });
});
