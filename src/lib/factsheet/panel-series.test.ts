import { afterEach, describe, it, expect, vi } from "vitest";
import {
  EXPOSURE_WHY,
  PANEL_SERIES_POINT_CAP,
  TURNOVER_WHY,
  buildPanelSeries,
  keepExposurePoints,
  keepTurnoverPoints,
} from "./panel-series";

/**
 * Phase 283 plan 03 (UPKP-02) - the pure guards, the cause ladders and the copy maps behind the
 * net and gross exposure and Turnover charts. Restored from the deleted
 * `panel7-series.test.ts` (Phase 170.5 D-03, D-04): the ladders now return CAUSE keys, and the
 * deleted panel's sentences live in the copy maps, pinned whole (apostrophes are U+2019). A test
 * that restated the sentences loosely would pass a reworded map.
 */

const EXPOSURE_FEW =
  "Net and gross exposure isn’t available for this strategy: the stored series has fewer than 2 valid points.";
const EXPOSURE_CSV =
  "Net and gross exposure isn’t available for this strategy: it was uploaded as a CSV file, and no position-level series is stored for it.";
const EXPOSURE_ABSENT =
  "Net and gross exposure isn’t available for this strategy: no position-snapshot exposure series is stored for it.";
const TURNOVER_LEGACY =
  "Turnover isn’t available for this strategy: the stored turnover figures are not on a percent-of-NAV scale, so they are not shown.";
const TURNOVER_FEW =
  "Turnover isn’t available for this strategy: the stored series has fewer than 2 valid points.";
const TURNOVER_CSV =
  "Turnover isn’t available for this strategy: it was uploaded as a CSV file, and no position-level series is stored for it.";
const TURNOVER_ABSENT =
  "Turnover isn’t available for this strategy: no turnover series is computed for it.";

const LEGACY_ROW = { date: "2026-05-27", turnover: 4210.44 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("keepExposurePoints (per-point guard, untrusted JSONB)", () => {
  it("keeps only objects with a string date and finite gross and net", () => {
    const kept = keepExposurePoints([
      { date: "2026-05-27", gross: 53505.06, net: 53505.06 },
      { date: "2026-06-01", gross: 18164.46, net: -48544.8 },
      { date: 7, gross: 1, net: 1 },
      { date: "2026-06-02", gross: Number.NaN, net: 1 },
      { date: "2026-06-03", gross: 1, net: Number.POSITIVE_INFINITY },
      { date: "2026-06-04", gross: "1", net: 1 },
      null,
      "x",
    ]);
    expect(kept).toEqual([
      { date: "2026-05-27", gross: 53505.06, net: 53505.06 },
      { date: "2026-06-01", gross: 18164.46, net: -48544.8 },
    ]);
  });

  it("returns [] for a non-array", () => {
    expect(keepExposurePoints(undefined)).toEqual([]);
    expect(keepExposurePoints(null)).toEqual([]);
    expect(keepExposurePoints("x")).toEqual([]);
    expect(keepExposurePoints({})).toEqual([]);
  });
});

describe("keepTurnoverPoints (contract gate)", () => {
  it("keeps {date: string, value: finite} entries", () => {
    expect(
      keepTurnoverPoints([
        { date: "a", value: 0.2 },
        { date: "b", value: 0.1 },
      ]),
    ).toEqual([
      { date: "a", value: 0.2 },
      { date: "b", value: 0.1 },
    ]);
  });

  it("drops a NaN value, a numeric date, a null entry and a {date, turnover} row", () => {
    expect(
      keepTurnoverPoints([{ date: "a", value: Number.NaN }, { date: 3, value: 0.1 }, null, LEGACY_ROW]),
    ).toEqual([]);
  });

  it("returns [] for a non-array", () => {
    expect(keepTurnoverPoints("x")).toEqual([]);
    expect(keepTurnoverPoints({})).toEqual([]);
    expect(keepTurnoverPoints(null)).toEqual([]);
    expect(keepTurnoverPoints(undefined)).toEqual([]);
  });

  it("legacy rows beside valid rows are never charted and never converted", () => {
    const kept = keepTurnoverPoints([LEGACY_ROW, { date: "a", value: 0.2 }, { date: "b", value: 0.1 }]);
    expect(kept).toEqual([
      { date: "a", value: 0.2 },
      { date: "b", value: 0.1 },
    ]);
    expect(JSON.stringify(kept)).not.toContain("4210.44");
  });
});

describe("buildPanelSeries: exposure ladder (present, then data shape, then absent)", () => {
  const TWO = [
    { date: "2026-05-27", gross: 1, net: 1 },
    { date: "2026-05-28", gross: 2, net: -1 },
  ];

  it("2 or more valid points -> present with the kept points", () => {
    expect(buildPanelSeries([...TWO, { date: 1, gross: 1, net: 1 }], [], null).exposure).toEqual({
      state: "present",
      points: TWO,
    });
  });

  it("entries but fewer than 2 valid -> too_few_points", () => {
    expect(buildPanelSeries([{ date: "2026-05-27", gross: 1, net: 1 }], [], null).exposure).toEqual({
      state: "absent",
      cause: "too_few_points",
    });
  });

  it("a non-array row payload is absent, not too few: the row holds no series", () => {
    expect(buildPanelSeries({}, [], null).exposure).toEqual({ state: "absent", cause: "not_stored" });
  });

  it("no row, null and [] -> not_stored", () => {
    expect(buildPanelSeries(null, null, null).exposure).toEqual({ state: "absent", cause: "not_stored" });
    expect(buildPanelSeries(undefined, null, null).exposure).toEqual({ state: "absent", cause: "not_stored" });
    expect(buildPanelSeries([], null, null).exposure).toEqual({ state: "absent", cause: "not_stored" });
  });

  it("the server never writes the csv cause, whatever the flags say", () => {
    expect(buildPanelSeries([], [], { csv_source: true }).exposure).toEqual({ state: "absent", cause: "not_stored" });
  });
});

describe("buildPanelSeries: turnover ladder (legacy, few, absent)", () => {
  it("2 or more valid points -> present", () => {
    expect(
      buildPanelSeries(null, [{ date: "a", value: 0.2 }, { date: "b", value: 0.1 }], null).turnover,
    ).toEqual({
      state: "present",
      points: [
        { date: "a", value: 0.2 },
        { date: "b", value: 0.1 },
      ],
    });
  });

  it("legacy rows alone -> legacy_rows", () => {
    expect(buildPanelSeries(null, [LEGACY_ROW], null).turnover).toEqual({ state: "absent", cause: "legacy_rows" });
  });

  it("one legacy row plus one valid row -> still legacy_rows (rung 1, before the point count)", () => {
    expect(buildPanelSeries(null, [LEGACY_ROW, { date: "2026-05-28", value: 0.2 }], null).turnover).toEqual({
      state: "absent",
      cause: "legacy_rows",
    });
  });

  it("a legacy row beside 2 valid rows is not charted as a legacy point and does not demote a valid series", () => {
    const out = buildPanelSeries(
      null,
      [LEGACY_ROW, { date: "a", value: 0.2 }, { date: "b", value: 0.1 }],
      null,
    ).turnover;
    expect(out.state).toBe("present");
    expect(JSON.stringify(out)).not.toContain("4210.44");
  });

  it("one {date, value} point -> too_few_points", () => {
    expect(buildPanelSeries(null, [{ date: "2026-05-27", value: 0.2 }], null).turnover).toEqual({
      state: "absent",
      cause: "too_few_points",
    });
  });

  it("a malformed non-legacy array -> too_few_points", () => {
    expect(buildPanelSeries(null, [{ date: 1, value: "x" }, null], null).turnover).toEqual({
      state: "absent",
      cause: "too_few_points",
    });
  });

  it("no row, [] and a non-array (string or object) -> not_stored", () => {
    for (const raw of [null, undefined, [], "x", {}]) {
      expect(buildPanelSeries(null, raw, null).turnover).toEqual({ state: "absent", cause: "not_stored" });
    }
  });
});

describe("buildPanelSeries: turnoverApproximation reads the two data-quality flags, account balance first", () => {
  it("is null with no flags and with a malformed flag value", () => {
    expect(buildPanelSeries(null, null, null).turnoverApproximation).toBeNull();
    expect(buildPanelSeries(null, null, { account_balance_unavailable: "yes" }).turnoverApproximation).toBeNull();
  });
  it("names account_balance_unavailable ahead of no_linked_api_key", () => {
    expect(
      buildPanelSeries(null, null, { account_balance_unavailable: true, no_linked_api_key: true }).turnoverApproximation,
    ).toBe("account_balance_unavailable");
    expect(buildPanelSeries(null, null, { no_linked_api_key: true }).turnoverApproximation).toBe("no_linked_api_key");
  });
});

describe("the point cap (T-283-08, writer-side cap mirrored)", () => {
  const start = Date.parse("2000-01-01T00:00:00Z");
  const day = (i: number) => new Date(start + i * 86_400_000).toISOString().slice(0, 10);

  it("10,005 valid exposure points keep the last 10,000 by date and warn once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Shuffled input proves the cut is by date, not by array position.
    const raw = Array.from({ length: PANEL_SERIES_POINT_CAP + 5 }, (_, i) => ({ date: day(i), gross: i, net: i })).reverse();
    const out = buildPanelSeries(raw, null, null).exposure;
    expect(out.state).toBe("present");
    if (out.state !== "present") throw new Error("unreachable");
    expect(out.points).toHaveLength(PANEL_SERIES_POINT_CAP);
    expect(out.points[0].date).toBe(day(5));
    expect(out.points[PANEL_SERIES_POINT_CAP - 1].date).toBe(day(PANEL_SERIES_POINT_CAP + 4));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a series at the cap is untouched and warns nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const raw = Array.from({ length: PANEL_SERIES_POINT_CAP }, (_, i) => ({ date: day(i), value: 0.1 }));
    const out = buildPanelSeries(null, raw, null).turnover;
    expect(out.state === "present" && out.points.length).toBe(PANEL_SERIES_POINT_CAP);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("copy maps: the deleted panel's sentences, verbatim, one per cause", () => {
  it("EXPOSURE_WHY maps every cause, csv included", () => {
    expect(EXPOSURE_WHY).toEqual({
      too_few_points: EXPOSURE_FEW,
      csv: EXPOSURE_CSV,
      not_stored: EXPOSURE_ABSENT,
    });
  });

  it("TURNOVER_WHY maps every cause, csv included", () => {
    expect(TURNOVER_WHY).toEqual({
      legacy_rows: TURNOVER_LEGACY,
      too_few_points: TURNOVER_FEW,
      csv: TURNOVER_CSV,
      not_stored: TURNOVER_ABSENT,
    });
  });

  it("all seven sentences are distinct and use U+2019 in isn’t, never an ASCII apostrophe", () => {
    const all = [...Object.values(EXPOSURE_WHY), ...Object.values(TURNOVER_WHY)];
    expect(new Set(all).size).toBe(7);
    for (const s of all) {
      expect(s).toContain("isn’t available for this strategy");
      expect(s).not.toContain("isn't");
    }
  });
});
