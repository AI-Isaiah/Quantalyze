/**
 * Phase 283 (UPKP-02) - the exposure and turnover series of the "Exposure & benchmark greeks"
 * panel: the stored `strategy_analytics_series` rows, kept through per-point guards and turned into
 * the payload's {@link PanelSeries}.
 *
 * Pure and React-free (no `server-only`), so the client panel can import the copy maps. The stored
 * payload is untrusted JSONB, so both series arrive typed `unknown` and the guards own the shape:
 *
 *   - Exposure: a point is kept when `date` is a string and `gross` and `net` are finite numbers.
 *     Producer shape: `ExposurePoint` in `analytics-service/services/position_reconstruction.py`
 *     (USD notional).
 *   - Turnover: a point is kept when `date` is a string and `value` is a finite number (a fraction
 *     of peak gross exposure, a decimal). Legacy rows are price-scaled `{date, turnover}` rows; they
 *     are never mapped to `value` and never charted.
 *
 * "Absent or empty" means: not an array, or an array of length 0.
 */
import type {
  ExposureAbsentCause,
  ExposurePoint,
  PanelSeries,
  PanelSeriesBlock,
  TurnoverAbsentCause,
  TurnoverPoint,
} from "./types";

/** The `strategy_analytics_series.kind` of the net and gross exposure series. */
export const EXPOSURE_SERIES_KIND = "exposure_series";
/** The `strategy_analytics_series.kind` of the turnover series. */
export const TURNOVER_SERIES_KIND = "turnover_series";

/**
 * The most points one series carries on the payload: the writer-side `_EXPOSURE_SERIES_CAP` of the
 * analytics service, mirrored here so a hand-edited or runaway row cannot inflate every reader's
 * page (T-283-08). A longer series keeps its LAST points by date.
 */
export const PANEL_SERIES_POINT_CAP = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Not an array, or an array of length 0. */
function isAbsentOrEmpty(series: unknown): boolean {
  return !Array.isArray(series) || series.length === 0;
}

export function keepExposurePoints(raw: unknown): ExposurePoint[] {
  if (!Array.isArray(raw)) return [];
  const kept: ExposurePoint[] = [];
  for (const entry of raw) {
    if (
      isRecord(entry) &&
      typeof entry.date === "string" &&
      isFiniteNumber(entry.gross) &&
      isFiniteNumber(entry.net)
    ) {
      kept.push({ date: entry.date, gross: entry.gross, net: entry.net });
    }
  }
  return kept;
}

export function keepTurnoverPoints(raw: unknown): TurnoverPoint[] {
  if (!Array.isArray(raw)) return [];
  const kept: TurnoverPoint[] = [];
  for (const entry of raw) {
    if (isRecord(entry) && typeof entry.date === "string" && isFiniteNumber(entry.value)) {
      kept.push({ date: entry.date, value: entry.value });
    }
  }
  return kept;
}

/** An entry with an own `turnover` key and no finite `value`: the price-scaled legacy row. */
function hasLegacyTurnoverRow(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  return raw.some(
    (entry) =>
      isRecord(entry) &&
      Object.prototype.hasOwnProperty.call(entry, "turnover") &&
      !isFiniteNumber(entry.value),
  );
}

/** The last {@link PANEL_SERIES_POINT_CAP} points by date, with one warning, or the series itself. */
function capPoints<P extends { date: string }>(points: P[], series: string): P[] {
  if (points.length <= PANEL_SERIES_POINT_CAP) return points;
  console.warn(
    `[factsheet] ${series} has ${points.length} points; keeping the last ${PANEL_SERIES_POINT_CAP} by date`,
  );
  return [...points]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-PANEL_SERIES_POINT_CAP);
}

function exposureBlock(raw: unknown): PanelSeriesBlock<ExposurePoint, ExposureAbsentCause> {
  const kept = keepExposurePoints(raw);
  if (kept.length >= 2) return { state: "present", points: capPoints(kept, EXPOSURE_SERIES_KIND) };
  return { state: "absent", cause: isAbsentOrEmpty(raw) ? "not_stored" : "too_few_points" };
}

/**
 * The ladder runs only when the guard kept fewer than 2 points, so a valid series always draws
 * whatever else the row holds. Data-shape rungs come before the source rung, and the `csv` cause
 * is never written here: no CSV build reads a series, so the client resolves it.
 */
function turnoverBlock(raw: unknown): PanelSeriesBlock<TurnoverPoint, TurnoverAbsentCause> {
  const kept = keepTurnoverPoints(raw);
  if (kept.length >= 2) return { state: "present", points: capPoints(kept, TURNOVER_SERIES_KIND) };
  if (hasLegacyTurnoverRow(raw)) return { state: "absent", cause: "legacy_rows" };
  return { state: "absent", cause: isAbsentOrEmpty(raw) ? "not_stored" : "too_few_points" };
}

/**
 * The verdict of each series, from the two stored payloads. A series with 2 or more kept points is
 * present; otherwise it is absent with a cause (the restored first-match ladders of the deleted
 * panel).
 */
export function buildPanelSeries(exposureRaw: unknown, turnoverRaw: unknown): PanelSeries {
  return {
    exposure: exposureBlock(exposureRaw),
    turnover: turnoverBlock(turnoverRaw),
  };
}

/**
 * The deleted panel's sentences, verbatim (apostrophes are U+2019), one per cause. Held here, not
 * in the component, so the panel and its tests read the one map.
 */
/** Phase 286 (SFH-M5): the not-stored sentences of a record whose trade-panel writer failed on its last run. */
export const EXPOSURE_WRITE_FAILED_WHY = "Net and gross exposure could not be computed on the last run.";
export const TURNOVER_WRITE_FAILED_WHY = "Turnover could not be computed on the last run.";

/** Phase 286 (SFH2-F1): the not-stored sentences of a record whose writer refused the panels (an unverifiable contract value). */
export const EXPOSURE_UNVERIFIABLE_VALUE_WHY =
  "Net and gross exposure isn’t computed for this strategy: it holds contracts whose US-dollar value can’t be verified.";
export const TURNOVER_UNVERIFIABLE_VALUE_WHY =
  "Turnover isn’t computed for this strategy: it holds contracts whose US-dollar value can’t be verified.";

export const EXPOSURE_WHY: Record<ExposureAbsentCause, string> = {
  too_few_points:
    "Net and gross exposure isn’t available for this strategy: the stored series has fewer than 2 valid points.",
  csv: "Net and gross exposure isn’t available for this strategy: it was uploaded as a CSV file, and no position-level series is stored for it.",
  not_stored:
    "Net and gross exposure isn’t available for this strategy: no position-snapshot exposure series is stored for it.",
};

export const TURNOVER_WHY: Record<TurnoverAbsentCause, string> = {
  legacy_rows:
    "Turnover isn’t available for this strategy: the stored turnover figures are not a percent of peak gross exposure, so they are not shown.",
  too_few_points: "Turnover isn’t available for this strategy: the stored series has fewer than 2 valid points.",
  csv: "Turnover isn’t available for this strategy: it was uploaded as a CSV file, and no position-level series is stored for it.",
  not_stored: "Turnover isn’t available for this strategy: no turnover series is computed for it.",
};
