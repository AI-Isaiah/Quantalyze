import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const captureToSentry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry }));

import { readKeyContributions, readReturnLegs, type KeyContribution } from "./book-performance";

// ---------------------------------------------------------------------------
// Phase 293 plan 03 (PERF-01, PERF-02; T-293-07..09). The payload is worker-written
// JSONB and untrusted here, so every defence is its own arm.
// ---------------------------------------------------------------------------

function payload(over: Record<string, unknown> = {}) {
  return {
    version: 2,
    is_trustworthy: true,
    key_contributions: [
      { api_key_id: "key-a", contribution_ytd: 0.0123 },
      { api_key_id: "key-b", contribution_ytd: -0.004 },
    ],
    return_legs: ["key-a", "key-b"],
    ...over,
  };
}

describe("book-performance readers", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    captureToSentry.mockClear();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  describe("tracer: a payload shaped as the compose writes it", () => {
    it("readKeyContributions reads the entries in stored order and reports nothing", () => {
      expect(readKeyContributions(payload())).toEqual<KeyContribution[]>([
        { apiKeyId: "key-a", contributionYtd: 0.0123 },
        { apiKeyId: "key-b", contributionYtd: -0.004 },
      ]);
      expect(captureToSentry).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("readReturnLegs reads the stored roster and reports nothing", () => {
      expect(readReturnLegs(payload())).toEqual(["key-a", "key-b"]);
      expect(captureToSentry).not.toHaveBeenCalled();
    });
  });
});
