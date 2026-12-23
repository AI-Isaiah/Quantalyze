/**
 * TABLE-01 / T-53-11 — MatchQueueIndex @container parent/child STRUCTURAL guard.
 *
 * The match-queue allocator list migrated its raw `<table>` onto a
 * `ResponsiveTable className="@container"` host with `@max-*` priority-collapse
 * on the two lowest-priority columns (Last intro, Recomputed). A class-string
 * jsdom check FALSE-PASSES the #551 same-element regression, so this guard
 * asserts the RELATIONSHIP structurally: the `@container` host must be a STRICT
 * ANCESTOR of every `@-`variant cell (never the same node), and numeric columns
 * keep `tabular-nums`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup, fireEvent, screen } from "@testing-library/react";

import { MatchQueueIndex } from "./MatchQueueIndex";

function allocatorRow(id: string) {
  return {
    id,
    display_name: `Allocator ${id}`,
    company: "Acme Capital",
    email: `${id}@example.com`,
    role: "allocator",
    mandate_archetype: "Long-vol crisis-alpha multi-strat overlay",
    has_founder_notes: false,
    latest_batch: {
      id: `batch-${id}`,
      computed_at: new Date().toISOString(),
      mode: "personalized" as const,
      candidate_count: 7,
      filter_relaxed: false,
    },
    hours_since_recompute: 5,
    days_since_last_intro: 3,
    needs_attention: true,
    is_stale: false,
    zero_decisions: false,
    triage_score: 42,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("kill-switch")) {
        return { ok: true, status: 200, json: async () => ({ enabled: true }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ allocators: [allocatorRow("a1"), allocatorRow("a2")] }),
      };
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe("MatchQueueIndex — @container parent/child structural guard", () => {
  it("the @container host is a STRICT ANCESTOR of the @-variant cells (never same element)", async () => {
    let container: HTMLElement;
    await act(async () => {
      ({ container } = render(<MatchQueueIndex />));
    });

    const hosts = Array.from(
      container!.querySelectorAll<HTMLElement>('[class*="@container"]'),
    );
    expect(hosts.length).toBe(1);
    const host = hosts[0];

    // Same-element host is the #551 bug — the host must carry NO @-variant.
    expect(host.className).not.toMatch(/@(max|min|2xl|3xl)/);

    const variants = Array.from(
      container!.querySelectorAll<HTMLElement>(
        '[class*="@max-"], [class*="@min-"], [class*="@2xl:"], [class*="@3xl:"]',
      ),
    );
    expect(variants.length).toBeGreaterThan(0);
    for (const el of variants) {
      expect(host.contains(el)).toBe(true);
      expect(host).not.toBe(el);
    }
  });

  it("preserves tabular-nums on numeric columns across the reshape", async () => {
    let container: HTMLElement;
    await act(async () => {
      ({ container } = render(<MatchQueueIndex />));
    });
    const tabular = container!.querySelectorAll('[class*="tabular-nums"]');
    expect(tabular.length).toBeGreaterThan(0);
  });
});

describe("MatchQueueIndex — 170.1.2 D-01: a row with no name reads 'Unknown allocator'", () => {
  it("shows 'Unknown allocator' for a row with neither display_name nor email, never '(unknown)'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("kill-switch")) {
          return { ok: true, status: 200, json: async () => ({ enabled: true }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            allocators: [{ ...allocatorRow("a1"), display_name: null, email: null }],
          }),
        };
      }) as unknown as typeof fetch,
    );
    let container: HTMLElement;
    await act(async () => {
      ({ container } = render(<MatchQueueIndex />));
    });
    expect(container!.textContent).toContain("Unknown allocator");
    expect(container!.textContent).not.toContain("(unknown)");
  });
});

// Phase 315: the switch ignored its response, so a refused request looked like it had worked.
describe("MatchQueueIndex — the engine switch", () => {
  it("an unconfirmed switch says so and reads the state again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("confirm", () => true);
    await act(async () => {
      render(<MatchQueueIndex />);
    });
    const before = vi.mocked(fetch).mock.calls.length;
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 500 } as Response);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Engine: ON/ }));
    });
    expect(screen.getByRole("alert").textContent).toContain("We could not confirm that the engine was turned off.");
    expect(vi.mocked(fetch).mock.calls.length).toBe(before + 3); // the switch, then both reads
  });

  it("names its search field and its mandate filter, and calls no one snoozed", async () => {
    await act(async () => {
      render(<MatchQueueIndex />);
    });
    expect(screen.getByRole("searchbox", { name: "Search allocators" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Mandate" })).toBeTruthy();
    expect(screen.queryByText("Snoozed")).toBeNull();
    expect(screen.getByRole("button", { name: "No attention needed" })).toBeTruthy();
  });
});
