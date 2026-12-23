"use client";

import { useMemo } from "react";
import { z } from "zod";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { normalizeDailyReturns, type DailyPoint } from "@/lib/portfolio-math-utils";
import { PEARSON_MIN_OVERLAP, pearson } from "@/lib/return-stats";
import { formatFixedSigned } from "@/lib/factsheet/display-sign";
import { withWidgetBoundary, type BaseWidgetProps } from "../lib/widget-boundary";
import { riskWidgetDataSchema } from "../lib/widget-data";

// ---------------------------------------------------------------------------
// Correlation Matrix Widget
//
// Reads data.analytics?.correlation_matrix if available, otherwise computes
// pairwise Pearson correlations from strategy daily returns. Rendered as an
// HTML table with teal (positive) / red (negative) / white (neutral) cells
// and a color legend gradient bar below.
//
// A correlation that cannot be measured (a flat or constant-yield leg, fewer
// than 2 aligned points, or a missing precomputed cell) is null and renders
// "—" on the neutral background with the title "Insufficient data", as the
// /compare matrix does (founder decision D7, 2026-09-26; the G11.E.5 contract:
// "no correlation" and "correlation cannot be measured" are different
// answers). It used to read "0.00", which says "uncorrelated".
// ---------------------------------------------------------------------------

/** The neutral cell background: white, the colour a 0 correlation also maps to. */
const NEUTRAL_BG = "rgb(255,255,255)";
const NEUTRAL_FG = "#1A1A2E";

/** Map correlation value [-1, 1] to a CSS color. */
function correlationColor(v: number): string {
  const clamped = Math.max(-1, Math.min(1, v));
  if (clamped >= 0) {
    // white → teal
    const t = clamped;
    const r = Math.round(255 - (255 - 27) * t);
    const g = Math.round(255 - (255 - 107) * t);
    const b = Math.round(255 - (255 - 90) * t);
    return `rgb(${r},${g},${b})`;
  } else {
    // white → red
    const t = -clamped;
    const r = Math.round(255 - (255 - 220) * t);
    const g = Math.round(255 - (255 - 38) * t);
    const b = Math.round(255 - (255 - 38) * t);
    return `rgb(${r},${g},${b})`;
  }
}

/** Pick text color for contrast on the cell background. */
function textColorForCorr(v: number): string {
  return Math.abs(v) > 0.5 ? "#FFFFFF" : "#1A1A2E";
}

/**
 * Phase 169.4 D-75: a matrix row/column. `id` is the strategy's (or connected
 * key's) stable id and is the React key; `name` is the FULL display label, the
 * visible text and the `title`. Names are never cut in code: the header and
 * row-label cells truncate with CSS (`truncate` + `maxWidth`) and keep the full
 * name as the title. A code-side cut collapsed two keys on one exchange
 * ("Binance — Main" / "Binance — Hedge") into one name and one React key.
 */
interface Label {
  id: string;
  name: string;
}

interface StrategyReturns extends Label {
  // M-0215: keep dates so pairwise correlation aligns same-day returns.
  // normalizeDailyReturns returns date-sorted points, so `dates` is sorted.
  dates: string[];
  dateMap: Map<string, number>;
}

/**
 * M-0215: extract the two return arrays for a strategy pair restricted to the
 * dates BOTH strategies report, in a single shared order — so `pearson`
 * correlates same-calendar-day returns instead of pairing by raw array index
 * (which mis-correlates whenever two strategies have different start dates or
 * gaps). Mirrors RiskDecomposition.buildCovMatrix's common-date alignment.
 */
function alignedPair(
  a: StrategyReturns,
  b: StrategyReturns,
): [number[], number[]] {
  const av: number[] = [];
  const bv: number[] = [];
  for (const d of a.dates) {
    const bVal = b.dateMap.get(d);
    if (bVal !== undefined) {
      av.push(a.dateMap.get(d)!);
      bv.push(bVal);
    }
  }
  return [av, bv];
}

/** Shared contract plus the keys `bookRiskInput` found with capital and no returns. */
const correlationMatrixDataSchema = riskWidgetDataSchema
  .extend({
    decompositionExcluded: z.object({ noReturns: z.array(z.string()) }).optional(),
  })
  .loose(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: read-only widget render contract (withWidgetBoundary display), never spread into a write

function CorrelationMatrixInner({
  data,
}: { data: z.infer<typeof correlationMatrixDataSchema> } & BaseWidgetProps) {
  const { names, matrix } = useMemo(() => {
    // Try pre-computed correlation matrix
    const precomputed = data.analytics?.correlation_matrix;
    if (precomputed && typeof precomputed === "object") {
      const keys = Object.keys(precomputed);
      if (keys.length > 0) {
        const m: (number | null)[][] = keys.map((row) =>
          keys.map((col) => {
            const v = (precomputed as Record<string, Record<string, number>>)[row]?.[col];
            // A missing or non-finite precomputed cell is the same absence (D7).
            return typeof v === "number" && Number.isFinite(v) ? v : null;
          }),
        );
        // Build name map from strategies
        const nameMap: Record<string, string> = {};
        if (data?.strategies && Array.isArray(data.strategies)) {
          for (const s of data.strategies) {
            const id = s?.strategy_id ?? s?.strategy?.id;
            // D-09: alias, then the name, then the codename. The payload nulls
            // `name` upstream for a strategy the viewer cannot see (D-17).
            const name =
              s?.alias ?? (s?.strategy?.name?.trim() || undefined) ?? s?.strategy?.codename;
            if (id && name) nameMap[id] = name;
          }
        }
        const n: Label[] = keys.map((k) => ({ id: k, name: nameMap[k] ?? "Unnamed strategy" }));
        return { names: n, matrix: m };
      }
    }

    // Compute from daily returns
    const strategies: StrategyReturns[] = [];
    if (data?.strategies && Array.isArray(data.strategies)) {
      for (const [idx, s] of data.strategies.entries()) {
        const dr = normalizeDailyReturns(
          s?.strategy?.strategy_analytics?.daily_returns,
        );
        if (dr.length > 0) {
          // D-09: alias, then the name, then the codename (see the precomputed
          // path above); the payload nulls `name` upstream for a hidden strategy.
          const name =
            s?.alias ??
            (s?.strategy?.name?.trim() || undefined) ??
            s?.strategy?.codename ??
            "Unnamed strategy";
          // The row index backs a row with no id, so a key is never shared.
          const id = s?.strategy_id ?? s?.strategy?.id ?? `row-${idx}`;
          const dates: string[] = [];
          const dateMap = new Map<string, number>();
          for (const d of dr as DailyPoint[]) {
            dates.push(d.date);
            dateMap.set(d.date, d.value);
          }
          strategies.push({ id, name, dates, dateMap });
        }
      }
    }

    if (strategies.length === 0) return { names: [] as Label[], matrix: [] as (number | null)[][] };

    const n = strategies.length;
    const m: (number | null)[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        if (i === j) return 1;
        const [av, bv] = alignedPair(strategies[i], strategies[j]);
        // The shared pearson answers null when a leg has no real dispersion
        // (an exact constant, or a compounding constant yield's float residue)
        // or the overlap is under 2 points; the cell keeps that null (D7).
        return pearson(av, bv);
      }),
    );
    return {
      names: strategies.map((s): Label => ({ id: s.id, name: s.name })),
      matrix: m,
    };
  }, [data]);

  if (names.length === 0) {
    return (
      <div
        className="flex h-full items-center justify-center text-sm"
        style={{ color: "#64748B" }}
      >
        No correlation data available
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="correlation-matrix">
      <ResponsiveTable label="Correlation matrix">
        <table className="w-full border-collapse text-center" style={{ fontSize: 11 }}>
          <thead>
            <tr>
              <th className="p-1" />
              {names.map((n) => (
                <th
                  key={n.id}
                  className="truncate p-1 font-sans font-medium"
                  style={{ color: "#4A5568", maxWidth: 80 }}
                  title={n.name}
                >
                  {n.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.map((row, i) => (
              <tr key={names[i].id}>
                <td
                  className="truncate p-1 text-right font-sans font-medium"
                  style={{ color: "#4A5568", maxWidth: 80 }}
                  title={names[i].name}
                >
                  {names[i].name}
                </td>
                {row.map((val, j) =>
                  val === null ? (
                    <td
                      key={`${i}-${j}`}
                      className="p-1 font-metric tabular-nums"
                      data-testid="corr-cell"
                      style={{
                        backgroundColor: NEUTRAL_BG,
                        color: NEUTRAL_FG,
                        minWidth: 40,
                        borderRadius: 2,
                      }}
                      title="Insufficient data"
                      aria-label={`${names[i].name} and ${names[j].name}: no data`}
                    >
                      —
                    </td>
                  ) : (
                    <td
                      key={`${i}-${j}`}
                      className="p-1 font-metric tabular-nums"
                      data-testid="corr-cell"
                      style={{
                        backgroundColor: correlationColor(val),
                        color: textColorForCorr(val),
                        minWidth: 40,
                        borderRadius: 2,
                      }}
                      aria-label={`${names[i].name} and ${names[j].name}: ${formatFixedSigned(val, { dp: 2 })} correlation`}
                    >
                      {formatFixedSigned(val, { dp: 2 })}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>

      {/* Color legend */}
      <div className="flex items-center gap-2 px-1">
        <span className="font-metric text-fixed-10" style={{ color: "#64748B" }}>
          -1.0
        </span>
        <div
          className="h-3 flex-1 rounded"
          style={{
            background: "linear-gradient(to right, rgb(220,38,38), rgb(255,255,255) 50%, rgb(27,107,90))",
          }}
        />
        <span className="font-metric text-fixed-10" style={{ color: "#64748B" }}>
          +1.0
        </span>
      </div>

      {/* 288 FQ-2: one strategy has no pair, so the matrix is its own 1.00 and nothing else. */}
      {names.length === 1 && !data.decompositionExcluded?.noReturns.length && (
        <p className="text-caption text-text-secondary">
          {`Correlations appear once your allocation holds a second strategy. Each pair needs at least ${PEARSON_MIN_OVERLAP} overlapping days of returns.`}
        </p>
      )}
    </div>
  );
}

// B21: validate `data` against the shared risk-widget contract + contain throws.
export const CorrelationMatrix = withWidgetBoundary(
  correlationMatrixDataSchema,
  CorrelationMatrixInner,
  { area: "correlation-matrix" },
);
