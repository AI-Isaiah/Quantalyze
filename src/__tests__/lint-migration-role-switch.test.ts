/**
 * The role-switch refusal - CONTRACT test (Phase 278, DEBT-11).
 *
 * WHY THIS FILE EXISTS. `scripts/lint-migration-role-switch.mjs` refuses a
 * migration that switches role and then runs anything but privilege GRANT or
 * REVOKE statements, and any role granted to the current user. Its own
 * `--self-test` proves the refusals can fire on their red fixtures. What that
 * self-test structurally CANNOT prove is anything about the things around it,
 * and those are where this class of gate rots:
 *
 *   * the WIRING - a refusal nobody runs is a refusal that does not exist, and a
 *     step that asserts only an exit code is satisfied by a module that emitted
 *     nothing (this repo has a measured record of exactly that);
 *   * the MODE IDENTITY - the bare commands in the workflow must be the commands a
 *     developer runs, exactly once each, so the pin cannot drift;
 *   * the PLACEMENT - the three steps sit BEFORE the baseline content-drift steps.
 *     A failed step skips every later step in the job, and the drift step reds on
 *     every PR whose migration adds or changes a function until the baseline is
 *     re-dumped. A refusal placed after it is skipped on exactly the PRs that touch
 *     functions. The placement is also read for its effect on the stale-baseline
 *     tolerance proof, which reads only the step that exited;
 *   * the FLOOR in its stale-LOW direction - the runner gates on
 *     `REFUSALS.length < REFUSALS_FLOOR`, so a floor set BELOW the table is
 *     invisible to it BY CONSTRUCTION. That is the two-floors-two-layers shape
 *     CLAUDE.md records for the mutation runner, and this file is layer 2;
 *   * the OUTPUT POLICY - a refusal prints a file, a line, a rule id and a
 *     verdict, never the statement it matched. The Actions log is world-readable;
 *   * the AIM - the classifier answers the CONTEXT remedy correctly and does not
 *     obey a comment marker, because the rule has no opt-out.
 *
 * -- WHAT CAN AND CANNOT FAIL TODAY ----------------------------------------
 *   LIVE - every assertion here can fail against the repo as it stands. The AIM
 *     block drives the classifier over synthetic sources whose answers are known
 *     and are NOT the empty set, each beside a calibration that flips the verdict;
 *     the wiring assertions are each calibrated by mutating a COPY of the workflow
 *     text; the floor is calibrated in-memory.
 *   DORMANT - none. The census assertions require a non-zero corpus AND non-zero
 *     GRANT, dynamic EXECUTE and set_config counts, which is the measured state at
 *     authoring time.
 *   INERT - none.
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CENSUS_RE,
  REFUSALS,
  REFUSALS_FLOOR,
  SELF_TEST_LEGS,
  SELF_TEST_OK_RE,
  classifySource,
} from "../../scripts/lint-migration-role-switch.mjs";
import { parseBaselineDriftLog, syntheticDriftLog } from "../../scripts/classify-changed-paths.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = "scripts/lint-migration-role-switch.mjs";
const CI_WF = join(REPO_ROOT, ".github", "workflows", "ci.yml");
const FIXTURES = join(REPO_ROOT, "scripts", "lint-migration-role-switch-fixtures");

const SELF_TEST_CMD = `node ${SCRIPT} --self-test`;
const SCAN_CMD = `node ${SCRIPT}`;
const DRIFT_SELF_TEST_CMD = "node scripts/baseline-content-drift-check.mjs --self-test";

interface Refusal {
  rule: string;
  line: number;
  via: string;
  reason: string;
}

/** Classify, failing loud rather than returning an empty set on a lex error. */
function measure(src: string, label: string): { refusals: Refusal[] } {
  const r = classifySource(src) as { refusals: Refusal[] } | { error: string; line: number };
  if ("error" in r) throw new Error(`${label} could not be lexed: ${r.error} (line ${r.line})`);
  return r;
}

/**
 * Assert a mutation of the source text FALSIFIES the predicate. Without this an
 * assertion over a file can pass because the file is shaped in a way the scanner
 * cannot see, rather than because the file is correct.
 */
function calibrate(
  label: string,
  text: string,
  mutate: (s: string) => string,
  holds: (s: string) => boolean,
) {
  const mutated = mutate(text);
  expect(mutated, `${label}: the calibration did not change the text - re-anchor it`).not.toBe(text);
  expect(
    holds(mutated),
    `${label}: the assertion still holds after the calibration, so it cannot fail`,
  ).toBe(false);
}

/** The index of a LIVE (uncommented) `run:` line carrying exactly `cmd`, or -1. */
function liveRunIndex(text: string, cmd: string): number {
  return text
    .split("\n")
    .findIndex((l) => /^[ \t]*run:[ \t]/.test(l) && l.trim() === `run: ${cmd}`);
}

// ---------------------------------------------------------------------------
// AIM, DECLARED FIRST. Synthetic sources whose answers are known and NOT the
// empty set. Every live-file assertion below stands on this classifier; if it
// quietly stopped classifying, the corpus would keep agreeing with itself and
// this block is what reddens instead.
// ---------------------------------------------------------------------------

const AIM_SWITCH_CALL = [
  "SET LOCAL ROLE aim_target_role;",
  "SELECT aim_called_fn(1);",
  "RESET ROLE;",
].join("\n");

const AIM_REMEDY = [
  "SET ROLE aim_grantor;",
  "REVOKE SELECT ON public.aim_t FROM anon;",
  "RESET ROLE;",
].join("\n");

const AIM_ASSIGNMENT = "UPDATE public.profiles SET role = 'both' WHERE id = 1;";

describe("AIM - the classifier actually classifies", () => {
  it("refuses a role switch followed by a call, once, and prints a verdict not a specimen", () => {
    const m = measure(AIM_SWITCH_CALL, "AIM_SWITCH_CALL");
    expect(m.refusals, "the canonical crash shape was not refused exactly once").toHaveLength(1);
    expect(m.refusals[0].rule).toBe("R1-set-role");
    expect(m.refusals[0].via).toBe("statement-between");
    expect(m.refusals[0].reason, "the reason names the switch target").not.toContain("aim_target_role");
    expect(m.refusals[0].reason, "the reason names the called function").not.toContain("aim_called_fn");
  });

  it("accepts the CONTEXT remedy, and CALIBRATION: a call in place of the REVOKE is refused", () => {
    expect(
      measure(AIM_REMEDY, "AIM_REMEDY").refusals,
      "the documented remedy (switch, privilege REVOKE, reset) was refused",
    ).toEqual([]);
    const mutated = AIM_REMEDY.replace(
      "REVOKE SELECT ON public.aim_t FROM anon;",
      "SELECT aim_called_fn(1);",
    );
    expect(mutated, "the calibration did not change the text").not.toBe(AIM_REMEDY);
    const m = measure(mutated, "AIM_REMEDY-mutated");
    expect(m.refusals.length, "the scope rule no longer discriminates a call from a privilege statement").toBe(1);
    expect(m.refusals[0].rule).toBe("R1-set-role");
  });

  it("a comment marker does not exempt a switch: there is no opt-out", () => {
    const withTrailer = AIM_SWITCH_CALL.replace(
      "SET LOCAL ROLE aim_target_role;",
      "SET LOCAL ROLE aim_target_role; -- lint-disable",
    );
    const withBlock = `/* allow */ ${AIM_SWITCH_CALL}`;
    for (const [label, src] of [
      ["trailing line comment", withTrailer],
      ["leading block comment", withBlock],
    ] as const) {
      expect(src, `${label}: the calibration did not change the text`).not.toBe(AIM_SWITCH_CALL);
      const m = measure(src, label);
      expect(m.refusals, `${label}: a comment changed the verdict`).toHaveLength(1);
      expect(m.refusals[0].rule).toBe("R1-set-role");
    }
  });

  it("a column assignment `SET role = ...` is not a switch, and CALIBRATION: the bare clause is", () => {
    expect(
      measure(AIM_ASSIGNMENT, "AIM_ASSIGNMENT").refusals,
      "UPDATE ... SET role = ... was read as a role switch",
    ).toEqual([]);
    const bare = AIM_ASSIGNMENT.replace("UPDATE public.profiles ", "");
    expect(bare, "the calibration did not change the text").not.toBe(AIM_ASSIGNMENT);
    expect(
      measure(bare, "AIM_ASSIGNMENT-bare").refusals.length,
      "without the UPDATE the same clause is a switch and must be refused",
    ).toBeGreaterThan(0);
  });

  it("refuses a role granted to CURRENT_USER, never a privilege grant to it", () => {
    const role = "GRANT aim_target_role TO CURRENT_USER;";
    const privilege = "GRANT SELECT ON public.aim_t TO CURRENT_USER;";
    const refused = measure(role, "role grant").refusals;
    expect(refused, "a role granted to CURRENT_USER was not refused").toHaveLength(1);
    expect(refused[0].rule).toBe("R4-grant-role-to-current-user");
    expect(
      measure(privilege, "privilege grant").refusals,
      "a privilege grant (it has an ON clause) was read as a role grant",
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The output policy: a verdict, never a specimen.
// ---------------------------------------------------------------------------

/** The red fixtures, read from disk. */
const RED_FIXTURES = (SELF_TEST_LEGS as Array<{ fixture: string; colour: string }>)
  .filter((l) => l.colour === "red")
  .map((l) => l.fixture);

/** The substantive source lines of a fixture: not blank, not a comment, long enough to be a specimen. */
function specimenLines(src: string): string[] {
  return src
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 12 && !l.startsWith("--"));
}

describe("no refusal prints specimen text", () => {
  /** True when no reason contains a specimen line or a fixture identifier. */
  const leaks = (reasons: string[], specimens: string[]) =>
    reasons.some(
      (r) => specimens.some((s) => r.includes(s)) || /fixture_[a-z_]+/.test(r),
    );

  it("no reason over any red fixture carries a source line or a fixture identifier", () => {
    expect(RED_FIXTURES.length, "no red fixture was found").toBeGreaterThan(3);
    let total = 0;
    for (const f of RED_FIXTURES) {
      const src = readFileSync(join(FIXTURES, f), "utf8");
      const m = measure(src, f);
      const specimens = specimenLines(src);
      expect(specimens.length, `${f}: no specimen line was derived`).toBeGreaterThan(0);
      total += m.refusals.length;
      expect(
        leaks(
          m.refusals.map((r) => r.reason),
          specimens,
        ),
        `${f}: a refusal reason carries statement text or a fixture identifier`,
      ).toBe(false);
    }
    expect(total, "the red fixtures produced no refusal, so nothing was checked").toBeGreaterThan(10);
  });

  it("CALIBRATION - the leak predicate fires when a source line is appended to a reason", () => {
    const src = readFileSync(join(FIXTURES, "r1-set-role.red.sql"), "utf8");
    const specimens = specimenLines(src);
    const m = measure(src, "r1-set-role.red.sql");
    const reasons = m.refusals.map((r) => `${r.reason} ${specimens[0]}`);
    expect(leaks(reasons, specimens), "the predicate cannot see a leaked specimen line").toBe(true);
    expect(
      leaks(
        m.refusals.map((r) => `${r.reason} fixture_role`),
        specimens,
      ),
      "the predicate cannot see a leaked identifier",
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The floor, in the direction the runner cannot see.
// ---------------------------------------------------------------------------

describe("the refusal floor is a ratchet in BOTH directions", () => {
  it("every declared refusal carries a red AND a green fixture on disk", () => {
    const legs = SELF_TEST_LEGS as Array<{ fixture: string; colour: string; rule: string | null }>;
    for (const leg of legs) {
      expect(existsSync(join(FIXTURES, leg.fixture)), `${leg.fixture} is missing`).toBe(true);
    }
    const covered = (ids: string[], list: typeof legs) =>
      ids.every(
        (id) =>
          list.some((l) => l.colour === "red" && l.rule === id) &&
          list.some((l) => l.colour === "green" && l.rule === id),
      );
    const ids = (REFUSALS as Array<{ id: string }>).map((r) => r.id);
    expect(covered(ids, legs), "a refusal lacks its red or its green leg").toBe(true);
    expect(
      covered(
        ids,
        legs.filter((l) => l.colour !== "green"),
      ),
      "CALIBRATION: with every green leg removed the predicate still held, so it cannot fail",
    ).toBe(false);
  });

  it("REFUSALS_FLOOR is not STALE-LOW", () => {
    expect(
      REFUSALS.length,
      `RATCHET STALE: the table declares ${REFUSALS.length} refusal(s) but REFUSALS_FLOOR is still ${REFUSALS_FLOOR}. Raise the floor in the same commit that grew the table, or the runner's own gate stops measuring the growth.`,
    ).toBe(REFUSALS_FLOOR);
    expect(REFUSALS_FLOOR).toBeGreaterThan(0);
    // CALIBRATION: a grown table is the thing the assertion above exists to see.
    expect(REFUSALS.length + 1 === REFUSALS_FLOOR, "the stale-low assertion cannot see a grown table").toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// The wiring. A refusal nobody runs is a refusal that does not exist.
// ---------------------------------------------------------------------------

describe("the gate is wired into ci.yml, self-test FIRST, ahead of the drift steps, with its census asserted", () => {
  const text = readFileSync(CI_WF, "utf8");

  it("runs the self-test and then the corpus scan, each bare line exactly once", () => {
    const selfAt = liveRunIndex(text, SELF_TEST_CMD);
    const scanAt = liveRunIndex(text, SCAN_CMD);
    expect(
      selfAt,
      `\`${SELF_TEST_CMD}\` is not a LIVE run line - a commented-out command is not a command`,
    ).toBeGreaterThan(-1);
    expect(scanAt, `\`${SCAN_CMD}\` is not a LIVE run line`).toBeGreaterThan(-1);
    expect(
      selfAt,
      "the self-test must run BEFORE the corpus scan: a scan reporting 0 refusals is not evidence unless its refusals can still fire",
    ).toBeLessThan(scanAt);

    const count = (cmd: string) => text.split("\n").filter((l) => l.trim() === `run: ${cmd}`).length;
    expect(count(SELF_TEST_CMD), "the mode-identity pin must be unambiguous").toBe(1);
    expect(count(SCAN_CMD)).toBe(1);

    calibrate(
      "the scan is EXECUTED, not mentioned",
      text,
      (s) => s.replace(`        run: ${SCAN_CMD}\n`, `        # run: ${SCAN_CMD}\n`),
      (s) => liveRunIndex(s, SCAN_CMD) > -1,
    );
    calibrate(
      "self-test before scan",
      text,
      (s) =>
        s
          .replace(`run: ${SELF_TEST_CMD}`, "run: __SWAP__")
          .replace(`run: ${SCAN_CMD}`, `run: ${SELF_TEST_CMD}`)
          .replace("run: __SWAP__", `run: ${SCAN_CMD}`),
      (s) => liveRunIndex(s, SELF_TEST_CMD) < liveRunIndex(s, SCAN_CMD),
    );
  });

  it("asserts the census line on STDOUT, not the exit code alone", () => {
    expect(text, "the scan's stdout is never captured").toMatch(
      /node scripts\/lint-migration-role-switch\.mjs > "\$ROLESWITCH_SCAN_LOG"/,
    );
    expect(text, "the census line is not asserted").toContain(
      "^lint-migration-role-switch: corpus [0-9]+ migration",
    );
    expect(text, "MEASURE_FAIL is the verdict for a silent exit 0").toMatch(
      /MEASURE_FAIL: the scan exited 0 but printed NO/,
    );
    calibrate(
      "the stdout capture is read, not assumed",
      text,
      (s) => s.replace('> "$ROLESWITCH_SCAN_LOG"', "> /dev/null"),
      (s) => /node scripts\/lint-migration-role-switch\.mjs > "\$ROLESWITCH_SCAN_LOG"/.test(s),
    );
  });

  it("PLACEMENT - all three steps sit before the baseline content-drift steps", () => {
    const lines = text.split("\n");
    const stepAt = (name: string) => lines.findIndex((l) => l.includes(`- name: ${name}`));
    const assertAt = stepAt("Assert the role-switch scan PRINTED its corpus census");
    const driftSelfAt = liveRunIndex(text, DRIFT_SELF_TEST_CMD);
    const driftNameAt = stepAt("Baseline content-drift gate self-test");
    expect(assertAt, "the census assert step is not in ci.yml").toBeGreaterThan(-1);
    expect(driftSelfAt, "the drift self-test is not a LIVE run line").toBeGreaterThan(-1);
    expect(driftNameAt, "the drift self-test step is not in ci.yml").toBeGreaterThan(-1);

    const placed = (s: string) => {
      const l = s.split("\n");
      const scan = liveRunIndex(s, SCAN_CMD);
      const drift = liveRunIndex(s, DRIFT_SELF_TEST_CMD);
      const assertStep = l.findIndex((x) => x.includes("- name: Assert the role-switch scan PRINTED"));
      return scan > -1 && drift > -1 && scan < drift && assertStep > -1 && assertStep < drift;
    };
    expect(
      placed(text),
      "the role-switch steps sit AFTER the drift step: a red drift step skips every later step, so the refusal would not run on the PRs that touch functions",
    ).toBe(true);

    calibrate(
      "the three steps moved after the data-dependence steps",
      text,
      (s) => {
        const l = s.split("\n");
        const from = l.findIndex((x) => x.includes("# Phase 278 (DEBT-11)"));
        const to = l.findIndex((x, i) => i > from && x.includes("# Rationale: docs/ci-yml-notes.md#sql-gate-lint-2"));
        const jobEnd = l.findIndex((x) => x === "  sql-mutation:");
        expect(from, "the comment anchor moved - re-anchor this calibration").toBeGreaterThan(-1);
        expect(to, "the rationale anchor moved - re-anchor this calibration").toBeGreaterThan(from);
        expect(jobEnd, "the job-end anchor moved - re-anchor this calibration").toBeGreaterThan(to);
        const block = l.slice(from, to);
        const rest = [...l.slice(0, from), ...l.slice(to)];
        const at = rest.findIndex((x) => x === "  sql-mutation:");
        return [...rest.slice(0, at), ...block, ...rest.slice(at)].join("\n");
      },
      placed,
    );
  });

  it("PLACEMENT KEEPS THE TOLERANCE - a green scan group before the drift step leaves the proof ok", () => {
    // The step's stdout and stderr on a green run carry no workflow command: a
    // line beginning `::` renders as an error line, and the tolerance proof
    // refuses any error line it does not recognise.
    const real = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(real.status, `the corpus scan failed:\n${real.stderr}`).toBe(0);
    const scanLines = `${real.stdout ?? ""}${real.stderr ?? ""}`.split("\n").filter((l) => l !== "");
    expect(scanLines.length, "the scan printed nothing").toBeGreaterThan(0);
    expect(
      scanLines.filter((l) => l.startsWith("::")),
      "a workflow command on a green run renders as an error line before the drift step",
    ).toEqual([]);

    const baseline = syntheticDriftLog() as string;
    expect(parseBaselineDriftLog(baseline), "the synthetic template must parse before it is spliced").toMatchObject({
      ok: true,
    });
    const header = "##[group]Run node scripts/baseline-content-drift-check.mjs --self-test";
    const stamp = "2026-10-03T12:00:00.0000000Z ";
    const group = [
      `${stamp}##[group]Run node ${SCRIPT}`,
      ...scanLines.map((l) => `${stamp}${l}`),
      `${stamp}##[endgroup]`,
    ].join("\n");
    const splice = (log: string, extra: string[] = []) => {
      const at = log.split("\n").findIndex((l) => l.includes(header));
      expect(at, "the drift self-test header is gone from the synthetic log - re-anchor").toBeGreaterThan(-1);
      const rows = log.split("\n");
      rows.splice(at, 0, group, ...extra.map((l) => `${stamp}${l}`));
      return rows.join("\n");
    };
    const spliced = splice(baseline);
    expect(spliced).not.toBe(baseline);
    expect(
      parseBaselineDriftLog(spliced),
      "a passing role-switch group before the drift step changed the tolerance proof's reading",
    ).toMatchObject({ ok: true });
    const withError = splice(baseline, ["##[error]a stray error line"]);
    expect(
      (parseBaselineDriftLog(withError) as { ok: boolean }).ok,
      "CALIBRATION: an error line spliced in the same place did not turn the proof red, so it proves nothing",
    ).toBe(false);
  });

  it("carries no softening token inside the new steps", () => {
    const lines = text.split("\n");
    const first = lines.findIndex((l) => l.includes("Role-switch gate self-test"));
    const last = lines.findIndex((l) => l.includes("Baseline content-drift gate self-test"));
    expect(first, "the role-switch steps are not in ci.yml at all").toBeGreaterThan(-1);
    expect(last, "the region's end bound is not in ci.yml").toBeGreaterThan(first);
    const region = lines.slice(first, last);
    expect(region.length, "the region scan found no lines").toBeGreaterThan(20);
    const soft = (l: string) =>
      /\|\|\s*true\b/.test(l) ||
      /\|\|\s*exit\s+0\b/.test(l) ||
      /^\s*exit 0\s*$/.test(l) ||
      /^\s*(- )?(if|continue-on-error):/.test(l);
    const offenders = region.filter(soft);
    expect(
      offenders,
      `a softening token inside the role-switch steps makes the gate advisory: ${offenders.join(" | ")}`,
    ).toEqual([]);
    for (const token of ["|| true", "|| exit 0", "exit 0"]) {
      calibrate(
        `a \`${token}\` appended to the scan line`,
        text,
        (s) => s.replace(`> "$ROLESWITCH_SCAN_LOG" 2>&1 || status=$?`, `> "$ROLESWITCH_SCAN_LOG" 2>&1 || status=$?\n          ${token.startsWith("exit") ? token : `echo x ${token}`}`),
        (s) => {
          const l = s.split("\n");
          const a = l.findIndex((x) => x.includes("Role-switch gate self-test"));
          const b = l.findIndex((x) => x.includes("Baseline content-drift gate self-test"));
          return l.slice(a, b).filter(soft).length === 0;
        },
      );
    }
    // The two step-level keys that make a step advisory without touching its
    // `run:` script. Precedent: workflow-size-gate.test.ts's `skippable`.
    for (const key of ["continue-on-error: true", "if: false"]) {
      calibrate(
        `a step-level \`${key}\` on the scan step`,
        text,
        (s) => s.replace(`        run: ${SCAN_CMD}\n`, `        run: ${SCAN_CMD}\n        ${key}\n`),
        (s) => {
          const l = s.split("\n");
          const a = l.findIndex((x) => x.includes("Role-switch gate self-test"));
          const b = l.findIndex((x) => x.includes("Baseline content-drift gate self-test"));
          return l.slice(a, b).filter(soft).length === 0;
        },
      );
    }
  });
});

// ---------------------------------------------------------------------------
// End to end. The commands the workflow runs, run here too.
// ---------------------------------------------------------------------------

describe("the commands the workflow pastes verbatim", () => {
  it("--self-test exits 0 and PRINTS a derived refusal count", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "--self-test"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(r.status, `self-test failed:\n${r.stderr}`).toBe(0);
    const line = (r.stdout ?? "").split("\n").find((l) => SELF_TEST_OK_RE.test(l));
    expect(line, `no self-test OK line in:\n${r.stdout}`).toBeDefined();
    expect(line).toContain(`(${REFUSALS.length} refusals`);
  });

  it("the corpus scan exits 0 and PRINTS a census over a non-empty corpus", () => {
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(r.status, `the corpus scan failed:\n${r.stderr}`).toBe(0);
    const line = (r.stdout ?? "").split("\n").find((l) => CENSUS_RE.test(l));
    expect(line, `no census line in:\n${r.stdout}`).toBeDefined();
    const nums =
      /corpus (\d+) migration\(s\), (\d+) GRANT statement\(s\), (\d+) dynamic EXECUTE\(s\), (\d+) set_config call\(s\) inspected; (\d+) refusal\(s\)\./.exec(
        line as string,
      );
    expect(nums).not.toBeNull();
    expect(Number(nums?.[1]), "0 migrations scanned").toBeGreaterThan(0);
    expect(Number(nums?.[2]), "0 GRANT statements seen - the statement scanner is broken").toBeGreaterThan(0);
    expect(Number(nums?.[3]), "0 dynamic EXECUTE seen - the EXECUTE scanner is broken").toBeGreaterThan(0);
    expect(Number(nums?.[4]), "0 set_config calls seen - the set_config scanner is broken").toBeGreaterThan(0);
    expect(Number(nums?.[5]), "the real corpus carries a refusal").toBe(0);
  });

  it("a red fixture in a throwaway corpus exits 1, names the file and the rule, and prints no specimen", () => {
    const dir = mkdtempSync(join(tmpdir(), "roleswitch-corpus-"));
    try {
      copyFileSync(join(FIXTURES, "r1-set-role.red.sql"), join(dir, "r1-set-role.red.sql"));
      expect(readdirSync(dir)).toEqual(["r1-set-role.red.sql"]);
      const r = spawnSync(process.execPath, [SCRIPT, "--migrations", dir], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
      const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
      expect(r.status, `the red specimen was not refused:\n${out}`).toBe(1);
      expect(out).toContain("r1-set-role.red.sql");
      expect(out).toContain("[R1-set-role]");
      expect(out, "the scan printed a fixture identifier").not.toMatch(/fixture_[a-z_]+/);
      expect(out, "the scan printed the statement it matched").not.toContain("SELECT public.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
