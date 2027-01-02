import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { AllocationDashboardV2 } from "./AllocationDashboardV2";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

/**
 * The founder on the first version of this page: "Font sizes seem to not be hierarchical". A line
 * that stands inside a section was as large as the section's own title. The order is read from the
 * type steps of DESIGN.md, so it fails for whichever of the two moves.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/allocations",
  useSearchParams: () => new URLSearchParams(),
}));

const DAYS = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10));
const returns = DAYS.map((date, i) => ({ date, value: ((i * 7) % 11) / 1000 - 0.004 }));
const payload = {
  portfolio: null,
  analytics: null,
  hasConnectedKeys: true,
  equityHistoryState: "ready",
  equityDailyReturns: returns,
  equityDailyPoints: returns.map((d, i) => ({ date: d.date, value: 100_000 + i })),
  flaggedHoldings: [{}, {}],
  holdingsSummary: [],
  apiKeys: [],
  strategies: [],
  mandate: { max_weight: 0.5 },
} as unknown as MyAllocationDashboardPayload;

const STEPS = ["text-micro", "text-caption", "text-small", "text-h3", "text-h2"];
/** The type step the element's text is set in: its own, or the nearest one above it. */
function step(el: Element | null): number {
  for (let e = el; e; e = e.parentElement) {
    const found = STEPS.findIndex((s) => e!.classList.contains(s));
    if (found >= 0) return found;
  }
  return -1;
}
const deepest = (h: Element, text: RegExp) => within(h as HTMLElement).queryByText(text) ?? h;

describe("My allocation: the size of a title follows its place", () => {
  it("every section title has one size, open or closed", async () => {
    render(<AllocationDashboardV2 {...payload} />);
    await screen.findByRole("heading", { level: 3, name: "One day" });
    const sizes = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => [h.textContent, step(deepest(h, /^Full factsheet/))]);
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    expect(sizes.filter(([, s]) => s !== STEPS.indexOf("text-h2"))).toEqual([]);
  });

  it("everything inside a section is one step smaller than its title, open or closed", async () => {
    render(<AllocationDashboardV2 {...payload} />);
    await screen.findByRole("heading", { level: 3, name: "One day" });
    fireEvent.click(screen.getByRole("button", { name: /More risk figures/ }));
    const inside = [
      ...["Drawdown from the last high", "One day", "Alpha and beta"].map((name) => screen.getByRole("heading", { level: 3, name })),
      screen.getByText("More risk figures"),
      screen.getByText("Other criteria and how they apply"),
      screen.getByText("Max weight per strategy"),
    ];
    expect(inside.map((h) => [h.textContent, STEPS[step(h)]])).toEqual(inside.map((h) => [h.textContent, "text-h3"]));
  });
});
