import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * Phase 29 / Plan 29-01 — Tests for GET /api/strategies/[id]/returns
 *
 * The scoped lazy-returns route supplies ONE published strategy's
 * `daily_returns` series under the RLS-scoped server client. It is the
 * data-supply backbone for UNIFY-04 (a catalog-added strategy must move the
 * projection — RESEARCH reason #2: `payload.strategies` is book-only, so a
 * browse-added strategy currently contributes `[]` and is warm-up-gated out).
 *
 * Coverage matrix (RESEARCH Validation Architecture, UNIFY-04 server side):
 *   R1  — 400 on a malformed (non-uuid) id, BEFORE auth + rate-limit run
 *         (the strategies / analytics query NEVER fires — short-circuit proof)
 *   R2  — 403 when the caller role is not allocator/both (gate runs before
 *         any DB query)
 *   R3  — 404 when the published-existence probe finds no row (unpublished /
 *         non-existent / cross-tenant / not-readable-under-RLS) + NO_STORE
 *   R4  — 200 + { daily_returns: DailyPoint[] } on a published strategy whose
 *         strategy_analytics row carries a daily_returns array
 *   R4b — 200 + a flattened, date-sorted DailyPoint[] when daily_returns is the
 *         TYPED nested year-keyed record ({ "2022": { "01-10": r } }, types.ts:
 *         304). WR-05 silent-data-loss guard: a bare Array.isArray cast drops
 *         this real series to [] (the bug the book path already normalizes away)
 *   R5  — 200 + { daily_returns: [] } when the analytics row is absent
 *   R5b — 200 + { daily_returns: [] } when daily_returns is a non-array
 *         (honest empty, never fabricated)
 *   R6  — 500 static envelope on a DB error: body.error is a FIXED string
 *         (NOT the raw error.message); captureToSentry called with
 *         tags.route === "api/strategies/returns"; Cache-Control private,no-store
 *   R7  — 429 + Retry-After when checkLimit returns success:false, keyed per user
 *   R7b — 503 + Retry-After when the limiter is MISCONFIGURED (reason=
 *         'ratelimit_misconfigured') — a canary/health-check must see an outage,
 *         not a throttle (the 503 vs 429 distinction the route comment justifies)
 *   R8  — Non-vacuity: the route uses withPublishedOnly on the strategies probe
 *         (observe .eq("status","published")), and NO createAdminClient is
 *         imported/called (the mock exposes only the RLS createClient; an admin
 *         import would not resolve to anything wired here).
 *
 * Phase 147 / SCEN-01 — the bug proper. 0/27 real (service-computed) strategies
 * have `daily_returns`; the analytics-service writes the cumprod equity curve to
 * `returns_series`. This route read ONLY `daily_returns`, so EVERY such strategy
 * added from the composer's Browse drawer got `[]` and was warm-up-gated out of
 * the blend. R12-R18 pin the fix and the additive `series_state` discriminator:
 *   R12 — SC1: a returns_series-ONLY analytics row yields the real DIFFERENCED
 *         series (N points since G3-1 (a), hand-computed literals, the first being
 *         w0 - 1) + series_state 'available'
 *   R13 — SC3: a wealth index starting at exactly 1.0 is NEVER forwarded raw —
 *         day one is not ≈ +100%, and every emitted value is a hand-computed return
 *   R14 — the analytics select is widened to carry returns_series +
 *         computation_status (the SC-1(route) mutation target)
 *   R15 — empty series + computation_status pending/computing → 'computing'
 *   R16 — empty series + a TERMINAL status (complete / complete_with_warnings /
 *         failed) → 'empty'. Absence is never an error envelope (UI-SPEC §3)
 *   R17 — P5 permanent-spinner guard: NO analytics row at all is age-bounded —
 *         a strategy created 1h ago → 'computing', 17h ago → 'empty'
 *   R18 — a populated daily_returns column still wins (resolver's direct-first
 *         contract) → the CSV-ingest path is byte-unchanged
 *
 * The supabase mock drives `from('profiles')` (so withAllocatorAuth runs
 * end-to-end), `from('strategies')` (the published-existence probe), and
 * `from('strategy_analytics')` (the series read). Mirrors the browse/route.test
 * harness verbatim, extended with the two new table arms.
 */

// audit + supabase server modules import "server-only" which throws under vitest.
vi.mock("server-only", () => ({}));

const PUBLISHED_ID = "11111111-1111-4111-8111-111111111111";

const STATE = vi.hoisted(() => ({
  authUser: {
    id: "00000000-0000-0000-0000-000000000001",
    email: "alloc@test.sec",
  } as { id: string; email: string } | null,
  // withAllocatorAuth profile lookup: defaults to an allocator row so the
  // happy-path tests pass without rewiring. R2 flips this to 'manager' to
  // exercise the 403 gate.
  profileRole: "allocator" as "allocator" | "both" | "manager" | null,
  // Whether a strategies row with the requested id EXISTS at all. false models a
  // genuinely non-existent id → the probe resolves null → 404 regardless of the
  // visibility predicate.
  publishedExists: true,
  // A failed probe read (311): says nothing about whether the row exists.
  probeError: null as { message: string } | null,
  // CONTRIB-03 owner-inclusive probe modelling. The strategies row's own
  // `status` and `user_id`. The mock's maybeSingle evaluates this row against
  // the predicate the route ACTUALLY applied (`.eq("status","published")` for
  // published-only vs `.or("status.eq.published,user_id.eq.<caller>")` for
  // owner-inclusive), so a private row owned by the caller is visible ONLY under
  // the owner-inclusive predicate — a genuine RED proof for the widening. The
  // default is a published row owned by someone else, so every pre-existing
  // (published-row) test resolves visible under BOTH predicates, unchanged.
  strategyStatus: "published" as "published" | "private" | "pending_review",
  strategyOwnerId: "99999999-9999-4999-8999-999999999999",
  // #597 part 2 (BLEND-01) — the asset_class the widened probe row carries. The
  // route forwards it on the 200 body (null models a strategy with no class /
  // a stale build that predates the widened select).
  publishedAssetClass: "crypto" as string | null,
  // Phase 126-04 — the PUBLIC trust_tier the get_published_trust_signals
  // primitive resolves for this strategy (via readPublicVerificationSignals).
  // null models a strategy with no published verification signal → trust_tier
  // null on the body (never a throw). Replaces the old RLS-embed on the probe.
  publishedTrustTier: null as string | null,
  // The strategy_analytics row the series read resolves. `null` models an
  // absent analytics row → honest empty []. data_quality_flags is the source of
  // the server-coerced is_composite boolean (strict === true, T-111-04).
  // Phase 147 / SCEN-01: `returns_series` (the analytics-service cumprod equity
  // curve — the column 27/27 real strategies actually populate) and
  // `computation_status` (the series_state discriminator) join the row shape.
  analyticsRow: { daily_returns: [] as unknown } as
    | {
        daily_returns: unknown;
        returns_series?: unknown;
        computation_status?: unknown;
        data_quality_flags?: unknown;
        // Phase 162 / HONEST-05: the co-served headline scalars. Absent from a
        // fixture models a row whose columns are unset → null on the body.
        cagr?: unknown;
        sharpe?: unknown;
        // 194.1 plan 09 (B8): the four aliased record scalars. The mock projects an
        // `alias:expr` select entry onto the fixture key named by the alias.
        series_start?: unknown;
        series_end?: unknown;
        headline_since?: unknown;
        record_observations?: unknown;
      }
    | null,
  // Phase 147 / P5 — the strategies.created_at the route's SEPARATE lazy age
  // read resolves. It fires ONLY on the empty-series + missing-analytics-row
  // branch (the probe select stays byte-pinned by phase-84). `undefined` models
  // a read that resolves no row; `strategyCreatedAtError` models a failed read
  // (both degrade to the honest 'empty', never a permanent spinner).
  strategyCreatedAt: undefined as string | null | undefined,
  strategyCreatedAtError: null as { code: string; message: string } | null,
  // When set, the strategy_analytics read resolves with this error so the
  // route's 500 branch + redaction can be pinned.
  analyticsQueryError: null as { code: string; message: string } | null,
  observedFilters: {
    // The (legacy) withPublishedOnly predicate appends .eq("status","published")
    // to the existence probe. After CONTRIB-03 the route uses withPublishedOrOwner
    // instead, so this stays null and `ownerOrFilter` below carries the predicate.
    status: null as string | null,
    // The withPublishedOrOwner predicate appends
    // .or("status.eq.published,user_id.eq.<sessionId>") to the existence probe;
    // observing it proves the owner-inclusive gate is real (and session-keyed).
    ownerOrFilter: null as string | null,
    // The id the existence probe filtered on.
    strategiesEqId: null as string | null,
    // The strategy_id the analytics read filtered on.
    analyticsEqStrategyId: null as string | null,
    // SELECT column lists, per table.
    strategiesSelect: null as string | null,
    analyticsSelect: null as string | null,
    // Phase 147 — the SEPARATE lazy `created_at` read's select, recorded apart
    // from `strategiesSelect` so the second `from("strategies")` call cannot
    // clobber the phase-84-pinned probe assertions.
    strategiesCreatedAtSelect: null as string | null,
  },
  // True whenever the mock observes a call against EITHER catalog table. R1
  // and R2 assert this stays FALSE — bad-uuid / non-allocator must
  // short-circuit before any catalog query fires (no enumeration, no token).
  strategiesQueried: false,
  checkLimitResult: { success: true, retryAfter: 0 } as {
    success: boolean;
    retryAfter: number;
  },
  rateLimitKey: null as string | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: STATE.authUser },
        error: null,
      }),
    },
    from: (table: string) => {
      if (table === "profiles") {
        // withAllocatorAuth role lookup chain:
        //   supabase.from('profiles').select('role').eq('id', uid).maybeSingle()
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data:
                  STATE.profileRole === null
                    ? null
                    : { role: STATE.profileRole },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "strategies") {
        // The owner-inclusive existence probe (CONTRIB-03):
        //   withPublishedOrOwner(
        //     from('strategies').select('...').eq('id', id), user.id,
        //   ).maybeSingle()
        // withPublishedOrOwner appends .or('status.eq.published,user_id.eq.<uid>')
        // to the same builder, so the chain has .select, .eq('id'), .or, then
        // .maybeSingle. (Pre-CONTRIB-03 it was withPublishedOnly →
        // .eq('status','published'); the mock evaluates the row against WHICHEVER
        // predicate the route applied, so the widening is a genuine RED proof.)
        STATE.strategiesQueried = true;
        // Phase 147 — this table now serves TWO distinct reads: the pinned
        // visibility probe, and the lazy `created_at` age read on the
        // missing-analytics-row branch. Each builder remembers its OWN select,
        // so the age read routes to its own maybeSingle arm and never rewrites
        // the probe's observed filters.
        let selectedCols: string | null = null;
        const isAgeRead = () => selectedCols?.includes("created_at") === true;
        const builder = {
          select: (cols: string) => {
            selectedCols = cols;
            if (cols.includes("created_at")) {
              STATE.observedFilters.strategiesCreatedAtSelect = cols;
            } else {
              STATE.observedFilters.strategiesSelect = cols;
            }
            return builder;
          },
          eq: (col: string, val: string) => {
            if (col === "status") STATE.observedFilters.status = val;
            if (col === "id" && !isAgeRead()) {
              STATE.observedFilters.strategiesEqId = val;
            }
            return builder;
          },
          or: (filter: string) => {
            STATE.observedFilters.ownerOrFilter = filter;
            return builder;
          },
          maybeSingle: async () => {
            if (isAgeRead()) {
              if (STATE.strategyCreatedAtError) {
                return { data: null, error: STATE.strategyCreatedAtError };
              }
              return {
                data:
                  STATE.strategyCreatedAt === undefined
                    ? null
                    : { created_at: STATE.strategyCreatedAt },
                error: null,
              };
            }
            if (STATE.probeError) return { data: null, error: STATE.probeError };
            // No row with this id exists at all → null (genuine 404, not a
            // visibility miss).
            if (!STATE.publishedExists) {
              return { data: null, error: null };
            }
            // Evaluate the row against the visibility predicate the route
            // ACTUALLY applied on the builder above:
            //   - owner-inclusive (.or observed): published OR caller owns it;
            //   - published-only  (.eq status observed): published ONLY.
            const callerId = STATE.authUser?.id ?? null;
            let visible = false;
            if (STATE.observedFilters.ownerOrFilter !== null) {
              visible =
                STATE.strategyStatus === "published" ||
                STATE.strategyOwnerId === callerId;
            } else if (STATE.observedFilters.status === "published") {
              visible = STATE.strategyStatus === "published";
            }
            return {
              data: visible
                ? {
                    id: PUBLISHED_ID,
                    asset_class: STATE.publishedAssetClass,
                  }
                : null,
              error: null,
            };
          },
        };
        return builder;
      }
      if (table === "strategy_analytics") {
        // The series read:
        //   from('strategy_analytics').select('daily_returns')
        //     .eq('strategy_id', id).maybeSingle()
        STATE.strategiesQueried = true;
        const builder = {
          select: (cols: string) => {
            STATE.observedFilters.analyticsSelect = cols;
            return builder;
          },
          eq: (col: string, val: string) => {
            if (col === "strategy_id") {
              STATE.observedFilters.analyticsEqStrategyId = val;
            }
            return builder;
          },
          maybeSingle: async () => {
            if (STATE.analyticsQueryError) {
              return { data: null, error: STATE.analyticsQueryError };
            }
            if (STATE.analyticsRow === null) return { data: null, error: null };
            // PROJECT to the selected columns, exactly as PostgREST does. Phase
            // 147: without this the fixture's `returns_series` would reach the
            // route even if the select never asked for it, making the SC-1
            // mutation (drop the column from the select) unfalsifiable — the
            // select-width assertion would go red but the BEHAVIOUR test would
            // stay green, which is the "tested the helper, not the wiring"
            // failure mode. A narrowed select must starve the series.
            const cols = (STATE.observedFilters.analyticsSelect ?? "")
              .split(",")
              .map((c) => c.trim())
              .filter(Boolean);
            const projected: Record<string, unknown> = {};
            for (const col of cols) {
              // PostgREST names an `alias:expr` column by its alias.
              const key = col.includes(":") ? col.slice(0, col.indexOf(":")) : col;
              if (key !== col) {
                if (key in STATE.analyticsRow) {
                  projected[key] = (STATE.analyticsRow as Record<string, unknown>)[key];
                }
                continue;
              }
              if (col in STATE.analyticsRow) {
                projected[col] = (
                  STATE.analyticsRow as Record<string, unknown>
                )[col];
              }
            }
            return { data: projected, error: null };
          },
        };
        return builder;
      }
      throw new Error(`unexpected from(${table}) on user-scoped client`);
    },
  }),
}));

vi.mock("@/lib/ratelimit", () => ({
  strategyReturnsLimiter: { __mock: "strategyReturnsLimiter" },
  checkLimit: async (_limiter: unknown, key: string) => {
    STATE.rateLimitKey = key;
    return STATE.checkLimitResult;
  },
  // The route may import isRateLimitMisconfigured (mirroring saved/[id]); a
  // success:true / plain success:false result is never misconfigured.
  isRateLimitMisconfigured: (r: { reason?: string }) =>
    r.reason === "ratelimit_misconfigured",
}));

// The route captures the redacted DB error to Sentry instead of forwarding
// error.message. Spy so the 500-path test can pin the channel.
const captureSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: captureSpy,
}));

// Phase 126-04: the trust_tier signal now comes from the published-gated DB
// primitive via readPublicVerificationSignals (queries.ts), NOT an owner-only
// RLS strategy_verifications embed on the probe. Mock the helper so these tests
// feed the tier directly and pin that the route routes trust_tier through it.
// (Mocking the helper also avoids the returns route transitively importing the
// large queries.ts module graph under vitest.)
const readSignalsMock = vi.hoisted(() => vi.fn());
// 188 round 2 (SFH-2): the once-per-window throttle for a rejected tiny_base_days list.
const throttleMock = vi.hoisted(() => vi.fn((_id: string, _token: string) => true));
vi.mock("@/lib/queries", () => ({
  readPublicVerificationSignals: readSignalsMock,
  shouldCaptureDerivedRowRejection: throttleMock,
}));

// Phase 164.6.6.2 plan 09 (D-18, D-22, D-23): the BTC closes the route converts a
// native leg with, read through plan 08's DB-only `readBtcCloses`. Mocked so a
// test picks the price window (or a read failure) and counts the reads.
const btcClosesMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/factsheet/benchmark-source", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/factsheet/benchmark-source")>()),
  readBtcCloses: btcClosesMock,
}));

function makeRequest(id: string): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/strategies/${id}/returns`,
    {
      method: "GET",
      headers: { origin: "http://localhost:3000" },
    },
  );
}

function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  STATE.authUser = {
    id: "00000000-0000-0000-0000-000000000001",
    email: "alloc@test.sec",
  };
  STATE.profileRole = "allocator";
  STATE.publishedExists = true;
  STATE.strategyStatus = "published";
  STATE.strategyOwnerId = "99999999-9999-4999-8999-999999999999";
  STATE.publishedAssetClass = "crypto";
  STATE.publishedTrustTier = null;
  // The published-gated primitive resolves the tier keyed by strategy_id.
  readSignalsMock.mockReset();
  readSignalsMock.mockImplementation(async (ids: readonly string[]) => {
    const out = new Map<
      string,
      { trust_tier: string | null; status: string | null }
    >();
    if (STATE.publishedTrustTier !== null) {
      for (const id of ids) {
        out.set(id, { trust_tier: STATE.publishedTrustTier, status: "verified" });
      }
    }
    return out;
  });
  btcClosesMock.mockReset();
  btcClosesMock.mockResolvedValue(null);
  STATE.analyticsRow = { daily_returns: [] };
  STATE.analyticsQueryError = null;
  STATE.strategyCreatedAt = undefined;
  STATE.strategyCreatedAtError = null;
  STATE.observedFilters = {
    status: null,
    ownerOrFilter: null,
    strategiesEqId: null,
    analyticsEqStrategyId: null,
    strategiesSelect: null,
    analyticsSelect: null,
    strategiesCreatedAtSelect: null,
  };
  STATE.strategiesQueried = false;
  STATE.checkLimitResult = { success: true, retryAfter: 0 };
  STATE.rateLimitKey = null;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/strategies/[id]/returns", () => {
  it("R1 — malformed (non-uuid) id → 400 BEFORE auth/rate-limit, no catalog query", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest("not-a-uuid"), ctx("not-a-uuid"));
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.error).toMatch(/invalid/i);
    // The 400 short-circuits before auth, the limiter, and any DB query.
    expect(STATE.strategiesQueried).toBe(false);
    expect(STATE.rateLimitKey).toBe(null);
  });

  it("R2 — non-allocator caller (role='manager') → 403, no catalog query", async () => {
    STATE.profileRole = "manager";
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.error).toMatch(/allocator/i);
    // The allocator gate runs upstream of any catalog read — the series must
    // not leak by accident.
    expect(STATE.strategiesQueried).toBe(false);
  });

  it("R3 — published-existence probe finds no row → 404 (no existence leak) + NO_STORE", async () => {
    STATE.publishedExists = false;
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.error).toMatch(/not found/i);
    // The probe fired (and filtered on the requested id) but matched nothing.
    expect(STATE.observedFilters.strategiesEqId).toBe(PUBLISHED_ID);
    // No daily_returns leaks on the 404 path.
    expect(JSON.stringify(body)).not.toContain("daily_returns");
  });

  it("R3b — a failed probe read is a 500, never a 404 that says the strategy is gone", async () => {
    STATE.probeError = { message: "canceling statement due to statement timeout" };
    try {
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Failed to load returns" });
    } finally {
      STATE.probeError = null;
    }
  });

  it("R4 — published strategy with a daily_returns array → 200 + { daily_returns }", async () => {
    const series = [
      { date: "2022-01-10", value: -0.007462 },
      { date: "2022-01-11", value: 0.0031 },
    ];
    // STALE-01: the row carries a TERMINAL-SUCCESS status. The column is
    // projected by this route and is NOT NULL in the schema, so a status-less
    // analytics row was never a shape the DB could return; since the route
    // withholds the series of a run that did not finish, the fixture has to say
    // which run wrote it. The series-resolution contract under test is
    // unchanged.
    STATE.analyticsRow = { daily_returns: series, computation_status: "complete" };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.daily_returns).toEqual(series);
    // The series read filtered on the requested strategy_id.
    expect(STATE.observedFilters.analyticsEqStrategyId).toBe(PUBLISHED_ID);
  });

  it("R4b — TYPED nested year-keyed record → 200 + flattened, date-sorted series (WR-05 guard)", async () => {
    // The canonical stored shape (types.ts:304) is a year → MM-DD → return
    // nested record. The route reads strategy_analytics.daily_returns RAW from
    // the DB (no queries.ts flattening), so this shape reaches it directly. A
    // bare `Array.isArray(raw) ? raw : []` would drop this real series to [];
    // normalizeDailyReturns flattens + zero-pads + date-sorts it.
    STATE.analyticsRow = {
      daily_returns: {
        "2022": { "01-11": 0.0031, "01-10": -0.007462 },
      },
      // STALE-01: terminal-success status — see the note on R4's fixture.
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    // Real returns are preserved (NOT dropped to []) and emerge date-sorted.
    expect(body.daily_returns).toEqual([
      { date: "2022-01-10", value: -0.007462 },
      { date: "2022-01-11", value: 0.0031 },
    ]);
  });

  it("R4c — #597 BLEND-01: the widened probe forwards asset_class on the 200 body (published rows only), null when unset", async () => {
    // The widened `.select("id, asset_class")` probe row carries the strategy's
    // public classification; the route forwards it so a drawer-added, NON-book
    // strategy can feed the composer's blend basis. This is the runtime pin for
    // "the response body carries asset_class" (the type is compile-pinned via
    // ReturnsResponse; this proves the VALUE flows from the probe row).
    STATE.publishedAssetClass = "crypto";
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    let body = await res.json();
    expect(body.asset_class).toBe("crypto");
    // The probe select was widened to include asset_class (non-vacuous — the
    // route reads it from the SAME published-gated probe, not a second query).
    // Phase 126-04: the probe NO LONGER embeds strategy_verifications — the tier
    // now comes from the published-gated primitive (readPublicVerificationSignals),
    // so the probe stays scoped to id + asset_class (no owner-only RLS embed).
    expect(STATE.observedFilters.strategiesSelect).toContain("asset_class");
    expect(STATE.observedFilters.strategiesSelect).not.toContain("strategy_verifications");

    // A strategy with no class (or a stale build) → null, never fabricated.
    STATE.publishedAssetClass = null;
    const res2 = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    body = await res2.json();
    expect(body.asset_class).toBeNull();
  });

  it("R9 — CONSTIT-02 / 126-04: forwards trust_tier (from the published-gated primitive) + is_composite on the 200 body", async () => {
    // Phase 126-04: the tier is resolved by readPublicVerificationSignals (the
    // get_published_trust_signals primitive) — published-gated + non-owner-
    // readable, so a drawer-added strategy owned by SOMEONE ELSE carries its
    // api_verified badge (the owner-only RLS embed used to return zero rows).
    STATE.publishedTrustTier = "api_verified";
    STATE.analyticsRow = { daily_returns: [], data_quality_flags: { composite: true } };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.trust_tier).toBe("api_verified");
    expect(body.is_composite).toBe(true);
    // The tier came through the published-gated primitive, keyed on the
    // requested strategy id.
    expect(readSignalsMock).toHaveBeenCalledWith([PUBLISHED_ID]);
    // The analytics read was widened to fetch data_quality_flags for the
    // is_composite derivation.
    expect(STATE.observedFilters.analyticsSelect).toContain("data_quality_flags");
  });

  it("R9b — CONSTIT-02 / 126-04: no published signal → trust_tier null (never a 500)", async () => {
    STATE.publishedTrustTier = null;
    STATE.analyticsRow = { daily_returns: [] };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.trust_tier).toBeNull();
    expect(body.is_composite).toBe(false);
  });

  it("R9c — CONSTIT-02: is_composite is strict === true; malformed flags coerce to false + raw blob never ships (T-111-03/04)", async () => {
    for (const flags of [null, {}, { composite: "true" }, { composite: 1 }]) {
      STATE.analyticsRow = { daily_returns: [], data_quality_flags: flags };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      const body = await res.json();
      expect(body.is_composite).toBe(false);
    }
    // Info-disclosure guard: the raw flags blob (venue detail) never reaches the
    // client — only the boolean projection.
    STATE.analyticsRow = {
      daily_returns: [],
      data_quality_flags: { composite: true, degraded_members: ["okx:BTC"] },
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    expect(body.is_composite).toBe(true);
    expect(JSON.stringify(body)).not.toContain("data_quality_flags");
    expect(JSON.stringify(body)).not.toContain("degraded_members");
  });

  it("R5 — absent analytics row → 200 + { daily_returns: [] } (honest empty)", async () => {
    STATE.analyticsRow = null;
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.daily_returns).toEqual([]);
  });

  it("R5b — non-array daily_returns → 200 + { daily_returns: [] } (never fabricated)", async () => {
    STATE.analyticsRow = { daily_returns: null };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.daily_returns).toEqual([]);
  });

  it("R6 — DB error → 500 static envelope (raw error.message NOT forwarded) + Sentry", async () => {
    STATE.analyticsQueryError = { code: "PGRST500", message: "boom-secret-detail" };
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    // The body is a fixed envelope; the raw Postgres detail never leaks.
    expect(body.error).toBe("Failed to load returns");
    expect(JSON.stringify(body)).not.toContain("boom-secret-detail");
    expect(captureSpy).toHaveBeenCalledWith(
      expect.objectContaining({ code: "PGRST500" }),
      expect.objectContaining({ tags: { route: "api/strategies/returns" } }),
    );
    consoleSpy.mockRestore();
  });

  it("R7 — rate-limited → 429 + Retry-After, keyed per user", async () => {
    STATE.checkLimitResult = { success: false, retryAfter: 30 };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.error).toBe("Too many requests");
    // Per-user key: the limiter is keyed on the authenticated user, not the id.
    expect(STATE.rateLimitKey).toBe(
      "returns:00000000-0000-0000-0000-000000000001",
    );
  });

  it("R7b — misconfigured limiter → 503 + Retry-After (canary sees an outage, not a throttle)", async () => {
    // A misconfigured/unreachable limiter must surface as a 503 (service
    // unavailable), NOT a 429 (throttle): a health/canary check distinguishes
    // "rate limiter is down" from "this caller is being throttled". A
    // regression that collapses this branch into the plain 429 would make an
    // outage look like normal throttling.
    STATE.checkLimitResult = {
      success: false,
      retryAfter: 5,
      reason: "ratelimit_misconfigured",
    } as typeof STATE.checkLimitResult & { reason: string };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("5");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.error).toMatch(/unavailable/i);
  });

  describe("the MT5 weekend marker", () => {
    const get = async () => {
      const { GET } = await import("./route");
      return GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    };
    const seed = (data_quality_flags: Record<string, unknown> | null) => {
      STATE.analyticsRow = {
        daily_returns: [
          { date: "2026-07-10", value: 0.001 },
          { date: "2026-07-11", value: 0.002 },
        ],
        computation_status: "complete",
        data_quality_flags,
      };
    };

    it("ships beside the returns it belongs to, and is absent when the strategy has none", async () => {
      seed({ weekend_market: "closed" });
      expect((await (await get()).json()).weekend_market).toBe("closed");
      for (const flags of [null, { weekend_market: "shut" }]) {
        seed(flags);
        expect("weekend_market" in (await (await get()).json())).toBe(false);
      }
    });

    it("reads open for a strategy in a coin: its USD series moves with the coin every day", async () => {
      seed({ weekend_market: "closed", native_unit: "BTC" });
      expect((await (await get()).json()).weekend_market).toBe("open");
    });
  });

  it("R8 — non-vacuity: existence probe is owner-inclusive (withPublishedOrOwner, session-keyed) + no admin client", async () => {
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    // CONTRIB-03: withPublishedOrOwner appended
    // .or("status.eq.published,user_id.eq.<sessionId>") to the probe — the
    // owner-inclusive gate is observably present and keyed on the AUTHENTICATED
    // session id (never a request param), NOT a vacuous "include more" filter.
    expect(STATE.observedFilters.ownerOrFilter).toBe(
      "status.eq.published,user_id.eq.00000000-0000-0000-0000-000000000001",
    );
    // The legacy published-only .eq("status","published") is gone.
    expect(STATE.observedFilters.status).toBeNull();
    // The probe selects only `id` (existence check, no over-fetch).
    expect(STATE.observedFilters.strategiesSelect).toContain("id");
    // The series read selects only daily_returns.
    expect(STATE.observedFilters.analyticsSelect).toContain("daily_returns");
    // The route reaches the catalog via the RLS createClient mock above. There
    // is NO createAdminClient mock — an admin import would resolve to nothing
    // wired and the happy path would not produce a 200. The 200 here proves
    // the RLS path is the one in use (T-29-04: admin client structurally absent).
  });

  // ── CONTRIB-03 contribute→compose loop closure ─────────────────────────────
  // Browse became owner-inclusive (withPublishedOrOwner) so an allocator's OWN
  // not-yet-published contribution appears in the composer Browse drawer and is
  // addable. The returns route MUST admit that same owner-own private row, or
  // adding it silently 404s and warm-up-gates the strategy out of the blend —
  // the exact contribute→compose case v1.11 is built for. R10/R11 join the two
  // sides the reviewer named ("nobody joined browse-owner-inclusive to
  // returns-published-only"): the join is asymmetric until the probe widens.
  it("R10 — allocator requesting THEIR OWN private strategy's returns → 200 + series (fails today: published-only 404s it)", async () => {
    // The strategy is the caller's own contribution: status='private', owned by
    // the authenticated allocator. Under the OLD published-only probe this row
    // is invisible → 404 → the composer permanently warm-up-gates it. Under the
    // owner-inclusive probe the owner sees their own row → 200 + the series.
    STATE.strategyStatus = "private";
    STATE.strategyOwnerId = STATE.authUser!.id;
    const series = [
      { date: "2026-07-10", value: 0.0012 },
      { date: "2026-07-11", value: -0.0004 },
    ];
    // STALE-01: the row carries a TERMINAL-SUCCESS status. The column is
    // projected by this route and is NOT NULL in the schema, so a status-less
    // analytics row was never a shape the DB could return; since the route
    // withholds the series of a run that did not finish, the fixture has to say
    // which run wrote it. The series-resolution contract under test is
    // unchanged.
    STATE.analyticsRow = { daily_returns: series, computation_status: "complete" };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    // The owner's own private analytics series flows through (analytics_read RLS
    // is ALSO owner-inclusive: published OR user_id=auth.uid()).
    expect(body.daily_returns).toEqual(series);
  });

  it("R11 — a DIFFERENT owner's private strategy still 404s (no cross-tenant existence leak)", async () => {
    // Same private status, but owned by SOMEONE ELSE. The owner-inclusive
    // predicate names ONLY the caller's id, so a non-owner unpublished row
    // matches neither leg → null → 404 (never a 403-with-info oracle).
    STATE.strategyStatus = "private";
    STATE.strategyOwnerId = "77777777-7777-4777-8777-777777777777";
    STATE.analyticsRow = { daily_returns: [{ date: "2026-07-10", value: 0.9 }] };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toMatch(/not found/i);
    // No series (and no existence detail) leaks on the cross-tenant 404 path.
    expect(JSON.stringify(body)).not.toContain("daily_returns");
  });

  // ── Phase 147 / SCEN-01 — the bare-reader fix + series_state ───────────────
  // The analytics-service writes a cumprod EQUITY curve to `returns_series` and
  // leaves `daily_returns` NULL. This route read only `daily_returns`, so every
  // service-computed strategy added from the Browse drawer contributed [] to the
  // blend. The fixture below is that exact production shape.
  //
  // Oracle independence: the expected returns are hand-computed literals typed
  // here, NEVER re-derived by calling equityCurveToDailyReturns in the test.
  //   1.0    / 1     − 1 =  0.00   (day 0 against the implicit 1.0 base, G3-1 (a))
  //   1.05   / 1.0   − 1 = +0.05
  //   0.945  / 1.05  − 1 = −0.10
  //   1.0395 / 0.945 − 1 = +0.10
  const WEALTH_INDEX = [
    { date: "2026-01-01", value: 1.0 },
    { date: "2026-01-02", value: 1.05 },
    { date: "2026-01-03", value: 0.945 },
    { date: "2026-01-04", value: 1.0395 },
  ];

  it("R12 — SC1: returns_series-ONLY analytics row → the real DIFFERENCED series (N, day 0 included) + series_state 'available'", async () => {
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: WEALTH_INDEX,
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    // G3-1 (a): the stored curve is anchored at an implicit 1.0, so day 0 is read as
    // w0 − 1 and N wealth values give N returns, the n observations the persisted
    // factsheet Sharpe runs on. Asserted as N of the fixture length.
    expect(body.daily_returns).toHaveLength(WEALTH_INDEX.length);
    // 1.0 / 1 − 1 = 0.0 on 2026-01-01, then the three hand literals above.
    expect(body.daily_returns[0].value).toBeCloseTo(0.0, 10);
    expect(body.daily_returns[1].value).toBeCloseTo(0.05, 10);
    expect(body.daily_returns[2].value).toBeCloseTo(-0.1, 10);
    expect(body.daily_returns[3].value).toBeCloseTo(0.1, 10);
    // The date axis is each level's own date: day 0 keeps the first stored date.
    expect(body.daily_returns.map((p: { date: string }) => p.date)).toEqual([
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
    ]);
    // A resolved non-empty series is 'available' regardless of the job status.
    expect(body.series_state).toBe("available");
  });

  it("R12b — PRODUCTION shape (no 1.0 base row): N stored points → N returns, day-one's return IS recovered", async () => {
    // The writer's first element is (1 + r_0) over the returns' own date index —
    // it never prepends a 1.0 base row (metrics.py cumprod). WEALTH_INDEX above
    // carries a test-convenience 1.0 anchor; this companion drops it so the oracle
    // pins what production data delivers. Before G3-1 (a) differencing recovered
    // only N−1 returns and the +5% baked into element 0 was permanently absent;
    // reading the first level against the implicit 1.0 base recovers it:
    //   1.05   / 1     − 1 = +0.05   (day 0)
    //   0.945  / 1.05  − 1 = −0.10
    //   1.0395 / 0.945 − 1 = +0.10
    const PROD_WEALTH_INDEX = WEALTH_INDEX.slice(1); // head 1.05 = (1 + 0.05)
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: PROD_WEALTH_INDEX,
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.daily_returns).toHaveLength(PROD_WEALTH_INDEX.length);
    expect(body.daily_returns[0].value).toBeCloseTo(0.05, 10);
    expect(body.daily_returns[1].value).toBeCloseTo(-0.1, 10);
    expect(body.daily_returns[2].value).toBeCloseTo(0.1, 10);
    // The date axis starts at the FIRST stored day: the record start is not shifted.
    expect(body.daily_returns.map((p: { date: string }) => p.date)).toEqual([
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
    ]);
    expect(body.series_state).toBe("available");
  });

  it("R12c — 164.6.6.2.2 D-05: a `simple` curve is served as DIFFERENCES, not ratios", async () => {
    // 1 + cumsum curve: levels 1.00, 1.05, 0.95, 1.05. Hand-computed:
    //   1.05 - 1.00 = +0.05 ; 0.95 - 1.05 = -0.10 ; 1.05 - 0.95 = +0.10
    // Read by ratio (the geometric default) the middle day would be
    // 0.95 / 1.05 - 1 = -0.0952..., a different number, so the two readings
    // cannot be confused. Day 0 (G3-1 (a)) = 1.00 - 1 = 0.0.
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: [
        { date: "2026-01-01", value: 1.0 },
        { date: "2026-01-02", value: 1.05 },
        { date: "2026-01-03", value: 0.95 },
        { date: "2026-01-04", value: 1.05 },
      ],
      data_quality_flags: { cumulative_method: "simple" },
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.daily_returns.map((p: { date: string }) => p.date)).toEqual([
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
    ]);
    expect(body.daily_returns[0].value).toBeCloseTo(0.0, 10);
    expect(body.daily_returns[1].value).toBeCloseTo(0.05, 10);
    expect(body.daily_returns[2].value).toBeCloseTo(-0.1, 10);
    expect(body.daily_returns[3].value).toBeCloseTo(0.1, 10);
    // The raw flags blob never ships.
    expect(JSON.stringify(body)).not.toContain("cumulative_method");
  });

  it("R13 — SC3: a wealth index starting at exactly 1.0 is NEVER forwarded raw (no +100% day one)", async () => {
    // The failure mode this pins: forwarding the cumprod curve as if it were a
    // return series makes day one read as +100% (value 1.0 = "the strategy
    // doubled today") and inflates every downstream metric. The economic
    // invariant — a wealth curve hovering near 1.0 is a series of SMALL daily
    // returns — is what the assertion encodes, not the helper's own formula.
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: WEALTH_INDEX,
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    // Day one is a return, not a wealth level: nowhere near +100%.
    expect(body.daily_returns[0].value).not.toBeCloseTo(1.0, 2);
    expect(Math.abs(body.daily_returns[0].value)).toBeLessThan(0.5);
    // Raw forwarding would emit the levels 1.0, 1.05, 0.945, 1.0395; the served values
    // are the hand-computed returns 0.0, +0.05, −0.10, +0.10 instead (1.0 / 1 − 1,
    // 1.05 / 1.0 − 1, 0.945 / 1.05 − 1, 1.0395 / 0.945 − 1). The length is N since
    // G3-1 (a), so the length no longer tells a return from a level; the values do.
    const served = (body.daily_returns as Array<{ value: number }>).map((p) => p.value);
    [0.0, 0.05, -0.1, 0.1].forEach((want, i) => expect(served[i]).toBeCloseTo(want, 10));
    // And no emitted point is a wealth LEVEL (every |r| stays sub-100%).
    for (const p of body.daily_returns as Array<{ value: number }>) {
      expect(Math.abs(p.value)).toBeLessThan(1.0);
    }
  });

  it("R14 — the analytics select carries returns_series + computation_status (SC-1 mutation target)", async () => {
    const { GET } = await import("./route");
    await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    // Dropping either column from the select is the SC-1(route) / series_state
    // mutation — this assertion is what goes red.
    expect(STATE.observedFilters.analyticsSelect).toContain("returns_series");
    expect(STATE.observedFilters.analyticsSelect).toContain("computation_status");
    // The pre-147 columns stay (no accidental narrowing).
    expect(STATE.observedFilters.analyticsSelect).toContain("daily_returns");
    expect(STATE.observedFilters.analyticsSelect).toContain("data_quality_flags");
  });

  it("R15 — empty series + a LIVE job (pending/computing) → series_state 'computing'", async () => {
    for (const status of ["pending", "computing"]) {
      STATE.analyticsRow = {
        daily_returns: null,
        returns_series: null,
        computation_status: status,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.daily_returns).toEqual([]);
      expect(body.series_state).toBe("computing");
    }
  });

  it("R16 — empty series + a TERMINAL status → series_state 'empty' (absence is not an error)", async () => {
    for (const status of ["complete", "complete_with_warnings", "failed"]) {
      STATE.analyticsRow = {
        daily_returns: null,
        returns_series: null,
        computation_status: status,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      // A finished job with nothing to show is a 200 with an honest empty
      // series — never a 4xx/5xx envelope (UI-SPEC §3: 'failed' renders a muted
      // "No data", not a red error).
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.daily_returns).toEqual([]);
      expect(body.series_state).toBe("empty");
    }
  });

  it("R17 — P5: a MISSING analytics row is age-bounded — young → 'computing', 17h old → 'empty'", async () => {
    // No trigger creates a strategy_analytics row on strategy INSERT, and no
    // cron backstops a MISSING row, so an un-enqueued strategy would otherwise
    // spin "Syncing" forever — the permanent-spinner class Phase 142 killed.
    const hoursAgo = (h: number) =>
      new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

    STATE.analyticsRow = null;
    STATE.strategyCreatedAt = hoursAgo(1);
    const { GET } = await import("./route");
    let res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    let body = await res.json();
    expect(body.daily_returns).toEqual([]);
    expect(body.series_state).toBe("computing");
    // The age came from a SEPARATE read — the phase-84-pinned probe select is
    // untouched (asserted byte-for-byte by R8/R4c and phase-84 itself).
    expect(STATE.observedFilters.strategiesCreatedAtSelect).toContain("created_at");
    expect(STATE.observedFilters.strategiesSelect).toBe("id, asset_class");

    // Past the 16h window the honest answer is absence, not a spinner.
    STATE.strategyCreatedAt = hoursAgo(17);
    res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    body = await res.json();
    expect(body.series_state).toBe("empty");

    // Unknown age (no row / unparseable / failed read) degrades to 'empty' —
    // never an unbounded spinner.
    STATE.strategyCreatedAt = undefined;
    res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    body = await res.json();
    expect(body.series_state).toBe("empty");

    STATE.strategyCreatedAt = hoursAgo(1);
    STATE.strategyCreatedAtError = { code: "PGRST301", message: "age read down" };
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    body = await res.json();
    expect(res.status).toBe(200);
    expect(body.series_state).toBe("empty");
    consoleSpy.mockRestore();
  });

  it("R18 — a populated daily_returns still wins over returns_series (resolver direct-first contract)", async () => {
    // The CSV-ingest path is byte-unchanged: when the cheap column is present it
    // is used as-is and the equity curve is never derived from.
    const csvSeries = [
      { date: "2026-01-02", value: 0.001 },
      { date: "2026-01-03", value: -0.002 },
    ];
    STATE.analyticsRow = {
      daily_returns: csvSeries,
      returns_series: WEALTH_INDEX,
      computation_status: "complete",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    expect(body.daily_returns).toEqual(csvSeries);
    expect(body.series_state).toBe("available");
    // The lazy age read never fires on the happy path (zero added cost).
    expect(STATE.observedFilters.strategiesCreatedAtSelect).toBeNull();
  });

  /**
   * STALE-01 — a NON-EMPTY series belonging to a run that did not finish.
   *
   * R15/R16 above pin what the route says about a series that is ALREADY empty.
   * They could never catch this: `computation_status` was read only inside the
   * `daily_returns.length === 0` branch, so the discriminator ran on every case
   * EXCEPT the one that needed it. A `failed` row keeps the PREVIOUS run's
   * `daily_returns` / `returns_series` untouched — the analytics writer stamps
   * the status and the error, not the data — so the series arrived full, the
   * length gate was false, and the route answered `series_state: "available"`:
   * a positive claim that this is the strategy's current track, contradicted by
   * the status column sitting in the same row.
   *
   * Re-LABELLING would not have been enough. The consumer is arithmetic — the
   * ScenarioComposer BLENDS this array into a portfolio projection — so a
   * "computing"/"empty" label beside a usable array is ignored by the maths and
   * the dead track still moves the blend. The series itself has to be withheld,
   * which routes the row into the SAME shared `deriveEmptySeriesState` ladder
   * and the chips the composer already renders.
   *
   * The `complete` control below carries the IDENTICAL series and asserts it
   * flows, so neither direction can pass on an unusable fixture.
   */
  it("R19 — STALE-01: a NON-EMPTY series on a `failed` row is withheld, not served as 'available'", async () => {
    const series = [
      { date: "2026-01-02", value: 0.021 },
      { date: "2026-01-03", value: -0.014 },
      { date: "2026-01-04", value: 0.033 },
    ];
    STATE.analyticsRow = {
      daily_returns: series,
      returns_series: null,
      computation_status: "failed",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.daily_returns).toEqual([]);
    // `failed` is terminal absence, deliberately NOT an error envelope and NOT
    // a red state (UI-SPEC §3) — the composer renders its muted "no series".
    expect(body.series_state).toBe("empty");
  });

  it("R19b — STALE-01: a live `computing` run withholds its series and says so", async () => {
    STATE.analyticsRow = {
      daily_returns: [
        { date: "2026-01-02", value: 0.021 },
        { date: "2026-01-03", value: -0.014 },
        { date: "2026-01-04", value: 0.033 },
      ],
      returns_series: null,
      computation_status: "computing",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    expect(body.daily_returns).toEqual([]);
    expect(body.series_state).toBe("computing");
  });

  it("R19c — STALE-01: the derived `returns_series` path is gated too, not just the direct column", async () => {
    // A service-computed strategy leaves `daily_returns` NULL and writes the
    // cumprod wealth index. Gating only the direct column would leave the
    // fallback arm serving a dead track — the SAME defect one branch over.
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: WEALTH_INDEX_STALE,
      computation_status: "failed",
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    expect(body.daily_returns).toEqual([]);
    expect(body.series_state).toBe("empty");
  });

  it("R19d — CONTROL: the identical series on a `complete` row still flows as 'available'", async () => {
    const series = [
      { date: "2026-01-02", value: 0.021 },
      { date: "2026-01-03", value: -0.014 },
      { date: "2026-01-04", value: 0.033 },
    ];
    for (const status of ["complete", "complete_with_warnings"]) {
      STATE.analyticsRow = {
        daily_returns: series,
        returns_series: null,
        computation_status: status,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      const body = await res.json();
      // Non-empty here is what proves R19/R19b/R19c are not vacuous.
      expect(body.daily_returns, `status ${status} lost its series`).toEqual(series);
      expect(body.series_state).toBe("available");
    }
  });

  /**
   * HONEST-05 (Phase 162) — the route now CO-SERVES the headline scalars
   * (`cagr` / `sharpe`) from the same analytics row, so a drawer-added leg can
   * render the metric pair a book row already shows.
   *
   * This is a new door into the surface STALE-01 part 2 just closed. R19–R19d
   * above pin that the SERIES of an unfinished run is withheld; they say
   * nothing about scalars, so without R-B a `failed` row's best-in-class
   * leftover CAGR would ship on a 200 body and render as a live KPI — the exact
   * class the 11-surface hotfix removed. R-B carries the corpse in the fixture
   * and pins both scalars null; R-A is its non-vacuity control (identical
   * values, terminal-success status, both flow).
   */
  it("R-A — HONEST-05: a terminal-success row co-serves its cagr + sharpe", async () => {
    for (const status of ["complete", "complete_with_warnings"]) {
      STATE.analyticsRow = {
        daily_returns: [
          { date: "2026-01-02", value: 0.021 },
          { date: "2026-01-03", value: -0.014 },
        ],
        computation_status: status,
        cagr: 0.1842,
        sharpe: 1.63,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.cagr, `status ${status} lost its cagr`).toBe(0.1842);
      expect(body.sharpe, `status ${status} lost its sharpe`).toBe(1.63);
      // The scalars are read from the SAME projection as the series — proving
      // the widening is real and not a second query.
      expect(STATE.observedFilters.analyticsSelect).toContain("cagr");
      expect(STATE.observedFilters.analyticsSelect).toContain("sharpe");
    }
  });

  it("R-B — HONEST-05/STALE-01: a `failed` row's leftover scalars are WITHHELD (null), never served", async () => {
    // The corpse is deliberately flattering: a run that did not finish still
    // holds the previous run's best-in-class numbers, because the analytics
    // writer stamps the status and the error, not the data. Serving these is
    // the dead-KPI defect, and it looks like success on screen.
    for (const status of ["failed", "failed_final", "computing", "pending"]) {
      STATE.analyticsRow = {
        daily_returns: [
          { date: "2026-01-02", value: 0.021 },
          { date: "2026-01-03", value: -0.014 },
        ],
        computation_status: status,
        cagr: 0.9412,
        sharpe: 3.87,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.cagr, `status ${status} leaked a dead cagr`).toBeNull();
      expect(body.sharpe, `status ${status} leaked a dead sharpe`).toBeNull();
      // Withheld means ABSENT, never zeroed — a 0 would render as a real
      // metric (0.0% CAGR / 0.00 Sharpe) rather than an em-dash.
      expect(body.cagr).not.toBe(0);
      expect(body.sharpe).not.toBe(0);
    }
  });

  it("R-C — HONEST-05: the widening is additive — the existing consumer contract is unchanged", async () => {
    const series = [
      { date: "2026-01-02", value: 0.021 },
      { date: "2026-01-03", value: -0.014 },
    ];
    STATE.publishedAssetClass = "crypto";
    STATE.publishedTrustTier = "api_verified";
    STATE.analyticsRow = {
      daily_returns: series,
      computation_status: "complete",
      data_quality_flags: { composite: true },
      cagr: 0.1842,
      sharpe: 1.63,
    };
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    const body = await res.json();
    // Every pre-existing field keeps its pre-existing value under the widening.
    expect(body.daily_returns).toEqual(series);
    expect(body.series_state).toBe("available");
    expect(body.asset_class).toBe("crypto");
    expect(body.trust_tier).toBe("api_verified");
    expect(body.is_composite).toBe(true);
    // ...and the body gained EXACTLY the two new keys, nothing else (a raw
    // data_quality_flags / computation_status passthrough would show up here).
    // 164.6.6.2 plan 09 added `returns_unit` and `daily_returns_usd` (null for a
    // USD strategy) to the list; SFH-1 added the boolean `native_unpriced`.
    // 194.1 plan 09 added the three record scalars `figure_*`; R2 WR-01 added `figure_unreadable`.
    // 237 FACT-02 added the boolean `analytics_updating`; Phase 252 added `figure_withheld_by`. Nothing else.
    expect(Object.keys(body).sort()).toEqual([
      "analytics_updating",
      "asset_class",
      "cagr",
      "daily_returns",
      "daily_returns_usd",
      "figure_crypto",
      "figure_observations",
      "figure_span_days",
      "figure_unreadable",
      "figure_withheld_by",
      "is_composite",
      "native_unpriced",
      "returns_unit",
      "series_state",
      "sharpe",
      "tiny_base_days",
      "trust_tier",
    ]);
  });

  it("R-188 — round 1 MEDIUM-4: tiny_base_days is the strictly parsed list; a malformed one is [] and the raw flags never ship", async () => {
    const series = [{ date: "2026-01-02", value: 0.021 }];
    STATE.analyticsRow = {
      daily_returns: series,
      computation_status: "complete",
      data_quality_flags: { tiny_base_days: ["2026-03-04", "2026-03-03", "2026-03-04"] },
    };
    const { GET } = await import("./route");
    const named = await (await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID))).json();
    expect(named.tiny_base_days).toEqual(["2026-03-03", "2026-03-04"]);
    expect(JSON.stringify(named)).not.toContain("data_quality_flags");

    for (const flags of [{ tiny_base_days: ["2026-03-03", "nope"] }, { tiny_base_days: "2026-03-03" }, {}, null]) {
      STATE.analyticsRow = {
        daily_returns: series,
        computation_status: "complete",
        data_quality_flags: flags,
      };
      const body = await (await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID))).json();
      expect(body.tiny_base_days).toEqual([]);
    }
  });

  it("R-188 — round 2 SFH-2: a rejected tiny_base_days list is warned and reported by strategy id (throttled), never by value; null, [] and a good list are silent", async () => {
    const series = [{ date: "2026-01-02", value: 0.021 }];
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    captureSpy.mockClear();
    throttleMock.mockClear();
    const { GET } = await import("./route");
    const run = async (flags: unknown) => {
      STATE.analyticsRow = { daily_returns: series, computation_status: "complete", data_quality_flags: flags };
      await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    };

    for (const silent of [{ tiny_base_days: ["2026-03-03"] }, { tiny_base_days: [] }, { tiny_base_days: null }, {}, null]) {
      await run(silent);
    }
    expect(captureSpy).not.toHaveBeenCalled();

    await run({ tiny_base_days: ["2026-03-03", "nope-value"] });
    expect(throttleMock).toHaveBeenCalledWith(PUBLISHED_ID, expect.any(String));
    expect(captureSpy).toHaveBeenCalledTimes(1);
    const [, opts] = captureSpy.mock.calls[0]!;
    expect(opts.tags).toMatchObject({ reason: "tiny_base_days_malformed", strategy_id: PUBLISHED_ID });
    expect(JSON.stringify(captureSpy.mock.calls[0])).not.toContain("nope-value");
    expect(warnSpy.mock.calls.flat().join(" ")).not.toContain("nope-value");

    captureSpy.mockClear();
    throttleMock.mockReturnValueOnce(false);
    await run({ tiny_base_days: "2026-03-03" });
    expect(captureSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("R-D — HONEST-05: a rankable row with unset/non-finite scalar columns → null, never 0", async () => {
    // A stale build predating the widened select, a genuinely unset column, or
    // a NaN that reached the DB. All three are absence, and absence is an
    // em-dash downstream — synthesising 0 would be an invented metric.
    for (const value of [undefined, null, "1.5", Number.NaN, Number.POSITIVE_INFINITY]) {
      STATE.analyticsRow = {
        daily_returns: [{ date: "2026-01-02", value: 0.021 }],
        computation_status: "complete",
        cagr: value,
        sharpe: value,
      };
      const { GET } = await import("./route");
      const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
      const body = await res.json();
      expect(body.cagr, `cagr for ${String(value)}`).toBeNull();
      expect(body.sharpe, `sharpe for ${String(value)}`).toBeNull();
    }
  });
});

/** The cumprod wealth index used by R19c — a real, differenceable curve. */
const WEALTH_INDEX_STALE = {
  "2026-01-02": 1.0,
  "2026-01-03": 1.021,
  "2026-01-04": 1.0067,
};

// ---------------------------------------------------------------------------
// Phase 164.6.6.2 plan 09 (D-18, D-22, D-23) — the unit and the USD series of a
// lazily-added leg.
//
// WHY: the composer blends the series this route serves. A BTC account's own
// returns are in BTC, so blending them raw drops the BTC price leg. The route
// converts server-side, through the ONE conversion, on the same DB-only price
// window the Python twin reads. Expected values are hand-computed literals:
//   NAV 1.0 -> 1.1 in BTC, closes 60000 -> 66000: (1.1 * 66000) / (1.0 * 60000) - 1 = 0.21
// ---------------------------------------------------------------------------
describe("GET /api/strategies/[id]/returns — 164.6.6.2 native-unit legs", () => {
  const BTC_DAILY = [
    { date: "2026-01-01", value: 0.03 },
    { date: "2026-01-02", value: 0.1 },
  ];
  const CLOSES = {
    prices: [
      { date: "2026-01-01", close: 60000 },
      { date: "2026-01-02", close: 66000 },
    ],
    dropped: [] as string[],
    through: "2026-01-02",
  };

  async function call() {
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    return res.json();
  }

  it("a BTC strategy: returns_unit BTC, daily_returns unchanged, daily_returns_usd the 0.21 series", async () => {
    btcClosesMock.mockResolvedValue(CLOSES);
    STATE.analyticsRow = {
      daily_returns: BTC_DAILY,
      computation_status: "complete",
      data_quality_flags: { native_unit: "BTC" },
    };
    const body = await call();
    expect(body.returns_unit).toBe("BTC");
    expect(body.daily_returns).toEqual(BTC_DAILY);
    expect(body.daily_returns_usd).toHaveLength(1);
    expect(body.daily_returns_usd[0].date).toBe("2026-01-02");
    expect(body.daily_returns_usd[0].value).toBeCloseTo(0.21, 12);
  });

  it("WR-02: a native curve with an absent day prices the day after it over its OWN day (+10%, not +340%)", async () => {
    // Curve 1.0, 1.1, null, 1.2, 1.32 on 03-02..03-06; BTC closes 100, 100, 200,
    // 400, 400. 03-06's native return is 1.32 / 1.2 - 1 = 0.1 on a flat BTC day, so
    // USD is (1 + 0.1) * (400 / 400) - 1 = 0.1; priced across the gap it was 3.4.
    btcClosesMock.mockResolvedValue({
      prices: [
        { date: "2026-03-02", close: 100 },
        { date: "2026-03-03", close: 100 },
        { date: "2026-03-04", close: 200 },
        { date: "2026-03-05", close: 400 },
        { date: "2026-03-06", close: 400 },
      ],
      dropped: [] as string[],
      through: "2026-03-06",
    });
    STATE.analyticsRow = {
      daily_returns: null,
      returns_series: [
        { date: "2026-03-02", value: 1.0 },
        { date: "2026-03-03", value: 1.1 },
        { date: "2026-03-04", value: null },
        { date: "2026-03-05", value: 1.2 },
        { date: "2026-03-06", value: 1.32 },
      ],
      computation_status: "complete",
      data_quality_flags: { native_unit: "BTC" },
    };
    const body = await call();
    // G3-1 (a): day 0 (03-02, 1.0 / 1 - 1 = 0.0) is the converter's interval anchor and
    // is not priced, so 03-03 now is, over [03-02, 03-03] on closes 100 -> 100:
    // (1 + 0.1) * (100 / 100) - 1 = 0.1.
    expect(body.daily_returns_usd).toHaveLength(2);
    expect(body.daily_returns_usd[0].date).toBe("2026-03-03");
    expect(body.daily_returns_usd[0].value).toBeCloseTo(0.1, 12);
    expect(body.daily_returns_usd[1].date).toBe("2026-03-06");
    expect(body.daily_returns_usd[1].value).toBeCloseTo(0.1, 12);
    // The shipped native series carries no placeholder: absent days are deleted.
    expect(body.daily_returns.map((p: { date: string }) => p.date)).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-06",
    ]);
    expect(body.native_unpriced).toBe(false);
  });

  it("parity: daily_returns_usd is exactly convertNativeReturnsToUsd on the same inputs", async () => {
    const { convertNativeReturnsToUsd } = await import("@/lib/factsheet/native-to-usd");
    btcClosesMock.mockResolvedValue(CLOSES);
    STATE.analyticsRow = {
      daily_returns: BTC_DAILY,
      computation_status: "complete",
      data_quality_flags: { native_unit: "BTC" },
    };
    const body = await call();
    expect(body.daily_returns_usd).toEqual(convertNativeReturnsToUsd(BTC_DAILY, "BTC", CLOSES));
  });

  it("a USD strategy: daily_returns_usd null, returns_unit null, and no closes are read", async () => {
    STATE.analyticsRow = {
      daily_returns: BTC_DAILY,
      computation_status: "complete",
      data_quality_flags: { composite: false },
    };
    const body = await call();
    expect(body.returns_unit).toBeNull();
    expect(body.daily_returns_usd).toBeNull();
    expect(body.daily_returns).toEqual(BTC_DAILY);
    expect(btcClosesMock).not.toHaveBeenCalled();
  });

  it("a failed closes read: daily_returns_usd is [] (native but unpriced), never null", async () => {
    btcClosesMock.mockResolvedValue(null);
    STATE.analyticsRow = {
      daily_returns: BTC_DAILY,
      computation_status: "complete",
      data_quality_flags: { native_unit: "BTC" },
    };
    const body = await call();
    expect(body.returns_unit).toBe("BTC");
    expect(body.daily_returns_usd).toEqual([]);
    expect(body.daily_returns).toEqual(BTC_DAILY);
  });

  // SFH-1 (164.6.6.2 review): `daily_returns_usd: []` is ALSO what a native leg
  // with no series sends, so the composer cannot tell "left out of the blend
  // because no BTC price exists" from "nothing to blend yet". The server says it.
  describe("native_unpriced: a native leg the BTC price source could not price", () => {
    it("true when the closes read is null (no price source)", async () => {
      btcClosesMock.mockResolvedValue(null);
      STATE.analyticsRow = {
        daily_returns: BTC_DAILY,
        computation_status: "complete",
        data_quality_flags: { native_unit: "BTC" },
      };
      const body = await call();
      expect(body.native_unpriced).toBe(true);
      expect(body.daily_returns_usd).toEqual([]);
    });

    it("true when stored closes cover none of the series' days", async () => {
      btcClosesMock.mockResolvedValue({
        prices: [
          { date: "2020-01-01", close: 1 },
          { date: "2020-01-02", close: 2 },
        ],
        dropped: [],
        through: "2020-01-02",
      });
      STATE.analyticsRow = {
        daily_returns: BTC_DAILY,
        computation_status: "complete",
        data_quality_flags: { native_unit: "BTC" },
      };
      const body = await call();
      expect(body.native_unpriced).toBe(true);
    });

    it("false for a priced native leg", async () => {
      btcClosesMock.mockResolvedValue(CLOSES);
      STATE.analyticsRow = {
        daily_returns: BTC_DAILY,
        computation_status: "complete",
        data_quality_flags: { native_unit: "BTC" },
      };
      const body = await call();
      expect(body.native_unpriced).toBe(false);
      expect(body.daily_returns_usd).toHaveLength(1);
    });

    it("false for a USD leg (and no closes are read)", async () => {
      STATE.analyticsRow = {
        daily_returns: BTC_DAILY,
        computation_status: "complete",
        data_quality_flags: { composite: false },
      };
      const body = await call();
      expect(body.native_unpriced).toBe(false);
      expect(btcClosesMock).not.toHaveBeenCalled();
    });

    it("false for a native leg with no series yet (that is series_state's claim, not a price outage)", async () => {
      STATE.analyticsRow = {
        daily_returns: [],
        computation_status: "complete",
        data_quality_flags: { native_unit: "BTC" },
      };
      const body = await call();
      expect(body.native_unpriced).toBe(false);
      expect(body.daily_returns_usd).toEqual([]);
    });
  });

  it("native_unit is strictly coerced: lowercase, absent, or a non-string reads as USD", async () => {
    for (const flags of [{ native_unit: "btc" }, {}, { native_unit: 5 }, null]) {
      STATE.analyticsRow = {
        daily_returns: BTC_DAILY,
        computation_status: "complete",
        data_quality_flags: flags,
      };
      const body = await call();
      expect(body.returns_unit, JSON.stringify(flags)).toBeNull();
      expect(body.daily_returns_usd, JSON.stringify(flags)).toBeNull();
    }
    expect(btcClosesMock).not.toHaveBeenCalled();
  });

  it("the raw flags blob never ships on a native strategy", async () => {
    btcClosesMock.mockResolvedValue(CLOSES);
    STATE.analyticsRow = {
      daily_returns: BTC_DAILY,
      computation_status: "complete",
      data_quality_flags: { native_unit: "BTC", degraded_members: ["okx:BTC"] },
    };
    const body = await call();
    expect(JSON.stringify(body)).not.toContain("data_quality_flags");
    expect(JSON.stringify(body)).not.toContain("degraded_members");
    expect(JSON.stringify(body)).not.toContain("native_unit");
  });
});

// ---------------------------------------------------------------------------
// 194.1 plan 09 (B8, D-15) — the three record scalars of a lazily-added leg.
//
// WHY: the composer's detail row judges a drawer-added strategy's CAGR and Sharpe on THAT
// strategy's own total record, and the book-only payload has no record for it. The route serves
// the same three names the book payload carries, under the same rankable decision that withholds
// `cagr` / `sharpe`. Expected values are hand-counted: 2026-01-01 to 2026-02-09 is 31 + 9 = 40
// covered days; 2026-01-01 to 2026-01-30 is 30 covered days.
// ---------------------------------------------------------------------------
describe("GET /api/strategies/[id]/returns — 194.1 record scalars (B8)", () => {
  async function call() {
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    return res.json();
  }

  const SERIES = [{ date: "2026-01-02", value: 0.021 }];

  it("a rankable crypto row covering 40 days serves span 40, the stored count and crypto true, with cagr and sharpe unchanged", async () => {
    STATE.publishedAssetClass = "crypto";
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2026-01-01",
      series_end: "2026-02-09",
      record_observations: 38,
    };
    const body = await call();
    expect(body.figure_span_days).toBe(40);
    expect(body.figure_observations).toBe(38);
    expect(body.figure_crypto).toBe(true);
    expect(body.cagr).toBe(0.5);
    expect(body.sharpe).toBe(2.1);
    expect(STATE.observedFilters.analyticsSelect).toContain("series_start:returns_series->0->>date");
  });

  it("a rankable row with no stored count serves a null count; a traditional class reads crypto false", async () => {
    STATE.publishedAssetClass = "traditional";
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      series_start: "2026-01-01",
      series_end: "2026-02-09",
    };
    const body = await call();
    expect(body.figure_span_days).toBe(40);
    expect(body.figure_observations).toBeNull();
    expect(body.figure_crypto).toBe(false);
  });

  it("a NON-rankable (failed) row serves nulls and crypto false, however long its leftover record", async () => {
    STATE.publishedAssetClass = "crypto";
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "failed",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2024-01-01",
      series_end: "2026-02-09",
      record_observations: 800,
    };
    const body = await call();
    expect(body.cagr).toBeNull();
    expect(body.sharpe).toBeNull();
    expect(body.figure_span_days).toBeNull();
    expect(body.figure_observations).toBeNull();
    expect(body.figure_crypto).toBe(false);
  });

  it("never forwards the series, the flags blob or the metrics blob", async () => {
    STATE.analyticsRow = {
      daily_returns: SERIES,
      returns_series: { "2026-01-01": 1, "2026-01-02": 1.02 },
      computation_status: "complete",
      data_quality_flags: { headline_since: "2026-01-05", degraded_members: ["okx:BTC"] },
      series_start: "2026-01-01",
      series_end: "2026-02-09",
    };
    const body = await call();
    expect(Object.keys(body)).not.toContain("returns_series");
    expect(Object.keys(body)).not.toContain("data_quality_flags");
    expect(Object.keys(body)).not.toContain("metrics_json");
    expect(JSON.stringify(body)).not.toContain("degraded_members");
    expect(JSON.stringify(body)).not.toContain("headline_since");
  });

  // R2 WR-01: a null span reads as UNKNOWN at the consumer (the stored figure shows), and a null
  // pair reads as "no computed metrics". So an unreadable record on a rankable run serves the
  // stored values AND `figure_unreadable: true`, and the consumer's gate withholds them.
  it("an unreadable series_end on a rankable run serves cagr and sharpe with figure_unreadable true", async () => {
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2024-01-01",
      series_end: "not-a-date",
      record_observations: 800,
    };
    const body = await call();
    expect(body.cagr).toBe(0.5);
    expect(body.sharpe).toBe(2.1);
    expect(body.figure_unreadable).toBe(true);
    expect(body.figure_span_days).toBeNull();
  });

  it("an unreadable headline_since over an otherwise long valid series serves cagr and sharpe with figure_unreadable true", async () => {
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2024-01-01",
      series_end: "2026-02-09",
      headline_since: "garbage",
      record_observations: 800,
    };
    const body = await call();
    expect(body.cagr).toBe(0.5);
    expect(body.sharpe).toBe(2.1);
    expect(body.figure_unreadable).toBe(true);
  });

  it("a readable record, and a non-rankable run with an unreadable one, serve figure_unreadable false", async () => {
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2026-01-01",
      series_end: "2026-02-09",
    };
    expect((await call()).figure_unreadable).toBe(false);
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "failed",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2026-01-01",
      series_end: "not-a-date",
    };
    const dead = await call();
    expect(dead.figure_unreadable).toBe(false);
    expect(dead.cagr).toBeNull();
    expect(dead.sharpe).toBeNull();
  });

  it("reports an unreadable record once at the producer, and a readable or non-rankable one never", async () => {
    captureSpy.mockClear();
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      series_start: "2026-01-01",
      series_end: "not-a-date",
    };
    const body = await call();
    expect(body.figure_span_days).toBeNull();
    expect(captureSpy).toHaveBeenCalledTimes(1);
    const [, opts] = captureSpy.mock.calls[0]!;
    expect(opts.tags).toMatchObject({
      route: "api/strategies/returns",
      reason: "figure-record-unreadable",
      strategy_id: PUBLISHED_ID,
    });

    captureSpy.mockClear();
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "failed",
      series_start: "2026-01-01",
      series_end: "not-a-date",
    };
    await call();
    STATE.analyticsRow = {
      daily_returns: SERIES,
      computation_status: "complete",
      series_start: "2026-01-01",
      series_end: "2026-02-09",
    };
    await call();
    expect(captureSpy).not.toHaveBeenCalled();
  });

  // Phase 252 plan 03: an options book's stored figures are measured on the cash wallet, which
  // leaves out open option positions. The values still reach the consumer (the series is shown);
  // the field tells its figure gate to withhold the annualized pair, and ONLY for a rankable run
  // whose EFFECTIVE flags carry the reason (strict equality, through the plan 252-01 predicate).
  describe("252 figure_withheld_by (the options-book marker)", () => {
    const OPTIONS_ROW = {
      daily_returns: SERIES,
      computation_status: "complete",
      cagr: 0.5,
      sharpe: 2.1,
      series_start: "2024-01-01",
      series_end: "2026-02-09",
      record_observations: 800,
    };

    it("a rankable row whose effective flags carry the options reason answers options_cash_wallet and still serves the values", async () => {
      STATE.analyticsRow = {
        ...OPTIONS_ROW,
        data_quality_flags: { cumulative_method: "simple", mtm_gated_reason: "unsmoothed_options_book" },
      };
      const body = await call();
      expect(body.figure_withheld_by).toBe("options_cash_wallet");
      expect(body.cagr).toBe(0.5);
      expect(body.sharpe).toBe(2.1);
    });

    it("the same row without the reason, with another reason, or with a case variant answers null", async () => {
      for (const flags of [
        { cumulative_method: "simple" },
        { cumulative_method: "simple", mtm_gated_reason: "mtm_basis_unavailable_for_venue" },
        { cumulative_method: "simple", mtm_gated_reason: "Unsmoothed_Options_Book" },
      ]) {
        STATE.analyticsRow = { ...OPTIONS_ROW, data_quality_flags: flags };
        expect((await call()).figure_withheld_by).toBeNull();
      }
    });

    it("a non-rankable row carrying the reason answers null (the same rankable conjunction as figure_unreadable)", async () => {
      STATE.analyticsRow = {
        ...OPTIONS_ROW,
        computation_status: "failed",
        data_quality_flags: { cumulative_method: "simple", mtm_gated_reason: "unsmoothed_options_book" },
      };
      expect((await call()).figure_withheld_by).toBeNull();
    });

    it("the field is on a body with no analytics row at all, as null", async () => {
      STATE.analyticsRow = null;
      expect((await call()).figure_withheld_by).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// Phase 237 (FACTSHEETHONEST) FACT-02, surface S6 — a held re-run stays
// published on the returns API.
//
// A `pending` / `computing` row over a stored success result carries the LAST
// success's numbers while a re-run is in flight. The factsheet keeps them on
// screen (Phase 190 plan 03); this route used to answer the empty series for the
// same row, so a composer leg vanished for the duration of every re-run. The
// verdict is `analyticsHold` (one function, never a status ladder of the
// route's own), and the state travels as the `analytics_updating` field, never
// as a line of text.
// ---------------------------------------------------------------------------
describe("GET /api/strategies/[id]/returns — 237 FACT-02 held re-run", () => {
  const HELD_COMPUTED_AT = "2026-11-20T10:00:00.000Z";
  const HELD_SERIES = [
    { date: "2026-11-01", value: 0.01 },
    { date: "2026-11-02", value: -0.004 },
  ];

  /** A row that stores a success result: a series, a finite headline and a success marker. */
  function storedRow(over: Record<string, unknown> = {}) {
    return {
      daily_returns: HELD_SERIES,
      cumulative_return: 0.0059,
      computed_at: HELD_COMPUTED_AT,
      data_quality_flags: { cumulative_method: "geometric" },
      cagr: 0.18,
      sharpe: 1.6,
      series_start: "2026-11-01",
      series_end: "2026-11-02",
      record_observations: 2,
      ...over,
    };
  }

  async function call() {
    const { GET } = await import("./route");
    const res = await GET(makeRequest(PUBLISHED_ID), ctx(PUBLISHED_ID));
    expect(res.status).toBe(200);
    return res.json();
  }

  it.each(["pending", "computing"])(
    "H1 — a %s row over a stored success serves the stored series and scalars with analytics_updating true",
    async (computation_status) => {
      STATE.analyticsRow = storedRow({ computation_status });
      const body = await call();
      expect(body.analytics_updating).toBe(true);
      expect(body.daily_returns).toEqual(HELD_SERIES);
      expect(body.cagr).toBe(0.18);
      expect(body.sharpe).toBe(1.6);
      expect(body.series_state).toBe("available");
      expect(body.figure_observations).toBe(2);
    },
  );

  it("H2 — a terminal-success row answers analytics_updating false, and the field is a boolean on every 200 body", async () => {
    for (const row of [
      storedRow({ computation_status: "complete" }),
      storedRow({ computation_status: "failed" }),
      { daily_returns: [] },
      null,
    ]) {
      STATE.analyticsRow = row as typeof STATE.analyticsRow;
      const body = await call();
      expect(typeof body.analytics_updating).toBe("boolean");
      expect(body.analytics_updating).toBe(false);
    }
  });

  it("H3 — a failed row, or a computing row WITHOUT stored evidence, still answers the empty series and updating false (control)", async () => {
    // failed: never admitted, whatever it stores (the STALE-01 corpse).
    STATE.analyticsRow = storedRow({ computation_status: "failed" });
    let body = await call();
    expect(body.daily_returns).toEqual([]);
    expect(body.cagr).toBeNull();
    expect(body.analytics_updating).toBe(false);

    // computing with a series but no success marker and no headline: not evidence.
    STATE.analyticsRow = {
      daily_returns: HELD_SERIES,
      computation_status: "computing",
      cagr: 0.9,
      sharpe: 3.1,
    };
    body = await call();
    expect(body.daily_returns).toEqual([]);
    expect(body.cagr).toBeNull();
    expect(body.sharpe).toBeNull();
    expect(body.series_state).toBe("computing");
    expect(body.analytics_updating).toBe(false);
  });

  it("H4 — the select names cumulative_return and computed_at, or the hold is dead code", async () => {
    await call();
    expect(STATE.observedFilters.analyticsSelect).toContain("cumulative_return");
    expect(STATE.observedFilters.analyticsSelect).toContain("computed_at");
  });

  it("H5 — the raw status and the flags blob never ship beside the new field", async () => {
    STATE.analyticsRow = storedRow({ computation_status: "computing" });
    const body = await call();
    expect(JSON.stringify(body)).not.toContain("computation_status");
    expect(JSON.stringify(body)).not.toContain("data_quality_flags");
    expect(JSON.stringify(body)).not.toContain("cumulative_method");
  });

  // ── Task 2: the factsheet's own refusals and the EFFECTIVE flags ──────────

  it("H6 — a held row inside the derive prestamp window serves the last success's unit, not the prestamp's (RESEARCH Pitfall 2)", async () => {
    // The derive hop replaced the live flags with a prestamp (no cumulative_method,
    // carrying last_success_snapshot). The snapshot is bound to the row's
    // computed_at and its flags say the last success was recorded in BTC. Read
    // from the live flags the unit would be null (USD) and the BTC series would be
    // blended as if it were dollars.
    btcClosesMock.mockResolvedValue({
      prices: [
        { date: "2026-11-01", close: 60000 },
        { date: "2026-11-02", close: 66000 },
      ],
      dropped: [] as string[],
      through: "2026-11-02",
    });
    STATE.analyticsRow = storedRow({
      computation_status: "computing",
      data_quality_flags: {
        last_success_snapshot: {
          computed_at: HELD_COMPUTED_AT,
          flags: { cumulative_method: "geometric", native_unit: "BTC" },
        },
      },
    });
    const body = await call();
    expect(body.analytics_updating).toBe(true);
    expect(body.returns_unit).toBe("BTC");
    expect(body.daily_returns).toEqual(HELD_SERIES);
    // The prestamp's own keys never ship.
    expect(JSON.stringify(body)).not.toContain("last_success_snapshot");
  });

  it("H7 — a computing COMPOSITE with stored evidence is withheld, as the factsheet withholds it", async () => {
    STATE.analyticsRow = storedRow({
      computation_status: "computing",
      data_quality_flags: { cumulative_method: "geometric", composite: true },
    });
    const body = await call();
    expect(body.daily_returns).toEqual([]);
    expect(body.cagr).toBeNull();
    expect(body.analytics_updating).toBe(false);
    expect(body.is_composite).toBe(true);
  });

  it("H8 — D-04: a terminal-success row with an unbound derive prestamp is withheld on the returns API, matching the factsheet", async () => {
    STATE.analyticsRow = storedRow({
      computation_status: "complete",
      data_quality_flags: { last_success_snapshot: null },
    });
    const body = await call();
    expect(body.daily_returns).toEqual([]);
    expect(body.cagr).toBeNull();
    expect(body.sharpe).toBeNull();
    expect(body.analytics_updating).toBe(false);
    // WR-02: withheld for the D-04 window, so the label says computing, never "No data".
    expect(body.series_state).toBe("computing");
  });

  it("H9 — a terminal-success row whose live flags carry cumulative_method keeps today's output, with analytics_updating false", async () => {
    STATE.analyticsRow = storedRow({
      computation_status: "complete",
      data_quality_flags: { cumulative_method: "geometric", native_unit: "BTC", tiny_base_days: ["2026-11-02"] },
    });
    btcClosesMock.mockResolvedValue(null);
    const body = await call();
    expect(body.daily_returns).toEqual(HELD_SERIES);
    expect(body.cagr).toBe(0.18);
    expect(body.returns_unit).toBe("BTC");
    expect(body.tiny_base_days).toEqual(["2026-11-02"]);
    expect(body.analytics_updating).toBe(false);
  });
});
