import { describe, it, expect } from "vitest";
import { accountNote, type AccountKeyRow } from "./shared-account";

const key = (id: string, user: string, extra: Partial<AccountKeyRow> = {}): AccountKeyRow => ({
  id,
  user_id: user,
  exchange: "okx",
  venue_account_id: "1",
  venue_server: null,
  account_shared_with_api_key_id: null,
  deleted_at: null,
  profiles: { display_name: `Name ${user}`, email: `${user}@example.test` },
  ...extra,
});
const names = (keys: AccountKeyRow[], ids = ["own"]) => accountNote("me", ids, keys).others.map((o) => o.user_id);

describe("accountNote", () => {
  it("names another user of the same account once, and never the owner", () => {
    const note = accountNote("me", ["own"], [key("own", "me"), key("own2", "me"), key("a", "x"), key("b", "x")]);
    expect(note).toEqual({ others: [{ user_id: "x", name: "Name x", email: "x@example.test" }], unknown: false });
  });

  it.each<[string, Partial<AccountKeyRow>]>([
    ["another account", { venue_account_id: "2" }],
    ["the same id on another exchange", { exchange: "bybit" }],
    ["an account that is not on record", { venue_account_id: null }],
  ])("does not name the user of %s", (_n, extra) => {
    expect(names([key("own", "me"), key("a", "x", extra)])).toEqual([]);
  });

  it("follows the share mark on both sides", () => {
    expect(
      names([
        key("own", "me", { venue_account_id: null, account_shared_with_api_key_id: "own2" }),
        key("own2", "me"),
        key("a", "x", { venue_account_id: null, account_shared_with_api_key_id: "b" }),
        key("b", "x"),
      ]),
    ).toEqual(["x"]);
  });

  it("a deleted key names nobody, but a key marked against it still does", () => {
    const deleted = key("b", "x", { deleted_at: "2026-01-01T00:00:00Z" });
    expect(names([key("own", "me"), deleted])).toEqual([]);
    expect(
      names([key("own", "me"), deleted, key("a", "x", { venue_account_id: null, account_shared_with_api_key_id: "b" })]),
    ).toEqual(["x"]);
  });

  it("tells MT5 brokers apart, and names a possible match when a server is not on record", () => {
    const mt5 = (id: string, user: string, venue_server: string | null) => key(id, user, { exchange: "mt5", venue_server });
    expect(names([mt5("own", "me", "s"), mt5("a", "same", "s"), mt5("b", "other", "t"), mt5("c", "maybe", null)])).toEqual([
      "same",
      "maybe",
    ]);
  });

  it("covers every key of a composite, and says when one account is unknown", () => {
    const keys = [key("own", "me"), key("own2", "me", { venue_account_id: null }), key("own3", "me", { venue_account_id: "3" }), key("a", "x", { venue_account_id: "3" })];
    expect(accountNote("me", ["own", "own2", "own3"], keys)).toMatchObject({ others: [{ user_id: "x" }], unknown: true });
  });
});
