/** @vitest-environment jsdom */
/**
 * Regression: F1 follow-up (QA 2026-06-30) — the factsheet "Worst 10 Drawdowns"
 * table rendered as a raw <table> (10.5px / 0.65625rem font, 8 columns) with no
 * horizontal-scroll wrapper. It was the SECOND of two factsheet tables that
 * pushed the whole page ~97px past a 320px viewport (WCAG 1.4.10 Reflow); the
 * Stress Windows table was wrapped in the prior fix (v0.35.0.13), but the live
 * 320px canary still reflowed because this table was missed. This wraps it in
 * ResponsiveTable too. Pins the table inside a horizontally-scrollable region —
 * remove the wrapper and closest('[role=region]') is null, so this fails.
 * Found by /qa (authed prod canary) on 2026-06-30.
 * Report: .gstack/qa-reports/qa-report-quantalyze-xyz-2026-06-30.md
 */
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import type { FactsheetPayload } from "@/lib/factsheet/types";

import { FactsheetProvider } from "./factsheet-context";
import { MetricsColumn, isoToMonthDay } from "./MetricsColumn";

function payloadWithWorst10(): FactsheetPayload {
  const dailyReturns = Array.from({ length: 300 }).map((_, i) => ({
    date: `2024-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
    value: Math.sin(i / 9) * 0.01,
  }));
  const payload = buildFactsheetPayload(
    {
      id: "wd-test",
      name: "WD Test",
      types: ["test"],
      markets: ["crypto"],
      computedAt: "2026-06-27T00:00:00Z",
      trustTier: null,
      ingestSource: "api",
    },
    dailyReturns,
  );
  if (!payload) throw new Error("buildFactsheetPayload returned null in test");
  // Guarantee the "Worst 10 Drawdowns" panel renders its table branch
  // (indices reference payload.dates, populated by the 300 synthetic returns).
  return {
    ...payload,
    strategyWorst10: [
      { start: 5, trough: 20, recover: 40, depth: -0.31 },
      { start: 60, trough: 80, recover: 120, depth: -0.22 },
    ],
  };
}

describe("MetricsColumn — Worst Drawdowns 320px reflow regression (F1 follow-up)", () => {
  it("wraps the Worst Drawdowns table in a horizontally-scrollable landmark region", () => {
    const { container } = render(
      <FactsheetProvider payload={payloadWithWorst10()}>
        <MetricsColumn />
      </FactsheetProvider>,
    );

    // The Worst Drawdowns table is the one using the 10.5px (0.65625rem) font.
    const table = [...container.querySelectorAll("table")].find(t =>
      /0\.65625rem/.test(t.className),
    );
    expect(table).toBeTruthy();

    const region = table!.closest('[role="region"]');
    expect(region).not.toBeNull();
    expect(region!.className).toContain("overflow-x-auto");
    expect(region!.getAttribute("aria-label")).toMatch(/worst.*drawdowns/i);
  });

  // Phase 201 (D-11): the three date cells print through the one date helper ("Oct 9, 2026",
  // which has spaces) and must not wrap, or a date breaks across two lines in a 320px column.
  it("prints the start, trough and recovery dates as 'Mon D, YYYY' in nowrap cells", () => {
    const payload = payloadWithWorst10();
    const { container } = render(
      <FactsheetProvider payload={payload}>
        <MetricsColumn />
      </FactsheetProvider>,
    );
    const table = [...container.querySelectorAll("table")].find(t => /0\.65625rem/.test(t.className))!;
    const first = table.querySelector("tbody tr")!;
    const cells = [...first.querySelectorAll("td")].slice(1, 4);
    expect(cells.map(td => td.firstChild!.textContent)).toEqual(
      [5, 20, 40].map(i => isoToMonthDay(payload.dates[i])),
    );
    for (const td of cells) {
      expect(td.firstChild!.textContent).toMatch(/^[A-Z][a-z]{2}\u00a0\d{1,2},\u00a0\d{4}$/);
      expect(td.className, "a date cell must not wrap").toContain("whitespace-nowrap");
    }
  });

  it("isoToMonthDay keeps its export and prints the one format, with the dash for a missing date", () => {
    expect(isoToMonthDay("2026-10-09")).toBe("Oct\u00a09,\u00a02026");
    expect(isoToMonthDay("2026-01-01")).toBe("Jan\u00a01,\u00a02026");
    expect(isoToMonthDay("")).toBe("—");
    expect(isoToMonthDay("not a date")).toBe("—");
  });
});

// An open drawdown's `recover` is only the last index (the chart's band needs an end), so the
// table printed the record's last day as a recovery date for a drawdown that had not recovered.
describe("MetricsColumn: Worst 10 Drawdowns, a drawdown open at the end of the record", () => {
  /** 40 days: +1% a day, a -10% day at index 30, then `after` on each of the 9 days that follow. */
  const worstRow = (after: number[]) => worstRowOf([...Array(30).fill(0.01), -0.1, ...after]);

  function worstRowOf(values: number[]) {
    const dailyReturns = values.map((value, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      value,
    }));
    const payload = buildFactsheetPayload(
      { id: "wd-open", name: "WD Open", types: ["test"], markets: ["crypto"], computedAt: "2026-06-27T00:00:00Z", trustTier: null, ingestSource: "api" },
      dailyReturns,
    )!;
    // Through JSON, as a cached payload arrives: the state must be readable from stored fields.
    const stored = JSON.parse(JSON.stringify(payload)) as FactsheetPayload;
    const { container } = render(
      <FactsheetProvider payload={stored}>
        <MetricsColumn />
      </FactsheetProvider>,
    );
    const table = [...container.querySelectorAll("table")].find(t => /0\.65625rem/.test(t.className))!;
    return {
      stored,
      cells: [...table.querySelector("tbody tr")!.querySelectorAll("td")].map(td => td.textContent),
    };
  }

  it("states no recovery date and no recovery or total duration; peak, trough and depth stay", () => {
    const { stored, cells } = worstRow(Array(9).fill(0.001));
    expect(stored.strategyWorst10[0], "premise: open, ending on the last index").toMatchObject({ start: 29, trough: 30, recover: 39 });
    expect(cells).toEqual(["#1", isoToMonthDay("2026-01-30"), `${isoToMonthDay("2026-01-31")}1 data day`, "Unrecovered", "-10.00%", "—"]);
  });

  it("a drawdown that recovers exactly on the last day keeps its date and durations", () => {
    const { stored, cells } = worstRow([...Array(8).fill(0.001), 0.2]);
    expect(stored.strategyWorst10[0], "premise: closed, on the same last index").toMatchObject({ start: 29, trough: 30, recover: 39 });
    expect(cells).toEqual(["#1", isoToMonthDay("2026-01-30"), `${isoToMonthDay("2026-01-31")}1 data day`, `${isoToMonthDay("2026-02-09")}9 data days`, "-10.00%", "10"]);
  });

  // 293 review WR-01: the opening level has no date of its own, so the row names the first day.
  it("a drawdown that opens on the record's first day names that day as its peak and its trough", () => {
    const recovered = worstRowOf([-0.1, ...Array(39).fill(0.01)]);
    // 0.9 * 1.01^11 = 1.0041, the first close back above the opening level.
    expect(recovered.cells).toEqual(["#1", isoToMonthDay("2026-01-01"), `${isoToMonthDay("2026-01-01")}0 data days`, `${isoToMonthDay("2026-01-12")}11 data days`, "-10.00%", "11"]);
    const open = worstRowOf([-0.1, ...Array(39).fill(0.001)]);
    expect(open.cells).toEqual(["#1", isoToMonthDay("2026-01-01"), `${isoToMonthDay("2026-01-01")}0 data days`, "Unrecovered", "-10.00%", "—"]);
  });
});
