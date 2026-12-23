/**
 * Phase 311: the onboarding form's save, on a real database, as a freshly signed-in user.
 *
 * `authenticated` holds column-level SELECT on `profiles`, so an update that reads every column
 * back is refused as a whole. The first arm is the save the form makes; the second pins why it
 * names its column. Both hold whichever rows the `profiles` read policy shows, because the row
 * is the caller's own.
 *
 * Names `HAS_LIVE_DB`, so `scripts/live-db-lane-corpus.mjs` puts it in the live-DB lane; it
 * skips in the unit shards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  HAS_LIVE_DB,
  advertiseLiveDbSkipReason,
  cleanupLiveDbRow,
  createLiveAdminClient,
  signInAsTestUser,
} from "./test-helpers/live-db";

const DETAILS = { company: "Probe Capital", telegram: "@probe", website: null };

describe("onboarding profile save live probe", () => {
  let client: SupabaseClient;
  let userId: string | null = null;

  beforeAll(async () => {
    if (!HAS_LIVE_DB) return;
    ({ client } = await signInAsTestUser(createLiveAdminClient(), "onboarding-save", (id) => {
      userId = id;
    }));
  });

  afterAll(async () => {
    if (userId) await cleanupLiveDbRow(createLiveAdminClient(), { userIds: [userId] });
  });

  it.skipIf(!HAS_LIVE_DB)("the user's own details are saved and the row comes back", async () => {
    const { data, error } = await client
      .from("profiles")
      .update(DETAILS)
      .eq("id", userId!)
      .select("id");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: userId }]);

    const stored = await createLiveAdminClient()
      .from("profiles")
      .select("company, telegram, website")
      .eq("id", userId!)
      .single();
    expect(stored.data).toEqual(DETAILS);
  });

  it.skipIf(!HAS_LIVE_DB)("the same save with every column read back is refused, and saves nothing", async () => {
    const { error } = await client
      .from("profiles")
      .update({ company: "Not saved" })
      .eq("id", userId!)
      .select();
    expect(error?.code).toBe("42501");

    const stored = await createLiveAdminClient()
      .from("profiles")
      .select("company")
      .eq("id", userId!)
      .single();
    expect(stored.data?.company).not.toBe("Not saved");
  });

  it("advertises the live-DB skip reason", () => {
    advertiseLiveDbSkipReason("onboarding-profile-save-live-probe");
  });
});
