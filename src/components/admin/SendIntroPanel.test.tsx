import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { SendIntroPanel } from "./SendIntroPanel";
import type { CandidateRow } from "@/components/admin/AllocatorMatchQueue";

/**
 * M-0388 / M-0389 (audit-2026-05-07) — SendIntroPanel submit guards +
 * holdings fetch/state.
 *
 * SendIntroPanel.tsx wires the Phase 5 D-20c Option A flow: it fetches the
 * allocator's current holdings on mount, filters out the candidate
 * strategy itself, defaults to the top-weight holding, and HARD-BLOCKS
 * submit when there are no holdings (no underperformer reference). It also
 * has a was_already_sent path where the API returns 200 but the panel must
 * surface an error instead of calling onSuccess.
 *
 * These tests pin:
 *   M-0388 — note-empty / originalStrategyId-empty / holdings-empty submit
 *            guards + was_already_sent NOT treated as success.
 *   M-0389 — holdings fetch failure → error banner; self-strategy filtering
 *            dropping the only holding → empty-banner block; the POST body
 *            actually includes original_strategy_id.
 */

const ALLOCATOR_ID = "11111111-1111-4111-8111-111111111111";
const CANDIDATE_STRATEGY_ID = "22222222-2222-4222-8222-222222222222";

const CANDIDATE: CandidateRow = {
  id: "cand-1",
  strategy_id: CANDIDATE_STRATEGY_ID,
  score: 0.9,
  score_breakdown: {},
  reasons: ["Strong Sharpe lift", "Low correlation with book"],
  rank: 1,
  exclusion_reason: null,
  exclusion_provenance: null,
  strategies: {
    id: CANDIDATE_STRATEGY_ID,
    name: "Candidate Strategy",
    codename: "Falcon",
    disclosure_tier: "institutional",
    status: null,
    strategy_types: ["trend"],
    supported_exchanges: ["binance"],
    aum: 1_000_000,
    max_capacity: 5_000_000,
    user_id: "user-x",
  },
  analytics: null,
};

type Holding = { id: string; name: string };

/**
 * Install a URL-routing fetch mock. `holdings` is the array returned by the
 * holdings GET; `holdingsFail` makes that GET return 500. `sendResponse`
 * configures the POST /send-intro response.
 */
function installRoutedFetch(opts: {
  holdings?: Holding[];
  holdingsFail?: boolean;
  sendResponse?: { ok?: boolean; body?: Record<string, unknown> };
}) {
  const mock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    void _init;
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/holdings")) {
      if (opts.holdingsFail) {
        return { ok: false, status: 500, json: async () => ({}) } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ holdings: opts.holdings ?? [] }),
      } as Response;
    }
    if (url.includes("/send-intro")) {
      const r = opts.sendResponse ?? { ok: true, body: {} };
      return {
        ok: r.ok ?? true,
        status: r.ok === false ? 400 : 200,
        json: async () => r.body ?? {},
      } as Response;
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", mock as unknown as typeof fetch);
  return mock;
}

function renderPanel(overrides: Partial<React.ComponentProps<typeof SendIntroPanel>> = {}) {
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  render(
    <SendIntroPanel
      allocatorId={ALLOCATOR_ID}
      candidate={CANDIDATE}
      alreadySent={false}
      onClose={onClose}
      onSuccess={onSuccess}
      {...overrides}
    />,
  );
  return { onSuccess, onClose };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SendIntroPanel — submit guards (M-0388)", () => {
  it("hard-blocks submit when the allocator has no holdings (button disabled, no POST)", async () => {
    const mock = installRoutedFetch({ holdings: [] });
    renderPanel();
    // Wait for the empty-holdings banner that signals holdings resolved to [].
    await screen.findByText("Cannot send intro");
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    expect((sendBtn as HTMLButtonElement).disabled).toBe(true);
    // Only the holdings GET should have fired — never the send-intro POST.
    const postCalls = mock.mock.calls.filter((c) =>
      String(c[0]).includes("/send-intro"),
    );
    expect(postCalls.length).toBe(0);
  });

  it("blocks submit when the note is trimmed-empty", async () => {
    // A candidate with a whitespace-only first reason so the note defaults blank.
    const blankNoteCandidate: CandidateRow = { ...CANDIDATE, reasons: ["   "] };
    installRoutedFetch({ holdings: [{ id: "h1", name: "Old Strat" }] });
    render(
      <SendIntroPanel
        allocatorId={ALLOCATOR_ID}
        candidate={blankNoteCandidate}
        alreadySent={false}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    // Wait for holdings to load (select appears).
    await screen.findByRole("combobox");
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    // note.trim() is empty → canSubmit false.
    expect((sendBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("does NOT treat a was_already_sent:true response as success", async () => {
    const mock = installRoutedFetch({
      holdings: [{ id: "h1", name: "Old Strat" }],
      sendResponse: { ok: true, body: { was_already_sent: true } },
    });
    const { onSuccess } = renderPanel();
    await screen.findByRole("combobox");
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    expect((sendBtn as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      fireEvent.click(sendBtn);
    });
    await screen.findByText(/already exists for this allocator/i);
    expect(onSuccess).not.toHaveBeenCalled();
    // The POST did fire (200), but success was suppressed.
    expect(
      mock.mock.calls.some((c) => String(c[0]).includes("/send-intro")),
    ).toBe(true);
  });
});

describe("SendIntroPanel — a stored introduction that needs follow-up", () => {
  it.each([
    ["no mail provider", { email_configured: false }, /^Intro recorded\. No email went out, so tell the allocator and the manager yourself\.$/, true],
    ["a missing audit record", { email_configured: true, audit_warning: "Add the audit entry by hand." }, /^Add the audit entry by hand\.$/, false],
    ["both", { email_configured: false, audit_warning: "Add the audit entry by hand." }, /^Add the audit entry by hand\. Intro recorded\. No email went out/, true],
  ])("%s is shown, and closing then refreshes the queue", async (_label, body, text, noEmail) => {
    // WHY: closing at once would read as "sent" while nobody has heard of it.
    installRoutedFetch({ holdings: [{ id: "h1", name: "Old Strat" }], sendResponse: { ok: true, body } });
    const { onSuccess, onClose } = renderPanel();
    await screen.findByRole("combobox");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send intro/i }));
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(text));
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /send intro/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(noEmail);
    expect(onClose).not.toHaveBeenCalled();
  });

  async function send() {
    await screen.findByRole("combobox");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send intro/i }));
    });
  }

  it.each([
    ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
    ["Esc", () => fireEvent(screen.getByRole("dialog"), new Event("close"))],
  ])("%s after a notice refreshes the queue like Done", async (_label, close) => {
    installRoutedFetch({
      holdings: [{ id: "h1", name: "Old Strat" }],
      sendResponse: { ok: true, body: { email_configured: false } },
    });
    const { onSuccess, onClose } = renderPanel();
    // The region is there before its text, or a screen reader misses the text.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await send();
    close();
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closing after an answer that did not say 'stored' still refreshes the queue", async () => {
    installRoutedFetch({
      holdings: [{ id: "h1", name: "Old Strat" }],
      sendResponse: { ok: true, body: { was_already_sent: true } },
    });
    const { onSuccess, onClose } = renderPanel();
    await send();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("cannot be closed while it sends, and closes without a refresh before that", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes("/send-intro")
        ? new Promise<Response>(() => {})
        : ({ ok: true, status: 200, json: async () => ({ holdings: [{ id: "h1", name: "Old Strat" }] }) } as Response)));
    const { onSuccess, onClose } = renderPanel();
    await screen.findByRole("combobox");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    await send();
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    fireEvent(screen.getByRole("dialog"), new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe("SendIntroPanel — holdings fetch/state (M-0389)", () => {
  it("surfaces an error banner when the holdings fetch fails (500)", async () => {
    installRoutedFetch({ holdingsFail: true });
    renderPanel();
    await screen.findByText(/Failed to load holdings/i);
    // With an error and no holdings list, submit is gated (holdingsLoading
    // is false but originalStrategyId stays empty).
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    expect((sendBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("does NOT claim 'no holdings' when the fetch fails (H-0359 — failure ≠ empty)", async () => {
    // A transient backend error (500) must surface as a load FAILURE, never as
    // the definitive business fact "this allocator has no current holdings".
    // Before the fix the catch block called setHoldings([]), which flipped
    // holdingsEmpty true and rendered the loud red "Cannot send intro" banner —
    // misleading the admin into thinking the portfolio was genuinely empty.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installRoutedFetch({ holdingsFail: true });
    renderPanel();
    // The inline load-failure message is shown…
    await screen.findByText(/Failed to load holdings/i);
    // …but the empty-portfolio banner and its body copy must NOT appear: we
    // could not reach the server, so we cannot assert the allocator is empty.
    expect(screen.queryByText("Cannot send intro")).toBeNull();
    expect(
      screen.queryByText(/Allocator has no current holdings/i),
    ).toBeNull();
    // The swallowed failure must be observable in logs (loud-fail discipline).
    expect(errSpy).toHaveBeenCalledWith(
      "[SendIntroPanel] holdings load failed",
      expect.anything(),
    );
    errSpy.mockRestore();
  });

  it("filters out the candidate strategy itself — only holding == candidate yields the empty block", async () => {
    const mock = installRoutedFetch({
      // The single holding IS the candidate strategy; after self-filter the
      // list is empty and submit must be blocked.
      holdings: [{ id: CANDIDATE_STRATEGY_ID, name: "Self" }],
    });
    renderPanel();
    await screen.findByText("Cannot send intro");
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    expect((sendBtn as HTMLButtonElement).disabled).toBe(true);
    expect(
      mock.mock.calls.filter((c) => String(c[0]).includes("/send-intro")).length,
    ).toBe(0);
  });

  it("includes original_strategy_id (the default top-weight holding) in the POST body", async () => {
    const mock = installRoutedFetch({
      holdings: [
        { id: "top-weight", name: "Top Weight Holding" },
        { id: "second", name: "Second Holding" },
      ],
      sendResponse: { ok: true, body: {} },
    });
    const { onSuccess } = renderPanel();
    await screen.findByRole("combobox");
    const sendBtn = screen.getByRole("button", { name: /send intro/i });
    await act(async () => {
      fireEvent.click(sendBtn);
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const postCall = mock.mock.calls.find((c) =>
      String(c[0]).includes("/send-intro"),
    );
    expect(postCall).toBeTruthy();
    const init = postCall![1] as RequestInit;
    const parsed = JSON.parse(init.body as string);
    // Default selection is the FIRST holding (top weight per route order).
    expect(parsed.original_strategy_id).toBe("top-weight");
    expect(parsed.strategy_id).toBe(CANDIDATE_STRATEGY_ID);
    expect(parsed.allocator_id).toBe(ALLOCATOR_ID);
  });
});

/**
 * Phase 201 plan 20 (D-04, D-08) - the empty-holdings copy says "allocation", not "portfolio".
 * WHY: staff read this to a founder on a call; the allocator's own word has to be the one used.
 */
describe("SendIntroPanel - empty holdings copy (D-04)", () => {
  it("reads 'start an allocation' and 'No current holdings in this allocation.'", async () => {
    installRoutedFetch({ holdings: [{ id: CANDIDATE_STRATEGY_ID, name: "Self" }] });
    renderPanel();
    await screen.findByText("Cannot send intro");
    expect(
      screen.getByText(
        "Allocator has no current holdings \u2014 cannot send intro without an underperformer reference. Have them start an allocation first, or record at least one position.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No current holdings in this allocation.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/portfolio/i);
  });
});

// Phase 311 D-09: a recorded intro is not a sent message. Without a sender no
// mail ever went out, also when the first answer was lost.
describe("SendIntroPanel - an intro that is already recorded", () => {
  it("a repeat without a mail sender tells the admin to tell both sides", async () => {
    installRoutedFetch({
      holdings: [{ id: "h1", name: "Old Strat" }],
      sendResponse: {
        ok: true,
        body: { was_already_sent: true, email_configured: false },
      },
    });
    const { onSuccess } = renderPanel();
    await screen.findByRole("combobox");
    fireEvent.click(screen.getByRole("button", { name: /send intro/i }));
    await screen.findByText(
      "This intro is already recorded, but no email went out for it. Tell the allocator and the manager yourself.",
    );
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("the banner says recorded, never sent", async () => {
    installRoutedFetch({ holdings: [{ id: "h1", name: "Old Strat" }] });
    renderPanel({ alreadySent: true });
    await screen.findByRole("combobox");
    expect(screen.getByText("Intro already recorded")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/already sent/i);
  });
});
