import { formatUnpricedDays } from "@/lib/factsheet/returns-unit";
import {
  TINY_BASE_ALL_TIME_FROM,
  TINY_BASE_FLOOR_BTC,
  TINY_BASE_FLOOR_USD,
  TINY_BASE_PERCENT,
  TINY_BASE_WINDOW_DAYS,
} from "@/lib/tiny-base-flag";

/**
 * Two sentences about how a record was measured, shared by the factsheet and My allocation: there
 * the factsheet stands closed, and the figures above it rest on the same days.
 */
export const OPTIONS_CASH_NOTE =
  "⚠ Some days on a Deribit account were measured against its cash balance, which leaves out open option positions, so their returns can be extreme.";

export function tinyBaseNote(days: string[]): string {
  const allTime = days.some((day) => day >= TINY_BASE_ALL_TIME_FROM)
    ? `or, from ${formatUnpricedDays([TINY_BASE_ALL_TIME_FROM])} on, of its highest balance ever, `
    : "";
  return `We leave out ${days.length} ${days.length === 1 ? "day" : "days"} on which an account was nearly empty (under ${TINY_BASE_PERCENT}% of its highest balance over the previous ${TINY_BASE_WINDOW_DAYS} days, ${allTime}and under $${TINY_BASE_FLOOR_USD.toLocaleString("en-US")}, or ${TINY_BASE_FLOOR_BTC} BTC on an account kept in BTC): ${formatUnpricedDays(days)}.`;
}
