"use client";

/**
 * Phase 09.1 D-06 + D-11 + D-18 / F4b — Holdings tab body.
 *
 * Sections, top to bottom (Phase 198 D-02, reordered by 292-07 / 288 §S6):
 *   1. **Exposure** — the combined card, the per-key table (Exposure by key),
 *      then the two over-time charts, in one column (`ExposureSection`). The card
 *      reads the panel's own holdings (Phase 170.4, D-01); the two charts are fed
 *      by the distinct `exposure` prop (D-03) and render honest-empty when empty.
 *   2. **Positions** (`#positions`, formerly the last section, moved up and
 *      renamed) — the allocator's raw synced positions, always shown with
 *      position-appropriate columns (no empty strategy columns):
 *        - a flagged position carries a `Flagged` chip and a `Record outcome…`
 *          action in its own row (198-12), so each position is listed once; a
 *          flag with no rendered row (not in the read, or hidden) renders
 *          through `ScenarioFlaggedHoldingsList`, so it is never dropped;
 *        - spot balances via the legacy `HoldingsTable` (holding columns +
 *          revoked-key handling);
 *        - open derivative positions via `OpenPositionsTable`.
 *   3. **Recorded allocations** — one row per onboarded portfolio strategy
 *      (`props.strategies` → `toStrategyRows` → `HoldingsTable strategyRows`),
 *      formerly headed `Strategies` (G11, FQ-13: "strategy" names the S2 concept).
 *      Strategy / Manager / Weight / Allocation / MTD / Sharpe / Max DD / Age, each
 *      row linking to the strategy factsheet. Strategy↔analytics data is real
 *      (server-projected); there is NO holding→strategy join, so raw exchange
 *      positions live in section 2.
 *   4. **Outcomes** (`#outcomes`) — the retired Outcomes tab's content, the
 *      unchanged `OutcomesWidget` with its own empty state.
 *   5. **Watchlist & Optimizer**.
 *   6. **Notes**.
 *
 * Spot vs derivative are partitioned because their `value_usd` semantics
 * differ (spot = marked equity value; derivative = notional exposure, with
 * `unrealized_pnl_usd` the equity contribution).
 */

import { useCallback, useMemo, useState } from "react";
import type {
  MyAllocationDashboardPayload,
  OwnCapitalStrategy,
} from "@/lib/queries";
import { buildHoldingRef } from "./lib/holding-outcome-adapter";
import {
  toStrategyRows,
  type StrategyRow,
} from "./lib/strategies-row-adapter";
import { HoldingsTable, type HoldingRow } from "./components/HoldingsTable";
import { AllocateDialog } from "./components/AllocateDialog";
import {
  OpenPositionsTable,
  type OpenPositionRow,
} from "./components/OpenPositionsTable";
import { BannerSubRowContent, ScenarioFlaggedHoldingsList } from "./ScenarioFlaggedHoldingsList";
import { mapFlagsToRows, type FlaggedRows } from "./lib/flagged-position-map";
import { OutcomesTabPanel } from "./OutcomesTabPanel";
// Phase 99 / 99-04 — DIRECT imports of the three exposure widgets. NOT routed
// through the B7b-locked widgets/index.ts WIDGET_COMPONENTS barrel (these are
// section-mounted, not part of the configurable dashboard grid).
import { ExposureSection } from "./ExposureSection";
import { exposureSnapshotFromHoldings } from "./lib/exposure-snapshot";
import { keyExposureRows } from "./lib/key-exposure";
import type { ExposureSectionData } from "./lib/exposure-props";
// Phase 100 / 100-04 (PI-04 + PI-05) — the two demo-hero sections mounted below
// the exposure trio, fed by the distinct `favorites` / `optimizer` / `note`
// props threaded from page.tsx (wave-1 exports from plans 100-01 / 100-02).
import { WatchlistPanel } from "./components/WatchlistPanel";
import { OptimizerPanel } from "./components/OptimizerPanel";
import { DashboardNoteCard } from "./components/DashboardNoteCard";
import type { FavoriteRow, OptimizerPrefetch } from "./lib/watchlist-read";
// Review C4 WR-01: the eligible-key rule (active, not revoked, not
// disconnected), from the pure module the Exchanges page already uses.
import { isLiveKey } from "@/lib/departed-history";
import { apiKeyLabelById } from "@/lib/api-key-label";
import { holdingIsPriceGap } from "@/lib/holding-equity";
import { keyNeedsAttention } from "@/lib/closed-sets";
import { rowIsHiddenByToggle } from "./lib/key-toggle";
import { Button } from "@/components/ui/Button";
import { DegradeLine } from "@/components/degrade/DegradeLine";
import { degradeSegments } from "@/lib/degrade-warnings";
import { LiveRegion } from "@/components/ui/LiveRegion";
import {
  DUST_RULE_CAPTION,
  dustAnnouncement,
  dustControlLabel,
  isDust,
} from "./lib/dust";
import { priceGapHoldingsNote } from "./lib/live-holdings-summary";
import {
  bookEquityUsd,
  holdingsReadDay,
  unreportedDerivativeCaption,
  unreportedDerivativeCount,
} from "./lib/book-figures";
import { formatUsd } from "@/lib/dollar-validation";
import { formatCloseDay } from "@/lib/factsheet/returns-unit";
import { formatDay } from "@/lib/utils";

/** Honest-empty optimizer state when the prop is absent (test harnesses). */
/** A venue's display name. The exchange ids that need more than a capital. */
const VENUE_NAMES: Readonly<Record<string, string>> = {
  okx: "OKX",
  mt5: "MT5",
  sfox: "sFOX",
};

function venueName(exchange: string): string {
  const id = exchange.trim().toLowerCase();
  return VENUE_NAMES[id] ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : exchange);
}

/** "the Binance key Main", or "a Binance key" when the key is not in the list. */
function keyPhrase(
  apiKey: { exchange: string; label: string | null } | undefined,
  venue: string,
): string {
  if (apiKey === undefined) return `a ${venueName(venue)} key`;
  const label = (apiKey.label ?? "").trim();
  return label
    ? `the ${venueName(apiKey.exchange)} key ${label}`
    : `the ${venueName(apiKey.exchange)} key`;
}

/** The UTC day before `today` (`YYYY-MM-DD`), or "" when `today` is not a day. */
function dayBefore(today: string): string {
  const ms = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(ms)) return "";
  return new Date(ms - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Review C4 SFH-C4-08, made absolute by round 2 SFH-R2-03. One sentence per
 * key whose open positions were read on a day older than either the newest
 * read in the book, or yesterday (UTC). D-16 keeps each key's own latest read
 * on purpose ("never flat"), so a key that stopped reading (it failed, or
 * disconnected) keeps showing its last read; this says how old it is.
 *
 * Comparing only to the newest read in the book never dated a one-key book, or
 * a book whose keys are all equally stale, so a single key failing for weeks
 * showed undated positions. `today` is the reference that closes that. The
 * tolerance is one day because the daily poll runs at 04:00 UTC: between
 * midnight and the poll, a healthy key's latest read is yesterday's. So a key
 * whose last read is yesterday is not dated; one that has missed a whole day's
 * poll is. Rows without a read day (legacy payloads) say nothing. The sentence
 * sits beside the Open Positions table and names the positions it dates, since
 * the table itself carries no date column.
 */
export function openPositionReadDayNotes(
  derivativeRows: ReadonlyArray<{
    api_key_id: string;
    symbol: string;
    venue: string;
    asof?: string;
  }>,
  allRows: ReadonlyArray<{ asof?: string }>,
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label: string | null }>,
  today: string,
): string[] {
  const keysById = new Map(apiKeys.map((k) => [k.id, k]));
  return staleReadGroups(derivativeRows, allRows, today).map(({ keyId, asof, venue, symbols }) => {
    const phrase = keyPhrase(keysById.get(keyId), venue);
    return `Positions from ${phrase} are as last read on ${formatDay(asof)}: ${symbols.join(", ")}.`;
  });
}

/**
 * Phase 167.1.2.1.2 D-05 (SC-5): the same note for the spot Holdings table.
 * One sentence per key whose spot rows were read on a day older than the dating
 * reference, in the form of the Open Positions note (D-08) and by the same
 * reference: both call `staleReadGroups` with `allRows` = the whole book, spot
 * and derivative, so the two lines can never date one key's read differently.
 * The noun is "Spot holdings" (UI-SPEC): the line sits under a table headed
 * Holdings, whose own copy says "No spot holdings.". The Holdings table has no
 * date column, so without this line a spot balance carried from an old read
 * looks current.
 */
export function spotHoldingReadDayNotes(
  spotRows: ReadonlyArray<{
    api_key_id: string;
    symbol: string;
    venue: string;
    asof?: string;
  }>,
  allRows: ReadonlyArray<{ asof?: string }>,
  apiKeys: ReadonlyArray<{ id: string; exchange: string; label: string | null }>,
  today: string,
): string[] {
  const keysById = new Map(apiKeys.map((k) => [k.id, k]));
  return staleReadGroups(spotRows, allRows, today).map(({ keyId, asof, venue, symbols }) => {
    const phrase = keyPhrase(keysById.get(keyId), venue);
    return `Spot holdings from ${phrase} are as last read on ${formatDay(asof)}: ${symbols.join(", ")}.`;
  });
}

/**
 * The shared half of the two read-day notes: the dated rows, grouped per key in
 * first-appearance order. A row is dated when its read day is older than the
 * newest read across `allRows`, or older than yesterday (UTC), whichever is
 * later (SFH-R2-03). Rows without a read day (legacy payloads) are skipped.
 */
function staleReadGroups(
  rows: ReadonlyArray<{
    api_key_id: string;
    symbol: string;
    venue: string;
    asof?: string;
  }>,
  allRows: ReadonlyArray<{ asof?: string }>,
  today: string,
): Array<{ keyId: string; asof: string; venue: string; symbols: string[] }> {
  let newest = "";
  for (const r of allRows) {
    if (typeof r.asof === "string" && r.asof > newest) newest = r.asof;
  }
  // SFH-R2-03: a row is dated when it is older than the newest read in the
  // book, or older than yesterday, whichever is later.
  const yesterday = dayBefore(today);
  const datedBefore = yesterday > newest ? yesterday : newest;
  if (datedBefore === "") return [];
  const byKey = new Map<string, { asof: string; venue: string; symbols: string[] }>();
  for (const r of rows) {
    if (typeof r.asof !== "string" || r.asof >= datedBefore) continue;
    const entry = byKey.get(r.api_key_id);
    if (entry) entry.symbols.push(r.symbol);
    else byKey.set(r.api_key_id, { asof: r.asof, venue: r.venue, symbols: [r.symbol] });
  }
  return Array.from(byKey.entries()).map(([keyId, group]) => ({ keyId, ...group }));
}

/**
 * The venues whose holdings poll reads open positions through ccxt: every
 * supported venue outside `NON_CCXT_VENUES` (mt5, sfox; closed_sets.py). On
 * these a sync that finishes `complete_with_warnings` has exactly one cause:
 * the derivative-side read failed and only the spot rows were saved
 * (`fetch_allocator_holdings`, allocator_positions.py; a spot failure raises
 * instead). MT5 and sFOX warnings mean something else, so they are left out.
 */
const CCXT_POSITION_VENUES: ReadonlySet<string> = new Set([
  "binance",
  "okx",
  "bybit",
  "deribit",
]);

/**
 * Review C4 WR-01, bound to the rows by round 2 WR-R2-03. One sentence per key
 * whose rows on screen were written by a poll that could not read its open
 * positions (`partialPositionReads`, from `fetchLatestHoldingsPerKey`). That
 * poll saved the spot rows at a newer day, so under D-16 (each key's rows at
 * its own latest read) every open position of the key is missing from the
 * table. Chosen over holding the key's latest read back to an older complete
 * day: that would also show a stale spot book, and under repeated failures an
 * arbitrarily old one.
 *
 * The line follows the poll that wrote the rows, never the key's current
 * `sync_status`. A later poll that fails (a 429, a venue error) or is still
 * running writes no rows, so the partial rows stay and so does the line. It
 * clears only when a poll writes the key's rows again. A key that is no longer
 * connected is not polled, so its sentence does not promise a sync.
 */
export function partialPositionReadNotes(
  partialReads: ReadonlyArray<{ api_key_id: string; asof: string }>,
  apiKeys: ReadonlyArray<{
    id: string;
    exchange: string;
    label: string | null;
    is_active: boolean;
    sync_status: string | null;
    disconnected_at: string | null;
  }>,
  rows: ReadonlyArray<{ api_key_id: string; venue: string }>,
): string[] {
  const keysById = new Map(apiKeys.map((k) => [k.id, k]));
  const notes: string[] = [];
  for (const { api_key_id, asof } of partialReads) {
    const key = keysById.get(api_key_id);
    const venue = key?.exchange ?? rows.find((r) => r.api_key_id === api_key_id)?.venue;
    if (venue === undefined || !CCXT_POSITION_VENUES.has(venue.trim().toLowerCase())) continue;
    const lead = `Open positions from ${keyPhrase(key, venue)} could not be read on its sync of ${formatDay(asof)}.`;
    notes.push(
      key !== undefined && isLiveKey(key)
        ? `${lead} Any it holds are missing below until a sync reads them.`
        : `${lead} Any it held then are missing below.`,
    );
  }
  return notes;
}

type HoldingsSummaryRow = MyAllocationDashboardPayload["holdingsSummary"][number];

/** What both row mappers read about a key. */
type RowContext = {
  keyStatusById: ReadonlyMap<string, string>;
  disconnectedAtByKeyId: ReadonlyMap<string, string | null>;
  keyLabels: ReadonlyMap<string, string>;
};

/**
 * One spot `holdingsSummary` row to a Holdings table row. Shared by the live rows
 * and the departed keys' rows (`departed: true`, 292-06 / EXPO-04), so the two
 * can never differ in shape. `departed` only marks the row: the key's status and
 * `disconnected_at` still come from the key list, so a departed row carries its
 * shipped chip.
 */
function toSpotHoldingRow(h: HoldingsSummaryRow, ctx: RowContext, departed: boolean): HoldingRow {
  const ref = buildHoldingRef({
    venue: h.venue,
    symbol: h.symbol,
    holding_type: h.holding_type,
  });
  const status = h.api_key_id ? ctx.keyStatusById.get(h.api_key_id) ?? "unknown" : "unknown";
  return {
    // Phase 170.4 D-08: rows are per key. The ref alone (venue:symbol:type)
    // is shared by two keys' rows of one symbol, which would share a React
    // key and one note-expansion state. The note scope ref the table
    // builds from venue/symbol/type is unchanged: two keys' rows of one
    // symbol still share one note.
    id: `${ref}#${h.api_key_id}`,
    key_label: ctx.keyLabels.get(h.api_key_id) ?? null,
    venue: h.venue,
    symbol: h.symbol,
    holding_type: "spot",
    quantity: h.quantity,
    value_usd: h.value_usd,
    entry_price: h.entry_price ?? null,
    unrealized_pnl_usd: h.unrealized_pnl_usd ?? null,
    // Phase 164.6.6.2.1 plan 17: the stored unit and the mark the row
    // was valued at; the table decides nothing from the symbol.
    quantity_unit: h.quantity_unit ?? null,
    mark_price_usd: h.mark_price_usd,
    api_key_id: h.api_key_id,
    source_key_sync_status: status,
    source_key_missing: !ctx.keyStatusById.has(h.api_key_id),
    source_key_disconnected_at: ctx.disconnectedAtByKeyId.get(h.api_key_id) ?? null,
    ...(departed ? { departed: true } : {}),
  };
}

/** The Open Positions twin of `toSpotHoldingRow`, for a derivative `holdingsSummary` row. */
function toOpenPositionRow(h: HoldingsSummaryRow, ctx: RowContext, departed: boolean): OpenPositionRow {
  const ref = buildHoldingRef({
    venue: h.venue,
    symbol: h.symbol,
    holding_type: h.holding_type,
  });
  const status = h.api_key_id ? ctx.keyStatusById.get(h.api_key_id) ?? "unknown" : "unknown";
  return {
    // Phase 170.4 D-08: one row per key, as for the spot rows above.
    id: `${ref}#${h.api_key_id}`,
    key_label: ctx.keyLabels.get(h.api_key_id) ?? null,
    venue: h.venue,
    symbol: h.symbol,
    side: h.side ?? "flat",
    quantity: h.quantity,
    quantity_unit: h.quantity_unit ?? null,
    notional_usd: h.value_usd,
    entry_price: h.entry_price ?? null,
    mark_price: h.mark_price_usd,
    unrealized_pnl_usd: h.unrealized_pnl_usd ?? null,
    api_key_id: h.api_key_id,
    source_key_sync_status: status,
    source_key_missing: !ctx.keyStatusById.has(h.api_key_id),
    source_key_disconnected_at: ctx.disconnectedAtByKeyId.get(h.api_key_id) ?? null,
    ...(departed ? { departed: true } : {}),
  };
}

const EMPTY_OPTIMIZER: OptimizerPrefetch = {
  portfolios: [],
  defaultPortfolioId: null,
  initialSuggestions: null,
  computedAt: null,
  computationStatus: null,
};

export function HoldingsTabPanel(
  // `favorites` / `optimizer` / `note` are ADDITIVE (100-04). Optional here so
  // the panel renders honest-empty in harnesses that don't supply them; page.tsx
  // always threads all three (SC-4).
  props: MyAllocationDashboardPayload & {
    exposure: ExposureSectionData;
    favorites?: FavoriteRow[];
    optimizer?: OptimizerPrefetch;
    note?: { initialContent: string; initialLastSavedAt: Date | null };
    /**
     * Phase 150 / OWN-03 — the viewer's own-capital-MARKED strategies
     * (`getOwnCapitalStrategies`, server-side in page.tsx). The second half of
     * the D-12-A union: a marked strategy with no position yet has no
     * `portfolio_strategies` row, so it cannot arrive on `props.strategies`.
     * Optional so harnesses render honest-empty.
     */
    ownCapitalStrategies?: OwnCapitalStrategy[];
    /**
     * D-15 empty-state arm-2/arm-3 discriminator — does the viewer have ANY
     * strategies at all? Sourced from `getMyStrategies` server-side and passed
     * as a NAMED signal; "zero own-capital rows" and "zero strategies" are
     * different facts and only the data layer knows the second one.
     */
    hasAnyStrategies?: boolean;
    /**
     * Review WR-02 — did EITHER of the two strategies reads fail? Both return
     * `null` (never `[]`) on a transient DB/RLS failure, and page.tsx consumes
     * that distinction here rather than collapsing it: on failure the row set
     * below is INCOMPLETE (marked rows missing, positioned rows reading as
     * unmarked), so the table must say so instead of making a claim about the
     * account. Defaults to false — a harness that supplies nothing is not
     * asserting a failure.
     */
    strategiesReadFailed?: boolean;
  },
) {
  const holdingsSummary = useMemo(() => props.holdingsSummary ?? [], [props.holdingsSummary]);
  // Phase 292-06 (EXPO-04): the departed keys' last-read rows. The tables show
  // them while the toggle shows attention rows; NO total, dust set, read day or
  // exposure figure below reads this array.
  const departedHoldings = useMemo(
    () => props.departedHoldings ?? [],
    [props.departedHoldings],
  );
  const flaggedHoldings = useMemo(() => props.flaggedHoldings ?? [], [props.flaggedHoldings]);
  const matchDecisionsByHoldingRef = props.matchDecisionsByHoldingRef ?? {};
  const apiKeys = useMemo(() => props.apiKeys ?? [], [props.apiKeys]);
  const strategies = useMemo(() => props.strategies ?? [], [props.strategies]);
  const ownCapitalStrategies = useMemo(
    () => props.ownCapitalStrategies ?? [],
    [props.ownCapitalStrategies],
  );

  // Phase 100 / 100-04 — additive section inputs (honest-empty when absent).
  const favorites = useMemo(() => props.favorites ?? [], [props.favorites]);
  const optimizer = props.optimizer ?? EMPTY_OPTIMIZER;
  const note = props.note ?? { initialContent: "", initialLastSavedAt: null };
  // Real cross-link: the watchlist "Suggested" chip lights up ONLY for favorites
  // that are ALSO a current optimizer suggestion. [] when nothing is computed.
  const suggestedIds = useMemo(
    () => (optimizer.initialSuggestions ?? []).map((s) => s.strategy_id),
    [optimizer.initialSuggestions],
  );

  const [showRevoked, setShowRevoked] = useState(true);

  // ── Recorded allocations (section 3): the D-12-A UNION row set — own-capital MARKED strategies ∪
  //    this book's POSITIONS, joined by strategy id. Both halves are named
  //    explicitly: the marked half is what the allocator clicks `Allocate…` on
  //    (it has no position yet), and the position half is why no allocated
  //    money vanishes from the surface when nobody has answered the capital
  //    question for it. No holding involvement (raw positions render in
  //    the Positions section).
  const strategyRows = useMemo(
    () =>
      toStrategyRows({
        strategies: ownCapitalStrategies,
        positions: strategies,
      }),
    [ownCapitalStrategies, strategies],
  );

  // ── The Allocate / Edit dialog host. Row identity is all it needs: `row.id`
  //    IS the strategy id, and NO portfolio id is sourced or threaded (rev-4 /
  //    D-03-B — the allocation route derives the caller's real book from the
  //    session and lazily provisions it, so `props.portfolio` being null is not
  //    a dead end and there is no remedy state to render).
  const [dialog, setDialog] = useState<{
    mode: "allocate" | "edit";
    strategyId: string;
    strategyName: string;
    currentAmount: number | null;
  } | null>(null);

  const handleAllocate = useCallback((row: StrategyRow) => {
    setDialog({
      mode: "allocate",
      strategyId: row.id,
      strategyName: row.strategy,
      currentAmount: null,
    });
  }, []);

  const handleEditAllocation = useCallback((row: StrategyRow) => {
    setDialog({
      mode: "edit",
      strategyId: row.id,
      strategyName: row.strategy,
      currentAmount: row.allocation,
    });
  }, []);

  const spotHoldings = useMemo(
    () => holdingsSummary.filter((h) => h.holding_type === "spot"),
    [holdingsSummary],
  );
  const derivativeHoldings = useMemo(
    () => holdingsSummary.filter((h) => h.holding_type === "derivative"),
    [holdingsSummary],
  );
  // Phase 170.4 (D-01): the Exposure card reads this SAME array, so it, Holdings
  // and Open Positions agree by construction.
  const keyLabels = useMemo(() => apiKeyLabelById(apiKeys), [apiKeys]);
  const exposureSnapshot = useMemo(
    () => exposureSnapshotFromHoldings(holdingsSummary),
    [holdingsSummary],
  );
  // 292-07 (EXPO-01): the Exposure-by-key rows, the combined card split by key.
  // The same `holdingsSummary` as the card (so the columns sum to it), plus the
  // reader's empty-read keys, which get a `$0` row. Departed keys have no row.
  const emptyReadKeyIds = props.emptyReadKeyIds;
  const keyRows = useMemo(
    () =>
      keyExposureRows({
        holdings: holdingsSummary,
        apiKeys,
        emptyReadKeyIds: emptyReadKeyIds ?? [],
      }),
    [holdingsSummary, apiKeys, emptyReadKeyIds],
  );

  // ── Map api_key.id → sync_status. A key PRESENT with a null status maps to
  //    'unknown', which the tables read as trusted (the legitimate no-status
  //    case). A key MISSING from the list (it dropped the key, e.g. an
  //    unsupported exchange) is a different state: Phase 167.1 review round 2
  //    WR-05 flags it as `source_key_missing` below, because the composer
  //    names those holdings with `UNKNOWN_KEY_STATUS_SET_NOUN` and this tab is
  //    where the reader looks for them.
  const keyStatusById = useMemo(() => {
    const m = new Map<string, string>();
    for (const k of apiKeys) {
      m.set(k.id, k.sync_status ?? "unknown");
    }
    return m;
  }, [apiKeys]);

  // ── Map api_key.id → disconnected_at (Phase 167.1.1 D-02). A sibling of
  //    `keyStatusById`, not folded into it: that map's value is a status
  //    string. A key MISSING from the list gets null here (via `?? null` at
  //    the row) and keeps its `source_key_missing` path, never read as
  //    connected-and-trusted by this field alone.
  const disconnectedAtByKeyId = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const k of apiKeys) {
      m.set(k.id, k.disconnected_at ?? null);
    }
    return m;
  }, [apiKeys]);

  // ── spot rows for the legacy holding-column table (Positions).
  //    source_key_sync_status drives the revoked-key chip. The departed keys'
  //    rows (292-06, EXPO-04) are built by the SAME mapper with `departed: true`,
  //    so the two sets can never differ in shape; they are passed to the table
  //    after the live rows and enter no total.
  const rowContext = useMemo(
    () => ({ keyStatusById, disconnectedAtByKeyId, keyLabels }),
    [keyStatusById, disconnectedAtByKeyId, keyLabels],
  );
  const spotHoldingRows = useMemo<HoldingRow[]>(
    () => spotHoldings.map((h) => toSpotHoldingRow(h, rowContext, false)),
    [spotHoldings, rowContext],
  );
  const departedSpotHoldings = useMemo(
    () => departedHoldings.filter((h) => h.holding_type === "spot"),
    [departedHoldings],
  );
  const departedDerivativeHoldings = useMemo(
    () => departedHoldings.filter((h) => h.holding_type === "derivative"),
    [departedHoldings],
  );
  const departedSpotRows = useMemo<HoldingRow[]>(
    () => departedSpotHoldings.map((h) => toSpotHoldingRow(h, rowContext, true)),
    [departedSpotHoldings, rowContext],
  );
  // The Holdings table's rows: live first, then the departed keys' rows.
  const holdingsTableRows = useMemo(
    () => [...spotHoldingRows, ...departedSpotRows],
    [spotHoldingRows, departedSpotRows],
  );

  const openPositionRows = useMemo<OpenPositionRow[]>(
    () => derivativeHoldings.map((h) => toOpenPositionRow(h, rowContext, false)),
    [derivativeHoldings, rowContext],
  );
  // 292-06: the departed keys' derivative rows, by the same mapper. They are
  // listed under the toggle and enter no footer total.
  const departedOpenPositionRows = useMemo<OpenPositionRow[]>(
    () => departedDerivativeHoldings.map((h) => toOpenPositionRow(h, rowContext, true)),
    [departedDerivativeHoldings, rowContext],
  );

  // SFH-R2-03: the UTC day the tab was opened, the absolute reference the
  // read-day note dates rows against. UTC so it matches `asof`, which the poll
  // stamps in UTC.
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  // 292-06 (OI-6): the departed keys' rows are dated too while the tables show
  // them, so every row on screen is dated. This extends the shipped "computed
  // over ALL rows" rule to the departed rows: the live rows are always counted,
  // whatever the toggle says, and the departed rows exactly when the toggle shows
  // them. The dating reference stays `holdingsSummary` (live rows), so a departed
  // key's last read is dated against the book's newest read and never moves it.
  const readDayNotes = useMemo(
    () =>
      openPositionReadDayNotes(
        showRevoked ? [...derivativeHoldings, ...departedDerivativeHoldings] : derivativeHoldings,
        holdingsSummary,
        apiKeys,
        today,
      ),
    [derivativeHoldings, departedDerivativeHoldings, showRevoked, holdingsSummary, apiKeys, today],
  );
  // D-05 (SC-5): the spot rows' read-day lines. Computed over ALL live spot
  // rows, not the rows after the show-revoked toggle, as the Open Positions
  // note is, plus the departed spot rows while the toggle shows them.
  const spotReadDayNotes = useMemo(
    () =>
      spotHoldingReadDayNotes(
        showRevoked ? [...spotHoldings, ...departedSpotHoldings] : spotHoldings,
        holdingsSummary,
        apiKeys,
        today,
      ),
    [spotHoldings, departedSpotHoldings, showRevoked, holdingsSummary, apiKeys, today],
  );

  // 167.2.1.1.1.1 D-07 (P3): how many spot rows have no usable stored price.
  // Counted over ALL spot rows, per row, not the rows left after the
  // show-revoked toggle, by the same rule as the read-day note above: hiding a
  // row inside the table must not hide the fact that AUM leaves it out.
  const priceGapCount = useMemo(
    () => spotHoldings.filter(holdingIsPriceGap).length,
    [spotHoldings],
  );
  const partialPositionReads = useMemo(
    () => props.partialPositionReads ?? [],
    [props.partialPositionReads],
  );
  const partialReadNotes = useMemo(
    () => partialPositionReadNotes(partialPositionReads, apiKeys, holdingsSummary),
    [partialPositionReads, apiKeys, holdingsSummary],
  );

  // 198 C5, SC-2: the Positions header prints the glance's Book equity, read day
  // and unreported-derivative caption through the same helpers. Computed over
  // EVERY row, so dust, filters and toggles cannot move them.
  const bookEquity = useMemo(() => bookEquityUsd(holdingsSummary), [holdingsSummary]);
  const readDay = useMemo(() => holdingsReadDay(holdingsSummary), [holdingsSummary]);
  const unreportedCaption = useMemo(
    () => unreportedDerivativeCaption(unreportedDerivativeCount(holdingsSummary)),
    [holdingsSummary],
  );

  // 198 D-04 (LEAN-06): one dust set over spot and derivative rows. The tables
  // receive EVERY row plus these ids to leave unrendered, never a filtered array,
  // because the derivatives footer sums over `rows` in one pass. A spot row is
  // priced unless it is a price gap; a derivative row needs a finite positive
  // mark. A row on a key that needs attention, or one missing from the key list,
  // is never dust. Spot rows test their value, derivative rows the notional they
  // print.
  const dustIds = useMemo(() => {
    const trusted = (r: {
      source_key_sync_status: string;
      source_key_disconnected_at: string | null;
      source_key_missing?: boolean;
    }) =>
      !keyNeedsAttention({
        sync_status: r.source_key_sync_status,
        disconnected_at: r.source_key_disconnected_at,
      }) && r.source_key_missing !== true;
    const ids = new Set<string>();
    for (const r of spotHoldingRows) {
      if (
        isDust(
          {
            valueUsd: r.value_usd,
            priced: !holdingIsPriceGap(r),
            trustedKey: trusted(r),
          },
          bookEquity,
        )
      ) {
        ids.add(r.id);
      }
    }
    for (const r of openPositionRows) {
      const mark = r.mark_price;
      if (
        isDust(
          {
            valueUsd: r.notional_usd,
            priced: typeof mark === "number" && Number.isFinite(mark) && mark > 0,
            trustedKey: trusted(r),
          },
          bookEquity,
        )
      ) {
        ids.add(r.id);
      }
    }
    return ids;
  }, [spotHoldingRows, openPositionRows, bookEquity]);
  const [showSmall, setShowSmall] = useState(false);
  const [dustAnnounced, setDustAnnounced] = useState<string | null>(null);
  const toggleSmall = useCallback(() => {
    const next = !showSmall;
    setShowSmall(next);
    setDustAnnounced(dustAnnouncement(dustIds.size, next));
  }, [showSmall, dustIds.size]);

  const allocatorPreferences = props.mandate
    ? { max_weight: props.mandate.max_weight }
    : null;

  // Phase 198 plan 12 (C9, OQ-7 assumed, D-02): a flagged position is marked in
  // its own row and opens the shipped outcome form inline, so each position is
  // listed once. A flag is per scope ref and rows are per key, so one flag marks
  // every key's row of its ref. `renderedIds` is what the tables actually draw:
  // dust while it is hidden and, while the toggle is off (292-06), rows on a key
  // that needs attention and a departed key's rows are not, in either table. A
  // flag whose rows are all absent comes
  // back in `unmatched` and renders through the list, so it is never dropped
  // (D-04 stays literal: dust is not exempted, the flag is carried instead).
  const { flagByRowId, unmatchedFlags } = useMemo(() => {
    // The rows the tables draw under the toggle (D-16): with it on, the live rows
    // and the departed keys' rows; with it off, the rows `rowIsHiddenByToggle`
    // leaves. Both tables read that one predicate, so this list follows them.
    const shownByToggle = <
      R extends {
        id: string;
        source_key_sync_status: string;
        source_key_disconnected_at: string | null;
        departed?: boolean;
      },
    >(
      rows: readonly R[],
    ) =>
      showRevoked
        ? rows
        : rows.filter(
            (r) =>
              !rowIsHiddenByToggle({
                sync_status: r.source_key_sync_status,
                disconnected_at: r.source_key_disconnected_at,
                departed: r.departed,
              }),
          );
    const renderedIds = [
      ...shownByToggle([...spotHoldingRows, ...departedSpotRows]),
      ...shownByToggle([...openPositionRows, ...departedOpenPositionRows]),
    ]
      .map((r) => r.id)
      .filter((id) => showSmall || !dustIds.has(id));
    const mapped = mapFlagsToRows(flaggedHoldings, renderedIds);
    return { flagByRowId: mapped.flagByRowId, unmatchedFlags: mapped.unmatched };
  }, [
    flaggedHoldings,
    spotHoldingRows,
    departedSpotRows,
    openPositionRows,
    departedOpenPositionRows,
    dustIds,
    showSmall,
    showRevoked,
  ]);

  // One outcome form is open at a time across both tables. The decision and
  // error maps are owned here, as the list owns them, so a decision made from one
  // key's row is reused by the other key's row and survives a collapse.
  const [openOutcomeRowId, setOpenOutcomeRowId] = useState<string | null>(null);
  const [localDecisionsByRef, setLocalDecisionsByRef] = useState<
    Record<string, { id: string } | null>
  >({});
  const [errorByRef, setErrorByRef] = useState<Record<string, string | null>>({});
  const onToggleOutcome = useCallback((rowId: string) => {
    setOpenOutcomeRowId((prev) => (prev === rowId ? null : rowId));
  }, []);
  const flaggedRows: FlaggedRows = {
    flaggedRowIds: new Set(flagByRowId.keys()),
    openRowId: openOutcomeRowId,
    onToggle: onToggleOutcome,
    renderOutcome: (rowId) => {
      const flag = flagByRowId.get(rowId);
      if (!flag) return null;
      // T-198-21: the form is handed the FLAG, never the row id, and builds the
      // key-free holding ref from it, so the write never carries `#api_key_id`.
      return (
        <BannerSubRowContent
          key={rowId}
          h={flag}
          matchDecisionsByHoldingRef={matchDecisionsByHoldingRef}
          // Existing outcomes are not pre-loaded here (matches ScenarioStub);
          // the banner's server-side eligibility check gates double-recording.
          existingOutcomesByHoldingRef={{}}
          maxWeight={allocatorPreferences?.max_weight ?? null}
          localDecisionsByRef={localDecisionsByRef}
          setLocalDecisionsByRef={setLocalDecisionsByRef}
          errorByRef={errorByRef}
          setErrorByRef={setErrorByRef}
        />
      );
    },
  };

  // Phase 170.2 (SC-1, UI-SPEC H-1, H-2): a bare `grid` has an implicit `auto`
  // track, which sizes to the widest table's MIN-CONTENT, so every ResponsiveTable
  // scroller below grows with its table and #main-content scrolls sideways
  // instead. `grid-cols-1` is `minmax(0, 1fr)`: the track can shrink, and each
  // table scrolls inside its own region. The root AND the three nested section
  // grids need it (RESEARCH measured that the root alone leaves the nested ones
  // blowing out). No overflow-x-hidden and no px max-w: they would hide the
  // table instead of containing it (UI-SPEC scroller rule 4).
  return (
    <div data-tab-panel="holdings" className="grid grid-cols-1 gap-8">
      {/* Section 1 — Exposure (PI-01/02/03, EXPO-01). Leads the tab (292-07, S6
          order): the card, then Exposure by key, then both charts, one column. */}
      <ExposureSection
        snapshot={exposureSnapshot}
        keyRows={keyRows}
        netSeries={props.exposure.netSeries}
        allocationSeries={props.exposure.allocationSeries}
      />
      {/* Section 2 — Positions (D-02, moved up from last and renamed from
          the old last-section heading): the allocator's raw synced positions,
          always shown, the only place a position is listed. */}
      <section
        id="positions"
        aria-labelledby="holdings-positions-heading"
        className="grid grid-cols-1 gap-4"
      >
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h3
            id="holdings-positions-heading"
            className="text-sm font-semibold uppercase tracking-wider text-text-primary"
          >
            Positions
          </h3>
          <span
            data-testid="positions-book-equity"
            className="text-micro font-mono text-text-muted"
          >
            Allocation equity {formatUsd(bookEquity)}
            {readDay !== null ? ` · read ${formatCloseDay(readDay)}` : ""}
          </span>
        </div>
        {/* Phase 235 HOLD-04: the dashboard's marker read failed, so the rows below
            (and the Allocation equity header above) may include an account's
            positions from an earlier day. The rows are kept; this sentence is what
            stops them being shown silently. The section's gap-4 grid spaces it. */}
        {props.holdingsUnpricedCheckFailed === true && holdingsSummary.length > 0 && (
          <p
            role="status"
            data-testid="positions-holdings-unpriced-check-note"
            className="text-sm text-text-secondary [overflow-wrap:anywhere]"
          >
            <DegradeLine
              id="allocation.holdings-unpriced-check-failed"
              segments={degradeSegments("allocation.holdings-unpriced-check-failed", undefined)}
            />
          </p>
        )}
        {unreportedCaption !== null ? (
          <p
            data-testid="positions-unreported-caption"
            className="text-caption text-text-muted"
          >
            {unreportedCaption}
          </p>
        ) : null}
        {unmatchedFlags.length > 0 ? (
          <ScenarioFlaggedHoldingsList
            flaggedHoldings={unmatchedFlags}
            matchDecisionsByHoldingRef={matchDecisionsByHoldingRef}
            // Matches the Scenario-tab wiring (ScenarioStub): existing outcomes
            // are not pre-loaded here; the banner's server-side eligibility
            // check gates double-recording.
            existingOutcomesByHoldingRef={{}}
            allocatorPreferences={allocatorPreferences}
          />
        ) : null}
        <div id="positions-spot">
          <HoldingsTable
            holdings={holdingsTableRows}
            // Phase 170.4 D-02: the Open Positions table's own row count, so a
            // derivatives-only book reads "No spot holdings" and not "empty".
            // The FULL count: counts include dust (198 D-04).
            openPositionCount={openPositionRows.length}
            hiddenRowIds={showSmall ? undefined : dustIds}
            flagged={flaggedRows}
            showRevoked={showRevoked}
            onShowRevokedChange={setShowRevoked}
          />
        </div>
        {spotReadDayNotes.map((note) => (
          <p
            key={note}
            data-testid="holdings-read-day-note"
            className="text-xs text-text-muted [overflow-wrap:anywhere]"
          >
            {note}
          </p>
        ))}
        {priceGapCount > 0 ? (
          <p
            data-testid="holdings-price-gap-note"
            className="text-xs text-text-muted [overflow-wrap:anywhere]"
          >
            {priceGapHoldingsNote(priceGapCount)}
          </p>
        ) : null}
        <div id="positions-derivatives">
          <OpenPositionsTable
            rows={openPositionRows}
            departedRows={departedOpenPositionRows}
            showRevoked={showRevoked}
            onShowRevokedChange={setShowRevoked}
            hiddenRowIds={showSmall ? undefined : dustIds}
            flagged={flaggedRows}
          />
        </div>
        {partialReadNotes.map((note) => (
          <p
            key={note}
            data-testid="open-positions-partial-read-note"
            className="text-xs text-text-muted"
          >
            {note}
          </p>
        ))}
        {readDayNotes.map((note) => (
          <p
            key={note}
            data-testid="open-positions-read-day-note"
            className="text-xs text-text-muted"
          >
            {note}
          </p>
        ))}
        {dustIds.size > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showSmall}
              aria-controls="positions-spot positions-derivatives"
              onClick={toggleSmall}
            >
              {dustControlLabel(dustIds.size, showSmall)}
            </Button>
            <p className="text-caption text-text-muted">{DUST_RULE_CAPTION}</p>
            <LiveRegion message={dustAnnounced} />
          </div>
        ) : null}
      </section>

      {/* Section 3 — Recorded allocations (292-07, G11, FQ-13): one row per onboarded
          portfolio strategy, below Positions. The table renders its own header, and the
          AllocateDialog host stays with it. */}
      <HoldingsTable
        strategyRows={strategyRows}
        hasAnyStrategies={props.hasAnyStrategies ?? false}
        hasConnectedKeys={props.hasConnectedKeys ?? false}
        strategiesReadFailed={props.strategiesReadFailed ?? false}
        onAllocate={handleAllocate}
        onEditAllocation={handleEditAllocation}
      />
      {/* Keyed on the row + mode so reopening the dialog for a different row
          (or flipping allocate↔edit) remounts it with a fresh prefill rather
          than showing the previous row's amount. */}
      {dialog && (
        <AllocateDialog
          key={`${dialog.mode}:${dialog.strategyId}`}
          open
          onClose={() => setDialog(null)}
          mode={dialog.mode}
          strategyId={dialog.strategyId}
          strategyName={dialog.strategyName}
          currentAmount={dialog.currentAmount}
        />
      )}

      {/* Section 4 — Outcomes (D-02), moved from its retired tab. The content is
          the unchanged OutcomesWidget with its own empty state; a legacy
          `?tab=outcomes` link scrolls here (`#outcomes`, 198-04's alias). */}
      <section
        id="outcomes"
        aria-labelledby="holdings-outcomes-heading"
        className="grid grid-cols-1 gap-4"
      >
        <h3
          id="holdings-outcomes-heading"
          className="text-sm font-semibold uppercase tracking-wider text-text-primary"
        >
          Outcomes
        </h3>
        <OutcomesTabPanel {...props} />
      </section>

      {/* Section 5 — Watchlist & Optimizer (PI-05). Mounts directly BELOW the
          exposure trio per the 100-UI-SPEC composition. Additive: fed by the
          distinct `favorites` / `optimizer` props; each panel renders honest-empty
          when its data is empty (zero fabricated rows). The two panels reflow on
          THIS section's own width (stacked <1024px) via a @container host on a
          SEPARATE ancestor from the @5xl:grid-cols-2 variant — the CompareTable
          idiom (DESIGN.md 2026-06-29). The parent grid's gap-8 gives the 32px
          section gap the UI-SPEC pins. */}
      <section aria-label="Watchlist & Optimizer" className="grid grid-cols-1 gap-4">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-text-primary">
          Watchlist &amp; Optimizer
        </h3>
        <div className="@container">
          <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-2">
            <WatchlistPanel favorites={favorites} suggestedIds={suggestedIds} />
            {/* Phase 170.4 D-06, D-07: the server-side eligible-key flag, the
                one answer to "does this allocator have a key to connect?". A
                key with no portfolio is not told to connect a key here. A
                missing flag reads as no eligible key. */}
            <OptimizerPanel
              prefetch={optimizer}
              hasConnectedKeys={props.hasConnectedKeys ?? false}
            />
          </div>
        </div>
      </section>

      {/* Section 6 — Notes (PI-04), full-width. DashboardNoteCard owns its own
          "Notes" heading + autosave; the <section> is an aria landmark only (no
          duplicate section heading). */}
      <section aria-label="Notes">
        <DashboardNoteCard
          initialContent={note.initialContent}
          initialLastSavedAt={note.initialLastSavedAt}
        />
      </section>
    </div>
  );
}
