import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("server-only", () => ({}));

import type { StrategyRow } from "@/lib/aum-breakdown";
import { buildAllocatorPortfolioFactsheetPayload } from "@/lib/factsheet/allocator-portfolio-payload";
import { bookGlanceFigures } from "../lib/book-glance";
import { AumByStrategyTable } from "./AumByStrategyTable";
import { GlancePanel } from "./GlancePanel";

/**
 * On 1 January, before the first return of the new year, a year-to-date figure is still the whole
 * previous year (#1637), so the glance and the table must name that year. The figure does not move.
 */

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Flat days from 1 Dec 2025 but for +10% and -5% in 2026 (1.10 x 0.95 = +4.5%) and +3% on 1 Jan 2027. */
const MOVES: Record<string, number> = { "2026-02-01": 0.1, "2026-06-01": -0.05, "2027-01-01": 0.03 };
function returnsTo(end: string) {
  const out: { date: string; value: number }[] = [];
  for (let t = Date.UTC(2025, 11, 1); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    out.push({ date, value: MOVES[date] ?? 0 });
  }
  return out;
}

const ROW: StrategyRow = {
  apiKeyId: "k",
  label: "Main",
  capitalUsd: 1_000,
  pricedThrough: "2026-12-30",
  readingDay: "2026-12-30",
  basis: "account_equity",
  incompleteDay: null,
};

describe.each([
  { name: "31 Dec 23:59Z, data to 30 Dec", now: "2026-12-31T23:59:00Z", end: "2026-12-30", year: "YTD", tile: "YTD TWR", figure: "+4.5%" },
  { name: "1 Jan 00:01Z, data to 30 Dec", now: "2027-01-01T00:01:00Z", end: "2026-12-30", year: "2026", tile: "Last year (2026)", figure: "+4.5%" },
  { name: "2 Jan, data to 31 Dec", now: "2027-01-02T09:00:00Z", end: "2026-12-31", year: "2026", tile: "Last year (2026)", figure: "+4.5%" },
  { name: "a record that stopped two years ago", now: "2028-03-01T00:00:00Z", end: "2026-12-31", year: "2026", tile: "Final year (2026)", figure: "+4.5%" },
  { name: "2 Jan, data to 1 Jan", now: "2027-01-02T09:00:00Z", end: "2027-01-01", year: "YTD", tile: "YTD TWR", figure: "+3.0%" },
])("$name", ({ now, end, year, tile, figure }) => {
  beforeEach(() => void vi.setSystemTime(new Date(now)));

  it("the glance's return names the year it covers", () => {
    const payload = buildAllocatorPortfolioFactsheetPayload([], { allocatorId: "a", dailyReturns: returnsTo(end) });
    render(
      <GlancePanel
        figures={bookGlanceFigures(payload)}
        holdingsSummary={[]}
        noteBelow={false}
        aum={null}
        derivedCurveComputedAt={null}
        strategyRows={null}
        unpricedNativeAccounts={[]}
      />,
    );
    expect(screen.getByText(tile)).toBeInTheDocument();
    expect(screen.getByTestId("glance-ytd").textContent).toBe(figure);
  });

  it("both year columns of the table name it, and so does the reason under a dash", () => {
    render(
      <AumByStrategyTable
        aum={{ usd: 1_000, asOfDay: end }}
        rows={[ROW]}
        perKeyReturnsByApiKeyId={{ k: returnsTo(end) }}
        totalYtdTwr={null}
        keyContributions={[]}
      />,
    );
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("columnheader", { name: `Return ${year}` })).toBeInTheDocument();
    expect(table.getByRole("columnheader", { name: `Contribution ${year}` })).toBeInTheDocument();
    expect(table.getByTestId("aum-return-ytd").textContent).toBe(figure);
    const when = year === "YTD" ? "this year yet" : year;
    expect(within(table.getByTestId("aum-total-row")).getByText(`No return to show for ${when}.`)).toBeInTheDocument();
    expect(table.getAllByText(`No contribution to show for ${when}.`)).toHaveLength(2);
  });
});
