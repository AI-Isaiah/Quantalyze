/** @vitest-environment jsdom */
/**
 * Phase 285 / LINT-01 review WR-02: the /recommendations attestation gate stays
 * fail-closed.
 *
 * WHY THIS MATTERS. The page is an accredited-investor compliance gate, the
 * same one `/discovery/layout.tsx` is. The react-hooks 7.1 `error-boundaries`
 * rule flagged the two gate returns that sat INSIDE its attestation try/catch,
 * and the fix deletes them: a failed lookup (an error, or a throw) leaves
 * `attestedAt` null, so the one `if (!attestedAt)` return below the try/catch
 * renders the gate. The property that must survive that hoist is FAIL-CLOSED:
 * when the attestation state is uncertain, the user sees the gate and never the
 * recommendations. Every other recommendations test seeds only the attested
 * row, so none of them could notice that property breaking.
 *
 * Mirrors `discovery/layout.test.tsx`. Each gate arm asserts the gate IS present
 * and the page heading is ABSENT, so a page that rendered both could not pass.
 * The attested arm asserts the reverse, so a page that always blocks could not
 * pass either.
 *
 * Proven able to fail: with the final `if (!attestedAt)` neutered, the error,
 * throw and no-row arms go RED because the page renders.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));
vi.mock("next/cache", () => ({ unstable_noStore: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect() called");
  },
}));
vi.mock("@/lib/auth/requireRolePage", () => ({
  requireRolePage: async () => {},
}));
vi.mock("@/components/ui/Disclaimer", () => ({
  Disclaimer: () => React.createElement("div", { "data-testid": "disclaimer" }),
}));
vi.mock("@/components/legal/AccreditedInvestorGate", () => ({
  AccreditedInvestorGate: () =>
    React.createElement("div", { "data-testid": "gate" }),
}));

type Lookup = { data: unknown; error: unknown } | "throw";
const seeded = vi.hoisted(() => ({
  lookup: { data: null, error: null } as
    | { data: unknown; error: unknown }
    | "throw",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: "00000000-0000-4000-8000-0000000000aa" } },
        error: null,
      }),
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.maybeSingle = () => {
        if (table !== "investor_attestations") {
          return Promise.resolve({ data: null, error: null });
        }
        return seeded.lookup === "throw"
          ? Promise.reject(new Error("attestation lookup exploded"))
          : Promise.resolve(seeded.lookup);
      };
      chain.then = (
        onFulfilled: (v: { data: unknown; error: unknown }) => unknown,
      ) => Promise.resolve({ data: [], error: null }).then(onFulfilled);
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));

import RecommendationsPage from "./page";

async function renderPage(lookup: Lookup) {
  seeded.lookup = lookup;
  const tree = await RecommendationsPage();
  render(tree);
}

describe("/recommendations attestation gate is fail-closed", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    errorSpy.mockRestore();
  });

  it("an attestation lookup ERROR renders the gate, not the page, and logs it", async () => {
    await renderPage({ data: null, error: { message: "db is down" } });
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByText("Recommendations")).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "[recommendations] attestation lookup failed:",
      "db is down",
    );
  });

  it("an attestation lookup that THROWS renders the gate, not the page", async () => {
    await renderPage("throw");
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByText("Recommendations")).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "[recommendations] attestation lookup threw:",
      expect.any(Error),
    );
  });

  it("NO attestation row renders the gate, not the page", async () => {
    await renderPage({ data: null, error: null });
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByText("Recommendations")).toBeNull();
  });

  it("an attested user sees the page, not the gate", async () => {
    await renderPage({
      data: { attested_at: "2026-01-01T00:00:00Z" },
      error: null,
    });
    expect(screen.queryByTestId("gate")).toBeNull();
    expect(screen.getAllByText("Recommendations").length).toBeGreaterThan(0);
  });
});
