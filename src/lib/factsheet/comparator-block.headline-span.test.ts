import { describe, it, expect } from "vitest";
import { buildComparatorBlock } from "./comparator-block";
import type { CoveredAlignment } from "./align";
import { compute, cumEq } from "./compute";

/**
 * Phase 164.6.6.3.3 FACTSHEETTRUTH plan 10 (B19, UI-SPEC 1.5). On a Dated row the
 * strategy's headline figures cover the suffix from `{D}` while `summary` (the
 * comparator's figures) covers the whole record, so a rail row would set a 12-day
 * strategy figure beside a whole-record comparator figure. The block therefore
 * carries `summarySince`: the same summary over the covered comparator returns
 * dated on or after `{D}`.
 *
 * The ORACLE here is independent of the builder: the test slices the covered
 * comparator returns itself and calls `compute()` on the slice. A builder that
 * reused `summary`, sliced the wrong side of `{D}`, or sliced the strategy leg
 * instead of the comparator would disagree with it.
 */

const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// 200 - 100 = 99 days from `START`: long enough that the suffix summary's Sharpe, CAGR and the
// rest are well defined (194 D-16 removed the 90-day overlap gate that once made them NaN).
const N = 200;
const PPY = 365;
const dates = Array.from({ length: N }, (_, i) => addDays("2025-01-01", i));
/** Wild before day 100, calm after: the whole-record summary and the suffix summary cannot agree. */
const bench: Array<number | null> = dates.map((_, i) =>
  i % 6 === 5 ? null : i < 100 ? ((i % 9) - 4) / 40 : ((i % 4) - 1.5) / 800,
);
const strat = dates.map((_, i) => ((i % 5) - 2) / 400);
const START = dates[100];

const FIELDS = [
  "cum_ret", "cagr", "ann_vol", "sharpe", "sortino", "calmar", "max_dd", "mtd", "ytd", "p3m", "p6m", "p1y",
] as const;
const WINDOWS = ["mtd", "ytd", "p3m", "p6m", "p1y"] as const;

/** The comparator over the dates on or after `from`, every value a one-day paired move. */
function tail(b: ReadonlyArray<number | null>, d: string[], from: string): CoveredAlignment {
  const returns = b.filter((_, i) => d[i] >= from);
  const has = returns.map((r) => r != null);
  const covered = d.filter((x, i) => x >= from && b[i] != null);
  return { returns, paired: has, oneDay: has, through: covered.at(-1) ?? null, coveredToEnd: has.at(-1) === true };
}

function block(b: ReadonlyArray<number | null>, spanStart?: string | null) {
  return buildComparatorBlock(
    "BTC-USD", "BTC", b, strat, cumEq(strat), dates, 0.2, 30, 60, PPY, PPY,
    spanStart == null ? null : tail(b, dates, spanStart),
  );
}

/** The independent oracle: compute() over the covered comparator returns dated on or after `from`. */
function oracle(b: ReadonlyArray<number | null>, from: string) {
  const r: number[] = [];
  const d: string[] = [];
  for (let i = 0; i < b.length; i++) {
    const v = b[i];
    if (v != null && dates[i] >= from) {
      r.push(v);
      d.push(dates[i]);
    }
  }
  return compute(r, d, 0, PPY);
}

describe("summarySince: the comparator summary over the span from {D} (B19)", () => {
  it("equals compute() over the covered comparator returns dated on or after the start, field by field", () => {
    const got = block(bench, START).summarySince;
    expect(got).toBeTruthy();
    const want = oracle(bench, START);
    for (const k of FIELDS) {
      const g = got![k];
      const w = want[k];
      if (w == null || Number.isNaN(w)) expect(g == null || Number.isNaN(g), `${k} got ${g}`).toBe(true);
      else expect(g, k).toBe(w);
    }
  });

  it("differs from the whole-record summary on a comparator that moved before the start", () => {
    const b = block(bench, START);
    expect(b.summary).toBeTruthy();
    expect(b.summarySince).toBeTruthy();
    expect(b.summarySince!.cum_ret).not.toBe(b.summary!.cum_ret);
    expect(b.summarySince!.ann_vol).not.toBe(b.summary!.ann_vol);
    expect(b.summarySince!.max_dd).not.toBe(b.summary!.max_dd);
    // ...and the whole-record summary itself is what it was without a span start.
    expect(b.summary).toEqual(block(bench).summary);
  });

  it("a block built without a span start has no summarySince key at all (a clean row is unchanged)", () => {
    expect("summarySince" in block(bench)).toBe(false);
    expect("summarySince" in block(bench, null)).toBe(false);
    expect("summarySince" in block(bench, undefined)).toBe(false);
  });

  it("a start at or before the first date reproduces the whole-record summary", () => {
    const b = block(bench, dates[0]);
    expect(b.summarySince).toEqual(b.summary);
  });

  it("past the comparator's coverage the window fields are null exactly as they are on summary", () => {
    // The last entry is null: the comparator stops before the strategy's last date.
    const stopped = bench.map((v, i) => (i >= N - 3 ? null : v));
    const b = block(stopped, START);
    expect(b.summary).toBeTruthy();
    for (const k of WINDOWS) expect(b.summary![k], `summary.${k}`).toBeNull();
    for (const k of WINDOWS) expect(b.summarySince![k], `summarySince.${k}`).toBeNull();
    // The non-window fields are still the oracle's.
    expect(b.summarySince!.cum_ret).toBe(oracle(stopped, START).cum_ret);
  });

  it("a comparator with no covered return on or after the start has a null summarySince (the key is present)", () => {
    const early = bench.map((v, i) => (i >= 100 ? null : v));
    const b = block(early, START);
    expect("summarySince" in b).toBe(true);
    expect(b.summarySince).toBeNull();
    expect(b.summary).toBeTruthy();
  });

  it("a start past the last date covers nothing", () => {
    const b = block(bench, addDays(dates[N - 1], 5));
    expect(b.summarySince).toBeNull();
  });
});

/**
 * Phase 308: the joint figures cover the same span. Every value is worked out by hand from the
 * four-day block, repeated three times (12 paired days):
 *
 *   b = +0.01, -0.01, +0.03, -0.03    mean 0
 *   r = +0.03, -0.01, +0.05, -0.03    mean 0.01, deviations +0.02, -0.02, +0.04, -0.04
 *   sum(dev_r * b) = 0.0028, sum(b^2) = 0.0020, sum(dev_r^2) = 0.0040 per block
 *   beta 1.4, alpha 0.01 * 365 = 3.65, corr sqrt(0.98), treynor 3.65 / 1.4
 *   active = 0.02, 0, 0.02, 0: mean 0.01, sample sd 0.01 * sqrt(12 / 11)
 *   up capture 0.08 / 0.04 = 2, down capture -0.04 / -0.04 = 1
 * Before the span the strategy is the comparator's mirror image, so any figure that still
 * reads those days is far from these.
 */
describe("the joint figures cover the span from {D} (Phase 308)", () => {
  const B = [0.01, -0.01, 0.03, -0.03];
  const R = [0.03, -0.01, 0.05, -0.03];
  const times = (n: number, v: number[]) => Array.from({ length: n }, () => v).flat();
  const record = { spanDays: 400, observations: 400, crypto: true };

  function joint(b: number[], r: number[], since: string | null) {
    return buildComparatorBlock(
      "BTC-USD", "BTC", b, r, cumEq(r), dates.slice(0, b.length), 0.2, 30, 30, PPY, PPY,
      since === null ? null : tail(b, dates.slice(0, b.length), since), record, undefined, 30,
    );
  }
  const beforeB = times(20, B);
  const b = [...beforeB, ...times(3, B)];
  const r = [...beforeB.map((v) => -v), ...times(3, R)];
  const D = dates[80];

  it("every joint figure and the overlap verdict read the paired days dated on or after the start", () => {
    const got = joint(b, r, D);
    const j = got.joint!;
    expect(j.beta).toBeCloseTo(1.4, 10);
    expect(j.alpha).toBeCloseTo(3.65, 10);
    expect(j.corr).toBeCloseTo(Math.sqrt(0.98), 10);
    expect(j.r2).toBeCloseTo(0.98, 10);
    expect(j.treynor).toBeCloseTo(3.65 / 1.4, 10);
    expect(j.tracking_error).toBeCloseTo(0.01 * Math.sqrt((12 / 11) * 365), 10);
    expect(j.info_ratio).toBeCloseTo(Math.sqrt((11 / 12) * 365), 8);
    expect(j.up_capture).toBeCloseTo(2, 10);
    expect(j.down_capture).toBeCloseTo(1, 10);
    // 12 consecutive paired days, both ends counted.
    expect(got.jointAnnualization).toEqual({ state: "short", days: 12 });
  });

  it("the charts keep the whole record", () => {
    const dated = joint(b, r, D);
    const clean = joint(b, r, null);
    for (const k of ["cumulative", "cumVsBench", "volMatched", "rollingVol", "rollingBeta", "rollingCorr", "rollingCorrPaired"] as const) {
      expect(dated[k], k).toEqual(clean[k]);
    }
    expect(dated.rollingCorrPaired).toBe(92);
    expect(dated.rollingBeta![29]).toBeCloseTo(-1, 10);
  });

  it("the ten-day floor counts the span's paired days, not the record's", () => {
    const got = joint(b, r, dates[83]);
    expect(got.joint).toBeNull();
    expect(got.jointWithheld).toEqual({ paired: 9, floor: 10 });
    expect(joint(b, r, dates[82]).joint).not.toBeNull();
  });

  it("a strategy that moves only before the span has a flat leg", () => {
    const flat = [...beforeB.map((v) => -v), ...times(3, [0, 0, 0, 0])];
    expect(joint(b, flat, D).flatLeg).toBe(true);
    expect("flatLeg" in joint(b, flat, null)).toBe(false);
  });

  it("no start, or a start at the first date, gives the whole-record joint", () => {
    const clean = joint(b, r, null);
    expect(clean.joint!.beta).toBeLessThan(0);
    expect(joint(b, r, dates[0]).joint).toEqual(clean.joint);
  });
});
