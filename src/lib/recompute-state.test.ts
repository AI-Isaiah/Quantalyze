import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const capture = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: capture }));

import {
  buildRecomputeNotes,
  readRecomputeState,
  type RecomputeJob,
  type RecomputeKey,
  type RecomputeState,
} from "./recompute-state";

/**
 * Phase 294 KEYREMOVAL (KEY-01, CONTEXT [C3], UI-SPEC S8.4). The note must stay while the
 * figures on screen still omit a removal, must say "did not finish" only when the recompute
 * did not, and must never read a failed lookup as "nothing pending".
 */

const at = (time: string) => `2026-12-21T${time}+00:00`;
const NOW = new Date("2026-12-21T12:00:00Z");

function key(overrides: Partial<RecomputeKey> = {}): RecomputeKey {
  return { id: "k1", label: "Main", ...overrides };
}

function state(overrides: Partial<RecomputeState> = {}): RecomputeState {
  return {
    jobs: [],
    curveComputedAt: at("10:05:00"),
    watermark: null,
    keyInputsComputedAt: {},
    ...overrides,
  };
}

function job(overrides: Partial<RecomputeJob> = {}): RecomputeJob {
  return {
    kind: "derive_allocator_equity",
    api_key_id: null,
    status: "failed_final",
    created_at: at("10:00:00"),
    updated_at: at("10:00:01"),
    ...overrides,
  };
}

/** `eligible` defaults to the case's own keys plus one live sibling. */
const notes = (keys: RecomputeKey[], s: RecomputeState, eligible = ["live", ...keys.map((k) => k.id)]) =>
  buildRecomputeNotes({ keys, eligibleKeyIds: new Set(eligible), state: s, now: NOW });

describe("buildRecomputeNotes: what the figures on screen include", () => {
  const gone = key({ disconnected_at: at("10:00:00") });

  it("watermark rule: a watermark older than the change keeps the note even when computed_at is later", () => {
    expect(notes([gone], state({ watermark: at("09:00:00") }))).toEqual([
      {
        keyId: "k1",
        keyLabel: "Main",
        action: "disconnected",
        changedAt: at("10:00:00"),
        state: "pending",
        figuresComputedAt: at("10:05:00"),
        scheduleTimeUtc: "00:40",
        nextRunDay: "2026-12-22",
      },
    ]);
  });

  it("watermark rule: a watermark at or after the change clears the note", () => {
    expect(notes([gone], state({ watermark: at("10:00:00") }))).toEqual([]);
    expect(notes([gone], state({ watermark: at("10:01:00") }))).toEqual([]);
  });

  it("compares instants to the microsecond: another spelling of the same instant is covered, one microsecond older is not", () => {
    const stamped = key({ disconnected_at: "2026-12-21T10:00:00.123456+00:00" });
    expect(notes([stamped], state({ watermark: "2026-12-21T12:00:00.123456+02:00" }))).toEqual([]);
    expect(notes([stamped], state({ watermark: "2026-12-21T10:00:00.123455Z" }))).toHaveLength(1);
  });

  it("legacy payload (no watermark): computed_at later than the change clears, earlier or equal keeps", () => {
    expect(notes([gone], state({ curveComputedAt: at("10:05:00") }))).toEqual([]);
    expect(notes([gone], state({ curveComputedAt: at("09:59:00") }))).toHaveLength(1);
    expect(notes([gone], state({ curveComputedAt: at("10:00:00") }))).toHaveLength(1);
  });

  it("reconnect rule: stays pending until the key's own key_inputs row is later than reconnected_at", () => {
    const back = key({ reconnected_at: at("10:00:00") });
    const covered = { watermark: at("10:01:00") };
    expect(notes([back], state(covered))).toHaveLength(1);
    expect(
      notes([back], state({ ...covered, keyInputsComputedAt: { k1: at("09:00:00") } })),
    ).toMatchObject([{ action: "reconnected", state: "pending" }]);
    expect(
      notes([back], state({ ...covered, keyInputsComputedAt: { k1: at("10:02:00") } })),
    ).toEqual([]);
  });

  it("no derived computed_at: no line, there are no figures to date", () => {
    expect(notes([gone], state({ curveComputedAt: null }))).toEqual([]);
  });
});

describe("buildRecomputeNotes: one line per changed key, in change order", () => {
  it("reconnect rule: a key revoked after its reconnect gets no more derives, so the watermark alone clears it", () => {
    const back = key({ reconnected_at: at("10:00:00") });
    const s = state({ watermark: at("10:00:00") });
    expect(notes([back], s, ["live"])).toEqual([]);
    expect(notes([back], s, ["live", "k1"])).toHaveLength(1);
  });

  it("no key the daily job derives: the line promises no run day", () => {
    const [line] = notes([key({ deleted_at: at("10:00:00") })], state({ watermark: at("09:00:00") }), []);
    expect(line).toMatchObject({ state: "pending", nextRunDay: null });
  });

  it("deleted wins over disconnected, disconnected over reconnected", () => {
    const stale = state({ curveComputedAt: at("01:00:00") });
    expect(
      notes([key({ disconnected_at: at("09:00:00"), deleted_at: at("10:00:00") })], stale),
    ).toMatchObject([{ action: "deleted", changedAt: at("10:00:00") }]);
    expect(
      notes([key({ disconnected_at: at("10:00:00"), reconnected_at: at("09:00:00") })], stale),
    ).toMatchObject([{ action: "disconnected", changedAt: at("10:00:00") }]);
  });

  it("orders lines by change time and skips an unchanged key", () => {
    const lines = notes(
      [
        key({ id: "late", label: "B", disconnected_at: at("11:00:00") }),
        key({ id: "never", label: "C" }),
        key({ id: "early", label: "A", deleted_at: at("10:30:00") }),
      ],
      state(),
    );
    expect(lines.map((l) => l.keyId)).toEqual(["early", "late"]);
  });
});

describe("buildRecomputeNotes: failed or pending", () => {
  const deleted = key({ deleted_at: at("10:00:00") });
  const stale = { watermark: at("09:00:00") };

  it("a failed_final compose written after the change is failed", () => {
    expect(notes([deleted], state({ ...stale, jobs: [job()] }))).toMatchObject([{ state: "failed" }]);
  });

  it("failed_retry, and a failed_final written before the change, are pending", () => {
    expect(
      notes([deleted], state({ ...stale, jobs: [job({ status: "failed_retry" })] })),
    ).toMatchObject([{ state: "pending" }]);
    expect(
      notes([deleted], state({ ...stale, jobs: [job({ updated_at: at("09:59:59") })] })),
    ).toMatchObject([{ state: "pending" }]);
  });

  it("a reconnect is also failed by its key's derive_broker_dailies job, not by another key's", () => {
    const back = key({ reconnected_at: at("10:00:00") });
    const own = job({ kind: "derive_broker_dailies", api_key_id: "k1" });
    const other = job({ kind: "derive_broker_dailies", api_key_id: "k2" });
    expect(notes([back], state({ ...stale, jobs: [own] }))).toMatchObject([{ state: "failed" }]);
    expect(notes([back], state({ ...stale, jobs: [other] }))).toMatchObject([{ state: "pending" }]);
  });

  it("R2-02: a reused old job that ends failed_final after the change is failed, whatever its created_at", () => {
    const reused = job({ created_at: at("05:00:00"), updated_at: at("10:03:00") });
    expect(
      notes([key({ disconnected_at: at("10:00:00") })], state({ ...stale, jobs: [reused] })),
    ).toMatchObject([{ state: "failed" }]);
  });

  it("R2-L1: a running compose whose updated_at moved after the change stays one pending line", () => {
    const running = job({ status: "running", updated_at: at("10:02:00") });
    expect(
      notes([deleted], state({ ...stale, curveComputedAt: at("09:00:00"), jobs: [running] })),
    ).toMatchObject([{ state: "pending" }]);
  });
});

describe("readRecomputeState", () => {
  type Answer = { data: unknown; error: unknown };
  const answers: { jobs: Answer; curve: Answer; inputs: Answer } = {} as never;
  const reads: string[] = [];

  function client(): SupabaseClient {
    return {
      rpc: async (name: string) => {
        reads.push(name);
        return answers.jobs;
      },
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: (_c: string, kind: string) => {
            reads.push(`${table}:${kind}`);
            return { maybeSingle: async () => answers.curve };
          },
          like: (_c: string, pattern: string) => {
            reads.push(`${table}:${pattern}`);
            return { limit: async () => answers.inputs };
          },
        };
        return chain;
      },
    } as unknown as SupabaseClient;
  }

  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    reads.length = 0;
    capture.mockClear();
    errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    answers.jobs = { data: [job()], error: null };
    answers.curve = {
      data: { computed_at: at("10:05:00"), payload: { lifecycle_watermark: at("10:00:00") } },
      error: null,
    };
    answers.inputs = {
      data: [{ kind: "key_inputs:k1", computed_at: at("10:02:00") }],
      error: null,
    };
  });
  afterEach(() => errorLog.mockRestore());

  it("returns the job rows as read, the curve stamps and each key_inputs time", async () => {
    await expect(readRecomputeState(client())).resolves.toEqual({
      jobs: [job()],
      curveComputedAt: at("10:05:00"),
      watermark: at("10:00:00"),
      keyInputsComputedAt: { k1: at("10:02:00") },
    });
    expect(reads).toContain("get_allocator_recompute_state");
    expect(reads).toContain("allocator_equity_derived:equity_curve");
    expect(capture).not.toHaveBeenCalled();
  });

  it("takes a curve row the caller already read, and does not read it again", async () => {
    const got = await readRecomputeState(client(), {
      curve: { computed_at: at("08:00:00"), payload: {} },
    });
    expect(got).toMatchObject({ curveComputedAt: at("08:00:00"), watermark: null });
    expect(reads).not.toContain("allocator_equity_derived:equity_curve");
  });

  it("no derived row at all is an answer, not a failure", async () => {
    answers.curve = { data: null, error: null };
    await expect(readRecomputeState(client())).resolves.toMatchObject({
      curveComputedAt: null,
      watermark: null,
    });
  });

  it.each([
    ["the status RPC errors", () => (answers.jobs = { data: null, error: { message: "denied" } })],
    ["the status RPC answers a non-array", () => (answers.jobs = { data: null, error: null })],
    ["a job row is malformed", () => (answers.jobs = { data: [{ kind: 1 }], error: null })],
    ["the curve read errors", () => (answers.curve = { data: null, error: { message: "down" } })],
    ["the key_inputs read errors", () => (answers.inputs = { data: null, error: { message: "down" } })],
    [
      "the watermark is not an instant",
      () =>
        (answers.curve = {
          data: { computed_at: at("10:05:00"), payload: { lifecycle_watermark: "yesterday" } },
          error: null,
        }),
    ],
  ])("returns null and reports once when %s", async (_name, breakIt) => {
    breakIt();
    const hold = vi.fn();
    await expect(readRecomputeState(client(), { hold })).resolves.toBeNull();
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it("never throws when the client itself throws", async () => {
    const broken = { rpc: () => { throw new Error("no network"); }, from: () => ({}) } as unknown as SupabaseClient;
    await expect(readRecomputeState(broken)).resolves.toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
