import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const sentry = vi.hoisted(() => ({ captureToSentry: vi.fn(async () => {}), holdCapture: vi.fn() }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: sentry.captureToSentry }));
vi.mock("@/lib/hold-capture", () => ({ holdCapture: sentry.holdCapture }));

import { recomposeSweptBooks } from "./recompose-swept-books";

/**
 * Phase 294 KEYREMOVAL (KEY-01). A swept key that leaves its book with no live key is never
 * picked up by the daily run, so this enqueue is the only thing that takes it out of the figures.
 */

const startedAt = new Date("2026-12-21T02:00:00Z");
type Row = { user_id: string; deleted_at: string | null };

function client(rows: Row[], opts: { readError?: Error; enqueueError?: Error } = {}) {
  const enqueued: unknown[] = [];
  let result = rows;
  const chain = {
    select: () => chain,
    gte: (column: "deleted_at", value: string) => {
      result = result.filter((r) => r[column] !== null && Date.parse(r[column]) >= Date.parse(value));
      return chain;
    },
    eq: (column: "user_id", value: string) => {
      result = result.filter((r) => r[column] === value);
      return chain;
    },
    limit: async (n: number) =>
      opts.readError ? { data: null, error: opts.readError } : { data: result.slice(0, n), error: null },
  };
  const admin = {
    from: () => chain,
    rpc: async (fn: string, args: unknown) => {
      enqueued.push([fn, args]);
      return { error: opts.enqueueError ?? null };
    },
  };
  return { admin: admin as unknown as SupabaseClient, enqueued };
}

const compose = (allocator: string) => [
  "enqueue_compute_job",
  { p_strategy_id: null, p_allocator_id: allocator, p_kind: "derive_allocator_equity" },
];
const rows: Row[] = [
  { user_id: "a", deleted_at: "2026-12-21T02:00:01Z" },
  { user_id: "a", deleted_at: "2026-12-21T02:00:01Z" },
  { user_id: "b", deleted_at: "2026-12-21T01:59:30Z" },
  { user_id: "old", deleted_at: "2026-12-20T02:00:00Z" },
  { user_id: "live", deleted_at: null },
];

describe("recomposeSweptBooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("queues one recompute per book the sweep tombstoned a key in, clock skew included", async () => {
    const { admin, enqueued } = client(rows);
    await recomposeSweptBooks(admin, { startedAt });
    expect(enqueued).toEqual([compose("a"), compose("b")]);
  });

  it("queues only the given user's book", async () => {
    const { admin, enqueued } = client(rows);
    await recomposeSweptBooks(admin, { startedAt, userId: "b" });
    expect(enqueued).toEqual([compose("b")]);
  });

  it("a key that was hard-deleted (no history) leaves no row, so nothing is queued", async () => {
    const { admin, enqueued } = client([]);
    await recomposeSweptBooks(admin, { startedAt, userId: "a" });
    expect(enqueued).toEqual([]);
  });

  it("a sweep that reaches the read limit is reported, and what was read is still queued", async () => {
    const many = Array.from({ length: 501 }, () => ({ ...rows[0] }));
    const { admin, enqueued } = client(many);
    await recomposeSweptBooks(admin, { startedAt });
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
    expect(enqueued).toEqual([compose("a")]);
  });

  it("a failed read or enqueue is reported and never thrown", async () => {
    await recomposeSweptBooks(client(rows, { readError: new Error("read") }).admin, { startedAt });
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(1);
    const failing = client(rows, { enqueueError: new Error("enqueue") });
    await recomposeSweptBooks(failing.admin, { startedAt });
    expect(failing.enqueued).toHaveLength(2);
    expect(sentry.captureToSentry).toHaveBeenCalledTimes(3);
  });
});
