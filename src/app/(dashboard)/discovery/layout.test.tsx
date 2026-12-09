/** @vitest-environment jsdom */
/**
 * Phase 285 / LINT-01 P9: the /discovery layout stays fail-closed.
 *
 * WHY THIS MATTERS. The layout is the accredited-investor compliance gate for
 * the whole /discovery subtree. The react-hooks 7.1 `error-boundaries` rule
 * flagged the two gate returns that sat INSIDE its attestation try/catch, and
 * the fix deletes them: a failed lookup (an error, or a throw) leaves
 * `attestedAt` null, so the one `if (!attestedAt)` return below the try/catch
 * renders the same gate. The property that must survive that hoist is
 * FAIL-CLOSED: when the attestation state is uncertain, the user sees the gate
 * and never the discovery children. A non-attested visitor reading the children
 * is the compliance failure; this file pins that it cannot happen.
 *
 * Each gate arm asserts the gate IS present and the marker child is ABSENT, so
 * a layout that rendered both could not pass. The attested arm asserts the
 * reverse, so a layout that always blocks could not pass either.
 *
 * The arms were proven able to fail (PROOF-01, see 285-07-SUMMARY.md): with the
 * final `if (!attestedAt)` return neutered, the error, throw and no-row arms go
 * RED because the children render.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirect() called");
  },
}));
vi.mock("@/lib/auth/requireRolePage", () => ({
  requireRolePage: async () => {},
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
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = () =>
        seeded.lookup === "throw"
          ? Promise.reject(new Error("attestation lookup exploded"))
          : Promise.resolve(seeded.lookup);
      return chain;
    },
  }),
}));

import DiscoveryLayout from "./layout";

async function renderLayout(lookup: Lookup) {
  seeded.lookup = lookup;
  const tree = await DiscoveryLayout({
    children: React.createElement("div", { "data-testid": "child" }),
  });
  render(tree);
}

describe("/discovery layout attestation gate is fail-closed", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    errorSpy.mockRestore();
  });

  it("an attestation lookup ERROR renders the gate, not the children, and logs it", async () => {
    await renderLayout({ data: null, error: { message: "db is down" } });
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByTestId("child")).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "[discovery/layout] attestation lookup failed:",
      "db is down",
    );
  });

  it("an attestation lookup that THROWS renders the gate, not the children", async () => {
    await renderLayout("throw");
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByTestId("child")).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      "[discovery/layout] attestation lookup threw:",
      expect.any(Error),
    );
  });

  it("NO attestation row renders the gate, not the children", async () => {
    await renderLayout({ data: null, error: null });
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.queryByTestId("child")).toBeNull();
  });

  it("an attested user sees the children, not the gate", async () => {
    await renderLayout({
      data: { attested_at: "2026-01-01T00:00:00Z" },
      error: null,
    });
    expect(screen.getByTestId("child")).toBeTruthy();
    expect(screen.queryByTestId("gate")).toBeNull();
  });
});
