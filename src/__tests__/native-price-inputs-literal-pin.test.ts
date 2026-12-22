import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FX_MAX_CARRY_DAYS, PRICE_INPUTS } from "@/lib/native-price-inputs";

/**
 * Phase 291 plan 05 (FX-06) - the carry limit and the price-input tokens, one
 * value in two languages.
 *
 * Python decides both: `fx_rates.FX_MAX_CARRY_DAYS` is how old an ECB fixing may
 * be and still price a day, and `native_price_sources.PRICE_INPUT_BY_UNIT` is the
 * closed set of the token the compose writes on an `unpriced_native_keys` entry.
 * The dashboard reads that token and prints the carry limit by symbol. If the two
 * sides ever disagree, a token the writer knows reads as unknown (its sentence
 * silently disappears) or the page prints a limit the rule does not apply.
 *
 * Every Python file is read RAW from disk. Each read is asserted non-empty AND to
 * carry its own anchor, and the expected values are also written out once below as
 * independent literals, so neither side can drift together with the other.
 */

const PINNED_CARRY_DAYS = 4;
const PINNED_TOKENS = ["btc_close", "eur_rate"];

const root = process.cwd();
const ratesPath = join(root, "analytics-service", "services", "fx_rates.py");
const sourcesPath = join(root, "analytics-service", "services", "native_price_sources.py");

function read(path: string): string {
  expect(existsSync(path), `${path} must exist`).toBe(true);
  return readFileSync(path, "utf8");
}

/** The token set of the `PRICE_INPUT_BY_UNIT` dict literal, refusing any entry the pair pattern does not cover. */
function pythonTokens(source: string): string[] {
  const literal = /^PRICE_INPUT_BY_UNIT:[^=]*=\s*MappingProxyType\(\s*\{([^}]*)\}\s*\)/m.exec(source);
  expect(
    literal,
    "no `PRICE_INPUT_BY_UNIT: ... = MappingProxyType({...})` literal in native_price_sources.py",
  ).not.toBeNull();
  const pair = /"[^"]+"\s*:\s*"([^"]+)"/g;
  const tokens = [...literal![1].matchAll(pair)].map((m) => m[1]);
  expect(
    literal![1].replace(pair, "").replace(/[\s,]/g, ""),
    "PRICE_INPUT_BY_UNIT holds an entry that is not a \"unit\": \"token\" pair",
  ).toBe("");
  return tokens;
}

describe("291 FX-06 - every file the pin reads is present and carries its own anchor", () => {
  it("reads both Python files non-empty, each carrying its own anchor", () => {
    const rates = read(ratesPath);
    const sources = read(sourcesPath);
    for (const text of [rates, sources]) expect(text.length).toBeGreaterThan(0);
    expect(rates).toContain("def rate_for_day");
    expect(sources).toContain("def price_input_for");
  });
});

describe("291 FX-06 - the carry limit is the same number in Python and TypeScript", () => {
  it("the TS constant equals the integer in Python's FX_MAX_CARRY_DAYS line and the pinned literal", () => {
    const match = /^FX_MAX_CARRY_DAYS:\s*Final\s*=\s*([0-9]+)\s*$/m.exec(read(ratesPath));
    expect(match, "no `FX_MAX_CARRY_DAYS: Final = <int>` line in fx_rates.py").not.toBeNull();
    expect(FX_MAX_CARRY_DAYS).toBe(Number(match![1]));
    expect(FX_MAX_CARRY_DAYS).toBe(PINNED_CARRY_DAYS);
  });
});

describe("291 FX-06 - the price-input tokens are the same closed set in Python and TypeScript", () => {
  it("the TS set equals the values of Python's PRICE_INPUT_BY_UNIT and the pinned literal", () => {
    const python = [...new Set(pythonTokens(read(sourcesPath)))].sort();
    expect([...PRICE_INPUTS].sort()).toEqual(python);
    expect([...PRICE_INPUTS].sort()).toEqual(PINNED_TOKENS);
  });
});
