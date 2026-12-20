import { NextRequest, NextResponse } from "next/server";
import { safeCompare } from "@/lib/timing-safe-compare";
import { refreshFx } from "@/lib/analytics-client";
import {
  adminActionLimiter,
  checkLimit,
  isRateLimitMisconfigured,
  rateLimitDenyJson,
} from "@/lib/ratelimit";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
// The console half of the seam's redaction rule: `console.*` has no scrubbing
// chokepoint of its own, so the caught value is wrapped here
// (`seam-log-coverage.test.ts` enforces it for every seam route).
import { scrubSeamError } from "@/lib/seam-redaction";
import { captureToSentry } from "@/lib/sentry-capture";

/**
 * Vercel Cron: stores the ECB euro fixing once a day.
 *
 * Phase 290 (FX-01, SC-1). Nothing refreshed the EUR rows of
 * `benchmark_prices` before this route. The work is done by the analytics
 * service's `POST /api/fx-refresh` (plan 290-01); this route only triggers it,
 * through the ONE analytics seam (`refreshFx` -> `analyticsRequest` ->
 * `resilientFetch`), never a raw fetch.
 *
 * ITS OWN ROUTE, so an FX failure pages as FX. The BTC refresh
 * (`/api/cron/refresh-benchmark`, Sentry tag `cron.refresh-benchmark`) is a
 * different job with a different failure meaning; folding the two together
 * would let a failed fixing read as a BTC alert. This file shares no code with
 * that route and never touches it.
 *
 * NON-2XX ON EVERY FAILURE. Vercel Cron alarms only on a non-2xx, so a failed
 * or unreachable refresh answers 502 here, a limiter deny 429 and a
 * misconfigured limiter 503. A 200 means the service answered from a table
 * read-back.
 *
 * NO FRESHNESS CHECK HERE, ON PURPOSE. The BTC route refuses a `through` older
 * than yesterday. The ECB publishes no fixing on a weekend or a TARGET
 * holiday, so FX `through` (the newest fixing date) is legitimately 1 to 4
 * days old on a Sunday or Monday run. The 4-day carry rule is owned by the
 * service (it answers 500 when yesterday has no rate within 4 days), so this
 * route trusts the 2xx plus the response schema and adds no calendar check of
 * its own.
 *
 * ORDER: the `CRON_SECRET` gate first (401, the limiter is not consulted),
 * then the `adminActionLimiter` check, then the service call. The limiter
 * bounds what a leaked secret could replay against the service, under one
 * fixed identifier.
 *
 * Vercel Cron dispatches a GET with `Authorization: Bearer ${CRON_SECRET}`;
 * POST is accepted too, for a manual trigger during an incident. Schedule: see
 * `vercel.json` (00:20 UTC, after the 00:05 UTC BTC refresh and before the
 * 00:40 UTC derive).
 */

// The auth check reads req.headers; never let a future variant be statically
// optimised with the check stripped.
export const dynamic = "force-dynamic";

// Asserted against SEAM_ROUTE_BUDGETS by seam-budgets.invariant.test: one
// `fx-refresh` call (100 000 ms) plus its failing-state breaker-store round
// (12 750 ms) is 112 750 ms, inside 120 s.
export const maxDuration = 120;

async function handle(req: NextRequest): Promise<NextResponse> {
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (!process.env.CRON_SECRET || !safeCompare(auth, expected)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const rl = await checkLimit(adminActionLimiter, "fx-refresh:cron");
  if (!rl.success) {
    // The chokepoint decides 429 (throttled) vs 503 (limiter unavailable);
    // both are non-2xx, so Vercel Cron alarms on either. A 503 means the day's
    // refresh was SKIPPED because the limiter could not be consulted, so it
    // also goes to Sentry, awaited like the failure arm below. A 429 is the
    // limiter working and is not captured. Once a day, so no throttle is
    // needed.
    if (isRateLimitMisconfigured(rl)) {
      console.error(
        "[api/cron/refresh-fx] limiter unavailable; refresh skipped",
      );
      await captureToSentry(
        new Error("refresh-fx: limiter unavailable, refresh skipped"),
        {
          tags: { route: "cron.refresh-fx", stage: "limiter" },
          level: "error",
        },
      );
    }
    return rateLimitDenyJson(rl, { headers: NO_STORE_HEADERS });
  }

  try {
    const result = await refreshFx();
    // Dates, counts and the source name only; no rate value, no error value.
    console.info(
      `[api/cron/refresh-fx] refreshed EUR fixings through ${result.through} (${result.points} points, source ${result.source})`,
    );
    return NextResponse.json(
      { ok: true, through: result.through, points: result.points },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    // ONE arm, no `instanceof`: a service 500 (FX_REFRESH_FAILED), an
    // unreachable service, an open breaker and a contract violation all mean
    // the fixings were not refreshed, and every one must page. The body stays
    // static; the diagnosable half goes to the server log, scrubbed, AND to
    // Sentry: none of these arms reaches the Python service's own Sentry, so
    // the console line alone would reach nothing remote. Awaited, so the
    // lambda is held until the capture settles; `captureToSentry` scrubs
    // unconditionally and never throws.
    console.error(
      "[api/cron/refresh-fx] refresh failed:",
      scrubSeamError(err),
    );
    await captureToSentry(err, {
      tags: { route: "cron.refresh-fx", stage: "refresh" },
      level: "error",
    });
    return NextResponse.json(
      { ok: false },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}

export const GET = handle;
export const POST = handle;
