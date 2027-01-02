import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import type { DailyPoint } from "@/lib/portfolio-math-utils";
import { computeExpectedShortfall, computeVaR } from "@/lib/portfolio-stats";

/** A day counts as a large loss below this return. */
export const LARGE_LOSS = -0.02;

export type OneDayRisk = {
  days: number;
  /** "19 of 20" and "99 of 100" where the record bears it out, else the days counted. */
  better95: string;
  better99: string;
  var95: number;
  var99: number;
  /** Null below `CVAR_MIN_OBS` days of the whole record (Phase 236 FIG-03). */
  cvar95: number | null;
  worst: DailyPoint;
  /** The days that lost more than 2%, the worst first. */
  largeLosses: DailyPoint[];
};

/** How many days were better than the figure: "19 of 20" where that is the share, else the count. */
function better(values: number[], figure: number, share: 95 | 99): string {
  const n = values.filter((v) => v > figure).length;
  if (Math.round((n / values.length) * 100) !== share) return `${n} of ${values.length}`;
  return share === 95 ? "19 of 20" : "99 of 100";
}

/** What one day can lose, from the whole record. Null under 10 days: too few to rank. */
export function oneDayRisk(returns: ReadonlyArray<DailyPoint>): OneDayRisk | null {
  const values = returns.map((d) => d.value);
  if (values.length < 10) return null;
  const var95 = computeVaR(values, 0.95);
  const var99 = computeVaR(values, 0.99);
  return {
    days: values.length,
    better95: better(values, var95, 95),
    better99: better(values, var99, 99),
    var95,
    var99,
    cvar95: values.length >= CVAR_MIN_OBS ? computeExpectedShortfall(values, 0.95) : null,
    worst: returns.reduce((a, b) => (b.value < a.value ? b : a)),
    largeLosses: returns.filter((d) => d.value < LARGE_LOSS).sort((a, b) => a.value - b.value),
  };
}
