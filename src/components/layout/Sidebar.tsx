"use client";

import { useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DISCOVERY_CATEGORIES } from "@/lib/constants";
import type { TermKey } from "@/lib/glossary";

export type IconComponent = ({ className }: { className?: string }) => React.JSX.Element;

interface NavItemBase {
  label: string;
  icon: IconComponent;
  /** Phase 09.1 Plan 11 / R5 — optional badge rendered next to the label.
   *  `null` (D-17 round 2) = the count could not be measured: draws a muted
   *  "?" pill labelled `badgeUnmeasuredLabel`, never a number or a zero. */
  badge?: number | null;
  /** Accessible name for the muted "?" pill drawn when `badge` is `null`. */
  badgeUnmeasuredLabel?: string;
  /** Accessible name for the badge. Defaults to the flagged-holdings wording,
   *  which is what the "My Allocation" badge has always said. */
  badgeLabel?: (count: number) => string;
  /** Phase 201 plan 34 (F-04, F-08, U-27): the glossary term this label is. The item is a
   *  control, so a surface that honours `term` explains it with Form B (a Tooltip around the
   *  control), never a nested `Term`. Typed `TermKey`, so an unregistered key is a type error. */
  term?: TermKey;
}
/** A nav item: an href-based <Link>. Every entry is a link; UPKP-01 retired the
 *  one client-action item, so there is no second item type. */
export interface NavItem extends NavItemBase {
  href: string;
}
interface NavSubGroup { label: string; items: NavItem[] }
/** `icon` is the single section-level glyph. Light-rail redesign: Discovery
 *  carries ONE search icon on its heading instead of repeating the magnifier on
 *  every category row (one icon per SECTION, not per item). */
interface NavSection { heading: string; items: NavItem[]; subGroups?: NavSubGroup[]; icon?: IconComponent }

/**
 * Phase 66 CF-06 — cap the flagged-count badge's DISPLAYED text at "99+".
 *
 * The badge is a fixed-min-width pill next to "My Allocation" on both the
 * desktop rail (NavItemLink) and the mobile bottom nav (MobileNav). An
 * unbounded count (>99) widens the pill enough to overlap the adjacent cell on
 * a 320px 5-item admin layout (v1.3 P3 follow-up). Capping the visible text is
 * the fix — the pill can never grow past three glyphs. Shared by both surfaces
 * (MobileNav imports it) so the two navs can never drift. Display-only: the
 * aria-label keeps the TRUE count for assistive tech.
 */
export function formatBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

function unprocessedLeadsLabel(count: number): string {
  return `${count} unprocessed lead${count === 1 ? "" : "s"}`;
}

const UNPROCESSED_LEADS_UNMEASURED_LABEL = "Unprocessed lead count unavailable";

function buildNavSections(
  populatedSlugs?: string[],
  isAdmin?: boolean,
  isAllocator?: boolean,
  flaggedCount?: number,
  isManager?: boolean,
  unprocessedLeadsCount?: number | null,
): NavSection[] {
  // Phase 109 (ROLE-01/02/03): `profiles.role` is the SOLE persona predicate;
  // `is_admin` is an ops-overlay that gates ONLY the Admin section below —
  // never a workspace. Staff hold role='both' (backfilled atomically in the
  // same PR, migration 20260716120000), so an admin still lights BOTH
  // workspaces via role, not via an `|| isAdmin` OR-in. Dropping that OR-in
  // without the backfill would self-lock staff out of the allocator workspace
  // (threat T-109-06) — hence the two changes are inseparable.
  //   - Allocators see the allocator workspace + the Discovery rail (their
  //     strategy-shopping surface).
  //   - Managers see the manager workspace; Discovery is HIDDEN (it is the
  //     allocator's browse-investable-strategies surface, not the manager's).
  //   - role='both' lights both workspaces (isAllocator && isManager both true).
  const showsAllocatorWorkspace = isAllocator;
  const showsManagerWorkspace = isManager;
  const showsDiscovery = isAllocator;

  // Bucket categories by `group` preserving first-seen order so the
  // Discovery section renders as stable sub-groups (Digital Assets → TradFi).
  // Build the groups even when Discovery will be hidden so the data path
  // stays simple; we gate the section emission below.
  const categories = populatedSlugs
    ? DISCOVERY_CATEGORIES.filter((cat) => populatedSlugs.includes(cat.slug))
    : DISCOVERY_CATEGORIES;
  const discoveryGroups: NavSubGroup[] = [];
  for (const cat of categories) {
    let bucket = discoveryGroups.find((g) => g.label === cat.group);
    if (!bucket) {
      bucket = { label: cat.group, items: [] };
      discoveryGroups.push(bucket);
    }
    bucket.items.push({
      label: cat.name,
      href: `/discovery/${cat.slug}`,
      icon: SearchIcon,
    });
  }
  const workspaceItems: NavItem[] = [];
  if (showsAllocatorWorkspace) {
    workspaceItems.push({
      label: "My allocation",
      href: "/allocations",
      icon: PortfolioIcon,
      badge: flaggedCount,
    });
    // Phase 51 NAV-01 — surface the genuine allocator orphans that had no nav
    // entry (direct-link only today): /compare and /recommendations are
    // allocator-owned dashboard surfaces. (Decks was removed,
    // Phase 195 D-04 and Phase 315, so it has no entry either.) They live INSIDE the
    // showsAllocatorWorkspace branch so they never leak to a manager (T-45-01 /
    // T-51-02 info-disclosure). The role OR-logic derivations above are
    // byte-unchanged. /recommendations is now a top-level nav item per the
    // 51-REVIEW user override (2026-06-28): it was previously left OUT per a
    // 2026-05-20 decision (treated as mandate-CTA-reachable only), but the user
    // chose to surface it directly so the allocator's daily match output is not a
    // dead-end reachable only via a deep CTA. The legacy scenarios and preferences
    // slugs are redirect-stubs (NOT orphans) and /security is public marketing —
    // none get nav entries here. (NB: this comment intentionally avoids the
    // literal retired-route slug the FLOW-03 phase-32 frozen-spine guard
    // substring-matches on Sidebar.tsx.)
    workspaceItems.push(
      { label: "Recommendations", href: "/recommendations", icon: RecommendIcon },
      { label: "Compare", href: "/compare", icon: CompareIcon },
    );
    // Phase 199 LEAN-01 / D-01 — the ONE Strategies entry. Phase 149 gave the
    // allocator a separate "My Strategies" entry for the read half of the
    // workspace; Phase 199 folded that page into /strategies, so the allocator
    // now points at the one list too. It sits directly ABOVE "Add allocation" so
    // read-your-strategies reads beside the add link. The manager branch below
    // pushes the same entry only when this workspace is not shown, so a
    // role='both' account sees exactly one.
    workspaceItems.push({
      label: "Strategies",
      href: "/strategies",
      icon: BarChartIcon,
    });
    // UPKP-01 (founder ruling 2026-12-14, Q1 = A and Q2) — the allocator adds an
    // allocation. A LINK to /allocations?add=, not an action: an empty `add` value
    // opens the allocator's own add-allocation flow at step 1 with no deep link
    // and nothing written, and AllocationsTabs strips the param. It lives INSIDE
    // showsAllocatorWorkspace so it never leaks to a manager (T-110-16
    // info-disclosure). It never reads as the active page: `activeNavHref` matches
    // a query only for a tab.
    workspaceItems.push({
      label: "Add allocation",
      href: "/allocations?add=",
      icon: PlusIcon,
    });
  }
  // FLOW-03 (Phase 32): the standalone "Strategy Sandbox" nav item (which
  // pointed at the now-retired Sandbox route) is removed. The example-universe
  // Sandbox was absorbed into the unified composer (Phase 29), and the legacy
  // route now 307-redirects to /allocations?tab=scenario. A separate nav entry
  // would loop the allocator back into the composer they already reach via
  // "My Allocation" — so the allocator now has ONE discoverable entry point
  // (/allocations, above). The phase-32 frozen-spine guard pins this: no
  // Sandbox-route reference may reappear in this file.
  if (showsManagerWorkspace && !showsAllocatorWorkspace) {
    // Phase 109 review correction: the retired portfolio surface was NOT a
    // manager surface — it was an allocator feature (14 allocator owners / 0
    // manager owners in prod). It was mis-placed here and mis-classified as
    // sell-side in ROLE-02. Managers get only Strategies. That surface was
    // never a primary nav item (v0.4.0 pivot) and is now gone (Phase 195 D-01),
    // so it is absent from every workspace.
    // Phase 199 D-01: skipped when the allocator branch above already pushed
    // the one Strategies entry (role='both'), so no role sees two.
    workspaceItems.push(
      { label: "Strategies", href: "/strategies", icon: BarChartIcon },
    );
  }

  return [
    {
      heading: "MY WORKSPACE",
      items: workspaceItems,
    },
    ...(showsDiscovery && discoveryGroups.length > 0
      ? [{
          heading: "DISCOVERY",
          // Discovery renders via `subGroups`; keep `items` empty so
          // consumers that only inspect `items` still render the
          // heading without duplicating links.
          items: [],
          subGroups: discoveryGroups,
          // Light-rail: the ONE search glyph lives on the section heading —
          // the category rows below drop their (identical) per-item magnifier
          // and indent under a hairline instead.
          icon: SearchIcon,
        }]
      : []),
    ...(isAdmin
      ? [{
          heading: "ADMIN",
          items: [
            { label: "Dashboard", href: "/admin", icon: BarChartIcon },
            { label: "Users", href: "/admin/users", icon: UserIcon },
            { label: "Deletion requests", href: "/admin/deletion-requests", icon: ShieldIcon },
            { label: "Match queue", href: "/admin/match", icon: MatchIcon },
            {
              label: "For-quants leads",
              href: "/admin/for-quants-leads",
              icon: MailIcon,
              // D-17: the unread badge. Same pill as the flagged-holdings one.
              badge: unprocessedLeadsCount,
              badgeLabel: unprocessedLeadsLabel,
              badgeUnmeasuredLabel: UNPROCESSED_LEADS_UNMEASURED_LABEL,
            },
          ],
          // Phase 312 (S14): these pages existed with no entry anywhere, so they were
          // reachable only by typing the address.
          subGroups: [
            {
              label: "Operations",
              items: [
                { label: "Compute jobs", href: "/admin/compute-jobs", icon: BarChartIcon },
                { label: "CSV submissions", href: "/admin/csv-status", icon: BarChartIcon },
                { label: "Intro requests", href: "/admin/intros", icon: MailIcon },
                { label: "Usage analytics", href: "/admin/usage", icon: BarChartIcon },
                { label: "Match engine eval", href: "/admin/match/eval", icon: MatchIcon },
                { label: "Partner ROI simulator", href: "/admin/partner-roi", icon: BarChartIcon },
                { label: "Partner pilot import", href: "/admin/partner-import", icon: PlusIcon },
              ],
            },
          ],
        }]
      : []),
    {
      heading: "ACCOUNT",
      items: [
        { label: "Profile", href: "/profile", icon: UserIcon },
      ],
    },
  ];
}

/**
 * Phase 45 Plan 01 (NAV-01) — the SINGLE source for the mobile bottom nav's
 * role-aware primary item set. Co-located here (Option A per D-NAV01) so it
 * reuses the SAME icon components, labels, and role OR-logic constants that
 * `buildNavSections` above uses — the two navs therefore never drift (DRY /
 * project Rule 6). `MobileNav` imports this; there is NO second hardcoded list.
 *
 * Why not derive directly from `buildNavSections`? Two of the three SC#1
 * allocator destinations (Risk, Scenario) are NOT routes in `buildNavSections`:
 * there is no `/bridge` route (verified 45-RESEARCH Pitfall 1), so we represent
 * them as tab deep-links with DISTINCT hrefs:
 *   - My Allocation → `/allocations`
 *   - Risk         → `/allocations?tab=risk`
 *   - Scenario     → `/allocations?tab=scenario` (Phase 201 D-07: named for the tab it opens)
 * No two items resolve to the identical URL, satisfying SC#1's "labeled,
 * reachable entries with distinct hrefs".
 *
 * Scenario lands on the Scenario tab because that is where the live replacement flow
 * actually is: the ScenarioComposer renders the "Review replacements" card → BridgeDrawer
 * (the per-holding cross-strategy browse). The earlier `/allocations?tab=risk#bridge`
 * target was wrong — the Risk tab has no bridge surface and `BridgeWidget` is
 * mounted nowhere, so the `#bridge` hash anchored nothing (product decision
 * 2026-06-27; the new tab=scenario href is naturally distinct from Risk's).
 *
 * The list is capped at <=5 (the hamburger drawer remains the full nav). Role
 * gating mirrors the SAME `showsAllocatorWorkspace`/`showsManagerWorkspace`
 * OR-logic so an allocator never surfaces a manager/admin-only destination and
 * role "both" lights the allocator set (T-45-01 info-disclosure mitigation).
 */
export function buildPrimaryMobileNav(p: {
  isAllocator?: boolean;
  isManager?: boolean;
  isAdmin?: boolean;
  flaggedCount?: number;
}): NavItem[] {
  // Mirror buildNavSections' role derivation EXACTLY (Phase 109: pure role,
  // no `|| isAdmin` OR-in) so the two navs share one source of truth. is_admin
  // is an ops-overlay, not a workspace persona; staff hold role='both' (which
  // sets both p.isAllocator and p.isManager), so "both" lights the allocator
  // set via role. An admin with no allocator/manager role sees only Profile.
  const showsAllocatorWorkspace = p.isAllocator;
  const showsManagerWorkspace = p.isManager;

  // Profile is ACCOUNT — always present (mirrors buildNavSections' trailing
  // Profile item). Held aside so it survives the <=5 cap even when both the
  // allocator and manager families are active (admin), where the discretionary
  // filler items are what get trimmed instead.
  const profile: NavItem = { label: "Profile", href: "/profile", icon: UserIcon };

  const primary: NavItem[] = [];
  const fillers: NavItem[] = [];
  if (showsAllocatorWorkspace) {
    // SC#1 trio leads the allocator set, in order, with distinct hrefs.
    primary.push(
      { label: "My allocation", href: "/allocations", icon: PortfolioIcon, badge: p.flaggedCount },
      { label: "Risk", href: "/allocations?tab=risk", icon: ShieldIcon },
      { label: "Scenario", term: "scenario", href: "/allocations?tab=scenario", icon: BridgeIcon },
    );
    // UPKP-01 (founder ruling 2026-12-14) — the allocator "Add allocation" link as
    // the LEADING discretionary filler. The SC#1 primary trio still leads (fillers
    // only fill the budget AFTER primaries); placing it ahead of Discovery lets
    // it survive the single filler slot a pure allocator's <=5 cap grants
    // (Discovery overflows to the hamburger drawer, where the full nav —
    // buildNavSections — still carries it). It links to /allocations?add=; an
    // empty `add` opens the add-allocation flow with no deep link and
    // AllocationsTabs strips the param. Never emitted outside this allocator
    // branch → T-110-16 role-leak pin.
    fillers.push({ label: "Add allocation", href: "/allocations?add=", icon: PlusIcon });
    // Discovery is a discretionary filler (allocator browse surface) — trimmed
    // first when the cap binds (admin keeps the SC trio + a manager destination).
    // Href is the canonical landing slug `/discovery/crypto-sma` (the same target
    // the /discovery layout redirect uses): bare `/discovery` has no page.tsx
    // (only layout.tsx + [slug]/), so it 404s — a regression from the prior
    // hardcoded TABS value this helper replaced.
    fillers.push({ label: "Discovery", href: "/discovery/crypto-sma", icon: SearchIcon });
  }
  if (showsManagerWorkspace) {
    // Phase 109 review correction: Portfolios is an allocator (deep-link)
    // surface, not a manager one — see buildNavSections above. Managers get
    // only Strategies in the mobile primary nav.
    primary.push(
      { label: "Strategies", href: "/strategies", icon: BarChartIcon },
    );
  }

  // Reserve one slot for Profile so it is never trimmed; fill the remaining
  // budget with primary destinations first, then discretionary fillers. Cap is
  // <=5 per CONTEXT (the hamburger drawer remains the full nav).
  const CAP = 5;
  const budget = CAP - 1; // one slot reserved for the always-present Profile
  const items = [...primary, ...fillers].slice(0, budget);
  items.push(profile);
  return items;
}

export function Sidebar({
  populatedSlugs,
  isAdmin,
  isAllocator,
  isManager,
  variant = "desktop",
  flaggedCount,
  unprocessedLeadsCount,
  onNavigate,
}: {
  populatedSlugs?: string[];
  isAdmin?: boolean;
  isAllocator?: boolean;
  /** `profile.role === "manager" || profile.role === "both"`. Independent
   * of `isAllocator` so role="both" lights up BOTH workspaces; the
   * pre-fix `!isAllocator` short-circuit hid the manager rail from
   * "both" users. */
  isManager?: boolean;
  /** "desktop" (default) mounts as a fixed left rail — existing behavior.
   *  "drawer" mounts as a flow child of its parent so the same Sidebar
   *  component can live inside the MobileSidebarDrawer overlay without
   *  fighting for position with the backdrop or the slide-in panel. */
  variant?: "desktop" | "drawer";
  /** Phase 09.1 Plan 11 / R5 — flaggedHoldings.length sourced upstream
   *  via DashboardChrome's `useFlaggedCountStore()` (no new server
   *  query). Renders as a badge on "My Allocation" when > 0. */
  flaggedCount?: number;
  /** D-17 — leads with `processed_at IS NULL`, read server-side in
   *  `(dashboard)/layout.tsx` for admins only. Drawn on the admin "For-quants
   *  leads" entry when > 0; 0 draws nothing. `null` means the admin's read
   *  FAILED: a muted "?" pill says so, because a failed read must not look like
   *  zero. `undefined` means not applicable (non-admin) and draws nothing. It is
   *  never coerced to a count. The badge also needs `isAdmin`, because the entry
   *  itself lives in the ADMIN section. */
  unprocessedLeadsCount?: number | null;
  /** Called when a nav link is activated. The mobile drawer passes its onClose
   *  so a navigation that leaves the pathname unchanged (a Link to
   *  `/allocations?add=` while already on /allocations) still closes the drawer
   *  and releases its window-level Tab trap (WCAG 2.1.2). A `Link` gives no
   *  pathname change there, so the drawer's route-change close never fires. */
  onNavigate?: () => void;
} = {}) {
  const pathname = usePathname();
  const sections = useMemo(
    () =>
      buildNavSections(
        populatedSlugs,
        isAdmin,
        isAllocator,
        flaggedCount,
        isManager,
        unprocessedLeadsCount,
      ),
    [populatedSlugs, isAdmin, isAllocator, flaggedCount, isManager, unprocessedLeadsCount],
  );

  const activeHref = activeNavHref(
    sections.flatMap((section) =>
      [section, ...(section.subGroups ?? [])].flatMap((group) =>
        group.items.map((item) => item.href),
      ),
    ),
    pathname,
  );

  return (
    <aside
      className={
        variant === "desktop"
          ? "fixed inset-y-0 left-0 z-30 flex w-[260px] flex-col border-r border-border bg-surface text-text-secondary"
          : // Audit 2026-05-07 G11.C.3: drawer variant lacked overflow-y-auto.
            // On 320×667 viewports with admin nav (MY WORKSPACE + 5 DISCOVERY
            // sub-groups + 5 ADMIN items + ACCOUNT) the content exceeds 100vh
            // and the bottom items are unreachable. Adding overflow-y-auto
            // lets the drawer scroll inside the overlay panel.
            "flex h-full w-[260px] flex-col border-r border-border bg-surface text-text-secondary overflow-y-auto"
      }
    >
      <div className="flex h-16 items-center px-6">
        <Link href="/" className="text-lg font-display text-text-primary tracking-tight">
          Quantalyze
        </Link>
      </div>

      {/* flex-col so the ACCOUNT section can pin to the rail bottom (mt-auto). */}
      <nav aria-label="Primary" className="flex flex-1 flex-col overflow-y-auto px-3 pb-4">
        {sections.map((section) => {
          // Light-rail: ACCOUNT is the factsheet-footer idiom — pinned to the
          // bottom with a hairline rule above it.
          const isAccount = section.heading === "ACCOUNT";
          return (
          <div
            key={section.heading}
            className={isAccount ? "mt-auto border-t border-border pt-4" : "mt-6 first:mt-2"}
          >
            {/* Factsheet eyebrow voice: mono, uppercase, wide tracking, muted
                ink on the light surface. */}
            <p className="mb-2 flex items-center gap-2 px-3 text-micro font-mono uppercase tracking-[0.18em] text-text-muted">
              {section.icon && <section.icon className="h-3.5 w-3.5 shrink-0" />}
              {section.heading}
            </p>
            {section.items.length > 0 && (
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <NavItemLink
                    key={item.href}
                    item={item}
                    active={item.href === activeHref}
                    onNavigate={onNavigate}
                  />
                ))}
              </ul>
            )}
            {section.subGroups?.map((group, idx) => (
              <div
                key={group.label}
                className={idx === 0 ? "" : "mt-3"}
              >
                {/* Sub-group labels sit one notch quieter than the section
                    heading via TIGHTER tracking (0.1em vs 0.18em), not opacity. */}
                <p className="mb-1 px-3 text-micro font-mono uppercase tracking-[0.14em] text-text-muted">
                  {group.label}
                </p>
                {/* Icon dedupe: the category rows carry no per-item icon; they
                    indent under a hairline that visually binds them to the label. */}
                <ul className="ml-3 space-y-0.5 border-l border-border pl-2">
                  {group.items.map((item) => (
                    <NavItemLink
                      key={item.href}
                      item={item}
                      active={item.href === activeHref}
                      onNavigate={onNavigate}
                      hideIcon
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
          );
        })}
      </nav>
    </aside>
  );
}

/**
 * The one entry that names the page the reader is on, or undefined when none does.
 * An entry with a tab wins on that tab. Otherwise the longest matching path wins, so
 * `/admin/match/eval` marks "Match engine eval" and not "Match queue" as well, and
 * "Dashboard" (`/admin`) marks only its own page, not every page below it.
 */
export function activeNavHref(
  hrefs: readonly string[],
  pathname: string,
  tab: string | null = null,
): string | undefined {
  const onTab = hrefs.find((href) => href === `${pathname}?tab=${tab}`);
  if (onTab) return onTab;
  return hrefs
    .filter(
      (href) =>
        pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`)),
    )
    .sort((a, b) => b.length - a.length)[0];
}

function NavItemLink({
  item,
  active,
  onNavigate,
  hideIcon,
}: {
  item: NavItem;
  active: boolean;
  /** Called when the link is activated; never prevents the navigation. */
  onNavigate?: () => void;
  /** Light-rail Discovery dedupe: sub-group category rows render label-only
   *  (the single search glyph lives on the DISCOVERY heading). */
  hideIcon?: boolean;
}) {
  const badge = item.badge;
  const showBadge = typeof badge === "number" && badge > 0;
  // D-17 round 2: `null` = an unmeasured count, drawn as a muted "?" pill.
  const showUnmeasuredBadge = badge === null;

  return (
    <li>
      <Link
        href={item.href}
        onClick={onNavigate}
        // Phase 51 NAV-02 — expose the active item to AT (aria-current) and a
        // keyboard-only focus ring. Light-rail (founder decision): the ring is the
        // ACCENT token #1B6B5A, which measures 6.36:1 on bg-surface #FFFFFF —
        // clearing the WCAG 1.4.11 / 2.4.11 3:1 non-text-contrast floor with margin
        // (the old white-on-navy ring would be invisible on the light surface).
        // Active state is visually DISTINCT from hover: hover is a plain
        // surface-subtle fill, while active adds an accent-text label AND a 2px
        // left inset accent bar (border-l-2 border-accent). The accent label text
        // also clears WCAG AA (6.36:1) on the light bg. focus-visible (never bare
        // focus:) per UI-SPEC §Item state contract.
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-3 rounded-sm border-l-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
          active
            ? "border-accent bg-surface-subtle text-accent"
            : "border-transparent text-text-secondary hover:bg-surface-subtle hover:text-text-primary"
        }`}
      >
        {!hideIcon && <item.icon className="h-4 w-4 shrink-0" />}
        <span>{item.label}</span>
        {showBadge && (
          <span
            aria-label={
              item.badgeLabel
                ? item.badgeLabel(badge)
                : `${badge} flagged holding${badge === 1 ? "" : "s"}`
            }
            className="ml-auto inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm bg-accent px-1.5 text-fixed-10 font-medium text-white"
          >
            {formatBadgeCount(badge)}
          </span>
        )}
        {showUnmeasuredBadge && (
          <span
            aria-label={item.badgeUnmeasuredLabel ?? "Count unavailable"}
            title={item.badgeUnmeasuredLabel ?? "Count unavailable"}
            className="ml-auto inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm border border-border bg-surface-subtle px-1.5 text-fixed-10 font-medium text-text-muted"
          >
            ?
          </span>
        )}
      </Link>
    </li>
  );
}

// Phase 110 CONTRIB-01 — the "Add allocation" glyph (UPKP-01 renamed the entry). House style:
// 16x16 viewBox, stroke-1.5, currentColor, no icon dependency — a plain plus
// that reads as "add", distinct from the search/portfolio/bar glyphs.
function PlusIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}

function BarChartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M4 12V7M8 12V4M12 12V9" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="7" cy="7" r="4" />
      <path d="M13 13l-2.5-2.5" />
    </svg>
  );
}

function UserIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="5" r="2.5" />
      <path d="M3 14a5 5 0 0110 0" />
    </svg>
  );
}

function PortfolioIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="12" height="10" rx="1.5" />
      <path d="M5 4V3a1 1 0 011-1h4a1 1 0 011 1v1" />
      <path d="M2 8h12" />
    </svg>
  );
}

function MatchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z" />
      <path d="M7 5h2M7 11h2M5 7v2M11 7v2" />
    </svg>
  );
}

function MailIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2.5 4.5L8 9l5.5-4.5" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1.5l5 2v4.5c0 3-2 5.5-5 6.5-3-1-5-3.5-5-6.5V3.5l5-2z" />
    </svg>
  );
}

// Phase 51 NAV-01 — glyphs for the newly-surfaced allocator/account orphans.
// House style: 16x16 viewBox, stroke-1.5, currentColor, no icon dependency —
// matches the inline SVGs above so the nav stays a single self-contained file.
function RecommendIcon({ className }: { className?: string }) {
  // A sparkle/star — the "recommended for you" match output.
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2l1.6 3.7L13.5 6l-2.75 2.7.65 3.8L8 10.7 4.6 12.5l.65-3.8L2.5 6l3.9-.3L8 2z" />
    </svg>
  );
}

function CompareIcon({ className }: { className?: string }) {
  // Two side-by-side bars — "compare" two strategies.
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="4" height="10" rx="1" />
      <rect x="10" y="3" width="4" height="10" rx="1" />
      <path d="M8 2v12" />
    </svg>
  );
}

// Phase 45 Plan 01 (NAV-01) — a suspension-bridge glyph for the allocator
// bottom nav's "Scenario" deep-link (Phase 201 D-07: named for the tab it
// opens; the glyph keeps its suspension-bridge drawing). Matches the established 16x16 / stroke-1.5
// house style of the icons above. NOT cream-tinted (DESIGN.md Bridge cream
// identity is for the Bridge surfaces themselves; the bottom nav uses the
// standard accent/muted active/inactive treatment for visual consistency).
function BridgeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {/* deck */}
      <path d="M2 10h12" />
      {/* towers */}
      <path d="M4 10V4M12 10V4" />
      {/* main cable spanning the towers */}
      <path d="M4 4c2 3 6 3 8 0" />
      {/* hangers */}
      <path d="M6.5 6.5V10M9.5 6.5V10" />
    </svg>
  );
}
