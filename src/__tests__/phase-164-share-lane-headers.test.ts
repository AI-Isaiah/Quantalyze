/**
 * Phase 164 / SHARE-01 — the share lanes' Referrer-Policy, asserted on the
 * RESOLVED header table rather than on the config file's text. Phase 314 added
 * the scenario lane (its token is the path too) and `X-Robots-Tag` on both.
 *
 * WHY THIS EXISTS. The recipient route carries a capability token in its PATH
 * (ruling D-01). The site-wide policy is
 * `Referrer-Policy: strict-origin-when-cross-origin`, and the gap it leaves is
 * SAME-ORIGIN navigation: on a same-origin request that policy sends the FULL
 * URL as `Referer` — path, token and all. So any same-origin link click or
 * subresource fetch from a recipient page would put a live capability in a
 * request header and in this app's own logs. `no-referrer` on this one route
 * closes it.
 *
 * ⛔ AN EARLIER RATIONALE FOR THIS HEADER WAS FACTUALLY WRONG AND IS RECORDED
 * HERE SO IT CANNOT COME BACK. It claimed
 * `strict-origin-when-cross-origin` "strips query strings cross-origin but
 * never the path". That is false: cross-origin, that policy sends ONLY the
 * origin — neither path nor query survives. The header below is still correct,
 * but for the same-origin reason above, not that one. Anyone re-deriving this
 * mitigation from the false premise would conclude a query-param token is safe
 * cross-origin and a path token is not; both are equally covered cross-origin,
 * and both are equally exposed same-origin.
 *
 * WHAT THIS TEST CAN AND CANNOT DO. It calls the real `headers()` from
 * `next.config.ts` and asserts on the entries Next will consume, so a deleted
 * block, a typo'd source, or a weakened global policy all redden it. It CANNOT
 * prove the deployed response actually carries the header — that is a
 * post-deploy UAT check (`curl -sI` on a live token URL), not a skipped step.
 */
import { describe, it, expect } from "vitest";

import nextConfig from "../../next.config";

/** Oracles typed by hand — never read back from the config under test. */
const SHARE_LANES = ["/factsheet-share", "/scenario-share"];
const GLOBAL_SOURCE = "/(.*)";

type HeaderEntry = { key: string; value: string };
type HeaderBlock = { source: string; headers: HeaderEntry[] };

async function resolvedHeaderBlocks(): Promise<HeaderBlock[]> {
  expect(
    typeof nextConfig.headers,
    "next.config.ts must still define headers()",
  ).toBe("function");
  return (await nextConfig.headers!()) as unknown as HeaderBlock[];
}

function headerFor(blocks: HeaderBlock[], source: string, key: string) {
  const block = blocks.find((b) => b.source === source);
  expect(block, `no header block with source ${source}`).toBeDefined();
  return block!.headers.find((h) => h.key === key)?.value;
}

describe.each(SHARE_LANES)("[164 SHARE-01] per-route headers on %s", (lane) => {
  // `:path*` is Next's catch-all segment matcher. Pinned as a literal because
  // the bare prefix alone would MISS every real share URL: a header that looks
  // present and covers nothing.
  const source = `${lane}/:path*`;

  it("resolves to Referrer-Policy: no-referrer", async () => {
    const blocks = await resolvedHeaderBlocks();
    expect(headerFor(blocks, source, "Referrer-Policy")).toBe("no-referrer");
  });

  it("resolves to X-Robots-Tag: noindex, nofollow", async () => {
    // Covers what the page metadata cannot: a redirect, a 404 or a 500 on the lane.
    const blocks = await resolvedHeaderBlocks();
    expect(headerFor(blocks, source, "X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("exactly one block scopes the lane (one policy, one place)", async () => {
    const blocks = await resolvedHeaderBlocks();
    expect(blocks.filter((b) => b.source.startsWith(lane))).toHaveLength(1);
  });
});

describe("[164 SHARE-01] everything else", () => {
  it("the GLOBAL policy is untouched — this is an addition, not a swap", async () => {
    const blocks = await resolvedHeaderBlocks();
    expect(headerFor(blocks, GLOBAL_SOURCE, "Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headerFor(blocks, GLOBAL_SOURCE, "X-Robots-Tag")).toBeUndefined();
  });

  it("anti-vacuity: the resolved table is non-empty and every block is shaped", async () => {
    const blocks = await resolvedHeaderBlocks();
    expect(blocks.length).toBeGreaterThan(1);
    for (const block of blocks) {
      expect(typeof block.source).toBe("string");
      expect(Array.isArray(block.headers)).toBe(true);
      expect(block.headers.length).toBeGreaterThan(0);
    }
  });
});
