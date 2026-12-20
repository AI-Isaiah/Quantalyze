/**
 * Phase 297 (DOLLARREAD) plan 10 - the TS half of the one-rule pin: `canViewAum` against the SQL
 * gate's PARITY-TABLE.
 *
 * ONE LITERAL TABLE, TWO CONSUMERS. `supabase/tests/test_read_strategy_dollar_figures.sql` carries a
 * literal oracle between the lines `-- PARITY-TABLE BEGIN` and `-- PARITY-TABLE END`: every role (3) x
 * allocator status (3) x manager status (3) x is_admin (2) combination, with whether that persona is
 * ADMITTED to a published strategy owned by somebody else. The SQL gate's PARITY arm runs the
 * function `read_strategy_dollar_figures` against each row; this test runs `canViewAum` (the app's
 * copy of the same rule, which does not delegate to the function) against the same rows. The rule is
 * written twice, so a change to the SQL predicate, to the TS rule (`canViewAum` / `isProfileApproved`)
 * or to the table ALONE goes RED in one of the two files.
 *
 * The owner short-circuit (a viewer who owns the strategy is always admitted) is OUTSIDE the table:
 * the SQL arm's strategy has a separate owner, and this test passes a viewer that is not the owner.
 *
 * ROW FORMAT, fixed by plan 03 and parsed here: between the two marker lines, each data line is
 *   ('<role>', '<allocator_status>', '<manager_status>', <is_admin>, <admitted>)
 * with a trailing comma on every line but the last. A missing marker, a marker present more than
 * once, a line that does not parse, a count other than 54, a duplicate combination or an admitted
 * count other than 22 FAILS by name, so an emptied or truncated table can never read as a pass.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import { join, resolve } from "path";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn(), shouldCaptureNow: vi.fn(() => true) }));

import { canViewAum } from "./viewer-aum";

const GATE_PATH = join(resolve(__dirname, "..", "..", ".."), "supabase", "tests", "test_read_strategy_dollar_figures.sql");
const BEGIN = "-- PARITY-TABLE BEGIN";
const END = "-- PARITY-TABLE END";
const EXPECTED_ROWS = 54;
const EXPECTED_ADMITTED = 22;

type ParityRow = { role: string; allocator: string; manager: string; admin: boolean; admitted: boolean };

const ROW = /^\('(manager|allocator|both)', '(newbie|pending|verified)', '(newbie|pending|verified)', (true|false), (true|false)\),?$/;

/** The rows between the two marker lines. Every structural defect throws a message naming it. */
function parseParityTable(sql: string): ParityRow[] {
  const lines = sql.split(/\r?\n/);
  const begins = lines.flatMap((l, i) => (l === BEGIN ? [i] : []));
  const ends = lines.flatMap((l, i) => (l === END ? [i] : []));
  if (begins.length !== 1) throw new Error(`the line \`${BEGIN}\` must appear exactly once, found ${begins.length}`);
  if (ends.length !== 1) throw new Error(`the line \`${END}\` must appear exactly once, found ${ends.length}`);
  if (ends[0] <= begins[0]) throw new Error(`\`${END}\` does not come after \`${BEGIN}\``);
  const rows: ParityRow[] = [];
  for (let i = begins[0] + 1; i < ends[0]; i++) {
    const m = ROW.exec(lines[i]);
    if (!m) throw new Error(`PARITY-TABLE line ${i + 1} does not parse as a row: ${lines[i]}`);
    rows.push({ role: m[1], allocator: m[2], manager: m[3], admin: m[4] === "true", admitted: m[5] === "true" });
  }
  const seen = new Set<string>();
  for (const r of rows) {
    const key = `${r.role}|${r.allocator}|${r.manager}|${r.admin}`;
    if (seen.has(key)) throw new Error(`PARITY-TABLE holds the combination ${key} twice`);
    seen.add(key);
  }
  if (rows.length !== EXPECTED_ROWS) throw new Error(`PARITY-TABLE holds ${rows.length} rows, expected ${EXPECTED_ROWS}`);
  const admitted = rows.filter((r) => r.admitted).length;
  if (admitted !== EXPECTED_ADMITTED) throw new Error(`PARITY-TABLE admits ${admitted} rows, expected ${EXPECTED_ADMITTED}`);
  return rows;
}

const VIEWER = "51a10001-0000-4000-8000-0000000000a1";
const OWNER = "51a10001-0000-4000-8000-0000000000b2";

/** A client that serves ONLY the viewer's `profiles` row (the shape `viewer-aum.test.ts` uses). */
function clientServing(profile: { role: string; allocator_status: string; manager_status: string; is_admin: boolean }): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: profile, error: null }),
  };
  return {
    from: (table: string) => {
      if (table !== "profiles") throw new Error(`unexpected table ${table}`);
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe("297 parity: the parser fails loud on a broken table", () => {
  const good = [BEGIN, "('manager', 'newbie', 'newbie', false, false)", END].join("\n");

  it("a structurally valid block with the wrong row count fails", () => {
    expect(() => parseParityTable(good)).toThrow(/holds 1 rows, expected 54/);
  });
  it("a missing BEGIN marker, a missing END marker and a doubled marker each fail", () => {
    expect(() => parseParityTable(good.replace(BEGIN, "-- nothing"))).toThrow(/exactly once, found 0/);
    expect(() => parseParityTable(good.replace(END, "-- nothing"))).toThrow(/exactly once, found 0/);
    expect(() => parseParityTable(`${good}\n${BEGIN}`)).toThrow(/exactly once, found 2/);
  });
  it("a line that does not parse, and a duplicated combination, fail", () => {
    expect(() => parseParityTable([BEGIN, "('manager', 'newbie', 'newbie', false)", END].join("\n"))).toThrow(/does not parse/);
    expect(() =>
      parseParityTable([BEGIN, "('manager', 'newbie', 'newbie', false, false),", "('manager', 'newbie', 'newbie', false, true)", END].join("\n")),
    ).toThrow(/twice/);
  });
});

describe("297 parity: canViewAum answers every row of the SQL gate's PARITY-TABLE", () => {
  // parsed inside each case, so a broken table is a named FAILED test, never a suite that does not collect
  const load = (): ParityRow[] => parseParityTable(readFileSync(GATE_PATH, "utf8"));

  it("the gate file holds 54 unique rows with 22 admitted", () => {
    const rows = load();
    expect(rows).toHaveLength(EXPECTED_ROWS);
    expect(rows.filter((r) => r.admitted)).toHaveLength(EXPECTED_ADMITTED);
  });

  it("every combination of role x allocator status x manager status x is_admin is present", () => {
    const rows = load();
    const keys = new Set(rows.map((r) => `${r.role}|${r.allocator}|${r.manager}|${r.admin}`));
    for (const role of ["manager", "allocator", "both"])
      for (const a of ["newbie", "pending", "verified"])
        for (const m of ["newbie", "pending", "verified"])
          for (const admin of [false, true]) expect(keys.has(`${role}|${a}|${m}|${admin}`), `missing ${role}/${a}/${m}/${admin}`).toBe(true);
  });

  it("canViewAum returns exactly the table's `admitted` for a viewer who is not the owner", async () => {
    const rows = load();
    const mismatches: string[] = [];
    for (const r of rows) {
      const got = await canViewAum(
        clientServing({ role: r.role, allocator_status: r.allocator, manager_status: r.manager, is_admin: r.admin }),
        VIEWER,
        OWNER,
      );
      if (got !== r.admitted) {
        mismatches.push(`(${r.role}, ${r.allocator}, ${r.manager}, is_admin=${r.admin}): the table says admitted=${r.admitted}, canViewAum answered ${got}`);
      }
    }
    expect(mismatches, `the TS rule and the SQL gate's literal table disagree:\n  ${mismatches.join("\n  ")}`).toEqual([]);
  });

  it("the owner short-circuit is outside the table: the owner is admitted with a profile the table refuses", async () => {
    const rows = load();
    const refused = rows.find((r) => !r.admitted);
    expect(refused, "the table has no refused row").toBeDefined();
    const got = await canViewAum(
      clientServing({ role: refused!.role, allocator_status: refused!.allocator, manager_status: refused!.manager, is_admin: refused!.admin }),
      OWNER,
      OWNER,
    );
    expect(got).toBe(true);
  });
});
