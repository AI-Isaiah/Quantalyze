/**
 * Portfolio exposure read layer — PI-02 / PI-03 (Phase 98, v1.10), and the
 * data-contract types of PI-01.
 *
 * A server-only, owner-scoped, secretless read over `allocator_holdings` that
 * gives Phase 99's two over-time widgets their data WITHOUT any UI or ingestion
 * (both explicitly deferred): Net Exposure Over Time (PI-02) and Allocation Over
 * Time (PI-03). This module is the contract Phase 99 renders against — the
 * decisions below are LOCKED by the 98-03 planner; read them before consuming.
 *
 * Phase 170.4 (D-01, D-03) — the CURRENT snapshot (PI-01, Exposure by Asset
 *   Class) is no longer read here. The retired allocator-wide snapshot read took
 *   the allocator's single latest `asof` and applied only the native-unpriced
 *   rule, so it could show positions the Holdings and Open Positions tables had
 *   dropped (PROD, 2026-10-03). The card is now `exposureSnapshotFromHoldings`
 *   (allocations/lib/exposure-snapshot.ts) over the dashboard payload's per-key
 *   holdings, the same array both tables split, so the three agree by
 *   construction and a failed per-key read throws to allocations/error.tsx
 *   instead of rendering an empty card. This module keeps the `ExposureSnapshot`
 *   / `ExposureSlice` types that builder returns. The 730-day window below
 *   applies to the two series only; the over-time charts are history and are
 *   unchanged (D-03).
 *
 * D-P1 — Exposure taxonomy. `holding_type` (`spot` | `derivative`) is the
 *   PRIMARY class dimension and the only complete, honest, non-degenerate
 *   per-position class that EXISTS in this table. `allocator_holdings.venue` is
 *   always a crypto exchange (custody location, not an asset class), so the
 *   #597 crypto/traditional classifier is degenerate here; `symbol` is too
 *   granular to be a class and any symbol->bucket map would be invented
 *   taxonomy. The snapshot therefore carries slices at the raw groupable
 *   (api_key_id, holding_type, venue, symbol, side) grain (the key since 170.4,
 *   D-08: one key is one strategy) with `holding_type` designated primary; the DISPLAY LABEL (e.g. "Spot vs Derivatives") is Phase 99's call.
 *   venue/symbol travel along for secondary grouping / drill-down.
 *
 * D-P2 — Net exposure is SIGNED. `value_usd` is stored UNSIGNED (magnitude);
 *   direction lives in `side`. `signedValueUsd = side === "short" ? -value_usd
 *   : value_usd`; `netUsd = sum(signed)`, `grossUsd = sum(value_usd)`. A hedged
 *   book (long 300 + short 100) reads net 200 / gross 400 — summing unsigned
 *   notional and calling it "net" would misstate it. Both are returned.
 *
 * D-P3 — Allocation-over-time weights are per-VENUE. `allocator_holdings` has
 *   NO strategy linkage (its only FK points at the api-keys table), so
 *   "per-strategy weight"
 *   does not exist; CONTEXT's "per-strategy (or per-venue)" resolves to venue.
 *   `weight = venueGrossUsd / asofTotalGrossUsd` per `asof` (GROSS denominators
 *   — signed values can divide by ~0 on a hedged book). An `asof` whose total
 *   gross is 0 cannot form honest weights: it is SKIPPED (emits no point) and
 *   MARKED as a gap rather than producing NaN weights. The marking is
 *   coverage-based (F-2), so a skipped asof at the series BOUNDARY (first/last)
 *   is marked too — not only interior skips.
 *
 * D-P7 / honest-empty. The current snapshot builder returns `null` for a book
 *   with zero holdings (so "no data" is distinguishable from "zero exposure");
 *   the two series return `{ points: [], gaps: [] }`. Never a
 *   zero-filled point, never a synthetic `asof`.
 *
 * No-zero-fill / marked gaps. `asof` is a plain DATE (one row per
 *   allocator/key/venue/symbol/day since Phase 170.4 plan 09). A calendar day missing strictly between the
 *   first and last observed `asof` is a `{ start, end, kind: "gap", days }`
 *   span (days inclusive both ends), mirroring the factsheet `missingSegments`
 *   convention (src/lib/factsheet/types.ts:472-478). Points are emitted ONLY
 *   for asof days that exist; gaps are marked, never synthesized.
 *
 * Trust boundary (T-98-07 / T-98-08). Reads run under the USER Supabase client
 *   (owner RLS: `allocator_holdings_owner_select` — `allocator_id =
 *   auth.uid()`) with an explicit `.eq("allocator_id", userId)` gate as
 *   defence-in-depth. The admin client is NEVER imported (it would bypass RLS).
 *   The holdings projection is an eight-column allow-list (the original six
 *   plus `api_key_id` and `updated_at`, Phase 170.4 D-11), and the owner's key
 *   identity is read from `api_keys` under `.eq("user_id", userId)` with the
 *   per-key reader's identity columns (`KEY_IDENTITY_COLUMNS`). The exchange
 *   raw-payload column and the key-material columns are never selected.
 *
 * D-11 (Phase 170.4, with D-10 and D-03). Since plan 09's index keeps ONE ROW
 *   PER KEY per allocator/venue/symbol/day, two keys that read ONE exchange
 *   account (the D-09 identity) both hold a same-day row, and summing every row
 *   would count that account twice. The series therefore count an account once
 *   per (day, holding_type) by plan 11's `oneKeyPerAccountDay` (the key with
 *   the latest `updated_at` instant wins, ties to the smallest lowercase key
 *   id), applied PER `asof` day: each day's rows are that account's newest day.
 *   Applied once over the window it would keep only each account's newest day.
 *   Keys on DIFFERENT accounts still all count (D-08). Since 292-11 (EXPO-04) a
 *   DEPARTED key's rows (`is_active` false, `sync_status` "revoked", or
 *   `disconnected_at` set) leave both series on every day first, through
 *   `supersedeHoldings`, the card's own helper; a sign-in-failing key is still
 *   live and stays. History is otherwise
 *   unchanged (D-03): every day that had a point still has one. A failed or
 *   capped identity read, or an unparseable `updated_at`, rejects the series.
 *
 * DEBT-01 (Phase 268). Allocation-over-time WITHHOLDS every day on which a
 *   counted OKX spot cash row is dated on or before
 *   `OKX_CASH_DOUBLE_COUNT_LAST_DAY` (its pre-#1141 value counted open profit
 *   twice and cannot be corrected from the stored payload). The days come back
 *   as `kind: "withheld_okx_cash_open_profit"` gaps. `getNetExposureSeries` is
 *   unchanged (cash adds nothing there, ROUTE-08).
 *
 * Edge case (98-03 plan-checker W4). The series fetch caps rows at 730 days via
 *   `.gte("asof", today - 730d)`, mirroring the reconstruction BACKFILL_CAP_DAYS
 *   (queries.ts:2540-2542). An allocator whose holdings are all >730 days old
 *   therefore reads as honest-empty series. It applies to the two series only
 *   (Phase 170.4, D-03); the current snapshot has no date window.
 */

import { createClient } from "@/lib/supabase/server";
import { supersedeHoldings } from "@/lib/holdings-supersession";
import { isCashHolding } from "@/lib/closed-sets";
import { OKX_CASH_DOUBLE_COUNT_LAST_DAY } from "@/lib/okx-cash-cutoff";
import {
  HOLDINGS_ROW_CAP,
  KEY_IDENTITY_COLUMNS,
  keyAccountOf,
  type KeyIdentityRow,
} from "@/lib/latest-holdings-per-key";

/**
 * The series key read: the shared identity columns plus the three liveness
 * columns `supersedeHoldings` needs to tell a departed key from a live one. LOCAL
 * on purpose: `KEY_IDENTITY_COLUMNS` is shared with the per-key reader, which pins
 * it, so it is not widened here. None of these columns is secret material.
 */
const SERIES_KEY_COLUMNS = `${KEY_IDENTITY_COLUMNS}, is_active, sync_status, disconnected_at`;

type SeriesKeyRow = KeyIdentityRow & {
  is_active: boolean;
  sync_status: string | null;
  disconnected_at: string | null;
};

const BACKFILL_CAP_DAYS = 730;
const MS_PER_DAY = 86_400_000;

export type HoldingClass = "spot" | "derivative";

export interface ExposureSlice {
  /**
   * The key that holds the position (Phase 170.4, D-08: one key is one strategy).
   * A slice never merges two keys' rows, so two live keys on one venue holding
   * one symbol are two slices. Null only for a row that carries no key.
   */
  apiKeyId: string | null;
  holdingType: HoldingClass;
  venue: string;
  symbol: string;
  side: "long" | "short" | "flat";
  /** Unsigned, as stored. */
  valueUsd: number;
  /** D-P2: short => -valueUsd. */
  signedValueUsd: number;
}

/**
 * The current "what I hold now" card. Phase 170.4 (D-01): it is built from the
 * dashboard payload's per-key holdings by `exposureSnapshotFromHoldings`
 * (allocations/lib/exposure-snapshot.ts), the same array the Holdings and Open
 * Positions tables split, so the three surfaces agree by construction.
 */
export interface ExposureSnapshot {
  /** The newest day any slice was read on; null when no row carries a read day. */
  asof: string | null;
  /**
   * The oldest day any slice was read on. Differs from `asof` when the keys were
   * read on different days; null when no row carries a read day.
   */
  oldestAsof: string | null;
  slices: ExposureSlice[];
  /** Excludes cash rows (ROUTE-08): `isCashHolding` rows are never slices. */
  totalGrossUsd: number;
  /** Excludes cash rows (ROUTE-08). */
  totalNetUsd: number;
  /**
   * The summed value of the cash rows read (ROUTE-08), null when no cash row was
   * read, so a missing cash read is never printed as a zero. Excluded from
   * `slices` and from both totals.
   */
  cashUsd: number | null;
}

// The cutoff lives in its own client-safe module (see okx-cash-cutoff.ts) so the
// widget can print it without a runtime import of this server-only file.
export { OKX_CASH_DOUBLE_COUNT_LAST_DAY };

/**
 * The closed set of gap kinds a series span can carry. `"gap"` is a calendar day
 * with no usable data; `"withheld_okx_cash_open_profit"` is a day that DOES hold
 * data which is not trusted (a pre-fix OKX cash row, see
 * `OKX_CASH_DOUBLE_COUNT_LAST_DAY`). A closed tuple, so a typo cannot type-check.
 */
export const ASOF_GAP_KINDS = ["gap", "withheld_okx_cash_open_profit"] as const;
export type AsofGapKind = (typeof ASOF_GAP_KINDS)[number];

export interface AsofGap {
  start: string;
  end: string;
  kind: AsofGapKind;
  days: number;
}

export interface NetExposurePoint {
  asof: string;
  netUsd: number;
  grossUsd: number;
}

export interface AllocationPoint {
  asof: string;
  /** Weights sum to 1 per point (gross denominators). */
  venues: { venue: string; valueUsd: number; weight: number }[];
}

/** One row of the allow-listed projection. */
interface HoldingRow {
  asof: string;
  venue: string;
  symbol: string;
  holding_type: string;
  side: string;
  value_usd: number;
  /** The key that wrote the row; the D-11 account rule groups by its account. */
  api_key_id: string;
  /** Postgres `timestamptz` text; the D-10 rule compares it as an instant. */
  updated_at: string;
}

/** D-P2: negate short notional; long/flat pass through unsigned. */
function signed(side: string, valueUsd: number): number {
  return side === "short" ? -valueUsd : valueUsd;
}

/** Parse a plain "YYYY-MM-DD" DATE to a UTC epoch-ms at midnight (no TZ drift). */
function utcMs(asof: string): number {
  const [y, m, d] = asof.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Format a UTC epoch-ms back to a plain "YYYY-MM-DD" DATE. */
function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Pure gap detector over the DISTINCT, ascending-sorted `asof` days. Emits one
 * `{ start, end, kind: "gap", days }` span per interior calendar hole (days
 * inclusive both ends), mirroring the factsheet missingSegments shape. UTC
 * arithmetic keeps day boundaries stable regardless of the host timezone.
 * Fewer than two days (or all-consecutive days) yields `[]`.
 */
export function computeAsofGaps(sortedAsofDays: string[]): AsofGap[] {
  const gaps: AsofGap[] = [];
  for (let i = 1; i < sortedAsofDays.length; i++) {
    const prevMs = utcMs(sortedAsofDays[i - 1]);
    const curMs = utcMs(sortedAsofDays[i]);
    const missing = Math.round((curMs - prevMs) / MS_PER_DAY) - 1;
    if (missing > 0) {
      gaps.push({
        start: toIsoDate(prevMs + MS_PER_DAY),
        end: toIsoDate(curMs - MS_PER_DAY),
        kind: "gap",
        days: missing,
      });
    }
  }
  return gaps;
}

/**
 * COVERAGE gap detector over the observed domain `[domainStart, domainEnd]`
 * (inclusive): every calendar day in that span NOT present in `covered` becomes
 * part of a `{ start, end, kind: "gap", days }` span (days inclusive both ends).
 *
 * F-2 (v1.10): unlike `computeAsofGaps` (which only sees calendar holes BETWEEN
 * the anchors it is handed and therefore cannot mark a boundary skip), this
 * marks skipped days at the BOUNDARY too. `getAllocationSeries` uses it so a
 * zero-gross asof that is skipped (D-P3) is ALWAYS marked as a gap — interior
 * AND leading/trailing — honouring the "skipped -> falls into a marked gap"
 * contract at the series edges, where the prior `computeAsofGaps(points)` let a
 * boundary skip vanish silently.
 */
export function computeCoverageGaps(
  domainStart: string,
  domainEnd: string,
  covered: Set<string>,
): AsofGap[] {
  const gaps: AsofGap[] = [];
  const endMs = utcMs(domainEnd);
  let runStart: number | null = null;
  let runEnd = 0;
  for (let ms = utcMs(domainStart); ms <= endMs; ms += MS_PER_DAY) {
    if (covered.has(toIsoDate(ms))) {
      if (runStart !== null) {
        gaps.push({
          start: toIsoDate(runStart),
          end: toIsoDate(runEnd),
          kind: "gap",
          days: Math.round((runEnd - runStart) / MS_PER_DAY) + 1,
        });
        runStart = null;
      }
    } else {
      if (runStart === null) runStart = ms;
      runEnd = ms;
    }
  }
  if (runStart !== null) {
    gaps.push({
      start: toIsoDate(runStart),
      end: toIsoDate(runEnd),
      kind: "gap",
      days: Math.round((runEnd - runStart) / MS_PER_DAY) + 1,
    });
  }
  return gaps;
}

/** PostgREST caps every response at `max_rows` (supabase/config.toml:18 = 1000;
 *  hosted default also 1000). Page under that cap and loop until a short page so
 *  a >1000-row window is never silently truncated. */
const HOLDINGS_PAGE_SIZE = 1000;

/**
 * The owner-scoped WINDOWED fetch used by the two TIME-SERIES reads
 * (`getNetExposureSeries` / `getAllocationSeries`, which need EVERY row in the
 * 730-day window): USER client + owner RLS, explicit allocator gate, eight-column
 * secretless projection, 730-day cap. Throws on a PostgREST error (fail loud —
 * an empty result and a query error are distinct states; never collapse an
 * error into `[]`).
 *
 * D-11: returns only the COUNTED rows. Each `asof` day's rows pass through
 * `supersedeHoldings` once (292-11, EXPO-04): a departed key's rows (`is_active`
 * false, `sync_status` "revoked", or `disconnected_at` set) leave first, through
 * the same helper as the dashboard card, so no rule differs between the card and
 * the charts. Then `oneKeyPerAccountDay` runs on the live rows, so an exchange
 * account read by two keys counts once per (day, holding_type); keys on
 * different accounts all count (D-08). A sign-in-failing key is still live.
 * The grouping happens AFTER every page is collected (a day can span two
 * pages) and per day, never over the window, so no day of history is dropped
 * (D-03). The owner's key identity is read first on the same user client; an
 * identity read that failed or reached `HOLDINGS_ROW_CAP` could not be trusted
 * to group keys, so it throws rather than yield a series.
 *
 * F-1 (v1.10): the prior single unbounded `.order("asof", ascending)` query was
 * silently capped by PostgREST at `max_rows` (1000) — HTTP 200, `error: null`,
 * PARTIAL body — and because the order was ASCENDING the dropped rows were the
 * MOST RECENT, so the series ended early with no gap marker. Paginate with
 * `.range()` until a short page so no row is dropped. The order is a TOTAL order
 * (`asof`, then the `id` PK tiebreak) so `.range()` pages never skip or
 * duplicate rows across a page boundary when many rows share an `asof`.
 */
async function fetchHoldings(userId: string): Promise<HoldingRow[]> {
  const supabase = await createClient();

  const keysRes = await supabase
    .from("api_keys")
    .select(SERIES_KEY_COLUMNS)
    .eq("user_id", userId)
    .limit(HOLDINGS_ROW_CAP);
  if (keysRes.error) throw keysRes.error;
  const keys = (keysRes.data ?? []) as unknown as SeriesKeyRow[];
  if (keys.length >= HOLDINGS_ROW_CAP) {
    throw new Error(
      `portfolio-exposure: api_keys identity read reached the row cap (${HOLDINGS_ROW_CAP}); refusing a series built on a possibly truncated key set`,
    );
  }
  const accountOf = keyAccountOf(keys);

  const capIso = toIsoDate(Date.now() - BACKFILL_CAP_DAYS * MS_PER_DAY);
  const all: HoldingRow[] = [];
  for (let from = 0; ; from += HOLDINGS_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("allocator_holdings")
      .select(
        "asof, venue, symbol, holding_type, side, value_usd, api_key_id, updated_at",
      )
      .eq("allocator_id", userId)
      .gte("asof", capIso)
      .order("asof", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + HOLDINGS_PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as HoldingRow[];
    all.push(...page);
    if (page.length < HOLDINGS_PAGE_SIZE) break;
  }

  const byDay = new Map<string, HoldingRow[]>();
  for (const r of all) {
    const day = byDay.get(r.asof);
    if (day === undefined) byDay.set(r.asof, [r]);
    else day.push(r);
  }
  const counted: HoldingRow[] = [];
  for (const asof of Array.from(byDay.keys()).sort()) {
    // Departed keys leave first, then one key per account (the card's own
    // helper, 292-04), per asof day and never over the window (D-03, D-11).
    counted.push(...supersedeHoldings(byDay.get(asof)!, keys, accountOf).counted);
  }
  return counted;
}

/** Distinct asof days in ascending order. */
function distinctSortedAsofs(rows: HoldingRow[]): string[] {
  return Array.from(new Set(rows.map((r) => r.asof))).sort();
}

/**
 * DEBT-01: an OKX spot cash row read on or before `OKX_CASH_DOUBLE_COUNT_LAST_DAY`.
 * Reuses `isCashHolding` (the one cash predicate, spot-only, never a second
 * symbol list), so an OKX derivative-typed USDT row is not withheld. A plain
 * `YYYY-MM-DD` string compare is date-correct.
 */
function isPreFixOkxCash(r: HoldingRow): boolean {
  return (
    r.venue.toLowerCase() === "okx" &&
    isCashHolding(r) &&
    r.asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY
  );
}

/** Runs of consecutive calendar days in an ascending list of distinct days. */
function withheldSpans(sortedDays: string[]): AsofGap[] {
  const spans: AsofGap[] = [];
  let runStart: string | null = null;
  let prev = "";
  for (const day of sortedDays) {
    if (
      runStart !== null &&
      utcMs(day) - utcMs(prev) !== MS_PER_DAY
    ) {
      spans.push(closeWithheld(runStart, prev));
      runStart = null;
    }
    if (runStart === null) runStart = day;
    prev = day;
  }
  if (runStart !== null) spans.push(closeWithheld(runStart, prev));
  return spans;
}

function closeWithheld(start: string, end: string): AsofGap {
  return {
    start,
    end,
    kind: "withheld_okx_cash_open_profit",
    days: Math.round((utcMs(end) - utcMs(start)) / MS_PER_DAY) + 1,
  };
}

/**
 * PI-02 — signed net (+ gross) exposure per existing `asof` day, with interior
 * calendar holes MARKED as gaps. Never zero-fills a missing day.
 *
 * ROUTE-08: cash rows (`isCashHolding`) add nothing to net or gross, so this
 * series agrees with the Exposure strip. A day read with only cash rows is
 * still a point, at zero, so no read day vanishes.
 */
export async function getNetExposureSeries(
  userId: string,
): Promise<{ points: NetExposurePoint[]; gaps: AsofGap[] }> {
  const rows = await fetchHoldings(userId);
  if (rows.length === 0) return { points: [], gaps: [] };

  const byAsof = new Map<string, { netUsd: number; grossUsd: number }>();
  for (const r of rows) {
    const acc = byAsof.get(r.asof) ?? { netUsd: 0, grossUsd: 0 };
    // ROUTE-08: cash is not exposure. The row still creates its day's entry
    // above, so a day read with only cash stays in the series as a zero point.
    if (!isCashHolding(r)) {
      acc.netUsd += signed(r.side, r.value_usd);
      acc.grossUsd += r.value_usd;
    }
    byAsof.set(r.asof, acc);
  }

  const asofs = distinctSortedAsofs(rows);
  const points: NetExposurePoint[] = asofs.map((asof) => {
    const acc = byAsof.get(asof)!;
    return { asof, netUsd: acc.netUsd, grossUsd: acc.grossUsd };
  });
  return { points, gaps: computeAsofGaps(asofs) };
}

/**
 * PI-03 — per-venue allocation weights per `asof` (gross denominators). An asof
 * whose total gross is 0 cannot form honest weights: it is SKIPPED (emits no
 * point, D-P3) and MARKED as a gap.
 *
 * F-2 (v1.10): gaps are computed with `computeCoverageGaps` over the observed
 * domain `[firstObserved, lastObserved]` minus the point-producing asofs —
 * NOT `computeAsofGaps(points)`. The prior point-only detector could only mark
 * INTERIOR holes, so a zero-gross asof at the series BOUNDARY (first/last)
 * vanished with no marker — contradicting the "skipped -> marked gap" contract
 * and silently dropping a day that `getNetExposureSeries` represents (as a
 * `{ net: 0, gross: 0 }` point). CHOSEN option: mark every skipped zero-gross
 * asof (interior AND boundary) as a gap, so the contract holds at the edges and
 * neither series silently drops the day. (Weights genuinely cannot exist for a
 * zero-gross day; a gap — not a fabricated 0-weight point — is the honest
 * representation on the allocation axis.)
 *
 * Cash stays in the venue weights (198 decision, ROUTE-08): this chart shows
 * where capital sits, not exposure, so a stablecoin balance is still capital on
 * its venue. `getNetExposureSeries` is the one that excludes cash.
 *
 * DEBT-01 (268, founder ruling 2026-12-07): the one exception to "cash stays in
 * the weights" is an OKX spot cash row dated on or before
 * `OKX_CASH_DOUBLE_COUNT_LAST_DAY`, whose stored value counted open profit twice.
 * That whole day is withheld: no point, and the day is returned as a
 * `withheld_okx_cash_open_profit` gap (never a plain gap, never a weight). A book
 * whose every day is withheld returns `{ points: [], gaps: [withheld spans] }`,
 * not the honest-empty `{ points: [], gaps: [] }`. `getNetExposureSeries` is
 * deliberately unchanged: it adds nothing for cash (ROUTE-08), so the doubled
 * balance never reaches it. No stored row is written or corrected.
 */
export async function getAllocationSeries(
  userId: string,
): Promise<{ points: AllocationPoint[]; gaps: AsofGap[] }> {
  const rows = await fetchHoldings(userId);
  if (rows.length === 0) return { points: [], gaps: [] };

  // DEBT-01: a day with a counted pre-fix OKX cash row is withheld WHOLE, so no
  // partial point is drawn from the rest of that day's rows. The counted rows
  // come from `fetchHoldings`, so the D-11 account rule has already chosen them.
  const withheldDays = new Set(rows.filter(isPreFixOkxCash).map((r) => r.asof));

  const byAsof = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (withheldDays.has(r.asof)) continue;
    const venueGross = byAsof.get(r.asof) ?? new Map<string, number>();
    venueGross.set(r.venue, (venueGross.get(r.venue) ?? 0) + r.value_usd);
    byAsof.set(r.asof, venueGross);
  }

  // Every observed day stays in the domain, so a withheld boundary day is marked.
  const observed = distinctSortedAsofs(rows);
  const points: AllocationPoint[] = [];
  for (const asof of observed) {
    const venueGross = byAsof.get(asof);
    if (venueGross === undefined) continue; // withheld day
    const total = Array.from(venueGross.values()).reduce((a, v) => a + v, 0);
    if (total <= 0) continue; // zero-gross asof — skip, becomes a marked gap
    const venues = Array.from(venueGross.entries()).map(([venue, valueUsd]) => ({
      venue,
      valueUsd,
      weight: valueUsd / total,
    }));
    points.push({ asof, venues });
  }

  // A withheld day is never also a plain gap: it is "covered" for the plain
  // detector and reported once, under its own kind.
  const covered = new Set([...points.map((p) => p.asof), ...withheldDays]);
  const plain = computeCoverageGaps(
    observed[0],
    observed[observed.length - 1],
    covered,
  );
  const withheld = withheldSpans(Array.from(withheldDays).sort());
  const gaps = [...plain, ...withheld].sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : 0,
  );
  return { points, gaps };
}
