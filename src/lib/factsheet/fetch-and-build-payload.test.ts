/**
 * Phase 167.2.1 (FACTSHEETBUILDABLE) — the unit half of the WR-02 reproduction.
 *
 * THE MISMATCH. A strategy whose `strategy_analytics.computation_status` reads
 * 'complete' is called "computed" by every owner surface, yet
 * `fetchAndBuildPayload` can still answer null for it: a single-key row with
 * fewer than 2 distinct dated returns, or a composite whose persisted
 * `cash_settlement` headline is absent (a pre-Phase-86 composite). The share
 * recipient then lands on the "not available" card while the owner was told
 * nothing. These cases reproduce that on a mocked service-role client, with a
 * CONTROL row proving the harness can build at all, so a green REPRO arm cannot
 * be a harness that never builds anything.
 *
 * The same populations are reproduced on real rows by the live-DB spec
 * `src/__tests__/factsheet-buildable-live-db.test.ts`. This file must never
 * name that spec's gate symbol: the lane-corpus walker selects files by that
 * substring, and this unit file belongs to the ordinary shards.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

type Row = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  strategyResult: { data: null as unknown, error: null as unknown },
  csvRows: [] as { date: string; daily_return: number }[],
  csvError: null as unknown,
  tablesSeen: [] as string[],
  /** Phase 169.1 (D-30): every select string a strategy_analytics_series read asked for. */
  analyticsSelects: [] as string[],
  /** Phase 167.1.2.2.2 (plan 10): every select string a `strategies` read asked for. */
  strategySelects: [] as string[],
  orFilters: [] as string[],
  /** 167.2.1-REVIEW-SFH-R2 N-3: every AbortSignal a query was given. */
  signals: [] as AbortSignal[],
  /** N-3: the strategies read never answers until its signal aborts. */
  strategyHangs: false,
  /** 164.6.6.2.1 plan 11: stored BTC closes the benchmark_prices mock serves. */
  btcRows: [] as { date: string; close_price: number | string | null }[],
  /** 164.6.6.2.1 plan 11: a benchmark_prices read that fails. */
  btcError: null as unknown,
}));

vi.mock("@/lib/supabase/admin", () => {
  function builder(table: string) {
    const b: Record<string, unknown> = {};
    const self = () => b;
    b.select = (s?: string) => {
      if (table === "strategy_analytics_series") fake.analyticsSelects.push(String(s));
      if (table === "strategies") fake.strategySelects.push(String(s));
      return b;
    };
    b.eq = self;
    b.order = self;
    b.limit = self;
    b.or = (filter: string) => {
      fake.orFilters.push(filter);
      return b;
    };
    let signal: AbortSignal | undefined;
    b.abortSignal = (s: AbortSignal) => {
      signal = s;
      fake.signals.push(s);
      return b;
    };
    b.maybeSingle = async () => {
      if (table === "strategies" && fake.strategyHangs) {
        // As supabase-js does: an aborted request RESOLVES with an error.
        return new Promise((resolve) =>
          signal?.addEventListener("abort", () =>
            resolve({ data: null, error: { message: "AbortError", code: "" } }),
          ),
        );
      }
      if (table === "strategies") return fake.strategyResult;
      // strategy_analytics_series and anything else: no row.
      return { data: null, error: null };
    };
    if (table === "benchmark_prices") {
      // Phase 169.5-01: the factsheet build reads BTC through 169.2's keyset
      // reader and one first-stored-date probe. An empty successful page ends
      // the reader's loop at once and answers the probe with no stored history,
      // so every case here exercises the real read path.
      // 164.6.6.2.1 plan 11: the mock honours the reader's filters, order and
      // limit, so a seeded close table pages exactly as PostgREST would, and the
      // default (no rows) is the empty page the cases above rely on.
      const f = { gte: null as string | null, lte: null as string | null, lt: null as string | null, asc: true, limit: Infinity };
      b.gte = (_c: string, v: string) => ((f.gte = v), b);
      b.lte = (_c: string, v: string) => ((f.lte = v), b);
      b.lt = (_c: string, v: string) => ((f.lt = v), b);
      b.order = (_c: string, o?: { ascending?: boolean }) => ((f.asc = o?.ascending !== false), b);
      b.limit = (n: number) => ((f.limit = n), b);
      b.then = (resolve: (v: unknown) => unknown) => {
        if (fake.btcError) return resolve({ data: null, error: fake.btcError });
        const rows = fake.btcRows
          .filter((r) => (f.gte === null || r.date >= f.gte) && (f.lte === null || r.date <= f.lte) && (f.lt === null || r.date < f.lt))
          .sort((x, y) => (f.asc ? x.date.localeCompare(y.date) : y.date.localeCompare(x.date)))
          .slice(0, f.limit);
        return resolve({ data: rows, error: null });
      };
    }
    if (table === "csv_daily_returns") {
      // The composite read awaits the builder itself after `.limit(...)`, one
      // date-keyset page at a time (review round 1, CSV-READ-CAP): a page after
      // the first carries `.gt("date", cursor)`, and the read stops on an empty page.
      let after: string | null = null;
      b.gt = (_column: string, value: string) => {
        after = value;
        return b;
      };
      b.then = (resolve: (v: unknown) => unknown) =>
        resolve(
          fake.csvError
            ? { data: null, error: fake.csvError }
            : {
                data: fake.csvRows.filter((r) => after === null || r.date > after),
                error: null,
              },
        );
    }
    return b;
  }
  return {
    createAdminClient: () => ({
      from: (table: string) => {
        fake.tablesSeen.push(table);
        return builder(table);
      },
    }),
  };
});

// Wrap the real builder in a spy, so the probe can be proven never to build.
vi.mock("./build-payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./build-payload")>();
  return { ...actual, buildFactsheetPayload: vi.fn(actual.buildFactsheetPayload) };
});

import {
  FACTSHEET_PROBE_DEADLINE_MS,
  FactsheetProbeTimeoutError,
  fetchAndBuildPayload,
  fetchAndBuildPayloadWithReason,
  probeFactsheetBuildable,
} from "./fetch-and-build-payload";
import type { NotBuildableReason } from "./fetch-and-build-payload";
import { buildFactsheetPayload } from "./build-payload";
import { captureToSentry } from "@/lib/sentry-capture";
import { withPublishedOrOwner } from "@/lib/visibility";
import { FIGURE_DEFS_VERSION, gateAnnualized } from "@/lib/figure-gate";
import { CVAR_MIN_OBS } from "@/lib/figure-conventions";
import { PINNED_BY_BASIS_ALIAS_NAMES, byBasisAliasRow } from "@/lib/test-helpers/by-basis-alias-row";

// Synthetic, UUID-shaped ids: `withPublishedOrOwner` fails closed on a non-UUID.
const OWNER_ID = "00000000-0000-4000-8000-0000000000a1";
const STRATEGY_ID = "00000000-0000-4000-8000-0000000000b2";
const ownerVisibility = <Q,>(q: Q): Q => withPublishedOrOwner(q, OWNER_ID);

/** N consecutive synthetic calendar days from 2024-01-02, as {date, value}. */
function points(n: number): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  const start = Date.parse("2024-01-02T00:00:00Z");
  for (let i = 0; i < n; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, value: ((i % 7) - 3) / 1000 });
  }
  return out;
}

function strategyRow(analytics: Row): Row {
  return {
    id: STRATEGY_ID,
    name: "Synthetic Buildability Fixture",
    codename: null,
    disclosure_tier: null,
    status: "draft",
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
    strategy_analytics: analytics,
  };
}

// DBACC-01 (Phase 243 plan 03): the builder reads `metrics_json_by_basis` only as 21 named
// aliases. A seed may still say `metrics_json_by_basis: {...}` in its readable writer shape; it is
// translated here, once, into the alias fields PostgREST would answer, and the key is dropped so
// the builder can never be handed the whole column.
function analyticsRow(over: Row): Row {
  const { metrics_json_by_basis, ...rest } = over;
  return {
    daily_returns: null,
    returns_series: null,
    computed_at: "2024-03-01T00:00:00Z",
    data_quality_flags: null,
    computation_status: "complete",
    ...byBasisAliasRow(metrics_json_by_basis),
    ...rest,
  };
}

function seed(
  row: Row | null,
  csv: { date: string; daily_return: number }[] = [],
  error: unknown = null,
  csvError: unknown = null,
) {
  fake.strategyResult = { data: row, error };
  fake.csvRows = csv;
  fake.csvError = csvError;
}

beforeEach(() => {
  fake.strategyResult = { data: null, error: null };
  fake.csvRows = [];
  fake.csvError = null;
  fake.tablesSeen = [];
  fake.strategySelects = [];
  fake.orFilters = [];
  fake.signals = [];
  fake.strategyHangs = false;
  fake.btcRows = [];
  fake.btcError = null;
  vi.mocked(captureToSentry).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("WR-02 reproduction — the owner reads 'complete' and the builder answers null", () => {
  it("REPRO-SINGLE-ONE-POINT: a complete single-key row with ONE dated return builds nothing", async () => {
    const row = strategyRow(analyticsRow({ daily_returns: [{ date: "2024-01-02", value: 0.01 }] }));
    seed(row);
    // What the owner's surfaces read: the embed's status is a terminal success.
    expect((row.strategy_analytics as Row).computation_status).toBe("complete");
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).toBeNull();
    expect(fake.orFilters.some((f) => f.includes(OWNER_ID))).toBe(true);
  });

  it("REPRO-COMPOSITE-PRE86: a complete composite with no persisted headline builds nothing, despite two csv rows", async () => {
    const row = strategyRow(
      analyticsRow({ data_quality_flags: { composite: true }, metrics_json_by_basis: null }),
    );
    seed(row, [
      { date: "2024-01-02", daily_return: 0.01 },
      { date: "2024-01-03", daily_return: -0.005 },
    ]);
    expect((row.strategy_analytics as Row).computation_status).toBe("complete");
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).toBeNull();
    expect(fake.tablesSeen).toContain("csv_daily_returns");
    expect(fake.orFilters.some((f) => f.includes(OWNER_ID))).toBe(true);
  });

  it("CONTROL-BUILDABLE: a complete single-key row with 30 dated returns builds, so the harness can build", async () => {
    seed(strategyRow(analyticsRow({ daily_returns: points(30) })));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.strategyId).toBe(STRATEGY_ID);
    expect(fake.orFilters.some((f) => f.includes(OWNER_ID))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SC2 / D-04 / D-07 — the probe and the builder decide from ONE resolve stage.
// ---------------------------------------------------------------------------

const FULL_CASH = {
  cumulative_return: 0.05,
  volatility: 0.12,
  max_drawdown: -0.04,
  cagr: 0.31,
  sharpe: 1.4,
  sortino: 2.1,
  calmar: 3.0,
};

function csvRows(n: number): { date: string; daily_return: number }[] {
  return points(n).map((p) => ({ date: p.date, daily_return: p.value }));
}

/** A 31-point cumprod wealth curve, the shape the analytics service writes to returns_series. */
function wealthCurve(n: number): { date: string; value: number }[] {
  let w = 1;
  return points(n).map((p) => {
    w *= 1 + p.value;
    return { date: p.date, value: w };
  });
}

const composite = (over: Row) =>
  strategyRow(analyticsRow({ data_quality_flags: { composite: true }, ...over }));
const single = (over: Row) => strategyRow(analyticsRow(over));

const thirty = points(30);
const flatDict = Object.fromEntries(thirty.map((p) => [p.date, p.value]));
const nestedDict: Record<string, Record<string, number>> = {};
for (const p of thirty) {
  const [y, m, d] = p.date.split("-");
  (nestedDict[y] ??= {})[`${Number(m)}-${Number(d)}`] = p.value;
}

type Fixture = {
  name: string;
  row: Row | null;
  csv?: { date: string; daily_return: number }[];
  error?: unknown;
  /** Phase 169 (D-41): the composite's `csv_daily_returns` read fails with this. */
  csvError?: unknown;
  /** The absolute expectation: null when a reason is named, else a payload. */
  reason: NotBuildableReason | null;
};

const PARITY: Fixture[] = [
  { name: "admin read error", row: null, error: { message: "synthetic outage", code: "XX000" }, reason: "read_error" },
  { name: "no row", row: null, reason: "not_visible" },
  { name: "status failed with a good series", row: single({ computation_status: "failed", daily_returns: thirty }), reason: "not_computed" },
  { name: "status computing", row: single({ computation_status: "computing", daily_returns: thirty }), reason: "not_computed" },
  { name: "composite, metrics_json_by_basis null", row: composite({ metrics_json_by_basis: null }), csv: csvRows(30), reason: "composite_unbuildable" },
  { name: "composite, valid headline, empty csv read", row: composite({ metrics_json_by_basis: { cash_settlement: FULL_CASH } }), csv: [], reason: "composite_unbuildable" },
  // Phase 169 (D-41): a FAILED csv read is an outage, not an empty composite.
  {
    name: "composite, valid headline, csv read error",
    row: composite({ metrics_json_by_basis: { cash_settlement: FULL_CASH } }),
    csvError: { message: "synthetic csv outage", code: "57014" },
    reason: "read_error",
  },
  { name: "composite, valid headline, one csv row", row: composite({ metrics_json_by_basis: { cash_settlement: FULL_CASH } }), csv: csvRows(1), reason: "composite_unbuildable" },
  { name: "composite, valid headline, 30 csv rows", row: composite({ metrics_json_by_basis: { cash_settlement: FULL_CASH } }), csv: csvRows(30), reason: null },
  { name: "single-key, daily_returns and returns_series null", row: single({}), reason: "too_few_points" },
  { name: "single-key, one point", row: single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }] }), reason: "too_few_points" },
  {
    name: "single-key, one point duplicated",
    row: single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }, { date: "2024-01-02", value: 0.01 }] }),
    reason: "too_few_points",
  },
  {
    // 167.2.1-REVIEW-SFH M-3: two stored dated entries, one dropped as
    // malformed. "Fewer than 2 days of returns" would be false; this was
    // `too_few_points` until the review.
    name: "single-key, one finite point plus one NaN",
    row: single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }, { date: "2024-01-03", value: NaN }] }),
    reason: "malformed_series",
  },
  {
    name: "single-key, three numeric-string values",
    row: single({
      daily_returns: [
        { date: "2024-01-02", value: "0.01" },
        { date: "2024-01-03", value: "0.02" },
        { date: "2024-01-04", value: "-0.01" },
      ],
    }),
    reason: "malformed_series",
  },
  {
    name: "single-key, returns_series-only curve of non-positive wealth points",
    row: single({ returns_series: points(5).map((p) => ({ date: p.date, value: 0 })) }),
    reason: "malformed_series",
  },
  {
    // G3-1 (a): the boundary, both sides. MIN_FACTSHEET_SERIES_POINTS = 2 returns. One stored
    // curve point is one return (w0 - 1 against the implicit 1.0 base): still short. Two stored
    // points are two returns (they were one return before day 0 was read): buildable.
    name: "single-key, returns_series-only curve of one wealth point (one return)",
    row: single({ returns_series: wealthCurve(1) }),
    reason: "too_few_points",
  },
  {
    name: "single-key, returns_series-only curve of two wealth points (two returns, day 0 included)",
    row: single({ returns_series: wealthCurve(2) }),
    reason: null,
  },
  {
    // 167.2.1-REVIEW-SFH-R2 N-5: the builder reads `daily_returns` whenever it
    // normalizes to an entry, so the long wealth curve is never read and is
    // never counted. This was `malformed_series` until the fix.
    name: "single-key, one valid daily_returns point beside a long returns_series",
    row: single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }], returns_series: wealthCurve(31) }),
    reason: "too_few_points",
  },
  {
    // N-5: the same shadowing, with the read column genuinely malformed.
    name: "single-key, one finite point plus one NaN beside a long returns_series",
    row: single({
      daily_returns: [{ date: "2024-01-02", value: 0.01 }, { date: "2024-01-03", value: NaN }],
      returns_series: wealthCurve(31),
    }),
    reason: "malformed_series",
  },
  {
    name: "single-key, two good points",
    row: single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }, { date: "2024-01-03", value: -0.02 }] }),
    reason: null,
  },
  { name: "single-key, 30 points as an array", row: single({ daily_returns: thirty }), reason: null },
  { name: "single-key, 30 points as a flat date dict", row: single({ daily_returns: flatDict }), reason: null },
  { name: "single-key, 30 points as a nested year dict", row: single({ daily_returns: nestedDict }), reason: null },
  { name: "single-key, returns_series-only equity curve", row: single({ returns_series: wealthCurve(31) }), reason: null },
];

describe("167.2.1 SC2 — probeFactsheetBuildable agrees with fetchAndBuildPayload on every fixture", () => {
  for (const f of PARITY) {
    it(`PARITY ${f.name}: ${f.reason ?? "buildable"}`, async () => {
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);

      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      fake.tablesSeen = [];
      fake.analyticsSelects = [];
      fake.orFilters = [];
      const buildsBefore = vi.mocked(buildFactsheetPayload).mock.calls.length;
      const probe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);

      // The absolute expectation, so parity cannot pass with both sides wrong.
      if (f.reason === null) {
        expect(payload).not.toBeNull();
        expect(probe).toEqual({ buildable: true });
      } else {
        expect(payload).toBeNull();
        // The detail keys (code, gate, source) have their own cases below.
        expect(probe).toMatchObject({ buildable: false, reason: f.reason });
      }
      // The invariant the probe's doc comment states.
      expect(probe.buildable).toBe(payload !== null);
      // The probe is the resolve stage and nothing else: no build. No PARITY
      // fixture carries a by-basis object, so none reads a basis series (the
      // gated MTM / smoothed reads live in the resolve stage since review round
      // 1, WR-05, and run only for a row that carries one).
      expect(vi.mocked(buildFactsheetPayload).mock.calls.length).toBe(buildsBefore);
      // Phase 169.1 (D-30, D-83 (a) scope, accepted): a composite row's resolve
      // reads the cash_settlement CONVENTIONS echo, one read per composite, which
      // is not a basis series. Every other strategy_analytics_series read is still
      // refused, and a single-key row reads none at all.
      expect(fake.analyticsSelects.filter((sel) => sel !== "conventions:payload->conventions")).toEqual([]);
      if (!f.name.startsWith("composite")) expect(fake.tablesSeen).not.toContain("strategy_analytics_series");
      // The visibility predicate is REQUIRED and reached the probe's query.
      expect(fake.orFilters.some((flt) => flt.includes(OWNER_ID))).toBe(true);
    });
  }

  it("WR-03 WITH-REASON: the reason-carrying build answers the probe's reason from ONE resolve, on every fixture", async () => {
    for (const f of PARITY) {
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      fake.tablesSeen = [];
      const built = await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility);
      // One resolve: the strategies row is read exactly once.
      expect(fake.tablesSeen.filter((t) => t === "strategies"), f.name).toHaveLength(1);
      expect(built.reason, f.name).toBe(f.reason);
      expect(built.payload === null, f.name).toBe(f.reason !== null);
    }
  });

  // 164.6.6.3.3 D-08: a `failed` analytics row carries one extra fact out of the
  // resolve stage, so the owner page and /strategies can say "analytics could
  // not be computed" instead of the generic "factsheet could not be built". A
  // `computing` row (same reason, same series) must not carry it.
  it("D-08 analyticsFailed: set for a failed analytics row only, on the probe and the reason-carrying build; the failed and computing fixtures differ by that key alone", async () => {
    const failedFx = PARITY.find((f) => f.name === "status failed with a good series")!;
    const computingFx = PARITY.find((f) => f.name === "status computing")!;

    seed(failedFx.row, [], null, null);
    const failedProbe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
    seed(computingFx.row, [], null, null);
    const computingProbe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
    expect(failedProbe).toEqual({ buildable: false, reason: "not_computed", analyticsFailed: true });
    expect(computingProbe).toEqual({ buildable: false, reason: "not_computed" });
    expect("analyticsFailed" in computingProbe).toBe(false);

    seed(failedFx.row, [], null, null);
    const failedBuilt = await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility);
    seed(computingFx.row, [], null, null);
    const computingBuilt = await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility);
    expect(failedBuilt).toEqual({ payload: null, reason: "not_computed", analyticsFailed: true });
    expect(computingBuilt).toEqual({ payload: null, reason: "not_computed" });
    expect("analyticsFailed" in computingBuilt).toBe(false);
  });

  it("D-08 PROBE CONTRACT: no other refusal carries analyticsFailed, so a reason with no detail still equals { buildable: false, reason }", async () => {
    for (const f of PARITY.filter((x) => x.reason !== null && x.name !== "status failed with a good series")) {
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      const probe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
      expect("analyticsFailed" in probe, f.name).toBe(false);
    }
  });

  it("SFH M-1 LOG LABEL: a probe's resolve logs as a probe, never as a factsheet build, and a build logs as a build", async () => {
    const warn = vi.mocked(console.warn);
    const lines = () => warn.mock.calls.map((c) => String(c[0]));
    for (const f of PARITY.filter((x) => x.reason === "not_computed" || x.reason === "too_few_points")) {
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      warn.mockClear();
      await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
      expect(lines().length, f.name).toBeGreaterThan(0);
      for (const line of lines()) {
        expect(line, f.name).toContain("resolve(probe)");
        expect(line, f.name).not.toContain("fetchAndBuildPayload");
      }
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      warn.mockClear();
      await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(lines().some((l) => l.includes("resolve(build)")), f.name).toBe(true);
      expect(lines().some((l) => l.includes("resolve(probe)")), f.name).toBe(false);
    }
  });

  // 167.2.1-REVIEW-R2 WR-01 / SFH-R2 N-1 — the stage captures for a BUILD
  // only. A probe runs once per computed row on every /strategies load, so a
  // capture per probe was N events per navigation for as long as the rows
  // (or the pool) stayed that way; the probe returns the facts instead, and
  // `StrategiesPage` sends one event per page load.
  it("SFH M-2 READ-ERROR CAPTURE: a failed admin read is captured once by a build, with its code; a probe returns the code and captures nothing", async () => {
    const outage = PARITY.find((f) => f.reason === "read_error")!;
    seed(outage.row, [], outage.error);
    vi.mocked(captureToSentry).mockClear();
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(captureToSentry).mock.calls[0][1]).toEqual({
      // 167.2.1-REVIEW-R2 IN-02: a build's event names its row.
      tags: { stage: "factsheet-resolve", caller: "build", reason: "read_error", code: "XX000", strategy_id: STRATEGY_ID },
    });

    seed(outage.row, [], outage.error);
    vi.mocked(captureToSentry).mockClear();
    expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility)).toEqual({
      buildable: false,
      reason: "read_error",
      code: "XX000",
    });
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
    // An error with no code carries the "none" the build would have tagged.
    seed(null, [], { message: "synthetic outage, no code" });
    expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility)).toEqual({
      buildable: false,
      reason: "read_error",
      code: "none",
    });

    // A row that is simply not visible is not an outage, and is not captured.
    seed(null);
    vi.mocked(captureToSentry).mockClear();
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  it("SFH H-1 COMPOSITE CAPTURE: every composite refusal a build reaches is captured once at warning, naming its gate; a probe returns the gate and captures nothing", async () => {
    const cases: Array<[string, string]> = [
      ["composite, metrics_json_by_basis null", "headline"],
      ["composite, valid headline, empty csv read", "empty_series"],
      ["composite, valid headline, one csv row", "short_series"],
    ];
    for (const [name, gate] of cases) {
      const f = PARITY.find((x) => x.name === name)!;
      seed(f.row, f.csv ?? []);
      vi.mocked(captureToSentry).mockClear();
      expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility), name).toEqual({
        buildable: false,
        reason: "composite_unbuildable",
        gate,
      });
      expect(vi.mocked(captureToSentry), name).not.toHaveBeenCalled();
      seed(f.row, f.csv ?? []);
      vi.mocked(captureToSentry).mockClear();
      await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(vi.mocked(captureToSentry), name).toHaveBeenCalledTimes(1);
      expect(vi.mocked(captureToSentry).mock.calls[0][1], name).toEqual({
        level: "warning",
        tags: { stage: "factsheet-resolve-composite", caller: "build", gate, strategy_id: STRATEGY_ID },
      });
    }
    // The case the finding is about: a csv read OUTAGE. Phase 169 (D-41) makes
    // it `read_error` with its code, exactly as a failed strategies read, and
    // NOT a composite refusal: the reader throws `CompositeSeriesReadError` and
    // the resolve stage names it, so the public factsheet cache never stores
    // it for the run. A build captures it once, as an outage; a probe returns
    // the code and captures nothing.
    // Lineage (2026-09-29, 169-07): until 169 D-41 this arm pinned the fold,
    // `fetchAndBuildPayload` null with tags `{ caller: "build", gate: "empty_series" }`.
    const outage = PARITY.find((x) => x.name === "composite, valid headline, csv read error")!;
    seed(outage.row, outage.csv ?? [], null, outage.csvError);
    vi.mocked(captureToSentry).mockClear();
    expect(await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility)).toEqual({
      payload: null,
      reason: "read_error",
    });
    expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(captureToSentry).mock.calls[0][1]).toEqual({
      tags: {
        stage: "factsheet-resolve",
        caller: "build",
        reason: "read_error",
        code: "57014",
        strategy_id: STRATEGY_ID,
        read: "csv_daily_returns",
      },
      // SFH L-2 (review round 1): the PostgREST message rides in `extra`.
      extra: { errorMessage: "synthetic csv outage" },
    });
    seed(outage.row, outage.csv ?? [], null, outage.csvError);
    vi.mocked(captureToSentry).mockClear();
    expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility)).toEqual({
      buildable: false,
      reason: "read_error",
      code: "57014",
    });
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
    // A single-key series that is genuinely short is a data fact: no event.
    seed(single({ daily_returns: [{ date: "2024-01-02", value: 0.01 }] }));
    fake.csvError = null;
    vi.mocked(captureToSentry).mockClear();
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();
  });

  it("SFH M-3 MALFORMED CAPTURE: a malformed stored series is captured by a build with its counts; a probe returns gate and source; a genuinely short one is neither", async () => {
    for (const f of PARITY.filter((x) => x.reason === "malformed_series")) {
      // SFH-R2 N-5: the counted column, which is the one the builder reads.
      const source = f.name.includes("returns_series-only") ? "returns_series" : "daily_returns";
      seed(f.row);
      vi.mocked(captureToSentry).mockClear();
      const probe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
      expect(probe, f.name).toMatchObject({ buildable: false, reason: "malformed_series", source });
      expect(vi.mocked(captureToSentry), f.name).not.toHaveBeenCalled();

      seed(f.row);
      await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(vi.mocked(captureToSentry), f.name).toHaveBeenCalledTimes(1);
      const ctx = vi.mocked(captureToSentry).mock.calls[0][1] as {
        tags: Record<string, string>;
        extra: { storedReturns: number; resolvedEntries: number };
      };
      expect(ctx.tags.stage, f.name).toBe("factsheet-resolve-malformed");
      expect(ctx.tags.caller, f.name).toBe("build");
      expect(ctx.tags.gate, f.name).toBe((probe as { gate?: string }).gate);
      expect(ctx.tags.source, f.name).toBe(source);
      expect(ctx.tags.strategy_id, f.name).toBe(STRATEGY_ID);
      expect(ctx.extra.storedReturns, f.name).toBeGreaterThanOrEqual(2);
      expect(ctx.extra.resolvedEntries, f.name).toBeLessThan(2);
    }
    for (const f of PARITY.filter((x) => x.reason === "too_few_points")) {
      seed(f.row);
      vi.mocked(captureToSentry).mockClear();
      await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(vi.mocked(captureToSentry), f.name).not.toHaveBeenCalled();
    }
  });

  it("SFH-R2 N-3 PROBE DEADLINE: a hung read rejects with FactsheetProbeTimeoutError at the deadline and is aborted; a build passes no signal", async () => {
    seed(single({ daily_returns: thirty }));
    fake.strategyHangs = true;
    vi.useFakeTimers();
    try {
      const probe = probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
      const outcome = probe.then(
        (v) => ({ ok: true as const, v }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      await vi.advanceTimersByTimeAsync(FACTSHEET_PROBE_DEADLINE_MS - 1);
      expect(fake.signals).toHaveLength(1);
      expect(fake.signals[0].aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const settled = await outcome;
      expect(settled.ok).toBe(false);
      const err = (settled as { e: unknown }).e;
      expect(err).toBeInstanceOf(FactsheetProbeTimeoutError);
      expect((err as Error).name).toBe("FactsheetProbeTimeoutError");
      expect((err as FactsheetProbeTimeoutError).deadlineMs).toBe(FACTSHEET_PROBE_DEADLINE_MS);
      // The deadline aborted the query it was given.
      expect(fake.signals[0].aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    // The aborted read is a consequence of the deadline, not a second outage.
    expect(vi.mocked(captureToSentry)).not.toHaveBeenCalled();

    // A probe that answers in time clears its timer and resolves normally.
    fake.strategyHangs = false;
    fake.signals = [];
    expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility)).toEqual({ buildable: true });
    expect(fake.signals).toHaveLength(1);
    expect(fake.signals[0].aborted).toBe(false);

    // A build is not a probe: its query carries no signal.
    fake.signals = [];
    expect(await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility)).not.toBeNull();
    expect(fake.signals).toEqual([]);
  });

  it("NO-NULL-AFTER-RESOLVE: every fixture the probe calls buildable builds a payload", async () => {
    let okResolves = 0;
    for (const f of PARITY) {
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      const probe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
      if (!probe.buildable) continue;
      okResolves++;
      seed(f.row, f.csv ?? [], f.error ?? null, f.csvError ?? null);
      expect(await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility), f.name).not.toBeNull();
    }
    // The loop must have exercised the ok branch, or it proves nothing.
    expect(okResolves).toBe(PARITY.filter((f) => f.reason === null).length);
    expect(okResolves).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 167.2.1-REVIEW WR-04 — NO-NULL-AFTER-RESOLVE, the STRUCTURAL half.
//
// The table above samples: a new null exit on a branch no fixture reaches
// (an options/MTM basis arm, an asset_class branch, a gap_spans path) would
// leave it green. The guarantee is therefore carried by the types:
// `hasBuildableSeries` narrows to `BuildableSeries`, `buildFactsheetPayload`
// is typed non-null for one, and the two build bodies past the gates declare a
// non-null return, so a `return null` added there does not compile. This scan
// pins the declarations that make that true, so a rebase cannot quietly widen
// a return type back to `| null` or add a third gate in front of the build.
// ---------------------------------------------------------------------------

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Return type text and body of the IMPLEMENTATION of `function name(` (overload signatures skipped). */
function implementationOf(src: string, name: string): { returnType: string; body: string } {
  const needle = `function ${name}(`;
  let from = 0;
  for (;;) {
    const at = src.indexOf(needle, from);
    if (at < 0) throw new Error(`no implementation of ${name}`);
    let i = at + needle.length;
    let depth = 1;
    while (depth > 0) {
      const c = src[i++];
      if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    const brace = src.indexOf("{", i);
    const semi = src.indexOf(";", i);
    if (semi >= 0 && semi < brace) {
      from = i;
      continue; // an overload signature
    }
    const returnType = src.slice(i, brace).trim();
    let j = brace + 1;
    depth = 1;
    while (depth > 0) {
      const c = src[j++];
      if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    return { returnType, body: src.slice(brace, j) };
  }
}

const RETURN_NULL = /\breturn\s+null\b/g;
const readLib = (file: string) =>
  stripComments(readFileSync(join(__dirname, file), "utf8"));

describe("167.2.1 WR-04 — NO-NULL-AFTER-RESOLVE holds by construction", () => {
  it("the one resolve-and-build answers no payload only on a failed resolve", () => {
    const src = readLib("fetch-and-build-payload.ts");
    const { body } = implementationOf(src, "resolveAndBuild");
    expect(body.match(/payload: null/g) ?? []).toHaveLength(1);
    expect(body).toMatch(/if \(!resolved\.ok\) return \{ payload: null, reason: resolved\.reason/);
    expect(body.match(RETURN_NULL) ?? []).toEqual([]);
    // Both exported builders go through it, and add no null exit of their own.
    for (const name of ["fetchAndBuildPayload", "fetchAndBuildPayloadWithReason"]) {
      const exported = implementationOf(src, name);
      expect(exported.body, name).toContain("resolveAndBuild(id, visibility)");
      expect(exported.body.match(RETURN_NULL) ?? [], name).toEqual([]);
    }
  });

  it("the build past the resolve stage declares a non-null payload and has no null exit", () => {
    const { returnType, body } = implementationOf(readLib("fetch-and-build-payload.ts"), "buildFromResolved");
    expect(returnType).toBe(": Promise<FactsheetPayload>");
    expect(body.match(RETURN_NULL) ?? []).toEqual([]);
    expect(body).toContain("buildFactsheetPayload(");
  });

  it("buildFactsheetPayload keeps exactly its two gates, and its build body declares a non-null payload", () => {
    const src = readLib("build-payload.ts");
    const gate = implementationOf(src, "buildFactsheetPayload");
    expect(gate.body.match(RETURN_NULL) ?? []).toHaveLength(2);
    expect(gate.body).toContain("hasBuildableSeries(dailyReturns)");
    expect(gate.body).toContain("return buildFromBuildableSeries(");
    const build = implementationOf(src, "buildFromBuildableSeries");
    expect(build.returnType).toBe(": FactsheetPayload");
    expect(build.body.match(RETURN_NULL) ?? []).toEqual([]);
    // The overload that makes a BuildableSeries build non-null is still there.
    expect(src).toMatch(/dailyReturns: BuildableSeries,\s*opts\?: BuildFactsheetOpts,\s*\): FactsheetPayload;/);
    expect(src).toMatch(/export function hasBuildableSeries\(rows: DailyReturn\[\]\): rows is BuildableSeries/);
  });
});

// ---------------------------------------------------------------------------
// Review round 1 (WR-05 moved the single-key basis assembly into the resolve
// stage; WR-01 made its persisted-headline defects reach Sentry). The probe
// runs once per computed row on every /strategies load, so it must never
// capture (167.2.1-REVIEW-R2 WR-01): a build captures a defect once, a probe
// captures nothing.
// ---------------------------------------------------------------------------
describe("review round 1 — a persisted-headline defect is captured by a build, never by a probe", () => {
  const SEVEN = {
    cumulative_return: 0.05,
    volatility: 0.12,
    max_drawdown: -0.04,
    cagr: 0.31,
    sharpe: 1.4,
    sortino: 2.1,
    calmar: 3.0,
  };

  it.each([
    ["the select did not project the seven scalars (missing_keys)", {}],
    ["a rankable row stores a null cumulative_return", { ...SEVEN, cumulative_return: null }],
  ])("%s: the build captures once, the probe captures nothing", async (_label, scalars) => {
    seed(single({ daily_returns: points(30), ...scalars }));
    expect(await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility)).not.toBeNull();
    expect(vi.mocked(captureToSentry)).toHaveBeenCalledTimes(1);

    vi.mocked(captureToSentry).mockClear();
    seed(single({ daily_returns: points(30), ...scalars }));
    expect(await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility)).toEqual({ buildable: true });
    expect(vi.mocked(captureToSentry), "the probe sent a per-row event").not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Phase 164.6.6.2 plan 05 (D-08, D-09) — the factsheet reads ONE field,
// `payload.returnsUnit`, set once in `buildFromResolved` from
// `strategy_analytics.data_quality_flags.native_unit` through `parseReturnsUnit`.
// A USD payload must not even carry the KEY (a conditional spread, so the
// build-payload snapshot and every USD cache entry stay byte-identical).
// ---------------------------------------------------------------------------
describe("164.6.6.2 plan 05 — native_unit on the analytics row becomes payload.returnsUnit", () => {
  it("a BTC-flagged row carries returnsUnit BTC", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "BTC" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.returnsUnit).toBe("BTC");
  });

  it("the unit is whatever the flag says, never a hard-coded BTC", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "ETH" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.returnsUnit).toBe("ETH");
  });

  it.each([
    ["absent flag (a USD strategy)", null],
    ["a flags blob without native_unit", { insufficient_window: false }],
    ["a lower-case unit", { native_unit: "btc" }],
    ["a markup unit", { native_unit: "BTC<script>" }],
    ["a non-string unit", { native_unit: 5 }],
    ["a null unit", { native_unit: null }],
  ])("%s: the payload has no returnsUnit KEY at all", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("returnsUnit" in (payload as object)).toBe(false);
  });

  it("the unit comes from the analytics flag and never from the api_keys read", () => {
    const src = readFileSync(join(__dirname, "fetch-and-build-payload.ts"), "utf8");
    expect(src).toContain("parseReturnsUnit(dqf?.native_unit)");
    expect(src).not.toMatch(/account_currency|account_balance_native/);
  });
});

// ---------------------------------------------------------------------------
// Phase 256 OKXUNITSWITCH plan 05 (SC-3) — the stored unit switch becomes
// `payload.unitSwitch`, its sidecar `payload.unitSegments`, and a switched row
// NEVER becomes a native-unit strategy (`returnsUnit`, `usdView` stay unset).
// Absent or malformed reads as a USD payload: no key at all.
// ---------------------------------------------------------------------------
describe("256 plan 05 — unit_switch on the analytics row becomes payload.unitSwitch", () => {
  const SWITCH_FLAG = { coin: "BTC", last_usd_day: "2024-01-20", first_coin_return_day: "2024-01-21" };
  const SIDECAR = {
    version: 1,
    segments: [
      { unit: "USD", from_day: "2024-01-02", to_day: "2024-01-20", returns: [{ date: "2024-01-19", value: 0.01 }, { date: "2024-01-20", value: -0.01 }] },
      { unit: "BTC", base_day: "2024-01-20", from_day: "2024-01-21", to_day: "2024-01-22", returns: [{ date: "2024-01-21", value: 0.02 }, { date: "2024-01-22", value: 0.01 }] },
    ],
    unpriced_days: ["2024-01-22"],
  };

  it("a switched row carries unitSwitch and unitSegments and leaves returnsUnit and usdView unset", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { unit_switch: SWITCH_FLAG }, unit_segments: SIDECAR }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.unitSwitch).toEqual({ fromUnit: "USD", toUnit: "BTC", lastFromDay: "2024-01-20", firstToDay: "2024-01-21" });
    expect(payload?.unitSegments?.baseDay).toBe("2024-01-20");
    expect(payload?.unitSegments?.unpricedDays).toEqual(["2024-01-22"]);
    expect(payload?.unitSegments?.toReturns).toHaveLength(2);
    // The headline stays whole-record USD: no native-unit machinery is switched on.
    expect(payload?.returnsUnit).toBeUndefined();
    expect("returnsUnit" in (payload as object)).toBe(false);
    expect("usdView" in (payload as object)).toBe(false);
    expect("usdViewUnavailable" in (payload as object)).toBe(false);
  });

  it("a flag with no sidecar carries unitSwitch alone (the sentence still renders, the chart stays single)", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { unit_switch: SWITCH_FLAG }, unit_segments: null }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.unitSwitch?.toUnit).toBe("BTC");
    expect("unitSegments" in (payload as object)).toBe(false);
  });

  it("a sidecar that disagrees with the flag is dropped, the flag is kept", async () => {
    const wrong = { ...SIDECAR, segments: [SIDECAR.segments[0], { ...SIDECAR.segments[1], base_day: "2024-01-19" }] };
    seed(single({ daily_returns: points(30), data_quality_flags: { unit_switch: SWITCH_FLAG }, unit_segments: wrong }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.unitSwitch).toBeDefined();
    expect("unitSegments" in (payload as object)).toBe(false);
  });

  it.each([
    ["no flag at all", null],
    ["a flags blob without unit_switch", { insufficient_window: false }],
    ["a lower-case coin", { unit_switch: { ...SWITCH_FLAG, coin: "btc" } }],
    ["USD as the coin", { unit_switch: { ...SWITCH_FLAG, coin: "USD" } }],
    ["a non-ISO day", { unit_switch: { ...SWITCH_FLAG, last_usd_day: "20 Jan" } }],
    ["a first coin day two days after the last USD day", { unit_switch: { ...SWITCH_FLAG, first_coin_return_day: "2024-01-22" } }],
    ["a non-object marker", { unit_switch: "BTC" }],
  ])("%s: the payload has neither key, even with a sidecar stored", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags, unit_segments: SIDECAR }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("unitSwitch" in (payload as object)).toBe(false);
    expect("unitSegments" in (payload as object)).toBe(false);
  });

  it("a composite never carries a unit switch", async () => {
    // The "composite, valid headline, 30 csv rows" shape of the matrix above: it builds, so the
    // absence assertions below always run (a null payload would make them vacuous).
    seed(
      composite({
        metrics_json_by_basis: { cash_settlement: FULL_CASH },
        data_quality_flags: { composite: true, unit_switch: SWITCH_FLAG },
        unit_segments: SIDECAR,
      }),
      csvRows(30),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("unitSwitch" in (payload as object)).toBe(false);
    expect("unitSegments" in (payload as object)).toBe(false);
  });

  it("the sidecar column is in the analytics select, and the flag is read through the one parser", () => {
    const src = readFileSync(join(__dirname, "fetch-and-build-payload.ts"), "utf8");
    expect(src).toMatch(/series_provenance, unit_segments,/);
    expect(src).toContain("parseUnitSwitch(dqf?.unit_switch)");
    expect(src).not.toMatch(/returnsUnit:\s*unitSwitch/);
  });
});

// ---------------------------------------------------------------------------
// Phase 164.6.6.2 (D-25) — `data_quality_flags.small_base_measured` on the analytics
// row becomes `payload.dataQuality.smallBaseMeasured` through the ONE shared owner
// (`singleKeyDataQuality`), present only when the persisted flag is literally true.
// ---------------------------------------------------------------------------
describe("164.6.6.2 D-25 — small_base_measured on the analytics row reaches the payload", () => {
  it("a flagged row carries dataQuality.smallBaseMeasured true", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "BTC", small_base_measured: true } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.dataQuality?.smallBaseMeasured).toBe(true);
  });

  it.each([
    ["absent flag", null],
    ["a flags blob without it", { native_unit: "BTC" }],
    ["false", { small_base_measured: false }],
    ["the string true", { small_base_measured: "true" }],
    ["a number", { small_base_measured: 1 }],
  ])("%s: the payload has no smallBaseMeasured KEY", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.dataQuality && "smallBaseMeasured" in payload.dataQuality).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase 164.6.6.2.3 (D-07) — `data_quality_flags.flow_timing_day_level` on the
// analytics row becomes `payload.dataQuality.flowTimingDayLevel` through the same
// shared owner, present only when the persisted flag is literally true. D-14: a
// stored row that still carries the retired flow-dominance flag names no reason.
// ---------------------------------------------------------------------------
describe("164.6.6.2.3 D-07 — flow_timing_day_level on the analytics row reaches the payload", () => {
  it("a flagged row carries dataQuality.flowTimingDayLevel true", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "BTC", flow_timing_day_level: true } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.dataQuality?.flowTimingDayLevel).toBe(true);
  });

  it.each([
    ["absent flag", null],
    ["a flags blob without it", { native_unit: "BTC" }],
    ["false", { flow_timing_day_level: false }],
    ["null", { flow_timing_day_level: null }],
    ["the string true", { flow_timing_day_level: "true" }],
    ["a number", { flow_timing_day_level: 1 }],
  ])("%s: the payload has no flowTimingDayLevel KEY", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.dataQuality && "flowTimingDayLevel" in payload.dataQuality).toBe(false);
  });

  it("D-15: a flow_timing_day_level_large row carries dataQuality.flowTimingDayLevelLarge true", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { flow_timing_day_level: true, flow_timing_day_level_large: true } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.dataQuality?.flowTimingDayLevelLarge).toBe(true);
  });

  it.each([
    ["absent flag", null],
    ["a flags blob without it", { flow_timing_day_level: true }],
    ["false", { flow_timing_day_level_large: false }],
    ["the string true", { flow_timing_day_level_large: "true" }],
    ["a number", { flow_timing_day_level_large: 1 }],
  ])("D-15 %s: the payload has no flowTimingDayLevelLarge KEY", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.dataQuality && "flowTimingDayLevelLarge" in payload.dataQuality).toBe(false);
  });

  it("D-14: a stored retired flow-dominance flag reaches the payload as no guard reason", async () => {
    seed(
      single({
        daily_returns: points(30),
        data_quality_flags: { native_unit: "BTC", twr_chain_broken: true, headline_since: "2026-01-02", flow_dominated_guard: true },
      }),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.dataQuality?.twrChainBroken).toBe(true);
    expect(payload?.dataQuality && "headlineGuardReasons" in payload.dataQuality).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase 167.1.2.2.2 (TRADESYNC, plan 10) - the trade-fetch fact and the named-gap
// record reach the payload. F3: the venue is the api key's exchange, never
// `supported_exchanges`. Absence is null / [], never an epoch or now sentinel.
// ---------------------------------------------------------------------------
describe("167.1.2.2.2 plan 10 - tradesFetchedAt, tradeFetchVenue and unrecoveredGaps on the payload", () => {
  const FETCHED_AT = "2026-10-09T03:15:00+00:00";
  const withKey = (over: Row, extra: Row) => ({ ...single({ daily_returns: points(30), ...over }), ...extra });

  it("the strategies select asks for trades_fetched_at, series_provenance and ONLY the key's exchange", async () => {
    seed(single({ daily_returns: points(30) }));
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    const select = fake.strategySelects.join(" ");
    expect(select).toMatch(/trades_fetched_at/);
    expect(select).toMatch(/series_provenance/);
    expect(select).toMatch(/api_keys!strategies_api_key_id_fkey\s*\(\s*exchange\s*\)/);
  });

  it("a strategy with an api key carries the stamp, the lower-cased exchange and no gaps", async () => {
    seed(withKey({ trades_fetched_at: FETCHED_AT }, { api_keys: { exchange: "OKX" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.tradesFetchedAt).toBe("2026-10-09T03:15:00+00:00");
    expect(payload?.tradeFetchVenue).toBe("okx");
    expect(payload?.unrecoveredGaps).toEqual([]);
  });

  it("an array-shaped embed (a mocked or legacy client) reads the same venue", async () => {
    seed(withKey({ trades_fetched_at: FETCHED_AT }, { api_keys: [{ exchange: "bybit" }] }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.tradeFetchVenue).toBe("bybit");
  });

  it("F3: a CSV strategy that DECLARES okx in supported_exchanges has venue null", async () => {
    seed(withKey({}, { supported_exchanges: ["okx"], api_keys: null }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.tradeFetchVenue).toBeNull();
  });

  it("absence is null, never a sentinel: no stamp reads null, not an epoch and not now", async () => {
    seed(withKey({}, { api_keys: { exchange: "okx" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.tradesFetchedAt).toBeNull();
    expect(payload?.tradeFetchVenue).toBe("okx");
  });

  it("series_provenance.unrecovered_gaps reaches the payload through the validating parser", async () => {
    seed(
      withKey(
        {
          series_provenance: {
            legacy_ranges: [{ from: "2026-01-01", to: "2026-02-01" }],
            unrecovered_gaps: [
              { from: "2026-05-07", to: "2026-07-08", recorded_at: "2026-10-10T00:00:00Z" },
              { from: "2026-08-20", to: "2026-08-20" },
            ],
          },
        },
        { api_keys: { exchange: "okx" } },
      ),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.unrecoveredGaps).toEqual([
      { from: "2026-08-20", to: "2026-08-20" },
      { from: "2026-05-07", to: "2026-07-08" },
    ]);
  });

  it("167.1.2.2.2.1 plan 05: series_provenance.reconstructed_ranges reaches the payload beside the gap, without recorded_at", async () => {
    seed(
      withKey(
        {
          series_provenance: {
            reconstructed_ranges: [
              {
                from: "2026-07-01",
                to: "2026-08-01",
                source: "okx_bills_history_archive",
                recorded_at: "2026-10-20T10:00:00Z",
              },
            ],
            unrecovered_gaps: [{ from: "2026-05-24", to: "2026-06-30" }],
          },
        },
        { api_keys: { exchange: "okx" } },
      ),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.reconstructedRanges).toEqual([
      { from: "2026-07-01", to: "2026-08-01", source: "okx_bills_history_archive" },
    ]);
    expect(payload?.unrecoveredGaps).toEqual([{ from: "2026-05-24", to: "2026-06-30" }]);
  });

  it("167.1.2.2.2.1 review round 1 F5/IN-01: a malformed reconstructed_ranges is flagged on the payload and reported to Sentry once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    seed(
      withKey(
        {
          series_provenance: {
            reconstructed_ranges: [{ from: "2026-07-01", to: "2026-08-01", source: "manual" }],
          },
        },
        { api_keys: { exchange: "okx" } },
      ),
    );
    vi.mocked(captureToSentry).mockClear();
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.reconstructedRanges).toEqual([]);
    expect(payload?.reconstructedRangesUnavailable).toBe(true);
    const calls = vi
      .mocked(captureToSentry)
      .mock.calls.filter(([, o]) => o.tags.stage === "factsheet-reconstructed-ranges");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      tags: { stage: "factsheet-reconstructed-ranges", strategy_id: STRATEGY_ID },
      extra: { detail: "an entry carries an unknown source" },
    });
  });

  it("167.1.2.2.2.1 review round 1 F5/IN-01: an absent or valid reconstructed_ranges is not flagged and reports nothing", async () => {
    for (const provenance of [
      {},
      { reconstructed_ranges: [{ from: "2026-07-01", to: "2026-08-01", source: "okx_bills_history_archive" }] },
    ]) {
      seed(withKey({ series_provenance: provenance }, { api_keys: { exchange: "okx" } }));
      vi.mocked(captureToSentry).mockClear();
      const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(payload?.reconstructedRangesUnavailable ?? false).toBe(false);
      expect(
        vi.mocked(captureToSentry).mock.calls.filter(([, o]) => o.tags.stage === "factsheet-reconstructed-ranges"),
      ).toHaveLength(0);
    }
  });

  // Phase 210 PUBLICTRUTH D-16/D-17: a malformed gap record is not "no gaps". It names no gap,
  // flags the payload so the page says the record is unavailable, and reports once with only
  // the short reason (never the raw dates).
  it("a malformed provenance names no gap, flags the payload and reports once with only the reason", async () => {
    seed(withKey({ series_provenance: { unrecovered_gaps: [{ from: "2026-07-08", to: "2026-05-07" }] } }, {}));
    vi.mocked(captureToSentry).mockClear();
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.unrecoveredGaps).toEqual([]);
    expect(payload?.unrecoveredGapsUnavailable).toBe(true);
    const calls = vi
      .mocked(captureToSentry)
      .mock.calls.filter(([, o]) => o.tags.stage === "factsheet-unrecovered-gaps");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      tags: {
        stage: "factsheet-unrecovered-gaps",
        reason: "unrecovered_gaps_malformed",
        strategy_id: STRATEGY_ID,
      },
      extra: { detail: "an entry ends before it starts" },
    });
  });

  it("D-17: an absent or valid gap record is not flagged and reports nothing", async () => {
    for (const provenance of [{}, { unrecovered_gaps: [] }, { unrecovered_gaps: [{ from: "2026-05-07", to: "2026-07-08" }] }]) {
      seed(withKey({ series_provenance: provenance }, {}));
      vi.mocked(captureToSentry).mockClear();
      const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
      expect(payload).not.toBeNull();
      expect(payload).not.toHaveProperty("unrecoveredGapsUnavailable");
      expect(
        vi.mocked(captureToSentry).mock.calls.filter(([, o]) => o.tags.stage === "factsheet-unrecovered-gaps"),
      ).toHaveLength(0);
    }
  });

  it("T-210-11: the gap report carries the reason string only, never the offending dates", async () => {
    seed(withKey({ series_provenance: { unrecovered_gaps: [{ from: "2026-07-08", to: "2026-05-07" }] } }, {}));
    vi.mocked(captureToSentry).mockClear();
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    const call = vi
      .mocked(captureToSentry)
      .mock.calls.find(([, o]) => o.tags.stage === "factsheet-unrecovered-gaps");
    expect(call).toBeDefined();
    const extra = JSON.stringify(call![1].extra);
    expect(extra).not.toContain("2026-07-08");
    expect(extra).not.toContain("2026-05-07");
  });

  it("an analytics row with none of the three columns still builds, with null, null and []", async () => {
    seed(single({ daily_returns: points(30) }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.tradesFetchedAt).toBeNull();
    expect(payload?.tradeFetchVenue).toBeNull();
    expect(payload?.unrecoveredGaps).toEqual([]);
  });

  it("tradeFetchVenue never reads supported_exchanges", () => {
    const src = readFileSync(join(__dirname, "fetch-and-build-payload.ts"), "utf8");
    const venueLines = src.split("\n").filter((l) => /tradeFetchVenue/.test(l) && !l.trim().startsWith("//") && !l.trim().startsWith("*"));
    expect(venueLines.length).toBeGreaterThan(0);
    for (const l of venueLines) expect(l).not.toMatch(/supported_exchanges|supportedExchanges/);
  });
});

// ---------------------------------------------------------------------------
// Phase 164.6.6.2.1 plan 11 (D-01, D-02, D-03, D-15) — a native strategy's
// payload carries a SECOND payload, `usdView`, built server-side from the native
// series converted at the stored daily BTC close. A USD strategy's payload has
// no `usdView` key and no `usdViewUnavailable` key.
// ---------------------------------------------------------------------------
const DAY_MS = 86_400_000;
const isoPlus = (start: string, i: number) =>
  new Date(Date.parse(`${start}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);

/** `n` consecutive calendar days from `start`, every native return 0.0. */
function flatNative(n: number, start: string): { date: string; value: number }[] {
  return Array.from({ length: n }, (_, i) => ({ date: isoPlus(start, i), value: 0 }));
}

/**
 * `n` consecutive daily closes from `start`: exactly `first` on the first day and
 * exactly `last` on the last, a positive wobble in between. Because every native
 * return is 0, the USD value compounds to last/first whatever the wobble is.
 */
function wobblyCloses(n: number, start: string, first: number, last: number) {
  return Array.from({ length: n }, (_, i) => {
    const ramp = first + ((last - first) * i) / (n - 1);
    const wobble = i === 0 || i === n - 1 ? 0 : 1500 * Math.sin((i * Math.PI) / (n - 1)) * (i % 2 === 0 ? 1 : -0.4);
    return { date: isoPlus(start, i), close_price: i === n - 1 ? last : ramp + wobble };
  });
}

const usdOf = async (): Promise<NonNullable<Awaited<ReturnType<typeof fetchAndBuildPayload>>>> => {
  const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
  expect(payload).not.toBeNull();
  return payload as NonNullable<typeof payload>;
};

describe("164.6.6.2.1 plan 11 — a native strategy ships a server-built USD payload", () => {
  const NATIVE_FLAGS = { native_unit: "BTC" };

  it("the USD payload is labelled USD, converted from BTC, and keeps the BTC withholdings", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcRows = wobblyCloses(30, "2024-01-01", 60000, 87846);
    const payload = await usdOf();
    expect(payload.returnsUnit).toBe("BTC");
    expect(payload.usdView).toBeDefined();
    const usd = payload.usdView!;
    expect(usd.convertedFrom).toBe("BTC");
    expect(usd.payload.returnsUnit).toBe("USD");
    expect(usd.payload.convertedFrom).toBe("BTC");
    // D-15: a USD strategy "against BTC" is still not a like-for-like comparison.
    expect(usd.payload.activeComparator).toBe("none");
    // The native payload is a plain native payload: no USD labels leak onto it.
    expect(payload.convertedFrom).toBeUndefined();
    expect("usdViewUnavailable" in payload).toBe(false);
  });

  it("BLEED GATE: the USD figures come from the converted series, never the persisted BTC scalars", async () => {
    // 1463 native days make a USD series of 1461 calendar days between its first and last
    // date (the first native day has no prior close and is dropped), so
    // years = 1461 / 365 = 4.0027 (whole days over the 365-day year, F-5 / Q1; the
    // leap day makes it just over 4). Every native return is 0.0, so the USD
    // equity is the close ratio 87846 / 60000 = 1.4641 = 1.1^4 whatever the
    // closes in between. Hand arithmetic: cumulative return 0.4641, CAGR
    // 1.4641^(365 / 1461) - 1 (the 1.1^4 ratio over 1461 / 365 years). The
    // row's persisted CAGR is the sentinel 9.99.
    seed(
      single({
        daily_returns: flatNative(1463, "2020-01-01"),
        data_quality_flags: NATIVE_FLAGS,
        ...FULL_CASH,
        cagr: 9.99,
        cumulative_return: 9.99,
      }),
    );
    fake.btcRows = wobblyCloses(1463, "2020-01-01", 60000, 87846);
    const payload = await usdOf();
    const usd = payload.usdView!.payload;
    expect(usd.dates).toHaveLength(1462);
    expect(Math.abs(usd.strategyMetrics.years - 1461 / 365)).toBeLessThan(1e-12);
    expect(Math.abs(usd.strategyMetrics.cagr - (Math.pow(1.4641, 365 / 1461) - 1))).toBeLessThan(1e-12);
    expect(Math.abs(usd.strategyMetrics.cum_ret - 0.4641)).toBeLessThan(1e-12);
    expect(usd.strategyMetrics.cagr).not.toBe(9.99);
    // The sentinel is reachable: the native payload (not the USD one) wears it.
    expect(payload.strategyMetrics.cagr).toBe(9.99);
    // No persisted by-basis object rides the USD build.
    expect(usd.metricsByBasis).toBeUndefined();
  });

  // The dollar value of a BTC account moves on a Saturday even when the account trades only FX,
  // so the dollar view counts every day while the BTC view folds its weekends.
  it("an FX-only BTC account folds its native view and annualizes its USD view with 365", async () => {
    seed({
      ...single({
        daily_returns: flatNative(90, "2024-01-01"),
        data_quality_flags: { ...NATIVE_FLAGS, weekend_market: "closed" },
      }),
      asset_class: "traditional",
    });
    fake.btcRows = wobblyCloses(90, "2024-01-01", 60000, 87846);
    const payload = await usdOf();
    expect([payload.periodsPerYear, payload.foldWeekends]).toEqual([252, true]);
    const usd = payload.usdView!.payload;
    expect([usd.periodsPerYear, "foldWeekends" in usd]).toEqual([365, false]);
  });

  it("a USD strategy has neither usdView nor usdViewUnavailable, and reads no closes", async () => {
    seed(single({ daily_returns: points(30) }));
    fake.btcRows = wobblyCloses(30, "2024-01-02", 60000, 87846);
    const payload = await usdOf();
    expect("usdView" in payload).toBe(false);
    expect("usdViewUnavailable" in payload).toBe(false);
    expect("convertedFrom" in payload).toBe(false);
  });

  it("a failed closes read says price_read_failed and builds no USD payload", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcError = { message: "boom", code: "57014" };
    const payload = await usdOf();
    expect(payload.usdViewUnavailable).toBe("price_read_failed");
    expect("usdView" in payload).toBe(false);
  });

  it("237 SFH-M2: a failed closes read is captured to Sentry at stage usd-view-price-read", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcError = { message: "boom", code: "57014" };
    vi.mocked(captureToSentry).mockClear();
    await usdOf();
    const calls = vi
      .mocked(captureToSentry)
      .mock.calls.filter(([, o]) => o.tags.stage === "usd-view-price-read");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      tags: { stage: "usd-view-price-read", strategy_id: STRATEGY_ID },
      extra: { code: "57014", message: "boom" },
    });
  });

  it("an empty closes table says no_priced_day and builds no USD payload", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcRows = [];
    const payload = await usdOf();
    expect(payload.usdViewUnavailable).toBe("no_priced_day");
    expect("usdView" in payload).toBe(false);
  });

  it("an interior price hole breaks the curve, names the day and counts both removed returns (D-06)", async () => {
    // Native 2024-01-01..2024-01-30, one close missing on 2024-01-10. The return of
    // Jan 10 (itself unpriced) and of Jan 11 (its interval holds Jan 10) are both gone.
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcRows = wobblyCloses(30, "2024-01-01", 60000, 87846).filter((r) => r.date !== "2024-01-10");
    const usd = (await usdOf()).usdView!;
    expect(usd.unpricedDays).toEqual(["2024-01-10"]);
    expect(usd.removedReturns).toBe(2);
    expect(usd.leadingHole).toBe(false);
    expect(usd.usdStart).toBe("2024-01-02");
    expect(usd.usdEnd).toBe("2024-01-30");
    const seam = [{ start: "2024-01-10", end: "2024-01-11", kind: "gap", days: 2 }];
    expect(usd.payload.missingSegments).toEqual(seam);
    expect(usd.payload.dates).toHaveLength(27);
  });

  it("closes that start late flag a leading hole, not interior removals (D-22)", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcRows = wobblyCloses(26, "2024-01-05", 60000, 87846);
    const usd = (await usdOf()).usdView!;
    expect(usd.usdStart).toBe("2024-01-06");
    expect(usd.leadingHole).toBe(true);
    expect(usd.removedReturns).toBe(0);
    expect(usd.payload.missingSegments ?? []).toEqual([]);
  });

  it("closes that cover none of the series' days say no_priced_day", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: NATIVE_FLAGS }));
    fake.btcRows = wobblyCloses(30, "2019-01-01", 60000, 87846);
    const payload = await usdOf();
    expect(payload.usdViewUnavailable).toBe("no_priced_day");
    expect("usdView" in payload).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase 167.2.1.1.1 (NAVMTM) plan 10, D-08 / D-12 / L2: the published
// `data_quality_flags.marks_since` becomes `payload.marksSince` through the one
// reader. The owner-only marks table is never read for a factsheet (T-167.2.1.1.1-34).
// ---------------------------------------------------------------------------
describe("167.2.1.1.1 plan 10 - marks_since on the analytics row becomes payload.marksSince", () => {
  it("a published start date reaches the single-key payload", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { marks_since: "2024-01-20" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.marksSince).toBe("2024-01-20");
  });

  it("it reaches the composite payload too", async () => {
    seed(
      composite({
        metrics_json_by_basis: { cash_settlement: FULL_CASH },
        data_quality_flags: { composite: true, marks_since: "2024-01-20" },
      }),
      csvRows(30),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.marksSince).toBe("2024-01-20");
  });

  it("it reaches a native-unit strategy's payload beside the USD view", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "BTC", marks_since: "2024-01-20" } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.marksSince).toBe("2024-01-20");
  });

  it.each([
    ["no flags at all", null],
    ["a flags blob without marks_since", { insufficient_window: false }],
    ["an impossible calendar day", { marks_since: "2024-02-30" }],
    ["a number", { marks_since: 20240120 }],
    ["a timestamp", { marks_since: "2024-01-20T00:00:00Z" }],
    ["null", { marks_since: null }],
  ])("%s: the payload has no marksSince KEY at all, and nothing malformed is rendered as a date", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("marksSince" in (payload as object)).toBe(false);
  });

  // SFH-2 N1: the day marks stopped updating rides the same flags blob.
  it("a published marks_trailing_since reaches the single-key, the composite and the native-unit payloads", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { marks_since: "2024-01-20", marks_trailing_since: "2024-02-03" } }));
    expect((await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility))?.marksTrailingSince).toBe("2024-02-03");

    seed(
      composite({
        metrics_json_by_basis: { cash_settlement: FULL_CASH },
        data_quality_flags: { composite: true, marks_trailing_since: "2024-02-03" },
      }),
      csvRows(30),
    );
    expect((await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility))?.marksTrailingSince).toBe("2024-02-03");

    seed(single({ daily_returns: points(30), data_quality_flags: { native_unit: "BTC", marks_trailing_since: "2024-02-03" } }));
    expect((await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility))?.marksTrailingSince).toBe("2024-02-03");
  });

  it.each([
    ["absent", { marks_since: "2024-01-20" }],
    ["an impossible calendar day", { marks_trailing_since: "2024-02-30" }],
    ["a number", { marks_trailing_since: 20240203 }],
    ["null", { marks_trailing_since: null }],
  ])("%s: the payload has no marksTrailingSince KEY at all", async (_label, flags) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("marksTrailingSince" in (payload as object)).toBe(false);
  });

  it("the flag is read from the published analytics row and the marks table is never read", () => {
    const src = readFileSync(join(__dirname, "fetch-and-build-payload.ts"), "utf8");
    expect(src).toContain("parseMarksStart(dqf?.[MARKS_SINCE_FLAG])");
    expect(src).not.toContain("api_key_nav_marks");
  });
});

describe("262 plan 04 - mark_gap_days on the analytics row becomes payload.markGapDays", () => {
  const GAP_DAYS = ["2024-01-20", "2024-01-21"];

  it("a published list reaches the single-key payload, days only", async () => {
    seed(single({ daily_returns: points(30), data_quality_flags: { mark_gap_days: GAP_DAYS } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.markGapDays).toEqual(GAP_DAYS);
    expect("markGapDaysUnavailable" in (payload as object)).toBe(false);
  });

  it("it reaches the composite payload too (the stitch publishes the members' in-window days)", async () => {
    seed(
      composite({
        metrics_json_by_basis: { cash_settlement: FULL_CASH },
        data_quality_flags: { composite: true, mark_gap_days: GAP_DAYS },
      }),
      csvRows(30),
    );
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.markGapDays).toEqual(GAP_DAYS);
  });

  it("a native-unit strategy carries it on the native payload AND on the USD view's payload", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: { native_unit: "BTC", mark_gap_days: GAP_DAYS } }));
    fake.btcRows = wobblyCloses(30, "2024-01-01", 60000, 87846);
    const payload = await usdOf();
    expect(payload.markGapDays).toEqual(GAP_DAYS);
    expect(payload.usdView, "the USD view was not built").toBeDefined();
    expect(payload.usdView!.payload.markGapDays).toEqual(GAP_DAYS);
  });

  it.each([
    ["an impossible calendar day", ["2024-02-30"]],
    ["a string, not a list", "2024-01-20"],
    ["a list with one bad day among good ones", ["2024-01-20", "20 Jan"]],
    ["a non-string element", ["2024-01-20", 20240121]],
    ["an object", { "2024-01-20": true }],
  ])("%s: the payload says unavailable and carries no partial list", async (_label, flag) => {
    seed(single({ daily_returns: points(30), data_quality_flags: { mark_gap_days: flag } }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.markGapDaysUnavailable).toBe(true);
    expect("markGapDays" in (payload as object)).toBe(false);
  });

  it("a malformed flag on a native-unit strategy is unavailable on the USD view's payload too", async () => {
    seed(single({ daily_returns: flatNative(30, "2024-01-01"), data_quality_flags: { native_unit: "BTC", mark_gap_days: ["2024-02-30"] } }));
    fake.btcRows = wobblyCloses(30, "2024-01-01", 60000, 87846);
    const payload = await usdOf();
    expect(payload.markGapDaysUnavailable).toBe(true);
    expect(payload.usdView!.payload.markGapDaysUnavailable).toBe(true);
    expect("markGapDays" in payload.usdView!.payload).toBe(false);
  });

  it.each([
    ["no flags at all", null],
    ["a flags blob without mark_gap_days", { insufficient_window: false }],
    ["an empty list", { mark_gap_days: [] }],
    ["null", { mark_gap_days: null }],
  ])("%s: the payload has neither key", async (_label, flags) => {
    seed(single({ daily_returns: points(30), data_quality_flags: flags }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect("markGapDays" in (payload as object)).toBe(false);
    expect("markGapDaysUnavailable" in (payload as object)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Phase 190 plan 05 (SC-3, SC-4, SC-6) — every inner gate follows plan 03's one
// admission decision, on the build and on the probe alike.
// ---------------------------------------------------------------------------

describe("phase 190 plan 05 — a re-run over a stored success result builds from the stored figures", () => {
  /**
   * A stored cumulative return clearly different from what `points(30)` compounds
   * to (a few tenths of a percent), so a green assertion can only come from the
   * stored-headline overlay, never from a TypeScript recompute of the series.
   */
  const STORED = { ...FULL_CASH, cumulative_return: 0.777 };
  const MARKER = { cumulative_method: "geometric" };
  const MTM_FULL = { cumulative_return: 0.9, volatility: 0.25, max_drawdown: -0.18, cagr: 0.7, sharpe: 2.2, sortino: 2.9, calmar: 0.9 };

  async function buildAndProbe(row: Row | null, csv: { date: string; daily_return: number }[] = []) {
    seed(row, csv);
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    seed(row, csv);
    const probe = await probeFactsheetBuildable(STRATEGY_ID, ownerVisibility);
    return { payload, probe };
  }

  it.each(["computing", "pending"])(
    "SC-3: a single-key `%s` row overlays the stored seven scalars, not a recompute, and the probe agrees",
    async (status) => {
      const { payload, probe } = await buildAndProbe(
        single({ computation_status: status, daily_returns: thirty, ...STORED, data_quality_flags: MARKER }),
      );
      expect(payload).not.toBeNull();
      expect(payload!.analyticsUpdating).toBe(true);
      expect(payload!.strategyMetrics.cum_ret).toBe(0.777);
      expect(probe).toEqual({ buildable: true });
    },
  );

  // Review round 1 (CR-01). A composite's curve is read from csv_daily_returns,
  // which the in-flight stitch rewrites BEFORE it writes the headline, so a
  // recompute over a stored composite result would draw the new run's curve under
  // the last run's headline and date. It falls back to today's queued state, on
  // the build and the probe alike, and the csv table is never read.
  it.each(["computing", "pending"])(
    "CR-01: a composite `%s` row over a stored success result is withheld (not_computed) on both lanes, and reads no csv series",
    async (status) => {
      const { payload, probe } = await buildAndProbe(
        composite({
          computation_status: status,
          returns_series: wealthCurve(31),
          cumulative_return: 0.05,
          metrics_json_by_basis: { cash_settlement: FULL_CASH },
          data_quality_flags: { composite: true, ...MARKER },
        }),
        csvRows(30),
      );
      expect(payload).toBeNull();
      expect(probe).toEqual({ buildable: false, reason: "not_computed" });
      expect(fake.tablesSeen).not.toContain("csv_daily_returns");
    },
  );

  it("SC-4: a `computing` row with series and scalars but flags lacking the success marker stays not_computed on both lanes", async () => {
    const { payload, probe } = await buildAndProbe(
      single({ computation_status: "computing", daily_returns: thirty, ...STORED, data_quality_flags: { csv_source: true } }),
    );
    expect(payload).toBeNull();
    expect(probe).toMatchObject({ buildable: false, reason: "not_computed" });
  });

  // D-04 parity. Plan 03 withholds this row in the shared resolve stage before
  // any inner gate runs, so the probe must answer exactly what the build does.
  // Green on arrival: it pins plan 03's rule where this plan's gates read it.
  it("D-04: a terminal-success row left with an unbound derive prestamp is not_computed on the probe and the build, with no analyticsFailed", async () => {
    const { payload, probe } = await buildAndProbe(
      single({
        computation_status: "complete_with_warnings",
        daily_returns: thirty,
        ...STORED,
        data_quality_flags: { csv_source: true, last_success_snapshot: null },
      }),
    );
    expect(payload).toBeNull();
    expect(probe).toEqual({ buildable: false, reason: "not_computed" });
    expect("analyticsFailed" in probe).toBe(false);
  });

  it("D-04: the same row at rest, its live flags carrying the marker, is buildable on both lanes", async () => {
    const { payload, probe } = await buildAndProbe(
      single({
        computation_status: "complete_with_warnings",
        daily_returns: thirty,
        ...STORED,
        data_quality_flags: { csv_source: true, ...MARKER, small_base_measured: true },
      }),
    );
    expect(payload).not.toBeNull();
    expect(payload!.analyticsUpdating).toBe(false);
    expect(probe).toEqual({ buildable: true });
  });

  // SC-6. The derive hop writes metrics_json_by_basis, the MTM and smoothed
  // series rows and mtm_gated_reason in ONE hop, so the basis gates must read
  // that generation together, while the cash headline's flags stay the last
  // success's (the snapshot). Reading the snapshot's mtm_gated_reason beside the
  // live by-basis object would pair a reason from one run with a gate from another.
  const SNAP_AT = "2024-03-01T00:00:00Z";

  // Review round 2 (WR-03): while a re-run is in flight no MTM or smoothed gate is
  // built, so the control does not render and neither the live derive's degrade
  // reason nor a false "unavailable" line is claimed. The cash headline is kept.
  it("WR-03: snapshot flags give the cash headline, and the in-flight derive's mtm_gated_reason builds no MTM gate", async () => {
    const { payload } = await buildAndProbe(
      single({
        computation_status: "computing",
        daily_returns: thirty,
        computed_at: SNAP_AT,
        ...STORED,
        metrics_json_by_basis: {},
        data_quality_flags: {
          csv_source: true,
          mtm_gated_reason: "X",
          last_success_snapshot: { computed_at: SNAP_AT, flags: MARKER },
        },
      }),
    );
    expect(payload).not.toBeNull();
    expect(payload!.analyticsUpdating).toBe(true);
    expect(payload!.strategyMetrics.cum_ret).toBe(0.777);
    expect(payload!.mtmGate).toBeUndefined();
    expect(payload!.smoothedGate).toBeUndefined();
  });

  it("SC-6 (mirror): a live trustworthy MTM object is not shown while the run is in flight, and the snapshot's stale mtm_gated_reason is never used", async () => {
    const { payload } = await buildAndProbe(
      single({
        computation_status: "computing",
        daily_returns: thirty,
        computed_at: SNAP_AT,
        ...STORED,
        metrics_json_by_basis: { mark_to_market: MTM_FULL, smoothed_mtm: MTM_FULL },
        data_quality_flags: {
          csv_source: true,
          last_success_snapshot: { computed_at: SNAP_AT, flags: { ...MARKER, mtm_gated_reason: "Y" } },
        },
      }),
    );
    expect(payload).not.toBeNull();
    // Review round 1 (WR-01), round 2 (WR-03): the MTM and smoothed objects are the
    // in-flight derive's, so while a re-run is in flight no gate is built at all.
    expect(payload!.mtmGate).toBeUndefined();
    expect(payload!.smoothedGate).toBeUndefined();
    expect(payload!.metricsByBasis?.mark_to_market).toBeUndefined();
    expect(payload!.metricsByBasis?.smoothed_mtm).toBeUndefined();
  });

  it("WR-01: a single-key `computing` row never reads the cash_settlement conventions echo or a basis series", async () => {
    fake.analyticsSelects = [];
    await buildAndProbe(
      single({
        computation_status: "computing",
        daily_returns: thirty,
        ...STORED,
        metrics_json_by_basis: { mark_to_market: MTM_FULL, smoothed_mtm: MTM_FULL },
        data_quality_flags: MARKER,
      }),
    );
    expect(fake.analyticsSelects).toEqual([]);
    expect(fake.tablesSeen).not.toContain("strategy_analytics_series");
  });

  it("WR-03: a `computing` options row whose stored by-basis object carries mark_to_market and smoothed_mtm yields no mtmGate and no smoothedGate", async () => {
    const { payload } = await buildAndProbe(
      single({
        computation_status: "computing",
        daily_returns: thirty,
        ...STORED,
        metrics_json_by_basis: { mark_to_market: MTM_FULL, smoothed_mtm: MTM_FULL },
        data_quality_flags: { ...MARKER, mtm_gated_reason: "Z" },
      }),
    );
    expect(payload!.mtmGate).toBeUndefined();
    expect(payload!.smoothedGate).toBeUndefined();
  });

  // Review round 2 (SFH M3). The held-through-derive row: a terminal-success status
  // held while the derive has replaced the live flags with a prestamp whose snapshot
  // is bound. `analyticsUpdating` is false and D-04 withholds nothing, yet the live
  // by-basis object and the rewritten series rows are the in-flight run's.
  it("SFH M3: a held terminal-success row with a bound snapshot builds no MTM or smoothed gate and reads no basis series", async () => {
    fake.analyticsSelects = [];
    const { payload } = await buildAndProbe(
      single({
        computation_status: "complete_with_warnings",
        daily_returns: thirty,
        computed_at: SNAP_AT,
        ...STORED,
        metrics_json_by_basis: { mark_to_market: MTM_FULL, smoothed_mtm: MTM_FULL },
        data_quality_flags: {
          csv_source: true,
          mtm_gated_reason: "Y",
          last_success_snapshot: { computed_at: SNAP_AT, flags: MARKER },
        },
      }),
    );
    expect(payload).not.toBeNull();
    expect(payload!.analyticsUpdating).toBe(false);
    expect(payload!.strategyMetrics.cum_ret).toBe(0.777);
    expect(payload!.mtmGate).toBeUndefined();
    expect(payload!.smoothedGate).toBeUndefined();
    expect(payload!.metricsByBasis?.mark_to_market).toBeUndefined();
    // Only the cash conventions echo may be read; no basis series row is.
    expect(fake.analyticsSelects.filter((sel) => sel !== "conventions:payload->conventions")).toEqual([]);
  });

  // Review round 2 (SFH M2). An updating row skips the conventions echo, so its day
  // basis falls to the live config with no degrade mark; the public cache must not
  // store that payload.
  it("SFH M2: an updating row's build is marked conventionsDegraded, and a row at rest is not", async () => {
    seed(single({ computation_status: "computing", daily_returns: thirty, ...STORED, data_quality_flags: MARKER }));
    expect(await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility)).toMatchObject({
      reason: null,
      conventionsDegraded: true,
    });
    seed(single({ computation_status: "complete", daily_returns: thirty, ...STORED, data_quality_flags: MARKER }));
    const rest = await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility);
    expect(rest).toMatchObject({ reason: null });
    expect("conventionsDegraded" in rest).toBe(false);
  });

  // Review round 3 (SFH M1). A held terminal-success row with a bound snapshot is
  // inside the derive-to-success window too: the in-flight derive has rewritten the
  // conventions echo, so it is not read, and the build falls to the live config with
  // no other mark, which the public cache must not store.
  it("SFH M1: a held terminal-success row with a bound snapshot reads no conventions echo and is marked conventionsDegraded", async () => {
    fake.analyticsSelects = [];
    seed(
      single({
        computation_status: "complete_with_warnings",
        daily_returns: thirty,
        computed_at: SNAP_AT,
        ...STORED,
        data_quality_flags: {
          csv_source: true,
          last_success_snapshot: { computed_at: SNAP_AT, flags: MARKER },
        },
      }),
    );
    const built = await fetchAndBuildPayloadWithReason(STRATEGY_ID, ownerVisibility);
    expect(built).toMatchObject({ reason: null, conventionsDegraded: true });
    expect(fake.analyticsSelects).not.toContain("conventions:payload->conventions");
  });
});

// ---------------------------------------------------------------------------
// Phase 194 plan 04 (D-01, D-15, T-194-20) - the stored figure definitions reach
// the payload through the PRODUCTION fetch path.
// ---------------------------------------------------------------------------
describe("194 plan 04 - stored figures and the figure record through fetchAndBuildPayload", () => {
  const SEVEN = { cumulative_return: 0.05, volatility: 0.12, max_drawdown: -0.04, cagr: 0.31, sharpe: 1.4, sortino: 2.1, calmar: 3.0 };
  const ALIASES = {
    six_month_return: 0.777,
    figure_defs_version: FIGURE_DEFS_VERSION,
    three_month: 0.333,
    var_1d_95: -0.0555,
    cvar: -0.0888,
    record_observations: 4242,
  };

  it("the strategies select carries the six tokens and never a bare metrics_json", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN }));
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    const select = fake.strategySelects.join(" ");
    for (const token of [
      "six_month_return",
      "figure_defs_version:metrics_json->figure_defs_version",
      "three_month:metrics_json->three_month",
      "var_1d_95:metrics_json->var_1d_95",
      "cvar:metrics_json->cvar",
      "record_observations:metrics_json->record_observations",
    ]) {
      expect(select).toContain(token);
    }
    // The payload reaches anonymous viewers: no `metrics_json` or `metrics_json_by_basis` that is not an arrow path.
    expect(select).not.toMatch(/metrics_json(?!->|_by_basis->)/);
  });

  it("the strategies select carries exactly the 21 pinned by-basis aliases: it fails on an extra or a missing key", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN }));
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    const select = fake.strategySelects.join(" ");
    const names = [...select.matchAll(/([a-z_]+):metrics_json_by_basis->([a-z_]+)->([a-z_]+)/g)].map((m) => {
      // Each alias name must say the path it reads.
      expect(m[1]).toBe(`by_basis_${m[2]}_${m[3]}`);
      return m[1];
    });
    expect(names).toEqual([...PINNED_BY_BASIS_ALIAS_NAMES]);
    // Every occurrence of the column, not only the three-level ones the matcher above collects: a
    // whole-basis projection (`x:metrics_json_by_basis->cash_settlement`) or the whole column must fail.
    const tokens = select.match(/metrics_json_by_basis[^,)\s]*/g) ?? [];
    expect(tokens).toHaveLength(PINNED_BY_BASIS_ALIAS_NAMES.length);
    for (const t of tokens) expect(t).toMatch(/^metrics_json_by_basis->[a-z_]+->[a-z_]+$/);
    // jsonb arrows only: a text arrow would turn every KPI into NaN.
    expect(select).not.toContain("metrics_json_by_basis->>");
  });

  it("a stored row with the marker: p6m, p3m, var95 and cvar95 equal the stored values, not compute()'s", async () => {
    // CVAR_MIN_OBS rows: the CVaR floor counts the record's own observations (review CR-02), so the
    // stored CVaR shows only on a record at the floor.
    seed(single({ daily_returns: points(CVAR_MIN_OBS), ...SEVEN, ...ALIASES }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.strategyMetrics.p6m).toBe(0.777);
    expect(payload?.strategyMetrics.p3m).toBe(0.333);
    expect(payload?.strategyMetrics.var95).toBe(-0.0555);
    expect(payload?.strategyMetrics.cvar95).toBe(-0.0888);
  });

  it("a stored row WITHOUT the marker keeps the computed figures", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN, ...ALIASES, figure_defs_version: null }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.strategyMetrics.p6m).not.toBe(0.777);
    expect(payload?.strategyMetrics.var95).not.toBe(-0.0555);
    expect(payload?.strategyMetrics.cvar95).not.toBe(-0.0888);
  });

  it("figureRecord.observations is the stored count, which differs from the series length", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN, ...ALIASES }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.figureRecord?.observations).toBe(4242);
    expect(payload?.figureRecord?.crypto).toBe(true);
    expect(payload?.figureRecord?.spanDays).toBe(30);
  });

  it("figureRecord.observations is null when the row has no stored count, never the series' own count", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN, ...ALIASES, record_observations: null }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.figureRecord?.observations).toBeNull();
  });

  it("a non-crypto row with no stored count and 60 weekday returns inside 90 days is withheld", async () => {
    // 60 weekdays from 2024-01-02 span 84 calendar days (< 90): the interim rule (A-194-D15-02).
    const weekdays: { date: string; value: number }[] = [];
    for (let d = Date.parse("2024-01-02T00:00:00Z"); weekdays.length < 60; d += 86_400_000) {
      const dow = new Date(d).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      weekdays.push({ date: new Date(d).toISOString().slice(0, 10), value: ((weekdays.length % 7) - 3) / 1000 });
    }
    const row = single({ daily_returns: weekdays, ...SEVEN });
    seed({ ...row, asset_class: "traditional" });
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.figureRecord?.crypto).toBe(false);
    expect(payload?.figureRecord?.observations).toBeNull();
    expect(payload?.figureRecord?.spanDays).toBeLessThan(90);
    expect(gateAnnualized(payload!.figureRecord!)).toBe("withheld");
  });
});

// ---------------------------------------------------------------------------
// Phase 201 D-09 / D-17 - the payload's strategy name comes from the resolver,
// and the builder stays lane-agnostic (no lane or viewer parameter).
// ---------------------------------------------------------------------------

describe("Phase 201 D-09, D-17 - payload.strategyName through the resolver", () => {
  const named = (name: string | null, codename: string | null, status = "published") => ({
    ...single({ daily_returns: points(30) }),
    name,
    codename,
    status,
  });
  // `withTokenBearer` in src/app/factsheet-share/[token]/page.tsx is identity: it adds no
  // filter, so the token lane can build an unpublished strategy for its holder.
  const tokenBearer = <Q,>(q: Q): Q => q;

  it("TOKEN LANE, pinned to HEAD: an unpublished strategy shared by token still reads under its name", async () => {
    // D-17: nothing changes for a strategy that is not visible in discovery. At HEAD the token
    // lane printed `name ?? codename`, so the name keeps leading; a resolver that treated this
    // row as not visible would print the codename "SD-1" and fail here.
    seed(named("Shared Draft", "SD-1", "draft"));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, tokenBearer);
    expect(payload?.strategyName).toBe("Shared Draft");
  });

  it("a name wins over the codename", async () => {
    seed(named("Fibonacci Ghost", "Ghost-7"));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.strategyName).toBe("Fibonacci Ghost");
  });

  it("a whitespace-only name falls through to the codename (a blank name names nothing)", async () => {
    seed(named("   ", "Ghost-7"));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.strategyName).toBe("Ghost-7");
  });

  it("neither a name nor a codename gives Strategy # plus the first 8 characters of the id", async () => {
    seed(named(null, null));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.strategyName).toBe(`Strategy #${STRATEGY_ID.slice(0, 8)}`);
  });

  it("the builder takes no lane or viewer parameter (SL-1: every lane produces the same bytes)", () => {
    expect(fetchAndBuildPayload.length).toBeLessThanOrEqual(2);
    expect(fetchAndBuildPayloadWithReason.length).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Phase 236 plan 11 (CONTEXT Q1) - the span the stored CAGR covers reaches the payload through
// the PRODUCTION fetch path, as two scalar arrow-path aliases (never `metrics_json` whole).
// ---------------------------------------------------------------------------
describe("236 plan 11 - the stored CAGR span through fetchAndBuildPayload", () => {
  const SEVEN = { cumulative_return: 0.05, volatility: 0.12, max_drawdown: -0.04, cagr: 0.31, sharpe: 1.4, sortino: 2.1, calmar: 3.0 };

  it("the strategies select carries both span keys as arrow paths and still no bare metrics_json", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN }));
    await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    const select = fake.strategySelects.join(" ");
    expect(select).toContain("cagr_start:metrics_json->cagr_start");
    expect(select).toContain("cagr_end:metrics_json->cagr_end");
    expect(select).not.toMatch(/metrics_json(?!->|_by_basis->)/);
    // The ban above exempts every `metrics_json_by_basis->` prefix, so count each occurrence and
    // require the exact `->{basis}->{key}` shape: a whole-basis projection or the whole column fails.
    const tokens = select.match(/metrics_json_by_basis[^,)\s]*/g) ?? [];
    expect(tokens).toHaveLength(PINNED_BY_BASIS_ALIAS_NAMES.length);
    for (const t of tokens) expect(t).toMatch(/^metrics_json_by_basis->[a-z_]+->[a-z_]+$/);
  });

  it("a row with the stored keys: the payload carries them verbatim", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN, cagr_start: "2024-03-14", cagr_end: "2025-11-02" }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.cagrStart).toBe("2024-03-14");
    expect(payload?.cagrEnd).toBe("2025-11-02");
  });

  it("an old row without the keys carries none (absent, never the series' own first and last date)", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload).not.toBeNull();
    expect(payload?.cagrStart).toBeNull();
    expect(payload?.cagrEnd).toBeNull();
  });

  it("a stored value that is not a day is dropped, both keys together", async () => {
    seed(single({ daily_returns: points(30), ...SEVEN, cagr_start: "2024-03-14", cagr_end: "soon" }));
    const payload = await fetchAndBuildPayload(STRATEGY_ID, ownerVisibility);
    expect(payload?.cagrStart).toBeNull();
    expect(payload?.cagrEnd).toBeNull();
  });
});
