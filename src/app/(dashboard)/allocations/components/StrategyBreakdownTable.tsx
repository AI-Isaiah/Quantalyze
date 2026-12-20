import { useId } from "react";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import type { StrategyRow } from "@/lib/aum-breakdown";
import { formatUsd } from "@/lib/dollar-validation";
import { formatDay, formatPercent } from "@/lib/utils";

/**
 * Phase 289 plan 06 (BAUM-03, EXPO-02; 288 S2). "AUM by strategy": one row per key
 * terminal, read from the stored compose payload (never summed from `key_inputs`, 288 R1),
 * and a Total row that is the S1 figure itself.
 *
 * ⛔ The Total's Capital is `aum.usd`, never the sum of the printed rows: the compose
 * asserts the unrounded terminals sum to the curve's last point before it writes the
 * curve, so the rows and the Total agree up to whole-dollar rounding, and the rounding
 * caption names that bound when the printed rows do not add up.
 *
 * The component prints what it is handed. The rows arrive sorted (`buildStrategyRows`).
 * Rendering nothing when there are no rows keeps S2 out of the pre-289 state; the mount
 * also gates on `aum` (S1's caption points at the note instead).
 */
export function StrategyBreakdownTable({
  aum,
  rows,
}: {
  aum: { usd: number; asOfDay: string };
  rows: StrategyRow[];
}) {
  const headingId = useId();
  if (rows.length === 0) return null;

  const share = (capital: number): string =>
    aum.usd > 0 ? formatPercent(capital / aum.usd, 1, { signed: false }) : "—";

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8"
      data-testid="aum-by-strategy"
    >
      <h2
        id={headingId}
        className="text-sm font-semibold uppercase tracking-wider text-text-primary"
      >
        AUM by strategy
      </h2>
      <div className="mt-2 border border-border bg-surface">
        <ResponsiveTable label="AUM by strategy">
          <table className="w-full text-sm" data-table="aum-by-strategy">
            <thead>
              <tr className="border-b border-border text-left text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted">
                <th scope="col" className="px-4 py-3 font-semibold">
                  Strategy
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Capital
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Share of AUM
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  Priced through
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.apiKeyId}
                  className="border-b border-border/50 last:border-0"
                  data-testid="aum-strategy-row"
                  data-api-key-id={r.apiKeyId}
                >
                  <td className="px-4 py-3 font-semibold text-text-primary">{r.label}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-text-primary">
                    {r.capitalUsd === null ? "—" : formatUsd(r.capitalUsd)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-text-primary">
                    {r.capitalUsd === null ? "—" : share(r.capitalUsd)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-text-primary">
                    {r.pricedThrough === null ? "—" : formatDay(r.pricedThrough)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border" data-testid="aum-total-row">
                <th
                  scope="row"
                  className="px-4 py-3 text-left text-sm font-semibold text-text-primary"
                >
                  Total
                </th>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  {formatUsd(aum.usd)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-text-primary">
                  {formatPercent(1, 1, { signed: false })}
                </td>
                <td className="px-4 py-3" />
              </tr>
            </tfoot>
          </table>
        </ResponsiveTable>
      </div>
    </section>
  );
}
