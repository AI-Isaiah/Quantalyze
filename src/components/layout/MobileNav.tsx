"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/Tooltip";
import { termDefinition } from "@/lib/glossary";
import { buildPrimaryMobileNav, formatBadgeCount } from "./Sidebar";

/**
 * Phase 45 Plan 01 (NAV-01) — role-aware mobile bottom nav.
 *
 * Items are single-sourced from `buildPrimaryMobileNav` in Sidebar.tsx (DRY /
 * project Rule 6) — there is NO hardcoded TABS list here, so the desktop
 * Sidebar and this bottom nav never drift. Role props flow from DashboardChrome
 * (the same props it already threads to MobileSidebarDrawer). The hamburger
 * drawer remains the FULL nav; this is the <=5-item primary subset.
 *
 * Active-state discretion (45-RESEARCH Pitfall 6 / A3): `usePathname()` strips
 * the query string, so it returns `/allocations` for every allocations URL. We
 * deliberately KEEP the simple pathname-prefix match (the same rule the desktop
 * Sidebar uses) rather than introducing `useSearchParams()`, which would force a
 * Next 16 CSR-bailout requiring a Suspense boundary around this component
 * (DashboardChrome renders it without one). Consequence: only the My Allocation
 * cell (href `/allocations`) is ever marked active on `/allocations*`. The Risk
 * and Bridge cells keep the query string in their hrefs
 * (`/allocations?tab=risk`, `/allocations?tab=scenario`), which the stripped
 * pathname never contains, so the equality/prefix check never matches them —
 * those two cells never render `aria-current`. A purely cosmetic, SSR-safe
 * tradeoff.
 */
export function MobileNav({
  isAllocator,
  isManager,
  isAdmin,
  flaggedCount,
  inert,
}: {
  isAllocator?: boolean;
  isManager?: boolean;
  isAdmin?: boolean;
  flaggedCount?: number;
  /**
   * NAV-03: when the mobile drawer is open, DashboardChrome passes
   * `inert={true}` so the bottom nav (a SIBLING of the inert `<main>`, not
   * covered by it) is also removed from the tab order + AT tree. Without this
   * the bottom-nav links stay focusable behind the backdrop and focus
   * containment would rest solely on the drawer's manual Tab trap. React 19
   * native boolean prop; absent when false.
   */
  inert?: boolean;
} = {}) {
  const pathname = usePathname();
  const items = buildPrimaryMobileNav({ isAllocator, isManager, isAdmin, flaggedCount });

  return (
    <nav
      aria-label="Primary mobile"
      inert={inert}
      className="fixed bottom-0 left-0 right-0 z-30 flex min-h-16 border-t border-border bg-surface md:hidden"
    >
      <div className="flex flex-1">
        {items.map((item) => {
          const badge = item.badge;
          const showBadge = typeof badge === "number" && badge > 0;
          // Shared cell content — icon (+ optional badge) over the label.
          const iconAndLabel = (
            <>
              <span className="relative">
                <item.icon className="h-5 w-5" />
                {showBadge && (
                  <span
                    aria-label={`${badge} flagged holding${badge === 1 ? "" : "s"}`}
                    className="absolute -right-2 -top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm bg-accent px-1.5 text-fixed-10 font-medium text-white"
                  >
                    {formatBadgeCount(badge)}
                  </span>
                )}
              </span>
              {/* D-08: wraps whole on up to two centred lines. leading-tight
                  (1.25) keeps two 10px lines inside the 64px bar reservation;
                  no truncate, line-clamp or overflow-hidden.
                  COPY-03: the bar is never shorter than the 64px `main`
                  reserves with `pb-16` (`min-h-16` on the nav, its row fills
                  it). A one-line nav measured 51.5px, which left a 12.5px
                  hole under anything sticky above it; a third wrapped line
                  still grows the bar rather than clipping a label. */}
              <span className="text-center leading-tight">{item.label}</span>
            </>
          );

          // KEEP the existing pathname-prefix active rule (see header note).
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const link = (describedBy?: string) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-describedby={describedBy}
              className={cn(
                // SC#4: min-h-[44px] + justify-center lifts the ~36px stub cell
                // to the WCAG 2.5.8 floor. focus-visible ring added (the stub
                // had none) — matches MobileTopBar's accent outline.
                "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 min-h-[44px] py-2 text-fixed-10 font-medium transition-colors",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
                active ? "text-accent" : "text-text-muted",
              )}
            >
              {iconAndLabel}
            </Link>
          );
          if (!item.term) return link();
          // Phase 201 plan 34 (F-04, F-08, U-27) — Form B: the link is the control, so the
          // registry definition rides on a Tooltip around it and `aria-describedby` lands on
          // the link itself (function children). The wrapper and its inner span are flex boxes
          // that take the cell's share of the bar, so the link sits exactly where an
          // unwrapped one does.
          return (
            <Tooltip
              key={item.href}
              content={termDefinition(item.term)}
              className="flex min-w-0 flex-1 [&>span]:flex [&>span]:min-w-0 [&>span]:flex-1"
            >
              {({ "aria-describedby": describedBy }) => link(describedBy)}
            </Tooltip>
          );
        })}
      </div>
    </nav>
  );
}
