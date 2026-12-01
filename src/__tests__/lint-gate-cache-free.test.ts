/**
 * LINT GATE CACHE-FREE PIN — Phase 249 TESTLANES, LANE-03.
 *
 * CONTEXT decision [LANE-03], verbatim: "CI lints without the ESLint result cache (drop the
 * `Cache ESLint` step and use a no-cache invocation in CI and `contracts.yml`), keep
 * `--cache` for local dev only if a test pins that CI never uses it; a test asserts cold
 * and warm runs report the same warnings". The orchestrator brief went one step further:
 * `package.json`'s `lint` script itself is no-cache, so no cached invocation remains
 * anywhere and there is no `lint:fast` script.
 *
 * ⛔ THE DEFECT THIS FILE CATCHES. ESLint's result cache hashes the resolved config with
 * every FUNCTION dropped. A local-plugin rule is a function (`create`), so editing a rule
 * body in `tools/eslint-plugin-quantalyze` leaves the hash unchanged, and every file whose
 * own mtime and size did not move replays its OLD verdict on a warm cache. Measured at
 * planning time: warm 3 problems against cold 6 after such an edit. The gate then goes
 * green (or stays quiet) on findings it would report cold.
 *
 * ⚠️ WHY CI'S OLD `Cache ESLint` STEP WAS INERT, BY ACCIDENT ONLY. A fresh checkout
 * refreshes every file's mtime, and the default cache strategy is `metadata` (mtime +
 * size), so a restored cache entry never matched anything. Switching that strategy to
 * `content` would have made the step an effective mask. The step is deleted rather than
 * left as a loaded gun.
 *
 * WHAT EACH ARM PINS, AND HOW IT FAILS
 *   P1  `package.json`'s lint gate: first `&&` segment is exactly `eslint --no-cache src/`
 *       and no cache flag token appears anywhere in `scripts.lint`.
 *   P2  no workflow runs ESLint with a cache flag or names the ESLint cache file.
 *   P3  `frontend-lint` restores no ESLint result cache, still runs `npm run lint`, and
 *       still restores `node_modules` (that last clause keeps P3 from being over-broad).
 *   P4  `contracts.yml` lints `src` with `--no-cache`.
 *   B1  behavioural: run the SHIPPED flags (taken from `scripts.lint`, not a copy) twice
 *       around a rule-body edit and compare with a cold reference run. RED if the gate
 *       replays a stale verdict.
 *
 * ⭐ Every structural predicate is written over arbitrary text and calibrated on a mutated
 * copy (`calibrate`): the mutant must differ, the predicate must hold on the real text and
 * must FLIP on the mutant. A predicate only ever applied to passing input is not evidence.
 * ⭐ An absent job, an absent workflow directory and an empty listing are offenders, never a
 * clean scan: every absence check first requires a non-empty subject.
 *
 * ⚠️ The helpers `jobBlock` (with `NEXT_JOB_RE` / `ANY_JOB_KEY_RE`), `liveLines` and
 * `calibrate` are COPIED by symbol from `src/__tests__/baseline-redump-wiring.test.ts`, never
 * imported: the repo's workflow pins are deliberately self-contained so they fail
 * independently.
 *
 * ⛔ B1 never writes the repo's `node_modules/.cache`. In a git worktree `node_modules` is a
 * symlink into the main checkout, so every ESLint spawn runs with its cwd inside a fresh
 * temp directory that carries its own empty `node_modules/.cache`, and a relative cache
 * location resolves there.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const WORKFLOW_DIR = ".github/workflows";
const CI_PATH = `${WORKFLOW_DIR}/ci.yml`;
const CONTRACTS_PATH = `${WORKFLOW_DIR}/contracts.yml`;
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const PKG_TEXT = read("package.json");
const CI = read(CI_PATH);
const CONTRACTS = read(CONTRACTS_PATH);

/** A cache flag as its own token: `--cache`, `--cache-location`, `--cache-strategy`. NOT `--no-cache`. */
const CACHE_FLAG_RE = /(^|\s)--cache(?:-location|-strategy)?(?=[\s=]|$)/;
const CACHE_FILE_NEEDLE = "eslintcache";
const GATE_ESLINT_SEGMENT = "eslint --no-cache src/";

// ---------------------------------------------------------------------------
// Copied helpers (see the header). Every predicate takes TEXT, so it can run on a mutant.
// ---------------------------------------------------------------------------

/** A job's block, header line included, up to the next 2-space job key. */
function jobBlock(text: string, job: string): string {
  const head = `\n  ${job}:\n`;
  const start = text.indexOf(head);
  if (start < 0) return "";
  const after = text.slice(start + head.length);
  // `[^\S\n]*` admits trailing horizontal whitespace and `(#[^\n]*)?` a trailing
  // comment on the successor key, so a valid-YAML successor never lets the slice run on.
  const NEXT_JOB_RE = /\n {2}[A-Za-z_][\w-]*:[^\S\n]*(#[^\n]*)?\n/;
  /** Deliberately weaker: ANY 2-space key. The gap between the two is what throws. */
  const ANY_JOB_KEY_RE = /\n {2}[A-Za-z_][\w-]*:/;
  const next = after.match(NEXT_JOB_RE);
  const loose = after.match(ANY_JOB_KEY_RE);
  if (loose && (!next || (loose.index ?? 0) < (next.index ?? 0))) {
    throw new Error(
      `jobBlock(${job}): a top-level key FOLLOWS it ` +
        `(${JSON.stringify(after.slice(loose.index ?? 0, (loose.index ?? 0) + 60))}) ` +
        "but NEXT_JOB_RE did not match it, so this slice would silently run past it. " +
        "Widen NEXT_JOB_RE.",
    );
  }
  return head + (next ? after.slice(0, next.index) : after);
}

/** Non-comment lines of a block. A commented-out line is not a line that runs. */
function liveLines(block: string): string[] {
  return block.split("\n").filter((l) => !/^\s*#/.test(l));
}

function calibrate(
  label: string,
  mutate: (s: string) => string,
  predicate: (s: string) => boolean,
  text: string,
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
// Predicates (all over text).
// ---------------------------------------------------------------------------

/** `scripts.lint` out of package.json text; "" when absent. */
function lintScript(pkgText: string): string {
  const parsed = JSON.parse(pkgText) as { scripts?: Record<string, string> };
  return parsed.scripts?.lint ?? "";
}

/** The ESLint invocation: everything before the first `&&`, trimmed. */
function gateSegment(script: string): string {
  return script.split("&&")[0].trim();
}

function lintGateIsCacheFree(pkgText: string): boolean {
  const script = lintScript(pkgText);
  return (
    script !== "" &&
    gateSegment(script) === GATE_ESLINT_SEGMENT &&
    !CACHE_FLAG_RE.test(script)
  );
}

/** True when a workflow text has a live ESLint line carrying a cache flag, or a live line naming the cache file. */
function workflowCachesEslint(text: string): boolean {
  return liveLines(text).some(
    (l) =>
      (/eslint/i.test(l) && CACHE_FLAG_RE.test(l)) ||
      l.includes(CACHE_FILE_NEEDLE),
  );
}

function frontendLintIsCacheFree(ciText: string): boolean {
  const block = jobBlock(ciText, "frontend-lint");
  if (block === "") return false;
  const live = liveLines(block);
  return (
    live.some((l) => l.trim() === "- run: npm run lint") &&
    !live.some((l) => /uses:\s*actions\/cache@/.test(l)) &&
    !live.some((l) => l.includes(CACHE_FILE_NEEDLE)) &&
    live.some((l) => /uses:\s*actions\/cache\/restore@/.test(l))
  );
}

function contractsLintsNoCache(text: string): boolean {
  return liveLines(text).some(
    (l) => l.trim() === "run: npx eslint --no-cache src/",
  );
}

// ---------------------------------------------------------------------------
// B1 support: the gate's own flags against a throwaway project.
// ---------------------------------------------------------------------------

/** The installed ESLint CLI script. ESLint 9's `exports` map hides `bin/eslint.js`, so go via the manifest. */
function eslintBin(): string {
  const req = createRequire(join(ROOT, "package.json"));
  return join(dirname(req.resolve("eslint/package.json")), "bin", "eslint.js");
}

function pluginSource(names: string[]): string {
  return [
    `const NAMES = ${JSON.stringify(names)};`,
    "export default {",
    "  rules: {",
    "    flagged: {",
    "      meta: { type: 'suggestion', schema: [] },",
    "      create(context) {",
    "        return {",
    "          Identifier(node) {",
    "            if (NAMES.includes(node.name)) {",
    "              context.report({ node, message: `name ${node.name}` });",
    "            }",
    "          },",
    "        };",
    "      },",
    "    },",
    "  },",
    "};",
    "",
  ].join("\n");
}

const ESLINT_CONFIG = [
  'import plugin from "./plugin.mjs";',
  "export default [",
  '  { files: ["**/*.js"], plugins: { q: plugin }, rules: { "q/flagged": "warn" } },',
  "];",
  "",
].join("\n");

type Finding = { ruleId: string | null; line: number; column: number; message: string };

function runEslint(args: string[], cwd: string): Finding[] {
  const res = spawnSync(process.execPath, [eslintBin(), ...args], {
    cwd,
    encoding: "utf8",
    timeout: 45_000,
  });
  if (res.status !== 0) {
    throw new Error(
      `ESLint ${args.join(" ")} exited ${res.status} (signal ${res.signal}); stderr: ${res.stderr}`,
    );
  }
  const parsed = JSON.parse(res.stdout) as Array<{ messages: Finding[] }>;
  return parsed.flatMap((f) =>
    f.messages.map((m) => ({
      ruleId: m.ruleId,
      line: m.line,
      column: m.column,
      message: m.message,
    })),
  );
}

describe("LANE-03: the lint gate is cache-free (Phase 249 TESTLANES)", () => {
  it("package.json's lint gate runs ESLint with no result cache", () => {
    expect(
      gateSegment(lintScript(PKG_TEXT)),
      "the first && segment of scripts.lint must be exactly the no-cache ESLint call",
    ).toBe(GATE_ESLINT_SEGMENT);
    expect(
      CACHE_FLAG_RE.test(lintScript(PKG_TEXT)),
      "scripts.lint carries a cache flag token",
    ).toBe(false);
    expect(lintGateIsCacheFree(PKG_TEXT)).toBe(true);
    calibrate(
      "P1",
      (s) => s.replace("eslint --no-cache src/", "eslint --cache src/"),
      lintGateIsCacheFree,
      PKG_TEXT,
    );
  });

  it("no workflow runs ESLint with a result cache or names its cache file", () => {
    const files = readdirSync(join(ROOT, WORKFLOW_DIR)).filter((f) =>
      f.endsWith(".yml"),
    );
    expect(
      files.length,
      "the workflow directory listing is empty or absent: an empty scan is not a clean scan",
    ).toBeGreaterThan(0);
    const offenders = files.filter((f) =>
      workflowCachesEslint(read(`${WORKFLOW_DIR}/${f}`)),
    );
    expect(
      offenders,
      "these workflows run ESLint with a cache flag or name the ESLint cache file",
    ).toEqual([]);
    // Calibrate the predicate in the OFFENDER direction: it is true on the cached text.
    const cached = CONTRACTS.replace("--no-cache", "--cache");
    expect(cached, "CALIBRATION P2: mutation identical").not.toBe(CONTRACTS);
    expect(
      workflowCachesEslint(cached),
      "CALIBRATION P2: the offender predicate did NOT fire on a cached ESLint line",
    ).toBe(true);
    expect(
      workflowCachesEslint(CONTRACTS),
      "P2: the offender predicate fires on the real contracts.yml (it must be clean)",
    ).toBe(false);
  });

  it("frontend-lint restores no ESLint result cache and still runs npm run lint", () => {
    expect(
      jobBlock(CI, "frontend-lint"),
      "frontend-lint is absent from ci.yml: an absent job is an offender",
    ).not.toBe("");
    expect(frontendLintIsCacheFree(CI)).toBe(true);
    calibrate(
      "P3",
      (s) =>
        s.replace(
          "      - run: npm run lint\n",
          "      - name: Cache ESLint\n" +
            "        uses: actions/cache@0000000000000000000000000000000000000000  # v0\n" +
            "        with:\n" +
            "          path: node_modules/.cache/.eslintcache\n" +
            "      - run: npm run lint\n",
        ),
      frontendLintIsCacheFree,
      CI,
    );
  });

  it("contracts.yml lints src with --no-cache", () => {
    expect(contractsLintsNoCache(CONTRACTS)).toBe(true);
    calibrate(
      "P4",
      (s) => s.replace("--no-cache", "--cache"),
      contractsLintsNoCache,
      CONTRACTS,
    );
  });

  it(
    "a local-plugin rule edit is reported on the very next gate run (cold equals warm)",
    () => {
      const script = lintScript(PKG_TEXT);
      const segment = gateSegment(script);
      expect(segment.startsWith("eslint "), `gate segment is not an ESLint call: ${segment}`).toBe(true);
      const gateArgs = [...segment.slice("eslint ".length).split(/\s+/).filter(Boolean), "--format", "json"];

      const dir = mkdtempSync(join(tmpdir(), "lint-gate-cache-free-"));
      try {
        mkdirSync(join(dir, "src"));
        mkdirSync(join(dir, "node_modules", ".cache"), { recursive: true });
        writeFileSync(
          join(dir, "src", "x.js"),
          "const foo = 1;\nconst bar = 2;\nconsole.log(foo, bar);\n",
        );
        writeFileSync(join(dir, "plugin.mjs"), pluginSource(["foo"]));
        writeFileSync(join(dir, "eslint.config.mjs"), ESLINT_CONFIG);

        // Run 1: the gate's own flags; fills the cache if the gate uses one.
        const run1 = runEslint(gateArgs, dir);

        // The rule body changes; the source file is untouched.
        writeFileSync(join(dir, "plugin.mjs"), pluginSource(["foo", "bar"]));
        const run2 = runEslint(gateArgs, dir);

        // Cold reference: no cache at all.
        const reference = runEslint(["--no-cache", "--format", "json", "src/"], dir);

        expect(
          reference.length,
          "the rule edit did not change the verdict, so this arm is vacuous",
        ).toBeGreaterThan(run1.length);
        expect(
          run2,
          `COLD!=WARM: the gate reported ${run2.length} finding(s) after a rule edit but a cold run reports ${reference.length}`,
        ).toEqual(reference);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
