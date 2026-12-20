/**
 * Phase 292 plan 04 (EXPO-04): `supersedeHoldings`, the one shared helper that
 * decides which keys' holdings rows count in a dollar total.
 *
 * It partitions by liveness FIRST (`isLiveKey`, the derive's own predicate),
 * then applies the shipped one-key-per-account-day rule to the live rows only.
 * The order is load-bearing: a departed key that would win an account-day tie
 * must never take a live sibling's rows with it.
 *
 * Every figure and id below is hand-typed from its fixture, never computed.
 */
import { describe, it, expect } from "vitest";
import { supersedeHoldings } from "./holdings-supersession";

type Key = Parameters<typeof supersedeHoldings>[1][number];

const key = (id: string, over: Partial<Key> = {}): Key => ({
  id,
  is_active: true,
  sync_status: "ok",
  disconnected_at: null,
  ...over,
});

const row = (
  api_key_id: string,
  updated_at: string,
  symbol = "BTC",
  asof = "2026-12-01",
) => ({
  api_key_id,
  asof,
  updated_at,
  holding_type: "spot" as const,
  symbol,
});

const ownAccount = (keyId: string) => `account:${keyId}`;

describe("supersedeHoldings: the liveness matrix (EXPO-04 boundary)", () => {
  it.each<[string, Partial<Key>, "counted" | "departed"]>([
    ["is_active false", { is_active: false }, "departed"],
    ["sync_status revoked", { sync_status: "revoked" }, "departed"],
    [
      "disconnected_at set",
      { disconnected_at: "2026-11-30T10:00:00+00:00" },
      "departed",
    ],
    // A key whose sign-in is failing is still a live key: it keeps counting.
    ["sync_status sign_in_failed, active, connected", { sync_status: "sign_in_failed" }, "counted"],
    ["sync_status error, active, connected", { sync_status: "error" }, "counted"],
    ["sync_status unknown, active, connected", { sync_status: "unknown" }, "counted"],
    ["sync_status null, active, connected", { sync_status: null }, "counted"],
  ])("%s -> %s", (_label, over, where) => {
    const r = row("key-a", "2026-12-01T04:00:00+00:00");
    const out = supersedeHoldings([r], [key("key-a", over)], ownAccount);
    expect(out.counted).toEqual(where === "counted" ? [r] : []);
    expect(out.departed).toEqual(where === "departed" ? [r] : []);
  });
});

describe("supersedeHoldings: the order inside the helper", () => {
  it("a departed key that would win the account-day tie does not take the live key's rows", () => {
    // One account, one day. The revoked key wrote LATER (04:10 vs 04:00), so
    // oneKeyPerAccountDay alone would crown it and drop the live key's row.
    const live = row("key-live", "2026-12-01T04:00:00+00:00");
    const dead = row("key-dead", "2026-12-01T04:10:00+00:00");
    const out = supersedeHoldings(
      [live, dead],
      [key("key-live"), key("key-dead", { sync_status: "revoked" })],
      () => "acct-shared",
    );
    expect(out.counted).toEqual([live]);
    expect(out.departed).toEqual([dead]);
  });

  it("two live keys on one account still count once (the shipped account-day rule applies to live rows)", () => {
    const early = row("key-a", "2026-12-01T04:00:00+00:00");
    const late = row("key-b", "2026-12-01T04:10:00+00:00");
    const out = supersedeHoldings(
      [early, late],
      [key("key-a"), key("key-b")],
      () => "acct-shared",
    );
    expect(out.counted).toEqual([late]);
    expect(out.departed).toEqual([]);
  });

  it("two live keys on different accounts keep every row", () => {
    const a = row("key-a", "2026-12-01T04:00:00+00:00");
    const b = row("key-b", "2026-12-01T04:10:00+00:00");
    const out = supersedeHoldings([a, b], [key("key-a"), key("key-b")], ownAccount);
    expect(out.counted).toEqual([a, b]);
  });
});

describe("supersedeHoldings: an absent key is never departed", () => {
  it("a key absent from the key list stays counted", () => {
    const r = row("key-ghost", "2026-12-01T04:00:00+00:00");
    const out = supersedeHoldings([r], [key("key-other")], ownAccount);
    expect(out.counted).toEqual([r]);
    expect(out.departed).toEqual([]);
  });

  it("an absent key's rows still reach accountOf, so its identity failure stays loud (HOLD-01)", () => {
    const r = row("key-ghost", "2026-12-01T04:00:00+00:00");
    const strict = (id: string): string => {
      throw new Error(`no identity for ${id}`);
    };
    expect(() => supersedeHoldings([r], [], strict)).toThrow(/no identity for key-ghost/);
  });
});
