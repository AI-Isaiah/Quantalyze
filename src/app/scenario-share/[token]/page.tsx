// SECURITY BOUNDARY:
// This is a PUBLIC, sessionless route. Three Supabase reads happen here, all on
// the admin (service_role) transport: (1) the token-scoped `get_shared_scenario`
// SECURITY DEFINER RPC — the gate — which self-scopes on `token_hash +
// revoked_at IS NULL` and returns ONLY name/draft/schema_version + the draft's
// addedStrategies[].id PUBLISHED series; (2) a Phase-84 sibling read of
// `strategies(id, asset_class)` bounded to those RPC-returned series ids and
// `status='published'` (via withPublishedOnly), purely for the blend
// annualization basis; and (3) a Phase-147 sibling read of
// `strategy_analytics(strategy_id, returns_series, data_quality_flags)` bounded
// to the SAME RPC-returned ids, purely to recover the real return series for
// analytics-service-only legs (whose `daily_returns` is null) and the unit each
// leg's returns are in (only the PARSED unit is kept; the raw flags never leave
// this block). Reads (2) and (3)
// are BOUNDED BY CONSTRUCTION to the RPC's own id output, so neither can widen
// what the share token already exposes. NEVER add a query that reads an
// arbitrary id, NEVER call the allocator-dashboard query helper, and NEVER read
// holdings / AUM / api_keys / portfolios on this page. The recipient sees the
// scenario in return / percentage form only, never an allocator identity.

import { notFound } from "next/navigation";
import { headers } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";
import { withPublishedOnly } from "@/lib/visibility";
import {
  publicIpLimiter,
  checkLimit,
  getClientIp,
} from "@/lib/ratelimit";
import { hashShareToken } from "@/lib/scenario-share-token";
import { parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import { readTinyBaseDays } from "@/lib/tiny-base-flag";
import { captureToSentry } from "@/lib/sentry-capture";
import { shouldCaptureDerivedRowRejection } from "@/lib/queries";
import { curveMethodFromFlags, type CurveMethod } from "@/lib/factsheet/resolve-series";
import { parseWeekendMarket, type WeekendMarket } from "@/lib/weekend-market";
import { readBtcCloses } from "@/lib/factsheet/benchmark-source";
// toWealth MUST come from the pure @/lib/scenario module, NOT from the
// EquityChart widget — that widget is "use client", and calling a client
// module's exported function from this Server Component throws the RSC
// "Attempted to call toWealth() from the server but toWealth() is on the
// client" boundary error (a 500 on every valid share link). The bogus-token
// 404 path never reaches the toWealth() call, so this only surfaces for a
// link that actually resolves a scenario.
import { toWealth } from "@/lib/scenario";
import { methodologyLine } from "@/lib/scenario-history";
import {
  figureRecord,
  gateAnnualized,
  gatedValue,
  shortTrackNote,
  withheldReason,
} from "@/lib/figure-gate";
import { formatPercent, formatNumber } from "@/lib/utils";
import { Card } from "@/components/ui/Card";
import { Term } from "@/components/ui/Term";
import type { TermKey } from "@/lib/glossary";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { CorrelationHeatmap } from "@/components/portfolio/CorrelationHeatmap";
import { EquityChart } from "@/app/(dashboard)/allocations/widgets/performance/EquityChart";
import { ScenarioBenchmarkSection } from "@/app/(dashboard)/allocations/components/ScenarioBenchmarkSection";
import {
  btcLevelsFromCloses,
  parseBtcCloses,
  type BtcCloses,
} from "@/app/(dashboard)/allocations/lib/scenario-benchmark";
import {
  resolveSharedScenario,
  type SharedScenarioRow,
} from "./share-resolve";

// DO NOT cache at the edge. Shared caches are keyed on the URL, not the token's
// revocation state. A cached response could be replayed after the token is
// revoked (Plan 25-03 sets `revoked_at`), resurrecting a dead link. The RPC's
// `revoked_at IS NULL` predicate makes a revoke immediate; `force-dynamic`
// guarantees no ISR/edge cache outlives that write so the next load 404s.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// WR-03 — bound the benchmark self-fetch so a slow/hung /api/benchmark/btc/prices
// cannot stall every anonymous render of this force-dynamic, sessionless public
// page (the phase's only anon entry point — a cheap DoS-amplification surface).
// Without a timeout the plain catch below only handles a thrown/!res.ok result,
// NOT a hung socket; each scraped token request would hold a function instance
// open. 2.5s degrades a hung benchmark to the honest "unavailable" empty state.
const BENCHMARK_FETCH_TIMEOUT_MS = 2500;

// The persistent PROJECTED framing. Single-sourced so the badge and the subtext
// can never drift apart — both render the same literal (the subtext only
// prefixes "Shared scenario · ").
const PROJECTED_LABEL = "PROJECTED — hypothetical, not a live allocation";

/** Fetch the public BTC closes (`{ prices, dropped, through }`, Phase 169.4
 *  D-67) for the benchmark overlay and the vs-BTC section. The route is shared
 *  market data and stays cacheable — we do NOT add no-store to it. A failed /
 *  TIMED-OUT fetch, a body of any other shape (`parseBtcCloses`, so a stale
 *  returns array is refused, never misread) or a body with no close degrades
 *  the benchmark section to its honest "unavailable" empty state (null), never
 *  an error and never a stalled page (WR-03). */
async function fetchBtcCloses(): Promise<BtcCloses | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BENCHMARK_FETCH_TIMEOUT_MS);
  // 169.4 review SFH MEDIUM-3: every failure branch is logged, as the
  // composer's client twin does (F-08). Without it an outage, a wrong
  // NEXT_PUBLIC_APP_URL, a 429 and a contract drift all read the same
  // "unavailable" with nothing server-side to tell them apart. The lines carry
  // the route path and a discriminator only, never the share token.
  try {
    const res = await fetch(`${APP_URL}/api/benchmark/btc/prices`, { signal: ctrl.signal });
    if (!res.ok) {
      console.warn("[scenario-share] /api/benchmark/btc/prices non-ok response", {
        status: res.status,
      });
      return null;
    }
    const body = (await res.json()) as unknown;
    const closes = parseBtcCloses(body);
    if (closes === null) {
      console.warn("[scenario-share] /api/benchmark/btc/prices unexpected body shape");
      return null;
    }
    return closes.prices.length > 0 ? closes : null;
  } catch (err) {
    // A timeout (AbortError), a thrown fetch or an unparsable body all degrade
    // to the honest benchmark-unavailable empty state — never a thrown page.
    if (err instanceof Error && err.name === "AbortError") {
      console.warn("[scenario-share] /api/benchmark/btc/prices timed out", {
        timeoutMs: BENCHMARK_FETCH_TIMEOUT_MS,
      });
    } else {
      console.warn("[scenario-share] /api/benchmark/btc/prices fetch failed", {
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function ScenarioSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // 1. LIMIT FIRST — reject scrapers cheaply BEFORE any DB/crypto work
  //    (demo-pdf precedent; limiter-ordering PUBLIC_IP_EXCEPTION). A misconfig
  //    fails closed in production. We render a neutral "try again" state rather
  //    than a 404 so the rate-limit response does not leak token existence.
  const hdrs = await headers();
  const ip = getClientIp(hdrs);
  const rl = await checkLimit(publicIpLimiter, `scenario-share:${ip}`);
  if (!rl.success) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <EmptyStateCard
          heading="Please try again shortly"
          body="Too many requests from your network right now. Wait a moment and reload this page."
        />
      </main>
    );
  }

  // 2. Hash the URL token in Node (Plan 25-02) and look it up through the
  //    leak-scoped RPC via the service_role transport client (Plan 25-01).
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("get_shared_scenario", {
    p_token_hash: hashShareToken(token),
  } as never);

  // 3. No row (unknown / revoked / cross-tenant) → notFound(). Identical 404
  //    for every miss — no oracle distinguishing revoked from never-existed.
  if (error) {
    // Never echo a DB error to the recipient (schema/column leak). A transient
    // RPC failure 404s like any other miss; the detail is logged server-side.
    console.error("[scenario-share/page] get_shared_scenario error", {
      message: (error as { message?: string }).message,
    });
    notFound();
  }
  const rows = (data ?? []) as SharedScenarioRow[];
  const row = rows[0];
  if (!row) {
    notFound();
  }

  // 3b. Phase 84 (BLEND-01) — per-leg asset_class for the blend annualization
  //     basis. SECURITY: this is a service_role read on the SAME admin transport
  //     client, but it is deliberately NARROWER than the RPC — the projection is
  //     EXACTLY `id, asset_class`, filtered to `status = 'published'` (mirroring
  //     get_shared_scenario's own published-only rule) AND bounded to the
  //     RPC-returned series ids ONLY. It NEVER selects book / value / api-key /
  //     identity columns (the phase-29 leak-scan forbids those on this page). We
  //     read asset_class here rather than widen the get_shared_scenario RPC
  //     because the phase-29 exit gate (FORBIDDEN_MIGRATION_RE = /scenario|share/i)
  //     forbids any new scenarios/share migration. A failed / empty read degrades
  //     to an empty lookup → the √252 default (honest), never a throw on this
  //     public page.
  const assetClassById: Record<string, string | null> = {};
  // Phase 147 (SCEN-01) — raw `strategy_analytics.returns_series` per leg, read
  // below. Declared here so it is in scope at the resolve call regardless of the
  // seriesIds guard; an empty lookup is the conservative default (the resolver
  // then falls back to the RPC's own daily_returns alone, i.e. pre-147).
  const returnsSeriesById: Record<string, unknown> = {};
  // Phase 164.6.6.2 (D-18, D-22) — the unit each leg's returns are in ("BTC", or
  // null for the USD family), parsed server-side from the SAME 3c sibling read.
  // An empty lookup is the conservative default: every leg resolves as USD,
  // byte-identical to before this phase.
  const returnsUnitById: Record<string, string | null> = {};
  // Phase 164.6.6.2.2 (D-05) — how each leg's stored curve was built, parsed from
  // the same sibling read (`curveMethodFromFlags`). Only the parsed method
  // crosses, never the raw flags. Empty lookup -> geometric, as before.
  const returnsMethodById: Record<string, CurveMethod> = {};
  // 188 D-07 (round 1, MEDIUM-4) — the days the tiny-base rule left out of each leg's series,
  // parsed from the same flags (`readTinyBaseDays`). Days only; the raw flags never cross.
  const tinyBaseDaysById: Record<string, string[]> = {};
  // Each leg's MT5 weekend marker (`weekend-market.ts`), parsed from the same flags.
  const weekendMarketById: Record<string, WeekendMarket | null> = {};
  const seriesIds = (row.series ?? []).map((s) => s.strategy_id);
  if (seriesIds.length > 0) {
    try {
      // Published-only via withPublishedOnly (service-role-safe, visibility.ts):
      // keeps the `no-raw-published-predicate` lint tripwire ACTIVE on this
      // high-risk BYPASSRLS file — a future unguarded `strategies` read here still
      // gets caught — while guaranteeing the published gate by construction. The
      // projection is bounded to id + asset_class and the ids to the RPC series,
      // so no draft/book/api-key row can leak even if RLS widened.
      const { data: acRows, error: acError } = await withPublishedOnly(
        admin.from("strategies").select("id, asset_class").in("id", seriesIds),
      );
      if (acError) {
        // error-absent ≠ legit-absent: a PostgREST error (renamed/re-typed column,
        // RLS change) returns {data:null,error} WITHOUT throwing, and a silent
        // empty lookup would understate a crypto book's risk at √252 with no
        // signal. Log so a schema/RLS fault is debuggable; still degrade to 252.
        console.error("[scenario-share/page] asset_class basis read failed", {
          message: (acError as { message?: string }).message,
        });
      }
      for (const r of (acRows ?? []) as Array<{
        id: string;
        asset_class: string | null;
      }>) {
        assetClassById[r.id] = r.asset_class ?? null;
      }
    } catch (e) {
      // Transport/throw path degrades to the empty lookup (→ √252 default). The
      // public page never throws on this optional annualization-basis enrichment,
      // but log the breadcrumb (mirrors the get_shared_scenario error above).
      console.error("[scenario-share/page] asset_class basis read threw", {
        message: (e as { message?: string }).message,
      });
    }

    // 3c. Phase 147 (SCEN-01) — the per-leg RETURN SERIES. The RPC's `series`
    //     jsonb carries only `strategy_analytics.daily_returns`, which CSV
    //     ingest alone populates: an analytics-service-only strategy leaves it
    //     null and writes its real track to `returns_series` as a cumprod wealth
    //     index. Pre-147 those legs resolved EMPTY here, so a recipient saw a
    //     silently zeroed blend while the owner's composer showed the real one.
    //
    //     (a) This is the SAME Phase-84 sibling-read pattern as the block above,
    //         and for the same reason: the phase-29 frozen-spine gate
    //         (phase-29-frozen-spine-guards.test.ts:141, FORBIDDEN_MIGRATION_RE
    //         = /scenario|share/i) fails the build on ANY new scenarios/share
    //         migration, so `get_shared_scenario` cannot be widened to project
    //         returns_series. The data must arrive caller-side.
    //     (b) DISCLOSURE BOUND: the read is `.in("strategy_id", seriesIds)`,
    //         where seriesIds is the RPC's OWN output — the id universe IS the
    //         RPC's, so this read can never widen what the share token already
    //         exposes. Those ids were published-gated inside the SECURITY
    //         DEFINER function itself (migration 20260622120000:205), which is
    //         why `withPublishedOnly` is NOT applied here: it is a `strategies`-
    //         table predicate (status column) and `strategy_analytics` has no
    //         such column, so wrapping this read would be a type-level lie, not
    //         a gate. Reading an ARBITRARY strategy_id on this page would be a
    //         disclosure bug — the `.in()` bound is what prevents it.
    //     The projection stays narrow (strategy_id, returns_series and the one
    //     flags column the unit lives in) and NONE of it reaches the client:
    //     resolveSharedScenario consumes the index server-side and emits only
    //     resolved DailyPoint arrays, and `data_quality_flags` is reduced to the
    //     parsed unit string and the parsed curve method right here (164.6.6.2
    //     D-18: the leg's unit is not on the RPC and the RPC cannot be widened;
    //     164.6.6.2.2 D-05: the method is read off the same flags). Only parsed
    //     values cross; the raw flags are never stored.
    try {
      const { data: rsRows, error: rsError } = await admin
        .from("strategy_analytics")
        .select("strategy_id, returns_series, data_quality_flags")
        .in("strategy_id", seriesIds);
      if (rsError) {
        // error-absent ≠ legit-absent (same rule as the asset_class arm above):
        // a PostgREST error returns {data:null,error} WITHOUT throwing, and a
        // silent empty lookup would re-create the exact zeroed-blend defect this
        // read exists to fix — with no signal. Log; still degrade to empty.
        console.error("[scenario-share/page] returns_series read failed", {
          message: (rsError as { message?: string }).message,
        });
      }
      for (const r of (rsRows ?? []) as Array<{
        strategy_id: string;
        returns_series: unknown;
        data_quality_flags: {
          native_unit?: unknown;
          cumulative_method?: unknown;
          tiny_base_days?: unknown;
          weekend_market?: unknown;
        } | null;
      }>) {
        returnsSeriesById[r.strategy_id] = r.returns_series;
        // Keep ONLY the parsed unit (a malformed value reads as USD).
        returnsUnitById[r.strategy_id] = parseReturnsUnit(
          r.data_quality_flags?.native_unit,
        );
        returnsMethodById[r.strategy_id] = curveMethodFromFlags(
          r.data_quality_flags,
        );
        weekendMarketById[r.strategy_id] = parseWeekendMarket(r.data_quality_flags?.weekend_market);
        tinyBaseDaysById[r.strategy_id] = readTinyBaseDays(
          r.data_quality_flags?.tiny_base_days,
        );
        // 188 round 2 (SFH-2): a rejected list names no day and the blend reads those days as 0%.
        // Report it by strategy id, never the value.
        const rawTinyDays = r.data_quality_flags?.tiny_base_days;
        if (
          tinyBaseDaysById[r.strategy_id].length === 0 &&
          rawTinyDays != null &&
          !(Array.isArray(rawTinyDays) && rawTinyDays.length === 0)
        ) {
          console.warn(
            "[scenario-share/page] tiny_base_days list rejected; the leg names no day:",
            r.strategy_id,
          );
          // Round 3: this page is public and force-dynamic, so throttle the capture per strategy.
          if (shouldCaptureDerivedRowRejection(r.strategy_id, "tiny_base_days_strategy_malformed")) {
            captureToSentry(new Error("scenario-share: strategy tiny_base_days list rejected"), {
              tags: {
                route: "scenario-share/page",
                reason: "tiny_base_days_malformed",
                strategy_id: r.strategy_id,
              },
              level: "warning",
            });
          }
        }
      }
    } catch (e) {
      // Transport/throw path degrades to the empty lookup (→ daily_returns
      // alone, the pre-147 projection). This public page never throws on an
      // enrichment read; log the breadcrumb.
      console.error("[scenario-share/page] returns_series read threw", {
        message: (e as { message?: string }).message,
      });
    }
  }

  // 4. Public BTC closes (cacheable — NOT no-store). 5. Resolve.
  // The resolve layer does not consume BTC (the benchmark is recomputed inside
  // ScenarioBenchmarkSection from portfolioDaily + the closes); the page fetches
  // them here to feed the chart overlay + the section directly.
  const btc = await fetchBtcCloses();
  // Phase 164.6.6.2 (D-22) — the conversion closes are a DIFFERENT window from
  // the overlay's `btc` above: DB-only, no bundled fixture prefix, the one window
  // every conversion seam and the Python twin read. They are read ONLY when a leg
  // actually has a unit, so an all-USD share does no extra work and resolves
  // byte-identically. `null` = no price source: a BTC leg then resolves empty.
  const conversionCloses = Object.values(returnsUnitById).some((u) => u !== null)
    ? await readBtcCloses(admin)
    : null;
  const resolved = resolveSharedScenario(
    row,
    assetClassById,
    returnsSeriesById,
    returnsUnitById,
    conversionCloses,
    returnsMethodById,
    tinyBaseDaysById,
    weekendMarketById,
  );

  // DI-23-01 — a version-ahead / undecodable / dangling-ref draft is honest
  // absence, NEVER a live-book substitution and NEVER a 404 (the link IS valid).
  if (resolved.kind === "honest-absence") {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <EmptyStateCard
          heading="This shared scenario can't be displayed"
          body={
            resolved.reason === "book-only"
              ? "This scenario is built only on the owner's private allocation sources, which are never shown on a public link. Ask the owner for a scenario that includes catalog strategies."
              : "The link is valid, but this scenario was saved in a newer format we can't show here."
          }
        />
      </main>
    );
  }

  const { name, metrics, portfolioDaily, tinyBaseDays, strategyNames, isMixed, periodsPerYear, recordPeriodsPerYear, leveraged, leftOut } =
    resolved;

  // EquityChart needs cumulative-WEALTH form (start ~1.0). The engine's
  // `equity_curve` is cumulative RETURN (0.18 = +18%); convert via `+1` then
  // brand with toWealth (24-RESEARCH / Pitfall 1). The benchmark overlay is the
  // BTC close LEVEL (`btcLevelsFromCloses`, Phase 169.4 D-66: never compounded
  // returns), shown when the closes are available. It is based on the last
  // close on or before the scenario's first date (169.4 review WR-01), so BTC
  // starts at 1.0 with the portfolio, not at the served series' first close.
  const scenarioWealth = toWealth(
    metrics.equity_curve.map((p) => ({ date: p.date, value: p.value + 1 })),
  );
  const btcWealth =
    btc !== null ? btcLevelsFromCloses(btc.prices, portfolioDaily[0]?.date) : undefined;

  // 194.1 (census B4), 194 D-04 as superseded by D-15 — the shared link prints the
  // verdict the owner's composer prints for the same blend. ONE blend record, built
  // from the composer's `blendRecord` inputs: the blend's overlapping window, its
  // observation count and the resolved basis (`periodsPerYear` already applies the
  // any-crypto-leg rule, so the crypto flag is never recomputed here). A saved
  // blend's total record IS its window. CAGR, Volatility, Sharpe and Sortino read
  // `gatedValue`; Total return, Max drawdown and Avg |ρ| are never gated.
  const blendRecord = figureRecord({
    seriesStart: metrics.effective_start,
    seriesEnd: metrics.effective_end,
    headlineSince: null,
    observations: metrics.n,
    periodsPerYear: recordPeriodsPerYear,
  });
  const blendGateState = gateAnnualized(blendRecord);
  // ONE muted caption: the withheld reason or the short-track note. Absent for a
  // full record, an unknown record and an empty blend (nothing to explain).
  const blendGateNote =
    metrics.n <= 0
      ? null
      : blendGateState === "withheld"
        ? withheldReason("blend", blendRecord)
        : blendGateState === "short" && blendRecord.spanDays != null
          ? shortTrackNote("blend", blendRecord.spanDays)
          : null;

  // 311 D-04 — a selected strategy that is not in the figures is said, never silent.
  const leftOutParts = [
    ...leftOut.names,
    ...(leftOut.unnamed > 0
      ? [
          `${leftOut.unnamed} ${leftOut.unnamed === 1 ? "strategy" : "strategies"} with no published returns`,
        ]
      : []),
  ];

  // KPI strip — RETURN / PERCENTAGE form only. No USD, no AUM. Null/non-finite
  // metrics render the em-dash "—" via the shared formatters (never a 0).
  const kpis: Array<{ label: string; value: string; term?: TermKey }> = [
    { label: "Total return", value: formatPercent(metrics.twr) },
    { label: "CAGR", term: "cagr", value: formatPercent(gatedValue(metrics.cagr, blendGateState)) },
    { label: "Volatility", term: "volatility", value: formatPercent(gatedValue(metrics.volatility, blendGateState)) },
    { label: "Sharpe", term: "sharpe", value: formatNumber(gatedValue(metrics.sharpe, blendGateState)) },
    { label: "Sortino", term: "sortino", value: formatNumber(gatedValue(metrics.sortino, blendGateState)) },
    { label: "Max drawdown", term: "max_drawdown", value: formatPercent(metrics.max_drawdown) },
    { label: "Avg |ρ|", term: "avg_abs_correlation", value: formatNumber(metrics.avg_pairwise_correlation) },
  ];

  return (
    <main className="mx-auto max-w-4xl px-4 py-12">
      {/* Header — scenario NAME only (Instrument Serif). NEVER the allocator
          identity. Persistent PROJECTED framing directly beneath. */}
      <header className="border-b border-border pb-6">
        <h1 className="font-serif text-fixed-28 leading-tight text-text-primary md:text-4xl">
          {name}
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span
            data-testid="scenario-projected-badge"
            className="inline-flex items-center rounded-sm border border-text-muted px-2 py-0.5 text-fixed-10 uppercase tracking-wide font-semibold text-text-muted"
          >
            {PROJECTED_LABEL}
          </span>
        </div>
        <p className="mt-2 text-sm text-text-secondary">
          Shared scenario · {PROJECTED_LABEL}
        </p>
        <p className="mt-1 text-xs text-text-muted">{methodologyLine(metrics.n)}</p>
        {/* PRESENT-03 — a MIXED draft (persisted book members + catalog adds)
            can only be computed on its catalog legs here; this quiet one-line
            honesty caption says so. Renders in the muted note register only —
            never an emphasis/warning color, no role (static prose). */}
        {isMixed && (
          <p data-testid="scenario-mixed-caption" className="mt-1 text-xs text-text-muted">
            computed from this scenario&apos;s catalog strategies only
          </p>
        )}
        {leftOutParts.length > 0 && (
          <p data-testid="scenario-left-out-caption" className="mt-1 text-xs text-text-muted">
            Not included in these figures: {leftOutParts.join(", ")}
          </p>
        )}
        {/* LEV-02 (round-2 H-1) — the owner saved per-strategy leverage WITH this
            scenario, so the projection above is run at those multipliers. Label
            the modeled state (mirrors the composer's leverage caveat): a
            leveraged track is a what-if, not a realized record. Quiet muted-note
            register, static prose, no warning color/role. */}
        {leveraged && (
          <p data-testid="scenario-leverage-caption" className="mt-1 text-xs text-text-muted">
            modeled with per-strategy leverage — daily returns scaled by the saved
            multipliers; excludes borrow / funding cost
          </p>
        )}
      </header>

      {/* KPI strip — return/percentage form, em-dash on degenerate. */}
      <section className="mt-8" aria-label="Projected metrics">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4 lg:grid-cols-7">
          {kpis.map((k) => (
            <div key={k.label} className="bg-surface px-4 py-3">
              <div className="text-fixed-11 uppercase tracking-wide text-text-muted">
                {k.term ? <Term k={k.term}>{k.label}</Term> : k.label}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-text-primary">
                {k.value}
              </div>
            </div>
          ))}
        </div>
        {blendGateNote !== null && (
          <p
            data-testid="scenario-share-figure-gate-note"
            className="mt-2 text-fixed-11 text-text-muted"
          >
            {blendGateNote}
          </p>
        )}
      </section>

      {/* Projected equity curve (+ BTC benchmark overlay when available). */}
      <section className="mt-8" aria-label="Projected equity curve">
        <h2 className="mb-3 text-sm font-semibold text-text-primary">
          Projected equity curve
        </h2>
        <EquityChart
          equityDailyPoints={scenarioWealth}
          scenarioSeries={scenarioWealth}
          benchmark={btcWealth}
        />
      </section>

      {/* vs BTC active-return section — its own three honest empty states +
          em-dash on degenerate; return form only. */}
      <Card className="mt-8">
        <ScenarioBenchmarkSection
          portfolioDaily={portfolioDaily}
          btc={btc}
          tinyBaseDays={tinyBaseDays}
          // Phase 84 (BLEND-01): ride the SAME basis the projection used, so the
          // vs-BTC TE/IR/alpha risk math matches the KPI strip's clock.
          periodsPerYear={periodsPerYear}
          recordPeriodsPerYear={recordPeriodsPerYear}
          foldsWeekends={metrics.folds_weekends}
        />
      </Card>

      {/* Pairwise correlation — its own <2-strategy / <10-day honest empty
          states (never a 1×1 grid / fabricated number). */}
      <Card className="mt-8">
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-text-primary">
            Pairwise correlation
          </h2>
          <p className="mt-0.5 text-xs text-text-muted">
            Computed from the scenario&apos;s daily returns. Teal = diversifying,
            orange = concentrated.
          </p>
        </div>
        <CorrelationHeatmap
          correlationMatrix={metrics.correlation_matrix}
          strategyNames={strategyNames}
          overlappingDays={metrics.n}
          avgAbsCorrelation={metrics.avg_pairwise_correlation}
        />
      </Card>
    </main>
  );
}
