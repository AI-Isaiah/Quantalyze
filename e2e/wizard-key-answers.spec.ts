/**
 * Phase 228 KEYANSWERS — human-UAT items 1 and 2, closed by test (founder
 * 2026-12-14, "Build the harness").
 *
 * WHAT THIS PROVES. On `/strategies/new/wizard`, at a TRUE 320 px viewport, a
 * same-account reconnect whose 409 answer carries the password outcome renders:
 *   - the outcome notice (`wizard-key-outcome-notice`) ABOVE the refusal
 *     envelope (`error-envelope`), both naming the caller's key;
 *   - the same sentence in the always-mounted polite LiveRegion;
 *   - no horizontal page overflow (WCAG 1.4.10) and neither box clipped;
 *   - zero axe violations with both rendered (the shared `buildAxe` rule set).
 *
 * WHY MOCKED, AND WHY THAT IS ENOUGH FOR THESE TWO ITEMS. Items 1 and 2 are about
 * how the browser lays out and exposes the answer, not about how the route
 * computes it (route.test.ts pins the bodies). Getting a real "updated" answer
 * needs a real broker login, which agents never type. So the
 * `create-with-key` POST is fulfilled in the browser and never reaches the
 * server or any validator. The bodies below copy the route's own emitters
 * (`venueAlreadyConnectedResponse`, `keyOrphanedResponse`, plus
 * `keySecretField` / `holderField`), as pinned in route.test.ts.
 *
 * ⚠️ VENUE. The MT5 card is behind the build-time `NEXT_PUBLIC_MT5_ENABLED`
 * flag, which the e2e-seeded build does not set. The notice path in
 * ConnectKeyStep is venue-agnostic (any credential-arm refusal carrying
 * `key_secret` renders it), so this spec drives the Binance card. The MT5 form
 * itself at 320 px is NOT covered here.
 *
 * ⚠️ VIEWPORT. An earlier manual attempt saw Chrome report innerWidth 480 when
 * asked for 320 (a headed window floor). The viewport is set through context
 * options and `window.innerWidth === 320` is asserted before anything else, so
 * a run that silently renders wider fails instead of passing at 480.
 *
 * Seeded: listed in ci.yml's e2e-seeded `Run seed-gated specs` step. Like
 * manager-keys.spec.ts it has NO seed-env self-skip, on purpose: this spec is
 * the record that closes two UAT items, so a run without the seed env must fail
 * (seedTestAllocator throws), never pass as a skip.
 */
import { test, expect, type Page, type Request } from "./helpers/hydration-guard";
import { buildAxe } from "./helpers/axe";
import { loginAs } from "./helpers/login";
import { assertNoReflow } from "./helpers/reflow";
import type { Locator } from "@playwright/test";
import { seedTestAllocator } from "./helpers/seed-test-project";

const VIEWPORT_WIDTH = 320;

// The longest nickname the route accepts is 100 characters
// (create-with-key/route.ts, `label.length > 100`). A long one gives the reflow
// and clip checks something to bite on.
const KEY_NAME =
  "Gold investor login on the broker live server for the long-only carry book, rotated December 2026";
const STRATEGY_NAME = "Carry book, long-only";
const KEY_ID = "0b6a8d1e-3c1f-4a52-9e7d-2f4b1c8a9d10";
const STRATEGY_ID = "6f1c2b7e-8d4a-4b3e-a9c5-1e2d3f4a5b60";

// Obviously fake, never credential-shaped. The fail-closed check below asserts
// that no request but the fulfilled one ever carries this secret.
const FAKE_KEY = "e2e-228-not-a-key";
const FAKE_SECRET = "e2e-228-not-a-secret";

// The notice sentence, written out here as an independent oracle rather than
// imported from key-secret-outcome.ts, so a change to the builder's copy is
// caught here too.
const UPDATED_SENTENCE = `We updated the password on your key "${KEY_NAME}". No new key or strategy was created.`;

type Body = Record<string, unknown>;

/** VENUE_ALREADY_CONNECTED + the strategy holder + `key_secret` (route.test.ts "names the key"). */
const CHANGED_PASSWORD_BODY: Body = {
  code: "VENUE_ALREADY_CONNECTED",
  error: "This account is already connected to an existing strategy.",
  strategy_name: STRATEGY_NAME,
  holder: {
    href: `/factsheet/${STRATEGY_ID}?from=strategies`,
    kind: "strategy",
    name: STRATEGY_NAME,
  },
  key_secret: { outcome: "updated", name: KEY_NAME },
};

/** KEY_ORPHANED + the key holder with its uuid + `key_secret` (keyOrphanedResponse). */
const ORPHANED_KEY_BODY: Body = {
  code: "KEY_ORPHANED",
  error: "This key is already stored, but no strategy uses it.",
  holder: {
    kind: "key",
    name: KEY_NAME,
    added_at: "2026-11-19T10:00:00Z",
    href: "/strategies",
    api_key_id: KEY_ID,
  },
  key_secret: { outcome: "updated", name: KEY_NAME },
};

/**
 * Seed, sign in, open the wizard, submit fake credentials whose
 * `create-with-key` POST is answered with `body` (409), and wait for the notice.
 * Returns the requests that carried the fake secret.
 */
async function reachAnswer(page: Page, body: Body): Promise<Request[]> {
  // The very first measurement: a wider render must not pass as 320.
  await page.goto("/login");
  expect(await page.evaluate(() => window.innerWidth)).toBe(VIEWPORT_WIDTH);

  const carriedSecret: Request[] = [];
  page.on("request", (req) => {
    if ((req.postData() ?? "").includes(FAKE_SECRET)) carriedSecret.push(req);
  });

  let fulfilled = 0;
  await page.route("**/api/strategies/create-with-key", async (route) => {
    fulfilled += 1;
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });

  const allocator = await seedTestAllocator({ role: "both" });
  await loginAs(page, allocator.email, allocator.password);
  await page.goto("/strategies/new/wizard");
  await expect(page).toHaveURL(/\/strategies\/new\/wizard(?!\/csv)/, {
    timeout: 10_000,
  });

  await page.getByTestId("wizard-exchange-binance").click();
  await page.getByLabel("API Key", { exact: true }).fill(FAKE_KEY);
  await page.locator("#wizard-api-secret").fill(FAKE_SECRET);
  await page.getByLabel("Key nickname (optional)").fill(KEY_NAME);
  await page.getByTestId("wizard-connect-submit").click();

  await expect(page.getByTestId("wizard-key-outcome-notice")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("error-envelope")).toBeVisible();
  expect(fulfilled, "the create-with-key POST is answered exactly once").toBe(1);
  return carriedSecret;
}

/** Items 1 and 2: names, order, live region, reflow, clip, axe. */
async function assertAnswerAt320(page: Page, carriedSecret: Request[]) {
  const notice = page.getByTestId("wizard-key-outcome-notice");
  const envelope = page.getByTestId("error-envelope");

  // The answer names the key, in the builder's exact sentence.
  await expect(notice).toHaveText(UPDATED_SENTENCE);
  await expect(notice).toHaveAttribute("data-outcome", "updated");

  // The polite channel carries the same sentence (it queues behind the
  // envelope's role="alert"; the notice itself carries no role).
  await expect(
    page.locator('[role="status"][aria-live="polite"].sr-only', {
      hasText: UPDATED_SENTENCE,
    }),
  ).toHaveCount(1);
  expect(await notice.getAttribute("role")).toBeNull();

  // Notice ABOVE the refusal (UI-SPEC §1).
  const nBox = await notice.boundingBox();
  const eBox = await envelope.boundingBox();
  expect(nBox && eBox && nBox.y + nBox.height <= eBox.y + 1).toBe(true);

  // Item 1 — 320 px reflow: no page overflow, neither box clipped.
  expect(await page.evaluate(() => window.innerWidth)).toBe(VIEWPORT_WIDTH);
  await assertNoReflow(page, '[data-testid="wizard-key-outcome-notice"]');
  await assertNoHorizontalSpill(notice, "key outcome notice");
  await assertNoHorizontalSpill(envelope, "refusal envelope");

  // Item 2 — axe with both rendered.
  const results = await buildAxe(page).analyze();
  expect(results.violations).toEqual([]);

  // Fail-closed: the fake secret went out once, to the fulfilled route only.
  expect(carriedSecret.map((r) => new URL(r.url()).pathname)).toEqual([
    "/api/strategies/create-with-key",
  ]);
}

/**
 * "No clipped text" at 320 px. The box lies inside the viewport's width, every
 * descendant box lies inside the box's width, so no word runs past an edge, and
 * no clipping descendant hides part of its content. The box's own vertical
 * extent is deliberately not measured against the scroll area: at
 * 320 px the envelope is taller than the scroll area, so a vertical clip test
 * would fail on ordinary scrolling (`assertNotClippedByAncestors` does exactly
 * that against #main-content).
 */
async function assertNoHorizontalSpill(locator: Locator, label: string) {
  const spill = await locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const out: string[] = [];
    if (box.left < -1 || box.right > window.innerWidth + 1) {
      out.push(`box ${box.left.toFixed(1)}..${box.right.toFixed(1)} vs viewport 0..${window.innerWidth}`);
    }
    for (const d of Array.from(el.querySelectorAll("*"))) {
      const r = d.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (d.classList.contains("sr-only")) continue;
      if (r.left < box.left - 1 || r.right > box.right + 1) {
        out.push(`${d.tagName.toLowerCase()} ${r.left.toFixed(1)}..${r.right.toFixed(1)} vs ${box.left.toFixed(1)}..${box.right.toFixed(1)}`);
      }
      // A descendant that clips (`truncate`, `line-clamp`, a fixed height with
      // overflow hidden) stays inside its parent's rect, so the rect test above
      // cannot see it. Any clipping box must hold all of its content.
      const cs = getComputedStyle(d);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
        const el2 = d as HTMLElement;
        if (el2.scrollWidth > el2.clientWidth + 1 || el2.scrollHeight > el2.clientHeight + 1) {
          out.push(`${d.tagName.toLowerCase()} clips its content (scroll ${el2.scrollWidth}x${el2.scrollHeight} > client ${el2.clientWidth}x${el2.clientHeight})`);
        }
      }
    }
    if (el.scrollWidth > el.clientWidth + 1) {
      out.push(`scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
    }
    return out;
  });
  expect(spill, `${label}: content spills horizontally at 320 px`).toEqual([]);
}

test.describe("Phase 228 KEYANSWERS — the reconnect answer at 320 px, and axe", () => {
  test.use({ viewport: { width: VIEWPORT_WIDTH, height: 900 } });

  test("changed password on a connected key: the notice names the key above the refusal, reflows at 320 px, zero axe violations", async ({
    page,
  }) => {
    const carried = await reachAnswer(page, CHANGED_PASSWORD_BODY);
    await assertAnswerAt320(page, carried);
    // The refusal still names the strategy it is about.
    await expect(page.getByTestId("error-envelope-holder-link")).toContainText(
      STRATEGY_NAME,
    );
  });

  test("changed password on an orphaned key: the notice and the refusal both name the key, reflow at 320 px, zero axe violations", async ({
    page,
  }) => {
    const carried = await reachAnswer(page, ORPHANED_KEY_BODY);
    await assertAnswerAt320(page, carried);
    // The orphan refusal names the key in its fix line and in the in-place
    // finish control.
    await expect(page.getByTestId("error-envelope")).toContainText(
      `To finish setting up with your key “${KEY_NAME}”`,
    );
    const finish = page.getByTestId("wizard-orphan-finish-setup");
    await expect(finish).toHaveText(`Finish setup on “${KEY_NAME}”`);
    await assertNoHorizontalSpill(finish, "finish-setup control");
  });
});
