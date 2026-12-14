import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { Sidebar } from "./Sidebar";

/**
 * Sidebar workspace-items regression tests.
 *
 * 2026-05-20 simplification: the allocator workspace collapsed to a
 * single entry "My allocation". Scenarios and Recommendations used to
 * be top-level routes but were folded — Scenarios into a TAB inside the
 * My allocation page, Recommendations dropped from the nav.
 *
 * 51-REVIEW override (2026-06-28): the user OVERRODE the Recommendations
 * half of that decision. Recommendations is again a top-level allocator
 * nav item (alongside Compare) so the daily match output is not a
 * dead-end. Scenarios stays a tab (its top-level route is a redirect-stub).
 * Decks left the nav in Phase 195 (D-04): hidden until it works.
 *
 *   Allocator view: My allocation + Recommendations + Compare + Strategies.
 *     (Discovery + Account handle the rest. No Portfolios, no Scenarios
 *     top-level entry. Strategies joined in Phase 199 D-01.)
 *
 *   Manager / crypto-team view: Strategies. (Portfolios was reclassified in
 *     the Phase 109 review as an allocator deep-link surface — 14 allocator
 *     owners / 0 manager owners in prod — so it is in NO workspace nav.)
 *
 *   Admin view (Phase 109): is_admin is an OPS-OVERLAY that gates ONLY the
 *     Admin section — it is NOT a workspace persona. `profiles.role` is the
 *     sole workspace predicate; staff hold role='both' (backfilled in the
 *     same PR, migration 20260716120000) so an admin still lights both
 *     workspaces VIA ROLE. A bare is_admin fixture (no allocator/manager
 *     role) therefore sees NO workspace items — only the Admin section.
 *
 * If a future refactor collapses these back together or re-introduces the
 * `|| isAdmin` OR-in, these tests catch it.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/allocations",
}));

describe("Sidebar workspace — allocator view", () => {
  it("renders 'My allocation' as the first workspace entry", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    const link = screen.getByText("My allocation").closest("a");
    expect(link).toHaveAttribute("href", "/allocations");
  });

  it("does NOT render a 'Connections' entry in the allocator workspace", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    // /connections was removed in v0.15.0.0 — the relationship view is
    // collapsing into the wider allocator surfaces rather than living on
    // its own route.
    expect(screen.queryByText("Connections")).toBeNull();
  });

  it("keeps the desktop names (My allocation, Strategies) and has no 'Bridge' entry (Phase 201 D-07)", () => {
    // D-07 renamed only the MOBILE nav's third item (it opens the Scenario tab).
    // The desktop sidebar was already canonical and never carried a "Bridge"
    // entry; Bridge is a different feature (the intro workflow), so no nav
    // label may borrow its name.
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    expect(screen.queryByText("Bridge")).toBeNull();
  });

  it("does NOT render 'Scenarios' as a top-level entry (it's a tab inside My allocation)", () => {
    // 2026-05-20: Scenarios used to be a top-level sidebar entry pointing
    // at /scenarios, but the actual surface is a tab inside My allocation
    // (AllocationsTabs scenario panel). The top-level entry was duplication.
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.queryByText("Scenarios")).toBeNull();
  });

  it("renders 'Recommendations' as a top-level allocator entry (51-REVIEW override)", () => {
    // 51-REVIEW user override (2026-06-28): the 2026-05-20 simplification left
    // Recommendations OUT of the nav (treated as a tab/CTA-only surface). The
    // user OVERRODE that decision — Recommendations is now a top-level allocator
    // nav item so the daily match output is not a dead-end. It lives INSIDE the
    // showsAllocatorWorkspace branch (role-leak pinned by T-45-01 below).
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    const link = screen.getByText("Recommendations").closest("a");
    expect(link).toHaveAttribute("href", "/recommendations");
  });

  it("renders exactly one 'Strategies' entry in the allocator workspace (Phase 199 D-01)", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    // Phase 199 folded the allocator's My Strategies page into /strategies, so
    // the allocator now has the one Strategies entry too.
    expect(screen.getAllByText("Strategies")).toHaveLength(1);
  });

  it("does NOT render 'Test Portfolios' or 'Portfolios' in the allocator workspace", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.queryByText("Test Portfolios")).toBeNull();
    expect(screen.queryByText("Portfolios")).toBeNull();
  });

  it("does NOT render a top-level 'Allocations' label for allocators", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    // The old label was "Allocations" (plural). It was renamed to
    // "My allocation" (singular) in the v0.4.0 pivot.
    expect(screen.queryByText(/^Allocations$/)).toBeNull();
  });
});

/**
 * FLOW-03 (Phase 32) — the "Strategy Sandbox" nav item (→ /scenarios) is
 * RETIRED. The standalone SURF-02/03 Sandbox entry was removed when the
 * example-universe Sandbox was absorbed into the unified composer (Phase 29)
 * and /scenarios was converted to a 307 redirect to /allocations?tab=scenario.
 * The allocator now has ONE discoverable nav entry ("My allocation" →
 * /allocations). The retirement is pinned durably by
 * src/__tests__/phase-32-frozen-spine-guards.test.ts (no "/scenarios" in
 * Sidebar.tsx). This block asserts no role flavour resurrects the item.
 */
describe("Sidebar Strategy Sandbox nav item is retired (FLOW-03)", () => {
  it("allocators do NOT see a 'Strategy Sandbox' link", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.queryByText("Strategy Sandbox")).toBeNull();
  });

  it("manager-only users do NOT see a 'Strategy Sandbox' link", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={false} isManager={true} />,
    );
    expect(screen.queryByText("Strategy Sandbox")).toBeNull();
  });

  it("admin-only users do NOT see a 'Strategy Sandbox' link", () => {
    // Phase 109: a bare is_admin fixture surfaces NO workspace item (is_admin
    // is an ops-overlay, not a persona), so the Strategy-Sandbox retirement is
    // asserted against the Admin-only surface directly.
    render(<Sidebar populatedSlugs={[]} isAdmin={true} />);
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    expect(screen.queryByText("Strategy Sandbox")).toBeNull();
  });

  it("a dual-role admin+allocator does NOT see a 'Strategy Sandbox' link", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} isAllocator={true} />);
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.queryByText("Strategy Sandbox")).toBeNull();
  });

  it("users with no role flags do NOT see a 'Strategy Sandbox' link", () => {
    render(<Sidebar populatedSlugs={[]} />);
    expect(screen.queryByText("Strategy Sandbox")).toBeNull();
  });
});

describe("Sidebar workspace — manager / crypto-team view", () => {
  it("renders Strategies (NOT Portfolios) for managers", () => {
    // Phase 109 review correction: Portfolios is an allocator (deep-link)
    // surface, not a manager one — managers own zero portfolios in prod. The
    // manager workspace is Strategies only; Portfolios is in no primary nav.
    render(
      <Sidebar populatedSlugs={[]} isAllocator={false} isManager={true} />,
    );
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    expect(screen.queryByText("Portfolios")).toBeNull();
  });

  it("does NOT render allocator-only items for managers", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={false} isManager={true} />,
    );
    expect(screen.queryByText("My allocation")).toBeNull();
    expect(screen.queryByText("Connections")).toBeNull();
    expect(screen.queryByText("Scenarios")).toBeNull();
    // 51-REVIEW override: Recommendations is now a top-level ALLOCATOR nav item
    // (it lives inside the showsAllocatorWorkspace branch). A manager-only user
    // must therefore NOT see it — this is the role-leak pin for the new entry
    // (T-45-01 info-disclosure), not a "Recommendations isn't a route" assertion.
    expect(screen.queryByText("Recommendations")).toBeNull();
  });

  it("does NOT render the Discovery rail for pure managers (allocator-only surface)", () => {
    // Issue #8: managers were seeing the Discovery sub-groups. Discovery
    // is the allocator's browse-investable-strategies surface; it is
    // irrelevant to a strategy manager and was the most concrete instance
    // of "options that don't apply" reported in dogfooding.
    render(
      <Sidebar
        populatedSlugs={["crypto-sma", "cfd"]}
        isAllocator={false}
        isManager={true}
      />,
    );
    expect(screen.queryByText("DISCOVERY")).toBeNull();
  });
});

describe("Sidebar workspace — dual-role (manager + allocator)", () => {
  it("renders BOTH workspaces when role='both' (issue #8)", () => {
    // Pre-fix the predicate was `!isAllocator || isAdmin` for the manager
    // rail, so an `isAllocator=true` user lost Strategies/Portfolios
    // entirely — silently nuking the manager half of a role='both'
    // signup. The explicit `isManager` flag isolates the two surfaces.
    render(
      <Sidebar
        populatedSlugs={[]}
        isAllocator={true}
        isManager={true}
      />,
    );
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    // Portfolios is a deep-link allocator surface — in no workspace nav.
    expect(screen.queryByText("Portfolios")).toBeNull();
  });
});

describe("Sidebar workspace — admin view (Phase 109 role-only)", () => {
  it("a bare is_admin fixture renders NO workspace items (ops-overlay, not a persona)", () => {
    // ROLE-03: is_admin no longer OR-s into the workspace flags. An admin with
    // no allocator/manager role sees only the Admin section — no My allocation,
    // no Strategies/Portfolios. Re-introducing `|| isAdmin` would fail this.
    render(<Sidebar populatedSlugs={[]} isAdmin={true} />);
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    expect(screen.queryByText("My allocation")).toBeNull();
    expect(screen.queryByText("Strategies")).toBeNull();
    expect(screen.queryByText("Portfolios")).toBeNull();
  });

  it("admin + allocator sees the allocator workspace + Admin, with the one Strategies entry", () => {
    // isAllocator lights My allocation and (Phase 199 D-01) the one Strategies
    // entry; the manager workspace requires isManager, which is unset here, so
    // Portfolios stays absent (ROLE-02).
    render(
      <Sidebar populatedSlugs={[]} isAdmin={true} isAllocator={true} />,
    );
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    expect(screen.getAllByText("Strategies")).toHaveLength(1);
    expect(screen.queryByText("Portfolios")).toBeNull();
  });

  it("admin + manager sees the manager workspace + Admin, NOT the allocator surface (ROLE-03)", () => {
    render(
      <Sidebar populatedSlugs={[]} isAdmin={true} isManager={true} />,
    );
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    expect(screen.queryByText("Portfolios")).toBeNull();
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    // Allocator surface requires the allocator role (or role='both'), not is_admin.
    expect(screen.queryByText("My allocation")).toBeNull();
  });

  it("a role='both' admin (staff after backfill) sees BOTH workspaces + Admin (ROLE-05)", () => {
    // The atomic-backfill nav truth: post-migration every is_admin account is
    // role='both', so isAllocator && isManager are both true and the admin
    // retains both workspaces WITHOUT the retired `|| isAdmin` OR-in.
    render(
      <Sidebar
        populatedSlugs={[]}
        isAdmin={true}
        isAllocator={true}
        isManager={true}
      />,
    );
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    // Portfolios is a deep-link allocator surface — in no workspace nav.
    expect(screen.queryByText("Portfolios")).toBeNull();
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
  });
});

/**
 * Phase 199 LEAN-01 / D-01 — ONE Strategies entry per role, and it opens the one
 * list at /strategies. Phase 149 gave the allocator a separate "My Strategies"
 * entry that opened /my-strategies; Phase 199 folds that page into /strategies,
 * so no nav item may link the old path and no role may see two entries.
 *
 * ⚠️ Every selector here is scoped by HREF, never by bare text (Pitfall 10):
 * `(dashboard)/strategies/page.tsx` renders an `<h1>My Strategies</h1>`, so a
 * bare-text lookup would be ambiguous for a `role='both'` account the moment
 * these surfaces are rendered together. Both variants mount the same
 * `buildNavSections`, so the desktop rail and the mobile drawer are both pinned.
 */
describe("Sidebar workspace — one Strategies entry per role (Phase 199 D-01)", () => {
  const ROLES = [
    { label: "allocator", props: { isAllocator: true }, expected: 1 },
    { label: "manager", props: { isManager: true }, expected: 1 },
    { label: "both", props: { isAllocator: true, isManager: true }, expected: 1 },
    { label: "admin-only", props: { isAdmin: true }, expected: 0 },
  ] as const;
  const VARIANTS = ["desktop", "drawer"] as const;

  for (const variant of VARIANTS) {
    for (const { label, props, expected } of ROLES) {
      it(`${variant}: ${label} sees ${expected} a[href="/strategies"] and none to /my-strategies`, () => {
        const { container } = render(
          <Sidebar populatedSlugs={[]} variant={variant} {...props} />,
        );
        expect(container.querySelectorAll('a[href="/strategies"]')).toHaveLength(
          expected,
        );
        expect(container.querySelector('a[href="/my-strategies"]')).toBeNull();
      });
    }
  }

  it("the Strategies entry is a <Link> labelled Strategies, never a <button> (an action item would navigate nowhere)", () => {
    const { container } = render(
      <Sidebar populatedSlugs={[]} isAllocator={true} />,
    );
    const entry = container.querySelector('a[href="/strategies"]');
    expect(entry).not.toBeNull();
    expect(entry!.tagName).toBe("A");
    expect(entry!.textContent?.trim()).toBe("Strategies");
    const buttons = Array.from(container.querySelectorAll("button"));
    expect(
      buttons.filter((b) => b.textContent?.trim() === "Strategies"),
    ).toEqual([]);
  });

  it("allocator order: Strategies sits after Compare and directly above the Add allocation link", () => {
    const { container } = render(
      <Sidebar populatedSlugs={[]} isAllocator={true} />,
    );
    const entry = container.querySelector('a[href="/strategies"]');
    const compare = container.querySelector('a[href="/compare"]');
    expect(entry).not.toBeNull();
    expect(compare).not.toBeNull();
    const addAllocation = screen.getByRole("link", { name: "Add allocation" });
    expect(
      compare!.compareDocumentPosition(entry!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      entry!.compareDocumentPosition(addAllocation) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("role='both' lists the allocator set with a single Strategies and no second one", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} isManager={true} />);
    const nav = screen.getByRole("navigation", { name: /primary/i });
    const labels = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent?.trim() ?? "");
    expect(labels.filter((t) => t === "Strategies")).toHaveLength(1);
    expect(labels.some((t) => t === "My Strategies")).toBe(false);
  });
});

/**
 * Phase 195 TRIM (D-04) — Decks is hidden until it works. `/decks` redirects to
 * discovery and the nav entry is gone for every role; the Decks code stays on
 * disk so bringing it back is removing a gate. The portfolios surface is gone
 * (D-01), so no nav item may point at it either. Selectors are by HREF: the
 * discovery categories "Crypto Decks" / "TradFi Decks" are categories, not the
 * Decks surface, and must keep rendering.
 */
describe("Sidebar workspace — Decks hidden, no portfolios link (Phase 195 D-04)", () => {
  const ROLES = [
    { label: "allocator", props: { isAllocator: true } },
    { label: "manager", props: { isManager: true } },
    { label: "admin", props: { isAdmin: true } },
    { label: "both", props: { isAllocator: true, isManager: true } },
  ] as const;

  for (const { label, props } of ROLES) {
    it(`renders no Decks anchor and no /portfolios anchor for ${label}`, () => {
      const { container } = render(
        <Sidebar populatedSlugs={["crypto-sma"]} {...props} />,
      );
      expect(container.querySelector('a[href="/decks"]')).toBeNull();
      expect(container.querySelector('a[href^="/portfolios"]')).toBeNull();
    });
  }

  it("lists the allocator workspace as My allocation, Recommendations, Compare, Strategies, Add allocation", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    const nav = screen.getByRole("navigation", { name: /primary|main|sidebar/i });
    const labels = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent?.trim() ?? "");
    const workspace = [
      "My allocation",
      "Recommendations",
      "Compare",
      "Strategies",
      "Add allocation",
    ];
    const indexes = workspace.map((l) => labels.findIndex((t) => t.includes(l)));
    expect(indexes.every((i) => i >= 0)).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
    expect(labels.some((t) => /^Decks$/.test(t))).toBe(false);
  });

  it("keeps the TradFi Decks discovery category (a category, not the Decks surface)", () => {
    const { container } = render(
      <Sidebar populatedSlugs={["tradfi-decks"]} isAllocator={true} />,
    );
    expect(container.querySelector('a[href="/discovery/tradfi-decks"]')).not.toBeNull();
  });
});

/**
 * M-0414 (audit-2026-05-07) — the ADMIN nav section itself.
 *
 * Prior tests pass isAdmin={true} only to assert the workspace surfaces
 * (My allocation + Strategies + Portfolios). None of them assert the
 * admin-only section spread on Sidebar.tsx:89-100 (`...(isAdmin ? [...]
 * : [])`). A regression that flips that guard to `!isAdmin` — leaking
 * admin routes to every user, or hiding them from admins — would slip
 * past the existing suite. These pin both directions.
 */
describe("Sidebar ADMIN section RBAC gate (M-0414)", () => {
  // The five admin-only destinations from the section spread. "Dashboard"
  // is deliberately excluded from the assertion set: its label is generic
  // and could collide; the other four are unambiguous admin routes.
  const ADMIN_ONLY_LABELS = [
    "Users",
    "Deletion requests",
    "Match queue",
    "For-quants leads",
  ] as const;

  it("renders the ADMIN heading and admin-only links when isAdmin=true", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} />);
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    for (const label of ADMIN_ONLY_LABELS) {
      const node = screen.getByText(label);
      expect(node).toBeInTheDocument();
    }
    // The admin Match-queue link points at /admin/match (not the public route).
    expect(screen.getByText("Match queue").closest("a")).toHaveAttribute(
      "href",
      "/admin/match",
    );
  });

  it("does NOT render the ADMIN section for a non-admin allocator", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.queryByText("ADMIN")).toBeNull();
    for (const label of ADMIN_ONLY_LABELS) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it("does NOT render the ADMIN section for a non-admin manager", () => {
    render(
      <Sidebar populatedSlugs={[]} isManager={true} isAllocator={false} />,
    );
    expect(screen.queryByText("ADMIN")).toBeNull();
    expect(screen.queryByText("Deletion requests")).toBeNull();
  });

  it("an admin who is also an allocator still gets My allocation AND the ADMIN section", () => {
    // The isAdmin+isAllocator combination must light up both the allocator
    // workspace and the admin section — neither flag suppresses the other.
    render(
      <Sidebar populatedSlugs={[]} isAdmin={true} isAllocator={true} />,
    );
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    expect(screen.getByText("Deletion requests")).toBeInTheDocument();
  });
});

/**
 * Phase 66 CF-06 — the flagged-count badge is capped at "99+" on the desktop
 * rail (the counterpart to the MobileNav.test.tsx cap). An unbounded count
 * widened the pill enough to overlap the adjacent cell on the 320px 5-item
 * admin layout (v1.3 P3 follow-up). Capping the DISPLAYED text is the fix; the
 * aria-label keeps the true count for assistive tech.
 */
describe("Sidebar flagged-count badge cap (CF-06)", () => {
  it("caps the badge TEXT at '99+' for counts over 99", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} flaggedCount={150} />);
    // Visible pill text capped — FAILS against pre-cap code (rendered "150").
    expect(screen.getByText("99+")).toBeInTheDocument();
    expect(screen.queryByText("150")).toBeNull();
    // aria-label keeps the honest count.
    expect(screen.getByLabelText("150 flagged holdings")).toBeInTheDocument();
  });

  it("renders exactly '99' at the boundary (not capped)", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} flaggedCount={99} />);
    expect(screen.getByText("99")).toBeInTheDocument();
    expect(screen.queryByText("99+")).toBeNull();
  });

  it("renders a small count verbatim", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} flaggedCount={5} />);
    expect(screen.getByText("5")).toBeInTheDocument();
  });
});

/**
 * D-17 (DOMAINONE, founder 2026-10-07): the admin "For-quants leads" entry
 * carries a numeric badge for the leads nobody has processed yet, so the
 * founder sees a new contact message whenever they are in the app. Reuses the
 * flagged-count pill (same classes, same "99+" cap); only the label noun
 * differs. The count is fetched server-side after the admin check; the Sidebar
 * additionally refuses to draw it for a non-admin, so a stray prop can never
 * leak "there are N unprocessed leads" into another role's rail.
 */
describe("Sidebar unprocessed-leads badge (D-17)", () => {
  const leadsLink = () => screen.getByText("For-quants leads").closest("a")!;

  it("an admin with N > 0 unprocessed leads sees N on the For-quants leads entry", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={7} />);
    const badge = within(leadsLink()).getByLabelText("7 unprocessed leads");
    expect(badge).toHaveTextContent("7");
    // Same pill as the flagged-holdings badge: accent fill, 10px, white text.
    expect(badge.className).toContain("bg-accent");
    expect(badge.className).toContain("text-fixed-10");
  });

  it("uses the singular label for exactly one lead", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={1} />);
    expect(within(leadsLink()).getByLabelText("1 unprocessed lead")).toBeInTheDocument();
  });

  it("caps the visible text at 99+ and keeps the true count in the label", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={120} />);
    const badge = within(leadsLink()).getByLabelText("120 unprocessed leads");
    expect(badge).toHaveTextContent("99+");
  });

  it("zero shows no badge", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={0} />);
    expect(within(leadsLink()).queryByLabelText(/unprocessed lead/)).toBeNull();
  });

  it("not applicable (undefined) shows no badge and no marker", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} />);
    expect(within(leadsLink()).queryByLabelText(/unprocessed lead/)).toBeNull();
    expect(within(leadsLink()).queryByText("?")).toBeNull();
  });

  // Round 2 (SFH, conf 7): a failed count read used to be indistinguishable
  // from zero. `null` is the layout's "an admin whose read failed" value.
  it("an admin whose count read failed (null) sees a muted '?' marker with an accessible name", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={null} />);
    const marker = within(leadsLink()).getByLabelText("Unprocessed lead count unavailable");
    expect(marker).toHaveTextContent("?");
    // A muted variant of the pill, NOT the accent one that means "N waiting".
    expect(marker.className).toContain("text-text-muted");
    expect(marker.className).toContain("bg-surface-subtle");
    expect(marker.className).not.toContain("bg-accent");
    // It is not a count: no "N unprocessed leads" name anywhere.
    expect(within(leadsLink()).queryByLabelText(/^\d+ unprocessed lead/)).toBeNull();
  });

  it("the unmeasured marker is drawn for an admin only, never for another role", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={true} unprocessedLeadsCount={null} />,
    );
    expect(screen.queryByText("For-quants leads")).toBeNull();
    expect(screen.queryByLabelText("Unprocessed lead count unavailable")).toBeNull();
  });

  it("zero still draws nothing, not even the marker", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={0} />);
    expect(within(leadsLink()).queryByText("?")).toBeNull();
    expect(screen.queryByLabelText("Unprocessed lead count unavailable")).toBeNull();
  });

  it("a non-admin never sees the badge or the entry, even if handed a count", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={true} unprocessedLeadsCount={9} />,
    );
    expect(screen.queryByText("For-quants leads")).toBeNull();
    expect(screen.queryByLabelText(/unprocessed lead/)).toBeNull();
  });

  it("does not put the badge on any other admin entry", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} unprocessedLeadsCount={4} />);
    expect(screen.getAllByLabelText(/unprocessed lead/)).toHaveLength(1);
  });
});

describe("Sidebar workspace — no role flags (defense-in-depth)", () => {
  it("renders NO workspace items when isAllocator + isManager + isAdmin are all unset", () => {
    // Issue #8 follow-up: the workspace flags are now explicit. A user
    // with no role flags (anonymous in tests, or a profile mid-bootstrap)
    // gets an empty workspace section rather than a default "manager"
    // assumption. The pre-fix `!isAllocator` short-circuit silently
    // surfaced manager links to anyone whose isAllocator was falsy —
    // including unauthenticated and pre-onboarding users.
    render(<Sidebar populatedSlugs={[]} />);
    expect(screen.queryByText("My allocation")).toBeNull();
    expect(screen.queryByText("Strategies")).toBeNull();
    expect(screen.queryByText("Portfolios")).toBeNull();
  });
});

/**
 * Discovery sub-groups — per the Allocator Dashboard design handoff.
 *
 * Discovery lives under a single "DISCOVERY" heading with two
 * sub-group labels inside: "Digital Assets" (crypto SMA / CFD /
 * emerging crypto / crypto decks) and "TradFi" (TradFi decks).
 * This mirrors how allocators already think about strategy sourcing —
 * crypto vs traditional finance — and avoids a flat list that grows
 * unboundedly as new categories land.
 */
describe("Sidebar Discovery sub-groups", () => {
  it("renders a single 'DISCOVERY' heading, not one per group", () => {
    render(<Sidebar isAllocator={true} />);
    expect(screen.getAllByText("DISCOVERY")).toHaveLength(1);
  });

  it("renders 'Digital Assets' and 'TradFi' sub-group labels under Discovery", () => {
    render(<Sidebar isAllocator={true} />);
    expect(screen.getByText("Digital Assets")).toBeInTheDocument();
    expect(screen.getByText("TradFi")).toBeInTheDocument();
  });

  it("places 'Digital Assets' before 'TradFi'", () => {
    render(<Sidebar isAllocator={true} />);
    const digital = screen.getByText("Digital Assets");
    const tradfi = screen.getByText("TradFi");
    expect(
      digital.compareDocumentPosition(tradfi) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("groups 'Crypto SMA' under the 'Digital Assets' sub-group and 'TradFi Decks' under 'TradFi'", () => {
    render(<Sidebar isAllocator={true} />);
    const digital = screen.getByText("Digital Assets");
    const tradfi = screen.getByText("TradFi");
    const cryptoSma = screen.getByText("Crypto SMA");
    const tradfiDecks = screen.getByText("TradFi Decks");
    // Crypto SMA falls between the two sub-group labels.
    expect(
      digital.compareDocumentPosition(cryptoSma) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cryptoSma.compareDocumentPosition(tradfi) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // TradFi Decks comes after the TradFi sub-group label.
    expect(
      tradfi.compareDocumentPosition(tradfiDecks) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("hides the entire Discovery section when no categories are populated", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.queryByText("DISCOVERY")).toBeNull();
    expect(screen.queryByText("Digital Assets")).toBeNull();
    expect(screen.queryByText("TradFi")).toBeNull();
  });

  it("hides a sub-group that becomes empty after populatedSlugs filtering", () => {
    // Only digital-assets slugs are populated — the TradFi sub-group
    // should disappear entirely rather than render an empty header.
    render(
      <Sidebar
        populatedSlugs={["crypto-sma", "cfd"]}
        isAllocator={true}
      />,
    );
    expect(screen.getByText("Digital Assets")).toBeInTheDocument();
    expect(screen.queryByText("TradFi")).toBeNull();
    expect(screen.queryByText("TradFi Decks")).toBeNull();
  });
});

/**
 * Phase 51 NAV-02 / UI-SPEC §Item state contract — the desktop NavItemLink a11y
 * gaps.
 *
 * The module-scope usePathname mock returns "/allocations", so the
 * "My allocation" entry (href "/allocations") is the ACTIVE item in every
 * render below.
 *
 * RED CONTRACT (plan 51-01): today's NavItemLink (Sidebar.tsx L301-334) has NO
 * `aria-current` and NO focus-visible affordance on its <Link>. These two
 * assertions FAIL now; plan 51-03 mirrors MobileNav.tsx's
 * `aria-current={active ? "page" : undefined}` + focus-visible ring (accent on
 * the dark rail) onto NavItemLink, turning them GREEN. The active rule stays
 * `pathname === href || pathname.startsWith(href + "/")` — the SSR-safe
 * pathname-prefix match; no query-param hook / CSR-bailout is introduced.
 */
describe("Sidebar NavItemLink a11y (NAV-02, RED until 51-03)", () => {
  it("marks the ACTIVE nav link with aria-current=page", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    // usePathname() === "/allocations" → My allocation is active.
    const active = screen.getByText("My allocation").closest("a");
    expect(active).toHaveAttribute("aria-current", "page");
  });

  it("gives the nav link a WCAG-AA-contrast focus ring on the LIGHT rail (accent, not white)", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    const link = screen.getByText("My allocation").closest("a");
    expect(link).not.toBeNull();
    const className = link?.getAttribute("class") ?? "";
    // Keyboard-only focus affordance via focus-visible (never bare focus:). The
    // light-rail redesign (founder decision) swapped the navy surface for
    // bg-surface #FFFFFF, so the focus ring MUST now be the ACCENT token #1B6B5A
    // — 6.36:1 on white, clearing the WCAG 1.4.11 / 2.4.11 3:1 non-text-contrast
    // floor with margin. The prior white-on-navy ring would be invisible on the
    // light surface. Pin the focus-visible keyword AND that the ring is
    // accent-not-white so a future refactor can't reintroduce an invisible ring.
    expect(className).toMatch(/focus-visible:/);
    expect(className).toMatch(/ring-accent/);
    expect(className).not.toMatch(/ring-white/);
  });
});

/**
 * T-45-01 (info-disclosure) — the role OR-logic PIN. This block locks the
 * existing-correct behavior so any 51-03 nav-completeness edit that leaks an
 * allocator-only surface to a manager (or vice-versa) turns this red.
 *
 * GREEN NOW (it pins live-correct behavior, NOT a future implementation):
 * Phase 109 made the derivations pure-role — `showsAllocatorWorkspace =
 * isAllocator` / `showsManagerWorkspace = isManager` in buildNavSections
 * (is_admin no longer OR-s in) — so "My allocation" (allocator surface) and
 * "Strategies" (manager surface) gate strictly on their own role
 * flag. The mobile twin (buildPrimaryMobileNav) is already pinned by
 * MobileNav.test.tsx; this is the DESKTOP-render pin for the same security
 * property.
 */
describe("Sidebar role OR-logic pin — T-45-01 (GREEN, must not regress)", () => {
  it("a manager-only user does NOT see the allocator-only 'My allocation' entry", () => {
    render(
      <Sidebar populatedSlugs={[]} isManager={true} isAllocator={false} />,
    );
    // Manager surface present...
    expect(screen.getByText("Strategies")).toBeInTheDocument();
    // Portfolios is a deep-link allocator surface — not in the manager nav.
    expect(screen.queryByText("Portfolios")).toBeNull();
    // ...but the allocator-only workspace entry must NOT leak to a manager.
    expect(screen.queryByText("My allocation")).toBeNull();
  });

  it("an allocator DOES see 'My allocation' and the one Strategies entry, but not Portfolios", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={true} isManager={false} />,
    );
    expect(screen.getByText("My allocation")).toBeInTheDocument();
    // Phase 199 D-01: Strategies is every workspace role's entry, once.
    expect(screen.getAllByText("Strategies")).toHaveLength(1);
    expect(screen.queryByText("Portfolios")).toBeNull();
  });
});

/**
 * UPKP-01 (founder ruling 2026-12-14, Q1 = A and Q2) — the allocator-scoped
 * "Add allocation" nav entry. It is a LINK to `/allocations?add=` (the empty
 * `add` value opens the allocator's own add-allocation flow at step 1 with no
 * deep link; AllocationsTabs strips the param). It replaces the Phase 110
 * CONTRIB-01 client action that opened the manager wizard. These pin:
 *   - allocator-only visibility (role-leak T-110-16 — never for a manager or a
 *     bare is_admin without the allocator role),
 *   - the link (NOT button) affordance and its exact href,
 *   - that it is never the active page, even on /allocations,
 *   - and that the existing href nav items are untouched.
 */
describe("Sidebar 'Add allocation' link entry (UPKP-01)", () => {
  it("renders 'Add allocation' as a link to /allocations?add= in the allocator workspace", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    const link = screen.getByRole("link", { name: "Add allocation" });
    expect(link).toHaveAttribute("href", "/allocations?add=");
    // No button survives from the retired client action.
    expect(screen.queryByRole("button", { name: "Add allocation" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a strategy" })).toBeNull();
    expect(screen.queryByText("Add a strategy")).toBeNull();
  });

  it("never carries aria-current, even on /allocations where 'My allocation' does", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    // usePathname() === "/allocations" (module mock).
    expect(screen.getByRole("link", { name: "Add allocation" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(screen.getByText("My allocation").closest("a")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("has an accessible name equal to its visible text (label in name)", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    const link = screen.getByRole("link", { name: "Add allocation" });
    expect(link).not.toHaveAttribute("aria-label");
    expect(link.textContent?.trim()).toBe("Add allocation");
  });

  it("is ABSENT for a manager-only user (role-leak pin T-110-16)", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={false} isManager={true} />,
    );
    expect(screen.queryByText("Add allocation")).toBeNull();
  });

  it("is ABSENT for a bare is_admin user (ops-overlay, no allocator role)", () => {
    render(<Sidebar populatedSlugs={[]} isAdmin={true} />);
    expect(screen.queryByText("Add allocation")).toBeNull();
  });

  it("is ABSENT for an account with no role flags", () => {
    render(<Sidebar populatedSlugs={[]} />);
    expect(screen.queryByText("Add allocation")).toBeNull();
  });

  it("is PRESENT exactly once for a role='both' user (isAllocator && isManager)", () => {
    render(
      <Sidebar populatedSlugs={[]} isAllocator={true} isManager={true} />,
    );
    expect(screen.getAllByText("Add allocation")).toHaveLength(1);
  });

  it("does NOT break the href items — 'My allocation' is still a link", () => {
    render(<Sidebar populatedSlugs={[]} isAllocator={true} />);
    expect(screen.getByText("My allocation").closest("a")).toHaveAttribute(
      "href",
      "/allocations",
    );
  });
});

/**
 * Phase 170.1.1 D-02 — the placeholder /referral page is gone, so the ACCOUNT
 * group must not link to it. A dead nav link to a 404 is the failure this pins.
 */
describe("Sidebar ACCOUNT group — Profile only (Phase 170.1.1 D-02)", () => {
  it.each([
    ["allocator", { isAllocator: true }],
    ["manager", { isManager: true }],
    ["admin", { isAdmin: true }],
    ["no roles", {}],
  ])("lists Profile as the only ACCOUNT link for %s", (_name, flags) => {
    render(<Sidebar populatedSlugs={[]} {...flags} />);
    const account = screen.getByText("ACCOUNT").parentElement as HTMLElement;
    const hrefs = within(account)
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/profile"]);
    expect(document.querySelector('a[href="/referral"]')).toBeNull();
    expect(screen.queryByText("Referral")).toBeNull();
  });
});
