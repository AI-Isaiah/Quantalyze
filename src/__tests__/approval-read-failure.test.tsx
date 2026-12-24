/** @vitest-environment node */
/**
 * 311: a failed profile read is not "pending approval". The places that gate on the
 * profile dropped the read's error, so an approved user who hit a database blip was sent to
 * "your application is being reviewed" and nothing was logged. They now report it and throw,
 * which shows the error page with its "Try again" button.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const READ_ERROR = Object.assign(new Error("canceling statement due to statement timeout"), {
  code: "57014",
});
const db = vi.hoisted(() => ({ error: null as Error | null }));
const capture = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
);

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: capture }));
const client = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  from: () => ({
    select: () => ({
      eq: () => {
        const read = async () => ({ data: null, error: db.error });
        return { single: read, maybeSingle: read };
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }));

const SITES = [
  ["/onboarding", () => import("@/app/(auth)/onboarding/page")],
  ["/pending-approval", () => import("@/app/(auth)/pending-approval/page")],
  ["the dashboard layout", () => import("@/app/(dashboard)/layout")],
  ["/profile", () => import("@/app/(dashboard)/profile/page")],
] as const;

describe("a failed profile read on the approval path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.error = READ_ERROR;
  });

  it.each(SITES)("%s reports it and shows the error page", async (_name, load) => {
    const page = (await load()).default as (props: unknown) => Promise<unknown>;
    await expect(page({ children: null })).rejects.toBe(READ_ERROR);
    expect(redirect).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
