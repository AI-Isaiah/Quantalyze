import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PINNED_BY_BASIS_ALIAS_NAMES, byBasisAliasRow } from "@/lib/test-helpers/by-basis-alias-row";

/**
 * Phase 147 / SCEN-01 — GET /api/og/factsheet/[id] (the dynamic OG card)
 *
 * FIRST test file for this route (Wave-0 gap). It existed untested since the
 * card was added, which is how bare reader #3 survived: the route read only
 * `strategy_analytics.daily_returns`, and the analytics-service leaves that
 * column NULL — it writes the cumprod EQUITY curve to `returns_series`. So
 * every social unfurl of a real (service-computed) strategy rendered the
 * blank card: name only, Sharpe / CAGR / Max DD all "—".
 *
 * Coverage matrix:
 *   O1  — SC1-OG wiring: a returns_series-ONLY analytics embed reaches
 *         computeOgHeadline as the DIFFERENCED series (N−1 rows), not [] and
 *         not the raw wealth index
 *   O1b — SC1-OG outcome: with a real-length track (spanning > 1 calendar
 *         year) in returns_series ONLY, the headline metrics are
 *         FINITE and the card renders real numbers instead of "—". This is the
 *         assertion that fails on the pre-147 route
 *   O2  — a populated daily_returns still wins (resolver direct-first contract;
 *         the CSV-ingest path is byte-unchanged)
 *   O3  — both columns null → the fallback card, no throw, headline never
 *         computed
 *   O4  — the embed select carries returns_series, and the published-only gate
 *         is still applied (T-147-06 non-vacuity)
 *   O5  — the read THROWING still renders a card (the fail-soft discipline the
 *         route's own comment promises: a broken OG image must never 500)
 *
 * Mocking strategy (147-PATTERNS §"No Analog Found" — `next/og` has zero mock
 * precedent in this repo):
 *   - vi.mock("next/og") with a stub ImageResponse class that RECORDS its
 *     constructor args and exposes a real `Headers` so the route's
 *     Cache-Control set still works. No PNG is ever rendered under vitest.
 *   - vi.mock("@/lib/supabase/server") in the sync-progress harness style; the
 *     builder records the select string and every filter, so the published-only
 *     predicate (appended by the REAL withPublishedOnly) is observable.
 *   - computeOgHeadline is wrapped, NOT replaced: the spy records its input
 *     rows and then delegates to the REAL implementation, so the finiteness
 *     assertions are pinned against the true contract rather than a double
 *     (Oracle Independence, 147-VALIDATION.md).
 */

vi.mock("server-only", () => ({}));

const PUBLISHED_ID = "22222222-2222-4222-8222-222222222222";

const STATE = vi.hoisted(() => ({
  strategyRow: null as Record<string, unknown> | null,
  readError: null as { code: string; message: string } | null,
  /** When true, createClient() itself throws — the outer fail-soft arm. */
  clientThrows: false,
  /** When true, computeOgHeadline throws — the compute fail-soft arm (SFH-02). */
  computeThrows: false,
  /** Phase 243 DBACC-01: what the admin alias read answers (beforeEach default: an embed of 21 null aliases). */
  adminRow: { data: null, error: null } as {
    data: Record<string, unknown> | null;
    error: { code: string; message: string } | null;
  },
  observed: {
    select: null as string | null,
    filters: [] as Array<[string, unknown]>,
    tables: [] as string[],
    /** The admin read's select string, and its `.eq` arguments. */
    adminSelect: null as string | null,
    adminFilters: [] as Array<[string, unknown]>,
  },
}));

/** Every ImageResponse the route constructed, newest last. */
const ogCalls = vi.hoisted(
  () => [] as Array<{ element: unknown; options: unknown }>,
);

vi.mock("next/og", () => ({
  ImageResponse: class {
    headers = new Headers();
    constructor(element: unknown, options?: unknown) {
      ogCalls.push({ element, options });
    }
  },
}));

/** (rows, assetClass, persisted, result) for every computeOgHeadline invocation.
 *  169.4.1: the spy forwards EVERY argument, so the persisted-scalars argument
 *  the route passes reaches the real implementation and is recorded here. */
const headlineCalls = vi.hoisted(
  () =>
    [] as Array<{
      rows: ReadonlyArray<{ date: unknown; value: number }>;
      assetClass: string | null | undefined;
      persisted: unknown;
      result: { sharpe: number; cagr: number; maxDd: number };
    }>,
);

vi.mock("@/lib/factsheet/og-metrics", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/factsheet/og-metrics")>();
  return {
    ...actual,
    computeOgHeadline: (
      ...args: Parameters<typeof actual.computeOgHeadline>
    ) => {
      if (STATE.computeThrows) throw new Error("headline compute exploded");
      const result = actual.computeOgHeadline(...args);
      const [rows, assetClass, persisted] = args;
      headlineCalls.push({ rows, assetClass, persisted, result });
      return result;
    },
  };
});

// Review round 1 SFH-02: a failed read is reported to Sentry through
// `after()`. `after()` needs a Next request scope that vitest does not provide,
// so run the callback at once and record the capture.
vi.mock("@/lib/sentry-capture", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sentry-capture")>()),
  captureToSentry: vi.fn(async () => undefined),
}));
const afterSpy = vi.hoisted(() =>
  vi.fn((cb: () => unknown) => {
    void cb();
  }),
);
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: afterSpy,
}));

/** The long cache a rendered terminal card carries (Phase 237 CACHE-01: a not-found or
 *  figure-less card is no-store, never this). */
const LONG_CACHE = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (STATE.clientThrows) throw new Error("supabase client unavailable");
    return {
      rpc: async () => ({ data: [], error: null }), // Phase 314 D-01: no trust signal
      from: (table: string) => {
        STATE.observed.tables.push(table);
        const builder = {
          select: (cols: string) => {
            STATE.observed.select = cols;
            return builder;
          },
          eq: (col: string, val: unknown) => {
            STATE.observed.filters.push([col, val]);
            return builder;
          },
          maybeSingle: async () => ({
            data: STATE.strategyRow,
            error: STATE.readError,
          }),
        };
        return builder;
      },
    };
  },
}));

// Phase 243 DBACC-01: the card's cash-basis question is answered by a second, admin-client read of
// the 21 pinned aliases. This recording fake answers STATE.adminRow, and records the select string
// and every filter, so the projection and the published-only predicate are observable.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const builder = {
        select: (cols: string) => {
          STATE.observed.adminSelect = cols;
          return builder;
        },
        eq: (col: string, val: unknown) => {
          STATE.observed.adminFilters.push([col, val]);
          return builder;
        },
        maybeSingle: async () => STATE.adminRow,
      };
      return builder;
    },
  }),
}));

function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function makeRequest(): Request {
  return new Request(`http://localhost:3000/api/og/factsheet/${PUBLISHED_ID}`);
}

/**
 * Collect every string that appears anywhere in a React element tree — in
 * children OR in props (the headline numbers live on `<Stat value={…} />`,
 * which is never rendered because nothing renders the tree here).
 */
function collectStrings(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectStrings(child, out);
    return out;
  }
  if (node && typeof node === "object") {
    const props = (node as { props?: Record<string, unknown> }).props;
    if (props) {
      for (const value of Object.values(props)) collectStrings(value, out);
    }
  }
  return out;
}

/** The strings of the most recently constructed OG card. */
function latestCardStrings(): string[] {
  const last = ogCalls[ogCalls.length - 1];
  expect(last, "the route must always construct an ImageResponse").toBeTruthy();
  return collectStrings(last.element);
}

/**
 * The exact production shape of a service-computed strategy: `daily_returns`
 * NULL, the real track in `returns_series` as a cumprod WEALTH curve.
 * Differenced this is 3 returns: +0.05, −0.10, +0.10 (hand-computed literals,
 * never re-derived by calling the resolver inside this test).
 */
const WEALTH_INDEX = [
  { date: "2026-01-01", value: 1.0 },
  { date: "2026-01-02", value: 1.05 },
  { date: "2026-01-03", value: 0.945 },
  { date: "2026-01-04", value: 1.0395 },
];

/**
 * A real-length wealth curve: 400 calendar days from 2024-01-01, a record long
 * enough to clear 194 D-15's minimum and to need no short-track note, so every
 * headline figure is finite (the card has no card-only floor or span rule, D-06).
 * Deterministic by construction — a fixed drift plus a fixed oscillation, no
 * randomness — so the finiteness assertions can never flake.
 */
const LONG_WEALTH_INDEX = (() => {
  const out: Array<{ date: string; value: number }> = [];
  const start = Date.UTC(2024, 0, 1);
  let wealth = 1;
  for (let i = 0; i < 400; i++) {
    if (i > 0) wealth *= 1 + 0.0006 + 0.004 * Math.sin(i);
    out.push({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: wealth,
    });
  }
  return out;
})();

beforeEach(async () => {
  const { __resetCaptureThrottleForTests } = await import("@/lib/sentry-capture");
  __resetCaptureThrottleForTests();
  STATE.strategyRow = {
    id: PUBLISHED_ID,
    name: "Helios Momentum",
    codename: null,
    description: "A test strategy",
    asset_class: "crypto",
    // STALE-01: every fixture in this file models a TERMINAL-SUCCESS analytics
    // row. `computation_status` is projected by this route and is non-null in
    // the schema, so a status-less row was never a shape the DB could return;
    // now that the card refuses to recompute a non-terminal run's series, the
    // fixture has to say which run wrote it. The non-terminal cases live in
    // route.stale-analytics.test.tsx.
    strategy_analytics: [
      { daily_returns: null, returns_series: null, computation_status: "complete" },
    ],
  };
  STATE.readError = null;
  STATE.clientThrows = false;
  STATE.computeThrows = false;
  STATE.adminRow = { data: { strategy_analytics: byBasisAliasRow(null) }, error: null };
  STATE.observed = { select: null, filters: [], tables: [], adminSelect: null, adminFilters: [] };
  ogCalls.length = 0;
  headlineCalls.length = 0;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/og/factsheet/[id]", () => {
  it("OD1 — 170.3 D-04: a long description reaches the card cut at a word boundary with an ellipsis, never mid-word", async () => {
    // 143 code points; the old raw 140-unit cut ended "alpha om".
    STATE.strategyRow!.description = "alpha ".repeat(23) + "omega";
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    const strings = latestCardStrings();
    expect(strings).toContain("alpha ".repeat(22) + "alpha…");
    expect(strings.some((s) => s.endsWith("alpha om"))).toBe(false);
  });

  it("O1 — SC1-OG: a returns_series-ONLY embed reaches computeOgHeadline as the DIFFERENCED series", async () => {
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: WEALTH_INDEX , computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    const { rows } = headlineCalls[0];
    // G3-1 (a): the stored curve is anchored at an implicit 1.0, so N wealth values give
    // N returns, day 0 included. Pre-147 this was [] (the gate never fired) — never a
    // hard-coded count. By hand: 1.0 / 1 − 1 = 0.0, 1.05 / 1.0 − 1 = +0.05,
    // 0.945 / 1.05 − 1 = −0.10, 1.0395 / 0.945 − 1 = +0.10.
    expect(rows).toHaveLength(WEALTH_INDEX.length);
    expect(rows[0].value).toBeCloseTo(0.0, 10);
    expect(rows[1].value).toBeCloseTo(0.05, 10);
    expect(rows[2].value).toBeCloseTo(-0.1, 10);
    expect(rows[3].value).toBeCloseTo(0.1, 10);
    // The wealth LEVELS are never forwarded as if they were returns (a 1.0
    // level would read as a +100% day and inflate every headline metric).
    for (const r of rows) expect(Math.abs(r.value)).toBeLessThan(1.0);
    // The asset-class basis still reaches the metric helper (√365 crypto).
    expect(headlineCalls[0].assetClass).toBe("crypto");
  });

  it("O1c — PRODUCTION shape (no 1.0 base row): N stored points yield N returns; day-one's return IS recovered", async () => {
    // The analytics-service writer's first element is (1 + r_0) — it never
    // persists a 1.0 base row (metrics.py cumprod over the returns' own date
    // index; day-0-exclusion semantics). WEALTH_INDEX above is the anchored
    // test-convenience variant; this companion pins what production data
    // actually delivers: N stored points → N returns (G3-1 (a)), day one recovered
    // as 1.05 / 1 − 1 = +0.05.
    const PROD_WEALTH_INDEX = WEALTH_INDEX.slice(1); // head 1.05 = (1 + 0.05)
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: PROD_WEALTH_INDEX , computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    const { rows } = headlineCalls[0];
    expect(rows).toHaveLength(PROD_WEALTH_INDEX.length);
    expect(rows[0].value).toBeCloseTo(0.05, 10);
    expect(rows[1].value).toBeCloseTo(-0.1, 10);
    expect(rows[2].value).toBeCloseTo(0.1, 10);
  });

  it("O1b — SC1-OG outcome: a real-length returns_series-ONLY track renders FINITE headline metrics, not the blank card", async () => {
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: LONG_WEALTH_INDEX , computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    const { sharpe, cagr, maxDd } = headlineCalls[0].result;
    // This is the founder-visible symptom: on the pre-147 route all three were
    // NaN for every service-computed strategy, so every unfurl showed "—".
    expect(Number.isFinite(sharpe)).toBe(true);
    expect(Number.isFinite(cagr)).toBe(true);
    expect(Number.isFinite(maxDd)).toBe(true);
    // A drawdown is a loss from peak: never positive.
    expect(maxDd).toBeLessThanOrEqual(0);

    // And the card itself carries real numbers rather than the "—" sentinel.
    const strings = latestCardStrings();
    expect(strings).toContain("Helios Momentum");
    expect(strings.filter(s => s === "—")).toHaveLength(0);
  });

  it("O1d — 169.4.1 SC4: a complete row renders its PERSISTED Sharpe / CAGR / Max DD, the values every list shows", async () => {
    // Distinctive stored values, chosen so the computation over LONG_WEALTH_INDEX
    // cannot produce them: the card agrees with the lists only if the route
    // projects the stored scalars AND passes them through.
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: 2.34,
        cagr: 0.567,
        max_drawdown: -0.089,
      },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(STATE.observed.select).toMatch(/strategy_analytics \([^)]*\bsharpe\b/);
    expect(STATE.observed.select).toMatch(/strategy_analytics \([^)]*\bcagr\b/);
    expect(STATE.observed.select).toMatch(/strategy_analytics \([^)]*\bmax_drawdown\b/);

    expect(headlineCalls).toHaveLength(1);
    expect(headlineCalls[0].persisted).toMatchObject({
      sharpe: 2.34,
      cagr: 0.567,
      max_drawdown: -0.089,
      computation_status: "complete",
    });
    // Anti-vacuity: the series alone computes to different figures.
    const { computeOgHeadline: real } = await vi.importActual<
      typeof import("@/lib/factsheet/og-metrics")
    >("@/lib/factsheet/og-metrics");
    const computed = real(headlineCalls[0].rows, "crypto");
    expect(computed.sharpe.toFixed(2)).not.toBe("2.34");
    expect(computed.cagr).not.toBeCloseTo(0.567, 3);

    const strings = latestCardStrings();
    expect(strings).toContain("2.34");
    expect(strings).toContain("+56.7%");
    expect(strings).toContain("-8.90%");
  });

  it("O1d-170.6 — D-02, D-06: a persisted Sharpe of -0.004 prints 0.00 on the card, never -0.00", async () => {
    // Same fixture shape as O1d; only the stored Sharpe differs. The card's Sharpe
    // stat used a bare toFixed(2), which prints "-0.00" for a value that rounds to zero.
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: -0.004,
        cagr: 0.567,
        max_drawdown: -0.089,
      },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    expect(headlineCalls[0].persisted).toMatchObject({ sharpe: -0.004 });

    const strings = latestCardStrings();
    expect(strings).toContain("0.00");
    expect(strings).not.toContain("-0.00");
  });

  it("O1e — review round 1 CR-01: a chain-broken row's stored CAGR is hidden on the card; Sharpe and Max DD still show", async () => {
    // Same stored figures as O1d, plus the flag the analytics service stamps
    // when the stored CAGR covers only the suffix after an interior TWR chain
    // break, and the `headline_since` it stamps with it (a Dated row, D-01). The
    // 400-day series is long enough to need no short-track note, so only the
    // flag (E2) can hide the figure.
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: 2.34,
        cagr: 0.567,
        max_drawdown: -0.089,
        // SFH-R2-01: the other four stored headline keys, so the page's own
        // applicability gate passes and this stays a genuine Dated row.
        cumulative_return: 0.4,
        volatility: 0.12,
        sortino: 2.1,
        calmar: 3,
        data_quality_flags: { twr_chain_broken: true, headline_since: "2024-06-01" },
      },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(STATE.observed.select).toMatch(/strategy_analytics \([^)]*\bdata_quality_flags\b/);
    expect(headlineCalls).toHaveLength(1);
    expect(headlineCalls[0].persisted).toMatchObject({
      data_quality_flags: { twr_chain_broken: true, headline_since: "2024-06-01" },
    });

    const strings = latestCardStrings();
    expect(strings).not.toContain("+56.7%");
    expect(strings).toContain("2.34");
    expect(strings).toContain("-8.90%");
    expect(strings.filter(s => s === "—")).toHaveLength(1);
  });

  it("O1f — D-03: a legacy chain-broken row (no headline_since) prints three dashes, exactly as the factsheet withholds it", async () => {
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: 2.34,
        cagr: 0.567,
        max_drawdown: -0.089,
        data_quality_flags: { twr_chain_broken: true },
      },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    const strings = latestCardStrings();
    expect(strings).not.toContain("2.34");
    expect(strings).not.toContain("+56.7%");
    expect(strings).not.toContain("-8.90%");
    expect(strings.filter(s => s === "—")).toHaveLength(3);
  });

  it("O1g — SFH-R2-01: a chain-broken Dated row whose stored headline is NOT applicable (a raw cash_settlement object) prints three dashes, as the page withholds it", async () => {
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: 2.34,
        cagr: 0.567,
        max_drawdown: -0.089,
        cumulative_return: 0.4,
        volatility: 0.12,
        sortino: 2.1,
        calmar: 3,
        data_quality_flags: { twr_chain_broken: true, headline_since: "2024-06-01" },
      },
    ];
    // Phase 243 DBACC-01: the stored cash_settlement object arrives through the admin alias read.
    STATE.adminRow = {
      data: { strategy_analytics: byBasisAliasRow({ cash_settlement: { sharpe: 9 } }) },
      error: null,
    };
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    // The session select names no form of the column (a revoked anon column privilege covers every
    // `->` over it), and the admin projection is EXACTLY the 21 pinned aliases: this fails on an
    // extra or a missing key.
    expect(STATE.observed.select).not.toMatch(/metrics_json_by_basis/);
    const adminAliasNames = [...(STATE.observed.adminSelect ?? "").matchAll(/(by_basis_[a-z_]+):metrics_json_by_basis->/g)].map(
      (m) => m[1],
    );
    expect(adminAliasNames).toEqual([...PINNED_BY_BASIS_ALIAS_NAMES]);
    // ...and nothing else rides along (a differently-shaped entry would not match the name regex).
    expect((STATE.observed.adminSelect ?? "").split(",")).toHaveLength(PINNED_BY_BASIS_ALIAS_NAMES.length);
    expect(STATE.observed.adminFilters).toEqual([
      ["id", PUBLISHED_ID],
      ["status", "published"],
    ]);
    const strings = latestCardStrings();
    expect(strings).not.toContain("2.34");
    expect(strings).not.toContain("+56.7%");
    expect(strings).not.toContain("-8.90%");
    expect(strings.filter(s => s === "—")).toHaveLength(3);
  });

  it("O2 — a populated daily_returns still wins over returns_series (direct-first contract)", async () => {
    const csvSeries = [
      { date: "2026-01-02", value: 0.001 },
      { date: "2026-01-03", value: -0.002 },
      { date: "2026-01-04", value: 0.003 },
    ];
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: csvSeries, returns_series: WEALTH_INDEX , computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(headlineCalls).toHaveLength(1);
    // The CSV column is used AS-IS: same length, same values — the equity
    // curve is never derived from when the cheap column is present.
    expect(headlineCalls[0].rows).toEqual(csvSeries);
  });

  it("O3 — both columns null → the fallback card, no throw, headline never computed", async () => {
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: null , computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    await expect(
      GET(makeRequest(), ctx(PUBLISHED_ID)),
    ).resolves.toBeDefined();

    // Nothing to compute from → the helper is not invoked at all, and the card
    // renders the name with "—" sentinels. Honest absence, never a fabricated 0.
    expect(headlineCalls).toHaveLength(0);
    const strings = latestCardStrings();
    expect(strings).toContain("Helios Momentum");
    expect(strings.filter(s => s === "—").length).toBeGreaterThanOrEqual(3);
    expect(strings).not.toContain("0.00");
  });

  it("O4 — the embed select carries returns_series and the published-only gate still applies (T-147-06)", async () => {
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));

    expect(STATE.observed.tables).toEqual(["strategies"]);
    expect(STATE.observed.select).toContain("returns_series");
    // The pre-147 columns stay (no accidental narrowing of the embed).
    expect(STATE.observed.select).toContain("daily_returns");
    expect(STATE.observed.select).toContain("asset_class");
    // Phase 237 FACT-02: `computed_at` binds a last-success snapshot to the success that stored
    // the numbers; without it the hold and the effective flags cannot answer for a derive prestamp.
    expect(STATE.observed.select).toContain("computed_at");
    // Non-vacuity: this route is PUBLIC (anon unfurl traffic). withPublishedOnly
    // is unchanged, so returns_series is read for published rows only.
    expect(STATE.observed.filters).toContainEqual(["status", "published"]);
    expect(STATE.observed.filters).toContainEqual(["id", PUBLISHED_ID]);
  });

  it("O5 — a read that THROWS still renders a card (a broken OG image must never 500)", async () => {
    STATE.clientThrows = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    await expect(
      GET(makeRequest(), ctx(PUBLISHED_ID)),
    ).resolves.toBeDefined();
    // Fallback identity, not a crash — and the failure is logged, not silent.
    expect(latestCardStrings()).toContain("Strategy");
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

/**
 * Review round 1 SFH-02: supabase-js never throws on a query error, it returns
 * `{ data: null, error }`. The route used to drop `res.error`, render the
 * generic "Strategy — — —" card and cache it for a day at the CDN plus a week
 * of stale-while-revalidate, with nothing logged. A failure now reaches
 * console.error AND Sentry, and the card it produces is sent `no-store` so the
 * next unfurl retries. Phase 237 CACHE-01: a genuine not-found (no row, no error)
 * is no-store too, so a strategy published after its first unfurl shows its real
 * card on the very next request (route.cache-ttl.test.tsx proves that end to end).
 */
describe("GET /api/og/factsheet/[id] — failure paths are reported and never cached long (SFH-02)", () => {
  it("F1 — a PostgREST error is logged, captured to Sentry, and the card is sent no-store", async () => {
    STATE.strategyRow = null;
    STATE.readError = { code: "57014", message: "canceling statement due to statement timeout" };
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(consoleSpy).toHaveBeenCalled();
    const { captureToSentry } = await import("@/lib/sentry-capture");
    expect(captureToSentry).toHaveBeenCalledWith(
      STATE.readError,
      expect.objectContaining({
        tags: expect.objectContaining({ route: "api/og/factsheet", stage: "read" }),
        extra: expect.objectContaining({ strategy_id: PUBLISHED_ID }),
      }),
    );
    expect(latestCardStrings()).toContain("Strategy");
    consoleSpy.mockRestore();
  });

  it("F1b — Phase 243 T-243-11: a failed ADMIN alias read takes the failure path (reported, no-store, generic card), never a card that treats the cash basis as absent", async () => {
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        sharpe: 2.34,
        cagr: 0.567,
        max_drawdown: -0.089,
      },
    ];
    STATE.adminRow = { data: null, error: { code: "42501", message: "permission denied for table strategy_analytics" } };
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { captureToSentry } = await import("@/lib/sentry-capture");
    expect(captureToSentry).toHaveBeenCalledWith(
      STATE.adminRow.error,
      expect.objectContaining({
        tags: expect.objectContaining({ route: "api/og/factsheet", stage: "read" }),
        extra: expect.objectContaining({ strategy_id: PUBLISHED_ID }),
      }),
    );
    // The generic card, and no headline was ever computed from a row missing its cash basis.
    expect(latestCardStrings()).toContain("Strategy");
    expect(latestCardStrings()).not.toContain("Helios Momentum");
    expect(headlineCalls).toHaveLength(0);
    consoleSpy.mockRestore();
  });

  it.each([
    ["no row", { data: null, error: null }],
    ["no analytics embed", { data: { strategy_analytics: null }, error: null }],
    ["an empty analytics embed", { data: { strategy_analytics: [] }, error: null }],
  ] as const)(
    "F1c — Phase 243 WR-03: an admin alias read with %s and no error fails CLOSED (reported, no-store, generic card), never a card that treats the cash basis as absent",
    async (_label, adminRow) => {
      STATE.strategyRow!.strategy_analytics = [
        {
          daily_returns: null,
          returns_series: LONG_WEALTH_INDEX,
          computation_status: "complete",
          sharpe: 2.34,
          cagr: 0.567,
          max_drawdown: -0.089,
        },
      ];
      STATE.adminRow = adminRow as typeof STATE.adminRow;
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { GET } = await import("./route");
      const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const { captureToSentry } = await import("@/lib/sentry-capture");
      expect(captureToSentry).toHaveBeenCalledWith(
        expect.objectContaining({ message: "og: admin alias read returned no analytics row" }),
        expect.objectContaining({
          tags: expect.objectContaining({ route: "api/og/factsheet", stage: "read" }),
          extra: expect.objectContaining({ strategy_id: PUBLISHED_ID }),
        }),
      );
      expect(latestCardStrings()).toContain("Strategy");
      expect(latestCardStrings()).not.toContain("Helios Momentum");
      expect(headlineCalls).toHaveLength(0);
      consoleSpy.mockRestore();
    },
  );

  it("F2 — CACHE-01: a genuine not-found (no row, no error) is sent no-store and reports nothing", async () => {
    STATE.strategyRow = null;
    STATE.readError = null;
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { captureToSentry } = await import("@/lib/sentry-capture");
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("F3 — a healthy card keeps the long cache", async () => {
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: LONG_WEALTH_INDEX, computation_status: "complete" },
    ];
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(headlineCalls).toHaveLength(1);
    expect(res.headers.get("Cache-Control")).toBe(LONG_CACHE);
  });

  it("F4 — a read that THROWS is captured and the fallback card is sent no-store", async () => {
    STATE.clientThrows = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { captureToSentry } = await import("@/lib/sentry-capture");
    expect(captureToSentry).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ stage: "read" }) }),
    );
    consoleSpy.mockRestore();
  });

  it("F5 — a headline compute that throws is captured and the dash card is sent no-store", async () => {
    STATE.strategyRow!.strategy_analytics = [
      { daily_returns: null, returns_series: LONG_WEALTH_INDEX, computation_status: "complete" },
    ];
    STATE.computeThrows = true;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const res = (await GET(makeRequest(), ctx(PUBLISHED_ID))) as unknown as { headers: Headers };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { captureToSentry } = await import("@/lib/sentry-capture");
    expect(captureToSentry).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: expect.objectContaining({ stage: "compute" }) }),
    );
    expect(latestCardStrings().filter(s => s === "—")).toHaveLength(3);
    consoleSpy.mockRestore();
  });

});

// Phase 164.6.6.2 plan 07 (D-12, UI-SPEC D1-D4): the card says which unit its
// CAGR is in, read from the row's own flags and from nothing the caller sent.
describe("GET /api/og/factsheet/[id] - returns unit", () => {
  const EYEBROW = "Quantalyze · Institutional Factsheet";

  function rowWithFlags(flags: unknown) {
    STATE.strategyRow!.strategy_analytics = [
      {
        daily_returns: null,
        returns_series: LONG_WEALTH_INDEX,
        computation_status: "complete",
        data_quality_flags: flags,
      },
    ];
  }

  it("U1 - a BTC row: the eyebrow says Returns in BTC and the stat says CAGR in BTC", async () => {
    rowWithFlags({ native_unit: "BTC" });
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));
    const strings = latestCardStrings();
    expect(strings).toContain(`${EYEBROW} · Returns in BTC`);
    expect(strings).toContain("CAGR in BTC");
    expect(strings).not.toContain("CAGR");
  });

  it("U2 - a USD row: neither label appears and the old strings are unchanged", async () => {
    rowWithFlags({});
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));
    const strings = latestCardStrings();
    expect(strings).toContain(EYEBROW);
    expect(strings).toContain("CAGR");
    expect(strings.some((s) => s.includes("Returns in"))).toBe(false);
    expect(strings.some((s) => s.includes("CAGR in"))).toBe(false);
  });

  it("U3 - ?u=BTC on a USD row renders the USD card: the param is a cache key, never data", async () => {
    rowWithFlags({});
    const { GET } = await import("./route");
    await GET(
      new Request(`http://localhost:3000/api/og/factsheet/${PUBLISHED_ID}?u=BTC`),
      ctx(PUBLISHED_ID),
    );
    const strings = latestCardStrings();
    expect(strings.some((s) => s.includes("Returns in"))).toBe(false);
    expect(strings).toContain("CAGR");
  });

  it("U4 - a malformed unit in the row renders the USD card, never the text", async () => {
    rowWithFlags({ native_unit: "b!tc" });
    const { GET } = await import("./route");
    await GET(makeRequest(), ctx(PUBLISHED_ID));
    const strings = latestCardStrings();
    expect(strings.some((s) => s.includes("b!tc"))).toBe(false);
    expect(strings).toContain(EYEBROW);
    expect(strings).toContain("CAGR");
  });
});
