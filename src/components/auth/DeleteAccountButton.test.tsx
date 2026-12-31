import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeleteAccountButton } from "./DeleteAccountButton";

// Phase 201 plan 18 (D-05, U-25): the confirmation names what the request removes
// with the canonical words, an allocation and scenarios, never "portfolios". Phase 305: it also
// says what stays, because an erasure keeps a strategy's track record.
describe("DeleteAccountButton confirmation copy", () => {
  it("lists the allocation and scenarios, not portfolios", () => {
    render(<DeleteAccountButton />);
    fireEvent.click(screen.getByRole("button", { name: "Request account deletion" }));
    expect(
      screen.getByText(
        /Your profile, allocation, scenarios and exchange keys are removed\. The track record of your strategies stays, without your name\. Confirm to submit the request\./,
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/portfolio/i);
  });
});

// Phase 311 D-09: the product sends no mail, and a finished erasure bans the
// account and clears its email. Being unable to sign in is the only sign.
describe("DeleteAccountButton after the request", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says how the user learns it is done, and promises no email", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    render(<DeleteAccountButton />);
    fireEvent.click(screen.getByRole("button", { name: "Request account deletion" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion request" }));
    const sent = await screen.findByText(/Deletion request received\./);
    expect(sent.textContent).toBe(
      "Deletion request received. We review it and, if we approve it, complete the deletion within 30 days, per our privacy policy. We do not send an email: once it is done, you are signed out and can no longer sign in. If you can still sign in after 30 days, contact us.",
    );
  });
});
