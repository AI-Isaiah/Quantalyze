import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

import { AlertBanner } from "./AlertBanner";

// ---------------------------------------------------------------------------
// Phase 199 plan 05 (ROUTE-11, D-04). The alerts-check failure is a read_failure
// degrade warning: it says what failed AND what to do (A-RELOAD), and renders its
// words from the registry. Why this test exists: before 199-05 the line read only
// "Couldn't verify critical alerts." and named no action, so a reader could not tell
// a transient failure from "no alerts". Expected strings are typed by hand.
// ---------------------------------------------------------------------------

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(response: { ok: boolean; status: number; body?: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: response.ok,
      status: response.status,
      json: async () => response.body ?? { alerts: [] },
    })),
  );
}

describe("AlertBanner: the alerts-check failure names its action (read_failure, A-RELOAD)", () => {
  it("a 5xx reads the verify failure, then the reload action, from the registry entry", async () => {
    stubFetch({ ok: false, status: 503 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(<AlertBanner portfolioId="p1" />);
    const note = await screen.findByRole("status");
    expect(note.textContent).toBe("Couldn't verify critical alerts. Reload this page to try again.");
    // The live region is the paragraph; the registry marker sits inside it.
    expect(note.tagName).toBe("P");
    expect(container.querySelectorAll('[data-degrade-id="allocation.alerts-unverified"]')).toHaveLength(1);
  });

  // Phase 315: a 4xx or a lost network printed nothing, which reads as "no critical alerts".
  // The older rule leaned on an email the product does not send.
  it("a 4xx and a lost network say so too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch({ ok: false, status: 403 });
    const { unmount } = render(<AlertBanner portfolioId="p1" />);
    expect((await screen.findByRole("status")).textContent).toContain("Couldn't verify critical alerts.");
    unmount();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    render(<AlertBanner portfolioId="p1" />);
    expect((await screen.findByRole("status")).textContent).toContain("Couldn't verify critical alerts.");
  });

  it("a successful empty read prints nothing", async () => {
    stubFetch({ ok: true, status: 200, body: { alerts: [] } });
    const { container } = render(<AlertBanner portfolioId="p1" />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});

// Phase 315: the banner carried `hidden md:flex`, so a phone showed no critical alert at all, and
// the product sends no email that could stand in for it.
describe("AlertBanner: a critical alert is on every screen", () => {
  const ALERT = {
    id: "a1",
    portfolio_id: "p1",
    alert_type: "sync_failure",
    severity: "critical",
    message: "A key stopped syncing.",
    triggered_at: "2026-12-20T00:00:00Z",
  };

  it("neither the alert nor the failed check is hidden below a breakpoint", async () => {
    stubFetch({ ok: true, status: 200, body: { alerts: [ALERT] } });
    const { unmount } = render(<AlertBanner portfolioId="p1" />);
    const alert = await screen.findByRole("alert");
    expect(alert.className).not.toMatch(/(^|\s)(max-\w+:)?hidden(\s|$)/);
    // The message wraps, so the bar must be able to grow.
    expect(alert.style.height).toBe("");
    unmount();

    stubFetch({ ok: false, status: 503 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<AlertBanner portfolioId="p1" />);
    expect((await screen.findByRole("status")).className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });

  it("a refused acknowledge brings the alert back and says so", async () => {
    stubFetch({ ok: true, status: 200, body: { alerts: [ALERT] } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<AlertBanner portfolioId="p1" />);
    const button = await screen.findByRole("button", { name: "Acknowledge" });
    stubFetch({ ok: false, status: 500 });
    fireEvent.click(button);
    expect(
      await screen.findByText("The alert could not be acknowledged. Try again."),
    ).toBeInTheDocument();
    expect(screen.getByText("A key stopped syncing.")).toBeInTheDocument();
  });
});
