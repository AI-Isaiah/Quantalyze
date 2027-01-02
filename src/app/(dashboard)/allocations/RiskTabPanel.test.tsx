import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

vi.mock("./widgets", () => ({
  WIDGET_COMPONENTS: new Proxy({}, { get: () => () => null }),
}));
vi.mock("./widgets/lib/book-risk-input", () => ({
  bookRiskInput: () => ({ compositeReturns: [{ date: "2026-12-20", value: 0.01 }] }),
}));

import { RiskTabPanel } from "./RiskTabPanel";

const draw = () => render(<RiskTabPanel {...({} as MyAllocationDashboardPayload)} />);
const ids = (root: HTMLElement) =>
  [...root.querySelectorAll("[data-widget-id]")].map((t) => t.getAttribute("data-widget-id"));

describe("RiskTabPanel", () => {
  it("opens on the drawdown and one day; the rest waits behind one closed line", () => {
    const { container } = draw();
    expect(ids(container)).toEqual(["book-drawdown", "var-expected-shortfall"]);
    const more = screen.getByRole("button", { name: /More risk figures/ });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(ids(container).slice(2)).toEqual(["alpha-beta-decomposition", "regime-detector", "correlation-matrix"]);
    // Closed again it is out of sight, and what was loaded is kept.
    fireEvent.click(more);
    expect(document.getElementById(more.getAttribute("aria-controls") as string)).not.toBeVisible();
  });

  // Phase 315: the chart is drawn with `height="100%"`. Without an ancestor of a definite height
  // the percentage was zero and the tile showed its text and no chart. jsdom has no layout, so
  // this pins the cause.
  it("the alpha and beta tile gives its chart a definite height", () => {
    const { container } = draw();
    fireEvent.click(screen.getByRole("button", { name: /More risk figures/ }));
    const tile = container.querySelector('[data-widget-id="alpha-beta-decomposition"]');
    expect(tile?.lastElementChild?.className).toMatch(/(^|\s)h-\d+(\s|$)/);
  });

  it("every tile is named and shows no internal id", () => {
    const { container } = draw();
    fireEvent.click(screen.getByRole("button", { name: /More risk figures/ }));
    for (const tile of container.querySelectorAll("[data-widget-id]")) {
      expect(tile.querySelector("h3")?.textContent).toBeTruthy();
      expect(tile.textContent).not.toContain(tile.getAttribute("data-widget-id"));
    }
  });
});
