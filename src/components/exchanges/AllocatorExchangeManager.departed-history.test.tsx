import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { AllocatorExchangeManager } from "./AllocatorExchangeManager";
import { FEEDS_READ_BOUND_MS } from "./key-feeds-confirm";

/**
 * Phase 167.1.2 plan 09 (D-05, D-09) — the departed-account overview.
 *
 * The founder asked for disconnected accounts to stay in the history "in an
 * overview ... that can be toggled on or off". Each departed key's card must
 * therefore say whether its history counts, until which day and why, from the
 * SAME inputs the derive job uses (first and last csv_daily_returns day, read
 * with the owner's own client), and its switch must call the owner RPC. A card
 * that guessed a day, or a switch whose failure left it flipped, would tell the
 * owner the book holds something it does not.
 *
 * Phase 201 plan 39 (F-11, D-11, R3-01 item 6): the history sentence names its day in
 * the app's one form (`formatDay`, "Jun 10, 2026"), never the raw ISO day.
 */

const routerRefreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: routerRefreshMock,
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Per-key returns days the owner's client reads: { [api_key_id]: [first, last] }.
let RETURNS_DAYS: Record<string, [string, string]> = {};
// Key ids whose key_inputs row carries a usable anchor.
let ANCHORED: Set<string> = new Set();
// Key ids whose key_inputs row EXISTS with a null anchor, and its stamped reason.
let NULL_ANCHOR: Record<string, string | null> = {};
// How many returns-day reads fail before they answer again.
let FAILING_DAY_READS = 0;
// While set, a returns-day read answers only once this resolves.
let DAY_READ_GATE: Promise<void> | null = null;
const csvReads: Array<{ keyId: string; ascending: boolean; limit: number }> = [];
const rpcMock = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: (name: string, args: unknown) => rpcMock(name, args),
    from: (table: string) => ({
      select: (_cols: string, _opts?: unknown) => {
        if (table === "csv_daily_returns") {
          return {
            eq: (_col: string, keyId: string) => ({
              order: (_c: string, opts: { ascending: boolean }) => ({
                limit: (n: number) => {
                  csvReads.push({ keyId, ascending: opts.ascending, limit: n });
                  const days = RETURNS_DAYS[keyId];
                  const day = days ? (opts.ascending ? days[0] : days[1]) : null;
                  if (FAILING_DAY_READS > 0) {
                    FAILING_DAY_READS -= 1;
                    return Promise.resolve({ data: null, error: { message: "boom" } });
                  }
                  const answer = {
                    data: day ? [{ date: day }] : [],
                    error: null,
                  };
                  return DAY_READ_GATE
                    ? DAY_READ_GATE.then(() => answer)
                    : Promise.resolve(answer);
                },
              }),
            }),
          };
        }
        if (table === "allocator_equity_derived") {
          return {
            in: (_col: string, kinds: string[]) =>
              Promise.resolve({
                data: kinds
                  .map((kind) => kind.replace("key_inputs:", ""))
                  .filter((id) => ANCHORED.has(id) || id in NULL_ANCHOR)
                  .map((id) => ({
                    kind: `key_inputs:${id}`,
                    payload: ANCHORED.has(id)
                      ? { anchor_usd: 1000 }
                      : { anchor_usd: null, anchor_null_reason: NULL_ANCHOR[id] },
                  })),
                error: null,
              }),
          };
        }
        throw new Error(`unexpected read of ${table}`);
      },
    }),
  }),
}));

beforeEach(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  }
  RETURNS_DAYS = {};
  ANCHORED = new Set();
  NULL_ANCHOR = {};
  csvReads.length = 0;
  FAILING_DAY_READS = 0;
  DAY_READ_GATE = null;
  rpcMock.mockReset();
  routerRefreshMock.mockReset();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeKey(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "key-live",
    exchange: "binance",
    label: "Main Binance",
    is_active: true,
    sync_status: "complete" as string | null,
    last_sync_at: "2026-06-30T10:00:00Z",
    account_balance_usdt: 1_000,
    // Deliberately far from every returns day: the card must never read it.
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null as string | null,
    disconnected_at: null as string | null,
    venue_account_id: null as string | null,
    account_shared_with_api_key_id: null as string | null,
    account_share_kind: null as string | null,
    history_inclusion: null as string | null,
    ...overrides,
  };
}

const LIVE = makeKey({ id: "key-live", venue_account_id: "acct-live" });

function departed(overrides: Partial<Record<string, unknown>> = {}) {
  return makeKey({
    id: "key-dep",
    label: "Old OKX",
    exchange: "okx",
    disconnected_at: "2026-06-10T15:30:00Z",
    ...overrides,
  });
}

function historyBlock(keyId: string): HTMLElement {
  return screen.getByTestId(`departed-history-${keyId}`);
}

function historySwitch(keyId: string): HTMLElement {
  return within(historyBlock(keyId)).getByRole("switch", {
    name: "Include this account's history",
  });
}

// Wait for the switch to be SETTLED: enabled AND in the expected state.
// `aria-checked` alone is not enough. While the days load, and while an RPC is
// in flight, the switch is disabled and reads "false" (or the optimistic
// "true"), so an aria-checked-only wait can pass before the load or the RPC
// result has committed. Both land after an `await`, so they are not a sync lane,
// and when the Scheduler yields the next click hit a DISABLED switch (no RPC)
// or the next sync read saw the pre-result DOM. Enabled means the load is in
// and no RPC is pending, which is the state the next step depends on.
async function settledSwitch(keyId: string, checked: "true" | "false") {
  await waitFor(() => {
    expect(historySwitch(keyId)).toBeEnabled();
    expect(historySwitch(keyId).getAttribute("aria-checked")).toBe(checked);
  });
}

describe("AllocatorExchangeManager — departed-account history overview", () => {
  it("a disconnected key on its own account shows it counts until its disconnect day, switch on", async () => {
    RETURNS_DAYS = { "key-live": ["2026-06-01", "2026-06-30"], "key-dep": ["2026-06-01", "2026-06-12"] };
    ANCHORED = new Set(["key-dep"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[LIVE, departed({ venue_account_id: "acct-dep" })]}
      />,
    );
    // While the days load the line says so; it never guesses a day.
    expect(historyBlock("key-dep").textContent).toContain("Checking this key's history");
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain(
        "History included until Jun\u00a010,\u00a02026.",
      ),
    );
    // F-11: the block carries no raw ISO day.
    expect(historyBlock("key-dep").textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(historySwitch("key-dep").getAttribute("aria-checked")).toBe("true");
    // The first and last returns day come from one ascending and one
    // descending limit(1) read per key, through the owner's own client.
    const depReads = csvReads.filter((r) => r.keyId === "key-dep");
    expect(depReads).toEqual(
      expect.arrayContaining([
        { keyId: "key-dep", ascending: true, limit: 1 },
        { keyId: "key-dep", ascending: false, limit: 1 },
      ]),
    );
  });

  it("a disconnected key whose account is unknown is not included by default, switch off", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain(
        "History not included: we cannot tell whether this key read the same exchange account as a key you still have connected. Include it if it was a different account.",
      ),
    );
    expect(historySwitch("key-dep").getAttribute("aria-checked")).toBe("false");
  });

  it("the switch calls the owner RPC, shows the new state and says the history is recomputed", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    rpcMock.mockResolvedValue({ data: true, error: null });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await settledSwitch("key-dep", "false");
    fireEvent.click(historySwitch("key-dep"));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith("set_departed_key_history_inclusion", {
        p_api_key_id: "key-dep",
        p_inclusion: "include",
      }),
    );
    await settledSwitch("key-dep", "true");
    expect(historyBlock("key-dep").textContent).toContain("History included until Jun\u00a010,\u00a02026.");
    expect(historyBlock("key-dep").textContent).toContain(
      "Your equity history is recomputed with this change within a few minutes.",
    );

    // And back off: 'exclude'.
    fireEvent.click(historySwitch("key-dep"));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenLastCalledWith("set_departed_key_history_inclusion", {
        p_api_key_id: "key-dep",
        p_inclusion: "exclude",
      }),
    );
    await settledSwitch("key-dep", "false");
    expect(historyBlock("key-dep").textContent).toContain("History not included: you excluded it.");
  });

  it("an RPC failure rolls the switch back and shows the error line", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "not_authenticated", details: null, hint: null },
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await settledSwitch("key-dep", "false");
    fireEvent.click(historySwitch("key-dep"));
    const alert = await within(historyBlock("key-dep")).findByRole("alert");
    expect(alert.textContent).toBe(
      "Could not change this key's history: you are signed out or this key is not yours.",
    );
    expect(historySwitch("key-dep").getAttribute("aria-checked")).toBe("false");
    expect(historyBlock("key-dep").textContent).toContain("History not included: we cannot tell");
    expect(historyBlock("key-dep").textContent).not.toContain("recomputed");
  });

  it("maps a running recompose (55006) by code and renders its DETAIL and HINT", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    rpcMock.mockResolvedValue({
      data: null,
      error: {
        code: "55006",
        message: "HISTORY_RECOMPOSE_IN_PROGRESS",
        details:
          "A recompose of your equity history has been running for 3 minute(s). Try again when it finishes; nothing was changed.",
        hint: "If it does not finish, a running worker reclaims a recompose that has run for more than 10 minutes and queues it again. Retry after that.",
      },
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await settledSwitch("key-dep", "false");
    fireEvent.click(historySwitch("key-dep"));
    const alert = await within(historyBlock("key-dep")).findByRole("alert");
    expect(alert.textContent).toBe(
      "A recompose of your equity history has been running for 3 minute(s). Try again when it finishes; nothing was changed. If it does not finish, a running worker reclaims a recompose that has run for more than 10 minutes and queues it again. Retry after that.",
    );
    expect(historySwitch("key-dep").getAttribute("aria-checked")).toBe("false");
  });

  it("a 55006 without DETAIL or HINT falls back to a fixed sentence", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "55006", message: "HISTORY_RECOMPOSE_IN_PROGRESS", details: null, hint: null },
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await settledSwitch("key-dep", "false");
    fireEvent.click(historySwitch("key-dep"));
    const alert = await within(historyBlock("key-dep")).findByRole("alert");
    expect(alert.textContent).toBe(
      "Your history is being recomputed right now. Try again in a few minutes.",
    );
  });

  it("a key that is live again (55000) says so by code, never by message", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    ANCHORED = new Set(["key-dep"]);
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "55000", message: "anything at all", details: null, hint: null },
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await settledSwitch("key-dep", "false");
    fireEvent.click(historySwitch("key-dep"));
    const alert = await within(historyBlock("key-dep")).findByRole("alert");
    expect(alert.textContent).toBe(
      "This key is connected again, so its history always counts. Refresh the page.",
    );
  });

  it("a revoked key that was never disconnected shows the same line and switch", async () => {
    RETURNS_DAYS = { "key-live": ["2026-06-01", "2026-06-30"], "key-rev": ["2026-06-01", "2026-06-08"] };
    ANCHORED = new Set(["key-rev"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          LIVE,
          makeKey({ id: "key-rev", label: "Revoked", sync_status: "revoked", venue_account_id: "acct-rev" }),
        ]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-rev").textContent).toContain("History included until Jun\u00a08,\u00a02026."),
    );
    expect(historySwitch("key-rev").getAttribute("aria-checked")).toBe("true");
    // A live, working key has no history choice.
    expect(screen.queryByTestId("departed-history-key-live")).toBeNull();
  });

  it("a departed key on the same account as a live key stops the day before the live key starts", async () => {
    RETURNS_DAYS = { "key-live": ["2026-06-15", "2026-06-30"], "key-dep": ["2026-06-01", "2026-06-18"] };
    ANCHORED = new Set(["key-dep"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[LIVE, departed({ exchange: "binance", venue_account_id: "acct-live", disconnected_at: "2026-06-18T02:00:00Z" })]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain(
        "History included until Jun\u00a014,\u00a02026. From the next day a key you still have connected reads this account.",
      ),
    );
    // The live key's first day was read too: it bounds the departed one.
    expect(csvReads.some((r) => r.keyId === "key-live" && r.ascending)).toBe(true);
  });

  it("CR-01: a departed key on the same login but another server is its own account, before and after a refresh", async () => {
    // One MT5 login on two broker servers is two accounts (225 CONN-03, CONTEXT
    // Q6). The live key reads srv-b from June 1, the departed key reads srv-a
    // from June 5 and was disconnected June 10. Under the login-only identity the
    // live key would bound the departed one to May 31 and it would count nothing.
    RETURNS_DAYS = { "key-live": ["2026-06-01", "2026-06-30"], "key-dep": ["2026-06-05", "2026-06-12"] };
    ANCHORED = new Set(["key-dep"]);
    const rows = () => [
      makeKey({ id: "key-live", exchange: "mt5", venue_account_id: "L1", venue_server: "srv-b" }),
      departed({
        exchange: "mt5",
        venue_account_id: "L1",
        venue_server: "srv-a",
        disconnected_at: "2026-06-10T15:30:00Z",
      }),
    ];
    const ownAccountLine = "History included until Jun\u00a010,\u00a02026.";
    const sharedLine = "a key you still have connected reads this account";
    const { rerender } = render(<AllocatorExchangeManager hasHoldings={true} initialKeys={rows()} />);
    await waitFor(() => expect(historyBlock("key-dep").textContent).toContain(ownAccountLine));
    expect(historyBlock("key-dep").textContent).not.toContain(sharedLine);

    // router.refresh() delivers a fresh initialKeys array, which merges through
    // normalizeInitialKey(k, prev): the server must survive that copy too.
    rerender(<AllocatorExchangeManager hasHoldings={true} initialKeys={rows()} />);
    await waitFor(() => expect(historyBlock("key-dep").textContent).toContain(ownAccountLine));
    expect(historyBlock("key-dep").textContent).not.toContain(sharedLine);
  });

  it("WR-R2-02: a key whose saved balance is gone does not zero the key it would have covered", async () => {
    // key-a reads acct-9 from June 1 to 15 but has no saved balance, so the
    // derive cannot count it; key-b reads the same account June 5 to 10 and
    // has one. The derive counts key-b's days, so its card must say so, not
    // that an earlier key read them.
    RETURNS_DAYS = { "key-a": ["2026-06-01", "2026-06-15"], "key-b": ["2026-06-05", "2026-06-10"] };
    ANCHORED = new Set(["key-b"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          LIVE,
          departed({ id: "key-a", venue_account_id: "acct-9", disconnected_at: "2026-06-15T12:00:00Z" }),
          departed({ id: "key-b", venue_account_id: "acct-9", disconnected_at: "2026-06-10T12:00:00Z" }),
        ]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-b").textContent).toContain("History included until Jun\u00a010,\u00a02026."),
    );
    expect(historyBlock("key-b").textContent).not.toContain("an earlier key");
    expect(historySwitch("key-b").getAttribute("aria-checked")).toBe("true");
    expect(historyBlock("key-a").textContent).toContain("History not available:");
  });

  it("an included key whose saved balance is gone says its history is not available", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[LIVE, departed({ venue_account_id: "acct-dep" })]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain("History not available:"),
    );
  });

  it("SFH-C4-05: an included key with no saved balance reads OFF, disabled, with no recompute promise", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[LIVE, departed({ venue_account_id: "acct-dep" })]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain("History not available:"),
    );
    // The derive leaves this key out whatever the switch says, so the switch
    // must not read ON beside "not available", nor accept a change.
    expect(historySwitch("key-dep").getAttribute("aria-checked")).toBe("false");
    expect((historySwitch("key-dep") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(historySwitch("key-dep"));
    expect(rpcMock).not.toHaveBeenCalled();
    expect(historyBlock("key-dep").textContent).not.toContain("recomputed");
  });

  it("SFH-C4-05: an unknown-account key with no saved balance does not invite an include", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE, departed()]} />);
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain("History not available:"),
    );
    expect(historyBlock("key-dep").textContent).not.toContain("Include it");
    expect((historySwitch("key-dep") as HTMLButtonElement).disabled).toBe(true);
  });

  it("SFH-C4-06: a row whose last balance read failed says so, not that it was deleted", async () => {
    RETURNS_DAYS = { "key-dep": ["2026-06-01", "2026-06-10"] };
    NULL_ANCHOR = { "key-dep": "balance_error" };
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[LIVE, departed({ venue_account_id: "acct-dep" })]}
      />,
    );
    await waitFor(() =>
      expect(historyBlock("key-dep").textContent).toContain(
        "History not available: the last balance read before this key stopped failed, so there is no balance to measure its history from.",
      ),
    );
    expect(historyBlock("key-dep").textContent).not.toContain("deleted");
  });

  it("the removal dialog never says a delete removes the account's history (P-10)", async () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[LIVE]} />);
    fireEvent.click(screen.getByRole("button", { name: /Disconnect binance key/i }));
    await screen.findByRole("button", { name: "Keep key" });
    expect(screen.queryByText(/Deleting also removes/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

// 294-14 (UI-SPEC S8.2, P-10): the dialog asks the same rule the card and the
// derive use whether this key, once departed, would be left out as an unknown
// account, and the owner's switch rides the removal in the same call.
describe("AllocatorExchangeManager — the include switch with a removal (294-14, S8.2)", () => {
  const LINE =
    "We cannot tell whether this key reads the same exchange account as another key you have connected, so its history is not included by default. Include it if it was a different account.";
  // A live key with no account id: its identity is unknown once it departs.
  const UNKNOWN = makeKey({ id: "key-x", label: "No account id", venue_account_id: null });

  beforeEach(() => {
    RETURNS_DAYS = { "key-x": ["2026-06-01", "2026-06-30"], "key-live": ["2026-06-01", "2026-06-30"] };
    rpcMock.mockResolvedValue({ error: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ feeds: [] }), { status: 200 })),
    );
  });

  async function openDialog(
    key: ReturnType<typeof makeKey> = UNKNOWN,
    role: "allocator" | "manager" = "allocator",
  ) {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[key]} role={role} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: role === "manager" ? "Delete Binance key" : "Disconnect Binance key",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete key" })).toBeEnabled(),
    );
    return document.querySelector("dialog[open]") as HTMLElement;
  }

  const dialogSwitch = (dialog: HTMLElement) =>
    within(dialog).findByRole("switch", { name: "Include this account's history" });

  // WR-01 (PR-3 review): the question needs the key's returns days, so no removal
  // is confirmed before that read answers, and no key is deleted when it failed.
  // `openDialog` waits for Delete key, which these cases hold.
  const FAILED_LINE = "Could not check this key's history. Refresh the page to try again.";
  const removal = (dialog: HTMLElement, name: string) =>
    within(dialog).getByRole("button", { name });
  async function openUntilFeedsAnswer() {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[UNKNOWN]} />);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    const dialog = document.querySelector("dialog[open]") as HTMLElement;
    await within(dialog).findByText("This key feeds no strategy.");
    return dialog;
  }

  it("shows the unknown-identity line with the switch, off by default", async () => {
    const dialog = await openDialog();
    const toggle = await dialogSwitch(dialog);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(dialog).toHaveTextContent(LINE);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it.each([
    ["Disconnect key", "disconnect_allocator_api_key", true, "include"],
    ["Disconnect key", "disconnect_allocator_api_key", false, null],
    ["Delete key", "delete_allocator_api_key", true, "include"],
    ["Delete key", "delete_allocator_api_key", false, null],
  ] as const)("%s with %s, switch on=%s, sends p_history_inclusion %s", async (button, rpc, on, sent) => {
    const dialog = await openDialog();
    const toggle = await dialogSwitch(dialog);
    if (on) fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe(String(on));
    fireEvent.click(within(dialog).getByRole("button", { name: button }));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith(rpc, {
        p_api_key_id: "key-x",
        p_history_inclusion: sent,
      }),
    );
  });

  it("a switch left on is off again when the dialog is reopened", async () => {
    const dialog = await openDialog();
    fireEvent.click(await dialogSwitch(dialog));
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep key" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    const again = await dialogSwitch(document.querySelector("dialog[open]") as HTMLElement);
    expect(again.getAttribute("aria-checked")).toBe("false");
  });

  it("after a Disconnect with the switch on, the key's card holds the history as included", async () => {
    ANCHORED = new Set(["key-x"]);
    const dialog = await openDialog();
    fireEvent.click(await dialogSwitch(dialog));
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect key" }));
    await settledSwitch("key-x", "true");
  });

  it("a returns read that failed for the dialog is read again for the departed card", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ANCHORED = new Set(["key-x"]);
    FAILING_DAY_READS = 2;
    const dialog = await openUntilFeedsAnswer();
    // Nothing to decide from, so nothing is asked, and the dialog says why.
    await within(dialog).findByText(FAILED_LINE);
    expect(within(dialog).queryByRole("switch")).toBeNull();
    fireEvent.click(removal(dialog, "Disconnect key"));
    expect(rpcMock).toHaveBeenCalledWith("disconnect_allocator_api_key", {
      p_api_key_id: "key-x",
      p_history_inclusion: null,
    });
    await settledSwitch("key-x", "false");
  });

  it("holds both buttons until the returns read answers, then the switch's choice rides the call", async () => {
    let answerDayReads!: () => void;
    DAY_READ_GATE = new Promise<void>((resolve) => {
      answerDayReads = resolve;
    });
    const dialog = await openUntilFeedsAnswer();
    expect(removal(dialog, "Disconnect key")).toBeDisabled();
    expect(removal(dialog, "Delete key")).toBeDisabled();
    fireEvent.click(removal(dialog, "Delete key"));
    fireEvent.click(removal(dialog, "Disconnect key"));
    expect(rpcMock).not.toHaveBeenCalled();
    answerDayReads();
    fireEvent.click(await dialogSwitch(dialog));
    fireEvent.click(removal(dialog, "Delete key"));
    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith("delete_allocator_api_key", {
        p_api_key_id: "key-x",
        p_history_inclusion: "include",
      }),
    );
  });

  it("a failed returns read holds Delete key, offers Disconnect and says it could not check", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    FAILING_DAY_READS = 2;
    const dialog = await openUntilFeedsAnswer();
    await within(dialog).findByText(FAILED_LINE);
    expect(removal(dialog, "Delete key")).toBeDisabled();
    expect(removal(dialog, "Disconnect key")).toBeEnabled();
    expect(removal(dialog, "Retry check")).toBeEnabled();
  });

  it.each([
    ["the returns read", false],
    ["the returns read and the feeds read", true],
  ])("Retry check reads again after %s failed", async (_case, feedsFailToo) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    FAILING_DAY_READS = 2;
    // The dialog's own membership read fails once; the list's read is another URL.
    let failures = feedsFailToo ? 1 : 0;
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes("/memberships") && failures-- > 0
        ? new Response("", { status: 500 })
        : new Response(JSON.stringify({ feeds: [] }), { status: 200 }),
    );
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[UNKNOWN]} />);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    const dialog = document.querySelector("dialog[open]") as HTMLElement;
    await within(dialog).findByText(FAILED_LINE);
    await within(dialog).findByText(
      feedsFailToo
        ? "Could not check which strategies this key feeds."
        : "This key feeds no strategy.",
    );
    fireEvent.click(removal(dialog, "Retry check"));
    await dialogSwitch(dialog);
    await within(dialog).findByText("This key feeds no strategy.");
    expect(csvReads).toHaveLength(4);
    expect(within(dialog).queryByText(FAILED_LINE)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Retry check" })).toBeNull();
    expect(removal(dialog, "Delete key")).toBeEnabled();
  });

  it("a returns read that never answers fails at the feeds read's bound and holds nothing for good", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    DAY_READ_GATE = new Promise<void>(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[UNKNOWN]} />);
      fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
      const dialog = document.querySelector("dialog[open]") as HTMLElement;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FEEDS_READ_BOUND_MS - 1);
      });
      expect(removal(dialog, "Disconnect key")).toBeDisabled();
      expect(within(dialog).queryByText(FAILED_LINE)).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(within(dialog).getByText(FAILED_LINE)).toBeInTheDocument();
      expect(removal(dialog, "Disconnect key")).toBeEnabled();
      expect(removal(dialog, "Delete key")).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the dialog's returns read is not kept after it closes: a later open reads again", async () => {
    RETURNS_DAYS = {};
    const dialog = await openDialog();
    await waitFor(() => expect(csvReads).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(dialog).queryByRole("switch")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep key" }));
    // The key has synced since, so it has returns to include.
    RETURNS_DAYS = { "key-x": ["2026-06-01", "2026-06-30"] };
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    await dialogSwitch(document.querySelector("dialog[open]") as HTMLElement);
  });

  it("closing the dialog on a live key leaves a departed sibling's card as it was", async () => {
    // The live key reads the departed key's account, so its days are one of the
    // card's inputs, not the dialog's alone.
    RETURNS_DAYS = { "key-x": ["2026-06-20", "2026-06-30"], "key-dep": ["2026-06-01", "2026-06-12"] };
    ANCHORED = new Set(["key-dep"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-x", venue_account_id: "acct-1", exchange: "okx", label: "Live OKX" }),
          departed({ venue_account_id: "acct-1" }),
        ]}
      />,
    );
    await settledSwitch("key-dep", "true");
    const sentence = historyBlock("key-dep").textContent;
    const reads = csvReads.length;
    fireEvent.click(screen.getByRole("button", { name: "Disconnect OKX key" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete key" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep key" }));
    expect(historyBlock("key-dep").textContent).toBe(sentence);
    expect(csvReads).toHaveLength(reads);
  });

  it.each([
    ["a key whose account is known", makeKey({ id: "key-x", venue_account_id: "acct-x" })],
    ["a key the owner already excluded", makeKey({ id: "key-x", history_inclusion: "exclude" })],
    ["a key with no returns to include", makeKey({ id: "key-empty" })],
  ])("shows no line or switch for %s", async (_case, key) => {
    RETURNS_DAYS = { "key-x": ["2026-06-01", "2026-06-30"] };
    const dialog = await openDialog(key);
    await waitFor(() => expect(csvReads.filter((r) => r.keyId === key.id)).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(dialog).queryByRole("switch")).toBeNull();
    expect(dialog).not.toHaveTextContent("We cannot tell");
  });

  it("a manager, who has no allocator book, is asked nothing and no returns day is read", async () => {
    const dialog = await openDialog(UNKNOWN, "manager");
    expect(within(dialog).queryByRole("switch")).toBeNull();
    expect(csvReads).toHaveLength(0);
  });
});

// Phase 294 KEY-02 (S8.5): a deleted key's history is kept, so the line and the switch stay
// on its row. Without them the owner could never change whether that history counts.
describe("AllocatorExchangeManager — a deleted key keeps its history controls (294-15)", () => {
  it("the tombstone row carries the departed-history line and a live switch", async () => {
    RETURNS_DAYS = { "key-live": ["2026-06-01", "2026-06-30"], "key-dep": ["2026-06-01", "2026-06-12"] };
    ANCHORED = new Set(["key-dep"]);
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          LIVE,
          departed({
            venue_account_id: "acct-dep",
            is_active: false,
            deleted_at: "2026-06-10T15:30:00Z",
          }),
        ]}
      />,
    );
    await settledSwitch("key-dep", "true");
    expect(historyBlock("key-dep").textContent).toContain(
      "History included until Jun\u00a010,\u00a02026.",
    );
    expect(screen.getByTestId("allocator-disconnected-row")).toContainElement(
      historyBlock("key-dep"),
    );
  });
});
