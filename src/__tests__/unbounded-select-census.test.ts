// @vitest-environment node
/**
 * Phase 277 plan 04 (DEBT-04, CONTEXT `### Gate design`) - the unbounded-select census over `src/`.
 *
 * THE PROPERTY. PostgREST answers at most `max_rows` (1000) rows to a read that carries no bound
 * and answers 200 with a partial body, so the rows past the 1000th silently do not exist. Every
 * `.from(t)...select()` chain under `src/` must therefore be bounded by syntax (`.limit`, `.range`,
 * `.single`, `.maybeSingle`, a paginator's page factory, a count with `head: true`, a primary-key
 * `.eq("id", ...)`), or be a reviewed row of `scripts/unbounded-select-census/ledger-ts.txt`
 * (bounded by construction). That ledger is the only file that can excuse a chain. Anything else is
 * a failing test that names the file, line, table and the three remedies.
 *
 * WHAT KEEPS THE LEDGER HONEST. A row consumes exactly one finding with the same (file, table,
 * enclosing function, ordinal) key, so one row cannot cover two chains. A row that matches no
 * finding is STALE and fails, an unknown class excuses nothing, a malformed row excuses nothing,
 * and `ENTRY_COUNT` must equal the row count so a silent bulk deletion is red. A ledger row can
 * never excuse a `LIMIT_OVER_CAP` finding: a limit above 1000 is fixed, not ledgered.
 *
 * ANTI-VACUITY. A census that reads "no findings" because the walk saw nothing must not pass. The
 * walked file count and the select-candidate count (every chain with a `select`, bounded or not)
 * must each reach a floor of 90% of the value measured when the ledger was written (768 files and
 * 390 candidates on 2026-12-07), and the walk must contain three anchor files that held
 * findings when the ledger was written. The residual - limits that resolve to exactly the cap, limits the resolver cannot
 * evaluate, and reads inside a paginator's page factory - is accepted by CONTEXT, printed on
 * every run, and pinned to its measured count so a NEW one fails until it is looked at.
 *
 * ORACLE INDEPENDENCE. The scanner imports nothing from the app, and the bound list, the wrapper
 * allowlist and the cap are typed in `policy.ts`, so a rename in the code cannot make the census
 * pass against itself. This file only counts what `scanTree` returns and compares it with the
 * rows. It never imports from `@/`.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listScannedFiles, scanTree, type SelectSite } from "../../scripts/unbounded-select-census/scan";
import { POLICY } from "../../scripts/unbounded-select-census/policy";
import { checkResiduals, checkVacuity, judgeAll, parseRows, type ParsedRows } from "../../scripts/unbounded-select-census/judge";

const REPO_ROOT = process.cwd();
const CENSUS_DIR = join("scripts", "unbounded-select-census");

/** Measured 2026-12-07 at HEAD: 768 files, 390 candidates. The floors are 90% of those, rounded down. */
const VACUITY_FLOORS = { files: Math.floor(768 * 0.9), candidates: Math.floor(390 * 0.9) };

/**
 * The accepted-but-unjudged limits, measured 2026-12-09 at HEAD and pinned EXACTLY: 6 limits that
 * resolve to the cap, 6 the resolver cannot evaluate and 28 inside a paginator's page factory (26 until review round 1 topic D,
 * which paged the two portfolio_alerts reads: getPortfolioAlerts and getMyAllocationDashboard; 29 since 2026-12-23, D-54: the
 * admin page pages the api_keys read behind the shared-account note).
 * CONTEXT accepts `.limit` and `.range`, so none of them is a finding, but a NEW one is a read
 * nobody has looked at: the test fails, names the site, and the pin moves only with a reviewed
 * reason in the diff. A residual that goes away fails too, so a stale pin is moved down on purpose.
 */
const RESIDUAL_PINS = { "limit-at-cap": 6, "limit-unresolved": 6, paginator: 29 } as const;

/** Files the walk must contain, each one a named candidate or a file with findings of its own. */
const ANCHOR_FILES = ["src/lib/queries.ts", "src/app/api/cron/sync-funding/route.ts", "src/lib/gdpr-export.ts"];

describe("unbounded-select census: src/", () => {
  let walked: string[] = [];
  let sites: SelectSite[] = [];
  let ledger: ParsedRows;

  beforeAll(() => {
    // One walk for the whole file: parsing every source under src/ is the slow step.
    walked = listScannedFiles(REPO_ROOT);
    sites = scanTree(REPO_ROOT, POLICY);
    ledger = parseRows(readFileSync(join(REPO_ROOT, CENSUS_DIR, "ledger-ts.txt"), "utf8"));
  }, 120_000);

  it("accounts for every unbounded chain: a ledger row or a syntactic bound", () => {
    const findings = sites.filter((s) => s.kind !== "accepted");
    const kind = (k: SelectSite["kind"]) => findings.filter((s) => s.kind === k).length;
    console.info(
      `unbounded-select-census: files=${walked.length} candidates=${sites.length} findings=${findings.length} ` +
        `(UNBOUNDED ${kind("UNBOUNDED")}, LIMIT_OVER_CAP ${kind("LIMIT_OVER_CAP")}) ledgerRows=${ledger.rows.length}`,
    );
    expect(judgeAll(sites, ledger, "ts")).toEqual([]);
  });

  it("the scan saw the tree: file and candidate counts reach their floors and the anchor files were walked", () => {
    const residual = (kind: string) => sites.filter((s) => s.residual === kind).length;
    console.info(
      `unbounded-select-census residual (accepted, pinned): limit-at-cap=${residual("limit-at-cap")} ` +
        `limit-unresolved=${residual("limit-unresolved")} paginator=${residual("paginator")}`,
    );
    expect(checkVacuity(walked.length, sites.length, VACUITY_FLOORS)).toEqual([]);
    expect(checkResiduals(sites, RESIDUAL_PINS)).toEqual([]);
    for (const anchor of ANCHOR_FILES) {
      expect(walked, `${anchor} must be in the walked set`).toContain(anchor);
    }
  });
});
