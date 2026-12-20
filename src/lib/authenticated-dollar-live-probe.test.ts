/**
 * Signed-in live probe for the gated dollar-figures read (Phase 297 DOLLARREAD, DOLLAR-01).
 *
 * WHY THIS FILE EXISTS. 194 D-22: a strategy's dollar figures show only to an approved
 * allocator or the strategy's own manager. `authenticated` holds table-level SELECT on the
 * dollar-valued columns today, so PR-3 narrows that grant, and a select that names one of
 * those columns then answers 42501 on the WHOLE read. PR-1 shipped
 * `public.read_strategy_dollar_figures`; PR-2 moves every signed-in reader onto it. This
 * probe is the proof on a real PostgREST + Postgres, as real signed-in personas rather than
 * as a mocked client.
 *
 * THE PERSONAS. Three signed-in users, each through `signInAsTestUser` (a real GoTrue
 * session, so PostgREST runs the query as `authenticated` with that user's `auth.uid()`):
 * the OWNER of the seeded strategies (role manager, verified), an APPROVED ALLOCATOR (role
 * allocator, allocator verified) and a PLAIN VERIFIED MANAGER who owns nothing and is no
 * allocator. `@/lib/supabase/server` is mocked so `createClient()` hands a reader the
 * persona's client from a per-arm holder, which is what the cookie client is for a request.
 *
 * SCOPE. PR-2 holds the function-path arms (plan 297-06), the owner's wizard draft read
 * (arm (e), plan 297-08) and the owner arms (f) to (h) (plan 297-11: own draft through the
 * gated read, the edit round trip, the explicit page selects). PR-3 (plan 13, 2026-12-20)
 * adds the refusal arms (i) and (j): once the `authenticated` grant migration replays on the
 * lane, a signed-in non-owner non-allocator is refused each of the four dollar-valued columns
 * with 42501 naming the table, and still reads every other column of both tables.
 *
 * Gate: the sec-005 shape, `HAS_LIVE_DB` plus the anon key (`signInAsTestUser` needs it). It
 * names `HAS_LIVE_DB`, so `scripts/live-db-lane-corpus.mjs` derives it into the live-DB lane
 * corpus. Skips in the unit shards (no credentials there).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  HAS_LIVE_DB,
  createLiveAdminClient,
  createTestApiKey,
  signInAsTestUser,
  cleanupLiveDbRow,
  advertiseLiveDbSkipReason,
} from "./test-helpers/live-db";
import { readViewerAum, mergeListAum } from "./dollar-figures";
import { readLatestWizardDraft } from "./wizard/draft-query";
import { STRATEGY_PUBLIC_COLUMNS } from "./constants";
import { CATEGORY_RANKING_ANALYTICS_COLUMNS, COMPARE_ANALYTICS_COLUMNS } from "./queries";

// `@/lib/queries` imports `server-only`, which throws outside a React Server Component.
vi.mock("server-only", () => ({}));

// `getStrategiesByCategory` may schedule a failure capture through `after()`, which needs a
// Next request scope vitest does not provide.
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: (cb: () => unknown) => void cb(),
}));

// The persona whose cookie client the readers receive, set per arm.
const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => holder.client,
}));

const LIVE_DB_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const HAS_AUTH_PROBE = HAS_LIVE_DB && Boolean(LIVE_DB_ANON_KEY);

const SEEDED_AUM = 12_345_678;
const SEEDED_DRAFT_AUM = 7_654_321;
const SEEDED_WIZARD_AUM = 3_141_592;

describe("authenticated dollar-figures live probe - the gated read as real signed-in personas", () => {
  const stamp = Date.now();
  const slug = `dollarread-${stamp}`;
  const seeded = {
    categoryId: null as string | null,
    publishedId: null as string | null,
    draftId: null as string | null,
    wizardDraftId: null as string | null,
    wizardApiKeyId: null as string | null,
    ownerId: null as string | null,
    allocatorId: null as string | null,
    managerId: null as string | null,
  };
  let ownerClient: SupabaseClient;
  let allocatorClient: SupabaseClient;
  let managerClient: SupabaseClient;

  beforeAll(async () => {
    if (!HAS_AUTH_PROBE) return;
    const admin = createLiveAdminClient();

    const owner = await signInAsTestUser(admin, `dollarread-owner-${stamp}`);
    const allocator = await signInAsTestUser(admin, `dollarread-alloc-${stamp}`);
    const manager = await signInAsTestUser(admin, `dollarread-mgr-${stamp}`);
    seeded.ownerId = owner.userId;
    seeded.allocatorId = allocator.userId;
    seeded.managerId = manager.userId;
    ownerClient = owner.client;
    allocatorClient = allocator.client;
    managerClient = manager.client;

    // role and the two statuses are privileged columns: the service role writes them.
    const personas: Array<[string, string, string, string]> = [
      [owner.userId, "manager", "newbie", "verified"],
      [allocator.userId, "allocator", "verified", "newbie"],
      [manager.userId, "manager", "newbie", "verified"],
    ];
    for (const [id, role, allocator_status, manager_status] of personas) {
      const { error } = await admin
        .from("profiles")
        .update({ role, allocator_status, manager_status })
        .eq("id", id);
      if (error) throw new Error(`seed profile ${id}: ${error.message}`);
    }

    const { data: cat, error: catErr } = await admin
      .from("discovery_categories")
      .insert({ name: `DollarRead ${stamp}`, slug })
      .select("id")
      .single();
    if (catErr || !cat) throw new Error(`seed discovery_categories: ${catErr?.message}`);
    seeded.categoryId = cat.id;

    const { data: pub, error: pubErr } = await admin
      .from("strategies")
      .insert({
        user_id: owner.userId,
        category_id: cat.id,
        name: `DollarRead Published ${stamp}`,
        status: "published",
        aum: SEEDED_AUM,
      })
      .select("id")
      .single();
    if (pubErr || !pub) throw new Error(`seed published strategy: ${pubErr?.message}`);
    seeded.publishedId = pub.id;

    const { data: draft, error: draftErr } = await admin
      .from("strategies")
      .insert({
        user_id: owner.userId,
        name: `DollarRead Draft ${stamp}`,
        status: "draft",
        aum: SEEDED_DRAFT_AUM,
      })
      .select("id")
      .single();
    if (draftErr || !draft) throw new Error(`seed draft strategy: ${draftErr?.message}`);
    seeded.draftId = draft.id;

    // Plan 08: the owner's wizard draft. The key comes through the audited insert_api_key
    // writer, so the draft carries an api_key_id and its branch is decidable without a
    // membership probe. It is created after the plain draft above, so it is the owner's
    // latest wizard draft.
    seeded.wizardApiKeyId = await createTestApiKey(admin, {
      userId: owner.userId,
      exchange: "binance",
      label: "dollarread-wizard-draft",
      apiKeyEncrypted: "DOLLARREAD_PROBE_CIPHERTEXT",
      dekEncrypted: "DOLLARREAD_PROBE_DEK",
    });
    const { data: wiz, error: wizErr } = await admin
      .from("strategies")
      .insert({
        user_id: owner.userId,
        name: `DollarRead Wizard Draft ${stamp}`,
        source: "wizard",
        status: "draft",
        aum: SEEDED_WIZARD_AUM,
        api_key_id: seeded.wizardApiKeyId,
      })
      .select("id")
      .single();
    if (wizErr || !wiz) throw new Error(`seed wizard draft: ${wizErr?.message}`);
    seeded.wizardDraftId = wiz.id;

    // Non-null blobs, so a later refusal arm cannot pass on an empty read.
    const { error: analyticsErr } = await admin.from("strategy_analytics").insert({
      strategy_id: pub.id,
      computation_status: "complete",
      computed_at: new Date().toISOString(),
      cagr: 0.1,
      sharpe: 1,
      trade_metrics: { trade_count: 42 },
      volume_metrics: { total_volume: 1_000_000 },
      exposure_metrics: { avg_gross_exposure: 1.2 },
    });
    if (analyticsErr) throw new Error(`seed strategy_analytics: ${analyticsErr.message}`);
  }, 120_000);

  afterAll(async () => {
    if (!HAS_AUTH_PROBE) return;
    const admin = createLiveAdminClient();
    await cleanupLiveDbRow(admin, {
      strategyIds: [seeded.publishedId, seeded.draftId, seeded.wizardDraftId].filter(
        (id): id is string => Boolean(id),
      ),
      apiKeyIds: [seeded.wizardApiKeyId].filter((id): id is string => Boolean(id)),
      userIds: [seeded.ownerId, seeded.allocatorId, seeded.managerId].filter(
        (id): id is string => Boolean(id),
      ),
    });
    if (seeded.categoryId) {
      const { error } = await admin
        .from("discovery_categories")
        .delete()
        .eq("id", seeded.categoryId);
      if (error) {
        throw new Error(`cleanup discovery_categories ${seeded.categoryId}: ${error.message}`);
      }
    }
  }, 120_000);

  const randomId = () => crypto.randomUUID();

  it.skipIf(!HAS_AUTH_PROBE)(
    "(a) an approved allocator's readViewerAum holds the published id with its aum and neither the draft nor an unknown id",
    async () => {
      const ids = [seeded.publishedId!, seeded.draftId!, randomId()];
      const got = await readViewerAum(allocatorClient, ids);
      expect(got, "the read must answer, not fail").not.toBeNull();
      expect(got!.size).toBe(1);
      expect(got!.get(seeded.publishedId!)).toBe(SEEDED_AUM);
      expect(got!.has(seeded.draftId!), "a draft is not the allocator's to read").toBe(false);
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(b) a plain verified manager who is neither owner nor allocator gets an empty Map, not null",
    async () => {
      const ids = [seeded.publishedId!, seeded.draftId!, randomId()];
      const got = await readViewerAum(managerClient, ids);
      expect(got, "a refusal is an empty answer, not a failed read").not.toBeNull();
      expect(got!.size).toBe(0);
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(c) the Discovery read path as the allocator shows AUM with the seeded figure",
    async () => {
      holder.client = allocatorClient;
      const { getStrategiesByCategory } = await import("@/lib/queries");
      const rows = await getStrategiesByCategory(slug);
      const aumById = await readViewerAum(
        allocatorClient,
        rows.map((r) => r.id),
      );
      const merged = mergeListAum(rows, aumById);
      expect(merged.showAum).toBe(true);
      const row = merged.rows.find((r) => r.id === seeded.publishedId);
      expect(row, "the ranked list must contain the seeded published strategy").toBeTruthy();
      expect(row!.aum).toBe(SEEDED_AUM);
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(d) the same path as the plain manager shows no AUM column and no row carries an own aum key",
    async () => {
      holder.client = managerClient;
      const { getStrategiesByCategory } = await import("@/lib/queries");
      const rows = await getStrategiesByCategory(slug);
      expect(rows.some((r) => r.id === seeded.publishedId), "the list itself is public").toBe(true);
      const aumById = await readViewerAum(
        managerClient,
        rows.map((r) => r.id),
      );
      const merged = mergeListAum(rows, aumById);
      expect(merged.showAum).toBe(false);
      for (const r of merged.rows) {
        expect(Object.prototype.hasOwnProperty.call(r, "aum")).toBe(false);
      }
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(e) the owner's latest wizard draft comes back from readLatestWizardDraft with its seeded aum and a non-null kind",
    async () => {
      const read = await readLatestWizardDraft(ownerClient, seeded.ownerId!);
      expect(read.error, "the draft read must not be refused").toBeNull();
      expect(read.draft?.id).toBe(seeded.wizardDraftId);
      expect(read.draft?.aum).toBe(SEEDED_WIZARD_AUM);
      expect(read.kind).not.toBeNull();
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(f) the owner's readViewerAum over its own draft holds the seeded draft aum (the owner arm admits any status)",
    async () => {
      const got = await readViewerAum(ownerClient, [seeded.draftId!]);
      expect(got, "the read must answer, not fail").not.toBeNull();
      expect(got!.has(seeded.draftId!), "the owner is admitted to its own draft").toBe(true);
      expect(got!.get(seeded.draftId!)).toBe(SEEDED_DRAFT_AUM);
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(g) the owner edit round trip: the form's update shape with no returning select is accepted and the gated read returns the new figure",
    async () => {
      const EDITED_AUM = 9_876_543;
      // Exactly StrategyForm's edit payload and chain: `.update(payload).eq("id", id)` with
      // no `.select()`, so the write needs no SELECT on the column it writes.
      const payload = {
        user_id: seeded.ownerId!,
        description: "dollarread owner edit round trip",
        category_id: null,
        strategy_types: [],
        subtypes: [],
        markets: [],
        supported_exchanges: [],
        leverage_range: null,
        aum: EDITED_AUM,
        max_capacity: null,
      };
      const { error } = await ownerClient
        .from("strategies")
        .update(payload)
        .eq("id", seeded.draftId!);
      try {
        expect(error, "the owner's edit must not be refused").toBeNull();
        const got = await readViewerAum(ownerClient, [seeded.draftId!]);
        expect(got, "the read must answer, not fail").not.toBeNull();
        expect(got!.get(seeded.draftId!)).toBe(EDITED_AUM);
      } finally {
        // Put the seeded figure back so arm order never matters. The service role writes it,
        // so the restore cannot itself depend on what is under test.
        const { error: restoreErr } = await createLiveAdminClient()
          .from("strategies")
          .update({ aum: SEEDED_DRAFT_AUM })
          .eq("id", seeded.draftId!);
        if (restoreErr) throw new Error(`restore seeded draft aum: ${restoreErr.message}`);
      }
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(h) the owner's list and edit selects and the allocator's compare select, built as the pages build them, are readable by a signed-in client",
    async () => {
      // My Strategies (strategies/page.tsx).
      const mine = await ownerClient
        .from("strategies")
        .select(`${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (${CATEGORY_RANKING_ANALYTICS_COLUMNS})`)
        .eq("user_id", seeded.ownerId!);
      expect(mine.error, "the My Strategies select must not be refused").toBeNull();
      expect((mine.data ?? []).length).toBeGreaterThanOrEqual(2);

      // The edit page (strategies/[id]/edit/page.tsx).
      const edit = await ownerClient
        .from("strategies")
        .select(`${STRATEGY_PUBLIC_COLUMNS}, api_key_id`)
        .eq("id", seeded.draftId!)
        .eq("user_id", seeded.ownerId!)
        .single();
      expect(edit.error, "the edit page select must not be refused").toBeNull();
      expect((edit.data as { id?: string } | null)?.id).toBe(seeded.draftId);

      // Compare (compare/page.tsx), as the approved allocator.
      const compare = await allocatorClient
        .from("strategies")
        .select(
          `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (${COMPARE_ANALYTICS_COLUMNS}, record_observations:metrics_json->record_observations, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason)`,
        )
        .in("id", [seeded.publishedId!]);
      expect(compare.error, "the compare select must not be refused").toBeNull();
      // The `->`/`->>` aliases defeat postgrest-js's select parser, so the row type is a cast.
      const compareRows = (compare.data ?? []) as unknown as Array<{ id: string }>;
      expect(compareRows.map((r) => r.id)).toEqual([seeded.publishedId]);
    },
  );

  // ---- PR-3 (plan 13): the refusal arms. The migration revokes table-level SELECT from
  // authenticated and re-grants column SELECT on every column but the four. A column grant
  // cannot tell two signed-in users apart, so the refusal is for EVERY signed-in user and the
  // gated read carries the figure for the owner and the approved allocator. ------------------

  const REVOKED_AUTHENTICATED_COLUMNS: Array<
    [table: "strategies" | "strategy_analytics", column: string, key: string]
  > = [
    ["strategies", "aum", "id"],
    ["strategy_analytics", "trade_metrics", "strategy_id"],
    ["strategy_analytics", "volume_metrics", "strategy_id"],
    ["strategy_analytics", "exposure_metrics", "strategy_id"],
  ];

  it.skipIf(!HAS_AUTH_PROBE).each(REVOKED_AUTHENTICATED_COLUMNS)(
    "(i) a signed-in non-owner non-allocator selecting %s.%s is refused by the GRANT layer (42501, naming the table)",
    async (table, column, key) => {
      const { data, error } = await managerClient
        .from(table)
        .select(column)
        .eq(key, seeded.publishedId!);
      expect(error, `${table}.${column} must be refused outright; data was returned`).not.toBeNull();
      expect(error!.code).toBe("42501");
      expect(error!.message).toMatch(new RegExp(`permission denied for table ${table}`));
      expect(data).toBeNull();
    },
  );

  it.skipIf(!HAS_AUTH_PROBE)(
    "(j) the same client still reads the published strategy through the compare page's select and its analytics neighbour columns: the refusal is the four columns, not the tables",
    async () => {
      const strategy = await managerClient
        .from("strategies")
        .select(
          `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (${COMPARE_ANALYTICS_COLUMNS}, record_observations:metrics_json->record_observations, mtm_gated_reason:data_quality_flags->>mtm_gated_reason, last_success_mtm_gated_reason:data_quality_flags->last_success_snapshot->flags->>mtm_gated_reason)`,
        )
        .eq("id", seeded.publishedId!);
      expect(strategy.error, "the compare page's select must not be refused").toBeNull();
      // The `->`/`->>` aliases defeat postgrest-js's select parser, so the row type is a cast.
      const strategyRows = (strategy.data ?? []) as unknown as Array<{ id: string }>;
      expect(strategyRows.map((r) => r.id)).toEqual([seeded.publishedId]);

      const analytics = await managerClient
        .from("strategy_analytics")
        .select("strategy_id, computed_at")
        .eq("strategy_id", seeded.publishedId!);
      expect(analytics.error, "an analytics neighbour column must not be refused").toBeNull();
      expect(analytics.data).toHaveLength(1);
    },
  );

  it("advertises the live-DB skip reason", () => {
    advertiseLiveDbSkipReason("authenticated-dollar-live-probe");
    if (!HAS_LIVE_DB) return;
    expect(
      HAS_AUTH_PROBE,
      "NEXT_PUBLIC_SUPABASE_ANON_KEY is absent: every arm above skipped, which proves nothing",
    ).toBe(true);
  });
});
