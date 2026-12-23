import { Suspense, use } from "react";
import { redirect } from "next/navigation";
import { after } from "next/server";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";
import { withPublishedOnly } from "@/lib/visibility";
import { readAllPages, type ReadAllResult } from "@/lib/read-all-pages";
import { EXCHANGES } from "@/lib/constants";
import { captureToSentry, shouldCaptureNow } from "@/lib/sentry-capture";
import {
  EXCHANGE_LIST,
  KEY_STORAGE_LINK,
  KEY_STORAGE_SENTENCE,
} from "@/lib/status-surface-copy";

type SocialProofStats = {
  strategies: number | null;
  intros: number | null;
  aum: number | null;
};

/**
 * Phase 247 SENTRYHELD (HELD-02). Hold a landing capture so it survives the
 * response flush: `captureToSentry` returns its import chain for exactly this,
 * and a discarded chain can be reaped on a serverless cold finish. `after()`
 * hands it to the platform's `waitUntil` (usable from Server Components, which
 * is where this page runs). The fallback is NOT optional: `after()` throws
 * synchronously outside a request scope, and an observability call must never
 * throw into the render, so the stats that read fine keep their values.
 *
 * Delivery, not just hand-off (review round 1, MD-01 / SFH-F1): the capture
 * promise settles when `Sentry.captureException` returns, before the event is
 * sent, so the held callback awaits the capture and then `flush(2000)` from a
 * dynamic `@sentry/nextjs` import, and never rejects. That flushed capture is
 * what "the first event of a window is sent" (see `getSocialProofStats`) is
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
      "[marketing.getSocialProofStats] scheduling capture via queueMicrotask fallback (non-request scope)",
    );
    queueMicrotask(() => {
      void capture.catch(() => {});
    });
  }
}

/**
 * One page-level throttle key, not one per stat and code: ROADMAP SC-2 overrides
 * the TODOS wording "stat plus code". The window is `shouldCaptureNow`'s default
 * 60 s, per server instance.
 */
const SOCIAL_PROOF_CAPTURE_KEY = "marketing:social-proof";

/**
 * Phase 285.1 D-06. The landing AUM read, summed by the service role. Module-private:
 * a page module exports only the page, and nothing else may widen this read.
 *
 * It has its OWN `try`. `createAdminClient()` THROWS when the service key is
 * missing, and inside the shared `try` of `getSocialProofStats` that throw would
 * null all three stats. Here it becomes a `{ data: null, error }` value, the same
 * shape `readAllPages` returns, so only the AUM stat dashes and the strategies and
 * introductions stats keep their values. `cause` carries the thrown error (it has no
 * `code`, so the held Sentry event tags code `none`).
 */
async function readLandingAum(): Promise<ReadAllResult<{ id: string; aum: number | null }>> {
  try {
    const admin = createAdminClient();
    // Phase 277 PAGINATE (DEBT-04): PostgREST caps a response at `max_rows` (1000)
    // with a 200 and a PARTIAL body, so the read is keyset-paged on `id`, every page
    // a fresh chain, stopping on an empty page. One request per 1000 published
    // strategies per anonymous view is accepted (OQ7); a failed page is an error, so
    // the headline renders the dash, never a partial sum.
    return await readAllPages<{ id: string; aum: number | null }>({
      label: "marketing aum",
      keyOf: (row) => row.id,
      fetchPage: (after, pageSize) => {
        let query = withPublishedOnly(
          admin.from("strategies").select("id, aum"),
        ).not("aum", "is", null);
        if (after !== null) query = query.gt("id", after);
        return query.order("id", { ascending: true }).limit(pageSize);
      },
    });
  } catch (err) {
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : String(err), cause: err },
    };
  }
}

/**
 * Anonymous visitors read these three stats, so a column-grant failure here
 * (42501 after Phase 170.6.1.1's revoke) is an expected failure class. Each
 * errored stat is logged on its own line, unconditionally, and comes back `null`,
 * which the page renders as the same dash it already shows for "no value". It is
 * never coerced to a plausible-looking 0. The page itself keeps rendering: a
 * vanity stat must not take the marketing page down.
 *
 * Phase 247 HELD-02: the view reports ONE Sentry event naming every failed stat
 * and every distinct code, held through `after()`, instead of one event per
 * failed stat per view. At most one such event is sent per 60 s window per
 * server instance (`shouldCaptureNow`'s in-memory default), and the first event
 * of a window is always sent.
 *
 * Phase 285.1 ANONGRANTS (D-06, 2026-12-14). Anon loses column SELECT on
 * `strategies.aum` in PR-B, so the AUM headline is no longer summed as anon: a
 * session-client `select("id, aum")` would answer 42501 and the headline would
 * render the dash for good. `readLandingAum` sums it through the SERVICE ROLE
 * instead and only the integer leaves the server (the row array is dropped at
 * the sum). The service role bypasses RLS, so `withPublishedOnly` is the ONLY
 * row control on that read; it reproduces anon's visible set exactly (for anon,
 * both strategies SELECT policies reduce to status = 'published'). The strategies
 * and introductions counts stay on the session client. A missing service key
 * dashes the AUM stat alone, and its failure is reported as stat `aum`.
 */
async function getSocialProofStats(): Promise<SocialProofStats> {
  try {
    const supabase = await createClient();
    const [strategyRes, introRes, aumRes] = await Promise.all([
      withPublishedOnly(supabase.from("strategies").select("id", { count: "exact", head: true })),
      supabase.from("contact_requests").select("*", { count: "exact", head: true }),
      // Phase 285.1 D-06: summed by the service role (see `readLandingAum`), never as anon.
      readLandingAum(),
    ]);
    const failed: Array<{ stat: string; error: { code?: string; message?: string } }> = [];
    const reported = (stat: string, error: { code?: string; message?: string } | null) => {
      if (!error) return false;
      console.error(`[marketing.getSocialProofStats] ${stat} read failed:`, error.message ?? error);
      failed.push({ stat, error });
      return true;
    };
    const strategiesFailed = reported("strategies", strategyRes.error);
    const introsFailed = reported("intros", introRes.error);
    // The helper's error is `{ message, cause }`; `cause` is the failed page's
    // PostgREST error, which is where the code (42501, 57014) lives. A ceiling
    // or truncation error has no code and is tagged `none`.
    const aumCause = aumRes.error?.cause as { code?: unknown } | null | undefined;
    const aumFailed = reported(
      "aum",
      aumRes.error
        ? {
            message: aumRes.error.message,
            code: typeof aumCause?.code === "string" ? aumCause.code : undefined,
          }
        : null,
    );
    // At most one landing event per 60 s window per server instance, the first
    // always sent (ROADMAP SC-2). `captureToSentry` is not CALLED when suppressed
    // (the `ratelimit.ts` precedent), and the log lines above stay unconditional
    // (the `shouldCaptureNow` docblock). The order is load-bearing:
    // `shouldCaptureNow` records the time on every true return, so it must never
    // run on a healthy view.
    if (failed.length > 0 && shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)) {
      const codes = [...new Set(failed.map((f) => f.error.code ?? "none"))];
      holdSocialProofCapture(
        captureToSentry(failed[0].error, {
          tags: {
            op: "getSocialProofStats",
            stat: failed.map((f) => f.stat).join(","),
            code: codes.join(","),
          },
          level: "error",
        }),
      );
    }
    return {
      strategies: strategiesFailed ? null : strategyRes.count ?? 0,
      intros: introsFailed ? null : introRes.count ?? 0,
      aum: aumRes.data === null || aumFailed ? null : aumRes.data.reduce((sum, s) => sum + (s.aum ?? 0), 0),
    };
  } catch (err) {
    console.error("[marketing.getSocialProofStats] read threw:", err);
    if (shouldCaptureNow(SOCIAL_PROOF_CAPTURE_KEY)) {
      holdSocialProofCapture(
        captureToSentry(err, { tags: { op: "getSocialProofStats", stat: "all" }, level: "error" }),
      );
    }
    return { strategies: null, intros: null, aum: null };
  }
}

function formatAum(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(0)}K`;
  return value > 0 ? `$${value}` : "—";
}

const NO_FIGURES: SocialProofStats = { strategies: null, intros: null, aum: null };

function Figures({ stats }: { stats: SocialProofStats }) {
  return (
    <>
      <div>
        <p className="text-page-title font-semibold text-text-primary font-metric">
          {stats.strategies ? `${stats.strategies}+` : "—"}
        </p>
        <p className="mt-1 text-caption text-text-muted">
          Verified strategies
        </p>
      </div>
      <div>
        <p className="text-page-title font-semibold text-text-primary font-metric">
          {formatAum(stats.aum)}
        </p>
        <p className="mt-1 text-caption text-text-muted">
          AUM tracked
        </p>
      </div>
      <div>
        <p className="text-page-title font-semibold text-text-primary font-metric">
          {stats.intros ? `${stats.intros}+` : "—"}
        </p>
        <p className="mt-1 text-caption text-text-muted">
          Introductions made
        </p>
      </div>
    </>
  );
}

function LoadedFigures({ stats }: { stats: Promise<SocialProofStats> }) {
  return <Figures stats={use(stats)} />;
}

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect(ROLE_HOME_ROUTE);
  }

  // Not awaited (Phase 310): when Supabase does not answer, these reads are retried for
  // about 7 s, and awaiting them held back the whole page. The figures stream in behind
  // the page and read as dashes until then. The promise never rejects.
  const stats = getSocialProofStats();

  return (
    <>
      {/* A11Y-01 (Phase 48): the landing body lives in a <main> landmark so
          axe's landmark-one-main + page-has-main + region rules pass. The
          shared (marketing)/layout.tsx supplies the header + LegalFooter chrome
          (NAV-04 consolidation) and renders NO <main> of its own, so the
          landing page owns the single <main> here — exactly one <main> and one
          <h1> per rendered page. */}
      <main>
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 py-24 md:py-32 text-center">
        <div className="mx-auto max-w-3xl">
          <div className="mb-6 inline-flex items-center gap-1.5 rounded-sm border border-border bg-page px-3 py-1 text-caption font-medium text-text-secondary">
            <svg className="h-3.5 w-3.5 text-positive" viewBox="0 0 16 16" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M8 15A7 7 0 108 1a7 7 0 000 14zm3.28-8.72a.75.75 0 00-1.06-1.06L7 8.44 5.78 7.22a.75.75 0 00-1.06 1.06l1.75 1.75a.75.75 0 001.06 0l3.75-3.75z"
                clipRule="evenodd"
              />
            </svg>
            Exchange-verified performance data
          </div>

          <h1 className="text-hero tracking-tight text-text-primary font-display">
            Exchange-Verified
            <br />
            <span className="text-accent italic">Quant Strategies</span>
          </h1>

          <p className="mt-6 text-body text-text-secondary leading-relaxed">
            The only platform where performance data comes directly from exchange
            APIs. No self-reporting. No guessing.
          </p>

          <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Link
              href="/browse"
              className="inline-flex w-full items-center justify-center rounded-lg bg-accent px-6 py-3 text-body font-medium text-white hover:bg-accent-hover transition-colors sm:w-auto"
            >
              Browse Strategies
            </Link>
            <Link
              href="/signup"
              className="inline-flex w-full items-center justify-center rounded-lg border border-border bg-white px-6 py-3 text-body font-medium text-text-primary hover:bg-page transition-colors sm:w-auto"
            >
              List Your Strategy
            </Link>
          </div>

          {/* Trust badges */}
          <div className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-caption text-text-muted">
            <span className="flex items-center gap-1.5">
              <svg className="h-4 w-4 text-accent" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M8 1.5l1.85 3.75 4.15.6-3 2.93.71 4.12L8 10.77 4.29 12.9l.71-4.12-3-2.93 4.15-.6z" strokeLinejoin="round" />
              </svg>
              Exchange-verified data
            </span>
            <span className="flex items-center gap-1.5">
              <svg className="h-4 w-4 text-accent" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="7" width="10" height="7" rx="1.5" />
                <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
              </svg>
              Read-only API keys
            </span>
            <span className="flex items-center gap-1.5">
              <svg className="h-4 w-4 text-accent" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="8" cy="8" r="6" />
                <path d="M2.5 8h11M8 2.5a10.5 10.5 0 012.8 5.5A10.5 10.5 0 018 13.5 10.5 10.5 0 015.2 8 10.5 10.5 0 018 2.5z" />
              </svg>
              {EXCHANGES.length} exchanges supported
            </span>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="border-t border-border bg-page">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
          <h2 className="font-display text-h2 tracking-tight text-text-primary">
            How It Works
          </h2>
          <p className="mt-3 text-text-secondary">
            For allocators seeking verified quant performance
          </p>

          <div className="mt-12 grid gap-px border-t border-border bg-border md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Browse verified strategies",
                description:
                  "Explore strategies with performance data pulled directly from exchange APIs. Every metric is independently verifiable.",
              },
              {
                step: "02",
                title: "Request an introduction",
                description:
                  "Connect with strategy managers through our platform. Review track records, risk metrics, and trading history.",
              },
              {
                step: "03",
                title: "Allocate with confidence",
                description:
                  "Make allocation decisions backed by exchange-verified data. No more relying on self-reported performance.",
              },
            ].map((item) => (
              <div
                key={item.step}
                className="bg-page pt-8 md:pr-8"
              >
                <p className="font-metric text-caption tracking-wider text-text-muted">
                  {item.step}
                </p>
                <h3 className="mt-3 text-body font-semibold text-text-primary">
                  {item.title}
                </h3>
                <p className="mt-2 text-body leading-relaxed text-text-secondary">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Verify your track record — a sign-up band. The page asks an anonymous
          visitor for no key: connecting one happens after sign-up. The section id
          stays so old links still land here. */}
      <section id="verify" className="border-t border-border bg-white">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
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
            <Link
              href="/signup"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-accent px-6 py-3 text-body font-medium text-white hover:bg-accent-hover transition-colors"
            >
              Create an account
            </Link>
          </div>
        </div>
      </section>

      {/* Social Proof */}
      <section className="border-t border-border bg-white">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
          <div className="grid gap-8 text-center md:grid-cols-4">
            <Suspense fallback={<Figures stats={NO_FIGURES} />}>
              <LoadedFigures stats={stats} />
            </Suspense>
            <div>
              <p className="text-page-title font-semibold text-text-primary font-metric">
                {EXCHANGES.length}
              </p>
              <p className="mt-1 text-caption text-text-muted">
                Exchanges supported
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="border-t border-border bg-page">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="font-display text-h2 tracking-tight text-text-primary">
                Ready to see verified performance?
              </h2>
              <p className="mt-3 text-text-secondary">
                Join the marketplace where every number is backed by exchange data.
              </p>
            </div>
            <Link
              href="/signup"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-accent px-6 py-3 text-body font-medium text-white hover:bg-accent-hover transition-colors"
            >
              Get Started
            </Link>
          </div>
        </div>
      </section>
      </main>
    </>
  );
}
