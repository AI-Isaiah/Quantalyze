/**
 * The factsheet PDF, made for real.
 *
 * Why: every other test of `/api/factsheet/[id]/pdf` replaces the browser with a fake, so a
 * puppeteer update that breaks printing would stay green. Here the route starts the runner's Chrome,
 * and the text is read back out of the file it returns. Production uses another Chromium build
 * (`@sparticuz/chromium`), so this does not replace a look at a production PDF after such an update.
 *
 * CI keeps the file as the artifact `factsheet-pdf-proof`. It holds seeded, made-up data only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test, expect } from "./helpers/hydration-guard";
import { cleanupStrategiesByNamePrefix, seedStrategyWithHistory } from "./helpers/seed-test-project";

const HAS_SEED_ENV = !!process.env.TEST_SUPABASE_URL && !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
const NAME = "Printed Factsheet Proof";
const FILE = "pdf-proof/factsheet.pdf";

test.describe("factsheet PDF", () => {
  test.skip(!HAS_SEED_ENV, "factsheet-pdf: seed env vars not wired");

  test.afterAll(async () => {
    if (HAS_SEED_ENV) await cleanupStrategiesByNamePrefix(NAME);
  });

  test("a published factsheet prints as a full PDF with the strategy's name", async ({ request }) => {
    test.setTimeout(120_000);
    const id = await seedStrategyWithHistory({ days: 1100, name: NAME, anchorMs: Date.UTC(2026, 3, 15) });

    const res = await request.get(`/api/factsheet/${id}/pdf`, { timeout: 60_000 });
    expect(res.status(), res.ok() ? "" : await res.text()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    const pdf = await res.body();
    fs.mkdirSync("pdf-proof", { recursive: true });
    fs.writeFileSync(FILE, pdf);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const text = execFileSync("pdftotext", ["-layout", FILE, "-"], { encoding: "utf8" });
    // pdftotext ends every page with a form feed.
    expect(text.split("\f").length - 1, "pages").toBeGreaterThan(1);
    expect(text.replace(/\s+/g, "").length, "characters of text").toBeGreaterThan(3_000);
    expect(text.replace(/\s+/g, " ")).toContain(NAME);
  });
});
