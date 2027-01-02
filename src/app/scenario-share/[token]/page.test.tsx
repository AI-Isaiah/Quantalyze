/**
 * Plan 25-04 / SHARE-02 + SHARE-03 — public recipient page contract.
 *
 * Pins, at the route layer (no real DB / network):
 *   (a) a resolving token renders the scenario NAME + persistent PROJECTED
 *       framing and leaks NO USD / allocator identity / api_keys / dashboard
 *       nav — and never calls getMyAllocationDashboard;
 *   (b) an unknown token (RPC 0 rows) → notFound();
 *   (c) resolve→revoke→404: the SAME token resolves (RPC returns a row) then,
 *       after a revoke (RPC returns 0 rows), the next render notFound()s —
 *       proving revoke immediacy at the route layer with no cached survivor
 *       (force-dynamic, SHARE-03);
 *   (d) a version-ahead RPC row → the honest-absence EmptyStateCard, never a
 *       curve / live-book substitution (DI-23-01).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

import {
  SCENARIO_SCHEMA_VERSION,
  type ScenarioDraft,
} from "@/app/(dashboard)/allocations/lib/scenario-state";

vi.mock("server-only", () => ({}));

// notFound() throws to unwind the RSC render (mirrors next/navigation).
const notFoundMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  notFound: () => {
    notFoundMock();
    throw new Error("__NOT_FOUND__");
  },
}));

// headers() — async in Next 16; returns a Headers-like object for getClientIp.
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
}));

// Rate limiter — always allow in tests (limit-first ordering is still exercised
// because checkLimit is awaited before the admin client is touched).
vi.mock("@/lib/ratelimit", () => ({
  publicIpLimiter: {},
  checkLimit: async () => ({ success: true }),
  getClientIp: () => "203.0.113.7",
}));

// Admin client — the RPC is the primary read. Exactly TWO narrow non-RPC reads
// are sanctioned, both bounded to the RPC's own series ids:
//   - Phase 84 (BLEND-01): published-only `strategies` (id, asset_class) for the
//     blend basis. Terminal `.eq()` resolves `strategiesReadMock` (default: no
//     rows → empty lookup → every leg projects `asset_class: null`
//     (share-resolve.ts :237, `?? null`) → an ALL-UNKNOWN blend, which RANK-06
//     (159-04) resolves to √365 — the conservative RISK clock — NOT √252. Only
//     a STATED-'traditional' row yields √252.
//   - Phase 147 (SCEN-01): `strategy_analytics` (strategy_id, returns_series) so
//     analytics-service-only legs (daily_returns null) still project their real
//     series. Terminal `.in()` resolves `analyticsReadMock` (default: no rows →
//     empty lookup → the pre-147 daily_returns-only projection).
// Any OTHER table still THROWS — the leak guard proving the page reads nothing
// arbitrary. Both builders capture their select string + id bound so the double
// is pinned against the real contract it stands in for.
const rpcMock = vi.hoisted(() => vi.fn());
const adminFromMock = vi.hoisted(() => vi.fn());
const strategiesReadMock = vi.hoisted(() =>
  vi.fn(
    async (
      _cols?: string,
      _ids?: unknown,
      _statusCol?: string,
      _statusVal?: unknown,
      _inCol?: string,
    ) => ({
      data: [] as Array<{ id: string; asset_class: string | null }>,
      error: null,
    }),
  ),
);
const analyticsReadMock = vi.hoisted(() =>
  vi.fn(async (_cols?: string, _inCol?: string, _ids?: unknown) => ({
    data: [] as Array<{
      strategy_id: string;
      returns_series: unknown;
      data_quality_flags?: unknown;
    }>,
    error: null,
  })),
);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (fn: string, args: unknown) => rpcMock(fn, args),
    from: (table: string) => {
      adminFromMock(table);
      // Sanctioned read #1 (BLEND-01): the narrow published-only strategies
      // (id, asset_class) blend-basis enrichment.
      if (table === "strategies") {
        return {
          select: (cols: string) => ({
            in: (inCol: string, ids: unknown) => ({
              eq: (statusCol: string, statusVal: unknown) =>
                strategiesReadMock(cols, ids, statusCol, statusVal, inCol),
            }),
          }),
        };
      }
      // Sanctioned read #2 (SCEN-01): strategy_analytics (strategy_id,
      // returns_series), bounded to the RPC series ids. Terminal is `.in()` —
      // there is deliberately NO `.eq("status", …)` here: `status` is a
      // `strategies`-table column, and these ids are already published-gated
      // inside the SECURITY DEFINER RPC that produced them.
      if (table === "strategy_analytics") {
        return {
          select: (cols: string) => ({
            in: (inCol: string, ids: unknown) =>
              analyticsReadMock(cols, inCol, ids),
          }),
        };
      }
      throw new Error(`page read an arbitrary table: ${table}`);
    },
  }),
}));

// Phase 164.6.6.2 (D-22) — the DB-only BTC closes the resolver converts a BTC leg
// with. Mocked at its module so the closed `from()` allow-list above stays
// closed: the page reads NO third table itself, the reader owns its own read.
// Default null = "no price source".
const readBtcClosesMock = vi.hoisted(() => vi.fn());
// Partial mock: the real conversion (`alignCoveredReturns`) imports siblings from
// this module, so only the DB reader is replaced.
vi.mock("@/lib/factsheet/benchmark-source", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/factsheet/benchmark-source")>()),
  readBtcCloses: (client: unknown) => readBtcClosesMock(client),
}));

// 188 round 2 (SFH-2): a rejected tiny_base_days list is reported by strategy id.
const captureSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureSpy }));

// getMyAllocationDashboard must NEVER be reached — count any call.
const dashboardMock = vi.hoisted(() => vi.fn());
// 188 round 3: the once-per-window throttle for a rejected tiny_base_days list.
const throttleMock = vi.hoisted(() => vi.fn((_id: string, _token: string) => true));
vi.mock("@/lib/queries", () => ({
  getMyAllocationDashboard: () => {
    dashboardMock();
    return Promise.resolve(null);
  },
  shouldCaptureDerivedRowRejection: throttleMock,
}));

// Client components are stubbed to plain markup so renderToStaticMarkup works
// without their client-only deps. Each emits a sentinel + echoes leak-relevant
// props so we can assert what data flowed in.
vi.mock("@/app/(dashboard)/allocations/widgets/performance/EquityChart", () => ({
  // Phase 169.4 plan 169.4-04: echo the BTC overlay the page passes, so the
  // close-level overlay (D-66) is asserted on what reaches the chart.
  EquityChart: ({
    benchmark,
  }: {
    benchmark?: Array<{ date: string; value: number }>;
  }) => (
    <div data-testid="equity-chart">
      equity-chart overlay:
      {benchmark
        ? benchmark.map((p) => `${p.date}=${p.value.toFixed(4)}`).join(",")
        : "none"}
    </div>
  ),
  // The page calls toWealth() to convert the cumulative-RETURN equity curve to
  // wealth form before feeding EquityChart — keep the real conversion.
  toWealth: (points: Array<{ date: string; value: number }>) =>
    points.map((p) => ({ ...p, __wealthBrand: true as const })),
}));
vi.mock("@/components/portfolio/CorrelationHeatmap", () => ({
  CorrelationHeatmap: ({
    strategyNames,
  }: {
    strategyNames: Record<string, string>;
  }) => (
    <div data-testid="correlation-heatmap">
      {Object.values(strategyNames).join(",")}
    </div>
  ),
}));
vi.mock(
  "@/app/(dashboard)/allocations/components/ScenarioBenchmarkSection",
  () => ({
    ScenarioBenchmarkSection: ({
      btc,
      tinyBaseDays,
      periodsPerYear,
      foldsWeekends,
      recordPeriodsPerYear,
    }: {
      btc: { prices: unknown[] } | null;
      tinyBaseDays?: readonly string[];
      periodsPerYear?: number;
      foldsWeekends?: boolean;
      recordPeriodsPerYear?: number;
    }) => (
      <div data-testid="benchmark-section">
        benchmark:{String(btc !== null)} closes:{btc === null ? 0 : btc.prices.length}{" "}
        basis:{String(periodsPerYear)} left-out:{(tinyBaseDays ?? []).join("|")}{" "}
        folds:{String(foldsWeekends === true)} record:{String(recordPeriodsPerYear)}
      </div>
    ),
  }),
);

// --- Fixtures --------------------------------------------------------------

const STRAT_A = "11111111-1111-4111-8111-111111111111";

function makeSeries(): Array<{ date: string; value: number }> {
  const out: Array<{ date: string; value: number }> = [];
  const start = new Date("2023-01-01T00:00:00Z");
  for (let i = 0; i < 40; i += 1) {
    const d = new Date(start.getTime() + i * 86_400_000);
    out.push({ date: d.toISOString().slice(0, 10), value: 0.001 + 0.0015 * Math.sin(i / 3) });
  }
  return out;
}

function okDraft(): ScenarioDraft {
  return {
    schema_version: SCENARIO_SCHEMA_VERSION,
    init_holdings_fingerprint: "BTC:binance:spot",
    toggleByScopeRef: { [STRAT_A]: true },
    addedStrategies: [
      { id: STRAT_A as never, name: "Momentum Alpha", markets: ["BTC"], strategy_types: ["trend"] },
    ],
    weightOverrides: { [STRAT_A]: 1 },
    memberKeyIds: [],
    lastEditedAt: "2026-06-22T00:00:00.000Z",
  };
}

function okRow() {
  return {
    name: "My Q3 Blend",
    draft: okDraft(),
    schema_version: 2,
    series: [{ strategy_id: STRAT_A, daily_returns: makeSeries() }],
  };
}

// Phase 147 / SCEN-01 — the analytics-service-only shape: the RPC's series row
// carries a NULL daily_returns (that column is CSV-ingest only), and the real
// track arrives from the sibling strategy_analytics read as a cumprod WEALTH
// index. Built as the cumulative product of makeSeries() — the mathematical
// INVERSE of the differencing under test, never that function itself.
// ⚠️ ANCHORED variant: the prepended 1.0 base row is a TEST CONVENIENCE that
// makes all 40 returns recoverable, so this fixture and makeSeries() carry
// identical economics BY CONSTRUCTION. The production writer never persists
// that base row — its first element is (1 + r_0) over the returns' own date
// index (metrics.py day-0-exclusion semantics) — so real data yields N−1
// returns and day one drops. makeProductionWealthIndex() below pins that shape.
function makeWealthIndex(): Array<{ date: string; value: number }> {
  const out = [{ date: "2022-12-31", value: 1 }];
  let w = 1;
  for (const r of makeSeries()) {
    w *= 1 + r.value;
    out.push({ date: r.date, value: w });
  }
  return out;
}

// The PRODUCTION shape: `(1+r).cumprod()` with NO base row — first element
// (1 + r_0). Exactly the anchored fixture minus its test-convenience anchor.
function makeProductionWealthIndex(): Array<{ date: string; value: number }> {
  return makeWealthIndex().slice(1);
}

function analyticsOnlyRow() {
  return {
    name: "My Q3 Blend",
    draft: okDraft(),
    schema_version: 2,
    series: [{ strategy_id: STRAT_A, daily_returns: null }],
  };
}

// Phase 64 / PRESENT-03 — a MIXED share: persisted book membership
// (memberKeyIds non-empty) PLUS catalog adds (addedStrategies non-empty). Only
// the catalog legs are publicly computable → the honesty caption must fire.
const MEMBER_KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function mixedRow() {
  return {
    name: "My Q3 Blend",
    draft: { ...okDraft(), memberKeyIds: [MEMBER_KEY] },
    schema_version: 2,
    series: [{ strategy_id: STRAT_A, daily_returns: makeSeries() }],
  };
}

// A PRE-v4 share whose membership is OMITTED (undefined at runtime) — the
// null-safe path: no caption for unknown membership.
function preV4Row() {
  const draft = { ...okDraft(), schema_version: 2 } as Partial<ScenarioDraft>;
  delete draft.memberKeyIds;
  return {
    name: "My Q3 Blend",
    draft: draft as ScenarioDraft,
    schema_version: 2,
    series: [{ strategy_id: STRAT_A, daily_returns: makeSeries() }],
  };
}

async function renderPage(token = "raw-token-abc"): Promise<string> {
  const { default: ScenarioSharePage } = await import("./page");
  const element = (await ScenarioSharePage({
    params: Promise.resolve({ token }),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

// Stub the public BTC closes fetch (200 with an empty closes body → benchmark
// unavailable, which is fine for these assertions; resolve→404 logic does not
// depend on it). Phase 169.4 D-67: the page reads `/api/benchmark/btc/prices`.
beforeEach(() => {
  notFoundMock.mockClear();
  rpcMock.mockReset();
  adminFromMock.mockClear();
  strategiesReadMock.mockReset();
  strategiesReadMock.mockResolvedValue({ data: [], error: null });
  analyticsReadMock.mockReset();
  analyticsReadMock.mockResolvedValue({ data: [], error: null });
  readBtcClosesMock.mockReset();
  readBtcClosesMock.mockResolvedValue(null);
  dashboardMock.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ prices: [], dropped: [], through: null }) as unknown,
    })),
  );
});

// --- Tests -----------------------------------------------------------------

describe("ScenarioSharePage (SHARE-02 / SHARE-03)", () => {
  it("resolves a valid token → renders the scenario NAME + PROJECTED framing, NO leak", async () => {
    // Inject an allocator-identity-shaped field into the RPC row so the no-leak
    // assertion below is FALSIFIABLE: the fixture's own fields contain no "@",
    // so `not.toContain("@")` would pass VACUOUSLY without this. The resolve
    // layer reads ONLY name/draft/series; an over-returning RPC body (a future
    // SELECT * regression, an extra column) that surfaced an allocator email
    // through the page would make the assertion fail loud. The "@" must be
    // absent because the page never reads this field — not because no field
    // ever carried one.
    const rowWithIdentity = {
      ...okRow(),
      allocator_email: "owner@quantalyze.app",
    };
    rpcMock.mockResolvedValueOnce({ data: [rowWithIdentity], error: null });

    const html = await renderPage();

    // RPC was the primary read, hashed-token arg, never the dashboard helper.
    expect(rpcMock).toHaveBeenCalledWith("get_shared_scenario", expect.any(Object));
    expect(dashboardMock).not.toHaveBeenCalled();
    // BLEND-01 + SCEN-01 — the page performs exactly TWO non-RPC reads: the
    // narrow published-only `strategies` asset_class enrichment and the
    // `strategy_analytics` returns_series enrichment, both bounded to the RPC's
    // own series ids. It must NEVER touch any OTHER table. This stays a CLOSED
    // allow-list (the guard `from()` throws for anything outside it) — widening
    // it to a third table is a deliberate, reviewable edit, never incidental.
    expect(
      adminFromMock.mock.calls.every(
        ([t]) => t === "strategies" || t === "strategy_analytics",
      ),
    ).toBe(true);
    expect(notFoundMock).not.toHaveBeenCalled();

    // Name + persistent PROJECTED framing rendered.
    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("PROJECTED — hypothetical, not a live allocation");
    expect(html).not.toContain("not a live book");

    // Phase 201 PLAINWORDS (D-02, D-18): the registered metric labels in the KPI
    // strip render through Term, so an anonymous recipient can read what Sharpe,
    // CAGR and the rest mean. A bare label (no data-term) is the defect.
    for (const key of [
      "cagr",
      "volatility",
      "sharpe",
      "sortino",
      "max_drawdown",
      "avg_abs_correlation",
    ]) {
      expect(html, `KPI label for ${key} must render data-term`).toContain(
        `data-term="${key}"`,
      );
    }
    expect(html).toContain("Shared scenario · PROJECTED");
    expect(html).toContain("scenario-projected-badge");

    // Reused components mounted with server-resolved props.
    expect(html).toContain("equity-chart");
    expect(html).toContain("correlation-heatmap");
    expect(html).toContain("Momentum Alpha"); // de-aliased strategy name label
    expect(html).toContain("benchmark-section");

    // NO LEAK — no USD/currency, no api_keys, no holdings/AUM, no dashboard nav.
    expect(html).not.toMatch(/\$\d/); // no dollar-prefixed number
    expect(html.toLowerCase()).not.toContain("api_key");
    expect(html.toLowerCase()).not.toContain("allocated_amount");
    expect(html.toLowerCase()).not.toContain("account_balance");
    expect(html.toLowerCase()).not.toContain("value_usd");
    // No allocator identity surfaced. The injected allocator-email field (and
    // any "@") must be ABSENT — the page never reads it. This is now falsifiable
    // (the fixture carries a real "owner@quantalyze.app"); if the page ever
    // surfaced the RPC row's identity-shaped fields, both assertions fail loud.
    expect(html).not.toContain("owner@quantalyze.app");
    expect(html.toLowerCase()).not.toContain("@");
  });

  it("BLEND-01 — reads asset_class from a PUBLISHED-only strategies query bounded to the RPC series ids, and threads the √365 basis into the benchmark section", async () => {
    // The RPC series carries STRAT_A. The page must read strategies id+asset_class
    // for EXACTLY those ids, filtered to status='published' — never book / value /
    // api-key columns (phase-29 leak-scan) and never an unbounded scan. A crypto
    // row flips the blend basis to √365, which must reach ScenarioBenchmarkSection.
    strategiesReadMock.mockResolvedValueOnce({
      data: [{ id: STRAT_A, asset_class: "crypto" }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    const html = await renderPage("crypto-blend");

    // Exactly one strategies read, with the EXACT projection + filters.
    expect(strategiesReadMock).toHaveBeenCalledTimes(1);
    const [cols, ids, statusCol, statusVal, inCol] =
      strategiesReadMock.mock.calls[0]!;
    expect(cols).toBe("id, asset_class"); // projection: id + asset_class ONLY
    expect(inCol).toBe("id");
    expect(ids).toEqual([STRAT_A]); // bounded to the RPC-returned series ids
    expect(statusCol).toBe("status");
    expect(statusVal).toBe("published"); // published-only, mirrors the RPC rule

    // End-to-end: crypto leg → √365 basis threaded into the benchmark section.
    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("basis:365");
  });

  it("BLEND-01 — a failed/empty strategies read degrades to the CONSERVATIVE √365 all-unknown basis, never throws the page", async () => {
    // PRIMARY intent, unchanged: the read REJECTS (a transient DB hiccup). The
    // page must swallow it and still render — a failed basis enrichment never
    // throws the recipient's page.
    //
    // The basis it degrades TO changed at RANK-06 (159-04). A rejected read
    // leaves the lookup empty, so every leg reaches blendPeriodsPerYear carrying
    // `asset_class: null` (share-resolve.ts :237, `?? null`) — a NON-empty array
    // of UNKNOWN-class legs, which is NOT the empty-`legs` case that still keeps
    // the byte-identical 252 default. `strategies.asset_class` is NOT NULL
    // DEFAULT 'traditional' in the DB, so a null class here is a caller
    // PROJECTION GAP, never an honest "traditional": resolving it to 252 would
    // understate a crypto blend's annualized vol by √(365/252) (~17%) and inflate
    // its Sharpe (~×1.20) — the silent failure direction is the FLATTERING one.
    // Unknown therefore fails toward the crypto clock; √252 is now reachable
    // only via a stated-'traditional' row (the sibling test below).
    strategiesReadMock.mockRejectedValueOnce(new Error("transient db error"));
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    const html = await renderPage("degrade");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend"); // rendered, not thrown — the point
    expect(html).toContain("basis:365"); // all-unknown → conservative clock
  });

  it("BLEND-01 — a STATED-'traditional' leg keeps the √252 basis (RANK-06: the only route to 252 here)", async () => {
    // The tradfi counterpart to the crypto test above, and this file's ONLY √252
    // coverage. Before RANK-06 the traditional clock was pinned here only
    // INCIDENTALLY, as the failed-read test's all-unknown default; now that
    // unknown resolves to 365, an explicit 'traditional' row is the only thing
    // proving the 252 branch still exists — without this test a regression that
    // hard-wired blendPeriodsPerYear to 365 would pass the whole file.
    //
    // ⚠️ Note the CAPS in this test's name. Plan 159-04's blast-radius scan used
    // `vitest -t "blend"`, which is CASE-SENSITIVE: it matched the lowercase
    // "blend" tests in share-resolve.test.ts and silently skipped every
    // "BLEND-01" test in this file, which is how the stale √252 expectation above
    // survived the rule change. Scan blendPeriodsPerYear CALL SITES (grep), never
    // a lowercase test-name substring.
    strategiesReadMock.mockResolvedValueOnce({
      data: [{ id: STRAT_A, asset_class: "traditional" }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    const html = await renderPage("tradfi-blend");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("basis:252"); // stated tradfi → the √252 clock
  });

  it("an MT5 leg's weekend marker, stored in its flags, sets the page's risk clock", async () => {
    const renderMarked = async (marker: string) => {
      strategiesReadMock.mockResolvedValueOnce({
        data: [{ id: STRAT_A, asset_class: "traditional" }],
        error: null,
      });
      analyticsReadMock.mockResolvedValueOnce({
        data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: { weekend_market: marker } }],
        error: null,
      });
      rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
      return renderPage(`${marker}-leg`);
    };
    expect(await renderMarked("closed")).toMatch(/basis:252.*folds:true.*record:252/);
    expect(await renderMarked("open")).toMatch(/basis:365.*folds:false.*record:252/);
  });

  it("SCEN-01 — reads returns_series bounded to the RPC series ids, and an analytics-only leg renders the SAME projection as the CSV leg", async () => {
    // The economic invariant: a strategy whose real track lives in
    // `strategy_analytics.returns_series` (daily_returns null — the
    // analytics-service-only case) must project IDENTICALLY to the same track
    // arriving via daily_returns. Pre-147 the analytics-only leg resolved EMPTY
    // and the recipient saw a silently zeroed blend. The wealth index below is
    // the PRODUCTION-shaped cumprod of makeSeries() (first element 1 + r_0, no
    // base row, as the writer persists it). Since G3-1 (a) the stored curve is
    // read against its implicit 1.0, so day 0 = w0 - 1 = r_0 and the two paths
    // carry the same N returns: the rendered markup must match byte-for-byte.
    // The companion test below pins the anchored (1.0 base row) fixture, which
    // now carries one extra 0.0 day.
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const csvHtml = await renderPage("csv-leg");

    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: makeProductionWealthIndex() }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [analyticsOnlyRow()], error: null });
    const analyticsHtml = await renderPage("analytics-leg");

    // The read contract: narrow projection, bounded to the RPC-returned ids.
    // No status filter — `status` is a `strategies` column, and these ids were
    // already published-gated inside the SECURITY DEFINER RPC that emitted them.
    expect(analyticsReadMock).toHaveBeenCalledTimes(2); // once per render
    const [cols, inCol, ids] = analyticsReadMock.mock.calls[1]!;
    expect(cols).toBe("strategy_id, returns_series, data_quality_flags");
    expect(inCol).toBe("strategy_id");
    expect(ids).toEqual([STRAT_A]);

    // Same series, same projection — and NOT the degenerate all-em-dash shell.
    expect(analyticsHtml).toBe(csvHtml);
    expect(analyticsHtml).toContain("My Q3 Blend");
    expect(analyticsHtml).toMatch(/\d%/); // a real percentage KPI, not "—"

    // The RAW wealth index never reaches the client — the page emits only the
    // resolved projection. 1.0-based wealth values are absent from the markup.
    expect(analyticsHtml).not.toContain("returns_series");
  });

  it("SCEN-01 — an ANCHORED wealth index (a 1.0 base row, which the writer never persists) renders a real projection, but is not byte-identical to the CSV twin", async () => {
    // G3-1 (a): the stored curve is read against an implicit 1.0, so a fixture that
    // also carries an explicit 1.0 base row reads it as an extra day 0 = 1.0 / 1 - 1 =
    // 0.0 (41 overlapping days against the CSV twin's 40). It must still render a live
    // projection (never the em-dash shell), while the CSV twin's exact markup is not
    // reproduced; the previous test's byte-for-byte parity holds for the production
    // shape.
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const csvHtml = await renderPage("csv-leg-prod");

    analyticsReadMock.mockResolvedValueOnce({
      data: [
        { strategy_id: STRAT_A, returns_series: makeWealthIndex() },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [analyticsOnlyRow()], error: null });
    const analyticsHtml = await renderPage("analytics-leg-prod");

    // A real projection renders — never the degenerate all-em-dash shell.
    expect(analyticsHtml).toContain("My Q3 Blend");
    expect(analyticsHtml).toMatch(/\d%/);
    expect(analyticsHtml).not.toContain("returns_series");
    // …but not the CSV twin's markup: one extra (0.0) day.
    expect(analyticsHtml).not.toBe(csvHtml);
  });

  it("SCEN-01 — a failed returns_series read degrades to the pre-147 daily_returns projection, never throws the page", async () => {
    // The enrichment is optional: a transient DB fault must fall back to the
    // RPC's own daily_returns (the pre-147 behavior), never a thrown public page.
    analyticsReadMock.mockRejectedValueOnce(new Error("transient db error"));
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    const html = await renderPage("degrade-series");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    expect(html).toMatch(/\d%/); // the daily_returns projection still rendered
  });

  it("unknown token (RPC 0 rows) → notFound()", async () => {
    rpcMock.mockResolvedValueOnce({ data: [], error: null });
    await expect(renderPage("unknown")).rejects.toThrow("__NOT_FOUND__");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("resolve → revoke → 404: the same token 404s once the RPC returns 0 rows (SHARE-03)", async () => {
    // First load: token resolves (RPC returns a row) → 200 render.
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const html = await renderPage("the-token");
    expect(html).toContain("My Q3 Blend");
    expect(notFoundMock).not.toHaveBeenCalled();

    // Revoke happens (Plan 25-03 sets revoked_at). The RPC now returns 0 rows.
    // force-dynamic means no cache survives → the next render must 404. This is
    // the route-layer proof of revoke immediacy.
    rpcMock.mockResolvedValueOnce({ data: [], error: null });
    await expect(renderPage("the-token")).rejects.toThrow("__NOT_FOUND__");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("version-ahead RPC row → honest-absence EmptyStateCard, NEVER a curve", async () => {
    const aheadRow = {
      ...okRow(),
      draft: { ...okDraft(), schema_version: SCENARIO_SCHEMA_VERSION + 1 },
      schema_version: SCENARIO_SCHEMA_VERSION + 1,
    };
    rpcMock.mockResolvedValueOnce({ data: [aheadRow], error: null });

    const html = await renderPage("future");

    expect(notFoundMock).not.toHaveBeenCalled(); // the link IS valid → not a 404
    // renderToStaticMarkup HTML-escapes the apostrophe in "can't" → match on
    // the surrounding unambiguous substrings instead.
    expect(html).toContain("This shared scenario can");
    expect(html).toContain("be displayed");
    expect(html).toContain("saved in a newer format");
    // NEVER a rendered curve / KPI strip / live-book substitution.
    expect(html).not.toContain("equity-chart");
    expect(html).not.toContain("correlation-heatmap");
  });

  it("book-only share → honest-absence copy says allocation sources, not book sources (D-18)", async () => {
    // A draft with zero added strategies resolves to honest-absence "book-only"
    // (a union member and identifier, unchanged). The words the recipient reads
    // follow the canonical allocation word.
    rpcMock.mockResolvedValueOnce({ data: [{ ...okRow(), draft: { ...okDraft(), addedStrategies: [], weightOverrides: {} }, series: [] }], error: null });

    const html = await renderPage("book-only");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toMatch(/built only on the owner(?:&#x27;|&apos;|')s private allocation sources/);
    expect(html).not.toMatch(/book sources/i);
  });

  it("PRESENT-03 — a MIXED share renders the verbatim honesty caption in the note register", async () => {
    // Persisted book membership + catalog adds → only the catalog legs are
    // publicly computable → the caption must fire. This is the genuine RED
    // anchor pre-implementation (the testid + copy do not yet exist).
    rpcMock.mockResolvedValueOnce({ data: [mixedRow()], error: null });

    const html = await renderPage("mixed-token");

    // The caption <p> is present with its stable testid.
    expect(html).toContain('data-testid="scenario-mixed-caption"');

    // Verbatim copy — React escapes the apostrophe in static markup (as
    // &#x27;), so assert with an entity-tolerant regex, never a raw toContain.
    expect(html).toMatch(
      /computed from this scenario(?:&#x27;|&apos;|')s catalog strategies only/,
    );

    // Isolate the caption's opening tag to pin the exact register classes and
    // prove it carries NO role attribute (honesty-color rule: static prose, not
    // a state transition — never role="alert"/"status").
    const captionTag = html.match(/<p data-testid="scenario-mixed-caption"[^>]*>/);
    expect(captionTag).not.toBeNull();
    expect(captionTag![0]).toContain('class="mt-1 text-xs text-text-muted"');
    expect(captionTag![0]).not.toContain("role=");

    // The caption introduces no USD — the existing no-"$" invariant holds on the
    // mixed render.
    expect(html).not.toMatch(/\$\d/);

    // MEMBER-03 leak guard — the mixed fixture's draft.memberKeyIds carries
    // MEMBER_KEY (an api-key UUID, the owner's persisted book membership). The
    // public projection strips it to the isMixed caption above; the RAW id must
    // NEVER reach the anonymous recipient. Grep the rendered HTML for the seeded
    // UUID — absent. The RPC payload legitimately holds it (SQL Assertion 1's
    // by-design round-trip), so the rendered-HTML layer is the honest place to
    // pin the strip. RED-provable: rendering the membership (or exposing it via
    // ResolvedOk) reintroduces the UUID here. Falsifiable — the caption assertion
    // above proves the mixed branch DID render, so this is not a vacuous pass.
    expect(html).not.toContain(MEMBER_KEY);
  });

  it("PRESENT-03 — a CATALOG-ONLY share and a PRE-v4 (omitted-membership) share render NO caption", async () => {
    // Catalog-only (memberKeyIds []) → no caption.
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const catalogHtml = await renderPage("catalog-token");
    expect(catalogHtml).toContain("My Q3 Blend"); // it DID render (falsifiable)
    expect(catalogHtml).not.toContain("scenario-mixed-caption");

    // Pre-v4, membership undefined → no caption (never invented for unknown
    // membership).
    rpcMock.mockResolvedValueOnce({ data: [preV4Row()], error: null });
    const preV4Html = await renderPage("prev4-token");
    expect(preV4Html).toContain("My Q3 Blend");
    expect(preV4Html).not.toContain("scenario-mixed-caption");
  });

  // 311 D-04: a selected strategy missing from the figures is said on the page. The one
  // the RPC withheld (no longer published) is counted; its name is never printed.
  it("311: names a strategy left out of the figures, counts an unpublished one, says nothing when all are in", async () => {
    const SHORT = "31100000-0000-4000-8000-00000000000c";
    const GONE = "31100000-0000-4000-8000-00000000000d";
    const row = okRow();
    const extra = (id: string, name: string) => ({
      ...row.draft.addedStrategies[0],
      id: id as never,
      name,
    });
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          ...row,
          draft: {
            ...row.draft,
            addedStrategies: [
              ...row.draft.addedStrategies,
              extra(SHORT, "Short Track"),
              extra(GONE, "Withdrawn Name"),
            ],
            weightOverrides: { [STRAT_A]: 0.4, [SHORT]: 0.3, [GONE]: 0.3 },
            window: { start: "2023-01-01", end: "2023-02-09" },
          },
          series: [
            ...row.series,
            { strategy_id: SHORT, daily_returns: makeSeries().slice(0, 20) },
          ],
        },
      ],
      error: null,
    });
    const html = await renderPage("left-out-token");
    const caption = html.match(/<p data-testid="scenario-left-out-caption"[^>]*>(.*?)<\/p>/)?.[1] ?? "";
    expect(caption.replace(/<!-- -->/g, "")).toBe(
      "Not included in these figures: Short Track, 1 strategy with no published returns",
    );
    expect(html).not.toContain("Withdrawn Name");

    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    expect(await renderPage("all-in-token")).not.toContain("scenario-left-out-caption");
  });

  it("RPC error → notFound() (no schema leak to the recipient)", async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "relation \"scenario_shares\" detail" },
    });
    await expect(renderPage("err")).rejects.toThrow("__NOT_FOUND__");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("WR-03 — a hung/aborted benchmark fetch degrades to benchmark-unavailable, never stalls or throws the page", async () => {
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    // Simulate the AbortController firing: fetch rejects with an AbortError
    // (DOMException name "AbortError"), exactly as a timed-out self-fetch does.
    // The page's fetchBtcCloses catch must swallow it → null → benchmark
    // unavailable, and the page must still render the scenario (NOT 404, NOT a
    // thrown render). Without the AbortController + timeout this fetch would
    // hang forever on a real hung route; here we prove the catch handles the
    // abort rejection rather than propagating.
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { signal?: AbortSignal }) => {
        // Honour the abort signal the page passes — reject as a real aborted
        // fetch would, proving the page wired the signal AND handles the reject.
        if (init?.signal) throw abortErr;
        throw abortErr;
      }),
    );

    const html = await renderPage("hung-benchmark");

    // The page rendered the scenario despite the benchmark fetch aborting.
    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    // Benchmark degraded to its honest "unavailable" state (null → false),
    // and no overlay reaches the chart.
    expect(html).toContain("benchmark:false");
    expect(html).toContain("overlay:none");
    // The fetch WAS attempted with an abort signal (the timeout is wired).
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock).toHaveBeenCalled();
    const init = fetchMock.mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  // ── Phase 169.4 plan 169.4-04 (SC11, D-66, D-67) ───────────────────────────
  // The page self-fetches the BTC CLOSES; the overlay is the close level.

  function stubFetch(res: { ok: boolean; status?: number; body: unknown }) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: res.ok,
        status: res.status ?? (res.ok ? 200 : 500),
        json: async () => res.body,
      })),
    );
  }

  it("D-67 — reads /api/benchmark/btc/prices and draws the overlay at the close LEVEL, with no point on a missing or dropped day (D-66)", async () => {
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    // 06-02 is a plain missing day, 06-04 a DROPPED (corrupt) close. The close
    // level after the dropped date is close / first close (1.32 on 06-05);
    // compounding the returns would lose the move across 06-04 for good.
    stubFetch({
      ok: true,
      body: {
        prices: [
          { date: "2026-06-01", close: 100 },
          { date: "2026-06-03", close: 110 },
          { date: "2026-06-05", close: 132 },
        ],
        dropped: ["2026-06-04"],
        through: "2026-06-05",
      },
    });

    const html = await renderPage("closes");

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/benchmark\/btc\/prices$/);
    expect(html).toContain("benchmark:true");
    expect(html).toContain("closes:3");
    expect(html).toContain("overlay:2026-06-01=1.0000,2026-06-03=1.1000,2026-06-05=1.3200");
  });

  it("169.4 review WR-01 — the overlay is based at the scenario's first date (2023-01-01), not at an earlier first served close", async () => {
    // makeSeries() starts 2023-01-01. The served closes start months earlier;
    // a base at their first close drew BTC at 16600 / 20000 on the scenario's
    // first day instead of 1.0. EquityChart re-anchors on the first POINT it
    // is given, so the page must not hand it the pre-scenario closes.
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    stubFetch({
      ok: true,
      body: {
        prices: [
          { date: "2022-06-01", close: 20_000 },
          { date: "2022-12-31", close: 16_500 },
          { date: "2023-01-01", close: 16_600 },
          { date: "2023-01-02", close: 16_600 * 1.05 },
        ],
        dropped: [],
        through: "2023-01-02",
      },
    });

    const html = await renderPage("wr01-anchor");

    expect(html).toContain("benchmark:true");
    expect(html).toContain("overlay:2023-01-01=1.0000,2023-01-02=1.0500");
    expect(html).not.toContain("2022-06-01=");
    expect(html).not.toContain("2022-12-31=");
  });

  it("D-67 — a body in the OLD returns shape (an array) renders the unavailable state, never a misread series", async () => {
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    stubFetch({
      ok: true,
      body: [
        { date: "2026-06-02", value: 0.01 },
        { date: "2026-06-03", value: -0.02 },
      ],
    });

    const html = await renderPage("old-shape");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("benchmark:false");
    expect(html).toContain("overlay:none");
  });

  it("a closes body with no close renders the unavailable state, as the old empty series did", async () => {
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    stubFetch({ ok: true, body: { prices: [], dropped: [], through: null } });

    const html = await renderPage("empty-closes");

    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("benchmark:false");
    expect(html).toContain("overlay:none");
  });

  it("WR-03 — a non-2xx closes fetch renders the unavailable state, never a thrown page", async () => {
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    stubFetch({
      ok: false,
      status: 503,
      body: { prices: [{ date: "2026-06-01", close: 100 }], dropped: [], through: "2026-06-01" },
    });

    const html = await renderPage("non-2xx");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    expect(html).toContain("benchmark:false");
    expect(html).toContain("overlay:none");
  });

  it("169.4 review SFH MEDIUM-3 — each BTC fetch failure is logged with its discriminator and never the share token, and still renders unavailable", async () => {
    // Four ways the closes fetch fails. Each used to return null with no
    // trace, so an outage, a misconfigured APP_URL, a 429 and a contract drift
    // were indistinguishable. Each must now log once, name its cause, and
    // keep the page on the honest "unavailable" state.
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";
    const cases: Array<{
      token: string;
      fetchImpl: () => Promise<unknown>;
      message: RegExp;
      detail?: Record<string, unknown>;
    }> = [
      {
        token: "tok-status-429",
        fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }),
        message: /non-ok response/,
        detail: { status: 429 },
      },
      {
        token: "tok-old-shape",
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => [{ date: "2026-06-01", value: 0.01 }] }),
        message: /unexpected body shape/,
      },
      {
        token: "tok-timeout",
        fetchImpl: async () => {
          throw abortErr;
        },
        message: /timed out/,
        detail: { timeoutMs: 2500 },
      },
      {
        token: "tok-thrown",
        fetchImpl: async () => {
          throw new TypeError("fetch failed");
        },
        message: /fetch failed/,
        detail: { error: "TypeError: fetch failed" },
      },
    ];

    for (const c of cases) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
        vi.stubGlobal("fetch", vi.fn(c.fetchImpl));

        const html = await renderPage(c.token);

        expect(html).toContain("benchmark:false");
        const btcWarns = warn.mock.calls.filter((args) =>
          String(args[0]).startsWith("[scenario-share] /api/benchmark/btc/prices"),
        );
        expect(btcWarns, c.token).toHaveLength(1);
        expect(String(btcWarns[0][0])).toMatch(c.message);
        if (c.detail) expect(btcWarns[0][1]).toEqual(c.detail);
        // The share token is a bearer credential for the scenario: never logged.
        expect(JSON.stringify(warn.mock.calls)).not.toContain(c.token);
      } finally {
        warn.mockRestore();
      }
    }
  });

  it("SFH MEDIUM-3 control — a good closes body logs nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
      stubFetch({
        ok: true,
        body: { prices: [{ date: "2026-06-01", close: 100 }], dropped: [], through: "2026-06-01" },
      });
      const html = await renderPage("tok-good");
      expect(html).toContain("benchmark:true");
      expect(
        warn.mock.calls.filter((a) => String(a[0]).startsWith("[scenario-share]")),
      ).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});


// Phase 164.6.6.2 plan 10 (D-18, D-22, E6) — a BTC strategy in a shared scenario
// is blended in USD, exactly as the owner's composer blends it.
//
// The page cannot widen `get_shared_scenario` (phase-29 frozen-spine gate), so it
// learns each leg's unit from the SAME bounded `strategy_analytics` sibling read
// it already makes, widened by `data_quality_flags`, and keeps only the parsed
// unit. These tests pin that wiring end to end, with the closes hand-chosen so the
// conversion is observable: alternating 60000 / 66000.
describe("ScenarioSharePage — BTC leg shares blend in USD (164.6.6.2 D-22)", () => {
  function alternatingCloses() {
    return {
      prices: makeSeries().map((p, i) => ({
        date: p.date,
        close: i % 2 === 0 ? 60000 : 66000,
      })),
      dropped: [] as string[],
      through: null,
    };
  }
  /** The leg handed over already converted: the owner's composer path. */
  function convertedSeries() {
    const closes = alternatingCloses();
    return makeSeries()
      .map((p, i) => ({ p, i }))
      .filter(({ i }) => i >= 1)
      .map(({ p, i }) => {
        const btcRet = closes.prices[i].close / closes.prices[i - 1].close - 1;
        return { date: p.date, value: (1 + p.value) * (1 + btcRet) - 1 };
      });
  }
  function usdRowFrom(series: Array<{ date: string; value: number }>) {
    return { ...okRow(), series: [{ strategy_id: STRAT_A, daily_returns: series }] };
  }

  it("reads the unit through the widened sibling read and blends the leg in USD: the share equals the already-converted USD twin", async () => {
    // Twin: the same leg arriving as a USD series (no unit), pre-converted by
    // the arithmetic written out here, independent of convertNativeReturnsToUsd.
    rpcMock.mockResolvedValueOnce({ data: [usdRowFrom(convertedSeries())], error: null });
    const twinHtml = await renderPage("usd-twin");

    readBtcClosesMock.mockResolvedValue(alternatingCloses());
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: { native_unit: "BTC" },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const sharedHtml = await renderPage("btc-share");

    // The read: widened by exactly one column, same id bound.
    const [cols, inCol, ids] = analyticsReadMock.mock.calls[1]!;
    expect(cols).toBe("strategy_id, returns_series, data_quality_flags");
    expect(inCol).toBe("strategy_id");
    expect(ids).toEqual([STRAT_A]);

    // The unit reached the resolver and the closes did too: same markup.
    expect(sharedHtml).toBe(twinHtml);

    // And the conversion is not a no-op: without a unit the raw BTC series
    // would blend as if it were USD and render a different projection.
    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: null }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const unconvertedHtml = await renderPage("btc-unit-missing");
    expect(unconvertedHtml).not.toBe(sharedHtml);
  });

  // 188 D-07 round 1 (MEDIUM-4): the page reads each leg's tiny-base days off the same flags and
  // the resolver sits the leg out of them. A leg that names two of its own days drops them from
  // the axis, so the rendered projection differs; a malformed list names nothing and renders as
  // the flag-less share does.
  it("reads data_quality_flags.tiny_base_days into the resolver, and a malformed list changes nothing", async () => {
    const series = makeSeries();
    const named = [series[5].date, series[6].date];
    const render = async (flags: unknown, token: string) => {
      analyticsReadMock.mockResolvedValueOnce({
        data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: flags }],
        error: null,
      });
      rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
      return renderPage(token);
    };
    const plain = await render(null, "tiny-none");
    const named_ = await render({ tiny_base_days: named }, "tiny-named");
    const malformed = await render({ tiny_base_days: [named[0], "not-a-day"] }, "tiny-malformed");

    expect(named_).not.toBe(plain);
    // Phase 308: the "vs BTC" section is handed the same days.
    expect(named_).toContain(`left-out:${named.join("|")}`);
    expect(malformed).toBe(plain);
  });

  it("188 round 2 (SFH-2): a rejected tiny_base_days list is reported by strategy id and never by value; a good, null or empty list is silent", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    captureSpy.mockClear();
    const render = async (flags: unknown, token: string) => {
      analyticsReadMock.mockResolvedValueOnce({
        data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: flags }],
        error: null,
      });
      rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
      return renderPage(token);
    };
    await render({ tiny_base_days: [makeSeries()[5].date] }, "tiny-quiet-1");
    await render({ tiny_base_days: [] }, "tiny-quiet-2");
    await render(null, "tiny-quiet-3");
    expect(captureSpy).not.toHaveBeenCalled();

    await render({ tiny_base_days: ["2026-03-03", "nope-value"] }, "tiny-reported");
    expect(captureSpy).toHaveBeenCalledTimes(1);
    const [, opts] = captureSpy.mock.calls[0]!;
    expect(opts.tags).toMatchObject({ reason: "tiny_base_days_malformed", strategy_id: STRAT_A });
    expect(JSON.stringify(captureSpy.mock.calls[0])).not.toContain("nope-value");

    // Round 3: a throttled strategy is warned about but not captured again.
    expect(throttleMock).toHaveBeenCalledWith(STRAT_A, "tiny_base_days_strategy_malformed");
    captureSpy.mockClear();
    throttleMock.mockReturnValueOnce(false);
    await render({ tiny_base_days: ["2026-03-03", "nope-value"] }, "tiny-throttled");
    expect(captureSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("reads the conversion closes server-side ONLY when a leg has a unit: an all-USD share never calls readBtcCloses", async () => {
    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: {} }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    await renderPage("all-usd");
    expect(readBtcClosesMock).not.toHaveBeenCalled();

    // A malformed unit is NOT a unit (parseReturnsUnit): it reads as USD.
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: { native_unit: "btc; DROP" },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    await renderPage("malformed-unit");
    expect(readBtcClosesMock).not.toHaveBeenCalled();

    // A real unit does call it, once, with the admin client.
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: { native_unit: "BTC" },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    await renderPage("btc-unit");
    expect(readBtcClosesMock).toHaveBeenCalledTimes(1);
  });

  it("a BTC leg with no price source renders no invented blend and never the raw BTC returns", async () => {
    readBtcClosesMock.mockResolvedValue(null);
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: { native_unit: "BTC" },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const html = await renderPage("btc-no-source");

    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: null }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const rawHtml = await renderPage("raw-as-usd");

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(html).toContain("My Q3 Blend");
    expect(html).not.toBe(rawHtml);
  });

  it("the shared blend carries no `in BTC` label anywhere: the blend is a USD series (UI-SPEC E6)", async () => {
    readBtcClosesMock.mockResolvedValue(alternatingCloses());
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: { native_unit: "BTC" },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const html = await renderPage("no-unit-label");
    expect(html).toContain("My Q3 Blend");
    expect(html).not.toMatch(/\bin BTC\b/);
  });

  // Phase 256 plan 08 (D-05, SC-3; CONTEXT "Readers" bullet 3) - a strategy that moved from USD into a
  // coin stores ONE all-USD series (the coin part converted at the stored daily close) and no
  // `native_unit`. This page must therefore read it as a USD leg: no unit, no closes read, the blend
  // equal to the plain USD one. A unit taken from the switch would convert the series a second time.
  it("256: a leg whose flags carry a unit_switch (and no native_unit) is a USD leg: no closes read, the markup equals the plain leg's", async () => {
    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: {} }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const plainHtml = await renderPage("usd-plain");
    expect(readBtcClosesMock).not.toHaveBeenCalled();

    readBtcClosesMock.mockResolvedValue(alternatingCloses());
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: {
            unit_switch: { coin: "BTC", last_usd_day: "2026-11-14", first_coin_return_day: "2026-11-15" },
          },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const switchedHtml = await renderPage("usd-switched");

    expect(readBtcClosesMock).not.toHaveBeenCalled();
    expect(switchedHtml).toBe(plainHtml);
    // Non-vacuity: the same leg WITH a native unit is converted and does render differently.
    analyticsReadMock.mockResolvedValueOnce({
      data: [{ strategy_id: STRAT_A, returns_series: null, data_quality_flags: { native_unit: "BTC" } }],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });
    const nativeHtml = await renderPage("native-control");
    expect(readBtcClosesMock).toHaveBeenCalledTimes(1);
    expect(nativeHtml).not.toBe(plainHtml);
  });
});

// Phase 164.6.6.2 plan 10, T-164.6.6.2-30 (information disclosure): the widened
// `strategy_analytics` read is a BYPASSRLS read on an anonymous, token-only page.
// It reads `data_quality_flags`, a jsonb bag of internal quality markers, to learn
// ONE fact (the unit). Everything else in that bag, and the column name itself,
// must stay on the server. The assertion walks BOTH the serialised HTML and the
// props the page hands to every component (client components receive props as
// serialised RSC payload), so a future change that forwards the bag as a prop is
// caught even if the stubbed component would not print it.
describe("ScenarioSharePage — the widened read discloses nothing new (T-164.6.6.2-30)", () => {
  const DQ_CANARY = "dq-canary-must-not-reach-the-recipient";

  /** Every prop of every element in the tree (children excluded), as one string. */
  function collectProps(node: unknown, out: string[] = []): string[] {
    if (Array.isArray(node)) {
      node.forEach((n) => collectProps(n, out));
    } else if (node !== null && typeof node === "object" && "props" in node) {
      const props = (node as { props: Record<string, unknown> }).props;
      const { children, ...rest } = props;
      out.push(JSON.stringify(rest));
      collectProps(children, out);
    }
    return out;
  }

  it("neither the flags column, the unit key, nor any other flag value reaches the HTML or any component prop", async () => {
    readBtcClosesMock.mockResolvedValue({
      prices: makeSeries().map((p, i) => ({
        date: p.date,
        close: i % 2 === 0 ? 60000 : 66000,
      })),
      dropped: [],
      through: null,
    });
    analyticsReadMock.mockResolvedValueOnce({
      data: [
        {
          strategy_id: STRAT_A,
          returns_series: null,
          data_quality_flags: {
            native_unit: "BTC",
            internal_marker: DQ_CANARY,
          },
        },
      ],
      error: null,
    });
    rpcMock.mockResolvedValueOnce({ data: [okRow()], error: null });

    const { default: ScenarioSharePage } = await import("./page");
    const element = (await ScenarioSharePage({
      params: Promise.resolve({ token: "no-leak-flags" }),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    const props = collectProps(element).join("\n");

    // Not vacuous: the page DID resolve and convert the BTC leg.
    expect(html).toContain("My Q3 Blend");
    expect(readBtcClosesMock).toHaveBeenCalledTimes(1);

    for (const surface of [html, props]) {
      expect(surface).not.toContain("data_quality_flags");
      expect(surface).not.toContain("native_unit");
      expect(surface).not.toContain("internal_marker");
      expect(surface).not.toContain(DQ_CANARY);
    }

    // The identity columns are still exactly what the phase-29 leak scan allows:
    // the strategies read is id + asset_class, the analytics read is bounded to
    // the RPC's ids, and no table outside the closed allow-list was touched.
    expect(strategiesReadMock.mock.calls[0]![0]).toBe("id, asset_class");
    expect(analyticsReadMock.mock.calls[0]![2]).toEqual([STRAT_A]);
    expect(
      adminFromMock.mock.calls.every(
        ([t]) => t === "strategies" || t === "strategy_analytics",
      ),
    ).toBe(true);
  });
});
