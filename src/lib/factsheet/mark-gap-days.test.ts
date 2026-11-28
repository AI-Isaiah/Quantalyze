import { describe, it, expect } from "vitest";
import { markGapKpiNote, markGapPayloadFields, markGapUnavailableNote, parseMarkGapDays } from "./mark-gap-days";

/**
 * Phase 262 OKXREACHGUARD plan 04 (SC-4) - the parser and the composers of the mark-gap
 * disclosure.
 *
 * WHY these cases matter: the flag is worker-written JSONB read by an anonymous viewer, so the
 * parser is the trust boundary. A malformed value must read as unavailable, never as a partial
 * list (invented days) and never as nothing (a record that looks clean). Every expected sentence
 * is a typed literal, so a copy or date-format drift fails here; the composer's own output is
 * never the oracle.
 */

describe("parseMarkGapDays", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty list", []],
  ])("%s reads as absent (null)", (_l, raw) => {
    expect(parseMarkGapDays(raw)).toBeNull();
  });

  it("returns real ISO days ascending and de-duplicated", () => {
    expect(parseMarkGapDays(["2026-11-25", "2026-11-24", "2026-11-25"])).toEqual(["2026-11-24", "2026-11-25"]);
  });

  it.each([
    ["a string", "2026-11-24"],
    ["an object", { a: 1 }],
    ["a number", 5],
    ["a non-string element", ["2026-11-24", 20261125]],
    ["a non-calendar day", ["2026-02-30"]],
    ["a non-ISO day", ["24 Nov"]],
    ["one bad day among good ones", ["2026-11-24", "2026-13-01"]],
  ])("%s is malformed, never a partial list", (_l, raw) => {
    expect(parseMarkGapDays(raw)).toBe("malformed");
  });
});

describe("markGapPayloadFields", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty list", []],
  ])("%s spreads to nothing, so an absent payload stays byte-identical", (_l, raw) => {
    expect(markGapPayloadFields(raw)).toEqual({});
    expect(Object.keys(markGapPayloadFields(raw))).toHaveLength(0);
  });

  it("a list spreads as markGapDays", () => {
    expect(markGapPayloadFields(["2026-11-25", "2026-11-24"])).toEqual({ markGapDays: ["2026-11-24", "2026-11-25"] });
  });

  it("a malformed value spreads as markGapDaysUnavailable only", () => {
    expect(markGapPayloadFields(["2026-02-30"])).toEqual({ markGapDaysUnavailable: true });
    expect(markGapPayloadFields("x")).toEqual({ markGapDaysUnavailable: true });
  });
});

describe("markGapKpiNote", () => {
  const norm = (s: string) => s.replace(/ /g, " ");

  it("three contiguous days: the count, one run, plural agreement", () => {
    expect(norm(markGapKpiNote(["2026-11-24", "2026-11-25", "2026-11-26"]))).toBe(
      "No daily return for 3 days: Nov 24, 2026 – Nov 26, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 3 fewer days.",
    );
  });

  it("one day: singular agreement throughout", () => {
    expect(norm(markGapKpiNote(["2026-11-25"]))).toBe(
      "No daily return for 1 day: Nov 25, 2026. The next return carries its move, so the cumulative return is exact and volatility and Sharpe use 1 fewer day.",
    );
  });

  it("non-contiguous days: every run is listed, the count is of days", () => {
    expect(norm(markGapKpiNote(["2026-11-20", "2026-11-24", "2026-11-25"]))).toBe(
      "No daily return for 3 days: Nov 20, 2026; Nov 24, 2026 – Nov 25, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 3 fewer days.",
    );
  });
});

describe("markGapUnavailableNote", () => {
  it("says the days are unavailable, with no day in it", () => {
    expect(markGapUnavailableNote()).toBe("The days with no daily return are not available for this record.");
  });
});
