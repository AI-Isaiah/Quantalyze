import { DataPanel } from "@/components/ui/DataPanel";
import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Route-level loading skeleton for /compare (STATE-01). Shown while the server
 * component awaits `supabase.auth.getUser()` + the published-strategy /
 * holding-snapshot fetches.
 *
 * Dominant anchor (52-UI-SPEC §Dominant visual anchor): a multi-column
 * comparison-table skeleton — a fixed metric-label column on the left plus a
 * placeholder data column per (assumed) selected strategy — above the chart and the
 * correlation grid. All three sit in the page's own titled panels. The skeleton mirrors CompareTable's real
 * layout (metric rows × strategy columns) so the page does not jump on arrival.
 *
 * RSC (no "use client"). `animate-pulse` sits on the shell wrapper — the
 * sanctioned route-shell idiom (RESEARCH Pattern 2; matches the factsheet v2
 * `<article className="… animate-pulse">`) — with the `Skeleton` primitives
 * inside it. The fluid-fill measure matches the page (fully fluid, no px cap
 * since the 2026-08-09 founder decision).
 * Closed by an sr-only role="status" liveness hint for assistive tech.
 *
 * ⛔ THE ROOT WRAPPER CARRIES NO BOX INSET, AND THAT IS THE WHOLE CONTRACT
 * (153 review). `loading.tsx` is a Suspense fallback for the PAGE SEGMENT only:
 * `(dashboard)/layout.tsx` → `DashboardChrome` stays mounted around it and
 * already supplies the content inset (`px-4 py-6 md:px-8 md:py-8`), exactly as
 * it does for `compare/page.tsx` — which adds none of its own. This file used
 * to add `px-6 py-6` on top of that, so the skeleton sat 24px in from the
 * content it stands in for and the page visibly jumped OUTWARD on arrival —
 * the precise jump the docblock above claims it prevents. Any padding, margin
 * or measure added to a wrapper here is the shell's job, not this file's; the
 * same "the shell is the SOLE owner" rule DESIGN.md states for width
 * (§Measure ladder) governs the inset. Guarded by `loading.test.tsx`.
 */

// Assume a 3-column comparison while loading (the common multi-select case).
const COLUMN_COUNT = 3;
const METRIC_ROW_COUNT = 9; // mirrors CompareTable's METRICS length

export default function CompareLoading() {
  return (
    <div className="animate-pulse">
      {/* Page-header anchor — breadcrumb + title lines. */}
      <Skeleton className="h-4 w-48 mb-4" />
      <Skeleton className="h-9 w-72 mb-8" />

      <div className="space-y-3.5">
        {/* DOMINANT ANCHOR — the side-by-side comparison table. A metric-label
            column on the left + one placeholder data column per strategy. */}
        <DataPanel title="Metrics" headingLevel={2} section flush>
          <div className="@container overflow-x-auto">
            {/* Column-header row (metric label cell + per-strategy name headers). */}
            <div className="flex items-center gap-4 border-b border-border px-4 @3xl:px-8 py-3">
              <Skeleton className="h-4 w-40" />
              <div className="ml-auto flex gap-8">
                {Array.from({ length: COLUMN_COUNT }).map((_, i) => (
                  <Skeleton key={i} className="h-4 w-24" />
                ))}
              </div>
            </div>

            {/* Metric rows — label on the left, a value placeholder per column. */}
            <div className="divide-y divide-border/50">
              {Array.from({ length: METRIC_ROW_COUNT }).map((_, r) => (
                <div
                  key={r}
                  className="flex items-center gap-4 px-4 @3xl:px-8 py-3"
                >
                  <Skeleton className="h-4 w-32" />
                  <div className="ml-auto flex gap-8">
                    {Array.from({ length: COLUMN_COUNT }).map((_, c) => (
                      <Skeleton key={c} className="h-4 w-20" />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </DataPanel>

        <DataPanel title="Cumulative return" headingLevel={2} section>
          <Skeleton className="h-[320px] w-full" />
        </DataPanel>

        <DataPanel title="How the returns move together" headingLevel={2} section>
          <Skeleton className="h-[176px] w-full" />
        </DataPanel>
      </div>

      {/* Screen-reader-only liveness hint while the skeleton is up. */}
      <p className="sr-only" role="status" aria-live="polite">
        Loading comparison — computing analytics.
      </p>
    </div>
  );
}
