"use client";

/**
 * Allocator-facing exchange connection manager.
 *
 * Lists the allocator's connected read-only exchange API keys, shows sync
 * status via AllocatorSyncStatus (7-state pill + helper line), and lets
 * them add new ones. Wires:
 *
 *   - Real "Sync now" button that POSTs to /api/allocator/holdings/sync
 *     (INGEST-06 / D-10) with optimistic sync_status='syncing' and
 *     graceful 4xx / 5xx / network-error surfacing via the row-scoped
 *     aria-live helper line.
 *   - AWAITED first-run sync inside handleAddKey (INGEST-07 / D-09 / f4):
 *     once the server-written row is read back (160-03), the client awaits the POST so
 *     a 403/500 surfaces in the row's helper line — NOT a silent stuck
 *     "Syncing…" pill. On failure, pill reverts to 'idle' and
 *     helper_override is set to "Sync request failed — click Sync now
 *     to retry".
 *   - f8: on 200 already_inflight responses, next_attempt_at is captured
 *     into row state and surfaces via AllocatorSyncStatus's Queued helper
 *     when the cooldown is ≥30s out. This covers the per-exchange
 *     circuit-breaker contagion from strategy-side 429s.
 *   - 5s router.refresh() polling loop (D-11) active only while any row
 *     is syncing; cleared on unmount.
 *   - Landmine 8: useEffect(() => setKeys(...), [initialKeys]) MERGE
 *     effect syncs server-refreshed rows into local state while preserving
 *     client-only fields (queued_next_attempt_at, helper_override).
 */

import {
  useState,
  useTransition,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ApiKeyForm } from "@/components/strategy/ApiKeyForm";
import { UpdateMt5SecretDialog } from "@/components/strategy/UpdateMt5SecretDialog";
import { createClient } from "@/lib/supabase/client";
import { API_KEY_USER_COLUMNS, EXCHANGES } from "@/lib/constants";
import { computeRetryAtSeconds } from "@/lib/allocator-cooldowns";
import { accountShareNote, isWorkingHolder } from "@/lib/account-share-note";
import {
  accountIdentityTokens,
  departedAnchorOf,
  departedHistoryCard,
  isDepartedKey,
  isLiveKey,
  type DepartedAnchor,
  type DepartedHistoryKey,
} from "@/lib/departed-history";
// Phase 169 review round 1 IN-04: the balance is an amount, so it renders
// through the ONE money module in whole dollars (DESIGN.md Currency row).
import { formatEur, formatUsd } from "@/lib/dollar-validation";
import { FX_MAX_CARRY_DAYS } from "@/lib/native-price-inputs";
import { readKeyTerminals, type KeyTerminal } from "@/lib/aum-breakdown";
import { equityHistoryReadiness } from "@/lib/equity-history-readiness";
import { captureToSentry } from "@/lib/sentry-capture";
import { formatDay } from "@/lib/utils";
import { venueLabel } from "@/lib/display-labels";
import type { Role } from "@/lib/types";
import type { KeyFeed } from "@/lib/key-feeds";
import {
  FEEDS_UNCHECKED_COPY,
  FEEDS_UNREADABLE_NAME,
  deleteFeedsNote,
  parseKeyFeed,
  readJson,
  readKeyFeedsForConfirm,
  type DeleteFeedsState,
} from "@/components/exchanges/key-feeds-confirm";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
import {
  formatCloseDay,
  nativeAmount,
  parseReturnsUnit,
} from "@/lib/factsheet/returns-unit";
import { KEY_STORAGE_LINK, KEY_STORAGE_SENTENCE } from "@/lib/status-surface-copy";
import { AllocatorSyncStatus } from "./AllocatorSyncStatus";
import { buildEnvelope, type ErrorEnvelope } from "@/lib/envelope";
import { parseAccountHolder } from "@/lib/own-account-holder";
import { recogniseValidateAndEncryptCode } from "@/lib/wizardErrors";
import { newCorrelationId } from "@/lib/correlation-id-client";

/** Sentinel: the validate-and-encrypt body was not JSON (distinct from JSON `null`). */
const PARSE_FAILED = Symbol("parse-failed");

interface ExchangeConnection {
  id: string;
  exchange: string;
  label: string;
  is_active: boolean;
  // Nullable to match the DB column (api_keys.sync_status is nullable —
  // rows freshly inserted before the first sync tick have null).
  sync_status: string | null;
  last_sync_at: string | null;
  account_balance_usdt: number | null;
  created_at: string;
  // Landmine 3: sync_error surfaces under the pill in the aria-live helper
  // line for `error` / `complete_with_warnings` states.
  sync_error: string | null;
  // ISSUE-006 / migration 068: last_429_at is stamped by the Python worker
  // on ccxt 429s. Used to compute the `rate_limited` pill's retry-in-Ns
  // countdown via EXCHANGE_COOLDOWN_SECONDS (client-side mirror of the
  // Python EXCHANGE_COOLDOWNS map in job_worker.py).
  last_429_at: string | null;
  // Migration 075: soft-disconnect timestamp. NULL = connected (renders in
  // the main list with Sync now + Disconnect). Non-null = disconnected
  // (renders in the "Disconnected keys" section with a Reconnect button;
  // workers skip the key on the next cron tick).
  disconnected_at: string | null;
  // Migration 20260920120000 (Phase 164.5.3 / MT5CREDS), exposing the
  // column added by migration 20260812083206 (Phase 154/WIZCONT-02). The
  // non-secret MT5 account identity the credential in this row was
  // connected with; NULL for every ccxt venue. Rendered in both the active
  // and disconnected sections for exchange === "mt5" only.
  venue_account_id: string | null;
  // Migration 20261125132334 (Phase 225 plan 13, CONN-03). The broker server the
  // key reads: identity input for accountIdentityTokens (one login on two set
  // servers is two accounts). Never rendered.
  venue_server: string | null;
  // Migration 20260925120000 (Phase 167.1.2 D-11 / D-05). The duplicate
  // marker the daily poll's identity stamper writes, read by accountShareNote
  // for the note on an active row, and the owner's departed-history choice.
  account_shared_with_api_key_id: string | null;
  account_share_kind: string | null;
  history_inclusion: string | null;
  // Migration 20261010120000 (Phase 164.6.6.2.1, D-07 / D-17). The account's
  // native unit code (NULL = USD family), its balance in that unit, and the
  // stored UTC day of the daily close `account_balance_usdt` was priced at.
  // PostgREST may deliver the numeric as a string; normalizeInitialKey coerces.
  account_currency: string | null;
  account_balance_native: number | null;
  account_balance_usdt_close_date: string | null;
  // f8 (client-only — NOT persisted to DB): captured from the sync route's
  // `already_inflight` response. When syncing AND ≥30s out, the pill renders
  // the Queued helper via AllocatorSyncStatus.
  queued_next_attempt_at: string | null;
  // f4 (client-only — NOT persisted to DB): explicit helper-line override.
  // Populated on handleAddKey / handleSync failure paths. Passed through to
  // AllocatorSyncStatus.helperOverride so it takes precedence over computed
  // helper text.
  helper_override: string | null;
  // NEW-C29-02 (client-only — NOT persisted to DB): true for rows optimistically
  // inserted before the DB replica confirms them. The merge effect retains rows
  // with this flag until their id appears in the server snapshot, preventing
  // a router.refresh() that resolves before replica propagation from dropping
  // the row from local state.
  pending_insert?: boolean;
  // Phase 164.9.1 round-2 review (R2-3), client-only: true only while
  // handleReconnect is running for this row. Set in its optimistic update and
  // cleared in its `finally`, so it records a reconnect this tab started rather
  // than guessing one from `syncing` + a null disconnected_at, a guess that also
  // matched a row disconnected from elsewhere and held it active for good.
  reconnect_in_flight?: boolean;
}

/**
 * `initialKeys` may arrive from the server-side `getUserApiKeys` query
 * which (pre Plan 01) projects columns without sync_error. Accept a wider
 * input shape and default missing client-only fields in the merge effect.
 */
type InitialKey = Omit<
  ExchangeConnection,
  | "sync_error"
  | "last_429_at"
  | "disconnected_at"
  | "venue_account_id"
  | "venue_server"
  | "account_shared_with_api_key_id"
  | "account_share_kind"
  | "history_inclusion"
  | "account_currency"
  | "account_balance_native"
  | "account_balance_usdt_close_date"
  | "queued_next_attempt_at"
  | "helper_override"
> & {
  sync_error?: string | null;
  last_429_at?: string | null;
  disconnected_at?: string | null;
  venue_account_id?: string | null;
  venue_server?: string | null;
  account_shared_with_api_key_id?: string | null;
  account_share_kind?: string | null;
  history_inclusion?: string | null;
  account_currency?: string | null;
  // `string` covers PostgREST's numeric-as-string; see numericOrNull.
  account_balance_native?: number | string | null;
  account_balance_usdt_close_date?: string | null;
};

interface Props {
  initialKeys: InitialKey[];
  // DOGFOOD-2: true when the allocator has at least one row in
  // allocator_holdings. The connected-case affirmative subtitle must not
  // assert an active allocation that holdings can't back — the per-key
  // account_balance_usdt is real and still renders, but the subtitle is gated
  // on holdings presence. This is a page-load-time signal (server-derived in
  // profile/page.tsx); it does not need to live-update with the 5s sync poll —
  // router.refresh() re-reads it.
  //
  // DOGFOOD-2 fail-loud (Phase 110.1 FIX 2): tri-state. `true` = holdings
  // present; `false` = confirmed zero holdings; `null` = the head-count
  // FAILED (transient RLS/network). On `null` the subtitle must NOT assert
  // "no open positions yet" — that affirmative-negative would falsely claim a
  // flat book when the count simply errored. Show a neutral "connected"
  // subtitle instead (mirror of the H-0499 no-affirmative-on-error rule).
  hasHoldings: boolean | null;
  // Phase 200 D-06: the profile's role. Omitted means an allocator, which is
  // what this manager was before it became the one key manager for every role.
  role?: Role;
}

/** The venues the connect form offers, as one phrase ("A, B, or C"). */
const VENUES_TO_CONNECT = new Intl.ListFormat("en", { type: "disjunction" }).format(EXCHANGES);

// Exchange tag: 3-letter code, tier-colored. No emoji in the UI per
// DESIGN.md. Colors pull from the app's accent + neutral palette.
const EXCHANGE_TAGS: Record<
  string,
  { label: string; bg: string; fg: string }
> = {
  binance: { label: "BNB", bg: "#FEF3C7", fg: "#92400E" },
  okx: { label: "OKX", bg: "#1F2937", fg: "#F9FAFB" },
  bybit: { label: "BYB", bg: "#FFE4D6", fg: "#9A3412" }, // orange-800: 6.03:1 on its bg (orange-700 was 4.27:1, an axe color-contrast fail found by 289-07)
  kraken: { label: "KRK", bg: "#EDE9FE", fg: "#5B21B6" },
  deribit: { label: "DRB", bg: "#DBEAFE", fg: "#1E3A8A" },
  coinbase: { label: "CBS", bg: "#DBEAFE", fg: "#1D4ED8" },
  // SFOX-09: sfox has no bright brand colour — a neutral slate pairing
  // (slate-100 bg / near-black navy fg, well past WCAG AA at ~17:1), distinct
  // from every entry above. Ships UNCONDITIONALLY, independent of the SFOX-08
  // offer flag: a founder-connected sfox key must render before the flag flips.
  sfox: { label: "SFOX", bg: "#F1F5F9", fg: "#0F172A" },
  // 138-03 (MT5UI-02): mt5 has no bright brand colour — REUSE the sfox neutral
  // slate pairing verbatim (slate-100 bg / near-black navy fg, well past WCAG AA;
  // NO new hex this phase per UI-SPEC constraint 3). Same SFOX-09 rationale:
  // ships UNCONDITIONALLY, independent of the go-live offer flag, so a
  // founder-connected mt5 key renders the real mono tag before the flag flips.
  // This is a provenance surface (the user's OWN key), not an offer surface.
  mt5: { label: "MT5", bg: "#F1F5F9", fg: "#0F172A" },
};

function formatRelative(iso: string | null): string {
  if (!iso) return "Never synced";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "Never synced";
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Phase 169.3 review round 1 WR-02 / SFH-04, founder D-74 — which active row
 * carries an exchange account's balance. The balance is the ACCOUNT's, so it
 * renders on exactly one row per account.
 *
 * An account is the 167.1.2 D-16(a) / D-09 identity: `identity` is the
 * component's own `accountIdentityTokens` map (a shared non-blank
 * (exchange, venue account id), or a `duplicate` / `composite_member`
 * marker, unioned), the grouping Open Positions uses. A key whose account is
 * unknown is its own account. D-74 (2026-09-30) supersedes plan 03's "a live
 * composite_member key keeps its balance": a composite_member pair and two
 * unmarked keys on one venue account id now carry one balance too.
 *
 * One rule picks the row that reads the account now, among the group's live
 * keys (`isLiveKey`, the departed predicate the count uses): a WORKING key
 * (`isWorkingHolder`, the D-18 rule the share note uses) before a
 * live-but-failing one, then a key holding a balance before one with none yet
 * (review round 2 WR-02: a freshly connected key has no balance until its
 * first sync, and must not hide its twin's), then an unmarked key (a holder)
 * before a marked one, then the lowest id. Working is the proxy for the
 * freshest read: nothing on the row dates the stored balance (`last_sync_at`
 * is the trades cursor), so a failing key's stale number never beats a
 * working key. A group with no live key has no bearer, so none of its rows
 * shows a balance.
 *
 * Phase 289 (WR-02): when the stored AUM terminals are known, a key HOLDING a terminal
 * ranks before every other key of its group, so the row that prints a balance is the
 * row whose terminal the compose counts (S2 prints that same figure). With no terminals
 * the order above is unchanged.
 *
 * Returns the bearer per group; `groupOf` maps a key to its group.
 */
function balanceBearers(
  activeKeys: readonly ExchangeConnection[],
  identity: ReadonlyMap<string, string | null>,
  terminalById: ReadonlyMap<string, unknown>,
): {
  groupOf: (key: ExchangeConnection) => string;
  bearerByGroup: Map<string, ExchangeConnection>;
} {
  const groupOf = (k: ExchangeConnection): string =>
    identity.get(k.id) ?? `key:${k.id}`;
  const isMarked = (k: ExchangeConnection): boolean =>
    (k.account_share_kind === "duplicate" ||
      k.account_share_kind === "composite_member") &&
    k.account_shared_with_api_key_id !== null &&
    k.account_shared_with_api_key_id !== k.id;
  // UI-SPEC E: a native key with a native balance HAS a balance even while its
  // USD value is null (an unpriced day). Ranking it as "none" would move the
  // balance to a sibling row for a day and back, and a BTC figure on one row
  // beside a dollar figure on another is the misreading this rule prevents.
  function hasBalance(k: ExchangeConnection): boolean {
    return (
      k.account_balance_usdt != null ||
      (parseReturnsUnit(k.account_currency) !== null &&
        k.account_balance_native !== null)
    );
  }
  const rank = (k: ExchangeConnection): [number, number, number, number, string] => [
    terminalById.has(k.id) ? 0 : 1,
    isWorkingHolder(k) ? 0 : 1,
    hasBalance(k) ? 0 : 1,
    isMarked(k) ? 1 : 0,
    k.id,
  ];
  const before = (a: ExchangeConnection, b: ExchangeConnection): boolean => {
    const [ra, rb] = [rank(a), rank(b)];
    if (ra[0] !== rb[0]) return ra[0] < rb[0];
    if (ra[1] !== rb[1]) return ra[1] < rb[1];
    if (ra[2] !== rb[2]) return ra[2] < rb[2];
    if (ra[3] !== rb[3]) return ra[3] < rb[3];
    return ra[4] < rb[4];
  };
  const bearerByGroup = new Map<string, ExchangeConnection>();
  for (const k of activeKeys) {
    if (!isLiveKey(k)) continue;
    const group = groupOf(k);
    const current = bearerByGroup.get(group);
    if (current === undefined || before(k, current)) bearerByGroup.set(group, k);
  }
  return { groupOf, bearerByGroup };
}

/**
 * UI-SPEC E: the balance segment of a key line (D-07, D-17, D-21).
 *
 * A USD-family key keeps today's exact text node, no wrapper and no title. A
 * native key (a well-formed `account_currency`) leads with its native balance,
 * the truth (D-01, D-03), in its own `<span>` so the `title` attaches to the
 * balance alone. The USD value follows behind `≈` only when both it and the
 * STORED close date it was priced at are present; the date is that stored day,
 * never one computed from the viewer's clock, and without it the card renders
 * the unpriced form rather than guess one. No balance read at all is `—`.
 *
 * Phase 291 FXCONVERT plan 09 (FX-02, UI-SPEC §S9): a EUR key is priced at an
 * ECB fixing, never a BTC close. Its stored date is the fixing's own day, and
 * its amount reads in whole euros.
 */
function balanceSegment(
  key: ExchangeConnection,
  terminal?: KeyTerminal,
  offBook = false,
): ReactNode {
  // Phase 289 plan 13 (q4-dash, founder 2026-12-21): a live key the trusted stored book does
  // not hold a terminal for reads `Balance —`, never an api_keys figure the book does not
  // hold (an MT5 USD key outside the book showed one that disagreed with it, FIND-01).
  if (offBook && terminal === undefined) return " · Balance —";
  const unit = parseReturnsUnit(key.account_currency);
  // The worker writes `account_balance_native` ONLY for a native account (a
  // USD-family account stores its code alone and keeps `account_balance_usdt`),
  // and nulls `account_balance_usdt` in the same statement. So "a well-formed
  // code AND a native balance" is the native key, and a code with no native
  // balance (USD, or a native key before its first balance) falls through to
  // today's expression, which reads `—` while `account_balance_usdt` is null.
  if (unit === null || key.account_balance_native === null) {
    // Phase 289 plan 11 (BAUM-04; 288 S9): a USD-family key that holds a terminal
    // in the stored curve prints that terminal, the same figure S2 prints as its
    // Capital, so the list balance cannot disagree with the key's contribution.
    // The day is the reading's own day; a terminal with none prints no as-of half.
    if (terminal !== undefined) {
      return ` · Balance ${formatUsd(terminal.levelUsd)}${
        terminal.readingDay === null ? "" : ` · as of ${formatDay(terminal.readingDay)}`
      }`;
    }
    return ` · Balance ${formatUsd(key.account_balance_usdt)}`;
  }
  const native = nativeAmount(key.account_balance_native, unit);
  const closeDate = key.account_balance_usdt_close_date;
  const priced =
    key.account_balance_usdt !== null &&
    closeDate !== null &&
    formatCloseDay(closeDate) !== "—";
  if (unit === "EUR") {
    const euros = formatEur(key.account_balance_native);
    if (!priced) {
      return (
        <span
          title={`No USD value yet: no ECB fixing from that day or the ${FX_MAX_CARRY_DAYS} days before it is stored.`}
        >
          {` · Balance ${euros}`}
        </span>
      );
    }
    return (
      <span style={{ color: "#d4d4d4" /* PLANTED FAULT, never merge */ }} title={`Converted from EUR at the ECB fixing of ${formatCloseDay(closeDate)}.`}>
        {` · Balance ${euros} · ≈ ${formatUsd(key.account_balance_usdt)} at the ECB fixing of ${formatCloseDay(closeDate)}`}
      </span>
    );
  }
  if (!priced) {
    return (
      <span title="No USD value yet: the latest daily BTC close is not stored.">
        {` · Balance ${native}`}
      </span>
    );
  }
  return (
    <span
      title={`Converted from ${unit} at the stored daily BTC close for ${formatCloseDay(closeDate)}.`}
    >
      {` · Balance ${native} · ≈ ${formatUsd(key.account_balance_usdt)} at ${formatCloseDay(closeDate)} close`}
    </span>
  );
}

/**
 * Phase 289 plan 11 (BAUM-05; 288 S9): the sentence that names the basis a key is
 * counted in AUM on, under the key's venue line. It prints only on a row that shows
 * the key's balance and holds a terminal. The basis is the terminal's stored token:
 * `account_equity` reads muted, `wallet_only` reads amber and names its day. A basis
 * that is not recorded (null: a payload written before the token, an OKX read under an
 * option-value refusal, a native key re-anchored by the compose) prints NOTHING, never
 * the account-equity sentence (orchestrator amendment 2026-12-20, SF-02).
 */
function aumBasisLine(terminal: KeyTerminal): ReactNode {
  if (terminal.basis === "account_equity") {
    return (
      <p data-testid="key-aum-basis" className="text-xs text-text-secondary mt-0.5">
        Counted in AUM as account equity: balance plus open profit and loss.
      </p>
    );
  }
  if (terminal.basis === "wallet_only" && terminal.readingDay !== null) {
    return (
      <p data-testid="key-aum-basis" className="text-xs text-warning mt-0.5">
        {`Counted in AUM as wallet balance only: open profit and loss could not be read on ${formatDay(terminal.readingDay)}.`}
      </p>
    );
  }
  return null;
}

/**
 * Phase 289 plan 11 (T-289-22): the owner's own stored curve row, three JSON paths
 * only, so the curve body never reaches the browser. Owner RLS (allocator_id =
 * auth.uid()) scopes it to the caller, as the key_inputs read in the component relies
 * on. A module-level function, so the unbounded-select census keys of the component's
 * own read do not move. Throws on an error; the caller degrades to the shipped segment.
 */
async function readOwnKeyTerminals(
  client: ReturnType<typeof createClient>,
): Promise<unknown> {
  const { data, error } = await client
    .from("allocator_equity_derived")
    .select(
      "version:payload->version, is_trustworthy:payload->is_trustworthy, key_terminals:payload->key_terminals",
    )
    .eq("kind", "equity_curve")
    .maybeSingle();
  if (error) throw error;
  return data;
}

const SYNC_FAILED_HELPER =
  "Sync request failed — click Sync now to retry";

// Phase 164.9.1 round-1 review (silent-failure-hunter HIGH-1). The sync route
// answers 409 when the key is disconnected (the RPC's P0001
// api_key_disconnected). Retrying cannot succeed, so SYNC_FAILED_HELPER's
// "click Sync now to retry" would loop the user forever. The route's own
// sentence is shown when it sent one; this is the fallback with the same
// meaning.
const SYNC_DISCONNECTED_HELPER =
  "This API key is disconnected. Reconnect it before syncing holdings.";

// Phase 167.1.2 plan 04 (RESEARCH Pitfall 5). Once ccxt keys carry an account
// id, a Reconnect into an exchange account another live key of this owner
// already reads is refused by the database with SQLSTATE 23505: either plan
// 03's named pre-check (KEY_VENUE_ALREADY_CONNECTED) or, when a connect races
// it, the unique index api_keys_user_exchange_venue_account_uniq itself. Both
// carry the same code, so ONE mapping by code covers both, and the message is
// never parsed. Venue-neutral, and it never echoes the account id.
const RECONNECT_ACCOUNT_ALREADY_CONNECTED =
  "This exchange account is already connected through another of your keys. Disconnect that key first, then reconnect this one.";
const RECONNECT_FAILED_HELPER = "Reconnect failed — try again";

// Phase 167.1.2 plan 09 (D-05, D-09): the departed-account overview. Each
// departed key (disconnected, or revoked / inactive and never disconnected)
// says whether its history counts in the book, until which UTC day and why,
// from the same inputs the derive job reads (src/lib/departed-history.ts).
const HISTORY_LOADING = "Checking this key's history…";
const HISTORY_LOAD_FAILED =
  "Could not check this key's history. Refresh the page to try again.";
const HISTORY_RECOMPUTE_NOTICE =
  "Your equity history is recomputed with this change within a few minutes.";
const HISTORY_RECOMPOSE_FALLBACK =
  "Your history is being recomputed right now. Try again in a few minutes.";
// The first sentence stands alone for a manager, who is not offered Disconnect
// (an allocator-book concept), so "Disconnect instead" would point at nothing.
const DELETE_REMOVES_HISTORY_HEAD = "Deleting also removes this account's history.";
const DELETE_REMOVES_HISTORY = `${DELETE_REMOVES_HISTORY_HEAD} Disconnect instead to keep it.`;

// Phase 200 D-01 (ROUTE-09, T-200-15): what a key card and its Disconnect /
// Delete confirm say about the strategies the key feeds. The strings are the
// ones `ApiKeyManager` (plan 01) renders on the edit page. A read that FAILED
// is never "feeds nothing": a person deciding whether to remove a key is never
// told it is unused when the app simply could not look. D-02: no allocator-book
// usage is added here.
const FEEDS_NONE_COPY = "Feeds no strategy.";
// delete_allocator_api_key refuses (23503, the allocator_holdings FK) a delete that
// does not cascade holdings. A manager never cascades: the cascade also deletes the
// derived allocator history (equity curve, key inputs) the manager role cannot see.
const MANAGER_KEY_HAS_HOLDINGS_ERROR =
  "This key still has allocator holdings tied to it, so it cannot be deleted from a manager account.";
// An owner's Delete key that sent no cascade and was refused by the same FK: holdings
// appeared after the confirm read its count (the box that deletes them is offered once
// the count is read again).
const OWNER_KEY_HAS_HOLDINGS_ERROR =
  "This key still has allocator holdings tied to it. Tick the box to delete them too, or Disconnect to keep them.";
const CASCADE_REMOVES_DERIVED_HISTORY =
  "If this is your last key, your allocator equity history built from it (the equity curve and its inputs) is deleted too.";
const HOLDINGS_UNCHECKED_COPY = "Could not check this key's holdings.";

type FeedsState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ok"; feeds: Record<string, KeyFeed[]> };

/**
 * One read of `GET /api/keys/feeds`, which answers every key the caller owns
 * in one call (a per-key read would spend the route's per-minute limiter on a
 * long list). Never throws: any failure answers "failed" and logs the reason
 * only, no key id and no strategy id.
 */
async function readKeyFeeds(): Promise<FeedsState> {
  const answer = await readJson("/api/keys/feeds");
  let failure: string;
  if ("failure" in answer) {
    failure = `the feeds read ${answer.failure}`;
  } else {
    const raw =
      answer.body !== null && typeof answer.body === "object"
        ? (answer.body as { feeds?: unknown }).feeds
        : undefined;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      failure = "the feeds answer carried no feeds map";
    } else {
      const feeds: Record<string, KeyFeed[]> = {};
      let malformed = false;
      for (const [keyId, list] of Object.entries(raw as Record<string, unknown>)) {
        const parsed = Array.isArray(list) ? list.map(parseKeyFeed) : null;
        if (parsed === null || parsed.includes(null)) {
          malformed = true;
          break;
        }
        feeds[keyId] = parsed as KeyFeed[];
      }
      if (!malformed) return { status: "ok", feeds };
      failure = "the feeds answer carried a malformed entry";
    }
  }
  console.error("[AllocatorExchangeManager] the key feeds read failed; the cards say they could not check:", failure);
  return { status: "failed" };
}

/**
 * Where a fed strategy's link goes. A manager (or both) edits it; an allocator
 * has no edit route (it is manager-guarded), and the factsheet serves its owner
 * at any status. A strategy with no id (a composite row the route redacted)
 * has no link.
 */
function feedHref(role: Role, feed: KeyFeed): string | null {
  if (feed.strategy_id === null) return null;
  return role === "allocator"
    ? buildFactsheetHref(feed.strategy_id, { key: "allocations" })
    : `/strategies/${feed.strategy_id}/edit`;
}

/** The feeds line under a key card. Renders nothing while the read is open. */
function KeyFeedsLine({
  keyId,
  state,
  role,
  onRetry,
}: {
  keyId: string;
  state: FeedsState;
  role: Role;
  onRetry: () => void;
}) {
  if (state.status === "loading") return null;
  // A key id missing from an OK map is "could not check", never "feeds nothing":
  // the route answers every owned key, so a miss means the answer is not about it.
  const feeds = state.status === "ok" ? state.feeds[keyId] : undefined;
  const testId = `allocator-key-feeds-${keyId}`;
  if (!feeds) {
    return (
      <p data-testid={testId} className="mt-0.5 text-xs text-warning">
        {FEEDS_UNCHECKED_COPY}{" "}
        <button type="button" onClick={onRetry} className="underline underline-offset-4">
          Retry
        </button>
      </p>
    );
  }
  if (feeds.length === 0) {
    return (
      <p data-testid={testId} className="mt-0.5 text-xs text-text-muted">
        {FEEDS_NONE_COPY}
      </p>
    );
  }
  return (
    <p data-testid={testId} className="mt-0.5 text-xs text-text-muted">
      Feeds:{" "}
      {feeds.map((feed, i) => {
        const href = feedHref(role, feed);
        return (
          <span key={`${feed.kind}-${feed.strategy_id ?? "unreadable"}-${i}`}>
            {i > 0 && ", "}
            {href === null ? (
              FEEDS_UNREADABLE_NAME
            ) : (
              <Link href={href} className="text-accent underline underline-offset-4">
                {feed.name ?? "Unnamed strategy"}
              </Link>
            )}
          </span>
        );
      })}
    </p>
  );
}

/**
 * set_departed_key_history_inclusion's refusals, mapped BY SQLSTATE and never by
 * message (migration 20260925120000, PR B review fix): 55000 KEY_NOT_DEPARTED
 * (the key is working again), 55006 HISTORY_RECOMPOSE_IN_PROGRESS (nothing was
 * written; its DETAIL says how long the recompose has run and its HINT when a
 * worker reclaims it — shown as given, never parsed), 42501 (signed out or not
 * the owner). 22023 HISTORY_INCLUSION_INVALID is a client bug and takes the
 * generic line.
 */
function historyInclusionErrorMessage(error: {
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}): string {
  switch (error.code) {
    case "55000":
      return "This key is connected again, so its history always counts. Refresh the page.";
    case "55006":
      return error.details && error.hint
        ? `${error.details} ${error.hint}`
        : HISTORY_RECOMPOSE_FALLBACK;
    case "42501":
      return "Could not change this key's history: you are signed out or this key is not yours.";
    default:
      return "Could not change this key's history. Please try again.";
  }
}

function disconnectedRefusalMessage(body: unknown): string {
  const error =
    body !== null && typeof body === "object"
      ? (body as { error?: unknown }).error
      : undefined;
  return typeof error === "string" && error.length > 0
    ? error
    : SYNC_DISCONNECTED_HELPER;
}

// Phase 164.9.1 round-1 review (silent-failure-hunter LOW-1). An
// `already_inflight` answer leaves api_keys.sync_status as it was (migration
// 067's shape: the RPC reports the queued job, it does not restate the key's
// status). So the next 5s refresh used to hand back the stored `idle` or
// `complete`, the pill left "Syncing…" and the "Queued — retry in Ns" helper
// vanished while the job was still queued. The hold below keeps the optimistic
// `syncing` until the queued job has had its turn: it ends when the server
// reports anything other than idle/complete (an error surfaces at once), when
// last_sync_at moves (the job ran), or QUEUED_HOLD_GRACE_MS after the job's
// next_attempt_at, whichever comes first. The RPC was not changed to write
// `syncing` on that path: a job that finishes between the look-up and such a
// write would leave the key stuck at `syncing`, which disables Sync now.
const QUEUED_HOLD_GRACE_MS = 120_000;

function isQueuedHold(k: InitialKey, prev?: ExchangeConnection): boolean {
  if (prev === undefined || prev.sync_status !== "syncing") return false;
  // Round-2 review (R2-3): a disconnected key runs no queued job, so there is
  // nothing to wait for, and holding `syncing` would disable its Reconnect.
  if (k.disconnected_at != null) return false;
  if (prev.queued_next_attempt_at === null) return false;
  const queuedAt = Date.parse(prev.queued_next_attempt_at);
  if (!Number.isFinite(queuedAt)) return false;
  if (Date.now() >= queuedAt + QUEUED_HOLD_GRACE_MS) return false;
  const server = k.sync_status ?? "idle";
  if (server !== "idle" && server !== "complete") return false;
  return k.last_sync_at === prev.last_sync_at;
}

/**
 * A PostgREST `numeric` may arrive as a JSON string. A finite number, or a
 * non-blank string that parses to one, is a number; everything else is absent,
 * never 0 (an unreadable balance must not render as a zero balance).
 */
function numericOrNull(v: number | string | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeInitialKey(
  k: InitialKey,
  prev?: ExchangeConnection,
): ExchangeConnection {
  // M1 (red-team): while this tab's own reconnect is running (the optimistic
  // update set disconnected_at=null + sync_status="syncing"), do NOT let a
  // server snapshot taken before the reconnect RPC committed overwrite it with
  // the old non-null timestamp; keep local null so the row stays in the active
  // list. Round-2 review (R2-3): the guard keys on the explicit
  // `reconnect_in_flight` flag, which handleReconnect clears on every exit.
  // It used to be inferred from `syncing` + a null disconnected_at, which also
  // matched a row disconnected in another tab during a sync or a queued hold,
  // and then kept that row active and "Syncing…" until the page was reloaded.
  const isReconnectInFlight =
    prev?.reconnect_in_flight === true && k.disconnected_at != null;
  const disconnectedAt = isReconnectInFlight
    ? null
    : (k.disconnected_at ?? null);
  // Round-2 review (R2-1, R2-2): the client-only helper and queued timestamp
  // describe the section the row was in. When a refresh moves the row between
  // the active and the Disconnected lists (a disconnect or a reconnect made
  // elsewhere), drop them: an active row's "click Sync now to retry" is wrong
  // under a row with no Sync now button, and a 409's "Reconnect it" is wrong on
  // a row that is connected again. Overrides set together with their section
  // (the 409 path, "Reconnect failed") stay, because the row does not move.
  const changedSection =
    prev !== undefined && (prev.disconnected_at === null) !== (disconnectedAt === null);

  return {
    id: k.id,
    exchange: k.exchange,
    label: k.label,
    is_active: k.is_active,
    // When a reconnect is in-flight, preserve the optimistic sync_status
    // ("syncing") rather than reverting to the stale server value.
    sync_status:
      isReconnectInFlight || isQueuedHold(k, prev)
        ? prev!.sync_status
        : k.sync_status,
    last_sync_at: k.last_sync_at,
    account_balance_usdt: k.account_balance_usdt,
    created_at: k.created_at,
    sync_error: k.sync_error ?? null,
    last_429_at: k.last_429_at ?? null,
    // M1: preserve local null (reconnect in-flight) against stale server snapshot.
    disconnected_at: disconnectedAt,
    venue_account_id: k.venue_account_id ?? null,
    venue_server: k.venue_server ?? null,
    account_shared_with_api_key_id: k.account_shared_with_api_key_id ?? null,
    account_share_kind: k.account_share_kind ?? null,
    history_inclusion: k.history_inclusion ?? null,
    account_currency: k.account_currency ?? null,
    account_balance_native: numericOrNull(k.account_balance_native),
    account_balance_usdt_close_date: k.account_balance_usdt_close_date ?? null,
    // Landmine 8 + f8/f4 preservation: client-only fields carry over across
    // router.refresh() server-state cycles when the row id matches, unless the
    // row changed section (R2-1, R2-2 above).
    queued_next_attempt_at: changedSection
      ? null
      : (prev?.queued_next_attempt_at ?? null),
    helper_override: changedSection ? null : (prev?.helper_override ?? null),
    reconnect_in_flight: prev?.reconnect_in_flight === true,
    // NEW-C29-02: a row that arrives in the server snapshot is no longer pending.
    // pending_insert is cleared when the server confirms the id (this call
    // happens when the row appears in initialKeys).
    pending_insert: false,
  };
}

export function AllocatorExchangeManager({
  initialKeys,
  hasHoldings,
  role = "allocator",
}: Props) {
  const router = useRouter();
  // Phase 200 D-06: the allocator book (holdings sync, the Active Allocation claim,
  // the departed-history control) is for allocator and both. Neither
  // /api/allocator/holdings/sync nor request_allocator_holdings_sync checks role,
  // only key ownership, so for a manager every call to it is kept out here.
  const isAllocatorRole = role === "allocator" || role === "both";
  // A key a strategy may use is hard-deleted from here (the edit page's Delete is
  // going): manager and both. `manager` is not offered Disconnect.
  const canHardDeleteKey = role === "manager" || role === "both";
  const managerOnly = role === "manager";
  const [keys, setKeys] = useState<ExchangeConnection[]>(() =>
    initialKeys.map((k) => normalizeInitialKey(k)),
  );
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // 212-08 / SC3 — the validate-and-encrypt `!ok` arm renders from the route's
  // `code` as an envelope; `formError` keeps carrying every other message.
  const [formEnvelope, setFormEnvelope] = useState<ErrorEnvelope | null>(null);
  const [formLoading, setFormLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  // Which button is in flight, so only that one says what it is doing.
  const [deletingHard, setDeletingHard] = useState(false);
  const [deleteHoldingsCount, setDeleteHoldingsCount] = useState<number | null>(
    null,
  );
  const [cascadeHoldings, setCascadeHoldings] = useState(false);
  // The holdings count read FAILED: the count is unknown, which is not zero. A
  // late answer for another key is dropped by the sequence.
  const [holdingsUnreadable, setHoldingsUnreadable] = useState(false);
  const holdingsSeqRef = useRef(0);
  // Phase 164.5.3 / MT5CREDS Plan 05 — the id of the MT5 key whose password
  // is being corrected. Shared dialog with ApiKeyManager (cross-directory
  // import is fine — the dialog belongs to neither card exclusively).
  // Distinct from Reconnect: this credential is WRONG and needs
  // re-validation, not a retry of the stored one.
  const [updatingKeyId, setUpdatingKeyId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // Phase 289 plan 11 (BAUM-04, BAUM-05): the per-key terminals of the stored curve,
  // read once on mount. `readKeyTerminals` is the one reader S1 and S2 use: it keeps
  // a terminal only from a version 2 trustworthy row, for a key the owner holds. On
  // any failure the map stays empty, so every row takes the shipped segment (OI-7).
  const [terminalById, setTerminalById] = useState<ReadonlyMap<string, KeyTerminal>>(
    () => new Map(),
  );
  // Phase 289 plan 13 (q4-dash; SR4-M1): the ids of the keys that were live when a trusted v2
  // terminal list was read for a ready book. Only such a key with no terminal is known to be
  // outside the book. The compose counts every key of the allocator that `isLiveKey` names (the
  // one eligibility predicate), and a manager has no book at all, so no per-key allocation read
  // is needed. A key that appears, or turns live, after the read is not in the set and keeps
  // the shipped segment. Empty on a failed, untrusted or pre-289 read, so those keep the
  // shipped segment too (OI-7).
  const [offBookEligible, setOffBookEligible] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const mountKeysRef = useRef(keys);
  useEffect(() => {
    // A manager has no allocator book, so there is no curve to read.
    if (!isAllocatorRole) return;
    // WR-03: S1 and S2 show terminals only when `equityHistoryReadiness` says `ready`, so
    // while an account's identity is still unknown (the book reads `rebuilding`) every row
    // keeps the shipped segment here too, and Profile never says "Counted in AUM" for a
    // book My allocation withholds. The series argument only has to be present: this
    // reads the key-list half of the check, and the trusted row is gated by the reader.
    if (
      equityHistoryReadiness(mountKeysRef.current, { curve: [], returns: [] }).state !==
      "ready"
    ) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const row = await readOwnKeyTerminals(createClient());
        if (cancelled) return;
        const terminals = readKeyTerminals(row, mountKeysRef.current);
        setTerminalById(new Map((terminals ?? []).map((t) => [t.apiKeyId, t])));
        setOffBookEligible(
          terminals === null
            ? new Set()
            : new Set(mountKeysRef.current.filter(isLiveKey).map((k) => k.id)),
        );
      } catch (err) {
        // Counts and the op tag only: no key id, label or amount.
        const code = (err as { code?: unknown } | null)?.code;
        console.error("[AllocatorExchangeManager] key-terminal read failed", {
          code: typeof code === "string" ? code : undefined,
        });
        captureToSentry(new Error("[AllocatorExchangeManager] key-terminal read failed"), {
          tags: { op: "readOwnKeyTerminals" },
          level: "warning",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAllocatorRole]);
  // Plan 09: each key's first and last csv_daily_returns day, read through the
  // owner's own client (policy csv_daily_returns_allocator_owner_select), and
  // what a departed key's history is measured from: a usable anchor, no
  // key_inputs row, or a row whose last balance read stamped a null anchor.
  const [returnsDays, setReturnsDays] = useState<
    Record<string, { first: string | null; last: string | null }>
  >({});
  const [anchorById, setAnchorById] = useState<Record<string, DepartedAnchor>>({});
  const [historyLoadFailed, setHistoryLoadFailed] = useState<Record<string, true>>({});
  const [historyPendingId, setHistoryPendingId] = useState<string | null>(null);
  const [historyNotice, setHistoryNotice] = useState<
    Record<string, { kind: "status" | "retry" | "alert"; text: string }>
  >({});

  // Phase 200 D-01: which strategies each key feeds, from ONE read of
  // `GET /api/keys/feeds`. Read on mount and again only after a completed add or
  // delete, never from the key-list refresh or the sync poll, so the route's
  // limiter is not spent by polling. ORDERED: an answer older than the newest
  // read, or one landing after an unmount, is dropped.
  const [feedsState, setFeedsState] = useState<FeedsState>({ status: "loading" });
  const feedsSeqRef = useRef(0);
  const loadFeeds = useCallback(async () => {
    const seq = ++feedsSeqRef.current;
    const next = await readKeyFeeds();
    if (seq === feedsSeqRef.current) setFeedsState(next);
  }, []);
  // After a key change the old map may be wrong (a new key has no entry, a
  // deleted key's strategies changed), so the lines go quiet until the new
  // answer lands rather than show a map that may be wrong.
  const refreshFeeds = useCallback(() => {
    setFeedsState({ status: "loading" });
    void loadFeeds();
  }, [loadFeeds]);
  useEffect(() => {
    void loadFeeds();
    return () => {
      feedsSeqRef.current += 1;
    };
  }, [loadFeeds]);
  // The confirm's own read of what the key being removed feeds. `null` while no
  // confirm is open. The sequence drops an answer for a confirm that has since
  // been closed or reopened on another key.
  const [deleteFeeds, setDeleteFeeds] = useState<DeleteFeedsState | null>(null);
  const deleteFeedsSeqRef = useRef(0);
  const forgetDeleteFeeds = () => {
    deleteFeedsSeqRef.current += 1;
    holdingsSeqRef.current += 1;
    setHoldingsUnreadable(false);
    setDeleteFeeds(null);
  };

  const supabase = createClient();

  // The D-09 rule's inputs, one per key. The returns days and the departed
  // keys' anchors are the only inputs not on the key row; until they load, a
  // card says so rather than guessing. WR-R2-02: a departed key with no usable
  // anchor neither covers nor bounds another key, as in the derive.
  const historyKeys: DepartedHistoryKey[] = keys.map((k) => ({
    id: k.id,
    exchange: k.exchange,
    venue_account_id: k.venue_account_id,
    venue_server: k.venue_server,
    account_shared_with_api_key_id: k.account_shared_with_api_key_id,
    account_share_kind: k.account_share_kind,
    is_active: k.is_active,
    disconnected_at: k.disconnected_at,
    sync_status: k.sync_status,
    history_inclusion: k.history_inclusion,
    first_returns_day: returnsDays[k.id]?.first ?? null,
    last_returns_day: returnsDays[k.id]?.last ?? null,
    anchored: anchorById[k.id] === undefined || anchorById[k.id].state === "anchored",
  }));
  const historyKeysById = new Map(historyKeys.map((k) => [k.id, k]));
  // A manager has no allocator book, so no key is read for departed history.
  const departedIds = new Set(
    isAllocatorRole ? historyKeys.filter(isDepartedKey).map((k) => k.id) : [],
  );
  const identity = accountIdentityTokens(historyKeys);
  // The keys a departed key's decision reads: itself and every key on the same
  // known account (a live key there bounds it, and so does a later departed one).
  const historyInputIds = (keyId: string): string[] => {
    const token = identity.get(keyId) ?? null;
    return token === null
      ? [keyId]
      : historyKeys.filter((k) => identity.get(k.id) === token).map((k) => k.id);
  };
  const missingDayIds = [
    ...new Set([...departedIds].flatMap((id) => historyInputIds(id))),
  ]
    .filter((id) => !(id in returnsDays) && !historyLoadFailed[id])
    .sort();
  const missingAnchorIds = [...departedIds]
    .filter((id) => !(id in anchorById) && !historyLoadFailed[id])
    .sort();
  const missingDaySignature = missingDayIds.join(",");
  const missingAnchorSignature = missingAnchorIds.join(",");

  useEffect(() => {
    if (!missingDaySignature && !missingAnchorSignature) return;
    let cancelled = false;
    const dayIds = missingDaySignature ? missingDaySignature.split(",") : [];
    const anchorIds = missingAnchorSignature ? missingAnchorSignature.split(",") : [];
    const client = createClient();
    // One ascending and one descending limit(1) read per key: the first and
    // last returns day, the same inputs the derive job's rule reads.
    const readDay = async (id: string, ascending: boolean): Promise<string | null> => {
      const { data, error } = await client
        .from("csv_daily_returns")
        .select("date")
        .eq("api_key_id", id)
        .order("date", { ascending })
        .limit(1);
      if (error) throw error;
      return data?.[0]?.date ?? null;
    };
    (async () => {
      try {
        const days = await Promise.all(
          dayIds.map(async (id) => {
            const [first, last] = await Promise.all([
              readDay(id, true),
              readDay(id, false),
            ]);
            return [id, { first, last }] as const;
          }),
        );
        const anchors: Record<string, DepartedAnchor> = {};
        if (anchorIds.length > 0) {
          const { data, error } = await client
            .from("allocator_equity_derived")
            .select("kind,payload")
            .in(
              "kind",
              anchorIds.map((id) => `key_inputs:${id}`),
            );
          if (error) throw error;
          const rowById = new Map(
            (data ?? []).map((row) => [row.kind.replace(/^key_inputs:/, ""), row]),
          );
          for (const id of anchorIds) anchors[id] = departedAnchorOf(rowById.get(id));
        }
        if (cancelled) return;
        setReturnsDays((prev) => ({ ...prev, ...Object.fromEntries(days) }));
        setAnchorById((prev) => ({ ...prev, ...anchors }));
      } catch (err) {
        console.error(
          "[AllocatorExchangeManager] departed-history read failed:",
          err,
        );
        if (cancelled) return;
        setHistoryLoadFailed((prev) => ({
          ...prev,
          ...Object.fromEntries(
            [...dayIds, ...anchorIds].map((id) => [id, true as const]),
          ),
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [missingDaySignature, missingAnchorSignature]);

  // Mirrors the Disconnect handler: optimistic update, the owner's own RPC
  // (auth.uid() is the authority, T-167.1.2-34), rollback and an error line on
  // failure.
  async function handleHistoryToggle(
    keyId: string,
    next: "include" | "exclude",
  ) {
    const previous = keys.find((k) => k.id === keyId)?.history_inclusion ?? null;
    setHistoryPendingId(keyId);
    setHistoryNotice((prev) => {
      const rest = { ...prev };
      delete rest[keyId];
      return rest;
    });
    setKeys((prev) =>
      prev.map((k) => (k.id === keyId ? { ...k, history_inclusion: next } : k)),
    );
    const { error } = await supabase.rpc("set_departed_key_history_inclusion", {
      p_api_key_id: keyId,
      p_inclusion: next,
    });
    setHistoryPendingId(null);
    if (error) {
      console.error(
        "[AllocatorExchangeManager] set_departed_key_history_inclusion failed:",
        { code: error.code },
      );
      setKeys((prev) =>
        prev.map((k) =>
          k.id === keyId ? { ...k, history_inclusion: previous } : k,
        ),
      );
      setHistoryNotice((prev) => ({
        ...prev,
        [keyId]: {
          kind: error.code === "55006" ? "retry" : "alert",
          text: historyInclusionErrorMessage(error),
        },
      }));
      return;
    }
    setHistoryNotice((prev) => ({
      ...prev,
      [keyId]: { kind: "status", text: HISTORY_RECOMPUTE_NOTICE },
    }));
    startTransition(() => router.refresh());
  }

  function renderDepartedHistory(keyId: string) {
    if (!isAllocatorRole) return null;
    const input = historyKeysById.get(keyId);
    if (!input || !isDepartedKey(input)) return null;
    const ids = historyInputIds(keyId);
    const failed = ids.some((id) => historyLoadFailed[id]);
    // Every departed key on the account must have its anchor state, or a key
    // with none would still read as able to cover this one (WR-R2-02).
    const loaded =
      ids.every((id) => id in returnsDays) &&
      ids.filter((id) => departedIds.has(id)).every((id) => id in anchorById);
    // The switch is ON only when the book holds the history, and live only
    // where flipping it changes what the book holds (SFH-C4-05): see
    // departedHistoryCard.
    const card =
      !failed && loaded ? departedHistoryCard(input, historyKeys, anchorById[keyId]) : null;
    const line = failed
      ? HISTORY_LOAD_FAILED
      : card === null
        ? HISTORY_LOADING
        : card.sentence;
    const included = card?.checked ?? false;
    const next = card?.toggleTo ?? null;
    const canToggle = next !== null && historyPendingId !== keyId;
    const notice = historyNotice[keyId];
    return (
      <div data-testid={`departed-history-${keyId}`} className="mt-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={included}
            aria-label="Include this account's history"
            disabled={!canToggle}
            onClick={() => {
              if (next !== null) void handleHistoryToggle(keyId, next);
            }}
            className={`flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              included ? "bg-accent" : "bg-border"
            }`}
          >
            <span
              aria-hidden
              className={`h-4 w-4 rounded-full bg-white transition-transform ${
                included ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
          <p className="text-xs text-text-secondary">{line}</p>
        </div>
        {notice?.kind === "status" ? (
          <p role="status" className="mt-1 text-xs text-text-muted">
            {notice.text}
          </p>
        ) : notice ? (
          <p
            role="alert"
            className={`mt-1 text-xs rounded px-3 py-2 ${
              notice.kind === "retry"
                ? "text-warning bg-warning/5 border border-warning/20"
                : "text-negative bg-negative/5 border border-negative/20"
            }`}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    );
  }

  async function openDeleteConfirm(keyId: string) {
    setDeleteError(null);
    setCascadeHoldings(false);
    setDeleteHoldingsCount(null);
    setConfirmDeleteId(keyId);
    await runDeleteChecks(keyId);
  }

  // The confirm's two reads (what the key feeds, how many holdings it has). Also
  // what the confirm's Retry re-runs after either could not be answered.
  async function runDeleteChecks(keyId: string) {
    // Phase 200 D-01 (T-200-15): name what this key feeds before the owner
    // confirms. Started before the holdings read; both buttons are held while it
    // is open (at most FEEDS_READ_BOUND_MS). A failure warns on Disconnect (it is
    // reversible: the key and its holdings stay) and holds only the irreversible
    // Delete key, with Retry offered (R2-03).
    const seq = ++deleteFeedsSeqRef.current;
    setDeleteFeeds({ state: "checking" });
    void readKeyFeedsForConfirm(keyId).then((answer) => {
      if (deleteFeedsSeqRef.current !== seq) return;
      setDeleteFeeds(
        answer === "unreadable" ? { state: "unchecked" } : { state: "ok", feeds: answer },
      );
    });
    // Fetch holdings count so the modal can prompt before submit. RLS
    // grants owners SELECT on allocator_holdings (migration 066 STEP 3). A failed
    // read leaves the count unknown (null), never 0: 0 reads "no holdings" and
    // offers Delete key. The sequence drops an answer for a confirm since closed.
    const holdingsSeq = ++holdingsSeqRef.current;
    setHoldingsUnreadable(false);
    // Retry re-enters here with the last answer still on screen: reset it, so a
    // failed re-read shows "could not check" and holds Delete key (SFH2-1).
    setDeleteHoldingsCount(null);
    const { count, error } = await supabase
      .from("allocator_holdings")
      .select("*", { count: "exact", head: true })
      .eq("api_key_id", keyId);
    if (holdingsSeqRef.current !== holdingsSeq) return;
    if (error) {
      setHoldingsUnreadable(true);
      return;
    }
    setDeleteHoldingsCount(count ?? 0);
  }

  async function handleDeleteKey(keyId: string, hardDelete: boolean) {
    setDeleteLoading(true);
    setDeletingHard(hardDelete);
    setDeleteError(null);

    // Split by user intent: "delete N holdings" checkbox gates hard-delete.
    // Unchecked → migration 075 soft-disconnect (key + holdings preserved,
    // worker crons skip, UI renders Reconnect).
    // Checked → migration 069 cascade-delete (key + holdings wiped).
    // Phase 200 D-06: `Delete key` (manager, both) removes the row with no holdings
    // to cascade (`p_cascade_holdings: false`; a key that has holdings is deleted
    // through the box above instead).
    if (cascadeHoldings || hardDelete) {
      const { error } = await supabase.rpc(
        "delete_allocator_api_key",
        cascadeHoldings
          ? { p_api_key_id: keyId, p_cascade_holdings: true }
          : { p_api_key_id: keyId, p_cascade_holdings: false },
      );
      setDeleteLoading(false);
      if (error) {
        setDeleteError(
          hardDelete
            ? error.code === "23503"
              ? managerOnly
                ? MANAGER_KEY_HAS_HOLDINGS_ERROR
                : OWNER_KEY_HAS_HOLDINGS_ERROR
              : "Could not delete this key. Please try again."
            : "Could not disconnect this key. Please try again.",
        );
        // The stale count (0) is what hid the box: read it again so the box appears.
        if (hardDelete && error.code === "23503" && !managerOnly) void runDeleteChecks(keyId);
        return;
      }
      setKeys((prev) => prev.filter((k) => k.id !== keyId));
    } else {
      const { error } = await supabase.rpc("disconnect_allocator_api_key", {
        p_api_key_id: keyId,
      });
      setDeleteLoading(false);
      if (error) {
        setDeleteError("Could not disconnect this key. Please try again.");
        return;
      }
      // Stamp locally so the row re-renders in the Disconnected section
      // without waiting for router.refresh() to round-trip. Server truth
      // wins on the next merge via prevInitialKeys.
      // Round-2 review (R2-1, R2-3): the row leaves the active list, so the
      // active row's client-only state goes with it. A kept "Sync request
      // failed — click Sync now to retry" would show under a row with no Sync
      // now button, and a kept optimistic `syncing` (a queued hold) would show
      // Reconnect disabled as "Reconnect in progress".
      const nowIso = new Date().toISOString();
      setKeys((prev) =>
        prev.map((k) =>
          k.id === keyId
            ? {
                ...k,
                disconnected_at: nowIso,
                sync_status: "idle",
                queued_next_attempt_at: null,
                helper_override: null,
                reconnect_in_flight: false,
              }
            : k,
        ),
      );
    }

    // Phase 200 D-01: a completed Disconnect or delete changes what the key's
    // strategies hold, so the map is read again.
    refreshFeeds();
    setConfirmDeleteId(null);
    setDeleteHoldingsCount(null);
    setCascadeHoldings(false);
    forgetDeleteFeeds();
    startTransition(() => router.refresh());
  }

  // A 409 from the sync route means the key is disconnected on the server,
  // whatever this tab believed. Move the row to the Disconnected section, where
  // its Reconnect button is, and say why there. `fallbackDisconnectedAt` is the
  // timestamp to show until the next refresh brings the server's own.
  function markRefusedAsDisconnected(
    keyId: string,
    body: unknown,
    fallbackDisconnectedAt: string | null,
  ) {
    const message = disconnectedRefusalMessage(body);
    setKeys((prev) =>
      prev.map((k) =>
        k.id === keyId
          ? {
              ...k,
              sync_status: "idle",
              queued_next_attempt_at: null,
              disconnected_at:
                k.disconnected_at ??
                fallbackDisconnectedAt ??
                new Date().toISOString(),
              helper_override: message,
            }
          : k,
      ),
    );
  }

  async function handleReconnect(keyId: string) {
    // M2 (red-team): capture the original disconnected_at BEFORE the optimistic
    // update so the revert path can restore it exactly. Pre-fix: revert stamped
    // `new Date().toISOString()` — the "Disconnected Nd ago" label showed
    // "just now" even when the key had been disconnected for days.
    let originalDisconnectedAt: string | null = null;
    setKeys((prev) => {
      // Read the current value while atomically applying the optimistic update.
      // Optimistic: clear disconnected_at + flip to syncing so the pill
      // renders immediately. Server reset of sync_error + sync_status='idle'
      // lands via the reconnect RPC; the subsequent sync POST (mirrors
      // handleAddKey) flips sync_status to 'syncing' on the server.
      return prev.map((k) => {
        if (k.id === keyId) {
          originalDisconnectedAt = k.disconnected_at;
          return {
            ...k,
            disconnected_at: null,
            sync_status: "syncing",
            sync_error: null,
            helper_override: null,
            reconnect_in_flight: true,
          };
        }
        return k;
      });
    });

    // Round-2 review (R2-3): `finally` ends the in-flight guard on every exit
    // (success, the RPC-failure revert, a 409, a failed or thrown sync POST),
    // so a later server snapshot, a disconnect made elsewhere included, is
    // believed again. A snapshot taken before the RPC committed and arriving
    // after this returns is corrected by the next 5s poll.
    try {
      const { error: rpcErr } = await supabase.rpc(
        "reconnect_allocator_api_key",
        { p_api_key_id: keyId },
      );
      if (rpcErr) {
        // SF-F3: log the RPC error before reverting so operators can see
        // whether this is a permissions failure, network blip, deleted row,
        // or constraint violation — previously rpcErr was silently absorbed
        // with only a generic UI string, leaving no operator signal.
        console.error("[AllocatorExchangeManager] handleReconnect RPC failed:", {
          keyId,
          code: rpcErr.code,
          message: rpcErr.message,
          hint: rpcErr.hint,
        });
        // Revert on failure — restore the original disconnected_at so the
        // "Disconnected Nd ago" label stays accurate (M2 fix).
        setKeys((prev) =>
          prev.map((k) =>
            k.id === keyId
              ? {
                  ...k,
                  // M2: use the captured original timestamp, not a fresh one.
                  disconnected_at:
                    originalDisconnectedAt ?? new Date().toISOString(),
                  sync_status: "idle",
                  helper_override:
                    rpcErr.code === "23505"
                      ? RECONNECT_ACCOUNT_ALREADY_CONNECTED
                      : RECONNECT_FAILED_HELPER,
                }
              : k,
          ),
        );
        return;
      }

      // Phase 200 D-06: a manager has no allocator book, so no holdings sync is
      // asked for. The reconnect RPC left the key `idle` on the server; say the
      // same here, or the optimistic `syncing` would stay until the next poll.
      if (!isAllocatorRole) {
        setKeys((prev) =>
          prev.map((k) => (k.id === keyId ? { ...k, sync_status: "idle" } : k)),
        );
        startTransition(() => router.refresh());
        return;
      }

      // Kick off an immediate sync so the user doesn't wait for tomorrow's
      // cron tick. Mirrors handleAddKey f4: 4xx/5xx surface via helper line.
      try {
        const syncRes = await fetch("/api/allocator/holdings/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key_id: keyId }),
        });
        if (syncRes.status === 409) {
          // The reconnect RPC answered OK, yet the sync says the key is still
          // (or again) disconnected. Put the row back where its Reconnect button
          // is and say so, rather than inviting a Sync now that cannot succeed.
          const body = await syncRes.json().catch(() => null);
          markRefusedAsDisconnected(keyId, body, originalDisconnectedAt);
        } else if (!syncRes.ok) {
          setKeys((prev) =>
            prev.map((k) =>
              k.id === keyId
                ? {
                    ...k,
                    sync_status: "idle",
                    helper_override: SYNC_FAILED_HELPER,
                  }
                : k,
            ),
          );
        }
      } catch (syncErr) {
        // SF-F4: log the network/fetch error so operators can distinguish a
        // transient network partition from a config regression — previously a
        // bare catch {} absorbed TypeError/DOMException with no signal.
        console.error("[AllocatorExchangeManager] handleReconnect sync POST failed:", syncErr);
        setKeys((prev) =>
          prev.map((k) =>
            k.id === keyId
              ? {
                  ...k,
                  sync_status: "idle",
                  helper_override: SYNC_FAILED_HELPER,
                }
              : k,
          ),
        );
      }

      startTransition(() => router.refresh());
    } finally {
      setKeys((prev) =>
        prev.map((k) =>
          k.id === keyId && k.reconnect_in_flight
            ? { ...k, reconnect_in_flight: false }
            : k,
        ),
      );
    }
  }

  // Landmine 8: router.refresh() re-renders the server component which
  // passes new initialKeys, but useState(initialKeys) only runs on mount.
  // Merge here so server truth wins on sync_status/last_sync_at/sync_error
  // while preserving client-only queued_next_attempt_at + helper_override
  // for matching ids (f8 / f4). Done during render (not an effect) so the
  // merged state is visible on the same commit — avoids the cascading-render
  // penalty of setState-in-useEffect (react-hooks/set-state-in-effect).
  //
  // NEW-C29-02: make the merge ADDITIVE — preserve locally-inserted rows
  // flagged pending_insert=true until the server snapshot contains a row
  // with the same id. Without this, a router.refresh() that resolves
  // before the DB replica propagates the new row drops it from local state
  // (appears to vanish for 1-2s then reappears on the next 5s poll tick).
  const [prevInitialKeys, setPrevInitialKeys] = useState(initialKeys);
  if (prevInitialKeys !== initialKeys) {
    setPrevInitialKeys(initialKeys);
    setKeys((prev) => {
      const byId = new Map(prev.map((k) => [k.id, k]));
      const serverIds = new Set(initialKeys.map((k) => k.id));
      const merged = initialKeys.map((k) => normalizeInitialKey(k, byId.get(k.id)));
      // Retain any locally-inserted rows that haven't appeared on the server yet.
      // SF-F8: use === true (not truthy) so that undefined (absent field) is
      // explicitly non-matching. The cast was redundant — pending_insert is
      // already declared optional on ExchangeConnection — and masked the risk
      // that a future interface removal would silently break the merge logic
      // (undefined && ... evaluates falsy without a type error).
      const pending = prev.filter(
        (k) => k.pending_insert === true && !serverIds.has(k.id),
      );
      return [...pending, ...merged];
    });
  }

  // D-11: 5s router.refresh() polling — always-on while the tab is
  // visible, so server-side transitions into ANY non-terminal state
  // (`revoked`, `rate_limited`, `error`, `complete_with_warnings`) surface
  // without a manual reload. Previously gated on `hasSyncing`, which left
  // the pill stuck on its last-rendered value whenever the row was idle
  // at render time — breaking SC3's "≤5s flip" contract for the common
  // case where the worker silently invalidates a key (ISSUE-005).
  // The `visibilitychange` listener re-runs the poll the moment the tab
  // comes back into focus so users see fresh state on return.
  useEffect(() => {
    const tick = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      startTransition(() => router.refresh());
    };
    const id = setInterval(tick, 5000);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", tick);
    }
    return () => {
      clearInterval(id);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", tick);
      }
    };
  }, [router, startTransition]);

  async function handleSync(apiKeyId: string) {
    // Phase 200 D-06: never reachable from a manager's card (no Sync now button),
    // and refused here too, because the route would enqueue the poll for any owner.
    if (!isAllocatorRole) return;
    // D-10 optimistic syncing: pill flips immediately so the click feels
    // responsive. Clear prior helper_override / queued_next_attempt_at so a
    // fresh click restarts the UX cleanly.
    setKeys((prev) =>
      prev.map((k) =>
        k.id === apiKeyId
          ? {
              ...k,
              sync_status: "syncing",
              sync_error: null,
              queued_next_attempt_at: null,
              helper_override: null,
            }
          : k,
      ),
    );
    try {
      const res = await fetch("/api/allocator/holdings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key_id: apiKeyId }),
      });
      const json = (await res.json().catch(() => null)) ?? {};
      if (res.status === 409) {
        markRefusedAsDisconnected(apiKeyId, json, null);
        startTransition(() => router.refresh());
        return;
      }
      if (!res.ok) {
        // 4xx/5xx — row-scoped error surfaced via aria-live helper line.
        // Revert optimistic syncing so the Sync now button re-enables.
        setKeys((prev) =>
          prev.map((k) =>
            k.id === apiKeyId
              ? {
                  ...k,
                  sync_status:
                    k.sync_status === "syncing" ? "idle" : k.sync_status,
                  helper_override: SYNC_FAILED_HELPER,
                }
              : k,
          ),
        );
        return;
      }
      // f8: on 200 already_inflight the server includes next_attempt_at
      // from the queued job. Capture so AllocatorSyncStatus can render
      // "Queued — exchange cooldown, retry in {N}s" when ≥30s out.
      if (json.already_inflight && typeof json.next_attempt_at === "string") {
        setKeys((prev) =>
          prev.map((k) =>
            k.id === apiKeyId
              ? {
                  ...k,
                  sync_status: "syncing",
                  queued_next_attempt_at: json.next_attempt_at,
                  helper_override: null,
                }
              : k,
          ),
        );
        return;
      }
      // 200 { ok: true, job_id } — pill stays syncing; the 5s poll tick
      // advances to `complete` once the worker lands.
    } catch {
      // Network error — revert optimistic syncing and surface the error.
      setKeys((prev) =>
        prev.map((k) =>
          k.id === apiKeyId
            ? {
                ...k,
                sync_status: "idle",
                helper_override: SYNC_FAILED_HELPER,
              }
            : k,
        ),
      );
    }
  }

  async function handleAddKey(data: {
    exchange: string;
    label: string;
    apiKey: string;
    apiSecret: string;
    passphrase: string;
  }) {
    setFormError(null);
    setFormEnvelope(null);
    setFormLoading(true);
    // 212-08 — minted BEFORE the request and SENT on it, so the id the envelope
    // prints is one the route logged.
    const correlationId = newCorrelationId("key-validate");
    // F6 (phase-119 fold-in): the server validate route normalizes the exchange
    // (WR-01), but a mixed-case value ("sFOX") reaching the wire is still worth
    // preventing at the source. Canonicalize once here.
    //
    // 160-03 / RANK-03: this used to feed BOTH the fetch body and a
    // browser-composed INSERT. The INSERT is gone — the route writes the row
    // and re-normalizes independently at its own chokepoint — so the sole
    // consumer is the request body. Credential fields are untouched (their
    // .trim() chokepoint lives server-side per the v1.11 dogfood fix).
    const exchange = data.exchange.trim().toLowerCase();
    try {
      // Call the validate-and-encrypt endpoint in PERSIST mode — the same arm
      // the strategy-side flows use since 160-02. It validates against the
      // exchange via the analytics service and then writes the api_keys row
      // ITSELF, stamping `exchange` AND `attested_venue` from the single venue
      // binding it authenticated against. The response carries the row id and
      // the verdict only: no ciphertext returns to the browser on this path.
      const response = await fetch("/api/keys/validate-and-encrypt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Correlation-Id": correlationId,
        },
        body: JSON.stringify({
          exchange,
          api_key: data.apiKey,
          api_secret: data.apiSecret,
          passphrase: data.passphrase,
          persist: true,
          label: data.label,
        }),
      });
      // GUARDED parse. A non-JSON body is logged by STATUS and statusText only:
      // credentials ride this request and an error body may echo them.
      const parsed: unknown = await response.json().catch(() => PARSE_FAILED);
      if (parsed === PARSE_FAILED) {
        console.error(
          `[AllocatorExchangeManager] validate-and-encrypt: response body was not JSON — ` +
            `HTTP ${response.status} (${response.statusText || "no body"})`,
        );
      }
      const result: Record<string, unknown> =
        typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>)
          : {};
      if (!response.ok) {
        // 212-08 / SC3 — DISCRIMINATE ON THE CODE, NOT THE PROSE. The curated
        // `error` sentence is only ever the CAUSE of the UNKNOWN shell, for a
        // code this surface cannot name (UI-SPEC SC3 rule 5).
        const { code, recognised } = recogniseValidateAndEncryptCode(
          parsed === PARSE_FAILED ? null : parsed,
          response.status,
        );
        const curated = result.error;
        // Founder 2026-11-25 — name and link the caller's OWN key or strategy that
        // already holds this account, when the refusal carries one.
        const holder = parseAccountHolder(result.holder);
        const base = buildEnvelope(code, correlationId, holder ? { holder } : undefined);
        // ⭐ 212 review WR-02 — the curated fallback is a 4xx rule (UI-SPEC SC3
        // rule 5). A 5xx carrying a FORWARDED service code (`KEK_UNAVAILABLE`,
        // ...) is an operator fault: the static "Key validation failed" sentence
        // would read as the user's key failing, so UNKNOWN's own cause renders.
        // The route's own `UNKNOWN` (the persist-INSERT 500) keeps its sentence.
        const wireCode = result.code;
        const curatedAllowed =
          response.status < 500 || typeof wireCode !== "string" || wireCode === "UNKNOWN";
        setFormEnvelope(
          !recognised && curatedAllowed && typeof curated === "string" && curated.length > 0
            ? { ...base, cause: curated }
            : base,
        );
        setFormLoading(false);
        return;
      }

      const newKeyId = result.api_key_id;
      if (typeof newKeyId !== "string") {
        // Rule 12 / fail loud. A 2xx carrying no id means the server did not
        // persist. Rendering an optimistic row here would put a key on screen
        // that does not exist and can never sync.
        setFormError("Your key was verified but not saved. Please try again.");
        setFormLoading(false);
        return;
      }

      // The optimistic render needs the FULL row, and the persist response is
      // deliberately minimal, so read the server-written row back by id. The
      // projection is the migration-027 SELECT allowlist constant — never a
      // re-typed column list, because a column drifting off the allowlist
      // fails as a 42501 in production and nowhere else.
      const { data: inserted, error: refetchErr } = await supabase
        .from("api_keys")
        .select(API_KEY_USER_COLUMNS)
        .eq("id", newKeyId)
        .single();
      if (refetchErr || !inserted) {
        // Curated, and honest about the split outcome: the key IS saved (the
        // route returned an id), only this view could not load it. The
        // pre-conversion code piped `insertErr.message` — a raw PostgREST
        // string carrying SQLSTATE, relation and column names — straight into
        // the form banner (H-0405 class).
        setFormError(
          "Your key was saved, but we couldn't load it here. Refresh the page to see it.",
        );
        setFormLoading(false);
        return;
      }

      // Optimistically render the new row as syncing, then close the modal
      // BEFORE awaiting the POST (so the f4 error surfaces on the row's
      // aria-live helper line rather than blocking the modal). Finally,
      // await the sync request per f4.
      // NEW-C29-02: stamp pending_insert=true so the merge effect retains this
      // row even if router.refresh() resolves before the replica propagates it.
      const newRow: ExchangeConnection = {
        ...normalizeInitialKey(inserted as InitialKey),
        // A manager's add asks for no holdings sync, so the row is not `syncing`.
        ...(isAllocatorRole ? { sync_status: "syncing" } : {}),
        pending_insert: true,
      };
      setKeys((prev) => [newRow, ...prev]);
      setShowForm(false);
      // Phase 200 D-01: the new key has no entry in the feeds map yet.
      refreshFeeds();
      setFormLoading(false);

      // Phase 200 D-06: a manager's add enqueues no allocator holdings poll.
      if (isAllocatorRole) {
        // D-09 / INGEST-07 / f4: AWAIT the POST. On non-2xx / network error,
        // revert pill to 'idle' and surface "Sync request failed" via the
        // row's aria-live helper line. No more fire-and-forget.
        try {
          const syncRes = await fetch("/api/allocator/holdings/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ api_key_id: inserted.id }),
          });
          const syncJson = (await syncRes.json().catch(() => null)) ?? {};
          if (syncRes.status === 409) {
            markRefusedAsDisconnected(inserted.id, syncJson, null);
          } else if (!syncRes.ok) {
            setKeys((prev) =>
              prev.map((k) =>
                k.id === inserted.id
                  ? {
                      ...k,
                      sync_status: "idle",
                      helper_override: SYNC_FAILED_HELPER,
                    }
                  : k,
              ),
            );
          } else if (
            syncJson.already_inflight &&
            typeof syncJson.next_attempt_at === "string"
          ) {
            // f8: first-run landed in already_inflight due to per-exchange
            // circuit-breaker contagion. Surface the Queued helper.
            setKeys((prev) =>
              prev.map((k) =>
                k.id === inserted.id
                  ? {
                      ...k,
                      sync_status: "syncing",
                      queued_next_attempt_at: syncJson.next_attempt_at,
                    }
                  : k,
              ),
            );
          }
          // 200 { ok, job_id } — row already syncing; next poll tick advances.
        } catch {
          setKeys((prev) =>
            prev.map((k) =>
              k.id === inserted.id
                ? {
                    ...k,
                    sync_status: "idle",
                    helper_override: SYNC_FAILED_HELPER,
                  }
                : k,
            ),
          );
        }
      }

      // Pull server truth so sync_status transitions (syncing → complete)
      // propagate into the manager's state.
      startTransition(() => router.refresh());
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unknown error");
      setFormLoading(false);
    }
  }

  // Migration 075: split active vs disconnected. Active rows render with
  // Sync + Disconnect; disconnected rows render under a separate section
  // with Reconnect. Derived each render — keys list is small (rarely >10).
  const activeKeys = keys.filter((k) => k.disconnected_at === null);
  // Phase 167.1.2 plan 04 — the holder a duplicate note names is looked up in
  // the owner's whole key list, disconnected keys included, so the note can
  // tell a departed holder (no note) from a missing one.
  const keysById = new Map(keys.map((k) => [k.id, k]));
  const disconnectedKeys = keys.filter((k) => k.disconnected_at !== null);
  // Phase 169.3 plan 03 (SC7): "N connected" counts LIVE keys only, by
  // 167.1.2's one departed predicate (D-09). A revoked or inactive key that
  // was never disconnected keeps its row above (its pill, its departed-history
  // card, its Disconnect), but it reads no account, so it is not connected.
  const liveKeys = activeKeys.filter(isLiveKey);
  const connectedCount = liveKeys.length;
  // WR-02 / SFH-04, founder D-74: one row per exchange account (the D-16(a)
  // identity above) carries its balance.
  const { groupOf, bearerByGroup } = balanceBearers(activeKeys, identity, terminalById);

  // DOGFOOD-2: only assert an active allocation when holdings actually back it.
  // When keys are connected but allocator_holdings is empty, show an honest
  // state instead — either the first sync is still in flight, or no positions
  // are open. anySyncing distinguishes those two cases.
  // Review round 1 WR-03 / SFH-03: read over LIVE keys, like the count, so an
  // inactive key left in `syncing` cannot claim a first sync for the book.
  const anySyncing = liveKeys.some((k) => k.sync_status === "syncing");
  // DOGFOOD-2 FIX 2 (fail-loud): hasHoldings === null means the holdings
  // head-count failed server-side. Do NOT fall through to "no open positions
  // yet" (an affirmative-negative the failed count cannot support) — show a
  // neutral "connected" subtitle that asserts nothing about the book state.
  // WR-03 / SFH-03: with no live key (every remaining row revoked or
  // inactive) nothing reads the account, so the line asserts nothing about
  // syncing or positions; allocator_holdings outlives its keys, so a true
  // hasHoldings there would read "auto-synced" over a frozen book.
  // Phase 200 D-06: a manager has no book, so the line states only the count.
  const connectedSubtitle =
    connectedCount === 0
      ? "0 connected"
      : !isAllocatorRole
        ? `${connectedCount} connected`
        : hasHoldings === true
        ? `${connectedCount} connected · Active Allocation auto-synced`
        : hasHoldings === null
          ? `${connectedCount} connected`
          : anySyncing
            ? `${connectedCount} connected · first sync in progress`
            : `${connectedCount} connected · no open positions yet`;

  return (
    <div className="mt-6 space-y-4">
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-text-primary">
              Exchange connections
            </h2>
            <p className="text-xs text-text-muted mt-0.5">
              {activeKeys.length === 0
                ? "No exchanges connected yet."
                : connectedSubtitle}
            </p>
          </div>
          <Button onClick={() => setShowForm(true)}>+ Connect exchange</Button>
        </div>

        {activeKeys.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-bg-secondary p-8 text-center">
            <p className="text-sm text-text-secondary">
              {isAllocatorRole
                ? `Upload a read-only API key from ${VENUES_TO_CONNECT} to start tracking your positions automatically.`
                : `Upload a read-only API key from ${VENUES_TO_CONNECT} to connect a strategy to it.`}
            </p>
            <p className="mt-2 text-xs text-text-muted">
              Keys are validated against the exchange. Trading and withdrawal
              keys are rejected. {KEY_STORAGE_SENTENCE}{" "}
              <Link
                href={KEY_STORAGE_LINK.href}
                className="text-accent underline underline-offset-4"
              >
                {KEY_STORAGE_LINK.label}
              </Link>
              .
            </p>
          </div>
        ) : (
          <div className="@container divide-y divide-border border border-border rounded-lg overflow-hidden">
            {activeKeys.map((key) => {
              const tag = EXCHANGE_TAGS[key.exchange] ?? {
                label: key.exchange.slice(0, 3).toUpperCase(),
                bg: "#F1F5F9",
                fg: "#475569",
              };
              const shareNote = accountShareNote(key, keysById);
              // Phase 169.3 plan 03 (SC7): the balance is the ACCOUNT's, so it
              // renders once, on the row balanceBearers picks for the key's
              // account (review round 1 WR-02, founder D-74: grouped by the
              // D-16(a) account identity). Every other row of that account
              // names the row that carries it. A departed key is never
              // picked: nothing on the row dates its last good read
              // (last_sync_at is the trades cursor).
              const bearer = bearerByGroup.get(groupOf(key));
              const showBalance = bearer?.id === key.id;
              // Phase 289 plan 11: a departed key never shows a balance, so a
              // terminal it holds is not read here either (the bearer is always live).
              const terminal = isLiveKey(key) ? terminalById.get(key.id) : undefined;
              const balanceElsewhere =
                bearer !== undefined && bearer.id !== key.id ? bearer : null;
              return (
                <div
                  key={key.id}
                  data-testid="allocator-key-row"
                  className="flex flex-wrap items-center gap-4 bg-surface px-4 py-3"
                >
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-md font-metric text-xs font-bold tabular-nums"
                    style={{ backgroundColor: tag.bg, color: tag.fg }}
                    aria-label={venueLabel(key.exchange)}
                  >
                    {tag.label}
                  </div>
                  {/* Below 56rem of ROW width (the key list is the @container, so
                      the row's own width decides, not the viewport's: the sidebar
                      and the page shell change it) the label column takes the rest
                      of the first line (the row minus the 2.5rem venue tag and the
                      1rem gap), so Last sync, the status and the actions wrap below
                      it; from 56rem up it flexes as before (Phase 200 gap 2, 320px
                      UAT; R-G1; WR-12: measured clean from about 52rem of row on
                      the heaviest rows, 56rem leaves margin). The single-line basis is
                      a real 12.5rem, not 0: a zero basis makes the flex-wrap
                      line-breaker count the column as 0px, so a long status helper
                      took line one and squeezed the label to "U…" (Phase 201.1
                      D-01, WR-13). */}
                  <div className="flex-1 min-w-0 basis-[calc(100%_-_3.5rem)] @4xl:basis-[12.5rem]">
                    <p className="text-sm font-semibold text-text-primary truncate">
                      {key.label}
                    </p>
                    <p className="text-fixed-10 text-text-muted uppercase tracking-wider mt-0.5">
                      {venueLabel(key.exchange)} · Read-only
                      {showBalance
                        ? balanceSegment(key, terminal, offBookEligible.has(key.id) && isLiveKey(key))
                        : null}
                    </p>
                    {showBalance && terminal !== undefined
                      ? aumBasisLine(terminal)
                      : null}
                    {/* Founder D-74: this account's balance is on another
                        row; say which, in the muted caption tone. */}
                    {balanceElsewhere ? (
                      <p
                        data-testid="balance-shown-elsewhere"
                        className="text-xs text-text-muted mt-0.5"
                      >
                        Balance shown on {balanceElsewhere.label}
                      </p>
                    ) : null}
                    {key.exchange === "mt5" && (
                      <p className="text-xs text-text-secondary font-metric mt-0.5">
                        MT5 account {key.venue_account_id ?? "—"}
                      </p>
                    )}
                    {/* Phase 167.1.2 plan 04 (D-01, D-11) and Phase 183 D-02:
                        the account-share note for a key whose exchange account
                        another working key of this owner already reads. A
                        neutral muted line: DESIGN.md's semantic-color gates
                        keep amber for a recoverable state, and the founder's
                        rule makes one account behind several logins a steady
                        state. Active rows only, as before. */}
                    {shareNote ? (
                      <p role="note" className="text-xs text-text-muted mt-0.5">
                        {shareNote}
                      </p>
                    ) : null}
                    <KeyFeedsLine keyId={key.id} state={feedsState} role={role} onRetry={refreshFeeds} />
                    {renderDepartedHistory(key.id)}
                  </div>
                  <div className="@4xl:text-right">
                    <p className="text-fixed-10 uppercase tracking-wider text-text-muted font-semibold">
                      Last sync
                    </p>
                    <p className="text-xs text-text-secondary font-metric mt-0.5">
                      {formatRelative(key.last_sync_at)}
                    </p>
                  </div>
                  <AllocatorSyncStatus
                    subject={isAllocatorRole ? "holdings" : "strategy-key"}
                    syncStatus={key.sync_status}
                    syncError={key.sync_error}
                    lastSyncAt={key.last_sync_at}
                    exchange={key.exchange}
                    retryAtSeconds={computeRetryAtSeconds(
                      key.exchange,
                      key.last_429_at,
                    )}
                    queuedNextAttemptAt={key.queued_next_attempt_at}
                    helperOverride={key.helper_override}
                  />
                  <div className="flex flex-wrap gap-2 basis-full sm:basis-auto sm:ml-auto">
                    {isAllocatorRole ? (
                      <Button
                        variant="primary"
                        disabled={key.sync_status === "syncing"}
                        aria-label={`Sync ${venueLabel(key.exchange)} now`}
                        title={
                          key.sync_status === "syncing"
                            ? "Sync in progress"
                            : undefined
                        }
                        onClick={() => handleSync(key.id)}
                      >
                        Sync now
                      </Button>
                    ) : null}
                    {key.exchange === "mt5" && (
                      <Button
                        variant="secondary"
                        aria-label={`Update password for ${venueLabel(key.exchange)} key`}
                        onClick={() => setUpdatingKeyId(key.id)}
                      >
                        Update password
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      aria-label={`${managerOnly ? "Delete" : "Disconnect"} ${venueLabel(key.exchange)} key`}
                      onClick={() => openDeleteConfirm(key.id)}
                    >
                      {managerOnly ? "Delete key" : "Disconnect"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {disconnectedKeys.length > 0 ? (
        <Card>
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-text-primary">
              Disconnected
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              {disconnectedKeys.length} key
              {disconnectedKeys.length === 1 ? "" : "s"} stopped syncing.
              Historical holdings stay reflected in past performance.
            </p>
          </div>
          <div className="@container divide-y divide-border border border-border rounded-lg overflow-hidden">
            {disconnectedKeys.map((key) => {
              const tag = EXCHANGE_TAGS[key.exchange] ?? {
                label: key.exchange.slice(0, 3).toUpperCase(),
                bg: "#F1F5F9",
                fg: "#475569",
              };
              return (
                <div
                  key={key.id}
                  className="flex flex-wrap items-center gap-4 bg-surface px-4 py-3 opacity-75"
                >
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-md font-metric text-xs font-bold tabular-nums"
                    style={{ backgroundColor: tag.bg, color: tag.fg }}
                    aria-label={venueLabel(key.exchange)}
                  >
                    {tag.label}
                  </div>
                  {/* Mirrors the active row's label column, 12.5rem single-line
                      basis included (Phase 200 gap 2; Phase 201.1 D-01 parity). */}
                  <div className="flex-1 min-w-0 basis-[calc(100%_-_3.5rem)] @4xl:basis-[12.5rem]">
                    <p className="text-sm font-semibold text-text-primary truncate">
                      {key.label}
                    </p>
                    <p className="text-fixed-10 text-text-muted uppercase tracking-wider mt-0.5">
                      {venueLabel(key.exchange)} · Disconnected{" "}
                      {formatRelative(key.disconnected_at)}
                    </p>
                    {/* Round-1 review (HIGH-1): a disconnected row carries a
                        helper line too. Without it the sync refusal's reason and
                        "Reconnect failed — try again" were set on this row and
                        never shown. */}
                    <div
                      role="status"
                      aria-live="polite"
                      data-testid="allocator-disconnected-helper"
                      className="text-xs text-text-muted mt-1"
                    >
                      {key.helper_override ? (
                        <span>{key.helper_override}</span>
                      ) : null}
                    </div>
                    {key.exchange === "mt5" && (
                      <p className="text-xs text-text-secondary font-metric mt-0.5">
                        MT5 account {key.venue_account_id ?? "—"}
                      </p>
                    )}
                    <KeyFeedsLine keyId={key.id} state={feedsState} role={role} onRetry={refreshFeeds} />
                    {renderDepartedHistory(key.id)}
                  </div>
                  <div className="@4xl:text-right">
                    <p className="text-fixed-10 uppercase tracking-wider text-text-muted font-semibold">
                      Last sync
                    </p>
                    <p className="text-xs text-text-secondary font-metric mt-0.5">
                      {formatRelative(key.last_sync_at)}
                    </p>
                  </div>
                  {/* NEW-C29-01: guard against double-click firing the RPC twice.
                      sync_status is already flipped to "syncing" optimistically
                      before the RPC in handleReconnect, so this disabled check
                      prevents a second click from queuing a duplicate RPC +
                      sync POST and racing against the first. */}
                  <div className="flex flex-wrap gap-2 basis-full sm:basis-auto sm:ml-auto">
                    <Button
                      variant="primary"
                      disabled={key.sync_status === "syncing"}
                      aria-label={`Reconnect ${venueLabel(key.exchange)} key`}
                      title={
                        key.sync_status === "syncing"
                          ? "Reconnect in progress"
                          : undefined
                      }
                      onClick={() => handleReconnect(key.id)}
                    >
                      Reconnect
                    </Button>
                    {key.exchange === "mt5" && (
                      <Button
                        variant="secondary"
                        aria-label={`Update password for ${venueLabel(key.exchange)} key`}
                        onClick={() => setUpdatingKeyId(key.id)}
                      >
                        Update password
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      <Card>
        <div>
          <h3 className="text-sm font-semibold text-text-primary">
            How exchange sync works
          </h3>
          <ol className="mt-3 space-y-2 text-xs text-text-secondary list-decimal list-inside">
            <li>
              Create a <strong>read-only</strong> API key on your exchange.
              Disable trading and withdrawal permissions.
            </li>
            <li>
              Upload it here. Quantalyze validates the key against the
              exchange and confirms it&apos;s read-only.{" "}
              {KEY_STORAGE_SENTENCE}{" "}
              <Link
                href={KEY_STORAGE_LINK.href}
                className="text-accent underline underline-offset-4"
              >
                {KEY_STORAGE_LINK.label}
              </Link>
              .
            </li>
            {isAllocatorRole ? (
              <>
                <li>
                  Our analytics service reads your positions and trade history
                  on a daily schedule. It groups related trades into strategy
                  positions and writes them into your allocation.
                </li>
                <li>
                  Deposits and withdrawals on the exchange are recorded for you.
                  You do not enter them by hand.
                </li>
              </>
            ) : null}
          </ol>
        </div>
      </Card>

      {showForm ? (
        <Modal
          open={showForm}
          onClose={() => {
            setShowForm(false);
            setFormError(null);
            setFormEnvelope(null);
          }}
          title="Connect exchange"
        >
          <ApiKeyForm
            onSubmit={handleAddKey}
            onCancel={() => {
              setShowForm(false);
              setFormError(null);
              setFormEnvelope(null);
            }}
            loading={formLoading}
            error={formError}
            errorEnvelope={formEnvelope}
          />
        </Modal>
      ) : null}

      {(() => {
        // The venue name in the title comes from the shared venueLabel, applied
        // to the row being confirmed; empty when no row is selected.
        const confirmRow = confirmDeleteId
          ? keys.find((k) => k.id === confirmDeleteId)
          : null;
        const confirmVenue = confirmRow ? venueLabel(confirmRow.exchange) : "";
        // Phase 200 D-06: `Delete key` is offered once the holdings read says there
        // are none to cascade. A manager has nothing else to choose: no Disconnect.
        const offersDeleteKey = canHardDeleteKey && deleteHoldingsCount === 0;
        // Both buttons are held while the feeds read is open. When it failed, only
        // the irreversible Delete key stays held: a key is never deleted without
        // knowing what it feeds. Disconnect is reversible (Reconnect), so it warns only.
        const feedsOpen = deleteFeeds?.state === "checking";
        const feedsUnknownOrOpen = feedsOpen || deleteFeeds?.state === "unchecked";
        return (
          <Modal
            open={!!confirmDeleteId}
            onClose={() => {
              if (deleteLoading) return;
              setConfirmDeleteId(null);
              setDeleteError(null);
              setDeleteHoldingsCount(null);
              setCascadeHoldings(false);
              forgetDeleteFeeds();
            }}
            title={`${managerOnly ? "Delete" : "Disconnect"} ${confirmVenue}?`}
          >
            <p className="text-sm text-text-secondary">
              {managerOnly
                ? "This removes the key from your account. A strategy that uses it can no longer read its exchange."
                : "We'll stop syncing this key. Your historical holdings stay available for audit and are reflected in past performance."}
            </p>

            {deleteFeeds
              ? (() => {
                  // A manager's only action is a delete, so the loss wording always applies.
                  const note = deleteFeedsNote(deleteFeeds, cascadeHoldings || managerOnly);
                  // `both` is offered Disconnect and Delete key: the plain line is for
                  // Disconnect, and what a delete would cost is named beside it.
                  const loss =
                    offersDeleteKey && !managerOnly && deleteFeeds.state === "ok" && deleteFeeds.feeds.length > 0
                      ? deleteFeedsNote(deleteFeeds, true)
                      : null;
                  return (
                    <>
                      <p
                        data-testid="allocator-delete-feeds"
                        className={`mt-3 text-xs ${note.tone === "warning" ? "text-warning" : "text-text-muted"}`}
                      >
                        {note.text}
                      </p>
                      {loss ? (
                        <p
                          data-testid="allocator-delete-feeds-loss"
                          className="mt-1 text-xs text-warning"
                        >
                          {loss.text}
                        </p>
                      ) : null}
                    </>
                  );
                })()
              : null}

            {deleteHoldingsCount === null ? (
              holdingsUnreadable ? (
                <p
                  data-testid="allocator-delete-holdings-unchecked"
                  className="mt-3 text-xs text-warning"
                >
                  {HOLDINGS_UNCHECKED_COPY}
                </p>
              ) : (
                <p className="mt-3 text-xs text-text-muted">Checking holdings…</p>
              )
            ) : deleteHoldingsCount === 0 ? (
              <>
                {managerOnly ? null : (
                  <p className="mt-3 text-xs text-text-muted">
                    No historical holdings are tied to this key.
                  </p>
                )}
                {/* Plan 10: Delete key calls delete_allocator_api_key, which hard-deletes
                    the api_keys row, and csv_daily_returns_api_key_id_fkey cascades, so
                    the key's daily returns go with it. Said before the owner chooses it. */}
                {offersDeleteKey ? (
                  <p className="mt-3 text-fixed-11 text-warning">
                    {managerOnly ? DELETE_REMOVES_HISTORY_HEAD : DELETE_REMOVES_HISTORY}
                  </p>
                ) : null}
              </>
            ) : managerOnly ? (
              // A manager never cascades: Delete key sends p_cascade_holdings:false and the
              // RPC refuses a key that still has holdings (said again if the owner tries).
              <p data-testid="allocator-delete-manager-holdings" className="mt-3 text-xs text-warning">
                This key has {deleteHoldingsCount} historical holding
                {deleteHoldingsCount === 1 ? "" : "s"} from an allocator role, so it cannot be
                deleted from a manager account.
              </p>
            ) : (
              <div className="mt-3">
                <label className="flex items-start gap-2 text-xs text-text-secondary">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={cascadeHoldings}
                    disabled={deleteLoading}
                    onChange={(e) => setCascadeHoldings(e.target.checked)}
                    aria-describedby="cascade-holdings-help"
                  />
                  <span>
                    Also delete {deleteHoldingsCount} historical holding
                    {deleteHoldingsCount === 1 ? "" : "s"} from this key
                  </span>
                </label>
                <p
                  id="cascade-holdings-help"
                  className="ml-6 mt-1 text-fixed-11 text-text-muted"
                >
                  {cascadeHoldings
                    ? "Checked: holdings are permanently deleted and excluded from all historical metrics."
                    : "Unchecked: holdings are kept for audit continuity and reflected in past performance."}
                </p>
                {/* Plan 09, measured: this path calls delete_allocator_api_key,
                    which hard-deletes the api_keys row, and
                    csv_daily_returns_api_key_id_fkey is ON DELETE CASCADE, so
                    the key's daily returns (its history) go with it. */}
                {cascadeHoldings ? (
                  <>
                    <p className="ml-6 mt-1 text-fixed-11 text-warning">{DELETE_REMOVES_HISTORY}</p>
                    <p
                      data-testid="allocator-cascade-derived-history"
                      className="ml-6 mt-1 text-fixed-11 text-warning"
                    >
                      {CASCADE_REMOVES_DERIVED_HISTORY}
                    </p>
                  </>
                ) : null}
              </div>
            )}

            {deleteFeeds?.state === "unchecked" || holdingsUnreadable ? (
              <Button
                variant="secondary"
                size="sm"
                className="mt-2"
                data-testid="allocator-delete-retry"
                disabled={deleteLoading}
                onClick={() => confirmDeleteId && void runDeleteChecks(confirmDeleteId)}
              >
                Retry
              </Button>
            ) : null}

            {deleteError ? (
              <p
                role="alert"
                className="mt-3 text-xs text-negative bg-negative/5 border border-negative/20 rounded px-3 py-2"
              >
                {deleteError}
              </p>
            ) : null}

            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={deleteLoading}
                onClick={() => {
                  setConfirmDeleteId(null);
                  setDeleteError(null);
                  setDeleteHoldingsCount(null);
                  setCascadeHoldings(false);
                  forgetDeleteFeeds();
                }}
              >
                Cancel
              </Button>
              {managerOnly ? null : (
                <Button
                  variant={offersDeleteKey ? "secondary" : "danger"}
                  disabled={
                    deleteLoading ||
                    deleteHoldingsCount === null ||
                    feedsOpen ||
                    // D-R1 / R3-01: with the cascade box ticked, Disconnect is the irreversible delete.
                    (cascadeHoldings && deleteFeeds?.state === "unchecked")
                  }
                  onClick={() =>
                    confirmDeleteId && handleDeleteKey(confirmDeleteId, false)
                  }
                >
                  {deleteLoading && !deletingHard ? "Disconnecting…" : "Disconnect"}
                </Button>
              )}
              {canHardDeleteKey && (offersDeleteKey || managerOnly) ? (
                <Button
                  variant="danger"
                  disabled={
                    deleteLoading ||
                    deleteHoldingsCount === null ||
                    feedsUnknownOrOpen
                  }
                  onClick={() =>
                    confirmDeleteId && handleDeleteKey(confirmDeleteId, true)
                  }
                >
                  {deleteLoading && deletingHard ? "Deleting…" : "Delete key"}
                </Button>
              ) : null}
            </div>
          </Modal>
        );
      })()}

      <UpdateMt5SecretDialog
        open={!!updatingKeyId}
        apiKeyId={updatingKeyId ?? ""}
        onClose={() => setUpdatingKeyId(null)}
        onUpdated={() => startTransition(() => router.refresh())}
      />
    </div>
  );
}
