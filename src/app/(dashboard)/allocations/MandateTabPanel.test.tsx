import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MandateTabPanel } from "./MandateTabPanel";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { formatDay } from "@/lib/utils";

/**
 * The Overview's Mandate panel: the three limits against the allocation, and the other criteria
 * behind one closed line. The arithmetic is pinned in lib/mandate-limits.test.ts.
 */
const DAY = "2026-12-22";
const book = {
  equityHistoryState: "ready",
  equityDailyPoints: [{ date: DAY, value: 100_000 }],
  equityDailyReturns: [
    { date: "2026-12-21", value: 0.1 },
    { date: DAY, value: -0.1 },
  ],
  apiKeys: [
    { id: "a", exchange: "okx", label: "Main" },
    { id: "b", exchange: "bybit", label: "Hedge" },
  ],
  keyTerminals: [
    { apiKeyId: "a", levelUsd: 60_000, pricedThrough: DAY, readingDay: DAY, basis: null },
    { apiKeyId: "b", levelUsd: 40_000, pricedThrough: DAY, readingDay: DAY, basis: null },
  ],
};
const renderPanel = (mandate: unknown, over: object = {}) =>
  render(<MandateTabPanel {...({ mandate, ...over } as unknown as MyAllocationDashboardPayload)} />);
const gauge = (key: string) => screen.getByTestId(`mandate-limit-${key}`);
const openCriteria = () => fireEvent.click(screen.getByRole("button", { name: /Other criteria/ }));

describe("MandateTabPanel: the three limits", () => {
  it("prints each figure beside its limit, in or out, and says so in one sentence", () => {
    renderPanel({ max_weight: 0.5, max_drawdown_tolerance: 0.15, mandate_edited_at: "2026-12-04T10:00:00Z" }, book);
    expect(gauge("weight").textContent).toContain("60.0% above 50%");
    expect(gauge("weight").textContent).toContain("OKX — Main");
    expect(gauge("drawdown").textContent).toContain("10.00% inside 15%");
    expect(gauge("correlation").textContent).toContain("no limit set");
    const panel = screen.getByRole("region", { name: "Your mandate" });
    expect(panel.textContent).toContain(`Outside 1 of 2 limits on ${formatDay(DAY)}.`);
    expect(panel.textContent).toContain(`Changed ${formatDay("2026-12-04")}`);
  });

  it("a figure that cannot be measured is a dash with its reason, never 0% inside", () => {
    renderPanel({ max_weight: 0.5 }, { ...book, equityHistoryState: "rebuilding" });
    expect(gauge("weight").textContent).toContain("— limit 50%");
    for (const key of ["weight", "drawdown", "correlation"]) {
      expect(gauge(key).textContent, key).toContain("Needs your allocation's AUM and history.");
    }
  });

  it.each([
    ["an unread balance", { keyOmissions: [{ apiKeyId: "c", reason: "balance_error" }] }],
    ["an unpriced account", { unpricedNativeAccounts: [{ apiKeyId: "c", kind: "whole", day: null }] }],
    ["a key that stopped reading", { failingKeyExits: [{ apiKeyId: "c", reason: "sync_failing", day: DAY }] }],
    ["a revoked key", { apiKeys: [...book.apiKeys, { id: "c", exchange: "okx", label: "C", sync_status: "revoked" }] }],
    [
      "a revoked key whose account was read through a key that is gone",
      { apiKeys: [...book.apiKeys, { id: "old", exchange: "okx", label: "Old", disconnected_at: DAY }, { id: "c", exchange: "okx", label: "C", sync_status: "revoked", account_shared_with_api_key_id: "old" }] },
    ],
  ])("never says inside over %s", (_name, over) => {
    renderPanel({ max_weight: 0.65, max_drawdown_tolerance: 0.15 }, { ...book, ...over });
    expect(gauge("weight").textContent).toContain("60.0% limit 65%");
    expect(screen.getByRole("region", { name: "Your mandate" }).textContent).not.toMatch(/inside/i);
  });

  it("never says inside over an unpriced account when no account's last value could be read", () => {
    const unpricedNativeAccounts = [{ apiKeyId: "a", kind: "dated", day: DAY, input: "btc_close" }];
    renderPanel({ max_drawdown_tolerance: 0.15 }, { ...book, keyTerminals: null, unpricedNativeAccounts });
    expect(gauge("drawdown").textContent).toContain("10.00% limit 15%");
    expect(gauge("drawdown").textContent).toContain("1 strategy not measured");
  });

  // They were measured, or are not the allocator's any more: nothing is open because of them.
  it.each([
    ["dust", { keyOmissions: [{ apiKeyId: "c", reason: "dust" }] }],
    ["an empty account", { keyOmissions: [{ apiKeyId: "c", reason: "nonpositive" }] }],
    ["a removed key", { apiKeys: [...book.apiKeys, { id: "c", exchange: "okx", label: "C", sync_status: "revoked", disconnected_at: DAY }] }],
    ["a key of an account read through another key", { apiKeys: [...book.apiKeys, { id: "c", exchange: "okx", label: "C", sync_status: "revoked", account_shared_with_api_key_id: "a" }] }],
    ["a revoked key whose account a newer key reads", { apiKeys: [{ ...book.apiKeys[0], account_shared_with_api_key_id: "c" }, book.apiKeys[1], { id: "c", exchange: "okx", label: "C", sync_status: "revoked" }] }],
  ])("%s does not keep the check open", (_name, over) => {
    renderPanel({ max_weight: 0.65 }, { ...book, ...over });
    expect(screen.getByRole("region", { name: "Your mandate" }).textContent).toContain("Inside your limit");
  });

  it("a limit of 12.5% is printed as it is, so 12.6% is not above 13%", () => {
    renderPanel({ max_drawdown_tolerance: 0.125 }, book);
    expect(gauge("drawdown").textContent).toContain("inside 12.5%");
  });

  it("no mandate: it says so and links to the form", () => {
    renderPanel(null);
    expect(screen.getByRole("region", { name: "Your mandate" }).textContent).toContain("No limit set yet.");
    expect(screen.getByRole("link", { name: "Edit mandate" })).toHaveAttribute("href", "/profile?tab=mandate");
  });

  it("the words mandate and correlation open their definitions (201 D-01, D-06)", () => {
    const { container } = renderPanel(null);
    expect(container.querySelector('h2 [data-term="mandate"]')?.textContent).toBe("mandate");
    expect(gauge("correlation").querySelector('[data-term="correlation"]')?.textContent).toBe("Correlation");
  });
});

describe("MandateTabPanel: the other criteria", () => {
  // The stored tier is a word; a swapped label would show an allocator the wrong amount.
  it.each([
    ["high", "$10M+"],
    ["medium", "$1M – $10M"],
    ["low", "<$1M"],
  ])("a minimum AUM of '%s' reads %s, on the closed line and inside", (tier, label) => {
    renderPanel({ liquidity_preference: tier });
    expect(screen.getByRole("button", { name: /Other criteria/ }).textContent).toContain(label);
    expect(screen.queryByText("Minimum AUM")).toBeNull();
    openCriteria();
    expect(screen.getByText("Minimum AUM").nextElementSibling?.textContent).toBe(label);
  });

  it("the closed line names style exclusions, also when nothing else is set", () => {
    renderPanel({ style_exclusions: ["Options"] });
    expect(screen.getByRole("button", { name: /Other criteria/ }).textContent).toContain("without Options");
  });

  it("opens to the types, the exclusions and how they apply, in plain words", () => {
    const { container } = renderPanel({ preferred_strategy_types: ["Arbitrage"], style_exclusions: ["Options"] });
    openCriteria();
    expect(screen.getByText("Preferred strategy types").nextElementSibling?.textContent).toBe("Arbitrage");
    expect(screen.getByText("Style exclusions").nextElementSibling?.textContent).toBe("Options");
    expect(container.textContent).toContain(
      "Changes apply at once to the mandate check and the replacement suggestions.",
    );
    expect(container.textContent).not.toMatch(/\bBridge\b/);
  });
});
