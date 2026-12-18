/**
 * Phase 283 plan 02 (UPKP-02, the phase tracer) — a stored `strategy_analytics.trade_metrics`
 * row reaches `payload.tradeStats` through the one authorized builder, and only through the
 * allowlist parser.
 *
 * WHY THIS MATTERS. The embed column is an untrusted JSONB blob written by an analytics process.
 * The payload is serialised into the page for every viewer of the lane, so anything the builder
 * copies across is disclosed (audit H-0737: per-trade P&L; per-bucket notional is an AUM proxy).
 * The arms below assert on the SERIALISED payload, so a spread that leaks a key fails by name.
 *
 * The admin double is the hoisted-state builder of `fetch-and-build-payload.test.ts`, trimmed to
 * the tables a single-key build reads, with the `benchmark_prices` branch the native-unit USD
 * view needs.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

type Row = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  strategyResult: { data: null as unknown, error: null as unknown },
  /** Stored BTC closes the benchmark_prices double serves (the native-unit USD view). */
  btcRows: [] as { date: string; close_price: number | string | null }[],
  /** Per-kind answers of the `strategy_analytics_series` double; a kind with no entry has no row. */
  series: {} as Record<string, { data?: unknown; error?: unknown; throws?: boolean }>,
  /** Every `kind` a `strategy_analytics_series` select asked for, in order (the scope arms read it). */
  seriesAsked: [] as string[],
}));

vi.mock("@/lib/supabase/admin", () => {
  function builder(table: string) {
    const b: Record<string, unknown> = {};
    const self = () => b;
    b.select = self;
    b.eq = self;
    b.order = self;
    b.limit = self;
    b.or = self;
    b.abortSignal = self;
    let askedKind: string | null = null;
    if (table === "strategy_analytics_series") {
      b.eq = (col: string, val: unknown) => {
        if (col === "kind") askedKind = String(val);
        return b;
      };
    }
    b.maybeSingle = async () => {
      if (table === "strategies") return fake.strategyResult;
      if (table === "strategy_analytics_series" && askedKind !== null) {
        fake.seriesAsked.push(askedKind);
        const answer = fake.series[askedKind];
        if (answer?.throws) throw new Error("synthetic client fault");
        return { data: answer?.data ?? null, error: answer?.error ?? null };
      }
      return { data: null, error: null };
    };
    if (table === "benchmark_prices") {
      const f = { gte: null as string | null, lte: null as string | null, lt: null as string | null, asc: true, limit: Infinity };
      b.gte = (_c: string, v: string) => ((f.gte = v), b);
      b.lte = (_c: string, v: string) => ((f.lte = v), b);
      b.lt = (_c: string, v: string) => ((f.lt = v), b);
      b.order = (_c: string, o?: { ascending?: boolean }) => ((f.asc = o?.ascending !== false), b);
      b.limit = (n: number) => ((f.limit = n), b);
      b.then = (resolve: (v: unknown) => unknown) => {
        const rows = fake.btcRows
          .filter((r) => (f.gte === null || r.date >= f.gte) && (f.lte === null || r.date <= f.lte) && (f.lt === null || r.date < f.lt))
          .sort((x, y) => (f.asc ? x.date.localeCompare(y.date) : y.date.localeCompare(x.date)))
          .slice(0, f.limit);
        return resolve({ data: rows, error: null });
      };
    }
    if (table === "csv_daily_returns") {
      b.gt = self;
      b.limit = async () => ({ data: [], error: null });
    }
    return b;
  }
  return { createAdminClient: () => ({ from: (table: string) => builder(table) }) };
});

import { captureToSentry } from "@/lib/sentry-capture";
import { fetchAndBuildPayload, probeFactsheetBuildable } from "./fetch-and-build-payload";
import { byBasisAliasRow } from "@/lib/test-helpers/by-basis-alias-row";

const STRATEGY_ID = "00000000-0000-4000-8000-0000000000c3";
const publicVisibility = <Q,>(q: Q): Q => q;
const DAY_MS = 86_400_000;
const isoPlus = (start: string, i: number) =>
  new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);

/** A `n`-point cumprod wealth curve, the shape the analytics service writes to `returns_series`. */
function wealthCurve(n: number): { date: string; value: number }[] {
  let w = 1;
  return Array.from({ length: n }, (_, i) => {
    w *= 1 + ((i % 7) - 3) / 1000;
    return { date: isoPlus("2024-01-02", i), value: w };
  });
}

/** `n` daily closes from `start`, a plain ramp (every day stored, so the USD view builds). */
function closes(n: number, start: string) {
  return Array.from({ length: n }, (_, i) => ({ date: isoPlus(start, i), close_price: 60000 + i * 10 }));
}

function seed(over: { trade_metrics?: unknown; flags?: unknown; daily_returns?: unknown }) {
  fake.strategyResult = {
    data: {
      id: STRATEGY_ID,
      name: "Panels Fixture",
      codename: null,
      disclosure_tier: null,
      status: "published",
      markets: [],
      strategy_types: [],
      description: null,
      subtypes: [],
      supported_exchanges: [],
      leverage_range: null,
      aum: null,
      max_capacity: null,
      avg_daily_turnover: null,
      start_date: null,
      benchmark: null,
      asset_class: "crypto",
      returns_denominator_config: null,
      strategy_analytics: {
        daily_returns: over.daily_returns ?? null,
        returns_series: wealthCurve(40),
        computed_at: "2024-03-01T00:00:00Z",
        data_quality_flags: over.flags ?? null,
        ...byBasisAliasRow(null),
        computation_status: "complete",
        trade_metrics: over.trade_metrics ?? null,
      } as Row,
    },
    error: null,
  };
}

const BLOB = {
  total_positions: 12,
  long_count: 7,
  short_count: 5,
  win_rate: 0.5,
  realized_pnl_per_trade: [1, -2],
  trade_mix: { long: { count: 3, total_notional: 7731942 } },
};

beforeEach(() => {
  fake.strategyResult = { data: null, error: null };
  fake.btcRows = [];
  fake.series = {};
  fake.seriesAsked = [];
  vi.mocked(captureToSentry).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("283-02 tracer: strategy_analytics.trade_metrics reaches payload.tradeStats", () => {
  it("an embedded trade_metrics row builds tradeStats through the allowlist, never leaking per-trade P&L or notional", async () => {
    seed({ trade_metrics: BLOB });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.tradeStats?.total_positions).toBe(12);
    expect(payload!.tradeStats?.trade_mix?.long).toBe(3);
    // T-283-03: nothing the allowlist does not name rides the serialised payload.
    const wire = JSON.stringify(payload);
    expect(wire).not.toContain("realized_pnl_per_trade");
    expect(wire).not.toContain("total_notional");
    expect(wire).not.toContain("7731942");
  });

  it("a row with trade_metrics null builds a payload with no tradeStats key", async () => {
    seed({ trade_metrics: null });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect("tradeStats" in payload!).toBe(false);
  });

  it("a native-unit record carries the same tradeStats on the native and the USD view payload", async () => {
    seed({ trade_metrics: BLOB, flags: { native_unit: "BTC" } });
    fake.btcRows = closes(60, "2024-01-01");
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.returnsUnit).toBe("BTC");
    expect(payload!.usdView, "the fixture must build a USD view").toBeDefined();
    expect(payload!.tradeStats?.total_positions).toBe(12);
    expect(payload!.usdView!.payload.tradeStats).toEqual(payload!.tradeStats);
  });

  // WR-02 (V-1): a Phase 256 unit-switched record never carries `native_unit`, but its P&L unit
  // after the switch is unverified (coin-margined fills), so expectancy is null, never dollars.
  it("a unit-switched record reads expectancy as null, while the volume figures are kept", async () => {
    const withDollars = { ...BLOB, expectancy: 12.5, gross_volume_usd: 5000 };
    seed({
      trade_metrics: withDollars,
      flags: { unit_switch: { coin: "BTC", last_usd_day: "2024-01-20", first_coin_return_day: "2024-01-21" } },
    });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.unitSwitch, "the fixture must carry a unit switch").toBeDefined();
    const dollars = payload!.tradeStats?.dollars as { expectancy: number | null; gross_volume_usd: number | null };
    expect(dollars.expectancy).toBeNull();
    expect(dollars.gross_volume_usd).toBe(5000);
  });

  it("the same record with no unit switch keeps its expectancy (the control)", async () => {
    seed({ trade_metrics: { ...BLOB, expectancy: 12.5, gross_volume_usd: 5000 } });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect((payload!.tradeStats?.dollars as { expectancy: number | null }).expectancy).toBe(12.5);
  });

  // Phase 286 SFH-M5: a writer failure stores no trade_metrics and stamps `position_metrics_failed`;
  // the page must be able to tell that apart from a strategy the writer never ran for.
  it("a writer-failed row (no trade_metrics, position_metrics_failed) says so on dataQuality, with the error code kept off the wire", async () => {
    seed({ trade_metrics: null, flags: { position_metrics_failed: true, position_metrics_error: "trade_metrics_compute" } });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect("tradeStats" in payload!).toBe(false);
    expect(payload!.dataQuality?.positionMetricsFailed).toBe(true);
    expect(JSON.stringify(payload)).not.toContain("trade_metrics_compute");
  });

  it("a row without the flag carries no positionMetricsFailed key (the control)", async () => {
    seed({ trade_metrics: null });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload!.dataQuality !== undefined && "positionMetricsFailed" in payload!.dataQuality).toBe(false);
  });

  // Phase 286 SFH2-F1: a refusal (a held leg whose US-dollar value cannot be verified) is not a
  // failure and not "never computed"; the page needs the flag to say so.
  it("a refused row (panel_inverse_leg_unsupported) says so on dataQuality, and it is not a writer failure", async () => {
    seed({ trade_metrics: null, flags: { panel_inverse_leg_unsupported: true } });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.dataQuality?.panelInverseLegUnsupported).toBe(true);
    expect(payload!.dataQuality !== undefined && "positionMetricsFailed" in payload!.dataQuality).toBe(false);
  });

  it("a row without the refusal flag carries no panelInverseLegUnsupported key (the control)", async () => {
    seed({ trade_metrics: null });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload!.dataQuality !== undefined && "panelInverseLegUnsupported" in payload!.dataQuality).toBe(false);
  });
});

const EXPOSURE_KIND = "exposure_series";
const TURNOVER_KIND = "turnover_series";
const PANEL_KINDS = [EXPOSURE_KIND, TURNOVER_KIND];

const EXPOSURE_POINTS = [
  { date: "2024-01-02", gross: 1000, net: 400 },
  { date: "2024-01-03", gross: 1100, net: -200 },
  { date: "2024-01-04", gross: 900, net: 100 },
];

describe("283-03: stored exposure and turnover series reach payload.panelSeries (API single-key build only)", () => {
  it("an API row with 3 valid exposure points and no turnover row builds present exposure and an absent not_stored turnover", async () => {
    seed({ trade_metrics: null });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.panelSeries?.exposure).toEqual({ state: "present", points: EXPOSURE_POINTS });
    expect(payload!.panelSeries?.turnover).toEqual({ state: "absent", cause: "not_stored" });
    expect(Object.keys(payload!.panelSeries!).sort()).toEqual(["exposure", "turnover"]);
    expect(fake.seriesAsked.filter((k) => PANEL_KINDS.includes(k)).sort()).toEqual([EXPOSURE_KIND, TURNOVER_KIND]);
  });

  it("the USD view payload of a native-unit API row carries the same panelSeries as the native payload", async () => {
    seed({ trade_metrics: null, flags: { native_unit: "BTC" } });
    fake.btcRows = closes(60, "2024-01-01");
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.usdView, "the fixture must build a USD view").toBeDefined();
    expect(payload!.panelSeries?.exposure.state).toBe("present");
    expect(payload!.usdView!.payload.panelSeries).toEqual(payload!.panelSeries);
  });

  it("a CSV single-key build reads neither panel kind and carries no panelSeries key", async () => {
    seed({ daily_returns: wealthCurve(40).map((p) => ({ date: p.date, value: 0.001 })) });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload).not.toBeNull();
    expect(payload!.ingestSource).toBe("csv");
    expect("panelSeries" in payload!).toBe(false);
    expect(fake.seriesAsked.filter((k) => PANEL_KINDS.includes(k))).toEqual([]);
  });

  it("a composite build reads neither panel kind and carries no panelSeries key", async () => {
    seed({ flags: { composite: true } });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    // A composite fixture may not build through this thin double; whatever it answers, it must not read the panels.
    if (payload) expect("panelSeries" in payload).toBe(false);
    expect(fake.seriesAsked.filter((k) => PANEL_KINDS.includes(k))).toEqual([]);
  });

  it("the buildability probe issues no panel read", async () => {
    seed({ trade_metrics: null });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    await probeFactsheetBuildable(STRATEGY_ID, publicVisibility);
    expect(fake.seriesAsked.filter((k) => PANEL_KINDS.includes(k))).toEqual([]);
  });
});

describe("283-03 (decision C6): a failed series read is a read_failed block, never an absence, and never throws", () => {
  it("a PostgREST error on turnover_series marks turnover read_failed, keeps exposure, builds, and captures once with the failed kind", async () => {
    seed({ trade_metrics: null });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    fake.series[TURNOVER_KIND] = { error: { code: "57014", message: "synthetic statement timeout" } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload, "a series blip must not blank the factsheet").not.toBeNull();
    expect(payload!.panelSeries?.turnover).toEqual({ state: "read_failed" });
    expect(payload!.panelSeries?.exposure.state).toBe("present");
    const calls = vi.mocked(captureToSentry).mock.calls.filter(([, ctx]) => ctx?.tags?.reason === "panel_series_read_error");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]?.tags).toMatchObject({
      stage: "factsheet-build",
      reason: "panel_series_read_error",
      code: "57014",
      strategy_id: STRATEGY_ID,
      read: TURNOVER_KIND,
    });
    expect(calls[0][1]?.extra).toMatchObject({ errorMessage: "synthetic statement timeout" });
  });

  it("a thrown client error on exposure_series is the same: read_failed, one capture, no throw", async () => {
    seed({ trade_metrics: null });
    fake.series[EXPOSURE_KIND] = { throws: true };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload!.panelSeries?.exposure).toEqual({ state: "read_failed" });
    const calls = vi.mocked(captureToSentry).mock.calls.filter(([, ctx]) => ctx?.tags?.reason === "panel_series_read_error");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]?.tags).toMatchObject({ code: "threw", read: EXPOSURE_KIND });
  });

  it("CONTROL: a clean read captures nothing", async () => {
    seed({ trade_metrics: null });
    fake.series[EXPOSURE_KIND] = { data: { payload: EXPOSURE_POINTS } };
    await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    const calls = vi.mocked(captureToSentry).mock.calls.filter(([, ctx]) => ctx?.tags?.reason === "panel_series_read_error");
    expect(calls).toHaveLength(0);
  });

  it("a legacy {date, turnover} turnover row builds absent legacy_rows on the payload, never charted", async () => {
    seed({ trade_metrics: null });
    fake.series[TURNOVER_KIND] = { data: { payload: [{ date: "2024-01-02", turnover: 4210.44 }] } };
    const payload = await fetchAndBuildPayload(STRATEGY_ID, publicVisibility);
    expect(payload!.panelSeries?.turnover).toEqual({ state: "absent", cause: "legacy_rows" });
    expect(JSON.stringify(payload)).not.toContain("4210.44");
  });
});
