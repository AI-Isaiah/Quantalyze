import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { getRewrittenUrl } from "next/experimental/testing/server";
import nextConfig from "../next.config";
import { config, NO_SUCH_PAGE, proxy } from "./proxy";
import { NextRequest } from "next/server";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * Unit tests for the proxy middleware matcher config.
 *
 * The matcher pattern controls which paths Next.js runs the middleware on.
 * Tests verify:
 *   - Static asset bypasses (should NOT be guarded)
 *   - Known public-doc bypasses: security.txt, robots.txt, .well-known/,
 *     *.pdf (should NOT be guarded)
 *   - Auth-required routes (should be GUARDED — i.e. pattern MATCHES them)
 *   - S1 fix: /unknown.txt is now GUARDED (not bypassed)
 *
 * Method: extract the regex string from config.matcher[0], build a RegExp,
 * then assert which paths match (guarded) vs. do not match (bypassed).
 *
 * Added for review finding I2.
 */

// config.matcher[0] is the raw string from the Next.js matcher array.
// Next.js compiles it internally; here we exercise the pattern directly
// to verify intent, not the compiled output.
const pattern = config.matcher[0];
// Strip surrounding /( and )/ to get the inner negative-lookahead pattern.
const regex = new RegExp(`^${pattern}$`);

function isGuarded(path: string): boolean {
  return regex.test(path);
}

describe("proxy matcher config", () => {
  // ---------------------------------------------------------------------------
  // Bypassed paths (middleware should NOT run — pattern does not match)
  // ---------------------------------------------------------------------------
  describe("bypasses (not guarded)", () => {
    it.each([
      "/security.txt",
      "/robots.txt",
      "/sitemap.xml",
      "/opengraph-image.png",
      "/.well-known/security.txt",
      "/.well-known/anything",
      "/security-packet.pdf",
      "/some-document.pdf",
      "/_next/static/foo.js",
      "/_next/static/chunks/main.js",
      "/_next/image?url=foo",
      "/favicon.ico",
      "/logo.svg",
      "/og-image.png",
      "/bg.jpg",
      "/cover.jpeg",
      "/animation.gif",
      "/hero.webp",
    ])("bypasses %s", (path) => {
      expect(isGuarded(path)).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Guarded paths (middleware SHOULD run — pattern matches)
  // ---------------------------------------------------------------------------
  describe("guards (middleware runs)", () => {
    it.each([
      // S1 fix: arbitrary .txt files are no longer bypassed
      "/unknown.txt",
      "/data/dump.txt",
      "/unknown.xml",
      "/x-sitemap.xml/secret",
      "/admin/sitemap.xml",
      // Auth-required app routes
      "/security",
      "/security/",
      "/dashboard",
      "/dashboard/portfolio",
      "/api/foo",
      "/api/cron/sync-funding",
      "/login",
      "/signup",
      "/discovery/crypto-sma",
      "/admin",
    ])("guards %s", (path) => {
      expect(isGuarded(path)).toBe(true);
    });
  });
});

/**
 * Behavioral test for the cron bypass added in the post-landing hotfix.
 *
 * Pre-fix, every `/api/cron/*` request hit the session check and was 307'd
 * to `/login` because Vercel Cron orchestrator doesn't carry a Supabase
 * session cookie. The cron handler's own `Authorization: Bearer
 * ${CRON_SECRET}` check was unreachable, so all crons silently no-op'd
 * (Vercel saw a 200 on /login and assumed success). This regression test
 * fails pre-fix and passes post-fix.
 *
 * Mocks @supabase/ssr so the test does not need a live Supabase URL — but
 * the whole point of the bypass is to short-circuit BEFORE that client is
 * constructed, so the mock should never actually be invoked for a cron
 * path.
 */
vi.mock("@supabase/ssr", () => ({
  // If the bypass works, this mock is never called. If the bypass regresses,
  // proxy() still works because we return a valid client shape here.
  createServerClient: vi.fn(() => ({
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  })),
}));

describe("proxy /api/cron bypass", () => {
  // Deliberately NO env stubs and NO mock setup here. If the bypass regresses,
  // the test must FAIL LOUDLY — falling through to the @supabase/ssr mock
  // (which would happen if env stubs let createServerClient succeed) silently
  // masks the regression. The non-cron sibling tests below need the stubs
  // because they DO exercise the session path; scope them there.

  // The bypass uses `path.startsWith("/api/cron/")` — a prefix check, not a
  // whitelist. One representative path under that prefix is enough to verify
  // the predicate. Per-cron coverage is a drift-risk illusion: vercel.json's
  // 6 cron entries are the source of truth for what's scheduled, not this
  // file. Cover both verbs (Vercel Cron dispatches GET; manual ops typically
  // POST) since the bypass MUST be method-agnostic.
  it.each([
    ["GET", "/api/cron/founder-lp-report"],
    ["POST", "/api/cron/founder-lp-report"],
    // A sibling path proves the prefix, not that founder-lp-report is special.
    ["GET", "/api/cron/sync-funding"],
  ])(
    "%s %s bypasses the session gate (cron self-auths via Bearer)",
    async (method, path) => {
      const req = new NextRequest(`https://example.com${path}`, {
        method,
        headers: { authorization: "Bearer test-secret" },
      });
      const res = await proxy(req);
      // NextResponse.next() is exactly 200. A regression that swapped the
      // bypass for a redirect or a custom status would change this.
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  // Pin the predicate's edges. A future contributor who writes
  // `pathname.startsWith("/api/cron")` (drop the trailing slash, "cleaner")
  // must NOT inherit the bypass for sibling-named routes or path-parameter
  // tricks. Each of these MUST go through the session gate.
  describe("paths that look like cron but must NOT bypass", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
    });

    it.each([
      "/api/cronjobs", // sibling-named route, no separator
      "/api/cronx/admin", // sibling-prefixed nested route
      "/api/cron-foo", // hyphenated sibling
      "/api/cron;param=evil/admin", // path-parameter trick
    ])("%s falls through to the session gate", async (path) => {
      const { createServerClient } = await import("@supabase/ssr");
      const req = new NextRequest(`https://example.com${path}`, {
        method: "GET",
      });
      await proxy(req);
      expect(vi.mocked(createServerClient)).toHaveBeenCalled();
    });
  });

  it("non-cron API routes still go through the session gate", async () => {
    // Sanity check that the bypass is targeted, not a blanket /api skip.
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
    const { createServerClient } = await import("@supabase/ssr");
    vi.mocked(createServerClient).mockClear();
    const req = new NextRequest("https://example.com/api/admin/users", {
      method: "GET",
    });
    await proxy(req);
    // The session-gated path constructs the supabase client; bypass would
    // skip this. Mock-call evidence proves the bypass did NOT fire.
    expect(vi.mocked(createServerClient)).toHaveBeenCalled();
  });
});

/**
 * Public-route gating: substring-attack hardening + exact-match '/' guard.
 *
 * Audit 2026-05-07 findings:
 *   - C-0186 (c8): No coverage for new public-route additions ('/demo',
 *     '/api/demo'), no coverage for substring-attack hardening (the
 *     `path === route || startsWith(route + '/')` shape was added to block
 *     `/demonstration` from matching `/demo`).
 *   - C-0187 (c7): The `path === '/'` exact-match branch is the load-bearing
 *     piece that lets the public-route OR-chain not match every authenticated
 *     path (every path starts with '/'). A regression that drops the `===`
 *     guard would open the entire dashboard.
 *
 * Predicate under test (src/proxy.ts):
 *     const isPublicRoute =
 *       path === "/" ||
 *       PUBLIC_ROUTES.some((route) => path === route || path.startsWith(route + "/"));
 *
 * With no session:
 *   - public route       → `next()` (200, no redirect)
 *   - non-public page    → 307 to /login
 *   - wrong address      → rewrite to NO_SUCH_PAGE, so the not-found page
 *   - non-public API     → 401 JSON, unless a browser opens it as a page
 */
describe("proxy public-route gating (anonymous session)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  });

  // ---------- Allowed (public) — should NOT redirect ----------
  describe("anonymous request to a public route falls through (no redirect)", () => {
    it.each([
      // C-0187: exact-match '/' is the home page; everything starts with '/',
      // so this MUST be tested with an exact-equality predicate, not a
      // prefix.
      "/",
      // Pre-existing public routes — pin them so future PUBLIC_ROUTES edits
      // don't silently drop one.
      "/login",
      "/signup",
      // 51-REVIEW (#512 fix): an anon user clicking "Forgot password?" on the
      // login page MUST reach /forgot-password, not 307→login (the dead loop
      // that left password reset unreachable for logged-out users).
      // /reset-password is public so a bare anon hit renders the "request a new
      // link" affordance instead of bouncing.
      "/forgot-password",
      "/reset-password",
      // Phase 199 (CD-07): the role-home redirect page. A signed-out visit must
      // reach it (it sends the visitor to /) rather than 307 to /login.
      "/home",
      "/legal/disclaimer",
      "/browse",
      "/browse/crypto-sma",
      "/factsheet/abc-123",
      "/api/factsheet/abc-123/pdf",
      // Phase 170.3 (D-01): the share-preview card is fetched cookie-lessly by
      // Slack / LinkedIn / X; it must not 307→login.
      "/api/og/factsheet/22222222-2222-4222-8222-222222222222",
      // 51-REVIEW (red-team): /api/health is a public liveness probe — an anon
      // uptime/ops probe must get {ok:true}, not 307→login (the proxy gate runs
      // before the route handler).
      "/api/health",
      "/portfolio-pdf",
      // SHARE-02/03 (v0.26.0.0 follow-up): the public recipient page AND its
      // server-side BTC benchmark fetch (page.tsx fetches /api/benchmark/btc
      // cookie-lessly) must render for ANONYMOUS recipients — a share link is
      // for people without accounts. Pre-fix proxy.ts omitted both from
      // PUBLIC_ROUTES, so anon hit 307 → /login and the feature was dead.
      "/scenario-share/abc-token-123",
      // Phase 314: the dead-link page and the font it loads. A signed-out reader
      // redirected to sign-in for the font would see the system face.
      "/factsheet-share/gone",
      "/factsheet-share/fonts/InstrumentSerif-Regular.woff",
      "/api/benchmark/btc",
      "/for-quants",
      "/for-quants/about",
      "/security",
      "/security/contact",
      // Phase 164.6.6.3.5 (D-01): the one contact form; every pointer and
      // security.txt land here, so an anonymous visitor must reach it.
      "/contact",
    ])("%s → next() (no redirect)", async (path) => {
      const req = new NextRequest(`https://example.com${path}`, {
        method: "GET",
      });
      const res = await proxy(req);
      // next() resolves to a 200 response with no `location` header. A
      // redirect would surface as 307 with a location.
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });
  });

  // ---------- Blocked (private) — MUST redirect to /login ----------
  describe("anonymous request to a non-public route redirects to /login", () => {
    it.each([
      // Authenticated dashboard surfaces.
      "/allocations",
      "/strategies/new/wizard",
      "/discovery/crypto-sma",
      "/discovery/momentum/abc-123",
      "/admin",
      "/admin/strategies",
      // Phase 192 D-11: the demo PDF endpoint was retired with the demo. /api/demo
      // must never be public again, so it and its old sub-path redirect.
      "/api/demo",
      "/api/demo/portfolio-pdf/abc-123",
      // C-0186 substring-attack guards. These MUST redirect: the public-route
      // predicate uses `path === route || path.startsWith(route + "/")`, NOT
      // bare `path.startsWith(route)`. A regression that swaps the predicate
      // for the bare prefix would let any of these slip through. The page
      // siblings (/loginx) are in the wrong-address list below, same rule.
      "/api/factsheetx", // sibling of /api/factsheet
      // Phase 170.3 (D-01): only /api/og/factsheet is public. The parent, a
      // future OG route and the siblings of the entry must all still 307.
      "/api/og",
      "/api/og/other-card/abc-123",
      "/api/og/factsheetx",
      "/api/og/factsheetx/abc-123",
      // SHARE-02/03 sibling-bypass guards for /api/benchmark/btc.
      "/api/benchmark/btc-evil", // sibling of /api/benchmark/btc, no separator
      "/api/benchmarkX", // sibling of the /api/benchmark/btc parent
      // Authenticated API.
      "/api/keys-management/rotate", // sibling of /api/keys
      "/api/portfolios/list",
      // A wrong address inside a guarded section says nothing about the section.
      "/admin/no-such-page",
    ])("%s → 307 redirect to /login", async (path) => {
      const req = new NextRequest(`https://example.com${path}`, {
        method: "GET",
        // A browser opening the URL as a page. Without it an API path answers 401.
        headers: { "sec-fetch-mode": "navigate" },
      });
      const res = await proxy(req);
      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).not.toBeNull();
      // The redirect URL preserves the host; assert by URL path equality
      // rather than full-string match so test stays resilient to host stub.
      expect(new URL(location!).pathname).toBe("/login");
    });
  });

  // ---------- Wrong address: the not-found page, and the gate stays closed ----------
  describe("anonymous request to a wrong address", () => {
    it.each([
      "/no-such-page?next=/admin",
      // Phase 192 D-11: the public demo was retired and must never open again.
      "/demo",
      "/demo?persona=active",
      "/demo/founder-view",
      // C-0186 siblings of public routes: a bare `startsWith(route)` would let
      // them through.
      "/loginx", // sibling of /login, no separator
      "/signupwizard", // sibling of /signup
      "/browseFAKE", // C-0187: sibling of /browse — must NOT match
      "/legalese", // sibling of /legal
      "/securityaudit", // sibling of /security
      "/contactus", // sibling of /contact, no separator
      "/for-quants-eval", // sibling of /for-quants
      "/scenario-shareEVIL", // sibling of /scenario-share, no separator
      "/scenario-share-x", // hyphenated sibling
      // Odd spellings; Next would open the encoded one as /allocations.
      "/Allocations",
      "/%61llocations",
      "/index/allocations",
    ])("%s is answered by the fixed address, never by the requested one", async (path) => {
      for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        const res = await proxy(new NextRequest(`https://example.com${path}`, { method }));
        // The whole address: no query is carried over.
        expect(getRewrittenUrl(res)).toBe(`https://example.com${NO_SUCH_PAGE}`);
        expect(res.headers.get("x-middleware-next")).toBeNull();
        expect(res.headers.get("location")).toBeNull();
      }
    });

    it("nothing of ours can answer the fixed address", async () => {
      // Next leaves folders that start with an underscore out of routing.
      expect(NO_SUCH_PAGE).toMatch(/^\/_[a-z-]+$/);
      const name = NO_SUCH_PAGE.slice(1);
      // `%5Fname` is Next's way to route such a name anyway, and a root folder in
      // brackets answers every name.
      const roots = readdirSync("src/app", { recursive: true, encoding: "utf8" })
        .filter((file) => /(^|\/)(page|route)\.[jt]sx?$/.test(file))
        .map((file) => file.split("/").filter((part) => !/^[(@]/.test(part))[0]);
      expect(roots).toContain("allocations");
      expect(roots.filter((root) => root.startsWith("[") || decodeURIComponent(root) === name)).toEqual([]);
      expect(readdirSync("public")).not.toContain(name);
      // A new rewrite must be looked at here: a pattern could match the name.
      expect((await nextConfig.rewrites!()) as { source: string }[]).toMatchObject([{ source: "/security.txt" }]);
      expect(JSON.parse(readFileSync("vercel.json", "utf8"))).not.toHaveProperty("rewrites");
      expect(JSON.parse(readFileSync("vercel.json", "utf8"))).not.toHaveProperty("routes");
      // The older router would answer beside `src/app`, with rules of its own.
      expect(existsSync("pages") || existsSync("src/pages")).toBe(false);
    });
  });

  // UX walk 2026-12-23: a link to a protected page ended on a bare sign-in form,
  // and the page was forgotten after signing in.
  describe("anonymous request to a protected page carries that page to the sign-in form", () => {
    it.each([
      ["/allocations", "/allocations"],
      ["/compare?ids=a,b&view=risk", "/compare?ids=a,b&view=risk"],
      ["/profile?tab=mandate", "/profile?tab=mandate"],
      // The page's own parameters stay inside `redirect`: a bare `error` would
      // make the sign-in page talk about an email link.
      ["/strategies?error=1&redirect=/admin", "/strategies?error=1&redirect=/admin"],
    ])("%s", async (path, wanted) => {
      const res = await proxy(new NextRequest(`https://example.com${path}`));
      const location = new URL(res.headers.get("location")!);
      expect(location.origin + location.pathname).toBe("https://example.com/login");
      expect([...location.searchParams.keys()]).toEqual(["redirect"]);
      expect(location.searchParams.get("redirect")).toBe(wanted);
    });

    it("an API address opened as a page is not remembered", async () => {
      const res = await proxy(
        new NextRequest("https://example.com/api/portfolios/list?x=1", {
          headers: { "sec-fetch-mode": "navigate" },
        }),
      );
      expect(new URL(res.headers.get("location")!).href).toBe("https://example.com/login");
    });
  });

  // A fetch follows a 307 and reads the login page as a 200. PROD, 2026-12-23: the
  // deletion request, the mandate, the watchlist star and the last wizard step all
  // told a signed-out user that the change was saved.
  describe("anonymous call to a private API route answers 401 JSON, never a redirect", () => {
    it.each([
      ["POST", "/api/account/deletion-request"],
      ["PUT", "/api/preferences"],
      ["PUT", "/api/watchlist/22222222-2222-4222-8222-222222222222"],
      ["POST", "/api/strategies/finalize-wizard"],
      ["POST", "/api/strategies/csv-finalize"],
      ["GET", "/api/admin/compute-jobs"],
      ["GET", "/api/demo"],
      ["GET", "/api/factsheetx"],
      ["GET", "/api/og"],
      ["GET", "/api/og/factsheetx"],
      ["GET", "/api/benchmark/btc-evil"],
      ["GET", "/api/benchmarkX"],
      ["GET", "/api/keys-management/rotate"],
      ["GET", "/api/portfolios/list"],
    ])("%s %s", async (method, path) => {
      const res = await proxy(
        new NextRequest(`https://example.com${path}`, {
          method,
          headers: { "sec-fetch-mode": "cors" },
        }),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.json()).toEqual({
        error: "You are signed out. Sign in again.",
        code: "DASHBOARD_SIGNED_OUT",
      });
    });

    it("a caller that sends no Sec-Fetch-Mode (a script, a server) also gets the 401", async () => {
      const res = await proxy(new NextRequest("https://example.com/api/preferences"));
      expect(res.status).toBe(401);
    });
  });

  // ---------- /auth/callback: the one route that MINTS the session ----------
  // PROD 2026-11-26 (password reset broken): a signed-out user's recovery link
  // lands on /auth/callback?code=...&next=/reset-password. The anon gate sent
  // it to /login?code=..., whose Server Component exchanged the code (and so
  // spent it) but could not write the session cookies, because a Server
  // Component cannot set cookies. /reset-password then had no session, and
  // updateUser failed in the browser without ever reaching Auth. The callback
  // route handler is the only place the exchange can persist a session, so a
  // signed-out request must reach it. Signup confirmation takes the same path.
  describe("anonymous request to /auth/callback reaches the route handler", () => {
    it.each([
      "/auth/callback?code=pkce-code&next=/reset-password",
      "/auth/callback?code=pkce-code&next=/pending-approval",
      "/auth/callback?token_hash=otp-hash&type=recovery&next=/reset-password",
      "/auth/callback",
    ])("%s → no redirect", async (path) => {
      const req = new NextRequest(`https://example.com${path}`, {
        method: "GET",
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });

    // The carve-out is the exact path only: its parent, a sibling and a child
    // stay behind the gate like any other non-public path.
    it.each(["/auth", "/auth/callbackx", "/auth/callback/extra"])(
      "%s → 307 redirect to /login",
      async (path) => {
        const req = new NextRequest(`https://example.com${path}`, {
          method: "GET",
        });
        const res = await proxy(req);
        expect(res.status).toBe(307);
        expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
      },
    );
  });

  // ---------- Marketing-exempt branch (signed-in user on /for-quants, /security) ----------
  describe("authenticated user on marketing-exempt routes stays on the page", () => {
    // The session branch needs a session object — re-mock just for this
    // sub-block. The existing top-level mock returns `session: null`; here
    // we install a session with an authenticated user.
    //
    // Phase 206 (SESSIONLOOP, D-05): the shared `getUser` spy defaults to "the
    // auth server accepts the session", so every bounce test below keeps its
    // meaning. The Phase 206 describe overrides it per case.
    const getUser = vi.fn();
    beforeEach(async () => {
      getUser.mockReset();
      getUser.mockResolvedValue({
        data: { user: { id: "u1", email: "alice@example.com" } },
        error: null,
      });
      const { createServerClient } = await import("@supabase/ssr");
      vi.mocked(createServerClient).mockImplementation(
        () =>
          ({
            auth: {
              getSession: vi.fn().mockResolvedValue({
                data: {
                  session: {
                    user: { id: "u1", email: "alice@example.com" },
                  },
                },
              }),
              getUser,
            },
          }) as unknown as ReturnType<typeof createServerClient>,
      );
    });

    it.each([
      "/for-quants",
      "/for-quants/about",
      "/security",
      "/security/contact",
      // Phase 164.6.6.3.5 (D-01): a signed-in user following a "use the contact
      // form" pointer must stay on /contact, not bounce to the dashboard.
      "/contact",
      // 2026-05-17 UAT regression — these are public-routes (so unauthed
      // share-link viewers can render them) AND must be reachable by the
      // authed user who clicked the in-app button. Pre-fix, the proxy
      // redirected authed users to /discovery/crypto-sma, making the
      // "Factsheet" button on the strategy detail page reroute to the
      // discovery overview. Pin the fix.
      "/factsheet",
      "/factsheet/abc-123",
      "/strategy",
      "/strategy/abc-123",
      "/browse",
      "/browse/sub",
      "/portfolio-pdf",
      "/portfolio-pdf/abc-123",
      // SHARE-02/03: a share link is a shared artifact — an authenticated
      // viewer (the sharer verifying their own link, or a logged-in LP) must
      // see the recipient page, not bounce to /discovery/crypto-sma.
      "/scenario-share/abc-token-123",
      "/legal",
      "/legal/privacy",
      // 51-REVIEW: /reset-password is bounce-exempt — it is reached WITH a
      // recovery session (minted by /auth/callback from the email token), so an
      // authed user there must STAY to set the new password, not bounce to the
      // dashboard. (/forgot-password is NOT exempt — see the dedicated test
      // below — so an authed user there bounces away, matching /login.)
      "/reset-password",
      // A signed-in user who opens a recovery or email-change link must reach
      // the callback route handler too, not bounce to the role home.
      "/auth/callback?code=pkce-code&next=/reset-password",
      // Phase 199 (CD-07): /home is where a signed-in user is SENT. If the
      // bounce below applied to it, /home would redirect to its own fallback
      // and loop; the page itself redirects by role.
      "/home",
    ])(
      "%s with session does NOT redirect to dashboard",
      async (path) => {
        const req = new NextRequest(`https://example.com${path}`, {
          method: "GET",
        });
        const res = await proxy(req);
        // The auth-bounce-exempt branch keeps the user on the page (200),
        // even though `isPublicRoute && session` would otherwise redirect
        // to the default authenticated route.
        expect(res.status).toBe(200);
        expect(res.headers.get("location")).toBeNull();
      },
    );

    it("signed-in GET of the retired /demo is not redirected by the proxy (Next 404s it)", async () => {
      // Phase 192 D-11: /demo has no route any more. The proxy only gates
      // signed-out requests, so a signed-in request passes through to the
      // router, which answers 404. The proxy must not add a redirect of its own.
      const req = new NextRequest("https://example.com/demo", { method: "GET" });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });

    it("authenticated user on /login DOES redirect away (not marketing-exempt)", async () => {
      // Sanity: prove the marketing-exempt branch is targeted, not a blanket
      // public-route skip. /login is public but NOT marketing-exempt — an
      // authenticated user bouncing back to /login must be redirected to
      // the default authenticated route.
      const req = new NextRequest(`https://example.com/login`, {
        method: "GET",
      });
      const res = await proxy(req);
      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).not.toBeNull();
      // Phase 199 (CD-07): the signed-in bounce falls back to the role-home
      // route, which /home then resolves by role. Pinned as a literal so a
      // retargeted constant cannot pass by comparing against itself.
      expect(new URL(location!).pathname).toBe("/home");
    });

    // Phase 199 (CD-02, CD-13): the signed-in bounce follows a safe `redirect`
    // and never an off-origin one. The proxy shares safeRedirectPath with the
    // login page and LoginForm; these pin the one rule through that refactor.
    it("authenticated user on /login?redirect=/compare lands on /compare", async () => {
      const req = new NextRequest(
        "https://example.com/login?redirect=/compare",
        { method: "GET" },
      );
      const res = await proxy(req);
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.origin).toBe("https://example.com");
      expect(location.pathname).toBe("/compare");
    });

    it.each([
      ["a query", "/compare?ids=a,b", "https://example.com/compare?ids=a,b"],
      ["dots and slashes in the query", "/a?/../..//b.example", "https://example.com/a?/../..//b.example"],
    ])(
      "authenticated user on /login with a redirect that has %s lands on that exact address",
      async (_label, wanted, address) => {
        const res = await proxy(
          new NextRequest(`https://example.com/login?redirect=${encodeURIComponent(wanted)}`),
        );
        expect(res.headers.get("location")).toBe(address);
      },
    );

    it.each([
      ["protocol-relative host", "//evil.example"],
      ["absolute URL", "https://evil.example"],
      ["backslash host", "/\\evil"],
      ["path that resolves to a double slash", "/a/..//b.example"],
      ["path that resolves to a framework address", "/a/../_next/data///b.example/x.json"],
    ])(
      "authenticated user on /login with a hostile redirect (%s) goes to the default route, never off-origin",
      async (_label, hostile) => {
        const req = new NextRequest(
          `https://example.com/login?redirect=${encodeURIComponent(hostile)}`,
          { method: "GET" },
        );
        const res = await proxy(req);
        expect(res.status).toBe(307);
        const location = new URL(res.headers.get("location")!);
        expect(location.origin).toBe("https://example.com");
        expect(location.pathname).toBe(ROLE_HOME_ROUTE);
      },
    );

    it("authenticated user on /forgot-password DOES redirect away (not bounce-exempt)", async () => {
      // 51-REVIEW: /forgot-password is public (anon must reach it) but NOT
      // bounce-exempt — an already-authed user there has no reason to request a
      // password reset, so they bounce to the dashboard exactly like /login and
      // /signup. (/reset-password IS exempt — pinned in the it.each above — so
      // the authed-recovery flow is not broken by this.)
      const req = new NextRequest(`https://example.com/forgot-password`, {
        method: "GET",
      });
      const res = await proxy(req);
      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).not.toBeNull();
      expect(new URL(location!).pathname).toBe("/home");
    });

    // Phase 206 (SESSIONLOOP, WR-01-R3). getSession() in the proxy reads only the
    // cookie, while the pages decide with getUser(). A revoked but unexpired
    // session, or an unreachable auth server, makes the two disagree. If the
    // proxy bounced on the cookie alone, `/` would go to `/home` and back to `/`,
    // and `/login?redirect=` would go to a guarded page and back, until the
    // browser gives up with too many redirects.
    describe("Phase 206 SESSIONLOOP: a session cookie the auth server refuses is not bounced", () => {
      const REFUSED_PATHS: readonly string[] = [
        "/",
        "/login",
        "/login?redirect=/discovery/crypto-sma",
        "/signup",
        "/forgot-password",
      ];
      const REFUSED_OUTCOMES: ReadonlyArray<readonly [string, unknown]> = [
        ["null user, no error", { data: { user: null }, error: null }],
        [
          "null user with an auth error (revoked session or unreachable auth server)",
          {
            data: { user: null },
            error: {
              name: "AuthSessionMissingError",
              message: "Auth session missing!",
            },
          },
        ],
      ];
      const REFUSED_CASES: ReadonlyArray<readonly [string, string, unknown]> =
        REFUSED_OUTCOMES.flatMap(([label, result]) =>
          REFUSED_PATHS.map((path) => [label, path, result] as const),
        );

      it.each(REFUSED_CASES)(
        "%s on %s: renders the page, no redirect",
        async (_label, path, result) => {
          getUser.mockResolvedValue(result);
          const req = new NextRequest(`https://example.com${path}`, {
            method: "GET",
          });
          const res = await proxy(req);
          expect(res.status).toBe(200);
          expect(res.headers.get("location")).toBeNull();
          expect(getUser).toHaveBeenCalledTimes(1);
        },
      );

      it("confirmed user on / is bounced to the role home", async () => {
        const req = new NextRequest("https://example.com/", { method: "GET" });
        const res = await proxy(req);
        expect(res.status).toBe(307);
        // Literal, never the constant: a retargeted constant must not pass by
        // comparing against itself.
        expect(new URL(res.headers.get("location")!).pathname).toBe("/home");
        expect(getUser).toHaveBeenCalledTimes(1);
      });

      it("confirmed user on /login?redirect=/discovery/crypto-sma lands on that page with the redirect param dropped", async () => {
        const req = new NextRequest(
          "https://example.com/login?redirect=/discovery/crypto-sma",
          { method: "GET" },
        );
        const res = await proxy(req);
        expect(res.status).toBe(307);
        const location = new URL(res.headers.get("location")!);
        expect(location.origin).toBe("https://example.com");
        expect(location.pathname).toBe("/discovery/crypto-sma");
        expect(location.searchParams.has("redirect")).toBe(false);
        expect(getUser).toHaveBeenCalledTimes(1);
      });

      // D-03: the auth round trip is paid only on the four bounced routes.
      // Signed-out requests are pinned by the anonymous describes, whose mocks
      // carry no getUser, so any call there throws.
      it.each(["/home", "/for-quants", "/factsheet/abc-123", "/reset-password", "/demo"])(
        "%s with a session never asks the auth server (D-03)",
        async (path) => {
          const req = new NextRequest(`https://example.com${path}`, {
            method: "GET",
          });
          const res = await proxy(req);
          expect(res.status).toBe(200);
          expect(res.headers.get("location")).toBeNull();
          expect(getUser).not.toHaveBeenCalled();
        },
      );
    });
  });
});

/**
 * Red-team invariant pins (audit-2026-05-07 RT4):
 *
 * 1. PUBLIC_ROUTES entries MUST NOT carry a trailing slash. The public-route
 *    predicate is `path === route || path.startsWith(route + "/")`. A
 *    typo-prone entry like `"/factsheet/"` (trailing slash) would make
 *    `route + "/"` compute as `/factsheet//` — failing the canonical
 *    `/factsheet/abc` match.
 * 2. The `path === route` exact-match branch is load-bearing: without it,
 *    `/factsheet` (no trailing component) would 307 to /login because
 *    `path.startsWith("/factsheet/")` is false for the bare path.
 *
 * We assert behavior via proxy() rather than importing PUBLIC_ROUTES to
 * avoid widening the export surface.
 */
describe("proxy public-route invariant (red-team RT4)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // The marketing-exempt sub-block above replaced the createServerClient
    // implementation with a session-returning shape. clearAllMocks() clears
    // .mock.calls/.mock.results but NOT mockImplementation — so we must
    // explicitly re-install the anonymous-session shape so the proxy sees
    // session=null in this block.
    const { createServerClient } = await import("@supabase/ssr");
    vi.mocked(createServerClient).mockImplementation(
      () =>
        ({
          auth: {
            getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
          },
        }) as unknown as ReturnType<typeof createServerClient>,
    );
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stub.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  });

  it("canonical /factsheet/:id stays public regardless of trailing slash drift", async () => {
    const req = new NextRequest(`https://example.com/factsheet/abc-123`, {
      method: "GET",
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("exact /factsheet (no trailing component) stays public", async () => {
    // Documents the `path === route` exact-match branch on the public-route
    // predicate — without it, `/factsheet` (no suffix) would redirect to
    // /login because `startsWith("/factsheet/")` requires the trailing
    // slash and `/factsheet` doesn't have one.
    const req = new NextRequest(`https://example.com/factsheet`, {
      method: "GET",
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
});
