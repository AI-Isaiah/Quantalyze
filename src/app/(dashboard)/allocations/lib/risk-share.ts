import type { StrategyRow } from "@/lib/aum-breakdown";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import { mean, normalizeDailyReturns } from "@/lib/portfolio-math-utils";
import { computeRiskDecomposition } from "@/lib/portfolio-stats";

/**
 * Each strategy's share of the allocation's risk: its part of the variance, from the
 * capital shares and the covariance of the daily returns on the days all of them share.
 */
export type RiskShares = {
  /** Fractions that add up to 1 (one can be negative: a hedge). A strategy without one is absent. */
  byKey: ReadonlyMap<string, number>;
  /** Why no strategy has a share although there is capital, else null. */
  unmeasured: "few-days" | "below-zero" | "no-movement" | null;
  /** The labels of the strategies with no daily returns, sorted. */
  noReturns: string[];
};

export function riskShares(
  rows: ReadonlyArray<StrategyRow>,
  perKeyReturnsByApiKeyId: Readonly<Record<string, ReadonlyArray<{ date: string; value: number }>>>,
): RiskShares {
  const strategies: { id: string; capital: number; byDate: Map<string, number> }[] = [];
  const noReturns: string[] = [];
  for (const { apiKeyId: id, label, capitalUsd: capital } of rows) {
    const returns = normalizeDailyReturns(perKeyReturnsByApiKeyId[id]);
    if (returns.length === 0) noReturns.push(label);
    else if (capital !== null) strategies.push({ id, capital, byDate: new Map(returns.map((d) => [d.date, d.value])) });
  }
  noReturns.sort((a, b) => a.localeCompare(b));
  const none = (unmeasured: RiskShares["unmeasured"]) => ({ byKey: new Map(), unmeasured, noReturns });

  if (strategies.some((s) => s.capital < 0)) return none("below-zero");
  const total = strategies.reduce((sum, s) => sum + s.capital, 0);
  if (!(total > 0) || !Number.isFinite(total)) return none(null);

  // A strategy with no capital adds no risk, so its days must not narrow the window.
  const held = strategies.filter((s) => s.capital > 0);
  const byKey = new Map(strategies.map((s) => [s.id, 0]));
  // The only strategy with capital carries all of the risk, however little it moved.
  if (held.length === 1) return { byKey: byKey.set(held[0].id, 1), unmeasured: null, noReturns };

  const days = [...held[0].byDate.keys()].filter((d) => held.every((s) => s.byDate.has(d)));
  if (days.length < MIN_PAIRED_OBSERVATIONS) return none("few-days");
  const moves = held.map((s) => {
    const values = days.map((d) => s.byDate.get(d) as number);
    const m = mean(values);
    return values.map((v) => v - m);
  });
  const cov = moves.map((a) =>
    moves.map((b) => a.reduce((sum, v, k) => sum + v * b[k], 0) / (days.length - 1)),
  );
  const parts = computeRiskDecomposition(held.map((s) => s.capital / total), cov);
  // Without real movement every percentage reads 0: no split, not a split of zeros.
  if (parts.every((p) => p.percentage === 0)) return none("no-movement");
  held.forEach((s, i) => byKey.set(s.id, parts[i].percentage / 100));
  return { byKey, unmeasured: null, noReturns };
}
