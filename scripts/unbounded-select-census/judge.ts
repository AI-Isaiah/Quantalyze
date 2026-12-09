/**
 * Phase 277 plan 01 (DEBT-04): the unbounded-select census JUDGE. Pure functions, no I/O.
 *
 * `scan.ts` finds the sites, `judge.ts` compares them with the tracked rows that account for them.
 * The TS gate reads the 7-field row format defined by `parseRows` from `ledger-ts.txt`, and that
 * ledger is the ONLY thing that accounts for a finding: a chain is bounded by syntax or it has a
 * reviewed row, and no other file excuses it.
 *
 * ROW FORMAT. One row per line, exactly 7 TAB-separated fields:
 *   layer <TAB> file <TAB> table <TAB> function <TAB> ordinal <TAB> class <TAB> # note
 * Blank lines and lines starting `#` are comments. A ledger records `ENTRY_COUNT: <n>` in a comment
 * line, and `n` must equal its row count, so a silent bulk deletion of rows is still a red. The
 * count is NOT a ratchet: the ledger may grow, and a new row carries a reviewed reason in its diff.
 *
 * PROBLEM PREFIXES (greppable in a RED line): UNACCOUNTED, STALE ledger row, UNKNOWN CLASS,
 * MALFORMED line <n>, ENTRY_COUNT, NOT LEDGERABLE, VACUOUS, RESIDUAL. A finding verdict (`UNBOUNDED`,
 * `LIMIT_OVER_CAP`) written in the class column is an UNKNOWN CLASS: it is not one of the nine.
 */
import type { Residual, SelectSite } from "./scan";
import { REMEDIES, TIME_DRIVEN_TABLES, isValidClass } from "./policy";

export interface Row {
  layer: "ts" | "py";
  file: string;
  table: string;
  fn: string;
  ordinal: number;
  /** One of the nine ledger classes (`UK`, `PS`, ...). */
  token: string;
  note: string;
  /** 1-based line in the file the row was read from. */
  lineNo: number;
}

export interface ParsedRows {
  /** Structurally valid rows with a valid class. Only these can account for a finding. */
  rows: Row[];
  /** Problem strings for a malformed row or an unknown class, each with its line number. */
  malformed: string[];
  /** `n` from a comment line carrying `ENTRY_COUNT: <n>`, or null when none does. */
  recordedCount: number | null;
  /** Non-comment, non-blank lines, valid or not: what ENTRY_COUNT is compared with. */
  dataLines: number;
}

const rowText = (r: Row): string => `${r.file} ${r.table} ${r.fn}#${r.ordinal} ${r.token} (line ${r.lineNo})`;
const keyOf = (file: string, table: string, fn: string, ordinal: number): string =>
  [file, table, fn, ordinal].join("\u0000");

/** Parse the ledger text. Never throws: every fault is a problem string with a line number. */
export function parseRows(text: string): ParsedRows {
  const out: ParsedRows = { rows: [], malformed: [], recordedCount: null, dataLines: 0 };
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    if (/^[\t ]*$/.test(raw)) continue;
    if (/^[\t ]*#/.test(raw)) {
      const pinned = /ENTRY_COUNT[ =:]+([0-9]+)/.exec(raw);
      if (pinned && out.recordedCount === null) out.recordedCount = Number(pinned[1]);
      continue;
    }
    out.dataLines++;
    const f = raw.split("\t");
    if (f.length !== 7) {
      out.malformed.push(`MALFORMED line ${lineNo}: expected exactly 7 TAB-separated fields, found ${f.length}`);
      continue;
    }
    const [layer, file, table, fn, ordinal, token, note] = f;
    if (layer !== "ts" && layer !== "py") {
      out.malformed.push(`MALFORMED line ${lineNo}: layer "${layer.slice(0, 20)}" is not ts or py`);
      continue;
    }
    if (file === "" || table === "" || fn === "") {
      out.malformed.push(`MALFORMED line ${lineNo}: file, table and function must be non-empty`);
      continue;
    }
    if (!/^[1-9][0-9]*$/.test(ordinal)) {
      out.malformed.push(`MALFORMED line ${lineNo}: ordinal "${ordinal.slice(0, 20)}" is not a positive integer`);
      continue;
    }
    if (!note.startsWith("# ") || note.slice(2).trim().length === 0) {
      out.malformed.push(`MALFORMED line ${lineNo}: the note must start "# " and say something`);
      continue;
    }
    if (!isValidClass(token)) {
      out.malformed.push(`UNKNOWN CLASS ${token.slice(0, 40)} (line ${lineNo}): ${file} ${table} ${fn}#${ordinal}`);
      continue;
    }
    out.rows.push({ layer, file, table, fn, ordinal: Number(ordinal), token, note, lineNo });
  }
  return out;
}

/** The findings that need accounting for; accepted chains never do. */
const needsAccount = (s: SelectSite): boolean => s.kind === "UNBOUNDED" || s.kind === "LIMIT_OVER_CAP";

/**
 * Compare findings with the ledger rows that account for them. Each row consumes ONE finding with
 * the same (file, table, function, ordinal) key. A finding no row consumed is UNACCOUNTED.
 */
export function judge(findings: readonly SelectSite[], ledgerRows: readonly Row[], layer: "ts" | "py"): string[] {
  const pool = findings.filter(needsAccount);
  const take = (row: Row, kind: SelectSite["kind"]): boolean => {
    const k = keyOf(row.file, row.table, row.fn, row.ordinal);
    const i = pool.findIndex((s) => s.kind === kind && keyOf(s.file, s.table, s.fn, s.ordinal) === k);
    if (i < 0) return false;
    pool.splice(i, 1);
    return true;
  };
  const problems: string[] = [];
  for (const row of ledgerRows) {
    if (row.layer !== layer) {
      problems.push(`MALFORMED line ${row.lineNo}: layer "${row.layer}" does not match the ${layer} gate: ${rowText(row)}`);
    }
  }
  // A ledger row accounts for an UNBOUNDED finding only. A LIMIT_OVER_CAP finding is a defect that
  // is fixed, so a ledger row keyed at one is named and the finding stays unaccounted. A `PS` row
  // on a table with a time-driven writer is refused the same way: PS claims "bounded by human
  // usage", and a cron or sync adds rows with no human action, so the finding stays unaccounted.
  for (const row of ledgerRows) {
    if (row.token === "PS" && TIME_DRIVEN_TABLES.has(row.table)) {
      problems.push(
        `NOT LEDGERABLE ${rowText(row)}: PS is refused for ${row.table}, a table with a time-driven writer; ` +
          "its rows grow with time, so the read is fixed, never ledgered",
      );
      continue;
    }
    if (take(row, "UNBOUNDED")) continue;
    const overCap = pool.some((s) => s.kind === "LIMIT_OVER_CAP" && keyOf(s.file, s.table, s.fn, s.ordinal) === keyOf(row.file, row.table, row.fn, row.ordinal));
    problems.push(overCap ? `NOT LEDGERABLE ${rowText(row)}: a limit above the cap is fixed, never ledgered` : `STALE ledger row ${rowText(row)}`);
  }
  for (const s of pool) {
    problems.push(`UNACCOUNTED ${s.file}:${s.line} ${s.table} ${s.fn}#${s.ordinal} ${s.kind} — ${REMEDIES}`);
  }
  return problems.sort();
}

/** ENTRY_COUNT must be present in the ledger and equal its row count. */
export function checkEntryCount(parsed: ParsedRows): string[] {
  if (parsed.recordedCount === null) return ["ENTRY_COUNT absent: a ledger records `ENTRY_COUNT: <n>` in a comment line"];
  if (parsed.recordedCount !== parsed.dataLines) {
    return [`ENTRY_COUNT ${parsed.recordedCount} != ${parsed.dataLines} rows`];
  }
  return [];
}

/** A scan that saw too little proves nothing: fail when it read fewer files or chains than the floors. */
export function checkVacuity(
  filesScanned: number,
  candidates: number,
  floors: { files: number; candidates: number },
): string[] {
  const problems: string[] = [];
  if (filesScanned < floors.files) problems.push(`VACUOUS scanned ${filesScanned} files, floor ${floors.files}`);
  if (candidates < floors.candidates) problems.push(`VACUOUS found ${candidates} select candidates, floor ${floors.candidates}`);
  return problems;
}

/**
 * The accepted-but-unjudged limits, pinned. CONTEXT accepts `.limit` and `.range` without a reach
 * check, so a limit at the cap, one the resolver cannot evaluate and one inside a paginator's page
 * factory are reported, not gated. Pinning each count exactly means a NEW one fails until it is
 * looked at and the pin is moved on purpose; the failure names every site of the kind.
 */
export function checkResiduals(sites: readonly SelectSite[], pins: Readonly<Record<Residual, number>>): string[] {
  const problems: string[] = [];
  for (const kind of Object.keys(pins) as Residual[]) {
    const hit = sites.filter((s) => s.residual === kind);
    if (hit.length === pins[kind]) continue;
    const where = hit.map((s) => `${s.file}:${s.line} ${s.table} ${s.fn}#${s.ordinal} rows=${s.limitRows ?? "?"}`).join("; ");
    problems.push(
      `RESIDUAL ${kind} measured ${hit.length}, pinned ${pins[kind]}: ${where}. ` +
        "A limit the gate accepts without judging it: read the new site and resolve it (a literal or a top-level constant) " +
        "or, if it is sound, move the pin in the census test with the reason in the diff",
    );
  }
  return problems;
}

/** Everything the live gate asserts about one layer, in one list: parse faults, count, accounting. */
export function judgeAll(findings: readonly SelectSite[], ledger: ParsedRows, layer: "ts" | "py"): string[] {
  return [...ledger.malformed, ...checkEntryCount(ledger), ...judge(findings, ledger.rows, layer)];
}
