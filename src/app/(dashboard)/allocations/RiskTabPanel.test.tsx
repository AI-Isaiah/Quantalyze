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
vi.mock("./widgets/lib/book-risk-input", () => ({ bookRiskInput: () => ({}) }));

import { RiskTabPanel } from "./RiskTabPanel";

describe("RiskTabPanel", () => {
  it.each(["tail-risk", "risk-decomposition", "alpha-beta-decomposition"])(
    "the %s tile gives its chart a definite height",
    (id) => {
      const { container } = render(<RiskTabPanel {...({} as MyAllocationDashboardPayload)} />);
      const tile = container.querySelector(`[data-widget-id="${id}"]`);
      expect(tile?.className).toMatch(/(^|\s)h-\d+(\s|$)/);
    },
  );
});
