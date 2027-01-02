/**
 * Phase 52 / Plan 52-03 / Task 1 — CompareTable @container migration contract.
 *
 * TDD RED phase: these three behavior assertions are written BEFORE the
 * @container migration so the suite fails until CompareTable.tsx is migrated.
 *
 * The CompareTable is the /compare side-by-side comparison-table component:
 * one column per selected strategy, a fixed metric-label column on the left.
 * This phase migrates its containment region to a CSS `@container` context
 * (TYPE-04) and recovers the strategy-name header cells via `title=` (TYPE-02
 * tabular treatment), while preserving `tabular-nums` on every numeric value.
 *
 * Modeled on StrategyTable.test.tsx's structural render + className-query idiom
 * (assert the right element is in the DOM with the right contract). These are
 * deliberately structural — they pin the migration invariants, not the metric
 * math (covered by the page's own RTL suite + the formatters' unit tests).
 *
 * Distinct from the phase-52-container-tabular-nums.test.tsx registry (52-01
 * owns that, gating the live StrategyTable render); this file is owned solely
 * by 52-03 and sits beside CompareTable.tsx.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CompareCorrelationMatrix } from "./CompareCorrelationMatrix";
import { CompareEquityOverlay } from "./CompareEquityOverlay";
import { CompareTable } from "./CompareTable";
import type { Strategy, StrategyAnalytics } from "@/lib/types";
import type { FigureRecord } from "@/lib/figure-gate";
import type { HoldingCompareItem } from "@/app/(dashboard)/compare/lib/holding-compare-adapter";

// The holding panel is not under test here; a stub that records the item it is handed
// proves a holding column passes through the table untouched.
const holdingPanelItems: unknown[] = [];
vi.mock("./HoldingFactsheet", () => ({
  HoldingFactsheet: ({ item }: { item: unknown }) => {
    holdingPanelItems.push(item);
    return <div data-testid="holding-panel" />;
  },
}));

afterEach(cleanup);

// --- Fixtures ------------------------------------------------------------

const STRATEGY_ID_A = "aaaaaaaa-0000-4000-8000-000000000001";
const STRATEGY_ID_B = "bbbbbbbb-0000-4000-8000-000000000002";

const STRATEGY_A_NAME =
  "Alpha Momentum Long/Short Equity Composite Strategy (very long name)";
const STRATEGY_B_NAME =
  "Beta Cross-Asset Carry & Trend Diversified Programme (very long name)";

function makeAnalytics(overrides?: Partial<StrategyAnalytics>): StrategyAnalytics {
  return {
    id: "an-1",
    strategy_id: "s-1",
    computed_at: "2026-01-01T00:00:00Z",
    computing_started_at: null,
    computation_status: "complete",
    computation_error: null,
    benchmark: null,
    cumulative_return: 0.4231,
    cagr: 0.1812,
    volatility: 0.2233,
    sharpe: 1.54,
    sortino: 1.91,
    calmar: 1.12,
    max_drawdown: -0.1234,
    max_drawdown_duration_days: 31,
    six_month_return: 0.2117,
    sparkline_returns: null,
    sparkline_drawdown: null,
    metrics_json: null,
    returns_series: null,
    drawdown_series: null,
    monthly_returns: null,
    daily_returns: null,
    rolling_metrics: null,
    return_quantiles: null,
    trade_metrics: null,
    volume_metrics: null,
    exposure_metrics: null,
    data_quality_flags: null,
    trades_fetched_at: null,
    ...overrides,
  };
}

function makeStrategy(
  overrides: Partial<Strategy> & { id: string; name: string },
): Strategy {
  return {
    user_id: "u-1",
    category_id: "cat-1",
    api_key_id: null,
    description: null,
    strategy_types: ["Long-Only"],
    subtypes: ["Trend Following"],
    markets: ["Spot"],
    supported_exchanges: ["Binance"],
    leverage_range: null,
    avg_daily_turnover: null,
    aum: 1_000_000,
    max_capacity: 10_000_000,
    start_date: "2024-01-01",
    status: "published",
    is_example: false,
    benchmark: "BTC",
    created_at: "2024-01-01T00:00:00Z",
    ...overrides,
  } as Strategy;
}

// 194 D-15: a record that clears the gate with room to spare (over two years, 500
// non-crypto observations), so the pre-existing structural tests see plain figures.
const FULL_RECORD: FigureRecord = { spanDays: 800, observations: 500, crypto: false };

function makeItem(
  id: string,
  name: string,
  figureRecord: FigureRecord = FULL_RECORD,
  analytics?: Partial<StrategyAnalytics>,
) {
  return {
    kind: "strategy" as const,
    strategy: makeStrategy({ id, name }),
    analytics: makeAnalytics({ strategy_id: id, ...analytics }),
    figureRecord,
  };
}

const TWO_STRATEGIES = [
  makeItem(STRATEGY_ID_A, STRATEGY_A_NAME),
  makeItem(STRATEGY_ID_B, STRATEGY_B_NAME),
];

// --- Tests ---------------------------------------------------------------

describe("CompareTable — @container migration contract (52-03 / TYPE-04 / TYPE-02)", () => {
  it("Test 1: every numeric value cell carries `tabular-nums` + a fixed-width font (alignment preserved across the migration)", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);

    // The metric value cells are the right-aligned per-strategy data cells.
    // Each renders a numeric span carrying font-metric (Geist Mono) +
    // tabular-nums so columns stay aligned under the fluid type spine.
    // Locate every <td> with a right alignment that contains a numeric span.
    const valueSpans = Array.from(
      document.querySelectorAll("td span.font-metric"),
    ) as HTMLElement[];

    // 9 metric rows × 2 strategies = 18 numeric value spans.
    expect(valueSpans.length).toBe(18);
    for (const span of valueSpans) {
      expect(span.className).toContain("tabular-nums");
      // Geist Mono fixed-width font — the column-alignment anchor.
      expect(span.className).toContain("font-metric");
    }
  });

  it("Test 2: the table containment region carries `@container` and NO viewport `lg:` drives the column behavior", () => {
    const { container } = render(<CompareTable items={TWO_STRATEGIES} />);

    // The containment host is the scroll/overflow wrapper around the table.
    // Exactly one @container context exists for the comparison table.
    const containerHosts = container.querySelectorAll(".\\@container");
    expect(containerHosts.length).toBeGreaterThanOrEqual(1);

    // Plain `@container` (NOT `@container-size`) — Pitfall 1: container-size
    // requires the host be a leaf and breaks the table layout.
    const html = container.innerHTML;
    expect(html).not.toMatch(/@container-size/);

    // The comparison-column responsiveness must use container-query variants
    // (`@min-*:` / `@max-*:`), never a viewport `lg:` that would key off the
    // window width rather than the table's own measure.
    expect(html).not.toMatch(/\blg:/);
  });

  it("Test 3: each strategy-name header cell recovers the full name via `title=` and renders the real name (never a fabricated placeholder)", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);

    // The strategy-name header cells are the per-column <th> headers. Each
    // must carry title={strategy.name} so the full (long) name recovers on
    // hover in the tabular-aligned single-line context (TYPE-02 treatment).
    const headerA = screen.getByText(STRATEGY_A_NAME);
    const headerB = screen.getByText(STRATEGY_B_NAME);

    const thA = headerA.closest("th");
    const thB = headerB.closest("th");
    expect(thA).not.toBeNull();
    expect(thB).not.toBeNull();

    // The real name renders (no fabricated placeholder / em-dash / "Strategy N").
    expect(thA!.getAttribute("title")).toBe(STRATEGY_A_NAME);
    expect(thB!.getAttribute("title")).toBe(STRATEGY_B_NAME);

    // And the visible text IS the real name, never a fabricated stand-in.
    expect(thA!.textContent).toContain(STRATEGY_A_NAME);
    expect(thB!.textContent).toContain(STRATEGY_B_NAME);
  });
});

// --- 194 plan 10: the annualised rows through the total-record gate (D-04 / D-15) --

const FIVE_ROWS = ["CAGR", "Sharpe", "Sortino", "Calmar", "Volatility"] as const;
/** What is left of them under one year. */
const SHORT_ROWS = ["Sharpe", "Sortino", "Volatility"] as const;

function tableRow(label: string): HTMLTableRowElement {
  const found = Array.from(document.querySelectorAll("tbody tr")).find(
    (r) => r.querySelector("th[scope='row']")?.textContent === label,
  );
  if (!found) throw new Error(`no row labelled ${label}`);
  return found as HTMLTableRowElement;
}

/** The value cell of strategy column `col` (0-based) in the row labelled `label`. */
function cell(label: string, col: number): HTMLElement {
  return tableRow(label).querySelectorAll("td")[col] as HTMLElement;
}

function valueSpan(td: HTMLElement): HTMLElement {
  return td.querySelector("span.font-metric") as HTMLElement;
}

/** Hand-typed crypto and non-crypto records: span in calendar days, stored count. */
const crypto = (spanDays: number): FigureRecord => ({ spanDays, observations: spanDays, crypto: true });
const traditional = (spanDays: number, observations: number | null): FigureRecord => ({
  spanDays,
  observations,
  crypto: false,
});

describe("CompareTable: annualised rows follow the total record (D-04 as superseded by D-15)", () => {
  it("a crypto 60-day column prints a toneless dash with the reason in title and sr-only text, and never wins", () => {
    // Column A holds the BEST raw value on every annualised row (highest CAGR, Sharpe,
    // Sortino, Calmar; lowest volatility) but its record is under 90 days.
    const a = makeItem(STRATEGY_ID_A, "A", crypto(60), {
      cagr: 0.9, sharpe: 9, sortino: 9, calmar: 9, volatility: 0.01,
    });
    const b = makeItem(STRATEGY_ID_B, "B", FULL_RECORD, {
      cagr: 0.18, sharpe: 1, sortino: 1.5, calmar: 1.1, volatility: 0.5,
    });
    render(<CompareTable items={[a, b]} />);
    const reason = "Withheld until the record reaches 90 days (60 days so far).";
    for (const label of FIVE_ROWS) {
      const td = cell(label, 0);
      const span = valueSpan(td);
      expect(span.getAttribute("title")).toBe(reason);
      expect(span.textContent).toBe(`—${reason}`);
      expect(td.querySelector(".sr-only")?.textContent).toBe(reason);
      expect(span.className).not.toContain("text-accent");
      expect(td.textContent).not.toContain("✓");
      // The stored value of the long column wins the row instead.
      expect(cell(label, 1).textContent).toContain("✓");
    }
    // Rows the gate does not own keep their stored values in the withheld column.
    // (A tied or won row also carries the winner tick, so match the printed figure.)
    expect(valueSpan(cell("Max Drawdown", 0)).textContent).toContain("-12.34%");
    expect(valueSpan(cell("Cumulative Return", 0)).textContent).toContain("+42.31%");
  });

  it("the reason for a column of dashes stands in words under the table, for a phone without hover", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", crypto(40)), makeItem(STRATEGY_ID_B, "B")]} />);
    expect(screen.getByText(/: Withheld until the record reaches 90 days \(40 days so far\)\./)).toHaveClass("sm:hidden");
    expect(screen.getAllByText(/: Withheld/)).toHaveLength(1);
  });

  it("Volatility prints unsigned with two decimals while CAGR keeps its sign (D-15, D-25)", () => {
    render(
      <CompareTable
        items={[makeItem(STRATEGY_ID_A, "A", FULL_RECORD, { volatility: 0.2346, cagr: 0.1 })]}
      />,
    );
    expect(valueSpan(cell("Volatility", 0)).textContent).toBe("23.46%");
    expect(valueSpan(cell("CAGR", 0)).textContent).toBe("+10.00%");
  });

  it("a withheld column carries no qualitative chip (the chip would restate a hidden figure)", () => {
    render(
      <CompareTable
        items={[makeItem(STRATEGY_ID_A, "A", crypto(60)), makeItem(STRATEGY_ID_B, "B")]}
      />,
    );
    // Sharpe 1.54 earns a chip in the long column; the withheld column's cell has none.
    expect(cell("Sharpe", 1).querySelector("span.text-micro")).not.toBeNull();
    expect(cell("Sharpe", 0).querySelector("span.text-micro")).toBeNull();
  });

  it("a non-crypto column with 59 stored observations is withheld and names 60 trading days", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", traditional(84, 59))]} />);
    for (const label of SHORT_ROWS) {
      expect(valueSpan(cell(label, 0)).getAttribute("title")).toBe(
        "Withheld until the record reaches 60 trading days (59 so far).",
      );
    }
  });

  it("a non-crypto column with 60 observations over 84 days shows the figures with the <1y marker", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", traditional(84, 60))]} />);
    const td = cell("Sortino", 0);
    expect(valueSpan(td).textContent).toContain("1.91");
    const marker = Array.from(td.querySelectorAll("span[title]")).find(
      (s) => s.getAttribute("title") === "Annualized from 84 days of record, under one year.",
    );
    expect(marker).toBeDefined();
    expect(marker!.textContent).toContain("<1y");
    expect(marker!.querySelector(".sr-only")?.textContent).toBe(
      " Annualized from 84 days of record, under one year.",
    );
  });

  it("with no stored count, a non-crypto column falls back to 90 days: 89 withheld, 90 shown", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", traditional(89, null))]} />);
    expect(valueSpan(cell("Sharpe", 0)).getAttribute("title")).toBe(
      "Withheld until the record reaches 90 days (89 days so far).",
    );
    cleanup();
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", traditional(90, null))]} />);
    expect(valueSpan(cell("Sharpe", 0)).textContent).toContain("1.54");
  });

  it("a 200-day column shows the figures with the <1y marker on every annualised row", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", crypto(200))]} />);
    for (const label of SHORT_ROWS) {
      expect(cell(label, 0).textContent).toContain("<1y");
    }
    // A row the gate does not own never carries the marker.
    expect(cell("Max Drawdown", 0).textContent).not.toContain("<1y");
  });

  it("a 400-day column is plain: the figure and no marker or title", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", crypto(400))]} />);
    for (const label of FIVE_ROWS) {
      const td = cell(label, 0);
      expect(td.textContent).not.toContain("<1y");
      expect(valueSpan(td).getAttribute("title")).toBeNull();
    }
    expect(valueSpan(cell("CAGR", 0)).textContent).toBe("+18.12%");
  });

  it("each column is judged on its own record", () => {
    render(
      <CompareTable
        items={[makeItem(STRATEGY_ID_A, "A", crypto(60)), makeItem(STRATEGY_ID_B, "B", crypto(400))]}
      />,
    );
    expect(valueSpan(cell("CAGR", 0)).textContent).toContain("—");
    expect(valueSpan(cell("CAGR", 1)).textContent).toContain("+18.12%");
  });

  it("a holding column passes through unchanged beside the gated strategy columns", () => {
    holdingPanelItems.length = 0;
    const holding = {
      kind: "holding",
      holding_ref: "holding:binance:BTC:spot",
      venue: "binance",
      symbol: "BTC",
      holding_type: "spot",
      historyState: "withheld",
      analytics: null,
      withheld_reason: "no_history",
    } as unknown as HoldingCompareItem;
    render(<CompareTable items={[holding, makeItem(STRATEGY_ID_A, "A", crypto(60))]} />);
    expect(screen.getByTestId("holding-panel")).toBeDefined();
    expect(holdingPanelItems).toHaveLength(1);
    expect(holdingPanelItems[0]).toBe(holding);
    expect(valueSpan(cell("Sharpe", 0)).textContent).toContain("—");
  });
});

describe("CompareTable: per-column Remove links (197 plan 04, D-04 / U-10)", () => {
  it("renders one Remove link per strategy column, with the aria-label and href from the map", () => {
    render(
      <CompareTable
        items={TWO_STRATEGIES}
        removeHrefs={{
          [STRATEGY_ID_A]: `/compare?ids=${STRATEGY_ID_B}`,
          [STRATEGY_ID_B]: `/compare?ids=${STRATEGY_ID_A}`,
        }}
      />,
    );
    const links = screen.getAllByRole("link", { name: /^Remove .* from the comparison$/ });
    expect(links).toHaveLength(2);
    // WHY: a full comparison (4) hides the search, so Remove is the only way to
    // change it; each link must drop exactly its own column.
    expect(links[0]).toHaveAttribute("href", `/compare?ids=${STRATEGY_ID_B}`);
    expect(links[0]).toHaveAccessibleName(`Remove ${STRATEGY_A_NAME} from the comparison`);
    expect(links[1]).toHaveAttribute("href", `/compare?ids=${STRATEGY_ID_A}`);
  });

  it("keeps the header title (full name on hover) when a Remove link is present", () => {
    render(
      <CompareTable items={TWO_STRATEGIES} removeHrefs={{ [STRATEGY_ID_A]: "/compare" }} />,
    );
    expect(screen.getByTitle(STRATEGY_A_NAME)).toBeInTheDocument();
  });

  it("renders no Remove link without removeHrefs (existing mounts unchanged)", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);
    expect(screen.queryByText("Remove")).toBeNull();
  });

  it("gives a holding panel no Remove link", () => {
    const holding = {
      kind: "holding",
      holding_ref: "holding:okx:BTC:spot",
    } as unknown as HoldingCompareItem;
    render(<CompareTable items={[holding, ...TWO_STRATEGIES]} removeHrefs={{}} />);
    expect(screen.queryByText("Remove")).toBeNull();
  });
});

// Phase 201 plan 16 (D-02): a registered term in a row label opens its definition. The label text is
// unchanged (`tableRow` above reads the row header's `textContent`), and a row that names no registered term gets none.
describe("CompareTable: row labels are Form A terms (D-02)", () => {
  const TERMS: Record<string, string> = {
    CAGR: "cagr",
    Sharpe: "sharpe",
    Sortino: "sortino",
    Calmar: "calmar",
    "Max Drawdown": "max_drawdown",
    "DD Duration": "dd_duration",
    Volatility: "volatility",
  };

  it.each(Object.entries(TERMS))("%s is a focusable [data-term=%s]", (label, key) => {
    render(<CompareTable items={TWO_STRATEGIES} />);
    const trigger = tableRow(label).querySelector("th[scope='row']")!.querySelector("[data-term]");
    expect(trigger?.getAttribute("data-term")).toBe(key);
    expect(trigger?.textContent).toBe(label);
    expect((trigger as HTMLElement).tabIndex).toBe(0);
  });

  it("the unregistered rows get no trigger", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);
    for (const label of ["Cumulative Return", "6 Month Return"]) {
      expect(tableRow(label).querySelector("[data-term]")).toBeNull();
    }
  });
});

// Phase 315: the table names itself, links each column to its chart line and reads well without sight.
describe("CompareTable: panel, swatches and semantics (315)", () => {
  const series = (end: string) => [
    { date: "2025-01-01", value: 1 },
    { date: end, value: 1.2 },
  ];
  const pair = (endA: string | null, endB: string) => [
    makeItem(STRATEGY_ID_A, "A", FULL_RECORD, { cagr: 0.3, returns_series: endA ? series(endA) : null }),
    makeItem(STRATEGY_ID_B, "B", FULL_RECORD, { cagr: 0.1, returns_series: series(endB) }),
  ];

  it("sits in a titled panel and states the day its figures run to", () => {
    render(<CompareTable items={pair("2026-12-20", "2026-12-20")} />);
    const panel = screen.getByRole("region", { name: "Metrics" });
    expect(panel.textContent).toMatch(/Figures through Dec\s20,\s2026/);
  });

  it("columns that end on different days give the range, never the newest day for all", () => {
    render(<CompareTable items={pair("2026-12-20", "2026-11-02")} />);
    expect(screen.getByText(/Figures end Nov\s2,\s2026 to Dec\s20,\s2026/)).toBeInTheDocument();
  });

  it("a column with no dated return leaves the panel undated", () => {
    render(<CompareTable items={pair(null, "2026-12-20")} />);
    expect(screen.queryByText(/^Figures/)).toBeNull();
  });

  it("every metric is a row header and every column header has scope=col", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);
    expect(screen.getAllByRole("rowheader")).toHaveLength(9);
    for (const th of document.querySelectorAll("thead th")) {
      expect(th.getAttribute("scope")).toBe("col");
    }
  });

  it("the metric column is pinned and opaque, so a phone keeps the label beside the figure", () => {
    render(<CompareTable items={TWO_STRATEGIES} />);
    const pinned = [document.querySelector("thead th")!, ...screen.getAllByRole("rowheader")];
    for (const th of pinned) {
      expect(th).toHaveClass("sticky", "left-0", "bg-surface");
    }
  });

  it("the best value says best to a screen reader; the other column does not", () => {
    render(<CompareTable items={pair("2026-12-20", "2026-12-20")} />);
    expect(cell("CAGR", 0).querySelector(".sr-only")?.textContent).toBe(" best");
    expect(cell("CAGR", 1).querySelector(".sr-only")).toBeNull();
  });

  it("each column's swatch, in the table and in the correlation grid, is the colour of that strategy's legend entry", () => {
    const items = pair("2026-12-20", "2026-12-20");
    const colours = (root: ParentNode, selector: string) =>
      [...root.querySelectorAll<HTMLElement>(`${selector} span.rounded-sm[style]`)].map(
        (s) => s.style.backgroundColor,
      );
    const legend = colours(render(<CompareEquityOverlay items={items} />).container, "section");
    expect(new Set(legend).size).toBe(2);
    expect(colours(render(<CompareTable items={items} />).container, "thead th")).toEqual(legend);
    const grid = render(<CompareCorrelationMatrix items={items} />).container;
    expect(colours(grid, "thead th")).toEqual(legend);
    expect(colours(grid, "tbody th")).toEqual(legend);
  });
});

// Founder, 2026-12-30: under one year Total return and Sortino take the place of CAGR and Calmar,
// and where records are compared only a loss is red.
describe("CompareTable: records under one year, and one red", () => {
  const labels = () => Array.from(document.querySelectorAll("tbody th[scope='row']")).map((th) => th.textContent);

  it("364 days next to 365: the short column has no CAGR and no Calmar, says why, and cannot win them", () => {
    render(
      <CompareTable
        items={[
          makeItem(STRATEGY_ID_A, "A", crypto(364), { cagr: 0.9, calmar: 9 }),
          makeItem(STRATEGY_ID_B, "B", crypto(365), { cagr: 0.18, calmar: 1.1 }),
        ]}
      />,
    );
    for (const label of ["CAGR", "Calmar"]) {
      expect(valueSpan(cell(label, 0)).textContent).toBe("—under one year");
      expect(cell(label, 1).textContent).toContain("✓");
    }
    expect(valueSpan(cell("Cumulative Return", 0)).textContent).toContain("+42.31%");
    expect(valueSpan(cell("Sortino", 0)).textContent).toContain("1.91");
  });

  it("only short records: the two rows are left out instead of printing dashes", () => {
    render(<CompareTable items={[makeItem(STRATEGY_ID_A, "A", crypto(200)), makeItem(STRATEGY_ID_B, "B", crypto(300))]} />);
    expect(labels()).toEqual([
      "Cumulative Return", "Sharpe", "Sortino", "Max Drawdown", "DD Duration", "Volatility", "6 Month Return",
    ]);
  });

  it("a lost return is red, even when it is the better one; gains, drawdowns and words are ink", () => {
    render(
      <CompareTable
        items={[
          makeItem(STRATEGY_ID_A, "A", crypto(400), { cumulative_return: -0.05, cagr: -0.04, six_month_return: 0.02, sharpe: -0.4 }),
          makeItem(STRATEGY_ID_B, "B", crypto(400), { cumulative_return: -0.09, cagr: 0.2, six_month_return: -0.01, sharpe: 2 }),
        ]}
      />,
    );
    const red = Array.from(document.querySelectorAll("tbody tr")).flatMap((tr) =>
      Array.from(tr.querySelectorAll("td")).flatMap((td, i) =>
        td.querySelector(".text-negative") ? [`${tr.querySelector("th")!.textContent} ${"AB"[i]}`] : [],
      ),
    );
    expect(red).toEqual(["Cumulative Return A", "Cumulative Return B", "CAGR A", "6 Month Return B"]);
    expect(document.querySelector("tbody .text-positive, tbody .text-warning")).toBeNull();
  });
});
