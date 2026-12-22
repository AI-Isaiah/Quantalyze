/**
 * Phase 291 FXCONVERT plan 03 (FX-03, T-291-09) — `readPriceBasis` is the one
 * boundary parser of worker-written jsonb. Every malformed shape reads as absent
 * (null); only a EUR basis with a finite positive number rate and a
 * calendar-valid fixing day is returned. Every expectation is typed literally.
 */
import { describe, it, expect } from "vitest";
import { readPriceBasis } from "./price-basis";

const VALID = { unit: "EUR", rate: 1.0842, fixing_day: "2026-12-18" };

describe("readPriceBasis", () => {
  it("reads the valid stored object", () => {
    expect(readPriceBasis(VALID)).toEqual({ unit: "EUR", rate: 1.0842, fixingDay: "2026-12-18" });
  });

  it.each([
    ["a unit other than EUR", { ...VALID, unit: "GBP" }],
    ["a lower-case unit", { ...VALID, unit: "eur" }],
    ["a rate of 0", { ...VALID, rate: 0 }],
    ["a negative rate", { ...VALID, rate: -1 }],
    ["a NaN rate", { ...VALID, rate: Number.NaN }],
    ["an infinite rate", { ...VALID, rate: Number.POSITIVE_INFINITY }],
    ["a boolean rate", { ...VALID, rate: true }],
    ["a string rate", { ...VALID, rate: "1.08" }],
    ["a calendar-invalid fixing day", { ...VALID, fixing_day: "2026-02-31" }],
    ["a compact fixing day", { ...VALID, fixing_day: "20261218" }],
    ["a non-string fixing day", { ...VALID, fixing_day: 20261218 }],
    ["a missing unit", { rate: 1.0842, fixing_day: "2026-12-18" }],
    ["a missing rate", { unit: "EUR", fixing_day: "2026-12-18" }],
    ["a missing fixing day", { unit: "EUR", rate: 1.0842 }],
    ["null", null],
    ["undefined", undefined],
    ["an array", [VALID]],
    ["a string", "EUR"],
    ["a number", 1.0842],
  ])("reads %s as absent", (_label, raw) => {
    expect(readPriceBasis(raw)).toBeNull();
  });
});
