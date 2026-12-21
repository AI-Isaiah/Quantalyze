/**
 * Phase 292 plan 07 (EXPO-01, 288 §S6 Order) — the Exposure landmark.
 *
 * Top to bottom, in one column at full width, 16px apart (`gap-4`): the combined
 * card (`ExposureByClass`), the per-key table (`KeyExposureTable`), then the two
 * over-time charts. The shipped `lg:grid-cols-2` wrapper is gone on purpose
 * (UI-SPEC layout note), so no card or chart sits beside an empty cell, and the
 * section keeps `grid-cols-1` so a wide table scrolls inside its own
 * `ResponsiveTable` and never makes `#main-content` scroll sideways (Phase 170.2).
 *
 * A plain presentational component: no hooks and no state, imported only by the
 * client `HoldingsTabPanel`, which owns the memos. It adds no Next API. The
 * Total row of the per-key table prints the card's own figures through
 * `keyExposureTotals(snapshot)`, so the two cannot disagree.
 */

import type { ExposureSnapshot } from "@/lib/portfolio-exposure";
import { ExposureByClass } from "./widgets/positions/ExposureByClass";
import { KeyExposureTable } from "./widgets/positions/KeyExposureTable";
import { NetExposureChart } from "./widgets/positions/NetExposureChart";
import { AllocationOverTime } from "./widgets/allocation/AllocationOverTime";
import { keyExposureTotals, type KeyExposureRow } from "./lib/key-exposure";
import type { ExposureSectionData } from "./lib/exposure-props";

export function ExposureSection({
  snapshot,
  keyRows,
  netSeries,
  allocationSeries,
}: {
  snapshot: ExposureSnapshot | null;
  keyRows: KeyExposureRow[];
  netSeries: ExposureSectionData["netSeries"];
  allocationSeries: ExposureSectionData["allocationSeries"];
}) {
  return (
    <section aria-label="Exposure" className="grid grid-cols-1 gap-4">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-text-primary">
        Exposure
      </h3>
      <ExposureByClass snapshot={snapshot} />
      <KeyExposureTable rows={keyRows} totals={keyExposureTotals(snapshot)} />
      <NetExposureChart {...netSeries} />
      <AllocationOverTime {...allocationSeries} />
    </section>
  );
}
