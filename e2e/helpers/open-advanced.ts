import { expect, type Page } from "@playwright/test";

/**
 * Phase 196 (D-04) — the factsheet opens as a summary strip, one equity figure and one
 * Main metrics table; every other section lives behind the collapsed `details#factsheet-advanced`
 * disclosure, and its contents mount only on the first open. A spec whose locators reach
 * Performance, Distribution, Heatmaps, Stress, Signatures, Streaks or the Detailed metrics rail
 * opens it first. Fails loud when the disclosure is absent (a 404 or login page must not pass).
 *
 * Clicks the summary only when the disclosure is closed, so a viewer whose stored state is
 * already open does not get it toggled shut.
 */
export async function openAdvanced(page: Page): Promise<void> {
  const advanced = page.locator("details#factsheet-advanced");
  await expect(advanced, "details#factsheet-advanced did not render").toBeVisible({ timeout: 15_000 });
  if (!(await advanced.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await page.locator("#factsheet-advanced > summary").click();
  }
  await expect(page.locator("#factsheet-advanced [data-advanced-contents]")).toBeVisible({ timeout: 15_000 });
}

/**
 * Open one closed line of the Overview (`ClosedRow`) by its title. Its content mounts on the first
 * click, so a scan that does not open it finds nothing there and passes. Fails when the line is
 * missing, did not start closed or did not open.
 */
async function openClosedRow(page: Page, title: string): Promise<void> {
  // A click before the page is interactive would do nothing.
  await page.waitForLoadState("networkidle");
  const row = page.getByRole("button", { name: title });
  await expect(row, `"${title}" did not start closed`).toHaveAttribute("aria-expanded", "false");
  await row.click();
  await expect(row, `"${title}" did not open`).toHaveAttribute("aria-expanded", "true");
}

/** The Overview's "Full factsheet". The calendar is its last chart to arrive: its code loads after the click. */
export async function openFullFactsheet(page: Page): Promise<void> {
  await openClosedRow(page, "Full factsheet");
  await expect(
    page.locator('#factsheet-main [aria-label^="Daily-return calendar for"] svg').first(),
    "the opened factsheet shows no calendar",
  ).toBeVisible({ timeout: 20_000 });
}

/** The Overview's "More risk figures": three figures, each loaded after the click. */
export async function openMoreRiskFigures(page: Page): Promise<void> {
  await openClosedRow(page, "More risk figures");
  const risk = page.locator('[data-tab-panel="risk"]');
  for (const id of ["alpha-beta-decomposition", "regime-detector", "correlation-matrix"]) {
    const figure = risk.locator(`[data-widget-id="${id}"]`);
    await expect(figure, `"More risk figures" does not show ${id}`).toBeVisible();
    await expect(figure.getByText(/^Loading /), `${id} is still loading`).toHaveCount(0, { timeout: 20_000 });
  }
}
