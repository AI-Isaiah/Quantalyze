import { ResponsiveTable } from "@/components/ResponsiveTable";
import { UNKNOWN_KEY_STATUS_ROW_LABEL } from "@/lib/closed-sets";
import { formatUsd } from "@/lib/dollar-validation";
import { venueLabel } from "@/lib/display-labels";
import type { KeyExposureRow, keyExposureTotals } from "../../lib/key-exposure";

/**
 * Phase 292 plan 05 (EXPO-01, 288 §S6) — Exposure by key.
 *
 * A data panel under the combined `ExposureByClass` card: one row per connected
 * key (Gross, Net, Long, Short, Cash) and a Total row. Each figure is the
 * per-key split of the card (`keyExposureRows`), so the columns add up to it;
 * the Total row prints the card's OWN figures (`keyExposureTotals`), never a
 * re-sum of the rows.
 *
 * No Capital column: it waits for the held Capital plan, which follows 289's
 * per-key terminal. It is never printed as `—` and never filled from holdings.
 *
 * DESIGN.md Tables: a square data panel with a hairline border, figures in
 * Geist Mono tabular-nums. No figure is toned; a Net sign is a direction, not
 * a gain (UI-SPEC "Color semantic gates").
 *
 * Copy: only shipped strings. A key absent from the key list has no label, so
 * its Key cell prints the venue and the shipped `UNKNOWN_KEY_STATUS_ROW_LABEL`
 * as its caption, never the raw id (COPY-Q2, reported to the founder). A `—`
 * Cash cell renders as the card's does, with no sr-only text (COPY-Q1).
 */

const FIGURE_COLUMNS = [
  { id: "gross", header: "Gross" },
  { id: "net", header: "Net" },
  { id: "long", header: "Long" },
  { id: "short", header: "Short" },
  { id: "cash", header: "Cash" },
] as const;

const HEADER_CLASS =
  "px-4 py-3 font-metric text-micro font-semibold uppercase tracking-[0.14em] text-text-muted";
const FIGURE_CLASS =
  "px-4 py-3 text-right font-metric tabular-nums text-sm font-normal text-text-primary";

export function KeyExposureTable({
  rows,
  totals,
}: {
  rows: KeyExposureRow[];
  totals: ReturnType<typeof keyExposureTotals>;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-2">
      <h4 className="font-metric text-micro font-semibold uppercase tracking-[0.18em] text-text-muted">
        Exposure by key
      </h4>
      <div
        data-testid="key-exposure-panel"
        className="border border-border bg-surface"
      >
        <ResponsiveTable label="Exposure by key">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className={HEADER_CLASS}>
                  Key
                </th>
                {FIGURE_COLUMNS.map((c) => (
                  <th key={c.id} scope="col" className={`${HEADER_CLASS} text-right`}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.apiKeyId}
                  data-testid="key-exposure-row"
                  className="border-b border-border transition-colors last:border-b-0 hover:bg-page/50"
                  style={{ minHeight: 44 }}
                >
                  <td data-testid="key-exposure-key" className="px-4 py-3 align-middle">
                    {r.label !== null ? (
                      <span className="text-sm font-semibold text-text-primary">{r.label}</span>
                    ) : (
                      <>
                        <span className="block text-sm font-semibold text-text-primary">
                          {venueLabel(r.venue)}
                        </span>
                        <span className="mt-1 block text-xs text-text-muted">
                          {UNKNOWN_KEY_STATUS_ROW_LABEL}
                        </span>
                      </>
                    )}
                  </td>
                  {FIGURE_COLUMNS.map((c) => (
                    <td
                      key={c.id}
                      data-testid={`key-exposure-cell-${c.id}`}
                      className={FIGURE_CLASS}
                    >
                      {formatUsd(r[c.id])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border bg-page/40" style={{ minHeight: 44 }}>
                <th
                  scope="row"
                  className="px-4 py-3 text-left text-sm font-semibold text-text-primary"
                >
                  Total
                </th>
                {FIGURE_COLUMNS.map((c) => (
                  <td
                    key={c.id}
                    data-testid={`key-exposure-cell-${c.id}`}
                    className={FIGURE_CLASS}
                  >
                    {formatUsd(totals[c.id])}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </ResponsiveTable>
      </div>
    </div>
  );
}
