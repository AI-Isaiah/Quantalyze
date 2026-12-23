import { readFileSync, statSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripCommentsPreserveLines } from "@/lib/source-scan";

/**
 * Phase 314 D-10: a link to any public page unfurls with that page's own title and description
 * and one Quantalyze image. Before, home, Browse and Contact had no preview at all and no
 * relative URL had a base.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "v", className: "c" });
  return { DM_Sans: font, Instrument_Serif: font, Geist_Mono: font };
});
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const PAGES = [
  "src/app/(marketing)/page.tsx",
  "src/app/(marketing)/for-quants/page.tsx",
  "src/app/(marketing)/security/page.tsx",
  "src/app/(marketing)/contact/page.tsx",
  "src/app/(marketing)/legal/privacy/page.tsx",
  "src/app/(marketing)/legal/terms/page.tsx",
  "src/app/(marketing)/legal/disclaimer/page.tsx",
  "src/app/browse/page.tsx",
];
/** Plan 08 deletes these two copies; the last arm fails when an entry is no longer needed. */
const OWN_OPEN_GRAPH = [
  "src/app/(marketing)/for-quants/page.tsx",
  "src/app/(marketing)/security/page.tsx",
];

/** The source of a page's exported metadata object, comments removed. */
function metadataSource(rel: string): string {
  const src = stripCommentsPreserveLines(readFileSync(rel, "utf8"), "ts");
  const m = /export const metadata[^=]*= \{\n([\s\S]*?)\n\};/.exec(src);
  expect(m, `${rel} exports metadata`).not.toBeNull();
  return m![1];
}

describe("public page metadata", () => {
  it("the root resolves relative URLs on the canonical origin, and survives an empty value", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.test");
    const { metadata } = await import("@/app/layout");
    expect(String(metadata.metadataBase)).toBe("https://example.test/");
    expect(metadata.openGraph, "a title here would be printed on every page's preview").toEqual({
      siteName: "Quantalyze",
      type: "website",
      locale: "en_US",
    });
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(String((await import("@/app/layout")).metadata.metadataBase)).toBe("http://localhost:3000/");
  });

  it("every public page has its own title and description", () => {
    const descriptions = PAGES.map((p) => {
      const src = metadataSource(p);
      expect(src, `${p} title`).toMatch(/^ {2}title: "/m);
      const d = /^ {2}description:\s*(["`])([\s\S]*?)\1/m.exec(src);
      expect(d, `${p} description`).not.toBeNull();
      expect(d![2].length, `${p} description length`).toBeGreaterThan(40);
      return d![2];
    });
    expect(new Set(descriptions).size).toBe(PAGES.length);
  });

  it("no public page hides the share image behind its own openGraph", () => {
    const own = PAGES.filter((p) => /^ {2}openGraph:/m.test(metadataSource(p)));
    expect(own).toEqual(OWN_OPEN_GRAPH);
  });

  it("the share image is a 1200 by 630 PNG with alt text", () => {
    const png = readFileSync("src/app/opengraph-image.png");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(statSync("src/app/opengraph-image.png").size).toBeLessThan(200_000);
    expect(readFileSync("src/app/opengraph-image.alt.txt", "utf8").trim()).not.toBe("");
  });
});
