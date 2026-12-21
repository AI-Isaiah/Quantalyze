/**
 * Live-DB integration test — delete_allocator_api_key RPC (migration 069, re-created by
 * Phase 294 KEYREMOVAL as a TOMBSTONE; KEY-02, KEY-03, P-10).
 *
 * Phase 08 Plan 05 follow-up closed /gsd-verify-work 08 Probe 3; Phase 294 changed what the
 * probe proves. The Disconnect/Delete modal route tests in AllocatorExchangeManager.test.tsx
 * prove the UI → RPC contract. They do NOT prove the RPC's behavior against the live Postgres
 * function, which is what this file pins deterministically.
 *
 * THE CONTRACT NOW: a delete removes no row. The api_keys row stays as a tombstone
 * (deleted_at set, the five credential columns NULL) and every row of its history stays,
 * allocator_holdings included. p_cascade_holdings is accepted and IGNORED, so the shipped
 * UI's named-argument call still resolves, and the old cascade=false 23503 refusal on a key
 * with holdings is gone. A key that feeds a strategy is refused (KEY-03).
 *
 *   1. cascade=false + holdings exist  → RPC returns 0, the row is a tombstone, the
 *                                        holding row is kept (it used to raise 23503).
 *   2. cascade=true  + holdings exist  → identical outcome: the argument is ignored, all N
 *                                        holdings rows are kept (it used to delete them).
 *   3. cross-user attempt              → RPC raises 42501 insufficient privilege, nothing
 *                                        changed (the key is still live).
 *   4. key linked to a strategy        → RPC raises 23503 with message
 *                                        KEY_LINKED_TO_STRATEGY, nothing changed.
 *
 * The RPC is called with the two argument names the shipped client sends. The third argument
 * (p_history_inclusion) is not typed in database.types.ts until PR2 and is not passed here.
 *
 * Structure mirrors `src/__tests__/allocator-holdings-rls.test.ts` verbatim
 * (seed helpers, two-user pattern, dependency-order cleanup).
 *
 * Gate: requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * Skips gracefully (with `advertiseLiveDbSkipReason`) when those are
 * absent (standard CI without live DB).
 *
 * Run locally against the local stack (`scripts/local-stack/run.sh up`):
 *   npx vitest run --config vitest.livedb.config.ts src/__tests__/delete-allocator-api-key-rpc.test.ts
 */

import { describe, it, expect } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  HAS_LIVE_DB,
  LIVE_DB_URL,
  LIVE_DB_SERVICE_ROLE_KEY,
  createLiveAdminClient,
  createTestUser,
  createTestApiKey,
  cleanupLiveDbRow,
  advertiseLiveDbSkipReason,
} from "@/lib/test-helpers/live-db";

// ---------------------------------------------------------------------------
// Seed helpers (mirrors allocator-holdings-rls.test.ts seedApiKey/seedHolding)
// ---------------------------------------------------------------------------

async function seedApiKey(
  admin: ReturnType<typeof createLiveAdminClient>,
  userId: string,
  label: string,
): Promise<string> {
  // is_active is the table default (true), so the writer needs no extras.
  return createTestApiKey(admin, {
    userId,
    exchange: "binance",
    label: `__test_rpc069_${label}`,
  });
}

async function seedHolding(
  admin: ReturnType<typeof createLiveAdminClient>,
  allocatorId: string,
  apiKeyId: string,
  symbol = "BTC",
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await admin
    .from("allocator_holdings")
    .insert({
      allocator_id: allocatorId,
      api_key_id: apiKeyId,
      venue: "binance",
      symbol,
      asof: today,
      holding_type: "spot",
      side: "flat",
      quantity: 0.1,
      value_usd: 5000,
      mark_price: 50000,
    } as never)
    .select("id")
    .single();
  if (error || !data) {
    throw new Error(
      `seedHolding(allocator=${allocatorId},symbol=${symbol}): ${error?.message}`,
    );
  }
  return (data as { id: string }).id;
}

async function createAuthedClient(
  email: string,
  password: string,
): Promise<SupabaseClient | null> {
  const anon = createClient(LIVE_DB_URL!, LIVE_DB_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const {
    data: { session },
    error,
  } = await anon.auth.signInWithPassword({ email, password });
  if (error || !session) {
    console.warn(
      "[delete-allocator-api-key-rpc] signInWithPassword failed (password-grant may be disabled):",
      error?.message,
    );
    return null;
  }
  return createClient(LIVE_DB_URL!, LIVE_DB_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${session.access_token}` },
    },
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const TOMBSTONE_COLUMNS =
  "id, deleted_at, api_key_encrypted, api_secret_encrypted, passphrase_encrypted, dek_encrypted, nonce";

type KeyRow = {
  id: string;
  deleted_at: string | null;
  api_key_encrypted: string | null;
  api_secret_encrypted: string | null;
  passphrase_encrypted: string | null;
  dek_encrypted: string | null;
  nonce: string | null;
};

async function readKeyRow(
  admin: ReturnType<typeof createLiveAdminClient>,
  keyId: string,
): Promise<KeyRow | null> {
  const { data, error } = await admin
    .from("api_keys")
    .select(TOMBSTONE_COLUMNS)
    .eq("id", keyId)
    .maybeSingle();
  if (error) throw new Error(`readKeyRow(${keyId}): ${error.message}`);
  return (data as KeyRow | null) ?? null;
}

/** The row exists, carries deleted_at and every credential column is NULL. */
function expectTombstone(row: KeyRow | null): void {
  expect(row).not.toBeNull();
  expect(row!.deleted_at).not.toBeNull();
  expect(row!.api_key_encrypted).toBeNull();
  expect(row!.api_secret_encrypted).toBeNull();
  expect(row!.passphrase_encrypted).toBeNull();
  expect(row!.dek_encrypted).toBeNull();
  expect(row!.nonce).toBeNull();
}

async function holdingCountForKey(
  admin: ReturnType<typeof createLiveAdminClient>,
  keyId: string,
): Promise<number> {
  const { count, error } = await admin
    .from("allocator_holdings")
    .select("*", { count: "exact", head: true })
    .eq("api_key_id", keyId);
  if (error) throw new Error(`holdingCountForKey(${keyId}): ${error.message}`);
  return count ?? 0;
}

async function cleanupSeeds(
  admin: ReturnType<typeof createLiveAdminClient>,
  seeds: {
    holdingIds: string[];
    strategyIds: string[];
    apiKeyIds: string[];
    userIds: string[];
  },
): Promise<void> {
  for (const id of seeds.holdingIds) {
    try {
      await admin.from("allocator_holdings").delete().eq("id", id);
    } catch (err) {
      console.warn(`[rpc069] cleanup holdings ${id}: ${(err as Error).message}`);
    }
  }
  // cleanupLiveDbRow deletes strategies, then api_keys, then the users.
  await cleanupLiveDbRow(admin, {
    strategyIds: seeds.strategyIds,
    apiKeyIds: seeds.apiKeyIds,
    userIds: seeds.userIds,
  });
}

describe("delete_allocator_api_key RPC: the Phase 294 tombstone (migration 069, KEY-02, KEY-03)", () => {
  it.skipIf(!HAS_LIVE_DB)(
    "cascade=false + holdings present: returns 0, the key is a tombstone and its holding is kept (no 23503)",
    async () => {
      const admin = createLiveAdminClient();
      const ts = Date.now();
      const seeds = {
        holdingIds: [] as string[],
        strategyIds: [] as string[],
        apiKeyIds: [] as string[],
        userIds: [] as string[],
      };
      try {
        const password = `RpcOwnerA${ts}!`;
        const email = `rpc069-owner-${ts}@test.sec`;
        const ownerId = await createTestUser(admin, email, password);
        seeds.userIds.push(ownerId);

        const keyId = await seedApiKey(admin, ownerId, `owner-${ts}`);
        seeds.apiKeyIds.push(keyId);
        const holdId = await seedHolding(admin, ownerId, keyId);
        seeds.holdingIds.push(holdId);

        const clientOwner = await createAuthedClient(email, password);
        if (!clientOwner) return;

        const { data, error } = await clientOwner.rpc(
          "delete_allocator_api_key",
          { p_api_key_id: keyId, p_cascade_holdings: false },
        );
        // Before Phase 294 this raised 23503 (FK RESTRICT on the holdings). It must not now.
        expect(error).toBeNull();
        expect(data).toBe(0);

        expectTombstone(await readKeyRow(admin, keyId));
        expect(await holdingCountForKey(admin, keyId)).toBe(1);
      } finally {
        await cleanupSeeds(admin, seeds);
      }
    },
    30_000,
  );

  it.skipIf(!HAS_LIVE_DB)(
    "cascade=true + holdings present: identical outcome, p_cascade_holdings is ignored and all N holdings are kept",
    async () => {
      const admin = createLiveAdminClient();
      const ts = Date.now();
      const seeds = {
        holdingIds: [] as string[],
        strategyIds: [] as string[],
        apiKeyIds: [] as string[],
        userIds: [] as string[],
      };
      try {
        const password = `RpcOwnerB${ts}!`;
        const email = `rpc069-cascade-${ts}@test.sec`;
        const ownerId = await createTestUser(admin, email, password);
        seeds.userIds.push(ownerId);

        const keyId = await seedApiKey(admin, ownerId, `cascade-${ts}`);
        seeds.apiKeyIds.push(keyId);
        seeds.holdingIds.push(await seedHolding(admin, ownerId, keyId, "BTC"));
        seeds.holdingIds.push(await seedHolding(admin, ownerId, keyId, "ETH"));
        seeds.holdingIds.push(await seedHolding(admin, ownerId, keyId, "SOL"));

        const clientOwner = await createAuthedClient(email, password);
        if (!clientOwner) return;

        const { data, error } = await clientOwner.rpc(
          "delete_allocator_api_key",
          { p_api_key_id: keyId, p_cascade_holdings: true },
        );
        expect(error).toBeNull();
        // Before Phase 294 the RPC returned the deleted-holdings count (3). It deletes none now.
        expect(data).toBe(0);

        expectTombstone(await readKeyRow(admin, keyId));
        expect(await holdingCountForKey(admin, keyId)).toBe(3);
      } finally {
        await cleanupSeeds(admin, seeds);
      }
    },
    30_000,
  );

  it.skipIf(!HAS_LIVE_DB)(
    "cross-user attempt: allocator B calling with A's api_key_id raises 42501; nothing changed",
    async () => {
      const admin = createLiveAdminClient();
      const ts = Date.now();
      const seeds = {
        holdingIds: [] as string[],
        strategyIds: [] as string[],
        apiKeyIds: [] as string[],
        userIds: [] as string[],
      };
      try {
        const passwordA = `RpcOwnerXA${ts}!`;
        const passwordB = `RpcOwnerXB${ts}!`;
        const emailA = `rpc069-cross-a-${ts}@test.sec`;
        const emailB = `rpc069-cross-b-${ts}@test.sec`;
        const aId = await createTestUser(admin, emailA, passwordA);
        const bId = await createTestUser(admin, emailB, passwordB);
        seeds.userIds.push(aId, bId);

        const keyAId = await seedApiKey(admin, aId, `cross-a-${ts}`);
        seeds.apiKeyIds.push(keyAId);
        const holdAId = await seedHolding(admin, aId, keyAId);
        seeds.holdingIds.push(holdAId);

        // Authenticate as B, then try to delete A's key with cascade=true.
        const clientB = await createAuthedClient(emailB, passwordB);
        if (!clientB) return;

        const { data, error } = await clientB.rpc(
          "delete_allocator_api_key",
          { p_api_key_id: keyAId, p_cascade_holdings: true },
        );
        expect(data).toBeNull();
        expect(error).not.toBeNull();
        // 42501 = insufficient_privilege, what the RPC raises on non-owner.
        expect((error as { code?: string }).code).toBe("42501");

        // Nothing changed: the key is still live with its credentials, the holding is there.
        const row = await readKeyRow(admin, keyAId);
        expect(row).not.toBeNull();
        expect(row!.deleted_at).toBeNull();
        expect(row!.api_key_encrypted).not.toBeNull();
        expect(await holdingCountForKey(admin, keyAId)).toBe(1);
      } finally {
        await cleanupSeeds(admin, seeds);
      }
    },
    30_000,
  );

  it.skipIf(!HAS_LIVE_DB)(
    "a key that feeds a strategy: raises 23503 KEY_LINKED_TO_STRATEGY; nothing changed",
    async () => {
      const admin = createLiveAdminClient();
      const ts = Date.now();
      const seeds = {
        holdingIds: [] as string[],
        strategyIds: [] as string[],
        apiKeyIds: [] as string[],
        userIds: [] as string[],
      };
      try {
        const password = `RpcLinkedD${ts}!`;
        const email = `rpc069-linked-${ts}@test.sec`;
        const ownerId = await createTestUser(admin, email, password);
        seeds.userIds.push(ownerId);

        const keyId = await seedApiKey(admin, ownerId, `linked-${ts}`);
        seeds.apiKeyIds.push(keyId);
        const { data: strat, error: stratErr } = await admin
          .from("strategies")
          .insert({
            user_id: ownerId,
            name: `__test_rpc069_linked_${ts}`,
            api_key_id: keyId,
          })
          .select("id")
          .single();
        if (stratErr || !strat) {
          throw new Error(`strategies seed: ${stratErr?.message}`);
        }
        seeds.strategyIds.push((strat as { id: string }).id);

        const clientOwner = await createAuthedClient(email, password);
        if (!clientOwner) return;

        const { data, error } = await clientOwner.rpc(
          "delete_allocator_api_key",
          { p_api_key_id: keyId, p_cascade_holdings: false },
        );
        expect(data).toBeNull();
        expect(error).not.toBeNull();
        // 23503 is the code the shipped dialog already answers by re-running its checks;
        // the message is a constant with no detail (it may not name another tenant's strategy).
        expect((error as { code?: string }).code).toBe("23503");
        expect((error as { message?: string }).message).toBe(
          "KEY_LINKED_TO_STRATEGY",
        );

        const row = await readKeyRow(admin, keyId);
        expect(row).not.toBeNull();
        expect(row!.deleted_at).toBeNull();
        expect(row!.api_key_encrypted).not.toBeNull();
      } finally {
        await cleanupSeeds(admin, seeds);
      }
    },
    30_000,
  );

  it("advertises skip reason when live DB is unavailable", () => {
    advertiseLiveDbSkipReason("delete-allocator-api-key-rpc");
    expect(true).toBe(true);
  });
});

// Phase 176 LEGACYRETIRE (D-02) retired the last-key equity-snapshot cascade with the dropped
// snapshot table, and Phase 294 removed the last-key wipe of the derived series altogether.
// The sole-key delete is pinned by supabase/tests/test_api_key_delete_atomicity.sql Part 3.
