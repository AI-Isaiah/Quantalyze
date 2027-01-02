"use client";

import type { ExposureSnapshot, HoldingClass } from "@/lib/portfolio-exposure";
import { Card } from "@/components/ui/Card";
import { formatUsd } from "@/lib/dollar-validation";
import { formatDay } from "@/lib/utils";
import { CHART_ACCENT } from "@/components/charts/chart-tokens";

/**
 * PI-01 — Exposure by asset class (99-UI-SPEC § Widget 1).
 *
 * A segmented horizontal composition bar + KPI strip (GROSS/NET/LONG/SHORT/CASH)
 * — NOT a donut (the class dimension has exactly two values, D-P1, and a
 * single-class book would render a misleading full circle).
 *
 * Phase 198 (ROUTE-08, LEAN-06): cash rows are not exposure, so Gross, Net, Long,
 * Short and the bar exclude them (the snapshot already does) and the fifth cell,
 * Cash, prints the cash total, `—` when no cash row was read. The per-slice
 * drilldown table is gone: it re-listed every position the Positions tables
 * list. Every money value prints with `formatUsd` (whole dollars), so one figure
 * never reads in two formats on this card.
 * Pure CSS: no chart library, no data fetching. Consumes a plain `ExposureSnapshot`
 * prop; the data-contract types are imported TYPE-ONLY so the server Supabase
 * client that `@/lib/portfolio-exposure` pulls in never crosses into the client
 * bundle (T-99-01).
 *
 * DESIGN.md lock: long/short DIRECTION is never colored red/green — semantic
 * P&L colors stay reserved for gains/losses. NET carries its sign in the number
 * plus a muted "net long / net short / flat" caption instead.
 */

// Neutral navy for the derivative segment (99-UI-SPEC § Color). Deliberately a
// LOCAL const — src/components/charts/** is the design-lint-exempt frozen glob,
// so this non-semantic categorical color must NOT be added to chart-tokens.ts.
const DERIVATIVE_COLOR = "#0F172A";

const CLASS_ORDER: HoldingClass[] = ["spot", "derivative"];
const CLASS_LABEL: Record<HoldingClass, string> = {
  spot: "Spot",
  derivative: "Derivatives",
};
const CLASS_COLOR: Record<HoldingClass, string> = {
  spot: CHART_ACCENT,
  derivative: DERIVATIVE_COLOR,
};

/**
 * The card's read-day stamp (Phase 170.4, D-01). The keys behind the card may
 * have been read on different days, so it names the newest day, or the range
 * from the oldest to the newest. With no read day it names nothing: a stamp is
 * a claim about a date, and an absent date is never replaced by an invented one.
 */
function readDayStamp(snapshot: ExposureSnapshot): string | null {
  if (snapshot.asof === null) return null;
  if (snapshot.oldestAsof === null || snapshot.oldestAsof === snapshot.asof) {
    return `as of ${formatDay(snapshot.asof)}`;
  }
  return `as of ${formatDay(snapshot.oldestAsof)} to ${formatDay(snapshot.asof)}`;
}

export function ExposureByClass({ snapshot }: { snapshot: ExposureSnapshot | null }) {
  // Honest-empty (snapshot === null → the latest per-key read holds no position).
  // The AttributionBar empty-card idiom. No date window is claimed: the per-key
  // reader keeps a quiet key's last read, so "older snapshots are hidden" would
  // be false. A read ERROR is NOT an empty state — it propagates to
  // allocations/error.tsx; the widget only renders the data it is given.
  if (snapshot === null) {
    return (
      <div className="rounded-lg border border-border bg-surface px-4 py-8 text-center">
        <p className="text-small text-text-muted">No current positions.</p>
        <p className="text-explanation text-text-muted">
          Exposure appears once a key&apos;s latest sync reads a position.
        </p>
      </div>
    );
  }
  const stamp = readDayStamp(snapshot);

  const gross = snapshot.totalGrossUsd;
  const net = snapshot.totalNetUsd;
  // D-P2 signed math, derived from the slices (no invented data): LONG is the
  // sum of positive signed values, SHORT the magnitude of the negative ones.
  const long = snapshot.slices.reduce((a, s) => (s.signedValueUsd > 0 ? a + s.signedValueUsd : a), 0);
  const short = snapshot.slices.reduce((a, s) => (s.signedValueUsd < 0 ? a - s.signedValueUsd : a), 0);
  const netCaption = net > 0 ? "net long" : net < 0 ? "net short" : "flat";

  const classGross: Record<HoldingClass, number> = { spot: 0, derivative: 0 };
  for (const s of snapshot.slices) classGross[s.holdingType] += s.valueUsd;
  const sharePct = (cls: HoldingClass) => (gross > 0 ? (classGross[cls] / gross) * 100 : 0);
  const present = CLASS_ORDER.filter((cls) => classGross[cls] > 0);

  return (
    <Card padding="sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-h3 font-semibold text-text-primary max-sm:text-h2 max-sm:leading-tight">Exposure by asset class</h3>
        {stamp !== null && (
          <span className="text-micro font-mono text-text-muted">{stamp}</span>
        )}
      </div>

      {/* KPI strip — GROSS / NET / LONG / SHORT / CASH. No color on direction.
          Five cells wrap onto a second row in a narrow container (no sideways scroll). */}
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-4">
        <KpiCell testid="kpi-gross" label="Gross exposure" value={gross} />
        <div>
          <p className="text-micro uppercase tracking-wider text-text-muted">Net exposure</p>
          <p data-testid="kpi-net" className="text-h3 font-semibold font-metric text-text-primary">
            {formatUsd(net)}
          </p>
          <p data-testid="net-caption" className="text-explanation text-text-muted">
            {netCaption}
          </p>
        </div>
        <KpiCell testid="kpi-long" label="Long" value={long} />
        <KpiCell testid="kpi-short" label="Short" value={short} />
        <KpiCell testid="kpi-cash" label="Cash" value={snapshot.cashUsd} />
      </div>

      {/* Composition bar — one segment per PRESENT class, share of gross. */}
      <div
        role="img"
        aria-label={`Gross exposure split: Spot ${sharePct("spot").toFixed(1)}%, Derivatives ${sharePct("derivative").toFixed(1)}%`}
        className="mt-4 flex h-3 w-full overflow-hidden rounded-sm bg-track"
      >
        {present.map((cls, i) => (
          <div
            key={cls}
            data-testid={`exposure-segment-${cls}`}
            className={i > 0 ? "border-l border-white" : undefined}
            style={{ width: `${sharePct(cls)}%`, backgroundColor: CLASS_COLOR[cls] }}
          />
        ))}
      </div>

      {/* Legend — ALWAYS both classes; an absent class reads "· —" (muted). */}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {CLASS_ORDER.map((cls) => {
          const isPresent = classGross[cls] > 0;
          const valueStr = isPresent
            ? `${formatUsd(classGross[cls])} (${sharePct(cls).toFixed(1)}%)`
            : "—";
          return (
            <div
              key={cls}
              data-testid={`legend-${cls}`}
              className={`flex items-center gap-1 ${isPresent ? "" : "text-text-muted"}`}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: CLASS_COLOR[cls] }}
              />
              <span className="text-small">{CLASS_LABEL[cls]}</span>
              <span className="text-small font-metric">{` · ${valueStr}`}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function KpiCell({
  testid,
  label,
  value,
}: {
  testid: string;
  label: string;
  /** `formatUsd` prints `—` for null, so an unread value is never a zero. */
  value: number | null;
}) {
  return (
    <div>
      <p className="text-micro uppercase tracking-wider text-text-muted">{label}</p>
      <p data-testid={testid} className="text-h3 font-semibold font-metric text-text-primary">
        {formatUsd(value)}
      </p>
    </div>
  );
}
