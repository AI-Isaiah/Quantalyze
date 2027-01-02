import { describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import { formatDay } from "@/lib/utils";
import { largeLossSentence, lossBins, VarExpectedShortfall } from "./VarExpectedShortfall";
import { oneDayRisk } from "../../lib/one-day-risk";
import type { TimeframeKey } from "../../lib/types";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

const base = { timeframe: "1YTD" as TimeframeKey, width: 0, height: 0 };

describe("VarExpectedShortfall — withWidgetBoundary wiring", () => {
  it("renders the shared error card when data fails the schema", () => {
    render(<VarExpectedShortfall data={{ strategies: 123 }} {...base} />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("renders the widget for a valid composite payload", () => {
    const compositeReturns = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-02-${String((i % 27) + 1).padStart(2, "0")}`,
      value: i % 4 === 0 ? -0.03 : 0.012,
    }));
    render(
      <VarExpectedShortfall
        data={{ strategies: [], analytics: null, compositeReturns }}
        {...base}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("var-expected-shortfall")).toBeTruthy();
  });
});

/**
 * Phase 236 FIG-03 (F-6, CONTEXT Q2 "Total record only"): the book's CVaR (ES95) is the dash below
 * CVAR_MIN_OBS = 60 observations of its TOTAL return record, while VaR still shows (F-6 names CVaR
 * only), and the n<10 insufficient state is kept. Every figure below is derived by hand from the
 * series' definition, never read back from the widget:
 *   - the series repeats [-0.03, 0.012, 0.012, 0.012] (a -3% day every 4th day);
 *   - n = 30: 8 losing days, k = floor(0.05 * 30) = 1, VaR95 = sorted[1] = -0.03 -> "-3.00%".
 */
function bookReturns(n: number) {
  let t = Date.parse("2026-01-01T00:00:00Z");
  return Array.from({ length: n }, (_, i) => {
    const row = { date: new Date(t).toISOString().slice(0, 10), value: i % 4 === 0 ? -0.03 : 0.012 };
    t += 86_400_000;
    return row;
  });
}

function renderBook(n: number) {
  return render(
    <VarExpectedShortfall
      data={{ strategies: [], analytics: null, compositeReturns: bookReturns(n) }}
      {...base}
    />,
  );
}

/** The figure printed under a metric label. */
function figureOf(label: RegExp): string {
  const cell = screen.getByText(label).closest("div") as HTMLElement;
  return within(cell).getByText(/%$|^—$/, { selector: "p.font-metric" }).textContent ?? "";
}

describe("VarExpectedShortfall - the CVaR floor on the total record (236 FIG-03)", () => {
  it("30 returns: VaR95 and VaR99 show, ES95 is the dash", () => {
    renderBook(30);
    expect(screen.queryByText("Insufficient return data for VaR calculation")).toBeNull();
    expect(figureOf(/^VaR 95%$/)).toBe("-3.00%");
    expect(figureOf(/^VaR 99%$/)).toBe("-3.00%");
    expect(figureOf(/^CVaR 95%$/)).toBe("\u2014");
  });

  it("60 returns: ES95 shows, the mean of the 3 smallest = -3.00%", () => {
    // n = 60 is at the floor: k = floor(0.05 * 60) = 3 and the 3 smallest are -0.03 each.
    renderBook(60);
    expect(figureOf(/^CVaR 95%$/)).toBe("-3.00%");
  });

  it("59 returns: ES95 is still the dash, one under the floor", () => {
    renderBook(59);
    expect(figureOf(/^CVaR 95%$/)).toBe("\u2014");
  });

  it("the dash carries the floor note derived from CVAR_MIN_OBS, and a shown ES95 carries none (SFH #8)", () => {
    renderBook(CVAR_MIN_OBS - 1);
    expect(screen.getByTestId("cvar-floor-note").textContent).toBe(`Needs ${CVAR_MIN_OBS} observations`);
    cleanup();
    renderBook(CVAR_MIN_OBS);
    expect(screen.queryByTestId("cvar-floor-note")).toBeNull();
  });

  it("5 returns keeps the insufficient state", () => {
    renderBook(5);
    expect(screen.getByText("Insufficient return data for VaR calculation")).toBeTruthy();
  });
});

describe("One day: the days that lost more than 2%", () => {
  const calm = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-0${i < 28 ? 1 : 3}-${String((i < 28 ? i : i - 28) + 1).padStart(2, "0")}`,
    value: 0.001,
  }));
  const withLosses = (...losses: number[]) =>
    calm.map((d, i) => (i < losses.length ? { ...d, value: losses[i] } : d));
  const sentence = (...losses: number[]) =>
    largeLossSentence(oneDayRisk(withLosses(...losses)) as NonNullable<ReturnType<typeof oneDayRisk>>);

  // The old card said "No extreme loss events" for a book with two such days.
  it("two days are both named, the worse one first", () => {
    expect(sentence(-0.021, -0.034)).toBe(
      `All 40 daily returns. 2 lost more than 2%: ${formatDay("2026-01-02")} (-3.40%) and ${formatDay("2026-01-01")} (-2.10%).`,
    );
  });

  it("none is said, a loss of exactly 2% is not more than 2%, and more than three are counted", () => {
    expect(sentence()).toBe("All 40 daily returns. None lost more than 2%.");
    expect(sentence(-0.02)).toBe("All 40 daily returns. None lost more than 2%.");
    expect(sentence(-0.03, -0.05, -0.03, -0.03)).toBe(
      `All 40 daily returns. 4 lost more than 2%, the worst on ${formatDay("2026-01-02")} (-5.00%).`,
    );
  });

  // With 12 days the "95%" figure is simply the worst day; with 100 idle days it is zero.
  it("says 19 of 20 only where the record bears it out, else counts the days", () => {
    const share = (values: number[]) => {
      const r = oneDayRisk(values.map((value) => ({ date: "2026-01-01", value })));
      return [r?.better95, r?.better99];
    };
    const spread = (n: number) => Array.from({ length: n }, (_, i) => i / 1000);
    expect(share(spread(447))).toEqual(["19 of 20", "99 of 100"]);
    // The day of the figure itself was not better: 18 of 20, 98 of 100.
    expect(share(spread(20))).toEqual(["18 of 20", "19 of 20"]);
    expect(share(spread(100))).toEqual(["94 of 100", "98 of 100"]);
    expect(share(spread(12))).toEqual(["11 of 12", "11 of 12"]);
    const idle = [...Array(5).fill(-0.01), ...Array(100).fill(0), ...Array(95).fill(0.01)];
    expect(share(idle)).toEqual(["95 of 200", "195 of 200"]);
  });

  it("the bars hold every day once, and the dark ones exactly the days at or below the VaR", () => {
    const values = Array.from({ length: 200 }, (_, i) => Math.sin(i * 12.9898) * 0.01);
    const var95 = (oneDayRisk(values.map((value) => ({ date: "2026-01-01", value }))) as { var95: number }).var95;
    const bins = lossBins(values, var95);
    const sum = (tail: boolean) => bins.filter((b) => b.tail === tail).reduce((n, b) => n + b.count, 0);
    expect(sum(true)).toBe(values.filter((v) => v <= var95).length);
    expect(sum(true) + sum(false)).toBe(200);
  });
});
