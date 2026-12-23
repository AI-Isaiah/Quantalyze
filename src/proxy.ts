import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";
import { safeRedirectPath } from "@/lib/routing/role-home";
import { ROUTE_CONTRACT_MANIFEST } from "@/lib/routing/route-contract-manifest";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
// audit-2026-05-07 C-0144 + C-0150: `isAdmin(email)` is no longer used by
// the proxy gate (see admin-route block below). Page-level `isAdminUser` is
// the authoritative check.

// Phase 51 (NAV-03 / route-contract): /forgot-password + /reset-password are
// genuinely public auth routes. An anon user clicks "Forgot password?" on the
// login page (LoginForm) → must reach /forgot-password without a 307→login
// bounce (the #512 class — a self-referential dead loop that left password
// reset unreachable for logged-out users). /reset-password is reached WITH a
// recovery session (minted by /auth/callback from the email token), so it is
// also listed in isAuthBounceExempt below — otherwise the authed-recovery user
// would be bounced to the dashboard mid-reset. /forgot-password is NOT
// bounce-exempt: an already-authed user landing there bounces to the dashboard,
// matching /login + /signup.
const PUBLIC_ROUTES = ["/login", "/signup", "/forgot-password", "/reset-password", "/api/health", "/strategy", "/factsheet", "/api/factsheet", "/api/og/factsheet", "/browse", "/api/keys", "/api/trades", "/api/verify-strategy", "/api/alert-digest", "/portfolio-pdf", "/scenario-share", "/factsheet-share", "/api/benchmark/btc", "/legal", "/for-quants", "/api/for-quants-lead", "/security", "/contact", "/home"];
// 51-REVIEW (red-team): /api/health is a documented public liveness probe, but
// it was NOT in PUBLIC_ROUTES — the proxy session gate runs BEFORE the route
// handler, so an unauthenticated uptime/ops probe got 307→login instead of
// {ok:true}. The prior manifest note ("returns before the session gate matters")
// was inaccurate. getSession() is cookie-only (no network), so listing it here
// keeps the probe independent of any auth backend.
// Phase 170.3 (D-01, D-02): /api/og/factsheet is the share-preview card. The
// proxy session gate runs BEFORE the route handler, so cookie-less unfurlers
// (Slack, LinkedIn, X) got 307→login and no share ever showed a preview. Only
// this one route is public (not the whole /api/og tree): a future OG route has to opt in.
// The route's read is published-only (`withPublishedOnly`), so no unpublished
// data reaches an anonymous caller; an unpublished or unknown id renders the
// generic card.
const ADMIN_ROUTES = ["/admin", "/api/admin"];

// The first path segment of every page, moved page and handler. It only decides
// which message a signed-out visitor gets, never whether an address opens.
const KNOWN_ROOTS = new Set(
  ROUTE_CONTRACT_MANIFEST.flatMap((e) => [e.route, e.redirectFrom ?? e.route]).map(
    (route) => route.split("/")[1],
  ),
);

/**
 * Where a signed-out request for a wrong address is sent: nothing answers it, so
 * Next shows the not-found page. A folder that starts with an underscore is never
 * a route (Next's private folders).
 */
export const NO_SUCH_PAGE = "/_no-such-page";

export async function proxy(request: NextRequest) {
  // Vercel Cron orchestrator + manual ops POSTs to /api/cron/* arrive without
  // a session cookie. Each cron route handler self-authenticates with a
  // timing-safe `Authorization: Bearer ${CRON_SECRET}` compare. If we let
  // them fall through to the session check below, the proxy 307s them to
  // /login — which Vercel's cron pings see as a 200 on the login page,
  // so cron failures are silent. Bypass the session path entirely; the
  // route's own auth gate is the source of truth for cron access.
  if (request.nextUrl.pathname.startsWith("/api/cron/")) {
    return NextResponse.next({ request });
  }

  const supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Optimistic session check (cookie-only, no network call).
  // Authoritative getUser() should be called in server components/DAL.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  // Strict route matching: `path === route` handles exact matches and
  // `startsWith(route + "/")` handles nested routes. This prevents false
  // positives where `/legal` would accidentally match `/legalese`.
  const path = request.nextUrl.pathname;
  const isPublicRoute =
    path === "/" ||
    PUBLIC_ROUTES.some((route) => path === route || path.startsWith(route + "/"));

  // /auth/callback is where an email link (password recovery, signup
  // confirmation, email change) mints the session, so a signed-out caller is
  // its normal case. It stays out of PUBLIC_ROUTES so the signed-in bounce
  // below never applies to it, but the anon gate must let it through. Without
  // this, a signed-out click went to /login?code=..., whose Server Component
  // spent the code and could not set the session cookies, so /reset-password
  // had no session and the new password was never saved (PROD 2026-11-26).
  const isAuthCallbackRoute = path === "/auth/callback";

  const isApiRoute = path.startsWith("/api/");
  if (!session && !isPublicRoute && !isAuthCallbackRoute) {
    // A wrong address: a sign-in form would promise a page that does not exist.
    // The requested address is never passed on, so a real route that is missing
    // from the manifest says "not found" here and does not open.
    if (!KNOWN_ROOTS.has(path.split("/")[1])) {
      return NextResponse.rewrite(new URL(NO_SUCH_PAGE, request.url));
    }
    // A fetch follows a redirect and reads the login page as a 200, so a screen
    // says "saved" when nothing was. An API call gets a 401 it can recognise. A
    // browser that opens an API URL as a page (the alert email's link) sends
    // `Sec-Fetch-Mode: navigate`, which page scripts cannot set, and still goes
    // to the login page.
    if (isApiRoute && request.headers.get("sec-fetch-mode") !== "navigate") {
      return NextResponse.json(
        { error: "You are signed out. Sign in again.", code: "DASHBOARD_SIGNED_OUT" },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    const url = new URL("/login", request.url);
    // The sign-in page sends the reader on to this address and says why it is
    // asking. An API address is a machine's: nobody is sent back to it.
    if (!isApiRoute) {
      url.searchParams.set("redirect", path + request.nextUrl.search);
    }
    return NextResponse.redirect(url);
  }

  // Exclude routes from the logged-in redirect branch.
  //
  // Two intents here:
  //
  //   (a) Marketing surfaces (`/for-quants`, `/security`) — admins
  //       and founders viewing the public marketing pages while signed in,
  //       or sharing the landing page with a colleague, stay on the page
  //       instead of being bounced to the dashboard.
  //
  //   (b) Shared artifacts (`/factsheet/:id`, `/strategy/:id`, `/browse`,
  //       `/portfolio-pdf/:id`, `/scenario-share/:token`) — these live in
  //       PUBLIC_ROUTES so unauthed
  //       users following a shared link can render them, but authenticated
  //       users ALSO need to view them (a logged-in allocator clicking the
  //       "Factsheet" button on a strategy detail page must NOT be yanked
  //       back to /discovery/crypto-sma). Pre-2026-05-17 these were lumped
  //       into PUBLIC_ROUTES with no exemption, so authed users hit a
  //       silent redirect — symptom: factsheet button reroutes to discovery.
  //
  // The non-exempt public routes are `/login` and `/signup` — those SHOULD
  // bounce authed users back to the dashboard (no point seeing the login
  // form once you're in). The test at "authenticated user on /login DOES
  // redirect away" pins that intent.
  const isForQuantsRoute =
    path === "/for-quants" || path.startsWith("/for-quants/");
  const isSecurityRoute =
    path === "/security" || path.startsWith("/security/");
  // Phase 164.6.6.3.5 (D-01) — the one contact form. Every "use the contact
  // form" pointer lands here, signed in or not, so an authed user must stay.
  const isContactRoute =
    path === "/contact" || path.startsWith("/contact/");
  // Phase 199 (CD-07) — /home is the one server role-home redirect. It is public
  // so a signed-out visit reaches the page (which sends it to /) instead of a
  // proxy 307 to /login, and bounce-exempt so a signed-in GET stays on /home
  // for the page to redirect by role. Without the exemption the bounce below
  // would send /home to its own fallback and loop.
  const isHomeRoute = path === "/home" || path.startsWith("/home/");
  const isFactsheetRoute =
    path === "/factsheet" || path.startsWith("/factsheet/");
  const isStrategyRoute =
    path === "/strategy" || path.startsWith("/strategy/");
  const isBrowseRoute = path === "/browse" || path.startsWith("/browse/");
  // Phase 195 TRIM (D-03), 2026-11-07: `/portfolio-pdf/:id` is now the
  // retired-report landing (no data, no render token). It stays public and
  // bounce-exempt so a signed-in owner opening an old link also sees the
  // retired page instead of being sent to the dashboard.
  const isPortfolioPdfRoute =
    path === "/portfolio-pdf" || path.startsWith("/portfolio-pdf/");
  const isLegalRoute = path === "/legal" || path.startsWith("/legal/");
  const isScenarioShareRoute =
    path === "/scenario-share" || path.startsWith("/scenario-share/");
  // Phase 164 (SHARE-01) — the tokenized factsheet recipient lane, plus its
  // `/factsheet-share/gone` 410 sibling. The existing "/factsheet" PUBLIC_ROUTES
  // entry does NOT cover this: matching is exact-or-`route + "/"`, and
  // "/factsheet-share" is neither "/factsheet" nor prefixed by "/factsheet/".
  // Bounce-exempt because an AUTHED owner opening their own share link (the
  // first thing anyone does after clicking Copy Link) would otherwise be 307'd
  // to the dashboard and never see the page they just shared.
  const isFactsheetShareRoute =
    path === "/factsheet-share" || path.startsWith("/factsheet-share/");
  // /reset-password is public (anon can render the "request a new link"
  // affordance) BUT is reached in the normal flow WITH a recovery session that
  // /auth/callback mints from the email token — so an authed user there must
  // STAY to set their new password, not bounce to the dashboard. /forgot-password
  // is deliberately NOT exempt: an already-authed user there bounces to the
  // dashboard, matching /login + /signup.
  const isResetPasswordRoute =
    path === "/reset-password" || path.startsWith("/reset-password/");
  const isAuthBounceExempt =
    isForQuantsRoute ||
    isSecurityRoute ||
    isContactRoute ||
    isHomeRoute ||
    isFactsheetRoute ||
    isStrategyRoute ||
    isBrowseRoute ||
    isPortfolioPdfRoute ||
    isLegalRoute ||
    isScenarioShareRoute ||
    isFactsheetShareRoute ||
    isResetPasswordRoute;
  if (session && isPublicRoute && !isApiRoute && !isAuthBounceExempt) {
    // Phase 206 (SESSIONLOOP, WR-01-R3): getSession() above is cookie-only, so a
    // revoked but unexpired session still looks signed in here. The pages decide
    // with getUser(), so the bounce confirms the same way. Without that, the
    // stale cookie loops `/` to `/home` and `/login?redirect=` to a guarded page
    // and back. A null user or an error falls through so the page renders; the
    // proxy itself does not clear the cookie or sign the user out (D-02). This
    // is the only route set that pays the network round trip, and every other
    // route stays cookie-only (D-03).
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const safePath =
        safeRedirectPath(request.nextUrl.searchParams.get("redirect")) ??
        ROLE_HOME_ROUTE;
      // `safePath` can carry a query (`/compare?ids=...`), so it is resolved as
      // an address, the way `safeRedirectPath` judged it. Written into
      // `pathname`, its `?` would be escaped.
      return NextResponse.redirect(new URL(safePath, request.url));
    }
  }

  // audit-2026-05-07 C-0144 + C-0150: the previous proxy-level email-only
  // check redirected any admin whose email did NOT match ADMIN_EMAIL away
  // from /admin/* — locking out DB-admins whose profiles.is_admin=TRUE but
  // whose email isn't in the env var (the exact "DB-only admin" persona the
  // RBAC refactor was supposed to protect). The proxy now does NOT enforce
  // admin status: page-level `isAdminUser` is the authoritative gate
  // (matches RLS) and reliably returns 403 for non-admins. We accept the
  // cost of one DB call to load the page-level gate for non-admin probes;
  // the alternative (proxy DB call) trades one cost for another and adds
  // proxy-level Supabase coupling. The matching-ADMIN_EMAIL fast-pass is
  // gone — if it's needed back later, add it as a positive allowlist (fast
  // pass through), never as a deny.
  // `ADMIN_ROUTES` retained for future use (e.g. logging an access-attempt
  // probe at the proxy level without changing the response).
  void ADMIN_ROUTES;

  return supabaseResponse;
}

export const config = {
  matcher: [
    // Skip Next internal assets, favicon, common image extensions, and the
    // specific static documents the marketing surface depends on (RFC 9116
    // security.txt + the downloadable security packet PDF). The .txt bypass is
    // intentionally scoped to (security.txt|robots.txt) — a broad `.*\.txt$`
    // pattern would let any unknown .txt path bypass auth. /unknown.txt stays
    // guarded after this change. /sitemap.xml is skipped the same way (Phase 314): without
    // it a crawler was sent to /login. Next.js 16 rejects capturing groups in the
    // matcher source, so the alternation uses the non-capturing `(?:…)` form.
    "/((?!_next/static|_next/image|favicon.ico|\\.well-known/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|pdf)$|(?:security|robots)\\.txt$|sitemap\\.xml$).*)",
  ],
};
