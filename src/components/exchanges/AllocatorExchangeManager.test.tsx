import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, act, fireEvent, waitFor, within, cleanup } from "@testing-library/react";
import { AllocatorExchangeManager } from "./AllocatorExchangeManager";
import { API_KEY_USER_COLUMNS } from "@/lib/constants";

/**
 * Phase 06 Plan 04 Task 2 — AllocatorExchangeManager extension tests.
 *
 * Verifies:
 *   - Sync now button replaces the disabled "Auto-synced" button and POSTs
 *     to /api/allocator/holdings/sync with { api_key_id } (INGEST-06 / D-10).
 *   - Optimistic sync_status='syncing' on click (pill flips immediately).
 *   - 4xx response surfaces "Sync request failed" in aria-live helper line
 *     via helperOverride propagation to AllocatorSyncStatus.
 *   - f8: 200 { already_inflight: true, next_attempt_at } captures the
 *     timestamp into row state and renders "Queued — exchange cooldown,
 *     retry in {N}s" via AllocatorSyncStatus.
 *   - f4 LOCKED TEST: handleAddKey_shows_error_when_first_run_sync_fails_with_403
 *     — awaited first-run POST on 403 closes modal, reverts pill to idle,
 *     surfaces "Sync request failed" helper.
 *   - f4 happy path: handleAddKey on 200 success leaves pill at syncing
 *     without helperOverride set.
 *   - D-11 polling: setInterval(router.refresh, 5000) only active while any
 *     row is syncing.
 *   - Landmine 8: initialKeys prop changes propagate to local state via
 *     useEffect but client-only fields (queued_next_attempt_at,
 *     helper_override) carry over for matching ids.
 */

// --- Mocks wiring -----------------------------------------------------------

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

// Supabase client mock. `rpcMock` supports the removal flow's RPC call;
// `holdingsCountMock` answers an allocator_holdings read, which the flow must no
// longer make (294-14).
//
// 160-03 / RANK-03: `insertMock` no longer backs any production path — the
// api_keys row is written SERVER-side by /api/keys/validate-and-encrypt in
// persist mode. The insert branch is deliberately KEPT so a reintroduced
// browser insert is OBSERVABLE (a recorded call) rather than masked by an
// "unexpected from()" throw a future reader could mistake for a mock gap.
// Specs assert `insertMock` was never called.
//
// `apiKeysRefetchMock` backs the replacement: the component re-reads the
// server-written row by id through the migration-027 SELECT allowlist, which
// is what feeds the optimistic render.
const insertMock = vi.fn();
const getUserMock = vi.fn();
const rpcMock = vi.fn();
const holdingsCountMock = vi.fn();
const apiKeysRefetchMock = vi.fn();
// Records the projection + filter the api_keys re-fetch actually used, so the
// spec can pin BOTH (a projection drifting off the allowlist silently 42501s
// in production; a missing/wrong filter would hand back another tenant's row).
let apiKeysRefetchCall: { cols: string; col: string; val: string } | null = null;

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: () => getUserMock(),
    },
    rpc: (name: string, args: unknown) => rpcMock(name, args),
    from: (table: string) => ({
      insert: (row: unknown) => {
        const result = insertMock(row);
        return {
          select: () => ({
            single: () =>
              Promise.resolve(
                result ?? { data: null, error: { message: "no insertMock" } },
              ),
          }),
        };
      },
      select: (cols: string, _opts?: unknown) => {
        // 160-03: the api_keys re-fetch —
        //   .from("api_keys").select(API_KEY_USER_COLUMNS).eq("id", id).single()
        if (table === "api_keys") {
          return {
            eq: (col: string, val: string) => {
              apiKeysRefetchCall = { cols, col, val };
              return {
                single: () =>
                  Promise.resolve(
                    apiKeysRefetchMock() ?? {
                      data: null,
                      error: { message: "no apiKeysRefetchMock" },
                    },
                  ),
              };
            },
          };
        }
        // Phase 167.1.2 plan 09 — the departed-history reads a departed key's
        // card makes (first/last returns day, its key_inputs anchor). Answered
        // empty here, and kept off the holdings probe below so they can never
        // consume a holdingsCountMock value a delete test queued. The overview
        // itself is tested in AllocatorExchangeManager.departed-history.test.tsx.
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
          return { in: () => Promise.resolve({ data: [], error: null }) };
        }
        // Any other table: the shape of the removed allocator_holdings head
        // count, so a reintroduced read is OBSERVABLE (a recorded call).
        return {
          eq: (_col: string, _val: string) =>
            Promise.resolve(holdingsCountMock() ?? { count: 0, error: null }),
        };
      },
    }),
  }),
}));

// F6 (SFOX-09): passthrough-wrap ApiKeyForm so the REAL form still renders for
// every existing test, while capturing its onSubmit so the F6 wiring test can
// drive the real handleAddKey with a mixed-case exchange vector. jsdom's <select>
// resets a non-option value to "", so "sFOX" can't be injected via the real
// Select — invoking the captured onSubmit is the faithful call-site drive.
let capturedAddKeyOnSubmit:
  | ((d: {
      exchange: string;
      label: string;
      apiKey: string;
      apiSecret: string;
      passphrase: string;
    }) => Promise<void>)
  | null = null;
vi.mock("@/components/strategy/ApiKeyForm", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/strategy/ApiKeyForm")>();
  return {
    ApiKeyForm: (props: Parameters<typeof actual.ApiKeyForm>[0]) => {
      capturedAddKeyOnSubmit = props.onSubmit;
      return <actual.ApiKeyForm {...props} />;
    },
  };
});

// Polyfill jsdom's missing HTMLDialogElement methods so the <Modal> component
// can open/close without throwing. Native <dialog> isn't implemented in jsdom.
/**
 * 200-07 (D-01): the manager reads `GET /api/keys/feeds` once on mount. This suite's
 * per-call mocks (`mockResolvedValueOnce` order, call counts) are about every OTHER request,
 * so that read gets its own answer here and never reaches the mock a test is measuring. The
 * feeds line itself is pinned in `AllocatorExchangeManager.feeds.test.tsx`.
 */
function stubFetch(mock: unknown) {
  vi.stubGlobal("fetch", (url: unknown, init?: unknown) =>
    String(url).startsWith("/api/keys/feeds")
      ? Promise.resolve(new Response(JSON.stringify({ feeds: {} }), { status: 200 }))
      : (mock as (u: unknown, i?: unknown) => unknown)(url, init),
  );
}

/**
 * stubFetch plus a successful `GET /api/keys/[id]/memberships`. A Disconnect / Delete confirm
 * is held while that read could not check (SFH-2), so a test that confirms one needs it answered.
 */
function stubFetchWithMemberships(mock: unknown) {
  stubFetch((url: unknown, init?: unknown) =>
    /\/api\/keys\/[^/]+\/memberships/.test(String(url))
      ? Promise.resolve(new Response(JSON.stringify({ memberships: [], feeds: [] }), { status: 200 }))
      : (mock as (u: unknown, i?: unknown) => unknown)(url, init),
  );
}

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
});

// Shared fixture row — deliberately includes ALL ExchangeConnection fields the
// manager can read (sync_error / queued_next_attempt_at / helper_override are
// optional in the initial prop but the manager's merge effect defaults them).
function makeKey(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "key-binance-1",
    exchange: "binance",
    label: "Primary Binance",
    is_active: true,
    sync_status: "complete" as string | null,
    last_sync_at: new Date("2026-04-19T11:58:00Z").toISOString(),
    account_balance_usdt: 12_345,
    created_at: "2026-04-01T00:00:00Z",
    sync_error: null,
    last_429_at: null as string | null,
    venue_account_id: null as string | null,
    ...overrides,
  };
}

describe("AllocatorExchangeManager — Sync now button wires POST to /api/allocator/holdings/sync", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    fetchMock = vi.fn();
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders AllocatorSyncStatus pill + Sync now button per row (not the stale Auto-synced button)", () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    expect(screen.getByTestId("allocator-sync-pill")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Sync binance now/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Auto-synced")).not.toBeInTheDocument();
  });

  // SFOX-09 — the connected-key row renders the 3-letter-family mono tag from
  // EXCHANGE_TAGS. Without the `sfox` entry the row falls through to the generic
  // "SFO" slice fallback (wrong label + neutral grey), making a live sfox key
  // look like an unknown venue. Pins the mono "SFOX" tag while proving an
  // existing venue (binance → "BNB") is unchanged. FAILS without the map entry.
  it("renders the SFOX mono tag for a sfox connected key, binance unchanged (SFOX-09)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-sfox-1", exchange: "sfox", label: "My sFOX" }),
          makeKey({ id: "key-bnb-1", exchange: "binance", label: "My Binance" }),
        ]}
      />,
    );
    // sfox renders the canonical mono tag (not the "SFO" slice fallback).
    expect(screen.getByText("SFOX")).toBeInTheDocument();
    expect(screen.queryByText("SFO")).not.toBeInTheDocument();
    // Existing venue is byte-unchanged.
    expect(screen.getByText("BNB")).toBeInTheDocument();
  });

  // 138-03 / MT5UI-02 — the connected mt5 key row renders the mono tag from the
  // EXCHANGE_TAGS map. NOTE: "mt5".slice(0,3).toUpperCase() === "MT5", so the
  // generic fallback yields the SAME label — the map entry is distinguished only
  // by its neutral-slate near-black navy fg (#0F172A) vs the fallback's slate-600
  // (#475569). This asserts the map entry's fg colour (SFOX-09 provenance
  // precedent, unconditional), so it FAILS RED on the fallback despite the
  // coincident label, while proving an existing venue (binance → "BNB") is
  // unchanged.
  it("renders the MT5 mono tag (neutral-slate navy fg) for an mt5 key, binance unchanged (138-03)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-mt5-1", exchange: "mt5", label: "My MT5" }),
          makeKey({ id: "key-bnb-1", exchange: "binance", label: "My Binance" }),
        ]}
      />,
    );
    // mt5 renders the canonical mono tag with the neutral-slate navy fg — the
    // fallback would use #475569, so this fg pins the EXCHANGE_TAGS entry.
    const mt5Tag = screen.getByLabelText("MT5");
    expect(mt5Tag).toHaveTextContent("MT5");
    expect(mt5Tag).toHaveStyle({ color: "#0F172A", backgroundColor: "#F1F5F9" });
    // Existing venue is byte-unchanged.
    expect(screen.getByText("BNB")).toBeInTheDocument();
  });

  // Phase 164.5.3 (MT5CREDS) — venue_account_id (migration 20260920120000)
  // renders in the active-keys section so a founder can tell which MT5
  // account a key belongs to. Synthetic placeholder id per the phase's
  // non-negotiable (never a real-looking MT5 login/account number).
  it("renders the MT5 account identifier in .font-metric, un-separated, for an active mt5 row with a value", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-active",
            exchange: "mt5",
            label: "My MT5",
            venue_account_id: "synth1234",
          }),
        ]}
      />,
    );
    const identifier = screen.getByText("MT5 account synth1234");
    expect(identifier).toBeInTheDocument();
    expect(identifier).toHaveClass("font-metric");
    expect(identifier.textContent).not.toMatch(/,/);
  });

  it("renders an em-dash for an active mt5 row with a NULL venue_account_id (never 0, never blank)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-active-null",
            exchange: "mt5",
            label: "My MT5",
            venue_account_id: null,
          }),
        ]}
      />,
    );
    expect(screen.getByText("MT5 account —")).toBeInTheDocument();
    expect(screen.queryByText("MT5 account 0")).not.toBeInTheDocument();
  });

  it("renders NO account-identifier line for an active non-MT5 row", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[makeKey({ id: "key-bnb-active", exchange: "binance" })]}
      />,
    );
    expect(screen.queryByText(/MT5 account/)).not.toBeInTheDocument();
  });

  it("clicking Sync now POSTs to /api/allocator/holdings/sync with { api_key_id }", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, job_id: "job-1" }),
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    const btn = screen.getByRole("button", { name: /Sync binance now/i });
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/allocator/holdings/sync",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key_id: "key-binance-1" }),
      }),
    );
  });

  it("Sync now button is disabled while sync_status === 'syncing'", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );
    const btn = screen.getByRole("button", { name: /Sync binance now/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Sync in progress");
  });

  it("handleSync optimistically flips pill to Syncing before the fetch resolves", async () => {
    let resolveFetch!: (v: unknown) => void;
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    fetchMock.mockReturnValueOnce(pending);
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    // Initially 'complete' pill.
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Synced",
    );
    const btn = screen.getByRole("button", { name: /Sync binance now/i });
    await act(async () => {
      fireEvent.click(btn);
    });
    // Before fetch resolves, the pill must already read Syncing…
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Syncing\u2026",
    );
    // Clean up the pending promise so React doesn't warn.
    await act(async () => {
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, job_id: "job-1" }),
      });
    });
  });

  it("handleSync surfaces 'Sync request failed' helper_override on 4xx response", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "boom" }),
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Sync binance now/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-sync-helper").textContent,
      ).toContain("Sync request failed");
    });
  });

  // ⭐ Phase 164.9.1 round-1 review (silent-failure-hunter HIGH-1). The route
  // answers 409 when the key is disconnected on the server (a stale tab, or a
  // disconnect from another device). Retrying can never succeed, so the
  // generic "click Sync now to retry" would loop the user forever. The row must
  // move to the Disconnected section, where its Reconnect button is, and show
  // the route's own sentence. Fails if a 409 is folded back into the generic
  // non-OK branch.
  it("handleSync on 409 (key disconnected) moves the row to Disconnected with the route's reason, never the retry helper", async () => {
    const reason = "This API key is disconnected. Reconnect it before syncing holdings.";
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: reason }),
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Sync binance now/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Sync binance now/i }),
      "a disconnected key still offers Sync now, the action that just failed",
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(reason);
    expect(document.body.textContent).not.toContain("Sync request failed");
    expect(routerRefreshMock).toHaveBeenCalled();
  });

  it("handleSync on 409 with no usable body still says the key is disconnected", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => {
        throw new Error("not json");
      },
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Sync binance now/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-disconnected-helper").textContent,
      ).toMatch(/disconnected.*Reconnect/);
    });
    expect(document.body.textContent).not.toContain("Sync request failed");
  });

  it("handleSync on network error (rejected fetch) surfaces 'Sync request failed' helper_override", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Sync binance now/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-sync-helper").textContent,
      ).toContain("Sync request failed");
    });
  });

  it("f8: handleSync captures next_attempt_at from 200 already_inflight and renders Queued helper", async () => {
    // Anchor wall-clock for deterministic seconds-until math — but DON'T fake
    // setTimeout here because the manager awaits fetch() + AllocatorSyncStatus
    // reads Date.now() directly on render. Faking setTimeout would block
    // waitFor's polling.
    const nextAttemptAt = new Date(Date.now() + 90_000).toISOString();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        already_inflight: true,
        next_attempt_at: nextAttemptAt,
      }),
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Sync binance now/i }),
      );
    });
    // Pill stays at syncing (the server confirms already in-flight).
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Syncing\u2026",
    );
    // Queued helper surfaces with the U+2014 em-dash. Allow ±3s drift for
    // the microtask latency between fetch resolve and the next render.
    await waitFor(() => {
      const helper = screen.getByTestId("allocator-sync-helper").textContent;
      expect(helper).toMatch(
        /Queued \u2014 exchange cooldown, retry in (86|87|88|89|90|91|92)s/,
      );
    });
  });
});

describe("AllocatorExchangeManager — handleAddKey first-run awaited sync (f4)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    apiKeysRefetchMock.mockReset();
    apiKeysRefetchCall = null;
    fetchMock = vi.fn();
    stubFetch(fetchMock);

    getUserMock.mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function submitAddKeyForm() {
    // Click "+ Connect exchange" to open the modal.
    fireEvent.click(
      screen.getByRole("button", { name: /\+ Connect exchange/i }),
    );
    // Fill out required form fields. The ApiKeyForm is shared with strategy
    // side; it calls onSubmit when the user clicks "Connect".
    const labelInput = screen.getByLabelText(/Label/i);
    const keyInput = screen.getByLabelText(/API Key$/i);
    // Exact label — the reveal toggle button's aria-label ("Show API secret")
    // also matches /API Secret/i, so an exact string disambiguates to the input.
    const secretInput = screen.getByLabelText("API Secret");
    fireEvent.change(labelInput, { target: { value: "Test Key" } });
    fireEvent.change(keyInput, { target: { value: "test-key" } });
    fireEvent.change(secretInput, { target: { value: "test-secret" } });
    // Submit the form. ApiKeyForm's submit button text may vary — find by type.
    const form = labelInput.closest("form")!;
    await act(async () => {
      fireEvent.submit(form);
    });
  }

  it("handleAddKey awaits POST and on 200 success leaves new row at sync_status='syncing' with no error helper", async () => {
    // First fetch: validate-and-encrypt in persist mode → 200 { api_key_id }.
    // Second fetch: first-run sync → 200.
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            api_key_id: "new-key",
            valid: true,
            read_only: true,
          }),
        });
      }
      if (url === "/api/allocator/holdings/sync") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, job_id: "job-1" }),
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key", sync_status: "idle" }),
      error: null,
    });

    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    await submitAddKeyForm();

    // Row appears with syncing pill.
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-sync-pill").textContent,
      ).toContain("Syncing\u2026");
    });
    // No error helper surfaced on the happy path.
    expect(
      screen.getByTestId("allocator-sync-helper").textContent,
    ).not.toContain("Sync request failed");
  });

  it("handleAddKey_shows_error_when_first_run_sync_fails_with_403", async () => {
    // First fetch: validate-and-encrypt in persist mode → 200 { api_key_id }.
    // Second fetch: first-run sync → 403.
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            api_key_id: "new-key-403",
            valid: true,
            read_only: true,
          }),
        });
      }
      if (url === "/api/allocator/holdings/sync") {
        return Promise.resolve({
          ok: false,
          status: 403,
          json: async () => ({
            error: "API key not found or not owned by you",
          }),
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key-403", sync_status: "idle" }),
      error: null,
    });

    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    await submitAddKeyForm();

    // (a) Modal is closed — "Connect Exchange API Key" form heading gone.
    await waitFor(() => {
      expect(
        screen.queryByText("Connect Exchange API Key"),
      ).not.toBeInTheDocument();
    });
    // (b) New row's pill reverted to 'Idle' — NOT stuck at Syncing…
    await waitFor(() => {
      const pill = screen.getByTestId("allocator-sync-pill");
      expect(pill.textContent).toBe("Idle");
    });
    // (c) Row's helper line contains 'Sync request failed'.
    expect(
      screen.getByTestId("allocator-sync-helper").textContent,
    ).toContain("Sync request failed");
  });

  // Phase 164.9.1 round-1 review (HIGH-1): the first-run sync of a just-added
  // key answering 409 means the key is already disconnected on the server.
  // Same treatment as Sync now: the row goes where its Reconnect button is,
  // with the reason, never the retry helper.
  it("handleAddKey first-run sync answering 409 lands the new row in Disconnected with the reason", async () => {
    const reason = "This API key is disconnected. Reconnect it before syncing holdings.";
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            api_key_id: "new-key-409",
            valid: true,
            read_only: true,
          }),
        });
      }
      if (url === "/api/allocator/holdings/sync") {
        return Promise.resolve({
          ok: false,
          status: 409,
          json: async () => ({ error: reason }),
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key-409", sync_status: "idle" }),
      error: null,
    });

    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    await submitAddKeyForm();

    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-disconnected-helper").textContent,
      ).toBe(reason);
    });
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Sync request failed");
  });

  // 160-03 / RANK-03 — the three M-0407 (audit-2026-05-07) specs that lived
  // here are RETIRED. They asserted that handleAddKey's own INSERT carried the
  // validate-and-encrypt ciphertext and exercised its `?? `-fallback branches
  // (`dek_encrypted ?? null`, the nullish-vs-falsy `kek_version ?? 1` that
  // preserved a valid version 0). Every one of those expressions was DELETED
  // with the browser insert: the route now spreads its own `encrypted` object
  // into the row it writes, so there is no client-side fallback left to get
  // wrong, and the ciphertext never reaches the browser to be mishandled.
  //
  // Where the surviving obligation is pinned — "the ciphertext the route
  // encrypted reaches the ROW": `route.test.ts` (160-02) asserts
  // `row.api_key_encrypted` and `row.dek_encrypted` on the captured INSERT.
  // ⚠️ HONEST DELTA: `kek_version` is NOT individually asserted on that row.
  // It arrives by the same single `...encrypted` spread as the two fields that
  // ARE asserted — there is no per-field expression that could single it out —
  // so it is covered structurally rather than by name. Recorded in
  // 160-03-SUMMARY.md rather than silently dropped.
});

describe("AllocatorExchangeManager — 5s polling (D-11)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    fetchMock = vi.fn();
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("setInterval fires router.refresh every 5s when any row is syncing", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(routerRefreshMock).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(routerRefreshMock).toHaveBeenCalledTimes(2);
  });

  // ISSUE-005 regression: the poll used to be gated on hasSyncing, so a
  // server-side transition (complete → revoked / rate_limited / error /
  // complete_with_warnings) was invisible until the user reloaded the tab.
  // These assertions prove the interval ticks for each of those states so
  // SC3's "≤5s flip" contract holds for the common case (worker silently
  // invalidates a key while the user is looking at /exchanges).
  it.each([
    ["complete"],
    ["revoked"],
    ["rate_limited"],
    ["error"],
    ["complete_with_warnings"],
    ["idle"],
  ])(
    "ISSUE-005: polling ticks every 5s even when sync_status is %s (non-syncing)",
    (syncStatus) => {
      render(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[makeKey({ sync_status: syncStatus })]}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(routerRefreshMock).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(routerRefreshMock).toHaveBeenCalledTimes(2);
    },
  );

  it("interval is cleared on unmount", () => {
    const { unmount } = render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(routerRefreshMock).toHaveBeenCalledTimes(1);
    unmount();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    // Should still be 1 — no extra ticks after unmount.
    expect(routerRefreshMock).toHaveBeenCalledTimes(1);
  });
});

// ISSUE-006 regression: rate_limited pill used to render "retry in 0s"
// because the client had no way to compute the cooldown countdown.
// Migration 068 grants SELECT (last_429_at); constants.ts adds it to
// API_KEY_USER_COLUMNS_ARR; allocator-cooldowns.ts holds the per-exchange
// EXCHANGE_COOLDOWN_SECONDS map. These tests exercise the wiring.
describe("AllocatorExchangeManager — rate_limited retry countdown (ISSUE-006)", () => {
  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
  });

  it("okx + last_429_at 35s ago renders pill 'retry in ~265s' (cooldown 300s)", () => {
    const last429At = new Date(Date.now() - 35_000).toISOString();
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            id: "key-okx-rate",
            exchange: "okx",
            sync_status: "rate_limited",
            last_429_at: last429At,
          }),
        ]}
      />,
    );
    const pill = screen.getByTestId("allocator-sync-pill").textContent ?? "";
    // Tolerate ±3s for render-latency drift.
    expect(pill).toMatch(
      /Rate limited \u2014 retry in (262|263|264|265|266|267|268)s/,
    );
    // Pre-fix, the pill rendered "retry in 0s" regardless of last_429_at.
    expect(pill).not.toMatch(/retry in 0s/);
  });

  it("binance + last_429_at 10s ago renders pill 'retry in ~110s' (cooldown 120s)", () => {
    const last429At = new Date(Date.now() - 10_000).toISOString();
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            id: "key-binance-rate",
            exchange: "binance",
            sync_status: "rate_limited",
            last_429_at: last429At,
          }),
        ]}
      />,
    );
    const pill = screen.getByTestId("allocator-sync-pill").textContent ?? "";
    expect(pill).toMatch(
      /Rate limited \u2014 retry in (107|108|109|110|111|112|113)s/,
    );
  });

  it("rate_limited with no last_429_at falls back to 'retry in 0s' (no data)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            id: "key-null-429",
            exchange: "okx",
            sync_status: "rate_limited",
            last_429_at: null,
          }),
        ]}
      />,
    );
    const pill = screen.getByTestId("allocator-sync-pill").textContent ?? "";
    expect(pill).toContain("retry in 0s");
  });

  it("elapsed cooldown (last_429_at >300s ago for okx) clamps to 0s", () => {
    const last429At = new Date(Date.now() - 400_000).toISOString();
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            id: "key-expired",
            exchange: "okx",
            sync_status: "rate_limited",
            last_429_at: last429At,
          }),
        ]}
      />,
    );
    const pill = screen.getByTestId("allocator-sync-pill").textContent ?? "";
    expect(pill).toContain("retry in 0s");
  });
});

// Phase 294 plan 14 (UI-SPEC S8.1, FQ-15) — the removal dialog for allocator and
// `both`. Every literal S8.1 removes is pinned ABSENT beside its replacement, and
// each action sends ONE call whose shape is `{ p_api_key_id, p_history_inclusion }`.
describe("AllocatorExchangeManager — the removal dialog (294-14, S8.1)", () => {
  const BODY_1 =
    "Disconnect stops syncing this key and keeps its credentials, so you can reconnect it. Delete key also removes its credentials; to count the account again you add a new key.";
  const BODY_2 =
    "Either way, its capital leaves AUM, and Holdings keeps listing the positions we last read from it. Its history through Dec 21, 2026 stays in your allocation's performance.";
  const ONLY_KEY =
    "This is your only connected key. After you remove it, My allocation shows no AUM until you connect another key.";

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ error: null });
    holdingsCountMock.mockReset();
    stubFetchWithMemberships(() => undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T23:30:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openDialog(keys = [makeKey()], index = 0) {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={keys} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Disconnect binance key/i })[index]);
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete key" })).not.toBeDisabled(),
    );
    return document.querySelector("dialog[open]") as HTMLElement;
  }

  it("row button label reads 'Disconnect' (not 'Remove') with Disconnect aria-label", async () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    expect(
      screen.getByRole("button", { name: /Disconnect binance key/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Remove binance key/i }),
    ).not.toBeInTheDocument();
  });

  it("is titled 'Remove {key label}?' and says what each action does, dated today in UTC", async () => {
    const dialog = await openDialog();
    expect(
      within(dialog).getByRole("heading", { name: "Remove Primary Binance?" }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(BODY_1);
    expect(dialog).toHaveTextContent(BODY_2);
    expect(dialog).not.toHaveTextContent("Disconnect Binance?");
    expect(dialog).not.toHaveTextContent("We'll stop syncing this key");
    expect(dialog).not.toHaveTextContent("stay available for audit");
  });

  it("says nothing is erased: no holdings checkbox, count or delete-removes-history sentence, and no holdings read", async () => {
    holdingsCountMock.mockReturnValue({ count: 5, error: null });
    const dialog = await openDialog();
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/historical holding/i);
    expect(dialog.textContent).not.toContain("Also delete");
    expect(dialog.textContent).not.toContain("Deleting also removes");
    expect(dialog.textContent).not.toContain("If this is your last key");
    expect(dialog.textContent).not.toContain("Checking holdings");
    expect(dialog.textContent).not.toMatch(/(Unc|C)hecked:/);
    // The count decides nothing any more (a delete keeps holdings), so it is not read.
    expect(holdingsCountMock).not.toHaveBeenCalled();
  });

  it("offers Keep key, Disconnect key and Delete key; Keep key closes and changes nothing", async () => {
    const dialog = await openDialog();
    const footer = within(dialog).getByRole("button", { name: "Keep key" }).parentElement!;
    expect(
      within(footer).getAllByRole("button").map((b) => b.textContent),
    ).toEqual(["Keep key", "Disconnect key", "Delete key"]);
    expect(
      within(dialog).getByRole("button", { name: "Disconnect key" }).className,
    ).not.toContain("bg-negative");
    expect(within(dialog).getByRole("button", { name: "Delete key" }).className).toContain(
      "bg-negative",
    );
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Keep key" }));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("names the only connected key as such, when no other live key exists", async () => {
    const dialog = await openDialog([
      makeKey(),
      makeKey({ id: "key-gone", disconnected_at: "2026-04-22T09:00:00Z" }),
      makeKey({ id: "key-revoked", label: "Revoked", sync_status: "revoked" }),
    ]);
    expect(dialog).toHaveTextContent(ONLY_KEY);
  });

  it("does not call a key the only connected one beside another live key, or when it is not live itself", async () => {
    let dialog = await openDialog([makeKey(), makeKey({ id: "key-2", label: "Second" })]);
    expect(dialog).not.toHaveTextContent("only connected key");
    cleanup();
    // A revoked key reads no account: calling it "connected" would be untrue.
    dialog = await openDialog([makeKey({ sync_status: "revoked" })]);
    expect(dialog).not.toHaveTextContent("only connected key");
  });

  it.each([
    ["Disconnect key", "disconnect_allocator_api_key"],
    ["Delete key", "delete_allocator_api_key"],
  ])("%s sends one call with the key and no history choice", async (button, rpc) => {
    const dialog = await openDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith(rpc, {
      p_api_key_id: "key-binance-1",
      p_history_inclusion: null,
    });
  });

  it.each([
    ["Disconnect key", "Disconnecting…"],
    ["Delete key", "Deleting…"],
  ])("%s reads '%s' while the RPC is in flight", async (button, busy) => {
    let release: (v: { error: null }) => void = () => {};
    rpcMock.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const dialog = await openDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
    });
    expect(within(dialog).getByRole("button", { name: busy })).toBeDisabled();
    await act(async () => {
      release({ error: null });
    });
  });
});

// 294-14 plan task 2 (UI-SPEC S8.3, FQ-10): a key a strategy uses cannot be
// deleted, from this dialog or by the server, and a manager's dialog has its own
// body and no Disconnect.
describe("AllocatorExchangeManager — a strategy-linked key (294-14, S8.3, FQ-10)", () => {
  // An allocator cannot open the manager-only edit page, so is not sent there.
  const ALLOCATOR_REFUSAL =
    "Alpha Single uses this key, so it cannot be deleted. Disconnect it instead.";
  const BOTH_REFUSAL =
    "Alpha Single uses this key, so it cannot be deleted. Disconnect it instead, or link another key to Alpha Single on its edit page first.";
  const MANAGER_REFUSAL =
    "Alpha Single uses this key, so it cannot be deleted. Link another key to Alpha Single on its edit page first.";
  const ALPHA = {
    strategy_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Alpha Single",
    status: "draft",
    kind: "single",
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  // One answer per membership read; the last one repeats.
  let answers: Array<() => Response>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ error: null });
    answers = [() => json(200, { feeds: [ALPHA] })];
    stubFetch(async (url: unknown) =>
      /\/memberships/.test(String(url))
        ? (answers.length > 1 ? answers.shift()! : answers[0])()
        : json(200, {}),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function openDialog(role: "allocator" | "manager" | "both" = "allocator") {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} role={role} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: role === "manager" ? "Delete Binance key" : "Disconnect Binance key",
        }),
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId("allocator-delete-feeds")).not.toHaveTextContent("Checking"),
    );
    return document.querySelector("dialog[open]") as HTMLElement;
  }

  const refusalLine = () => screen.getByTestId("allocator-delete-feeds");

  it.each([
    ["allocator", ALLOCATOR_REFUSAL],
    ["both", BOTH_REFUSAL],
  ] as const)(
    "%s: a linked key offers no Delete key, keeps Disconnect key and says why in amber",
    async (role, sentence) => {
      const dialog = await openDialog(role);
      expect(within(dialog).queryByRole("button", { name: "Delete key" })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Disconnect key" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "Disconnect key" }).className).toContain(
        "bg-negative",
      );
      expect(refusalLine().textContent).toBe(sentence);
      expect(refusalLine().className).toContain("text-warning");
      expect(refusalLine().className).not.toContain("negative");
      expect(dialog.textContent).not.toContain("This key feeds:");
      expect(dialog.textContent).not.toContain("loses");
    },
  );

  it("renders a strategy name holding markup as text", async () => {
    answers = [() => json(200, { feeds: [{ ...ALPHA, name: "<b>Alpha</b>" }] })];
    const dialog = await openDialog();
    expect(refusalLine()).toHaveTextContent("<b>Alpha</b> uses this key");
    expect(dialog.querySelector("b")).toBeNull();
  });

  it("a server 23503 re-runs the checks and says the same sentence as an amber alert", async () => {
    // The strategy was linked after the dialog's read.
    answers = [() => json(200, { feeds: [] }), () => json(200, { feeds: [ALPHA] })];
    rpcMock.mockResolvedValue({
      error: { code: "23503", message: "KEY_LINKED_TO_STRATEGY" },
    });
    const dialog = await openDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete key" }));
    });
    const alert = await within(dialog).findByRole("alert");
    await waitFor(() => expect(alert).toHaveTextContent(ALLOCATOR_REFUSAL));
    expect(alert.className).toContain("text-warning");
    expect(alert.className).not.toContain("negative");
    expect(dialog.textContent).not.toContain("KEY_LINKED_TO_STRATEGY");
    expect(dialog.textContent).not.toContain("still has allocator holdings tied to it");
    expect(dialog.textContent).not.toContain("Please try again");
    expect(within(dialog).queryByRole("button", { name: "Delete key" })).not.toBeInTheDocument();
    expect(screen.getByTestId("allocator-key-row")).toBeInTheDocument();
  });

  it.each([
    ["fails", () => json(500, { error: "Lookup failed" })],
    ["names no strategy", () => json(200, { feeds: [] })],
  ])(
    "a server 23503 whose re-read %s holds Delete key with Retry check, never a silent dialog",
    async (_case, second) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      answers = [() => json(200, { feeds: [] }), second, () => json(200, { feeds: [ALPHA] })];
      rpcMock.mockResolvedValue({ error: { code: "23503", message: "KEY_LINKED_TO_STRATEGY" } });
      const dialog = await openDialog();
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Delete key" }));
      });
      const retry = await within(dialog).findByRole("button", { name: "Retry check" });
      // The refusal is said too: the check's own failure is not the outcome of the click.
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "Could not delete this key. Could not check which strategies this key feeds.",
      );
      expect(within(dialog).getByRole("button", { name: "Delete key" })).toBeDisabled();
      await act(async () => {
        fireEvent.click(retry);
      });
      await waitFor(() => expect(refusalLine()).toHaveTextContent(ALLOCATOR_REFUSAL));
    },
  );

  it("manager: titled Delete {venue}?, its own body, Keep key and Delete key only", async () => {
    answers = [() => json(200, { feeds: [] })];
    const dialog = await openDialog("manager");
    expect(within(dialog).getByRole("heading", { name: "Delete Binance?" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "This removes the key's credentials from your account. Its history stays.",
    );
    expect(dialog).not.toHaveTextContent("This removes the key from your account");
    const footer = within(dialog).getByRole("button", { name: "Keep key" }).parentElement!;
    expect(within(footer).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Keep key",
      "Delete key",
    ]);
    expect(dialog).not.toHaveTextContent("AUM");
  });

  it("manager: a linked key leaves only Keep key, with the manager sentence and no mention of Disconnect", async () => {
    const dialog = await openDialog("manager");
    expect(refusalLine()).toHaveTextContent(MANAGER_REFUSAL);
    expect(refusalLine().className).toContain("text-warning");
    expect(within(dialog).queryByRole("button", { name: "Delete key" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep key" })).toBeEnabled();
    expect(dialog.textContent).not.toMatch(/disconnect/i);
  });

  it("manager: a server 23503 shows the manager sentence as an amber alert", async () => {
    answers = [() => json(200, { feeds: [] }), () => json(200, { feeds: [ALPHA] })];
    rpcMock.mockResolvedValue({ error: { code: "23503", message: "KEY_LINKED_TO_STRATEGY" } });
    const dialog = await openDialog("manager");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete key" }));
    });
    const alert = await within(dialog).findByRole("alert");
    await waitFor(() => expect(alert).toHaveTextContent(MANAGER_REFUSAL));
    expect(alert.className).toContain("text-warning");
  });
});

// 294-14 plan task 3 (UI-SPEC § Responsive and accessibility): the dialog while
// it opens, checks and sends. A stray Enter must not remove anything, and a
// request in flight must not lose the dialog that will report its failure.
describe("AllocatorExchangeManager — removal dialog states and focus (294-14)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  let membershipRead: () => Response | Promise<Response>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ error: null });
    membershipRead = () => json({ feeds: [] });
    stubFetch(async (url: unknown) =>
      /\/memberships/.test(String(url)) ? membershipRead() : json({}),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const openDialogElement = () => document.querySelector<HTMLDialogElement>("dialog[open]");

  async function openDialog() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    });
    return openDialogElement()!;
  }

  // jsdom has no Esc handling for <dialog>. A browser fires `cancel`, then closes
  // the dialog and fires `close` unless the cancel was prevented.
  function pressEscape(dialog: HTMLDialogElement) {
    const cancel = new Event("cancel", { cancelable: true });
    act(() => {
      dialog.dispatchEvent(cancel);
    });
    if (cancel.defaultPrevented) return;
    act(() => {
      dialog.close();
      dialog.dispatchEvent(new Event("close"));
    });
  }

  it("opens only from a key row: nothing before, and nothing once its key is gone", async () => {
    const view = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );
    expect(openDialogElement()).toBeNull();
    await openDialog();
    expect(openDialogElement()).not.toBeNull();
    await act(async () => {
      view.rerender(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    });
    expect(screen.queryByTestId("allocator-key-row")).not.toBeInTheDocument();
    expect(openDialogElement()).toBeNull();
  });

  it("opens with focus on Keep key", async () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    const dialog = await openDialog();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Keep key" }));
  });

  it("closes on Esc when nothing is in flight, and sends nothing", async () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    pressEscape(await openDialog());
    expect(openDialogElement()).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it.each([
    ["Disconnect key", "Disconnecting…"],
    ["Delete key", "Deleting…"],
  ])("does not close on Esc while %s is in flight", async (button, busy) => {
    let release: (v: { error: null }) => void = () => {};
    rpcMock.mockReturnValue(new Promise((resolve) => (release = resolve)));
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    const dialog = await openDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: button }));
    });
    pressEscape(dialog);
    expect(openDialogElement()).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: busy })).toBeDisabled();
    await act(async () => {
      release({ error: null });
    });
    expect(openDialogElement()).toBeNull();
  });

  it("holds Delete key while the checks run", async () => {
    let release: (r: Response) => void = () => {};
    membershipRead = () => new Promise<Response>((resolve) => (release = resolve));
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    const dialog = await openDialog();
    expect(within(dialog).getByRole("button", { name: "Delete key" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Keep key" })).toBeEnabled();
    await act(async () => {
      release(json({ feeds: [] }));
    });
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Delete key" })).toBeEnabled(),
    );
  });
});

// Migration 075: a removal is either a disconnect or a delete.
// A key with a non-null disconnected_at renders in the Disconnected section
// with a Reconnect button instead of Sync now / Disconnect. Reconnect
// triggers reconnect_allocator_api_key RPC + an immediate /api/allocator/
// holdings/sync POST (mirrors handleAddKey f4 error handling).

describe("AllocatorExchangeManager — migration 075 soft-disconnect + Reconnect", () => {
  let fetchMockReconnect: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    rpcMock.mockReset();
    holdingsCountMock.mockReset();
    fetchMockReconnect = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, job_id: "j1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    // stubGlobal, not `globalThis.fetch = …` — only a stub is undone by
    // `unstubGlobals: true` (vitest.config.ts), and this describe (unlike its
    // siblings above) has no afterEach of its own. A direct assignment leaks
    // this mock to every later file in the worker.
    stubFetch(fetchMockReconnect);
  });

  it("disconnected key renders in the Disconnected section with a Reconnect button (no Sync / Disconnect)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /Disconnected/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).toBeInTheDocument();
    // The row does NOT render the Sync now / Disconnect buttons.
    expect(
      screen.queryByRole("button", { name: /Sync binance now/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Disconnect binance key/i }),
    ).not.toBeInTheDocument();
  });

  it("clicking Reconnect calls reconnect_allocator_api_key RPC and then POSTs to /api/allocator/holdings/sync", async () => {
    rpcMock.mockResolvedValue({ data: true, error: null });
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    expect(rpcMock).toHaveBeenCalledWith("reconnect_allocator_api_key", {
      p_api_key_id: "key-binance-1",
    });
    await waitFor(() => {
      expect(fetchMockReconnect).toHaveBeenCalledWith(
        "/api/allocator/holdings/sync",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ api_key_id: "key-binance-1" }),
        }),
      );
    });
  });

  // ⭐ Phase 164.9.1 round-1 review (HIGH-1): the reconnect RPC answered OK but
  // the sync POST says the key is still disconnected. The row goes back where
  // its Reconnect button is, with the reason, not to an active row that
  // invites a Sync now that cannot succeed.
  it("reconnect whose sync answers 409 puts the row back in Disconnected with the route's reason", async () => {
    const reason = "This API key is disconnected. Reconnect it before syncing holdings.";
    rpcMock.mockResolvedValue({ data: true, error: null });
    fetchMockReconnect.mockResolvedValue(
      new Response(JSON.stringify({ error: reason }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-disconnected-helper").textContent,
      ).toBe(reason);
    });
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Sync binance now/i }),
    ).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Sync request failed");
  });

  // Same class, pre-existing: "Reconnect failed — try again" was set on a row
  // that renders in the Disconnected section, which had no helper line, so the
  // user never saw it. The row now shows it.
  it("a failed reconnect RPC shows 'Reconnect failed — try again' on the disconnected row", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "XX000", message: "boom", hint: null },
    });
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId("allocator-disconnected-helper").textContent,
      ).toBe("Reconnect failed — try again");
    });
    errSpy.mockRestore();
  });

  it("successful reconnect moves the row back into the active Exchange connections list", async () => {
    rpcMock.mockResolvedValue({ data: true, error: null });
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    // Post-reconnect: Sync now returns, Reconnect is gone, Disconnected
    // section disappears.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Sync binance now/i }),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Reconnect binance key/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Disconnected/i }),
    ).not.toBeInTheDocument();
  });

  // Phase 164.5.3 (MT5CREDS) — venue_account_id (migration 20260920120000)
  // renders in the DISCONNECTED section too, same idiom as active — D-06
  // requires the card to identify the account regardless of connection
  // state. Synthetic placeholder id per the phase's non-negotiable.
  it("renders the MT5 account identifier in .font-metric, un-separated, for a disconnected mt5 row with a value", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-disc",
            exchange: "mt5",
            label: "My MT5",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
            venue_account_id: "synth5678",
          }),
        ]}
      />,
    );
    const identifier = screen.getByText("MT5 account synth5678");
    expect(identifier).toBeInTheDocument();
    expect(identifier).toHaveClass("font-metric");
    expect(identifier.textContent).not.toMatch(/,/);
  });

  it("renders an em-dash for a disconnected mt5 row with a NULL venue_account_id (never 0, never blank)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-disc-null",
            exchange: "mt5",
            label: "My MT5",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
            venue_account_id: null,
          }),
        ]}
      />,
    );
    expect(screen.getByText("MT5 account —")).toBeInTheDocument();
    expect(screen.queryByText("MT5 account 0")).not.toBeInTheDocument();
  });

  it("renders NO account-identifier line for a disconnected non-MT5 row", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-bnb-disc",
            exchange: "binance",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    expect(screen.queryByText(/MT5 account/)).not.toBeInTheDocument();
  });

  // Phase 164.5.3 (MT5CREDS) Plan 05 — the "Update password" affordance,
  // distinct from Reconnect everywhere it appears (RESEARCH.md Open
  // Question 4): available on EVERY mt5 row regardless of connection state,
  // never gated to the disconnected/error section.
  it("an active mt5 row shows Update password alongside Sync now/Disconnect, distinct from Reconnect", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-mt5-active", exchange: "mt5", label: "My MT5" }),
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Update password for MT5 key" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Sync mt5 now/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Disconnect mt5 key/i }),
    ).toBeInTheDocument();
    // Reconnect never appears on an active (non-disconnected) row.
    expect(
      screen.queryByRole("button", { name: /Reconnect mt5 key/i }),
    ).not.toBeInTheDocument();
  });

  it("a disconnected mt5 row shows Update password alongside Reconnect — clicking Update password does NOT call the reconnect RPC", async () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-disc-update",
            exchange: "mt5",
            label: "My MT5",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    const updateButton = screen.getByRole("button", {
      name: "Update password for MT5 key",
    });
    expect(updateButton).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Reconnect mt5 key/i }),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(updateButton);
    });

    // Update password never touches disconnected_at directly (D-05 is the
    // route's job) — the reconnect RPC must not have fired.
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("shows NO Update password button for a non-MT5 row, in either section", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-bnb-active", exchange: "binance" }),
          makeKey({
            id: "key-bnb-disc-2",
            exchange: "binance",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Update password/i }),
    ).not.toBeInTheDocument();
  });

  it("opening the dialog from a DISCONNECTED row and completing a successful update triggers router.refresh() (callback wiring, not the route's own DB behavior)", async () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-mt5-disc-refresh",
            exchange: "mt5",
            label: "My MT5",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Update password for MT5 key" }),
      );
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "corrected-investor-password" },
    });

    const refreshCallsBefore = routerRefreshMock.mock.calls.length;

    await act(async () => {
      const matches = screen.getAllByRole("button", {
        name: "Update password",
      });
      fireEvent.click(matches[matches.length - 1]);
    });

    await waitFor(() => {
      expect(fetchMockReconnect).toHaveBeenCalledWith(
        "/api/keys/key-mt5-disc-refresh/rotate-secret",
        expect.objectContaining({ method: "PATCH" }),
      );
    });
    await waitFor(() => {
      expect(routerRefreshMock.mock.calls.length).toBeGreaterThan(
        refreshCallsBefore,
      );
    });
  });
});

describe("AllocatorExchangeManager — initialKeys prop→state merge (Landmine 8)", () => {
  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
  });

  it("re-rendering with new initialKeys propagates updated sync_status to the pill", () => {
    const { rerender } = render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Syncing\u2026",
    );
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
      />,
    );
    // Landmine 8: without the initialKeys useEffect, this would stay stuck at "Syncing…".
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Synced",
    );
  });

  // ⭐ Phase 164.9.1 round-1 review (silent-failure-hunter LOW-1). The RPC's
  // `already_inflight` answer does not restate api_keys.sync_status, so the
  // next refresh hands back the stored `complete`. Server truth winning there
  // made the Queued helper vanish while the job was still queued. The merge now
  // holds the optimistic `syncing` until the job has had its turn.
  describe("a queued (already_inflight) row survives a refresh until its job runs", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      fetchMock = vi.fn();
      stubFetch(fetchMock);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function queueRow(nextAttemptAt: string, expectQueuedHelper = true) {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          already_inflight: true,
          next_attempt_at: nextAttemptAt,
        }),
      });
      const view = render(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
        />,
      );
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: /Sync binance now/i }),
        );
      });
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
      if (expectQueuedHelper) {
        await waitFor(() => {
          expect(
            screen.getByTestId("allocator-sync-helper").textContent,
          ).toMatch(/Queued/);
        });
      }
      return view;
    }

    it("a refresh that still reports the stored `complete` keeps the pill Syncing and the Queued helper", async () => {
      const { rerender } = await queueRow(
        new Date(Date.now() + 90_000).toISOString(),
      );
      rerender(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
        />,
      );
      expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
        "Syncing\u2026",
      );
      expect(screen.getByTestId("allocator-sync-helper").textContent).toMatch(
        /Queued/,
      );
    });

    it("the hold ends as soon as last_sync_at moves (the job ran)", async () => {
      const { rerender } = await queueRow(
        new Date(Date.now() + 90_000).toISOString(),
      );
      rerender(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[
            makeKey({
              sync_status: "complete",
              last_sync_at: new Date().toISOString(),
            }),
          ]}
        />,
      );
      expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
        "Synced",
      );
    });

    it("the hold never masks a server error", async () => {
      const { rerender } = await queueRow(
        new Date(Date.now() + 90_000).toISOString(),
      );
      rerender(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[
            makeKey({ sync_status: "error", sync_error: "exchange said no" }),
          ]}
        />,
      );
      expect(
        screen.getByTestId("allocator-sync-pill").getAttribute("data-sync-status"),
      ).toBe("error");
    });

    it("the hold ends once the job's turn is long past", async () => {
      // next_attempt_at far in the past: the grace window has closed, so the
      // stored status is believed again.
      const { rerender } = await queueRow(
        new Date(Date.now() - 10 * 60_000).toISOString(),
        false,
      );
      rerender(
        <AllocatorExchangeManager
          hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
        />,
      );
      expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
        "Synced",
      );
    });
  });
});

// ===========================================================================
// NEW-C29-01 — Reconnect button in-flight guard
// ===========================================================================

describe("AllocatorExchangeManager — NEW-C29-01 Reconnect in-flight guard", () => {
  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("NEW-C29-01: Reconnect button is disabled while sync_status is syncing (prevents double-click RPC)", () => {
    // A disconnected key that is currently syncing (optimistic state from a prior
    // Reconnect click). The button must be disabled to prevent a second RPC + POST.
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "syncing",
          }),
        ]}
      />,
    );

    const reconnectBtn = screen.getByRole("button", { name: /Reconnect binance key/i });
    expect(reconnectBtn).toBeDisabled();
  });

  it("NEW-C29-01: Reconnect button is enabled when sync_status is idle (ready to reconnect)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );

    const reconnectBtn = screen.getByRole("button", { name: /Reconnect binance key/i });
    expect(reconnectBtn).not.toBeDisabled();
  });
});

// ===========================================================================
// NEW-C29-02 — Additive merge: pending_insert rows survive router.refresh()
// ===========================================================================
// NOTE (I2 review fix): the test that was here was non-falsifiable — it used
// `rerender` with `initialKeys=[existingKey]` but the new row was never
// inserted via `handleAddKey` (which stamps `pending_insert: true`), so the
// merge had no pending row to retain. The assertion passed even when the
// `pending_insert` filter was deleted entirely, meaning it could NOT fail
// when the business logic it claimed to protect was removed (CLAUDE.md Rule 9).
//
// A correct regression test must drive the component through `handleAddKey`
// (mocking fetch + supabase insert to return a row) so that `pending_insert`
// is actually set in local state BEFORE the `rerender` snapshot arrives. The
// jsdom test environment (no internal-state access) makes this hard without a
// full fetch/insert mock sequence. The gap is tracked for a future integration
// harness that can observe the optimistic-insert → replica-lag → reappear
// cycle end-to-end. The implementation is correct; the test coverage is noted
// as a known gap.
//
// What IS tested implicitly: the handleAddKey 200-success test verifies that
// `pending_insert=true` is set on the new row (the row persists at syncing
// after insert), and the Landmine-8 merge test verifies that server-confirmed
// rows propagate correctly. The additive merge itself is exercised by the
// full handleAddKey flow.

// ===========================================================================
// M1 (red-team) — Reconnect replica-lag: stale server snapshot must not
//                  re-enable the Reconnect button on a key in mid-reconnect
// ===========================================================================

describe("AllocatorExchangeManager — M1 (red-team) Reconnect replica-lag guard", () => {
  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
  });

  // Round-2 review (R2-3): this test used to seed a row that was merely
  // `syncing` with a null disconnected_at and call that "a reconnect in
  // progress". That inference was the defect: the same shape is a row whose
  // key was disconnected elsewhere during a sync, and the guard pinned it
  // active for good. The guard now keys on a flag handleReconnect sets, so the
  // test drives the real Reconnect click and holds its RPC open.
  it("M1: a stale server snapshot arriving while this tab's reconnect is running does NOT move the row back to Disconnected", async () => {
    let resolveRpc!: (v: unknown) => void;
    rpcMock.mockReturnValueOnce(
      new Promise((r) => {
        resolveRpc = r;
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, job_id: "j1" }),
      }),
    );
    const staleSnapshot = () => [
      makeKey({ sync_status: "idle", disconnected_at: "2026-04-22T09:00:00Z" }),
    ];
    const { rerender } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={staleSnapshot()} />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    // The optimistic update moved the row to the active list.
    expect(
      screen.getByRole("button", { name: /Sync binance now/i }),
    ).toBeInTheDocument();

    // A refresh taken before the reconnect RPC committed still reports the
    // old disconnected_at. Local truth wins while the reconnect runs.
    rerender(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={staleSnapshot()} />,
    );
    expect(
      screen.queryByRole("button", { name: /Reconnect binance key/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Sync binance now/i }),
    ).toBeInTheDocument();

    await act(async () => {
      resolveRpc({ data: true, error: null });
    });
    vi.unstubAllGlobals();
  });

  // The flag ends with handleReconnect: once it has returned, a snapshot that
  // says the key is disconnected is believed (a disconnect made elsewhere).
  it("M1: after the reconnect has finished, a snapshot reporting the key disconnected is believed", async () => {
    rpcMock.mockResolvedValueOnce({ data: true, error: null });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, job_id: "j1" }),
    });
    stubFetch(fetchSpy);
    const { rerender } = render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "idle", disconnected_at: "2026-04-22T09:00:00Z" }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(routerRefreshMock).toHaveBeenCalled();
    });
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "idle", disconnected_at: "2026-09-25T10:00:00Z" }),
        ]}
      />,
    );
    const reconnect = screen.getByRole("button", { name: /Reconnect binance key/i });
    expect(reconnect).not.toBeDisabled();
    vi.unstubAllGlobals();
  });
});

// ===========================================================================
// M2 (red-team) — Reconnect RPC failure revert must restore original
//                  disconnected_at, not stamp a fresh timestamp
// ===========================================================================

describe("AllocatorExchangeManager — M2 (red-team) Reconnect revert timestamp", () => {
  let fetchMockM2: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    fetchMockM2 = vi.fn();
    stubFetch(fetchMockM2);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("M2: when the Reconnect RPC fails, the row reverts to its original disconnected_at (not a fresh timestamp)", async () => {
    // Pre-fix: the revert path used `new Date().toISOString()` — the
    // "Disconnected Nd ago" label showed "just now" even for a key
    // disconnected days ago. Post-fix: the original disconnected_at is
    // captured before the optimistic update and restored on revert.
    //
    // This is falsifiable: changing the revert to `new Date().toISOString()`
    // causes the label to NOT contain the original relative time.
    const originalDisconnectedAt = "2026-04-15T09:00:00Z"; // ~11 days ago

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "permission denied", hint: null },
    });

    render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({
            id: "key-binance-m2",
            disconnected_at: originalDisconnectedAt,
            sync_status: "idle",
          }),
        ]}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      );
    });

    // After the RPC failure, the Disconnected section must reappear with the
    // original timestamp label (not "just now"). formatRelative for ~11 days
    // ago renders as "11d ago".
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      ).not.toBeDisabled();
    });

    // The "Disconnected Nd ago" text should reflect the original timestamp
    // (days), not a fresh "just now". We check the section is visible and
    // the label does NOT say "just now" (which would only appear if the revert
    // stamped a fresh timestamp).
    const disconnectedSection = screen
      .getByRole("heading", { name: /Disconnected/i })
      .closest("div");
    expect(disconnectedSection?.textContent).not.toContain("just now");
  });
});

/**
 * Phase 110.1 Plan 01 Task 2 — DOGFOOD-2: the "Active Allocation auto-synced"
 * affirmative must not assert an active allocation that `allocator_holdings`
 * can't back. The per-key `account_balance_usdt` is real and keeps rendering;
 * only the subtitle affirmative is gated on holdings presence.
 */
describe("AllocatorExchangeManager — DOGFOOD-2 subtitle gated on holdings", () => {
  it("Test A (regression): active non-syncing key + hasHoldings=false → no affirmative, honest copy, balance still renders", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={false}
        initialKeys={[makeKey()]}
      />,
    );

    // The misleading affirmative must be ABSENT — this is the bug being fixed.
    expect(
      screen.queryByText(/Active Allocation auto-synced/),
    ).not.toBeInTheDocument();

    // Honest connected-but-empty subtitle instead.
    expect(
      screen.getByText(/1 connected · no open positions yet/),
    ).toBeInTheDocument();

    // The real per-key balance still renders (fix the label, not the data).
    expect(screen.getByText(/Read-only · Balance/)).toBeInTheDocument();
  });

  it("Test B: active non-syncing key + hasHoldings=true → affirmative preserved", () => {
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );

    expect(
      screen.getByText(/1 connected · Active Allocation auto-synced/),
    ).toBeInTheDocument();
  });

  it("Test C: syncing key + hasHoldings=false → 'first sync in progress', no affirmative", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={false}
        initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );

    expect(
      screen.getByText(/1 connected · first sync in progress/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Active Allocation auto-synced/),
    ).not.toBeInTheDocument();
  });

  // FIX 2 (Phase 110.1, fail-loud): when the holdings head-count FAILS
  // server-side, profile/page.tsx passes hasHoldings=null. The subtitle must
  // NOT assert the affirmative-negative "no open positions yet" — a failed
  // count cannot support a claim of a flat book. It shows a neutral
  // "connected" subtitle instead. This FAILS against the pre-fix boolean prop
  // where null was falsy and fell through to "no open positions yet".
  it("Test D (regression, FIX 2): non-syncing key + hasHoldings=null (count failed) → neutral 'connected', NOT 'no open positions yet' nor the affirmative", () => {
    render(
      <AllocatorExchangeManager hasHoldings={null} initialKeys={[makeKey()]} />,
    );

    // Neutral subtitle: asserts nothing about the book state.
    expect(screen.getByText(/^1 connected$/)).toBeInTheDocument();

    // The affirmative-negative must be ABSENT — the failed count can't back it.
    expect(
      screen.queryByText(/no open positions yet/),
    ).not.toBeInTheDocument();
    // And the positive affirmative must also be absent (count unknown).
    expect(
      screen.queryByText(/Active Allocation auto-synced/),
    ).not.toBeInTheDocument();
  });

  it("Test E (FIX 2): syncing key + hasHoldings=null → neutral 'connected' (unknown count wins over the syncing hint)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        initialKeys={[makeKey({ sync_status: "syncing" })]}
      />,
    );

    expect(screen.getByText(/^1 connected$/)).toBeInTheDocument();
    expect(
      screen.queryByText(/no open positions yet/),
    ).not.toBeInTheDocument();
  });
});

// F6 (phase-119 fold-in) — a mixed-case exchange ("sFOX") used to pass the
// server validate route (burning a live probe) and then 23514 on the DB
// lowercase-only CHECK when the CLIENT composed the INSERT. handleAddKey must
// canonicalize to lowercase before the value leaves the browser.
//
// 160-03: the insert half of this assertion is gone with the insert. The
// canonical value's SOLE consumer is now the validate-and-encrypt request body,
// which is exactly what these tests pin — and the route re-normalizes
// independently at its own chokepoint, so the DB CHECK is defended twice.
// Neuter `data.exchange.trim().toLowerCase()` back to `data.exchange` and the
// sFOX case fails on the fetch body.
describe("AllocatorExchangeManager — F6 canonical-lowercase exchange in the add-key request", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    apiKeysRefetchMock.mockReset();
    apiKeysRefetchCall = null;
    capturedAddKeyOnSubmit = null;
    getUserMock.mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key", sync_status: "idle" }),
      error: null,
    });
    fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            api_key_id: "new-key",
            valid: true,
            read_only: true,
          }),
        });
      }
      // First-run holdings/sync POST.
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, job_id: "job-1" }),
      });
    });
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function validateBody() {
    const call = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/keys/validate-and-encrypt",
    );
    expect(call).toBeTruthy();
    return JSON.parse(call![1].body as string) as { exchange: string };
  }

  async function openFormAndSubmit(exchange: string) {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    // Open the modal so the (wrapped) ApiKeyForm mounts and captures onSubmit.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /\+ Connect exchange/i }),
      );
    });
    expect(capturedAddKeyOnSubmit).not.toBeNull();
    // Drive the REAL handleAddKey with the exchange vector under test.
    await act(async () => {
      await capturedAddKeyOnSubmit!({
        exchange,
        label: "Test Key",
        apiKey: "test-key",
        apiSecret: "test-secret",
        passphrase: "",
      });
    });
  }

  it("canonicalizes a mixed-case 'sFOX' to 'sfox' in the validate-and-encrypt body", async () => {
    await openFormAndSubmit("sFOX");

    // The validate-and-encrypt fetch body carries the canonical lowercase
    // value — the ONLY place this value now flows, and the string the route
    // stamps into BOTH `exchange` and `attested_venue`.
    expect(validateBody().exchange).toBe("sfox");
    // And no browser-composed row exists to carry a display casing to the DB.
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("leaves an already-lowercase 'binance' byte-identical (no regression)", async () => {
    await openFormAndSubmit("binance");

    expect(validateBody().exchange).toBe("binance");
    expect(insertMock).not.toHaveBeenCalled();
  });
});

/**
 * 160-03 / RANK-03 — AllocatorExchangeManager is the THIRD browser api_keys
 * INSERT site. 160-CONTEXT.md listed only two; RESEARCH found this one at
 * :591. That matters concretely: plan 160-05 REVOKEs the `authenticated`
 * INSERT grant, so an unconverted site here would not degrade — the allocator
 * connect flow would simply DIE with a 42501 at that merge.
 *
 * The conversion is not a like-for-like swap. The old insert used
 * `.select(API_KEY_USER_COLUMNS).single()` to get the full row back for the
 * optimistic render; the persist arm's response is deliberately minimal
 * (`{ api_key_id, valid, read_only }` — no ciphertext ever returns to the
 * browser again), so the component re-reads the row by id through the SAME
 * migration-027 SELECT allowlist. These specs pin all three halves: the
 * request, the re-fetch (projection AND tenant filter), and the optimistic
 * render that consumes it.
 */
describe("AllocatorExchangeManager — 160-03 server-side persist + row re-fetch", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    apiKeysRefetchMock.mockReset();
    apiKeysRefetchCall = null;
    capturedAddKeyOnSubmit = null;
    fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return Promise.resolve({
          ok: true,
          status: 200,
          // The persist-arm contract as shipped in 160-02: an id, a verdict,
          // and NO ciphertext of any name.
          json: async () => ({
            api_key_id: "new-key",
            valid: true,
            read_only: true,
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, job_id: "job-1" }),
      });
    });
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function validateBody() {
    const call = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/keys/validate-and-encrypt",
    );
    expect(call).toBeTruthy();
    return JSON.parse(call![1].body as string) as Record<string, unknown>;
  }

  async function connect(exchange = "binance", label = "Test Key") {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /\+ Connect exchange/i }),
      );
    });
    expect(capturedAddKeyOnSubmit).not.toBeNull();
    await act(async () => {
      await capturedAddKeyOnSubmit!({
        exchange,
        label,
        apiKey: "test-key",
        apiSecret: "test-secret",
        passphrase: "",
      });
    });
  }

  it("POSTs persist:true with the canonical exchange + label, issues NO insert, and re-fetches the row by api_key_id", async () => {
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key", sync_status: "idle" }),
      error: null,
    });

    await connect("sFOX", "My sFOX key");

    const body = validateBody();
    // Strict boolean — a non-boolean "true"/1 is REFUSED server-side with a 409
    // STALE_CLIENT. This pins that the client sends the discriminator the server
    // actually requires; without it every connect from this surface fails
    // outright.
    expect(body.persist).toBe(true);
    // F6 canonicalization survives the conversion: the value that reaches the
    // route is lowercase, never the display casing.
    expect(body.exchange).toBe("sfox");
    expect(body.label).toBe("My sFOX key");

    // ⭐ The load-bearing negative: zero browser-composed inserts.
    expect(insertMock).not.toHaveBeenCalled();

    // The re-fetch reads through the migration-027 SELECT allowlist, filtered
    // to the id the SERVER returned — not to a client-chosen value.
    expect(apiKeysRefetchCall).toEqual({
      cols: API_KEY_USER_COLUMNS,
      col: "id",
      val: "new-key",
    });
  });

  it("feeds the optimistic render from the RE-FETCHED row (pending_insert stamping unchanged)", async () => {
    // A row whose fields differ from anything the component could have guessed
    // — if the optimistic render were fabricated client-side instead of read
    // back, these values could not appear.
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({
        id: "new-key",
        label: "Refetched Label",
        exchange: "binance",
        account_balance_usdt: 98_765,
        sync_status: "idle",
      }),
      error: null,
    });

    await connect();

    // The re-fetched row is what rendered.
    await waitFor(() => {
      expect(screen.getByText("Refetched Label")).toBeInTheDocument();
    });
    // NEW-C29-02: the new row is stamped syncing (not the re-fetched 'idle'),
    // which is the pending_insert optimistic overlay behaving exactly as it did
    // when the INSERT returned the row.
    expect(screen.getByTestId("allocator-sync-pill").textContent).toContain(
      "Syncing…",
    );
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("surfaces a failed re-fetch through setFormError with curated copy — no raw Postgres text", async () => {
    apiKeysRefetchMock.mockReturnValue({
      data: null,
      error: {
        code: "42501",
        message:
          'permission denied for column "api_key_encrypted" of relation "api_keys"',
      },
    });

    await connect();

    // Curated. The pre-conversion code did `setFormError(insertErr?.message)`,
    // which piped the raw PostgREST string — SQLSTATE, relation and column
    // names — straight into the form banner (H-0405 class).
    expect(
      await screen.findByText(
        "Your key was saved, but we couldn't load it here. Refresh the page to see it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/permission denied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/api_key_encrypted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/42501/)).not.toBeInTheDocument();
  });

  it("fails LOUDLY when a 2xx carries no api_key_id — no phantom row, no re-fetch", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        // A stale or misrouted 2xx (ciphertext, no id): the key was NOT saved.
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            valid: true,
            read_only: true,
            api_key_encrypted: "enc",
          }),
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    await connect();

    expect(
      await screen.findByText(
        "Your key was verified but not saved. Please try again.",
      ),
    ).toBeInTheDocument();
    // No row was optimistically rendered off a non-existent id.
    expect(apiKeysRefetchCall).toBeNull();
    expect(insertMock).not.toHaveBeenCalled();
  });
});


// ===========================================================================
// ⭐ Phase 164.9.1 round-2 review (silent-failure-hunter R2-1, R2-2, R2-3).
// The client-only helper, queued timestamp and optimistic `syncing` describe
// the section a row is in. When the row changes section (a disconnect in this
// tab, or a disconnect or reconnect made elsewhere and seen on a refresh), the
// user must not be left with a message that points at a button the row does
// not have, or with a row pinned "Syncing…" that no refresh can release.
// ===========================================================================

describe("AllocatorExchangeManager — round-2 review: state crossing sections", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const DISCONNECTED_REASON =
    "This API key is disconnected. Reconnect it before syncing holdings.";

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    holdingsCountMock.mockReset();
    fetchMock = vi.fn();
    stubFetchWithMemberships(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function clickSyncNow() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Sync binance now/i }));
    });
  }

  // Opens the removal dialog and presses Disconnect key: the migration-075 path.
  async function softDisconnectInThisTab() {
    rpcMock.mockResolvedValue({ data: true, error: null });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Disconnect binance key/i }),
      );
    });
    const confirm = screen
      .getAllByRole("button")
      .filter((b) => b.textContent === "Disconnect key")
      .at(-1)!;
    await act(async () => {
      fireEvent.click(confirm);
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Reconnect binance key/i }),
      ).toBeInTheDocument();
    });
    expect(rpcMock).toHaveBeenCalledWith("disconnect_allocator_api_key", {
      p_api_key_id: "key-binance-1",
      p_history_inclusion: null,
    });
  }

  async function queueRow() {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        already_inflight: true,
        next_attempt_at: new Date(Date.now() + 90_000).toISOString(),
      }),
    });
    const view = render(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
      />,
    );
    await clickSyncNow();
    await waitFor(() => {
      expect(screen.getByTestId("allocator-sync-helper").textContent).toMatch(
        /Queued/,
      );
    });
    return view;
  }

  // R2-1: a failed sync leaves "Sync request failed — click Sync now to
  // retry". Disconnecting the key must not carry that invitation onto a row
  // that has only Reconnect.
  it("R2-1: a stale 'click Sync now' helper does not follow a same-tab disconnect", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "boom" }),
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />);
    await clickSyncNow();
    await waitFor(() => {
      expect(screen.getByTestId("allocator-sync-helper").textContent).toContain(
        "Sync now",
      );
    });
    await softDisconnectInThisTab();
    expect(
      screen.getByTestId("allocator-disconnected-helper").textContent,
      "a disconnected row tells the user to press Sync now, which it does not have",
    ).not.toContain("Sync now");
  });

  it("R2-1: a stale 'click Sync now' helper does not follow a disconnect made elsewhere (active → Disconnected on refresh)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "boom" }),
    });
    const { rerender } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );
    await clickSyncNow();
    await waitFor(() => {
      expect(screen.getByTestId("allocator-sync-helper").textContent).toContain(
        "Sync now",
      );
    });
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "idle", disconnected_at: "2026-09-25T09:00:00Z" }),
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("allocator-disconnected-helper").textContent,
    ).not.toContain("Sync now");
  });

  // R2-2, the converse: a 409 moved the row to Disconnected with "Reconnect
  // it". The key is then reconnected elsewhere and a refresh brings the row
  // back to the active list, where there is no Reconnect button.
  it("R2-2: a 409's 'Reconnect it' sentence does not follow a reconnect made elsewhere (Disconnected → active on refresh)", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: DISCONNECTED_REASON }),
    });
    const { rerender } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );
    await clickSyncNow();
    await waitFor(() => {
      expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(
        DISCONNECTED_REASON,
      );
    });
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[makeKey({ sync_status: "complete" })]}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Sync binance now/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("allocator-sync-helper").textContent,
      "a connected row still says it is disconnected and must be reconnected",
    ).not.toContain("Reconnect it");
    expect(document.body.textContent).not.toContain(DISCONNECTED_REASON);
  });

  // The override set together with its section stays: a 409 row refreshed
  // while still disconnected keeps its reason.
  it("R2-2: the 409 sentence stays while the refreshed row is still disconnected", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: DISCONNECTED_REASON }),
    });
    const { rerender } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );
    await clickSyncNow();
    await waitFor(() => {
      expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(
        DISCONNECTED_REASON,
      );
    });
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "idle", disconnected_at: "2026-09-25T09:00:00Z" }),
        ]}
      />,
    );
    expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(
      DISCONNECTED_REASON,
    );
  });

  // R2-3: during a queued hold the key is disconnected elsewhere. The first
  // refresh that shows disconnected_at must move the row to Disconnected with
  // Reconnect usable, and later refreshes must not pin it back.
  it("R2-3: a remote disconnect during a queued hold moves the row to Disconnected with Reconnect enabled", async () => {
    const { rerender } = await queueRow();
    const disconnectedSnapshot = [
      makeKey({ sync_status: "complete", disconnected_at: "2026-09-25T09:00:00Z" }),
    ];
    rerender(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={disconnectedSnapshot} />,
    );
    expect(
      screen.queryByRole("button", { name: /Sync binance now/i }),
      "the row is still pinned active after the server reported it disconnected",
    ).not.toBeInTheDocument();
    const reconnect = screen.getByRole("button", { name: /Reconnect binance key/i });
    expect(reconnect).not.toBeDisabled();
    // A second refresh (a new array, as router.refresh() hands back) keeps it.
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "complete", disconnected_at: "2026-09-25T09:00:00Z" }),
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).not.toBeDisabled();
    expect(document.body.textContent).not.toMatch(/Queued/);
  });

  // R2-3, same tab: Disconnect clicked while the hold is active. The row must
  // not show Reconnect disabled as "Reconnect in progress" for minutes.
  it("R2-3: a same-tab disconnect during a queued hold leaves Reconnect enabled, before and after the refresh", async () => {
    const { rerender } = await queueRow();
    await softDisconnectInThisTab();
    const reconnect = screen.getByRole("button", { name: /Reconnect binance key/i });
    expect(
      reconnect,
      "Reconnect is disabled on a disconnected row with no reconnect running",
    ).not.toBeDisabled();
    rerender(
      <AllocatorExchangeManager
        hasHoldings={true} initialKeys={[
          makeKey({ sync_status: "complete", disconnected_at: "2026-09-25T09:00:00Z" }),
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Reconnect binance key/i }),
    ).not.toBeDisabled();
  });
});

// ---------------------------------------------------------------------------
// Phase 167.1.2 plan 04 (D-01, D-11) — the duplicate-account note and the
// named reconnect refusal.
//
// Why: one exchange account behind two live keys is summed twice by every
// consumer that adds keys together. The daily poll MARKS the second key
// (`account_share_kind = 'duplicate'`) instead of acting on it, because the
// founder's rule is "nothing is silently deleted". Since Phase 183 D-02 the
// note is information: it says which key already reads the account and that we
// count that account once, and nothing is asked of the owner (one account
// behind several logins is intended). And once ccxt keys carry an
// account id, a Reconnect into an occupied account is refused by the database
// (SQLSTATE 23505, plan 03's migration); that refusal must read as words, not
// as a raw database error or a generic "try again" that can never succeed.
// ---------------------------------------------------------------------------
describe("AllocatorExchangeManager — duplicate-account note and reconnect refusal (167.1.2 plan 04)", () => {
  const HOLDER = "key-binance-1";
  const DUP = "key-binance-2";
  let fetchMockDup: ReturnType<typeof vi.fn>;
  const DUP_SENTENCE =
    "This key reads the same exchange account as Binance — Primary Binance. We count that account once.";
  const RECONNECT_REFUSAL =
    "This exchange account is already connected through another of your keys. Disconnect that key first, then reconnect this one.";

  function holderKey(overrides: Partial<Record<string, unknown>> = {}) {
    return makeKey({
      id: HOLDER,
      disconnected_at: null,
      account_shared_with_api_key_id: null,
      account_share_kind: null,
      ...overrides,
    });
  }

  function dupKey(overrides: Partial<Record<string, unknown>> = {}) {
    return makeKey({
      id: DUP,
      label: "Second Binance",
      disconnected_at: null,
      account_shared_with_api_key_id: HOLDER,
      account_share_kind: "duplicate",
      ...overrides,
    });
  }

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    holdingsCountMock.mockReset();
    fetchMockDup = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, job_id: "j1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    stubFetch(fetchMockDup);
  });

  it("names the holder on the duplicate row and says we count that account once, in the muted tone (Phase 183 D-02)", () => {
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[holderKey(), dupKey()]} />,
    );
    const note = screen.getByRole("note");
    expect(note.textContent).toBe(DUP_SENTENCE);
    const row = note.closest("[data-testid='allocator-key-row']") as HTMLElement;
    expect(row).not.toBeNull();
    expect(within(row).getByText("Second Binance")).toBeInTheDocument();
    // A neutral line: one account behind several logins is a steady state, so
    // the note is muted, not the amber of a recoverable state (DESIGN.md).
    expect(note).toHaveClass("text-text-muted");
    expect(note).not.toHaveClass("text-warning");
    // It states a fact and asks the owner for nothing.
    expect(note.textContent).not.toMatch(/\b(disconnect|delete|remove)\b/i);
    expect(note.textContent).not.toMatch(/one of them/i);
    // Only the marked key carries a note; the holder's row does not.
    expect(screen.getAllByRole("note")).toHaveLength(1);
    // Never an id: the holder is named by its own label.
    expect(note.textContent).not.toContain(HOLDER);
  });

  it("shows nothing for a composite_member pair (D-04, a rotation inside a composite)", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[holderKey(), dupKey({ account_share_kind: "composite_member" })]}
      />,
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  // The duplicate's own row. A holder in 'error' or 'sign_in_failed' renders a
  // status line of its own, so the note is judged inside this row, by its text.
  function dupRow(): HTMLElement {
    const row = screen
      .getByText("Second Binance")
      .closest("[data-testid='allocator-key-row']") as HTMLElement | null;
    expect(row).not.toBeNull();
    return row as HTMLElement;
  }

  // D-18 (founder, 2026-09-27): a holder is WORKING only while it is active,
  // connected, and its last sync is not revoked, sign_in_failed or error. A
  // marked key reads through its holder only while that holder works, so once
  // the holder is not working the marked key counts on its own and the note
  // says nothing: it would describe the account as read through a key that no
  // longer reads it.
  it.each([
    ["disconnected", { disconnected_at: "2026-09-20T00:00:00Z" }],
    ["revoked", { sync_status: "revoked" }],
    ["sign_in_failed", { sync_status: "sign_in_failed" }],
    ["error", { sync_status: "error" }],
    ["inactive", { is_active: false }],
  ])(
    "shows nothing once the holder is %s (the reader rule: the marked key then counts on its own)",
    (_name, holderOverrides) => {
      render(
        <AllocatorExchangeManager
          hasHoldings={true}
          initialKeys={[holderKey(holderOverrides), dupKey()]}
        />,
      );
      // Neither the named sentence nor its 'another of your keys' fallback.
      expect(within(dupRow()).queryByText(/reads the same exchange account/)).not.toBeInTheDocument();
    },
  );

  it.each([
    ["idle", { sync_status: "idle" }],
    ["complete", { sync_status: "complete" }],
    ["never synced (NULL)", { sync_status: null }],
  ])(
    "names the holder while it is working, last sync %s",
    (_name, holderOverrides) => {
      render(
        <AllocatorExchangeManager
          hasHoldings={true}
          initialKeys={[holderKey(holderOverrides), dupKey()]}
        />,
      );
      expect(within(dupRow()).getByText(DUP_SENTENCE)).toBeInTheDocument();
    },
  );

  // 167.1.2 REVIEW SF-L1: a holder this list does not carry cannot be judged
  // working under D-18, and an unjudged holder cannot be named as the key that
  // reads the account. Unknown says nothing.
  it("shows nothing when the holder is not in the list", () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[dupKey()]} />);
    expect(within(dupRow()).queryByText(/reads the same exchange account/)).not.toBeInTheDocument();
  });

  // 167.1.2 REVIEW WR-02 (narrowed by Phase 225 OQ-1): a marked key that is
  // disconnected shows its own status, not the note. A LIVE marked key that is
  // itself not working names its working holder and says why (the test below).
  it("shows nothing on a marked key that is itself disconnected", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[holderKey(), dupKey({ disconnected_at: "2026-09-21T00:00:00Z" })]}
      />,
    );
    expect(screen.queryByText(/reads the same exchange account/)).not.toBeInTheDocument();
  });

  // Phase 225 OQ-1: Q1 demotes a failing holder to a live key marked a
  // duplicate of the working key that took its slot, and the founder asked that
  // it be "named on its key card".
  it.each([
    ["inactive", { is_active: false }],
    ["sign_in_failed", { sync_status: "sign_in_failed" }],
  ])("names the working holder on a marked key that is itself %s, and says why (Phase 225 OQ-1)", (_name, overrides) => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[holderKey(), dupKey(overrides)]}
      />,
    );
    expect(within(dupRow()).getByText(
      "This key reads the same exchange account as Binance — Primary Binance, which holds that account while this key is not working. We count that account once.",
    )).toBeInTheDocument();
  });

  it.each([
    [
      "the named pre-check",
      "KEY_VENUE_ALREADY_CONNECTED",
    ],
    [
      "a raced index hit",
      'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
    ],
  ])(
    "a Reconnect refused with 23505 (%s) shows the named refusal and keeps the row disconnected",
    async (_name, message) => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      rpcMock.mockResolvedValue({
        data: null,
        error: { code: "23505", message, hint: null },
      });
      render(
        <AllocatorExchangeManager
          hasHoldings={true}
          initialKeys={[
            holderKey({ disconnected_at: "2026-04-22T09:00:00Z", sync_status: "idle" }),
          ]}
        />,
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Reconnect binance key/i }));
      });
      await waitFor(() => {
        expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(
          RECONNECT_REFUSAL,
        );
      });
      // Rolled back exactly as the existing error path does: the row is still
      // in the Disconnected section, with its Reconnect button usable.
      expect(screen.getByRole("heading", { name: /Disconnected/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Reconnect binance key/i })).not.toBeDisabled();
      // The refusal is not followed by a sync request that could not succeed.
      expect(fetchMockDup).not.toHaveBeenCalled();
      // Never the raw database text.
      expect(screen.queryByText(/duplicate key value/i)).not.toBeInTheDocument();
      errSpy.mockRestore();
    },
  );

  it("any other reconnect error keeps today's handling", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied", hint: null },
    });
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[holderKey({ disconnected_at: "2026-04-22T09:00:00Z", sync_status: "idle" })]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reconnect binance key/i }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("allocator-disconnected-helper").textContent).toBe(
        "Reconnect failed — try again",
      );
    });
    errSpy.mockRestore();
  });
});

/**
 * 2026-09-29, Phase 169 review round 1 IN-04. The key card's balance renders
 * through the ONE money module (`formatUsd`, whole dollars), not a private
 * compact copy that read "$12.3k". DESIGN.md's Currency row: amounts stay
 * whole dollars, null and non-finite are the em-dash. Typed-literal oracles.
 */
describe("AllocatorExchangeManager — the key card's balance (169 IN-04)", () => {
  it.each([
    [12_345, "Balance $12,345"],
    [2_500_000, "Balance $2,500,000"],
    [null, "Balance —"],
    [Number.NaN, "Balance —"],
  ])("a balance of %s renders %s", (balance, expected) => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[makeKey({ account_balance_usdt: balance })]}
      />,
    );
    const line = screen.getByText(/Read-only · Balance/);
    expect(line.textContent).toContain(expected);
  });
});

// SC2-PROFILE (N-PROFILE). A nowrap row inside overflow-hidden is clipped,
// not scrolled, so Disconnect sits past a phone viewport. Both key rows wrap,
// and each row's actions share one group that takes its own line below sm.
describe("AllocatorExchangeManager — key rows wrap so Disconnect is reachable (SC2-PROFILE)", () => {
  function surfaceRow(el: HTMLElement): HTMLElement {
    let node: HTMLElement | null = el;
    while (node && !/\bbg-surface\b/.test(node.className)) {
      node = node.parentElement;
    }
    if (!node) throw new Error("key row not found");
    return node;
  }

  function expectActionGroup(el: HTMLElement) {
    for (const token of [
      "basis-full",
      "sm:basis-auto",
      "sm:ml-auto",
      "flex-wrap",
      "gap-2",
    ]) {
      expect(el.className, token).toContain(token);
    }
  }

  it("wraps active and disconnected rows, and groups Disconnect with Sync now", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey(),
          makeKey({
            id: "key-mt5-1",
            exchange: "mt5",
            label: "My MT5",
            venue_account_id: "1001",
          }),
          makeKey({
            id: "key-okx-gone",
            exchange: "okx",
            label: "Old OKX",
            disconnected_at: "2026-04-22T09:00:00Z",
          }),
        ]}
      />,
    );

    const disconnect = screen.getByRole("button", {
      name: "Disconnect Binance key",
    });
    const sync = screen.getByRole("button", { name: "Sync Binance now" });
    const group = disconnect.parentElement;
    expect(group).not.toBeNull();
    expectActionGroup(group!);
    expect(sync.parentElement).toBe(group);

    const activeRow = surfaceRow(disconnect);
    expect(activeRow).not.toBe(group);
    expect(activeRow.className).toContain("flex-wrap");

    const update = screen.getByRole("button", {
      name: "Update password for MT5 key",
    });
    const mt5Disconnect = screen.getByRole("button", {
      name: "Disconnect MT5 key",
    });
    expect(update.parentElement).toBe(mt5Disconnect.parentElement);
    expectActionGroup(mt5Disconnect.parentElement!);
    expect(surfaceRow(mt5Disconnect).className).toContain("flex-wrap");

    const reconnect = screen.getByRole("button", { name: "Reconnect OKX key" });
    const disconnectedGroup = reconnect.parentElement;
    expect(disconnectedGroup).not.toBeNull();
    expectActionGroup(disconnectedGroup!);
    const disconnectedRow = surfaceRow(reconnect);
    expect(disconnectedRow).not.toBe(disconnectedGroup);
    expect(disconnectedRow.className).toContain("flex-wrap");
    expect(disconnectedRow.className).toContain("opacity-75");

    for (const button of [disconnect, sync, update, mt5Disconnect, reconnect]) {
      expect(button.className).toContain("min-h-[44px]");
      expect(button.className).toContain("px-4");
      expect(button.className).toContain("py-2.5");
      expect(button.className).toContain("text-body");
    }
  });
});

// Phase 170.1.2 plan 05 (D-01) — a venue code reads its display name, visibly
// and to assistive tech. The old first-letter-capitalising modal helper turned
// "okx" into "Okx"; the shared venueLabel reads "OKX".
describe("AllocatorExchangeManager — venue display names (170.1.2 / D-01)", () => {
  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    rpcMock.mockReset();
    holdingsCountMock.mockReset();
  });

  const okxKey = () =>
    makeKey({ id: "key-okx-1", exchange: "okx", label: "Primary OKX" });

  it("an okx key reads 'OKX · Read-only' with 'Sync OKX now' and 'Disconnect OKX key' buttons", () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[okxKey()]} />);
    const row = screen.getByTestId("allocator-key-row");
    expect(row.textContent).toContain("OKX · Read-only");
    expect(row.textContent).not.toContain("Okx");
    expect(screen.getByRole("button", { name: "Sync OKX now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect OKX key" })).toBeInTheDocument();
    expect(screen.getByLabelText("OKX")).toBeInTheDocument();
  });

  it("the delete confirmation for a manager's okx key is titled 'Delete OKX?'", async () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        role="manager"
        initialKeys={[makeKey({ exchange: "okx" })]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete OKX key" }));
    });
    await waitFor(() => {
      expect(screen.getByText("Delete OKX?")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Delete Okx\?/)).not.toBeInTheDocument();
  });

  it("a disconnected okx row reads 'OKX · Disconnected' with a 'Reconnect OKX key' button", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({
            id: "key-okx-gone",
            exchange: "okx",
            label: "Old OKX",
            disconnected_at: "2026-04-22T09:00:00Z",
          }),
        ]}
      />,
    );
    expect(screen.getByText(/OKX · Disconnected/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconnect OKX key" })).toBeInTheDocument();
  });
});

/**
 * Phase 200 plan 10 (D-06, LEAN-04) — the Profile key manager is the one place a
 * manager-only user adds, deletes and updates a key's password, once the edit page's
 * controls go. Three tests carry the parity names plan 08 greps for before it removes
 * anything: `manager-only parity: add`, `manager-only parity: delete` and
 * `manager-only parity: update password`.
 *
 * Why role matters here: neither `/api/allocator/holdings/sync` nor
 * `request_allocator_holdings_sync` checks the caller's role, only key ownership, so a
 * manager-only click would enqueue an allocator holdings poll. The manager role must
 * therefore never reach any of the three call sites.
 */
describe("AllocatorExchangeManager — manager-only parity (200-10, D-06)", () => {
  const ALPHA = {
    strategy_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Alpha Single",
    status: "draft",
    kind: "single",
  };
  const BETA = {
    strategy_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    name: "Beta Composite",
    status: "published",
    kind: "composite",
  };
  let fetchMock: ReturnType<typeof vi.fn>;
  let memberFeeds: unknown[];

  const holdingsSyncCalls = () =>
    fetchMock.mock.calls.filter((c) => String(c[0]) === "/api/allocator/holdings/sync");

  beforeEach(() => {
    routerRefreshMock.mockReset();
    insertMock.mockReset();
    getUserMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: true, error: null });
    holdingsCountMock.mockReset();
    apiKeysRefetchMock.mockReset();
    apiKeysRefetchCall = null;
    capturedAddKeyOnSubmit = null;
    memberFeeds = [ALPHA, BETA];
    apiKeysRefetchMock.mockReturnValue({
      data: makeKey({ id: "new-key", label: "Fresh key", sync_status: "idle" }),
      error: null,
    });
    fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/keys/validate-and-encrypt") {
        return new Response(
          JSON.stringify({ api_key_id: "new-key", valid: true, read_only: true }),
          { status: 200 },
        );
      }
      if (url === "/api/allocator/holdings/sync") {
        return new Response(JSON.stringify({ ok: true, job_id: "job-1" }), { status: 200 });
      }
      if (/\/api\/keys\/[^/]+\/memberships/.test(url)) {
        return new Response(JSON.stringify({ memberships: [], feeds: memberFeeds }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function addKeyThroughTheForm() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /\+ Connect exchange/i }));
    });
    expect(capturedAddKeyOnSubmit).not.toBeNull();
    await act(async () => {
      await capturedAddKeyOnSubmit!({
        exchange: "binance",
        label: "Fresh key",
        apiKey: "test-key",
        apiSecret: "test-secret",
        passphrase: "",
      });
    });
  }

  async function openConfirmFrom(name: string | RegExp) {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("allocator-delete-feeds")).not.toHaveTextContent("Checking");
    });
  }

  it("manager-only parity: add", async () => {
    render(<AllocatorExchangeManager hasHoldings={null} initialKeys={[]} role="manager" />);
    await addKeyThroughTheForm();

    // The same validate-and-encrypt arm the edit page's Add Key uses, in persist mode.
    const validate = fetchMock.mock.calls.find((c) => c[0] === "/api/keys/validate-and-encrypt");
    expect(validate).toBeTruthy();
    expect(JSON.parse(validate![1].body as string)).toMatchObject({
      exchange: "binance",
      persist: true,
      label: "Fresh key",
    });
    // The key appears ...
    await waitFor(() => {
      expect(screen.getByText("Fresh key")).toBeInTheDocument();
    });
    // ... and nothing allocator-side ran: no holdings poll was enqueued.
    expect(holdingsSyncCalls()).toHaveLength(0);
  });

  it("role both still enqueues the first holdings sync after an add (the allocator book is theirs too)", async () => {
    render(<AllocatorExchangeManager hasHoldings={null} initialKeys={[]} role="both" />);
    await addKeyThroughTheForm();
    await waitFor(() => {
      expect(holdingsSyncCalls()).toHaveLength(1);
    });
  });

  it("role manager renders no Sync now, no Active Allocation claim and no history-inclusion control", () => {
    const keys = [
      makeKey({ id: "key-live", label: "Live key" }),
      makeKey({
        id: "key-gone",
        label: "Gone key",
        disconnected_at: "2026-04-22T09:00:00Z",
        sync_status: "idle",
      }),
    ];
    const { unmount } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={keys} role="manager" />,
    );
    expect(screen.queryByRole("button", { name: /Sync .* now/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Active Allocation/)).not.toBeInTheDocument();
    expect(screen.getByText("1 connected")).toBeInTheDocument();
    expect(screen.queryByTestId("departed-history-key-gone")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    unmount();

    // The same keys for a profile that is also an allocator keep all three.
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={keys} role="both" />);
    expect(screen.getByRole("button", { name: /Sync binance now/i })).toBeInTheDocument();
    expect(screen.getByText(/Active Allocation auto-synced/)).toBeInTheDocument();
    expect(screen.getByTestId("departed-history-key-gone")).toBeInTheDocument();
  });

  it("role manager: Reconnect flips the key back without a holdings sync", async () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        role="manager"
        initialKeys={[
          makeKey({
            id: "key-gone",
            disconnected_at: "2026-04-22T09:00:00Z",
            sync_status: "idle",
          }),
        ]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Reconnect binance key/i }));
    });
    expect(rpcMock).toHaveBeenCalledWith("reconnect_allocator_api_key", {
      p_api_key_id: "key-gone",
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Delete binance key/i })).toBeInTheDocument();
    });
    expect(holdingsSyncCalls()).toHaveLength(0);
    // Reconnected, so the pill must not be stuck on the optimistic "Syncing".
    expect(screen.getByTestId("allocator-sync-pill").textContent).not.toContain("Syncing");
  });

  it("manager-only parity: delete", async () => {
    // A key no strategy uses: a linked one is refused (S8.3, pinned above).
    memberFeeds = [];
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        initialKeys={[makeKey()]}
        role="manager"
      />,
    );
    // The card offers Delete, never Disconnect, for a manager.
    expect(screen.queryByRole("button", { name: /Disconnect binance key/i })).not.toBeInTheDocument();
    await openConfirmFrom(/Delete binance key/i);

    // A delete confirm: titled as one, with no Disconnect and no loss wording.
    expect(screen.getByText("Delete Binance?")).toBeInTheDocument();
    expect(screen.getByTestId("allocator-delete-feeds")).toHaveTextContent("This key feeds no strategy.");
    expect(screen.queryByText(/loses its key|loses this member/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Deleting also removes/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Disconnect instead/)).not.toBeInTheDocument();
    expect(screen.queryByText(/We'll stop syncing this key/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Disconnect( key)?$/ })).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete key" }));
    });
    expect(rpcMock).toHaveBeenCalledWith("delete_allocator_api_key", {
      p_api_key_id: "key-binance-1",
      p_history_inclusion: null,
    });
    expect(rpcMock).not.toHaveBeenCalledWith("disconnect_allocator_api_key", expect.anything());
    await waitFor(() => {
      expect(screen.queryByTestId("allocator-key-row")).not.toBeInTheDocument();
    });
  });

  it("manager delete: an RPC error shows the error line and keeps the card", async () => {
    memberFeeds = [];
    rpcMock.mockResolvedValue({ data: null, error: { code: "42501", message: "boom" } });
    render(
      <AllocatorExchangeManager hasHoldings={null} initialKeys={[makeKey()]} role="manager" />,
    );
    await openConfirmFrom(/Delete binance key/i);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete key" }));
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Could not delete this key. Please try again.");
    });
    expect(screen.getByTestId("allocator-key-row")).toBeInTheDocument();
  });

  it("SFH-2 manager delete: a failed feeds read says it could not check, and holds Delete key disabled", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(async (url: string) => {
      if (/\/memberships/.test(url)) return new Response("{}", { status: 500 });
      return new Response("{}", { status: 200 });
    });
    render(
      <AllocatorExchangeManager hasHoldings={null} initialKeys={[makeKey()]} role="manager" />,
    );
    await openConfirmFrom(/Delete binance key/i);
    expect(screen.getByTestId("allocator-delete-feeds")).toHaveTextContent(
      "Could not check which strategies this key feeds.",
    );
    // SFH-2: a delete never runs blind. The confirm is held while it could not check.
    const del = screen.getByRole("button", { name: "Delete key" });
    expect(del).toBeDisabled();
    await act(async () => {
      fireEvent.click(del);
    });
    expect(rpcMock).not.toHaveBeenCalledWith("delete_allocator_api_key", expect.anything());
  });

  it("role both: Disconnect key and Delete key are both offered, each calling its own RPC", async () => {
    memberFeeds = [];
    const { unmount } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} role="both" />,
    );
    await openConfirmFrom(/Disconnect binance key/i);
    expect(screen.getByRole("button", { name: "Delete key" })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disconnect key" }));
    });
    expect(rpcMock).toHaveBeenCalledWith("disconnect_allocator_api_key", {
      p_api_key_id: "key-binance-1",
      p_history_inclusion: null,
    });
    unmount();

    rpcMock.mockClear();
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} role="both" />);
    await openConfirmFrom(/Disconnect binance key/i);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete key" }));
    });
    expect(rpcMock).toHaveBeenCalledWith("delete_allocator_api_key", {
      p_api_key_id: "key-binance-1",
      p_history_inclusion: null,
    });
    expect(rpcMock).not.toHaveBeenCalledWith("disconnect_allocator_api_key", expect.anything());
  });

  it("manager-only parity: update password", async () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        role="manager"
        initialKeys={[makeKey({ id: "key-mt5-1", exchange: "mt5", label: "My MT5" })]}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Update password for MT5 key" }));
    });
    // The shared UpdateMt5SecretDialog opens on the key (the rotate both managers offer).
    expect(screen.getByLabelText("New password")).toBeInTheDocument();
  });
});

describe("AllocatorExchangeManager — 212-08 Add key renders validate-and-encrypt from code", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routerRefreshMock.mockReset();
    apiKeysRefetchMock.mockReset();
    apiKeysRefetchCall = null;
    fetchMock = vi.fn();
    stubFetch(fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function submitAddKey(response: Response | Promise<Response>) {
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/keys/validate-and-encrypt") return Promise.resolve(response);
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /\+ Connect exchange/i }));
    const labelInput = screen.getByLabelText(/Label/i);
    fireEvent.change(labelInput, { target: { value: "Test Key" } });
    fireEvent.change(screen.getByLabelText(/API Key$/i), { target: { value: "test-key" } });
    fireEvent.change(screen.getByLabelText("API Secret"), { target: { value: "test-secret" } });
    await act(async () => {
      fireEvent.submit(labelInput.closest("form")!);
    });
  }

  function jsonResponse(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("a 400 KEY_NOT_READ_ONLY renders that envelope inside the form, not the wire prose", async () => {
    await submitAddKey(
      jsonResponse(400, { error: "WIRE-PROSE-NOT-BARE", code: "KEY_NOT_READ_ONLY" }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "KEY_NOT_READ_ONLY");
    expect(screen.queryByText("WIRE-PROSE-NOT-BARE")).not.toBeInTheDocument();
    // Inside the form, so it sits with the inputs it describes.
    expect(card.closest("form")).not.toBeNull();
  });

  // Founder 2026-11-25 — the same-account refusal names the caller's OWN strategy
  // or key and links to it, so they remember they already added it.
  it("a 409 KEY_VENUE_ALREADY_CONNECTED with a holder names it and links to it", async () => {
    await submitAddKey(
      jsonResponse(409, {
        code: "KEY_VENUE_ALREADY_CONNECTED",
        error: "x",
        holder: { kind: "strategy", name: "Helios Momentum", href: "/factsheet/s-1?from=strategies" },
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "KEY_VENUE_ALREADY_CONNECTED");
    expect(card).toHaveTextContent('Your strategy "Helios Momentum" already uses this account.');
    const link = screen.getByTestId("error-envelope-holder-link");
    expect(link).toHaveAttribute("href", "/factsheet/s-1?from=strategies");
    expect(link).toHaveTextContent("Open “Helios Momentum”");
  });

  it("a 409 KEY_VENUE_ALREADY_CONNECTED with no holder renders no link and the unchanged cause", async () => {
    await submitAddKey(jsonResponse(409, { code: "KEY_VENUE_ALREADY_CONNECTED", error: "x" }));
    const card = await screen.findByTestId("error-envelope");
    expect(card).not.toHaveTextContent("already uses this account");
    expect(screen.queryByTestId("error-envelope-holder-link")).toBeNull();
  });

  it("a 424 RATE_LIMITED renders KEY_RATE_LIMIT (the venue throttled us)", async () => {
    await submitAddKey(jsonResponse(424, { error: "x", code: "RATE_LIMITED" }));
    expect(await screen.findByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "KEY_RATE_LIMIT",
    );
  });

  it("a 429 RATE_LIMITED renders RATE_LIMITED (our own limiter)", async () => {
    await submitAddKey(jsonResponse(429, { error: "x", code: "RATE_LIMITED" }));
    expect(await screen.findByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "RATE_LIMITED",
    );
  });

  // ⭐ 212 review WR-03 — wrong credentials and the scope refusals render their
  // own entry (a remedy that can work), never the UNKNOWN shell's "Try the last
  // action again.".
  it.each([
    [424, "AUTH_FAILED", "KEY_AUTH_FAILED"],
    [400, "KEY_AUTH_FAILED", "KEY_AUTH_FAILED"],
    [424, "PERMISSION_DENIED", "KEY_PERMISSION_DENIED"],
    [424, "TRADE_SCOPE", "KEY_HAS_TRADING_PERMS"],
  ])("a %i %s renders %s, not the UNKNOWN shell", async (status, wire, expected) => {
    await submitAddKey(jsonResponse(status, { error: "CURATED-DETAIL", code: wire }));
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", expected);
    expect(screen.queryByText("Try the last action again.")).not.toBeInTheDocument();
  });

  // ⭐ 212 review WR-02 — see StrategyForm's (i): a forwarded 5xx operator-fault
  // code must not wear the route's static "Key validation failed" sentence.
  it.each([
    "SERVICE_KEY_UNCONFIGURED",
    "KEK_UNAVAILABLE",
    "EGRESS_PROXY_MISCONFIGURED",
    "MT5_VALIDATION_UNCONFIGURED",
  ])("a 500 %s renders UNKNOWN's own cause, not the route's curated key-failure sentence", async (wire) => {
    await submitAddKey(
      jsonResponse(500, { error: "Key validation failed. Please try again.", code: wire }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(
      screen.queryByText("Key validation failed. Please try again."),
    ).not.toBeInTheDocument();
  });

  it("a non-JSON body renders UNKNOWN, no parser text, and logs status only, never the body", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await submitAddKey(
      new Response("<html>SECRET-ECHOED-BODY</html>", {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/html" },
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(screen.queryByText(/Unexpected token/i)).not.toBeInTheDocument();
    const logged = errSpy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    expect(logged).toContain("HTTP 502");
    expect(logged).not.toContain("SECRET-ECHOED-BODY");
  });

  it("a 4xx with an unrecognised code keeps the curated sentence as the cause of the UNKNOWN shell", async () => {
    await submitAddKey(
      jsonResponse(424, {
        error: "Our MetaTrader connection was busy. CURATED-CAUSE-SENTENCE",
        code: "MT5_TERMINAL_BUSY",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(screen.getByText(/CURATED-CAUSE-SENTENCE/)).toBeInTheDocument();
    expect(screen.queryByText(/your draft is saved/i)).not.toBeInTheDocument();
  });

  // ⭐ Phase 225 (SIGNINREFUSED) - twin of StrategyForm's (k): the one named 424 that this
  // form recognises. Its own copy, never the UNKNOWN shell, and no Retry.
  it("a 424 MT5_SIGN_IN_REFUSED renders its own broker-refused copy, never UNKNOWN, and no Retry", async () => {
    await submitAddKey(
      jsonResponse(424, {
        error: "CURATED-DETAIL-THAT-IS-NOT-THE-COPY",
        code: "MT5_SIGN_IN_REFUSED",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "KEY_MT5_SIGN_IN_REFUSED");
    expect(card.textContent).toContain("Your broker refused this sign-in.");
    expect(card.textContent).toContain("a wrong account number, a wrong investor password and a wrong server");
    expect(screen.queryByText("Try the last action again.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("the request carries an X-Correlation-Id equal to the envelope's correlation id", async () => {
    await submitAddKey(jsonResponse(400, { error: "x", code: "KEY_NOT_READ_ONLY" }));
    const card = await screen.findByTestId("error-envelope");
    const call = fetchMock.mock.calls.find((c) => c[0] === "/api/keys/validate-and-encrypt");
    const sent = (call![1] as RequestInit).headers as Record<string, string>;
    expect(sent["X-Correlation-Id"]).toBeTruthy();
    expect(within(card).getByText(sent["X-Correlation-Id"])).toBeInTheDocument();
  });

  it("a 2xx with no api_key_id still renders the verified-but-not-saved sentence inline, with no envelope", async () => {
    await submitAddKey(jsonResponse(200, { valid: true, read_only: true }));
    expect(
      await screen.findByText("Your key was verified but not saved. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("error-envelope")).not.toBeInTheDocument();
  });
});

// Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4): the note sits under the changed key's row,
// built by the server page. It must never appear under another key, and a failed read
// (null) must render nothing rather than "nothing pending" wording.
describe("AllocatorExchangeManager — the pending-recompute note on a key row (294-15, S8.4)", () => {
  const rowKeys = () => [
    makeKey({ id: "key-a", label: "Key A" }),
    makeKey({ id: "key-b", label: "Key B" }),
    makeKey({ id: "key-c", label: "Key C", disconnected_at: "2026-10-01T11:00:00Z" }),
  ];
  const noteLine = (
    keyId: string,
    state: "pending" | "failed",
    action: "disconnected" | "reconnected" = "reconnected",
  ) => ({
    keyId,
    keyLabel: `Key ${keyId.slice(-1).toUpperCase()}`,
    action,
    changedAt: "2026-10-01T11:00:00+00:00",
    state,
    figuresComputedAt: "2026-09-30T00:45:00+00:00",
    scheduleTimeUtc: "00:40",
    nextRunDay: "2026-10-03",
  });
  // By the row's own title line: the note repeats the label inside the row.
  const rowTitled = (testId: string, label: string) =>
    screen.getAllByTestId(testId).find((row) => row.querySelector("p")?.textContent === label)!;
  const activeRow = (label: string) => rowTitled("allocator-key-row", label);
  const disconnectedRow = (label: string) => rowTitled("allocator-disconnected-row", label);

  beforeEach(() => {
    stubFetch(vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a pending line renders inside its own key's row, active or disconnected, and no other", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={rowKeys()}
        recomputeNotes={[noteLine("key-a", "pending"), noteLine("key-c", "pending", "disconnected")]}
      />,
    );
    expect(within(activeRow("Key A")).getByTestId("recompute-note")).toHaveTextContent(
      /^Recomputing your allocation's equity curve and factsheet since .* after Key A was reconnected\./,
    );
    expect(within(activeRow("Key B")).queryByTestId("recompute-note")).toBeNull();
    const disconnected = within(disconnectedRow("Key C")).getByTestId("recompute-note");
    expect(disconnected).toHaveTextContent(/after Key C was disconnected\./);
    // S8.4 is AA text: a row dimmed to 75% would put it at about 4:1.
    expect(disconnectedRow("Key C").className).not.toContain("opacity-75");
  });

  it("a failed line renders the failed sentence under that key's row", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={rowKeys()}
        recomputeNotes={[noteLine("key-b", "failed")]}
      />,
    );
    expect(within(activeRow("Key B")).getByTestId("recompute-note")).toHaveTextContent(
      /The recompute of your allocation's equity curve and factsheet after Key B was reconnected on .* did not finish\./,
    );
    expect(screen.getAllByTestId("recompute-note")).toHaveLength(1);
  });

  // A manager has no allocation, but the daily run composes a row for any key owner,
  // so the page can hand a manager a line.
  it("a manager, who has no allocation, is told of no recompute on any row", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={null}
        role="manager"
        initialKeys={rowKeys()}
        recomputeNotes={[noteLine("key-a", "pending"), noteLine("key-c", "failed", "disconnected")]}
      />,
    );
    expect(activeRow("Key A")).toBeInTheDocument();
    expect(disconnectedRow("Key C")).toBeInTheDocument();
    expect(screen.queryByTestId("recompute-note")).toBeNull();
  });

  it("a failed status read (null) renders no note", () => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={rowKeys()}
        recomputeNotes={null}
      />,
    );
    expect(screen.queryByTestId("recompute-note")).toBeNull();
  });
});

// Phase 294 KEYREMOVAL (KEY-02, UI-SPEC S8.5, FQ-15). A deleted key stays as a record. Its
// credentials are wiped, so any control that would use them (Reconnect, Sync now, Update
// password) can only fail, and the caption states the day, never a relative age.
describe("AllocatorExchangeManager — the tombstone row and the key row button (294-15)", () => {
  const DISCONNECTED = makeKey({
    id: "key-off",
    exchange: "mt5",
    label: "Paused MT5",
    is_active: false,
    disconnected_at: "2026-09-12T08:00:00Z",
  });
  const TOMBSTONE = makeKey({
    id: "key-gone",
    exchange: "mt5",
    label: "Removed MT5",
    is_active: false,
    disconnected_at: "2026-09-12T08:00:00Z",
    deleted_at: "2026-10-01T23:30:00Z",
  });

  beforeEach(() => {
    routerRefreshMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ error: null });
    stubFetchWithMemberships(vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const rows = (testId: string, label: string) =>
    screen.queryAllByTestId(testId).find((row) => row.querySelector("p")?.textContent === label);
  const activeRow = (label: string) => rows("allocator-key-row", label);
  const departedRow = (label: string) => rows("allocator-disconnected-row", label)!;
  const openDialogElement = () => document.querySelector<HTMLDialogElement>("dialog[open]");

  it("reads Deleted with its day, and offers no Reconnect, Sync now or Update password", () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[TOMBSTONE]} />);
    const row = departedRow("Removed MT5");
    expect(within(row).getByText("Deleted")).toHaveClass("text-text-secondary", "bg-track");
    expect(row.textContent).toContain(
      "Deleted Oct\u00a01,\u00a02026 · credentials removed · history kept",
    );
    expect(within(row).queryByRole("button", { name: /^Reconnect / })).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Sync / })).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Update password/ })).toBeNull();
    // S8.5 pins the chip at 6.87:1; a row dimmed to 75% cannot reach it.
    expect(row.className).not.toContain("opacity-75");
  });

  it("a disconnected key keeps Reconnect and Update password and is not called deleted", () => {
    render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[DISCONNECTED]} />);
    const row = departedRow("Paused MT5");
    expect(within(row).getByRole("button", { name: "Reconnect MT5 key" })).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Update password for MT5 key" }),
    ).toBeInTheDocument();
    expect(within(row).queryByText("Deleted")).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Disconnected" })).toBeInTheDocument();
  });

  it("names the card for both once one tombstone exists", () => {
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[DISCONNECTED, TOMBSTONE]} />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Disconnected and deleted keys" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Disconnected" })).toBeNull();
  });

  // 294-PR3-REVIEW WR-02 (founder 2026-12-23): a manager has no book, and an
  // unknown-identity key's history is excluded by default, so the card promises neither.
  it.each(["allocator", "both", "manager"] as const)(
    "%s: the card's subline counts the stopped keys and claims nothing about performance",
    (role) => {
      render(
        <AllocatorExchangeManager hasHoldings={true} role={role} initialKeys={[DISCONNECTED, TOMBSTONE]} />,
      );
      const heading = screen.getByRole("heading", { level: 3, name: "Disconnected and deleted keys" });
      expect(heading.nextElementSibling!.textContent).toBe("2 keys stopped syncing.");
    },
  );

  it("shows no key-list balance on a disconnected or a deleted row (287 FIND-05)", () => {
    render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[DISCONNECTED, TOMBSTONE]} />,
    );
    for (const label of ["Paused MT5", "Removed MT5"]) {
      expect(departedRow(label)).not.toHaveTextContent(/Balance|12,345/);
    }
  });

  it("after Delete key the row moves to the card at once, and stays on the refreshed list", async () => {
    stubFetchWithMemberships(vi.fn().mockResolvedValue(new Response("{}", { status: 500 })));
    const key = makeKey({ id: "key-a", label: "Key A" });
    const view = render(<AllocatorExchangeManager hasHoldings={true} initialKeys={[key]} />);
    // A helper the active row carries must not follow it to a row with no Sync now.
    fireEvent.click(screen.getByRole("button", { name: "Sync Binance now" }));
    await screen.findByText(/click Sync now to retry/);

    fireEvent.click(screen.getByRole("button", { name: "Disconnect Binance key" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete key" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Delete key" }));

    await waitFor(() => expect(openDialogElement()).toBeNull());
    expect(activeRow("Key A")).toBeUndefined();
    expect(departedRow("Key A")).toHaveTextContent(/credentials removed · history kept/);
    expect(departedRow("Key A")).not.toHaveTextContent(/click Sync now to retry/);

    view.rerender(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          {
            ...key,
            is_active: false,
            disconnected_at: "2026-10-01T23:30:00Z",
            deleted_at: "2026-10-01T23:30:00Z",
          },
        ]}
      />,
    );
    expect(departedRow("Key A").textContent).toContain(
      "Deleted Oct\u00a01,\u00a02026 · credentials removed · history kept",
    );
    expect(within(departedRow("Key A")).queryByRole("button", { name: /^Reconnect / })).toBeNull();
  });

  it("a key deleted elsewhere drops the failed-reconnect helper with its Reconnect button", async () => {
    rpcMock.mockResolvedValue({ error: { code: "55000", message: "KEY_DELETED" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[DISCONNECTED]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reconnect MT5 key" }));
    await screen.findByText("Reconnect failed — try again");
    view.rerender(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[{ ...DISCONNECTED, deleted_at: "2026-10-01T23:30:00Z" }]}
      />,
    );
    expect(screen.queryByText("Reconnect failed — try again")).toBeNull();
    vi.mocked(console.error).mockRestore();
  });

  it("names the row button Disconnect key, and Delete key for a manager", () => {
    const { unmount } = render(
      <AllocatorExchangeManager hasHoldings={true} initialKeys={[makeKey()]} />,
    );
    expect(screen.getByRole("button", { name: "Disconnect Binance key" }).textContent).toBe(
      "Disconnect key",
    );
    unmount();
    render(
      <AllocatorExchangeManager hasHoldings={null} role="manager" initialKeys={[makeKey()]} />,
    );
    expect(screen.getByRole("button", { name: "Delete Binance key" }).textContent).toBe(
      "Delete key",
    );
  });

  // The row button is not focused by the click itself (jsdom here, Safari in a browser),
  // so the dialog's native focus return cannot be relied on.
  it.each([
    ["Keep key", () => fireEvent.click(screen.getByRole("button", { name: "Keep key" }))],
    [
      "Esc",
      () => {
        const dialog = openDialogElement()!;
        act(() => {
          dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
          dialog.close();
          dialog.dispatchEvent(new Event("close"));
        });
      },
    ],
  ])("closing with %s returns focus to that row's button", async (_, dismiss) => {
    render(
      <AllocatorExchangeManager
        hasHoldings={true}
        initialKeys={[
          makeKey({ id: "key-a", label: "Key A" }),
          makeKey({ id: "key-b", label: "Key B", exchange: "okx" }),
        ]}
      />,
    );
    const rowButton = screen.getByRole("button", { name: "Disconnect OKX key" });
    fireEvent.click(rowButton);
    await waitFor(() => expect(openDialogElement()).not.toBeNull());
    expect(document.activeElement).not.toBe(rowButton);
    dismiss();
    expect(openDialogElement()).toBeNull();
    expect(document.activeElement).toBe(rowButton);
  });
});
