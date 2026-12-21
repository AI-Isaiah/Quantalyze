import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";

// queries.ts is server-only; the adjacency arm renders S2 beside the Exchanges card.
vi.mock("server-only", () => ({}));

import { AllocatorExchangeManager } from "./AllocatorExchangeManager";
import { AumByStrategyTable } from "@/app/(dashboard)/allocations/components/AumByStrategyTable";
import { buildStrategyRows, readKeyTerminals } from "@/lib/aum-breakdown";

/**
 * Phase 289 plan 11 (BAUM-04, BAUM-05, EXPO-02; 288 S9). A key's balance on
 * Profile -> Exchanges reads the SAME per-key terminal S2 prints, and the row names its AUM
 * basis. Every expected string is a hand-typed literal from 289-UI-SPEC section S9 (the
 * oracle is the spec, never the component's own formatter); the days are written out in the
 * app's one day form, whose parts are joined by U+00A0.
 *
 * Orchestrator amendment 2026-12-20 (WR-01, SF-01): a terminal is read only from a row
 * with `is_trustworthy === true` and `version === 2`; a basis or reading day that is null
 * reads as "not recorded", never as account equity.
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

const captureMock = vi.fn();
vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: (...args: unknown[]) => captureMock(...args),
}));

// What the owner's equity_curve read answers, and what it was asked.
let CURVE_ROW: Record<string, unknown> | null = null;
let CURVE_ERROR: { message: string } | null = null;
const curveReads: Array<{ columns: string; kind: string; terminal: string }> = [];

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: vi.fn(),
    from: (table: string) => ({
      select: (columns: string) => {
        if (table === "csv_daily_returns") {
          return {
            eq: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === "allocator_equity_derived") {
          return {
            in: () => Promise.resolve({ data: [], error: null }),
            eq: (_col: string, kind: string) => ({
              maybeSingle: () => {
                curveReads.push({ columns, kind, terminal: "maybeSingle" });
                return Promise.resolve({ data: CURVE_ROW, error: CURVE_ERROR });
              },
            }),
          };
        }
        return { eq: () => Promise.resolve({ count: 0, error: null }) };
      },
    }),
  }),
}));

beforeEach(() => {
  CURVE_ROW = null;
  CURVE_ERROR = null;
  curveReads.length = 0;
  captureMock.mockReset();
  routerRefreshMock.mockReset();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeKey(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "key-usd",
    exchange: "bybit",
    label: "Bybit Main",
    is_active: true,
    sync_status: "complete" as string | null,
    last_sync_at: "2027-03-15T10:00:00Z",
    account_balance_usdt: 480_000 as number | null,
    created_at: "2026-10-01T00:00:00Z",
    sync_error: null,
    last_429_at: null as string | null,
    disconnected_at: null as string | null,
    // A known account id: a key with none is identity-pending, and the book is then held
    // (WR-03), which is its own arm below.
    venue_account_id: "V-0" as string | null,
    account_shared_with_api_key_id: null as string | null,
    account_share_kind: null as string | null,
    history_inclusion: null as string | null,
    account_currency: null as string | null,
    account_balance_native: null as number | string | null,
    account_balance_usdt_close_date: null as string | null,
    ...overrides,
  };
}

function terminalEntry(over: Record<string, unknown> = {}) {
  return {
    api_key_id: "key-usd",
    level_usd: 500_000,
    priced_through: "2027-03-15",
    reading_day: "2027-03-15",
    basis: "account_equity",
    ...over,
  };
}

function curveRow(entries: unknown[], over: Record<string, unknown> = {}) {
  return { version: 2, is_trustworthy: true, key_terminals: entries, ...over };
}

function renderKeys(keys: ReturnType<typeof makeKey>[]) {
  return render(<AllocatorExchangeManager hasHoldings={true} initialKeys={keys} />);
}

function keyRow(label: string): HTMLElement {
  const row = screen
    .getAllByTestId("allocator-key-row")
    .find((el) => within(el).queryByText(label) !== null);
  if (!row) throw new Error(`no active key row labelled ${label}`);
  return row;
}

/** The `<p>` carrying `{exchange} · Read-only · Balance …` for a row. */
function line(label: string): HTMLElement {
  return within(keyRow(label)).getByText(/Read-only/);
}

const basisOf = (label: string) => within(keyRow(label)).queryByTestId("key-aum-basis");

describe("289-11 S9: a key's balance is its terminal (BAUM-04)", () => {
  it("tracer: a USD key's row reads its balance and day from its terminal, not api_keys", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys([makeKey()]);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toBe(
        "Bybit · Read-only · Balance $500,000 · as of Mar 15, 2027",
      ),
    );
    // The shipped api_keys figure is nowhere on the row.
    expect(keyRow("Bybit Main").textContent).not.toContain("$480,000");
  });

  it("a terminal with no reading day prints the balance and no as-of half", async () => {
    CURVE_ROW = curveRow([terminalEntry({ reading_day: null, basis: null })]);
    renderKeys([makeKey()]);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $500,000"),
    );
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("the read is one bounded owner read of the equity_curve row naming three JSON paths", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys([makeKey()]);
    await waitFor(() => expect(curveReads).toHaveLength(1));
    expect(curveReads[0].kind).toBe("equity_curve");
    expect(curveReads[0].terminal).toBe("maybeSingle");
    const columns = curveReads[0].columns.split(",").map((c) => c.trim());
    expect(columns).toEqual([
      "version:payload->version",
      "is_trustworthy:payload->is_trustworthy",
      "key_terminals:payload->key_terminals",
    ]);
  });

  it("a manager is not asked for the allocator's curve", async () => {
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} role="manager" />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(curveReads).toHaveLength(0);
    expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $480,000");
  });
});

describe("289-11 S9: the basis line (BAUM-05)", () => {
  it("account equity: the muted sentence under line 2", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys([makeKey()]);
    const el = await waitFor(() => {
      const found = basisOf("Bybit Main");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(el.textContent).toBe(
      "Counted in AUM as account equity: balance plus open profit and loss.",
    );
    expect(el.className).toContain("text-xs");
    expect(el.className).toContain("text-text-secondary");
    expect(el.className).not.toContain("text-warning");
  });

  it("wallet only: the amber sentence names its day, and never the account-equity line", async () => {
    CURVE_ROW = curveRow([terminalEntry({ level_usd: 480_000, basis: "wallet_only" })]);
    renderKeys([makeKey()]);
    const el = await waitFor(() => {
      const found = basisOf("Bybit Main");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(line("Bybit Main").textContent).toBe(
      "Bybit · Read-only · Balance $480,000 · as of Mar 15, 2027",
    );
    expect(el.textContent).toBe(
      "Counted in AUM as wallet balance only: open profit and loss could not be read on Mar 15, 2027.",
    );
    expect(el.className).toContain("text-xs");
    expect(el.className).toContain("text-warning");
    expect(keyRow("Bybit Main").textContent).not.toContain("as account equity");
  });

  it("a USD key whose basis is not recorded prints the balance and no basis line", async () => {
    CURVE_ROW = curveRow([terminalEntry({ basis: null })]);
    renderKeys([makeKey()]);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toContain("Balance $500,000"),
    );
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("a basis stored without its reading day reads as not recorded on both", async () => {
    CURVE_ROW = curveRow([terminalEntry({ basis: "wallet_only", reading_day: null })]);
    renderKeys([makeKey()]);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $500,000"),
    );
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("a priced BTC key keeps the shipped native segment and carries the account-equity line from its token", async () => {
    CURVE_ROW = curveRow([
      terminalEntry({ api_key_id: "key-btc", level_usd: 26_100, basis: "account_equity" }),
    ]);
    renderKeys([
      makeKey({
        id: "key-btc",
        exchange: "deribit",
        label: "Deribit BTC",
        account_currency: "BTC",
        account_balance_native: 0.4213,
        account_balance_usdt: 26_099.54,
        account_balance_usdt_close_date: "2027-03-14",
      }),
    ]);
    const el = await waitFor(() => {
      const found = basisOf("Deribit BTC");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(line("Deribit BTC").textContent).toBe(
      "Deribit · Read-only · Balance 0.4213 BTC · ≈ $26,100 at Mar 14, 2027 close",
    );
    expect(el.textContent).toBe(
      "Counted in AUM as account equity: balance plus open profit and loss.",
    );
  });

  it("a BTC key whose basis is not recorded (T1 compose) keeps the shipped segment and no basis line", async () => {
    CURVE_ROW = curveRow([
      terminalEntry({ api_key_id: "key-btc", level_usd: 26_100, basis: null, reading_day: null }),
    ]);
    renderKeys([
      makeKey({
        id: "key-btc",
        exchange: "deribit",
        label: "Deribit BTC",
        account_currency: "BTC",
        account_balance_native: 0.4213,
        account_balance_usdt: 26_099.54,
        account_balance_usdt_close_date: "2027-03-14",
      }),
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Deribit BTC").textContent).toBe(
      "Deribit · Read-only · Balance 0.4213 BTC · ≈ $26,100 at Mar 14, 2027 close",
    );
    expect(basisOf("Deribit BTC")).toBeNull();
  });
});

describe("289-11 S9: empty, departed and non-bearer rows keep what they showed before", () => {
  it("a never-read key keeps ' · Balance —' with no basis line", async () => {
    CURVE_ROW = curveRow([]);
    renderKeys([makeKey({ account_balance_usdt: null })]);
    await waitFor(() => expect(curveReads).toHaveLength(1));
    expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance —");
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("a departed key holding a terminal shows no balance and no basis line", async () => {
    CURVE_ROW = curveRow([
      terminalEntry({ api_key_id: "key-revoked" }),
      terminalEntry({ api_key_id: "key-gone" }),
    ]);
    renderKeys([
      makeKey({ id: "key-revoked", label: "Revoked Bybit", sync_status: "revoked" }),
      makeKey({
        id: "key-gone",
        label: "Gone Bybit",
        disconnected_at: "2027-03-01T00:00:00Z",
      }),
    ]);
    await waitFor(() => expect(curveReads).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Revoked Bybit").textContent).toBe("Bybit · Read-only");
    expect(basisOf("Revoked Bybit")).toBeNull();
    expect(screen.queryByText("Gone Bybit")?.closest("div.flex")?.textContent).not.toMatch(
      /Balance|Counted in AUM/,
    );
    expect(screen.queryAllByTestId("key-aum-basis")).toHaveLength(0);
  });

  it("the account's other key names the bearer and carries no balance and no basis line", async () => {
    CURVE_ROW = curveRow([terminalEntry({ api_key_id: "key-a" })]);
    renderKeys([
      makeKey({ id: "key-a", label: "Holder Bybit", venue_account_id: "V-1" }),
      makeKey({
        id: "key-b",
        label: "Member Bybit",
        account_share_kind: "composite_member",
        account_shared_with_api_key_id: "key-a",
      }),
    ]);
    await waitFor(() =>
      expect(line("Holder Bybit").textContent).toContain("Balance $500,000"),
    );
    expect(line("Member Bybit").textContent).toBe("Bybit · Read-only");
    expect(
      within(keyRow("Member Bybit")).getByTestId("balance-shown-elsewhere").textContent,
    ).toBe("Balance shown on Holder Bybit");
    expect(basisOf("Member Bybit")).toBeNull();
    expect(basisOf("Holder Bybit")).not.toBeNull();
  });

  it("the balance sits on the key that holds the terminal, even when the shipped rank would pick its twin (WR-02)", async () => {
    // The compose keeps `key-b` (the marked member that has returns) and writes its terminal.
    // `key-a` is the unmarked, working holder with an api_keys balance, so the shipped rank
    // alone would print `key-a`'s $480,000 here while S2 prints key-b's $500,000.
    CURVE_ROW = curveRow([terminalEntry({ api_key_id: "key-b" })]);
    renderKeys([
      makeKey({ id: "key-a", label: "Holder Bybit", venue_account_id: "V-1" }),
      makeKey({
        id: "key-b",
        label: "Member Bybit",
        account_share_kind: "composite_member",
        account_shared_with_api_key_id: "key-a",
      }),
    ]);
    await waitFor(() =>
      expect(line("Member Bybit").textContent).toContain("Balance $500,000"),
    );
    expect(basisOf("Member Bybit")).not.toBeNull();
    expect(line("Holder Bybit").textContent).toBe("Bybit · Read-only");
    expect(
      within(keyRow("Holder Bybit")).getByTestId("balance-shown-elsewhere").textContent,
    ).toBe("Balance shown on Member Bybit");
    expect(basisOf("Holder Bybit")).toBeNull();
    expect(keyRow("Holder Bybit").textContent).not.toContain("$480,000");
  });

  it("the key list order is unchanged with and without terminals (backstop)", async () => {
    const keys = [
      makeKey({ id: "key-3", label: "Third", venue_account_id: "V-3", account_balance_usdt: 3 }),
      makeKey({ id: "key-1", label: "First", venue_account_id: "V-1", account_balance_usdt: 1 }),
      makeKey({ id: "key-2", label: "Second", venue_account_id: "V-2", account_balance_usdt: 2 }),
    ];
    const order = () =>
      screen
        .getAllByTestId("allocator-key-row")
        .map((el) => el.querySelector("p.font-semibold")?.textContent);
    const { unmount } = renderKeys(keys);
    const before = order();
    await waitFor(() => expect(curveReads).toHaveLength(1));
    unmount();
    CURVE_ROW = curveRow([
      terminalEntry({ api_key_id: "key-2", level_usd: 9_000 }),
      terminalEntry({ api_key_id: "key-1", level_usd: 100 }),
    ]);
    renderKeys(keys);
    await waitFor(() =>
      expect(line("Second").textContent).toContain("Balance $9,000"),
    );
    expect(order()).toEqual(before);
    expect(before).toEqual(["Third", "First", "Second"]);
  });
});

describe("289-13 S9 q4-dash: a live key in the book with no terminal reads Balance — (founder 2026-12-21)", () => {
  const twoAccounts = () => [
    makeKey({ id: "key-usd", label: "Bybit Main", venue_account_id: "V-1" }),
    makeKey({
      id: "key-off",
      label: "Bybit Off Curve",
      venue_account_id: "V-2",
      account_balance_usdt: 123_456,
    }),
  ];

  it("a live key absent from a trusted terminal list prints ' · Balance —' with no basis line and not its api_keys figure", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys(twoAccounts());
    await waitFor(() =>
      expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance —"),
    );
    expect(basisOf("Bybit Off Curve")).toBeNull();
    expect(keyRow("Bybit Off Curve").textContent).not.toContain("$123,456");
    // The contributing key still reads its balance from its terminal (BAUM-04).
    expect(line("Bybit Main").textContent).toBe(
      "Bybit · Read-only · Balance $500,000 · as of Mar\u00a015,\u00a02027",
    );
  });

  it("before the terminal read lands the row keeps the shipped figure (no dash is guessed)", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys(twoAccounts());
    expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance $123,456");
    await waitFor(() =>
      expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance —"),
    );
  });

  it("SR4-M1: a live key that appears after the trusted read keeps the shipped Balance segment, not the dash", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    const { rerender } = renderKeys(twoAccounts());
    await waitFor(() =>
      expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance —"),
    );
    // A key added after mount (the add-key path prepends it; a refresh brings it in the same way).
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          ...twoAccounts(),
          makeKey({
            id: "key-late",
            label: "Bybit Late",
            venue_account_id: "V-4",
            account_balance_usdt: 77_000,
          }),
        ]}
      />,
    );
    await waitFor(() => expect(keyRow("Bybit Late")).toBeTruthy());
    expect(line("Bybit Late").textContent).toBe("Bybit · Read-only · Balance $77,000");
    // The key that was live at the read is still off the book.
    expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance —");
  });

  it("SR4-M1: a key revoked at mount that becomes live afterwards keeps the shipped Balance segment", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    const withRevoked = (syncStatus: string) => [
      makeKey({ id: "key-usd", label: "Bybit Main", venue_account_id: "V-1" }),
      makeKey({
        id: "key-revived",
        label: "Bybit Revived",
        venue_account_id: "V-5",
        sync_status: syncStatus,
        account_balance_usdt: 99_000,
      }),
    ];
    const { rerender } = renderKeys(withRevoked("revoked"));
    await waitFor(() => expect(curveReads).toHaveLength(1));
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toContain("Balance $500,000"),
    );
    rerender(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={withRevoked("complete")} />,
    );
    await waitFor(() =>
      expect(line("Bybit Revived").textContent).toBe("Bybit · Read-only · Balance $99,000"),
    );
  });

  it("a BTC key with no terminal (never priced on the curve's last day) reads ' · Balance —', not its native amount", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys([
      makeKey({ id: "key-usd", label: "Bybit Main", venue_account_id: "V-1" }),
      makeKey({
        id: "key-btc",
        exchange: "deribit",
        label: "Deribit BTC",
        venue_account_id: "V-3",
        account_currency: "BTC",
        account_balance_native: 0.4213,
        account_balance_usdt: null,
      }),
    ]);
    await waitFor(() =>
      expect(line("Deribit BTC").textContent).toBe("Deribit · Read-only · Balance —"),
    );
    expect(basisOf("Deribit BTC")).toBeNull();
  });

  it("a departed key still shows no balance, and an account's non-bearer row still names the bearer", async () => {
    CURVE_ROW = curveRow([terminalEntry({ api_key_id: "key-a" })]);
    renderKeys([
      makeKey({ id: "key-a", label: "Holder Bybit", venue_account_id: "V-1" }),
      makeKey({
        id: "key-b",
        label: "Member Bybit",
        account_share_kind: "composite_member",
        account_shared_with_api_key_id: "key-a",
      }),
      makeKey({ id: "key-gone", label: "Gone Bybit", venue_account_id: "V-9", disconnected_at: "2027-03-01T00:00:00Z" }),
    ]);
    await waitFor(() => expect(line("Holder Bybit").textContent).toContain("Balance $500,000"));
    expect(line("Member Bybit").textContent).toBe("Bybit · Read-only");
    expect(screen.queryByText("Gone Bybit")?.closest("div.flex")?.textContent).not.toMatch(/Balance/);
  });

  it("a manager's key and a key under an unreadable or untrusted book keep the shipped segment", async () => {
    // Untrusted row: no terminal list can be trusted, so no key is known to be off the book.
    CURVE_ROW = curveRow([terminalEntry()], { is_trustworthy: false });
    renderKeys(twoAccounts());
    await waitFor(() => expect(curveReads).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance $123,456");
    cleanup();
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={twoAccounts()} role="manager" />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Bybit Off Curve").textContent).toBe("Bybit · Read-only · Balance $123,456");
  });
});

describe("289-11 S9: trust gates every terminal read (orchestrator amendment, WR-01)", () => {
  it.each([
    ["an untrustworthy row", { is_trustworthy: false }],
    ["a version 1 row", { version: 1 }],
    ["a row whose trust flag is missing", { is_trustworthy: undefined }],
  ])("%s: the shipped api_keys segment and no basis line", async (_name, over) => {
    CURVE_ROW = curveRow([terminalEntry()], over);
    renderKeys([makeKey()]);
    await waitFor(() => expect(curveReads).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $480,000");
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("a row with no terminal list (a payload written before 289) reads as the shipped segment", async () => {
    CURVE_ROW = { version: 2, is_trustworthy: true, key_terminals: null };
    renderKeys([makeKey()]);
    await waitFor(() => expect(curveReads).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $480,000");
    expect(basisOf("Bybit Main")).toBeNull();
  });

  it("a key that holds a terminal keeps it when an exit list also names it (it is in AUM)", async () => {
    // The S9 half of the amendment: the S9 balance reads key_terminals only, so an exit
    // list naming the key changes nothing here. (S3 is not built at this base.)
    CURVE_ROW = curveRow([terminalEntry()], {
      failing_key_exits: [{ api_key_id: "key-usd" }],
      no_capital_exited_keys: [{ api_key_id: "key-usd" }],
    });
    renderKeys([makeKey()]);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toContain("Balance $500,000"),
    );
    expect(basisOf("Bybit Main")).not.toBeNull();
  });
});

describe("289-11 S9: the readiness hold gates the terminals like S1 and S2 (WR-03, SF-04)", () => {
  it.each([
    ["working", "complete"],
    ["failing to sync (key_not_syncing)", "sign_in_failed"],
  ])(
    "a sibling whose account id is not known yet (%s) keeps every row on the shipped segment and prints no basis line",
    async (_name, syncStatus) => {
      CURVE_ROW = curveRow([terminalEntry()]);
      renderKeys([
        makeKey(),
        makeKey({
          id: "key-new",
          label: "New Bybit",
          venue_account_id: null,
          sync_status: syncStatus,
          account_balance_usdt: 90_000,
        }),
      ]);
      await new Promise((r) => setTimeout(r, 50));
      expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $480,000");
      expect(line("New Bybit").textContent).toContain("Balance $90,000");
      expect(screen.queryAllByTestId("key-aum-basis")).toHaveLength(0);
    },
  );

  it("a held book is not asked for the curve at all", async () => {
    CURVE_ROW = curveRow([terminalEntry()]);
    renderKeys([makeKey({ venue_account_id: null })]);
    await new Promise((r) => setTimeout(r, 50));
    expect(curveReads).toHaveLength(0);
  });
});

describe("289-11 S9: a failed terminal read (OI-7, flagged interim)", () => {
  it("falls back to the shipped segment, logs counts only, and reports to Sentry", async () => {
    CURVE_ERROR = { message: "boom for key-usd 500000" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    renderKeys([makeKey()]);
    await waitFor(() => expect(captureMock).toHaveBeenCalledTimes(1));
    expect(line("Bybit Main").textContent).toBe("Bybit · Read-only · Balance $480,000");
    expect(basisOf("Bybit Main")).toBeNull();
    expect(spy).toHaveBeenCalled();
    const [, options] = captureMock.mock.calls[0];
    expect(options.tags).toEqual({ op: "readOwnKeyTerminals" });
    // No id, label or amount leaks into the log or the report.
    const logged = JSON.stringify([spy.mock.calls, captureMock.mock.calls[0][1]]);
    expect(logged).not.toContain("key-usd");
    expect(logged).not.toContain("500000");
  });
});

describe("289-11 BAUM-04 adjacency: S9's balance and S2's Capital are one figure", () => {
  it("prints the same string S2 prints for the same payload", async () => {
    const entries = [
      terminalEntry({ level_usd: 499_999.6 }),
      terminalEntry({ api_key_id: "key-two", level_usd: 250_000.4 }),
    ];
    const payload = curveRow(entries);
    CURVE_ROW = payload;
    const keys = [
      makeKey({ account_balance_usdt: 111 }),
      makeKey({ id: "key-two", label: "Bybit Two", venue_account_id: "V-2", account_balance_usdt: 222 }),
    ];
    const terminals = readKeyTerminals(payload, keys);
    const rows = buildStrategyRows(
      terminals,
      [],
      new Map(keys.map((k) => [k.id, k.label])),
    );
    expect(rows).not.toBeNull();

    const exchanges = renderKeys(keys);
    await waitFor(() =>
      expect(line("Bybit Main").textContent).toContain("Balance $500,000"),
    );
    const s9 = Object.fromEntries(
      keys.map((k) => [k.id, /Balance (\$[\d,]+)/.exec(line(k.label).textContent ?? "")?.[1]]),
    );
    exchanges.unmount();

    render(
      <AumByStrategyTable
        aum={{ usd: 750_000, asOfDay: "2027-03-15" }}
        rows={rows ?? []}
        perKeyReturnsByApiKeyId={{}}
        totalYtdTwr={null}
      />,
    );
    for (const k of keys) {
      const tr = screen
        .getAllByTestId("aum-strategy-row")
        .find((el) => el.getAttribute("data-api-key-id") === k.id) as HTMLElement;
      const capital = within(tr).getAllByRole("cell")[1].textContent;
      expect(s9[k.id]).toBe(capital);
    }
    expect(s9["key-usd"]).toBe("$500,000");
    expect(s9["key-two"]).toBe("$250,000");
  });
});
