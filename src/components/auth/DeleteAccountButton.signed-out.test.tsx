import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeleteAccountButton } from "./DeleteAccountButton";

function submitAnswering(status: number, body: unknown) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));
  render(<DeleteAccountButton />);
  fireEvent.click(screen.getByRole("button", { name: "Request account deletion" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion request" }));
}

// PROD, 2026-12-23: a signed-out user read "Deletion request received" and nothing was recorded.
describe("DeleteAccountButton when the request is refused", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a 401 says the user is signed out, never that the request was received", async () => {
    submitAnswering(401, { error: "You are signed out. Sign in again.", code: "DASHBOARD_SIGNED_OUT" });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "You are signed out. Sign in again to send this request.",
    );
    expect(document.body.textContent).not.toMatch(/request received/i);
    expect(screen.getByRole("button", { name: "Confirm deletion request" })).toBeEnabled();
  });

  it("another refusal shows the route's sentence, not its raw JSON", async () => {
    submitAnswering(429, { error: "Too many requests" });
    expect((await screen.findByRole("alert")).textContent).toBe("Too many requests");
  });
});
