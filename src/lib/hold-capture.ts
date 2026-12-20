import { after } from "next/server";

/**
 * Phase 297 DOLLARREAD review (SFH M1) - hold a `captureToSentry` chain alive past the
 * response, for the SERVER callers of `readViewerAum` (`src/lib/dollar-figures.ts`).
 *
 * `captureToSentry` RETURNS its import chain so the caller can hold it; a discarded chain
 * can be reaped on a serverless cold finish and the event lost. Discovery and My Strategies
 * degrade to "no AUM column" and answer 200, which is exactly the response shape most likely
 * to be reaped before Sentry flushes. This is the same shape as `scheduleAnonReadCapture` in
 * `src/lib/queries.ts` (Phase 247 SENTRYHELD): `after()` hands the capture to the platform's
 * `waitUntil`, and the held callback flushes. The `queueMicrotask` fallback is NOT optional:
 * `after()` throws synchronously outside a request scope, and an observability call must
 * never throw into the read.
 *
 * ⚠️ SERVER-ONLY: it imports `next/server`. `dollar-figures.ts` and `draft-query.ts` are
 * client-reachable and must not import this module; a server caller passes this function in
 * as their `hold` argument instead.
 */
export function holdCapture(capture: Promise<unknown>): void {
  try {
    after(() =>
      Promise.resolve(capture)
        .catch(() => {})
        .then(() => import("@sentry/nextjs"))
        .then((Sentry) => Sentry.flush(2000))
        .catch(() => {}),
    );
  } catch {
    console.warn("[holdCapture] scheduling capture via queueMicrotask fallback (non-request scope)");
    queueMicrotask(() => {
      void Promise.resolve(capture).catch(() => {});
    });
  }
}
