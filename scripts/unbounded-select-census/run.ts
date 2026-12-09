/**
 * Phase 277 plan 01 (DEBT-04): the unbounded-select census report. READ-ONLY.
 *
 *   npx tsx scripts/unbounded-select-census/run.ts              each finding, as a ledger row
 *   npx tsx scripts/unbounded-select-census/run.ts --residuals  also the accepted limits it reports
 *
 * A finding prints in the exact shape of a ledger row with a `<CLASS>` placeholder for you to
 * judge: `ts<TAB>file<TAB>table<TAB>function<TAB>ordinal<TAB><CLASS><TAB># <note>`. A residual
 * prints as `<residual> <file>:<line> <table> <fn>#<ordinal> rows=<n|?>`. Run it from the repo root.
 *
 * The gate decides, this command reports. It writes no file, and that is deliberate (the
 * copy-census D-08 rule): a shipped command that wrote ledger rows would let a change excuse its
 * own hits, and a LIMIT_OVER_CAP finding can never be ledgered at all.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { scanTree, type SelectSite } from "./scan";
import { POLICY } from "./policy";

const ledgerShape = (s: SelectSite): string =>
  ["ts", s.file, s.table, s.fn, String(s.ordinal), "<CLASS>", `# ${s.kind} line ${s.line}`].join("\t");

function main(argv: readonly string[]): number {
  if (!existsSync(join(process.cwd(), "src"))) {
    console.error("run this from the repo root (no src/ directory here)");
    return 2;
  }
  const residuals = argv.includes("--residuals");
  if (argv.some((a) => a !== "--residuals")) {
    console.error("usage: run.ts [--residuals]");
    return 2;
  }
  const sites = scanTree(process.cwd(), POLICY);
  for (const s of sites.filter((x) => x.kind !== "accepted")) console.log(ledgerShape(s));
  if (residuals) {
    for (const s of sites.filter((x) => x.residual)) {
      console.log(`${s.residual} ${s.file}:${s.line} ${s.table} ${s.fn}#${s.ordinal} rows=${s.limitRows ?? "?"}`);
    }
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
