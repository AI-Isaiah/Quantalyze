import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * M-1152 (audit-2026-05-07) — StrategyActions had zero tests, so the
 * console.error logging that PR #90 added in place of a silent
 * `.catch(() => {})` was uncovered.
 *
 * The submit-for-review flow fires a fire-and-forget POST to
 * /api/admin/notify-submission. When that POST rejects, the component must
 * log "[StrategyActions] founder-submission notify failed:" rather than
 * swallowing the failure. A regression dropping that log back to a silent
 * swallow would otherwise pass unnoticed.
 *
 * Also covers the status-driven render branches (draft / pending_review /
 * published / archived) and the data-gate modal that blocks submission when
 * the strategy has neither data nor an API key.
 */

// jsdom does not implement HTMLDialogElement.showModal()/close(); the Modal
// component calls them in a useEffect when `open` flips. Stub them so the
// published/draft branches (which render a <Modal>) don't throw.
if (typeof HTMLDialogElement !== "undefined") {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
      (this as unknown as { open: boolean }).open = true;
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      (this as unknown as { open: boolean }).open = false;
    };
  }
}

const { mockUpdate, mockSelect, mockFrom, mockGetSession, mockRouterRefresh, mockRouterPush } =
  vi.hoisted(() => {
    const select = vi.fn();
    // The answer is read either on .eq() (thenable) or on .eq().select().
    const update = vi.fn(() => ({
      eq: () => ({ select, then: (ok: (v: unknown) => unknown) => select().then(ok) }),
    }));
    return {
      mockSelect: select,
      mockGetSession: vi.fn(),
      mockUpdate: update,
      mockFrom: vi.fn(() => ({ update })),
      mockRouterRefresh: vi.fn(),
      mockRouterPush: vi.fn(),
    };
  });

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: mockFrom, auth: { getSession: mockGetSession } }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRouterRefresh, push: mockRouterPush }),
}));

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

import { StrategyActions } from "./StrategyActions";

const STRATEGY_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  // Default: the supabase update resolves with no error.
  mockSelect.mockResolvedValue({ data: [{ id: STRATEGY_ID }], error: null });
  mockGetSession.mockResolvedValue({ data: { session: {} } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("<StrategyActions> — M-1152", () => {
  it("logs '[StrategyActions] founder-submission notify failed:' when the notify POST rejects", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // Notify POST rejects → catch handler must log, not swallow.
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockRejectedValue(new Error("boom"));

    render(
      <StrategyActions
        strategyId={STRATEGY_ID}
        status="draft"
        hasData={true}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

    // The status update fires first…
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        status: "pending_review",
        review_note: null,
      }),
    );
    // …then the fire-and-forget notify POST.
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/admin/notify-submission",
        expect.objectContaining({ method: "POST" }),
      ),
    );

    // The rejection must surface through console.error with the tagged prefix.
    await waitFor(() => {
      const logged = errorSpy.mock.calls.some(
        (call) =>
          typeof call[0] === "string" &&
          call[0].includes(
            "[StrategyActions] founder-submission notify failed:",
          ),
      );
      expect(logged).toBe(true);
    });
  });

  it("does NOT log an error when the notify POST resolves", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    render(
      <StrategyActions
        strategyId={STRATEGY_ID}
        status="draft"
        hasApiKey={true}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

    await waitFor(() => expect(mockRouterRefresh).toHaveBeenCalled());

    const logged = errorSpy.mock.calls.some(
      (call) =>
        typeof call[0] === "string" &&
        call[0].includes("[StrategyActions] founder-submission notify failed:"),
    );
    expect(logged).toBe(false);
  });

  it("blocks submission and shows the data-gate modal when there is no data and no API key", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");

    render(
      <StrategyActions
        strategyId={STRATEGY_ID}
        status="draft"
        hasData={false}
        hasApiKey={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

    // Gate copy appears; no status update and no notify POST fire.
    expect(
      await screen.findByText(/Before submitting your strategy for review/i),
    ).toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders nothing for pending_review status", () => {
    const { container } = render(
      <StrategyActions strategyId={STRATEGY_ID} status="pending_review" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders an Archive button for published status", () => {
    render(<StrategyActions strategyId={STRATEGY_ID} status="published" />);
    expect(screen.getByRole("button", { name: "Archive" })).toBeInTheDocument();
  });

  // The nightly cleanup deletes an old wizard draft (source 'wizard', status 'draft', no review note), so a client
  // write of status 'draft' put a once-published strategy in line for deletion. An archived one goes to review instead.
  it("sends an archived strategy to review, never back to a draft and never straight to published", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(new Response());
    // No key and no data flag, as for a composite: it was published before, so nothing is asked for again.
    render(<StrategyActions strategyId={STRATEGY_ID} status="archived" />);

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls).toEqual([[{ status: "pending_review", review_note: null }]]);
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/admin/notify-submission",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(screen.queryByText("Connect your data")).not.toBeInTheDocument();
  });

  // A save that did not happen looked like one that did: the button went back to idle, and the founder was told to review.
  it.each([
    ["is refused", { data: null, error: { message: "denied" } }],
    ["changes no row", { data: [], error: null }],
  ])("says so and tells nobody when the submit %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(new Response());
    mockSelect.mockResolvedValue(answer);
    render(<StrategyActions strategyId={STRATEGY_ID} status="archived" />);

    fireEvent.click(screen.getByRole("button"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Please try again.");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockRouterRefresh).not.toHaveBeenCalled();
  });

  it("says that the person is signed out when the write failed without a session", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockSelect.mockResolvedValue({ data: [], error: null });
    mockGetSession.mockResolvedValue({ data: { session: null } });
    render(<StrategyActions strategyId={STRATEGY_ID} status="draft" hasData />);

    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("you are signed out. Sign in again");
  });

  it("does not call someone signed out when the session could not be checked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockSelect.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    mockGetSession.mockResolvedValue({ data: { session: null }, error: { message: "Failed to fetch" } });
    render(<StrategyActions strategyId={STRATEGY_ID} status="archived" />);

    fireEvent.click(screen.getByRole("button"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Please try again.");
  });

  it("keeps the archive dialog open and says so when archiving fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockSelect.mockResolvedValue({ data: null, error: { message: "denied" } });
    render(<StrategyActions strategyId={STRATEGY_ID} status="published" />);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Not saved. Please try again.");
    expect(dialog).toHaveAttribute("open");
  });

  it("says in the archive dialog how an archived strategy comes back", () => {
    render(<StrategyActions strategyId={STRATEGY_ID} status="published" />);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(
      screen.getByText(
        "This removes the strategy from discovery. It stays in your list, and you can submit it for review again.",
      ),
    ).toBeInTheDocument();
  });
});

describe("<StrategyActions> — an unanswered founder notice is reported", () => {
  it("an HTTP error from the notify route is logged, not taken for success", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 429 }));
    render(<StrategyActions strategyId={STRATEGY_ID} status="draft" hasData />);
    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));
    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        "[StrategyActions] founder-submission notify failed:",
        "HTTP 429",
      ),
    );
  });
});

describe("<StrategyActions> — the data gate states only what the product does", () => {
  it("makes no claim about interviews and sends a CSV to the page that can take one", () => {
    render(<StrategyActions strategyId={STRATEGY_ID} status="draft" />);
    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).not.toMatch(/3x|interviews|significantly/i);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Start a new strategy from a CSV" }),
    );
    expect(mockRouterPush).toHaveBeenCalledWith("/strategies/new/wizard?source=csv");
  });
});
