import { describe, expect, it } from "vitest";
import { buildFactsheetPayload } from "@/lib/factsheet/build-payload";
import { compute } from "@/lib/factsheet/compute";
import { formatSignedPercent } from "@/lib/factsheet/display-sign";
import { windowView } from "./basis-context";

/**
 * D-51: a strategy that lost everything read CAGR 0.00%, the figure of one that broke even.
 *
 * Nothing is left after a day of -100%, so by hand the yearly loss is 0 ** (1 / years) - 1 = -1
 * whatever the span, and Calmar is -1 / 1 = -1. The analytics service stores the same two. A day
 * below -100% is no return a record can have, so there is no CAGR to show: a dash.
 *
 * The page computes the figure itself, at 1x, when no stored headline applies and inside a selected
 * range. The share card's own fallback is covered in `og-metrics.test.ts`.
 */
const dates = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
const withDay200 = (value: number) =>
  dates.map((date, i) => ({ date, value: i === 200 ? value : i % 2 === 0 ? 0.01 : -0.005 }));
const STRATEGY = {
  id: "s-total-loss",
  name: "Total Loss",
  types: ["quant"],
  assetClass: "crypto",
} as unknown as Parameters<typeof buildFactsheetPayload>[0];

const payload = (value: number) =>
  buildFactsheetPayload(STRATEGY, withDay200(value), { benchmarkPrices: { unavailable: true } })!;

const PLACES = [
  ["compute()", (v: number) => compute(withDay200(v).map((r) => r.value), dates, 0, 365)],
  ["the whole record without a stored headline", (v: number) => payload(v).strategyMetrics],
  ["a selected range", (v: number) => windowView(payload(v), 100, 299).strategyMetrics],
] as const;

describe.each(PLACES)("CAGR after a total loss: %s", (_place, metrics) => {
  it("a day of exactly -100% is a CAGR of -100%, and Calmar follows", () => {
    const m = metrics(-1);
    expect(m.cum_ret).toBe(-1);
    expect(m.cagr).toBe(-1);
    expect(m.calmar).toBe(-1);
    expect(formatSignedPercent(m.cagr, 2)).toMatch(/^[-−]100\.00%$/);
  });

  it("a day below -100% has no CAGR and no Calmar: a dash, never 0.00%", () => {
    const m = metrics(-1.5);
    expect(m.cagr).toBeNaN();
    expect(m.calmar).toBeNaN();
    expect(formatSignedPercent(m.cagr, 2)).toBe("—");
  });

  it("a loss just short of everything keeps its own figure", () => {
    const { cagr, years } = metrics(-0.5);
    expect(cagr).toBeGreaterThan(-1);
    expect(cagr).toBeCloseTo(Math.pow(1 + metrics(-0.5).cum_ret, 1 / years) - 1, 12);
  });
});
