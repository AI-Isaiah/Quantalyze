import type { StrategyRow } from "@/lib/aum-breakdown";
import { MIN_PAIRED_OBSERVATIONS } from "@/lib/factsheet/joint";
import { normalizeDailyReturns, type DailyPoint } from "@/lib/portfolio-math-utils";
import { pearson } from "@/lib/return-stats";
import { formatDay } from "@/lib/utils";
import { bookDrawdown } from "./book-drawdown";
import { formatUnsignedPercent } from "@/lib/factsheet/display-sign";

export type MandateLimit = {
  key: "weight" | "drawdown" | "correlation";
  /** Null when the allocator has set none. */
  limit: number | null;
  /** The allocation's own figure, or null when it cannot be measured. */
  current: number | null;
  /** A second, lighter mark on the bar: the deepest drawdown of the days shown. */
  peak?: number;
  /** What the figure is about, or why there is none. */
  detail: string;
  /** The one line a phone shows: a broken limit or a gap, null when there is neither; absent, it shows `detail`. */
  short?: string | null;
  /** Null when there is no limit, or part of the allocation could not be measured. */
  over: boolean | null;
};

type Mandate = {
  max_weight?: number | null;
  max_drawdown_tolerance?: number | null;
  correlation_ceiling?: number | null;
} | null;

/** `partial`: something was left out, so "inside" would claim more than was measured. */
const verdict = (limit: number | null, current: number | null, partial: boolean) =>
  limit === null || current === null ? null : current > limit ? true : partial ? null : false;

const UNREAD = "Your strategies could not be read.";
const NOT_READY = "Needs your allocation's AUM and history.";

const notMeasured = (n: number) =>
  n > 0 ? ` ${n} ${n === 1 ? "strategy" : "strategies"} not measured.` : "";

/** The day the latest stretch beyond the limit began. */
const brokenOn = (days: ReadonlyArray<DailyPoint>, limit: number) =>
  days.findLast((d, i) => -d.value > limit && !(i > 0 && -days[i - 1].value > limit))?.date;

/** What a phone must still say, on one line. */
const oneLine = (...parts: (string | null)[]) =>
  parts.map((p) => p?.trim().replace(/\.$/, "")).filter(Boolean).join(" · ") || null;

/** Decimals of a limit in percent: none, or one when it is not a whole percent. */
export const limitDp = (limit: number) => (Number.isInteger(Math.round(limit * 1000) / 10) ? 0 : 1);

/**
 * The allocator's three limits against the allocation as it is. The drawdown limit is the one of
 * the whole allocation ("across your allocation" on the form); a limit per strategy of its own
 * does not exist yet. `rows` null: the strategies could not be read. `leftOut`: accounts whose
 * capital is unknown and which are therefore no row at all.
 */
export function mandateLimits(
  mandate: Mandate,
  aum: { usd: number; asOfDay: string } | null,
  rows: ReadonlyArray<StrategyRow> | null,
  bookReturns: ReadonlyArray<DailyPoint>,
  perKeyReturnsByApiKeyId: Readonly<Record<string, ReadonlyArray<DailyPoint>>>,
  leftOut = 0,
): MandateLimit[] {
  const unmeasured = leftOut + (rows ?? []).filter((r) => r.capitalUsd === null).length;
  return [
    weightLimit(mandate?.max_weight ?? null, aum, rows, leftOut),
    drawdownLimit(mandate?.max_drawdown_tolerance ?? null, aum === null ? null : bookReturns, unmeasured),
    // On the form 1 means "no limit".
    correlationLimit(
      mandate?.correlation_ceiling != null && mandate.correlation_ceiling < 1
        ? mandate.correlation_ceiling
        : null,
      aum !== null,
      rows,
      perKeyReturnsByApiKeyId,
      leftOut,
    ),
  ];
}

function weightLimit(
  limit: number | null,
  aum: { usd: number; asOfDay: string } | null,
  rows: ReadonlyArray<StrategyRow> | null,
  leftOut: number,
): MandateLimit {
  const priced = (rows ?? []).filter((r) => r.capitalUsd !== null);
  if (rows === null || aum === null || !(aum.usd > 0) || priced.length === 0) {
    const detail = aum === null ? NOT_READY : rows === null ? UNREAD : "No AUM by strategy yet.";
    return { key: "weight", limit, current: null, detail, over: null };
  }
  const top = priced.reduce((a, b) => ((b.capitalUsd as number) > (a.capitalUsd as number) ? b : a));
  const current = (top.capitalUsd as number) / aum.usd;
  const missing = rows.length - priced.length + leftOut;
  return {
    key: "weight",
    limit,
    current,
    detail:
      `${top.label}, on ${formatDay(aum.asOfDay)}.` +
      (missing > 0 ? ` ${missing} of ${rows.length + leftOut} strategies not priced.` : ""),
    short: missing > 0 ? `${missing} of ${rows.length + leftOut} strategies not priced` : null,
    over: verdict(limit, current, missing > 0),
  };
}

function drawdownLimit(limit: number | null, returns: ReadonlyArray<DailyPoint> | null, unmeasured: number): MandateLimit {
  const dd = returns === null ? null : bookDrawdown(returns);
  if (dd === null) {
    return { key: "drawdown", limit, current: null, detail: returns === null ? NOT_READY : "No daily returns yet.", over: null };
  }
  const now = Math.abs(dd.now);
  // Founder, 2026-12-31: inside again reads "inside", and names the day the limit was last broken.
  const broken =
    limit !== null && now <= limit && Math.abs(dd.deepest) > limit
      ? `Limit broken on ${formatDay(brokenOn(dd.allDays, limit))}`
      : null;
  const span = dd.wholeRecord ? "Deepest so far" : "Deepest in 12 months";
  return {
    key: "drawdown",
    limit,
    current: now,
    peak: Math.abs(dd.deepest),
    detail:
      (dd.now === 0
        ? "At its high."
        : dd.nowFrom === null
          ? "Below its start."
          : `From the high of ${formatDay(dd.nowFrom)}.`) +
      ` ${span}: ${formatUnsignedPercent(Math.abs(dd.deepest), 2)}.${broken === null ? "" : ` ${broken}.`}` +
      notMeasured(unmeasured),
    short: oneLine(broken, notMeasured(unmeasured)),
    over: verdict(limit, now, unmeasured > 0),
  };
}

function correlationLimit(
  limit: number | null,
  ready: boolean,
  rows: ReadonlyArray<StrategyRow> | null,
  perKeyReturnsByApiKeyId: Readonly<Record<string, ReadonlyArray<DailyPoint>>>,
  leftOut: number,
): MandateLimit {
  const none = (detail: string): MandateLimit => ({
    key: "correlation",
    limit,
    current: null,
    detail,
    over: null,
  });
  if (!ready) return none(NOT_READY);
  if (rows === null) return none(UNREAD);
  if (rows.length < 2 && leftOut === 0) return none("Needs two strategies.");
  const series = rows.map((r) => ({
    label: r.label,
    byDate: new Map(
      normalizeDailyReturns(perKeyReturnsByApiKeyId[r.apiKeyId]).map((d) => [d.date, d.value]),
    ),
  }));
  let top: { value: number; detail: string } | null = null;
  let unmeasured = 0;
  for (let i = 0; i < series.length; i++) {
    for (let j = i + 1; j < series.length; j++) {
      const [a, b] = [series[i], series[j]];
      const days = [...a.byDate.keys()].filter((d) => b.byDate.has(d));
      const value =
        days.length < MIN_PAIRED_OBSERVATIONS
          ? null
          : pearson(
              days.map((d) => a.byDate.get(d) as number),
              days.map((d) => b.byDate.get(d) as number),
            );
      if (value === null) unmeasured += 1;
      else if (top === null || value > top.value) {
        top = { value, detail: `${a.label} and ${b.label}, over ${days.length} shared days.` };
      }
    }
  }
  if (top === null) return none("No two strategies can be compared yet.");
  const pairs = unmeasured > 0 ? ` ${unmeasured} ${unmeasured === 1 ? "pair" : "pairs"} can't be compared.` : "";
  return {
    key: "correlation",
    limit,
    current: top.value,
    detail:
      top.detail +
      pairs +
      notMeasured(leftOut),
    short: oneLine(pairs, notMeasured(leftOut)),
    over: verdict(limit, top.value, unmeasured + leftOut > 0),
  };
}

/** One sentence for the panel's title line. `asOfDay` null: nothing was compared. */
export function mandateSentence(limits: ReadonlyArray<MandateLimit>, asOfDay: string | null): string {
  const set = limits.filter((l) => l.limit !== null);
  if (set.length === 0) return "No limit set yet.";
  const over = set.filter((l) => l.over === true).length;
  const inside = set.filter((l) => l.over === false).length;
  const on = asOfDay === null ? "" : ` on ${formatDay(asOfDay)}`;
  const open = set.length - over - inside;
  const rest = open > 0 ? ` ${open} can't be checked yet.` : "";
  if (over > 0) return `Outside ${over} of ${set.length} ${set.length === 1 ? "limit" : "limits"}${on}.${rest}`;
  if (inside === 0) return `${set.length} ${set.length === 1 ? "limit" : "limits"} set, none can be checked yet.`;
  if (open > 0) return `Inside ${inside} of ${set.length} limits${on}.${rest}`;
  return set.length === 1 ? `Inside your limit${on}.` : `Inside all ${set.length} limits${on}.`;
}
