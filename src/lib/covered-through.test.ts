/**
 * Phase 302 plan 04. A day measured on a near-empty account gets no return row (188 D-02), so the
 * last return row can be weeks older than the last day the account was measured. The freshness
 * labels must judge the later of the two, and every other reader of `series_end` (the record-length
 * gates above all) must keep reading the last return ROW.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

import { EMPTY_ANALYTICS } from "./utils";
import { CATEGORY_RANKING_ANALYTICS_COLUMNS, shapeRowAnalytics } from "./queries";
import { coveredSeriesEnd } from "./freshness";
import type { StrategyAnalytics } from "./types";

const COMPUTED_AT = "2026-12-23T01:30:00+00:00";
const row = (over: Partial<StrategyAnalytics> = {}): StrategyAnalytics => ({
  ...EMPTY_ANALYTICS,
  id: "an-1",
  strategy_id: "s-1",
  computed_at: COMPUTED_AT,
  computation_status: "complete",
  cumulative_return: 0.42,
  series_start: "2025-01-01",
  series_end: "2026-12-01",
  cumulative_method: "geometric",
  ...over,
});

describe("coveredSeriesEnd", () => {
  it("is the later of the last return row and the last stated day", () => {
    expect(coveredSeriesEnd("2026-12-01", "2026-12-22")).toBe("2026-12-22");
    expect(coveredSeriesEnd("2026-12-23", "2026-12-22")).toBe("2026-12-23");
    expect(coveredSeriesEnd("2026-12-01", null)).toBe("2026-12-01");
  });

  it("never stands in for a missing series, and ignores a value that is not a real day", () => {
    expect(coveredSeriesEnd(null, "2026-12-22")).toBeNull();
    for (const bad of ["2026-02-31", "soon", 20261222, ["2026-12-22"], {}]) {
      expect(coveredSeriesEnd("2026-12-01", bad)).toBe("2026-12-01");
    }
  });
});

describe("shapeRowAnalytics hands the last covered day to the freshness labels", () => {
  it("adds covered_through beside an UNCHANGED series_end, and drops the two alias inputs", () => {
    const shaped = shapeRowAnalytics(row({ last_stated_day: "2026-12-22" }), "s-1");
    expect(shaped.covered_through).toBe("2026-12-22");
    expect(shaped.series_end).toBe("2026-12-01");
    expect(shaped).not.toHaveProperty("last_stated_day");
    expect(shaped).not.toHaveProperty("last_success_last_stated_day");
  });

  it("adds nothing to a row with no later stated day", () => {
    for (const day of [undefined, null, "2026-11-20", "2026-02-31"]) {
      expect(shapeRowAnalytics(row({ last_stated_day: day }), "s-1")).not.toHaveProperty("covered_through");
    }
  });

  it("reads the flags of the figures it shows: a re-run's snapshot, never the re-run's own prestamp", () => {
    const held = row({
      computation_status: "computing",
      cumulative_method: null,
      last_stated_day: "2026-12-23",
      last_success_cumulative_method: "geometric",
      last_success_computed_at: COMPUTED_AT,
      last_success_last_stated_day: "2026-12-20",
    });
    const shaped = shapeRowAnalytics(held, "s-1");
    expect(shaped.covered_through).toBe("2026-12-20");
    expect(shaped).not.toHaveProperty("last_stated_day");
    expect(shaped).not.toHaveProperty("last_success_last_stated_day");
  });

  it("reads a row that carries the flags blob instead of the aliases, whole list or nothing", () => {
    const blob = (days: unknown) =>
      row({
        cumulative_method: undefined,
        data_quality_flags: { cumulative_method: "geometric", tiny_base_days: days } as never,
      });
    expect(shapeRowAnalytics(blob(["2026-12-21", "2026-12-22"]), "s-1").covered_through).toBe("2026-12-22");
    expect(shapeRowAnalytics(blob(["2026-02-31", "2026-12-22"]), "s-1")).not.toHaveProperty("covered_through");
  });

  it("projects one day from each flags generation, never the list or the blob", () => {
    for (const alias of [
      "last_stated_day:data_quality_flags->tiny_base_days->>-1",
      "last_success_last_stated_day:data_quality_flags->last_success_snapshot->flags->tiny_base_days->>-1",
    ]) {
      expect(CATEGORY_RANKING_ANALYTICS_COLUMNS.split(alias).length - 1, alias).toBe(1);
    }
  });
});
