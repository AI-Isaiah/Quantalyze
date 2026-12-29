/**
 * Phase 11 / Plan 11-07 / D-15 — Deterministic seed for the
 * onboarding-funnel E2E.
 *
 * Uses the test Supabase project's service-role JWT to create a fresh
 * allocator and a placeholder Bridge candidate strategy. Each spec run
 * gets its own user (timestamped email) so the suite is rerun-safe.
 *
 * Required env (asserted at call time, not module load — module load
 * MUST stay side-effect-free so that the smoke spec which never imports
 * this file isn't accidentally affected):
 *   - TEST_SUPABASE_URL
 *   - TEST_SUPABASE_SERVICE_ROLE_KEY
 *
 * SAFETY NOTE — production isolation:
 *   The TEST_SUPABASE_* env vars MUST point at a dedicated test Supabase
 *   project, NOT production. If a developer accidentally sets them to
 *   production values, this module will mutate production data. The
 *   Plan 11-07 Task 3 BLOCKING checkpoint is the blast-radius gate —
 *   the user affirmatively confirms the test project is separate before
 *   the ci.yml gate ships. Defense-in-depth: the seeded user's email
 *   uses the deterministic prefix `e2e-onboarding-${Date.now()}@…` so
 *   any production sighting is immediately identifiable.
 *
 *   Phase 11 review fix WR-05: getAdmin() also refuses outright when the
 *   TEST_SUPABASE_URL matches a known production pattern (the prod
 *   project ref or the project name). The Plan 11-07 Task 3 BLOCKING
 *   checkpoint is still authoritative — this is just belt-and-braces.
 */
import "./node-websocket-polyfill"; // must precede any createClient() (Node 20 WebSocket shim)
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  assertNotProductionSupabaseUrl,
  assertSupabaseServiceRoleKey,
} from "../../src/lib/test-safety";

/**
 * Build a collision-resistant unique suffix. `Date.now()` collides at
 * millisecond granularity when parallel beforeAll seeds fire in the same
 * tick; the random part eliminates the burst. Helper exists because the
 * same pattern appears 6× across the email + password generators below
 * (audit-2026-05-07 red-team `parallel-seed-burst`).
 */
function uniqueSuffix(randLen: number): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 2 + randLen)}`;
}

function getAdmin(): SupabaseClient {
  const url = process.env.TEST_SUPABASE_URL;
  const key = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "[seed-test-project] TEST_SUPABASE_URL or TEST_SUPABASE_SERVICE_ROLE_KEY missing — " +
        "spec must skip when secrets absent (D-16 / BLOCK-3 vars.E2E_TEST_DB_CONFIGURED).",
    );
  }
  // WR-05 defense-in-depth: prod-URL + service-role-key probes before
  // any mutation, so misconfiguration fails loudly at the boundary.
  assertNotProductionSupabaseUrl(url, "seed-test-project");
  assertSupabaseServiceRoleKey(key, "seed-test-project");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Options for {@link insertApiKeyViaRpc}. The five required fields make every call
 * site state its placeholder ciphertext, as the direct inserts it replaced did.
 */
export interface InsertApiKeyViaRpcOpts {
  userId: string;
  exchange: string;
  label: string;
  apiKeyEncrypted: string;
  apiSecretEncrypted?: string;
  venueAccountId?: string;
  venueServer?: string;
  kekVersion?: number;
  /**
   * Columns the writer does not take (`is_active`, `disconnected_at`, `sync_status`,
   * `sync_error`, or `attested_venue: null` to keep a key unattested). Applied by a
   * follow-up admin UPDATE. `id` and `user_id` are refused: a key never changes
   * identity or owner.
   */
  extras?: Record<string, unknown>;
}

/**
 * The one e2e seed path for an `api_keys` row (Phase 243 DBACC-02). The PR-C insert
 * fence refuses every service_role INSERT that does not come through the audited
 * writer `insert_api_key`, so no seed or spec may write the table directly.
 *
 * The writer stamps `attested_venue = exchange`; a direct insert left it NULL. A seed
 * that must stay unattested passes `extras: { attested_venue: null }` (the fence guards
 * INSERT only, and no trigger locks `attested_venue` on UPDATE).
 *
 * The client is a parameter, never built here: callers pass `getAdmin()`,
 * `getCleanupAdmin()` or their own admin, so the not-prod URL and service-key asserts
 * those carry run before any write.
 *
 * @returns the new key's id.
 */
export async function insertApiKeyViaRpc(
  admin: SupabaseClient,
  opts: InsertApiKeyViaRpcOpts,
): Promise<string> {
  if (opts.extras && ("user_id" in opts.extras || "id" in opts.extras)) {
    throw new Error(
      "[seed-test-project] insertApiKeyViaRpc: extras may not name user_id or id",
    );
  }
  const params: Record<string, unknown> = {
    p_user_id: opts.userId,
    p_exchange: opts.exchange,
    p_label: opts.label,
    p_api_key_encrypted: opts.apiKeyEncrypted,
  };
  if (opts.apiSecretEncrypted !== undefined) params.p_api_secret_encrypted = opts.apiSecretEncrypted;
  if (opts.venueAccountId !== undefined) params.p_venue_account_id = opts.venueAccountId;
  if (opts.venueServer !== undefined) params.p_venue_server = opts.venueServer;
  if (opts.kekVersion !== undefined) params.p_kek_version = opts.kekVersion;

  const { data, error } = await admin.rpc("insert_api_key", params);
  if (error) {
    // Carry the PostgREST `code` and `details` on the thrown Error: the sfox and mt5
    // seeds read them to tell a missing boundary-widen migration (23514) from any
    // other failure.
    throw Object.assign(
      new Error(
        `[seed-test-project] insertApiKeyViaRpc: insert_api_key failed: ${error.message}`,
      ),
      { code: error.code, details: error.details },
    );
  }
  if (typeof data !== "string" || data.length === 0) {
    throw new Error(
      "[seed-test-project] insertApiKeyViaRpc: insert_api_key failed: no id returned",
    );
  }
  if (opts.extras && Object.keys(opts.extras).length > 0) {
    const { error: uErr } = await admin
      .from("api_keys")
      .update(opts.extras)
      .eq("id", data);
    if (uErr) {
      // The caller never receives the id of a failed seed, so a half-applied row
      // would leak: remove it (best effort) before throwing.
      await admin.from("api_keys").delete().eq("id", data);
      throw new Error(
        `[seed-test-project] insertApiKeyViaRpc: extras update failed: ${uErr.message}`,
      );
    }
  }
  return data;
}

export interface SeededAllocator {
  userId: string;
  email: string;
  password: string;
}

/**
 * Create a fresh test allocator user via the service-role admin API.
 * Email is timestamped to avoid collisions across reruns.
 */
export async function seedTestAllocator(opts?: {
  role?: "allocator" | "manager" | "both";
  /**
   * Plan 122-04 (SFOX-09 e2e) — elevate the seeded profile to admin
   * (`profiles.is_admin = TRUE`, the primary admin gate per
   * src/lib/approval.ts:33 + src/lib/auth.ts:64). Only stamped when
   * `true`; omitted otherwise so every pre-existing caller's profile
   * upsert stays byte-identical (the column defaults to false, so an
   * explicit false would be a semantic no-op — we simply don't write it).
   * The admin leg of e2e/sfox-badge.spec.ts uses this to read the seeded
   * sfox strategy through an admin-elevated session.
   */
  isAdmin?: boolean;
}): Promise<SeededAllocator> {
  const admin = getAdmin();
  // Phase 11 WR-05: @example.test (RFC 6761 reserved TLD, guaranteed
  // unrouted) instead of @example.com (an IANA-reserved real domain that
  // could trigger noise in any real-time email-verification check
  // upstream). Same convention as audit-log/export/route.test.ts.
  //
  // audit-2026-05-07 red-team `parallel-seed-burst` — append a random
  // suffix so two seedTestAllocator() calls in the same millisecond
  // (e.g. parallel beforeAll seeds across workers) don't collide on
  // the unique email constraint. The password helper already uses
  // Math.random; align the email to the same idiom.
  const email = `e2e-onboarding-${uniqueSuffix(6)}@example.test`;
  const password = `e2e-${uniqueSuffix(8)}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`seedTestAllocator failed: ${error?.message ?? "no user"}`);
  }

  // Ensure the profile row exists. The signup trigger normally handles
  // this, but tests should not race the trigger — make the dependency
  // explicit so the spec is rerun-safe even if the trigger is dropped
  // in a future migration. Role is caller-selectable (default
  // 'allocator') so the Profile > Security tab actually renders
  // (ProfileTabs.tsx:114 gates `activeTab === "security" && isAllocator`
  // where `isAllocator = role === 'allocator' || role === 'both'`).
  // Migration 001 default is `manager`, so the upsert must be explicit.
  // Sweep specs that must reach the manager-gated standalone
  // `/strategies/new/wizard` route (Phase 109 ROLE-04,
  // strategies/layout.tsx) pass `role:'both'` — `both` owns BOTH the
  // allocator surfaces AND the manager wizard route and is never
  // redirected (requireRolePage), so one user sweeps both without a
  // detour. Both allocator_status/manager_status stay 'verified' below,
  // so 'both' clears isProfileApproved (which requires BOTH sides) with
  // no other change.
  //
  // profiles + investor_attestations are independent (different tables,
  // no cross-dependency). Run in parallel so each seeded test setup costs
  // one round-trip instead of two — saves ~80ms per spec × 6 seed-gated
  // specs ≈ 480ms per CI run.
  const [profileRes, attestationRes] = await Promise.all([
    admin
      .from("profiles")
      .upsert(
        {
          id: data.user.id,
          display_name: email,
          role: opts?.role ?? "allocator",
          // v0.24.5.18 universal approval gate (src/lib/approval.ts):
          // every dashboard route redirects un-verified profiles to
          // /pending-approval. Seeded test users would otherwise hit
          // that gate before any spec assertion runs. Stamp them as
          // verified at seed time so /discovery/* and other dashboard
          // routes render. Both fields are set even though only the
          // role-matching field gates — defense against a future seed
          // call that flips role to 'both' (which requires BOTH sides
          // verified per isProfileApproved's truth table).
          allocator_status: "verified",
          manager_status: "verified",
          // Plan 122-04 — only stamp is_admin when the caller asks for an
          // elevated profile; omit otherwise (default false == no-op).
          ...(opts?.isAdmin ? { is_admin: true } : {}),
        },
        { onConflict: "id" },
      ),
    // Stamp an investor_attestations row so the seeded user clears the
    // accredited-investor gate at src/app/(dashboard)/discovery/layout.tsx
    // (and any sibling gate that checks the same table). Without this,
    // every seeded user lands on the gate component instead of the
    // requested page — discovery-axe + discovery-prefs-isolation specs
    // both regressed on this in PR #108 review.
    admin
      .from("investor_attestations")
      .upsert(
        {
          user_id: data.user.id,
          attested_at: new Date().toISOString(),
          version: "e2e-seed",
          ip_address: null,
        },
        { onConflict: "user_id" },
      ),
  ]);
  if (profileRes.error) {
    // Don't crash the seed — the trigger may have already created the row,
    // in which case the upsert with the new display_name is a non-issue.
    // Log loudly so a real RLS/grant problem surfaces in CI.
    console.warn(
      `[seed-test-project] profile upsert warning: ${profileRes.error.message}`,
    );
  }
  if (attestationRes.error) {
    console.warn(
      `[seed-test-project] attestation upsert warning: ${attestationRes.error.message}`,
    );
  }

  return { userId: data.user.id, email, password };
}

export interface SeededStrategy {
  strategyId: string;
  ownerUserId: string;
  categoryId: string | null;
  categorySlug: string | null;
}

/**
 * Insert a placeholder published strategy that the Scenario tab can
 * pick up as a Bridge candidate.
 *
 * The strategies table requires `user_id` (FK to profiles), `name`,
 * and a `status` from the enum {'draft','pending_review','published',
 * 'archived'} (migration 001:47-67). All other columns have safe
 * defaults. We seed a separate "bridge owner" allocator so the candidate
 * strategy is owned by a different profile from the funnel-test allocator
 * — closer to real-world conditions where the recommendation comes from
 * an external manager.
 *
 * audit-2026-05-07 SPECIALIST-red-team
 * `e2e/discovery-watchlist.spec.ts:110:red-team:seed-strategy-missing-category` —
 * `getStrategiesByCategory()` (src/lib/queries.ts:196-205) filters via
 * a PostgREST `discovery_categories!inner(slug)` inner-join, so a
 * strategy with `category_id = NULL` NEVER appears on
 * `/discovery/<slug>`. The Phase-2 fix that added this helper to the
 * watchlist spec's `beforeAll` made the strategy invisible on
 * `/discovery/crypto-sma`, which silently re-relocated the happy-path
 * failure from a skip to a 30s star-button timeout, and structurally
 * disabled the RLS-leak detector. Accept an optional `categorySlug`
 * and resolve `category_id` from `discovery_categories.slug` BEFORE
 * the insert so the seeded strategy is actually queryable on the
 * category page.
 */
export async function seedBridgeCandidate(opts?: {
  categorySlug?: string;
}): Promise<SeededStrategy> {
  const admin = getAdmin();

  // Resolve category_id from slug if requested. The discovery_categories
  // rows are seeded by migration 20260405061911_initial_schema.sql:147
  // and `crypto-sma` is the default test category. Pull the id before
  // the strategy insert so the join-bound `getStrategiesByCategory()`
  // path renders the row instead of empty-state.
  let categoryId: string | null = null;
  let categorySlug: string | null = null;
  if (opts?.categorySlug) {
    const { data: cat, error: catErr } = await admin
      .from("discovery_categories")
      .select("id, slug")
      .eq("slug", opts.categorySlug)
      .single();
    if (catErr || !cat) {
      throw new Error(
        `seedBridgeCandidate: discovery_categories slug="${opts.categorySlug}" not found — ${catErr?.message ?? "no row"}`,
      );
    }
    categoryId = cat.id as string;
    categorySlug = cat.slug as string;
  }

  // Create a separate "manager" user that owns the candidate strategy.
  // Phase 11 WR-05: @example.test (see seedTestAllocator note).
  // audit-2026-05-07 red-team `parallel-seed-burst` — append a random
  // suffix to Date.now() so two seedTestAllocator/seedBridgeCandidate
  // calls in the same millisecond don't collide on the unique email
  // constraint (Supabase admin.createUser returns 409). The password
  // already uses Math.random; align the email to the same idiom.
  const ownerEmail = `e2e-bridge-owner-${uniqueSuffix(6)}@example.test`;
  const { data: ownerData, error: ownerError } =
    await admin.auth.admin.createUser({
      email: ownerEmail,
      password: `bridge-${uniqueSuffix(8)}`,
      email_confirm: true,
    });
  if (ownerError || !ownerData.user) {
    throw new Error(
      `seedBridgeCandidate (owner) failed: ${ownerError?.message ?? "no user"}`,
    );
  }

  await admin
    .from("profiles")
    .upsert(
      { id: ownerData.user.id, display_name: ownerEmail },
      { onConflict: "id" },
    );

  const insertPayload: Record<string, unknown> = {
    user_id: ownerData.user.id,
    name: `E2E Bridge Candidate ${Date.now()}`,
    status: "published",
    benchmark: "BTC",
  };
  if (categoryId) insertPayload.category_id = categoryId;

  const { data, error } = await admin
    .from("strategies")
    .insert(insertPayload)
    .select("id")
    .single();
  if (error || !data) {
    throw new Error(`seedBridgeCandidate failed: ${error?.message}`);
  }

  return {
    strategyId: data.id,
    ownerUserId: ownerData.user.id,
    categoryId,
    categorySlug,
  };
}

/**
 * Phase 14b — seeds a published strategy with N days of synthetic returns
 * for the partial-data, axe, keyboard, and chart-parity Playwright specs.
 *
 * Inserts:
 *  - one owner profile (re-using the seedBridgeCandidate idiom — owner is
 *    a separate user so the strategy is "external" w.r.t. any test
 *    allocator)
 *  - one row in `strategies` with status='published'
 *  - one row in `strategy_analytics` with `computation_status='complete'`,
 *    a deterministic `returns_series` of length `days`, plus minimal
 *    scalars + JSONB blobs to drive eager panels 1-3 (and panels 4-7
 *    where the eager analytics blob is sufficient); optionally
 *    `daily_returns` when `withDailyReturns: true` (Phase 60).
 *
 * Heavy series (sibling-table contract per migration 087 — daily_returns_grid,
 * exposure_series, turnover_series, rolling_*_series, log_returns_series)
 * are NOT seeded here. (`daily_returns` — the analytics COLUMN, distinct from
 * the `daily_returns_grid` sibling table — IS seedable via the opt-in above.)
 * Lazy panels 4-7 fall through to their empty-payload
 * sub-banners gracefully — that's the partial-data path the spec asserts.
 *
 * Returns the strategy id. Cleanup is the caller's responsibility (mirrors
 * seedBridgeCandidate's leave-it-around behaviour; a dedicated cron / manual
 * reset is the existing convention).
 *
 * Phase 14b-07 — replaces the placeholder helper that lived at the bottom
 * of e2e/strategy-v2-partial-data.spec.ts.
 */
/**
 * Phase 60 — best-effort garbage collection for a spec's OWN leave-around
 * fixtures. The shared test project accumulates seeded strategies (5,153
 * published rows as of 2026-07-02) because "cleanup is the caller's
 * responsibility" and no caller cleans; the browse route caps its catalog at
 * 200 rows ordered by raw name, so a spec that must FIND its own fixture must
 * both (a) name it to sort inside the cap and (b) stop its own prefix niche
 * from silting up. Deletes strategies whose raw `name` starts with `prefix`
 * (strategy_analytics cascades via FK). Best-effort: a failure logs and
 * returns — stale rows degrade nothing when the caller uses unique names.
 */
/**
 * Phase 170 — set name and tags on ONE strategy this spec just minted.
 *
 * The card list needs a multi-word name and a multi-word tag, and
 * seedWizardDraft does not take either. Scoped by id, through getAdmin(),
 * so the production-URL guard still fires and no other row is touched.
 */
export async function setSeededStrategyNameAndTags(opts: {
  strategyId: string;
  name: string;
  strategyTypes: string[];
  /**
   * Default "published". "draft" keeps the draft controls on the row. Phase
   * 170.7 widens the union with the two statuses the manager table shows
   * besides those: "private" (the unpublished share lane) and "pending_review".
   */
  status?: "published" | "draft" | "private" | "pending_review";
  /**
   * Phase 170.7 — written to `strategies.review_note`. OPT-IN: absent, the
   * update payload is byte-identical to before, so every existing caller is
   * unchanged. The manager table shows it as `Review feedback: ...` under a
   * draft row.
   */
  reviewNote?: string;
}): Promise<void> {
  const admin = getAdmin();
  const { error } = await admin
    .from("strategies")
    .update({
      name: opts.name,
      strategy_types: opts.strategyTypes,
      // The strategies page hides only source='wizard' drafts. Moving THIS
      // row off the wizard source is what makes the card render, published
      // or draft.
      status: opts.status ?? "published",
      source: "admin_import",
      ...(opts.reviewNote !== undefined ? { review_note: opts.reviewNote } : {}),
    })
    .eq("id", opts.strategyId);
  if (error) {
    throw new Error(
      `[seed] setSeededStrategyNameAndTags failed: ${error.message}`,
    );
  }
}

export async function cleanupStrategiesByNamePrefix(
  prefix: string,
): Promise<void> {
  const admin = getAdmin();
  const { error } = await admin
    .from("strategies")
    .delete()
    .like("name", `${prefix}%`);
  if (error) {
    console.warn(
      `[seed] cleanupStrategiesByNamePrefix("${prefix}") failed (non-fatal): ${error.message}`,
    );
  }
}

/**
 * Admin (service-role) count of the `strategy_keys` member rows for a strategy.
 * Used by the Plan 94-05 WIZ-03 non-destructive round-trip spec to assert the
 * composite's members SURVIVE a "Review your keys" leave→return (a direct DB
 * read, independent of the GUI rehydration path). Reads only — the getAdmin()
 * prod-URL + service-role assertions guarantee it can only touch the TEST
 * project.
 */
export async function countStrategyKeys(strategyId: string): Promise<number> {
  const admin = getAdmin();
  const { count, error } = await admin
    .from("strategy_keys")
    .select("*", { count: "exact", head: true })
    .eq("strategy_id", strategyId);
  if (error) {
    throw new Error(`[seed] countStrategyKeys failed: ${error.message}`);
  }
  return count ?? 0;
}

export interface SeededWizardDraft {
  strategyId: string;
  apiKeyId: string;
  name: string;
}

/**
 * Phase 154 / WIZCONT-01 — an API-branch wizard draft owned by `ownerUserId`.
 *
 * The (status, source) pair is what makes it resume-eligible: the wizard-draft
 * read matches `source='wizard' AND status='draft'` and nothing else
 * (`src/lib/wizard/draft-query.ts`). `api_key_id` is deliberately SET — it is
 * the discriminator that makes `deriveDraftKind` answer `"api"`; a null there
 * would send the helper to the composite-vs-CSV membership probe and the draft
 * would be offered on a different branch.
 *
 * The name prefix is the isolation mechanism on the SHARED test DB: the spec
 * GCs its own rows with `cleanupStrategiesByNamePrefix(prefix)` and asserts on
 * its OWN seeded row, never on a global count or a global empty state.
 */
export async function seedWizardDraft(opts: {
  ownerUserId: string;
  namePrefix?: string;
}): Promise<SeededWizardDraft> {
  const admin = getAdmin();
  const prefix = opts.namePrefix ?? "e2e-wizcont-";

  // The key first — the draft references it. Same placeholder-ciphertext idiom
  // as seedAllocatorBook:645-652; no real credential is ever seeded.
  const keyId = await insertApiKeyViaRpc(admin, {
    userId: opts.ownerUserId,
    exchange: "binance",
    label: `${prefix}key-${uniqueSuffix(6)}`,
    apiKeyEncrypted: "e2e-placeholder-ciphertext",
  });

  const name = `${prefix}${uniqueSuffix(6)}`;
  const { data: strategy, error: sErr } = await admin
    .from("strategies")
    .insert({
      user_id: opts.ownerUserId,
      name,
      status: "draft",
      source: "wizard",
      api_key_id: keyId,
      benchmark: "BTC",
      supported_exchanges: ["binance"],
      strategy_types: ["spot"],
      subtypes: [],
      markets: ["BTC"],
    })
    .select("id")
    .single();
  if (sErr || !strategy) {
    throw new Error(`[seed] seedWizardDraft (strategy) failed: ${sErr?.message}`);
  }

  return {
    strategyId: strategy.id as string,
    apiKeyId: keyId,
    name,
  };
}

/**
 * Phase 170.1.3 gap closure (G-01, G-02): the daily return the `dailyGrowth` seed option writes on
 * day `i`. The sine keeps the volatility non-zero and, at +-0.05, is wider than any growth the
 * option is meant for, so the series has losing days: `rollingSortino` (src/lib/factsheet/rolling.ts)
 * gives a window with no losing day a gap, and the composer then draws no Rolling Sortino chart at
 * all (a +-0.01 sine on a 0.03 growth did exactly that). Both seed helpers below build their series
 * from this one function, so an allocator book and a strategy fixture seeded with the same
 * `dailyGrowth` agree day for day.
 */
function growthReturn(dailyGrowth: number, i: number): number {
  return dailyGrowth + Math.sin(i / 15) * 0.05;
}

export async function seedStrategyWithHistory(opts: {
  days: number;
  name?: string;
  /**
   * Anchor (end) of the synthesized date window, in epoch ms. Defaults to
   * `Date.now()` — byte-identical for every existing caller. Pass a FIXED
   * timestamp when the rendered output is screenshot-compared (svg-chart-parity
   * goldens): time-relative dates make the year-bucketed panels (daily-return
   * heatmap, end-of-year bars) and the benchmark-correlation window slide every
   * day, so the goldens would drift. Pin it INSIDE the bundled benchmark fixture
   * coverage (src/lib/factsheet/data/*-daily.json, ~2023-04-26 → 2026-05-12) so
   * the Pearson ρ panels stay finite — outside it, alignReturns forward-fills a
   * constant close → zero variance → NaN ρ → the correlation panels render null.
   */
  anchorMs?: number;
  /**
   * Phase 60 — optional pseudonym written to `strategies.codename`. The seed
   * leaves `disclosure_tier` at its DB default ('exploratory'), and every
   * exploratory surface (browse drawer, match queue) masks the raw `name`
   * behind `displayStrategyName` — codename if present, else a synthetic
   * `Strategy #<id-prefix>` (T12 pseudonymity). A spec that must FIND its own
   * fixture by text (drawer search matches wire name + codename only) needs a
   * codename; searching the raw seeded name can never match.
   */
  codename?: string;
  /**
   * Phase 60 (VERIFY-01) — also write `strategy_analytics.daily_returns`.
   * The scenario composer lazy-fetches GET /api/strategies/[id]/returns,
   * which serves EXACTLY this column; without it every seeded strategy has an
   * empty series → no coverage span → `windowBounds` is null → the whole
   * Phase-58 coverage surface (window control, BlendHeader, CoverageTimeline)
   * deterministically never mounts. OPT-IN so the svg-chart-parity /
   * strategy-v2 golden fixtures (which share this helper) stay byte-identical.
   */
  withDailyReturns?: boolean;
  /**
   * Phase 170.2 (SC-6) — place the published strategy in a discovery category
   * (`discovery_categories.slug`, e.g. "crypto-sma") so `/discovery/<slug>`
   * renders it. OPT-IN: without it `category_id` stays unset and every existing
   * caller (the svg-chart-parity goldens included) is byte-identical. A caller
   * that sets it MUST delete its rows in a `finally`
   * (`cleanupStrategiesByNamePrefix`), or the row leaks into
   * discovery-hide-examples-default.spec.ts's empty-category assertion.
   */
  categorySlug?: string;
  /** Phase 170.2 — override the hard-coded `strategy_types: ["spot"]`. OPT-IN. */
  strategyTypes?: string[];
  /** Phase 170.2 — override the hard-coded `supported_exchanges: ["binance"]`. OPT-IN. */
  supportedExchanges?: string[];
  /**
   * Phase 170.7 — insert the strategy (and its analytics) for an EXISTING user
   * instead of minting a throwaway owner. The manager's /strategies page lists
   * only the signed-in user's own rows, so a row WITH computed analytics for
   * that manager needs this. OPT-IN: absent, the helper mints its own owner as
   * before. The helper never deletes any user, so a passed-in owner is never
   * removed by it either; rows are removed by `cleanupStrategiesByNamePrefix`.
   */
  ownerUserId?: string;
  /**
   * Phase 170.1.3 gap closure (G-01, G-02): a constant daily growth that makes the end-of-year
   * value label print six integer digits ("+446948.6%") and lets a window start on 2023-05-01, a
   * year whose Jan 1 is a Sunday (the calendar then draws a 13th "Jan" in its last column). The
   * default book never draws either, which is why the seeded gate missed both. The daily return on
   * day i is `dailyGrowth + sin(i / 15) * 0.05`; `returns_series` (the level), `daily_returns` and
   * `cumulative_return` all come from that one compounded series. OPT-IN: omitted, every write is
   * byte-identical to before, because other specs call this helper.
   */
  dailyGrowth?: number;
}): Promise<string> {
  const admin = getAdmin();

  // Resolve category_id with the same lookup seedBridgeCandidate uses, BEFORE
  // the owner is created, so a bad slug fails without leaving an orphan user.
  let categoryId: string | null = null;
  if (opts.categorySlug) {
    const { data: cat, error: catErr } = await admin
      .from("discovery_categories")
      .select("id, slug")
      .eq("slug", opts.categorySlug)
      .single();
    if (catErr || !cat) {
      throw new Error(
        `seedStrategyWithHistory: discovery_categories slug="${opts.categorySlug}" not found — ${catErr?.message ?? "no row"}`,
      );
    }
    categoryId = cat.id as string;
  }

  // Date anchor — see `anchorMs` doc above. Default keeps the historical
  // time-relative behaviour for the non-screenshot callers.
  const anchorMs = opts.anchorMs ?? Date.now();

  // Owner profile — separate from any test allocator, mirrors seedBridgeCandidate.
  // 170.7: a caller-supplied `ownerUserId` skips the mint (and the profile
  // upsert, which would overwrite the caller's role and display name).
  let ownerId: string;
  if (opts.ownerUserId) {
    ownerId = opts.ownerUserId;
  } else {
    const ownerEmail = `e2e-strategy-v2-owner-${uniqueSuffix(6)}@example.test`;
    const { data: ownerData, error: ownerError } =
      await admin.auth.admin.createUser({
        email: ownerEmail,
        password: `seed-${uniqueSuffix(8)}`,
        email_confirm: true,
      });
    if (ownerError || !ownerData.user) {
      throw new Error(
        `seedStrategyWithHistory (owner) failed: ${ownerError?.message ?? "no user"}`,
      );
    }
    ownerId = ownerData.user.id;
    await admin
      .from("profiles")
      .upsert(
        { id: ownerId, display_name: ownerEmail },
        { onConflict: "id" },
      );
  }

  const name = opts.name ?? `Phase 14b ${opts.days}d fixture`;
  const startDate = new Date(anchorMs - opts.days * 86_400_000)
    .toISOString()
    .slice(0, 10);

  // 1. Insert strategies row. NOTE — there is no `slug` column on the
  // production strategies schema (verified via migration 001:47-67). Other
  // text-array columns default to '{}' and DECIMAL fields are nullable, so
  // we keep the payload minimal and let server defaults fill the rest.
  const { data: strategy, error: sErr } = await admin
    .from("strategies")
    .insert({
      user_id: ownerId,
      name,
      status: "published",
      benchmark: "BTC",
      start_date: startDate,
      supported_exchanges: opts.supportedExchanges ?? ["binance"],
      strategy_types: opts.strategyTypes ?? ["spot"],
      subtypes: [],
      markets: ["BTC"],
      ...(opts.codename ? { codename: opts.codename } : {}),
      ...(categoryId ? { category_id: categoryId } : {}),
    })
    .select("id")
    .single();
  if (sErr || !strategy) {
    throw new Error(`seedStrategyWithHistory failed: ${sErr?.message}`);
  }

  // 2. Synthesize a deterministic returns_series of `days` length.
  // Small drift via sin() so the curve isn't flat — drives the equity chart
  // through enough variation to render meaningfully without random noise.
  const dailyGrowth = opts.dailyGrowth;
  let level = 1;
  const fullSeries = Array.from({ length: opts.days }, (_, i) => ({
    date: new Date(anchorMs - (opts.days - i) * 86_400_000)
      .toISOString()
      .slice(0, 10),
    value:
      dailyGrowth === undefined
        ? 1 + Math.sin(i / 30) * 0.05 * (i / Math.max(1, opts.days))
        : (level *= 1 + growthReturn(dailyGrowth, i)),
  }));
  const series = fullSeries.slice(dailyGrowth === undefined ? 1 : 0);
  // Phase 155.2-15: the analytics writer stores a curve with no 1.0 base point, and the
  // stored-curve readers now read the first stored point against an implicit 1.0. The
  // default branch's i=0 point is exactly 1.0, a base point the writer never writes, so it
  // is dropped: every remaining date keeps its value and its return, and no 0.0 day is
  // invented. The dailyGrowth branch already starts at 1 * (1 + r0), so it is unchanged.
  // `daily_returns` below is a separate seeded field built from `fullSeries` by index, so it
  // keeps its own axis and values byte-for-byte.

  // 3. Build a minimal monthly_returns grid (used by Panel 4 + Yearly view)
  //    only when we have enough data.
  function buildMonthlyReturns(
    s: { date: string; value: number }[],
  ): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    for (const p of s) {
      const yr = p.date.slice(0, 4);
      const mo = months[parseInt(p.date.slice(5, 7), 10) - 1];
      if (!out[yr]) out[yr] = {};
      // Last value of the month wins. Test fixture, not production accuracy.
      out[yr][mo] = (p.value - 1) / Math.max(1, s.indexOf(p));
    }
    return out;
  }

  // 4. Insert strategy_analytics row.
  const tradeMetrics =
    opts.days >= 30
      ? {
          total_positions: 50,
          open_positions: 5,
          closed_positions: 45,
          win_rate: 0.6,
          avg_roi: 0.05,
          avg_duration_days: 3,
          long_count: 30,
          short_count: 20,
          best_trade_roi: 0.15,
          worst_trade_roi: -0.08,
          expectancy: 0.02,
          risk_reward_ratio: 1.5,
          weighted_risk_reward_ratio: 1.4,
          sqn: 1.6,
          profit_factor_long: 1.7,
          profit_factor_short: 1.3,
          gross_volume_usd: 1_000_000,
          mean_trade_size_usd: 20_000,
          mean_daily_turnover_usd: 50_000,
          mean_monthly_turnover_usd: 1_500_000,
          payoff_ratio: 1.4,
          profit_factor: 1.5,
          winners_count: 30,
          losers_count: 15,
          trade_mix: {
            long: { count: 30, total_notional: 600_000 },
            short: { count: 20, total_notional: 400_000 },
          },
        }
      : null;

  const rollingMetrics =
    opts.days >= 90
      ? {
          sharpe_90d: series.slice(-90).map((p, i) => ({
            date: p.date,
            value: 1.0 + i * 0.001,
          })),
        }
      : null;

  // Phase 60 — deterministic small daily returns on the same date axis as
  // `returns_series` (sin-based, finite, no RNG). Shape matches DailyPoint
  // ({date, value}) as normalizeDailyReturns expects on the returns route.
  const dailyReturns = opts.withDailyReturns
    ? fullSeries.map((p, i) => ({
        date: p.date,
        value:
          dailyGrowth === undefined
            ? Math.sin(i / 15) * 0.01
            : growthReturn(dailyGrowth, i),
      }))
    : null;

  const { error: aErr } = await admin.from("strategy_analytics").insert({
    strategy_id: strategy.id,
    computation_status: "complete",
    computed_at: new Date().toISOString(),
    benchmark: "BTC",
    returns_series: series,
    ...(dailyReturns ? { daily_returns: dailyReturns } : {}),
    cumulative_return: series[series.length - 1].value - 1,
    cagr: 0.12,
    sharpe: 1.4,
    sortino: 1.8,
    max_drawdown: -0.08,
    volatility: 0.18,
    rolling_metrics: rollingMetrics,
    monthly_returns: opts.days >= 30 ? buildMonthlyReturns(series) : null,
    return_quantiles: null,
    trade_metrics: tradeMetrics,
    metrics_json: {
      benchmark_returns:
        opts.days >= 30
          ? series.map((p) => ({ date: p.date, value: p.value * 0.95 }))
          : null,
      // panel2Equity.btc_overlay reads metrics_json.btc_benchmark_returns,
      // not metrics_json.benchmark_returns — both keys must be populated or
      // the BTC overlay (and its associated checkbox) is suppressed.
      btc_benchmark_returns:
        opts.days >= 30
          ? series.map((p) => ({ date: p.date, value: p.value * 0.95 }))
          : null,
      alpha: 0.03,
      beta: 0.85,
      information_ratio: 0.7,
      treynor_ratio: 0.04,
    },
  });
  if (aErr) {
    throw new Error(`seedStrategyWithHistory analytics failed: ${aErr.message}`);
  }

  return strategy.id;
}

/**
 * Phase 48 / CHART-01b — seed a minimal connected BOOK (one active api_key +
 * one holding + a daily equity curve) for an EXISTING allocator so the
 * `/allocations` Overview tab mounts the hand-rolled `<svg aria-label="Equity
 * chart">` (EquityChart) instead of the EmptyState "connect an exchange"
 * branch.
 *
 * WHY this is needed (vs. seedTestAllocator alone): AllocationDashboardV2
 * short-circuits to EmptyState when `holdingsEmpty` (zero allocator_holdings),
 * and the equity series only renders past that gate. The EquityChart svg
 * mounts ONLY on the Overview tab (the composer swapped to ScenarioFactsheetChart
 * in Phase 38-03), so target-size's EquityChart case must seed a real book.
 *
 * SCHEMA (verified against migrations):
 *   - api_keys (initial_schema): user_id, exchange, label, api_key_encrypted
 *     NOT NULL; encryption is an APPLICATION-layer concern, no DB INSERT trigger
 *     rejects placeholder ciphertext — the service-role admin client writes it
 *     directly (the read-only-permission rejection is enforced at the wizard
 *     submission path, not at INSERT). is_active defaults true.
 *   - allocator_holdings (20260420073003): api_key_id NOT NULL → the key above;
 *     an enforce_allocator_holdings_owner_coherence trigger asserts
 *     allocator_id === api_keys.user_id, so both use the SAME allocatorUserId.
 *   - allocator_equity_derived: kind 'equity_curve', the version-2 trustworthy
 *     row the Overview draws and whose day count is the warm-up count. The
 *     legacy allocator_equity_snapshots table is no longer seeded (176 D-02):
 *     the dashboard does not read it.
 *
 * Deterministic curve (no RNG) so the chart renders meaningful variation
 * without flakiness — same sin()-drift idiom as seedStrategyWithHistory.
 */
export async function seedAllocatorBook(opts: {
  allocatorUserId: string;
  days?: number;
  /**
   * Phase 170.2 (SC-1): seed a book whose Holdings and Open positions tables
   * are WIDER than a phone. The default book has one narrow BTC row, which is
   * why CI never saw the Holdings tab scroll sideways (RESEARCH Pitfall 1).
   * Adds spot rows with 8-digit values and derivative rows with long contract
   * symbols (about 60 characters, no break opportunity), long and short.
   * Omitted = the book is byte-identical to before: other specs call this.
   */
  wide?: boolean;
  /**
   * Phase 170.1.3: the last day of the equity curve, as epoch ms. Omitted = now, so the curve
   * ends today (every other spec). A spec that commits a reading of the chart's svg text
   * (layout-narrow's desktop fixture) pins it, because month ticks move with the date.
   */
  anchorMs?: number;
  /**
   * Phase 170.1.3 gap closure (G-01, G-02): a constant daily growth for the equity level, so the
   * Overview's end-of-year value label prints six integer digits and a window that starts on
   * 2023-05-01 renders a calendar year whose Jan 1 is a Sunday. The daily return on day i is
   * `dailyGrowth + sin(i / 15) * 0.05`; the derived `curve` and the derived
   * `returns` all come from that one compounded level. Omitted = byte-identical to before: other
   * specs call this.
   */
  dailyGrowth?: number;
  /**
   * Phase 282 COPY-04: also write the book's daily returns as the key's per-key series in
   * `csv_daily_returns` (allocator_id, api_key_id, date, daily_return; strategy_id null), so the
   * composer's live baseline exists and the Scenario footer can print deltas. Since Phase 293 a
   * scenario weighs a key by its capital, so this also stores the key's terminal in the curve row
   * as the daily compose does; without one the tab does not offer the allocation. Omitted =
   * byte-identical to before: other specs call this.
   */
  perKeyDailies?: boolean;
}): Promise<{ apiKeyId: string }> {
  const admin = getAdmin();
  const days = opts.days ?? 120;
  const anchorMs = opts.anchorMs ?? Date.now();

  // 1. Active api_key (placeholder ciphertext — no DB-level validation trigger).
  // venue_account_id is set so plan 11's readiness does not hold the book in
  // account_identity_pending. The scrub trigger keeps a service-role value.
  const keyId = await insertApiKeyViaRpc(admin, {
    userId: opts.allocatorUserId,
    exchange: "binance",
    label: `e2e-equitychart-book-${uniqueSuffix(6)}`,
    apiKeyEncrypted: "e2e-placeholder-ciphertext",
    venueAccountId: `e2e-${uniqueSuffix(8)}`,
  });

  // 2. One spot holding so holdingsEmpty === false (clears the EmptyState gate).
  //    allocator_id MUST equal api_keys.user_id (owner-coherence trigger).
  const asofToday = new Date().toISOString().slice(0, 10);
  const { error: hErr } = await admin.from("allocator_holdings").insert({
    allocator_id: opts.allocatorUserId,
    api_key_id: keyId,
    venue: "binance",
    symbol: "BTC",
    asof: asofToday,
    holding_type: "spot",
    side: "long",
    quantity: 1,
    value_usd: 100_000,
    mark_price: 100_000,
  });
  if (hErr) {
    throw new Error(`seedAllocatorBook (holding) failed: ${hErr.message}`);
  }

  if (opts.wide) {
    // Symbols are long single tokens (about 60 characters) on purpose: with no break
    // opportunity they set the Holdings, Open positions and Exposure tables'
    // min-content widths (a 3-letter ticker leaves them narrower than a phone,
    // and the spec asserts the widths before it measures).
    // Distinct `symbol` per row (UNIQUE allocator_id, venue, symbol, asof), the
    // same asof / api_key_id / allocator_id as the BTC row above. Spot rows
    // mirror that row's `side: "long"`. Derivative rows carry entry_price,
    // mark_price and unrealized_pnl_usd (the migration's derivative columns).
    const wideSpot = [
      "WRAPPEDETHEREUMLIQUIDSTAKINGYIELDVAULTRESERVESHARETOKENX1",
      "WRAPPEDSOLANALIQUIDSTAKINGYIELDVAULTRESERVESHARETOKENX2",
      "WRAPPEDAVALANCHELIQUIDSTAKINGYIELDVAULTRESERVESHARETOKENX3",
      "WRAPPEDCHAINLINKLIQUIDSTAKINGYIELDVAULTRESERVESHARETOKENX4",
    ].map((symbol, i) => ({
      allocator_id: opts.allocatorUserId,
      api_key_id: keyId,
      venue: "binance",
      symbol,
      asof: asofToday,
      holding_type: "spot",
      side: "long",
      quantity: 1_000 + i,
      value_usd: 12_345_678 + i * 1_111_111,
      mark_price: 3_456.78 + i,
    }));
    const wideDerivatives = [
      ["BTCUSDT250627C100000PERPETUALFUTURESCONTRACTSHARETOKENRESERVEX1", "long"],
      ["ETHUSDT250627P003500QUARTERLYFUTURESCONTRACTSHARETOKENRESERVEX2", "short"],
      ["SOLUSDT250926C000250PERPETUALFUTURESCONTRACTSHARETOKENRESERVEX3", "long"],
      ["AVAXUSDT250926P000045QUARTERLYFUTURESCONTRACTSHARETOKENRESERVEX4", "short"],
    ].map(([symbol, side], i) => ({
      allocator_id: opts.allocatorUserId,
      api_key_id: keyId,
      venue: "binance",
      symbol,
      asof: asofToday,
      holding_type: "derivative",
      side,
      quantity: 12.5 + i,
      value_usd: 23_456_789 + i * 1_000_000,
      entry_price: 98_765.4321 + i,
      mark_price: 101_234.5678 + i,
      unrealized_pnl_usd: 1_234_567.89 - i * 100_000,
    }));
    const { error: wErr } = await admin
      .from("allocator_holdings")
      .insert([...wideSpot, ...wideDerivatives]);
    if (wErr) {
      throw new Error(`seedAllocatorBook (wide holdings) failed: ${wErr.message}`);
    }
  }

  // 3. A daily equity series so EquityChart has a real curve to draw.
  const dailyGrowth = opts.dailyGrowth;
  let level = 1;
  const daySeries = Array.from({ length: days }, (_, i) => ({
    asof: new Date(anchorMs - (days - 1 - i) * 86_400_000)
      .toISOString()
      .slice(0, 10),
    value_usd:
      dailyGrowth === undefined
        ? 100_000 * (1 + Math.sin(i / 30) * 0.08 * (i / Math.max(1, days)))
        : 100_000 * (level *= 1 + growthReturn(dailyGrowth, i)),
  }));

  // 4. The display series is the version-2 derived row (plan 11). Without it the
  // Overview is rebuilding, so the EquityChart would not mount. Its day count
  // is the dashboard's warm-up count (176 D-07).
  const curve = daySeries.map((s, i) => ({
    date: s.asof,
    equity_usd:
      dailyGrowth === undefined
        ? 100_000 * (1 + Math.sin(i / 30) * 0.02)
        : s.value_usd,
  }));
  const returns = curve.slice(1).map((point, i) => ({
    date: point.date,
    r:
      curve[i].equity_usd > 0
        ? point.equity_usd / curve[i].equity_usd - 1
        : 0,
  }));
  const { error: dErr } = await admin.from("allocator_equity_derived").upsert(
    {
      allocator_id: opts.allocatorUserId,
      kind: "equity_curve",
      payload: {
        version: 2,
        is_trustworthy: true,
        curve,
        returns,
        flags: [],
        degrade_reasons: [],
        // One key holds the whole book: its level is the curve's last point.
        ...(opts.perKeyDailies && {
          key_terminals: [
            {
              api_key_id: keyId,
              level_usd: curve[curve.length - 1].equity_usd,
              priced_through: curve[curve.length - 1].date,
              reading_day: curve[curve.length - 1].date,
              basis: "account_equity",
            },
          ],
        }),
      },
    },
    { onConflict: "allocator_id,kind" },
  );
  if (dErr) {
    throw new Error(
      `seedAllocatorBook (derived equity) failed: ${dErr.message}`,
    );
  }

  // 5. Phase 282 COPY-04: the same derived returns as the key's per-key daily series, so the
  // composer's live baseline exists. One row per derived return; a per-key row carries
  // allocator_id + api_key_id and a null strategy_id (csv_daily_returns_source_xor).
  if (opts.perKeyDailies) {
    const { error: pErr } = await admin.from("csv_daily_returns").insert(
      returns.map((point) => ({
        allocator_id: opts.allocatorUserId,
        api_key_id: keyId,
        date: point.date,
        daily_return: point.r,
      })),
    );
    if (pErr) {
      throw new Error(`seedAllocatorBook (per-key dailies) failed: ${pErr.message}`);
    }
  }

  return { apiKeyId: keyId };
}

/**
 * Phase 289 plan 07 (BAUM-03, PROOF-01) — seed a connected BOOK whose stored curve carries the
 * per-key terminals, so `/allocations` renders S2 "AUM by strategy" (one row per key) and
 * `/profile?tab=exchanges` renders S9's balance and basis line, for the reflow and axe sweeps.
 *
 * `keyCount` keys (1 = the one-strategy fixture, 3 = the several-strategy fixture) on distinct
 * venues, each with its own `venue_account_id` (so the history readiness does not hold the book
 * in `account_identity_pending`), one spot holding (clears the EmptyState gate) and
 * `account_currency = 'USDT'`. The version-2 trustworthy `equity_curve` row carries a short curve
 * whose LAST point equals the sum of the terminals' levels, which is the property the compose
 * asserts before it writes a curve, and `key_terminals` (one entry per key, account-equity basis,
 * priced through and read on the curve's last day). Synthetic values only.
 *
 * ⛔ The row MUST stay `is_trustworthy: true` at `version: 2`: `readKeyTerminals` returns null for
 * anything else, S2 then does not render, and the sweeps' `AUM by strategy` anchor fails loud.
 *
 * `incomplete` (291 plan 13) adds a EUR and a BTC MT5 key that the latest day leaves out: neither
 * holds a terminal, the curve is unchanged, and the payload names both the way the compose does
 * (the flag, then the list; the BTC entry carries no `input`), so the AUM headline's
 * incomplete-day line renders. It also adds one EURC spot row priced at an ECB fixing.
 */
export async function seedAumBreakdownBook(opts: {
  allocatorUserId: string;
  keyCount: 1 | 3;
  days?: number;
  incomplete?: boolean;
}): Promise<{ apiKeyIds: string[]; totalUsd: number }> {
  const admin = getAdmin();
  const days = opts.days ?? 30;
  const venues = ["binance", "okx", "bybit"].slice(0, opts.keyCount);
  // Whole-dollar levels, largest first; one key holds it all, three split 200,000.
  const levels = opts.keyCount === 1 ? [250_000] : [100_000, 60_000, 40_000];
  const totalUsd = levels.reduce((a, b) => a + b, 0);
  const asofToday = new Date().toISOString().slice(0, 10);

  const apiKeyIds: string[] = [];
  for (let i = 0; i < venues.length; i += 1) {
    const keyId = await insertApiKeyViaRpc(admin, {
      userId: opts.allocatorUserId,
      exchange: venues[i],
      label: `e2e-aum-breakdown-${venues[i]}-${uniqueSuffix(6)}`,
      apiKeyEncrypted: "e2e-placeholder-ciphertext",
      venueAccountId: `e2e-${uniqueSuffix(8)}`,
      extras: { account_currency: "USDT", account_balance_usdt: levels[i] },
    });
    apiKeyIds.push(keyId);
    const { error: hErr } = await admin.from("allocator_holdings").insert({
      allocator_id: opts.allocatorUserId,
      api_key_id: keyId,
      venue: venues[i],
      symbol: "BTC",
      asof: asofToday,
      holding_type: "spot",
      side: "long",
      quantity: 1,
      value_usd: levels[i],
      mark_price: levels[i],
    });
    if (hErr) {
      throw new Error(`seedAumBreakdownBook (holding) failed: ${hErr.message}`);
    }
  }

  const incompleteKeys: Array<{ id: string; unit: "EUR" | "BTC" }> = [];
  if (opts.incomplete) {
    for (const unit of ["EUR", "BTC"] as const) {
      const id = await insertApiKeyViaRpc(admin, {
        userId: opts.allocatorUserId,
        exchange: "mt5",
        label: `e2e-aum-incomplete-${unit.toLowerCase()}-${uniqueSuffix(6)}`,
        apiKeyEncrypted: "e2e-placeholder-ciphertext",
        venueAccountId: `e2e-${uniqueSuffix(8)}`,
        extras: { account_currency: unit },
      });
      incompleteKeys.push({ id, unit });
    }
    const { error: eurcErr } = await admin.from("allocator_holdings").insert({
      allocator_id: opts.allocatorUserId,
      api_key_id: apiKeyIds[0],
      venue: venues[0],
      symbol: "EURC",
      asof: asofToday,
      holding_type: "spot",
      side: "long",
      quantity: 1_000,
      value_usd: 1_084.2,
      mark_price: 1.0842,
      raw_payload: { price_basis: { unit: "EUR", rate: 1.0842, fixing_day: asofToday } },
    });
    if (eurcErr) {
      throw new Error(`seedAumBreakdownBook (EURC holding) failed: ${eurcErr.message}`);
    }
  }

  // The curve ends on today at exactly the terminals' sum (factor 1 on the last day).
  const curve = Array.from({ length: days }, (_, i) => ({
    date: new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    equity_usd: Math.round(totalUsd * (0.9 + (0.1 * i) / Math.max(1, days - 1))),
  }));
  const lastDay = curve[curve.length - 1].date;
  const returns = curve.slice(1).map((point, i) => ({
    date: point.date,
    r: curve[i].equity_usd > 0 ? point.equity_usd / curve[i].equity_usd - 1 : 0,
  }));
  const { error: dErr } = await admin.from("allocator_equity_derived").upsert(
    {
      allocator_id: opts.allocatorUserId,
      kind: "equity_curve",
      payload: {
        version: 2,
        is_trustworthy: true,
        curve,
        returns,
        // The reader names an unpriced key only under this flag (`readUnpricedNativeAccounts`).
        flags: opts.incomplete ? ["native_unpriced_key_omitted"] : [],
        degrade_reasons: [],
        ...(opts.incomplete && {
          unpriced_native_keys: incompleteKeys.map(({ id, unit }) => ({
            api_key_id: id,
            day: lastDay,
            ...(unit === "EUR" && { input: "eur_rate" }),
          })),
        }),
        key_terminals: apiKeyIds.map((id, i) => ({
          api_key_id: id,
          level_usd: levels[i],
          priced_through: lastDay,
          reading_day: lastDay,
          basis: "account_equity",
        })),
        // 293: a stored list renders S2's Contribution YTD column, the sixth, for the reflow sweep.
        key_contributions: apiKeyIds.map((id) => ({ api_key_id: id, contribution_ytd: 0.01 })),
      },
    },
    { onConflict: "allocator_id,kind" },
  );
  if (dErr) {
    throw new Error(`seedAumBreakdownBook (derived equity) failed: ${dErr.message}`);
  }
  return { apiKeyIds, totalUsd };
}

// ---------------------------------------------------------------------------
// Phase 91 / Plan 91-02 (QA-02, QA-03, CONTEXT D2) — the ONE composite fixture.
// ---------------------------------------------------------------------------

/**
 * The seven guaranteed by-basis headline serverKeys (BASIS_KPI_MAP in
 * src/lib/factsheet/basis-metrics.ts:18-26). `hasBasisHeadline`
 * (basis-metrics.ts:88-94) requires EVERY one of these structurally present AND
 * a FINITE `cumulative_return`; if any is missing the factsheet headline gate at
 * composite-read-path.ts:87 refuses to render (returns null → placeholder). The
 * cash object below therefore carries all seven, all finite.
 */
const ZAVARA_CUM_RETURN = 0.6266; // Phase-86 headline (the render spec asserts this)
const ZAVARA_MAX_DRAWDOWN = -0.0413; // Phase-86 maxDD (the render spec asserts this)

// Cash-settlement basis (the mainline). All seven BASIS_KPI_MAP serverKeys,
// finite — satisfies composite-read-path.ts:87.
const CASH_BASIS_SCALARS: Record<string, number> = {
  cumulative_return: ZAVARA_CUM_RETURN,
  volatility: 0.113,
  max_drawdown: ZAVARA_MAX_DRAWDOWN,
  cagr: 0.412,
  sharpe: 2.08,
  sortino: 2.96,
  calmar: 9.97,
};

// Mark-to-market basis (mtm:"available"). Deliberately DIFFERENT values so
// 91-04 can prove the basis toggle actually swaps the displayed scalars.
const MTM_BASIS_SCALARS: Record<string, number> = {
  cumulative_return: 0.6189,
  volatility: 0.129,
  max_drawdown: -0.0472,
  cagr: 0.4051,
  sharpe: 1.94,
  sortino: 2.77,
  calmar: 8.58,
};

// The clean 3-key sequential-handoff windows (keyWindowsSchema.test.ts:145-153):
// adjacent half-open boundaries (prev.window_end === next.window_start), the
// LAST window open-ended (window_end null).
const COMPOSITE_WINDOWS: { seq: number; start: string; end: string | null }[] = [
  { seq: 1, start: "2025-01-01", end: "2025-01-11" },
  { seq: 2, start: "2025-01-11", end: "2025-01-21" },
  { seq: 3, start: "2025-01-21", end: null },
];
// One HONEST interior gap span — these two days are ABSENT from the sparse
// series (never zero-filled), matching gap_spans in the coverage mask.
const COMPOSITE_GAP_DAYS = new Set(["2025-01-06", "2025-01-07"]);
// Exclusive upper bound for the last (open-ended) window's synthesized coverage.
const COMPOSITE_SERIES_END_EXCLUSIVE = "2025-01-31"; // last covered day 2025-01-30

/** Enumerate [startInclusive, endExclusive) as YYYY-MM-DD strings (UTC). */
function eachUtcDay(startInclusive: string, endExclusive: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${startInclusive}T00:00:00Z`);
  const end = new Date(`${endExclusive}T00:00:00Z`);
  while (cur < end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/**
 * Seed ONE Zavara-shaped composite strategy that satisfies BOTH composite read
 * paths from a single source of truth (CONTEXT D2, PATTERNS "Composite fixture
 * shape"):
 *
 *   1. The factsheet read path `src/lib/factsheet/composite-read-path.ts`
 *      (`readCompositeFactsheet`): reads the SPARSE `csv_daily_returns` series
 *      (gap days absent, never zero-filled), then the F1/H-1 headline gate at
 *      composite-read-path.ts:87 REFUSES to render unless the persisted
 *      `metrics_json_by_basis.cash_settlement` carries every BASIS_KPI_MAP
 *      serverKey with a finite `cumulative_return` (basis-metrics.ts:88-94).
 *      The cash object here supplies all seven with the 0.6266 / −0.0413
 *      Phase-86 headline the 91-04 render spec asserts.
 *   2. The wizard `SyncPreviewStep` poller
 *      (`SyncPreviewStep.composite.render.test.tsx`): reads the member rows
 *      (`strategy_keys` + joined `api_keys`), the coverage mask
 *      (`data_quality_flags`), the stitched series, and the analytics row
 *      (`computation_status` / `computation_error`). The `variant:"failed"`
 *      knob stamps the failed gate the #338 e2e asserts.
 *
 * This is the ONE fixture the Wave-2 specs consume (onboarding 91-03, the #338
 * failed-member 91-03 Task 2, the Zavara factsheet-render 91-04) — do NOT fork a
 * second composite seeder.
 *
 * Prod-safety: EVERY mutation routes through the single `getAdmin()` client
 * (:48-64), whose `assertNotProductionSupabaseUrl` + service-role assertions
 * fire before any write — this helper can only ever touch the TEST project. No
 * second `createClient()`. The only ciphertext-shaped literal is the existing
 * gitleaks-safe `"e2e-placeholder-ciphertext"` idiom; no real credential.
 *
 * @param opts.name    strategy name (default `e2e-composite-<suffix>`; keep the
 *                      `e2e-composite-` prefix so `cleanupStrategiesByNamePrefix`
 *                      collects it).
 * @param opts.variant `"published"` (default) → status `published`, terminal
 *                      `complete`. `"failed"` → the pre-publish `draft` status
 *                      the composite add-key route inserts (wizard_composite
 *                      migration:118) + `computation_status:"failed"` naming the
 *                      offending member (the #338 fixture; NOT published).
 *                      `"resumable"` (Plan 94-05) → the SAME `draft` status but
 *                      `source='wizard'` + a COMPLETE analytics row
 *                      (`computation_status:"complete"`, `data_quality_flags`
 *                      `composite:true`, deliberately STALE `computed_at`). This
 *                      is an in-progress wizard onboarding the walking user MUST
 *                      resume — the exact opposite of the `failed` variant's
 *                      `source='legacy'` escape hatch. Pair with `ownerUserId`
 *                      (the logged-in allocator) so the RLS-bound wizard reads
 *                      resolve (Ph91 owner-match lesson).
 * @param opts.mtm     `"available"` (default) → a complete `mark_to_market`
 *                      basis object. `"gated"` → OMIT `mark_to_market` and stamp
 *                      `data_quality_flags.mtm_gated_reason`
 *                      (`unsmoothed_options_book`, a closed-set reason key from
 *                      factsheet/types.ts:497).
 */
export async function seedCompositeStrategy(opts?: {
  name?: string;
  variant?: "published" | "failed" | "resumable";
  mtm?: "available" | "gated";
  ownerUserId?: string;
}): Promise<{
  strategyId: string;
  ownerUserId: string;
  memberApiKeyIds: string[];
}> {
  const admin = getAdmin();
  const variant = opts?.variant ?? "published";
  const mtm = opts?.mtm ?? "available";

  // 1. Owner user + profile — mirrors seedStrategyWithHistory:377-395.
  //    When `ownerUserId` is supplied (e.g. the logged-in allocator, whose
  //    profile seedTestAllocator already upserted) reuse it and SKIP both the
  //    createUser and the profiles upsert — the composite must be owned by that
  //    user so the RLS-bound wizard reads (strategy_keys / csv_daily_returns,
  //    owner-only, no published exemption) resolve. When absent, self-create a
  //    fresh owner (the render-spec caller relies on this).
  let ownerUserId: string;
  if (opts?.ownerUserId) {
    ownerUserId = opts.ownerUserId;
  } else {
    const ownerEmail = `e2e-composite-owner-${uniqueSuffix(6)}@example.test`;
    const { data: ownerData, error: ownerError } =
      await admin.auth.admin.createUser({
        email: ownerEmail,
        password: `composite-${uniqueSuffix(8)}`,
        email_confirm: true,
      });
    if (ownerError || !ownerData.user) {
      throw new Error(
        `[seed] seedCompositeStrategy (owner) failed: ${ownerError?.message ?? "no user"}`,
      );
    }
    ownerUserId = ownerData.user.id;
    const { error: pErr } = await admin
      .from("profiles")
      .upsert({ id: ownerUserId, display_name: ownerEmail }, { onConflict: "id" });
    if (pErr)
      throw new Error(
        `[seed] seedCompositeStrategy (profile) failed: ${pErr.message}`,
      );
  }

  // 2. strategies row. A composite carries api_key_id = NULL (the single-key
  //    link is never set — add-key/route.ts DIVERGENCE (1)). `published` for the
  //    default variant; the `failed` AND `resumable` variants stay at the SAME
  //    pre-publish `draft` status the composite add-key RPC inserts
  //    (20260710180000_wizard_composite.sql:118). `returns_denominator_config`
  //    left SQL NULL (geometric mainline; the render spec asserts the persisted
  //    headline, config-independent — PATTERNS §1).
  //
  //    (status, source) matrix — the two together decide resume-eligibility:
  //      published → ("published", "wizard"): terminal, never matched by the
  //        wizard's `.eq("status","draft")` resume query, so `source` is moot.
  //      failed    → ("draft", "legacy"): a draft-shaped #338 failed-gate target
  //        that is DELIBERATELY out of resume — `source='legacy'` (a valid CHECK
  //        value: legacy/wizard/admin_import) keeps it OUT of the wizard's
  //        `.eq("source","wizard").eq("status","draft")` query
  //        (strategies/new/wizard/page.tsx:85-86), which would otherwise hydrate
  //        WizardClient's initialDraft and suppress the fresh connect step (the
  //        `multi-add-key` ghost affordance), timing out the #338 walk.
  //      resumable → ("draft", "wizard"): the EXACT OPPOSITE intent of `failed`
  //        (Plan 94-05) — an in-progress wizard onboarding the walking user MUST
  //        resume. draft + wizard is precisely what the resume query matches, so
  //        WizardClient inits step "sync_preview" (WizardClient.tsx:143-144).
  const name = opts?.name ?? `e2e-composite-${uniqueSuffix(6)}`;
  const { data: strategy, error: sErr } = await admin
    .from("strategies")
    .insert({
      user_id: ownerUserId,
      name,
      // published → "published"; failed AND resumable → the pre-publish "draft".
      status: variant === "published" ? "published" : "draft",
      benchmark: "BTC",
      supported_exchanges: ["deribit"],
      strategy_types: ["spot"],
      subtypes: [],
      markets: ["BTC"],
      // Only the `failed` variant escapes resume via source='legacy'; published
      // (terminal) and resumable (draft, in-progress) both keep 'wizard'.
      source: variant === "failed" ? "legacy" : "wizard",
    })
    .select("id")
    .single();
  if (sErr || !strategy) {
    throw new Error(`[seed] seedCompositeStrategy (strategy) failed: ${sErr?.message}`);
  }
  const strategyId = strategy.id as string;

  // 3. THREE api_keys rows — mirrors seedAllocatorBook:600-610 exactly. The ONLY
  //    ciphertext-shaped literal is the placeholder idiom (no real credential).
  const memberApiKeyIds: string[] = [];
  const memberLabels: string[] = [];
  for (const w of COMPOSITE_WINDOWS) {
    const label = `e2e-composite-key-${w.seq}-${uniqueSuffix(6)}`;
    const keyId = await insertApiKeyViaRpc(admin, {
      userId: ownerUserId,
      exchange: "deribit",
      label,
      apiKeyEncrypted: "e2e-placeholder-ciphertext",
    }).catch((e: unknown) => {
      throw new Error(
        `[seed] seedCompositeStrategy (api_key seq ${w.seq}) failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
    memberApiKeyIds.push(keyId);
    memberLabels.push(label);
  }

  // 4. THREE strategy_keys member rows — clean sequential-handoff windows
  //    (keyWindowsSchema.test.ts:145-153): adjacent half-open boundaries, last
  //    open-ended. `owner_id` is NOT NULL (strategy_keys migration:34).
  const memberRows = COMPOSITE_WINDOWS.map((w, i) => ({
    strategy_id: strategyId,
    api_key_id: memberApiKeyIds[i],
    owner_id: ownerUserId,
    window_start: w.start,
    window_end: w.end,
    seq: w.seq,
  }));
  const { error: mErr } = await admin.from("strategy_keys").insert(memberRows);
  if (mErr) {
    throw new Error(`[seed] seedCompositeStrategy (strategy_keys) failed: ${mErr.message}`);
  }

  // 5. The SPARSE honest series (csv_daily_returns): one row per covered day,
  //    gap days ABSENT (never zero-filled), spanning the three windows. Kept
  //    small (~28 rows), NOT Zavara-length — the headline the specs assert is
  //    the PERSISTED analytics row, not a recompute.
  const coveredDays = eachUtcDay(
    COMPOSITE_WINDOWS[0].start,
    COMPOSITE_SERIES_END_EXCLUSIVE,
  ).filter((d) => !COMPOSITE_GAP_DAYS.has(d));
  const csvRows = coveredDays.map((date, i) => ({
    strategy_id: strategyId,
    date,
    daily_return: Math.sin(i / 6) * 0.01, // deterministic, finite, no RNG
  }));
  const { error: cErr } = await admin
    .from("csv_daily_returns")
    .insert(csvRows);
  if (cErr) {
    throw new Error(`[seed] seedCompositeStrategy (csv_daily_returns) failed: ${cErr.message}`);
  }

  // 6. data_quality_flags coverage mask (DEFAULT_DQ shape, render test :116-125):
  //    per_key derived from the SAME covered days so it stays consistent with the
  //    sparse series; one real gap span + matching gap_day_count; overlap [].
  const perKey = COMPOSITE_WINDOWS.map((w) => {
    const inWindow = coveredDays.filter(
      (d) => d >= w.start && (w.end === null || d < w.end),
    );
    return {
      seq: w.seq,
      first_day: inWindow[0],
      last_day: inWindow[inWindow.length - 1],
      n_days: inWindow.length,
    };
  });
  const dataQualityFlags: Record<string, unknown> = {
    composite: true,
    per_key: perKey,
    gap_spans: [{ start: "2025-01-06", end: "2025-01-07" }],
    gap_day_count: 2,
    overlap_days: [],
  };
  if (mtm === "gated") {
    // Closed-set reason key (factsheet/types.ts:497) → the F2/M-1 MTM gate
    // renders the disabled-copy instead of an MTM basis.
    dataQualityFlags.mtm_gated_reason = "unsmoothed_options_book";
  }

  // 7. metrics_json_by_basis — a jsonb OBJECT (never JSON null; Phase-85 CHECK).
  //    cash_settlement carries every BASIS_KPI_MAP serverKey (finite) so
  //    hasBasisHeadline passes and composite-read-path.ts:87 renders. mtm
  //    "available" → also a complete mark_to_market object; "gated" → omitted.
  const metricsJsonByBasis: Record<string, Record<string, number>> = {
    cash_settlement: { ...CASH_BASIS_SCALARS },
  };
  if (mtm === "available") {
    metricsJsonByBasis.mark_to_market = { ...MTM_BASIS_SCALARS };
  }

  // 8. strategy_analytics row — mirrors defaultAnalyticsRow (render test
  //    :127-143) column-for-column. `failed` variant additionally stamps
  //    computation_status:"failed" + a computation_error NAMING the offending
  //    member (render test :423-427 shape) and the strategy stays NOT published.
  const analyticsRow: Record<string, unknown> = {
    strategy_id: strategyId,
    computation_status: variant === "failed" ? "failed" : "complete",
    cagr: CASH_BASIS_SCALARS.cagr,
    sharpe: CASH_BASIS_SCALARS.sharpe,
    sortino: CASH_BASIS_SCALARS.sortino,
    max_drawdown: ZAVARA_MAX_DRAWDOWN,
    volatility: CASH_BASIS_SCALARS.volatility,
    cumulative_return: ZAVARA_CUM_RETURN,
    sparkline_returns: [0.01, -0.02, 0.03, 0.01, -0.005, 0.015],
    metrics_json_by_basis: metricsJsonByBasis,
    data_quality_flags: dataQualityFlags,
    computed_at: "2026-07-01T00:00:00.000Z",
  };
  if (variant === "failed") {
    // Name the seq-2 member (mirrors the worker's scrubbed stamp shape) so the
    // wizard failed gate can echo the offending key label (#338).
    analyticsRow.computation_error = `${memberLabels[1]} (deribit) failed to reconstruct: upstream geo-blocked`;
  } else {
    // 142.2 / MT5-12 — a SUCCESSFUL stitch stamps its completeness verdict, so
    // this fixture must too. `run_stitch_composite_job` writes
    // `series_completeness` on the headline upsert (job_worker.py), and since
    // 142.2 BOTH gate consumers (wizard preview and admin approve) require a
    // POSITIVE verdict on the daily-returns branch — a composite has zero
    // trades by construction, so that branch is its only route through.
    //
    // ⚠️ Omitting this is not "neutral fixture data", it is a row no producer
    // emits: the wizard correctly refuses it and `wizard-use-this-key` never
    // renders. That is what this seed reproduced before the stamp was added.
    // The NULL-verdict case is deliberately covered ELSEWHERE, as a unit test
    // (SyncPreviewStep.composite.render.test.tsx) asserting the button is
    // ABSENT — so weakening the gate to keep this e2e green would delete a real
    // safety property and contradict that test.
    //
    // The `failed` variant above deliberately leaves the column ABSENT, which is
    // also faithful: the stitch failure arm omits it so a previously-stamped
    // verdict survives the upsert, and `computation_status='failed'` blocks the
    // gate anyway.
    analyticsRow.series_completeness = "composite_stitched";
  }
  const { error: aErr } = await admin
    .from("strategy_analytics")
    .insert(analyticsRow);
  if (aErr) {
    throw new Error(`[seed] seedCompositeStrategy (strategy_analytics) failed: ${aErr.message}`);
  }

  return { strategyId, ownerUserId, memberApiKeyIds };
}

// ---------------------------------------------------------------------------
// Plan 122-04 / SFOX-09 — the ONE connected-sFOX fixture (badge + tag e2e).
// ---------------------------------------------------------------------------

/**
 * The phase-119 SFOX-04 constraint-widening migration. Named in the fail-loud
 * message below so a missing precondition is unambiguous — never a bare 23514.
 */
const SFOX_BOUNDARY_MIGRATION =
  "supabase/migrations/20260718182056_sfox_exchange_boundary_checks.sql";

/**
 * 138-03 (MT5UI-02): the mt5 twin of the SFOX-04 widen — the migration that
 * widens the exchange/source boundary CHECKs to admit 'mt5'. Named in the mt5
 * fail-loud message so a missing precondition on the TEST project is
 * unambiguous — never a bare 23514.
 */
const MT5_BOUNDARY_MIGRATION =
  "supabase/migrations/20260723172032_mt5_exchange_boundary_checks.sql";

/**
 * True when a PostgREST error is a `23514` CHECK violation on one of the
 * exchange/source boundary constraints a venue's boundary-widen migration
 * widens. We match on the SQLSTATE (`23514` = check_violation) AND the
 * constraint/message text (generic "exchange"/"source" OR the venue token) so
 * an unrelated 23514 (e.g. a future check on another column) is NOT
 * misattributed to the venue precondition. (138-03: parameterized over `venue`
 * — the sfox + mt5 detectors are thin wrappers so both call-site behaviours
 * stay byte-identical.)
 */
function isExchangeBoundaryViolation(
  err: {
    code?: string;
    message?: string;
    details?: string;
  } | null,
  venue: string,
): boolean {
  if (!err || err.code !== "23514") return false;
  const haystack = `${err.message ?? ""} ${err.details ?? ""}`.toLowerCase();
  return (
    haystack.includes("exchange") ||
    haystack.includes("source") ||
    haystack.includes(venue)
  );
}

/**
 * Shared fail-loud thrower — names the venue's constraint-widening migration as
 * the missing precondition. Parameterized so the sfox + mt5 seeds emit the same
 * shape; the per-venue wrappers below pin the exact wording (the sfox message
 * stays byte-identical to its pre-138-03 form).
 */
function throwExchangePreconditionError(
  ctx: {
    seedFn: string;
    venue: string;
    migration: string;
    label: string;
    seedLabel: string;
  },
  where: string,
  err: { message?: string } | null,
): never {
  throw new Error(
    `[seed] ${ctx.seedFn}: ${where} rejected '${ctx.venue}' with a 23514 CHECK ` +
      `violation — the ${ctx.label} constraint-widening migration (${ctx.migration}) ` +
      `is NOT applied on this Supabase project. Apply it to the TEST project ` +
      `(qmnijlgmdhviwzwfyzlc) before running the ${ctx.seedLabel} seed. Raw error: ` +
      `${err?.message ?? String(err)}`,
  );
}

/**
 * True when a PostgREST error is a `23514` CHECK violation on one of the
 * exchange/source boundary constraints the SFOX-04 migration widens.
 */
function isSfoxBoundaryViolation(err: {
  code?: string;
  message?: string;
  details?: string;
} | null): boolean {
  return isExchangeBoundaryViolation(err, "sfox");
}

/** Fail loud, naming the phase-119 SFOX-04 migration as the missing precondition. */
function throwSfoxPreconditionError(
  where: string,
  err: { message?: string } | null,
): never {
  throwExchangePreconditionError(
    {
      seedFn: "seedSfoxVerifiedStrategy",
      venue: "sfox",
      migration: SFOX_BOUNDARY_MIGRATION,
      label: "phase-119 SFOX-04",
      seedLabel: "sfox-badge",
    },
    where,
    err,
  );
}

/**
 * True when a PostgREST error is a `23514` CHECK violation on one of the
 * exchange/source boundary constraints the mt5 boundary-widen migration widens.
 */
function isMt5BoundaryViolation(err: {
  code?: string;
  message?: string;
  details?: string;
} | null): boolean {
  return isExchangeBoundaryViolation(err, "mt5");
}

/** Fail loud, naming the mt5 boundary-widen migration as the missing precondition. */
function throwMt5PreconditionError(
  where: string,
  err: { message?: string } | null,
): never {
  throwExchangePreconditionError(
    {
      seedFn: "seedMt5VerifiedStrategy",
      venue: "mt5",
      migration: MT5_BOUNDARY_MIGRATION,
      label: "phase-135 / 138-03 mt5",
      seedLabel: "mt5-badge",
    },
    where,
    err,
  );
}

export interface SeededSfoxVerifiedStrategy {
  /** Owner ("both" role): owns BOTH the manager /strategies/[id]/edit surface AND the allocator surfaces. */
  owner: SeededAllocator;
  /** A separate admin-elevated session (profiles.is_admin = TRUE) for the admin leg. */
  admin: SeededAllocator;
  strategyId: string;
  apiKeyId: string;
  /** The strategy `name` (unique per seed) — pass to cleanupSfoxVerifiedStrategy / cleanupStrategiesByNamePrefix. */
  namePrefix: string;
}

/**
 * Seed ONE connected-sFOX strategy for e2e/sfox-badge.spec.ts (SFOX-09):
 *
 *   - an owner ("both" role) — one user sweeps the manager edit page AND the
 *     allocator/browse surfaces with no requireRolePage redirect;
 *   - a SEPARATE admin-elevated user (is_admin) for the admin-review leg;
 *   - an `api_keys` row with `exchange='sfox'` owned by the owner (drives the
 *     "SFOX" mono tag in ApiKeyManager on /strategies/[id]/edit — 122-01);
 *   - a `published` `strategies` row owned by the owner, `source='sfox'`,
 *     `api_key_id` linked to the sfox key (since Phase 170.6.1.1 the
 *     browse-page VerifiedBadge follows the public trust tier,
 *     `trust_tier = api_verified` from `get_published_trust_signals`, because
 *     public rows no longer carry `api_key_id`; the link stays because owner
 *     surfaces and the key-scope badge read it),
 *     with enough analytics to render the public factsheet;
 *   - a `strategy_analytics` row (`computation_status='complete'`);
 *   - a `strategy_verifications` row `{ source:'sfox', trust_tier:'api_verified' }`
 *     — the row getStrategyDetail / getPublicStrategyDetail project onto
 *     `strategy.trust_tier` to drive VerifiedBadge ("Verified") + TrustTierLabel
 *     ("API verified").
 *
 * The two sfox-bearing inserts (api_keys.exchange, strategy_verifications.source)
 * — and the strategies.source insert — are wrapped in the SFOX-04 fail-loud
 * translation: a 23514 on any of them throws a message naming the phase-119
 * migration instead of surfacing a confusing bare postgres error.
 *
 * Prod-safety: EVERY mutation routes through the single `getAdmin()` client
 * (:48-64), whose `assertNotProductionSupabaseUrl` + service-role assertions
 * fire before any write — this helper can only ever touch the TEST project. The
 * only ciphertext-shaped literal is the existing gitleaks-safe
 * `"e2e-placeholder-ciphertext"` idiom; no real credential.
 *
 * Cleanup is the caller's responsibility via `cleanupSfoxVerifiedStrategy` in
 * afterAll (mirrors the composite spec's teardown idiom).
 *
 * @param opts.name strategy name (default `e2e-sfox-verified-<suffix>`; keep a
 *                   unique prefix so cleanupStrategiesByNamePrefix collects it).
 */
export async function seedSfoxVerifiedStrategy(opts?: {
  name?: string;
}): Promise<SeededSfoxVerifiedStrategy> {
  const admin = getAdmin();

  // 1. Owner ("both") + a separate admin-elevated reviewer. seedTestAllocator
  //    upserts each profile verified (and is_admin for the admin), so both
  //    clear the universal approval gate.
  const owner = await seedTestAllocator({ role: "both" });
  const adminUser = await seedTestAllocator({ role: "both", isAdmin: true });

  // 2. sfox api_keys row owned by the owner (placeholder ciphertext — no DB
  //    INSERT trigger rejects it; see seedAllocatorBook:600-610). Fail loud on
  //    the SFOX-04 miss (api_keys_exchange_check).
  const apiKeyLabel = `e2e-sfox-key-${uniqueSuffix(6)}`;
  // The helper's thrown Error carries the PostgREST code and details, so the
  // boundary probe below sees what it saw on the direct insert.
  const apiKeyId = await insertApiKeyViaRpc(admin, {
    userId: owner.userId,
    exchange: "sfox",
    label: apiKeyLabel,
    apiKeyEncrypted: "e2e-placeholder-ciphertext",
  }).catch((e: unknown) => {
    const kErr = e as { code?: string; message?: string; details?: string };
    if (isSfoxBoundaryViolation(kErr)) {
      throwSfoxPreconditionError("api_keys.exchange", kErr);
    }
    throw new Error(`[seed] seedSfoxVerifiedStrategy (api_key) failed: ${kErr.message}`);
  });

  // 3. Published strategy owned by the owner, linked to the sfox key,
  //    source='sfox'. Deterministic 120d date window so the factsheet analytics
  //    render (no RNG). Fail loud on the SFOX-04 miss (strategies_source_check).
  const name = opts?.name ?? `e2e-sfox-verified-${uniqueSuffix(6)}`;
  const days = 120;
  const anchorMs = Date.now();
  const startDate = new Date(anchorMs - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { data: strategy, error: sErr } = await admin
    .from("strategies")
    .insert({
      user_id: owner.userId,
      name,
      status: "published",
      source: "sfox",
      api_key_id: apiKeyId,
      benchmark: "BTC",
      start_date: startDate,
      supported_exchanges: ["sfox"],
      strategy_types: ["spot"],
      subtypes: [],
      markets: ["BTC"],
    })
    .select("id")
    .single();
  if (sErr || !strategy) {
    if (isSfoxBoundaryViolation(sErr)) {
      throwSfoxPreconditionError("strategies.source", sErr);
    }
    throw new Error(`[seed] seedSfoxVerifiedStrategy (strategy) failed: ${sErr?.message}`);
  }
  const strategyId = strategy.id as string;

  // 4. strategy_analytics row (complete) — a compact but sufficient shape for
  //    the public factsheet + browse page to render (both require
  //    result.analytics). Deterministic sin() series, no RNG.
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(anchorMs - (days - i) * 86_400_000).toISOString().slice(0, 10),
    value: 1 + Math.sin(i / 30) * 0.05 * (i / days),
  })).slice(1); // 155.2-15: drop the 1.0 base point the writer never stores (see the first seeder)
  const { error: aErr } = await admin.from("strategy_analytics").insert({
    strategy_id: strategyId,
    computation_status: "complete",
    computed_at: new Date().toISOString(),
    benchmark: "BTC",
    returns_series: series,
    cumulative_return: series[series.length - 1].value - 1,
    cagr: 0.12,
    sharpe: 1.4,
    sortino: 1.8,
    max_drawdown: -0.08,
    volatility: 0.18,
    sparkline_returns: [0.01, -0.02, 0.03, 0.01, -0.005, 0.015],
  });
  if (aErr) {
    throw new Error(`[seed] seedSfoxVerifiedStrategy (analytics) failed: ${aErr.message}`);
  }

  // 5. strategy_verifications row → source='sfox', trust_tier='api_verified'.
  //    getPublicStrategyDetail / getStrategyDetail project the most-recent
  //    verification's trust_tier onto strategy.trust_tier (queries.ts:303-324),
  //    which drives VerifiedBadge ("Verified") + TrustTierLabel ("API verified").
  //    Fail loud on the SFOX-04 miss (strategy_verifications_source_check).
  const { error: vErr } = await admin.from("strategy_verifications").insert({
    strategy_id: strategyId,
    // wizard_session_id is NOT NULL (migration 093 STEP 1); a fresh uuid is
    // fine — Phase 15 left it un-uniqued.
    wizard_session_id: crypto.randomUUID(),
    status: "validated",
    trust_tier: "api_verified",
    // flow_type CHECK admits teaser/onboard/internal_report/csv/resync; a
    // key-connect verify is an 'onboard'.
    flow_type: "onboard",
    source: "sfox",
  });
  if (vErr) {
    if (isSfoxBoundaryViolation(vErr)) {
      throwSfoxPreconditionError("strategy_verifications.source", vErr);
    }
    throw new Error(`[seed] seedSfoxVerifiedStrategy (verification) failed: ${vErr.message}`);
  }

  return {
    owner,
    admin: adminUser,
    strategyId,
    apiKeyId,
    namePrefix: name,
  };
}

/**
 * Teardown for seedSfoxVerifiedStrategy. Deletes the strategy by its unique
 * name (strategy_analytics + strategy_verifications cascade via their FK
 * ON DELETE CASCADE), then the sfox api_key (which does NOT cascade from
 * strategies — the strategy delete first drops the api_key_id reference).
 * Best-effort: failures log and return, matching cleanupStrategiesByNamePrefix.
 * The seeded users are intentionally left around (the file's convention).
 */
export async function cleanupSfoxVerifiedStrategy(
  seeded: Pick<SeededSfoxVerifiedStrategy, "namePrefix" | "apiKeyId">,
): Promise<void> {
  const admin = getAdmin();
  await cleanupStrategiesByNamePrefix(seeded.namePrefix);
  const { error } = await admin.from("api_keys").delete().eq("id", seeded.apiKeyId);
  if (error) {
    console.warn(
      `[seed] cleanupSfoxVerifiedStrategy api_key delete failed (non-fatal): ${error.message}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 138-03 (MT5UI-02) — connected-MT5 badge + tag seed (clone of the sfox trio).
//
// Proves the provenance-blind trust_tier projection rides MT5: a seeded
// api_verified MT5-backed strategy renders the shipped VerifiedBadge /
// TrustTierLabel (ZERO visual change) for owner/allocator/admin/anon, and the
// owner edit surface renders the real "MT5" mono tag (138-03 Task 1). MT5 =
// forex/CFD, but this seeds a BADGE-rendering proof, not an economics oracle —
// the √252 vs √365 divergence is Phase 136's and gated there, so the fixture
// keeps the sfox seed's BTC/spot shape verbatim (no invented forex analytics,
// no-invented-data). Every mutation routes through the same getAdmin() client
// (assertNotProductionSupabaseUrl fires before any write — TEST project only);
// the only ciphertext-shaped literal is the gitleaks-safe placeholder idiom.
// ---------------------------------------------------------------------------

export interface SeededMt5VerifiedStrategy {
  /** Owner ("both" role): owns BOTH the manager /strategies/[id]/edit surface AND the allocator surfaces. */
  owner: SeededAllocator;
  /** A separate admin-elevated session (profiles.is_admin = TRUE) for the admin leg. */
  admin: SeededAllocator;
  strategyId: string;
  apiKeyId: string;
  /** The strategy `name` (unique per seed) — pass to cleanupMt5VerifiedStrategy / cleanupStrategiesByNamePrefix. */
  namePrefix: string;
}

/**
 * Seed ONE connected-MT5 strategy for e2e/mt5-badge.spec.ts (138-03 / MT5UI-02),
 * a line-for-line clone of seedSfoxVerifiedStrategy with exchange/source 'mt5',
 * supported_exchanges ['mt5'], and 'e2e-mt5-…' labels/prefixes:
 *
 *   - an owner ("both" role) sweeping the manager edit page AND the
 *     allocator/browse surfaces with no requireRolePage redirect;
 *   - a SEPARATE admin-elevated user (is_admin) for the admin-review leg;
 *   - an `api_keys` row with `exchange='mt5'` owned by the owner (drives the
 *     "MT5" mono tag in ApiKeyManager on /strategies/[id]/edit — 138-03 Task 1);
 *   - a `published` `strategies` row owned by the owner, `source='mt5'`,
 *     `api_key_id` linked (since Phase 170.6.1.1 the browse-page
 *     VerifiedBadge follows the public trust tier, `trust_tier = api_verified`
 *     from `get_published_trust_signals`, because public rows no longer carry
 *     `api_key_id`; the link stays because owner surfaces and the key-scope
 *     badge read it), with enough analytics to render the factsheet;
 *   - a `strategy_analytics` row (`computation_status='complete'`);
 *   - a `strategy_verifications` row `{ source:'mt5', trust_tier:'api_verified' }`
 *     — projected onto `strategy.trust_tier` to drive VerifiedBadge +
 *     TrustTierLabel.
 *
 * The mt5-bearing inserts are wrapped in the mt5 boundary-widen fail-loud
 * translation: a 23514 throws a message naming the 20260723172032 migration
 * instead of a bare postgres error.
 *
 * @param opts.name strategy name (default `e2e-mt5-verified-<suffix>`; keep a
 *                   unique prefix so cleanupStrategiesByNamePrefix collects it).
 */
export async function seedMt5VerifiedStrategy(opts?: {
  name?: string;
}): Promise<SeededMt5VerifiedStrategy> {
  const admin = getAdmin();

  // 1. Owner ("both") + a separate admin-elevated reviewer.
  const owner = await seedTestAllocator({ role: "both" });
  const adminUser = await seedTestAllocator({ role: "both", isAdmin: true });

  // 2. mt5 api_keys row owned by the owner (placeholder ciphertext). Fail loud
  //    on the mt5 boundary-widen miss (api_keys_exchange_check).
  const apiKeyLabel = `e2e-mt5-key-${uniqueSuffix(6)}`;
  const apiKeyId = await insertApiKeyViaRpc(admin, {
    userId: owner.userId,
    exchange: "mt5",
    label: apiKeyLabel,
    apiKeyEncrypted: "e2e-placeholder-ciphertext",
  }).catch((e: unknown) => {
    const kErr = e as { code?: string; message?: string; details?: string };
    if (isMt5BoundaryViolation(kErr)) {
      throwMt5PreconditionError("api_keys.exchange", kErr);
    }
    throw new Error(`[seed] seedMt5VerifiedStrategy (api_key) failed: ${kErr.message}`);
  });

  // 3. Published strategy owned by the owner, linked to the mt5 key,
  //    source='mt5'. Deterministic 120d date window so the factsheet analytics
  //    render (no RNG). Fail loud on the boundary-widen miss (strategies_source_check).
  //    Fixture shape (BTC/spot) matches the sfox seed deliberately — this is a
  //    badge proof, not a forex economics oracle (no-invented-data).
  const name = opts?.name ?? `e2e-mt5-verified-${uniqueSuffix(6)}`;
  const days = 120;
  const anchorMs = Date.now();
  const startDate = new Date(anchorMs - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { data: strategy, error: sErr } = await admin
    .from("strategies")
    .insert({
      user_id: owner.userId,
      name,
      status: "published",
      source: "mt5",
      api_key_id: apiKeyId,
      benchmark: "BTC",
      start_date: startDate,
      supported_exchanges: ["mt5"],
      strategy_types: ["spot"],
      subtypes: [],
      markets: ["BTC"],
    })
    .select("id")
    .single();
  if (sErr || !strategy) {
    if (isMt5BoundaryViolation(sErr)) {
      throwMt5PreconditionError("strategies.source", sErr);
    }
    throw new Error(`[seed] seedMt5VerifiedStrategy (strategy) failed: ${sErr?.message}`);
  }
  const strategyId = strategy.id as string;

  // 4. strategy_analytics row (complete) — deterministic sin() series, no RNG.
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(anchorMs - (days - i) * 86_400_000).toISOString().slice(0, 10),
    value: 1 + Math.sin(i / 30) * 0.05 * (i / days),
  })).slice(1); // 155.2-15: drop the 1.0 base point the writer never stores (see the first seeder)
  const { error: aErr } = await admin.from("strategy_analytics").insert({
    strategy_id: strategyId,
    computation_status: "complete",
    computed_at: new Date().toISOString(),
    benchmark: "BTC",
    returns_series: series,
    cumulative_return: series[series.length - 1].value - 1,
    cagr: 0.12,
    sharpe: 1.4,
    sortino: 1.8,
    max_drawdown: -0.08,
    volatility: 0.18,
    sparkline_returns: [0.01, -0.02, 0.03, 0.01, -0.005, 0.015],
  });
  if (aErr) {
    throw new Error(`[seed] seedMt5VerifiedStrategy (analytics) failed: ${aErr.message}`);
  }

  // 5. strategy_verifications row → source='mt5', trust_tier='api_verified'.
  //    Projected onto strategy.trust_tier → VerifiedBadge + TrustTierLabel.
  //    Fail loud on the boundary-widen miss (strategy_verifications_source_check).
  const { error: vErr } = await admin.from("strategy_verifications").insert({
    strategy_id: strategyId,
    wizard_session_id: crypto.randomUUID(),
    status: "validated",
    trust_tier: "api_verified",
    flow_type: "onboard",
    source: "mt5",
  });
  if (vErr) {
    if (isMt5BoundaryViolation(vErr)) {
      throwMt5PreconditionError("strategy_verifications.source", vErr);
    }
    throw new Error(`[seed] seedMt5VerifiedStrategy (verification) failed: ${vErr.message}`);
  }

  return {
    owner,
    admin: adminUser,
    strategyId,
    apiKeyId,
    namePrefix: name,
  };
}

/**
 * Teardown for seedMt5VerifiedStrategy — mirrors cleanupSfoxVerifiedStrategy:
 * delete the strategy by unique name (analytics + verifications cascade), then
 * the mt5 api_key. Best-effort; the seeded users are intentionally left around.
 */
export async function cleanupMt5VerifiedStrategy(
  seeded: Pick<SeededMt5VerifiedStrategy, "namePrefix" | "apiKeyId">,
): Promise<void> {
  const admin = getAdmin();
  await cleanupStrategiesByNamePrefix(seeded.namePrefix);
  const { error } = await admin.from("api_keys").delete().eq("id", seeded.apiKeyId);
  if (error) {
    console.warn(
      `[seed] cleanupMt5VerifiedStrategy api_key delete failed (non-fatal): ${error.message}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Phase 200 gap closure (plan 13) - the one-key panel seed.
//
// The strategy edit page's one-key panel (`Change key…`, the confirm, Resync,
// the Profile link) only renders for a signed-in manager who OWNS a strategy
// with a linked key, and `Change key…` only shows when the account holds a
// SECOND key. This seeds exactly that and nothing more: a manager-only user,
// one private strategy linked to key A, and a spare key B on the same account.
// Every mutation routes through getAdmin(), so the production-URL and
// service-role assertions fire before any write; the only ciphertext-shaped
// literal is the gitleaks-safe placeholder idiom, no real credential.
// ---------------------------------------------------------------------------

export interface SeededManagerKeyPanel {
  manager: SeededAllocator;
  strategyId: string;
  strategyName: string;
  linkedKey: { id: string; label: string };
  spareKey: { id: string; label: string };
  /** Present only when the seed was given a `disconnectedLabel`. */
  disconnectedKey?: { id: string; label: string };
}

/**
 * Seed a manager-only user who owns one private strategy linked to a key, plus
 * a second key on the same account (the picker's only candidate). With
 * `disconnectedLabel` it also inserts a disconnected key (one day ago), which
 * the Profile API keys tab lists under Disconnected.
 *
 * The strategy name and the two key labels are short and fixed on purpose. Each
 * seed mints its own user, so the fixed strings never collide with another
 * run's, and the plan that measures label truncation at 320px needs labels it
 * can predict. Override them per call when a test needs other text.
 */
export async function seedManagerKeyPanel(opts?: {
  strategyName?: string;
  linkedLabel?: string;
  spareLabel?: string;
  disconnectedLabel?: string;
  /** Written into the LINKED key's `sync_status` (default: the column default). */
  linkedSyncStatus?: string;
  /** Written into the LINKED key's `sync_error` (the helper line for status `error`). */
  linkedSyncError?: string;
}): Promise<SeededManagerKeyPanel> {
  const admin = getAdmin();
  const manager = await seedTestAllocator({ role: "manager" });
  const strategyName = opts?.strategyName ?? "Key panel alpha";
  const linkedLabel = opts?.linkedLabel ?? "Binance main";
  const spareLabel = opts?.spareLabel ?? "OKX second";
  // Rows created so far. A seed that throws partway deletes them before it
  // rethrows, so the caller (which never receives the half-built result)
  // cannot leak them (SFH-G2).
  const createdKeyIds: string[] = [];
  let createdStrategyId: string | undefined;
  try {
    const linkedExtras: Record<string, unknown> = {
      ...(opts?.linkedSyncStatus !== undefined
        ? { sync_status: opts.linkedSyncStatus }
        : {}),
      ...(opts?.linkedSyncError !== undefined
        ? { sync_error: opts.linkedSyncError }
        : {}),
    };
    const linkedId = await insertApiKeyViaRpc(admin, {
      userId: manager.userId,
      exchange: "binance",
      label: linkedLabel,
      apiKeyEncrypted: "e2e-placeholder-ciphertext",
      extras: linkedExtras,
    }).catch((e: unknown) => {
      throw new Error(
        `[seed] seedManagerKeyPanel (linked api_key) failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
    createdKeyIds.push(linkedId);

    const spareId = await insertApiKeyViaRpc(admin, {
      userId: manager.userId,
      exchange: "okx",
      label: spareLabel,
      apiKeyEncrypted: "e2e-placeholder-ciphertext",
    }).catch((e: unknown) => {
      throw new Error(
        `[seed] seedManagerKeyPanel (spare api_key) failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
    createdKeyIds.push(spareId);

    const { data: strategy, error: sErr } = await admin
      .from("strategies")
      .insert({
        user_id: manager.userId,
        name: strategyName,
        status: "private",
        source: "wizard",
        api_key_id: linkedId,
        benchmark: "BTC",
        supported_exchanges: ["binance"],
        strategy_types: ["spot"],
        subtypes: [],
        markets: ["BTC"],
      })
      .select("id")
      .single();
    if (sErr || !strategy) {
      throw new Error(
        `[seed] seedManagerKeyPanel (strategy) failed: ${sErr?.message ?? "no row"}`,
      );
    }
    createdStrategyId = strategy.id as string;

    let disconnectedKey: { id: string; label: string } | undefined;
    if (opts?.disconnectedLabel) {
      const goneId = await insertApiKeyViaRpc(admin, {
        userId: manager.userId,
        exchange: "bybit",
        label: opts.disconnectedLabel,
        apiKeyEncrypted: "e2e-placeholder-ciphertext",
        extras: {
          is_active: false,
          disconnected_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        },
      }).catch((e: unknown) => {
        throw new Error(
          `[seed] seedManagerKeyPanel (disconnected api_key) failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      });
      createdKeyIds.push(goneId);
      disconnectedKey = { id: goneId, label: opts.disconnectedLabel };
    }

    return {
      manager,
      strategyId: strategy.id as string,
      strategyName,
      linkedKey: { id: linkedId, label: linkedLabel },
      spareKey: { id: spareId, label: spareLabel },
      ...(disconnectedKey ? { disconnectedKey } : {}),
    };
  } catch (seedError) {
    // Strategy first (it references the linked key), then the keys. A failed
    // rollback delete is reported beside the seed error, never swallowed.
    const rollbackErrors: string[] = [];
    if (createdStrategyId) {
      const { error } = await admin.from("strategies").delete().eq("id", createdStrategyId);
      if (error) rollbackErrors.push(`strategy ${createdStrategyId}: ${error.message}`);
    }
    for (const id of createdKeyIds) {
      const { error } = await admin.from("api_keys").delete().eq("id", id);
      if (error) rollbackErrors.push(`api_key ${id}: ${error.message}`);
    }
    if (rollbackErrors.length > 0) {
      const reason = seedError instanceof Error ? seedError.message : String(seedError);
      throw new Error(
        `${reason} (rollback of the partial seed also failed: ${rollbackErrors.join("; ")})`,
      );
    }
    throw seedError;
  }
}

/**
 * Service-role read of one strategy's `api_key_id`. It THROWS on a read error
 * or a missing row, so a failed read can never pass as "unchanged".
 */
export async function readStrategyApiKeyId(
  strategyId: string,
): Promise<string | null> {
  const admin = getAdmin();
  const { data, error } = await admin
    .from("strategies")
    .select("api_key_id")
    .eq("id", strategyId)
    .maybeSingle();
  if (error) {
    throw new Error(`[seed] readStrategyApiKeyId failed: ${error.message}`);
  }
  if (!data) {
    throw new Error(
      `[seed] readStrategyApiKeyId found no strategy row for id ${strategyId}`,
    );
  }
  return (data.api_key_id as string | null) ?? null;
}

/**
 * Teardown for seedManagerKeyPanel: delete the strategy by id, then each key by
 * id. Every delete is attempted, and any failure is collected and thrown as ONE
 * aggregated Error at the end, so a leaked row fails the run instead of hiding
 * in a log (SFH-G1). The seeded user stays, which is this file's convention.
 */
export async function cleanupManagerKeyPanel(
  seeded: Pick<
    SeededManagerKeyPanel,
    "strategyId" | "linkedKey" | "spareKey" | "disconnectedKey"
  >,
): Promise<void> {
  const admin = getAdmin();
  const failures: string[] = [];
  const { error: sErr } = await admin
    .from("strategies")
    .delete()
    .eq("id", seeded.strategyId);
  if (sErr) failures.push(`strategy ${seeded.strategyId}: ${sErr.message}`);
  const keys = [seeded.linkedKey, seeded.spareKey];
  if (seeded.disconnectedKey) keys.push(seeded.disconnectedKey);
  for (const key of keys) {
    const { error } = await admin.from("api_keys").delete().eq("id", key.id);
    if (error) failures.push(`api_key ${key.id}: ${error.message}`);
  }
  if (failures.length > 0) {
    throw new Error(
      `[seed] cleanupManagerKeyPanel left rows behind: ${failures.join("; ")}`,
    );
  }
}
