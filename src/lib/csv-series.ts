/**
 * The rules a CSV return series must pass before it is saved.
 *
 * One set, used twice: `csv-validate` applies it before the manager sees the preview, and
 * `csv-finalize` applies it again to what the browser sends back. Until Phase 315 only the
 * last step had them, so a future date or a day of +1,500% was refused after the whole form
 * was filled in.
 */
import { formatPercent } from "@/lib/utils";

/** NAV needs two days for one return; a returns file needs one row. */
export const EMPTY_SERIES_MESSAGE =
  "There is no daily return in this file. A NAV file needs at least two days.";

const plainPercent = (value: number): string => formatPercent(value, 0, { signed: true });

// Phase 19.1 — CSV → analytics pipeline. The wizard's csv-validate step
// canonicalises every supported `fmt` into a `daily_returns_series` array
// (NAV → pct_change for `daily_nav`; verbatim for `daily_returns`; absent
// for `trades`). Since Phase 145 the series is persisted INSIDE the folded
// SECURITY DEFINER `finalize_csv_strategy_with_returns` RPC (same
// transaction as the strategy row), and `compute_analytics_from_csv` is
// enqueued for the Python worker afterwards.
//
// All validation runs at the route boundary — `parseDailyReturnsSeries`
// is the single gate that protects the RPC from malformed input. The
// duplicate-date guard returns a clean 400 here so the UNIQUE
// (strategy_id, date) index under the fold's plain INSERT never has to
// surface a 23505 to the user (PR #274 / T-19.1-04 mitigation; since the
// fold this guard is LOAD-BEARING — the fold has no upsert to absorb a
// duplicate).
const MAX_DAILY_RETURNS_ROWS = 5000;
const DAILY_RETURNS_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
/**
 * R7 (146.2-06) — the earliest date a daily-returns row may carry.
 *
 * ⛔ THIS IS A COPY OF THE FOLD'S OWN LITERAL, and the two must stay equal.
 * `finalize_csv_strategy_with_returns` GUARD 9 refuses `(elem->>'date')::DATE
 * < DATE '1900-01-01'` with SQLSTATE 22023
 * (GUARD 9 of `finalize_csv_strategy_with_returns`, carried unchanged from
 * the definition `20260819130000` re-issued). See the fence in
 * `parseDailyReturnsSeries` for why mirroring it route-side matters: a fold
 * 22023 is answered 500 "safe to try again", which is false for an input that
 * fails identically forever.
 */
const MIN_DAILY_RETURN_DATE = "1900-01-01";

/**
 * One row in the persisted CSV daily-returns series. Mirrors the JSONB
 * element shape that `finalize_csv_strategy_with_returns(p_rows JSONB)`
 * consumes; the RPC's body re-validates with `jsonb_typeof` etc., but the
 * route's parser is the load-bearing gate that turns malformed input into
 * a clean `400 CSV_INVALID_FORMAT` envelope instead of letting the RPC
 * raise a 23505 / 22023.
 */
export interface CsvDailyReturnRow {
  /** YYYY-MM-DD (UTC calendar date). */
  date: string;
  /** Finite number; the daily fractional return for `date`. */
  daily_return: number;
}

/**
 * Parsed envelope. `ok=true` → `rows` is the validated series (possibly
 * empty for `trades` fmt where the wizard omits the field entirely);
 * `ok=false` → caller renders a 400 `CSV_INVALID_FORMAT` response with
 * the human-readable message + optional debug_context (row index +
 * offending date for the duplicate-date case).
 *
 * Invariants enforced:
 *   1. Array shape — anything else returns "must be an array".
 *   2. ≤ 5000 rows — message cites the literal cap so the caller can
 *      surface it to the user without hard-coding the constant twice.
 *   3. YYYY-MM-DD date — the worker indexes on this exact format.
 *   4. Finite numeric daily_return — NaN / Infinity short-circuited
 *      before reaching the RPC (T-19.1-12).
 *   5. Unique dates — duplicate guard (T-19.1-04, PR #274). Pre-fix
 *      a hostile or buggy client could send two rows with the same
 *      date and trigger the UNIQUE (strategy_id, date) constraint
 *      inside the RPC as a 23505 → 500. We turn it into a 400 here.
 */
type ParsedDailyReturnsSeries =
  | { ok: true; rows: CsvDailyReturnRow[] }
  | {
      ok: false;
      code: "CSV_INVALID_FORMAT";
      message: string;
      debug_context?: Record<string, unknown>;
    };

export function parseDailyReturnsSeries(raw: unknown): ParsedDailyReturnsSeries {
  // Absent (e.g. fmt=trades, or legacy clients pre-19.1) — treat as
  // empty so the unified path doesn't try to persist an empty series.
  if (raw === undefined || raw === null) {
    return { ok: true, rows: [] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: "CSV_INVALID_FORMAT",
      message: "daily_returns_series must be an array.",
    };
  }
  if (raw.length > MAX_DAILY_RETURNS_ROWS) {
    return {
      ok: false,
      code: "CSV_INVALID_FORMAT",
      message: `daily_returns_series exceeds ${MAX_DAILY_RETURNS_ROWS} rows (got ${raw.length}).`,
      debug_context: { row_count: raw.length, cap: MAX_DAILY_RETURNS_ROWS },
    };
  }
  const out: CsvDailyReturnRow[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (!row || typeof row !== "object") {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `daily_returns_series[${i}] must be an object.`,
        debug_context: { row: i },
      };
    }
    const r = row as Record<string, unknown>;
    if (typeof r.date !== "string" || !DAILY_RETURNS_DATE_REGEX.test(r.date)) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `daily_returns_series[${i}].date must be a YYYY-MM-DD string.`,
        debug_context: { row: i, date: typeof r.date === "string" ? r.date : null },
      };
    }
    if (typeof r.daily_return !== "number" || !Number.isFinite(r.daily_return)) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `daily_returns_series[${i}].daily_return must be a finite number.`,
        debug_context: { row: i },
      };
    }
    // NEW-C14-09: bound daily_return magnitude. The dollar fields have
    // MAX_DOLLAR_VALUE to prevent absurd factsheet figures; the load-bearing
    // return series had no equivalent ceiling. A single 1e30 row drives
    // cumulative return / TWR / Sharpe to ±Inf on a published "Verified"
    // factsheet. Reject rows whose |daily_return| is outside the physically
    // plausible range ~[-1, 10] (a daily return of +1000% is far outside any
    // real strategy; -100% means total loss in one day).
    const MAX_DAILY_RETURN = 10; // +1000% per day
    if (Math.abs(r.daily_return) > MAX_DAILY_RETURN) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `The return on ${r.date} reads as ${plainPercent(r.daily_return)}. We accept at most ${plainPercent(MAX_DAILY_RETURN)} in one day.`,
        debug_context: { row: i, daily_return: r.daily_return },
      };
    }
    // NEW-C14-10: validate date calendar correctness via a Date.parse
    // round-trip. The regex /^\d{4}-\d{2}-\d{2}$/ accepts impossible
    // dates like "2026-13-45" or "2026-02-30" — they pass the regex but
    // fail Date.parse → NaN, or round-trip to a different date string.
    // Both signal invalid input. Also reject dates strictly after UTC
    // today — a future date finalizes a strategy whose factsheet
    // date_range is nonsensical.
    const parsedDate = new Date(r.date + "T00:00:00Z");
    if (
      isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== r.date
    ) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `daily_returns_series[${i}].date is not a valid calendar date: ${r.date}.`,
        debug_context: { row: i, date: r.date },
      };
    }
    const todayUtc = new Date();
    todayUtc.setUTCHours(23, 59, 59, 999); // allow today
    if (parsedDate > todayUtc) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `${r.date} is in the future. A track record ends today at the latest.`,
        debug_context: { row: i, date: r.date },
      };
    }
    // R7 (146.2-06) — THE DATE LOWER BOUND, MIRRORING THE FOLD.
    //
    // The fold already refuses this row (GUARD 9 of
    // `finalize_csv_strategy_with_returns` —
    // `OR (elem->>'date')::DATE < DATE '1900-01-01'`) with SQLSTATE 22023.
    // But a fold 22023 is a CLASS 1 rolled-back failure here, answered 500
    // CSV_FINALIZE_FAIL whose copy says the submission is SAFE TO TRY AGAIN.
    // It is not: this input fails identically forever, so the user is invited
    // into a retry loop that cannot terminate. Classify it at the boundary
    // instead — which is what the two SIBLING fences above already do: the
    // |daily_return| <= 10 bound mirrors GUARD 9's `BETWEEN -10 AND 10`, and
    // the future-date arm mirrors its `> now()::date` conjunct. Only the
    // lower bound was missing.
    //
    // ⛔ `MIN_DAILY_RETURN_DATE` IS THE FOLD'S LITERAL, COPIED — not rounded
    // to the Unix epoch or to anything tidier. A route bound TIGHTER than the
    // fold's silently refuses payloads the database would accept; a LOOSER one
    // re-opens the retry-copy 500 this closes. If GUARD 9's literal ever
    // moves, this one moves in the same commit.
    //
    // The comparison is LEXICOGRAPHIC on purpose, and it is sound here for the
    // same reason the resolve arm's min/max scan and its ORDER BY date reads
    // are (see the note at the series-equality check): `date` is fixed-width
    // `YYYY-MM-DD`, regex-validated at the top of this loop and calendar-
    // validated immediately above, and for that format lexicographic and
    // chronological order coincide. Comparing the already-parsed Date object
    // would work too; the string form keeps the fence textually identical to
    // the SQL literal it mirrors.
    if (r.date < MIN_DAILY_RETURN_DATE) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `${r.date} is before ${MIN_DAILY_RETURN_DATE}, the earliest day we accept.`,
        debug_context: { row: i, date: r.date },
      };
    }
    // T-19.1-04 / PR #274: surface a duplicate date as a route-boundary
    // 400 so the UNIQUE (strategy_id, date) index never has to throw
    // 23505. Since Phase 145 this guard is LOAD-BEARING, not just
    // defense-in-depth: the fold's dailies write is a plain INSERT (no
    // ON CONFLICT — a fresh strategy id cannot conflict with committed
    // rows), so a duplicate date slipping through would raise 23505
    // inside the fold and roll the whole finalize back.
    if (seen.has(r.date)) {
      return {
        ok: false,
        code: "CSV_INVALID_FORMAT",
        message: `${r.date} appears more than once. Each day can have one row.`,
        debug_context: { row: i, date: r.date },
      };
    }
    seen.add(r.date);
    out.push({ date: r.date, daily_return: r.daily_return });
  }
  return { ok: true, rows: out };
}
