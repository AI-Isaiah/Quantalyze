/**
 * Vitest environment override — multipart routes (csv-validate) require the
 * node environment so undici's native FormData parser is used. jsdom's
 * Request.formData() does not parse NextRequest multipart bodies correctly.
 * Mirrors the override in src/__tests__/csv-validate-route.test.ts.
 */

// @vitest-environment node

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";

/**
 * Phase 19 / BACKBONE-10 — thin-adapter integration test.
 *
 * Locks the conversion contract for the 5 (+2 csv) entry routes:
 *
 *   - flag=on  → outbound fetch to ${ANALYTICS_SERVICE_URL}/process-key with
 *                Authorization: Bearer + X-Correlation-Id and the canonical
 *                `{flow_type, source, context}` body shape.
 *   - flag=off → existing legacy code path runs (no /process-key call).
 *
 * The factsheet/[id]/pdf route is intentionally NOT covered — it stays a
 * GET-only PDF reader per Open Question 2; route-inventory.md marks it out
 * of scope.
 */

const VALID_ORIGIN = { origin: "http://localhost:3000" };
const TEST_USER = { id: "00000000-0000-0000-0000-aaaaaaaaaaaa" };
const TEST_CORRELATION_ID = "11111111-2222-3333-4444-555555555555";
const TEST_STRATEGY_ID = "11111111-1111-1111-1111-111111111111";
const TEST_API_KEY_ID = "33333333-3333-3333-3333-333333333333";

// `server-only` throws under vitest+jsdom — same pattern as other route tests.
vi.mock("server-only", () => ({}));

// Default rate-limit + ownership state can be flipped per-test.
const rateLimitResult = { success: true as boolean, retryAfter: 0 };

vi.mock("@/lib/csrf", () => ({
  assertSameOrigin: () => null,
}));

vi.mock("@/lib/ratelimit", () => ({
  publicIpLimiter: null,
  userActionLimiter: null,
  keysSyncUserLimiter: null,
  csvValidateLimiter: null,
  csvFinalizeLimiter: null,
  checkLimit: async () => rateLimitResult,
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/audit", () => ({
  logAuditEvent: vi.fn(),
  logAuditEventAsUser: vi.fn(),
}));

vi.mock("@/lib/correlation-id", () => ({
  getCorrelationId: vi.fn().mockResolvedValue(TEST_CORRELATION_ID),
  CORRELATION_HEADER: "x-correlation-id",
}));

// Supabase server-side user client. Returns the test user + a
// strategies-with-api-keys join for finalize-wizard's force-refresh probe path.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: TEST_USER }, error: null }),
      // Phase 19.1: the unified csv-finalize path reads the session to forward
      // the user JWT (X-User-Access-Token) so analytics can call
      // finalize_csv_strategy as the user. Provide one so the handler clears
      // its 401 guard.
      getSession: async () => ({
        data: { session: { access_token: "test-user-jwt" } },
        error: null,
      }),
    },
    from: () => ({
      // #597 — finalize-wizard persists the asset-class choice via an
      // owner-scoped `.update({asset_class}).eq('id').eq('user_id')` before
      // dispatch. Non-blocking; stub a clean write so the chain resolves.
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      select: () => ({
        eq: () => ({
          // audit-2026-05-07 C-0119/H-0329 — finalize-wizard now applies
          // .eq('user_id', user.id) as belt-and-braces ownership defense
          // on top of RLS, so the strategies lookup chain is
          // .select().eq().eq().maybeSingle(). Other adapters still use
          // a single .eq() chain, so we keep maybeSingle/single on the
          // outer level too.
          eq: () => ({
            single: async () => ({
              data: { id: TEST_STRATEGY_ID, user_id: TEST_USER.id },
              error: null,
            }),
            maybeSingle: async () => ({
              data: { api_key_id: TEST_API_KEY_ID },
              error: null,
            }),
          }),
          maybeSingle: async () => ({
            data: { api_key_id: TEST_API_KEY_ID },
            error: null,
          }),
          single: async () => ({
            data: { id: TEST_STRATEGY_ID, user_id: TEST_USER.id },
            error: null,
          }),
          // CR-01: csv-finalize probes `csv_daily_returns` for rows OUTSIDE the
          // incoming payload's date range before persisting (the
          // cross-submission merge fence). "Nothing already stored" is the
          // first-submit state these adapter tests model. The fence's own
          // behaviour is guarded in
          // src/__tests__/csv-finalize-cross-submission-merge.test.ts.
          or: () => ({
            limit: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    }),
    rpc: async () => ({ data: TEST_STRATEGY_ID, error: null }),
  }),
}));

// Service-role admin client. The verify-strategy route uses it for the
// rate-limit count + UPDATE; in the unified path the count call still runs
// (rate limit precedes the flag check), so we stub it to a clean count.
//
// API-8 lookup support: the finalize-wizard / keys-sync unified branches
// resolve the actual exchange via `admin.from('api_keys').select('exchange')
// .eq('id', apiKeyId).single()` before delegating. The mock below also
// supports the verification_requests count chain via .eq().gte() and the
// strategy_verifications upsert chain via .upsert().
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          // Phase 305: finalize-wizard's draft read, .eq(id).eq(user_id).maybeSingle().
          eq: () => ({
            maybeSingle: async () => ({ data: { api_key_id: TEST_API_KEY_ID }, error: null }),
          }),
          gte: async () => ({ count: 0, error: null }),
          single: async () => ({ data: { exchange: "okx" }, error: null }),
          maybeSingle: async () => ({ data: { id: "anchor" }, error: null }),
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: { id: "anchor" }, error: null }),
            }),
          }),
        }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
      // 160-05 — the persist arm is the ONLY arm of keys/validate-and-encrypt
      // now that the legacy ciphertext arm is retired, so the API-2 lock case
      // below reaches a real write. Phase 243 (DBACC-02): that write is the
      // `insert_api_key` RPC (answered below), not this direct insert, which is
      // kept for the other routes this file drives.
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: "persisted-key-id" }, error: null }),
        }),
      }),
      upsert: async () => ({ error: null }),
    }),
    // Phase 243 (DBACC-02): the validate-and-encrypt persist arm writes the key row
    // through `insert_api_key`, which answers the new key's uuid. Every other rpc
    // keeps its null answer.
    rpc: async (name: string) =>
      name === "insert_api_key"
        ? { data: "persisted-key-id", error: null }
        : { data: null, error: null },
  }),
}));

// Analytics-client wrappers used by the legacy paths. They throw if invoked
// in a flag=on test (which would mean the thin adapter delegated incorrectly).
vi.mock("@/lib/analytics-client", () => ({
  verifyStrategy: vi.fn(),
  validateKey: vi.fn(),
  encryptKey: vi.fn(),
  fetchTrades: vi.fn(),
  computeAnalytics: vi.fn(),
  validateCsv: vi.fn(),
}));

// next/server `after()` capture for finalize-wizard.
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server",
  );
  return {
    ...actual,
    after: vi.fn(),
  };
});

// Outbound fetch mock — every unified-path case asserts on its arguments.
// Default response is the "newly queued" envelope shape (queued=true +
// verification_id) which matches the real Python /process-key contract
// for the common path; WIZARD_DUPLICATE-specific tests override the
// body to assert the duplicate branch.
//
// ⚠️ 140.3-02 / TS-12+TS-13: `ok: true` added. It is not decoration — PYAPI-10a
// puts it on EVERY /process-key success builder, and the consumers now read it
// as the success discriminator instead of sniffing `verification_id` /
// `strategy_id`. Without it this double contradicted the contract it claims two
// lines above to match, and an integration test that disagrees with the wire is
// worse than none.
let fetchCalls: Array<{ url: string; init: RequestInit }>;
const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
  fetchCalls.push({ url: String(url), init: init ?? {} });
  return new Response(
    JSON.stringify({ ok: true, verification_id: "v-thin-adapter", queued: true }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
});

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitResult.success = true;
  rateLimitResult.retryAfter = 0;
  fetchCalls = [];
  // stubGlobal, not `globalThis.fetch = …` — only a stub is undone by
  // `unstubGlobals: true` (vitest.config.ts). A direct assignment leaks this
  // mock to every later file in the worker.
  vi.stubGlobal("fetch", mockFetch as unknown as typeof globalThis.fetch);
  process.env.ANALYTICS_SERVICE_URL = "https://analytics.test";
  process.env.INTERNAL_API_TOKEN = "test-internal-token";
});

afterEach(() => {
  delete process.env.ANALYTICS_SERVICE_URL;
  delete process.env.INTERNAL_API_TOKEN;
});

function jsonReq(path: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...VALID_ORIGIN },
    body: JSON.stringify(body),
  });
}

function findProcessKeyCall() {
  return fetchCalls.find((c) => c.url.endsWith("/process-key"));
}

function parseFetchBody(call: { init: RequestInit } | undefined) {
  if (!call) return null;
  return JSON.parse(call.init.body as string) as Record<string, unknown>;
}

describe("thin adapters — flag=on delegates to /process-key (BACKBONE-10)", () => {
  it("verify-strategy: flow_type=teaser, source from body.exchange", async () => {

    const { POST } = await import("@/app/api/verify-strategy/route");
    const res = await POST(
      jsonReq("/api/verify-strategy", {
        email: "test@example.com",
        exchange: "okx",
        api_key: "k",
        api_secret: "s",
      }),
    );

    expect(res.status).toBe(200);
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    expect(call!.url).toBe("https://analytics.test/process-key");
    expect((call!.init.headers as Record<string, string>).Authorization).toBe(
      "Bearer test-internal-token",
    );
    expect(
      (call!.init.headers as Record<string, string>)["X-Correlation-Id"],
    ).toBe(TEST_CORRELATION_ID);
    const body = parseFetchBody(call);
    expect(body!.flow_type).toBe("teaser");
    expect(body!.source).toBe("okx");
  });

  /**
   * PR-X5 regression — teaser context MUST NOT forward
   * `context.step='validate'`. Inverts the PR-X3 contract.
   *
   * Why: PR-X5's dispatch in
   * analytics-service/routers/process_key.py injects the sentinel
   * teaser-anchor strategy_id (migration 132) for `flow_type='teaser'`
   * BEFORE the step check. With step='validate' still in the context,
   * teaser would route into `_run_validate_only` which doesn't return
   * `verification_id` — TS handler then 502s with "Verification service
   * returned an invalid response." This was the failure mode of the
   * second abortive flag flip on 2026-05-14T19:55 (~1m33s on-time
   * before auto-rollback). Stripping `step='validate'` lets the
   * unified pipeline run to completion and return a `verification_id`.
   *
   * Captured here so the PR-X3 workaround cannot regress into the
   * post-PR-X5 contract silently.
   */
  it("verify-strategy: teaser context does NOT include step='validate' (PR-X5)", async () => {

    const { POST } = await import("@/app/api/verify-strategy/route");
    await POST(
      jsonReq("/api/verify-strategy", {
        email: "no-step-validate-pr-x5@example.com",
        exchange: "okx",
        api_key: "k",
        api_secret: "s",
      }),
    );

    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    const body = parseFetchBody(call);
    expect(body!.flow_type).toBe("teaser");
    const context = body!.context as Record<string, unknown>;
    expect(context).toBeDefined();
    expect(context.step).toBeUndefined();
    // Sanity: the original payload fields still pass through so the Python
    // validate_key_permissions step has the API key + secret it needs.
    expect(context.api_key).toBe("k");
    expect(context.api_secret).toBe("s");
    expect(context.exchange).toBe("okx");
  });

  // CT-4 (army2) — every thin adapter must forward X-User-Id on the
  // upstream POST to /process-key. The Python rate limiter keys on
  // (token_hash, X-User-Id) for cross-tenant isolation. Pre-fix the
  // header was never sent, so every request bucketed to the same key
  // and one tenant's burst could starve every other tenant. Public
  // (unauthenticated) flows pass the literal 'public'.
  it("verify-strategy unified path forwards X-User-Id='public' (CT-4)", async () => {
    const { POST } = await import("@/app/api/verify-strategy/route");
    await POST(
      jsonReq("/api/verify-strategy", {
        email: "test@example.com",
        exchange: "okx",
        api_key: "k",
        api_secret: "s",
      }),
    );
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    expect(
      (call!.init.headers as Record<string, string>)["X-User-Id"],
    ).toBe("public");
  });

  it("keys/sync unified path forwards X-User-Id=user.id (CT-4)", async () => {
    const { POST } = await import("@/app/api/keys/sync/route");
    await POST(jsonReq("/api/keys/sync", { strategy_id: TEST_STRATEGY_ID }));
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    expect(
      (call!.init.headers as Record<string, string>)["X-User-Id"],
    ).toBe(TEST_USER.id);
  });

  it("strategies/finalize-wizard unified path forwards X-User-Id=user.id (CT-4)", async () => {
    mockFetch.mockImplementationOnce(
      async (url: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({ read: true, trade: false, withdraw: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );
    const { POST } = await import("@/app/api/strategies/finalize-wizard/route");
    await POST(
      jsonReq("/api/strategies/finalize-wizard", {
        strategy_id: TEST_STRATEGY_ID,
        name: "Alpha Centauri",
        description: "A reasonable description that is at least 10 chars long.",
        category_id: "22222222-2222-2222-2222-222222222222",
      }),
    );
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    expect(
      (call!.init.headers as Record<string, string>)["X-User-Id"],
    ).toBe(TEST_USER.id);
  });

  it("strategies/csv-validate unified path forwards X-User-Id=user.id (CT-4)", async () => {
    const formData = new FormData();
    formData.append(
      "file",
      new File(["a,b\n1,2"], "test.csv", { type: "text/csv" }),
    );
    formData.append("fmt", "daily_returns");
    formData.append(
      "wizard_session_id",
      "44444444-4444-4444-4444-444444444444",
    );
    const req = new NextRequest(
      "http://localhost:3000/api/strategies/csv-validate",
      { method: "POST", headers: VALID_ORIGIN, body: formData },
    );
    const { POST } = await import("@/app/api/strategies/csv-validate/route");
    await POST(req);
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    expect(
      (call!.init.headers as Record<string, string>)["X-User-Id"],
    ).toBe(TEST_USER.id);
  });

  // CT-5 (army2) — when upstream returns the WIZARD_DUPLICATE envelope
  // (queued=false + code=WIZARD_DUPLICATE + idempotent=true), the
  // finalize-wizard translation must preserve `code` and `idempotent`,
  // and keys/sync must return 200 (not 202) for the idempotent path.
  it("finalize-wizard preserves code+idempotent on WIZARD_DUPLICATE upstream (CT-5)", async () => {
    // First mockFetch (probe) — return read-only
    mockFetch.mockImplementationOnce(
      async (url: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({ read: true, trade: false, withdraw: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );
    // Second mockFetch — /process-key returns the WIZARD_DUPLICATE envelope
    mockFetch.mockImplementationOnce(
      async (url: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({
            queued: false,
            code: "WIZARD_DUPLICATE",
            idempotent: true,
            verification_id: "v-existing",
            status: "pending_review",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );

    const { POST } = await import("@/app/api/strategies/finalize-wizard/route");
    const res = await POST(
      jsonReq("/api/strategies/finalize-wizard", {
        strategy_id: TEST_STRATEGY_ID,
        name: "Alpha Centauri",
        description: "A reasonable description that is at least 10 chars long.",
        category_id: "22222222-2222-2222-2222-222222222222",
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.code).toBe("WIZARD_DUPLICATE");
    expect(body.idempotent).toBe(true);
    expect(body.strategy_id).toBe(TEST_STRATEGY_ID);
    expect(body.status).toBe("pending_review");
  });

  it("keys/sync returns 200 (not 202) on WIZARD_DUPLICATE upstream (CT-5)", async () => {
    mockFetch.mockImplementationOnce(
      async (url: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({
            queued: false,
            code: "WIZARD_DUPLICATE",
            idempotent: true,
            verification_id: "v-existing",
            status: "validated",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );

    const { POST } = await import("@/app/api/keys/sync/route");
    const res = await POST(jsonReq("/api/keys/sync", { strategy_id: TEST_STRATEGY_ID }));

    // Idempotent path → 200, NOT 202
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.code).toBe("WIZARD_DUPLICATE");
    expect(body.idempotent).toBe(true);
    expect(body.queued).toBe(false);
    // Status preserved from upstream (was 'validated', not coerced to 'syncing')
    expect(body.status).toBe("validated");
  });

  it("strategies/csv-finalize LEFT the seam (Phase 145 / D-06 i-b): NO /process-key dispatch", async () => {
    // Re-pointed by Phase 145: csv-finalize is no longer a thin adapter — the
    // route calls the folded finalize_csv_strategy_with_returns RPC directly
    // on the SSR client (145-DECISION.md; the Python csv-finalize branch was
    // deleted). This tripwire holds the door shut: a re-introduced dispatch
    // here would be the second-writer regression the decision names. The CT-4
    // X-User-Id contract this case used to pin survives on the four remaining
    // adapters, asserted in their own cases in this file.
    const { POST } = await import("@/app/api/strategies/csv-finalize/route");
    const res = await POST(
      jsonReq("/api/strategies/csv-finalize", {
        wizard_session_id: "44444444-4444-4444-4444-444444444444",
        fmt: "daily_returns",
        strategy_name: "Apollo CSV",
        daily_returns_series: [{ date: "2024-01-02", daily_return: 0.01 }],
      }),
    );
    expect(res.status).toBe(200);
    expect(findProcessKeyCall()).toBeUndefined();
  });

  // CT-7 (army2) — the process-key client must abort a hung upstream
  // fetch with AbortSignal.timeout(60s) so a stalled synchronous flow
  // returns a clean UPSTREAM_TIMEOUT envelope (504) instead of dragging
  // the whole Vercel function to maxDuration. Synchronous flows (teaser,
  // csv, internal_report) run the full 5-method pipeline upstream so a
  // stalled broker can hang the request indefinitely.
  //
  // Implementation note: AbortSignal.timeout uses real wall-clock time
  // internally, so we can't usefully drive it with vitest fake timers.
  // Instead we mock fetch with a stub that synchronously rejects with a
  // TimeoutError if a signal is present — which is exactly what fetch
  // would do at abort time. This proves the route handler correctly
  // catches the TimeoutError and emits the UPSTREAM_TIMEOUT envelope.
  it("postProcessKey returns UPSTREAM_TIMEOUT envelope on abort (CT-7)", async () => {
    const abortingFetch = vi.fn(
      (_url: string | URL, init?: RequestInit) => {
        // The route must set signal: AbortSignal.timeout(...). Verify
        // the contract is wired BEFORE we simulate the abort.
        const signal = init?.signal as AbortSignal | undefined;
        if (!signal) {
          throw new Error(
            "CT-7: postProcessKey did not pass AbortSignal to fetch — " +
              "no client-side timeout will fire on a hung upstream",
          );
        }
        const err = new Error("The operation was aborted due to timeout");
        err.name = "TimeoutError";
        return Promise.reject(err);
      },
    );
    vi.stubGlobal("fetch", abortingFetch as unknown as typeof globalThis.fetch);

    try {
      const { POST } = await import("@/app/api/verify-strategy/route");
      const res = await POST(
        jsonReq("/api/verify-strategy", {
          email: "test@example.com",
          exchange: "okx",
          api_key: "k",
          api_secret: "s",
        }),
      );

      expect(res.status).toBe(504);
      const body = await res.json();
      expect(body.code).toBe("UPSTREAM_TIMEOUT");
      expect(body.recoverable).toBe(true);
      expect(typeof body.human_message).toBe("string");
    } finally {
      // Restore the default mock for subsequent tests.
      vi.stubGlobal("fetch", mockFetch as unknown as typeof globalThis.fetch);
    }
  });

  // CT-3 (army2) — the unified verify-strategy path must mint a public_token
  // and persist it to strategy_verifications, then return BOTH verification_id
  // and public_token. Without this, landing-page <VerificationForm/> throws
  // "invalid response" when the unified-backbone flag flips on.
  it("verify-strategy unified path mints public_token + expires_at (CT-3)", async () => {

    const { POST } = await import("@/app/api/verify-strategy/route");
    const res = await POST(
      jsonReq("/api/verify-strategy", {
        email: "test@example.com",
        exchange: "okx",
        api_key: "k",
        api_secret: "s",
      }),
    );

    expect(res.status).toBe(200);
    const respBody = (await res.json()) as Record<string, unknown>;
    expect(respBody.verification_id).toBe("v-thin-adapter");
    // 32 random bytes → 43 base64url chars (no padding).
    expect(typeof respBody.public_token).toBe("string");
    expect(respBody.public_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(typeof respBody.expires_at).toBe("string");
    // 90-day window matches migration 107 M-6 policy.
    const expiresAt = new Date(respBody.expires_at as string).getTime();
    const ninetyDaysFromNow = Date.now() + 90 * 24 * 60 * 60 * 1000;
    expect(Math.abs(expiresAt - ninetyDaysFromNow)).toBeLessThan(60_000);
  });

  // API-2: validate-and-encrypt is locked to the legacy validateKey +
  // encryptKey wrappers even when the unified-backbone flag is on, because the
  // persist arm needs the ciphertext SERVER-side to write the api_keys row, and
  // the unified `/process-key` validate step yields no encryption envelope.
  // This test documents the locked behavior — it must
  // FAIL if a future refactor reintroduces the unified delegation before
  // /process-key gains a real encrypt branch.
  it("keys/validate-and-encrypt flag=on STILL uses legacy path (API-2 lock)", async () => {
    const analyticsClient = await import("@/lib/analytics-client");
    vi.mocked(analyticsClient.validateKey).mockResolvedValue({
      valid: true,
      read_only: true,
    });
    vi.mocked(analyticsClient.encryptKey).mockResolvedValue({
      api_key_encrypted: "enc-key",
      api_secret_encrypted: "enc-secret",
      passphrase_encrypted: null,
      dek_encrypted: "enc-dek",
      nonce: "nonce",
      kek_version: 1,
    });

    const { POST } = await import("@/app/api/keys/validate-and-encrypt/route");
    const res = await POST(
      jsonReq("/api/keys/validate-and-encrypt", {
        exchange: "binance",
        api_key: "k",
        api_secret: "s",
        // 160-05 — without the discriminator this body is refused with
        // STALE_CLIENT before the handler runs, and the API-2 lock this case
        // exists to hold (legacy wrappers, never /process-key) goes unmeasured.
        persist: true,
      }),
    );

    // /process-key MUST NOT be called for this route — the legacy
    // validateKey + encryptKey wrappers are the only path.
    expect(findProcessKeyCall()).toBeUndefined();
    expect(res.status).toBe(200);
    expect(analyticsClient.validateKey).toHaveBeenCalled();
    expect(analyticsClient.encryptKey).toHaveBeenCalled();
  });

  it("strategies/finalize-wizard: flow_type=onboard with force-refresh probe RUN BEFORE delegation", async () => {
    // Mock the force-refresh probe response to look read-only so the route
    // proceeds to /process-key.
    mockFetch.mockImplementationOnce(
      async (url: string | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({ read: true, trade: false, withdraw: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );

    const { POST } = await import("@/app/api/strategies/finalize-wizard/route");
    const res = await POST(
      jsonReq("/api/strategies/finalize-wizard", {
        strategy_id: "11111111-1111-1111-1111-111111111111",
        name: "Alpha Centauri",
        description: "A reasonable description that is at least 10 chars long.",
        category_id: "22222222-2222-2222-2222-222222222222",
      }),
    );

    // Probe must come BEFORE the /process-key call (Open Question 1 —
    // scope-broadening defense retained at the thin-adapter layer).
    expect(fetchCalls.length).toBeGreaterThanOrEqual(2);
    const probeIdx = fetchCalls.findIndex((c) =>
      c.url.includes("/internal/keys/"),
    );
    const procIdx = fetchCalls.findIndex((c) =>
      c.url.endsWith("/process-key"),
    );
    expect(probeIdx).toBeGreaterThanOrEqual(0);
    expect(procIdx).toBeGreaterThan(probeIdx);

    // /process-key body shape
    const body = parseFetchBody(fetchCalls[procIdx]);
    expect(body!.flow_type).toBe("onboard");
    // API-8: source is the resolved api_keys.exchange, not hardcoded 'okx'.
    expect(body!.source).toBe("okx");
    expect(res.status).toBe(200);

    // API-9: response shape translation — when upstream returns
    // `{queued, verification_id}`, the thin adapter must hand back the
    // legacy `{strategy_id, status:'pending_review'}` shape.
    const respBody = await res.json();
    expect(respBody.strategy_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(respBody.status).toBe("pending_review");
  });

  it("keys/sync: flow_type=resync — translates queued upstream to legacy 202 (I-API1)", async () => {

    const { POST } = await import("@/app/api/keys/sync/route");
    const res = await POST(
      jsonReq("/api/keys/sync", { strategy_id: TEST_STRATEGY_ID }),
    );

    // I-API1: when /process-key returns `{queued, verification_id}`, the
    // thin adapter must translate it back to the legacy 202 + accepted +
    // strategy_id + status:syncing shape so callers reading body.strategy_id
    // keep working.
    expect(res.status).toBe(202);
    const responseBody = await res.json();
    expect(responseBody.accepted).toBe(true);
    expect(responseBody.strategy_id).toBe(TEST_STRATEGY_ID);
    expect(responseBody.status).toBe("syncing");

    const call = findProcessKeyCall();
    const body = parseFetchBody(call);
    expect(body!.flow_type).toBe("resync");
    // API-8: source is the resolved api_keys.exchange (mocked to 'okx'),
    // not a hardcoded literal.
    expect(body!.source).toBe("okx");
  });

  it("strategies/csv-validate: flow_type=csv (re-routed from /csv/validate)", async () => {

    const formData = new FormData();
    formData.append(
      "file",
      new File(["a,b\n1,2"], "test.csv", { type: "text/csv" }),
    );
    formData.append("fmt", "daily_returns");
    formData.append(
      "wizard_session_id",
      "44444444-4444-4444-4444-444444444444",
    );

    const req = new NextRequest("http://localhost:3000/api/strategies/csv-validate", {
      method: "POST",
      headers: VALID_ORIGIN,
      body: formData,
    });

    const { POST } = await import("@/app/api/strategies/csv-validate/route");
    const res = await POST(req);

    expect(res.status).toBe(200);
    const call = findProcessKeyCall();
    expect(call).toBeDefined();
    const body = parseFetchBody(call);
    expect(body!.flow_type).toBe("csv");
    expect(body!.source).toBe("csv");
  });

  it("strategies/csv-finalize: finalizes via the fold, never via a flow_type=csv dispatch (Phase 145)", async () => {
    // Re-pointed by Phase 145 (was: "flow_type=csv re-routed from
    // /csv/finalize"). The finalize step's flow_type=csv dispatch is GONE —
    // the Python branch it reached was deleted (D-06 obligation 2), and a
    // /process-key POST from this route would silently target the 422
    // MISSING_STRATEGY_ID refusal that replaced it. csv-VALIDATE remains the
    // only flow_type=csv emitter (pinned by its own case above).
    const { POST } = await import("@/app/api/strategies/csv-finalize/route");
    const res = await POST(
      jsonReq("/api/strategies/csv-finalize", {
        wizard_session_id: "44444444-4444-4444-4444-444444444444",
        fmt: "daily_returns",
        strategy_name: "Apollo CSV",
        daily_returns_series: [{ date: "2024-01-02", daily_return: 0.01 }],
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.strategy_id).toBe(TEST_STRATEGY_ID);
    expect(findProcessKeyCall()).toBeUndefined();
  });
});

// -----------------------------------------------------------------------------
// I-T3 — INTERNAL_API_TOKEN-missing branch. Each unified-delegating route must
// return 503 (or the route-specific 503 envelope) and MUST NOT issue a fetch
// to /process-key. Validate-and-encrypt is excluded because API-2 locks it to
// the legacy path regardless.
// -----------------------------------------------------------------------------
describe("thin adapters — INTERNAL_API_TOKEN missing returns 503 (I-T3)", () => {
  it("I-T3a: verify-strategy missing token → 503, no /process-key call", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const { POST } = await import("@/app/api/verify-strategy/route");
    const res = await POST(
      jsonReq("/api/verify-strategy", {
        email: "test@example.com",
        exchange: "okx",
        api_key: "k",
        api_secret: "s",
      }),
    );
    expect(res.status).toBe(503);
    expect(findProcessKeyCall()).toBeUndefined();
  });

  it("I-T3b: keys/sync missing token → 503, no /process-key call", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const { POST } = await import("@/app/api/keys/sync/route");
    const res = await POST(
      jsonReq("/api/keys/sync", { strategy_id: TEST_STRATEGY_ID }),
    );
    expect(res.status).toBe(503);
    expect(findProcessKeyCall()).toBeUndefined();
  });

  it("I-T3c: strategies/finalize-wizard missing token → 500 SEAM_MISCONFIGURED (probe), no /process-key call", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    // ⚠️ RE-CUT — 153.2-04 / WIZFORM-04 / D-14b. The I-T3 INVARIANT is
    // untouched and is the reason this row exists: a missing internal token must
    // never reach /process-key. What changed is the ENVELOPE this route answers
    // with on the way to that outcome.
    //
    // The pre-flight scope-broadening probe needs INTERNAL_API_TOKEN too, so it
    // refuses BEFORE the unified delegation's own 503 can run — that ordering is
    // unchanged. But it used to refuse with `502 KEY_NETWORK_TIMEOUT`, whose
    // copy says we could not reach the exchange and whose envelope renders a
    // Retry. All of that was false: nothing was attempted, no exchange was
    // involved, and the setting stays wrong until a human fixes it and
    // redeploys, so the Retry could only ever reproduce the same message. That
    // is the five-clicks behaviour WIZFORM-04 exists to end.
    //
    // ⛔ The tolerant `[502, 503]` is deliberately GONE. A set-membership
    // assertion over the two answers this route could give was satisfied by the
    // wrong one, which is how the lie survived here — the honest code is pinned
    // exactly, so a regression to either reds by name. 500 because the fault is
    // OURS: that is the status `process-key-client` already answers this class
    // with, and 502 would blame the upstream for our own unset setting.
    const { POST } = await import("@/app/api/strategies/finalize-wizard/route");
    const res = await POST(
      jsonReq("/api/strategies/finalize-wizard", {
        strategy_id: TEST_STRATEGY_ID,
        name: "Alpha Centauri",
        description: "A reasonable description that is at least 10 chars long.",
        category_id: "22222222-2222-2222-2222-222222222222",
      }),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("SEAM_MISCONFIGURED");
    expect(
      body.code,
      "A permanent configuration fault must not be reported as a transient " +
        "network condition — KEY_NETWORK_TIMEOUT's copy renders a Retry that " +
        "can never succeed.",
    ).not.toBe("KEY_NETWORK_TIMEOUT");
    expect(findProcessKeyCall()).toBeUndefined();
  });

  it("I-T3d: strategies/csv-validate missing token → 503 envelope, no /process-key call", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const formData = new FormData();
    formData.append(
      "file",
      new File(["a,b\n1,2"], "test.csv", { type: "text/csv" }),
    );
    formData.append("fmt", "daily_returns");
    formData.append("wizard_session_id", "44444444-4444-4444-4444-444444444444");
    const req = new NextRequest(
      "http://localhost:3000/api/strategies/csv-validate",
      { method: "POST", headers: VALID_ORIGIN, body: formData },
    );
    const { POST } = await import("@/app/api/strategies/csv-validate/route");
    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(findProcessKeyCall()).toBeUndefined();
  });

  it("I-T3e (re-pointed by Phase 145): strategies/csv-finalize no longer needs INTERNAL_API_TOKEN — the fold succeeds without it, no /process-key call", async () => {
    // Pre-145 this pinned the 503 refusal when the seam token was unset.
    // The route left the seam (direct fold RPC on the SSR client), so a
    // missing INTERNAL_API_TOKEN must no longer block a CSV finalize — and
    // no /process-key call may be issued either way.
    delete process.env.INTERNAL_API_TOKEN;
    const { POST } = await import("@/app/api/strategies/csv-finalize/route");
    const res = await POST(
      jsonReq("/api/strategies/csv-finalize", {
        wizard_session_id: "44444444-4444-4444-4444-444444444444",
        fmt: "daily_returns",
        strategy_name: "Apollo CSV",
        daily_returns_series: [{ date: "2024-01-02", daily_return: 0.01 }],
      }),
    );
    expect(res.status).toBe(200);
    expect(findProcessKeyCall()).toBeUndefined();
  });
});
