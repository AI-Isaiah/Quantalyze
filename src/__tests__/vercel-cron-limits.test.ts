import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Cron-quota guardrail for vercel.json.
 *
 * Project upgraded to Vercel Pro (2026-04-29) — Hobby's hard cap of 2
 * crons no longer applies. Pro allows up to 40 cron jobs per project
 * and removes the daily-only schedule restriction.
 *
 * The test stays in place at a softer bound (10) so an accidental
 * runaway addition still surfaces in CI rather than silently inflating
 * the deployment surface. The daily-or-less-frequent check stays as a
 * self-imposed discipline — every cron we add today is OK at daily
 * cadence; loosen if a future need is genuinely sub-daily.
 *
 * Original Hobby-era story (kept for context): production deployments
 * silently stopped twice when we breached Hobby limits — the redirect
 * vercel.link/... → /docs/cron-jobs/usage-and-pricing arrived before
 * any build was created, so the only symptom was "Vercel check failed"
 * on the PR. See docs/runbooks/vercel-cron-upgrade.md for the full
 * story and the Pro-migration playbook.
 *
 * Phase 19 / BACKBONE-05 (2026-05-08) — `/api/cron/flag-monitor` is the
 * first deliberately sub-daily cron. It polls Sentry every 15 minutes
 * and flips the unified-backbone kill-switch when error envelope rate
 * breaches 0.5% with sample ≥ 20. The 15-min cadence is load-bearing:
 * a daily tick would let a regression burn for up to 24h before the
 * auto-rollback path activates. The exception lives in
 * SUB_DAILY_ALLOWLIST below; new sub-daily crons MUST be added here
 * with rationale + a link to the planning docs.
 */

const MAX_CRONS_ALLOWED = 10;

// Paths whose schedule is intentionally sub-daily. Each entry needs a
// reason in the surrounding doc-block. New entries SHOULD be debated in
// a CEO review before landing — the discipline only works when this
// list is small and every line earns its place.
const SUB_DAILY_ALLOWLIST = new Set<string>([
  // Phase 19 / BACKBONE-05 — auto-rollback monitor cron. Polls Sentry
  // every 15 minutes; threshold breach flips the kill-switch row in
  // Supabase feature_flags. See
  // .planning/phases/19-unified-backbone-conditional-on-day-2-gate-commit/
  //   19-CONTEXT.md L40 + 19-07-flag-monitor-cron-and-drain-PLAN.md.
  "/api/cron/flag-monitor",
]);

type CronEntry = { path: string; schedule: string };

function loadCrons(): CronEntry[] {
  const raw = readFileSync(join(process.cwd(), "vercel.json"), "utf8");
  const parsed = JSON.parse(raw) as { crons?: CronEntry[] };
  return parsed.crons ?? [];
}

// A Hobby-compatible daily schedule has a fixed minute, a fixed hour, and
// wildcards for day-of-month, month, and day-of-week. "0 0 * * *" is the
// canonical shape. Sub-daily patterns (*/5, 0 */4, etc.) are rejected.
function isDailyOrLessFrequent(schedule: string): boolean {
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minute, hour] = parts;
  const looksNumeric = (segment: string) => /^\d+$/.test(segment);
  if (!looksNumeric(minute) || !looksNumeric(hour)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// M-1001 — predicate-level unit coverage for the guardrail itself.
//
// The file-level cases below only read the REAL vercel.json, so the suite is
// its own oracle: if `isDailyOrLessFrequent` were refactored to be permissive
// (e.g. accidentally accepting "*" as numeric), the real-file cases would keep
// passing against a clean vercel.json and the guard would silently stop
// catching the next regression. These cases drive the predicate directly with
// known-good and known-bad schedules so a permissive refactor fails HERE,
// before it ships. The `isDailyOrLessFrequent` helper lives in this file, so
// no production export is needed.
// ---------------------------------------------------------------------------
describe("isDailyOrLessFrequent — predicate unit coverage (M-1001)", () => {
  it.each([
    "0 0 * * *", // midnight daily — canonical
    "30 3 * * *", // 03:30 daily
    "10 3 * * *", // matches retention_notification_dispatches cadence
    "0 9 * * *", // 09:00 daily
    "59 23 * * *", // last minute of the day
  ])("accepts daily-or-less-frequent schedule %j", (schedule) => {
    expect(isDailyOrLessFrequent(schedule)).toBe(true);
  });

  it.each([
    "*/15 * * * *", // every 15 minutes — the flag-monitor cadence (sub-daily)
    "0 */4 * * *", // every 4 hours
    "* * * * *", // every minute
    "0,30 * * * *", // twice hourly (list in minute)
  ])("rejects sub-daily / multi-fire schedule %j", (schedule) => {
    expect(isDailyOrLessFrequent(schedule)).toBe(false);
  });

  it.each([
    "0 0", // too few fields
    "0 0 * *", // 4 fields
    "0 0 * * * *", // 6 fields
    "", // empty
  ])("rejects malformed cron string %j (wrong field count)", (schedule) => {
    expect(isDailyOrLessFrequent(schedule)).toBe(false);
  });

  it("rejects a wildcard minute (the '*' permissiveness regression M-1001 guards)", () => {
    // The exact failure mode the finding calls out: a refactor that let "*"
    // slip through `looksNumeric` would make this pass. /^\d+$/ must reject it.
    expect(isDailyOrLessFrequent("* 3 * * *")).toBe(false);
    expect(isDailyOrLessFrequent("0 * * * *")).toBe(false);
  });

  it("documents the CURRENT predicate's intentional looseness on dow/dom/month", () => {
    // The predicate only constrains minute+hour to be numeric; it does NOT
    // examine day-of-month / month / day-of-week. So "0 9 * * 0" (weekly) is
    // accepted today — it fires at most once a day, which satisfies the
    // daily-or-less-frequent discipline even though it's not literally daily.
    // Pinned so a future tightening of the predicate is a deliberate,
    // test-visible change rather than an accidental behavior shift.
    expect(isDailyOrLessFrequent("0 9 * * 0")).toBe(true);
  });
});

// M-1001 — guard-against-runaway-count: MAX_CRONS_ALLOWED is the soft bound.
// The real-file case asserts the live vercel.json is within it, but never
// proves the bound itself is a small, intentional number. A silent bump to
// 50 (or removal) would weaken the runaway-deployment guard with no test
// failure. Pin the value so any change is a deliberate, reviewed edit.
describe("MAX_CRONS_ALLOWED — bound is intentional (M-1001)", () => {
  it("is the Pro-plan soft bound of 10 (a bump must be a reviewed change)", () => {
    expect(MAX_CRONS_ALLOWED).toBe(10);
  });
});

describe("vercel.json cron quota (Pro plan, soft bound)", () => {
  it(`has at most ${MAX_CRONS_ALLOWED} cron jobs`, () => {
    const crons = loadCrons();
    expect(crons.length).toBeLessThanOrEqual(MAX_CRONS_ALLOWED);
  });

  it("every schedule is daily or less frequent (or in SUB_DAILY_ALLOWLIST)", () => {
    const crons = loadCrons();
    const offenders = crons.filter(
      (c) =>
        !isDailyOrLessFrequent(c.schedule) && !SUB_DAILY_ALLOWLIST.has(c.path),
    );
    expect(offenders).toEqual([]);
  });

  it("SUB_DAILY_ALLOWLIST entries are actually present in vercel.json", () => {
    const crons = loadCrons();
    const cronPaths = new Set(crons.map((c) => c.path));
    const stale: string[] = [];
    for (const path of SUB_DAILY_ALLOWLIST) {
      if (!cronPaths.has(path)) stale.push(path);
    }
    // Stale allowlist entries (cron deleted but allowlist still references it)
    // are technical debt; the suite surfaces them so the next PR can prune.
    expect(stale).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // M-1000 — every cron `path` resolves to a route handler on disk.
  //
  // Vercel does NOT validate cron paths against the build output: a typo like
  // `/api/cron/sync-fundings` (vs `sync-funding`) deploys a cron that 404s
  // silently, and Vercel only retries a non-2xx 3 times before giving up. The
  // shape checks above (count + schedule) cannot catch this. Map each path to
  // `src/app<path>/route.{ts,tsx,js}` and assert the handler exists — this also
  // fails when a PR deletes a handler without removing its cron entry.
  // ---------------------------------------------------------------------------
  it("every cron path resolves to a route handler on disk", () => {
    const crons = loadCrons();
    const appRoot = join(process.cwd(), "src", "app");

    const missing: string[] = [];
    for (const cron of crons) {
      // Trim any leading slash so join() treats it as relative to src/app.
      const rel = cron.path.replace(/^\/+/, "");
      const handlerDir = join(appRoot, rel);
      const exists = ["route.ts", "route.tsx", "route.js"].some((f) =>
        existsSync(join(handlerDir, f)),
      );
      if (!exists) missing.push(cron.path);
    }

    expect(missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// H-1155 — every production cron handler on disk is WIRED in vercel.json.
//
// The quota/schedule/allowlist/handler-exists checks above all operate on
// whatever vercel.json happens to declare. They are silent if an entry is
// DROPPED: a PR that deletes `sync-funding` (or the whole `crons` key) from
// vercel.json still leaves the route handler on disk, length stays <= 10, the
// remaining schedules stay daily-or-allowlisted, and the allowlist-presence
// check only guards flag-monitor. critical-regressions.test.ts only pins
// warm-analytics + alert-digest. So five of the seven production crons could
// vanish from the deployment with NO test failure — production goes dark on
// funding sync / reconciliation / ack-token cleanup / draft cleanup /
// founder report with no PR-time signal.
//
// The fix derives the EXPECTED set from the filesystem (the route handlers
// are the source of truth — a handler on disk that no Vercel schedule invokes
// is dead) and asserts bidirectional parity with vercel.json.crons:
//   - every disk handler must be scheduled (catches the DROP regression), and
//   - every scheduled path must resolve to a handler (catches the typo class).
// Deriving from disk rather than a hand-maintained literal means this test
// is NOT a single-source tautology against vercel.json: the two sides come
// from independent inputs and must agree.
// ---------------------------------------------------------------------------
describe("vercel.json crons cover every production cron handler (H-1155)", () => {
  // Cron handlers that do NOT live under src/app/api/cron/ and so must be
  // enumerated explicitly. Keep this tiny — new crons belong under api/cron/.
  const NON_CRON_DIR_HANDLERS = ["/api/alert-digest"] as const;

  // Handlers that live under src/app/api/cron/ ONLY because `/api/cron/*`
  // bypasses the session proxy, and that Vercel must NEVER schedule. Phase
  // 164.6.8 plan 01: `ops-alert` is a POST-only endpoint the analytics service
  // calls with its own service key (Bearer ANALYTICS_SERVICE_KEY). Vercel Cron
  // sends GET with CRON_SECRET, so a schedule for it could only ever 401.
  const UNSCHEDULED_CRON_DIR_HANDLERS = ["ops-alert"] as const;

  function expectedCronPathsFromDisk(): string[] {
    const cronRoot = join(process.cwd(), "src", "app", "api", "cron");
    const handlerExists = (dir: string) =>
      ["route.ts", "route.tsx", "route.js"].some((f) =>
        existsSync(join(cronRoot, dir, f)),
      );

    const fromCronDir = readdirSync(cronRoot, { withFileTypes: true })
      .filter(
        (d) =>
          d.isDirectory() &&
          handlerExists(d.name) &&
          !(UNSCHEDULED_CRON_DIR_HANDLERS as readonly string[]).includes(d.name),
      )
      .map((d) => `/api/cron/${d.name}`);

    return [...fromCronDir, ...NON_CRON_DIR_HANDLERS].sort();
  }

  it("never schedules an UNSCHEDULED_CRON_DIR_HANDLERS entry", () => {
    // The exclusion above must not become a hiding place: these handlers are
    // service-key endpoints, and a Vercel schedule for one would 401 forever.
    const scheduled = loadCrons().map((c) => c.path);
    for (const name of UNSCHEDULED_CRON_DIR_HANDLERS) {
      expect(scheduled).not.toContain(`/api/cron/${name}`);
    }
  });

  it("declares a non-empty crons array (a missing/empty key is a regression)", () => {
    // Guards the most catastrophic drop: deleting the whole `crons` key.
    // `loadCrons()` returns [] in that case, which would otherwise pass every
    // quota/schedule assertion above. There are real cron handlers on disk, so
    // an empty schedule list can only mean a misconfiguration.
    expect(loadCrons().length).toBeGreaterThan(0);
  });

  it("schedules every cron route handler that exists on disk", () => {
    const scheduled = new Set(loadCrons().map((c) => c.path));
    const expected = expectedCronPathsFromDisk();

    // A handler on disk that no schedule invokes = a production cron that
    // silently never runs. This is the exact H-1155 regression: dropping
    // `sync-funding` / `reconcile-strategies` / `cleanup-ack-tokens` /
    // `cleanup-wizard-drafts` / `founder-lp-report`
    // (or flag-monitor) from vercel.json fails HERE.
    const unscheduled = expected.filter((p) => !scheduled.has(p));
    expect(unscheduled).toEqual([]);
  });

  it("does not schedule any path without a handler (catches typos/orphans)", () => {
    // The inverse direction flagged by pr-test-analyzer#3: a typo like
    // `/api/cron/sync-fundings` deploys a cron that 404s on every fire. Every
    // scheduled path must be one we recognise from disk.
    const expected = new Set(expectedCronPathsFromDisk());
    const orphans = loadCrons()
      .map((c) => c.path)
      .filter((p) => !expected.has(p));
    expect(orphans).toEqual([]);
  });

  it("expected set is exactly the ten production crons (pins the inventory)", () => {
    // Pins the current production cron inventory so adding/removing a handler
    // is a deliberate, test-visible change. If this list and the disk walk
    // ever disagree, the walk above is the source of truth and this literal is
    // stale — but the disagreement itself surfaces the inventory change in CI.
    expect(expectedCronPathsFromDisk()).toEqual(
      [
        "/api/alert-digest",
        "/api/cron/cleanup-ack-tokens",
        "/api/cron/cleanup-wizard-drafts",
        "/api/cron/flag-monitor",
        "/api/cron/founder-lp-report",
        "/api/cron/reconcile-strategies",
        // Phase 169.2 / D-08 — the daily BTC benchmark refresh (eight -> nine,
        // measured from the disk walk; MAX_CRONS_ALLOWED stays 10).
        "/api/cron/refresh-benchmark",
        // Phase 290 / FX-01 — the daily ECB euro fixing refresh (nine -> ten,
        // measured from the disk walk; MAX_CRONS_ALLOWED stays 10 and is now
        // exactly reached).
        "/api/cron/refresh-fx",
        "/api/cron/sync-funding",
        "/api/cron/warm-analytics",
      ].sort(),
    );
  });
});
