import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { OnboardingWizard } from "./OnboardingWizard";
import { ROLE_HOME_ROUTE } from "@/lib/routing/default-route";

/**
 * Phase 311: the last step of a sign-up could not be saved. The form read its own update back
 * with a bare `.select()`, and a signed-in user may not read every column of `profiles`, so the
 * database refused the update. A double that accepts any read-back cannot show that; this one
 * applies the column grants. `onboarding-profile-save-live-probe.test.ts` holds the same rule
 * against the real database.
 */
const READABLE = new Set([
  "id", "display_name", "company", "description", "website", "avatar_url", "role",
  "manager_status", "allocator_status", "created_at", "is_admin", "preferences_updated_at",
  "tenant_id", "partner_tag",
]);
const REFUSED = { code: "42501", message: "permission denied for table profiles" };

const db = vi.hoisted(() => ({ refuseAll: false, saved: [] as unknown[] }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const capture = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: capture }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "new-user" } }, error: null }) },
    from: () => ({
      update: (payload: unknown) => ({
        eq: () => ({
          select: async (columns = "*") => {
            const readable = columns.split(",").every((c) => READABLE.has(c.trim()));
            if (db.refuseAll || !readable) return { data: null, error: REFUSED };
            db.saved.push(payload);
            return { data: [{ id: "new-user" }], error: null };
          },
        }),
      }),
    }),
  }),
}));

function submit() {
  render(<OnboardingWizard />);
  fireEvent.change(screen.getByLabelText("Telegram"), { target: { value: "@newcomer" } });
  fireEvent.click(screen.getByRole("button", { name: "Get started" }));
}

describe("OnboardingWizard - saving with a new user's own permissions (311)", () => {
  beforeEach(() => {
    db.refuseAll = false;
    db.saved = [];
    vi.clearAllMocks();
  });

  it("saves the details and moves on to the role's home", async () => {
    submit();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(ROLE_HOME_ROUTE));
    expect(db.saved).toEqual([{ company: null, telegram: "@newcomer", website: null }]);
    expect(capture).not.toHaveBeenCalled();
  });

  it("a refused save stays on the form, says so, and is reported", async () => {
    db.refuseAll = true;
    submit();
    expect(await screen.findByText(REFUSED.message)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][1]).toMatchObject({ tags: { code: "42501" } });
  });
});
