import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeCompare } from "@/lib/timing-safe-compare";
import { FUNDING_EXCHANGES } from "@/lib/utils";
import { getCorrelationId } from "@/lib/correlation-id";
import { readAllPages } from "@/lib/read-all-pages";

/**
 * Vercel Cron — nightly (03:30 UTC), enqueue a `reconcile_strategy`
 * compute_job for every strategy whose connected API key synced within
 * the past 24 hours. The Python worker (run_reconcile_strategy_job)
 * stores the fills made since the last stored one (Phase 308), does the two-sided fetch (exchange live fills vs DB trades), calls
 * services.reconciliation.diff_strategy_fills, upserts into
 * reconciliation_reports, and inserts a `sync_failure` portfolio_alerts
 * row when the diff is non-clean.
 *
 * Auth: Authorization: Bearer ${CRON_SECRET} — same pattern as
 * sync-funding + alert-digest. Vercel Cron dispatches GET; manual POST
 * also works for incident response.
 *
 * Schedule: "30 3 * * *" (03:30 UTC) — positioned to avoid:
 *   - 09:00 UTC alert-digest
 *   - 00:00 UTC warm-analytics (midnight)
 *   - sync-funding's daily 04:00 UTC tick (03:30 gives ~30 min clearance)
 *
 * See `vercel.json` crons array and migration 046.
 */

export const dynamic = "force-dynamic";

/** Most `enqueue_compute_job` RPCs in flight at once (Phase 277 review WR-04). */
const ENQUEUE_BATCH_SIZE = 50;

// Only strategies on exchanges we can actually reconcile against (the
// Python handler uses ccxt fetch_my_trades, which is available for all
// three supported exchanges). Sourced from the DECOUPLED FUNDING_EXCHANGES
// const (closed-sets.ts), NOT the widened key-save SUPPORTED_EXCHANGES
// (Pitfall 2): a deribit key enrolled here would fail permanent at the
// worker's "exchange not supported" check. Phase 70 flips FUNDING_EXCHANGES.
const RECONCILABLE_EXCHANGES = new Set(FUNDING_EXCHANGES);

async function handle(req: NextRequest): Promise<NextResponse> {
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (!process.env.CRON_SECRET || !safeCompare(auth, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();

  // Candidate strategies: connected, active API key, on a reconcilable
  // exchange, synced at least once in the past 24h. The last_sync_at
  // cutoff keeps the nightly batch tight — strategies idle for >1 day
  // have nothing fresh to reconcile and would waste an exchange call.
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  //
  // Phase 277 PAGINATE (DEBT-04): PostgREST caps every response at `max_rows`
  // (1000) and answers 200 with a PARTIAL body, so a single unbounded read
  // reconciled only the first 1000 candidates. Keyset on the `id` primary key,
  // every page a fresh chain (postgrest-js builders mutate in place), stop on an
  // EMPTY page. A failed page fails the whole sweep: a prefix is never enqueued
  // as if it were every candidate.
  const read = await readAllPages<{ id: string }>({
    label: "cron/reconcile-strategies strategies",
    keyOf: (row) => row.id,
    fetchPage: (after, pageSize) => {
      let query = admin
        .from("strategies")
        .select("id, api_keys!inner(exchange, is_active, last_sync_at)")
        .eq("api_keys.is_active", true)
        .in("api_keys.exchange", Array.from(RECONCILABLE_EXCHANGES))
        .gt("api_keys.last_sync_at", cutoff);
      if (after !== null) query = query.gt("id", after);
      return query.order("id", { ascending: true }).limit(pageSize);
    },
  });

  if (read.error) {
    // M-0916: keep the raw PostgREST/helper message (schema/column/constraint
    // names) in the log only — return a stable code so a leaked envelope can't
    // be used to map the DB surface.
    console.error("[cron/reconcile-strategies] strategy fetch failed:", read.error);
    return NextResponse.json(
      { error: "strategy_fetch_failed" },
      { status: 500 },
    );
  }

  const rows = read.data;
  if (rows.length === 0) {
    return NextResponse.json({ enqueued: 0, skipped: 0 });
  }

  // Phase 18 forensic thread (Day-2 Bug #1 follow-up): Vercel Cron requests
  // don't carry an inbound x-correlation-id, so getCorrelationId() falls back
  // to a fresh UUID. One id per cron tick joins all enqueued jobs to the
  // same batch in compute_jobs.metadata->>'correlation_id'.
  const correlation_id = await getCorrelationId();

  // Phase 277 review (WR-04): `rows` is the full drained set (up to 100,000),
  // so the enqueue runs in fixed-size batches rather than all at once. `results`
  // stays index-aligned with `rows`.
  const results = [];
  for (let i = 0; i < rows.length; i += ENQUEUE_BATCH_SIZE) {
    results.push(
      ...(await Promise.allSettled(
        rows.slice(i, i + ENQUEUE_BATCH_SIZE).map((row) =>
          // @audit-skip: scheduled cron tick with no acting user. Enqueuing
          // reconcile_strategy compute jobs is platform-internal maintenance,
          // not a user-attributable action — Vercel Cron requests don't carry
          // a JWT, so an audit row with NULL acting_user would be meaningless.
          // The downstream worker emits `reconcile.compare` per strategy with
          // the platform service-role attribution (analytics-service path).
          admin.rpc("enqueue_compute_job", {
            p_strategy_id: row.id,
            p_kind: "reconcile_strategy",
            p_metadata: { correlation_id },
          }),
        ),
      )),
    );
  }

  let enqueued = 0;
  const errors: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const row = rows[i];
    if (result.status === "rejected") {
      const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
      errors.push(`${row.id}: ${msg}`);
      console.error(
        `[cron/reconcile-strategies] enqueue failed for strategy=${row.id}:`,
        result.reason,
      );
    } else if (result.value.error) {
      // M-0916: a RESOLVED RPC error can echo PG/RPC internals (table/column/
      // constraint names) — keep the raw message in the log only and surface a
      // stable, UUID-tagged code in the response.
      errors.push(`${row.id}: enqueue_failed`);
      console.error(
        `[cron/reconcile-strategies] enqueue failed for strategy=${row.id}:`,
        result.value.error,
      );
    } else if (result.value.data) {
      enqueued += 1;
    }
  }

  // If every enqueue failed, the cron run produced zero useful work —
  // surface that as a 500 so monitoring catches the regression instead
  // of treating an all-failed batch as a successful empty run.
  const status = enqueued === 0 && errors.length > 0 ? 500 : 200;
  return NextResponse.json(
    {
      enqueued,
      failed: errors.length,
      total_candidates: rows.length,
      ...(errors.length > 0 ? { errors: errors.slice(0, 5) } : {}),
    },
    { status },
  );
}

export const GET = handle;
export const POST = handle;
