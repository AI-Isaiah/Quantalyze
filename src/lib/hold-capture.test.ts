/**
 * Phase 297 review (SFH M1): `holdCapture` keeps a `captureToSentry` chain alive past the
 * response. It must hand the chain to `after()` (so a 200 that degrades to "no AUM column"
 * is not reaped before Sentry flushes), and it must never throw into the read when `after()`
 * is unavailable outside a request scope.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));
const flush = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({ flush }));

import { holdCapture } from "./hold-capture";

beforeEach(() => {
  after.mockReset();
  flush.mockReset();
  flush.mockResolvedValue(true);
});

describe("holdCapture", () => {
  it("schedules the capture through after() and flushes Sentry once it settles", async () => {
    let settled = false;
    const capture = new Promise<void>((r) =>
      setTimeout(() => {
        settled = true;
        r();
      }, 0),
    );
    holdCapture(capture);
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0]();
    expect(settled).toBe(true);
    expect(flush).toHaveBeenCalledWith(2000);
  });

  it("a rejecting capture still flushes and never rejects the held callback", async () => {
    holdCapture(Promise.reject(new Error("capture failed")));
    await after.mock.calls[0][0](); // a rejection here would fail the test
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("outside a request scope after() throws: it falls back and does not throw", async () => {
    after.mockImplementation(() => {
      throw new Error("after() outside a request scope");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => holdCapture(Promise.resolve())).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
