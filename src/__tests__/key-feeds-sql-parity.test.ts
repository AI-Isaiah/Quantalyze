/**
 * Phase 294 KEYREMOVAL (KEY-03) plan 12 - the TS half of the one-predicate pin: `GET /api/keys/feeds`
 * against the SQL gate's PARITY-TABLE.
 *
 * ONE LITERAL TABLE, TWO CONSUMERS. `supabase/tests/test_key_lifecycle_tombstone.sql` carries a literal
 * oracle between the lines `-- PARITY-TABLE BEGIN` and `-- PARITY-TABLE END`: for one key, a single-key
 * link in some strategy status (or none) and a composite membership in some status (or none), with
 * whether the key is LINKED. The SQL arm KD-PREDICATE-PARITY runs `_api_key_feeds_strategy` (what
 * `delete_allocator_api_key` refuses on) against each row; this test runs the route the removal dialog
 * reads against the same rows. The rule is written twice, so a change to the SQL predicate, to the route
 * or to the table ALONE goes RED in one of the two files.
 *
 * ROW FORMAT, fixed by the gate's header and parsed here: between the two marker lines, each line is
 *   ('<case_id>', '<single_status>', '<member_status>', <linked>)
 * with `none` meaning no link of that kind and a trailing comma on every line but the last. A missing
 * marker, a marker present more than once, a line that does not parse, a row count other than 13 or a
 * duplicate case id FAILS by name, so an emptied or truncated table can never read as a pass.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const KEY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";

/** The rows the current case implies, per table. */
const STATE = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>> }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: "00000000-0000-4000-8000-000000000001" } },
        error: null,
      }),
    },
  }),
}));

// The fake admin client APPLIES the route's filters to the seeded rows, and knows only `eq` and `in`:
// any other filter is a TypeError, never silently ignored. A dotted column (`strategies.status`) reads
// the embed and drops the row, which is PostgREST's `!inner` behaviour.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let rows = STATE.tables[table];
      if (!rows) throw new Error(`unexpected admin from(${table})`);
      const at = (row: Record<string, unknown>, column: string) =>
        column.split(".").reduce<unknown>((v, part) => (v as Record<string, unknown> | undefined)?.[part], row);
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => at(row, column) === value);
          return chain;
        },
        in: (column: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(at(row, column)));
          return chain;
        },
        then: (onFulfilled: (v: unknown) => unknown, onRejected: (e: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(onFulfilled, onRejected),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/ratelimit", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/ratelimit")>();
  return {
    userActionLimiter: null,
    checkLimit: async () => ({ success: true }),
    rateLimitDenyJson: actual.rateLimitDenyJson,
    isRateLimitMisconfigured: actual.isRateLimitMisconfigured,
  };
});

vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));

import { GET } from "@/app/api/keys/feeds/route";

const GATE_PATH = join(resolve(__dirname, "..", ".."), "supabase", "tests", "test_key_lifecycle_tombstone.sql");
const BEGIN = "-- PARITY-TABLE BEGIN";
const END = "-- PARITY-TABLE END";
const EXPECTED_ROWS = 13;

type ParityRow = { caseId: string; single: string; member: string; linked: boolean };

const STATUS = "(draft|pending_review|published|archived|private|none)";
const ROW = new RegExp(`^\\('([a-z_]+)', '${STATUS}', '${STATUS}', (true|false)\\),?$`);

/** The rows between the two marker lines. Every structural defect throws a message naming it. */
function parseParityTable(sql: string): ParityRow[] {
  // Trimmed: the gate holds the table indented inside its DO block.
  const lines = sql.split(/\r?\n/).map((l) => l.trim());
  const begins = lines.flatMap((l, i) => (l === BEGIN ? [i] : []));
  const ends = lines.flatMap((l, i) => (l === END ? [i] : []));
  if (begins.length !== 1) throw new Error(`the line \`${BEGIN}\` must appear exactly once, found ${begins.length}`);
  if (ends.length !== 1) throw new Error(`the line \`${END}\` must appear exactly once, found ${ends.length}`);
  if (ends[0] <= begins[0]) throw new Error(`\`${END}\` does not come after \`${BEGIN}\``);
  const rows: ParityRow[] = [];
  for (let i = begins[0] + 1; i < ends[0]; i++) {
    const m = ROW.exec(lines[i]);
    if (!m) throw new Error(`PARITY-TABLE line ${i + 1} does not parse as a row: ${lines[i]}`);
    rows.push({ caseId: m[1], single: m[2], member: m[3], linked: m[4] === "true" });
  }
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.caseId)) throw new Error(`PARITY-TABLE holds the case id ${r.caseId} twice`);
    seen.add(r.caseId);
  }
  if (rows.length !== EXPECTED_ROWS) throw new Error(`PARITY-TABLE holds ${rows.length} rows, expected ${EXPECTED_ROWS}`);
  return rows;
}

/** The database a case describes: one owned key, its single link and its composite membership. */
function seed({ single, member }: ParityRow): void {
  const strategy = (id: string, status: string, apiKeyId: string | null) => ({
    id,
    name: `Synthetic ${id}`,
    status,
    user_id: OWNER_ID,
    api_key_id: apiKeyId,
  });
  const singleRows = single === "none" ? [] : [strategy("s-single", single, KEY_ID)];
  const composite = member === "none" ? null : strategy("s-composite", member, null);
  STATE.tables = {
    api_keys: [{ id: KEY_ID, user_id: OWNER_ID }],
    strategies: composite ? [...singleRows, composite] : singleRows,
    strategy_keys: composite
      ? [{ api_key_id: KEY_ID, strategy_id: composite.id, strategies: composite }]
      : [],
  };
}

async function routeSaysLinked(row: ParityRow): Promise<boolean> {
  seed(row);
  const res = await GET(new NextRequest("http://localhost:3000/api/keys/feeds"));
  if (res.status !== 200) throw new Error(`${row.caseId}: the route answered ${res.status}`);
  const { feeds } = (await res.json()) as { feeds: Record<string, unknown[]> };
  if (!feeds[KEY_ID]) throw new Error(`${row.caseId}: the seeded key is missing from \`feeds\``);
  return feeds[KEY_ID].length > 0;
}

describe("294 parity: the parser fails loud on a broken table", () => {
  const line = "('neither', 'none', 'none', false)";
  const good = [`  ${BEGIN}`, `  ${line}`, `  ${END}`].join("\n");

  it("a structurally valid block with the wrong row count fails", () => {
    expect(() => parseParityTable(good)).toThrow(/holds 1 rows, expected 13/);
  });
  it("a missing BEGIN marker, a missing END marker and a doubled marker each fail", () => {
    expect(() => parseParityTable(good.replace(BEGIN, "-- nothing"))).toThrow(/exactly once, found 0/);
    expect(() => parseParityTable(good.replace(END, "-- nothing"))).toThrow(/exactly once, found 0/);
    expect(() => parseParityTable(`${good}\n${BEGIN}`)).toThrow(/exactly once, found 2/);
  });
  it("a line that does not parse, and a duplicated case id, fail", () => {
    expect(() => parseParityTable(good.replace(line, "('neither', 'none', false)"))).toThrow(/does not parse/);
    expect(() => parseParityTable(good.replace(line, `${line},\n${line}`))).toThrow(/case id neither twice/);
  });
});

describe("294 parity: GET /api/keys/feeds answers every row of the SQL gate's PARITY-TABLE", () => {
  // Parsed inside the case, so a broken table is a named FAILED test, never a suite that does not collect.
  it("lists a feed for a key exactly where the table says it is linked", async () => {
    const rows = parseParityTable(readFileSync(GATE_PATH, "utf8"));
    const mismatches: string[] = [];
    for (const row of rows) {
      const got = await routeSaysLinked(row);
      if (got !== row.linked) {
        mismatches.push(`${row.caseId}: the table says linked=${row.linked}, the route answered ${got}`);
      }
    }
    expect(mismatches, `the feeds route and the SQL gate's literal table disagree:\n  ${mismatches.join("\n  ")}`).toEqual([]);
  });
});
