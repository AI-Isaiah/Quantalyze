/**
 * Phase 13 / Plan 13-01 / DISCO-01 — Watchlist e2e contract.
 *
 * Proves the cross-stack guarantee: an allocator can star a strategy, reload
 * the page, and see it persisted in `user_favorites` (migration 024) via the
 * PUT /api/watchlist/[strategyId] route.
 *
 * AUDIT-2026-05-07 (cluster C) hardening:
 *  - Replaces the previously committed hardcoded shared demo
 *    account with a per-run seeded allocator via `seedTestAllocator()`.
 *    Spec is `test.skip`'d when `TEST_SUPABASE_*` env is missing (matches
 *    sister `discovery-hide-examples-default.spec.ts`). The shared account
 *    pattern caused state pollution across CI shards and meant a CI-only
 *    failure mode (cred rotation) was indistinguishable from a real
 *    regression.
 *  - Cleanup uses `test.afterAll` + admin `deleteUser` (FK CASCADE removes
 *    `user_favorites` rows automatically per migration 024). The previous
 *    cleanup gated on `.isVisible().catch(()=>false)` silently skipped on
 *    any earlier assertion failure or StarToggle aria-label drift, leaking
 *    starred rows across runs.
 *  - `waitForResponse` predicates match on URL+method only (no status filter).
 *    Status is asserted separately so a 401/500 surfaces the real status
 *    code instead of timing out after 30s with a generic "Timeout exceeded".
 *  - Adds two new tests required by the e2e/all-user-groups rule
 *    (`feedback_e2e_all_user_groups`):
 *      (a) unauthenticated PUT is bounced to /login (307) by the proxy
 *          session gate before the route runs — public path coverage.
 *      (b) user-B cannot read user-A's favorites via GET — RLS proof,
 *          the entire reason the table is RLS-scoped.
 *  - Reload assertion polls via `expect(...).toBeVisible({ timeout })`
 *    instead of synchronous expect, so a hydration-delay failure is
 *    distinguishable from a state-not-persisted failure.
 */

import { test, expect } from "./helpers/hydration-guard";
import { createClient } from "@supabase/supabase-js";
import {
  seedBridgeCandidate,
  seedTestAllocator,
  type SeededStrategy,
} from "./helpers/seed-test-project";
import {
  cleanupTestAllocator,
  cleanupTestStrategy,
} from "./helpers/cleanup-test-project";
import { SELECTORS, type E2EPage } from "./helpers/discovery-selectors";
import { isPostLoginPath } from "./helpers/login";

const HAS_SEED_ENV =
  !!process.env.TEST_SUPABASE_URL &&
  !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

async function loginViaForm(
  page: E2EPage,
  email: string,
  password: string,
): Promise<void> {
  // H-1040: selectors centralized in helpers/discovery-selectors.ts so a
  // login-form rename rots one place (and fails the AuthForms unit test)
  // rather than four copy-pasted spec literals.
  await page.goto("/login");
  await page.fill(SELECTORS.loginEmail, email);
  await page.fill(SELECTORS.loginPassword, password);
  await page.click(SELECTORS.loginSubmit);
  // Phase 199: an allocator lands on /allocations, not Discovery; the specs below
  // navigate to Discovery themselves.
  await page.waitForURL((url) => isPostLoginPath(url.pathname), {
    timeout: 15000,
  });
}

test.describe("DISCO-01 watchlist", () => {
  test.skip(
    !HAS_SEED_ENV,
    "discovery-watchlist: TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY " +
      "not wired — spec authored but CI-skip per Plan 13-02 / 13-05 fallback " +
      "pattern. See e2e/helpers/seed-test-project.ts.",
  );

  let userAId: string | undefined;
  let userAEmail: string;
  let userAPassword: string;
  let userBId: string | undefined;
  let userBEmail: string;
  let userBPassword: string;
  let seededStrategy: SeededStrategy | undefined;

  test.beforeAll(async () => {
    // Seed both users AND a published strategy serially.
    //
    // audit-2026-05-07 SPECIALIST-testing e2e/discovery-watchlist.spec.ts:110 —
    // the previous beforeAll did NOT seed a strategy, so the spec
    // silently skipped the happy-path test on every clean test DB
    // (`test.skip(tableRowCount === 0, …)`). That made the cross-stack
    // PUT → reload → persist contract structurally unverifiable in CI.
    //
    // audit-2026-05-07 SPECIALIST-red-team `parallel-seed-burst` — the
    // previous `Promise.all([...])` fired three admin.auth.createUser
    // calls per worker (×4 workers ≈ 12 concurrent) within ~50ms.
    // Supabase auth-admin endpoints rate-limit createUser bursts and
    // `e2e-onboarding-${Date.now()}` resolves at millisecond
    // granularity, so two parallel calls in the same tick could collide
    // on the unique email constraint and 409 the entire beforeAll.
    // Serializing costs ~240ms vs ~80ms parallel — invisible next to
    // a single PDF render — and removes the burst entirely. The email
    // helper now also includes a Math.random suffix as belt-and-braces.
    //
    // audit-2026-05-07 SPECIALIST-red-team
    // `seed-strategy-missing-category` — seedBridgeCandidate now
    // accepts a `categorySlug` so the seeded strategy actually carries
    // a `category_id` matching `/discovery/crypto-sma`'s slug filter
    // (`getStrategiesByCategory` uses an inner-join on
    // `discovery_categories.slug`). Without this the row would never
    // render in the discovery table, and the happy-path star button
    // assertion would 30s-timeout while the RLS-leak detector could
    // not see a real leak.
    const seedA = await seedTestAllocator();
    const seedB = await seedTestAllocator();
    const strategy = await seedBridgeCandidate({ categorySlug: "crypto-sma" });
    userAId = seedA.userId;
    userAEmail = seedA.email;
    userAPassword = seedA.password;
    userBId = seedB.userId;
    userBEmail = seedB.email;
    userBPassword = seedB.password;
    seededStrategy = strategy;
  });

  test.afterAll(async () => {
    // FK CASCADE on auth.users.id removes user_favorites rows when the
    // user is deleted (migration 024 line 30). Cleanup is best-effort:
    // any failure is logged in cleanupTestAllocator() and does not fail
    // the spec, per the helper's contract.
    if (userAId) await cleanupTestAllocator(userAId);
    if (userBId) await cleanupTestAllocator(userBId);
    if (seededStrategy) await cleanupTestStrategy(seededStrategy);
  });

  test("watchlist toggle persists across reload", async ({ page }) => {
    await loginViaForm(page, userAEmail, userAPassword);

    // audit-2026-05-07 SPECIALIST-red-team `seed-strategy-missing-category` —
    // before clicking into /discovery/crypto-sma, verify the seeded
    // strategy is structurally queryable by the inner-join filter that
    // backs the page. If the row is missing here (regressed category_id,
    // RLS hiding it from authenticated allocators, etc.) the spec fails
    // with a precise diagnosis instead of a 30s star-button timeout
    // chasing an empty-row table.
    expect(
      seededStrategy?.categorySlug,
      "seededStrategy.categorySlug missing — seedBridgeCandidate did not " +
        "resolve a discovery_categories.slug, /discovery/crypto-sma will " +
        "render zero rows",
    ).toBe("crypto-sma");
    expect(
      seededStrategy?.categoryId,
      "seededStrategy.categoryId missing — strategy was inserted with " +
        "category_id=NULL, getStrategiesByCategory inner-join filters it out",
    ).toBeTruthy();

    await page.goto("/discovery/crypto-sma");
    // beforeAll seeded one published strategy with the matching
    // category_id, so the table MUST render the seeded row. A zero-row
    // state here is a real regression (e.g. the published-status filter
    // regressed, or RLS hid the row from an authenticated allocator,
    // or `discovery_categories!inner(slug)` was widened to a left-join
    // and a different category accidentally won) — NOT a "skip me,
    // no data" condition.
    // audit-2026-05-07 SPECIALIST-testing fix:
    // e2e/discovery-watchlist.spec.ts:110 — the previous test.skip on
    // tableRowCount === 0 silently masked the entire happy-path
    // assertion on every clean test DB.
    await page.waitForSelector(SELECTORS.tableRows, { timeout: 15000 });
    // audit-2026-05-21 PR #236 anchor-element pattern — select the
    // specific row that contains the seeded strategy's factsheet
    // anchor (`/factsheet/${strategyId}`) rather than `.first()`.
    // PR #236 demonstrated that `tbody.allTextContents()` + regex
    // concatenates per-row text and produces brittle assertions; the
    // safer pattern is to query a stable anchor element by href and
    // navigate up to its row. If a future shard, parallel run, or
    // unclean DB leaves an extra published row, `.first()` would
    // bind to the wrong row and either time out on the star button
    // or silently star a row from a prior run.
    const strategyId = seededStrategy!.strategyId;
    const seededRow = page
      .locator(SELECTORS.tableRows)
      .filter({
        has: page.locator(`a[href^="/factsheet/${strategyId}?"]`),
      });
    await expect(
      seededRow,
      "discovery table did not render the seeded strategy " +
        `(strategyId=${strategyId}) — published-filter, RLS, ` +
        "or discovery_categories.slug inner-join regression",
    ).toBeVisible({ timeout: 10000 });
    // Phase 196 / ROUTE-04 (D-01): the row's link says where it came from, so the
    // factsheet can offer "Back to Discovery" to this category.
    await expect(
      seededRow.locator(`a[href^="/factsheet/${strategyId}?"]`).first(),
      "the discovery row's factsheet link carries no from=discovery&cat=crypto-sma origin",
    ).toHaveAttribute("href", `/factsheet/${strategyId}?from=discovery&cat=crypto-sma`);
    // Belt-and-braces: the seeded strategy's star button must actually
    // exist on the targeted row. If the row rendered but StarToggle
    // failed to hydrate, this surfaces the structural failure with the
    // strategyId in the diagnostic.
    const starButton = seededRow.locator(SELECTORS.starAddButton).first();
    await expect(
      starButton,
      `seeded row (strategyId=${strategyId}) has no watchlist star button — ` +
        "StarToggle render regression",
    ).toBeVisible({ timeout: 10000 });

    // 1. Click the FIRST row's star (unstarred → starred). Match the
    // PUT request on URL+method only — asserting status separately so a
    // non-200 surfaces the real status code instead of a 30s timeout.
    const starredResponsePromise = page.waitForResponse(
      (r) =>
        r.url().includes("/api/watchlist/") && r.request().method() === "PUT",
    );
    await starButton.click();
    const starredResponse = await starredResponsePromise;
    expect(
      starredResponse.status(),
      `PUT /api/watchlist failed — body=${await starredResponse.text().catch(() => "<unreadable>")}`,
    ).toBe(200);

    // 2. Reload and confirm the star is still filled (server-persisted).
    // Use a polling expect on the aria-label so a hydration delay is
    // distinguishable from a state-not-persisted regression — the
    // previous synchronous expect raced StarToggle hydration. Target
    // the row by factsheet href (PR #236 pattern) so an unrelated
    // first row from prior runs cannot mask the assertion.
    await page.reload();
    await page.waitForSelector(SELECTORS.tableRows, { timeout: 15000 });
    const seededRowAfterReload = page
      .locator(SELECTORS.tableRows)
      .filter({
        has: page.locator(`a[href^="/factsheet/${strategyId}?"]`),
      });
    await expect(
      seededRowAfterReload.locator(SELECTORS.starRemoveButton),
      "StarToggle did not persist 'starred' state across reload",
    ).toBeVisible({ timeout: 5000 });

    // 3. The My watchlist tab badge must read exactly "1". Use the
    // dedicated `[data-testid="watchlist-count-badge"]` element from
    // WatchlistTabs.tsx so a substring match like
    // `toContainText("1")` can't false-pass on a future count of 11,
    // 100, etc. — PR #236 anchor-element principle applied to the
    // badge text.
    const watchTab = page.getByRole("tab", { name: /My watchlist/ });
    const watchTabBadge = watchTab.getByTestId("watchlist-count-badge");
    await expect(
      watchTabBadge,
      "My watchlist tab badge missing — WatchlistTabs.tsx render " +
        "regression or count is zero (badge is conditional on count > 0)",
    ).toHaveText("1", { timeout: 5000 });

    // 4. Clicking My watchlist filters to exactly the seeded row.
    // Assert by the seeded factsheet anchor (not `.toHaveCount(1)`) so
    // a parallel-shard pollution or unclean DB cannot make the test
    // pass against an unrelated starred row.
    await watchTab.click();
    await expect(
      page.locator(`table tbody tr a[href^="/factsheet/${strategyId}?"]`),
      "My watchlist tab did not filter to the seeded row — server-side " +
        "user_favorites scope regression or hydration race",
    ).toBeVisible({ timeout: 5000 });
    await expect(page.locator(SELECTORS.tableRows)).toHaveCount(1);
  });

  test("unauthenticated PUT to /api/watchlist is bounced to /login by the proxy session gate before the route runs", async ({
    request,
    baseURL,
  }) => {
    // This is the public/anon coverage required by feedback_e2e_all_user_groups:
    // the RLS-scoped watchlist endpoint MUST reject unauthenticated requests
    // before doing any work.
    //
    // WHICH guard answers: src/proxy.ts. `/api/watchlist` is not in
    // PUBLIC_ROUTES, so the proxy's session gate answers a cookie-less request
    // with a 307 to /login BEFORE the route handler runs. The route's own
    // `if (!user) return 401` guard is therefore unreachable for an anonymous
    // caller; it stays proven by
    // src/app/api/watchlist/[strategyId]/route.test.ts. A 401 here would mean
    // the proxy gate stopped running for this path (e.g. `/api/watchlist` was
    // added to PUBLIC_ROUTES), and a 2xx means the request was followed to the
    // login page, which is why redirects are switched off below.
    //
    // We use a syntactically-valid UUID so the failure can only come
    // from the auth gate, not a 400 on malformed input.
    const someStrategyId = "cccccccc-0001-4000-8000-000000000001";
    // audit-2026-05-07 SPECIALIST-red-team
    // `e2e/discovery-watchlist.spec.ts:178:csrf-precedes-auth` —
    // assertSameOrigin runs BEFORE the auth check, so an env where
    // NEXT_PUBLIC_VERCEL_URL is not exposed at build-time (Playwright's
    // baseURL is then not in ALLOWED_HOSTS) would produce 403, masking
    // the auth-guard regression we actually want to detect. Explicitly
    // setting Origin to the baseURL decouples this assertion from CSRF env
    // wiring.
    const origin = baseURL ?? process.env.PLAYWRIGHT_BASE_URL ?? "";
    const res = await request.put(`/api/watchlist/${someStrategyId}`, {
      data: { action: "add" },
      headers: origin ? { origin } : undefined,
      maxRedirects: 0,
    });
    expect(
      res.status(),
      "anonymous PUT /api/watchlist was not answered by the proxy session " +
        "gate with a 307 to /login — the PUBLIC_ROUTES gate no longer covers " +
        "this path",
    ).toBe(307);
    expect(
      new URL(
        res.headers()["location"] ?? "",
        origin || "http://localhost:3000",
      ).pathname,
      "the proxy session gate redirected the anonymous PUT somewhere other than /login",
    ).toBe("/login");
  });

  test("user-B cannot read user-A's favorites (RLS proof)", async ({
    page,
  }) => {
    // Per feedback_e2e_all_user_groups + migration 024 RLS contract, a
    // second allocator MUST NOT be able to read the first allocator's
    // watchlist rows. This is the RLS proof — without a second user the
    // entire RLS scope of user_favorites is untested.
    //
    // Strategy: seed a favorite row server-side for user-A via the admin
    // client, then log in as user-B in the browser and assert the GET
    // /api/watchlist/me path (or the StrategyTable watchlist column)
    // shows zero rows. Falls back to a direct REST query with user-B's
    // anon JWT if no in-app surface exists.
    const url = process.env.TEST_SUPABASE_URL!;
    const serviceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY!;
    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Use the strategy seeded in beforeAll. Prior implementation queried
    // for any published strategy and skipped when none existed — that
    // skip silently hid the RLS proof on every clean test DB.
    // audit-2026-05-07 SPECIALIST-testing fix:
    // e2e/discovery-watchlist.spec.ts:208 — beforeAll now guarantees a
    // seeded strategy, so this test always runs.
    expect(
      seededStrategy,
      "seededStrategy missing — beforeAll did not seed a published strategy",
    ).toBeDefined();
    const strategyId = seededStrategy!.strategyId;

    // Insert a favorite row for user-A directly (bypasses the RLS-scoped
    // PUT route because we want to seed cross-user state without going
    // through user-A's session).
    const { error: insertError } = await admin
      .from("user_favorites")
      .upsert(
        { user_id: userAId!, strategy_id: strategyId },
        { onConflict: "user_id,strategy_id" },
      );
    expect(
      insertError,
      `seed user-A favorite failed: ${insertError?.message}`,
    ).toBeNull();

    // audit-2026-05-07 SPECIALIST-red-team
    // `rls-masked-by-explicit-filter` — the previous UI-based RLS
    // proof was indirect: `getMyWatchlist(userBId)` applies an explicit
    // `.eq('user_id', userBId)` filter (src/lib/queries.ts:2554) on
    // top of RLS. If RLS leaked, the explicit filter would still hide
    // user-A's row, so the My watchlist tab badge would stay empty for
    // user-B and the spec would pass with the RLS policy actually
    // broken. The leak only surfaces when BOTH the server-side
    // user_id filter AND the RLS policy regress simultaneously — a
    // coincidence, not the canonical RLS-leak shape.
    //
    // Bind the RLS proof DIRECTLY: sign in as user-B against the
    // Supabase auth endpoint to mint a user-scoped JWT, then issue a
    // bare `SELECT * FROM user_favorites` against PostgREST with that
    // JWT. NO `.eq('user_id', userBId)` filter is applied client-side
    // — the only thing that can return zero rows is the RLS policy
    // `auth.uid() = user_id` (migration 024). A leak surfaces here
    // even if every server-side filter is intact.
    const anonKey = process.env.TEST_SUPABASE_ANON_KEY;
    // A missing anon key is a FAILURE, never a skip: this bare SELECT is the
    // only e2e proof that RLS scopes user_favorites.
    expect(
      anonKey,
      "TEST_SUPABASE_ANON_KEY missing - the primary RLS proof cannot run",
    ).toBeTruthy();
    const userBClient = createClient(url, anonKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInErr } =
      await userBClient.auth.signInWithPassword({
        email: userBEmail,
        password: userBPassword,
      });
    expect(
      signInErr,
      `user-B signInWithPassword failed: ${signInErr?.message}`,
    ).toBeNull();
    // Bare SELECT — no client-side filter. Only RLS can scope this.
    const { data: leakRows, error: leakErr } = await userBClient
      .from("user_favorites")
      .select("user_id, strategy_id");
    expect(
      leakErr,
      `user-B SELECT user_favorites failed: ${leakErr?.message}`,
    ).toBeNull();
    // RLS contract: user-B's session may ONLY see rows where
    // user_id = userBId. user-A's seeded row MUST NOT appear.
    const aRowsVisibleToB = (leakRows ?? []).filter(
      (r) => r.user_id === userAId,
    );
    expect(
      aRowsVisibleToB,
      `user-B's session sees ${aRowsVisibleToB.length} of user-A's ` +
        `user_favorites rows — RLS LEAK on migration 024 policy`,
    ).toHaveLength(0);
    await userBClient.auth.signOut();

    // Belt-and-braces UI assertion. Coincidence requirement: this only
    // fires when BOTH the explicit user_id filter AND RLS regress.
    // The direct-bind check above is the primary RLS-leak detector;
    // this stays as cross-layer confirmation.
    await loginViaForm(page, userBEmail, userBPassword);
    await page.goto("/discovery/crypto-sma");

    // Wait for the table or empty state.
    await Promise.race([
      page.waitForSelector(SELECTORS.tableRows, { timeout: 15000 }),
      page.waitForSelector("text=/no strategies/i", { timeout: 15000 }),
    ]);

    // Per `WatchlistTabs` (src/components/strategy/WatchlistTabs.tsx) the
    // "My watchlist" `TabsTrigger` is ALWAYS rendered; only the
    // `data-testid="watchlist-count-badge"` span nested inside it is
    // conditional on `count > 0`. So user-B (zero favorites) sees the tab present
    // with no digit in its text; the plain text is literally
    // "My watchlist". A leaked count would surface as a digit anywhere
    // in the tab text.
    //
    // audit-2026-05-07 SPECIALIST-testing fix:
    // e2e/discovery-watchlist.spec.ts:244 — previously both assertions
    // were guarded by `if (await watchTab.isVisible().catch(() => false))`.
    // If the tab were ever conditionally suppressed (refactor, render
    // bug), both RLS-leak assertions would silently no-op and the test
    // would pass with ZERO assertions actually firing. Inverted to assert
    // the tab IS visible first, so a hidden tab is an explicit failure.
    const watchTab = page.getByRole("tab", { name: /My watchlist/ });
    await expect(
      watchTab,
      "My watchlist tab not visible — render regression masks the entire " +
        "RLS-leak assertion. Tab is always rendered per WatchlistTabs.tsx.",
    ).toBeVisible();
    const tabText = (await watchTab.textContent()) ?? "";
    // Any digit anywhere in the tab text indicates a leaked count.
    // Stricter than `/\b1\b/` — covers leaks of size 1, 2, 11, 100, etc.
    expect(
      tabText.replace(/\s+/g, " ").trim(),
      `user-B sees a count digit in My watchlist tab text — RLS LEAK ` +
        `of user-A's favorites (expected exactly "My watchlist", got "${tabText}")`,
    ).not.toMatch(/\d/);

    // Belt-and-braces: click into the My watchlist tab and assert the
    // resulting table is empty. If RLS leaked, user-B would see user-A's
    // favorited strategy here.
    await watchTab.click();
    // If the table renders rows under "My watchlist" for user-B, RLS
    // has leaked. The expected state is the "no strategies" empty
    // state OR an empty tbody.
    const watchlistRowCount = await page
      .locator(SELECTORS.tableRows)
      .count();
    expect(
      watchlistRowCount,
      "user-B sees rows under My watchlist — RLS LEAK",
    ).toBe(0);

    // Cleanup the seeded row so the next run starts clean. cleanupTestAllocator
    // handles CASCADE in afterAll, but explicit row cleanup is faster
    // and survives if the user delete is best-effort.
    await admin
      .from("user_favorites")
      .delete()
      .eq("user_id", userAId!)
      .eq("strategy_id", strategyId);
  });
});

/**
 * H-1058 (pr-test-analyzer): the four discovery specs all sign in as a single
 * allocator. Per feedback_e2e_all_user_groups the public/anon path must also
 * be covered — specifically that the PUBLIC /browse surface HIDES the
 * allocator-only watchlist controls (star column, Customize cog, My watchlist
 * tab). StrategyTable.tsx gates all of these on `userId !== undefined`
 * (showStarColumn = userId !== undefined at :327; the Customize/My-Watchlist
 * chrome at :552 is `userId !== undefined && (...)`). The public /browse/[slug]
 * route (src/app/browse/[slug]/page.tsx) renders <StrategyTable> with NO userId
 * prop, so an anon visitor must see none of these. Previously this branch was
 * only covered by a unit test (StrategyTable.test.tsx Case 2) and never live in
 * the browser, so a regression that passed a userId (or dropped the
 * `userId !== undefined` guard) on the public path would ship undetected.
 *
 * This block is deliberately NOT gated on TEST_SUPABASE_* seed env — /browse is
 * a PUBLIC_ROUTES entry (src/proxy.ts:7), needs no login and no seeded role,
 * only the dev server.
 */
test.describe("DISCO-01 watchlist — public/anon path (no allocator chrome)", () => {
  test("anonymous /browse/[slug] hides star toggles, Customize cog, and My watchlist tab", async ({
    page,
  }) => {
    // Visit the public category page as an unauthenticated user. proxy.ts
    // keeps /browse public, so there is NO redirect to /login here — a
    // redirect would itself be a public-path regression.
    const resp = await page.goto("/browse/crypto-sma");
    expect(
      resp?.status() ?? 0,
      "/browse/crypto-sma did not return a non-error status for an anon " +
        "user — public route regression (proxy PUBLIC_ROUTES dropped /browse)",
    ).toBeLessThan(400);
    await expect(
      page,
      "anon visit to /browse/crypto-sma redirected to /login — the public " +
        "browse path must stay reachable without auth",
    ).not.toHaveURL(/\/login/);

    // The page may legitimately have zero published rows on a clean DB, so we do
    // NOT require a seeded row. But every assertion below is an ABSENCE check, and
    // an absence check passes vacuously on a page that rendered an error or
    // nothing at all (the userId-gated chrome never mounts there). So first
    // assert a POSITIVE render: StrategyTable's tbody holds either a strategy
    // row or its explicit "No strategies match your filters." row, and the root
    // error boundary holds neither. Phase 244 SFH-M1.
    await expect(
      page.getByRole("heading", { name: "This page could not be loaded" }),
      "anon /browse/crypto-sma rendered the root error boundary, so the " +
        "absence checks below would pass without the table ever mounting",
    ).toHaveCount(0);
    await expect(
      page.locator(SELECTORS.tableRows).first(),
      "anon /browse/crypto-sma rendered no strategy table row and no " +
        "'No strategies match your filters' row — the page did not render the " +
        "table, so the absence checks below would be vacuous",
    ).toBeVisible({ timeout: 15000 });

    // 1. No star/watchlist toggle anywhere on the public page. The star
    //    column is rendered ONLY when userId !== undefined (StrategyTable
    //    :327). If a regression passes a userId on the public path, or drops
    //    the guard, these buttons appear and this assertion fails.
    await expect(
      page.locator(SELECTORS.starAddButton),
      "anon /browse shows an 'add to watchlist' star button — StrategyTable " +
        "rendered the userId-gated star column for a logged-out user " +
        "(showStarColumn = userId !== undefined regression)",
    ).toHaveCount(0);
    await expect(
      page.locator(SELECTORS.starRemoveButton),
      "anon /browse shows a 'remove from watchlist' star button — userId-gated " +
        "star column leaked onto the public path",
    ).toHaveCount(0);

    // 2. No Customize cog (StrategyTable :552 renders it only for userId).
    await expect(
      page.locator(SELECTORS.customizeCog),
      "anon /browse shows the Customize cog — allocator-only discovery " +
        "controls leaked onto the public path",
    ).toHaveCount(0);

    // 3. No "My watchlist" tab (WatchlistTabs is part of the userId-gated
    //    chrome). A logged-out browser must never see a personal-watchlist
    //    surface.
    await expect(
      page.getByRole("tab", { name: /My watchlist/ }),
      "anon /browse shows a 'My watchlist' tab — personal watchlist surface " +
        "leaked to a logged-out user",
    ).toHaveCount(0);
  });
});
