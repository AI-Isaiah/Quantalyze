/**
 * Phase 100 / Plan 02 / Task 2 — WatchlistPanel (PI-05, favorites half).
 *
 * Pins the UI-SPEC W2 contract:
 *   - Honest-empty: heading kept + verbatim body copy + "Browse strategies →"
 *     link to /discovery; ZERO ghost/skeleton rows.
 *   - Dense table rows: name link + TrustTierLabel + favorited date + a
 *     "Suggested" chip iff the id is in the current optimizer suggestions.
 *   - Sort recency (default) / Name A–Z; NO score sort.
 *   - Group None (default) / Source (real trust_tier only).
 *   - Bulk remove issues ONE idempotent PUT {action:'remove'} PER selected id
 *     (call-site wiring proof), with per-row ROLLBACK on a partial failure and
 *     a role="status" announcement.
 *   - Per-row star toggle: aria-pressed + issues the same PUT.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WatchlistPanel } from "./WatchlistPanel";
import type { FavoriteRow } from "../lib/watchlist-read";

const mockFetch = vi.fn();
// Phase 140.5-01 / SEAMPROSE-04 — installed PER TEST, not at module scope.
// `vitest.config.ts` sets `unstubGlobals: true`, which restores stubbed globals
// before every test, so a stub applied once at import time is gone by the time
// the first test runs. Re-applying it here also removes a real leak: a stub set
// at module scope is never undone, so it reaches every later file in the same
// worker (DEF-16-1).
beforeEach(() => {
  vi.stubGlobal("fetch", mockFetch);
});

const FAVORITES: FavoriteRow[] = [
  {
    strategy_id: "aaaaaaaa-0000-0000-0000-000000000001",
    name: "Zephyr Momentum",
    trust_tier: "api_verified",
    created_at: "2026-06-10T00:00:00Z",
  },
  {
    strategy_id: "bbbbbbbb-0000-0000-0000-000000000002",
    name: "Aurora Carry",
    trust_tier: "csv_uploaded",
    created_at: "2026-06-05T00:00:00Z",
  },
  {
    strategy_id: "cccccccc-0000-0000-0000-000000000003",
    name: "Meridian Vol",
    trust_tier: null,
    created_at: "2026-06-01T00:00:00Z",
  },
];

function okResponse() {
  return { ok: true, json: async () => ({ success: true }) } as Response;
}
function errResponse() {
  return { ok: false, json: async () => ({ error: "Failed to remove" }) } as Response;
}

describe("WatchlistPanel", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(okResponse());
  });

  it("honest-empty: heading + verbatim copy + Browse link, no rows", () => {
    render(<WatchlistPanel favorites={[]} suggestedIds={[]} />);
    expect(
      screen.getByText(
        "No strategies on your watchlist yet. Use the star on a strategy in Discovery to add it.",
      ),
    ).toBeInTheDocument();
    const browse = screen.getByRole("link", { name: /Browse strategies/i });
    expect(browse).toHaveAttribute("href", "/discovery/crypto-sma");
    expect(screen.queryByRole("row")).not.toBeInTheDocument();
  });

  it("renders each favorite: name link, trust tier, favorited date", () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    const link = screen.getByRole("link", { name: "Zephyr Momentum" });
    expect(link).toHaveAttribute(
      "href",
      "/factsheet/aaaaaaaa-0000-0000-0000-000000000001?from=allocations",
    );
    // TrustTierLabel renders a data-trust-tier attribute per variant.
    expect(screen.getAllByTestId("trust-tier-label").length).toBe(2); // null tier renders nothing
    // D-11: the added date reads `Oct 9, 2026`, not the ISO day, and its cell
    // never wraps (a wrapped date reads as two cells' worth of text).
    const added = screen.getByText("Jun 10, 2026");
    expect(added.tagName).toBe("TD");
    expect(added.className).toContain("whitespace-nowrap");
    expect(screen.queryByText("2026-06-10")).not.toBeInTheDocument();
  });

  it("D-11: the added date is the UTC day of the instant, not the day in the offset the string carries", () => {
    render(
      <WatchlistPanel
        favorites={[
          {
            ...FAVORITES[0],
            created_at: "2026-06-10T23:30:00-05:00",
          },
        ]}
        suggestedIds={[]}
      />,
    );
    expect(screen.getByText("Jun 11, 2026")).toBeInTheDocument();
  });

  it("D-05: the empty copy names the star and the watchlist, never favorites", () => {
    render(<WatchlistPanel favorites={[]} suggestedIds={[]} />);
    const body = document.body.textContent ?? "";
    expect(body).not.toMatch(/favorites|starred/i);
  });

  it("Suggested chip renders ONLY for ids in suggestedIds", () => {
    render(
      <WatchlistPanel
        favorites={FAVORITES}
        suggestedIds={["aaaaaaaa-0000-0000-0000-000000000001"]}
      />,
    );
    const chips = screen.getAllByTestId("suggested-chip");
    expect(chips).toHaveLength(1);
  });

  it("default sort is recency; Name A–Z re-sorts alphabetically", () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    const namesBefore = screen
      .getAllByTestId("watchlist-name")
      .map((el) => el.textContent);
    expect(namesBefore).toEqual(["Zephyr Momentum", "Aurora Carry", "Meridian Vol"]);

    fireEvent.click(screen.getByRole("button", { name: /Name A–Z/i }));
    const namesAfter = screen
      .getAllByTestId("watchlist-name")
      .map((el) => el.textContent);
    expect(namesAfter).toEqual(["Aurora Carry", "Meridian Vol", "Zephyr Momentum"]);
  });

  it("Source grouping puts each row under its own source", () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Source/i }));
    for (const [group, name] of [
      ["API verified", "Zephyr Momentum"],
      ["CSV uploaded, not verified", "Aurora Carry"],
      ["Source unavailable", "Meridian Vol"],
    ]) {
      expect(screen.getByRole("rowgroup", { name: group }).textContent).toContain(name);
    }
  });

  it("a composite without a tier is named so, alone and in the source groups", () => {
    render(<WatchlistPanel favorites={[{ ...FAVORITES[2], trust_tier: "composite" }]} suggestedIds={[]} />);
    expect(screen.getByRole("table").textContent).toContain("Composite");
    expect(screen.getByRole("table").textContent).not.toContain("Source unavailable");
    fireEvent.click(screen.getByRole("button", { name: /Source/i }));
    expect(screen.getByRole("rowgroup", { name: "Composite" }).textContent).toContain("Meridian Vol");
  });

  it("bulk remove issues ONE PUT per selected id and announces success", async () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Zephyr Momentum/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Aurora Carry/i }));

    const removeBtn = screen.getByRole("button", {
      name: /Remove 2 from watchlist/i,
    });
    fireEvent.click(removeBtn);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    const urls = mockFetch.mock.calls.map((c) => c[0]);
    expect(urls).toContain(
      "/api/watchlist/aaaaaaaa-0000-0000-0000-000000000001",
    );
    expect(urls).toContain(
      "/api/watchlist/bbbbbbbb-0000-0000-0000-000000000002",
    );
    for (const call of mockFetch.mock.calls) {
      expect(call[1]).toMatchObject({ method: "PUT" });
      expect(JSON.parse(call[1].body)).toEqual({ action: "remove" });
    }
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Removed 2 from watchlist",
      ),
    );
    // Both removed rows are gone; the untouched one remains.
    expect(screen.queryByTestId("watchlist-name")).toHaveTextContent(
      "Meridian Vol",
    );
  });

  it("rolls back only the FAILED id on a partial failure", async () => {
    // First PUT succeeds, second fails.
    mockFetch.mockResolvedValueOnce(okResponse());
    mockFetch.mockResolvedValueOnce(errResponse());

    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Zephyr Momentum/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Aurora Carry/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Remove 2 from watchlist/i }),
    );

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    // The succeeded row (Zephyr) is gone; the failed row (Aurora) is restored.
    await waitFor(() => {
      const names = screen
        .getAllByTestId("watchlist-name")
        .map((el) => el.textContent);
      expect(names).toContain("Aurora Carry");
      expect(names).not.toContain("Zephyr Momentum");
    });
  });

  // Red-team F-3: a partial failure silently restored rows AND only announced
  // the success count — the user never learned some removals failed.
  it("announces the failure count on a partial-failure bulk remove", async () => {
    mockFetch.mockResolvedValueOnce(okResponse());
    mockFetch.mockResolvedValueOnce(errResponse());

    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Zephyr Momentum/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Aurora Carry/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Remove 2 from watchlist/i }),
    );

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Removed 1, 1 failed — restored to list",
      ),
    );
  });

  // Red-team F-3: when a bulk remove empties the list, the honest-empty branch
  // must STILL render the live region with its message (previously it early-
  // returned without the region, so the announcement was lost on unmount).
  it("keeps the live region + message when a bulk remove empties the list", async () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Select all/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Remove 3 from watchlist/i }),
    );

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
    // Honest-empty copy is now showing …
    await waitFor(() =>
      expect(
        screen.getByText(
          "No strategies on your watchlist yet. Use the star on a strategy in Discovery to add it.",
        ),
      ).toBeInTheDocument(),
    );
    // … and the live region survived the empty transition with its message.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Removed 3 from watchlist",
    );
  });

  it("per-row star is aria-pressed and issues a remove PUT", async () => {
    render(<WatchlistPanel favorites={FAVORITES} suggestedIds={[]} />);
    const star = screen.getByRole("button", {
      name: /Remove Zephyr Momentum from watchlist/i,
    });
    expect(star).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(star);
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/watchlist/aaaaaaaa-0000-0000-0000-000000000001",
        expect.objectContaining({ method: "PUT" }),
      ),
    );
  });
});
