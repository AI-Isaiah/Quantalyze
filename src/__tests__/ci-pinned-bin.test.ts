/**
 * Phase 310 CISTABLE: ci.yml's Supabase CLI and gitleaks come from a cached archive that
 * is checked against a pinned sha256 on every use.
 *
 * WHY. The archive lives in a shared cache, so the checksum, not the download, is what
 * stands between a changed byte and a binary that runs in CI.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const WORKFLOWS = join(ROOT, ".github", "workflows");
const SCRIPT = readFileSync(join(ROOT, "scripts", "ci-pinned-bin.sh"), "utf8");
const CI = readFileSync(join(WORKFLOWS, "ci.yml"), "utf8");
const pin = (name: string) => new RegExp(`^${name}=(\\S+)$`, "m").exec(SCRIPT)?.[1];

describe("scripts/ci-pinned-bin.sh", () => {
  /** Runs the script with a stand-in archive pinned by its own hash, and `curl` replaced. */
  function install(served: "good" | "tampered", cached: boolean) {
    const dir = mkdtempSync(join(tmpdir(), "pinned-bin-"));
    try {
      const bin = join(dir, "bin");
      const cache = join(dir, "home", ".cache", "ci-pinned-bin");
      const temp = join(dir, "temp");
      for (const d of [bin, cache, temp]) mkdirSync(d, { recursive: true });
      writeFileSync(join(dir, "gitleaks"), "#!/bin/sh\necho ran\n");
      const good = join(dir, "good.tar.gz");
      expect(spawnSync("tar", ["-czf", good, "-C", dir, "gitleaks"]).status).toBe(0);
      const bytes = readFileSync(good);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const archive = join(dir, "served.tar.gz");
      writeFileSync(archive, served === "good" ? bytes : Buffer.concat([bytes, Buffer.from("x")]));
      // curl -fsSL -o <out> <url>
      writeFileSync(join(bin, "curl"), `#!/bin/sh\ntouch "${dir}/downloaded"\ncp "${archive}" "$3"\n`);
      chmodSync(join(bin, "curl"), 0o755);
      if (cached) writeFileSync(join(cache, `gitleaks-${pin("GITLEAKS_VERSION")}.tar.gz`), readFileSync(archive));
      const script = join(dir, "script.sh");
      writeFileSync(script, SCRIPT.replace(`GITLEAKS_SHA256=${pin("GITLEAKS_SHA256")}`, `GITLEAKS_SHA256=${sha}`));
      writeFileSync(join(dir, "path"), "");
      const r = spawnSync("bash", [script, "gitleaks"], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          HOME: join(dir, "home"),
          RUNNER_TEMP: temp,
          GITHUB_PATH: join(dir, "path"),
        },
      });
      return {
        status: r.status,
        installed: readdirSync(join(temp, "ci-pinned-bin", "gitleaks")),
        onPath: readFileSync(join(dir, "path"), "utf8") !== "",
        downloaded: existsSync(join(dir, "downloaded")),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("installs a matching archive, and a cached one without a download", () => {
    const done = { status: 0, installed: ["gitleaks"], onPath: true };
    expect(install("good", false)).toEqual({ ...done, downloaded: true });
    expect(install("good", true)).toEqual({ ...done, downloaded: false });
  });

  it.each([true, false])("refuses a tampered archive before extracting it (cached: %s)", (cached) => {
    expect(install("tampered", cached)).toMatchObject({ status: 1, installed: [], onPath: false });
  });

  it("pins the Supabase CLI version every other workflow uses", () => {
    const versions = readdirSync(WORKFLOWS).flatMap((f) =>
      [
        ...readFileSync(join(WORKFLOWS, f), "utf8").matchAll(
          /uses: supabase\/setup-cli@[^\n]*\n\s*with:\n(?:\s*#[^\n]*\n)*\s*version: (\S+)/g,
        ),
      ].map((m) => m[1]),
    );
    expect(versions.length).toBeGreaterThanOrEqual(5);
    expect(new Set(versions)).toEqual(new Set([pin("SUPABASE_VERSION")]));
  });

  it("no ci.yml job installs either tool by another route", () => {
    expect(CI).not.toMatch(/uses:\s*(supabase\/setup-cli|gitleaks\/)/);
    expect(CI.match(/run: bash scripts\/ci-pinned-bin\.sh supabase$/gm)).toHaveLength(5);
  });
});

/** `text` from `anchor` on; a missing anchor throws, so a pin can never read the wrong text. */
function from(text: string, anchor: string): string {
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`anchor not found: ${anchor}`);
  return text.slice(at);
}

describe("ci.yml secret-scan", () => {
  const job = from(CI, "\n  secret-scan:\n").split("\n  version-gate:\n")[0];

  it("proves the scanner can go red, then scans the event's own commits", () => {
    const at = (s: string) => {
      expect(job, `the secret-scan job lost: ${s}`).toContain(s);
      return job.indexOf(s);
    };
    const selfTest = at("run: bash scripts/secret-scan.sh --self-test\n");
    expect(at("run: bash scripts/ci-pinned-bin.sh gitleaks\n")).toBeLessThan(selfTest);
    expect(selfTest).toBeLessThan(at("run: bash scripts/secret-scan.sh\n"));
    at("fetch-depth: 0");
    at("BASE_SHA: ${{ github.event.pull_request.base.sha }}");
    at("BEFORE_SHA: ${{ github.event.before }}");
    at("HEAD_SHA: ${{ github.event.pull_request.head.sha || github.sha }}");
    expect(job).not.toMatch(/continue-on-error|\|\| true|\n {4}if:/);
  });
});
