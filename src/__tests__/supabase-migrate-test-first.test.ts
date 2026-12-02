/**
 * supabase-migrate TEST-FIRST WIRING PIN — Phase 164.8 plan 05.
 *
 * ⛔ THE DEFECT THIS FILE CATCHES. `supabase-migrate.yml` is the ONLY automatic
 * applier of DDL to PROD, and Phase 164.8 puts the shared TEST database in front of
 * it: `apply-test` applies the merged migrations to TEST first, and PROD's `apply`
 * runs only if that succeeded. Every part of that arrangement is one line away from
 * being nothing at all — `apply.needs` losing `apply-test`, `apply.if` losing the
 * result clause, `apply-test` GAINING a `needs: plan` (which would make the TEST
 * apply wait on a human-approved Production job), `apply-test.if` losing its ref
 * clause (so any branch could write to a database other people's CI uses), or the
 * verdict script exiting 0 on a skip (so a TEST apply that never ran reads as fine).
 * None of those change a test that only asserts the file parses.
 *
 * ⭐ EVERY PREDICATE HERE IS WRITTEN OVER ARBITRARY TEXT AND CALIBRATED ON A MUTATED
 * COPY. `calibrate()` asserts the mutant genuinely differs, asserts the predicate
 * holds on the real file, and asserts it FLIPS on the mutant. A predicate only ever
 * applied to the passing input is not evidence — it can be satisfied by a function
 * that matches anything.
 *
 * ⭐ AND THE TWO DECIDING SCRIPTS ARE EXECUTED, NOT GREPPED. The verdict job's script
 * is EXTRACTED out of the YAML and RUN three times, with `APPLY_TEST_RESULT` set to
 * each of `success` / `skipped` / `failure`, asserting exit status and the causes it
 * names; the ref guard's script is RUN with an off-main `GITHUB_REF`. A grep pin goes
 * green the moment someone keeps the strings and guts the logic, which is the likelier
 * regression (`src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` is the
 * precedent, and `src/__tests__/test-restore-workflow-wiring.test.ts` the sibling).
 *
 * ⚠️ THE HELPERS BELOW ARE COPIED from `src/__tests__/test-restore-workflow-wiring.test.ts`
 * rather than imported. The repo's workflow-wiring tests are deliberately
 * self-contained files: a shared helper module that only wiring tests import buys
 * nothing and couples two pins that must be able to fail independently.
 */
import { describe, expect, it } from "vitest";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const WF_PATH = ".github/workflows/supabase-migrate.yml";
// 2026-09-26, Phase 164.9.4: CI_PATH / CI (ci.yml) were removed here. Their only reader
// was the cross-file mutex trio, whose reference is now RESTORE.
const RESTORE_PATH = ".github/workflows/test-restore-from-baseline.yml";
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const WF = read(WF_PATH);
const RESTORE = read(RESTORE_PATH);

const GUARD_JOB = "dispatch-ref-guard";
const TEST_JOB = "apply-test";
const VERDICT_JOB = "apply-test-verdict";
const DIVERGENCE_JOB = "prod-credential-divergence-verdict";
const REDUMP_DUMP_JOB = "redump-dump";
const REDUMP_PUSH_JOB = "redump-push";
const APPLY_JOB = "apply";

/**
 * The acquire / release steps, from their `- name:` line (6-space step indent) to the
 * next sibling step or comment at that indent — the SAME regex shape
 * `critical-regressions.test.ts` and `test-restore-workflow-wiring.test.ts` use, so
 * the three files cannot disagree about what "the step" is.
 */
const ACQUIRE_RE =
  /^ {6}- name: Acquire shared-test-db mutex\n[\s\S]*?(?=\n {6}[-#])/m;
const RELEASE_RE =
  /^ {6}- name: Release shared-test-db mutex \(best effort\)\n[\s\S]*?(?=\n {6}[-#]|\n {2}\S)/m;
/** The line the byte-identical suffix begins at. Everything before it is ours. */
const SUFFIX_ANCHOR = "          if ! command -v psql";

// ---------------------------------------------------------------------------
// Predicates. Every one takes TEXT, so each can be run against a mutant.
// ---------------------------------------------------------------------------

/** A job's block, header line included, up to the next 2-space job key. */
/**
 * The stretch of a verdict's output that belongs to ONE numbered cause.
 *
 * ⛔ PHASE 164.8.2 CLASS SWEEP. Both call sites were written as a raw narrowing over
 * `indexOf` results. A cause the verdict stopped printing yields -1, which does not
 * throw — it counts from the END — so `"(3)" onwards` became the LAST CHARACTER of the
 * output and `.toContain(...)` then failed for an unreadable reason, while the
 * `(1)`→`(2)` form silently narrowed to an empty or reversed span. Naming the missing
 * marker is the difference between a diagnosis and a puzzle.
 */
function causeSpan(out: string, from: string, to?: string): string {
  const a = out.indexOf(from);
  if (a < 0) {
    throw new Error(
      `the verdict output does not contain the marker ${from}:\n${out}`,
    );
  }
  if (to === undefined) return out.slice(a);
  const b = out.indexOf(to, a);
  if (b < 0) {
    throw new Error(
      `the verdict output has ${from} but no ${to} after it:\n${out}`,
    );
  }
  return out.slice(a, b);
}

function jobBlock(text: string, job: string): string {
  const head = `\n  ${job}:\n`;
  const start = text.indexOf(head);
  if (start < 0) return "";
  const after = text.slice(start + head.length);
  /**
   * ⛔ BOTH HALVES, BOTH FILES (Phase 164.8.2 round-2 review, 2026-09-18). This regex
   * used to be `/\n {2}[A-Za-z_][\w-]*:\n/` — the PRE-FIX form. WR-05 widened it in
   * `critical-regressions.test.ts` and nowhere else, which is verbatim the half-class
   * fix this phase's own standard forbids ("IN-03 fixed one copy of one half, which is
   * how this became a half-class fix. Both halves, both files, throw now.").
   * MEASURED: give a successor job key a trailing comment — valid YAML — and the bare
   * form stops matching, the slice falls through to EOF, and `jobBlock` silently
   * returns the following jobs as part of this one. `[^\S\n]*` admits trailing
   * horizontal whitespace and `(#[^\n]*)?` a trailing comment.
   */
  const NEXT_JOB_RE = /\n {2}[A-Za-z_][\w-]*:[^\S\n]*(#[^\n]*)?\n/;
  /** Deliberately weaker: ANY 2-space key. The gap between the two is what throws. */
  const ANY_JOB_KEY_RE = /\n {2}[A-Za-z_][\w-]*:/;
  const next = after.match(NEXT_JOB_RE);
  const loose = after.match(ANY_JOB_KEY_RE);
  // An unrecognised successor is indistinguishable, in the return value, from this job
  // genuinely being the last one: both give a slice running past a boundary nobody
  // chose. Fall back ONLY for the second. Compare POSITIONS — "is there a bound?" is
  // the wrong question; "is the FIRST key after this job the one we bounded on?" is the
  // right one. The failure mode of the old code was a PASS.
  if (loose && (!next || (loose.index ?? 0) < (next.index ?? 0))) {
    throw new Error(
      `jobBlock(${job}): a top-level key FOLLOWS it ` +
        `(${JSON.stringify(after.slice(loose.index ?? 0, (loose.index ?? 0) + 60))}) ` +
        "but NEXT_JOB_RE did not match it, so this slice would silently run past it — " +
        "the unbounded shape IN-04 was raised to remove. Widen NEXT_JOB_RE.",
    );
  }
  return head + (next ? after.slice(0, next.index) : after);
}

/** Non-comment lines of a block. A commented-out fence is not a fence. */
function liveLines(block: string): string[] {
  return block.split("\n").filter((l) => !/^\s*#/.test(l));
}

/** How many LIVE lines of the block are exactly this (trimmed) text. */
function liveLineCount(block: string, exact: string): number {
  return liveLines(block).filter((l) => l.trim() === exact).length;
}

/**
 * The line index of a command that must be EXECUTED, not merely mentioned. Matches a
 * flow-scalar `run: <cmd>` and a `<cmd>` line inside a block scalar, by EXACT trimmed
 * equality — so a longer command line never satisfies a pin on a shorter one.
 */
function liveCommandIndex(block: string, cmd: string): number {
  const lines = block.split("\n");
  return lines.findIndex(
    (l) => !/^\s*#/.test(l) && (l.trim() === cmd || l.trim() === `run: ${cmd}`),
  );
}

/** The line index of a step's `- name:` line within the block. */
function stepIndex(block: string, name: string): number {
  return block.split("\n").findIndex((l) => l.trim() === `- name: ${name}`);
}

/** The line index of the first LIVE line whose trimmed text contains `needle`. */
function liveIndexContaining(block: string, needle: string): number {
  const lines = block.split("\n");
  return lines.findIndex((l) => !/^\s*#/.test(l) && l.includes(needle));
}

/**
 * The two CLI lines `apply-test` decides on. Both now TEE their output: the affirmative
 * "the push applied what the plan planned" check below is a COMPARISON, and it needs
 * both halves on disk. Written as ordinary single-quoted strings, so `${dsn}` and
 * `${RUNNER_TEMP}` are the SHELL's expansions and not TypeScript's.
 */
const DRY_RUN_CMD =
  'supabase db push --include-all --dry-run --db-url "${dsn}" 2>&1 | tee "${RUNNER_TEMP}/test-dry-run.txt"';
const PUSH_CMD =
  'supabase db push --include-all --db-url "${dsn}" 2>&1 | tee "${RUNNER_TEMP}/test-push.txt"';

/**
 * The C-0331-twin reverted-grep condition and the echo that opens its branch.
 * Moved 2026-09-09 for Phase 164.8.2 WR-04: `-Eiq` → `-aEiq` (`-a` is mandatory
 * repo-wide on a NEGATIVE check; see the EXECUTED NUL-fixture arm below).
 */
const REVERTED_IF =
  "if grep -aEiq '(^|[[:space:]|])reverted([[:space:]|]|$)' \"${RUNNER_TEMP}/test-migration-list.txt\"; then";
const REVERTED_ECHO =
  '            echo "::error::Reverted migrations detected after db push to TEST — see list above (C-0331 twin)"';

/**
 * Does the reverted-grep's branch still END THE JOB? A branch reduced to an `echo`
 * keeps every string a substring pin looks for and changes the ground truth into a log
 * line. Scans LIVE lines only, from the condition to its closing `fi`.
 */
function revertedBranchExits(block: string): boolean {
  const lines = liveLines(block).map((l) => l.trim());
  const start = lines.indexOf(REVERTED_IF);
  if (start < 0) return false;
  const end = lines.findIndex((l, i) => i > start && l === "fi");
  if (end < 0) return false;
  return lines.slice(start + 1, end).includes("exit 1");
}

/**
 * Replace `from` with `to` INSIDE one job's block only.
 *
 * ⚠️ A bare `text.replace(...)` rewrites the FIRST occurrence in the file, and several
 * of these lines now appear in more than one job — `needs: [plan, apply-test]` is on
 * both `apply` and the divergence verdict, and `APPLY_TEST_RESULT: ${{ ... }}` on both
 * verdicts. A mutant that lands in the wrong job leaves the pinned job untouched, and
 * `calibrate()` then reports the predicate as unable to fail. Which it did, twice.
 */
function mutateInJob(
  text: string,
  job: string,
  from: string,
  to: string,
): string {
  const block = jobBlock(text, job);
  if (block === "" || !block.includes(from)) return text;
  const mutated = block.replace(from, to);
  return text.replace(block, () => mutated);
}

/** A step's text from its `- name:` line up to (not including) its `run:` line. */
function stepHead(text: string, name: string): string {
  const start = text.indexOf(`- name: ${name}`);
  if (start < 0) return "";
  const rest = text.slice(start);
  const m = rest.match(/\n\s*run:/);
  return m ? rest.slice(0, m.index) : "";
}

/**
 * Every shape that could turn a failure into a pass, reported BY NAME.
 *
 * ⛔ IT IS NO LONGER A SUPERSET — corrected 2026-09-09, Phase 164.8.2 (WR-06). This
 * comment used to read "A superset of the list `test-restore-workflow-wiring.test.ts`
 * scans with", and that sentence was the record of a HALF-DONE widening: this copy
 * went to nine in Phase 164.8 and the other copies stayed on five, so the destructive
 * workflow — the one whose run cannot be undone — was scanned by the WEAKER list.
 * As of Phase 164.8.2 there are THREE EQUAL COPIES:
 *   - `src/__tests__/test-restore-workflow-wiring.test.ts` (which additionally carries
 *     an exact-set `2>/dev/null` allowlist, because that workflow has five justified
 *     sites and this one's all sit inside the sliced-out mutex copies),
 *   - `src/__tests__/prod-prober-wiring.test.ts` (the ORIGIN of the idiom).
 * ⭐ THE RULE: keep the three level BY HAND; no shared helper (Phase 164.8 Plan 05
 * Task 2, re-affirmed as CONTEXT Area 3 LOCKED for Phase 164.8.2). Restated rather
 * than imported for the self-containment reason in this file's header. The length pin
 * in each of the three is what turns a one-sided widening into three red files.
 *
 * ⚠️ THE LAST FOUR WERE ADDED because the first five were not a class, they were five
 * spellings of a class, and the ones missing were the ones that fit this workflow:
 *   - `|| :`            a drop-in for the banned `|| true`, and shorter to type.
 *   - `2>/dev/null`     the exact shape that would swallow the marker step's psql
 *                       stderr — the step whose stderr IS the evidence that the
 *                       database could not be identified.
 *   - `set +o pipefail` re-enables the "a piped CLI's exit status is discarded" bug
 *                       that `set -euo pipefail` exists here to prevent; every apply
 *                       in this job now runs through a `| tee`.
 *   - `|| exit 0`       an explicit "and if that failed, succeed anyway".
 */
const SOFTENING_TOKENS = [
  "continue-on-error",
  "|| true",
  "exit 0",
  "::warning",
  "set +e",
  "|| :",
  "2>/dev/null",
  "set +o pipefail",
  "|| exit 0",
];

/**
 * The `apply-test:` job with the two ci.yml-copied mutex steps sliced out.
 *
 * ⚠️ THE ACQUIRE STEP IS EXCLUDED TOO, not just the release step, and that is FORCED
 * rather than convenient: this job is required to carry a BYTE-IDENTICAL copy of
 * ci.yml's acquire suffix, and that suffix legitimately contains `exit 0` (the
 * successful acquire), `|| true` (the bounded census) and `::warning` (the retried
 * session fault). Scanning it would make the two requirements contradict. Nothing
 * hides in the excluded region: the byte-identity pin below governs the suffix
 * exactly, and a separate assertion pins that OUR prefix carries no zero-status exit.
 */
function scannableTestJob(text: string): string {
  return jobBlock(text, TEST_JOB)
    .replace(ACQUIRE_RE, "")
    .replace(RELEASE_RE, "");
}

/**
 * ⚠️ THE CORPUS IS ALL FOUR JOBS PHASE 164.8 ADDED, not `apply-test` alone.
 * `continue-on-error: true` at JOB level turns that job's conclusion into `success`,
 * and the two jobs it would be most damaging on were both outside the old corpus:
 * `apply-test-verdict`, whose ENTIRE PURPOSE is to be red, and
 * `prod-credential-divergence-verdict`, likewise. A softened verdict is worse than no
 * verdict — it reports GREEN on exactly the state it was built to name.
 *
 * The acquire/release exclusions stay scoped to `apply-test`, because it is the only
 * job that carries the byte-identical ci.yml copies whose legitimate `exit 0` /
 * `|| true` / `::warning` the exclusion exists for.
 *
 * ⛔ WIDENED 2026-09-26 (Phase 164.9.5): six jobs — the two redump jobs joined, because a
 * softened redump job reports green on a refusal. Every refusal `redump-dump` raises
 * (secret-shaped text, a gitleaks finding, a truncated dump) exists to be RED before a dump
 * reaches a public PR, and `redump-pr`'s bot-branch refusal exists to be RED before a human
 * commit is force-pushed away. The "all four jobs" heading above is kept as lineage.
 *
 * ⛔ CORRECTED 2026-11-27 (Phase 258): the write job is now `redump-push`, which pushes one bot
 * commit straight to main with no PR. Its refusals (a refused push with main unmoved, three
 * refused pushes, any compose refusal) exist to be RED before anything reaches `main`, so the
 * roster still scans it. The bot-branch refusal named above is gone with the bot branch.
 */
const SCANNED_JOBS = [
  GUARD_JOB,
  TEST_JOB,
  VERDICT_JOB,
  DIVERGENCE_JOB,
  REDUMP_DUMP_JOB,
  REDUMP_PUSH_JOB,
] as const;

function scannableJob(text: string, job: string): string {
  return job === TEST_JOB ? scannableTestJob(text) : jobBlock(text, job);
}

function softeningOffenders(text: string): string[] {
  const offenders: string[] = [];
  for (const job of SCANNED_JOBS) {
    const block = scannableJob(text, job);
    if (block === "") {
      // An absent job scans clean, which is how a corpus quietly becomes empty.
      offenders.push(
        `${job}: JOB IS MISSING (renamed or deleted — the scan over it proved nothing)`,
      );
      continue;
    }
    const live = liveLines(block).join("\n");
    for (const token of SOFTENING_TOKENS) {
      if (live.includes(token)) offenders.push(`${job}: ${token}`);
    }
  }
  return offenders;
}

// ---------------------------------------------------------------------------
// Calibration harness.
// ---------------------------------------------------------------------------
function calibrate(
  label: string,
  mutate: (s: string) => string,
  predicate: (s: string) => boolean,
  text: string = WF,
): void {
  const mutant = mutate(text);
  expect(
    mutant,
    `CALIBRATION ${label}: the mutation produced an identical string, so the twin proves nothing`,
  ).not.toBe(text);
  expect(
    predicate(text),
    `${label}: the predicate is FALSE on the real file`,
  ).toBe(true);
  expect(
    predicate(mutant),
    `CALIBRATION ${label}: the predicate did NOT flip on the mutant — it cannot fail, so it is not evidence`,
  ).toBe(false);
}

// ---------------------------------------------------------------------------
// Extraction of a step's shell script, for the steps this file EXECUTES.
// ---------------------------------------------------------------------------
function extractRunScript(yml: string, stepName: string): string {
  const lines = yml.split("\n");
  const start = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (start === -1) {
    throw new Error(
      `${WF_PATH} has no step named "${stepName}". This file EXECUTES that step's script ` +
        `rather than grepping it, so a rename makes extraction throw instead of silently ` +
        `passing over nothing. If it was renamed, update the constant here; if it was ` +
        `deleted, say so out loud.`,
    );
  }
  const runIdx = lines.findIndex((l, i) => i > start && l.trim() === "run: |");
  if (runIdx === -1) throw new Error(`step "${stepName}" has no "run: |" body`);
  const indent = lines[runIdx].length - lines[runIdx].trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(runIdx + 1)) {
    if (line.trim() === "") {
      body.push("");
      continue;
    }
    if (line.length - line.trimStart().length <= indent) break;
    body.push(line.slice(indent + 2));
  }
  return `${body.join("\n")}\n`;
}

/**
 * Run a shell script with an injected env, in a throwaway cwd.
 *
 * `opts.stubs` writes executables into a directory PREPENDED to PATH, so a step that
 * shells out to `psql` or `supabase` can be EXECUTED here rather than grepped. It also
 * carries a stub for `timeout`: that is GNU coreutils and is absent on macOS, and
 * without it every marker scenario would fail on a developer's laptop for a reason
 * that has nothing to do with the property under test while passing on ubuntu CI.
 *
 * `opts.unset` DELETES keys from the inherited environment — the only way to test an
 * "the secret is not configured at all" branch, which is different from "" and is the
 * state a fresh clone is actually in.
 *
 * `opts.files` writes fixture files before the run. A relative key lands in the
 * throwaway dir (which is also `RUNNER_TEMP` for these runs); an absolute key is
 * written as given, for the PROD step's hard-coded `/tmp/...` paths.
 */
function runScript(
  script: string,
  env: Record<string, string>,
  opts: {
    stubs?: Record<string, string>;
    unset?: readonly string[];
    // A `Uint8Array` value is written VERBATIM. The WR-04 arm needs a fixture whose
    // NUL is a real 0x00 byte and not an escape the fixture merely spells, so it hands
    // this a `Buffer` — the whole property under test is what a byte does to `grep`.
    files?: Record<string, string | Uint8Array>;
    // Phase 248 (SQLG-04). The throwaway dir becomes a git repository whose history is
    // the PUSHED RANGE: `before` is committed first (its sha is `PUSH_BEFORE_SHA`), then
    // `after` is written, each `remove` path is `git rm`-ed, and a second commit lands
    // (`--allow-empty`). It is initialised BEFORE any stub, fixture or step.sh is written,
    // so none of those can enter a commit.
    // `earlier` (Phase 248, CR-01) is committed BEFORE `before`, so a file can already have
    // two commits on the ref when the pushed range starts.
    repo?: {
      earlier?: Record<string, string>;
      before: Record<string, string>;
      after?: Record<string, string>;
      remove?: readonly string[];
    };
  } = {},
): { status: number; out: string; githubOutput: string } {
  const dir = mkdtempSync(join(tmpdir(), "sm-test-first-"));
  try {
    let repoBefore = "";
    if (opts.repo) {
      const git = (args: string[]): string => {
        const r = spawnSync(
          "git",
          [
            "-c",
            "user.name=sm-test",
            "-c",
            "user.email=sm-test@invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "maintenance.auto=false",
            ...args,
          ],
          {
            cwd: dir,
            encoding: "utf8",
            env: { PATH: process.env.PATH ?? "", HOME: dir } as unknown as NodeJS.ProcessEnv,
          },
        );
        if (r.status !== 0) {
          throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
        }
        return r.stdout.trim();
      };
      const writeAll = (files: Record<string, string>): void => {
        for (const [rel, body] of Object.entries(files)) {
          mkdirSync(join(dir, rel, ".."), { recursive: true });
          writeFileSync(join(dir, rel), body);
        }
      };
      git(["init", "-q"]);
      if (opts.repo.earlier) {
        writeAll(opts.repo.earlier);
        git(["add", "--", ...Object.keys(opts.repo.earlier)]);
        git(["commit", "-q", "--allow-empty", "-m", "earlier"]);
      }
      writeAll(opts.repo.before);
      git(["add", "--", ...Object.keys(opts.repo.before)]);
      git(["commit", "-q", "--allow-empty", "-m", "before"]);
      repoBefore = git(["rev-parse", "HEAD"]);
      writeAll(opts.repo.after ?? {});
      const afterPaths = Object.keys(opts.repo.after ?? {});
      if (afterPaths.length > 0) git(["add", "--", ...afterPaths]);
      for (const gone of opts.repo.remove ?? []) git(["rm", "-q", "--", gone]);
      git(["commit", "-q", "--allow-empty", "-m", "after"]);
    }
    const binDir = join(dir, "bin");
    mkdirSync(binDir);
    for (const [name, body] of Object.entries(opts.stubs ?? {})) {
      const stub = join(binDir, name);
      writeFileSync(stub, body);
      chmodSync(stub, 0o755);
    }
    for (const [name, body] of Object.entries(opts.files ?? {})) {
      writeFileSync(name.startsWith("/") ? name : join(dir, name), body);
    }
    const path = join(dir, "step.sh");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    // `...process.env` first, then the injection — the sibling wiring test's idiom.
    // The injected keys always win, and `GITHUB_REF` / `APPLY_TEST_RESULT` are not
    // set in a local vitest run, so the scenarios are decided by the injection alone.
    const merged: Record<string, string | undefined> = {
      ...process.env,
    };
    // Hermetic push inputs: a runner's own PUSH_BEFORE_SHA / PUSH_FORCED must never
    // decide a scenario, so they are dropped and only the scenario or `opts.repo` sets them.
    delete merged.PUSH_BEFORE_SHA;
    delete merged.PUSH_FORCED;
    if (opts.repo) {
      merged.PUSH_BEFORE_SHA = repoBefore;
      merged.PUSH_FORCED = "false";
    }
    Object.assign(merged, env);
    for (const key of opts.unset ?? []) delete merged[key];
    merged.PATH = `${binDir}:${process.env.PATH ?? ""}`;
    // The throwaway dir IS `RUNNER_TEMP` for these runs, so a relative `opts.files`
    // key and a `${RUNNER_TEMP}/...` path in the step resolve to the same file. Set
    // last: it is infrastructure, not a scenario knob.
    merged.RUNNER_TEMP = dir;
    // [164.8.4] GITHUB_WORKSPACE, same category as RUNNER_TEMP above and set for
    // the same reason: since this phase the marker and acquire steps reference the
    // shared redaction as `sed -E -f "${GITHUB_WORKSPACE}/scripts/redact-psql-stderr.sed"`.
    // Unset, that operand truncates, sed exits non-zero and `set -euo pipefail` kills
    // the step BEFORE its own "could not be read" diagnosis — so the harness would be
    // measuring a missing env var, not the refusal it exists to observe. A real
    // Actions runner always sets it. Same fix as test-restore-workflow-wiring.test.ts.
    merged.GITHUB_WORKSPACE = ROOT;
    // Phase 248: always an empty file in the throwaway dir, returned as `githubOutput`.
    // Infrastructure like RUNNER_TEMP: on Actions the vitest step's own GITHUB_OUTPUT
    // would otherwise be appended to by the step under test.
    const outputPath = join(dir, "github-output.txt");
    writeFileSync(outputPath, "");
    merged.GITHUB_OUTPUT = outputPath;
    const r = spawnSync("bash", [path], {
      cwd: dir,
      encoding: "utf8",
      env: merged as NodeJS.ProcessEnv,
    });
    return {
      status: r.status ?? -1,
      out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
      githubOutput: readFileSync(outputPath, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `timeout <n> cmd...` → `cmd...`. See the note on `runScript`. */
const TIMEOUT_STUB = '#!/usr/bin/env bash\nshift\nexec "$@"\n';

const VERDICT_STEP = "Judge the TEST apply";
const GUARD_STEP = "Explain why nothing ran, and fail";
const CRED_STEP = "Assert TEST credential is configured";
const DERIVE_STEP =
  "Derive the session-mode TEST DSN (once, for every step below)";
const MARKER_STEP = "Which database am I on";
const TEST_PUSH_STEP = "Push migrations to TEST";
const PROD_PUSH_STEP = "Push migrations to production";
const DIVERGENCE_STEP = "Refuse an all-green run that left TEST ahead of PROD";
const TEST_SECRET = "TEST_SUPABASE_DB_URL";

/**
 * ⚠️ Each EXECUTED test spawns a dozen or so short-lived `bash` processes (a scenario
 * plus its calibration mutants), and vitest's 5 s default is measured against a box
 * that may be running the whole suite in parallel shards. Raised for the executing
 * tests ONLY: the text-predicate tests stay on the default, so a genuine hang there
 * still surfaces fast.
 */
const EXEC_TEST_TIMEOUT_MS = 60_000;

describe("164.8-05 — supabase-migrate.yml applies TEST first and gates PROD on it", () => {
  describe("apply-test: the job that puts a real Postgres in front of production", () => {
    it("declares environment: Test exactly once, as a LIVE line", () => {
      expect(liveLineCount(jobBlock(WF, TEST_JOB), "environment: Test")).toBe(
        1,
      );
      calibrate(
        "apply-test declares environment: Test",
        (s) =>
          s.replace("    environment: Test\n", "    # environment: Test\n"),
        (s) => liveLineCount(jobBlock(s, TEST_JOB), "environment: Test") === 1,
      );
    });

    it("has NO needs: line — it must not wait on the human-gated Production plan job", () => {
      const live = liveLines(jobBlock(WF, TEST_JOB));
      const needs = live.filter((l) => /^ {4}needs:/.test(l));
      expect(
        needs,
        "apply-test GAINED a needs: line. `plan` is bound to the Production environment, " +
          "which carries required_reviewers since 2026-09-08, so a needs: plan here would " +
          "make the TEST apply wait for a human approval of a PROD job — inverting the whole " +
          "point of the phase, which is that the reviewer sees apply-test GREEN before " +
          "approving PROD.",
      ).toEqual([]);
      calibrate(
        "apply-test carries no needs:",
        (s) =>
          s.replace(
            "  apply-test:\n    if:",
            "  apply-test:\n    needs: plan\n    if:",
          ),
        (s) =>
          liveLines(jobBlock(s, TEST_JOB)).filter((l) => /^ {4}needs:/.test(l))
            .length === 0,
      );
    });

    it("declares timeout-minutes: 90 as a LIVE line (runbook section 2: sleep 6000s > TTL)", () => {
      expect(liveLineCount(jobBlock(WF, TEST_JOB), "timeout-minutes: 90")).toBe(
        1,
      );
      calibrate(
        "apply-test timeout-minutes: 90",
        (s) =>
          s.replace(
            "    environment: Test\n    timeout-minutes: 90\n",
            "    environment: Test\n    timeout-minutes: 120\n",
          ),
        (s) =>
          liveLineCount(jobBlock(s, TEST_JOB), "timeout-minutes: 90") === 1,
      );
    });
  });

  describe("apply-test: the structural preconditions of the pushed-range read (Phase 248, SQLG-04)", () => {
    /**
     * WHY THESE PINS EXIST. The zero-applied refusal's `no-version-changed` tolerance
     * rests on `scripts/pushed-migration-files.mjs`, which needs (1) a FULL clone, because
     * a depth-1 checkout lacks `github.event.before` and every push would refuse, (2) node
     * on the runner at the SHA-pinned version this file already uses, (3) the step id the
     * job outputs read, (4) the two job outputs the PROD apply gates on, and (5) the event
     * fields entering the script by `env:` only, never interpolated into `run:`. Each is a
     * one-line edit away from either a refuse-everything push (1, 2) or a silent loss of
     * the proof set (3, 4), or a script-injection sink (5).
     */
    const SETUP_NODE_PIN =
      "- uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1  # v7.1.0";

    const checkoutBlock = (text: string): string => {
      const block = jobBlock(text, TEST_JOB);
      const i = block.indexOf("      - uses: actions/checkout@");
      if (i < 0) return "";
      const rest = block.slice(i);
      const next = rest.slice(1).search(/\n {6}- /);
      return next < 0 ? rest : rest.slice(0, next + 1);
    };

    it("the checkout is a full clone: persist-credentials false AND fetch-depth 0", () => {
      const has = (t: string): boolean => {
        const live = liveLines(checkoutBlock(t)).map((l) => l.trim());
        return (
          live.includes("persist-credentials: false") &&
          live.includes("fetch-depth: 0")
        );
      };
      expect(
        has(WF),
        "apply-test's checkout lost fetch-depth: 0 (or persist-credentials: false). A depth-1 " +
          "clone has no github.event.before, so pushRangeFiles refuses and EVERY push run refuses.",
      ).toBe(true);
      calibrate(
        "apply-test's checkout carries fetch-depth: 0",
        (t) => mutateInJob(t, TEST_JOB, "          fetch-depth: 0\n", ""),
        has,
      );
    });

    it("node 22 is set up by the SHA-pinned action BEFORE the push step", () => {
      const ok = (t: string): boolean => {
        const block = jobBlock(t, TEST_JOB);
        const lines = block.split("\n");
        const i = lines.findIndex(
          (l) => !/^\s*#/.test(l) && l.trim() === SETUP_NODE_PIN,
        );
        if (i < 0) return false;
        const push = stepIndex(block, TEST_PUSH_STEP);
        return (
          lines[i + 1]?.trim() === "with:" &&
          lines[i + 2]?.trim() === "node-version: 22" &&
          push > i
        );
      };
      expect(
        ok(WF),
        "apply-test lost its SHA-pinned setup-node (node-version 22) ahead of the push step; " +
          "scripts/pushed-migration-files.mjs could not run and every push would refuse.",
      ).toBe(true);
      calibrate(
        "apply-test sets up node 22 before the push step",
        (t) =>
          mutateInJob(
            t,
            TEST_JOB,
            `      ${SETUP_NODE_PIN}\n        with:\n          node-version: 22\n`,
            "",
          ),
        ok,
      );
    });

    it("the push step's id is push-test, on the line directly after its name", () => {
      const ok = (t: string): boolean => {
        const lines = jobBlock(t, TEST_JOB).split("\n");
        const i = lines.findIndex((l) => l.trim() === `- name: ${TEST_PUSH_STEP}`);
        return i >= 0 && lines[i + 1]?.trim() === "id: push-test";
      };
      expect(
        ok(WF),
        "the push step lost `id: push-test` on the line after its name; the job outputs read nothing.",
      ).toBe(true);
      calibrate(
        "the push step carries id: push-test",
        (t) => mutateInJob(t, TEST_JOB, "        id: push-test\n", ""),
        ok,
      );
    });

    it("apply-test publishes proven_versions and noop_verdict from steps.push-test", () => {
      const PROVEN =
        "proven_versions: ${{ steps.push-test.outputs.proven_versions }}";
      const NOOP = "noop_verdict: ${{ steps.push-test.outputs.noop_verdict }}";
      const has = (needle: string) => (t: string): boolean =>
        liveLineCount(jobBlock(t, TEST_JOB), needle) === 1;
      expect(
        has(PROVEN)(WF) && has(NOOP)(WF),
        "apply-test no longer publishes proven_versions / noop_verdict from steps.push-test.",
      ).toBe(true);
      calibrate(
        "apply-test outputs proven_versions",
        (t) => mutateInJob(t, TEST_JOB, PROVEN, "proven_versions: ''"),
        has(PROVEN),
      );
      calibrate(
        "apply-test outputs noop_verdict",
        (t) => mutateInJob(t, TEST_JOB, NOOP, "noop_verdict: ''"),
        has(NOOP),
      );
    });

    it("PUSH_BEFORE_SHA / PUSH_FORCED enter by env only, and the run script holds no ${{", () => {
      const BEFORE = "PUSH_BEFORE_SHA: ${{ github.event.before }}";
      const FORCED = "PUSH_FORCED: ${{ github.event.forced }}";
      const envOk = (t: string): boolean => {
        const head = stepHead(t, TEST_PUSH_STEP);
        return head.includes(BEFORE) && head.includes(FORCED);
      };
      expect(
        envOk(WF),
        "the push step lost PUSH_BEFORE_SHA / PUSH_FORCED in env.",
      ).toBe(true);
      calibrate(
        "the push step passes PUSH_BEFORE_SHA through env",
        (t) => t.replace(`          ${BEFORE}\n`, ""),
        envOk,
      );
      calibrate(
        "the push step passes PUSH_FORCED through env",
        (t) => t.replace(`          ${FORCED}\n`, ""),
        envOk,
      );
      const noInline = (t: string): boolean =>
        !extractRunScript(t, TEST_PUSH_STEP).includes("${{");
      calibrate(
        "the push step's run script holds no inline event expression",
        (t) =>
          t.replace(
            'node "${GITHUB_WORKSPACE}/scripts/pushed-migration-files.mjs"',
            'PUSH_BEFORE_SHA=${{ github.event.before }} node "${GITHUB_WORKSPACE}/scripts/pushed-migration-files.mjs"',
          ),
        noInline,
      );
      expect(
        softeningOffenders(WF),
        "the new apply-test code carries a softening token",
      ).toEqual([]);
    });
  });

  describe("B3 — no ref but main may reach shared TEST through this workflow", () => {
    const TEST_IF =
      "if: github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'";
    const GUARD_IF =
      "if: github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main'";

    it("apply-test carries the ref-guard if:, line-exact", () => {
      expect(liveLineCount(jobBlock(WF, TEST_JOB), TEST_IF)).toBe(1);
      calibrate(
        "apply-test if: keeps the || ref clause",
        (s) =>
          s.replace(TEST_IF, "if: github.event_name != 'workflow_dispatch'"),
        (s) => liveLineCount(jobBlock(s, TEST_JOB), TEST_IF) === 1,
      );
      calibrate(
        "apply-test if: is present at all",
        (s) => s.replace(`    ${TEST_IF}\n`, ""),
        (s) => liveLineCount(jobBlock(s, TEST_JOB), TEST_IF) === 1,
      );
    });

    it("dispatch-ref-guard carries the exact inverse if:, line-exact", () => {
      expect(liveLineCount(jobBlock(WF, GUARD_JOB), GUARD_IF)).toBe(1);
      calibrate(
        "dispatch-ref-guard if: is line-exact",
        (s) => s.replace(GUARD_IF, "if: github.ref != 'refs/heads/main'"),
        (s) => liveLineCount(jobBlock(s, GUARD_JOB), GUARD_IF) === 1,
      );
    });

    /**
     * The job's own `if:` line, READ OUT OF THE YAML. Empty string when the job has
     * none — which fails every assertion below rather than passing vacuously.
     */
    function jobIf(text: string, job: string): string {
      return (
        liveLines(jobBlock(text, job))
          .find((l) => /^ {4}if:/.test(l))
          ?.trim() ?? ""
      );
    }

    it("the two if: lines are each other's negation on BOTH predicates", () => {
      // ⚠️ THIS BLOCK USED TO ASSERT OVER `GUARD_IF` / `TEST_IF` — the two string
      // constants declared 25 lines above. Six assertions, none of which read
      // `supabase-migrate.yml`, so the whole `it` was true for ANY content of that
      // file, including a deleted job. It was kept rather than deleted (the two `it`s
      // above do bind the constants line-exactly, so deletion would lose nothing but
      // the STATEMENT) and rewritten to read the file: the property here is not "these
      // two constants are inverses", it is "no event can run BOTH jobs and no dispatch
      // can run NEITHER", and that is a property of the workflow.
      const guardIf = jobIf(WF, GUARD_JOB);
      const testIf = jobIf(WF, TEST_JOB);
      expect(guardIf, `${GUARD_JOB} has no if: line in ${WF_PATH}`).not.toBe(
        "",
      );
      expect(testIf, `${TEST_JOB} has no if: line in ${WF_PATH}`).not.toBe("");

      // The extracted text must still BE the pinned constants; otherwise the four
      // inversion checks below could be satisfied by an expression nobody vetted.
      expect(guardIf).toBe(GUARD_IF);
      expect(testIf).toBe(TEST_IF);

      // Asserted as six literals over the EXTRACTED lines rather than by re-parsing
      // the expression: "the operators are inverted on both terms, and the connective
      // with them" is exactly the property, and it is checkable without an evaluator.
      expect(guardIf).toContain("github.event_name == 'workflow_dispatch'");
      expect(testIf).toContain("github.event_name != 'workflow_dispatch'");
      expect(guardIf).toContain("github.ref != 'refs/heads/main'");
      expect(testIf).toContain("github.ref == 'refs/heads/main'");
      expect(guardIf).toContain(" && ");
      expect(testIf).toContain(" || ");

      // And it is now calibrated, which the constant-only version could not be.
      calibrate(
        "the inversion check reads apply-test's if: out of the file",
        (s) =>
          s.replace(
            `    ${TEST_IF}\n`,
            "    if: github.ref == 'refs/heads/main'\n",
          ),
        (s) =>
          jobIf(s, TEST_JOB).includes(
            "github.event_name != 'workflow_dispatch'",
          ),
      );
      calibrate(
        "the inversion check reads dispatch-ref-guard's if: out of the file",
        (s) =>
          s.replace(
            `    ${GUARD_IF}\n`,
            "    if: github.event_name == 'workflow_dispatch'\n",
          ),
        (s) => jobIf(s, GUARD_JOB).includes("github.ref != 'refs/heads/main'"),
      );
    });

    it(
      "EXECUTED: the guard script exits 1 off main, naming the ref and the right dispatch",
      () => {
        const script = extractRunScript(WF, GUARD_STEP);
        const r = runScript(script, { GITHUB_REF: "refs/heads/feature-x" });
        expect(
          r.status,
          `the ref guard exited ${r.status} on an off-main ref; it must exit 1. A green guard ` +
            `teaches the operator that a dispatch which applied NOTHING to TEST worked.\n${r.out}`,
        ).toBe(1);
        expect(r.out, "the guard did not name the offending ref").toContain(
          "refs/heads/feature-x",
        );
        expect(r.out, "the guard did not print the correct dispatch").toContain(
          "gh workflow run supabase-migrate.yml --ref main",
        );
        expect(
          r.out,
          "the guard's refusal is not an ::error:: annotation",
        ).toContain("::error::");
        // Calibration: the same script with its exit removed must stop failing, so the
        // assertion above is measuring the exit status and not the mere presence of text.
        const defanged = script.replace(/\nexit 1(?=\s*$)/, "\n:");
        expect(
          defanged,
          "CALIBRATION: the trailing `exit 1` was not found to remove",
        ).not.toBe(script);
        expect(
          runScript(defanged, { GITHUB_REF: "refs/heads/feature-x" }).status,
          "CALIBRATION: the guard still exited non-zero without its `exit 1` — the pin is not " +
            "measuring the exit status",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );
  });

  describe("apply-test: fail-loud credential, no softening, and the CLI commands in order", () => {
    it("the credential assert has NO if:, exits 1, and names TEST_SUPABASE_DB_URL", () => {
      const head = stepHead(
        jobBlock(WF, TEST_JOB),
        "Assert TEST credential is configured",
      );
      expect(head, "the credential assert step is gone").not.toBe("");
      expect(
        /\n\s*if:/.test(head),
        "the credential assert GAINED an if:. It must run on EVERY event: the PROD apply is " +
          "gated on this job's result, so a green TEST apply that applied nothing because the " +
          "secret was absent would let PROD proceed on the strength of a stage nothing crossed.",
      ).toBe(false);
      calibrate(
        "the credential assert carries no if:",
        (s) =>
          s.replace(
            "      - name: Assert TEST credential is configured\n",
            "      - name: Assert TEST credential is configured\n        if: github.event_name == 'push'\n",
          ),
        (s) =>
          !/\n\s*if:/.test(
            stepHead(
              jobBlock(s, TEST_JOB),
              "Assert TEST credential is configured",
            ),
          ),
      );
    });

    /**
     * ⛔ THIS REPLACED THREE `.toContain()` PINS — `"exit 1"`, `"::error::"` and
     * `"TEST_SUPABASE_DB_URL"` — over the step's text. Replace
     * `if [ -z "${TEST_SUPABASE_DB_URL:-}" ]; then` with `if false; then` and all three
     * still passed: every string survives, and the branch is dead. This file's own
     * header says a grep pin "goes green the moment someone keeps the strings and guts
     * the logic"; the step has no external dependency at all, so grepping it was never
     * justified. It is EXECUTED here, once per state the secret can be in.
     */
    it(
      "EXECUTED: the credential assert exits 1 when TEST_SUPABASE_DB_URL is unset or empty",
      () => {
        const script = extractRunScript(WF, CRED_STEP);

        const unset = runScript(script, {}, { unset: [TEST_SECRET] });
        expect(
          unset.status,
          `the credential assert exited ${unset.status} with ${TEST_SECRET} UNSET; it must ` +
            `exit 1. The PROD apply is gated on this job's result, so a green TEST apply that ` +
            `applied nothing because the credential was absent lets PROD proceed on the ` +
            `strength of a stage nothing crossed.\n${unset.out}`,
        ).toBe(1);
        expect(
          unset.out,
          "the refusal is not an ::error:: annotation",
        ).toContain("::error::");
        expect(
          unset.out,
          "the refusal does not name the missing secret",
        ).toContain(TEST_SECRET);

        const empty = runScript(script, { [TEST_SECRET]: "" });
        expect(
          empty.status,
          `the credential assert exited ${empty.status} with ${TEST_SECRET} set to the EMPTY ` +
            `STRING; it must exit 1. GitHub hands an unconfigured secret to a step as "", not ` +
            `as an absent variable, so this — not the unset case — is the shape CI produces.` +
            `\n${empty.out}`,
        ).toBe(1);
        expect(empty.out).toContain("::error::");

        const secret = "postgres://user@db.example.invalid:5432/postgres";
        const configured = runScript(script, { [TEST_SECRET]: secret });
        expect(
          configured.status,
          `the credential assert exited ${configured.status} with the credential PRESENT; it ` +
            `must exit 0, or the job can never run.\n${configured.out}`,
        ).toBe(0);
        expect(
          configured.out,
          "the credential assert PRINTED THE SECRET. This log is public.",
        ).not.toContain(secret);

        // Calibration: gut the condition, keep every string. The three `.toContain()`
        // pins this test replaced all survived exactly this mutation.
        const gutted = script.replace(
          `if [ -z "\${${TEST_SECRET}:-}" ]; then`,
          "if false; then",
        );
        expect(
          gutted,
          "CALIBRATION: the credential assert's `if [ -z ... ]` condition was not found to gut",
        ).not.toBe(script);
        expect(
          runScript(gutted, {}, { unset: [TEST_SECRET] }).status,
          "CALIBRATION: the assert still exited non-zero with its condition replaced by " +
            "`if false` — the pin is not measuring the branch, only the strings inside it",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    /**
     * ⛔ THE CHECK THIS PINS REPLACED A DEAD ONE. The step used to end with
     * `if [ -z "${dsn}" ]` — unreachable by construction: `dsn` is assigned verbatim
     * from the secret, the step above hard-exits when that is empty, and the `case`
     * rewrite cannot empty a non-empty string. It READ as validation of the derived
     * DSN while asserting a property already proven, and the case that CAN occur — a
     * secret that is not a postgres URL, or one still on the transaction-mode port —
     * passed straight through. Each scenario below reaches a branch that the old check
     * could not.
     */
    it(
      "EXECUTED: the DSN derivation rewrites to session mode and refuses a malformed secret",
      () => {
        const script = extractRunScript(WF, DERIVE_STEP);
        const derive = (
          url: string,
        ): { status: number; out: string; exported: string } => {
          const envFile = join(
            mkdtempSync(join(tmpdir(), "sm-ghenv-")),
            "github_env",
          );
          writeFileSync(envFile, "");
          const r = runScript(script, {
            [TEST_SECRET]: url,
            GITHUB_ENV: envFile,
          });
          const exported = readFileSync(envFile, "utf8");
          rmSync(envFile, { force: true });
          return { ...r, exported };
        };

        const pooler = derive(
          "postgres://u@aws-0-eu.pooler.example.invalid:6543/postgres",
        );
        expect(
          pooler.status,
          `the derivation refused the documented secret shape (pooler DSN on :6543/): ` +
            `exited ${pooler.status}.\n${pooler.out}`,
        ).toBe(0);
        expect(
          pooler.exported,
          "the derived DSN was not rewritten to the SESSION-mode port. A session advisory " +
            "lock does not survive between statements on the 6543 transaction-mode pooler, so " +
            "the whole job would run UNSERIALIZED against a shared database with a green mutex " +
            "step.",
        ).toContain(":5432/");
        expect(pooler.exported).toContain("TEST_DB_SESSION_URL=");
        expect(
          pooler.exported,
          "the transaction-mode port survived the rewrite",
        ).not.toContain(":6543");
        // ⚠️ The ONLY line allowed to carry the DSN is `::add-mask::` — that command IS
        // how the value gets registered for redaction, and Actions strips it from the
        // log. Any OTHER line carrying it is a leak, and this repo is public.
        const leaks = pooler.out
          .split("\n")
          .filter(
            (l) =>
              l.includes("pooler.example.invalid") &&
              !l.startsWith("::add-mask::"),
          );
        expect(
          leaks,
          "the derivation printed the DSN on a line other than ::add-mask::, so it reaches the " +
            "public Actions log unredacted",
        ).toEqual([]);

        // Already session-mode: unchanged, still accepted.
        expect(
          derive("postgres://u@db.example.invalid:5432/postgres").status,
        ).toBe(0);
        expect(
          derive("postgresql://u@db.example.invalid:5432/postgres").status,
        ).toBe(0);

        for (const [label, url, needle] of [
          [
            "not a postgres URL at all",
            "db.example.invalid:5432/postgres",
            "postgres://",
          ],
          ["a bare hostname", "not-a-dsn", "postgres://"],
          [
            "still transaction-mode (no path to rewrite)",
            "postgres://u@h.invalid:6543",
            "6543",
          ],
          [
            "no explicit port, so session mode is unproven",
            "postgres://u@h.invalid/postgres",
            "5432",
          ],
        ] as const) {
          const r = derive(url);
          expect(
            r.status,
            `the derivation ACCEPTED ${label}. Every psql and every CLI call downstream would ` +
              `then connect to something other than the session-mode TEST endpoint, and the ` +
              `mutex, the marker check and the apply would all report on it.\n${r.out}`,
          ).toBe(1);
          expect(
            r.out,
            `the refusal of ${label} does not name the cause`,
          ).toContain(needle);
          expect(r.out).toContain("::error::");
        }
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    // ⛔ WIDENED 2026-09-26 (Phase 164.9.5): six jobs — the two redump jobs joined, because a
    // softened redump job reports green on a refusal. The test name's "four jobs the phase
    // added" is kept as lineage; the corpus is `SCANNED_JOBS`, and the per-job calibrations
    // below iterate it, so both redump jobs are proven covered, not assumed.
    it("carries none of the softening tokens, in ANY of the four jobs the phase added", () => {
      expect(
        softeningOffenders(WF),
        "a job gained a softening token. `apply-test` is the ONLY thing standing between a " +
          "merge and a PROD apply; a tolerated failure there is a PROD apply on the strength " +
          "of a stage that reported success having proven nothing. The two verdict jobs are " +
          "worse still: their entire purpose is to be RED, so a softened one reports GREEN on " +
          "exactly the state it was built to name.",
      ).toEqual([]);
      for (const token of SOFTENING_TOKENS) {
        calibrate(
          `softening scan bites on ${token} inside apply-test's own steps`,
          (s) =>
            s.replace(
              `          supabase db push --include-all --db-url "\${dsn}" 2>&1 | tee "\${RUNNER_TEMP}/test-push.txt"\n`,
              `          supabase db push --include-all --db-url "\${dsn}" 2>&1 | tee "\${RUNNER_TEMP}/test-push.txt"\n          : ${token}\n`,
            ),
          (t) => softeningOffenders(t).length === 0,
        );
      }
      // ⛔ THE CORPUS, NOT JUST THE TOKENS. The scan used to run over `apply-test`
      // ALONE, so any of the other three jobs could have gained a job-level
      // `continue-on-error: true` — which turns that job's conclusion into `success` —
      // with nothing noticing. Calibrated per job, because a scan that silently covers
      // three of four is indistinguishable from one that covers all four.
      for (const job of SCANNED_JOBS) {
        calibrate(
          `the softening scan actually covers the ${job} job`,
          (s) =>
            s.replace(
              `\n  ${job}:\n`,
              `\n  ${job}:\n    continue-on-error: true\n`,
            ),
          (t) => softeningOffenders(t).length === 0,
        );
        calibrate(
          `the softening scan fails loud when the ${job} job is renamed away`,
          (s) => s.replace(`\n  ${job}:\n`, `\n  ${job}-renamed:\n`),
          (t) => softeningOffenders(t).length === 0,
        );
      }
    });

    it("the token list is NINE, and its two hand-kept siblings must move with it", () => {
      expect(
        SOFTENING_TOKENS,
        "SOFTENING_TOKENS moved off nine. This list is one of THREE hand-kept copies — the others are in `src/__tests__/test-restore-workflow-wiring.test.ts` and `src/__tests__/prod-prober-wiring.test.ts`, and they are duplicated deliberately (CONTEXT Area 3, LOCKED: no shared helper module that only wiring tests import). Widen or narrow ALL THREE in the same commit, or the class Phase 164.8.2 closed re-opens as 'one of three hardened' — which is exactly how this copy came to be a SUPERSET of the other two for a whole phase.",
      ).toHaveLength(9);
      expect(new Set(SOFTENING_TOKENS).size, "a token is listed twice").toBe(
        SOFTENING_TOKENS.length,
      );
    });

    it("the three CLI commands are LIVE run: lines, in order, after the marker and the mutex", () => {
      const block = jobBlock(WF, TEST_JOB);
      const dry = liveCommandIndex(block, DRY_RUN_CMD);
      const push = liveCommandIndex(block, PUSH_CMD);
      const list = liveCommandIndex(
        block,
        'supabase migration list --db-url "${dsn}" | tee "${RUNNER_TEMP}/test-migration-list.txt"',
      );
      const marker = liveIndexContaining(block, "shobj_description");
      const acquire = stepIndex(block, "Acquire shared-test-db mutex");

      for (const [label, idx] of [
        ["the TEST dry-run", dry],
        ["the TEST push", push],
        ["the post-apply migration list", list],
        ["the database identity marker query", marker],
        ["the mutex acquire step", acquire],
      ] as const) {
        expect(
          idx,
          `${label} is not a LIVE line in apply-test`,
        ).toBeGreaterThanOrEqual(0);
      }
      expect(
        acquire,
        "the mutex is acquired AFTER the marker check — the marker query would then run unserialized",
      ).toBeLessThan(marker);
      expect(
        marker,
        "the dry-run runs BEFORE the database identity check — it would read a database this job has not identified",
      ).toBeLessThan(dry);
      expect(
        dry,
        "the push runs BEFORE its own dry-run, so the logged plan is not what the apply ran",
      ).toBeLessThan(push);
      expect(
        push,
        "the C-0331 migration list runs BEFORE the push it is supposed to verify",
      ).toBeLessThan(list);

      calibrate(
        "the marker-before-dry-run ordering pin bites",
        (s) => s.replace(`          ${DRY_RUN_CMD}\n`, ""),
        (t) =>
          liveCommandIndex(jobBlock(t, TEST_JOB), DRY_RUN_CMD) >
          liveIndexContaining(jobBlock(t, TEST_JOB), "shobj_description"),
      );
      // ⛔ THE PREDICATE HERE USED TO BE `block.includes("])reverted([")` — a bare
      // substring test over the WHOLE job block, COMMENTS INCLUDED, and the only
      // predicate in this file that did not go through `liveLines()`. Commenting the
      // `if grep -Eiq` line out satisfied it, and nothing anywhere pinned that the
      // branch still carried its `exit 1`, so it could have been reduced to an `echo`.
      // Both holes are closed: LIVE-line exact match on the condition, and the branch
      // body must exit non-zero.
      expect(
        liveLineCount(block, REVERTED_IF),
        "the C-0331-twin reverted-grep is gone or was commented out",
      ).toBe(1);
      expect(
        revertedBranchExits(block),
        "the reverted branch no longer exits 1. `supabase db push` can return exit 0 while a " +
          "migration body was silently skipped, which is the whole reason the post-apply " +
          "`migration list` is the authoritative ground truth — an echo without an exit turns " +
          "that ground truth into a log line and lets the PROD apply proceed.",
      ).toBe(true);
      calibrate(
        "the reverted-grep pin bites when the condition is commented out",
        (s) =>
          s.replace(
            `          ${REVERTED_IF}\n`,
            `          # ${REVERTED_IF}\n          if false; then\n`,
          ),
        (t) => liveLineCount(jobBlock(t, TEST_JOB), REVERTED_IF) === 1,
      );
      calibrate(
        "the reverted-grep pin bites when its branch loses `exit 1`",
        (s) =>
          s.replace(
            `${REVERTED_ECHO}\n            exit 1\n`,
            `${REVERTED_ECHO}\n`,
          ),
        (t) => revertedBranchExits(jobBlock(t, TEST_JOB)),
      );
    });
  });

  describe("the PROD apply is gated on the TEST apply, on BOTH the failure and the skip path", () => {
    it("apply needs [plan, apply-test] and requires apply-test success", () => {
      const block = jobBlock(WF, APPLY_JOB);
      expect(liveLineCount(block, "needs: [plan, apply-test]")).toBe(1);
      const ifLine =
        liveLines(block)
          .find((l) => /^ {4}if:/.test(l))
          ?.trim() ?? "";
      expect(
        ifLine,
        "apply's if: no longer requires apply-test to have SUCCEEDED. `needs:` alone blocks " +
          "on FAILURE but NOT on a SKIP, and a skipped apply-test is exactly the state a " +
          "wrong-ref dispatch or an edited if: produces.",
      ).toContain("needs.apply-test.result == 'success'");
      expect(
        ifLine,
        "apply's if: lost the pre-existing plan.outputs.configured clause",
      ).toContain("needs.plan.outputs.configured == 'true'");

      calibrate(
        "apply.needs includes apply-test",
        (s) =>
          mutateInJob(
            s,
            APPLY_JOB,
            "    needs: [plan, apply-test]\n",
            "    needs: plan\n",
          ),
        (t) =>
          liveLineCount(jobBlock(t, APPLY_JOB), "needs: [plan, apply-test]") ===
          1,
      );
      calibrate(
        "apply.if requires apply-test success",
        (s) =>
          s.replace(
            "    if: needs.plan.outputs.configured == 'true' && needs.apply-test.result == 'success'\n",
            "    if: needs.plan.outputs.configured == 'true'\n",
          ),
        (t) =>
          liveLines(jobBlock(t, APPLY_JOB))
            .find((l) => /^ {4}if:/.test(l))
            ?.includes("needs.apply-test.result == 'success'") ?? false,
      );
    });

    it("apply-test-verdict is if: always() and needs exactly apply-test", () => {
      const block = jobBlock(WF, VERDICT_JOB);
      expect(liveLineCount(block, "if: always()")).toBe(1);
      expect(liveLineCount(block, "needs: [apply-test]")).toBe(1);
      calibrate(
        "the verdict job is if: always()",
        (s) =>
          s.replace(
            "  apply-test-verdict:\n    needs: [apply-test]\n    if: always()\n",
            "  apply-test-verdict:\n    needs: [apply-test]\n",
          ),
        (t) => liveLineCount(jobBlock(t, VERDICT_JOB), "if: always()") === 1,
      );
    });

    /**
     * ⛔ THE ONE LINE THAT CONNECTS THE VERDICT TO REALITY. Everything else this file
     * asserts about `apply-test-verdict` is asserted by EXECUTING its script with
     * `APPLY_TEST_RESULT` injected BY THE TEST — which proves the `case` statement and
     * proves nothing at all about where that variable comes from in CI. Replace this
     * line with a literal `success`, or point it at another job, and the verdict
     * reports GREEN on a failed or skipped TEST apply while every other assertion in
     * this file stays green.
     *
     * ⚠️ `needs.apply-test.outcome` IS NOT AN ACCEPTABLE SUBSTITUTE, and the pin is
     * line-exact for that reason. `outcome` is a STEP-context field; the `needs`
     * context exposes a job's conclusion as `result` and nothing else, so
     * `${{ needs.apply-test.outcome }}` expands to the EMPTY STRING. The empty string
     * falls into the case's `*)` arm, so the near-miss does not read green — it reddens
     * EVERY run including successful ones, and the first fix anyone reaches for under
     * that noise is to relax the `*)` arm. Both directions end at a verdict that no
     * longer measures the TEST apply.
     */
    it("the verdict's APPLY_TEST_RESULT is wired to needs.apply-test.result, line-exact", () => {
      const wiring = "APPLY_TEST_RESULT: ${{ needs.apply-test.result }}";
      expect(
        liveLineCount(jobBlock(WF, VERDICT_JOB), wiring),
        "apply-test-verdict's APPLY_TEST_RESULT is no longer bound to needs.apply-test.result — " +
          "the verdict is then judging something other than the TEST apply.",
      ).toBe(1);
      calibrate(
        "the verdict's result wiring cannot be replaced by a literal",
        (s) =>
          mutateInJob(
            s,
            VERDICT_JOB,
            `          ${wiring}\n`,
            "          APPLY_TEST_RESULT: success\n",
          ),
        (t) => liveLineCount(jobBlock(t, VERDICT_JOB), wiring) === 1,
      );
      calibrate(
        "the verdict's result wiring cannot be pointed at another job",
        (s) =>
          mutateInJob(
            s,
            VERDICT_JOB,
            `          ${wiring}\n`,
            "          APPLY_TEST_RESULT: ${{ needs.plan.result }}\n",
          ),
        (t) => liveLineCount(jobBlock(t, VERDICT_JOB), wiring) === 1,
      );
      calibrate(
        "the verdict's result wiring cannot be swapped for .outcome",
        (s) =>
          mutateInJob(
            s,
            VERDICT_JOB,
            `          ${wiring}\n`,
            "          APPLY_TEST_RESULT: ${{ needs.apply-test.outcome }}\n",
          ),
        (t) => liveLineCount(jobBlock(t, VERDICT_JOB), wiring) === 1,
      );
    });

    it(
      "EXECUTED: the verdict script exits 0 / 1 / 1 on success / skipped / failure",
      () => {
        const script = extractRunScript(WF, VERDICT_STEP);

        const ok = runScript(script, { APPLY_TEST_RESULT: "success" });
        expect(
          ok.status,
          `the verdict exited ${ok.status} on a SUCCEEDED apply-test; it must be 0.\n${ok.out}`,
        ).toBe(0);
        expect(ok.out).toContain("apply-test=success");

        const skipped = runScript(script, { APPLY_TEST_RESULT: "skipped" });
        expect(
          skipped.status,
          `the verdict exited ${skipped.status} on a SKIPPED apply-test; it must be 1. A skip ` +
            `means NOTHING crossed TEST, and the PROD apply is blocked — that must be a RED check ` +
            `with a cause, not a grey job.\n${skipped.out}`,
        ).toBe(1);
        for (const n of ["(1)", "(2)", "(3)"]) {
          expect(
            skipped.out,
            `the skipped verdict does not name cause ${n}`,
          ).toContain(n);
        }
        expect(
          causeSpan(skipped.out, "(1)", "(2)"),
          "cause (1) of a SKIP must name main — an off-main dispatch is the cheapest and " +
            "likeliest cause, and the guard job has already printed the remedy",
        ).toContain("main");

        const failed = runScript(script, { APPLY_TEST_RESULT: "failure" });
        expect(
          failed.status,
          `the verdict exited ${failed.status} on a FAILED apply-test; it must be 1.\n${failed.out}`,
        ).toBe(1);
        for (const n of ["(1)", "(2)", "(3)"]) {
          expect(
            failed.out,
            `the failure verdict does not name cause ${n}`,
          ).toContain(n);
        }
        expect(
          causeSpan(failed.out, "(3)"),
          "cause (3) of a FAILURE must name [164.8-DATA-DEPENDENT-MIGRATION-ESCAPE] — the open " +
            "case whose interim remedy is to revert the merge, NEVER to edit this workflow",
        ).toContain("164.8-DATA-DEPENDENT-MIGRATION-ESCAPE");

        // Calibration: a verdict whose skip branch exits zero-status must stop passing.
        const defanged = script.replace(
          /(\s+echo "::error:: {2}\(3\) the workflow run was cancelled[^\n]*\n)(\s+)exit 1\n/,
          "$1$2:\n",
        );
        expect(
          defanged,
          "CALIBRATION: the skipped branch's `exit 1` was not found to neuter",
        ).not.toBe(script);
        expect(
          runScript(defanged, { APPLY_TEST_RESULT: "skipped" }).status,
          "CALIBRATION: the verdict still exited non-zero on a skip with its `exit 1` removed — " +
            "the pin is not measuring the exit status",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );
  });

  // 2026-09-26, Phase 164.9.4: ci.yml's copies leave with python and e2e-seeded, so the
  // reference is the restore workflow. Two legs that compared the restore workflow with
  // ci.yml are dropped rather than re-aimed: with the restore workflow as the reference
  // they would compare a file with itself. This suite and
  // test-restore-workflow-wiring.test.ts now make MIRROR comparisons of the same two
  // files, on purpose. The old titles are kept here as lineage:
  //   "cross-file: the mutex protocol is ci.yml's, byte for byte, in all THREE workflows"
  //   "the acquire suffix is identical across ci.yml, the restore workflow and this one"
  //   "the release step is byte-identical to ci.yml's, if: always() included"
  describe("cross-file: the mutex protocol is identical between the two remaining takers, byte for byte", () => {
    /**
     * ⛔ IN-03 (164.8-REVIEW, closed 2026-09-09). This used to be
     * `s.slice(s.indexOf(SUFFIX_ANCHOR))`, and `indexOf` returns -1 when the anchor is
     * absent — so `slice(-1)` made a BYTE-IDENTITY pin over a whole mutex protocol
     * degrade into comparing the last CHARACTER of two steps. Both end in a newline,
     * so the pin would have gone on passing while measuring nothing. A silent
     * degradation by construction: the failure mode is a PASS.
     */
    const suffix = (s: string): string => {
      const i = s.indexOf(SUFFIX_ANCHOR);
      if (i < 0) {
        throw new Error(
          "SUFFIX_ANCHOR not found — the byte-identity pin has no subject. The anchor " +
            `(${JSON.stringify(SUFFIX_ANCHOR)}) is the line the copied mutex protocol begins ` +
            "at; if the copy was re-indented or that line was reworded, re-derive the anchor " +
            "rather than letting this comparison fall back to a suffix nobody chose.",
        );
      }
      return s.slice(i);
    };

    /**
     * ⛔ THE SYMMETRIC HALF IN-03 DID NOT ADDRESS (Phase 164.8.2). This was
     * `s.slice(0, s.indexOf(SUFFIX_ANCHOR))`. On a missing anchor that is
     * `slice(0, -1)` — not an error, but a SILENT WIDENING to nearly the whole
     * step, so the `exit 0` assertion scoped to our own credential branch would
     * start inspecting the copied protocol below it, where ci.yml's licensed
     * `exit 0` lives. Same anchor, same -1, opposite direction, same failure
     * mode: a pass.
     */
    const prefix = (s: string): string => {
      const i = s.indexOf(SUFFIX_ANCHOR);
      if (i < 0) {
        throw new Error(
          "SUFFIX_ANCHOR not found — the prefix pin has no subject. The anchor " +
            `(${JSON.stringify(SUFFIX_ANCHOR)}) is the line the copied mutex protocol begins ` +
            "at; if the copy was re-indented or that line was reworded, re-derive the anchor " +
            "rather than letting this slice silently widen over bytes it does not own.",
        );
      }
      return s.slice(0, i);
    };

    it("CALIBRATION (IN-03): BOTH anchored halves throw on a missing anchor", () => {
      const refStep = RESTORE.match(ACQUIRE_RE)?.[0] ?? "";
      expect(
        refStep,
        `${RESTORE_PATH}'s Acquire step could not be extracted`,
      ).not.toBe("");

      // The mutation is asserted APPLIED before the flip is asserted: a subject that
      // still held the anchor would make the two `toThrow`s vacuous, which is the
      // shape of the very defect being cured.
      const anchorless = refStep
        .split(SUFFIX_ANCHOR)
        .join("          if ! command -v RENAMED");
      expect(
        anchorless,
        "CALIBRATION: the anchor-removal mutation changed nothing",
      ).not.toBe(refStep);
      expect(
        anchorless.includes(SUFFIX_ANCHOR),
        "CALIBRATION: the anchor SURVIVED the mutation, so the arms below are not measuring an absent anchor",
      ).toBe(false);
      // ⭐ THE DEGRADATION, DEMONSTRATED. Two steps differing in the advisory key —
      // the one token this pin exists to catch drifting — compared EQUAL under the
      // old `-1` narrowing, which kept only the last character.
      const drifted = anchorless.split("61616158").join("61616159");
      expect(
        drifted,
        "CALIBRATION: the key-drift mutation changed nothing",
      ).not.toBe(anchorless);
      expect(
        anchorless.slice(-1),
        "CALIBRATION: the two subjects no longer share a last character, so this no longer reproduces the degradation it documents",
      ).toBe(drifted.slice(-1));

      expect(() => suffix(anchorless)).toThrow(/SUFFIX_ANCHOR not found/);
      expect(() => prefix(anchorless)).toThrow(/SUFFIX_ANCHOR not found/);

      // The control, on the real input the pins below use: neither half throws, and
      // neither degenerates into a one-character tail or a step-wide prefix.
      expect(suffix(refStep).startsWith(SUFFIX_ANCHOR)).toBe(true);
      expect(
        suffix(refStep).length,
        "the suffix is a single character — this is the -1 degradation IN-03 names, and it " +
          "is what a passing byte-identity pin looked like before the throw was added",
      ).toBeGreaterThan(1);
      expect(
        prefix(refStep).endsWith("\n"),
        "the prefix does not end at a line boundary, so it is not the anchor-led split",
      ).toBe(true);
      expect(
        prefix(refStep).length + suffix(refStep).length,
        "the two halves do not reconstruct the step",
      ).toBe(refStep.length);
    });

    it("the acquire suffix is identical across the restore workflow and this one", () => {
      const refStep = RESTORE.match(ACQUIRE_RE)?.[0] ?? "";
      const wfStep = WF.match(ACQUIRE_RE)?.[0] ?? "";
      expect(
        refStep,
        `${RESTORE_PATH}'s Acquire step could not be extracted`,
      ).not.toBe("");
      expect(
        wfStep,
        `${WF_PATH}'s Acquire step could not be extracted`,
      ).not.toBe("");

      const msg =
        `the copied mutex protocol has DRIFTED from ${RESTORE_PATH}'s. Every invariant in that step ` +
        "(session-mode DSN, libpq keepalives, statement_timeout=0, " +
        "client_connection_check_interval, the 3600s cap, the two-cause error) was reasoned " +
        "about once and is applied everywhere; a one-site drift means this workflow contends " +
        "for the SAME advisory key under a DIFFERENT protocol than the job it shares it with. " +
        "Re-sync the copy — do not edit it here.";
      expect(suffix(wfStep), msg).toBe(suffix(refStep));

      const ourPrefix = prefix(wfStep);
      expect(
        ourPrefix.includes("exit 0"),
        // 2026-09-26, Phase 164.9.4: "ci.yml's copy" below is lineage; those copies leave
        // with python and e2e-seeded. The reference is now the restore workflow.
        "the fork-PR early exit SURVIVED in the credential branch. ci.yml's copy may exit 0 " +
          "there because a fork PR legitimately has no secret; this workflow has no " +
          "pull_request trigger, so an absent credential is a FAULT — and exiting 0 would hand " +
          "the PROD gate a green from a job that locked nothing and applied nothing.",
      ).toBe(false);
      expect(
        ourPrefix.includes("exit 1"),
        "the credential branch of the acquire step no longer exits 1",
      ).toBe(true);

      calibrate(
        "the acquire byte-identity pin bites on a one-token drift",
        (s) =>
          s.replace(
            "SELECT pg_advisory_lock(61616158);",
            "SELECT pg_advisory_lock(61616159);",
          ),
        (t) => {
          const w = t.match(ACQUIRE_RE)?.[0] ?? "";
          return w !== "" && suffix(w) === suffix(refStep);
        },
      );
    });

    it("the release step is byte-identical to the restore workflow's, if: always() included", () => {
      const refStep = RESTORE.match(RELEASE_RE)?.[0] ?? "";
      const wfStep = WF.match(RELEASE_RE)?.[0] ?? "";
      expect(
        refStep,
        `${RESTORE_PATH}'s Release step could not be extracted`,
      ).not.toBe("");
      expect(
        wfStep,
        `the release step drifted from ${RESTORE_PATH}'s. It is the one step in apply-test ` +
          "allowed to end zero-status; that licence was reasoned once (in ci.yml, where it " +
          "originated), and it only transfers while the copy is exact.",
      ).toBe(refStep);
      calibrate(
        "the release byte-identity pin bites",
        (s) =>
          s.replace(
            "      - name: Release shared-test-db mutex (best effort)\n        if: always()\n",
            "      - name: Release shared-test-db mutex (best effort)\n",
          ),
        (t) => (t.match(RELEASE_RE)?.[0] ?? "") === refStep,
      );
    });
  });

  describe("the PROD apply step's C-0331 tail was not touched by this phase", () => {
    /**
     * ⚠️ THIS CONSTANT SHRANK, AND DELIBERATELY. It used to hold the WHOLE body of
     * `Push migrations to production` as it stood before Phase 164.8 plan 05, on the
     * claim that the plan changed the `apply` job's `needs:`/`if:` lines and nothing
     * else. That claim no longer holds: the review of plan 05 found that the ONLY
     * post-push check on either environment was `grep -Eiq reverted` — a NEGATIVE
     * check, which returns 1 and reads as CLEAN when it matches nothing, so a push
     * that applied ZERO migrations was indistinguishable from one that applied the
     * merge. An affirmative check was added to BOTH applies, so the PROD body changed
     * on purpose.
     *
     * What is pinned here is the part that must NOT drift: the C-0331 tail. The new
     * affirmative block is not pinned by bytes at all — it is EXECUTED below, which is
     * strictly stronger, and a byte pin over a block that is under active review would
     * only teach the next reader to re-paste it.
     *
     * ⭐ MOVED TWICE SINCE, BOTH TIMES DELIBERATELY:
     *   1. 2026-09-09, Phase 164.8.2 WR-04 — `grep -Eiq` → `grep -aEiq`, and nothing else.
     *   2. 2026-09-10, Phase 164.8.2 F1 — a POSITIVE FLOOR inserted between the
     *      `migration list | tee` and the reverted-grep. The grep is NEGATIVE, so an empty
     *      or header-only list made it return 1 and read as CLEAN having verified nothing,
     *      on the ONE automatic applier of DDL to production. The floor is EXECUTED below
     *      against empty / header-only / reshaped transcripts, so it is pinned by behaviour
     *      and not only by bytes; what stays byte-pinned is that the grep, its `::error::`
     *      wording, its `exit 1` and the `--linked` list command did not move.
     * The reasons are in the `it` message below, where a reader who reds this pin meets them.
     */
    const PROD_C0331_TAIL = [
      '          echo "::group::Post-apply migration list verification (C-0331)"',
      "          supabase migration list --linked | tee /tmp/migration-list.txt",
    ].join("\n");
    /** The reverted-grep branch itself: byte-identical to its pre-164.8-05 form but for `-a`. */
    const PROD_C0331_BRANCH = [
      "          if grep -aEiq '(^|[[:space:]|])reverted([[:space:]|]|$)' /tmp/migration-list.txt; then",
      '            echo "::error::Reverted migrations detected after db push — see list above (C-0331)"',
      "            exit 1",
      "          fi",
      '          echo "::endgroup::"',
    ].join("\n");

    it("the C-0331 tail is its pre-164.8-05 form EXCEPT the `-a` (WR-04) and the positive floor (F1)", () => {
      const WHY =
        "the PROD `Push migrations to production` C-0331 tail CHANGED. The one automatic " +
        "applier of DDL to production is not something to edit as a side effect of editing " +
        "the job around it.\n\n" +
        "⭐ TWO edits have been made to it since this pin was written, and both are named " +
        "here so the pin and the file agree about WHY.\n" +
        "(1) Phase 164.8.2 WR-04 (2026-09-09) changed `grep -Eiq` to `grep -aEiq`. This is a " +
        "NEGATIVE check, so a grep that declines to read a file it calls binary returns 1 and " +
        "is indistinguishable from `no reverted row` — a PROD apply verified by a check that " +
        "never read the list. `-a` is mandatory repo-wide.\n" +
        "⚠️ MEASURED before that edit: on GNU grep 3.11 (what the runner has) and BSD grep " +
        "2.6.0 the missing `-a` made NO difference to the verdict; on ugrep 7.8.4 it made " +
        "the check read a NUL-bearing list as clean. It removes the flavour dependence; it " +
        "is not a claim that the runner was blind.\n" +
        "(2) Phase 164.8.2 F1 (2026-09-10) inserted a POSITIVE FLOOR between the " +
        "`migration list | tee` and the grep. Same root cause, other half: a CLI that exits 0 " +
        "and prints an EMPTY or HEADER-ONLY list also makes `grep -q` return 1, so the check " +
        "read as clean having verified nothing, immediately after a PROD apply. The floor is " +
        "EXECUTED against empty / header-only / reshaped transcripts elsewhere in this file.\n" +
        "What is STILL byte-pinned, and must not move: `--linked`, `/tmp/migration-list.txt`, " +
        "the reverted-grep line, its `::error::` wording and its `exit 1`.\n" +
        "Any FURTHER change is what this pin exists to stop — move it deliberately, in its " +
        "own commit, with its own reason, or do not move it.";
      expect(WF.includes(PROD_C0331_TAIL), WHY).toBe(true);
      expect(WF.includes(PROD_C0331_BRANCH), WHY).toBe(true);
      calibrate(
        "the PROD C-0331 tail pin bites",
        (s) =>
          s.replace(
            "          supabase migration list --linked | tee /tmp/migration-list.txt\n",
            "          supabase migration list --linked\n",
          ),
        (t) => t.includes(PROD_C0331_TAIL),
      );
      calibrate(
        "the PROD C-0331 reverted-branch pin bites",
        (s) =>
          s.replace(
            "          if grep -aEiq '(^|[[:space:]|])reverted([[:space:]|]|$)' /tmp/migration-list.txt; then\n",
            "          if grep -Eiq '(^|[[:space:]|])reverted([[:space:]|]|$)' /tmp/migration-list.txt; then\n",
          ),
        (t) => t.includes(PROD_C0331_BRANCH),
      );
    });

    it("the PROD apply still links, dry-runs and pushes with --include-all, in order", () => {
      const block = jobBlock(WF, APPLY_JOB);
      const link = liveCommandIndex(
        block,
        'supabase link --project-ref "$SUPABASE_PROJECT_REF"',
      );
      const dry = liveCommandIndex(
        block,
        "supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt",
      );
      const push = liveCommandIndex(
        block,
        "supabase db push --include-all 2>&1 | tee /tmp/prod-push.txt",
      );
      const list = liveCommandIndex(
        block,
        "supabase migration list --linked | tee /tmp/migration-list.txt",
      );
      for (const [label, idx] of [
        ["the supabase link", link],
        ["the PROD dry-run", dry],
        ["the PROD push", push],
        ["the C-0331 migration list", list],
      ] as const) {
        expect(
          idx,
          `${label} is not a LIVE line in the apply job`,
        ).toBeGreaterThanOrEqual(0);
      }
      expect(link, "the PROD dry-run runs BEFORE `supabase link`").toBeLessThan(
        dry,
      );
      expect(
        dry,
        "the PROD push runs BEFORE its own dry-run, so the set it is compared against was " +
          "captured after the fact and the comparison proves nothing",
      ).toBeLessThan(push);
      expect(
        push,
        "the C-0331 migration list runs BEFORE the push it verifies",
      ).toBeLessThan(list);
      calibrate(
        "the PROD dry-run-before-push pin bites",
        (s) =>
          s.replace(
            "          supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt\n",
            "",
          ),
        (t) =>
          liveCommandIndex(
            jobBlock(t, APPLY_JOB),
            "supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt",
          ) >= 0,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // The database-identity marker: EXECUTED against a stubbed psql.
  // ---------------------------------------------------------------------------
  describe("`Which database am I on` — the only thing between this job and the wrong database", () => {
    /**
     * ⛔ WHAT THIS REPLACED. The suite touched this step twice, both times via
     * `liveIndexContaining(block, "shobj_description")` — which only asserts the SQL
     * substring appears somewhere before the dry-run. Delete the NULL-marker branch,
     * the not-a-whole-word-TEST branch and the names-PRODUCTION branch, leave the
     * SELECT plus an unconditional `echo which_database: OK`, and EVERY assertion in
     * both test files still passed. The file's own comment calls this step "the only
     * thing standing between this job and a write to the wrong database".
     *
     * ⚖️ WHY (b) EXECUTION AND NOT ONLY (a) BYTE-IDENTITY. Byte-identity against
     * `test-restore-from-baseline.yml` proves the two copies AGREE; it does not prove
     * either one refuses anything, and both could be gutted in one commit by the
     * person re-syncing them. Executing the branches is the stronger evidence, so it
     * is the primary pin. The byte pin is kept ALONGSIDE it, cheaply, because the
     * step's own comment claims it is "Copied VERBATIM" — an unpinned claim in a file
     * whose comments ARE the safety argument.
     *
     * ⛔ THE MARKER FIXTURES BELOW ARE INVENTED. This repository is PUBLIC, and the
     * real `COMMENT ON DATABASE` text on either project is deliberately never written
     * down here. What is under test is the SHAPE the branches key on — a whole-word
     * `test`, a `prod` substring, NULL, unreadable — not any real marker's wording.
     */
    const MARKER_OK =
      "fixture marker: a shared test database (invented, not a real marker)";
    const MARKER_PROD =
      "fixture marker: test-shaped and production-shaped at once (invented)";
    const MARKER_NOT_WHOLE_WORD =
      "fixture marker: latest database, no standalone word (invented)";

    const PSQL_STUB = [
      "#!/usr/bin/env bash",
      'case "${MARKER_STUB_MODE:-text}" in',
      "  unreadable)",
      `    echo 'connection to server at "pooler.example.invalid" (203.0.113.7), port 5432 failed' >&2`,
      "    exit 2",
      "    ;;",
      "  null)",
      "    ;;",
      "  *)",
      `    printf '%s\\n' "\${MARKER_STUB_TEXT:-}"`,
      "    ;;",
      "esac",
      "",
    ].join("\n");

    const runMarker = (
      script: string,
      mode: string,
      text = "",
    ): { status: number; out: string } =>
      runScript(
        script,
        {
          TEST_DB_SESSION_URL:
            "postgres://u@pooler.example.invalid:5432/postgres",
          MARKER_STUB_MODE: mode,
          MARKER_STUB_TEXT: text,
        },
        { stubs: { psql: PSQL_STUB, timeout: TIMEOUT_STUB } },
      );

    it(
      "EXECUTED: it refuses an unreadable, NULL, non-TEST or PROD-named marker, and only then passes",
      () => {
        const script = extractRunScript(WF, MARKER_STEP);

        const unreadable = runMarker(script, "unreadable");
        expect(
          unreadable.status,
          `the marker step exited ${unreadable.status} when psql FAILED; it must exit 1 — it ` +
            `cannot identify the database and everything after it writes to one.\n${unreadable.out}`,
        ).toBe(1);
        expect(unreadable.out).toContain("could not be read");
        expect(
          unreadable.out,
          "psql's connect failure named the host and its IP verbatim. The three redactions in " +
            "this branch (userinfo, the server-at clause, the for-user clause) exist because " +
            "this log is public.",
        ).not.toContain("pooler.example.invalid");

        const nullMarker = runMarker(script, "null");
        expect(
          nullMarker.status,
          `the marker step exited ${nullMarker.status} on a NULL marker; it must exit 1. A NULL ` +
            `marker means the COMMENT ON DATABASE was LOST — it does NOT mean this is TEST.` +
            `\n${nullMarker.out}`,
        ).toBe(1);
        expect(nullMarker.out).toContain("NULL");

        const notWholeWord = runMarker(script, "text", MARKER_NOT_WHOLE_WORD);
        expect(
          notWholeWord.status,
          `the marker step exited ${notWholeWord.status} on a marker that only CONTAINS the ` +
            `letters "test" ("latest"); it must exit 1, or "production-latest" would pass as ` +
            `TEST.\n${notWholeWord.out}`,
        ).toBe(1);
        expect(notWholeWord.out).toContain("whole word");

        const prodMarker = runMarker(script, "text", MARKER_PROD);
        expect(
          prodMarker.status,
          `the marker step exited ${prodMarker.status} on a marker naming PRODUCTION; it must ` +
            `exit 1, loudly.\n${prodMarker.out}`,
        ).toBe(1);
        expect(prodMarker.out).toContain("PRODUCTION");

        const ok = runMarker(script, "text", MARKER_OK);
        expect(
          ok.status,
          `the marker step exited ${ok.status} on a marker naming TEST and not PROD; it must ` +
            `exit 0, or the job can never run.\n${ok.out}`,
        ).toBe(0);
        expect(ok.out).toContain("which_database: OK");

        // ⛔ The marker TEXT is never printed, not even when it is the reason to refuse.
        for (const [label, r, text] of [
          ["the non-TEST refusal", notWholeWord, MARKER_NOT_WHOLE_WORD],
          ["the PRODUCTION refusal", prodMarker, MARKER_PROD],
          ["the success path", ok, MARKER_OK],
        ] as const) {
          expect(
            r.out,
            `${label} PRINTED the marker text. This log is public.`,
          ).not.toContain(text);
        }

        // ⛔ CALIBRATION — THE REVIEWER'S EXACT MUTANT. Neuter all three refusal
        // branches, leaving the SELECT plus an unconditional `echo which_database: OK`.
        // Every assertion in both test files passed against that mutant before this
        // block existed; here EVERY fixture must go green, which is what makes the
        // assertions above evidence rather than decoration.
        const NULL_IF = 'if [ -z "${marker}" ]; then';
        // ⭐ RE-ANCHORED 2026-09-18 (F-R2-02). Both predicates were bare `if grep …`,
        // which is FAIL-OPEN: grep exits >1 when it cannot evaluate, and a bare `if`
        // reads that as "no match" — so an unevaluated PROD refusal PASSED. They are
        // now rc-bounded and carry `-a`. The branch each fixture must gut is the
        // VERDICT `if`, not the `grep` line, so gutting leaves the rc capture intact.
        // ⛔ EACH ANCHOR CARRIES ITS OWN ERROR LINE. After F-R2-02 the step holds FOUR
        // `if [ "${rc}" … ]` branches (two rc-bound MEASURE_FAILs and two verdicts) plus
        // the psql-failure branch, so a bare `if [ "${rc}" -ne 0 ]; then` anchor matches
        // the FIRST one — the psql check — and guts the wrong branch while the real
        // refusals stand. Measured 2026-09-18: that mis-gut read as "the step STILL
        // refused", which looks like a live control and is actually a bad anchor.
        const WHOLE_WORD_IF =
          'if [ "${rc}" -ne 0 ]; then\n  echo "::error::the database identity marker does not name TEST';
        const PROD_IF =
          'if [ "${rc}" -eq 0 ]; then\n  echo "::error::the database identity marker names PRODUCTION';
        // The two rc-bound MEASURE_FAILs refuse an UNEVALUATED predicate. They are
        // refusal branches too, so a calibration that leaves them armed cannot reach
        // the pass path either.
        const TEST_MEASURE_FAIL =
          'if [ "${rc}" -gt 1 ]; then\n  echo "::error::MEASURE_FAIL: the TEST-marker';
        const PROD_MEASURE_FAIL =
          'if [ "${rc}" -gt 1 ]; then\n  echo "::error::MEASURE_FAIL: the PROD-refusal';
        // ⛔ REPLACE THE `if` LINE ONLY, KEEPING THE REST OF THE ANCHOR. Each anchor
        // spans two lines (the `if` plus the head of its error line) so it is unique;
        // substituting the WHOLE anchor with `if false; then` would delete the head of
        // that echo and leave its tail as a stray shell word — a syntax error, which
        // exits 2 and reads as "the branch still refused" rather than as a broken mutant.
        const gutBranch = (branch: string): string =>
          branch.replace(/^if \[[^\]]*\]; then/, "if false; then");
        let gutted = script;
        for (const branch of [
          NULL_IF,
          WHOLE_WORD_IF,
          PROD_IF,
          TEST_MEASURE_FAIL,
          PROD_MEASURE_FAIL,
        ]) {
          expect(
            gutted,
            `CALIBRATION: the branch \`${branch}\` was not found in the extracted script`,
          ).toContain(branch);
          gutted = gutted.replace(branch, gutBranch(branch));
        }
        for (const [label, mode, text] of [
          ["a NULL marker", "null", ""],
          [
            "a marker that does not name TEST as a whole word",
            "text",
            MARKER_NOT_WHOLE_WORD,
          ],
          ["a marker naming PRODUCTION", "text", MARKER_PROD],
        ] as const) {
          expect(
            runMarker(gutted, mode, text).status,
            `CALIBRATION: with all three refusal branches replaced by \`if false\`, the step STILL ` +
              `refused ${label}. The assertions above are then measuring something other than ` +
              `those branches.`,
          ).toBe(0);
        }
        // And each branch on its own, so a single deletion cannot hide behind a sibling.
        expect(
          runMarker(
            script.replace(PROD_IF, gutBranch(PROD_IF)),
            "text",
            MARKER_PROD,
          ).status,
          "CALIBRATION: the PRODUCTION-marker refusal is not produced by its own branch",
        ).toBe(0);
        expect(
          runMarker(
            script.replace(WHOLE_WORD_IF, gutBranch(WHOLE_WORD_IF)),
            "text",
            MARKER_NOT_WHOLE_WORD,
          ).status,
          "CALIBRATION: the not-a-whole-word refusal is not produced by its own branch",
        ).toBe(0);
        const noNull = runMarker(
          script.replace(NULL_IF, gutBranch(NULL_IF)),
          "null",
        );
        expect(
          noNull.out,
          "CALIBRATION: the NULL diagnosis survived the deletion of the NULL branch — the " +
            "message is coming from somewhere else",
        ).not.toContain("NULL");
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it("the step is byte-identical to test-restore-from-baseline.yml's copy, as its comment claims", () => {
      const here = extractRunScript(WF, MARKER_STEP).trimEnd();
      const there = extractRunScript(RESTORE, MARKER_STEP).trimEnd();
      expect(here, `${WF_PATH} has no ${MARKER_STEP} script`).not.toBe("");
      expect(
        here,
        "the `Which database am I on` step DRIFTED from test-restore-from-baseline.yml's. " +
          "This step's own comment says it is copied VERBATIM including its two hard-coded " +
          "marker regexes, and `test-restore-workflow-wiring.test.ts` pins THOSE regexes to " +
          "the restore script's defaults — a chain that only reaches this workflow while the " +
          "copy is exact. Re-sync it; do not tighten one side alone.",
      ).toBe(there);
      calibrate(
        "the marker byte-identity pin bites on a one-token drift",
        (s) => s.replace("grep -aEiq 'prod'", "grep -aEiq 'prodx'"),
        (t) => extractRunScript(t, MARKER_STEP).trimEnd() === there,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // The affirmative applied-set check, on BOTH environments. EXECUTED.
  // ---------------------------------------------------------------------------
  describe("the applies assert that something was APPLIED, not merely that nothing reverted", () => {
    /**
     * ⛔ THE DEFECT. `grep -Eiq reverted` is a NEGATIVE check: a pattern that matches
     * nothing returns 1 and reads as CLEAN. So a `db push` that applied ZERO
     * migrations was indistinguishable from one that applied the merge — and on the
     * TEST side it still green-lit the PROD apply. That is not hypothetical here:
     * Phase 164.8-04 seeded TEST's ledger with 266 CLI-shaped rows whose `statements`
     * column is a provenance sentence and never a claim the SQL executed on TEST, and
     * `db push --include-all` SKIPS any version already in `schema_migrations`. The
     * phase's central claim is "TEST is the stage every migration crosses before
     * PROD"; before this check, nothing measured the crossing.
     */
    /**
     * ⛔ THE PUSH BRANCH ECHOES THE CONFIRMATION PROMPT, AND THAT IS THE WHOLE POINT.
     * It did not, until 2026-09-09, and that omission made the partial-apply arm below
     * a FICTION: with no prompt echo in the push log, a whole-stdout scrape of `applied`
     * happened to return only the versions that really applied, so the mismatch was
     * detected and the arm went RED for a reason the real CLI would never have produced.
     * MEASURED: reverting the workflow to that scrape with this stub prompt-less leaves
     * the partial-apply arm below GREEN; with the echo restored, the same revert reddens
     * it. Run 34200188676 (push, 2026-09-08 — the last run that actually applied a
     * migration) shows what a non-interactive `supabase db push` really prints:
     *
     *   Connecting to remote database...
     *   Do you want to push these migrations to the remote database?
     *    • 20260908120000_drop_create_allocator_connected_strategy.sql
     *
     *    [Y/n]
     *   Applying migration 20260908120000_drop_create_allocator_connected_strategy.sql...
     *   Finished supabase db push.
     *
     * — i.e. the PLANNED set appears in the push log verbatim, whatever was applied. A
     * no-op push prints "Remote database is up to date." and nothing else, which is why
     * the empty case is modelled as its own branch and not as an empty bullet list.
     */
    const SUPABASE_STUB = [
      "#!/usr/bin/env bash",
      'if [ "$1" = "link" ]; then echo "Finished supabase link."; exit 0; fi',
      // ⛔ THE STUB'S `migration list` USED TO PRINT THE HEADER AND NOTHING ELSE, and that
      // was itself the F1 shape: a transcript the C-0331 check "verified" while reading no
      // migration version at all. It went unnoticed because the check was purely NEGATIVE
      // — `grep -q` found no `reverted`, returned 1, and the group closed green. The moment
      // the positive floor landed, every arm driving this stub reddened with MEASURE_FAIL,
      // which is the finding reproducing itself against the repo's own model of the CLI.
      // `${STUB_LIST_VERSIONS-…}` (no colon) so a test can set it EMPTY to get the
      // header-only transcript back deliberately, rather than by omission.
      'if [ "$1" = "migration" ]; then',
      '  echo "        Local      | Remote     | Time (UTC)"',
      "  for v in ${STUB_LIST_VERSIONS-20260101000000}; do",
      '    echo "   ${v} | ${v} | 2026-01-01 00:00:00"',
      "  done",
      "  exit 0",
      "fi",
      "dry=0",
      'for a in "$@"; do if [ "$a" = "--dry-run" ]; then dry=1; fi; done',
      'echo "Connecting to remote database..."',
      'if [ -z "${STUB_PLAN_VERSIONS:-}" ]; then',
      '  echo "Remote database is up to date."',
      "  exit 0",
      "fi",
      'if [ "${dry}" = "1" ]; then',
      '  echo "Would push these migrations:"',
      '  for v in ${STUB_PLAN_VERSIONS:-}; do echo " • ${v}_stub.sql"; done',
      '  echo "Finished supabase db push."',
      "  exit 0",
      "fi",
      'echo "Do you want to push these migrations to the remote database?"',
      '  for v in ${STUB_PLAN_VERSIONS:-}; do echo " • ${v}_stub.sql"; done',
      'echo ""',
      'echo " [Y/n]"',
      '  for v in ${STUB_PUSH_VERSIONS:-}; do echo "Applying migration ${v}_stub.sql..."; done',
      'echo "Finished supabase db push."',
      "",
    ].join("\n");

    const V1 = "20260101000000";
    const V2 = "20260102000000";

    /**
     * Phase 248 (SQLG-04): the TEST step now reads `supabase_migrations.schema_migrations`
     * through `psql`. The stub prints each whitespace-separated token of `STUB_LEDGER` as
     * one `version|class` row and, with `LEDGER_STUB_MODE=fail`, THEN fails with a
     * host-and-address-bearing message. Rows first, then the failure, so that neutering
     * the psql refusal leaves a parseable ledger and the mutant measures that refusal alone.
     */
    const LEDGER_PSQL_STUB = [
      "#!/usr/bin/env bash",
      'for row in ${STUB_LEDGER:-}; do printf \'%s\\n\' "${row}"; done',
      'if [ "${LEDGER_STUB_MODE:-ok}" = "fail" ]; then',
      `  echo 'connection to server at "pooler.example.invalid" (203.0.113.7), port 5432 failed' >&2`,
      "  exit 2",
      "fi",
      "",
    ].join("\n");

    const TEST_DSN = "postgres://u@pooler.example.invalid:5432/postgres";
    const versionPath = (v: string): string =>
      `supabase/migrations/${v}_stub.sql`;
    const DOWN_PATH = "supabase/migrations/down/20261010130000-rollback.sql";
    const ZEROS = "0".repeat(40);
    const NOT_A_COMMIT = "a".repeat(40);

    /** One scenario of the TEST push step. `plan`/`pushed` default to the zero-applied push. */
    interface TestScenario {
      plan?: string[];
      pushed?: string[];
      isPush: boolean;
      ledger?: string;
      ledgerMode?: "fail";
      repo?: {
        earlier?: Record<string, string>;
        before: Record<string, string>;
        after?: Record<string, string>;
        remove?: readonly string[];
      };
      env?: Record<string, string>;
    }
    // Phase 248 (CR-01): a push run now ALWAYS reads its range, so a push scenario with no
    // explicit history gets the realistic one: every version it applied was ADDED by it.
    // The `proven` step also runs `git log` per ledger-applied version on EVERY run, so a
    // dispatch scenario needs a repository too.
    const defaultPushRepo = (sc: TestScenario): TestScenario["repo"] =>
      sc.repo ?? {
        before: { "README.md": "x\n" },
        after: Object.fromEntries(
          (sc.pushed ?? []).map((v) => [versionPath(v), "select 1;\n"]),
        ),
      };
    const runTestStep = (
      script: string,
      sc: TestScenario,
    ): { status: number; out: string; githubOutput: string } =>
      runScript(
        script,
        {
          TEST_DB_SESSION_URL: TEST_DSN,
          IS_PUSH: sc.isPush ? "true" : "false",
          // The PLANNED set reaches the stub as well as the dry-run FILE: the push log
          // the stub emits echoes the confirmation prompt, and that prompt lists the plan.
          STUB_PLAN_VERSIONS: (sc.plan ?? []).join(" "),
          STUB_PUSH_VERSIONS: (sc.pushed ?? []).join(" "),
          STUB_LEDGER: sc.ledger ?? "",
          ...(sc.ledgerMode ? { LEDGER_STUB_MODE: sc.ledgerMode } : {}),
          ...(sc.env ?? {}),
        },
        {
          stubs: {
            supabase: SUPABASE_STUB,
            psql: LEDGER_PSQL_STUB,
            timeout: TIMEOUT_STUB,
          },
          files: {
            "test-dry-run.txt": (sc.plan ?? [])
              .map((v) => ` • ${v}_stub.sql\n`)
              .join(""),
          },
          repo: defaultPushRepo(sc),
        },
      );

    /**
     * The defang idiom: replace exactly one refusal's `exit 1` (the first one after its
     * unique `::error::` text) with `:`. Asserts the mutant differs and that the span
     * between the text and the `exit 1` holds no other `exit 1`, so the mutant removes
     * THIS refusal and no other.
     */
    const neuterRefusal = (script: string, errText: string): string => {
      const at = script.indexOf(errText);
      expect(
        at,
        `CALIBRATION: the refusal text ${JSON.stringify(errText)} was not found to neuter`,
      ).toBeGreaterThanOrEqual(0);
      const exitAt = script.indexOf("exit 1", at);
      expect(
        exitAt,
        `CALIBRATION: no \`exit 1\` follows ${JSON.stringify(errText)}`,
      ).toBeGreaterThan(at);
      const mutant = `${script.slice(0, exitAt)}:${script.slice(exitAt + "exit 1".length)}`;
      expect(
        mutant,
        `CALIBRATION: neutering ${JSON.stringify(errText)} changed nothing`,
      ).not.toBe(script);
      return mutant;
    };

    it(
      "EXECUTED (TEST): the push must apply exactly what its dry-run planned, and not nothing",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const seededRepo = {
          before: { [versionPath(V1)]: "select 1;\n" },
          after: { [versionPath(V1)]: "select 1; -- edited\n" },
        };

        const applied = runTestStep(script, {
          plan: [V1, V2],
          pushed: [V1, V2],
          isPush: true,
          ledger: `${V1}|applied ${V2}|applied`,
        });
        expect(
          applied.status,
          `the TEST push step exited ${applied.status} when the push applied exactly the two ` +
            `versions the dry-run planned; it must exit 0.\n${applied.out}`,
        ).toBe(0);
        expect(applied.githubOutput).toContain("noop_verdict=applied");
        const provenLine = applied.githubOutput
          .split("\n")
          .find((l) => l.startsWith("proven_versions="));
        expect(
          provenLine,
          "the step did not publish proven_versions to GITHUB_OUTPUT",
        ).toBeDefined();
        expect(provenLine).toContain(V1);
        expect(provenLine).toContain(V2);

        const short = runTestStep(script, {
          plan: [V1, V2],
          pushed: [V1],
          isPush: true,
          ledger: `${V1}|applied`,
        });
        expect(
          short.status,
          `the TEST push step exited ${short.status} when the push applied ONE of the TWO ` +
            `versions its own dry-run planned; it must exit 1.\n${short.out}`,
        ).toBe(1);
        expect(short.out).toContain(
          "did NOT apply the set its own dry-run planned",
        );
        expect(
          short.out,
          "the mismatch does not name the version that went missing",
        ).toContain(V2);

        const nothingOnPush = runTestStep(script, {
          isPush: true,
          ledger: `${V1}|seeded`,
          repo: seededRepo,
        });
        expect(
          nothingOnPush.status,
          `⛔ THE CENTRAL DEFECT. The TEST push step exited ${nothingOnPush.status} when the ` +
            `push applied ZERO migrations on a push-to-main run and the changed version's ledger ` +
            `row is a SEEDED provenance sentence. This is exactly the ledger-shadow state Phase ` +
            `164.8-04's seeded rows can produce, and it used to pass — the reverted-grep matched ` +
            `nothing and read as clean, and the PROD apply was green-lit by a stage nothing ` +
            `crossed.\n${nothingOnPush.out}`,
        ).toBe(1);
        expect(nothingOnPush.out).toContain("ZERO migrations");
        expect(
          nothingOnPush.out,
          "the zero-applied refusal does not name the ledger cause an operator has to look at",
        ).toContain("schema_migrations");

        const nothingOnDispatch = runTestStep(script, {
          isPush: false,
          ledger: `${V1}|applied`,
        });
        expect(
          nothingOnDispatch.status,
          `the TEST push step exited ${nothingOnDispatch.status} when the push applied nothing ` +
            `on a workflow_dispatch. A dispatch with zero applied is still tolerated on TEST, ` +
            `but it no longer bypasses anything: the PROD apply checks the proof set ` +
            `(proven_versions / noop_verdict).\n${nothingOnDispatch.out}`,
        ).toBe(0);
        expect(nothingOnDispatch.out).toContain("tolerated");
        expect(nothingOnDispatch.githubOutput).toContain(
          "noop_verdict=dispatch-noop",
        );

        // Calibration: delete the zero-applied guard. The suite must then stop failing
        // on the empty push — which is the state the whole check exists for.
        const GUARD_RE =
          /if \[ "\$\{IS_PUSH\}" = "true" \] && \[ "\$\{applied_n\}" -eq 0 \]; then\n[\s\S]*?\nfi\n/;
        const guard = script.match(GUARD_RE);
        expect(guard, "CALIBRATION: the zero-applied guard was not found").not.toBeNull();
        // Nested blocks are indented, so the first column-0 `fi` closes the WHOLE branch.
        expect(guard?.[0]).toContain("never executed on TEST:");
        expect(guard?.[0]).toContain("no-version-changed");
        expect(
          script.slice((guard?.index ?? 0) + (guard?.[0].length ?? 0)),
          "CALIBRATION: the column-0 `fi` anchor ended the branch early; the publishing tail is not after it",
        ).toContain("proven-on-TEST");
        const defanged = script.replace(GUARD_RE, "");
        expect(
          defanged,
          "CALIBRATION: the zero-applied guard was not found to remove",
        ).not.toBe(script);
        const defangedRun = runTestStep(defanged, {
          isPush: true,
          ledger: `${V1}|seeded`,
          repo: seededRepo,
        });
        expect(
          defangedRun.status,
          "CALIBRATION: the step still exited non-zero on a seeded-version push with its zero-applied " +
            "guard deleted — this test is not measuring the guard\n" +
            defangedRun.out,
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (TEST): a down/-only push is tolerated as exactly no-version-changed, and an unreadable range or ledger is a refusal",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const downOnly = {
          before: { [versionPath(V1)]: "select 1;\n" },
          after: { [DOWN_PATH]: "select 2;\n" },
        };

        const noVersion = runTestStep(script, {
          isPush: true,
          ledger: `${V1}|applied`,
          repo: downOnly,
        });
        expect(
          noVersion.status,
          `⛔ this phase's OWN merge push edits only supabase/migrations/down/ and applies zero ` +
            `versions; the step exited ${noVersion.status}, so every such push would refuse ` +
            `and block the PROD apply.\n${noVersion.out}`,
        ).toBe(0);
        expect(noVersion.out).toContain("noop_verdict=no-version-changed");
        expect(
          noVersion.out,
          "the tolerated no-op does not NAME the paths it tolerated",
        ).toContain(DOWN_PATH);
        expect(noVersion.githubOutput).toContain("noop_verdict=no-version-changed");
        expect(
          noVersion.githubOutput
            .split("\n")
            .find((l) => l.startsWith("proven_versions=")),
        ).toContain(V1);

        // The three range refusals, one scenario each. Every one ends in `ZERO migrations`
        // plus the helper's own reason, and every one must stay a refusal.
        const rangeCases = [
          {
            label: "an all-zero before-sha",
            env: { PUSH_BEFORE_SHA: ZEROS },
            reason: "all zeros",
          },
          {
            label: "a forced push",
            env: { PUSH_FORCED: "true" },
            reason: "a forced push",
          },
          {
            label: "a before-sha that is not a commit in the clone",
            env: { PUSH_BEFORE_SHA: NOT_A_COMMIT },
            reason: "not a commit in this clone",
          },
        ] as const;
        const rangeScenario = (env: Record<string, string>): TestScenario => ({
          isPush: true,
          ledger: `${V1}|applied`,
          repo: downOnly,
          env,
        });
        for (const c of rangeCases) {
          const r = runTestStep(script, rangeScenario(c.env));
          expect(
            r.status,
            `${c.label} exited ${r.status}; an unreadable range must refuse, because empty ` +
              `output would otherwise read as no-version-changed.\n${r.out}`,
          ).toBe(1);
          expect(r.out).toContain("the TEST push could not read the pushed range");
          expect(r.out).toContain(c.reason);
        }

        // (a) range unreadable: neuter the refusal and every one of the three exits 0,
        // because an empty pushed_files reads as no-version-changed.
        // The name-status read is the SECOND fail-closed layer over the same before-sha, so it
        // is neutered too: this calibration measures "no range refusal anywhere", and the
        // name-status refusal gets its own scenario and calibration below.
        const noRangeRefusal = neuterRefusal(
          neuterRefusal(script, "the TEST push could not read the pushed range"),
          "name-status could not be read",
        );
        for (const c of rangeCases) {
          const r = runTestStep(noRangeRefusal, rangeScenario(c.env));
          expect(
            r.status,
            `CALIBRATION (a): with the range-unreadable refusal neutered, ${c.label} still ` +
              `exited ${r.status}; this scenario is not measuring that refusal.\n${r.out}`,
          ).toBe(0);
        }

        // Ledger-read refusals, each on a dispatch run so the zero branch is not involved.
        const dispatch = (
          ledger: string,
          ledgerMode?: "fail",
        ): TestScenario => ({ isPush: false, ledger, ledgerMode });

        const psqlFails = runTestStep(script, dispatch(`${V1}|applied`, "fail"));
        expect(psqlFails.status).toBe(1);
        expect(psqlFails.out).toContain("could not be read (psql exited 2)");
        for (const secret of ["pooler.example.invalid", "203.0.113.7"]) {
          expect(
            psqlFails.out,
            `psql's stderr leaked ${secret} into a public CI log`,
          ).not.toContain(secret);
        }
        const garbage = runTestStep(script, dispatch(`${V1}|applied garbage`));
        expect(garbage.status).toBe(1);
        expect(garbage.out).toContain("unparseable row(s)");
        const empty = runTestStep(script, dispatch(""));
        expect(empty.status).toBe(1);
        expect(empty.out).toContain("no row at all");

        // (b) ledger psql failure.
        const noPsqlRefusal = neuterRefusal(script, "could not be read (psql exited");
        const bMut = runTestStep(noPsqlRefusal, dispatch(`${V1}|applied`, "fail"));
        expect(
          bMut.status,
          `CALIBRATION (b): with the ledger psql refusal neutered the failing-psql scenario still ` +
            `exited ${bMut.status}.\n${bMut.out}`,
        ).toBe(0);
        // (c) unparseable row.
        const noBadRowRefusal = neuterRefusal(script, "unparseable row(s)");
        const cMut = runTestStep(noBadRowRefusal, dispatch(`${V1}|applied garbage`));
        expect(
          cMut.status,
          `CALIBRATION (c): with the unparseable-row refusal neutered the garbage scenario still ` +
            `exited ${cMut.status}.\n${cMut.out}`,
        ).toBe(0);
        // (d) empty ledger.
        const noEmptyRefusal = neuterRefusal(script, "no row at all");
        const dMut = runTestStep(noEmptyRefusal, dispatch(""));
        expect(
          dMut.status,
          `CALIBRATION (d): with the empty-ledger refusal neutered the empty-ledger scenario ` +
            `still exited ${dMut.status}.\n${dMut.out}`,
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (TEST): every changed version is classified by its ledger row; seeded, recorded-only, no-row and unclassifiable refuse, applied is tolerated",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const p1 = versionPath(V1);
        const p2 = versionPath(V2);
        const BAD_NAME = "supabase/migrations/notaversion.sql";
        const REFUSED_TEXT = "never executed on TEST:";
        const UNCLASSIFIABLE_TEXT = "whose name is not <14-digit version>";
        const push = (
          ledger: string,
          repo: TestScenario["repo"],
        ): TestScenario => ({ isPush: true, ledger, repo });
        const editV1 = {
          before: { [p1]: "select 1;\n" },
          after: { [p1]: "select 1; -- edited\n" },
        };
        const editBoth = {
          before: { [p1]: "select 1;\n", [p2]: "select 2;\n" },
          after: { [p1]: "select 1; -- e\n", [p2]: "select 2; -- e\n" },
        };

        const REFUSALS: Array<{
          label: string;
          sc: TestScenario;
          expectOut: string[];
        }> = [
          {
            label: "a seeded ledger row",
            sc: push(`${V1}|seeded`, editV1),
            expectOut: [`pushed ${V1}: TEST ledger row is 'seeded'`],
          },
          {
            label: "a recorded-only ledger row",
            sc: push(`${V1}|recorded-only`, editV1),
            expectOut: [`pushed ${V1}: TEST ledger row is 'recorded-only'`, "recorded-only"],
          },
          {
            label: "a version with no ledger row",
            sc: push(`${V1}|applied`, {
              before: { [p1]: "select 1;\n" },
              after: { [p2]: "select 2;\n" },
            }),
            expectOut: [`pushed ${V2}: TEST ledger row is 'no-row'`, `${V2}(no-row)`],
          },
          {
            label: "one applied and one seeded version",
            sc: push(`${V1}|applied ${V2}|seeded`, editBoth),
            expectOut: [
              `pushed ${V1}: TEST ledger row is 'applied'`,
              `pushed ${V2}: TEST ledger row is 'seeded'`,
              `${V2}(seeded)`,
            ],
          },
          {
            label: "a changed file that is not a <14-digit>_<name>.sql version",
            sc: push(`${V1}|applied`, {
              before: { [p1]: "select 1;\n" },
              after: { [BAD_NAME]: "select 3;\n" },
            }),
            expectOut: [BAD_NAME],
          },
        ];
        for (const r of REFUSALS) {
          const run = runTestStep(script, r.sc);
          expect(
            run.status,
            `${r.label} exited ${run.status}; a version that never executed on TEST (or cannot be ` +
              `classified) must refuse, or the PROD apply is green-lit by a stage nothing crossed.\n${run.out}`,
          ).toBe(1);
          expect(run.out).toContain("ZERO migrations");
          expect(run.out).toContain("schema_migrations");
          for (const needle of r.expectOut) expect(run.out).toContain(needle);
          expect(
            run.out,
            `${r.label}: the refusal still recommends a dispatch re-run, the 2026-09-12 path that applied migrations to PROD`,
          ).not.toContain("gh workflow run supabase-migrate.yml");
          expect(
            run.githubOutput,
            `${r.label}: a refused step must not publish a tolerated verdict`,
          ).not.toContain("already-applied-on-test");
        }
        // The mixed case names V2 as the refused version and does NOT name V1 in the refused list.
        const mixed = runTestStep(script, REFUSALS[3].sc);
        expect(mixed.out).not.toContain(`${V1}(applied)`);

        // The tolerated paths: an edited and a DELETED version whose row holds real SQL.
        const edited = runTestStep(script, push(`${V1}|applied`, editV1));
        const deleted = runTestStep(
          script,
          push(`${V1}|applied`, { before: { [p1]: "select 1;\n" }, remove: [p1] }),
        );
        for (const [label, run] of [
          ["an edited applied version", edited],
          ["a deleted applied version", deleted],
        ] as const) {
          expect(
            run.status,
            `${label} exited ${run.status}; it is tolerated on TEST as already-applied-on-test.\n${run.out}`,
          ).toBe(0);
          expect(run.out).toContain("noop_verdict=already-applied-on-test");
          expect(run.out).toContain("tolerates ONLY no-version-changed");
          expect(run.githubOutput).toContain("noop_verdict=already-applied-on-test");
        }

        // Calibration, one neutered refusal at a time: every scenario above that refuses
        // through this `exit 1` must stop refusing, or it is not measuring the refusal.
        const noClassRefusal = neuterRefusal(script, REFUSED_TEXT);
        for (const r of REFUSALS.slice(0, 4)) {
          const run = runTestStep(noClassRefusal, r.sc);
          expect(
            run.status,
            `CALIBRATION: with the never-executed refusal neutered, ${r.label} still exited ` +
              `${run.status}; this scenario is not measuring that refusal.\n${run.out}`,
          ).toBe(0);
        }
        const noUnclassifiableRefusal = neuterRefusal(script, UNCLASSIFIABLE_TEXT);
        const calU = runTestStep(noUnclassifiableRefusal, REFUSALS[4].sc);
        expect(
          calU.status,
          `CALIBRATION: with the unclassifiable refusal neutered the not-a-version scenario still ` +
            `exited ${calU.status}.\n${calU.out}`,
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    const V3 = "20260103000000";
    /** The versions in the `proven_versions=` line of a step run, as a list. */
    const provenOf = (run: { githubOutput: string }): string[] => {
      const line = run.githubOutput
        .split("\n")
        .find((l) => l.startsWith("proven_versions="));
      expect(line, "the step did not publish proven_versions").toBeDefined();
      return (line ?? "")
        .slice("proven_versions=".length)
        .split(" ")
        .filter(Boolean);
    };

    it(
      "EXECUTED (TEST): proven_versions holds ONLY ledger rows whose SQL ran, never a seeded or recorded-only one (SFH-1)",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const sc: TestScenario = {
          isPush: false,
          ledger: `${V1}|seeded ${V2}|recorded-only ${V3}|applied`,
        };
        const run = runTestStep(script, sc);
        expect(run.status, run.out).toBe(0);
        expect(
          provenOf(run),
          "proven_versions must be exactly the one version whose ledger row is `applied`. A seeded " +
            "or recorded-only row in the proof set lets the PROD apply ship a migration that never ran on TEST.",
        ).toEqual([V3]);
        // Calibration: loosen `== "applied"` to `!= ""` and the seeded and recorded-only rows
        // join the proof set, so the scenario's own assertion must flip.
        const mutant = script.replace('$2 == "applied"', '$2 != ""');
        expect(
          mutant,
          'CALIBRATION: the `$2 == "applied"` filter was not found to loosen',
        ).not.toBe(script);
        const loose = runTestStep(mutant, sc);
        expect(
          provenOf(loose).sort(),
          'CALIBRATION: with `== "applied"` loosened to `!= ""` the proof set did not widen; this scenario is not measuring the filter.',
        ).toEqual([V1, V2, V3]);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (TEST): a version whose file was edited after TEST ran it is kept out of proven_versions unless this run applied it (CR-01)",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const p1 = versionPath(V1);
        const p2 = versionPath(V2);

        // (a) A pushed range that EDITED an applied version, applying nothing. TEST tolerates it,
        // but the edited body never ran there, so V1 must not be proven; V2 (untouched) stays.
        const editedOnly: TestScenario = {
          isPush: true,
          ledger: `${V1}|applied ${V2}|applied`,
          repo: {
            before: { [p1]: "select 1;\n" },
            after: { [p1]: "select 1; -- edited\n" },
          },
        };
        const a = runTestStep(script, editedOnly);
        expect(a.status, a.out).toBe(0);
        expect(a.githubOutput).toContain("noop_verdict=already-applied-on-test");
        expect(
          provenOf(a),
          "CR-01 (i): an applied version this push edited in place is in proven_versions, so the PROD apply would ship an edited body that never ran on TEST.",
        ).toEqual([V2]);

        // (b) The same edit ALONGSIDE a new version this push applied. The range must be read
        // even though applied_n > 0, or V1 stays proven by its old row.
        const newPlusEdited: TestScenario = {
          isPush: true,
          plan: [V2],
          pushed: [V2],
          ledger: `${V1}|applied ${V2}|applied`,
          repo: {
            before: { [p1]: "select 1;\n" },
            after: { [p1]: "select 1; -- edited\n", [p2]: "select 2;\n" },
          },
        };
        const b = runTestStep(script, newPlusEdited);
        expect(b.status, b.out).toBe(0);
        expect(b.githubOutput).toContain("noop_verdict=applied");
        expect(
          provenOf(b),
          "CR-01 (i): a push that adds V2 and edits V1 must prove V2 only.",
        ).toEqual([V2]);

        // (c) A file with more than one commit on the ref, on a push that changed no version and
        // on a dispatch alike: the edit is older than this run, so only the history shows it.
        const multiRepo = {
          earlier: { [p1]: "select 1;\n" },
          before: { [p1]: "select 1; -- edited\n" },
          after: { [DOWN_PATH]: "select 9;\n" },
        };
        const cPush = runTestStep(script, {
          isPush: true,
          ledger: `${V1}|applied ${V2}|applied`,
          repo: multiRepo,
        });
        expect(cPush.status, cPush.out).toBe(0);
        expect(cPush.githubOutput).toContain("noop_verdict=no-version-changed");
        expect(
          provenOf(cPush),
          "CR-01 (ii): a version file with two commits on this ref is in proven_versions on a push.",
        ).toEqual([V2]);
        const cDispatch = runTestStep(script, {
          isPush: false,
          ledger: `${V1}|applied ${V2}|applied`,
          repo: multiRepo,
        });
        expect(cDispatch.status, cDispatch.out).toBe(0);
        expect(
          provenOf(cDispatch),
          "CR-01 (ii): a version file with two commits on this ref is in proven_versions on a dispatch, which is the path (b) says can never reach PROD unproven.",
        ).toEqual([V2]);

        // (d) A version THIS run applied stays proven, though its file was edited and has two
        // commits: its body just ran on TEST.
        const appliedHere: TestScenario = {
          isPush: true,
          plan: [V1],
          pushed: [V1],
          ledger: `${V1}|applied`,
          repo: {
            earlier: { [p1]: "select 1;\n" },
            before: { [p1]: "select 1; -- edited\n" },
            after: { [p1]: "select 1; -- edited again\n" },
          },
        };
        const d = runTestStep(script, appliedHere);
        expect(d.status, d.out).toBe(0);
        expect(
          provenOf(d),
          "a version this run applied must stay proven even when its file has several commits",
        ).toEqual([V1]);

        // (e) A RENAME WITH AN EDIT. `--no-renames` reports it as a delete plus an add of the SAME
        // version, so "added" cannot mean "new": V1 is both. The new name has one commit, so a
        // per-file history of the new name alone also misses it. Push and dispatch alike.
        const renamedPath = `supabase/migrations/${V1}_renamed.sql`;
        const renameRepo = {
          before: { [p1]: "select 1;\n" },
          after: { [renamedPath]: "select 1; -- edited and renamed\n" },
          remove: [p1],
        };
        const eRenamePush = runTestStep(script, {
          isPush: true,
          ledger: `${V1}|applied ${V2}|applied`,
          repo: renameRepo,
        });
        expect(eRenamePush.status, eRenamePush.out).toBe(0);
        expect(
          provenOf(eRenamePush),
          "CR-01: a rename-with-edit of an applied version is in proven_versions on a push (delete + add of one version).",
        ).toEqual([V2]);
        const eRenameDispatch = runTestStep(script, {
          isPush: false,
          ledger: `${V1}|applied ${V2}|applied`,
          repo: renameRepo,
        });
        expect(eRenameDispatch.status, eRenameDispatch.out).toBe(0);
        expect(
          provenOf(eRenameDispatch),
          "CR-01 (ii): a rename-with-edit of an applied version is in proven_versions on a dispatch; the history count must follow the version, not the file's current name.",
        ).toEqual([V2]);

        // Calibrations: each exclusion neutered flips ITS scenarios. ⚠️ On a FULL clone the two
        // exclusions overlap: a file edited inside the range has, by construction, two commits on
        // the ref, so (ii) alone already catches scenarios (a) and (b). (i) is the layer that
        // still holds if the clone ever stops being full, and it cannot be measured alone in a
        // full-history fixture. So (a) and (b) are calibrated with BOTH exclusions neutered, and
        // (c) with (ii) neutered alone.
        const neuterEdited = script.replace(
          `"\${edited_versions}" "\${multi_commit}"`,
          `"" "\${multi_commit}"`,
        );
        expect(neuterEdited, "CALIBRATION (i): the edited-versions exclusion was not found").not.toBe(script);
        const neuterMulti = script.replace(
          '"${commits_n}" -gt 1 ]',
          '"${commits_n}" -gt 99 ]',
        );
        expect(neuterMulti, "CALIBRATION (ii): the multi-commit threshold was not found").not.toBe(script);
        const neuterBoth = neuterEdited.replace(
          '"${commits_n}" -gt 1 ]',
          '"${commits_n}" -gt 99 ]',
        );
        expect(neuterBoth).not.toBe(neuterEdited);
        expect(
          provenOf(runTestStep(neuterBoth, editedOnly)).sort(),
          "CALIBRATION (i)+(ii): with both exclusions removed, scenario (a) still excluded V1",
        ).toEqual([V1, V2]);
        expect(
          provenOf(runTestStep(neuterBoth, newPlusEdited)).sort(),
          "CALIBRATION (i)+(ii): with both exclusions removed, scenario (b) still excluded V1",
        ).toEqual([V1, V2]);
        expect(
          provenOf(runTestStep(neuterMulti, {
            isPush: false,
            ledger: `${V1}|applied ${V2}|applied`,
            repo: multiRepo,
          })).sort(),
          "CALIBRATION (ii): with the multi-commit exclusion removed, scenario (c) still excluded V1",
        ).toEqual([V1, V2]);

        expect(
          provenOf(runTestStep(neuterBoth, {
            isPush: true,
            ledger: `${V1}|applied ${V2}|applied`,
            repo: renameRepo,
          })).sort(),
          "CALIBRATION (i)+(ii): with both exclusions removed, the rename-with-edit push still excluded V1",
        ).toEqual([V1, V2]);
        // The history count follows the VERSION: pin it to the new name alone (what a shell glob
        // over existing files would have read) and the dispatch rename scenario must flip.
        const newNameOnly = script.replace(
          '"supabase/migrations/${v}_*.sql"',
          '"supabase/migrations/${v}_renamed.sql"',
        );
        expect(newNameOnly, "CALIBRATION (ii): the version-wide history pathspec was not found").not.toBe(script);
        expect(
          provenOf(runTestStep(newNameOnly, {
            isPush: false,
            ledger: `${V1}|applied ${V2}|applied`,
            repo: renameRepo,
          })).sort(),
          "CALIBRATION (ii): with the history pathspec pinned to the new name, the rename-with-edit dispatch still excluded V1",
        ).toEqual([V1, V2]);

        const neuterUnion = script.replace(
          `printf '%s\\n%s\\n' "\${applied}" "\${candidates}"`,
          `printf '%s\\n%s\\n' "" "\${candidates}"`,
        );
        expect(neuterUnion, "CALIBRATION (d): the applied-by-this-run union was not found").not.toBe(script);
        expect(
          provenOf(runTestStep(neuterUnion, appliedHere)),
          "CALIBRATION (d): with this run's applied set dropped from the union, scenario (d) still proved V1",
        ).toEqual([]);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (TEST): an unreadable name-status of the pushed range is a refusal, never 'nothing was edited' (CR-01)",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const realGit = spawnSync("sh", ["-c", "command -v git"], {
          encoding: "utf8",
        }).stdout.trim();
        expect(realGit, "git is not on PATH").not.toBe("");
        // Fails ONLY the name-status read, so the helper's own `git diff --name-only` succeeds
        // and the refusal under test is the one that fires.
        const GIT_STUB = [
          "#!/usr/bin/env bash",
          'if [ "$1" = "diff" ] && [ "$2" = "--name-status" ]; then echo "fatal: simulated" >&2; exit 128; fi',
          `exec ${JSON.stringify(realGit)} "$@"`,
          "",
        ].join("\n");
        const p1 = versionPath(V1);
        const run = (s: string) =>
          runScript(
            s,
            {
              TEST_DB_SESSION_URL: TEST_DSN,
              IS_PUSH: "true",
              STUB_PLAN_VERSIONS: "",
              STUB_PUSH_VERSIONS: "",
              STUB_LEDGER: `${V1}|applied`,
            },
            {
              stubs: {
                supabase: SUPABASE_STUB,
                psql: LEDGER_PSQL_STUB,
                timeout: TIMEOUT_STUB,
                git: GIT_STUB,
              },
              files: { "test-dry-run.txt": "" },
              repo: {
                before: { [p1]: "select 1;\n" },
                after: { [p1]: "select 1; -- edited\n" },
              },
            },
          );
        const refused = run(script);
        expect(refused.status, refused.out).toBe(1);
        expect(refused.out).toContain("name-status could not be read");
        const mutant = run(neuterRefusal(script, "name-status could not be read"));
        expect(
          mutant.status,
          `CALIBRATION: with the name-status refusal neutered the unreadable-read scenario still exited ${mutant.status}.\n${mutant.out}`,
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    /**
     * SFH-2 (Phase 248 round 1). The executed tests above stub psql, so the ledger-class CASE
     * itself runs nowhere in this file. It runs on a real Postgres in
     * supabase/tests/test_apply_test_ledger_class.sql (a gate with biting twins, executed by
     * `sql-tests` and `sql-mutation`) over fixture rows. That gate only proves the CASE it
     * HOLDS, so this pin ties its copy to the workflow's: same text after whitespace
     * normalisation, or one of them has drifted.
     */
    it("the ledger-class CASE in the workflow and in the executed gate are the same text (SFH-2)", () => {
      const GATE_PATH = "supabase/tests/test_apply_test_ledger_class.sql";
      const gate = read(GATE_PATH);
      const script = extractRunScript(WF, TEST_PUSH_STEP);
      const caseOf = (src: string, comment: RegExp): string => {
        const live = src
          .split("\n")
          .filter((l) => !comment.test(l))
          .join("\n");
        const m = live.match(/\bCASE\b[\s\S]*?\bEND\b/);
        if (!m) throw new Error("no CASE ... END found in the live (non-comment) text");
        return m[0].replace(/\s+/g, " ").trim();
      };
      const wfCase = (t: string): string => caseOf(t, /^\s*#/);
      const gateCase = (t: string): string => caseOf(t, /^\s*--/);
      expect(
        wfCase(script).startsWith("CASE WHEN statements IS NULL"),
        "the workflow's ledger-class CASE was not extracted: the pin would compare the wrong text",
      ).toBe(true);
      expect(
        gateCase(gate),
        "the ledger-class CASE in the workflow and in the executed gate differ. The gate runs the CASE " +
          "on a real Postgres, so a CASE that is only changed in the workflow is NOT executed anywhere. " +
          "Edit both.",
      ).toBe(wfCase(script));
      calibrate(
        "the pin bites when the workflow's CASE drifts",
        (t) => t.replace("THEN 'seeded'", "THEN 'applied'"),
        (t) => wfCase(t) === gateCase(gate),
        script,
      );
      calibrate(
        "the pin bites when the gate's CASE drifts",
        (t) => t.replace("ELSE 'applied'", "ELSE 'seeded'"),
        (t) => wfCase(script) === gateCase(t),
        gate,
      );
    });

    it("the seeded family covers the sentence the restore script writes, and the classification SQL says so", () => {
      const sqlLive = (text: string): string =>
        jobBlock(text, TEST_JOB)
          .split("\n")
          .filter((l) => !/^\s*#/.test(l))
          .join("\n");
      const hasFamily = (t: string): boolean =>
        sqlLive(t).includes("statements[1] LIKE 'SEEDED %'");
      const hasEmptyArm = (t: string): boolean =>
        sqlLive(t).includes("cardinality(statements) = 0");
      expect(
        hasFamily(WF) && hasEmptyArm(WF),
        "the TEST ledger classification SQL lost the `statements[1] LIKE 'SEEDED %'` family or the " +
          "`cardinality(statements) = 0` arm: a seeded or recorded-only version would read as applied.",
      ).toBe(true);
      calibrate(
        "the classification SQL carries the SEEDED family",
        (t) => t.replace("statements[1] LIKE 'SEEDED %' OR ", ""),
        hasFamily,
      );
      calibrate(
        "the classification SQL treats empty statements as unexecuted",
        (t) => t.replace("cardinality(statements) = 0", "false"),
        hasEmptyArm,
      );

      const restore = read("scripts/restore-test-from-baseline.sh");
      const writer = restore.split("\n").find((l) => l.trim().startsWith('provenance="SEEDED '));
      expect(
        writer,
        "scripts/restore-test-from-baseline.sh no longer writes a `provenance=\"SEEDED ` sentence; the classification's seeded family would then match nothing the restore writes",
      ).toBeDefined();
      const sentence = (t: string): string =>
        t.split("\n").find((l) => l.trim().startsWith('provenance="SEEDED ')) ?? "";
      const isFamilyShaped = (t: string): boolean =>
        sentence(t).trim().startsWith('provenance="SEEDED ') &&
        sentence(t).includes("NOT executed on TEST");
      calibrate(
        "the restore script's provenance sentence is SEEDED-led and says NOT executed on TEST",
        (t) => t.replace('provenance="SEEDED ', 'provenance="CARRIED '),
        isFamilyShaped,
        restore,
      );
      calibrate(
        "the restore script's provenance sentence keeps its NOT executed on TEST ending",
        (t) => t.replace("was NOT executed on TEST", "was run on TEST"),
        isFamilyShaped,
        restore,
      );
    });

    /**
     * ⛔ WR-03 (164.8.2-REVIEW, closed 2026-09-10). The `-a` comment in the workflow used
     * to read "a tracked file carries a deliberate NUL byte and plain grep reports such
     * input clean" — stated flatly, in a workflow that runs on `ubuntu-latest`, about the
     * grep this very phase measured does NOT do that. Plan 02 measured GNU grep 3.11 (the
     * runner's family) across 3 locales × 4 fixture shapes and `-a` changed the verdict in
     * NONE of the twelve. ugrep 7.8.4 IS blind; GNU is not. The phase corrected the record
     * in the PROD test pin's message (below, `PROD_C0331_TAIL`'s `it`) and re-asserted the
     * falsified premise in the workflow, in the same commit range — and a maintainer
     * editing this job reads the COMMENT, not the test file.
     *
     * ⭐ This arm is the falsifier for a PROSE fix, which is otherwise unfalsifiable: it
     * reds if the retracted sentence comes back, and it reds if the measured record is
     * removed. It reads the comment lines immediately ABOVE the reverted-grep and THROWS
     * when there are none, because an empty string satisfies `not.toContain` vacuously.
     */
    it("the C-0331 twin's `-a` comment records the MEASUREMENT and does not re-assert the falsified premise (WR-03)", () => {
      /** The contiguous comment lines immediately above the reverted-grep, in `apply-test`. */
      const c0331Comment = (text: string): string => {
        const lines = jobBlock(text, TEST_JOB).split("\n");
        const anchor = lines.findIndex((l) => l.trim() === REVERTED_IF);
        if (anchor < 0) {
          throw new Error(
            "the C-0331-twin reverted-grep line was not found in `apply-test`, so the " +
              "comment this arm reads has no anchor. A rename must throw rather than let " +
              "the arm scan an empty string and pass on `not.toContain`.",
          );
        }
        const out: string[] = [];
        for (let i = anchor - 1; i >= 0 && /^\s*#/.test(lines[i]); i--)
          out.unshift(lines[i]);
        if (out.length === 0) {
          throw new Error(
            "there are NO comment lines above the C-0331-twin reverted-grep. The `-a` " +
              "rationale is gone; this arm would then assert nothing at all.",
          );
        }
        // ⚠️ NORMALISED, and that is load-bearing. The retracted sentence is LINE-WRAPPED
        // in the pre-fix file ("… and plain\n          # grep reports such input clean."),
        // so a raw `not.toContain` over the joined comment did NOT bite when this arm was
        // first run against the byte-identical pre-fix workflow — only the positive needle
        // did. Strip the `#` markers and collapse whitespace so the pin binds to the CLAIM
        // and not to where the author happened to wrap it.
        return out
          .join("\n")
          .replace(/^\s*#\s?/gm, "")
          .replace(/\s+/g, " ")
          .trim();
      };

      const RETRACTED = "plain grep reports such input clean";
      const comment = c0331Comment(WF);
      expect(
        comment,
        "the C-0331 twin's `-a` comment re-asserts the premise Phase 164.8.2 measured FALSE: " +
          "GNU grep 3.11 — the runner's — read the NUL-bearing fixture identically with and " +
          "without `-a`, in 3 locales × 4 fixture shapes. `-a` is kept on the repo-wide rule " +
          "and on the ugrep flavour dependence; it did NOT close a live CI exposure, and the " +
          "comment must not say it did. ⛔ Do not fix this by deleting the sentence — state " +
          "the measurement.\n\n" +
          comment,
      ).not.toContain(RETRACTED);
      for (const needle of [
        "GNU grep 3.11",
        "ugrep 7.8.4",
        "did not close a live CI exposure",
      ]) {
        expect(
          comment,
          `the C-0331 twin's \`-a\` comment lost the measured record (${needle}). Without it ` +
            "the next reader has no way to know the flavour dependence is the whole reason " +
            `\`-a\` is there.\n\n${comment}`,
        ).toContain(needle);
      }

      calibrate(
        "the WR-03 comment pin bites when the retracted sentence returns",
        (s) =>
          mutateInJob(
            s,
            TEST_JOB,
            "          # MEASURED 2026-09-09, Phase 164.8.2: on GNU grep 3.11 (the runner's) and BSD grep 2.6.0\n",
            `          # ${RETRACTED}.\n`,
          ),
        (t) => !c0331Comment(t).includes(RETRACTED),
      );
      calibrate(
        "the WR-03 comment pin bites when the measured record is deleted",
        (s) =>
          mutateInJob(
            s,
            TEST_JOB,
            "          # MEASURED 2026-09-09, Phase 164.8.2: on GNU grep 3.11 (the runner's) and BSD grep 2.6.0\n",
            "          # MEASURED 2026-09-09, Phase 164.8.2: on a grep and another grep\n",
          ),
        (t) => c0331Comment(t).includes("GNU grep 3.11"),
      );
    });

    /**
     * ⛔ WR-04 (Phase 164.8.2). The C-0331 twin is a NEGATIVE check, and until
     * 2026-09-09 it ran `grep -Eiq` with no `-a`. A grep that declines to read a file
     * it calls binary returns 1, which this branch cannot tell from "no reverted row"
     * — so ONE stray byte in `supabase migration list` output made the last check
     * before the PROD apply pass without ever having read the list.
     *
     * This arm EXECUTES the group block over a fixture whose NUL is a real 0x00 byte.
     * It asserts only the invariant that held on EVERY grep measured for this fix —
     * WITH `-a`, a `| reverted |` row behind a NUL is found and the step exits 1 —
     * because the WITHOUT-`-a` answer is grep-flavour dependent and a test that
     * asserted it would be green on one machine and red on another for no code reason
     * (RESEARCH Pitfall 4). The without-`-a` reading is OBSERVED and PRINTED below,
     * and recorded per flavour in the plan SUMMARY, rather than asserted.
     *
     * MEASURED 2026-09-09 on the same block and pattern, `-Eiq` vs `-aEiq`:
     *   ugrep 7.8.4 (this repo's local `grep`)  →  rc 1 vs 0  — the defect, reproduced
     *   BSD grep 2.6.0-FreeBSD (/usr/bin/grep)  →  rc 0 vs 0  — no difference
     *   GNU grep 3.11 (Debian; what CI runs)    →  rc 0 vs 0  — no difference, in
     *     LC_ALL=C, C.UTF-8 and en_US.utf8, and for a NUL or a \xff before, on, or
     *     after the matching line. So `-a` was NOT load-bearing on ubuntu-latest;
     *     it is the repo-wide rule and it removes the flavour dependence entirely.
     */
    it(
      "EXECUTED (TEST): the C-0331-twin reverted-grep READS a list carrying a NUL byte (WR-04)",
      () => {
        const script = extractRunScript(WF, TEST_PUSH_STEP);
        const OPEN =
          'echo "::group::Post-apply migration list verification (C-0331 twin)"';
        const CLOSE = 'echo "::endgroup::"';
        const lines = script.split("\n");
        const openIdx = lines.findIndex((l) => l.trim() === OPEN);
        if (openIdx < 0) {
          throw new Error(
            `the C-0331-twin group opener is gone from "${TEST_PUSH_STEP}". This arm EXECUTES ` +
              `that block, so a rename must throw rather than let the arm scan nothing and pass.`,
          );
        }
        const closeIdx = lines.findIndex(
          (l, i) => i > openIdx && l.trim() === CLOSE,
        );
        if (closeIdx < 0) {
          throw new Error(
            "the C-0331-twin group has no closing `::endgroup::` — the slice would run to the " +
              "end of the step and this arm would stop measuring the branch it names.",
          );
        }
        const group = `${lines.slice(openIdx, closeIdx + 1).join("\n")}\n`;

        // Hermetic: the CLI line becomes a `cat` of a fixture. No `supabase`, no database.
        const LIST_CMD =
          'supabase migration list --db-url "${dsn}" | tee "${RUNNER_TEMP}/test-migration-list.txt"';
        const FIXTURE_CMD =
          'cat "${RUNNER_TEMP}/${FIXTURE}" | tee "${RUNNER_TEMP}/test-migration-list.txt"';
        const hermetic = group.replace(LIST_CMD, FIXTURE_CMD);
        expect(
          hermetic,
          "the `supabase migration list | tee` line was not found to substitute — the block " +
            "below would shell out to the real CLI, which this checkout points at PRODUCTION",
        ).not.toBe(group);
        const body = `set -euo pipefail\n${hermetic}`;
        expect(
          body,
          "the C-0331-twin block lost its `-a` between the pin and this arm",
        ).toContain("grep -aEiq");

        // A real 0x00 byte on a line BEFORE the `| reverted |` row — the review's shape.
        // ⚠️ Spelled `\u0000` and NOT pasted as a raw byte: a literal NUL in this
        // source would make THIS file the second one in the repo that plain grep silently
        // skips (`src/lib/wizardErrors.test.ts` is the first), which is the very trap WR-04
        // is about. Six source characters, one byte on disk — asserted immediately below.
        const NUL_FIXTURE = Buffer.from(
          "        Local      | Remote     | Time (UTC)\n" +
            "        \u0000 stray\n" +
            "   20260101000000 | reverted | 2026-01-01\n",
          "utf8",
        );
        expect(
          NUL_FIXTURE.includes(0),
          "the fixture does not actually carry a 0x00 byte, so it is not the input this arm names",
        ).toBe(true);
        const CLEAN_FIXTURE =
          "        Local      | Remote     | Time (UTC)\n" +
          "   20260101000000 | 20260101000000 | 2026-01-01\n";

        const FIXTURE_NAME = "wr04-list-fixture.txt";
        const run = (fixture: string | Uint8Array, s: string = body) =>
          runScript(
            s,
            { FIXTURE: FIXTURE_NAME },
            { files: { [FIXTURE_NAME]: fixture } },
          );

        const dirty = run(NUL_FIXTURE);
        expect(
          dirty.status,
          `⛔ THE WR-04 DEFECT. The C-0331 twin exited ${dirty.status} on a migration list that ` +
            `CARRIES a reverted row — one stray byte earlier in the file was enough to make the ` +
            `last check before the PROD apply read a list it never read. It must exit 1.\n` +
            dirty.out,
        ).toBe(1);
        expect(
          dirty.out,
          "the step failed without naming the reverted rows — an operator cannot act on that",
        ).toContain("Reverted migrations detected");

        // CONTROL: the same block, a clean list. Proves the exit 1 above comes from the
        // branch and not from the harness (a `set -euo pipefail` slip would red both).
        const clean = run(CLEAN_FIXTURE);
        expect(
          clean.status,
          `the C-0331 twin exited ${clean.status} on a CLEAN migration list. The arm above is ` +
            `then not evidence: the harness reds whatever it is handed.\n${clean.out}`,
        ).toBe(0);
        expect(clean.out).not.toContain("Reverted migrations detected");

        // CALIBRATION 1 (platform-safe): remove the branch's `exit 1`. The dirty fixture
        // must then pass — i.e. this arm measures the BRANCH, not merely the grep.
        const defanged = body.replace(
          /(\n\s*echo "::error::Reverted migrations detected[^\n]*\n)\s*exit 1\n/,
          "$1",
        );
        expect(
          defanged,
          "CALIBRATION: the reverted branch's `exit 1` was not found",
        ).not.toBe(body);
        expect(
          run(NUL_FIXTURE, defanged).status,
          "CALIBRATION: the block still exited non-zero on the NUL fixture with its `exit 1` " +
            "deleted — this arm is not measuring the branch's exit status",
        ).toBe(0);

        // CALIBRATION 2 (RECORDED, NOT ASSERTED — RESEARCH Pitfall 4 / [ASSUMED A1]).
        // Strip the `a` and run the same fixture. The exit code is a property of whichever
        // grep this machine has, so it is PRINTED for the record — on CI that line is the
        // GNU reading — and never turned into an assertion.
        const preFix = body.replace("grep -aEiq", "grep -Eiq");
        expect(preFix, "CALIBRATION: the `-a` was not found to strip").not.toBe(
          body,
        );
        const preFixRun = run(NUL_FIXTURE, preFix);
        const flavour =
          spawnSync("bash", ["-c", "grep --version 2>&1 | head -1"], {
            encoding: "utf8",
          }).stdout?.trim() ?? "unknown grep";
        // PRINTED, so the reading lands in the run's log rather than only in a message
        // nobody sees on a green run. `--reporter=verbose` (and any failure) shows it.
        console.log(
          `[WR-04 A1 OBSERVATION] pre-fix (\`grep -Eiq\`, no -a) on the NUL fixture: ` +
            `step-rc=${preFixRun.status}, branch-fired=${
              preFixRun.out.includes("Reverted migrations detected")
                ? "yes"
                : "NO (read it CLEAN)"
            } — grep here is: ${flavour}. Recorded, not asserted: this is grep-flavour ` +
            `dependent and the fixed line's exit 1 above is the invariant.`,
        );
        expect(
          typeof preFixRun.status,
          "the pre-fix observation did not produce an exit status at all",
        ).toBe("number");
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    /**
     * ⛔ F1 (164.8.2-SILENT-FAILURES, HIGH, closed 2026-09-10). The C-0331 check was purely
     * NEGATIVE. WR-04 closed the ENCODING half of its vacuity (`-a`); this closes the
     * EMPTINESS half. A CLI that exits 0 and prints an EMPTY list, a HEADER-ONLY list, or a
     * table reshaped so it no longer prints migration versions makes `grep -q` return 1, the
     * reverted branch is skipped, the group closes, `apply-test` goes green and
     * `needs.apply-test.result == 'success'` green-lights the PROD apply. What the operator
     * sees is a passing "Post-apply migration list verification" group; what is true is that
     * nothing was verified. `set -euo pipefail` already covers the adjacent case (a CLI that
     * exits non-zero aborts at the pipeline), so the LIVE path is exactly "exit 0, wrong text".
     *
     * ⭐ THE FIX CONFORMS TO THE SIBLING rather than inventing a second shape:
     * `test-restore-from-baseline.yml` pairs its negative `grep -aq 'Would push these
     * migrations:'` with a positive `! grep -aq 'Remote database is up to date.'`,
     * "deliberately positive so a wording change reddens instead of passing vacuously".
     *
     * ⚠️ THE RESIDUAL, stated rather than papered over: this floor does NOT catch a CLI that
     * keeps printing version rows but RENAMES the status word. Nothing can, without a
     * measured replacement wording. Re-CASING is covered by the existing `-i`.
     *
     * ⭐ AND THE STUB WAS THE DEFECT. `SUPABASE_STUB`'s `migration list` printed the header
     * and NOTHING ELSE until this arm landed — i.e. the repo's own hermetic model of the CLI
     * was already the header-only shape, and every executed arm driving it green-lit a
     * C-0331 check that read no version at all. Adding the floor reddened three arms at once.
     */
    it(
      "EXECUTED (BOTH): the C-0331 floor REFUSES an empty, header-only or reshaped migration list (F1)",
      () => {
        /** Slice one site's `::group::` block out of its step and make it hermetic. */
        const groupOf = (
          stepName: string,
          openEcho: string,
          listCmd: string,
          fixtureCmd: string,
        ) => {
          const script = extractRunScript(WF, stepName);
          const lines = script.split("\n");
          const openIdx = lines.findIndex((l) => l.trim() === openEcho);
          if (openIdx < 0) {
            throw new Error(
              `the C-0331 group opener is gone from "${stepName}". This arm EXECUTES that ` +
                "block, so a rename must throw rather than let the arm scan nothing and pass.",
            );
          }
          const closeIdx = lines.findIndex(
            (l, i) => i > openIdx && l.trim() === 'echo "::endgroup::"',
          );
          if (closeIdx < 0) {
            throw new Error(
              `the C-0331 group in "${stepName}" has no closing \`::endgroup::\` — the slice ` +
                "would run to the end of the step and stop measuring the branch it names.",
            );
          }
          const group = `${lines.slice(openIdx, closeIdx + 1).join("\n")}\n`;
          const hermetic = group.replace(listCmd, fixtureCmd);
          expect(
            hermetic,
            `the \`supabase migration list | tee\` line was not found to substitute in ` +
              `"${stepName}" — the block below would shell out to the real CLI, which this ` +
              "checkout points at PRODUCTION",
          ).not.toBe(group);
          return `set -euo pipefail\n${hermetic}`;
        };

        const FIXTURE_NAME = "f1-list-fixture.txt";
        const SITES = [
          {
            label: "TEST twin",
            body: groupOf(
              TEST_PUSH_STEP,
              'echo "::group::Post-apply migration list verification (C-0331 twin)"',
              'supabase migration list --db-url "${dsn}" | tee "${RUNNER_TEMP}/test-migration-list.txt"',
              'cat "${RUNNER_TEMP}/${FIXTURE}" | tee "${RUNNER_TEMP}/test-migration-list.txt"',
            ),
          },
          {
            label: "PROD",
            // ⚠️ The PROD block's paths are hard-coded `/tmp/...`. They are redirected into the
            // throwaway dir here so concurrent vitest workers cannot read each other's fixture;
            // the floor's logic is path-independent, and the substitution is asserted to apply.
            body: groupOf(
              PROD_PUSH_STEP,
              'echo "::group::Post-apply migration list verification (C-0331)"',
              "supabase migration list --linked | tee /tmp/migration-list.txt",
              'cat "${RUNNER_TEMP}/${FIXTURE}" | tee "${RUNNER_TEMP}/prod-migration-list.txt"',
            ).replaceAll(
              "/tmp/migration-list.txt",
              '"${RUNNER_TEMP}/prod-migration-list.txt"',
            ),
          },
        ] as const;

        /**
         * The three transcript shapes the PRE-FIX check missed. All three are `exit 0` from the
         * CLI's point of view — the fixture is `cat`-ed — which is the live path F1 names.
         */
        const MISSED = [
          { name: "EMPTY", text: "" },
          {
            name: "HEADER-ONLY",
            text:
              "        Local      | Remote     | Time (UTC)\n" +
              "  ---------------|---------------|---------------------\n",
          },
          {
            name: "RESHAPED/REWORDED (no version rows)",
            text: "No migrations found.\n",
          },
        ] as const;
        /** The control: a list that really does carry a version and no reverted row. */
        const GOOD =
          "        Local      | Remote     | Time (UTC)\n" +
          "   20260101000000 | 20260101000000 | 2026-01-01 00:00:00\n";

        const run = (s: string, fixture: string) =>
          runScript(
            s,
            { FIXTURE: FIXTURE_NAME },
            { files: { [FIXTURE_NAME]: fixture } },
          );

        for (const site of SITES) {
          // The floor must be PRESENT before anything below is evidence about it.
          expect(
            site.body,
            `the ${site.label} C-0331 block has no positive floor (\`grep -ac '[0-9]\\{14\\}'\`). ` +
              "The negative grep is then the only check again, and an empty or header-only " +
              "list passes it having read nothing (F1).",
          ).toContain("grep -ac '[0-9]\\{14\\}'");

          for (const { name, text } of MISSED) {
            const r = run(site.body, text);
            expect(
              r.status,
              `⛔ THE F1 DEFECT, ${site.label}. The C-0331 block exited ${r.status} on a ` +
                `${name} migration list. The CLI exited 0 and printed nothing the check could ` +
                `read, the negative grep matched nothing and read as CLEAN, and this block is ` +
                `what green-lights the PROD apply. It must exit 1.\n${r.out}`,
            ).toBe(1);
            expect(
              r.out,
              `the ${site.label} block failed on a ${name} list without saying WHY — an ` +
                "operator cannot act on that",
            ).toContain("MEASURE_FAIL");
            expect(r.out).toContain("printed no migration version at all");
          }

          // CONTROL: a real list must still pass. Without this the arm is a harness that reds
          // whatever it is handed, and the three assertions above would prove nothing.
          const good = run(site.body, GOOD);
          expect(
            good.status,
            `the ${site.label} C-0331 block exited ${good.status} on a VALID migration list ` +
              `carrying one version and no reverted row. The arms above are then not evidence.` +
              `\n${good.out}`,
          ).toBe(0);
          expect(good.out).not.toContain("MEASURE_FAIL");

          // CALIBRATION 1 — REPRODUCE THE PRE-FIX STATE. Strip the floor and re-run the same
          // three fixtures: every one must go GREEN, which is the shipped vacuity itself. If
          // they still red, this arm is measuring something other than the floor.
          const preFix = site.body.replace(
            /\nlist_rc=0\n[\s\S]*?\necho "the migration list carries[^\n]*\n/,
            "\n",
          );
          expect(
            preFix,
            `CALIBRATION (${site.label}): the floor was not found to strip, so the pre-fix ` +
              "state was never reproduced and the arms above are uncalibrated",
          ).not.toBe(site.body);
          expect(
            preFix,
            `CALIBRATION (${site.label}): the strip left the floor behind`,
          ).not.toContain("MEASURE_FAIL");
          for (const { name, text } of MISSED) {
            const r = run(preFix, text);
            expect(
              r.status,
              `CALIBRATION (${site.label}): with the floor removed, a ${name} list STILL ` +
                `exited ${r.status}. The floor is then not what makes this block refuse, and ` +
                `the F1 arms above are not evidence.\n${r.out}`,
            ).toBe(0);
          }

          // CALIBRATION 2 — the MEASURE_FAIL rc branch. `grep` is replaced by a function that
          // returns 2 ("could not read"), the case `|| true` collapses into "0 matches" and
          // this repo's IN-06 fix exists to separate. Bounded at `-le 1`, so rc 2 is named.
          const unreadable = `grep() { return 2; }\n${site.body}`;
          const r2 = run(unreadable, GOOD);
          expect(
            r2.status,
            `the ${site.label} block did not fail when grep could not READ the list (rc 2). ` +
              `An unreadable list is not an empty one.\n${r2.out}`,
          ).toBe(1);
          expect(
            r2.out,
            `the ${site.label} block conflated "grep exited 2" with "0 matching lines" — the ` +
              "shape IN-06 loudened elsewhere in this phase",
          ).toContain("could not read the migration list");
        }
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    /**
     * Phase 248 (SQLG-04 (b)): the PROD step reads two apply-test job outputs through
     * `env:` and runs under `set -u`, so every scenario injects both. `proven` defaults to
     * the plan itself (every planned version crossed TEST) and `verdict` to `applied`, so a
     * scenario names only the axis it varies.
     *
     * ⚠️ The PROD step's paths are hard-coded `/tmp/...` (pre-existing, alongside the
     * long-standing /tmp/migration-list.txt), so these runs write there rather than into
     * the throwaway dir. Each scenario overwrites both files before it reads them, so
     * ordering between scenarios cannot leak.
     */
    const runProd = (
      script: string,
      plan: string[],
      pushed: string[],
      isPush: boolean,
      proven: string = plan.join(" "),
      verdict: string = "applied",
    ): { status: number; out: string } =>
      runScript(
        script,
        {
          SUPABASE_PROJECT_REF: "stub-project-ref",
          IS_PUSH: isPush ? "true" : "false",
          STUB_PLAN_VERSIONS: plan.join(" "),
          STUB_PUSH_VERSIONS: pushed.join(" "),
          PROVEN_ON_TEST: proven,
          NOOP_VERDICT: verdict,
        },
        { stubs: { supabase: SUPABASE_STUB } },
      );

    it(
      "EXECUTED (PROD): the same affirmative check guards the production apply",
      () => {
        const script = extractRunScript(WF, PROD_PUSH_STEP);
        const run = (
          plan: string[],
          pushed: string[],
          isPush: boolean,
          proven?: string,
          verdict?: string,
        ): { status: number; out: string } =>
          runProd(script, plan, pushed, isPush, proven, verdict);

        const applied = run([V1], [V1], true);
        expect(
          applied.status,
          `the PROD push step exited ${applied.status} on a push that applied what it planned; ` +
            `it must exit 0.\n${applied.out}`,
        ).toBe(0);

        const short = run([V1, V2], [V1], true);
        expect(
          short.status,
          `the PROD push step exited ${short.status} when the push applied ONE of the TWO ` +
            `versions its own dry-run planned; it must exit 1.\n${short.out}`,
        ).toBe(1);
        expect(short.out).toContain(
          "did NOT apply the set its own dry-run planned",
        );

        const nothingOnPush = run([], [], true);
        expect(
          nothingOnPush.status,
          `the PROD push step exited ${nothingOnPush.status} when the push applied ZERO ` +
            `migrations on a push-to-main run. A green PROD apply that applied nothing is the ` +
            `PGRST204 schema/code divergence this workflow already fails loud on for absent ` +
            `secrets, one step later in the chain.\n${nothingOnPush.out}`,
        ).toBe(1);
        expect(nothingOnPush.out).toContain("ZERO migrations");

        expect(
          run([], [], false).status,
          "the PROD push step refused a no-op workflow_dispatch; the escape hatch must stay open",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (PROD): a planned version that is not proven on TEST is refused BEFORE the push, on a push and on a dispatch alike (Phase 248, SQLG-04 (b))",
      () => {
        const script = extractRunScript(WF, PROD_PUSH_STEP);
        const PUSH_RAN = ["Do you want to push", "Applying migration"] as const;

        // P1: everything planned is proven; the audit line names the check.
        const p1 = runProd(script, [V1], [V1], true, V1, "applied");
        expect(p1.status, `P1: a fully proven plan must apply.\n${p1.out}`).toBe(0);
        expect(p1.out).toContain(
          "proven-on-TEST check: 1 planned version(s), every one proven on TEST.",
        );

        // P2: V2 is planned but only V1 is proven. THE LOAD-BEARING ASSERTION IS THAT THE
        // PUSH NEVER RAN: a refusal AFTER the push would have already sent V2 to production.
        const p2 = runProd(script, [V1, V2], [V1, V2], true, V1, "applied");
        expect(p2.status, `P2: an unproven planned version must refuse.\n${p2.out}`).toBe(1);
        expect(p2.out).toContain("not proven on TEST");
        expect(p2.out).toContain(V2);
        for (const ran of PUSH_RAN) {
          expect(
            p2.out,
            `P2: the refusal came AFTER the PROD push ('${ran}' is in the output). An unproven ` +
              "version already reached production; the check must sit between the dry-run and the push.",
          ).not.toContain(ran);
        }
        expect(p2.out, "the subset refusal must not route around TEST").not.toContain(
          "gh workflow run supabase-migrate.yml",
        );

        // P3: a non-empty plan with an EMPTY proof set fails closed.
        const p3 = runProd(script, [V1], [V1], true, "", "applied");
        expect(p3.status, `P3: an empty proof set must fail closed.\n${p3.out}`).toBe(1);

        // P4: a dispatch is held to the same proof set.
        const p4 = runProd(script, [V1], [V1], false, "20260103000000", "dispatch-noop");
        expect(
          p4.status,
          `P4: a workflow_dispatch applied a version TEST never proved. A dispatch re-run must ` +
            `not be a way around TEST.\n${p4.out}`,
        ).toBe(1);
        for (const ran of PUSH_RAN) expect(p4.out).not.toContain(ran);

        // P5: an empty plan passes the subset check; the zero guard decides the exit.
        const p5 = runProd(script, [], [], true, "", "no-version-changed");
        expect(p5.out).toContain("proven-on-TEST check: 0 planned version(s)");

        // The pre-existing short-apply refusal still fires with a covering proof set.
        const short = runProd(script, [V1, V2], [V1], true, `${V1} ${V2}`, "applied");
        expect(short.status).toBe(1);
        expect(short.out).toContain("did NOT apply the set its own dry-run planned");

        // Calibration: neuter the subset refusal's `exit 1` and P2 must exit 0, so the
        // assertions above measure that refusal and not another one.
        const defanged = neuterRefusal(
          script,
          "the PROD dry-run plans version(s) that are not proven on TEST",
        );
        expect(
          runProd(defanged, [V1, V2], [V1, V2], true, V1, "applied").status,
          "CALIBRATION: P2 still refused with the subset refusal neutered, so something else " +
            "refused it and the scenario does not measure the subset check",
        ).toBe(0);
        expect(
          runProd(defanged, [V1], [V1], false, "20260103000000", "dispatch-noop").status,
          "CALIBRATION: P4 still refused with the subset refusal neutered",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it(
      "EXECUTED (PROD): a push that applied nothing is tolerated ONLY on the exact verdict no-version-changed, and no refusal routes around TEST (Phase 248, SQLG-04)",
      () => {
        const script = extractRunScript(WF, PROD_PUSH_STEP);
        const ADVICE = "gh workflow run supabase-migrate.yml";
        const zero = (
          verdict: string,
          isPush = true,
          s: string = script,
        ): { status: number; out: string } =>
          runProd(s, [], [], isPush, "", verdict);

        // Z1: the one tolerated verdict.
        const z1 = zero("no-version-changed");
        expect(z1.status, `Z1: no-version-changed must be tolerated.\n${z1.out}`).toBe(0);
        expect(z1.out).toContain("tolerated");
        expect(z1.out).toContain("no-version-changed");
        expect(
          z1.out,
          "a tolerated push must not also print the dispatch line 'this is not a push event'",
        ).not.toContain("this is not a push event");

        // Z2: an edit inside an already-applied version. Tolerated on TEST, refused here by
        // design (the conservative outcome the phase's CONTEXT accepted).
        const z2 = zero("already-applied-on-test");
        expect(
          z2.status,
          `Z2: already-applied-on-test must REFUSE on PROD.\n${z2.out}`,
        ).toBe(1);
        expect(z2.out).toContain("ZERO migrations");
        expect(z2.out).toContain("already-applied-on-test");

        // Z3 to Z6: every other verdict, the empty one and the near-misses refuse.
        const refusing: [string, string][] = [
          ["Z3", "dispatch-noop"],
          ["Z4", "applied"],
          ["Z5", ""],
          ["Z6a", "no-version-changed "],
          ["Z6b", "No-Version-Changed"],
          ["Z6c", "no-version-changed-extra"],
          ["Z6d", "tolerated-noop"],
        ];
        for (const [id, verdict] of refusing) {
          const r = zero(verdict);
          expect(
            r.status,
            `${id}: verdict ${JSON.stringify(verdict)} was tolerated on PROD; only the exact ` +
              `string no-version-changed may be.\n${r.out}`,
          ).toBe(1);
          expect(r.out, `${id} did not name the refusal`).toContain("ZERO migrations");
        }
        for (const verdict of [
          "already-applied-on-test",
          "dispatch-noop",
          "applied",
          "",
          "no-version-changed ",
          "No-Version-Changed",
        ]) {
          expect(
            zero(verdict).out,
            `the PROD zero-applied message recommends a dispatch re-run (verdict ${JSON.stringify(verdict)}); that routes around TEST`,
          ).not.toContain(ADVICE);
        }

        // Z7: the dispatch rule is unchanged.
        const z7 = zero("dispatch-noop", false);
        expect(z7.status, `Z7: an empty dispatch must stay tolerated.\n${z7.out}`).toBe(0);
        expect(z7.out).toContain("tolerated");

        // Calibration: an always-false comparison refuses Z1; an always-true one tolerates Z2.
        const EXACT = '[ "${NOOP_VERDICT}" = "no-version-changed" ]';
        expect(script, "the exact-verdict comparison moved").toContain(EXACT);
        expect(
          zero("no-version-changed", true, script.replace(EXACT, "false")).status,
          "CALIBRATION: Z1 still exits 0 with the comparison forced false",
        ).toBe(1);
        expect(
          zero("already-applied-on-test", true, script.replace(EXACT, "true")).status,
          "CALIBRATION: Z2 still refuses with the comparison forced true",
        ).toBe(0);
        // A prefix match tolerates the near-miss the exact comparison refuses.
        const prefix = script.replace(
          `if ${EXACT}; then`,
          'if case "${NOOP_VERDICT}" in no-version-changed*) true;; *) false;; esac; then',
        );
        expect(prefix, "CALIBRATION: the prefix mutant changed nothing").not.toBe(script);
        expect(
          zero("no-version-changed-extra", true, prefix).status,
          "CALIBRATION: Z6c still refuses under a prefix match, so it does not measure exactness",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );

    it("the dispatch re-run advice survives only where it names the right ref, never in a zero-applied refusal (Phase 248, SQLG-04)", () => {
      const ADVICE = "gh workflow run supabase-migrate.yml --ref main";
      const hasAdvice = (t: string, job: string): boolean =>
        liveLines(jobBlock(t, job)).some((l) => l.includes(ADVICE));
      const fileCount = (t: string): number =>
        t.split("\n").filter((l) => !/^\s*#/.test(l) && l.includes(ADVICE)).length;
      expect(hasAdvice(WF, GUARD_JOB), `${GUARD_JOB} lost the correct-dispatch advice`).toBe(true);
      expect(hasAdvice(WF, VERDICT_JOB), `${VERDICT_JOB} cause (1) lost the correct-dispatch advice`).toBe(true);
      expect(
        fileCount(WF),
        "the dispatch re-run advice appears in a live line outside dispatch-ref-guard and " +
          "apply-test-verdict, most likely a zero-applied refusal recommending a way past TEST",
      ).toBe(2);
      calibrate(
        "the advice reappears in the PROD zero message",
        (t) =>
          t.replace(
            "Ship the change as a NEW migration version, which crosses TEST and then PROD on its push.",
            `Ship the change as a NEW migration version, or re-run via '${ADVICE}'.`,
          ),
        (t) => fileCount(t) === 2,
      );
      calibrate(
        "the guard job's advice removed",
        (t) => mutateInJob(t, GUARD_JOB, ADVICE, "gh workflow run x"),
        (t) => hasAdvice(t, GUARD_JOB),
      );
      calibrate(
        "the verdict job's advice removed",
        (t) => mutateInJob(t, VERDICT_JOB, ADVICE, "gh workflow run x"),
        (t) => hasAdvice(t, VERDICT_JOB),
      );
    });

    it("the proven-on-TEST check sits between the PROD dry-run and the PROD push, and its two inputs arrive through env only (Phase 248, SQLG-04 (b))", () => {
      const PLAN_NOW = 'plan_now="$(plan_versions_of /tmp/prod-dry-run.txt)"';
      const DRY = "supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt";
      const PUSH = "supabase db push --include-all 2>&1 | tee /tmp/prod-push.txt";
      const orderOk = (t: string): boolean => {
        const block = jobBlock(t, APPLY_JOB);
        const dry = liveCommandIndex(block, DRY);
        const at = liveCommandIndex(block, PLAN_NOW);
        const push = liveCommandIndex(block, PUSH);
        return dry >= 0 && at > dry && push > at;
      };
      expect(
        orderOk(WF),
        "the PROD proven-on-TEST subset check is not strictly between the dry-run and the push. " +
          "After the push it is an autopsy: the unproven version is already in production.",
      ).toBe(true);
      calibrate(
        "the PROD subset check moved after the push",
        (t) => {
          const without = t.replace(`          ${PLAN_NOW}\n`, "");
          return without.replace(
            `          ${PUSH}\n`,
            `          ${PUSH}\n          ${PLAN_NOW}\n`,
          );
        },
        orderOk,
      );

      const head = stepHead(WF, PROD_PUSH_STEP);
      const envPins = [
        "PROVEN_ON_TEST: ${{ needs.apply-test.outputs.proven_versions }}",
        "NOOP_VERDICT: ${{ needs.apply-test.outputs.noop_verdict }}",
      ];
      for (const pin of envPins) {
        expect(
          head,
          `the PROD step's env lost \`${pin}\`; the script runs under set -u and would fail on an unset variable, or read nothing`,
        ).toContain(pin);
      }
      expect(
        extractRunScript(WF, PROD_PUSH_STEP).includes("${{"),
        "the PROD run: script interpolates ${{ }} inline; the two job outputs must reach it through env only",
      ).toBe(false);
      calibrate(
        "the PROD env lines for the two apply-test outputs",
        (t) => t.replace(envPins[0], "# PROVEN_ON_TEST removed"),
        (t) => stepHead(t, PROD_PUSH_STEP).includes(envPins[0]),
      );
    });
  });

  // ---------------------------------------------------------------------------
  // `applied` is scraped from the APPLY LINES, never from the whole push stdout.
  // EXECUTED, at both sites, over the CLI output that was actually measured.
  // ---------------------------------------------------------------------------
  describe("the applied set is read from `Applying migration` lines, not the prompt echo", () => {
    /**
     * ⛔ THE DEFECT THIS PINS, shipped in PR #767 and measured on 2026-09-09 at BOTH
     * sites. `applied` was scraped from the WHOLE push stdout with the same
     * `versions_of` awk as `planned`. But a non-interactive `supabase db push` ECHOES
     * its confirmation prompt — "Do you want to push these migrations to the remote
     * database?" followed by a bullet list of the PLANNED set — into that same stdout
     * (run 34200188676, apply job 101977043055). Every planned version therefore
     * appeared in `applied` regardless of what was applied, `applied` was always a
     * superset of `planned`, and `[ "$planned" != "$applied" ]` could not fire on the
     * partial apply it exists to catch.
     *
     * ⚠️ AND THE FALSIFIER HAS A TRAP, WHICH WAS WALKED INTO ONCE ON 2026-09-09: a
     * partial-apply fixture that OMITS the prompt echo goes RED against the old scrape
     * too, and looks like proof that the old scrape worked. Fixture (b) below therefore
     * carries the prompt echo listing BOTH planned versions while only ONE
     * `Applying migration` line is present, and this test asserts BOTH directions — the
     * fixed scrape calls it DISAGREE, and the old whole-stdout scrape calls the SAME
     * BYTES agree. That second assertion is what records the defect so a revert to it
     * cannot read as a refactor.
     */
    const APPLIED_FN = "applied_versions_of() {";
    const APPLIED_AWK =
      "awk '/Applying migration/ { while (match($0, /[0-9]{14}/)) { print substr($0, RSTART, RLENGTH); $0 = substr($0, RSTART + RLENGTH) } }' \"$1\" | sort -u";

    const SITES = [
      {
        label: "the TEST apply",
        job: TEST_JOB,
        step: TEST_PUSH_STEP,
        planned: 'planned="$(versions_of "${RUNNER_TEMP}/test-dry-run.txt")"',
        applied:
          'applied="$(applied_versions_of "${RUNNER_TEMP}/test-push.txt")"',
        dryFile: "test-dry-run.txt",
        pushFile: "test-push.txt",
      },
      {
        label: "the PROD apply",
        job: APPLY_JOB,
        step: PROD_PUSH_STEP,
        planned: 'planned="$(versions_of /tmp/prod-dry-run.txt)"',
        applied: 'applied="$(applied_versions_of /tmp/prod-push.txt)"',
        dryFile: "/tmp/prod-dry-run.txt",
        pushFile: "/tmp/prod-push.txt",
      },
    ] as const;

    it("both sites define the apply-line scrape and bind it to `applied` alone", () => {
      expect(
        WF.split("\n").filter((l) => l.trim() === APPLIED_FN).length,
        "the apply-line scrape is not defined at BOTH sites. Fixing one only would leave the " +
          "other comparing the plan against itself — and the other one is production, which " +
          "this workflow's own comment calls the environment where being wrong is not " +
          "recoverable by a re-run.",
      ).toBe(2);

      for (const site of SITES) {
        const block = jobBlock(WF, site.job);
        expect(
          liveLineCount(block, APPLIED_FN),
          `${site.label} lost the apply-line scrape`,
        ).toBe(1);
        expect(
          liveLineCount(block, APPLIED_AWK),
          `${site.label}'s apply-line scrape is no longer the measured awk one-liner. It must ` +
            `stay awk and not \`grep -o ... || true\`: grep exits 1 on no match, \`set -e\` ` +
            `aborts, and the \`|| true\` that repairs it is a softening token this job bans.`,
        ).toBe(1);
        expect(
          liveLineCount(block, site.planned),
          `${site.label}: \`planned\` no longer reads the DRY-RUN log with the whole-stdout ` +
            `scrape. The dry-run's bullet list IS the plan; that half was never the defect.`,
        ).toBe(1);
        expect(
          liveLineCount(block, site.applied),
          `${site.label}: \`applied\` no longer reads the PUSH log with the apply-line scrape.`,
        ).toBe(1);

        calibrate(
          `${site.label} binds \`applied\` to the apply-line scrape`,
          (t) =>
            t.replace(
              site.applied,
              site.applied.replace("applied_versions_of", "versions_of"),
            ),
          (t) => liveLineCount(jobBlock(t, site.job), site.applied) === 1,
        );
      }

      // ⛔ The regression pinned by ABSENCE, at FILE scope rather than per job: a third
      // site added later with the old scrape is caught here even though no per-site
      // assertion above knows it exists.
      const reverted = WF.split("\n").filter(
        (l) => !/^\s*#/.test(l) && l.includes('applied="$(versions_of'),
      );
      expect(
        reverted,
        `the whole-stdout scrape is back on \`applied\`:\n${reverted.join("\n")}`,
      ).toEqual([]);
    });

    /**
     * Slice the two scrape functions and their two assignments out of a step, so this
     * test EXECUTES the shipped bytes — including WHICH function is bound to WHICH set,
     * which is the entire defect — rather than grepping for their names.
     */
    function extractScrapeFragment(stepName: string): string {
      const lines = extractRunScript(WF, stepName).split("\n");
      const start = lines.findIndex((l) => l.trim() === "versions_of() {");
      const end = lines.findIndex((l) =>
        l.trimStart().startsWith('applied="$('),
      );
      if (start < 0 || end < start) {
        throw new Error(
          `could not slice the planned/applied scrape out of "${stepName}". This test EXECUTES ` +
            `those functions over measured CLI logs rather than grepping for them, so a rewrite ` +
            `makes the extraction THROW instead of silently passing over nothing.`,
        );
      }
      return `${lines.slice(start, end + 1).join("\n")}\n`;
    }

    const VERDICT_TAIL = [
      'if [ "${planned}" != "${applied}" ]; then echo "VERDICT: DISAGREE"; else echo "VERDICT: AGREE"; fi',
      'printf "planned=[%s]\\n" "${planned}"',
      'printf "applied=[%s]\\n" "${applied}"',
      "",
    ].join("\n");

    const runScrape = (
      fragment: string,
      files: Record<string, string>,
    ): { status: number; out: string } =>
      runScript(`set -euo pipefail\n${fragment}${VERDICT_TAIL}`, {}, { files });

    /**
     * ⛔ THE FIXTURE BODIES ARE THE MEASURED CLI OUTPUT of run 34200188676 (push,
     * 2026-09-08 — the last run that actually applied a migration), not a shape chosen
     * to make the assertion come out right. That run's real migration filename is
     * carried verbatim; the synthetic versions used by the partial-apply arm keep the
     * same line shapes.
     */
    const FILE_OF: Record<string, string> = {
      "20260908120000":
        "20260908120000_drop_create_allocator_connected_strategy.sql",
    };
    const fileOf = (v: string): string =>
      FILE_OF[v] ?? `${v}_partial_apply_fixture.sql`;

    /** A no-op run prints this and nothing else — run 34354619770, headSha 06db9958. */
    const NOOP_LOG =
      "Connecting to remote database...\nRemote database is up to date.\n";

    const dryRunLog = (planned: readonly string[]): string =>
      planned.length === 0
        ? NOOP_LOG
        : [
            "DRY RUN: migrations will *not* be pushed to the database.",
            "Connecting to remote database...",
            "Would push these migrations:",
            ...planned.map((v) => ` • ${fileOf(v)}`),
            "Finished supabase db push.",
            "",
          ].join("\n");

    const pushLog = (
      planned: readonly string[],
      applied: readonly string[],
    ): string =>
      planned.length === 0
        ? NOOP_LOG
        : [
            "Connecting to remote database...",
            // ⛔ THE PROMPT ECHO. It restates the PLANNED set verbatim, and it is the
            // reason the whole-stdout scrape could not fail. A fixture without this
            // line proves nothing about the defect.
            "Do you want to push these migrations to the remote database?",
            ...planned.map((v) => ` • ${fileOf(v)}`),
            "",
            " [Y/n]",
            ...applied.map((v) => `Applying migration ${fileOf(v)}...`),
            "Finished supabase db push.",
            "",
          ].join("\n");

    const REAL = "20260908120000";
    const W1 = "20260101000000";
    const W2 = "20260102000000";

    it(
      "EXECUTED: agrees on a real apply, DISAGREES on a partial one the OLD scrape called green",
      () => {
        for (const site of SITES) {
          const fragment = extractScrapeFragment(site.step);
          const oldScrape = fragment.replace(
            /applied="\$\(applied_versions_of/,
            'applied="$(versions_of',
          );
          expect(
            oldScrape,
            `CALIBRATION (${site.label}): the pre-fix whole-stdout scrape could not be ` +
              `reconstructed, so the "the old one called this GREEN" arm below proves nothing`,
          ).not.toBe(fragment);

          const files = (
            planned: readonly string[],
            applied: readonly string[],
          ): Record<string, string> => ({
            [site.dryFile]: dryRunLog(planned),
            [site.pushFile]: pushLog(planned, applied),
          });

          // (a) THE REAL NON-EMPTY PAIR — one planned, one applied, prompt echo present.
          const real = runScrape(fragment, files([REAL], [REAL]));
          expect(
            real.status,
            `${site.label}: the scrape exited ${real.status}\n${real.out}`,
          ).toBe(0);
          expect(
            real.out,
            `${site.label}: the scrapes DISAGREED on the run that really did apply what it ` +
              `planned (run 34200188676). A check that reddens a correct apply gets softened.` +
              `\n${real.out}`,
          ).toContain("VERDICT: AGREE");
          expect(real.out).toContain(`applied=[${REAL}]`);

          // Calibration for (a): blind the apply-line pattern and the agreement must
          // collapse — otherwise this arm is not reading the push log at all.
          const blinded = runScrape(
            fragment.replace(
              "/Applying migration/",
              "/Applying migration NEVER-MATCHES/",
            ),
            files([REAL], [REAL]),
          );
          expect(
            blinded.out,
            `CALIBRATION (${site.label}): the scrapes still AGREED with the apply-line pattern ` +
              `blinded, so arm (a) is not measuring the apply lines\n${blinded.out}`,
          ).toContain("VERDICT: DISAGREE");

          // (b) THE PARTIAL APPLY — the arm that proves this control can fail. TWO
          // planned, BOTH echoed by the prompt, only ONE actually applied.
          const partial = runScrape(fragment, files([W1, W2], [W1]));
          expect(
            partial.out,
            `⛔ ${site.label}: the scrapes AGREED on a push that applied ONE of the TWO versions ` +
              `its own dry-run planned. This is the exact state the comparison exists to catch, ` +
              `and half a migration set on a database is worse than none.\n${partial.out}`,
          ).toContain("VERDICT: DISAGREE");
          expect(partial.out).toContain(`applied=[${W1}]`);
          expect(
            partial.out,
            `${site.label}: the missing version is not named`,
          ).toContain(W2);

          // ⛔ AND THE RECORD OF WHAT WAS BROKEN: the SAME BYTES, through the pre-fix
          // whole-stdout scrape, come back AGREE.
          const partialOld = runScrape(oldScrape, files([W1, W2], [W1]));
          expect(
            partialOld.out,
            `CALIBRATION (${site.label}): the pre-fix whole-stdout scrape did NOT call the ` +
              `partial-apply fixture green. Either the fixture lost its confirmation-prompt echo ` +
              `— the trap this test exists to avoid — or the reconstruction of the old scrape is ` +
              `wrong. Either way this arm is not recording the defect.\n${partialOld.out}`,
          ).toContain("VERDICT: AGREE");
          expect(
            partialOld.out,
            "the pre-fix scrape read the MISSING version straight out of the prompt echo — that " +
              "is the defect, stated as a value",
          ).toContain(`applied=[${W1}\n${W2}]`);

          // (c) THE NO-OP PAIR — the branch this fix must leave alone. Run 34354619770.
          const noop = runScrape(fragment, files([], []));
          expect(
            noop.status,
            `${site.label}: the scrape exited ${noop.status} on a no-op run. An awk pattern that ` +
              `matches nothing must not abort the step under \`set -euo pipefail\`.\n${noop.out}`,
          ).toBe(0);
          expect(noop.out).toContain("VERDICT: AGREE");
          expect(noop.out).toContain("planned=[]");
          expect(noop.out).toContain("applied=[]");

          // ⚠️ THE HONEST LIMIT OF ARM (c), stated rather than left implied. It is a
          // NON-REGRESSION arm and it CANNOT be calibrated against the code: a no-op log
          // carries no 14-digit version anywhere, so the old scrape and the new one both
          // return the empty set and NO mutation of the scrape flips this verdict — which
          // is asserted, not assumed, on the next line. What arm (c) does prove is that
          // the new pattern does not abort the step on an empty match. The BEHAVIOURAL
          // evidence for the empty branch — hard-fail on `push`, tolerated on
          // `workflow_dispatch` — lives in the EXECUTED full-step tests above, which run
          // the whole step and assert exit 1 and exit 0.
          expect(
            runScrape(oldScrape, files([], [])).out,
            "the old scrape DISAGREED on a no-op pair, so the empty branch did change behaviour " +
              "and the claim in the step comment is false",
          ).toContain("VERDICT: AGREE");
          // Calibration that this arm reads its fixtures at all: give the same no-op
          // dry-run a push log with an apply line and the verdict must flip.
          const noopProbe = runScrape(fragment, {
            [site.dryFile]: dryRunLog([]),
            [site.pushFile]: pushLog([W1], [W1]),
          });
          expect(
            noopProbe.out,
            `CALIBRATION (${site.label}): arm (c) did not flip when the push log gained an apply ` +
              `line, so it is not reading its fixtures\n${noopProbe.out}`,
          ).toContain("VERDICT: DISAGREE");
        }
      },
      EXEC_TEST_TIMEOUT_MS,
    );
  });

  // ---------------------------------------------------------------------------
  // The all-green divergence: TEST applied, PROD skipped for want of credentials.
  // ---------------------------------------------------------------------------
  describe("an all-green run that leaves TEST ahead of PROD is a named red", () => {
    /**
     * THE DIVERGENCE. On a `workflow_dispatch` against main with the PROD credentials
     * absent: `plan` is GREEN (Phase 142.1 D-02/R1 deliberately tolerates the
     * unconfigured state on a dispatch), `apply-test` is GREEN and really did APPLY to
     * the shared TEST database, the verdict is GREEN because apply-test succeeded, and
     * `apply` silently SKIPS. Every check green or grey, and shared TEST — which other
     * people's CI runs against — now carries schema PROD does not.
     */
    it("the divergence job needs BOTH plan and apply-test, and is if: always()", () => {
      const block = jobBlock(WF, DIVERGENCE_JOB);
      expect(block, `${DIVERGENCE_JOB} is gone`).not.toBe("");
      expect(liveLineCount(block, "needs: [plan, apply-test]")).toBe(1);
      expect(liveLineCount(block, "if: always()")).toBe(1);
      for (const wiring of [
        "APPLY_TEST_RESULT: ${{ needs.apply-test.result }}",
        "PLAN_RESULT: ${{ needs.plan.result }}",
        "PLAN_CONFIGURED: ${{ needs.plan.outputs.configured }}",
      ]) {
        expect(
          liveLineCount(block, wiring),
          `${DIVERGENCE_JOB} lost its \`${wiring}\` wiring — it then judges something other ` +
            `than the two jobs whose disagreement it exists to name`,
        ).toBe(1);
        calibrate(
          `the divergence job's \`${wiring}\` wiring is line-exact`,
          (s) =>
            mutateInJob(
              s,
              DIVERGENCE_JOB,
              `          ${wiring}\n`,
              `          ${wiring.split(":")[0]}: success\n`,
            ),
          (t) => liveLineCount(jobBlock(t, DIVERGENCE_JOB), wiring) === 1,
        );
      }
      calibrate(
        "the divergence job is if: always()",
        (s) =>
          s.replace(
            `  ${DIVERGENCE_JOB}:\n    needs: [plan, apply-test]\n    if: always()\n`,
            `  ${DIVERGENCE_JOB}:\n    needs: [plan, apply-test]\n`,
          ),
        (t) => liveLineCount(jobBlock(t, DIVERGENCE_JOB), "if: always()") === 1,
      );
    });

    it(
      "EXECUTED: it reddens ONLY the TEST-applied / PROD-unconfigured combination",
      () => {
        const script = extractRunScript(WF, DIVERGENCE_STEP);
        const run = (
          applyTest: string,
          plan: string,
          configured: string,
        ): { status: number; out: string } =>
          runScript(script, {
            APPLY_TEST_RESULT: applyTest,
            PLAN_RESULT: plan,
            PLAN_CONFIGURED: configured,
          });

        const diverged = run("success", "success", "false");
        expect(
          diverged.status,
          `the divergence job exited ${diverged.status} on the exact all-green divergence: ` +
            `apply-test SUCCEEDED (so TEST was written to) while the PROD apply was skipped for ` +
            `want of credentials. It must exit 1 — that asymmetry is the one state in this ` +
            `workflow with no other red anywhere.\n${diverged.out}`,
        ).toBe(1);
        expect(diverged.out).toContain("AHEAD OF PRODUCTION");
        expect(
          diverged.out,
          "the refusal does not name the three values whose absence produced it",
        ).toContain("SUPABASE_ACCESS_TOKEN");

        for (const [label, applyTest, plan, configured] of [
          ["PROD credentials present", "success", "success", "true"],
          [
            "the TEST apply failed (the verdict job owns that)",
            "failure",
            "success",
            "false",
          ],
          [
            "the TEST apply was skipped (the verdict job owns that)",
            "skipped",
            "success",
            "false",
          ],
          ["the plan job itself is already red", "success", "failure", ""],
        ] as const) {
          const r = run(applyTest, plan, configured);
          expect(
            r.status,
            `the divergence job exited ${r.status} when ${label}. It must be SILENT there — a ` +
              `second red on a state another job already names is noise, and noise is what gets ` +
              `a fail-loud check softened.\n${r.out}`,
          ).toBe(0);
        }

        // Calibration: make the configured branch unconditional and the red disappears.
        const defanged = script.replace(
          'elif [ "${PLAN_CONFIGURED}" = "true" ]; then',
          "elif true; then",
        );
        expect(
          defanged,
          "CALIBRATION: the configured branch was not found to gut",
        ).not.toBe(script);
        expect(
          run("success", "success", "false").status,
          "sanity: the un-mutated script reddens the divergence",
        ).toBe(1);
        expect(
          runScript(defanged, {
            APPLY_TEST_RESULT: "success",
            PLAN_RESULT: "success",
            PLAN_CONFIGURED: "false",
          }).status,
          "CALIBRATION: the divergence still reddened with its condition replaced by `true` — " +
            "this test is not measuring the branch",
        ).toBe(0);
      },
      EXEC_TEST_TIMEOUT_MS,
    );
  });
});
