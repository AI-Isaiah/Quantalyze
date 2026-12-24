/** @vitest-environment jsdom */
/**
 * A year-to-date figure covers the calendar year of the record's LAST return day. On 1 January, before
 * the first return of the new year, that is the whole previous year, so "Year-to-date" would print last
 * year's return as this year's. The label goes by the clock, the figure does not move.
 *
 * The factsheet rows are the tear sheet's and its PDF's rows too (`part="main"`), and the scenario's and
 * the allocator book's, which mount the same column. The expected returns are worked out by hand.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";
import { FactsheetProvider } from "@/app/factsheet/[id]/v2/factsheet-context";
import { MetricsColumn } from "@/app/factsheet/[id]/v2/MetricsColumn";
import { KpiStrip, type KpiStripMetrics } from "@/app/(dashboard)/allocations/components/KpiStrip";
import { calendarFigures } from "@/app/(dashboard)/allocations/lib/calendar-figures";
import { EquityChart } from "@/app/(dashboard)/allocations/widgets/performance/EquityChart";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0 });
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Flat days from 1 Dec 2025 but for +10%, -5% and +2% in 2026 (1.10 x 0.95 x 1.02 = +6.59%) and +3% on 1 Jan 2027. */
const MOVES: Record<string, number> = { "2026-02-01": 0.1, "2026-06-01": -0.05, "2026-10-01": 0.02, "2027-01-01": 0.03 };
function days(end: string) {
  const out: { date: string; value: number }[] = [];
  for (let t = Date.UTC(2025, 11, 1); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    out.push({ date, value: MOVES[date] ?? 0 });
  }
  return out;
}

const CASES = [
  { name: "31 Dec 23:59Z, data to 30 Dec", now: "2026-12-31T23:59:00Z", end: "2026-12-30", row: "Year-to-date", button: "YTD", figure: "+6.59%" },
  { name: "1 Jan 00:01Z, data to 30 Dec", now: "2027-01-01T00:01:00Z", end: "2026-12-30", row: "Last year (2026)", button: "2026", figure: "+6.59%" },
  { name: "2 Jan, data to 31 Dec", now: "2027-01-02T09:00:00Z", end: "2026-12-31", row: "Last year (2026)", button: "2026", figure: "+6.59%" },
  { name: "2 Jan, data to 1 Jan", now: "2027-01-02T09:00:00Z", end: "2027-01-01", row: "Year-to-date", button: "YTD", figure: "+3.00%" },
  { name: "a record that stopped two years ago", now: "2028-03-01T00:00:00Z", end: "2026-12-31", row: "Final year (2026)", button: "2026", figure: "+6.59%" },
];

describe.each(CASES)("$name", ({ now, end, row, button, figure }) => {
  beforeEach(() => void vi.setSystemTime(new Date(now)));

  it.each(["main", "all"] as const)("the factsheet's %s column names the year it covers", (part) => {
    const payload = buildFactsheetPayload(
      { id: "year-end", name: "Year End", types: ["test"], markets: ["crypto"], computedAt: now, trustTier: null, ingestSource: "api" },
      days(end),
    ) as FactsheetPayload;
    const { container } = render(
      <FactsheetProvider payload={payload} persist={false}>
        <MetricsColumn part={part} />
      </FactsheetProvider>,
    );
    const rows = [...container.querySelectorAll("tr")]
      .map((tr) => [...tr.querySelectorAll("td")].slice(0, 2).map((td) => td.textContent))
      .filter(([label]) => /year-to-date|(last|final) year/i.test(label ?? ""));
    expect(rows).toEqual(Array(part === "main" ? 1 : 2).fill([row, figure]));
  });

  // 311: the scenario strip, and the live book's figures it falls back to.
  it.each(["scenario", "live"] as const)("the allocation strip's %s cell names the year it covers", (mode) => {
    const metrics = calendarFigures(days(end)) as KpiStripMetrics;
    render(<KpiStrip mode={mode} analytics={{}} metrics={metrics} scenarioMetrics={mode === "scenario" ? metrics : null} liveMetrics={null} />);
    const cell = screen.getByRole("group", { name: "Allocation KPIs" }).firstElementChild!.textContent;
    expect(cell).toBe(
      row === "Year-to-date"
        ? `YTD TWR${figure}year-to-date time-weighted return`
        : `${row}${figure}time-weighted return of ${button}`,
    );
  });

  it("the equity chart's button and the return beside it name the year they show", () => {
    render(<EquityChart equityDailyPoints={days(end).map((d, i) => ({ date: d.date, value: 1 + i / 1000 }))} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["1M", "3M", "6M", button, "1Y", "ALL", "CUSTOM"]);
    fireEvent.click(screen.getByRole("tab", { name: button }));
    expect(screen.getByLabelText(`Return over ${button}`).textContent?.startsWith(button)).toBe(true);
  });
});
