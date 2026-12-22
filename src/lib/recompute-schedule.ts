/**
 * Phase 294 KEYREMOVAL (KEY-01): when the daily allocator recompute starts.
 *
 * The value is the schedule of the PROD cron job `derive-allocator-key-dailies`, taken from
 * `scripts/prod-prober/cron-manifest.json` (captured from PROD) and not from a migration,
 * because the job's time was moved on PROD by hand. `src/__tests__/recompute-schedule-pin.test.ts`
 * fails when the two differ. No copy or component types the time; they read it from here.
 */
export const DAILY_RECOMPUTE_CRON = "40 0 * * *";

const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(DAILY_RECOMPUTE_CRON);
if (!daily) {
  throw new Error(
    `DAILY_RECOMPUTE_CRON is not a daily schedule with a plain minute and hour: ${DAILY_RECOMPUTE_CRON}`,
  );
}
const MINUTE = Number(daily[1]);
const HOUR = Number(daily[2]);

/** The daily start time, `HH:MM`, in UTC. */
export const DAILY_RECOMPUTE_TIME_UTC = `${String(HOUR).padStart(2, "0")}:${String(MINUTE).padStart(2, "0")}`;

/** The UTC calendar day (`YYYY-MM-DD`) of the next daily run strictly after `now`. */
export function nextDailyRecomputeDay(now: Date): string {
  const run = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), HOUR, MINUTE),
  );
  if (run.getTime() <= now.getTime()) run.setUTCDate(run.getUTCDate() + 1);
  return run.toISOString().slice(0, 10);
}
