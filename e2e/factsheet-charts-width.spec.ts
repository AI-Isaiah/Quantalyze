/**
 * Phase 313 (DP B4, B5, S1; Q S26, S34): the published factsheet's charts, measured in a real browser.
 *
 * Why: the charts were 880-unit drawings scaled to the screen, so the equity chart's axis was 4 px on
 * a phone and the signature charts' 5 px on a full desktop, and nothing in CI could see it because
 * every gate compared the drawing with itself. Here the text is measured as it is painted.
 *
 * The German-language case is a hydration check: a number printed in the reader's own locale differs
 * from the server's text, and the shared `test` fixture fails on that error.
 */
import fs from "node:fs";
import { test, expect, type Page } from "./helpers/hydration-guard";
import { cleanupStrategiesByNamePrefix, seedStrategyWithHistory, setSeededStrategyNameAndTags } from "./helpers/seed-test-project";
import { openAdvanced } from "./helpers/open-advanced";

const HAS_SEED_ENV = !!process.env.TEST_SUPABASE_URL && !!process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
const NAME = "Charts At Width, A Long Strategy Name";

test.describe("factsheet charts are read at their real size", () => {
  test.skip(!HAS_SEED_ENV, "factsheet-charts-width: seed env vars not wired; an empty page would pass");

  let id: string;
  test.beforeAll(async () => {
    // Three years ending inside the bundled benchmark prices, so every panel has something to draw. Without
    // `withDailyReturns`: that makes a CSV record, which has no signature charts.
    id = await seedStrategyWithHistory({ days: 1100, name: NAME, anchorMs: Date.UTC(2026, 3, 15) });
  });
  test.afterAll(async () => {
    if (HAS_SEED_ENV) await cleanupStrategiesByNamePrefix(NAME);
  });

  async function open(page: Page, width: number) {
    await page.setViewportSize({ width, height: 900 });
    const res = await page.goto(`/factsheet/${id}/v2`);
    expect(res?.status()).toBe(200);
    await expect(page.locator("#factsheet-main")).toBeVisible({ timeout: 15_000 });
  }

  /** Every chart's scale, height and text problems, as painted. */
  const measure = (page: Page) =>
    page.locator('#factsheet-main svg[viewBox]:has(text)').evaluateAll((svgs) =>
      svgs.map((svg) => {
        const box = svg.getBoundingClientRect();
        const label = svg.getAttribute("aria-label") ?? svg.closest("[aria-label]")?.getAttribute("aria-label") ?? "?";
        const scale = (svg as SVGSVGElement).getScreenCTM()?.a ?? 0;
        const texts = Array.from(svg.querySelectorAll("text")).map((t) => {
          const r = t.getBoundingClientRect();
          return { s: t.textContent ?? "", px: parseFloat(getComputedStyle(t).fontSize) * scale, l: r.left, r: r.right, t: r.top, b: r.bottom };
        });
        const problems: string[] = [];
        for (const [i, a] of texts.entries()) {
          if (a.px < 9.95) problems.push(`"${a.s}" is ${a.px.toFixed(1)} px`);
          if (a.l < box.left - 1 || a.r > box.right + 1 || a.t < box.top - 1 || a.b > box.bottom + 1) problems.push(`"${a.s}" is cut`);
          for (const b of texts.slice(i + 1)) {
            // 3 px of vertical slack: a text box includes line spacing that no glyph reaches.
            if (a.l < b.r && b.l < a.r && a.t + 3 < b.b && b.t + 3 < a.b) problems.push(`"${a.s}" touches "${b.s}"`);
          }
        }
        return { label, width: box.width, height: box.height, problems };
      }),
    );

  for (const width of [390, 768, 1024, 1440]) {
    test(`${width} px: chart text is 10 px or more, nothing cut or touching, sensible heights`, async ({ page }) => {
      test.setTimeout(120_000);
      await open(page, width);
      await openAdvanced(page);
      // The signature sections mount when they come near the screen.
      await page.locator("#factsheet-signatures").scrollIntoViewIfNeeded();
      await expect(page.getByText("Returns Cross Signatures, 1-day horizon")).toBeAttached({ timeout: 15_000 });
      // Off-screen charts skip layout until they are reached, and more of them mount on the way down. So show
      // every chart, counting again at each step, and read them after that.
      const charts = page.locator("#factsheet-main svg[viewBox]:has(text)");
      let read = await measure(page);
      await expect(async () => {
        for (let i = 0; i < (await charts.count()); i++) await charts.nth(i).scrollIntoViewIfNeeded();
        read = await measure(page);
        expect(read.flatMap((c) => c.problems.map((p) => `${c.label}: ${p}`))).toEqual([]);
      }).toPass({ timeout: 30_000 });
      for (const c of read) console.log(`CHARTWIDTH ${width} ${c.width.toFixed(0)}x${c.height.toFixed(0)} ${c.label}`);
      expect(read.length, "charts read").toBeGreaterThan(15);

      const height = (start: string) => read.find((c) => c.label.startsWith(start))?.height ?? 0;
      expect(height("Cumulative"), "equity chart").toBeGreaterThanOrEqual(220);
      expect(height("Drawdown"), "drawdown chart").toBeGreaterThanOrEqual(120);
      const pairs = read.filter((c) => / around a (win|loss) /.test(c.label)).map((c) => c.width);
      expect(pairs.length, "signature charts read").toBeGreaterThan(7);
      expect(Math.min(...pairs), "narrowest signature chart").toBeGreaterThanOrEqual(240);
      // Two in a row by the width of their own section, not of the screen: a client's own page has a side menu.
      const perRow = (px: number) =>
        page.locator("#factsheet-signatures").evaluate((section, w) => {
          section.style.width = `${w}px`;
          const lefts = Array.from(section.querySelectorAll('svg[aria-label*=" around a "]'), (c) => Math.round(c.getBoundingClientRect().left));
          section.style.width = "";
          return new Set(lefts).size;
        }, px);
      expect([await perRow(400), await perRow(560)], "signature charts in a row at 400 and 560 px").toEqual([1, 2]);
      const crowded = await page.locator("#factsheet-main figure > header:has(> div + div)").evaluateAll((headers) =>
        headers.flatMap((h) => {
          const [title, tools] = Array.from(h.children, (c) => c.getBoundingClientRect());
          return title.bottom > tools.top && title.top < tools.bottom && tools.left - title.right < 8 ? [h.querySelector("h3")?.textContent] : [];
        }),
      );
      expect(crowded, "chart titles that touch their buttons").toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "sideways page scroll").toBeLessThanOrEqual(0);
      if (width >= 768) {
        const cut = await page.getByRole("region", { name: "Worst 10 drawdowns" }).evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(cut, "px of the drawdown table cut at the side").toBeLessThanOrEqual(0);
      }
    });
  }

  test("no headline figure breaks and no headline label is cut, on the factsheet, the tear sheet and paper", async ({ page }) => {
    const wrong = () =>
      page.locator('[data-testid="factsheet-kpi-value"], [data-testid="factsheet-kpi-label"], [data-testid="factsheet-kpi-bench"]').evaluateAll((els) =>
        els.flatMap((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const cell = el.parentElement!.getBoundingClientRect();
          const lines = Math.round(text.height / parseFloat(getComputedStyle(el).lineHeight));
          const whole = text.right <= cell.right && el.scrollWidth <= el.clientWidth + 1;
          return whole && lines <= 1 ? [] : [`"${el.textContent}": ${lines} lines, whole ${whole}`];
        }),
      );
    for (const path of ["v2", "tearsheet"]) {
      for (const width of [320, 390, 768, 1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/factsheet/${id}/${path}`);
        await expect(page.getByTestId("factsheet-kpi-value").first()).toBeVisible({ timeout: 15_000 });
        expect(await wrong(), `${path} at ${width}`).toEqual([]);
      }
      await page.emulateMedia({ media: "print" });
      await page.setViewportSize({ width: 624, height: 864 });
      expect(await wrong(), `${path} on paper`).toEqual([]);
      await page.emulateMedia({ media: null });
    }
  });

  test("a chart keeps its height when the browser takes over, so the page does not jump", async ({ page, browser }) => {
    const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 900 } });
    const bare = await plain.newPage();
    await bare.goto(`/factsheet/${id}/v2`);
    // Off-screen figures are skipped by the browser and report a placeholder size, so show the chart first.
    const served = bare.locator("figure svg").first();
    await served.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await served.boundingBox())?.height, { message: "the chart as the server sent it" }).toBe(280);
    await plain.close();
    await open(page, 390);
    const chart = page.locator("figure svg").first();
    await expect(chart).toHaveAttribute("viewBox", /^0 0 3\d\d 280$/);
    await chart.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await chart.boundingBox())?.height, { message: "the chart drawn by the browser" }).toBe(280);
  });

  test("a strategy that is not published answers 404 on every factsheet address", async ({ request }) => {
    const hidden = await seedStrategyWithHistory({ days: 30, name: `${NAME} hidden` });
    await setSeededStrategyNameAndTags({ strategyId: hidden, name: `${NAME} hidden`, strategyTypes: ["spot"], status: "private" });
    for (const path of ["", "/v2", "/tearsheet"]) {
      expect((await request.get(`/factsheet/${id}${path}`)).status(), `published ${path}`).toBe(200);
      const res = await request.get(`/factsheet/${hidden}${path}`);
      expect(res.status(), `not published ${path}`).toBe(404);
      expect(await res.text(), `not published ${path}`).not.toContain(NAME);
    }
  });

  test("a downloaded chart is a complete picture", async ({ page }) => {
    await open(page, 390);
    const figure = page.locator("figure").first();
    await figure.locator("summary", { hasText: "Export" }).click();
    const [svgFile] = await Promise.all([page.waitForEvent("download"), figure.getByRole("button", { name: "SVG" }).click()]);
    const svg = fs.readFileSync(await svgFile.path(), "utf8");
    expect(svg).not.toContain("var(");
    expect(svg).toContain("@font-face");
    // The seeded strategy has no verification row, so the chart names no source.
    for (const word of [NAME, "Source unavailable", "Quantalyze", "2026"]) expect(svg).toContain(word);

    const [pngFile] = await Promise.all([page.waitForEvent("download"), figure.getByRole("button", { name: "PNG" }).click()]);
    const b64 = fs.readFileSync(await pngFile.path()).toString("base64");
    // The curve is in the strategy colour (#1B6B5A). Before Phase 313 the saved picture had none.
    const seen = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      let teal = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - 27) < 12 && Math.abs(px[i + 1] - 107) < 12 && Math.abs(px[i + 2] - 90) < 12) teal++;
      }
      return { width: img.width, teal };
    }, b64);
    console.log(`CHARTEXPORT ${JSON.stringify(seen)}`);
    expect(seen.width).toBe(2016);
    expect(seen.teal).toBeGreaterThan(1500);
  });

  test("printing redraws the charts for paper", async ({ page }) => {
    await open(page, 1440);
    // Until the chart has taken over from the server's 880-unit drawing it does not hear the print event.
    await expect(page.locator("figure svg").first()).not.toHaveAttribute("viewBox", /^0 0 880 /);
    await page.evaluate(() => {
      window.addEventListener("beforeprint", () => {
        (window as unknown as { paper: string | null }).paper = document.querySelector("figure svg")!.getAttribute("viewBox");
      });
    });
    await page.pdf({ format: "Letter" });
    expect(await page.evaluate(() => (window as unknown as { paper: string | null }).paper)).toBe("0 0 624 280");
  });

  test("the daily calendar's labels print at 7 pt or more", async ({ page }) => {
    // It is not redrawn for paper like the other charts: its cells shrink to the column, and its labels must not.
    await open(page, 1440);
    await openAdvanced(page);
    const labels = page.locator(".factsheet-v2-calendar").first().locator("svg text");
    await labels.first().scrollIntoViewIfNeeded();
    await page.emulateMedia({ media: "print" });
    await page.setViewportSize({ width: 624, height: 864 });
    await labels.first().scrollIntoViewIfNeeded();
    const print = () =>
      labels.evaluateAll((texts) => ({
        count: texts.length,
        smallestPt: Math.min(...texts.map((t) => parseFloat(getComputedStyle(t).fontSize) * ((t as SVGTextElement).getScreenCTM()?.a ?? 0) * 0.75)),
        width: texts[0]?.closest("svg")?.getBoundingClientRect().width ?? Infinity,
      }));
    await expect(async () => {
      const read = await print();
      expect(read.count, "labels read").toBeGreaterThan(10);
      expect(read.width, "the calendar fits the paper").toBeLessThanOrEqual(624);
      expect(read.smallestPt, "smallest label in pt").toBeGreaterThanOrEqual(7);
    }).toPass({ timeout: 15_000 });
  });

  test("the data notes block is shown when a note is in it, and only then, on screen and on paper", async ({ page }) => {
    // Every missing-day and stale-fetch sentence depends on this CSS rule, which jsdom does not apply.
    for (const path of ["v2", "tearsheet"]) {
      await page.goto(`/factsheet/${id}/${path}`);
      await expect(page.locator("#factsheet-main")).toBeVisible({ timeout: 15_000 });
      for (const media of ["screen", "print"] as const) {
        await page.emulateMedia({ media });
        const shown = await page.getByTestId("data-notes").evaluate((el) => {
          const display = () => getComputedStyle(el).display;
          const copy = el.innerHTML;
          el.querySelectorAll("p").forEach((p) => p.remove());
          const empty = display();
          el.lastElementChild!.append(Object.assign(document.createElement("p"), { textContent: "a note" }));
          const filled = display();
          const height = el.getBoundingClientRect().height;
          el.innerHTML = copy;
          return { empty, filled, tall: height > 10 };
        });
        expect(shown, `${path}, ${media}`).toEqual({ empty: "none", filled: "grid", tall: true });
      }
      await page.emulateMedia({ media: null });
    }
  });

  test("the tear sheet PDF numbers its pages with the route's own print options", async ({ page }) => {
    await page.goto(`/factsheet/${id}/tearsheet`);
    await expect(page.locator("#tearsheet-main")).toBeVisible({ timeout: 15_000 });
    const print = () =>
      page.pdf({ format: "Letter", printBackground: true, margin: { top: "0.75in", bottom: "0.75in", left: "0.75in", right: "0.75in" } });
    const numbered = (await print()).length;
    // The same document without the page number rule: if the browser had ignored it, nothing would change.
    const removed = await page.evaluate(() => {
      const style = Array.from(document.querySelectorAll("style")).find((s) => s.textContent?.includes("counter(pages)"));
      if (style) style.textContent = style.textContent!.replace(/content: "Page "[^;]*;/, "content: none;");
      return style?.textContent?.includes("content: none") ?? false;
    });
    expect(removed).toBe(true);
    const plain = (await print()).length;
    console.log(`TEARSHEETPDF numbered ${numbered} plain ${plain}`);
    expect(numbered - plain).toBeGreaterThan(300);
  });

  test("the timeline is set from the keyboard", async ({ page }) => {
    await open(page, 1440);
    const start = page.getByRole("slider", { name: "First day shown" });
    const before = await start.getAttribute("aria-valuetext");
    await start.focus();
    await page.keyboard.press("PageUp");
    await expect(start).not.toHaveAttribute("aria-valuetext", before ?? "");
    await expect(start).toHaveAttribute("aria-valuenow", "30");
    await expect(page.getByText(/^Selected range/).first()).toBeVisible();
  });

  test.describe("a German browser", () => {
    test.use({ locale: "de-DE" });
    test("reads the numbers the server wrote", async ({ page }) => {
      await open(page, 1440);
      await openAdvanced(page);
      await expect(page.getByText(/1,[01]\d\d samples in visible window/)).toBeVisible();
    });
  });
});
