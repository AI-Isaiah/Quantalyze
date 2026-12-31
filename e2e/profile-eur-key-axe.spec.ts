/**
 * Phase 291 FXCONVERT plan 09 (FX-02; UI-SPEC § Responsive and accessibility) —
 * axe on /profile?tab=exchanges with a EUR key, so the euro balance segment and
 * its title are scanned on a real page.
 *
 * The EUR unit and the three balance columns are written with the service-role
 * client, the way the analytics worker writes them: no client path can set them.
 *
 * CI wiring: registered in the explicit spec list of the BLOCKING `e2e-seeded`
 * job in .github/workflows/ci.yml. Without TEST_SUPABASE_URL /
 * TEST_SUPABASE_SERVICE_ROLE_KEY it skips visibly, as mt5-badge does.
 */
import { test, expect } from "./helpers/hydration-guard";
import { buildAxe } from "./helpers/axe";
import { cleanupTestAllocator, getCleanupAdmin } from "./helpers/cleanup-test-project";
import { loginAs } from "./helpers/login";
import {
  insertApiKeyViaRpc,
  seedTestAllocator,
  type SeededAllocator,
} from "./helpers/seed-test-project";

const HAS_SEED_ENV =
  !!process.env.TEST_SUPABASE_URL &&
  !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

const KEY_LABEL = "e2e MT5 euro account";

test.describe("Phase 291 — Profile exchanges tab axe with a EUR key", () => {
  test.skip(
    !HAS_SEED_ENV,
    "profile EUR key axe: seed-helper env vars not wired " +
      "(set TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY).",
  );

  let allocator: SeededAllocator | undefined;

  test.beforeAll(async () => {
    if (!HAS_SEED_ENV) return;
    allocator = await seedTestAllocator();
    await insertApiKeyViaRpc(getCleanupAdmin(), {
      userId: allocator.userId,
      exchange: "mt5",
      label: KEY_LABEL,
      apiKeyEncrypted: "e2e-placeholder-ciphertext",
      extras: {
        account_currency: "EUR",
        account_balance_native: 400_000,
        account_balance_usdt: 440_000,
        account_balance_usdt_close_date: "2026-03-13",
      },
    });
  });

  test.afterAll(async () => {
    // Deleting the user cascades to the seeded key.
    if (allocator) await cleanupTestAllocator(allocator.userId);
  });

  test("zero axe violations on /profile?tab=exchanges", async ({ page }) => {
    await loginAs(page, allocator!.email, allocator!.password);
    await page.goto("/profile?tab=exchanges");
    await expect(page).toHaveURL(/\/profile\?tab=exchanges/);

    // Anchor on the euro segment first, so the scan cannot pass on a page that
    // never rendered the key row.
    const row = page.getByTestId("allocator-key-row").filter({ hasText: KEY_LABEL });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Balance €400,000 · ≈ $440,000 at the ECB fixing of Mar 13, 2026");

    const results = await buildAxe(page).analyze();
    expect(results.violations).toEqual([]);
  });
});
