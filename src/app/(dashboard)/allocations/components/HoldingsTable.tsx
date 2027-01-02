"use client";

/**
 * HoldingsTable — Phase 09.1 Plan 08 rewrite (D-11 / D-14 / D-18).
 *
 * The component supports TWO modes side-by-side:
 *
 *   LEGACY MODE (Phase 08 props: `holdings` + `showRevoked` +
 *   `onShowRevokedChange`).
 *     Preserves the Phase 08 MANAGE-02 surface byte-for-byte: revoked-key
 *     strikethrough + amber chip + Show-revoked toggle + hidden-footer copy
 *     + per-row note icon + lazy-loading note sub-row. Now dormant — the
 *     V1 dashboard root that consumed it was removed in v0.15.7.0. Mode is
 *     retained pending a follow-up legacy-tree cleanup.
 *
 *   NEW MODE (Plan 08 props: `rows` of DesignHoldingRow +
 *   `revokedStatusByHoldingId` + `flaggedHoldingsByRef` +
 *   `matchDecisionsByHoldingRef`).
 *     Renders the designer's 8-column table consuming `toDesignHoldings`
 *     output (Plan 04). Sortable headers (Strategy / Weight / Allocation /
 *     MTD / Sharpe / Max DD / Age) with `sort` state. Row click opens the
 *     3-tab `HoldingDetail` sub-row (Metrics / Record outcome / Notes) —
 *     one-open-at-a-time. Per-row `BridgeOutcomeBanner` renders ABOVE the
 *     sub-row whenever `row.bridgeCandidate === true` (D-14 — banner is
 *     mounted HERE, not in Plan 09). Revoked-key UI from Phase 08 is
 *     preserved by joining `revokedStatusByHoldingId[row.id]` against
 *     each design row.
 *
 * Mode is selected by presence of `rows` prop. New callers pass `rows`;
 * legacy callers pass `holdings`. The two paths share zero render code
 * past the wrapper section, which keeps the legacy MANAGE-02 invariants
 * unconditionally intact and lets the new mode evolve independently.
 */

import { Fragment, useCallback, useMemo, useState, type CSSProperties } from "react";
import type { FlaggedRows } from "../lib/flagged-position-map";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ResponsiveTable } from "@/components/ResponsiveTable";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";
import {
  HoldingNoteIconButton,
  HoldingNoteRow,
} from "@/components/notes/HoldingNoteRow";
import { buildHoldingScopeRef } from "@/lib/notes/scope-ref";
import { cn, formatNumber, formatPercent } from "@/lib/utils";
import { useBreakpoint } from "@/hooks/useBreakpoint";
import { venueLabel } from "@/lib/display-labels";
import { formatCloseDay, nativeAmount, parseReturnsUnit } from "@/lib/factsheet/returns-unit";
import type { PriceBasis } from "@/lib/price-basis";
import { buildFactsheetHref } from "@/lib/factsheet/origin";
// Phase 150: `formatUsd` was module-private here; it is now the ONE money
// formatter for this surface (shared with the Phase-150 mark/allocate
// dialogs). Body unchanged — a second money formatter here is forbidden.
// Phase 169 D-50: entry price and P&L use the module's price and signed formatters.
import {
  formatEurUsdRate,
  formatUsd,
  formatUsdPrice,
  formatUsdSigned,
} from "@/lib/dollar-validation";
// Phase 167 CREDTRUST / D-16 — the ONE definition of "this key's data is not
// to be trusted as current". This file used to answer that question with SIX
// hand-kept equalities against the literal `revoked`, with no closed set over
// the column anywhere, so every OTHER status fell to the healthy branch by
// default. ⛔ Do not re-introduce a local equality on `sync_status` here: the
// equality SHAPE is the defect, and a second literal pasted beside the first
// reproduces it for the next status.
import {
  isCashHolding,
  keyNeedsAttention,
  keyAttentionChipLabel,
  UNTRUSTED_KEY_SET_NOUN,
  UNKNOWN_KEY_STATUS_ROW_LABEL,
} from "@/lib/closed-sets";
import { holdingIsPriceGap } from "@/lib/holding-equity";
import { OWN_CAPITAL } from "@/lib/capital-ownership";
import { OwnershipTag } from "@/components/strategy/OwnershipTag";
import { Button } from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { termDefinition, type TermKey } from "@/lib/glossary";
import { dustHiddenLine } from "../lib/dust";
import type { DesignHoldingRow } from "../lib/holdings-adapter";
import type { StrategyRow } from "../lib/strategies-row-adapter";
import {
  SHORT_TRACK_MARKER,
  shortTrackMarkerTitle,
  withheldCellTitle,
} from "@/lib/figure-gate";
import { BridgeOutcomeBanner } from "./BridgeOutcomeBanner";
import { HoldingDetail } from "./HoldingDetail";
import { PhoneFact, PhoneOutcomeButton, PhonePositions, PhoneRow, usePhoneRows } from "./PhoneRow";

// ─────────────────────────────────────────────────────────── shared utilities

const AMBER_CHIP_STYLE: CSSProperties = {
  // 09.1-REVIEW IN-01 (text) + 09.1-UI-REVIEW UI-FLAG-01 (surface + border):
  // text uses --color-warning (#D97706, added 2026-04-11); the chip's
  // surface and border now route through the warning-bg / warning-border
  // tokens declared in globals.css + DESIGN.md (Phase 09.1 UI-FLAG-01).
  color: "var(--color-warning)",
  backgroundColor: "var(--color-warning-bg)",
  border: "1px solid var(--color-warning-border)",
};

function formatQuantity(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  const digits = abs < 1 ? 4 : 2;
  return n.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Phase 164.6.6.2.1 plan 17 (D-17, D-21); Phase 292 plan 02 (FX-04); Phase 291
 * plan 03 (FX-03). How a row's USD value was reached, stated only from stored
 * fields, never from the symbol.
 *
 * Euro arm (first): a row whose stored `price_basis` (the ECB rate and its
 * fixing day, written by the backend) matches the mark it was valued at states
 * `{quantity} at 1 EUR = {rate} USD, ECB fixing of {day}`, plus
 * `; 1 {symbol} counts as 1 EUR` for a euro-pegged ticker. The rate is never
 * printed without its fixing day, and a basis whose rate differs from the mark
 * is read as absent (it describes some other valuation).
 *
 * Stored-close arm: stated ONLY for the one writer that converts a BTC account at
 * a stored daily close: the MT5 native BTC account path (venue `mt5`, unit BTC).
 * `benchmark_prices` has no source column, so it is "the stored daily close",
 * never a named pair. A ticker-priced row (an OKX spot BTC holding carries a
 * stored unit too), a par-valued row (an MT5 USDT or USDC account is marked at
 * exactly 1) and an MT5 row in any other unit with no stored basis did not
 * undergo that conversion, and no row states a conversion it did not undergo
 * (292-CONTEXT "Units"). Null when nothing can be stated.
 */
function valueBasis(h: HoldingRow, unit: string | null): string | null {
  const mark = h.mark_price_usd;
  const basis = h.price_basis;
  if (basis != null && mark != null && mark === basis.rate) {
    // An MT5 row's symbol is an account token; its stored unit is the currency.
    const code = unit ?? h.symbol;
    const stated = `${nativeAmount(h.quantity, code)} at ${formatEurUsdRate(basis.rate)}, ECB fixing of ${formatCloseDay(basis.fixingDay)}`;
    return code === "EUR" ? stated : `${stated}; 1 ${code} counts as 1 EUR`;
  }
  // The stored-close sentence is worded for BTC only (UI-SPEC census row 9).
  if (unit !== "BTC") return null;
  if (h.venue.trim().toLowerCase() !== "mt5") return null;
  if (mark == null || !Number.isFinite(mark) || mark === 1) return null;
  return `${nativeAmount(h.quantity, unit)} × ${formatUsdPrice(mark)}, converted from ${unit} at the stored daily ${unit} close`;
}

function formatDays(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n}d`;
}

// ──────────────────────────────────────────────────────────────── legacy types

export interface HoldingRow {
  id: string;
  venue: string;
  symbol: string;
  holding_type: "spot" | "derivative";
  quantity: number;
  value_usd: number;
  entry_price: number | null;
  unrealized_pnl_usd: number | null;
  /**
   * Phase 164.6.6.2.1 plan 17 (D-01, D-17). The unit `quantity` is counted in,
   * as stored on the holdings row (`allocator_holdings.quantity_unit`), and the
   * mark (USD per unit) the row was valued at. Both optional so legacy fixtures
   * compile; a row with no well-formed stored unit renders today's cells. The
   * unit is never inferred from `symbol` or from the mark.
   */
  quantity_unit?: string | null;
  mark_price_usd?: number | null;
  /**
   * Phase 291 plan 03 (FX-03). The stored ECB basis of a euro-valued row (rate
   * and fixing day). Optional so legacy fixtures compile. The Value cell states
   * it only when present and equal to the mark; never inferred from `symbol`.
   */
  price_basis?: PriceBasis | null;
  api_key_id: string;
  /**
   * Phase 170.4 D-08. The label of the key this row's position belongs to
   * (`apiKeyLabelById`: "Binance — Main"), shown under the symbol. `null` or
   * absent when the key is not in the key list: the cell then shows nothing,
   * never the raw key id.
   */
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

// ──────────────────────────────────────────────────────────────── new-mode types

export type SortKey =
  | "strategy"
  | "weight"
  | "alloc"
  | "mtd"
  | "sharpe"
  | "dd"
  | "age";

interface HoldingsTableCommonProps {
  /**
   * F4b strategy-row mode — one row per onboarded portfolio strategy. When
   * present this takes precedence over `rows`/`holdings`; the table renders
   * the strategy columns (Strategy / Manager / Weight / Allocation / MTD /
   * Sharpe / Max DD / Age) with each row linking to the strategy factsheet.
   */
  strategyRows?: StrategyRow[];
  /**
   * Phase 150 / OWN-03 (D-15) — does the viewer have ANY strategies at all?
   *
   * The empty-state arm-2/arm-3 discriminator, sourced server-side from
   * `getMyStrategies` and threaded down as a NAMED signal rather than
   * re-derived here: "zero own-capital rows" and "zero strategies" are
   * different facts, and only the panel's data layer knows the second one.
   * Defaults to `false`, i.e. the more conservative "no strategies yet" arm —
   * a harness that supplies nothing must not claim the viewer has strategies.
   */
  hasAnyStrategies?: boolean;
  /**
   * Phase 282 / COPY-02 — does the viewer have a connected, eligible key?
   *
   * The shared server-side flag (`apiKeys.some(isPerKeyDailiesEligibleKey)` in
   * `src/lib/queries.ts`, one answer per tab, Phase 170.4 D-07), threaded down
   * and NEVER re-derived here from holdings. It splits the zero-strategies arm
   * into "a key is connected but no strategy is linked yet" and the connect
   * prompt. Defaults to `false`, so a harness that supplies nothing keeps the
   * connect prompt (the same conservative default as `hasAnyStrategies`).
   */
  hasConnectedKeys?: boolean;
  /**
   * Review WR-02 — did either strategies read FAIL (as opposed to returning an
   * empty account)? `getOwnCapitalStrategies` / `getMyStrategies` both return
   * `null` on a transient DB/RLS failure, and both `strategyRows` and
   * `hasAnyStrategies` degrade to the same values a genuinely empty account
   * produces. Without this signal the table would state "No strategies yet."
   * about an owner who has plenty — a fabricated claim about the account.
   * Defaults to `false`: a harness that supplies nothing is not asserting a
   * failure.
   */
  strategiesReadFailed?: boolean;
  /** Row action — open the Allocate dialog. Absent ⇒ the button does not render. */
  onAllocate?: (row: StrategyRow) => void;
  /** Row action — open the Edit-allocation dialog. Absent ⇒ no button. */
  onEditAllocation?: (row: StrategyRow) => void;
  // ── Legacy props (Phase 08) — required when `rows` is absent.
  holdings?: HoldingRow[];
  /**
   * Phase 170.4 D-02 (legacy mode only). How many rows the Open Positions
   * table beneath this one shows. When the table holds no spot rows at all and
   * this is above zero, the empty line says there are no SPOT holdings and
   * points at those positions, instead of reading as an empty book. The caller
   * passes the Open Positions table's own row count, so the sentence and the
   * table cannot disagree. Absent or 0 keeps "No holdings to display.".
   */
  openPositionCount?: number;
  /**
   * Phase 198 D-04 (legacy mode only). Ids of rows to leave unrendered because
   * they are dust. The table still receives EVERY row, so nothing it computes
   * from `holdings` moves when dust is hidden. Absent is the empty set.
   */
  hiddenRowIds?: ReadonlySet<string>;
  /**
   * Phase 198 plan 12 (legacy mode only). Marks flagged rows: a `Flagged` chip,
   * a `Record outcome…` action, and one inline sub-row under the open row.
   * Absent leaves every row as before.
   */
  flagged?: FlaggedRows;
  showRevoked?: boolean;
  onShowRevokedChange?: (next: boolean) => void;
  /** The day of the read, printed on a phone. */
  stamp?: string | null;
  notesByHoldingScopeRef?: Record<
    string,
    { content: string; updated_at: string } | undefined
  >;
  // ── New-mode props (Plan 08) — `rows` selects the design table (see the
  //    `HoldingsTableProps` union below, which ties it to the disconnected map).
  /** ref → sync_status (e.g. "revoked") for the row's source api_key. */
  revokedStatusByHoldingId?: Record<string, string | null | undefined>;
  /**
   * ref → flagged-holding metadata. Drives the OutcomeForm strategyId in
   * the row-expand "Record outcome" tab. Absent ref → no candidate.
   */
  flaggedHoldingsByRef?: Record<
    string,
    { top_candidate_strategy_id: string | null }
  >;
}

/**
 * Phase 167.1.1 round-1 SFH-04. Design mode (`rows`) REQUIRES the
 * disconnected-key map, so a caller that omits it is a type error and not a
 * silent read of a soft-disconnected key as connected. The other modes do not
 * read the map and may not pass it.
 */
export type HoldingsTableProps = HoldingsTableCommonProps &
  (
    | {
        rows: DesignHoldingRow[];
        /** ref → the source api_key's `disconnected_at` (Phase 167.1.1 D-02).
         *  A sibling of the status map because that map's value is a status
         *  string. `null` per ref means connected; the map itself is required. */
        disconnectedAtByHoldingId: Record<string, string | null | undefined>;
      }
    | { rows?: undefined; disconnectedAtByHoldingId?: undefined }
  );

export function HoldingsTable(props: HoldingsTableProps) {
  if (props.strategyRows) {
    return (
      <StrategyRowsTable
        rows={props.strategyRows}
        hasAnyStrategies={props.hasAnyStrategies ?? false}
        hasConnectedKeys={props.hasConnectedKeys ?? false}
        strategiesReadFailed={props.strategiesReadFailed ?? false}
        onAllocate={props.onAllocate}
        onEditAllocation={props.onEditAllocation}
      />
    );
  }
  if (props.rows) {
    return (
      <DesignHoldingsTable
        rows={props.rows}
        revokedStatusByHoldingId={props.revokedStatusByHoldingId ?? {}}
        disconnectedAtByHoldingId={props.disconnectedAtByHoldingId}
        flaggedHoldingsByRef={props.flaggedHoldingsByRef ?? {}}
        showRevoked={props.showRevoked ?? true}
        onShowRevokedChange={props.onShowRevokedChange}
      />
    );
  }
  return (
    <LegacyHoldingsTable
      holdings={props.holdings ?? []}
      openPositionCount={props.openPositionCount ?? 0}
      hiddenRowIds={props.hiddenRowIds}
      flagged={props.flagged}
      showRevoked={props.showRevoked ?? true}
      onShowRevokedChange={props.onShowRevokedChange ?? (() => {})}
      notesByHoldingScopeRef={props.notesByHoldingScopeRef ?? {}}
      stamp={props.stamp}
    />
  );
}

// ──────────────────────────────────────────────────────── STRATEGY-ROW MODE
// F4b — one row per onboarded portfolio strategy. No status-dot, no
// per-holding bridge-outcome banner / sub-row (those are holding-centric and
// live on the secondary Exchange-Positions section). Each row's Strategy cell
// links to the strategy factsheet; the adapter names the row from the payload's
// redacted name first (null for a strategy the viewer cannot see, D-17), then
// the codename, and the factsheet route applies its own disclosure-tier handling.

type StrategySortKey =
  | "strategy"
  | "manager"
  | "weight"
  | "allocation"
  | "mtd"
  | "sharpe"
  | "maxDd"
  | "age";

function compareStrategyRows(
  a: StrategyRow,
  b: StrategyRow,
  key: StrategySortKey,
  dir: SortDir,
): number {
  const dirMul = dir === "asc" ? 1 : -1;
  const av = a[key];
  const bv = b[key];
  if (av == null && bv == null) return 0;
  if (av == null) return 1; // nulls sort to end regardless of dir
  if (bv == null) return -1;
  if (typeof av === "string" && typeof bv === "string") {
    return av.localeCompare(bv) * dirMul;
  }
  if (typeof av === "number" && typeof bv === "number") {
    return (av - bv) * dirMul;
  }
  return 0;
}

/**
 * 194 D-04 / D-15 (2026-11-07): the Sharpe cell of a strategy row. `row.sharpe` is already
 * gated by `toStrategyRows`, so this only renders the verdict, with copy from
 * `figure-gate.ts` alone. Withheld (the strategy's TOTAL record is under the minimum): a
 * toneless `—` whose reason is in `title` and in sr-only text. Short (record cleared,
 * under one year): the figure plus the `<1y` marker, same slot and classes as
 * StrategyTable's. Otherwise the figure as stored, exactly as before. Written in the
 * shape of StrategyTable's `annualizedCell`, not imported from it.
 */
function strategySharpeCell(row: StrategyRow) {
  if (row.sharpeState === "withheld") {
    const reason = withheldCellTitle(row.sharpeRecord);
    return (
      <span title={reason}>
        —<span className="sr-only">{reason}</span>
      </span>
    );
  }
  if (row.sharpe == null) return "—";
  const text = formatNumber(row.sharpe);
  // `short` implies a known span (a null span gives state `null`); the guard keeps the
  // type honest without inventing a day count.
  if (row.sharpeState === "short" && row.sharpeSpanDays != null) {
    const reason = shortTrackMarkerTitle(row.sharpeSpanDays);
    return (
      <>
        {text}
        <span
          title={reason}
          className="ml-1 inline-block min-w-[3ch] text-right align-baseline text-micro font-mono tabular-nums text-text-muted"
        >
          {SHORT_TRACK_MARKER}
          <span className="sr-only"> {reason}</span>
        </span>
      </>
    );
  }
  return text;
}

/**
 * Phase 252 (review WR-01): MTD and Max DD of a strategy measured on an options book's cash wallet
 * are withheld like its Sharpe: a toneless `—` carrying the named sentence as title and sr-only
 * text. Every other row keeps its figure (or the plain `—` for a null).
 */
function strategyCashFigureCell(row: StrategyRow, value: number | null) {
  if (row.sharpeRecord.withheldBy) {
    const reason = withheldCellTitle(row.sharpeRecord);
    return (
      <span title={reason}>
        —<span className="sr-only">{reason}</span>
      </span>
    );
  }
  return value == null ? "—" : formatPercent(value);
}

function StrategyRowsTable({
  rows,
  hasAnyStrategies,
  hasConnectedKeys,
  strategiesReadFailed,
  onAllocate,
  onEditAllocation,
}: {
  rows: StrategyRow[];
  hasAnyStrategies: boolean;
  hasConnectedKeys: boolean;
  strategiesReadFailed: boolean;
  onAllocate?: (row: StrategyRow) => void;
  onEditAllocation?: (row: StrategyRow) => void;
}) {
  const isPhone = useBreakpoint() === "mobile";
  const [sort, setSort] = useState<{ key: StrategySortKey; dir: SortDir }>({
    key: "allocation",
    dir: "desc",
  });

  const sortedRows = useMemo(
    () =>
      [...rows].sort(
        (a, b) =>
          compareStrategyRows(a, b, sort.key, sort.dir) ||
          a.id.localeCompare(b.id),
      ),
    [rows, sort],
  );

  function toggleSort(key: StrategySortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  }

  return (
    <section className="rounded-sm border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-h2 font-semibold leading-tight text-text-primary">
          Strategies
        </h2>
      </div>

      {/* D-15 — five arms (COPY-02 added the fourth), in the order they matter (the StrategyTable
          :1067-1085 precedent: arm order is load-bearing, because a message
          about a subset must never fire while a member of that superset is
          visibly on screen):
            (a) ANY union row → the LIST renders. A marked-but-unallocated row
                and a positioned-but-unmarked row are both honest states, and
                both are more informative than any sentence about emptiness.
                This is what kills the pre-150 "No strategies onboarded yet."
                dead end;
            (b) zero rows but the viewer HAS strategies → name the remedy and
                link to where it lives;
            (c) zero strategies at all but a connected key (COPY-02) → say that no
                strategy is linked yet and point at the exchanges; never tell a
                viewer who already connected a key to connect one;
            (d) zero strategies at all, no key → the account-level empty state,
                with no fabricated promise about allocation.
          Full order, first match wins: read failed (the degraded notice), any
          row (the table), hasAnyStrategies, hasConnectedKeys, connect prompt. */}
      {/* Review WR-02 — the DEGRADED arm, ahead of all three D-15 arms and of
          the list itself (the my-strategies/page.tsx:123-133 pattern: the
          notice renders ABOVE whatever did load). A failed read degrades to the
          same values an empty account produces, so without this the section
          would make an account-state claim it cannot support — and a positioned
          row that lost its own-capital tag with the marked set would silently
          lose its Allocate affordance with no explanation. */}
      {strategiesReadFailed && (
        <div className="px-4 pt-4">
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-border bg-card px-4 py-3 text-small text-text-secondary"
          >
            <DegradeLine
              id="allocation.holdings-strategies-read-failed"
              segments={degradeSegments("allocation.holdings-strategies-read-failed", undefined)}
            />
          </div>
        </div>
      )}

      {sortedRows.length === 0 && !strategiesReadFailed && (
        <div className="px-4 py-4">
          <div className="rounded-lg border border-border bg-surface px-6 py-8">
            {hasAnyStrategies ? (
              <>
                <p className="text-body font-medium text-text-primary">
                  No strategies marked as own capital.
                </p>
                <p className="mt-2 text-small text-text-secondary">
                  Set the mark from Strategies, or when you connect a new
                  key.
                </p>
                <p className="mt-4">
                  <Link
                    href="/strategies"
                    className="text-small font-medium text-accent underline"
                  >
                    Go to Strategies →
                  </Link>
                </p>
              </>
            ) : hasConnectedKeys ? (
              <>
                <p className="text-body font-medium text-text-primary">
                  No strategies linked yet.
                </p>
                <p className="mt-2 text-small text-text-secondary">
                  No strategy is linked to your connected accounts yet. Each
                  key lists the strategies it feeds under your exchanges.
                </p>
                <p className="mt-4">
                  <Link
                    href="/profile?tab=exchanges"
                    className="text-small font-medium text-accent underline"
                  >
                    Manage exchanges →
                  </Link>
                </p>
              </>
            ) : (
              <>
                <p className="text-body font-medium text-text-primary">
                  No strategies yet.
                </p>
                <p className="mt-2 text-small text-text-secondary">
                  Connect an exchange API key or upload a CSV to see your
                  strategies here.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {sortedRows.length > 0 && isPhone && (
        <StrategyPhoneRows rows={sortedRows} onAllocate={onAllocate} onEditAllocation={onEditAllocation} />
      )}
      {sortedRows.length > 0 && !isPhone && (
        <ResponsiveTable label="Strategies">
        <table className="w-full text-small" data-table="strategies">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
              <StrategySortableHeader label="Strategy" sortKey="strategy" sort={sort} onSort={toggleSort} />
              <StrategySortableHeader label="Manager" sortKey="manager" sort={sort} onSort={toggleSort} />
              {/* D-12-B — the denominator is the ALLOCATED OWN-CAPITAL set, not
                  book equity. Naming it on the header is the difference between
                  a derived number and an unexplained one. */}
              <StrategySortableHeader label="Weight" sortKey="weight" sort={sort} onSort={toggleSort} align="right" title="share of allocated capital" />
              <StrategySortableHeader label="Allocation" sortKey="allocation" sort={sort} onSort={toggleSort} align="right" />
              <StrategySortableHeader label="MTD" sortKey="mtd" sort={sort} onSort={toggleSort} align="right" />
              <StrategySortableHeader label="Sharpe" term="sharpe" sortKey="sharpe" sort={sort} onSort={toggleSort} align="right" />
              <StrategySortableHeader label="Max DD" term="max_drawdown" sortKey="maxDd" sort={sort} onSort={toggleSort} align="right" />
              <StrategySortableHeader label="Age" sortKey="age" sort={sort} onSort={toggleSort} align="right" />
              <th scope="col" className="px-4 py-2 text-right font-semibold">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              // D-03 expressed as ABSENCE, and D-13's UI half in one predicate:
              // the money affordance exists ONLY for a row the adapter vouched
              // for as own-capital, and WHICH affordance is derived from the
              // allocation's null-ness — so one row can never offer both, and
              // a second position can never be minted from this surface.
              const isOwnCapital = row.capitalOwnership === OWN_CAPITAL;
              const isAllocated = row.allocation != null;
              return (
              <tr
                key={row.id}
                className="border-b border-border/50 last:border-0"
                data-strategy-row={row.id}
              >
                <td className="px-4 py-2 font-medium text-text-primary">
                  <span className="inline-flex items-center gap-1.5">
                    {row.closed ? (
                      <span>{row.strategy}</span>
                    ) : (
                      <Link
                        href={buildFactsheetHref(row.id, { key: "allocations" })}
                        className="text-accent hover:underline"
                      >
                        {row.strategy}
                      </Link>
                    )}
                    {/* Restates why the row is here AND why it is allocatable.
                        An unmarked row carries no tag — absence is honest. */}
                    <OwnershipTag mark={isOwnCapital ? OWN_CAPITAL : null} />
                  </span>
                </td>
                <td className="px-4 py-2 text-text-secondary">
                  {row.manager ?? "—"}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {row.weight == null
                    ? "—"
                    : formatPercent(row.weight, 2, { signed: false })}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {isOwnCapital && !isAllocated ? (
                    <>
                      <span className="font-metric">—</span>{" "}
                      <span className="text-explanation text-text-muted">
                        no amount entered
                      </span>
                    </>
                  ) : (
                    formatUsd(row.allocation)
                  )}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {strategyCashFigureCell(row, row.mtd)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {strategySharpeCell(row)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {strategyCashFigureCell(row, row.maxDd)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatDays(row.age)}
                </td>
                {/* The affordance's EXISTENCE is a pure function of the row
                    state, never of whether a host happened to wire a handler:
                    gating the render on `onAllocate` would let a wiring
                    regression silently delete the phase's primary CTA with
                    every render test still green. The handler is invoked
                    optionally; the button is secondary (accent primary lives
                    inside the dialog, so a column of accent buttons cannot
                    blow the 10% accent budget). */}
                <td className="px-4 py-2 text-right">
                  {isOwnCapital ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        isAllocated ? onEditAllocation?.(row) : onAllocate?.(row)
                      }
                    >
                      {isAllocated ? "Edit allocation…" : "Allocate…"}
                    </Button>
                  ) : null}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        </ResponsiveTable>
      )}
    </section>
  );
}

const STRATEGY_PHONE_GRID = "grid grid-cols-[minmax(0,1fr)_4.75rem_3.5rem_3.75rem] items-baseline gap-x-1.5 max-[359px]:grid-cols-[minmax(0,1fr)_4.75rem_3.75rem]";

/** The strategies on a phone: one line each, what a loss shows in included; the rest opens. */
function StrategyPhoneRows({
  rows,
  onAllocate,
  onEditAllocation,
}: {
  rows: StrategyRow[];
  onAllocate?: (row: StrategyRow) => void;
  onEditAllocation?: (row: StrategyRow) => void;
}) {
  return (
    <>
      <div aria-hidden="true" className={cn(STRATEGY_PHONE_GRID, "px-4 pt-3 pr-8 text-right text-micro uppercase tracking-wider text-text-muted")}>
        <span />
        <span>Allocation</span>
        <span className="max-[359px]:hidden">MTD</span>
        <span>Max DD</span>
      </div>
      <ul aria-label="Strategies">
        {rows.map((row) => {
          const isOwnCapital = row.capitalOwnership === OWN_CAPITAL;
          const isAllocated = row.allocation != null;
          const withheld = row.sharpeRecord.withheldBy || row.sharpeState === "withheld";
          return (
            <PhoneRow
              key={row.id}
              id={row.id}
              detail={
                <>
                  <p className="font-medium text-text-primary wrap-anywhere">{row.strategy}</p>
                  <PhoneFact label="Sharpe">{strategySharpeCell(row)}</PhoneFact>
                  {withheld && <p className="text-explanation text-text-muted">{withheldCellTitle(row.sharpeRecord)}</p>}
                  {row.sharpeState === "short" && row.sharpe != null && row.sharpeSpanDays != null && (
                    <p className="text-explanation text-text-muted">{shortTrackMarkerTitle(row.sharpeSpanDays)}</p>
                  )}
                  {row.weight != null && (
                    <PhoneFact label="Share of allocated capital">{formatPercent(row.weight, 2, { signed: false })}</PhoneFact>
                  )}
                  {isOwnCapital && !isAllocated && <PhoneFact label="Allocation">no amount entered</PhoneFact>}
                  {row.manager && <PhoneFact label="Manager">{row.manager}</PhoneFact>}
                  {row.age != null && <PhoneFact label="Age">{formatDays(row.age)}</PhoneFact>}
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    {!row.closed && (
                      <Link href={buildFactsheetHref(row.id, { key: "allocations" })} className="text-accent hover:underline">
                        Open factsheet
                      </Link>
                    )}
                    {isOwnCapital && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => (isAllocated ? onEditAllocation?.(row) : onAllocate?.(row))}
                      >
                        {isAllocated ? "Edit allocation…" : "Allocate…"}
                      </Button>
                    )}
                  </div>
                </>
              }
            >
              <span className={cn(STRATEGY_PHONE_GRID, "text-right text-small tabular-nums text-text-primary")}>
                <span className="truncate text-left font-medium">{row.strategy}</span>
                <span>
                  <span className="sr-only">Allocation </span>
                  {formatUsd(row.allocation)}
                </span>
                <span className="max-[359px]:hidden">
                  <span className="sr-only">MTD </span>
                  {strategyCashFigureCell(row, row.mtd)}
                </span>
                <span>
                  <span className="sr-only">Max drawdown </span>
                  {strategyCashFigureCell(row, row.maxDd)}
                </span>
                {/* Too narrow for the column: the month takes a line of its own, a loss included. */}
                <span className="col-span-full text-left text-explanation text-text-muted min-[360px]:hidden">
                  MTD {strategyCashFigureCell(row, row.mtd)}
                </span>
              </span>
            </PhoneRow>
          );
        })}
      </ul>
    </>
  );
}

function StrategySortableHeader({
  label,
  term,
  sortKey,
  sort,
  onSort,
  align,
  title,
}: {
  label: string;
  /** A registered glossary term this label names (Form B: the sort button is the affordance). */
  term?: TermKey;
  sortKey: StrategySortKey;
  sort: { key: StrategySortKey; dir: SortDir };
  onSort: (key: StrategySortKey) => void;
  align?: "right";
  /** Optional column tooltip — used to name a derived column's denominator. */
  title?: string;
}) {
  const isActive = sort.key === sortKey;
  const button = (
    <button
      type="button"
      className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-text-primary"
      onClick={() => onSort(sortKey)}
    >
      {label}
      {isActive ? <span aria-hidden>{sort.dir === "asc" ? "▲" : "▼"}</span> : null}
    </button>
  );
  return (
    <th
      className={`px-4 py-2 font-semibold ${align === "right" ? "text-right" : ""}`}
      title={title}
      aria-sort={
        isActive ? (sort.dir === "asc" ? "ascending" : "descending") : "none"
      }
    >
      {term ? <Tooltip content={termDefinition(term)}>{button}</Tooltip> : button}
    </th>
  );
}

// ──────────────────────────────────────────────────────────── LEGACY MODE

interface LegacyProps {
  /** The day of the read, on a phone, where the section has no heading of its own. */
  stamp?: string | null;
  holdings: HoldingRow[];
  openPositionCount: number;
  hiddenRowIds?: ReadonlySet<string>;
  flagged?: FlaggedRows;
  showRevoked: boolean;
  onShowRevokedChange: (next: boolean) => void;
  notesByHoldingScopeRef: Record<
    string,
    { content: string; updated_at: string } | undefined
  >;
}

function LegacyHoldingsTable({
  holdings,
  openPositionCount,
  hiddenRowIds,
  flagged,
  showRevoked,
  onShowRevokedChange,
  notesByHoldingScopeRef,
  stamp,
}: LegacyProps) {
  // D-16 sites 1 and 2 — filter + hidden counter. They MUST stay in lockstep:
  // a filter that hides a row a counter does not count is a row that vanishes
  // from the surface with no footer telling the reader it was dropped.
  const visibleHoldings = showRevoked
    ? holdings
    : holdings.filter(
        (h) =>
          !keyNeedsAttention({
            sync_status: h.source_key_sync_status,
            disconnected_at: h.source_key_disconnected_at,
          }),
      );

  const hiddenCount = showRevoked
    ? 0
    : holdings.filter((h) =>
        keyNeedsAttention({
          sync_status: h.source_key_sync_status,
          disconnected_at: h.source_key_disconnected_at,
        }),
      ).length;

  // Phase 198 D-04: dust ids are skipped at render only. Dust rows sit on
  // trusted keys, so this never overlaps the untrusted-key filter above.
  const renderedHoldings = hiddenRowIds
    ? visibleHoldings.filter((h) => !hiddenRowIds.has(h.id))
    : visibleHoldings;
  const dustHiddenCount = visibleHoldings.length - renderedHoldings.length;

  const [expandedNoteRowId, setExpandedNoteRowId] = useState<string | null>(
    null,
  );
  // A note whose text is not stored stays open, whatever is closed or opened: taking it away would
  // lose the text and hide that the save failed.
  const [unsavedNoteIds, setUnsavedNoteIds] = useState<readonly string[]>([]);
  const onNoteUnsaved = useCallback((id: string, unsaved: boolean) => {
    setUnsavedNoteIds((prev) =>
      prev.includes(id) === unsaved ? prev : unsaved ? [...prev, id] : prev.filter((x) => x !== id),
    );
  }, []);
  const noteOpen = (id: string) => expandedNoteRowId === id || unsavedNoteIds.includes(id);
  const isPhone = usePhoneRows(expandedNoteRowId !== null || unsavedNoteIds.length > 0 || (flagged?.openRowId ?? null) !== null);

  const TOTAL_COLUMNS = 7;

  const revokedFilter = (
    <label className="flex cursor-pointer items-center gap-2 text-explanation text-text-muted">
      <input
        type="checkbox"
        checked={showRevoked}
        onChange={(e) => onShowRevokedChange(e.target.checked)}
      />
      <span>Show holdings from {UNTRUSTED_KEY_SET_NOUN}</span>
    </label>
  );

  return (
    <section className="@container rounded-sm border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <h3 className="text-h3 font-semibold text-text-primary max-sm:text-h2 max-sm:leading-tight">Holdings</h3>
        {isPhone ? (
          stamp && <span className="text-micro font-mono text-text-muted">{stamp}</span>
        ) : (
          revokedFilter
        )}
        {renderedHoldings.length > 0 && !isPhone ? (
          <p aria-hidden="true" className="w-full text-explanation text-text-muted @[40rem]:hidden">
            Scroll for more columns →
          </p>
        ) : null}
      </div>

      {renderedHoldings.length === 0 && dustHiddenCount > 0 ? (
        // Phase 198 D-04: every row that would show is dust, so say so instead
        // of reading as an empty book.
        <p className="px-4 py-6 text-small text-text-muted">
          {dustHiddenLine(dustHiddenCount)}
        </p>
      ) : visibleHoldings.length === 0 ? (
        // Phase 170.4 D-02: tested on `holdings`, not `visibleHoldings`. A spot
        // row hidden by the untrusted-key filter is still a spot holding, so
        // the no-spot-holdings line would be false of it; that case keeps the
        // original line and the hidden-count footer below.
        holdings.length === 0 && openPositionCount > 0 ? (
          <p className="px-4 py-6 text-small text-text-muted">
            <span className="block">No spot holdings.</span>
            <span className="block">
              {openPositionCount === 1
                ? "Your 1 open position is listed under Open Positions below."
                : `Your ${openPositionCount} open positions are listed under Open Positions below.`}
            </span>
          </p>
        ) : (
          <p className="px-4 py-6 text-small text-text-muted">
            No holdings to display.
          </p>
        )
      ) : isPhone ? (
        <PhonePositions
          label="Holdings"
          figures="Value · P&L"
          positions={renderedHoldings.map((h) => {
            const attention = keyAttentionChipLabel({
              sync_status: h.source_key_sync_status,
              disconnected_at: h.source_key_disconnected_at,
            });
            const cash = isCashHolding(h);
            const unit = parseReturnsUnit(h.quantity_unit);
            const quantity = unit !== null ? nativeAmount(h.quantity, unit) : formatQuantity(h.quantity);
            const type = cash ? "Cash" : h.holding_type === "spot" ? "Spot" : "Derivative";
            const priceGap = holdingIsPriceGap(h);
            const basis = priceGap ? null : valueBasis(h, unit);
            const isFlagged = flagged?.flaggedRowIds.has(h.id) ?? false;
            const note =
              notesByHoldingScopeRef[
                buildHoldingScopeRef({ venue: h.venue, symbol: h.symbol, holding_type: h.holding_type })
              ];
            return {
              id: h.id,
              venue: venueLabel(h.venue),
              symbol: h.symbol,
              apiKeyId: h.api_key_id,
              account: h.key_label ?? null,
              flagged: isFlagged,
              warning: attention ?? (h.source_key_missing === true ? UNKNOWN_KEY_STATUS_ROW_LABEL : null),
              fact: cash ? type : `${type} ${quantity}`,
              value: priceGap ? "No price" : formatUsd(h.value_usd),
              pnl: cash ? undefined : h.unrealized_pnl_usd,
              struck: attention !== null,
              held: unsavedNoteIds.includes(h.id),
              detail: (
                <>
                  <p className="font-medium text-text-primary wrap-anywhere">{`${venueLabel(h.venue)} · ${h.symbol}`}</p>
                  <PhoneFact label={type}>{quantity}</PhoneFact>
                  <PhoneFact label="Account">{h.key_label ?? venueLabel(h.venue)}</PhoneFact>
                  {h.entry_price !== null && <PhoneFact label="Entry price">{formatUsdPrice(h.entry_price)}</PhoneFact>}
                  {basis !== null ? (
                    <p className="text-explanation text-text-muted">{basis}</p>
                  ) : (
                    !cash &&
                    !priceGap &&
                    h.mark_price_usd != null && (
                      <PhoneFact label="Price when read">{formatUsdPrice(h.mark_price_usd)}</PhoneFact>
                    )
                  )}
                  <div className="flex flex-wrap gap-x-6">
                    {isFlagged && flagged && <PhoneOutcomeButton flagged={flagged} rowId={h.id} />}
                    <button
                      type="button"
                      aria-expanded={noteOpen(h.id)}
                      aria-label={`Note for ${h.symbol}`}
                      onClick={() => setExpandedNoteRowId((prev) => (prev === h.id ? null : h.id))}
                      className="min-h-[44px] text-accent"
                    >
                      Note
                    </button>
                  </div>
                  {flagged?.openRowId === h.id && <div className="-mx-4">{flagged.renderOutcome(h.id)}</div>}
                  {noteOpen(h.id) && (
                    <table className="w-full">
                      <tbody>
                        <HoldingNoteRow
                          rowId={h.id}
                          colSpan={1}
                          venue={h.venue}
                          symbol={h.symbol}
                          holding_type={h.holding_type}
                          initialContent={note?.content ?? ""}
                          initialLastSavedAt={note?.updated_at ? new Date(note.updated_at) : null}
                          onUnsavedChange={onNoteUnsaved}
                        />
                      </tbody>
                    </table>
                  )}
                </>
              ),
            };
          })}
        />
      ) : (
        <ResponsiveTable label="Holdings">
        <table className="w-full text-small">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
              <th className="px-4 py-2 font-semibold">Venue / Symbol</th>
              <th className="px-4 py-2 font-semibold">Type</th>
              <th className="px-4 py-2 text-right font-semibold">Quantity</th>
              <th className="px-4 py-2 text-right font-semibold">Entry price</th>
              <th className="px-4 py-2 text-right font-semibold">Value (USD)</th>
              <th className="px-4 py-2 text-right font-semibold">
                Unrealized P&amp;L
              </th>
              <th className="w-10 px-2 py-2">
                <span className="sr-only">Notes</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {renderedHoldings.map((h) => {
              // D-16 site 3 — the per-row flag. The CHIP is per-status copy,
              // not one shared sentence: `revoked` means the venue asserted
              // the rejection, `sign_in_failed` means we could not sign in and
              // cannot say why, and a chip naming a cause it cannot support is
              // the same false blame this phase exists to remove.
              const untrustedLabel = keyAttentionChipLabel({
                sync_status: h.source_key_sync_status,
                disconnected_at: h.source_key_disconnected_at,
              });
              const isUntrusted = untrustedLabel !== null;
              const numericCell = isUntrusted
                ? "px-4 py-2 font-metric tabular-nums text-right line-through text-text-muted"
                : "px-4 py-2 font-metric tabular-nums text-right text-text-primary";
              const scopeRef = buildHoldingScopeRef({
                venue: h.venue,
                symbol: h.symbol,
                holding_type: h.holding_type,
              });
              const noteEntry = notesByHoldingScopeRef[scopeRef];
              const isExpanded = noteOpen(h.id);
              // Phase 164.6.6.2.1 plan 17: the stored unit only, parsed.
              const nativeUnit = parseReturnsUnit(h.quantity_unit);
              // Phase 167.2.1.1.1.1 D-07 (founder 2026-10-27, "Show no price"): a
              // spot row with no usable stored price reads "No price", never a
              // measured $0. The basis is suppressed with it: `valueBasis`
              // would print "x $0.00" for a stored 0 mark, a price nobody quoted.
              const isPriceGap = holdingIsPriceGap(h);
              const basisText = isPriceGap ? null : valueBasis(h, nativeUnit);
              return (
                <Fragment key={h.id}>
                  <tr
                    data-position-row={h.id}
                    className="border-b border-border transition-colors last:border-b-0 hover:bg-page/50"
                    style={{ minHeight: 44 }}
                  >
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text-primary">
                          {venueLabel(h.venue)} · {h.symbol}
                        </span>
                        {untrustedLabel !== null ? (
                          <span
                            className="inline-flex items-center rounded px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider"
                            style={AMBER_CHIP_STYLE}
                          >
                            {untrustedLabel}
                          </span>
                        ) : h.source_key_missing === true ? (
                          // Phase 167.1 review round 2 WR-05: the key is
                          // missing from the key list, so its status is
                          // unknown. The composer names these holdings with
                          // `UNKNOWN_KEY_STATUS_SET_NOUN`; this is where the
                          // reader finds them. Muted, not struck through,
                          // not hidden by the untrusted filter.
                          <span
                            data-testid="holding-key-status-unknown"
                            className="text-explanation text-text-muted"
                          >
                            {UNKNOWN_KEY_STATUS_ROW_LABEL}
                          </span>
                        ) : null}
                        {flagged?.flaggedRowIds.has(h.id) ? (
                          <>
                            <span className="rounded bg-surface-muted px-1.5 py-0.5 text-fixed-10 tracking-wider text-text-muted">
                              Flagged
                            </span>
                            <button
                              type="button"
                              aria-expanded={flagged.openRowId === h.id}
                              aria-controls={`flagged-outcome-${h.id}`}
                              onClick={() => flagged.onToggle(h.id)}
                              className="min-h-[44px] rounded px-2 text-explanation text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                            >
                              Record outcome…
                            </button>
                          </>
                        ) : null}
                      </div>
                      {h.key_label ? (
                        <div
                          data-testid="holding-key-label"
                          className="text-explanation text-text-muted"
                        >
                          {h.key_label}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2 text-small text-text-secondary">
                      {isCashHolding(h)
                        ? "Cash"
                        : h.holding_type === "spot"
                          ? "Spot"
                          : "Derivative"}
                    </td>
                    <td className={numericCell}>
                      {nativeUnit !== null
                        ? nativeAmount(h.quantity, nativeUnit)
                        : formatQuantity(h.quantity)}
                    </td>
                    <td className={numericCell}>{formatUsdPrice(h.entry_price)}</td>
                    {isPriceGap ? (
                      // DESIGN.md Numbers Contract: a missing figure is the
                      // em-dash (`formatUsd(null)`), never 0. The dash is
                      // aria-hidden so the cell's accessible text is the words.
                      <td className={numericCell}>
                        <span aria-hidden="true">{formatUsd(null)}</span>
                        <span
                          data-testid="holding-price-gap-label"
                          className="block font-sans text-explanation text-text-muted"
                        >
                          No price
                        </span>
                      </td>
                    ) : (
                      <td className={numericCell} title={basisText ?? undefined}>
                        {formatUsd(h.value_usd)}
                        {basisText !== null ? (
                          <span className="sr-only"> ({basisText})</span>
                        ) : null}
                      </td>
                    )}
                    <td className={numericCell}>
                      {formatUsdSigned(h.unrealized_pnl_usd)}
                    </td>
                    <td className="px-2 py-2">
                      <HoldingNoteIconButton
                        hasNote={!!noteEntry}
                        // The prop is a STYLING flag on a shared component
                        // outside this phase's scope; its name still says
                        // `revoked` while its meaning is now the wider
                        // untrusted set. Named in 167-04-SUMMARY.md rather
                        // than renamed here — a rename reaches HoldingNoteRow
                        // and its own pins.
                        revoked={isUntrusted}
                        isExpanded={isExpanded}
                        onClick={() =>
                          setExpandedNoteRowId((prev) =>
                            prev === h.id ? null : h.id,
                          )
                        }
                        symbol={h.symbol}
                        holdingType={h.holding_type}
                        rowId={h.id}
                      />
                    </td>
                  </tr>
                  {flagged?.openRowId === h.id ? (
                    <tr id={`flagged-outcome-${h.id}`} data-testid="flagged-outcome-row">
                      <td colSpan={TOTAL_COLUMNS} className="p-0">
                        {flagged.renderOutcome(h.id)}
                      </td>
                    </tr>
                  ) : null}
                  {isExpanded ? (
                    <HoldingNoteRow
                      rowId={h.id}
                      colSpan={TOTAL_COLUMNS}
                      venue={h.venue}
                      symbol={h.symbol}
                      holding_type={h.holding_type}
                      initialContent={noteEntry?.content ?? ""}
                      initialLastSavedAt={
                        noteEntry?.updated_at
                          ? new Date(noteEntry.updated_at)
                          : null
                      }
                      onUnsavedChange={onNoteUnsaved}
                    />
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </ResponsiveTable>
      )}

      {/* Below the rows on a phone, and only where it would change them. */}
      {isPhone && showRevoked && holdings.some((h) => keyNeedsAttention({ sync_status: h.source_key_sync_status, disconnected_at: h.source_key_disconnected_at })) && (
        <div className="border-t border-border px-4 py-3">{revokedFilter}</div>
      )}
      {!showRevoked && hiddenCount > 0 ? (
        <p className="px-4 py-2 text-explanation text-text-muted">
          {hiddenCount} {hiddenCount === 1 ? "holding" : "holdings"} hidden from{" "}
          {UNTRUSTED_KEY_SET_NOUN} ·{" "}
          <button
            type="button"
            onClick={() => onShowRevokedChange(true)}
            className="text-accent underline-offset-4 hover:underline"
          >
            Show all
          </button>
        </p>
      ) : null}
    </section>
  );
}

// ──────────────────────────────────────────────────────── NEW DESIGN MODE

interface DesignProps {
  rows: DesignHoldingRow[];
  revokedStatusByHoldingId: Record<string, string | null | undefined>;
  /** Phase 167.1.1 D-02. A sibling of `revokedStatusByHoldingId`, not folded
   *  into it: that map's value is a status STRING, and a disconnected key keeps
   *  whatever status it last had. REQUIRED (round-1 SFH-04): an omitted map is
   *  a type error, never a silent "everything is connected". */
  disconnectedAtByHoldingId: Record<string, string | null | undefined>;
  flaggedHoldingsByRef: Record<
    string,
    { top_candidate_strategy_id: string | null }
  >;
  showRevoked: boolean;
  onShowRevokedChange?: (next: boolean) => void;
}

type SortDir = "asc" | "desc";

function compareDesignRows(
  a: DesignHoldingRow,
  b: DesignHoldingRow,
  key: SortKey,
  dir: SortDir,
): number {
  const dirMul = dir === "asc" ? 1 : -1;
  const av = a[key];
  const bv = b[key];

  // strategy is string-or-null; numerics are number-or-null.
  if (av == null && bv == null) return 0;
  if (av == null) return 1; // nulls sort to end regardless of dir
  if (bv == null) return -1;
  if (typeof av === "string" && typeof bv === "string") {
    return av.localeCompare(bv) * dirMul;
  }
  if (typeof av === "number" && typeof bv === "number") {
    return (av - bv) * dirMul;
  }
  return 0;
}

// 9 columns: status-dot / Strategy / Symbol / Weight / Allocation / MTD /
// Sharpe / Max DD / Age. Used as colSpan for the banner + sub-row rows.
const DESIGN_TOTAL_COLUMNS = 9;

function DesignHoldingsTable({
  rows,
  revokedStatusByHoldingId,
  disconnectedAtByHoldingId,
  flaggedHoldingsByRef,
  showRevoked,
  onShowRevokedChange,
}: DesignProps) {
  const router = useRouter();
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "alloc",
    dir: "desc",
  });
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // D-16 sites 4 and 5 — the design-mode filter + hidden counter, joined
  // against `revokedStatusByHoldingId`. Same lockstep requirement as the
  // legacy pair above.
  const visibleRows = useMemo(() => {
    if (showRevoked) return rows;
    return rows.filter(
      (r) =>
        !keyNeedsAttention({
          sync_status: revokedStatusByHoldingId[r.id],
          disconnected_at: disconnectedAtByHoldingId[r.id],
        }),
    );
  }, [rows, revokedStatusByHoldingId, disconnectedAtByHoldingId, showRevoked]);

  const hiddenCount = useMemo(() => {
    if (showRevoked) return 0;
    return rows.filter((r) =>
      keyNeedsAttention({
        sync_status: revokedStatusByHoldingId[r.id],
        disconnected_at: disconnectedAtByHoldingId[r.id],
      }),
    ).length;
  }, [rows, revokedStatusByHoldingId, disconnectedAtByHoldingId, showRevoked]);

  const sortedRows = useMemo(() => {
    // Tie-break on row id so equal sort values produce a deterministic order
    // across re-renders. Without this, sub-row HoldingDetail components
    // remount on every sort with null/equal values because React sees
    // different child keys per render.
    return [...visibleRows].sort(
      (a, b) =>
        compareDesignRows(a, b, sort.key, sort.dir) || a.id.localeCompare(b.id),
    );
  }, [visibleRows, sort]);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  }

  return (
    <section className="@container rounded-sm border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <h3 className="text-h3 font-semibold text-text-primary max-sm:text-h2 max-sm:leading-tight">Holdings</h3>
        {onShowRevokedChange ? (
          <label className="flex cursor-pointer items-center gap-2 text-explanation text-text-muted">
            <input
              type="checkbox"
              checked={showRevoked}
              onChange={(e) => onShowRevokedChange(e.target.checked)}
            />
            <span>Show holdings from {UNTRUSTED_KEY_SET_NOUN}</span>
          </label>
        ) : null}
        {sortedRows.length > 0 ? (
          <p aria-hidden="true" className="w-full text-explanation text-text-muted @3xl:hidden">
            Scroll for more columns →
          </p>
        ) : null}
      </div>

      {sortedRows.length === 0 ? (
        <p className="px-4 py-6 text-small text-text-muted">
          No holdings to display.
        </p>
      ) : (
        <ResponsiveTable label="Holdings">
        <table className="w-full text-small">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase tracking-wider text-text-muted">
              <th className="w-3 px-2 py-2">
                <span className="sr-only">Status</span>
              </th>
              <SortableHeader
                label="Strategy"
                sortKey="strategy"
                sort={sort}
                onSort={toggleSort}
              />
              <th className="px-4 py-2 font-semibold">Symbol</th>
              <SortableHeader
                label="Weight"
                sortKey="weight"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <SortableHeader
                label="Allocation"
                sortKey="alloc"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <SortableHeader
                label="MTD"
                sortKey="mtd"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <SortableHeader
                label="Sharpe"
                term="sharpe"
                sortKey="sharpe"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <SortableHeader
                label="Max DD"
                term="max_drawdown"
                sortKey="dd"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
              <SortableHeader
                label="Age"
                sortKey="age"
                sort={sort}
                onSort={toggleSort}
                align="right"
              />
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              const isExpanded = expandedRowId === row.id;
              // D-16 site 6 — the design-mode per-row flag + chip copy.
              const untrustedLabel = keyAttentionChipLabel({
                sync_status: revokedStatusByHoldingId[row.id],
                disconnected_at: disconnectedAtByHoldingId[row.id],
              });
              const numericCell =
                untrustedLabel !== null
                  ? "px-4 py-2 font-metric tabular-nums text-right line-through text-text-muted"
                  : "px-4 py-2 font-metric tabular-nums text-right text-text-primary";
              const candidateStrategyId =
                flaggedHoldingsByRef[row.id]?.top_candidate_strategy_id ?? null;
              return (
                <Fragment key={row.id}>
                  <tr
                    onClick={() =>
                      setExpandedRowId((prev) =>
                        prev === row.id ? null : row.id,
                      )
                    }
                    aria-expanded={isExpanded}
                    data-row-id={row.id}
                    className="cursor-pointer border-b border-border transition-colors last:border-b-0 hover:bg-page/50"
                    style={{ minHeight: 44 }}
                  >
                    <td className="px-2 py-2" aria-hidden="true">
                      <StatusDot status={row.status} />
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-text-primary">
                          {row.strategy ?? "—"}
                        </span>
                        {untrustedLabel !== null ? (
                          <span
                            className="inline-flex items-center rounded px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider"
                            style={AMBER_CHIP_STYLE}
                          >
                            {untrustedLabel}
                          </span>
                        ) : null}
                        {row.bridgeCandidate ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedRowId(row.id);
                            }}
                            className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-accent hover:bg-accent/20"
                          >
                            Review
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-small text-text-secondary">
                      {venueLabel(row.venue)} · {row.symbol}
                    </td>
                    <td className={numericCell}>{formatPercent(row.weight, 2, { signed: false })}</td>
                    <td className={numericCell}>{formatUsd(row.alloc)}</td>
                    <td className={numericCell}>{formatPercent(row.mtd, 2)}</td>
                    <td className={numericCell}>{formatNumber(row.sharpe)}</td>
                    <td className={numericCell}>{formatPercent(row.dd, 2)}</td>
                    <td className={numericCell}>{formatDays(row.age)}</td>
                  </tr>

                  {/* D-14 per-row banner — renders whenever bridgeCandidate
                      is true, independent of expansion. Phase 09 banner's
                      onAllocatedClick / onRejectedClick / onDismiss
                      callbacks expand the row and hop the user to the
                      Record-outcome tab via the existing OutcomeForm. */}
                  {row.bridgeCandidate && candidateStrategyId ? (
                    <tr data-banner-row-id={row.id}>
                      <td
                        colSpan={DESIGN_TOTAL_COLUMNS}
                        className="border-b border-border p-0"
                      >
                        <BridgeOutcomeBanner
                          strategyId={candidateStrategyId}
                          onAllocatedClick={() => setExpandedRowId(row.id)}
                          onRejectedClick={() => setExpandedRowId(row.id)}
                          onDismiss={() => {
                            // Dismissal is server-side (BridgeOutcomeBanner
                            // POSTs the decision before calling onDismiss).
                            // Refresh the route to re-fetch
                            // getMyAllocationDashboard so the holding drops
                            // out of `flaggedHoldings` and the banner
                            // unmounts. Without this the banner re-renders
                            // from the memoized prop and the user sees no
                            // feedback until full page reload.
                            //
                            // H-1220 (loud-fail): the server decision is
                            // already committed by the time onDismiss fires.
                            // If router.refresh() throws (auth blip, network
                            // failure), the banner never unmounts and the user
                            // is left staring at a "dismissed" strip with no
                            // feedback that the view is stale. Swallowing that
                            // silently is the exact failure-vs-success conflation
                            // F1 closes — surface it so the dropped refresh is
                            // observable rather than invisible.
                            try {
                              router.refresh();
                            } catch (err) {
                              console.error(
                                "[HoldingsTable] router.refresh after banner dismiss failed",
                                err,
                              );
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ) : null}

                  {isExpanded ? (
                    <tr data-detail-row-id={row.id}>
                      <td
                        colSpan={DESIGN_TOTAL_COLUMNS}
                        className="border-b border-border bg-surface p-3"
                      >
                        <HoldingDetail
                          row={row}
                          topCandidateStrategyId={candidateStrategyId}
                          onRecorded={() => setExpandedRowId(null)}
                          onClose={() => setExpandedRowId(null)}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </ResponsiveTable>
      )}

      {!showRevoked && hiddenCount > 0 && onShowRevokedChange ? (
        <p className="px-4 py-2 text-explanation text-text-muted">
          {hiddenCount} {hiddenCount === 1 ? "holding" : "holdings"} hidden from{" "}
          {UNTRUSTED_KEY_SET_NOUN} ·{" "}
          <button
            type="button"
            onClick={() => onShowRevokedChange(true)}
            className="text-accent underline-offset-4 hover:underline"
          >
            Show all
          </button>
        </p>
      ) : null}
    </section>
  );
}

function SortableHeader({
  label,
  term,
  sortKey,
  sort,
  onSort,
  align,
}: {
  label: string;
  /** A registered glossary term this label names (Form B: the sort button is the affordance). */
  term?: TermKey;
  sortKey: SortKey;
  sort: { key: SortKey; dir: SortDir };
  onSort: (key: SortKey) => void;
  align?: "right";
}) {
  const isActive = sort.key === sortKey;
  const arrow = isActive ? (sort.dir === "asc" ? "↑" : "↓") : "";
  const button = (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      className="inline-flex items-center gap-1 text-micro uppercase tracking-wider text-text-muted hover:text-text-primary"
    >
      {label}
      {arrow ? <span aria-hidden="true">{arrow}</span> : null}
    </button>
  );
  return (
    <th
      className={
        align === "right"
          ? "px-4 py-2 text-right font-semibold"
          : "px-4 py-2 font-semibold"
      }
      aria-sort={
        isActive ? (sort.dir === "asc" ? "ascending" : "descending") : "none"
      }
    >
      {term ? <Tooltip content={termDefinition(term)}>{button}</Tooltip> : button}
    </th>
  );
}

function StatusDot({ status }: { status: DesignHoldingRow["status"] }) {
  // Tailwind doesn't pick up dynamic class fragments — use literal classes.
  const cls =
    status === "underperform"
      ? "h-2 w-2 rounded-full bg-negative"
      : status === "watch"
        ? "h-2 w-2 rounded-full bg-warning"
        : "h-2 w-2 rounded-full bg-accent/40";
  return <span aria-label={`Status: ${status}`} className={cls} />;
}
