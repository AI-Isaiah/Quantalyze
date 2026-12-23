import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignOutButton } from "./SignOutButton";

const { pushMock, signOutMock } = vi.hoisted(() => ({ pushMock: vi.fn(), signOutMock: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock, refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: signOutMock } }),
}));

beforeEach(() => vi.clearAllMocks());

describe("SignOutButton", () => {
  // Someone on a shared computer must not walk away believing the session has ended.
  it("a sign-out that failed says that the session is still open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signOutMock.mockResolvedValue({ error: { message: "network" } });
    render(<SignOutButton />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You are still signed in. Try again.");
    expect(pushMock).not.toHaveBeenCalled();
  });
});
