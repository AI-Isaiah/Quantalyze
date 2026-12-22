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

  describe("readKeyContributions: absent is not empty is not entries", () => {
    it.each([
      ["a payload that is not an object", "nope"],
      ["a null payload", null],
      ["a version 1 payload", payload({ version: 1 })],
      ["an untrustworthy payload", payload({ is_trustworthy: false })],
      ["a payload with no field (written before 293)", payload({ key_contributions: undefined })],
    ])("%s reads null and reports nothing", (_name, input) => {
      expect(readKeyContributions(input)).toBeNull();
      expect(captureToSentry).not.toHaveBeenCalled();
    });

    it("a present empty list reads [] and reports nothing", () => {
      expect(readKeyContributions(payload({ key_contributions: [] }))).toEqual([]);
      expect(captureToSentry).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });

  describe("readKeyContributions: a list the app cannot trust reads [] and reports once, counts only", () => {
    const SECRET_ID = "key-secret-77";
    const AMOUNT = 0.987654;
    const good = { api_key_id: "key-a", contribution_ytd: 0.01 };
    it.each([
      ["a non-array value", { not: "a list" }],
      ["a null value", null],
      ["a string amount", [good, { api_key_id: SECRET_ID, contribution_ytd: String(AMOUNT) }]],
      ["a null amount", [good, { api_key_id: SECRET_ID, contribution_ytd: null }]],
      ["a missing amount", [good, { api_key_id: SECRET_ID }]],
      ["a non-finite amount", [good, { api_key_id: SECRET_ID, contribution_ytd: Number.POSITIVE_INFINITY }]],
      ["an empty id", [good, { api_key_id: "", contribution_ytd: AMOUNT }]],
      ["a non-string id", [good, { api_key_id: 7, contribution_ytd: AMOUNT }]],
      ["a missing id", [good, { contribution_ytd: AMOUNT }]],
      ["a non-object entry", [good, "key-secret-77"]],
      ["a repeated id", [good, { api_key_id: SECRET_ID, contribution_ytd: AMOUNT }, { api_key_id: SECRET_ID, contribution_ytd: AMOUNT }]],
    ])("%s reads [] with exactly one counts-only report", (_name, list) => {
      expect(readKeyContributions(payload({ key_contributions: list }))).toEqual([]);
      expect(captureToSentry).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const message = (captureToSentry.mock.calls[0][0] as Error).message;
      expect(message).toMatch(/received \d+, kept \d+/);
      for (const text of [message, String(errorSpy.mock.calls[0][0])]) {
        expect(text).not.toContain(SECRET_ID);
        expect(text).not.toContain("key-a");
        expect(text).not.toContain("0.987");
      }
    });
  });

  describe("readReturnLegs: the roster is never filtered", () => {
    it.each([
      ["a payload that is not an object", 42],
      ["an untrustworthy payload", payload({ is_trustworthy: false })],
      ["a version 1 payload", payload({ version: 1 })],
      ["a payload with no roster field", payload({ return_legs: undefined })],
    ])("%s reads null and reports nothing", (_name, input) => {
      expect(readReturnLegs(input)).toBeNull();
      expect(captureToSentry).not.toHaveBeenCalled();
    });

    it("an id no api_keys row holds still counts as a leg", () => {
      expect(readReturnLegs(payload({ return_legs: ["unknown-id"] }))).toEqual(["unknown-id"]);
      expect(captureToSentry).not.toHaveBeenCalled();
    });

    it("an empty roster reads []", () => {
      expect(readReturnLegs(payload({ return_legs: [] }))).toEqual([]);
      expect(captureToSentry).not.toHaveBeenCalled();
    });

    it.each([
      ["a non-string entry", ["secret-leg-1", 7]],
      ["an empty-string entry", [""]],
      ["a non-array value", "secret-leg-1"],
    ])("%s reads null with exactly one counts-only report", (_name, roster) => {
      expect(readReturnLegs(payload({ return_legs: roster }))).toBeNull();
      expect(captureToSentry).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const message = (captureToSentry.mock.calls[0][0] as Error).message;
      expect(message).toMatch(/received \d+, kept \d+/);
      expect(message).not.toContain("secret-leg-1");
    });
  });
});
