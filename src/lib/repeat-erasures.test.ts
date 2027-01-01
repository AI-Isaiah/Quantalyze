import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REPEAT_ERASURES_BUDGET_MS, repeatErasures } from "./repeat-erasures";

const sentry = vi.hoisted(() => ({ captureToSentry: vi.fn(async (..._args: unknown[]) => {}) }));
vi.mock("@/lib/sentry-capture", () => sentry);

type Request = { user_id: string | null; completed_at: string | null };
const account = (n: number) => `${n}0000000-0000-4000-8000-000000000000` as const;
const request = (n: number, over: Partial<Request> = {}): Request => ({
  user_id: account(n),
  completed_at: "2026-01-01T00:00:00Z",
  ...over,
});

const REFUSED = { code: "55000", message: "clear_erased_log_details: the account is not erased" };

/**
 * A database double that applies the filters it is given; as in SQL, no comparison matches a null.
 * As in the database, `clear_erased_log_details` refuses an account that is not erased and
 * `sanitize_user` takes any account.
 */
function database(
  requests: Request[],
  opts: {
    refuse?: Record<string, { code: string; message: string }>;
    broken?: string[];
    listFails?: boolean;
    onRpc?: () => void;
  } = {},
) {
  const calls: string[] = [];
  const reads = { count: 0 };
  const admin = {
    from: () => {
      reads.count += 1;
      let rows = [...requests];
      const chain = {
        select: () => chain,
        not: (column: keyof Request) => ((rows = rows.filter((r) => r[column] !== null)), chain),
        gt: (column: keyof Request, value: string) =>
          ((rows = rows.filter((r) => r[column] !== null && r[column] > value)), chain),
        lte: (column: keyof Request, value: string) =>
          ((rows = rows.filter((r) => r[column] !== null && r[column] <= value)), chain),
        order: (column: keyof Request) => ((rows = rows.sort((a, b) => (a[column]! < b[column]! ? -1 : 1))), chain),
        limit: async (n: number) =>
          opts.listFails
            ? { data: null, error: { code: "57014", message: `list for ${account(1)}` } }
            : { data: rows.slice(0, n), error: null },
      };
      return chain;
    },
    rpc: async (fn: string, { p_user_id }: { p_user_id: string }) => {
      calls.push(`${fn} ${p_user_id}`);
      opts.onRpc?.();
      if (fn === "clear_erased_log_details" && opts.refuse?.[p_user_id])
        return { data: null, error: opts.refuse[p_user_id] };
      if (fn === "sanitize_user" && opts.broken?.includes(p_user_id))
        return { data: null, error: { code: "23503", message: `${p_user_id} person@example.com` } };
      return { data: false, error: null };
    },
  };
  return { admin: admin as unknown as SupabaseClient, calls, reads };
}

const sanitized = (calls: string[]) =>
  calls.filter((c) => c.startsWith("sanitize_user ")).map((c) => c.split(" ")[1]);

describe("repeatErasures", () => {
  const logs: unknown[] = [];
  const said = () => `${sentry.captureToSentry.mock.calls.map(([e]) => e)} ${JSON.stringify([sentry.captureToSentry.mock.calls, logs])}`;

  beforeEach(() => {
    logs.length = 0;
    sentry.captureToSentry.mockClear();
    for (const level of ["error", "warn", "info"] as const)
      vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args));
    startAt(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const startAt = (n: number) => vi.spyOn(crypto, "randomUUID").mockReturnValue(account(n));

  it("repeats both steps for an erased account, the one that refuses a live account first", async () => {
    const { admin, calls } = database([request(1)]);
    expect(await repeatErasures(admin)).toBe(true);
    expect(calls).toEqual([`clear_erased_log_details ${account(1)}`, `sanitize_user ${account(1)}`]);
    expect(sentry.captureToSentry).not.toHaveBeenCalled();
  });

  // A signed-in user can write a completed request for their own account.
  it("skips a live account with a forged request, never hands it to sanitize_user, and succeeds", async () => {
    const { admin, calls } = database([request(1), request(2)], { refuse: { [account(1)]: REFUSED } });
    expect(await repeatErasures(admin)).toBe(true);
    expect(sanitized(calls)).toEqual([account(2)]);
    expect(sentry.captureToSentry).not.toHaveBeenCalled();
    expect(JSON.stringify(logs)).toContain("skipped_not_erased=1");
    expect(said()).not.toMatch(/0000-4000/);
  });

  it.each([
    ["the same code with another message", { ...REFUSED, message: "lock not available" }],
    ["the same message with another code", { ...REFUSED, code: "P0001" }],
  ])("fails, and still leaves sanitize_user alone, on %s", async (_name, refusal) => {
    const { admin, calls } = database([request(1), request(2)], { refuse: { [account(1)]: refusal } });
    expect(await repeatErasures(admin)).toBe(false);
    expect(sanitized(calls)).toEqual([account(2)]);
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
  });

  it("takes an account only from a completed request", async () => {
    const { admin, calls } = database([
      request(1),
      request(2, { completed_at: null }),
      request(3, { user_id: null }),
    ]);
    expect(await repeatErasures(admin)).toBe(true);
    expect(sanitized(calls)).toEqual([account(1)]);
  });

  it("spends one step on an account, however many requests it has", async () => {
    const { admin, calls, reads } = database([...Array.from({ length: 3000 }, () => request(1)), request(2)]);
    expect(await repeatErasures(admin)).toBe(true);
    expect(sanitized(calls)).toEqual([account(1), account(2)]);
    expect(reads.count).toBe(4);
  });

  it("walks round once from a random account", async () => {
    startAt(2);
    const { admin, calls } = database([request(4), request(2), request(1), request(3)]);
    expect(await repeatErasures(admin)).toBe(true);
    expect(sanitized(calls)).toEqual([3, 4, 1, 2].map(account));
  });

  it("goes on after an account that fails, and says so without naming anybody", async () => {
    const { admin, calls } = database([request(1), request(2), request(3)], { broken: [account(2)] });
    expect(await repeatErasures(admin)).toBe(false);
    expect(sanitized(calls)).toEqual([1, 2, 3].map(account));
    expect(sentry.captureToSentry).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        level: "error",
        extra: { problems: { "sanitize_user: 23503": 1 }, repeated: 2, skipped: 0 },
      }),
    );
    expect(said()).not.toMatch(/0000-4000|@/);
  });

  it("fails and reports when the requests cannot be read, without naming anybody", async () => {
    const { admin, calls } = database([request(1)], { listFails: true });
    expect(await repeatErasures(admin)).toBe(false);
    expect(calls).toEqual([]);
    expect(sentry.captureToSentry).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({ extra: { problems: { "list: 57014": 1 }, repeated: 0, skipped: 0 } }),
    );
    expect(said()).not.toMatch(/0000-4000/);
  });

  it("starts no further account once the time is used up, and fails", async () => {
    vi.useFakeTimers();
    const { admin, calls } = database([request(1), request(2), request(3)], {
      onRpc: () => vi.setSystemTime(Date.now() + REPEAT_ERASURES_BUDGET_MS / 2),
    });
    expect(await repeatErasures(admin)).toBe(false);
    expect(sanitized(calls)).toEqual([account(1)]);
    expect(sentry.captureToSentry).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({ extra: { problems: { "out of time": 1 }, repeated: 1, skipped: 0 } }),
    );
  });
});
