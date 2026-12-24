import { PageHeader } from "@/components/layout/PageHeader";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { InfoBanner } from "@/components/ui/InfoBanner";
import { StrategyTable } from "@/components/strategy/StrategyTable";
import { DISCOVERY_CATEGORIES } from "@/lib/constants";
import {
  getRealPortfolio,
  getStrategiesByCategory,
  getMyWatchlist,
  getPercentiles,
} from "@/lib/queries";
import { getSharedAccountPartners } from "@/lib/discovery/shared-account-partners";
import { mergeListAum, readViewerAum } from "@/lib/dollar-figures";
import { holdCapture } from "@/lib/hold-capture";
import { createClient } from "@/lib/supabase/server";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";

// Tab title = the category name the H1 shows. It comes from a static map, so
// there is no read; an unknown slug has no page (311 D-14).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const cat = DISCOVERY_CATEGORIES.find((c) => c.slug === slug);
  if (!cat) notFound();
  return { title: cat.name };
}

export default async function DiscoveryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { slug } = await params;
  const meta = DISCOVERY_CATEGORIES.find((c) => c.slug === slug);
  // 311 D-14: an unknown category is not an empty one.
  if (!meta) notFound();

  // Fetch strategies, the user's single real portfolio, and the user's
  // watched-set in parallel. getMyWatchlist returns null on a transient
  // DB / RLS error so the page can render a "Watchlist temporarily
  // unavailable" notice instead of silently rendering every star as empty
  // (which would let the user re-toggle a row they already starred).
  // getPercentiles is category-scoped and joins the same parallel fetch so the
  // StrategyTable's active-sort-column `Pnn` suffix renders. It returns null for
  // a peer set under 5 strategies (or on a transient DB/RLS error) → passed as
  // undefined so the table renders no suffix (honest absence, never a
  // fabricated rank).
  const [strategies, portfolio, watchedSet, percentiles] = await Promise.all([
    getStrategiesByCategory(slug),
    getRealPortfolio(user.id),
    getMyWatchlist(user.id),
    getPercentiles(slug),
  ]);

  // Phase 197 / CLAR-05 (D-01, D-02): the admin-only shared-exchange-account partners. A separate
  // read (it needs the listed ids). The reader refuses a non-admin BEFORE it touches the service
  // role and returns null on any failure, so the page holds no second admin check and cannot throw
  // because of this informational line. `partners` is null for every non-admin and every failure:
  // the prop is then not passed at all, so the names are absent from the RSC payload (fail closed).
  //
  // Phase 297 (194 D-22): the AUM figure is read through the gated function, beside that read and
  // as the viewer (the cookie client), because the list select names no dollar-valued column.
  // The AUM column, its sort and its filter show only when the gated read answered for EVERY listed
  // strategy; a failed read, or any listed strategy unanswered, drops the column rather than
  // showing a column of dashes that would read as "stated none" (285.1 D-05).
  const listedIds = strategies.map((s) => s.id);
  const [partners, aumById] = await Promise.all([
    getSharedAccountPartners(supabase, user, listedIds),
    readViewerAum(supabase, listedIds, holdCapture),
  ]);
  const { rows: listedStrategies, showAum } = mergeListAum(strategies, aumById);

  const watchlistFailed = watchedSet === null;
  const initialWatchedSet = watchedSet ?? new Set<string>();

  return (
    // Data surface: FULLY FLUID, no px cap (founder decision 2026-08-09).
    // The page-level ~1920px cap that stood here is gone and the width is owned
    // in ONE place — DashboardChrome's `isWide` arm. The accredited-investor
    // attestation gate stays in discovery/layout.tsx (force-dynamic) — untouched.
    <div>
      <Breadcrumb
        items={[
          { label: "Discovery", href: "/discovery/crypto-sma" },
          { label: meta.name },
        ]}
      />
      <PageHeader title={meta.name} />
      {meta.description && (
        <InfoBanner className="mb-6">{meta.description}</InfoBanner>
      )}
      {watchlistFailed && (
        <div
          role="status"
          aria-live="polite"
          className="mb-6 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text-secondary"
        >
          Watchlist temporarily unavailable — strategies on your watchlist may
          not appear. Refresh to retry.
        </div>
      )}
      {/* F9 M-0475/M-0476 — key by (user, slug) so a client-side category
          change remounts StrategyTable. Without it, navigating between
          /discovery/[slug] pages reuses the instance; its prefs-mirror effect
          (gated on prefsHydrated, which never re-toggles on the useDiscoveryPrefs
          key flip) would leave view/sort/showExamples on the prior category's
          saved prefs until a full reload. A remount re-runs the mirror cleanly
          for the new scope. */}
      <StrategyTable
        key={`${user.id}:${slug}`}
        strategies={listedStrategies}
        showAum={showAum}
        categorySlug={slug}
        portfolioId={portfolio?.id ?? null}
        userId={user.id}
        initialWatchedSet={initialWatchedSet}
        percentiles={percentiles ?? undefined}
        // Phase 197 / ROUTE-05 (D-04): the Compare selection column and bar. This page only: the
        // discovery layout gates it to the allocator role that /compare requires.
        selectable
        {...(partners !== null && { sharedAccountPartners: partners })}
        // eslint-disable-next-line react-hooks/purity -- an async server page runs once per request, not per re-render: the clock is read once and serialised
        nowMs={Date.now()}
      />
    </div>
  );
}
