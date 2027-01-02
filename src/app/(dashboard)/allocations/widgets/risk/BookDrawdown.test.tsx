import { cloneElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { BookDrawdown } from "./BookDrawdown";

const WIDTH = 488;
// jsdom measures nothing, so the chart gets its desktop size by hand.
vi.mock("recharts", async () => ({
  ...(await vi.importActual<typeof import("recharts")>("recharts")),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: WIDTH, height: 208 } as object),
}));

const series = (values: number[]) =>
  values.map((value, i) => ({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), value }));
const show = (values: number[]) =>
  render(<BookDrawdown data={{ strategies: [], compositeReturns: series(values) } as never} timeframe="ALL" width={6} height={4} />);
const flat = Array.from({ length: 500 }, () => 0);

/** The first box restarts its high at its 12 months, so it can show a smaller fall than this chart. */
describe("BookDrawdown on a phone", () => {
  it.each([
    ["from a high", [0.1, -0.3, ...flat], /Deepest in 12 months: -30\.00%/],
    ["from the first day", [-0.2, ...flat], /Deepest in 12 months: -20\.00%/],
  ])("names the deepest fall when it began before the days shown, %s", (_name, values, line) => {
    show(values);
    expect(screen.getByRole("button", { name: line })).toBeInTheDocument();
  });

  it("stays silent when the first box shows the same fall", () => {
    show([0.1, -0.3, 0.02]);
    expect(screen.getByTestId("book-drawdown")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("BookDrawdown's months", () => {
  it("draws the last month whole when the record ends in its first days", () => {
    // 367 days from 1 January 2025 end on 2 January 2026, so "Jan" stands at the chart's edge.
    const { container } = show(Array.from({ length: 367 }, (_, i) => (i % 2 ? 0.01 : -0.01)));
    const months = [...container.querySelectorAll(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value")];
    const last = months[months.length - 1];
    expect(last.textContent).toBe("Jan");
    // Three characters of 12px mono are 21.6 wide, half of it on each side of x.
    expect(Number(last.getAttribute("x")) + 10.8).toBeLessThanOrEqual(WIDTH);
  });
});
