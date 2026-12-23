/**
 * 311 D-12: a link written in the source opens a page that exists.
 *
 * WHY. Three links went to the bare `/discovery`. That folder has a layout and category
 * pages under it, but no page of its own, so "Browse published strategies" on the
 * not-available page led to a second 404. TypeScript, lint and every render test were
 * green, because an href is only a string. Both sides are read from disk: every quoted
 * in-app href, against every page route plus the `next.config.ts` redirects.
 *
 * Out of scope: hrefs built from a template or a constant.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import nextConfig from "../../next.config";
import { stripCommentsPreserveLines } from "@/lib/source-scan";

const SRC = join(process.cwd(), "src");
const tree = (readdirSync(SRC, { recursive: true }) as string[]).sort();

/** `app/(dashboard)/discovery/[slug]/page.tsx` as a matcher for `/discovery/<one segment>`. */
function routeMatcher(pageFile: string): RegExp {
  const segments = pageFile
    .split("/")
    .slice(1, -1)
    .filter((s) => !/^\(.*\)$/.test(s))
    .map((s) => (/^\[\.\.\./.test(s) ? ".+" : /^\[/.test(s) ? "[^/]+" : s.replace(/\./g, "\\.")));
  return new RegExp(`^/${segments.join("/")}$`);
}

const LINK = /(?:\bhref\s*[=:]\s*\{?\s*|\b(?:push|replace|redirect)\(\s*)["'](\/[^"'/][^"']*|\/)["']/g;

function linksIn(source: string): string[] {
  return [...stripCommentsPreserveLines(source).matchAll(LINK)].map((m) => m[1]);
}

describe("static in-app links", async () => {
  const pages = tree.filter((f) => /^app\/(.*\/)?page\.tsx$/.test(f)).map(routeMatcher);
  const redirects = ((await nextConfig.redirects?.()) ?? [])
    .filter((r) => !("has" in r && r.has))
    .map((r) => new RegExp(`^${r.source.replace(/:[A-Za-z]+\*/g, ".*").replace(/:[A-Za-z]+/g, "[^/]+")}$`));
  const opens = (href: string) => {
    const path = href.split(/[?#]/)[0].replace(/(.)\/$/, "$1");
    return (
      path.startsWith("/api/") ||
      [...pages, ...redirects].some((re) => re.test(path)) ||
      existsSync(join(process.cwd(), "public", path))
    );
  };

  it("the matcher can fail: bare /discovery has no page, a category and /browse do", () => {
    expect(opens("/discovery")).toBe(false);
    expect(opens("/discovery/crypto-sma")).toBe(true);
    expect(opens("/browse?x=1")).toBe(true);
    expect(linksIn('// href="/gone"\n<Link href="/discovery">x</Link>')).toEqual(["/discovery"]);
  });

  it("every one opens a page", () => {
    const links = tree
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|__tests__|test-fixtures/.test(f))
      .flatMap((f) => linksIn(readFileSync(join(SRC, f), "utf8")).map((href) => ({ f, href })));
    expect(links.length).toBeGreaterThan(50);
    expect(links.filter((l) => !opens(l.href)).map((l) => `${l.f}: ${l.href}`)).toEqual([]);
  });
});
