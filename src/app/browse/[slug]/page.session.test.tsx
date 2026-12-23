/**
 * Phase 196 / ROUTE-02 — the category page's "Sign up free" box is for
 * visitors only.
 *
 * WHY. A signed-in reader who follows Go to Discovery's sibling links lands on
 * /browse/<cat>; a sign-up box there tells them the product does not know them.
 * The visitor arm pins that the copy and link are unchanged for everyone else.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("__NOT_FOUND__");
  },
  redirect: () => {
    throw new Error("__REDIRECT__");
  },
}));
vi.mock("@/lib/queries", () => ({
  getPopulatedCategorySlugs: vi.fn(),
  getStrategiesByCategory: vi.fn(),
  getPercentiles: vi.fn(),
}));
// Phase 285.1 D-05: a spy that records the props the page hands the table, so the mount's
// `showAum={false}` is pinned (the table itself is exercised in StrategyTable.browse-no-aum.test.tsx).
const tableProps = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[] }));
vi.mock("@/components/strategy/StrategyTable", () => ({
  StrategyTable: (props: Record<string, unknown>) => {
    tableProps.calls.push(props);
    return null;
  },
}));
vi.mock("@/components/layout/Breadcrumb", () => ({ Breadcrumb: () => null }));

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));

import {
  getPopulatedCategorySlugs,
  getStrategiesByCategory,
  getPercentiles,
} from "@/lib/queries";
import CategoryPage, { generateMetadata } from "./page";

async function render(): Promise<string> {
  return renderToStaticMarkup(
    (await CategoryPage({ params: Promise.resolve({ slug: "crypto-sma" }) })) as ReactElement,
  );
}

beforeEach(() => {
  tableProps.calls.length = 0;
  vi.mocked(getStrategiesByCategory).mockClear();
  vi.mocked(getPopulatedCategorySlugs).mockResolvedValue(["crypto-sma", "cfd"]);
  vi.mocked(getStrategiesByCategory).mockResolvedValue([]);
  vi.mocked(getPercentiles).mockResolvedValue(null);
  getUser.mockReset();
});

describe("/browse/<cat> sign-up box (ROUTE-02)", () => {
  it("is not rendered for a signed-in reader", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u-1" } }, error: null });
    const html = await render();
    expect(html).not.toContain("Sign up free");
    expect(html).not.toContain("Sign up for full analytics");
  });

  it("is rendered unchanged for a visitor", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const html = await render();
    expect(html).toContain("Sign up free");
    expect(html).toContain('href="/signup"');
  });

  it("is rendered when the session read fails (visitor view is the safe default)", async () => {
    getUser.mockRejectedValue(new Error("auth down"));
    const html = await render();
    expect(html).toContain("Sign up free");
  });
});

describe("/browse/<cat> renders no AUM (Phase 285.1 D-05, 194 D-22)", () => {
  it("mounts the table with showAum false", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await render();
    expect(tableProps.calls).toHaveLength(1);
    expect(tableProps.calls[0].showAum).toBe(false);
  });

  it("reads the list through the anonymous lane: the slug alone, never a signed-in lane", async () => {
    // A visitor and a signed-in reader both land here; the page never opts into the lane that
    // selects aum, because the page renders none.
    getUser.mockResolvedValue({ data: { user: { id: "u-1" } }, error: null });
    await render();
    expect(vi.mocked(getStrategiesByCategory).mock.calls).toEqual([["crypto-sma"]]);
  });
});

describe("/browse/<unknown> (311 D-14)", () => {
  // It rendered an empty list titled with whatever was typed in the address bar.
  it("answers not found, before any strategy is read", async () => {
    const params = Promise.resolve({ slug: "nope" });
    await expect(CategoryPage({ params })).rejects.toThrow("__NOT_FOUND__");
    await expect(generateMetadata({ params })).rejects.toThrow("__NOT_FOUND__");
    expect(vi.mocked(getStrategiesByCategory)).not.toHaveBeenCalled();
  });
});
