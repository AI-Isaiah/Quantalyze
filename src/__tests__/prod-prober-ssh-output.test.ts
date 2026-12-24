/**
 * The prober's `railway ssh` seam and mt5 arm, driven through a fake `railway`
 * on PATH. Run 51318887781 reported "exit 1, no PROBE line; stderr: <empty>"
 * while the real error (`No module named 'mt5linux'`) sat on stdout, which
 * nothing printed.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildProbeArgv, classifyProbe } from "../../scripts/prod-prober/arms/mt5.mjs";
import { realSshRunner } from "../../scripts/prod-prober/seams.mjs";

const TOKEN = "fake-token-for-this-test";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "prober-ssh-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function runWith(script: string) {
  const bin = join(dir, "railway");
  writeFileSync(bin, `#!/bin/sh\n${script}\n`, "utf8");
  chmodSync(bin, 0o755);
  const ssh = realSshRunner({ PATH: `${dir}:/usr/bin:/bin`, HOME: dir, RAILWAY_API_TOKEN: TOKEN });
  return classifyProbe(ssh(["ssh"]) as Parameters<typeof classifyProbe>[0]);
}

describe("a railway ssh with no PROBE line names its cause", () => {
  it("prints the first and last stdout line, redacted, when stderr is empty", () => {
    const verdict = runWith(
      [
        `echo "Traceback (most recent call last): $RAILWAY_API_TOKEN"`,
        `echo '  File "<string>", line 2, in <module>'`,
        `echo "ModuleNotFoundError: No module named 'mt5linux'"`,
        "exit 1",
      ].join("\n"),
    );
    expect(verdict.kind).toBe("mt5-ssh-transport");
    expect(verdict.detail).toBe(
      "railway ssh exit 1, no PROBE line; stderr: <empty>; stdout: " +
        "Traceback (most recent call last): <redacted> … ModuleNotFoundError: No module named 'mt5linux'",
    );
  });

  it("prints stderr alone when stderr has a message", () => {
    const verdict = runWith("echo banner\necho Unauthorized >&2\nexit 1");
    expect(verdict.detail).toBe("railway ssh exit 1, no PROBE line; stderr: Unauthorized");
  });

  it("does not call stderr empty when only its first line is blank", () => {
    const verdict = runWith("printf '\\nreal error\\n' >&2\nexit 1");
    expect(verdict.detail).toBe("railway ssh exit 1, no PROBE line; stderr: real error");
  });

  it("says so when both streams are empty", () => {
    expect(runWith("exit 1").detail).toBe(
      "railway ssh exit 1, no PROBE line; stderr: <empty>; stdout: <empty>",
    );
  });
});

it("runs python3 with HOME=/config, where the gateway image installed mt5linux", () => {
  const argv = buildProbeArgv({
    RAILWAY_PROJECT_ID: "p",
    RAILWAY_ENVIRONMENT: "e",
    RAILWAY_MT5_SERVICE: "s",
  });
  expect(argv[argv.indexOf("--") + 1]).toMatch(/^HOME=\/config python3 -c "/);
});
