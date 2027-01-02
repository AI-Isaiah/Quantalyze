"use client";

/**
 * OpenPositionsTable — derivative-positions surface, sibling to HoldingsTable.
 *
 * Splits derivative rows out of the Holdings tile so the user sees:
 *
 *   1. Holdings  — spot rows only. `value_usd` is the marked value owned,
 *      i.e. the contribution to equity. Weight denominator is the spot sum.
 *   2. Open Positions — derivative rows. Surfaces side, notional size
 *      (`value_usd` from CCXT size_usd), entry, mark, and unrealized P&L.
 *      Footer reminds the reader that ONLY `unrealized_pnl_usd` rolls into
 *      the equity curve — notional is exposure, not equity.
 *
 * Same surface tokens as HoldingsTable's legacy mode: `border-border`,
 * `bg-surface`, `font-metric tabular-nums`, amber chip for revoked-key
 * rows. Sortable headers + bridge banner are not in scope for this surface
 * — Open Positions is read-only context, not an allocation-decision tile.
 */

import { Fragment, type CSSProperties } from "react";
import type { FlaggedRows } from "../lib/flagged-position-map";
import { dustHiddenLine } from "../lib/dust";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { venueLabel } from "@/lib/display-labels";
import { PhoneFact, PhoneOutcomeButton, PhonePositions, usePhoneRows } from "./PhoneRow";
// Phase 292 FX-04 — the Quantity cell prints the row's STORED unit with the
// same rule the spot table uses (`nativeAmount` over a parsed unit).
import { nativeAmount, parseReturnsUnit } from "@/lib/factsheet/returns-unit";
// Phase 167 CREDTRUST / D-16 — the SEVENTH former `=== "revoked"` equality,
// and the only one on this surface. Shared with HoldingsTable so the two money
// surfaces cannot drift on what "trusted" means. ⛔ Do not re-introduce a
// local equality on `sync_status` here.
import {
  UNKNOWN_KEY_STATUS_ROW_LABEL,
  keyNeedsAttention,
  keyAttentionChipLabel,
} from "@/lib/closed-sets";
// Phase 167.1 review round 2 WR-05 — the footer qualifier's wording comes from
// the ONE clause builder the composer's AUM marker uses, so both surfaces name
// the same parts with the same nouns.
import {
  buildKeyTrustClause,
  capitalizeFirst,
  pnlMissingSentence,
  type LiveHoldingsPart,
} from "../lib/live-holdings-summary";
// Phase 167.1.1.2 D-06 — "was this row's P&L reported" is answered by the ONE
// shared predicate the composer's total counts with, so the two surfaces count
// the same rows.
import { holdingEquityIsReported } from "@/lib/holding-equity";
// Phase 169 D-50 — money renders through the ONE money module. The private
// whole-dollar formatter this file carried showed a $0.42 price as "$0", and
// its P&L formatter picked the sign before rounding, so -0.0001 read "−$0" in
// red. Prices keep their precision, P&L shows cents with the sign of the
// rounded value, and notional (an amount, not a price) stays whole dollars.
import {
  formatUsd,
  formatUsdPrice,
  formatUsdSigned,
  signAtCents,
} from "@/lib/dollar-validation";

const AMBER_CHIP_STYLE: CSSProperties = {
  color: "var(--color-warning)",
  backgroundColor: "var(--color-warning-bg)",
  border: "1px solid var(--color-warning-border)",
};

export interface OpenPositionRow {
  id: string;
  venue: string;
  symbol: string;
  side: "long" | "short" | "flat";
  quantity: number;
  /** Phase 292 FX-04. The stored unit `quantity` is counted in (an OKX
   *  coin-margined swap counts BTC), from `allocator_holdings.quantity_unit`.
   *  Never inferred from the symbol or the mark; `null` or absent, or a value
   *  that is not a well-formed code, prints the quantity with no unit. */
  quantity_unit?: string | null;
  /** Notional (= CCXT size_usd). NOT the equity contribution. */
  notional_usd: number;
  entry_price: number | null;
  mark_price: number | null;
  /** The actual equity contribution for this row. */
  unrealized_pnl_usd: number | null;
  api_key_id: string;
  /** Phase 170.4 D-08. The label of the key this position belongs to
   *  (`apiKeyLabelById`), shown under the symbol; `null` or absent when the key
   *  is not in the key list (nothing shown, never the raw key id). */
  key_label?: string | null;
  /** Joined from `api_keys.sync_status` by the dashboard layer. */
  source_key_sync_status: string;
  /** Phase 167.1 review round 2 WR-05. True when `api_key_id` is MISSING from
   *  the key list, so the status is unknown rather than trusted. A key that is
   *  present with a null status leaves this unset and stays trusted. */
  source_key_missing?: boolean;
  /** Phase 167.1.1 D-02. The key's `disconnected_at`, joined by the dashboard
   *  layer. REQUIRED (round-1 SFH-04): `null` is the explicit "connected", so a
   *  builder that omits the field is a type error instead of silently reading a
   *  soft-disconnected key as connected. */
  source_key_disconnected_at: string | null;
}

interface OpenPositionsTableProps {
  rows: OpenPositionRow[];
  /**
   * Phase 198 D-04. Ids of rows to leave out of the body because they are dust.
   * The footer total and notes still iterate EVERY row in `rows`, so hiding dust
   * never moves a figure. Absent is the empty set.
   */
  hiddenRowIds?: ReadonlySet<string>;
  /**
   * Phase 198 plan 12. Marks flagged rows: a `Flagged` chip, a `Record outcome…`
   * action, and one inline sub-row under the open row. Absent leaves every row
   * as before.
   */
  flagged?: FlaggedRows;
}

function formatQuantity(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  const digits = abs < 1 ? 4 : 2;
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function sideLabel(side: OpenPositionRow["side"]): string {
  if (side === "long") return "Long";
  if (side === "short") return "Short";
  return "—";
}

/** Phase 169 D-50: reads the same rounded-sign decision as the P&L text, so
 *  a P&L that reads "$0.00" is never coloured. */
function pnlColor(pnl: number | null): string | undefined {
  const sign = signAtCents(pnl);
  if (sign === "positive") return "var(--color-positive)";
  if (sign === "negative") return "var(--color-negative)";
  return undefined;
}

export function OpenPositionsTable({ rows, hiddenRowIds, flagged }: OpenPositionsTableProps) {
  const isPhone = usePhoneRows((flagged?.openRowId ?? null) !== null);
  // Phase 167.1 AUMTRUST / D-16 — the footer total and its untrusted part.
  // They MUST come from this ONE pass: a total and a disclosed subset summed by
  // two loops with two filters can drift, and then the footer states a part
  // the whole does not contain (D-04). The pass DISCLOSES, it never subtracts:
  // an untrusted row's P&L stays in `totalUnrealized` (D-03, "keep the total
  // and flag it"). The untrusted test is the shared predicate the row chip
  // answers, never a local equality. (Review WR-03's unavailable count for an
  // untrusted row with no P&L is superseded by 167.1.1.2 U-05, below.)
  //
  // Review round 2 WR-05: a row whose key is missing from the key list is
  // counted as a SEPARATE unknown-status part, never folded into the untrusted
  // one, and named in the composer's wording.
  //
  // Phase 169 review round 1 SFH M-4 (2026-09-29): a total over rows with no
  // reported P&L must not present as an exact figure. `reported` counts every
  // row whose P&L is known, whatever its key's status: none reported makes the
  // total the em-dash, and some missing keeps the sum of the reported rows.
  //
  // Phase 167.1.1.2 D-06 (UI-SPEC P2, U-05): a row WITHOUT a reported P&L is
  // LEFT OUT of the total, and out of the key-trust parts too. An includes
  // part must be a strict subset of the total it qualifies (167.1 D-04), so a
  // left-out row opens no part and adds no "(P&L unavailable ...)" count; it is
  // named once, by the founder's sentence (`pnlMissingSentence`) in the note
  // below. `buildKeyTrustClause`'s unavailable branch stays because the
  // composer's spot path still reaches it. Every Open Positions row is a
  // derivative (the Holdings tab builds this list from its derivative rows), so
  // the predicate is asked as one.
  let totalUnrealized = 0;
  let reported = 0;
  const untrusted: LiveHoldingsPart = { amount: 0, count: 0, unavailable: 0 };
  const unknownStatus: LiveHoldingsPart = { amount: 0, count: 0, unavailable: 0 };
  for (const r of rows) {
    const known = holdingEquityIsReported({
      holding_type: "derivative",
      value_usd: r.notional_usd,
      unrealized_pnl_usd: r.unrealized_pnl_usd,
    });
    if (!known) continue;
    const pnl = r.unrealized_pnl_usd as number;
    totalUnrealized += pnl;
    reported += 1;
    const part = keyNeedsAttention({
      sync_status: r.source_key_sync_status,
      disconnected_at: r.source_key_disconnected_at,
    })
      ? untrusted
      : r.source_key_missing === true
        ? unknownStatus
        : null;
    if (part !== null) {
      part.amount += pnl;
      part.count += 1;
    }
  }
  const pnlUnavailable = rows.length - reported;
  const footerTotal = reported === 0 ? null : totalUnrealized;
  const pnlNote = pnlUnavailable > 0 ? pnlMissingSentence(pnlUnavailable) : null;
  const trustNote =
    untrusted.count > 0 || unknownStatus.count > 0
      ? `${capitalizeFirst(
          buildKeyTrustClause(untrusted, unknownStatus, {
            amount: formatUsdSigned,
            missing: "P&L",
            unit: ["position", "positions"],
          }),
        )}.`
      : null;
  // Phase 198 D-04: the body skips dust ids; the pass above does not.
  const shownRows = hiddenRowIds ? rows.filter((r) => !hiddenRowIds.has(r.id)) : rows;
  const dustHiddenCount = rows.length - shownRows.length;

  return (
    <section className="@container border border-border bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <h3 className="text-h3 font-semibold text-text-primary max-sm:text-h2 max-sm:leading-tight">
          Open Positions
        </h3>
        <span className="text-explanation text-text-muted max-sm:hidden">
          Derivative positions — only unrealized P&amp;L contributes to equity
        </span>
        {shownRows.length > 0 ? (
          <p aria-hidden="true" className="w-full text-explanation text-text-muted max-sm:hidden @3xl:hidden">
            Scroll for more columns →
          </p>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="px-4 py-6 text-small text-text-muted">
          No open derivative positions.
        </p>
      ) : isPhone ? (
        <>
          {shownRows.length === 0 ? (
            <p className="px-4 py-6 text-small text-text-muted">{dustHiddenLine(dustHiddenCount)}</p>
          ) : (
            <PhonePositions
              label="Open positions"
              figures="Exposure · P&L"
              positions={shownRows.map((r) => {
                const attention = keyAttentionChipLabel({
                  sync_status: r.source_key_sync_status,
                  disconnected_at: r.source_key_disconnected_at,
                });
                const unit = parseReturnsUnit(r.quantity_unit);
                const quantity = unit !== null ? nativeAmount(r.quantity, unit) : formatQuantity(r.quantity);
                const isFlagged = flagged?.flaggedRowIds.has(r.id) ?? false;
                // A price that could not be read is stored as 0.
                const noPrice = !(r.mark_price !== null && Number.isFinite(r.mark_price) && r.mark_price > 0);
                return {
                  id: r.id,
                  venue: venueLabel(r.venue),
                  symbol: r.symbol,
                  apiKeyId: r.api_key_id,
                  account: r.key_label ?? null,
                  flagged: isFlagged,
                  warning: attention ?? (r.source_key_missing === true ? UNKNOWN_KEY_STATUS_ROW_LABEL : null),
                  fact: `${sideLabel(r.side)} ${quantity}`,
                  value: formatUsd(r.notional_usd),
                  pnl: r.unrealized_pnl_usd,
                  noPrice,
                  struck: attention !== null,
                  detail: (
                    <>
                      <p className="font-medium text-text-primary wrap-anywhere">{`${venueLabel(r.venue)} · ${r.symbol}`}</p>
                      <PhoneFact label="Position">{`${sideLabel(r.side)} ${quantity}`}</PhoneFact>
                      <PhoneFact label="Account">{r.key_label ?? venueLabel(r.venue)}</PhoneFact>
                      <PhoneFact label="Entry price">{formatUsdPrice(r.entry_price)}</PhoneFact>
                      <PhoneFact label="Price when read">{noPrice ? "No price" : formatUsdPrice(r.mark_price)}</PhoneFact>
                      <p className="text-explanation text-text-muted">Only the unrealized P&amp;L counts toward equity.</p>
                      {isFlagged && flagged && (
                        <div>
                          <PhoneOutcomeButton flagged={flagged} rowId={r.id} />
                        </div>
                      )}
                      {flagged?.openRowId === r.id && <div className="-mx-4">{flagged.renderOutcome(r.id)}</div>}
                    </>
                  ),
                };
              })}
            />
          )}
          <p className="flex justify-between gap-4 border-t border-border py-3 pl-4 pr-8 text-small font-semibold">
            <span>Total P&amp;L</span>
            <span className="font-metric tabular-nums" style={{ color: pnlColor(footerTotal) }}>
              {formatUsdSigned(footerTotal)}
            </span>
          </p>
          {pnlNote !== null && <p className="px-4 pb-3 text-explanation text-text-muted">{pnlNote}</p>}
          {trustNote !== null && <p className="px-4 pb-3 text-explanation text-text-muted">{trustNote}</p>}
        </>
      ) : (
        <ResponsiveTable label="Open positions">
        <table className="w-full text-small">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
              <th className="px-4 py-2 font-semibold">Venue / Symbol</th>
              <th className="px-4 py-2 font-semibold">Side</th>
              <th className="px-4 py-2 text-right font-semibold">Quantity</th>
              <th className="px-4 py-2 text-right font-semibold">Entry</th>
              <th className="px-4 py-2 text-right font-semibold">Mark</th>
              <th className="px-4 py-2 text-right font-semibold">
                Exposure (notional)
              </th>
              <th className="px-4 py-2 text-right font-semibold">
                Unrealized P&amp;L
              </th>
            </tr>
          </thead>
          <tbody>
            {shownRows.length === 0 ? (
              // Phase 198 D-04: every row is dust. The line stands in for the
              // rows INSIDE the table, so the footer total and its notes, which
              // count every row, stay on screen and never move with the toggle.
              <tr>
                <td colSpan={7} className="px-4 py-6 text-small text-text-muted">
                  {dustHiddenLine(dustHiddenCount)}
                </td>
              </tr>
            ) : null}
            {shownRows.map((r) => {
              // D-16 site 7. The chip is per-status copy, not one shared
              // sentence — `revoked` names a cause a sign-in failure does not
              // have, and vice versa.
              const untrustedLabel = keyAttentionChipLabel({
                sync_status: r.source_key_sync_status,
                disconnected_at: r.source_key_disconnected_at,
              });
              const isUntrusted = untrustedLabel !== null;
              // Phase 292 FX-04: only a stored unit that parses is printed.
              const quantityUnit = parseReturnsUnit(r.quantity_unit);
              const numericCell = isUntrusted
                ? "px-4 py-2 font-metric tabular-nums text-right line-through text-text-muted"
                : "px-4 py-2 font-metric tabular-nums text-right text-text-primary";
              return (
                <Fragment key={r.id}>
                <tr
                  data-position-row={r.id}
                  className="h-11 border-b border-border transition-colors last:border-b-0 hover:bg-page/50"
                >
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-text-primary">
                        {venueLabel(r.venue)} · {r.symbol}
                      </span>
                      {untrustedLabel !== null ? (
                        <span
                          className="inline-flex items-center rounded px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider"
                          style={AMBER_CHIP_STYLE}
                        >
                          {untrustedLabel}
                        </span>
                      ) : r.source_key_missing === true ? (
                        // Review round 2 WR-05: the key is missing from the
                        // key list, so its status is unknown. Muted, like the
                        // disclosures that name it; not struck through,
                        // because nothing says these numbers are stale.
                        <span
                          data-testid="holding-key-status-unknown"
                          className="text-explanation text-text-muted"
                        >
                          {UNKNOWN_KEY_STATUS_ROW_LABEL}
                        </span>
                      ) : null}
                      {flagged?.flaggedRowIds.has(r.id) ? (
                        <>
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-fixed-10 tracking-wider text-text-muted">
                            Flagged
                          </span>
                          <button
                            type="button"
                            aria-expanded={flagged.openRowId === r.id}
                            aria-controls={`flagged-outcome-${r.id}`}
                            onClick={() => flagged.onToggle(r.id)}
                            className="min-h-[44px] rounded px-2 text-explanation text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                          >
                            Record outcome…
                          </button>
                        </>
                      ) : null}
                    </div>
                    {r.key_label ? (
                      <div
                        data-testid="holding-key-label"
                        className="text-explanation text-text-muted"
                      >
                        {r.key_label}
                      </div>
                    ) : null}
                  </td>
                  <td
                    className="px-4 py-2 text-text-secondary"
                  >
                    {sideLabel(r.side)}
                  </td>
                  <td className={numericCell}>
                    {quantityUnit !== null
                      ? nativeAmount(r.quantity, quantityUnit)
                      : formatQuantity(r.quantity)}
                  </td>
                  <td className={numericCell}>{formatUsdPrice(r.entry_price)}</td>
                  <td className={numericCell}>{formatUsdPrice(r.mark_price)}</td>
                  <td
                    className={
                      isUntrusted
                        ? "px-4 py-2 font-metric tabular-nums text-right line-through text-text-muted"
                        : "px-4 py-2 font-metric tabular-nums text-right text-text-secondary"
                    }
                    title="Notional exposure. NOT counted in total equity — only unrealized P&L is."
                  >
                    {formatUsd(r.notional_usd)}
                  </td>
                  <td
                    className={numericCell}
                    style={{ color: pnlColor(r.unrealized_pnl_usd) }}
                  >
                    {formatUsdSigned(r.unrealized_pnl_usd)}
                  </td>
                </tr>
                {flagged?.openRowId === r.id ? (
                  <tr id={`flagged-outcome-${r.id}`} data-testid="flagged-outcome-row">
                    <td colSpan={7} className="p-0">
                      {flagged.renderOutcome(r.id)}
                    </td>
                  </tr>
                ) : null}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-page/40">
              <td
                className="px-4 py-2 text-micro uppercase tracking-wider text-text-muted"
                colSpan={6}
              >
                Total unrealized P&amp;L (equity contribution)
              </td>
              <td
                className="px-4 py-2 font-metric tabular-nums text-right text-small font-semibold"
                style={{ color: pnlColor(footerTotal) }}
              >
                {formatUsdSigned(footerTotal)}
              </td>
            </tr>
            {/* Phase 169 review round 1 SFH M-4 / Phase 167.1.1.2 D-06: says
                how many rows the total left out, which is also why it is the
                em-dash when none reported. The words come from the ONE
                builder the composer uses. Same muted caption as the
                key-trust note below (D-09). */}
            {pnlNote !== null ? (
              <tr className="bg-page/40">
                <td
                  colSpan={7}
                  data-testid="open-positions-pnl-unavailable-note"
                  className="px-4 pb-2 text-explanation text-text-muted"
                >
                  {pnlNote}
                </td>
              </tr>
            ) : null}
            {/* Renders on the untrusted COUNT, not the amount (D-07): an
                untrusted row with a null P&L still opens it,
                and a part with no P&L reported names its count, never
                "$0.00" (169 review round 2, IN-R2-05).
                Muted, sentence case, no role (D-09). Its own row, so the
                uppercase label cell above is not overridden. Review round 2
                WR-05: an unknown-status row opens it too, as its own part. */}
            {trustNote !== null ? (
              <tr className="bg-page/40">
                <td
                  colSpan={7}
                  data-testid="open-positions-untrusted-note"
                  className="px-4 pb-2 text-explanation text-text-muted"
                >
                  {trustNote}
                </td>
              </tr>
            ) : null}
          </tfoot>
        </table>
        </ResponsiveTable>
      )}
    </section>
  );
}
