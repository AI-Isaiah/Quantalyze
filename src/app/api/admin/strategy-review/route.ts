import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { revalidateTag } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { annualizationPeriods, isComputedAnalytics, isRecomputeOverStoredResult } from "@/lib/closed-sets";
import { hasStoredAnalyticsResult } from "@/lib/stored-analytics-result";
import { assertSameOrigin } from "@/lib/csrf";
import { adminActionLimiter, checkLimit } from "@/lib/ratelimit";
import { isEmailConfigured, notifyManagerApproved } from "@/lib/email";
import { checkStrategyGate, isDailyReturnsSourced, StrategyGateUnevaluableError, STRATEGY_GATE_MIN_TRADES, STRATEGY_GATE_MIN_CSV_ROWS } from "@/lib/strategyGate";
import { logAuditEventAsUser } from "@/lib/audit";
import { readCashConventions } from "@/lib/factsheet/composite-read-path";
// 140.4-16 / WR-04 — this route imports NONE of the three seam modules, so
// `seam-log-coverage.test.ts`'s derived roster is structurally blind to it and
// SEAMRIM-06 never inspected these sites. The same predicate runs colocated in
// `route.test.ts`; see the docblock there before adding a console site.
import { scrubSeamError } from "@/lib/seam-redaction";

/**
 * C-3 — the publish-side read discipline for this route.
 *
 * supabase-js RESOLVES a failed read; it does not throw. So an unbound `error`
 * makes a read failure indistinguishable from real data, and the coercions that
 * follow (`?? 0`, `?.timestamp ?? null`) turn it into a MEASUREMENT about the
 * manager's account. On the approve path that measurement feeds `checkStrategyGate`,
 * whose only consumer here is the `{ status: "published" }` write below.
 *
 * The two guards that predate this one (csv-count, api_keys exchange) both
 * defend the fail-CLOSED direction — a false REJECTION. Nothing defended the
 * fail-OPEN direction, which is the one that publishes: a failed earliest/latest
 * timestamp read made the gate's span null, which skipped the 7-day check
 * entirely and returned PASS. Every read that participates in the decision now
 * answers 503 ABOUT US, before any write.
 *
 * NO-ROWS IS NOT A READ FAILURE. PostgREST reports "0 rows" from `.single()` as
 * an error object carrying code PGRST116 (it uses the same code when a
 * `.single()` matches more than one row). In BOTH shapes `data` is null, so the
 * value reaching the gate is the same one an absent row would produce, and the
 * gate already has a fail-CLOSED verdict for it — NO_DATA_SOURCE or
 * ANALYTICS_MISSING, both 400. Answering 503 there would replace a manager's
 * actionable "sync trades first" with an outage message, and it can never be the
 * fail-open direction. Every OTHER error is a read we could not perform.
 */
const POSTGREST_NO_ROWS = "PGRST116";

function isReadFailure(err: { code?: string } | null | undefined): boolean {
  return Boolean(err) && err?.code !== POSTGREST_NO_ROWS;
}

const FIGURES_OUTDATED = {
  error: "Cannot approve: the figures were computed before the strategy's key or settings last changed. If a recalculation is running, wait for it and reload the page. Otherwise reject the strategy with a note, so the owner can recalculate and submit it again.",
  code: "REVIEW_RECHECK_FAILED",
};
// A CSV strategy has no recalculation of its own.
const CSV_FIGURES_OUTDATED = {
  error: "Cannot approve: the figures were computed before the strategy's settings last changed. If a calculation is running, wait for it and reload the page. Otherwise reject the strategy with a note: the owner has to submit the file again to get new figures.",
  code: "REVIEW_RECHECK_FAILED",
};

// The wizard does not resume a draft without a key and without members, so the way on is a new submission.
const KEYLESS_FIGURES_UNPROVEN = {
  error: "Cannot approve: this strategy has no key connected, and nothing on record shows that the figures use the current settings. Without a key they cannot be recalculated. Reject the strategy with a note: the owner has to submit it as a new strategy with the key connected. If the key is gone for good, this strategy cannot be approved.",
  code: "REVIEW_RECHECK_FAILED",
};
const COMPOSITE_FIGURES_OUTDATED = {
  error: "Cannot approve: a key or setting of this composite changed after its figures were calculated. If a calculation is running, wait for it and reload the page. Otherwise reject the strategy with a note: when the owner submits it again, it is recalculated.",
  code: "REVIEW_RECHECK_FAILED",
};
// Submitting again always queues a new stitch when none is on record (decideFinalizeRerun).
const COMPOSITE_RECORD_DELETED = {
  error: "Cannot approve: this composite was calculated more than 30 days ago, and the record of that calculation has been deleted. So it cannot be shown which keys and settings the figures use. Reject the strategy with a note: when the owner submits it again, it is recalculated.",
  code: "REVIEW_RECHECK_FAILED",
};

/**
 * Phase 305: true unless the stored figures were computed after `changedAt`. No change on record passes. The database
 * moves `computedAt` only when a run succeeds. `readInputsAt` is when the job that last read the inputs was created: a run
 * that was already going when an input changed finishes later, with the old input. No such job on record refuses.
 */
function figuresOutdated(
  changedAt: string | null | undefined,
  computedAt: string | null | undefined,
  readInputsAt: string | null | undefined,
): boolean {
  if (!changedAt) return false;
  const changed = Date.parse(changedAt);
  return !(Date.parse(computedAt ?? "") > changed) || !(Date.parse(readInputsAt ?? "") > changed);
}

type ReviewedStrategy = {
  api_key_id: string | null;
  name: string;
  user_id: string;
  asset_class?: string | null;
  returns_denominator_config?: unknown;
  figures_inputs_changed_at?: string | null;
};

const REVIEW_CHANGED =
  "This strategy or its figures changed, or it left review, after you opened this page. Reload the page and review it again.";

// The cron job `retention_compute_jobs_done` deletes `done` compute_jobs rows this
// long after created_at (supabase/migrations/20260515113853_retention_crons_safe.sql,
// `interval '30 days'`). Keep the two equal.
const DONE_JOB_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// Handler body inlined (rather than wrapped via withAdminAuth) so we run a
// single createClient + getUser + isAdminUser round-trip per request.
export async function POST(req: NextRequest) {
  const csrfError = assertSameOrigin(req);
  if (csrfError) return csrfError;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── 140.3-G9 / SEAMUX-03 — a machine `code` on EVERY arm this route emits ──
  // The tenth seam-importing production route (the one the 140.3-VERIFICATION
  // nine-route list MISSED): its only seam import is `scrubSeamError` and it
  // makes no analytics-service call, so it is in the class by the class
  // definition (seam-importing route), and every arm below is admin-reachable.
  // A consumer discriminates on a stable token instead of sniffing the prose
  // (140.3-12's to reword). ONE-FACT-ONE-TOKEN (keys/sync:108-120 doctrine):
  // all thirteen byte-identical "Cannot verify strategy data source" 503 arms
  // carry the SAME `REVIEW_SOURCE_READ_FAILED` — WHICH read failed is our
  // internal accounting (the console.error names it), off the wire; and every
  // 409 re-check arm carries the SAME `REVIEW_RECHECK_FAILED`. UNAUTHENTICATED
  // / FORBIDDEN are inline gate codes, NOT WizardErrorCode members: admin-only
  // arms must never force wizard copy. Additive only — no status, sentence or
  // header changed, and the byte-identical-sibling-bodies property survives.
  if (!user) {
    return NextResponse.json({ error: "Unauthorized", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  // 403 body says "Forbidden" (distinct from 401 "Unauthorized") so callers
  // can branch on the failure mode.
  if (!(await isAdminUser(supabase, user))) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object", code: "VALIDATION_FAILED" },
        { status: 400 },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body", code: "VALIDATION_FAILED" }, { status: 400 });
  }

  // B9 boundary-validation parity (M-1143): validate the admin POST body with a
  // Zod schema rather than ad-hoc truthy checks. The defect this closes:
  // `review_note` was written into strategies.review_note (unbounded TEXT) on
  // the reject path with NO length cap — only the audit-metadata COPY (L220-227
  // below) was bounded, so an admin (or hijacked admin session) could bloat the
  // row with a multi-megabyte note. `.max(2000)` rejects it at the boundary
  // (fail-loud 400) before the DB write. `id`/`action` semantics are preserved
  // (non-empty id + approve|reject enum), so existing callers are unaffected.
  // Parse stays BEFORE the rate limiter (B15b ordering) so a malformed body
  // never burns an admin token.
  const parsed = z
    .object({
      id: z.string().min(1),
      action: z.enum(["approve", "reject"]),
      review_note: z.string().max(2000).optional(),
      review_version: z.string().uuid().optional(),
      figures_computed_at: z.string().nullable().optional(),
    })
    .safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", code: "VALIDATION_FAILED" }, { status: 400 });
  }
  const { id, action, review_note, review_version, figures_computed_at } = parsed.data;
  // Phase 305: a decision names the content it saw. A page from before this rule sends no version.
  if (!review_version) {
    return NextResponse.json({ error: REVIEW_CHANGED, code: "REVIEW_RECHECK_FAILED" }, { status: 409 });
  }

  // B15b (audit-2026-05-07): rate-limit AFTER input validation so a
  // malformed/invalid body (rejected 400 above) never consumes one of the
  // admin's adminActionLimiter tokens.
  const rl = await checkLimit(
    adminActionLimiter,
    `admin:${user.id}:strategy-review`,
  );
  if (!rl.success) {
    return NextResponse.json(
      { error: "Too many requests", code: "RATE_LIMITED" },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  const admin = createAdminClient();

  let strategyData: ReviewedStrategy | null = null;

  if (action === "approve") {
    const [
      { data: strategy, error: strategyError },
      { count: tradeCount, error: tradeCountError },
      { data: earliestTrade, error: earliestTradeError },
      { data: latestTrade, error: latestTradeError },
      { data: analytics, error: analyticsError },
      { count: csvRowCount, error: csvCountError },
    ] = await Promise.all([
      admin.from("strategies").select("api_key_id, name, user_id, asset_class, returns_denominator_config, figures_inputs_changed_at").eq("id", id).single(),
      admin.from("trades").select("id", { count: "exact", head: true }).eq("strategy_id", id),
      admin.from("trades").select("timestamp").eq("strategy_id", id).order("timestamp", { ascending: true }).limit(1),
      admin.from("trades").select("timestamp").eq("strategy_id", id).order("timestamp", { ascending: false }).limit(1),
      // `series_completeness` rides this existing select — the gate's
      // daily-returns branch is decided by the persisted completeness verdict,
      // so it must be read wherever the gate is called. Zero new queries.
      // Phase 190 D-02: the stored-result evidence (series, headline, flags and
      // the computed_at the last-success snapshot binds to) rides the same row,
      // so `hasStoredResult` below is read off the row the status came from.
      admin.from("strategy_analytics").select("computation_status, computation_error, series_completeness, daily_returns, returns_series, cumulative_return, data_quality_flags, computed_at").eq("strategy_id", id).single(),
      // CSV-uploaded strategies keep their history in csv_daily_returns, not
      // `trades`. Count it so the gate recognizes it as a valid data source
      // (else every CSV strategy is un-approvable — NO_DATA_SOURCE).
      admin.from("csv_daily_returns").select("strategy_id", { count: "exact", head: true }).eq("strategy_id", id),
    ]);

    // Fail LOUD on a csv-count read error rather than coercing to 0: a silent
    // `csvRowCount = 0` would return the misleading NO_DATA_SOURCE 400 for a
    // CSV strategy that DOES have data (re-creating the very bug this fixes),
    // with no diagnostic trail. Mirrors the verify-strategy count-read guard.
    if (csvCountError) {
      console.error("[admin/strategy-review] csv_daily_returns count failed:", scrubSeamError(csvCountError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }

    // C-3 — the other five members of the same Promise.all. Each read below
    // feeds `checkStrategyGate` (or the key lookup that selects its branch), so
    // a coerced value here is a claim about the strategy that nobody measured.
    // Same sentence as the guard above, reused verbatim: the failure is ours,
    // and the manager can retry it.
    if (isReadFailure(strategyError)) {
      console.error("[admin/strategy-review] strategies read failed:", scrubSeamError(strategyError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    // A null count with NO error is equally unrepresentable: `?? 0` would hand
    // the gate "this strategy has zero trades" — the exact fabrication this
    // finding is about — and zero trades is a verdict (INSUFFICIENT_TRADES),
    // not an absence of one.
    if (isReadFailure(tradeCountError) || tradeCount === null) {
      console.error("[admin/strategy-review] trades count read failed:", tradeCountError ? scrubSeamError(tradeCountError) : "count was null with no error");
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    // THE publish-side fail-open. A failed earliest/latest read left the gate's
    // span null, and `spanDays !== null &&` skipped the 7-day history check
    // entirely — an under-history track record published as verified. The two
    // probes are guarded separately so the log names which one failed.
    if (isReadFailure(earliestTradeError)) {
      console.error("[admin/strategy-review] earliest trade read failed:", scrubSeamError(earliestTradeError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    if (isReadFailure(latestTradeError)) {
      console.error("[admin/strategy-review] latest trade read failed:", scrubSeamError(latestTradeError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    // No-rows is NOT a failure here (see isReadFailure): an absent analytics row
    // is the ANALYTICS_MISSING verdict the gate already returns, and answering
    // 503 to it would turn "sync your trades first" into an outage message.
    if (isReadFailure(analyticsError)) {
      console.error("[admin/strategy-review] strategy_analytics read failed:", scrubSeamError(analyticsError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }

    // MT5-11/12 — the api_keys `exchange` lookup that used to sit here is GONE.
    // It existed only to feed the deleted venue-list predicate, a hardcoded
    // roster of trusted exchanges standing in for "is this daily series
    // complete?" — a question a venue name cannot answer. That
    // question is now answered where it can actually be answered — by the
    // producer that wrote the series — and read back off
    // `strategy_analytics.series_completeness` in the select above. The route
    // holds no venue knowledge, so it no longer needs the venue.
    //
    // The WR-01 fail-loud property that guard carried is NOT dropped: it moves
    // to the verdict's own read, which is the `analyticsError` 503 guard above.
    // An unread verdict must answer 503 about US, never decay into a
    // "0 trades / INSUFFICIENT_TRADES" 400 about the manager's strategy.

    // `checkStrategyGate` is PARTIAL: it refuses (throws) rather than answering
    // for an input it cannot evaluate — trades present, span unreadable. The
    // guards above should make that unreachable from here, and the arm exists
    // anyway: a refusal must never decay into a verdict. The catch is narrowed
    // by `instanceof` and rethrows everything else — swallowing an unknown
    // throw at the last gate before the publish write is how a fail-open
    // returns.
    let gate;
    try {
      gate = checkStrategyGate({
        apiKeyId: strategy?.api_key_id ?? null,
        tradeCount,
        earliestTradeAt: earliestTrade?.[0]?.timestamp ? new Date(earliestTrade[0].timestamp) : null,
        latestTradeAt: latestTrade?.[0]?.timestamp ? new Date(latestTrade[0].timestamp) : null,
        computationStatus: analytics?.computation_status ?? null,
        computationError: analytics?.computation_error ?? null,
        csvRowCount: csvRowCount ?? 0,
        seriesCompleteness: analytics?.series_completeness ?? null,
        // Phase 190 D-02: the same rule the factsheet resolve stage uses, over
        // the same row the status was read from, so a re-run over computed
        // figures passes and everything else refuses as before.
        hasStoredResult: hasStoredAnalyticsResult(analytics),
      });
    } catch (err) {
      if (!(err instanceof StrategyGateUnevaluableError)) throw err;
      console.error("[admin/strategy-review] gate refused to evaluate:", scrubSeamError(err));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }

    if (!gate.passed) {
      return NextResponse.json({ error: `Cannot approve: ${gate.reason}`, code: "GUARD_BLOCKED" }, { status: 400 });
    }

    strategyData = strategy as ReviewedStrategy | null;
  }

  const update = action === "approve"
    ? { status: "published", review_note: null }
    : { status: "draft", review_note: (review_note as string) || "Needs changes before approval." };

  // audit-2026-05-07 C-0060 — TOCTOU hardening for the approve path.
  //
  // The gate above runs five SELECTs in parallel, then a separate UPDATE
  // flips status='published'. Between the read and the write, cron-sync
  // can mutate `trades` or set `strategy_analytics.computation_status`
  // back to 'computing'/'failed', and the admin's click would still
  // publish the strategy.
  //
  // PostgREST cannot express a cross-table UPDATE WHERE predicate, so we
  // close the race with two layers:
  //  1. A final sequential gate re-check immediately before the UPDATE
  //     (tightens the window from "5 parallel SELECTs + JS work" to
  //     "two awaited SELECTs and the UPDATE round-trip").
  //  2. A status-pinning UPDATE filter (.eq('status','pending_review'))
  //     combined with .select('id'): the UPDATE only matches rows still
  //     in the review queue, and `affected.length===0` distinguishes
  //     concurrent-state-change (409) from a genuine DB error (500).
  //
  // Phase 305: the reject path takes the same UPDATE. It ran by id alone, so an old page
  // could send back a newer submission, or a strategy that was approved meanwhile.
  if (action === "approve") {
    const [
      { count: recheckTradeCount, error: recheckTradeCountError },
      { count: recheckCsvCount, error: recheckCsvError },
      { data: recheckAnalytics, error: recheckAnalyticsError },
    ] = await Promise.all([
      // P72: the strategies `api_key_id` re-check was dropped — the
      // daily-returns predicate below no longer keys off `!api_key_id`
      // (keyed ledger-backed exchanges also route through csv_daily_returns),
      // so the query fed nothing and is removed.
      admin
        .from("trades")
        .select("id", { count: "exact", head: true })
        .eq("strategy_id", id),
      admin
        .from("csv_daily_returns")
        .select("strategy_id", { count: "exact", head: true })
        .eq("strategy_id", id),
      admin
        .from("strategy_analytics")
        // Phase 190 D-02: same evidence columns as the first pass, so the
        // re-check applies the factsheet's own stored-result rule.
        .select("computation_status, series_completeness, daily_returns, returns_series, cumulative_return, data_quality_flags, computed_at")
        .eq("strategy_id", id)
        .single(),
    ]);
    // Fail loud on a csv-count read error here too (same rationale as the
    // first-pass guard) — a coerced 0 would misclassify a CSV strategy onto
    // the trade branch and 409 it with a misleading "trade count" message.
    if (recheckCsvError) {
      console.error("[admin/strategy-review] csv_daily_returns re-check count failed:", scrubSeamError(recheckCsvError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    // C-3 — the re-check's other two reads. Both decide 409-vs-publish, so an
    // unread value here is answered about US, never as a 409 claiming the
    // strategy's trade count or analytics changed during review. A null count
    // with no error is refused for the same reason as the first-pass one.
    if (isReadFailure(recheckTradeCountError) || recheckTradeCount === null) {
      console.error("[admin/strategy-review] trades re-check count failed:", recheckTradeCountError ? scrubSeamError(recheckTradeCountError) : "count was null with no error");
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    if (isReadFailure(recheckAnalyticsError)) {
      console.error("[admin/strategy-review] strategy_analytics re-check read failed:", scrubSeamError(recheckAnalyticsError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    // Daily-returns-sourced strategies (zero trades, history in
    // csv_daily_returns) must re-check the CSV row count, not the trade count —
    // the trade branch would 409 every such strategy on a `trades < 5` that is 0
    // by construction.
    //
    // MT5-11/12 — this CALLS the first-pass gate's predicate; it no longer
    // restates it. What stood here was a hand-written copy under a comment
    // saying the two "must never diverge", and they diverged anyway: the
    // enforcement mechanism was prose. A shared function cannot drift.
    // `recheckCsvCount`'s existing `?? 0` null-guard semantics are preserved
    // verbatim, including at the threshold comparison below.
    const recheckDailyReturnsSourced = isDailyReturnsSourced({
      tradeCount: recheckTradeCount,
      csvRowCount: recheckCsvCount ?? 0,
      seriesCompleteness: recheckAnalytics?.series_completeness ?? null,
    });
    if (recheckDailyReturnsSourced) {
      if ((recheckCsvCount ?? 0) < STRATEGY_GATE_MIN_CSV_ROWS) {
        return NextResponse.json(
          { error: "Cannot approve: CSV history fell below threshold during review.", code: "REVIEW_RECHECK_FAILED" },
          { status: 409 },
        );
      }
    } else if (recheckTradeCount < STRATEGY_GATE_MIN_TRADES) {
      return NextResponse.json(
        { error: "Cannot approve: trade count fell below threshold during review.", code: "REVIEW_RECHECK_FAILED" },
        { status: 409 },
      );
    }
    // complete_with_warnings is a terminal success the first-pass gate
    // (strategyGate.ts, a deny-list) admits; the re-check must too, or a warned
    // strategy passes the gate then 409s here — un-approvable (mig 20260707120000).
    // Phase 190 D-02: a pending or computing row passes too when it holds a
    // stored success result (a re-run over computed figures), by the factsheet's
    // own evidence rule. failed and missing rows still 409.
    if (
      !isComputedAnalytics(recheckAnalytics?.computation_status) &&
      !isRecomputeOverStoredResult(
        recheckAnalytics?.computation_status,
        hasStoredAnalyticsResult(recheckAnalytics),
      )
    ) {
      return NextResponse.json(
        { error: "Cannot approve: analytics no longer complete.", code: "REVIEW_RECHECK_FAILED" },
        { status: 409 },
      );
    }
    // The figures the page showed are the figures that get published.
    if ((figures_computed_at ?? null) !== (recheckAnalytics?.computed_at ?? null)) {
      return NextResponse.json({ error: REVIEW_CHANGED, code: "REVIEW_RECHECK_FAILED" }, { status: 409 });
    }
    const inputsChangedAt = strategyData?.figures_inputs_changed_at;

    // PUB-01 (Phase 87) defense-in-depth — a pure READ of terminal queue state,
    // AFTER the isComputedAnalytics primary gate (its error precedence is
    // unchanged). For a composite (>=1 strategy_keys member) the primary gate
    // reads strategy_analytics.computation_status; this additionally requires
    // the LATEST stitch_composite compute_jobs row to be status='done'. It
    // catches the pathological class where computation_status is laundered to
    // complete while the member fan-out stitch never finished. LOCKED-compliant:
    // it READS the worker's terminal state and never re-derives member
    // completeness (Pitfall 4) — no write, no worker/enqueue change here.
    //
    // Scoped to >=1 member so the single-key / CSV approve path is byte-
    // unchanged (SC-4): a zero-member strategy never issues the compute_jobs
    // read at all — the head-count short-circuits it.
    const { count: memberCount, error: memberCountError } = await admin
      .from("strategy_keys")
      .select("api_key_id", { count: "exact", head: true })
      .eq("strategy_id", id);
    // Fail LOUD (WR-01): a coerced memberCount=0 on a transient read error would
    // silently skip the composite check and could publish a holed composite.
    // Mirror the csvCountError 503 guard above — never divert the branch quietly.
    if (memberCountError) {
      console.error("[admin/strategy-review] strategy_keys count failed:", scrubSeamError(memberCountError));
      return NextResponse.json(
        { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
        { status: 503 },
      );
    }
    if ((memberCount ?? 0) >= 1) {
      // Latest generation wins by immutable created_at (updated_at is trigger-
      // clobbered to now() on every touch, so it is NOT a stable ordering key —
      // matches Plan 01's supersession key).
      const { data: latestStitchJob, error: stitchJobError } = await admin
        .from("compute_jobs")
        .select("status, created_at")
        .eq("strategy_id", id)
        .eq("kind", "stitch_composite")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (stitchJobError) {
        console.error("[admin/strategy-review] compute_jobs stitch lookup failed:", scrubSeamError(stitchJobError));
        return NextResponse.json(
          { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
          { status: 503 },
        );
      }
      // A missing row or any other state blocks publish. Without the job nothing shows which keys and settings the
      // figures use, so a row that retention deleted blocks too, with its own reason and next step.
      if (
        latestStitchJob === null &&
        isComputedAnalytics(recheckAnalytics?.computation_status) &&
        recheckAnalytics?.series_completeness === "composite_stitched" &&
        Date.now() - Date.parse(recheckAnalytics?.computed_at ?? "") > DONE_JOB_RETENTION_MS
      ) {
        return NextResponse.json(COMPOSITE_RECORD_DELETED, { status: 409 });
      }
      // Least-disclosure message (no job ids / internals), matching the sibling
      // 409s above.
      if (latestStitchJob?.status !== "done") {
        return NextResponse.json(
          { error: "Cannot approve: composite computation is not complete.", code: "REVIEW_RECHECK_FAILED" },
          { status: 409 },
        );
      }
      // Phase 305: a new member set is new rows, so the newest created_at is when the set last changed.
      const { data: newestMember, error: newestMemberError } = await admin
        .from("strategy_keys")
        .select("created_at")
        .eq("strategy_id", id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (newestMemberError) {
        console.error("[admin/strategy-review] strategy_keys newest member failed:", scrubSeamError(newestMemberError));
        return NextResponse.json(
          { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
          { status: 503 },
        );
      }
      // The stitch reads the member keys and the strategy's settings near its start. The figures must be its own, not
      // those of a key linked beside the members: a derive job replaces the verdict, and the analytics job after it keeps
      // the verdict but drops the `composite` flag.
      if (
        (inputsChangedAt &&
          (recheckAnalytics?.series_completeness !== "composite_stitched" ||
            recheckAnalytics?.data_quality_flags?.composite !== true)) ||
        figuresOutdated(newestMember?.created_at, recheckAnalytics?.computed_at, latestStitchJob?.created_at) ||
        figuresOutdated(inputsChangedAt, recheckAnalytics?.computed_at, latestStitchJob?.created_at)
      ) {
        return NextResponse.json(COMPOSITE_FIGURES_OUTDATED, { status: 409 });
      }
    } else if (inputsChangedAt) {
      // The derive job reads the key and the return basis and builds the stored returns. A later analytics job over them
      // says nothing about their basis, so it is the reader of the inputs for an uploaded file alone. The runner stamps
      // "user_supplied" and no client role can write it, but it goes by `source` and the missing key, which the owner
      // may write on a draft. So an upload is one that has no derive job on record as well,
      // and, because jobs are deleted after 30 days, one whose published label says "uploaded". Only the server writes it.
      let isUploadedFile = !strategyData?.api_key_id && recheckAnalytics?.series_completeness === "user_supplied";
      if (isUploadedFile) {
        const { count: deriveCount, error: deriveCountError } = await admin
          .from("compute_jobs")
          .select("id", { count: "exact", head: true })
          .eq("strategy_id", id)
          .eq("kind", "derive_broker_dailies");
        // The row get_published_trust_signals takes the public label from.
        const { data: label, error: labelError } = await admin
          .from("strategy_verifications")
          .select("trust_tier")
          .eq("strategy_id", id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (labelError) {
          console.error("[admin/strategy-review] strategy_verifications label failed:", scrubSeamError(labelError));
          return NextResponse.json(
            { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
            { status: 503 },
          );
        }
        if (deriveCountError || deriveCount === null) {
          console.error("[admin/strategy-review] compute_jobs derive count failed:", deriveCountError ? scrubSeamError(deriveCountError) : "count was null with no error");
          return NextResponse.json(
            { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
            { status: 503 },
          );
        }
        isUploadedFile = deriveCount === 0 && label?.trust_tier === "csv_uploaded";
      }
      // Only a job from before computed_at can be behind these figures:
      // a later refresh whose compute failed or still runs says nothing about them.
      const { data: latestRun, error: latestRunError } = await admin
        .from("compute_jobs")
        .select("created_at")
        .eq("strategy_id", id)
        .eq("kind", isUploadedFile ? "compute_analytics_from_csv" : "derive_broker_dailies")
        .eq("status", "done")
        .lte("created_at", recheckAnalytics?.computed_at ?? inputsChangedAt)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestRunError) {
        console.error("[admin/strategy-review] compute_jobs input-reader lookup failed:", scrubSeamError(latestRunError));
        return NextResponse.json(
          { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
          { status: 503 },
        );
      }
      let outdated = figuresOutdated(inputsChangedAt, recheckAnalytics?.computed_at, latestRun?.created_at);
      if (
        outdated && isUploadedFile && !strategyData?.returns_denominator_config &&
        Date.parse(recheckAnalytics?.computed_at ?? "") > Date.parse(inputsChangedAt)
      ) {
        // The job was queued before the change but may have started after it, and then no second one runs; or it is
        // no longer on record. The conventions it stored show which settings it read.
        const cash = await readCashConventions(admin, id);
        if (cash.failed) {
          return NextResponse.json(
            { error: "Cannot verify strategy data source. Please try again.", code: "REVIEW_SOURCE_READ_FAILED" },
            { status: 503 },
          );
        }
        outdated =
          cash.conventions?.periods_per_year !== annualizationPeriods(strategyData?.asset_class) ||
          cash.conventions?.cumulative_method !== "geometric" ||
          cash.conventions?.day_basis !== "calendar";
      }
      if (outdated) {
        return NextResponse.json(
          isUploadedFile ? CSV_FIGURES_OUTDATED : strategyData?.api_key_id ? FIGURES_OUTDATED : KEYLESS_FIGURES_UNPROVEN,
          { status: 409 },
        );
      }
    }
  }

  // @audit-skip: audit-event is emitted by the strategy.approve / strategy.reject
  // logAuditEvent call further down in this same function (after the
  // revalidateTag block). This one UPDATE writes both decisions.
  const { data: updated, error } = await admin
    .from("strategies")
    .update(update)
    .eq("id", id)
    .eq("status", "pending_review")
    .eq("review_version", review_version)
    .select("id");

  if (error) {
    // Beyond the plan's floor: a write fault, not a source read. It is the
    // publish UPDATE failing, so neither REVIEW_SOURCE_READ_FAILED (a read we
    // depend on) nor REVIEW_RECHECK_FAILED (state moved during review) fits —
    // it is a server fault we did not classify. UNKNOWN, the union's own
    // terminal-server-fault token (the eval sibling's 500 uses it).
    return NextResponse.json({ error: "Update failed", code: "UNKNOWN" }, { status: 500 });
  }
  if (!updated || updated.length === 0) {
    // No row matched (id+status+version). Either the strategy left
    // `pending_review` between the gate check and the UPDATE, or it was
    // never in review, or its content changed. Return 409 so the admin retries instead of
    // assuming success. Beyond the plan's four listed 409s — but the SAME
    // re-check fact class (state changed during review; decision refused), so
    // the SAME token.
    return NextResponse.json(
      { error: REVIEW_CHANGED, code: "REVIEW_RECHECK_FAILED" },
      { status: 409 },
    );
  }

  // Bust just this strategy's v2 factsheet payload so a publish/unpublish
  // flip reflects immediately rather than serving stale for up to the
  // 3600s TTL. Per-id tag (rather than the global `factsheet-v2`) keeps
  // unrelated strategies' cached payloads warm — important at scale where
  // a batch of approvals would otherwise trigger a thundering-herd
  // recomputation of every cached factsheet. Next 16 signature is
  // `revalidateTag(tag, profile)`; "max" is the longest-lived cacheLife.
  try {
    revalidateTag(`factsheet-v2:${id as string}`, "max");
  } catch (err) {
    // revalidateTag throws if called outside a request context. Other
    // exceptions (API drift, tag misconfiguration) shouldn't be swallowed
    // silently — `console.error` so Vercel observability surfaces them
    // (matches the precedent at the manager-notify catch below).
    console.error(
      "[admin/strategy-review] revalidateTag failed (non-fatal):",
      scrubSeamError(err),
    );
  }

  // Audit the approve/reject decision. review_note is truncated to bound the
  // audit row size (capAuditMetadata in emit() also caps at 1024, but this
  // ad-hoc 2000-char slice pre-dates the central cap and is kept as an
  // explicit belt-and-suspenders marker for reviewers).
  //
  // NEW-C10-01 (audit-2026-05-26 security): switched from logAuditEvent
  // (user-scoped, deferred after()) to logAuditEventAsUser (service-role,
  // JWT-immune) so a strategy approve/reject audit row cannot be lost to
  // an admin JWT expiring between response flush and after() settle.
  // strategy.approve / strategy.reject are security-critical writes.
  const REVIEW_NOTE_AUDIT_CAP = 2000;
  const rawReviewNote = (review_note as string) || null;
  const reviewNoteForAudit =
    rawReviewNote !== null
      ? rawReviewNote.slice(0, REVIEW_NOTE_AUDIT_CAP)
      : null;
  const reviewNoteTruncated =
    rawReviewNote !== null && rawReviewNote.length > REVIEW_NOTE_AUDIT_CAP;
  logAuditEventAsUser(admin, user.id, {
    action: action === "approve" ? "strategy.approve" : "strategy.reject",
    entity_type: "strategy",
    entity_id: id as string,
    metadata:
      action === "approve"
        ? { new_status: "published" }
        : {
            new_status: "draft",
            review_note: reviewNoteForAudit,
            review_note_truncated: reviewNoteTruncated,
          },
  });

  if (action === "approve") {
    const sd = strategyData!;
    if (sd?.user_id) {
      Promise.resolve(
        admin.from("profiles").select("email").eq("id", sd.user_id).single()
      ).then(({ data: profile }) => {
        if (profile?.email) {
          // M-1152: RETURN the async notify so its promise is chained into the
          // .catch() below. notifyManagerApproved is async (awaits send()), so
          // without the `return` its rejection is a discarded floating promise
          // and the .catch() can NEVER fire on a real Resend/SMTP failure —
          // making the tagged log (and any test of it) illusory.
          return notifyManagerApproved(profile.email, sd.name, id as string);
        }
      }).catch((err) =>
        console.error(
          "[admin/strategy-review] manager-approval notify failed:",
          scrubSeamError(err),
        ),
      );
    }
  }

  // A rejection never mails; an approval mails after this answer, so the only
  // thing known here is whether a sender exists. AdminTabs shows the warning.
  const emailWarning =
    action === "reject"
      ? "Strategy sent back. A rejection sends no email."
      : isEmailConfigured()
        ? undefined
        : "Strategy approved but no email was sent.";
  return NextResponse.json({ success: true, email_warning: emailWarning });
}
