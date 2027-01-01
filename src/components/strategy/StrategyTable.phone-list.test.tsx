/**
 * The strategy list on a phone (defect U1). Before, a phone showed the names and no figure: Return,
 * Sharpe and Max DD stood off to the right of a scrolling table. These tests hold what an investor
 * must see without scrolling sideways, what a short record shows instead of a yearly rate, and that
 * no warning of the table row is lost on the way.
 *
 * jsdom has no layout. That the figures fit 360, 375 and 390 px is measured in a browser by
 * `/discovery — phone list` in e2e/layout-narrow.spec.ts.
 */
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { StrategyTable } from "./StrategyTable";
import type { StrategyAnalytics } from "@/lib/types";

const panelMounts = vi.fn();
vi.mock("@/components/discovery/SimulateImpactButton", () => ({
  SimulateImpactButton: ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) => (
    <button type="button" aria-expanded={open} onClick={() => onOpenChange(true)}>
      Simulate Impact
    </button>
  ),
  PortfolioImpactPanel: function Panel({ candidateName, onClose }: { candidateName: string; onClose: () => void }) {
    useEffect(() => void panelMounts(), []);
    return <div role="dialog" aria-label={candidateName}><button onClick={onClose}>Close panel</button></div>;
  },
}));

const NOW = Date.parse("2026-12-20T12:00:00Z");
const day = (back: number) => new Date(NOW - back * 86_400_000).toISOString().slice(0, 10);

type Row = Parameters<typeof StrategyTable>[0]["strategies"][number];

/** A strategy with `days` covered days that ended yesterday. */
function row(id: string, name: string, days: number, a: Partial<StrategyAnalytics> = {}, s: Partial<Row> = {}): Row {
  return {
    id, name, user_id: "u", category_id: "c", description: null, strategy_types: ["Long-Short"], subtypes: [],
    markets: [], supported_exchanges: ["okx"], leverage_range: null, avg_daily_turnover: null, aum: 4_200_000,
    max_capacity: null, start_date: null, status: "published", is_example: false, benchmark: "BTC",
    created_at: "2025-01-01T00:00:00Z", asset_class: "crypto", trust_tier: "api_verified",
    ...s,
    analytics: {
      computation_status: "complete", computed_at: "2026-12-20T05:00:00Z", cumulative_return: 0.2659, cagr: 0.1393,
      sharpe: 2.13, sortino: 3.21, volatility: 0.0621, calmar: 4.1, max_drawdown: -0.0339, six_month_return: 0.1154,
      sparkline_returns: [0, 0.1, 0.2659], sparkline_drawdown: [0, -0.0339, 0],
      series_start: day(days), series_end: day(1), record_observations: days, trades_fetched_at: "2026-12-20T05:00:00Z",
      ...a,
    } as unknown as StrategyAnalytics,
  } as unknown as Row;
}

const realMatchMedia = window.matchMedia;
let width = 390;
const listeners = new Set<() => void>();
function setWidth(px: number) {
  width = px;
  act(() => listeners.forEach((l) => l()));
}

beforeEach(() => {
  width = 390;
  window.localStorage.clear();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0);
    },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
  listeners.clear();
});

type Props = Partial<Parameters<typeof StrategyTable>[0]>;
const table = (strategies: Row[], props: Props = {}) => (
  <StrategyTable strategies={strategies} categorySlug="crypto-sma" nowMs={NOW} {...props} />
);
const block = (name: string) => screen.getByRole("link", { name }).closest("li") as HTMLElement;
/** What stands under a label, `<1y` note and spoken text included. */
function figure(name: string, label: string): HTMLElement {
  return within(block(name)).getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
}
const labels = (name: string) => Array.from(block(name).querySelectorAll("dt")).map((d) => d.textContent);

describe("a strategy list on a phone", () => {
  it("shows every figure of a strategy with its name, and no scrolling table", () => {
    render(table([row("1", "Alder Basis", 640)]));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("region", { name: /scroll/i })).toBeNull();
    const shown = Object.fromEntries(
      ["Return", "Max DD", "Sharpe", "Record", "6 months", "Volatility", "CAGR", "AUM"].map((l) => [
        l,
        figure("Alder Basis", l).textContent,
      ]),
    );
    expect(shown).toEqual({
      Return: "+26.59%", "Max DD": "-3.39%", Sharpe: "2.13", Record: "21 mo",
      "6 months": "+11.54%", Volatility: "6.21%", CAGR: "+13.93%", AUM: "$4.2M",
    });
    expect(block("Alder Basis").querySelector('[data-testid="sparkline-returns"]')).not.toBeNull();
    expect(block("Alder Basis").textContent).toContain("API verified \u00b7 Long-Short");
  });

  it("shows the figures in the server's HTML, before any script runs", () => {
    const html = renderToString(table([row("1", "Alder Basis", 640)]));
    const doc = new DOMParser().parseFromString(html, "text/html");
    const list = doc.querySelector("[data-strategy-blocks]")!;
    expect(list.textContent).toContain("+26.59%");
    // Each form is hidden at the width of the other.
    expect(list.className).toContain("sm:hidden");
    expect(doc.querySelector("[data-strategy-table]")!.className).toContain("max-sm:hidden");
  });

  it("gives a record under one year Sortino in the place of CAGR, one of a year CAGR", () => {
    render(table([row("1", "Short", 364), row("2", "Year", 365), row("3", "Long", 366)]));
    expect(labels("Short")).toContain("Sortino");
    expect(labels("Short")).not.toContain("CAGR");
    expect(figure("Short", "Sortino").textContent).toContain("3.21");
    expect(figure("Short", "Sortino").textContent).toContain("<1y");
    expect(block("Short").textContent).not.toContain("+13.93%");
    for (const name of ["Year", "Long"]) {
      expect(labels(name)).toContain("CAGR");
      expect(labels(name)).not.toContain("Sortino");
    }
  });

  it("sorts a record without a CAGR last by CAGR, in both directions", () => {
    render(table([row("1", "Short", 300, { cagr: 0.9 }), row("2", "Low", 640, { cagr: 0.02 }), row("3", "High", 640, { cagr: 0.4 })]));
    const names = () => screen.getAllByRole("listitem").map((li) => within(li).getAllByRole("link")[0].textContent);
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "cagr" } });
    expect(names()).toEqual(["High", "Low", "Short"]);
    fireEvent.change(screen.getByLabelText("Sort direction"), { target: { value: "asc" } });
    expect(names()).toEqual(["Low", "High", "Short"]);
  });

  it("prints only a loss in red: a gain and a drawdown are ink", () => {
    render(table([row("1", "Gain", 640), row("2", "Loss", 640, { cumulative_return: -0.0744, six_month_return: -0.03, cagr: -0.04, sharpe: -0.5 })]));
    const red = (n: string) =>
      Array.from(block(n).querySelectorAll("dd.text-negative")).map((d) => d.previousElementSibling!.textContent);
    expect(red("Gain")).toEqual([]);
    expect(red("Loss")).toEqual(["Return", "6 months", "CAGR"]);
    expect(block("Gain").querySelector("dd.text-positive")).toBeNull();
  });

  it("says why a figure is a dash, in words one can read without a mouse", () => {
    render(table([
      row("1", "Young", 48, { six_month_return: null }),
      row("2", "Options", 640, { headline_withheld_cause: "options_cash_wallet", cumulative_return: null, max_drawdown: null } as Partial<StrategyAnalytics>),
      row("4", "No loss", 200, { sortino: null }, { aum: null }),
      row("3", "Failed", 640, { computation_status: "failed", cumulative_return: null, cagr: null, sharpe: null, sortino: null, volatility: null, max_drawdown: null, six_month_return: null, sparkline_returns: null }),
    ]));
    const visible = (n: string) => {
      const p = block(n).cloneNode(true) as HTMLElement;
      p.querySelectorAll(".sr-only").forEach((e) => e.remove());
      return p.textContent;
    };
    expect(figure("Young", "Sharpe").textContent).toMatch(/^\u2014/);
    expect(visible("Young")).toContain("This record covers 48 days.");
    expect(visible("Young")).toContain("6 Month needs");
    expect(visible("Options")).toContain("measured on the cash wallet");
    expect(visible("No loss")).toContain("Sortino could not be computed for this record. The manager has stated no AUM.");
    expect(visible("Failed")).toContain("No current figures for this strategy.");
    expect(block("Failed").textContent).not.toContain("Trades fetched");
  });

  it("keeps the warnings of the row: old data, another currency, a shared account", () => {
    render(table(
      [
        row("1", "Old", 640, { series_end: day(30) }),
        row("2", "Coin", 640, { native_unit: "BTC" } as Partial<StrategyAnalytics>),
        row("3", "File", 640, { trades_fetched_at: null }, { trust_tier: "csv_uploaded" }),
        row("4", "Unknown", 640, {}, { trust_tier: null }),
        row("5", "Joined", 640, { is_composite: true }, { trust_tier: null }),
      ],
      { sharedAccountPartners: { "2": ["Old"] } },
    ));
    expect(block("Old").textContent).toContain("Data from");
    expect(block("Coin").querySelector('[class*="uppercase"]')!.textContent).toMatch(/BTC/);
    expect(block("Coin").textContent).toContain("Shares an exchange account with Old.");
    expect(block("File").textContent).toContain("CSV uploaded");
    expect(block("File").textContent).not.toContain("API verified");
    expect(block("Unknown").textContent).toContain("Source unavailable");
    expect(block("Joined").textContent).toContain("Composite");
    expect(block("Joined").textContent).not.toMatch(/Source unavailable|API verified/);
    // Old data stands after current data, whatever is sorted by, and the block says so.
    expect(block("Old").textContent).toContain("Not ranked: the data is more than");
    expect(screen.getAllByRole("listitem").at(-1)).toBe(block("Old"));
  });

  it("shows no AUM, and does not mention one, where the page may not show it", () => {
    render(table([row("1", "Alder Basis", 640)], { basePath: "/browse", showAum: false }));
    expect(document.querySelector("[data-strategy-blocks]")!.textContent).not.toMatch(/AUM|\$/);
  });

  it("keeps the star and the compare tick, and the tick survives turning the phone", () => {
    render(table([row("1", "Alder Basis", 640), row("2", "Cedar Carry", 640)], { userId: "u", selectable: true, portfolioId: "p" }));
    expect(screen.getByRole("button", { name: "Add Alder Basis to watchlist" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Simulate Impact" })).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alder Basis to compare" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Cedar Carry to compare" }));
    expect(screen.getByRole("link", { name: "Compare 2 strategies" })).toBeTruthy();
    setWidth(844);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(document.querySelector("[data-strategy-blocks]")).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Select Alder Basis to compare" }).checked).toBe(true);
  });

  it.each(["table", "grid"])("keeps an open impact panel and its result when the phone is turned to the %s", (view) => {
    window.localStorage.setItem(
      "discovery_view_preferences:u:crypto-sma",
      JSON.stringify({ view, sort: { key: "sharpe", dir: "desc" }, hide_examples: true }),
    );
    panelMounts.mockClear();
    render(table([row("1", "Alder Basis", 640), row("2", "Cedar Carry", 640)], { userId: "u", portfolioId: "p" }));
    fireEvent.click(within(block("Cedar Carry")).getByRole("button", { name: "Simulate Impact" }));
    setWidth(844);
    expect(screen.getByRole("dialog", { name: "Cedar Carry" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    setWidth(390);
    expect(screen.queryByRole("dialog", { name: "Cedar Carry" })).toBeNull();
    // Mounted once: a second mount would drop the result and ask the simulator again.
    expect(panelMounts).toHaveBeenCalledTimes(1);
  });

  it("shows the same list when the saved view is the grid", () => {
    window.localStorage.setItem(
      "discovery_view_preferences:u:crypto-sma",
      JSON.stringify({ view: "grid", sort: { key: "sharpe", dir: "desc" }, hide_examples: true }),
    );
    render(table([row("1", "Alder Basis", 640)], { userId: "u" }));
    expect(figure("Alder Basis", "Max DD").textContent).toBe("-3.39%");
    setWidth(1440);
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector("[data-strategy-blocks]")).toBeNull();
  });

  it("says so when a search leaves nothing", () => {
    render(table([row("1", "Alder Basis", 640)]));
    fireEvent.change(screen.getByLabelText("Search strategies"), { target: { value: "zzz" } });
    expect(document.querySelector("[data-strategy-blocks]")!.textContent).toBe("No strategies match your filters.");
  });

  it("leaves the owner's own list a table on a phone", () => {
    render(table([row("1", "Alder Basis", 640)], { visibility: "owner-all-statuses" }));
    expect(screen.getByRole("table")).toBeTruthy();
    expect(document.querySelector("[data-strategy-blocks]")).toBeNull();
  });
});
