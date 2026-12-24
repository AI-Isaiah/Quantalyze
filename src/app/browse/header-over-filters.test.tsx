/**
 * The filter bar never covers the header (Phase 314).
 *
 * Both were `sticky top-0 z-10` from 768px. The bar comes later in the page, so it
 * was painted over the header, and a visitor who scrolled a category lost the logo,
 * the sign-in link and "Sign up". jsdom has no layout, so this compares the two
 * stacking classes of the real layout and the real bar.
 */
import { expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("./session", () => ({ hasBrowseSession: async () => false }));
vi.mock("next/navigation", () => ({ usePathname: () => "/browse/crypto-sma" }));

import { EMPTY_ADVANCED_FILTERS, StrategyFilters } from "@/components/strategy/StrategyFilters";
import BrowseLayout from "./layout";

const layer = (el: Element) => Number(/(?:^|\s)z-(\d+)(?:\s|$)/.exec(el.className)?.[1] ?? 0);

it("a header that stays on screen is drawn above the filter bar", async () => {
  const noop = () => {};
  const { container } = render(
    await BrowseLayout({
      children: (
        <StrategyFilters
          search=""
          onSearchChange={noop}
          showExamples
          onToggleExamples={noop}
          sortKey="sharpe"
          onSortKeyChange={noop}
          sortDir="desc"
          onSortDirChange={noop}
          viewMode="table"
          onViewModeChange={noop}
          advancedFilters={EMPTY_ADVANCED_FILTERS}
          onAdvancedFiltersChange={noop}
        />
      ),
    }),
  );
  const header = container.querySelector("header")!;
  const bar = container.querySelector("main .sticky")!;
  expect(layer(bar)).toBeGreaterThan(0);
  // A header that scrolls away cannot be covered.
  if (header.classList.contains("sticky")) expect(layer(header)).toBeGreaterThan(layer(bar));
});
