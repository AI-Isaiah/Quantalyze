import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import type { DailyPoint } from "@/lib/portfolio-math-utils";

import { convertNativeReturnsToUsd, isNativeLegUnpriced } from "./native-to-usd";
import { resolveDailyReturnSeries } from "./resolve-series";

/**
 * Phase 164.6.6.2 (D-18, D-22, D-23): the BTC-native -> USD return conversion.
 *
 * WHY these tests exist: a BTC-denominated account blended with USD strategies
 * must enter the blend as USD returns, `(1 + r) * (1 + btc) - 1`. Blending the
 * raw BTC return (the defect this function removes) understates a 10% BTC
 * move on a 10% BTC account as 10% instead of 21%, and no other number on the
 * screen would say so. The cases live in ONE fixture, read here and by the
 * Python twin (plan 13), and every expected value in it is a hand-computed
 * literal, so neither runtime can pass by agreeing with its own arithmetic.
 */

interface OracleCase {
  name: string;
  unit: string | null;
  closes: Record<string, number> | null;
  dropped: string[];
  series: Array<{ date: string; value: number | null }>;
  expected: Array<{ date: string; value: number }>;
  arithmetic: string;
}

interface Oracle {
  closes_source: string;
  tolerance: number;
  cases: OracleCase[];
}

// Same precedent as the venue-transient contract fixture: the file lives under
// analytics-service/tests/fixtures so both runtimes read the one copy.
const ORACLE: Oracle = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "analytics-service/tests/fixtures/native_to_usd_oracle.json"),
    "utf8",
  ),
);

function toSeries(raw: OracleCase["series"]): DailyPoint[] {
  // JSON has no NaN: a null value in the fixture stands for a non-finite number.
  return raw.map((p) => ({ date: p.date, value: p.value === null ? Number.NaN : p.value }));
}

// The prices carry their OWN unit tag, which the converter checks against the
// series' unit (Phase 291, FX-02): a EUR series is never priced with BTC closes.
function toPrices(c: OracleCase) {
  if (c.closes === null) return null;
  const prices = Object.entries(c.closes)
    .map(([date, close]) => ({ date, close }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { prices, dropped: c.dropped, unit: c.unit ?? undefined };
}

describe("convertNativeReturnsToUsd: the hand-computed oracle (D-18)", () => {
  it("pins the ONE price window both runtimes read: stored closes only, no bundled prefix", () => {
    expect(ORACLE.closes_source).toBe("benchmark_prices only");
    expect(ORACLE.cases.map((c) => c.name)).toContain(
      "earliest_dates_before_first_stored_close_are_absent",
    );
  });

  it("the fixture is a real oracle: tolerance is tight and every case states its arithmetic", () => {
    expect(ORACLE.tolerance).toBeLessThanOrEqual(1e-12);
    expect(ORACLE.cases.length).toBeGreaterThan(0);
    for (const c of ORACLE.cases) expect(c.arithmetic.length).toBeGreaterThan(10);
  });

  it.each(ORACLE.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const out = convertNativeReturnsToUsd(toSeries(c.series), c.unit, toPrices(c));
    expect(out.map((p) => p.date)).toEqual(c.expected.map((p) => p.date));
    c.expected.forEach((e, i) => {
      expect(Math.abs(out[i].value - e.value)).toBeLessThanOrEqual(ORACLE.tolerance);
    });
  });

  it("the founder's headline: a 10% BTC account on a 10% BTC day is +21% in USD, not +10%", () => {
    // 0.21 is a literal on purpose: 1.1 x 66000 / (1.0 x 60000) - 1.
    const out = convertNativeReturnsToUsd(
      [
        { date: "2026-02-02", value: 0.05 },
        { date: "2026-02-03", value: 0.1 },
      ],
      "BTC",
      {
        prices: [
          { date: "2026-02-02", close: 60000 },
          { date: "2026-02-03", close: 66000 },
        ],
        dropped: [],
      },
    );
    expect(out).toHaveLength(1);
    expect(out[0].value).toBeCloseTo(0.21, 12);
    // The raw BTC return is a different number; a variant that blends it must not pass.
    expect(Math.abs(out[0].value - 0.1)).toBeGreaterThan(0.05);
  });
});

describe("convertNativeReturnsToUsd: a series is priced only by prices in its own unit (Phase 291)", () => {
  const eur = ORACLE.cases.find((c) => c.name === "eur_orientation_is_usd_per_eur");

  it("a EUR series given untagged (BTC) closes is not priced at all", () => {
    expect(eur).toBeDefined();
    const c = eur as OracleCase;
    const { prices, dropped } = toPrices(c) as { prices: { date: string; close: number }[]; dropped: string[] };
    // Same numbers, no unit tag: shipped callers pass BtcCloses, which read as BTC.
    expect(convertNativeReturnsToUsd(toSeries(c.series), "EUR", { prices, dropped })).toEqual([]);
  });

  it("the same EUR series with prices tagged EUR returns the oracle value", () => {
    const c = eur as OracleCase;
    const out = convertNativeReturnsToUsd(toSeries(c.series), "EUR", toPrices(c));
    expect(out.map((p) => p.date)).toEqual(["2027-01-05"]);
    expect(Math.abs(out[0].value - 0.0185185185185186)).toBeLessThanOrEqual(ORACLE.tolerance);
    // The inverse orientation is the wrong answer, by literal.
    expect(Math.abs(out[0].value - -0.018181818181818188)).toBeGreaterThan(0.03);
  });

  it("a BTC series given prices tagged EUR is not priced either", () => {
    const c = eur as OracleCase;
    expect(convertNativeReturnsToUsd(toSeries(c.series), "BTC", toPrices(c))).toEqual([]);
  });

  it("untagged prices still price a BTC series exactly as before", () => {
    const c = ORACLE.cases.find((x) => x.name === "two_day_blend_is_021_not_raw_btc_010") as OracleCase;
    const { prices, dropped } = toPrices(c) as { prices: { date: string; close: number }[]; dropped: string[] };
    const out = convertNativeReturnsToUsd(toSeries(c.series), "BTC", { prices, dropped });
    expect(out).toHaveLength(1);
    expect(out[0].value).toBeCloseTo(0.21, 12);
  });
});

describe("convertNativeReturnsToUsd: honesty, an unpriced day is absent and never invented", () => {
  it("the fixture carries the honesty cases this suite relies on", () => {
    const names = ORACLE.cases.map((c) => c.name);
    for (const required of [
      "missing_close_gap_drops_both_adjacent_days",
      "dropped_close_is_never_bridged",
      "days_after_last_close_are_absent",
      "null_unit_returns_series_unchanged",
      "unit_without_closes_returns_empty",
      "empty_series_returns_empty",
      "one_point_series_returns_empty",
      "non_finite_input_day_is_absent",
      "weekend_gap_with_missing_sunday_close_is_absent",
    ]) {
      expect(names, `fixture lacks ${required}`).toContain(required);
    }
  });

  it("no output value is 0 unless the arithmetic gives 0 (a gap is never filled with 0)", () => {
    for (const c of ORACLE.cases) {
      const out = convertNativeReturnsToUsd(toSeries(c.series), c.unit, toPrices(c));
      const expectedZero = new Set(c.expected.filter((e) => e.value === 0).map((e) => e.date));
      for (const p of out) {
        if (p.value === 0) expect(expectedZero.has(p.date), `${c.name}: ${p.date} is a fabricated 0`).toBe(true);
      }
    }
  });

  it("an Infinity input day is absent, like NaN", () => {
    const out = convertNativeReturnsToUsd(
      [
        { date: "2026-02-02", value: 0 },
        { date: "2026-02-03", value: Number.POSITIVE_INFINITY },
        { date: "2026-02-04", value: 0.1 },
      ],
      "BTC",
      {
        prices: [
          { date: "2026-02-02", close: 100 },
          { date: "2026-02-03", close: 110 },
          { date: "2026-02-04", close: 121 },
        ],
        dropped: [],
      },
    );
    expect(out.map((p) => p.date)).toEqual(["2026-02-04"]);
  });
});

describe("convertNativeReturnsToUsd: a USD row is untouched, no source means nothing", () => {
  const series: DailyPoint[] = [
    { date: "2026-02-02", value: 0.01 },
    { date: "2026-02-03", value: -0.02 },
  ];
  const btc = {
    prices: [
      { date: "2026-02-02", close: 100 },
      { date: "2026-02-03", close: 120 },
    ],
    dropped: [],
  };

  it("unit = null returns the SAME array reference, whatever btc holds", () => {
    expect(convertNativeReturnsToUsd(series, null, btc)).toBe(series);
    expect(convertNativeReturnsToUsd(series, null, null)).toBe(series);
  });

  it("a native unit with no price source returns [] (no price is invented)", () => {
    expect(convertNativeReturnsToUsd(series, "BTC", null)).toEqual([]);
  });

  it("does not mutate its input", () => {
    const frozen = Object.freeze(series.map((p) => Object.freeze({ ...p })));
    expect(() => convertNativeReturnsToUsd(frozen, "BTC", btc)).not.toThrow();
  });
});

/**
 * SFH-1 (164.6.6.2 review). `convertNativeReturnsToUsd` returns `[]` for a leg it
 * could not price, and `[]` is also what a leg with no series at all looks like,
 * so the two must be told apart at the server or the composer prints "blended"
 * for a leg that left the blend. This predicate is that one distinction.
 */
describe("isNativeLegUnpriced: a native leg with a series that priced to nothing", () => {
  const series: DailyPoint[] = [
    { date: "2026-02-02", value: 0.01 },
    { date: "2026-02-03", value: -0.02 },
  ];
  const btc = {
    prices: [
      { date: "2026-02-02", close: 100 },
      { date: "2026-02-03", close: 120 },
    ],
    dropped: [],
  };

  it("no price source: unpriced", () => {
    const out = convertNativeReturnsToUsd(series, "BTC", null);
    expect(isNativeLegUnpriced(series, "BTC", out)).toBe(true);
  });

  it("closes that cover none of the series' days: unpriced", () => {
    const far = { prices: [{ date: "2020-01-01", close: 1 }, { date: "2020-01-02", close: 2 }], dropped: [] };
    const out = convertNativeReturnsToUsd(series, "BTC", far);
    expect(out).toEqual([]);
    expect(isNativeLegUnpriced(series, "BTC", out)).toBe(true);
  });

  it("a priced leg: not unpriced", () => {
    const out = convertNativeReturnsToUsd(series, "BTC", btc);
    expect(out).toHaveLength(1);
    expect(isNativeLegUnpriced(series, "BTC", out)).toBe(false);
  });

  it("a USD leg is never unpriced, even with an empty converted series", () => {
    expect(isNativeLegUnpriced(series, null, [])).toBe(false);
  });

  it("a native leg with no series, or one point (nothing to convert), is not 'unpriced'", () => {
    expect(isNativeLegUnpriced([], "BTC", [])).toBe(false);
    expect(isNativeLegUnpriced(series.slice(0, 1), "BTC", [])).toBe(false);
  });
});

describe("G3-1 (a): a stored native curve's day 1 is now priced over [day 0, day 1]", () => {
  it("NAV 1.05 -> 1.155 in BTC on closes 60000 -> 66000: day 1 is 0.21 in USD; day 0 is the interval anchor and is not priced", () => {
    // Native returns through the row reader (keepAbsent, as every converting caller passes
    // it): day 0 = 1.05 / 1 - 1 = 0.05 on 2026-01-01 (the curve is anchored at an implicit
    // 1.0), day 1 = 1.155 / 1.05 - 1 = 0.10 on 2026-01-02. Before G3-1 (a) the curve read as
    // ONE return (day 1) and the converter dropped it as its own first day, so this leg
    // priced to nothing.
    // USD: (1 + 0.10) * (66000 / 60000) - 1 = 1.1 * 1.1 - 1 = 0.21. Day 0 has no interval.
    const native = resolveDailyReturnSeries(
      null,
      [
        { date: "2026-01-01", value: 1.05 },
        { date: "2026-01-02", value: 1.155 },
      ],
      "geometric",
      true,
    );
    expect(native.map((p) => p.date)).toEqual(["2026-01-01", "2026-01-02"]);
    const out = convertNativeReturnsToUsd(native, "BTC", {
      prices: [
        { date: "2026-01-01", close: 60000 },
        { date: "2026-01-02", close: 66000 },
      ],
      dropped: [],
    });
    expect(out.map((p) => p.date)).toEqual(["2026-01-02"]);
    expect(out[0].value).toBeCloseTo(0.21, 12);
  });
});
