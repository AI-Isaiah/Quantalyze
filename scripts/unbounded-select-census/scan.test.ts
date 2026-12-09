// @vitest-environment node
/**
 * Phase 277 plan 01 (DEBT-04): the unbounded-select census, proven two ways.
 *
 * A scanner that finds nothing reads as "no unbounded read exists", which is exactly the answer a
 * census must not get for free. So every arm is planted both ways: a RED fixture that must be
 * found and a GREEN look-alike that must stay quiet, once through `scanSource` / `judge` directly
 * and, where the walk matters, through `scanTree` over a temporary tree (the `withPlanted` shape
 * of the copy census).
 *
 * The live tree is judged by `src/__tests__/unbounded-select-census.test.ts` (plan 277-04).
 * Nothing here asserts a live count.
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectNumericConsts, listScannedFiles, scanSource, scanTree, type ScanPolicy, type SelectSite } from "./scan";
import { checkEntryCount, checkResiduals, checkVacuity, judge, judgeAll, parseRows } from "./judge";
import { PAGE_CAP, POLICY, TIME_DRIVEN_TABLES } from "./policy";

const FILE = "src/app/api/x/route.ts";

/** The sites that need accounting for: everything but the accepted chains. */
function findings(source: string, file = FILE): SelectSite[] {
  return scanSource(file, source, POLICY).filter((s) => s.kind !== "accepted");
}

/** Every site, accepted or not, with the constants of `other` files resolved. */
function sites(source: string, other: Record<string, string> = {}, policy: ScanPolicy = POLICY): SelectSite[] {
  const consts = collectNumericConsts([
    { file: FILE, source },
    ...Object.entries(other).map(([file, src]) => ({ file, source: src })),
  ]);
  return scanSource(FILE, source, policy, consts);
}

function withPlanted(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "unbounded-census-selftest-"));
  try {
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, body);
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PLANTED = 'async function handle() { await admin.from("strategies").select("id").eq("status", "live"); }\n';

describe("tracer: one planted unbounded chain travels scanner, finding, judge", () => {
  it("scanSource names the chain: kind, table, function, ordinal and the line of `.from(`", () => {
    const f = findings(PLANTED);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ file: FILE, line: 1, table: "strategies", fn: "handle", ordinal: 1, kind: "UNBOUNDED" });
  });

  it("GREEN: the same chain with `.limit(10)` appended is not a finding", () => {
    expect(findings(PLANTED.replace('.eq("status", "live")', '.eq("status", "live").limit(10)'))).toHaveLength(0);
  });

  it("judge names an unaccounted finding with file, table, function#ordinal and all three remedies", () => {
    const problems = judge(findings(PLANTED), [], "ts");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^UNACCOUNTED /);
    expect(problems[0]).toContain(`${FILE}:`);
    expect(problems[0]).toContain("strategies");
    expect(problems[0]).toContain("handle#1");
    expect(problems[0]).toContain("COUNT with `head: true`");
    expect(problems[0]).toContain("`.range()` or keyset pagination");
    expect(problems[0]).toContain("explicit `.limit(N)` that detects reaching its cap");
  });

  it("GREEN: one ledger row accounts for it", () => {
    const parsed = parseRows(`ts\t${FILE}\tstrategies\thandle\t1\tPS\t# planted\n`);
    expect(parsed.malformed).toEqual([]);
    expect(judge(findings(PLANTED), parsed.rows, "ts")).toEqual([]);
  });

  it("a `.from(...).select()` inside a comment or a string literal is not a chain", () => {
    const src = [
      "// admin.from(\"strategies\").select(\"*\")",
      "/* admin.from(\"strategies\").select(\"*\") */",
      "export const doc = 'admin.from(\"strategies\").select(\"*\")';",
      "export const tpl = `admin.from(\"strategies\").select(\"*\")`;",
      "",
    ].join("\n");
    expect(scanSource(FILE, src, POLICY)).toEqual([]);
  });

  it("PAGE_CAP is PostgREST's max_rows, 1000", () => {
    expect(PAGE_CAP).toBe(1000);
  });

  it("nothing in the scanner directory imports from the app (`@/`)", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const name of ["scan.ts", "policy.ts", "judge.ts"]) {
      expect(readFileSync(join(dir, name), "utf8"), name).not.toContain('from "@/');
    }
  });
});

describe("A5: the wrapper allowlist continues the chain past withPublishedOnly", () => {
  const SRC = 'async function f() { await withPublishedOnly(supabase.from("strategies").select("id")).limit(5); }\n';

  it("GREEN: a limit applied after the wrapper bounds the chain, via wrapper", () => {
    const [s] = sites(SRC);
    expect(s).toMatchObject({ kind: "accepted", table: "strategies", fn: "f" });
    expect(s.via).toEqual(["syntax", "wrapper"]);
  });

  it("RED: with WRAPPERS emptied the same source is UNBOUNDED", () => {
    const none: ScanPolicy = { ...POLICY, wrappers: new Set() };
    expect(sites(SRC, {}, none)[0]).toMatchObject({ kind: "UNBOUNDED" });
  });

  it("RED: an unlisted helper is not followed (an allowlist, never a /^with[A-Z]/ pattern)", () => {
    const src = 'async function f() { await withSomethingElse(supabase.from("t").select("id")).limit(5); }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "UNBOUNDED" });
  });

  it("GREEN: withPublishedOrOwner is on the allowlist", () => {
    const src = 'async function f() { await withPublishedOrOwner(supabase.from("strategies").select("id"), uid).limit(5); }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "accepted" });
  });
});

describe("A9: a builder held in a variable is followed within its function", () => {
  it("GREEN: reassigned `q = q.limit(10)` bounds the chain, via var", () => {
    const src = 'async function f() { let q = supabase.from("t").select("*"); q = q.eq("a", 1); q = q.limit(10); await q; }\n';
    const [s] = sites(src);
    expect(s).toMatchObject({ kind: "accepted", table: "t" });
    expect(s.via).toEqual(["syntax", "var"]);
  });

  it("RED: the same variable never bounded stays UNBOUNDED", () => {
    const src = 'async function f() { let q = supabase.from("t").select("*"); q = q.eq("a", 1); await q; }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "UNBOUNDED" });
  });

  const GDPR = (tail: string): string =>
    [
      "async function fetchRowsForSpec(spec, userId) {",
      '  const filtered = admin.from(spec.source_table).select("*");',
      "  const scoped = spec.or_filter ? filtered.or(spec.or_filter(userId)) : filtered.eq(spec.user_column, userId);",
      `  const { data } = await scoped.order("created_at")${tail};`,
      "}",
      "",
    ].join("\n");

  it("GREEN: the gdpr-export shape, a conditional builder with a dynamic table, is bounded and keyed dynamically", () => {
    const [s] = sites(GDPR(".limit(50)"));
    expect(s).toMatchObject({ kind: "accepted", table: "<dynamic:spec.source_table>", fn: "fetchRowsForSpec" });
    expect(s.via).toEqual(["syntax", "var"]);
  });

  it("RED: the conditional builder with the limit removed is UNBOUNDED", () => {
    expect(sites(GDPR(""))[0]).toMatchObject({ kind: "UNBOUNDED", table: "<dynamic:spec.source_table>" });
  });

  it("a builder returned from a function is judged on its own methods and carries `escapes`", () => {
    const red = 'function build() { return supabase.from("t").select("*"); }\n';
    const green = 'function build() { return supabase.from("t").select("*").limit(5); }\n';
    expect(sites(red)[0]).toMatchObject({ kind: "UNBOUNDED", via: ["escapes"] });
    expect(sites(green)[0]).toMatchObject({ kind: "accepted", via: ["syntax", "escapes"] });
  });

  it("a builder passed as an argument carries `escapes`", () => {
    const src = 'async function f() { const q = supabase.from("t").select("*"); await run(q); }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "UNBOUNDED", via: ["escapes"] });
  });
});

describe("A6: a limit above the cap is LIMIT_OVER_CAP, with constants resolved", () => {
  const read = (tail: string): string => `async function f() { await supabase.from("t").select("*")${tail}; }\n`;

  it("RED: .limit(10000) is LIMIT_OVER_CAP with limitRows 10000", () => {
    expect(sites(read(".limit(10000)"))[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 10000 });
  });

  it("RED: .limit(CAP + 1) with `export const CAP = 50_000` in another file resolves to 50001", () => {
    const other = { "src/lib/cap.ts": "export const CAP = 50_000;\n" };
    expect(sites(read(".limit(CAP + 1)"), other)[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 50001 });
  });

  it("RED: .range(0, 4999) is 5000 rows", () => {
    expect(sites(read(".range(0, 4999)"))[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 5000 });
  });

  it("GREEN: .range(0, 999) is exactly the cap, .limit(10) is below it and carries no residual", () => {
    expect(sites(read(".range(0, 999)"))[0]).toMatchObject({ kind: "accepted", residual: "limit-at-cap" });
    expect(sites(read(".limit(10)"))[0]).toMatchObject({ kind: "accepted" });
    expect(sites(read(".limit(10)"))[0].residual).toBeUndefined();
  });

  it("GREEN: .limit(1000) is accepted and reported as a residual, never dropped", () => {
    expect(sites(read(".limit(1000)"))[0]).toMatchObject({ kind: "accepted", residual: "limit-at-cap" });
  });

  it("GREEN: .limit(pageSize) cannot be resolved: accepted with residual limit-unresolved", () => {
    expect(sites(read(".limit(pageSize)"))[0]).toMatchObject({ kind: "accepted", residual: "limit-unresolved" });
  });

  it("GREEN: a limit inside the fetchPage arrow of readAllPages is the paginator's page size", () => {
    const src = [
      "async function f() {",
      '  await readAllPages({ fetchPage: (after, n) => supabase.from("t").select("*").gt("id", after).limit(n) });',
      "}",
      "",
    ].join("\n");
    expect(sites(src)[0]).toMatchObject({ kind: "accepted", residual: "paginator" });
  });

  it("RED: the same limit outside a paginator factory is limit-unresolved, not paginator", () => {
    const src = 'async function f() { await other({ fetchPage: (after, n) => supabase.from("t").select("*").limit(n) }); }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "accepted", residual: "limit-unresolved" });
  });

  it("a constant defined with two different values in two files resolves to nothing, never to either", () => {
    const other = { "src/a.ts": "export const SIZE = 5000;\n", "src/b.ts": "const SIZE = 10;\n" };
    expect(sites(read(".limit(SIZE)"), other)[0]).toMatchObject({ kind: "accepted", residual: "limit-unresolved" });
  });

  it("GREEN: the same constant with the same value in two files still resolves", () => {
    const consts = collectNumericConsts([
      { file: "a.ts", source: "export const SIZE = 5000;" },
      { file: "b.ts", source: "const SIZE = 5000 as const;" },
    ]);
    expect(consts.get("SIZE")).toBe(5000);
  });

  it("an over-cap limit is not excused by sitting inside a paginator factory", () => {
    const src = 'async function f() { await readAllPages({ fetchPage: () => supabase.from("t").select("*").limit(5000) }); }\n';
    expect(sites(src)[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 5000 });
  });
});

describe("function resolution", () => {
  const fnOf = (src: string): string => sites(src)[0].fn;
  const CHAIN = 'supabase.from("t").select("*")';

  it("a function declaration names the site", () => {
    expect(fnOf(`async function handle() { await ${CHAIN}; }\n`)).toBe("handle");
  });

  it("a class method names the site", () => {
    expect(fnOf(`class A { async load() { await ${CHAIN}; } }\n`)).toBe("load");
  });

  it("`export const GET = withAuth(async (req) => ...)` names the site GET", () => {
    expect(fnOf(`export const GET = withAuth(async (req) => { await ${CHAIN}; });\n`)).toBe("GET");
  });

  it("an inline callback inside a function does not name the site: the declared function does", () => {
    expect(fnOf(`async function handle(ids) { const rows = await Promise.all(ids.map(async (i) => { await ${CHAIN}; })); }\n`)).toBe("handle");
  });

  it("a nested `const loadData = useCallback(async () => ...)` names the site loadData, not the component", () => {
    const src = `function Org() { const loadData = useCallback(async () => { await ${CHAIN}; }, []); }\n`;
    expect(fnOf(src)).toBe("loadData");
  });

  it("`const load = async () =>` names the site load", () => {
    expect(fnOf(`const load = async () => { await ${CHAIN}; };\n`)).toBe("load");
  });

  it("a module-level `const query = cond ? a : b` does NOT name the site", () => {
    expect(fnOf(`const query = cond ? ${CHAIN} : ${CHAIN}.eq("a", 1);\n`)).toBe("<module>");
  });
});

describe("ordinal", () => {
  it("counts every select candidate on the table in the function, bounded or not", () => {
    const src = [
      "async function f() {",
      '  await supabase.from("strategies").select("id").limit(5);',
      '  await supabase.from("strategies").select("id");',
      '  await supabase.from("other").select("id");',
      "}",
      "",
    ].join("\n");
    expect(sites(src).map((s) => [s.table, s.ordinal, s.kind])).toEqual([
      ["strategies", 1, "accepted"],
      ["strategies", 2, "UNBOUNDED"],
      ["other", 1, "UNBOUNDED"],
    ]);
  });

  it("a mutation that never selects is not a candidate and takes no ordinal", () => {
    const src = 'async function f() { await supabase.from("t").update({ a: 1 }).eq("k", 1); await supabase.from("t").select("*"); }\n';
    expect(sites(src).map((s) => s.ordinal)).toEqual([1]);
  });
});

describe("the tree walk", () => {
  it("listScannedFiles skips tests, fixtures, node_modules, .d.ts and test-utils, and sorts", () => {
    withPlanted(
      {
        "src/b.ts": "export {};",
        "src/a.tsx": "export {};",
        "src/__tests__/t.ts": "export {};",
        "src/__fixtures__/f.ts": "export {};",
        "src/node_modules/m.ts": "export {};",
        "src/x.test.ts": "export {};",
        "src/x.spec.tsx": "export {};",
        "src/x.test-utils.ts": "export {};",
        "src/types.d.ts": "export {};",
        "src/notes.md": "x",
      },
      (dir) => {
        expect(listScannedFiles(dir)).toEqual(["src/a.tsx", "src/b.ts"]);
      },
    );
  });

  it("scanTree resolves a constant defined in one file for a limit in another", () => {
    withPlanted(
      {
        "src/lib/cap.ts": "export const BIG = 20_000;\n",
        "src/app/r.ts": 'import { BIG } from "../lib/cap";\nexport async function f() { await s.from("t").select("*").limit(BIG); }\n',
      },
      (dir) => {
        expect(scanTree(dir, POLICY).filter((x) => x.kind !== "accepted")).toMatchObject([
          { file: "src/app/r.ts", kind: "LIMIT_OVER_CAP", limitRows: 20000 },
        ]);
      },
    );
  });
});

/** A ledger row as written to disk. */
const row = (token: string, over: Partial<Record<"file" | "table" | "fn" | "ord" | "layer" | "note", string>> = {}): string =>
  [over.layer ?? "ts", over.file ?? FILE, over.table ?? "strategies", over.fn ?? "handle", over.ord ?? "1", token, over.note ?? "# planted"].join("\t");

const LEDGER_HEADER = "# planted ledger\n# ENTRY_COUNT: ";

describe("A1: an unbounded chain with no row is UNACCOUNTED", () => {
  it("RED: names file:line, table, function#ordinal, the kind and the three remedies", () => {
    const [p] = judge(findings(PLANTED), [], "ts");
    expect(p).toMatch(/^UNACCOUNTED src\/app\/api\/x\/route\.ts:1 strategies handle#1 UNBOUNDED /);
    expect(p).toContain("remedies:");
  });

  it("GREEN: the matching ledger row accounts for it", () => {
    const parsed = parseRows(row("PS") + "\n");
    expect(judge(findings(PLANTED), parsed.rows, "ts")).toEqual([]);
  });

  it("a ledger row consumes exactly one finding: two identical findings and one row leave one UNACCOUNTED", () => {
    const [one] = findings(PLANTED);
    const parsed = parseRows(row("PS") + "\n");
    const problems = judge([one, { ...one }], parsed.rows, "ts");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^UNACCOUNTED /);
  });

  it("GREEN: a row keyed at another ordinal does not account for it (ordinal is part of the key)", () => {
    const parsed = parseRows(row("PS", { ord: "2" }) + "\n");
    const problems = judge(findings(PLANTED), parsed.rows, "ts");
    expect(problems.map((p) => p.split(" ")[0] + " " + p.split(" ")[1])).toEqual(["STALE ledger", "UNACCOUNTED src/app/api/x/route.ts:1"]);
  });
});

describe("A2: a row that matches no site is STALE", () => {
  it("RED: a ledger row with no finding is `STALE ledger row <row>`", () => {
    const parsed = parseRows(row("PS", { fn: "gone" }) + "\n");
    const problems = judge([], parsed.rows, "ts");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^STALE ledger row src\/app\/api\/x\/route\.ts strategies gone#1 PS/);
  });

  it("GREEN: a row that matches its site is not stale", () => {
    expect(judge(findings(PLANTED), parseRows(row("PS") + "\n").rows, "ts")).toEqual([]);
  });
});

describe("A3: an unknown reason class is refused", () => {
  it("RED: a ledger row with class XX is `UNKNOWN CLASS XX` with its row, and it accounts for nothing", () => {
    const parsed = parseRows(row("XX") + "\n");
    expect(parsed.malformed).toHaveLength(1);
    expect(parsed.malformed[0]).toMatch(/^UNKNOWN CLASS XX \(line 1\): src\/app\/api\/x\/route\.ts strategies handle#1/);
    expect(parsed.rows).toEqual([]);
    expect(judge(findings(PLANTED), parsed.rows, "ts")[0]).toMatch(/^UNACCOUNTED /);
  });

  it("RED: Object.prototype names are not classes", () => {
    expect(parseRows(row("toString") + "\n").malformed[0]).toMatch(/^UNKNOWN CLASS toString /);
  });

  it("GREEN: all nine classes parse clean", () => {
    for (const c of ["UK", "IN", "REF", "MUT", "PS", "UIS", "WC", "RET", "OP"]) {
      expect(parseRows(row(c) + "\n"), c).toMatchObject({ malformed: [] });
    }
  });
});

describe("A3b: a finding verdict written in the class column is refused", () => {
  const OVER = 'async function handle() { await admin.from("strategies").select("id").limit(10000); }\n';

  it("RED: class UNBOUNDED is `UNKNOWN CLASS UNBOUNDED`, and it accounts for nothing", () => {
    const parsed = parseRows(row("UNBOUNDED") + "\n");
    expect(parsed.malformed).toHaveLength(1);
    expect(parsed.malformed[0]).toMatch(/^UNKNOWN CLASS UNBOUNDED \(line 1\): src\/app\/api\/x\/route\.ts strategies handle#1/);
    expect(parsed.rows).toEqual([]);
    expect(judge(findings(PLANTED), parsed.rows, "ts")[0]).toMatch(/^UNACCOUNTED /);
  });

  it("RED: class LIMIT_OVER_CAP is `UNKNOWN CLASS LIMIT_OVER_CAP`, and the over-cap finding stays unaccounted", () => {
    const parsed = parseRows(row("LIMIT_OVER_CAP") + "\n");
    expect(parsed.malformed[0]).toMatch(/^UNKNOWN CLASS LIMIT_OVER_CAP \(line 1\)/);
    expect(parsed.rows).toEqual([]);
    expect(judge(findings(OVER), parsed.rows, "ts")[0]).toMatch(/^UNACCOUNTED .* LIMIT_OVER_CAP /);
  });

  it("GREEN: the look-alike row with class IN is accepted and accounts for the chain", () => {
    const parsed = parseRows(row("IN") + "\n");
    expect(parsed.malformed).toEqual([]);
    expect(judge(findings(PLANTED), parsed.rows, "ts")).toEqual([]);
  });
});

describe("A4: each syntax bound accepts its chain and its twin without the bound is flagged", () => {
  const chain = (tail: string, head = '.select("*")'): string => `async function f() { await supabase.from("t")${head}${tail}; }\n`;
  const verdict = (src: string): string => sites(src)[0].kind;

  it("GREEN: .single() and .maybeSingle() accept", () => {
    expect(verdict(chain(".eq(\"k\", 1).single()"))).toBe("accepted");
    expect(verdict(chain(".eq(\"k\", 1).maybeSingle()"))).toBe("accepted");
  });

  it("GREEN: .range(0, 99) and .limit(10) accept, as does a limit up to the cap", () => {
    expect(verdict(chain(".range(0, 99)"))).toBe("accepted");
    expect(verdict(chain(".limit(10)"))).toBe("accepted");
    expect(verdict(chain(".limit(1000)"))).toBe("accepted");
  });

  it("GREEN: select with head: true accepts, and the pk equality accepts", () => {
    expect(verdict(chain("", '.select("id", { count: "exact", head: true })'))).toBe("accepted");
    expect(verdict(chain('.eq("id", x)'))).toBe("accepted");
  });

  it("RED: the same chain with the bound removed is UNBOUNDED", () => {
    expect(verdict(chain(".eq(\"k\", 1)"))).toBe("UNBOUNDED");
  });

  it("RED: head: false does not bound the chain", () => {
    expect(verdict(chain("", '.select("id", { count: "exact", head: false })'))).toBe("UNBOUNDED");
  });

  it("RED: an equality on a column other than the id primary key does not bound the chain", () => {
    expect(verdict(chain('.eq("owner_id", x)'))).toBe("UNBOUNDED");
  });

  it("RED: .range is no bound once removed from the policy", () => {
    const noRange: ScanPolicy = { ...POLICY, bound: new Set([...POLICY.bound].filter((m) => m !== "range")) };
    expect(sites(chain(".range(0, 99)"), {}, noRange)[0].kind).toBe("UNBOUNDED");
  });
});

describe("A7: a scan that saw too little is VACUOUS", () => {
  const floors = { files: 700, candidates: 350 };

  it("RED: zero files and zero chains fail both floors, naming the count and the floor", () => {
    const problems = checkVacuity(0, 0, floors);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^VACUOUS scanned 0 files, floor 700/);
    expect(problems[1]).toMatch(/^VACUOUS found 0 select candidates, floor 350/);
  });

  it("RED: a planted tree with no TypeScript yields 0 files through the same walker the scan uses", () => {
    withPlanted({ "src/notes.md": "no code" }, (dir) => {
      expect(listScannedFiles(dir)).toHaveLength(0);
      expect(scanTree(dir, POLICY)).toHaveLength(0);
    });
    withPlanted({ "docs/readme.md": "no src at all" }, (dir) => {
      expect(listScannedFiles(dir)).toHaveLength(0);
    });
  });

  it("GREEN: counts at or above both floors pass", () => {
    expect(checkVacuity(700, 350, floors)).toEqual([]);
    expect(checkVacuity(800, 400, floors)).toEqual([]);
  });
});

describe("A8: a malformed ledger is refused with its line number", () => {
  it("RED: a 6-field row is `MALFORMED line <n>` with the 1-based line", () => {
    const text = `# header\n\n${row("PS")}\nts\tf\tt\tfn\t1\tPS\n`;
    const parsed = parseRows(text);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.malformed).toHaveLength(1);
    expect(parsed.malformed[0]).toMatch(/^MALFORMED line 4: expected exactly 7 TAB-separated fields, found 6/);
  });

  it("RED: a note that does not start `# ` is malformed, and so is an empty note", () => {
    expect(parseRows(row("PS", { note: "planted" }) + "\n").malformed[0]).toMatch(/^MALFORMED line 1: the note/);
    expect(parseRows(row("PS", { note: "# " }) + "\n").malformed[0]).toMatch(/^MALFORMED line 1: the note/);
  });

  it("RED: a non-integer or zero ordinal is malformed", () => {
    expect(parseRows(row("PS", { ord: "one" }) + "\n").malformed[0]).toMatch(/^MALFORMED line 1: ordinal/);
    expect(parseRows(row("PS", { ord: "0" }) + "\n").malformed[0]).toMatch(/^MALFORMED line 1: ordinal/);
  });

  it("RED: a layer that is neither ts nor py, and a row for the other layer, are refused", () => {
    expect(parseRows(row("PS", { layer: "go" }) + "\n").malformed[0]).toMatch(/^MALFORMED line 1: layer/);
    const py = parseRows(row("PS", { layer: "py" }) + "\n");
    expect(judge(findings(PLANTED), py.rows, "ts").some((p) => p.startsWith("MALFORMED line 1: layer \"py\""))).toBe(true);
  });

  it("RED: a ledger without ENTRY_COUNT is `ENTRY_COUNT absent`", () => {
    const parsed = parseRows(`# a ledger\n${row("PS")}\n`);
    expect(checkEntryCount(parsed)[0]).toMatch(/^ENTRY_COUNT absent/);
  });

  it("RED: ENTRY_COUNT 3 over 2 rows is `ENTRY_COUNT 3 != 2 rows`", () => {
    const parsed = parseRows(`${LEDGER_HEADER}3\n${row("PS")}\n${row("UK", { ord: "2" })}\n`);
    expect(checkEntryCount(parsed)).toEqual(["ENTRY_COUNT 3 != 2 rows"]);
  });

  it("GREEN: a matching ENTRY_COUNT, CRLF line endings and comment lines parse clean", () => {
    const parsed = parseRows(`${LEDGER_HEADER}1\r\n${row("PS")}\r\n`);
    expect(parsed).toMatchObject({ malformed: [], recordedCount: 1, dataLines: 1 });
    expect(checkEntryCount(parsed)).toEqual([]);
  });

  it("judgeAll folds parse faults, the count and the accounting into one list", () => {
    const ledger = parseRows(`${LEDGER_HEADER}2\n${row("XX")}\n`);
    const problems = judgeAll(findings(PLANTED), ledger, "ts");
    expect(problems.map((p) => p.split(" ")[0])).toEqual(["UNKNOWN", "ENTRY_COUNT", "UNACCOUNTED"]);
  });
});

describe("A11: a limit above the cap is never ledgerable", () => {
  const OVER = 'async function handle() { await admin.from("strategies").select("id").limit(10000); }\n';

  it("RED: a ledger row keyed at a LIMIT_OVER_CAP finding is NOT LEDGERABLE and the finding stays unaccounted", () => {
    const problems = judge(findings(OVER), parseRows(row("PS") + "\n").rows, "ts");
    expect(problems.map((p) => p.split(" ")[0] + " " + p.split(" ")[1])).toEqual([
      "NOT LEDGERABLE",
      "UNACCOUNTED src/app/api/x/route.ts:1",
    ]);
  });

  it("GREEN: the same row on an UNBOUNDED finding is a normal accounting", () => {
    expect(judge(findings(PLANTED), parseRows(row("PS") + "\n").rows, "ts")).toEqual([]);
  });
});

describe("WR-03: a limit aimed at an embedded resource is not a bound on the root rows", () => {
  const embed = (tail: string): string => `async function f() { await supabase.from("t").select("*, x(*)")${tail}; }\n`;

  it("RED: .limit(1, { referencedTable }) leaves the root read UNBOUNDED", () => {
    expect(sites(embed('.limit(1, { referencedTable: "x" })'))[0]).toMatchObject({ kind: "UNBOUNDED", via: [] });
  });

  it("RED: the older foreignTable spelling, and .range(a, b, { referencedTable }), are the same", () => {
    expect(sites(embed('.limit(1, { foreignTable: "x" })'))[0].kind).toBe("UNBOUNDED");
    expect(sites(embed('.range(0, 9, { referencedTable: "x" })'))[0].kind).toBe("UNBOUNDED");
    expect(sites(embed('.limit(1, { "referencedTable": "x" })'))[0].kind).toBe("UNBOUNDED");
  });

  it("an embedded limit above the cap is not a root LIMIT_OVER_CAP either: it says nothing about the root", () => {
    expect(sites(embed('.limit(5000, { referencedTable: "x" })'))[0]).toMatchObject({ kind: "UNBOUNDED" });
  });

  it("RED: an options argument the scanner cannot read (a variable, a spread) fails closed", () => {
    expect(sites(embed(".limit(1, opts)"))[0].kind).toBe("UNBOUNDED");
    expect(sites(embed(".limit(1, { ...opts })"))[0].kind).toBe("UNBOUNDED");
  });

  it("GREEN: a root .limit beside the embedded one bounds the chain", () => {
    expect(sites(embed('.limit(1, { referencedTable: "x" }).limit(10)'))[0]).toMatchObject({ kind: "accepted", via: ["syntax"] });
  });

  it("GREEN: an options object with no embedded key, or an empty one, is a root limit", () => {
    expect(sites(embed(".limit(10, {})"))[0].kind).toBe("accepted");
    expect(sites(embed(".limit(10, { other: 1 })"))[0].kind).toBe("accepted");
  });

  it("the key list is policy: with it emptied, the embedded limit is accepted again", () => {
    const none: ScanPolicy = { ...POLICY, embeddedOptionKeys: new Set() };
    expect(sites(embed('.limit(1, { referencedTable: "x" })'), {}, none)[0].kind).toBe("accepted");
  });
});

describe("SFH-M4(a): the constant evaluator multiplies", () => {
  const read = (tail: string): string => `async function f() { await supabase.from("t").select("*")${tail}; }\n`;

  it("RED: .limit(5 * 1000) resolves to 5000 and is LIMIT_OVER_CAP", () => {
    expect(sites(read(".limit(5 * 1000)"))[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 5000 });
  });

  it("RED: a constant times a literal, and a product inside a sum, resolve", () => {
    const other = { "src/lib/size.ts": "export const PAGE = 1000;\n" };
    expect(sites(read(".limit(PAGE * 5)"), other)[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 5000 });
    expect(sites(read(".limit(2 * 500 + 1)"))[0]).toMatchObject({ kind: "LIMIT_OVER_CAP", limitRows: 1001 });
  });

  it("GREEN: a product below the cap carries no residual, and one at the cap is limit-at-cap", () => {
    expect(sites(read(".limit(5 * 100)"))[0].residual).toBeUndefined();
    expect(sites(read(".limit(5 * 200)"))[0]).toMatchObject({ kind: "accepted", residual: "limit-at-cap", limitRows: 1000 });
  });

  it("a product with an operand the resolver cannot see stays limit-unresolved", () => {
    expect(sites(read(".limit(n * 1000)"))[0]).toMatchObject({ kind: "accepted", residual: "limit-unresolved" });
  });
});

describe("SFH-M4(a): the residual counts are pinned", () => {
  const read = (tail: string): string => `async function f() { await supabase.from("t").select("*")${tail}; }\n`;
  const all = (...tails: string[]): SelectSite[] => tails.flatMap((t) => sites(read(t)));
  const zero = { "limit-at-cap": 0, "limit-unresolved": 0, paginator: 0 };

  it("GREEN: counts equal to the pins pass", () => {
    expect(checkResiduals(all(".limit(1000)", ".limit(n)", ".limit(10)"), { ...zero, "limit-at-cap": 1, "limit-unresolved": 1 })).toEqual([]);
  });

  it("RED: a NEW unresolved limit fails, naming the kind, both counts and the site", () => {
    const problems = checkResiduals(all(".limit(n)", ".limit(m)"), { ...zero, "limit-unresolved": 1 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^RESIDUAL limit-unresolved measured 2, pinned 1: /);
    expect(problems[0]).toContain("src/app/api/x/route.ts:1 t f#1 rows=?");
  });

  it("RED: a residual that disappears fails too, so a stale pin is moved down on purpose", () => {
    expect(checkResiduals(all(".limit(10)"), { ...zero, "limit-at-cap": 1 })[0]).toMatch(/^RESIDUAL limit-at-cap measured 0, pinned 1/);
  });

  it("RED: a limit-at-cap is counted separately from an unresolved one", () => {
    expect(checkResiduals(all(".limit(1000)"), zero)[0]).toMatch(/^RESIDUAL limit-at-cap measured 1, pinned 0: .*rows=1000/);
  });
});

describe("IN-01 / SFH-M4(b): a builder variable merges only its own uses", () => {
  const run = (src: string): SelectSite[] => sites(src);

  it("RED: a same-named variable in a nested function does not lend its limit to the outer builder", () => {
    const src = [
      "async function a(s, other) {",
      '  const q = s.from("trades").select("*");',
      "  await q;",
      "  const inner = () => {",
      '    const q = other.from("x").select("*");',
      "    return q.limit(1);",
      "  };",
      "}",
      "",
    ].join("\n");
    const [trades, x] = run(src);
    expect(trades).toMatchObject({ table: "trades", kind: "UNBOUNDED" });
    expect(x).toMatchObject({ table: "x", kind: "accepted", via: ["syntax", "var", "escapes"] });
  });

  it("RED: a same-named variable in a sibling block does not lend its limit either", () => {
    const src = [
      "async function a(s) {",
      '  if (c) { const q = s.from("a").select("*"); await q; }',
      '  else { const q = s.from("b").select("*"); await q.limit(5); }',
      "}",
      "",
    ].join("\n");
    expect(run(src).map((x) => [x.table, x.kind])).toEqual([["a", "UNBOUNDED"], ["b", "accepted"]]);
  });

  it("RED: one outer `let` assigned in both branches of an `if`: the else's limit does not reach the then's builder", () => {
    const src = [
      "async function a(s) {",
      "  let q;",
      '  if (c) { q = s.from("a").select("*"); await q; }',
      '  else { q = s.from("b").select("*"); await q.limit(5); }',
      "}",
      "",
    ].join("\n");
    expect(run(src).map((x) => [x.table, x.kind])).toEqual([["a", "UNBOUNDED"], ["b", "accepted"]]);
  });

  it("GREEN: a limit applied after the `if` reaches both branches' builders", () => {
    const src = [
      "async function a(s) {",
      "  let q;",
      '  if (c) { q = s.from("a").select("*"); } else { q = s.from("b").select("*"); }',
      "  await q.limit(5);",
      "}",
      "",
    ].join("\n");
    expect(run(src).map((x) => x.kind)).toEqual(["accepted", "accepted"]);
  });

  it("GREEN: a closure that uses the SAME variable is still merged (one symbol, one builder)", () => {
    const src = 'async function a(s) { const q = s.from("t").select("*"); const run = () => q.limit(5); await run(); }\n';
    expect(run(src)[0]).toMatchObject({ kind: "accepted", via: ["syntax", "var", "escapes"] });
  });

  it("a shorthand `{ q }` resolves to the variable, whose builder escapes", () => {
    const src = 'async function a(s) { const q = s.from("t").select("*"); await go({ q }); }\n';
    expect(run(src)[0]).toMatchObject({ kind: "UNBOUNDED", via: ["escapes"] });
  });

  it("RED: on a reused table handle, a bounded later select does not excuse an unbounded earlier one", () => {
    const src = 'async function a(s) { const t = s.from("t"); await t.select("*"); await t.select("*").limit(3); }\n';
    expect(run(src).map((x) => [x.table, x.ordinal, x.kind])).toEqual([["t", 1, "UNBOUNDED"], ["t", 2, "accepted"]]);
  });

  it("RED: the order does not matter, the unbounded select can come second", () => {
    const src = 'async function a(s) { const t = s.from("t"); await t.select("*").limit(3); await t.select("*"); }\n';
    expect(run(src).map((x) => x.kind)).toEqual(["accepted", "UNBOUNDED"]);
  });

  it("GREEN: a handle used once, or with a mutation beside one bounded select, is one candidate", () => {
    expect(run('async function a(s) { const t = s.from("t"); await t.select("*").limit(3); }\n')).toHaveLength(1);
    const src = 'async function a(s) { const t = s.from("t"); await t.insert({}); await t.select("*").limit(3); }\n';
    expect(run(src).map((x) => x.kind)).toEqual(["accepted"]);
  });

  it("a select on a handle that goes through a second variable keeps that chain's own methods", () => {
    const src = 'async function a(s) { const t = s.from("t"); const q = t.select("*"); await q.limit(3); const r = t.select("*"); await r; }\n';
    expect(run(src).map((x) => x.kind)).toEqual(["accepted", "UNBOUNDED"]);
  });
});

describe("SFH-M4(c): PS is refused for a table with a time-driven writer", () => {
  const read = (table: string): SelectSite[] =>
    findings(`async function handle() { await admin.from("${table}").select("*").eq("owner", u); }\n`);
  const rowsFor = (token: string, table: string) => parseRows(row(token, { table }) + "\n").rows;

  it("the declared list names the tables the ledger notes call time-driven", () => {
    for (const t of ["portfolio_alerts", "compute_jobs", "cron_runs", "trades", "positions", "funding_fees", "audit_log"]) {
      expect(TIME_DRIVEN_TABLES.has(t), t).toBe(true);
    }
  });

  it("RED: a PS row on a time-driven table is NOT LEDGERABLE and the finding stays UNACCOUNTED", () => {
    const problems = judge(read("trades"), rowsFor("PS", "trades"), "ts");
    expect(problems.map((p) => p.split(" ")[0] + " " + p.split(" ")[1])).toEqual(["NOT LEDGERABLE", "UNACCOUNTED src/app/api/x/route.ts:1"]);
    expect(problems.find((p) => p.startsWith("NOT LEDGERABLE"))).toContain("time-driven writer");
  });

  it("GREEN: the same PS row on a parent-scoped table accounts for the finding", () => {
    expect(judge(read("portfolios"), rowsFor("PS", "portfolios"), "ts")).toEqual([]);
  });

  it("GREEN: the refusal is PS-only, a UIS row on a time-driven table is judged as before", () => {
    expect(judge(read("compute_jobs"), rowsFor("UIS", "compute_jobs"), "ts")).toEqual([]);
  });
});
