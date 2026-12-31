import { captureToSentry } from "@/lib/sentry-capture";
import { formatCloseDay } from "@/lib/factsheet/returns-unit";
import { compound } from "@/lib/portfolio-math-utils";

/**
 * Phase 289 plan 05 (BAUM-01, BAUM-03, EXPO-02; 288 S1 and S2). The reads of the
 * stored AUM breakdown. Client-safe: nothing here runs only on the server, because
 * the Overview's glance and the Profile's key row both import it.
 *
 * What each export reads:
 *  - `readKeyTerminals` reads the compose's per-key `key_terminals` list out of the
 *    `allocator_equity_derived` payload, defensively (the JSONB is worker-written and
 *    untrusted at this reader).
 *  - `allocationAum` reads the accepted curve's last point. It is the only source of
 *    the AUM figure.
 *  - `buildStrategyRows` joins the terminals with the named unpriced list and the key
 *    labels into the rows the strategy line counts.
 *
 * The UI never adds up the `key_inputs` rows itself (288 R1): the compose asserts that
 * the terminals sum to the curve's last point before it writes the curve, so the
 * terminals are the per-key capital, and nothing here (or in a caller) derives one from
 * holdings or exposure.
 */

/** The payload field names the Python compose writes (pinned equal by `aum-breakdown-literal-pin.test.ts`). */
export const KEY_TERMINALS_FIELD = "key_terminals";
export const KEY_OMISSIONS_FIELD = "key_omissions";
/** The closed basis set the Python writer carries (`aum_basis.py`, `AUM_BASIS_TOKENS`). */
export const AUM_BASIS_TOKENS = ["account_equity", "wallet_only"] as const;

export type AumBasis = (typeof AUM_BASIS_TOKENS)[number];

/** Phase 289 plan 08 (BAUM-03): the payload field the compose writes a no-capital exit list under. */
export const NO_CAPITAL_EXITED_FIELD = "no_capital_exited_keys";
/** 293: why a new account could not be valued. The twin of Python's `NOT_VALUED_REASONS`. */
export const NOT_VALUED_REASONS = [
  "wallet_basis_mismatch",
  "wallet_unpriced",
  "option_value_unverified",
  "account_mode_unsupported",
  "isolated_margin_unsupported",
  "borrow_present",
  "uta_wallet_mismatch",
  "positions_unreadable",
  "upnl_unreadable",
  "option_value_unreadable",
  "uta_totals_unreadable",
  "balance_unread",
] as const;
export type NotValuedReason = (typeof NOT_VALUED_REASONS)[number];

/**
 * The closed reasons a key left out of AUM by its anchor can carry in `key_omissions`
 * (`KEY_OMISSION_REASONS` in `allocator_equity_compose.py`; `NotInAumList.test.tsx` reads the
 * Python set raw and asserts the two agree, resolving its two constants).
 */
export const KEY_OMISSION_REASONS = [
  "dust",
  "too_short",
  "nonpositive",
  "balance_error",
  "nonfinite",
  "flow_drop",
  "native_unit",
  "native_unpriced",
  ...NOT_VALUED_REASONS,
] as const;
export type KeyOmissionReason = (typeof KEY_OMISSION_REASONS)[number];
/** The closed reasons a no-capital exit carries (`no_capital_exit_by_key`: a NULL live anchor, dust or nonpositive). */
export const NO_CAPITAL_EXIT_REASONS = ["dust", "nonpositive"] as const;
export type NoCapitalExitReason = (typeof NO_CAPITAL_EXIT_REASONS)[number];

/** 293: a new account that is not in the AUM: too short a history, or no valuation. */
export function isNotCountedYet(o: { reason: KeyOmissionReason }): boolean {
  return o.reason === "too_short" || (NOT_VALUED_REASONS as readonly string[]).includes(o.reason);
}

/** One key the compose left out of AUM by its anchor, with the closed reason. No amount ever travels with it. */
export type KeyOmission = {
  apiKeyId: string;
  reason: KeyOmissionReason;
  /** `nonpositive` only (Phase 302): the ISO day the account first had no capital, null when not known. */
  day?: string | null;
};
/** One key whose live read found no capital after `day` (the last day the book counts it). */
export type NoCapitalExitedKey = {
  apiKeyId: string;
  reason: NoCapitalExitReason;
  day: string;
};

/**
 * The dust threshold the S3 `.dust` line prints, in USD. Mirrors Python's
 * `USD_FLOORS.dust_nav` (`account_unit.py`); `aum-breakdown-literal-pin.test.ts` reads that
 * file raw and fails when the two differ. It is NOT `DUST_ABS_USD` / `DUST_BOOK_SHARE` in
 * `allocations/lib/dust.ts`, which are the HOLDINGS dust rule (a different rule).
 */
export const DUST_NAV_FLOOR_USD = 100;

/** A non-USD key's capital in its own unit and the dated rate that made it `levelUsd` (291 FX-02). */
export type KeyNative = {
  unit: "BTC" | "EUR";
  level: number;
  /** USD per one unit. */
  rateUsd: number;
  /** The rate's own day: the BTC close's, or the ECB fixing's. */
  rateDay: string;
};

export type KeyTerminal = {
  apiKeyId: string;
  levelUsd: number;
  pricedThrough: string;
  readingDay: string | null;
  basis: AumBasis | null;
  /** Absent for a USD key and for a payload written before 291. */
  native?: KeyNative;
};

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** A valid calendar `YYYY-MM-DD` (2026-02-31 passes the shape only; `formatCloseDay` is the calendar check). */
function isCalendarDay(v: unknown): v is string {
  return typeof v === "string" && DAY_SHAPE.test(v) && formatCloseDay(v) !== "—";
}

function isBasis(v: unknown): v is AumBasis {
  return typeof v === "string" && (AUM_BASIS_TOKENS as readonly string[]).includes(v);
}

/**
 * Phase 291 plan 14 (UI-SPEC S2 Reads). A terminal's four native fields, or null when any is
 * missing or malformed, or when they do not reproduce `levelUsd` (the compose writes them under
 * the same rule: `math.isclose`, rel 1e-9, abs 1e-6). So a caption built on them can never
 * disagree with the Capital beside it. Nothing here derives a rate.
 */
function readNative(entry: Record<string, unknown>, levelUsd: number): KeyNative | null {
  const { native_unit: unit, native_level: level, rate_usd: rateUsd, rate_day: rateDay } = entry;
  if (unit !== "BTC" && unit !== "EUR") return null;
  if (typeof level !== "number" || !Number.isFinite(level)) return null;
  if (typeof rateUsd !== "number" || !Number.isFinite(rateUsd) || rateUsd <= 0) return null;
  if (!isCalendarDay(rateDay)) return null;
  const product = level * rateUsd;
  const tolerance = Math.max(1e-9 * Math.max(Math.abs(levelUsd), Math.abs(product)), 1e-6);
  return Math.abs(levelUsd - product) <= tolerance ? { unit, level, rateUsd, rateDay } : null;
}

const NATIVE_FIELDS = ["native_unit", "native_level", "rate_usd", "rate_day"] as const;

/**
 * The per-key terminals of the stored curve, resolved against the owner's own keys.
 *
 * `null` means the terminals are not known: the payload is not an object, is not a
 * version 2 trustworthy row, carries no list (a row written before 289), carries an
 * empty list, or carries a list that could not be read WHOLE. It is never `[]` and
 * never a partial list (BAUM-03: the rows must add up to the AUM they sit under).
 * Every caller reads `null` as "the breakdown is pending": S1 prints the partial line,
 * S2 is hidden and S9 keeps the shipped segment.
 *
 * An entry is readable only when its id is a key the owner holds (T-186-18), its level
 * is a finite number, its days are calendar days and its basis is in the closed set or
 * null (T-186-19), and no key id repeats. One unreadable entry, or one repeated id,
 * makes the whole list `null`. It is reported once with counts only (T-186-20): no id,
 * label, day or amount reaches the log or Sentry.
 *
 * The native part (291) is outside that rule: a bad one is dropped alone and counted once, and
 * its terminal keeps its dollar figure.
 */
export function readKeyTerminals(
  payload: unknown,
  apiKeys: ReadonlyArray<{ id: string }>,
): KeyTerminal[] | null {
  if (payload === null || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (record.version !== 2 || record.is_trustworthy !== true) return null;
  const raw = record[KEY_TERMINALS_FIELD];
  if (!Array.isArray(raw)) return null;

  if (raw.length === 0) return null;
  const owned = new Set(apiKeys.map((k) => k.id));
  const out: KeyTerminal[] = [];
  let nativeDropped = 0;
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") continue;
    const {
      api_key_id: id,
      level_usd: level,
      priced_through: pricedThrough,
      reading_day: readingDay,
      basis,
    } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !owned.has(id)) continue;
    if (typeof level !== "number" || !Number.isFinite(level)) continue;
    if (!isCalendarDay(pricedThrough)) continue;
    if (readingDay !== null && !isCalendarDay(readingDay)) continue;
    if (basis !== null && !isBasis(basis)) continue;
    // 289-06: a basis never travels without the day of the reading it rests on. A basis
    // with no reading day reads as "not recorded" on both (the S2 wallet-only caption and
    // the S9 basis line each print the day, so neither can print without it).
    const recorded = readingDay !== null;
    const native = readNative(entry as Record<string, unknown>, level);
    if (native === null && NATIVE_FIELDS.some((f) => (entry as Record<string, unknown>)[f] !== undefined)) {
      nativeDropped += 1;
    }
    out.push({
      apiKeyId: id,
      levelUsd: level,
      pricedThrough,
      readingDay,
      basis: recorded ? basis : null,
      ...(native !== null && { native }),
    });
  }
  if (out.length < raw.length || new Set(out.map((t) => t.apiKeyId)).size < out.length) {
    const message =
      `[aum-breakdown.readKeyTerminals] the stored curve's terminal list could not ` +
      `all be read: received ${raw.length}, kept ${out.length}`;
    console.error(message);
    captureToSentry(new Error(message), {
      tags: { op: "readKeyTerminals" },
      level: "warning",
    });
    return null;
  }
  if (nativeDropped > 0) {
    const message =
      `[aum-breakdown.readKeyTerminals] the native amount of a terminal could not be read: ` +
      `dropped ${nativeDropped} of ${raw.length}`;
    console.error(message);
    captureToSentry(new Error(message), {
      tags: { op: "readKeyTerminals" },
      level: "warning",
    });
  }
  return out.sort((a, b) => (a.apiKeyId < b.apiKeyId ? -1 : a.apiKeyId > b.apiKeyId ? 1 : 0));
}

/**
 * The AUM figure: the last point of the accepted equity curve, and its day. The curve
 * is present only when `equityHistoryState` is `"ready"` (a version 2 trustworthy
 * series), so any other state, an empty curve or a non-finite point reads `null`. It is
 * never a holdings or exposure sum (EXPO-02).
 */
export function allocationAum(
  state: "rebuilding" | "ready" | undefined,
  points: ReadonlyArray<{ date: string; value: number }> | undefined,
): { usd: number; asOfDay: string } | null {
  if (state !== "ready" || points === undefined || points.length === 0) return null;
  const last = points[points.length - 1];
  if (!Number.isFinite(last.value)) return null;
  return { usd: last.value, asOfDay: last.date };
}

export type StrategyRow = {
  apiKeyId: string;
  label: string;
  capitalUsd: number | null;
  pricedThrough: string | null;
  readingDay: string | null;
  basis: KeyTerminal["basis"];
  /** The day a key was not priced (a dated unpriced entry), else null. */
  incompleteDay: string | null;
  /** The terminal's native amount and rate, when it has one. */
  native?: KeyNative;
};

/**
 * The S2 rows the strategy line counts: one per terminal, plus one per dated unpriced
 * key that holds no terminal (capital null, its day in `incompleteDay`: the key that
 * is incomplete on the latest day). `null` when the terminals are not known. Sorted by
 * capital descending; rows without a capital come last, by label. A key that `labelById`
 * does not name is skipped, never labelled by its raw id (the reader already keeps only
 * keys the owner holds, so the two lists agree in practice).
 */
export function buildStrategyRows(
  terminals: ReadonlyArray<KeyTerminal> | null,
  unpriced: ReadonlyArray<{ apiKeyId: string; kind: string; day: string | null }>,
  labelById: ReadonlyMap<string, string>,
): StrategyRow[] | null {
  if (terminals === null) return null;
  const held = new Set(terminals.map((t) => t.apiKeyId));
  const rows: StrategyRow[] = [];
  for (const t of terminals) {
    const label = labelById.get(t.apiKeyId);
    if (label === undefined) continue;
    rows.push({
      apiKeyId: t.apiKeyId,
      label,
      capitalUsd: t.levelUsd,
      pricedThrough: t.pricedThrough,
      readingDay: t.readingDay,
      basis: t.basis,
      incompleteDay: null,
      native: t.native,
    });
  }
  const seen = new Set<string>();
  for (const u of unpriced) {
    if (u.kind !== "dated" || u.day === null) continue;
    if (held.has(u.apiKeyId) || seen.has(u.apiKeyId)) continue;
    const label = labelById.get(u.apiKeyId);
    if (label === undefined) continue;
    seen.add(u.apiKeyId);
    rows.push({
      apiKeyId: u.apiKeyId,
      label,
      capitalUsd: null,
      pricedThrough: null,
      readingDay: null,
      basis: null,
      incompleteDay: u.day,
    });
  }
  return rows.sort((a, b) => {
    if (a.capitalUsd !== null && b.capitalUsd !== null) {
      return b.capitalUsd - a.capitalUsd || a.label.localeCompare(b.label);
    }
    if (a.capitalUsd !== null) return -1;
    if (b.capitalUsd !== null) return 1;
    return a.label.localeCompare(b.label);
  });
}

/**
 * Phase 289 plan 06 (BAUM-03; 288 S2 Return YTD). A key's own time-weighted return from
 * Jan 1 of the As-of day's UTC year up to the As-of day, compounded from its daily returns
 * (fractions: 0.01 is 1%). The year is the As-of day's, so the row and the stamp agree and
 * no client clock is read.
 *
 * `fromDay` is the series' first day when that is later than Jan 1 (the caption
 * `from {day}`), else null. The result is `null` when no point lies in the window, and
 * when any point in it is not finite: `compound` reads a non-finite input as zero growth,
 * which would print a clean `0.0%` for a window it could not read, so the refusal is made
 * here, before `compound` is called (N6-D).
 */
export function returnYtd(
  points: ReadonlyArray<{ date: string; value: number }>,
  asOfDay: string,
): { value: number; fromDay: string | null } | null {
  const jan1 = `${asOfDay.slice(0, 4)}-01-01`;
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const window = sorted.filter((p) => p.date >= jan1 && p.date <= asOfDay);
  if (window.length === 0) return null;
  if (window.some((p) => typeof p.value !== "number" || !Number.isFinite(p.value))) return null;
  const first = sorted[0].date;
  return {
    value: compound(window.map((p) => p.value)),
    fromDay: first > jan1 ? first : null,
  };
}
