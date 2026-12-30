import { NextRequest, NextResponse } from "next/server";
import type { Browser } from "puppeteer-core";
import { createAdminClient } from "@/lib/supabase/admin";
import { withPublishedOnly } from "@/lib/visibility";
import { extractAnalytics } from "@/lib/queries";
import {
  launchBrowser,
  acquirePdfSlot,
  PDF_QUEUE_TIMEOUT_MESSAGE,
} from "@/lib/puppeteer";
import { publicIpLimiter, checkLimit, getClientIp, rateLimitDenyJson } from "@/lib/ratelimit";
import { sanitizeFilename } from "@/lib/sanitize-filename";
import { safeCompare } from "@/lib/timing-safe-compare";
import { captureToSentry } from "@/lib/sentry-capture";
import { analyticsHold, HELD_RERUN_CACHE_CONTROL } from "@/lib/analytics-hold";

export const maxDuration = 30;

/**
 * audit-2026-05-07 C-0090 — self-recursion fence.
 *
 * The PDF route launches a headless Chromium and `page.goto(...)`s the
 * SAME deployment's `/factsheet/[id]` HTML page to render its visual
 * output. That HTML page is canonically a leaf (it does not embed
 * `<img src="/api/factsheet/.../pdf">` or trigger another PDF render),
 * but the architecture has two latent recursion hazards:
 *
 *   1. If a future component on `/factsheet/[id]` ever fetches the PDF
 *      endpoint (e.g. a "download PDF" iframe preview), the inner
 *      puppeteer would launch another puppeteer, ad infinitum — under
 *      cold-start that doubles every level and exhausts the lambda's
 *      acquirePdfSlot semaphore.
 *   2. Inlining the render via renderToStaticMarkup (the canonical fix)
 *      is a significant refactor: the HTML page is a Server Component
 *      with disclosure-tier-aware data fetching, async params, and a
 *      full layout tree. The PDF route would need to either duplicate
 *      that logic or import + render it directly — neither is small.
 *
 * Pragmatic closure (per audit brief): set a recognizable User-Agent
 * on the puppeteer page, and have THIS route refuse any request that
 * carries it. Re-entry is then provably impossible: even if someone
 * spoofs the UA externally, the worst they can do is get a 508 back.
 *
 * The User-Agent value is versioned so a future refactor that switches
 * to inline render can leave the fence in place (defense in depth)
 * without colliding with downstream User-Agent telemetry / WAF rules.
 */
export const PDF_RENDERER_USER_AGENT = "Quantalyze-PDF-Renderer/1.0";

/**
 * Phase 196 D-08 — the render opened Advanced but its contents never mounted. Thrown
 * so the catch below answers 503 and reports to Sentry instead of returning a PDF that
 * silently lacks the sections the founder's LP report carried before this phase.
 */
class AdvancedOpenError extends Error {
  constructor(cause: unknown) {
    super("Advanced did not mount before the render budget ended", { cause });
    this.name = "AdvancedOpenError";
  }
}

// Phase-4 red-team / audit-2026-05-07 — explicit allow-list for the
// puppeteer goto host. Pre-fix, `appUrl(req)` blindly trusted
// `req.nextUrl.origin` (derived from the inbound Host header), so any
// caller able to spoof Host (custom proxy, `curl --resolve`, self-hosted
// deploy, `vercel dev`) could drive the production puppeteer instance
// to fetch attacker-controlled content with full network privileges.
// Defense-in-depth: even with Vercel's edge host-validation, the route
// MUST validate locally so the security contract holds on every
// deployment shape (preview, prod, self-hosted, dev).
// Phase 164.6.6.3.5 DOMAINONE D-06 / D-14: `quantalyze.xyz` is the canonical
// production host (PROD's NEXT_PUBLIC_APP_URL). `quantalyze-rho.vercel.app`
// stays while the redirect to xyz is young (D-14). The old .com hosts were
// removed: that domain belongs to an unrelated third party, so a request
// carrying it must never drive puppeteer.
const APP_URL_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  "quantalyze.xyz",
  "quantalyze-rho.vercel.app",
]);

/** Validates `host` against the production allowlist OR the current
 *  deployment URL (`VERCEL_URL`) so preview deployments still work without
 *  being open-ended. Returns false on production VERCEL_ENV when host is
 *  outside the allowlist + VERCEL_URL pair. */
function isHostAllowed(host: string): boolean {
  if (APP_URL_ALLOWED_HOSTS.has(host)) return true;
  // Vercel injects `VERCEL_URL` per deployment (e.g.
  // `quantalyze-abc123-team.vercel.app`). Accepting the current
  // deployment's own host lets preview branches render their own
  // factsheets without manual allowlist edits.
  const vercelUrl = process.env.VERCEL_URL;
  if (typeof vercelUrl === "string" && vercelUrl.length > 0 && host === vercelUrl) {
    return true;
  }
  return false;
}

// Cluster L / Fix C-0086 — resolve the inner factsheet URL from the request
// origin first, falling back to NEXT_PUBLIC_APP_URL only when origin is
// unavailable (e.g. unit tests that bypass NextRequest plumbing). The legacy
// behavior — env fallback to `http://localhost:3000` — silently caused
// production puppeteer to navigate to localhost (15s timeout → 500) if the
// public env var was misconfigured. Preferring origin guarantees the inner
// page render hits the SAME deployment serving this request, which is also
// the only correct behavior for preview deployments.
//
// Why the `origin !== "null"` guard: per the WHATWG URL spec, opaque-origin
// URLs (e.g. `file://`, sandboxed iframes, certain SSR contexts that
// construct a NextRequest without a real host) serialize their origin as
// the LITERAL string `"null"` — not the JS `null` value. Without this
// guard, those callers would produce `page.goto("null/factsheet/<id>")`
// and silently 500. The string-compare is deliberate (and load-bearing);
// DO NOT remove or simplify to a truthy-check during refactors — fall
// through to the env/localhost branch in that case instead.
//
// Audit-2026-05-07 red-team — origin is host-header-derived, so we MUST
// validate it against an allowlist in production. The env fallback is
// gated on non-production VERCEL_ENV: in production VERCEL_ENV the
// fallback is unreachable by contract, and we return null so the caller
// hard-fails (no fingerprintable side-channel via deleted env).
//
// Function-form (vs module-load const) preserved so vi.resetModules() in
// tests can drop a stale value, mirroring the cron route's appUrl() pattern.
function appUrl(req: NextRequest): string | null {
  const origin = req.nextUrl.origin;
  // origin !== "null" — literal string from opaque-origin URLs, see comment block above.
  if (origin && origin !== "null") {
    // Production: only accept origins whose host is in the allowlist
    // (or matches the current deployment's VERCEL_URL). Other envs
    // accept whatever the request brought in — preserving dev/test
    // ergonomics (localhost:3000, custom test ports, etc.).
    if (process.env.VERCEL_ENV === "production") {
      try {
        const host = new URL(origin).host;
        if (!isHostAllowed(host)) return null;
      } catch {
        return null;
      }
    }
    return origin;
  }
  // Origin opaque/missing. In production this is a contract violation —
  // returning null causes the handler to 500 rather than silently
  // falling through to env (which exposes a fingerprintable side-channel
  // when NEXT_PUBLIC_APP_URL is varied). Non-production preserves the
  // historical localhost fallback for `next dev` + unit tests.
  if (process.env.VERCEL_ENV === "production") return null;
  return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // audit-2026-05-07 C-0090 — self-recursion fence. Refuse any request
  // whose User-Agent matches the renderer fingerprint we set on the
  // puppeteer page below. This is structurally impossible under the
  // current call graph (the inner page.goto targets /factsheet/[id],
  // not /api/factsheet/[id]/pdf), but the fence catches any future
  // regression that introduces recursion — and any external caller
  // spoofing the UA — before we touch the rate limiter or DB.
  if (req.headers.get("user-agent") === PDF_RENDERER_USER_AGENT) {
    console.error(
      "[pdf] Refused self-recursive call: User-Agent matches PDF renderer fingerprint",
    );
    // F5b (L-0018): JSON envelope (was plain-text) so this route's error
    // bodies are uniformly parseable as { error } across every status code.
    return NextResponse.json({ error: "Loop Detected" }, { status: 508 });
  }

  // Adversarial revision 2026-05-06 (Phase 18 Plan 03 / B4) — internal cron
  // callers (e.g. /api/cron/founder-lp-report) pass `x-internal-token:
  // ${INTERNAL_API_TOKEN}` to bypass `publicIpLimiter`. This prevents the
  // monthly LP cron from contending with alert-digest fan-out on the same
  // public IP pool. Token validated via safeCompare (constant time); empty
  // or missing token falls through to the existing public rate limiter so
  // unauthenticated callers see no behavior change.
  //
  // Phase 18 / R1 — additionally gate the bypass on VERCEL_ENV='production'.
  // A preview deploy with a leaked token would otherwise let any caller skip
  // the public limiter via `x-internal-token`. Local dev (VERCEL_ENV unset)
  // still honors the bypass so the cron's smoke test works.
  const vercelEnv = process.env.VERCEL_ENV;
  const isProductionOrLocal = vercelEnv === undefined || vercelEnv === "production";
  const internalToken = req.headers.get("x-internal-token");
  const internalEnv = process.env.INTERNAL_API_TOKEN;
  const isInternalCall =
    isProductionOrLocal &&
    internalToken !== null &&
    typeof internalEnv === "string" &&
    internalEnv.length > 0 &&
    safeCompare(internalToken, internalEnv);
  // Phase 18 / R13 — the cron's `x-correlation-id` arrives on this
  // request automatically (Vercel routes it through to next/headers).
  // Downstream callers using `getCorrelationId()` from `@/lib/correlation-id`
  // will read it directly from the request-scoped store; no copy needed.
  // (An earlier fix attempted `req.headers.set(...)` here; that was a
  // no-op against `next/headers` and has been removed — the contract
  // is honored by Next.js itself.)

  if (!isInternalCall) {
    // Cross-lambda IP rate limit. Returns 429 BEFORE we touch the
    // acquirePdfSlot semaphore or any DB query — so a scraper hammering this
    // surface can't burn the in-memory queue or generate Supabase load.
    // Cache hits served from Vercel's CDN bypass this entirely, which is the
    // correct behavior for a public IP-based limiter.
    const ip = getClientIp(req.headers);
    // audit-2026-05-07 H-0253 follow-up (PR-2 2026-05-28): per-surface key
    // prefix. Was `pdf:${ip}`, shared with portfolio-pdf + tearsheet.
    const rl = await checkLimit(publicIpLimiter, `factsheet-pdf:${ip}`);
    if (!rl.success) {
      // F5b (L-0018): JSON envelope (was plain-text) so the rate-limit path
      // matches this route's JSON 4xx/5xx responses; rateLimitDenyJson keeps
      // the misconfig-503 vs throttle-429 split and the Retry-After header.
      return rateLimitDenyJson(rl);
    }
  }

  const { id } = await params;

  // Phase 196 WR-03: every wait below spends the time left before this deadline, not a fixed
  // allowance. The platform kills the function at `maxDuration`; the 3 s reserve is what the
  // 503 + Sentry path and the browser close need to run before that.
  const deadline = Date.now() + (maxDuration - 3) * 1000;
  // Floor of 1 ms: puppeteer reads a timeout of 0 as "no timeout", the opposite of "no time left".
  const timeLeft = () => Math.max(1, deadline - Date.now());

  // Verify strategy exists and is published
  const admin = createAdminClient();
  const { data: strategy, error } = await withPublishedOnly(
    admin
      .from("strategies")
      // audit-2026-05-07 red-team HIGH#3 — `computed_at` is required for the
      // ETag binding (id:computed_at). Pre-fix only `computation_status` was
      // selected, so analytics.computed_at was always undefined and the ETag
      // collapsed to `"<id>:"` — useless for revalidation.
      //
      // Phase 237 FACT-02: the other four columns are the hold's evidence
      // (`analyticsHold` asks whether the row stores a successful result and
      // whether its flags are a composite or an unbound derive prestamp). They
      // are read on the server only; the response is a PDF, never this row.
      .select(
        "id, name, status, strategy_analytics (computation_status, computed_at, cumulative_return, daily_returns, returns_series, data_quality_flags)",
      )
      .eq("id", id),
  )
    .single();

  if (error || !strategy) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }

  const analytics = extractAnalytics(strategy.strategy_analytics);
  // B3 (Phase 19.1): admit `complete_with_warnings` — CSV strategies with an
  // unavailable benchmark still compute valid metrics under this terminal
  // status. Parity with the /strategy/[id] factsheet render gate; without it a
  // complete_with_warnings strategy renders metrics on the page but 400s here.
  //
  // Phase 237 FACT-02 (S3): the door is `analyticsHold`, the verdict the
  // factsheet page itself applies, so the two cannot disagree. It admits a
  // terminal success (`complete` and `complete_with_warnings`) and a pending or
  // computing re-run over a stored success result. It refuses a first-ever
  // compute, a failed row, a composite during a re-run and a terminal success
  // whose derive prestamp left no bound snapshot (D-04, matching the factsheet's
  // queued state). Admitting every pending row and letting the page decide would
  // turn a first-ever compute from a 400 here into a 409 below.
  const hold = analyticsHold(analytics);
  if (!analytics || !hold.admitted) {
    return NextResponse.json(
      { error: "Analytics not computed" },
      { status: 400 },
    );
  }

  // Audit-2026-05-07 red-team — resolve the puppeteer goto target BEFORE
  // grabbing the queue slot / launching Chromium. A null return means the
  // request origin failed allowlist validation (production) OR was opaque
  // in production. Hard-fail with 500 so we never silently fall through
  // to a localhost or attacker-controlled host.
  const targetOrigin = appUrl(req);
  if (targetOrigin === null) {
    console.error(
      "[pdf] Refused to render: request origin not allow-listed in production",
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }

  // Audit-2026-05-07 red-team (HIGH#3) — ETag bound to analytics.computed_at
  // is the only safe cache-revalidation contract for this surface. The CDN
  // s-maxage=3600 + stale-while-revalidate=86400 directives pin a PDF for
  // up to 25h after generation. If a strategy gets re-imported / recomputed
  // mid-window, the stale PDF (with old metrics) keeps serving. The
  // computed_at timestamp moves on every recomputation, so it's the
  // strongest cache key tied to actual content state.
  //
  // 166.3.1 D-05 (2026-10-07): `computed_at` now moves ONLY on a successful
  // write, so the job-start and failure stamps this ETag never depended on are
  // held. They cannot reach it: this route refuses every non-computed status
  // with a 400 above, before this line, so a `computing` or `failed` row never
  // gets an ETag at all. Since Phase 166.5 COMPUTEDATSTAMP the status bridge
  // writes no date: the analytics runner stamps `computed_at` from the
  // database clock in the same upsert as its metrics, on its success write
  // only. The factsheet payload cache is the one that needed the status as a
  // key part (`buildFactsheetPayloadCached`).
  //
  // Known window, booked as `[166.5-PDF-MIXED-VINTAGE-WINDOW]` (TODOS.md): the
  // runner writes the sibling series (the lazy panels read them) AFTER that
  // stamp, so a render inside the gap between the two writes can show the new
  // scalars beside the previous run's lazy panels and then stays 304-valid
  // under the new date until the next real recompute moves `computed_at`.
  //
  // ETag is quoted strong-validator per RFC 7232. Format: id:computed_at
  // — id alone is not enough (different strategies could share computed_at
  // by coincidence, though unlikely), and computed_at alone collides
  // across strategies.
  //
  // Phase 237 FACT-02 (T-237-10): a PDF printed from a held re-run says
  // Updating, and `computed_at` is the LAST success's date, so it is the same
  // date the terminal render will carry. A `:held` suffix keeps the two apart.
  // An If-None-Match carrying the terminal ETag during a re-run does not 304
  // (the factsheet says Updating, a cached terminal PDF would not), and the held
  // ETag stops matching the moment the run finishes (the factsheet stops saying
  // Updating, a cached held PDF would still say it). The held render also takes
  // the short cache on both the 200 and the 304.
  const etag = `"${id}:${analytics.computed_at ?? ""}${hold.updating ? ":held" : ""}"`;
  const cacheControl = hold.updating
    ? HELD_RERUN_CACHE_CONTROL
    : "public, s-maxage=3600, stale-while-revalidate=86400";
  const ifNoneMatch = req.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        // Vary: Host — see CDN cache-key comment in the 200 branch.
        Vary: "Host",
        "Cache-Control": cacheControl,
      },
    });
  }

  let browser: Browser | null = null;
  let release: (() => void) | null = null;

  try {
    release = await acquirePdfSlot();
    browser = await launchBrowser();

    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(15_000);
    page.setDefaultTimeout(15_000);
    await page.setViewport({ width: 800, height: 1100 });

    // audit-2026-05-07 C-0090 — stamp the renderer fingerprint on every
    // outbound request from this puppeteer instance. The fence at the
    // top of GET() rejects any inbound request that carries this UA, so
    // self-recursion is provably impossible from this point forward.
    // setUserAgent applies to the navigation AND every sub-resource the
    // page fetches, which is exactly the scope we want.
    await page.setUserAgent(PDF_RENDERER_USER_AGENT);

    const response = await page.goto(`${targetOrigin}/factsheet/${id}`, {
      waitUntil: "networkidle0",
      timeout: Math.min(25_000, timeLeft()),
    });
    // Phase 196 SF-02: never print an error page as a cached 200 PDF (same guard as the
    // sibling tearsheet.pdf route). Throwing lands in the catch below (500 JSON plus Sentry).
    if (!response || response.status() >= 400) {
      throw new Error(`factsheet page answered ${response ? response.status() : "no response"}`);
    }

    // Phase 196 D-08 — the LP report stays FULL LENGTH. The factsheet's opening view is
    // the document; everything else sits behind the collapsed `details#factsheet-advanced`
    // and its contents mount only on first open. This route opens it before printing, so
    // the founder's monthly report carries every section it carried before the phase.
    //
    // ⛔ THE MODE IS UNCONDITIONAL. No query parameter, header or cookie is read to decide
    // it, and the factsheet page has no print-all input of its own: the goto URL above is
    // built from the id alone, so nothing a viewer sends can turn the mode on or off
    // (T-196-31). A full report of a published strategy shows nothing the public factsheet
    // does not.
    const advanced = await page.evaluate(() => {
      const el = document.getElementById("factsheet-advanced") as HTMLDetailsElement | null;
      // Advanced is absent on a rendered factsheet whose rest has no content, and also on a
      // pending, not-found or error render. Only the article the rendered factsheet owns
      // tells the two apart (SF-02). A pending render carries its own marker: that one is a
      // fact about the strategy (not built yet), which retrying shortly cannot change. A failed
      // read renders the placeholder WITHOUT that marker, so it lands on the retryable 503.
      if (!el) {
        if (document.getElementById("factsheet-main")) return "absent";
        return document.querySelector('[data-testid="factsheet-pending"]') ? "pending" : "no-factsheet";
      }
      el.open = true;
      return "opened";
    });
    if (advanced === "pending") {
      // Non-retryable and not an incident: no error-level Sentry event, nothing cacheable.
      console.warn("[pdf] Factsheet is not built yet; not rendering a PDF");
      return NextResponse.json(
        { error: "Factsheet not available yet" },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (advanced === "no-factsheet") {
      // A 200 that is not the rendered factsheet: refuse it like a short report.
      throw new AdvancedOpenError(new Error("factsheet article #factsheet-main is not on the page"));
    }
    if (advanced === "opened") {
      try {
        // The contents mount on the toggle event, then lazy panels fetch: prove both.
        await page.waitForSelector("[data-advanced-contents]", { timeout: timeLeft() });
        await page.waitForNetworkIdle({ idleTime: 500, timeout: timeLeft() });
      } catch (err) {
        // ⛔ Never fall through to page.pdf(): a short report that looks whole is worse
        // than a refused one (T-196-32).
        throw new AdvancedOpenError(err);
      }
    }

    // Hide the print button before generating PDF
    await page.evaluate(() => {
      const printSection = document.querySelector(".print\\:hidden");
      if (printSection) (printSection as HTMLElement).style.display = "none";
    });

    await page.evaluate(() => document.body.replaceChildren()); // PLANTED FAULT, never merge
    const pdfBuffer = await page.pdf({
      format: "A4",
      timeout: timeLeft(),
      printBackground: true,
      margin: { top: "20mm", bottom: "20mm", left: "15mm", right: "15mm" },
    });

    return new NextResponse(Buffer.from(pdfBuffer) as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${sanitizeFilename(strategy.name, "Strategy")}-factsheet.pdf"`,
        // Cluster L / Fix M-0311 — `/api/factsheet` is in PUBLIC_ROUTES
        // (src/proxy.ts) and this handler has no `auth.getUser()` gate; it
        // only checks `status='published'` + IP rate-limit. The previous
        // `private, max-age=86400` directive misrepresented the auth
        // contract to caches and prevented Vercel's shared CDN from
        // absorbing duplicate hits (e.g. social-card scrapers / a
        // newsletter blast). Match the sibling tearsheet.pdf route which
        // is also public and uses CDN s-maxage.
        // A held re-run takes the short cache (Phase 237 FACT-02), see above.
        "Cache-Control": cacheControl,
        // Audit-2026-05-07 red-team (HIGH#2) — PDF bytes are a function of
        // the Host header at generation time (via `appUrl(req)` → puppeteer
        // goto). Vercel routes preview deployments under multiple aliases
        // (`*-git-<branch>-<team>.vercel.app`, the deployment URL, the
        // production domain). Without `Vary: Host`, the shared CDN can serve
        // a preview-aliased PDF in response to a production-aliased request
        // (and vice-versa). Adding Vary forces the CDN to key per-host.
        Vary: "Host",
        // Audit-2026-05-07 red-team (HIGH#3) — ETag tied to
        // analytics.computed_at lets clients (and the CDN's revalidation
        // path) detect when the underlying analytics row has been
        // recomputed, avoiding stale-PDF poisoning on the s-maxage window.
        ETag: etag,
      },
    });
  } catch (err) {
    if (err instanceof AdvancedOpenError) {
      console.error("[pdf] Advanced did not mount; refusing to ship a short report:", err.cause);
      captureToSentry(err.cause ?? err, {
        tags: { area: "factsheet-pdf", step: "advanced_open" },
        level: "error",
      });
      return NextResponse.json(
        { error: "PDF render incomplete, retry shortly" },
        { status: 503, headers: { "Retry-After": "10", "Cache-Control": "no-store" } },
      );
    }
    if (err instanceof Error && err.message === PDF_QUEUE_TIMEOUT_MESSAGE) {
      return NextResponse.json(
        { error: "PDF generation queue full, retry in 10 seconds" },
        { status: 503, headers: { "Retry-After": "10" } },
      );
    }
    // PR-2 silent-failure-hunter F6 (2026-05-28): promote PDF render
    // failures (puppeteer crashes, OOM, navigation timeouts, etc.) to
    // Sentry. Pre-fix invisible.
    console.error("[pdf] Generation failed:", err);
    captureToSentry(err, {
      tags: { area: "factsheet-pdf", step: "pdf_generation" },
      level: "error",
    });
    return NextResponse.json(
      { error: "PDF generation failed" },
      { status: 500 },
    );
  } finally {
    if (browser) {
      await browser.close().catch((closeErr) => {
        // Red-team H3 (2026-05-28): wrap captureToSentry so a Sentry-SDK
        // regression cannot escape the finally.
        console.error("[pdf] Browser close failed:", closeErr);
        try {
          captureToSentry(closeErr, {
            tags: { area: "factsheet-pdf", step: "browser_close" },
            level: "warning",
          });
        } catch {
          /* swallow — Sentry must never escape finally */
        }
      });
    }
    if (release) release();
  }
}
