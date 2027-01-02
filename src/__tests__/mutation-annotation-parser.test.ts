/**
 * RED-UNDER-M annotation parser — behaviour gate (VAC-01, phase 164.3 plan 05).
 *
 * WHY THIS FILE EXISTS. The 30 existing `RED-UNDER` annotations in
 * `supabase/tests/test_strategy_shares_rls.sql` are PROSE (D-14). A machine
 * cannot execute "change `generation BIGINT` back to `generation INTEGER` in
 * the STEP 1 CREATE TABLE" — plan 164.3-01 MEASURED what happens when you try:
 * that literal string occurs exactly once in the migration and it is NOT the
 * CREATE TABLE column, it is `RETURNS TABLE (generation BIGINT, nonce UUID)` at
 * line 828. Mutating it aborts the apply, so the gate never runs and no arm can
 * be the first failure. The real column at line 170 carries TWO spaces.
 *
 * Two consequences are encoded as tests here:
 *   1. A structured annotation MUST carry executable bytes AND a measured
 *      `occurrences` count. A find/replace that matches a different number of
 *      times than the annotator measured is a MEASURE_FAIL, never a silent
 *      no-op and never "the arm did not redden".
 *   2. Markers are recognised ONLY at comment line start. A naive substring
 *      count of the marker returns 33 on the corpus because the file's own
 *      HEADER documents the syntax three times. A count satisfied by prose is
 *      this phase's thesis committed by this phase's own spec.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  IDENTITY_CARRIER,
  PG_CRON_EXTENSION,
  classifyGateIdiom,
  gateNeedsPgCron,
  parseAnnotations,
  parseFile,
  scanCorpus,
  tokenizeStatements,
} from "../../scripts/mutation-runner/parse.mjs";
import {
  FAILURE_BRANCH_LOOKBACK,
  applyFileStep,
  armIdentities,
  attributeIdentities,
  countOccurrences,
  failureBranches,
  gateAttributionRecords,
  identityRewriteDetail,
  parseOnlyCorpus,
  sectionOfIdentity,
} from "../../scripts/mutation-runner/run.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Convenience: the sole error message, or a readable dump when there is not exactly one. */
function soleError(result: ReturnType<typeof parseAnnotations>): string {
  if (result.errors.length !== 1) {
    throw new Error(
      `expected exactly 1 parse error, got ${result.errors.length}: ${JSON.stringify(result.errors)}`,
    );
  }
  return result.errors[0].message;
}

describe("line-start anchoring (the 30-vs-33 correction)", () => {
  it("counts a prose marker at comment line start, with leading whitespace", () => {
    const sql = [
      "DO $$ BEGIN",
      "  -- RED-UNDER: change `generation BIGINT` back to `generation INTEGER` in the",
      "  --            STEP 1 CREATE TABLE.",
      '  -- RED-UNDER-M: {"arm":"SHAPE 1c","apply":[{"kind":"edit","file":"m.sql","find":"a","replace":"b","occurrences":1}]}',
      "END $$;",
    ].join("\n");

    const result = parseAnnotations(sql, { file: "g.sql" });

    expect(result.errors).toEqual([]);
    expect(result.prose).toHaveLength(1);
    expect(result.prose[0].line).toBe(2);
    expect(result.structured).toHaveLength(1);
    expect(result.parity.ok).toBe(true);
  });

  it("counts ZERO for the corpus header shape — the marker mentioned mid-line inside a doc comment", () => {
    // Reproduced from supabase/tests/test_strategy_shares_rls.sql:46-48. The
    // third line even matches a plain `grep -c 'RED-UNDER:'`, which is exactly
    // how the recorded count became 33.
    const sql = [
      "-- ⭐ PER-ARM RED-UNDER (standing requirement, founder-adopted 2026-08-27).",
      "-- Every arm added by the nonce change carries an adjacent",
      "-- `-- RED-UNDER: <the exact mutation that reddens THIS arm>` comment, and each",
      "-- of those mutations was performed individually on the throwaway cluster.",
    ].join("\n");

    const result = parseAnnotations(sql, { file: "g.sql" });

    expect(result.prose).toHaveLength(0);
    expect(result.structured).toHaveLength(0);
    expect(result.errors).toEqual([]);
  });

  it("does not mistake a structured twin or a setup line for a prose marker", () => {
    const sql = [
      '-- RED-UNDER-SETUP: {"apply":["a.sql"]}',
      '-- RED-UNDER-M: {"arm":"A","waiver":"no first-failure mutation exists"}',
    ].join("\n");

    const result = parseAnnotations(sql, { file: "g.sql" });

    expect(result.prose).toHaveLength(0);
    expect(result.structured).toHaveLength(1);
    expect(result.setup).toEqual({ apply: ["a.sql"], line: 1 });
  });

  it("ignores a marker that is not in a comment at all", () => {
    const sql = "SELECT 'RED-UNDER: not a comment' AS s;";
    expect(parseAnnotations(sql, { file: "g.sql" }).prose).toHaveLength(0);
  });
});

describe("the three corpus mutation shapes", () => {
  it("SHAPE 1 — a migration-file edit with byte-exact find/replace and a measured occurrence count", () => {
    // The prose is verbatim from test_strategy_shares_rls.sql:408-409. The
    // structured twin carries the bytes plan 01 measured (TWO spaces), not the
    // prose locator's single-space string.
    const sql = [
      "  -- RED-UNDER: change `generation BIGINT` back to `generation INTEGER` in the",
      "  --            STEP 1 CREATE TABLE.",
      '  -- RED-UNDER-M: {"arm":"SHAPE 1c","apply":[{"kind":"edit","file":"supabase/migrations/20260827120000_strategy_shares_generation_model.sql","find":"generation  BIGINT","replace":"generation  INTEGER","occurrences":1,"nth":1}]}',
    ].join("\n");

    const { structured, errors } = parseAnnotations(sql, { file: "g.sql" });

    expect(errors).toEqual([]);
    expect(structured[0].arm).toBe("SHAPE 1c");
    expect(structured[0].waiver).toBeNull();
    expect(structured[0].apply).toEqual([
      {
        kind: "edit",
        file: "supabase/migrations/20260827120000_strategy_shares_generation_model.sql",
        find: "generation  BIGINT",
        replace: "generation  INTEGER",
        occurrences: 1,
        nth: 1,
      },
    ]);
  });

  it("SHAPE 1b — an insertion, expressed as insert-after with a byte-exact anchor", () => {
    // Prose verbatim from :369-370 — "add a `token_hash TEXT` column to the
    // STEP 1 CREATE TABLE", an insertion the prose gives no exact point for.
    const sql = [
      "  -- RED-UNDER: add a `token_hash TEXT` column to the STEP 1 CREATE TABLE in",
      "  --            migration 20260827120000.",
      '  -- RED-UNDER-M: {"arm":"SHAPE 2","apply":[{"kind":"insert-after","file":"m.sql","anchor":"  generation  BIGINT      NOT NULL DEFAULT 1 CHECK (generation >= 1),","text":"\\n  token_hash  TEXT,","occurrences":1}]}',
    ].join("\n");

    const { structured, errors } = parseAnnotations(sql, { file: "g.sql" });

    expect(errors).toEqual([]);
    expect(structured[0].apply[0].kind).toBe("insert-after");
    expect(structured[0].apply[0].anchor).toContain("generation  BIGINT");
    expect(structured[0].apply[0].nth).toBe(1); // defaulted
  });

  it("SHAPE 2 — a live-DB GRANT statement with a prerequisite neuter of ANOTHER arm", () => {
    // Prose verbatim from :1533-1537: SHAPE 3b's exact-set pin fires first on
    // ANY grant drift, so NONCE 1b was observed red with SHAPE 3b neutered.
    const sql = [
      "  -- RED-UNDER: `GRANT UPDATE (nonce) ON strategy_shares TO authenticated` on",
      "  --            the live database. ⚠️ SHAPE 3b's exact-set pin fires first on",
      "  --            ANY grant drift, so this arm was observed red with SHAPE 3b",
      "  --            neutered.",
      '  -- RED-UNDER-M: {"arm":"NONCE 1b","apply":[{"kind":"sql","stmt":"GRANT UPDATE (nonce) ON strategy_shares TO authenticated"}],"neuter":[{"arm":"SHAPE 3b"}]}',
    ].join("\n");

    const { structured, errors } = parseAnnotations(sql, { file: "g.sql" });

    expect(errors).toEqual([]);
    expect(structured[0].apply).toEqual([
      { kind: "sql", stmt: "GRANT UPDATE (nonce) ON strategy_shares TO authenticated" },
    ]);
    expect(structured[0].neuter).toEqual([{ arm: "SHAPE 3b" }]);
  });

  it("SHAPE 3 — a LAYERED compound mutation is a multi-step apply array", () => {
    // Prose verbatim from :661-665: the migration arm tests the same bit and
    // ABORTS THE APPLY, so its term must be removed in the SAME mutation.
    const sql = [
      "  -- RED-UNDER: change the CREATE TRIGGER in migration 20260827120000 STEP 1b to",
      "  --            `BEFORE UPDATE ON strategy_shares`.",
      "  -- ⚠️ LAYERED: migration arm (v) tests the same bit and ABORTS THE APPLY, so",
      "  --    its `AND (t.tgtype & 4) = 4` term must be removed in the same mutation.",
      '  -- RED-UNDER-M: {"arm":"SHAPE 5","apply":[{"kind":"edit","file":"m.sql","find":"BEFORE INSERT OR UPDATE ON strategy_shares","replace":"BEFORE UPDATE ON strategy_shares","occurrences":1},{"kind":"edit","file":"m.sql","find":" AND (t.tgtype & 4) = 4","replace":"","occurrences":1}]}',
    ].join("\n");

    const { structured, errors } = parseAnnotations(sql, { file: "g.sql" });

    expect(errors).toEqual([]);
    expect(structured[0].apply).toHaveLength(2);
    expect(structured[0].apply[1].replace).toBe("");
  });

  it("a waiver is a counted twin carrying a reason, and never has an apply", () => {
    const sql = [
      "  -- RED-UNDER: none — a deleted `nonce` aborts the apply, so this arm can",
      "  --            never be the FIRST failure.",
      '  -- RED-UNDER-M: {"arm":"SHAPE 1","waiver":"a deleted nonce column aborts the apply; no first-failure mutation exists"}',
    ].join("\n");

    const { structured, errors } = parseAnnotations(sql, { file: "g.sql" });

    expect(errors).toEqual([]);
    expect(structured[0].waiver).toMatch(/aborts the apply/);
    expect(structured[0].apply).toEqual([]);
  });
});

describe("parity gate", () => {
  it("a prose annotation without a structured twin is a named parity defect", () => {
    const sql = [
      "  -- RED-UNDER: mutation A.",
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r"}',
      "  -- RED-UNDER: mutation B, with no twin.",
    ].join("\n");

    const result = parseAnnotations(sql, { file: "g.sql" });

    expect(result.parity).toMatchObject({ prose: 2, structured: 1, ok: false });
  });

  it("a waiver counts as a twin, so a waived arm satisfies parity", () => {
    const sql = [
      "  -- RED-UNDER: no mutation exists.",
      '  -- RED-UNDER-M: {"arm":"A","waiver":"none exists"}',
    ].join("\n");

    expect(parseAnnotations(sql, { file: "g.sql" }).parity.ok).toBe(true);
  });

  it("reports parity failure in the other direction too — a twin with no prose claim", () => {
    const sql = '  -- RED-UNDER-M: {"arm":"A","waiver":"none exists"}';
    expect(parseAnnotations(sql, { file: "g.sql" }).parity).toMatchObject({
      prose: 0,
      structured: 1,
      ok: false,
    });
  });
});

describe("malformed annotations fail loud, naming the line", () => {
  const cases: Array<[string, string, RegExp]> = [
    [
      "malformed JSON",
      '  -- RED-UNDER-M: {"arm":"A", "apply":[}',
      /malformed JSON/i,
    ],
    [
      "not an object",
      '  -- RED-UNDER-M: ["arm"]',
      /must be a JSON object/i,
    ],
    [
      "missing arm",
      '  -- RED-UNDER-M: {"waiver":"r"}',
      /"arm"/,
    ],
    [
      "empty arm",
      '  -- RED-UNDER-M: {"arm":"   ","waiver":"r"}',
      /"arm"/,
    ],
    [
      "unknown top-level key",
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r","expect":"red"}',
      /unknown key.*expect/i,
    ],
    [
      "apply and waiver together",
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r","apply":[{"kind":"sql","stmt":"SELECT 1"}]}',
      /mutually exclusive/i,
    ],
    [
      "neither apply nor waiver",
      '  -- RED-UNDER-M: {"arm":"A"}',
      /exactly one of/i,
    ],
    [
      "empty apply array",
      '  -- RED-UNDER-M: {"arm":"A","apply":[]}',
      /at least one step/i,
    ],
    [
      "unknown step kind",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"patch","file":"m.sql"}]}',
      /unknown step kind.*patch/i,
    ],
    [
      "unknown step key",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"sql","stmt":"SELECT 1","file":"m.sql"}]}',
      /unknown key.*file/i,
    ],
    [
      "edit missing occurrences — the measurement that plan 01 proved mandatory",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"edit","file":"m.sql","find":"a","replace":"b"}]}',
      /"occurrences"/,
    ],
    [
      "occurrences must be a positive integer",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"edit","file":"m.sql","find":"a","replace":"b","occurrences":0}]}',
      /"occurrences"/,
    ],
    [
      "nth beyond the measured occurrence count",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"edit","file":"m.sql","find":"a","replace":"b","occurrences":1,"nth":2}]}',
      /"nth".*exceeds/i,
    ],
    [
      "edit with an empty find",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"edit","file":"m.sql","find":"","replace":"b","occurrences":1}]}',
      /"find"/,
    ],
    [
      "sql step with an empty stmt",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"sql","stmt":""}]}',
      /"stmt"/,
    ],
    [
      "waiver with a neuter",
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r","neuter":[{"arm":"B"}]}',
      /waiver.*neuter/i,
    ],
    [
      "neuter entry missing arm",
      '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"sql","stmt":"SELECT 1"}],"neuter":[{}]}',
      /neuter.*"arm"/i,
    ],
  ];

  it.each(cases)("%s", (_name, line, pattern) => {
    const result = parseAnnotations(line, { file: "g.sql" });
    const message = soleError(result);
    expect(message).toMatch(pattern);
    expect(message).toMatch(/g\.sql:1/);
  });

  it("never silently skips a bad annotation — it is not counted as a valid twin", () => {
    const sql = [
      "  -- RED-UNDER: mutation A.",
      '  -- RED-UNDER-M: {"arm":"A", broken}',
    ].join("\n");

    const result = parseAnnotations(sql, { file: "g.sql" });

    expect(result.errors).toHaveLength(1);
    expect(result.structured).toHaveLength(0);
    expect(result.parity.ok).toBe(false);
  });

  it("rejects a duplicate arm id within one file", () => {
    const sql = [
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r"}',
      '  -- RED-UNDER-M: {"arm":"A","waiver":"r2"}',
    ].join("\n");

    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(/duplicate arm/i);
  });
});

describe("RED-UNDER-SETUP — the in-file apply list", () => {
  it("parses the apply list", () => {
    const sql = '-- RED-UNDER-SETUP: {"apply":["a/b.sql","c/d.sql"]}';
    const result = parseAnnotations(sql, { file: "g.sql" });
    expect(result.errors).toEqual([]);
    expect(result.setup?.apply).toEqual(["a/b.sql", "c/d.sql"]);
  });

  it("rejects a second setup line", () => {
    const sql = [
      '-- RED-UNDER-SETUP: {"apply":["a.sql"]}',
      '-- RED-UNDER-SETUP: {"apply":["b.sql"]}',
    ].join("\n");
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(/one RED-UNDER-SETUP/i);
  });

  it("rejects an absolute or escaping path — the runner only copies files inside the repo", () => {
    const sql = '-- RED-UNDER-SETUP: {"apply":["../../etc/passwd"]}';
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(/repo-relative/i);
  });

  it("rejects an empty apply list", () => {
    const sql = '-- RED-UNDER-SETUP: {"apply":[]}';
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(/at least one/i);
  });
});

describe("WR-03 / GRAMMAR rule 3 — a mutation may not INJECT the detector's own string", () => {
  // The runner proves an arm bites by requiring the FIRST `TEST FAILED (<ARM>)`
  // in the lane's output to name the intended arm. `validateStep` constrained
  // only SHAPE, and the gate file is itself in the corpus, so a mutation could
  // WRITE that literal into the gate and report `RED (identity ok)` for an arm
  // whose logic never ran — a vacuous check inside the vacuity detector.
  const GATE_REL = "supabase/tests/test_strategy_shares_rls.sql";

  it("rejects an `edit` whose replacement writes a TEST FAILED ( literal", () => {
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"${GATE_REL}","find":"anything","replace":"RAISE EXCEPTION 'TEST FAILED (X): forged';","occurrences":1}]}`,
    ].join("\n");
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(
      /injects a "TEST FAILED \(" literal/,
    );
  });

  it("rejects an `insert-after` whose inserted text writes the literal", () => {
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"insert-after","file":"${GATE_REL}","anchor":"a","text":"\\n  RAISE EXCEPTION 'TEST FAILED (X)';","occurrences":1}]}`,
    ].join("\n");
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(
      /injects a "TEST FAILED \(" literal/,
    );
  });

  it("rejects a `sql` step that raises the literal on the lane's database", () => {
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"sql","stmt":"DO $$ BEGIN RAISE EXCEPTION 'TEST FAILED (X)'; END $$;"}]}`,
    ].join("\n");
    expect(soleError(parseAnnotations(sql, { file: "g.sql" }))).toMatch(
      /injects a "TEST FAILED \(" literal/,
    );
  });

  it("matches case-insensitively and across whitespace — the obvious evasions", () => {
    for (const injected of [
      "raise exception 'test failed (X)';",
      "RAISE EXCEPTION 'TEST  FAILED  (X)';",
      "RAISE EXCEPTION 'TEST\tFAILED(X)';",
      "RAISE EXCEPTION 'TEST\nFAILED (X)';",
    ]) {
      const sql = [
        "  -- RED-UNDER: prose",
        `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"${GATE_REL}","find":"a","replace":${JSON.stringify(injected)},"occurrences":1}]}`,
      ].join("\n");
      expect(
        soleError(parseAnnotations(sql, { file: "g.sql" })),
        `not refused: ${injected}`,
      ).toMatch(/injects a "TEST FAILED \(" literal/);
    }
  });

  it("R3-C02: a literal SPLIT across a `||` concatenation is refused too", () => {
    // MEASURED at HEAD: `'TEST FAI' || 'LED (X 1): synthetic'` parsed clean
    // (`errors=0 accepted=1`) for BOTH a `sql` step and an `edit`, and at
    // runtime produced exactly the bytes the detector reads.
    for (const [kind, step] of [
      [
        "sql",
        `{"kind":"sql","stmt":"DO $$ BEGIN RAISE EXCEPTION '%', 'TEST FAI' || 'LED (X 1): synthetic'; END $$"}`,
      ],
      [
        "edit",
        `{"kind":"edit","file":"${GATE_REL}","find":"a","replace":"RAISE EXCEPTION '%', 'TEST FAI' || 'LED (X 1): x';","occurrences":1}`,
      ],
    ] as const) {
      const sql = [
        "  -- RED-UNDER: prose",
        `  -- RED-UNDER-M: {"arm":"X 1","apply":[${step}]}`,
      ].join("\n");
      expect(soleError(parseAnnotations(sql, { file: "g.sql" })), `not refused: ${kind}`).toMatch(
        /injects a "TEST FAILED \(" literal \(by string concatenation\)/,
      );
    }
  });

  it("HONEST SCOPE: a spelling the rule CANNOT see, recorded rather than implied", () => {
    // ⛔ This arm asserts the rule's LIMIT. `format('TEST FA%sED (…)', 'IL')`
    // produces the same runtime bytes and contains the needle in neither its
    // direct nor its concatenated form. It parses CLEAN, deliberately — the
    // class is closed by rule 3c (the run-time identity nonce), not here.
    //
    // If this ever starts failing, 3a has been widened and the claim in
    // GRAMMAR.md that "3a is not the closure" must be re-examined, not the
    // test relaxed.
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X 1","apply":[{"kind":"sql","stmt":"DO $x$ BEGIN RAISE EXCEPTION '%', format('TEST FA%sED (X 1): x', 'IL'); END $x$"}]}`,
    ].join("\n");
    const result = parseAnnotations(sql, { file: "g.sql" });
    expect(
      result.errors,
      "3a now catches format() — GRAMMAR.md's honest-scope note is stale and must be updated",
    ).toEqual([]);
    expect(result.structured).toHaveLength(1);
  });

  it("does NOT refuse an ordinary mutation — the rule is narrow, not a blanket ban on editing the gate", () => {
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"${GATE_REL}","find":"generation  BIGINT","replace":"generation  INTEGER","occurrences":1}]}`,
    ].join("\n");
    const result = parseAnnotations(sql, { file: "g.sql" });
    expect(result.errors).toEqual([]);
    expect(result.structured).toHaveLength(1);
  });

  it("the REAL corpus contains no annotation this rule refuses", () => {
    // Measured before shipping the rule: 0 of 30. RE-MEASURED 2026-09-03
    // (plan 164.4-02): 0 of 45. Pinned so the remaining 164.4 backfill cannot
    // quietly introduce the shape and then be "fixed" by relaxing the rule.
    const result = parseFile(
      join(REPO_ROOT, "supabase", "tests", "test_strategy_shares_rls.sql"),
    );
    expect(result.errors).toEqual([]);
    expect(result.structured).toHaveLength(45);
  });

  // ── 164.4 authoring rule (threat T-164.4-01): NO TWIN MAY TARGET A STAND-IN ─
  // A mutation to `scripts/pg-lane/fixtures/**` reddens the gate and would be
  // counted as biting, but what it proved is that the FIXTURE AUTHOR'S GUESS
  // can be broken — the production object the arm defends was never touched.
  // Both polarities, because a rule that refuses everything is no better than
  // one that refuses nothing.
  it("ACCEPTS a step targeting a real migration — the rule refuses a directory, not mutation", () => {
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"supabase/migrations/20260827120000_strategy_shares_generation_model.sql","find":"generation  BIGINT","replace":"generation  INTEGER","occurrences":1}]}`,
    ].join("\n");
    const result = parseAnnotations(sql, { file: "g.sql" });
    expect(result.errors).toEqual([]);
    expect(result.structured).toHaveLength(1);
  });

  it("REFUSES a step targeting a pg-lane stand-in fixture, naming the rule and the prefix", () => {
    // ⛔ EVERY spelling below OPENS THE SAME FILE ON DISK once `materialize`
    // does `join(REPO_ROOT, step.file)` — `scripts/pg-lane/fixtures/` really
    // holds `01-fixture-core.sql` and `03-fixture-compute-jobs.sql`. The last
    // four are not hypotheses: MEASURED 2026-09-02, a prefix test over the RAW
    // spelling refused only the first two and let the rest straight through,
    // and `bad-file-ref` compares `step.file` to the corpus by exact string, so
    // listing the same odd spelling in RED-UNDER-SETUP satisfied that check
    // too. Pinned BY FIXTURE so a future rewrite of `targetsPgLaneFixture`
    // cannot silently narrow back to a string prefix. The case-folded spelling
    // matters because this repo's checkout is case-insensitive (macOS), so
    // `Scripts/PG-Lane/Fixtures/…` opens the identical stand-in.
    for (const target of [
      "scripts/pg-lane/fixtures/01-fixture-core.sql",
      "scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql",
      // The obvious spelling evasion: the same path with a `./` prefix.
      "./scripts/pg-lane/fixtures/01-fixture-core.sql",
      // A `.` segment INSIDE the path — `join` drops it.
      "scripts/pg-lane/./fixtures/03-fixture-compute-jobs.sql",
      // An empty segment from a doubled separator — `join` drops it too.
      "scripts/pg-lane//fixtures/03-fixture-compute-jobs.sql",
      // Case folding: identical file on a case-insensitive filesystem.
      "Scripts/PG-Lane/Fixtures/01-fixture-core.sql",
    ]) {
      const sql = [
        "  -- RED-UNDER: prose",
        `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"${target}","find":"a","replace":"b","occurrences":1}]}`,
      ].join("\n");
      const err = soleError(parseAnnotations(sql, { file: "g.sql" }));
      expect(err, `not refused: ${target}`).toMatch(/targets a pg-lane stand-in fixture/);
      // Evidence, not verdict: the message must say what to do instead.
      expect(err).toMatch(/supabase\/migrations/);
      expect(err).toMatch(/sql step/);
    }
  });

  it("does NOT over-match: a non-fixture path under the SAME directory, and a `fixtures`-prefixed sibling, are accepted", () => {
    // A refusal that refuses everything is as useless as one that refuses
    // nothing. Widening the rule to normalise (drop `.` and empty segments,
    // case-fold) must not turn it into "anything mentioning pg-lane". Both
    // targets are legitimate: `scripts/pg-lane/run.sh` is the lane driver
    // itself (it exists on disk), and a `fixtures-extra/` sibling shares the
    // prefix `fixtures` but is a DIFFERENT directory — the trailing "/" in
    // `PG_LANE_FIXTURE_DIR` is the only thing separating them.
    for (const target of ["scripts/pg-lane/run.sh", "scripts/pg-lane/fixtures-extra/x.sql"]) {
      const sql = [
        "  -- RED-UNDER: prose",
        `  -- RED-UNDER-M: {"arm":"X","apply":[{"kind":"edit","file":"${target}","find":"a","replace":"b","occurrences":1}]}`,
      ].join("\n");
      const result = parseAnnotations(sql, { file: "g.sql" });
      expect(result.errors, `wrongly refused: ${target}`).toEqual([]);
      expect(result.structured).toHaveLength(1);
    }
  });

  it("the REAL corpus contains no twin this rule refuses either — it forbids nothing that exists", () => {
    // MEASURED 2026-09-02 before shipping the rule: 0 of 30 twins in the only
    // annotated file, and `grep -a -c 'RED-UNDER-M:.*"file":"scripts/pg-lane/
    // fixtures/' supabase/tests/*.sql` -> 0 in all 71. RE-MEASURED 2026-09-03
    // (plan 164.4-02): still 0, now of 45 twins. Pinned so the backfill cannot
    // quietly introduce the shape and then be "fixed" by relaxing it.
    const result = parseFile(
      join(REPO_ROOT, "supabase", "tests", "test_strategy_shares_rls.sql"),
    );
    expect(result.errors).toEqual([]);
    expect(
      result.structured.flatMap((a) => a.apply).filter((s) => s.kind !== "sql"),
    ).not.toContainEqual(expect.objectContaining({ file: expect.stringContaining("pg-lane") }));
  });
});

describe("R2-W04 / GRAMMAR rule 3b — a mutation may not REWRITE an arm identity", () => {
  // ⛔ Rule 3a is a rule about how the annotation is SPELLED, and a rule about
  // spelling can be re-spelled around. The general attack carries no
  // `TEST FAILED` text anywhere: it re-points an EXISTING raise so a different
  // arm reports under the arm-under-test's ID. Measured at HEAD against the
  // real gate file, `{"find":"ANON 1a): ","replace":"N1 1a): "}` parsed CLEAN
  // and moved `ANON 1a` from 1 occurrence to 0 and `N1 1a` from 1 to 2 —
  // `RED (identity ok)`, biting +1, for an arm that never ran.
  //
  // So the invariant is stated over the FILE, where it cannot be re-spelled.
  const GATE_REL = "supabase/tests/test_strategy_shares_rls.sql";
  const GATE = join(REPO_ROOT, GATE_REL);

  const retarget = (victim: string, into: string, occurrences: number) => ({
    kind: "edit" as const,
    file: GATE_REL,
    find: `${victim}): `,
    replace: `${into}): `,
    occurrences,
    nth: 1,
  });

  it("the parse-time SPELLING rule does not catch it — which is why 3b exists", () => {
    // Recorded, not lamented. If this ever starts failing, 3b's justification
    // has changed and the comment above must change with it.
    const sql = [
      "  -- RED-UNDER: prose",
      `  -- RED-UNDER-M: {"arm":"N1 1a","apply":[{"kind":"edit","file":"${GATE_REL}","find":"ANON 1a): ","replace":"N1 1a): ","occurrences":1}]}`,
    ].join("\n");
    const result = parseAnnotations(sql, { file: "g.sql" });
    expect(result.errors).toEqual([]);
    expect(result.structured).toHaveLength(1);
  });

  it("REAL GATE FILE: re-pointing another arm's raise is refused by CONTENT", () => {
    const gate = readFileSync(GATE, "utf8");
    const identities = armIdentities(gate);
    const victim = identities.find((id) => id !== "N1 1a");
    expect(victim, "the gate carries no second arm to re-point — update this test").toBeDefined();

    const occurrences = gate.split(`${victim}): `).length - 1;
    const applied = applyFileStep(gate, retarget(victim as string, "N1 1a", occurrences));
    expect(applied.ok, "the fixture's needle no longer matches — re-measure it").toBe(true);

    const detail = identityRewriteDetail(applied.text!, gate, GATE_REL);
    expect(detail, "the failure branches were unchanged — the fixture is not the attack").not
      .toBeNull();
    expect(identityRewriteDetail(gate, applied.text!, GATE_REL)).toMatch(
      /REWRITES a failure branch/,
    );
  });

  it("does NOT fire on an ordinary mutation, nor on one that leaves identities alone", () => {
    // A subtractive rule that fires on everything is as useless as one that
    // fires on nothing.
    const before = "RAISE EXCEPTION 'TEST FAILED (A): x';\nSELECT 1;";
    const after = "RAISE EXCEPTION 'TEST FAILED (A): x';\nSELECT 2;";
    expect(identityRewriteDetail(before, after, "f.sql")).toBeNull();
  });

  it("REAL CORPUS: no annotation that exists today rewrites an identity", () => {
    // Measured before shipping the invariant: 30 arms, 49 file steps, 0
    // violations. RE-MEASURED 2026-09-03 (plan 164.4-02, the reference file's
    // 15 un-twinned sections closed): 45 arms, 59 file steps, 0 violations.
    // RE-MEASURED 2026-09-03 (plan 164.4-04, the ledger_refresh family's 41
    // sections annotated): 86 arms, 97 file steps, 0 violations. `sql` steps
    // are skipped by this walk, so the step count rises by less than the arm
    // count: 15 of the 41 new arms are grant/ownership/DROP drift on the live
    // lane, which is not a file edit and cannot rewrite an identity by 3b.
    // RE-MEASURED 2026-09-03 (plan 164.4-07, the csv-finalize-fold /
    // funding-fees / allocator-derived-equity / user-notes batch's 26 sections):
    // 189 arms, 167 file steps, 0 violations. 24 of the 26 new arms are file
    // edits — this batch's drift is mostly IN the migration text (policy
    // predicates, guard bodies, a CHECK list), so the step count rises almost
    // in step with the arm count for the first time in the phase.
    // RE-MEASURED 2026-09-04 (plan 164.4-08, the csv-double-submit /
    // trust-signals / verified-cohort-rank / downgrade-sweep / scenarios-RLS /
    // series-completeness batch's 30 sections): 219 arms, 205 file steps, 0
    // violations. The step count rises FASTER than the arm count here (38 steps
    // for 30 arms) because several twins are layered migration edits.
    // Pinned so 164.4's remaining backfill cannot introduce the shape and then
    // be "fixed" by relaxing the rule.
    const scan = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    const buffers = new Map<string, string>();
    let armsSeen = 0;
    let stepsSeen = 0;
    const violations: string[] = [];

    for (const { result } of scan.results) {
      for (const ann of result.structured) {
        if (ann.waiver) continue;
        armsSeen += 1;
        buffers.clear();
        for (const step of ann.apply) {
          if (step.kind === "sql") continue;
          stepsSeen += 1;
          const abs = join(REPO_ROOT, step.file);
          if (!buffers.has(step.file)) buffers.set(step.file, readFileSync(abs, "utf8"));
          const text = buffers.get(step.file) as string;
          const applied = applyFileStep(text, step);
          if (!applied.ok) {
            violations.push(`${ann.arm}: ${step.file} occurrence-mismatch (${applied.actual})`);
            continue;
          }
          const detail = identityRewriteDetail(text, applied.text as string, step.file);
          if (detail !== null) violations.push(`${ann.arm}: ${detail}`);
          buffers.set(step.file, applied.text as string);
        }
      }
    }

    expect(violations).toEqual([]);
    // Non-vacuity: the walk must actually have walked something.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02): 272 arms / 264 file steps,
    // MEASURED, not derived from the previous pair. The two new gates added 10
    // arms carrying 11 file steps — more steps than arms once again, and from
    // the same LAYERED class: the derive gate's arm 2 must defeat BOTH halves
    // of an api_key dedup that is enforced twice over, and the copy-parity
    // gate's 3/F-3 must stand down the migration's own H5b post-verify beside
    // the sentence it shortens. One of the 10 is a `sql` step and carries no
    // needle at all, which is why 10 arms did not add 10 of each.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-03): 296 arms / 292 file steps,
    // MEASURED. The retention gate added 25 twins of which ONE is a waiver — so
    // it added 24 to `armsSeen`, which skips waivers, and 28 file steps. More
    // steps than arms again, and from three named causes: three twins are
    // LAYERED because migration 20260826140000 self-verifies the body it
    // deploys, one is layered because the status scope is enforced twice over,
    // and one twin is a `sql` step carrying no needle at all.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-04): 324 arms / 331 file steps,
    // MEASURED and RUN — both integers came back off the runner and the
    // assertion, not off arithmetic on the pair above. The reaper gate added 28
    // twins, all non-waiver, carrying 39 file steps plus ONE `sql` step (the
    // `2` unschedule) that carries no needle. That is 11 more steps than arms,
    // the widest gap any batch has had, and it has three named causes: FIVE
    // twins are LAYERED against a migration that self-verifies the body it
    // deploys (20260803130000's STEP 2, four times, and 20260802120000's STEP 7
    // once); SIX mutate TWO migrations at once because the deployed cron body /
    // the bridge and the stamp trigger are INDEPENDENT defences of one
    // invariant and a single-step mutation is silently repaired by the other;
    // and `1/re-base` needs FOUR steps because a `pg_get_functiondef` anchor is
    // also satisfied by a COMMENT inside the body (deferred-items D-164.4.1-04-1).
    // Corpus-wide `sql` steps: 101 of 432 total steps.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-05): 363 arms / 384 file steps,
    // MEASURED and RUN. The reconcile-sweep gate added 39 twins, all non-waiver,
    // carrying 53 file steps and NO `sql` step. That is 14 more steps than arms,
    // the widest gap any batch has had, and the cause is named once and applies
    // to all of them: migration 20260819150000 SELF-VERIFIES nearly every text
    // anchor the gate's Part 1 makes, so THIRTEEN of the 39 twins are LAYERED --
    // a single-step body mutation aborts the apply instead of reddening the arm
    // (one of them needs THREE steps, because that STEP 2 pins the readmit
    // ceiling twice over: once as a literal and once as a shape). Corpus-wide
    // `sql` steps: still 101, of 485 total steps.
    // ⛔ RE-MEASURED 2026-09-05 (review findings CR-01/CR-02 of
    // 164.4.1-REVIEW.md): 361 arms / 381 file steps. BOTH numbers were RUN, not
    // derived from the pair above. The reconcile-sweep gate lost THREE `edit`
    // steps and gained ONE `sql` step, in one move:
    //   * `2/JOB-04` traded its gate-self `edit` for a live-DB `sql` step
    //     (`DELETE FROM cron.job WHERE jobname =
    //     'reconcile_dropped_enqueue_sweep'`) plus 5 measured `1/JOB-04`
    //     neuters — arm kept, -1 file step, +1 `sql` step.
    //   * `3/JOB-04` and `4/JOB-04` were RECLASSIFIED as named INVARIANTs and
    //     have no annotation at all now — -2 arms, -2 file steps.
    // MEASURED over scanCorpus at that commit:
    // `arms=361 waivers=0 fileSteps=381 sqlSteps=102 totalSteps=483`.
    // ⚠️ RE-BLESSED 2026-09-05, one step LOWER, and deliberately not auto-bumped
    // by the agent that broke it — this pin exists to force a conscious
    // re-blessing, so bumping the number you just changed defeats it. The review
    // then found TWO MORE arms of the CR-01 class (`2/whole-block/JOB-04` and
    // `3/tick 1/JOB-04`) claiming in prose that no production mutation could
    // reach them; both were REFUTED on real lanes and given production twins.
    // `2/whole-block/JOB-04`'s old gate-self twin carried TWO `edit` steps
    // (declare `v_g`; seed it and extend `v_seeded`); its production twin
    // carries ONE. `3/tick 1/JOB-04` went 1 -> 1. ARMS ARE UNCHANGED at 361, so
    // no floor moved — this is a step-count pin, not a floor.
    // MEASURED at this commit: `arms=361 waivers=0 fileSteps=380 sqlSteps=102
    // totalSteps=482`.
    // ⚠️ CURRENCY 2026-09-06 (phase 164.2 plan 07): arms 361 -> 369 and file
    // steps 380 -> 396. ONE new annotated gate,
    // test_sync_status_curated_sentence_survives.sql, with eight twins: arm 0
    // is a single `sql` post-apply step (no needle), and the seven behavioural
    // arms carry 2 + 2 + 2 + 3 + 2 + 2 + 3 = 16 `edit` steps, every one of them
    // LAYERED — the byte change to the bridge's branch, plus the stand-down of
    // the 20260906120000 self-verify anchor that would otherwise abort the
    // apply and leave no arm able to be the first failure.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 05): arms 369 -> 380 and file
    // steps 396 -> 404. ELEVEN new arms from TWO sources, not one — SEVEN in the
    // new gate test_analytics_service_settings_and_vault_tick.sql (plan 02) and
    // FOUR in the two EXISTING ledger gates (plan 04: arms K and L in each,
    // completing the fail-closed truth table beside arm A). Only EIGHT file
    // steps came with the eleven arms, which is FEWER steps than arms for the
    // first time in this series and has one cause: three of the new gate's arms
    // are `sql` steps that carry no file edit at all. Separately, plan 04's
    // re-point of all 27 pre-existing edit-kind twins in the two ledger gates
    // onto 20260907130000 moved no COUNT — the same steps, aimed at the
    // superseding migration, ten of them disambiguated with `nth` because that
    // migration CREATE OR REPLACEs both bodies.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7, SQL-fixer pass): arms 380 -> 384 and
    // file steps 404 -> 406. FOUR new arms, all four in the SAME gate — the
    // fixer grew test_analytics_service_settings_and_vault_tick.sql from 7 arms
    // to 11. TWO of the four carry no file edit (they are `sql` steps), which
    // is why steps moved by only two while arms moved by four, and why sqlSteps
    // moved 109 -> 111 in lockstep.
    // MEASURED at this commit over scanCorpus: `arms=384 waivers=0
    // fileSteps=406 sqlSteps=111 totalSteps=517`.
    // ⚠️ CURRENCY 2026-09-11 (phase 164.8.6 VAULTTICKFIX, plan 05): arms
    // 384 -> 392 and file steps 406 -> 411. EIGHT new arms, from THREE gates
    // rather than one, all of them RED-UNDER-M twins of the phase's two new
    // migrations:
    //   * TWO in test_analytics_service_settings_and_vault_tick.sql (plan 01) —
    //     V2, the single-space vault key that must still RAISE
    //     `analytics_service_key missing from vault` (the empty-key hole
    //     VAULTTICK-EMPTYKEY-01 names), and G1, service_role EXECUTE handed
    //     back to the tick callable.
    //   * THREE in EACH of test_ledger_refresh_fanout.sql and
    //     test_ledger_refresh_composite_arm.sql (plan 03) — S1 (the
    //     whole-grantee-set GRANT arm) plus the dormancy instrument pair
    //     M1 / M2 (flag row absent / invisible must post a `cron_runs` row
    //     naming the cause).
    // ⚠️ WHY STEPS MOVED BY FIVE AND NOT EIGHT: three of the eight are `sql`
    // steps carrying no file edit at all — the same shape the 2026-09-07 block
    // above records — so sqlSteps moved 111 -> 116 while fileSteps moved
    // 406 -> 411. Arms and steps are DIFFERENT derivations; each went stale on
    // its own schedule here too.
    // ⚠️ WHAT DID NOT MOVE, AND COULD HAVE: plan 03 re-pointed all 30 of the
    // pre-existing edit-kind twins in the two ledger gates onto the SUPERSEDING
    // migration 20260911130000, and re-observed every one biting afterwards
    // (both gates 20/20/0). Had the re-point been split from the apply-list
    // extension, up to 30 arms would have gone `no-red` — unabsorbable, since
    // WAIVED_CEILING is 0. WAIVED_CEILING stays 0; waivers stay 0.
    // ⛔ RUN, not reasoned about. MEASURED at this commit over scanCorpus:
    // `arms=392 waivers=0 fileSteps=411 sqlSteps=116 totalSteps=527`, and
    // corroborated by a clean-tree full-corpus lane run — `arms: 392/392/0`,
    // `biting: 392`, `lane-invocations: 392` (the two independent tallies
    // AGREE), `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
    // exit 0. RECORD: 164.8.6-05-SUMMARY.md beside 164.8.6-05-FLOORS.log.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plans 01 + 02):
    // arms 392 -> 394 and file steps 411 -> 413. TWO new arms, both `edit`-kind
    // twins in test_ledger_refresh_fanout.sql, so arms and steps moved by the
    // SAME two this time — unlike the 2026-09-11 move above, where three of the
    // eight were `sql` steps carrying no file edit. Do not read that agreement
    // as a rule; they remain different derivations.
    //   * P — reverts the widened lifecycle conjunct
    //     ('published','pending_review','private') back to the narrow pair in
    //     20260917120000_ledger_fanout_admit_private.sql, against a fixture at
    //     status = 'private'. It proves the cohort this phase repaired.
    //   * Q — the cohort-agreement arm. Its twin adds a SIXTH status to
    //     20260716130000_strategies_status_private.sql's CHECK list, so what it
    //     proves is that a FUTURE status is caught, not merely the one this
    //     phase happened to add.
    // ⚠️ WHAT DID NOT MOVE, AND COULD HAVE: plan 01 re-pointed all 16 pre-existing
    // edit-kind twins in test_ledger_refresh_fanout.sql onto the superseding
    // migration 20260917120000 IN THE SAME COMMIT as the apply-list entry. Split
    // from it, every one of the 16 would have mutated text that
    // `CREATE OR REPLACE` overwrites before the first assertion — applying
    // cleanly, reporting `no-red`, and unabsorbable since WAIVED_CEILING is 0.
    // WAIVED_CEILING stays 0; waivers stay 0. FILES_FLOOR stays 46.
    // ⛔ RUN, not reasoned about. Corroborated by three clean-tree full-corpus
    // lane runs by the orchestrator — `arms: 394/394/0`, `biting: 394`,
    // `lane-invocations: 394` (the two independent tallies AGREE),
    // `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, exit 0.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): arms
    // 395 -> 397 and file steps 414 -> 416. ONE new annotated gate,
    // supabase/tests/test_prod_prober_cadence.sql, with TWO twins — arm G1
    // (invert the staleness comparison) and arm S1 (widen the ceiling), each a
    // single `edit` step against 20260918120000_prod_prober_cadence.sql. No
    // layering, no `sql` step, so arms and steps moved by the SAME two. This
    // is a NEW FILE, unlike most prior CURRENCY entries above which only added
    // arms to an existing one — FILES_FLOOR moves too (see the full-corpus
    // MEASURED reading recorded beside scripts/mutation-runner/run.mjs's own
    // FILES_FLOOR/ARMS_FLOOR constants, never restated as a number here).
    // MEASURED via `node scripts/mutation-runner/run.mjs --file
    // supabase/tests/test_prod_prober_cadence.sql`: both arms RED (identity
    // ok), biting 2/2.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 02): arms
    // 397 -> 402 and file steps 416 -> 421. FIVE new arms in the SAME file
    // plan 01 added — O1, A1, N1, U1, V1 — each a single `edit` step against
    // 20260918120000_prod_prober_cadence.sql, no layering and no `sql` step,
    // so arms and steps moved by the SAME five. This lands in an
    // ALREADY-annotated file, unlike plan 01's entry above, so FILES_FLOOR
    // does not move. MEASURED via `node scripts/mutation-runner/run.mjs
    // --file supabase/tests/test_prod_prober_cadence.sql`: all seven arms RED
    // (identity ok), biting 7/7 — and corroborated by two clean-tree
    // full-corpus lane runs: `arms: 402/402/0`, `biting: 402`,
    // `lane-invocations: 402` (the two independent tallies AGREE), exit 0.
    // ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05): arms
    // 402 -> 411 and file steps 421 -> 428. NINE new arms in ONE NEW annotated
    // gate, supabase/tests/test_strategy_sync_cursors_rls.sql — the behavioural
    // RLS gate over public.strategy_sync_cursors. ⛔ ARMS AND STEPS DID NOT MOVE
    // BY THE SAME AMOUNT HERE, unlike both 2026-09-18 entries above: of the nine
    // twins SEVEN are `edit` steps and TWO are `sql` steps, and this walk skips
    // `sql`, so arms moved by nine and steps by seven. That asymmetry is the
    // normal case (see the 2026-09-11 entry, which moved by eight and five) —
    // the lockstep the two entries above record was a coincidence of their
    // shape. This is a NEW FILE, so FILES_FLOOR moves too (see the MEASURED
    // reading recorded beside scripts/mutation-runner/run.mjs's own
    // FILES_FLOOR/ARMS_FLOOR constants, never restated as a number here).
    // MEASURED over `scanCorpus` at this commit by replaying THIS derivation:
    // `armsSeen 411 stepsSeen 428`, `filesTotal 75`, `annotated 48`, waivers 0.
    // ⚠️ CURRENCY 2026-09-20 (Phase 164.5.1.4 SYNCCURSOR, round 3): arms
    // 412 -> 413 and file steps 429 -> 429 — THE TWO DERIVATIONS DID NOT MOVE
    // TOGETHER, and that is the whole content of this entry. The one new arm is
    // "0", the applied-ness gate in the already-annotated
    // supabase/tests/test_strategy_sync_cursors_rls.sql, added when the file's
    // `RAISE NOTICE 'SKIP:'; RETURN;` was reverted to the house hard failure
    // (sql-tests fails a run on a printed whole-file skip) and the revert left a
    // new SECTION with no twin. Its twin is a `sql` step —
    // `DROP TABLE public.strategy_sync_cursors` on the live lane — and NOT a
    // migration edit, because 20260919120000 self-verifies the relation it
    // creates, so a renamed CREATE aborts the apply and no arm could be the
    // first failure. This walk SKIPS `sql` steps, so `armsSeen` moved by one
    // and `stepsSeen` by zero. The file was already annotated, so FILES_FLOOR
    // stays 48 and the denominator stays 75.
    // ⛔ BOOKKEEPING GAP IN THE ENTRY ABOVE, recorded rather than quietly fixed:
    // the 2026-09-19 note records armsSeen 402 -> 411 / stepsSeen 421 -> 428
    // while the pins it sat on read 412 / 429. The un-narrated +1/+1 was round
    // 2's POLICY 4 PRECONDITION arm (an `edit` twin) in the same gate, narrated
    // beside ARMS_FLOOR in scripts/mutation-runner/run.mjs and nowhere else.
    // This entry takes 412 -> 413 and 429 -> 429, from 412 / 429.
    // MEASURED over `scanCorpus` at this commit by replaying THIS derivation:
    // `armsSeen 413 stepsSeen 429`, `filesTotal 75`, `annotated 48`, waivers 0.
    // ⛔ CURRENCY 2026-09-21 (Phase 164.9 plan 04, discovered stale during a
    // fix round -- this pin does not restate the symbol `ARMS_FLOOR`, so a
    // grep for that literal string never finds it, and it was missed when
    // `scripts/mutation-runner/run.mjs`'s ARMS_FLOOR and its two OTHER
    // dependent files were moved in the same plan's Task 3): 413 -> 422 and
    // 429 -> 441. Nine arms landed since the 412/413 entry above, not six:
    // the three from this plan's Task 1/2 (reaper, retention, reconcile,
    // 1+1+2=4 edit steps) were never reflected here either, plus the six
    // added by this fix round (reaper own-1/foreign, retention own-1/foreign
    // -- 1 edit step each -- and reconcile own/foreign -- 2 edit steps each,
    // an edit + a self-verify re-base -- 4+8=12 edit steps total; all
    // non-waived, none `sql`). RUN, not reasoned about: `npx vitest run
    // src/__tests__/mutation-annotation-parser.test.ts -t "REAL CORPUS: no
    // annotation that exists today rewrites an identity"` reported the exact
    // actual values, which is why the totals above (413->422, +9 arms;
    // 429->441, +12 steps) are recorded as the measurement, not derived from
    // a hand count.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 10,
    // [164.8.1-TEST-ANALYTICS-URL-PROD]): 422 -> 423, and `stepsSeen` 441 ->
    // 441, UNMOVED. ONE new arm, D1, in the already-annotated
    // test_analytics_service_settings_and_vault_tick.sql, carrying ONE `sql`
    // step (an ALTER TABLE that NARROWS the destination allow-list).
    // ⛔ THE UNMOVED HALF WAS PREDICTED WRONG AND THE RUN CORRECTED IT, which is
    // the whole reason these pins are MEASURED and not derived: this entry was
    // first written `441 -> 442` on the reasoning that a `sql` step is still a
    // step, and the run answered `expected 441 to be 442`. This walk only
    // enumerates steps it can read an identity-rewrite out of — a `sql` step
    // carries neither a `find` nor an `anchor`, so it contributes nothing here,
    // exactly as it contributes nothing to `needles.length` below. ⛔ Do not
    // "restore" the +1: it is a step the CORPUS has and this DERIVATION does
    // not, and the two are different questions. RUN, not reasoned about.
    // ⛔ CORRECTED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix):
    // 423 -> 426, and `stepsSeen` 441 -> 441, UNMOVED.
    // THIS PIN WAS ALREADY STALE AND ALREADY RED BEFORE THIS FIX TOUCHED IT.
    // Plan 03 Task 2 added TWO arms in the new file
    // test_api_keys_sync_status_sign_in_failed.sql and moved ARMS_FLOOR,
    // `totalAnchored` and the GREEN_LOG fixture — but not this derivation, nor
    // the file-count pins below, nor the value-keyed registry in
    // gate-family-meta.test.ts. So `armsSeen` read 425 against a pin of 423 at
    // HEAD. The review fix's third arm takes the measurement to 426; the pin
    // moves once, to the MEASURED value, rather than being walked 423 -> 425
    // -> 426 through a state nothing was ever at.
    // `stepsSeen` does NOT move, and that is measured, not reasoned: all three
    // of this file's arms carry `sql` steps, and a `sql` step has neither a
    // `find` nor an `anchor`, so this walk — which only enumerates steps it can
    // read an identity-rewrite out of — sees nothing. Exactly the trap the
    // 2026-09-21 note above records being predicted wrong and corrected by the
    // run. RUN, not reasoned about.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): `armsSeen`
    // 426 -> 428 and `stepsSeen` 441 -> 443. TWO new arms, both named N, one
    // in each of the already-annotated test_ledger_refresh_fanout.sql and
    // test_ledger_refresh_composite_arm.sql (plan 03, OPS-08-F2: one poisoned
    // candidate beside a healthy one). Unlike the `sql`-step arms above, each
    // carries ONE `edit` step with a `find` (`v_failed := v_failed + 1;` ->
    // `+ 0;`), so this walk DOES see it and both pins move by two. MEASURED:
    // this file's own run read `expected 428 to be 426` at the pre-move pin,
    // and `stepsSeen` was re-run separately after `armsSeen` moved.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 1):
    // `armsSeen` 428 -> 445 and `stepsSeen` 443 -> 460. SEVENTEEN new arms:
    // N2, T, N3, U, V1, V2 and W in EACH ledger gate, and ADMIN 1, ANON 1 and
    // USER 1 in the new test_cron_runs_rls.sql. Each carries ONE `edit` step
    // with a `find`, so both pins move by seventeen. MEASURED: this file's own
    // run read `expected 445 to be 428` and `expected 460 to be 443` at the
    // pre-move pins.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): `armsSeen` 445 -> 449
    // and `stepsSeen` 460 -> 464. FOUR new arms: W/deadlock in EACH ledger
    // gate, and ANON 2 and USER 2 in test_cron_runs_rls.sql. Each carries ONE
    // `edit` step with a `find`, so both pins move by four.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): `armsSeen` 449 -> 453
    // and `stepsSeen` 464 -> 476. FOUR new arms, L1-L4, all in the NEW gate
    // supabase/tests/test_mark_rpc_bridge_advisory_lock.sql; their layered twins
    // carry twelve `find`-bearing steps between them, so the two pins move by
    // different amounts. MEASURED: this file's own run read `expected 453 to be
    // 449`, then, re-run after `armsSeen` moved, `expected 476 to be 464`.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): `armsSeen`
    // 449 -> 474 and `stepsSeen` 464 -> 477. TWENTY-FIVE new arms (the 24 of the
    // new test_api_keys_account_identity.sql and 6f CCXT in
    // test_api_keys_venue_identity_uniq.sql), but only THIRTEEN carry an `edit`
    // step with a `find` (ACCT-h/e/i/j, HIST-writes/enqueues/reset/revoked/
    // live/value/owner, RECON-twin/ok); the other twelve are `sql` steps. So
    // the two pins move by DIFFERENT amounts. MEASURED: this file's own run
    // read `expected 474 to be 449` and `expected 477 to be 464` at the
    // pre-move pins.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B pre-merge review
    // fixes): `armsSeen` 474 -> 483 and `stepsSeen` 477 -> 487. NINE new
    // arms in test_api_keys_account_identity.sql, all `edit` steps with a
    // `find`, plus a SECOND edit step on the existing HIST-owner twin (it now
    // removes both ownership layers). MEASURED: this file's run read
    // `expected 483 to be 474` and then `expected 487 to be 477` at the pre-move
    // pins.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): `stepsSeen`
    // 487 -> 488, `armsSeen` unmoved. HIST-running's twin gained a SECOND
    // edit step: the RPC now tests for a running job twice, and a one-step
    // twin on either test alone was MEASURED NO-RED on the pg-lane. MEASURED:
    // this file's run read `expected 488 to be 487` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2), HIST-lock: `armsSeen`
    // 483 -> 484 and `stepsSeen` 488 -> 489 (one new arm with one `edit` step).
    // MEASURED: this file's run read `expected 484 to be 483` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3), HIST-retry: `armsSeen`
    // 484 -> 485 and `stepsSeen` 489 -> 490 (one new arm with one `edit` step).
    // MEASURED: this file's run read `expected 485 to be 484` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4), HIST-tenant: `armsSeen`
    // 485 -> 486 and `stepsSeen` 490 -> 491 (one new arm with one `edit` step).
    // MEASURED: this file's run read `expected 486 to be 485` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes), HIST-requeued:
    // `armsSeen` 486 -> 487 and `stepsSeen` 491 -> 492 (one new arm with one `edit`
    // step). MEASURED: this file's run read `expected 487 to be 486` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): `armsSeen` 491 and
    // `stepsSeen` 504, the UNION of the two lineages above. Over the common base
    // (449 / 464) this branch added 4 arms / 12 steps (L1-L4) and origin/main added
    // 38 arms / 28 steps (test_api_keys_account_identity.sql and 6f CCXT); the two
    // sides touch disjoint gate files. MEASURED on the merged tree by this file's own run.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): `armsSeen` 491 -> 506
    // and `stepsSeen` 504 -> 534. FIFTEEN new arms, all in the NEW gate
    // supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql; each layered
    // twin carries TWO `find`-bearing steps (the production edit, then the body's
    // self-verify anchor stood down), so the two pins move by different amounts.
    // MEASURED: this file's own run read `expected 506 to be 491`, and the needle
    // census below read `expected 534 to be 504`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): `armsSeen`
    // 506 -> 507 and `stepsSeen` 534 -> 536: ONE new arm, W-LOWTWIN, in the same gate
    // file, with one layered twin of two `find` steps. MEASURED: this file's own run read
    // `expected 507 to be 506`, and the needle census below read `expected 536 to be 534`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): `armsSeen`
    // 507 -> 509 and `stepsSeen` 536 -> 540: TWO new arms, W-C39SIB and W-C39INTRO, in the
    // same gate file, each with one layered twin of two `find` steps. MEASURED: this file's own
    // run read `expected 509 to be 507`, and the needle census below read `expected 540 to be 536`.
    // ⭐ CURRENCY 2026-09-27 (merge of origin/main into Phase 167.1.2 PR C1): `armsSeen`
    // 509 -> 513 and `stepsSeen` 540 -> 544, C1's four D-18 arms (one `edit` step each)
    // joining CLAIMPAIR's count. MEASURED on the merged tree.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): `armsSeen` 513 -> 545 and
    // `stepsSeen` 544 -> 595: plan 12's test_refresh_fanout_zero_snapshot_bootstrap.sql (32 arms,
    // 51 file steps) reached this branch without its census commits. MEASURED: this file's run
    // read `expected 545 to be 513`, then `expected 595 to be 544`.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): `armsSeen` 545 -> 553 and `stepsSeen` 595 -> 611: the NEW gate test_compute_job_fence_errcode.sql (8 arms, each twin carrying two `edit` steps with a `find`, 16 file steps). MEASURED: this file's run read `expected 553 to be 545`, then `expected 611 to be 595`.
// ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): `armsSeen` 553 -> 555 and `stepsSeen` 611 -> 614: the NEW gate test_enqueue_race_loss_40001.sql (2 arms; R1's twin carries two `edit` steps with a `find`, R2's one, 3 file steps). MEASURED: this file's run read `expected 555 to be 553`, then `expected 614 to be 611`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): `armsSeen` 555 -> 556 and `stepsSeen` 614 -> 615: arm R3 in test_enqueue_race_loss_40001.sql, whose twin carries one `edit` step with a `find`. MEASURED: this file's run read `expected 556 to be 555`, then `expected 615 to be 614`.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): `armsSeen` 556 -> 574 and `stepsSeen` 615 -> 668: the TWO NEW gates test_sync_status_bridge_residues.sql (16 arms, 49 file steps) and test_sync_status_bridge_lock.sql (2 arms, 4 file steps). MEASURED: this file's run read `expected 574 to be 556` and the needle census below read `expected 668 to be 615`.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): `armsSeen` 574 -> 578: the NEW gate test_for_quants_leads_contact_dedupe.sql (4 arms, every twin a single `sql` step, so `stepsSeen` is read below).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): `armsSeen` 578 -> 591 and `stepsSeen` 668 -> 700: the NEW gate test_sync_status_analytics_scope.sql (13 arms, 32 file steps). MEASURED: this file's run read `expected 591 to be 578`, then `expected 700 to be 668`.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, founder D-09): `armsSeen` 591 -> 593: arms D9 and D10 in the ALREADY-ANNOTATED test_sync_status_analytics_scope.sql, whose twins each carry one `edit` step (`stepsSeen` is read below).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, round 3): `armsSeen` 593 -> 597: arms D11 to D14 in the ALREADY-ANNOTATED test_sync_status_analytics_scope.sql.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, review fix round 4, founder D-10): `armsSeen` 597 -> 599: arms D15 and D16 in the ALREADY-ANNOTATED test_sync_status_analytics_scope.sql. MEASURED: `expected 599 to be 597`.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): `armsSeen` 599 -> 605: the NEW gate test_truncate_revoke_anon_authenticated.sql (6 arms, TRUNC 1 to TRUNC 6, every twin a single `sql` step, so `stepsSeen` stays 716). MEASURED: one full lane run on the merged tree printed `arms: 605/605/0` and `biting: 605`, and this file reads `armsSeen` 605 / `stepsSeen` 716.
    // ⭐ CURRENCY 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main): `armsSeen` 605 -> 610: FIVE arms, VERB 1 to VERB 5, added to test_truncate_revoke_anon_authenticated.sql. Every twin is a `sql` step, so `stepsSeen` and the file counts do not move.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): `armsSeen` 610 -> 615: the NEW gate test_btcusdview_native_balance.sql (5 arms, every twin a single `sql` step, so `stepsSeen` is unchanged). MEASURED: this file's run read `expected 615 to be 610`.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): `armsSeen` 615 -> 630 on the tree merged with origin/main: the TWO NEW gates test_cron_sync_tick.sql (8 arms) and test_strategy_analytics_trade_fetch_provenance.sql (7 arms), beside the BTCUSDVIEW gate main already counted. MEASURED by one full runner run of the merged tree (`arms: 630/630/0`); `stepsSeen` is read below.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): `armsSeen` 630 -> 638 on the tree merged with origin/main: the TWO NEW gates test_allocator_holdings_per_key_unique.sql (6 arms, every twin a `sql` step) and test_commit_scenario_batch_fingerprint_unpriced.sql (2 arms, three `edit` file steps). MEASURED by one full runner run (`arms: 638/638/0`); `stepsSeen` is read below.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): `armsSeen` 638 -> 643 on the tree merged with origin/main: the NAVBREACH gate test_strategy_analytics_computed_at_success_only.sql (5 arms; arm 0 is a single `sql` step, C1 and F1 carry two `edit` steps each, A1 and A2 one each). MEASURED: the full lane run printed `arms: 643/643/0`, `biting: 643`, and this file's run read `expected 643 to be 638`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): `armsSeen` 638 -> 656: the NEW gate test_api_keys_history_reconstruct_marker.sql (18 arms: C1, B1-B8, A1-A3, K1, F1, R1-R4). MEASURED: this file's run read `expected 656 to be 638`, and ONE full lane run printed `arms: 656/656/0`, `biting: 656`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, D-18): `armsSeen` 656 -> 661: arms D1-D5 added to the same gate for migration 20261014120100. MEASURED: this file's run read `expected 661 to be 656`, and ONE full lane run printed `arms: 661/661/0`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): `armsSeen` 661 -> 668: arms B9-B12 (SFH-2, WR-01, WR-02), D6-D7 (O-1) and R5 (O-2) added to the same gate. MEASURED: this file's run read `expected 668 to be 661`, and ONE full lane run printed `arms: 668/668/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): `armsSeen` 668 -> 673: the union of both branches, RECONMARKER's 668 plus NAVBREACH's FIVE (the 643 above is main's count with NAVBREACH alone, the 668 is RECONMARKER's with it absent). MEASURED: this file's run read `expected 673 to be 668` at the merged tree, and ONE full lane run printed `arms: 673/673/0`, `biting: 673`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): `armsSeen` 673 -> 683: the NEW gate test_get_published_trade_venues.sql adds ten biting arms. MEASURED off the full lane run on the tree merged with origin/main: `arms: 683/683/0`, `biting: 683`.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): `armsSeen` 638 -> 652: the NEW gate test_ops_staleness_check.sql (14 arms, S1 to S13 and G1). MEASURED: this file's run read `expected 652 to be 638`, and one full lane run printed `arms: 652/652/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): `armsSeen` 683 -> 697: the ops_staleness_check gate's fourteen arms (S1-S13, G1) join the ten DISCOVERYPHONE arms on one corpus. MEASURED: this file's run read `expected 697 to be 683`, and one full lane run on the committed merged tree printed `arms: 697/697/0`, `biting: 697`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): `armsSeen` 673 -> 684: +12 arms of the NEW gate test_refresh_fanout_owed_key_reconstruct.sql (plan 04), -1 for arm N5 moved out of test_refresh_fanout_zero_snapshot_bootstrap.sql (it asserted the inverse of SC-2; arm O1 holds the new behaviour). MEASURED: this file's run read `expected 684 to be 673`, and ONE full lane run printed `arms: 684/684/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): `armsSeen` 684 -> 689: +5 arms (O11, O11i, O11g, O12, O12g) in test_refresh_fanout_owed_key_reconstruct.sql. MEASURED: this file's run read `expected 689 to be 684`, and ONE full lane run printed `arms: 689/689/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): `armsSeen` 689 -> 692: +3 arms (O13, O13l, O13r) in test_refresh_fanout_owed_key_reconstruct.sql. MEASURED: this file's run read `expected 692 to be 689`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): `armsSeen` 697 -> 716: the owed-key gate's 20 arms less N5 moved out of the 167.1.2 gate (+19 net) join main's 697. MEASURED: this file's run read `expected 716 to be 697`, and the full lane run printed `arms: 716/716/0`, `biting: 716`.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): `armsSeen` 716 -> 723 on the tree merged with origin/main (1cde77edf): the NEW gate test_strategies_anon_grants.sql (7 arms: GRANT 1-4, WRITE 1-2, KEEP 1). MEASURED: this file's run read `expected 723 to be 716`, and ONE full lane run on the committed merge printed `arms: 723/723/0`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): `armsSeen` 723 -> 732: +10 arms of the NEW gate test_sync_status_computed_at_runner_only.sql (N1 to N10), -1 for arm D15 retired from test_sync_status_analytics_scope.sql. MEASURED: this file's run read `expected 732 to be 723`, and ONE full runner run on the merged tree printed `arms: 732/732/0`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): `armsSeen` 723 -> 740: the THREE NEW gates test_fan_in_failure_cascade.sql (8 arms), test_fan_in_lock_order_race.sql (3) and test_bridge_outcomes_decision_delete_cascade.sql (6). MEASURED: this file's run read `expected 740 to be 723`, and the full lane run printed `arms: 740/740/0`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): `armsSeen` 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: this file's run read `expected 743 to be 740`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): `armsSeen` 752 -> 755, +3 biting arms (FL6 and FL7 in test_fan_in_lock_order_race.sql, OD8 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: this file's run read `expected 755 to be 752`, and ONE full runner run read `arms: 755/755/0`, `biting: 755`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): `armsSeen` 755 -> 756, +1 biting arm (FL8 in test_fan_in_lock_order_race.sql, the retry bound). MEASURED: this file's run read `expected 756 to be 755`.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): `armsSeen` 723 -> 738: the NEW gate test_okx_archive_rebuild.sql (15 arms, 0-14). MEASURED: the full runner run printed `arms: 738/738/0`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 756 -> 771, MEASURED: this pin read `expected 771 to be 756` on the merged tree (main's corpus plus test_okx_archive_rebuild.sql's 15 arms).
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): `armsSeen` 771 -> 776, +5 arms of the NEW gate test_commit_scenario_batch_fingerprint_sameday_empty.sql (migration 20261027120000: sameday-empty-dropped, sameday-nonempty-kept, later-warnings-poll-kept, warnings-empty-kept, older-empty-day-kept). MEASURED: this file's run read `expected 776 to be 771`, and ONE full lane run printed `arms: 776/776/0`.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): `armsSeen` 776 -> 777, +1 arm (`sameday-empty-sibling-older`) in test_commit_scenario_batch_fingerprint_sameday_empty.sql. MEASURED: this file's run read `expected 777 to be 776`, and ONE full lane run printed `arms: 777/777/0`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): `armsSeen` 777 -> 788, +11 arms of the NEW gate test_replace_allocator_equity_snapshots_window.sql. MEASURED: this file's run read `expected 788 to be 777`, and ONE full lane run printed `arms: 788/788/0`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): `armsSeen` 788 -> 792, +4 arms (12-15) of test_replace_allocator_equity_snapshots_window.sql. MEASURED: this pin read `expected 792 to be 788`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): `armsSeen` 792 -> 803, the +11 arms of the NEW gate test_api_key_nav_marks.sql. MEASURED: this file's run read `expected 803 to be 792`, and ONE full lane run printed `arms: 803/803/0`, `biting: 803`.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE, plan 01): `armsSeen` 803 -> 806, the +3 arms (P1, P2, P3) of test_ledger_refresh_fanout.sql.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 1, D-04): `armsSeen` 806 -> 807, the +1 arm P4 of test_ledger_refresh_fanout.sql.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 2, SFH-2 N1): `armsSeen` 807 -> 808, the +1 arm P5 of test_ledger_refresh_fanout.sql.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): `armsSeen` 803 -> 811, the +8 arms of the NEW gate test_allocator_trade_reads.sql. MEASURED: this file's run read `expected 811 to be 803`, and ONE full lane run printed `coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`.
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): both moves above started from the same base; the merged corpus is re-read by this file's run.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `armsSeen` 816 -> 829, the +13 arms; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `armsSeen` 829 -> 848, the +19 arms; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 2): `armsSeen` 857 -> 862, the +5 arms (B5e, B5f, B5g, W1c, W1d of test_bridge_outcome_deltas_derived.sql); copied from ONE full lane run (`coverage: files 83/110`, `arms: 862/862/0`, `biting: 862`).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): `armsSeen` 862 -> 859, the -3 arms (R1, R2 and R5 of test_api_keys_history_reconstruct_marker.sql, retired by D-04); copied from ONE full lane run (`coverage: files 83/110`, `arms: 859/859/0`, `biting: 859`).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `armsSeen` 859 -> 791, the -68 arms of the four retired gate files (test_replace_allocator_equity_snapshots_window.sql 15, test_allocator_equity_pre_terminus_flag.sql 2, test_refresh_fanout_zero_snapshot_bootstrap.sql 31, test_refresh_fanout_owed_key_reconstruct.sql 20); copied from ONE full lane run (`coverage: files 79/106`, `arms: 791/791/0`, `biting: 791`). MEASURED: this file's run read `expected 791 to be 859`.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `armsSeen` 791 -> 801, the +10 twinned arms of the NEW gate test_compute_job_metadata_merge.sql (arms 1 to 10; arm 11 is an untwinned control). MEASURED: this file's run read `expected 801 to be 791`, and the narrowed runner run printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): `armsSeen` 801 -> 803, the +2 twinned arms 12 and 13 of test_compute_job_metadata_merge.sql (the marker mentions compute_jobs only in its UPDATE; the retraction reaches compute_jobs first in its UPDATE). MEASURED: this file's run read `expected 803 to be 802` once arm 12 alone was counted.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, plan 20): `armsSeen` 803 -> 809, the +6 twinned arms 7 to 12 of test_get_verified_cohort_rank_gate.sql (the D-15 cohort record gate). MEASURED: this file's run read `expected 809 to be 803`, and the narrowed runner run on that file printed `arms: 11/11/0`, `biting: 11`.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, review round 1 fix, D-18): `armsSeen` 809 -> 811, the +2 twinned arms 13 and 14 of test_get_verified_cohort_rank_gate.sql (the min-N floor per rank, and the Max DD decile over the whole cohort). Read off the runner's own `arms:` line.
    // ⭐ CURRENCY 2026-11-10 (Phase 194.2 FIGURERESIDUALS, plan 03, D-01): `armsSeen` 811 -> 815, the +4 twinned arms 15 to 18 of test_get_verified_cohort_rank_gate.sql (a malformed first date, last date or headline_since leaves the annualised cohort, and the unreadable arm precedes the observation arm). Arm 12 was rewritten in place, not added. MEASURED by ONE full runner run: `arms: 815/815/0`.
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): `armsSeen` 815 -> 830, the 15 twinned arms of the NEW gate test_contact_requests_insert_intro_authz.sql. Read off `coverage: files 81/108`, `arms: 0/830/0` from `--parse-only`, and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (15 annotated arms); the FULL local run was not run on this host (disk).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `armsSeen` 830 -> 845, the 15 twinned arms of the NEW gate test_enqueue_dedup_record_retract.sql. Read off `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms).
// ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): `armsSeen` 845 -> 846, the +1 twinned arm DPC-SKIP of test_enqueue_dedup_record_retract.sql. MEASURED: this file's run read `expected 846 to be 845`, and `--parse-only` printed `arms: 0/846/0`.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): `armsSeen` 848 -> 864, the +16 twinned arms in four existing gates (staleness I-N +6, composite CL +1, fan-out NA1-NA4 and SK1-SK3 +7, dedup FINALIZE-WIZARD-SHAPE and CSV-FINALIZE-SHAPE +2). MEASURED: this file's run read `expected 864 to be 848`, and `--parse-only` printed `coverage: files 82/109`, `arms: 0/864/0`; the exit-0 SUBSET run of the four gates printed `arms: 109/109/0`, `biting: 109`. No file joined.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): `armsSeen` 864 -> 867, the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql. MEASURED: `--parse-only` read `arms: 0/867/0`.
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `armsSeen` 867 -> 891, the 24 twinned arms of the NEW gate test_mt5_server_clock_readings.sql. MEASURED: this file's run read `expected 891 to be 867`; `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `armsSeen` 891 -> 901, the 10 twinned arms of the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `armsSeen` 901 -> 910, the 9 twinned arms of the NEW gate test_auth_user_has_password.sql. MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 01): `armsSeen` 910 -> 914, the 4 twinned arms 6v-writes, 6v-check-blank, 6v-omitted and 6v-no-grant of the EXISTING gate test_api_keys_venue_identity_uniq.sql. MEASURED: this file's run read `expected 914 to be 910`, and `--parse-only` printed `coverage: files 85/112`, `arms: 0/914/0`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `armsSeen` 914 -> 927, the 13 twinned arms of the NEW gate test_swap_account_slot.sql. MEASURED: `--parse-only` printed `arms: 0/927/0` and `coverage: files 86/113`; the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): `armsSeen` 927 -> 940, +13 twinned arms: 11 in test_swap_account_slot.sql (one per refusal branch left unpinned, plus the NULL-server inherit, the demoted holder's server clear, the over-long server and the tab/newline login and server) and 2 in test_api_keys_venue_identity_uniq.sql (6v-writes-ws, 6v-check-ws). MEASURED: this file's run read `expected 940 to be 927`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `armsSeen` 910 -> 979, the 69 twinned arms of the seven NEW phase gates (14 + 6 + 5 + 8 + 21 + 11 + 4). MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 13): `armsSeen` 1020 -> 1021, +1 twinned arm (6v-owner-read) in the EXISTING gate test_api_keys_venue_identity_uniq.sql. MEASURED: this file's run read `expected 1021 to be 1020`, and `--parse-only` printed `arms: 0/1021/0`.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): `armsSeen` 1021 -> 1033, the 12 twinned arms of the NEW gate test_commit_scenario_batch_venue_server_identity.sql. MEASURED: this file's run read `expected 1033 to be 1021`, `--parse-only` printed `arms: 0/1033/0` and `coverage: files 94/121`, and the `--file` diagnostic run printed `arms: 12/12/0`, `biting: 12`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): `armsSeen` 1033 -> 1041, the 8 twinned arms of the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: `--parse-only` printed `arms: 0/1041/0`.
    // ⭐ CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): `armsSeen` 1041 -> 1050, plan 10's +9 twinned arms (5 in test_api_keys_venue_identity_uniq.sql, 4 in test_api_keys_account_identity.sql) on top of main. MEASURED: this file's run read `expected 1050 to be 1041`, `--parse-only` printed `arms: 0/1050/0` and `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-26 (poll_positions venue gate, migration 20261126180000): `armsSeen` 1074 -> 1079, +5 twinned arms in test_enqueue_poll_positions_cohort.sql.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): `armsSeen` 1079 -> 1085, the 6 twinned arms (1a, 1b, 2a, 2b, 3, 4) of the NEW gate test_client_role_timeouts.sql. MEASURED: `--parse-only` printed `arms: 0/1085/0`. stepsSeen does not move: all six twins are `sql` steps, which this walk skips.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `armsSeen` 1085 -> 1099, the 14 twinned arms of the two NEW gates test_insert_api_key_rpc.sql (R1 to R8) and test_api_keys_user_id_immutable.sql (1a, 1b, 2a, 2b, 3, 4), migration 20261127120100. MEASURED: `--parse-only` printed `arms: 0/1099/0`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): `armsSeen` 1099 -> 1100, +1 twinned arm (R9 in test_insert_api_key_rpc.sql). MEASURED: `--parse-only` printed `arms: 0/1100/0`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02, re-based onto Phase 242): `armsSeen` 1110 -> 1119, the 9 twinned arms of the NEW gate test_strategy_analytics_unit_segments.sql.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): `armsSeen` 1126 -> 1132, +6 twinned arms (2s, 2a, 2b, 2c, 2w in test_api_keys_insert_not_client_writable.sql, '5c fence restored' in test_api_keys_exchange_not_user_writable.sql). MEASURED: `--parse-only` printed `arms: 0/1132/0`.
    // ⭐ CURRENCY 2026-11-28 (Phase 243 DBBACKSTOP, plan 10 fix round 1, WR-02 + RLS-M1): `armsSeen` 1132 -> 1134, +2 twinned arms (2w-m, 2w-q) in test_api_keys_insert_not_client_writable.sql, both `sql` steps, so `stepsSeen` and `needles.length` do not move. MEASURED: `--parse-only` printed `arms: 0/1134/0`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): `armsSeen` 1134 -> 1143, the 9 twinned arms of the NEW gate test_compute_job_seed_hold.sql.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): `armsSeen` 1143 -> 1118, read off `node scripts/mutation-runner/run.mjs --parse-only` (`arms: 0/1118/0`) and agreeing with ONE full run (`arms: 1118/1118/0`): the NEW test_deadleftovers_drop.sql (+11), test_allocator_trade_reads.sql and test_api_keys_history_reconstruct_marker.sql deleted, ARM G1 of test_sync_status_analytics_scope.sql retired.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `armsSeen` 1118 -> 1127. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `arms: 0/1127/0`, and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`; the NEW test_log_audit_event_worker_only_deny.sql (9 arms, the surviving D1-D4, D6, D7, D5, R3, R4 of the retired marker gate) is +1 file and +9 arms.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix SFH M1): `armsSeen` 1127 -> 1128, +1 twinned arm, C3, in test_deadleftovers_drop.sql (INT-01 exact-match UPDATE). MEASURED: `--parse-only` printed `arms: 0/1128/0`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): `armsSeen` 1128 -> 1140. +12 twinned arms (GRANT 5a, GRANT 5b; 1b, 2b, 3b, 4b, 7, 7b, 8, 8b, 9, 9b). MEASURED: `--parse-only` printed `arms: 0/1140/0`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `armsSeen` 1140 -> 1145, the 5 twinned arms of the NEW test_apply_test_ledger_class.sql. MEASURED: `--parse-only` printed `arms: 0/1145/0`.
    // ⭐ CURRENCY 2026-12-02 (Phase 246 ALERTREADERS, plan 10 and review fixes): `armsSeen` 1145 -> 1167, +22 twinned arms in test_ops_staleness_check.sql (16 -> 38). MEASURED: ONE full run printed `arms: 1167/1167/0`, exit 0.
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): `armsSeen` 1167 -> 1170, +3 twinned arms (KA1, KA2, SK5) in test_ledger_refresh_fanout.sql.
    // ⭐ CURRENCY 2026-12-06 (Phase 265 CARRIEDMEDIUMS, plans 01 and 02, re-based onto Phase 266): +2 twinned arms (6v-check-normal-form in test_api_keys_venue_identity_uniq.sql, a `sql` twin; SWAP-lockset in test_swap_account_slot.sql, an `edit` twin), no file joined. MEASURED on the merged tree: `--parse-only` printed `coverage: files 103/130`, `arms: 0/1172/0`.
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): 1172 -> 1180, +8 twinned arms D1 to D8 in the NEW test_prod_prober_dispatch.sql. MEASURED off the failing assertion (`expected 1180 to be 1172`) and the full lane run's `arms: 1180/1180/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): 1180 -> 1191, +11 twinned arms in the NEW test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1191 to be 1180`) and `--parse-only`'s `arms: 0/1191/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, review CR-01 fix): 1191 -> 1192, +1 twinned arm (SUPERSEDED) in test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1192 to be 1191`) and `--parse-only`'s `arms: 0/1192/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, round-2 review fix): 1192 -> 1194, +2 twinned arms (SUPERSEDED-NEW-ROW, LOCK-BEFORE-WRITE) in test_refresh_snapshot_capture_restore.sql. MEASURED off `--parse-only`'s `arms: 0/1194/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review fix): 1194 -> 1199, +5 twinned arms (SUPERSEDED-INFLIGHT-WRITER, INFLIGHT-OTHER-STRATEGY, INFLIGHT-STATUS, INFLIGHT-KIND, INFLIGHT-CHAIN-EXCLUDED) in test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1199 to be 1194`) and `--parse-only`'s `arms: 0/1199/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): 1199 -> 1200, +1 twinned arm (SUPERSEDED-QUEUED-WRITER) in test_refresh_snapshot_capture_restore.sql. MEASURED: `--parse-only` printed `arms: 0/1200/0`; the DIAGNOSTIC run of the file printed `arms: 20/20/0`, `biting: 20`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): 1200 -> 1215, +15 twinned arms 1 to 15 in the NEW test_clear_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `arms: 0/1215/0`; the DIAGNOSTIC run of the file printed `arms: 15/15/0`, `biting: 15`.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): 1215 -> 1225, +10 twinned arms in the NEW test_anon_dollar_columns_revoke.sql. MEASURED: ONE full run printed `arms: 1225/1225/0`, `biting: 1225`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): 1225 -> 1249, +24 twinned arms in the NEW test_read_strategy_dollar_figures.sql. MEASURED: ONE full run printed `arms: 1249/1249/0`, `biting: 1249`; the failing assertion read `expected 1249 to be 1225`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-1 review fix SFH-M2): 1249 -> 1250, +1 twinned arm (NO-ANALYTICS) in test_read_strategy_dollar_figures.sql (24 -> 25 arms). MEASURED: ONE full run printed `arms: 1250/1250/0`, `biting: 1250`; the failing assertion read `expected 1250 to be 1249`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): 1250 -> 1269, +19 twinned arms in the NEW test_authenticated_dollar_columns_revoke.sql (the three rewritten 285.1 gates kept their arm counts). MEASURED: ONE full run printed `arms: 1269/1269/0`, `biting: 1269`; the failing assertion read `expected 1269 to be 1250`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 1269 -> 1364, +95 twinned arms: +38 in the NEW test_key_lifecycle_recompute.sql, +56 in the NEW test_key_lifecycle_tombstone.sql and +1 in test_api_keys_account_identity.sql (45 -> 46). MEASURED: ONE full run printed `arms: 1364/1364/0`, `biting: 1364`; the failing assertion read `expected 1364 to be 1269`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes WR-02, WR-03, SFH-01): 1364 -> 1373, +9 twinned arms (+3 in test_key_lifecycle_tombstone.sql 56 -> 59, +6 in test_key_lifecycle_recompute.sql 38 -> 44). MEASURED: ONE full run printed `arms: 1373/1373/0`, `biting: 1373`; the failing assertion read `expected 1373 to be 1364`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2: R2-01, R2-02, R2-03): 1373 -> 1378, +5 twinned arms (+4 in test_key_lifecycle_tombstone.sql 59 -> 63, +1 in test_key_lifecycle_recompute.sql 44 -> 45). MEASURED off the failing assertion (`expected 1378 to be 1373`); ONE full run on the final bytes printed `arms: 1378/1378/0` and `biting: 1378` (rows `sections 63 / judged 63 / annotated 63 / waived 0 / biting 63` and `sections 45 / judged 45 / annotated 45 / waived 0 / biting 45`).
    // ⭐ CURRENCY 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): 1378 -> 1379, the +1 twinned arm KD-SWEEP-IFUNREF-HOLDINGS (one `edit` step) in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): 1379 -> 1386, the +7 twinned arms R1 to R7 (one `edit` step each) in test_ops_staleness_check.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): 1386 -> 1399, the +13 twinned arms KD-LIFECYCLE-KEEPS-DERIVED, KD-SANITIZE-DERIVED, -FAMILIES, -CONTROL, KD-ERASED-WRITE-DROPPED, -LIVE-NAME, -RENAMED, -LOCK, KD-SANITIZE-REPEAT, KD-SANITIZE-SCENARIOS, -CONTROL, KD-ERASED-SCENARIO-DROPPED, KD-SANITIZE-REPEAT-SCENARIOS in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): 1399 -> 1413, +14 twinned arms in the NEW test_direct_database_access.sql. Its twins are all `sql` steps, so `stepsSeen` and `needles` do not move.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 1413 -> 1432, +14 in the NEW test_profiles_and_strategy_references.sql and +5 in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql): 1432 -> 1435, +3 twinned arms (INTRO-REPLACES, INTRO-ADDS, INTRO-CANDIDATE) in test_contact_requests_insert_intro_authz.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 1432 -> 1441, the +8 twinned arms KR1 to KR8 of the new test_key_link_race.sql and KD-SWEEP-CRON-SHARE-BATCH in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): 1441 -> 1452, KD-SWEEP-CRON-OLDER-KEY, -OLDER-MEMBER, -SAME-TIME-KEY, -SAME-TIME-MEMBER, -SUBMITTED, -EDITED, -WINDOW, -EDITED-WINDOWS, -WORKER-WRITE and -NEW-KEY in test_key_lifecycle_tombstone.sql (83 -> 93), KR9 in test_key_link_race.sql (8 -> 9).
    // Merged on top of 20261223050000 (+3 INTRO arms): 1452 -> 1455.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056000_bridge_outcomes_stay_valid_and_owned.sql): 1455 -> 1459, OD9 to OD12 in test_bridge_outcomes_decision_delete_cascade.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): +18 twinned arms in the new test_strategy_owner_limits.sql and STORAGE-WRITE in test_direct_database_access.sql, 1459 -> 1478.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261224056040_approval_names_the_review_it_saw.sql): six twinned arms (VERSION-*, KEEP-VERSION, INPUTS-CHANGED, KEEP-INPUTS) join test_strategy_owner_limits.sql, 18 -> 24. 1478 -> 1484.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224056200_blocked_draft_does_not_stop_the_sweep.sql): 1484 -> 1494, KD-SWEEP-CRON-BLOCKED, -BLOCKED-REPORT, -OWNER-CAP, -CAP-TURN, -KEY-INDEX and -NO-FULL-READ in test_key_lifecycle_tombstone.sql, KR10 to KR13 in test_key_link_race.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056500_outcome_batch_rescores_and_fills_windows.sql): 1494 -> 1505, W2, W2b to W2g, Q1, Q1b to Q1d in test_bridge_outcome_deltas_derived.sql.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056600_intro_requests_written_by_the_server.sql): 1505 -> 1495, ten arms retired because the policy they tested is gone. `stepsSeen` and `needles` do not move: no retired twin held an `edit` step.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 1495 -> 1500, the five twinned arms of the new test_internal_columns_and_unused_rules.sql. No `edit` step, so `stepsSeen` and `needles` stay.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql): 1500 -> 1502, arms 6 and 7 of test_get_published_trust_signals.sql.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056900_intro_request_reads.sql): 1502 -> 1503, CR-NOTE in test_direct_database_access.sql. No `edit` step, so `stepsSeen` and `needles` stay.
    // MERGE 2026-12-31: the two notes below count from the same base; the numbers here hold both.
    // ⭐ CURRENCY 2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql): 1503 -> 1506, arms Q1 to Q3 of test_sync_status_marked_refresh_protected.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 1503 -> 1535, +32 in the NEW test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058800_clear_erased_log_details.sql): 1535 -> 1543, +8 in test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 1546 -> 1550, +4 in the NEW test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 1550 -> 1564, +14 in the NEW test_deletion_request_insert.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): 1564 -> 1572, +8 twinned arms: O to U in test_ledger_refresh_staleness.sql (24 sections) and TB1 in test_ledger_refresh_fanout.sql (51 sections).
    expect(armsSeen).toBe(1572);
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `armsSeen` 1100 -> 1109, the 9 twinned arms (1a, 1b, 1c, 2, 3, 4, 5a, 5b, 6) of the NEW gate test_strategy_analytics_unit_segments.sql. MEASURED: `--parse-only` printed `arms: 0/1109/0` and `coverage: files 100/127`; the --file diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): `armsSeen` 1110 -> 1117, the 7 twinned arms of the NEW gate test_strategy_analytics_anon_grants.sql (GRANT 1, GRANT 2, GRANT 3, GRANT 4, WRITE 1, WRITE 2, KEEP 1). MEASURED: `--parse-only` printed `arms: 0/1117/0`.
    // ⭐ CURRENCY 2026-10-07 (founder D-09): `stepsSeen` 700 -> 702 (D9 and D10, one file step each). MEASURED: this file's run read `expected 702 to be 700`.
    // ⭐ CURRENCY 2026-10-08 (round 3): `stepsSeen` 702 -> 711. The seven new file steps of D11 to D14 (2 + 1 + 2 + 2) and a net +2 from the rewritten S1 to S5, G1 and G3 twins (the side list is one declared constant now, so S1 drops a stand-down and S2 to S4 gain one). MEASURED: this file's run read `expected 711 to be 702`.
    // ⭐ CURRENCY 2026-10-08 (round 4): `stepsSeen` 711 -> 716, the five file steps of the D15 twin (3) and the D16 twin (2); the D10, D11 and D12 twins were retargeted, not grown.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): `stepsSeen` 716 -> 729: +13 file steps across the two NEW gates across the 15 new arms (the delta is the measured value, not a per-arm count). MEASURED: this file's run read `expected 729 to be 716`.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): `stepsSeen` 729 -> 732: +3 file steps, the two `edit` steps of the unpriced-dropped twin and the one of the older-marker-ignored twin in test_commit_scenario_batch_fingerprint_unpriced.sql. The six twins of the per-key gate are `sql` steps and move nothing.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): `stepsSeen` 732 -> 738, the 6 `edit` file steps of the computed_at success-only gate. MEASURED: this file's run read `expected 738 to be 732`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): `stepsSeen` 732 -> 748: +16 file steps, the edit steps of the new gate (C1 2, B1-B8 1 each, R1 2, R2 1, R3 1, R4 2); its A1-A3, K1 and F1 twins are single `sql` steps. MEASURED: this file's run read `expected 748 to be 732`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, D-18): `stepsSeen` 748 -> 752: +4 file steps (D1-D4, one `edit` each; D5 is a `sql` step). MEASURED: this file's run read `expected 752 to be 748`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): `stepsSeen` 752 -> 760: +8 file steps (B9-B12 and D6-D7 one `edit` each, R5 two: the gate list and the layered verify needle). MEASURED: this file's run read `expected 760 to be 752`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): `stepsSeen` 760 -> 766: NAVBREACH's 6 `edit` file steps on top of RECONMARKER's 760 (738 above is main's count, 760 RECONMARKER's). MEASURED: this file's run read `expected 766 to be 760`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): `stepsSeen` 766 -> 775: +9 file steps in the NEW gate test_get_published_trade_venues.sql (TV-shape 4 layered `edit` steps; TV-1, TV-unpublished, TV-unpublished-composite, TV-strategy-keys and TV-distinct-lower one `edit` each; its TV-secdef, TV-searchpath, TV-anon-exec and TV-auth-exec twins are single `sql` steps). MEASURED: this file's run read `expected 775 to be 766`.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): `stepsSeen` 732 -> 745: +13 file steps across the 14 arms of the NEW gate test_ops_staleness_check.sql (13 `edit` twins and one `sql` twin; the delta is the measured value, not a per-arm count). MEASURED: this file's run read `expected 745 to be 732`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): `stepsSeen` 775 -> 788: +13 file steps in the ops_staleness_check gate (13 `edit` twins; G1 is a single `sql` step). MEASURED: this file's run read `expected 788 to be 775`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): `stepsSeen` 766 -> 779: the owed-key gate's 15 file steps (plan 04 summary: 12 twins carry 15 steps), -1 for N5's edit step and -1 for N4d, whose re-expressed twin edits ONE copy (the bk marker term) where the done-list twin edited two. MEASURED: this file's run read `expected 779 to be 766`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): `stepsSeen` 779 -> 784: one file step for each of the five new twins (O11, O11i, O11g, O12, O12g). MEASURED: the needle test read `expected 784 to be 779`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): `stepsSeen` 784 -> 787: one file step for each of the three new twins (O13, O13l, O13r). MEASURED: the needle test read `expected 787 to be 784`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): `stepsSeen` 788 -> 809: +21 file steps from the owed-key gate (15 at plan 04, +5 at the first fix round, +3 at the second, -1 for N5's edit step, -1 for N4d's second copy). MEASURED: the needle test read `expected 809 to be 788`.
    // ⭐ NOTE 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): `stepsSeen` stays 809 with the anon grants gate in the corpus: all 7 of its twins are one `sql` step each, which this count does not include. MEASURED: this file's run read 809 with the gate present.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): `stepsSeen` 809 -> 828: +19 file steps across the NEW gate test_sync_status_computed_at_runner_only.sql and the scope gate's re-pointed twins (D15's retired); the split is not decomposed here. MEASURED: this file's run read `expected 828 to be 809`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): `stepsSeen` 809 -> 840: +31 file steps across the THREE new gates' 17 twins (gate A 8 arms, gate B 3, gate C 6). MEASURED: this file's run read `expected 840 to be 809`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): `stepsSeen` 840 -> 847: +6 file steps across the three new twins (FL4 2, FL5 2, OD7 2) and +1 for the FC5 twin, which now stands both loop exits down. MEASURED: this file's run read `expected 847 to be 840`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base 809 (-> 847 FANINGRAPH, -> 828 166.5). MEASURED on the merged tree, never summed: this file's run read `expected 866 to be 847`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): `stepsSeen` 866 -> 873, the net of the file steps across the five touched twins (FL4, FL5, FC5, FC6 re-pointed, FL6, FL7, OD8 new). MEASURED, not summed: the needle test read `expected 873 to be 866`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): `stepsSeen` 873 -> 875, the two file steps of the FL8 twin. MEASURED: this file's run read `expected 875 to be 873`.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): `stepsSeen` 809 -> 821: +12 file steps from the NEW gate test_okx_archive_rebuild.sql (its 15 arms carry 12 non-`sql` steps, MEASURED not derived). MEASURED: this file's run read `expected 821 to be 809`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 875 -> 887, MEASURED: re-read on the merged tree by this pin, never by adding the two branches' moves.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): `stepsSeen` 887 -> 892, +5 file steps: the sameday_empty gate's five twins carry one `edit` step each on migration 20261027120000, and the unpriced gate's three `edit` steps were retargeted to that migration, not added (its step count is unchanged). MEASURED: this file's run read `expected 892 to be 887`.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): `stepsSeen` 892 -> 893, +1 file step: the new arm's twin carries one `edit` step on migration 20261027120000. MEASURED: this file's run read `expected 893 to be 892`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): `stepsSeen` 893 -> 901, +8 file steps from the NEW gate test_replace_allocator_equity_snapshots_window.sql (its 11 arms carry 8 non-`sql` steps, MEASURED not derived). MEASURED: the 3c needle pin read `expected 901 to be 893`, the same count.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): `stepsSeen` 901 -> 905, +4 file steps (one `edit` step per new arm 12-15). MEASURED: the 3c needle pin read `expected 905 to be 901`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): `stepsSeen` 905 -> 916, the +11 file steps of the NEW gate test_api_key_nav_marks.sql. MEASURED: this file's run read `expected 916 to be 905`.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE, plan 01): `stepsSeen` 916 -> 919, the +3 file steps of arms P1, P2 and P3 (one `edit` step each on migration 20261030120000). MEASURED: this file's run read `expected 919 to be 916`.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 1, D-04): `stepsSeen` 919 -> 920, the +1 `edit` step of arm P4 on migration 20261030120000.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 2, SFH-2 N1): `stepsSeen` 920 -> 921, the +1 `edit` step of arm P5 on migration 20261030120000.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): `stepsSeen` 916 -> 924, the +8 file steps of the NEW gate test_allocator_trade_reads.sql. MEASURED: this file's run read `expected 924 to be 916`.
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): both moves above started from the same base; the merged corpus is re-read by this file's run.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `stepsSeen` 929 -> 942, the +13 file steps; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `stepsSeen` 942 -> 966, the +24 file steps; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 2): `stepsSeen` 975 -> 981, the +6 file steps (B5e carries two edits, B5f, B5g, W1c and W1d one each); measured by this file's run (`expected 981 to be 975`).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): `stepsSeen` 981 -> 975, the -6 file steps (R1 two edits, R2 one, R5 two, and R4's second edit; R3 and R4 keep one each); measured by this file's run (`expected 859 to be 862` and `expected 975 to be 981`).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `stepsSeen` 975 -> 888, the -87 file steps of the four retired gate files. MEASURED: this file's run read `expected 888 to be 975`.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `stepsSeen` 888 -> 896, the +8 file steps (arms 3 to 10, one `edit` each); arms 1 and 2 are `sql` steps, which this walk skips. MEASURED: this file's run read `expected 896 to be 888`.
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): `stepsSeen` 896 -> 898, the +2 file steps (arms 12 and 13, one `edit` each), the same +2 as `needles.length`. MEASURED: this file's run passes at 898 and not at 897.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, plan 20): `stepsSeen` 898 -> 923, +25 file steps: arms 7 to 12 carry 2 + 3 + 2 + 3 + 3 + 9 `edit` steps (the runner replaces one occurrence per step, so a three-copy predicate edit is three steps), and arm 0 gains 3 (it now renames in both migrations of the chain).
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, review round 1 fix, D-18): `stepsSeen` 923 -> 927, +4 file steps: arm 13 carries 1 `edit` step, arm 14 carries 2, and arm 0 gains 1 (the Max DD numerator it renames now occurs twice in the migration, the second being the migration check that reads it back).
    // ⭐ CURRENCY 2026-11-10 (Phase 194.2 FIGURERESIDUALS, plan 03, D-01): `stepsSeen` 927 -> 943, +16 file steps: arms 15, 16, 17 and 18 carry 3 `edit` steps each (a three-copy predicate edit is three steps) = +12, and arm 0 gains 4 (it now renames in all three migrations of the chain). Arms 11 and 12 keep their step counts after the retarget.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `stepsSeen` 943 -> 956, +13 file steps contributed by the NEW gate test_enqueue_dedup_record_retract.sql. MEASURED, not derived: the sibling `needles.length` pin read `expected 956 to be 943` over the same corpus.
// ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): `stepsSeen` 956 -> 957, the +1 file step of the new DPC-SKIP twin. MEASURED: this file's run read `expected 957 to be 956`.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): `stepsSeen` 965 -> 981, +16 file steps contributed by the 16 new twins. MEASURED, not derived: this file's run read `expected 981 to be 965`.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): `stepsSeen` 981 -> 984, +3 file steps (one edit step per new twin: NA5, NA6, SK4).
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `stepsSeen` 984 -> 1008, +24 file steps (one edit step per twin) contributed by the NEW gate test_mt5_server_clock_readings.sql. MEASURED: the sibling pin read `expected 1008 to be 984` and `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `stepsSeen` 1008 -> 1018, +10 file steps (one edit step per twin) contributed by the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `stepsSeen` 1018 -> 1028, +10 file steps contributed by the NEW gate test_auth_user_has_password.sql (nine twins, one edit step each, and arm 6's twin carries two edits). MEASURED: this file's run read `expected 1028 to be 1018`; `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 01): `stepsSeen` 1028 -> 1030, +2 file steps: 6v-writes and 6v-omitted each carry one migration `edit` step, while 6v-check-blank and 6v-no-grant are `sql` steps, which this walk skips. MEASURED: the parser test read `expected 1030 to be 1028` at the old pin.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `stepsSeen` 1030 -> 1042, +12 file steps contributed by the NEW gate test_swap_account_slot.sql (twelve `edit` steps; the one `sql` step in SWAP-acl is skipped by this walk). MEASURED: this file's run read `expected 1042 to be 1030`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225, merge of plans 03 and 04): `stepsSeen` 1042 -> 1041. Plan 03 retargeted twin 3f in test_wizard_session_idempotency.sql to one DECLARE edit on A1's body, dropping one file step. MEASURED on the merged branch: `expected 1041 to be 1042`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): `stepsSeen` 1041 -> 1055, +14 file steps: the 13 new twins carry one `edit` step each, and 6v-writes-ws carries two. MEASURED: this file's run read `expected 1055 to be 1041`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `stepsSeen` 1028 -> 1130, +102 file steps contributed by the seven NEW phase gates, read off the run, never summed. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): `stepsSeen` 1171 -> 1186, +15 file steps in the NEW gate test_commit_scenario_batch_venue_server_identity.sql (one `edit` per arm, three for exchange-partitions-server-count, two for marker-links-ambiguous-key). MEASURED: this file's run read `expected 1186 to be 1171`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): `stepsSeen` 1186 -> 1195, +9 file steps in the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: this file's run read `expected 1195 to be 1186`.
    // ⭐ CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): `stepsSeen` 1195 -> 1199, +4 file steps from plan 10's arms and rewritten twins, read off the run, never summed. MEASURED: this file's run read `expected 1199 to be 1195`.
    // ⭐ CURRENCY 2026-11-26 (poll_positions venue gate, migration 20261126180000): `stepsSeen` 1220 -> 1232, +12 file steps in test_enqueue_poll_positions_cohort.sql (five new twins of two edits each, and P7's twin edits both migrations, +2).
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `stepsSeen` 1232 -> 1242, +10 file steps: 6 in test_insert_api_key_rpc.sql (R1, R3, R5, R6, R7 `edit`, R8 `insert-after`; R2 and R4 are `sql`) and 4 in test_api_keys_user_id_immutable.sql (2a, 2b, 3, 4 `edit`; 1a and 1b are `sql`).
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): `stepsSeen` 1242 -> 1243, +1 `edit` file step (R9's twin swaps two credential parameters in the INSERT's VALUES list).
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05, re-based onto Phase 243): `stepsSeen` 1243 -> 1252, +9 file steps, MEASURED off the failing assertion (`expected 1252 to be 1243`), never summed.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02, re-based onto Phase 242): `stepsSeen` 1252 -> 1254, +2 `edit` file steps in test_strategy_analytics_unit_segments.sql.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): `stepsSeen` 1254 -> 1258, +4 `edit` file steps (2a, 2b, 2c in test_api_keys_insert_not_client_writable.sql and '5c fence restored' in test_api_keys_exchange_not_user_writable.sql; 2s and 2w are `sql` steps). MEASURED off the failing assertion (`expected 1258 to be 1254`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): 1258 -> 1266, +8 `edit` file steps in the NEW gate test_compute_job_seed_hold.sql.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): `stepsSeen` 1266 -> 1259, MEASURED off the failing assertion (`expected 1259 to be 1266`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `stepsSeen` 1259 -> 1267, +8 `edit` file steps in the NEW gate test_log_audit_event_worker_only_deny.sql (its ninth arm, D5, is a `sql` step), MEASURED off the failing assertion (`expected 1267 to be 1259`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix SFH M1): `stepsSeen` stays 1267 although C3 adds an arm: its twin is a `sql` step, and `stepsSeen` counts file steps (edits) only. MEASURED off the failing assertion (`expected 1267 to be 1268`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): `stepsSeen` 1267 -> 1277. +10 `edit` file steps (GRANT 5a and GRANT 5b 1 each, 1b 3, 2b 2, 3b 2, 4b 1); the six `sql`-step twins (7, 7b, 8, 8b, 9, 9b) add none. MEASURED off the failing assertion, never summed.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `stepsSeen` 1277 -> 1282, +5 `edit` file steps (one per LEDGER-CLASS twin, each on the gate's own CASE). MEASURED off the failing assertion (`expected 1282 to be 1277`), never summed.
    // ⭐ CURRENCY 2026-12-02 (Phase 246 ALERTREADERS): `stepsSeen` 1282 -> 1304, the file steps of those 22 arms. MEASURED off the failing assertion (`expected 1304 to be 1282`), never summed.
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): `stepsSeen` 1304 -> 1307, the three file steps of arms KA1, KA2 and SK5 (one `edit` step each). MEASURED off the failing assertion (`expected 1307 to be 1304`), never summed.
    // ⭐ CURRENCY 2026-12-06 (Phase 265 CARRIEDMEDIUMS, re-based onto Phase 266): 1307 -> 1308, the one file step of the SWAP-lockset `edit` twin (the `sql` twin adds none). MEASURED off the failing assertion (`expected 1308 to be 1307`).
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): 1308 -> 1316, +8 steps from test_prod_prober_dispatch.sql (the step count is the assertion's own reading, not derived from the arm count). MEASURED off the failing assertion (`expected 1316 to be 1308`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): 1316 -> 1324, +8 steps from test_refresh_snapshot_capture_restore.sql (the step count is the assertion's own reading, not derived from the arm count). MEASURED off the failing assertion (`expected 1324 to be 1316`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, review CR-01 fix): 1324 -> 1325, +1 step (the SUPERSEDED arm's one edit). MEASURED off the failing assertion (`expected 1325 to be 1324`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, round-2 review fix): 1325 -> 1327, +2 steps (one edit each for SUPERSEDED-NEW-ROW and LOCK-BEFORE-WRITE; the SUPERSEDED edit only changed its find text). MEASURED off the failing assertion.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review fix): 1327 -> 1332, +5 steps (one edit for each of the five new arms). MEASURED off the failing assertion (`expected 1332 to be 1327`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): 1332 -> 1333, +1 step (one edit for the new arm SUPERSEDED-QUEUED-WRITER; INFLIGHT-STATUS keeps its one edit). MEASURED off the failing assertion (`expected 1333 to be 1332`).
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): 1333 -> 1346, +13 steps from test_clear_compute_job_seed_hold.sql (its 13 `edit` steps; arm 1's and arm 15's post-apply `sql` steps are not file steps). MEASURED off the failing assertion; the step count is the assertion's own reading, not derived from the arm count.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): 1346 -> 1347, +1 `edit` step in test_anon_dollar_columns_revoke.sql (F2; the other nine twins are `sql` steps). MEASURED by the parser over the real corpus.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): 1347 -> 1365, +18 file steps in test_read_strategy_dollar_figures.sql (its `edit` steps; the `sql` twins are not file steps). MEASURED by the parser over the real corpus: the sibling `needles.length` assertion read `expected 1365 to be 1347`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-1 review fix SFH-M2): 1365 -> 1366, +1 `edit` step (NO-ANALYTICS, the LEFT JOIN -> JOIN twin). MEASURED by the parser over the real corpus.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): 1366 -> 1372, +6 file steps across the NEW test_authenticated_dollar_columns_revoke.sql and the in-place twin edits of the three rewritten 285.1 gates (test_anon_dollar_columns_revoke.sql, test_strategies_anon_grants.sql, test_strategy_analytics_anon_grants.sql); the split between the four files is not separately measured. MEASURED off the failing assertion (`expected 1372 to be 1366`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 1372 -> 1422, +50 file steps across the two NEW key-lifecycle gates and the in-place account-identity twin; the split between the three files is not separately measured. MEASURED off the failing assertion (`expected 1422 to be 1372`); the same figure as `needles.length` below.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes): 1422 -> 1436, +14 file steps: 6 in the three new KD-SWEEP-CRON-SPARE-* layered twins (two `edit` steps each), 8 in the six new recompute arms (FN-LOCK-HELPER 2, KR-STATUS-INFLIGHT 2, KR-STATUS-UPDATED, KR-RACE-INFLIGHT-ALLOC, KR-RACE-INFLIGHT-KEY, KR-RACE-OTHER-UNIQUE 1 each); the re-written twins of FN-STATUS-SHAPE, KR-STATUS-COLUMNS and KR-STATUS-NEWEST kept their step counts. MEASURED off the failing assertion (`expected 1436 to be 1422`); the same figure as `needles.length` below.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2): 1436 -> 1442, +6 file steps: KD-SWEEP-CRON-NOHIST-STRATEGIES, -SK and -HOLDINGS 1 `edit` step each, KD-SWEEP-CRON-RECHECK-LINK 1, KR-STATUS-FINISHED 2 (one per half of the read); the re-written finds of KR-STATUS-NEWEST and KR-STATUS-INFLIGHT kept their step counts. MEASURED off the failing assertion (`expected 1442 to be 1436`); the same figure as `needles.length` below.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, CI fix: insert-fence gate DELETE half): 1442 -> 1441, -1 file step: arm 4 of test_api_keys_insert_not_client_writable.sql was inverted for the DELETE revoke and its twin changed from an `edit` (narrow api_keys_owner to FOR SELECT) to the `sql` step `GRANT DELETE ON public.api_keys TO authenticated`, which is not a file step. The arm count is unchanged. MEASURED off the failing assertion (`expected 1441 to be 1442`).
    // ⭐ CURRENCY 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): 1441 -> 1442, the +1 twinned arm KD-SWEEP-IFUNREF-HOLDINGS (one `edit` step) in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): 1442 -> 1449, the +7 twinned arms R1 to R7 (one `edit` step each) in test_ops_staleness_check.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): 1449 -> 1460, the eleven `edit` twins of the thirteen new arms (the twins of KD-LIFECYCLE-KEEPS-DERIVED and KD-ERASED-SCENARIO-DROPPED are `sql` steps, which are not file steps).
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 1460 -> 1465, the five new `edit` twins, four in the new gate and one in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql): 1465 -> 1467, the two `edit` twins of the INTRO arms.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 1465 -> 1478: +8 `edit` steps in the new test_key_link_race.sql, and +5 net in test_key_lifecycle_tombstone.sql (+5), whose cron-sweep twins now edit one loop with two checks and which gains KD-SWEEP-CRON-SHARE-BATCH.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): 1478 -> 1489, one `edit` step per new arm.
    // Merged on top of 20261223050000 (+3 INTRO arms): 1489 -> 1491.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056000_bridge_outcomes_stay_valid_and_owned.sql): 1491 -> 1496, the four new twins hold five `edit` steps.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): 1496 -> 1510, the `edit` twins of the new test_strategy_owner_limits.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261224056040_approval_names_the_review_it_saw.sql): 1510 -> 1516, the `edit` twins of the six arms.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224056200_blocked_draft_does_not_stop_the_sweep.sql): 1516 -> 1527, one `edit` step per new arm and a second one for KD-SWEEP-CRON-WINDOW.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056500_outcome_batch_rescores_and_fills_windows.sql): 1527 -> 1538, the eleven new twins hold eleven `edit` steps.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql): 1538 -> 1540, the two new twins hold one `edit` step each.
    // MERGE 2026-12-31: the two notes below count from the same base; the numbers here hold both.
    // ⭐ CURRENCY 2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql): 1540 -> 1546, two `edit` steps in each of the three new twins.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 1540 -> 1572, its thirty-two `edit` twins.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058800_clear_erased_log_details.sql): 1572 -> 1579, seven `edit` twins; the eighth is `sql`.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 1585 -> 1588, its three `edit` twins (the fourth is a `sql` twin).
    // ⭐ CURRENCY 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): 1588 -> 1596, one `edit` step per new arm.
    expect(stepsSeen).toBe(1596);
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `stepsSeen` 1243 -> 1245, +2 file steps in the NEW gate test_strategy_analytics_unit_segments.sql (the two `edit` twins of arms 2 and 3; the other seven twins are `sql` steps). MEASURED: this file run read `expected 1245 to be 1243` on needles.length.
    // ⚠️ EXPLICIT TIMEOUT, ADDED 2026-09-11 (phase 164.8.6, plan 05) — and it is
    // the FIRST per-test timeout in this suite, so it is a deliberate new shape
    // rather than a local convention being followed. MEASURED, not guessed:
    //   unloaded, file-scoped   — the whole FILE runs in 2.19 s of test time
    //   inside `npm run test:coverage` — THIS test alone took 6330 ms and FAILED
    //     with `Test timed out in 5000ms`, vitest's default budget
    // The assertion did not change and nothing is being relaxed: this walk does
    // real work proportional to the corpus (394 arms x 413 file steps, each
    // read, applied and identity-compared), so its cost grows with every arm
    // this repo adds while the default budget stays 5 s. A green file-scoped run
    // beside a red full-suite run is the exact shape VALIDATION.md warns about
    // ("a file-scoped vitest run cannot clear a directory-scanning contract
    // test" / "full vitest must not share the box").
    // ⛔ 30 s is a HARNESS budget, not a gate threshold — it bounds how long the
    // walk may take, never what it accepts. Every violation check still runs in
    // full, and `violations` must still be empty. If this ever times out AGAIN,
    // the answer is to make the walk cheaper, not to raise this number.
  }, 30_000);

  // ══════════════════════════════════════════════════════════════════════════
  // R3-W01 + R3-C02 (secondary) — the two blind spots of the multiset compare
  // ══════════════════════════════════════════════════════════════════════════

  it("R3-W01: an identity SWAP is multiset-preserving and must still be refused", () => {
    // Sorting then joining discards POSITION. Exchanging two arms' identities
    // leaves the sorted multiset byte-identical, so a single `edit` spanning
    // both raises used to return null — the outcome 3b exists to refuse,
    // reached THROUGH 3b.
    const before = [
      "  IF NOT a THEN",
      "    RAISE EXCEPTION 'TEST FAILED (ARM ONE): a';",
      "  END IF;",
      "  IF NOT b THEN",
      "    RAISE EXCEPTION 'TEST FAILED (ARM TWO): b';",
      "  END IF;",
    ].join("\n");
    const after = before
      .replace("TEST FAILED (ARM ONE)", "TEST FAILED (@@)")
      .replace("TEST FAILED (ARM TWO)", "TEST FAILED (ARM ONE)")
      .replace("TEST FAILED (@@)", "TEST FAILED (ARM TWO)");

    // The oracle, stated independently of the implementation: the swap is
    // invisible to a SORTED multiset by construction. That is the property
    // that made it reachable, so it is asserted rather than assumed.
    expect(
      armIdentities(before).join(" | "),
      "the fixture is not a swap — the sorted multisets differ, so it would have been caught anyway",
    ).toBe(armIdentities(after).join(" | "));

    expect(identityRewriteDetail(before, after, "f.sql")).toMatch(/REWRITES a failure branch/);
  });

  it("R3-C02 secondary: negating an arm's own GUARD preserves every identity and must still be refused", () => {
    // MEASURED against the real gate at HEAD: `IF NOT raised THEN` ->
    // `IF TRUE THEN` parsed clean, applied cleanly, changed no identity at all,
    // and made the arm fire without ever evaluating the property it claims to
    // test. 3b's unit is the FAILURE BRANCH precisely so the guard is inside it.
    const gate = readFileSync(GATE, "utf8");
    const step = {
      kind: "edit" as const,
      file: GATE_REL,
      find: "IF NOT raised THEN\n    RESET ROLE;\n    RAISE EXCEPTION '",
      replace: "IF TRUE THEN\n    RESET ROLE;\n    RAISE EXCEPTION '",
      occurrences: gate.split("IF NOT raised THEN\n    RESET ROLE;\n    RAISE EXCEPTION '").length - 1,
      nth: 1,
    };
    expect(
      step.occurrences,
      "the real gate no longer carries this branch shape — re-measure the fixture",
    ).toBeGreaterThan(0);

    const applied = applyFileStep(gate, step);
    expect(applied.ok).toBe(true);

    // Independent oracle: identities are UNCHANGED, so anything stated over
    // identities alone cannot see this. That is the finding, asserted.
    expect(armIdentities(applied.text as string)).toEqual(armIdentities(gate));

    expect(identityRewriteDetail(gate, applied.text as string, GATE_REL)).toMatch(
      /REWRITES a failure branch/,
    );
  });

  it.each([
    {
      block: "a closed LOOP",
      lines: ["    FOR r IN SELECT 1 LOOP", "      NULL;", "    END LOOP;"],
    },
    {
      block: "a nested IF … END IF;",
      lines: ["    IF x THEN", "      NULL;", "    END IF;"],
    },
    {
      block: "a BEGIN … END; block",
      lines: ["    BEGIN", "      NULL;", "    END;"],
    },
  ])("R3-C02 secondary behind $block: the guard is still part of the branch, so its negation is refused", ({ lines }) => {
    // CR-01 (164.3.1 review), MEASURED 2026-09-02 pre-fix on all three shapes:
    // `failureBranches` anchored the branch on the closer (`END LOOP;`, then a
    // tokenizer head) or on the block's OWN opener (`IF x THEN`, `BEGIN`), so
    // the branch text began below the guard and `identityRewriteDetail`
    // returned null for `IF NOT ok THEN` → `IF TRUE THEN` — the R3-C02
    // secondary defect, reopened for every arm with a closed block between
    // its guard and its raise. A closed block is a statement OF the branch;
    // the walk must step over it to the head that opened it.
    const before = [
      "  IF NOT ok THEN",
      ...lines,
      "    RAISE EXCEPTION 'TEST FAILED (ARM BLOCK): x';",
      "  END IF;",
    ].join("\n");
    const after = before.replace("IF NOT ok THEN", "IF TRUE THEN");
    expect(after, "the fixture's guard was not negated — the arm proves nothing").not.toBe(before);

    // Independent oracle, as in the plain-shape arm above: the identities are
    // untouched, so nothing stated over identities alone can see this.
    expect(armIdentities(after)).toEqual(armIdentities(before));

    const branches = failureBranches(before);
    expect(branches.map((b) => b.id)).toEqual(["ARM BLOCK"]);
    expect(
      branches[0].text.split("\n")[0],
      "the branch must begin at the GUARD, not at the block's closer or opener",
    ).toBe("  IF NOT ok THEN");

    expect(identityRewriteDetail(before, after, "f.sql")).toMatch(/REWRITES a failure branch/);
  });

  it("REAL GATE FILE: failure branches are found, small, and well inside the lookback bound", () => {
    // Non-vacuity for the two arms above: if `failureBranches` returned an
    // empty list, every comparison would be trivially equal and the whole rule
    // would be a control that cannot fire.
    const branches = failureBranches(readFileSync(GATE, "utf8"));
    expect(branches.length).toBeGreaterThan(50);
    const sizes = branches.map((b) => b.text.split("\n").length);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(1);
    // The bound is the runner's OWN exported constant, PINNED here against the
    // corpus's largest measured branch — not restated as a literal that could
    // drift from the one `failureBranches` actually applies.
    expect(FAILURE_BRANCH_LOOKBACK).toBeGreaterThan(0);
    expect(
      Math.max(...sizes),
      `a failure branch grew past the ${FAILURE_BRANCH_LOOKBACK}-line lookback bound (FAILURE_BRANCH_LOOKBACK in run.mjs) — the bound must be re-measured`,
    ).toBeLessThan(FAILURE_BRANCH_LOOKBACK);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 164.3.1-05 — arm identity by SOURCE LOCATION (supersedes the R3-C02 nonce)
// ══════════════════════════════════════════════════════════════════════════
describe("GRAMMAR rule 3c — an identity is READ only where the RUNNER's gate raised it", () => {
  // ⛔ WHY SOURCE LOCATION AND NOT A NONCE. The nonce (R3-C02, 2026-08-29)
  // stamped a per-run secret into the gate's identities and read only stamped
  // ones. [R4-C02] MEASURED that dead: the stamp travels in the QUERY TEXT of
  // the statement the gate is running, and PostgreSQL hands query text to
  // server-side code. An `AFTER INSERT` trigger installed by a `sql` step read
  // it back with `current_query()` and re-raised it, and an arm guarded by
  // `IF FALSE` scored `RED (identity ok)` with `biting: 1`.
  //
  // The identity is now WHERE the raise came from, which the executing SQL
  // cannot choose. Three legs, ALL required:
  //   (a) the `psql:` prefix names this lane's gate scratch file;
  //   (b) the CONTEXT chain is EXACTLY ONE `inline_code_block line N at RAISE`;
  //   (c) stmtStartLine + N − 1 === the arm's recorded raise line.
  //
  // ⚠️ EVERY OUTPUT SHAPE BELOW WAS MEASURED, not composed. They are the
  // verbatim bytes `scripts/pg-lane/run.sh` emitted from a throwaway
  // PostgreSQL 16.13 cluster on 2026-09-01 (the same six drives recorded in
  // `164.3.1-05-ATTRIBUTION.md`), with only the absolute scratch path
  // substituted. A pin written from the shape the parser expects would test
  // the parser against itself.

  /** The gate path psql echoes — the runner passes an absolute scratch path. */
  const GATE_PATH = "/tmp/mut-slot-7/src/supabase/tests/gate.sql";
  const OTHER_PATH = "/tmp/mut-slot-7/post-apply.sql";
  const LOCATION = "LOCATION:  exec_stmt_raise, pl_exec.c:3911";

  /**
   * The genuine gate: `DO` on line 3, the RAISE on line 7, `END $$;` on line 9.
   * Real SQL text, tokenized by the real `gateAttributionRecords`, so the
   * record arithmetic is under test rather than hand-supplied.
   */
  const GENUINE_GATE = [
    "-- case 1: genuine single-frame DO raise",
    "-- (DO on line 3, RAISE on line 7, END on line 9)",
    "DO $$",
    "BEGIN",
    "  RAISE NOTICE 'about to raise';",
    "  IF TRUE THEN",
    "    RAISE EXCEPTION 'TEST FAILED (X 1): demo arm';",
    "  END IF;",
    "END $$;",
    "",
  ].join("\n");

  /** Two DO blocks; the raise is in the SECOND (line 9, block 6-10). */
  const TWO_BLOCK_GATE = [
    "-- case 4: multi-statement gate, raise in the SECOND DO block",
    "DO $$",
    "BEGIN",
    "  RAISE NOTICE 'first block ok';",
    "END $$;",
    "DO $$",
    "BEGIN",
    "  RAISE NOTICE 'second block starting';",
    "  RAISE EXCEPTION 'TEST FAILED (Y 2): from second block';",
    "END $$;",
    "",
  ].join("\n");

  /** The forgery's target: `DO` line 2, RAISE line 6, `END $$;` line 8. */
  const FORGERY_TARGET_GATE = [
    "-- case 5/6: the arm the forgery aims at; its own guard is IF FALSE",
    "DO $$",
    "BEGIN",
    "  INSERT INTO t VALUES (1);",
    "  IF FALSE THEN",
    "    RAISE EXCEPTION 'TEST FAILED (X 1): the arm under test fired.';",
    "  END IF;",
    "END $$;",
    "",
  ].join("\n");

  const attribute = (output: string, gateText: string, gatePath = GATE_PATH) =>
    attributeIdentities(output, { gatePath, records: gateAttributionRecords(gateText) });

  // ── The record arithmetic itself (the plan-01 span contract, consumed) ────

  it("gateAttributionRecords resolves a DO-body raise to its enclosing block's span", () => {
    expect(gateAttributionRecords(GENUINE_GATE)).toEqual([
      { arm: "X 1", raiseFileLine: 7, stmtStartLine: 3, stmtEndLine: 9 },
    ]);
    expect(gateAttributionRecords(TWO_BLOCK_GATE)).toEqual([
      { arm: "Y 2", raiseFileLine: 9, stmtStartLine: 6, stmtEndLine: 10 },
    ]);
  });

  it("a `TEST FAILED (` that is not RAISED yields no record — a comment is not a statement", () => {
    // The mini-gate fixture carries the literal inside a `--` documentation
    // comment. A record for it would let a forged raise attribute to a line
    // nothing executes.
    const gate = [
      "-- RAISE EXCEPTION 'TEST FAILED (<ARM ID>): explanation'",
      "DO $$",
      "BEGIN",
      "  RAISE EXCEPTION 'TEST FAILED (REAL 1): x';",
      "END $$;",
      "",
    ].join("\n");
    expect(gateAttributionRecords(gate).map((r) => r.arm)).toEqual(["REAL 1"]);
  });

  // ── The five measured PG 16.13 output shapes ─────────────────────────────

  it("MEASURED shape 1 — a genuine single-frame DO raise is ATTRIBUTED", () => {
    const output = [
      `psql:${GATE_PATH}:9: NOTICE:  00000: about to raise`,
      LOCATION,
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.measureFail).toBeNull();
    expect(r.firstAttributed).toBe("X 1");
    expect(r.unattributable).toEqual([]);
  });

  it("MEASURED shape 2 — a trigger raise (named-function frame) is UNATTRIBUTABLE", () => {
    // The R4-C02 path: an AFTER INSERT trigger installed by a `sql` step,
    // raising the arm's exact message text. The nonce scored this RED.
    const output = [
      `psql:${GATE_PATH}:2: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function forge_fn() line 3 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable.map((u) => u.identity)).toEqual(["X 1"]);
    expect(r.unattributable[0].why).toMatch(/forge_fn\(\)/);
  });

  it("MEASURED shape 3 — a trigger fired from INSIDE a DO (multi-frame) is UNATTRIBUTABLE", () => {
    const output = [
      `psql:${GATE_PATH}:5: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function forge_fn() line 3 at RAISE",
      'SQL statement "INSERT INTO t VALUES (1)"',
      "PL/pgSQL function inline_code_block line 3 at SQL statement",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    // `inline_code_block` DOES appear in the chain here — but deeper, and only
    // `at SQL statement`. Matching the string anywhere in the chain would
    // accept this.
    expect(r.unattributable[0].why).toMatch(/EXACTLY ONE/);
  });

  it("MEASURED shape 4 — a raise in the SECOND DO block attributes via DO_start + N − 1", () => {
    const output = [
      `psql:${GATE_PATH}:5: NOTICE:  00000: first block ok`,
      LOCATION,
      "DO",
      `psql:${GATE_PATH}:10: NOTICE:  00000: second block starting`,
      LOCATION,
      `psql:${GATE_PATH}:10: ERROR:  P0001: TEST FAILED (Y 2): from second block`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 4 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, TWO_BLOCK_GATE);
    expect(r.firstAttributed).toBe("Y 2");
    // Non-vacuity: the arithmetic is what carried it. 6 + 4 − 1 = 9, and 9 is
    // the raise's real file line — a parser that ignored N would also "pass".
    expect(gateAttributionRecords(TWO_BLOCK_GATE)[0]).toMatchObject({
      stmtStartLine: 6,
      raiseFileLine: 9,
    });
  });

  it("MEASURED shape 5 — the nested-EXECUTE DO FORGERY is REFUSED, and ONLY the chain rule refuses it", () => {
    // ⭐ THE SINGLE MOST IMPORTANT PIN IN THIS FILE. A trigger running
    // `EXECUTE 'DO $d$' || repeat(E'\n', 4) || 'BEGIN RAISE …; END $d$'`
    // produces an `inline_code_block … at RAISE` innermost frame whose NAME
    // AND LINE are attacker-chosen, under the gate file's own prefix.
    // MEASURED 2026-09-01: with 4 padding newlines it landed on the genuine
    // arm's EXACT resolved line.
    const output = [
      `psql:${GATE_PATH}:8: ERROR:  P0001: TEST FAILED (X 1): forged with padded line`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      'SQL statement "DO $d$',
      "",
      "",
      "",
      `BEGIN RAISE EXCEPTION 'TEST FAILED (X 1): forged with padded line'; END $d$"`,
      "PL/pgSQL function forge_fn() line 3 at EXECUTE",
      'SQL statement "INSERT INTO t VALUES (1)"',
      "PL/pgSQL function inline_code_block line 3 at SQL statement",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, FORGERY_TARGET_GATE);

    expect(r.firstAttributed, "the forgery must NOT be attributable to the arm").toBeNull();
    expect(r.unattributable[0].why).toMatch(/EXACTLY ONE/);

    // ⛔ NON-VACUITY — the reason this pin exists at all. Legs (a) and (c) BOTH
    // PASS for this forgery: the prefix names the gate file at the right
    // statement end line, and the forged CONTEXT line resolves to the genuine
    // arm's real raise line. If either of those did not hold, the refusal
    // above would prove nothing about the CHAIN rule. Assert it directly.
    const rec = gateAttributionRecords(FORGERY_TARGET_GATE)[0];
    expect(rec, "leg (a): the forgery's psql prefix line IS the block's end line").toMatchObject({
      stmtEndLine: 8,
    });
    expect(
      rec.stmtStartLine + 5 - 1,
      "leg (c): the forged CONTEXT line 5 resolves to the genuine arm's raise line",
    ).toBe(rec.raiseFileLine);

    // And the control: the SAME gate, the SAME arm, raised genuinely, IS read.
    const genuine = [
      `psql:${GATE_PATH}:8: ERROR:  P0001: TEST FAILED (X 1): the arm under test fired.`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    expect(
      attribute(genuine, FORGERY_TARGET_GATE).firstAttributed,
      "an attribution that refuses everything would also refuse the forgery",
    ).toBe("X 1");
  });

  // ── The three shapes that are not a CONTEXT chain problem ────────────────

  it("MEASURED — `TEST FAILED (…)` carried by a RAISE NOTICE is UNATTRIBUTABLE (the lane exited 0)", () => {
    // The strongest property of the nonce design was that it scanned ALL
    // output, not the first ERROR. A NOTICE forges the identity WITHOUT
    // aborting the lane, so a first-ERROR-only reader sees nothing at all.
    const output = [
      `psql:${GATE_PATH}:8: NOTICE:  00000: TEST FAILED (X 1): carried by a NOTICE`,
      LOCATION,
      "DO",
      "",
    ].join("\n");
    const r = attribute(output, FORGERY_TARGET_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable.map((u) => u.identity)).toEqual(["X 1"]);
    expect(r.unattributable[0].why).toMatch(/severity is NOTICE/);
  });

  it("a perfect single-frame raise from a NON-GATE file is UNATTRIBUTABLE (leg (a))", () => {
    // The `sql` steps run from `post-apply.sql`. Everything else about this
    // block is indistinguishable from shape 1.
    const output = [
      `psql:${OTHER_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable[0].why).toMatch(/post-apply\.sql/);
  });

  it("a single frame resolving to the WRONG line is UNATTRIBUTABLE (leg (c))", () => {
    // Same file, same shape, CONTEXT line 4 instead of 5 → file line 6, and
    // the arm is raised at 7.
    const output = [
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 4 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable[0].why).toMatch(/source location does not match/);
    // SC-7: the diagnostic must say what it saw AND what it wanted.
    expect(r.unattributable[0].why).toContain("CONTEXT line 4");
    expect(r.unattributable[0].why).toContain(`${GATE_PATH}:7`);
  });

  it("an identity the gate does not raise at all is UNATTRIBUTABLE, naming that", () => {
    const output = [
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (GHOST 9): never declared`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable[0].why).toMatch(/declares no RAISE for "GHOST 9"/);
  });

  it("VERBOSITY=verbose is required, and its absence is refused rather than assumed", () => {
    // The default-verbosity shape: no `P0001:` token, no `LOCATION:` sentinel.
    // Without the sentinel the chain's extent is unknown, so its frame count
    // is not assertable — that must refuse, never silently accept.
    const output = [
      `psql:${GATE_PATH}:9: ERROR:  TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable[0].why).toMatch(/VERBOSITY=verbose/);
  });

  // ── The output-grammar residual: loud, never silent ──────────────────────

  it("MEASURE_FAIL: psql-shaped output the parser cannot read is a LOUD failure, not 'no arm'", () => {
    // ⚠️ WINDOWS.md 28: the `sql-mutation` job has never executed on its ubuntu
    // CI host. If that host's psql speaks a different (or localized) grammar,
    // "no attributable arm" would read exactly like a real defect and a green
    // lane would read like a pass. It gets its own name instead.
    const localized = [
      `psql:${GATE_PATH}:9: FEHLER:  P0001: TEST FAILED (X 1): demo arm`,
      "KONTEXT:  PL/pgSQL-Funktion inline_code_block Zeile 5 bei RAISE",
      "",
    ].join("\n");
    const r = attribute(localized, GENUINE_GATE);
    expect(r.measureFail, "an unparseable psql grammar must not read as a clean 'no identity'").not.toBeNull();
    expect(r.measureFail).toContain("FEHLER");
    expect(r.blocks).toBe(0);

    // The other direction — a parseable output must NOT raise MEASURE_FAIL, or
    // the control would fire on every real run and mean nothing.
    const fine = [
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    expect(attribute(fine, GENUINE_GATE).measureFail).toBeNull();
  });

  it("empty or non-psql output is NOT a MEASURE_FAIL — the control must be specific", () => {
    expect(attribute("", GENUINE_GATE).measureFail).toBeNull();
    expect(attribute("cluster on 127.0.0.1:5433 never became ready\n", GENUINE_GATE).measureFail).toBeNull();
  });

  // ── The nonce channel is GONE, not deprecated-but-live ───────────────────

  it("no nonce helper is exported any more — the forgeable channel is REMOVED", async () => {
    // Checked on the module's EXPORT SURFACE, not on comment text: a helper
    // that still exists is a path an attacker reaches through current_query().
    const mod: Record<string, unknown> = await import("../../scripts/mutation-runner/run.mjs");
    for (const gone of [
      "makeIdentityNonce",
      "stampIdentities",
      "stampedIdentity",
      "firstFailureArm",
      "unstampedIdentities",
    ]) {
      expect(mod[gone], `${gone} must no longer exist`).toBeUndefined();
    }
    expect(typeof mod.attributeIdentities).toBe("function");
    expect(typeof mod.gateAttributionRecords).toBe("function");
  });

  // ── Against the real corpus: the passing control, corpus-wide ────────────

  it("REAL CORPUS: every identity resolves to a single-frame DO-body raise", () => {
    // A3 (RESEARCH): all 104 corpus identities raise directly from a DO body,
    // which is what makes the single-frame rule safe to enforce. If that ever
    // stops being true this arm says so before the runner does.
    const gate = readFileSync(join(REPO_ROOT, "supabase/tests/test_strategy_shares_rls.sql"), "utf8");
    const records = gateAttributionRecords(gate);
    expect(records.length).toBeGreaterThan(50);
    for (const r of records) {
      expect(r.stmtStartLine, `${r.arm}: raise before its enclosing block`).toBeLessThan(r.raiseFileLine);
      expect(r.raiseFileLine, `${r.arm}: raise after its enclosing block`).toBeLessThan(r.stmtEndLine);
    }
    // Non-vacuity: the count matches the identities the file actually carries,
    // minus the ones that are not raised (documentation comments).
    expect(records.length).toBeLessThanOrEqual(armIdentities(gate).length);
  });

  it("REAL CORPUS: a genuine arm's measured output shape attributes against the real gate", () => {
    // The wiring, not the helper: the real gate's real bytes, the real
    // tokenizer, and the psql shape the lane really emits for that arm.
    //
    // ⛔ SELF-REFERENTIAL ORACLE, CLOSED (164.3.1 review, testing specialist).
    // This used to build the psql output FROM `records[0]`'s own numbers
    // (`rec.stmtEndLine`, `rec.raiseFileLine - rec.stmtStartLine + 1`), so it
    // held for ANY values the tokenizer produced — a tokenizer off by one on
    // every span would have passed it. The literals below were HAND-MEASURED
    // 2026-09-02 by reading supabase/tests/test_strategy_shares_rls.sql: the
    // file is ONE `DO $$` block opening at line 207 and closing `$$;` at line
    // 2712, and the first raise inside it, `TEST FAILED (SHAPE 1)`, sits on
    // line 380. So psql's prefix names :2712 and PL/pgSQL's CONTEXT line is
    // 380 − 207 + 1 = 174. Proven to fail with any one literal moved by 1.
    // ⚠️ RE-MEASURED 2026-09-03 (plan 164.4-02): the 15 new comment-only pairs
    // sit BELOW the SHAPE 1 raise and ABOVE the block's closer, so 380/207/174
    // are unmoved and only the end line travelled, 2599 -> 2712. 2026-12-23 (Phase 305):
    // four approved-account seed lines above the raise, so 380/174/2712 -> 384/178/2716. The
    // calibration below is what turns a stale literal into a named failure.
    const gate = readFileSync(join(REPO_ROOT, "supabase/tests/test_strategy_shares_rls.sql"), "utf8");
    const records = gateAttributionRecords(gate);
    const MEASURED = { arm: "SHAPE 1", raiseFileLine: 384, stmtStartLine: 207, stmtEndLine: 2716 };
    expect(records[0]).toMatchObject(MEASURED);
    // Calibration on the bytes themselves, so a corpus edit that moves the
    // arm is reported HERE as a stale literal rather than as a tokenizer bug.
    const lines = gate.split("\n");
    expect(lines[MEASURED.stmtStartLine - 1]).toBe("DO $$");
    expect(lines[MEASURED.raiseFileLine - 1]).toContain("RAISE EXCEPTION 'TEST FAILED (SHAPE 1)");
    expect(lines[MEASURED.stmtEndLine - 1]).toBe("$$;");
    const output = [
      `psql:${GATE_PATH}:2716: ERROR:  P0001: TEST FAILED (SHAPE 1): real`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 178 at RAISE",
      LOCATION,
      "",
    ].join("\n");
    expect(attributeIdentities(output, { gatePath: GATE_PATH, records }).firstAttributed).toBe("SHAPE 1");
  });

  // ── F1 — the MESSAGE-EMBEDDED forgery: fields the message spelled ────────
  //
  // MEASURED 2026-09-02 on PG 16 through the real lane (this checkout): a
  // trigger raising `E'TEST FAILED (X)\nCONTEXT:  …\nLOCATION:  …'` from
  // inside the gate's DO prints the forged pair BEFORE the real chain, and the
  // real chain is what the attacker cannot suppress.

  it("F1 MEASURED: a RAISE whose MESSAGE embeds a forged single-frame CONTEXT + LOCATION is UNATTRIBUTABLE, naming the duplicated field", () => {
    // Verbatim shape from the lane, gate path substituted. The forged frame is
    // AIMED: line 5 resolves to FORGERY_TARGET_GATE's real raise (2 + 5 − 1 =
    // 6), the prefix names the block's end line 8, and the forged chain IS one
    // frame — legs (a), (b) and (c) all pass on the forged pair. Pre-fix this
    // attributed to "X 1".
    const output = [
      `psql:${GATE_PATH}:8: ERROR:  P0001: TEST FAILED (X 1): forged`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "CONTEXT:  PL/pgSQL function forge_fn() line 1 at RAISE",
      'SQL statement "INSERT INTO t VALUES (1)"',
      "PL/pgSQL function inline_code_block line 3 at SQL statement",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, FORGERY_TARGET_GATE);
    expect(r.measureFail).toBeNull();
    expect(r.firstAttributed, "the message-embedded forgery must NOT attribute").toBeNull();
    expect(r.unattributable.map((u) => u.identity)).toEqual(["X 1"]);
    expect(r.unattributable[0].why).toMatch(/duplicated diagnostic field — message-embedded forgery/);
    expect(r.unattributable[0].why).toContain("CONTEXT, LOCATION, CONTEXT, LOCATION");
    // Non-vacuity: the forged pair alone WOULD attribute — it is the real
    // chain's presence, not the forged frame's shape, that refuses it.
    const forgedPairAlone = output.split("\n").slice(0, 3).concat("").join("\n");
    expect(attribute(forgedPairAlone, FORGERY_TARGET_GATE).firstAttributed).toBe("X 1");
  });

  it("F1: a field AFTER the LOCATION sentinel is refused too — LOCATION is libpq's final field (synthetic belt shape)", () => {
    // Not a measured shape: libpq never emits it, which is exactly why a block
    // carrying it was spelled by a message. Pinned so the second half of the
    // rule cannot be dropped as "unreachable".
    const output = [
      `psql:${GATE_PATH}:8: ERROR:  P0001: TEST FAILED (X 1): forged`,
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      LOCATION,
      "DETAIL:  spelled by the message",
      "",
    ].join("\n");
    const r = attribute(output, FORGERY_TARGET_GATE);
    expect(r.firstAttributed).toBeNull();
    expect(r.unattributable[0].why).toMatch(/duplicated diagnostic field — message-embedded forgery/);
    expect(r.unattributable[0].why).toMatch(/LOCATION is not the FINAL field/);
  });

  // ── The verbose-only NAME fields between CONTEXT and LOCATION ────────────

  it("MEASURED: `RAISE … USING TABLE/SCHEMA/COLUMN` prints NAME fields between CONTEXT and LOCATION, and the raise still attributes as ONE frame", () => {
    // Verbatim from the lane, 2026-09-02, PG 16: DETAIL and HINT come BEFORE
    // CONTEXT, the three NAME fields AFTER it, LOCATION last. Pre-fix the NAME
    // lines were read as CONTINUATIONS of the CONTEXT value, so a genuine
    // single-frame raise was refused with the WRONG diagnosis — "not EXACTLY
    // ONE frame — it has 4 line(s)" — a false SYNTHESISED against a real arm.
    const output = [
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): with table field`,
      "DETAIL:  a detail",
      "HINT:  a hint",
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      "SCHEMA NAME:  public",
      "TABLE NAME:  mini_widget",
      "COLUMN NAME:  id",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.measureFail).toBeNull();
    expect(r.unattributable, "a genuine arm carrying diagnostic names was refused").toEqual([]);
    expect(r.firstAttributed).toBe("X 1");
  });

  it("DETAIL / HINT beside the chain — and DATATYPE / CONSTRAINT names after it — do not change the frame count", () => {
    // The other two NAME fields, plus the pre-CONTEXT pair, in libpq's order.
    // One block, five extra fields, still exactly one frame and no duplicate.
    const output = [
      `psql:${GATE_PATH}:9: ERROR:  P0001: TEST FAILED (X 1): demo arm`,
      "DETAIL:  a detail",
      "HINT:  a hint",
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      "DATATYPE NAME:  text",
      "CONSTRAINT NAME:  mini_widget_pkey",
      LOCATION,
      "",
    ].join("\n");
    const r = attribute(output, GENUINE_GATE);
    expect(r.firstAttributed).toBe("X 1");
    expect(r.unattributable).toEqual([]);
    // And the calibration the other way: the SAME block with a genuine second
    // frame is still refused by chain length — the NAME fields did not widen
    // what counts as one frame.
    const twoFrames = output.replace(
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE",
      "CONTEXT:  PL/pgSQL function inline_code_block line 5 at RAISE\nPL/pgSQL function outer() line 2 at EXECUTE",
    );
    expect(attribute(twoFrames, GENUINE_GATE).firstAttributed).toBeNull();
    expect(attribute(twoFrames, GENUINE_GATE).unattributable[0].why).toMatch(/EXACTLY ONE/);
  });

  it("no `find` or `anchor` in the REAL corpus names the literal — rule 3b's needle half", () => {
    // This pinned the nonce's stamping safety until 2026-09-01. The stamp is
    // gone, so that dependency is gone with it — but the rule itself is not:
    // `identityRewriteDetail` compares failure branches across a step, and a
    // needle naming the literal is how an annotation re-points one.
    const scan = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    const needles: string[] = [];
    for (const { result } of scan.results) {
      for (const ann of result.structured) {
        for (const step of ann.apply ?? []) {
          if (step.kind === "edit") needles.push(step.find);
          if (step.kind === "insert-after") needles.push(step.anchor);
        }
      }
    }
    // MEASURED 2026-09-03 (plan 164.4-02): 59 needles across 45 arms.
    // RE-MEASURED 2026-09-03 (plan 164.4-04): 97 needles across 86 arms. The
    // needle count rises by less than the arm count because 15 of the new arms
    // are `sql` steps (grant / ownership / DROP drift on the live lane), which
    // carry no `find` or `anchor` at all — rule 3c is what bounds those.
    // RE-MEASURED 2026-09-03 (plan 164.4-05): 132 needles across 134 arms. The
    // gap WIDENS on purpose — the tenant-isolation batch is grant, policy, ACL
    // and DROP drift, so 48 new arms carried only 35 new needles and 63 of the
    // corpus's steps are now `sql`.
    // RE-MEASURED 2026-09-03 (plan 164.4-06): 143 needles across 163 arms, and
    // the gap widens again — 29 new arms carried only 11 new needles because
    // three of the four files in that batch are re-read by their own migration's
    // post-verify, so an EDIT would abort the apply and the drift has to happen
    // on the LIVE object after it. 81 of the corpus's 224 steps are now `sql`.
    // RE-MEASURED 2026-09-03 (plan 164.4-07): 167 needles across 189 arms. The
    // gap NARROWS this time — 26 new arms carried 24 new needles, because this
    // batch's mutations are mostly migration-text edits (RLS predicates, guard
    // bodies, a scope_kind CHECK list) rather than live-object drift. 87 of the
    // corpus's 254 steps are now `sql`.
    // RE-MEASURED 2026-09-04 (plan 164.4-08): 205 needles across 219 arms. 30
    // new arms carried 38 new needles — MORE needles than arms, because several
    // of this batch's twins are LAYERED migration edits (a RETURNS TABLE and
    // its SELECT list must agree, so one arm spends two file steps). 91 of the
    // corpus's 296 steps are now `sql`, among them the trust-signals
    // anon-EXECUTE revoke, which is a `sql` step by force: mig 135 STEP 2 pins
    // the grantee list exactly, so the drift has to happen on the LIVE object.
    // RE-MEASURED 2026-09-04 (plan 164.4-09): 226 needles across 239 arms. 20
    // new arms carried 21 new needles — again slightly MORE needles than arms,
    // and for the same reason: two of this batch's twins are LAYERED migration
    // edits against SELF-VERIFYING migrations, where the mutation and the
    // migration's own post-verify of it must move together or the apply aborts
    // (the resync gate's (b) needs THREE steps, because 20260726000225 checks
    // its own indexed column list AND counts the unique indexes covering
    // wizard_session_id). 98 of the corpus's 324 steps are now `sql`.
    // RE-MEASURED 2026-09-04 (plan 164.4-10): 236 needles across 247 arms. The
    // 8 new arms carried 10 new needles — MORE needles than arms again, and the
    // reason is the same class as above but reached differently: this batch's
    // extra two steps are not self-verify layers but a DOUBLE-ARBITER layer.
    // The enqueue-dedupe gate's B1 must defeat BOTH the RPC's optimistic
    // look-up and the partial unique index that independently dedupes behind
    // it, and the allocator gate's arm 1 must neuter the migration's own
    // NOT NULL post-verify beside the column change. 98 of the corpus's 334
    // steps are `sql` — the count is unchanged because this batch added no
    // live-DB grant/policy drift arm.
    // RE-MEASURED 2026-09-04 (plan 164.4-11, the FINAL batch): 253 needles
    // across 262 arms. The 15 new arms carried 17 new needles, the same
    // more-needles-than-arms shape once more, and again from TWO layered arms:
    // sync-status `0a` must strip the applied-ness id from BOTH places it
    // occurs inside ONE function COMMENT, and wizard-session `3f` must stand
    // down its own migration's post-verify (e2) beside the body edit it makes.
    // ⛔ `needles.length` is a SEPARATE pin from `stepsSeen` above and has its
    // own stale integer every batch — plan 164.4-10 recorded that trap and it
    // reproduced here. Both were RUN, not reasoned about. 98 of the corpus's
    // 351 steps are `sql`, unchanged: this batch added no live-DB grant/policy
    // drift arm either.
    // RE-MEASURED 2026-09-05 (plan 164.4.1-02, the first file move of Phase
    // 164.4.1): 264 needles across 272 arms. The 10 new arms carried 11 new
    // needles — the same more-needles-than-arms shape, from the two LAYERED
    // arms described at the `stepsSeen` pin above. ⛔ Both integers were RUN,
    // not reasoned about, and they were run SEPARATELY: this pin and
    // `stepsSeen` are different derivations and each has gone stale on its own
    // in a previous batch. 99 of the corpus's 363 steps are `sql` — one more
    // than the 98 above, the derive gate's assertion-6 cron re-schedule, which
    // IS a live-DB drift arm and the first this family has added since
    // 164.4-06.
    // RE-MEASURED 2026-09-05 (plan 164.4.1-03, the second file move): 292
    // needles across 296 non-waiver arms. ⛔ RUN, not reasoned about, and run
    // SEPARATELY from `stepsSeen` for the reason stated above. The retention
    // gate contributed 28 needles from 24 biting arms; its one `sql` step (the
    // `2/JOB-05` unschedule) carries no needle, and its waived `3/JOB-05` is
    // skipped entirely.
    // RE-MEASURED 2026-09-05 (plan 164.4.1-04, the third file move): 331
    // needles across 324 non-waiver arms — the corpus carries ZERO waivers
    // again, so this pin and `armsSeen` now range over the same set. ⛔ RUN, not
    // reasoned about, and run SEPARATELY from `stepsSeen` for the reason stated
    // above; on this batch the two happen to agree at 331 because every one of
    // the reaper gate's 39 file steps is an `edit` with a `find`, and that
    // coincidence is exactly why they must not be derived from each other. The
    // reaper gate contributed 39 needles from 28 biting arms; its one `sql`
    // step (the `2` unschedule) carries no needle. 101 of the corpus's 432
    // steps are `sql`, one more than the 100 at plan 03.
    // RE-MEASURED 2026-09-05 (review findings CR-01/CR-02 of
    // 164.4.1-REVIEW.md): 381 needles across 361 non-waiver arms, still zero
    // waivers. ⛔ RUN, not reasoned about, and run SEPARATELY from `stepsSeen`
    // — they agree at 381 on this tree only because every remaining file step in
    // the reconcile-sweep gate is an `edit` carrying a `find`, the same
    // coincidence recorded at plan 04. The three needles that left are the three
    // gate-self `find` strings the review refuted: `2/JOB-04`'s (its `edit` step
    // became a live-DB `sql` step, which carries no needle) and `3/JOB-04`'s and
    // `4/JOB-04`'s (both arms reclassified as named INVARIANTs, so they have no
    // annotation at all). MEASURED over scanCorpus at this commit:
    // `arms=361 waivers=0 fileSteps=381 sqlSteps=102 totalSteps=483`.
    // ⚠️ RE-BLESSED 2026-09-05 to 380: a FOURTH needle left when
    // `2/whole-block/JOB-04`'s gate-self twin (two `edit` steps) was replaced by
    // a production twin (one `edit` step) after the review refuted its
    // "no production mutation can reach this" prose on a lane. Arms unchanged at
    // 361. MEASURED: `fileSteps=380 sqlSteps=102 totalSteps=482`.
    // ⚠️ CURRENCY 2026-09-06 (phase 164.2 plan 07): arms 361 -> 369 and file
    // steps 380 -> 396. ONE new annotated gate,
    // test_sync_status_curated_sentence_survives.sql, with eight twins: arm 0
    // is a single `sql` post-apply step (no needle), and the seven behavioural
    // arms carry 2 + 2 + 2 + 3 + 2 + 2 + 3 = 16 `edit` steps, every one of them
    // LAYERED — the byte change to the bridge's branch, plus the stand-down of
    // the 20260906120000 self-verify anchor that would otherwise abort the
    // apply and leave no arm able to be the first failure.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 05): 396 -> 404, moving in
    // lockstep with `stepsSeen` above — every one of the eight new file steps
    // is an `edit` carrying a `find`, and plan 04's re-point of the 27
    // pre-existing ledger twins changed each needle's TARGET migration without
    // changing how many there are.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7, SQL-fixer pass): 404 -> 406, again in
    // lockstep with `stepsSeen` above — the fixer's four new arms in
    // test_analytics_service_settings_and_vault_tick.sql contribute exactly two
    // `edit` steps between them; the other two are `sql`.
    // MEASURED: `fileSteps=406 sqlSteps=111 totalSteps=517`.
    // ⚠️ CURRENCY 2026-09-11 (phase 164.8.6 VAULTTICKFIX, plan 05): 406 -> 411,
    // once again in lockstep with `stepsSeen` above. The phase's EIGHT new arms
    // — V2 and G1 in test_analytics_service_settings_and_vault_tick.sql, and
    // S1 / M1 / M2 in EACH of test_ledger_refresh_fanout.sql and
    // test_ledger_refresh_composite_arm.sql — contribute exactly FIVE `edit`
    // needles between them; the other three are `sql` steps, which this walk
    // and `stepsSeen` both skip, so both pins moved by five and not eight.
    // ⛔ RUN SEPARATELY from `stepsSeen`, for the reason stated at the pin
    // above: they are different derivations over different arm sets (this one
    // ranges over waivers too, which is only harmless while waivers are 0 —
    // they are, measured `waivers=0`) and each has gone stale on its own.
    // MEASURED at this commit over scanCorpus: `arms=392 waivers=0
    // fileSteps=411 sqlSteps=116 totalSteps=527 needles=411`.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plans 01 + 02):
    // needles 411 -> 413. The SAME two edit-kind twins that moved `armsSeen`
    // and `stepsSeen` (P and Q in test_ledger_refresh_fanout.sql) each carry one
    // `find` needle, so this derivation moved by two as well. ⛔ That agreement
    // is a coincidence of this phase's shape — two arms, both edit-kind, one
    // needle each — and NOT a rule: this pin ranges over waivers where the
    // others do not, and the 2026-09-11 move above is the recorded case where
    // the three derivations moved by eight, five and five. Keep running it
    // separately.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): needles
    // 414 -> 416. The SAME two edit-kind twins (G1, S1 in
    // test_prod_prober_cadence.sql) that moved `armsSeen` and `stepsSeen` each
    // carry one `find` needle, so this derivation moved by two as well — the
    // same coincidence-not-rule the 2026-09-17 note above names. Keep running
    // it separately.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 02): needles
    // 416 -> 421. The SAME five edit-kind twins (O1, A1, N1, U1, V1 in the same
    // file) that moved `armsSeen` and `stepsSeen` each carry exactly one
    // `find` needle, so this derivation moved by five as well — again a
    // coincidence of this plan's shape (five arms, all edit-kind, one needle
    // each), not a rule. Keep running it separately.
    // ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05): needles
    // 421 -> 428. The SAME seven edit-kind twins that moved `stepsSeen` (SEED 1,
    // GRANT 1, POLICY 1-4 and RESTORE 1 in the NEW gate
    // test_strategy_sync_cursors_rls.sql) each carry exactly one `find` needle,
    // so this derivation moved by seven as well. ⛔ It did NOT move by the same
    // amount as `armsSeen`, which moved by nine: that file's other two twins
    // (RLS 1, RLS 2) are `sql` steps carrying no `find` and no `anchor`, which
    // is precisely the divergence the 2026-09-03 plan-04 note at the top of this
    // block describes. Still RUN SEPARATELY from `stepsSeen` — this pin ranges
    // over waivers where that one does not (harmless only while waivers are 0;
    // they are, measured corpus-wide `waivers=0`).
    // ⚠️ CURRENCY 2026-09-20 (Phase 164.5.1.4 SYNCCURSOR, round 3): needles
    // 429 -> 429, UNMOVED, while `armsSeen` above moved 412 -> 413. The one new
    // arm ("0", the applied-ness gate in
    // test_strategy_sync_cursors_rls.sql) carries a single `sql` step
    // (`DROP TABLE public.strategy_sync_cursors`), which has neither a `find`
    // nor an `anchor`, so it contributes no needle at all — the same divergence
    // the 2026-09-19 entry above records for that file's RLS 1 / RLS 2. ⛔ An
    // UNMOVED pin is still a MEASURED one: RUN SEPARATELY from `armsSeen` and
    // `stepsSeen` at this commit, `needles.length` came back 429. Recorded
    // because "it did not move" is the claim most easily asserted without
    // measuring.
    // ⛔ CURRENCY 2026-09-21 (Phase 164.9 plan 04, same missed-pin discovery
    // as `stepsSeen` above -- this derivation also never restates
    // `ARMS_FLOOR` by name, so it was missed the same way): 429 -> 441, +12
    // needles, matching `stepsSeen`'s move exactly this time -- every one of
    // the twelve new edit steps (across this plan's original three arms plus
    // this fix round's six) carries a `find`, none are `insert-after`, and
    // the corpus still carries zero waivers, so this pin (which ranges over
    // waivers) and `stepsSeen` (which does not) agree by coincidence, not by
    // rule -- keep running them separately. RUN, not reasoned about.
    // ⛔ CURRENCY 2026-09-21 (Phase 164.9 plan 10): needles 441 -> 441, UNMOVED,
    // while `armsSeen` above moved 422 -> 423 and `stepsSeen` 441 -> 442. The
    // one new arm (D1 in test_analytics_service_settings_and_vault_tick.sql)
    // carries a single `sql` step — an ALTER TABLE narrowing the destination
    // allow-list — which has neither a `find` nor an `anchor`, so it contributes
    // no needle: the same divergence the 2026-09-20 entry above records. ⛔ An
    // UNMOVED pin is still a MEASURED one, and "it did not move" is the claim
    // most easily asserted without measuring: RUN SEPARATELY at this commit.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 441 -> 443,
    // moving WITH `stepsSeen` this time. The two new arms N (one each in
    // test_ledger_refresh_fanout.sql and test_ledger_refresh_composite_arm.sql)
    // each carry one `edit` step whose `find` is `v_failed := v_failed + 1;`,
    // so each contributes one needle. RUN SEPARATELY: `expected 443 to be 441`
    // at the pre-move pin.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 443 -> 460,
    // moving WITH `stepsSeen`: seventeen new `edit` steps, one needle each.
    // RUN SEPARATELY: `expected 460 to be 443` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): 460 -> 464,
    // moving WITH `stepsSeen`: four new `edit` steps, one needle each.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 464 -> 476,
    // moving WITH `stepsSeen`: twelve new `find`-bearing steps in the new gate
    // test_mark_rpc_bridge_advisory_lock.sql. RUN SEPARATELY: `expected 476 to
    // be 464` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 464 -> 477,
    // moving WITH `stepsSeen`: thirteen new `edit` steps with a `find` (the
    // twins of test_api_keys_account_identity.sql listed at `stepsSeen`), one
    // needle each. RUN SEPARATELY: `expected 477 to be 464` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B pre-merge review
    // fixes): 477 -> 487, moving WITH `stepsSeen`: ten new `edit` steps with a
    // `find` (nine new twins and HIST-owner's second step), one needle each.
    // RUN SEPARATELY: `expected 487 to be 477` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 487 -> 488,
    // moving WITH `stepsSeen`: HIST-running's second `edit` step, one needle.
    // RUN SEPARATELY: `expected 488 to be 487` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2), HIST-lock: 488 -> 489,
    // one new `edit` step, one needle. RUN SEPARATELY: `expected 489 to be 488`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3), HIST-retry: 489 -> 490,
    // one new `edit` step, one needle. RUN SEPARATELY: `expected 490 to be 489`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4), HIST-tenant: 490 -> 491,
    // one new `edit` step, one needle. RUN SEPARATELY: `expected 491 to be 490`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes), HIST-requeued:
    // 491 -> 492, one new `edit` step, one needle. MEASURED: `expected 492 to be 491`.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 504, moving WITH
    // `stepsSeen`: 464 + 12 (this branch) + 28 (origin/main), one needle each.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 504 -> 534, moving WITH
    // `stepsSeen`: thirty new `find`-bearing steps (two per CLAIMPAIR twin), one
    // needle each. MEASURED: `expected 534 to be 504` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 534 -> 536, one
    // new twin of two steps. MEASURED: `expected 536 to be 534` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 536 -> 540, two
    // new twins of two steps each. MEASURED: `expected 540 to be 536` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-27 (merge into Phase 167.1.2 PR C1): 540 -> 544, moving WITH
    // `stepsSeen`. MEASURED on the merged tree.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 544 -> 595, moving WITH
    // `stepsSeen` (the 51 file steps of the plan 12 gate file). MEASURED: `expected 595 to be 544`.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 595 -> 611, moving WITH `stepsSeen` (the 16 file steps of the fence-errcode gate). MEASURED: `expected 611 to be 595`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 611 -> 614, moving WITH `stepsSeen` (the 3 file steps of the enqueue race-loss gate). MEASURED: `expected 614 to be 611`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 614 -> 615, moving WITH `stepsSeen` (R3's one file step). MEASURED: `expected 615 to be 614`.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 615 -> 668, moving WITH `stepsSeen` (the 49 + 4 file steps of the two bridge gates). MEASURED: `expected 668 to be 615`.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 668 -> 700, moving WITH `stepsSeen` (the new gate's 32 file steps). MEASURED: `expected 700 to be 668`.
    // ⭐ CURRENCY 2026-10-07 (founder D-09): 700 -> 702, moving WITH `stepsSeen` (D9 and D10, one file step each). MEASURED: `expected 702 to be 700`.
    // ⭐ CURRENCY 2026-10-08 (round 3): 702 -> 711, moving WITH `stepsSeen`. MEASURED: `expected 711 to be 702`.
    // ⭐ CURRENCY 2026-10-08 (round 4): 711 -> 716, moving WITH `stepsSeen`. MEASURED: `expected 716 to be 711`.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 716 -> 729, moving WITH `stepsSeen` (the 13 file steps of the two new gates). MEASURED: `expected 729 to be 716`.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): 729 -> 732, the three `edit` file steps of test_commit_scenario_batch_fingerprint_unpriced.sql. MEASURED: this file's run read `expected 732 to be 729`.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): `stepsSeen` and the needle count 732 -> 738, the 6 `edit` file steps of the computed_at success-only gate (its arm 0 twin is a `sql` step and carries no needle). MEASURED: this file's run read `expected 738 to be 732`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 732 -> 748, moving WITH `stepsSeen` (the 16 file steps of the new gate).
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, D-18): 748 -> 752, moving WITH `stepsSeen`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): 752 -> 760, moving WITH `stepsSeen`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): the needle count 760 -> 766, moving WITH `stepsSeen` (NAVBREACH's 6 `edit` file steps). MEASURED: this file's run read `expected 766 to be 760`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): the needle count 766 -> 775, moving WITH `stepsSeen` (the 9 file steps of the new gate). MEASURED: this file's run read `expected 775 to be 766`.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 732 -> 745, moving WITH `stepsSeen` (the 13 `edit` file steps of the new gate). MEASURED: `expected 745 to be 732`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): the needle count 775 -> 788, moving WITH `stepsSeen` (the ops_staleness_check gate's 13 file steps). MEASURED: this file's run read `expected 788 to be 775`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): the needle count 766 -> 779, moving WITH `stepsSeen`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round): the needle count 779 -> 784, moving WITH `stepsSeen`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): the needle count 784 -> 787, moving WITH `stepsSeen`. MEASURED: this file's run read `expected 787 to be 784`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): the needle count 788 -> 809, moving WITH `stepsSeen`. MEASURED: this file's run read `expected 809 to be 788`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): the needle count 809 -> 828, moving WITH `stepsSeen`. MEASURED: this file's run read `expected 828 to be 809`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): the needle count 809 -> 840, the `find`-bearing file steps of the three new gates. MEASURED: this file's run read `expected 840 to be 809`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): the needle count 840 -> 847, the same seven added `find`-bearing file steps. MEASURED: this file's run read `expected 847 to be 840`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base 809 (-> 847 FANINGRAPH, -> 828 166.5). MEASURED on the merged tree, never summed: this file's run read `expected 866 to be 847`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): the needle count 866 -> 873, moving WITH `stepsSeen`. MEASURED: this file's run read `expected 873 to be 866`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): the needle count 873 -> 875, moving WITH `stepsSeen`. MEASURED: this file's run read `expected 875 to be 873`.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 809 -> 821, the same +12 steps as `stepsSeen` above (the okx archive rebuild gate). MEASURED: this pin read `expected 821 to be 809`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 875 -> 887, MEASURED: this pin read `expected 887 to be 875` on the merged tree.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 887 -> 892, the find/anchor literals of the sameday_empty gate's five twins. MEASURED: this pin read `expected 892 to be 887`.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): 892 -> 893, the find literal of the new arm's twin. MEASURED: this pin read `expected 893 to be 892`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 893 -> 901, the same +8 steps as `stepsSeen` above. MEASURED: this pin read `expected 901 to be 893`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 901 -> 905, the same +4 steps as `stepsSeen`. MEASURED: this pin read `expected 905 to be 901`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 905 -> 916, the same +11 steps as `stepsSeen`. MEASURED: this file's run read `expected 916 to be 905`.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE, plan 01): 916 -> 919, the same +3 steps as `stepsSeen`. MEASURED: this file's run read `expected 919 to be 916`.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 1, D-04): 919 -> 920, the +1 `find` of arm P4.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 2, SFH-2 N1): 920 -> 921, the +1 `find` of arm P5.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 916 -> 924, the same +8 steps as `stepsSeen`. MEASURED: this file's run read `expected 924 to be 916`.
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): both moves above started from the same base; the merged corpus is re-read by this file's run.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `needles.length` 929 -> 942, the +13 file steps; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `needles.length` 942 -> 966, the +24 file steps; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 2): `needles.length` 975 -> 981, the same +6 file steps; measured by this file's run (`expected 981 to be 975`).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): `needles.length` 981 -> 975, the same -6 file steps.
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `needles.length` 975 -> 888, the same -87 file steps.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `needles.length` 888 -> 896, the same +8 file steps. MEASURED: this file's run read `expected 896 to be 888`.
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): `needles.length` 896 -> 898, the +2 file steps (arms 12 and 13, one `edit` each). MEASURED: this file's run read `expected 898 to be 897` once arm 12 alone was counted.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, plan 20): `needles.length` 898 -> 923, the same +25 file steps as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, review round 1 fix, D-18): `needles.length` 923 -> 927, the same +4 file steps as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-10 (Phase 194.2 FIGURERESIDUALS, plan 03, D-01): `needles.length` 927 -> 943, the same +16 file steps as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `needles.length` 943 -> 956, the same +13 file steps as `stepsSeen`. MEASURED: this pin read `expected 956 to be 943`.
// ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): 956 -> 957, moving WITH `stepsSeen` (the DPC-SKIP twin's `find` needle). MEASURED: this file's run read `expected 957 to be 956`.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): `needles.length` 965 -> 981, the same +16 file steps as `stepsSeen`. MEASURED: this file's run read `expected 981 to be 965`.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): `needles.length` 981 -> 984, the same +3 file steps as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `needles.length` 984 -> 1008, the same +24 file steps as `stepsSeen`, from the NEW gate test_mt5_server_clock_readings.sql. MEASURED: the sibling pin read `expected 1008 to be 984` and `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `needles.length` 1008 -> 1018, the +10 file steps (one edit step per twin) from the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `needles.length` 1018 -> 1028, the same +10 file steps as `stepsSeen`, from the NEW gate test_auth_user_has_password.sql. MEASURED: this file's run read `expected 1028 to be 1018`; `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 01): `needles.length` 1028 -> 1030, the same +2 file steps as `stepsSeen` (the `edit` steps of 6v-writes and 6v-omitted). MEASURED: this file's run read `expected 1030 to be 1028`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `needles.length` 1030 -> 1042, the same +12 file steps as `stepsSeen`, from the NEW gate test_swap_account_slot.sql. MEASURED: this file's run read `expected 1042 to be 1030`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225, merge of plans 03 and 04): `needles.length` 1042 -> 1041. Plan 03 retargeted twin 3f in test_wizard_session_idempotency.sql to one DECLARE edit on A1's body, dropping one file step. MEASURED on the merged branch: `expected 1041 to be 1042`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): `needles.length` 1041 -> 1055, the same +14 file steps as `stepsSeen`. MEASURED: this file's run read `expected 1055 to be 1041`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `needles.length` 1028 -> 1130, the same +102 file steps as `stepsSeen`. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): `needles.length` 1171 -> 1186, the same +15 `edit` needles. MEASURED: this file's run read `expected 1186 to be 1171`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): `needles.length` 1186 -> 1195, the same +9 file steps as `stepsSeen`. MEASURED: this file's run read `expected 1195 to be 1186`.
    // ⭐ CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): `needles.length` 1195 -> 1199, the same +4 file steps as `stepsSeen`. MEASURED: this file's run read `expected 1199 to be 1195`.
    // ⭐ CURRENCY 2026-11-26 (poll_positions venue gate, migration 20261126180000): `needles.length` 1220 -> 1232, the same +12 `edit` needles.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `needles.length` 1232 -> 1242, the same +10 file steps as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05, re-based onto Phase 243): `needles.length` 1243 -> 1252, the same +9 `edit` needles as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): `needles.length` 1242 -> 1243, the same +1 file step as `stepsSeen`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02, re-based onto Phase 242): `needles.length` 1252 -> 1254, the same +2 file steps.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): `needles.length` 1254 -> 1258, +4 `edit` needles (2a, 2b, 2c in test_api_keys_insert_not_client_writable.sql and '5c fence restored' in test_api_keys_exchange_not_user_writable.sql; 2s and 2w are `sql` steps). MEASURED off the failing assertion (`expected 1258 to be 1254`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): 1258 -> 1266, +8 `edit` file steps in the NEW gate test_compute_job_seed_hold.sql.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): 1266 -> 1259, MEASURED off the failing assertion (`expected 1259 to be 1266`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `needles.length` 1259 -> 1267, +8 `edit` file steps in the NEW gate test_log_audit_event_worker_only_deny.sql (its ninth arm, D5, is a `sql` step), MEASURED off the failing assertion (`expected 1267 to be 1259`), never summed.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): `needles.length` 1267 -> 1277. +10 `edit` file steps (GRANT 5a and GRANT 5b 1 each, 1b 3, 2b 2, 3b 2, 4b 1); the six `sql`-step twins (7, 7b, 8, 8b, 9, 9b) add none. MEASURED off the failing assertion, never summed.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `needles.length` 1277 -> 1282, the same +5 `edit` file steps as `stepsSeen`. MEASURED off the failing assertion (`expected 1282 to be 1277`).
    // ⭐ CURRENCY 2026-12-02 (Phase 246 ALERTREADERS): `needles.length` 1282 -> 1304, the same +22 file steps as `stepsSeen`. MEASURED off the failing assertion.
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): `needles.length` 1304 -> 1307, the same +3 file steps as `stepsSeen`. MEASURED off the failing assertion.
    // ⭐ CURRENCY 2026-12-06 (Phase 265 CARRIEDMEDIUMS, re-based onto Phase 266): 1307 -> 1308, the one file step of the SWAP-lockset `edit` twin (the `sql` twin adds none). MEASURED off the failing assertion (`expected 1308 to be 1307`).
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): 1308 -> 1316, +8 steps from test_prod_prober_dispatch.sql (the step count is the assertion's own reading, not derived from the arm count). MEASURED off the failing assertion (`expected 1316 to be 1308`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): 1316 -> 1324, +8 steps from test_refresh_snapshot_capture_restore.sql (the step count is the assertion's own reading, not derived from the arm count). MEASURED off the failing assertion (`expected 1324 to be 1316`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, review CR-01 fix): 1324 -> 1325, +1 step (the SUPERSEDED arm's one edit). MEASURED off the failing assertion (`expected 1325 to be 1324`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, round-2 review fix): 1325 -> 1327, +2 steps (one edit each for SUPERSEDED-NEW-ROW and LOCK-BEFORE-WRITE; the SUPERSEDED edit only changed its find text). MEASURED off the failing assertion.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review fix): 1327 -> 1332, +5 steps (one edit for each of the five new arms). MEASURED off the failing assertion (`expected 1332 to be 1327`).
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): 1332 -> 1333, +1 step (one edit for the new arm SUPERSEDED-QUEUED-WRITER; INFLIGHT-STATUS keeps its one edit). MEASURED off the failing assertion (`expected 1333 to be 1332`).
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): 1333 -> 1346, +13 needles: the 13 `edit` steps of test_clear_compute_job_seed_hold.sql (the post-apply `sql` steps carry no needle). MEASURED off the failing assertion.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): 1346 -> 1347, +1 needle: the one `edit` step of test_anon_dollar_columns_revoke.sql (F2). MEASURED by the parser over the real corpus.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): 1347 -> 1365, +18 needles: the `edit` steps of test_read_strategy_dollar_figures.sql (the post-apply `sql` steps carry no needle). MEASURED off the failing assertion (`expected 1365 to be 1347`).
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-1 review fix SFH-M2): 1365 -> 1366, +1 needle (the NO-ANALYTICS `edit` step). MEASURED off the failing assertion (`expected 1366 to be 1365`).
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): 1366 -> 1372, the same +6 needles as `stepsSeen` above. MEASURED off the failing assertion (`expected 1372 to be 1366`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 1372 -> 1422, the file steps of the two NEW key-lifecycle gates and the in-place account-identity twin. MEASURED off the failing assertion (`expected 1422 to be 1372`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes): 1422 -> 1436, the +14 file steps of `stepsSeen` above. MEASURED off the failing assertion (`expected 1436 to be 1422`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2): 1436 -> 1442, the +6 file steps of `stepsSeen` above. MEASURED off the failing assertion (`expected 1442 to be 1436`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, CI fix: insert-fence gate DELETE half): 1442 -> 1441, the -1 file step of `stepsSeen` above (the arm 4 twin is a `sql` step now, which carries no needle). MEASURED off the failing assertion (`expected 1441 to be 1442`).
    // ⭐ CURRENCY 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): 1441 -> 1442, the +1 twinned arm KD-SWEEP-IFUNREF-HOLDINGS (one `edit` step) in test_key_lifecycle_tombstone.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): 1442 -> 1449, the +7 twinned arms R1 to R7 (one `edit` step each) in test_ops_staleness_check.sql.
    // ⭐ CURRENCY 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): 1449 -> 1460, the eleven `edit` twins of the thirteen new arms (the twins of KD-LIFECYCLE-KEEPS-DERIVED and KD-ERASED-SCENARIO-DROPPED are `sql` steps, which are not file steps).
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 1460 -> 1465, the same five needles.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql): 1465 -> 1467, the two `edit` twins of the INTRO arms.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 1465 -> 1478: +8 `edit` steps in the new test_key_link_race.sql, and +5 net in test_key_lifecycle_tombstone.sql (+5), whose cron-sweep twins now edit one loop with two checks and which gains KD-SWEEP-CRON-SHARE-BATCH.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): 1478 -> 1489, one `edit` step per new arm.
    // Merged on top of 20261223050000 (+3 INTRO arms): 1489 -> 1491.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056000_bridge_outcomes_stay_valid_and_owned.sql): 1491 -> 1496, the same five needles.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): 1496 -> 1510, the `edit` twins of the new test_strategy_owner_limits.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261224056040_approval_names_the_review_it_saw.sql): 1510 -> 1516, the `edit` twins of the six arms.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224056200_blocked_draft_does_not_stop_the_sweep.sql): 1516 -> 1527, one `edit` step per new arm and a second one for KD-SWEEP-CRON-WINDOW.
    // ⭐ CURRENCY 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056500_outcome_batch_rescores_and_fills_windows.sql): 1527 -> 1538, the same eleven needles.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql): 1538 -> 1540, the same two needles.
    // MERGE 2026-12-31: the two notes below count from the same base; the numbers here hold both.
    // ⭐ CURRENCY 2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql): 1540 -> 1546, two `edit` steps in each of the three new twins.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 1540 -> 1572, the same thirty-two needles.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058800_clear_erased_log_details.sql): 1572 -> 1579, the same seven needles.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 1585 -> 1588, its three `edit` twins.
    // ⭐ CURRENCY 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): 1588 -> 1596, one `edit` needle per new arm.
    expect(needles.length).toBe(1596);
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `needles.length` 1243 -> 1245, the same +2 file steps as `stepsSeen`. MEASURED: this file run read `expected 1245 to be 1243`.
    expect(needles.filter((n) => /TEST\s+FAILED\s*\(/i.test(n))).toEqual([]);
  });
});

describe("classifyGateIdiom — the exclusion decision, over HAND-BUILT texts", () => {
  // ⛔ WHY THIS BLOCK EXISTS. `classifyGateIdiom` decides which of the 71 gate
  // files are OUT OF SCOPE for the whole 164.4 backfill. Until this block it
  // had no direct test at all: all three branches were reached only through
  // `scanCorpus` over the live corpus, where the `inert` branch yields an
  // EMPTY list — so `expect(corpus.inertFiles).toEqual([])` passed identically
  // whether that branch worked or was dead code, and the `UNREACHABLE_27` pin
  // below was itself DERIVED BY the classifier, making it a self-referential
  // oracle for the classifier's own correctness. Hand-built texts break both
  // loops: the inputs come from this file, the expected classes from the
  // documented contract, and neither is read off the corpus.

  /**
   * The runner's identity idiom: a code-level raise whose MESSAGE carries
   * `TEST FAILED (`. Deliberately shaped like the real corpus — the carrier
   * lives INSIDE the message literal, which is the whole subtlety below.
   */
  const PENDING_SQL = [
    "DO $$",
    "BEGIN",
    "  IF EXISTS (SELECT 1 FROM public.strategy_shares) THEN",
    "    RAISE EXCEPTION 'TEST FAILED (ANON 1a): anon could read the row';",
    "  END IF;",
    "END $$;",
  ].join("\n");

  /** A code-level raise that carries no identity — nothing to attribute. */
  const UNREACHABLE_SQL = [
    "DO $$",
    "BEGIN",
    "  IF EXISTS (SELECT 1 FROM public.strategy_shares) THEN",
    "    RAISE EXCEPTION 'anon could read the row';",
    "  END IF;",
    "END $$;",
  ].join("\n");

  /**
   * Raises that are TEXT, never code: one in a `--` comment, one in a nesting
   * `/* … *\/` block comment, one inside a string literal. A grep sees three
   * `RAISE EXCEPTION`s here; the masking projection sees none.
   */
  const INERT_SQL = [
    "-- RAISE EXCEPTION 'TEST FAILED (DOC 1): documented syntax, never executed';",
    "/* RAISE EXCEPTION 'TEST FAILED (DOC 2): inside a block comment'; */",
    "SELECT 'RAISE EXCEPTION ''TEST FAILED (DOC 3): inside a literal''' AS doc;",
  ].join("\n");

  it('(a) a code-level raise carrying the identity carrier is "pending"', () => {
    expect(classifyGateIdiom(PENDING_SQL)).toBe("pending");
  });

  it('(b) a code-level raise with a non-idiom message is "unreachable", not "pending"', () => {
    // The two fixtures differ ONLY in the message literal, so this pins the
    // carrier test rather than the raise test.
    expect(classifyGateIdiom(UNREACHABLE_SQL)).toBe("unreachable");
    expect(UNREACHABLE_SQL.replace("anon could read the row", `${IDENTITY_CARRIER}A): x`)).toContain(
      IDENTITY_CARRIER,
    );
    expect(
      classifyGateIdiom(UNREACHABLE_SQL.replace("anon could read the row", `${IDENTITY_CARRIER}A): x`)),
    ).toBe("pending");
  });

  it('(c) a file whose ONLY raises sit in comments and literals is "inert" — the branch is REACHABLE', () => {
    // Retires the vacuity in `expect(corpus.inertFiles).toEqual([])`: that
    // assertion now sits beside a fixture proving the branch it depends on
    // actually runs and actually returns "inert".
    expect(classifyGateIdiom(INERT_SQL)).toBe("inert");
    // Non-vacuity of the fixture itself: the bytes DO contain the raise and
    // the carrier, so "inert" is a masking decision, not an absent needle.
    expect(INERT_SQL).toMatch(/RAISE EXCEPTION/);
    expect(INERT_SQL).toContain(IDENTITY_CARRIER);
    // And the masking is what does it: no statement's executable projection
    // carries a raise, though the raw text of one does.
    const stmts = tokenizeStatements(INERT_SQL);
    expect(stmts.some((s) => /RAISE\s+EXCEPTION/i.test(s.executableText))).toBe(false);
    expect(stmts.some((s) => /RAISE\s+EXCEPTION/i.test(s.text))).toBe(true);
  });

  it("uncommenting the raise flips (c) from inert to pending — the comment is the ONLY difference", () => {
    // Calibration for (c). Without this, an `inert` verdict could come from
    // any property of the fixture; with it, the verdict is attributable to the
    // `--` that masks the raise.
    const uncommented = INERT_SQL.replace(
      "-- RAISE EXCEPTION 'TEST FAILED (DOC 1)",
      "RAISE EXCEPTION 'TEST FAILED (DOC 1)",
    );
    expect(uncommented).not.toBe(INERT_SQL);
    expect(classifyGateIdiom(uncommented)).toBe("pending");
  });

  it("⛔ the carrier is read off the RAW statement text, NOT off executableText", () => {
    // The documented second subtlety, pinned so a "consistency" refactor that
    // switches this read to `executableText` fails HERE by name instead of
    // silently reclassifying all 70 unannotated files as `unreachable` — the
    // absent-vs-correct ambiguity the classification exists to remove.
    const raises = tokenizeStatements(PENDING_SQL).filter((s) =>
      /RAISE\s+EXCEPTION/i.test(s.executableText),
    );
    expect(raises).toHaveLength(1);
    // The identity lives in the message literal, which masking BLANKS...
    expect(raises[0].executableText).not.toContain(IDENTITY_CARRIER);
    // ...and survives only in the raw text. These two lines are the difference
    // between "pending" and "unreachable" for the whole corpus.
    expect(raises[0].text).toContain(IDENTITY_CARRIER);
    expect(classifyGateIdiom(PENDING_SQL)).toBe("pending");
  });

  it("a raise INSIDE a literal cannot make a file pending — masking, not substring search", () => {
    // The complement of the rule above: reading the RAISE off raw text would
    // classify this `unreachable` (or `pending`), because the bytes are all
    // there. Only the executable projection gets it right.
    const literalOnly = [
      "DO $$",
      "BEGIN",
      "  PERFORM 1;",
      "END $$;",
      "SELECT 'RAISE EXCEPTION ''TEST FAILED (X 1): forged''' AS not_code;",
    ].join("\n");
    expect(literalOnly).toMatch(/RAISE EXCEPTION/);
    expect(literalOnly).toContain(IDENTITY_CARRIER);
    expect(classifyGateIdiom(literalOnly)).toBe("inert");
  });

  it("the four classes are exhaustive over these inputs — no fifth value leaks out", () => {
    for (const text of [PENDING_SQL, UNREACHABLE_SQL, INERT_SQL, "", "SELECT 1;"]) {
      expect(["pending", "unreachable", "inert", "lane-blocked"]).toContain(classifyGateIdiom(text));
    }
  });

  // ── 164.4-03: the `lane-blocked` class ─────────────────────────────────
  // The pg-lane has no pg_cron and the founder decided 2026-09-03 not to give
  // it any, so an idiom gate that PROBES for the extension cannot be falsified
  // there. Criterion 4 says such an arm is RECORDED with its reason, never
  // silently skipped — so the class is derived here and printed by the runner.
  const LANE_BLOCKED_PAIR = join(
    REPO_ROOT,
    "scripts",
    "mutation-runner",
    "fixtures",
    "selftest",
    "lane-blocked",
  );
  const COMMENT_ONLY_SQL = readFileSync(
    join(LANE_BLOCKED_PAIR, "lane-blocked-comment-only-gate.sql"),
    "utf8",
  );
  const LIVE_GUARD_SQL = readFileSync(join(LANE_BLOCKED_PAIR, "lane-blocked-gate.sql"), "utf8");

  it("the fixture PAIR differs ONLY in the three `--` markers on the pg_cron guard", () => {
    // Calibration for the two verdicts below. Without this the flip could come
    // from any property of two independently-authored files; with it, the
    // difference in classification is attributable to the comment markers and
    // nothing else — and the pair cannot drift apart later.
    const uncommented = COMMENT_ONLY_SQL.replace(
      "  -- IF NOT EXISTS (SELECT 1 FROM pg_extension",
      "  IF NOT EXISTS (SELECT 1 FROM pg_extension",
    )
      .replace("  --   RAISE EXCEPTION 'TEST FAILED (LANEBLOCK 1)", "    RAISE EXCEPTION 'TEST FAILED (LANEBLOCK 1)")
      .replace("  -- END IF;\n", "  END IF;\n");
    expect(uncommented, "the substitution must actually change the text").not.toBe(COMMENT_ONLY_SQL);
    expect(uncommented).toBe(LIVE_GUARD_SQL);
  });

  it("a pg_cron probe in a `--` COMMENT does not make a gate lane-blocked — the derivation reads code, not prose", () => {
    // The negative control, and the whole reason this is not a `grep pg_cron`:
    // the bytes ARE there.
    expect(COMMENT_ONLY_SQL).toContain("pg_extension");
    expect(COMMENT_ONLY_SQL).toContain("pg_cron");
    expect(gateNeedsPgCron(COMMENT_ONLY_SQL)).toBe(false);
    expect(classifyGateIdiom(COMMENT_ONLY_SQL)).toBe("pending");
  });

  it("uncommenting the same guard flips it from pending to lane-blocked", () => {
    expect(gateNeedsPgCron(LIVE_GUARD_SQL)).toBe(true);
    expect(classifyGateIdiom(LIVE_GUARD_SQL)).toBe("lane-blocked");
  });

  it("WR-01: a LIVE probe for ANOTHER extension, with pg_cron only in neighbouring prose, is NOT lane-blocked", () => {
    // The third member of the pair, and the direction the pair could not
    // reach. The two fixtures above both vary the `pg_extension` half and hold
    // the `pg_cron` half live; this one does the opposite — the CATALOG probe
    // is live code and the only `pg_cron` bytes in the file are inside `--`
    // comments.
    //
    // ⛔ Why this direction is the dangerous one: `lane-blocked` is a DEFERRAL
    // class. A file wrongly filed there leaves `pending:`, stops being counted
    // as work outstanding, and nothing will ever annotate it — the miss is
    // silent and permanent. The pre-2026-09-04 implementation read the pg_cron
    // half off RAW `.text` and returned `true` here.
    // ⚠️ The `-- pg_cron` comment sits INSIDE the `IF … THEN` head unit, not
    // above it. That placement is load-bearing: a comment on its own line
    // before the statement never enters `stmt.text` at all (the scanner sets
    // `stmtStart` at the first code character), so an outside comment could
    // not have exercised the old read. This is the shape a real gate produces
    // — a note explaining WHY the neighbouring extension is not the one being
    // probed, written where the probe is.
    const otherExtensionProbe = [
      "DO $$",
      "BEGIN",
      "  IF NOT EXISTS (",
      "    -- pg_cron is irrelevant to this assertion; scheduling is covered elsewhere.",
      "    SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto'",
      "  ) THEN",
      "    RAISE EXCEPTION 'TEST FAILED (OTHEREXT 1): pgcrypto is not installed';",
      "  END IF;",
      "END $$;",
    ].join("\n");

    // Calibration: both halves of the classifier's input really are present in
    // the bytes, AND in the SAME statement — or this arm proves nothing about
    // the asymmetry it exists to close.
    const probeStmt = tokenizeStatements(otherExtensionProbe).find((s) =>
      /\bpg_extension\b/i.test(s.executableText),
    );
    expect(probeStmt, "a statement must probe pg_extension in EXECUTABLE text").toBeDefined();
    expect(probeStmt!.text, "and pg_cron must fall inside that same statement's RAW text").toContain(
      "pg_cron",
    );
    expect(otherExtensionProbe).toContain(IDENTITY_CARRIER);

    expect(gateNeedsPgCron(otherExtensionProbe)).toBe(false);
    expect(classifyGateIdiom(otherExtensionProbe)).toBe("pending");
  });

  it("WR-01: the pg_cron half is read case-INSENSITIVELY, matching the catalog half", () => {
    // `PG_CRON_CATALOG_RE` carries `/i`; the literal read used `.includes`,
    // which does not. A gate spelling the extension `'PG_CRON'` — legal SQL,
    // `extname` is just text — was a live probe the classifier called prose.
    const shoutedProbe = [
      "DO $$",
      "BEGIN",
      "  IF NOT EXISTS (SELECT 1 FROM PG_EXTENSION WHERE extname = 'PG_CRON') THEN",
      "    RAISE EXCEPTION 'TEST FAILED (SHOUTED 1): pg_cron is not installed';",
      "  END IF;",
      "END $$;",
    ].join("\n");
    expect(shoutedProbe, "the literal must be upper-case, or this arm is a duplicate").not.toContain(
      "'pg_cron'",
    );
    expect(gateNeedsPgCron(shoutedProbe)).toBe(true);
    expect(classifyGateIdiom(shoutedProbe)).toBe("lane-blocked");
  });

  it("`unreachable` is decided BEFORE `lane-blocked` — a non-idiom file that probes pg_cron stays unreachable", () => {
    // `test_retention_crons_safe.sql` in the real corpus is exactly this shape,
    // and the ordering matters: the reason no arm of it can be judged is the
    // IDIOM, not the lane, and a file cannot be deferred out of a class it was
    // never in. Built by hand so the pin survives that file being annotated.
    const nonIdiomProbe = [
      "DO $$",
      "BEGIN",
      "  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN",
      "    RAISE EXCEPTION 'CRONSAFE-01: pg_cron is not installed here';",
      "  END IF;",
      "END $$;",
    ].join("\n");
    expect(gateNeedsPgCron(nonIdiomProbe), "the probe IS live code in this fixture").toBe(true);
    expect(nonIdiomProbe).not.toContain(IDENTITY_CARRIER);
    expect(classifyGateIdiom(nonIdiomProbe)).toBe("unreachable");
  });

  it("D-07 boundary: a gate whose OWN text never probes pg_cron classifies pending even though its apply list would need a pg_cron-RAISEing migration — the classifier reads gate text only, by design", () => {
    // ── THE DELIBERATE CLOSURE OF TODOS [REDUNDER-LANEBLOCKED-BLIND] ─────────
    // (CONTEXT decision D-07, Phase 164.4.1 plan 06, 2026-09-05.)
    //
    // This is a LIMIT, asserted. It is NOT a bug left untested: the sibling
    // assertion at the former BLIND tripwire below (the plan-02 flip on
    // `test_compute_jobs_error_kind_copy_parity.sql`) records the OTHER half of
    // the same closure — that file is now `annotated`, because the SUBSTRATE
    // changed, not the classifier. The two read as one closure and neither
    // stands alone: this arm says WHERE the boundary is, that one says WHY it
    // stopped costing anything.
    //
    // ⛔ WHY `pending` IS THE CORRECT ANSWER HERE, not a miss to fix. TODOS
    // proposed widening `gateNeedsPgCron` to read the gate's `RED-UNDER-SETUP`
    // apply list. That fix cannot see its own subject: `classifyGateIdiom`
    // classifies UNANNOTATED files, and an unannotated gate has no
    // `RED-UNDER-SETUP` line — the real instance had none at the moment it was
    // misclassified. A widened branch would be dead code behind a passing test,
    // the "quietly become unreachable" shape this phase family refuses. So the
    // fixture below deliberately carries the apply-list dependency as a PROSE
    // `-- run AFTER …` note, which is what such a gate really looks like before
    // anybody annotates it, and there is nothing structured for a classifier to
    // read.
    //
    // ⭐ AND THE RESIDUAL FAILS LOUD. With pg_cron hosted (plans 164.4.1-02..05)
    // both classes resolve identically — annotatable — so this boundary costs
    // nothing today. If a future lane-blocking dependency ever lives ONLY in a
    // migration, it surfaces as a named `baseline` defect the first time someone
    // annotates that gate: exit 1 with the file named, never a silent miscount.
    const applyListOnlyBlocked = [
      "-- Gate: the error-kind copy path.",
      "-- run AFTER 20260826140000_compute_jobs_error_kind_orphaned.sql",
      "--   ⚠️ that migration hard-RAISEs 0A000 when the pg_cron extension is absent,",
      "--   so this gate cannot reach a GREEN baseline on a lane without it — a fact",
      "--   that lives in the APPLY LIST, not in the bytes below.",
      "DO $$",
      "BEGIN",
      "  IF NOT EXISTS (SELECT 1 FROM compute_jobs WHERE error_kind = 'orphaned') THEN",
      "    RAISE EXCEPTION 'TEST FAILED (1): error_kind orphaned was not admitted';",
      "  END IF;",
      "END $$;",
    ].join("\n");

    // Calibration, both directions, or the verdicts below prove nothing:
    // the pg_cron dependency really IS present in the raw bytes (so this is not
    // a fixture that simply forgot to mention it), and it is present ONLY in
    // comment prose — the executable half never names the catalog at all.
    expect(applyListOnlyBlocked, "the dependency must be visible in the raw bytes").toContain(
      "pg_cron",
    );
    expect(
      applyListOnlyBlocked,
      "and it must NOT reach the catalog probe the classifier keys on",
    ).not.toContain("pg_extension");
    expect(applyListOnlyBlocked, "the file is idiom-shaped, or it would be `unreachable`").toContain(
      IDENTITY_CARRIER,
    );

    // THE BOUNDARY.
    expect(gateNeedsPgCron(applyListOnlyBlocked)).toBe(false);
    expect(classifyGateIdiom(applyListOnlyBlocked)).toBe("pending");
  });

  describe("WR-04: the SECOND reader is a real reader — calibrated before it is trusted", () => {
    // ⛔ An oracle nobody calibrated is not an oracle. If `naiveClassify` were
    // stuck on one verdict, or blind to comments, the corpus partition test
    // further down would pass for the wrong reason. These arms drive it to all
    // five of its outcomes over the SAME hand-built texts and fixtures the
    // tokenizer is pinned against above, so the two readers are known to be
    // reading — not merely known to agree.
    it("reaches annotated / pending / unreachable without touching parse.mjs", () => {
      expect(naiveClassify(PENDING_SQL)).toBe("pending");
      expect(naiveClassify(UNREACHABLE_SQL)).toBe("unreachable");
      expect(naiveClassify("-- RED-UNDER: something\nSELECT 1;\n")).toBe("annotated");
    });

    it("strips `--` comments, so a commented-out raise is not a raise to it either", () => {
      const commentedOut = "DO $$\nBEGIN\n  -- RAISE EXCEPTION 'TEST FAILED (X 1)';\nEND $$;";
      // ⛔ The obvious first line here — `expect(commentedOut).toContain("RAISE
      // EXCEPTION")` — was written and REMOVED 2026-09-04: it reads a const bound
      // to a literal three lines up and asserts a substring of that same literal,
      // so it cannot fail for any change to `naiveClassify`. The repo's own
      // primitive-D detector (`self-referential-oracle.test.ts`) caught it. The
      // point it was making is preserved where it belongs — in the message of the
      // assertion that CAN fail, contrasting the reader against a plain grep.
      expect(
        naiveClassify(commentedOut),
        "a grep for `RAISE EXCEPTION` WOULD match these bytes — the reader must not, because the only raise is behind a `--`",
      ).toBe("inert");
    });

    it("⛔ and it is BLIND to block comments and to literals — the divergence, pinned", () => {
      // ⭐ FOUND BY THIS CALIBRATION, 2026-09-04, not predicted by it.
      // `INERT_SQL`'s three lines are a `--` raise, a `/* … */` raise and a
      // raise spelled inside a single-quoted literal. The tokenizer sees zero
      // executable raises and says `inert`. The naive reader strips only `--`,
      // so lines 2 and 3 read to it as live code carrying the identity carrier,
      // and it says `pending`.
      //
      // This is asserted rather than repaired ON PURPOSE. Teaching the second
      // reader about block comments and cross-line literals would make it a
      // second copy of `scanRegion`, which is precisely the duality this suite
      // exists to remove — and a second copy would agree with the first for the
      // reason a photocopy agrees with its original. A weaker-but-independent
      // oracle whose weakness is NAMED is worth more than a faithful clone.
      //
      // ⚠️ The consequence is bounded and must stay bounded: it means the
      // corpus partition test below can only be trusted while the two readers
      // agree over the REAL corpus, which is measured there at zero
      // disagreements. It is not a licence to add exceptions to that test.
      expect(classifyGateIdiom(INERT_SQL)).toBe("inert");
      expect(naiveClassify(INERT_SQL)).toBe("pending");
      expect(INERT_SQL, "the divergence is driven by these two masking rules").toContain("/*");
      expect(INERT_SQL).toContain("''TEST FAILED (DOC 3)");
    });

    it("reproduces the lane-blocked fixture PAIR's flip on its own", () => {
      expect(naiveClassify(COMMENT_ONLY_SQL)).toBe("pending");
      expect(naiveClassify(LIVE_GUARD_SQL)).toBe("lane-blocked");
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════
// THE SECOND READER (review WR-04, 2026-09-04)
// ═════════════════════════════════════════════════════════════════════════
//
// A gate-file classifier that reaches `scanCorpus`'s five verdicts WITHOUT
// touching `parse.mjs`. It shares no regex, no primitive and no import with
// the code under test: the corpus partition test below compares the two set
// for set, and a control that calls the functions it is checking is not a
// control (that is exactly what the previous version of that test did).
//
// ⚠️ IT IS DELIBERATELY WEAKER, in ways worth naming because they are where a
// future disagreement will come from:
//   • `--` is stripped to end of line by a quote-parity heuristic, not by the
//     tokenizer's state machine. Block comments (`/* … */`) are not handled at
//     all, and a `'` inside a `--` comment throws the parity off for that line.
//   • the identity carrier is read out of a `grep -A`-style window running from
//     the RAISE line to the first line carrying a `;` (40 lines max), not out
//     of a tokenized statement. A raise whose message literal contains a `;`
//     before the carrier would truncate the window.
//   • dollar-quoted bodies, nested `$tag$` and cross-line literals are invisible.
//
// Those weaknesses are REAL and are pinned as assertions, not left as prose:
// over the adversarial hand-built `INERT_SQL` the two readers DISAGREE
// (`inert` vs `pending`), and that disagreement is asserted in the calibration
// block above. MEASURED 2026-09-04 over all 71 files in `supabase/tests/`:
// ZERO disagreements. So the two readers are demonstrably different machines
// that happen to agree on the corpus — which is the only shape in which their
// agreement means anything.
//
// ⚠️ It DOES share two things with `parse.mjs`, deliberately: the needles
// `IDENTITY_CARRIER` and `PG_CRON_EXTENSION`. Those are the target strings,
// not the reading of them — the disagreement this oracle hunts is in HOW a
// file is scanned, and a second spelling of the needle would only ever raise a
// false alarm about a typo. Every regex, every masking decision and every
// notion of "statement" below is its own.
const NAIVE_ANNOTATION_RE = /^[ \t]*--[ \t]*RED-UNDER(-M)?:/;
const NAIVE_RAISE_RE = /\bRAISE\s+EXCEPTION\b/i;
const NAIVE_PG_EXTENSION_RE = /\bpg_extension\b/i;

/** `line` with any `--` comment lopped off, by naive quote parity. */
function naiveCodeOf(line: string): string {
  let quotes = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "'") quotes += 1;
    else if (line[i] === "-" && line[i + 1] === "-" && quotes % 2 === 0) return line.slice(0, i);
  }
  return line;
}

/** `grep -A`: RAW lines from `i` to the first one carrying a `;`, capped. */
function naiveWindow(lines: string[], i: number): string {
  let acc = "";
  for (let j = i; j < lines.length && j < i + 40; j += 1) {
    acc += lines[j] + "\n";
    if (lines[j].includes(";")) break;
  }
  return acc;
}

function naiveClassify(
  text: string,
): "annotated" | "pending" | "unreachable" | "inert" | "lane-blocked" {
  const lines = text.split("\n");
  if (lines.some((l) => NAIVE_ANNOTATION_RE.test(l))) return "annotated";
  let raises = false;
  let idiom = false;
  let needsPgCron = false;
  for (let i = 0; i < lines.length; i += 1) {
    const code = naiveCodeOf(lines[i]);
    if (NAIVE_RAISE_RE.test(code)) {
      raises = true;
      if (naiveWindow(lines, i).includes(IDENTITY_CARRIER)) idiom = true;
    }
    if (
      NAIVE_PG_EXTENSION_RE.test(code) &&
      naiveWindow(lines, i).toLowerCase().includes(PG_CRON_EXTENSION)
    ) {
      needsPgCron = true;
    }
  }
  if (!raises) return "inert";
  if (!idiom) return "unreachable";
  return needsPgCron ? "lane-blocked" : "pending";
}

describe("against the real corpus (reads via node:fs, never shell grep)", () => {
  const GATE = join(REPO_ROOT, "supabase", "tests", "test_strategy_shares_rls.sql");

  it("finds exactly 45 line-start prose markers — NOT the 96 a naive substring count reports", () => {
    const result = parseFile(GATE);
    expect(result.prose).toHaveLength(45);

    // Prove the naive count is real and is what anchoring excludes: it must be
    // strictly larger over the same bytes, or this test is asserting nothing.
    const naive = readFileSync(GATE, "utf8").split("RED-UNDER").length - 1;
    expect(naive).toBeGreaterThan(45);
  });

  it("IN-01: scanCorpus counts a STRUCTURED-ONLY file as annotated, so the runner's own parity gate reaches it", () => {
    // `runCorpus` and `parseOnlyCorpus` iterate `annotatedFiles` and nothing
    // else. While that list required a PROSE marker, a file with five
    // `RED-UNDER-M` twins and no prose was never parsed, never
    // parity-checked, its arms never executed, and no defect was raised — the
    // runner reported clean having not looked at it. Asserted through a real
    // temp directory rather than by reading the source, so the property is the
    // subject and not the implementation.
    const dir = mkdtempSync(join(tmpdir(), "scan-corpus-"));
    try {
      writeFileSync(
        join(dir, "structured_only.sql"),
        [
          "  -- RED-UNDER-SETUP: {\"apply\":[\"supabase/migrations/x.sql\"]}",
          '  -- RED-UNDER-M: {"arm":"A","apply":[{"kind":"sql","stmt":"SELECT 1"}]}',
        ].join("\n"),
      );
      writeFileSync(join(dir, "plain.sql"), "SELECT 1;\n");

      const corpus = scanCorpus(dir);

      expect(corpus.filesTotal).toBe(2);
      expect(corpus.annotatedFiles).toEqual(["structured_only.sql"]);
      // And once it IS in the list, the parity gate sees it and fails it.
      const scanned = corpus.results.find((r) => r.name === "structured_only.sql");
      expect(scanned?.result.parity).toMatchObject({ prose: 0, structured: 1, ok: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ⛔ THE TITLE IS PART OF THE CONTRACT. `scripts/mutation-runner/parse.mjs`
  // cites this test BY NAME (twice, in the `filesAnnotated` prose blocks), so the
  // numbers here must be the ones the assertion below actually pins.
  // so the N here must be the number the assertion below actually pins. It drifted
  // once already — the title was bumped 39 -> 42 in the plan-03 wave and then left
  // behind at 43 and at 44 while `expect(corpus.filesAnnotated)` moved, so a reader
  // following the parse.mjs citation met a green test claiming a number two lower
  // than the corpus (review WR-07 of 164.4.1-REVIEW.md). Bump BOTH or neither.
  // ⛔ The TITLE carries no count. It read "48 of 75" against a corpus of
  // 49/76 — the same title-drifts-from-its-own-assertion class this repo books
  // as [164.7-CITATION-DRIFT-01], and the same one that left
  // lint-sql-gates.test.ts titled "75-file" over a 76-file corpus. The numbers
  // live in the assertions below and nowhere else in this test.
  it("scanCorpus reports the measured annotated-of-total corpus ratio", () => {
    const corpus = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    // ⛔ The DENOMINATOR stays 71 — every `.sql` in the directory. Phase 164.4
    // reached ITS end state at `files 39/71` (plan 164.4-11, 2026-09-04) with
    // the other 32 PRINTED BY NAME. ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02,
    // the first file move of PGCRON-LANE): MEASURED `files 41/71`, the other 30
    // still printed by name (`unreachable:` 27 + `lane-blocked:` 3), never
    // `41/41` with the gap quietly redefined away. The two added are the
    // pg_cron-deferred test_compute_jobs_error_kind_copy_parity.sql — the
    // singleton SCOPE AMENDMENT #2's 40 was written before — and
    // test_derive_allocator_keys_fanout.sql, the smallest lane-blocked file.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): MEASURED
    // `files 47/74`. The one added is supabase/tests/test_prod_prober_cadence.sql,
    // a NEW file (unlike most prior moves, which added arms to an existing
    // one) — the denominator moves with it, 73 -> 74.
    // ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05): MEASURED
    // `files 48/75`. The one added is supabase/tests/test_strategy_sync_cursors_rls.sql,
    // a NEW file (the behavioural RLS gate over public.strategy_sync_cursors, 9
    // arms) — so, as with the 2026-09-18 entry above, the denominator moves with
    // it, 74 -> 75.
    // ⛔ CORRECTED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 75 ->
    // 76, ALREADY STALE AND ALREADY RED at HEAD. The one added is
    // supabase/tests/test_api_keys_sync_status_sign_in_failed.sql, a NEW file
    // (the D-11 arm B CHECK-widening gate) — so, as with the two entries
    // above, the denominator moves with it, 75 -> 76. MEASURED over
    // `scanCorpus` at this commit: `filesTotal 76`.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 76 -> 77. The one
    // added is supabase/tests/test_cron_runs_rls.sql, a NEW file (the cron_runs
    // row-security gate, three arms), so the denominator moves with it.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 77 -> 78. The one
    // added is supabase/tests/test_mark_rpc_bridge_advisory_lock.sql, a NEW file
    // (the LANE-ONLY two-backend bridge-lock gate, four arms). MEASURED: this
    // file's own run read `expected 78 to be 77`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 77 -> 78. The
    // one added is supabase/tests/test_api_keys_account_identity.sql, a NEW file
    // (the gate for migration 20260925120000, 24 arms). RUN SEPARATELY:
    // `expected 78 to be 77` at the pre-move pin.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 78 -> 79. BOTH new
    // files are in the corpus (test_mark_rpc_bridge_advisory_lock.sql and
    // test_api_keys_account_identity.sql), so 77 + 1 + 1 = 79.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 79 -> 80. The one
    // added is supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql, a
    // NEW file (the gate for migration 20260927120000, fifteen arms), and the five
    // classes still sum to it: annotated 53 + pending 0 + unreachable 27 + inert 0 +
    // lane-blocked 0 = 80. MEASURED: this file's own run read `expected 80 to be 79`.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 80 -> 81, the plan 12 gate file.
    // MEASURED off the full lane run: `coverage: files 54/81`.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 81 -> 82, the fence-errcode gate file. MEASURED: this file's run read `expected 82 to be 81`, and the full lane run printed `coverage: files 55/82`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 82 -> 83, the enqueue race-loss gate file. MEASURED: this file's run read `expected 83 to be 82`, and the full lane run printed `coverage: files 56/83` (annotated 56 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 83).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 83 -> 85, the two bridge gate files. MEASURED: this file's run read `expected 85 to be 83`, and the full lane run printed `coverage: files 58/85` (annotated 58 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 85).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): 85 -> 86, the contact-dedupe gate file.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 86 -> 87, the side-kind scope gate file. MEASURED: this file's run read `expected 87 to be 86`, and the full lane run printed `coverage: files 60/87`.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 87 -> 88, the truncate-revoke gate file beside the side-kind scope gate. MEASURED: the full lane run on the merged tree printed `coverage: files 61/88`.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 88 -> 89, the native-balance GRANT gate file beside the truncate-revoke gate. MEASURED: the full lane run on this branch printed `coverage: files 62/89`.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): 91 -> 93, the per-key unique-index gate file and the fingerprint native-unpriced gate file. MEASURED: the full lane run printed `coverage: files 66/93`.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 93 -> 94, the computed_at success-only gate file. MEASURED: the full lane run printed `coverage: files 67/94`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 93 -> 94, the history-reconstruct marker gate file. MEASURED: the full lane run printed `coverage: files 67/94`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): 94 -> 95, the union of the two branches' new gate files (RECONMARKER's reconstruct-marker gate and NAVBREACH's computed_at success-only gate, each counted alone as 94). MEASURED: this file's run read `expected 95 to be 94`, and the full lane run printed `coverage: files 68/95`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 95 -> 96, the published-trade-venues gate file. MEASURED: the full lane run printed `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 96 -> 97, the ops_staleness_check gate file. MEASURED: this file's run read `expected 97 to be 96`, and the full lane run on the committed merged tree printed `coverage: files 70/97`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 95 -> 96, the owed-key fan-out gate file. MEASURED: this file's run read `expected 96 to be 95`, and the full lane run printed `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 97 -> 98, the owed-key fan-out gate on top of main's 97. MEASURED: this file's run read `expected 98 to be 97`, and the full lane run printed `coverage: files 71/98`.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 98 -> 99, the anon grants gate file. MEASURED: this file's run read `expected 99 to be 98`, and the full lane run printed `coverage: files 72/99`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 99 -> 100, the runner-only date gate file. MEASURED: this file's run read `expected 100 to be 99`, and the full lane run printed `coverage: files 73/100`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 99 -> 102, the three FANINGRAPH gate files. MEASURED: this file's run read `expected 102 to be 99`, and the full lane run printed `coverage: files 75/102`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 99 -> 100, the okx archive rebuild gate file. MEASURED: this file's run read `expected 100 to be 99`, and the full lane run printed `coverage: files 73/100`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 103 -> 104, MEASURED: this pin read `expected 104 to be 103` on the merged tree.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 104 -> 105, the sameday_empty gate file (test_commit_scenario_batch_fingerprint_sameday_empty.sql). MEASURED: this file's run read `expected 105 to be 104`, and the full lane run printed `coverage: files 78/105`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 105 -> 106, the window-replace gate file (test_replace_allocator_equity_snapshots_window.sql). MEASURED: this file's run read `expected 106 to be 105`, and the full lane run printed `coverage: files 79/106`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 106 -> 107, the NEW gate file test_api_key_nav_marks.sql. MEASURED: this file's run read `expected 107 to be 106`, and the full lane run printed `coverage: files 80/107`.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 107 -> 108, the NEW gate file test_allocator_trade_reads.sql. MEASURED: this file's run read `expected 108 to be 107`, and the full lane run printed `coverage: files 81/108`.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `filesTotal` 108 -> 109; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `filesTotal` 109 -> 110; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `filesTotal` 110 -> 106, the four retired gate files; copied from ONE full lane run (`coverage: files 79/106`, `arms: 791/791/0`, `biting: 791`). MEASURED: this file's run read `expected 106 to be 110`.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `filesTotal` 106 -> 107, the NEW gate test_compute_job_metadata_merge.sql; the narrowed runner run printed `coverage: files 80/107`. MEASURED: this file's run read `expected 107 to be 106`.
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): `filesTotal` 107 -> 108, the NEW gate test_contact_requests_insert_intro_authz.sql. MEASURED: this file's run read `expected 108 to be 107`; `coverage: files 81/108`, `arms: 0/830/0` from `--parse-only`, and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (15 annotated arms); the FULL local run was not run on this host (disk).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `filesTotal` 108 -> 109, the NEW gate test_enqueue_dedup_record_retract.sql. MEASURED: this file's run read `expected 109 to be 108`; `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms) printed `coverage: files 82/109`.
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `filesTotal` 109 -> 110, the NEW gate test_mt5_server_clock_readings.sql. MEASURED: this file's run read `expected 110 to be 109`; `--parse-only` printed `coverage: files 83/110`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `filesTotal` 110 -> 111, the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `filesTotal` 111 -> 112, the NEW gate test_auth_user_has_password.sql. MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `filesTotal` 112 -> 113, the NEW gate test_swap_account_slot.sql. MEASURED: `--parse-only` printed `coverage: files 86/113`; this file's run read `expected 113 to be 112`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `filesTotal` 112 -> 119, the seven NEW phase gates. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): `filesTotal` 120 -> 121, the NEW gate test_commit_scenario_batch_venue_server_identity.sql. MEASURED: `--parse-only` printed `coverage: files 94/121`; this file's run read `expected 121 to be 120`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): `filesTotal` 121 -> 122, the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: `--parse-only` printed `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): `filesTotal` 123 -> 124, the NEW gate test_client_role_timeouts.sql. MEASURED: `--parse-only` printed `coverage: files 97/124`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `filesTotal` 124 -> 126, the two NEW DBACC-02 gates test_insert_api_key_rpc.sql and test_api_keys_user_id_immutable.sql. MEASURED: `--parse-only` printed `coverage: files 99/126`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `filesTotal` 126 -> 127, the NEW gate test_strategy_analytics_unit_segments.sql. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): `filesTotal` 126 -> 127, the NEW DBACC-01 gate test_strategy_analytics_anon_grants.sql. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02): `filesTotal` 128 -> 129, the NEW gate test_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 102/129`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): 129 -> 128 (plan 08 +1 test_deadleftovers_drop.sql, plan 09 -2 deleted gates). MEASURED off the failing assertion and `--parse-only` `coverage: files 101/128`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `filesTotal` 128 -> 129. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `arms: 0/1127/0`, and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`; the NEW test_log_audit_event_worker_only_deny.sql (9 arms, the surviving D1-D4, D6, D7, D5, R3, R4 of the retired marker gate) is +1 file and +9 arms.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `filesTotal` 129 -> 130, the NEW gate test_apply_test_ledger_class.sql. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 103/130`.
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): `filesTotal` 130 -> 131, the NEW gate test_prod_prober_dispatch.sql. MEASURED off the failing assertion (`expected 131 to be 130`) and the full lane run's `coverage: files 104/131`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): `filesTotal` 131 -> 132, the NEW gate test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 132 to be 131`) and `--parse-only`'s `coverage: files 105/132`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): `filesTotal` 132 -> 133, the NEW gate test_clear_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 106/133`.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): `filesTotal` 133 -> 134, the NEW gate test_anon_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 107/134`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): `filesTotal` 134 -> 135, the NEW gate test_read_strategy_dollar_figures.sql. MEASURED: `--parse-only` printed `coverage: files 108/135`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): `filesTotal` 135 -> 136, the NEW gate test_authenticated_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 109/136`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): `filesTotal` 136 -> 138, the NEW gates test_key_lifecycle_recompute.sql and test_key_lifecycle_tombstone.sql. MEASURED: `--parse-only` printed `coverage: files 111/138`; the failing assertion read `expected 138 to be 136`.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): 138 -> 139, the NEW test_direct_database_access.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 139 -> 140, the NEW test_profiles_and_strategy_references.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 140 -> 141, test_key_link_race.sql joined.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 142 -> 143, the new test_internal_columns_and_unused_rules.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 143 -> 144, the NEW test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 144 -> 145, the NEW test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 145 -> 146, the NEW test_deletion_request_insert.sql.
    expect(corpus.filesTotal).toBe(146);
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-03, the SECOND file move): MEASURED
    // `files 42/71`, the other 29 still printed by name (`unreachable:` 27 +
    // `lane-blocked:` 2). The one added is
    // test_retention_orphaned_running.sql, the 25-section gate whose Parts 2
    // and 3 read the deployed cron.job.command as their oracle. The 2026-09-05
    // plan-02 paragraph above stays as the dated record of the 41-file corpus.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-04, the THIRD file move): MEASURED
    // `files 43/71`, the other 28 still printed by name (`unreachable:` 27 +
    // `lane-blocked:` 1). The one added is
    // test_strategy_analytics_stuck_computing_reaper.sql, the 28-section gate
    // whose Parts 1b, 2 and 3 are withheld behind `RAISE NOTICE 'SKIP'` unless
    // pg_cron is present — so its apply list is sized to print ZERO gate-owned
    // skip lines, and that zero is what makes its twins falsifiable. The
    // plan-03 paragraph above stays as the dated record of the 42-file corpus.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-05, the FOURTH and LAST file move):
    // MEASURED `files 44/71`, and the other 27 are now ALL `unreachable:` —
    // `lane-blocked:` and `pending:` are both measured 0, so this is Phase
    // 164.4.1's END STATE for the annotated corpus. The one added is
    // test_reconcile_dropped_enqueue_sweep.sql, the 39-section gate whose Parts
    // 2-4 EXECUTE the deployed cron.job.command as their oracle; its apply list
    // is sized so the three `SKIP Part` notices never fire. The plan-04
    // paragraph above stays as the dated record of the 43-file corpus.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 05): MEASURED `files 46/73`, the
    // other 27 all still `unreachable:` and printed by name. The one added is
    // test_analytics_service_settings_and_vault_tick.sql, the 7-arm gate over
    // public.match_engine_cron_tick() and public.system_settings — the FIRST
    // gate in this corpus whose subject is a Vault read, which is why the
    // pg-lane gained scripts/pg-lane/fixtures/32-fixture-vault-stand-in.sql to
    // give it a provable RAISE path on a cluster with no supabase_vault. The
    // 164.2 paragraph above stays as the dated record of the 45-file corpus.
    // ⛔ CORRECTED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 48 ->
    // 49. ALREADY STALE AND ALREADY RED at HEAD — plan 03 Task 2 added the NEW
    // gate file supabase/tests/test_api_keys_sync_status_sign_in_failed.sql,
    // moved FILES_FLOOR 48 -> 49, and left this census, the denominator below,
    // the by-name list below that, the five-class partition further down and
    // the gate-family-meta registry all reading the pre-plan-03 corpus.
    // MEASURED over `scanCorpus` at this commit: `filesTotal 76`,
    // `filesAnnotated 49`.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 49 -> 50, with the
    // denominator and the by-name list below. The one added is
    // supabase/tests/test_cron_runs_rls.sql. MEASURED over `scanCorpus`:
    // `filesTotal 77`, `filesAnnotated 50`.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 50 -> 51, with the
    // denominator and the by-name list below. The one added is
    // supabase/tests/test_mark_rpc_bridge_advisory_lock.sql. MEASURED off the
    // full lane run: `coverage: files 51/78`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 50 -> 51, with
    // the denominator and the by-name list below. The one added is
    // supabase/tests/test_api_keys_account_identity.sql.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 51 -> 52, with the
    // denominator and the by-name list below, which carries BOTH new files.
    // MEASURED off the full lane run on the merged tree: `coverage: files 52/79`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52 -> 53, with the
    // denominator and the by-name list below. The one added is
    // supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql. MEASURED
    // off the full lane run: `coverage: files 53/80`.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53 -> 54, with the
    // denominator and the by-name list below (test_refresh_fanout_zero_snapshot_bootstrap.sql).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54 -> 55, with the denominator and the by-name list below (test_compute_job_fence_errcode.sql).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55 -> 56, with the denominator and the by-name list below (test_enqueue_race_loss_40001.sql).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56 -> 58, with the denominator and the by-name list below (test_sync_status_bridge_lock.sql, test_sync_status_bridge_residues.sql).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): 58 -> 59 (test_for_quants_leads_contact_dedupe.sql), with the denominator and the by-name list below.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 59 -> 60 (test_sync_status_analytics_scope.sql), with the denominator and the by-name list below.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60 -> 61 (test_truncate_revoke_anon_authenticated.sql), with the denominator above and the by-name list below.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61 -> 62 (test_btcusdview_native_balance.sql), with the denominator and the by-name list below. MEASURED off the full lane run: `coverage: files 62/89`.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 62 -> 64 (test_cron_sync_tick.sql, test_strategy_analytics_trade_fetch_provenance.sql), with the denominator and the by-name list below. MEASURED off the full lane run of the merged tree: `coverage: files 64/91`.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): 64 -> 66, the two new gate files. MEASURED: this file's run read `expected 66 to be 64`, and the full lane run printed `scope: FULL 66/66 annotated files`.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 66 -> 67 (test_strategy_analytics_computed_at_success_only.sql), with the denominator above and the by-name list below. MEASURED: the full lane run printed `scope: FULL 67/67 annotated files`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 66 -> 67, the history-reconstruct marker gate file, with the denominator above and the by-name list below.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): 67 -> 68. Each branch counted its own new gate as 66 -> 67; the union is 68, and the by-name list below already carries both files. MEASURED: this file's run read `expected 68 to be 67`, and the full lane run printed `scope: FULL 68/68 annotated files`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68 -> 69, the published-trade-venues gate file. MEASURED: the full lane run printed `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 66 -> 67 (test_ops_staleness_check.sql), with the denominator 93 -> 94 and the by-name list below. MEASURED off the full lane run: `coverage: files 67/94`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 69 -> 70, the ops_staleness_check gate file. MEASURED: this file's run read `expected 70 to be 69`, and the full lane run printed `coverage: files 70/97`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 68 -> 69, the owed-key fan-out gate file (test_refresh_fanout_owed_key_reconstruct.sql), with the denominator above and the by-name list below.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 70 -> 71, moving WITH `filesTotal`; the by-name list below holds the owed-key gate and both main gates.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71 -> 72, moving WITH `filesTotal`; the by-name list below gained test_strategies_anon_grants.sql. MEASURED: this file's run read `expected 72 to be 71`, and the full lane run printed `scope: FULL 72/72 annotated files`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 72 -> 73, moving WITH `filesTotal`; the by-name list below gained test_sync_status_computed_at_runner_only.sql. MEASURED: this file's run read `expected 73 to be 72`, and the full lane run printed `scope: FULL 73/73 annotated files`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72 -> 75, moving WITH `filesTotal`; the by-name list below gained the three FANINGRAPH gates. MEASURED: this file's run read `expected 75 to be 72`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72 -> 73, moving WITH `filesTotal`; the by-name list below gained test_okx_archive_rebuild.sql.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 76 -> 77, the okx archive rebuild gate joins main's 76 annotated files; MEASURED on the merged tree by this pin.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77 -> 78, moving WITH `filesTotal`; the by-name list below gained test_commit_scenario_batch_fingerprint_sameday_empty.sql. MEASURED: this file's run read `expected 78 to be 77`, and the full lane run printed `scope: FULL 78/78 annotated files`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78 -> 79, moving WITH `filesTotal`; the by-name list below gained test_replace_allocator_equity_snapshots_window.sql.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79 -> 80, moving WITH `filesTotal`; the by-name list below gained test_api_key_nav_marks.sql. MEASURED: the full lane run printed `coverage: files 80/107`.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80 -> 81, moving WITH `filesTotal`; the by-name list below gained test_allocator_trade_reads.sql. MEASURED: the full lane run printed `coverage: files 81/108`.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `filesAnnotated` 81 -> 82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `filesAnnotated` 82 -> 83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `filesAnnotated` 83 -> 79, the four retired gate files; the by-name list below lost their names.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `filesAnnotated` 79 -> 80, moving WITH `filesTotal`; the by-name list below gained test_compute_job_metadata_merge.sql.
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): `filesAnnotated` 80 -> 81, moving WITH `filesTotal`; the by-name list below gained test_contact_requests_insert_intro_authz.sql. Read off `coverage: files 81/108`, `arms: 0/830/0` from `--parse-only`, and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (15 annotated arms); the FULL local run was not run on this host (disk).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `filesAnnotated` 81 -> 82, moving WITH `filesTotal`; the by-name list below gained test_enqueue_dedup_record_retract.sql. Read off `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms).
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `filesAnnotated` 82 -> 83, moving WITH `filesTotal`; the by-name list gained test_mt5_server_clock_readings.sql; the NEW gate test_mt5_server_clock_readings.sql. MEASURED: `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `filesAnnotated` 83 -> 84, moving WITH `filesTotal`; the by-name list gained test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `filesAnnotated` 84 -> 85, moving WITH `filesTotal`; the by-name list gained test_auth_user_has_password.sql. MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `filesAnnotated` 85 -> 86, moving WITH `filesTotal`; the by-name list below gained test_swap_account_slot.sql. MEASURED: `--parse-only` printed `coverage: files 86/113`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `filesAnnotated` 85 -> 92, moving WITH `filesTotal`; the by-name list gained the seven phase gates. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): annotated files 93 -> 94, the NEW gate test_commit_scenario_batch_venue_server_identity.sql. MEASURED: this file's run read `expected 94 to be 93`; `--parse-only` printed `coverage: files 94/121`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): annotated files 94 -> 95, the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: `--parse-only` printed `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): annotated files 96 -> 97, the NEW gate test_client_role_timeouts.sql (6 twinned arms, migration 20261127120000). MEASURED: `--parse-only` printed `coverage: files 97/124`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): annotated files 97 -> 99, the two NEW DBACC-02 gates (8 and 6 twinned arms, migration 20261127120100). MEASURED: `--parse-only` printed `coverage: files 99/126`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `filesAnnotated` 99 -> 100, the NEW gate test_strategy_analytics_unit_segments.sql (9 twinned arms). MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): annotated files 99 -> 100, the NEW DBACC-01 gate (7 twinned arms, migration 20261127220000). MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02): `filesAnnotated` 101 -> 102, moving WITH `filesTotal`; the by-name list gained test_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 102/129`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): `filesAnnotated` 102 -> 101, moving WITH `filesTotal`; the by-name list below gained test_deadleftovers_drop.sql and lost test_allocator_trade_reads.sql and test_api_keys_history_reconstruct_marker.sql.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `filesAnnotated` 101 -> 102, moving WITH `filesTotal`; the by-name list below gained test_log_audit_event_worker_only_deny.sql. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `arms: 0/1127/0`, and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`; the NEW test_log_audit_event_worker_only_deny.sql (9 arms, the surviving D1-D4, D6, D7, D5, R3, R4 of the retired marker gate) is +1 file and +9 arms.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `filesAnnotated` 102 -> 103, moving WITH `filesTotal`; the by-name list below gained test_apply_test_ledger_class.sql. MEASURED: `--parse-only` printed `coverage: files 103/130`.
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): `filesAnnotated` 103 -> 104, moving WITH `filesTotal`; the by-name list below gained test_prod_prober_dispatch.sql. MEASURED: the full lane run printed `coverage: files 104/131`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): `filesAnnotated` 104 -> 105, moving WITH `filesTotal`; the by-name list below gained test_refresh_snapshot_capture_restore.sql. MEASURED: `--parse-only` printed `coverage: files 105/132`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): `filesAnnotated` 105 -> 106, moving WITH `filesTotal`; the by-name list below gained test_clear_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 106/133`.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): `filesAnnotated` 106 -> 107, moving WITH `filesTotal`; the by-name list below gained test_anon_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 107/134`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): `filesAnnotated` 107 -> 108, moving WITH `filesTotal`; the by-name list below gained test_read_strategy_dollar_figures.sql. MEASURED: `--parse-only` printed `coverage: files 108/135`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): `filesAnnotated` 108 -> 109, moving WITH `filesTotal`; the by-name list below gained test_authenticated_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 109/136`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): `filesAnnotated` 109 -> 111, moving WITH `filesTotal`; the by-name list below gained test_key_lifecycle_recompute.sql and test_key_lifecycle_tombstone.sql. MEASURED: `--parse-only` printed `coverage: files 111/138`; the failing assertion read `expected 111 to be 109`.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): 111 -> 112, moving with `filesTotal`.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 112 -> 113, moving with `filesTotal`.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 113 -> 114, test_key_link_race.sql joined.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 115 -> 116.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 116 -> 117, moving with `filesTotal`.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 117 -> 118, the NEW test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 118 -> 119, the NEW test_deletion_request_insert.sql.
    expect(corpus.filesAnnotated).toBe(119);
    expect(corpus.annotatedFiles).toEqual([
      "test_allocator_equity_derived_rls.sql",
      // ⭐ ADDED 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): the per-key unique-index gate (6 arms) for migration 20261011120000.
      "test_allocator_holdings_per_key_unique.sql",
      // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 02, pinned by plan 05): the
      // FORTY-SIXTH annotated file. Seven arms — the two RAISE paths of the
      // Vault/system_settings tick asked for BY NAME, the discriminator that
      // refuses a callable which raises unconditionally, and three RLS/grant
      // arms. Two of its twins are not the ones its plan specified: both were
      // measured unfalsifiable on a real lane and replaced (164.7-02-NEUTER.log).
      "test_analytics_service_settings_and_vault_tick.sql",
      // ⭐ ADDED 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): the anon dollar-column revoke gate (10 twinned arms) for migration 20261211120000.
      "test_anon_dollar_columns_revoke.sql",
      // ⭐ ADDED 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): the moved-flow price store gate (8 sections, 13 annotated arms) for migration 20261101120000.
      "test_api_key_flow_prices.sql",
      // ⭐ ADDED 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): the nav-marks gate (11 arms) for migration 20261029120000.
      "test_api_key_nav_marks.sql",
      // ⭐ ADDED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03) — the
      // FIFTY-FIRST annotated file: the duplicate marker, the departed-history
      // flag and its owner RPC, and the reconnect named refusal (24 arms).
      "test_api_keys_account_identity.sql",
      "test_api_keys_exchange_not_user_writable.sql",
      "test_api_keys_insert_not_client_writable.sql",
      // ⛔ ADDED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix) — the
      // FORTY-NINTH annotated file, and it was MISSING from this by-name list
      // since plan 03 Task 2 landed it. The list is a set-for-set check, so it
      // would have reddened the moment the `filesTotal` pin above was
      // corrected; both were stale together and are corrected together.
      // Three arms: the D-11 arm B CHECK widening (1), the stale re-type that
      // loses 'revoked' (2), and the prefix-family loss of 'complete' behind
      // 'complete_with_warnings' (3).
      "test_api_keys_sync_status_sign_in_failed.sql",
      // ⭐ ADDED 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): api_keys.user_id immutable for every role (6 twinned arms), migration 20261127120100.
      "test_api_keys_user_id_immutable.sql",
      "test_api_keys_venue_identity_uniq.sql",
      // ⭐ ADDED 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): the apply-test ledger-class CASE gate (5 twinned arms).
      "test_apply_test_ledger_class.sql",
      // ⭐ ADDED 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): the public.auth_user_has_password(uuid) gate (9 twinned arms) for migration 20261120120000.
      "test_auth_user_has_password.sql",
      // ⭐ ADDED 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): the authenticated dollar-column revoke gate (19 twinned arms) for migration 20261220150000.
      "test_authenticated_dollar_columns_revoke.sql",
      // ⭐ ADDED 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): the bridge-outcome derived-basis gate (11 sections, 19 annotated arms) for migration 20261102120000.
      "test_bridge_outcome_deltas_derived.sql",
      // ⭐ ADDED 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): the bridge-outcomes decision-delete cascade gate C (6 arms).
      "test_bridge_outcomes_decision_delete_cascade.sql",
      // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): the native-owner GRANT gate (5 arms) for migration 20261010120000.
      "test_btcusdview_native_balance.sql",
      "test_capital_ownership_allocation_guard.sql",
      "test_capital_ownership_column.sql",
      // ⭐ ADDED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05) — the FIFTY-THIRD
      // annotated file: a due failed_retry job beside a pending twin of the same
      // (kind, partition) never makes a claim entry point raise 23505 (15 arms).
      "test_claim_compute_jobs_failed_retry_pending_pair.sql",
      // ⭐ ADDED 2026-12-10 (Phase 273 SYNCFAULTS, plan 01): the fenced seed-hold clear RPC gate (14 twinned arms) for migration 20261210120000.
      "test_clear_compute_job_seed_hold.sql",
      // ⭐ ADDED 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): the client-role statement_timeout pin gate (6 twinned arms) for migration 20261127120000.
      "test_client_role_timeouts.sql",
      // ⭐ ADDED 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): the fingerprint same-day-empty gate (5 arms) for migration 20261027120000, the D-02 rule that a same-day empty poll is dropped from the fingerprint.
      "test_commit_scenario_batch_fingerprint_sameday_empty.sql",
      // ⭐ ADDED 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09, review WR-02): the fingerprint native-unpriced gate (2 arms) for migration 20261011120100.
      "test_commit_scenario_batch_fingerprint_unpriced.sql",
      // ⭐ ADDED 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): the server-aware identity gate (12 twinned arms) for migration 20261125151936.
      "test_commit_scenario_batch_venue_server_identity.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_compute_job_attempt_failures.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_compute_job_claim_renewal.sql",
      "test_compute_job_fence_errcode.sql",
      // ⭐ ADDED 2026-11-04 (Phase 191 REFUSALRACE, plan 03): the metadata-merge gate (10 sections, 10 twinned arms) for migration 20261106120000.
      "test_compute_job_metadata_merge.sql",
      // ⭐ ADDED 2026-11-28 (Phase 257 SEEDHOLD, plan 02): the fenced seed-hold merge RPC gate (9 twinned arms) for migration 20261128120000.
      "test_compute_job_seed_hold.sql",
      "test_compute_jobs_error_kind_copy_parity.sql",
      // ⭐ ADDED 2026-11-10 (Phase 204 INTROAUTH, plan 02): the intro-authorization gate (15 sections, 15 twinned arms) for migration 20261110150000.
      "test_contact_requests_insert_intro_authz.sql",
      "test_create_wizard_strategy_for_key.sql",
      // ⭐ ADDED 2026-09-24 (Phase 164.6 review fix round 1) — the FIFTIETH
      // annotated file: anon and a non-admin authenticated user read ZERO
      // cron_runs rows, beside a platform-admin anti-vacuity control.
      "test_cron_runs_rls.sql",
      // ⭐ ADDED 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): the cron_sync_tick gate (8 arms).
      "test_cron_sync_tick.sql",
      "test_csv_daily_returns_perkey_rls.sql",
      "test_csv_finalize_atomic_fold.sql",
      "test_csv_finalize_auth_guard.sql",
      "test_csv_finalize_double_submit.sql",
      // ⭐ ADDED 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 08): the dead-leftovers drop gate (11 arms: D1-D5, K1-K4, C1, C2).
      "test_deadleftovers_drop.sql",
      "test_deletion_request_insert.sql",
      "test_derive_allocator_keys_fanout.sql",
      // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): the client-role access gate (14 twinned arms).
      "test_direct_database_access.sql",
      "test_enqueue_compute_job_dedupe_non_terminal.sql",
      // ⭐ ADDED 2026-11-14 (Phase 211 SYNCJOBS, plan 06): the enqueue-dedup record-and-retract gate (15 sections, 15 twinned arms) for migration 20261114130000.
      "test_enqueue_dedup_record_retract.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_enqueue_poll_positions_cohort.sql",
      "test_enqueue_race_loss_40001.sql",
      // ⭐ ADDED 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): the fan-in failure-cascade gate A (8 arms) and the lock-order race gate B (3 arms, LANE-ONLY: dblink).
      "test_fan_in_failure_cascade.sql",
      "test_fan_in_lock_order_race.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_first_hop_enqueue_sweep.sql",
      // ⭐ ADDED 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03) — the FIFTY-NINTH annotated file: a contact message is never deduplicated, two request_call rows still collide (4 arms).
      "test_for_quants_leads_contact_dedupe.sql",
      "test_funding_fees_rls.sql",
      // ⭐ ADDED 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 01 released by plan 03): the published-trade-venues function gate (10 arms).
      "test_get_published_trade_venues.sql",
      "test_get_published_trust_signals.sql",
      "test_get_verified_cohort_rank_gate.sql",
      "test_guard_wizard_draft_updates_auth_uid.sql",
      // ⭐ ADDED 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): the audited api_keys writer insert_api_key (8 twinned arms), migration 20261127120100.
      "test_insert_api_key_rpc.sql",
      "test_internal_columns_and_unused_rules.sql",
      // ⭐ ADDED 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): the key-lifecycle recompute gate (38 twinned arms) and the tombstone delete gate (56 twinned arms) for migration 20261221120000. PR1 review fixes: 44 and 59, round 2: 45 and 63.
      "test_key_lifecycle_recompute.sql",
      "test_key_lifecycle_tombstone.sql",
      // ⭐ ADDED 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): the LANE-ONLY two-backend gate over a key removal racing a strategy link (8 arms).
      "test_key_link_race.sql",
      // ⭐ ADDED 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): what an owner may change on a published or pending strategy, and that an account needs approval before a strategy or a share (18 arms).
      "test_ledger_refresh_composite_arm.sql",
      "test_ledger_refresh_fanout.sql",
      "test_ledger_refresh_staleness.sql",
      // ⭐ ADDED 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): the nine surviving arms of the retired marker gate (D1-D4, D6, D7, D5, R3, R4) for migrations 20261014120100 and 20261103120000.
      "test_log_audit_event_worker_only_deny.sql",
      // ⭐ ADDED 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03) — the FIFTY-FIRST
      // annotated file: the LANE-ONLY two-backend gate proving a second
      // same-strategy terminal mark waits on the per-strategy bridge lock.
      "test_mark_rpc_bridge_advisory_lock.sql",
      "test_metrics_by_basis_write.sql",
      // ⭐ ADDED 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): the server-clock readings write-once and value-rule gate (24 twinned arms) for migration 20261117120000.
      "test_mt5_server_clock_readings.sql",
      // ⭐ ADDED 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): the MT5 terminal lease gate (8 twinned arms L1 to L8) for migration 20261126140000.
      "test_mt5_terminal_lease.sql",
      // ⭐ ADDED 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): the okx archive rebuild gate (15 arms).
      "test_okx_archive_rebuild.sql",
      // ⭐ ADDED 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): the ops_staleness_check gate (14 arms).
      "test_ops_staleness_check.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_orphan_reaped_attempt_record.sql",
      // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): the
      // FORTY-SEVENTH annotated file. Two arms (G1, S1) proving
      // public.prod_prober_cadence_check() posts on a stale prod_prober
      // contact and stays silent on a fresh one — see that file's own header.
      "test_prod_prober_cadence.sql",
      // ⭐ ADDED 2026-12-07 (Phase 280 PROBER, plan 03, census moved in plan 04): the public.prod_prober_dispatch gate (8 twinned arms D1 to D8) for migration 20261207120000.
      "test_prod_prober_dispatch.sql",
      // ⭐ ADDED 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): the profiles.email sync gate (10 twinned arms) for migration 20261119120000.
      // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): who reads a profile, and which strategies a caller can reference (14 twinned arms).
      "test_profiles_and_strategy_references.sql",
      "test_profiles_email_sync.sql",
      "test_profiles_privileged_columns_locked.sql",
      // ⭐ ADDED 2026-12-20 (Phase 297 DOLLARREAD, plan 04): the gated dollar-figures read gate (24 twinned arms) for migration 20261220120000.
      "test_read_strategy_dollar_figures.sql",
      "test_reconcile_dropped_enqueue_sweep.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_reconcile_readmit_exhaustions.sql",
      // ⭐ ADDED 2026-12-10 (Phase 269 RECOMPUTE, plans 01 and 06): the DEBT-10 refresh snapshot gate (11 twinned arms) for migration 20261209150000.
      "test_refresh_snapshot_capture_restore.sql",
      // ⭐ ADDED 2026-11-24 (Phase 227 JOBLEDGER, plan 10): one of the seven phase gates (migrations 20261124120000 to 20261124120600).
      "test_reset_stalled_bridge_provenance.sql",
      // ⭐ REMOVED 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): test_allocator_equity_pre_terminus_flag.sql, test_refresh_fanout_owed_key_reconstruct.sql, test_refresh_fanout_zero_snapshot_bootstrap.sql and test_replace_allocator_equity_snapshots_window.sql were retired with the legacy equity table and its functions.
      "test_resync_retry_single_job.sql",
      "test_retention_orphaned_running.sql",
      // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): the erasure's personal-text gate (32 twinned arms).
      "test_sanitize_user_personal_text.sql",
      "test_scenario_downgrade_sweep.sql",
      "test_scenario_shares_rls.sql",
      "test_scenarios_rls.sql",
      "test_set_compute_job_progress.sql",
      // ⭐ ADDED 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): the anon grants gate (7 arms, every twin a `sql` step) for migration 20261022120000.
      "test_strategies_anon_grants.sql",
      "test_strategies_private_owner_isolation.sql",
      // ⭐ ADDED 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): anon cannot read strategy_analytics.metrics_json_by_basis and holds no write privilege on strategy_analytics (7 twinned arms, every twin a `sql` step), migration 20261127220000.
      "test_strategy_analytics_anon_grants.sql",
      // ⭐ ADDED 2026-10-07 (Phase 166.3.1 NAVBREACH, plan 02) — an annotated file (the 67th on the tree merged with origin/main; it was the 60th on the branch alone): computed_at moves only on a successful write; a failure and a job start both hold it (5 arms).
      "test_strategy_analytics_computed_at_success_only.sql",
      "test_strategy_analytics_series_completeness.sql",
      "test_strategy_analytics_stuck_computing_reaper.sql",
      // ⭐ ADDED 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): the trade-fetch and provenance column gate (7 arms).
      "test_strategy_analytics_trade_fetch_provenance.sql",
      // ⭐ ADDED 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): the unit_segments column gate (9 twinned arms) for migration 20261127200000.
      "test_strategy_analytics_unit_segments.sql",
      // ⭐ ADDED 2026-11-26 (Phase 253 BINANCECURSOR, plan 03): the per-strategy fills re-read bound gate (24 twinned arms) for migration 20261126150000 (stamp moved from 20261126140000 at the merge with Phase 230).
      "test_strategy_fills_reread_bound.sql",
      "test_strategy_keys_publish_integrity.sql",
      "test_strategy_keys_rls.sql",
      "test_strategy_owner_limits.sql",
      "test_strategy_shares_rls.sql",
      // ⚠️ CURRENCY 2026-09-19 (phase 164.5.1.4 SYNCCURSOR, review WR-05): the
      // FORTY-EIGHTH annotated file, and — like the 164.2 and 164.1.1 entries
      // below/above — one this phase ADDS rather than backfills, so the
      // denominator moves with it (74 -> 75). Nine sections, nine twins, all
      // nine biting on the gate's own calibration run (`9/9 RED (identity ok)`,
      // `biting: 9`, `lane-invocations: 9`, restore leg exit 0). Seven of the
      // twins are `edit` steps and two are `sql`, which is why `armsSeen` and
      // `stepsSeen` above moved by nine and seven and not by the same amount.
      "test_strategy_sync_cursors_rls.sql",
      "test_strategy_verifications_wizard_session_tenant_scope.sql",
      // ⭐ ADDED 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): the swap_account_slot gate (13 arms) for migration 20261123180100.
      "test_swap_account_slot.sql",
      // ⚠️ CURRENCY 2026-09-06 (phase 164.2 plan 07): the FORTY-FIFTH annotated
      // file, and the first one this family ADDS rather than backfills — the
      // gate that PERFORMS a compute_jobs transition and reads the curated
      // computation_error sentence back (criterion 1). Eight sections, eight
      // twins, all eight biting on the first proof run.
      "test_sync_status_analytics_scope.sql",
      "test_sync_status_bridge_lock.sql",
      "test_sync_status_bridge_residues.sql",
      // ⭐ ADDED 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): the runner-only date gate (10 arms, N1 to N10) for migration 20261023120000.
      "test_sync_status_computed_at_runner_only.sql",
      "test_sync_status_curated_sentence_survives.sql",
      "test_sync_status_marked_refresh_protected.sql",
      "test_trades_erased_owner.sql",
      "test_truncate_revoke_anon_authenticated.sql",
      "test_user_notes_dashboard_scope.sql",
      "test_weight_snapshot_seed_secdef.sql",
      "test_wizard_composite_fence.sql",
      "test_wizard_composite_members.sql",
      "test_wizard_session_idempotency.sql",
    ]);
  });

  // ── 164.4-02: the DURABLE half-annotation control ──────────────────────────
  // ⛔ NOT A COUNT. `annotated >= sections` is satisfied by a file carrying two
  // twins on half its sections, which is EXACTLY the half-annotated file this
  // pin exists to refuse — and, measured, exactly the shape the reference file
  // was in until this plan: 30 twins over 20 of its 35 sections, `annotated 30
  // >= sections 35` false but `annotated 45 >= sections 35` true either way you
  // spell it. So the assertion is SET INCLUSION: the sections its twins name
  // must CONTAIN every section its own `TEST FAILED (…)` identities name.
  //
  // ⚠️ It is the durable half of criterion 1. Each batch plan's own
  // section-coverage one-liner runs only while that plan is executing; this
  // runs on every push, so a file that later grows a 39th section and does not
  // grow a twin for it fails the build.
  //
  // Both helpers are IMPORTED from run.mjs rather than re-implemented — a
  // second copy of the suffix rule is a second thing to drift, and the rule is
  // already pinned against its own table in mutation-runner-floors.test.ts.
  it("164.4-02: every SECTION an annotated file raises for also carries a twin — set inclusion, not a count", () => {
    const corpus = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    // Non-vacuity: an empty annotated list would make the loop below assert
    // nothing at all, which is the failure mode this whole family refuses.
    expect(corpus.annotatedFiles.length).toBeGreaterThan(0);

    const missingByFile: Record<string, string[]> = {};
    let sectionsChecked = 0;

    for (const name of corpus.annotatedFiles) {
      const abs = join(REPO_ROOT, "supabase", "tests", name);
      const text = readFileSync(abs, "utf8");
      const parsed = parseAnnotations(text, { file: name });
      expect(parsed.errors, `${name}: the corpus file must parse cleanly`).toEqual([]);

      const have = new Set(parsed.structured.map((a) => sectionOfIdentity(a.arm)));
      const need = new Set(gateAttributionRecords(text).map((r) => sectionOfIdentity(r.arm)));
      sectionsChecked += need.size;

      const missing = [...need].filter((s) => !have.has(s)).sort();
      if (missing.length > 0) missingByFile[name] = missing;
    }

    // Calibration: the walk must actually have walked sections, or an empty
    // `missingByFile` proves nothing.
    expect(sectionsChecked).toBeGreaterThan(0);
    expect(
      missingByFile,
      `SECTION coverage gap. Each listed file raises TEST FAILED (…) for a section that carries NO RED-UNDER-M twin, so that section's assertions are never proven able to fail: ${JSON.stringify(missingByFile)}`,
    ).toEqual({});
  });

  // ── 164.4-01: the EXCLUDED set, pinned by name ─────────────────────────────
  // The founder's 2026-09-02 scope amendment makes 27 gate files out of scope
  // because they raise outside the runner's identity idiom, and makes NAMING
  // them a merge condition. A derivation that silently returned `[]` would make
  // the runner print `unreachable: 0 file(s)` — indistinguishable, to every
  // reader, from a corpus with nothing to exclude. That absent-vs-correct
  // ambiguity is exactly what the amendment forbids, so the list is pinned
  // EXACTLY rather than by count.
  //
  // MEASURED 2026-09-02 by `classifyGateIdiom` over `supabase/tests/` and
  // cross-checked against RESEARCH § Option (a)'s independently-built table
  // (27 files, 321 raises, 139 distinct prefixes): the two agree file for file.
  const UNREACHABLE_27 = [
    "test_anon_execute_current_user_has_app_role.sql",
    "test_api_key_delete_atomicity.sql",
    "test_claim_compute_jobs_dedupe_partition.sql",
    "test_claim_kind_filter.sql",
    "test_cleanup_orphaned_api_keys_sweep.sql",
    "test_cleanup_wizard_drafts_race.sql",
    "test_commit_scenario_batch_auth_input.sql",
    "test_commit_scenario_batch_fingerprint_precondition.sql",
    "test_commit_scenario_batch_p1956_range.sql",
    "test_commit_scenario_batch_p1957_divested.sql",
    "test_compute_analytics_kind_retired.sql",
    "test_compute_jobs_rpc_error_clear_and_fanin.sql",
    "test_cutover_strategy_metrics_keys_atomic.sql",
    "test_data_deletion_requests_fk_set_null.sql",
    "test_enqueue_internal_destrict.sql",
    "test_get_latest_portfolio_analytics_for_user.sql",
    "test_handle_new_user_role_allowlist.sql",
    "test_log_audit_event_service_ceiling.sql",
    "test_mt5_exchange_boundary.sql",
    "test_portfolio_recompute_inflight_unique.sql",
    "test_retention_crons_safe.sql",
    "test_sanitize_user_hardening.sql",
    "test_sfox_exchange_boundary.sql",
    "test_staff_role_both_backfill.sql",
    "test_sync_status_preserves_warnings.sql",
    "test_sync_status_supersede_failed_per_kind.sql",
    "test_upsert_strategy_analytics_series_batch_privilege.sql",
  ];

  it("scanCorpus names the 27 non-idiom files EXACTLY — an empty list would read as full coverage", () => {
    const corpus = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    expect(corpus.unreachableFiles).toEqual(UNREACHABLE_27);
  });

  // ── 164.4-03: the DEFERRED four, pinned as a SET ────────────────────────
  // MEASURED 2026-09-03 over `supabase/tests/` (71 files): 6 files mention
  // `pg_cron` in raw bytes; 5 probe `pg_extension` for it in executable code;
  // 4 of those 5 are idiom files and are deferred together, because CONTEXT's
  // batch rule is "each plan lands its files FULLY proven — no file left
  // half-annotated". The fifth, `test_retention_crons_safe.sql`, raises outside
  // the identity idiom and stays `unreachable`; the sixth,
  // `test_wizard_composite_fence.sql:698`, mentions pg_cron only in a `--`
  // comment and stays `pending`.
  //
  // MECHANISM PER FILE, re-measured at HEAD, because "they all RAISE" was the
  // pre-amendment record and it is false:
  //   reconcile_dropped_enqueue_sweep.sql:268 and retention_orphaned_running
  //     .sql:212 — RAISE EXCEPTION on the ABSENT extension, so their pg-lane
  //     baseline can never be GREEN and `runCorpus` judges no arm in them;
  //   strategy_analytics_stuck_computing_reaper.sql:282/326/483 and
  //     derive_allocator_keys_fanout.sql:159/169 — baseline GREEN, but whole
  //     Parts are withheld behind a pg_cron-conditional `RAISE NOTICE`, so
  //     those arms are un-falsifiable on the lane.
  //
  // ⚠️ An EXACT SET, in the runner's own printed order (sorted, single-spaced),
  // because that is what ci.yml cross-checks the claimed count against.
  // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02). The set is now THREE. The
  // 2026-09-03 four-name list is kept here as lineage:
  //   test_derive_allocator_keys_fanout.sql, test_reconcile_dropped_enqueue_
  //   sweep.sql, test_retention_orphaned_running.sql,
  //   test_strategy_analytics_stuck_computing_reaper.sql
  // ⛔ derive_allocator_keys_fanout LEFT this set because it is now ANNOTATED —
  // its pg_cron-conditional Part runs on a lane that preloads the extension
  // (Phase 164.4.1 plan 01) and its assertion 6 is falsified rather than
  // withheld. The CLASSIFIER did not change: `gateNeedsPgCron` still returns
  // true for that text, and `classifyGateIdiom`'s order (inert → unreachable →
  // lane-blocked | pending) is unchanged; what moved is that the file now
  // carries RED-UNDER markers, so it is `annotated` before either branch is
  // reached. A future edit that empties this set by teaching the classifier to
  // ignore pg_cron would be the opposite move and must fail here.
  // ⛔ CURRENCY 2026-09-05 (plan 164.4.1-03): test_retention_orphaned_running.sql
  // LEFT this set, by ANNOTATION and not by any change to the classifier. Its
  // `1/JOB-05` arm still RAISEs on an absent pg_cron and `gateNeedsPgCron`
  // still returns true for that text; what moved is that the file now carries
  // line-start RED-UNDER markers, so `classifyGateIdiom` reaches `annotated`
  // before either of the two later branches. The prior list is kept here as
  // lineage: LANE_BLOCKED_2 was
  //   test_reconcile_dropped_enqueue_sweep.sql,
  //   test_retention_orphaned_running.sql,
  //   test_strategy_analytics_stuck_computing_reaper.sql.
  // A future edit that empties this set by teaching the classifier to ignore
  // pg_cron would be the opposite move and must fail here.
  // ⛔ CURRENCY 2026-09-05 (plan 164.4.1-04):
  // test_strategy_analytics_stuck_computing_reaper.sql LEFT this set the same
  // way the retention gate did — by ANNOTATION, not by any change to the
  // classifier. Its Part 1b still branches on `pg_extension` and
  // `gateNeedsPgCron` still returns true for that text; what moved is that the
  // file now carries line-start RED-UNDER markers, so `classifyGateIdiom`
  // reaches `annotated` first. The prior list is kept here as lineage:
  // LANE_BLOCKED_2 was
  //   test_reconcile_dropped_enqueue_sweep.sql,
  //   test_strategy_analytics_stuck_computing_reaper.sql.
  // ⛔ ONE name is left, and it is the LAST one: plan 05 of this phase takes it,
  // and only then does `lane-blocked-stale` stop firing. Emptying this set by
  // any route OTHER than annotating that file — teaching the classifier to
  // ignore pg_cron, or deleting the pin — is the opposite move and must fail
  // here.
  //
  // ⛔ CURRENCY 2026-09-05 (plan 164.4.1-05): the set is now MEASURED EMPTY, and
  // `LANE_BLOCKED_1` is RETIRED. The FULL four-name lineage, retired one file at
  // a time and every time BY ANNOTATION — never by a classifier change:
  //   LANE_BLOCKED_4 (164.4 end state, deferred 2026-09-03):
  //     test_derive_allocator_keys_fanout.sql            -> annotated, plan 02
  //     test_reconcile_dropped_enqueue_sweep.sql         -> annotated, plan 05
  //     test_retention_orphaned_running.sql              -> annotated, plan 03
  //     test_strategy_analytics_stuck_computing_reaper.sql -> annotated, plan 04
  // `gateNeedsPgCron` (parse.mjs:1043) still returns true for all four texts and
  // `classifyGateIdiom`'s order (inert → unreachable → lane-blocked | pending)
  // is byte-identical to what it was on 2026-09-03; what moved is that each file
  // now carries line-start RED-UNDER markers, so `classifyGateIdiom` reaches
  // `annotated` before either later branch. That is the whole retirement of
  // [REDUNDER-PGCRON] (D-01).
  //
  // ⛔ THE EMPTY SET IS ASSERTED ONLY BESIDE AN AIM (D-04), for the reason the
  // `pending` pin below spells out at length: `toEqual([])` on a class that
  // stopped being computed passes identically to `toEqual([])` on a class that
  // is genuinely empty — measured once already in this file at :1445/:1504. The
  // AIM here is the SELF-TEST fixture PAIR, whose two files differ only in
  // whether the pg_cron probe is executable or commented out, so it also pins
  // the classifier's discrimination and not merely its existence.

  it("scanCorpus names ZERO lane-blocked files — MEASURED empty, beside proof the class is still computed", () => {
    // (a) THE AIM, FIRST. The selftest fixture pair must still classify
    // `lane-blocked` for exactly the file whose pg_cron probe is EXECUTABLE, and
    // NOT for its comment-only sibling. A classifier that stopped producing
    // `lane-blocked` at all, or that stopped discriminating comment from code,
    // fails HERE — before the live corpus is asserted to be empty of the class.
    const fixtureDir = join(
      REPO_ROOT,
      "scripts",
      "mutation-runner",
      "fixtures",
      "selftest",
      "lane-blocked",
    );
    const probe = scanCorpus(fixtureDir);
    expect(probe.laneBlockedFiles).toEqual(["lane-blocked-gate.sql"]);
    expect(probe.pendingFiles).toEqual(["lane-blocked-comment-only-gate.sql"]);

    // (b) AND ONLY THEN the live corpus. MEASURED 2026-09-05 (plan 164.4.1-05),
    // `node scripts/mutation-runner/run.mjs` exiting 0 and printing
    // `lane-blocked: 0 file(s) …` beside `lane-probe: pg_cron AVAILABLE`.
    const corpus = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    expect(corpus.laneBlockedFiles).toEqual([]);
    // Non-vacuity in the other direction, kept from the four-name pin: none of
    // the four retired names may have fallen into `pending` instead of
    // `annotated` — an empty `lane-blocked` bought by a reclassification rather
    // than by annotation would satisfy the line above and fail here.
    for (const f of [
      "test_derive_allocator_keys_fanout.sql",
      "test_reconcile_dropped_enqueue_sweep.sql",
      "test_retention_orphaned_running.sql",
      "test_strategy_analytics_stuck_computing_reaper.sql",
    ]) {
      expect(corpus.annotatedFiles).toContain(f);
      expect(corpus.pendingFiles).not.toContain(f);
    }
    // And the negative controls stay where they were.
    expect(corpus.unreachableFiles).toContain("test_retention_crons_safe.sql");
    // ⭐ test_wizard_composite_fence.sql mentions pg_cron at :698 in a COMMENT
    // only, so it must never join the four above. Plan 164.4-09 ANNOTATED it,
    // which moved it from `pending` to `annotated` — the control follows it
    // rather than being dropped, because what it pins is the CLASSIFIER (a
    // comment-only mention is not a lane block), not the file's coverage state.
    expect(corpus.annotatedFiles).toContain("test_wizard_composite_fence.sql");
    expect(corpus.laneBlockedFiles).not.toContain("test_wizard_composite_fence.sql");
    // ⚠️ THE BLIND TRIPWIRE, FLIPPED ON PURPOSE 2026-09-05 by plan 164.4.1-02.
    // It used to read `expect(corpus.pendingFiles).toContain(
    // "test_compute_jobs_error_kind_copy_parity.sql")`, and its own comment
    // named the two exits that would flip it: "the day the classifier learns to
    // read apply lists, or the day the lane can host pg_cron". The SECOND one
    // happened (Phase 164.4.1 plan 01), and this plan annotated the file, so it
    // is now `annotated` and NOT `pending`.
    // ⛔ The FIRST exit is still open and this assertion does not close it.
    // `gateNeedsPgCron` (parse.mjs:1043) still reads only a gate's executable
    // text and is still blind to its RED-UNDER-SETUP apply list — which is why
    // this file printed under `pending:` rather than `lane-blocked:` in the
    // first place, even though its apply list needed a migration that hard-
    // RAISEs without pg_cron. The defect stops MATTERING once nothing is
    // lane-blocked; it does not stop being wrong. It is closed DELIBERATELY in
    // plan 164.4.1-06 — TODOS [REDUNDER-LANEBLOCKED-BLIND].
    // ⭐ CLOSED 2026-09-05 (plan 164.4.1-06, D-07), and the closure's OTHER half
    // is the `D-07 boundary` arm above in this same file. Read together: this
    // assertion says the practical exposure is gone (the substrate changed, the
    // file is annotated), that one says the classifier's text-only scope is a
    // DOCUMENTED limit with a hand-built calibration, and `parse.mjs` records
    // why the proposed "read the apply list" widening was retired rather than
    // shipped — it would classify UNANNOTATED files by a line only ANNOTATED
    // files carry, i.e. dead code behind a passing test.
    expect(corpus.annotatedFiles).toContain("test_compute_jobs_error_kind_copy_parity.sql");
    expect(corpus.pendingFiles).not.toContain("test_compute_jobs_error_kind_copy_parity.sql");
  });

  // ── 164.4.1-02, D-04: the `pending:` SET pin MOVES, deliberately, as its own
  // assertion, with an AIM beside it. The `it` title below carries the marker
  // this plan's verify greps for; it is deliberately spelled ONCE in the file,
  // so a duplicate here would make that grep unable to tell one AIM from two.
  //
  // ⛔ WHAT THIS REPLACES AND WHY THE AIM IS NOT OPTIONAL. Until 2026-09-05
  // this was `expect(corpus.pendingFiles).toEqual(
  // ["test_compute_jobs_error_kind_copy_parity.sql"])` — a ONE-NAME SET that
  // existed so an attestation of completeness could not ship ahead of Phase
  // 164.4.1. That phase is entitled to move it, and CONTEXT decision 4 says
  // how: deliberately, measured, never loosened to "any set" and never deleted.
  // The measured value is now the EMPTY set.
  //
  // ⛔ An empty-set assertion standing alone is the EXACT vacuity this file has
  // already measured once: `expect(corpus.inertFiles).toEqual([])` (:1445 and
  // the assertion at :1504) passed identically whether the `inert` branch
  // worked or was dead code, because the live corpus yields an empty list
  // either way. So the empty set is asserted here ONLY beside an AIM: a copy of
  // a currently-annotated gate, with every line-start RED-UNDER stripped, is
  // dropped into a temp scope dir and MUST come back classified `pending`. That
  // proves the class is still COMPUTED before the live corpus is asserted to be
  // empty of it. A classifier that stopped producing `pending` at all fails the
  // AIM, not the empty set.
  it("pending AIM (D-04): the pending class is still COMPUTED, and the live corpus is measured EMPTY of it", () => {
    const scope = join(REPO_ROOT, "supabase", "tests");

    // (a) THE AIM. A stripped copy of a real annotated gate is idiom-shaped and
    // unannotated, so it must classify `pending`. The source is the reference
    // file, chosen because it is the smallest annotated gate that still raises
    // through the identity idiom.
    const donor = "test_metrics_by_basis_write.sql";
    const stripped = readFileSync(join(scope, donor), "utf8")
      .split("\n")
      .filter((l) => !/^[ \t]*--[ \t]*RED-UNDER/.test(l))
      .join("\n");
    // Non-vacuity of the fixture itself, in both directions: the stripping
    // actually removed markers, and what is left still carries the identity
    // carrier the classifier keys on.
    expect(stripped).not.toContain("RED-UNDER");
    expect(stripped).toContain(IDENTITY_CARRIER);

    const tmp = mkdtempSync(join(tmpdir(), "pending-aim-"));
    try {
      writeFileSync(join(tmp, "test_stripped_donor_probe.sql"), stripped, "utf8");
      const probe = scanCorpus(tmp);
      expect(probe.pendingFiles).toContain("test_stripped_donor_probe.sql");
      expect(probe.annotatedFiles).not.toContain("test_stripped_donor_probe.sql");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // (b) AND ONLY THEN the live corpus. MEASURED 2026-09-05 (plan 164.4.1-02),
    // `node scripts/mutation-runner/run.mjs` printing
    // `  pending: 0 idiom file(s) without RED-UNDER — `: the one name this pin
    // used to carry is annotated, which is the retirement of [REDUNDER-PGCRON]
    // the founder chose over widening it. A file that quietly BECOMES pending —
    // a new idiom gate landing without annotations — fails here by name.
    const corpus = scanCorpus(scope);
    expect(corpus.pendingFiles).toEqual([]);
  });

  it("the FIVE classes sum to filesTotal — annotated + pending + unreachable + inert + lane-blocked", () => {
    // The partition invariant as an arithmetic statement over the SCALARS the
    // runner prints, beside the set-for-set derivation below. A class that
    // stops being computed, or a file filed into two, fails here by count.
    const corpus = scanCorpus(join(REPO_ROOT, "supabase", "tests"));
    const sum =
      corpus.annotatedFiles.length +
      corpus.pendingFiles.length +
      corpus.unreachableFiles.length +
      corpus.inertFiles.length +
      corpus.laneBlockedFiles.length;
    expect(sum).toBe(corpus.filesTotal);
    // MEASURED 2026-09-03 at this commit: 1 + 39 + 27 + 0 + 4 = 71. Stated so a
    // reader can see WHICH way a future drift went, not only that it drifted.
    // ⚠️ CURRENCY 2026-09-04 (plan 164.4-10): 32 + 8 + 27 + 0 + 4 = 71. The
    // 2026-09-03 figures above STAY as lineage — they record a run that
    // happened, and rewriting a dated measurement is the worse defect.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02), read off `--parse-only`:
    // annotated 41 + pending 0 + unreachable 27 + inert 0 + lane-blocked 3 = 71.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-03), read off `--parse-only`:
    // annotated 42 + pending 0 + unreachable 27 + inert 0 + lane-blocked 2 = 71.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-04), read off `--parse-only`:
    // annotated 43 + pending 0 + unreachable 27 + inert 0 + lane-blocked 1 = 71.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-05), read off `--parse-only`:
    // annotated 44 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 71.
    // ⚠️ CURRENCY 2026-09-06 (phase 164.2 plan 07), read off `--parse-only`:
    // annotated 45 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 72.
    // The DENOMINATOR moved for the first time since these pins were written —
    // this plan ADDS a gate file rather than backfilling one, so both halves of
    // the ratio change together and neither may be bumped alone.
    // That is PHASE 164.4.1's END STATE: two of the five classes are measured
    // empty and this arithmetic is what says so in a form a future drift breaks.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 05), read off `--parse-only`:
    // annotated 46 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 73.
    // Both halves moved together again, and for the same reason as 164.2 plan
    // 07: one ADDED gate file, not a backfill. Neither half may be bumped alone.
    // ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01), read off
    // `--parse-only`: annotated 47 + pending 0 + unreachable 27 + inert 0 +
    // lane-blocked 0 = 74. One ADDED gate file
    // (supabase/tests/test_prod_prober_cadence.sql), not a backfill — both
    // halves move together again.
    // ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05), read off
    // `--parse-only`: annotated 48 + pending 0 + unreachable 27 + inert 0 +
    // lane-blocked 0 = 75. One ADDED gate file
    // (supabase/tests/test_strategy_sync_cursors_rls.sql), not a backfill — both
    // halves move together again, and neither may be bumped alone.
    // ⛔ CORRECTED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 75 ->
    // 76 and 48 -> 49, ALREADY STALE AND ALREADY RED at HEAD. One ADDED gate
    // file (supabase/tests/test_api_keys_sync_status_sign_in_failed.sql), not
    // a backfill — both halves move together again, and neither may be bumped
    // alone. MEASURED off the full lane run: annotated 49 + pending 0 +
    // unreachable 27 + inert 0 + lane-blocked 0 = 76.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 76 -> 77 and
    // 49 -> 50. One ADDED gate file (supabase/tests/test_cron_runs_rls.sql),
    // both halves together. MEASURED off the full lane run: annotated 50 +
    // pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 77.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 77 -> 78 and
    // 50 -> 51. One ADDED gate file (supabase/tests/test_mark_rpc_bridge_advisory_lock.sql),
    // both halves together. MEASURED off the full lane run: annotated 51 +
    // pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 78.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 77 -> 78 and
    // 50 -> 51. One ADDED gate file
    // (supabase/tests/test_api_keys_account_identity.sql), both halves
    // together. MEASURED off the full lane run: annotated 51 + pending 0 +
    // unreachable 27 + inert 0 + lane-blocked 0 = 78.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 78 -> 79 and 51 -> 52.
    // BOTH added gate files. MEASURED off the full lane run on the merged tree:
    // annotated 52 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 79.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 79 -> 80. The one
    // added is supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql, a
    // NEW file (the gate for migration 20260927120000, fifteen arms), and the five
    // classes still sum to it: annotated 53 + pending 0 + unreachable 27 + inert 0 +
    // lane-blocked 0 = 80. MEASURED: this file's own run read `expected 80 to be 79`.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 80 -> 81, the plan 12 gate file.
    // MEASURED off the full lane run: annotated 54 + pending 0 + unreachable 27 + inert 0 +
    // lane-blocked 0 = 81.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 81 -> 82, the fence-errcode gate file. MEASURED off the full lane run: annotated 55 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 82.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 82 -> 83, the enqueue race-loss gate file. MEASURED: this file's run read `expected 83 to be 82`, and the full lane run printed `coverage: files 56/83` (annotated 56 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 83).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 83 -> 85, the two bridge gate files. MEASURED: this file's run read `expected 85 to be 83`, and the full lane run printed `coverage: files 58/85` (annotated 58 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 85).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): 85 -> 86, the contact-dedupe gate file.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 86 -> 87, the side-kind scope gate file. MEASURED: this file's run read `expected 87 to be 86`, and the full lane run printed `coverage: files 60/87`.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 87 -> 88, the truncate-revoke gate file. MEASURED off the full lane run: annotated 61 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 88.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 88 -> 89, the native-balance GRANT gate file. MEASURED off the full lane run: annotated 62 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 89.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): 91 -> 93, the per-key unique-index gate file and the fingerprint native-unpriced gate file. MEASURED: the full lane run printed `coverage: files 66/93`.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 93 -> 94, the computed_at success-only gate file. MEASURED off the full lane run: annotated 67 + pending 0 + unreachable 27 + inert 0 + lane-blocked 0 = 94.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 93 -> 94, the history-reconstruct marker gate file. MEASURED: the full lane run printed `coverage: files 67/94`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): 94 -> 95, the union of the two branches' new gate files (RECONMARKER's reconstruct-marker gate and NAVBREACH's computed_at success-only gate, each counted alone as 94). MEASURED: this file's run read `expected 95 to be 94`, and the full lane run printed `coverage: files 68/95`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 95 -> 96, the published-trade-venues gate file. MEASURED: the full lane run printed `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 96 -> 97, the ops_staleness_check gate file. MEASURED: this file's run read `expected 97 to be 96`, and the full lane run on the committed merged tree printed `coverage: files 70/97`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 95 -> 96, the owed-key fan-out gate file. MEASURED: this file's run read `expected 96 to be 95`, and the full lane run printed `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 97 -> 98, the owed-key fan-out gate on top of main's 97. MEASURED: this file's run read `expected 98 to be 97`, and the full lane run printed `coverage: files 71/98`.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 98 -> 99, the anon grants gate file. MEASURED: this file's run read `expected 99 to be 98`, and the full lane run printed `coverage: files 72/99`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 99 -> 100, the runner-only date gate file. MEASURED: this file's run read `expected 100 to be 99`, and the full lane run printed `coverage: files 73/100`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 99 -> 102, the three FANINGRAPH gate files. MEASURED: this file's run read `expected 102 to be 99`, and the full lane run printed `coverage: files 75/102`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 99 -> 100, the okx archive rebuild gate file (test_okx_archive_rebuild.sql). MEASURED: this file's run read `expected 100 to be 99`, and the full lane run printed `coverage: files 73/100`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 103 -> 104, MEASURED: this pin read `expected 104 to be 103` on the merged tree.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 104 -> 105, the sameday_empty gate file (test_commit_scenario_batch_fingerprint_sameday_empty.sql). MEASURED: this file's run read `expected 105 to be 104`, and the full lane run printed `coverage: files 78/105`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 105 -> 106, the window-replace gate file (test_replace_allocator_equity_snapshots_window.sql). MEASURED: this file's run read `expected 106 to be 105`, and the full lane run printed `coverage: files 79/106`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 106 -> 107, the NEW gate file test_api_key_nav_marks.sql. MEASURED: this file's run read `expected 107 to be 106`, and the full lane run printed `coverage: files 80/107`.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 107 -> 108, the NEW gate file test_allocator_trade_reads.sql. MEASURED: this file's run read `expected 108 to be 107`, and the full lane run printed `coverage: files 81/108`.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `filesTotal` 108 -> 109; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `filesTotal` 109 -> 110; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): `filesTotal` 110 -> 106, the four retired gate files; copied from ONE full lane run (`coverage: files 79/106`, `arms: 791/791/0`, `biting: 791`). MEASURED: this file's run read `expected 106 to be 110`.
    // ⭐ CURRENCY 2026-11-04 (Phase 191 REFUSALRACE, plan 03): `filesTotal` 106 -> 107, the NEW gate test_compute_job_metadata_merge.sql; the narrowed runner run printed `coverage: files 80/107`. MEASURED: this file's run read `expected 107 to be 106`.
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): `filesTotal` 107 -> 108, the NEW gate test_contact_requests_insert_intro_authz.sql; `coverage: files 81/108`, `arms: 0/830/0` from `--parse-only`, and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (15 annotated arms); the FULL local run was not run on this host (disk).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `filesTotal` 108 -> 109, the NEW gate test_enqueue_dedup_record_retract.sql. MEASURED: this file's run read `expected 109 to be 108`; `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms) printed `coverage: files 82/109`.
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `filesTotal` 109 -> 110, the NEW gate test_mt5_server_clock_readings.sql. MEASURED: this file's run read `expected 110 to be 109`; `--parse-only` printed `coverage: files 83/110`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `filesTotal` 110 -> 111, the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `filesTotal` 111 -> 112, the NEW gate test_auth_user_has_password.sql. MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `filesTotal` 112 -> 113, the NEW gate test_swap_account_slot.sql. MEASURED: `--parse-only` printed `coverage: files 86/113`; this file's run read `expected 113 to be 112`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `filesTotal` 112 -> 119, the seven NEW phase gates. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): `filesTotal` 120 -> 121, the NEW gate test_commit_scenario_batch_venue_server_identity.sql. MEASURED: `--parse-only` printed `coverage: files 94/121`; this file's run read `expected 121 to be 120`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): `filesTotal` 121 -> 122, the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: `--parse-only` printed `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): `filesTotal` 123 -> 124, the NEW gate test_client_role_timeouts.sql (6 twinned arms, migration 20261127120000). MEASURED: `--parse-only` printed `coverage: files 97/124`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `filesTotal` 124 -> 126, the two NEW DBACC-02 gates test_insert_api_key_rpc.sql and test_api_keys_user_id_immutable.sql. MEASURED: `--parse-only` printed `coverage: files 99/126`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): `filesTotal` 126 -> 127, the NEW gate test_strategy_analytics_unit_segments.sql. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): `filesTotal` 126 -> 127, the NEW DBACC-01 gate test_strategy_analytics_anon_grants.sql. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02): `filesTotal` 128 -> 129, the NEW gate test_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 102/129`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): 129 -> 128 (plan 08 +1 test_deadleftovers_drop.sql, plan 09 -2 deleted gates). MEASURED off the failing assertion and `--parse-only` `coverage: files 101/128`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): `filesTotal` 128 -> 129. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `arms: 0/1127/0`, and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`; the NEW test_log_audit_event_worker_only_deny.sql (9 arms, the surviving D1-D4, D6, D7, D5, R3, R4 of the retired marker gate) is +1 file and +9 arms.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): `filesTotal` 129 -> 130, the NEW gate test_apply_test_ledger_class.sql. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 103/130`.
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): `filesTotal` 130 -> 131, the NEW gate test_prod_prober_dispatch.sql. MEASURED off the failing assertion (`expected 131 to be 130`) and the full lane run's `coverage: files 104/131`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): `filesTotal` 131 -> 132, the NEW gate test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 132 to be 131`) and `--parse-only`'s `coverage: files 105/132`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): `filesTotal` 132 -> 133, the NEW gate test_clear_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 106/133`.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): `filesTotal` 133 -> 134, the NEW gate test_anon_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 107/134`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): `filesTotal` 134 -> 135, the NEW gate test_read_strategy_dollar_figures.sql. MEASURED: `--parse-only` printed `coverage: files 108/135`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): `filesTotal` 135 -> 136, the NEW gate test_authenticated_dollar_columns_revoke.sql. MEASURED: `--parse-only` printed `coverage: files 109/136`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): `filesTotal` 136 -> 138, the NEW gates test_key_lifecycle_recompute.sql and test_key_lifecycle_tombstone.sql. MEASURED: `--parse-only` printed `coverage: files 111/138`; the failing assertion read `expected 138 to be 136`.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): 138 -> 139, the NEW test_direct_database_access.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 139 -> 140, the NEW test_profiles_and_strategy_references.sql.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 140 -> 141, test_key_link_race.sql joined.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 142 -> 143, the new test_internal_columns_and_unused_rules.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 143 -> 144, the NEW test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 144 -> 145, the NEW test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 145 -> 146, the NEW test_deletion_request_insert.sql.
    expect(corpus.filesTotal).toBe(146);
    expect(corpus.laneBlockedFiles).toHaveLength(0);
    // ⛔ A LENGTH beside an AIM, not instead of one. `toHaveLength(0)` on a class
    // that stopped being computed is indistinguishable from `toHaveLength(0)` on
    // a genuinely empty one — the same vacuity `inertFiles` demonstrated at
    // :1445/:1504. The AIM lives in "scanCorpus names ZERO lane-blocked files"
    // above (the selftest fixture PAIR, which must still classify exactly
    // `lane-blocked-gate.sql` and NOT its comment-only sibling), and the
    // set-for-set PARTITION check below is the second independent guard.
    // ⭐ 49 -> 50 (Phase 164.6 review fix round 1, test_cron_runs_rls.sql).
    // ⭐ 50 -> 51 (Phase 164.5.2 BRIDGELOCK plan 03, test_mark_rpc_bridge_advisory_lock.sql).
    // ⭐ 50 -> 51 (Phase 167.1.2 plan 03, test_api_keys_account_identity.sql).
    // ⭐ 51 -> 52 (merge of origin/main into Phase 164.5.2: both new files).
    // ⭐ 52 -> 53 (Phase 164.9.3 CLAIMPAIR plan 05, test_claim_compute_jobs_failed_retry_pending_pair.sql).
    // ⭐ 53 -> 54 (Phase 167.1.2 PR C2 review fix B, WR-04: test_refresh_fanout_zero_snapshot_bootstrap.sql).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54 -> 55 (test_compute_job_fence_errcode.sql).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55 -> 56 (test_enqueue_race_loss_40001.sql).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56 -> 58 (test_sync_status_bridge_lock.sql, test_sync_status_bridge_residues.sql).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): 58 -> 59 (test_for_quants_leads_contact_dedupe.sql).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 59 -> 60 (test_sync_status_analytics_scope.sql).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60 -> 61 (test_truncate_revoke_anon_authenticated.sql).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61 -> 62 (test_btcusdview_native_balance.sql).
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 62 -> 64, the same two files.
    // ⭐ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plan 09): 64 -> 66, the two new gate files.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 66 -> 67 (test_strategy_analytics_computed_at_success_only.sql).
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 66 -> 67, moving WITH `filesAnnotated` (the history-reconstruct marker gate file). MEASURED: this file's run read `expected [ …(67) ] to have a length of 66`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): 67 -> 68, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(68) ] to have a length of 67`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68 -> 69, moving WITH `filesAnnotated`; the by-name list above gained test_get_published_trade_venues.sql.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 66 -> 67, the same file.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 69 -> 70, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(70) ] to have a length of 69`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 68 -> 69, moving WITH `filesAnnotated`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 70 -> 71, moving WITH `filesAnnotated`.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71 -> 72, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(72) ] to have a length of 71 but got 72`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 72 -> 73, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(73) ] to have a length of 72 but got 73`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72 -> 75, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(75) ] to have a length of 72 but got 75`.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72 -> 73, moving WITH `filesAnnotated`.
    // MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 76 -> 77, MEASURED on the merged tree by this pin.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77 -> 78, moving WITH `filesAnnotated`. MEASURED: this file's run read `expected [ …(78) ] to have a length of 77 but got 78`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78 -> 79, moving WITH `filesAnnotated`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79 -> 80, moving WITH `filesAnnotated`; the by-name list gained test_api_key_nav_marks.sql. MEASURED: the full lane run printed `coverage: files 80/107`.
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80 -> 81, moving WITH `filesAnnotated`; the by-name list gained test_allocator_trade_reads.sql. MEASURED: the full lane run printed `coverage: files 81/108`.
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): `annotatedFiles` 81 -> 82, moving WITH `filesAnnotated`; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): `annotatedFiles` 82 -> 83, moving WITH `filesAnnotated`; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): 83 -> 79, moving WITH `filesAnnotated`; the by-name list lost the four retired gate files.
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): `annotatedFiles` 80 -> 81, moving WITH `filesAnnotated`; `coverage: files 81/108`, `arms: 0/830/0` from `--parse-only`, and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (15 annotated arms); the FULL local run was not run on this host (disk).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): `annotatedFiles` 81 -> 82, moving WITH `filesAnnotated`; `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms).
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): `annotatedFiles` 82 -> 83, moving WITH `filesAnnotated`; the NEW gate test_mt5_server_clock_readings.sql. MEASURED: `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): `annotatedFiles` 83 -> 84, moving WITH `filesAnnotated`; the NEW gate test_profiles_email_sync.sql. MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and the `--file` diagnostic run of plan 01 printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): `annotatedFiles` 84 -> 85, moving WITH `filesAnnotated`; the NEW gate test_auth_user_has_password.sql. MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and the `--file` diagnostic run of plan 04 printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): `annotatedFiles` 85 -> 86, moving WITH `filesAnnotated`; the NEW gate test_swap_account_slot.sql. MEASURED: `--parse-only` printed `coverage: files 86/113`; this file's run read `expected [ …(86) ] to have a length of 85 but got 86`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): `annotatedFiles` 85 -> 92, moving WITH `filesAnnotated`. MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0.
    // ⭐ CURRENCY MERGE 2026-11-24 (Phase 227 JOBLEDGER merged onto origin/main at Phase 225): 86 + 7 = 93 annotated files; the by-name list carries both phases' gates.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): annotated files 93 -> 94, the NEW gate test_commit_scenario_batch_venue_server_identity.sql. MEASURED: this file's run read `expected 94 to be 93`; `--parse-only` printed `coverage: files 94/121`.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): annotated files 94 -> 95, the NEW gate test_mt5_terminal_lease.sql (8 twinned arms L1 to L8, migration 20261126140000). MEASURED: `--parse-only` printed `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): `annotatedFiles` 96 -> 97, moving WITH `filesAnnotated`; the NEW gate test_client_role_timeouts.sql. MEASURED: `--parse-only` printed `coverage: files 97/124`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): `annotatedFiles` 97 -> 99, moving WITH `filesAnnotated`; the two NEW DBACC-02 gates. MEASURED: `--parse-only` printed `coverage: files 99/126`.
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): annotated files 99 -> 100, the NEW gate test_strategy_analytics_unit_segments.sql. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): `annotatedFiles` 99 -> 100, moving WITH `filesAnnotated`; the NEW DBACC-01 gate. MEASURED: `--parse-only` printed `coverage: files 100/127`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02): `annotatedFiles` 101 -> 102, moving WITH `filesAnnotated`; the NEW gate test_compute_job_seed_hold.sql. MEASURED: `--parse-only` printed `coverage: files 102/129`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): 102 -> 101, moving WITH `filesAnnotated`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): 101 -> 102, moving WITH `filesAnnotated`. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `arms: 0/1127/0`, and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`; the NEW test_log_audit_event_worker_only_deny.sql (9 arms, the surviving D1-D4, D6, D7, D5, R3, R4 of the retired marker gate) is +1 file and +9 arms.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): 102 -> 103, the NEW test_apply_test_ledger_class.sql. MEASURED off the failing assertion (`expected [ …(103) ] to have a length of 102`).
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): 103 -> 104, the NEW test_prod_prober_dispatch.sql. MEASURED by the full lane run's `scope: FULL 104/104 annotated files`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): 104 -> 105, the NEW test_refresh_snapshot_capture_restore.sql. MEASURED by `--parse-only`'s `coverage: files 105/132`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): 105 -> 106, the NEW test_clear_compute_job_seed_hold.sql. MEASURED by `--parse-only`'s `coverage: files 106/133`.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): 106 -> 107, the NEW test_anon_dollar_columns_revoke.sql. MEASURED by `--parse-only`'s `coverage: files 107/134`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): 107 -> 108, the NEW test_read_strategy_dollar_figures.sql. MEASURED by `--parse-only`'s `coverage: files 108/135`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): 108 -> 109, the NEW test_authenticated_dollar_columns_revoke.sql. MEASURED by `--parse-only`'s `coverage: files 109/136`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 109 -> 111, the NEW test_key_lifecycle_recompute.sql and test_key_lifecycle_tombstone.sql. MEASURED by `--parse-only`'s `coverage: files 111/138`; the failing assertion read `expected [ …(111) ] to have a length of 109 but got 111`.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): 111 -> 112.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): 112 -> 113.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 113 -> 114, test_key_link_race.sql joined.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 115 -> 116.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 116 -> 117.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 117 -> 118, the NEW test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 118 -> 119, the NEW test_deletion_request_insert.sql.
    expect(corpus.annotatedFiles).toHaveLength(119);
  });

  it("the five classes PARTITION the corpus, checked against an INDEPENDENT derivation", () => {
    // ⛔ WHAT THIS USED TO BE, in two steps, and why each changed.
    //
    // (1) 2026-09-02. It asserted
    //   pendingFiles.length === filesTotal − filesAnnotated − unreachable − inert
    // and `new Set(all).size === filesTotal`. Both hold BY CONSTRUCTION of the
    // code under test: `scanCorpus` pushes each file into exactly one array and
    // `readdirSync` yields unique names. MEASURED, not asserted: swapping the
    // two `push` targets in `scanCorpus` (43 pending files filed as
    // `unreachable` and 27 unreachable filed as `pending`) leaves the
    // arithmetic balanced — 27 === 71 − 1 − 43 − 0 — and the set size at 71, so
    // BOTH replaced lines returned `true` under a corpus that was completely
    // misfiled. It was replaced by a set-for-set comparison.
    //
    // (2) 2026-09-04, review WR-04. That set-for-set comparison called
    // `parseAnnotations` and `classifyGateIdiom` — the SAME two functions
    // `scanCorpus` calls, in the same order, under the same predicate. It was
    // `scanCorpus`'s body retyped, and could disagree only on `readdirSync`
    // parity or if `classifyGateIdiom` grew a sixth return value. In a phase
    // whose thesis is "a control that agrees by construction proves nothing",
    // a control NAMED for independence and not having any is the defect this
    // suite exists to find.
    //
    // ⭐ So the second derivation now shares NO CODE with `parse.mjs` at all.
    // `naiveClassify` above is a line-oriented, grep-shaped reader: strip `--`
    // to end of line, match `RAISE EXCEPTION` on what is left, read the
    // carrier out of a `grep -A`-style window. It is deliberately WEAKER than
    // the tokenizer (see its own header) and reaches the same five verdicts by
    // an entirely different route.
    //
    // MEASURED 2026-09-04 over all 71 files in `supabase/tests/`: the two
    // readers agree on EVERY file — zero disagreements — which is why this is
    // asserted as exact set equality rather than "modulo a known divergence
    // list". ⚠️ A future disagreement is a FINDING about one of the two
    // readers and must be investigated at the file named; it must NOT be
    // absorbed by adding that file to an exception list, which would restore
    // exactly the agree-by-construction property this rewrite removed.
    const dir = join(REPO_ROOT, "supabase", "tests");
    const names = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const expected: Record<string, string[]> = {
      annotated: [],
      pending: [],
      unreachable: [],
      inert: [],
      "lane-blocked": [],
    };
    for (const name of names) {
      // Keyed by the naive reader's OWN verdict, so a class the two readers
      // do not share throws on the push rather than being silently dropped.
      expected[naiveClassify(readFileSync(join(dir, name), "utf8"))].push(name);
    }

    const corpus = scanCorpus(dir);
    expect(corpus.annotatedFiles).toEqual(expected.annotated);
    expect(corpus.pendingFiles).toEqual(expected.pending);
    expect(corpus.unreachableFiles).toEqual(expected.unreachable);
    expect(corpus.inertFiles).toEqual(expected.inert);
    expect(corpus.laneBlockedFiles).toEqual(expected["lane-blocked"]);
    // The scalars must agree with the same second derivation, not with the
    // arrays they were computed alongside.
    expect(corpus.filesTotal).toBe(names.length);
    expect(corpus.filesAnnotated).toBe(expected.annotated.length);

    // Covering and disjoint, measured against the DIRECTORY LISTING — the one
    // ground truth outside `scanCorpus` — rather than against `filesTotal`.
    const all = [
      ...corpus.annotatedFiles,
      ...corpus.pendingFiles,
      ...corpus.unreachableFiles,
      ...corpus.inertFiles,
      ...corpus.laneBlockedFiles,
    ];
    expect(all.length, "a file was filed twice or dropped").toBe(names.length);
    expect([...all].sort()).toEqual(names);

    // A gate carrying no executable raise at all cannot fail. Zero today; a
    // non-zero here is a finding about that gate, and the runner prints it.
    // This assertion has teeth only because the `inert` branch is proved
    // REACHABLE by the hand-built fixture in the classifyGateIdiom block above.
    expect(corpus.inertFiles).toEqual([]);
  });
});

describe("WR-02 — mode identity: `--parse-only` threads a LAYERED annotation's steps forward, as the real run does", () => {
  // `runCorpus` re-reads each target after writing a step, so step N sees
  // step N-1's output. The static mode used to count every step against the
  // PRISTINE repo file — a layered annotation (GRAMMAR Shape 3, the pattern
  // 164.4 is documented to use) was therefore a MEASURE_FAIL in `--parse-only`
  // and clean in the real run, while run.mjs's header states mode identity as
  // a contract and `--parse-only` is what CI runs where no lane exists.
  const SELFTEST_DIR = join(REPO_ROOT, "scripts", "mutation-runner", "fixtures", "selftest");
  const MIGRATION = "scripts/mutation-runner/fixtures/mini-migration.sql";
  const STEP_1_NEEDLE = "DEFAULT 'unset'";
  const STEP_2_NEEDLE = "DEFAULT 'layered-step-1'";

  it("CALIBRATION: the fixture's second needle exists ONLY in the first step's output", () => {
    // If step 2 were satisfiable against the pristine file, the arm below
    // would pass with or without threading and prove nothing.
    const pristine = readFileSync(join(REPO_ROOT, MIGRATION), "utf8");
    expect(countOccurrences(pristine, STEP_1_NEEDLE)).toBe(1);
    expect(
      countOccurrences(pristine, STEP_2_NEEDLE),
      "step 2's needle must be ABSENT from the pristine migration, or the threading arm is vacuous",
    ).toBe(0);
    // And the fixture really declares that pair, in that order, on that file.
    const gate = parseFile(join(SELFTEST_DIR, "layered-apply-gate.sql"));
    expect(gate.errors).toEqual([]);
    const ann = gate.structured.find((a: { arm: string }) => a.arm === "LAYERED 1");
    expect(ann?.apply.map((s: { file: string; find?: string }) => [s.file, s.find])).toEqual([
      [MIGRATION, STEP_1_NEEDLE],
      [MIGRATION, STEP_2_NEEDLE],
    ]);
  });

  it("the static mode reports NO defect for LAYERED 1 — the same annotation the real run applies in order", () => {
    // MEASURED 2026-09-02 pre-fix, this fixture, `parseOnlyCorpus` over selftest/:
    //   occurrence-mismatch | MEASURE_FAIL: "DEFAULT 'layered-step-1'" occurs 0x
    //   in scripts/mutation-runner/fixtures/mini-migration.sql, annotation claims 1x
    // — in the static mode ONLY.
    const result = parseOnlyCorpus({ scopeDir: SELFTEST_DIR, log: () => {} });
    const mine = result.defects.filter((d: { arm: string | null }) => d.arm === "LAYERED 1");
    expect(mine, "the static mode disagrees with the real run on a layered annotation").toEqual([]);
    // Non-vacuity: the directory WAS parsed, and the static mode is not simply
    // silent on it — the deliberately-defective sibling fixture is still
    // caught. An empty defect table is not a pass.
    expect(result.armsAnnotated).toBeGreaterThan(0);
    expect(
      result.defects.some((d: { kind: string; arm: string | null }) => d.kind === "occurrence-mismatch" && d.arm === "OCCMISS 1"),
      "occurrence-mismatch-gate.sql must still be reported — otherwise the mode found nothing at all",
    ).toBe(true);
  });
});
