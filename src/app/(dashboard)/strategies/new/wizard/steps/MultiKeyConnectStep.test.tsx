/** @vitest-environment jsdom */
/**
 * Phase 88 / ONB-01 — MultiKeyConnectStep behavior + State-A neutrality pin.
 *
 * The multi-key connect step wraps today's single-key ConnectKeyStep (State A)
 * and, once the user clicks the ghost "+ Add another key window" affordance,
 * reveals State B: an ordered KeyPanel list with per-key credentials, native
 * date windows, Move ↑/↓ (position-derived seq), remove-with-confirm, per-key
 * validate against composite/add-key, live keyWindowsSchema validation (inline
 * + step-level summary via buildEnvelope), and a Continue that persists members
 * wholesale via composite/set-members before advancing.
 *
 * The load-bearing assertion is A1: a user who never clicks the affordance
 * completes onboarding through a DOM- and behavior-identical path. The
 * neutrality snapshot proves the ONLY delta vs a bare ConnectKeyStep render is
 * the ghost affordance; the behavior pin proves the single-key form still POSTs
 * to create-with-key.
 *
 * String literals are byte-copied from the ConnectKeyStep source (the busy
 * label is ASCII "Validating...", superseding the UI-SPEC's typographic
 * ellipsis) or the UI-SPEC copy table.
 */
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MultiKeyConnectStep } from "./MultiKeyConnectStep";
import { ConnectKeyStep } from "./ConnectKeyStep";

const trackMock = vi.fn();
vi.mock("@/lib/for-quants-analytics", () => ({
  trackForQuantsEventClient: (...args: unknown[]) => trackMock(...args),
}));

const SESSION = "11111111-1111-4111-8111-111111111111";
const STRATEGY_ID = "22222222-2222-4222-8222-222222222222";
const API_KEY_ID = "33333333-3333-4333-8333-333333333333";

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Route fetch by URL so per-key validate (add-key), Continue (set-members) and
 * the single-key path (create-with-key) each resolve independently.
 */
function routeFetch() {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("composite/add-key")) {
        return jsonResponse(
          { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
          200,
        );
      }
      if (url.includes("composite/set-members")) {
        return jsonResponse({ ok: true, member_count: 2 }, 200);
      }
      if (url.includes("create-with-key")) {
        return jsonResponse(
          { strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
          200,
        );
      }
      return jsonResponse({}, 200);
    });
}

/** Strip the dynamic plumbing attributes useId/correlation-id generate so the
 *  neutrality compare is structural + textual, not id-sensitive. */
function stripDynamicAttrs(html: string): string {
  return html.replace(
    / (id|for|aria-labelledby|aria-describedby|aria-controls)="[^"]*"/g,
    "",
  );
}

beforeEach(() => {
  trackMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("[ONB-01] MultiKeyConnectStep — State-A neutrality pin (A1)", () => {
  it("renders State A byte-neutral to ConnectKeyStep except the ghost add affordance", () => {
    // Bare ConnectKeyStep.
    const bare = render(
      <ConnectKeyStep wizardSessionId={SESSION} onSuccess={vi.fn()} />,
    );
    const bareHtml = stripDynamicAttrs(
      bare.container.querySelector("section")!.outerHTML,
    );
    cleanup();

    // MultiKeyConnectStep State A (first mount, affordance never clicked).
    const multi = render(
      <MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />,
    );
    const ghost = screen.getByTestId("multi-add-key");
    expect(ghost).toHaveTextContent("+ Add another key window");
    // The ONLY additive element: remove it and the DOM must equal bare.
    ghost.remove();
    const multiHtml = stripDynamicAttrs(
      multi.container.querySelector("section")!.outerHTML,
    );
    expect(multiHtml).toBe(bareHtml);
  });

  it("single-key submit still POSTs to create-with-key when the affordance is never clicked (behavior identity)", async () => {
    const fetchSpy = routeFetch();
    const onSuccess = vi.fn();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByPlaceholderText("Paste the read-only key"), {
      target: { value: "AK_LIVE_xxx" },
    });
    fireEvent.change(screen.getByPlaceholderText("Paste the secret"), {
      target: { value: "SECRET_xxx" },
    });
    fireEvent.click(screen.getByTestId("wizard-connect-submit"));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const url = String(fetchSpy.mock.calls[0]![0]);
    expect(url).toContain("/api/strategies/create-with-key");
    expect(url).not.toContain("composite");
    expect(onSuccess).toHaveBeenCalledWith({
      strategyId: STRATEGY_ID,
      apiKeyId: API_KEY_ID,
      exchange: "binance",
    });
  });
});

describe("MultiKeyConnectStep — the CSV card", () => {
  // Phase 315: its link leads to a manager page, so in the drawer it threw an allocator out.
  it.each([
    [undefined, 1],
    [false, 0],
  ])("csvCard=%s shows it %i times, with one key and with two", (csvCard, times) => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} csvCard={csvCard} />);
    expect(screen.queryAllByTestId("wizard-csv-branch-link")).toHaveLength(times);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    expect(screen.queryAllByTestId("wizard-csv-branch-link")).toHaveLength(times);
  });
});

describe("[ONB-01] MultiKeyConnectStep — Add converts to State B", () => {
  it("reveals ordered KeyPanels, appends an empty Key 2, announces + focuses it", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    // Two panels, position-derived legends.
    expect(screen.getByTestId("key-panel-0")).toHaveTextContent("Key 1 / 2");
    expect(screen.getByTestId("key-panel-1")).toHaveTextContent("Key 2 / 2");

    // Window inputs + move/remove now present on Key 1.
    const panel0 = screen.getByTestId("key-panel-0");
    expect(within(panel0).getByTestId("key-0-window-start")).toBeInTheDocument();
    expect(within(panel0).getByTestId("key-0-move-down")).toBeInTheDocument();
    expect(within(panel0).getByTestId("key-0-remove")).toBeInTheDocument();

    // Non-blocking announcement + focus on the new panel's first control.
    // The State-A→State-B transition creates BOTH panels at once, so the
    // announcement reflects the two-key start (not "Key 2 added", which would
    // imply key 1 pre-existed).
    expect(screen.getByTestId("multi-key-announce")).toHaveTextContent(
      "Multi-key mode on — 2 keys added",
    );
    expect(screen.getByTestId("key-1-exchange-binance")).toHaveFocus();
  });
});

/**
 * MT5-03 / D-03 — the cross-file half of the OKX masking contract.
 *
 * This component carries NO MT5 card (its only `mt5` mentions are two
 * error-code strings), so MT5-03 does not touch it. Its passphrase input is
 * hardcoded OKX and, until now, nothing asserted that it renders masked at
 * all — an absence that would have let a future "unify the two venue arrays"
 * refactor silently import ConnectKeyStep's new `passphraseSecret` plumbing
 * with the wrong default and unmask a genuine API credential here, with the
 * whole test suite green.
 *
 * Written from scratch rather than marked satisfied-by-absence.
 */
describe("[MT5-03 / D-03] MultiKeyConnectStep — the OKX passphrase stays masked", () => {
  it("renders key 0's OKX passphrase as type=password, Show-toggleable", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel0 = screen.getByTestId("key-panel-0");
    // Key 0 defaults to binance (no passphrase) — select OKX to reveal the slot.
    fireEvent.click(within(panel0).getByTestId("key-0-exchange-okx"));

    const passphrase = within(panel0).getByTestId("key-0-passphrase");
    expect(passphrase).toHaveAttribute("type", "password");
    // The label is hardcoded OKX here — pinning it is what makes a venue-array
    // unification that relabels this slot visible rather than silent.
    expect(within(panel0).getByLabelText("OKX Passphrase")).toBe(passphrase);

    // Existing Show/Hide behaviour, unchanged.
    fireEvent.click(within(panel0).getByRole("button", { name: "Show" }));
    expect(within(panel0).getByTestId("key-0-passphrase")).toHaveAttribute(
      "type",
      "text",
    );
    fireEvent.click(within(panel0).getByRole("button", { name: "Hide" }));
    expect(within(panel0).getByTestId("key-0-passphrase")).toHaveAttribute(
      "type",
      "password",
    );
  });
});

describe("[UAT] MultiKeyConnectStep — add-another-key UX (F-4 / F-5)", () => {
  // F-4: entering a key in the State-A single-key form and THEN clicking
  // "+ Add another key window" must carry that draft into panel 1 — not erase
  // it (the reported bug: the first key vanished on the switch to multi-key).
  it("F-4: carries the in-progress single-key draft into panel 1 instead of erasing it", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);

    // Type a key into the State-A ConnectKeyStep form…
    fireEvent.change(screen.getByLabelText("API Key"), {
      target: { value: "GeSKFf5E" },
    });
    fireEvent.change(screen.getByLabelText("API Secret"), {
      target: { value: "zav1-secret" },
    });

    // …then switch to multi-key mode.
    fireEvent.click(screen.getByTestId("multi-add-key"));

    // Panel 1 (index 0) retains the typed credentials — NOT reset to blank.
    const panel0 = screen.getByTestId("key-panel-0");
    expect(within(panel0).getByTestId("key-0-api-key")).toHaveValue("GeSKFf5E");
    expect(within(panel0).getByTestId("key-0-api-secret")).toHaveValue(
      "zav1-secret",
    );
  });

  // F-5: the add-another-key affordance must sit BEFORE the primary
  // "Validate key and continue" CTA (you decide to go multi-key before
  // validating a single key). Falsifiable on DOM order.
  it("F-5: '+ Add another key window' precedes 'Validate key and continue' in the DOM", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    const add = screen.getByTestId("multi-add-key");
    const validate = screen.getByTestId("wizard-connect-submit");
    // add.compareDocumentPosition(validate) carries DOCUMENT_POSITION_FOLLOWING
    // iff `validate` comes AFTER `add`.
    expect(
      add.compareDocumentPosition(validate) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("[ONB-01] MultiKeyConnectStep — per-key validate", () => {
  function enterMultiAndFillKey2() {
    const fetchSpy = routeFetch();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return { fetchSpy, panel1 };
  }

  it("POSTs creds to composite/add-key and collapses to a verified summary on success", async () => {
    const { fetchSpy, panel1 } = enterMultiAndFillKey2();
    // F-11 / D-11 (plan 201-38): the editing input is an `<input type="date">`,
    // exempt from the day helper. Its value stays YYYY-MM-DD.
    expect(within(panel1).getByTestId("key-1-window-start")).toHaveValue("2024-01-01");
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    await waitFor(() =>
      expect(screen.getByTestId("key-1-summary")).toBeInTheDocument(),
    );
    const addCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/add-key"),
    )!;
    const body = JSON.parse((addCall[1] as RequestInit).body as string);
    expect(body.api_key).toBe("AK_LIVE_key2");
    expect(body.api_secret).toBe("SECRET_key2");
    expect(body.exchange).toBe("binance");
    expect(body.wizard_session_id).toBe(SESSION);
    // 170.1.2 WR-04: no nickname typed → the venue DISPLAY name, never the code.
    expect(body.label).toBe("Binance key");

    const summary = screen.getByTestId("key-1-summary");
    expect(summary).toHaveTextContent("Binance key");
    expect(summary).toHaveTextContent("Binance");
    // F-11 / D-11 / R3-01 item 5 / plan 201-38: the collapsed summary prints its
    // window through `formatDay`; an open window reads "live" (T-201-54), which
    // stays OUTSIDE the helper call because formatDay(null) is an em dash.
    expect(summary).toHaveTextContent("Jan 1, 2024 – live");
    expect(summary.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    const pill = within(summary).getByTestId("trust-tier-label");
    expect(pill).toHaveAttribute("data-trust-tier", "api_verified");
  });

  it("renders the WizardErrorEnvelope inline and keeps the panel open on failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "KEY_HAS_TRADING_PERMS" }, 400),
    );
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(screen.getByTestId("key-panel-1")).findByTestId(
      "error-envelope",
    );
    expect(envelope).toHaveAttribute("data-error-code", "KEY_HAS_TRADING_PERMS");
    // Panel stays open (creds inputs still present, no collapse to summary).
    expect(
      within(screen.getByTestId("key-panel-1")).getByTestId("key-1-api-key"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("key-1-summary")).toBeNull();
  });
});

// 164.6.6.3 plan 06 (D-09, D-10) — the multi-key step's roster gate for the
// unlisted-broker-server verdict. `composite/add-key` answers a wizard code it got from
// `classifyKeyValidationError`, which names no literal in the route, so the roster-render
// sweep (population = roster + route literals + alias rows) cannot see this row go
// missing: it would shrink the population instead of reddening a case. This case is the
// gate. Without the roster row the step renders `UNKNOWN`, whose copy names no cause.
describe("[164.6.6.3 / D-10] MultiKeyConnectStep — an unlisted broker server is named, not UNKNOWN", () => {
  it("renders KEY_MT5_SERVER_UNKNOWN, not UNKNOWN", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "KEY_MT5_SERVER_UNKNOWN" }, 424),
    );
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(screen.getByTestId("key-panel-1")).findByTestId(
      "error-envelope",
    );
    expect(envelope).toHaveAttribute("data-error-code", "KEY_MT5_SERVER_UNKNOWN");
    expect(envelope.textContent).toContain(
      "Our MetaTrader terminals do not recognise this broker server yet.",
    );
  });
});

// 164.6.6.3.2 (D-01, D-02) — the multi-key step's roster gate for the two new MT5 key
// codes. `composite/add-key` answers a wizard code it got from the classifier and names no
// literal in the route, so the roster-render sweep cannot see a missing roster row: it
// would shrink the population instead of reddening a case (the same reasoning as the
// D-10 block above). These cases are the gate. Without the roster row the step renders
// `UNKNOWN`, whose copy names no cause. Expected copy is typed here, not read from the table.
describe("[164.6.6.3.2 D-01/D-02] MultiKeyConnectStep — the two new MT5 key codes are named, not UNKNOWN", () => {
  async function failSecondKeyWith(code: string, status: number) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ code }, status));
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));
    return within(screen.getByTestId("key-panel-1")).findByTestId("error-envelope");
  }

  it("[164.6.6.3.2 D-01] renders KEY_MT5_VALIDATION_UNCONFIGURED, not UNKNOWN, with no Retry", async () => {
    const envelope = await failSecondKeyWith("KEY_MT5_VALIDATION_UNCONFIGURED", 500);
    expect(envelope).toHaveAttribute("data-error-code", "KEY_MT5_VALIDATION_UNCONFIGURED");
    expect(envelope).not.toHaveAttribute("data-error-code", "UNKNOWN");
    expect(envelope.textContent).toContain("Our MetaTrader connection is not set up yet.");
    // A fault that repeats until an operator acts must not offer a control that cannot work.
    expect(
      within(envelope).queryByRole("button", { name: "Retry" }),
      "a Retry control was offered for a fault that stays wrong until we fix our setup",
    ).toBeNull();
  });

  it("[164.6.6.3.2 D-02] renders KEY_MT5_TERMINAL_BUSY, not UNKNOWN, WITH a Retry", async () => {
    const envelope = await failSecondKeyWith("KEY_MT5_TERMINAL_BUSY", 424);
    expect(envelope).toHaveAttribute("data-error-code", "KEY_MT5_TERMINAL_BUSY");
    expect(envelope).not.toHaveAttribute("data-error-code", "UNKNOWN");
    expect(envelope.textContent).toContain("Our MetaTrader terminal is briefly busy.");
    // A busy terminal frees in seconds, so Retry is real advice here.
    expect(within(envelope).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  // Phase 265 (founder ruling 2026-12-06, "New retryable message"): a session on another
  // broker server, or none, answers wire `MT5_SERVER_MISMATCH`, which the connect step must
  // render as its own card. Before it answered `NETWORK_UNAVAILABLE` and the step told the
  // user a network blip had happened. Recoverable on purpose (the aliasing case is
  // unmeasured), so Retry is offered. Expected copy is typed here, not read from the table.
  it("[265] renders KEY_MT5_SERVER_MISMATCH, not UNKNOWN, WITH a Retry, and never calls it a network fault", async () => {
    const envelope = await failSecondKeyWith("KEY_MT5_SERVER_MISMATCH", 424);
    expect(envelope).toHaveAttribute("data-error-code", "KEY_MT5_SERVER_MISMATCH");
    expect(envelope).not.toHaveAttribute("data-error-code", "UNKNOWN");
    expect(envelope.textContent).toContain(
      "Your broker reported a different server than the one you entered.",
    );
    expect(envelope.textContent?.toLowerCase()).not.toContain("network");
    expect(within(envelope).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("[218] renders KEY_MT5_TERMINAL_NOT_READY, not UNKNOWN, WITH a Retry, and never says busy", async () => {
    const envelope = await failSecondKeyWith("KEY_MT5_TERMINAL_NOT_READY", 424);
    expect(envelope).toHaveAttribute("data-error-code", "KEY_MT5_TERMINAL_NOT_READY");
    expect(envelope).not.toHaveAttribute("data-error-code", "UNKNOWN");
    expect(envelope.textContent).toContain(
      "Our MetaTrader terminal could not be made ready for this check.",
    );
    // The owed gate holds nothing else, so "busy" would be false; and the Python scrub pages
    // per cause with no Next-side capture, so no alert claim is substantiated.
    expect(envelope.textContent?.toLowerCase()).not.toContain("busy");
    expect(envelope.textContent).not.toContain("been alerted");
    // A scrub retries on the next check, so Retry is real advice here.
    expect(within(envelope).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("[ONB-01] MultiKeyConnectStep — reorder (Move ↑/↓, position-derived seq)", () => {
  it("swaps positions and renumbers legends; ends disable move-up/move-down", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    // Distinguish the panels: type a nickname into Key 1.
    fireEvent.change(within(screen.getByTestId("key-panel-0")).getByLabelText(
      "Key nickname (optional)",
    ), { target: { value: "FIRST" } });

    // First panel's move-up is disabled; last panel's move-down is disabled.
    expect(within(screen.getByTestId("key-panel-0")).getByTestId("key-0-move-up")).toBeDisabled();
    expect(within(screen.getByTestId("key-panel-1")).getByTestId("key-1-move-down")).toBeDisabled();

    // Move Key 1 down → it becomes panel index 1 (legend "Key 2 / 2").
    fireEvent.click(within(screen.getByTestId("key-panel-0")).getByTestId("key-0-move-down"));

    // The nickname FIRST now lives in panel index 1.
    expect(
      (within(screen.getByTestId("key-panel-1")).getByLabelText(
        "Key nickname (optional)",
      ) as HTMLInputElement).value,
    ).toBe("FIRST");
    expect(screen.getByTestId("key-panel-0")).toHaveTextContent("Key 1 / 2");
    expect(screen.getByTestId("key-panel-1")).toHaveTextContent("Key 2 / 2");
  });
});

describe("[ONB-01] MultiKeyConnectStep — remove", () => {
  it("removes an empty panel immediately", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(2);

    fireEvent.click(within(screen.getByTestId("key-panel-1")).getByTestId("key-1-remove"));
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(1);
  });

  it("shows the confirm copy before clearing a panel with entered creds", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });

    fireEvent.click(within(panel1).getByTestId("key-1-remove"));
    // Not removed yet — confirm prompt appears.
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(2);
    expect(screen.getByText(
      "Remove Key 2? The credentials you entered for it will be cleared.",
    )).toBeInTheDocument();

    fireEvent.click(within(screen.getByTestId("key-panel-1")).getByTestId("key-1-remove-confirm"));
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(1);
  });
});

/**
 * ── WR-09 (163-REVIEW) — removal must key on IDENTITY, not on a position ────
 *
 * `doRemove` resolved the clicked panel from `panelsRef.current[idx]` and then
 * discarded it, removing by POSITION: `prev.filter((_, i) => i !== idx)`. The
 * two halves read different snapshots. `panelsRef` is synced in a post-commit
 * effect, so inside one batched tick it still holds the state the user's DOM
 * was rendered from, while the `setPanels` updater's `prev` already carries an
 * earlier update from the same tick. An index that was correct against the
 * rendered list is therefore applied to a SHIFTED list.
 *
 * TWO FAILURES FALL OUT OF THAT, both silent:
 *
 *   1. In range but shifted → THE WRONG PANEL IS DELETED. This is the one
 *      pinned below, because it is the one that destroys a user's work: the
 *      credentials cleared belong to a key they did not ask to remove.
 *   2. Out of range → the `if (!p) return` guard swallowed the click entirely.
 *      No announcement, no removal, no error; the confirm dialog stayed open
 *      and clicking again did the same nothing. Note the review's suggested
 *      minimal fix — drop the guard, keep the positional filter — would have
 *      made this WORSE, announcing "Key N removed" while removing nothing.
 *      Only identity resolution actually closes it, and when identity cannot
 *      be resolved the code now throws rather than shrugging.
 *
 * A credential-entry surface is the wrong place to be silently wrong, which is
 * the class this whole phase exists to close.
 *
 * ⚠️ THE TWO CLICKS SHARE ONE `act()` DELIBERATELY, and native `.click()` is
 * used instead of `fireEvent` for the same reason: `fireEvent` flushes after
 * every call, which commits the effect that re-syncs `panelsRef` and hides the
 * divergence. One act, two handlers, one commit is what a fast double
 * interaction actually produces in a browser.
 *
 * ⭐ RED DEMONSTRATION (performed 2026-08-26, before the fix). Verbatim:
 *
 *     × WR-09: a batched second removal deletes the panel the user clicked
 *       → AssertionError: the wizard must delete the keys the user clicked,
 *         not their neighbours: expected 'SECOND' to be 'THIRD'
 *
 * Read that survivor carefully — it is worse than "a no-op". The user clicked
 * Remove on FIRST and on SECOND. The wizard deleted FIRST and THIRD, and left
 * SECOND standing. The key it destroyed was the one the user never touched,
 * and nothing anywhere said so.
 */
describe("[163-REVIEW / WR-09] MultiKeyConnectStep — removal keys on identity", () => {
  it("WR-09: a batched second removal deletes the panel the user clicked", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    fireEvent.click(screen.getByTestId("multi-add-key"));
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(3);

    // Nicknames make the panels distinguishable. They are deliberately NOT
    // credentials: `hasEnteredCreds` ignores the nickname, so each Remove takes
    // the immediate path and no confirm dialog interposes.
    const NAMES = ["FIRST", "SECOND", "THIRD"];
    NAMES.forEach((value, i) => {
      fireEvent.change(
        within(screen.getByTestId(`key-panel-${i}`)).getByLabelText(
          "Key nickname (optional)",
        ),
        { target: { value } },
      );
    });

    const removeFirst = within(screen.getByTestId("key-panel-0")).getByTestId(
      "key-0-remove",
    );
    const removeSecond = within(screen.getByTestId("key-panel-1")).getByTestId(
      "key-1-remove",
    );

    // Both handlers run against the SAME committed render — the one the user is
    // looking at, in which index 1 is unambiguously the key named SECOND.
    act(() => {
      removeFirst.click();
      removeSecond.click();
    });

    const survivors = screen.getAllByTestId(/^key-panel-/);
    expect(survivors).toHaveLength(1);
    expect(
      (within(survivors[0]).getByLabelText(
        "Key nickname (optional)",
      ) as HTMLInputElement).value,
      "the wizard must delete the keys the user clicked, not their neighbours",
    ).toBe("THIRD");
  });

  it("WR-09 CONTROL: an ordinary one-at-a-time removal is unchanged", () => {
    // Without this, a 'fix' that removed by identity but broke the normal path
    // would still pass the case above. This is the flow every user takes.
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    fireEvent.click(screen.getByTestId("multi-add-key"));

    ["FIRST", "SECOND", "THIRD"].forEach((value, i) => {
      fireEvent.change(
        within(screen.getByTestId(`key-panel-${i}`)).getByLabelText(
          "Key nickname (optional)",
        ),
        { target: { value } },
      );
    });

    fireEvent.click(
      within(screen.getByTestId("key-panel-1")).getByTestId("key-1-remove"),
    );

    const survivors = screen.getAllByTestId(/^key-panel-/);
    expect(survivors).toHaveLength(2);
    expect(
      survivors.map(
        (panel) =>
          (within(panel).getByLabelText(
            "Key nickname (optional)",
          ) as HTMLInputElement).value,
      ),
    ).toEqual(["FIRST", "THIRD"]);
  });
});

describe("[ONB-01] MultiKeyConnectStep — loud dual-surface validation", () => {
  async function validatePanel(panelIdx: number, start: string, end: string) {
    const panel = screen.getByTestId(`key-panel-${panelIdx}`);
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-api-key`), {
      target: { value: `AK_${panelIdx}` },
    });
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-api-secret`), {
      target: { value: `SECRET_${panelIdx}` },
    });
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-window-start`), {
      target: { value: start },
    });
    if (end) {
      fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-window-end`), {
        target: { value: end },
      });
    }
    fireEvent.click(within(panel).getByTestId(`key-${panelIdx}-validate`));
    await waitFor(() =>
      expect(screen.getByTestId(`key-${panelIdx}-summary`)).toBeInTheDocument(),
    );
  }

  it("surfaces overlapping windows inline on BOTH panels + a role=alert summary; Continue disabled", async () => {
    routeFetch();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    await validatePanel(0, "2024-01-01", "2024-06-01");
    await validatePanel(1, "2024-03-01", "2024-09-01"); // overlaps panel 0

    // Inline note on BOTH panels.
    expect(screen.getByTestId("key-0-window-error")).toHaveTextContent(/overlapping/i);
    expect(screen.getByTestId("key-1-window-error")).toHaveTextContent(/overlapping/i);

    // Step-level summary (role=alert) with the interpolated title.
    const summary = screen.getByTestId("multi-key-validation-summary");
    expect(within(summary).getByText("Fix 1 issue before continuing")).toBeInTheDocument();
    expect(summary.querySelector('[role="alert"]')).not.toBeNull();

    const cont = screen.getByTestId("multi-continue");
    expect(cont).toBeDisabled();
    expect(cont).toHaveAttribute("aria-describedby", "multi-key-validation-summary");
  });

  it("Continue persists members via set-members then advances when all keys validate cleanly", async () => {
    const fetchSpy = routeFetch();
    const onSuccess = vi.fn();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={onSuccess} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    // Adjacent handoff (a.end === b.start) does NOT overlap.
    await validatePanel(0, "2024-01-01", "2024-06-01");
    await validatePanel(1, "2024-06-01", "2024-09-01");

    const cont = screen.getByTestId("multi-continue");
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const setCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/set-members"),
    )!;
    const body = JSON.parse((setCall[1] as RequestInit).body as string);
    expect(body.strategy_id).toBe(STRATEGY_ID);
    expect(Array.isArray(body.keys)).toBe(true);
    expect(body.keys).toHaveLength(2);
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ strategyId: STRATEGY_ID }),
    );
  });
});

describe("[88-review] MultiKeyConnectStep — Continue server-reject envelope (regression from 6b8237d4)", () => {
  // add-key succeeds so both panels validate; set-members rejects the windows
  // the client already passed (reachable via browser-vs-server clock skew). The
  // rejected code MULTI_KEY_WINDOWS_INVALID is a SUMMARY-ONLY table entry
  // (empty cause/fix, recoverable:false), so a bare buildEnvelope on the
  // Continue path produced a dead box: title only, no cause, no Retry. Pre-fix
  // (before the spread+override) this test fails on both the cause and Retry
  // assertions. Before 6b8237d4 the server returned INVALID_KEY_WINDOWS →
  // UNKNOWN → populated + recoverable, so this is a true regression guard.
  function fetchWithSetMembersReject() {
    return vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) {
          return jsonResponse({ code: "MULTI_KEY_WINDOWS_INVALID" }, 400);
        }
        return jsonResponse({}, 200);
      });
  }

  async function validatePanel(panelIdx: number, start: string, end: string) {
    const panel = screen.getByTestId(`key-panel-${panelIdx}`);
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-api-key`), {
      target: { value: `AK_${panelIdx}` },
    });
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-api-secret`), {
      target: { value: `SECRET_${panelIdx}` },
    });
    fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-window-start`), {
      target: { value: start },
    });
    if (end) {
      fireEvent.change(within(panel).getByTestId(`key-${panelIdx}-window-end`), {
        target: { value: end },
      });
    }
    fireEvent.click(within(panel).getByTestId(`key-${panelIdx}-validate`));
    await waitFor(() =>
      expect(screen.getByTestId(`key-${panelIdx}-summary`)).toBeInTheDocument(),
    );
  }

  it("renders a POPULATED, recoverable envelope (non-empty cause + Retry) when set-members rejects windows client validation passed — not a dead summary-only box", async () => {
    fetchWithSetMembersReject();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    // Adjacent handoff (a.end === b.start) does NOT overlap → client validation
    // passes, so there is no inline/summary highlight to fall back on.
    await validatePanel(0, "2024-01-01", "2024-06-01");
    await validatePanel(1, "2024-06-01", "2024-09-01");

    // Precondition for the dead-box bug: client validation passed, so the
    // step-level summary envelope is absent (nothing to "highlight").
    expect(screen.queryByTestId("multi-key-validation-summary")).toBeNull();

    const cont = screen.getByTestId("multi-continue");
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);

    const envelope = await screen.findByTestId("error-envelope");
    expect(envelope).toHaveAttribute(
      "data-error-code",
      "MULTI_KEY_WINDOWS_INVALID",
    );
    // Non-empty cause (pre-fix: empty — summary-only table entry).
    expect(envelope).toHaveTextContent(/server rejected them/i);
    // Recoverable → the Retry affordance renders (pre-fix: recoverable=false).
    expect(
      within(envelope).getByRole("button", { name: "Retry" }),
    ).toBeInTheDocument();
  });
});

describe("[ONB-01] MultiKeyConnectStep — credential posture (T-88-18/19)", () => {
  it("never persists credential material to localStorage and never logs secrets", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    routeFetch();
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    const SECRET = "SUPER_SECRET_ZZZ_do_not_leak";
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: SECRET },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));
    await waitFor(() =>
      expect(screen.getByTestId("key-1-summary")).toBeInTheDocument(),
    );

    // No localStorage value carries the secret. (The jsdom setup stubs
    // localStorage as a plain object; a component that called setItem would
    // throw here — the component provably never persists secrets client-side.)
    const stored = JSON.stringify(globalThis.localStorage ?? {});
    expect(stored).not.toContain(SECRET);
    // No console call echoes the secret.
    const allLogs = [...errSpy.mock.calls, ...logSpy.mock.calls]
      .flat()
      .map((a) => String(a))
      .join(" ");
    expect(allLogs).not.toContain(SECRET);
    errSpy.mockRestore();
    logSpy.mockRestore();
  });
});

describe("[WIZ-02] MultiKeyConnectStep — State B rehydration (back-nav)", () => {
  const AK1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const AK2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  // Two members that pass keyWindowsSchema (monotone seq, adjacent handoff, the
  // open-ended/live window LAST): member 1 is bounded binance, member 2 is a
  // live-window deribit key (window_end null). The GET NEVER returns secrets —
  // WIZ-01 is secretless by construction — so nothing here plants credentials.
  const MEMBERS = [
    {
      seq: 1,
      api_key_id: AK1,
      exchange: "binance",
      nickname: "First key",
      window_start: "2025-08-03",
      window_end: "2025-09-27",
      verified: true,
    },
    {
      seq: 2,
      api_key_id: AK2,
      exchange: "deribit",
      nickname: null,
      window_start: "2025-09-27",
      window_end: null,
      verified: true,
    },
  ];

  /** Route the WIZ-01 members GET + set-members; add-key is deliberately routed
   *  so a spurious re-validation would be observable (and asserted absent). */
  function routeRehydrateFetch(members: unknown[]) {
    return vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/members")) {
          return jsonResponse({ ok: true, members }, 200);
        }
        if (url.includes("composite/set-members")) {
          return jsonResponse({ ok: true, member_count: members.length }, 200);
        }
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        return jsonResponse({}, 200);
      });
  }

  it("rehydrates State B with verified panels on mount — no blank form, no re-validation", async () => {
    const fetchSpy = routeRehydrateFetch(MEMBERS);
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    // State B renders (the ordered KeyPanel list), the single-key ConnectKeyStep
    // form is gone — back-nav does NOT show a blank single-key form.
    await waitFor(() =>
      expect(screen.getByTestId("multi-key-list")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("wizard-connect-submit")).toBeNull();

    // The GET was fetched with the draft's strategy_id.
    expect(
      fetchSpy.mock.calls.some((c) =>
        String(c[0]).includes(`composite/members?strategy_id=${STRATEGY_ID}`),
      ),
    ).toBe(true);

    // Two panels, both collapsed to their verified summary (status "validated").
    expect(screen.getByTestId("key-0-summary")).toHaveTextContent("Binance");
    // F-11 / plan 201-38: a closed window reads `<start> – <end>` in the
    // helper's form, with no ISO day.
    expect(screen.getByTestId("key-0-summary")).toHaveTextContent(
      "Aug 3, 2025 – Sep 27, 2025",
    );
    expect(screen.getByTestId("key-0-summary").textContent).not.toMatch(
      /\d{4}-\d{2}-\d{2}/,
    );
    expect(screen.getByTestId("key-1-summary")).toHaveTextContent("Deribit");
    // The live-window member shows "live" (window_end null → stillLive).
    expect(screen.getByTestId("key-1-summary")).toHaveTextContent("Sep 27, 2025 – live");
    expect(screen.getByTestId("key-1-summary").textContent).not.toMatch(
      /\d{4}-\d{2}-\d{2}/,
    );
    // Verified pill on each panel.
    expect(
      within(screen.getByTestId("key-0-summary")).getByTestId("trust-tier-label"),
    ).toHaveAttribute("data-trust-tier", "api_verified");

    // NEGATIVE SPACE: rehydration must NOT re-validate — no add-key POST fires.
    expect(
      fetchSpy.mock.calls.some((c) => String(c[0]).includes("composite/add-key")),
    ).toBe(false);
  });

  it("enables Continue with empty secrets and resubmits secretlessly via set-members (api_key_id only)", async () => {
    const fetchSpy = routeRehydrateFetch(MEMBERS);
    const onSuccess = vi.fn();
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={onSuccess}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const cont = await screen.findByTestId("multi-continue");
    // Continue is enabled for the rehydrated keys with NO secret re-entry.
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const setCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/set-members"),
    )!;
    const rawBody = (setCall[1] as RequestInit).body as string;
    const body = JSON.parse(rawBody);

    // Body carries the draft's strategy_id + both api_key_ids with pinned windows.
    expect(body.strategy_id).toBe(STRATEGY_ID);
    expect(body.keys).toEqual([
      {
        api_key_id: AK1,
        window_start: "2025-08-03",
        window_end: "2025-09-27",
        seq: 1,
      },
      {
        api_key_id: AK2,
        window_start: "2025-09-27",
        window_end: null,
        seq: 2,
      },
    ]);

    // SECRETLESS BY CONSTRUCTION: the payload carries NO plaintext credential
    // fields (camelCase apiKey/apiSecret/passphrase never appear).
    expect(rawBody).not.toContain("apiKey");
    expect(rawBody).not.toContain("apiSecret");
    expect(rawBody).not.toContain("passphrase");

    // And no add-key re-validation happened on the whole rehydrate→Continue flow.
    expect(
      fetchSpy.mock.calls.some((c) => String(c[0]).includes("composite/add-key")),
    ).toBe(false);
  });

  // The race behind the WIZ-02 shard flake (CI, 2026-10-05). `panelsRef` used
  // to be synced in a passive effect, so a Continue click landing between the
  // rehydration commit and that effect read the empty pre-rehydration panels:
  // set-members was posted `keys: []` and `current[0].apiKeyId` threw. The
  // observer clicks in exactly that gap — synchronously, on the commit that
  // first renders the button — so the ordering is forced, not left to load.
  it("a Continue click on the very commit that renders it submits the rehydrated panels", async () => {
    const fetchSpy = routeRehydrateFetch(MEMBERS);
    const onSuccess = vi.fn();
    let clicked = false;
    const observer = new MutationObserver(() => {
      const el = document.querySelector('[data-testid="multi-continue"]');
      if (el && !clicked) {
        clicked = true;
        fireEvent.click(el);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      render(
        <MultiKeyConnectStep
          wizardSessionId={SESSION}
          onSuccess={onSuccess}
          draftStrategyId={STRATEGY_ID}
        />,
      );
      await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    } finally {
      observer.disconnect();
    }
    expect(clicked).toBe(true);
    const setCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/set-members"),
    )!;
    const body = JSON.parse((setCall[1] as RequestInit).body as string);
    expect(body.keys.map((k: { api_key_id: string }) => k.api_key_id)).toEqual([AK1, AK2]);
  });

  it("stays on single-key State A when the draft has no composite members", async () => {
    const fetchSpy = routeRehydrateFetch([]);
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    // The GET fires but returns []; the step stays byte-neutral State A: the
    // single-key ConnectKeyStep form + the ghost affordance, no State B list.
    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some((c) =>
          String(c[0]).includes("composite/members"),
        ),
      ).toBe(true),
    );
    expect(screen.getByTestId("wizard-connect-submit")).toBeInTheDocument();
    expect(screen.getByTestId("multi-add-key")).toHaveTextContent(
      "+ Add another key window",
    );
    expect(screen.queryByTestId("multi-key-list")).toBeNull();
  });

  it("never fetches composite/members without a draftStrategyId", async () => {
    const fetchSpy = routeRehydrateFetch(MEMBERS);
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);

    // State A single-key form renders and no rehydration fetch is ever issued.
    expect(screen.getByTestId("wizard-connect-submit")).toBeInTheDocument();
    await waitFor(() => Promise.resolve());
    expect(
      fetchSpy.mock.calls.some((c) => String(c[0]).includes("composite/members")),
    ).toBe(false);
  });
});

describe("[94.1 F3/F4] MultiKeyConnectStep — rehydration status + draft protection", () => {
  const AK1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const MEMBERS = [
    {
      seq: 1,
      api_key_id: AK1,
      exchange: "binance",
      nickname: "First key",
      window_start: "2025-01-01",
      window_end: "2025-06-01",
    },
  ];

  /** A hand-controlled promise so a test can hold the members GET pending
   *  (loading window) and resolve/reject it on demand. */
  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  // F3 — Root cause: the rehydration mount effect only console.error'd on a
  // failed/pending GET, leaving the blank single-key State-A form. A user with
  // stored composite keys returning to a blank form (no spinner, no error) could
  // not tell a rehydration was even attempted — "keys lost". The fix tracks a
  // rehydration status and renders a loading indicator + a retryable error.
  it("F3: shows a loading indicator while the members GET is in flight (not a bare blank form)", async () => {
    const d = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("composite/members")) return d.promise;
      return jsonResponse({}, 200);
    });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    // A loading indication is present while the GET is pending (RED pre-fix: no
    // such element existed — only the blank form).
    expect(await screen.findByTestId("rehydrate-loading")).toBeInTheDocument();

    // Resolve empty to settle the effect (avoids act warnings on teardown).
    d.resolve(jsonResponse({ ok: true, members: [] }, 200));
    await waitFor(() =>
      expect(screen.queryByTestId("rehydrate-loading")).toBeNull(),
    );
  });

  it("F3: surfaces a retryable error envelope (not the blank single-key form) when the members GET fails, and Retry refetches", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/members")) {
          return jsonResponse({}, 500);
        }
        return jsonResponse({}, 200);
      });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const err = await screen.findByTestId("rehydrate-error");
    // Distinguishable, actionable error — not a silent blank fallback. The
    // neutral WIZARD_KEYS_LOAD_FAILED code (RT-3) is used, and (RT-2) the error
    // renders as a banner ABOVE the still-usable form (not form-replacing), so
    // the single-key submit CTA remains present rather than being unmounted.
    expect(within(err).getByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "WIZARD_KEYS_LOAD_FAILED",
    );
    expect(screen.getByTestId("wizard-connect-submit")).toBeInTheDocument();

    // Retry re-issues the members GET (recoverable envelope → Retry control).
    const membersCallsBefore = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes("composite/members"),
    ).length;
    fireEvent.click(within(err).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      const membersCallsAfter = fetchSpy.mock.calls.filter((c) =>
        String(c[0]).includes("composite/members"),
      ).length;
      expect(membersCallsAfter).toBeGreaterThan(membersCallsBefore);
    });
  });

  it("[DOMAINONE D-02] the members-load envelope's contact pointer carries the draft id", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("composite/members")) {
        return jsonResponse({}, 500);
      }
      return jsonResponse({}, 200);
    });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const err = await screen.findByTestId("rehydrate-error");
    // The pointer must have rendered, or the draft assertion below is vacuous.
    const link = within(err).getByRole("link", { name: /contact form/ });
    const href = link.getAttribute("href") ?? "";
    expect(href).toMatch(/^\/contact\?topic=support&ref=/);
    expect(href).toContain(`&draft=${STRATEGY_ID}`);
    expect(link).toHaveAttribute("target", "_blank");
  });

  // F4 — Root cause: the clobber guard only checked `panelsRef.current.length`,
  // but single-key typing lands in `singleDraftRef.current`, never in `panels`.
  // A slow GET resolving mid-typing then flipped mode→multi + replaced panels,
  // blowing the in-progress single-key entry away. The fix extends the guard to
  // also bail when the single-key draft is dirty.
  it("F4: does NOT clobber an in-progress single-key draft when a slow rehydrate resolves with stored members", async () => {
    const d = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("composite/members")) return d.promise;
      return jsonResponse({}, 200);
    });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    // The single-key form stays usable during the loading window (the F3 banner
    // is additive, not a form-replacing skeleton) — the user types a key.
    fireEvent.change(await screen.findByLabelText("API Key"), {
      target: { value: "IN_PROGRESS_KEY" },
    });
    fireEvent.change(screen.getByLabelText("API Secret"), {
      target: { value: "IN_PROGRESS_SECRET" },
    });

    // Only NOW does the slow GET resolve with stored composite members.
    d.resolve(jsonResponse({ ok: true, members: MEMBERS }, 200));

    // The guard bails: mode stays single (no State-B list) and the typed draft
    // survives verbatim (RED pre-fix: mode flips to multi, the draft is gone).
    await waitFor(() =>
      expect(screen.queryByTestId("rehydrate-loading")).toBeNull(),
    );
    expect(screen.queryByTestId("multi-key-list")).toBeNull();
    expect(screen.getByLabelText("API Key")).toHaveValue("IN_PROGRESS_KEY");
    expect(screen.getByLabelText("API Secret")).toHaveValue(
      "IN_PROGRESS_SECRET",
    );
  });

  // RT-2 — Root cause: the F3 error branch was a form-REPLACING early return. A
  // user who typed single-key credentials during the loading window then hit a
  // transient GET failure had ConnectKeyStep unmounted (its useState creds
  // destroyed — the exact clobber F4 exists to prevent, on the error path). The
  // fix renders the error as a banner ABOVE the still-mounted form.
  it("RT-2: a failed rehydrate keeps the in-progress single-key credentials mounted and never strands the user on a blank form", async () => {
    const d = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("composite/members")) return d.promise;
      return jsonResponse({}, 200);
    });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    // Type credentials during the loading window…
    fireEvent.change(await screen.findByLabelText("API Key"), {
      target: { value: "TYPED_KEY" },
    });
    fireEvent.change(screen.getByLabelText("API Secret"), {
      target: { value: "TYPED_SECRET" },
    });

    // …then the GET fails transiently.
    d.resolve(jsonResponse({}, 500));

    // The error banner appears, but the form is STILL mounted with the typed
    // credentials intact (RED pre-fix: the form-replacing return unmounts the
    // ConnectKeyStep, destroying both values and the submit CTA).
    await screen.findByTestId("rehydrate-error");
    expect(screen.getByLabelText("API Key")).toHaveValue("TYPED_KEY");
    expect(screen.getByLabelText("API Secret")).toHaveValue("TYPED_SECRET");
    // Not stranded: the primary submit CTA is present alongside the Retry.
    expect(screen.getByTestId("wizard-connect-submit")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("rehydrate-error")).getByRole("button", {
        name: "Retry",
      }),
    ).toBeInTheDocument();
  });

  // RT-3 — Root cause: the rehydration GET fires for ANY api draft, and on a
  // transient failure it hard-blocked behind COMPOSITE_MEMBERSHIP_UNKNOWN whose
  // copy asserts "multi-key composite" — wrong for a resumed SINGLE-KEY draft
  // (membership definitionally empty). The fix uses neutral WIZARD_KEYS_LOAD_FAILED
  // copy and keeps the single-key form usable.
  it("RT-3: a failed rehydration surfaces neutral copy (no 'composite' assertion) and leaves the single-key form usable", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("composite/members")) return jsonResponse({}, 500);
      return jsonResponse({}, 200);
    });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const err = await screen.findByTestId("rehydrate-error");
    expect(within(err).getByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "WIZARD_KEYS_LOAD_FAILED",
    );
    // The copy must NOT assert composite/multi-key to a (possibly single-key) user.
    expect(err.textContent ?? "").not.toMatch(/composite/i);
    // Not hard-blocked: the single-key form remains available.
    expect(screen.getByTestId("wizard-connect-submit")).toBeInTheDocument();
  });
});

describe("[SFOX-08] MultiKeyConnectStep — flag-gated sFOX panel (token-only)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("flag OFF (default): a State-B panel offers exactly the four exchange cards, no sfox", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel0 = screen.getByTestId("key-panel-0");
    expect(within(panel0).getByTestId("key-0-exchange-binance")).toBeInTheDocument();
    expect(within(panel0).getByTestId("key-0-exchange-deribit")).toBeInTheDocument();
    expect(within(panel0).queryByTestId("key-0-exchange-sfox")).toBeNull();
  });

  it("flag ON: a sfox panel is token-only and validates via add-key with api_secret \"\"", async () => {
    vi.stubEnv("NEXT_PUBLIC_SFOX_ENABLED", "true");
    vi.resetModules();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        return jsonResponse({}, 200);
      });
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    render(<Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    const panel0 = screen.getByTestId("key-panel-0");
    // Select sfox — the secret input disappears (token-only).
    fireEvent.click(within(panel0).getByTestId("key-0-exchange-sfox"));
    expect(within(panel0).getByTestId("key-0-api-key")).toBeInTheDocument();
    expect(within(panel0).queryByTestId("key-0-api-secret")).toBeNull();

    // Token + window alone enable validate (no secret required).
    fireEvent.change(within(panel0).getByTestId("key-0-api-key"), {
      target: { value: "SFOX_TOKEN_xxx" },
    });
    fireEvent.change(within(panel0).getByTestId("key-0-window-start"), {
      target: { value: "2024-01-01" },
    });
    const validate = within(panel0).getByTestId("key-0-validate");
    expect(validate).not.toBeDisabled();
    fireEvent.click(validate);

    await waitFor(() =>
      expect(screen.getByTestId("key-0-summary")).toBeInTheDocument(),
    );
    const addCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/add-key"),
    )!;
    const body = JSON.parse((addCall[1] as RequestInit).body as string);
    expect(body.exchange).toBe("sfox");
    expect(body.api_key).toBe("SFOX_TOKEN_xxx");
    expect(body.api_secret).toBe("");
    expect(body.passphrase).toBeNull();
  });
});

/**
 * 153.4 review CR-03 — AN MT5 MEMBER PANEL MUST NOT DROP THE BROKER SERVER.
 *
 * This step keeps its OWN private `EXCHANGES` roster (see DELIBERATE DUPLICATION
 * at the top of the component), and that roster had no MT5 card while
 * `ConnectKeyStep`'s did. An MT5 key reaches a member panel by exactly one route —
 * the UAT/F-4 draft carry-over — which is also the route this file's own
 * long-wait block drives, so the defect shipped under green tests: the mocks
 * answered 200 without ever looking at the request body.
 *
 * ⭐ THE BODY ASSERTION IS THE LOAD-BEARING ONE. Every other assertion here
 * (labels, the rendered field, an enabled submit) is satisfiable by a panel that
 * still posts `passphrase: null`.
 *
 * ⛔ SUPERSEDED 2026-11-14 (Phase 213 decision (c): "MT5 cannot be a composite
 * member"). The premise above — an MT5 key reaching a member panel through the
 * draft carry-over — is closed: the multi-key roster has no MT5 card, the footer
 * shows a note instead of "+ Add another key window" while MT5 is selected, and
 * `enterMulti` refuses an MT5 draft. The server refuses it too
 * (`COMPOSITE_MT5_UNSUPPORTED`). The cases below are CONVERTED in place, each
 * pinning the decision that replaced the behaviour it used to pin, with the old
 * title kept after "[213 (c) supersedes]". The CLASS GUARD stays, with MT5 as its
 * one named exception.
 */
describe("[CR-03] MultiKeyConnectStep — a draft-carried MT5 panel keeps its broker server", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const MT5_NOTE =
    "MT5 accounts connect one key per strategy, so they can't be combined with other keys.";

  /** Flag ON, State A on MT5 and filled. No "+ Add another key window" exists. */
  async function mt5Draft() {
    vi.stubEnv("NEXT_PUBLIC_MT5_ENABLED", "true");
    vi.resetModules();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        return jsonResponse({}, 200);
      });
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    render(<Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("wizard-exchange-mt5"));
    fireEvent.change(screen.getByLabelText("MT5 login"), {
      target: { value: "5000123" },
    });
    fireEvent.change(screen.getByLabelText("Investor password"), {
      target: { value: "investor-pw-xxx" },
    });
    fireEvent.change(screen.getByLabelText("Broker server"), {
      target: { value: "MyBroker-Live" },
    });
    return { fetchSpy };
  }

  /** A legacy composite whose first member is MT5 (saved before decision (c)). */
  async function rehydratedMt5Member() {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/members")) {
          return jsonResponse(
            {
              ok: true,
              members: [
                {
                  seq: 1,
                  api_key_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  exchange: "mt5",
                  nickname: null,
                  window_start: "2025-08-03",
                  window_end: "2025-09-27",
                  verified: true,
                },
                {
                  seq: 2,
                  api_key_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                  exchange: "binance",
                  nickname: null,
                  window_start: "2025-09-27",
                  window_end: null,
                  verified: true,
                },
              ],
            },
            200,
          );
        }
        return jsonResponse({}, 200);
      });
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("multi-key-list")).toBeInTheDocument(),
    );
    return { fetchSpy };
  }

  it("[213 (c) supersedes] ⭐ the add-key POST carries the broker server the user typed, never null — with MT5 selected there is no add-key button, the note renders, and no add-key POST can be made", async () => {
    const { fetchSpy } = await mt5Draft();
    expect(
      screen.queryByTestId("multi-add-key"),
      "the single-key form offered '+ Add another key window' with MT5 selected, " +
        "which carries the MT5 draft into a member panel the server refuses " +
        "(Phase 213 decision (c); 153.4 CR-03 carry-over).",
    ).toBeNull();
    expect(screen.getByTestId("multi-add-key-mt5-note").textContent).toBe(MT5_NOTE);
    expect(screen.queryByTestId("key-panel-0")).toBeNull();
    expect(
      fetchSpy.mock.calls.some((c) => String(c[0]).includes("composite/add-key")),
    ).toBe(false);
  });

  it("[213 (c)] ⭐ a STALE '+ Add another key window' handler cannot carry an MT5 draft into a member panel", async () => {
    // `enterMulti`'s own refusal, reached the one way a user cannot: the handler
    // the button had BEFORE the user picked MT5. Without the early return it
    // builds two panels and flips to State B, reopening 153.4 CR-03.
    vi.stubEnv("NEXT_PUBLIC_MT5_ENABLED", "true");
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    render(<Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    const staleButton = screen.getByTestId("multi-add-key");
    const propsKey = Object.keys(staleButton).find((k) =>
      k.startsWith("__reactProps$"),
    )!;
    const staleHandler = (
      staleButton as unknown as Record<string, { onClick: () => void }>
    )[propsKey].onClick;
    expect(typeof staleHandler).toBe("function");

    fireEvent.click(screen.getByTestId("wizard-exchange-mt5"));
    expect(screen.queryByTestId("multi-add-key")).toBeNull();
    act(() => staleHandler());

    expect(
      screen.queryByTestId("key-panel-0"),
      "a stale handler turned an MT5 draft into a member panel",
    ).toBeNull();
    expect(screen.queryByTestId("multi-key-list")).toBeNull();
    expect(screen.getByTestId("multi-add-key-mt5-note")).toBeInTheDocument();
  });

  it("[213 (c) supersedes] the panel renders the third field, labelled and legible, and gates submit on it — with the flag ON, no member panel's exchange grid offers an MT5 card", async () => {
    vi.stubEnv("NEXT_PUBLIC_MT5_ENABLED", "true");
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    render(<Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    // Vacuity floor: the flag really is on, so the single-key form DOES offer MT5.
    expect(screen.getByTestId("wizard-exchange-mt5")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const index of [0, 1]) {
      const panel = screen.getByTestId(`key-panel-${index}`);
      expect(
        within(panel).getByTestId(`key-${index}-exchange-binance`),
        "the grid did not render, so its MT5 absence below would be vacuous",
      ).toBeInTheDocument();
      expect(
        within(panel).queryByTestId(`key-${index}-exchange-mt5`),
        "a member panel offers an MT5 card with the flag on; the server refuses " +
          "an MT5 member (Phase 213 decision (c)).",
      ).toBeNull();
    }
  });

  it("[213 (c) supersedes] the MT5 card is selected, named, and survives into the validated summary — a rehydrated legacy MT5 member shows its venue name and a Remove control", async () => {
    await rehydratedMt5Member();
    const summary = screen.getByTestId("key-0-summary");
    // The FIRST span is `active?.name`; the nickname span below it also reads
    // "MT5 key", so the whole summary's text cannot tell the fallback from a blank.
    expect(
      summary.firstElementChild!.textContent!.trim(),
      "a rehydrated MT5 member has no roster entry, so its venue name rendered " +
        "blank and the user could not see which key to remove.",
    ).toBe("MT5");
    expect(screen.getByTestId("key-0-remove")).toBeInTheDocument();
    expect(screen.getByTestId("key-0-remove")).toHaveAccessibleName("Remove key 1");
  });

  it("flag OFF: no MT5 card, and every other venue's panel is untouched", async () => {
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    render(<Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel0 = screen.getByTestId("key-panel-0");
    expect(within(panel0).queryByTestId("key-0-exchange-mt5")).toBeNull();
    // OKX regression: the third field keeps today's label, helper and MASK.
    fireEvent.click(within(panel0).getByTestId("key-0-exchange-okx"));
    const pass = within(panel0).getByTestId("key-0-passphrase");
    expect(pass).toHaveAttribute("type", "password");
    expect(within(panel0).getByLabelText("OKX Passphrase")).toBe(pass);
    expect(pass).toHaveAttribute("placeholder", "Paste the OKX passphrase");
    // The nickname placeholder shows the display label, never the raw code.
    expect(within(panel0).getByPlaceholderText("e.g. OKX · prod")).toBeInTheDocument();
    expect(panel0).toHaveTextContent(
      "OKX requires a passphrase in addition to key and secret.",
    );
  });

  it("⭐ THE CLASS GUARD: the two connect surfaces offer the SAME venue roster — MT5 is the one named exception (Phase 213 decision (c))", async () => {
    // ⭐ THE ASSERTION THAT WOULD HAVE CAUGHT CR-03 BEFORE IT SHIPPED, and that
    // catches the NEXT venue added to one roster and not the other. This step
    // keeps a private copy of `ConnectKeyStep`'s `EXCHANGES` on purpose (State-A
    // neutrality), and the copy silently fell a venue behind. Neither array is
    // exported, so the rosters are compared through the ONE thing both render:
    // their exchange cards.
    //
    // ⛔ 2026-11-14 (Phase 213 decision (c)): MT5 IS THE ONE EXCEPTION, NAMED
    // BELOW AND NOWHERE ELSE. The single-key form offers it; a composite member
    // cannot be MT5, so the member roster never does. Any other venue present on
    // one roster and missing from the other still reds this case.
    vi.stubEnv("NEXT_PUBLIC_MT5_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_SFOX_ENABLED", "true");
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    const { unmount } = render(
      <Fresh wizardSessionId={SESSION} onSuccess={vi.fn()} />,
    );

    // State A delegates to ConnectKeyStep — its cards are that roster.
    const singleKeyVenues = Array.from(
      document.querySelectorAll("[data-testid^='wizard-exchange-']"),
    )
      .map((el) => el.getAttribute("data-testid")!.replace("wizard-exchange-", ""))
      .sort();
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panelVenues = Array.from(
      screen
        .getByTestId("key-panel-0")
        .querySelectorAll("[data-testid^='key-0-exchange-']"),
    )
      .map((el) => el.getAttribute("data-testid")!.replace("key-0-exchange-", ""))
      .sort();

    // THE ONE NAMED EXCEPTION (decision (c)): MT5 is single-key only.
    const MT5_ONLY_SINGLE_KEY = ["mt5"];

    // Vacuity floor: the flags really are on and both rosters really were read.
    expect(singleKeyVenues).toContain("mt5");
    expect(singleKeyVenues.length).toBeGreaterThanOrEqual(6);
    expect(
      panelVenues,
      "a member panel offers MT5. A composite member cannot be MT5 (Phase 213 " +
        "decision (c)); the server refuses it with COMPOSITE_MT5_UNSUPPORTED.",
    ).not.toContain("mt5");
    expect(
      panelVenues,
      "a member panel offers a DIFFERENT set of venues than the single-key form " +
        "does, beyond the one named MT5 exception. A venue present on one and " +
        "missing from the other produces a panel whose `EXCHANGES.find` misses — " +
        "no labels, no third field, and a POST that silently drops whatever that " +
        "venue collects in the passphrase slot (153.4 review CR-03).",
    ).toEqual(singleKeyVenues.filter((v) => !MT5_ONLY_SINGLE_KEY.includes(v)));
    unmount();
  });
});

describe("[ONB-01] MultiKeyConnectStep — tap targets (v1.4 flex-compression)", () => {
  it("Move and Remove controls carry explicit >=44px width AND height classes", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel0 = screen.getByTestId("key-panel-0");
    for (const id of ["key-0-move-up", "key-0-move-down", "key-0-remove"]) {
      const btn = within(panel0).getByTestId(id);
      expect(btn.className).toContain("min-h-[44px]");
      expect(btn.className).toContain("min-w-[44px]");
      expect(btn.className).toContain("shrink-0");
    }
  });
});

/**
 * 140.3-13a / SEAMUX-08 — the composite variant of the wizard funnel.
 *
 * ⚠️ THE BASELINE WAS ZERO. Measured on the untouched tree,
 * `grep -vE '^\s*(//|\*)' MultiKeyConnectStep.tsx | grep -c trackForQuantsEventClient`
 * returned **0**: this component emitted no `wizard_error` on ANY of its error
 * paths. A seam outage during a multi-key connect produced the same funnel
 * signal as nobody attempting one — it was not merely under-specific, it was
 * silent. That is what makes ledger row M70 (delete the emission) meaningful.
 *
 * It also carried TWO of the three unvalidated `as WizardErrorCode` casts of
 * network data, at two DIFFERENT routes with DIFFERENT code contracts. Both are
 * membership-checked here, each against its own route's set — and the
 * cross-contract case below is what proves the sets were not merged into one.
 *
 * The step name is deliberately NOT "connect_key": State A of this component
 * delegates to ConnectKeyStep, which emits that value, so sharing it would have
 * merged the single-key and composite funnels back into one bucket.
 */
describe("[140.3-13a / SEAMUX-08] MultiKeyConnectStep — every error path emits wizard_error with its specific code", () => {
  const STEP = "connect_key_multi";

  beforeEach(() => {
    trackMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
  });

  /** Every wizard_error payload emitted so far, in order. */
  function wizardErrors(): Array<{ code: string; step: string }> {
    return trackMock.mock.calls
      .filter((c) => (c as unknown[])[0] === "wizard_error")
      .map((c) => (c as unknown[])[1] as { code: string; step: string });
  }

  async function onlyWizardError(): Promise<{ code: string; step: string }> {
    await waitFor(() => {
      expect(
        wizardErrors().length,
        "no wizard_error event was emitted — the composite funnel is blind to this failure",
      ).toBeGreaterThan(0);
    });
    return wizardErrors()[wizardErrors().length - 1];
  }

  /** Enter State B and fill panel 1's credentials, ready to validate. */
  function enterMultiAndFillKey2() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return panel1;
  }

  /** Validate both panels against a 200 add-key, then click Continue. */
  async function validateBothAndContinue(
    setMembersBody: unknown,
    setMembersStatus: number,
  ) {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) {
          return jsonResponse(setMembersBody, setMembersStatus);
        }
        return jsonResponse({}, 200);
      },
    );
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const [idx, start, end] of [
      [0, "2024-01-01", "2024-06-01"],
      [1, "2024-06-01", "2024-09-01"],
    ] as const) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_LIVE_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }
    trackMock.mockClear();
    fireEvent.click(screen.getByTestId("multi-continue"));
  }

  // ── add-key (the per-key validate path) ────────────────────────────────────

  it("POSITIVE: an add-key failure emits wizard_error carrying the SPECIFIC code (falsifies M70)", async () => {
    // A breaker trip at composite/add-key. Before this plan the panel rendered
    // the envelope and the funnel recorded nothing at all.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "SERVICE_UNAVAILABLE_RETRY" }, 503),
    );
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const payload = await onlyWizardError();
    expect(
      payload.code,
      "an outage at the composite key-connect must be distinguishable from a bad key in the funnel — SEAMUX-08",
    ).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(payload.step).toBe(STEP);
    // The screen and the funnel are set from the same local and must agree.
    expect(
      await within(screen.getByTestId("key-panel-1")).findByTestId(
        "error-envelope",
      ),
    ).toHaveAttribute("data-error-code", "SERVICE_UNAVAILABLE_RETRY");
  });

  it("an UNRECOGNISED add-key code resolves to UNKNOWN rather than being admitted into the union", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "ZZ_NOT_A_WIZARD_CODE" }, 500),
    );
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    expect((await onlyWizardError()).code).toBe("UNKNOWN");
    expect(
      await within(screen.getByTestId("key-panel-1")).findByTestId(
        "error-envelope",
      ),
    ).toHaveAttribute("data-error-code", "UNKNOWN");
  });

  /**
   * ⚠️ 140.5-03 / SEAMPROSE-03 — RE-POINTED. This case pinned
   * `KEY_NETWORK_TIMEOUT`, i.e. it pinned the false attribution. A rejected
   * `wizardFetch` means the POST to our OWN route never completed; that code's
   * copy says "We could not reach the exchange". Its whole purpose is the
   * FUNNEL dimension, which makes the wrong code here machine-readable and is
   * exactly how an operator concludes the venues are flaky when we are.
   */
  it("a thrown add-key fetch emits SERVICE_UNREACHABLE — our hop, not the venue's", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const payload = await onlyWizardError();
    expect(payload.code).toBe("SERVICE_UNREACHABLE");
    expect(payload.code).not.toBe("KEY_NETWORK_TIMEOUT");
    expect(payload.step).toBe(STEP);
    errSpy.mockRestore();
  });

  // ── set-members (the Continue path) ────────────────────────────────────────

  it("POSITIVE: a set-members rejection emits wizard_error with the route's own code", async () => {
    await validateBothAndContinue({ ok: false, code: "MULTI_KEY_WINDOWS_INVALID" }, 400);
    const payload = await onlyWizardError();
    expect(payload.code).toBe("MULTI_KEY_WINDOWS_INVALID");
    expect(payload.step).toBe(STEP);
  });

  it("an UNRECOGNISED set-members code resolves to UNKNOWN", async () => {
    await validateBothAndContinue({ ok: false, code: "ZZ_NOT_A_WIZARD_CODE" }, 500);
    expect((await onlyWizardError()).code).toBe("UNKNOWN");
  });

  it("🔴 THE SET-SEPARATION CASE: a real code from ADD-KEY's contract is NOT admitted at set-members", async () => {
    // KEY_AUTH_FAILED is a genuine WizardErrorCode and a genuine add-key
    // outcome. set-members performs no key validation at all — it never calls
    // classifyKeyValidationError and emits exactly four codes. If the two sets
    // were merged into one per-step set (or replaced by a totality check over
    // the union), this body would render "the exchange rejected your
    // credentials" on a call that only ever persisted date windows, and the
    // funnel would record a credential failure that never happened.
    await validateBothAndContinue({ ok: false, code: "KEY_AUTH_FAILED" }, 400);
    const payload = await onlyWizardError();
    expect(
      payload.code,
      "set-members' set admitted a code only add-key can emit — the two route contracts have been merged",
    ).toBe("UNKNOWN");
  });

  it("a thrown set-members fetch emits KEY_NETWORK_TIMEOUT", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) throw new Error("offline");
        return jsonResponse({}, 200);
      },
    );
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const [idx, start, end] of [
      [0, "2024-01-01", "2024-06-01"],
      [1, "2024-06-01", "2024-09-01"],
    ] as const) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_LIVE_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }
    trackMock.mockClear();
    fireEvent.click(screen.getByTestId("multi-continue"));

    // ⚠️ 140.5-03 / SEAMPROSE-03 — RE-POINTED, and this one was the worst of
    // the five: `set-members` performs NO key validation on any path, so the
    // old code's "We could not reach the exchange" named a venue that is
    // provably not involved in a request that only persists date windows.
    expect((await onlyWizardError()).code).toBe("SERVICE_UNREACHABLE");
    errSpy.mockRestore();
  });

  // ── the rehydrate GET (the third surface, in no source document) ───────────

  it("a failed members GET emits wizard_error with WIZARD_KEYS_LOAD_FAILED — the code the banner actually renders", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/members")) {
          return jsonResponse({}, 500);
        }
        return jsonResponse({}, 200);
      },
    );
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const err = await screen.findByTestId("rehydrate-error");
    const rendered = within(err)
      .getByTestId("error-envelope")
      .getAttribute("data-error-code");
    const payload = await onlyWizardError();
    expect(payload.code).toBe("WIZARD_KEYS_LOAD_FAILED");
    expect(payload.step).toBe(STEP);
    // The funnel and the screen must not be able to disagree about which
    // failure the user is looking at.
    expect(payload.code).toBe(rendered);
    errSpy.mockRestore();
  });

  // ── anti-vacuity ──────────────────────────────────────────────────────────

  it("ANTI-REGRESSION: a clean multi-key flow emits NO wizard_error at all", async () => {
    // Without this, a component that emitted unconditionally on every code path
    // would satisfy every positive case above while making the funnel useless.
    routeFetch();
    const onSuccess = vi.fn();
    render(
      <MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={onSuccess} />,
    );
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const [idx, start, end] of [
      [0, "2024-01-01", "2024-06-01"],
      [1, "2024-06-01", "2024-09-01"],
    ] as const) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_LIVE_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }
    fireEvent.click(screen.getByTestId("multi-continue"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(wizardErrors()).toEqual([]);
  });
});

/**
 * 140.4-15 / SEAMRIM-08 — the seam WIRE vocabulary is translated BEFORE the
 * membership check on the composite add-key path too.
 *
 * The sibling half of `ConnectKeyStep`'s block of the same name, and the second
 * member of the class. Plan `140.4-13` made `composite/add-key/route.ts:254`
 * answer a limiter MISCONFIGURATION with the wire code `SEAM_MISCONFIGURED`;
 * `KNOWN_ADD_KEY_CODES` has no member for it and this step had no translation
 * hop, so it collapsed to `UNKNOWN` — *"Try the last action again."*, with a
 * Retry control, for a fault whose own copy says retrying cannot clear it.
 *
 * ⚠️ SCOPE FENCE: the hop is added at the ADD-KEY arm only. `set-members` is a
 * different route with a different contract and does not deny through
 * `rateLimitDenyJson`'s misconfigured arm; the set-separation case above stays
 * the guard for that boundary.
 */
describe("[140.4-15 / SEAMRIM-08] MultiKeyConnectStep — a seam WIRE code is translated before the membership check", () => {
  beforeEach(() => {
    trackMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
  });

  function wizardErrorCodes(): string[] {
    return trackMock.mock.calls
      .filter((c) => (c as unknown[])[0] === "wizard_error")
      .map((c) => ((c as unknown[])[1] as { code: string }).code);
  }

  /** Enter State B and fill panel 1's credentials, ready to validate. */
  function enterMultiAndFillKey2() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return panel1;
  }

  it("our own configuration fault (SEAM_MISCONFIGURED) reaches its own state and offers NO retry", async () => {
    // The exact body composite/add-key's misconfigured arm puts on the wire —
    // hand-typed from the route, not imported.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { code: "SEAM_MISCONFIGURED", error: "Rate limiter unavailable" },
        503,
      ),
    );
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(
      screen.getByTestId("key-panel-1"),
    ).findByTestId("error-envelope");
    expect(
      envelope,
      "the wire code collapsed to UNKNOWN on the composite path — the user is " +
        "told to try again for a misconfiguration that retrying cannot clear",
    ).toHaveAttribute("data-error-code", "SEAM_MISCONFIGURED");

    expect(
      within(screen.getByTestId("key-panel-1")).getByText(
        "We could not send this request — our own configuration is wrong.",
      ),
    ).toBeInTheDocument();

    // The BEHAVIOURAL half: `recoverable` derives false from the code's
    // actions, so the panel offers no Retry.
    expect(
      within(screen.getByTestId("key-panel-1")).queryByRole("button", {
        name: "Retry",
      }),
      "a Retry control was offered for a fault that stays wrong until we redeploy",
    ).toBeNull();

    await waitFor(() =>
      expect(wizardErrorCodes()).toContain("SEAM_MISCONFIGURED"),
    );
  });

  it("POSITIVE COUNTERPART: an unrecognised code still falls to UNKNOWN, which DOES render Retry", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "ZZ_NOT_A_WIZARD_CODE" }, 500),
    );
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(
      screen.getByTestId("key-panel-1"),
    ).findByTestId("error-envelope");
    expect(envelope).toHaveAttribute("data-error-code", "UNKNOWN");
    expect(
      within(screen.getByTestId("key-panel-1")).getByRole("button", {
        name: "Retry",
      }),
    ).toBeInTheDocument();
  });

  it("the translation hop does not shadow the roster: a wire code with no table entry is still UNKNOWN", async () => {
    // SEAM_DEGRADED is a real seam wire code deliberately absent from
    // SEAM_CODE_TO_WIZARD_CODE. A hop written as a cast would admit it.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ code: "SEAM_DEGRADED" }, 503),
    );
    const panel1 = enterMultiAndFillKey2();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(
      screen.getByTestId("key-panel-1"),
    ).findByTestId("error-envelope");
    expect(envelope).toHaveAttribute("data-error-code", "UNKNOWN");
  });
});

/**
 * Phase 140.5-03 / SEAMPROSE-02 + SEAMPROSE-03 — this file holds TWO of the
 * five transport catches AND two of the four actionable `Retry-After` threads.
 *
 * ⚠️ EVERY PRIOR CENSUS MISSED THIS FILE ENTIRELY. `140-SYNTHESIS.md` named
 * three transport catches — `ConnectKeyStep`, `SubmitStep`, `SyncPreviewStep` —
 * and the real population is five, the two extra being `validatePanel`'s and
 * `handleContinue`'s here. That is the instance-not-class shape, occurring
 * inside the register that exists to catch it, which is why the Falsifiability
 * Ledger's SC-B02-2 mutation deliberately targets one of THESE two rather than
 * the first catch an author reads.
 *
 * ⚠️ EACH of these catches carried the wrong code TWICE — the state assignment
 * and the `wizard_error` telemetry payload. A funnel still reporting the
 * venue-fault code is the same false attribution in machine-readable form, so
 * both are asserted below.
 */
describe("[140.5-03 / SEAMPROSE-03] MultiKeyConnectStep — a transport failure is OUR hop, not the exchange's", () => {
  function fillPanel1() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return panel1;
  }

  function findWizardError(): { code: string } | undefined {
    const call = trackMock.mock.calls.find(
      (c) => (c as unknown[])[0] === "wizard_error",
    ) as unknown[] | undefined;
    return call ? (call[1] as { code: string }) : undefined;
  }

  /**
   * Validate BOTH panels with ADJACENT, non-overlapping windows and click
   * Continue. The end dates are load-bearing: an open-ended (`stillLive`)
   * window on both panels overlaps, `keyWindowsSchema` reports a blocking
   * error, and Continue stays disabled — so the set-members request under test
   * would never be issued and the case would pass vacuously on any
   * implementation.
   */
  async function validateBothAndContinue() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const [idx, start, end] of [
      [0, "2024-01-01", "2024-06-01"],
      [1, "2024-06-01", "2024-09-01"],
    ] as const) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_LIVE_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }
    trackMock.mockClear();
    const cont = screen.getByTestId("multi-continue");
    // A disabled Continue would make every assertion below vacuous.
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);
  }

  it("the ADD-KEY catch (4th of five, never counted before) renders SERVICE_UNREACHABLE — state AND telemetry", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const panel1 = fillPanel1();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(
      screen.getByTestId("key-panel-1"),
    ).findByTestId("error-envelope");
    expect(envelope).toHaveAttribute("data-error-code", "SERVICE_UNREACHABLE");
    expect(envelope).toHaveTextContent("We could not reach our own service.");
    // The NEGATIVE half — a partial rename passes the positive assertion alone.
    expect(envelope).not.toHaveTextContent("We could not reach the exchange.");

    // THE TELEMETRY HALF, and it is not decoration: the funnel is what an
    // operator reads to decide whether the VENUES are flaky or we are.
    await waitFor(() => expect(findWizardError()).toBeDefined());
    expect(findWizardError()!.code).toBe("SERVICE_UNREACHABLE");
    expect(findWizardError()!.code).not.toBe("KEY_NETWORK_TIMEOUT");
    errSpy.mockRestore();
  });

  it("the SET-MEMBERS catch (5th of five) renders SERVICE_UNREACHABLE — a route that never touches an exchange at all", async () => {
    // ⭐ Doubly wrong before this: `set-members` performs NO key validation on
    // ANY path (see KNOWN_SET_MEMBERS_CODES — four codes, none of them a venue
    // verdict). "We could not reach the exchange" named a venue that was
    // provably not involved, for a request that only persists date windows.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) {
          throw new Error("offline");
        }
        return jsonResponse({}, 200);
      },
    );
    await validateBothAndContinue();

    const envelope = await screen.findByTestId("error-envelope");
    expect(envelope).toHaveAttribute("data-error-code", "SERVICE_UNREACHABLE");
    expect(envelope).toHaveTextContent("We could not reach our own service.");
    expect(envelope).not.toHaveTextContent("We could not reach the exchange.");

    await waitFor(() => expect(findWizardError()).toBeDefined());
    expect(findWizardError()!.code).toBe("SERVICE_UNREACHABLE");
    expect(findWizardError()!.code).not.toBe("KEY_NETWORK_TIMEOUT");
    errSpy.mockRestore();
  });
});

/**
 * Phase 140.5-03 / SEAMPROSE-02 — `Retry-After` ARRIVES at this surface.
 *
 * ⭐ HARD PREREQUISITE FOR PHASE 141. Two of the four actionable threads live
 * here: the per-panel `add-key` wait (PER-PANEL, because the route is
 * rate-limited per identity and panel 3 hitting the limiter says nothing about
 * panel 1) and the step-level `set-members` wait.
 *
 * ⚠️ Polarity re-derived: `ErrorEnvelope` renders the wait only when
 * `showRetry`. `RATE_LIMITED` is `clear_and_retry` and both surfaces supply an
 * `onRetry`, so the wait is reachable at both.
 *
 * ⚠️ 164.2-05 — THE FIXTURE'S CODE MOVED, AND WHY IT HAD TO. This describe
 * modelled the throttle as `{ code: "KEY_RATE_LIMIT" }`, which is what both
 * routes answered when it was written. As of this plan neither does:
 * `composite/add-key` and `composite/set-members` both answer `RATE_LIMITED`,
 * because their buckets are keyed `<route>:<uid>` — ours, per USER — while
 * `KEY_RATE_LIMIT`'s copy calls the throttle *"exchange-side"* and offers *"try
 * a different exchange account"*.
 *
 * ⛔ A WAIT TEST FIRED FROM A BODY NO ROUTE EMITS IS THE WEAKER TEST, even
 * though it would have stayed GREEN: `KEY_RATE_LIMIT` is still rostered on both
 * sets (see the roster comments), so nothing here would have reddened while the
 * cases quietly stopped covering the live path. Both entries carry the same
 * `actions: ["clear_and_retry", "request_call"]`, so the wait polarity is
 * unchanged — which is exactly what makes the swap safe AND makes the old
 * fixture undetectably stale.
 *
 * ⭐ AND IT TURNS THIS DESCRIBE INTO A LIVE GUARD ON THE `set-members` ROSTER
 * ROW. That arm does NOT translate through `SEAM_CODE_TO_WIZARD_CODE` — it
 * membership-checks `KNOWN_SET_MEMBERS_CODES` directly — so the code assertions
 * added below fail if that row is missing, which is the difference between this
 * roster row and `KNOWN_ADD_KEY_CODES`' (a coupling guard, measured to render
 * identically either way).
 */
describe("[140.5-03 / SEAMPROSE-02] MultiKeyConnectStep — the advertised wait reaches both envelopes", () => {
  function throttled(retryAfter?: string) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (retryAfter !== undefined) headers["Retry-After"] = retryAfter;
    return new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
      status: 429,
      headers,
    });
  }

  function fillPanel1() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return panel1;
  }

  it("add-key: a 429 with `Retry-After: 12` renders the wait in THAT panel", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(throttled("12"));
    const panel1 = fillPanel1();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const wait = await within(screen.getByTestId("key-panel-1")).findByTestId(
      "error-envelope-wait",
    );
    expect(wait).toHaveTextContent("12s");
    // 164.2-05 — the wait must ride the code the route actually answers. On
    // THIS arm the code survives even without the roster row (the add-key hop
    // translates through SEAM_CODE_TO_WIZARD_CODE first, which self-maps
    // RATE_LIMITED); the assertion is here so the pair with the set-members
    // case below reads as one claim rather than two unrelated ones.
    expect(
      within(screen.getByTestId("key-panel-1")).getByTestId("error-envelope"),
    ).toHaveAttribute("data-error-code", "RATE_LIMITED");
  });

  it("add-key: a 429 with NO header renders NO wait — absence is not zero (TRAP-3)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(throttled());
    const panel1 = fillPanel1();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    await within(screen.getByTestId("key-panel-1")).findByTestId(
      "error-envelope",
    );
    expect(screen.queryByTestId("error-envelope-wait")).toBeNull();
  });

  it("add-key: a SECOND failure with no header does NOT render the FIRST one's wait", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(throttled("12"))
      .mockResolvedValueOnce(throttled());
    const panel1 = fillPanel1();

    fireEvent.click(within(panel1).getByTestId("key-1-validate"));
    expect(
      await within(screen.getByTestId("key-panel-1")).findByTestId(
        "error-envelope-wait",
      ),
    ).toHaveTextContent("12s");

    fireEvent.click(
      within(screen.getByTestId("key-panel-1")).getByRole("button", {
        name: "Retry",
      }),
    );
    fireEvent.click(
      within(screen.getByTestId("key-panel-1")).getByTestId("key-1-validate"),
    );
    await within(screen.getByTestId("key-panel-1")).findByTestId(
      "error-envelope",
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("error-envelope-wait")).toBeNull();
  });

  it("set-members: a 429 with `Retry-After: 90` renders the step-level wait", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) return throttled("90");
        return jsonResponse({}, 200);
      },
    );
    // Adjacent, CLOSED windows — an open-ended pair overlaps, which disables
    // Continue and would make this case pass without ever issuing the request.
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    for (const [idx, start, end] of [
      [0, "2024-01-01", "2024-06-01"],
      [1, "2024-06-01", "2024-09-01"],
    ] as const) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_LIVE_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }

    const cont = screen.getByTestId("multi-continue");
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);

    const wait = await screen.findByTestId("error-envelope-wait");
    expect(wait).toHaveTextContent("90s");
    // ⭐ 164.2-05 — THE LIVE GUARD ON `KNOWN_SET_MEMBERS_CODES.RATE_LIMITED`.
    // This arm does NOT translate: `handleContinue` reads
    // `data.code && KNOWN_SET_MEMBERS_CODES.has(data.code)` and falls to
    // `"UNKNOWN"` otherwise. Drop that roster row and this attribute reads
    // `UNKNOWN` — the generic card, for a refusal the server named precisely.
    // The wait above would still render (UNKNOWN is also `clear_and_retry`),
    // which is exactly why the code has to be asserted separately.
    expect(screen.getByTestId("error-envelope")).toHaveAttribute(
      "data-error-code",
      "RATE_LIMITED",
    );
    // And the honest sentence, not the exchange one: this route never touches
    // an exchange on any path.
    expect(screen.getByTestId("error-envelope")).toHaveTextContent(
      "the cap is ours, not your exchange's",
    );
  });
});

/**
 * ⚠️ STOPGAP regression (hotfix 2026-08-06, incident 2026-08-05) — see the
 * `KNOWN_ADD_KEY_CODES` roster comment. Same defect as `ConnectKeyStep`: the
 * server put `SERVICE_UNREACHABLE` on the wire, the roster rejected it, and
 * the step rendered the UNKNOWN card with a Retry control for a no-answer
 * fault. The two verify-key scope codes travel with it. The CLASS fix (a
 * roster DERIVED from the route contract) stays with Phase 153 / WIZFORM-02.
 */
describe("[hotfix 2026-08-06] MultiKeyConnectStep — server-emitted SERVICE_UNREACHABLE + scope codes render their own copy, never UNKNOWN", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function fillPanel1() {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const panel1 = screen.getByTestId("key-panel-1");
    fireEvent.change(within(panel1).getByTestId("key-1-api-key"), {
      target: { value: "AK_LIVE_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-api-secret"), {
      target: { value: "SECRET_key2" },
    });
    fireEvent.change(within(panel1).getByTestId("key-1-window-start"), {
      target: { value: "2024-01-01" },
    });
    return panel1;
  }

  it("a 502 body carrying code SERVICE_UNREACHABLE reaches its own envelope state", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { code: "SERVICE_UNREACHABLE", error: "validation never answered" },
        502,
      ),
    );
    const panel1 = fillPanel1();
    fireEvent.click(within(panel1).getByTestId("key-1-validate"));

    const envelope = await within(
      screen.getByTestId("key-panel-1"),
    ).findByTestId("error-envelope");
    expect(
      envelope,
      "the server's honest code collapsed to UNKNOWN — the 2026-08-05 " +
        "incident rendering. The roster must admit SERVICE_UNREACHABLE.",
    ).toHaveAttribute("data-error-code", "SERVICE_UNREACHABLE");
    // The copy the user reads — hand-typed literals, not imports.
    expect(envelope).toHaveTextContent("We could not reach our own service.");
    expect(envelope).not.toHaveTextContent("Try the last action again.");
  });

  it.each([
    ["KEY_MISSING_READ_SCOPE", "This key is missing a read permission we need."],
    ["KEY_PERMISSION_DENIED", "The exchange refused this key's permissions."],
  ] as const)(
    "the verify-key scope code %s is admitted and renders its own title",
    async (code, title) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        jsonResponse({ code, error: "scope refused" }, 400),
      );
      const panel1 = fillPanel1();
      fireEvent.click(within(panel1).getByTestId("key-1-validate"));

      const envelope = await within(
        screen.getByTestId("key-panel-1"),
      ).findByTestId("error-envelope");
      expect(envelope).toHaveAttribute("data-error-code", code);
      expect(envelope).toHaveTextContent(title);
    },
  );
});

/**
 * Phase 153.4-05 / D-05 / WIZFORM-05 — THE HONEST LONG WAIT, PER PANEL.
 *
 * 153.4-04 gave the single-key step an abortable, legible wait. This step is the
 * other connect surface, and its whole difference is that N member panels
 * validate INDEPENDENTLY: the card, the ladder, the escape control, the budget
 * and the deadline all belong to one panel and must be invisible to every other.
 *
 * ⭐ FOUR ASSERTIONS EXIST ONLY HERE, and each one is green under a plausible
 * step-level implementation that every other case in this block would accept:
 * scope (the card renders in ONE panel's subtree), budget (each panel's ladder is
 * cut from ITS OWN venue's budget), abort target (cancelling one panel leaves the
 * other's SIGNAL unaborted) and reorder (a moved panel cancels the request it
 * actually started).
 *
 * ⚠️ EVERY EXPECTED STRING AND NUMBER IS HAND-TYPED, never imported from the
 * component or from `validate-budget.ts`. Importing them would assert the
 * component equals itself; the `120` below is the figure the SEAM grants, pinned
 * to `SEAM_BUDGETS` by the agreement pin in `seam-constants.pin.test.ts`, and a
 * test that DERIVED it would stay green on a budget that silently moved.
 *
 * ⚠️ FAKE TIMERS, and the fetch never resolves. The wait is the subject, so the
 * clock is an input rather than a race: every threshold is reached by advancing
 * time, and the only thing that can end a wait in these cases is an abort the
 * component itself fires.
 */
describe("[153.4-05 / WIZFORM-05] MultiKeyConnectStep — the honest long wait, per panel", () => {
  // Phase 213 plans 08 and 12 — DECISION (c) ("MT5 cannot be a composite member"),
  // test side. MT5 was the only serialized venue, so the cases that built an MT5
  // member panel 0 (the old `mixedVenuePanels()` / `enterMultiFromMt5Draft()`)
  // lost their premise when the component stopped admitting one. No member panel
  // can be on MT5 after Phase 213, so each case went one of two ways:
  //
  // RE-SEATED by plan 08 onto `twoCcxtPanels()` (default 30 000 ms budget), titles
  // unchanged, because the property is venue-independent:
  //   - escalates at 40% and 75% of THAT panel's budget, and nothing goes red inside it
  //   - a panel does NOT give up while the route is still encrypting and storing its key
  //   - a panel past its budget ends in a STATED verdict, and its sibling is untouched
  //   - the deadline path records EXACTLY ONE wizard_error, on this step's own funnel step
  //   - the deadline verdict tells the user their key details are still on the page
  //   - the panel's busy label stays ASCII `Validating...` for the whole wait
  //
  // CONVERTED by plan 12 to decision-(c) pins ("[213 (c) supersedes]", old title
  // kept as the suffix), because each one IS the MT5-member behaviour itself and
  // has no ccxt equivalent:
  //   - a serialized member panel names what is happening and the deadline it was
  //     granted: now the MT5 draft's exact footer note and no add-key button
  //   - mixed venues: each panel's ladder is cut from ITS OWN venue's budget: now
  //     leaving MT5 restores the add-key button and seeds panels on the ccxt venue
  //   - a serialized member's failure never offers a remedy that presupposes
  //     another venue (D-17): now a rehydrated legacy MT5 member shows its venue
  //     name and the Remove control
  // ── The two live budgets, in ms, hand-typed ──────────────────────────────────
  const SERIALIZED_BUDGET_MS = 120_000;
  const DEFAULT_BUDGET_MS = 30_000;
  // The ENCRYPT leg the route spends AFTER validate, hand-typed. The browser is
  // aborting the ROUTE, and `composite/add-key` is validateKey → encryptKey → RPC.
  const ENCRYPT_BUDGET_MS = 30_000;
  // The BREAKER'S OWN STORE for the whole route in the FAILING state, hand-typed:
  // 2 seam legs x 3 commands x 4 250 ms. The failing state is the one a route is
  // in when a client deadline fires — a healthy seam never keeps the browser this
  // long — so it, not the closed state's 8 500, is what the deadline must cover
  // (153.6 / PARITY-03).
  const BREAKER_STORE_FAILING_MS = 25_500;
  // The browser's margin OVER the promise it made, hand-typed.
  const ABORT_GRACE_MS = 15_000;
  const MOUNT_DELAY_MS = 300;
  /** When the browser gives up on the ROUTE, hand-typed on the serialized arm. */
  const SERIALIZED_DEADLINE_MS =
    SERIALIZED_BUDGET_MS +
    ENCRYPT_BUDGET_MS +
    BREAKER_STORE_FAILING_MS +
    ABORT_GRACE_MS;
  /** The step's one interval period — the granularity every elapsed figure has. */
  const TICK_MS = 1_000;
  /**
   * Phase 213 decision (c) ("MT5 cannot be a composite member") removes the
   * serialized arm from this step, so the deadline cases are re-seated onto the
   * default-budget arm. Hand-typed, never derived from the component:
   * 30 000 + 30 000 + 25 500 + 15 000 = 100 500 ms.
   */
  const DEFAULT_DEADLINE_MS =
    DEFAULT_BUDGET_MS +
    ENCRYPT_BUDGET_MS +
    BREAKER_STORE_FAILING_MS +
    ABORT_GRACE_MS;
  /**
   * When the panel LOOP actually acts on a deadline, hand-typed.
   *
   * ⚠️ THIS STEP HAS NO PER-PANEL `setTimeout`. It enforces every panel's
   * deadline from the single 1 000 ms interval above, so a deadline that is not
   * a whole number of ticks is acted on at the FIRST TICK AT OR AFTER it:
   * 190 500 → 191 000. That rounding is UP, which is the safe direction — the
   * browser still gives up LAST, by up to one tick more. It became visible when
   * 153.6 / PARITY-03 moved the deadline off a round 165 000, and it is written
   * down rather than absorbed into a `+ 1` because the ROUNDING is a property of
   * this step that the single-key step does not share.
   *
   * On the default arm: 100 500 → 101 000. (Until Phase 213 decision (c) the
   * serialized arm's 190 500 → 191 000 was the worked example.)
   */
  const DEFAULT_DEADLINE_TICK_MS = 101_000;
  /**
   * The slow rung of the default budget, hand-typed: 75% of 30 000 = 22 500 ms,
   * which the 1 000 ms interval first acts on at the 23 000 ms tick.
   */
  const DEFAULT_SLOW_RUNG_TICK_MS = 23_000;

  // ── The copy, hand-typed ────────────────────────────────────────────────────
  const SIGNING_IN = "Signing in to your broker...";
  const CHECKING_BINANCE = "Checking your key with Binance...";
  const QUEUE_LINE =
    "Still signing in. MetaTrader allows one sign-in at a time, so your check may be waiting behind another.";
  const STOP_WAITING = "Stop waiting";
  const CANCELLED_LINE =
    "We stopped waiting for your broker. Your key details are still on this page — the check may still be finishing on our side, so give it a moment before validating this key again.";
  const BUSY_LABEL = "Validating...";
  const SLOW_LINE_30 =
    "This is slower than usual. We will wait until 30s, then tell you what we found.";
  const DEADLINE_CAUSE_30 =
    "We gave your broker 30 seconds to answer and it did not.";

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  /**
   * A `fetch` that answers nothing and honours its `AbortSignal`.
   *
   * ⭐ THE SIGNAL CAPTURE IS THE LOAD-BEARING PART, and doubly so here. A mock
   * that merely never resolves would let a `Stop waiting` that aborts EVERY
   * controller look identical to one that aborts the right panel's: both panels'
   * cards would unmount, both sentences would render, and one user's
   * credential-carrying POST would have been cancelled for a choice they never
   * made. The returned array is what the scoped-abort assertions read, in the
   * order the panels were validated.
   */
  function mockAbortableFetch(): AbortSignal[] {
    const signals: AbortSignal[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      const signal = (init as RequestInit | undefined)?.signal ?? null;
      if (signal) signals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          // The shape a real `fetch` rejects with on abort.
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    });
    return signals;
  }

  /**
   * Render a fresh step. `mt5` stubs the flag State A's MT5 card is gated on.
   * Since Phase 213 decision (c) an MT5 draft can no longer be carried into a
   * member panel (the footer shows a note, `enterMulti` refuses), so this is only
   * used to reach the single-key form's MT5 state.
   */
  async function renderFresh(withMt5 = false) {
    if (withMt5) vi.stubEnv("NEXT_PUBLIC_MT5_ENABLED", "true");
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    const onSuccess = vi.fn();
    render(<Fresh wizardSessionId={SESSION} onSuccess={onSuccess} />);
    return { onSuccess };
  }

  /** State A → State B with two empty ccxt panels. */
  function enterMulti() {
    fireEvent.click(screen.getByTestId("multi-add-key"));
  }

  /** State A with MT5 selected and filled. Phase 213 decision (c): it stays State A. */
  function fillMt5SingleKeyDraft() {
    fireEvent.click(screen.getByTestId("wizard-exchange-mt5"));
    fireEvent.change(screen.getByLabelText("MT5 login"), {
      target: { value: "5000123" },
    });
    fireEvent.change(screen.getByLabelText("Investor password"), {
      target: { value: "investor-pw-xxx" },
    });
    fireEvent.change(screen.getByLabelText("Broker server"), {
      target: { value: "MyBroker-Live" },
    });
  }

  function panelAt(index: number): HTMLElement {
    return screen.getByTestId(`key-panel-${index}`);
  }

  /** Type this panel's credentials. Skipped for a panel seeded from a draft. */
  function fillCredentials(index: number) {
    const panel = panelAt(index);
    fireEvent.change(within(panel).getByTestId(`key-${index}-api-key`), {
      target: { value: `AK_LIVE_${index}` },
    });
    fireEvent.change(within(panel).getByTestId(`key-${index}-api-secret`), {
      target: { value: `SECRET_${index}` },
    });
  }

  /** Non-overlapping windows, so no step-level summary envelope is in play. */
  function fillWindow(index: number, start: string, end?: string) {
    const panel = panelAt(index);
    fireEvent.change(within(panel).getByTestId(`key-${index}-window-start`), {
      target: { value: start },
    });
    if (end !== undefined) {
      fireEvent.change(within(panel).getByTestId(`key-${index}-window-end`), {
        target: { value: end },
      });
    }
  }

  function validate(index: number) {
    fireEvent.click(within(panelAt(index)).getByTestId(`key-${index}-validate`));
  }

  /** Advance the fake clock and let every resulting update commit. */
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function cardIn(index: number): HTMLElement | null {
    return within(panelAt(index)).queryByTestId("validate-wait-card");
  }

  function stopWaitingIn(index: number): HTMLElement | null {
    return within(panelAt(index)).queryByRole("button", { name: STOP_WAITING });
  }

  /** Every `class` attribute rendered inside an element, joined. */
  function allClasses(el: HTMLElement): string {
    return [el, ...Array.from(el.querySelectorAll("*"))]
      .map((node) => node.getAttribute("class") ?? "")
      .join(" ");
  }

  function wizardErrorCalls(): { code: string; step: string }[] {
    return trackMock.mock.calls
      .filter((c) => (c as unknown[])[0] === "wizard_error")
      .map((c) => (c as unknown[])[1] as { code: string; step: string });
  }

  /**
   * Two ccxt panels, both filled, neither validated. Timers are FAKE from here.
   */
  async function twoCcxtPanels() {
    const signals = mockAbortableFetch();
    const rendered = await renderFresh();
    enterMulti();
    fillCredentials(0);
    fillWindow(0, "2024-01-01", "2024-03-01");
    fillCredentials(1);
    fillWindow(1, "2024-06-01");
    vi.useFakeTimers();
    return { signals, ...rendered };
  }

  it("a sub-300ms answer never flashes a card — the gate is the step's TICK", async () => {
    // ⚠️ THE PLAN'S 299/301 ms BOUNDARY, RECONCILED WITH ITS OWN MECHANISM. This
    // step drives every panel from ONE 1s interval, so `waitElapsedMs` is 0 for
    // the whole first second and the card cannot appear until the first tick —
    // which satisfies the 300 ms render gate STRICTLY, without a second timer per
    // panel. The property asserted is the one UI-SPEC states (a fast answer never
    // flashes a card), not the literal 301 ms mount the single-key step gets from
    // its dedicated `setTimeout`.
    await twoCcxtPanels();
    validate(1);

    await advance(MOUNT_DELAY_MS - 1);
    expect(
      cardIn(1),
      "the wait card mounted before 300ms. Most validates answer in well under " +
        "that, and a card that appears and vanishes reads as a fault rather " +
        "than as a wait (UI-SPEC Surface 1 §Render gate).",
    ).toBeNull();

    await advance(2);
    expect(cardIn(1)).toBeNull();

    await advance(TICK_MS);
    expect(cardIn(1)).not.toBeNull();
  });

  it("[213 (c) supersedes] a serialized member panel names what is happening and the deadline it was granted — an MT5 draft shows the exact note and offers no add-key button, so no serialized member panel exists", async () => {
    // MT5 was the only serialized venue. Decision (c) removes it from the member
    // roster, so the "serialized member panel" this case used to drive can no
    // longer be built; what a user with an MT5 draft sees instead is pinned here.
    await renderFresh(true);
    fillMt5SingleKeyDraft();

    expect(screen.getByTestId("multi-add-key-mt5-note").textContent).toBe(
      "MT5 accounts connect one key per strategy, so they can't be combined with other keys.",
    );
    expect(
      screen.queryByTestId("multi-add-key"),
      "an MT5 draft was offered '+ Add another key window'",
    ).toBeNull();
    expect(screen.queryByTestId("key-panel-0")).toBeNull();
  });

  it("a NON-serialized panel names the venue and promises no wait", async () => {
    await twoCcxtPanels();
    validate(1);
    await advance(TICK_MS);

    const shown = cardIn(1)!;
    expect(shown).toHaveTextContent(CHECKING_BINANCE);
    // A 30s promise for a call that usually answers in two is an invented
    // expectation; the promise belongs to the arm that needs it.
    expect(shown.textContent).not.toMatch(/We wait up to \d+s/);
    expect(shown).not.toHaveTextContent(SIGNING_IN);
  });

  it("escalates at 40% and 75% of THAT panel's budget, and nothing goes red inside it", async () => {
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    // The ccxt arm has no queue sentence (that line is MetaTrader's), so its 40%
    // rung is the `Stop waiting` control alone and its 75% rung is the amber
    // slow line naming the 30s budget.
    await twoCcxtPanels();
    validate(0);
    await advance(TICK_MS);

    expect(cardIn(0)).not.toHaveTextContent(QUEUE_LINE);
    expect(stopWaitingIn(0)).toBeNull();

    // 40% of 30 000 ms = 12 000 ms.
    await advance(DEFAULT_BUDGET_MS * 0.4 - TICK_MS);
    expect(stopWaitingIn(0)).not.toBeNull();
    expect(
      cardIn(0),
      "a MetaTrader-only queue sentence reached a panel that is not on MetaTrader.",
    ).not.toHaveTextContent(QUEUE_LINE);
    expect(allClasses(cardIn(0)!)).not.toContain("text-negative");

    // 75% of 30 000 ms = 22 500 ms, acted on at the first whole tick: 23 000 ms.
    await advance(DEFAULT_SLOW_RUNG_TICK_MS - DEFAULT_BUDGET_MS * 0.4);
    const slow = within(panelAt(0)).getByText(SLOW_LINE_30, {
      ignore: "script, style, [role='status']",
    });
    expect(slow.getAttribute("class")).toContain("text-warning");
    expect(
      allClasses(cardIn(0)!),
      "a negative (red) tone appeared while the wait is still INSIDE its " +
        "budget. Red asserts a permanent failure; this check may still answer " +
        "correctly.",
    ).not.toContain("text-negative");
  });

  it("⭐ ONE panel's wait renders in THAT panel only — never under a sibling", async () => {
    // The assertion a step-level wait fails and every other case in this block
    // would accept. Panel 1 is filled and idle; nothing about panel 0's check is
    // true of it, so nothing about panel 0's check may appear in it.
    await twoCcxtPanels();
    validate(0);
    // Past 40% of the default budget (12 000 ms): card, ladder and escape
    // control are all up on panel 0.
    await advance(DEFAULT_BUDGET_MS * 0.4);

    expect(cardIn(0)).not.toBeNull();
    expect(stopWaitingIn(0)).not.toBeNull();
    expect(
      cardIn(1),
      "an idle panel is rendering a wait card for a request it never made",
    ).toBeNull();
    expect(stopWaitingIn(1)).toBeNull();
    expect(within(panelAt(1)).queryByText(CHECKING_BINANCE)).toBeNull();
    expect(panelAt(1).getAttribute("aria-busy")).toBeNull();
    // The busy label is the panel's own too.
    expect(within(panelAt(1)).getByTestId("key-1-validate")).toHaveTextContent(
      "Validate & add key",
    );
  });

  it("[213 (c) supersedes] ⭐ mixed venues: each panel's ladder is cut from ITS OWN venue's budget — leaving MT5 on the single-key form restores the add-key button, and the panels it seeds are on the ccxt venue", async () => {
    // The per-panel budget property itself is still pinned by the ccxt cases
    // above and below; what changed is that a panel can no longer be MT5. The
    // path a user takes from an MT5 draft to a multi-key strategy is: pick a
    // different venue, and the button returns.
    await renderFresh(true);
    fireEvent.click(screen.getByTestId("wizard-exchange-mt5"));
    expect(screen.queryByTestId("multi-add-key")).toBeNull();
    expect(screen.getByTestId("multi-add-key-mt5-note")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("wizard-exchange-okx"));
    expect(
      screen.getByTestId("multi-add-key"),
      "selecting a ccxt venue did not bring '+ Add another key window' back",
    ).toBeInTheDocument();
    expect(screen.queryByTestId("multi-add-key-mt5-note")).toBeNull();

    enterMulti();
    expect(within(panelAt(0)).getByTestId("key-0-exchange-okx")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(panelAt(0)).queryByTestId("key-0-exchange-mt5")).toBeNull();
  });

  it("⭐ `Stop waiting` aborts ONE panel's request and leaves the other's running", async () => {
    const { signals } = await twoCcxtPanels();
    validate(0);
    validate(1);
    await advance(DEFAULT_BUDGET_MS * 0.4);

    fireEvent.click(within(panelAt(0)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    // ⭐ THE REQUEST ACTUALLY STOPPED. Everything else here is local state and
    // would look identical while the POST ran on.
    expect(
      signals[0]?.aborted,
      "panel 0's in-flight request was not aborted. `Stop waiting` updated the " +
        "screen while the credential-carrying POST stayed on the wire — the " +
        "control would be a lie told in the user's favour.",
    ).toBe(true);
    // ⭐ AND THE OTHER ONE DID NOT. Only the negative assertion catches an
    // over-broad abort, which is the failure mode a Map keyed by anything but
    // the panel id produces.
    expect(
      signals[1]?.aborted,
      "cancelling one panel's wait aborted a SIBLING panel's request. That " +
        "user made no such choice, and their check is now gone with no error.",
    ).toBe(false);

    // Panel 0 returns to editing with the neutral line; panel 1 is still waiting.
    expect(cardIn(0)).toBeNull();
    const line = within(panelAt(0)).getByTestId("key-0-wait-cancelled");
    expect(line).toHaveTextContent(CANCELLED_LINE);
    // ⭐ 153.4 review CR-02 — THE CLAIM THIS BROWSER CANNOT MAKE, at the surface
    // where it is worst. The abort stops US listening; `composite/add-key` runs
    // on past validate into `encryptKey` and the add RPC and reads no
    // `request.signal`, so the key may be stored while this panel sits at
    // `editing` with `apiKeyId: null` — and this route has no idempotency fence,
    // so a re-validate mints a SECOND credential. Asserted as a PROPERTY (no
    // server-outcome claim), so a reworded version of the same lie also reds.
    expect(
      line.textContent,
      "the cancelled line asserts a SERVER-SIDE outcome this browser cannot " +
        "know. Aborting the fetch does not cancel the invocation, and the route " +
        "continues into encryptKey + the add RPC.",
    ).not.toMatch(/nothing (was|is) (saved|stored)|was not (saved|stored)/i);
    // ⛔ NOT an error envelope and ⛔ not red: the user chose this and nothing
    // failed (DESIGN.md §Semantic-color gates).
    expect(within(panelAt(0)).queryByTestId("error-envelope")).toBeNull();
    expect(line.closest('[role="alert"]')).toBeNull();
    expect(line.getAttribute("class")).not.toContain("text-negative");
    expect(cardIn(1)).not.toBeNull();
    expect(within(panelAt(1)).queryByTestId("key-1-wait-cancelled")).toBeNull();
    expect(panelAt(1).getAttribute("aria-busy")).toBe("true");

    // Focus lands on the control the user will press next, not on <body>.
    expect(document.activeElement).toBe(
      within(panelAt(0)).getByTestId("key-0-validate"),
    );
  });

  it("cancelling one panel leaves EVERY panel's typed credentials on the page", async () => {
    await twoCcxtPanels();
    validate(0);
    validate(1);
    await advance(DEFAULT_BUDGET_MS * 0.4);
    fireEvent.click(within(panelAt(0)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    for (const index of [0, 1]) {
      const panel = panelAt(index);
      expect(
        (within(panel).getByTestId(`key-${index}-api-key`) as HTMLInputElement)
          .value,
      ).toBe(`AK_LIVE_${index}`);
      expect(
        (within(panel).getByTestId(`key-${index}-api-secret`) as HTMLInputElement)
          .value,
      ).toBe(`SECRET_${index}`);
    }
  });

  it("⭐ a REORDERED panel cancels the request it actually started", async () => {
    // ⭐ THE ASSERTION THAT CATCHES AN INDEX-KEYED CONTROLLER MAP. Panels move,
    // so the index a validate was launched from is not the index its `Stop
    // waiting` is pressed from. Keyed by index, this either aborts nothing (the
    // moved panel's slot is empty) or aborts a sibling's request.
    const { signals } = await twoCcxtPanels();
    validate(0);
    await advance(DEFAULT_BUDGET_MS * 0.4);
    expect(signals).toHaveLength(1);

    // Panel 0 becomes panel 1; its card and control travel with it.
    fireEvent.click(within(panelAt(0)).getByTestId("key-0-move-down"));
    await advance(0);
    expect(cardIn(1)).not.toBeNull();
    expect(cardIn(0)).toBeNull();

    fireEvent.click(within(panelAt(1)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    expect(
      signals[0]?.aborted,
      "the moved panel's `Stop waiting` did not abort the request that panel " +
        "started. A controller keyed by position cannot survive a reorder.",
    ).toBe(true);
    // The cancelled line follows the panel, not the position it used to hold.
    expect(
      within(panelAt(1)).getByTestId("key-1-wait-cancelled"),
    ).toHaveTextContent(CANCELLED_LINE);
    expect(within(panelAt(0)).queryByTestId("key-0-wait-cancelled")).toBeNull();
  });

  it("`Stop waiting` asks for no confirmation — there is nothing to confirm", async () => {
    // ⚠️ NOT because "nothing is persisted until the key is accepted": that was
    // CR-02's category error — `composite/add-key`'s VALIDATE leg is pre-encrypt /
    // pre-RPC, but the user aborts the ROUTE, which runs on into `encryptKey` and
    // the add RPC and may well store the key. The ground is that the request
    // finishes or fails on its own either way, so a confirmation step on the one
    // control whose purpose is escaping a stall protects nothing and is the
    // opposite of the affordance.
    await twoCcxtPanels();
    validate(0);
    await advance(DEFAULT_BUDGET_MS * 0.4);

    fireEvent.click(within(panelAt(0)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /are you sure|confirm/i }),
    ).toBeNull();
    expect(stopWaitingIn(0)).toBeNull();
  });

  it("a user cancel is NOT recorded as a seam failure", async () => {
    // The funnel and the screen must not be able to disagree. A deliberate
    // cancel logged as `wizard_error` tells an operator the venue is failing
    // when a user simply chose not to wait (T-153.4-21).
    await twoCcxtPanels();
    validate(0);
    await advance(DEFAULT_BUDGET_MS * 0.4);

    fireEvent.click(within(panelAt(0)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    expect(wizardErrorCalls()).toEqual([]);
  });

  it("⭐ a panel does NOT give up while the route is still encrypting and storing its key", async () => {
    // ⭐ 153.4 review CR-01 — THE ASSERTION THE SHIPPED PER-PANEL DEADLINE FAILED.
    //
    // The browser aborts a ROUTE, not a seam call: `composite/add-key` spends
    // `validateKey` THEN `encryptKey` THEN the add RPC, and it reads no
    // `request.signal`, so the abort stops this tab listening and nothing else. A
    // deadline of `budget + grace` (45 000 ms on this arm) sits BELOW the route's own
    // worst case, so it was reachable almost exclusively in the window where
    // validate had already SUCCEEDED and the route was minting the `api_keys`
    // row. The panel was then shown "Nothing was saved" — and re-validating
    // mints a SECOND stored credential for the same key, because this route has
    // no idempotency fence by construction.
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    await twoCcxtPanels();
    validate(0);
    let elapsedSoFar = 0;
    // Two probes: just past `budget + grace` (the shipped CR-01 deadline) and the
    // last whole tick before the route's real worst case.
    for (const target of [
      DEFAULT_BUDGET_MS + ABORT_GRACE_MS + 1,
      DEFAULT_DEADLINE_MS - TICK_MS,
    ]) {
      await advance(target - elapsedSoFar);
      elapsedSoFar = target;

      expect(
        within(panelAt(0)).queryByTestId("error-envelope"),
        "the panel gave up before the route it is waiting on does (the default " +
          "arm's route runs to 100 500 ms). " +
          "Every second in this window is a request that has PASSED validate and " +
          "is storing the key — and the verdict rendered here says nothing was " +
          "saved, while a retry mints a duplicate credential.",
      ).toBeNull();
      expect(
        wizardErrorCalls(),
        "a seam deadline was reported to the funnel for a request still running " +
          "INSIDE its route's budget.",
      ).toEqual([]);
      expect(cardIn(0)).not.toBeNull();
    }
    expect(panelAt(0).getAttribute("aria-busy")).toBe("true");
  });

  it("⭐ a panel past its budget ends in a STATED verdict, and its sibling is untouched", async () => {
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    await twoCcxtPanels();
    validate(0);
    // The browser gives up LAST: after the whole ROUTE's budget (validate +
    // encrypt) plus its own grace, never at the validate budget itself —
    // aborting there could cut off a verdict already on the wire, or a key
    // already being stored (153.4 review CR-01).
    await advance(DEFAULT_DEADLINE_TICK_MS);

    expect(cardIn(0), "the card outlived the request it describes").toBeNull();
    const envelope = within(panelAt(0)).getByTestId("error-envelope");
    expect(envelope).toHaveAttribute(
      "data-error-code",
      "SEAM_DEADLINE_EXCEEDED",
    );
    // The budget WE granted THAT panel, named — hand-typed here, read from the
    // budget module there.
    expect(envelope).toHaveTextContent(DEADLINE_CAUSE_30);
    expect(envelope).toHaveTextContent("Nothing was saved");
    // ⭐ THE ABSENCE IS THE FIX (PATTERNS Shared Pattern B). The code carries no
    // recoverable action, so `buildEnvelope` derives `recoverable: false` and no
    // Retry renders. A Retry here would offer to re-run a wait that just proved
    // it does not fit.
    expect(
      within(panelAt(0)).queryByRole("button", { name: "Retry" }),
      "a Retry control was offered for a check that just spent its whole budget",
    ).toBeNull();

    // The sibling panel never started a check, and a deadline deep in someone
    // else's wait says nothing about it.
    expect(within(panelAt(1)).queryByTestId("error-envelope")).toBeNull();
    expect(cardIn(1)).toBeNull();
    expect(
      (within(panelAt(1)).getByTestId("key-1-api-key") as HTMLInputElement).value,
    ).toBe("AK_LIVE_1");
  });

  it("the deadline path records EXACTLY ONE wizard_error, on this step's own funnel step", async () => {
    // ⚠️ ITS OWN CASE, deliberately. Both must be able to red INDEPENDENTLY: an
    // envelope assertion that throws first would hide a funnel still reporting
    // SERVICE_UNREACHABLE, and the funnel is what an operator reads to decide
    // whether the seam is healthy. The step name is the COMPOSITE one — merging
    // it into `connect_key` is what made the multi-key path invisible before.
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    await twoCcxtPanels();
    validate(0);
    await advance(DEFAULT_DEADLINE_TICK_MS);

    expect(wizardErrorCalls()).toEqual([
      {
        wizard_session_id: SESSION,
        step: "connect_key_multi",
        code: "SEAM_DEADLINE_EXCEEDED",
      },
    ]);
  });

  it("⭐ the deadline verdict tells the user their key details are still on the page", async () => {
    // ⛔ THE UNPAID GATE, PAID AT THIS SURFACE TOO. That reassurance bullet
    // declares REQUIRES_CONNECT_SURFACE and ABSENCE SUPPRESSES it, so a step that
    // emits this code without passing `surface: "connect"` renders an envelope
    // that is silent about the credentials the user just spent two minutes
    // typing — the worst outcome this phase can produce, and a silent one.
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    await twoCcxtPanels();
    validate(0);
    await advance(DEFAULT_DEADLINE_TICK_MS);

    expect(within(panelAt(0)).getByTestId("error-envelope")).toHaveTextContent(
      "Your key details are still on this page.",
    );
  });

  it("[213 (c) supersedes] ⭐ a serialized member's failure never offers a remedy that presupposes another venue (D-17) — a rehydrated MT5 member shows its venue name and the Remove control, and offers no remedy naming another exchange", async () => {
    // A legacy composite saved before decision (c) can still carry an MT5 member.
    // The user must see which key it is and be able to remove it; the old D-17
    // property (never tell a broker-account user to "switch to a different
    // exchange") still holds for what that panel shows.
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/members")) {
          return jsonResponse(
            {
              ok: true,
              members: [
                {
                  seq: 1,
                  api_key_id: API_KEY_ID,
                  exchange: "mt5",
                  nickname: null,
                  window_start: "2025-08-03",
                  window_end: null,
                  verified: true,
                },
              ],
            },
            200,
          );
        }
        return jsonResponse({}, 200);
      },
    );
    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("key-0-summary")).toBeInTheDocument(),
    );

    expect(
      screen.getByTestId("key-0-summary").firstElementChild!.textContent!.trim(),
    ).toBe("MT5");
    expect(screen.getByTestId("key-0-remove")).toBeInTheDocument();
    expect(screen.queryByTestId("error-envelope")).toBeNull();
    expect(
      document.body,
      "an unwinnable remedy reached a venue that IS the user's account",
    ).not.toHaveTextContent("switch to a different exchange");
  });

  it("the panel's busy label stays ASCII `Validating...` for the whole wait", async () => {
    // ⚠️ SWEPT BACKWARD against `e2e/` — the busy label is read by a Playwright
    // assertion (`getByRole("button", { name: /Validating/i })`), which needs the
    // button MOUNTED and still reading it. The wait card renders BESIDE it, never
    // instead of it, and the spelling stays ASCII (D-21, and this file's own
    // recorded decision at the top).
    // re-seated onto ccxt panels: Phase 213 decision (c) removes MT5 member panels
    await twoCcxtPanels();
    validate(0);

    // 1 s, then 12 s (40%), then 23 s (the slow rung's tick): all inside 30 s.
    for (const step of [
      TICK_MS,
      DEFAULT_BUDGET_MS * 0.4 - TICK_MS,
      DEFAULT_SLOW_RUNG_TICK_MS - DEFAULT_BUDGET_MS * 0.4,
    ]) {
      await advance(step);
      const button = within(panelAt(0)).getByTestId("key-0-validate");
      expect(button).toBeInTheDocument();
      expect(button).toHaveTextContent(BUSY_LABEL);
      expect(button).toBeDisabled();
    }
    expect(cardIn(0)!.textContent).not.toContain("…");
  });

  it("a validating panel reports aria-busy and drops it afterwards", async () => {
    await twoCcxtPanels();
    validate(0);
    await advance(TICK_MS);
    expect(panelAt(0).getAttribute("aria-busy")).toBe("true");

    await advance(DEFAULT_BUDGET_MS * 0.4);
    fireEvent.click(within(panelAt(0)).getByRole("button", { name: STOP_WAITING }));
    await advance(0);

    // Absent, not `"false"` — the attribute's absence and its false value are
    // the same state to AT, and one of the two is noise.
    expect(panelAt(0).getAttribute("aria-busy")).toBeNull();
  });

  it("⭐ CR-04 THE REAL PATH: '+ Add another key window' mid-validate cannot advance the wizard", async () => {
    // ⭐ 153.4 review CR-04, driven end to end through the interaction that makes
    // it reachable. The footer control is NOT disabled while State A's validate
    // is in flight: clicking it runs `enterMulti`, which unmounts `ConnectKeyStep`
    // with its request still on the wire and its client deadline cleared by the
    // same effect cleanup. Up to two minutes later the dead closure called
    // `onSuccess`, advancing the wizard past connect_key with a SINGLE-KEY
    // strategy — discarding the two member panels the user has been filling in
    // ever since.
    //
    // The fetch here deliberately IGNORES its signal, so this case tests the
    // mounted-guard rather than the abort.
    let resolveFetch!: (res: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise<Response>((resolve) => (resolveFetch = resolve)),
    );
    vi.resetModules();
    const { MultiKeyConnectStep: Fresh } = await import("./MultiKeyConnectStep");
    const onSuccess = vi.fn();
    render(<Fresh wizardSessionId={SESSION} onSuccess={onSuccess} />);

    // State A: fill and submit the single-key form.
    fireEvent.change(screen.getByPlaceholderText("Paste the read-only key"), {
      target: { value: "AK_LIVE_xxx" },
    });
    fireEvent.change(screen.getByPlaceholderText("Paste the secret"), {
      target: { value: "SECRET_xxx" },
    });
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId("wizard-connect-submit"));
    await advance(TICK_MS);

    // The user goes multi-key mid-wait. State B mounts; State A is gone.
    fireEvent.click(screen.getByTestId("multi-add-key"));
    await advance(0);
    expect(screen.getByTestId("multi-key-list")).toBeInTheDocument();

    // …and only THEN does the abandoned single-key request answer 200.
    resolveFetch(
      jsonResponse({ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }, 200),
    );
    await advance(0);

    expect(
      onSuccess,
      "the abandoned single-key request advanced the wizard past connect_key " +
        "with a single-key strategy, discarding the member panels the user " +
        "switched modes to build.",
    ).not.toHaveBeenCalled();
    // The user is still where they chose to be.
    expect(screen.getByTestId("multi-key-list")).toBeInTheDocument();
    expect(screen.getByTestId("key-panel-0")).toBeInTheDocument();
  });

  it("⭐ unmounting the step aborts EVERY panel's in-flight request", async () => {
    // ⭐ 153.4 review CR-04, this step's own half. The interval effect's cleanup
    // clears the tick — which is the ONLY thing enforcing a client deadline on
    // these requests — but never walked `abortControllersRef`, so an unmounted
    // step left N credential-carrying POSTs running with no bound at all. That is
    // exactly the property the interval's docblock claims is closed.
    const { signals } = await twoCcxtPanels();
    validate(0);
    validate(1);
    await advance(TICK_MS);
    expect(signals[0]?.aborted).toBe(false);
    expect(signals[1]?.aborted).toBe(false);

    cleanup();
    await advance(0);

    expect(
      signals[0]?.aborted,
      "a panel's request survived the step's unmount, with the deadline timer " +
        "torn down by the same cleanup — nothing bounds it now.",
    ).toBe(true);
    expect(signals[1]?.aborted).toBe(true);
    // ⛔ And no funnel noise: leaving is a user action, not N seam failures.
    expect(wizardErrorCalls()).toEqual([]);
  });

  /**
   * Every `[wizard:MultiKeyConnectStep]` line this render wrote.
   *
   * The `SERVICE_UNREACHABLE` arm — the one an abort falls into when its reason
   * is missing — is the ONLY site in this component that logs under that prefix,
   * so a non-empty list means the abort was classified as a transport failure.
   * Filtered rather than asserted on the whole spy: React writes its own
   * `console.error` warnings and those are not this test's subject.
   */
  function stepErrorLogs(spy: { mock: { calls: unknown[][] } }): unknown[][] {
    return spy.mock.calls.filter((c) =>
      String(c[0]).includes("[wizard:MultiKeyConnectStep]"),
    );
  }

  /** Remove the panel at `index`, clicking through the confirm if one appears. */
  function removePanel(index: number) {
    fireEvent.click(within(panelAt(index)).getByTestId(`key-${index}-remove`));
    const confirm = within(panelAt(index)).queryByTestId(
      `key-${index}-remove-confirm`,
    );
    if (confirm) fireEvent.click(confirm);
  }

  /**
   * Phase 163 / SEC-06 — REMOVING A PANEL MID-VALIDATE MUST ABORT ITS POST.
   *
   * `doRemove` dropped the panel and left its credential-carrying
   * `POST /api/strategies/composite/add-key` on the wire — the last reachable
   * counter-example to the interval docblock's "no request can hold this tab open
   * forever", since removing the panel also recomputes `anyValidating` to false
   * and clears the one interval that was bounding it. It was recorded as a
   * deliberate deferral (153.4 review WR-03); SEC-06 overrides that, and the
   * comment recording the deferral is rewritten in the same commit.
   *
   * ⚠️ THE HONEST BOUND, unchanged and restated because the fix invites the wrong
   * reading: this aborts the BROWSER's listening, not the server's working.
   * `composite/add-key` runs validateKey → encryptKey → the add RPC and reads no
   * `request.signal`, so the key may still be stored. Nothing here claims
   * otherwise. Server-side cancellation is a recorded non-goal owned elsewhere.
   *
   * MUTATIONS, all four RUN on 2026-08-26, none of them caught by another's case:
   *  1. "no abort" — delete the `controller.abort()` from `doRemove`. Observed:
   *     case 1 RED (`signals[0]?.aborted` false, expected true) and case 3 RED.
   *  2. "abort everything" — abort every entry in `abortControllersRef` instead of
   *     the removed panel's. Observed: case 1's sibling assertion RED.
   *  3. "reason omitted" — drop the `abortReasonsRef.set(p.id, "user")`, so the
   *     catch cannot tell a user's choice from an outage. Observed: case 1 RED on
   *     `wizardErrorCalls()` with a `SERVICE_UNREACHABLE` entry, plus the log
   *     assertion. This is T-163-22 — one healthy removal landing in the seam
   *     funnel as a failure.
   *  4. "eager map cleanup" — ALSO delete both ref-map entries inside `doRemove`,
   *     as the plan sketched. Observed: identical RED to mutation 3, and for the
   *     same reason — the reason entry is read by the catch a microtask LATER, so
   *     deleting it synchronously is indistinguishable from never writing it. The
   *     validate's own `finally` already deletes both entries on every outcome,
   *     abort included, so the cleanup was never missing. Recorded as a deviation
   *     in 163-08-SUMMARY.md. ⚠️ Only the RED is measured here; that the `finally`
   *     collects the entries is read from that block — a stale map entry has no
   *     observable behaviour a test could assert on.
   */
  it("⭐ [163 / SEC-06] removing a panel mid-validate aborts ITS credential-carrying POST", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { signals } = await twoCcxtPanels();
    validate(0);
    validate(1);
    await advance(TICK_MS);
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(false);

    removePanel(0);
    await advance(0);

    // ⭐ THE REQUEST ACTUALLY STOPPED. Every other observable here is local state
    // and looks identical while the POST — carrying api_key, api_secret and
    // passphrase — runs on for a panel the user has deleted.
    expect(
      signals[0]?.aborted,
      "the removed panel's in-flight request was not aborted. Its POST carries " +
        "the user's credentials and now has no client bound at all: removing " +
        "the panel also cleared the one interval that was enforcing a deadline.",
    ).toBe(true);
    // ⭐ AND ONLY THAT ONE. Only the negative assertion catches an over-broad
    // abort, which is what a map keyed by anything but the panel id produces.
    expect(
      signals[1]?.aborted,
      "removing one panel aborted a SIBLING panel's request. That user made no " +
        "such choice, and their check is gone with no error.",
    ).toBe(false);
    // ⭐ AND THE FUNNEL AGREES WITH THE SCREEN. A removal is a USER action, so
    // the reason must be "user" — not "deadline", and not absent (which falls
    // into the SERVICE_UNREACHABLE arm). One healthy removal must not read as a
    // seam failure to whoever is deciding whether the venue is broken.
    expect(wizardErrorCalls()).toEqual([]);
    expect(stepErrorLogs(errorSpy)).toEqual([]);
    // The panel is gone and the survivor is still waiting.
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(1);
    expect(cardIn(0)).not.toBeNull();
  });

  it("⭐ [163 / SEC-06] removing a DIFFERENT panel leaves the validating one on the wire", async () => {
    // The identity invariant's other half. An abort that fires for the removal of
    // ANY panel — or one resolved from a stale list — cancels a credential POST
    // its owner never asked to cancel, which is strictly worse than the gap it
    // was meant to close.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { signals } = await twoCcxtPanels();
    validate(1);
    await advance(TICK_MS);
    expect(signals).toHaveLength(1);

    // Panel 0 was filled but never validated, so it still confirms before going.
    removePanel(0);
    await advance(0);

    expect(
      signals[0]?.aborted,
      "removing an idle panel aborted a DIFFERENT panel's in-flight validate.",
    ).toBe(false);
    expect(wizardErrorCalls()).toEqual([]);
    expect(stepErrorLogs(errorSpy)).toEqual([]);
    // The survivor moved from index 1 to index 0 and is still waiting there.
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(1);
    expect(cardIn(0)).not.toBeNull();
  });

  it("⭐ [163 / SEC-06] a REORDERED panel's removal aborts the request IT started", async () => {
    // ⭐ THE CASE THAT CATCHES A POSITION-RESOLVED ABORT. `onMove` reorders
    // panels, so the index a validate was launched from is not the index its
    // removal is clicked from. Resolve the panel from a stale list and this
    // either aborts nothing or aborts the sibling.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { signals } = await twoCcxtPanels();
    validate(0);
    await advance(TICK_MS);
    expect(signals).toHaveLength(1);

    // Panel 0 becomes panel 1; its card travels with it.
    fireEvent.click(within(panelAt(0)).getByTestId("key-0-move-down"));
    await advance(0);
    expect(cardIn(1)).not.toBeNull();
    expect(cardIn(0)).toBeNull();

    removePanel(1);
    await advance(0);

    expect(
      signals[0]?.aborted,
      "the moved panel's removal did not abort the request that panel started. " +
        "A panel resolved by position cannot survive a reorder.",
    ).toBe(true);
    expect(wizardErrorCalls()).toEqual([]);
    expect(stepErrorLogs(errorSpy)).toEqual([]);
    expect(screen.getAllByTestId(/^key-panel-/)).toHaveLength(1);
  });

  it("the FAST path is unchanged: no card, no cancelled line, the panel collapses to its summary", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
        200,
      ),
    );
    await renderFresh();
    enterMulti();
    fillCredentials(1);
    fillWindow(1, "2024-06-01");
    vi.useFakeTimers();
    validate(1);
    await advance(0);

    expect(screen.getByTestId("key-1-summary")).toBeInTheDocument();
    // Time passing after a finished request changes nothing — the wait was torn
    // down with the request, not left to expire.
    await advance(SERIALIZED_DEADLINE_MS + 1);
    expect(screen.queryByTestId("validate-wait-card")).toBeNull();
    expect(screen.queryByTestId("key-1-wait-cancelled")).toBeNull();
    expect(wizardErrorCalls()).toEqual([]);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * 164.6.5-07 / D-14 (task 2/3) — EACH ENVELOPE SHOWS THE ID OF THE REQUEST
 * THAT PRODUCED IT, NOT THE PAGE-LOAD ID.
 *
 * MultiKeyConnectStep builds envelopes at SEVERAL sites, driven by DIFFERENT
 * requests: each panel's own add-key validate, the step-level Continue
 * (set-members), and the mount-time rehydration (composite/members GET). A
 * single component-wide id would recreate the defect one level down — one
 * value covering several distinct failures. Each site is tested against the
 * id its OWN request sent, never a shared/page-load fallback.
 *
 * ⚠️ ASSERT ON THE ID THE ENVELOPE ACTUALLY CARRIES, not a mock's call count.
 * ═══════════════════════════════════════════════════════════════════════════
 */
describe("[164.6.5-07 / D-14] MultiKeyConnectStep — each envelope shows its OWN request's id", () => {
  beforeEach(() => {
    trackMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("panel validate: the panel's envelope carries the id sent on THAT panel's add-key request", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/add-key")) {
          return jsonResponse({ code: "TOTALLY_MADE_UP" }, 500);
        }
        return jsonResponse({}, 200);
      });
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    const panel0 = screen.getByTestId("key-panel-0");
    fireEvent.change(within(panel0).getByTestId("key-0-api-key"), {
      target: { value: "AK_0" },
    });
    fireEvent.change(within(panel0).getByTestId("key-0-api-secret"), {
      target: { value: "SECRET_0" },
    });
    fireEvent.change(within(panel0).getByTestId("key-0-window-start"), {
      target: { value: "2024-01-01" },
    });
    fireEvent.click(within(panel0).getByTestId("key-0-validate"));

    const envelope = await within(panel0).findByTestId("error-envelope");
    const call = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/add-key"),
    )!;
    const sentId = new Headers((call[1] as RequestInit).headers).get(
      "X-Correlation-Id",
    );
    expect(sentId).toMatch(/^wizard:[0-9a-f-]{36}$/);
    expect(within(envelope).getByText(sentId!)).toBeInTheDocument();
  });

  it("continue: the step-level envelope carries the id sent on the set-members request, not a panel's add-key id", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("composite/add-key")) {
          return jsonResponse(
            { ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID },
            200,
          );
        }
        if (url.includes("composite/set-members")) {
          return jsonResponse({ code: "UNKNOWN" }, 500);
        }
        return jsonResponse({}, 200);
      });
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));

    async function validatePanel(idx: number, start: string, end: string) {
      const panel = screen.getByTestId(`key-panel-${idx}`);
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-key`), {
        target: { value: `AK_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-api-secret`), {
        target: { value: `SECRET_${idx}` },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-start`), {
        target: { value: start },
      });
      fireEvent.change(within(panel).getByTestId(`key-${idx}-window-end`), {
        target: { value: end },
      });
      fireEvent.click(within(panel).getByTestId(`key-${idx}-validate`));
      await waitFor(() =>
        expect(screen.getByTestId(`key-${idx}-summary`)).toBeInTheDocument(),
      );
    }
    await validatePanel(0, "2024-01-01", "2024-06-01");
    await validatePanel(1, "2024-06-01", "2024-09-01");

    fireEvent.click(screen.getByTestId("multi-continue"));
    const envelope = await screen.findByTestId("error-envelope");

    const setMembersCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/set-members"),
    )!;
    const sentId = new Headers(
      (setMembersCall[1] as RequestInit).headers,
    ).get("X-Correlation-Id");
    expect(sentId).toMatch(/^wizard:[0-9a-f-]{36}$/);
    expect(within(envelope).getByText(sentId!)).toBeInTheDocument();

    // NEGATIVE half: the two add-key calls sent their OWN (different) ids —
    // the continue envelope must show NEITHER of them.
    const addKeyCalls = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes("composite/add-key"),
    );
    for (const c of addKeyCalls) {
      const addKeyId = new Headers((c[1] as RequestInit).headers).get(
        "X-Correlation-Id",
      );
      expect(addKeyId).not.toBe(sentId);
    }
  });

  it("rehydration: the WIZARD_KEYS_LOAD_FAILED envelope carries the id sent on the composite/members GET", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes("composite/members")) {
          return jsonResponse({}, 500);
        }
        return jsonResponse({}, 200);
      });

    render(
      <MultiKeyConnectStep
        wizardSessionId={SESSION}
        onSuccess={vi.fn()}
        draftStrategyId={STRATEGY_ID}
      />,
    );

    const err = await screen.findByTestId("rehydrate-error");
    const envelope = within(err).getByTestId("error-envelope");

    const membersCall = fetchSpy.mock.calls.find((c) =>
      String(c[0]).includes("composite/members"),
    )!;
    const sentId = new Headers((membersCall[1] as RequestInit).headers).get(
      "X-Correlation-Id",
    );
    expect(sentId).toMatch(/^wizard:[0-9a-f-]{36}$/);
    expect(within(envelope).getByText(sentId!)).toBeInTheDocument();
  });
});

/**
 * 164.6.6.3.5 DOMAINONE plan 06 / S10 — the multi-key trust panel carries the
 * same contact pointer as ConnectKeyStep's, and the envelopes it renders pass the
 * draft id it already holds (D-02).
 */
describe("[DOMAINONE S10] MultiKeyConnectStep — trust panel security contact", () => {
  it("renders the pointer sentence with a security-topic new-tab link and no address", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const dt = screen.getByText("Security contact");
    const dd = dt.nextElementSibling as HTMLElement;
    expect(dd.textContent).toBe(
      "Questions? Use the contact form (opens in a new tab); we reply within one business day.",
    );
    const link = dd.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/contact?topic=security");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(dd.textContent).not.toMatch(/@/);
  });
});

/**
 * 200 MANAGERKEYS plan 02 / D-14 — the "What we store" atom is the ONE shared
 * key-storage sentence and a link to /security#key-handling, and the atom that
 * restated who can decrypt is gone. The sentence is typed here as a literal (oracle
 * independence: a drift in the shared constant fails this test, not passes with it).
 */
describe("[200-02 D-14] MultiKeyConnectStep — trust panel key storage", () => {
  it("renders the shared sentence with a link to /security#key-handling and no mechanism name", () => {
    render(<MultiKeyConnectStep wizardSessionId={SESSION} onSuccess={vi.fn()} />);
    fireEvent.click(screen.getByTestId("multi-add-key"));
    const dd = screen.getByText("What we store").nextElementSibling as HTMLElement;
    expect((dd.textContent ?? "").replace(/\s+/g, " ")).toBe(
      "We store your read-only API key encrypted, under a data key of its own, and only our analytics service can decrypt it. How we store keys.",
    );
    const link = dd.querySelector("a")!;
    expect(link.textContent).toBe("How we store keys");
    expect(link.getAttribute("href")).toBe("/security#key-handling");
    expect(screen.queryByText("Who can decrypt")).toBeNull();
    expect(document.body.textContent).not.toMatch(/AES-256|Supabase Vault|KEK/);
  });
});
