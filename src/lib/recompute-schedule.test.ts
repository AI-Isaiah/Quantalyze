import { describe, expect, it } from "vitest";
import { DAILY_RECOMPUTE_TIME_UTC, nextDailyRecomputeDay } from "./recompute-schedule";

/**
 * Phase 294 KEYREMOVAL (KEY-01). The pending note promises the day of the next daily
 * recompute; a wrong day at the boundary promises a run that already happened.
 */
describe("recompute schedule", () => {
  it("names the schedule time in UTC", () => {
    expect(DAILY_RECOMPUTE_TIME_UTC).toBe("00:40");
  });

  it.each([
    ["before the run", "2026-12-21T00:39:00Z", "2026-12-21"],
    ["at the run", "2026-12-21T00:40:00Z", "2026-12-22"],
    ["late in the day", "2026-12-21T23:59:00Z", "2026-12-22"],
    ["month rollover", "2026-11-30T12:00:00Z", "2026-12-01"],
    ["year rollover", "2026-12-31T00:40:00Z", "2027-01-01"],
  ])("%s: the next run is strictly after now", (_name, now, day) => {
    expect(nextDailyRecomputeDay(new Date(now))).toBe(day);
  });
});
