/**
 * prod-prober DISPATCH WIRING PIN — phase 280 PROBER, plan 05 (OPSA-01).
 *
 * ⛔ THE DEFECT THIS FILE CATCHES. `public.prod_prober_dispatch()` (a PROD SECURITY DEFINER
 * function, posted by pg_cron) sends GitHub a `workflow_dispatch` body. GitHub answers 422 to
 * any input key the workflow does not declare, and `net.http_post` is fire-and-forget, so that
 * refusal lands in `net._http_response` behind a green cron tick: the prober would silently
 * stop running while every cron surface read "success". The function lives in a migration and
 * the inputs live in a workflow, so neither can notice the other move. This file binds them.
 *
 * What is bound, and to what:
 *   1. the migration's `body :=` jsonb literal -> the workflow's `on.workflow_dispatch.inputs`
 *      (every key declared, `mode` one of its options, `ref` is `main`);
 *   2. the body's `trigger` value -> the literal the probe step's POSTURE LINE compares
 *      `TRIGGER` to (an unattended trigger must take the exit-0 posture, or an hourly red run
 *      lands a red check on main's HEAD and Railway's wait-for-CI skips the deploy);
 *   3. `inputs.trigger` -> reaches a shell only as the whole `env:` value (injection safety);
 *   4. the URL's workflow file name -> a file that exists under `.github/workflows/`.
 *
 * ⭐ EVERY PREDICATE IS WRITTEN OVER ARBITRARY TEXT AND CALIBRATED ON AN IN-MEMORY MUTANT. A
 * predicate only ever applied to the passing input can be satisfied by one that matches
 * anything. Each CALIBRATION case asserts the copy differs from the original, then asserts the
 * predicate flips on it. Mutants never touch the disk.
 *
 * ⚠️ Self-contained on purpose (the wiring tests' rule, CONTEXT Area 3): no shared helper module
 * that only wiring tests import, so `anchorIndex` and `sliceBetweenAnchors` are restated here.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const WORKFLOW_PATH = join(WORKFLOWS_DIR, "prod-prober.yml");
const MIGRATIONS_DIR = join(REPO_ROOT, "supabase", "migrations");
const MIGRATION_SUFFIX = "_prod_prober_dispatch.sql";

const WORKFLOW_TEXT = readFileSync(WORKFLOW_PATH, "utf8");

// ---------------------------------------------------------------------------
// Anchors. ⛔ AN ABSENT ANCHOR IS A FINDING, NOT A VALUE: `indexOf` returns -1 on a miss and
// `slice` reads a negative index from the END, so a narrowing slice whose anchor was renamed
// degenerates into a subject every `toContain` sails over. Throw, and name the anchor.
// ---------------------------------------------------------------------------

/** `text.indexOf(anchor)`, but a miss THROWS by name instead of returning -1. */
function anchorIndex(text: string, anchor: string, from = 0): number {
  const at = text.indexOf(anchor, from);
  if (at < 0) {
    throw new Error(
      `ANCHOR MISSING: ${JSON.stringify(anchor)} is not present in the subject text. The narrowing ` +
        `slice that wanted it would have degenerated and every assertion over the result would ` +
        `have passed vacuously. Fix the anchor or the subject — do not default it.`,
    );
  }
  return at;
}

/** The region from `startAnchor` up to `endAnchor`; either miss throws by name. */
function sliceBetweenAnchors(text: string, startAnchor: string, endAnchor: string): string {
  const start = anchorIndex(text, startAnchor);
  return text.slice(start, anchorIndex(text, endAnchor, start));
}

/** Lines that are not YAML comments. A comment may legitimately mention any token below. */
function nonCommentLines(text: string): string[] {
  return text.split("\n").filter((l) => !/^\s*#/.test(l));
}

// ---------------------------------------------------------------------------
// The migration side: the dispatch function's body, comments stripped.
// ---------------------------------------------------------------------------

function dispatchMigrationPath(): string {
  const matches = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(MIGRATION_SUFFIX));
  if (matches.length !== 1) {
    throw new Error(
      `expected exactly ONE supabase/migrations/*${MIGRATION_SUFFIX}, found ${matches.length}: ` +
        `${JSON.stringify(matches)}. A second copy would make "the function's body" ambiguous.`,
    );
  }
  return join(MIGRATIONS_DIR, matches[0]);
}

/** Block comments and `--` line comments removed, so a header sentence can never be parsed as code. */
function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}

interface DispatchBody {
  ref: string;
  inputs: Record<string, string>;
}

function parseDispatchBody(sqlText: string): DispatchBody {
  const code = stripSqlComments(sqlText);
  const found = [...code.matchAll(/body\s*:=\s*'([^']*)'::jsonb/g)];
  if (found.length !== 1) {
    throw new Error(
      `expected exactly ONE \`body := '<json>'::jsonb\` literal in the dispatch migration, found ${found.length}`,
    );
  }
  const parsed = JSON.parse(found[0][1]) as DispatchBody;
  if (typeof parsed.ref !== "string" || typeof parsed.inputs !== "object" || parsed.inputs === null) {
    throw new Error(`the dispatch body must carry a string \`ref\` and an \`inputs\` object: ${found[0][1]}`);
  }
  return parsed;
}

/** The workflow file name inside the function's `c_path` constant (`.../workflows/<file>/dispatches`). */
function dispatchWorkflowFile(sqlText: string): string {
  const code = stripSqlComments(sqlText);
  const m = code.match(/c_path\s+CONSTANT\s+TEXT\s*:=\s*'([^']*)'/);
  if (!m) throw new Error("no `c_path CONSTANT TEXT := '...'` declaration in the dispatch migration");
  const file = m[1].match(/\/actions\/workflows\/([^/]+)\/dispatches$/);
  if (!file) throw new Error(`c_path is not a /actions/workflows/<file>/dispatches path: ${m[1]}`);
  return file[1];
}

// ---------------------------------------------------------------------------
// The workflow side. Every predicate takes TEXT so it can be run against a mutant.
// ---------------------------------------------------------------------------

/** `on.workflow_dispatch.inputs`: from the `inputs:` key to the top-level `permissions:` key. */
function dispatchInputsRegion(text: string): string {
  return sliceBetweenAnchors(
    text.slice(anchorIndex(text, "\n  workflow_dispatch:\n")),
    "    inputs:\n",
    "\npermissions:",
  );
}

/** Keys declared directly under `inputs:` (six-space indent, nothing after the colon). */
function declaredInputKeys(text: string): string[] {
  return [...dispatchInputsRegion(text).matchAll(/^      ([A-Za-z0-9_]+):\s*$/gm)].map((m) => m[1]);
}

/** The `options:` list of the `mode` choice input. */
function modeOptions(text: string): string[] {
  const region = dispatchInputsRegion(text);
  const start = anchorIndex(region, "      mode:\n");
  const rest = region.slice(start + "      mode:\n".length);
  const nextKey = rest.search(/^      [A-Za-z0-9_]+:\s*$/m);
  const block = nextKey < 0 ? rest : rest.slice(0, nextKey);
  return [...block.matchAll(/^\s+- (.+?)\s*$/gm)].map((m) => m[1]);
}

/** The probe step: from its name to its `run: |` line. Misses throw by name. */
function probeStepEnv(text: string): string {
  return sliceBetweenAnchors(text, "- name: Probe production", "\n        run: |");
}

/** The probe step's whole text (env + run), up to the next step. */
function probeStepText(text: string): string {
  const start = anchorIndex(text, "- name: Probe production");
  return text.slice(start, anchorIndex(text, "\n      - name: Capture the cron manifest", start));
}

/**
 * The literal the POSTURE LINE compares `TRIGGER` to, or null when no posture line has the exact
 * unattended shape: the `schedule` test OR the `TRIGGER` test, whole line, `then` at the end.
 */
function postureLiteral(text: string): string | null {
  const re = /^\s*if \[ "\$\{GITHUB_EVENT_NAME:-\}" = "schedule" \] \|\| \[ "\$\{TRIGGER:-\}" = "([^"]*)" \]; then\s*$/;
  const hits = nonCommentLines(probeStepText(text))
    .map((l) => l.match(re))
    .filter((m): m is RegExpMatchArray => m !== null);
  return hits.length === 1 ? hits[0][1] : null;
}

/**
 * Non-comment lines that read `inputs.trigger` anywhere except as the whole env value. The
 * compliant line is counted separately: zero compliant lines means the variable is never set.
 */
const TRIGGER_ENV_LINE = /^\s*TRIGGER: \$\{\{ inputs\.trigger \}\}\s*$/;
function triggerInputReaders(text: string): { compliant: number; offenders: string[] } {
  const readers = nonCommentLines(text).filter((l) => /inputs[.[]\s*['"]?trigger\b/.test(l));
  return {
    compliant: readers.filter((l) => TRIGGER_ENV_LINE.test(l)).length,
    offenders: readers.filter((l) => !TRIGGER_ENV_LINE.test(l)).map((l) => l.trim()),
  };
}

// ---------------------------------------------------------------------------
// Mutants (in-memory copies only).
// ---------------------------------------------------------------------------

/** The workflow without its `trigger` input (the block of 8-space-indented lines under it). */
function withoutTriggerInput(text: string): string {
  return text.replace(/^      trigger:\n(?: {8}.*\n)+/m, "");
}

// ---------------------------------------------------------------------------
// The pins.
// ---------------------------------------------------------------------------

describe("[280-05] the dispatch function's body is bound to the workflow it dispatches", () => {
  const sqlText = readFileSync(dispatchMigrationPath(), "utf8");
  const body = parseDispatchBody(sqlText);

  it("every inputs key the function sends is a declared workflow_dispatch input (GitHub answers 422 otherwise)", () => {
    const declared = declaredInputKeys(WORKFLOW_TEXT);
    expect(declared.length, "the declared-input slice must not be vacuous").toBeGreaterThanOrEqual(3);
    const undeclared = Object.keys(body.inputs).filter((k) => !declared.includes(k));
    expect(
      undeclared,
      `the function posts input key(s) the workflow does not declare; GitHub rejects the whole dispatch with 422 ` +
        `(declared: ${JSON.stringify(declared)})`,
    ).toEqual([]);
  });

  it("the dispatch ref is main, and `mode` is one of the workflow's own options", () => {
    expect(body.ref).toBe("main");
    const options = modeOptions(WORKFLOW_TEXT);
    expect(options, "the mode options must be findable").toContain("probe");
    expect(options, "the function's mode must be an option the workflow offers").toContain(body.inputs.mode);
    expect(body.inputs.mode, "an unattended dispatch must run the real probe, not capture-manifest").toBe("probe");
  });

  it("the URL's workflow file exists under .github/workflows/", () => {
    const file = dispatchWorkflowFile(sqlText);
    expect(existsSync(join(WORKFLOWS_DIR, file)), `${file} is not under .github/workflows/`).toBe(true);
    expect(file, "this binding reads prod-prober.yml, so the URL must target it").toBe("prod-prober.yml");
  });

  it("the posture line compares TRIGGER to exactly the body's trigger value, so an unattended dispatch exits 0", () => {
    expect(typeof body.inputs.trigger, "the function must send a trigger value").toBe("string");
    expect(body.inputs.trigger.length, "an empty trigger is a human dispatch, which keeps `exit $status`").toBeGreaterThan(0);
    const literal = postureLiteral(WORKFLOW_TEXT);
    expect(
      literal,
      "no probe-step line has the shape `if [ GITHUB_EVENT_NAME = schedule ] || [ TRIGGER = <literal> ]; then`",
    ).not.toBeNull();
    expect(literal).toBe(body.inputs.trigger);
  });

  it("inputs.trigger reaches the shell only as the whole env value `TRIGGER: ${{ inputs.trigger }}` (T-280-16)", () => {
    const readers = triggerInputReaders(WORKFLOW_TEXT);
    expect(readers.offenders, "inputs.trigger is interpolated somewhere other than a whole env: value").toEqual([]);
    expect(readers.compliant, "exactly one env: entry carries it").toBe(1);
    expect(probeStepEnv(WORKFLOW_TEXT), "the env entry must sit in the probe step's env block").toMatch(
      /^\s+TRIGGER: \$\{\{ inputs\.trigger \}\}$/m,
    );
  });

  it("CALIBRATION: a workflow without the `trigger` input fails the declared-input check", () => {
    const mutant = withoutTriggerInput(WORKFLOW_TEXT);
    expect(mutant, "the mutation must change the text").not.toBe(WORKFLOW_TEXT);
    expect(declaredInputKeys(mutant)).not.toContain("trigger");
    expect(Object.keys(body.inputs).filter((k) => !declaredInputKeys(mutant).includes(k))).toEqual(["trigger"]);
    // Control: the unmutated workflow declares it, so it is the mutant that flips, not the predicate.
    expect(declaredInputKeys(WORKFLOW_TEXT)).toContain("trigger");
  });

  it("CALIBRATION: a posture that compares another literal fails the posture check", () => {
    const mutant = WORKFLOW_TEXT.replace('"${TRIGGER:-}" = "pg_cron"', '"${TRIGGER:-}" = "cron"');
    expect(mutant, "the mutation must change the text").not.toBe(WORKFLOW_TEXT);
    expect(postureLiteral(mutant)).toBe("cron");
    expect(postureLiteral(mutant)).not.toBe(body.inputs.trigger);
  });

  it("CALIBRATION: a posture without the TRIGGER clause has no unattended-trigger literal at all", () => {
    const mutant = WORKFLOW_TEXT.replace(' || [ "${TRIGGER:-}" = "pg_cron" ]', "");
    expect(mutant, "the mutation must change the text").not.toBe(WORKFLOW_TEXT);
    expect(postureLiteral(mutant)).toBeNull();
  });

  it("CALIBRATION: inlining ${{ inputs.trigger }} into a run: body fails the env-only check", () => {
    const mutant = WORKFLOW_TEXT.replace(
      'echo "status=$status" >> "$GITHUB_OUTPUT"',
      'echo "status=$status trigger=${{ inputs.trigger }}" >> "$GITHUB_OUTPUT"',
    );
    expect(mutant, "the mutation must change the text").not.toBe(WORKFLOW_TEXT);
    expect(triggerInputReaders(mutant).offenders).toHaveLength(1);
    // Control: the real file has no offender.
    expect(triggerInputReaders(WORKFLOW_TEXT).offenders).toEqual([]);
  });

  it("CALIBRATION: inlining it into the posture line (in place of the env variable) fails two checks at once", () => {
    const mutant = WORKFLOW_TEXT.replace('"${TRIGGER:-}" = "pg_cron"', '"${{ inputs.trigger }}" = "pg_cron"');
    expect(mutant, "the mutation must change the text").not.toBe(WORKFLOW_TEXT);
    expect(postureLiteral(mutant)).toBeNull();
    expect(triggerInputReaders(mutant).offenders).toHaveLength(1);
  });
});

// ===========================================================================
// THE RUNBOOK SIDE (task 2): the founder-run `cron.schedule` statement is bound to the
// committed cron manifest.
//
// The live `cron.schedule(...)` is NOT in a migration (CONTEXT "OPSA-01 shape": a runbook-driven
// live op, so a founder sees the exact moment a live `cron.job` row is written). That leaves the
// minute as prose in a markdown file, and prose drifts. Three properties must survive a later edit:
//   - the minute stays OUTSIDE `match_engine_cron`'s minute plus `CRON_OBS_SQL`'s 90-second
//     window, or the dispatch's own `net._http_response` row gets attributed to the match
//     engine and the cron-obs arm reads another job's answer as its own;
//   - it stays strictly BEFORE `prod_prober_cadence_check`'s minute, so a contact lands before
//     the watchdog reads for one;
//   - and once the live job is captured, the manifest row equals what the runbook said.
// ===========================================================================

const RUNBOOK_PATH = join(REPO_ROOT, "docs", "runbooks", "prod-prober-dispatch-go-live.md");
const MANIFEST_PATH = join(REPO_ROOT, "scripts", "prod-prober", "cron-manifest.json");
const MATCH_JOB = "match_engine_cron";
const CADENCE_JOB = "prod_prober_cadence_check";
const DISPATCH_JOB = "prod_prober_dispatch";
/** `CRON_OBS_SQL` attributes a response to a run when it lands within 90 s of the run's start. */
const CRON_OBS_WINDOW_SECONDS = 90;

interface ManifestJob {
  jobname: string;
  schedule: string;
  command: string;
  active: boolean;
}
interface Manifest {
  jobs: ManifestJob[];
}

/** The runbook text; a missing file THROWS by name (a missing statement is never an empty subject). */
function readRunbook(): string {
  if (!existsSync(RUNBOOK_PATH)) {
    throw new Error(`RUNBOOK MISSING: docs/runbooks/prod-prober-dispatch-go-live.md does not exist, so its cron.schedule statement cannot be anchored`);
  }
  return readFileSync(RUNBOOK_PATH, "utf8");
}

/** Every `cron.schedule('prod_prober_dispatch', '<expr>', $$<command>$$);` statement in `text`. */
function dispatchScheduleStatements(text: string): { expr: string; command: string }[] {
  const re = /cron\.schedule\('prod_prober_dispatch',\s*'([^']*)',\s*\$\$([\s\S]*?)\$\$\s*\)\s*;/g;
  return [...text.matchAll(re)].map((m) => ({ expr: m[1], command: m[2].trim() }));
}

/** The one statement, or a throw naming how many were found. */
function theDispatchStatement(text: string): { expr: string; command: string } {
  const all = dispatchScheduleStatements(text);
  if (all.length !== 1) {
    throw new Error(
      `ANCHOR MISSING: expected exactly ONE \`cron.schedule('${DISPATCH_JOB}', '<expr>', $$<command>$$);\` ` +
        `statement in the runbook, found ${all.length}`,
    );
  }
  return all[0];
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
}

/** The minute of a job scheduled `M * * * *`; an absent or non-hourly job THROWS by name. */
function hourlyMinute(manifest: Manifest, jobname: string): number {
  const job = manifest.jobs.find((j) => j.jobname === jobname);
  if (!job) throw new Error(`MANIFEST JOB MISSING: ${jobname} is not a job in scripts/prod-prober/cron-manifest.json`);
  const m = job.schedule.match(/^(\d{1,2}) \* \* \* \*$/);
  if (!m) throw new Error(`MANIFEST JOB NOT HOURLY: ${jobname} is scheduled ${JSON.stringify(job.schedule)}, not \`M * * * *\``);
  return Number(m[1]);
}

/** Why `expr` is an unacceptable dispatch schedule against the two named jobs' minutes. */
function dispatchMinuteProblems(expr: string, matchMinute: number, cadenceMinute: number): string[] {
  const m = expr.match(/^(\d{1,2}) \* \* \* \*$/);
  if (!m || Number(m[1]) > 59) return [`not an hourly \`M * * * *\` expression: ${JSON.stringify(expr)}`];
  const minute = Number(m[1]);
  const problems: string[] = [];
  // The window opens at the match engine's tick (second 0 of its minute) and closes 90 s later,
  // so it covers the whole of the following minute as well: offsets 0 and 1.
  const offset = (minute - matchMinute + 60) % 60;
  const windowMinutes = Math.ceil(CRON_OBS_WINDOW_SECONDS / 60);
  if (offset < windowMinutes) {
    problems.push(`minute ${minute} is inside ${MATCH_JOB}'s ${CRON_OBS_WINDOW_SECONDS} s cron-obs window (minute ${matchMinute} plus ${CRON_OBS_WINDOW_SECONDS} s)`);
  }
  if (minute >= cadenceMinute) {
    problems.push(`minute ${minute} is not strictly before ${CADENCE_JOB}'s minute ${cadenceMinute}`);
  }
  return problems;
}

/** When the manifest carries the dispatch job, why it disagrees with the runbook's statement ([] if absent or equal). */
function manifestDispatchRowProblems(manifest: Manifest, stmt: { expr: string; command: string }): string[] {
  const row = manifest.jobs.find((j) => j.jobname === DISPATCH_JOB);
  if (!row) return [];
  const problems: string[] = [];
  if (row.schedule !== stmt.expr) problems.push(`manifest schedule ${JSON.stringify(row.schedule)} != runbook ${JSON.stringify(stmt.expr)}`);
  if (row.command !== stmt.command) problems.push(`manifest command ${JSON.stringify(row.command)} != runbook ${JSON.stringify(stmt.command)}`);
  if (row.active !== true) problems.push("manifest row is not active");
  return problems;
}

describe("[280-05] the go-live runbook's schedule is bound to the committed cron manifest", () => {
  const manifest = readManifest();
  const matchMinute = hourlyMinute(manifest, MATCH_JOB);
  const cadenceMinute = hourlyMinute(manifest, CADENCE_JOB);

  it("the runbook carries exactly one cron.schedule statement, `M * * * *`, calling the dispatch function", () => {
    const stmt = theDispatchStatement(readRunbook());
    expect(stmt.expr).toMatch(/^\d{1,2} \* \* \* \*$/);
    expect(stmt.command, "the scheduled command is the function and nothing else").toBe("SELECT public.prod_prober_dispatch();");
  });

  it("its minute is outside match_engine_cron's window and strictly before the cadence check's minute", () => {
    const stmt = theDispatchStatement(readRunbook());
    expect(dispatchMinuteProblems(stmt.expr, matchMinute, cadenceMinute)).toEqual([]);
  });

  it("when the manifest carries a prod_prober_dispatch job, it equals the runbook's statement and is active", () => {
    expect(manifestDispatchRowProblems(manifest, theDispatchStatement(readRunbook()))).toEqual([]);
  });

  it("a manifest missing either named job fails by name rather than reading an empty minute", () => {
    const withoutMatch: Manifest = { jobs: manifest.jobs.filter((j) => j.jobname !== MATCH_JOB) };
    expect(() => hourlyMinute(withoutMatch, MATCH_JOB)).toThrow(/MANIFEST JOB MISSING: match_engine_cron/);
    const withoutCadence: Manifest = { jobs: manifest.jobs.filter((j) => j.jobname !== CADENCE_JOB) };
    expect(() => hourlyMinute(withoutCadence, CADENCE_JOB)).toThrow(/MANIFEST JOB MISSING: prod_prober_cadence_check/);
  });

  it("CALIBRATION: the match-engine minute, the minute after it, and the cadence check's own minute each fail", () => {
    const at = (minute: number) => dispatchMinuteProblems(`${minute} * * * *`, matchMinute, cadenceMinute);
    expect(at(matchMinute), "the match engine's own minute").not.toEqual([]);
    expect(at((matchMinute + 1) % 60), "inside the 90 s window").not.toEqual([]);
    expect(at(cadenceMinute), "the cadence check's own minute").not.toEqual([]);
    expect(at(cadenceMinute + 1), "after the cadence check").not.toEqual([]);
    // The literal expressions the plan names, against a match engine at minute 0.
    expect(dispatchMinuteProblems("0 * * * *", 0, cadenceMinute)).not.toEqual([]);
    expect(dispatchMinuteProblems("1 * * * *", 0, cadenceMinute)).not.toEqual([]);
    // Controls: a clear minute passes, so it is the minute that flips and not the predicate.
    expect(dispatchMinuteProblems("5 * * * *", 0, 20)).toEqual([]);
    expect(dispatchMinuteProblems("*/5 * * * *", matchMinute, cadenceMinute)).not.toEqual([]);
  });

  it("CALIBRATION: a manifest copy whose prod_prober_dispatch row disagrees with the runbook fails", () => {
    const stmt = theDispatchStatement(readRunbook());
    const row = (over: Partial<ManifestJob>): Manifest => ({
      // Drop the committed dispatch row first: `find` returns the first match, so an appended copy
      // would be shadowed by the committed row once the manifest carries the live job.
      jobs: [...manifest.jobs.filter((j) => j.jobname !== DISPATCH_JOB), { jobname: DISPATCH_JOB, schedule: stmt.expr, command: stmt.command, active: true, ...over }],
    });
    expect(manifestDispatchRowProblems(row({}), stmt), "control: an agreeing row is clean").toEqual([]);
    expect(manifestDispatchRowProblems(row({ schedule: "6 * * * *" }), stmt)).not.toEqual([]);
    expect(manifestDispatchRowProblems(row({ command: "SELECT 1;" }), stmt)).not.toEqual([]);
    expect(manifestDispatchRowProblems(row({ active: false }), stmt)).not.toEqual([]);
  });

  it("CALIBRATION: two statements, or a statement for another job, is not 'the one statement'", () => {
    const one = "SELECT cron.schedule('prod_prober_dispatch', '5 * * * *', $$SELECT public.prod_prober_dispatch();$$);";
    expect(dispatchScheduleStatements(one)).toHaveLength(1);
    expect(() => theDispatchStatement(`${one}\n${one}`)).toThrow(/found 2/);
    expect(() => theDispatchStatement("SELECT cron.schedule('other', '5 * * * *', $$SELECT 1;$$);")).toThrow(/found 0/);
  });
});
