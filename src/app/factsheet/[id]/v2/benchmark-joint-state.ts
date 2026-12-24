import { flatLegReason, jointScope, jointSessionsNote, pairedFloorReason } from "@/lib/factsheet/joint";
import { benchmarkWithheldReason } from "@/lib/factsheet/returns-unit";
import type { ComparatorBlock, JointMetrics } from "@/lib/factsheet/types";
import { widenedShortNote, widenedWithheldReason, type FigureRecord } from "@/lib/figure-gate";
import type { Basis } from "./basis-context";

/**
 * Phase 283 plan 06 (UPKP-02, conflict C4): the ONE place the factsheet decides what its
 * benchmark greeks say. CONTEXT's one-source rule (Phase 194 FIGURETRUTH) is that the Advanced
 * greeks table reads the SAME values the Detailed metrics rail and the KPI strip read, never a
 * re-derivation, so both decisions live here and plan 283-09's table calls both:
 *
 *  - `benchmarkJointState`: the rail's Benchmark section, moved verbatim out of
 *    `MetricsColumn`'s `benchmarkSection` (native-unit reason, computed joint with its flat-leg
 *    reason and annualization note, paired-floor reason, or no section).
 *  - `relativeFiguresShown`: the KPI strip's alpha / IR show-or-dash predicate, moved verbatim
 *    out of `KpiStrip`.
 *  - `jointAnnualizationNote`: the muted overlap line under the joint figures.
 *
 * Pure: no React, no hooks, and no import from `MetricsColumn.tsx`, so neither the rail nor the
 * panel creates an import cycle.
 */

export const UNKNOWN_RECORD: FigureRecord = { spanDays: null, observations: null, crypto: false };

/**
 * Phase 194 (D-11 as superseded by D-15): the one muted line under section IV's joint figures.
 * Withheld only when the TOTAL record fails the gate (the wording names the record's own
 * bound and count, never the overlap); short when the overlap is under a year. Absent marker,
 * or a withheld verdict with no record to name, prints no line.
 */
export function jointAnnualizationNote(
  marker: ComparatorBlock["jointAnnualization"],
  record: FigureRecord | null,
): string | undefined {
  if (!marker) return undefined;
  if (marker.unreadable) return widenedWithheldReason("overlap", { ...(record ?? UNKNOWN_RECORD), unreadable: true });
  if (marker.state === "withheld") return record ? widenedWithheldReason("overlap", record) : undefined;
  return widenedShortNote("overlap", marker.days);
}

export type BenchmarkJointState = {
  title: string;
  joint: JointMetrics | null;
  reason?: string;
  /** `joint-floor-reason` for the native-unit and paired-floor arms; the joint arm uses the flat-leg id. */
  reasonTestId: "joint-floor-reason" | "joint-flat-leg-reason";
  annualizationNote?: string;
};

export function benchmarkJointState(input: {
  returnsUnit: string | null | undefined;
  convertedFrom: string | null | undefined;
  cmpKey: "btc" | "spx" | "none";
  /** The active comparator's short name; absent when no comparator is active. */
  shortName: string | undefined;
  block: ComparatorBlock;
  wholeRecordWithheld: boolean;
  selected: boolean;
  figureRecord: FigureRecord | null;
  benchThrough: string | null;
}): BenchmarkJointState | null {
  const { returnsUnit, convertedFrom, cmpKey, shortName: bn, block, wholeRecordWithheld, selected, figureRecord, benchThrough } = input;
  if (returnsUnit && cmpKey === "none") {
    // Phase 164.6.6.2 (D-10, UI-SPEC A15): a strategy whose returns are in a native
    // unit has no BTC benchmark (measured in BTC it is a flat line; the USD-priced
    // one mixes units), so the section stays, every row reads "—", and one line says why
    // ("show null with the reason"). With SPX active the arms below render as today.
    return {
      title: "Benchmark — vs BTC",
      joint: null,
      // Phase 164.6.6.2.1 (D-15): the USD view's returns were CONVERTED, so the
      // native view's "flat line" sentence is false there; it says why in its own words.
      reason:
        convertedFrom != null
          ? `Not measurable: ${benchmarkWithheldReason(returnsUnit, convertedFrom)}, so they carry the ${convertedFrom} price by construction.`
          : `Not measurable: ${benchmarkWithheldReason(returnsUnit)}. A BTC benchmark measured in ${returnsUnit} is a flat line.`,
      reasonTestId: "joint-floor-reason",
    };
  }
  if (block.joint) {
    return {
      title: `Benchmark — vs ${bn}`,
      // Phase 164.6.6.3.3 (D-04, UI-SPEC 2.2): a flat strategy leg's joint carries NaN for
      // alpha, beta, IR and the captures ("—") and the block's `flatLeg` marker picks the
      // one muted reason line. The marker, never the NaN values, selects it.
      joint: wholeRecordWithheld ? null : block.joint,
      reason: block.flatLeg && !wholeRecordWithheld ? flatLegReason(jointScope(block, selected)) : undefined,
      reasonTestId: "joint-flat-leg-reason",
      annualizationNote: wholeRecordWithheld
        ? undefined
        : [jointSessionsNote(block), jointAnnualizationNote(block.jointAnnualization, figureRecord)].filter(Boolean).join(" ") || undefined,
    };
  }
  if (block.jointWithheld && bn != null) {
    // 169.4 review round 2 (SFH-R2 MEDIUM-2): below the paired floor the section
    // stays, every joint figure reads "—" and one muted line names the
    // cause in the Allocations widget's words. No figure is shown (D-69).
    return {
      title: `Benchmark — vs ${bn}`,
      joint: null,
      reason: pairedFloorReason(
        bn,
        block.jointWithheld.paired,
        // D-85: inside a window the count is the slice's, named as the range's.
        jointScope(block, selected),
        block.jointWithheld.floor,
        // D-08 (170.6): dated only when the comparator's prices end before the strategy's.
        benchThrough,
      ),
      reasonTestId: "joint-floor-reason",
    };
  }
  return null;
}

/**
 * Whether the KPI strip's alpha and IR cells show the active comparator's joint (true) or read
 * "—" (false). Hoisted verbatim from `KpiStrip`:
 *
 *  - `suppressRelative`: a persisted-overlay basis whose own bundle is absent reads the CASH joint,
 *    which would mislabel cash under a non-cash story (Phase 133 SMTM-01; cash is never suppressed).
 *  - `relativeWithheld` (Phase 164.6.6.3.3 plan 13, D-15, review WR-04): on a Withheld row at full
 *    history the joint compounds across the very break the note names, so it dashes too. Not inside
 *    a selected window (D-78) and not under a what-if; Phase 252 (W3): `rangeWithheld` adds the one
 *    cause withheld inside a range as well.
 */
export function relativeFiguresShown(input: {
  basis: Basis;
  mtmBundlePresent: boolean;
  smoothedBundlePresent: boolean;
  selected: boolean;
  rangeWithheld: boolean;
  leverageApplied: boolean;
  headlineWithheld: boolean;
}): boolean {
  const { basis, mtmBundlePresent, smoothedBundlePresent, selected, rangeWithheld, leverageApplied, headlineWithheld } = input;
  const suppressRelative =
    (basis === "mark_to_market" && !mtmBundlePresent) ||
    (basis === "smoothed_mtm" && !smoothedBundlePresent);
  const relativeWithheld = (!selected || rangeWithheld) && !leverageApplied && headlineWithheld;
  return !(suppressRelative || relativeWithheld);
}
