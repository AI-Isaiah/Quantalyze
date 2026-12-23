/**
 * Phase 289 (WR-03, SF-04). The account-identity readiness check, the predicates it
 * reads and the key-eligibility predicate it shares with the dashboard read, moved out
 * of `queries.ts` unchanged. `queries.ts` is a server module (it imports the server
 * Supabase client), so a client component could not import them from there. Nothing here
 * touches I/O, and `queries.ts` re-exports every name, so existing imports keep working.
 */
import { NOT_WORKING_SYNC_STATUSES } from "@/lib/account-share-note";
import type { DailyPoint } from "@/lib/portfolio-math-utils";

/**
 * Phase 36 / D3 — a key is eligible to HAVE a per-key `csv_daily_returns`
 * series IFF it matches the SAME active-key predicate the backfill uses to
 * enqueue its derive job — the active-key predicate documented in the module
 * docstring of `analytics-service/scripts/phase35_backfill_enqueue.py` (the
 * canonical migration-075 worker-dispatch filter), implemented there as the
 * `is_active` / `sync_status` / `disconnected_at` PostgREST chain
 * (`.eq("is_active", True).or_("sync_status.is.null,sync_status.neq.revoked").is_("disconnected_at", "null")`):
 *
 *   is_active = true AND sync_status IS DISTINCT FROM 'revoked' AND disconnected_at IS NULL
 *
 * This MUST stay byte-identical to that backfill predicate, because the
 * all-or-nothing gate below requires EVERY eligible key to have a series. For
 * ALLOCATORS specifically, a credential-revoked or soft-disconnected key keeps
 * `is_active = true` (the allocator-protected path — rows persist for audit
 * continuity; routers/cron.py sets `sync_status='revoked'` / `disconnected_at`
 * WITHOUT deactivating). A bare `is_active` filter would therefore count such a
 * key as "active" while the backfill NEVER derives a series for it →
 * `allActiveKeysHavePerKeyDailies` would return false FOREVER and the whole
 * allocator would be silently pinned to the honest emptyDefault baseline
 * (`emptyLiveBaselineMetrics`), defeating the repoint for anyone who has ever
 * revoked or disconnected a key. Mirroring the
 * predicate keeps the gate honest. (Cross-language SoT: the Python backfill is
 * authoritative; this TS predicate is its mirror — keep them in lockstep.)
 */
export function isPerKeyDailiesEligibleKey(key: {
  is_active: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
}): boolean {
  return (
    key.is_active && key.sync_status !== "revoked" && key.disconnected_at == null
  );
}

/**
 * Venues whose account id can be read. sFOX has no stable id (D-10) and MT5
 * is not in this set, so both are exempt rather than "pending".
 */
export const ACCOUNT_IDENTITY_EXCHANGES: ReadonlySet<string> = new Set([
  "binance",
  "okx",
  "bybit",
  "deribit",
]);

export type EquityHistoryRebuildReason =
  | "duplicate_account"
  | "key_not_syncing"
  | "account_identity_pending"
  | "awaiting_derivation"
  | "derivation_rejected"
  | "shared_account_no_working_key"
  | "shared_account_history_truncated"
  | "history_read_failed";

/**
 * Why there is no display series, once the key list is clear. Only
 * `awaiting_derivation` is answered by the daily recompute: no row yet, or a
 * pre-v2 row. Review C2 round 2 R2-CR-03: every row written before C2 is
 * pre-v2, and `derive-allocator-key-dailies` (05:30 UTC) re-composes each book
 * as v2, so "recomputed once a day" is true for it. Review C2 SFH-05 / SFH-06:
 * a v2 row the reader rejected, or a read that failed, must not be shown as a
 * wait. Review C2 round 3 R3-WR-03: a v2 row the writer marked untrustworthy
 * for a shared account names that cause (`untrustworthyRebuildReason`).
 */
export type MissingSeriesReason = Extract<
  EquityHistoryRebuildReason,
  | "awaiting_derivation"
  | "derivation_rejected"
  | "duplicate_account"
  | "account_identity_pending"
  | "shared_account_no_working_key"
  | "shared_account_history_truncated"
  | "history_read_failed"
>;

export type EquityHistoryKey = {
  id: string;
  exchange: string;
  is_active: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
  venue_account_id: string | null;
  // Phase 225 (CONN-03, CONTEXT Q6): the broker server is part of the account
  // identity. Optional so a key list that predates the column compiles; absent
  // reads as no server. getUserApiKeys projects it (API_KEY_USER_COLUMNS).
  venue_server?: string | null;
  account_share_kind: string | null;
  account_shared_with_api_key_id: string | null;
};

export function knownVenueAccountId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.trim() !== "";
}

/**
 * Whether an eligible ccxt key's account is still unknown.
 *
 * Review C2 CR-02 / SFH-04: a key marked `duplicate` keeps a NULL
 * `venue_account_id` for as long as its holder is live, because the holder
 * keeps the partial unique index slot (`disconnected_at IS NULL`) whatever its
 * status, and the stamper leaves the marked key's id NULL until the holder has
 * left. Its account is still KNOWN: it is the holder's. So a marked duplicate
 * whose holder is in the key list with a known id is identity-known. Reading
 * it as unknown held the book in `account_identity_pending` for as long as a
 * dead holder stayed connected, and no sync could ever clear that. Since Phase
 * 183 D-01 a marked pair never blocks "ready" from the key list; the derive
 * counts it once.
 */
export function identityStillPending(
  key: EquityHistoryKey,
  byId: ReadonlyMap<string, EquityHistoryKey>,
): boolean {
  if (!isPerKeyDailiesEligibleKey(key)) return false;
  if (!ACCOUNT_IDENTITY_EXCHANGES.has(key.exchange.toLowerCase())) return false;
  if (key.account_share_kind === "composite_member") return false;
  if (knownVenueAccountId(key.venue_account_id)) return false;
  const holder = key.account_shared_with_api_key_id
    ? byId.get(key.account_shared_with_api_key_id)
    : undefined;
  return !(
    key.account_share_kind === "duplicate" &&
    holder !== undefined &&
    knownVenueAccountId(holder.venue_account_id)
  );
}

/** Review C2 WR-02: a key whose last sync failed (D-18's not-working statuses). */
export function failingToSync(key: EquityHistoryKey): boolean {
  return key.sync_status !== null && NOT_WORKING_SYNC_STATUSES.has(key.sync_status);
}

/**
 * Phase 167.1.2 plan 11. Ready iff the version-2 series is present and every
 * eligible key on okx/bybit/binance/deribit has a venue account id, is a
 * composite member, or is a duplicate whose holder in the key list carries the
 * shared id. The reason names the first failing condition, in that order. An
 * unknown account on a key that is failing to sync is `key_not_syncing` (review
 * C2 WR-02); on any other key it is `account_identity_pending`.
 *
 * A marked duplicate is counted once by the derive's account-group resolution
 * and never blocks here (Phase 183 D-01). A real double count, two COUNTED keys
 * on one account, reaches the reader only as the stored
 * `account_identity_collision` token (`untrustworthyRebuildReason`), because a
 * key list alone cannot prove it: the writer needs the returns intervals.
 *
 * ⚠️ Phase 183 coupling: "ready" relies on the writer counting each marked
 * pair once. Both runtimes assert the same table,
 * `analytics-service/tests/fixtures/shared_account_resolution.json`.
 */
export function equityHistoryReadiness(
  apiKeys: readonly EquityHistoryKey[],
  series: { curve: DailyPoint[]; returns: DailyPoint[] } | null,
  missingSeriesReason: MissingSeriesReason = "awaiting_derivation",
): { state: "ready" | "rebuilding"; reason: EquityHistoryRebuildReason | null } {
  const byId = new Map<string, EquityHistoryKey>();
  for (const key of apiKeys) byId.set(key.id, key);
  const pending = apiKeys.filter((key) => identityStillPending(key, byId));
  // Review C2 WR-02: the stamper runs only after a SUCCESSFUL poll, so a key
  // failing to sync (`error` / `sign_in_failed`; eligibility already excludes
  // `revoked`) is never stamped while it fails. The hold stays, because its
  // account really is unknown and the derive still counts it, but the reason
  // names the failing key rather than promising a sync that cannot stamp it.
  if (pending.some(failingToSync)) {
    return { state: "rebuilding", reason: "key_not_syncing" };
  }
  if (pending.length > 0) {
    return { state: "rebuilding", reason: "account_identity_pending" };
  }
  if (!series) return { state: "rebuilding", reason: missingSeriesReason };
  return { state: "ready", reason: null };
}
