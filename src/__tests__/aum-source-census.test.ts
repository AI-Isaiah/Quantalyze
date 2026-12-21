// @vitest-environment node
/**
 * Phase 289 plan 05 (EXPO-02, BAUM-01; threat T-289-13) - the AUM sources never read the
 * holdings sum.
 *
 * THE PROPERTY. The AUM figure, a strategy's capital and a key's balance are capital:
 * the accepted curve's last point and the compose's per-key terminals. The holdings rows
 * are positions, and `bookEquityUsd` / `holdingEquityContribution` sum them, derivative
 * rows included. A file that presents AUM must never call either, in any state.
 * (Plan 289-12 deleted `bookEquityUsd`; its name stays forbidden so a re-added copy
 * is caught, and the matcher's non-vacuity is proved on `holdingEquityContribution`.)
 *
 * This census counts both names in the comment-stripped source of the files that present
 * AUM (S1, the glance; the breakdown reader; S9, the Exchanges key row) and requires 0.
 * A later 289 plan that adds a file presenting AUM (S2, S3) appends it to `AUM_SOURCES`
 * with its anchor.
 *
 * WHAT IT DOES NOT PROVE. A string count cannot see an alias, a re-export or a holdings
 * sum written out by hand. The behaviour proof is the glance's refused-state arm, which
 * renders a holdings sum next to a refused curve and requires the figure to stay a dash.
 *
 * ORACLE INDEPENDENCE. The names, the files, the anchors and the floor are typed here.
 * The only production import is the comment stripper.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripCommentsPreserveLines } from "@/lib/source-scan";

const ROOT = process.cwd();

const FORBIDDEN = ["bookEquityUsd", "holdingEquityContribution"] as const;

const AUM_SOURCES: ReadonlyArray<{ path: string; anchor: string }> = [
  {
    path: "src/app/(dashboard)/allocations/components/GlancePanel.tsx",
    anchor: "export function GlancePanel",
  },
  {
    path: "src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx",
    anchor: "export function AumByStrategyTable",
  },
  { path: "src/lib/aum-breakdown.ts", anchor: "export function readKeyTerminals" },
  {
    path: "src/components/exchanges/AllocatorExchangeManager.tsx",
    anchor: "export function AllocatorExchangeManager",
  },
];

/** A file that DOES define a holdings-sum function: the matcher must see it, or the zeros above mean nothing. */
const DEFINER = {
  path: "src/lib/holding-equity.ts",
  anchor: "export function holdingEquityContribution",
};

function read(path: string): string {
  const full = join(ROOT, path);
  expect(existsSync(full), `${path} must exist`).toBe(true);
  return readFileSync(full, "utf8");
}

function count(name: string, source: string): number {
  return (source.match(new RegExp(`\\b${name}\\b`, "g")) ?? []).length;
}

describe("289 EXPO-02: no AUM source reads the holdings sum", () => {
  it.each(AUM_SOURCES)("$path names neither holdings-sum function in code", ({ path, anchor }) => {
    const raw = read(path);
    expect(raw.length, `${path} is empty`).toBeGreaterThan(0);
    expect(raw, `${path} lost its anchor`).toContain(anchor);
    const code = stripCommentsPreserveLines(raw, "ts");
    for (const name of FORBIDDEN) {
      expect(count(name, code), `${path} names ${name} in code (EXPO-02)`).toBe(0);
    }
  });

  it("is not vacuous: the matcher sees the definer, and sees a use that a comment does not hide", () => {
    const definer = read(DEFINER.path);
    expect(definer).toContain(DEFINER.anchor);
    expect(count("holdingEquityContribution", stripCommentsPreserveLines(definer, "ts"))).toBeGreaterThan(0);
    const synthetic = "// bookEquityUsd in a comment\nconst x = bookEquityUsd(rows);\n";
    expect(count("bookEquityUsd", stripCommentsPreserveLines(synthetic, "ts"))).toBe(1);
    const aliased = "import { bookEquityUsd as f } from './book-figures';\n";
    expect(count("bookEquityUsd", stripCommentsPreserveLines(aliased, "ts"))).toBe(1);
  });
});
