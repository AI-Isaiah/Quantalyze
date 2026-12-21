/** @vitest-environment jsdom */
/**
 * A path id that is not a uuid names no strategy, so the factsheet answers its
 * 404 without asking the database.
 *
 * THE DEFECT (Sentry QUANTALYZE-3F / QUANTALYZE-3G). Scanners request paths like
 * `/factsheet/Next.Metadata`. `strategies.id` is a uuid column, so each request
 * was answered 22P02 ("invalid input syntax for type uuid") twice, once by the
 * metadata probe and once by the trust-signal RPC, and each was reported as a
 * production read error. The visitor already got a 404. The sibling readers (the
 * tear sheet through `getFactsheetDetail`, the share card route) already refuse a
 * malformed id first.
 *
 * WHY IT MATTERS. A read error on this page is an outage signal. Anyone typing a
 * junk URL must not be able to raise it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound() called");
  },
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/queries", () => ({ readPublicVerificationSignals: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import FactsheetV2Page, { generateMetadata } from "./page";
import { readPublicVerificationSignals } from "@/lib/queries";
import { captureToSentry } from "@/lib/sentry-capture";
import { createClient } from "@/lib/supabase/server";

/** What Postgres answers when a non-uuid is compared with a uuid column. */
const INVALID_UUID = { code: "22P02", message: "invalid input syntax for type uuid" };

beforeEach(() => {
  vi.clearAllMocks();
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "or", "in", "order", "limit"]) builder[method] = () => builder;
  builder.maybeSingle = async () => ({ data: null, error: INVALID_UUID });
  vi.mocked(createClient).mockResolvedValue({
    from: () => builder,
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(readPublicVerificationSignals).mockResolvedValue(new Map());
});

describe("/factsheet/[id] with an id that is not a uuid", () => {
  it.each(["Next.Metadata", "$TEST_STRATEGY_ID", "%24%7BTEST_STRATEGY_ID%7D"])(
    "answers the 404 for %s with no read and no Sentry capture",
    async (id) => {
      const params = Promise.resolve({ id });
      await expect(generateMetadata({ params })).rejects.toThrow("notFound() called");
      await expect(FactsheetV2Page({ params })).rejects.toThrow("notFound() called");
      expect(createClient).not.toHaveBeenCalled();
      expect(readPublicVerificationSignals).not.toHaveBeenCalled();
      expect(captureToSentry).not.toHaveBeenCalled();
    },
  );

  it("still reports a failed read for a well-formed id", async () => {
    const params = Promise.resolve({ id: "51a10001-0000-4000-8000-0000000000f2" });
    await generateMetadata({ params });
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });
});
