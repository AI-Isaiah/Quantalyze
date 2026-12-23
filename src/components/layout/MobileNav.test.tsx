import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, within, fireEvent } from "@testing-library/react";
import { termDefinition } from "@/lib/glossary";
import { buildPrimaryMobileNav } from "./Sidebar";
import { MobileNav } from "./MobileNav";

/**
 * Phase 45 Plan 01 (NAV-01) — role-aware mobile bottom nav.
 *
 * The bottom nav is single-sourced from `buildPrimaryMobileNav` in Sidebar.tsx
 * (DRY / project Rule 6) so the desktop Sidebar and the mobile bottom nav never
 * drift. These tests pin:
 *   - the pure-role derivation (Phase 109: showsAllocatorWorkspace =
 *     p.isAllocator, showsManagerWorkspace = p.isManager — is_admin no longer
 *     OR-s in; it is an ops-overlay, and staff hold role='both') so an
 *     allocator never gets manager-only destinations and vice-versa, and a
 *     bare is_admin fixture surfaces only Profile (T-45-01
 *     information-disclosure mitigation in the plan threat register);
 *   - the SC#1 allocator head — My allocation / Risk / Scenario with DISTINCT
 *     hrefs (there is no /bridge route, verified in 45-RESEARCH Pitfall 1;
 *     the third item deep-links the Scenario tab `/allocations?tab=scenario`, where the
 *     composer's "Review replacements" card → BridgeDrawer lives — see buildPrimaryMobileNav
 *     in Sidebar.tsx). Phase 201 D-07: that item is named "Scenario", the tab it opens.
 *     "Bridge" is a different feature, so no mobile nav item carries that name;
 *   - role "both" lighting the allocator set (NOT the pre-fix !isAllocator
 *     short-circuit);
 *   - the <=5 cap;
 *   - the flagged-holdings badge wiring.
 *
 * They exist so the new role branches are covered (45-RESEARCH Pitfall 5 — the
 * coverage ratchet's branches floor is 72 and must hold un-lowered).
 */

const pathnameMock = vi.fn(() => "/allocations");
const searchMock = vi.fn(() => "");
vi.mock("next/navigation", () => ({
  usePathname: () => pathnameMock(),
  useSearchParams: () => new URLSearchParams(searchMock()),
}));

describe("buildPrimaryMobileNav — role branches (NAV-01)", () => {
  it("allocator-only: heads with My allocation, Risk, Scenario (distinct hrefs), <=5", () => {
    const items = buildPrimaryMobileNav({ isAllocator: true });
    const hrefs = items.map((i) => i.href);
    expect(items.length).toBeLessThanOrEqual(5);
    // SC#1 trio present.
    expect(hrefs).toContain("/allocations");
    expect(hrefs).toContain("/allocations?tab=risk");
    expect(hrefs).toContain("/allocations?tab=scenario");
    // The SC#1 trio leads the list (My allocation, Risk, Scenario in order).
    expect(hrefs.slice(0, 3)).toEqual([
      "/allocations",
      "/allocations?tab=risk",
      "/allocations?tab=scenario",
    ]);
    // Every href distinct — no two items resolve to the identical URL.
    expect(new Set(hrefs).size).toBe(hrefs.length);
    // Labels match the buildNavSections copy verbatim.
    const labels = items.map((i) => i.label);
    expect(labels).toContain("My allocation");
    expect(labels).toContain("Risk");
    expect(labels).toContain("Scenario");
    // D-07: Bridge is a different feature; no mobile nav item is named for it.
    expect(labels).not.toContain("Bridge");
    // Profile is always present (ACCOUNT).
    expect(labels).toContain("Profile");
    // Allocator must NOT get manager-only destinations.
    expect(hrefs).not.toContain("/strategies");
    expect(hrefs).not.toContain("/portfolios");
    // Every item carries the NavItem shape: UPKP-01 retired the client-action
    // item, so every cell is a link and carries a string `href`.
    for (const item of items) {
      expect(typeof item.label).toBe("string");
      expect(typeof item.icon).toBe("function");
      expect(typeof item.href).toBe("string");
    }
  });

  it("manager-only: Strategies + Profile; NO Portfolios; no allocator items; <=5", () => {
    // Phase 109 review correction: Portfolios is an allocator deep-link surface
    // (14 allocator owners / 0 manager owners in prod), not a manager one — it
    // is in NO primary nav. Managers get Strategies only.
    const items = buildPrimaryMobileNav({ isManager: true });
    const hrefs = items.map((i) => i.href);
    expect(items.length).toBeLessThanOrEqual(5);
    expect(hrefs).toContain("/strategies");
    expect(hrefs).not.toContain("/portfolios");
    expect(hrefs).toContain("/profile");
    // No allocator destinations leak into a manager's bottom nav.
    expect(hrefs).not.toContain("/allocations");
    expect(hrefs).not.toContain("/allocations?tab=risk");
    expect(hrefs).not.toContain("/allocations?tab=scenario");
  });

  it("bare is_admin: only Profile — is_admin is an ops-overlay, not a workspace persona (Phase 109)", () => {
    // ROLE-03: is_admin no longer OR-s into the workspace flags. An admin with
    // no allocator/manager role surfaces NO workspace destinations in the
    // bottom nav — only the always-present Profile item. Staff retain the
    // workspaces via role='both' (asserted in the role='both' case below).
    // Re-introducing `|| p.isAdmin` would relight the allocator set and fail this.
    const items = buildPrimaryMobileNav({ isAdmin: true });
    expect(items.map((i) => i.href)).toEqual(["/profile"]);
  });

  it('role "both" (isAllocator && isManager): EXACT <=5 set — allocator head lit, Portfolios trimmed to the drawer (ROLE-05)', () => {
    const items = buildPrimaryMobileNav({ isAllocator: true, isManager: true });
    const hrefs = items.map((i) => i.href);
    // The allocator head lights (NOT the pre-fix !isAllocator short-circuit),
    // via pure role. Pin the EXACT set + ORDER so a reorder of the priority
    // array can't silently change which destination is dropped at the <=5 cap
    // (WR-02): budget = CAP(5) - 1 reserved for Profile = 4 → [My allocation,
    // Risk, Scenario, Strategies] then Profile; Portfolios + Discovery overflow
    // to the hamburger drawer (the full nav) by design.
    expect(hrefs).toEqual([
      "/allocations",
      "/allocations?tab=risk",
      "/allocations?tab=scenario",
      "/strategies",
      "/profile",
    ]);
    // Discovery is INTENTIONALLY absent from the bottom nav (reachable via the
    // drawer) — assert the drop so it stays deliberate. Portfolios is absent
    // everywhere (allocator deep-link surface, not in any nav — Phase 109
    // review correction).
    expect(hrefs).not.toContain("/portfolios");
    expect(hrefs).not.toContain("/discovery");
    // Distinct hrefs even when both families are present.
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("no roles: only the always-present Profile item", () => {
    const items = buildPrimaryMobileNav({});
    expect(items.map((i) => i.href)).toEqual(["/profile"]);
  });

  /**
   * UPKP-01 (founder ruling 2026-12-14) — the allocator "Add allocation" link is
   * the LEADING discretionary filler, so it survives the single filler slot the
   * <=5 cap grants a pure allocator (the SC#1 primary trio still leads). It links
   * to `/allocations?add=` (an empty `add` opens the add-allocation flow at step
   * 1) and never surfaces for a non-allocator (role-leak T-110-16).
   */
  it("pure allocator: surfaces the 'Add allocation' link filler, trio still leads", () => {
    const items = buildPrimaryMobileNav({ isAllocator: true });
    const addItem = items.find((i) => i.label === "Add allocation");
    expect(addItem).toBeDefined();
    expect(addItem?.href).toBe("/allocations?add=");
    // The SC#1 trio still leads — the link is a filler, not a primary — and
    // Profile survives the <=5 cap behind it.
    expect(items.map((i) => i.label)).toEqual([
      "My allocation",
      "Risk",
      "Scenario",
      "Add allocation",
      "Profile",
    ]);
  });

  it("manager-only: does NOT surface 'Add allocation'", () => {
    const items = buildPrimaryMobileNav({ isManager: true });
    expect(items.find((i) => i.label === "Add allocation")).toBeUndefined();
  });

  it("bare is_admin: does NOT surface 'Add allocation'", () => {
    const items = buildPrimaryMobileNav({ isAdmin: true });
    expect(items.find((i) => i.label === "Add allocation")).toBeUndefined();
  });

  it("My allocation carries the flaggedCount badge when > 0", () => {
    const withBadge = buildPrimaryMobileNav({ isAllocator: true, flaggedCount: 3 });
    const myAlloc = withBadge.find((i) => i.href === "/allocations");
    expect(myAlloc?.badge).toBe(3);

    const noBadge = buildPrimaryMobileNav({ isAllocator: true, flaggedCount: 0 });
    const myAlloc0 = noBadge.find((i) => i.href === "/allocations");
    // 0 must not render a badge (the cell only shows it when > 0).
    expect(myAlloc0?.badge ?? 0).toBe(0);
  });
});

describe("MobileNav — role-aware rendering (NAV-01 / SC#4)", () => {
  it("renders the allocator trio as labeled, reachable links", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    const links = within(nav).getAllByRole("link");
    const hrefs = links.map((l) => l.getAttribute("href"));
    expect(hrefs).toContain("/allocations");
    expect(hrefs).toContain("/allocations?tab=risk");
    expect(hrefs).toContain("/allocations?tab=scenario");
    expect(within(nav).getByText("My allocation")).toBeInTheDocument();
    expect(within(nav).getByText("Scenario")).toBeInTheDocument();
    expect(within(nav).getByText("Risk")).toBeInTheDocument();
  });

  it("renders 'Add allocation' as a link to /allocations?add= that is never the active page (UPKP-01)", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    const link = within(nav).getByRole("link", { name: "Add allocation" });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/allocations?add=");
    // Never active, even on /allocations where My allocation is.
    expect(link).not.toHaveAttribute("aria-current");
    expect(within(nav).getByText("My allocation").closest("a")).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Label in name (WCAG 2.5.3): no aria-label diverges from the visible text.
    expect(link).not.toHaveAttribute("aria-label");
    expect(within(nav).queryByRole("button")).toBeNull();
  });

  it("does NOT render a hardcoded TABS list — manager sees only their set", () => {
    pathnameMock.mockReturnValue("/strategies");
    render(<MobileNav isManager />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    expect(within(nav).getByText("Strategies")).toBeInTheDocument();
    // Portfolios is an allocator deep-link surface — not in the manager nav
    // (Phase 109 review correction).
    expect(within(nav).queryByText("Portfolios")).toBeNull();
    // The old role-blind stub surfaced Discovery to everyone — it must be gone
    // for a manager (Discovery is the allocator's browse surface).
    expect(within(nav).queryByText("My allocation")).toBeNull();
  });

  it("on the Scenario tab marks Scenario and no longer My allocation", () => {
    pathnameMock.mockReturnValue("/allocations");
    searchMock.mockReturnValue("tab=scenario");
    render(<MobileNav isAllocator />);
    searchMock.mockReturnValue("");
    const current = screen.getAllByRole("link").filter((a) => a.hasAttribute("aria-current"));
    expect(current.map((a) => a.textContent)).toEqual(["Scenario"]);
  });

  it("marks the active item with aria-current=page (pathname-prefix match)", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    const myAlloc = within(nav).getByText("My allocation").closest("a");
    expect(myAlloc).toHaveAttribute("aria-current", "page");
    // The inactive branch (aria-current={active ? "page" : undefined}): the
    // Risk and Scenario cells keep the query string in their hrefs, which the
    // stripped pathname `/allocations` never contains, so they must NOT be
    // marked active even though they live under /allocations* (pins the
    // documented query-stripping tradeoff so a regression that lit every cell
    // — or the wrong cell — on a non-matching pathname fails here).
    const risk = within(nav).getByText("Risk").closest("a");
    const scenario = within(nav).getByText("Scenario").closest("a");
    const profile = within(nav).getByText("Profile").closest("a");
    expect(risk).not.toHaveAttribute("aria-current");
    expect(scenario).not.toHaveAttribute("aria-current");
    expect(profile).not.toHaveAttribute("aria-current");
  });

  it("gives every bottom-nav target a >=44px min height (WCAG 2.5.8)", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    for (const link of within(nav).getAllByRole("link")) {
      expect(link.className).toContain("min-h-[44px]");
    }
  });

  /**
   * Phase 164.6.6.3.1 / D-08 — a bottom-nav label wraps WHOLE instead of being
   * clipped by its neighbours. jsdom has no layout, so these pin the class
   * contract that produces the layout; the 320px look is a human check.
   */
  const tokens = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

  function navCells(): HTMLElement[] {
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    return within(nav).getAllByRole("link");
  }

  it("D-08: every bottom-nav cell can shrink, the 'Add allocation' cell included", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const cells = navCells();
    expect(cells.every((c) => c.tagName === "A")).toBe(true);
    expect(cells.some((c) => c.textContent === "Add allocation")).toBe(true);
    for (const cell of cells) {
      const t = tokens(cell);
      expect(t, `${cell.textContent} cannot shrink`).toContain("min-w-0");
      expect(t).toContain("flex-1");
      expect(t).toContain("min-h-[44px]");
    }
  });

  it("D-08: the bar is never shorter than main's 64px reservation (COPY-03)", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    // `main` reserves 64px (pb-16) for this bar. A one-line nav measured 51.5px, so a sticky bar
    // above it floated 12.5px clear of it. `min-h-16` (not a fixed height) so a third wrapped
    // label line grows the bar instead of clipping. jsdom has no layout: the measured claim is the
    // COPY-03 arm in e2e/layout-narrow.spec.ts.
    expect(tokens(nav)).toContain("min-h-16");
    expect(tokens(nav)).toContain("flex");
    expect(tokens(nav).filter((t) => /^h-\d+$/.test(t))).toEqual([]);
    // The cells' row fills the bar, so each cell stretches to the full height.
    expect(tokens(nav.firstElementChild as Element)).toContain("flex-1");
  });

  it("D-08: the label wraps whole and centred", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const label = screen.getByText("My allocation");
    const t = tokens(label);
    expect(t).toContain("text-center");
    // 1.25 line height keeps two 10px lines inside the 64px bar reservation.
    expect(t).toContain("leading-tight");
  });

  it("D-08: nothing clips a label", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    const clipping = (tok: string) =>
      ["truncate", "overflow-hidden", "text-ellipsis"].includes(tok) ||
      tok.startsWith("line-clamp");
    for (const cell of navCells()) {
      expect(tokens(cell).filter(clipping), `${cell.textContent} clips`).toEqual([]);
    }
    for (const label of within(nav).getAllByText(/^(My allocation|Risk|Scenario|Add allocation|Profile)$/)) {
      expect(tokens(label).filter(clipping), `${label.textContent} label clips`).toEqual([]);
    }
  });

  it("renders the My allocation flagged badge when flaggedCount > 0", () => {
    pathnameMock.mockReturnValue("/allocations");
    render(<MobileNav isAllocator flaggedCount={2} />);
    expect(screen.getByLabelText("2 flagged holdings")).toBeInTheDocument();
  });

  it("caps the badge TEXT at '99+' for counts over 99 (CF-06 — pill can't overflow its cell)", () => {
    // v1.3 P3 follow-up: an unbounded count widened the pill enough to overlap
    // the adjacent cell on a 320px 5-item admin layout. The DISPLAYED text is
    // now capped at three glyphs; the aria-label keeps the TRUE count for AT.
    pathnameMock.mockReturnValue("/allocations");
    const { rerender } = render(<MobileNav isAllocator flaggedCount={150} />);
    let nav = screen.getByRole("navigation", { name: "Primary mobile" });
    // Visible pill text is capped — this FAILS against the pre-cap code (rendered "150").
    expect(within(nav).getByText("99+")).toBeInTheDocument();
    expect(within(nav).queryByText("150")).toBeNull();
    // The aria-label still names the honest count for assistive tech.
    expect(within(nav).getByLabelText("150 flagged holdings")).toBeInTheDocument();

    // Boundary: exactly 99 is NOT capped.
    rerender(<MobileNav isAllocator flaggedCount={99} />);
    nav = screen.getByRole("navigation", { name: "Primary mobile" });
    expect(within(nav).getByText("99")).toBeInTheDocument();
    expect(within(nav).queryByText("99+")).toBeNull();

    // Small counts render verbatim.
    rerender(<MobileNav isAllocator flaggedCount={5} />);
    nav = screen.getByRole("navigation", { name: "Primary mobile" });
    expect(within(nav).getByText("5")).toBeInTheDocument();
  });

  it("applies inert to the nav when the drawer is open (NAV-03 background containment)", () => {
    pathnameMock.mockReturnValue("/allocations");
    // inert={true}: the bottom nav (a sibling of the inert <main>) is removed
    // from the tab order + AT tree behind the open-drawer backdrop.
    const { rerender } = render(<MobileNav isAllocator inert />);
    let nav = screen.getByRole("navigation", { name: "Primary mobile" });
    expect(nav).toHaveAttribute("inert");
    // inert={false}: normal interactive bottom nav when the drawer is closed.
    rerender(<MobileNav isAllocator inert={false} />);
    nav = screen.getByRole("navigation", { name: "Primary mobile" });
    expect(nav).not.toHaveAttribute("inert");
  });
});

// Phase 201 plan 34 (F-04, F-08, U-27): the bottom nav's "Scenario" link is a control, so the
// registry term is explained by Form B: a Tooltip around the existing link with the `scenario`
// definition, never a nested Form A span (a second tab stop inside one link). The arms fail when
// the Tooltip goes (no bubble), when the visible label changes, when a focusable or Term child
// appears in the link, and when another nav item picks up a bubble.
describe("MobileNav: the Scenario link explains scenario (Form B)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pathnameMock.mockReturnValue("/allocations");
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  function scenarioLink(): HTMLElement {
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    return within(nav).getByRole("link", { name: "Scenario" });
  }

  it("focusing the Scenario link shows the registry definition after 150 ms and the link describes itself by it", () => {
    render(<MobileNav isAllocator />);
    const link = scenarioLink();
    expect(link).toHaveAttribute("href", "/allocations?tab=scenario");
    fireEvent.focus(link);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(150);
    });
    const bubble = screen.getByRole("tooltip");
    expect(bubble.textContent).toBe(termDefinition("scenario"));
    expect(link).toHaveAttribute("aria-describedby", bubble.id);
  });

  it("the label text is still exactly Scenario and the link stays one control (no Form A span, no focusable child)", () => {
    render(<MobileNav isAllocator />);
    const link = scenarioLink();
    expect(link.textContent).toBe("Scenario");
    expect(link.querySelector("[tabindex], a, button, [data-term]")).toBeNull();
    expect(document.querySelectorAll("[data-term]")).toHaveLength(0);
  });

  it("the cell still fills its share of the bar through the Tooltip wrapper", () => {
    render(<MobileNav isAllocator />);
    const link = scenarioLink();
    const t = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
    const inner = link.parentElement;
    const wrapper = inner?.parentElement ?? null;
    // The wrapper is the flex item of the bar: it carries the share, and can shrink.
    expect(t(wrapper)).toEqual(expect.arrayContaining(["flex", "min-w-0", "flex-1"]));
    // The wrapper spans add no role, aria attribute or tab stop of their own.
    for (const span of [inner, wrapper]) {
      expect(span?.getAttribute("role")).toBeNull();
      expect(span?.hasAttribute("tabindex")).toBe(false);
      expect(span?.getAttributeNames().filter((n) => n.startsWith("aria-"))).toEqual([]);
    }
  });

  it("no other nav item carries a definition", () => {
    render(<MobileNav isAllocator />);
    const nav = screen.getByRole("navigation", { name: "Primary mobile" });
    for (const link of within(nav).getAllByRole("link")) {
      if (link === scenarioLink()) continue;
      fireEvent.focus(link);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(screen.queryByRole("tooltip")).toBeNull();
    }
  });
});
