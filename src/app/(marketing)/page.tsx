import { Suspense, use } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { after } from "next/server";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";
import { withPublishedOnly } from "@/lib/visibility";
import { EXCHANGES } from "@/lib/constants";
import { buttonClassName } from "@/components/ui/Button";
import { TrustTierLabel } from "@/components/strategy/TrustTierLabel";
import type { TrustTier } from "@/lib/design-tokens/trust-tier";
import { formatDay } from "@/lib/utils";
import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";
import {
  EXCHANGE_LIST,
  KEY_STORAGE_LINK,
  KEY_STORAGE_SENTENCE,
  SOURCE_SENTENCE,
} from "@/lib/status-surface-copy";

export const metadata: Metadata = {
  title: "Quant strategies that state their source",
  description: `Read quant strategies without an account. ${SOURCE_SENTENCE}`,
  alternates: { canonical: "/" },
};

/**
 * Phase 247 SENTRYHELD (HELD-02). Hold a landing capture so it survives the
 * response flush: `captureToSentry` returns its import chain for exactly this,
 * and a discarded chain can be reaped on a serverless cold finish. `after()`
 * hands it to the platform's `waitUntil` (usable from Server Components, which
 * is where this page runs). The fallback is NOT optional: `after()` throws
 * synchronously outside a request scope, and an observability call must never
 * throw into the render, so the page keeps rendering.
 *
 * Delivery, not just hand-off (review round 1, MD-01 / SFH-F1): the capture
 * promise settles when `Sentry.captureException` returns, before the event is
 * sent, so the held callback awaits the capture and then `flush(2000)` from a
 * dynamic `@sentry/nextjs` import, and never rejects. That flushed capture is
 * what "the first event of a window is sent" (see `readPublishedCount`) is
 * bound to: `shouldCaptureNow` stamps the window on the attempt, so a first
 * event that is lost in flight is not retried inside that window. Same
 * shape as `scheduleAnonReadCapture` in `queries.ts` and `scheduleLimiterCapture`
 * in `ratelimit.ts`. Module-private: a page module exports only the page.
 */
function holdSocialProofCapture(capture: Promise<void>): void {
  try {
    after(() =>
      capture
        .catch(() => {})
        .then(() => import("@sentry/nextjs"))
        .then((Sentry) => Sentry.flush(2000))
        .catch(() => {}),
    );
  } catch {
    console.warn(
      "[marketing.readPublishedCount] scheduling capture via queueMicrotask fallback (non-request scope)",
    );
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}

/**
 * One page-level throttle key, not one per code. The window is `shouldCaptureNow`'s default
 * 60 s, per server instance.
 */
const SOCIAL_PROOF_CAPTURE_KEY = "marketing:social-proof";

/** The exact number of published strategies and the day it was read. */
type PublishedCount = { count: number; asOf: string };

/**
 * The one figure on this page (Phase 314 D-03): an exact count, printed with its date. The
 * introductions figure (row security answers an anonymous reader with nothing) and the AUM
 * figure (typed by managers) are gone. A failed read is logged, reported once per window
 * (Phase 247 HELD-02) and answers null, and the page then prints no count: never a 0. It
 * never rejects.
 */
async function readPublishedCount(): Promise<PublishedCount | null> {
  try {
    const supabase = await createClient();
    const { count, error } = await withPublishedOnly(
      supabase.from("strategies").select("id", { count: "exact", head: true }),
    );
    if (error || count === null) {
      const failure = error ?? new Error("the published count came back empty");
      console.error("[marketing.readPublishedCount] read failed:", failure.message);
      capturePublishedCountFailure(failure, error?.code ?? "none");
      return null;
    }
    return { count, asOf: new Date().toISOString() };
  } catch (err) {
    console.error("[marketing.readPublishedCount] read threw:", err);
    capturePublishedCountFailure(err, "none");
    return null;
  }
}

/** `shouldCaptureNow` stamps its window on every true answer, so ask it only on a failure. */
function capturePublishedCountFailure(err: unknown, code: string): void {
  if (!shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)) return;
  holdSocialProofCapture(
    captureToSentry(err, { tags: { op: "readPublishedCount", code }, level: "error" }),
  );
}

function PublishedLine({ published }: { published: Promise<PublishedCount | null> }) {
  const read = use(published);
  if (read === null) return null;
  return (
    <>
      <span className="font-metric">{read.count.toLocaleString("en-US")}</span>{" "}
      {read.count === 1 ? "strategy" : "strategies"} published as of {formatDay(read.asOf)}.
    </>
  );
}

const SOURCES: ReadonlyArray<{ tier: TrustTier; body: string }> = [
  {
    tier: "api_verified",
    body: "Computed by Quantalyze from trades read through the exchange's API with a read-only key.",
  },
  {
    tier: "csv_uploaded",
    body: "Uploaded by the manager as a file. Quantalyze checks the format, not the figures.",
  },
  {
    tier: "self_reported",
    body: "Stated by the manager. Quantalyze has not checked it.",
  },
];

const STEPS = [
  {
    step: "01",
    title: "Browse strategies",
    description:
      "Read a factsheet without an account. It names the source of the track record and says which figures could not be computed.",
  },
  {
    step: "02",
    title: "Request an introduction",
    description:
      "Sign up and ask to meet a manager. Each request goes through the founder.",
  },
  {
    step: "03",
    title: "Decide on the record",
    description:
      "Compare return, risk and drawdown beside the source of each record. Quantalyze provides analytics only and never holds your assets.",
  },
];

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect(ROLE_HOME_ROUTE);
  }

  // Not awaited (Phase 310): when Supabase does not answer, this read is retried for about
  // 7 s, and awaiting it held back the whole page. The line streams in behind the page. The
  // promise never rejects.
  const published = readPublishedCount();

  return (
    // A11Y-01 (Phase 48): (marketing)/layout.tsx supplies the header and footer and renders
    // no <main>, so this page owns the one <main> and the one <h1>.
    <main>
      {/* Masthead */}
      <section className="mx-auto max-w-6xl px-6 py-20 md:py-24">
        <h1 className="max-w-3xl font-display text-hero leading-tight tracking-tight text-text-primary">
          Quant strategies that state where their track record comes from
        </h1>
        <p className="mt-6 max-w-2xl text-body leading-relaxed text-text-secondary">
          {SOURCE_SENTENCE}
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/browse" className={buttonClassName({ size: "lg" })}>
            Browse strategies
          </Link>
          <Link href="/for-quants" className={buttonClassName({ variant: "secondary", size: "lg" })}>
            List a strategy
          </Link>
        </div>
        <p className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-caption text-text-muted">
          <span>Read-only API keys</span>
          <span>{EXCHANGES.length} exchanges supported</span>
        </p>
      </section>

      {/* The three sources, with the badges a factsheet carries */}
      <section className="border-t border-border bg-page">
        <div className="mx-auto max-w-6xl px-6 py-16 md:py-20">
          <h2 className="font-display text-h2 tracking-tight text-text-primary">
            Where the figures come from
          </h2>
          <ul className="mt-8 grid divide-y divide-border border border-border bg-surface md:grid-cols-3 md:divide-x md:divide-y-0">
            {SOURCES.map(({ tier, body }) => (
              <li key={tier} className="p-6">
                <TrustTierLabel trustTier={tier} />
                <p className="mt-4 text-body leading-relaxed text-text-secondary">{body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-4 min-h-5 text-caption text-text-muted" data-testid="published-count">
            <Suspense fallback={null}>
              <PublishedLine published={published} />
            </Suspense>
          </p>
        </div>
      </section>

      {/* How it works */}
      <section className="border-t border-border bg-white">
        <div className="mx-auto max-w-6xl px-6 py-16 md:py-20">
          <h2 className="font-display text-h2 tracking-tight text-text-primary">
            How it works
          </h2>
          <dl className="mt-8 divide-y divide-border border-y border-border">
            {STEPS.map((item) => (
              <div
                key={item.step}
                className="grid gap-2 py-5 md:grid-cols-[352px_1fr] md:items-baseline md:gap-8"
              >
                <dt className="grid gap-2 md:grid-cols-[56px_1fr] md:gap-8">
                  <span className="font-metric text-caption tracking-wider text-text-muted">
                    {item.step}
                  </span>
                  <span className="font-medium text-text-primary">{item.title}</span>
                </dt>
                <dd className="text-text-secondary">{item.description}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Verify your track record: a sign-up band. The page asks an anonymous visitor for no
          key: connecting one happens after sign-up. The section id stays so old links land. */}
      <section id="verify" className="border-t border-border bg-page">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-16 md:flex-row md:items-center md:justify-between md:py-20">
          <div>
            <h2 className="font-display text-h2 tracking-tight text-text-primary">
              Verify your track record
            </h2>
            <p className="mt-3 max-w-2xl text-body leading-relaxed text-text-secondary">
              Create an account, then connect a read-only API key from{" "}
              {EXCHANGE_LIST}. We compute your performance from the
              exchange&apos;s own trade history, not from figures you report.
            </p>
            <p className="mt-4 max-w-2xl text-caption text-text-muted">
              {KEY_STORAGE_SENTENCE}{" "}
              <Link
                href={KEY_STORAGE_LINK.href}
                className="text-accent underline underline-offset-4"
              >
                {KEY_STORAGE_LINK.label}
              </Link>
              .
            </p>
          </div>
          <Link href="/signup" className={buttonClassName({ size: "lg", className: "shrink-0" })}>
            Sign up
          </Link>
        </div>
      </section>
    </main>
  );
}
