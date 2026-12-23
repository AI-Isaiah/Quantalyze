import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Phase 314 D-10. The sitemap is a public, crawled list of ids, so its one danger is an id that
 * is not public. The fake table really applies its filters: drop `withPublishedOnly` and the
 * draft below, owned by the reader, comes back and fails the first arm.
 */

type Row = { id: string; status: string; is_example: boolean };

const STATE = vi.hoisted(() => ({
  rows: [] as Row[],
  readError: null as { message: string } | null,
  browse: { state: "ok", categories: [] as Array<{ slug: string }>, onlySlug: null as string | null },
}));

vi.mock("@/app/browse/browse-categories", () => ({ getBrowseCategories: async () => STATE.browse }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table !== "strategies") throw new Error(`the sitemap may not read ${table}`);
      let rows = [...STATE.rows];
      const b = {
        select: (cols: string) => {
          if (cols !== "id") throw new Error(`the sitemap may read ids only, not ${cols}`);
          return b;
        },
        eq: (col: keyof Row, v: unknown) => {
          rows = rows.filter((r) => r[col] === v);
          return b;
        },
        gt: (col: keyof Row, v: string) => {
          rows = rows.filter((r) => String(r[col]) > v);
          return b;
        },
        order: () => {
          rows.sort((x, y) => (x.id < y.id ? -1 : 1));
          return b;
        },
        limit: async (n: number) =>
          STATE.readError
            ? { data: null, error: STATE.readError }
            : { data: rows.slice(0, n).map(({ id }) => ({ id })), error: null },
      };
      return b;
    },
  }),
}));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

const ORIGIN = "https://example.test";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", `${ORIGIN}/`);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  STATE.readError = null;
  STATE.browse = { state: "ok", categories: [{ slug: "crypto-sma" }], onlySlug: "crypto-sma" };
  STATE.rows = [
    { id: "a-published", status: "published", is_example: false },
    { id: "b-own-draft", status: "draft", is_example: false },
    { id: "c-pending", status: "pending_review", is_example: false },
    { id: "d-archived", status: "archived", is_example: false },
    { id: "e-example", status: "published", is_example: true },
    { id: "f-published", status: "published", is_example: false },
  ];
});
afterEach(() => vi.unstubAllEnvs());

describe("sitemap.xml", () => {
  it("lists published, non-example factsheets and the public pages, and nothing else", async () => {
    const entries = await sitemap();
    expect(entries.map((e) => e.url)).toEqual(
      [
        "/",
        "/for-quants",
        "/security",
        "/contact",
        "/legal/privacy",
        "/legal/terms",
        "/legal/disclaimer",
        "/browse/crypto-sma",
        "/factsheet/a-published",
        "/factsheet/f-published",
      ].map((p) => ORIGIN + p),
    );
    for (const e of entries) expect(Object.keys(e), "no date is known truthfully").toEqual(["url"]);
  });

  it("lists /browse only when it does not redirect to its one category", async () => {
    STATE.browse = { state: "ok", categories: [{ slug: "a" }, { slug: "b" }], onlySlug: null };
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain(`${ORIGIN}/browse`);
    expect(urls).toContain(`${ORIGIN}/browse/b`);
  });

  it("a failed read is an error with no database text, never a short list", async () => {
    STATE.readError = { message: 'column "is_example" does not exist' };
    await expect(sitemap()).rejects.toThrow(/^sitemap read failed$/);
    STATE.readError = null;
    STATE.browse = { state: "error", categories: [], onlySlug: null };
    await expect(sitemap()).rejects.toThrow(/^sitemap read failed$/);
  });
});

describe("robots.txt", () => {
  it("names the sitemap, blocks nothing and never mentions a share path", () => {
    const r = robots();
    expect(r).toEqual({ rules: { userAgent: "*", allow: "/" }, sitemap: `${ORIGIN}/sitemap.xml` });
    expect(JSON.stringify(r)).not.toMatch(/share|disallow/i);
  });
});
