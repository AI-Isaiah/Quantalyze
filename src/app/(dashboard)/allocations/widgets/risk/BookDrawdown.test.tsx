import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BookDrawdown } from "./BookDrawdown";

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
