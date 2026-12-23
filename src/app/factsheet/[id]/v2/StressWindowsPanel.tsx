"use client";

import { ResponsiveTable } from "@/components/ResponsiveTable";
import { benchmarkWithheldReason, withUnit } from "@/lib/factsheet/returns-unit";
import { drawdownTone, signTone } from "@/lib/factsheet/display-sign";
import { formatDay } from "@/lib/utils";

import { usePayload } from "./factsheet-context";
import { useBasisSeriesView } from "./basis-context";
import { pct, pctSigned } from "./format";

/**
 * Named market-stress windows — how the strategy fared during specific
 * catastrophes (FTX, SVB, COVID, TerraLuna, etc.). Allocators want to see
 * tail-event behavior, not just headline DDs. Windows outside the observed
 * series are dropped server-side.
 */
export function StressWindowsPanel() {
  // Phase 103 (MTM-04): MIXED panel. Its strategy columns (stratReturn/stratMaxDD)
  // recompute from the MTM series → follow the active basis; the benchmark column
  // is basis-invariant BY CONSTRUCTION (same BTC series aligned to the MTM axis, no
  // new math). The whole stressWindows block is in the bundle; cash view === payload.
  const payload = usePayload();
  const view = useBasisSeriesView(payload);
  // Phase 164.6.6.2 (D-10, UI-SPEC A19): the benchmark column is BTC by construction, so
  // for a strategy whose returns are in a native unit its cells are passed as null and
  // take the existing null-bench form ("—", muted). The strategy columns are the
  // strategy's own series and stay.
  const unit = payload.returnsUnit ?? null;
  const { windows, benchName, totalCatalogued, droppedOutOfRange, droppedPartial, unreadable } = view.stressWindows;
  // 194.2 R2: an unreadable first date withholds the windows, in the one phrasing the figure
  // gate's reasons use ("… are not shown: the record's dates could not be read.").
  if (unreadable) {
    return (
      <figure className="flex flex-col gap-2">
        <header>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            Stress Windows
          </h3>
          <p className="text-fixed-11 text-text-muted">
            Stress windows are not shown: the record&apos;s dates could not be read.
          </p>
        </header>
      </figure>
    );
  }
  // Honest empty state when nothing in our catalogue overlaps the observation
  // window — better to render a one-liner than silently disappear.
  if (windows.length === 0) {
    if (totalCatalogued === 0) return null;
    return (
      <figure className="flex flex-col gap-2">
        <header>
          <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
            Stress Windows
          </h3>
          <p className="text-fixed-11 text-text-muted">
            All {totalCatalogued} catalogued stress windows for this asset class occurred outside this
            strategy&apos;s observation period — none can be evaluated.
          </p>
        </header>
      </figure>
    );
  }
  return (
    <figure
      className="flex flex-col gap-2"
      style={{ contentVisibility: "auto", containIntrinsicSize: `auto ${windows.length * 36 + 100}px` }}
    >
      <header>
        <h3 className="text-small font-semibold uppercase tracking-[0.14em] text-text-primary">
          Stress Windows
        </h3>
        <p className="text-fixed-11 text-text-muted">
          {unit === null
            ? `strategy vs ${benchName} compounded return + max drawdown during named market events`
            : `${withUnit("strategy compounded return", unit)} + max drawdown during named market events · ${benchName} column not shown: ${benchmarkWithheldReason(unit, payload.convertedFrom)}`}
          {(droppedOutOfRange > 0 || droppedPartial > 0) && (
            <>
              {" "}· evaluating {windows.length} of {totalCatalogued} catalogued events
              {droppedOutOfRange > 0 && `; ${droppedOutOfRange} outside observation period`}
              {droppedPartial > 0 && `; ${droppedPartial} left out because the record covers too little of them`}
            </>
          )}
        </p>
      </header>
      <ResponsiveTable label="Stress windows">
      <table className="w-full text-fixed-11">
        <thead>
          <tr className="border-b border-text">
            <th className="py-1.5 pr-2 text-left font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              Event
            </th>
            <th className="py-1.5 px-2 text-left font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              Window
            </th>
            <th className="py-1.5 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              Days
            </th>
            <th className="py-1.5 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              Strategy
            </th>
            <th className="py-1.5 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              Strat DD
            </th>
            <th className="py-1.5 px-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              {benchName}
            </th>
            <th className="py-1.5 pl-2 text-right font-mono text-micro uppercase tracking-[0.14em] text-text-muted">
              {benchName} DD
            </th>
          </tr>
        </thead>
        <tbody>
          {windows.map(win => {
            const w = unit === null ? win : { ...win, benchReturn: null, benchMaxDD: null };
            return (
            <tr key={w.name} className="border-b border-border/30 last:border-0">
              <td className="py-1.5 pr-2">
                <div className="font-medium text-text-primary">
                  {w.name}
                  {w.coverage === "partial" && (
                    <span
                      className="ml-1.5 inline-block px-1 py-px text-micro uppercase font-mono tracking-[0.14em] rounded-sm"
                      style={{ backgroundColor: "var(--color-surface-subtle)", color: "var(--color-warning)" }}
                      title={`Observed ${w.days} of ${w.expectedCalendarDays} expected days`}
                    >
                      partial
                    </span>
                  )}
                </div>
                <div className="text-fixed-10 text-text-muted">{w.note}</div>
              </td>
              <td className="py-1.5 px-2 font-mono tabular-nums text-text-2 whitespace-nowrap">
                {formatDay(w.start)} → {formatDay(w.end)}
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums text-text-2">
                {w.days}d{w.coverage === "partial" && <span className="text-text-muted">/{w.expectedCalendarDays}</span>}
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums" style={toneStyle(signTone(w.stratReturn, 1, 100))}>
                {pctSigned(w.stratReturn)}
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums" style={toneStyle(drawdownTone(w.stratMaxDD, 2, 100))}>
                {pct(w.stratMaxDD, 2)}
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums" style={benchStyle(w.benchReturn, signTone(w.benchReturn, 1, 100))}>
                {pctSigned(w.benchReturn)}
              </td>
              <td className="py-1.5 pl-2 text-right font-mono tabular-nums" style={benchStyle(w.benchMaxDD, drawdownTone(w.benchMaxDD, 2, 100))}>
                {pct(w.benchMaxDD, 2)}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      </ResponsiveTable>
    </figure>
  );
}

/**
 * Phase 170.6 (D-03, D-04, D-05): a cell is red or green by the sign of the value ROUNDED to
 * the precision it prints at (`signTone`, `drawdownTone` in display-sign), and a rounded zero
 * carries no colour. This function only maps a tone to a colour token.
 */
function toneStyle(tone: "positive" | "negative" | undefined): { color: string } | undefined {
  if (tone === "positive") return { color: "var(--color-positive)" };
  if (tone === "negative") return { color: "var(--color-negative)" };
  return undefined;
}

/** CR-01 (SC3): a null bench field is an uncovered comparator day inside the
 *  window — rendered "—" in the muted color, never as a green 0%. */
function benchStyle(v: number | null, tone: "positive" | "negative" | undefined): { color: string } | undefined {
  return v == null ? { color: "var(--color-text-muted)" } : toneStyle(tone);
}
