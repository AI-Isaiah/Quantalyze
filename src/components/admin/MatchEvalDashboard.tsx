"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ScopedBanner } from "@/components/ui/ScopedBanner";
import { venueOutageMessage } from "@/components/admin/match/venueOutageCopy";
import { matchMissReasonLabel } from "@/lib/display-labels";
import { formatDay } from "@/lib/utils";

interface WeeklyRow {
  week_start: string;
  intros: number;
  hits_top_3: number;
  hits_top_10: number;
  hit_rate_top_3: number;
  hit_rate_top_10: number;
}

interface MissedRow {
  allocator_id: string;
  strategy_id: string;
  allocator_name: string;
  strategy_name: string;
  created_at: string;
  rank_if_any: number | null;
  reason: string;
}

interface EvalMetrics {
  window_days: number;
  intros_shipped: number;
  hits_top_3: number;
  hits_top_10: number;
  hit_rate_top_3: number;
  hit_rate_top_10: number;
  weekly: WeeklyRow[];
  missed: MissedRow[];
}

// docs/runbooks/match-engine.md: 20+ intros, 40% top-3 and 5+ conversions. This page
// has no conversion count, so it never says the gate is passed: when the two
// conditions it can measure hold, it says what is left to check.
const GATE_HIT_RATE = 0.4;
const GATE_INTROS = 20;

interface MatchEvalDashboardProps {
  /**
   * When set, scopes all metrics queries to allocators tagged into the
   * given partner pilot (migration 016). The dashboard also renders a
   * prominent teal-accented filter banner so the founder can never
   * accidentally demo unfiltered data that appears filtered.
   */
  partnerTag?: string;
}

export function MatchEvalDashboard({ partnerTag }: MatchEvalDashboardProps = {}) {
  const [metrics, setMetrics] = useState<EvalMetrics | null>(null);
  const [lookback, setLookback] = useState(28);
  // react-hooks/set-state-in-effect: the fetch runs inside the effect and sets
  // state only after an await, behind a per-effect `cancelled` flag. The
  // visible loading / error state is derived from the request key
  // (`lookback|partnerTag|attempt`) compared with the key of the last settled
  // request, so a dependency change shows the spinner with no synchronous
  // setState in the effect. Retry bumps `attempt`.
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{
    key: string;
    error: string | null;
  } | null>(null);
  const requestKey = `${lookback}|${partnerTag ?? ""}|${attempt}`;
  const loading = settled?.key !== requestKey;
  const error = settled && !loading ? settled.error : null;

  useEffect(() => {
    let cancelled = false;
    async function run() {
      let data: EvalMetrics | null = null;
      let succeeded = false;
      let message: string | null = null;
      try {
        const params = new URLSearchParams({ lookback_days: String(lookback) });
        if (partnerTag) params.set("partner_tag", partnerTag);
        const res = await fetch(`/api/admin/match/eval?${params.toString()}`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          // 140.3-11 / TS-18 — a 424 is CALLER'S EXCHANGE (STATUS_CONTRACT §1,
          // obligation O-1). The SAME arm as `AllocatorMatchQueue`, delivered in
          // the SAME commit and reading the SAME sentence from one module: these
          // two components are the two members of this class, and closing one
          // while reporting the class done is this programme's signature failure.
          //
          // `dependency` comes from the ROUTE's flat `{error, dependency}` body,
          // which the route extracted through `seamDependencyName` (slug-shaped,
          // and never one of OUR service dependencies). The `typeof` guard is the
          // second half of that check. It is `null` for the FLAT 424 shape, which
          // carries no dependency at all, and the copy then names no venue rather
          // than inventing one.
          if (res.status === 424) {
            const dependency =
              typeof body.dependency === "string" ? body.dependency : null;
            throw new Error(venueOutageMessage(dependency));
          }
          throw new Error(body.error || "Failed to load metrics");
        }
        data = await res.json();
        succeeded = true;
      } catch (err) {
        message = err instanceof Error ? err.message : "Unknown error";
      }
      if (cancelled) return;
      if (succeeded) setMetrics(data);
      setSettled({ key: requestKey, error: message });
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [lookback, partnerTag, requestKey]);

  if (loading) {
    return (
      <Card className="text-center py-10">
        <p className="text-small text-text-muted">Loading eval metrics...</p>
      </Card>
    );
  }
  if (error) {
    return (
      <Card className="border-negative/40">
        <p className="text-small text-negative">{error}</p>
        <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}
          className="mt-3"
        >
          Retry
        </Button>
      </Card>
    );
  }
  if (!metrics) return null;

  return (
    <div className="space-y-6">
      {/* Filter banner — always rendered so the founder can never confuse a
          filtered and an unfiltered view. When scoped to a partner pilot we
          use the accent-teal left border; otherwise we render an equally
          prominent neutral banner confirming "no filter". Trust breakage is
          catastrophic if we ever ship a subtle text-only version of this.
          Structure is enforced by <ScopedBanner> — both branches are the
          same component, so the filtered/unfiltered symmetry cannot drift. */}
      <div role="status" aria-live="polite">
        {partnerTag ? (
          <ScopedBanner
            tone="accent"
            title={
              <>
                Filtered to partner pilot:{" "}
                <span className="font-mono text-accent">{partnerTag}</span>
              </>
            }
            subtitle={
              <>
                Hit rate scoped to allocators tagged{" "}
                <span className="font-mono">{partnerTag}</span>. Intros shipped:{" "}
                <span className="font-metric tabular-nums text-text-primary">
                  {metrics.intros_shipped}
                </span>
              </>
            }
          />
        ) : (
          <ScopedBanner
            tone="neutral"
            title="Showing all allocators (no filter)"
            subtitle={
              <>
                Unscoped view. Use{" "}
                <Link
                  href="/admin/partner-import"
                  className="text-accent hover:text-accent-hover"
                >
                  partner import
                </Link>{" "}
                to spin up a pilot and scope this dashboard.
              </>
            }
          />
        )}
      </div>

      {/* Nav breadcrumb */}
      <nav className="flex items-center gap-2 text-small text-text-muted">
        <Link href="/admin/match" className="hover:text-text-primary">
          Match queue
        </Link>
        <span>/</span>
        <span className="text-text-primary">Eval</span>
      </nav>

      {/* Lookback selector */}
      <div className="flex items-center gap-2">
        <span className="text-caption text-text-muted">Window:</span>
        {[7, 28, 90].map((n) => (
          <button
            key={n}
            onClick={() => setLookback(n)}
            className={`rounded-md border px-3 py-1.5 text-caption font-mono uppercase tracking-wider transition-colors ${
              lookback === n
                ? "border-accent bg-accent/10 text-accent"
                : "border-border bg-surface text-text-secondary hover:border-border-focus"
            }`}
          >
            {n}d
          </button>
        ))}
      </div>

      {/* KPI row with hairline dividers */}
      <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-border border-y border-border">
        <Kpi
          label="Intros shipped"
          value={metrics.intros_shipped.toString()}
          subtitle={`Last ${metrics.window_days} days`}
        />
        <Kpi
          label="Hit rate top-3"
          value={`${(metrics.hit_rate_top_3 * 100).toFixed(0)}%`}
          subtitle={`${metrics.hits_top_3} / ${metrics.intros_shipped}`}
        />
        <Kpi
          label="Hit rate top-10"
          value={`${(metrics.hit_rate_top_10 * 100).toFixed(0)}%`}
          subtitle={`${metrics.hits_top_10} / ${metrics.intros_shipped}`}
        />
        <Kpi
          label="Graduation gate"
          value={
            metrics.hit_rate_top_3 >= GATE_HIT_RATE && metrics.intros_shipped >= GATE_INTROS
              ? "Check conversions"
              : "Not yet"
          }
          subtitle={`${metrics.intros_shipped} of ${GATE_INTROS} intros · top-3 ${(metrics.hit_rate_top_3 * 100).toFixed(1)}% of 40% · 5 conversions, not counted here`}
        />
      </div>

      {/* Weekly breakdown (text table instead of a chart for v1) */}
      {metrics.weekly.length > 0 && (
        <Card>
          <h2 className="text-body font-semibold text-text-primary mb-3">
            Weekly hit rate
          </h2>
          <table className="w-full">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="py-2 text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Week
                </th>
                <th className="py-2 text-right text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Intros
                </th>
                <th className="py-2 text-right text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Hits top-3
                </th>
                <th className="py-2 text-right text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Hit rate
                </th>
              </tr>
            </thead>
            <tbody>
              {metrics.weekly.map((w) => (
                <tr key={w.week_start} className="border-b border-border">
                  <td className="py-2 text-small font-mono text-text-primary whitespace-nowrap">
                    {formatDay(w.week_start)}
                  </td>
                  <td className="py-2 text-small text-right font-mono tabular-nums text-text-primary">
                    {w.intros}
                  </td>
                  <td className="py-2 text-small text-right font-mono tabular-nums text-text-primary">
                    {w.hits_top_3}
                  </td>
                  <td className="py-2 text-small text-right font-mono tabular-nums text-text-primary">
                    {(w.hit_rate_top_3 * 100).toFixed(0)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Missed intros */}
      {metrics.missed.length > 0 && (
        <Card>
          <h2 className="text-body font-semibold text-text-primary mb-1">
            Intros the algorithm missed
          </h2>
          <p className="text-caption text-text-muted mb-3">
            These are intros you shipped where the strategy wasn&apos;t in the
            top-3 of the most recent batch. Use this list to tune the mandate or
            retrain the engine over time.
          </p>
          <table className="w-full">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="py-2 text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Date
                </th>
                <th className="py-2 text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Allocator
                </th>
                <th className="py-2 text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Strategy
                </th>
                <th className="py-2 text-right text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Rank
                </th>
                <th className="py-2 text-micro uppercase tracking-wider text-text-muted font-semibold">
                  Why
                </th>
              </tr>
            </thead>
            <tbody>
              {metrics.missed.map((m) => (
                <tr
                  key={`${m.allocator_id}-${m.strategy_id}-${m.created_at}`}
                  className="border-b border-border"
                >
                  <td className="py-2 text-caption font-mono text-text-muted whitespace-nowrap">
                    {formatDay(m.created_at)}
                  </td>
                  <td className="py-2 text-caption text-text-secondary">
                    {m.allocator_name}
                  </td>
                  <td className="py-2 text-caption text-text-secondary">
                    {m.strategy_name}
                  </td>
                  <td className="py-2 text-caption text-right font-mono text-text-primary">
                    {m.rank_if_any ?? "—"}
                  </td>
                  <td className="py-2 text-caption text-text-muted">
                    {matchMissReasonLabel(m.reason)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {metrics.intros_shipped === 0 && (
        <Card className="text-center py-10">
          <h3 className="text-body font-semibold text-text-primary">
            Your hit-rate dashboard isn&rsquo;t ready yet
          </h3>
          <p className="mt-2 text-small text-text-secondary max-w-lg mx-auto">
            Ship 5+ introductions from the Match Queue and this view will
            compare the algorithm&rsquo;s ranking to the intros you actually
            sent — so you can see where the signal holds up and where the
            model is blind.
          </p>
          <p className="mt-1 text-caption text-text-muted">
            Intros shipped in the last {metrics.window_days} days:{" "}
            <span className="font-mono tabular-nums text-text-primary">
              {metrics.intros_shipped}
            </span>
          </p>
          <div className="mt-4">
            <Link
              href="/admin/match"
              className="inline-flex items-center text-small font-medium text-accent hover:text-accent-hover"
            >
              Open the Match Queue →
            </Link>
          </div>
        </Card>
      )}
    </div>
  );
}

function Kpi({ label, value, subtitle }: { label: string; value: string; subtitle: string }) {
  return (
    <div className="px-4 py-4">
      <p className="text-micro uppercase tracking-wider text-text-muted font-medium">
        {label}
      </p>
      <p className="mt-1 font-mono tabular-nums text-h3 text-text-primary">
        {value}
      </p>
      <p className="mt-1 text-caption text-text-muted">{subtitle}</p>
    </div>
  );
}
