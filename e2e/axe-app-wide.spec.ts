/**
 * Phase 48 / A11Y-01 — app-wide axe WCAG-AA matrix (route × viewport).
 *
 * ONE parametrized spec that extends the WCAG-AA axe gate from the 5 focused
 * per-route specs (composer-axe / discovery-axe / wizard-axe /
 * admin-csv-status-axe — all LEFT IN PLACE) to ALL primary routes scanned at
 * BOTH Desktop (1280×800) and a mobile viewport (375×812, Assumption A3):
 *
 *   PUBLIC (run UNSEEDED, no skip): /, /security, /contact, /for-quants, /browse
 *   AUTHED (HAS_SEED_ENV self-skip): /allocations, /factsheet/[id],
 *           /discovery/[slug], /strategies/new/wizard
 *   EMBEDDED-FACTSHEET (HAS_SEED_ENV self-skip, scoped serious+critical):
 *           /allocations?tab=scenario (the composer surface that FOLDS the real
 *           factsheet body — composer-axe GUARD-03 precedent, L208-212)
 *
 * STRICT vs SCOPED (D-Area-3, RESEARCH Assumption A2):
 *   - Standalone routes (public + the authed standalone routes ABOVE, including
 *     standalone /factsheet/[id], strict since Phase 196 replaced the retired
 *     /strategy/[id]/v2 row; the focused specs already prove it green with ALL impacts) stay STRICT:
 *     expect(results.violations).toEqual([]).
 *   - ONLY the EMBEDDED factsheet on the composer surface uses the scoped
 *     serious+critical filter — the composer page-level <main> legitimately
 *     nests the factsheet's own complementary/region landmarks, so the
 *     page-level landmark BEST-PRACTICE rules (all "moderate") fire on that
 *     legitimate nesting. Every rule still RUNS (NO rule disabled); only
 *     serious/critical gate. This mirrors composer-axe.spec.ts:208-212 exactly.
 *
 * Anti-false-green (W-02 / Pitfall 4): every analyze() is gated behind an
 * HTTP<400 check + a visible-anchor assertion so a blank/404/login page fails
 * loud, not hollow-zero.
 *
 * CI WIRING (public-only): the public describe runs UNSEEDED and this spec is
 * wired ONLY into the ci.yml UNSEEDED Playwright list — its public route ×
 * viewport matrix is the green, hermetic deliverable. The authed + embedded
 * describes are HAS_SEED_ENV-gated and self-skip without seed env, so they are
 * DORMANT in CI by design: the seeded MA-8 invocation shares ONE test database
 * across all specs and is NOT hermetic for a broad authed seeding matrix —
 * running this spec there regressed three other behaviours (it published a
 * non-example strategy into the crypto-sma category that
 * discovery-hide-examples-default asserts is empty; its public rows re-ran
 * against the real-test-Supabase rebuild and 500'd the since-retired demo
 * page; and the polluted DB produced spurious wizard axe findings the focused wizard-axe — same surface,
 * same rules — does NOT see). Authed-route a11y stays covered by the focused
 * MA-8 axe specs (discovery-axe / composer-axe / wizard-axe).
 * Re-enabling the authed/mobile rows needs a hermetic per-spec seeded DB (TODO),
 * NOT the shared MA-8 invocation. The describes below are retained for that.
 */
import { test, expect } from "./helpers/hydration-guard";
import { buildAxe } from "./helpers/axe";
import { isPostLoginPath } from "./helpers/login";
import { openFullFactsheet, openMoreRiskFigures } from "./helpers/open-advanced";
import {
  seedTestAllocator,
  seedStrategyWithHistory,
  seedBridgeCandidate,
  seedAumBreakdownBook,
  cleanupStrategiesByNamePrefix,
  insertApiKeyViaRpc,
} from "./helpers/seed-test-project";
// VERIFY-02 hermetic teardown — the crypto-sma discovery seed below is the ONE
// cross-spec-dangerous row (discovery-hide-examples-default.spec.ts asserts the
// crypto-sma category is EMPTY on first paint; the v1.3 attempt left this seed
// around and regressed that spec). getCleanupAdmin returns the SAME prod-safe
// service-role admin client the seed/cleanup helpers use — it carries
// assertNotProductionSupabaseUrl / assertSupabaseServiceRoleKey, so it ONLY ever
// targets the TEST Supabase project, NEVER prod (khslejtfbuezsmvmtsdn). We delete
// the seeded strategy row by id (the scoped, surgical teardown) and then cascade
// the throwaway bridge-owner user via cleanupTestStrategy for full hermeticity.
import {
  cleanupTestStrategy,
  getCleanupAdmin,
} from "./helpers/cleanup-test-project";

// FLOW-01 self-skip [place 2] — armed for the AUTHED + EMBEDDED rows. When the
// seed env vars are absent those describe blocks self-skip; the public describe
// below runs unseeded (like reflow-sweep.spec.ts). Plan 04 also adds this spec
// to ci.yml's seeded MA-8 list [place 1] for the authed rows and the unseeded
// list for the public rows (FLOW-01 burned >=3x).
const HAS_SEED_ENV =
  !!process.env.TEST_SUPABASE_URL &&
  !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

async function loginViaForm(
  page: import("@playwright/test").Page,
  email: string,
  password: string,
) {
  await page.goto("/login");
  await page.fill('input[name="email"], input[placeholder*="email" i]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button:has-text("Sign in")');
  await page.waitForURL((url) => isPostLoginPath(url.pathname), {
    timeout: 10_000,
  });
}

// Public primary routes — each anchored on a VISIBLE content element (never
// generic chrome) so axe fails loud on a blank/404/unhydrated page. Mirrors the
// reflow-sweep.spec.ts public route floor.
const PUBLIC_ROUTES: { path: string; anchor: string }[] = [
  { path: "/", anchor: "h1" },
  { path: "/security", anchor: "main h1" },
  { path: "/contact", anchor: "main h1" },
  { path: "/for-quants", anchor: "main h1" },
  { path: "/browse", anchor: "main h1" },
  // Retired portfolio report (Phase 195 D-03) — public, data-free.
  { path: "/portfolio-pdf/00000000-0000-0000-0000-000000000000", anchor: "main h1" },
];

// Three viewports — every axe check runs at Desktop, a mobile viewport (375px
// per Assumption A3), AND the 2560px ultra-wide upper bound (Phase 54 /
// VERIFY-01). This is the route × viewport matrix. The three for-loops below
// (public, authed, embedded) iterate this const, so adding the ultrawide row
// fans EVERY scan out to 2560 automatically — no per-loop edit needed. Only the
// PUBLIC describe runs unseeded in CI, so this widens the public matrix to 2560
// today; the authed + embedded 2560 rows stay HAS_SEED_ENV-gated and activate
// with VERIFY-02 in Plan 54-08 (un-skipping those describes into the seeded
// MA-8 job is that plan's work, NOT this matrix widening).
const VIEWPORTS = [
  { w: 1280, h: 800, name: "Desktop" },
  { w: 375, h: 812, name: "mobile" },
  { w: 2560, h: 1440, name: "ultrawide" },
] as const;

// --- PUBLIC matrix (UNSEEDED — runs in both CI jobs; cheap overlap intended) ---
test.describe("axe app-wide (A11Y-01) — public routes", () => {
  for (const r of PUBLIC_ROUTES) {
    for (const vp of VIEWPORTS) {
      test(`zero WCAG-AA violations on ${r.path} @ ${vp.name}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.w, height: vp.h });
        const res = await page.goto(r.path);
        if (res && res.status() >= 400) {
          throw new Error(
            `${r.path} returned HTTP ${res.status()} — cannot run axe`,
          );
        }
        // Anti-false-green: a 404/empty <main> would NOT show this anchor, so a
        // hollow zero is impossible — the scan only runs on a real page.
        await expect(page.locator(r.anchor)).toBeVisible({ timeout: 5_000 });
        const results = await buildAxe(page).analyze();
        // Standalone public route → STRICT (all impacts).
        expect(results.violations).toEqual([]);
      });
    }
  }
});

// --- AUTHED standalone matrix (SEEDED — STRICT, all impacts) ---
test.describe("axe app-wide (A11Y-01) — authed standalone routes", () => {
  test.skip(
    !HAS_SEED_ENV,
    "axe app-wide (authed): seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "Skipping prevents false-green on empty/404/login pages (W-02). " +
      "Runs in the seeded MA-8 CI job once the env is present.",
  );

  for (const vp of VIEWPORTS) {
    test(`zero WCAG-AA violations on /allocations @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const allocator = await seedTestAllocator();
      await loginViaForm(page, allocator.email, allocator.password);

      const res = await page.goto("/allocations");
      if (res && res.status() >= 400) {
        throw new Error(`/allocations returned HTTP ${res.status()}`);
      }
      // A no-book seed renders the EmptyState ("connect an exchange") branch —
      // a real, scannable authed surface (NOT a 404/login). Anchor on its
      // visible heading so a redirect-to-login fails loud instead of hollow.
      await expect(page.locator("main h1, h1, h2").first()).toBeVisible({
        timeout: 10_000,
      });
      const results = await buildAxe(page).analyze();
      expect(results.violations).toEqual([]);
    });

    test(`zero WCAG-AA violations on /factsheet/[id] @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const strategyId = await seedStrategyWithHistory({
        days: 365,
        name: "axe-app-wide factsheet",
      });
      const allocator = await seedTestAllocator();
      await loginViaForm(page, allocator.email, allocator.password);

      // Phase 196 ONESTRATEGYPAGE (D-03): /strategy/[id]/v2 is retired (308 to
      // /factsheet/[id]); the signed-in allocator's view of a strategy is the
      // factsheet, scanned under the same strict all-impact gate.
      const res = await page.goto(`/factsheet/${strategyId}`);
      if (res && res.status() >= 400) {
        throw new Error(
          `/factsheet/${strategyId} returned HTTP ${res.status()}`,
        );
      }
      // The factsheet body mounting proves the route rendered (not a
      // 404/login); same anchor the embedded-factsheet describe below uses.
      await expect(page.locator('[id="factsheet-main"]')).toBeVisible({
        timeout: 15_000,
      });
      const results = await buildAxe(page).analyze();
      expect(results.violations).toEqual([]);
    });

    // Phase 196 (LEAN-02, ROUTE-04): the same page with NO session. A reader who
    // follows a 308 from an indexable route lands here signed out, so the visitor
    // header (a banner beside the page's one <main>) is scanned under the same
    // strict all-impact gate. Playwright gives each test a fresh context, and this
    // row never logs in, so no cookie can make it the signed-in render.
    test(`zero WCAG-AA violations on /factsheet/[id] with no session @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const strategyId = await seedStrategyWithHistory({
        days: 365,
        name: "axe-app-wide factsheet anonymous",
      });

      const res = await page.goto(`/factsheet/${strategyId}`);
      if (res && res.status() >= 400) {
        throw new Error(
          `/factsheet/${strategyId} returned HTTP ${res.status()} with no session`,
        );
      }
      await expect(page.locator('[id="factsheet-main"]')).toBeVisible({
        timeout: 15_000,
      });
      // The visitor header, not the viewer bar: a signed-out row that rendered
      // the signed-in chrome would be scanning the wrong page.
      await expect(
        page.getByRole("banner").getByRole("link", { name: "Sign up" }),
      ).toBeVisible();
      const results = await buildAxe(page).analyze();
      expect(results.violations).toEqual([]);
    });

    test(`zero WCAG-AA violations on /discovery/[slug] @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      // Seed a published strategy in the canonical crypto-sma category so the
      // discovery page renders a real grid (not empty-state); mirrors
      // discovery-axe's seeded path.
      //
      // VERIFY-02 HERMETICITY: capture the seeded struct and tear it down in a
      // `finally` so this published non-example strategy NEVER leaks into the
      // shared MA-8 DB. discovery-hide-examples-default.spec.ts asserts the
      // crypto-sma category shows the "No strategies" empty state on first
      // paint (all 8 seeds are is_example=true; no other non-example published
      // row exists) — leaving this seed around is the exact v1.3 DISCO-05
      // pollution. cleanupTestStrategy deletes the throwaway bridge-owner user,
      // cascading the strategy row away (with a strategyId delete().eq fallback),
      // via the prod-safe service-role admin client (TEST project only).
      const seeded = await seedBridgeCandidate({ categorySlug: "crypto-sma" });
      try {
        const allocator = await seedTestAllocator();
        await loginViaForm(page, allocator.email, allocator.password);

        const res = await page.goto("/discovery/crypto-sma");
        if (res && res.status() >= 400) {
          throw new Error(`/discovery/crypto-sma returned HTTP ${res.status()}`);
        }
        await expect(page.locator("h1, h2").first()).toBeVisible({
          timeout: 10_000,
        });
        const results = await buildAxe(page).analyze();
        expect(results.violations).toEqual([]);
      } finally {
        // Prod-safe admin (TEST project only; prod ref refused at the boundary).
        const admin = getCleanupAdmin();
        await admin.from("strategies").delete().eq("id", seeded.strategyId);
        // Scoped delete-by-id above removes the published non-example strategy
        // from the crypto-sma category, restoring the empty-category state that
        // discovery-hide-examples-default.spec.ts depends on. Then cascade the
        // throwaway bridge-owner user for full hermeticity (best-effort locally,
        // fail-loud in CI per the helper).
        await cleanupTestStrategy(seeded);
      }
    });

    test(`zero WCAG-AA violations on /strategies/new/wizard @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const allocator = await seedTestAllocator({ role: "both" });
      await loginViaForm(page, allocator.email, allocator.password);

      const res = await page.goto("/strategies/new/wizard");
      if (res && res.status() >= 400) {
        throw new Error(`/strategies/new/wizard returned HTTP ${res.status()}`);
      }
      // ME-02 false-green guard (mirrors wizard-axe.spec.ts:69): pin the URL so
      // the scan runs on the wizard, not whatever the login redirect lands on.
      await expect(page).toHaveURL(/\/strategies\/new\/wizard(?!\/csv)/, {
        timeout: 10_000,
      });
      await expect(
        page.locator('[data-testid="wizard-exchange-binance"]'),
      ).toBeVisible({ timeout: 10_000 });
      const results = await buildAxe(page).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});

// --- /allocations AUM by strategy + /profile?tab=exchanges (SEEDED, STRICT, all impacts) ---
// Phase 289 plan 07 (BAUM-03; UI-SPEC "Responsive and accessibility"): S2 "AUM by strategy" for a
// ONE-strategy and a SEVERAL-strategy book, and the Exchanges tab's key rows (S9: the balance
// segment from the terminal, and the basis line) for the several-strategy allocator. The anchors
// are the S2 heading and S9's own `key-aum-basis` line, which render only from a trustworthy
// stored curve that carries terminals, so a login redirect, the empty card or a pre-289 payload
// fails loud instead of scanning a page without the markup under test.
test.describe("axe app-wide (A11Y-01) — AUM by strategy and the Exchanges key rows (289-07)", () => {
  test.skip(
    !HAS_SEED_ENV,
    "axe app-wide (AUM by strategy): seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "Skipping prevents false-green on empty/404/login pages (W-02). " +
      "Runs in the seeded MA-8 CI job once the env is present.",
  );

  for (const vp of VIEWPORTS) {
    for (const fixture of [
      { name: "one-strategy", keyCount: 1, incomplete: false },
      { name: "several-strategy", keyCount: 3, incomplete: false },
      // 291 plan 13: a EUR and a BTC key left out of the latest day, and a EURC holding.
      { name: "incomplete-latest-day", keyCount: 3, incomplete: true },
    ] as const) {
      // UI-SPEC: "/allocations (Overview and Holdings, one and several strategies)". The Overview
      // anchors on S2's own heading and row count; the Holdings tab has no S2, so it anchors on the
      // "My allocation" <h1> every tab renders (a login redirect or a 404 still fails loud).
      for (const tab of ["overview", "holdings"] as const) {
        test(`zero WCAG-AA violations on /allocations ${fixture.name} (${tab}) @ ${vp.name}`, async ({
          page,
        }) => {
          await page.setViewportSize({ width: vp.w, height: vp.h });
          const allocator = await seedTestAllocator();
          await seedAumBreakdownBook({
            allocatorUserId: allocator.userId,
            keyCount: fixture.keyCount,
            incomplete: fixture.incomplete,
          });
          await loginViaForm(page, allocator.email, allocator.password);

          const res = await page.goto(`/allocations?tab=${tab}`);
          if (res && res.status() >= 400) {
            throw new Error(`/allocations?tab=${tab} returned HTTP ${res.status()}`);
          }
          if (tab === "overview") {
            await expect(page.locator('h2:has-text("AUM by strategy")')).toBeVisible({
              timeout: 15_000,
            });
            await expect(page.locator('[data-testid="aum-strategy-row"]')).toHaveCount(
              fixture.keyCount + (fixture.incomplete ? 2 : 0),
            );
            if (fixture.incomplete) {
              await expect(page.getByTestId("glance-aum-incomplete")).toBeVisible();
            }
            await openMoreRiskFigures(page);
            await openFullFactsheet(page);
          } else {
            await expect(page.locator('h1:has-text("My allocation")')).toBeVisible({
              timeout: 15_000,
            });
            // The Holdings panel is a lazy, client-only chunk (AllocationsTabs ssr:false), so
            // the h1 alone does not prove the table under test exists: a scan taken before it
            // mounts passes vacuously (one viewport did in PR #1564). Anchor on the panel's own
            // Positions heading AND the seeded spot table's header cells (the empty-table-header
            // and heading-order checks live there) before analyzing.
            await expect(page.locator("#holdings-positions-heading")).toBeVisible({
              timeout: 15_000,
            });
            if (vp.w < 640) {
              // A phone shows rows instead of the table. One is opened, so its detail is scanned
              // too; the euro row states there what its price is based on.
              const rows = page.locator("#positions-spot [data-phone-row]");
              const row = (fixture.incomplete ? rows.filter({ hasText: "EURC" }) : rows).first();
              await expect(row).toBeVisible({ timeout: 15_000 });
              const face = row.getByRole("button").first();
              await face.click();
              await expect(face).toHaveAttribute("aria-expanded", "true");
              await expect(row.getByRole("button", { name: /^Note for / })).toBeVisible();
              if (fixture.incomplete) {
                await expect(row.getByText("1 EURC counts as 1 EUR")).toBeVisible();
              }
            } else {
              await expect(page.locator("#positions-spot table thead th").first()).toBeVisible({
                timeout: 15_000,
              });
            }
            if (fixture.incomplete && vp.w >= 640) {
              // The euro row's price basis is sr-only text: scan it, not an empty table.
              await expect(
                page.locator("#positions-spot tbody tr").filter({ hasText: "EURC" }),
              ).toContainText("1 EURC counts as 1 EUR");
            }
          }
          const results = await buildAxe(page).analyze();
          expect(results.violations).toEqual([]);
        });
      }
    }

    test(`zero WCAG-AA violations on profile exchanges (/profile?tab=exchanges, several-strategy) @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      const allocator = await seedTestAllocator();
      await seedAumBreakdownBook({ allocatorUserId: allocator.userId, keyCount: 3 });
      await loginViaForm(page, allocator.email, allocator.password);

      const res = await page.goto("/profile?tab=exchanges");
      if (res && res.status() >= 400) {
        throw new Error(`/profile?tab=exchanges returned HTTP ${res.status()}`);
      }
      // S9's basis line renders under a key row that holds a terminal.
      await expect(page.locator('[data-testid="key-aum-basis"]').first()).toBeVisible({
        timeout: 15_000,
      });
      const results = await buildAxe(page).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});

// --- /strategies merged list, per role (SEEDED, STRICT, all impacts) ---
// Phase 199 (LEAN-01, ROUTE-11): /strategies is the one list every strategy owner
// reads, so it is scanned as an allocator, a manager and a `both` account. Each
// account owns ONE non-Healthy row (a published strategy whose newest return is
// ~200 days old reads `Stale`, and a Stale row carries a registered Health detail
// line, `data-degrade-id="strategies.stale"`) so the scan covers the line's DOM,
// not just a clean table. A role that sees placeholder rows (allocator, both) also
// owns one active key with no strategy. The Health detail assertion makes a seed
// that stopped producing a Stale row fail by name instead of scanning a page
// without the markup under test.
const STRATEGIES_AXE_ROLES: {
  role: "allocator" | "manager" | "both";
  seesPlaceholders: boolean;
}[] = [
  { role: "allocator", seesPlaceholders: true },
  { role: "manager", seesPlaceholders: false },
  { role: "both", seesPlaceholders: true },
];

test.describe("axe app-wide (A11Y-01) — /strategies merged list per role", () => {
  test.skip(
    !HAS_SEED_ENV,
    "axe app-wide (/strategies per role): seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "Skipping prevents false-green on empty/404/login pages (W-02). " +
      "Runs in the seeded MA-8 CI job once the env is present.",
  );

  // Per worker, so one worker's afterAll cannot delete another's rows.
  const NAME_PREFIX = `axe-strategies-${process.env.TEST_PARALLEL_INDEX ?? 0}-`;

  test.afterAll(async () => {
    if (HAS_SEED_ENV) await cleanupStrategiesByNamePrefix(NAME_PREFIX);
  });

  for (const r of STRATEGIES_AXE_ROLES) {
    for (const vp of VIEWPORTS) {
      test(`zero WCAG-AA violations on /strategies as ${r.role} @ ${vp.name}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.w, height: vp.h });
        const owner = await seedTestAllocator({ role: r.role });
        await seedStrategyWithHistory({
          days: 60,
          name: `${NAME_PREFIX}${r.role}-stale-${Math.random().toString(36).slice(2, 8)}`,
          ownerUserId: owner.userId,
          anchorMs: Date.now() - 200 * 86_400_000,
        });
        const keyLabel = `${NAME_PREFIX}${r.role}-bare-key-${Math.random().toString(36).slice(2, 8)}`;
        if (r.seesPlaceholders) {
          // An active key that feeds no strategy is a placeholder row. Same
          // placeholder-ciphertext idiom as seedWizardDraft; no real credential.
          await insertApiKeyViaRpc(getCleanupAdmin(), {
            userId: owner.userId,
            exchange: "binance",
            label: keyLabel,
            apiKeyEncrypted: "e2e-placeholder-ciphertext",
          }).catch((e: unknown) => {
            throw new Error(
              `axe /strategies (${r.role}) bare key seed failed: ${e instanceof Error ? e.message : String(e)}`,
            );
          });
        }
        await loginViaForm(page, owner.email, owner.password);

        const res = await page.goto("/strategies");
        if (res && res.status() >= 400) {
          throw new Error(`/strategies returned HTTP ${res.status()}`);
        }
        // Anti-false-green: the list rendered (not a login redirect or an empty
        // state), the Stale row's registered detail line is on screen, and a
        // placeholder row is present where this role sees them.
        await expect(page.locator("[data-strategy-table]")).toBeVisible({
          timeout: 15_000,
        });
        await expect(
          page.locator('[data-degrade-id="strategies.stale"]').first(),
        ).toBeVisible({ timeout: 15_000 });
        if (r.seesPlaceholders) {
          await expect(page.getByText(keyLabel)).toBeVisible({ timeout: 15_000 });
        }
        const results = await buildAxe(page).analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

// --- EMBEDDED factsheet (composer) matrix (SEEDED — scoped serious+critical) ---
// The composer at /allocations?tab=scenario FOLDS the real factsheet body onto
// its page-level <main>; the factsheet's own complementary/region landmarks
// legitimately nest there, firing the page-level landmark BEST-PRACTICE rules
// (all "moderate"). Per D-Area-3 / Assumption A2 + the composer-axe GUARD-03
// precedent (the serious+critical comment above the final analyze() in
// composer-axe.spec.ts — durable anchor, not a line number: that file re-flows),
// the EMBEDDED surface gates on
// serious+critical ONLY (every rule still RUNS, NO rule disabled). Standalone
// /factsheet/[id]/v2 stays STRICT — it is already proven green with ALL impacts
// by the focused specs and is intentionally NOT re-scanned here.
test.describe("axe app-wide (A11Y-01) — embedded factsheet (composer, serious+critical)", () => {
  test.skip(
    !HAS_SEED_ENV,
    "axe app-wide (embedded factsheet): seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "Skipping prevents false-green on empty/404/login pages (W-02). " +
      "Runs in the seeded MA-8 CI job once the env is present.",
  );

  for (const vp of VIEWPORTS) {
    test(`zero serious+critical WCAG-AA on /allocations?tab=scenario (composed) @ ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      // A published strategy with enough history so the Browse drawer has a row
      // to add and the composed surface folds the real factsheet body.
      await seedStrategyWithHistory({
        days: 400,
        name: "axe-app-wide composer fixture",
      });
      const allocator = await seedTestAllocator();
      await loginViaForm(page, allocator.email, allocator.password);

      const res = await page.goto("/allocations?tab=scenario");
      if (res && res.status() >= 400) {
        throw new Error(`/allocations?tab=scenario returned HTTP ${res.status()}`);
      }
      await page.waitForLoadState("networkidle");

      // Drive the composer into composed mode (mirrors composer-axe.spec.ts):
      // a no-book/no-draft session renders the blank-slate front door; the real
      // factsheet body only folds in once a strategy is added.
      await expect(
        page.locator("h2", { hasText: "Start a scenario" }),
      ).toBeVisible({ timeout: 5_000 });
      await page.click('button:has-text("Browse strategies")');
      await expect(
        page.getByRole("dialog", { name: "Browse strategies" }),
      ).toBeVisible({ timeout: 5_000 });
      const firstAdd = page.locator('[data-testid^="browse-add-"]').first();
      await expect(firstAdd).toBeVisible({ timeout: 10_000 });
      await firstAdd.click();
      await page.click('[aria-label="Close drawer"]');
      await page.waitForLoadState("networkidle");

      // Anti-false-green: gate on the composed <h2>Scenario draft</h2> AND the folded
      // real factsheet body (#factsheet-main) so a body that failed to mount
      // fails loud rather than hollow-zeroing.
      await expect(
        page.locator("h2", { hasText: "Scenario draft" }).first(),
      ).toBeVisible({ timeout: 10_000 });
      await page.locator('[id="factsheet-main"]').scrollIntoViewIfNeeded();
      await expect(page.locator('[id="factsheet-main"]')).toBeVisible({
        timeout: 10_000,
      });

      // EMBEDDED surface → scoped serious+critical filter (every rule RUNS; NO
      // rule disabled). Standalone routes above stay STRICT.
      const results = await buildAxe(page).analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(blocking).toEqual([]);
    });
  }
});
