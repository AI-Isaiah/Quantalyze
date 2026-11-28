/**
 * Phase 262 OKXREACHGUARD plan 04 (part 3 of the phase; founder ruling of 28 Nov 2026, scope item
 * (3): "show the gap days to viewers") - the ONE parser of `data_quality_flags.mark_gap_days` and
 * the ONE composer of the sentences that name it.
 *
 * What the flag is. `apply_marks` (rule 7) lists a day when it has no return row of its own: either
 * the day carries no mark, or its mark has no usable base. The next mark's single return covers the
 * move across the skipped days (rule 5), so the cumulative return stays exact. The series runner
 * keeps the rows on or after `marks_covered_from` as stored, with no reindex, so volatility and
 * Sharpe are computed over that many fewer days. The derive writes the list and the compute step
 * carries it into the published flags; until this module no `src/` file read it.
 *
 * Why a malformed value is an explicit line and never silence (Phase 210 D-17/D-18): a flag that
 * is not a list of real days cannot be shown as "no gap days", because that would read as a clean
 * record. It reads as unavailable. An absent flag and an empty list both read as none.
 *
 * Its own module, not an addition to `unit-segments.ts`: that file is by its own header the one
 * parser of a unit switch. The composer sits beside `unitSwitchKpiNote` at the render site and in
 * shape.
 *
 * Isomorphic and React-free. Days print only through `formatUnpricedDays` (`returns-unit.ts`), and
 * no date is a literal in this file.
 */

import { formatUnpricedDays, parseIsoDay } from "./returns-unit";

/** The sentinel for a flag that is present but not a list of real calendar days. */
export type MarkGapDaysReading = string[] | "malformed" | null;

/**
 * Parse an untrusted `mark_gap_days` flag. Absent (`undefined`/`null`) and an empty list are
 * `null`. A list of real `YYYY-MM-DD` days is returned de-duplicated and ascending, so a count is a
 * count of distinct days. Anything else (not an array, a non-string element, a non-calendar day)
 * is `"malformed"`: never a partial list.
 */
export function parseMarkGapDays(raw: unknown): MarkGapDaysReading {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return "malformed";
  if (raw.length === 0) return null;
  const days = new Set<string>();
  for (const d of raw) {
    if (typeof d !== "string" || parseIsoDay(d) === null) return "malformed";
    days.add(d);
  }
  return [...days].sort();
}

/**
 * The payload fields for a flag, by spread: `{}` for absent (so an absent payload stays
 * byte-identical), `{ markGapDays }` for a list, `{ markGapDaysUnavailable: true }` for malformed.
 */
export function markGapPayloadFields(raw: unknown): { markGapDays?: string[]; markGapDaysUnavailable?: true } {
  const reading = parseMarkGapDays(raw);
  if (reading === null) return {};
  if (reading === "malformed") return { markGapDaysUnavailable: true };
  return { markGapDays: reading };
}

/**
 * The Main metrics note: the count and the days, what the next return does with them, and what the
 * volatility and Sharpe figures lose. `day`/`days` and `its`/`their` agree with the count. True for
 * both causes rule 7 lists, so it says "no daily return" and not "no balance reading".
 */
export function markGapKpiNote(days: readonly string[]): string {
  const m = days.length;
  return (
    `No daily return for ${m} ${m === 1 ? "day" : "days"}: ${formatUnpricedDays(days)}. ` +
    `The next return carries ${m === 1 ? "its" : "their"} move, so the cumulative return is exact ` +
    `and volatility and Sharpe use ${m} fewer ${m === 1 ? "day" : "days"}.`
  );
}

/** The line shown when the published flag did not read: the days are unknown, so say that. */
export function markGapUnavailableNote(): string {
  return "The days with no daily return are not available for this record.";
}
