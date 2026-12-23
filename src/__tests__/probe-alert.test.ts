/**
 * Phase 310 CISTABLE: a new probe finding reaches the founder once, and a standing one
 * does not bury it.
 *
 * WHY. A critical npm advisory sat unread for a week under 108 equal comments, and the
 * MT5 arm of the production prober was blind for 62 days under 407. Both workflows'
 * issue scripts are run here AS WRITTEN in the YAML, in a node child, against a fake
 * GitHub and a fake analytics service, so a rule moved out of the module and into the
 * workflow (or dropped between them) is caught too.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { normaliseFinding, readState, settleFindings, writeState } from "../../scripts/probe-alert.mjs";
import { auditFindings } from "../../scripts/npm-audit-findings.mjs";
import { defectLines } from "../../scripts/prod-prober/incident.mjs";

const ROOT = process.cwd();
const RUN_URL = "https://github.com/example/repo/actions/runs/7";

type Issue = { number: number; body: string; state: string; comments: string[] };

/** `text` from `anchor` on; a missing anchor throws, so a pin can never read the wrong text. */
function from(text: string, anchor: string): string {
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`anchor not found: ${anchor}`);
  return text.slice(at);
}

/** The `script: |` body of the named github-script step, dedented. */
function stepScript(workflow: string, stepName: string): string {
  const text = readFileSync(join(ROOT, ".github", "workflows", workflow), "utf8");
  const step = from(text, `- name: ${stepName}`);
  const lines = from(step, "          script: |\n").split("\n").slice(1);
  const end = lines.findIndex((l) => l !== "" && !l.startsWith("            "));
  return (end < 0 ? lines : lines.slice(0, end)).map((l) => l.slice(12)).join("\n");
}

const HARNESS = `
const [scriptFile, inFile, outFile] = process.argv.slice(1);
const fs = await import("node:fs");
const { createRequire } = await import("node:module");
const input = JSON.parse(fs.readFileSync(inFile, "utf8"));
const CHANNEL = "probe-alert-undelivered";
const out = { issue: input.issue, channel: input.channel, posts: [], warnings: [] };
globalThis.fetch = async (url, init) => {
  out.posts.push({ url, key: init.headers["X-Service-Key"], body: JSON.parse(init.body) });
  if (input.answer === "throw") throw new TypeError("fetch failed");
  return { status: input.answer };
};
const slot = (n) => (n === 99 ? "channel" : "issue");
const issues = {
  listForRepo: async ({ labels }) => {
    const found = labels === CHANNEL ? out.channel : out.issue;
    return { data: found && found.state === "open" ? [found] : [] };
  },
  create: async ({ body, labels }) => {
    const channel = labels.includes(CHANNEL);
    out[channel ? "channel" : "issue"] = { number: channel ? 99 : 1, body, state: "open", comments: [] };
  },
  createComment: async ({ issue_number, body }) => { out[slot(issue_number)].comments.push(body); },
  update: async (u) => {
    const target = out[slot(u.issue_number)];
    if (u.body !== undefined) target.body = u.body;
    if (u.state) target.state = u.state;
  },
};
const AsyncFunction = (async () => {}).constructor;
await new AsyncFunction("github", "context", "core", "require", fs.readFileSync(scriptFile, "utf8"))(
  { rest: { issues } },
  { repo: { owner: "example", repo: "repo" } },
  { info() {}, warning: (m) => out.warnings.push(m) },
  createRequire(process.cwd() + "/x.js"),
);
fs.writeFileSync(outFile, JSON.stringify(out));
process.exit(0);
`;

type Out = { issue: Issue | null; channel: Issue | null; posts: { url: string; key: string; body: { probe: string; findings: string[]; run_url: string } }[]; warnings: string[] };

function runStep(
  workflow: string,
  step: string,
  env: Record<string, string>,
  issue: Issue | null,
  answer: number | "throw" = 200,
  log = "",
  channel: Issue | null = null,
): Out {
  const dir = mkdtempSync(join(tmpdir(), "probe-alert-"));
  try {
    writeFileSync(join(dir, "script.js"), stepScript(workflow, step));
    writeFileSync(join(dir, "in.json"), JSON.stringify({ issue, answer, channel }));
    writeFileSync(join(dir, "probe.log"), log);
    const r = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", HARNESS, join(dir, "script.js"), join(dir, "in.json"), join(dir, "out.json")],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "test",
          GITHUB_WORKSPACE: ROOT,
          RUN_ID: "7",
          REPO_NAME: "example/repo",
          HEAD_SHA: "abc",
          ANALYTICS_BASE_URL: "https://analytics.invalid/",
          ANALYTICS_SERVICE_KEY: "not-a-key",
          LOG_PATH: join(dir, "probe.log"),
          ...env,
        } as NodeJS.ProcessEnv,
      },
    );
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as Out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const VITE = "GHSA-p4f5-76q4-ffq7 vite critical";
const TOOLKIT = "GHSA-mc5p-3gj7-h877 es-toolkit high";

type Before = Pick<Out, "issue" | "channel"> | null;

const nightly = (findings: string[], before: Before, answer: number | "throw" = 200) =>
  runStep(
    "nightly.yml",
    "Open, update or close the npm audit issue",
    { AUDIT_STATUS: findings.length > 0 ? "1" : "0", FINDINGS: JSON.stringify(findings) },
    before?.issue ?? null,
    answer,
    "",
    before?.channel ?? null,
  );

const row = (kind: string, arm: string, subject: string) =>
  `  ${kind.padEnd(26)}  ${arm.padEnd(10)}  ${subject}\n      a detail line\n      remedy: do something`;
const proberLog = (...rows: string[]) =>
  [
    "arms: 5/5/0   (executed/registered/credential-blocked)",
    "",
    `❌ ${rows.length} defect(s):`,
    "",
    "  KIND                        ARM         SUBJECT",
    "  --------------------------  ----------  --------------------------",
    ...rows,
  ].join("\n");
const SSH = row("mt5-ssh-transport", "mt5", "railway ssh");
const DRIFT = row("cron-drift", "cron-drift", "some-job");

const prober = (log: string, before: Before, status = "1", answer: number | "throw" = 200) =>
  runStep(
    "prod-prober.yml",
    "Open, update or close the prod-prober incident issue",
    { PROBE_STATUS: status, ARM_INPUT: "", MODE_INPUT: "" },
    before?.issue ?? null,
    answer,
    log,
    before?.channel ?? null,
  );
const CLEAN = "✅ No defects. Every registered arm ran and measured.";
const found = (out: Out) => out.posts.map((p) => p.body.findings);

describe("nightly.yml: the npm audit issue", () => {
  it("a first red night opens an issue that names the advisory, and alerts once", () => {
    const { issue, posts } = nightly([VITE], null);
    expect(issue!.body).toContain(VITE);
    expect(posts).toEqual([
      {
        url: "https://analytics.invalid/api/probe-alert",
        key: "not-a-key",
        body: { probe: "nightly_probe", findings: [VITE], run_url: RUN_URL },
      },
    ]);
  });

  it("the same advisory the next night neither alerts nor comments", () => {
    const first = nightly([VITE], null);
    const second = nightly([VITE], first);
    expect(second.posts).toEqual([]);
    expect(second.issue).toEqual(first.issue);
  });

  it("a second advisory alerts for itself alone, and the comment names it", () => {
    const first = nightly([VITE], null);
    const second = nightly([VITE, TOOLKIT], first);
    expect(second.posts.map((p) => p.body.findings)).toEqual([[TOOLKIT]]);
    expect(second.issue!.comments).toHaveLength(1);
    expect(second.issue!.comments[0]).toContain(TOOLKIT);
  });

  it("the standing issue from before this change is adopted: it alerts once and keeps its text", () => {
    const old: Issue = { number: 606, body: "Auto-filed in July.", state: "open", comments: [] };
    const first = nightly([VITE], { issue: old, channel: null });
    expect(first.posts).toHaveLength(1);
    expect(first.issue!.body).toContain("Auto-filed in July.");
    expect(nightly([VITE], first).posts).toEqual([]);
  });

  it("a night that could not measure says nothing is gone, and does not make the advisory new again", () => {
    const first = nightly([VITE], null);
    const blind = nightly(["npm-audit-unreadable no answer"], first);
    expect(found(blind)).toEqual([["npm-audit-unreadable no answer"]]);
    expect(blind.issue!.comments[0]).not.toContain("Not in this run");
    expect(found(nightly([VITE], blind))).toEqual([]);
  });

  it("a green night with an owed alert keeps the issue open until the alert is out", () => {
    const down = nightly([VITE], null, 502);
    const greenButDown = nightly([], down, 502);
    expect(greenButDown.issue!.state).toBe("open");
    const green = nightly([], greenButDown);
    expect(found(green)).toEqual([[`${VITE} - since cleared`]]);
    expect(green.issue!.state).toBe("closed");
  });

  it("an audit step that died before it reported is a finding, not a skipped report", () => {
    const text = readFileSync(join(ROOT, ".github", "workflows", "nightly.yml"), "utf8");
    const step = from(text, "- name: Open, update or close the npm audit issue");
    expect(step).toContain("if: ${{ !cancelled() }}\n");
    const fallback = /FINDINGS: \$\{\{ steps\.audit\.outputs\.findings \|\| '(.*)' \}\}/.exec(step)?.[1];
    const died = runStep(
      "nightly.yml",
      "Open, update or close the npm audit issue",
      { AUDIT_STATUS: "", FINDINGS: fallback! },
      null,
    );
    expect(died.posts).toHaveLength(1);
    expect(died.issue!.state).toBe("open");
  });

  it("a green night closes the issue, and the next red one opens a new one", () => {
    const red = nightly([VITE], null);
    const green = nightly([], red);
    expect(green.issue!.state).toBe("closed");
    expect(green.posts).toEqual([]);
    expect(nightly([VITE], green).posts).toHaveLength(1);
  });
});

describe("prod-prober.yml: the incident issue", () => {
  it("a new defect during a standing one alerts for itself alone", () => {
    const first = prober(proberLog(SSH), null);
    expect(first.posts[0].body).toEqual({
      probe: "prod_prober",
      findings: ["mt5-ssh-transport mt5 railway ssh"],
      run_url: RUN_URL,
    });
    const same = prober(proberLog(SSH), first);
    expect(same.posts).toEqual([]);
    expect(same.issue!.comments).toEqual([]);

    const second = prober(proberLog(SSH, DRIFT), same);
    expect(second.posts.map((p) => p.body.findings)).toEqual([["cron-drift cron-drift some-job"]]);
    expect(second.issue!.comments).toHaveLength(1);
  });

  it("a defect that clears is listed as not in this run, and alerts again when it returns", () => {
    const both = prober(proberLog(SSH, DRIFT), null);
    const cleared = prober(proberLog(SSH), both);
    expect(cleared.posts).toEqual([]);
    expect(cleared.issue!.comments[0]).toContain("Not in this run");
    expect(prober(proberLog(SSH, DRIFT), cleared).posts).toHaveLength(1);
  });

  it.each([503, 401, "throw"] as const)("an alert that was not delivered (%s) opens one separate issue and is sent again by the next run", (answer) => {
    // Why a separate issue: the incident may be open for weeks already, and a comment or
    // a warning in a green log reaches nobody. A new issue does.
    const standing = prober(proberLog(SSH), null);
    const down = prober(proberLog(SSH, DRIFT), standing, "1", answer);
    expect(down.warnings).toHaveLength(1);
    expect(down.channel!.body).toContain("cron-drift cron-drift some-job");
    const stillDown = prober(proberLog(SSH, DRIFT), down, "1", answer);
    expect(stillDown.channel).toEqual(down.channel);

    const back = prober(proberLog(SSH, DRIFT), stillDown);
    expect(found(back)).toEqual([["cron-drift cron-drift some-job"]]);
    expect(back.channel!.state).toBe("closed");
    expect(found(prober(proberLog(SSH, DRIFT), back))).toEqual([]);
  });

  // The alert goes through the service the prober watches, so its outage is over exactly
  // when the channel works again. Dropping what cleared would hide every such outage.
  it("a defect that cleared before its alert was delivered is still alerted", () => {
    const standing = prober(proberLog(SSH), null);
    const down = prober(proberLog(SSH, DRIFT), standing, "1", 502);
    const back = prober(proberLog(SSH), down);
    expect(found(back)).toEqual([["cron-drift cron-drift some-job - since cleared"]]);
    expect(found(prober(proberLog(SSH), back))).toEqual([]);
  });

  it("a clean run delivers an owed alert before it closes the incident, and keeps it open until then", () => {
    const down = prober(proberLog(DRIFT), null, "1", 502);
    const cleanButDown = prober(CLEAN, down, "0", 502);
    expect(cleanButDown.issue!.state).toBe("open");
    const clean = prober(CLEAN, cleanButDown, "0");
    expect(found(clean)).toEqual([["cron-drift cron-drift some-job - since cleared"]]);
    expect(clean.issue!.state).toBe("closed");
  });

  it("an hourly failure is one defect, although every tick has its own row id", () => {
    const tick = (id: number) => proberLog(row("cron-non-2xx", "cron-obs", `response ${id}`));
    const second = prober(tick(9002), prober(tick(9001), null));
    expect(second.posts).toEqual([]);
    expect(second.issue!.comments).toEqual([]);
  });

  it.each([
    ["mt5-ssh-transport", "railway ssh"],
    ["mt5-probe-timeout", "railway ssh"],
    ["measure-fail", "-"],
  ])("an arm that never got in (%s %s) leaves its standing defects standing", (kind, subject) => {
    const WEDGE = row("mt5-not-authorized", "mt5", "terminal_info");
    const first = prober(proberLog(WEDGE, DRIFT), null);
    const blind = prober(proberLog(row(kind, "mt5", subject), DRIFT), first);
    expect(found(blind)).toEqual([[`${kind} mt5 ${subject}`]]);
    expect(blind.issue!.comments[0]).not.toContain("Not in this run");
    // The arm reads again and finds the same defect: nothing new.
    expect(found(prober(proberLog(WEDGE, DRIFT), blind))).toEqual([]);
  });

  it("one failed reading holds its own subject only: another defect of the arm that returns alerts again", () => {
    const KEYED = row("pyapi06-keyed-refused", "pyapi06", "keyed");
    const HEALTH = row("measure-fail", "pyapi06", "health");
    const both = prober(proberLog(HEALTH, KEYED), null);
    const cleared = prober(proberLog(HEALTH), both);
    expect(found(prober(proberLog(HEALTH, KEYED), cleared))).toEqual([["pyapi06-keyed-refused pyapi06 keyed"]]);
    // The reading of `keyed` itself failed: the refusal is neither gone nor new.
    const unread = prober(proberLog(row("measure-fail", "pyapi06", "keyed")), prober(proberLog(KEYED), null));
    expect(found(prober(proberLog(KEYED), unread))).toEqual([]);
  });

  it("a clean run closes the incident and alerts nobody", () => {
    const first = prober(proberLog(SSH), null);
    const clean = prober(CLEAN, first, "0");
    expect(clean.issue!.state).toBe("closed");
    expect(clean.posts).toEqual([]);
  });

  it("a prober that died before its table still alerts", () => {
    expect(prober("Error: boom", null).posts[0].body.findings[0]).toMatch(/^no-defect-table /);
  });
});

describe("the pieces", () => {
  it("defectLines reads only table rows: a detail line can never become a finding", () => {
    const noisy = proberLog(`${SSH}\n  Some stderr that begins with two spaces and is long enough to fill the columns`);
    expect(defectLines(noisy)).toEqual(["mt5-ssh-transport mt5 railway ssh"]);
  });

  it("auditFindings names high and critical advisories only, and an unreadable audit is a finding", () => {
    const via = (id: string, name: string, severity: string) => ({
      source: 1,
      name,
      severity,
      url: `https://github.com/advisories/${id}`,
    });
    const report = {
      vulnerabilities: {
        vite: { via: [via("GHSA-p4f5-76q4-ffq7", "vite", "critical")] },
        user: { via: ["vite"] },
        semver: { via: [via("GHSA-rfgr-cjwv-66j6", "semver", "moderate")] },
      },
    };
    expect(auditFindings(JSON.stringify(report))).toEqual([VITE]);
    for (const bad of ["", "not json", '{"error":{"code":"ENOTFOUND"}}']) {
      expect(auditFindings(bad)[0]).toMatch(/^npm-audit-unreadable /);
    }
  });

  it("a finding cannot leave the hidden state line or break the route's format", () => {
    const hostile = normaliseFinding("--> <b>x</b>\nsecond `line`");
    expect(hostile).toMatch(/^[A-Za-z0-9][A-Za-z0-9 ._:#@/-]{0,159}$/);
    const state = { seen: [hostile], alerted: [hostile], owed: [hostile] };
    expect(readState(writeState("text", state))).toEqual(state);
    expect(readState("text without a state")).toEqual({ seen: [], alerted: [], owed: [] });
    expect(readState("<!-- probe-state: broken -->")).toEqual({ seen: [], alerted: [], owed: [] });
  });

  it("more findings than the route accepts are counted, never dropped silently", async () => {
    let sent: string[] = [];
    await settleFindings({
      probe: "prod_prober",
      findings: Array.from({ length: 25 }, (_, i) => `kind arm s${i}`),
      issueBody: "",
      runUrl: RUN_URL,
      baseUrl: "https://analytics.invalid",
      serviceKey: "not-a-key",
      fetchImpl: (async (_u: string, init: { body: string }) => {
        sent = JSON.parse(init.body).findings;
        return { status: 200 };
      }) as unknown as typeof fetch,
      warn: () => {},
    });
    expect(sent).toHaveLength(20);
    expect(sent[19]).toBe("and 6 more");
  });
});
