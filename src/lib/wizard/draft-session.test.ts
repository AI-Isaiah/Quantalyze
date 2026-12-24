import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const calls: unknown[][] = [];
const answer = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const b = {
      from: (t: string) => (calls.push(["from", t]), b),
      select: (c: string) => (calls.push(["select", c]), b),
      eq: (c: string, v: unknown) => (calls.push(["eq", c, v]), b),
      maybeSingle: () => answer(),
    };
    return b;
  },
}));

import { readDraftSession } from "./draft-session";

describe("readDraftSession", () => {
  beforeEach(() => {
    calls.length = 0;
    answer.mockReset();
  });

  it("reads one column of the caller's own multi-key draft", async () => {
    answer.mockResolvedValue({ data: { wizard_session_id: "token" }, error: null });
    expect(await readDraftSession({ id: "d", api_key_id: null }, "u")).toBe("token");
    // The service role sees every row, so both filters carry the whole access check.
    expect(calls).toEqual([
      ["from", "strategies"],
      ["select", "wizard_session_id"],
      ["eq", "id", "d"],
      ["eq", "user_id", "u"],
    ]);
  });

  it("a single-key draft needs no token, so nothing is read", async () => {
    expect(await readDraftSession({ id: "d", api_key_id: "k" }, "u")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a failed read throws: a missing token would start a second draft", async () => {
    answer.mockResolvedValue({ data: null, error: { message: "denied" } });
    await expect(readDraftSession({ id: "d", api_key_id: null }, "u")).rejects.toThrow("denied");
  });
});
