import { describe, expect, it } from "vitest";
import { flatLegReason, pairedFloorReason } from "@/lib/factsheet/joint";
import { benchmarkWithheldReason } from "@/lib/factsheet/returns-unit";
import { widenedShortNote, widenedWithheldReason, type FigureRecord } from "@/lib/figure-gate";
import type { ComparatorBlock, JointMetrics } from "@/lib/factsheet/types";
import { benchmarkJointState, jointAnnualizationNote, relativeFiguresShown } from "./benchmark-joint-state";

/**
 * Phase 283 plan 06 (UPKP-02, C4): the Detailed metrics rail's Benchmark section and the KPI
 * strip's alpha / IR cells decide from one module, so the plan 283-09 greeks table reads the
 * same decisions. Expected sentences are built from the same reason helpers the rail calls, plus
 * the two native-unit templates `MetricsColumn` printed before the extraction, so any arm whose
 * wording drifts fails here.
 */

const JOINT = { alpha: 0.05, beta: 0.4, correlation: 0.5, info_ratio: 0.8, treynor: 0.1 } as unknown as JointMetrics;
const RECORD: FigureRecord = { spanDays: 400, observations: 400, crypto: true };

function block(over: Partial<ComparatorBlock>): ComparatorBlock {
  return { joint: null, ...over } as unknown as ComparatorBlock;
}

const base = {
  returnsUnit: null as string | null,
  convertedFrom: null as string | null,
  cmpKey: "btc" as "btc" | "spx" | "none",
  shortName: "BTC" as string | undefined,
  block: block({ joint: JOINT }),
  wholeRecordWithheld: false,
  selected: false,
  figureRecord: RECORD as FigureRecord | null,
  benchThrough: null as string | null,
};

describe("benchmarkJointState", () => {
  it("native-unit arm: names the unit and the flat-line reason, no joint", () => {
    const s = benchmarkJointState({ ...base, returnsUnit: "BTC", cmpKey: "none", shortName: undefined });
    expect(s).toEqual({
      title: "Benchmark — vs BTC",
      joint: null,
      reason: `Not measurable: ${benchmarkWithheldReason("BTC")}. A BTC benchmark measured in BTC is a flat line.`,
      reasonTestId: "joint-floor-reason",
    });
  });

  it("native-unit arm in the USD view: the converted-from sentence", () => {
    const s = benchmarkJointState({ ...base, returnsUnit: "BTC", convertedFrom: "BTC", cmpKey: "none", shortName: undefined });
    expect(s?.reason).toBe(
      `Not measurable: ${benchmarkWithheldReason("BTC", "BTC")}, so they carry the BTC price by construction.`,
    );
    expect(s?.joint).toBeNull();
  });

  it("joint arm: the block's joint, titled by the comparator, with no reason on a clean record", () => {
    const s = benchmarkJointState(base);
    expect(s).toEqual({
      title: "Benchmark — vs BTC",
      joint: JOINT,
      reason: undefined,
      reasonTestId: "joint-flat-leg-reason",
      annualizationNote: undefined,
    });
  });

  it("joint arm: a whole-record withhold nulls the joint and prints no reason or note", () => {
    const s = benchmarkJointState({
      ...base,
      wholeRecordWithheld: true,
      block: block({ joint: JOINT, flatLeg: true, jointAnnualization: { state: "short", days: 200 } }),
    });
    expect(s?.joint).toBeNull();
    expect(s?.reason).toBeUndefined();
    expect(s?.annualizationNote).toBeUndefined();
  });

  it("joint arm: a flat leg says why, naming the record or the range", () => {
    const flat = block({ joint: JOINT, flatLeg: true });
    const rec = benchmarkJointState({ ...base, block: flat });
    expect(rec?.reason).toBe(flatLegReason("record"));
    expect(rec?.reasonTestId).toBe("joint-flat-leg-reason");
    const rng = benchmarkJointState({ ...base, block: flat, selected: true });
    expect(rng?.reason).toBe(flatLegReason("range"));
  });

  it("joint arm: the annualization note is what jointAnnualizationNote returns", () => {
    const marker = { state: "short", days: 200 } as const;
    const s = benchmarkJointState({ ...base, block: block({ joint: JOINT, jointAnnualization: marker }) });
    expect(s?.annualizationNote).toBe(jointAnnualizationNote(marker, RECORD));
    expect(s?.annualizationNote).toBe(widenedShortNote("overlap", 200));
  });

  it("paired-floor arm: below the floor the joint is null and the reason names the pairing", () => {
    const withheld = block({ joint: null, jointWithheld: { paired: 6, floor: 10 } });
    const s = benchmarkJointState({ ...base, block: withheld, benchThrough: "2026-03-01" });
    expect(s).toEqual({
      title: "Benchmark — vs BTC",
      joint: null,
      reason: pairedFloorReason("BTC", 6, "record", 10, "2026-03-01"),
      reasonTestId: "joint-floor-reason",
    });
    const rng = benchmarkJointState({ ...base, block: withheld, selected: true });
    expect(rng?.reason).toBe(pairedFloorReason("BTC", 6, "range", 10, null));
  });

  it("a Dated row's block names the measured span, not the record (Phase 308)", () => {
    const flat = block({ joint: JOINT, flatLeg: true, summarySince: null });
    expect(benchmarkJointState({ ...base, block: flat })?.reason).toBe(
      "Alpha, beta, information ratio and capture need daily returns that vary; the measured span's do not.",
    );
    const few = block({ joint: null, jointWithheld: { paired: 6, floor: 10 }, summarySince: null });
    expect(benchmarkJointState({ ...base, block: few })?.reason).toBe(
      "Alpha and beta need at least 10 days paired with BTC; the measured span has 6.",
    );
    expect(benchmarkJointState({ ...base, block: few, selected: true })?.reason).toBe(pairedFloorReason("BTC", 6, "range", 10, null));
  });

  it("none arm: no joint, no withheld marker, no native unit: no section", () => {
    expect(benchmarkJointState({ ...base, block: block({ joint: null }), returnsUnit: null })).toBeNull();
    expect(benchmarkJointState({ ...base, cmpKey: "none", shortName: undefined, block: block({ joint: null }) })).toBeNull();
  });
});

describe("jointAnnualizationNote", () => {
  it("absent marker: no note", () => {
    expect(jointAnnualizationNote(undefined, RECORD)).toBeUndefined();
  });
  it("unreadable: the widened withheld overlap reason, with or without a record", () => {
    const m = { state: "withheld", days: 0, unreadable: true } as const;
    expect(jointAnnualizationNote(m, RECORD)).toBe(widenedWithheldReason("overlap", { ...RECORD, unreadable: true }));
    expect(jointAnnualizationNote(m, null)).toBe(
      widenedWithheldReason("overlap", { spanDays: null, observations: null, crypto: false, unreadable: true }),
    );
  });
  it("withheld: the overlap reason when a record exists, nothing otherwise", () => {
    const m = { state: "withheld", days: 30 } as const;
    expect(jointAnnualizationNote(m, RECORD)).toBe(widenedWithheldReason("overlap", RECORD));
    expect(jointAnnualizationNote(m, null)).toBeUndefined();
  });
  it("short: the widened short note naming the overlap days", () => {
    expect(jointAnnualizationNote({ state: "short", days: 120 }, RECORD)).toBe(widenedShortNote("overlap", 120));
  });
});

describe("relativeFiguresShown (the KPI strip's alpha / IR predicate)", () => {
  const ok = {
    basis: "cash_settlement" as const,
    mtmBundlePresent: true,
    smoothedBundlePresent: true,
    selected: false,
    rangeWithheld: false,
    leverageApplied: false,
    headlineWithheld: false,
  };
  it("cash with nothing withheld: shown", () => {
    expect(relativeFiguresShown(ok)).toBe(true);
  });
  it("mark-to-market without its bundle: suppressed", () => {
    expect(relativeFiguresShown({ ...ok, basis: "mark_to_market", mtmBundlePresent: false })).toBe(false);
    expect(relativeFiguresShown({ ...ok, basis: "mark_to_market" })).toBe(true);
  });
  it("smoothed without its bundle: suppressed", () => {
    expect(relativeFiguresShown({ ...ok, basis: "smoothed_mtm", smoothedBundlePresent: false })).toBe(false);
    expect(relativeFiguresShown({ ...ok, basis: "smoothed_mtm" })).toBe(true);
  });
  it("a withheld headline at full history with no leverage: dashed", () => {
    expect(relativeFiguresShown({ ...ok, headlineWithheld: true })).toBe(false);
  });
  it("the same withhold inside a selected range: shown unless the range itself is withheld", () => {
    expect(relativeFiguresShown({ ...ok, headlineWithheld: true, selected: true })).toBe(true);
    expect(relativeFiguresShown({ ...ok, headlineWithheld: true, selected: true, rangeWithheld: true })).toBe(false);
  });
  it("leverage applied: the withhold does not dash them", () => {
    expect(relativeFiguresShown({ ...ok, headlineWithheld: true, leverageApplied: true })).toBe(true);
  });
});
