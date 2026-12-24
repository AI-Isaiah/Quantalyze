/**
 * Phase 305: `readSyncStatus` keeps "no row" and "the read failed" apart. The poller
 * ends an attempt with "nothing recorded yet" only on a clean no-row read, so a
 * failed read that came back as no row would put a false sentence on the screen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSyncStatus } from "./sync-status";

const ROW = {
  computation_status: "failed",
  computation_error: "Example curated reason.",
  computed_at: "2026-08-04T11:39:35.342759+00:00",
  computation_error_job_id: "6f1c2d3e-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answer = (res: Response | Error) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    if (res instanceof Error) throw res;
    return res;
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("readSyncStatus", () => {
  it("asks this strategy's route, uncached, and returns the row", async () => {
    const fetchSpy = answer(json({ row: ROW }));
    await expect(readSyncStatus("strat-1")).resolves.toEqual({ data: ROW, error: null });
    expect(fetchSpy.mock.calls).toEqual([["/api/strategies/strat-1/sync-status", { cache: "no-store" }]]);
  });

  it.each([
    ["a null row", () => json({ row: null })],
    ["the route's own 404", () => json({ error: "Not found" }, 404)],
  ])("%s is a clean read with no row", async (_name, res) => {
    answer(res());
    await expect(readSyncStatus("strat-1")).resolves.toEqual({ data: null, error: null });
  });

  it.each([
    ["a 401", () => json({ error: "Unauthorized" }, 401), "401"],
    ["a 429", () => json({ error: "Too many requests" }, 429), "429"],
    ["a 500", () => json({ error: "Lookup failed" }, 500), "500"],
    ["a 404 page that is not the route's", () => new Response("<html></html>", { status: 404 }), "404"],
    ["a 200 page that is not the route's", () => new Response("<html></html>"), ""],
    ["a 200 body with no row field", () => json({}), ""],
  ])("%s is a failed read at once, never no row, and does not throw", async (_name, res, code) => {
    const fetchSpy = answer(res());
    const got = await readSyncStatus("strat-1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(got.data).toBeNull();
    expect(got.error?.code).toBe(code);
    expect(got.error?.message).toBeTruthy();
  });

  // The pollers end a running sync as "Sync failed" after three failed reads.
  it.each([
    ["a rejected fetch", () => new TypeError("Failed to fetch"), ""],
    ["a 503", () => json({ error: "x" }, 503), "503"],
    ["a 520", () => json({ error: "x" }, 520), "520"],
  ])("%s is repeated after 1, 2 and 4 s before it counts as a failed read", async (_name, res, code) => {
    vi.useFakeTimers();
    const fetchSpy = answer(res());
    const read = readSyncStatus("strat-1");
    await vi.advanceTimersByTimeAsync(6_999);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    const got = await read;
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(got.data).toBeNull();
    expect(got.error?.code).toBe(code);
  });

  it("a request lost once still returns the row", async () => {
    vi.useFakeTimers();
    answer(json({ row: ROW })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const read = readSyncStatus("strat-1");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(read).resolves.toEqual({ data: ROW, error: null });
  });
});
