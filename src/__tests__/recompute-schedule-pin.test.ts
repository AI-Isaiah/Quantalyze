/**
 * Phase 294 KEYREMOVAL (KEY-01) - the pending note's schedule time is pinned to PROD's cron.
 *
 * `DAILY_RECOMPUTE_CRON` is typed by hand; the job's real time lives on PROD and is captured in
 * `scripts/prod-prober/cron-manifest.json`. If PROD's time moves and the manifest is re-captured,
 * the note would keep promising the old time. This file turns that into a red test.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DAILY_RECOMPUTE_CRON } from "@/lib/recompute-schedule";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST_PATH = join(REPO_ROOT, "scripts", "prod-prober", "cron-manifest.json");
const JOB = "derive-allocator-key-dailies";

function manifestSchedule(jobName: string): string {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as {
    jobs: Array<{ jobname: string; schedule: string }>;
  };
  const job = manifest.jobs.find((j) => j.jobname === jobName);
  if (!job) {
    throw new Error(
      `MANIFEST JOB MISSING: ${jobName} is not in ${MANIFEST_PATH}. The recompute note's ` +
        `schedule time has no source; find where the daily recompute moved.`,
    );
  }
  return job.schedule;
}

describe("the recompute schedule constant equals the PROD-captured cron", () => {
  it(`DAILY_RECOMPUTE_CRON is the ${JOB} job's schedule`, () => {
    expect(manifestSchedule(JOB)).toBe(DAILY_RECOMPUTE_CRON);
  });
});
