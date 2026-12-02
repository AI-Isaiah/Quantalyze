/**
 * Phase 248 SQLGATES2, SQLG-05: an applied migration is never edited, and the
 * correction to its known defect is findable from a register.
 *
 * THE DEFECT THIS CLOSES (TODOS `[164.7-MIGRATION-COMMENT-DRIFT]`, now deleted).
 * Applied migration 20260907130000 carries a VAC-04 acknowledgement block that
 * contradicts its own masthead, and a comment-strip note that names one
 * direction where there are two. Its row is in the ledger on PROD and on shared
 * TEST, so it cannot be rewritten. Applied migration 20260911130000 already
 * carries both corrections under one heading. What was missing: a pointer from
 * the first to the second, and anything that stops the applied file being
 * "tidied" in place.
 *
 * THE VEHICLE (CONTEXT SQLG-05, rated costly, founder-ruled): NO new migration,
 * because a migration auto-applies to PROD with no human stop. Instead, this pin
 * plus `docs/migration-forward-corrections.md`. A CLI plan reading taken in this
 * phase showed why the pin is needed: `supabase db push --dry-run` reads a
 * comment-only edit of an applied file as "Remote database is up to date", so
 * no plan-level check would notice the edit.
 *
 * WHAT IT CANNOT SEE: it pins ONE applied file's bytes (20260907130000) and the
 * anchors of its corrector. It does not pin every applied migration, and a
 * defect nobody registered is not in the register.
 *
 * Every predicate takes bytes or text, so `calibrate` can run it on an in-memory
 * mutant. This file never writes to an applied file.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const APPLIED =
  "supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql";
/** sha256 of the applied file's bytes as they stood when this pin was written. */
const APPLIED_SHA256 =
  "110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3";
const CORRECTOR =
  "supabase/migrations/20260911130000_ledger_fanout_grantees_and_dormancy.sql";
const REGISTER = "docs/migration-forward-corrections.md";

/** The four anchors, after `norm`: the corrector's heading and its two numbered items. */
const ANCHORS = [
  "TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE",
  "1. ITS VAC-04 BLOCK CONTRADICTS ITS OWN MASTHEAD.",
  "2. ITS COMMENT-STRIP RESIDUAL NAMES ONE DIRECTION WHERE THERE ARE TWO.",
  "its check 6 is absence",
];

function read(rel: string): Buffer {
  return readFileSync(join(REPO_ROOT, rel));
}

/** Strip each line's leading whitespace, `--` and one optional space, then collapse whitespace. */
function norm(s: string): string {
  return s
    .split("\n")
    .map((l) => l.replace(/^\s*--\s?/, ""))
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The applied file is byte-identical to the one that applied. */
function appliedHashMatches(bytes: Buffer): boolean {
  return sha256(bytes) === APPLIED_SHA256;
}

/** The corrector still carries every anchor, in normalised form. */
function correctorCarriesAnchors(text: string): boolean {
  const n = norm(text);
  return ANCHORS.every((a) => n.includes(collapse(a)));
}

interface RegisterRow {
  applied: string;
  corrector: string;
  anchor: string;
  pin: string;
}

function firstBacktick(cell: string): string {
  const m = cell.match(/`([^`]+)`/);
  return m ? m[1] : "";
}

/**
 * Parse the register table: header `| Applied migration | ...`, then one row per correction.
 * A row without exactly five cells is not skipped: its line is pushed onto `malformed`.
 */
function parseRegister(md: string, malformed: string[] = []): RegisterRow[] {
  const lines = md.split("\n");
  const start = lines.findIndex((l) =>
    /^\|\s*Applied migration\s*\|\s*Defect\s*\|\s*Corrected in\s*\|\s*Anchor\s*\|\s*Pin\s*\|\s*$/.test(
      l,
    ),
  );
  if (start < 0) return [];
  const rows: RegisterRow[] = [];
  for (const l of lines.slice(start + 2)) {
    if (!l.trim().startsWith("|")) break;
    const cells = l.trim().replace(/^\||\|$/g, "").split("|");
    if (cells.length !== 5) {
      malformed.push(l);
      continue;
    }
    rows.push({
      applied: firstBacktick(cells[0]),
      corrector: firstBacktick(cells[2]),
      anchor: firstBacktick(cells[3]),
      pin: firstBacktick(cells[4]),
    });
  }
  return rows;
}

/** Every table row of the register has exactly five cells. */
function registerHasNoMalformedRow(md: string): boolean {
  const malformed: string[] = [];
  parseRegister(md, malformed);
  return malformed.length === 0;
}

/** Every row's files exist and its corrector carries its anchor (by normalised text). */
function registerConsistent(
  rows: RegisterRow[],
  readText: (rel: string) => string | null,
): boolean {
  if (rows.length === 0) return false;
  return rows.every((r) => {
    if (!r.applied || !r.corrector || !r.anchor || !r.pin) return false;
    if (readText(r.applied) === null || readText(r.pin) === null) return false;
    const corrector = readText(r.corrector);
    if (corrector === null) return false;
    return norm(corrector).includes(collapse(r.anchor));
  });
}

/** The row this pin exists for is present. */
function hasTheRow(rows: RegisterRow[]): boolean {
  return rows.some(
    (r) =>
      r.applied === APPLIED &&
      r.corrector === CORRECTOR &&
      r.pin === "src/__tests__/applied-migration-forward-corrections.test.ts",
  );
}

function readTextOrNull(rel: string): string | null {
  const p = join(REPO_ROOT, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}

function calibrate<T>(
  label: string,
  real: T,
  mutate: (v: T) => T,
  predicate: (v: T) => boolean,
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): void {
  const mutant = mutate(real);
  expect(
    same(mutant, real),
    `CALIBRATION ${label}: the mutation produced an identical value, so the twin proves nothing`,
  ).toBe(false);
  expect(predicate(real), `${label}: the predicate is FALSE on the real input`).toBe(
    true,
  );
  expect(
    predicate(mutant),
    `CALIBRATION ${label}: the predicate did NOT flip on the mutant, so it cannot fail and is not evidence`,
  ).toBe(false);
}

describe("applied migration 20260907130000 is history", () => {
  it("is byte-identical to the file that applied (an applied migration is never edited)", () => {
    const bytes = read(APPLIED);
    expect(
      appliedHashMatches(bytes),
      `${APPLIED} hashes to ${sha256(bytes)}, expected ${APPLIED_SHA256}. An applied migration is never edited in place, not even comment-only: its row is in the ledger on PROD and TEST. A correction is carried by a LATER migration and recorded in ${REGISTER}.`,
    ).toBe(true);
  });

  it("20260911130000 still carries both corrections", () => {
    const text = read(CORRECTOR).toString("utf8");
    expect(
      correctorCarriesAnchors(text),
      `${CORRECTOR} no longer carries all four anchors ${JSON.stringify(ANCHORS)}. The correction of ${APPLIED} lives there; moving or rewording it orphans the register.`,
    ).toBe(true);
  });
});

describe("the forward-corrections register", () => {
  const md = readFileSync(join(REPO_ROOT, REGISTER), "utf8");
  const malformed: string[] = [];
  const rows = parseRegister(md, malformed);

  it("lives outside the migrations push trigger", () => {
    expect(REGISTER.startsWith("supabase/migrations/")).toBe(false);
  });

  it("has no malformed row (a row without exactly five cells is not silently skipped)", () => {
    expect(malformed).toEqual([]);
  });

  it("is consistent: every row's files exist and its corrector carries its anchor", () => {
    expect(registerConsistent(rows, readTextOrNull)).toBe(true);
  });

  it("maps 20260907130000 to its corrector 20260911130000", () => {
    expect(hasTheRow(rows)).toBe(true);
  });
});

describe("calibration: each predicate can fail", () => {
  const md = readFileSync(join(REPO_ROOT, REGISTER), "utf8");

  it("one flipped byte of the applied file breaks the byte pin", () => {
    calibrate(
      "applied byte flip",
      read(APPLIED),
      (b) => {
        const m = Buffer.from(b);
        m[0] = m[0] ^ 0x01;
        return m;
      },
      appliedHashMatches,
      (a, b) => a.equals(b),
    );
  });

  it("one deleted anchor breaks the corrections pin", () => {
    calibrate(
      "anchor deleted",
      read(CORRECTOR).toString("utf8"),
      (t) => t.replace("its check 6 is absence", "its check 6 is gone"),
      correctorCarriesAnchors,
    );
  });

  it("a corrector path changed to a missing file breaks the register", () => {
    calibrate(
      "corrector path",
      parseRegister(md),
      (rows) =>
        rows.map((r) => ({
          ...r,
          corrector: "supabase/migrations/99990101000000_does_not_exist.sql",
        })),
      (rows) => registerConsistent(rows, readTextOrNull),
      (a, b) => JSON.stringify(a) === JSON.stringify(b),
    );
  });

  it("a table row with the wrong cell count breaks the malformed-row check", () => {
    calibrate(
      "malformed row",
      md,
      (t) => t.replace("\n|---|---|---|---|---|\n", "\n|---|---|---|---|---|\n| stray | cells |\n"),
      registerHasNoMalformedRow,
    );
  });

  it("the 20260907130000 row deleted breaks the row presence", () => {
    calibrate(
      "row deleted",
      parseRegister(md),
      () => [],
      hasTheRow,
      (a, b) => JSON.stringify(a) === JSON.stringify(b),
    );
  });
});
