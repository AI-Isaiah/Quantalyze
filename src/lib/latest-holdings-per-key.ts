/**
 * Phase 167.1.2 plan 15 (item 8, D-16): which `allocator_holdings` rows are a
 * key's CURRENT holdings.
 *
 * The rule, in the same words as plan 10's Python helper
 * (`_fetch_latest_holdings_per_eligible_key`): that key's rows at its own
 * latest asof; ordering is not trusted for correctness.
 *
 * Why per key and not allocator-wide: a read that takes the allocator's single
 * latest `asof` drops every position of a key that did not poll on that day,
 * so a quiet key would read as flat. Each key keeps its own latest poll
 * instead.
 *
 * Why the key set is not narrowed: every key the allocator owns counts,
 * departed ones included. Phase 167.1 routes a holding whose key is not
 * trusted, or is outside the eligible set, into a DISCLOSED part
 * (`untrusted`, `unknownStatus`, `excludedUntrusted`, `excludedUnknownStatus`
 * in `live-holdings-summary.ts`); dropping those keys here would move their
 * dollars out of the disclosures silently. Plan 10 counts eligible keys only
 * because it computes an equity total (D-07); the two share the grain rule,
 * not the key set.
 *
 * Before D-16 the Open Positions collapse kept the newest row per
 * venue:symbol:type across EVERY date, so a position a key closed before its
 * latest poll survived from its last row.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
// Review C4 SFH-C4-01: the D-09 account identity, read-only. The same rule
// decides which departed key's history counts, so Open Positions and the book
// agree on which keys read one exchange account.
import { accountIdentityTokens } from "@/lib/departed-history";

/**
 * Keep, for each `api_key_id`, only the rows whose `asof` equals that key's
 * maximum `asof`. One scan finds each key's maximum, a second keeps the rows
 * at it. Input order is preserved and never relied on: the maximum is
 * computed by comparison, so ascending, descending and shuffled input give
 * the same rows. Rows sharing a key's latest `asof` are all kept.
 */
export function latestHoldingsPerKey<
  T extends { api_key_id: string; asof: string },
>(rows: readonly T[]): T[] {
  const latestByKey = new Map<string, string>();
  for (const r of rows) {
    const current = latestByKey.get(r.api_key_id);
    if (current === undefined || r.asof > current) {
      latestByKey.set(r.api_key_id, r.asof);
    }
  }
  return rows.filter((r) => r.asof === latestByKey.get(r.api_key_id));
}

/**
 * The most rows one read may return before it counts as possibly truncated.
 * PostgREST's `max_rows` is 1000 on this project, and a read at that ceiling
 * returns a silent partial list with no error, which an unbounded scan of this
 * table would take for the whole book. Every read below also asks for at most
 * this many rows with an explicit `.limit`, so the check does not depend on
 * the server setting.
 */
export const HOLDINGS_ROW_CAP = 1000;

type ReadError = { message: string };

/**
 * Review C4 SFH-C4-02. The action a holdings poll records on success
 * (`_emit_audit` in `run_poll_allocator_positions_job`, job_worker.py), with
 * metadata `{ final_status, row_count, asof }`. It is the poll's own record of
 * what it read, and the one record a poll that read NOTHING leaves:
 * `persist_allocator_holdings` writes no row for an empty list. The daily
 * refresh reads the same event (`_POLL_COMPLETED_ACTION` /
 * `_polled_empty_since`, equity_reconstruction.py).
 */
export const POLL_COMPLETED_ACTION = "allocator.holdings.sync_completed";

/**
 * The key columns the account identity reads (`accountIdentityTokens`). Every
 * one is in `API_KEY_USER_COLUMNS`, so the user-scoped client may select it.
 * `venue_server` is identity too (Phase 225 CONN-03, CONTEXT Q6: one login on
 * two set servers is two accounts); the owner may read it since plan 13's
 * column GRANT. Dropping it from this list silently merges two servers.
 */
export const KEY_IDENTITY_COLUMNS =
  "id, exchange, venue_account_id, venue_server, account_share_kind, account_shared_with_api_key_id";

export type KeyIdentityRow = {
  id: string;
  exchange: string | null;
  venue_account_id: string | null;
  venue_server: string | null;
  account_share_kind: string | null;
  account_shared_with_api_key_id: string | null;
};

/** A holdings row names a key the owner's api_keys identity read does not carry. */
export class HoldingsIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HoldingsIdentityError";
  }
}

/**
 * Phase 170.4 plan 14 (D-11): the ONE mapping from a key to the exchange
 * account it reads (the D-09 identity, `accountIdentityTokens`). The per-key
 * reader groups by it, the dollar callers hand it to `oneKeyPerAccountDay`,
 * and the over-time series reader (`fetchHoldings`, portfolio-exposure.ts)
 * does the same, so "which keys share an account" has one mechanism.
 *
 * `keys` are the owner's `api_keys` rows read with `KEY_IDENTITY_COLUMNS`; the
 * five liveness and returns fields `accountIdentityTokens` also takes are not
 * identity and are null. `venue_server` IS identity: it is passed through.
 * A key in `keys` that the identity does not group is its own account
 * (`key:<id>`). A key absent from `keys` throws `HoldingsIdentityError` (Phase
 * 235 HOLD-01), because the identity read is incomplete and counting the key
 * alone would double-count its account.
 */
export function keyAccountOf(
  keys: readonly KeyIdentityRow[],
): (keyId: string) => string {
  const identity = accountIdentityTokens(
    keys.map((k) => ({
      id: k.id,
      exchange: typeof k.exchange === "string" ? k.exchange : "",
      venue_account_id: k.venue_account_id ?? null,
      venue_server: k.venue_server ?? null,
      account_share_kind: k.account_share_kind ?? null,
      account_shared_with_api_key_id: k.account_shared_with_api_key_id ?? null,
      disconnected_at: null,
      sync_status: null,
      history_inclusion: null,
      first_returns_day: null,
      last_returns_day: null,
    })),
  );
  return (keyId: string): string => {
    // Map MEMBERSHIP, never a null check: a key in `keys` the identity cannot
    // place has a null value and is legitimately its own account.
    if (!identity.has(keyId)) {
      throw new HoldingsIdentityError(
        `holdings row names key ${keyId}, which is absent from the owner's api_keys identity read`,
      );
    }
    return identity.get(keyId) ?? `key:${keyId}`;
  };
}

/**
 * Phase 235 HOLD-01: the strict lookup for the two dollar callers that read
 * `fetchLatestHoldingsPerKey`'s `accountByKey` (`derivePhase07Fields` in
 * queries.ts and the scenario commit route's audit recompute). A counted row
 * whose key the map does not carry throws `HoldingsIdentityError`, the same
 * error `keyAccountOf` throws, instead of counting the key as an account of
 * its own (which would double-count an account an incomplete read left out).
 */
export function strictAccountOf(
  accountByKey: Readonly<Record<string, string>>,
): (keyId: string) => string {
  return (keyId: string): string => {
    const account = accountByKey[keyId];
    if (account === undefined) {
      throw new HoldingsIdentityError(
        `counted holdings row names key ${keyId}, which accountByKey does not carry`,
      );
    }
    return account;
  };
}

/**
 * Review C4 round 2 WR-R2-03: a key whose returned rows were written, on
 * `asof`, by a poll that could not read its open positions.
 */
export type PartialRead = { api_key_id: string; asof: string };

/** A key's newest reading: the day, and whether it wrote rows on that day. */
type KeyReading = { day: string; hasRows: boolean };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day a clean poll read the key on, or null when `metadata` is not one.
 * Clean means `final_status` is exactly `complete`: a poll with warnings had a read
 * fail, so what it did not write proves nothing. An event without `asof`
 * predates the poll recording its day (C2 round 3, R3-WR-01), so nothing binds
 * it to a day and it is no evidence. `row_count` must be a whole number; it is
 * read only to reject a malformed event.
 */
export function cleanPollDay(metadata: unknown): string | null {
  if (metadata === null || typeof metadata !== "object") return null;
  const m = metadata as Record<string, unknown>;
  if (m.final_status !== "complete") return null;
  const rowCount = m.row_count;
  if (typeof rowCount !== "number" || !Number.isInteger(rowCount) || rowCount < 0) {
    return null;
  }
  const asof = m.asof;
  return typeof asof === "string" && ISO_DAY.test(asof) ? asof : null;
}

/**
 * Phase 167.1.2.1.2 D-02 (SC-2). The day a CLEAN poll read the key on AND read
 * nothing (`row_count` exactly 0), or null when `metadata` is not one. It is
 * `cleanPollDay` plus the empty count, so every guard there (an object, a clean
 * final status, a whole non-negative `row_count`, an ISO `asof`) holds here too.
 *
 * It mirrors the `empty_day` the SQL twin computes in `commit_scenario_batch`
 * (plan 05), so the dashboard fingerprint and the RPC hide the same key.
 *
 * `row_count` 0 means "this poll read nothing", not "the account holds no
 * money": `row_count` is `len(holdings)`, so a Bybit UTA parse-miss reads a funded
 * account as empty (the Known limit in the header of `fetchLatestHoldingsPerKey`).
 * The caller uses this for display only and deletes no row.
 */
export function cleanEmptyPollDay(metadata: unknown): string | null {
  const day = cleanPollDay(metadata);
  if (day === null) return null;
  return (metadata as Record<string, unknown>).row_count === 0 ? day : null;
}

/**
 * Review C4 round 2 WR-R2-03. The day a poll that could NOT read the key's open
 * positions stamped its rows with, or null when `metadata` is not such a poll.
 * On a ccxt venue `complete_with_warnings` has one cause: the derivative-side
 * read failed and only the spot rows were saved (`fetch_allocator_holdings`,
 * allocator_positions.py). An event without a recorded day binds to no rows.
 */
export function partialPollDay(metadata: unknown): string | null {
  if (metadata === null || typeof metadata !== "object") return null;
  const m = metadata as Record<string, unknown>;
  if (m.final_status !== "complete_with_warnings") return null;
  const asof = m.asof;
  return typeof asof === "string" && ISO_DAY.test(asof) ? asof : null;
}

/**
 * 164.6.6.2.1 CR-01 (D-02, D-08, D-17). The `allocator_equity_derived.kind` prefix of the
 * positions poll's record that a native-unit account's latest completed day was
 * UNPRICED (`native_unpriced:<api_key_id>`). Pinned equal to
 * `NATIVE_UNPRICED_KIND_PREFIX` in `analytics-service/services/allocator_positions.py`
 * by this module's test.
 *
 * WHY THIS TABLE AND NOT THE AUDIT LOG. The evidence must be something the owner cannot
 * write. When this record was designed, `audit_log` was not such a thing:
 * `public.log_audit_event` is SECURITY DEFINER, granted to `authenticated`, and recorded
 * ANY action, entity and metadata under the caller's own user id, so an owner could
 * forge a poll event for their own key. Since migration 20261014120100 (Phase 167.1.2.1
 * D-18) it refuses `allocator.holdings.sync_completed`, `sync_failed` and
 * `persist_failed` (and `allocator.equity.%`) to every caller but the service role, so
 * the poll events the display read trusts are service-written; `log_audit_event` still
 * records other actions for the caller. The marker stays in `allocator_equity_derived`
 * all the same: it has one write policy, `allocator_equity_derived_service_all`
 * (service role); the owner has SELECT only (`allocator_equity_derived_owner_select`).
 * The table-level INSERT/UPDATE grants to `authenticated` do not matter: row-level
 * security refuses every such write.
 */
export const NATIVE_UNPRICED_KIND_PREFIX = "native_unpriced:";

/**
 * The day the positions poll declared a native-unit account UNPRICED, from the payload
 * of its `native_unpriced:<key>` record, or null when `payload` is not one.
 *
 * A BTC account's holdings row is priced at the stored close of the latest completed
 * day. When that close is missing the poll writes NO row (`allocator_holdings.value_usd`
 * is NOT NULL, and a zero would state a value no close backs) and records this instead.
 * The key's earlier row, priced at an older close, would otherwise stay its latest and
 * keep counting in the Holdings tab and the AUM under a note that says the account is
 * left out. A record needs a recorded day, like `cleanPollDay`.
 */
export function nativeUnpricedDay(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.native_unpriced !== true) return null;
  const asof = p.asof;
  return typeof asof === "string" && ISO_DAY.test(asof) ? asof : null;
}

/**
 * The bounded read behind Open Positions. Three steps at the per-key grain
 * (D-16): read each key's latest `asof` first, then the rows at it:
 *
 * 1. the owner's keys with their account identity columns (allowed by
 *    SEC-005). This is the whole key set the old read covered: every
 *    `allocator_holdings` row names one of the owner's `api_keys` rows (the
 *    FK, which refuses a key delete while holdings exist, and the
 *    `enforce_allocator_holdings_owner_coherence` trigger), and a departed
 *    key is soft-disconnected, so its row stays;
 * 2. per key, that key's latest `asof` (`order(asof desc).limit(1)`) and its
 *    newest clean poll (below);
 * 3. per contributing key, that key's rows at that `asof`.
 *
 * Review C4 SFH-C4-01: between steps 2 and 3, keys that read ONE exchange
 * account (`accountIdentityTokens`, the D-09 identity: a shared non-blank
 * venue account id, or a duplicate / composite_member marker) are one reading
 * of that account. Only the keys whose reading is the account's newest, and
 * wrote rows on that day, contribute. Before this, after a key rotation the
 * old key's last poll still showed a position the account had closed since,
 * because the collapse is by venue:symbol:type and the live key no longer
 * held that symbol. A departed key's rows still stand when no key on its
 * account has read it since (the new key has not polled, or is failing and
 * its last reading is older), and a key whose account is unknown is its own
 * account. Dropping superseded rows moves no dollars out of a disclosure: the
 * newer reading is the account's current value.
 *
 * Steps 2 and 3 each run in parallel across keys. There is no date window: a key
 * that has not polled for a long time still shows its last poll, never flat.
 * Every read runs on the caller's user-scoped client under owner RLS and also
 * filters explicitly by `user_id` / `allocator_id`.
 *
 * Review C4 SFH-C4-02: a key that POLLED but read nothing is not "quiet". A
 * clean poll with zero rows writes no row, so its latest `asof` stayed on the
 * day before its last position closed and an expired Deribit option showed
 * forever. Step 2 therefore also reads the key's newest clean poll event
 * (`POLL_COMPLETED_ACTION`, `audit_log_owner_read`). When that poll read the
 * key on a day AFTER its latest rows, the rows are not what the key holds now,
 * and the key contributes nothing. That covers both ways it happens: the poll
 * read nothing (an emptied account, every option expired), or the poll wrote
 * rows the key no longer owns because another key's upsert took them (the
 * holdings unique index has no `api_key_id`, review C4 WR-02). A poll with
 * warnings, an event with no recorded day and a missing event are no evidence,
 * and the key keeps its latest rows. Known limit: this reads what the poll
 * read. A poll that read an account as empty when it was not (the Bybit UTA
 * parse the daily refresh cross-checks against the key's live equity read)
 * shows that key flat until its next poll; the refresh, whose $0 would be
 * permanent, keeps its stricter proof.
 *
 * Review C4 round 2 WR-R2-03: step 2 also reads the key's newest poll event
 * of ANY outcome. When that poll finished with warnings on the very day of the
 * rows this read returns, it is the poll that wrote them, and it could not read
 * the key's open positions; the key and that day are named in `partialReads`. This is
 * bound to the rows, not to the key's current `sync_status`: a failed poll
 * records `sync_failed` and writes nothing, so the rows and their poll's
 * record both stay, and so does the flag. It clears only when a later poll
 * writes the key's rows again. A key that contributes no rows is never named.
 *
 * Phase 170.4 plan 11 (D-10): this read keeps EVERY tied key on purpose, because
 * the Scenario fingerprint must hold the row set `commit_scenario_batch`'s
 * `contributing` CTE recomputes (every contributing key at the account's newest
 * day). It returns `accountByKey`, each contributing key's account token (the
 * identity it grouped by), so a caller that sums DOLLARS applies
 * `oneKeyPerAccountDay` (holdings-account-day.ts) with that same identity and
 * counts the account once per holding type (the winner is picked per
 * (account, holding_type), so a key listed here may end up holding no counted row).
 *
 * Phase 170.4 plan 12 (D-08, D-10, T-170.4-31): `opts.auditEvidence` (default true,
 * the dashboard's reading). The scenario commit PERSISTS the figure it sums
 * (`size_at_decision_usd`), so that caller passes `{ auditEvidence: false }`: neither
 * audit read is issued, so a clean empty poll cannot supersede a key's rows and no
 * partial-read day is named (`partialReads` is `[]`). This is a deliberate,
 * test-pinned choice and not a workaround: the persisted figure rests on rows and
 * markers only. Since migration 20261014120100 the poll events themselves are
 * service-written (see the note above `NATIVE_UNPRICED_KIND_PREFIX`), so the choice
 * is no longer forced by a forgeable poll event; it keeps the stored
 * figure independent of an inference from an event. What remains rests on
 * evidence the service writes: `allocator_holdings` rows and their `updated_at`,
 * the `allocator_equity_derived` native-unpriced markers (owner SELECT only) and the
 * `api_keys` identity columns (INSERT and UPDATE revoked from authenticated).
 * ACCEPTED DIFFERENCE, pinned by a test: on the dashboard a newer clean empty poll
 * ends a key's older rows, and so does the key's newest poll when it is a clean empty
 * one on the rows' own day (D-02, Phase 167.1.2.1.2); in the commit's mode neither
 * can, so the commit's figure can exceed the Holdings total until the key's next
 * written rows. The display may supersede; the persisted figure may not.
 * `markerReadError` carries the message of the first failed native-unpriced
 * record read (the key keeps its rows; the caller decides whether to say so).
 *
 * Never throws. Returns `{ data, error, partialReads, accountByKey, markerReadError }` so the caller's
 * `assertOk` treats it like any other Supabase result. Any step's error is returned as `error`. A
 * read that reaches `HOLDINGS_ROW_CAP` returns a named error instead of a
 * partial list. A key with no holdings contributes nothing.
 *
 * Why a cap and not the id keyset drain the per-key dailies read uses (review
 * C4 IN-04): each read here is ONE key on ONE day, and a thousand positions on
 * one key on one day is not an account this product serves, so a cap that
 * fails loud is enough. The cost is that such a key fails the whole My
 * Allocation read rather than only its holdings panel.
 */
export async function fetchLatestHoldingsPerKey(
  supabase: SupabaseClient<Database>,
  userId: string,
  columns: string,
  opts: { auditEvidence?: boolean } = {},
): Promise<{
  data: unknown[] | null;
  error: ReadError | null;
  partialReads: PartialRead[];
  /** Each contributing key's account token; `{}` on an error or an empty book. */
  accountByKey: Record<string, string>;
  /**
   * The message of the first failed `native_unpriced:<key>` record read, or null.
   * The read is not an error of this call (the key keeps its rows), so a caller
   * that persists a figure can say the figure was computed without that check.
   */
  markerReadError: string | null;
  /**
   * Phase 292 plan 05 (EXPO-01). The keys whose newest clean poll, at their
   * account's newest reading day, read exactly zero rows: the Exposure-by-key
   * table prints `$0` for them. DISPLAY ONLY. It reuses the evidence this read
   * already holds and adds no read. `[]` on an error, on an empty book and in
   * the scenario mode (`auditEvidence: false`), whose audit reads are stubbed.
   */
  emptyReadKeyIds: string[];
}> {
  const auditEvidence = opts.auditEvidence !== false;
  const keysRes = await supabase
    .from("api_keys")
    .select(KEY_IDENTITY_COLUMNS)
    .eq("user_id", userId)
    .limit(HOLDINGS_ROW_CAP);
  if (keysRes.error) return { data: null, error: keysRes.error, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] };
  const keys = (keysRes.data ?? []) as KeyIdentityRow[];
  if (keys.length >= HOLDINGS_ROW_CAP) {
    return {
      data: null,
      error: { message: "api_keys id read reached the row cap" },
      partialReads: [],
      accountByKey: {},
      markerReadError: null,
      emptyReadKeyIds: [],
    };
  }

  // Step 2: each key's newest reading, rows or a clean empty poll.
  const readings = await Promise.all(
    keys.map(
      async (
        key,
      ): Promise<{
        reading: KeyReading | null;
        partialDay: string | null;
        error: ReadError | null;
        markerError: string | null;
        /**
         * Phase 292 plan 05: true only when a CLEAN poll read exactly zero rows
         * (the same-day branch, or the later-clean-poll branch with
         * `row_count` 0). A native-unpriced marker and a later clean poll that
         * read rows are NOT an empty read.
         */
        emptyRead: boolean;
      }> => {
        const noAudit = Promise.resolve({ data: null, error: null });
        const [latestRes, pollRes, newestPollRes, unpricedRes] = await Promise.all([
          supabase
            .from("allocator_holdings")
            .select("asof")
            .eq("allocator_id", userId)
            .eq("api_key_id", key.id)
            .order("asof", { ascending: false })
            .limit(1),
          auditEvidence
            ? supabase
                .from("audit_log")
                .select("metadata")
                .eq("user_id", userId)
                .eq("action", POLL_COMPLETED_ACTION)
                .eq("entity_type", "api_key")
                .eq("entity_id", key.id)
                .eq("metadata->>final_status", "complete")
                .order("created_at", { ascending: false })
                .limit(1)
            : noAudit,
          // WR-R2-03: the newest poll of any outcome, to tell whether it
          // wrote the rows below with the positions unread.
          auditEvidence
            ? supabase
                .from("audit_log")
                .select("metadata")
                .eq("user_id", userId)
                .eq("action", POLL_COMPLETED_ACTION)
                .eq("entity_type", "api_key")
                .eq("entity_id", key.id)
                .order("created_at", { ascending: false })
                .limit(1)
            : noAudit,
          // CR-01: the poll's record that a native account was unpriced.
          supabase
            .from("allocator_equity_derived")
            .select("payload")
            .eq("allocator_id", userId)
            .eq("kind", `${NATIVE_UNPRICED_KIND_PREFIX}${key.id}`)
            .limit(1),
        ]);
        if (latestRes.error) return { reading: null, partialDay: null, error: latestRes.error, markerError: null, emptyRead: false };
        if (pollRes.error) return { reading: null, partialDay: null, error: pollRes.error, markerError: null, emptyRead: false };
        if (newestPollRes.error) {
          return {
            reading: null,
            partialDay: null,
            error: newestPollRes.error,
            markerError: null,
            emptyRead: false,
          };
        }
        const partialDay = partialPollDay(newestPollRes.data?.[0]?.metadata ?? null);
        const latestAsof = latestRes.data?.[0]?.asof ?? null;
        // CR-01: the poll's service-written record that it found this native
        // account unpriced on a day after the key's latest rows. Those rows are
        // priced at an older close than the poll just named, so the key
        // contributes nothing (the same reading as a clean empty poll, below).
        // A failed read of the record is NOT an error of this read: it is read from the
        // same table as the equity curve, whose outage the dashboard isolates (it
        // renders the history as rebuilding) and must not turn into a blank Holdings
        // tab. It is logged loudly and the key keeps its latest rows, exactly as
        // before this check existed.
        const markerError = unpricedRes.error ? unpricedRes.error.message : null;
        if (unpricedRes.error) {
          console.error(
            "[fetchLatestHoldingsPerKey] native-unpriced record read failed; the key's latest rows are kept as they were:",
            unpricedRes.error.message,
          );
        }
        const unpricedAsof = unpricedRes.error
          ? null
          : nativeUnpricedDay(unpricedRes.data?.[0]?.payload ?? null);
        if (unpricedAsof !== null && (latestAsof === null || unpricedAsof > latestAsof)) {
          return {
            reading: { day: unpricedAsof, hasRows: false },
            partialDay: null,
            error: null,
            markerError,
            emptyRead: false,
          };
        }
        const cleanPollAsof = cleanPollDay(pollRes.data?.[0]?.metadata ?? null);
        if (cleanPollAsof !== null && (latestAsof === null || cleanPollAsof > latestAsof)) {
          // SFH-C4-02: the key's newest clean poll read it after these rows.
          return {
            reading: { day: cleanPollAsof, hasRows: false },
            partialDay: null,
            error: null,
            markerError,
            // 292-05: empty only when that poll read exactly zero rows. A clean
            // poll that wrote rows the key no longer owns (WR-02) read some.
            emptyRead: cleanEmptyPollDay(pollRes.data?.[0]?.metadata ?? null) !== null,
          };
        }
        // D-02 (167.1.2.1.2): a position closed and polled empty on the rows' OWN
        // day. persist_allocator_holdings only upserts, so that day's earlier rows
        // are still there and the strict `>` above cannot see the poll. Two
        // conditions, both required: the key's newest poll of ANY outcome (the
        // read behind `partialDay`) is a clean poll that read zero rows, and it is
        // dated the rows' own day. The second stops a later poll that finished with
        // warnings and wrote spot rows from being hidden. The key keeps day
        // `latestAsof` (no rows), exactly as the SQL `key_day` does, so a sibling
        // key on the same account still counts at that day. Display only.
        if (
          latestAsof !== null &&
          cleanEmptyPollDay(newestPollRes.data?.[0]?.metadata ?? null) === latestAsof
        ) {
          return {
            reading: { day: latestAsof, hasRows: false },
            partialDay: null,
            error: null,
            markerError,
            emptyRead: true,
          };
        }
        return {
          reading: latestAsof ? { day: latestAsof, hasRows: true } : null,
          partialDay,
          error: null,
          markerError,
          emptyRead: false,
        };
      },
    ),
  );
  const failedReading = readings.find((r) => r.error !== null);
  if (failedReading) {
    return { data: null, error: failedReading.error, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] };
  }

  // SFH-C4-01: one exchange account, one reading. Keys that read the same
  // account (the D-09 identity) are grouped; only the keys holding the
  // group's newest reading day, with rows on it, contribute.
  const accountOf = keyAccountOf(keys);
  const newestByAccount = new Map<string, string>();
  keys.forEach((key, i) => {
    const reading = readings[i].reading;
    if (reading === null) return;
    const account = accountOf(key.id);
    const current = newestByAccount.get(account);
    if (current === undefined || reading.day > current) {
      newestByAccount.set(account, reading.day);
    }
  });
  const toRead: Array<{ keyId: string; asof: string }> = [];
  const partialReads: PartialRead[] = [];
  keys.forEach((key, i) => {
    const reading = readings[i].reading;
    if (
      reading !== null &&
      reading.hasRows &&
      reading.day === newestByAccount.get(accountOf(key.id))
    ) {
      toRead.push({ keyId: key.id, asof: reading.day });
      // WR-R2-03: the rows at this day were written by a poll that could
      // not read the key's open positions.
      if (readings[i].partialDay === reading.day) {
        partialReads.push({ api_key_id: key.id, asof: reading.day });
      }
    }
  });

  // Step 3: the contributing keys' rows at their reading day.
  const perKey = await Promise.all(
    toRead.map(
      async ({ keyId, asof }): Promise<{ rows: unknown[]; error: ReadError | null }> => {
        const rowsRes = await supabase
          .from("allocator_holdings")
          .select(columns)
          .eq("allocator_id", userId)
          .eq("api_key_id", keyId)
          .eq("asof", asof)
          .limit(HOLDINGS_ROW_CAP);
        if (rowsRes.error) return { rows: [], error: rowsRes.error };
        const rows = (rowsRes.data ?? []) as unknown[];
        if (rows.length >= HOLDINGS_ROW_CAP) {
          return {
            rows: [],
            error: {
              message: "allocator_holdings per-key read reached the row cap",
            },
          };
        }
        return { rows, error: null };
      },
    ),
  );

  const failed = perKey.find((k) => k.error !== null);
  if (failed) {
    return { data: null, error: failed.error, partialReads: [], accountByKey: {}, markerReadError: null, emptyReadKeyIds: [] };
  }
  const accountByKey: Record<string, string> = {};
  for (const { keyId } of toRead) accountByKey[keyId] = accountOf(keyId);
  const markerReadError = readings.find((r) => r.markerError !== null)?.markerError ?? null;
  // 292-05: an empty read counts only at its account's newest reading day. A
  // key whose empty poll an account sibling's newer reading has superseded is
  // not read empty any more.
  const emptyReadKeyIds = keys
    .filter((key, i) => {
      const reading = readings[i].reading;
      return (
        readings[i].emptyRead &&
        reading !== null &&
        reading.day === newestByAccount.get(accountOf(key.id))
      );
    })
    .map((key) => key.id);
  return {
    data: perKey.flatMap((k) => k.rows),
    error: null,
    partialReads,
    accountByKey,
    markerReadError,
    emptyReadKeyIds,
  };
}
