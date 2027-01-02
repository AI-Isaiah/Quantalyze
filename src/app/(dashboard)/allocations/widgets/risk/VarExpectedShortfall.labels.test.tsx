import { cloneElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { VarExpectedShortfall } from "./VarExpectedShortfall";

// jsdom measures nothing, so the chart gets its desktop size by hand.
vi.mock("recharts", async () => ({
  ...(await vi.importActual<typeof import("recharts")>("recharts")),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 401, height: 128 } as object),
}));

it("prints no label twice when every day lies within 0.1%", () => {
  const compositeReturns = Array.from({ length: 120 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    value: ((i % 21) - 10) / 10_000,
  }));
  const { container } = render(
    <VarExpectedShortfall data={{ strategies: [], compositeReturns } as never} timeframe="ALL" width={6} height={4} />,
  );
  const labels = [...container.querySelectorAll(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value")].map(
    (t) => t.textContent,
  );
  expect(labels.length).toBeGreaterThanOrEqual(5);
  expect(new Set(labels).size).toBe(labels.length);
});
