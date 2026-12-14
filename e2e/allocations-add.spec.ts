/**
 * Phase 198 D-07 / ROUTE-06 — `/allocations?add=<strategyId>` opens the "+ Allocation"
 * flow pre-filled, in a browser. Phase 196's factsheet "Add to my allocation" links
 * to this URL, so the contract is proved at the URL, not at a component boundary.
 *
 * What this spec proves, on this spec's OWN seeded strategy:
 *   1. A valid id opens the Add allocation dialog at step 2 with the strategy
 *      named and focus on `Allocation (USD)`, and `add` is gone from the URL.
 *   2. Both steps pass axe (the slide-over's own surface).
 *   3. `Change strategy` returns to step 1 with the search box focused.
 *   4. `Close without adding` returns focus to the header `+ Allocation`, and a
 *      reload does NOT reopen the flow (the strip is what makes that true).
 *   5. A malformed id opens step 1 with the not-available notice, never an error page.
 *
 * It NEVER presses `Add allocation`: no allocation is written. A deep link only
 * opens and pre-fills (the ROUTE-06 prohibition).
 *
 * ⚠️ SHARED TEST DB. Every assertion is about THIS spec's seeded row. The browse
 * read is ordered by name and capped at 200 over a database with thousands of
 * leave-around strategies, so the fixture name starts with `0 ` to sort first, and
 * the prefix niche is garbage-collected before seeding and after the run.
 *
 * ── Seed-gate (two-place rule, FLOW-01) ─────────────────────────────────────
 * Place 1: this file is listed in the `e2e-seeded` batch in
 * `.github/workflows/ci.yml` (a spec absent there never runs anywhere, which is a
 * false green). Place 2: the HAS_SEED_ENV self-skip below.
 */
import { test, expect, type Page } from "./helpers/hydration-guard";
import { buildAxe } from "./helpers/axe";
import {
  cleanupStrategiesByNamePrefix,
  seedStrategyWithHistory,
  seedTestAllocator,
} from "./helpers/seed-test-project";

const HAS_SEED_ENV =
  !!process.env.TEST_SUPABASE_URL &&
  !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

/** The GC niche this spec owns. Starts with `0 ` so it sorts first in the browse read. */
const NAME_PREFIX = "0 198-add ";

/** Inline login, copied from composer-axe.spec.ts: no shared helper exists by design. */
async function loginViaForm(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.fill('input[name="email"], input[placeholder*="email" i]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button:has-text("Sign in")');
  await page.waitForURL(/\/(discovery|strategies|allocations|dashboard)/, {
    timeout: 10_000,
  });
}

test.describe("Phase 198 — /allocations?add= deep link (ROUTE-06, D-07)", () => {
  test.skip(
    !HAS_SEED_ENV,
    "allocations-add: seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "skipping prevents a false green on an empty or login page.",
  );

  test.afterAll(async () => {
    if (HAS_SEED_ENV) {
      await cleanupStrategiesByNamePrefix(NAME_PREFIX);
    }
  });

  test("a valid id opens step 2 pre-filled, add leaves the URL, axe is clean on both steps, and a reload does not reopen it", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    await cleanupStrategiesByNamePrefix(NAME_PREFIX);
    const fixtureName = `${NAME_PREFIX}${Math.random().toString(36).slice(2, 8)}`;
    const fixtureId = await seedStrategyWithHistory({
      days: 400,
      name: fixtureName,
      // The seed leaves the exploratory disclosure tier, which masks the raw
      // `name` on the browse wire behind the codename, so the codename is what
      // the dialog renders.
      codename: fixtureName,
    });
    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);

    await page.goto(`/allocations?add=${fixtureId}`);

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    // Step 2, pre-filled: the eyebrow, the strategy, and focus on the amount.
    await expect(dialog.getByText("Step 2 of 2 · Amount and date")).toBeVisible({
      timeout: 15_000,
    });
    await expect(dialog.getByText(fixtureName)).toBeVisible();
    await expect(page.getByLabel("Allocation (USD)")).toBeFocused();

    // `add` left the URL as the flow opened (C8), so a reload cannot replay it.
    expect(page.url()).not.toContain("add=");

    const stepTwo = await buildAxe(page).analyze();
    expect(stepTwo.violations).toEqual([]);

    // Back to step 1, with the search box focused.
    await dialog.getByRole("button", { name: "Change strategy" }).click();
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible();
    await expect(
      dialog.getByRole("searchbox", { name: "Search strategies" }),
    ).toBeFocused();

    const stepOne = await buildAxe(page).analyze();
    expect(stepOne.violations).toEqual([]);

    // Close: focus returns to the header trigger.
    await dialog.getByRole("button", { name: "Close without adding" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: /Add allocation — pick a strategy/ }),
    ).toBeFocused();

    // A reload must NOT reopen the flow.
    await page.reload();
    await expect(page.locator('h1:has-text("My allocation")')).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByRole("dialog", { name: "Add allocation" }),
    ).toHaveCount(0);
  });

  test("a malformed id opens step 1 with the not-available notice, never an error page", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);

    await page.goto("/allocations?add=not-a-uuid");

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("add-allocation-notice")).toContainText(
      "That strategy is not available to add.",
    );
    expect(page.url()).not.toContain("add=");
  });
});

/**
 * Phase 282 UPKP-01 (founder ruling 2026-12-14) — the nav's "Add allocation"
 * entry is a LINK to `/allocations?add=`; an empty `add` opens the allocator's
 * add-allocation flow at step 1 with no deep link (never the manager's "Add a
 * strategy" wizard). Plan 282-01 proved the unit layer; these arms prove it on a
 * real page, from another route, on a second activation while already on
 * /allocations, from the mobile drawer, and from the bottom nav.
 *
 * Every arm drives the real entry by role and accessible name, scoped to its
 * landmark, and none of them presses the flow's own `Add allocation` submit:
 * opening from the nav only opens (ROUTE-06).
 */
test.describe("UPKP-01 — the nav 'Add allocation' entry opens the add-allocation flow", () => {
  test.skip(
    !HAS_SEED_ENV,
    "allocations-add: seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY) — " +
      "skipping prevents a false green on an empty or login page.",
  );

  test("UPKP-01 desktop: from another route the sidebar link opens the flow at step 1", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto("/strategies");
    await page
      .getByRole("navigation", { name: "Primary", exact: true })
      .getByRole("link", { name: "Add allocation", exact: true })
      .click();
    await page.waitForURL(/\/allocations(\?|$)/, { timeout: 15_000 });

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    // The founder ruling: the allocator's flow, never the manager wizard.
    await expect(page.getByRole("dialog", { name: "Add a strategy" })).toHaveCount(0);
    expect(page.url()).not.toContain("add=");
  });

  test("UPKP-01 reopen: a second activation on /allocations reopens the flow", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto("/strategies");
    const navLink = page
      .getByRole("navigation", { name: "Primary", exact: true })
      .getByRole("link", { name: "Add allocation", exact: true });
    await navLink.click();
    await page.waitForURL(/\/allocations(\?|$)/, { timeout: 15_000 });

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    expect(page.url()).not.toContain("add=");

    await dialog.getByRole("button", { name: "Close without adding" }).click();
    await expect(dialog).toBeHidden();

    // Same pathname, `add` already stripped: the second click is a new URL.
    await navLink.click();
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    expect(page.url()).not.toContain("add=");
  });

  test("UPKP-01 drawer: at 390 px on /allocations the drawer closes and focus lands in the flow", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/allocations");
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    // The link targets the page the user is already on: no pathname change, so
    // only the drawer's own onNavigate close can dismiss it.
    await drawer.getByRole("link", { name: "Add allocation", exact: true }).click();

    await expect(drawer).toBeHidden({ timeout: 10_000 });
    const flow = page.getByRole("dialog", { name: "Add allocation" });
    await expect(flow).toBeVisible({ timeout: 15_000 });
    await expect(flow.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });

    const focusInFlow = () =>
      flow.evaluate((el) => el.contains(document.activeElement));
    await expect
      .poll(focusInFlow, {
        timeout: 10_000,
        message: "focus lands inside the add-allocation flow, not on the page behind it",
      })
      .toBe(true);

    // No drawer trap left armed: four Tab presses keep focus inside the flow.
    for (let i = 1; i <= 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInFlow(), `after Tab press ${i} focus is still in the flow`).toBe(
        true,
      );
    }
    expect(page.url()).not.toContain("add=");
  });

  test("UPKP-01 bottom nav: at 390 px the bottom nav's link opens the flow from another route", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/strategies");
    await page
      .locator('nav[aria-label="Primary mobile"]')
      .getByRole("link", { name: "Add allocation", exact: true })
      .click();
    await page.waitForURL(/\/allocations(\?|$)/, { timeout: 15_000 });

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    expect(page.url()).not.toContain("add=");
  });

  test("UPKP-01 OQ-1 draft: a Scenario draft survives the nav entry's tab change", async ({
    page,
  }) => {
    test.skip(!HAS_SEED_ENV, "requires seed env");

    // UI-SPEC OQ-1: the nav link's locked href carries no tab, so activating it
    // from the Scenario tab opens the flow over Overview. The Scenario composer
    // unmounts on that change, and `useCrossTabStorage` flushes its pending write on
    // unmount. This arm reads the consequence on a real page: the unsaved draft is
    // still there after the allocator closes the flow and returns to the tab.
    await cleanupStrategiesByNamePrefix(NAME_PREFIX);
    const fixtureName = `${NAME_PREFIX}${Math.random().toString(36).slice(2, 8)}`;
    const fixtureId = await seedStrategyWithHistory({
      days: 400,
      name: fixtureName,
      codename: fixtureName,
      withDailyReturns: true,
    });
    const allocator = await seedTestAllocator();
    await loginViaForm(page, allocator.email, allocator.password);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto("/allocations?tab=scenario");
    await expect(page.locator("h2", { hasText: "Start a scenario" })).toBeVisible({
      timeout: 15_000,
    });

    // Add the fixture through the Browse drawer (the idiom of layout-narrow's
    // `openComposedScenario`): search by codename, add by test id, close.
    await page.getByRole("button", { name: "Browse strategies" }).click();
    await expect(
      page.locator('[role="dialog"][aria-label="Browse strategies"]'),
    ).toBeVisible({ timeout: 10_000 });
    await page.fill('input[placeholder="Search by name or codename"]', fixtureName);
    const fixtureAdd = page.locator(`[data-testid="browse-add-${fixtureId}"]`);
    await expect(fixtureAdd).toBeVisible({ timeout: 10_000 });
    await fixtureAdd.click();
    await page.click('[aria-label="Close drawer"]');

    const draftHeading = page.locator("h2", { hasText: "Scenario draft" }).first();
    await expect(draftHeading).toBeVisible({ timeout: 10_000 });
    // Anti-vacuity: the draft really holds the fixture before the tab changes.
    await expect(page.getByText(fixtureName).first()).toBeVisible({ timeout: 10_000 });

    // Immediately, with no wait for the 150 ms persist debounce: the unmount flush
    // is what has to carry the draft.
    await page
      .getByRole("navigation", { name: "Primary", exact: true })
      .getByRole("link", { name: "Add allocation", exact: true })
      .click();

    const dialog = page.getByRole("dialog", { name: "Add allocation" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText("Step 1 of 2 · Strategy")).toBeVisible({
      timeout: 15_000,
    });
    // CSS locator: the open modal hides the page behind it from the accessibility tree.
    const selectedTab = page.locator(
      '[role="tablist"][aria-label="Allocation surfaces"] [role="tab"][aria-selected="true"]',
    );
    const tabUnderFlow = ((await selectedTab.first().textContent()) ?? "").trim();
    expect(
      tabUnderFlow,
      "the locked href carries no tab, so the flow opens over Overview",
    ).toMatch(/^Overview/);

    await dialog.getByRole("button", { name: "Close without adding" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("tab", { name: "Scenario" }).click();
    await expect(draftHeading).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByText(fixtureName).first(),
      "the unsaved Scenario draft still lists the strategy after the tab change",
    ).toBeVisible({ timeout: 10_000 });
    const draftPresent = await page.getByText(fixtureName).first().isVisible();

    console.log(
      `OQ-1 reading: tab under the flow = ${tabUnderFlow}; draft present after returning = ${draftPresent}`,
    );
  });
});
