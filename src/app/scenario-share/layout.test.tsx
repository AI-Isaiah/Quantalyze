/**
 * Phase 314 (D-06, D-14): the shell of the scenario share lane.
 *
 * The page file is held on another branch, so everything a stranger needs
 * around a shared scenario comes from the layout: who published it, that it is
 * not advice, the legal links, a tab title that names nobody, and `noindex`.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

import * as layoutModule from "./layout";

const Layout = layoutModule.default;
const html = renderToStaticMarkup(
  <Layout>
    <main data-testid="page">page</main>
  </Layout>,
);

describe("scenario-share layout", () => {
  it("has static metadata: a neutral title, noindex, and no preview card", () => {
    // A title is read by crawlers and link unfurlers and cached by third
    // parties, so the scenario's or its owner's name must never reach it.
    expect(layoutModule.metadata).toEqual({
      title: "Shared scenario",
      description: "A privately shared scenario.",
      robots: "noindex",
    });
    expect("generateMetadata" in layoutModule).toBe(false);
  });

  it("puts one header before the page, then the risk line, then the legal links", () => {
    const order = ["<header", 'data-testid="page"', "Not financial advice.", 'aria-label="Legal"'].map(
      (s) => html.indexOf(s),
    );
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.match(/<header/g)).toHaveLength(1);
  });

  it("adds no main and no h1: the page owns both", () => {
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).not.toContain("<h1");
  });

  it("reads no session and offers no Sign up: the reader may be the signed-in owner", () => {
    expect(html).not.toContain("Sign up");
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
