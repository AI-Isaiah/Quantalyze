/**
 * `scripts/pushed-migration-files.mjs` over throwaway git repositories (Phase 248,
 * SQLG-04).
 *
 * WHY IT MATTERS. The helper's stdout decides what `apply-test` may tolerate when a
 * push applied zero versions. An EMPTY stdout means "no migration path changed", and
 * the workflow reads that as `noop_verdict=no-version-changed` and lets the push
 * through. So every case here is one where a wrong answer is a silent pass:
 *  - a deleted or renamed version file dropped from the list would read as "nothing
 *    changed";
 *  - a range that cannot be read (absent, all-zero, forced, side-branch before-sha)
 *    answering with empty stdout and exit 0 would read the same way.
 * The helper must print what changed, and exit 2 with `MEASURE_FAIL` when it cannot
 * know.
 *
 * Every spawn gets an explicit env (PATH plus the two inputs), so a developer's or a
 * CI runner's own `PUSH_BEFORE_SHA` can never decide a row.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { scratchRepo } from "../../scripts/classify-changed-paths.mjs";

const HELPER = join(process.cwd(), "scripts", "pushed-migration-files.mjs");
const V1_PATH = "supabase/migrations/20260101000000_one.sql";
const V2_PATH = "supabase/migrations/20260102000000_two.sql";
const DOWN_PATH = "supabase/migrations/down/20261010130000-rollback.sql";

type Repo = ReturnType<typeof scratchRepo>;
const repos: Repo[] = [];
const newRepo = (label: string): Repo => {
  const r = scratchRepo(label);
  repos.push(r);
  return r;
};
afterEach(() => {
  while (repos.length > 0) repos.pop()?.cleanup();
});

function runHelper(
  repo: Repo,
  env: { PUSH_BEFORE_SHA?: string; PUSH_FORCED?: string },
): { status: number; stdout: string; stderr: string } {
  const merged: Record<string, string> = { PATH: process.env.PATH ?? "" };
  if (env.PUSH_BEFORE_SHA !== undefined)
    merged.PUSH_BEFORE_SHA = env.PUSH_BEFORE_SHA;
  if (env.PUSH_FORCED !== undefined) merged.PUSH_FORCED = env.PUSH_FORCED;
  const r = spawnSync(process.execPath, [HELPER], {
    cwd: repo.dir,
    encoding: "utf8",
    env: merged as NodeJS.ProcessEnv,
  });
  return { status: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

/** A repo with a baseline commit; returns it with the baseline sha as the push's `before`. */
function baseline(label: string, files: Record<string, string>) {
  const repo = newRepo(label);
  const before = repo.commit({ "README.md": "x\n", ...files });
  return { repo, before };
}

const lines = (s: string): string[] => s.split("\n").filter(Boolean);

describe("pushed-migration-files.mjs: the changed supabase/migrations/ paths of a push range", () => {
  it("a down/-only change prints exactly that path (the shape of this phase's own merge push)", () => {
    const { repo, before } = baseline("down-only", { [V1_PATH]: "select 1;\n" });
    repo.commit({ [DOWN_PATH]: "select 2;\n" });
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "false" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      lines(r.stdout),
      "a change under down/ must be NAMED, so the workflow can print the paths it tolerated instead of tolerating an unexamined range",
    ).toEqual([DOWN_PATH]);
  });

  it("a new version file plus a src/ change prints only the migration path", () => {
    const { repo, before } = baseline("new-version", {});
    repo.commit({ [V2_PATH]: "select 1;\n", "src/app.ts": "export {};\n" });
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "false" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      lines(r.stdout),
      "only supabase/migrations/ paths belong in the list; a non-migration path in it would make the no-version-changed test read a code change as a migration",
    ).toEqual([V2_PATH]);
  });

  it("a deleted version file is printed (a deleted version is a changed version)", () => {
    const { repo, before } = baseline("deleted", { [V1_PATH]: "select 1;\n" });
    repo.g(["rm", "-q", V1_PATH]);
    repo.g(["-c", "user.email=noreply@github.com", "commit", "-q", "-m", "rm (#2)"]);
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "false" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      lines(r.stdout),
      "dropping a DELETED version file would let a push that removed a migration read as no-version-changed; CONTEXT's empty set is the set of CHANGED version files",
    ).toEqual([V1_PATH]);
  });

  it("a rename prints both the old and the new path (the diff is --no-renames: D + A)", () => {
    const { repo, before } = baseline("rename", { [V1_PATH]: "select 1;\n" });
    repo.g(["mv", V1_PATH, V2_PATH]);
    repo.g(["-c", "user.email=noreply@github.com", "commit", "-q", "-m", "mv (#3)"]);
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "false" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      lines(r.stdout).sort(),
      "a rename must show as the old path AND the new one, or the vanished version is never classified",
    ).toEqual([V1_PATH, V2_PATH].sort());
  });

  it("a range touching no migration prints nothing and exits 0", () => {
    const { repo, before } = baseline("no-migration", { [V1_PATH]: "select 1;\n" });
    repo.commit({ "src/app.ts": "export {};\n" });
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "false" });
    expect(r.status, r.stderr).toBe(0);
    expect(
      r.stdout,
      "a readable range that changed no migration path is an empty list at exit 0; this is the one case where empty means nothing changed",
    ).toBe("");
  });

  it("an absent before-sha exits 2 with MEASURE_FAIL (empty stdout would read as 'nothing changed')", () => {
    const { repo } = baseline("absent", {});
    const r = runHelper(repo, {});
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("MEASURE_FAIL");
    expect(r.stderr).toContain("is absent");
    expect(r.stdout).toBe("");
  });

  it("an all-zero before-sha (a branch-creating push) exits 2", () => {
    const { repo } = baseline("zeros", {});
    const r = runHelper(repo, {
      PUSH_BEFORE_SHA: "0".repeat(40),
      PUSH_FORCED: "false",
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("MEASURE_FAIL");
    expect(r.stderr).toContain("all zeros");
  });

  it("a forced push exits 2 (a rewritten history has no valid base)", () => {
    const { repo, before } = baseline("forced", {});
    repo.commit({ [V1_PATH]: "select 1;\n" });
    const r = runHelper(repo, { PUSH_BEFORE_SHA: before, PUSH_FORCED: "true" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("MEASURE_FAIL");
    expect(r.stderr).toContain("a forced push");
  });

  it("a before-sha on a side branch exits 2 (not an ancestor of HEAD)", () => {
    const { repo } = baseline("side", {});
    const main = repo.g(["rev-parse", "--abbrev-ref", "HEAD"]);
    repo.g(["checkout", "-q", "-b", "side"]);
    const side = repo.commit({ "side.txt": "s\n" });
    repo.g(["checkout", "-q", main]);
    repo.commit({ [V1_PATH]: "select 1;\n" });
    const r = runHelper(repo, { PUSH_BEFORE_SHA: side, PUSH_FORCED: "false" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("MEASURE_FAIL");
    expect(r.stderr).toContain("not an ancestor");
  });
});
