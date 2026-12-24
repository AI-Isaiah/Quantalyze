import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";

/**
 * Regression — 2026-05-20 role-lock at profile page.
 *
 * Pre-fix: ProfileForm exposed a role-switcher card and included the
 * `role` field in every UPDATE payload to `profiles`. A user could
 * toggle between allocator and manager freely, which broke role-
 * conditioned product surfaces and analytics.
 *
 * Post-fix: ProfileForm renders the role as a read-only badge (no
 * role-changing buttons), and the UPDATE call to `profiles` omits
 * the `role` field. The DB trigger `prevent_profile_role_change`
 * blocks the mutation server-side too, but the client-side omission
 * is defense-in-depth — and it stops well-meaning callers from
 * surfacing confusing trigger errors to themselves.
 *
 * This file pins both invariants.
 */

const updateMock = vi.fn();
type SaveAnswer = { data: { id: string }[] | null; error: { code: string; message: string } | null };
const selectMock = vi.fn(
  (): Promise<SaveAnswer> => Promise.resolve({ data: [{ id: "user-1" }], error: null }),
);
const eqMock = vi.fn(() => ({ select: selectMock }));
const fromMock = vi.fn(() => ({ update: updateMock }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: fromMock,
  }),
}));

import { ProfileForm } from "./ProfileForm";
import type { Profile } from "@/lib/types";

const BASE_PROFILE: Profile = {
  id: "user-1",
  email: "test@example.test",
  display_name: "Test User",
  company: null,
  description: null,
  telegram: null,
  website: null,
  linkedin: null,
  avatar_url: null,
  role: "allocator",
  manager_status: "newbie",
  allocator_status: "newbie",
  created_at: "2026-05-20T00:00:00Z",
};

describe("ProfileForm — role lock (2026-05-20 regression)", () => {
  beforeEach(() => {
    updateMock.mockReset();
    updateMock.mockReturnValue({ eq: eqMock });
    eqMock.mockClear();
    fromMock.mockClear();
  });

  it("renders the role as a read-only badge, not buttons", () => {
    const { container, queryByText } = render(<ProfileForm profile={BASE_PROFILE} />);
    expect(container.querySelector('[data-testid="profile-role-readonly"]')).not.toBeNull();
    // Buttons that the old role-switcher emitted: button labelled
    // "Asset Manager", "Allocator", "Both". The read-only treatment
    // renders the chosen label as text, but should NOT emit clickable
    // role buttons. We assert by tag — there must be no <button>
    // whose accessible name equals one of the legacy switcher labels.
    const buttons = Array.from(container.querySelectorAll("button"));
    for (const b of buttons) {
      expect(b.textContent).not.toMatch(/^(Asset Manager|Allocator|Both)$/);
    }
    expect(queryByText(/set at signup/i)).not.toBeNull();
  });

  it("the locked-role helper links the contact form in a new tab (SC6 row 1)", () => {
    const { container, getByRole } = render(<ProfileForm profile={BASE_PROFILE} />);
    const helper = container.querySelector(
      '[data-testid="profile-role-readonly"] span.text-xs',
    );
    expect(helper).not.toBeNull();
    // Hand-typed: the sr-only suffix is part of the link's text content.
    expect(helper!.textContent).toBe(
      "Set at signup. Use the contact form (opens in a new tab) to have it changed.",
    );
    expect(helper!.textContent).not.toContain("@");
    const link = getByRole("link", { name: /^contact form\s?\(opens in a new tab\)$/ });
    expect(link.getAttribute("href")).toBe("/contact?topic=support");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("omits `role` from the UPDATE payload when the form submits", async () => {
    const { getByText } = render(<ProfileForm profile={BASE_PROFILE} />);
    fireEvent.click(getByText("Save changes"));
    await new Promise((r) => setTimeout(r, 0));
    expect(updateMock).toHaveBeenCalledOnce();
    const payload = updateMock.mock.calls[0][0];
    expect(payload).not.toHaveProperty("role");
    // Sanity: other editable fields ARE still in the payload.
    expect(payload).toHaveProperty("display_name");
    expect(payload).toHaveProperty("company");
  });

  it.each([
    ["42501", "You are signed out. Sign in again in another tab, then save."],
    ["57014", "We could not save your profile. Try again."],
  ])("a refused save (%s) is told in plain words, never in the database's (Phase 315)", async (code, words) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    selectMock.mockResolvedValueOnce({
      data: null,
      error: { code, message: "permission denied for table profiles" },
    });
    const { getByText, findByText, queryByText } = render(<ProfileForm profile={BASE_PROFILE} />);
    fireEvent.click(getByText("Save changes"));
    expect(await findByText(words)).toBeTruthy();
    expect(queryByText(/permission denied/)).toBeNull();
  });

  it("a save that changed no row is not shown as saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    selectMock.mockResolvedValueOnce({ data: [], error: null });
    const { getByText, findByText, queryByText } = render(<ProfileForm profile={BASE_PROFILE} />);
    fireEvent.click(getByText("Save changes"));
    expect(await findByText("We could not save your profile. Try again.")).toBeTruthy();
    expect(queryByText(/saved/i)).toBeNull();
  });

  it("displays the correct role label for each role value", () => {
    for (const role of ["allocator", "manager", "both"] as const) {
      const { container, unmount } = render(
        <ProfileForm profile={{ ...BASE_PROFILE, role }} />,
      );
      const badge = container.querySelector('[data-testid="profile-role-readonly"]');
      expect(badge).not.toBeNull();
      const expectedLabel =
        role === "allocator"
          ? "Allocator"
          : role === "manager"
            ? "Asset Manager"
            : "Both";
      expect(badge!.textContent).toContain(expectedLabel);
      unmount();
    }
  });
});
