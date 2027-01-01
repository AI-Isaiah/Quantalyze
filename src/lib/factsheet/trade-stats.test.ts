import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseTradeStats } from "./trade-stats";

/**
 * Phase 283 plan 02 (T-283-03, T-283-05) - the allowlist parser of `strategy_analytics.trade_metrics`.
 *
 * WHY these arms exist: the stored blob is untrusted and is serialised into the page for every
 * viewer. A parser that spreads the blob, or trusts a number's shape, discloses per-trade P&L
 * (audit H-0737) and per-bucket notional (an AUM proxy), or prints a win rate of 6000%. Each arm
 * fails on exactly one of those, by name.
 */

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const FULL = {
  total_positions: 12,
  open_positions: 2,
  closed_positions: 10,
  win_rate: 0.6,
  avg_duration_days: 3.5,
  long_count: 7,
  short_count: 5,
  winners_count: 6,
  losers_count: 4,
  risk_reward_ratio: 1.8,
  weighted_risk_reward_ratio: -0.4,
  profit_factor: 1.3,
  payoff_ratio: 1.5,
  profit_factor_long: 1.2,
  profit_factor_short: 0.9,
  sqn: 2.1,
  expectancy: 12.5,
  gross_volume_usd: 1_000_000,
  mean_trade_size_usd: 50_000,
  mean_daily_turnover_usd: 20_000,
  mean_monthly_turnover_usd: 600_000,
};

describe("parseTradeStats: the allowlist", () => {
  it("never outputs a key outside the allowlist, whatever the blob carries", () => {
    const parsed = parseTradeStats(
      {
        ...FULL,
        avg_roi: 0.2,
        best_trade_roi: 0.9,
        worst_trade_roi: -0.5,
        realized_pnl_per_trade: [1, -2, 3],
        total_volume_usd: 5,
        something_new: "x",
      },
      null,
      null,
    )!;
    const wire = JSON.stringify(parsed);
    for (const forbidden of ["avg_roi", "best_trade_roi", "worst_trade_roi", "realized_pnl_per_trade", "total_volume_usd", "something_new"]) {
      expect(wire, forbidden).not.toContain(forbidden);
    }
    expect(Object.keys(parsed).sort()).toEqual(
      [
        "avg_duration_days",
        "closed_positions",
        "dollars",
        "first_fill_at",
        "last_fill_at",
        "long_count",
        "losers_count",
        "open_positions",
        "payoff_ratio",
        "profit_factor",
        "profit_factor_long",
        "profit_factor_short",
        "risk_reward_ratio",
        "short_count",
        "sqn",
        "total_positions",
        "trade_mix",
        "trade_mix_approximation",
        "weighted_risk_reward_ratio",
        "win_rate",
        "winners_count",
      ].sort(),
    );
  });

  it("keeps every named figure at its stored value", () => {
    const parsed = parseTradeStats(FULL, null, null)!;
    expect(parsed.total_positions).toBe(12);
    expect(parsed.weighted_risk_reward_ratio).toBe(-0.4);
    expect(parsed.sqn).toBe(2.1);
    expect(parsed.dollars).toEqual({
      gross_volume_usd: 1_000_000,
      mean_trade_size_usd: 50_000,
      mean_daily_turnover_usd: 20_000,
      mean_monthly_turnover_usd: 600_000,
      expectancy: 12.5,
    });
  });

  it("returns null for anything that is not a plain object (a NULL column included)", () => {
    for (const raw of [null, undefined, 5, "x", [], [FULL]]) expect(parseTradeStats(raw, null, null)).toBeNull();
  });
});

describe("parseTradeStats: malformed figures read null, never a guess", () => {
  // Phase 308: the panel names the last fill's day from this field, so a value that is not a date
  // must read as absent, not as a day nobody traded on.
  it("keeps the first and last fill instants, and reads anything that is not a date as null", () => {
    const first = "2026-05-14T08:00:00+00:00";
    const last = "2026-10-01T22:04:41.758+00:00";
    const kept = parseTradeStats({ first_fill_at: first, last_fill_at: last }, null, null)!;
    expect([kept.first_fill_at, kept.last_fill_at]).toEqual([first, last]);
    for (const bad of ["soon", 5, {}, null, undefined]) {
      expect(parseTradeStats({ last_fill_at: bad }, null, null)!.last_fill_at).toBeNull();
    }
  });

  it("win_rate is a fraction in [0, 1]: 0.6 is kept, 60 reads null (V-1)", () => {
    expect(parseTradeStats({ win_rate: 0.6 }, null, null)!.win_rate).toBe(0.6);
    expect(parseTradeStats({ win_rate: 60 }, null, null)!.win_rate).toBeNull();
    expect(parseTradeStats({ win_rate: -0.1 }, null, null)!.win_rate).toBeNull();
    expect(parseTradeStats({ win_rate: 1 }, null, null)!.win_rate).toBe(1);
  });

  it("a negative count reads null", () => {
    const p = parseTradeStats({ total_positions: -3, long_count: -1 }, null, null)!;
    expect(p.total_positions).toBeNull();
    expect(p.long_count).toBeNull();
  });

  it("a string number, a NaN and an Infinity read null, and the drop is warned once", () => {
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const p = parseTradeStats({ total_positions: "12", sqn: NaN, payoff_ratio: Infinity, profit_factor: 1.2 }, null, null)!;
    expect(p.total_positions).toBeNull();
    expect(p.sqn).toBeNull();
    expect(p.payoff_ratio).toBeNull();
    expect(p.profit_factor).toBe(1.2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("an absent or null figure is a fact, not a malformed persist: null with no warning", () => {
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const p = parseTradeStats({ total_positions: 4, expectancy: null }, null, null)!;
    expect(p.sqn).toBeNull();
    expect(p.dollars).toEqual({
      gross_volume_usd: null,
      mean_trade_size_usd: null,
      mean_daily_turnover_usd: null,
      mean_monthly_turnover_usd: null,
      expectancy: null,
    });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("parseTradeStats: trade_mix keeps the count of each bucket and never a notional", () => {
  it("reads count only, whatever else the bucket carries", () => {
    const p = parseTradeStats(
      {
        trade_mix: {
          long: { count: 3, total_notional: 7731942, avg_holding_period_hours: 5 },
          short: { count: 2, total_notional: 12 },
        },
      },
      null,
      null,
    )!;
    expect(p.trade_mix).toEqual({ long: 3, short: 2 });
    expect(JSON.stringify(p)).not.toContain("7731942");
    expect(JSON.stringify(p)).not.toContain("total_notional");
  });

  it("drops a bucket whose count is not a non-negative finite number, and reads null when none survives", () => {
    expect(parseTradeStats({ trade_mix: { long: { count: -1 }, short: { count: "2" } } }, null, null)!.trade_mix).toBeNull();
    expect(parseTradeStats({ trade_mix: { long: { count: 4 }, short: { count: NaN } } }, null, null)!.trade_mix).toEqual({ long: 4 });
    expect(parseTradeStats({ trade_mix: "x" }, null, null)!.trade_mix).toBeNull();
    expect(parseTradeStats({}, null, null)!.trade_mix).toBeNull();
  });

  it("flags trade_mix_approximation only on a literal true", () => {
    expect(parseTradeStats({}, { trade_mix_approximation: true }, null)!.trade_mix_approximation).toBe(true);
    expect(parseTradeStats({}, { trade_mix_approximation: "true" }, null)!.trade_mix_approximation).toBe(false);
    expect(parseTradeStats({}, null, null)!.trade_mix_approximation).toBe(false);
  });
});

describe("parseTradeStats: dollars and the returns unit (V-1)", () => {
  it("dollars is always the object form here; the gated form is written only by the per-viewer strip", () => {
    expect(typeof parseTradeStats(FULL, null, null)!.dollars).toBe("object");
  });

  it("with a native returns unit a finite stored expectancy reads null, while the volume figures are kept", () => {
    const p = parseTradeStats(FULL, null, "BTC")!;
    expect((p.dollars as { expectancy: number | null }).expectancy).toBeNull();
    expect((p.dollars as { gross_volume_usd: number | null }).gross_volume_usd).toBe(1_000_000);
  });

  it("with no native unit the expectancy is kept (quote-currency dollars)", () => {
    expect((parseTradeStats(FULL, null, null)!.dollars as { expectancy: number | null }).expectancy).toBe(12.5);
  });
});
