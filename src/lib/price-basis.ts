/**
 * Phase 291 FXCONVERT plan 03 (FX-03) — the stored basis of a euro-valued row.
 *
 * Plan 291-02 values a euro spot row at the ECB reference rate and stores
 * `allocator_holdings.raw_payload.price_basis = {unit, rate, fixing_day}` beside
 * it. The Holdings tab states the basis from that stored object only: the symbol
 * never triggers it, and a rate is never printed without its own fixing day
 * (DESIGN.md Numbers Contract, UI-SPEC OI-5).
 *
 * `raw_payload` is worker-written jsonb read through the owner's client, so its
 * shape is untrusted. `readPriceBasis` is the one boundary parser: anything that
 * is not exactly a EUR basis with a finite positive rate and a calendar-valid
 * fixing day reads as absent. No log: an absent basis is the normal case for
 * every non-euro row.
 */
import { formatCloseDay } from "@/lib/factsheet/returns-unit";

export type PriceBasis = { unit: "EUR"; rate: number; fixingDay: string };

export function readPriceBasis(raw: unknown): PriceBasis | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.unit !== "EUR") return null;
  const rate = o.rate;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  const day = o.fixing_day;
  if (typeof day !== "string" || formatCloseDay(day) === "—") return null;
  return { unit: "EUR", rate, fixingDay: day };
}
