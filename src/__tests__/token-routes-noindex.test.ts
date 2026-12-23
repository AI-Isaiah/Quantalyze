// @vitest-environment node
/**
 * Phase 314. robots.txt lets crawlers in, so a private share link stays out of
 * search results only because its own answer says noindex. The routes are read
 * from disk: a new `[token]` route without the header or the metadata goes red.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import robots from "@/app/robots";

const APP = join(process.cwd(), "src/app");
const PAGES = (readdirSync(APP, { recursive: true }) as string[])
  .filter((f) => /\[[^/]*token[^/]*\]\/(.*\/)?(page\.tsx|route\.tsx?)$/i.test(f))
  .sort();
const laneOf = (file: string) => file.split("/")[0];

async function robotsTag(source: string): Promise<string | undefined> {
  const blocks = await nextConfig.headers!();
  return blocks
    .find((b) => b.source === source)
    ?.headers.find((h) => h.key === "X-Robots-Tag")?.value;
}

describe("every route that carries a share token is noindex", () => {
  it("finds the two share lanes on disk", () => {
    expect(PAGES.map(laneOf)).toEqual(
      expect.arrayContaining(["factsheet-share", "scenario-share"]),
    );
  });

  it.each(PAGES)("%s: the lane's header block covers every answer", async (file) => {
    expect(await robotsTag(`/${laneOf(file)}/:path*`)).toBe("noindex, nofollow");
  });

  it.each(PAGES.filter((f) => f.endsWith("page.tsx")))(
    "%s: the page or its lane layout exports noindex metadata",
    (file) => {
      const sources = [join(APP, file), join(APP, laneOf(file), "layout.tsx")]
        .filter((p) => existsSync(p))
        .map((p) => readFileSync(p, "utf8"));
      expect(sources.some((s) => /^\s*robots: "noindex",?$/m.test(s))).toBe(true);
    },
  );

  it.each(PAGES)("%s: robots.txt does not name the lane", (file) => {
    // Naming it would advertise the path, and a disallow would hide the noindex.
    expect(JSON.stringify(robots())).not.toContain(laneOf(file));
  });
});

it("the factsheet PDFs are noindex, like the tear sheet page they print", async () => {
  expect(await robotsTag("/api/factsheet/:path*")).toBe("noindex, nofollow");
});

it("the retired portfolio report is noindex", () => {
  const page = readFileSync(join(APP, "portfolio-pdf/[id]/page.tsx"), "utf8");
  expect(page).toMatch(/^\s*robots: "noindex",?$/m);
});
