import { EXCHANGES } from "./closed-sets";

export const STRATEGY_NAMES = [
  "Alpha Centauri",
  "Black Swan",
  "Crystal Ball",
  "Dark Matter",
  "Eclipse",
  "Fibonacci Ghost",
  "Golden Ratio",
  "Hyperion",
  "Iron Condor",
  "Jupiter Rising",
  "Kaleidoscope",
  "Lunar Tide",
  "Momentum Sphinx",
  "Nebula",
  "Obsidian",
  "Phoenix Protocol",
  "Quantum Drift",
  "Red Panda",
  "Silent Thunder",
  "Titan Forge",
  "Umbra",
  "Vortex",
  "White Noise",
  "Xenon Pulse",
  "Yellow Brick",
  "Zenith",
  "Arctic Fox",
  "Blue Shift",
  "Cobalt Stream",
  "Delta Force",
  "Emerald Wave",
  "Frost Byte",
  "Gravity Well",
  "Helix",
  "Icarus",
  "Jade Serpent",
] as const;

export const STRATEGY_TYPES = [
  "Long-Only",
  "Short-Only",
  "Long-Short",
  "Market Neutral",
  "Delta Neutral",
  "Arbitrage",
  "Other",
] as const;

export const SUBTYPES = [
  "Trend Following",
  "Momentum",
  "Breakout",
  "Mean Reversion",
  "Statistical Arbitrage",
  "Market Making",
  "Basis Trading",
  "Funding Rate",
] as const;

export const MARKETS = ["Futures", "Spot"] as const;

// B8: EXCHANGES (display case) is derived from the lowercase UI_EXCHANGE_CODES
// user-facing set in the closed-set registry (imported at the top of this file);
// re-exported here so the UI chip-group importers keep the `@/lib/constants` path.
// Phase 68: the `(typeof EXCHANGES)[number]` TYPE is now "Binance"|"OKX"|"Bybit"|
// "Deribit" (ExchangeDisplay widened with the key-save boundary), but the runtime
// array stays the 3-value UI-offered set until Phase 69 flips UI_EXCHANGE_CODES.
export { EXCHANGES };

/**
 * Normalize an exchange name to its canonical-case form (matches the
 * `EXCHANGES` constant exactly). The wizard pre-seeds
 * `strategies.supported_exchanges` from `api_keys.exchange` (lowercase
 * 'bybit' / 'okx' / 'binance' for check-constraint compliance), so the
 * MetadataStep chip group's case-sensitive `selected.includes(...)`
 * check failed to match an already-selected exchange on resume. The
 * user would click the chip — adding 'Bybit' alongside the existing
 * 'bybit' — and finalize-wizard would persist both, producing the
 * "Supported exchanges: bybit, Bybit" display bug (QA report
 * 2026-05-21 ISSUE-004).
 *
 * Behavior:
 *  - Known exchange (case-insensitive match): canonical form
 *    ('bybit' → 'Bybit', 'OKX' → 'OKX', 'BINANCE' → 'Binance').
 *  - Unknown name: returned unchanged so a future exchange addition
 *    doesn't silently drop entries before the constant is updated.
 *  - Empty / nullish: returned unchanged (caller filters elsewhere).
 */
export function canonicalizeExchange(name: string): string {
  if (!name) return name;
  const lower = name.toLowerCase();
  for (const canonical of EXCHANGES) {
    if (canonical.toLowerCase() === lower) return canonical;
  }
  return name;
}

/**
 * Normalize an array of exchange names, dedupe case-insensitively,
 * preserving order. Use on both the load path (initialDraft from DB)
 * and the save path (finalize-wizard payload) so a wizard resume never
 * persists `['bybit', 'Bybit']`.
 */
export function canonicalizeExchangeList(names: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const canonical = canonicalizeExchange(name);
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(canonical);
  }
  return out;
}

/**
 * The allowlist of `api_keys` columns that can be projected from a user-scoped
 * Supabase client after migration 027 (SEC-005).
 *
 * Migration 027 runs `REVOKE SELECT ON api_keys FROM anon, authenticated` and
 * grants back only these columns. Any query projecting encrypted columns
 * (`API_KEY_ENCRYPTED_COLUMNS` below) from a user-scoped client will silently
 * return NULL for those columns, because PostgREST returns NULL for columns
 * the caller lacks SELECT on.
 *
 * The service-role client in analytics-service/ retains full access and can
 * read the encrypted columns to perform decryption server-side.
 *
 * Rule: never use `.select("*")` on `api_keys` from a user-scoped client.
 * Always project `API_KEY_USER_COLUMNS`. If a new column needs to be exposed
 * to the client, add it to `API_KEY_USER_COLUMNS_ARR` AND ship a new migration
 * extending the GRANT.
 */
export const API_KEY_USER_COLUMNS_ARR = [
  "id",
  "user_id",
  "exchange",
  "label",
  "is_active",
  "sync_status",
  "last_sync_at",
  "account_balance_usdt",
  "created_at",
  // Phase 06 (migration 066) — GRANT SELECT (sync_error) ON api_keys TO
  // authenticated. Exposes the worker-sanitized error message to the
  // owning allocator so the exchange-status pill can render a helper
  // line under "Sync failed" (Landmine 2 resolved). Service-role keeps
  // full-table SELECT via existing grants; admin reads via the
  // admin-select RLS path.
  "sync_error",
  // Phase 06 (migration 068 / ISSUE-006) — GRANT SELECT (last_429_at)
  // ON api_keys TO authenticated. Stamped by the Python worker on ccxt
  // 429s; required so AllocatorExchangeManager can compute the
  // retry-in-Ns countdown for the `rate_limited` pill. Without this
  // projection the countdown renders "retry in 0s" regardless of the
  // real server-side cooldown.
  "last_429_at",
  // Migration 075 — GRANT SELECT (disconnected_at) ON api_keys TO
  // authenticated. NULL = connected; timestamp = soft-disconnected.
  // AllocatorExchangeManager uses it to split keys into active vs
  // disconnected sections and render the Reconnect affordance.
  "disconnected_at",
  // Migration 20260920120000 (Phase 164.5.3 / MT5CREDS) — GRANT SELECT
  // (venue_account_id) ON api_keys TO authenticated. The column itself is
  // migration 20260812083206 (Phase 154/WIZCONT-02) and is MT5-only today —
  // ccxt's ValidationResult carries no account-identity field, so ccxt
  // venues stay NULL. Both key cards (ApiKeyManager, AllocatorExchangeManager)
  // render it for exchange === "mt5" only, in .font-metric, em-dash on NULL.
  "venue_account_id",
  // Migration 20260925120000 (Phase 167.1.2, PR B) — GRANT SELECT
  // (account_shared_with_api_key_id, account_share_kind, history_inclusion)
  // ON api_keys TO authenticated. D-11: the duplicate marker the service-role
  // identity stamper writes when this key reads an exchange account a live
  // sibling of the same owner already holds ('duplicate', or the D-04
  // 'composite_member' exemption). Both key cards render it through
  // accountShareNote (src/lib/account-share-note.ts). D-05 / D-09: the
  // owner's include/exclude choice for a departed key's history.
  // ⛔ PR C only: PROD applied this migration before this list gained the
  // columns (D-12, RESEARCH Pitfall 1), so no key list selects a column PROD
  // lacks.
  "account_shared_with_api_key_id",
  "account_share_kind",
  "history_inclusion",
  // Migration 20261010120000 (Phase 164.6.6.2.1, D-07 / D-17) — GRANT SELECT
  // (account_currency, account_balance_native, account_balance_usdt_close_date)
  // ON api_keys TO authenticated, owner-only through the existing RLS. The
  // first two columns are 20261007120000's (Phase 164.6.6.2), born un-granted;
  // the close date is new there. The native unit and balance are the truth of a
  // BTC account; the close date names the daily close the USD value was priced
  // at (D-17). Rendered by AllocatorExchangeManager's balance segment.
  // ⛔ Code PR only: PROD applied the GRANT before this list gained the
  // columns, so no key list selects a column PROD lacks (42501 on every read).
  "account_currency",
  "account_balance_native",
  "account_balance_usdt_close_date",
  // Migration 20261125132334 (Phase 225 plan 13, CONN-03, PR-2b-1) — GRANT SELECT
  // (venue_server) ON api_keys TO authenticated, owner-only through the existing
  // RLS (founder 2026-11-25, "Owner-only read"). The broker server is part of the
  // account identity: one login on two set servers is two accounts, and the TS
  // twin of account_identity_tokens (accountIdentityTokens) needs it (CONTEXT Q6).
  // No INSERT or UPDATE is granted; the service-role writers stay the only writers.
  // ⛔ Code PR only: PROD applied the GRANT before this list gained the column, so
  // no key list selects a column PROD lacks (42501 on every read).
  "venue_server",
  // Migration 20261221120000 (Phase 294 KEYREMOVAL, KEY-02 / KEY-01) — GRANT
  // SELECT (deleted_at) and (reconnected_at) ON api_keys TO authenticated,
  // owner-only through the existing RLS. deleted_at marks a tombstone: the owner
  // deleted the key, and its row and history stay. A tombstone also has
  // disconnected_at set. reconnected_at is the reconnect stamp.
  // ⛔ Code PR only: PROD applied the GRANT before this list gained the columns,
  // so no key list selects a column PROD lacks (42501 on every read).
  "deleted_at",
  "reconnected_at",
] as const;

/** PostgREST projection string derived from the allowlist tuple. */
export const API_KEY_USER_COLUMNS = API_KEY_USER_COLUMNS_ARR.join(", ") as
  "id, user_id, exchange, label, is_active, sync_status, last_sync_at, account_balance_usdt, created_at, sync_error, last_429_at, disconnected_at, venue_account_id, account_shared_with_api_key_id, account_share_kind, history_inclusion, account_currency, account_balance_native, account_balance_usdt_close_date, venue_server, deleted_at, reconnected_at";

/** Single api_keys column name as a narrow string literal union type. */
export type ApiKeyUserColumn = (typeof API_KEY_USER_COLUMNS_ARR)[number];

/**
 * The anon-safe `public.strategies` projection (Phase 170.6.1.1, D-02, D-03):
 * the strategies columns a visitor or another user may receive, in table order.
 *
 * `api_key_id` is excluded because `anon` will hold no SELECT on it once the
 * PR-B migration applies (table-level SELECT revoked, column-level SELECT
 * granted on every other column). Any reader a signed-out visitor can reach
 * must project this list instead of a wildcard: a `select("*")` or a named
 * `api_key_id` answers 42501 for anon after the revoke, which takes the public
 * page down.
 *
 * Once PR-B lands, a column added to `strategies` is NOT anon-readable until a
 * migration grants it. A column added to this list therefore needs that grant
 * in the same change.
 *
 * The owner's own reads use `STRATEGY_OWNER_COLUMNS` below.
 *
 * Phase 285.1 (D-04, 2026-12-14): `aum` is excluded too. Anon will hold no
 * SELECT on it once that phase's PR-B applies, because a dollar-valued column
 * must not be readable by a signed-out visitor, and a select that names it
 * answers 42501 on the whole read. A signed-in caller that needs it projects it
 * through the signed-in lane of `getStrategiesByCategory`, never through this
 * list.
 *
 * Phase 305 (2026-12-23): `user_id`, `review_note`, `wizard_session_id`,
 * `public_contact_email`, `tenant_id`, `partner_tag` and `fingerprint` are
 * not part of this projection either. A server read that needs the owner's id names
 * `user_id` itself and drops it before the row leaves the server.
 */
export const STRATEGY_PUBLIC_COLUMNS_ARR = [
  "id",
  "category_id",
  "name",
  "description",
  "strategy_types",
  "subtypes",
  "markets",
  "supported_exchanges",
  "leverage_range",
  "avg_daily_turnover",
  "max_capacity",
  "start_date",
  "status",
  "is_example",
  "benchmark",
  "created_at",
  "organization_id",
  "disclosure_tier",
  "codename",
  "source",
  "returns_denominator_config",
  "asset_class",
  "capital_ownership",
] as const;

/** PostgREST projection string derived from the anon-safe strategies tuple. */
export const STRATEGY_PUBLIC_COLUMNS = STRATEGY_PUBLIC_COLUMNS_ARR.join(", ");

/**
 * The owner's projection: the public list plus `review_note`, which My Strategies
 * shows as review feedback. Use it only on a read scoped to the signed-in owner
 * (`.eq("user_id", <session user id>)`).
 */
export const STRATEGY_OWNER_COLUMNS = `${STRATEGY_PUBLIC_COLUMNS}, review_note`;

/**
 * The encrypted columns that migration 027 revokes SELECT on for
 * anon/authenticated. Kept here as a single source of truth so tests
 * and audits can reference the same list the migration uses.
 *
 * NOTE: SQL migrations cannot import TS, so the same list also appears
 * verbatim in `supabase/migrations/20260410225608_api_keys_column_revoke.sql` and
 * `supabase/migrations/20260410225610_sec005_follow_ups.sql`. Keep them in sync.
 */
export const API_KEY_ENCRYPTED_COLUMNS = [
  "api_key_encrypted",
  "api_secret_encrypted",
  "passphrase_encrypted",
  "dek_encrypted",
  "nonce",
] as const;

export type ApiKeyEncryptedColumn = (typeof API_KEY_ENCRYPTED_COLUMNS)[number];

export const CHART_COLORS = {
  strategy: "#0D9488",
  benchmark: "#94A3B8",
  positive: "#059669",
  negative: "#DC2626",
  accent2: "#6366F1",
  grid: "#F1F5F9",
  axis: "#E2E8F0",
  text: "#64748B",
} as const;

// `group` splits the Discovery sidebar into two sub-sections — Digital
// Assets and TradFi — so allocators can scan crypto and traditional-
// finance strategy surfaces separately. Order within each group follows
// the array; groups render in the order they first appear.
// H-0437: `group` is constrained to DiscoveryGroup via `satisfies` below, so a
// typo (e.g. `"TradFI"`) is a compile error instead of silently widening the
// inferred type and creating a rogue sidebar sub-group at runtime.
export type DiscoveryGroup = "Digital Assets" | "TradFi";
export const DISCOVERY_CATEGORIES = [
  { slug: "crypto-sma", name: "Crypto SMA", group: "Digital Assets", description: "Separately Managed Accounts for crypto quantitative strategies. Verified performance from exchange APIs." },
  { slug: "cfd", name: "CFD", group: "Digital Assets", description: "Contract-for-difference strategies across major crypto pairs." },
  { slug: "emerging-crypto", name: "Emerging Crypto", group: "Digital Assets", description: "Early-stage strategies on newer tokens and protocols." },
  { slug: "crypto-decks", name: "Crypto Decks", group: "Digital Assets", description: "Curated bundles of crypto strategies for diversified allocation." },
  { slug: "tradfi-decks", name: "TradFi Decks", group: "TradFi", description: "Traditional finance strategy bundles bridging TradFi and crypto." },
] as const satisfies readonly {
  slug: string;
  name: string;
  group: DiscoveryGroup;
  description: string;
}[];
