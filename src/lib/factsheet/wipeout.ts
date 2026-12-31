import { deriveSeriesBundle } from "./build-payload";
import type { BasisSeriesBundle, ComparatorBlock, DailyReturn } from "./types";

/** D-51: the first day that leaves nothing (a return of -100% or worse), or -1. */
export function wipeoutIndex(returns: readonly number[]): number {
  return returns.findIndex((r) => r <= -1);
}

/** The dates the strategy's record covers: up to and including a total loss, else the view's own list. */
export function recordDates(view: { dates: string[]; wipedOutOn?: string }): string[] {
  const { dates, wipedOutOn } = view;
  return wipedOutOn != null ? dates.filter((d) => d <= wipedOutOn) : dates;
}

type RollingArray = Array<number | null> | null | undefined;

/**
 * D-51 (founder 2026-12-30) — the bundle of a leveraged record that loses everything on day `at`.
 *
 * The record ends there: that day counts as exactly -100%, every strategy figure and every figure
 * that compares it with a benchmark covers the days up to and including it, and the days after it
 * are blank. `dates` keeps its full length, because every panel reads the arrays by index. The
 * benchmark's own column and line stay on the full axis, except its month, year and 3 to 12 month
 * rows, which stand beside the strategy's and end with it. Sharpe and Sortino do not survive the cut
 * unchanged, as they do under any other leverage, so every one that holds the day is a dash.
 */
export function deriveWipedOutBundle(
  series: DailyReturn[],
  at: number,
  args: Parameters<typeof deriveSeriesBundle>[1],
): BasisSeriesBundle & { wipedOutOn: string } {
  const ended = series.slice(0, at + 1).map((d, i) => (i === at ? { ...d, value: -1 } : d));
  const cut = deriveSeriesBundle(ended, args);
  // Only the comparators' own column is read from this one; the zeros stand for the blank days.
  const full = deriveSeriesBundle([...ended, ...series.slice(at + 1).map((d) => ({ ...d, value: 0 }))], {
    ...args,
    comparatorAnnVol: cut.strategyMetrics.ann_vol,
  });
  const after = series.length - ended.length;
  const nan = (a: number[]) => [...a, ...new Array<number>(after).fill(NaN)];
  const blank = <T extends RollingArray>(a: T): T => (a ? [...a, ...new Array<null>(after).fill(null)] : a) as T;
  // A shorter record can take a shorter rolling window; the benchmark's line then takes it too.
  const sameWindow = cut.rollingWindow.window === full.rollingWindow.window;
  const block = (own: ComparatorBlock, versus: ComparatorBlock): ComparatorBlock => {
    const { jointAnnualization: _a, jointSessions: _s, flatLeg: _f, ...rest } = own;
    const s = versus.summary;
    return {
      ...rest,
      // These rows are named after the strategy's last month and year ("Final month (Sep 2024)").
      summary: own.summary && {
        ...own.summary,
        mtd: s?.mtd ?? null, ytd: s?.ytd ?? null, p3m: s?.p3m ?? null, p6m: s?.p6m ?? null, p1y: s?.p1y ?? null,
      },
      joint: versus.joint,
      jointWithheld: versus.jointWithheld,
      ...(versus.jointAnnualization ? { jointAnnualization: versus.jointAnnualization } : {}),
      ...(versus.jointSessions ? { jointSessions: versus.jointSessions } : {}),
      ...(versus.flatLeg ? { flatLeg: versus.flatLeg } : {}),
      cumVsBench: blank(versus.cumVsBench),
      rollingBeta: blank(versus.rollingBeta),
      ...(versus.rollingCorr ? { rollingCorr: blank(versus.rollingCorr), rollingCorrPaired: versus.rollingCorrPaired } : {}),
      ...(sameWindow
        ? {}
        : {
            rollingVol: blank(versus.rollingVol),
            rollingSharpe: blank(versus.rollingSharpe),
            rollingSortino: blank(versus.rollingSortino),
          }),
    };
  };
  // A rolling ratio of the day itself holds the loss; the ones before it do not.
  const before = (a: Array<number | null> | null | undefined) => blank(a?.map((v, i) => (i === at ? null : v)) ?? null);
  const drift = cut.styleDrift;
  const noRatio = () => ({ point: NaN, lo: NaN, hi: NaN, hist: { lo: 0, hi: 0, bins: [] as number[] } });
  return {
    ...cut,
    wipedOutOn: series[at].date,
    dates: full.dates,
    strategyReturns: nan(cut.strategyReturns),
    strategyEquity: nan(cut.strategyEquity),
    strategyDrawdowns: nan(cut.strategyDrawdowns),
    strategyRollingVol: blank(cut.strategyRollingVol),
    strategyRollingSharpe: before(cut.strategyRollingSharpe)!,
    strategyRollingSortino: before(cut.strategyRollingSortino)!,
    strategyRollingVol1y: blank(cut.strategyRollingVol1y),
    strategyRollingSharpe1y: before(cut.strategyRollingSharpe1y),
    strategyRollingSortino1y: before(cut.strategyRollingSortino1y),
    styleDrift: drift && { ...drift, h2: { ...drift.h2, sharpe: NaN, sortino: NaN } },
    strategyMetrics: { ...cut.strategyMetrics, sharpe: NaN, sortino: NaN },
    bootstrapCI: { ...cut.bootstrapCI, sharpe: noRatio(), sortino: noRatio() },
    comparators: {
      btc: block(full.comparators.btc, cut.comparators.btc),
      spx: block(full.comparators.spx, cut.comparators.spx),
      none: full.comparators.none,
    },
  };
}
