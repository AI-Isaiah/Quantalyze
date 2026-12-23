/**
 * Phase 308 TRUEPANELS: the committed factsheet price files, their refresh script and
 * their age limit.
 *
 * Why this matters: the files stood still from May to December 2026 while published
 * factsheets printed correlations from them. A refresh may only extend them: a price
 * that changed under a stored day (a split, a restatement) must stop it, or one file
 * would mix two price conventions. And an overdue refresh must be reported.
 */
import { describe, expect, it } from "vitest";
import { extend, parseChart } from "../../scripts/refresh-factsheet-prices.mjs";
import { COMPARATOR_CALENDARS } from "@/lib/factsheet/align";
import {
  BENCHMARK_FILE_MAX_AGE_DAYS,
  ETH_DAILY,
  GLD_DAILY,
  IEF_DAILY,
  SPX_DAILY,
  staleBenchmarkFiles,
} from "@/lib/factsheet/benchmarks";

const FILES = { spx: SPX_DAILY, eth: ETH_DAILY, gld: GLD_DAILY, ief: IEF_DAILY };

const STORED = [
  { date: "2026-05-07", close: 94.71 },
  { date: "2026-05-08", close: 94.96 },
];

describe("extend", () => {
  it("appends the days after the last stored one and keeps the stored rows", () => {
    const fetched = [...STORED, { date: "2026-05-11", close: 95.1 }];
    expect(extend(STORED, fetched)).toEqual(fetched);
  });

  it("refuses when a stored close was restated", () => {
    const fetched = [STORED[0], { date: "2026-05-08", close: 47.48 }];
    expect(() => extend(STORED, fetched)).toThrow("2026-05-08: stored 94.96, Yahoo 47.48");
  });

  it("refuses when a stored day is gone, or a day inside the range is new", () => {
    expect(() => extend(STORED, [STORED[1]])).toThrow("2026-05-07");
    const gap = [STORED[0], { date: "2026-05-11", close: 95.1 }];
    expect(() => extend(gap, [STORED[0], STORED[1], gap[1]])).toThrow("2026-05-08: not stored");
  });
});

describe("parseChart", () => {
  it("dates a row in the exchange's day, and leaves out today and empty closes", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    const body = {
      chart: {
        result: [
          {
            meta: { gmtoffset: -18000 },
            timestamp: [
              at("2026-12-18T14:30:00Z"),
              at("2026-12-21T14:30:00Z"),
              at("2026-12-22T14:30:00Z"),
            ],
            indicators: { quote: [{ close: [90.94999694824219, null, 90.7] }] },
          },
        ],
      },
    };
    expect(parseChart(body, "2026-12-22")).toEqual([{ date: "2026-12-18", close: 90.95 }]);
  });
});

describe("the committed files", () => {
  it.each(Object.entries(FILES))("%s: ascending days on its own calendar, positive closes", (key, rows) => {
    const calendar = COMPARATOR_CALENDARS[key as keyof typeof FILES];
    rows.forEach((row, i) => {
      if (i > 0) expect(row.date > rows[i - 1].date, row.date).toBe(true);
      expect(calendar[new Date(`${row.date}T00:00:00Z`).getUTCDay()], row.date).toBe(true);
      expect(row.close, row.date).toBeGreaterThan(0);
    });
  });

  it("eth has every day", () => {
    const span = (Date.parse(ETH_DAILY.at(-1)!.date) - Date.parse(ETH_DAILY[0].date)) / 86_400_000;
    expect(ETH_DAILY).toHaveLength(span + 1);
  });
});

describe("staleBenchmarkFiles", () => {
  // SPX is frozen until Phase 155.2 passes, so no refresh is asked for.
  const lasts = [ETH_DAILY, GLD_DAILY, IEF_DAILY].map((rows) => rows.at(-1)!.date).sort();
  const daysAfter = (day: string, n: number) =>
    new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000);

  it("names the three refreshable files once all are past the limit, with the oldest last close", () => {
    expect(staleBenchmarkFiles(daysAfter(lasts[2], BENCHMARK_FILE_MAX_AGE_DAYS + 1))).toEqual({
      files: ["eth", "gld", "ief"],
      oldest: lasts[0],
    });
  });

  it("a file exactly at the limit is not named; one day later it is", () => {
    const eth = ETH_DAILY.at(-1)!.date;
    expect(staleBenchmarkFiles(daysAfter(eth, BENCHMARK_FILE_MAX_AGE_DAYS))?.files ?? []).not.toContain("eth");
    expect(staleBenchmarkFiles(daysAfter(eth, BENCHMARK_FILE_MAX_AGE_DAYS + 1))?.files).toContain("eth");
  });

  it("is null while every file is recent", () => {
    expect(staleBenchmarkFiles(daysAfter(lasts[0], 1))).toBeNull();
  });
});
