/**
 * The full path in one test: browser, web app, analytics service, its worker and the database,
 * with a made-up exchange (`analytics-service/tests/fullpath_fake_deribit.py`).
 *
 * Every expected figure below was worked out by hand from the uploaded file or the statement.
 * None of them comes from product code; a change that moves one is a changed number for a user.
 *
 * CSV `fixtures/full-path-returns.csv`: 100 days, 1 January to 10 April 2026.
 *   day 10 +20 %, day 20 -10 %, day 30 -5 %, day 100 +2 %, every other day 0
 *   total     1.20 x 0.90 x 0.95 x 1.02 - 1               = +4.652 %   shown +4.7%
 *   max loss  from the peak on day 10: 0.90 x 0.95 - 1    = -14.5 %    shown -14.5%
 *   Sharpe    mean 0.07/100 = 0.0007
 *             variance (0.0529 - 100 x 0.0007^2)/99 = 0.00053385, root 0.0231052
 *             0.0007/0.0231052 x sqrt(365) = 0.5788                    shown 0.58
 *
 * Statement (the table is in the fake exchange): 100 return days after the opening deposit.
 *   +10 %, -10 %, +5 % (a second deposit of 10,395 the same afternoon), -1 %, all others 0
 *   total     1.10 x 0.90 x 1.05 x 0.99 - 1               = +2.9105 %  shown +2.9%
 *   max loss  0.99/1.10 - 1                               = -10.0 %    shown -10.0%
 *   Sharpe    mean 0.04/100 = 0.0004
 *             variance (0.0226 - 100 x 0.0004^2)/99 = 0.00022812, root 0.0151037
 *             0.0004/0.0151037 x sqrt(365) = 0.5060                    shown 0.51
 *   The deposit counted as profit would show about +110 %.
 *
 * No case skips: without the seed env the seed helper throws. `full-path.sh` starts the parts
 * and fails unless all four tests ran.
 */
import "./helpers/node-websocket-polyfill"; // must precede any createClient()
import { createClient } from "@supabase/supabase-js";
import path from "node:path";
import { test, expect, type Page } from "./helpers/hydration-guard";
import { loginAs } from "./helpers/login";
import { seedTestAllocator, type SeededAllocator } from "./helpers/seed-test-project";
import {
  assertNotProductionSupabaseUrl,
  assertSupabaseServiceRoleKey,
} from "../src/lib/test-safety";

/** Three jobs one after another, each picked up by a worker that looks every 30 seconds. */
const WORKER_TIMEOUT_MS = 150_000;
const LIVE_JOB = ["pending", "running", "failed_retry", "done_pending_children"];
const CREDENTIALS =
  "api_key_encrypted, api_secret_encrypted, passphrase_encrypted, dek_encrypted, nonce";

function admin() {
  const url = process.env.TEST_SUPABASE_URL ?? "";
  const key = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY ?? "";
  assertNotProductionSupabaseUrl(url, "full-path");
  assertSupabaseServiceRoleKey(key, "full-path");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function rows<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(`[full-path] database read failed: ${error.message}`);
  return data as T[];
}

/** Wait until the worker has stored figures for the user's only strategy; answer its id. */
async function waitForFigures(userId: string): Promise<string> {
  const db = admin();
  let strategyId = "";
  await expect
    .poll(
      async () => {
        const [strategy] = await rows<{ id: string }>(
          db.from("strategies").select("id").eq("user_id", userId),
        );
        if (!strategy) return "no strategy saved";
        strategyId = strategy.id;
        const [figures] = await rows<{ computation_status: string; computation_error: string }>(
          db
            .from("strategy_analytics")
            .select("computation_status, computation_error")
            .eq("strategy_id", strategyId),
        );
        const jobs = await rows<{ kind: string; status: string; last_error: string | null }>(
          db
            .from("compute_jobs")
            .select("kind, status, last_error")
            .eq("strategy_id", strategyId)
            .order("created_at"),
        );
        return [
          `${figures?.computation_status ?? "no figures"} ${figures?.computation_error ?? ""}`,
          ...jobs.map((j) => `${j.kind} ${j.status} ${j.last_error ?? ""}`),
        ].join(" | ");
      },
      {
        message:
          "the worker did not store figures; below: status of the figures, then every job it had",
        timeout: WORKER_TIMEOUT_MS,
        intervals: [2_000],
      },
    )
    .toMatch(/^complete/);
  return strategyId;
}

async function expectFactsheet(
  page: Page,
  strategyId: string,
  want: { total: string; maxLoss: string; sharpe: string; lastDay: string },
) {
  await page.goto(`/factsheet/${strategyId}/v2`);
  const kpi = (label: string) =>
    page
      .locator('#factsheet-main [data-testid="factsheet-kpi-label"]')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::p[@data-testid="factsheet-kpi-value"]');
  await expect(kpi("Cum\\. Return")).toHaveText(want.total);
  await expect(kpi("Max DD")).toHaveText(want.maxLoss);
  await expect(kpi("Sharpe")).toHaveText(want.sharpe);
  await expect(page.getByText(`Track record through ${want.lastDay}`)).toBeVisible();
}

async function submitDeribitKey(page: Page, clientId: string) {
  await page.goto("/strategies/new/wizard");
  await page.getByTestId("wizard-exchange-deribit").click();
  await page.getByLabel("Client ID", { exact: true }).fill(clientId);
  await page.locator("#wizard-api-secret").fill(`${clientId}-secret`);
  await page.getByTestId("wizard-connect-submit").click();
}

test("a CSV upload ends in the figures worked out from the file", async ({ page }) => {
  const manager = await seedTestAllocator({ role: "manager" });
  await loginAs(page, manager.email, manager.password);
  await page.goto("/strategies/new/wizard?source=csv");
  await page.getByTestId("csv-strategy-name").fill(`e2e-fullpath-${Date.now()}`);
  await page
    .getByTestId("wizard-csv-file-input")
    .setInputFiles(path.join(__dirname, "fixtures", "full-path-returns.csv"));
  await page.getByTestId("wizard-csv-validate-submit").click();

  await expect(page.getByText("100 rows", { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("wizard-csv-preview-continue").click();

  await page.getByLabel("Description").fill("Made-up returns for the full-path test.");
  await expect(page.getByLabel("Category")).not.toHaveValue("", { timeout: 15_000 });
  await page.getByLabel("Asset class").selectOption("crypto"); // 365 days a year
  await page.getByRole("button", { name: /review and submit/i }).click();
  await page.getByTestId("wizard-review-continue").click();
  await page.getByTestId("wizard-csv-submit-cta").click();
  await page.waitForURL(/\/strategies\?wizard_submitted=1/, { timeout: 15_000 });

  const strategyId = await waitForFigures(manager.userId);
  await expectFactsheet(page, strategyId, {
    total: "+4.7%",
    maxLoss: "-14.5%",
    sharpe: "0.58",
    lastDay: "Apr 10, 2026",
  });
});

test("a key that can trade is refused and nothing of it is stored", async ({ page }) => {
  const manager = await seedTestAllocator({ role: "manager" });
  await loginAs(page, manager.email, manager.password);
  await submitDeribitKey(page, "fullpath-can-trade");

  await expect(page.getByTestId("error-envelope")).toContainText(
    "This key has trading permissions enabled.",
    { timeout: 30_000 },
  );
  const db = admin();
  expect(await rows(db.from("api_keys").select("id").eq("user_id", manager.userId))).toEqual([]);
  expect(await rows(db.from("strategies").select("id").eq("user_id", manager.userId))).toEqual([]);
});

test.describe("a read-only key", () => {
  test.describe.configure({ mode: "serial" });
  let manager: SeededAllocator;
  let strategyId: string;

  test("ends in the figures of the exchange's statement", async ({ page }) => {
    const lastDay = process.env.FULLPATH_LAST_DAY;
    if (!lastDay) throw new Error("FULLPATH_LAST_DAY is not set; run this through full-path.sh");
    manager = await seedTestAllocator({ role: "manager" });
    await loginAs(page, manager.email, manager.password);
    await submitDeribitKey(page, "fullpath-read-only");

    strategyId = await waitForFigures(manager.userId);
    await expect(
      page.getByTestId("wizard-view-full-factsheet"),
      "the wizard did not show the finished preview",
    ).toBeVisible({ timeout: 30_000 });
    await expectFactsheet(page, strategyId, {
      total: "+2.9%",
      maxLoss: "-10.0%",
      sharpe: "0.51",
      lastDay: new Date(`${lastDay}T00:00:00Z`).toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    });
  });

  test("leaves no credentials and no job behind when its draft is deleted", async ({ page }) => {
    const db = admin();
    const keys = () =>
      rows<Record<string, unknown>>(
        db.from("api_keys").select(CREDENTIALS).eq("user_id", manager.userId),
      );
    const [{ id: keyId }] = await rows<{ id: string }>(
      db.from("api_keys").select("id").eq("user_id", manager.userId),
    );
    const liveJobs = () =>
      rows(
        db
          .from("compute_jobs")
          .select("kind, status")
          .or(`strategy_id.eq.${strategyId},api_key_id.eq.${keyId}`)
          .in("status", LIVE_JOB),
      );

    await loginAs(page, manager.email, manager.password);
    await page.goto("/strategies/new/wizard");
    await expect(page.getByTestId("wizard-start-fresh")).toBeVisible({ timeout: 15_000 });

    // A sync is on its way when the draft goes, or "no job left" would hold without the delete.
    const syncStatus = await page.evaluate(async (id) => {
      const res = await fetch("/api/keys/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy_id: id }),
      });
      return res.status;
    }, strategyId);
    expect(syncStatus).toBe(202);
    expect(await liveJobs()).not.toEqual([]);
    const before = await keys();
    expect(before).toHaveLength(1);
    expect(before[0].api_key_encrypted).toBeTruthy();

    await page.getByTestId("wizard-start-fresh").click();
    const deleted = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url().includes("/api/strategies/draft/"),
    );
    await page.getByRole("dialog").getByRole("button", { name: "Delete draft" }).click();
    expect((await deleted).status()).toBe(200);

    expect(await rows(db.from("strategies").select("id").eq("id", strategyId))).toEqual([]);
    // The key row may stay as a marker of past history; every credential on it must be empty.
    for (const key of await keys()) {
      expect(Object.values(key), "a credential survived the delete").toEqual(
        Object.values(key).map(() => null),
      );
    }
    await expect
      .poll(liveJobs, { message: "a job of the deleted draft is still live", timeout: 45_000 })
      .toEqual([]);
  });
});
