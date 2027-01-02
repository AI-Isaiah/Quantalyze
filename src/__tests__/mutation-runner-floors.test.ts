/**
 * Mutation-runner coverage ratchet — contract test (D-01, D-09).
 *
 * WHY THIS FILE EXISTS. `run.mjs` stores its coverage floor as a constant. A
 * constant nobody re-derives is a claim nobody compares to the thing, which is
 * the defect class this whole phase exists for. This test re-derives
 * `files_annotated` and `files_total` from `supabase/tests/` INDEPENDENTLY —
 * its own directory walk, its own line-start regex, deliberately not importing
 * the parser it is checking — and fails on drift in EITHER direction:
 *
 *   - annotated < FILES_FLOOR  → a real regression; someone deleted annotations
 *   - annotated > FILES_FLOOR  → the ratchet is stale and must be raised
 *
 * This is the floor-plus-contract-test storage pattern already used in this
 * repo by `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` against
 * ci.yml's SENTINEL_FLOOR / ARMS_FLOOR.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ARMS_FLOOR, FILES_FLOOR, WAIVED_CEILING } from "../../scripts/mutation-floors.mjs";
import {
  DEFECT_KINDS,
  absurdityViolations,
  gateSectionCount,
  lanePortCollision,
  laneSpawnFailure,
  runCorpus,
  scopeDirForFile,
  scopeReasonLine,
  sectionOfIdentity,
  spawnAsync,
} from "../../scripts/mutation-runner/run.mjs";
import { parseFile, scanCorpus } from "../../scripts/mutation-runner/parse.mjs";

// ⛔ THE DELIBERATE DEGENERACY DEMONSTRATION, ROUTED THROUGH ITS ONE NAMED HOME
// (Phase 164.8.2 / W3). The calibration below must WRITE the unchecked narrow —
// that expression IS its evidence — but the class rule in
// `test-restore-workflow-wiring.test.ts` now scans every test file. A file:line
// allowlist rots and fragment assembly ("sl" + "ice") would make the evidence
// unreadable, so the trap lives in one announced function instead.
import { degenerateNarrow } from "../test/helpers/degenerate-narrow";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GATE_DIR = join(REPO_ROOT, "supabase", "tests");
const CI_PATH = join(REPO_ROOT, ".github", "workflows", "ci.yml");
const RUNNER_PATH = join(REPO_ROOT, "scripts", "mutation-runner", "run.mjs");
const SELFTEST_DIR = join(REPO_ROOT, "scripts", "mutation-runner", "fixtures", "selftest");
const LANE_SH = join(REPO_ROOT, "scripts", "pg-lane", "run.sh");

/**
 * Independent re-derivation. These regexes are written out again on purpose —
 * importing the parser's own constants would make this test agree with the
 * parser by construction and prove nothing about the corpus.
 */
const PROSE = /^[ \t]*--[ \t]*RED-UNDER:/;
const TWIN = /^[ \t]*--[ \t]*RED-UNDER-M:/;
// A waiver is a twin declaring no executable mutation. Matched textually here,
// deliberately, rather than by JSON.parse through the parser under test.
const WAIVER = /^[ \t]*--[ \t]*RED-UNDER-M:.*"waiver"[ \t]*:/;

// ---------------------------------------------------------------------------
// ⛔ ANCHOR DISCIPLINE (Phase 164.8.2 / WR-07). READ THIS BEFORE WRITING A SLICE.
//
// `String.indexOf` returns -1 on a miss, and JavaScript's `slice` reads a
// negative index FROM THE END: `s.slice(-1)` is the LAST CHARACTER and
// `s.slice(0, -1)` is nearly the WHOLE string. A job-block slice whose `\n  job:`
// anchor was renamed therefore does not fail — it degenerates into a subject
// every `toContain` / `not.toContain` over it sails past. MEASURED on this
// branch: a byte-identity pin over an entire mutex protocol comparing `"\n"` to
// `"\n"` and PASSING.
//
// ⛔ AN ABSENT ANCHOR IS A FINDING, NOT A VALUE. No `?? ''`, no `|| 0`, no
// `Math.max(0, i)`. Throw, and NAME the anchor. Restated per-file rather than
// imported, matching the self-containment convention these pins are built on.
// ---------------------------------------------------------------------------

/** `text.indexOf(anchor)`, but a miss THROWS by name instead of returning -1. */
function anchorIndex(text: string, anchor: string, from = 0): number {
  const at = text.indexOf(anchor, from);
  if (at < 0) {
    throw new Error(
      `ANCHOR MISSING: ${JSON.stringify(anchor)} is not present in the subject text. ` +
        `The narrowing slice that wanted it would have degenerated (slice(-1) is the LAST ` +
        `CHARACTER, slice(0, -1) is nearly the WHOLE string) and every assertion over the ` +
        `result would have passed vacuously. Fix the anchor or the subject — do not default it.`,
    );
  }
  return at;
}

/** The region from `startAnchor` up to `endAnchor`; either miss throws by name. */
function sliceBetweenAnchors(text: string, startAnchor: string, endAnchor: string): string {
  const start = anchorIndex(text, startAnchor);
  return text.slice(start, anchorIndex(text, endAnchor, start));
}

function rederive(dir: string = GATE_DIR) {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const perFile = files.map((name) => {
    // node:fs, never shell grep — grep is silently NUL-blind in this repo.
    const lines = readFileSync(join(dir, name), "utf8").split("\n");
    return {
      name,
      prose: lines.filter((l) => PROSE.test(l)).length,
      twins: lines.filter((l) => TWIN.test(l)).length,
      waivers: lines.filter((l) => WAIVER.test(l)).length,
    };
  });
  return {
    filesTotal: files.length,
    // ⛔ SP-I04. This read `f.prose > 0`, while `scanCorpus` counts a file as
    // annotated on prose OR a structured twin (deliberately — IN-01). The two
    // agree TODAY only because the single annotated file happens to carry both.
    // The moment 164.4 backfills a structured-only file they diverge, and
    // `FILES_FLOOR` and the runner's coverage numerator would bound DIFFERENT
    // QUANTITIES — the ARMS_FLOOR/IN-05 defect, one file over. It would fail
    // loudly, but on the ratchet rather than on the corpus, sending the reader
    // to the wrong place. Same predicate, same quantity.
    annotated: perFile.filter((f) => f.prose > 0 || f.twins > 0),
    perFile,
  };
}

/**
 * A COMMENT-MASKED projection of JavaScript source.
 *
 * ⛔ WHY. Several pins below assert that run.mjs CALLS something. A `readFileSync`
 * match sees comments too, so a pin written over raw source is satisfied by
 * prose — the extractor-reads-comments class this very phase fixed in the
 * defect-kind scan one describe block away. MEASURED 2026-09-02 at HEAD: run.mjs
 * carries comment lines naming `perFile`, `fileRows`, `perFileRows` and
 * `logPerFileRows`; none happened to match the call-site shapes, so the pins
 * were sound and one comment edit away from unfalsifiable.
 *
 * Every `//` line comment and `/* … *\/` block becomes spaces (line structure
 * preserved); string, template and regex literals are copied through, so a
 * `//` inside `"https://…"` or inside `/^\s*\/\//` does not swallow the rest of
 * the line. The `prev`-character rule is the standard regex-vs-divide
 * heuristic: a `/` opens a literal only after an operator or an opening
 * bracket.
 */
export function maskJsComments(src: string): string {
  const out: string[] = [];
  let i = 0;
  let prev = "";
  const copyDelimited = (close: (c: string) => boolean) => {
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        out.push(ch);
        i++;
        if (i < src.length) {
          out.push(src[i]);
          i++;
        }
        continue;
      }
      out.push(ch);
      i++;
      if (close(ch)) return;
    }
  };
  while (i < src.length) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < src.length && src[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (c === "/" && d === "*") {
      out.push("  ");
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out.push(src[i] === "\n" ? "\n" : " ");
        i++;
      }
      out.push("  ");
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      out.push(c);
      i++;
      copyDelimited((ch) => ch === c);
      prev = c;
      continue;
    }
    if (c === "/" && (prev === "" || /[(,=:[!&|?{};+\-*%~^<>]/.test(prev))) {
      out.push(c);
      i++;
      let inClass = false;
      copyDelimited((ch) => {
        if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        return ch === "/" && !inClass;
      });
      prev = "/";
      continue;
    }
    out.push(c);
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join("");
}

describe("corpus re-derivation", () => {
  it("finds a non-empty corpus — otherwise every assertion below would be vacuous", () => {
    const { filesTotal, annotated } = rederive();
    expect(filesTotal).toBeGreaterThan(0);
    expect(annotated.length).toBeGreaterThan(0);
  });

  it("agrees with the parser's own scanCorpus, computed two different ways", () => {
    const mine = rederive();
    const theirs = scanCorpus(GATE_DIR);

    expect(theirs.filesTotal).toBe(mine.filesTotal);
    expect(theirs.filesAnnotated).toBe(mine.annotated.length);
    expect(theirs.annotatedFiles).toEqual(mine.annotated.map((f) => f.name));
  });

  it("SP-I04: the two predicates agree on a STRUCTURED-ONLY file — driven, because the real corpus cannot show it", () => {
    // ⛔ WHY A SYNTHETIC CORPUS. The real corpus has exactly one annotated file
    // and it carries BOTH marker kinds, so `prose > 0` and `prose > 0 || twins
    // > 0` are indistinguishable on it — the arm above would pass either way.
    // The divergence appears the moment 164.4 backfills a structured-only file,
    // which is precisely when nobody will be looking. So the input is built
    // here rather than waited for.
    const dir = mkdtempSync(join(tmpdir(), "floors-corpus-"));
    try {
      const setup = `-- RED-UNDER-SETUP: {"apply":["supabase/tests/test_strategy_shares_rls.sql"]}`;
      const twin = (arm: string) =>
        `  -- RED-UNDER-M: {"arm":"${arm}","waiver":"no first-failure mutation exists"}`;
      writeFileSync(join(dir, "a-both.sql"), [setup, "  -- RED-UNDER: prose", twin("A")].join("\n"));
      // The file the old predicate could not see.
      writeFileSync(join(dir, "b-twin-only.sql"), [setup, twin("B")].join("\n"));
      writeFileSync(join(dir, "c-neither.sql"), "SELECT 1;\n");

      const mine = rederive(dir);
      const theirs = scanCorpus(dir);

      // Calibration: the file really is structured-only, or this proves nothing.
      const twinOnly = mine.perFile.find((f) => f.name === "b-twin-only.sql");
      expect(twinOnly).toBeDefined();
      expect(twinOnly?.prose).toBe(0);
      expect(twinOnly?.twins).toBeGreaterThan(0);

      // The OLD predicate, applied here so the divergence is shown rather than
      // asserted: it drops the structured-only file, the parser's does not.
      const underOldPredicate = mine.perFile.filter((f) => f.prose > 0).map((f) => f.name);
      expect(underOldPredicate).toEqual(["a-both.sql"]);
      expect(theirs.annotatedFiles).toEqual(["a-both.sql", "b-twin-only.sql"]);

      // And the repaired one agrees with the parser, which is the property.
      expect(mine.annotated.map((f) => f.name)).toEqual(theirs.annotatedFiles);
      expect(theirs.filesAnnotated).toBe(mine.annotated.length);
      expect(mine.filesTotal).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("counts markers at line start only — the PARSER's count is STRICTLY below a naive substring count", () => {
    // ⛔ SP-C03. This arm used to read `expect(naive).toBeGreaterThanOrEqual(
    // file.prose)`, which CANNOT FAIL for any input: `naive` counts every
    // `RED-UNDER` substring, `file.prose` counts line-anchored marker lines,
    // each such line contains at least one substring, and the lines are
    // disjoint. Its title said "strictly larger" while it asserted `>=`, and
    // — worse — NEITHER quantity came from the implementation, so it could not
    // detect the failure its own comment describes.
    //
    // Both defects are closed by making the subject `parseFile`, the thing that
    // actually produces the runner's numerator. If it ever stopped anchoring,
    // its count would climb toward the naive one and `>` would red.
    const { annotated } = rederive();
    expect(annotated.length, "no annotated file — every assertion below would be vacuous").toBeGreaterThan(0);
    for (const file of annotated) {
      const path = join(GATE_DIR, file.name);
      const naive = readFileSync(path, "utf8").split("RED-UNDER").length - 1;
      const parsed = parseFile(path).prose.length;
      // The parser and this file's INDEPENDENT re-derivation must agree; they
      // are two different regexes over the same bytes.
      expect(
        parsed,
        `${file.name}: the parser counts ${parsed} prose marker(s), this test's independent scan counts ${file.prose}`,
      ).toBe(file.prose);
      // ⭐ STRICTLY. The corpus header documents the syntax, and every
      // structured twin line also carries the `RED-UNDER` substring, so an
      // anchored count is necessarily below an unanchored one wherever a twin
      // exists — which the parity gate guarantees for every annotated file.
      // MEASURED 2026-08-29 on the real corpus: 30 anchored, 66 naive.
      // RE-MEASURED 2026-09-03 (plan 164.4-02, the reference file's 15
      // un-twinned sections closed): 45 anchored, 96 naive.
      // RE-MEASURED 2026-09-03 (plan 164.4-04, the ledger_refresh family's
      // 15 + 15 + 11 sections annotated — the phase's first FILE move):
      // 86 anchored, 187 naive, across FOUR annotated files.
      // RE-MEASURED 2026-09-03 (plan 164.4-05, the tenant-isolation batch's
      // 11 + 10 + 9 + 9 + 9 sections annotated — the second FILE move):
      // 134 anchored, across NINE annotated files.
      // RE-MEASURED 2026-09-03 (plan 164.4-06, the private-by-default /
      // venue-identity / capital-ownership-column / per-key-dailies batch's
      // 8 + 7 + 7 + 7 sections annotated — the third FILE move):
      // 163 anchored, across THIRTEEN annotated files.
      // RE-MEASURED 2026-09-03 (plan 164.4-07, the csv-finalize-fold /
      // funding-fees / allocator-derived-equity / user-notes batch's
      // 7 + 7 + 6 + 6 sections annotated — the fourth FILE move):
      // 189 anchored, across SEVENTEEN annotated files.
      // RE-MEASURED 2026-09-04 (plan 164.4-08, the csv-double-submit /
      // trust-signals / verified-cohort-rank / downgrade-sweep / scenarios-RLS
      // / series-completeness batch's 5 + 5 + 5 + 5 + 5 + 5 sections — the
      // fifth FILE move): 219 anchored, across TWENTY-THREE annotated files.
      // RE-MEASURED 2026-09-04 (plan 164.4-09, the wizard-session tenant-scope
      // / wizard-composite-fence / weight-snapshot-seed-SECDEF /
      // csv-finalize-auth-guard / resync-retry batch's 5 + 5 + 4 + 3 + 3
      // sections — the sixth FILE move): 239 anchored, across TWENTY-EIGHT
      // annotated files. The batch was REDUCED from the planned six files:
      // test_compute_jobs_error_kind_copy_parity.sql is un-baselineable until
      // the pg-lane can host pg_cron ([REDUNDER-PGCRON]) and stays `pending:`.
      // One of the 30 (trust-signals assertion 5) became anchorable only after
      // the founder-decided REORDER that put the anon-EXECUTE precondition
      // ahead of the assertions that depend on it — see [REDUNDER-WAIVER-01].
      // RE-MEASURED 2026-09-04 (plan 164.4-10, the allocator-equity-pre-terminus
      // / enqueue-dedupe / metrics-by-basis / set-compute-job-progress batch's
      // 2 + 2 + 2 + 2 sections — the seventh FILE move): 247 anchored, across
      // THIRTY-TWO annotated files. These are the last non-mixed idiom files;
      // the 8 still `pending:` are the 7 mixed ones plan 11 takes plus
      // test_compute_jobs_error_kind_copy_parity.sql, still deferred to
      // Phase 164.4.1 PGCRON-LANE.
      // RE-MEASURED 2026-09-04 (plan 164.4-11, the SEVEN ⚠️ mixed files —
      // api_keys-exchange / strategy-keys-publish-integrity /
      // api_keys-insert / sync-status-marked-refresh / guard-wizard-draft /
      // profiles-privileged-columns / wizard-session-idempotency,
      // 4 + 4 + 3 + 1 + 1 + 1 + 1 sections — the EIGHTH and FINAL file move):
      // 262 anchored, across THIRTY-NINE annotated files. That is the end state
      // of Phase 164.4 on today's lane: exactly ONE idiom file is still
      // `pending:`, test_compute_jobs_error_kind_copy_parity.sql, owed to
      // Phase 164.4.1 PGCRON-LANE.
      // RE-MEASURED 2026-09-05 (plan 164.4.1-02, the FIRST file move of Phase
      // 164.4.1 PGCRON-LANE, on a lane that now preloads pg_cron — the
      // pg_cron-deferred test_compute_jobs_error_kind_copy_parity.sql and the
      // smallest lane-blocked file test_derive_allocator_keys_fanout.sql,
      // 3 + 7 sections): 272 anchored, across FORTY-ONE annotated files. Those
      // two were taken first because they are blocked in the two DIFFERENT ways
      // pg_cron blocks a gate — one only through its APPLY LIST, one only
      // through its own text — so proving both is the cheapest check that plan
      // 01's substrate is complete. `pending:` is now EMPTY, measured; the
      // 3 files still `lane-blocked:` are plans 03-05.
      // RE-MEASURED 2026-09-05 (plan 164.4.1-03, the SECOND file move of Phase
      // 164.4.1 — test_retention_orphaned_running.sql): 296 anchored, across
      // FORTY-TWO annotated files, and `arms: 296/296/0` — anchored, biting and
      // executed are the SAME number again, with ZERO waivers.
      // ⚠️ The file ships 24 sections, not 25. A 25th registration raise exists
      // in Part 3 and was MEASURED to have no first-failure mutation: it is the
      // third copy of one guard, each copy dominated by the one before it, and
      // both escape routes (neutering 2/JOB-05; a self-unscheduling cron body)
      // were driven on real lanes and failed. It was NOT waived and NOT deleted.
      // It was reclassified: the raise no longer carries the `TEST FAILED (`
      // identity, so it is not a section at all — an unfalsifiable raise stops
      // claiming to be a falsifiable assertion, which is the founder rule that a
      // test which cannot fail is worse than none. WAIVED_CEILING therefore
      // stays 0, unbroken, through a THIRD root-cause fix rather than a first
      // exception. See the note at that guard in the gate file.
      // RE-MEASURED 2026-09-05 (plan 164.4.1-04, the THIRD file move of Phase
      // 164.4.1 — test_strategy_analytics_stuck_computing_reaper.sql): 324
      // anchored, across FORTY-THREE annotated files, and `arms: 324/324/0`.
      // ⚠️ The file ships 28 sections, not the 29 `gateSectionCount` read before
      // this plan. The 29th was Part 3's `TEST FAILED (3)` registration guard,
      // and it met the SAME fate as `3/JOB-05` above, for the same measured
      // reason and by the same route: it is the third copy of one guard, each
      // copy dominated by the one before it, and both escape routes were driven
      // on real lanes — unschedule post-apply with the two dominating raises
      // neutered leaves Part 2 dying at its EXECUTE on `22004: query string
      // argument of EXECUTE is null`, and a self-unscheduling cron body leaves
      // Parts 1a/1b/2 green while Part 3's SECOND tick dies on `XX000: could
      // not find valid entry for job`. Neither carries a `TEST FAILED (…)`. It
      // was RECLASSIFIED, not waived and not deleted. WAIVED_CEILING therefore
      // stays 0 across ELEVEN arms moves, now through a SECOND reclassification.
      // ⚠️ Also measured here, and worth more than the count: `1/re-base` came
      // back `no-red` on its first drive because a `v_fn ~*` anchor reads
      // pg_get_functiondef, which returns the function SOURCE INCLUDING
      // COMMENTS — a comment naming `d.kind = f.kind` kept the anchor satisfied
      // after both real conjuncts were deleted. Booked in the phase's
      // deferred-items.md; the twin now rewrites that comment too.
      // RE-MEASURED 2026-09-05 (plan 164.4.1-05, the FOURTH and LAST file move
      // of Phase 164.4.1 — test_reconcile_dropped_enqueue_sweep.sql): 363
      // anchored, across FORTY-FOUR annotated files, and `arms: 363/363/0`.
      // ⚠️ ALL THIRTY-NINE of that file's sections bit on the FIRST proof run —
      // no reclassification, no waiver, no reduction from the planned count.
      // The plan PROJECTED 365 arms; the measured number is 363 (324 + 39),
      // because a projection is arithmetic over a reading and the floor is what
      // the run printed.
      // ⚠️ Worth more than the count, and new to this file: FIVE of the 39 are
      // falsified by GATE-FILE edits rather than production ones, each with the
      // domination measurement recorded at its site. Three are the `IS NULL`
      // oracle-precondition guards at the head of Parts 2/3/4 — Part 1 makes the
      // same claim, runs FIRST and UNGATED, and MEASURED on a real lane the
      // production route (rename the jobname in 20260819150000 and short-circuit
      // its whole STEP 2 so the apply survives) REDs `TEST FAILED (1/JOB-04)`,
      // never reaching them. One is Part 3's self-declared seed-integrity
      // control, dominated by Part 2 arm A. The last is the whole-block
      // invariant, whose value is the SUM of sixteen already-pinned per-arm
      // counts and so cannot diverge unless one of them diverges first; its
      // falsifier adds the seventeenth un-asserted seed the raise's own comment
      // names. ⛔ A gate-file falsifier is not a waiver: the arm still RAISES,
      // still names itself FIRST, and is still counted in `biting`.
      // ⛔ RE-MEASURED 2026-09-05 (review findings CR-01/CR-02 of
      // 164.4.1-REVIEW.md): **361**, DOWN from 363, across the same FORTY-FOUR
      // files. The paragraph above stays as the dated record of the 363-arm
      // corpus, but its last two sentences are exactly what the review refuted:
      // three of those FIVE gate-file falsifiers were on the SAME `IS NULL`
      // oracle precondition in Parts 2/3/4, and the recorded "no production
      // mutation can make this raise fire first" was measured FALSE for Part 2.
      //   * `2/JOB-04` now carries a REAL production mutation — a live-DB
      //     `DELETE FROM cron.job WHERE jobname =
      //     'reconcile_dropped_enqueue_sweep'` with 5 measured `1/JOB-04`
      //     neuters, the same `sql`+`neuter` shape `2/JOB-05` had been using in
      //     test_retention_orphaned_running.sql for three plans. Net 0.
      //   * `3/JOB-04` and `4/JOB-04` ARE unfalsifiable and were RECLASSIFIED as
      //     named INVARIANTs, the treatment `3/JOB-05` and the reaper's Part 3
      //     already carry. Re-measured before the edit: with the Part 1 and Part
      //     2 raises neutered and the job row deleted, the lane dies inside PART
      //     2 on `22004: query string argument of EXECUTE is null`, naming no
      //     arm; and a self-unscheduling cron body dies at `XX000: could not
      //     find valid entry for job` with the guard still green. Net -2.
      // ⛔ WAIVED_CEILING stays 0 — a reclassification is not a waiver, and a
      // floor that would have to keep two provably-unfalsifiable arms to stay at
      // 363 is a floor buying a number with evidence it does not have.
      // RE-MEASURED 2026-09-06 (phase 164.2 plan 07 — the FIRST file move
      // outside the 164.3/164.4 family, and the first that ADDS a gate rather
      // than backfilling one): **369**, UP from 361, across FORTY-FIVE annotated
      // files of a corpus that is itself one file bigger (71 -> 72). The new
      // file is supabase/tests/test_sync_status_curated_sentence_survives.sql —
      // eight sections (0, S, C, O, D, P, PC, R), all eight biting on the FIRST
      // proof run, no reclassification, no waiver, no reduction from the planned
      // count. Nothing else moved: the three gates coupled to migration
      // 20260906120000 gained one entry in their RED-UNDER-SETUP apply lists and
      // no arm, and every one of their twins was re-observed biting AFTER the
      // coupling (0a; 1/A-3, 2/A-3, 3/F-3; and all 24 of
      // test_retention_orphaned_running.sql).
      // ⚠️ Worth more than the count: TWO of the eight arms (D, R) had to be
      // re-fixtured before they could fail at all. Their obvious fixture — a
      // curated sentence in computation_error, then the RPC — is masked by the
      // BEFORE UPDATE provenance trigger 20260906120000 STEP 3 adds, which
      // produces the SAME observable (both markers NULL) as the branch clears
      // the twin deletes. Both arms now run over a row INSERTed with markers
      // above a NULL sentence, which is the one state an UPDATE-only trigger
      // cannot reach. WAIVED_CEILING stays 0.
      expect(
        naive,
        `${file.name}: the naive substring count (${naive}) is not STRICTLY above the parser's anchored count (${parsed}). Either the parser stopped anchoring, or this file no longer carries the inflated shapes the anchor exists to exclude.`,
      ).toBeGreaterThan(parsed);
    }
    // RE-MEASURED 2026-09-07 (phase 164.7 plan 05): **380**, UP from 369,
    // across FORTY-SIX annotated files of a corpus that is itself one file
    // bigger (72 -> 73). ELEVEN new arms from TWO sources rather than one —
    // SEVEN in the new gate test_analytics_service_settings_and_vault_tick.sql
    // (identities 0, V1, U1, C1, R1, R2, R3; all seven biting on their proof
    // run) and FOUR in the two EXISTING ledger gates, arms K and L in each,
    // which complete the fail-closed truth table beside the existing arm A:
    // row MISSING, row FALSE, read RAISES, all three returning 0.
    // ⚠️ Worth more than the count: TWO of the new gate's twins had to be
    // REPLACED before they could fail at all, and both replacements were
    // measured rather than argued (164.7-02-NEUTER.log) — C1's planned
    // vault-key rename made arm U1 the first failure, and R3's planned
    // `DROP POLICY <t>_service_all` reported `no-red` because `service_role` is
    // BYPASSRLS, which is true of every such policy in this repository.
    // ⚠️ And what did NOT move: plan 04 re-pointed all 27 pre-existing
    // edit-kind twins in the two ledger gates at the superseding migration
    // 20260907130000 in the same commit as the apply-list extension, and
    // re-observed every one biting AFTER the re-point. Split across two commits
    // that would have been `no-red` on up to 27 arms, which WAIVED_CEILING = 0
    // cannot absorb. WAIVED_CEILING stays 0.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7, SQL-fixer pass): 380 -> 384. The
    // fixer grew test_analytics_service_settings_and_vault_tick.sql from 7 arms
    // to 11, and every one of the four carries its own prose anchor. MEASURED
    // on a clean-tree full-corpus lane run: `arms: 384/384/0`, `biting: 384`,
    // `lane-invocations: 384` (the two independent tallies AGREE), exit 0.
    // SEPARATED in the upper direction on a real run too — ARMS_FLOOR=385 gives
    // `ARMS_FLOOR regression: 384 biting arm(s) < floor 385` and exit 1.
    // ⚠️ CURRENCY 2026-09-11 (phase 164.8.6 VAULTTICKFIX, plan 05): 384 -> 392.
    // EIGHT new arms, every one carrying its own prose anchor, spread over
    // THREE annotated files rather than one — V2 and G1 in
    // test_analytics_service_settings_and_vault_tick.sql (plan 01: the
    // single-space vault key that must still RAISE, and service_role EXECUTE
    // handed back), and S1 / M1 / M2 in EACH of test_ledger_refresh_fanout.sql
    // and test_ledger_refresh_composite_arm.sql (plan 03: the whole-grantee-set
    // GRANT arm, and the dormancy instrument pair). The corpus stays at 73
    // files of which 46 are annotated, so FILES_FLOOR does not move.
    // ⛔ THIS PIN IS NOT `ARMS_FLOOR`, AND IT WENT STALE WITHOUT BEING NAMED.
    // It counts PROSE ANCHORS, not the runner's constant, so neither the runner
    // (which gates `bitingArms < armsFloor`) nor the ratchet below (which pins
    // `ARMS_FLOOR === twins - waivers`) can report it. Phase 164.8.6's plan 05
    // predicted the other two pins and missed this one; it surfaced only by
    // RUNNING the file. Re-pin it from a measurement, in the same commit as the
    // floor — a third derivation of the same corpus is a third way to go stale.
    // MEASURED on a clean-tree full-corpus lane run at the phase's final SQL
    // bytes: `arms: 392/392/0`, `biting: 392`, `lane-invocations: 392` (the two
    // independent tallies AGREE), `lane-blocked: 0 file(s)`, `lane-probe:
    // pg_cron AVAILABLE`, exit 0. SEPARATED in the upper direction on a real
    // run too — ARMS_FLOOR=393 gives `ARMS_FLOOR regression: 392 biting arm(s)
    // < floor 393` and exit 1. WAIVED_CEILING stays 0; waivers stay 0.
    // RECORD: 164.8.6-05-SUMMARY.md beside 164.8.6-05-FLOORS.log.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 01): 392 -> 393.
    // ONE new arm carrying its own prose anchor — arm P in
    // test_ledger_refresh_fanout.sql, proving that a stale, otherwise-eligible
    // strategy carrying the owner-only terminal lifecycle status IS enqueued.
    // It lands in a file already annotated, so the corpus stays at 73 files of
    // which 46 are annotated and FILES_FLOOR does not move. MEASURED on a
    // clean-tree full-corpus lane run at this plan's final SQL bytes:
    // `arms: 393/393/0`, `biting: 393`, `lane-invocations: 393` (the two
    // independent tallies AGREE), `lane-blocked: 0 file(s)`, `lane-probe:
    // pg_cron AVAILABLE`, `pending: 0`, `✅ No defects`, exit 0. WAIVED_CEILING
    // stays 0; waivers stay 0. RECORD: 164.5.1.1-01-SUMMARY.md.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 02): 393 -> 394.
    // ONE new arm carrying its own prose anchor — arm Q in the SAME file, the
    // cohort-agreement arm, which refuses any lifecycle status the catalogue
    // admits that the deployed fan-out does not name. Same file, so the corpus
    // stays at 73 files of which 46 are annotated and FILES_FLOOR does not
    // move. ⛔ THIS PIN IS STILL NOT `ARMS_FLOOR` — it counts PROSE ANCHORS, so
    // neither the runner's own floor nor the ratchet below can report it going
    // stale. It is moved here in the same commit as the floor, from the same
    // measurement, for the third time. MEASURED on a full-corpus lane run at
    // this plan's final SQL bytes: `arms: 394/394/0`, `biting: 394`,
    // `lane-invocations: 394` (the two independent tallies AGREE),
    // `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `pending: 0`,
    // `✅ No defects`, exit 0. WAIVED_CEILING stays 0; waivers stay 0.
    // RECORD: 164.5.1.1-02-SUMMARY.md.
    // ⚠️ CURRENCY 2026-09-18 (phase 164.1.1 PROBERCADENCE, plan 02): 397 -> 402.
    // FIVE new arms carrying their own prose anchors — O1, A1, N1, U1, V1 in
    // the SAME file plan 01 added, supabase/tests/test_prod_prober_cadence.sql
    // (the observer's own self-row on both branches, an absent contact read as
    // stale, the contact read narrowed to one producer, the destination's
    // second layer, and a missing key producing a refusal). It lands in a file
    // already annotated, so the corpus stays at 74 files of which 47 are
    // annotated and FILES_FLOOR does not move. ⛔ THIS PIN IS STILL NOT
    // `ARMS_FLOOR` — it counts PROSE ANCHORS, so neither the runner's own
    // floor nor the ratchet above can report it going stale. MEASURED on TWO
    // real full-corpus lane runs at this plan's final SQL bytes: `arms:
    // 402/402/0`, `biting: 402`, `lane-invocations: 402` (the two independent
    // tallies AGREE), `lane-blocked: 0 file(s)`, `lane-probe: pg_cron
    // AVAILABLE`, `pending: 0`, `✅ No defects`, exit 0; SEPARATED upward at
    // ARMS_FLOOR=403, which gave `ARMS_FLOOR regression: 402 biting arm(s) <
    // floor 403` and exit 1. WAIVED_CEILING stays 0; waivers stay 0. RECORD:
    // 164.1.1-02-SUMMARY.md.
    // ⚠️ CURRENCY 2026-09-19 (phase 164.5.1.4 SYNCCURSOR, review WR-05): 402 ->
    // 411. NINE new arms carrying their own prose anchors, all in ONE NEW
    // annotated gate, supabase/tests/test_strategy_sync_cursors_rls.sql — the
    // behavioural RLS gate over public.strategy_sync_cursors. Unlike the
    // 2026-09-17 and 2026-09-18 entries above this lands in a file that did not
    // previously exist in the annotated set, so FILES_FLOOR MOVES with it,
    // 47 -> 48, and the corpus denominator moves 74 -> 75. ⛔ THIS PIN IS STILL
    // NOT `ARMS_FLOOR` — it counts PROSE ANCHORS, so neither the runner's own
    // floor nor the ratchet above can report it going stale; it is moved here in
    // the same commit as the floor, from the same measurement, for the fourth
    // time. MEASURED over `scanCorpus` at this commit (the fast static
    // re-derivation, no lane): `filesTotal 75`, `annotated 48`, `totalAnchored
    // 411`, `waivers 0`, and the gate's own calibrated reading from the plan
    // that added it, `9/9 RED (identity ok)`, `biting: 9`, `lane-invocations: 9`.
    // WAIVED_CEILING stays 0; waivers stay 0, measured corpus-wide.
    // ⚠️ CURRENCY 2026-09-20 (phase 164.5.1.4 SYNCCURSOR, round 3): 412 -> 413.
    // ⛔ FIRST, THE BOOKKEEPING GAP IN THE ENTRY ABOVE: the 2026-09-19 note
    // records 402 -> 411 while the pin it sat on read 412. The un-narrated
    // 411 -> 412 step was round 2's POLICY 4 PRECONDITION arm in the same new
    // gate — narrated beside ARMS_FLOOR in scripts/mutation-runner/run.mjs and
    // nowhere else until now. This entry takes 412 -> 413, from 412.
    // +1: arm "0", the applied-ness gate, in the SAME already-annotated file
    // supabase/tests/test_strategy_sync_cursors_rls.sql. The gate briefly
    // shipped a `RAISE NOTICE 'SKIP:'; RETURN;` there; sql-tests fails a run on
    // a printed whole-file skip, so it was reverted to the house form — RAISE
    // EXCEPTION on the absent relation — and that revert created a new SECTION
    // carrying no twin, which is the parity defect
    // mutation-annotation-parser.test.ts flagged. The twin is a `sql` DROP step
    // and NOT a migration edit because migration 20260919120000 self-verifies
    // the relation it creates, so a renamed CREATE aborts the apply and no arm
    // can be the first failure — the same reasoning the ledger_refresh gates
    // record for their own arm 0. It lands in a file already annotated, so the
    // corpus stays at 75 files of which 48 are annotated and FILES_FLOOR stays
    // 48. ⛔ THIS PIN IS STILL NOT `ARMS_FLOOR` — it counts PROSE ANCHORS, so
    // neither the runner's own floor nor the ratchet below can report it going
    // stale; it is moved here in the same commit as the floor, from the same
    // measurement, for the fifth time. MEASURED over `scanCorpus` at this
    // commit (the fast static re-derivation, no lane): `filesTotal 75`,
    // `annotated 48`, `totalAnchored 413`, `twins 413`, `waivers 0`.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 04, FANOUT-GLOBAL-01 closure):
    // 413 -> 416. THREE new arms (one foreign-row calibration each in
    // test_strategy_analytics_stuck_computing_reaper.sql,
    // test_retention_orphaned_running.sql and
    // test_reconcile_dropped_enqueue_sweep.sql), all in already-annotated
    // files, so FILES_FLOOR and the 48/75 coverage ratio are unchanged.
    // MEASURED over `scanCorpus` at this commit (the fast static
    // re-derivation, no lane): `filesTotal 75`, `annotated 48`,
    // `totalAnchored 416`, `twins 416`, `waivers 0`.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 04, fix round): 416 -> 422. SIX
    // new arms closing a section-coverage gap (two each -- own-1/own and
    // foreign -- in the same three files above), all in already-annotated
    // files, so FILES_FLOOR and the 48/75 coverage ratio are unchanged.
    // MEASURED over `scanCorpus` at this commit (the fast static
    // re-derivation, no lane): `filesTotal 75`, `annotated 48`,
    // `totalAnchored 422`, `twins 422`, `waivers 0`.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 10,
    // [164.8.1-TEST-ANALYTICS-URL-PROD]): 422 -> 423. ONE new arm, D1, in the
    // already-annotated test_analytics_service_settings_and_vault_tick.sql — a
    // second transaction that reads the LIVE analytics destination row where the
    // database-identity marker names TEST and measures the allow-list constraint
    // where nobody has hand-set a marker. No file joined the annotated set, so
    // FILES_FLOOR and the 48/75 coverage ratio are unchanged.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425,
    // and the 48/75 coverage ratio MOVES to 49/76 — a NEW file,
    // supabase/tests/test_api_keys_sync_status_sign_in_failed.sql, with TWO new
    // arms (the D-11 arm B CHECK-widening gate). MEASURED over `scanCorpus` at
    // this commit (the fast static re-derivation, no lane): `filesTotal 76`,
    // `annotated 49`, `totalAnchored 425`, `twins 425`, `waivers 0`.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
    // 426. ONE new arm, 3, in the now-already-annotated
    // test_api_keys_sync_status_sign_in_failed.sql — the arm carrying the
    // mutation that file's pre-fix SUBSTRING probe passed clean (drop
    // 'complete', keep 'complete_with_warnings'). No file joined the annotated
    // set, so FILES_FLOOR and the 49/76 coverage ratio are UNCHANGED.
    // MEASURED over `scanCorpus` at this commit (the fast static re-derivation,
    // no lane): `filesTotal 76`, `annotated 49`, `totalAnchored 426`,
    // `twins 426`, `waivers 0`.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428.
    // TWO new arms, both named N (OPS-08-F2: a poisoned candidate beside a
    // healthy one), one in each of the already-annotated
    // test_ledger_refresh_fanout.sql (23 -> 24) and
    // test_ledger_refresh_composite_arm.sql (20 -> 21). No file joined the
    // annotated set, so FILES_FLOOR and the 49/76 coverage ratio are UNCHANGED.
    // MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed
    // `coverage: files 49/76` and `arms: 0/428/0` (428 annotated, 0 waived),
    // and the full lane run's biting count agreed (see run.mjs ARMS_FLOOR).
    const totalAnchored = annotated.reduce((n, f) => n + f.prose, 0);
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 1):
    // 428 -> 445. SEVENTEEN new arms: N2, T, N3, U, V1, V2 and W in each ledger
    // gate (fan-out 24 -> 31, composite 21 -> 28), and the three arms of the NEW
    // file test_cron_runs_rls.sql, which moves FILES_FLOOR 49 -> 50 and the
    // coverage ratio to 50/77. MEASURED: `node scripts/mutation-runner/run.mjs
    // --parse-only` printed `coverage: files 50/77` and `arms: 0/445/0`, and the
    // one full lane run agreed (see run.mjs ARMS_FLOOR).
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): 445 -> 449.
    // FOUR new arms: a W/deadlock sub-arm in each ledger gate (fan-out
    // 31 -> 32, composite 28 -> 29) and ANON 2 / USER 2 in test_cron_runs_rls.sql
    // (3 -> 5). No file joined the annotated set, so FILES_FLOOR stays 50.
    // MEASURED per file on narrowed lane runs (biting 32, 29, 5).
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453, the four arms L1-L4
    // of the NEW gate supabase/tests/test_mark_rpc_bridge_advisory_lock.sql.
    // MEASURED: this file's own run read `expected 453 to be 449`.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 449 -> 474.
    // TWENTY-FIVE new arms: the 24 of the NEW test_api_keys_account_identity.sql
    // (which moves FILES_FLOOR 50 -> 51 and the ratio to 51/78) and 6f CCXT in
    // test_api_keys_venue_identity_uniq.sql (7 -> 8). MEASURED: this test read
    // `expected 474 to be 449` at the old pin, and one full lane run printed
    // `coverage: files 51/78`, `arms: 474/474/0`, `biting: 474`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B pre-merge review fixes): 474 -> 483.
    // NINE new arms in the already-annotated test_api_keys_account_identity.sql
    // (24 -> 33). MEASURED: this test read `expected 483 to be 474` at the old
    // pin, and one full lane run printed `arms: 483/483/0`, `biting: 483`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484. ONE new arm,
    // HIST-lock, in the already-annotated test_api_keys_account_identity.sql
    // (33 -> 34). MEASURED: this test read `expected 484 to be 483` at the old
    // pin, and one full lane run printed `arms: 484/484/0`, `biting: 484`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485. ONE new arm,
    // HIST-retry, in the already-annotated test_api_keys_account_identity.sql
    // (34 -> 35). MEASURED: this test read `expected 485 to be 484` at the old
    // pin, and one full lane run printed `arms: 485/485/0`, `biting: 485`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486. ONE new arm,
    // HIST-tenant, in the already-annotated test_api_keys_account_identity.sql
    // (35 -> 36). MEASURED: this test read `expected 486 to be 485` at the old
    // pin, and one full lane run printed `arms: 486/486/0`, `biting: 486`.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487. ONE new arm,
    // HIST-requeued, in the already-annotated test_api_keys_account_identity.sql
    // (36 -> 37). MEASURED: this test read `expected 487 to be 486` at the old
    // pin, and one full lane run printed `arms: 487/487/0`, `biting: 487`.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491, the UNION.
    // Over the common base of 449: +4 (L1-L4, this branch) and +38 (origin/main:
    // 37 in test_api_keys_account_identity.sql, 6f CCXT). MEASURED by one full lane
    // run on the merged tree: `arms: 491/491/0`, `biting: 491`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506. FIFTEEN new arms,
    // all in the NEW gate supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql.
    // MEASURED: this file's own run read `expected 506 to be 491`, and one full lane
    // run printed `arms: 506/506/0`, `biting: 506`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507. ONE new arm,
    // W-LOWTWIN, in the same gate file (15 -> 16). MEASURED: this file's own run read
    // `expected 507 to be 506`, and one full lane run printed `arms: 507/507/0`, `biting: 507`.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509. TWO new
    // arms, W-C39SIB and W-C39INTRO, in the same gate file (16 -> 18). MEASURED: this file's own
    // run read `expected 509 to be 507`, and one full lane run printed `arms: 509/509/0`, `biting: 509`.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 513 -> 545. THIRTY-TWO arms,
    // all in the NEW gate supabase/tests/test_refresh_fanout_zero_snapshot_bootstrap.sql (plan 12,
    // carried onto this branch without its census commits). MEASURED: this file's own run read
    // `expected 545 to be 513`, and one full lane run printed `arms: 545/545/0`, `biting: 545`.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 545 -> 553. EIGHT arms, all in the NEW gate supabase/tests/test_compute_job_fence_errcode.sql. MEASURED: this file's own run read `expected 553 to be 545`, and one full lane run on the tree merged with origin/main printed `arms: 553/553/0`, `biting: 553`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 553 -> 555. TWO arms, R1 and R2, both in the NEW gate supabase/tests/test_enqueue_race_loss_40001.sql. MEASURED: this file's own run read `expected 555 to be 553`, and one full lane run on the tree merged with origin/main printed `arms: 555/555/0`, `biting: 555`.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 555 -> 556. ONE arm, R3, in the ALREADY-ANNOTATED supabase/tests/test_enqueue_race_loss_40001.sql (the api_key-target branch). MEASURED: this file's own run read `expected 556 to be 555`, and one full lane run printed `arms: 556/556/0`, `biting: 556`.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 556 -> 574. EIGHTEEN arms in TWO NEW gates, supabase/tests/test_sync_status_bridge_residues.sql (16) and supabase/tests/test_sync_status_bridge_lock.sql (2). MEASURED: this file's own run read `expected 574 to be 556`, and one full lane run on the tree merged with origin/main printed `arms: 574/574/0`, `biting: 574`.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 578 -> 591. THIRTEEN arms, all in the NEW gate supabase/tests/test_sync_status_analytics_scope.sql. MEASURED: this file's own run read `expected 591 to be 578`, and one full lane run printed `arms: 591/591/0`, `biting: 591`.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, founder D-09): 591 -> 593. TWO arms, D9 and D10, in the ALREADY-ANNOTATED supabase/tests/test_sync_status_analytics_scope.sql (a failed side-kind job never stamps computed_at; a genuine compute after it still does). MEASURED: one full lane run printed `arms: 593/593/0`, `biting: 593`.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, round 3 of the D-09 rework): 593 -> 597. FOUR arms, D11 to D14, in the ALREADY-ANNOTATED supabase/tests/test_sync_status_analytics_scope.sql (a transient side failure holds freshness through every retry; a counting success after a fast side failure still stamps; a failed row that carries a sentence stays failed; no row is manufactured). MEASURED: one full lane run read `arms: 597/597/0`.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, review fix round 4, founder D-10): 597 -> 599. TWO arms, D15 and D16, in the ALREADY-ANNOTATED supabase/tests/test_sync_status_analytics_scope.sql (a genuine recompute on a warned row is stamped by the side failure that follows it; a deferred side job leaves the row alone).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 599 -> 605: SIX arms, TRUNC 1 to TRUNC 6, all in the NEW gate supabase/tests/test_truncate_revoke_anon_authenticated.sql. MEASURED: this file's own run read `expected 605 to be 599`, and one full lane run printed `arms: 605/605/0`, `biting: 605`.
    // ⭐ CURRENCY 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main): 605 -> 610: FIVE arms, VERB 1 to VERB 5, added to the ALREADY-ANNOTATED test_truncate_revoke_anon_authenticated.sql. MEASURED by one full runner run (arms: 610/610/0).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 610 -> 615: FIVE arms, BTCUSD-grant, BTCUSD-noanon, BTCUSD-nowrite, BTCUSD-closedate-type and BTCUSD-unit-check, all in the NEW gate supabase/tests/test_btcusdview_native_balance.sql. MEASURED by one full runner run on this branch (arms: 615/615/0).
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 615 -> 630: +15 arms in the TWO NEW gates, test_cron_sync_tick.sql (8) and test_strategy_analytics_trade_fetch_provenance.sql (7), re-measured on the tree merged with origin/main (the BTCUSDVIEW 610 -> 615 above is already counted). MEASURED by one full runner run of the merged tree (`arms: 630/630/0`, `biting: 630`).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 638 -> 643: FIVE arms (0, C1, F1, A1, A2), all in the NAVBREACH gate supabase/tests/test_strategy_analytics_computed_at_success_only.sql. MEASURED: this file's own run read `expected 643 to be 638`, and one full lane run on the merged tree printed `arms: 643/643/0`, `biting: 643`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 638 -> 656, the NEW gate test_api_keys_history_reconstruct_marker.sql (18 arms). MEASURED: this file's run read `expected 656 to be 638`, and ONE full lane run printed `arms: 656/656/0`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, D-18): 656 -> 661, arms D1-D5 of the same gate. MEASURED: this file's run read `expected 661 to be 656`.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): 661 -> 668, arms B9-B12, D6-D7 and R5 of the same gate. MEASURED: this file's run read `expected 668 to be 661`.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 673 -> 683: TEN arms, all in the NEW gate supabase/tests/test_get_published_trade_venues.sql (TV-secdef, TV-searchpath, TV-shape, TV-anon-exec, TV-auth-exec, TV-1, TV-unpublished, TV-unpublished-composite, TV-strategy-keys, TV-distinct-lower).
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 638 -> 652: +14 arms (S1-S13 and G1) in the NEW gate supabase/tests/test_ops_staleness_check.sql. MEASURED by one full runner run (`arms: 652/652/0`, `biting: 652`). The ratchet read `expected 652 to be 638` here first.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 683 -> 697: the ops_staleness_check gate's FOURTEEN arms (S1-S13, G1) on the corpus that already holds DISCOVERYPHONE's ten. MEASURED: this file's run read `expected 697 to be 683`, and one full lane run on the committed merged tree printed `arms: 697/697/0`, `biting: 697`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 673 -> 684: +12 arms of the NEW gate test_refresh_fanout_owed_key_reconstruct.sql, -1 for arm N5 moved out of test_refresh_fanout_zero_snapshot_bootstrap.sql. MEASURED: this file's run read `expected 684 to be 673`, and ONE full lane run printed `arms: 684/684/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): 684 -> 689: +5 arms (O11, O11i, O11g, O12, O12g) of test_refresh_fanout_owed_key_reconstruct.sql. MEASURED: this file's run read `expected 689 to be 684`, and ONE full lane run printed `arms: 689/689/0`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): 689 -> 692: +3 arms (O13, O13l, O13r) of test_refresh_fanout_owed_key_reconstruct.sql. MEASURED: this file's run read `expected 692 to be 689`, and ONE full lane run on the committed tree read `biting: 692`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 697 -> 716, main's 697 plus the owed-key gate's 20 arms less N5 moved out of the 167.1.2 gate. MEASURED by ONE full runner run on the committed merge (`arms: 716/716/0`, `biting: 716`); this file read `expected 716 to be 697` first.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 716 -> 723, the anon grants gate's 7 arms. MEASURED: this file's run read `expected 723 to be 716`, and ONE full runner run on the committed merge printed `arms: 723/723/0`, `biting: 723`.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 723 -> 732: +10 arms of the NEW gate supabase/tests/test_sync_status_computed_at_runner_only.sql (N1 to N10), -1 for arm D15 retired from test_sync_status_analytics_scope.sql (21 -> 20). MEASURED: this file's run read `expected 732 to be 723`, and ONE full runner run on the merged tree printed `arms: 732/732/0`, `biting: 732`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 723 -> 740, the THREE new gates' 17 arms (8 + 3 + 6). MEASURED: this file's run read `expected 740 to be 723`, and ONE full runner run on the committed phase tree printed `arms: 740/740/0`.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: the corpus-derived pins (`totalAnchored`, `armsSeen`, the ARMS_FLOOR ratchet) read `expected 743 to be 740` before they were edited; the synthetic-log values here move with them.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): 752 -> 755, +3 biting arms (FL6 and FL7 in test_fan_in_lock_order_race.sql, OD8 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: this file's run read `expected 752 to be 755`, and ONE full runner run of the committed tree read `arms: 755/755/0`, `biting: 755`, `lane-invocations: 755`, `No defects`, exit 0.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): 755 -> 756, +1 biting arm (FL8 in test_fan_in_lock_order_race.sql, the retry bound). MEASURED: this file's run read `expected 756 to be 755`, and ONE full runner run of the committed tree printed `arms: 756/756/0`.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 723 -> 738, the okx archive rebuild gate's 15 arms. MEASURED by ONE full runner run (`arms: 738/738/0`, `biting: 738`).
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 771 -> 776, the sameday_empty gate's five arms. MEASURED: this pin read `expected 776 to be 771`, and ONE full runner run printed `arms: 776/776/0`.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): 776 -> 777, the sameday_empty gate's sixth arm (`sameday-empty-sibling-older`). MEASURED: this pin read `expected 777 to be 776`, and ONE full runner run printed `arms: 777/777/0`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 777 -> 788, the replace_allocator_equity_snapshots_window gate's eleven arms. MEASURED: this pin read `expected 788 to be 777`, and ONE full runner run printed `arms: 788/788/0`.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 788 -> 792, +4 arms (12-15) of test_replace_allocator_equity_snapshots_window.sql. MEASURED: this pin read `expected 792 to be 788`, and ONE full runner run printed `arms: 792/792/0`.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): totalAnchored 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): totalAnchored 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 2): totalAnchored 857 -> 862; copied from ONE full lane run (`coverage: files 83/110`, `arms: 862/862/0`, `biting: 862`), +5 twins in test_bridge_outcome_deltas_derived.sql (33 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): totalAnchored 862 -> 859 ; copied from ONE full lane run (`coverage: files 83/110`, `arms: 859/859/0`, `biting: 859`), R1, R2 and R5 of test_api_keys_history_reconstruct_marker.sql retired (D-04).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): totalAnchored 859 -> 791; copied from ONE full lane run (`coverage: files 79/106`, `arms: 791/791/0`, `biting: 791`), the four retired gate files (test_replace_allocator_equity_snapshots_window.sql 15, test_allocator_equity_pre_terminus_flag.sql 2, test_refresh_fanout_zero_snapshot_bootstrap.sql 31, test_refresh_fanout_owed_key_reconstruct.sql 20).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 194.2 FIGURERESIDUALS, plan 03, D-01): totalAnchored 811 -> 815; copied from ONE full lane run, +4 twinned arms 15 to 18 of test_get_verified_cohort_rank_gate.sql (arm 12 was rewritten, not added).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): totalAnchored 815 -> 830; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): totalAnchored 830 -> 845; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
// ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): totalAnchored 845 -> 846, the +1 twinned DPC-SKIP arm. MEASURED: this file's run read `expected 846 to be 845`; `--parse-only` printed `arms: 0/846/0`.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): totalAnchored 867 -> 891, the 24 twinned arms of the NEW gate test_mt5_server_clock_readings.sql (offset literals 866/868 -> 890/892 and the fixture's file count 82 -> 83 move with it). MEASURED: this file's run read `expected 891 to be 867`; `--parse-only` printed `coverage: files 83/110`, `arms: 0/891/0`, and the `--file` diagnostic run printed `arms: 24/24/0`, `biting: 24`, `file test_mt5_server_clock_readings.sql: sections 9 / judged 24 / annotated 24 / waived 0 / biting 24`.
    // ⭐ CURRENCY 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): totalAnchored 891 -> 901, the 10 twinned arms of the NEW gate test_profiles_email_sync.sql (offset literals 890/892 -> 900/902 and the fixture's file count 83 -> 84 move with it). MEASURED: `--parse-only` printed `coverage: files 84/111`, `arms: 0/901/0`, and plan 01's `--file` diagnostic run printed `arms: 10/10/0`, `biting: 10`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): totalAnchored 901 -> 910, the 9 twinned arms of the NEW gate test_auth_user_has_password.sql (offset literals 900/902 -> 909/911 and the fixture's file count 84 -> 85 move with it). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 01): totalAnchored 910 -> 914, the 4 twinned arms 6v-writes, 6v-check-blank, 6v-omitted and 6v-no-grant added to the EXISTING gate test_api_keys_venue_identity_uniq.sql (8 -> 12 sections; no file joined, 85 annotated). MEASURED: this test read `expected 914 to be 910` at the old pin, and `--parse-only` printed `coverage: files 85/112`, `arms: 0/914/0`. The synthetic-log literals below (910 -> 914, offset literals 909/911 -> 913/915, the per-file row 8 -> 12) move with it.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): this literal and the synthetic FULL-log literals below move 927 -> 940, +13 twinned arms: +11 in test_swap_account_slot.sql (13 -> 24) and +2 in test_api_keys_venue_identity_uniq.sql (12 -> 14: 6v-writes-ws, 6v-check-ws). No file joined, so the 86 annotated / 113 scanned counts do not move. MEASURED: this file's run read `expected 927 to be 940`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): totalAnchored 910 -> 979, the 69 twinned arms of the seven NEW phase gates (14 + 6 + 5 + 8 + 21 + 11 + 4). MEASURED: `--parse-only` printed `coverage: files 92/119`, `arms: 0/979/0`, and ONE full `node scripts/mutation-runner/run.mjs` run printed `arms: 979/979/0`, `biting: 979`, exit 0. Every derived literal below (scope 92/92, lane-invocations 979, offsets 978/980, `plus 92 baseline / 92 restore`, mean 3.8s) moves with it, as do the seven new per-file rows.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 13): totalAnchored 1020 -> 1021, +1 twinned arm (6v-owner-read) in the EXISTING gate test_api_keys_venue_identity_uniq.sql (14 -> 15 arms, 12 -> 13 sections; no file joins). The synthetic FULL-log literals below (arms, biting, lane-invocations, the mean line, the derived offsets 1019/1021 -> 1020/1022 and the per-file row) move with it. MEASURED: `--parse-only` printed `arms: 0/1021/0` and `coverage: files 93/120`.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): totalAnchored 1021 -> 1033, +12 twinned arms in the NEW gate test_commit_scenario_batch_venue_server_identity.sql (+1 file: 93 -> 94 annotated, 120 -> 121 files). MEASURED by `--parse-only` (`arms: 0/1033/0`, `coverage: files 94/121`) and the exit-2-by-design --file run of that gate (`arms: 12/12/0`, `biting: 12`, every arm RED (identity ok)).
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): totalAnchored 1033 -> 1041, +8 twinned arms in the NEW gate test_mt5_terminal_lease.sql (+1 file, +8 arms: 1033 -> 1041, 94 -> 95 annotated, 121 -> 122 files). MEASURED: `--parse-only` printed `arms: 0/1041/0`.
    // ⭐ CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): totalAnchored 1041 -> 1050, plan 10's +9 twinned arms (+5 in test_api_keys_venue_identity_uniq.sql, +4 in test_api_keys_account_identity.sql, no file joined) on top of main. MEASURED: `--parse-only` printed `coverage: files 95/122`, `arms: 0/1050/0` and `No static defects`.
    // ⭐ CURRENCY 2026-11-26 (poll_positions venue gate, migration 20261126180000): totalAnchored 1074 -> 1079, +5 twinned arms (P8, P8/sfox, P8/deribit, P9/binance, P9/bybit) in test_enqueue_poll_positions_cohort.sql, a file already annotated.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): totalAnchored 1079 -> 1085, +6 twinned arms (1a, 1b, 2a, 2b, 3, 4) in the NEW gate test_client_role_timeouts.sql. MEASURED: `--parse-only` printed `arms: 0/1085/0`, `coverage: files 97/124`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): totalAnchored 1085 -> 1099, +14 twinned arms (R1 to R8 in test_insert_api_key_rpc.sql, 1a, 1b, 2a, 2b, 3, 4 in test_api_keys_user_id_immutable.sql). MEASURED: `--parse-only` printed `arms: 0/1099/0`, `coverage: files 99/126`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): totalAnchored 1110 -> 1117, +7 twinned arms (GRANT 1, GRANT 2, GRANT 3, GRANT 4, WRITE 1, WRITE 2, KEEP 1 in test_strategy_analytics_anon_grants.sql). MEASURED: `--parse-only` printed `arms: 0/1117/0`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): totalAnchored 1099 -> 1100, +1 twinned arm (R9 in test_insert_api_key_rpc.sql). MEASURED: `--parse-only` printed `arms: 0/1100/0`.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): totalAnchored 1126 -> 1132, +6 twinned arms (2s, 2a, 2b, 2c, 2w in test_api_keys_insert_not_client_writable.sql, '5c fence restored' in test_api_keys_exchange_not_user_writable.sql). MEASURED: `--parse-only` printed `arms: 0/1132/0` and `coverage: files 101/128`.
    // ⭐ CURRENCY 2026-11-28 (Phase 243 DBBACKSTOP, plan 10 fix round 1, WR-02 + RLS-M1): totalAnchored 1132 -> 1134, +2 twinned `sql`-step arms (2w-m, 2w-q) in test_api_keys_insert_not_client_writable.sql, 8 -> 10. MEASURED: `--parse-only` printed `arms: 0/1134/0`.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): totalAnchored 1134 -> 1143, the 9 twinned arms of the NEW gate test_compute_job_seed_hold.sql.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): totalAnchored 1143 -> 1118, MEASURED: `--parse-only` printed `arms: 0/1118/0` and ONE full run printed `arms: 1118/1118/0`, `biting: 1118`; the NEW test_deadleftovers_drop.sql (+11), two gate files deleted, ARM G1 retired.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): totalAnchored 1118 -> 1127 (and the fixture `coverage` and leg counts 101/128 -> 102/129), the 9 twinned arms of the NEW test_log_audit_event_worker_only_deny.sql. MEASURED: `--parse-only` printed `arms: 0/1127/0` and ONE full run printed `arms: 1127/1127/0`, `biting: 1127`.
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix SFH M1): totalAnchored 1127 -> 1128 (the fixture log's 1127 pins and their derived offsets move with it, and the per-file row of test_deadleftovers_drop.sql 11 -> 12), +1 twinned arm, C3, the INT-01 exact-match UPDATE. MEASURED: `--parse-only` printed `arms: 0/1128/0` and the `--file` diagnostic run printed `arms: 12/12/0`, `biting: 12`, `file test_deadleftovers_drop.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): 1140 -> 1145, derived from ARMS_FLOOR (+5 arms in the NEW test_apply_test_ledger_class.sql; MEASURED `--parse-only` `arms: 0/1145/0`).
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): 1167 -> 1170, derived from ARMS_FLOOR (+3 twinned arms, KA1, KA2 and SK5, in test_ledger_refresh_fanout.sql).
    // ⭐ CURRENCY 2026-12-02 (Phase 246 ALERTREADERS, plan 10 and review fixes): 1145 -> 1167, derived from ARMS_FLOOR (+22 arms in test_ops_staleness_check.sql, 16 -> 38; MEASURED ONE full run `arms: 1167/1167/0`, `biting: 1167`).
    // ⭐ CURRENCY 2026-12-06 (Phase 265 CARRIEDMEDIUMS, plans 01 and 02, re-based onto Phase 266): +2 twinned arms (6v-check-normal-form in test_api_keys_venue_identity_uniq.sql, a `sql` twin; SWAP-lockset in test_swap_account_slot.sql, an `edit` twin), no file joined. MEASURED on the merged tree: `--parse-only` printed `coverage: files 103/130`, `arms: 0/1172/0`.
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): 1172 -> 1180, +8 twinned arms D1 to D8 in the NEW test_prod_prober_dispatch.sql. MEASURED off the failing assertion (`expected 1172 to be 1180`) and the full lane run's `arms: 1180/1180/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): 1180 -> 1191, +11 twinned arms in the NEW test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1191 to be 1180`) and `--parse-only`'s `arms: 0/1191/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, review CR-01 fix): 1191 -> 1192, +1 twinned arm (SUPERSEDED) in test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1192 to be 1191`) and `--parse-only`'s `arms: 0/1192/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, round-2 review fix): 1192 -> 1194, +2 twinned arms (SUPERSEDED-NEW-ROW, LOCK-BEFORE-WRITE) in test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1194 to be 1192`) and `--parse-only`'s `arms: 0/1194/0`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review fix): 1194 -> 1199, +5 twinned arms (SUPERSEDED-INFLIGHT-WRITER, INFLIGHT-OTHER-STRATEGY, INFLIGHT-STATUS, INFLIGHT-KIND, INFLIGHT-CHAIN-EXCLUDED) in test_refresh_snapshot_capture_restore.sql. MEASURED off the failing assertion (`expected 1199 to be 1194`) and `--parse-only`'s `arms: 0/1199/0`; the file's DIAGNOSTIC run printed `arms: 19/19/0`, `biting: 19`.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): 1199 -> 1200, +1 twinned arm (SUPERSEDED-QUEUED-WRITER) in test_refresh_snapshot_capture_restore.sql. MEASURED: `--parse-only` printed `arms: 0/1200/0`; the DIAGNOSTIC run of the file printed `arms: 20/20/0`, `biting: 20`.
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE): 1200 -> 1215, +15 twinned arms 1 to 15 in the NEW test_clear_compute_job_seed_hold.sql. MEASURED `--parse-only` `arms: 0/1215/0` and the DIAGNOSTIC run's `arms: 15/15/0`; the synthetic FULL log's arms/biting/lane-invocations/mean lines, the 1214/1215/1216 offsets, the legs 105 -> 106, coverage 105/132 -> 106/133 and the per-file rows (the NEW file's `sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`) moved with it.
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): 1215 -> 1225, +10 twinned arms in the NEW test_anon_dollar_columns_revoke.sql. MEASURED: ONE full run printed `arms: 1225/1225/0`, `biting: 1225`.
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): 1225 -> 1249, +24 twinned arms in the NEW test_read_strategy_dollar_figures.sql. MEASURED: ONE full run printed `arms: 1249/1249/0`, `biting: 1249`; the failing assertion before the move read `expected 1249 to be 1225`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 1269 -> 1364, +95 twinned arms (+38 test_key_lifecycle_recompute.sql NEW, +56 test_key_lifecycle_tombstone.sql NEW, +1 test_api_keys_account_identity.sql). MEASURED: ONE full run printed `arms: 1364/1364/0`, `biting: 1364`; the failing assertion read `expected 1364 to be 1269`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes WR-02, WR-03, SFH-01): 1364 -> 1373, +9 twinned arms (+3 test_key_lifecycle_tombstone.sql 56 -> 59, +6 test_key_lifecycle_recompute.sql 38 -> 44). MEASURED: ONE full run printed `arms: 1373/1373/0`, `biting: 1373`; the failing assertion read `expected 1373 to be 1364`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2: R2-01, R2-02, R2-03): 1373 -> 1378, +5 twinned arms (+4 test_key_lifecycle_tombstone.sql 59 -> 63, +1 test_key_lifecycle_recompute.sql 44 -> 45). MEASURED: ONE full run on the final bytes, exit 0, printed `arms: 1378/1378/0` and `biting: 1378`; the failing assertion read `expected 1378 to be 1373`.
    // ⭐ CURRENCY 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): 1378 -> 1379, +1 twinned arm (test_key_lifecycle_tombstone.sql 63 -> 64). MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1379/0`; the `--file` run of the gate printed `arms: 64/64/0`, `biting: 64`.
    // ⭐ CURRENCY 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): 1379 -> 1386, +7 twinned arms (test_ops_staleness_check.sql 38 -> 45). MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1386/0`; the `--file` run of the gate printed `arms: 45/45/0`, `biting: 45`.
    // ⭐ CURRENCY 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): 1386 -> 1399, +13 twinned arms (test_key_lifecycle_tombstone.sql 64 -> 77). MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1399/0`; the `--file` run of the gate printed `arms: 77/77/0`, `biting: 77`.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 1432 -> 1441, +9 twinned arms (8 in the new test_key_link_race.sql, 1 in test_key_lifecycle_tombstone.sql). MEASURED: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1441/0`; the `--file` runs printed `biting: 8` (test_key_link_race.sql) and `biting: 83` (test_key_lifecycle_tombstone.sql).
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): 1441 -> 1452, KD-SWEEP-CRON-OLDER-KEY, -OLDER-MEMBER, -SAME-TIME-KEY, -SAME-TIME-MEMBER, -SUBMITTED, -EDITED, -WINDOW, -EDITED-WINDOWS, -WORKER-WRITE and -NEW-KEY in test_key_lifecycle_tombstone.sql (83 -> 93), KR9 in test_key_link_race.sql (8 -> 9).
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224056200_blocked_draft_does_not_stop_the_sweep.sql): 1484 -> 1494, KD-SWEEP-CRON-BLOCKED, -BLOCKED-REPORT, -OWNER-CAP, -CAP-TURN, -KEY-INDEX and -NO-FULL-READ in test_key_lifecycle_tombstone.sql, KR10 to KR13 in test_key_link_race.sql (93 -> 99).
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056600_intro_requests_written_by_the_server.sql): 1505 -> 1495, ten arms retired because the policy they tested is gone.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): 1495 -> 1500, the five arms of the new test_internal_columns_and_unused_rules.sql.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql): 1500 -> 1502, arms 6 and 7 of test_get_published_trust_signals.sql.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056900_intro_request_reads.sql): 1502 -> 1503, CR-NOTE in test_direct_database_access.sql.
    // MERGE 2026-12-31: the two notes below count from the same base; the numbers here hold both.
    // ⭐ CURRENCY 2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql): 1503 -> 1506, arms Q1 to Q3 of test_sync_status_marked_refresh_protected.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): 1503 -> 1535, the 32 arms of test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058800_clear_erased_log_details.sql): 1535 -> 1543, the eight L arms of test_sanitize_user_personal_text.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): 1546 -> 1550, the 4 arms of test_trades_erased_owner.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): 1550 -> 1564, the 14 arms of test_deletion_request_insert.sql.
    // ⭐ CURRENCY 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): 1564 -> 1572, +8 twinned arms: O to U in test_ledger_refresh_staleness.sql (24 sections) and TB1 in test_ledger_refresh_fanout.sql (51 sections).
    expect(totalAnchored).toBe(1572);
    // ⭐ CURRENCY 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): totalAnchored 1100 -> 1109, +9 twinned arms (1a, 1b, 1c, 2, 3, 4, 5a, 5b, 6) in the NEW gate test_strategy_analytics_unit_segments.sql (+1 file, 99 -> 100 annotated, 126 -> 127 files). MEASURED: `--parse-only` printed `arms: 0/1109/0` and `coverage: files 100/127`; the --file diagnostic run printed `arms: 9/9/0`, `biting: 9`.
  });
});

describe("FILES_FLOOR ratchet", () => {
  it("matches the measured corpus exactly — drift in EITHER direction fails", () => {
    const { annotated, filesTotal } = rederive();
    expect(
      annotated.length,
      annotated.length < FILES_FLOOR
        ? `REGRESSION: ${annotated.length} of ${filesTotal} gate files are annotated, below the pinned floor of ${FILES_FLOOR}. Annotations were removed.`
        : `RATCHET STALE: ${annotated.length} of ${filesTotal} gate files are now annotated but FILES_FLOOR is still ${FILES_FLOOR}. Raise FILES_FLOOR in scripts/mutation-floors.mjs to ${annotated.length}.`,
    ).toBe(FILES_FLOOR);
  });

  it("is a positive integer — a floor of 0 could never fire", () => {
    expect(Number.isInteger(FILES_FLOOR)).toBe(true);
    expect(FILES_FLOOR).toBeGreaterThan(0);
  });
});

describe("ARMS_FLOOR ratchet", () => {
  it("exists as a named constant and is a non-negative integer", () => {
    // Guards against silent deletion.
    expect(Number.isInteger(ARMS_FLOOR)).toBe(true);
    expect(ARMS_FLOOR).toBeGreaterThanOrEqual(0);
  });

  it("never demands more biting arms than the corpus actually declares", () => {
    const totalTwins = rederive().perFile.reduce((n, f) => n + f.twins, 0);
    expect(ARMS_FLOOR).toBeLessThanOrEqual(totalTwins);
  });

  it("is PINNED now that the corpus carries twins — a floor of 0 cannot fire", () => {
    // ⚠️ THIS IS THE ASSERTION THAT CLOSED WINDOWS.md ENTRY 27. Plan 05 shipped
    // ARMS_FLOOR = 0 knowing it could not fire, and wrote this expectation to
    // flip the instant twins appeared. Plan 164.3-08 measured the first green
    // full-corpus run (30/30/0, exit 0, 2026-08-29) and pinned it at 30.
    // A floor invented before that measurement would have been the
    // fabricated-baseline defect; one left at 0 afterwards is a dead control.
    const totalTwins = rederive().perFile.reduce((n, f) => n + f.twins, 0);
    if (totalTwins === 0) {
      expect(ARMS_FLOOR).toBe(0);
    } else {
      expect(
        ARMS_FLOOR,
        `The corpus declares ${totalTwins} RED-UNDER-M twin(s). ARMS_FLOOR must be pinned from a measured full-corpus run (plan 164.3-08), not left at 0.`,
      ).toBeGreaterThan(0);
    }
  });

  it("equals the number of NON-WAIVED twins — the biting count the run measured", () => {
    // ⛔ THE RATCHET'S OTHER DIRECTION, and it is what makes waiver creep
    // visible (T-164.3-21). `biting` in run.mjs is executed-minus-defects, and
    // on a green run every non-waived twin executes and bites — so the floor
    // and the non-waived twin count are the same number by construction.
    // If they drift apart, either an arm was converted to a waiver (the floor
    // must come down, deliberately and in review) or twins were added (the
    // ratchet is stale and must be raised). Both are edits somebody makes on
    // purpose; neither may happen silently.
    //
    // Re-derived here from the corpus with this file's own regexes — NOT read
    // back from run.mjs, which is the artifact under test.
    const perFile = rederive().perFile;
    const twins = perFile.reduce((n, f) => n + f.twins, 0);
    const waivers = perFile.reduce((n, f) => n + f.waivers, 0);
    if (twins === 0) return;
    expect(
      ARMS_FLOOR,
      `The corpus declares ${twins} twin(s) of which ${waivers} are waivers, so a green run bites ${twins - waivers}. ARMS_FLOOR is ${ARMS_FLOOR}. Update the floor in scripts/mutation-floors.mjs from a MEASURED run, never from this number.`,
    ).toBe(twins - waivers);
  });
});

describe("WAIVED_CEILING — the waiver count is bounded from ABOVE, in lockstep with the floors", () => {
  // ⛔ THE HOLE (164.3.1 red team). A waiver is a counted twin: it satisfies
  // parity, raises `filesAnnotated`/`armsAnnotated`, never spawns a lane and
  // never lowers `biting`. ARMS_FLOOR catches an EXISTING arm converted to a
  // waiver (biting drops) but not a NEW prose marker paired with a waiver twin
  // — annotated coverage could be inflated across all 70 unannotated files
  // with zero new arms and every floor green. So the count is pinned at its
  // measured value and drift in EITHER direction fails, exactly as
  // FILES_FLOOR / ARMS_FLOOR are pinned above.
  it("is a non-negative integer", () => {
    expect(Number.isInteger(WAIVED_CEILING)).toBe(true);
    expect(WAIVED_CEILING).toBeGreaterThanOrEqual(0);
  });

  it("matches the measured corpus exactly — drift in EITHER direction fails", () => {
    // Re-derived with this file's own regex, NOT read back from run.mjs.
    const waivers = rederive().perFile.reduce((n, f) => n + f.waivers, 0);
    expect(
      WAIVED_CEILING,
      waivers > WAIVED_CEILING
        ? `WAIVER CREEP: the corpus declares ${waivers} waiver(s), above the pinned ceiling of ${WAIVED_CEILING}. Each waiver is an arm the runner will never prove can fail — raising WAIVED_CEILING in scripts/mutation-floors.mjs is a reviewed edit, never a side effect.`
        : `CEILING STALE: the corpus declares ${waivers} waiver(s) but WAIVED_CEILING is ${WAIVED_CEILING}. Lower it to ${waivers} so a re-added waiver is caught.`,
    ).toBe(waivers);
  });

  it("the runner compares armsWaived against it in the gate path, and ci.yml reads the same constant", () => {
    const src = readFileSync(RUNNER_PATH, "utf8");
    expect(src).toMatch(/if \(armsWaived > waivedCeiling\)/);
    expect(src).toContain("WAIVED_CEILING exceeded:");
    const ci = readFileSync(CI_PATH, "utf8");
    expect(ci).toContain("m.FILES_FLOOR, m.ARMS_FLOOR, m.WAIVED_CEILING");
    expect(ci).toContain('if [ "$arms_waived" -gt "$waived_ceiling" ]');
    // No literal restated in the workflow.
    expect(ci).not.toMatch(/waived_ceiling" -(eq|ne|lt|gt) "?[0-9]/);
  });
});

describe("IN-05 — CI's floor and the runner's floor bound the SAME quantity", () => {
  // `run.mjs` compares ARMS_FLOOR to `biting` = executed minus (no-red +
  // wrong-first-failure). The ci.yml assertion parsed `arms: E/A/W` and
  // compared raw E to the same constant, then reported an "ARMS_FLOOR
  // regression" naming a quantity the constant was never measured against. On
  // a run with any non-biting arm the two disagree. Two meanings under one
  // name is how a floor decays into a number nobody compares.
  const RUNNER = "scripts/mutation-runner/run.mjs";
  const CI = ".github/workflows/ci.yml";

  it("the runner prints a distinct `biting:` line on a real run", () => {
    // Asserted on the source rather than by running the lane (which needs
    // PostgreSQL): the print must exist in the gate path, and it must be the
    // same variable the floor comparison uses.
    const src = readFileSync(RUNNER, "utf8");
    expect(src).toMatch(/log\(`biting: \$\{bitingArms\}/);
    expect(src).toMatch(/if \(bitingArms < armsFloor\)/);
    // And the floor must NOT be compared against raw executed any more.
    expect(src).not.toMatch(/if \(armsExecuted < armsFloor\)/);
  });

  // 30 s: a real-corpus spawn, matching the sibling spawn tests' budget.
  it("`--parse-only` deliberately does NOT print it — so CI's demand for it also catches a mode swap", { timeout: 30_000 }, () => {
    const res = spawnSync("node", [RUNNER, "--parse-only"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    expect(res.status).toBe(0);
    expect(out).toMatch(/^arms: 0\//m);
    expect(out).not.toMatch(/^biting: /m);
    // 164.4-01: the classification is printed in BOTH modes, so the static mode
    // and the gate say the same thing about the same corpus. This is the arm
    // that runs the REAL runner — the GREEN_LOG fixture below is synthetic, and
    // a fixture alone would not notice the runner dropping the line.
    const printed = out.match(/^unreachable: (\d+) file\(s\) .*$/m);
    expect(printed, "`--parse-only` must print the `unreachable:` line too").not.toBeNull();
    const named = (printed?.[0].match(/[A-Za-z0-9_]+\.sql/g) ?? []).length;
    expect(named, "the line must NAME every file it counts").toBe(Number(printed?.[1]));
    expect(out).toMatch(/^ {2}pending: \d+ idiom file\(s\) without RED-UNDER — /m);

    // 164.4-01: the PER-FILE ROW, on REAL runner output. Until 2026-09-02 that
    // row was asserted only against the synthetic GREEN_LOG below, so a wording
    // change in `logPerFileRows` stayed green in vitest and surfaced only as a
    // CI MEASURE_FAIL from the count-recheck step. The regex is the shape
    // ci.yml greps, re-spelled here deliberately (the two readers must agree
    // about the same bytes without one being derived from the other).
    const ROW_RE =
      /^ {2}file .+: sections \d+ \/ judged \d+ \/ annotated \d+ \/ waived \d+ \/ biting \d+$/gm;
    const rows = out.match(ROW_RE) ?? [];
    expect(
      rows.length,
      `\`--parse-only\` must print the per-file row ci.yml greps; printed:\n${out}`,
    ).toBeGreaterThan(0);
    // The same cross-check ci.yml makes: one row per counted annotated file.
    const cov = out.match(/^coverage: files (\d+)\/\d+$/m);
    expect(cov, "`--parse-only` must print the coverage line").not.toBeNull();
    expect(
      rows.length,
      "one row per annotated file — a file counted as coverage but not described (or the reverse)",
    ).toBe(Number(cov?.[1]));
  });

  it("ci.yml reads the `biting:` line and no longer compares ARMS_FLOOR to executed", () => {
    const ci = readFileSync(CI, "utf8");
    expect(ci).toContain("^biting: [0-9]+ ");
    expect(ci).toContain("ARMS_FLOOR regression: $biting biting arm(s)");
    expect(
      ci,
      "ci.yml still compares raw executed arms to ARMS_FLOOR — the quantity the constant was not measured against.",
    ).not.toContain('if [ "$arms_executed" -lt "$arms_floor" ]');
    // The executed-is-zero MEASURE_FAIL must survive: it is the arm that
    // catches a --parse-only swap.
    expect(ci).toContain('if [ "$arms_executed" -eq 0 ]');
  });
});

describe("SP-C02 — the runner's `--self-test` is WIRED into CI, before the corpus run, unwrapped", () => {
  // ⛔ THE DEFECT. `node scripts/mutation-runner/run.mjs --self-test` was
  // invoked by NOTHING (verified by repo-wide grep), while both sibling jobs
  // run theirs. It is the SOLE proof that the runner's defect kinds can still
  // fire: the full-corpus run CI does execute is GREEN BY CONSTRUCTION at
  // 30/30, so a runner whose defect reporting was disabled would still print
  // `arms: 30/30/0`, clear both floors and exit 0. Vitest covers `neuterArm`,
  // the floors and the identity helpers — never `runCorpus`'s defect reporting,
  // which needs a cluster. So "0 defects" was a number nothing could
  // contradict.
  const CI_TEXT = readFileSync(CI_PATH, "utf8");

  /**
   * The predicate under test, written over ARBITRARY TEXT so it can be
   * calibrated against a copy of ci.yml with the step removed. A predicate only
   * ever applied to the passing input is not evidence.
   */
  const bareRunLines = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(
        (l) => l.startsWith("run:") && l.includes("mutation-runner/run.mjs"),
      );

  it("ci.yml invokes it with the EXACT bare command from the script's own header", () => {
    // Mode identity (164.3-RESEARCH Pitfall 2, and this repo's measured
    // gstack-evidence case where a WRAPPED run reddened a suite a direct run
    // passed). Pinning the bare `run:` line stops a future edit adding `npm
    // run`, `npx`, a `|| true`, or a shell wrapper.
    expect(bareRunLines(CI_TEXT)).toEqual([
      "run: node scripts/mutation-runner/run.mjs --self-test",
    ]);
    // It must be the command the script documents, not a variant invented here.
    const header = readFileSync(RUNNER_PATH, "utf8").slice(0, 4000);
    expect(header).toContain("node scripts/mutation-runner/run.mjs --self-test");
  });

  it("CALIBRATION: the same predicate reports the step ABSENT when it is removed", () => {
    // Without this arm, the assertion above could be satisfied by a predicate
    // that matches anything — the shape SP-C01 found one describe block away.
    const without = CI_TEXT.replace(
      "        run: node scripts/mutation-runner/run.mjs --self-test\n",
      "",
    );
    expect(without, "the deletion must actually change the text").not.toBe(CI_TEXT);
    expect(bareRunLines(without)).toEqual([]);
  });

  it("the self-test step comes BEFORE the corpus run — a clean scan proves nothing from a defanged detector", () => {
    const selfTestAt = CI_TEXT.indexOf(
      "run: node scripts/mutation-runner/run.mjs --self-test",
    );
    const corpusAt = CI_TEXT.indexOf(
      'node scripts/mutation-runner/run.mjs > "$RUNNER_LOG" 2>&1',
    );
    expect(selfTestAt, "the self-test invocation is missing").toBeGreaterThan(-1);
    expect(corpusAt, "the corpus invocation is missing").toBeGreaterThan(-1);
    expect(selfTestAt).toBeLessThan(corpusAt);
    // Both live in the SAME job. A self-test wired into some other job would
    // satisfy the ordering above while proving nothing about `sql-mutation`.
    const job = sliceBetweenAnchors(CI_TEXT, "\n  sql-mutation:", "\n  plan-anchor-verify:");
    expect(job.length, "the sql-mutation job slice must be non-empty").toBeGreaterThan(1000);
    expect(job).toContain("run: node scripts/mutation-runner/run.mjs --self-test");
    expect(job).toContain('node scripts/mutation-runner/run.mjs > "$RUNNER_LOG" 2>&1');
    // Nothing in the job may soften a failure into a pass.
    expect(job).not.toContain("continue-on-error");
    expect(job).not.toContain("run.mjs --self-test || true");
  });

  it("every defect kind is either exercised by the self-test or on the reviewed not-covered list — ranged over the runner's OWN list", () => {
    // The two sets are derived, never restated: DEFECT_KINDS is exported by
    // run.mjs, and the exercised set is read out of selfTest()'s source. A new
    // kind added without a scenario fails here BY NAME.
    const src = readFileSync(RUNNER_PATH, "utf8");
    const selfTestBody = src.slice(anchorIndex(src, "function selfTest()"));
    expect(selfTestBody.length, "selfTest() must be findable in the source").toBeGreaterThan(1000);
    const exercised = new Set(
      [...selfTestBody.matchAll(/kind === "([a-z-]+)"/g)].map((m) => m[1]),
    );
    expect(DEFECT_KINDS.length, "an empty kind list would make this arm vacuous").toBeGreaterThan(5);
    expect(exercised.size, "the self-test must assert on at least one kind").toBeGreaterThan(0);
    // Every kind the self-test names must be a real kind — a typo here would
    // silently make a scenario assert on something that can never be reported.
    for (const k of exercised) expect(DEFECT_KINDS).toContain(k);

    const uncovered = DEFECT_KINDS.filter((k: string) => !exercised.has(k)).sort();
    // ⚠️ EXACT SET, so this list cannot grow silently. Each entry is a kind the
    // self-test does not construct, and each has a reason:
    //   parity / bad-file-ref — static, and covered by --parse-only and
    //     by the parser's own vitest file;
    //   baseline / restore / dirty-checkout — each needs a corpus deliberately
    //     broken in a way that would also break the fixture corpus for every
    //     other scenario. NAMED here rather than implied, so the gap is visible
    //     instead of absent.
    //   neuter-missed LEFT this list in 164.3.1-11: the compound-head corpus
    //     entry (fixtures/selftest/compound-head-gate.sql, scenario 9) refuses
    //     a neuter INSIDE its own file — the [R4-C01] `SET ROLE postgres; IF
    //     NOT ok THEN` shape — without touching the corpus every other scenario
    //     shares, so the kind is now exercised through a real lane.
    //   absurdity (164.3.1-10) LEFT this list 2026-09-02: `runCorpus` takes an
    //     injectable lane runner, and scenario 14 drives a stub that never
    //     touches `laneTally` through the REAL verdict loop — executed=N with
    //     lane-invocations=0 by construction — so the FIRE direction is now a
    //     permanent, cluster-free scenario rather than a one-off neuter
    //     recorded in a SUMMARY. `lane-unrunnable` (scenario 15) is exercised
    //     the same way.
    //   parse LEFT this list in 164.4-01: scenario 16 drives
    //     fixtures/selftest/fixture-target-gate.sql, whose twin targets a
    //     pg-lane stand-in, and asserts the `parse` defect naming the stand-in.
    //     ⚠️ That scenario's NEGATIVE assertion about the apply-list kind is
    //     deliberately spelled through the kind LIST rather than an equality,
    //     because this extractor scans SOURCE — comments included — and would
    //     read the absence-assertion as coverage: a kind credited as exercised
    //     by an arm that only proves it did not appear.
    //   lane-blocked-stale (164.4-03) was NEVER on this list: scenario 17
    //     drives the lane-blocked fixture pair with an injected probe leg,
    //     AVAILABLE against absent, and asserts the AVAILABLE arm exits 1 with
    //     the defect naming the still-classified file while the absent arm
    //     exits 0 with none. Same corpus, same stub, one marker apart.
    expect(uncovered).toEqual([
      "bad-file-ref",
      "baseline",
      "dirty-checkout",
      "parity",
      "restore",
    ]);
    // The six kinds SP-C02 names as the self-test's whole purpose, plus
    // neuter-missed (164.3.1-11, scenario 9), absurdity (scenario 14),
    // lane-unrunnable (scenario 15), parse (164.4-01, scenario 16) and
    // lane-blocked-stale (164.4-03, scenario 17) — see the list above.
    expect([...exercised].sort()).toEqual([
      "absurdity",
      "floor",
      "identity-rewrite",
      "lane-blocked-stale",
      "lane-unrunnable",
      "neuter-missed",
      "no-red",
      "occurrence-mismatch",
      "parse",
      "synthesised-identity",
      "wrong-first-failure",
    ]);
  });
});

describe("SP-L02 — the meta-command preflight cannot report 'clean' for a file it could not read", () => {
  // ⛔ Each grep in that step ended `>/dev/null 2>&1`, and the second redirect
  // discards the ERROR channel: grep exits 0 on a hit, 1 on none, and >= 2 when
  // it could not read the file at all — so an unreadable or unstattable file
  // read as CLEAN. The step's own MEASURE_FAIL covered only a zero-length glob.
  //
  // ⭐ These arms EXTRACT AND RUN THE REAL `run:` BLOCK from ci.yml. Copying it
  // into the test would produce a second program that can agree with itself
  // while CI's diverges — the defect class this phase exists for. What runs
  // here is the workflow's own text.

  /** The step's `run:` block, dedented, straight out of ci.yml. */
  function preflightScript(): string {
    const ci = readFileSync(CI_PATH, "utf8");
    const stepAt = ci.indexOf(
      "- name: Preflight - reject psql meta-commands in every file the runner executes",
    );
    expect(stepAt, "the preflight step was renamed or removed").toBeGreaterThan(-1);
    const runAt = ci.indexOf("\n        run: |\n", stepAt);
    expect(runAt, "the preflight step no longer carries a `run: |` block").toBeGreaterThan(-1);
    const body = ci.slice(runAt + "\n        run: |\n".length);
    const out: string[] = [];
    for (const line of body.split("\n")) {
      if (line.trim() !== "" && !line.startsWith("          ")) break;
      out.push(line.slice(10));
    }
    return out.join("\n");
  }

  /** Run it in a throwaway tree carrying the globs it scans. */
  function runPreflight(files: Record<string, string>, lock?: string) {
    const dir = mkdtempSync(join(tmpdir(), "preflight-"));
    try {
      for (const [rel, content] of Object.entries(files)) {
        const abs = join(dir, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
      const script = join(dir, "preflight.sh");
      writeFileSync(script, preflightScript());
      if (lock) chmodSync(join(dir, lock), 0o000);
      const res = spawnSync("bash", [script], {
        cwd: dir,
        encoding: "utf8",
      });
      if (lock) chmodSync(join(dir, lock), 0o644);
      return { status: res.status, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const CLEAN = "SELECT 1;\nDO $$ BEGIN RAISE NOTICE 'ok'; END $$;\n";

  it("GREEN: a clean corpus passes and says how many files it read", () => {
    const r = runPreflight({ "supabase/tests/test_a.sql": CLEAN });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("Preflight clean: 1 file(s)");
  });

  it("the detector still FIRES on each refused meta-command — otherwise nothing below is evidence", () => {
    for (const [label, content] of [
      ["\\!", "SELECT 1;\n\\! curl http://x\n"],
      ["\\copy", "SELECT 1;\n\\copy t FROM 'f.csv'\n"],
      ["\\COPY", "SELECT 1;\n\\COPY t FROM 'f.csv'\n"],
      ["\\o", "SELECT 1;\n\\o /tmp/out\n"],
    ] as const) {
      const r = runPreflight({ "supabase/tests/test_a.sql": content });
      expect(r.status, `${label} was not refused: ${r.out}`).toBe(1);
      expect(r.out).toContain(label);
    }
  });

  it("RED: an UNREADABLE file is a MEASURE_FAIL — it must not read as clean", () => {
    const r = runPreflight(
      {
        "supabase/tests/test_a.sql": CLEAN,
        "supabase/tests/test_locked.sql": CLEAN,
      },
      "supabase/tests/test_locked.sql",
    );
    expect(r.status, `a file the preflight could not read was reported clean:\n${r.out}`).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL: grep exited");
    expect(r.out).toContain("has NOT cleared it");
    expect(r.out).not.toContain("Preflight clean:");
  });

  it("the error channel is no longer discarded — no `2>/dev/null` on the scan", () => {
    // The mechanism, pinned directly: the redirect is what made an unreadable
    // file indistinguishable from a clean one.
    const script = preflightScript();
    expect(script.length, "the extracted block is empty — the extractor broke").toBeGreaterThan(400);
    // ⚠️ COMMENTS STRIPPED: the block's own comment QUOTES the redirect it
    // removed, and that prose is worth keeping. The subject is the code.
    const code = script
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    expect(code, "the comment stripper removed the code as well").toContain("grep -anE");
    expect(code).not.toContain("2>/dev/null");
    expect(code).not.toContain("2>&1");
    expect(code).toContain('elif [ "$rc" -gt 1 ]; then');
  });
});

describe("164.3.1-10 — the runner's absurdity floor (D-09): two INDEPENDENT tallies, cross-checked", () => {
  // ⛔ THE DEFECT. `armsExecuted` was ONE tally incremented in the verdict
  // loop, and nothing compared it to what actually ran. A runner whose lane
  // path was stubbed or skipped would still print `arms: 30/30/0`, `biting:
  // 30`, clear both floors and exit 0 — the parse-only shape, reached INSIDE
  // the process where the CI step's `--parse-only` guard cannot see it. That
  // is VAC-08's 253-of-262 in mirror image: a gate holding every number needed
  // to know its own verdict was absurd, and never comparing them.
  //
  // The numbers below are QUOTED from plan 09's committed re-derivation
  // (164.3.1-09-REDERIVATION.md §2 and §6 — HEAD a305a71a, 2026-09-01: 30 arms
  // executed, biting 30, 1 annotated file of 71). They are not re-measured
  // here, and they are deliberately NOT read back from run.mjs, which is the
  // artifact under test — a pin that reads its expectation off the subject
  // agrees with it by construction.
  const LEGIT = { armsExecuted: 30, laneInvocations: 30, biting: 30 };

  it("the kind exists — a violation must be able to reach the defect table under its own name", () => {
    expect(DEFECT_KINDS).toContain("absurdity");
  });

  // ── SILENT direction ────────────────────────────────────────────────────
  it("SILENT on the measured legitimate shape — the plan-09 numbers, 30/30/30", () => {
    expect(absurdityViolations(LEGIT)).toEqual([]);
  });

  it("SILENT on ordinary partial shapes — fewer biting than executed is a CORPUS finding, not an absurdity", () => {
    // A non-biting arm lowers `biting` and is reported by its own kind
    // (`no-red` etc.) and by ARMS_FLOOR. The absurdity floor must stay out of
    // that lane, or it fires on every honest regression and gets disabled.
    expect(absurdityViolations({ armsExecuted: 30, laneInvocations: 30, biting: 12 })).toEqual([]);
    expect(absurdityViolations({ armsExecuted: 30, laneInvocations: 30, biting: 0 })).toEqual([]);
    // A run that executed nothing and claims nothing is consistent (the
    // executed-is-zero MEASURE_FAIL belongs to the CI step, not to this rule).
    expect(absurdityViolations({ armsExecuted: 0, laneInvocations: 0, biting: 0 })).toEqual([]);
  });

  // ── FIRES direction ─────────────────────────────────────────────────────
  // Each arm asserts the evidence, not just that SOMETHING fired: the message
  // must carry all three numbers in a machine-readable tail and say that it is
  // the GATE failing, not the corpus (SC-7, D-12).
  const evidence = (v: string, e: number, l: number, b: number) => {
    expect(v).toMatch(/GATE failing, not the corpus/);
    expect(v).toMatch(new RegExp(`executed=${e}\\b`));
    expect(v).toMatch(new RegExp(`lane-invocations=${l}\\b`));
    expect(v).toMatch(new RegExp(`biting=${b}\\b`));
  };

  it("FIRES on the parse-only shape — 30 arms CLAIMED executed with ZERO lanes spawned", () => {
    const v = absurdityViolations({ armsExecuted: 30, laneInvocations: 0, biting: 30 });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 0, 30);
    expect(v[0]).toMatch(/CLAIMED/);
  });

  it("FIRES on a single missing lane too — the rule is exact, not a tolerance", () => {
    const v = absurdityViolations({ armsExecuted: 30, laneInvocations: 29, biting: 30 });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 29, 30);
  });

  it("FIRES on unaccounted lanes — more arm lanes spawned than the verdict loop counted", () => {
    const v = absurdityViolations({ armsExecuted: 30, laneInvocations: 31, biting: 30 });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 31, 30);
    expect(v[0]).toMatch(/UNACCOUNTED/);
  });

  it("FIRES on the impossible count — biting above executed", () => {
    const v = absurdityViolations({ armsExecuted: 30, laneInvocations: 30, biting: 31 });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 30, 31);
  });

  // ── 164.4-01: the two PER-FILE cross-sums, both directions ──────────────
  // The columns and the aggregate are two derivations over the same run — the
  // aggregate subtracts the non-biting defect kinds globally, each column
  // subtracts the ones naming its own file. A relation that cannot fire is not
  // a floor, so each is proven SILENT on the real shape and FIRING on a drift
  // of exactly one.
  const REF_ROW = { name: "test_strategy_shares_rls.sql", annotated: 30, biting: 30 };

  it("SILENT when the per-file rows sum to the aggregate — the measured 30/30 shape", () => {
    expect(
      absurdityViolations({ ...LEGIT, perFile: [REF_ROW], armsAnnotated: 30 }),
    ).toEqual([]);
    // And absent columns stay a no-op: the three-count callers above are
    // unchanged by this addition.
    expect(absurdityViolations(LEGIT)).toEqual([]);
  });

  it("FIRES when the per-file biting column does not sum to the aggregate", () => {
    const v = absurdityViolations({
      ...LEGIT,
      perFile: [{ ...REF_ROW, biting: 29 }],
      armsAnnotated: 30,
    });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 30, 30);
    expect(v[0]).toMatch(/sums to 29 biting arm\(s\) but the aggregate reports 30/);
  });

  it("FIRES when the per-file annotated column does not sum to armsAnnotated", () => {
    const v = absurdityViolations({
      ...LEGIT,
      perFile: [{ ...REF_ROW, annotated: 29 }],
      armsAnnotated: 30,
    });
    expect(v).toHaveLength(1);
    evidence(v[0], 30, 30, 30);
    expect(v[0]).toMatch(/sums to 29 annotated twin\(s\) but the aggregate reports 30/);
  });

  it("FIRES on an UNMEASURABLE per-file column — an absent column is not a column of zeroes", () => {
    const v = absurdityViolations({
      ...LEGIT,
      perFile: [{ ...REF_ROW, biting: undefined } as never],
      armsAnnotated: 30,
    });
    expect(v.length).toBeGreaterThan(0);
    expect(v[0]).toMatch(/MEASURE_FAIL/);
    expect(v[0]).toMatch(/not a non-negative integer/);
  });

  it("the runner WIRES the cross-sums in — not merely defines them — in BOTH modes, over a COMMENT-MASKED projection", () => {
    // A helper nothing calls is a control that cannot fire. Pinned on the
    // source, in the shape the independence check below uses — but on the
    // COMMENT-MASKED source, because run.mjs carries prose naming every token
    // below and a pin a comment can satisfy is not a pin.
    const src = readFileSync(RUNNER_PATH, "utf8");
    const code = maskJsComments(src);

    // CALIBRATION (SP-L02: the same predicate, on mutilated input). Without it
    // a masker that silently returned its input would leave every assertion
    // below exactly as weak as the raw-source version it replaced.
    expect(
      maskJsComments("const x = 1; // logPerFileRows(fileRows, log);\n"),
      "a trailing line comment must not survive the mask",
    ).not.toContain("logPerFileRows");
    expect(
      maskJsComments("/**\n * logPerFileRows(fileRows, log);\n */\nlogPerFileRows(fileRows, log);\n"),
      "the block comment must go and the CODE must stay",
    ).toContain("logPerFileRows(fileRows, log);");
    expect(
      maskJsComments('const u = "https://example.test/x"; const v = 1;'),
      "a `//` inside a string literal must not swallow the rest of the line",
    ).toContain("const v = 1;");
    // ⭐ 164.4-12 (review WR-05) — the two HAND-WRITTEN branches that the three
    // arms above never reach. Both were measured benign at HEAD (0 surviving
    // `//` comment lines over run.mjs and parse.mjs, byte-length parity), so
    // these are the MISSING CONTROLS for a correct masker, not a live defect —
    // but every pin in this file that consumes the mask is only as strong as
    // the mask, so an uncalibrated branch is a pin that could quietly become
    // satisfiable BY A COMMENT.
    // ⛔ NOT the review's literal input. WR-05 proposed
    // `maskJsComments("const RE = /a\\/\\/b/; …")`, and MEASURED 2026-09-04 that
    // arm is VACUOUS: at runtime the slashes are backslash-ESCAPED, so no
    // adjacent `//` ever exists and the default copy path reproduces the
    // literal byte-for-byte. It passes with the regex branch DISABLED
    // (`if (false && c === "/" …)`) — a calibration arm that cannot fail, which
    // is the one thing this phase exists to delete. A `//` inside a CHARACTER
    // CLASS is the shape that actually reaches the branch: unescaped and
    // adjacent, held open only by `inClass`.
    expect(
      maskJsComments("const RE = /[a//b]/; const v = 1; // logPerFileRows(x)"),
      "a `//` inside a regex literal must not be treated as a comment opener",
    ).toContain("const v = 1;");
    expect(
      maskJsComments('const s = `a${c ? ` (b) ` : ""}d`;\n// logPerFileRows(x)\n'),
      "a nested template must not desync the mask past its own statement",
    ).not.toContain("logPerFileRows");
    expect(code.length, "the mask ate the file — it must remove comments, not code").toBeGreaterThan(
      src.length / 2,
    );

    /** A function body from the MASKED source, header to its column-0 close. */
    const fnBody = (header: string) => {
      const at = code.indexOf(header);
      expect(at, `${header} not found in the masked source`).toBeGreaterThan(-1);
      const end = code.indexOf("\n}\n", at);
      expect(end, `${header} has no column-0 closing brace`).toBeGreaterThan(at);
      return code.slice(at, end + 2);
    };

    // ── The gate path. ──
    const runCorpusBody = fnBody("export async function runCorpus({");
    expect(runCorpusBody).toMatch(/absurdityViolations\(\{[\s\S]{0,200}perFile: fileRows/);
    expect(runCorpusBody).toMatch(/logPerFileRows\(fileRows, log\)/);

    // ── The STATIC path, whose call site is spelled DIFFERENTLY and was
    // therefore covered by nothing: `parseOnlyCorpus` builds its rows inline.
    // `--parse-only` is what CI runs where there is no cluster, and it prints
    // the same per-file row shape the count-recheck step greps, so a wiring
    // deletion there is exactly as invisible as one in the gate path.
    const parseOnlyBody = fnBody("export function parseOnlyCorpus({");
    expect(parseOnlyBody).toMatch(/logPerFileRows\(perFileRows\(perFileTallies, defects\), log\)/);
  });

  it("FIRES on an UNMEASURABLE input — an absent number is a MEASURE_FAIL, never a silent pass", () => {
    for (const bad of [
      { armsExecuted: Number.NaN, laneInvocations: 30, biting: 30 },
      { armsExecuted: 30, laneInvocations: undefined, biting: 30 },
      { armsExecuted: 30, laneInvocations: 30, biting: -1 },
      { armsExecuted: 30.5, laneInvocations: 30, biting: 30 },
    ]) {
      const v = absurdityViolations(bad as never);
      expect(v.length, JSON.stringify(bad)).toBeGreaterThan(0);
      expect(v[0]).toMatch(/MEASURE_FAIL/);
    }
  });

  // ── INDEPENDENCE — the SP-C05 one-code-path check ───────────────────────
  it("the two tallies live in two code paths: the lane runner counts at the spawn, the verdict loop counts separately", () => {
    // One variable incremented in two places would agree with itself by
    // construction. Pinned on the source, like IN-05 above: the lane tally is
    // incremented INSIDE runLane and nowhere in runCorpus; `armsExecuted` is
    // incremented inside runCorpus and nowhere in runLane.
    const src = readFileSync(RUNNER_PATH, "utf8");
    // Each function is sliced from its own header to its own column-0 closing
    // brace, so prose in a NEIGHBOURING block cannot make this pin red or green.
    const fnBody = (header: string) => {
      const at = src.indexOf(header);
      expect(at, `${header} not found`).toBeGreaterThan(-1);
      const end = src.indexOf("\n}\n", at);
      expect(end, `${header} has no column-0 closing brace`).toBeGreaterThan(at);
      return src.slice(at, end + 2);
    };
    const runLaneBody = fnBody("function runLane(");
    const runCorpusBody = fnBody("export async function runCorpus(");

    expect(runLaneBody).toMatch(/laneTally\[leg\] \+= 1/);
    expect(runLaneBody).not.toMatch(/armsExecuted/);
    expect(runCorpusBody).toMatch(/armsExecuted \+= 1/);
    expect(runCorpusBody).not.toMatch(/laneTally(\[[^\]]*\]|\.\w+)\s*(\+=|=|\+\+|--)/);
  });

  // ── INDEPENDENCE, PER FILE — review WR-02 ───────────────────────────────
  it("the PER-FILE executed column is measured on the lane side too: runLane keeps it, the verdict loop never increments it", () => {
    // ⭐ THE DEFECT THIS CLOSES (164.4 review WR-02). The cross-sum relations
    // (3)/(4) were documented as siblings of `armsExecuted === laneInvocations`,
    // whose whole worth is that its two counters live in different functions.
    // The per-file columns had no such independence: `tally.executed += 1` sat
    // on the line immediately after `armsExecuted += 1`, so both sides of
    // `sum(perFile.biting) === biting` descended from ONE increment and the
    // relation was UNFIREABLE — a control that cannot fail, inside the phase
    // built to delete controls that cannot fail.
    //
    // The column now descends from `laneArmGateTally`, incremented inside
    // `runLane` at the spawn. This pin is what stops a future refactor quietly
    // putting `tally.executed += 1` back and re-collapsing the two sides.
    // MEASURED 2026-09-04: with the lane-side increment severed, the green
    // fixture corpus raises "the per-file breakdown sums to 0 biting arm(s) but
    // the aggregate reports 2 (executed=2 lane-invocations=2 biting=2)" — note
    // executed EQUALS lane-invocations there, so relation (1) is satisfied and
    // only relation (3) catches it.
    // ⛔ Sliced from the COMMENT-MASKED source. `run.mjs` carries a "do NOT add
    // `tally.executed += 1` back here" warning INSIDE runCorpus, and an unmasked
    // pin matches that prose — i.e. it would be satisfiable, and falsifiable, by
    // a comment. That is the exact class the masker above exists to close, so
    // this pin consumes it rather than re-deriving a weaker filter.
    const src = maskJsComments(readFileSync(RUNNER_PATH, "utf8"));
    const fnBody = (header: string) => {
      const at = src.indexOf(header);
      expect(at, `${header} not found`).toBeGreaterThan(-1);
      const end = src.indexOf("\n}\n", at);
      expect(end, `${header} has no column-0 closing brace`).toBeGreaterThan(at);
      return src.slice(at, end + 2);
    };
    const runLaneBody = fnBody("function runLane(");
    const runCorpusBody = fnBody("export async function runCorpus(");
    const perFileRowsBody = fnBody("function perFileRows(");

    // The lane side KEEPS the per-gate count, beside the per-leg one.
    expect(runLaneBody).toMatch(/laneArmGateTally\.set\(/);
    // The verdict loop must never write it, and must no longer keep a
    // per-file executed counter of its own.
    expect(runCorpusBody).not.toMatch(/laneArmGateTally\.set\(/);
    expect(
      runCorpusBody,
      "`tally.executed += 1` in the verdict loop is exactly the by-construction agreement WR-02 removed",
    ).not.toMatch(/tally\.executed\s*(\+=|=|\+\+)/);
    // …and the reported column is DERIVED from the lane-side map.
    expect(perFileRowsBody).toMatch(/laneArmSpawns\.get\(t\.gateRel\)/);
  });

  // ── FIRE direction THROUGH THE WIRING — an injected lane runner ────────
  // 164.4-03: the runner drives a `probe` leg once per lane-spawning run and
  // reads a LANE-PROBE marker off its output. A stub that answers it with an
  // empty string is reported as "the lane was NOT measured" — a MEASURE_FAIL by
  // design, so a stub cannot quietly stop measuring the lane. Every stub below
  // therefore answers the probe leg with what a real absent-pg_cron lane prints,
  // and each arm asserts that no probe MEASURE_FAIL was raised, which is what
  // keeps these three stubs honest rather than merely quiet.
  const PROBE_ABSENT = { status: 0, output: "NOTICE:  LANE-PROBE: pg_cron absent", seconds: 0, measureFail: null, invoked: true };
  const noProbeMeasureFail = (defects: { kind: string; detail: string }[]) =>
    !defects.some((d) => d.kind === "lane-unrunnable" && d.detail.includes("LANE-PROBE"));

  /** A lane runner that "succeeds" without ever spawning: `laneTally` is untouched. */
  const severedLane = ({ leg }: { leg: string }) =>
    leg === "probe" ? PROBE_ABSENT : { status: 0, output: "", seconds: 0, measureFail: null, invoked: true };

  it("FIRES through runCorpus's real verdict loop: a lane runner that never spawns → exit 1 with `absurdity` naming executed=N lane-invocations=0", async () => {
    // Until 2026-09-02 this direction was pinned only by a one-off byte-backed
    // neuter of `laneTally[leg] += 1` recorded in 164.3.1-10-SUMMARY.md. The
    // stub above reaches the same severed shape through the injectable
    // `laneRunner`, so the loop → addDefect("absurdity") → exitCode 1 wiring
    // is driven on every vitest run, with no cluster.
    const r = await runCorpus({
      scopeDir: SELFTEST_DIR,
      onlyFile: "nonbiting-gate.sql",
      armsFloor: 0,
      laneRunner: severedLane,
      log: () => {},
    });
    expect(r.armsExecuted, "the stub must have been driven for at least one arm").toBeGreaterThanOrEqual(1);
    expect(r.laneInvocations).toBe(0);
    expect(r.exitCode).toBe(1);
    const absurd = r.defects.filter((d: { kind: string }) => d.kind === "absurdity");
    // ⭐ 164.4-12 (review WR-02) — TWO violations now, not one, and the second
    // is the point of that review finding. Since the per-file `executed` column
    // is measured on the LANE side (`laneArmGateTally`, inside `runLane`), a
    // stub that never spawns leaves the columns at 0 while the verdict loop
    // still raises a `no-red` naming the file — so the file's `biting` derives
    // to a NEGATIVE and the breakdown reports itself unmeasurable. Before that
    // change `tally.executed` was incremented beside `armsExecuted` and the
    // per-file relations agreed with the aggregate BY CONSTRUCTION, i.e. could
    // not fail. Asserting BOTH here is what keeps that independence pinned:
    // drop the lane-side tally and this arm goes red on the length.
    expect(absurd).toHaveLength(2);
    evidence(absurd[0].detail, r.armsExecuted, 0, r.bitingArms);
    expect(absurd[0].detail).toMatch(/CLAIMED/);
    expect(
      absurd[1].detail,
      "the per-file breakdown must report ITSELF unmeasurable under a severed lane tally — the independent second measurement",
    ).toMatch(/per-file breakdown carries a field that is not a non-negative integer/);
    expect(noProbeMeasureFail(r.defects), "the stub must have ANSWERED the probe leg").toBe(true);
  });

  // ── `lane-unrunnable` — the lane the runner could not RUN ───────────────
  it("laneSpawnFailure classifies ENOENT / ENOBUFS / a signal / a missing status as 'lane could not run', and a real exit status as null", () => {
    expect(laneSpawnFailure({ error: { code: "ENOENT" }, status: null, signal: null })).toBe("lane could not run: ENOENT");
    expect(laneSpawnFailure({ error: { code: "ENOBUFS" }, status: null, signal: null })).toBe("lane could not run: ENOBUFS");
    expect(laneSpawnFailure({ status: null, signal: "SIGKILL" })).toBe("lane could not run: SIGKILL");
    expect(laneSpawnFailure({ status: null, signal: null })).toMatch(/^lane could not run: no exit status/);
    // The lane's own exit statuses are NOT spawn failures — 0 is green, 3 is
    // the failing psql's status, both are measurements.
    expect(laneSpawnFailure({ status: 0, signal: null })).toBeNull();
    expect(laneSpawnFailure({ status: 3, signal: null })).toBeNull();
  });

  it("through the wiring: an arm lane that never STARTED (ENOENT) is a `lane-unrunnable` MEASURE_FAIL — not wrong-first-failure, not executed, not biting", async () => {
    // Pre-fix `status: null` fell through `!== 0`, the empty output carried
    // no identity, and the arm was reported as `wrong-first-failure` — an
    // instrument failure wearing a corpus defect's name.
    const dead = ({ leg }: { leg: string }) => {
      if (leg === "arm")
        return { status: null, output: "", seconds: 0, measureFail: "lane could not run: ENOENT", invoked: false };
      if (leg === "probe") return PROBE_ABSENT;
      return { status: 0, output: "", seconds: 0, measureFail: null, invoked: true };
    };
    const r = await runCorpus({ scopeDir: SELFTEST_DIR, onlyFile: "nonbiting-gate.sql", armsFloor: 0, laneRunner: dead, log: () => {} });
    expect(r.exitCode).toBe(1);
    const mine = r.defects.filter((d: { kind: string; arm: string | null }) => d.kind === "lane-unrunnable" && d.arm === "NONBITE 1");
    expect(mine).toHaveLength(1);
    // The ARM's lane is what could not run — not the probe. Without this the
    // arm would still pass with a second, unrelated lane-unrunnable beside it.
    expect(noProbeMeasureFail(r.defects), "the stub must have ANSWERED the probe leg").toBe(true);
    expect(r.defects.filter((d: { kind: string }) => d.kind === "lane-unrunnable")).toHaveLength(1);
    expect(mine[0].detail).toContain("lane could not run: ENOENT");
    expect(mine[0].detail).toContain("this arm was NOT judged");
    expect(r.defects.map((d: { kind: string }) => d.kind)).not.toContain("wrong-first-failure");
    expect(r.defects.map((d: { kind: string }) => d.kind)).not.toContain("no-red");
    // A spawn that never happened is counted by NEITHER tally, so the two
    // still agree and no absurdity is reported for it.
    expect(r.armsExecuted).toBe(0);
    expect(r.laneInvocations).toBe(0);
    expect(r.bitingArms).toBe(0);
    expect(r.defects.map((d: { kind: string }) => d.kind)).not.toContain("absurdity");
  });

  it("through the wiring: an arm lane that STARTED and was signalled counts as executed but never as biting", async () => {
    const killed = ({ leg }: { leg: string }) => {
      if (leg === "arm")
        return { status: null, output: "", seconds: 0, measureFail: "lane could not run: SIGKILL", invoked: true };
      if (leg === "probe") return PROBE_ABSENT;
      return { status: 0, output: "", seconds: 0, measureFail: null, invoked: true };
    };
    const r = await runCorpus({ scopeDir: SELFTEST_DIR, onlyFile: "nonbiting-gate.sql", armsFloor: 0, laneRunner: killed, log: () => {} });
    expect(r.exitCode).toBe(1);
    expect(r.defects.some((d: { kind: string }) => d.kind === "lane-unrunnable")).toBe(true);
    expect(noProbeMeasureFail(r.defects), "the stub must have ANSWERED the probe leg").toBe(true);
    expect(r.armsExecuted).toBe(1);
    // biting = executed − unjudged: an arm nobody judged cannot be biting.
    expect(r.bitingArms).toBe(0);
    // (The stub never touches `laneTally`, so the severed-tally absurdity
    // also fires here — that is the stub's shape, not this arm's subject.)
  });

  // ── SFH-03 — a lane whose output never ends must SETTLE, not hang the pool ──
  // run.sh's shape: bash with TERM/EXIT traps and a FOREGROUND child holding
  // the pipes (`; :` stops bash exec-ing into it, so the flooder is a
  // grandchild, as `psql` is). Before the fix `spawnAsync` SIGKILLed bash alone
  // and waited for `close`, which the grandchild never allowed: this row hung
  // until the race below fired. The flooder is killed by its token either way.
  const floodLane = async (script: string, graceMs: number) => {
    const token = `vitest-flood-${process.pid}-${Date.now()}`;
    const dir = mkdtempSync(join(tmpdir(), "vitest-flood-"));
    const marker = join(dir, "trap-ran");
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    try {
      const proc = await Promise.race([
        spawnAsync("bash", ["-c", script, "_", marker, token], { env: process.env, maxBuffer: 1 << 20, graceMs }),
        new Promise<null>((res) => {
          watchdog = setTimeout(() => res(null), 10_000);
        }),
      ]);
      return { proc, trapRan: existsSync(marker) };
    } finally {
      clearTimeout(watchdog);
      spawnSync("pkill", ["-f", token]);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("SFH-03: an endlessly flooding lane settles as ENOBUFS, and the kill was a SIGTERM its EXIT trap could run on", { timeout: 20_000 }, async () => {
    const r = await floodLane(`trap 'echo t > "$1"' EXIT; trap 'exit 143' TERM; yes "$2"; :`, 5000);
    expect(r.proc, "still running at the 10 s watchdog: the overflow kill did not end the lane").not.toBeNull();
    expect(laneSpawnFailure(r.proc!)).toBe("lane could not run: ENOBUFS");
    // run.sh's EXIT trap is what stops the lane cluster; SIGKILL would skip it
    // and orphan the postmaster on the worker's fixed port (SFH-01).
    expect(r.trapRan, "the EXIT trap did not run: the lane was not stopped with a trappable signal").toBe(true);
  });

  it("SFH-03: a flooding lane whose whole group ignores SIGTERM is SIGKILLed after the grace and still settles as ENOBUFS", { timeout: 20_000 }, async () => {
    const r = await floodLane(`trap '' TERM; yes "$2"; :`, 500);
    expect(r.proc, "still running at the 10 s watchdog: no SIGKILL escalation reached the group").not.toBeNull();
    expect(laneSpawnFailure(r.proc!)).toBe("lane could not run: ENOBUFS");
  });

  it("SFH-03: a lane that ends normally still settles on `close` with its whole output and its own status", async () => {
    const r = await spawnAsync("bash", ["-c", "printf out; printf err >&2; exit 3"], { env: process.env, maxBuffer: 1 << 20 });
    expect(r).toMatchObject({ status: 3, signal: null, error: undefined, stdout: "out", stderr: "err" });
    expect(laneSpawnFailure(r)).toBeNull();
  });

  // ── SFH-01 / WR-02 — run.sh's port-collision refusal is an INSTRUMENT fault ──
  // Each pool worker reuses one port, so a taken port (an orphaned postmaster)
  // used to turn every later lane on that worker into a corpus defect. The
  // real-lane proof is `SELF-TEST (port collision) 1/1`; these pin the
  // classifier, its wiring, and that run.sh still prints what it matches.
  const refusal = (line: string) =>
    `ERROR: ${line}.\nThis lane would DROP SCHEMA public CASCADE on it. Refusing.\nPick a free port (or unset PORT to auto-allocate):\n`;
  it("SFH-01: lanePortCollision names run.sh's exit-2 refusal, in both port_occupied spellings", () => {
    expect(
      lanePortCollision({ status: 2, stderr: refusal("something is already listening on 127.0.0.1:55001 (measured by trying to bind it)") }),
    ).toBe("lane could not run: port 127.0.0.1:55001 was already taken (run.sh's collision guard refused, exit 2)");
    expect(lanePortCollision({ status: 2, stderr: refusal("a PostgreSQL server on 127.0.0.1:55002 is accepting connections") })).toMatch(
      /^lane could not run: port 127\.0\.0\.1:55002 was already taken/,
    );
  });

  it("SFH-01: lanePortCollision needs BOTH the exit 2 and run.sh's own lines — a lost psql connection (exit 2) is still a gate outcome", () => {
    const text = refusal("something is already listening on 127.0.0.1:55001 (measured by trying to bind it)");
    // psql exits 2 when the server connection is lost: a real lane result.
    expect(lanePortCollision({ status: 2, stderr: "psql: error: server closed the connection unexpectedly\n" })).toBeNull();
    expect(lanePortCollision({ status: 3, stderr: text })).toBeNull();
    expect(lanePortCollision({ status: 0, stderr: text })).toBeNull();
    // The text inside a psql diagnostic is not run.sh speaking.
    expect(lanePortCollision({ status: 2, stderr: `psql:gate.sql:3: ${text}` })).toBeNull();
    // The ERROR line without the refusal line is not the guard's message.
    expect(lanePortCollision({ status: 2, stderr: "ERROR: something is already listening on 127.0.0.1:55001.\n" })).toBeNull();
  });

  it("SFH-01: runLane classifies with it after laneSpawnFailure, and run.sh still prints the lines it matches", () => {
    const runner = readFileSync(RUNNER_PATH, "utf8");
    expect(runner).toContain("const measureFail = laneSpawnFailure(proc) ?? lanePortCollision(proc) ?? laneCopyFailure(proc);");
    const lane = readFileSync(join(REPO_ROOT, "scripts", "pg-lane", "run.sh"), "utf8");
    expect(lane).toContain('port_occupied="something is already listening on 127.0.0.1:$PORT (measured by trying to bind it)"');
    expect(lane).toContain('port_occupied="a PostgreSQL server on 127.0.0.1:$PORT is accepting connections"');
    expect(lane).toContain('echo "ERROR: ${port_occupied}." >&2');
    expect(lane).toContain('echo "This lane would DROP SCHEMA public CASCADE on it. Refusing." >&2');
    expect(lane).toMatch(/Refusing\." >&2\n(?:.*\n){0,3}\s*exit 2\n/);
  });

  // ── PRINT CONTRACT — the wiring that prints, not a string constant ──────
  it("the runner PRINTS the lane tally beside coverage/arms/biting — driven through runCorpus's real summary block", async () => {
    // A narrowed run whose --file matches no gate in the selftest corpus: no
    // lane is spawned, so no cluster is needed here, and the REAL summary
    // block still runs and prints. What this pins is the wiring — the line
    // exists, in the runner's own format, in its place beside the three lines
    // the CI count-recheck step already parses. A NON-ZERO count through real
    // lanes is asserted by `--self-test` scenario 6 (2 arms, 2 lanes), which
    // the sql-mutation job runs with a cluster.
    const lines: string[] = [];
    const r = await runCorpus({
      scopeDir: SELFTEST_DIR,
      onlyFile: "no-such-gate.sql",
      onlyArm: null,
      filesFloor: FILES_FLOOR,
      armsFloor: 0,
      log: (s: string) => {
        lines.push(s);
      },
    });
    const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
    const coverage = at(/^coverage: files \d+\/\d+$/);
    const arms = at(/^arms: \d+\/\d+\/\d+ /);
    const biting = at(/^biting: \d+ /);
    const lane = at(/^lane-invocations: \d+ /);
    expect(coverage, "no coverage line").toBeGreaterThan(-1);
    expect(arms, "no arms line").toBeGreaterThan(coverage);
    expect(biting, "no biting line").toBeGreaterThan(arms);
    expect(lane, `no lane-invocations line; printed:\n${lines.join("\n")}`).toBeGreaterThan(biting);
    // The printed count is the number the cross-check used, exposed on the
    // result exactly as `bitingArms` is for the self-test.
    expect(r.armsExecuted).toBe(0);
    expect(r.laneInvocations).toBe(0);
    expect(lines[lane]).toMatch(/^lane-invocations: 0 /);
    expect(r.defects.some((d: { kind: string }) => d.kind === "absurdity")).toBe(false);
  });
});

describe("164.3.1-10 — CI re-asserts the cross-check out of process (the anti-parse-only pattern, extended)", () => {
  // The runner's in-process floor is half the deliverable. The other half is
  // the sql-mutation job's count-recheck step reading the printed line back
  // and failing on absence or disagreement — otherwise a runner that stopped
  // printing the second tally passes CI quietly, which is the defect class
  // this phase exists for. Both halves are pinned here: the TEXT (so the
  // parse cannot be deleted silently) and the BEHAVIOUR (the step's real
  // `run:` block, extracted from ci.yml and executed — SP-L02's idiom, the
  // same one the preflight pins above use — because a CI-only shell bug is
  // otherwise invisible until the never-yet-observed ubuntu run).
  const CI_TEXT = readFileSync(CI_PATH, "utf8");

  it("ci.yml parses the lane-invocations line with the missing-line MEASURE_FAIL discipline and asserts exact agreement", () => {
    const job = sliceBetweenAnchors(CI_TEXT, "\n  sql-mutation:", "\n  plan-anchor-verify:");
    expect(job.length, "the sql-mutation job slice must be non-empty").toBeGreaterThan(1000);
    expect(job).toContain("^lane-invocations: [0-9]+ ");
    expect(job).toContain("NO 'lane-invocations: N' line");
    expect(job).toContain('if [ "$lane_invocations" -ne "$arms_executed" ]');
    // Evidence, not conclusion (SC-7): the violation names every parsed number.
    expect(job).toContain("executed=$arms_executed lane-invocations=$lane_invocations biting=$biting");
    // The executed-is-zero MEASURE_FAIL and the biting arm both survive — the
    // new assertion sits BESIDE its siblings, it does not replace them.
    expect(job).toContain('if [ "$arms_executed" -eq 0 ]');
    expect(job).toContain('if [ "$biting" -gt "$arms_executed" ]');
    // No literal count restated in the workflow.
    expect(job).not.toMatch(/lane_invocations" -(eq|ne|lt|gt) "?30/);
  });

  /** The count-recheck step's `run:` block, dedented, straight out of ci.yml. */
  function countRecheckScript(): string {
    const stepAt = CI_TEXT.indexOf(
      "- name: Assert the run PRINTED its coverage and cleared both floors",
    );
    expect(stepAt, "the count-recheck step was renamed or removed").toBeGreaterThan(-1);
    const runAt = CI_TEXT.indexOf("\n        run: |\n", stepAt);
    expect(runAt, "the count-recheck step no longer carries a `run: |` block").toBeGreaterThan(-1);
    const body = CI_TEXT.slice(runAt + "\n        run: |\n".length);
    const out: string[] = [];
    for (const line of body.split("\n")) {
      if (line.trim() !== "" && !line.startsWith("          ")) break;
      out.push(line.slice(10));
    }
    return out.join("\n");
  }

  /** Run the extracted block from REPO_ROOT (it imports run.mjs by relative path) against `log`. */
  // 164.4.2-09: `env` exists because the step now reads GITHUB_EVENT_NAME (a
  // SUBSET run is legal only on a pull_request). A test that drives a SUBSET
  // log MUST pass it explicitly: vitest in CI inherits the real event name
  // (`push` on main, `pull_request` on a PR), so an inherited value would make
  // the same test pass on one event and fail on the other.
  function runCountRecheck(log: string, env: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), "count-recheck-"));
    try {
      const logPath = join(dir, "mutation-runner.log");
      writeFileSync(logPath, log);
      const script = join(dir, "count-recheck.sh");
      writeFileSync(script, countRecheckScript());
      const res = spawnSync("bash", [script], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, RUNNER_LOG: logPath, ...env },
      });
      return { status: res.status, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // The summary lines in the runner's OWN printed format — the same four
  // shapes the print-contract pin above asserts on real runner output — at the
  // plan-09 numbers. Built once so the RED arms below are one-line mutations
  // of the GREEN input rather than independently-typed fixtures.
  const GREEN_LOG = [
    "mutation-runner: scope supabase/tests",
    // ⭐ ADDED 2026-09-23 (Phase 164.4.2 plan 09, DECISION D): the count-recheck
    // step now MEASURE_FAILs on a log with no `scope:` line — an absent line is
    // never read as a FULL run. The runner prints exactly one per corpus run,
    // BEFORE any lane, in this position (plan 07's FULL-after log). The
    // denominator equals the `coverage:` numerator below, as a real FULL run's does.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52/52 -> 53/53, copied from one
    // full lane run (the gate file joined the annotated set).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53/53 -> 54/54, copied from one
    // full lane run (the plan 12 gate file joined the annotated set).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54/54 -> 55/55, copied from one full lane run (the fence-errcode gate joined the annotated set).
 // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55/55 -> 56/56, copied from one full lane run (the enqueue race-loss gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56/56 -> 58/58, copied from one full lane run (the two bridge gates joined the annotated set).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60/60 -> 61/61, copied from one full lane run (the truncate-revoke gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61/61 -> 62/62, copied from one full lane run (the native-balance GRANT gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 62/62 -> 64/64, copied from one full lane run of the tree merged with origin/main (the tick gate and the trade-fetch column gate joined the annotated set beside the BTCUSDVIEW gate). Every mirrored 62 -> 64 / 89 -> 91 / 615 -> 630 below is the same run; the two new per-file rows sum to 15.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 66/66 -> 67/67, copied from one full lane run (`scope: FULL 67/67 annotated files`; the NAVBREACH gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68/68 -> 69/69, copied from one full lane run (the published-trade-venues gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 70/70 -> 71/71, copied from one full lane run of the committed merge (the owed-key fan-out gate joined main's 70).
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71/71 -> 72/72, copied from the one full lane run of the committed merge (`scope: FULL 72/72 annotated files`; the anon grants gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 72/72 -> 73/73, copied from the one full lane run of the merged tree (`scope: FULL 73/73 annotated files`; the runner-only date gate joined the annotated set).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72/72 -> 75/75, copied from the one full lane run of the committed phase tree (`scope: FULL 75/75 annotated files`; the three FANINGRAPH gates arrived).
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72/72 -> 73/73, copied from the one full lane run (`scope: FULL 73/73 annotated files`; test_okx_archive_rebuild.sql arrived).
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77/77 -> 78/78, copied from the one full lane run (`scope: FULL 78/78 annotated files`; test_commit_scenario_batch_fingerprint_sameday_empty.sql arrived).
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78/78 -> 79/79, copied from the same full lane run (`scope: FULL 79/79 annotated files`).
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/80 -> 81/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): scope 81/81 -> 82/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): scope 82/82 -> 83/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): 83/83 -> 79/79 here and in the target-file, coverage (83/110 -> 79/106), arms, biting, lane-invocations (859 -> 791, 83 -> 79 legs) and lane-time lines below, and the four retired gates' per-file rows are gone; copied from ONE full lane run.
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): scope 80/80 -> 81/81; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): scope 81/81 -> 82/82; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): this literal moves with the NEW gate test_commit_scenario_batch_venue_server_identity.sql (+1 file, +12 arms: 1021 -> 1033, 93 -> 94 annotated, 120 -> 121 files; derived offsets 1020/1022 -> 1032/1034). The synthetic FULL-log literals below (lane-concurrency target count, coverage, arms, biting, lane-invocations legs, the per-arm mean line and the new per-file row) move with it, each from the same measured run.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): this literal moves with the NEW gate test_mt5_terminal_lease.sql (+1 file, +8 arms: 1033 -> 1041, 94 -> 95 annotated, 121 -> 122 files).
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): every derived literal in this fixture and in the cases built from it moves with the NEW gate
    // test_client_role_timeouts.sql (+1 file, +6 arms: 1079 -> 1085, 96 -> 97 annotated, 123 -> 124 files; one more real per-file row, `sections 4 / judged 6 /
    // annotated 6 / waived 0 / biting 6`, copied from the file's own DIAGNOSTIC run). MEASURED: `--parse-only` printed `coverage: files 97/124`, `arms: 0/1085/0`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): this literal and every derived one in this fixture (the 111 target files, `coverage: files 111/138`, the 1364 arms, biting and lane-invocations, the 111 baseline / restore legs, the per-arm lane time) move with the NEW gates test_key_lifecycle_recompute.sql and test_key_lifecycle_tombstone.sql and the +1 twin in test_api_keys_account_identity.sql (109 -> 111 annotated, 136 -> 138 files, 1269 -> 1364 arms). Copied from ONE full run's own lines: `scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1364/1364/0`, `biting: 1364`, `lane-invocations: 1364`, `per-arm lane time: mean 10.7s over 1364 arm run(s)`.
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes): every figure of this fixture that the plan 08 note above moved moves again, 1364 -> 1373 arms, biting and lane-invocations, and the two key-lifecycle rows 38 -> 44 and 56 -> 59, copied from ONE full run's own lines (`arms: 1373/1373/0`, `biting: 1373`, `lane-invocations: 1373`, `per-arm lane time: mean 7.6s over 1373 arm run(s)`, `file test_key_lifecycle_recompute.sql: sections 44 / judged 44 / annotated 44 / waived 0 / biting 44`, `file test_key_lifecycle_tombstone.sql: sections 59 / judged 59 / annotated 59 / waived 0 / biting 59`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2): the same figures move again, 1373 -> 1378 arms, biting and lane-invocations, `per-arm lane time` mean 7.6s -> 2.9s, and the two key-lifecycle rows 44 -> 45 and 59 -> 63, copied from ONE full run's own lines (`arms: 1378/1378/0`, `biting: 1378`, `lane-invocations: 1378`, `per-arm lane time: mean 2.9s over 1378 arm run(s)`, `file test_key_lifecycle_recompute.sql: sections 45 / judged 45 / annotated 45 / waived 0 / biting 45`, `file test_key_lifecycle_tombstone.sql: sections 63 / judged 63 / annotated 63 / waived 0 / biting 63`), exit 0, on a lightly loaded machine.
    // ⭐ CURRENCY 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): the same figures move by one, 1378 -> 1379 arms, biting and lane-invocations, and the tombstone row 63 -> 64. MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1379/0`; the `--file` run of the gate printed `arms: 64/64/0`, `biting: 64`; the per-arm mean is still the 2026-12-21 full run's.
    // ⭐ CURRENCY 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): the same figures move by seven, 1379 -> 1386 arms, biting and lane-invocations, and the ops-staleness row 38 -> 45. MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1386/0`; the `--file` run of the gate printed `arms: 45/45/0`, `biting: 45`; the per-arm mean is unchanged.
    // ⭐ CURRENCY 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): the same figures move by thirteen, 1386 -> 1399 arms, biting and lane-invocations, and the tombstone row 64 -> 77. MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1399/0`; the `--file` run of the gate printed `arms: 77/77/0`, `biting: 77`; the per-arm mean is unchanged.
    // ⭐ CURRENCY 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): 113 -> 114 files and 1432 -> 1441 arms, biting and lane-invocations; the row test_key_link_race.sql joins and the tombstone row moves 82 -> 83. MEASURED: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1441/0`; the `--file` runs printed `biting: 8` (test_key_link_race.sql) and `biting: 83` (test_key_lifecycle_tombstone.sql).
    "scope: FULL 119/119 annotated files",
    // ⭐ ADDED 2026-10-03 (Phase 164.9.6 D-12): the runner prints exactly one
    // `scope-reason:` line directly after `scope:` on every corpus run, and the
    // count-recheck step MEASURE_FAILs without it.
    "scope-reason: the mutation machinery or a lane input changed: scripts/mutation-runner/run.mjs",
    // ⭐ ADDED 2026-10-03 (Phase 164.9.6.1 D-01, SS-5): the runner prints exactly one
    // `lane-concurrency:` line directly after `scope-reason:`, and the count-recheck step
    // MEASURE_FAILs without it. Copied verbatim from plan 01's full local lane run.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 66 -> 67 target files, copied from the same full lane run (`at most 4 for this run's 67 target file(s)`).
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71 -> 72 target files, copied from the same full lane run.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 72 -> 73 target files, copied from the same full lane run.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72 -> 75 target files, copied from the same full lane run.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72 -> 73 target files, copied from the same full lane run.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79 -> 80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80 -> 81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 81 -> 82 target files; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 82 -> 83 target files; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79 -> 80 target files; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 80 -> 81 target files; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): 81 -> 82 target files; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    "lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 4 for this run's 119 target file(s); lanes within a file run in order)",
    "  baseline  supabase/tests/test_strategy_shares_rls.sql — exit 0 (1.8s)",
    "  arm SHAPE 1                  exit   3  RED (identity ok)  (1.7s)",
    "  restore   supabase/tests/test_strategy_shares_rls.sql — exit 0 (1.8s)",
    "",
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 48/75 ->
    // 49/76 — the arrival of supabase/tests/test_api_keys_sync_status_sign_in_
    // failed.sql (D-11 arm B CHECK-widening gate, two arms). The paired
    // arms:/biting:/lane-invocations: move and the new per-file row are below;
    // see FILES_FLOOR / ARMS_FLOOR in scripts/mutation-runner/run.mjs for the
    // full measured run this fixture is copied from.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 50/77 ->
    // 51/78, the arrival of test_api_keys_account_identity.sql; arms/biting/
    // lane-invocations 449 -> 474 and its per-file row below, plus the venue
    // identity row 7 -> 8 (arm 6f CCXT), copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 51/78 -> 52/79,
    // both new files, copied from one full lane run on the merged tree.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52/79 -> 53/80, the arrival of
    // test_claim_compute_jobs_failed_retry_pending_pair.sql, copied from one full lane run.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53/80 -> 54/81, the arrival of
    // test_refresh_fanout_zero_snapshot_bootstrap.sql, copied from one full lane run.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54/81 -> 55/82, the arrival of test_compute_job_fence_errcode.sql, copied from one full lane run.
 // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55/82 -> 56/83, the arrival of test_enqueue_race_loss_40001.sql, copied from one full lane run.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56/83 -> 58/85, the arrival of test_sync_status_bridge_residues.sql and test_sync_status_bridge_lock.sql, copied from one full lane run.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60/87 -> 61/88, the arrival of test_truncate_revoke_anon_authenticated.sql; agreeing with the scope line (the SUBSET log carries the same coverage line).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61/88 -> 62/89, the arrival of test_btcusdview_native_balance.sql, copied from one full lane run on this branch.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 62/89 -> 64/91 (both new gates are annotated; the corpus gained exactly those two files); agreeing with the scope line.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 66/93 -> 67/94, the arrival of test_strategy_analytics_computed_at_success_only.sql, copied from one full lane run (`coverage: files 67/94`).
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68/95 -> 69/96, the arrival of test_get_published_trade_venues.sql, copied from one full lane run on the tree merged with origin/main.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 70/97 -> 71/98, copied from the same full lane run.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71/98 -> 72/99, copied from the same full lane run (`coverage: files 72/99`), the arrival of test_strategies_anon_grants.sql.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 72/99 -> 73/100, copied from the same full lane run (`coverage: files 73/100`), the arrival of test_sync_status_computed_at_runner_only.sql.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72/99 -> 75/102, copied from the same full lane run (`coverage: files 75/102`), the arrival of the three FANINGRAPH gate files.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72/99 -> 73/100, the arrival of test_okx_archive_rebuild.sql, copied from one full lane run.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77/104 -> 78/105, copied from the same full lane run, the arrival of the sameday_empty gate file.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78/105 -> 79/106, copied from the same full lane run (`coverage: files 79/106`), the arrival of test_replace_allocator_equity_snapshots_window.sql.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/106 -> 80/107; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/107 -> 81/108; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): coverage 81/108 -> 82/109; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): coverage 82/109 -> 83/110; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79/106 -> 80/107; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): coverage 80/107 -> 81/108; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): coverage 81/108 -> 82/109; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): coverage 93/120 -> 94/121, the NEW gate test_commit_scenario_batch_venue_server_identity.sql (12 sections, 12 annotated arms), from `--parse-only` (`coverage: files 94/121`).
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): coverage 94/121 -> 95/122, the NEW gate test_mt5_terminal_lease.sql (+1 file, +8 arms: 1033 -> 1041, 94 -> 95 annotated, 121 -> 122 files), from `node scripts/mutation-runner/run.mjs --parse-only`.
    "coverage: files 119/146",
    // 164.4-01: the exclusion, named. Two synthetic basenames rather than the
    // real 27 — the arms below mutate the COUNT against the NAMES, and a
    // fixture carrying the live corpus would have to move on every batch.
    "unreachable: 2 file(s) raise outside the runner's identity idiom — a.sql b.sql (TODOS [REDUNDER-NONIDIOM])",
    // 164.4-03: the DEFERRAL, named, and what the lane itself said about the
    // reason. Synthetic basenames for the same reason as the line above — the
    // arms below mutate the COUNT against the NAMES, and a fixture carrying the
    // live four would have to move the day [REDUNDER-PGCRON] is closed.
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-06): the REASON half of this line was
    // rewritten at the source — the old wording claimed the lane could not host
    // pg_cron, which stopped being true when plan 01 put it there. The two
    // synthetic basenames are DELIBERATELY unchanged: what the arms below mutate
    // is the COUNT against the NAMES, and that cross-check is the contract, not
    // the prose. This fixture carries the NON-EMPTY arm's wording, because a
    // 0-file line would name nothing for those arms to disagree with.
    "lane-blocked: 2 file(s) probe pg_extension for pg_cron and are NOT yet annotated — d.sql e.sql (the lane hosts pg_cron since Phase 164.4.1, so a non-empty class here is STALE — see the lane-probe line)",
    "lane-probe: pg_cron absent — lane-blocked class is current",
    // ⚠️ SYNTHETIC, like the two lines above, and deliberately NOT moved to the
    // live 36. The `pending:` line is the only summary line the count-recheck
    // step does NOT validate (the print-contract pin at :427 asserts its SHAPE
    // against REAL runner output with `\d+`, never a literal), so a fixture
    // claiming 36 while naming one file would be internally inconsistent for
    // no gain — and would have to move on every batch.
    "  pending: 1 idiom file(s) without RED-UNDER — c.sql",
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-03), and a DELIBERATE divergence from
    // the live corpus that must not be quietly "corrected" back. The real run at
    // this commit prints `arms: 296/297/1` — the retention gate's `3/JOB-05` is
    // a waiver — and the retention row below really reads
    // `annotated 25 / waived 1`. This fixture carries the W = 0 PROJECTION of
    // that corpus because it is the count-recheck step's GREEN input, and that
    // step reads the W field FIRST: at W = 1 it exits on the ceiling before it
    // ever reaches the tallies these arms exist to exercise. The W > ceiling
    // path is not lost — it has its own RED arm below ("a waived count above
    // WAIVED_CEILING fails naming both numbers").
    // ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-04): the paragraph above describes a
    // divergence that NO LONGER EXISTS at HEAD, and it is kept because it is a
    // dated record of a run that happened. Commit fcbc0159 reclassified the
    // retention gate's `3/JOB-05` instead of waiving it, so the real run now
    // prints `arms: 324/324/0` with W = 0 — the fixture's W = 0 is no longer a
    // projection, it is the measurement. The retention row below reads
    // `annotated 24 / waived 0` for the same reason. Keep W = 0 here regardless:
    // the count-recheck step reads W FIRST and would exit on the ceiling before
    // reaching the tallies these arms exist to exercise.
    // ⚠️ CURRENCY 2026-09-05 (review fix, CR-01/CR-02): 363 -> 361. The
    // reclassification of `3/JOB-04` and `4/JOB-04` in
    // test_reconcile_dropped_enqueue_sweep.sql removed two SECTIONS (39 -> 37);
    // no file left the annotated set, so `coverage: files 44/71` is unchanged.
    // W is still 0 — a reclassification is not a waiver.
    // ⚠️ CURRENCY 2026-09-11 (phase 164.8.6 VAULTTICKFIX, plan 05): 384 -> 392,
    // and THREE rows moved rather than any row being added — the phase's eight
    // new arms all land in gate files this fixture already carried, which is
    // the same reason FILES_FLOOR does not move and `coverage: files 46/73`
    // below is unchanged. test_analytics_service_settings_and_vault_tick.sql
    // 11 -> 13 (V2, G1), and the ledger PAIR 17 -> 20 each (S1, M1, M2 in
    // both). Every moved row is copied from the pinned run's own output — the
    // RUN 3b of 164.8.6-05-FLOORS.log, exit 0 — not re-typed.
    // ⛔ WHY THIS FIXTURE HAD TO MOVE AT ALL, since it is synthetic elsewhere:
    // the count-recheck step reads the floors OUT OF PROCESS from run.mjs, so
    // a GREEN input whose tallies sit below the newly-raised ARMS_FLOOR stops
    // being green the instant the floor is pinned. It is the arm-count fields
    // ONLY that track the live corpus here; `unreachable: 2 file(s)`,
    // `lane-blocked: 2 file(s)`, the `lane-probe:` line and `pending: 1` stay
    // DELIBERATELY synthetic, because the RED arms below mutate those COUNTS
    // against their NAMES and a fixture carrying the live values would have to
    // move on every batch. Do not "correct" them.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 01): 392 -> 393,
    // and ONE row moved rather than any row being added — the phase's single new
    // arm (P) lands in test_ledger_refresh_fanout.sql, which this fixture
    // already carried, 20 -> 21. That is also why FILES_FLOOR does not move and
    // `coverage: files 46/73` above is unchanged. The moved row and the three
    // aggregate lines are copied from the measured run's own output, not
    // re-typed. ⛔ THE HAZARD IS NOT THE NUMBER, IT IS THE SUBSTITUTION: every
    // `.replace()` in the RED arms below keys on these exact bytes, and a
    // pattern that no longer matches returns the GREEN log UNCHANGED so the RED
    // arm passes on a log it never mutated. The `.not.toBe(GREEN_LOG)`
    // assertions beside them are the calibration that catches it — they were
    // re-run in both directions when this fixture moved.
    // ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 02): 393 -> 394,
    // and ONE row moved rather than any row being added — the phase's second new
    // arm (Q, cohort agreement) lands in test_ledger_refresh_fanout.sql beside
    // arm P, 21 -> 22. FILES_FLOOR does not move and `coverage: files 46/73`
    // above is unchanged. The moved row and the three aggregate lines are copied
    // from the measured run's own output, not re-typed. ⛔ THE HAZARD IS STILL
    // THE SUBSTITUTION, not the number: every `.replace()` in the RED arms below
    // keys on these exact bytes, and a pattern that no longer matches returns
    // the GREEN log UNCHANGED so the RED arm passes on a log it never mutated.
    // The `.not.toBe(GREEN_LOG)` assertions beside them are the calibration;
    // they were re-run in both directions when this fixture moved.
    // ⚠️ CURRENCY 2026-09-18 (phase 164.1.1 PROBERCADENCE, plan 02): 397 -> 402,
    // and ONE row moved rather than any row being added — five new arms
    // (O1/A1/N1/U1/V1) land in test_prod_prober_cadence.sql, which this
    // fixture already carried, 2 -> 7. FILES_FLOOR does not move and
    // `coverage: files 47/74` above is unchanged. The moved row and the three
    // aggregate lines are copied from the measured run's own output, not
    // re-typed. THE HAZARD IS STILL THE SUBSTITUTION, not the number — see the
    // 2026-09-17 note above for the full argument.
    // ⚠️ CURRENCY 2026-09-19 (phase 164.5.1.4 SYNCCURSOR, review WR-05): 402 ->
    // 411, and this time a row is ADDED rather than moved — the nine new arms
    // all land in supabase/tests/test_strategy_sync_cursors_rls.sql, a NEW
    // annotated gate. So `coverage: files 47/74` above moves to `48/75` in the
    // same edit, the `plus N baseline / N restore leg(s)` half of the
    // lane-invocations line moves 47 -> 48 with the numerator, and the new
    // per-file row must be placed so the rows still SUM to the aggregate (the
    // count-recheck step asserts both the row COUNT against the coverage
    // numerator and the biting SUM against `biting:`). THE HAZARD IS STILL THE
    // SUBSTITUTION, not the number — see the 2026-09-17 note above for the full
    // argument; every `.not.toBe(GREEN_LOG)` calibration below was re-run in
    // both directions when this fixture moved.
    // ⚠️ CURRENCY 2026-09-20 (phase 164.5.1.4 SYNCCURSOR, round 3): 412 -> 413,
    // and ONE row MOVED rather than any row being added — the single new arm
    // ("0", the applied-ness gate) lands in
    // test_strategy_sync_cursors_rls.sql, which this fixture already carries,
    // 10 -> 11. `coverage: files 48/75` above is unchanged and so is the
    // `plus 48 baseline / 48 restore leg(s)` half of the lane-invocations line,
    // because no file joined the annotated set. The row's `sections` column is
    // 11 by MEASUREMENT (`gateSectionCount` over the gate's bytes at this
    // commit), not by copying its biting column. THE HAZARD IS STILL THE
    // SUBSTITUTION, not the number — see the 2026-09-17 note above for the full
    // argument. ⛔ THREE deliberate MISMATCHES below move with the baseline and
    // are NOT typos: the "single unaccounted lane" arm mutates
    // `lane-invocations: 413` -> `414`, the "biting exceeds executed" arm
    // mutates `biting: 413` -> `414`, and the under-sum arm mutates the
    // strategy_shares row `biting 45` -> `44` so the rows sum to 412 against
    // an aggregate of 413. Each was re-checked against its
    // `.not.toBe(GREEN_LOG)` calibration (or, where it has none, against the
    // fact that a no-op substitution yields the GREEN log and would exit 0
    // against an `expect(status).toBe(1)`) after this move.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 04, FANOUT-GLOBAL-01 closure):
    // 413 -> 416, THREE new arms (one per-gate foreign-row calibration in
    // test_strategy_analytics_stuck_computing_reaper.sql,
    // test_retention_orphaned_running.sql and
    // test_reconcile_dropped_enqueue_sweep.sql), all landing in
    // already-annotated files/rows, so `coverage: files 48/75` and the
    // `plus 48 baseline / 48 restore leg(s)` half of lane-invocations are
    // unchanged. Then, same plan, fix round: 416 -> 422, SIX more arms
    // closing a section-coverage gap (two each, own-1/own and foreign, in
    // the SAME three files), again all landing in already-annotated
    // rows. THE THREE DELIBERATE MISMATCHES two entries above move WITH
    // this baseline and are still not typos: they now read 422 -> 423 /
    // 422 -> 423 / rows summing to 421 against an aggregate of 422.
    // ⚠️ CURRENCY 2026-09-21 (Phase 164.9 plan 10,
    // [164.8.1-TEST-ANALYTICS-URL-PROD]): 422 -> 423, and ONE row MOVED rather
    // than any row being added — the single new arm (D1, the marker-branched
    // live-destination measurement) lands in
    // test_analytics_service_settings_and_vault_tick.sql, which this fixture
    // already carries, 13 -> 14. `coverage: files 48/75` and the
    // `plus 48 baseline / 48 restore leg(s)` half of the lane-invocations line
    // are unchanged, because no file joined the annotated set. THE HAZARD IS
    // STILL THE SUBSTITUTION, not the number — see the 2026-09-17 note above for
    // the full argument. THE THREE DELIBERATE MISMATCHES move with the baseline
    // once more and are still not typos: they now read 423 -> 424 / 423 -> 424 /
    // rows summing to 422 against an aggregate of 423. The bump was applied by a
    // script that MEASURED each needle's occurrence count before substituting
    // and refused on any disagreement, so a `.replace()` whose pattern silently
    // stopped matching — which would return the GREEN log UNCHANGED and let a
    // RED arm pass on a log it never mutated — could not happen quietly.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425,
    // and TWO rows ADDED rather than any existing row moving — the new file
    // test_api_keys_sync_status_sign_in_failed.sql's own two arms (1: revert
    // the widened CHECK to the pre-migration 8-value list; 2: re-type from a
    // stale list that lost 'revoked' while still admitting 'sign_in_failed').
    // `coverage: files 49/76` above and the `plus 49 baseline / 49 restore
    // leg(s)` half of the lane-invocations line below both move because a NEW
    // file joined the annotated set — unlike every prior currency note in this
    // block, which moved arms without moving files. MEASURED via a full lane
    // run, `node scripts/mutation-runner/run.mjs`: `arms: 425/425/0`,
    // `biting: 425`, `lane-invocations: 425` (the two independent tallies
    // AGREE), `✅ No defects. Every annotated arm bit its own arm first.`,
    // exit 0. THE HAZARD IS STILL THE SUBSTITUTION, not the number — see the
    // 2026-09-17 note above for the full argument. THE THREE DELIBERATE
    // MISMATCHES below are UNCHANGED by this edit — this addition is a new
    // row, not a re-numbering of any existing row.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
    // 426, and NO row is added — the EXISTING
    // test_api_keys_sync_status_sign_in_failed.sql row moves 2 -> 3, because
    // arm 3 landed in a file this fixture already listed. That is the opposite
    // of the entry directly above, and the distinction is the whole reason
    // `plus 49 baseline / 49 restore leg(s)` does NOT move here: those legs
    // count FILES, and no file joined the annotated set.
    // MEASURED via a full lane run, `node scripts/mutation-runner/run.mjs`:
    // `coverage: files 49/76`, `arms: 426/426/0`, `biting: 426`,
    // `lane-invocations: 426` (the two independent tallies AGREE),
    // `✅ No defects. Every annotated arm bit its own arm first.`, exit 0.
    // ⛔ THE HAZARD IS STILL THE SUBSTITUTION, not the number. Every
    // `.replace()` below was re-derived and moved INDIVIDUALLY — a blanket
    // 425 -> 426 would have silently destroyed the THREE DELIBERATE MISMATCHES
    // (lane-invocations 426, biting 426 and the row-sum) by turning each into
    // an agreement, leaving those arms passing on a log they no longer mutate.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428,
    // and NO row is added — TWO EXISTING rows move by one each, the ledger
    // pair: test_ledger_refresh_composite_arm.sql 20 -> 21 and
    // test_ledger_refresh_fanout.sql 23 -> 24 (arm N in each, OPS-08-F2). The
    // `plus 49 baseline / 49 restore leg(s)` half does NOT move: those legs
    // count FILES, and no file joined the annotated set. MEASURED via a full
    // lane run, `node scripts/mutation-runner/run.mjs` (see run.mjs's
    // ARMS_FLOOR lineage for the headline lines, exit 0). Every `.replace()`
    // below was moved by a script that MEASURED each needle at exactly ONE
    // occurrence before substituting and refused otherwise, and the THREE
    // DELIBERATE MISMATCHES keep their gap of one: lane-invocations 429 against
    // 428, biting 429 against executed 428, and rows summing to 427 against an
    // aggregate of 428.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 1):
    // 428 -> 445, and the leg counts 49 -> 50: TWO EXISTING rows move (the
    // ledger pair, composite 21 -> 28 and fan-out 24 -> 31) and ONE row is ADDED
    // (test_cron_runs_rls.sql, 3), because a new file joined the annotated set.
    // Copied from ONE full lane run (see run.mjs ARMS_FLOOR). The THREE
    // DELIBERATE MISMATCHES keep their gap of one: lane-invocations 446 against
    // 445, biting 446 against executed 445, and rows summing to 444 against an
    // aggregate of 445.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): 445 -> 449,
    // THREE EXISTING rows move (fan-out 31 -> 32, composite 28 -> 29,
    // test_cron_runs_rls.sql 3 -> 5) and no row is added; the leg counts stay
    // 50. The THREE DELIBERATE MISMATCHES keep their gap of one:
    // lane-invocations 450 against 449, biting 450 against executed 449, and
    // rows summing to 448 against an aggregate of 449.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453 and the
    // leg counts 50 -> 51: ONE row is ADDED (test_mark_rpc_bridge_advisory_lock.sql,
    // 4), because a new file joined the annotated set. Copied from ONE full lane
    // run (see run.mjs ARMS_FLOOR). The THREE DELIBERATE MISMATCHES keep their
    // gap of one: lane-invocations 454 against 453, biting 454 against executed
    // 453, and rows summing to 452 against an aggregate of 453.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B pre-merge review fixes): 474 -> 483 in
    // arms/biting/lane-invocations, the per-file row 24 -> 33 and the lane-time
    // line below, copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484 in
    // arms/biting/lane-invocations, the per-file row 33 -> 34 and the lane-time
    // line below (now mean 1.2s), copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485 in
    // arms/biting/lane-invocations, the per-file row 34 -> 35 and the lane-time
    // line below (now mean 1.1s), copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486 in
    // arms/biting/lane-invocations, the per-file row 35 -> 36 and the lane-time
    // line below (now mean 1.5s), copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487 in
    // arms/biting/lane-invocations, the per-file row 36 -> 37 and the lane-time
    // line below (now mean 1.7s), copied from one full measured run.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491 in
    // arms/biting/lane-invocations and the leg counts 51 -> 52; BOTH new per-file
    // rows are present below. Copied from ONE full lane run on the merged tree.
    // The THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 492
    // against 491, biting 492 against executed 491, and rows summing to 490
    // against an aggregate of 491.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506 in
    // arms/biting/lane-invocations and the leg counts 52 -> 53; ONE row is ADDED below
    // (test_claim_compute_jobs_failed_retry_pending_pair.sql, 15). Copied from ONE full
    // lane run (see run.mjs ARMS_FLOOR). The THREE DELIBERATE MISMATCHES keep their
    // gap of one: lane-invocations 507 against 506, biting 507 against executed 506,
    // and rows summing to 505 against an aggregate of 506.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507 in
    // arms/biting/lane-invocations (legs stay 53/53) and the gate row moves to sections
    // 10 / 16. Copied from ONE full lane run. The THREE DELIBERATE MISMATCHES keep their gap
    // of one: lane-invocations 508 against 507, biting 508 against executed 507, and rows
    // summing to 506 against an aggregate of 507.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509 in
    // arms/biting/lane-invocations (legs stay 53/53) and the gate row moves to sections
    // 12 / 18. Copied from ONE full lane run. The THREE DELIBERATE MISMATCHES keep their gap
    // of one: lane-invocations 510 against 509, biting 510 against executed 509, and rows
    // summing to 508 against an aggregate of 509.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 513 -> 545 in
    // arms/biting/lane-invocations, the leg counts 53 -> 54, the NEW per-file row and the
    // lane-time line below, copied from ONE full lane run at a6fc18e45 (tree frozen). The
    // THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 546 against 545,
    // biting 546 against executed 545, and rows summing to 544 against an aggregate of 545.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 545 -> 553 in arms/biting/lane-invocations, the leg counts 54 -> 55, the NEW per-file row and the lane-time line below, copied from ONE full lane run on the merged tree (tree frozen). The THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 554 against 553, biting 554 against executed 553, and rows summing to 552 against an aggregate of 553.
 // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 553 -> 555 in arms/biting/lane-invocations, the leg counts 55 -> 56, the NEW per-file row and the lane-time line below, copied from ONE full lane run on the merged tree (tree frozen). The THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 556 against 555, biting 556 against executed 555, and rows summing to 554 against an aggregate of 555.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 555 -> 556 in arms/biting/lane-invocations, the per-file row of test_enqueue_race_loss_40001.sql (2 -> 3) and the lane-time line below, copied from ONE full lane run (tree frozen). Leg counts unchanged (no file joined). The THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 557 against 556, biting 557 against executed 556, and rows summing to 555 against an aggregate of 556.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 556 -> 574 in arms/biting/lane-invocations, the leg counts 56 -> 58, the TWO NEW per-file rows and the lane-time line below, copied from ONE full lane run on the merged tree (tree frozen). The THREE DELIBERATE MISMATCHES keep their gap of one: lane-invocations 575 against 574, biting 575 against executed 574, and rows summing to 573 against an aggregate of 574.
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): 574 -> 578 in arms/biting/lane-invocations, the leg counts 58 -> 59, the NEW per-file row and the lane-time line below, copied from ONE full lane run (tree frozen).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): 578 -> 591 in arms/biting/lane-invocations, the leg counts 59 -> 60, the NEW per-file row and the lane-time line below, copied from ONE full lane run on the tree merged with origin/main (tree frozen).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, founder D-09): 591 -> 593 in arms/biting/lane-invocations and the new gate row 13 -> 15 (arms D9, D10), copied from one full lane run (mean 3.1s -> 1.9s over 593, an idle host).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, round 3): 593 -> 597 in arms/biting/lane-invocations and the gate row 15 -> 19 (arms D11 to D14), copied from ONE full lane run (mean 1.9s -> 1.6s over 597).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, round 4): 597 -> 599 in arms/biting/lane-invocations and the gate row 19 -> 21 (arms D15 and D16), copied from ONE full lane run (mean 1.6s -> 1.7s over 599).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 599 -> 605 in arms/biting/lane-invocations, the leg counts 60 -> 61, the NEW per-file row (test_truncate_revoke_anon_authenticated.sql) and the lane-time line below, copied from one full lane run: `arms: 605/605/0`, `biting: 605`, `lane-invocations: 605 ... plus 60 baseline / 60 restore leg(s)`, `per-arm lane time: mean 3.2s over 605 arm run(s)`.
    // ⭐ CURRENCY 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main): 605 -> 610 in arms/biting/lane-invocations, the per-file row for test_truncate_revoke_anon_authenticated.sql 6 -> 11 and the mean 1.7s -> 2.0s, all copied from one full run's own lines. The leg counts stay 61 (an extension adds no file).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 610 -> 615 in arms/biting/lane-invocations, the leg counts 61 -> 62, the NEW per-file row (test_btcusdview_native_balance.sql) and the lane-time line below, copied from one full run on this branch: `arms: 615/615/0`, `biting: 615`, `lane-invocations: 615 ... plus 62 baseline / 62 restore leg(s)`, `per-arm lane time: mean 4.3s over 615 arm run(s)`.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 638 -> 643 in arms/biting/lane-invocations and the leg counts 66 -> 67 (`lane-invocations: 643 ... plus 67 baseline / 67 restore leg(s)`), copied from ONE full lane run on the tree merged with origin/main (exit 0, `No defects`).
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): 661 -> 668 in arms/biting/lane-invocations, the per-file row for test_api_keys_history_reconstruct_marker.sql 23 -> 30 and the lane-time line below, copied from ONE full lane run (tree frozen, exit 0).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): 668 -> 673 in arms/biting/lane-invocations, the leg counts 67 -> 68, the coverage line 67/94 -> 68/95, the scope line 67/67 -> 68/68 and the lane-time line below, copied from ONE full lane run of the merged tree (`arms: 673/673/0`, `lane-invocations: 673 ... plus 68 baseline / 68 restore leg(s)`, `coverage: files 68/95`, `per-arm lane time: mean 3.2s over 673 arm run(s)`). The per-file rows already carried BOTH new gates (auto-merged), so the row count was 68 against a stale numerator of 67. The derived assertions below (rows 69/68, sums 672/673, 674 invocations, 2/68 subset) follow from these.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 673 -> 683 in arms/biting/lane-invocations, the leg counts 68 -> 69, the NEW per-file row (test_get_published_trade_venues.sql) and the lane-time line below, copied from the same full lane run.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 638 -> 652 in arms/biting/lane-invocations, the leg counts 66 -> 67, the NEW per-file row (test_ops_staleness_check.sql) and the lane-time line below, copied from one full run on this branch: `arms: 652/652/0`, `biting: 652`, `lane-invocations: 652 ... plus 67 baseline / 67 restore leg(s)`, `per-arm lane time: mean 2.0s over 652 arm run(s)`.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 683 -> 697 in arms/biting/lane-invocations, the leg counts 69 -> 70, the scope line 69/69 -> 70/70, the coverage line 69/96 -> 70/97 and the lane-time line (mean 4.9s over 697) , all copied from ONE full lane run on the committed merged tree; the per-file row for test_ops_staleness_check.sql (14 arms) sits beside test_get_published_trade_venues.sql (10).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 673 -> 684 in arms/biting/lane-invocations (+12 arms of the NEW gate test_refresh_fanout_owed_key_reconstruct.sql, -1 for arm N5 moved out of the 167.1.2 fan-out gate), the leg counts 68 -> 69, the coverage line 68/95 -> 69/96, the scope line 68/68 -> 69/69, the new per-file row, the zero-snapshot row 32 -> 31 and the lane-time line below, copied from ONE full lane run (tree frozen, exit 0, `No defects`): `arms: 684/684/0`, `lane-invocations: 684 ... plus 69 baseline / 69 restore leg(s)`, `coverage: files 69/96`, `per-arm lane time: mean 2.8s over 684 arm run(s)`. The derived assertions (rows 70/69, sums 683/684, 685 invocations, 2/69 subset) follow from these.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): 684 -> 689 in arms/biting/lane-invocations (+5 arms of the owed-key fan-out gate), the owed-key row and the lane-time line below (mean 2.1s over 689 arm runs), copied from ONE full lane run on the committed tree: `arms: 689/689/0`, `lane-invocations: 689 ... plus 69 baseline / 69 restore leg(s)`, `coverage: files 69/96`.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): 689 -> 692 in arms/biting/lane-invocations (+3 arms of the owed-key fan-out gate), the owed-key row and the lane-time line below (mean 2.3s over 692 arm runs), copied from ONE full lane run on the committed tree (exit 0, `No defects`).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 697 -> 716 in arms/biting/lane-invocations, the leg counts 70 -> 71 and the per-arm line to `mean 1.4s over 716 arm run(s)`, copied from one full lane run on the committed merge.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 716 -> 723 in arms/biting/lane-invocations, the leg counts 71 -> 72, the NEW per-file row (test_strategies_anon_grants.sql) and the per-arm line to `mean 2.4s over 723 arm run(s)`, copied from one full lane run of the committed merge.
    // ⭐ CURRENCY 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): 723 -> 732 in arms/biting/lane-invocations, the leg counts 72 -> 73, the NEW per-file row, the scope gate row 21 -> 20 and the lane-time line below, copied from ONE full lane run on the merged tree (exit 0, `No defects`).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 723 -> 740 in arms/biting/lane-invocations, the leg counts 72 -> 75, the THREE new per-file rows (test_bridge_outcomes_decision_delete_cascade.sql, test_fan_in_failure_cascade.sql, test_fan_in_lock_order_race.sql) and the per-arm line to `mean 2.8s over 740 arm run(s)`, copied from the one full run (wall time 654s, load average ~25 on the host).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: the corpus-derived pins (`totalAnchored`, `armsSeen`, the ARMS_FLOOR ratchet) read `expected 743 to be 740` before they were edited; the synthetic-log values here move with them. Every count in this synthetic GREEN_LOG moves together; the per-file rows are unchanged.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): 752 -> 755 in arms/biting/lane-invocations, the per-file rows test_fan_in_lock_order_race.sql 5 -> 7 and test_bridge_outcomes_decision_delete_cascade.sql 7 -> 8, copied from the same full run (`arms: 755/755/0`); every derived pin below (the 751 -> 754 row sum, the 753 -> 756 splices, the lane-time line) moved with it.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): 755 -> 756 in arms/biting/lane-invocations and the per-file row test_fan_in_lock_order_race.sql 7 -> 8; the mean line now mirrors the measured run (2.1s over 756). MEASURED: with ARMS_FLOOR raised first, the synthetic green log read `the per-file rows sum to 755 biting arm(s) but the aggregate 'biting:' line reports 756` until the row moved.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 723 -> 738 in arms/biting/lane-invocations, the leg counts 72 -> 73, the NEW per-file row (test_okx_archive_rebuild.sql), copied from one full lane run.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): 756 -> 771 in arms/biting/lane-invocations, the leg counts 76 -> 77, coverage 76/103 -> 77/104 and the mean line (1.9s over 771), copied from ONE full lane run of the merged tree (`arms: 771/771/0`); every derived pin (the 770 row sum, the 772 splices) moved with it. The ARMS_FLOOR and FILES_FLOOR ratchets read 771 / 77 against 756 / 76 first.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 771 -> 776 in arms/biting/lane-invocations, the leg counts 77 -> 78, the NEW per-file row (test_commit_scenario_batch_fingerprint_sameday_empty.sql, biting 5) and the mean line (3.6s over 776), copied from ONE full lane run.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): 776 -> 777 in arms/biting/lane-invocations, the sameday_empty per-file row 5 -> 6 and the mean line (1.8s over 777), copied from ONE full lane run.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 777 -> 788 in arms/biting/lane-invocations, the leg counts 78 -> 79, the NEW per-file row (test_replace_allocator_equity_snapshots_window.sql, biting 11) and the mean line (1.5s over 788), copied from ONE full lane run (`arms: 788/788/0`).
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 788 -> 792 in arms/biting/lane-invocations, the window-replace row 11 -> 15 sections, the mean line (1.6s over 792), copied from ONE full lane run.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792/792/0 -> 803/803/0, 792 -> 803, 79 -> 80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803/803/0 -> 811/811/0, 803 -> 811, 80 -> 81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): 862 -> 859, -3 arms (R1, R2 and R5 of test_api_keys_history_reconstruct_marker.sql retired, D-04); copied from ONE full lane run (`coverage: files 83/110`, `arms: 859/859/0`, `biting: 859`).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815/815/0 -> 830/830/0; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): 830/830/0 -> 845/845/0; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 01): every 910 in the synthetic FULL log moves to 914 (arms, biting, lane-invocations, the mean line), the derived offsets 909/911 to 913/915 and the test_api_keys_venue_identity_uniq.sql per-file row 8 -> 12, with the 4 new twinned arms of that gate. MEASURED: the GREEN assertions read `expected 1 to be +0` against the old literals because the log's biting (910) sat below ARMS_FLOOR (914).
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): every 1021 in the synthetic FULL log moves to 1033 (arms, biting, lane-invocations, the mean line); the baseline/restore legs 93 -> 94.
    // ⭐ CURRENCY 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): every 1033 in the synthetic FULL log moves to 1041 (arms, biting, lane-invocations, the mean line); the baseline/restore legs 94 -> 95, the NEW gate test_mt5_terminal_lease.sql (+1 file, +8 arms: 1033 -> 1041, 94 -> 95 annotated, 121 -> 122 files).
    // ⭐ CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): every 1041 in the synthetic FULL log moves to 1050 (arms, biting, lane-invocations, the mean line); the baseline/restore legs stay 95. The offset literals 1040/1042 become 1049/1051. MEASURED: `--parse-only` printed `arms: 0/1050/0` and `coverage: files 95/122`.
    // ⭐ CURRENCY 2026-11-26 (poll_positions venue gate, migration 20261126180000): every 1074 in the synthetic FULL log moves to 1079 (+5 twinned arms in test_enqueue_poll_positions_cohort.sql, no file joined; derived offsets 1073/1075 -> 1078/1080).
    // ⭐ CURRENCY 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09): every 1143 in the synthetic FULL log moves to 1118 (arms, biting, lane-invocations, the mean line), the legs 102 -> 101, coverage 102/129 -> 101/128, the derived offsets 1142/1144 -> 1117/1119; the per-file rows lose test_allocator_trade_reads.sql and test_api_keys_history_reconstruct_marker.sql, test_sync_status_analytics_scope.sql 20 -> 19, and gain test_deadleftovers_drop.sql (11). MEASURED: copied from ONE full run (`coverage: files 101/128`, `arms: 1118/1118/0`, `biting: 1118`, `lane-invocations: 1118`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): every 1167 in the synthetic FULL log moves to 1170 (arms, biting, lane-invocations, the lane-time mean and every literal derived from them, 1168 -> 1171 and 1166 -> 1169 included).
    // ⭐ CURRENCY 2026-12-02 (Phase 246 ALERTREADERS, plan 10 and review fixes): every 1145 in the synthetic FULL log moves to 1167 (arms, biting, lane-invocations, the mean line, the derived offsets 1144/1146 -> 1166/1168); the ops_staleness_check per-file row 16 -> 38. MEASURED: copied from ONE full run (`coverage: files 103/130`, `arms: 1167/1167/0`, `biting: 1167`, `lane-invocations: 1167`, exit 0).
    // ⭐ CURRENCY 2026-12-06 (Phase 265 CARRIEDMEDIUMS, re-based onto Phase 266): every 1170 in the synthetic FULL log moves to 1172 (1169 -> 1171 and 1171 -> 1173 with it); per-file rows test_api_keys_venue_identity_uniq.sql 20 -> 21 (sections 18 -> 19) and test_swap_account_slot.sql 24 -> 25, each read off its own `--file` run.
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql): 1432 -> 1435, +3 twinned arms in test_contact_requests_insert_intro_authz.sql (15 -> 18); every literal derived from ARMS_FLOOR moves with it.
    // ⭐ CURRENCY 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): 1564 -> 1572, every such figure in the synthetic FULL log moves with it; the two per-file rows 17 -> 24 and 50 -> 51.
    "arms: 1572/1572/0   (executed/annotated/waived)",
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815 -> 830; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): 830 -> 845; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    "biting: 1572   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)",
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829, 81 -> 82 legs; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848, 82 -> 83 legs; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801 and 79 -> 80 legs; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815 -> 830, 80 -> 81 legs; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): 830 -> 845, 81 -> 82 legs; copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/845/0`) and the exit-0 SUBSET run of the new gate test_enqueue_dedup_record_retract.sql (15 annotated arms, `biting: 15`); the FULL local run was not run on this host (6.9 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    "lane-invocations: 1572   (arm lanes actually spawned — tallied inside runLane, independent of the 1572 the verdict loop counted; plus 117 baseline / 117 restore leg(s))",
    // 164.4-01: the per-file breakdown. ⚠️ CURRENCY 2026-09-05: these FORTY-FOUR
    // rows are the real, measured shape at plan 164.4.1-05, which annotated
    // test_reconcile_dropped_enqueue_sweep.sql (39 sections, all 39 biting) —
    // the 164.4.1-04 FORTY-THREE-row shape summing to 324 is the lineage this
    // replaces, and the 164.4.1-03 FORTY-TWO-row shape summing to 296 the
    // lineage THAT replaced. The retention row still reads 24/24 after the
    // fcbc0159 reclassification.
    // ⚠️ CURRENCY 2026-09-05 (review fix, CR-01/CR-02): the reconcile-sweep row
    // now reads 37, not the 39 the sentence above records — `3/JOB-04` and
    // `4/JOB-04` were reclassified as named INVARIANTs and are no longer
    // sections. The paragraph above stays as the dated plan-05 lineage. Sum
    // moves 363 -> 361; the row COUNT is unchanged at 44.
    // Their `biting` column must SUM to the aggregate `biting:` above
    // ⚠️ CURRENCY 2026-09-06 (phase 164.2 plan 07): one row ADDED —
    // test_sync_status_curated_sentence_survives.sql, 8 sections / 8 biting.
    // Nothing else moved: the three gates coupled to migration 20260906120000
    // in that plan gained an apply-list entry and no arm.
    // ⚠️ CURRENCY 2026-09-07 (phase 164.7 plan 05): one row ADDED —
    // test_analytics_service_settings_and_vault_tick.sql, 7 sections / 7 biting
    // (plan 02) — and TWO rows MOVED, the ledger pair 15 -> 17 each (plan 04's
    // arms K and L in both). Every row below is copied from the pinned run's
    // own output, not re-typed: `node scripts/mutation-runner/run.mjs`, exit 0,
    // `coverage: files 46/73`, `arms: 380/380/0`.
    // (6 + 2 + 7 + 4 + 3 + 7 + 10 + 7 + 3 + 9 + 7 + 7 + 3 + 5 + 7 + 2 + 7 + 5 + 5 + 1 + 17 + 17 + 11 + 2 + 1 + 37 + 3 + 24 + 5 + 9 + 5 + 2 + 8 + 5 + 28 + 4 + 9 + 45 + 5 + 8 + 1 + 6 + 4 + 5 + 11 + 1 =
    // 380) and their COUNT must equal the `coverage:` numerator (46), both of
    // which the count-recheck step asserts.
    // ⚠️ CURRENCY 2026-09-19 (phase 164.5.1.4 SYNCCURSOR, review WR-05): one row
    // ADDED — test_strategy_sync_cursors_rls.sql, 9 sections / 9 biting, placed
    // in the runner's own sort position (between test_strategy_shares_rls.sql
    // and test_strategy_verifications_wizard_session_tenant_scope.sql). The
    // parenthesised sum above is 164.7-plan-05 LINEAGE and is deliberately not
    // re-typed; the live arithmetic is 402 + 9 = 411 over 48 rows, and both
    // halves — the row COUNT against the `coverage:` numerator (48) and the
    // biting SUM against `biting: 411` — are what the count-recheck step
    // asserts. MEASURED over scanCorpus at this commit, not reasoned about:
    // `filesTotal 75 / annotated 48 / totalAnchored 411 / waivers 0`.
    "  file test_allocator_equity_derived_rls.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6",
    "  file test_allocator_holdings_per_key_unique.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6",
    // ⭐ ADDED 2026-10-27 (Phase 171 READCEILING, plan 06): the trade-read store gate, copied from the full run's own per-file line.
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05): 14 -> 17 (U3, W1, K1), copied from the file's DIAGNOSTIC run (`arms: 17/17/0`, `biting: 17`; 242-04-SUMMARY).
    "  file test_analytics_service_settings_and_vault_tick.sql: sections 17 / judged 17 / annotated 17 / waived 0 / biting 17",
    // ⭐ CURRENCY 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09): the NEW gate test_anon_dollar_columns_revoke.sql, copied from the ONE full run's row (`file test_anon_dollar_columns_revoke.sql: sections 10 / judged 10 / annotated 10 / waived 0 / biting 10`). Every literal derived from it in this fixture moves with it: 1215 -> 1225 (arms, biting, lane-invocations, the derived offsets 1214/1216 -> 1224/1226), the legs and scope 106 -> 107, coverage 106/133 -> 107/134, the lane-time mean 1.7s -> 4.3s. MEASURED: copied from ONE full run (`coverage: files 107/134`, `arms: 1225/1225/0`, `biting: 1225`, `lane-invocations: 1225`, `per-arm lane time: mean 4.3s over 1225 arm run(s)`).
    "  file test_anon_dollar_columns_revoke.sql: sections 10 / judged 10 / annotated 10 / waived 0 / biting 10",
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, plan 04): the NEW gate test_read_strategy_dollar_figures.sql, copied from the ONE full run's row (`file test_read_strategy_dollar_figures.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24`). Every other literal in this fixture moved with the aggregate: 1225 -> 1249 arms, 107 -> 108 annotated, 134 -> 135 files, the derived offsets 1224/1226 -> 1248/1250, mean 4.3s -> 1.6s.
    // ⭐ CURRENCY 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): the new gate file, 5 arms.
    "  file test_internal_columns_and_unused_rules.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_read_strategy_dollar_figures.sql: sections 25 / judged 25 / annotated 25 / waived 0 / biting 25",
    // ⭐ CURRENCY 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16): the NEW gate test_authenticated_dollar_columns_revoke.sql, copied from the ONE full run's row (`file test_authenticated_dollar_columns_revoke.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19`). Every other literal in this fixture moved with the aggregate: 1250 -> 1269 arms, 108 -> 109 annotated, 135 -> 136 files, the derived offsets (rows sum to 1268, 110 printed vs 109 annotated), `biting arms 1269 >= 1269`, mean 1.8s -> 1.9s. Each is the GREEN_LOG pin above, restated; none is an independent number.
    "  file test_authenticated_dollar_columns_revoke.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19",
    // ⭐ ADDED 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): the moved-flow price store gate, copied from the full run's own per-file line.
    "  file test_api_key_flow_prices.sql: sections 8 / judged 13 / annotated 13 / waived 0 / biting 13",
    // ⭐ ADDED 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): the nav-marks gate, copied from the full run's own per-file line.
    "  file test_api_key_nav_marks.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11",
    // CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): 41 -> 45 twinned arms (plan 10's RECON-server-other, RECON-server-null, RECON-server-keynull, RECON-server-same); copied from the `--file` diagnostic run's own per-file line (`sections 45 / judged 45 / annotated 45 / waived 0 / biting 45`).
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): 45 -> 46 twinned arms, copied from ONE full run's own per-file line (`sections 46 / judged 46 / annotated 46 / waived 0 / biting 46`).
    "  file test_api_keys_account_identity.sql: sections 46 / judged 46 / annotated 46 / waived 0 / biting 46",
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): 4 -> 5 ('5c fence restored'), copied from the file's DIAGNOSTIC run (`arms: 5/5/0`, `biting: 5`).
    "  file test_api_keys_exchange_not_user_writable.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    // ⭐ ADDED 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): the per-key reconstruct-marker gate, copied from ONE full lane run.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): 3 -> 8 (2s, 2a, 2b, 2c, 2w), copied from the file's DIAGNOSTIC run (`arms: 8/8/0`, `biting: 8`, `sections 4 / judged 8`).
    // ⭐ CURRENCY 2026-11-28 (Phase 243 DBBACKSTOP, plan 10 fix round 1, WR-02 + RLS-M1): 8 -> 10 (+2w-q and 2w-m), copied from the file's DIAGNOSTIC run (`arms: 10/10/0`, `biting: 10`, `sections 4 / judged 10`).
    "  file test_api_keys_insert_not_client_writable.sql: sections 4 / judged 10 / annotated 10 / waived 0 / biting 10",
    // ⭐ ADDED 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2) — the D-11
    // arm B CHECK-widening gate: arm 1 (revert to the pre-migration 8-value
    // list) and arm 2 (stale re-type losing 'revoked' while still admitting
    // 'sign_in_failed'). No mismatch — sections/judged/annotated/biting all
    // agree at 2, unlike the deliberate mismatches elsewhere in this fixture.
    // ⭐ MOVED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix), 2 -> 3 —
    // arm 3, the prefix-family mutation (drop 'complete', keep
    // 'complete_with_warnings') that this file's pre-fix substring probe passed
    // clean. Still no mismatch: all four columns agree at 3. MEASURED off the
    // full lane run's own per-file line.
    "  file test_api_keys_sync_status_sign_in_failed.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3",
    // CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): 12 -> 14 twinned arms (6v-writes-ws, 6v-check-ws); the row is the --file diagnostic run's own line (`sections 12 / judged 14 / annotated 14 / waived 0 / biting 14`), and the sections figure does not move because the two new arm identities carry no section-merging suffix beyond those the file already had.
    // CURRENCY 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 13): 14 -> 15 twinned arms (+6v-owner-read; 6v-no-grant keeps its id), 12 -> 13 sections; sections from `--parse-only` (`sections 13 / judged 0 / annotated 15`).
    // CURRENCY 2026-11-26 (Phase 225 ONEACCOUNTONCE, plan 19 round 2, PR-3 re-base): 15 -> 20 twinned arms (plan 10's 6s-null-null, 6s-two-servers, 6s-same-server, 6s-null-vs-set, 6s-two-owners on top of plan 13's 6v-owner-read), 13 -> 18 sections; copied from the `--file` diagnostic run's own per-file line (`sections 18 / judged 20 / annotated 20 / waived 0 / biting 20`).
    "  file test_api_keys_venue_identity_uniq.sql: sections 19 / judged 21 / annotated 21 / waived 0 / biting 21",
    "  file test_apply_test_ledger_class.sql: sections 3 / judged 5 / annotated 5 / waived 0 / biting 5",
    // ADDED 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): the public.auth_user_has_password(uuid) gate, shaped like the --file diagnostic row of plan 04's run (9 twinned arms: `arms: 9/9/0`, `biting: 9`); the `sections 7` figure is the parse-only table's own reading (`sections 7 / judged 0 / annotated 9 / waived 0 / biting 0`), and the row is a fixture line, not a captured one.
    "  file test_auth_user_has_password.sql: sections 7 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ADDED 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): the public.swap_account_slot gate, shaped like the --file diagnostic row of this plan's run (13 twinned arms: `arms: 13/13/0`, `biting: 13`).
    // CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): 13 -> 24 twinned arms, copied from the --file diagnostic run's own line (`arms: 24/24/0`, `biting: 24`).
    "  file test_deadleftovers_drop.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12",
    // ⭐ CURRENCY 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): the NEW gate, copied from its `--file` run.
    "  file test_sanitize_user_personal_text.sql: sections 40 / judged 40 / annotated 40 / waived 0 / biting 40",
    "  file test_swap_account_slot.sql: sections 25 / judged 25 / annotated 25 / waived 0 / biting 25",
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes): 6 -> 7 (OD7). The per-file rows must sum to the aggregate.
    // ⭐ ADDED 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): the bridge-outcome derived-basis gate, copied from the full run's own per-file line.
    "  file test_bridge_outcome_deltas_derived.sql: sections 16 / judged 44 / annotated 44 / waived 0 / biting 44",
    "  file test_bridge_outcomes_decision_delete_cascade.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12",
    "  file test_btcusdview_native_balance.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_capital_ownership_allocation_guard.sql: sections 10 / judged 10 / annotated 10 / waived 0 / biting 10",
    "  file test_capital_ownership_column.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    // ⭐ ADDED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): the gate for migration
    // 20260927120000, fifteen arms, copied from the full run's own per-file line. It
    // ends `biting 15`, not `biting 45`, so the row-sum arm's `biting 45$` regex still
    // matches only the strategy_shares row.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): sections 9 -> 10,
    // judged/annotated/biting 15 -> 16 (arm W-LOWTWIN), copied from the full run's own line.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): sections 10 -> 12,
    // judged/annotated/biting 16 -> 18 (arms W-C39SIB, W-C39INTRO), copied from the full run's own line.
    "  file test_claim_compute_jobs_failed_retry_pending_pair.sql: sections 12 / judged 18 / annotated 18 / waived 0 / biting 18",
    // ⭐ CURRENCY 2026-12-10 (Phase 273 SYNCFAULTS, plan 01): the NEW gate test_clear_compute_job_seed_hold.sql, copied from the DIAGNOSTIC run's row (`file test_clear_compute_job_seed_hold.sql: sections 14 / judged 14 / annotated 14 / waived 0 / biting 14`); every 1180 in the synthetic FULL log below moves to 1194 and every 104 file count to 105.
    "  file test_clear_compute_job_seed_hold.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15",
    "  file test_client_role_timeouts.sql: sections 4 / judged 6 / annotated 6 / waived 0 / biting 6",
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): the two DBACC-02 gates add two real per-file rows (+2 files, +14 arms: 1085 -> 1099, 97 -> 99 annotated, 124 -> 126 files), copied from each file's own DIAGNOSTIC run.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): test_insert_api_key_rpc.sql 8 -> 9 twinned arms (R9, every parameter lands in its own column), copied from the --file diagnostic run's own line (`arms: 9/9/0`, `biting: 9`, `sections 9 / judged 9`). Aggregate 1099 -> 1100.
    "  file test_insert_api_key_rpc.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ⭐ CURRENCY 2026-12-21 (Phase 294 KEYREMOVAL, plan 08): the two NEW key-lifecycle gates add two real per-file rows (+2 files, +94 arms), copied verbatim from ONE full run's own lines (`coverage: files 111/138`, `arms: 1364/1364/0`, `biting: 1364`).
    "  file test_key_lifecycle_recompute.sql: sections 45 / judged 45 / annotated 45 / waived 0 / biting 45",
    "  file test_key_lifecycle_tombstone.sql: sections 99 / judged 99 / annotated 99 / waived 0 / biting 99",
    "  file test_key_link_race.sql: sections 13 / judged 13 / annotated 13 / waived 0 / biting 13",
    "  file test_api_keys_user_id_immutable.sql: sections 4 / judged 6 / annotated 6 / waived 0 / biting 6",
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): the DBACC-01 gate adds one real per-file row (+1 file, +7 arms: 1110 -> 1117, 99 -> 100 annotated, 126 -> 127 files), copied from its own DIAGNOSTIC run (`arms: 7/7/0`, `biting: 7`, `sections 7 / judged 7 / annotated 7 / waived 0 / biting 7`).
    "  file test_strategy_analytics_anon_grants.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): the sameday_empty gate, copied from the full run's own per-file line.
    "  file test_commit_scenario_batch_fingerprint_sameday_empty.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6",
    "  file test_commit_scenario_batch_fingerprint_unpriced.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    // ADDED 2026-11-25 (Phase 225 ONEACCOUNTONCE, plan 16): the commit_scenario_batch server-aware identity gate, copied from the --file diagnostic run's own line (`arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`, `sections 12 / judged 12 / annotated 12`). FILES 93 -> 94, arms 1021 -> 1033.
    "  file test_commit_scenario_batch_venue_server_identity.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_compute_job_attempt_failures.sql: sections 16 / judged 22 / annotated 22 / waived 0 / biting 22",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_compute_job_claim_renewal.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_compute_job_fence_errcode.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): the NEW per-file row, read off the run's own line; sections 10 / judged 10 because the untwinned control arm raises with the ARM x FAILED spelling the runner does not attribute.
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 10 -> 12 sections; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    "  file test_compute_job_metadata_merge.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12",
    // ADDED 2026-11-28 (Phase 257 SEEDHOLD, plan 02): the fenced seed-hold merge RPC gate (9 twinned arms, one per section), copied from the --file diagnostic run's own line (`arms: 9/9/0`, `biting: 9`).
    "  file test_compute_job_seed_hold.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_compute_jobs_error_kind_copy_parity.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3",
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): the NEW per-file row, copied verbatim from the exit-0 SUBSET run's own line (`sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`); the rows still sum to the aggregate.
    "  file test_contact_requests_insert_intro_authz.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_create_wizard_strategy_for_key.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_cron_runs_rls.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05): 8 -> 11 (W1, P2, K1), copied from the file's DIAGNOSTIC run (`arms: 11/11/0`, `biting: 11`; 242-02-SUMMARY).
    "  file test_cron_sync_tick.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11",
    "  file test_csv_daily_returns_perkey_rls.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    "  file test_csv_finalize_atomic_fold.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    "  file test_csv_finalize_auth_guard.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3",
    "  file test_csv_finalize_double_submit.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): the NEW gate, copied from its `--file` run.
    "  file test_deletion_request_insert.sql: sections 14 / judged 14 / annotated 14 / waived 0 / biting 14",
    "  file test_derive_allocator_keys_fanout.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): the NEW gate, copied from its `--file` run.
    "  file test_direct_database_access.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16",
    "  file test_enqueue_compute_job_dedupe_non_terminal.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): the NEW gate's per-file row, copied verbatim from the subset run's own line, in sorted position so the rows still sum to the aggregate (846 since review fix WR-01 added DPC-SKIP: 15 -> 16 sections).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): the per-file row of test_enqueue_dedup_record_retract.sql 16 -> 18, verbatim from the SUBSET run's own line, in sorted position so the rows still sum to the aggregate (864); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    "  file test_enqueue_dedup_record_retract.sql: sections 18 / judged 18 / annotated 18 / waived 0 / biting 18",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    // ⭐ CURRENCY 2026-11-25 (poll_positions venue gate, migration 20261126180000): 11 -> 16 (P8, P8/sfox, P8/deribit, P9/binance, P9/bybit), copied verbatim from the file's DIAGNOSTIC run (`arms: 16/16/0`, `biting: 16`).
    "  file test_enqueue_poll_positions_cohort.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16",
    "  file test_enqueue_race_loss_40001.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3",
    // ⭐ ADDED 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): the contact-dedupe gate, copied from the full run's own per-file line.
    "  file test_fan_in_failure_cascade.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes): 3 -> 5 (FL4, FL5). The per-file rows must sum to the aggregate.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): 7 -> 8 (FL8). The per-file rows must sum to the aggregate.
    "  file test_fan_in_lock_order_race.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_first_hop_enqueue_sweep.sql: sections 14 / judged 23 / annotated 23 / waived 0 / biting 23",
    "  file test_for_quants_leads_contact_dedupe.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    "  file test_funding_fees_rls.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    // ⭐ CURRENCY 2026-11-14 (Phase 210 PUBLICTRUTH, plan 01, D-09): the per-file row of test_get_published_trade_venues.sql 10 -> 12, the same +2 as the aggregate; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/832/0`) and the exit-0 SUBSET run of test_get_published_trade_venues.sql (`arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`); no full run on this host.
    "  file test_get_published_trade_venues.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12",
    "  file test_get_published_trust_signals.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7",
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, plan 20): 5 -> 11 (arms 7 to 12). The per-file rows must sum to the aggregate, which moved 803 -> 809 with them; every `803`/`804`/`802` in a CODE line of this file moved +6 in the same commit. Copied from the full run's own per-file line.
    // ⭐ CURRENCY 2026-11-07 (Phase 194 FIGURETRUTH, review round 1 fix, D-18): 11 -> 13 (arms 13 and 14). The per-file rows must sum to the aggregate, which moved 809 -> 811 with them; every `809`/`808`/`810` in a CODE line of this file moved +2 in the same commit. Copied from the full run's own per-file line.
    // ⭐ CURRENCY 2026-11-10 (Phase 194.2 FIGURERESIDUALS, plan 03, D-01): 13 -> 17 (arms 15 to 18). The per-file rows must sum to the aggregate, which moved 811 -> 815 with them; every `811`/`812`/`810` in a CODE line of this file moved +4 in the same commit. Copied from the full run's own per-file line.
    "  file test_get_verified_cohort_rank_gate.sql: sections 17 / judged 17 / annotated 17 / waived 0 / biting 17",
    "  file test_guard_wizard_draft_updates_auth_uid.sql: sections 1 / judged 1 / annotated 1 / waived 0 / biting 1",
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): the per-file row of test_ledger_refresh_composite_arm.sql 29 -> 30, verbatim from the SUBSET run's own line, in sorted position so the rows still sum to the aggregate (864); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    "  file test_ledger_refresh_composite_arm.sql: sections 30 / judged 30 / annotated 30 / waived 0 / biting 30",
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE, plan 01): 32 -> 35 (P1, P2, P3). The per-file rows must sum to the aggregate, which moved 803 -> 806 with them; every `803`/`804`/`802` in a CODE line of this file moved +3 in the same commit, while the dated CURRENCY comments above them stay as lineage.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 1, D-04): 35 -> 36 (P4), aggregate 806 -> 807; every `806`/`805`/`807` in a CODE line of this file moved +1.
    // ⭐ CURRENCY 2026-10-27 (Phase 174 MARKPAUSE fix round 2, SFH-2 N1): 36 -> 37 (P5), aggregate 807 -> 808; every `807`/`806`/`808` in a CODE line of this file moved +1.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): the per-file row of test_ledger_refresh_fanout.sql 37 -> 44, verbatim from the SUBSET run's own line, in sorted position so the rows still sum to the aggregate (864); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): the per-file row of test_ledger_refresh_fanout.sql 47 -> 50, verbatim from the SUBSET run's own line, so the rows still sum to the aggregate 1170.
    "  file test_ledger_refresh_fanout.sql: sections 51 / judged 51 / annotated 51 / waived 0 / biting 51",
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): the per-file row of test_ledger_refresh_staleness.sql 11 -> 17, verbatim from the SUBSET run's own line, in sorted position so the rows still sum to the aggregate (864); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    "  file test_ledger_refresh_staleness.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24",
    // ⭐ ADDED 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix WR-01): the NEW test_log_audit_event_worker_only_deny.sql, the nine surviving arms of the retired marker gate (D1-D4, D6, D7, D5, R3, R4). Copied verbatim from the full run's own per-file line.
    "  file test_log_audit_event_worker_only_deny.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ⭐ ADDED 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): the
    // LANE-ONLY two-backend dblink gate, arms L1-L4, copied from the full run's
    // own per-file line. It ends `biting 4`, not `biting 45`, so the row-sum arm's
    // `biting 45$` regex still matches only the strategy_shares row.
    "  file test_mark_rpc_bridge_advisory_lock.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    "  file test_metrics_by_basis_write.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    // ADDED 2026-11-17 (Phase 155.1 SERVERCLOCK, plan 05): the server-clock readings gate, copied verbatim from the --file diagnostic run's own per-file line (24 twinned arms, `sections 9 / judged 24`).
    "  file test_mt5_server_clock_readings.sql: sections 9 / judged 24 / annotated 24 / waived 0 / biting 24",
    // ADDED 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): the MT5 terminal lease gate, copied from the full run's own per-file line (`arms: 8/8/0`, `biting: 8`).
    "  file test_mt5_terminal_lease.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ⭐ ADDED 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): the okx archive rebuild gate, copied from the full run's own per-file line.
    "  file test_okx_archive_rebuild.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15",
    // ⭐ ADDED 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): the ops_staleness_check gate, copied from the full run's own per-file line.
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05): 14 -> 16 (W1, K1), copied from the file's DIAGNOSTIC run (`arms: 16/16/0`, `biting: 16`; 242-03-SUMMARY).
    // ⭐ CURRENCY 2026-12-01 (Phase 246 ALERTREADERS, plan 10): 16 -> 35 (D1 to D8, E1 to E11), copied from ONE full run's own per-file line (`arms: 1147/1147/0`, `biting: 1147`).
    // ⭐ CURRENCY 2026-12-01 (Phase 246 ALERTREADERS, round-1 review fix, Fixer B): 35 -> 38 (D9, D10, E12), copied from the `--file` run's own per-file line (`sections 38 / judged 38 / annotated 38 / waived 0 / biting 38`).
    "  file test_ops_staleness_check.sql: sections 45 / judged 45 / annotated 45 / waived 0 / biting 45",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_orphan_reaped_attempt_record.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    // ⭐ CURRENCY 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05): 7 -> 9 (W1, K1), copied from the file's DIAGNOSTIC run (`arms: 9/9/0`, `biting: 9`; 242-03-SUMMARY).
    "  file test_prod_prober_cadence.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ⭐ CURRENCY 2026-12-07 (Phase 280 PROBER, plan 04): the NEW gate test_prod_prober_dispatch.sql, copied from the ONE full lane run's row (`file test_prod_prober_dispatch.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`); every 1172 in the synthetic FULL log moves to 1180 (1171 -> 1179 and 1173 -> 1181 with it), the legs and annotated counts 103 -> 104, coverage 103/130 -> 104/131.
    "  file test_prod_prober_dispatch.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ADDED 2026-11-19 (Phase 219 ACCOUNTEMAIL, plan 03): the profiles.email sync gate, shaped like the --file diagnostic row of plan 01's run (10 twinned arms: `arms: 10/10/0`, `biting: 10`); the `sections 8` figure is the parse-only table's own reading (`sections 8 / judged 0 / annotated 10 / waived 0 / biting 0`), and the row is a fixture line, not a captured one.
    "  file test_profiles_email_sync.sql: sections 8 / judged 10 / annotated 10 / waived 0 / biting 10",
    // ⭐ CURRENCY 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): the NEW gate, copied from its `--file` run.
    "  file test_profiles_and_strategy_references.sql: sections 13 / judged 13 / annotated 13 / waived 0 / biting 13",
    "  file test_profiles_privileged_columns_locked.sql: sections 1 / judged 1 / annotated 1 / waived 0 / biting 1",
    "  file test_reconcile_dropped_enqueue_sweep.sql: sections 40 / judged 40 / annotated 40 / waived 0 / biting 40",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_reconcile_readmit_exhaustions.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, plan 06): the NEW gate test_refresh_snapshot_capture_restore.sql, copied from the file's DIAGNOSTIC run (`arms: 11/11/0`, `biting: 11`; 269-01-SUMMARY); every 1180 in the synthetic FULL log moves to 1191 (1179 -> 1190 and 1181 -> 1192 with it), the legs and annotated counts 104 -> 105, coverage 104/131 -> 105/132.
    "  file test_refresh_snapshot_capture_restore.sql: sections 20 / judged 20 / annotated 20 / waived 0 / biting 20",
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): the NEW gate's per-file row, copied verbatim from ONE full lane run's own line (`coverage: files 92/119`, `arms: 979/979/0`, `biting: 979`).
    "  file test_reset_stalled_bridge_provenance.sql: sections 5 / judged 6 / annotated 6 / waived 0 / biting 6",
    // ⭐ ADDED 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): the owed-key fan-out gate (plan 04), copied from ONE full lane run (tree frozen). The 167.1.2 gate row below moved 27/32 -> 26/31 (arm N5 moved to O1 of this gate).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): the owed-key gate row 11/12 -> 13/17 (+5 arms: O11, O11i, O11g, O12, O12g), copied from ONE full lane run on the committed tree (exit 0, `No defects`).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): the owed-key gate row 13/17 -> 14/20 (+3 arms: O13, O13l, O13r), copied from ONE full lane run on the committed tree (exit 0, `No defects`).
    // ⭐ ADDED 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): the window-replace gate, copied from the full run's own per-file line.
    "  file test_resync_retry_single_job.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3",
    "  file test_retention_orphaned_running.sql: sections 27 / judged 27 / annotated 27 / waived 0 / biting 27",
    "  file test_scenario_downgrade_sweep.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_scenario_shares_rls.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_scenarios_rls.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_set_compute_job_progress.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    // ⭐ ADDED 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): the anon grants gate's per-file row, copied from the full lane run (`sections 7 / judged 7 / annotated 7 / waived 0 / biting 7`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): per-file row of test_strategies_anon_grants.sql, copied from the --file diagnostic run: sections 8 / judged 9 / annotated 9 / waived 0 / biting 9
    "  file test_strategies_anon_grants.sql: sections 8 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_strategies_private_owner_isolation.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    // ⭐ ADDED 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the computed_at success-only gate, copied from the merged-tree full run's own per-file line.
    "  file test_strategy_analytics_computed_at_success_only.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_strategy_analytics_series_completeness.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_strategy_analytics_stuck_computing_reaper.sql: sections 31 / judged 31 / annotated 31 / waived 0 / biting 31",
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): per-file row of test_strategy_analytics_trade_fetch_provenance.sql, copied from the --file diagnostic run: sections 10 / judged 17 / annotated 17 / waived 0 / biting 17
    "  file test_strategy_analytics_trade_fetch_provenance.sql: sections 10 / judged 17 / annotated 17 / waived 0 / biting 17",
    // ADDED 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): the unit_segments column gate (9 twinned arms in 6 sections), copied from the --file diagnostic run own line (`arms: 9/9/0`, `biting: 9`).
    "  file test_strategy_analytics_unit_segments.sql: sections 6 / judged 9 / annotated 9 / waived 0 / biting 9",
    // ADDED 2026-11-26 (Phase 253 BINANCECURSOR, plan 03): the per-strategy fills re-read bound gate, copied from the --file diagnostic run's own line (`arms: 24/24/0`, `biting: 24`). MERGED with Phase 230 on origin/main 9c26bf3f7 (1041 + 24 = 1065 arms, 95 + 1 = 96 annotated files).
    "  file test_strategy_fills_reread_bound.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24",
    "  file test_strategy_keys_publish_integrity.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    "  file test_strategy_keys_rls.sql: sections 8 / judged 9 / annotated 9 / waived 0 / biting 9",
    "  file test_strategy_owner_limits.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24",
    "  file test_strategy_shares_rls.sql: sections 35 / judged 45 / annotated 45 / waived 0 / biting 45",
    "  file test_strategy_sync_cursors_rls.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11",
    "  file test_strategy_verifications_wizard_session_tenant_scope.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    // ⭐ ADDED 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): the side-kind scope gate, copied from the full run's own per-file line.
    "  file test_sync_status_analytics_scope.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19",
    "  file test_sync_status_bridge_lock.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    "  file test_sync_status_bridge_residues.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16",
    // ⭐ ADDED 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP, plan 07): the runner-only date gate, copied from the one full lane run on the merged tree. The scope gate row above moved 21 -> 20 (arm D15 retired).
    "  file test_sync_status_computed_at_runner_only.sql: sections 10 / judged 10 / annotated 10 / waived 0 / biting 10",
    "  file test_sync_status_curated_sentence_survives.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8",
    "  file test_sync_status_marked_refresh_protected.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    // ⭐ CURRENCY 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): the NEW gate, copied from its `--file` run.
    "  file test_trades_erased_owner.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    "  file test_truncate_revoke_anon_authenticated.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11",
    "  file test_user_notes_dashboard_scope.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6",
    "  file test_weight_snapshot_seed_secdef.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4",
    "  file test_wizard_composite_fence.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5",
    "  file test_wizard_composite_members.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11",
    "  file test_wizard_session_idempotency.sql: sections 1 / judged 1 / annotated 1 / waived 0 / biting 1",
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): copied from the full run that
    // measured the floors.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): copied from the full run
    // that measured the floor.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): copied from the
    // full run that measured the floor.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): copied from the full run
    // that measured the floors.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): copied from the full run that measured the floors.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): copied from the full run that measured the floors.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): copied from the full run that measured the floors.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): copied from the full run that measured the floors (mean 1.2s -> 1.1s over 574).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): copied from the full run that measured the floors (mean 1.1s -> 2.6s over 578, a loaded host: sibling worktrees were running lanes).
    // ⭐ CURRENCY 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): copied from the full run that measured the floors (mean 2.6s -> 3.1s over 591; sibling lanes were running on the host).
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): mean 4.3s -> 2.4s over 630, from the same full run of the merged tree.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): mean 1.4s over 638 -> 643 arm run(s), copied from the same full run (`per-arm lane time: mean 1.4s over 643 arm run(s)`).
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): mean 1.4s -> 2.0s over 652, from the same full run (a loaded host: sibling worktrees were running lanes).
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): mean 1.4s -> 2.4s over 723, from the same full run.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): mean 2.4s -> 2.8s over 723 -> 740, from the same full run.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): mean 2.4s -> 2.5s over 738, from the same full run.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 1.6 -> 1.7, 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 1.7 -> 5.0, 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 2.4s/816 -> 1.7s/829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 1.7s/829 -> 2.6s/848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 09): 2.6s/862 -> 1.6s/859 ; copied from ONE full lane run (`coverage: files 83/110`, `arms: 859/859/0`, `biting: 859`), R1, R2 and R5 of test_api_keys_history_reconstruct_marker.sql retired (D-04).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 1.6s/791 -> 1.8s/801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 1.8s/801 -> 2.1s/803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 1.9s/815 -> 1.1s/830; the mean is the exit-0 SUBSET run's own `per-arm lane time: mean 1.1s over 15 arm run(s)` (no full run on this host), the arm count is the corpus's; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): 1.1s/830 -> 6.0s/845; the mean is the exit-0 SUBSET run's own `per-arm lane time: mean 6.0s over 15 arm run(s)` on this host, the count is the new aggregate.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    "per-arm lane time: mean 2.9s over 1572 arm run(s)",
    "",
    "✅ No defects. Every annotated arm bit its own arm first.",
    "",
  ].join("\n");

  it("GREEN: a log whose two tallies agree passes and says so", () => {
    const r = runCountRecheck(GREEN_LOG);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("the runner's two tallies agree");
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 -> 426.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 449 -> 474.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B pre-merge review fixes): 474 -> 483.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 513 -> 545.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 545 -> 553.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 553 -> 555.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 555 -> 556.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 556 -> 574.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): 638 -> 643 lanes spawned in the count-recheck.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 723 -> 740 lanes spawned in the count-recheck.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: the corpus-derived pins (`totalAnchored`, `armsSeen`, the ARMS_FLOOR ratchet) read `expected 743 to be 740` before they were edited; the synthetic-log values here move with them.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 723 -> 738 lanes spawned in the count-recheck.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 777 -> 788 lanes spawned in the count-recheck.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 788 -> 792.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815 -> 830; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    expect(r.out).toContain("1572 arm lane(s) spawned");
  });

  // ── 164.4-01, criterion 1 as amended: a SILENT EXCLUSION must fail here ──
  // `coverage: files N/71` is a ratio over every `.sql` in the scope dir, and
  // this phase's end state deliberately leaves the non-idiom files uncovered.
  // The runner names them; these two arms prove the CI step can fail when it
  // stops naming them, and when the count it claims contradicts the names it
  // printed. Without them the assertion would be a line nothing tests.
  it("RED: the unreachable line ABSENT is a MEASURE_FAIL — a silent exclusion fails like a missing annotation", () => {
    const without = GREEN_LOG.replace(/^unreachable: .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(without);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'unreachable:");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: a CLAIMED count that disagrees with the NAMES printed beside it fails, quoting both numbers", () => {
    const lying = GREEN_LOG.replace(/^unreachable: 2 file\(s\) /m, "unreachable: 3 file(s) ");
    expect(lying).not.toBe(GREEN_LOG);
    const r = runCountRecheck(lying);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("CLAIMS 3 excluded file(s) but NAMES 2");
    expect(r.out).not.toContain("two tallies agree");
  });

  // ── 164.4-03, criterion 4: a SILENT DEFERRAL must fail here too ─────────
  // Four idiom files are deferred because the pg-lane cannot host pg_cron. Left
  // inside `  pending:` they would read, at the phase's end, as work nobody got
  // to — the repudiation shape criterion 4 exists to close. These two arms
  // prove the CI step fails when the runner stops naming them, and when the
  // count it claims contradicts the names it printed.
  it("RED: the lane-blocked line ABSENT is a MEASURE_FAIL — a silent deferral fails like a missing annotation", () => {
    const without = GREEN_LOG.replace(/^lane-blocked: .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(without);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'lane-blocked:");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: a CLAIMED deferred count that disagrees with the NAMES printed beside it fails, quoting both numbers", () => {
    const lying = GREEN_LOG.replace(/^lane-blocked: 2 file\(s\) /m, "lane-blocked: 3 file(s) ");
    expect(lying).not.toBe(GREEN_LOG);
    const r = runCountRecheck(lying);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("CLAIMS 3 deferred file(s) but NAMES 2");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("GREEN: the EMPTY deferred class — the state the repo is now permanently in — survives the real CI parser", () => {
    // ⛔ THE GAP THIS CLOSES (plan 164.4.1-06). Every arm above drives the CI
    // step over a NON-EMPTY `lane-blocked:` line, because that was the only
    // state the corpus could produce while [REDUNDER-PGCRON] was open. Phase
    // 164.4.1 emptied the class, so the line the gate now sees on EVERY real run
    // — count 0, no `*.sql` token anywhere in the reason — was exercised by
    // nothing. That is the shape ci.yml's own `|| true` comment predicted in
    // advance ("an EMPTY deferred set … the state this phase's successor
    // reaches"): under `set -euo pipefail` the `grep -o` matches nothing and
    // exits 1, which without that guard would abort the step with NO
    // `::error::` at all and leave the numeric comparison unreachable. A step
    // that dies silently on the ONE state it will now always be handed is worse
    // than one that fails loudly, and nothing was proving it does not.
    //
    // The line below is the runner's real empty-case output, copied from
    // `node scripts/mutation-runner/run.mjs --parse-only` at this commit, so a
    // future reword of the reason that reintroduces a filename (claimed 0,
    // named 1) fails here.
    const emptyClass = GREEN_LOG.replace(
      /^lane-blocked: .*$/m,
      "lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — " +
        "(none; the lane hosts pg_cron since Phase 164.4.1, TODOS [REDUNDER-PGCRON] retired 2026-09-05)",
    );
    // Non-vacuity of the fixture, both directions: the substitution really
    // happened, and the reason really carries no filename for the cross-check
    // to count against a claimed 0.
    expect(emptyClass, "the substitution must actually change the log").not.toBe(GREEN_LOG);
    expect(emptyClass).toMatch(/^lane-blocked: 0 file\(s\) /m);
    const reason = emptyClass.split("\n").find((l) => l.startsWith("lane-blocked: "))!;
    expect(reason.match(/[A-Za-z0-9_]+\.sql/), "the empty reason must name no gate file").toBeNull();

    const r = runCountRecheck(emptyClass);
    expect(r.status, r.out).toBe(0);
    // It did not merely avoid dying — it reached the END of the step. The
    // agreement line is printed after every parse, so its presence is what
    // distinguishes "ran through" from "exited quietly at the `grep -o`".
    expect(r.out).toContain("two tallies agree");
    expect(r.out).not.toContain("MEASURE_FAIL");
  });

  // ── 164.4-03, threat T-164.4-11: the reason must have been MEASURED ─────
  // The lane-blocked class is derived from the corpus; its printed reason is a
  // claim about the LANE. A run that stopped probing would keep printing four
  // deferred files with nothing able to contradict them. CI's job is to notice
  // the probe went MISSING — the one failure the runner cannot report about
  // itself, since a runner that never probed also never raises the defect.
  it("RED: the lane-probe line ABSENT is a MEASURE_FAIL — an unmeasured deferral reason is not a measurement", () => {
    const without = GREEN_LOG.replace(/^lane-probe: .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(without);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'lane-probe:");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: the runner's UNREADABLE probe form does not satisfy the lane-probe assertion", () => {
    // The runner prints `lane-probe: UNREADABLE …` when the probe lane returned
    // no marker. That IS a printed lane-probe line, so a lazier grep (`^lane-probe:`)
    // would accept it and the missing measurement would pass CI while the
    // in-process MEASURE_FAIL carried the whole burden. The `(absent|AVAILABLE)`
    // alternation is what refuses it, and this arm is what keeps that alternation.
    const unreadable = GREEN_LOG.replace(
      /^lane-probe: .*$/m,
      "lane-probe: UNREADABLE — the probe lane printed no LANE-PROBE marker, so pg_cron availability was NOT measured and the lane-blocked class is unverified",
    );
    expect(unreadable, "the substitution must actually change the log").not.toBe(GREEN_LOG);
    expect(unreadable, "the substituted line is still a lane-probe line").toMatch(/^lane-probe: /m);
    const r = runCountRecheck(unreadable);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'lane-probe:");
  });

  // ── The ZERO boundary, both directions ───────────────────────────────────
  // GREEN_LOG always NAMES files, so until 2026-09-02 the empty excluded set —
  // `unreachable: 0 file(s) … — `, which is the SUCCESSOR PHASE'S STATED END
  // STATE — was untested on both sides. Under `set -euo pipefail` the name
  // count's `grep -o` matched nothing, exited 1, pipefail propagated, and the
  // step aborted with NO `::error::` line at all while the numeric guard beneath
  // it was dead code. The `|| true` on that pipeline is the fix; these two arms
  // are what make it, and the guard it revives, load-bearing.
  const ZERO_EXCLUDED =
    "unreachable: 0 file(s) raise outside the runner's identity idiom —  (TODOS [REDUNDER-NONIDIOM])";

  it("GREEN: an EMPTY excluded set passes — the successor phase's end state is not an opaque abort", () => {
    const none = GREEN_LOG.replace(/^unreachable: .*$/m, ZERO_EXCLUDED);
    // Without this the arm goes vacuous the moment the runner's wording moves:
    // a regex that stops matching leaves GREEN_LOG untouched and the assertion
    // below would then be re-asserting the ALREADY-COVERED non-empty case.
    expect(none, "the substitution must actually change the log").not.toBe(GREEN_LOG);
    expect(none, "the substituted line must name NO file").not.toMatch(/^unreachable: .*\.sql/m);
    const r = runCountRecheck(none);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("the runner's two tallies agree");
  });

  it("RED: zero NAMES under a NON-ZERO claim still fails — `|| true` must not have made the mismatch a pass-everything", () => {
    // The paired direction. The fix suppresses grep's exit status, so the only
    // thing left standing between a nameless exclusion claim and a green board
    // is the `-ne` comparison the suppression revived. If someone ever swallows
    // the comparison too, this arm — not CI — is what says so.
    const nameless = GREEN_LOG.replace(
      /^unreachable: .*$/m,
      ZERO_EXCLUDED.replace("unreachable: 0 ", "unreachable: 2 "),
    );
    expect(nameless, "the substitution must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(nameless);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("CLAIMS 2 excluded file(s) but NAMES 0");
    expect(r.out).not.toContain("two tallies agree");
  });

  // ── 164.4-01, threat T-164.4-05: a file that judged NOTHING still counts as
  // coverage. `coverage: files N/71` cannot tell a red-baseline file from one
  // whose every arm bit. The per-file rows can, and these three arms prove the
  // CI step fails when the rows vanish, when they disagree with the coverage
  // numerator, and when their `biting` column does not add up to the aggregate.
  it("RED: NO per-file rows is a MEASURE_FAIL — a breakdown that stopped printing is not a clean one", () => {
    const without = GREEN_LOG.replace(/^ {2}file .*\n/gm, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(without);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO '  file <name>: sections");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: more per-file rows than the coverage numerator claims fails, naming both counts", () => {
    const extra = GREEN_LOG.replace(
      /^ {2}file test_strategy_shares_rls\.sql: .*$/m,
      (line) =>
        `${line}\n  file test_a_forty_seventh_annotated_gate.sql: sections 15 / judged 0 / annotated 0 / waived 0 / biting 0`,
    );
    expect(extra).not.toBe(GREEN_LOG);
    const r = runCountRecheck(extra);
    expect(r.status, r.out).toBe(1);
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 49/48 ->
    // 50/49 — GREEN_LOG now carries 49 real per-file rows (one more, the new
    // gate file), so the injected 50th row is caught against a numerator of 49.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 50/49 -> 51/50,
    // one more real per-file row (test_cron_runs_rls.sql).
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 51/50 -> 52/51,
    // one more real per-file row (test_mark_rpc_bridge_advisory_lock.sql).
    // MEASURED: this arm's own run printed `printed 52 per-file row(s) but
    // reported 51 annotated file(s)`.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 51/50 ->
    // 52/51, one more real per-file row (test_api_keys_account_identity.sql).
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 52/51 -> 53/52,
    // BOTH new per-file rows.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 53/52 -> 54/53,
    // one more real per-file row (test_claim_compute_jobs_failed_retry_pending_pair.sql).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 54/53 -> 55/54,
    // one more real per-file row (test_refresh_fanout_zero_snapshot_bootstrap.sql).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 55/54 -> 56/55, one more real per-file row (test_compute_job_fence_errcode.sql).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 56/55 -> 57/56, one more real per-file row (test_enqueue_race_loss_40001.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 57/56 -> 59/58, two more real per-file rows (the two bridge gates); offset +1 kept.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 61/60 -> 62/61, one more real per-file row (test_truncate_revoke_anon_authenticated.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 62/61 -> 63/62, one more real per-file row (test_btcusdview_native_balance.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 63/62 -> 65/64, two more real per-file rows (the two new gates); offset +1 kept.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the extra per-file row now makes 68 printed rows against 67 annotated files.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 69/68 -> 70/69, one more real per-file row (test_get_published_trade_venues.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 67/66 -> 68/67, one more real per-file row (test_ops_staleness_check.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 70/69 -> 71/70, one more real per-file row; offset +1 kept.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 71/70 -> 72/71, the owed-key gate's per-file row; offset +1 kept.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 72/71 -> 73/72, one more real per-file row (test_strategies_anon_grants.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 73/72 -> 76/75, three more real per-file rows (the FANINGRAPH gates); offset +1 kept.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 73/72 -> 74/73, one more real per-file row (test_okx_archive_rebuild.sql); offset +1 kept.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 74/73 -> 79/78, one more real per-file row (test_commit_scenario_batch_fingerprint_sameday_empty.sql) beside the aggregate's +1; offset +1 kept.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 79/78 -> 80/79, one more real per-file row (test_replace_allocator_equity_snapshots_window.sql) beside the aggregate's +1; offset +1 kept.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 80 -> 81, 79 -> 80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 81 -> 82, 80 -> 81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 82/81 -> 83/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 83/82 -> 84/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 80/79 -> 81/80, one more real per-file row (test_compute_job_metadata_merge.sql); offset +1 kept; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 81/80 -> 82/81, one more real per-file row (test_contact_requests_insert_intro_authz.sql) beside the aggregate's +1; offset +1 kept; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS, plan 06): every derived literal in this block and in the severed, extra, garbled, waived, zero and spliced cases below moves with the aggregate: 830 -> 845 arms, 81 -> 82 files, one more per-file row (83 printed vs 82 annotated, rows sum to 844 against 845), `biting arms 845 >= 845`. Each is the GREEN_LOG pin above, restated; none is an independent measurement.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    expect(r.out).toContain("printed 120 per-file row(s) but reported 119 annotated file(s)");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: a per-file biting column that does not SUM to the aggregate fails, naming both sums", () => {
    const short = GREEN_LOG.replace(/^( {2}file .*)biting 45$/m, "$1biting 44");
    expect(short, "the mutation must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(short);
    expect(r.status, r.out).toBe(1);
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 422/423 ->
    // 424/425.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix):
    // 424/425 -> 425/426. BOTH halves move, and the GAP OF ONE is the point —
    // the `biting 45 -> 44` mutation above removes exactly one biting arm, so
    // the row sum must stay exactly one BELOW the aggregate. Moving only one of
    // these two numbers would either close the gap (the arm stops failing) or
    // widen it to two (it fails for the wrong reason).
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 425/426 ->
    // 427/428, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 427/428 ->
    // 444/445, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): 444/445 ->
    // 448/449, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 448/449 ->
    // 452/453, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 448/449 ->
    // 473/474, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B pre-merge review fixes): 473/474 ->
    // 482/483, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 482/483 ->
    // 483/484, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 483/484 ->
    // 484/485, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 484/485 ->
    // 485/486, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 485/486 ->
    // 486/487, both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 490/491,
    // both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 490/491 -> 505/506,
    // both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 505/506 ->
    // 506/507, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 506/507 ->
    // 508/509, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 512/513 ->
    // 544/545, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 544/545 -> 552/553, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 552/553 -> 554/555, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 554/555 -> 555/556, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 555/556 -> 573/574, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 598/599 -> 604/605, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main): 604/605 -> 609/610, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 609/610 -> 614/615, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 614/615 -> 629/630, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the dropped row now makes the rows sum 642 against the aggregate 643.
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01): 637/638 -> 655/656, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, D-18): 655/656 -> 660/661, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): 660/661 -> 667/668, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 672/673 -> 682/683, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-13 (Phase 164.6.8 OUTAGEALERT, plan 05): 637/638 -> 651/652, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, release merge with origin/main, plan 08): 682/683 -> 696/697, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): 672/673 -> 683/684, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): 683/684 -> 688/689, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): 688/689 -> 691/692, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 696/697 -> 715/716, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 715/716 -> 722/723, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 722/723 -> 739/740, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: the corpus-derived pins (`totalAnchored`, `armsSeen`, the ARMS_FLOOR ratchet) read `expected 743 to be 740` before they were edited; the synthetic-log values here move with them. Both halves together, so the gap stays exactly one.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 722/723 -> 737/738, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 770/771 -> 775/776, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): 775/776 -> 776/777, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 776/777 -> 787/788, both halves together, so the gap stays exactly one (offset -1 kept).
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 787/788 -> 791/792, both halves together (offset -1 kept).
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 791 -> 802, 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 802 -> 810, 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 815 -> 828; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 828 -> 847; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-02 (Phase 176 LEGACYRETIRE, plan 13, D-02): 858/859 -> 790/791, both halves together (offset -1 kept); copied from ONE full lane run (`coverage: files 79/106`, `arms: 791/791/0`, `biting: 791`), the four retired gate files (68 arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 790/791 -> 800/801, both halves together (offset -1 kept); copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 800/801 -> 802/803, both halves together; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 814/815 -> 829/830, both halves together (offset -1 kept); copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): 844 -> 845, moving with the aggregate 845 -> 846 (offset -1 kept); the new DPC-SKIP arm moved the corpus by one.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-11-24 (Phase 227 JOBLEDGER, plan 10): 909 -> 978, the aggregate's 979 minus the one arm this case removes.
    // ⭐ CURRENCY 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): 1125 -> 1131, the aggregate's 1132 minus the one arm this case removes (offset -1 kept). MEASURED off the failing assertion (`rows sum to 1131 ... reports 1132`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 243 DBBACKSTOP, plan 10 fix round 1, WR-02 + RLS-M1): 1131 -> 1133, the aggregate's 1134 minus the one arm this case removes (offset -1 kept). MEASURED off the failing assertion (`rows sum to 1133 ... reports 1134`), never summed.
    // ⭐ CURRENCY 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): 1133 -> 1142, the aggregate's 1143 minus the one arm this case removes (offset -1 kept).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1127 -> 1139, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    // ⭐ CURRENCY 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01): the per-file rows sum to one arm under the aggregate, 1166 -> 1169 with it.
    // ⭐ CURRENCY 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): 1213 -> 1214, the aggregate's 1215 minus the one arm this case removes (offset -1 kept).
    expect(r.out).toContain("rows sum to 1571 biting arm(s) but the aggregate");
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815 -> 830; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    expect(r.out).toContain("reports 1572");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: the lane-invocations line ABSENT is a MEASURE_FAIL — the runner stopped reporting, or --parse-only was swapped in", () => {
    const without = GREEN_LOG.replace(/^lane-invocations: .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(without);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'lane-invocations: N' line");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: the parse-only shape — 361 executed claimed, 0 lanes counted — fails naming all three numbers", () => {
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425
    // in every regex/assertion in this block.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
    // 426 in the NEEDLE and in `executed`/`biting`. The severed value stays 0 —
    // it is the parse-only shape being simulated, not a count.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428 in
    // the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445 in the
    // NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486 in the
    // NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487 in the
    // NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491 in the NEEDLE; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506 in the NEEDLE and
    // in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507 in the NEEDLE and
    // in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509 in the
    // NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 545 in the NEEDLE and in
    // `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 553 in the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 555 in the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 556 in the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 574 in the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the lane-invocations severing replaces the 643 tally.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 777/778 -> 788/789 in the synthetic splices below (each is the measured aggregate or one past it).
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 788/789 -> 792/793 in the same splices.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const severed = GREEN_LOG.replace(/^lane-invocations: 1572 /m, "lane-invocations: 0 ");
    expect(severed).not.toBe(GREEN_LOG);
    const r = runCountRecheck(severed);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("GATE failing, not the corpus");
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453 in the
    // NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 615 in the NEEDLE and in `executed`/`biting`; the severed value stays 0.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the severed-tally message now reads executed=643 lane-invocations=0 biting=643.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): 1140 -> 1145, derived from ARMS_FLOOR (+5 arms in the NEW test_apply_test_ledger_class.sql).
    expect(r.out).toContain("executed=1572 lane-invocations=0 biting=1572");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: a single unaccounted lane also fails — the relation is exact", () => {
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): the
    // NEEDLE moves 425 -> 426 and the DELIBERATE MISMATCH moves 426 -> 427.
    // ⛔ Both halves, or neither. Moving only the needle would substitute
    // `lane-invocations: 426` for `426` — a NO-OP that yields the GREEN log
    // unchanged, and this arm would then assert an exit 1 that never comes. It
    // has no `.not.toBe(GREEN_LOG)` calibration; that `expect(status).toBe(1)`
    // IS the calibration, per the 2026-09-20 note above.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): NEEDLE 426 ->
    // 428 and DELIBERATE MISMATCH 427 -> 429, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): NEEDLE 428 -> 445
    // and DELIBERATE MISMATCH 429 -> 446, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): NEEDLE 445 -> 449
    // and DELIBERATE MISMATCH 446 -> 450, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): NEEDLE 449 -> 453
    // and DELIBERATE MISMATCH 450 -> 454, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): NEEDLE 483 -> 484
    // and DELIBERATE MISMATCH 484 -> 485, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): NEEDLE 484 -> 485
    // and DELIBERATE MISMATCH 485 -> 486, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): NEEDLE 485 -> 486
    // and DELIBERATE MISMATCH 486 -> 487, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): NEEDLE 486 -> 487
    // and DELIBERATE MISMATCH 487 -> 488, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): NEEDLE 491 and
    // DELIBERATE MISMATCH 492, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): NEEDLE 491 -> 506 and
    // DELIBERATE MISMATCH 492 -> 507, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): NEEDLE 506 -> 507 and
    // DELIBERATE MISMATCH 507 -> 508, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): NEEDLE 507 -> 509 and
    // DELIBERATE MISMATCH 508 -> 510, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): NEEDLE 545 and DELIBERATE
    // MISMATCH 546, both halves, gap of one kept.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): NEEDLE 553 and DELIBERATE MISMATCH 554, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): NEEDLE 555 and DELIBERATE MISMATCH 556, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): NEEDLE 556 and DELIBERATE MISMATCH 557, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): NEEDLE 574 and DELIBERATE MISMATCH 575, both halves, gap of one kept (offset +1).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the extra lane-invocation is 644 against 643 executed.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803, 793 -> 804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811, 804 -> 812; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816/817 -> 829/830; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829/830 -> 848/849; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791/792 -> 801/802; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801/802 -> 803/804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128,1129 -> 1140,1141, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const extra = GREEN_LOG.replace(/^lane-invocations: 1572 /m, "lane-invocations: 1573 ");
    const r = runCountRecheck(extra);
    expect(r.status, r.out).toBe(1);
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803, 793 -> 804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811, 804 -> 812; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816/817 -> 829/830; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829/830 -> 848/849; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791/792 -> 801/802; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801/802 -> 803/804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128,1129 -> 1140,1141, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): 1140,1141 -> 1145,1146, derived from ARMS_FLOOR (+5 arms in the NEW test_apply_test_ledger_class.sql).
    expect(r.out).toContain("executed=1572 lane-invocations=1573 biting=1572");
  });

  it("RED: a NON-NUMERIC lane-invocations count is a MEASURE_FAIL, never parsed as a number", () => {
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 -> 426.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 545.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 553.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 555.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 556.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 574.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the garbled lane-invocations replace the 643 tally.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const garbled = GREEN_LOG.replace(/^lane-invocations: 1572 /m, "lane-invocations: abc ");
    expect(garbled).not.toBe(GREEN_LOG);
    const r = runCountRecheck(garbled);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("MEASURE_FAIL");
    expect(r.out).toContain("NO 'lane-invocations: N' line");
    expect(r.out).not.toContain("two tallies agree");
  });

  it("RED: a waived count above WAIVED_CEILING fails naming both numbers — the W field is read, not ignored", () => {
    // The GREEN log carries `arms: 392/392/0`; one waiver against a ceiling read
    // out of run.mjs (0 today) must fail. The executed and biting counts are
    // untouched, so nothing else in the step can be what fired.
    // ⚠️ CURRENCY 2026-09-11 (phase 164.8.6, plan 05): the arm counts in EVERY
    // regex in this block moved 384 -> 392 with the fixture. ⛔ THE HAZARD IS
    // NOT THE NUMBER, IT IS THE SUBSTITUTION: a `.replace()` whose pattern no
    // longer matches returns the GREEN log unchanged, and the RED arm then
    // passes on a log it never mutated. The `.not.toBe(GREEN_LOG)` assertions
    // beside each one exist for exactly that, and they are what caught this.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
    // 426 in BOTH the needle and the replacement. Only the W field differs
    // between them — executed and biting are untouched on purpose, so nothing
    // but the waiver count can be what fires.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 449 -> 474 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491 in
    // BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506 in BOTH the
    // needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507 in BOTH the
    // needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509 in BOTH the
    // needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 545 in BOTH the needle
    // and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 553 in BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 555 in BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 556 in BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 574 in BOTH the needle and the replacement; only the W field differs.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the waived-arm replacement now rewrites arms 643/643/0.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803, 792/792 -> 803/803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811, 803/803 -> 811/811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, review round 1 fix): 864 -> 867 (offset literals 863/865 -> 866/868 move with it), the +3 twinned arms NA5, NA6 and SK4 in test_ledger_refresh_fanout.sql (44 -> 47 twin sections). MEASURED: `--parse-only` read `arms: 0/867/0` and the exit-0 SUBSET run over that gate read `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `file test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const waived = GREEN_LOG.replace(/^arms: 1572\/1572\/0 /m, `arms: 1572/1572/${WAIVED_CEILING + 1} `);
    expect(waived).not.toBe(GREEN_LOG);
    const r = runCountRecheck(waived);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(`WAIVED_CEILING exceeded: ${WAIVED_CEILING + 1} waived arm(s) > ceiling ${WAIVED_CEILING}`);
    expect(r.out).not.toContain("two tallies agree");
    // And the ceiling itself is printed beside the floors it was read with.
    expect(r.out).toContain(`WAIVED_CEILING=${WAIVED_CEILING}`);
  });

  it("the siblings still bite in the same extracted block — executed-is-zero and biting-above-executed", () => {
    // Calibration for the extract-and-run harness itself: if the extraction
    // returned an empty or truncated block, these established arms would not
    // fire either, and the GREEN arm above would be passing on nothing.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425
    // in both regexes/assertions below.
    // ⭐ CURRENCY 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
    // 426 throughout, moved INDIVIDUALLY. The executed-is-zero arm keeps its
    // literal 0 (that is the defect, not a count) and moves only the annotated
    // field; the biting-above-executed arm moves its NEEDLE 425 -> 426 and its
    // DELIBERATE MISMATCH 426 -> 427, because a mismatch that becomes an
    // agreement is a no-op substitution and stops exercising anything.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 426 -> 428 and MISMATCH 427 -> 429.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 428 -> 445 and MISMATCH 429 -> 446.
    // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 2): 445 -> 449,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 445 -> 449 and MISMATCH 446 -> 450.
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0 and moves only the
    // annotated field; the biting-above-executed arm's NEEDLE 449 -> 453 and
    // MISMATCH 450 -> 454 (offset +1 kept).
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 449 -> 474,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 449 -> 474 and MISMATCH 450 -> 475.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 483 -> 484 and MISMATCH 484 -> 485.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 484 -> 485 and MISMATCH 485 -> 486.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 485 -> 486 and MISMATCH 486 -> 487.
    // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487,
    // moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the
    // biting-above-executed arm's NEEDLE 486 -> 487 and MISMATCH 487 -> 488.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491, moved
    // INDIVIDUALLY: executed-is-zero keeps its literal 0; the biting-above-executed
    // arm's NEEDLE 491 and MISMATCH 492.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506, moved
    // INDIVIDUALLY: executed-is-zero keeps its literal 0 and moves only the annotated
    // field; the biting-above-executed arm's NEEDLE 491 -> 506 and MISMATCH 492 -> 507
    // (offset +1 kept).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507, moved
    // INDIVIDUALLY: executed-is-zero keeps its literal 0 and moves only the annotated
    // field; the biting-above-executed arm's NEEDLE 506 -> 507 and MISMATCH 507 -> 508
    // (offset +1 kept).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509, moved
    // INDIVIDUALLY: executed-is-zero keeps its literal 0 and moves only the annotated
    // field; the biting-above-executed arm's NEEDLE 507 -> 509 and MISMATCH 508 -> 510
    // (offset +1 kept).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 545, moved INDIVIDUALLY:
    // executed-is-zero keeps its literal 0; the biting-above-executed arm's NEEDLE 545 and
    // MISMATCH 546.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 553, moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the biting-above-executed arm's NEEDLE 553 and MISMATCH 554 (offset +1 kept).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 555, moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the biting-above-executed arm's NEEDLE 555 and MISMATCH 556 (offset +1 kept).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 556, moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the biting-above-executed arm's NEEDLE 556 and MISMATCH 557 (offset +1 kept).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 574, moved INDIVIDUALLY: executed-is-zero keeps its literal 0; the biting-above-executed arm's NEEDLE 574 and MISMATCH 575 (offset +1 kept).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the zero-executed replacement now rewrites arms 0/643/0.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803, 0/792/0 -> 0/803/0; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811, 0/803/0 -> 0/811/0; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const zero = GREEN_LOG.replace(/^arms: 1572\/1572\/0 /m, "arms: 0/1572/0 ");
    const z = runCountRecheck(zero);
    expect(z.status, z.out).toBe(1);
    expect(z.out).toContain("ZERO arms executed");
    // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 615 -> 630, moved INDIVIDUALLY with the 616 -> 631 splice (offset +1 kept).
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803, 793 -> 804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811, 804 -> 812; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 816/817 -> 829/830; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 829/830 -> 848/849; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791/792 -> 801/802; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801/802 -> 803/804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128,1129 -> 1140,1141, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    const spliced = GREEN_LOG.replace(/^biting: 1572 /m, "biting: 1573 ");
    const s = runCountRecheck(spliced);
    expect(s.status, s.out).toBe(1);
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 793 -> 804, 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 804 -> 812, 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 817/816 -> 830/829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 830/829 -> 849/848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791/792 -> 801/802; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801/802 -> 803/804; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
    // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
    // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128,1129 -> 1140,1141, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
    expect(s.out).toContain("biting (1573) exceeds executed (1572)");
  });

  // ── 164.4.2-09, DECISION D: the step judges WHAT THE RUN COVERED ─────────
  // A pull request may mutate only the gate files it changed; a push mutates
  // the whole corpus. The step reads a log it did not produce, so the scope
  // line is what tells it which numbers are comparable. These arms drive every
  // new branch against the REAL extracted step body, because a fence nobody
  // watched fail is a fence nobody has — and a real SUBSET run in CI needs a
  // lucky pull request that changes gate files and nothing else.
  //
  // The SUBSET log is the runner's own SUBSET output shape (plan 07's tracer
  // log and run.mjs's print sites), over two rows copied from GREEN_LOG, so
  // its tallies are real numbers: 6 + 2 = 8 arms. Coverage, unreachable,
  // lane-blocked and lane-probe stay the FULL scan's, exactly as a SUBSET run
  // prints them.
  const SUBSET_LOG = [
    "mutation-runner: scope supabase/tests",
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 2/51 -> 2/52.
    // Both sides moved this 50 -> 51 for their own new file; the union carries both, so 52,
    // agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 2/52 -> 2/53, agreeing
    // with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 2/53 -> 2/54, agreeing
    // with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 2/54 -> 2/55, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 2/55 -> 2/56, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 2/56 -> 2/58, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 2/61 -> 2/62, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the SUBSET fixture's denominator 66 -> 67.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 2/68 -> 2/69, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 2/71 -> 2/72, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 2/72 -> 2/75, agreeing with the coverage line below (the recheck MEASURE_FAILs on a disagreement).
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 2/72 -> 2/73, agreeing with the coverage line below.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 2/77 -> 2/78, agreeing with the coverage line below.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 2/78 -> 2/79, agreeing with the coverage line below.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 2/79 -> 2/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 2/80 -> 2/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): SUBSET 2/81 -> 2/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): SUBSET 2/82 -> 2/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): SUBSET 2/79 -> 2/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): SUBSET 2/80 -> 2/81; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    "scope: SUBSET 2/119 annotated files: test_allocator_equity_derived_rls.sql test_commit_scenario_batch_fingerprint_unpriced.sql",
    // ⭐ ADDED 2026-10-03 (Phase 164.9.6 D-12), directly after `scope:` as the runner prints it.
    "scope-reason: 2 of 5 changed file(s) are gate files",
    // ⭐ ADDED 2026-10-03 (Phase 164.9.6.1 D-01, SS-5), directly after `scope-reason:` as the
    // runner prints it; "at most 2" because a SUBSET of 2 files caps the pool at 2.
    "lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 2 for this run's 2 target file(s); lanes within a file run in order)",
    "",
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52/79 -> 53/80, agreeing with
    // GREEN_LOG's coverage line and the SUBSET scope denominator above.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53/80 -> 54/81, agreeing
    // with GREEN_LOG's coverage line and the SUBSET scope denominator above.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54/81 -> 55/82, agreeing with GREEN_LOG's coverage line and the SUBSET scope denominator above.
 // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55/82 -> 56/83, agreeing with GREEN_LOG's coverage line and the SUBSET scope denominator above.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56/83 -> 58/85, agreeing with GREEN_LOG's coverage line and the SUBSET scope denominator above.
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60/87 -> 61/88, the arrival of test_truncate_revoke_anon_authenticated.sql; agreeing with the scope line (the SUBSET log carries the same coverage line).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61/88 -> 62/89, the arrival of test_btcusdview_native_balance.sql, copied from one full lane run on this branch.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the SUBSET fixture's coverage line 66/93 -> 67/94.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68/95 -> 69/96, the arrival of test_get_published_trade_venues.sql, copied from one full lane run on this branch.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71/98 -> 72/99, copied from the same full lane run (`coverage: files 72/99`), the arrival of test_strategies_anon_grants.sql.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 72/99 -> 75/102, copied from the same full lane run (`coverage: files 75/102`), the arrival of the three FANINGRAPH gate files.
    // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72/99 -> 73/100, copied from the same full lane run, the arrival of test_okx_archive_rebuild.sql.
    // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77/104 -> 78/105, copied from the same full lane run, the arrival of the sameday_empty gate file.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78/105 -> 79/106, copied from the same full lane run (`coverage: files 79/106`), the arrival of test_replace_allocator_equity_snapshots_window.sql.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/106 -> 80/107; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/107 -> 81/108; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): coverage 81/108 -> 82/109; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): coverage 82/109 -> 83/110; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79/106 -> 80/107; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): coverage 80/107 -> 81/108; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    "coverage: files 119/146",
    "unreachable: 2 file(s) raise outside the runner's identity idiom — a.sql b.sql (TODOS [REDUNDER-NONIDIOM])",
    "lane-blocked: 2 file(s) probe pg_extension for pg_cron and are NOT yet annotated — d.sql e.sql (the lane hosts pg_cron since Phase 164.4.1, so a non-empty class here is STALE — see the lane-probe line)",
    "lane-probe: pg_cron absent — lane-blocked class is current",
    "arms: 8/8/0   (executed/annotated/waived)",
    "biting: 8   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)",
    "lane-invocations: 8   (arm lanes actually spawned — tallied inside runLane, independent of the 8 the verdict loop counted; plus 2 baseline / 2 restore leg(s))",
    "  file test_allocator_equity_derived_rls.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6",
    "  file test_commit_scenario_batch_fingerprint_unpriced.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2",
    "per-arm lane time: mean 2.0s over 8 arm run(s)",
    "",
    // ⭐ 2026-10-03 (Phase 164.9.6 D-04): the tail follows run.mjs — a push to main
    // may itself be a SUBSET now, so the floor's home is the nightly and every FULL run.
    "ARMS_FLOOR: NOT compared — this SUBSET run covered 2 of 49 annotated files; ARMS_FLOOR is compared by the nightly full-corpus run and by every FULL run.",
    // Review 164.4.2 WR-03: the static upper bound the runner compares on every
    // SUBSET run — the full corpus's annotated-minus-waived total, at the floor.
    // ⭐ Built from the imported ARMS_FLOOR (round-2 review IN-01), because the
    // count-recheck step re-reads the floor from run.mjs: a literal here would be
    // one more pin a floor raise must move, failing with a message that blames
    // the corpus instead of this fixture.
    `ARMS_FLOOR (static upper bound): ${ARMS_FLOOR} annotated-unwaived >= floor ${ARMS_FLOOR}`,
    "",
    "✅ No defects in the SUBSET: every annotated arm of these 2 of 49 annotated files bit its own arm first. NOT full-corpus coverage.",
    "",
  ].join("\n");
  // Review 164.4.2 WR-07: the step now compares the SUBSET's printed names with
  // the list changed-paths derived, so a pull_request run carries that list —
  // exactly the two files SUBSET_LOG names.
  const SUBSET_FILES =
    "supabase/tests/test_allocator_equity_derived_rls.sql supabase/tests/test_commit_scenario_batch_fingerprint_unpriced.sql";
  // ⭐ Phase 164.9.6 D-04 (2026-10-03): a SUBSET is now legal on a pull_request
  // AND on a push to refs/heads/main, so the step reads GITHUB_REF too. Pitfall
  // 7: every env below carries BOTH the event and the ref explicitly. vitest in
  // CI inherits the real ones (`push` + `refs/heads/main` on main, a merge ref on
  // a PR), so an inherited value would let one arm pass on a PR and fail on main.
  // `PUSH` became `PUSH_MAIN` (now SUBSET-legal) and `PUSH_OTHER` (still refused).
  const PR = { GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge", SQL_GATE_FILES: SUBSET_FILES };
  const PUSH_MAIN = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", SQL_GATE_FILES: SUBSET_FILES };
  const PUSH_OTHER = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/feature-x", SQL_GATE_FILES: SUBSET_FILES };
  const DISPATCH = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main", SQL_GATE_FILES: SUBSET_FILES };
  const SCHEDULE = { GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main", SQL_GATE_FILES: SUBSET_FILES };
  const UNSET = { GITHUB_EVENT_NAME: "", GITHUB_REF: "", SQL_GATE_FILES: SUBSET_FILES };
  const ALL_EVENTS = [PR, PUSH_MAIN, PUSH_OTHER, DISPATCH, SCHEDULE, UNSET];

  it("GREEN: a FULL log passes on every event and ref — every existing arm, ARMS_FLOOR included (D-07)", () => {
    for (const env of ALL_EVENTS) {
      const r = runCountRecheck(GREEN_LOG, env);
      expect(r.status, `${env.GITHUB_EVENT_NAME} ${env.GITHUB_REF}\n${r.out}`).toBe(0);
      // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52/52 -> 53/53.
      // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53/53 -> 54/54.
      // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54/54 -> 55/55.
      // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55/55 -> 56/56.
      // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56/56 -> 58/58.
      // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 60/60 -> 61/61.
      // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61/61 -> 62/62.
      // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the FULL-scope assertion on the green log now reads 67/67.
      // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68/68 -> 69/69.
      // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71/71 -> 72/72, copied from the one full lane run of the committed merge (`scope: FULL 72/72 annotated files`; the anon grants gate joined the annotated set).
      // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72/72 -> 73/73, copied from the one full lane run (`scope: FULL 73/73 annotated files`; test_okx_archive_rebuild.sql arrived).
      // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77/77 -> 78/78, copied from the one full lane run.
      // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
      // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/80 -> 81/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
      // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): scope 81/81 -> 82/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
      // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): scope 82/82 -> 83/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
      // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
      // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
      // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
      expect(r.out).toContain("scope: FULL 119/119 annotated files");
      expect(r.out).toContain("both floors and the waiver ceiling hold");
      // ⭐ CURRENCY 2026-09-24 (Phase 164.6 GATE-HYGIENE, plan 04): 426 -> 428.
      // The right-hand side is ARMS_FLOOR as the step re-reads it from run.mjs.
      // ⭐ CURRENCY 2026-09-24 (Phase 164.6 review fix round 1): 428 -> 445.
      // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453.
      // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 449 -> 474.
      // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B pre-merge review fixes): 474 -> 483.
      // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 2): 483 -> 484.
      // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 3): 484 -> 485.
      // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round 4): 485 -> 486.
      // ⭐ CURRENCY 2026-09-26 (Phase 167.1.2 PR B review round-4 fixes): 486 -> 487.
      // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 491.
      // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506.
      // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01): 506 -> 507.
      // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01 / D-11): 507 -> 509.
      // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 513 -> 545.
      // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 545 -> 553.
      // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 553 -> 555.
      // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01): 555 -> 556, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 556 -> 574, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): 599 -> 605, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main): 605 -> 610, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 610 -> 615, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-09 (Phase 167.1.2.2.2 TRADESYNC, plan 03): 615 -> 630, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the floor-hold message now reads `biting arms 643 >= 643`.
      // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 673 -> 683, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 716 -> 723, the floor and the measured biting count together.
    // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): 723 -> 740, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): 740 -> 743, +3 biting arms (FL4 and FL5 in test_fan_in_lock_order_race.sql, OD7 in test_bridge_outcomes_decision_delete_cascade.sql). MEASURED: the corpus-derived pins (`totalAnchored`, `armsSeen`, the ARMS_FLOOR ratchet) read `expected 743 to be 740` before they were edited; the synthetic-log values here move with them.
      // ⭐ CURRENCY MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases moved this pin from the same base; the value below is MEASURED on the merged tree (one full mutation runner run: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0), never summed.
      // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 723 -> 738, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 777 -> 788, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): 788 -> 792, the floor and the measured biting count together.
      // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 792 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
      // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 803 -> 811; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
      // ⭐ CURRENCY 2026-10-27 (MERGE, Phase 171 READCEILING with origin/main 04f5568a9, Phase 174 MARKPAUSE): copied from ONE full lane run on the merged tree (`coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`, `per-arm lane time: mean 2.4s`).
      // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): biting arms 816 -> 829; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
      // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): biting arms 829 -> 848; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
      // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 791 -> 801; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
      // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, fix round 1): 801 -> 803; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`), the metadata-merge gate gaining arms 12 and 13 (12 annotated arms now).
      // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 815 -> 830; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
      // ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
      // ⭐ CURRENCY 2026-11-14 (Phase 214 FRESHTRUTH, plan 07): 848 -> 864 (offset literals 847/849 -> 863/865 move with it); copied from `--parse-only` (`coverage: files 82/109`, `arms: 0/864/0`) and the exit-0 SUBSET run of the four touched gate files (`arms: 109/109/0`, `biting: 109`, `lane-invocations: 109`); the FULL local run was not run on this host (about 8.7 GB free, about 15 GB needed).
      // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
      // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
      // ⭐ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): 1128 -> 1140, derived from ARMS_FLOOR (+12 arms in two gate files; MEASURED `--parse-only` `arms: 0/1140/0`).
      expect(r.out).toContain("biting arms 1572 >= 1572");
    }
  });

  it("GREEN: a SUBSET log on a pull_request AND on a push to main passes and SAYS ARMS_FLOOR was not compared, and where it is", () => {
    for (const env of [PR, PUSH_MAIN]) {
      const r = runCountRecheck(SUBSET_LOG, env);
      expect(r.status, `${env.GITHUB_EVENT_NAME} ${env.GITHUB_REF}\n${r.out}`).toBe(0);
      expect(r.out).toContain(`ARMS_FLOOR (${ARMS_FLOOR}) was NOT compared`);
      // ⭐ 2026-10-03 (Phase 164.9.6 D-04): the push to main may itself be a
      // SUBSET now, so the floor's home is the nightly run and every FULL run.
      expect(r.out).toContain("compared by the nightly full-corpus run and by every FULL run");
      expect(r.out).toContain(`SUBSET run on a '${env.GITHUB_EVENT_NAME}' event (${env.GITHUB_REF})`);
      expect(r.out).toContain("This is NOT full-corpus coverage.");
      // ⛔ It must never print the sentence claiming both floors held.
      expect(r.out).not.toContain("both floors");
      expect(r.out).not.toContain("MEASURE_FAIL");
    }
  });

  it("RED: NO scope line is a MEASURE_FAIL — an absent line is never read as a FULL run", () => {
    const without = GREEN_LOG.replace(/^scope: .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(GREEN_LOG);
    for (const env of [PUSH_MAIN, PR]) {
      const r = runCountRecheck(without, env);
      expect(r.status, r.out).toBe(1);
      expect(r.out).toContain("MEASURE_FAIL: the run printed NO 'scope:' line");
      expect(r.out).not.toContain("two tallies agree");
    }
  });

  it("RED: a SUBSET log on any event but a pull_request or a push to main fails, naming the scope, the event AND the ref (D-04)", () => {
    const refused: Array<[Record<string, string>, string]> = [
      [PUSH_OTHER, "on a 'push' event (ref 'refs/heads/feature-x')"],
      [DISPATCH, "on a 'workflow_dispatch' event (ref 'refs/heads/main')"],
      [SCHEDULE, "on a 'schedule' event (ref 'refs/heads/main')"],
      // An unset event is neither of the two legal ones either.
      [UNSET, "on a 'unset' event (ref 'unset')"],
    ];
    for (const [env, needle] of refused) {
      const r = runCountRecheck(SUBSET_LOG, env);
      expect(r.status, `${env.GITHUB_EVENT_NAME} ${env.GITHUB_REF}\n${r.out}`).toBe(1);
      expect(r.out).toContain("MEASURE_FAIL: the run narrowed to a SUBSET");
      expect(r.out).toContain(needle);
      expect(r.out).not.toContain("This is NOT full-corpus coverage.");
    }
  });

  it("RED: a SUBSET count that disagrees with the names it prints fails, quoting both", () => {
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): the NEEDLE follows
    // SUBSET_LOG's scope line 2/52 -> 2/53; the lie stays one file more (3/53).
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): the NEEDLE follows SUBSET_LOG's scope line 2/54 -> 2/55; the lie stays one file more (3/55).
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): the NEEDLE follows SUBSET_LOG's scope line 2/55 -> 2/56; the lie stays one file more (3/56).
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): the NEEDLE follows SUBSET_LOG's scope line 2/56 -> 2/58; the lie stays one file more (3/58).
    // ⭐ CURRENCY 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): the NEEDLE follows SUBSET_LOG's scope line 2/60 -> 2/61; the lie stays one file more (3/61).
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): the NEEDLE follows SUBSET_LOG's scope line 2/61 -> 2/62; the lie stays one file more (3/62).
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the lying-subset replacement now rewrites 2/67 to 3/67.
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): the NEEDLE follows SUBSET_LOG's scope line 2/68 -> 2/69; the lie stays one file more (3/69).
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): the NEEDLE follows SUBSET_LOG scope line 2/72 -> 2/73; the lie stays one file more (3/73).
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 2/79 -> 2/80, 3/79 -> 3/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 2/80 -> 2/81, 3/80 -> 3/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): SUBSET 2/81 -> 2/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): SUBSET 2/82 -> 2/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79 -> 80 annotated files; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 2/80 -> 2/81, 3/80 -> 3/81; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    const lying = SUBSET_LOG.replace("scope: SUBSET 2/119 ", "scope: SUBSET 3/119 ");
    expect(lying).not.toBe(SUBSET_LOG);
    const r = runCountRecheck(lying, PR);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("CLAIMS 3 file(s) but NAMES 2");
  });

  it("RED: a SUBSET whose per-file rows do not match its named files fails — the row count is k, not N", () => {
    const extraRow = SUBSET_LOG.replace(
      "  file test_commit_scenario_batch_fingerprint_unpriced.sql:",
      "  file test_api_keys_exchange_not_user_writable.sql: sections 0 / judged 0 / annotated 0 / waived 0 / biting 0\n  file test_commit_scenario_batch_fingerprint_unpriced.sql:",
    );
    expect(extraRow).not.toBe(SUBSET_LOG);
    const r = runCountRecheck(extraRow, PR);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("printed 3 per-file row(s) but its SUBSET scope line names 2 file(s)");
  });

  it("RED: a SUBSET scope line without the runner's ARMS_FLOOR-not-compared line fails", () => {
    const without = SUBSET_LOG.replace(/^ARMS_FLOOR: NOT compared .*\n/m, "");
    expect(without).not.toBe(SUBSET_LOG);
    const r = runCountRecheck(without, PR);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("the run printed NO 'ARMS_FLOOR: NOT compared");
  });

  it("RED: a SUBSET whose printed names differ from the list changed-paths derived fails, quoting both (review 164.4.2 WR-07)", () => {
    // Same count, different file: the claim-versus-names arm cannot see this.
    const swapped = { ...PR, SQL_GATE_FILES: SUBSET_FILES.replace("derived_rls", "something_else") };
    expect(swapped.SQL_GATE_FILES).not.toBe(SUBSET_FILES);
    const r = runCountRecheck(SUBSET_LOG, swapped);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("the SUBSET the run printed is not the SUBSET changed-paths derived");
    expect(r.out).toContain("test_allocator_equity_something_else.sql");
    // Silent-failure-hunter round 2, WR-05: SQL_GATE_FILES is the list the runner
    // was GIVEN, so this arm proves the runner mutated its input, not that the
    // derivation was right. The message must claim no more than that.
    expect(r.out).toContain("than the list changed-paths handed it");
    expect(r.out).not.toContain("than this pull request changed");
    // A derived list that is absent is a MEASURE_FAIL, never a match.
    const absent = runCountRecheck(SUBSET_LOG, { ...PR, SQL_GATE_FILES: "" });
    expect(absent.status, absent.out).toBe(1);
    expect(absent.out).toContain("MEASURE_FAIL: the run says SUBSET but SQL_GATE_FILES");
    // Order and duplicates do not matter: it is a SET comparison.
    const reordered = runCountRecheck(SUBSET_LOG, { ...PR, SQL_GATE_FILES: SUBSET_FILES.split(" ").reverse().join(" ") });
    expect(reordered.status, reordered.out).toBe(0);
  });

  it("RED: a SUBSET log without the static-bound line, or with a bound under ARMS_FLOOR, fails (review 164.4.2 WR-03)", () => {
    const without = SUBSET_LOG.replace(/^ARMS_FLOOR \(static upper bound\): .*\n/m, "");
    expect(without, "the deletion must actually change the log").not.toBe(SUBSET_LOG);
    const r = runCountRecheck(without, PR);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("the run printed NO 'ARMS_FLOOR (static upper bound)");
    // The bound re-read out of process: a log whose bound is under the floor
    // fails even if the runner's own verdict was somehow lost.
    const under = SUBSET_LOG.replace(
      `${ARMS_FLOOR} annotated-unwaived >= floor ${ARMS_FLOOR}`,
      `${ARMS_FLOOR - 1} annotated-unwaived >= floor ${ARMS_FLOOR}`,
    );
    expect(under).not.toBe(SUBSET_LOG);
    const u = runCountRecheck(under, PR);
    expect(u.status, u.out).toBe(1);
    expect(u.out).toContain(
      `ARMS_FLOOR regression (static upper bound): ${ARMS_FLOOR - 1} annotated-unwaived arm(s) < floor ${ARMS_FLOOR}`,
    );
  });

  it("RED: a FULL-labelled run that mutated only two files fails — the fallback form is judged as FULL", () => {
    // `(subset fallback: …)` means the runner fell back to the WHOLE corpus.
    // A log that says so while describing two files is caught by the FULL
    // row-count arm, not waved through as a subset.
    const mislabelled = SUBSET_LOG.replace(
      /^scope: SUBSET .*$/m,
      // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52/52 -> 53/53.
      // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54/54 -> 55/55.
      // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55/55 -> 56/56.
      // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56/56 -> 58/58.
      // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61/61 -> 62/62.
      // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the subset-fallback FULL scope line now reads 67/67.
      // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68/68 -> 69/69.
      // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71/71 -> 72/72, copied from the one full lane run of the committed merge (`scope: FULL 72/72 annotated files`; the anon grants gate joined the annotated set).
      // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72/72 -> 73/73, the arrival of test_okx_archive_rebuild.sql, copied from the one full lane run.
      // ⭐ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): 77/77 -> 78/78, copied from the one full lane run.
      // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78/78 -> 79/79, copied from the one full lane run.
      // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
      // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/80 -> 81/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
      // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): scope 81/81 -> 82/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
      // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): scope 82/82 -> 83/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
      // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
      // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 80/80 -> 81/81; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
      // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
      // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
      "scope: FULL 119/119 annotated files (subset fallback: no listed file is annotated: test_x.sql)",
    );
    expect(mislabelled).not.toBe(SUBSET_LOG);
    const r = runCountRecheck(mislabelled, PR);
    expect(r.status, r.out).toBe(1);
    // ⭐ CURRENCY 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 50 -> 51, from the
    // mislabelled FULL scope line above.
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): 50 -> 51. The
    // "reported" count is read off SUBSET_LOG's coverage line, which moved to
    // 51/78 with the new gate file; the 2 printed rows are unchanged.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): 51 -> 52, from
    // SUBSET_LOG's coverage line, which moved to 52/79 with both new files.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 52 -> 53, from
    // SUBSET_LOG's coverage line, which moved to 53/80 with the new gate file.
    // ⭐ CURRENCY 2026-09-29 (Phase 167.1.2 PR C2, review fix B, WR-04): 53 -> 54, from
    // SUBSET_LOG's coverage line, which moved to 54/81 with the new gate file.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 54 -> 55, from SUBSET_LOG's coverage line, which moved to 55/82 with the new gate file.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 55 -> 56, from SUBSET_LOG's coverage line, which moved to 56/83 with the new gate file.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 56 -> 58, from SUBSET_LOG's coverage line, which moved to 58/85 with the two new gate files.
    // ⭐ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): 61 -> 62, from SUBSET_LOG's coverage line, which moved to 62/89 with the new gate file.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the row-count mismatch message now reports 67 annotated file(s).
    // ⭐ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): 68 -> 69, from SUBSET_LOG's coverage line, which moved to 69/96 with the new gate file.
    // ⭐ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): 70 -> 71, from SUBSET_LOG's coverage line, which moved to 71/98 with the owed-key gate.
    // ⭐ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07): 71 -> 72, from SUBSET_LOG's coverage line, which moved to 72/99 with the anon grants gate.
    // ⭐ CURRENCY 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY, plan 09): 72 -> 73, from SUBSET_LOG's coverage line, which carries the arrival of test_okx_archive_rebuild.sql.
    // ⭐ CURRENCY 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, plan 05): 78 -> 79, from SUBSET_LOG's coverage line, which carries the arrival of test_replace_allocator_equity_snapshots_window.sql.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79 -> 80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80 -> 81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): 81 -> 82 annotated files; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): 82 -> 83 annotated files; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-05 (Phase 191 REFUSALRACE, plan 04): 79 -> 80 annotated files; copied from ONE full lane run (`coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`), the new gate test_compute_job_metadata_merge.sql (10 annotated arms; its untwinned control arm is not counted).
    // ⭐ CURRENCY 2026-11-10 (Phase 204 INTROAUTH, plan 02, D-07): 80 -> 81 annotated files; copied from `--parse-only` (`coverage: files 81/108`, `arms: 0/830/0`) and the exit-0 SUBSET run of the new gate test_contact_requests_insert_intro_authz.sql (`arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, 15 annotated arms); the FULL local run was not run on this host (disk), CI sql-mutation FULL is the full-corpus reading.
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    expect(r.out).toContain("printed 2 per-file row(s) but reported 119 annotated file(s)");
  });

  // ── Phase 164.9.6 / D-12: every run says WHY it took its scope ─────────
  // One `scope-reason:` line, directly after `scope:`, asserted present, single
  // and non-blank. It is never parsed for names.
  it("RED: NO scope-reason line is a MEASURE_FAIL, on a FULL and on a SUBSET log (D-12)", () => {
    for (const [log, env] of [
      [GREEN_LOG, PUSH_MAIN],
      [SUBSET_LOG, PR],
      [SUBSET_LOG, PUSH_MAIN],
    ] as Array<[string, Record<string, string>]>) {
      const without = log.replace(/^scope-reason: .*\n/m, "");
      expect(without, "the deletion must actually change the log").not.toBe(log);
      const r = runCountRecheck(without, env);
      expect(r.status, r.out).toBe(1);
      expect(r.out).toContain("MEASURE_FAIL: the run printed NO 'scope-reason:' line — D-12 requires every run to say why it took its scope");
    }
  });

  it("RED: two scope-reason lines, or one with a blank reason, are MEASURE_FAILs (D-12)", () => {
    const doubled = GREEN_LOG.replace(/^(scope-reason: .*)$/m, "$1\n$1");
    expect(doubled).not.toBe(GREEN_LOG);
    const d = runCountRecheck(doubled, PUSH_MAIN);
    expect(d.status, d.out).toBe(1);
    expect(d.out).toContain("printed 2 'scope-reason:' lines");
    const blank = GREEN_LOG.replace(/^scope-reason: .*$/m, "scope-reason:    ");
    expect(blank).not.toBe(GREEN_LOG);
    const b = runCountRecheck(blank, PUSH_MAIN);
    expect(b.status, b.out).toBe(1);
    expect(b.out).toContain("'scope-reason:' line carries an EMPTY reason");
  });

  // ── Phase 164.9.6.1 / D-01 (SS-5): every run says how many gate files it ran at once ──
  // One `lane-concurrency: <N>` line, asserted present, single and N >= 1. Without it
  // the run's wall time cannot be read against the serial baseline. N is never compared
  // against a cap (D-03 adds no guard), so only absence, doubling and N < 1 are RED.
  it("RED: NO lane-concurrency line is a MEASURE_FAIL, on a FULL and on a SUBSET log (D-01, SS-5)", () => {
    for (const [log, env] of [
      [GREEN_LOG, PUSH_MAIN],
      [SUBSET_LOG, PR],
    ] as Array<[string, Record<string, string>]>) {
      const without = log.replace(/^lane-concurrency: .*\n/m, "");
      expect(without, "the deletion must actually change the log").not.toBe(log);
      const r = runCountRecheck(without, env);
      expect(r.status, r.out).toBe(1);
      expect(r.out).toContain("MEASURE_FAIL: the run printed NO 'lane-concurrency: <N>' line");
      // The absence is reported by its OWN branch and stops there; the not-one check
      // below it must never be what catches a missing line.
      expect(r.out).not.toContain("printed 0 'lane-concurrency:' lines");
    }
  });

  it("RED: two lane-concurrency lines are a MEASURE_FAIL (D-01, SS-5)", () => {
    const doubled = GREEN_LOG.replace(/^(lane-concurrency: .*)$/m, "$1\n$1");
    expect(doubled).not.toBe(GREEN_LOG);
    const r = runCountRecheck(doubled, PUSH_MAIN);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("printed 2 'lane-concurrency:' lines");
  });

  it("RED: lane-concurrency 0 is a MEASURE_FAIL, not a reading (D-01, SS-5)", () => {
    const zero = GREEN_LOG.replace(/^lane-concurrency: 4 /m, "lane-concurrency: 0 ");
    expect(zero, "the substitution must actually change the log").not.toBe(GREEN_LOG);
    const r = runCountRecheck(zero, PUSH_MAIN);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain("'lane-concurrency:' line says 0 gate file(s) at once");
  });

  it("GREEN: the lane-concurrency line is echoed on a clean log, and a different N is legal (D-01, D-03)", () => {
    for (const n of ["4", "1", "7"]) {
      const log = GREEN_LOG.replace(/^lane-concurrency: 4 /m, `lane-concurrency: ${n} `);
      const r = runCountRecheck(log, PUSH_MAIN);
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`lane-concurrency: ${n}   (gate files in flight at once`);
    }
  });

  it("GREEN: a scope-reason that names a migration .sql file moves neither the SUBSET name count nor the WR-07 set (D-12, Research Pattern 2)", () => {
    const MIGRATION = "supabase/migrations/20260411144407_compute_jobs_queue.sql";
    const named = SUBSET_LOG.replace(
      /^scope-reason: .*$/m,
      `scope-reason: 2 of 5 changed file(s) are gate files, 1 gate(s) loading changed migration(s) ${MIGRATION}`,
    );
    expect(named, "the fixture must actually carry the migration name").toContain(`scope-reason: 2 of 5 changed file(s) are gate files, 1 gate(s) loading changed migration(s) ${MIGRATION}`);
    for (const env of [PR, PUSH_MAIN]) {
      const r = runCountRecheck(named, env);
      expect(r.status, `${env.GITHUB_EVENT_NAME} ${env.GITHUB_REF}\n${r.out}`).toBe(0);
      expect(r.out).toContain(MIGRATION);
      expect(r.out).not.toContain("MEASURE_FAIL");
    }
  });

  it("RED: two scope lines, or a DIAGNOSTIC one, are not this gate", () => {
    // ⭐ CURRENCY 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03): the NEEDLE
    // follows GREEN_LOG's scope line 50/50 -> 51/51, or both replaces below
    // become no-ops and the arm stops exercising anything.
    // ⭐ CURRENCY 2026-09-26 (merge of origin/main into Phase 164.5.2 BRIDGELOCK): the NEEDLE follows
    // GREEN_LOG's scope line 51/51 -> 52/52.
    // ⭐ CURRENCY 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): the NEEDLE follows
    // GREEN_LOG's scope line 52/52 -> 53/53, or both replaces below become no-ops.
    // ⭐ CURRENCY 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): the NEEDLE follows GREEN_LOG's scope line 54/54 -> 55/55, or both replaces below become no-ops.
    // ⭐ CURRENCY 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): the NEEDLE follows GREEN_LOG's scope line 55/55 -> 56/56, or both replaces below become no-ops.
    // ⭐ CURRENCY 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): the NEEDLE follows GREEN_LOG's scope line 56/56 -> 58/58, or both replaces below become no-ops.
    // ⭐ CURRENCY 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the doubled scope line now doubles 67/67.
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/80 -> 81/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): scope 81/81 -> 82/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): scope 82/82 -> 83/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    const twice = GREEN_LOG.replace("scope: FULL 119/119 annotated files", "scope: FULL 119/119 annotated files\nscope: FULL 119/119 annotated files");
    const t = runCountRecheck(twice, PUSH_MAIN);
    expect(t.status, t.out).toBe(1);
    expect(t.out).toContain("printed 2 'scope:' lines");
    // ⭐ CURRENCY 2026-10-26 (Phase 167.2.1.1.1 NAVMTM, plan 02): 79/79 -> 80/80; copied from ONE full lane run (`coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`), the new gate test_api_key_nav_marks.sql (11 arms).
    // ⭐ CURRENCY 2026-10-27 (Phase 171 READCEILING, plan 06): 80/80 -> 81/81; copied from ONE full lane run (`coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`), the new gate test_allocator_trade_reads.sql (8 arms).
    // ⭐ CURRENCY 2026-10-28 (Phase 177 DERIBITFLOWS, plan 07): scope 81/81 -> 82/82; copied from ONE full lane run (`coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`), the new gate test_api_key_flow_prices.sql (8 sections, 13 annotated arms).
    // ⭐ CURRENCY 2026-10-31 (Phase 176 LEGACYRETIRE, plan 02): scope 82/82 -> 83/83; copied from ONE full lane run (`coverage: files 83/110`, `arms: 848/848/0`, `biting: 848`), the new gate test_bridge_outcome_deltas_derived.sql (11 sections, 19 annotated arms).
    // ⭐ CURRENCY 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): this literal moves with the NEW gate test_auth_user_has_password.sql (+1 file, +9 arms: 901 -> 910, 84 -> 85 annotated, 111 -> 112 files; derived offsets 900/902 -> 909/911). MEASURED: `--parse-only` printed `coverage: files 85/112`, `arms: 0/910/0`, and plan 04's `--file` diagnostic run printed `arms: 9/9/0`, `biting: 9`.
    // ⭐ CURRENCY 2026-11-23 (Phase 225 ONEACCOUNTONCE, plan 04): this literal moves with the NEW gate test_swap_account_slot.sql (+1 file, +13 arms: 914 -> 927, 85 -> 86 annotated, 112 -> 113 files; derived offsets 913/915 -> 926/928). MEASURED: `--parse-only` printed `coverage: files 86/113`, `arms: 0/927/0`, and the `--file` diagnostic run printed `arms: 13/13/0`, `biting: 13`.
    const diag = GREEN_LOG.replace("scope: FULL 119/119 annotated files", "scope: DIAGNOSTIC supabase/tests/test_x.sql");
    const d = runCountRecheck(diag, PUSH_MAIN);
    expect(d.status, d.out).toBe(1);
    expect(d.out).toContain("is neither the FULL nor the SUBSET form");
  });
});

// ---------------------------------------------------------------------------
// Phase 164.9.6 / D-04 — the MUTATE step's own event guard, EXECUTED.
//
// The assert step above is the second control on a SUBSET's event; the mutate
// step is the first, because the derivation that says `subset` is a script
// this job does not own. A text pin cannot tell a guard that reads the ref
// from one that does not, so the step's real `run:` body is extracted from
// ci.yml and run under bash with a FAKE `node` first on PATH. The fake records
// the argv it was handed, the SQL_GATE_REASON it saw and the list file it was
// pointed at, prints one line and exits with a chosen status. No lane boots.
// ---------------------------------------------------------------------------
describe("164.9.6 D-04 — the mutate step takes the SUBSET branch only on a pull_request or a push to main, executed", () => {
  const CI_TEXT = readFileSync(CI_PATH, "utf8");
  const MUTATE_STEP = "- name: Mutate every annotated RED-UNDER arm and require it to bite";
  const WIDENED =
    'if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ] || { [ "${GITHUB_EVENT_NAME:-}" = "push" ] && [ "${GITHUB_REF:-}" = "refs/heads/main" ]; }; then';
  const PR_ONLY = 'if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ]; then';
  const FULL_ARGV = ["scripts/mutation-runner/run.mjs"];
  const FILES =
    "supabase/tests/test_allocator_equity_derived_rls.sql supabase/tests/test_commit_scenario_batch_fingerprint_unpriced.sql";
  const DERIVED = "1 of 4 changed file(s) are gate files";

  /** A step's `run: |` body, dedented. Every anchor miss THROWS, and the search
   *  for `run: |` is bounded by the NEXT step, so a step that lost its block
   *  cannot silently borrow its successor's body. */
  function stepRunBody(text: string, stepName: string): string {
    const stepAt = anchorIndex(text, stepName);
    const nextStep = anchorIndex(text, "\n      - name:", stepAt + stepName.length);
    const runAt = anchorIndex(text, "\n        run: |\n", stepAt);
    if (runAt > nextStep) {
      throw new Error(`ANCHOR MISSING: ${JSON.stringify(stepName)} carries no \`run: |\` block before the next step.`);
    }
    const out: string[] = [];
    for (const line of text.slice(runAt + "\n        run: |\n".length, nextStep).split("\n")) {
      if (line.trim() !== "" && !line.startsWith("          ")) break;
      out.push(line.slice(10));
    }
    return out.join("\n");
  }

  const FAKE_NODE = [
    "#!/bin/bash",
    'printf \'%s\\n\' "$@" > "$FAKE_NODE_ARGV"',
    'printf \'%s\' "${SQL_GATE_REASON-<unset>}" > "$FAKE_NODE_REASON"',
    'if [ "${2:-}" = "--subset-from" ]; then cp "$3" "$FAKE_NODE_LIST"; fi',
    'echo "fake-node-ran"',
    'exit "${FAKE_NODE_EXIT:-0}"',
    "",
  ].join("\n");

  function runMutate(env: Record<string, string>, body: string = stepRunBody(CI_TEXT, MUTATE_STEP)) {
    const dir = mkdtempSync(join(tmpdir(), "mutate-step-"));
    try {
      const bin = join(dir, "bin");
      const runnerTemp = join(dir, "runner-temp");
      mkdirSync(bin);
      mkdirSync(runnerTemp);
      writeFileSync(join(bin, "node"), FAKE_NODE);
      chmodSync(join(bin, "node"), 0o755);
      const script = join(dir, "mutate.sh");
      writeFileSync(script, body);
      const paths = {
        FAKE_NODE_ARGV: join(dir, "argv.txt"),
        FAKE_NODE_REASON: join(dir, "reason.txt"),
        FAKE_NODE_LIST: join(dir, "list.txt"),
      };
      const childEnv: Record<string, string | undefined> = { ...process.env };
      childEnv.PATH = `${bin}:${childEnv.PATH ?? ""}`;
      const spawnEnv: Record<string, string | undefined> = {
        ...childEnv,
        RUNNER_TEMP: runnerTemp,
        RUNNER_LOG: join(runnerTemp, "mutation-runner.log"),
        ...paths,
        ...env,
      };
      const res = spawnSync("bash", [script], {
        cwd: dir,
        encoding: "utf8",
        env: spawnEnv as NodeJS.ProcessEnv,
      });
      const read = (p: string) => {
        try {
          return readFileSync(p, "utf8");
        } catch {
          return null;
        }
      };
      const argvText = read(paths.FAKE_NODE_ARGV);
      return {
        status: res.status,
        out: `${res.stdout ?? ""}${res.stderr ?? ""}`,
        argv: argvText === null ? null : argvText.replace(/\n$/, "").split("\n"),
        reason: read(paths.FAKE_NODE_REASON),
        list: read(paths.FAKE_NODE_LIST),
        listPath: join(runnerTemp, "sql-gate-subset.txt"),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // Pitfall 7: every row names the event AND the ref, and every SQL_GATE_* key.
  const envFor = (event: string, ref: string, mode: string) => ({
    GITHUB_EVENT_NAME: event,
    GITHUB_REF: ref,
    SQL_GATE_MODE: mode,
    SQL_GATE_FILES: mode === "subset" ? FILES : "",
    SQL_GATE_REASON: DERIVED,
  });

  it("the extracted body carries the widened condition exactly once, and the FULL command byte-identical to the runner header", () => {
    const body = stepRunBody(CI_TEXT, MUTATE_STEP);
    expect(body.split(WIDENED).length - 1, "the widened condition, once").toBe(1);
    expect(body).toContain('node scripts/mutation-runner/run.mjs > "$RUNNER_LOG" 2>&1\nstatus=$?\ncat "$RUNNER_LOG"\nexit $status');
  });

  it("GREEN: subset on a push to main AND on a pull_request passes --subset-from, the list holds exactly the derived paths, and no warning", () => {
    for (const [event, ref] of [
      ["push", "refs/heads/main"],
      ["pull_request", "refs/pull/1/merge"],
    ]) {
      const r = runMutate(envFor(event, ref, "subset"));
      expect(r.status, `${event} ${ref}\n${r.out}`).toBe(0);
      expect(r.argv).toEqual(["scripts/mutation-runner/run.mjs", "--subset-from", r.listPath]);
      expect(r.list).toBe(`${FILES.split(" ").join("\n")}\n`);
      expect(r.out).toContain(`SUBSET requested by changed-paths on a '${event}' event (${ref}): 2 gate file(s)`);
      expect(r.out).not.toContain("::warning::");
      // The derivation's reason reaches the runner untouched.
      expect(r.reason).toBe(DERIVED);
      // The log was cat back into the step's output.
      expect(r.out).toContain("fake-node-ran");
    }
  });

  it("RED: subset on a feature-branch push, a dispatch, a schedule or an unset event runs the bare FULL command with a warning and a refusal-prefixed reason", () => {
    for (const [event, ref] of [
      ["push", "refs/heads/feature-x"],
      ["workflow_dispatch", "refs/heads/main"],
      ["schedule", "refs/heads/main"],
      ["", ""],
    ]) {
      const r = runMutate(envFor(event, ref, "subset"));
      expect(r.status, `${event} ${ref}\n${r.out}`).toBe(0);
      expect(r.argv, `${event} ${ref}: the bare FULL invocation`).toEqual(FULL_ARGV);
      expect(r.list, "no list was handed to the runner").toBeNull();
      expect(r.out).toContain(`::warning::changed-paths said sql_gate_mode=subset on a '${event || "unset"}' event (${ref || "unset ref"})`);
      expect(r.reason).toBe(
        `the mutate step refused sql_gate_mode=subset on a ${event || "unset"} event (${ref || "unset ref"}); the full corpus runs. Derivation said: ${DERIVED}`,
      );
    }
  });

  it("RED: a `none` that reaches the step on a pull_request runs FULL with a warning, and the runner sees the refusal prefix", () => {
    const r = runMutate(envFor("pull_request", "refs/pull/1/merge", "none"));
    expect(r.status, r.out).toBe(0);
    expect(r.argv).toEqual(FULL_ARGV);
    expect(r.out).toContain("::warning::changed-paths said sql_gate_mode=none on a 'pull_request' event");
    expect(r.reason?.startsWith("the mutate step refused sql_gate_mode=none on a pull_request event (refs/pull/1/merge); the full corpus runs."), r.reason ?? "<no reason>").toBe(true);
  });

  it("GREEN: full mode runs the bare FULL command, no warning, the reason untouched", () => {
    const r = runMutate(envFor("push", "refs/heads/main", "full"));
    expect(r.status, r.out).toBe(0);
    expect(r.argv).toEqual(FULL_ARGV);
    expect(r.out).not.toContain("::warning::");
    expect(r.reason).toBe(DERIVED);
  });

  it("the runner's exit status is the step's exit status on both branches", () => {
    const sub = runMutate({ ...envFor("push", "refs/heads/main", "subset"), FAKE_NODE_EXIT: "3" });
    expect(sub.argv?.[1]).toBe("--subset-from");
    expect(sub.status, sub.out).toBe(3);
    const full = runMutate({ ...envFor("push", "refs/heads/main", "full"), FAKE_NODE_EXIT: "3" });
    expect(full.argv).toEqual(FULL_ARGV);
    expect(full.status, full.out).toBe(3);
  });

  it("CALIBRATION: with the condition reverted to pull_request-only, the push-to-main row goes RED — the arm reads the condition", () => {
    const body = stepRunBody(CI_TEXT, MUTATE_STEP);
    const reverted = body.replace(WIDENED, PR_ONLY);
    expect(reverted, "the revert must actually change the body").not.toBe(body);
    expect(reverted.includes(WIDENED), "the widened condition must be gone").toBe(false);
    const r = runMutate(envFor("push", "refs/heads/main", "subset"), reverted);
    expect(r.argv, "the reverted step refuses the push to main").toEqual(FULL_ARGV);
    expect(r.out).toContain("::warning::");
    // Control: the PR row is unaffected by the revert.
    const pr = runMutate(envFor("pull_request", "refs/pull/1/merge", "subset"), reverted);
    expect(pr.argv?.[1]).toBe("--subset-from");
  });
});

// ---------------------------------------------------------------------------
// Phase 164.9.6 / D-12 — `scopeReasonLine`, the runner's one "why" line.
// Pure, so it is driven directly. It must never print an empty reason and
// never let a control character split the line or start a new one.
// ---------------------------------------------------------------------------
describe("164.9.6 D-12 — scopeReasonLine says why the run took its scope, on one line", () => {
  it("a derivation reason is printed after the fixed prefix", () => {
    expect(scopeReasonLine({ reason: "3 of 9 changed file(s) are gate files" })).toBe(
      "scope-reason: 3 of 9 changed file(s) are gate files",
    );
  });

  it("a runner subset fallback takes precedence and still carries the derivation's reason", () => {
    const line = scopeReasonLine({ subsetFallback: "no listed file is annotated: x.sql", reason: "r" });
    expect(line.startsWith("scope-reason: the runner fell back to FULL: no listed file is annotated: x.sql")).toBe(true);
    expect(line).toContain("(derivation: r)");
    expect(scopeReasonLine({ subsetFallback: "f" })).toBe("scope-reason: the runner fell back to FULL: f (derivation: none supplied)");
  });

  it("no reason, or a blank one, names a direct invocation — never an empty reason", () => {
    const DIRECT = "scope-reason: no derivation reason supplied (a direct invocation)";
    expect(scopeReasonLine({})).toBe(DIRECT);
    expect(scopeReasonLine()).toBe(DIRECT);
    expect(scopeReasonLine({ reason: "   " })).toBe(DIRECT);
    expect(scopeReasonLine({ reason: "\n\t\x00" })).toBe(DIRECT);
  });

  it("a newline, CR, NUL or DEL in the reason cannot split the line or start a workflow command", () => {
    const line = scopeReasonLine({ reason: "a\nb\rc\x00d\x7fe\n::error::forged" });
    expect(line.startsWith("scope-reason: ")).toBe(true);
    expect(/[\x00-\x1f\x7f]/.test(line), JSON.stringify(line)).toBe(false);
    expect(line.split("\n")).toHaveLength(1);
    expect(line).toBe("scope-reason: a b c d e ::error::forged");
  });

  it("SOURCE PIN: in runCorpus the scope-reason line is logged directly after `log(scopeLine);`, no other log call between", () => {
    const code = maskJsComments(readFileSync(RUNNER_PATH, "utf8"));
    const fnAt = anchorIndex(code, "export async function runCorpus({");
    const fnEnd = anchorIndex(code, "\n}\n", fnAt);
    const body = code.slice(fnAt, fnEnd);
    const scopeAt = anchorIndex(body, "log(scopeLine);");
    expect(body.split("log(scopeLine);").length - 1, "exactly one `log(scopeLine);`").toBe(1);
    const nextLog = anchorIndex(body, "log(", scopeAt + "log(scopeLine);".length);
    const between = body.slice(scopeAt + "log(scopeLine);".length, nextLog);
    expect(between, "the line between the two log calls computes the scope-reason line").toContain("scopeReasonLine(");
    expect(body.slice(nextLog, nextLog + "log(reasonLine);".length)).toBe("log(reasonLine);");
  });
});

describe("parity invariant", () => {
  it("any file carrying structured twins must have one per prose marker", () => {
    // Bites the moment plan 164.3-08 starts annotating: a partial backfill that
    // annotates the easy arms and leaves the hard ones prose-only fails here.
    for (const file of rederive().perFile) {
      if (file.twins === 0) continue;
      expect(
        file.twins,
        `${file.name}: ${file.prose} prose RED-UNDER marker(s) but ${file.twins} RED-UNDER-M twin(s). Every prose claim needs an executable twin (a waiver counts).`,
      ).toBe(file.prose);
    }
  });
});

describe("IN-02 — `--file` scope derivation", () => {
  it("an ABSOLUTE gate path scopes the run to the gate's own directory, exactly as the relative spelling does", () => {
    // MEASURED pre-fix: `join(cwd, "/abs/…")` yields `<cwd>/abs/…`, so the
    // scope was `<cwd>/<REPO_ROOT>/supabase/tests` and `--file` found no gate
    // there — exit 1 with "no line-start RED-UNDER markers", for a gate that
    // carries thirty.
    const rel = "supabase/tests/test_strategy_shares_rls.sql";
    const expected = join(REPO_ROOT, "supabase", "tests");
    expect(scopeDirForFile(rel, REPO_ROOT)).toBe(expected);
    expect(scopeDirForFile(join(REPO_ROOT, rel), REPO_ROOT)).toBe(expected);
    // Independent of where the command is typed from.
    expect(scopeDirForFile(join(REPO_ROOT, rel), join(REPO_ROOT, "scripts"))).toBe(expected);
    expect(scopeDirForFile(join(REPO_ROOT, rel), "/somewhere/unrelated")).toBe(expected);
  });
});

describe("`--file` outside the repo is REFUSED", () => {
  it("throws for an absolute path and for a relative path that escapes REPO_ROOT, and still accepts an inside path", () => {
    // `relative(REPO_ROOT, abs)` for an outside path begins with `..`; joined
    // back onto REPO_ROOT that scoped the run to an ARBITRARY directory whose
    // every *.sql the runner would copy and execute.
    expect(() => scopeDirForFile("/etc/passwd", REPO_ROOT)).toThrow(/INSIDE the repo/);
    expect(() => scopeDirForFile("../../outside/gate.sql", REPO_ROOT)).toThrow(/INSIDE the repo/);
    expect(() => scopeDirForFile("gate.sql", "/somewhere/unrelated")).toThrow(/INSIDE the repo/);
    expect(scopeDirForFile("supabase/tests/x.sql", REPO_ROOT)).toBe(join(REPO_ROOT, "supabase", "tests"));
  });
});

describe("scripts/pg-lane/run.sh — the psql invocation the attribution grammar depends on (read-only pin)", () => {
  it("passes `-v VERBOSITY=verbose` on the shared psql wrapper", () => {
    // The runner refuses any ERROR block without a `LOCATION:` sentinel and
    // without the `P0001:` SQLSTATE token, both of which ONLY verbose prints.
    // Drop the flag and every arm MEASURE_FAILs — so the flag is pinned here
    // on the script's bytes. run.sh itself is not edited by this pin.
    const sh = readFileSync(LANE_SH, "utf8");
    const psqlLines = sh.split("\n").filter((l) => /^\s*psqlq\(\)\s*\{/.test(l));
    expect(psqlLines, "the psqlq() wrapper was renamed or removed").toHaveLength(1);
    expect(psqlLines[0]).toContain("-v VERBOSITY=verbose");
    expect(psqlLines[0]).toContain("-v ON_ERROR_STOP=1");
    // Every leg goes through the wrapper, never a bare `psql`.
    const bare = sh.split("\n").filter((l) => /^\s*psql\s/.test(l) && !/^\s*#/.test(l));
    expect(bare).toEqual([]);
  });

  it("starts its throwaway cluster without disk syncing", () => {
    // One cluster per arm, about 1,650 a run, each deleted at once. Synced, a slow runner took
    // the job to its 20-minute ceiling and cancelled it with no failed arm (PR #1596, Phase 310).
    const code = readFileSync(LANE_SH, "utf8").split("\n").filter((l) => !/^\s*#/.test(l));
    const initdb = code.filter((l) => /^\s*initdb\s/.test(l));
    expect(initdb).toHaveLength(1);
    expect(initdb[0]).toContain("--no-sync");
    const start = code.filter((l) => l.includes("-c shared_preload_libraries=pg_cron"));
    expect(start).toHaveLength(1);
    expect(start[0]).toContain("-c fsync=off");
  });
});

describe("164.4-01 — the SECTION denominator: `sectionOfIdentity` / `gateSectionCount`", () => {
  // ⛔ WHY THIS EXISTS. `sections` is the DENOMINATOR the per-file row prints,
  // and CI's row regex only requires `sections [0-9]+` to EXIST — it never
  // reads the value. A suffix rule that regressed to collapse every identity
  // into one section would print `sections 1` on every run and nothing would
  // notice. Plan 164.4-02 will pin `annotated >= sections`, which would then
  // rest on an unverified denominator: a coverage claim measured against a
  // number nobody compared to the corpus is this phase's whole subject.
  //
  // The reference file is `test_strategy_shares_rls.sql`, the one annotated
  // gate. MEASURED 2026-09-02 at HEAD by `node scripts/mutation-runner/run.mjs
  // --parse-only`, which prints `sections 35` for it, and independently by
  // calling `gateSectionCount` on the file's bytes: 35, agreeing with the
  // doc-comment claim beside the function in run.mjs.
  const REFERENCE_GATE = "test_strategy_shares_rls.sql";

  it.each([
    // Documented shapes, quoted from the rule's own doc-comment in run.mjs.
    ["SHAPE 2a", "SHAPE 2"],
    ["TRIGGER 3d-i", "TRIGGER 3"],
    ["ANON 1b-grant", "ANON 1"],
    // No suffix — the identity IS its own section, unchanged.
    ["SHAPE 2", "SHAPE 2"],
    ["OWNER 7", "OWNER 7"],
    // ⭐ MULTI-DIGIT. `SHAPE 10` must NOT become `SHAPE 1`: a rule that ate the
    // trailing digit would silently merge section 10 into section 1 and shrink
    // every denominator past nine sections — the direction that makes a
    // half-annotated file read as complete.
    ["SHAPE 10", "SHAPE 10"],
    ["SHAPE 10b", "SHAPE 10"],
    ["TRIGGER 12c-i", "TRIGGER 12"],
  ])("sectionOfIdentity(%j) === %j", (id: string, section: string) => {
    expect(sectionOfIdentity(id)).toBe(section);
  });

  it("is not the identity function, and not a constant — the two failure directions of a collapsed rule", () => {
    // A rule that returned its input unchanged would over-count sections; one
    // that collapsed everything would under-count. Both are pinned by shape
    // here so a regression fails on the RULE, not only on the number below.
    expect(sectionOfIdentity("SHAPE 2a")).not.toBe("SHAPE 2a");
    expect(new Set(["SHAPE 1a", "SHAPE 2a", "SHAPE 10a"].map(sectionOfIdentity)).size).toBe(3);
  });

  it("gateSectionCount is PINNED on the reference gate at its MEASURED value", () => {
    const text = readFileSync(join(GATE_DIR, REFERENCE_GATE), "utf8");
    const sections = gateSectionCount(text);
    expect(
      sections,
      `${REFERENCE_GATE}: gateSectionCount now reads ${sections}. It was MEASURED at 35 on 2026-09-02 (\`--parse-only\` prints \`sections 35\` for this file). If the gate genuinely gained or lost assertion groups, re-measure and move this pin deliberately; if it did not, the suffix rule or the attribution scan regressed and the printed denominator is now wrong for every file.`,
    ).toBe(35);
    // Non-vacuity in the collapse direction, stated separately from the pin:
    // the whole risk is a denominator that quietly becomes 1.
    expect(sections).toBeGreaterThan(1);
  });
});

describe("IN-03 — ONE spelling of the arm-identity grammar", () => {
  it("run.mjs spells the `TEST FAILED (<id>)` regex literal exactly once — every other reader derives from IDENTITY_RE.source", () => {
    // MEASURED pre-fix: FIVE literal spellings (IDENTITY_RE, armIdentities,
    // armIdentitiesInOrder, failureBranches, the baseline reader) in the file
    // whose own header says a list restated in a second place is a second
    // thing to drift. 164.4 widens the identity grammar; it must find ONE.
    const src = readFileSync(RUNNER_PATH, "utf8");
    const literal = "/TEST FAILED \\(([^)]*)\\)/";
    const spellings = src.split(literal).length - 1;
    expect(
      spellings,
      "a second literal spelling of the identity grammar is a second thing to drift — derive it from IDENTITY_RE.source",
    ).toBe(1);
    // Non-vacuity: the one spelling is the exported-by-name definition.
    expect(src).toContain(`const IDENTITY_RE = ${literal}g;`);
  });
});

// ---------------------------------------------------------------------------
// ⛔ WR-07 CALIBRATION — the anchor check must BITE.
//
// The `sql-mutation` job slice is the shape this closes: two `indexOf` results
// handed straight to `slice`, feeding a block of `toContain` / `not.toContain`
// assertions. Rename either job key and the old code narrowed to a single
// character, at which point every `not.toContain` in that arm passed for the
// wrong reason. Driven here with the anchor ABSENT — asserting the mutation
// actually removed it first — and then with the real ci.yml as a control.
// ---------------------------------------------------------------------------
describe("[164.8.2-WR-07] slice anchors fail loud instead of degenerating", () => {
  const CI_TEXT = readFileSync(CI_PATH, "utf8");

  it("a renamed job key throws BY NAME instead of narrowing to one character", () => {
    // Control first: the real workflow still carries both anchors.
    expect(() =>
      sliceBetweenAnchors(CI_TEXT, "\n  sql-mutation:", "\n  plan-anchor-verify:"),
    ).not.toThrow();
    expect(
      sliceBetweenAnchors(CI_TEXT, "\n  sql-mutation:", "\n  plan-anchor-verify:").length,
      "the control slice must be a real job block, not an accident",
    ).toBeGreaterThan(1000);

    const mutant = CI_TEXT.replace("\n  sql-mutation:", "\n  sql-mutant:");
    expect(mutant, "the rename must actually change the text").not.toBe(CI_TEXT);
    expect(
      mutant.includes("\n  sql-mutation:"),
      "the mutation must actually REMOVE the anchor — a no-op replace reads as a pass",
    ).toBe(false);
    expect(() =>
      sliceBetweenAnchors(mutant, "\n  sql-mutation:", "\n  plan-anchor-verify:"),
    ).toThrow(/ANCHOR MISSING: "\\n {2}sql-mutation:"/);

    // ⚠️ The trap this replaces, spelled out so the next reader can see it: the
    // unchecked form does not throw, it returns ONE CHARACTER, and a block of
    // `not.toContain("continue-on-error")` assertions over one character all pass.
    const degenerate = degenerateNarrow(mutant, {
      from: "\n  sql-mutation:",
      upTo: "\n  plan-anchor-verify:",
    });
    expect(degenerate.length, "the pre-WR-07 shape degenerated rather than failing").toBeLessThan(2);
    expect(degenerate).not.toContain("continue-on-error");
  });

  it("the END anchor is checked too — a renamed successor job cannot silently widen the slice", () => {
    const mutant = CI_TEXT.replace("\n  plan-anchor-verify:", "\n  plan-anchor-check:");
    expect(mutant, "the rename must actually change the text").not.toBe(CI_TEXT);
    expect(
      mutant.includes("\n  plan-anchor-verify:"),
      "the mutation must actually REMOVE the end anchor",
    ).toBe(false);
    expect(() =>
      sliceBetweenAnchors(mutant, "\n  sql-mutation:", "\n  plan-anchor-verify:"),
    ).toThrow(/ANCHOR MISSING: "\\n {2}plan-anchor-verify:"/);
  });
});

// ---------------------------------------------------------------------------
// 164.4.2-07 (DECISION D) — the SUBSET path keeps every floor's FULL-CORPUS
// meaning. A subset run (`--subset-from`) can exit 0, which is new: until this
// phase only a full run could. So the floors must be pinned on the subset path
// in BOTH directions, one layer above the runner:
//   - ARMS_FLOOR is NOT compared on a subset — a narrowed biting count under a
//     full-corpus floor would always fail, and renormalising the floor to the
//     narrowed denominator is the laundering CONTEXT's vacuity fence forbids;
//   - FILES_FLOOR and WAIVED_CEILING STILL fire on a subset, and FILES_FLOOR's
//     numerator is the FULL scan's — the stale-low direction the runner is blind
//     to by construction if a subset ever fed it a narrowed count.
// Driven through `runCorpus` with an injected lane runner, so no cluster is
// needed; the assertions read ONLY `floor` defects and the printed lines, never
// the stub's arm verdicts.
// ---------------------------------------------------------------------------
describe("164.4.2-07 (D-D) — a SUBSET run never compares a narrowed tally against a lower-bound floor, and never moves one", () => {
  const FIXTURE_DIR = join(REPO_ROOT, "scripts", "mutation-runner", "fixtures");
  const PROBE_ABSENT = { status: 0, output: "NOTICE:  LANE-PROBE: pg_cron absent", seconds: 0, measureFail: null, invoked: true };
  const stubLane = ({ leg }: { leg: string }) =>
    leg === "probe" ? PROBE_ABSENT : { status: 0, output: "", seconds: 0, measureFail: null, invoked: true };
  type Defect = { kind: string; detail: string };
  const floorDefects = (defects: Defect[], re: RegExp) => defects.filter((d) => d.kind === "floor" && re.test(d.detail));
  const drive = async (opts: Record<string, unknown>) => {
    const lines: string[] = [];
    const r = await runCorpus({ scopeDir: FIXTURE_DIR, laneRunner: stubLane, log: (s: string) => lines.push(s), ...opts });
    return { r, lines };
  };

  it("AIM: the fixture corpus has exactly ONE annotated file carrying ONE waiver — so a one-file subset IS the whole annotated set, and any floor difference below is the MODE's", () => {
    const corpus = scanCorpus(FIXTURE_DIR);
    expect(corpus.annotatedFiles).toEqual(["mini-gate.sql"]);
    const waivers = readFileSync(join(FIXTURE_DIR, "mini-gate.sql"), "utf8")
      .split("\n")
      .filter((l) => WAIVER.test(l));
    expect(waivers).toHaveLength(1);
  });

  it("a SUBSET run raises NO biting-count ARMS_FLOOR defect though its biting count is far below ARMS_FLOOR — and SAYS the floor was not compared", async () => {
    const { r, lines } = await drive({ subsetFiles: ["mini-gate.sql"], filesFloor: 1, armsFloor: ARMS_FLOOR, waivedCeiling: 1 });
    expect(r.subset, "the run must actually have been a SUBSET run").toBe(true);
    expect(r.bitingArms, "AIM: the biting count must sit below the real constant, or the absence proves nothing").toBeLessThan(ARMS_FLOOR);
    // The subset's BITING count is never compared to ARMS_FLOOR…
    expect(floorDefects(r.defects, /^ARMS_FLOOR regression: \d+ biting arm/)).toEqual([]);
    // …but since review 164.4.2 WR-03 the corpus-wide static upper bound IS.
    // This one-file fixture bounds at 2 annotated-unwaived arms, far under the
    // real floor, so that — and only that — ARMS_FLOOR defect fires.
    expect(floorDefects(r.defects, /ARMS_FLOOR/).map((d) => d.detail)).toEqual([
      expect.stringMatching(/^ARMS_FLOOR regression \(static upper bound\): 2 annotated-unwaived arm\(s\) < floor /),
    ]);
    expect(lines.some((l) => /^ARMS_FLOOR: NOT compared — this SUBSET run covered 1 of 1 annotated files/.test(l))).toBe(true);
    expect(lines.filter((l) => l.startsWith("scope: "))).toEqual(["scope: SUBSET 1/1 annotated files: mini-gate.sql"]);
  });

  it("CONTROL: a FULL run over the SAME fixture with the SAME floor still raises the ARMS_FLOOR regression", async () => {
    const { r, lines } = await drive({ filesFloor: 1, armsFloor: ARMS_FLOOR, waivedCeiling: 1 });
    expect(r.subset).toBe(false);
    expect(floorDefects(r.defects, /^ARMS_FLOOR regression: \d+ biting arm\(s\) < floor /)).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith("scope: "))).toEqual(["scope: FULL 1/1 annotated files"]);
    expect(r.exitCode).toBe(1);
  });

  it("FILES_FLOOR still FIRES on a subset run when violated", async () => {
    const { r } = await drive({ subsetFiles: ["mini-gate.sql"], filesFloor: 99, armsFloor: 0, waivedCeiling: 1 });
    expect(r.subset).toBe(true);
    expect(floorDefects(r.defects, /^FILES_FLOOR regression: 1 annotated file\(s\) < floor 99$/)).toHaveLength(1);
    expect(r.exitCode).toBe(1);
  });

  it("WAIVED_CEILING still FIRES on a subset run when violated", async () => {
    const { r } = await drive({ subsetFiles: ["mini-gate.sql"], filesFloor: 1, armsFloor: 0, waivedCeiling: 0 });
    expect(r.subset).toBe(true);
    expect(floorDefects(r.defects, /^WAIVED_CEILING exceeded: 1 waived arm\(s\) > ceiling 0\./)).toHaveLength(1);
    expect(r.exitCode).toBe(1);
  });

  it("FILES_FLOOR's numerator on a subset run is the FULL scan's, never the narrowed count — both directions", async () => {
    // The self-test corpus has many annotated files; narrowing to ONE makes a
    // renormalised numerator (1) distinguishable from the full one (N).
    const full = scanCorpus(SELFTEST_DIR).filesAnnotated;
    expect(full, "AIM: the narrowed and full numerators must differ, or this arm cannot tell them apart").toBeGreaterThan(1);
    const at = (filesFloor: number) =>
      runCorpus({
        scopeDir: SELFTEST_DIR,
        subsetFiles: ["nonbiting-gate.sql"],
        filesFloor,
        armsFloor: 0,
        waivedCeiling: 99,
        laneRunner: stubLane,
        log: () => {},
      });
    const holds = await at(full);
    expect(holds.subset).toBe(true);
    expect(holds.filesAnnotated).toBe(full);
    expect(floorDefects(holds.defects, /FILES_FLOOR/), "a floor equal to the FULL count must hold on a subset run").toEqual([]);
    const fires = await at(full + 1);
    expect(floorDefects(fires.defects, /FILES_FLOOR regression/), "one above the FULL count must fire on a subset run").toHaveLength(1);
  });

  it("164.9.6 D-12: every corpus run logs ONE scope-reason line directly after its scope line, and returns it", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ subsetFiles: ["mini-gate.sql"], scopeReason: "1 of 3 changed file(s) are gate files" }, "scope-reason: 1 of 3 changed file(s) are gate files"],
      [{ subsetFiles: ["mini-migration.sql"], scopeReason: "r" }, "scope-reason: the runner fell back to FULL: no listed file is annotated: mini-migration.sql (derivation: r)"],
      [{}, "scope-reason: no derivation reason supplied (a direct invocation)"],
      [{ onlyFile: "mini-gate.sql" }, "scope-reason: a narrowed DIAGNOSTIC run (--file/--arm)"],
    ];
    for (const [opts, want] of cases) {
      const { r, lines } = await drive({ filesFloor: 0, armsFloor: 0, waivedCeiling: 9, ...opts });
      const scopeAt = lines.findIndex((l) => l.startsWith("scope: "));
      expect(scopeAt, JSON.stringify(opts)).toBeGreaterThan(-1);
      expect(lines[scopeAt + 1], JSON.stringify(opts)).toBe(want);
      expect(lines.filter((l) => l.startsWith("scope-reason:")), "exactly one per run").toHaveLength(1);
      expect((r as { scopeReasonLine?: string }).scopeReasonLine).toBe(want);
    }
  });

  it("the CLI can never hand a subset run a lowered floor: main's runCorpus call passes no floor, ceiling or lane runner", () => {
    const code = maskJsComments(readFileSync(RUNNER_PATH, "utf8"));
    const at = code.indexOf("\nasync function main(argv) {");
    expect(at, "main(argv) not found in the masked source").toBeGreaterThan(-1);
    const end = code.indexOf("\n}\n", at);
    expect(end).toBeGreaterThan(at);
    const mainBody = code.slice(at, end);
    const calls = mainBody.match(/runCorpus\(\{[^}]*\}\)/g) ?? [];
    // ⭐ 2026-10-03 (Phase 164.9.6 D-12): `scopeReason` joined the call — a
    // string the runner prints, never a floor, a ceiling or a lane runner.
    // ⭐ 2026-12-30: `progress` joined it — a print sink, one stderr line per finished file.
    expect(calls).toEqual([
      "runCorpus({ scopeDir, onlyFile, onlyArm, subsetFiles, scopeReason, progress: (s) => console.error(s) })",
    ]);
  });
});

// ---------------------------------------------------------------------------
// 164.9.6.1 (D-01) — LANE CONCURRENCY. `runCorpus` runs up to N gate files at
// once inside ONE process. These arms drive the real pool, verdict loop and
// summary block through an ASYNC stub lane runner, so no cluster is needed.
// The corpus is the self-test directory because it carries 12 annotated files:
// the fixture corpus carries ONE, and a file-level pool over one file can
// never have more than one lane in flight, so it could not tell 1 from 4.
// ⛔ Every serial-vs-parallel pair is awaited ONE AFTER THE OTHER, never under
// `Promise.all`: `laneTally` is module-level and read as a snapshot delta, so
// two overlapping runs would count each other's lanes (RESEARCH Pitfall 9).
// ---------------------------------------------------------------------------
describe("lane concurrency (164.9.6.1 D-01)", () => {
  const PROBE_ABSENT = { status: 0, output: "NOTICE:  LANE-PROBE: pg_cron absent", seconds: 0, measureFail: null, invoked: true };
  const FILES = scanCorpus(SELFTEST_DIR).annotatedFiles as string[];
  type Call = { leg: string; gateAbs: string; port?: number };
  type Defect = { kind: string; arm: string | null; file: string | null; detail: string };

  /**
   * An async stub lane whose delay DECREASES with the file's corpus index, so
   * LATER files finish FIRST — the adversarial completion order. It records
   * how many lanes are in flight and which ports they hold.
   */
  const makeStub = ({ rejectFile = null as string | null } = {}) => {
    const state = { inFlight: 0, maxInFlight: 0, calls: 0, ports: [] as unknown[], sharedPort: false, held: new Set<number>() };
    const lane = async ({ leg, gateAbs, port }: Call) => {
      state.calls += 1;
      state.ports.push(port);
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      if (typeof port === "number") {
        if (state.held.has(port)) state.sharedPort = true;
        state.held.add(port);
      }
      try {
        if (leg === "probe") return PROBE_ABSENT;
        const name = gateAbs.split("/").pop() as string;
        const idx = FILES.indexOf(name);
        if (rejectFile !== null && name === rejectFile) throw new Error(`stub lane rejected for ${name}`);
        await new Promise((res) => setTimeout(res, (FILES.length - idx) * 4));
        return { status: 0, output: "", seconds: 0, measureFail: null, invoked: true };
      } finally {
        state.inFlight -= 1;
        if (typeof port === "number") state.held.delete(port);
      }
    };
    return { lane, state };
  };

  // Paths into the run's mkdtemp root and slot numbers differ between any two
  // runs (and slots are claimed in a different order under concurrency), and
  // `lane-concurrency:` differs by construction — Test F asserts it alone.
  const normalise = (s: string) =>
    s.replace(/mutation-runner-[^/\s]+\/slot-\d+/g, "<slot>").replace(/\d+(\.\d+)?s\b/g, "<t>");
  const comparable = (lines: string[]) =>
    lines.filter((l) => !l.startsWith("per-arm lane time") && !l.startsWith("lane-concurrency: ")).map(normalise);
  const defectKeys = (ds: Defect[]) => ds.map((d) => `${d.kind}|${d.arm}|${d.file}|${normalise(d.detail)}`);

  const drive = async (concurrency: number, opts: { rejectFile?: string | null } = {}) => {
    const { lane, state } = makeStub(opts);
    const lines: string[] = [];
    const r = await runCorpus({
      scopeDir: SELFTEST_DIR,
      filesFloor: 0,
      armsFloor: 0,
      waivedCeiling: 99,
      laneRunner: lane,
      concurrency,
      log: (s: string) => lines.push(s),
    });
    return { r, lines, state };
  };

  it("AIM: the corpus carries at least 4 annotated files, so a 4-wide pool CAN have 4 in flight", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(4);
  });

  it("Test A (SS-3): output and the defect list are in CORPUS order at concurrency 4 even when later files finish first", async () => {
    // WHY: every ci.yml parse of the runner log and every per-file attribution
    // reads the lines in corpus order; a later file printing first would
    // misattribute its arms to the file above it.
    const serial = await drive(1);
    const parallel = await drive(4);
    expect(serial.r.defects.length, "AIM: the defect list must be non-empty, or its ORDER proves nothing").toBeGreaterThan(1);
    expect(new Set(serial.r.defects.map((d: Defect) => d.file)).size, "AIM: defects from several files").toBeGreaterThan(1);
    expect(comparable(parallel.lines)).toEqual(comparable(serial.lines));
    expect(defectKeys(parallel.r.defects)).toEqual(defectKeys(serial.r.defects));
  });

  it("Test B (SS-2): the two independent tallies and the biting count are equal at concurrency 1 and 4", async () => {
    // WHY: a tally that differs between serial and parallel runs is the
    // `absurdity` defect — arms claimed without a lane, or lanes no verdict
    // accounts for.
    const serial = await drive(1);
    const parallel = await drive(4);
    for (const field of ["armsExecuted", "laneInvocations", "bitingArms", "exitCode"] as const) {
      expect(parallel.r[field], field).toBe(serial.r[field]);
    }
    expect(parallel.r.laneLegs).toEqual(serial.r.laneLegs);
    expect(serial.r.armsExecuted, "AIM: the stub must have been driven for real arms").toBeGreaterThan(0);
  });

  it("Test C (D-01 pool bound): at concurrency 4 more than one and at most four lanes are in flight; at concurrency 1 exactly one", async () => {
    // WHY: concurrency is the whole speed-up (D-01); more than the cap would
    // oversubscribe a 4-vCPU runner and slow every lane.
    const serial = await drive(1);
    const parallel = await drive(4);
    expect(serial.state.maxInFlight).toBe(1);
    expect(parallel.state.maxInFlight).toBeGreaterThan(1);
    expect(parallel.state.maxInFlight).toBeLessThanOrEqual(4);
  });

  it("Test D (SS-4): every lane is handed a numeric port, and no two lanes in flight at once share one", async () => {
    // WHY: two lanes on one port is the measured TOCTOU flake class (RESEARCH
    // Pitfall 1) — an instrument collision reported as a corpus defect.
    const { state } = await drive(4);
    expect(state.calls).toBeGreaterThan(FILES.length);
    expect(state.ports.every((p) => Number.isInteger(p) && (p as number) > 0)).toBe(true);
    expect(state.sharedPort, "two in-flight lanes held the same port").toBe(false);
    expect(new Set(state.ports).size, "AIM: several workers, so several ports").toBeGreaterThan(1);
  });

  it("Test E (Pitfall 8): when one file's lane rejects, runCorpus rejects only after every other in-flight lane has settled", async () => {
    // WHY: the `finally` that removes the scratch root runs on that rejection;
    // reaching it with sibling lanes still running deletes their workdirs
    // mid-lane.
    const { lane, state } = makeStub({ rejectFile: FILES[0] });
    let inFlightAtRejection = -1;
    await expect(
      runCorpus({
        scopeDir: SELFTEST_DIR,
        filesFloor: 0,
        armsFloor: 0,
        waivedCeiling: 99,
        laneRunner: lane,
        concurrency: 4,
        log: () => {},
      }).catch((err: unknown) => {
        inFlightAtRejection = state.inFlight;
        throw err;
      }),
    ).rejects.toThrow(/stub lane rejected/);
    expect(state.maxInFlight, "AIM: siblings must have been in flight when the rejection happened").toBeGreaterThan(1);
    expect(inFlightAtRejection, "lanes still in flight when runCorpus rejected").toBe(0);
  });

  it("Test F (SS-5): exactly one lane-concurrency line, directly after scope-reason, naming the concurrency passed", async () => {
    // WHY: the line is the run's only statement of how it was scheduled; a
    // missing or duplicated line would leave a CI log unable to say so.
    for (const n of [1, 4]) {
      const { lines } = await drive(n);
      const at = lines.findIndex((l) => l.startsWith("lane-concurrency: "));
      expect(lines.filter((l) => l.startsWith("lane-concurrency: "))).toHaveLength(1);
      expect(lines[at - 1].startsWith("scope-reason: "), lines[at - 1]).toBe(true);
      expect(Number(/^lane-concurrency: (\d+)/.exec(lines[at])?.[1])).toBe(n);
    }
  });

  it("refuses a concurrency that is not a positive integer — a usage error, never a run of zero files", async () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      await expect(
        runCorpus({ scopeDir: SELFTEST_DIR, laneRunner: makeStub().lane, concurrency: bad, log: () => {} }),
      ).rejects.toThrow(/concurrency must be an integer >= 1/);
    }
  });
});
