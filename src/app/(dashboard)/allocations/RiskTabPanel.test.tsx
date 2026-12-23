import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// Phase 315: three risk charts are drawn with `height="100%"`. No ancestor had a height, so the
// percentage was zero and the tile showed its text and no chart. jsdom has no layout, so this pins
// the cause: the tile of every such chart has a definite height (a min-height does not count, a
// percentage does not resolve against one).
vi.mock("./widgets", () => ({
  WIDGET_COMPONENTS: new Proxy({}, { get: () => () => null }),
}));
vi.mock("./widgets/lib/book-risk-input", () => ({
  bookRiskInput: () => ({ compositeReturns: [{ date: "2026-12-20", value: 0.01 }] }),
}));

import { RiskTabPanel } from "./RiskTabPanel";

describe("RiskTabPanel", () => {
  it.each(["tail-risk", "risk-decomposition", "alpha-beta-decomposition"])(
    "the %s tile gives its chart a definite height",
    (id) => {
      const { container } = render(<RiskTabPanel {...({} as MyAllocationDashboardPayload)} />);
      const tile = container.querySelector(`[data-widget-id="${id}"]`);
      expect(tile?.lastElementChild?.firstElementChild?.className).toMatch(/(^|\s)h-\d+(\s|$)/);
    },
  );

  it("every tile is named and shows no internal id, and the book's own tiles are dated", () => {
    const { container, getByRole } = render(
      <RiskTabPanel {...({} as MyAllocationDashboardPayload)} />,
    );
    for (const tile of container.querySelectorAll("[data-widget-id]")) {
      const id = tile.getAttribute("data-widget-id") as string;
      expect(tile.querySelector("h3")?.textContent).toBeTruthy();
      expect(tile.textContent).not.toContain(id);
    }
    expect(getByRole("region", { name: "Value at risk" }).textContent).toContain("Dec\u00a020,\u00a02026");
    // The correlation pairs do not share one last day, so no date is claimed.
    expect(getByRole("region", { name: "How the returns move together" }).textContent).not.toContain("2026");
  });
});
