import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { StrategyForm } from "./StrategyForm";
import type { Strategy } from "@/lib/types";

/**
 * H-0405 (audit-2026-05-07) — StrategyForm must not leak raw Postgres error
 * text into the user-facing banner.
 *
 * The strategies insert/update used to pipe `error.message` straight into
 * setError. A SQLSTATE 42501 RLS / SECURITY DEFINER trigger RAISE (e.g. the
 * cross-tenant api_key_id guard from migration 028/029) embeds two UUIDs and
 * the migration name in that message — a privilege-escalation hint and
 * internal-schema disclosure shown verbatim to the end user. The fix routes
 * every DB error through toUserFacingStrategyError(), which returns one of two
 * intent-specific messages and never echoes the raw text.
 *
 * WHY this matters (Rule 9): the banner is the only consumer of the error
 * state, so the test pins the redaction at the rendered-UI boundary — the exact
 * place the leak was visible. We assert the safe copy renders AND the sensitive
 * tokens (UUIDs, migration name, column names) do NOT.
 */

const routerPushMock = vi.fn();
const routerRefreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: routerPushMock,
    refresh: routerRefreshMock,
    back: vi.fn(),
    forward: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Controls what `.from("strategies").update(...).eq(...)` resolves to.
// Controls what `.from("strategies").insert(...)` resolves to.
let strategiesInsertResult: { error: { code?: string; message?: string } | null } = {
  error: null,
};
// KEYLINK-01: the PERSISTED payloads, not merely "was a writer invoked". A spec
// that asserts only that `update` was called passes with the whole bug present —
// the pre-fix component called it too, from handleSubmit, with a payload that
// carried no `api_key_id` at all. The id in the recorded payload is the evidence.
let strategiesUpdateCalls: {
  payload: Record<string, unknown>;
  url: string;
}[] = [];
let strategiesInsertArg: Record<string, unknown> | null = null;
// 160-03: captures the payload passed to `.from("api_keys").insert(...)`.
// The branch is deliberately KEPT (and deliberately resolves as a SUCCESS) even
// though no production path should reach it any more: a reintroduced browser
// insert must be observable as a recorded payload, not masked by an
// "unexpected from(api_keys)" throw that a future test could mistake for an
// unrelated mock gap. The specs assert this stays null.
let apiKeysInsertArg: Record<string, unknown> | null = null;

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: () =>
        Promise.resolve({ data: { user: { id: "user-a" } }, error: null }),
    },
    from: (table: string) => {
      if (table === "discovery_categories") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }
      if (table === "strategies") {
        return {
          insert: (payload: Record<string, unknown>) => {
            strategiesInsertArg = payload;
            return Promise.resolve(strategiesInsertResult);
          },
        };
      }
      if (table === "api_keys") {
        return {
          insert: (payload: Record<string, unknown>) => {
            apiKeysInsertArg = payload;
            return Promise.resolve({ error: null });
          },
        };
      }
      throw new Error(`unexpected from(${table})`);
    },
  }),
}));

const EDIT_STRATEGY = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Momentum Alpha",
  description: "desc",
  category_id: "cat-1",
  strategy_types: ["systematic"],
  subtypes: [],
  markets: ["crypto"],
  supported_exchanges: ["binance"],
  leverage_range: null,
  aum: null,
  max_capacity: null,
  api_key_id: "key-1",
} as unknown as Strategy;

beforeEach(() => {
  routerPushMock.mockClear();
  routerRefreshMock.mockClear();
  strategiesInsertResult = { error: null };
  strategiesUpdateCalls = [];
  strategiesInsertArg = null;
  apiKeysInsertArg = null;
  // jsdom lacks HTMLDialogElement methods the <Modal> uses on mount.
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

afterEach(() => {
  vi.clearAllMocks();
  // 160-03: several specs install a `vi.spyOn(globalThis, "fetch")`.
  // `clearAllMocks` only resets call history — it leaves the spy INSTALLED, so
  // a later spec inherits the previous one's canned Response. Restoring is what
  // makes each connect-flow spec assert its own fetch mock rather than a
  // neighbour's (the project's documented CI-only-vitest-skew class).
  vi.restoreAllMocks();
});

/** Phase 315: an edit is saved by PATCH /api/strategies/[id], never from the browser. */
function mockSave(status = 200, body: unknown = { ok: true }) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    strategiesUpdateCalls.push({
      payload: JSON.parse(String(init?.body)),
      url: `${init?.method} ${String(url)}`,
    });
    return new Response(JSON.stringify(body), { status });
  });
}

function submitEditForm() {
  render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);
  fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
}

function submitCreateForm() {
  render(<StrategyForm mode="create" />);
  fireEvent.click(screen.getByRole("button", { name: "Upload CSV" }));
  fireEvent.click(screen.getByRole("button", { name: /create strategy/i }));
}

describe("StrategyForm: an edit is checked before and by the server (Phase 315)", () => {
  function edit(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }

  it.each([
    ["AUM ($)", "-5", /from \$0 to under \$1 trillion/],
    ["AUM ($)", "1e30", /from \$0 to under \$1 trillion/],
    ["Max capacity ($)", "-1", /from \$0 to under \$1 trillion/],
    ["Description", "x".repeat(60_000), /5,000 characters/],
    ["Leverage range", "x".repeat(5_000), /80 characters/],
  ])("%s refused beside the field, and nothing is sent", async (label, value, message) => {
    const fetchMock = mockSave();
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);
    edit(label, value);
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    const field = screen.getByLabelText(label).parentElement!;
    expect(field.textContent).toMatch(message);
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing was saved");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it("sends the edit to the route of this strategy", async () => {
    mockSave();
    submitEditForm();
    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));
    expect(routerPushMock).toHaveBeenCalledWith("/strategies?strategy_saved=1");
    expect(strategiesUpdateCalls[0].url).toBe(`PATCH /api/strategies/${EDIT_STRATEGY.id}`);
  });

  it("shows the server's refusal beside the field it names", async () => {
    mockSave(400, { code: "STRATEGY_DETAILS_INVALID", fields: { aum: "Server says no." } });
    submitEditForm();
    expect(await screen.findByText("Server says no.")).toBeInTheDocument();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, /session has ended/],
    [404, /not found in your account/],
    [500, /could not confirm the save/],
    [503, /not available right now/],
  ])("a %i keeps the form open and says what happened", async (status, message) => {
    mockSave(status, { error: "internal detail" });
    submitEditForm();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByText(/internal detail/)).not.toBeInTheDocument();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it("offline says so, not that the user is signed out", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    submitEditForm();
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not confirm the save.*connection/);
    expect(screen.queryByText("Not authenticated")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save changes/i })).toBeEnabled();
  });
});

describe("StrategyForm — H-0405 error redaction", () => {
  it("redacts a 42501 cross-tenant trigger message to a safe banner (no UUIDs / migration name)", async () => {
    strategiesInsertResult = {
      error: {
        code: "42501",
        message:
          "api_key_id 11111111-1111-1111-1111-111111111111 does not belong to user 22222222-2222-2222-2222-222222222222 (cross-tenant linkage blocked by migration 028/029)",
      },
    };
    submitCreateForm();

    expect(
      await screen.findByText("You can only link API keys you own."),
    ).toBeInTheDocument();
    // The raw leak must be gone from the rendered UI.
    expect(screen.queryByText(/cross-tenant linkage blocked/)).not.toBeInTheDocument();
    expect(screen.queryByText(/migration 028/)).not.toBeInTheDocument();
    expect(screen.queryByText(/11111111-1111-1111/)).not.toBeInTheDocument();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  it("redacts any other raw DB error to a generic message (no column/constraint text)", async () => {
    strategiesInsertResult = {
      error: {
        code: "23502",
        message: 'null value in column "name" violates not-null constraint',
      },
    };
    submitCreateForm();

    expect(
      await screen.findByText("Couldn't save your strategy. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/not-null constraint/)).not.toBeInTheDocument();
    expect(screen.queryByText(/violates/)).not.toBeInTheDocument();
  });

  it("navigates on success and shows no error banner (happy path preserved)", async () => {
    mockSave();
    submitEditForm();

    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));
    expect(
      screen.queryByText("Couldn't save your strategy. Please try again."),
    ).not.toBeInTheDocument();
  });

  // 160-03 / RANK-03 — the H-0405 same-class connect-key case that used to live
  // here ("redacts a raw api_keys insert error from the connect-key banner") is
  // RETIRED, not dropped: it drove `.from("api_keys").insert(...)` to a 42501
  // and asserted this component redacted it. That writer no longer exists in
  // the browser. Its coverage moved in two directions and BOTH halves are
  // pinned:
  //   - server half: the persist arm scrubs the raw PostgREST message at the
  //     console AND Sentry sinks and answers a curated envelope —
  //     `src/app/api/keys/validate-and-encrypt/route.test.ts` (160-02).
  //   - client half: "surfaces the route's curated persist-failure copy, not
  //     raw Postgres text" in the 160-03 describe block at the foot of this file.
  // The `toUserFacingStrategyError` redaction for the strategies insert/update
  // — the ORIGINAL H-0405 finding — is untouched and still covered above.
});

/**
 * F4 (Phase 122): the legacy StrategyForm connect-key modal must NOT auto-offer
 * sfox — the modal renders a hardcoded API Secret field + generic copy, which
 * structurally cannot serve token-only sfox. The wizard ApiKeyForm owns the
 * correct sfox flow; this legacy surface excludes it.
 *
 * 160-03: F4's OTHER half — "the insert must carry the canonical lowercase
 * exchange + a lowercase-derived label" — no longer has an insert to assert
 * against. The same chokepoint is now asserted on the REQUEST BODY (which is
 * what the value actually flows into) by "POSTs persist:true with the canonical
 * exchange + default label" in the 160-03 describe block below, and enforced a
 * second time server-side by the route's own `exchangeNormalized` binding.
 */
describe("StrategyForm — F4 sfox exclusion on the legacy connect surface", () => {
  it("flag ON: the connect-key modal does NOT offer sfox (legacy surface excludes it)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SFOX_ENABLED", "true");
    vi.resetModules();
    const { StrategyForm: Fresh } = await import("./StrategyForm");

    render(<Fresh mode="create" />);
    fireEvent.click(screen.getByRole("button", { name: /connect api key/i }));

    const optionValues = screen
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    // Revert-proof: with the flag ON, EXCHANGES includes sfox; the filter must
    // still keep it out of THIS legacy modal's dropdown.
    expect(optionValues).not.toContain("sfox");
    // The ccxt offer is intact.
    expect(optionValues).toEqual(
      expect.arrayContaining(["binance", "okx", "bybit", "deribit"]),
    );
    vi.unstubAllEnvs();
  });
});

/**
 * 160-03 / RANK-03 — StrategyForm is the SECOND of three browser sites that
 * used to compose the `api_keys` INSERT itself. A browser-composed row can
 * claim any `exchange`, and the venue is what picks the annualization factor
 * downstream (√365 crypto vs √252 traditional), so the row is now written
 * SERVER-side by `/api/keys/validate-and-encrypt` in `persist: true` mode,
 * which stamps `exchange` AND `attested_venue` from the single venue binding
 * it actually authenticated against (160-02).
 *
 * WHY these tests matter (Rule 9): plan 160-05 REVOKEs the `authenticated`
 * INSERT grant on `api_keys`. Any client insert chain surviving in this file
 * becomes a hard 42501 at that merge — the connect flow simply dies. The
 * negative assertion (`apiKeysInsertArg` stays null) is therefore not
 * decoration: it is the pre-condition the REVOKE greps for. The supabase mock
 * deliberately KEEPS its `api_keys.insert` branch so a reintroduced insert is
 * observable rather than an "unexpected from()" throw.
 */
describe("StrategyForm — 160-03 server-side persist (no client api_keys INSERT)", () => {
  function openConnectModalAndSubmit() {
    render(<StrategyForm mode="create" />);
    fireEvent.click(screen.getByRole("button", { name: /connect api key/i }));
    fireEvent.change(screen.getByPlaceholderText(/your read-only api key/i), {
      target: { value: "kkkkkkkk" },
    });
    fireEvent.change(screen.getByPlaceholderText(/your api secret/i), {
      target: { value: "ssssssss" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Key" }));
  }

  function validateBody(fetchSpy: { mock: { calls: unknown[][] } }) {
    const call = (fetchSpy.mock.calls as [string, RequestInit][]).find(
      (c) => c[0] === "/api/keys/validate-and-encrypt",
    );
    expect(call).toBeTruthy();
    return JSON.parse(call![1].body as string) as Record<string, unknown>;
  }

  it("POSTs persist:true with the canonical exchange + default label, and issues NO api_keys insert", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          api_key_id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
          valid: true,
          read_only: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    openConnectModalAndSubmit();

    // The connect succeeded end-to-end — the success copy is the only proof the
    // component treated the persist response as a completed save.
    expect(
      await screen.findByText("Read-only API key verified and connected."),
    ).toBeInTheDocument();

    const body = validateBody(fetchSpy);
    // The discriminator is a STRICT boolean server-side: `body.persist === true`.
    // Sending "true"/1 is REFUSED with a 409 STALE_CLIENT, so this pins that the
    // client sends the discriminator the server actually requires — otherwise
    // every connect from this surface fails outright.
    expect(body.persist).toBe(true);
    // Default select value is "binance" (lowercase). The label is the
    // component's default template, now carried in the request body because
    // the SERVER composes the row. It names the venue by its display name,
    // never by its wire code.
    expect(body.exchange).toBe("binance");
    expect(body.label).toBe("Binance key");

    // ⭐ The load-bearing negative: zero browser-composed inserts.
    expect(apiKeysInsertArg).toBeNull();
  });

  it("labels the saved key with the venue's display name, not its wire code", async () => {
    // The key is stored with this label and shown back on the strategy page, so
    // "okx key" would persist the lowercase code the user never sees elsewhere.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          api_key_id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
          valid: true,
          read_only: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(<StrategyForm mode="create" />);
    fireEvent.click(screen.getByRole("button", { name: /connect api key/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(dialog.querySelector("select")!, { target: { value: "okx" } });
    fireEvent.change(screen.getByPlaceholderText(/your read-only api key/i), {
      target: { value: "kkkkkkkk" },
    });
    fireEvent.change(screen.getByPlaceholderText(/your api secret/i), {
      target: { value: "ssssssss" },
    });
    fireEvent.change(screen.getByPlaceholderText(/okx passphrase/i), {
      target: { value: "pppppppp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Key" }));
    await screen.findByText("Read-only API key verified and connected.");

    const body = validateBody(fetchSpy);
    expect(body.exchange).toBe("okx");
    expect(body.label).toBe("OKX key");
  });

  it("fails LOUDLY when a 2xx carries no api_key_id — never reports a key as connected", async () => {
    // A stale or misrouted 2xx (ciphertext, no id). If such a response
    // reaches the persist call site, the key was NOT saved: reporting success
    // would leave the user believing a key exists that will never sync.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ valid: true, read_only: true, api_key_encrypted: "ct" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    openConnectModalAndSubmit();

    expect(
      await screen.findByText(
        "Your key was verified but not saved. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Read-only API key verified and connected."),
    ).not.toBeInTheDocument();
    expect(apiKeysInsertArg).toBeNull();
  });

  it("surfaces the route's curated persist-failure copy, not raw Postgres text (H-0405 class)", async () => {
    // The persist arm answers an INSERT fault with a CURATED envelope and
    // scrubs the raw PostgREST message at both log sinks (160-02, route.ts).
    // The redaction that used to live in this component moved WITH the writer;
    // this test pins the client half — the curated sentence is what the banner
    // shows, and the flow does not fall through to "connected".
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Your key was verified but couldn't be saved. Please try again.",
          code: "UNKNOWN",
        }),
        { status: 500, headers: { "content-type": "application/json" } },
      ),
    );

    openConnectModalAndSubmit();

    expect(
      await screen.findByText(
        "Your key was verified but couldn't be saved. Please try again.",
      ),
    ).toBeInTheDocument();
    // No SQLSTATE / constraint / RLS text anywhere in the rendered UI.
    expect(screen.queryByText(/row-level security/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/42501|23514/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Read-only API key verified and connected."),
    ).not.toBeInTheDocument();
    expect(apiKeysInsertArg).toBeNull();
  });
});

/**
 * 212-08 / SC3 — the connect-key modal renders the validate-and-encrypt
 * refusal from the route's `code`, as an ErrorEnvelope, and never shows the
 * wire prose as a bare paragraph.
 *
 * WHY these shapes (Rule 9): the defect was a client that read `error` and
 * ignored `code`, so the failure it enables is a refusal whose TRUE cause (a
 * key that is not read-only, our own configuration, a venue throttle versus our
 * limiter) is replaced by whatever sentence the server happened to send. Each
 * case therefore asserts the DOM oracle (`data-error-code`) for the code the
 * route emitted, with the codes and statuses typed by hand from the route's
 * documented answers, never read back from the table under test.
 */
describe("StrategyForm — 212-08 validate-and-encrypt renders from code", () => {
  function submitWith(response: Response) {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    render(<StrategyForm mode="create" />);
    fireEvent.click(screen.getByRole("button", { name: /connect api key/i }));
    fireEvent.change(screen.getByPlaceholderText(/your read-only api key/i), {
      target: { value: "kkkkkkkk" },
    });
    fireEvent.change(screen.getByPlaceholderText(/your api secret/i), {
      target: { value: "ssssssss" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Key" }));
    return fetchSpy;
  }

  function jsonResponse(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  it("(a) a 400 KEY_NOT_READ_ONLY renders that envelope, not the wire prose as a bare paragraph", async () => {
    submitWith(
      jsonResponse(400, {
        error: "WIRE-PROSE-THAT-MUST-NOT-RENDER-BARE",
        code: "KEY_NOT_READ_ONLY",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "KEY_NOT_READ_ONLY");
    expect(
      screen.getByText("We could not verify this key as read-only."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("WIRE-PROSE-THAT-MUST-NOT-RENDER-BARE"),
    ).not.toBeInTheDocument();
  });

  it("(b) a 424 RATE_LIMITED is the venue's throttle and renders KEY_RATE_LIMIT", async () => {
    submitWith(jsonResponse(424, { error: "x", code: "RATE_LIMITED" }));
    expect(await screen.findByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "KEY_RATE_LIMIT",
    );
  });

  it("(b) a 429 RATE_LIMITED renders RATE_LIMITED", async () => {
    submitWith(jsonResponse(429, { error: "x", code: "RATE_LIMITED" }));
    expect(await screen.findByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "RATE_LIMITED",
    );
  });

  it("(c) a 503 SEAM_MISCONFIGURED renders that envelope with no Retry control", async () => {
    submitWith(jsonResponse(503, { error: "x", code: "SEAM_MISCONFIGURED" }));
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "SEAM_MISCONFIGURED");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("(d) a 424 MT5_TERMINAL_BUSY (unrecognised here) keeps the route's curated sentence as the cause of the UNKNOWN shell", async () => {
    submitWith(
      jsonResponse(424, {
        error: "Our MetaTrader connection was busy. CURATED-CAUSE-SENTENCE",
        code: "MT5_TERMINAL_BUSY",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(
      screen.getByText(/CURATED-CAUSE-SENTENCE/),
    ).toBeInTheDocument();
  });

  // ⭐ Phase 225 (SIGNINREFUSED) — a login-stage MT5 -6 is the broker's own refusal. The
  // 424 transients stay on the curated-cause path ((d) above), and this ONE named wire code
  // is recognised: it renders its own copy, never the UNKNOWN shell whose copy is
  // recoverable, and no Retry control. `SIGN_IN_FAILED` (the sibling, "did not complete")
  // keeps the UNKNOWN shell with the curated cause, so the exception is not a status rule.
  it("(k) a 424 MT5_SIGN_IN_REFUSED renders its own broker-refused copy, never UNKNOWN, and no Retry", async () => {
    submitWith(
      jsonResponse(424, {
        error: "CURATED-DETAIL-THAT-IS-NOT-THE-COPY",
        code: "MT5_SIGN_IN_REFUSED",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "KEY_MT5_SIGN_IN_REFUSED");
    expect(screen.getByText("Your broker refused this sign-in.")).toBeInTheDocument();
    expect(card.textContent).toContain("Your broker answered and refused the sign-in.");
    expect(card.textContent).toContain("a wrong account number, a wrong investor password and a wrong server");
    expect(screen.queryByText("Try the last action again.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("(k) a 424 SIGN_IN_FAILED is still unrecognised here: UNKNOWN shell with the curated cause", async () => {
    submitWith(
      jsonResponse(424, { error: "CURATED-CAUSE-SENTENCE", code: "SIGN_IN_FAILED" }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(screen.getByText(/CURATED-CAUSE-SENTENCE/)).toBeInTheDocument();
  });

  // ⭐ 212 review WR-03 — the most common refusal on this form is a wrong key or
  // secret. It must render ITS entry (a remedy that can work: re-copy the
  // values), never the UNKNOWN shell's "Try the last action again.".
  it.each([
    [424, "AUTH_FAILED", "KEY_AUTH_FAILED"],
    [400, "KEY_AUTH_FAILED", "KEY_AUTH_FAILED"],
    [424, "MISSING_SCOPE", "KEY_MISSING_READ_SCOPE"],
    [424, "COIN_NOT_COUNTED", "KEY_COIN_NOT_COUNTED"],
    [424, "WITHDRAW_SCOPE", "KEY_HAS_WITHDRAW_PERMS"],
  ])("(h) a %i %s renders %s, not the UNKNOWN shell", async (status, wire, expected) => {
    submitWith(jsonResponse(status, { error: "CURATED-DETAIL", code: wire }));
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", expected);
    expect(screen.queryByText("Try the last action again.")).not.toBeInTheDocument();
  });

  // ⭐ 212 review WR-02 — a 5xx carrying a forwarded operator-fault code must
  // not wear the route's static "Key validation failed" sentence as its cause:
  // that reads as the user's key failing, and no retry clears these faults.
  it.each([
    "SERVICE_KEY_UNCONFIGURED",
    "KEK_UNAVAILABLE",
    "EGRESS_PROXY_MISCONFIGURED",
    "MT5_VALIDATION_UNCONFIGURED",
  ])("(i) a 500 %s renders UNKNOWN's own cause, not the route's curated key-failure sentence", async (wire) => {
    submitWith(
      jsonResponse(500, {
        error: "Key validation failed. Please try again.",
        code: wire,
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(
      screen.queryByText("Key validation failed. Please try again."),
    ).not.toBeInTheDocument();
  });

  // ⭐ 212 review IN-01 — Cancel must clear the refusal and its correlation id, so
  // reopening the modal does not show the last failure (AllocatorExchangeManager
  // already does this).
  it("(j) Cancel clears the envelope: reopening the modal shows no stale refusal", async () => {
    submitWith(jsonResponse(400, { error: "x", code: "KEY_NOT_READ_ONLY" }));
    expect(await screen.findByTestId("error-envelope")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: /connect api key/i }));
    expect(screen.queryByTestId("error-envelope")).not.toBeInTheDocument();
  });

  it("(e) the persist-INSERT 500 sentence stays findable by text, inside the envelope shell", async () => {
    submitWith(
      jsonResponse(500, {
        error: "Your key was verified but couldn't be saved. Please try again.",
        code: "UNKNOWN",
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(
      screen.getByText(
        "Your key was verified but couldn't be saved. Please try again.",
      ),
    ).toBeInTheDocument();
  });

  it("(f) an unparseable body renders UNKNOWN and logs status and statusText only, never the body", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    submitWith(
      new Response("<html>SECRET-ECHOED-BODY api_key=kkkkkkkk</html>", {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/html" },
      }),
    );
    const card = await screen.findByTestId("error-envelope");
    expect(card).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(errSpy).toHaveBeenCalled();
    const logged = errSpy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    expect(logged).toContain("HTTP 502");
    expect(logged).toContain("Bad Gateway");
    expect(logged).not.toContain("SECRET-ECHOED-BODY");
    expect(logged).not.toContain("kkkkkkkk");
  });

  it("(g) the request carries an X-Correlation-Id equal to the envelope's correlation id", async () => {
    const fetchSpy = submitWith(
      jsonResponse(400, { error: "x", code: "KEY_NOT_READ_ONLY" }),
    );
    const card = await screen.findByTestId("error-envelope");
    const call = (fetchSpy.mock.calls as [string, RequestInit][]).find(
      (c) => c[0] === "/api/keys/validate-and-encrypt",
    );
    const sent = (call![1].headers as Record<string, string>)["X-Correlation-Id"];
    expect(sent).toBeTruthy();
    expect(within(card).getByText(sent)).toBeInTheDocument();
  });

  it("(h) no case renders 'Your draft is saved.' (this form has no draft)", async () => {
    submitWith(jsonResponse(424, { error: "x", code: "MT5_TERMINAL_BUSY" }));
    await screen.findByTestId("error-envelope");
    expect(screen.queryByText(/your draft is saved/i)).not.toBeInTheDocument();
  });
});

/**
 * KEYLINK-01 — a reported "connected" state MUST correspond to a persisted link.
 *
 * The defect: `handleApiKeySubmit` destructured `api_key_id` off the
 * validate-and-encrypt response, type-checked it, and then DROPPED it. Nothing
 * in this component ever carried that id to a `strategies` row — the submit
 * payload had no `api_key_id` key, and both the insert branch and the update
 * branch wrote that payload verbatim. The UI nevertheless set
 * `apiConnected = true` and the button read "API Key Connected".
 *
 * The consequence is not cosmetic. An `api_keys` row is minted and counted
 * against the user's key quota, `strategies.api_key_id` stays NULL, so no sync
 * is ever enqueued and the strategy presents as API-verified while carrying no
 * data. It also LOOPS: `apiConnected` initialises from `strategy?.api_key_id`,
 * so while that column was never written, every page reload re-enabled the
 * button and every retry minted another unreferenced key.
 *
 * WHY these specs are shaped this way (Rule 9): the invariant is "the claim
 * matches the database", so each one asserts the PERSISTED PAYLOAD — the
 * recorded `api_key_id` — not merely that a writer ran. `update` ran before the
 * fix too (from handleSubmit, with a payload carrying no `api_key_id`), so a
 * call-count assertion would pass with the bug fully present. The negative specs
 * assert the mirror image: when the link cannot be persisted the connected copy
 * must NOT render, because a silent link failure that flips the UI to
 * "connected" is the same false-success one layer up.
 */
describe("StrategyForm — KEYLINK-01 connected state must match a persisted link", () => {
  const MINTED_KEY_ID = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

  // EDIT_STRATEGY carries an api_key_id, which starts the form connected and
  // disables the button. Exercising the connect flow needs a strategy with none.
  const EDIT_STRATEGY_NO_KEY = {
    ...(EDIT_STRATEGY as unknown as Record<string, unknown>),
    api_key_id: null,
  } as unknown as Strategy;

  function mockMintedKeyResponse() {
    return vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          api_key_id: MINTED_KEY_ID,
          valid: true,
          read_only: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  }

  function connectAKey() {
    fireEvent.click(screen.getByRole("button", { name: "Connect API Key" }));
    fireEvent.change(screen.getByPlaceholderText(/your read-only api key/i), {
      target: { value: "kkkkkkkk" },
    });
    fireEvent.change(screen.getByPlaceholderText(/your api secret/i), {
      target: { value: "ssssssss" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Key" }));
  }

  // 200-12 (D-03, D-07): the three specs that stood here drove the EDIT-mode
  // connect flow (link the minted key to THIS strategy from the browser, with a
  // 42501 arm and a generic-failure arm). That flow was a writer of
  // `strategies.api_key_id` with no confirmation, and a third place to add a
  // key. Edit mode renders no Data Source card, so there is nothing to drive;
  // the absence is pinned below instead. The create-mode INSERT arm stays.
  it("edit mode: renders no Connect API Key control and no Data Source card", () => {
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY_NO_KEY} />);

    expect(screen.queryByRole("button", { name: "Connect API Key" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "API Key Connected" })).not.toBeInTheDocument();
    expect(screen.queryByText("Data source")).not.toBeInTheDocument();
    expect(screen.queryByText("Connect Exchange API Key")).not.toBeInTheDocument();
  });

  it("edit mode with a key already linked: still no Data Source card (no re-point surface)", () => {
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);

    expect(screen.queryByText("Data source")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "API Key Connected" })).not.toBeInTheDocument();
  });

  it("create mode: still renders the Data Source card and the Connect API Key control", () => {
    render(<StrategyForm mode="create" />);

    expect(screen.getByText("Data source")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect API Key" })).toBeEnabled();
  });

  it("create mode: the INSERT that creates the strategy carries the minted api_key_id", async () => {
    // Create mode has no strategies row at connect time, so the id can only
    // reach the database on the insert. The branch is unreachable in the app
    // today (the wizard superseded it) and is pinned anyway — a known-broken
    // branch left behind is how this class comes back.
    mockMintedKeyResponse();
    render(<StrategyForm mode="create" />);
    connectAKey();

    expect(
      await screen.findByText("Read-only API key verified and connected."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /create strategy/i }));
    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));

    // The persisted payload, not the fact that insert ran.
    expect(strategiesInsertArg).not.toBeNull();
    expect(strategiesInsertArg!.api_key_id).toBe(MINTED_KEY_ID);
    expect(apiKeysInsertArg).toBeNull();
  });

  it("edit mode with no key connected this session: the save payload leaves api_key_id alone", async () => {
    // Guards the other direction. A partial update that ALWAYS wrote
    // `api_key_id` would rewrite the link on every unrelated field edit — one
    // more writer for the column, and one more place the two can diverge.
    mockSave();
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));
    expect(strategiesUpdateCalls).toHaveLength(1);
    expect(strategiesUpdateCalls[0].payload).not.toHaveProperty("api_key_id");
  });
});

/**
 * 200-12 (D-09) — the edit form is not a rename writer.
 *
 * `strategies.name` is renamed in exactly one place: the name route
 * (`/api/strategies/[id]/name`), which carries the admin-review gate (D-17) for
 * a published or pending strategy. This form used to carry a second writer: a
 * `Strategy Name` picker whose pick rode the browser `.update(...)` straight to
 * PostgREST, behind no status gate. It replaced the 164.6.6.3.1 item 1 rules
 * (D-01 off-list option, D-02 send-name-only-when-changed), which existed
 * because the picker could rename; with no picker in edit mode they have no
 * subject.
 *
 * WHY these specs are shaped this way (Rule 9): the invariant is "an edit save
 * never carries a name", so it is asserted on the ABSENCE of the `name` key in
 * the persisted update payload, and on the absence of the control that could
 * set one. Create mode is the mirror: a new strategy must still be named.
 */
describe("StrategyForm — 200-12 D-09: edit mode is not a rename writer", () => {
  async function saveAndGetUpdatePayload() {
    mockSave();
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));
    expect(strategiesUpdateCalls).toHaveLength(1);
    return strategiesUpdateCalls[0].payload;
  }

  it("edit mode: renders no Strategy Name control", () => {
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);

    expect(screen.queryByLabelText("Strategy Name")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Strategy Name" })).not.toBeInTheDocument();
  });

  it("edit mode: a save after changing the description sends no name key", async () => {
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "a different description" },
    });

    const payload = await saveAndGetUpdatePayload();
    expect(payload.description).toBe("a different description");
    expect(payload).not.toHaveProperty("name");
  });

  it("edit mode: an untouched save sends no name key either", async () => {
    render(<StrategyForm mode="edit" strategy={EDIT_STRATEGY} />);

    const payload = await saveAndGetUpdatePayload();
    expect(payload).not.toHaveProperty("name");
  });

  it("create mode: still renders the Strategy Name picker", () => {
    render(<StrategyForm mode="create" />);

    expect(screen.getByLabelText("Strategy Name")).toBeInTheDocument();
  });

  it("create mode still sends name, defaulting to Alpha Centauri", async () => {
    render(<StrategyForm mode="create" />);
    // Create mode needs a data source; the CSV path needs no API key.
    fireEvent.click(screen.getByRole("button", { name: "Upload CSV" }));
    fireEvent.click(screen.getByRole("button", { name: /create strategy/i }));

    await waitFor(() => expect(routerPushMock).toHaveBeenCalledWith(expect.stringMatching(/^\/strategies/)));
    expect(strategiesInsertArg).not.toBeNull();
    expect(strategiesInsertArg!.name).toBe("Alpha Centauri");
  });
});
