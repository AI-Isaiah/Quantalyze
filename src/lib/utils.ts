import type { StrategyAnalytics } from "./types";
import { formatFixedSigned, isPrintedZero, signTone } from "@/lib/factsheet/display-sign";

export function formatPercent(
  value: number | null | undefined,
  decimals = 2,
  options?: { signed?: boolean },
): string {
  // Phase 170.6 D-05: the sign and rounding rule lives in display-sign, not here. A value
  // that rounds to zero at `decimals` prints unsigned (D-02).
  return formatFixedSigned(value, {
    dp: decimals,
    scale: 100,
    suffix: "%",
    plus: options?.signed ?? true,
  });
}

const numberFormatters = new Map<number, Intl.NumberFormat>();
function getNumberFormatter(decimals: number) {
  let fmt = numberFormatters.get(decimals);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    numberFormatters.set(decimals, fmt);
  }
  return fmt;
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const text = getNumberFormatter(decimals).format(value);
  // Phase 170.6 D-02 / D-05, detect-only (plan-check W3): the digits stay Intl's, so no
  // non-zero figure changes. Only a printed zero loses its minus ("-0.00" becomes "0.00");
  // display-sign owns the "is this a zero" test.
  return isPrintedZero(text) ? text.replace(/^-/, "") : text.replace(/^-/, "−");
}

export function formatCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  // code-review M: handle negative values in K/M ranges. The >= guards are
  // never true for negatives (-1500 >= 1000 is false), so without explicit
  // negative branches they fall through to `$${value.toFixed(0)}` producing
  // "$-1500" instead of "−$1.5K". unrealized_pnl_usd on a losing short can
  // be a large negative number; if totalAum goes negative the format call
  // would produce malformed output on the money-display surface.
  if (value <= -1_000_000) {
    return `−$${(-value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value <= -1_000) {
    const kStr = (-value / 1_000).toFixed(1);
    // Boundary guard (M-02): toFixed(1) on e.g. -999_999.5 yields "1000.0".
    // Re-route to the M branch instead of emitting "−$1000K".
    if (parseFloat(kStr) >= 1_000) return `−$${(-value / 1_000_000).toFixed(1)}M`;
    return `−$${kStr.endsWith(".0") ? kStr.slice(0, -2) : kStr}K`;
  }
  // NEW-C09-12: use toFixed(1) to preserve ≥1 sig-fig so $1,500 renders as
  // "$1.5K" instead of "$2K" (toFixed(0) rounds to the nearest $1K, which
  // overstates by up to ~33%). Strip the redundant ".0" suffix for round
  // thousands so $250,000 stays "$250K" rather than "$250.0K".
  if (value >= 1_000) {
    const kStr = (value / 1_000).toFixed(1);
    // Boundary guard (M-02): toFixed(1) on e.g. 999_999.5 yields "1000.0".
    // Re-route to the M branch instead of emitting "$1000K".
    if (parseFloat(kStr) >= 1_000) return `$${(value / 1_000_000).toFixed(1)}M`;
    return `$${kStr.endsWith(".0") ? kStr.slice(0, -2) : kStr}K`;
  }
  // Negative sub-threshold values: render −$500 not $-500. A negative whose printed dollars
  // are zero (-0.4) is "$0", never "-$0" (Phase 170.6 D-02; display-sign owns the zero test).
  if (value < 0) {
    const dollars = (-value).toFixed(0);
    return isPrintedZero(dollars) ? `$${dollars}` : `−$${dollars}`;
  }
  return `$${value.toFixed(0)}`;
}

/**
 * Tailwind tone class for a figure. The tone follows the sign of the value ROUNDED to the
 * `unit` and `dp` it prints at (Phase 170.6 D-03): a ratio that prints `0.00` is neutral,
 * not red. `unit` is required so every caller states what it prints: "percent" for a
 * decimal return shown through `formatPercent`, "ratio" for a figure shown through
 * `formatNumber`. A missing or non-finite value is muted (no value, not a zero).
 */
export function metricColor(
  value: number | null | undefined,
  unit: "percent" | "ratio",
  dp = 2,
): string {
  if (value == null || !Number.isFinite(value)) return "text-text-muted";
  const tone = signTone(value, dp, unit === "percent" ? 100 : 1);
  if (tone === "positive") return "text-positive";
  if (tone === "negative") return "text-negative";
  return "text-text-primary";
}

export function cn(...classes: (string | false | undefined | null)[]): string {
  return classes.filter(Boolean).join(" ");
}

/** RFC 4122 hex UUID regex. Used by every API route that takes an id
 *  from a client body. Case-insensitive to match Postgres' output. */
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Human-friendly "N{m,h,d} ago" formatter with a fallback to the full
 *  `formatDay` date (`Oct 9, 2026`, year included, U-14) once the gap crosses
 *  30 days. Callers pass an explicit `now` so the function stays pure and
 *  client components can memo-gate on bucket changes. Both branches read UTC
 *  so SSR and client-first-paint produce identical strings. */
export function formatRelativeTime(iso: string, now: number): string {
  const then = new Date(iso).getTime();
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDay(iso);
}

/** Three-letter month abbreviations, `Sep` not `Sept`. The one list; axis-tick
 *  and heatmap-header code reads it instead of carrying its own array. */
export const MONTH_ABBR = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** U+00A0, the no-break space. The date helpers print it inside a date so a
 *  line never breaks between month and day or before the year (Phase 201.1 / D-04). */
const NBSP = "\u00a0";

/**
 * The one UI date (Phase 201 / D-11): `Oct 9, 2026`. en-US short month,
 * unpadded day, four-digit year, or `—` when the value is null, undefined,
 * empty or does not parse.
 *
 * UTC fields only, never the runtime locale or time zone, so the server
 * render and the browser print the same string (a hydration-mismatch risk
 * with `toLocaleDateString`), and the instant decides the day, not the offset
 * the string happens to carry. No locale argument and no `Date.now()` (D-21).
 *
 * The spaces inside the date are U+00A0, so a date never breaks before its
 * year (Phase 201.1 / D-04); only a range's own separator spaces stay U+0020.
 *
 * Outside it by design (D-11, D-21, U-15): chart axis ticks (the compare chart's
 * x-axis is the exception, inside the rule since Phase 201.1 D-02, which narrows
 * 201 D-21), a time of day printed alone, relative ages ("3d ago"), and machine
 * values (ISO in a data attribute, a CSV, an API field).
 */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTH_ABBR[d.getUTCMonth()]}${NBSP}${d.getUTCDate()},${NBSP}${d.getUTCFullYear()}`;
}

/** Month and year, `Oct 2026` (D-11), joined by U+00A0 (Phase 201.1 / D-04).
 *  Same guards and UTC reading as `formatDay`; `—` for null, undefined, empty
 *  or unparseable input. */
export function formatMonth(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTH_ABBR[d.getUTCMonth()]}${NBSP}${d.getUTCFullYear()}`;
}

/** Day with time, `Oct 9, 2026, 14:05 UTC` (U-13). Both parts are read in UTC
 *  and the zone is named, so the string means one instant everywhere. Same
 *  guards as `formatDay`. The one ordinary space, after the year's comma, is
 *  the only break opportunity; the time and `UTC` are joined by U+00A0
 *  (Phase 201.1 / D-04, U-07). */
export function formatDayTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${formatDay(iso)}, ${hh}:${mm}${NBSP}UTC`;
}

/** Minute-bucket key used to gate relative-time re-renders. Callers
 *  that tick every minute can compare buckets and skip the state
 *  update when it hasn't changed. */
export function minuteBucket(now: number): number {
  return Math.floor(now / 60_000);
}

/**
 * Chart lines and areas that tell strategies (or venues) apart, in this order on every
 * page. None is red, amber or green: on a money chart those mean loss, warning and gain,
 * and a profitable strategy must not be drawn in the loss colour. The first four are
 * distinct in every pairing, also with red-green colour blindness, because Compare
 * draws up to four lines. Neighbours in the list are distinct for stacked areas.
 * Pinned by tests/a11y/strategy-palette.test.ts.
 */
export const STRATEGY_PALETTE = [
  "#1B6B5A", "#4299DC", "#9B9648", "#9558A3",
  "#756208", "#265191", "#BB79A5", "#783274",
] as const;

/** Severity union shared across alert/email/admin paths. */
export type AlertSeverity = "critical" | "high" | "medium" | "low";

/** Hex colors for alert severity (for HTML emails, white text on them). */
export const SEVERITY_HEX: Record<AlertSeverity, string> = {
  critical: "#DC2626",
  high: "#DC2626",
  medium: "#B45309",
  low: "#4A5568",
};

/** Document types for portfolio relationship_documents. */
export const DOC_TYPES = ["contract", "note", "factsheet", "founder_update", "other"] as const;
export type DocType = (typeof DOC_TYPES)[number];

/**
 * Supported exchanges for verification + analytics (lowercase, the wire/DB form).
 * B8: canonical definition is the closed-set registry; re-exported here so the
 * many `@/lib/utils` importers (routes, cron, queries, forms) are unchanged.
 * Must match the Python schema check (analytics-service schemas.py).
 *
 * Phase 68: SUPPORTED_EXCHANGES is the 4-value key-save boundary (admits
 * deribit). UI_EXCHANGE_CODES (public "offered" set) and FUNDING_EXCHANGES
 * (funding/reconcile-eligible set) stay DECOUPLED from it: Phase 69 flipped
 * UI_EXCHANGE_CODES to 4-value (offers deribit), while FUNDING_EXCHANGES stays
 * 3-value until Phase 70. Re-exported here so the VerificationForm and cron
 * importers keep their `@/lib/utils` path.
 */
export {
  SUPPORTED_EXCHANGES,
  UI_EXCHANGE_CODES,
  SFOX_UI_ENABLED,
  MT5_UI_ENABLED,
  FUNDING_EXCHANGES,
  type SupportedExchange,
} from "./closed-sets";

/** Supabase returns embedded relations as object (unique FK) or array. */
export function extractAnalytics(raw: unknown): StrategyAnalytics | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw[0] ?? null;
  if (typeof raw === "object") return raw as StrategyAnalytics;
  return null;
}

/**
 * Phase 163 / HONEST-08 — "where does this strategy's track record end?",
 * answered ONCE for every surface that asks.
 *
 * Two shapes can answer it and a given read carries only one. The anonymous
 * ranked projection carries a `series_end` SCALAR (the JSONB alias
 * `series_end:returns_series->-1->>date`, so the array never reaches an
 * unauthenticated reader); owner- and portfolio-scoped reads carry the
 * `returns_series` ARRAY itself. Surfaces that had to normalise that by hand
 * would each grow their own last-element pick, and this whole requirement
 * exists because two surfaces derived one fact two ways and disagreed.
 *
 * ⚠️ Returns `null` for absent / empty / malformed input, never a guess. Null
 * means UNKNOWN, and `resolveEffectiveRecency` treats unknown as "cannot
 * support a freshness claim" — never as "fine".
 *
 * ⛔ THE ARRAY ARM TAKES THE LATEST DATE, NOT THE LAST SLOT — and that is a
 * correction, not a preference (163-REVIEW, undeclared precondition). It read
 * `points[points.length - 1]`, which answers the question correctly ONLY if
 * `returns_series` is stored date-ascending, and nothing on the read side
 * asserted that. The failure is user-visible and points the WRONG way: on a
 * descending or backfill-appended array the positional pick returns the OLDEST
 * point, so a strategy still trading yesterday renders a red dot captioned
 * "Track record ends 112d ago" — the badge calling a live strategy dead.
 *
 * `max` is also what the REST of the codebase already answers this question
 * with. `public.ledger_refresh_staleness`
 * (supabase/migrations/20260825120000_ledger_refresh_staleness_view.sql,
 * decision D-03) asks the same question of the same column and adopted
 * `max((e->>'date')::date)`, explicitly weighing and rejecting the
 * alternatives. Two derivations of one fact that disagree on ordering is
 * exactly how the list badge and the factsheet chip came to contradict each
 * other; this makes them agree by construction rather than by assumption.
 *
 * The writer does sort — `compute_all_metrics` RAISES on a non-monotonic index
 * (analytics-service/services/metrics.py:491) — so on today's data `max` and
 * "last" return the same string and no render moves. The point is that the
 * read no longer DEPENDS on that holding, since a lie here is silent.
 *
 * Unreadable elements are SKIPPED rather than allowed to poison the answer: a
 * single malformed bar should not erase a track record we can otherwise read.
 * If none is readable the answer is still `null` — unknown, never a guess.
 */
export function seriesEndOf(
  a: StrategyAnalytics | null | undefined,
): string | null {
  if (!a) return null;
  // ⛔ THE SCALAR IS AUTHORITATIVE ONLY WHEN IT ANSWERS (163-REVIEW, finding 3).
  // This read `a.series_end !== undefined`, i.e. it treated DEFINED as
  // AUTHORITATIVE — and `EMPTY_ANALYTICS` sets `series_end: null` explicitly.
  // So any caller composing a real row OVER that constant (the
  // `{...EMPTY_ANALYTICS, ...row}` idiom in `CompareContent` and in
  // `shapeRowAnalytics`) handed this function a DEFINED `null` sitting beside a
  // perfectly readable `returns_series`, and the array arm below became
  // unreachable — permanently capping that surface at the `unknown` arm of
  // `resolveEffectiveRecency`, i.e. amber, on data we can actually read.
  //
  // Truthiness is the right predicate because every falsy value means the same
  // thing here: `undefined` (column not projected), `null` (projected and
  // empty, or defaulted by the empty constant) and `""` are all NOT AN ANSWER,
  // and falling through to the array costs nothing when there is no array —
  // the function still returns `null`, still unknown, still never a guess.
  if (a.series_end) return a.series_end;
  const points = a.returns_series;
  if (!Array.isArray(points)) return null;

  let latest: string | null = null;
  let latestMs = -Infinity;
  for (const point of points) {
    const date = point?.date;
    if (typeof date !== "string") continue;
    const ms = Date.parse(date);
    if (!Number.isFinite(ms) || ms <= latestMs) continue;
    latest = date;
    latestMs = ms;
  }
  return latest;
}

export const EMPTY_ANALYTICS: StrategyAnalytics = {
  id: "",
  strategy_id: "",
  computed_at: "",
  computing_started_at: null,
  computation_status: "pending",
  computation_error: null,
  benchmark: null,
  cumulative_return: null,
  cagr: null,
  volatility: null,
  sharpe: null,
  sortino: null,
  calmar: null,
  max_drawdown: null,
  max_drawdown_duration_days: null,
  six_month_return: null,
  sparkline_returns: null,
  sparkline_drawdown: null,
  metrics_json: null,
  returns_series: null,
  // Phase 163 / HONEST-08 — explicit, not merely absent. This constant is the
  // substitute `shapeRowAnalytics` hands back for a row whose run did not
  // produce numbers, and a run that produced no numbers cannot claim a track
  // record END either. `null` = unknown, which the freshness resolver reads as
  // "cannot support a freshness claim".
  series_end: null,
  drawdown_series: null,
  monthly_returns: null,
  daily_returns: null,
  rolling_metrics: null,
  return_quantiles: null,
  trade_metrics: null,
  volume_metrics: null,
  exposure_metrics: null,
  data_quality_flags: null,
  // Phase 167.1.2.2.2 (D-07) — no fetch recorded. `shapeRowAnalytics` overrides
  // this with the row's real value on a failed / pending / computing row.
  trades_fetched_at: null,
};
