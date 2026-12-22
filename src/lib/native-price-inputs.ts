/**
 * Phase 291 (FX-06). The values the dashboard shares with the Python compose about
 * a native-unit account's price inputs. Isomorphic: no server or client import.
 */

/**
 * How old an ECB fixing may be and still price a day, in calendar days. Python's
 * `fx_rates.FX_MAX_CARRY_DAYS` decides it; the literal pin
 * `src/__tests__/native-price-inputs-literal-pin.test.ts` reads that file raw and
 * fails if the two differ. Copy interpolates this constant and never types a digit.
 */
export const FX_MAX_CARRY_DAYS = 4;

/**
 * The closed set of price inputs an `unpriced_native_keys` entry may name: the
 * values of Python's `native_price_sources.PRICE_INPUT_BY_UNIT` (same pin).
 */
export const PRICE_INPUTS = ["btc_close", "eur_rate"] as const;

export type PriceInput = (typeof PRICE_INPUTS)[number];

/**
 * An entry's stored `input`. Absent reads "btc_close": a payload written before
 * 291 carries no field, and BTC was the only priced native unit. Anything else
 * that is not a member, a present null included, is null (no per-input sentence).
 */
export function readPriceInput(raw: unknown): PriceInput | null {
  if (raw === undefined) return "btc_close";
  return PRICE_INPUTS.find((input) => input === raw) ?? null;
}
