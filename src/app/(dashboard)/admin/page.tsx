import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  AdminTabs,
  type IntroRequestRow,
  type PendingStrategyRow,
  type PendingProfileRow,
  type PendingManagerRow,
} from "@/components/admin/AdminTabs";
import { accountNote, type AccountKeyRow } from "@/lib/admin/shared-account";
import { RECORD_SCALAR_ALIASES } from "@/lib/figure-record-scalars";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";
import { readAllRanges, type ReadAllResult } from "@/lib/read-all-pages";
import { captureToSentry } from "@/lib/sentry-capture";

/** The linked keys, used here to look up who else holds the account and never handed to the client. */
type QueuedStrategy = PendingStrategyRow & { api_key_id: string | null; strategy_keys: Array<{ api_key_id: string }> | null };

export const metadata: Metadata = { title: "Admin dashboard" };

/**
 * Phase 277: a queue renders EVERY pending row, so each one is read page by page (PostgREST
 * answers at most `max_rows` rows with no error, which would cut a long queue silently). The
 * paging helper wraps a failed page as `{ message, cause }`; the load-error path below logs the
 * PostgREST `code` / `message`, which live on the cause.
 */
function asQueueResult<Row>(read: ReadAllResult<Row>): {
  data: Row[] | null;
  error: { code?: string; message: string } | null;
} {
  if (!read.error) return { data: read.data, error: null };
  const cause = read.error.cause;
  return {
    data: null,
    error:
      typeof cause === "object" && cause !== null
        ? (cause as { code?: string; message: string })
        : { message: read.error.message },
  };
}

export default async function AdminPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isAdminUser(supabase, user))) redirect(ROLE_HOME_ROUTE);

  const admin = createAdminClient();

  const [introRequests, pendingStrategies, pendingAllocators, pendingManagers, accountKeys] = await Promise.all([
    admin
      .from("contact_requests")
      .select("id, status, message, admin_note, created_at, allocator_id, strategy_id, profiles!contact_requests_allocator_id_fkey(display_name, company), strategies!contact_requests_strategy_id_fkey(id, name, codename, disclosure_tier, status)")
      .order("created_at", { ascending: false })
      .limit(50)
      // createAdminClient() is untyped, so supabase-js infers each to-one
      // embed (profiles/strategies) as an array; at runtime PostgREST returns a
      // single object for these many-to-one joins. .returns<> asserts the real
      // runtime shape so the typed AdminTabs props hold (H-0353).
      .returns<IntroRequestRow[]>(),
    readAllRanges<QueuedStrategy>({
      label: "admin pendingStrategies",
      fetchRange: (from, to) =>
        admin
          .from("strategies")
          .select(
            // 194.1 B12a (D-12 / D-15): `asset_class` and the four record scalar aliases let each
            // review card judge its CAGR and Sharpe on that strategy's total record. The aliases
            // are scalar JSON paths, never `returns_series` or `metrics_json` whole.
            `id, name, status, source, strategy_types, created_at, user_id, asset_class, review_version,
         api_key_id, strategy_keys(api_key_id),
         profiles!strategies_user_id_fkey(display_name, email),
         strategy_analytics (cagr, sharpe, max_drawdown, computation_status, computed_at, ${RECORD_SCALAR_ALIASES})`,
          )
          .eq("status", "pending_review")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
          .returns<QueuedStrategy[]>(),
    }).then(asQueueResult),
    readAllRanges<PendingProfileRow>({
      label: "admin pendingAllocators",
      fetchRange: (from, to) =>
        admin
          .from("profiles")
          .select("id, display_name, company, email, role, allocator_status, created_at")
          .in("allocator_status", ["newbie", "pending"])
          .in("role", ["allocator", "both"])
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
          .returns<PendingProfileRow[]>(),
    }).then(asQueueResult),
    // task #14 (2026-05-21): symmetric pending-managers query so the
    // universal-approval gate has a manager-side surface in the admin
    // dashboard. role IN ('manager','both') filter mirrors the allocator
    // query's role guard so the two lists stay disjoint for single-role
    // users and overlap for role='both' (correct: a `both` profile must
    // be approved on both sides before reaching the dashboard).
    readAllRanges<PendingManagerRow>({
      label: "admin pendingManagers",
      fetchRange: (from, to) =>
        admin
          .from("profiles")
          .select("id, display_name, company, email, role, manager_status, created_at")
          .in("manager_status", ["newbie", "pending"])
          .in("role", ["manager", "both"])
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
          .returns<PendingManagerRow[]>(),
    }).then(asQueueResult),
    // D-54: who else has connected the account behind a strategy in review.
    // ponytail: reads every key; filter by the queue's accounts when that list gets long.
    readAllRanges<AccountKeyRow>({
      label: "admin accountKeys",
      fetchRange: (from, to) =>
        admin
          .from("api_keys")
          .select(
            "id, user_id, exchange, venue_account_id, venue_server, account_shared_with_api_key_id, deleted_at, profiles!api_keys_user_id_fkey(display_name)",
          )
          .order("id")
          .range(from, to)
          .returns<AccountKeyRow[]>(),
    }).then(asQueueResult),
  ]);

  // SFH-170-03: read every query's error. `data ?? []` alone turned a failed
  // read into an empty queue, so a PostgREST failure on the review queue read
  // "All caught up" while strategies sat in pending_review. Same pattern as
  // src/lib/admin/match.ts: log with the query name, then throw so the admin
  // error boundary (`./error.tsx`) renders a visible load-error state.
  const results = {
    introRequests,
    pendingStrategies,
    pendingAllocators,
    pendingManagers,
  };
  for (const [name, res] of Object.entries(results)) {
    if (res.error) {
      console.error(`[admin] ${name} query failed`, {
        code: res.error.code,
        message: res.error.message,
      });
      throw new Error(`Admin dashboard: ${name} query failed`);
    }
  }

  // The note is an extra: without it the queue still works, and each card says the check is missing.
  if (accountKeys.error) {
    console.error("[admin] accountKeys query failed:", accountKeys.error.message);
    captureToSentry(new Error(`admin accountKeys query failed: ${accountKeys.error.message}`), { tags: { surface: "admin-page", query: "accountKeys" } });
  }
  const reviewQueue = (pendingStrategies.data ?? []).map(({ api_key_id, strategy_keys, ...row }) => {
    const keyIds = [api_key_id, ...(strategy_keys ?? []).map((m) => m.api_key_id)].filter((id): id is string => !!id);
    // An uploaded file has no key, so there is no account to compare. Any other strategy without a key lost it.
    if (keyIds.length === 0) return row.source === "csv" ? row : { ...row, account_note: { others: [], unknown: true } };
    return { ...row, account_note: accountKeys.error ? null : accountNote(row.user_id, keyIds, accountKeys.data ?? []) };
  });

  return (
    <>
      <PageHeader title="Admin dashboard" />
      <AdminTabs
        introRequests={introRequests.data ?? []}
        pendingStrategies={reviewQueue}
        pendingAllocators={pendingAllocators.data ?? []}
        pendingManagers={pendingManagers.data ?? []}
      />
    </>
  );
}
