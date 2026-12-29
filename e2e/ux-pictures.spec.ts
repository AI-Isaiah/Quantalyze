/**
 * Pictures of an allocator with a FILLED book, for people to judge how the pages look.
 *
 * Run by hand through `.github/workflows/ux-pictures.yml`; no pull request runs it. The production test
 * users have no holdings, and a real book must not be photographed, so nobody had seen these pages filled.
 *
 * ⛔ The pictures are uploaded from a public repository. Every name and figure below is invented, and
 * `requireLoopback` refuses any database that is not on this machine.
 */
import { mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/hydration-guard";
import { loginAs } from "./helpers/login";
import {
  insertApiKeyViaRpc,
  seedAllocatorBook,
  seedStrategyWithHistory,
  seedTestAllocator,
} from "./helpers/seed-test-project";

const OUT = "ux-pictures";
const DAYS = 400;
const BOOK_USD = 1_000_000;
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
];

function requireLoopback(name: string): string {
  const value = process.env[name] ?? "";
  const host = value ? new URL(value).hostname : "(unset)";
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`${name} must point at this machine, not at ${host}`);
  }
  return value;
}

/** Invented daily returns, the same on every run. */
function inventedReturns(seed: number, drift: number, swing: number): number[] {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: DAYS }, () => drift + (next() + next() + next() - 1.5) * swing);
}

async function seedFilledBook(): Promise<{ email: string; password: string }> {
  const admin = createClient(
    requireLoopback("TEST_SUPABASE_URL"),
    process.env.TEST_SUPABASE_SERVICE_ROLE_KEY ?? "",
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const write = async (what: string, run: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await run;
    if (error) throw new Error(`seedFilledBook (${what}) failed: ${error.message}`);
  };

  const allocator = await seedTestAllocator();
  const { apiKeyId: first } = await seedAllocatorBook({ allocatorUserId: allocator.userId, days: DAYS });
  const second = await insertApiKeyViaRpc(admin, {
    userId: allocator.userId,
    exchange: "okx",
    label: "Sample account two",
    apiKeyEncrypted: "e2e-placeholder-ciphertext",
    venueAccountId: "e2e-sample-two",
  });

  // A finished sync: without it the pages hide their key figures behind a "may be stale" notice.
  const synced = { sync_status: "complete", last_sync_at: new Date().toISOString() };
  await write("first account", admin.from("api_keys").update({ ...synced, label: "Sample account one" }).eq("id", first));
  await write("second account", admin.from("api_keys").update(synced).eq("id", second));

  const day = (i: number) => new Date(Date.now() - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10);
  const series = [
    { key: first, r: inventedReturns(11, 0.0007, 0.016) },
    { key: second, r: inventedReturns(29, 0.0004, 0.028) },
  ];
  await write("daily returns", admin.from("csv_daily_returns").insert(
    series.flatMap(({ key, r }) => r.slice(1).map((daily_return, i) => ({
      allocator_id: allocator.userId, api_key_id: key, date: day(i + 1), daily_return,
    }))),
  ));

  // The book curve is the 60/40 mix of the two accounts and ends at exactly BOOK_USD.
  const mix = series[0].r.map((r, i) => 0.6 * r + 0.4 * series[1].r[i]);
  let level = 1;
  const growth = mix.map((r, i) => (level *= i === 0 ? 1 : 1 + r));
  const curve = growth.map((g, i) => ({ date: day(i), equity_usd: (BOOK_USD * g) / growth[DAYS - 1] }));
  await write("book curve", admin.from("allocator_equity_derived").upsert({
    allocator_id: allocator.userId,
    kind: "equity_curve",
    payload: {
      version: 2, is_trustworthy: true, curve, flags: [], degrade_reasons: [],
      returns: mix.slice(1).map((r, i) => ({ date: day(i + 1), r })),
      // Each account's capital, 60/40; without it the Scenario tab does not offer the allocation.
      key_terminals: [[first, 0.6], [second, 0.4]].map(([api_key_id, share]) => ({
        api_key_id, level_usd: BOOK_USD * Number(share), priced_through: day(DAYS - 1),
        reading_day: day(DAYS - 1), basis: "account_equity",
      })),
    },
  }, { onConflict: "allocator_id,kind" }));

  // The seeder already wrote 100,000 in BTC for the first account; the spot rows add up to BOOK_USD.
  const row = (api_key_id: string, venue: string, symbol: string, value_usd: number, mark_price: number) => ({
    allocator_id: allocator.userId, api_key_id, venue, symbol, asof: day(DAYS - 1), holding_type: "spot",
    side: "long", quantity: value_usd / mark_price, value_usd, mark_price,
  });
  const future = (symbol: string, side: string, value: number, entry_price: number, mark: number) => ({
    ...row(second, "okx", symbol, value, mark), holding_type: "derivative", side, entry_price,
    unrealized_pnl_usd: (value / mark) * (mark - entry_price) * (side === "short" ? -1 : 1),
  });
  const spot = [
    row(first, "binance", "ETH", 260_000, 4_000),
    row(first, "binance", "SOL", 90_000, 200),
    row(first, "binance", "USDT", 150_000, 1),
    row(second, "okx", "BTC", 240_000, 100_000),
    row(second, "okx", "USDC", 160_000, 1),
  ];
  const futures = [
    future("BTC-USDT-SWAP", "long", 180_000, 96_000, 100_000),
    future("ETH-USDT-SWAP", "short", 120_000, 3_900, 4_000),
  ];
  // Eighty-nine earlier days that follow the book curve, so the exposure charts draw a line, not a dot.
  const earlier = Array.from({ length: 89 }, (_, k) => DAYS - 90 + k).flatMap((i) =>
    [row(first, "binance", "BTC", 100_000, 100_000), ...spot].map((r) => {
      const share = growth[i] / growth[DAYS - 1];
      return { ...r, asof: day(i), quantity: r.quantity * share, value_usd: r.value_usd * share };
    }));
  await write("spot holdings", admin.from("allocator_holdings").insert(spot));
  await write("open positions", admin.from("allocator_holdings").insert(futures));
  await write("earlier holdings", admin.from("allocator_holdings").insert(earlier));
  return allocator;
}

/** The first screen, then the whole page: the app scrolls inside <main>, so the window grows to fit it. */
async function photograph(page: Page, name: string): Promise<void> {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(1_500);
    const file = `${OUT}/${name}-${size.width}`;
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector("main")?.scrollTo(0, 0);
    });
    await page.screenshot({ path: `${file}-top.jpg`, type: "jpeg", quality: 75 });
    const full = await page.locator("main").first().evaluate((el) => el.scrollHeight);
    await page.setViewportSize({ width: size.width, height: Math.min(Math.max(full, size.height), 16_000) });
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: `${file}.jpg`, type: "jpeg", quality: 65, fullPage: true });
  }
}

test("pictures of a filled book: Overview, Risk, Holdings, Scenario", async ({ page }) => {
  test.setTimeout(600_000);
  requireLoopback("NEXT_PUBLIC_SUPABASE_URL");
  mkdirSync(OUT, { recursive: true });
  const allocator = await seedFilledBook();
  const added: string[] = [];
  for (const [name, dailyGrowth] of [["Sample Harbour", 0.0006], ["Sample Meridian", 0.0009]] as const) {
    added.push(await seedStrategyWithHistory({
      // One day after the book, as in layout-narrow: otherwise the window ends before the book does.
      days: DAYS, name, codename: name, withDailyReturns: true, anchorMs: Date.now() + 86_400_000, dailyGrowth,
    }));
  }
  await loginAs(page, allocator.email, allocator.password);

  // Without these checks the run could deliver good-looking pictures of an empty page.
  await page.goto("/allocations");
  await expect(page.locator('svg[aria-label^="Equity chart"]').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-tab-panel="risk"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByText("Analytics may be stale")).toHaveCount(0);
  await photograph(page, "overview-and-risk");

  await page.setViewportSize(SIZES[3]);
  await page.goto("/allocations?tab=holdings");
  await expect(page.getByText("BTC-USDT-SWAP").first()).toBeVisible({ timeout: 30_000 });
  await photograph(page, "holdings");

  await page.setViewportSize(SIZES[3]);
  await page.goto("/allocations?tab=scenario");
  await expect(page.getByRole("radio", { name: "From my allocation" })).toBeChecked({ timeout: 30_000 });
  await page.click('button:has-text("Browse strategies")');
  for (const id of added) await page.locator(`[data-testid="browse-add-${id}"]`).click({ timeout: 30_000 });
  await page.click('[aria-label="Close drawer"]');
  for (const id of added) {
    await page.locator(`#weight-${id}`).fill("0.2");
    await page.locator(`#weight-${id}`).blur();
  }
  await expect(page.locator('[data-testid="scenario-footer-reset"]')).toBeVisible();
  await photograph(page, "scenario");
});
