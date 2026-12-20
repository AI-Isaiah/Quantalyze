/**
 * Phase 297 DOLLARREAD (DOLLAR-01; 194 D-22) - the shared signed-in reader of the gated
 * dollar-figures function.
 *
 * What each group defends, and why it can fail:
 *   1. readViewerAum asks for `strategy_id, aum` ONLY, once per chunk of at most 500 ids (a
 *      response past PostgREST's `max_rows` is truncated WITHOUT an error, so 501 ids must be
 *      two calls), deduped, with an empty list making no call at all;
 *   2. a stored null `aum` stays a `null` entry, because "the viewer may see it and it is
 *      empty" is a different fact from "the viewer may not see it" (no entry);
 *   3. every failure kind (rpc error, a payload that is not a row list, a throw) returns
 *      null, logs to the console BEFORE Sentry, and reports to Sentry exactly once at level
 *      `error`; the read never throws;
 *   4. malformed rows are skipped and reported once; wholly malformed rows are a failed read;
 *   5. mergeListAum is ALL OR NOTHING: one unanswered row, or a failed read, drops the column
 *      and adds no own `aum` key (285.1 D-05: no column of dashes that reads as "stated none");
 *   6. the module imports nothing but the SupabaseClient type and captureToSentry, because a
 *      client component imports `src/lib/wizard/draft-query.ts` as a value and this module may
 *      carry no `server-only`, no `next/headers` and no client factory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

const captureToSentry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry }));

import { DOLLAR_FIGURES_CHUNK, mergeListAum, readViewerAum } from "./dollar-figures";

type Answer = { data: unknown; error: unknown };

/** A client double exposing only `rpc`, whose result carries `.select` like postgrest-js's. */
function makeClient(answerFor: (chunk: string[], callIndex: number) => Answer | Promise<Answer>) {
  const calls: Array<{ fn: string; args: { p_strategy_ids: string[] }; select: string | null }> = [];
  const rpc = vi.fn((fn: string, args: { p_strategy_ids: string[] }) => {
    const call = { fn, args, select: null as string | null };
    const index = calls.length;
    calls.push(call);
    return {
      select: (columns: string) => {
        call.select = columns;
        return Promise.resolve(answerFor(args.p_strategy_ids, index));
      },
    };
  });
  return { client: { rpc } as unknown as SupabaseClient, calls, rpc };
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${String(i).padStart(4, "0")}`);
const rowsFor = (chunk: string[]) => chunk.map((id, i) => ({ strategy_id: id, aum: 1000 + i }));

let errorSpy: ReturnType<typeof vi.spyOn>;
let order: string[];

beforeEach(() => {
  captureToSentry.mockReset();
  order = [];
  captureToSentry.mockImplementation(() => void order.push("sentry"));
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => void order.push("console"));
});
afterEach(() => errorSpy.mockRestore());

describe("readViewerAum - the call shape", () => {
  it("makes no rpc call for an empty list or one of empty ids, and answers an empty Map", async () => {
    const { client, rpc } = makeClient(() => ({ data: [], error: null }));
    expect((await readViewerAum(client, []))!.size).toBe(0);
    expect((await readViewerAum(client, ["", ""]))!.size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends a duplicated id once, asks for `strategy_id, aum` only and names the one function", async () => {
    const { client, calls } = makeClient((chunk) => ({ data: rowsFor(chunk), error: null }));
    await readViewerAum(client, ["a", "b", "a", "", "b"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("read_strategy_dollar_figures");
    expect(calls[0].args).toEqual({ p_strategy_ids: ["a", "b"] });
    expect(calls[0].select).toBe("strategy_id, aum");
  });

  it("501 ids make exactly two calls, 500 then 1, in first-seen order, and the answers merge", async () => {
    expect(DOLLAR_FIGURES_CHUNK).toBe(500);
    const all = ids(501);
    const { client, calls } = makeClient((chunk) => ({ data: rowsFor(chunk), error: null }));
    const got = await readViewerAum(client, all);
    expect(calls).toHaveLength(2);
    expect(calls[0].args.p_strategy_ids).toEqual(all.slice(0, 500));
    expect(calls[1].args.p_strategy_ids).toEqual(all.slice(500));
    expect(calls.every((c) => c.select === "strategy_id, aum")).toBe(true);
    expect(got!.size).toBe(501);
    expect(got!.get(all[500])).toBe(1000);
  });

  it("exactly 500 ids stay one call", async () => {
    const { client, calls } = makeClient((chunk) => ({ data: rowsFor(chunk), error: null }));
    await readViewerAum(client, ids(500));
    expect(calls).toHaveLength(1);
  });
});

describe("readViewerAum - the answer", () => {
  it("keeps a stored null aum as a null entry and leaves a refused id without an entry", async () => {
    const { client } = makeClient(() => ({
      data: [{ strategy_id: "a", aum: null }, { strategy_id: "b", aum: 42.5 }],
      error: null,
    }));
    const got = await readViewerAum(client, ["a", "b", "c"]);
    expect(got).not.toBeNull();
    expect(got!.has("a") && got!.get("a")).toBeNull();
    expect(got!.get("b")).toBe(42.5);
    expect(got!.has("c")).toBe(false);
  });

  it("an empty answer is an empty Map (a refusal), not null (a failure)", async () => {
    const { client } = makeClient(() => ({ data: [], error: null }));
    const got = await readViewerAum(client, ["a"]);
    expect(got).not.toBeNull();
    expect(got!.size).toBe(0);
    expect(captureToSentry).not.toHaveBeenCalled();
  });
});

describe("readViewerAum - the fail posture", () => {
  const failures: Array<[string, (c: string[]) => Answer | Promise<Answer>]> = [
    ["an rpc error", () => ({ data: null, error: { code: "42501", message: "denied" } })],
    ["a payload that is not a row list", () => ({ data: { strategy_id: "a" }, error: null })],
    [
      "a thrown rpc",
      () => {
        throw new Error("network down");
      },
    ],
  ];

  it.each(failures)("%s returns null, logs to the console before Sentry, and captures once at level error", async (_name, answer) => {
    const { client } = makeClient(answer);
    const got = await readViewerAum(client, ids(3));
    expect(got).toBeNull();
    expect(order).toEqual(["console", "sentry"]);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    const [, opts] = captureToSentry.mock.calls[0];
    expect(opts.level).toBe("error");
    expect(opts.tags).toEqual({ op: "readViewerAum" });
    expect(String(errorSpy.mock.calls[0][0])).toContain("read_strategy_dollar_figures");
  });

  // SFH M1: a discarded capture chain can be reaped on a serverless cold finish, and Discovery
  // and My Strategies answer 200 with no AUM column - the one response most likely to be reaped.
  // The module stays free of next/server, so the server caller holds the chain through `hold`.
  it.each(failures)("%s hands the capture promise to the hold callback", async (_name, answer) => {
    const chain = Promise.resolve();
    captureToSentry.mockReset();
    captureToSentry.mockReturnValue(chain);
    const hold = vi.fn();
    const { client } = makeClient(answer);
    expect(await readViewerAum(client, ids(3), hold)).toBeNull();
    expect(hold).toHaveBeenCalledTimes(1);
    expect(hold.mock.calls[0][0]).toBe(chain);
  });

  it("malformed rows hand their capture promise to the hold callback too", async () => {
    const chain = Promise.resolve();
    captureToSentry.mockReset();
    captureToSentry.mockReturnValue(chain);
    const hold = vi.fn();
    const { client } = makeClient(() => ({
      data: [{ strategy_id: "a", aum: 10 }, { strategy_id: "c", aum: "12" }],
      error: null,
    }));
    await readViewerAum(client, ["a", "c"], hold);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(hold.mock.calls[0][0]).toBe(chain);
  });

  it("a read that fails with no hold callback still captures and never throws", async () => {
    const { client } = makeClient(() => ({ data: null, error: { message: "boom" } }));
    expect(await readViewerAum(client, ["a"])).toBeNull();
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });

  it("a successful read never calls the hold callback", async () => {
    const hold = vi.fn();
    const { client } = makeClient((chunk) => ({ data: rowsFor(chunk), error: null }));
    await readViewerAum(client, ids(2), hold);
    expect(hold).not.toHaveBeenCalled();
  });

  it("a failing chunk fails the whole read (a partial map would show a column of some figures) and reports once", async () => {
    const { client } = makeClient((chunk, i) =>
      i === 1 ? { data: null, error: { message: "boom" } } : { data: rowsFor(chunk), error: null },
    );
    expect(await readViewerAum(client, ids(1001))).toBeNull();
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });

  it("skips malformed rows, keeps the good ones and reports once", async () => {
    const { client } = makeClient(() => ({
      data: [
        { strategy_id: "a", aum: 10 },
        { strategy_id: "", aum: 11 },
        { strategy_id: "c", aum: "12" },
        { strategy_id: "d", aum: Number.NaN },
        null,
      ],
      error: null,
    }));
    const got = await readViewerAum(client, ["a", "c", "d"]);
    expect([...got!.entries()]).toEqual([["a", 10]]);
    expect(order).toEqual(["console", "sentry"]);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });

  it("wholly malformed rows are a failed read: null, reported once", async () => {
    const { client } = makeClient(() => ({ data: [{ strategy_id: 7, aum: 1 }, { aum: 2 }], error: null }));
    expect(await readViewerAum(client, ["a"])).toBeNull();
    expect(captureToSentry).toHaveBeenCalledTimes(1);
  });
});

describe("mergeListAum - all or nothing (285.1 D-05)", () => {
  const rows = [{ id: "a", name: "A" }, { id: "b", name: "B" }];

  it("every listed id answered: showAum and each row's aum from the map, a null included", () => {
    const out = mergeListAum(rows, new Map<string, number | null>([["a", 5], ["b", null]]));
    expect(out.showAum).toBe(true);
    expect(out.rows).toEqual([
      { id: "a", name: "A", aum: 5 },
      { id: "b", name: "B", aum: null },
    ]);
  });

  it("one listed id missing from the answer drops the column and adds no own aum key", () => {
    const out = mergeListAum(rows, new Map<string, number | null>([["a", 5]]));
    expect(out.showAum).toBe(false);
    expect(out.rows).toEqual(rows);
    for (const r of out.rows) expect(Object.prototype.hasOwnProperty.call(r, "aum")).toBe(false);
  });

  it("a failed read (null) drops the column and adds no own aum key", () => {
    const out = mergeListAum(rows, null);
    expect(out.showAum).toBe(false);
    for (const r of out.rows) expect(Object.prototype.hasOwnProperty.call(r, "aum")).toBe(false);
  });

  it("an empty list with an answer shows the column; with a failed read it does not", () => {
    expect(mergeListAum([], new Map())).toEqual({ rows: [], showAum: true });
    expect(mergeListAum([], null).showAum).toBe(false);
  });

  it("does not mutate its input rows", () => {
    const input = [{ id: "a" }];
    mergeListAum(input, new Map<string, number | null>([["a", 1]]));
    expect(Object.prototype.hasOwnProperty.call(input[0], "aum")).toBe(false);
  });
});

describe("the module is client-importable (src/lib/wizard/draft-query.ts imports it as a value)", () => {
  it("its import lines are exactly the SupabaseClient type and captureToSentry", () => {
    const source = readFileSync(resolve(__dirname, "dollar-figures.ts"), "utf8");
    const imports = source.split("\n").filter((l) => /^import\b/.test(l));
    expect(imports).toEqual([
      'import type { SupabaseClient } from "@supabase/supabase-js";',
      'import { captureToSentry } from "@/lib/sentry-capture";',
    ]);
  });
});
